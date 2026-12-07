export interface ServerOsmResult {
  lat: number;
  lon: number;
  displayName: string;
  type?: string;
  source: 'nominatim' | 'photon';
  distanceKm?: number;
}

const OSM_USER_AGENT = 'ZenoMailWorkspace/1.0 (+https://zenomail.it)';

const ABBREV_MAP: [RegExp, string][] = [
  [/\bp\.?\s*zza\b/gi, 'Piazza'],
  [/\bp\.?\s*za\b/gi, 'Piazza'],
  [/\bp\.?\s*le\b/gi, 'Piazzale'],
  [/\bc\.?\s*so\b/gi, 'Corso'],
  [/\bv\.?\s*le\b/gi, 'Viale'],
  [/\bstr\.?\b/gi, 'Strada'],
  [/\bloc\.?\b/gi, 'Localita'],
  [/\bl\.?\s*go\b/gi, 'Largo'],
  [/\bs\.?\s*s\.?\b/gi, 'Strada Statale'],
  [/\bs\.?\s*p\.?\b/gi, 'Strada Provinciale'],
];

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function normalizeAddressString(raw: string): string {
  let s = raw
    .replace(/^(?:indirizzo|sede(?:\s+legale|\s+operativa)?|luogo|dove|location|venue|address)\s*[:\-]\s*/i, '')
    .replace(/\bc\/o\s+[^,\n]+/gi, ' ')
    .replace(/\bpresso\s+(?:la\s+sede\s+)?(?=[A-Z])/gi, '')
    .replace(/\(\s*[A-Z]{2}\s*\)/g, ' ') // strip (MI), (RM), (TO)
    .replace(/\b(?:scala|sc\.|interno|int\.|piano|p\.|edificio|ed\.|stanza|sala|ufficio)\s*[a-z0-9\-]+\b/gi, ' ')
    .replace(/\b(?:n\.?|nr\.?|num\.?)\s*(?=\d)/gi, '')
    .replace(/\s*[–—|]\s*/g, ', ')
    .replace(/\s+-\s+/g, ', ')
    .replace(/[\r\n]+/g, ', ');

  for (const [re, rep] of ABBREV_MAP) {
    s = s.replace(re, rep);
  }

  return s
    .replace(/,\s*,+/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .trim();
}

export function buildGeocodeQueryVariants(raw: string): string[] {
  const variants: string[] = [];
  const push = (q: string) => {
    const clean = q.replace(/\s{2,}/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '').trim();
    if (clean.length >= 2 && !variants.some((v) => v.toLowerCase() === clean.toLowerCase())) {
      variants.push(clean);
    }
  };

  const normalized = normalizeAddressString(raw);
  push(normalized);

  // Variant without 5-digit CAP (helps when CAP is slightly off or confuses strict search)
  const withoutCap = normalized.replace(/\b\d{5}\b/g, ' ').replace(/,\s*,/g, ',');
  push(withoutCap);

  // If formatted like "Hotel X, Via Y 10, Milano", try both "Via Y 10, Milano" and "Hotel X, Milano"
  const commaParts = normalized
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (commaParts.length >= 3) {
    push(commaParts.slice(1).join(', '));
    push(`${commaParts[0]}, ${commaParts[commaParts.length - 1]}`);
  } else if (commaParts.length === 2 && /\b(hotel|grand hotel|sede|palazzo|centro)\b/i.test(commaParts[0])) {
    push(commaParts[1]);
  }

  // Raw trimmed original if different
  push(raw.trim());

  // Fallback city / last segment if all else fails
  if (commaParts.length >= 2) {
    push(commaParts[commaParts.length - 1].replace(/\b\d{5}\b/g, '').trim());
  }

  return variants.slice(0, 5);
}

async function queryNominatim(
  query: string,
  biasLat?: number,
  biasLon?: number
): Promise<ServerOsmResult[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
  });
  if (
    typeof biasLat === 'number' &&
    typeof biasLon === 'number' &&
    !Number.isNaN(biasLat) &&
    !Number.isNaN(biasLon)
  ) {
    // ~80km soft preference box (bounded=0) so global exact matches still work
    const d = 0.75;
    params.set(
      'viewbox',
      `${(biasLon - d).toFixed(4)},${(biasLat + d).toFixed(4)},${(biasLon + d).toFixed(4)},${(
        biasLat - d
      ).toFixed(4)}`
    );
    params.set('bounded', '0');
  }

  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    headers: {
      'User-Agent': OSM_USER_AGENT,
      Accept: 'application/json',
      'Accept-Language': 'it,en;q=0.8',
    },
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) return [];

  const list = (await res.json()) as Array<{
    lat: string;
    lon: string;
    display_name?: string;
    type?: string;
  }>;

  return (list || [])
    .map((item) => {
      const lat = Number(item.lat);
      const lon = Number(item.lon);
      if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
      return {
        lat,
        lon,
        displayName: item.display_name || query,
        type: item.type,
        source: 'nominatim' as const,
        distanceKm:
          typeof biasLat === 'number' && typeof biasLon === 'number'
            ? haversineKm(biasLat, biasLon, lat, lon)
            : undefined,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
}

function formatPhotonDisplayName(p: NonNullable<PhotonFeature['properties']>): string {
  const streetLine = [p.street, p.housenumber].filter(Boolean).join(' ');
  const cityLine = [p.postcode, p.city || p.town || p.village].filter(Boolean).join(' ');
  const parts = [p.name, streetLine && streetLine !== p.name ? streetLine : '', cityLine, p.state, p.country]
    .map((x) => (x || '').trim())
    .filter(Boolean);
  return Array.from(new Set(parts)).join(', ');
}

async function queryPhoton(
  query: string,
  biasLat?: number,
  biasLon?: number
): Promise<ServerOsmResult[]> {
  const params = new URLSearchParams({
    q: query,
    limit: '5',
  });
  if (
    typeof biasLat === 'number' &&
    typeof biasLon === 'number' &&
    !Number.isNaN(biasLat) &&
    !Number.isNaN(biasLon)
  ) {
    params.set('lat', biasLat.toFixed(5));
    params.set('lon', biasLon.toFixed(5));
  }

  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
    headers: {
      'User-Agent': OSM_USER_AGENT,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) return [];

  const data = (await res.json()) as { features?: PhotonFeature[] };
  return (data.features || [])
    .map((f) => {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) return null;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
      const label = f.properties ? formatPhotonDisplayName(f.properties) : query;
      return {
        lat,
        lon,
        displayName: label || query,
        type: f.properties?.osm_value,
        source: 'photon' as const,
        distanceKm:
          typeof biasLat === 'number' && typeof biasLon === 'number'
            ? haversineKm(biasLat, biasLon, lat, lon)
            : undefined,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

function deduplicateResults(list: ServerOsmResult[]): ServerOsmResult[] {
  const out: ServerOsmResult[] = [];
  for (const item of list) {
    const duplicate = out.some(
      (existing) => haversineKm(existing.lat, existing.lon, item.lat, item.lon) < 0.08
    );
    if (!duplicate) {
      out.push(item);
    }
  }
  return out;
}

export async function handleOsmGeocodeRequest(params: {
  q?: string;
  lat?: string;
  lon?: string;
}): Promise<{ status: number; payload: { results?: ServerOsmResult[]; normalizedQuery?: string; error?: string } }> {
  const rawQuery = (params.q || '').trim();
  if (!rawQuery) {
    return { status: 400, payload: { error: 'Parametro q mancante.' } };
  }

  const biasLat = params.lat !== undefined ? Number(params.lat) : undefined;
  const biasLon = params.lon !== undefined ? Number(params.lon) : undefined;
  const validBiasLat = typeof biasLat === 'number' && !Number.isNaN(biasLat) ? biasLat : undefined;
  const validBiasLon = typeof biasLon === 'number' && !Number.isNaN(biasLon) ? biasLon : undefined;

  const variants = buildGeocodeQueryVariants(rawQuery);
  const collected: ServerOsmResult[] = [];

  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    const [nomRes, photRes] = await Promise.all([
      queryNominatim(variant, validBiasLat, validBiasLon).catch(() => []),
      queryPhoton(variant, validBiasLat, validBiasLon).catch(() => []),
    ]);

    collected.push(...nomRes, ...photRes);
    if (collected.length >= 2 || (i === 0 && collected.length >= 1)) {
      break;
    }
  }

  const unique = deduplicateResults(collected).slice(0, 6);
  return {
    status: 200,
    payload: {
      results: unique,
      normalizedQuery: variants[0] || rawQuery,
    },
  };
}

export async function handleOsmReverseGeocodeRequest(params: {
  lat?: string;
  lon?: string;
}): Promise<{
  status: number;
  payload: { lat?: number; lon?: number; displayName?: string; error?: string };
}> {
  const lat = Number(params.lat);
  const lon = Number(params.lon);
  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return { status: 400, payload: { error: 'Coordinate non valide.' } };
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lon.toFixed(6))}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': OSM_USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'it,en;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (res.ok) {
      const data = (await res.json()) as { display_name?: string };
      if (data.display_name) {
        return {
          status: 200,
          payload: { lat, lon, displayName: data.display_name },
        };
      }
    }
  } catch {
    // try photon reverse fallback
  }

  try {
    const url = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lon.toFixed(6))}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6500),
    });
    if (res.ok) {
      const data = (await res.json()) as { features?: PhotonFeature[] };
      const feat = data.features?.[0];
      const name = feat?.properties ? formatPhotonDisplayName(feat.properties) : '';
      if (name) {
        return { status: 200, payload: { lat, lon, displayName: name } };
      }
    }
  } catch {
    // ignore
  }

  return {
    status: 200,
    payload: {
      lat,
      lon,
      displayName: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
    },
  };
}
