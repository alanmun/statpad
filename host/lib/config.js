// Reads settings from the environment. Anything Alan has not decided yet falls
// back to a placeholder, and the placeholder is reported to the page so it can
// say so on screen.

export function loadConfig(env = process.env) {
  const placeholders = [];

  // The starting weather location. Once a location is picked on the dashboard
  // it is saved and this is no longer used.
  const hasLocation = Boolean(env.STATPAD_LAT && env.STATPAD_LON);
  const location = hasLocation
    ? { name: env.STATPAD_PLACE || 'Home', region: '', lat: Number(env.STATPAD_LAT), lon: Number(env.STATPAD_LON), tz: env.STATPAD_WEATHER_TZ || env.STATPAD_TZ || 'UTC' }
    : { name: 'Chicago', region: 'Illinois', lat: 41.88, lon: -87.63, tz: 'America/Chicago' };

  const icsUrl = (env.STATPAD_ICS_URL || '').trim();
  if (!icsUrl) placeholders.push('calendar');

  const units = env.STATPAD_UNITS === 'celsius' ? 'celsius' : 'fahrenheit';

  return {
    port: Number(env.PORT) || 8787,
    // Which network address to listen on. The tablet needs the default (all).
    // 127.0.0.1 keeps it private to this machine, which is enough for the emulator.
    bind: env.STATPAD_BIND || '0.0.0.0',
    // The clock and the calendar use the home time zone. It does not follow
    // the weather location, so looking at another city's weather never moves
    // the clock. Defaults to the zone of the machine running the host.
    tz: env.STATPAD_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    location,
    hasLocation,
    // Where the chosen and recent locations are saved.
    dataDir: env.STATPAD_DATA_DIR || '',
    units,
    icsUrl,
    // Only needed for changing events from the dashboard. Both are secrets.
    googleClientId: (env.STATPAD_GOOGLE_CLIENT_ID || '').trim(),
    googleClientSecret: (env.STATPAD_GOOGLE_CLIENT_SECRET || '').trim(),
    placeholders,
  };
}
