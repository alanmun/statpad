// Weather locations: looking a place up by name, and remembering the last ten
// that were chosen so it is one tap to jump between them.
//
// Place names are looked up with Open-Meteo's geocoding service (free, no key).
// As with everything else, the host makes that call, never the tablet.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const MAX_RECENT = 10;

const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

// The lookup service only matches a bare place name, so "Springfield MO" finds
// nothing. This splits what was typed into the name and an optional hint
// ("MO", "Missouri", "France") used to pick among places with the same name.
export function parseQuery(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (clean.includes(',')) {
    const [name, ...rest] = clean.split(',');
    return { name: name.trim(), hint: rest.join(' ').trim() };
  }
  const words = clean.split(' ');
  const last = words[words.length - 1];
  if (words.length > 1 && US_STATES[last.toUpperCase()] && last.length === 2) {
    return { name: words.slice(0, -1).join(' '), hint: last };
  }
  return { name: clean, hint: '' };
}

function matchesHint(place, hint) {
  if (!hint) return true;
  const h = hint.toLowerCase();
  const state = US_STATES[hint.toUpperCase()];
  const region = (place.region || '').toLowerCase();
  const country = (place.country || '').toLowerCase();
  if (state && region === state.toLowerCase()) return true;
  return region.startsWith(h) || country.startsWith(h) || (place.countryCode || '').toLowerCase() === h;
}

function fromService(r) {
  return {
    name: r.name,
    region: r.admin1 || '',
    country: r.country || '',
    countryCode: r.country_code || '',
    lat: r.latitude,
    lon: r.longitude,
    tz: r.timezone || 'UTC',
  };
}

export async function searchPlaces(text, fetchImpl = fetch) {
  const { name, hint } = parseQuery(text);
  if (name.length < 2) return [];
  const q = new URLSearchParams({ name, count: '20', language: 'en', format: 'json' });
  const res = await fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?${q}`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Place lookup answered ${res.status}`);
  const body = await res.json();
  const all = (body.results || []).map(fromService);
  const hinted = all.filter((p) => matchesHint(p, hint));
  // If the hint matched nothing, show everything rather than an empty list.
  return (hinted.length ? hinted : all).slice(0, 6).map(clean);
}

function validZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Checks and tidies a location. Returns null if anything is off. Everything
// that reaches the saved list or the weather service has been through here.
export function clean(input) {
  if (!input || typeof input !== 'object') return null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  const name = String(input.name || '').trim().slice(0, 60);
  const region = String(input.region || '').trim().slice(0, 60);
  const tz = String(input.tz || '');
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (!validZone(tz)) return null;
  return {
    name,
    region,
    lat: Math.round(lat * 10000) / 10000,
    lon: Math.round(lon * 10000) / 10000,
    tz,
  };
}

const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01;

// The current location plus the recent list, saved to a small file so it
// survives restarts. With no file path it only lives in memory (for tests).
export function createLocationBook(file, fallback) {
  let recent = [];
  let saved = false;

  if (file) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      recent = (data.recent || []).map(clean).filter(Boolean).slice(0, MAX_RECENT);
      saved = recent.length > 0;
    } catch {
      // No file yet, or an unreadable one. Start from the fallback.
    }
  }
  if (!recent.length) recent = [clean(fallback)];

  function save() {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    // Write to a side file and swap it in, so a crash mid-write cannot leave
    // a half-written list.
    writeFileSync(`${file}.tmp`, JSON.stringify({ recent }, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  return {
    current: () => recent[0],
    recent: () => recent.slice(),
    // True once a location has been chosen by hand, false while still on the fallback.
    chosen: () => saved,
    // Forgets a saved location. Returns 'current' when the one in use was
    // removed (the next most recent takes over), 'other' for any other, and
    // null when nothing matched or it is the only one left.
    remove(input) {
      const loc = clean(input);
      if (!loc || recent.length < 2) return null;
      const at = recent.findIndex((r) => sameSpot(r, loc));
      if (at === -1) return null;
      recent.splice(at, 1);
      saved = true;
      save();
      return at === 0 ? 'current' : 'other';
    },
    // Makes a location current and moves it to the front of the recent list.
    select(input) {
      const loc = clean(input);
      if (!loc) return null;
      recent = [loc, ...recent.filter((r) => !sameSpot(r, loc))].slice(0, MAX_RECENT);
      saved = true;
      save();
      return loc;
    },
  };
}
