// The data requests the dashboard page makes, and what answers them. Shared by
// the host on a PC (server.js) and by the copy that runs inside the kiosk app
// on the tablet (tablet/main.js), so both answer the page the same way.

const json = (body, status = 200) => ({ status, body });
const UNREADABLE = { error: 'Could not read that request.' };

// Answers one request. `target` is the path with its query, such as
// "/api/locations/search?q=paris". Returns { status, body } with a body ready
// for JSON, or null when the path is not a data request.
export async function handleApi(store, method, target, bodyText = '') {
  let url;
  try {
    url = new URL(target, 'http://host');
  } catch {
    return null;
  }
  const path = url.pathname;

  if (method === 'POST') {
    const change = { '/api/event': 'create', '/api/event/update': 'update', '/api/event/delete': 'delete' }[path];
    if (!change && !['/api/location', '/api/location/forget', '/api/settings'].includes(path)) return null;
    let input;
    try {
      input = JSON.parse(bodyText);
    } catch {
      return json(UNREADABLE, 400);
    }
    if (change) {
      try {
        if (!(await store.changeEvent(change, input))) return json({ error: 'That change is not allowed.' }, 400);
        return json(store.snapshot());
      } catch (err) {
        return json({ error: err.message }, 502);
      }
    }
    try {
      // Besides events, the page may change two things: the weather location
      // and the saved settings.
      if (path === '/api/location') {
        if (!(await store.setLocation(input))) return json({ error: 'That is not a usable location.' }, 400);
      } else if (path === '/api/location/forget') {
        if (!(await store.forgetLocation(input))) return json({ error: 'That location could not be removed.' }, 400);
      } else {
        await store.setSettings(input);
      }
      return json(store.snapshot());
    } catch {
      return json(UNREADABLE, 400);
    }
  }

  if (method !== 'GET' && method !== 'HEAD') return null;
  if (path === '/api/dashboard') return json(store.snapshot());
  if (path === '/api/wake') return json(store.wake());
  if (path === '/api/locations/search') {
    try {
      return json({ results: await store.search(url.searchParams.get('q') || '') });
    } catch {
      return json({ results: [], error: 'Place lookup is unavailable right now.' });
    }
  }
  return null;
}
