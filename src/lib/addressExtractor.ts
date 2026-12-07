import { askGeminiAssist } from './geminiClient';

export type ExtractedAddressKind = 'address' | 'hotel' | 'venue';

export interface ExtractedAddress {
  address: string;
  label: string;
  kind: ExtractedAddressKind;
  source: 'auto' | 'gemini' | 'ics';
}

export interface OsmGeocodeResult {
  lat: number;
  lon: number;
  displayName: string;
  type?: string;
  source?: 'nominatim' | 'photon';
  distanceKm?: number;
  boundingBox?: [number, number, number, number]; // [south, north, west, east]
}

export interface GeoBiasCoords {
  lat: number;
  lon: number;
}

const geocodeCache = new Map<string, OsmGeocodeResult[]>();

export function computeDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceItalian(km: number): string {
  if (km < 1) {
    return `${Math.max(10, Math.round(km * 1000))} m`;
  }
  if (km < 100) {
    return `${km.toFixed(1).replace('.', ',')} km`;
  }
  return `${Math.round(km)} km`;
}

function htmlToPlainText(input: string): string {
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanCandidateAddress(raw: string): string {
  return raw
    .replace(/^[\s\-–—:,;•*]+/, '')
    .replace(/[\s\-–—:,;•*]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isJunkCandidate(candidate: string): boolean {
  if (candidate.length < 7 || candidate.length > 160) return true;
  const lower = candidate.toLowerCase();
  if (/https?:\/\/|www\.|mailto:|@/.test(lower)) return true;
  if (
    /\b(unsubscribe|privacy|cookie|copyright|diritti riservati|informativa|gdpr|telef|fax|p\.iva|partita iva|codice fiscale|iban)\b/i.test(
      lower
    )
  ) {
    return true;
  }
  // Must have at least two words and not be purely numbers/symbols
  const words = candidate.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ]/.test(w));
  if (words.length < 2) return true;
  return false;
}

export function isLikelyPhysicalLocation(location: string | undefined | null): boolean {
  const clean = (location || '').trim();
  if (!clean || clean.length < 3) return false;
  if (/^https?:\/\//i.test(clean)) return false;
  if (/^(google\s*meet|zoom|microsoft\s*teams|teams|webex|online|remoto|da remoto|telefonata|call)$/i.test(clean)) {
    return false;
  }
  if (/meet\.google\.com|zoom\.us|teams\.microsoft\.com/i.test(clean) && !clean.includes(',') && clean.split(/\s+/).length <= 3) {
    return false;
  }
  return true;
}

export function extractAddressesFromEmailContent(
  params: {
    textBody?: string;
    htmlBody?: string;
    subject?: string;
    extraLocations?: string[];
  },
  maxResults = 6
): ExtractedAddress[] {
  const results: ExtractedAddress[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (
    raw: string,
    kind: ExtractedAddressKind,
    label: string,
    source: 'auto' | 'gemini' | 'ics' = 'auto'
  ) => {
    const clean = cleanCandidateAddress(raw);
    if (isJunkCandidate(clean)) return;
    const norm = clean
      .toLowerCase()
      .replace(/[.,;:'"()]/g, '')
      .replace(/\s+/g, ' ');
    if (seenKeys.has(norm)) return;
    seenKeys.add(norm);
    results.push({ address: clean, label, kind, source });
  };

  for (const loc of params.extraLocations || []) {
    if (isLikelyPhysicalLocation(loc)) {
      pushCandidate(loc, 'venue', 'Luogo evento', 'ics');
    }
  }

  const combinedText = [
    params.subject || '',
    params.textBody || (params.htmlBody ? htmlToPlainText(params.htmlBody) : ''),
  ]
    .filter(Boolean)
    .join('\n');

  if (!combinedText.trim()) return results;

  // 1. Explicit location labels ("Indirizzo:", "Sede:", "Luogo:", "Dove:")
  const explicitLabelRe =
    /(?:^|\n)\s*(?:Indirizzo|Sede(?:\s+operativa|\s+legale)?|Luogo|Dove|Location|Venue|Address|Punto di incontro)\s*[:\-]\s*([^\n]{6,130})/gi;
  let m: RegExpExecArray | null;
  while ((m = explicitLabelRe.exec(combinedText)) !== null) {
    const val = m[1].split(/\s*\|\s*|\s+Tel\.?\b|\s+Email\b/i)[0];
    if (isLikelyPhysicalLocation(val)) {
      pushCandidate(val, 'venue', 'Luogo indicato', 'auto');
    }
  }

  // 2. Italian / European street addresses (+ optional civic number & CAP + City)
  const italianStreetRe =
    /\b((?:Via|Viale|Piazza|Piazzale|P\.zza|Corso|C\.so|Largo|Vicolo|Strada|Str\.|Lungomare|Lungotevere|Lungarno|Circonvallazione|Borgo|Contr[àa]|Salita|Passeggiata|Localit[àa]|Loc\.|Frazione|Zona Industriale|Traversa|Rotonda|Riviera)\s+(?:[A-ZÀ-Ÿ0-9][A-Za-zÀ-ÿ0-9'’°.\-\/]*)(?:\s+(?:di|del|della|dei|degli|delle|d'|da|a|in|san|santa|s\.|[A-ZÀ-Ÿ0-9][A-Za-zÀ-ÿ0-9'’°.\-\/]*)){0,6}(?:,?\s*(?:n\.?|nr\.?|num\.?)?\s*\d{1,5}(?:\s*[\/\-]\s*\d{1,4})?[a-zA-Z]?)?(?:\s*[-–,]?\s*(?:\d{5}\s+[A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’\-]+(?:\s+[A-ZÀ-Ÿ][A-Za-zÀ-ÿ'’\-]+){0,2}(?:\s*\([A-Z]{2}\))?)?)?)/g;

  while ((m = italianStreetRe.exec(combinedText)) !== null) {
    const raw = m[1].replace(/\s*[\r\n]+.*$/, '');
    if (raw.split(/\s+/).length >= 2) {
      pushCandidate(raw, 'address', 'Indirizzo rilevato', 'auto');
    }
  }

  // 3. International street addresses (e.g. "221B Baker Street, London", "100 Main Ave")
  const intlStreetRe =
    /\b(\d{1,5}[a-zA-Z]?\s+[A-Z][A-Za-z0-9'’.\-]+(?:\s+[A-Z][A-Za-z0-9'’.\-]+){0,3}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Square|Sq\.?|Place|Pl\.?|Rue|Strasse|Straße|Platz)(?:,\s*[A-Za-z0-9\s\-]{2,40}){0,2})/g;
  while ((m = intlStreetRe.exec(combinedText)) !== null) {
    pushCandidate(m[1], 'address', 'Indirizzo estero', 'auto');
  }

  // 4. Hotels / Conference venues / Palazzi
  const hotelVenueRe =
    /\b((?:Grand\s+Hotel|Hotel|NH\s+Collection|NH\s+Hotel|Hilton|Sheraton|Marriott|Novotel|Best\s+Western|Starhotels|AC\s+Hotel|Holiday\s+Inn|Centro\s+Congressi|Palazzo\s+dei\s+Congressi|Fiera\s+di)\s+[A-ZÀ-Ÿ0-9][A-Za-zÀ-ÿ0-9'’&.\-\s]{2,55})/g;
  while ((m = hotelVenueRe.exec(combinedText)) !== null) {
    const raw = m[1].split(/[,;\n]/)[0];
    pushCandidate(raw, 'hotel', 'Hotel / Struttura', 'auto');
  }

  return results.slice(0, maxResults);
}

export async function extractAddressesWithGemini(
  token: string,
  emailText: string
): Promise<ExtractedAddress[]> {
  const prompt = [
    'Estrai esclusivamente indirizzi fisici reali, hotel, sedi aziendali o luoghi di incontro presenti nel testo email seguente.',
    'Restituisci SOLO un array JSON valido (senza markdown né testo extra) con oggetti nel formato:',
    '[{"address":"indirizzo completo per ricerca su mappa (es. Via Roma 10, 20121 Milano)","label":"breve etichetta (es. Sede riunione / Hotel / Sede cliente)","kind":"address|hotel|venue"}]',
    'Se non ci sono indirizzi fisici reali (solo link Meet/Zoom o URL), restituisci [].',
  ].join('\n');

  const reply = await askGeminiAssist(token, {
    task: 'chat',
    prompt,
    context: emailText.slice(0, 7000),
  });

  const cleaned = reply
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const startIdx = cleaned.indexOf('[');
  const endIdx = cleaned.lastIndexOf(']');
  if (startIdx === -1 || endIdx <= startIdx) return [];

  try {
    const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as Array<{
      address?: string;
      label?: string;
      kind?: string;
    }>;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: ExtractedAddress[] = [];
    for (const item of parsed) {
      const addr = cleanCandidateAddress(String(item?.address || ''));
      if (!addr || !isLikelyPhysicalLocation(addr) || isJunkCandidate(addr)) continue;
      const key = addr.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const kind: ExtractedAddressKind =
        item?.kind === 'hotel' ? 'hotel' : item?.kind === 'venue' ? 'venue' : 'address';
      out.push({
        address: addr,
        label: (item?.label || 'Luogo rilevato da Gemini').trim().slice(0, 48),
        kind,
        source: 'gemini',
      });
    }
    return out.slice(0, 8);
  } catch {
    return [];
  }
}

async function queryPhotonFallback(
  query: string,
  biasCoords?: GeoBiasCoords
): Promise<OsmGeocodeResult[]> {
  const simplified = query
    .replace(/\(\s*[A-Z]{2}\s*\)/g, ' ')
    .replace(/\b(?:n\.?|nr\.?)\s*(?=\d)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const params = new URLSearchParams({
    q: simplified || query,
    limit: '5',
  });
  if (biasCoords) {
    params.set('lat', biasCoords.lat.toFixed(5));
    params.set('lon', biasCoords.lon.toFixed(5));
  }

  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    features?: Array<{
      geometry?: { coordinates?: [number, number] };
      properties?: {
        name?: string;
        street?: string;
        housenumber?: string;
        postcode?: string;
        city?: string;
        town?: string;
        village?: string;
        state?: string;
        country?: string;
        osm_value?: string;
      };
    }>;
  };

  return (data.features || [])
    .map((f) => {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) return null;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
      const p = f.properties || {};
      const streetLine = [p.street, p.housenumber].filter(Boolean).join(' ');
      const cityLine = [p.postcode, p.city || p.town || p.village].filter(Boolean).join(' ');
      const label = Array.from(
        new Set(
          [p.name, streetLine && streetLine !== p.name ? streetLine : '', cityLine, p.state, p.country]
            .map((x) => (x || '').trim())
            .filter(Boolean)
        )
      ).join(', ');
      return {
        lat,
        lon,
        displayName: label || query,
        type: p.osm_value,
        source: 'photon' as const,
        distanceKm: biasCoords ? computeDistanceKm(biasCoords.lat, biasCoords.lon, lat, lon) : undefined,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function geocodeWithNominatim(
  query: string,
  biasCoords?: GeoBiasCoords
): Promise<OsmGeocodeResult[]> {
  const clean = query.trim();
  if (!clean) return [];

  const cacheKey = `${clean.toLowerCase()}@${
    biasCoords ? `${biasCoords.lat.toFixed(2)},${biasCoords.lon.toFixed(2)}` : 'none'
  }`;
  const cached = geocodeCache.get(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({ q: clean });
  if (biasCoords) {
    params.set('lat', biasCoords.lat.toFixed(5));
    params.set('lon', biasCoords.lon.toFixed(5));
  }

  try {
    const res = await fetch(`/api/geocode?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: OsmGeocodeResult[] };
      if (Array.isArray(data.results)) {
        const list = data.results.map((item) => ({
          ...item,
          distanceKm:
            typeof item.distanceKm === 'number'
              ? item.distanceKm
              : biasCoords
                ? computeDistanceKm(biasCoords.lat, biasCoords.lon, item.lat, item.lon)
                : undefined,
        }));
        if (list.length > 0) {
          geocodeCache.set(cacheKey, list);
          return list;
        }
      }
    }
  } catch {
    // Fall back to direct Photon lookup below
  }

  const fallback = await queryPhotonFallback(clean, biasCoords).catch(() => []);
  if (fallback.length > 0) {
    geocodeCache.set(cacheKey, fallback);
  }
  return fallback;
}

export async function reverseGeocodeCoords(lat: number, lon: number): Promise<string> {
  try {
    const params = new URLSearchParams({
      lat: lat.toFixed(6),
      lon: lon.toFixed(6),
    });
    const res = await fetch(`/api/reverse-geocode?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { displayName?: string };
      if (data.displayName) return data.displayName;
    }
  } catch {
    // try photon direct reverse fallback
  }

  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        features?: Array<{
          properties?: {
            name?: string;
            street?: string;
            housenumber?: string;
            postcode?: string;
            city?: string;
            town?: string;
            village?: string;
            country?: string;
          };
        }>;
      };
      const p = data.features?.[0]?.properties;
      if (p) {
        const streetLine = [p.street, p.housenumber].filter(Boolean).join(' ');
        const cityLine = [p.postcode, p.city || p.town || p.village].filter(Boolean).join(' ');
        const label = Array.from(
          new Set([p.name, streetLine, cityLine, p.country].filter(Boolean))
        ).join(', ');
        if (label) return label;
      }
    }
  } catch {
    // ignore
  }

  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

export function buildOsmEmbedUrl(lat: number, lon: number, zoomSteps = 16): string {
  const clampedZoom = Math.max(10, Math.min(18, zoomSteps));
  const deltaLat = 180 / Math.pow(2, clampedZoom - 1) / 3.5;
  const deltaLon = 360 / Math.pow(2, clampedZoom - 1) / 3.5;
  const minLon = (lon - deltaLon).toFixed(6);
  const minLat = (lat - deltaLat).toFixed(6);
  const maxLon = (lon + deltaLon).toFixed(6);
  const maxLat = (lat + deltaLat).toFixed(6);
  const bbox = `${minLon},${minLat},${maxLon},${maxLat}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(
    bbox
  )}&layer=mapnik&marker=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

export function buildOsmDirectUrl(lat: number, lon: number, zoom = 16): string {
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(
    6
  )}#map=${Math.max(10, Math.min(19, zoom))}/${lat.toFixed(6)}/${lon.toFixed(6)}`;
}

export function buildOsmDirectionsUrl(from: GeoBiasCoords, to: GeoBiasCoords): string {
  return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${from.lat.toFixed(
    6
  )}%2C${from.lon.toFixed(6)}%3B${to.lat.toFixed(6)}%2C${to.lon.toFixed(6)}`;
}

export function buildGoogleMapsDirectUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query.trim())}`;
}

export function buildGoogleMapsDirectionsUrl(
  from: GeoBiasCoords | null,
  toQuery: string
): string {
  if (!from) return buildGoogleMapsDirectUrl(toQuery);
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat.toFixed(6)},${from.lon.toFixed(
    6
  )}&destination=${encodeURIComponent(toQuery.trim())}`;
}
