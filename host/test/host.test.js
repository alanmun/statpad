import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizeAlerts, tierOf } from '../lib/alerts.js';
import { parseCalendar, sampleCalendarText } from '../lib/calendar.js';
import { loadConfig } from '../lib/config.js';
import { createStore } from '../lib/store.js';
import { advisoryFor, kindOfCode, normalizeWeather } from '../lib/weather.js';
import { createServer } from '../server.js';

const config = loadConfig({});
const rawWeather = JSON.parse(readFileSync(new URL('../fixtures/open-meteo.json', import.meta.url)));
// The fixture was captured on the evening of 15 December 2026, Chicago time.
const fixtureNow = new Date('2026-12-16T03:30:00Z');

test('config falls back to placeholders and reports them', () => {
  assert.deepEqual(config.placeholders, ['location', 'calendar']);
  const real = loadConfig({ STATPAD_LAT: '1', STATPAD_LON: '2', STATPAD_TZ: 'UTC', STATPAD_ICS_URL: 'https://x' });
  assert.deepEqual(real.placeholders, []);
});

test('weather: today is found in the configured zone, not UTC', () => {
  const w = normalizeWeather(rawWeather, config, fixtureNow);
  assert.equal(w.todayKey, '2026-12-15');
  assert.equal(w.nowHourKey, '2026-12-15T21');
  assert.equal(w.days.filter((d) => d.isToday).length, 1);
  assert.equal(w.days.filter((d) => d.isPast).length, 3);
  assert.equal(w.days.length, 13);
  assert.ok(w.hours.some((h) => h.key === w.nowHourKey));
});

test('weather: every day has whole-number temperatures and an advisory', () => {
  const w = normalizeWeather(rawWeather, config, fixtureNow);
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
