import React, { useEffect, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  buildGoogleMapsDirectUrl,
  buildOsmDirectUrl,
  buildOsmEmbedUrl,
  geocodeWithNominatim,
  OsmGeocodeResult,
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [zoom, setZoom] = useState(16);
  const [copied, setCopied] = useState(false);

  const runSearch = async (rawQuery: string) => {
    const clean = rawQuery.trim();
    if (!clean) {
      setResults([]);
      setErrorMsg('Inserisci un indirizzo o un luogo da cercare.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const found = await geocodeWithNominatim(clean);
      setResults(found);
      setSelectedIdx(0);
      setZoom(16);
      if (found.length === 0) {
        setErrorMsg(
          'Indirizzo non trovato esattamente su OpenStreetMap. Prova ad accorciare il nome (es. rimuovendo interno/scala) oppure usa il link diretto Google Maps qui sotto.'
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
  };

  useEffect(() => {
    if (!open) return;
    setQueryInput(initialAddress);
    setCopied(false);
    void runSearch(initialAddress);
  }, [open, initialAddress]);

  if (!open) return null;

  const active = results[selectedIdx] || null;
  const effectiveAddress = active?.displayName || queryInput.trim() || initialAddress;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(queryInput.trim() || effectiveAddress);
      setCopied(true);
      onNotify?.('Indirizzo copiato negli appunti.', 'success');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.('Impossibile copiare negli appunti.', 'error');
    }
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
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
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
                Visualizzazione mappa a costo zero senza chiavi API a pagamento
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

        {/* Search / Refine Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(queryInput);
          }}
          className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50"
        >
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Cerca o affina indirizzo (es. Via Roma 10, Milano)..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
                  className={`max-w-[260px] truncate rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    i === selectedIdx
                      ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                  title={r.displayName}
                >
                  {r.displayName}
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Ricerca coordinate su OpenStreetMap...
              </p>
            </div>
          ) : active ? (
            <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
              <iframe
                key={`${active.lat}-${active.lon}-${zoom}`}
                title={`Mappa OpenStreetMap: ${active.displayName}`}
                src={buildOsmEmbedUrl(active.lat, active.lon, zoom)}
                className="h-80 w-full border-0"
                loading="lazy"
              />
              <div className="absolute right-3 top-3 flex flex-col gap-1 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-md backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/95">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(18, z + 1))}
                  className="rounded p-1.5 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  title="Avvicina zoom"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <div className="h-px bg-slate-200 dark:bg-slate-700" />
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(10, z - 1))}
                  className="rounded p-1.5 text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  title="Allontana zoom"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                <p className="min-w-0 flex-1 truncate font-medium text-slate-700 dark:text-slate-200" title={active.displayName}>
                  {active.displayName}
                </p>
                <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                  {active.lat.toFixed(5)}, {active.lon.toFixed(5)}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-6 text-center dark:border-slate-700 dark:bg-slate-950">
              <MapPin className="h-7 w-7 text-slate-400" />
              <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {errorMsg || 'Nessuna posizione caricata.'}
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copiato' : 'Copia indirizzo'}
            </button>

            <a
              href={buildGoogleMapsDirectUrl(queryInput.trim() || effectiveAddress)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              Apri Google Maps
            </a>

            {active && (
              <a
                href={buildOsmDirectUrl(active.lat, active.lon, zoom)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ExternalLink className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Apri OpenStreetMap
              </a>
            )}
          </div>

          <div className="flex items-center gap-2">
            {onApplyToLocationField && (
              <button
                type="button"
                onClick={() => {
                  onApplyToLocationField(queryInput.trim() || effectiveAddress);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                <Check className="h-3.5 w-3.5" />
                Usa questo luogo
              </button>
            )}

            {onUseInCalendar && (
              <button
                type="button"
                onClick={() => {
                  onUseInCalendar(queryInput.trim() || effectiveAddress);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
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
