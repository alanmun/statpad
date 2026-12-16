import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizeAlerts, tierOf } from '../lib/alerts.js';
import { parseCalendar, plain, sampleCalendarText } from '../lib/calendar.js';
import { loadConfig } from '../lib/config.js';
import { createPrefs } from '../lib/prefs.js';
import { clean, createLocationBook, parseQuery, searchPlaces } from '../lib/locations.js';
import { mkdtempSync, readFileSync as readFile } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/store.js';
import { advisoryFor, kindOfCode, normalizeWeather } from '../lib/weather.js';
import { createServer } from '../server.js';

const config = loadConfig({ STATPAD_TZ: 'America/Chicago' });
const weatherPlace = { ...config, ...config.location };
const rawWeather = JSON.parse(readFileSync(new URL('../fixtures/open-meteo.json', import.meta.url)));
// The fixture was captured on the evening of 15 December 2026, Chicago time.
const fixtureNow = new Date('2026-12-16T03:30:00Z');

test('config: calendar placeholder is reported, home zone is separate from the weather zone', () => {
  assert.deepEqual(config.placeholders, ['calendar']);
  assert.equal(config.hasLocation, false);
  assert.equal(config.location.name, 'Chicago');
  const real = loadConfig({ STATPAD_LAT: '1', STATPAD_LON: '2', STATPAD_TZ: 'America/New_York', STATPAD_WEATHER_TZ: 'UTC', STATPAD_ICS_URL: 'https://x' });
  assert.deepEqual(real.placeholders, []);
  assert.equal(real.tz, 'America/New_York');
  assert.equal(real.location.tz, 'UTC');
});

test('weather: today is found in the configured zone, not UTC', () => {
  const w = normalizeWeather(rawWeather, weatherPlace, fixtureNow);
  assert.equal(w.todayKey, '2026-12-15');
  assert.equal(w.nowHourKey, '2026-12-15T21');
  assert.equal(w.days.filter((d) => d.isToday).length, 1);
  assert.equal(w.days.filter((d) => d.isPast).length, 3);
  assert.equal(w.days.length, 13);
  assert.ok(w.hours.some((h) => h.key === w.nowHourKey));
});

test('weather: every day has whole-number temperatures and an advisory', () => {
  const w = normalizeWeather(rawWeather, weatherPlace, fixtureNow);
  for (const d of w.days) {
    assert.ok(Number.isInteger(d.high) && Number.isInteger(d.low), d.key);
    assert.ok(d.advisory.title && d.advisory.detail, d.key);
  }
  assert.equal(w.units.temp, '°F');
});

test('weather codes map to drawable conditions', () => {
  assert.equal(kindOfCode(0), 'clear');
  assert.equal(kindOfCode(63), 'rain');
  assert.equal(kindOfCode(73), 'snow');
  assert.equal(kindOfCode(95), 'storm');
});

test('advisory: rain names the wet hours', () => {
  const day = { kind: 'rain', snow: 0, precipChance: 80, feelsLow: 50, feelsHigh: 60, gusts: 5, uv: 2 };
  const hours = [13, 14, 15].map((hour) => ({ hour, precipChance: 70 }));
  const a = advisoryFor(day, hours, 'fahrenheit');
  assert.equal(a.kind, 'umbrella');
  assert.match(a.detail, /1 PM to 4 PM/);
});

test('advisory: a cold dry day says bundle up, a mild one says all clear', () => {
  const cold = { kind: 'clear', snow: 0, precipChance: 0, feelsLow: 12, feelsHigh: 25, gusts: 10, uv: 1 };
  assert.equal(advisoryFor(cold, [], 'fahrenheit').kind, 'bundle');
  const mild = { ...cold, feelsLow: 55, feelsHigh: 68 };
  assert.equal(advisoryFor(mild, [], 'fahrenheit').kind, 'none');
});

test('alerts: only real warnings count, never watches or advisories', () => {
  assert.equal(tierOf({ event: 'Tornado Warning', status: 'Actual' }), 'shelter');
  assert.equal(tierOf({ event: 'Severe Thunderstorm Warning', status: 'Actual' }), 'warning');
  assert.equal(tierOf({ event: 'Tornado Watch', status: 'Actual' }), null);
  assert.equal(tierOf({ event: 'Winter Weather Advisory', status: 'Actual' }), null);
  assert.equal(tierOf({ event: 'Tornado Warning', status: 'Test' }), null);
  assert.equal(
    tierOf({ event: 'Flash Flood Warning', parameters: { flashFloodDamageThreat: ['CATASTROPHIC'] } }),
    'shelter',
  );
});

test('alerts: expired ones are dropped and shelter sorts first', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  const feature = (event, ends) => ({ properties: { id: event, event, status: 'Actual', ends, instruction: 'Move to a basement. Stay away from windows.' } });
  const out = normalizeAlerts({
    features: [
      feature('Severe Thunderstorm Warning', '2026-06-01T13:00:00Z'),
      feature('Tornado Warning', '2026-06-01T12:30:00Z'),
      feature('Flash Flood Warning', '2026-06-01T11:00:00Z'),
      feature('Wind Advisory', '2026-06-01T13:00:00Z'),
    ],
  }, now);
  assert.deepEqual(out.map((a) => a.event), ['Tornado Warning', 'Severe Thunderstorm Warning']);
  assert.equal(out[0].instruction, 'Move to a basement.');
});

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VTIMEZONE', 'TZID:America/New_York',
  'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'END:VTIMEZONE',
  // 7 PM New York is 6 PM Chicago.
  'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=America/New_York:20261215T190000', 'DTEND;TZID=America/New_York:20261215T200000', 'SUMMARY:Dinner', 'END:VEVENT',
  // Weekly since 2020, with this week moved an hour later.
  'BEGIN:VEVENT', 'UID:b', 'DTSTART:20200107T150000Z', 'DTEND:20200107T160000Z', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Standup', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:b', 'RECURRENCE-ID:20261222T150000Z', 'DTSTART:20261222T160000Z', 'DTEND:20261222T170000Z', 'SUMMARY:Standup (moved)', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c', 'DTSTART;VALUE=DATE:20261217', 'DTEND;VALUE=DATE:20261219', 'SUMMARY:Trip', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:d', 'DTSTART:20261210T150000Z', 'DTEND:20261210T160000Z', 'SUMMARY:Last week', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:e', 'STATUS:CANCELLED', 'DTSTART:20261216T150000Z', 'DTEND:20261216T160000Z', 'SUMMARY:Cancelled', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('calendar: zones, repeats, moved occurrences, all-day spans and past events', () => {
  const now = new Date('2026-12-15T18:00:00Z'); // noon in Chicago
  const days = parseCalendar(ICS, config, now);
  const flat = days.flatMap((d) => d.events.map((e) => `${d.key} ${e.timeLabel} ${e.title}`));
  assert.deepEqual(flat, [
    '2026-12-15 9:00 AM Standup',
    '2026-12-15 6:00 PM Dinner',
    '2026-12-17 All day Trip',
    '2026-12-18 All day Trip',
    '2026-12-22 10:00 AM Standup (moved)',
    '2026-12-29 9:00 AM Standup',
  ]);
  assert.equal(days[0].isToday, true);
  assert.equal(days[0].weekday, 'Tuesday');
  assert.equal(days[0].dayNum, 15);
});

test('calendar: the sample calendar parses and has an event starting soon', () => {
  const now = new Date('2026-12-15T18:00:00Z');
  const days = parseCalendar(sampleCalendarText(now), config, now);
  const first = days[0].events[0];
  assert.equal(first.startMs - now.getTime(), 25 * 60000);
  assert.ok(days.length >= 4);
});

test('server: serves the page, the data and nothing outside the public folder', async () => {
  const fetchImpl = async (url) => {
    const body = String(url).includes('open-meteo') ? rawWeather : { features: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  const server = createServer(store).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);

    const data = await (await fetch(`${base}/api/dashboard`)).json();
    assert.equal(data.place, 'Chicago');
    assert.ok(data.weather.days.length > 0);
    assert.ok(data.agenda.length > 0);
    assert.deepEqual(data.alerts, []);
    assert.equal(data.status.weather.ok, true);

    assert.deepEqual(await (await fetch(`${base}/api/wake`)).json(), { wake: false });
    assert.equal((await fetch(`${base}/%2e%2e/server.js`)).status, 404);
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
    assert.equal((await fetch(`${base}/api/dashboard`, { method: 'POST' })).status, 405);
    assert.deepEqual(data.placeholders, ['location', 'calendar']);
    assert.equal(data.locations.current.name, 'Chicago');
  } finally {
    server.close();
  }
});

test('store: a failed refresh keeps the last good data and records the error', async () => {
  let fail = false;
  const fetchImpl = async (url) => {
    if (fail) throw new Error('network down');
    const body = String(url).includes('open-meteo') ? rawWeather : { features: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  fail = true;
  await store.refreshAll();
  const snap = store.snapshot();
  assert.ok(snap.weather, 'old weather is still served');
  assert.equal(snap.status.weather.ok, false);
  assert.equal(snap.status.weather.error, 'network down');
});

test('store: a take-shelter warning asks the tablet to wake', async () => {
  const ends = new Date(Date.now() + 3600000).toISOString();
  const fetchImpl = async (url) => {
    const body = String(url).includes('open-meteo')
      ? rawWeather
      : { features: [{ properties: { id: 'x1', event: 'Tornado Warning', status: 'Actual', ends } }] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  assert.deepEqual(store.wake(), { wake: true, reason: 'Tornado Warning', id: 'x1' });
});

// ---------- weather locations ----------

const ARLINGTONS = {
  results: [
    { name: 'Arlington', admin1: 'Texas', country: 'United States', country_code: 'US', latitude: 32.73569, longitude: -97.10807, timezone: 'America/Chicago' },
    { name: 'Arlington', admin1: 'Virginia', country: 'United States', country_code: 'US', latitude: 38.88101, longitude: -77.10428, timezone: 'America/New_York' },
    { name: 'Arlington', admin1: 'Massachusetts', country: 'United States', country_code: 'US', latitude: 42.41537, longitude: -71.15644, timezone: 'America/New_York' },
  ],
};
const PITTSBURGH = { name: 'Pittsburgh', region: 'Pennsylvania', lat: 40.4406, lon: -79.9959, tz: 'America/New_York' };

test('locations: a typed state or country is split off as a hint', () => {
  assert.deepEqual(parseQuery('Arlington VA'), { name: 'Arlington', hint: 'VA' });
  assert.deepEqual(parseQuery('arlington, virginia'), { name: 'arlington', hint: 'virginia' });
  assert.deepEqual(parseQuery('  New   York '), { name: 'New York', hint: '' });
  assert.deepEqual(parseQuery('Paris, France'), { name: 'Paris', hint: 'France' });
  // "La" is a state code, but a two-word name ending in a real word stays whole.
  assert.deepEqual(parseQuery('Baton Rouge'), { name: 'Baton Rouge', hint: '' });
});

test('locations: the hint picks the right place among same-named ones', async () => {
  const seen = [];
  const fetchImpl = async (url) => { seen.push(String(url)); return { ok: true, json: async () => ARLINGTONS }; };
  const va = await searchPlaces('Arlington VA', fetchImpl);
  assert.equal(va.length, 1);
  assert.equal(va[0].region, 'Virginia');
  assert.match(seen[0], /name=Arlington&/);
  assert.equal((await searchPlaces('Arlington', fetchImpl)).length, 3);
  // A hint that matches nothing shows everything instead of an empty list.
  assert.equal((await searchPlaces('Arlington, Narnia', fetchImpl)).length, 3);
  assert.deepEqual(await searchPlaces('A', fetchImpl), []);
});

test('locations: bad input is refused', () => {
  assert.equal(clean({ name: 'X', lat: 91, lon: 0, tz: 'UTC' }), null);
  assert.equal(clean({ name: 'X', lat: 1, lon: 2, tz: 'Not/AZone' }), null);
  assert.equal(clean({ name: '', lat: 1, lon: 2, tz: 'UTC' }), null);
  assert.equal(clean({ name: 'X', lat: 'abc', lon: 2, tz: 'UTC' }), null);
  assert.equal(clean(null), null);
  assert.deepEqual(clean({ name: ' X ', lat: '1.234567', lon: 2, tz: 'UTC', extra: 'dropped' }), { name: 'X', region: '', lat: 1.2346, lon: 2, tz: 'UTC' });
});

test('locations: the last ten are kept, newest first, without repeats, across restarts', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'statpad-')), 'data', 'locations.json');
  const book = createLocationBook(file, config.location);
  assert.equal(book.chosen(), false);
  assert.equal(book.current().name, 'Chicago');

  for (let i = 0; i < 12; i += 1) book.select({ name: `Town ${i}`, lat: i, lon: i, tz: 'UTC' });
  assert.equal(book.recent().length, 10);
  assert.equal(book.current().name, 'Town 11');
  assert.equal(book.recent()[9].name, 'Town 2');

  // Picking an older one again moves it to the front instead of adding a copy.
  book.select({ name: 'Town 5', lat: 5, lon: 5, tz: 'UTC' });
  assert.equal(book.recent().length, 10);
  assert.deepEqual(book.recent().slice(0, 2).map((r) => r.name), ['Town 5', 'Town 11']);
  assert.equal(book.select({ name: 'Bad', lat: 999, lon: 0, tz: 'UTC' }), null);

  const reopened = createLocationBook(file, config.location);
  assert.equal(reopened.chosen(), true);
  assert.equal(reopened.current().name, 'Town 5');
  assert.equal(JSON.parse(readFile(file, 'utf8')).recent.length, 10);
});

test('locations: choosing one refetches weather for it and keeps the home clock zone', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    const body = String(url).includes('open-meteo') ? rawWeather : { features: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  asked.length = 0;
  const server = createServer(store).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(`${base}/api/location`, { method: 'POST', body });
  try {
    const res = await post(JSON.stringify(PITTSBURGH));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.place, 'Pittsburgh');
    assert.equal(data.tz, 'America/Chicago', 'the clock stays on home time');
    assert.deepEqual(data.locations.recent.map((r) => r.name), ['Pittsburgh', 'Chicago']);
    assert.deepEqual(data.placeholders, ['calendar']);
    assert.ok(asked.some((u) => u.includes('latitude=40.4406') && u.includes('America%2FNew_York')));
    assert.ok(asked.some((u) => u.includes('alerts/active?point=40.4406,-79.9959')));

    assert.equal((await post('{"name":"x","lat":500,"lon":0,"tz":"UTC"}')).status, 400);
    assert.equal((await post('not json')).status, 400);
    assert.equal((await post('x'.repeat(5000))).status, 400);
    assert.equal((await (await fetch(`${base}/api/dashboard`)).json()).place, 'Pittsburgh');
  } finally {
    server.close();
  }
});

// ---------- saved settings ----------

test('settings: the environment is only the default, a saved choice wins and survives restarts', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'statpad-')), 'data', 'settings.json');
  const prefs = createPrefs(file, { units: 'fahrenheit' });
  assert.equal(prefs.get('units'), 'fahrenheit');
  assert.deepEqual(prefs.update({ units: 'celsius' }), ['units']);
  assert.deepEqual(prefs.update({ units: 'celsius' }), [], 'no change, nothing to do');
  assert.deepEqual(prefs.update({ units: 'kelvin', port: 1, anything: 'else' }), [], 'unknown values and keys are ignored');
  assert.deepEqual(prefs.update(null), []);
  // Restarted with the environment still saying fahrenheit: the saved choice wins.
  assert.equal(createPrefs(file, { units: 'fahrenheit' }).get('units'), 'celsius');
});

test('settings: switching units refetches the weather in the new units', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    const body = String(url).includes('open-meteo') ? rawWeather : { features: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  assert.equal(store.snapshot().settings.units, 'fahrenheit');
  assert.equal(store.snapshot().weather.units.temp, '°F');
  asked.length = 0;
  const server = createServer(store).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/settings`, { method: 'POST', body: '{"units":"celsius"}' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.settings.units, 'celsius');
    assert.equal(data.weather.units.temp, '°C');
    assert.equal(data.weather.units.wind, 'km/h');
    assert.ok(asked.some((u) => u.includes('temperature_unit=celsius') && u.includes('wind_speed_unit=kmh')));
    assert.ok(!asked.some((u) => u.includes('alerts')), 'alerts do not depend on units');
    assert.equal((await fetch(`${base}/api/settings`, { method: 'POST', body: 'nope' })).status, 400);
  } finally {
    server.close();
  }
});

test('locations: one can be thrown away, but never the last', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    const body = String(url).includes('open-meteo') ? rawWeather : { features: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  };
  const store = createStore(config, { fetchImpl, log: () => {} });
  await store.refreshAll();
  const chicago = store.snapshot().locations.current;
  await store.setLocation(PITTSBURGH);
  await store.setLocation({ name: 'Arlington', region: 'Virginia', lat: 38.881, lon: -77.1043, tz: 'America/New_York' });
  const names = () => store.snapshot().locations.recent.map((r) => r.name);
  assert.deepEqual(names(), ['Arlington', 'Pittsburgh', 'Chicago']);

  // Throwing away one that is not in use changes nothing else and fetches nothing.
  asked.length = 0;
  assert.equal(await store.forgetLocation(chicago), 'other');
  assert.deepEqual(names(), ['Arlington', 'Pittsburgh']);
  assert.equal(asked.length, 0);

  // Throwing away the one in use hands over to the next and fetches its weather.
  assert.equal(await store.forgetLocation({ name: 'Arlington', lat: 38.881, lon: -77.1043, tz: 'America/New_York' }), 'current');
  assert.deepEqual(names(), ['Pittsburgh']);
  assert.ok(asked.some((u) => u.includes('latitude=40.4406')));
  assert.equal(store.snapshot().place, 'Pittsburgh');

  assert.equal(await store.forgetLocation(PITTSBURGH), null, 'the last one stays');
  assert.equal(await store.forgetLocation(chicago), null, 'already gone');

  const server = createServer(store).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await store.setLocation(chicago);
    const res = await fetch(`${base}/api/location/forget`, { method: 'POST', body: JSON.stringify(PITTSBURGH) });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).locations.recent.map((r) => r.name), ['Chicago']);
    assert.equal((await fetch(`${base}/api/location/forget`, { method: 'POST', body: JSON.stringify(chicago) })).status, 400);
  } finally {
    server.close();
  }
});

test('calendar: notes lose their markup but keep where links point', () => {
  assert.equal(plain('<b>Bring</b> ID.<br><a href="https://example.com/a?x=1&amp;y=2">Join here</a>', 600), 'Bring ID. Join here https://example.com/a?x=1&y=2');
  assert.equal(plain('<a href="https://example.com/">https://example.com/</a>', 600), 'https://example.com/');
  assert.equal(plain('one two https://example.com/very/long/address', 20), 'one two…');
});

// A stand-in for Google: one writable calendar with one event, one read-only.
function fakeGoogle(calls) {
  const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  return async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    calls.push({ method, url: u, body: opts.body ? String(opts.body) : '' });
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(opts.body);
      if (form.get('grant_type') === 'authorization_code') return json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 });
      return json({ access_token: 'at2', expires_in: 3600 });
    }
    if (u.includes('/users/me/calendarList')) {
      return json({ items: [
        { id: 'me@example.com', summary: 'Mine', primary: true, selected: true, accessRole: 'owner', defaultReminders: [{ method: 'popup', minutes: 30 }] },
        { id: 'other@example.com', summary: 'Shared', selected: true, accessRole: 'reader' },
        { id: 'hidden@example.com', summary: 'Unticked', accessRole: 'owner' },
      ] });
    }
    if (method === 'GET' && u.includes('/events/m1/instances')) return json({ items: [{ id: 'm1_a' }, { id: 'm1_b' }] });
    if (method === 'GET' && u.includes('/events/m1')) {
      return json({ id: 'm1', summary: 'Standup', description: 'notes', start: { dateTime: '2026-12-04T10:00:00-05:00' }, end: { dateTime: '2026-12-04T10:30:00-05:00' }, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=10'] });
    }
    if (method === 'GET' && u.includes('/calendars/me%40example.com/events')) {
      return json({ items: [
        { id: 'ev1', summary: 'Dentist', location: 'Main St', start: { dateTime: '2026-12-16T15:00:00-05:00' }, end: { dateTime: '2026-12-16T16:00:00-05:00' }, reminders: { useDefault: true } },
        { id: 'm1_20261218T150000Z', recurringEventId: 'm1', summary: 'Standup', originalStartTime: { dateTime: '2026-12-18T10:00:00-05:00' }, start: { dateTime: '2026-12-18T10:00:00-05:00' }, end: { dateTime: '2026-12-18T10:30:00-05:00' }, reminders: { useDefault: true } },
        { id: 'gone', status: 'cancelled', start: { dateTime: '2026-12-16T10:00:00-05:00' } },
      ] });
    }
    if (method === 'GET' && u.includes('/calendars/other%40example.com/events')) {
      return json({ items: [{ id: 'ev2', summary: 'Trip', start: { date: '2026-12-17' }, end: { date: '2026-12-19' }, reminders: { useDefault: false } }] });
    }
    if (method === 'DELETE') return { ok: true, status: 204, json: async () => null };
    if (method === 'POST' || method === 'PATCH') return json({ id: 'new' });
    return json({ error: { message: 'unexpected' } }, 404);
  };
}

test('google: sign-in, reading every ticked calendar, and which events may be changed', async () => {
  const { createGoogle, normalizeGoogle } = await import('../lib/google.js');
  const calls = [];
  const cfg = { ...loadConfig({ STATPAD_TZ: 'America/New_York', STATPAD_GOOGLE_CLIENT_ID: 'id', STATPAD_GOOGLE_CLIENT_SECRET: 'secret' }) };
  const g = createGoogle(cfg, { fetchImpl: fakeGoogle(calls) });
  assert.equal(g.connected(), false);
  const url = new URL(g.beginConnect('http://127.0.0.1:8787/api/google/callback'));
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  await assert.rejects(g.finishConnect(new URLSearchParams({ state: 'wrong', code: 'c' })));
  const again = new URL(g.beginConnect('http://127.0.0.1:8787/api/google/callback'));
  await g.finishConnect(new URLSearchParams({ state: again.searchParams.get('state'), code: 'c' }));
  assert.equal(g.connected(), true);

  const now = new Date('2026-12-16T14:00:00Z');
  const raw = await g.loadEvents(now);
  assert.deepEqual(raw.calendars.map((c) => c.id), ['me@example.com', 'other@example.com']);
  const days = normalizeGoogle(raw, cfg, now);
  assert.deepEqual(days.map((d) => d.key), ['2026-12-16', '2026-12-17', '2026-12-18']);
  const dentist = days[0].events[0];
  assert.equal(dentist.timeLabel, '3:00 PM');
  assert.deepEqual(dentist.edit, { calendarId: 'me@example.com', eventId: 'ev1', calendar: 'Mine', canEdit: true, repeats: false, repeat: 'none', startKey: '2026-12-16', endKey: '2026-12-16', startMin: 900, endMin: 960, reminders: [30] });
  assert.equal(days[1].events[0].edit.canEdit, false);
  assert.equal(days[1].events[0].edit.endKey, '2026-12-18');

  // The link adds what Google held back, and does not repeat what it sent.
  const ics = (uid, title) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART:20261216T171500Z\r\nDTEND:20261216T181500Z\r\nEND:VEVENT\r\n`;
  raw.events[0].iCalUID = 'same@google.com';
  const merged = normalizeGoogle(raw, cfg, now, `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ics('same@google.com', 'Dentist')}${ics('mail@google.com', 'Reservation')}END:VCALENDAR\r\n`);
  assert.deepEqual(merged[0].events.map((e) => [e.title, Boolean(e.edit)]), [['Reservation', false], ['Dentist', true]]);
});

test('google: changes are checked before they are sent', async () => {
  const { createGoogle } = await import('../lib/google.js');
  const calls = [];
  const cfg = loadConfig({ STATPAD_TZ: 'America/New_York', STATPAD_GOOGLE_CLIENT_ID: 'id', STATPAD_GOOGLE_CLIENT_SECRET: 'secret' });
  const g = createGoogle(cfg, { fetchImpl: fakeGoogle(calls) });
  const u = new URL(g.beginConnect('http://127.0.0.1:1/cb'));
  await g.finishConnect(new URLSearchParams({ state: u.searchParams.get('state'), code: 'c' }));
  await g.loadEvents(new Date('2026-12-16T14:00:00Z'));
  const sent = () => calls.filter((c) => ['POST', 'PATCH', 'DELETE'].includes(c.method) && c.url.includes('/calendar/v3/'));
  const good = { title: 'Lunch', startKey: '2026-12-18', endKey: '2026-12-18', startMin: 720, endMin: 780, reminders: [10, 60] };

  assert.equal(await g.createEvent(good, cfg.tz), true);
  const made = JSON.parse(sent()[0].body);
  assert.equal(made.start.dateTime, '2026-12-18T12:00:00');
  assert.equal(made.start.timeZone, 'America/New_York');
  assert.deepEqual(made.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }, { method: 'popup', minutes: 60 }] });

  assert.equal(await g.updateEvent({ ...good, allDay: true, endKey: '2026-12-19', calendarId: 'me@example.com', eventId: 'ev1' }, cfg.tz), true);
  assert.equal(JSON.parse(sent()[1].body).end.date, '2026-12-20');
  assert.equal(await g.deleteEvent({ calendarId: 'me@example.com', eventId: 'ev1' }), true);
  assert.equal(sent().length, 3);

  // Refused without reaching Google: a read-only calendar, an event that is
  // not on the dashboard, an end before the start, a missing title.
  assert.equal(await g.updateEvent({ ...good, calendarId: 'other@example.com', eventId: 'ev2' }, cfg.tz), false);
  assert.equal(await g.deleteEvent({ calendarId: 'me@example.com', eventId: 'never-shown' }), false);
  assert.equal(await g.createEvent({ ...good, endMin: 600 }, cfg.tz), false);
  assert.equal(await g.createEvent({ ...good, title: '  ' }, cfg.tz), false);
  assert.equal(await g.createEvent({ ...good, reminders: [-5] }, cfg.tz), false);
  assert.equal(sent().length, 3);
});

test('google: a change to a repeating event can cover one, the rest, or all of the series', async () => {
  const { createGoogle } = await import('../lib/google.js');
  const calls = [];
  const cfg = loadConfig({ STATPAD_TZ: 'America/New_York', STATPAD_GOOGLE_CLIENT_ID: 'id', STATPAD_GOOGLE_CLIENT_SECRET: 'secret' });
  const g = createGoogle(cfg, { fetchImpl: fakeGoogle(calls) });
  const u = new URL(g.beginConnect('http://127.0.0.1:1/cb'));
  await g.finishConnect(new URLSearchParams({ state: u.searchParams.get('state'), code: 'c' }));
  await g.loadEvents(new Date('2026-12-16T14:00:00Z'));
  const sent = () => calls.filter((c) => ['POST', 'PATCH', 'DELETE'].includes(c.method) && c.url.includes('/calendar/v3/'));
  // Opened on the 18th, moved a day later and an hour later, made an hour long.
  const edit = { calendarId: 'me@example.com', eventId: 'm1_20261218T150000Z', title: 'Standup', startKey: '2026-12-19', endKey: '2026-12-19', startMin: 660, endMin: 720 };

  await g.updateEvent({ ...edit, scope: 'one' }, cfg.tz);
  assert.match(sent()[0].url, /events\/m1_20261218T150000Z$/);

  // All: the series keeps its own first day, shifted by the same amount.
  await g.updateEvent({ ...edit, scope: 'all' }, cfg.tz);
  assert.match(sent()[1].url, /events\/m1$/);
  assert.equal(JSON.parse(sent()[1].body).start.dateTime, '2026-12-05T11:00:00');
  assert.equal(JSON.parse(sent()[1].body).end.dateTime, '2026-12-05T12:00:00');

  // This and future: a new series from here with the times left over, then
  // the old one ends a second before this occurrence.
  await g.updateEvent({ ...edit, scope: 'future' }, cfg.tz);
  const made = JSON.parse(sent()[2].body);
  assert.equal(sent()[2].method, 'POST');
  assert.equal(made.start.dateTime, '2026-12-19T11:00:00');
  assert.deepEqual(made.recurrence, ['RRULE:FREQ=WEEKLY;COUNT=8']);
  assert.equal(made.description, 'notes');
  assert.deepEqual(JSON.parse(sent()[3].body), { recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20261218T145959Z'] });

  await g.deleteEvent({ ...edit, scope: 'future' });
  assert.equal(sent()[4].method, 'PATCH');
  await g.deleteEvent({ ...edit, scope: 'all' });
  assert.deepEqual([sent()[5].method, sent()[5].url.endsWith('/events/m1')], ['DELETE', true]);
  // An event that does not repeat ignores the choice.
  await g.updateEvent({ ...edit, eventId: 'ev1', scope: 'all' }, cfg.tz);
  assert.match(sent()[6].url, /events\/ev1$/);
});

test('google: how often an event repeats can be read and changed', async () => {
  const { createGoogle, normalizeGoogle, repeatOf } = await import('../lib/google.js');
  assert.equal(repeatOf(['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SA']), 'biweekly');
  assert.equal(repeatOf(['RRULE:FREQ=MONTHLY;UNTIL=20270101T000000Z']), 'monthly');
  assert.equal(repeatOf(['RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR']), 'custom');
  assert.equal(repeatOf(['RRULE:FREQ=MONTHLY;BYDAY=2TU']), 'custom');
  assert.equal(repeatOf(undefined), 'none');
  assert.equal(repeatOf(['RRULE:FREQ=MONTHLY;INTERVAL=3']), 'quarterly');
  assert.equal(repeatOf(['RRULE:FREQ=MONTHLY;INTERVAL=6;BYMONTHDAY=26']), 'halfyearly');

  const calls = [];
  const cfg = loadConfig({ STATPAD_TZ: 'America/New_York', STATPAD_GOOGLE_CLIENT_ID: 'id', STATPAD_GOOGLE_CLIENT_SECRET: 'secret' });
  const g = createGoogle(cfg, { fetchImpl: fakeGoogle(calls) });
  const u = new URL(g.beginConnect('http://127.0.0.1:1/cb'));
  await g.finishConnect(new URLSearchParams({ state: u.searchParams.get('state'), code: 'c' }));
  const now = new Date('2026-12-16T14:00:00Z');
  const days = normalizeGoogle(await g.loadEvents(now), cfg, now);
  assert.equal(days[2].events.find((e) => e.title === 'Standup').edit.repeat, 'weekly');
  const sent = () => calls.filter((c) => ['POST', 'PATCH', 'DELETE'].includes(c.method) && c.url.includes('/calendar/v3/'));
  const edit = { calendarId: 'me@example.com', eventId: 'm1_20261218T150000Z', title: 'Standup', startKey: '2026-12-18', endKey: '2026-12-18', startMin: 600, endMin: 630 };

  // One occurrence cannot take a rule of its own.
  assert.equal(await g.updateEvent({ ...edit, scope: 'one', repeat: 'monthly' }, cfg.tz), false);
  assert.equal(sent().length, 0);
  // From here on monthly: a new monthly series, the weekly one ends before it.
  await g.updateEvent({ ...edit, scope: 'future', repeat: 'monthly' }, cfg.tz);
  assert.deepEqual(JSON.parse(sent()[0].body).recurrence, ['RRULE:FREQ=MONTHLY']);
  assert.deepEqual(JSON.parse(sent()[1].body), { recurrence: ['RRULE:FREQ=WEEKLY;UNTIL=20261218T145959Z'] });
  // The whole series, from its own first day.
  await g.updateEvent({ ...edit, scope: 'all', repeat: 'biweekly' }, cfg.tz);
  assert.deepEqual(JSON.parse(sent()[2].body).recurrence, ['RRULE:FREQ=WEEKLY;INTERVAL=2']);
  assert.equal(JSON.parse(sent()[2].body).start.dateTime, '2026-12-04T10:00:00');
  // Unchanged choice leaves the rule alone.
  await g.updateEvent({ ...edit, scope: 'all', repeat: 'weekly' }, cfg.tz);
  assert.equal('recurrence' in JSON.parse(sent()[3].body), false);
  // A plain event made to repeat, and a new one that repeats.
  await g.updateEvent({ ...edit, eventId: 'ev1', repeat: 'yearly' }, cfg.tz);
  assert.deepEqual(JSON.parse(sent()[4].body).recurrence, ['RRULE:FREQ=YEARLY']);
  await g.createEvent({ title: 'New', startKey: '2026-12-20', endKey: '2026-12-20', startMin: 60, endMin: 120, repeat: 'daily' }, cfg.tz);
  assert.deepEqual(JSON.parse(sent()[5].body).recurrence, ['RRULE:FREQ=DAILY']);
  await g.updateEvent({ ...edit, scope: 'future', repeat: 'quarterly' }, cfg.tz);
  assert.deepEqual(JSON.parse(sent()[6].body).recurrence, ['RRULE:FREQ=MONTHLY;INTERVAL=3']);
});
