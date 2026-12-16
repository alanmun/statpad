// Keeps the latest good copy of each data source and refreshes it on a timer.
// When a refresh fails, the last good copy stays and is marked with its age, so
// the page can keep showing something and say how old it is.

import { fetchAlerts, normalizeAlerts } from './alerts.js';
import { fetchCalendarText, parseCalendar, sampleCalendarText } from './calendar.js';
import { fetchWeather, normalizeWeather } from './weather.js';

const MINUTE = 60000;

export function createStore(config, { fetchImpl = fetch, log = console.log } = {}) {
  const sources = {
    weather: { every: 10 * MINUTE, raw: null, fetchedAt: 0, error: null },
    calendar: { every: 5 * MINUTE, raw: null, fetchedAt: 0, error: null },
    alerts: { every: 2 * MINUTE, raw: null, fetchedAt: 0, error: null },
  };

  const loaders = {
    weather: () => fetchWeather(config, fetchImpl),
    calendar: () => (config.icsUrl ? fetchCalendarText(config, fetchImpl) : null),
    alerts: () => fetchAlerts(config, fetchImpl),
  };

  async function refresh(name) {
    const source = sources[name];
    try {
      source.raw = await loaders[name]();
      source.fetchedAt = Date.now();
      source.error = null;
    } catch (err) {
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
      t.unref();
      return t;
    });
    return () => timers.forEach(clearInterval);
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
      place: config.place,
      placeholders: config.placeholders,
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
        out.weather = normalizeWeather(sources.weather.raw, config, now);
      } catch (err) {
        out.status.weather = { ...out.status.weather, ok: false, error: err.message };
      }
    }

    try {
      const text = config.icsUrl ? sources.calendar.raw : sampleCalendarText(now);
      if (text) out.agenda = parseCalendar(text, config, now);
      if (!config.icsUrl) out.status.calendar = { ok: true, fetchedAt: nowMs, stale: false, error: null };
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

  // Asked by the kiosk app while the screen is off. Only a take-shelter warning
  // is allowed to wake the tablet at night.
  function wake(now = new Date()) {
    const shelter = snapshot(now).alerts.find((a) => a.tier === 'shelter');
    return shelter ? { wake: true, reason: shelter.event, id: shelter.id } : { wake: false };
  }

  return { refresh, refreshAll, start, snapshot, wake, sources };
}
