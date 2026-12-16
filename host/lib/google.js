// The Google Calendar connection: reads every calendar the signed-in account
// shows, and creates, changes and deletes events. The sign-in lives on the host
// only. The tablet never holds a Google login: it asks the host for one specific
// change at a time.
//
// The client ID and secret come from the environment. The sign-in itself (a
// refresh token) is saved in the data folder, readable by this user only.

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { plain, groupEvents, readCalendar } from './calendar.js';
import { addDays, clockLabel, dayKey, zonedParts } from './time.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/calendar/v3';
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];
const WINDOW_DAYS = 14;
const MAX_REMINDERS = 5;
const MAX_REMINDER_MINUTES = 40320; // four weeks, Google's own limit

// How often an event repeats, as the dashboard offers it. A rule that is none
// of these (every third Tuesday, several weekdays) is "custom": shown, and left
// exactly as it is unless another choice is picked.
const REPEAT_RULES = { daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', quarterly: 'FREQ=MONTHLY;INTERVAL=3', halfyearly: 'FREQ=MONTHLY;INTERVAL=6', yearly: 'FREQ=YEARLY' };

export function repeatOf(recurrence) {
  const rules = (recurrence || []).filter((line) => line.startsWith('RRULE:'));
  if (!rules.length) return 'none';
  if (rules.length > 1) return 'custom';
  const p = {};
  for (const part of rules[0].slice(6).split(';')) {
    const [k, v] = part.split('=');
    if (k) p[k.toUpperCase()] = v || '';
  }
  const every = Number(p.INTERVAL || 1);
  const plainDay = !p.BYDAY || /^[A-Z]{2}$/.test(p.BYDAY);
  const extra = Object.keys(p).some((k) => !['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'COUNT', 'UNTIL', 'WKST'].includes(k));
  if (extra || !plainDay) return 'custom';
  if (p.FREQ === 'DAILY' && every === 1) return 'daily';
  if (p.FREQ === 'WEEKLY' && every === 1) return 'weekly';
  if (p.FREQ === 'WEEKLY' && every === 2) return 'biweekly';
  if (p.FREQ === 'MONTHLY' && every === 1 && !p.BYDAY) return 'monthly';
  if (p.FREQ === 'MONTHLY' && every === 3 && !p.BYDAY) return 'quarterly';
  if (p.FREQ === 'MONTHLY' && every === 6 && !p.BYDAY) return 'halfyearly';
  if (p.FREQ === 'YEARLY' && every === 1 && !p.BYDAY) return 'yearly';
  return 'custom';
}

// The rule lines for a choice, keeping the date an existing series ends on.
function ruleLines(repeat, oldRecurrence) {
  if (repeat === 'none') return [];
  const until = /UNTIL=[0-9TZ]+/i.exec((oldRecurrence || []).join(';'));
  return [`RRULE:${REPEAT_RULES[repeat]}${until ? `;${until[0]}` : ''}`];
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createGoogle(config, { fetchImpl = fetch, file = null } = {}) {
  const configured = Boolean(config.googleClientId && config.googleClientSecret);
  let refreshToken = '';
  let access = { token: '', until: 0 };
  let pending = null;
  // Set when Google refuses the saved sign-in, so the page can say so.
  let problem = '';

  if (file) {
    try {
      refreshToken = String(JSON.parse(readFileSync(file, 'utf8')).refreshToken || '');
    } catch {
      // Not connected yet.
    }
  }

  function save() {
    if (!file) return;
    if (!refreshToken) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify({ refreshToken }), { mode: 0o600 });
    chmodSync(`${file}.tmp`, 0o600);
    renameSync(`${file}.tmp`, file);
  }

  // Step one of the sign-in: the address to open in a browser on the host.
  function beginConnect(redirectUri) {
    if (!configured) throw new Error('The Google client ID and secret are not set.');
    const verifier = b64url(randomBytes(32));
    const state = b64url(randomBytes(16));
    pending = { verifier, state, redirectUri, until: Date.now() + 10 * 60000 };
    const q = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: b64url(createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
    });
    return `${AUTH_URL}?${q}`;
  }

  // Step two: Google sends the browser back with a one-time code.
  async function finishConnect(params) {
    const waiting = pending;
    pending = null;
    if (!waiting || Date.now() > waiting.until || params.get('state') !== waiting.state) {
      throw new Error('That sign-in was not started here, or it took too long. Start again.');
    }
    if (params.get('error')) throw new Error(`Google refused: ${params.get('error')}`);
    const answer = await tokenRequest({
      grant_type: 'authorization_code',
      code: params.get('code') || '',
      code_verifier: waiting.verifier,
      redirect_uri: waiting.redirectUri,
    });
    if (!answer.refresh_token) throw new Error('Google did not grant lasting access. Start again.');
    refreshToken = answer.refresh_token;
    access = { token: answer.access_token, until: Date.now() + (answer.expires_in - 60) * 1000 };
    problem = '';
    save();
  }

  async function tokenRequest(fields) {
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.googleClientId, client_secret: config.googleClientSecret, ...fields }).toString(),
      signal: AbortSignal.timeout(20000),
    });
    let body = {};
    try {
      body = await res.json();
    } catch {
      // Handled below by the status.
    }
    if (!res.ok) {
      const err = new Error(`Google sign-in answered ${res.status}${body.error ? ` (${body.error})` : ''}`);
      err.code = body.error || '';
      throw err;
    }
    return body;
  }

  async function token() {
    if (access.token && Date.now() < access.until) return access.token;
    try {
      const answer = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
      access = { token: answer.access_token, until: Date.now() + (answer.expires_in - 60) * 1000 };
      problem = '';
      return access.token;
    } catch (err) {
      if (err.code === 'invalid_grant') {
        // Access was withdrawn or ran out. Only a fresh sign-in fixes it.
        problem = 'Google sign-in ran out. Connect again on the host.';
        throw new Error(problem);
      }
      throw err;
    }
  }

  async function call(method, pathAndQuery, body) {
    const res = await fetchImpl(`${API}${pathAndQuery}`, {
      method,
      headers: { Authorization: `Bearer ${await token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 204) return null;
    let answer = null;
    try {
      answer = await res.json();
    } catch {
      // Handled below by the status.
    }
    if (!res.ok) {
      const why = answer && answer.error && answer.error.message ? `: ${answer.error.message}` : '';
      throw new Error(`Google Calendar answered ${res.status}${why}`);
    }
    return answer;
  }

  // The calendars ticked in Google Calendar and their events for the window.
  // Kept so later change requests can be checked against it.
  let known = { calendars: [], events: [] };

  async function loadEvents(now = new Date()) {
    const list = await call('GET', '/users/me/calendarList?maxResults=250');
    const calendars = (list.items || [])
      .filter((c) => c.selected && !c.hidden && !c.deleted)
      .map((c) => ({
        id: c.id,
        name: c.summaryOverride || c.summary || '',
        primary: Boolean(c.primary),
        writable: c.accessRole === 'owner' || c.accessRole === 'writer',
        defaultReminders: (c.defaultReminders || []).filter((r) => r.method === 'popup').map((r) => r.minutes),
      }));
    const timeMin = new Date(now.getTime() - 2 * 86400000).toISOString();
    const timeMax = new Date(now.getTime() + (WINDOW_DAYS + 1) * 86400000).toISOString();
    const events = [];
    await Promise.all(calendars.map(async (cal) => {
      const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', timeMin, timeMax, maxResults: '250' });
      const page = await call('GET', `/calendars/${encodeURIComponent(cal.id)}/events?${q}`);
      for (const item of page.items || []) events.push({ calendarId: cal.id, ...item });
    }));
    // A repeating event's rule is held by the series, not by each occurrence.
    const series = new Map();
    for (const e of events) if (e.recurringEventId) series.set(`${e.calendarId}\n${e.recurringEventId}`, null);
    await Promise.all([...series.keys()].map(async (key) => {
      const [calendarId, id] = key.split('\n');
      try {
        series.set(key, repeatOf((await call('GET', eventPath(calendarId, id))).recurrence));
      } catch {
        series.set(key, 'custom');
      }
    }));
    for (const e of events) e.repeat = e.recurringEventId ? series.get(`${e.calendarId}\n${e.recurringEventId}`) : 'none';
    known = { calendars, events };
    return known;
  }

  // Checks a change asked for by the page and turns it into Google's shape.
  // Returns null when anything about it is off.
  function eventBody(input, tz) {
    if (!input || typeof input !== 'object') return null;
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : '';
    const dayOk = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(Date.parse(`${k}T00:00:00Z`));
    const minOk = (m) => Number.isInteger(m) && m >= 0 && m < 1440;
    if (!title || !dayOk(input.startKey) || !dayOk(input.endKey) || input.endKey < input.startKey) return null;
    const body = { summary: title };
    if (typeof input.where === 'string') body.location = input.where.trim().slice(0, 200);
    if (input.allDay) {
      // Google's end date is the day after the last day.
      body.start = { date: input.startKey, dateTime: null, timeZone: null };
      body.end = { date: addDays(input.endKey, 1), dateTime: null, timeZone: null };
    } else {
      if (!minOk(input.startMin) || !minOk(input.endMin)) return null;
      if (input.endKey === input.startKey && input.endMin < input.startMin) return null;
      const at = (key, min) => `${key}T${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;
      body.start = { dateTime: at(input.startKey, input.startMin), timeZone: tz, date: null };
      body.end = { dateTime: at(input.endKey, input.endMin), timeZone: tz, date: null };
    }
    if (Array.isArray(input.reminders)) {
      const minutes = [...new Set(input.reminders)].filter((m) => Number.isInteger(m) && m >= 0 && m <= MAX_REMINDER_MINUTES);
      if (minutes.length !== new Set(input.reminders).size || minutes.length > MAX_REMINDERS) return null;
      body.reminders = { useDefault: false, overrides: minutes.map((m) => ({ method: 'popup', minutes: m })) };
    }
    return body;
  }

  const writable = (calendarId) => known.calendars.find((c) => c.id === calendarId && c.writable);
  // Only events the dashboard is currently showing can be changed.
  const shown = (calendarId, eventId) => known.events.find((e) => e.calendarId === calendarId && e.id === eventId);

  async function createEvent(input, tz) {
    const body = eventBody(input, tz);
    const primary = known.calendars.find((c) => c.primary && c.writable);
    const cal = input && input.calendarId ? writable(input.calendarId) : primary;
    if (!body || !cal) return false;
    const repeat = pickedRepeat(input);
    if (repeat && repeat !== 'none') body.recurrence = ruleLines(repeat);
    await call('POST', `/calendars/${encodeURIComponent(cal.id)}/events`, body);
    return true;
  }

  // The repeat choice sent by the page, when it is one that can be written.
  const pickedRepeat = (input) => (input.repeat === 'none' || Object.keys(REPEAT_RULES).includes(input.repeat) ? input.repeat : '');

  const eventPath = (calendarId, eventId) => `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const keyOf = (when, tz) => when.date || dayKey(new Date(when.dateTime), tz);
  const daysBetween = (fromKey, toKey) => Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86400000);
  const sameMoment = (a, b) => (a.date || Date.parse(a.dateTime)) === (b.date || Date.parse(b.dateTime));

  // For a repeating event: which of the series a change applies to. Anything
  // else, or an event that does not repeat, means just the one that was opened.
  const scopeOf = (input, item) => (item.recurringEventId && ['future', 'all'].includes(input.scope) ? input.scope : 'one');

  // The series' repeat rule, cut off just before the given occurrence.
  function endedBefore(recurrence, occurrence) {
    const until = occurrence.date
      ? addDays(occurrence.date, -1).replace(/-/g, '')
      : new Date(Date.parse(occurrence.dateTime) - 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    return (recurrence || []).map((line) => {
      if (!line.startsWith('RRULE:')) return line;
      const parts = line.slice(6).split(';').filter((p) => p && !/^(COUNT|UNTIL)=/i.test(p));
      return `RRULE:${parts.concat(`UNTIL=${until}`).join(';')}`;
    });
  }

  // The repeat rule for a new series that starts at the given occurrence. A
  // rule that ends after a number of times has the ones already gone taken off.
  async function ruleFrom(calendarId, master, occurrence) {
    const out = [];
    for (const line of master.recurrence || []) {
      const count = line.startsWith('RRULE:') ? /(?:^|;)COUNT=(\d+)/i.exec(line.slice(6)) : null;
      if (!count) {
        out.push(line);
        continue;
      }
      // Noon the day before, for all-day events, lands between the two days in every zone.
      const timeMax = occurrence.date ? `${addDays(occurrence.date, -1)}T12:00:00Z` : new Date(Date.parse(occurrence.dateTime)).toISOString();
      const q = new URLSearchParams({ showDeleted: 'true', maxResults: '2500', timeMax });
      const before = await call('GET', `${eventPath(calendarId, master.id)}/instances?${q}`);
      const left = Math.max(1, Number(count[1]) - (before.items || []).length);
      out.push(line.replace(/COUNT=\d+/i, `COUNT=${left}`));
    }
    return out;
  }

  async function updateEvent(input, tz) {
    const body = eventBody(input, tz);
    const item = body && writable(input.calendarId) ? shown(input.calendarId, input.eventId) : null;
    if (!item) return false;
    const scope = scopeOf(input, item);
    const repeat = pickedRepeat(input);
    const reruled = Boolean(repeat) && repeat !== item.repeat;
    if (!item.recurringEventId) {
      if (reruled) body.recurrence = ruleLines(repeat);
      await call('PATCH', eventPath(input.calendarId, input.eventId), body);
      return true;
    }
    if (scope === 'one') {
      // One occurrence cannot repeat differently from the rest of its series.
      if (reruled) return false;
      await call('PATCH', eventPath(input.calendarId, input.eventId), body);
      return true;
    }
    const master = await call('GET', eventPath(input.calendarId, item.recurringEventId));
    const occurrence = item.originalStartTime || item.start;
    if (reruled && repeat === 'none' && (scope === 'all' || sameMoment(occurrence, master.start))) {
      // The whole series becomes this one event, on the day that was opened.
      await call('PATCH', eventPath(input.calendarId, master.id), { ...body, recurrence: [] });
      return true;
    }
    if (scope === 'all' || sameMoment(occurrence, master.start)) {
      // The series keeps its own first day. Only the shift asked for (a later
      // day, another time, a new length) is carried over to it.
      const startKey = addDays(keyOf(master.start, tz), daysBetween(keyOf(occurrence, tz), input.startKey));
      const whole = eventBody({ ...input, startKey, endKey: addDays(startKey, daysBetween(input.startKey, input.endKey)) }, tz);
      // A series that ends on a set date ends at its last start. Move that end
      // by the same amount, or a shift to an earlier time grows an extra one
      // and a later time loses the last.
      const days = daysBetween(keyOf(occurrence, tz), input.startKey);
      const at = occurrence.dateTime ? zonedParts(new Date(occurrence.dateTime), tz) : null;
      const shiftMs = days * 86400000 + (at && !input.allDay ? (input.startMin - (at.hour * 60 + at.minute)) * 60000 : 0);
      const recurrence = (master.recurrence || []).map((line) => line.replace(/UNTIL=(\d{8})(T(\d{6})Z)?/i, (m, date, withTime, time) => {
        const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
        if (!withTime) return `UNTIL=${addDays(iso, days).replace(/-/g, '')}`;
        const moved = new Date(Date.parse(`${iso}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`) + shiftMs);
        return `UNTIL=${moved.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
      }));
      if (reruled) whole.recurrence = ruleLines(repeat, recurrence);
      else if (shiftMs && recurrence.join() !== (master.recurrence || []).join()) whole.recurrence = recurrence;
      await call('PATCH', eventPath(input.calendarId, master.id), whole);
      return true;
    }
    // This and the ones after it: a new series from here on, then the old one
    // is ended just before. In that order, so a failure half way leaves a
    // double rather than a hole.
    const recurrence = reruled ? ruleLines(repeat, master.recurrence) : await ruleFrom(input.calendarId, master, occurrence);
    await call('POST', `/calendars/${encodeURIComponent(input.calendarId)}/events`, { ...body, description: master.description, recurrence });
    await call('PATCH', eventPath(input.calendarId, master.id), { recurrence: endedBefore(master.recurrence, occurrence) });
    return true;
  }

  async function deleteEvent(input) {
    const item = input && writable(input.calendarId) ? shown(input.calendarId, input.eventId) : null;
    if (!item) return false;
    const scope = scopeOf(input, item);
    if (scope === 'one') {
      await call('DELETE', eventPath(input.calendarId, input.eventId));
      return true;
    }
    const master = await call('GET', eventPath(input.calendarId, item.recurringEventId));
    const occurrence = item.originalStartTime || item.start;
    if (scope === 'all' || sameMoment(occurrence, master.start)) {
      await call('DELETE', eventPath(input.calendarId, master.id));
    } else {
      await call('PATCH', eventPath(input.calendarId, master.id), { recurrence: endedBefore(master.recurrence, occurrence) });
    }
    return true;
  }

  function disconnect() {
    refreshToken = '';
    access = { token: '', until: 0 };
    known = { calendars: [], events: [] };
    save();
  }

  return {
    configured,
    connected: () => Boolean(refreshToken),
    problem: () => problem,
    beginConnect,
    finishConnect,
    loadEvents,
    createEvent,
    updateEvent,
    deleteEvent,
    disconnect,
  };
}

// Turns what Google sent into the same day-by-day list the calendar link gives,
// with the extra details needed to edit an event.
export function normalizeGoogle(raw, config, now = new Date(), linkText = '') {
  const calendars = new Map(raw.calendars.map((c) => [c.id, c]));
  const found = [];
  for (const item of raw.events) {
    if (item.status === 'cancelled' || !item.start) continue;
    const me = (item.attendees || []).find((a) => a.self);
    if (me && me.responseStatus === 'declined') continue;
    const cal = calendars.get(item.calendarId) || { writable: false, defaultReminders: [], name: '' };
    const allDay = Boolean(item.start.date);
    const e = {
      title: (item.summary || 'Untitled').trim(),
      allDay,
      startMs: null,
      endMs: null,
      timeLabel: 'All day',
      endLabel: '',
      startMin: 0,
      endMin: 0,
      uid: `${item.calendarId}/${item.id}`,
      icalUid: item.iCalUID || '',
      where: plain(item.location, 160),
      notes: plain(item.description, 2000),
    };
    if (allDay) {
      e.startKey = item.start.date;
      e.endKeyExclusive = (item.end && item.end.date) || addDays(item.start.date, 1);
      e.endKey = addDays(e.endKeyExclusive, -1);
    } else {
      const start = new Date(item.start.dateTime);
      const end = new Date((item.end && item.end.dateTime) || item.start.dateTime);
      if (Number.isNaN(start.getTime())) continue;
      const sp = zonedParts(start, config.tz);
      const ep = zonedParts(end, config.tz);
      e.startMs = start.getTime();
      e.endMs = end.getTime();
      e.startKey = dayKey(start, config.tz);
      e.endKey = dayKey(end, config.tz);
      e.endKeyExclusive = null;
      e.startMin = sp.hour * 60 + sp.minute;
      e.endMin = ep.hour * 60 + ep.minute;
      e.timeLabel = clockLabel(start, config.tz);
      if (e.endMs > e.startMs) e.endLabel = clockLabel(end, config.tz);
    }
    const rem = item.reminders || {};
    e.edit = {
      calendarId: item.calendarId,
      eventId: item.id,
      calendar: cal.name,
      // Ordinary events on calendars this account may write to. Birthdays and
      // the like are Google's own and are left alone.
      canEdit: cal.writable && (!item.eventType || item.eventType === 'default'),
      repeats: Boolean(item.recurringEventId),
      repeat: item.repeat || 'none',
      startKey: e.startKey,
      endKey: e.endKey,
      startMin: e.startMin,
      endMin: e.endMin,
      reminders: rem.useDefault ? cal.defaultReminders.slice() : (rem.overrides || []).filter((r) => r.method === 'popup').map((r) => r.minutes),
    };
    found.push(e);
  }
  // Google keeps some events from everyone but the account they belong to,
  // even on a shared calendar: reservations and tickets it picked up from that
  // account's mail. The private calendar link still has them, so anything it
  // lists that Google did not send is added, to look at but not to change.
  if (linkText) {
    const have = new Set(found.map((e) => e.icalUid));
    for (const e of readCalendar(linkText, config, now)) {
      if (!have.has(e.uid)) found.push(e);
    }
  }
  return groupEvents(found, config, now);
}
