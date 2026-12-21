import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  Presentation,
  RefreshCw,
  X,
} from 'lucide-react';
import { getDriveFileTitle } from '../lib/workspaceApis';
import {
  buildWorkspaceEmbedUrl,
  buildWorkspaceExternalUrl,
  isMicrosoftEdgeBrowser,
  shouldAvoidGoogleIframeEmbed,
  WORKSPACE_EMBED_META,
  type WorkspaceDocLink,
  type WorkspaceEmbedKind,
} from '../lib/workspaceLinks';
import {
  NativeDocEditor,
  NativePresentationPreview,
  NativeSheetEditor,
} from './WorkspaceNativeEditors';

interface WorkspaceQuickEditDrawerProps {
  token: string;
  userEmail?: string;
  link: WorkspaceDocLink | null;
  onClose: () => void;
  onAuthExpired?: () => void;
  onReauthAccount?: (
    targetEmail?: string,
    options?: { promptConsent?: boolean }
  ) => Promise<void> | void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

const resolvedTitleCache = new Map<string, string>();

function renderKindIcon(kind: WorkspaceEmbedKind, className: string) {
  if (kind === 'spreadsheets') return <FileSpreadsheet className={className} />;
  if (kind === 'presentation') return <Presentation className={className} />;
  return <FileText className={className} />;
}

export const WorkspaceQuickEditDrawer: React.FC<WorkspaceQuickEditDrawerProps> = ({
  token,
  userEmail = '',
  link,
  onClose,
  onAuthExpired,
  onReauthAccount,
  onNotify,
}) => {
  const isEdge = useMemo(() => isMicrosoftEdgeBrowser(), []);
  const avoidIframeEmbed = useMemo(() => shouldAvoidGoogleIframeEmbed(), []);
  const [embedMode, setEmbedMode] = useState<'native' | 'compact' | 'full'>(() =>
    shouldAvoidGoogleIframeEmbed() ? 'native' : 'compact'
  );
  const [expanded, setExpanded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [resolvedTitle, setResolvedTitle] = useState<string>('');
  const [reauthing, setReauthing] = useState(false);
  const [localBanner, setLocalBanner] = useState<{
    msg: string;
    type: 'success' | 'error';
    showReauth?: boolean;
  } | null>(null);

  const handleTargetedReauth = useCallback(async () => {
    if (!onReauthAccount) {
      onAuthExpired?.();
      return;
    }
    setReauthing(true);
    try {
      await onReauthAccount(userEmail || undefined, { promptConsent: true });
      setLocalBanner(null);
      setReloadNonce((n) => n + 1);
    } finally {
      setReauthing(false);
    }
  }, [onReauthAccount, onAuthExpired, userEmail]);

  const handleAuthExpired = useCallback(() => {
    if (onReauthAccount) {
      setLocalBanner({
        msg: `Sessione scaduta o permessi mancanti per ${userEmail || 'questo account'}. Riautentica solo questo account senza rimuovere gli altri account salvati.`,
        type: 'error',
        showReauth: true,
      });
    } else if (onAuthExpired) {
      onAuthExpired();
    } else {
      setLocalBanner({
        msg: `Sessione Google scaduta per ${userEmail || 'questo account'}: riautentica l’account per continuare.`,
        type: 'error',
      });
    }
  }, [onReauthAccount, onAuthExpired, userEmail]);

  const handleNotify = useCallback(
    (msg: string, type: 'success' | 'error' = 'success') => {
      if (onNotify) {
        onNotify(msg, type);
      } else {
        setLocalBanner({ msg, type });
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!link) return;
    setIframeLoading(true);
    setReloadNonce(0);
    setLocalBanner(null);

    const cached = resolvedTitleCache.get(link.fileId);
    if (cached) {
      setResolvedTitle(cached);
      return;
    }

    setResolvedTitle('');
    let cancelled = false;
    void getDriveFileTitle(token, link.fileId).then((meta) => {
      if (cancelled || !meta?.name) return;
      resolvedTitleCache.set(link.fileId, meta.name);
      setResolvedTitle(meta.name);
    });

    return () => {
      cancelled = true;
    };
  }, [token, link]);

  useEffect(() => {
    if (!link) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [link, onClose]);

  if (!link) return null;

  const meta = WORKSPACE_EMBED_META[link.kind];
  const displayTitle = resolvedTitle || link.label || meta.name;
  const externalUrl = buildWorkspaceExternalUrl(link, userEmail);
  const iframeSrc =
    embedMode === 'native'
      ? 'about:blank'
      : buildWorkspaceEmbedUrl(link, embedMode, userEmail);

  return (
    <div
      className="fixed inset-0 z-[85] flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Modifica rapida ${displayTitle}`}
    >
      <div
        className={`flex h-full flex-col border-l border-slate-200 bg-white shadow-2xl transition-[width] duration-200 dark:border-slate-700 dark:bg-slate-900 ${
          expanded ? 'w-[98vw] max-w-[1380px]' : 'w-[94vw] max-w-[860px]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/80">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.badgeClass}`}
            >
              {renderKindIcon(link.kind, 'h-4 w-4')}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                {displayTitle}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {meta.name} ·{' '}
                {embedMode === 'native'
                  ? 'apertura interna via API Google Workspace'
                  : 'modifica rapida interna (salvataggio automatico su Drive)'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setEmbedMode('native')}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  embedMode === 'native'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Editor Zeno
              </button>
              <button
                type="button"
                onClick={() => {
                  if (embedMode !== 'compact') {
                    setIframeLoading(true);
                    setEmbedMode('compact');
                  }
                }}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  embedMode === 'compact'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Compatta
              </button>
              <button
                type="button"
                onClick={() => {
                  if (embedMode !== 'full') {
                    setIframeLoading(true);
                    setEmbedMode('full');
                  }
                }}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  embedMode === 'full'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Completa
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (embedMode !== 'native') setIframeLoading(true);
                setReloadNonce((n) => n + 1);
              }}
              title="Ricarica documento"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Riduci larghezza pannello' : 'Allarga pannello'}
              className="hidden rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 sm:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {expanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              title="Apri in una nuova scheda del browser"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Apri in Google</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              title="Chiudi pannello (Esc)"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {localBanner && (
          <div
            className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs ${
              localBanner.type === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200'
            }`}
          >
            <span>{localBanner.msg}</span>
            <div className="flex items-center gap-1.5">
              {localBanner.showReauth && onReauthAccount && (
                <button
                  type="button"
                  disabled={reauthing}
                  onClick={() => void handleTargetedReauth()}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${reauthing ? 'animate-spin' : ''}`} />
                  {reauthing ? 'Riautenticazione…' : `Riautentica ${userEmail || 'account'}`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setLocalBanner(null)}
                className="rounded p-0.5 hover:bg-black/5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="relative flex min-h-0 flex-1 flex-col bg-white dark:bg-slate-950">
          {embedMode === 'native' ? (
            link.kind === 'spreadsheets' ? (
              <NativeSheetEditor
                token={token}
                spreadsheetId={link.fileId}
                spreadsheetTitle={displayTitle}
                initialGid={link.gid}
                externalUrl={externalUrl}
                refreshNonce={reloadNonce}
                isEdgeNotice={isEdge}
                onSwitchToGoogleIframe={() => {
                  setIframeLoading(true);
                  setEmbedMode('compact');
                }}
                onTitleResolved={(t) => {
                  resolvedTitleCache.set(link.fileId, t);
                  setResolvedTitle(t);
                }}
                onAuthExpired={handleAuthExpired}
                onNotify={handleNotify}
              />
            ) : link.kind === 'document' ? (
              <NativeDocEditor
                token={token}
                documentId={link.fileId}
                documentTitle={displayTitle}
                externalUrl={externalUrl}
                refreshNonce={reloadNonce}
                isEdgeNotice={isEdge}
                onSwitchToGoogleIframe={() => {
                  setIframeLoading(true);
                  setEmbedMode('compact');
                }}
                onTitleResolved={(t) => {
                  resolvedTitleCache.set(link.fileId, t);
                  setResolvedTitle(t);
                }}
                onAuthExpired={handleAuthExpired}
                onNotify={handleNotify}
              />
            ) : (
              <NativePresentationPreview
                token={token}
                fileId={link.fileId}
                title={displayTitle}
                externalUrl={externalUrl}
                refreshNonce={reloadNonce}
                isEdgeNotice={isEdge}
                onSwitchToGoogleIframe={() => {
                  setIframeLoading(true);
                  setEmbedMode('compact');
                }}
                onAuthExpired={handleAuthExpired}
              />
            )
          ) : (
            <>
              {iframeLoading && (
                <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/90 text-slate-600 dark:bg-slate-900/90 dark:text-slate-300">
                  <Loader2 className="h-6 w-6 animate-spin text-[#0F6CBD]" />
                  <span className="text-xs font-medium">Caricamento {meta.name}…</span>
                </div>
              )}
              <iframe
                key={`${link.key}-${userEmail}-${embedMode}-${reloadNonce}`}
                src={iframeSrc}
                title={displayTitle}
                onLoad={() => setIframeLoading(false)}
                className="h-full w-full border-0"
                allow="clipboard-read; clipboard-write"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          <span className="truncate">
            {embedMode === 'native'
              ? avoidIframeEmbed
                ? `Editor Zeno attivo${userEmail ? ` (${userEmail})` : ''} per evitare blocchi cookie/sessione; usa «Apri in Google» per tutte le funzioni.`
                : `Editor Zeno attivo${userEmail ? ` (${userEmail})` : ''} — se preferisci tutte le funzioni Google usa «Apri in Google».`
              : `Account: ${userEmail || 'attivo'} — in caso di blocco cookie/sessione o errore 400 usa «Editor Zeno» o «Apri in Google».`}
          </span>
          <span className="shrink-0 font-mono text-[10px] opacity-75">ESC per chiudere</span>
        </div>
      </div>
    </div>
  );
};
