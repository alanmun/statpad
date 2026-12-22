// The host, running inside the kiosk app on the tablet itself, so the tablet
// needs no other machine. It is the same code as the host on a PC (lib/), with
// three things supplied by the app in place of Node:
//   - files: read and written through the app (tablet/fs.js)
//   - the network: every request is made by the app, not by this page
//   - timers: the app calls tick() once a minute
//
// Built into one file for the app by "npm run bundle".

import { loadConfig } from '../lib/config.js';
import { handleApi } from '../lib/routes.js';
import { createStore } from '../lib/store.js';

const app = window.StatpadHost;

// Requests wait here for the app to bring back the answer.
const waiting = new Map();
let nextId = 1;

// Stands in for fetch(). Only what lib/ uses: ok, status, json() and text().
function appFetch(url, options = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    app.fetch(id, String(url), options.method || 'GET', JSON.stringify(options.headers || {}), options.body ? String(options.body) : '');
  });
}

window.statpadFetched = (id, status, text, error) => {
  const entry = waiting.get(id);
  if (!entry) return;
  waiting.delete(id);
  if (error) return entry.reject(new Error(error));
  entry.resolve({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
    json: () => Promise.resolve().then(() => JSON.parse(text)),
  });
};

// The app does the timing out. This only has to exist: older browser engines
// lack it, and lib/ calls it on every request.
if (!AbortSignal.timeout) AbortSignal.timeout = () => undefined;

// Settings pushed from the PC by tablet/provision.sh, in the same names as the
// host's .env file. Without the file everything falls back to placeholders.
let env = {};
try {
  env = JSON.parse(app.read('config.json') || '{}');
} catch {
  app.log('config.json is unreadable, using placeholders');
}

const config = loadConfig(env);
const store = createStore(config, {
  fetchImpl: appFetch,
  log: (text) => app.log(String(text)),
  locationFile: 'locations.json',
  prefsFile: 'settings.json',
  googleFile: 'google.json',
});

// One request from the dashboard page or the app, answered through the app.
window.statpadHandle = (id, method, target, body) => {
  handleApi(store, method, target, body)
    .then((answer) => {
      if (!answer) app.respond(id, 404, '{"error":"Not found."}');
      else app.respond(id, answer.status, JSON.stringify(answer.body));
    })
    .catch((err) => app.respond(id, 500, JSON.stringify({ error: String(err && err.message) })));
};

// Called by the app once a minute. Refreshes whatever is due.
window.statpadTick = () => {
  store.refreshDue().catch(() => {});
};

store.refreshDue().then(() => app.log(`host ready tz=${config.tz} placeholders=${config.placeholders.join(',') || 'none'}`));
app.ready();
