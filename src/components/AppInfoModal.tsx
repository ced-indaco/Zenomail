import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, Info, Loader2, Smartphone, X } from 'lucide-react';
import {
  formatReleaseDateIt,
  getReleaseVersion,
  ZENO_RELEASE_INFO,
} from '../lib/releaseInfo';
import { usePWAInstall } from '../hooks/usePWAInstall';

export interface AppInfoPWAState {
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  install: () => Promise<boolean>;
}

interface AppInfoModalProps {
  onClose: () => void;
  pwa: AppInfoPWAState;
}

interface AppInfoContentProps {
  pwa: AppInfoPWAState;
  onClose?: () => void;
  titleId?: string;
}

const AppInfoContent: React.FC<AppInfoContentProps> = ({
  pwa,
  onClose,
  titleId = 'zeno-info-title',
}) => {
  const [installStatus, setInstallStatus] = useState<
    'idle' | 'installing' | 'installed' | 'dismissed' | 'error'
  >(pwa.isInstalled ? 'installed' : 'idle');

  useEffect(() => {
    if (pwa.isInstalled) {
      setInstallStatus('installed');
    }
  }, [pwa.isInstalled]);

  const versionLabel = getReleaseVersion(ZENO_RELEASE_INFO.version);
  const formattedDate = formatReleaseDateIt(ZENO_RELEASE_INFO.updatedAtIso);
  const changesList = Array.isArray(ZENO_RELEASE_INFO.changes)
    ? ZENO_RELEASE_INFO.changes.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];

  const handleInstallClick = async () => {
    if (!pwa.isInstallable || installStatus === 'installing' || pwa.isInstalled) return;
    setInstallStatus('installing');
    try {
      const accepted = await pwa.install();
      setInstallStatus(accepted ? 'installed' : 'dismissed');
    } catch {
      setInstallStatus('error');
    }
  };

  return (
    <div className="zeno-scroll w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
            <Info className="h-4 w-4" />
          </div>
          <div>
            <h2
              id={titleId}
              className="font-display text-sm font-bold text-slate-900 dark:text-white"
            >
              Info · {ZENO_RELEASE_INFO.appName || 'Zeno Mail'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Dettagli dell&apos;ultimo aggiornamento e installazione
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Chiudi Info"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Version & Release Timestamp */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Versione
          </p>
          <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white">
            {versionLabel !== 'N/D' ? `v${versionLabel}` : versionLabel}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Ultimo aggiornamento
          </p>
          <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-white">
            {formattedDate}
          </p>
        </div>
      </div>

      {/* Compact Release Highlights */}
      <div className="mt-4">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          Novità di questa versione
        </h3>
        {changesList.length > 0 ? (
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {changesList.map((entry, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0F6CBD] dark:bg-[#479EF5]" />
                <span>{entry}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Nessun dettaglio disponibile per questa versione.
          </p>
        )}
      </div>

      {/* PWA Install Section */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/45">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Applicazione (PWA)
            </span>
          </div>

          {pwa.isInstalled || installStatus === 'installed' ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              App già installata
            </span>
          ) : pwa.isInstallable ? (
            <button
              type="button"
              disabled={installStatus === 'installing'}
              onClick={() => void handleInstallClick()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0] disabled:opacity-60"
            >
              {installStatus === 'installing' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  In corso...
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  Installa app
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
              title="Prompt di installazione automatico non disponibile in questo browser"
            >
              <Download className="h-3.5 w-3.5" />
              Installa app
            </button>
          )}
        </div>

        {!pwa.isInstalled && installStatus === 'dismissed' && (
          <p className="mt-2 text-[11px] text-amber-800 dark:text-amber-300">
            Installazione annullata. Puoi riprovare in qualsiasi momento dal pulsante qui sopra o
            dal menu del browser.
          </p>
        )}

        {!pwa.isInstalled && installStatus === 'error' && (
          <p className="mt-2 text-[11px] text-rose-700 dark:text-rose-300">
            Impossibile avviare il prompt di installazione automatico. Usa il menu del browser.
          </p>
        )}

        {!pwa.isInstalled && !pwa.isInstallable && installStatus !== 'installed' && (
          <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            {pwa.isIOS
              ? 'Su iPhone/iPad: tocca il pulsante Condividi in Safari e scegli "Aggiungi alla schermata Home".'
              : 'Il browser non espone al momento il prompt automatico: apri il menu del browser (⋮) e seleziona "Installa app" o "Aggiungi a schermata Home".'}
          </p>
        )}
      </div>

      {/* Credits Footer */}
      <div className="mt-4 border-t border-slate-200 pt-3 text-center dark:border-slate-800">
        <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
          {ZENO_RELEASE_INFO.credits || 'Applicazione ideata e sviluppata da Francesco Balboni'}
        </p>
      </div>
    </div>
  );
};

export const AppInfoModal: React.FC<AppInfoModalProps> = ({ onClose, pwa }) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zeno-info-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl">
        <AppInfoContent pwa={pwa} onClose={onClose} titleId="zeno-info-modal-title" />
      </div>
    </div>,
    document.body
  );
};

export const AppInfoView: React.FC = () => {
  const pwa = usePWAInstall();

  return (
    <div className="zeno-scroll flex min-h-0 flex-1 items-start justify-center overflow-y-auto p-4 sm:p-8">
      <AppInfoContent pwa={pwa} titleId="zeno-info-view-title" />
    </div>
  );
};
