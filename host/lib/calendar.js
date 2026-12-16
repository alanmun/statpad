// Calendar events from a private .ics link, read-only. The link is a secret and
// only ever lives in the host's environment.

import ICAL from 'ical.js';
import { addDays, clockLabel, dayKey, weekdayOfKey } from './time.js';

const WINDOW_DAYS = 14;
const MAX_OCCURRENCES_PER_EVENT = 200;

export async function fetchCalendarText(config, fetchImpl = fetch) {
  const res = await fetchImpl(config.icsUrl, { signal: AbortSignal.timeout(20000) });
  // Never put the URL in an error: it is the secret.
  if (!res.ok) throw new Error(`Calendar link answered ${res.status}`);
  return res.text();
}

function describe(event, start, end, tz) {
  const allDay = start.isDate;
  let startKey;
  let endKeyExclusive = null;
  let startMs = null;
  let endMs = null;
  let timeLabel = 'All day';
  let endLabel = '';

  if (allDay) {
    // All-day events are calendar dates, not instants. Do not shift them by zone.
    const pad = (n) => String(n).padStart(2, '0');
    startKey = `${start.year}-${pad(start.month)}-${pad(start.day)}`;
    endKeyExclusive = end ? `${end.year}-${pad(end.month)}-${pad(end.day)}` : addDays(startKey, 1);
  } else {
    const startDate = start.toJSDate();
    const endDate = end ? end.toJSDate() : startDate;
    startMs = startDate.getTime();
    endMs = endDate.getTime();
    startKey = dayKey(startDate, tz);
    timeLabel = clockLabel(startDate, tz);
    if (endMs > startMs) endLabel = clockLabel(endDate, tz);
  }

  return {
    title: (event.summary || 'Untitled').trim(),
    allDay,
    startKey,
    endKeyExclusive,
    startMs,
    endMs,
    timeLabel,
    endLabel,
    uid: String(event.uid || ''),
    // Shown when an event is tapped. Notes from Google can carry markup.
    where: plain(event.location, 160),
    notes: plain(event.description, 2000),
  };
}

export function plain(text, max) {
  const flat = String(text || '')
    // Keep where a link points, since the page turns addresses into links.
    .replace(/<a\b[^>]*?href\s*=\s*["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/a>/gi, (m, href, label) => {
      const text = label.replace(/<[^>]*>/g, ' ').trim();
      return !text || text === href || !/^https?:/i.test(href) ? ` ${text || href} ` : ` ${text} ${href} `;
    })
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  // Cut between words, so a web address is never left half there.
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > 0 ? space : max).trimEnd()}…`;
}

// Parses calendar text and returns the events from today through the next two
// weeks, repeating events expanded, sorted, grouped by day.
export function parseCalendar(text, config, now = new Date()) {
  return groupEvents(readCalendar(text, config, now), config, now);
}

// The events in calendar text, repeating ones expanded, not yet grouped.
export function readCalendar(text, config, now = new Date()) {
  const windowEndMs = now.getTime() + (WINDOW_DAYS + 1) * 86400000;

  const root = new ICAL.Component(ICAL.parse(text));
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    ICAL.TimezoneService.register(vtz);
  }

  const found = [];
  const vevents = root.getAllSubcomponents('vevent');
  // Edited single occurrences of a repeating event arrive as separate entries
  // carrying a recurrence-id. ical.js folds them in when told about them.
  const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'));

  for (const vevent of vevents) {
    if (vevent.hasProperty('recurrence-id')) continue;
    const status = vevent.getFirstPropertyValue('status');
    if (status === 'CANCELLED') continue;
    const event = new ICAL.Event(vevent);
    for (const ex of exceptions) {
      if (ex.getFirstPropertyValue('uid') === event.uid) event.relateException(ex);
    }

    if (event.isRecurring()) {
      const it = event.iterator();
      const windowStartMs = now.getTime() - 2 * 86400000;
      let kept = 0;
      // The iterator starts at the event's first ever occurrence, so an old
      // repeating event needs many steps before it reaches today.
      for (let n = 0; n < 20000 && kept < MAX_OCCURRENCES_PER_EVENT; n += 1) {
        const next = it.next();
        if (!next) break;
        const ms = next.toJSDate().getTime();
        if (ms > windowEndMs) break;
        if (ms < windowStartMs) continue;
        const occ = event.getOccurrenceDetails(next);
        found.push(describe(occ.item, occ.startDate, occ.endDate, config.tz));
        kept += 1;
      }
    } else {
      found.push(describe(event, event.startDate, event.endDate, config.tz));
    }
  }

  return found;
}

// Sorts events and groups them by day, from today through the next two weeks.
// Shared by the calendar link and the Google connection.
export function groupEvents(found, config, now = new Date()) {
  const todayKey = dayKey(now, config.tz);
  const lastKey = addDays(todayKey, WINDOW_DAYS);
  const events = [];
  for (const e of found) {
    if (e.allDay) {
      // Show a multi-day all-day event once per day it covers.
      let key = e.startKey < todayKey ? todayKey : e.startKey;
      while (key < e.endKeyExclusive && key <= lastKey) {
        events.push({ ...e, dayKey: key });
        key = addDays(key, 1);
      }
    } else {
      if (e.endMs < now.getTime() && e.startKey < todayKey) continue;
      if (e.startKey < todayKey || e.startKey > lastKey) continue;
      events.push({ ...e, dayKey: e.startKey });
    }
  }

  events.sort((a, b) => {
    if (a.dayKey !== b.dayKey) return a.dayKey < b.dayKey ? -1 : 1;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return (a.startMs || 0) - (b.startMs || 0) || a.title.localeCompare(b.title);
  });

  const days = [];
  for (const e of events) {
    let group = days[days.length - 1];
    if (!group || group.key !== e.dayKey) {
      group = {
        key: e.dayKey,
        dayNum: Number(e.dayKey.slice(8, 10)),
        weekday: weekdayOfKey(e.dayKey),
        isToday: e.dayKey === todayKey,
        events: [],
      };
      days.push(group);
    }
    group.events.push({
      title: e.title,
      allDay: e.allDay,
      timeLabel: e.timeLabel,
      endLabel: e.endLabel,
      startMs: e.startMs,
      endMs: e.endMs,
      id: `${e.uid}|${e.dayKey}|${e.startMs ?? ''}`,
      where: e.where,
      notes: e.notes,
      // Present only with the Google connection: what is needed to change it.
      edit: e.edit || null,
    });
  }
  return days;
}

// Sample events, used until a real calendar link is configured. Built relative
// to "now" so the page always has something current to show, including one
// event that starts soon enough to exercise the urgent styling.
export function sampleCalendarText(now = new Date()) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateOnly = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const at = (minutesFromNow) => new Date(now.getTime() + minutesFromNow * 60000);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//statpad//sample//EN'];
  const add = (uid, title, start, minutes, extra = []) => {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}@statpad.sample`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(new Date(start.getTime() + minutes * 60000))}`,
      `SUMMARY:${title}`,
      ...extra,
      'END:VEVENT',
    );
  };
  add('soon', 'Sample: call the landlord', at(25), 30);
  add('later', 'Sample: grocery run', at(180), 45);
  add('daily', 'Sample: evening walk', at(60 * 26), 30, ['RRULE:FREQ=DAILY;COUNT=5']);
  add('dentist', 'Sample: dentist', at(60 * 24 * 3 + 90), 60);
  lines.push(
    'BEGIN:VEVENT',
    'UID:allday@statpad.sample',
    `DTSTAMP:${stamp(now)}`,
    `DTSTART;VALUE=DATE:${dateOnly(at(60 * 24 * 2))}`,
    `DTEND;VALUE=DATE:${dateOnly(at(60 * 24 * 3))}`,
    'SUMMARY:Sample: rent due',
    'END:VEVENT',
    'END:VCALENDAR',
  );
  return lines.join('\r\n');
}
