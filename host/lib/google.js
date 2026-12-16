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
    await call('POST', `/calendars/${encodeURIComponent(cal.id)}/events`, body);
    return true;
  }

  // On a repeating event this changes the one occurrence that was opened.
  async function updateEvent(input, tz) {
    const body = eventBody(input, tz);
    if (!body || !writable(input.calendarId) || !shown(input.calendarId, input.eventId)) return false;
    await call('PATCH', `/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}`, body);
    return true;
  }

  async function deleteEvent(input) {
    if (!input || !writable(input.calendarId) || !shown(input.calendarId, input.eventId)) return false;
    await call('DELETE', `/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(input.eventId)}`);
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
