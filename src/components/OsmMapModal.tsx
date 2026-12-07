import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  CalendarPlus,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Route,
  Search,
  X,
} from 'lucide-react';
import {
  buildGoogleMapsDirectUrl,
  buildGoogleMapsDirectionsUrl,
  buildOsmDirectionsUrl,
  buildOsmDirectUrl,
  computeDistanceKm,
  formatDistanceItalian,
  GeoBiasCoords,
  geocodeWithNominatim,
  OsmGeocodeResult,
  reverseGeocodeCoords,
} from '../lib/addressExtractor';

interface OsmMapModalProps {
  open: boolean;
  initialAddress: string;
  title?: string;
  onClose: () => void;
  onUseInCalendar?: (address: string) => void;
  onApplyToLocationField?: (address: string) => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

type GeoStatus = 'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable' | 'error';

interface UserPosition extends GeoBiasCoords {
  accuracy?: number;
  label?: string;
}

function createUserLocationIcon(): L.DivIcon {
  return L.divIcon({
    className: 'zeno-user-pin',
    html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(15,108,189,0.26);"></span>
      <span style="width:12px;height:12px;border-radius:9999px;background:#0F6CBD;border:2.5px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.4);"></span>
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function createDestinationIcon(): L.DivIcon {
  return L.divIcon({
    className: 'zeno-dest-pin',
    html: `<div style="width:28px;height:36px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.38));">
      <svg viewBox="0 0 24 32" width="28" height="36" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M12 0C5.373 0 0 5.373 0 12c0 8.25 12 20 12 20s12-11.75 12-20C24 5.373 18.627 0 12 0z" fill="#059669" stroke="#ffffff" stroke-width="1.6"/>
        <circle cx="12" cy="11.5" r="4.2" fill="#ffffff"/>
      </svg>
    </div>`,
    iconSize: [28, 36],
    iconAnchor: [14, 35],
    popupAnchor: [0, -32],
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const OsmMapModal: React.FC<OsmMapModalProps> = ({
  open,
  initialAddress,
  title,
  onClose,
  onUseInCalendar,
  onApplyToLocationField,
  onNotify,
}) => {
  const [queryInput, setQueryInput] = useState(initialAddress);
  const [results, setResults] = useState<OsmGeocodeResult[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [reverseBusy, setReverseBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [geoStatus, setGeoStatus] = useState<GeoStatus>('idle');
  const [geoErrorDetail, setGeoErrorDetail] = useState<string | null>(null);
  const [userPos, setUserPos] = useState<UserPosition | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const destMarkerRef = useRef<L.Marker | null>(null);
  const userPosRef = useRef<UserPosition | null>(null);
  const lastSearchedQueryRef = useRef<string>('');
  const initialFocusHandledRef = useRef<boolean>(false);

  useEffect(() => {
    userPosRef.current = userPos;
  }, [userPos]);

  const runSearch = useCallback(
    async (rawQuery: string, biasOverride?: GeoBiasCoords | null) => {
      const clean = rawQuery.trim();
      if (!clean) {
        setResults([]);
        setSelectedIdx(0);
        setErrorMsg(null);
        lastSearchedQueryRef.current = '';
        return;
      }

      const bias = biasOverride !== undefined ? biasOverride : userPosRef.current;
      setLoading(true);
      setErrorMsg(null);
      lastSearchedQueryRef.current = clean;

      try {
        const found = await geocodeWithNominatim(clean, bias || undefined);
        setResults(found);
        setSelectedIdx(0);
        if (found.length === 0) {
          setErrorMsg(
            'Indirizzo non trovato su OpenStreetMap. Prova ad accorciare il nome (es. "Via Roma 10, Milano") oppure clicca direttamente un punto sulla mappa.'
          );
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Errore durante la ricerca su OpenStreetMap.'
        );
        setResults([]);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const requestUserLocation = useCallback(
    (centerImmediately = true) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setGeoStatus('unavailable');
        setGeoErrorDetail('Geolocalizzazione non supportata da questo browser.');
        return;
      }

      setGeoStatus('requesting');
      setGeoErrorDetail(null);

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const lat = position.coords.latitude;
          const lon = position.coords.longitude;
          const accuracy = position.coords.accuracy;
          const basePos: UserPosition = { lat, lon, accuracy };
          setUserPos(basePos);
          setGeoStatus('granted');

          if (centerImmediately && mapRef.current && !lastSearchedQueryRef.current) {
            mapRef.current.setView([lat, lon], 15, { animate: true });
          }

          // Reverse geocode user's current position in background
          const label = await reverseGeocodeCoords(lat, lon).catch(
            () => `${lat.toFixed(5)}, ${lon.toFixed(5)}`
          );
          setUserPos((prev) => (prev ? { ...prev, label } : { lat, lon, accuracy, label }));

          // If user searched something that returned 0 results before GPS arrived, retry with proximity bias
          if (lastSearchedQueryRef.current) {
            setResults((prev) => {
              if (prev.length === 0) {
                void runSearch(lastSearchedQueryRef.current, { lat, lon });
                return prev;
              }
              return prev.map((r) => ({
                ...r,
                distanceKm: computeDistanceKm(lat, lon, r.lat, r.lon),
              }));
            });
          }
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGeoStatus('denied');
            setGeoErrorDetail(
              'Permesso posizione negato o bloccato dal browser. Consenti la geolocalizzazione per individuare dove ti trovi.'
            );
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            setGeoStatus('unavailable');
            setGeoErrorDetail('Posizione GPS/rete attualmente non disponibile.');
          } else {
            setGeoStatus('error');
            setGeoErrorDetail('Timeout durante il rilevamento della tua posizione.');
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 9000,
          maximumAge: 120000,
        }
      );
    },
    [runSearch]
  );

  // Reset & initialize on modal open
  useEffect(() => {
    if (!open) {
      initialFocusHandledRef.current = false;
      return;
    }

    const cleanInit = initialAddress.trim();
    setQueryInput(initialAddress);
    setCopied(false);
    setResults([]);
    setSelectedIdx(0);
    setErrorMsg(null);
    initialFocusHandledRef.current = false;

    requestUserLocation(!cleanInit);
    if (cleanInit) {
      void runSearch(cleanInit, userPosRef.current);
    } else {
      lastSearchedQueryRef.current = '';
    }
  }, [open, initialAddress, requestUserLocation, runSearch]);

  // Initialize Leaflet map instance while modal is open
  useEffect(() => {
    if (!open || !mapContainerRef.current) return;

    const container = mapContainerRef.current;
    const defaultLat = userPosRef.current?.lat ?? 41.9028;
    const defaultLon = userPosRef.current?.lon ?? 12.4964;
    const defaultZoom = userPosRef.current ? 14 : 6;

    const map = L.map(container, {
      center: [defaultLat, defaultLon],
      zoom: defaultZoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', async (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      setReverseBusy(true);
      setErrorMsg(null);
      try {
        const displayName = await reverseGeocodeCoords(lat, lng);
        const bias = userPosRef.current;
        const picked: OsmGeocodeResult = {
          lat,
          lon: lng,
          displayName,
          source: 'nominatim',
          distanceKm: bias ? computeDistanceKm(bias.lat, bias.lon, lat, lng) : undefined,
        };
        setResults([picked]);
        setSelectedIdx(0);
        setQueryInput(displayName);
      } finally {
        setReverseBusy(false);
      }
    });

    mapRef.current = map;

    // Ensure proper layout sizing inside modal transition
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      window.clearTimeout(resizeTimer);
      userMarkerRef.current = null;
      destMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [open]);

  const active = results[selectedIdx] || null;

  // Sync markers & camera framing when userPos or active destination changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // User location marker
    if (userPos) {
      if (!userMarkerRef.current) {
        userMarkerRef.current = L.marker([userPos.lat, userPos.lon], {
          icon: createUserLocationIcon(),
          zIndexOffset: 200,
        }).addTo(map);
      } else {
        userMarkerRef.current.setLatLng([userPos.lat, userPos.lon]);
      }
      userMarkerRef.current.bindPopup(
        `<strong>La tua posizione</strong>${
          userPos.label ? `<br/><span style="font-size:11px;">${escapeHtml(userPos.label)}</span>` : ''
        }`
      );
    } else if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }

    // Destination marker
    if (active) {
      if (!destMarkerRef.current) {
        destMarkerRef.current = L.marker([active.lat, active.lon], {
          icon: createDestinationIcon(),
          zIndexOffset: 400,
        }).addTo(map);
      } else {
        destMarkerRef.current.setLatLng([active.lat, active.lon]);
      }
      destMarkerRef.current.bindPopup(
        `<strong>Destinazione</strong><br/><span style="font-size:11px;">${escapeHtml(active.displayName)}</span>`
      );
    } else if (destMarkerRef.current) {
      destMarkerRef.current.remove();
      destMarkerRef.current = null;
    }

    // Smart camera centering
    if (active && userPos) {
      const dist = computeDistanceKm(userPos.lat, userPos.lon, active.lat, active.lon);
      if (dist >= 0.05 && dist <= 250) {
        const bounds = L.latLngBounds(
          [userPos.lat, userPos.lon],
          [active.lat, active.lon]
        );
        map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16, animate: true });
      } else {
        map.setView([active.lat, active.lon], 16, { animate: true });
      }
      initialFocusHandledRef.current = true;
    } else if (active) {
      map.setView([active.lat, active.lon], 16, { animate: true });
      initialFocusHandledRef.current = true;
    } else if (userPos && !initialFocusHandledRef.current) {
      map.setView([userPos.lat, userPos.lon], 15, { animate: true });
      initialFocusHandledRef.current = true;
    }
  }, [active, userPos]);

  if (!open) return null;

  const effectiveAddress =
    active?.displayName || queryInput.trim() || userPos?.label || initialAddress;

  const distanceToActive =
    active && userPos
      ? computeDistanceKm(userPos.lat, userPos.lon, active.lat, active.lon)
      : active?.distanceKm;

  const handleCopy = async () => {
    const valueToCopy = queryInput.trim() || effectiveAddress;
    if (!valueToCopy) return;
    try {
      await navigator.clipboard.writeText(valueToCopy);
      setCopied(true);
      onNotify?.('Indirizzo copiato negli appunti.', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.('Impossibile copiare negli appunti.', 'error');
    }
  };

  const handleApplyCurrentPosition = () => {
    if (!userPos) return;
    const addr = userPos.label || `${userPos.lat.toFixed(5)}, ${userPos.lon.toFixed(5)}`;
    setQueryInput(addr);
    setResults([
      {
        lat: userPos.lat,
        lon: userPos.lon,
        displayName: addr,
        source: 'nominatim',
        distanceKm: 0,
      },
    ]);
    setSelectedIdx(0);
    mapRef.current?.setView([userPos.lat, userPos.lon], 16, { animate: true });
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <MapPin className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                {title || 'Mappa interattiva OpenStreetMap (gratuita)'}
              </h3>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Ricerca indirizzi migliorata + geolocalizzazione dispositivo a costo zero
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Chiudi mappa"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Geolocation Status / Permission Prompt Bar */}
        <div className="border-b border-slate-100 bg-slate-50/90 px-5 py-2 dark:border-slate-800 dark:bg-slate-950/70">
          {geoStatus === 'requesting' ? (
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
                Individuazione della tua posizione in corso... (conferma l’eventuale richiesta del browser)
              </span>
            </div>
          ) : geoStatus === 'granted' && userPos ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                <LocateFixed className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  <strong className="font-semibold">La tua posizione:</strong>{' '}
                  {userPos.label || `${userPos.lat.toFixed(5)}, ${userPos.lon.toFixed(5)}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    mapRef.current?.setView([userPos.lat, userPos.lon], 16, { animate: true });
                    userMarkerRef.current?.openPopup();
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-slate-900 dark:text-emerald-300"
                >
                  <Crosshair className="h-3 w-3" />
                  Centra su di me
                </button>
                <button
                  type="button"
                  onClick={handleApplyCurrentPosition}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Usa mia posizione
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {geoErrorDetail ||
                    'Consenti la posizione per centrare la mappa su di te e trovare indirizzi vicini.'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => requestUserLocation(true)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300"
              >
                <LocateFixed className="h-3 w-3" />
                Individua la mia posizione
              </button>
            </div>
          )}
        </div>

        {/* Search / Refine Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(queryInput);
          }}
          className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Cerca indirizzo, hotel o città (es. Via Roma 10, Milano)..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Navigation className="h-3.5 w-3.5" />}
            Cerca su mappa
          </button>
        </form>

        {/* Body */}
        <div className="zeno-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
          {results.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Risultati ({results.length}):
              </span>
              {results.map((r, i) => (
                <button
                  key={`${r.lat}-${r.lon}-${i}`}
                  type="button"
                  onClick={() => setSelectedIdx(i)}
                  className={`max-w-[280px] truncate rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    i === selectedIdx
                      ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                  title={r.displayName}
                >
                  {r.displayName}
                  {typeof r.distanceKm === 'number' ? ` (${formatDistanceItalian(r.distanceKm)})` : ''}
                </button>
              ))}
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Interactive Leaflet Map */}
          <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
            <div ref={mapContainerRef} className="relative z-0 h-80 w-full" />

            {(loading || reverseBusy) && (
              <div className="pointer-events-none absolute inset-x-0 top-2.5 z-10 flex justify-center">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-3 py-1 text-[11px] font-medium text-slate-700 shadow-md dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200">
                  <Loader2 className="h-3 w-3 animate-spin text-[#0F6CBD]" />
                  {reverseBusy ? 'Lettura indirizzo dal punto selezionato...' : 'Ricerca coordinate su OpenStreetMap...'}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-medium text-slate-700 dark:text-slate-200" title={effectiveAddress}>
                  {active
                    ? active.displayName
                    : userPos
                      ? 'Tocca la mappa per selezionare un indirizzo oppure cercalo sopra'
                      : 'Tocca la mappa o cerca un indirizzo per fissare la destinazione'}
                </span>
                {typeof distanceToActive === 'number' && distanceToActive > 0.01 && (
                  <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    A {formatDistanceItalian(distanceToActive)} da te
                  </span>
                )}
              </div>
              <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                {active
                  ? `${active.lat.toFixed(5)}, ${active.lon.toFixed(5)}`
                  : userPos
                    ? `${userPos.lat.toFixed(5)}, ${userPos.lon.toFixed(5)}`
                    : 'Clicca sulla mappa'}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!effectiveAddress}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copiato' : 'Copia indirizzo'}
            </button>

            <a
              href={
                userPos && (queryInput.trim() || effectiveAddress)
                  ? buildGoogleMapsDirectionsUrl(userPos, queryInput.trim() || effectiveAddress)
                  : buildGoogleMapsDirectUrl(queryInput.trim() || effectiveAddress || 'Italia')
              }
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              {userPos && active ? 'Indicazioni Google Maps' : 'Apri Google Maps'}
            </a>

            {active && userPos ? (
              <a
                href={buildOsmDirectionsUrl(userPos, { lat: active.lat, lon: active.lon })}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Route className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Percorso da qui (OSM)
              </a>
            ) : active ? (
              <a
                href={buildOsmDirectUrl(active.lat, active.lon, 16)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ExternalLink className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Apri OpenStreetMap
              </a>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {onApplyToLocationField && (
              <button
                type="button"
                disabled={!effectiveAddress}
                onClick={() => {
                  onApplyToLocationField(queryInput.trim() || effectiveAddress);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                Usa questo luogo
              </button>
            )}

            {onUseInCalendar && (
              <button
                type="button"
                disabled={!effectiveAddress}
                onClick={() => {
                  onUseInCalendar(queryInput.trim() || effectiveAddress);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Fissa in Calendar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
