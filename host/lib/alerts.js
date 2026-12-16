// Severe weather from the US National Weather Service alerts feed. Free and
// keyless. The service asks every client to send a User-Agent, so a generic one
// is sent. It carries no personal details.

const USER_AGENT = 'statpad-dashboard (home weather display)';

// Warnings that mean "take shelter now". These go full screen and may wake the
// tablet at night.
const SHELTER_EVENTS = new Set([
  'Tornado Warning',
  'Extreme Wind Warning',
  'Tsunami Warning',
]);

// Other real warnings. These only restyle the weather panel.
const WARNING_EVENTS = new Set([
  'Flash Flood Warning',
  'Severe Thunderstorm Warning',
  'Blizzard Warning',
  'Ice Storm Warning',
  'Hurricane Warning',
  'Dust Storm Warning',
  'Snow Squall Warning',
]);

export function alertsUrl(config) {
  return `https://api.weather.gov/alerts/active?point=${config.lat},${config.lon}`;
}

export async function fetchAlerts(config, fetchImpl = fetch) {
  const res = await fetchImpl(alertsUrl(config), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json' },
    signal: AbortSignal.timeout(15000),
  });
  // The service only covers the United States. Elsewhere there are simply no alerts.
  if (res.status === 400 || res.status === 404) return { features: [] };
  if (!res.ok) throw new Error(`NWS answered ${res.status}`);
  return res.json();
}

// Decides how loudly an alert is shown. Watches, advisories and statements
// return null: only real warnings count.
export function tierOf(props) {
  const event = props.event || '';
  if (props.status && props.status !== 'Actual') return null;
  if (props.messageType === 'Cancel') return null;
  if (SHELTER_EVENTS.has(event)) return 'shelter';
  // A flash flood emergency is a flash flood warning with a catastrophic tag.
  const damage = props.parameters && props.parameters.flashFloodDamageThreat;
  if (event === 'Flash Flood Warning' && damage && damage.includes('CATASTROPHIC')) return 'shelter';
  if (WARNING_EVENTS.has(event)) return 'warning';
  return null;
}

function firstSentence(text) {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  const cut = flat.search(/[.!](\s|$)/);
  return cut === -1 ? flat : flat.slice(0, cut + 1);
}

export function normalizeAlerts(raw, now = new Date()) {
  const features = (raw && raw.features) || [];
  const out = [];
  for (const feature of features) {
    const p = feature.properties || {};
    const tier = tierOf(p);
    if (!tier) continue;
    const ends = p.ends || p.expires || null;
    if (ends && new Date(ends) <= now) continue;
    out.push({
      id: p.id || feature.id || p.event,
      tier,
      event: p.event,
      headline: p.headline || p.event,
      instruction: firstSentence(p.instruction) || 'Follow instructions from local officials.',
      ends,
    });
  }
  // Shelter warnings first.
  out.sort((a, b) => (a.tier === b.tier ? 0 : a.tier === 'shelter' ? -1 : 1));
  return out;
}
