// Keeps the latest good copy of each data source and refreshes it on a timer.
// When a refresh fails, the last good copy stays and is marked with its age, so
// the page can keep showing something and say how old it is.

import { fetchAlerts, normalizeAlerts } from './alerts.js';
import { fetchCalendarText, parseCalendar, sampleCalendarText } from './calendar.js';
import { createGoogle, normalizeGoogle } from './google.js';
import { createLocationBook, searchPlaces } from './locations.js';
import { createPrefs } from './prefs.js';
import { fetchWeather, normalizeWeather } from './weather.js';

const MINUTE = 60000;

export function createStore(config, { fetchImpl = fetch, log = console.log, locationFile = null, prefsFile = null, googleFile = null } = {}) {
  // Once Google is connected it replaces the calendar link: it shows every
  // calendar on the account and allows changes.
  const google = createGoogle(config, { fetchImpl, file: googleFile });
  const book = createLocationBook(locationFile, config.location);
  // The environment only supplies the defaults. Saved settings win.
  const prefs = createPrefs(prefsFile, { units: config.units });
  // Weather and alerts are fetched for the current location, in its own time
  // zone. Bumped on every location change so a slow answer for the previous
  // place is thrown away instead of shown.
  let generation = 0;
  const place = () => {
    const loc = book.current();
    return { ...config, lat: loc.lat, lon: loc.lon, tz: loc.tz, units: prefs.get('units') };
  };

  const sources = {
    weather: { every: 10 * MINUTE, raw: null, fetchedAt: 0, error: null },
    calendar: { every: 5 * MINUTE, raw: null, fetchedAt: 0, error: null },
    alerts: { every: 2 * MINUTE, raw: null, fetchedAt: 0, error: null },
  };

  const loaders = {
    weather: () => fetchWeather(place(), fetchImpl),
    calendar: async () => {
      if (google.connected()) {
        // The link is still read alongside, for the few events Google only
        // shows to their owner. If it fails, Google's events are shown alone.
        const [fromGoogle, linkText] = await Promise.all([
          google.loadEvents(),
          config.icsUrl ? fetchCalendarText(config, fetchImpl).catch(() => '') : '',
        ]);
        return { ...fromGoogle, linkText };
      }
      return config.icsUrl ? fetchCalendarText(config, fetchImpl) : null;
    },
    alerts: () => fetchAlerts(place(), fetchImpl),
  };

  async function refresh(name) {
    const source = sources[name];
    const started = generation;
    try {
      const raw = await loaders[name]();
      if (started !== generation && name !== 'calendar') return;
      source.raw = raw;
      source.fetchedAt = Date.now();
      source.error = null;
    } catch (err) {
      if (started !== generation && name !== 'calendar') return;
      source.error = err.message;
      log(`[${name}] refresh failed: ${err.message}`);
    }
  }

  async function refreshAll() {
    await Promise.all(Object.keys(sources).map(refresh));
  }

  function start() {
    const timers = Object.keys(sources).map((name) => {
      const t = setInterval(() => refresh(name), sources[name].every);
      // Node only: do not keep the process alive for these alone.
      if (t.unref) t.unref();
      return t;
    });
    return () => timers.forEach(clearInterval);
  }

  // For where timers cannot be trusted, such as a page nobody is looking at on
  // the tablet: call this about once a minute and it refreshes whatever is due.
  const lastTried = {};
  async function refreshDue(now = Date.now()) {
    const due = Object.keys(sources).filter((name) => now - (lastTried[name] || 0) >= sources[name].every);
    for (const name of due) lastTried[name] = now;
    await Promise.all(due.map(refresh));
    // A source that failed is tried again at the next call, not a full interval
    // later: at boot the first try usually comes before the wifi is up.
    for (const name of due) if (sources[name].error) delete lastTried[name];
    return due;
  }

  function status(name, now) {
    const s = sources[name];
    return {
      ok: !s.error && s.fetchedAt > 0,
      fetchedAt: s.fetchedAt || null,
      // Stale once three refreshes in a row have been missed.
      stale: s.fetchedAt > 0 && now - s.fetchedAt > s.every * 3,
      error: s.error,
    };
  }

  // The single document the page draws from.
  function snapshot(now = new Date()) {
    const nowMs = now.getTime();
    const out = {
      now: nowMs,
      tz: config.tz,
      place: book.current().name,
      locations: { current: book.current(), recent: book.recent() },
      settings: prefs.all(),
      placeholders: placeholders(),
      status: {
        weather: status('weather', nowMs),
        calendar: status('calendar', nowMs),
        alerts: status('alerts', nowMs),
      },
      weather: null,
      agenda: [],
      alerts: [],
    };

    if (sources.weather.raw) {
      try {
        out.weather = normalizeWeather(sources.weather.raw, place(), now);
      } catch (err) {
        out.status.weather = { ...out.status.weather, ok: false, error: err.message };
      }
    }

    const raw = sources.calendar.raw;
    const fromGoogle = google.connected() && raw && typeof raw === 'object';
    out.calendar = {
      // Whether events can be changed from the dashboard, and where new ones may go.
      canEdit: Boolean(fromGoogle),
      calendars: fromGoogle ? raw.calendars.filter((c) => c.writable).map((c) => ({ id: c.id, name: c.name, primary: c.primary })) : [],
      problem: google.problem(),
    };
    try {
      if (fromGoogle) {
        out.agenda = normalizeGoogle(raw, config, now, raw.linkText);
      } else if (!google.connected()) {
        const text = config.icsUrl ? raw : sampleCalendarText(now);
        if (typeof text === 'string' && text) out.agenda = parseCalendar(text, config, now);
        if (!config.icsUrl) out.status.calendar = { ok: true, fetchedAt: nowMs, stale: false, error: null };
      }
    } catch (err) {
      out.status.calendar = { ...out.status.calendar, ok: false, error: `Could not read calendar: ${err.message}` };
    }

    if (sources.alerts.raw) {
      try {
        out.alerts = normalizeAlerts(sources.alerts.raw, now);
      } catch (err) {
        out.status.alerts = { ...out.status.alerts, ok: false, error: err.message };
      }
    }
    return out;
  }

  function placeholders() {
    const list = config.placeholders.filter((p) => !(p === 'calendar' && google.connected()));
    if (!book.chosen() && !config.hasLocation) list.unshift('location');
    return list;
  }

  // Switches the weather to another place and remembers it. The old place's
  // weather is dropped at once so it is never shown under the new name.
  async function setLocation(input) {
    const loc = book.select(input);
    if (!loc) return null;
    generation += 1;
    for (const name of ['weather', 'alerts']) {
      sources[name].raw = null;
      sources[name].fetchedAt = 0;
      sources[name].error = null;
    }
    await Promise.all([refresh('weather'), refresh('alerts')]);
    return loc;
  }

  // Forgets a saved location. If it was the one in use, the next most recent
  // takes over and its weather is fetched.
  async function forgetLocation(input) {
    const what = book.remove(input);
    if (what === 'current') {
      generation += 1;
      for (const name of ['weather', 'alerts']) {
        sources[name].raw = null;
        sources[name].fetchedAt = 0;
        sources[name].error = null;
      }
      await Promise.all([refresh('weather'), refresh('alerts')]);
    }
    return what;
  }

  // Changes saved settings. A change of units needs the weather fetched again,
  // since the weather service does the converting.
  async function setSettings(input) {
    const changed = prefs.update(input);
    if (changed.includes('units')) {
      generation += 1;
      sources.weather.raw = null;
      sources.weather.fetchedAt = 0;
      sources.weather.error = null;
      await refresh('weather');
    }
    return changed;
  }

  const search = (text) => searchPlaces(text, fetchImpl);

  // Creates, changes or deletes one event, then reads the calendar again so
  // the page shows what Google now holds. False means the request was refused
  // before it reached Google.
  async function changeEvent(kind, input) {
    if (!google.connected()) return false;
    let done = false;
    if (kind === 'create') done = await google.createEvent(input, config.tz);
    else if (kind === 'update') done = await google.updateEvent(input, config.tz);
    else if (kind === 'delete') done = await google.deleteEvent(input);
    if (done) await refresh('calendar');
    return done;
  }

  async function finishGoogleConnect(params) {
    await google.finishConnect(params);
    sources.calendar.raw = null;
    await refresh('calendar');
  }

  // Asked by the kiosk app while the screen is off. Only a take-shelter warning
  // is allowed to wake the tablet at night.
  function wake(now = new Date()) {
    const shelter = snapshot(now).alerts.find((a) => a.tier === 'shelter');
    return shelter ? { wake: true, reason: shelter.event, id: shelter.id } : { wake: false };
  }

  return { refresh, refreshAll, refreshDue, start, snapshot, wake, sources, setLocation, forgetLocation, setSettings, search, changeEvent, google, finishGoogleConnect };
}
