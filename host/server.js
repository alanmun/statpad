// The statpad host: serves the dashboard page and one JSON document with
// everything the page shows. The tablet talks to this and nothing else.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.js';
import { createStore } from './lib/store.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

// The page may load from this host only. A stray third-party request is blocked
// by the browser instead of silently leaving the tablet.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// Reads a small request body. Anything large is cut off: nothing the page
// sends is more than a few hundred bytes.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      // Past the limit the rest is read and thrown away, so the sender still
      // gets a proper refusal instead of a dropped connection.
      if (size > 2048) reject(new Error('too large'));
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, body, status = 200) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function sendFile(res, urlPath) {
  const relative = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, relative);
  // Refuse anything that climbs out of the public folder.
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return false;
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    createReadStream(file).pipe(res);
    return true;
  } catch {
    return false;
  }
}

export function createServer(store) {
  return http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/location') {
      // The page may change two things on the host: the weather location and
      // the saved settings.
      try {
        const loc = await store.setLocation(JSON.parse(await readBody(req)));
        if (!loc) return sendJson(res, { error: 'That is not a usable location.' }, 400);
        return sendJson(res, store.snapshot());
      } catch {
        return sendJson(res, { error: 'Could not read that request.' }, 400);
      }
    }
    if (req.method === 'POST' && req.url === '/api/location/forget') {
      try {
        const what = await store.forgetLocation(JSON.parse(await readBody(req)));
        if (!what) return sendJson(res, { error: 'That location could not be removed.' }, 400);
        return sendJson(res, store.snapshot());
      } catch {
        return sendJson(res, { error: 'Could not read that request.' }, 400);
      }
    }
    if (req.method === 'POST' && req.url === '/api/settings') {
      try {
        await store.setSettings(JSON.parse(await readBody(req)));
        return sendJson(res, store.snapshot());
      } catch {
        return sendJson(res, { error: 'Could not read that request.' }, 400);
      }
    }
    const change = { '/api/event': 'create', '/api/event/update': 'update', '/api/event/delete': 'delete' }[req.url];
    if (req.method === 'POST' && change) {
      let input;
      try {
        input = JSON.parse(await readBody(req));
      } catch {
        return sendJson(res, { error: 'Could not read that request.' }, 400);
      }
      try {
        if (!(await store.changeEvent(change, input))) return sendJson(res, { error: 'That change is not allowed.' }, 400);
        return sendJson(res, store.snapshot());
      } catch (err) {
        return sendJson(res, { error: err.message }, 502);
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, SECURITY_HEADERS).end();
      return;
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://host').pathname);
    } catch {
      res.writeHead(400, SECURITY_HEADERS).end();
      return;
    }
    if (urlPath === '/api/dashboard') return sendJson(res, store.snapshot());
    if (urlPath === '/api/wake') return sendJson(res, store.wake());
    if (urlPath === '/api/google/connect' || urlPath === '/api/google/callback') {
      // The Google sign-in is done in a browser on the host machine itself.
      // Nothing else on the network, the tablet included, can start or finish it.
      const from = req.socket.remoteAddress || '';
      const say = (status, text) => res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(from)) return say(403, 'Open this on the host machine itself.');
      try {
        if (urlPath === '/api/google/connect') {
          const port = req.socket.localPort;
          res.writeHead(302, { ...SECURITY_HEADERS, Location: store.google.beginConnect(`http://127.0.0.1:${port}/api/google/callback`) }).end();
          return;
        }
        await store.finishGoogleConnect(new URL(req.url, 'http://host').searchParams);
        return say(200, 'statpad is connected to Google Calendar. You can close this tab.');
      } catch (err) {
        return say(400, err.message);
      }
    }
    if (urlPath === '/api/locations/search') {
      const q = new URL(req.url, 'http://host').searchParams.get('q') || '';
      try {
        return sendJson(res, { results: await store.search(q) });
      } catch (err) {
        return sendJson(res, { results: [], error: 'Place lookup is unavailable right now.' });
      }
    }
    if (await sendFile(res, urlPath)) return;
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }).end('Not found');
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = loadConfig();
  const dataDir = config.dataDir || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
  const store = createStore(config, {
    locationFile: path.join(dataDir, 'locations.json'),
    prefsFile: path.join(dataDir, 'settings.json'),
    googleFile: path.join(dataDir, 'google.json'),
  });
  await store.refreshAll();
  store.start();
  createServer(store).listen(config.port, config.bind, () => {
    console.log(`statpad host listening on ${config.bind}:${config.port}`);
    if (config.placeholders.length) {
      console.log(`Using placeholders for: ${config.placeholders.join(', ')}`);
    }
  });
}
