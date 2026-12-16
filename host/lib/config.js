// Reads settings from the environment. Anything Alan has not decided yet falls
// back to a placeholder, and the placeholder is reported to the page so it can
// say so on screen.

export function loadConfig(env = process.env) {
  const placeholders = [];

  const hasLocation = Boolean(env.STATPAD_LAT && env.STATPAD_LON && env.STATPAD_TZ);
  if (!hasLocation) placeholders.push('location');

  const icsUrl = (env.STATPAD_ICS_URL || '').trim();
  if (!icsUrl) placeholders.push('calendar');

  const units = env.STATPAD_UNITS === 'celsius' ? 'celsius' : 'fahrenheit';

  return {
    port: Number(env.PORT) || 8787,
    // Which network address to listen on. The tablet needs the default (all).
    // 127.0.0.1 keeps it private to this machine, which is enough for the emulator.
    bind: env.STATPAD_BIND || '0.0.0.0',
    place: hasLocation ? env.STATPAD_PLACE || '' : 'Chicago',
    lat: hasLocation ? Number(env.STATPAD_LAT) : 41.88,
    lon: hasLocation ? Number(env.STATPAD_LON) : -87.63,
    tz: hasLocation ? env.STATPAD_TZ : 'America/Chicago',
    units,
    icsUrl,
    placeholders,
  };
}
