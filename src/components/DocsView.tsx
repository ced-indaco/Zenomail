import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  createGoogleDoc,
  getGoogleDocMetadata,
  GoogleDocSummary,
  listGoogleDocs,
  WorkspaceContact,
} from '../lib/workspaceApis';
import {
  appendAuthUserParam,
  isMicrosoftEdgeBrowser,
  shouldAvoidGoogleIframeEmbed,
} from '../lib/workspaceLinks';
import { DriveShareModal } from './DriveShareModal';
import { NativeDocEditor } from './WorkspaceNativeEditors';

interface DocsViewProps {
  token: string;
  userEmail?: string;
  contacts?: WorkspaceContact[];
  searchQuery: string;
  onAuthExpired: () => void;
  onReauthAccount?: (
    targetEmail?: string,
    options?: { promptConsent?: boolean }
  ) => Promise<void> | void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  refreshTrigger: number;
}

export const DocsView: React.FC<DocsViewProps> = ({
  token,
  userEmail = '',
  contacts = [],
  searchQuery,
  onAuthExpired,
  onReauthAccount,
  onNotify,
  refreshTrigger,
}) => {
  const [docs, setDocs] = useState<GoogleDocSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const isEdge = useMemo(() => isMicrosoftEdgeBrowser(), []);
  const avoidIframeEmbed = useMemo(() => shouldAvoidGoogleIframeEmbed(), []);
  const [localSearch, setLocalSearch] = useState('');
  const [selectedDoc, setSelectedDoc] = useState<GoogleDocSummary | null>(null);
  const [docMetaTitle, setDocMetaTitle] = useState<string | null>(null);
  const [iframeMode, setIframeMode] = useState<'native' | 'full' | 'compact'>(() =>
    shouldAvoidGoogleIframeEmbed() ? 'native' : 'full'
  );
  const [iframeTick, setIframeTick] = useState(0);

  const [showCreateBox, setShowCreateBox] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);
  const [reauthNotice, setReauthNotice] = useState<{
    message: string;
    promptConsent: boolean;
  } | null>(null);
  const [reauthing, setReauthing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const handleTargetedReauth = useCallback(
    async (promptConsent = true) => {
      if (!onReauthAccount) {
        onAuthExpired();
        return;
      }
      setReauthing(true);
      try {
        await onReauthAccount(userEmail || undefined, { promptConsent });
        setReauthNotice(null);
        setScopeNotice(null);
      } finally {
        setReauthing(false);
      }
    },
    [onReauthAccount, onAuthExpired, userEmail]
  );

  const handleDocsAuthExpired = useCallback(() => {
    if (onReauthAccount) {
      setReauthNotice({
        message: `Sessione scaduta o permessi mancanti per ${userEmail || 'questo account'}. Riautentica solo questo account senza rimuovere gli altri account salvati.`,
        promptConsent: false,
      });
      return;
    }
    onAuthExpired();
  }, [onReauthAccount, onAuthExpired, userEmail]);

  const combinedQuery = (localSearch || searchQuery).trim();

  const loadDocs = useCallback(
    async (pageTok?: string) => {
      if (pageTok) setLoadingMore(true);
      else setLoading(true);

      try {
        const res = await listGoogleDocs(token, combinedQuery, pageTok);
        if (pageTok) {
          setDocs((prev) => [...prev, ...res.files]);
        } else {
          setDocs(res.files);
          if (!selectedDoc && res.files.length > 0) {
            setSelectedDoc(res.files[0]);
          }
        }
        setNextPageToken(res.nextPageToken);
        setScopeNotice(null);
        setReauthNotice(null);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleDocsAuthExpired();
        } else {
          const msg =
            err instanceof Error ? err.message : 'Impossibile caricare i documenti Google.';
          if (msg.toLowerCase().includes('insufficient') || msg.includes('403')) {
            setReauthNotice({
              message: `Permessi Google Docs insufficienti per ${userEmail || 'questo account'}. Riautentica solo questo account senza rimuovere gli altri account salvati.`,
              promptConsent: true,
            });
          }
          onNotify(msg, 'error');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [token, combinedQuery, handleDocsAuthExpired, userEmail, onNotify, selectedDoc]
  );

  useEffect(() => {
    void loadDocs();
  }, [token, combinedQuery, refreshTrigger]);

  useEffect(() => {
    if (!selectedDoc) {
      setDocMetaTitle(null);
      return;
    }
    let active = true;
    void getGoogleDocMetadata(token, selectedDoc.id)
      .then((meta) => {
        if (active) setDocMetaTitle(meta.title);
      })
      .catch(() => {
        if (active) setDocMetaTitle(null);
      });
    return () => {
      active = false;
    };
  }, [token, selectedDoc?.id]);

  const handleCreateDoc = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (creating) return;
    setCreating(true);
    setScopeNotice(null);
    try {
      const title =
        newDocTitle.trim() || `Nuovo documento ${new Date().toLocaleDateString('it-IT')}`;
      const created = await createGoogleDoc(token, title);
      setDocs((prev) => [created, ...prev]);
      setSelectedDoc(created);
      setNewDocTitle('');
      setShowCreateBox(false);
      onNotify(`Documento "${created.name}" creato su Google Docs.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        handleDocsAuthExpired();
      } else {
        const msg = err instanceof Error ? err.message : 'Errore creazione Google Doc.';
        if (msg.toLowerCase().includes('insufficient') || msg.includes('403')) {
          setScopeNotice(
            `Permesso Google Docs non ancora concesso per ${userEmail || 'questo account'}. Riautentica solo questo account senza rimuovere gli altri account salvati.`
          );
          setReauthNotice({
            message: `Permesso Google Docs non ancora concesso per ${userEmail || 'questo account'}.`,
            promptConsent: true,
          });
        }
        onNotify(msg, 'error');
      }
    } finally {
      setCreating(false);
    }
  };

  const buildEditorUrl = (doc: GoogleDocSummary) => {
    const base = `https://docs.google.com/document/d/${encodeURIComponent(doc.id)}/edit`;
    const params =
      iframeMode === 'compact' ? '?embedded=true&rm=minimal' : '?embedded=true';
    return appendAuthUserParam(`${base}${params}`, userEmail);
  };

  const directGoogleUrl = selectedDoc
    ? appendAuthUserParam(
        `https://docs.google.com/document/d/${encodeURIComponent(selectedDoc.id)}/edit`,
        userEmail
      )
    : appendAuthUserParam('https://docs.google.com', userEmail);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Top Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Google Docs — Editor ufficiale
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedDoc
                ? `Aperto: ${docMetaTitle || selectedDoc.name}`
                : 'Crea, apri e modifica i tuoi documenti Google direttamente in Zeno'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateBox((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuovo doc Google
          </button>

          {selectedDoc && (
            <>
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setIframeMode('native')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    iframeMode === 'native'
                      ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                  }`}
                >
                  Editor Zeno
                </button>
                <button
                  type="button"
                  onClick={() => setIframeMode('full')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    iframeMode === 'full'
                      ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                  }`}
                >
                  Editor completo
                </button>
                <button
                  type="button"
                  onClick={() => setIframeMode('compact')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    iframeMode === 'compact'
                      ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-300'
                  }`}
                >
                  Compatto
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIframeTick((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title="Ricarica l’editor Google Docs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Ricarica editor
              </button>

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                title="Gestisci persone e link di condivisione del documento"
              >
                <Share2 className="h-3.5 w-3.5" />
                Condividi
              </button>

              <a
                href={directGoogleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title={
                  userEmail
                    ? `Apri in una nuova scheda con l’account ${userEmail}`
                    : 'Apri lo stesso documento in una scheda dedicata di Google Docs'
                }
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Apri su Google
              </a>
            </>
          )}
        </div>
      </div>

      {(reauthNotice || scopeNotice) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <span>{reauthNotice?.message || scopeNotice}</span>
          <button
            type="button"
            disabled={reauthing}
            onClick={() => void handleTargetedReauth(reauthNotice?.promptConsent ?? true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${reauthing ? 'animate-spin' : ''}`} />
            {reauthing
              ? 'Riautenticazione…'
              : `Riautentica ${userEmail || 'account'}`}
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Google Docs List */}
        <aside className="zeno-scroll flex w-72 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-slate-900/80">
          {showCreateBox && (
            <form
              onSubmit={(e) => void handleCreateDoc(e)}
              className="mb-3 rounded-xl border border-sky-200 bg-white p-3 shadow-xs dark:border-sky-900/60 dark:bg-slate-950"
            >
              <p className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                Crea nuovo Google Doc
              </p>
              <input
                type="text"
                autoFocus
                value={newDocTitle}
                onChange={(e) => setNewDocTitle(e.target.value)}
                placeholder="Nome documento (es. Verbale riunione)"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <div className="mt-2.5 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowCreateBox(false)}
                  className="rounded px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {creating && <Loader2 className="h-3 w-3 animate-spin" />}
                  Crea e apri
                </button>
              </div>
            </form>
          )}

          <div className="relative mb-2.5">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Cerca documenti Google..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              I tuoi documenti ({docs.length})
            </span>
            <button
              type="button"
              onClick={() => void loadDocs()}
              className="text-[11px] font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
            >
              Aggiorna
            </button>
          </div>

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-12 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800"
                />
              ))}
            </div>
          ) : docs.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
              <FolderOpen className="h-8 w-8 text-slate-300 dark:text-slate-700" />
              <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nessun documento trovato
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Clicca su “Nuovo doc Google” per creare subito un documento di testo.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {docs.map((file) => {
                const active = selectedDoc?.id === file.id;
                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedDoc(file)}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'bg-sky-50 font-semibold text-[#0F6CBD] ring-1 ring-sky-200 dark:bg-sky-950/50 dark:text-[#479EF5] dark:ring-sky-900'
                        : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <FileText
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        active
                          ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                          : 'text-[#0F6CBD]/70 dark:text-[#479EF5]/70'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{file.name}</p>
                      <p className="mt-0.5 truncate text-[10px] opacity-75">
                        {file.modifiedTime
                          ? `Mod. ${new Date(file.modifiedTime).toLocaleDateString('it-IT', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : 'Documento Google'}
                      </p>
                    </div>
                  </button>
                );
              })}

              {nextPageToken && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadDocs(nextPageToken)}
                  className="mt-2 w-full rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {loadingMore ? 'Caricamento...' : 'Carica altri documenti'}
                </button>
              )}
            </div>
          )}
        </aside>

        {/* Right: Official Embedded Google Docs Editor */}
        <section className="relative flex min-w-0 flex-1 flex-col bg-white dark:bg-slate-950">
          {!selectedDoc ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-200 bg-sky-50 text-[#0F6CBD] dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-[#479EF5]">
                <FileText className="h-7 w-7" />
              </div>
              <p className="mt-4 font-display text-base font-bold text-slate-800 dark:text-white">
                Seleziona o crea un documento Google
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Puoi scrivere, formattare, commentare e collaborare in tempo reale con l’editor ufficiale Google Docs direttamente qui dentro.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateBox(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Crea il primo documento
              </button>
            </div>
          ) : iframeMode === 'native' ? (
            <NativeDocEditor
              token={token}
              documentId={selectedDoc.id}
              documentTitle={docMetaTitle || selectedDoc.name}
              externalUrl={directGoogleUrl}
              refreshNonce={iframeTick}
              isEdgeNotice={isEdge}
              onSwitchToGoogleIframe={() => setIframeMode('full')}
              onTitleResolved={(t) => setDocMetaTitle(t)}
              onAuthExpired={handleDocsAuthExpired}
              onNotify={onNotify}
            />
          ) : (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <span>
                  Editor Google Docs{userEmail ? ` (${userEmail})` : ''} —{' '}
                  {avoidIframeEmbed
                    ? 'embed disattivato di default in questo browser/contesto per blocchi cookie/sessione.'
                    : 'il salvataggio è automatico su Google Drive.'}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <span>In caso di blocco cookie/sessione o errore 400:</span>
                  <button
                    type="button"
                    onClick={() => setIframeMode('native')}
                    className="font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    Editor Zeno
                  </button>
                  <span>oppure</span>
                  <a
                    href={directGoogleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    Apri su Google
                  </a>
                  {onReauthAccount && (
                    <>
                      <span>·</span>
                      <button
                        type="button"
                        disabled={reauthing}
                        onClick={() => void handleTargetedReauth(true)}
                        className="font-semibold text-[#0F6CBD] hover:underline disabled:opacity-60 dark:text-[#479EF5]"
                      >
                        Riautentica
                      </button>
                    </>
                  )}
                </span>
              </div>
              <iframe
                key={`${selectedDoc.id}:${userEmail}:${iframeMode}:${iframeTick}`}
                src={buildEditorUrl(selectedDoc)}
                title={selectedDoc.name}
                className="h-full w-full flex-1 border-0 bg-white"
                allow="clipboard-read; clipboard-write"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </>
          )}
        </section>
      </div>

      {selectedDoc && (
        <DriveShareModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          fileId={selectedDoc.id}
          fileName={selectedDoc.name}
          directUrl={directGoogleUrl}
          token={token}
          contacts={contacts}
          accentVariant="blue"
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
