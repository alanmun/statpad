// Weather from Open-Meteo (free, no key). The host calls it; the tablet never does.

import { addDays, dayKey, hourKey, hourLabel, weekdayOfKey } from './time.js';

const CURRENT = [
  'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'wind_speed_10m',
  'wind_gusts_10m', 'weather_code', 'is_day', 'precipitation',
];
const HOURLY = ['temperature_2m', 'precipitation_probability', 'weather_code', 'is_day'];
const DAILY = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'apparent_temperature_min', 'precipitation_sum', 'snowfall_sum',
  'precipitation_probability_max', 'uv_index_max', 'wind_speed_10m_max',
  'wind_gusts_10m_max', 'relative_humidity_2m_mean', 'sunrise', 'sunset',
];

export function weatherUrl(config) {
  const q = new URLSearchParams({
    latitude: String(config.lat),
    longitude: String(config.lon),
    timezone: config.tz,
    temperature_unit: config.units,
    wind_speed_unit: config.units === 'celsius' ? 'kmh' : 'mph',
    precipitation_unit: config.units === 'celsius' ? 'mm' : 'inch',
    past_days: '3',
    forecast_days: '10',
    current: CURRENT.join(','),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

export async function fetchWeather(config, fetchImpl = fetch) {
  const res = await fetchImpl(weatherUrl(config), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
  return res.json();
}

// WMO weather codes, grouped into the handful of conditions the page draws.
export function kindOfCode(code) {
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}

const round = (n) => (n === null || n === undefined ? null : Math.round(n));

// Turns a run of hour numbers into "2 PM to 6 PM".
function spanLabel(hours) {
  if (!hours.length) return '';
  const first = hours[0];
  const last = hours[hours.length - 1] + 1;
  if (hours.length >= 20) return 'all day';
  return `${hourLabel(first)} to ${hourLabel(last % 24)}`;
}

// One piece of practical advice per day, most pressing first. Thresholds are in
// the units the day was fetched in.
export function advisoryFor(day, dayHours, units) {
  const f = units === 'fahrenheit';
  const wet = dayHours.filter((h) => h.precipChance !== null && h.precipChance >= 50).map((h) => h.hour);
  const when = wet.length ? `Most likely ${spanLabel(wet)}.` : '';

  if (day.kind === 'storm') {
    return { kind: 'storm', title: 'Storms', detail: `Thunderstorms expected. ${when} Stay in if you can.`.replace('  ', ' ') };
  }
  if (day.kind === 'snow' || day.snow > 0) {
    return { kind: 'snow', title: 'Boots', detail: `Snow expected. ${when} Allow extra travel time.`.replace('  ', ' ') };
  }
  if ((day.precipChance !== null && day.precipChance >= 50) || day.kind === 'rain') {
    return { kind: 'umbrella', title: 'Umbrella', detail: `Rain chance ${day.precipChance ?? '?'}%. ${when}`.trim() };
  }
  if (day.feelsLow !== null && day.feelsLow <= (f ? 20 : -7)) {
    return { kind: 'bundle', title: 'Bundle up', detail: `Feels like ${day.feelsLow}° at the coldest. Hat and gloves.` };
  }
  if (day.gusts !== null && day.gusts >= (f ? 35 : 56)) {
    return { kind: 'wind', title: 'Windy', detail: `Gusts up to ${day.gusts} ${f ? 'mph' : 'km/h'}. Secure anything loose.` };
  }
  if (day.uv !== null && day.uv >= 6) {
    return { kind: 'sunscreen', title: 'Sunscreen', detail: `UV index peaks at ${day.uv}. Cover up around midday.` };
  }
  if (day.feelsHigh !== null && day.feelsHigh >= (f ? 92 : 33)) {
    return { kind: 'heat', title: 'Stay cool', detail: `Feels like ${day.feelsHigh}° at the hottest. Drink water.` };
  }
  return { kind: 'none', title: 'All clear', detail: 'Nothing special needed today.' };
}

// Reshapes the raw Open-Meteo answer into what the page draws.
export function normalizeWeather(raw, config, now = new Date()) {
  const todayKey = dayKey(now, config.tz);
  const nowHourKey = hourKey(now, config.tz);
  const f = config.units === 'fahrenheit';

  const hours = raw.hourly.time.map((t, i) => ({
    key: t.slice(0, 13),
    day: t.slice(0, 10),
    hour: Number(t.slice(11, 13)),
    label: hourLabel(Number(t.slice(11, 13))),
    temp: round(raw.hourly.temperature_2m[i]),
    precipChance: raw.hourly.precipitation_probability[i] ?? null,
    kind: kindOfCode(raw.hourly.weather_code[i]),
    isDay: raw.hourly.is_day[i] === 1,
  }));

  const d = raw.daily;
  const days = d.time.map((key, i) => {
    const day = {
      key,
      weekday: weekdayOfKey(key),
      dayNum: Number(key.slice(8, 10)),
      isToday: key === todayKey,
      isPast: key < todayKey,
      kind: kindOfCode(d.weather_code[i]),
      high: round(d.temperature_2m_max[i]),
      low: round(d.temperature_2m_min[i]),
      feelsHigh: round(d.apparent_temperature_max[i]),
      feelsLow: round(d.apparent_temperature_min[i]),
      humidity: round(d.relative_humidity_2m_mean[i]),
      wind: round(d.wind_speed_10m_max[i]),
      gusts: round(d.wind_gusts_10m_max[i]),
      precip: d.precipitation_sum[i] ?? 0,
      snow: d.snowfall_sum[i] ?? 0,
      precipChance: d.precipitation_probability_max[i] ?? null,
      uv: round(d.uv_index_max[i]),
      sunrise: d.sunrise[i] ? d.sunrise[i].slice(11, 16) : null,
      sunset: d.sunset[i] ? d.sunset[i].slice(11, 16) : null,
    };
    day.advisory = advisoryFor(day, hours.filter((h) => h.day === key), config.units);
    return day;
  });

  const c = raw.current;
  const current = {
    temp: round(c.temperature_2m),
    feels: round(c.apparent_temperature),
    humidity: round(c.relative_humidity_2m),
    wind: round(c.wind_speed_10m),
    gusts: round(c.wind_gusts_10m),
    kind: kindOfCode(c.weather_code),
    isDay: c.is_day === 1,
    raining: c.precipitation > 0,
  };

  return {
    units: { temp: f ? '°F' : '°C', wind: f ? 'mph' : 'km/h', precip: f ? 'in' : 'mm' },
    todayKey,
    nowHourKey,
    current,
    days,
    hours,
    // Convenience for anything that needs "tomorrow" without date math.
    tomorrowKey: addDays(todayKey, 1),
  };
}
