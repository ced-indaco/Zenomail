import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  createDrivePermission,
  createGoogleSpreadsheet,
  deleteDrivePermission,
  DriveEditScopeError,
  DrivePermission,
  getGoogleSpreadsheetMetadata,
  GoogleSpreadsheetSummary,
  listDrivePermissions,
  listGoogleSpreadsheets,
  updateDrivePermissionRole,
  WorkspaceContact,
} from '../lib/workspaceApis';

interface SheetsViewProps {
  token: string;
  contacts?: WorkspaceContact[];
  searchQuery: string;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  refreshTrigger: number;
}

export const SheetsView: React.FC<SheetsViewProps> = ({
  token,
  contacts = [],
  searchQuery,
  onAuthExpired,
  onNotify,
  refreshTrigger,
}) => {
  const [spreadsheets, setSpreadsheets] = useState<GoogleSpreadsheetSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [localSearch, setLocalSearch] = useState('');
  const [selectedSheet, setSelectedSheet] = useState<GoogleSpreadsheetSummary | null>(null);
  const [sheetTabNames, setSheetTabNames] = useState<string[]>([]);
  const [iframeMode, setIframeMode] = useState<'full' | 'compact'>('full');
  const [iframeTick, setIframeTick] = useState(0);

  const [showCreateBox, setShowCreateBox] = useState(false);
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [scopeNotice, setScopeNotice] = useState<string | null>(null);

  // Sharing modal state
  const [shareOpen, setShareOpen] = useState(false);
  const [permissions, setPermissions] = useState<DrivePermission[]>([]);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareEmail, setShareEmail] = useState('');
  const [shareRole, setShareRole] = useState<'writer' | 'commenter' | 'reader'>('writer');
  const [shareNotify, setShareNotify] = useState(true);
  const [savingShare, setSavingShare] = useState(false);
  const [updatingPermId, setUpdatingPermId] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  const combinedQuery = (localSearch || searchQuery).trim();

  const loadSheets = useCallback(
    async (pageTok?: string) => {
      if (pageTok) setLoadingMore(true);
      else setLoading(true);

      try {
        const res = await listGoogleSpreadsheets(token, combinedQuery, pageTok);
        if (pageTok) {
          setSpreadsheets((prev) => [...prev, ...res.files]);
        } else {
          setSpreadsheets(res.files);
          if (!selectedSheet && res.files.length > 0) {
            setSelectedSheet(res.files[0]);
          }
        }
        setNextPageToken(res.nextPageToken);
        setScopeNotice(null);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          const msg = err instanceof Error ? err.message : 'Impossibile caricare i fogli Google.';
          onNotify(msg, 'error');
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [token, combinedQuery, onAuthExpired, onNotify, selectedSheet]
  );

  useEffect(() => {
    void loadSheets();
  }, [token, combinedQuery, refreshTrigger]);

  useEffect(() => {
    if (!selectedSheet) {
      setSheetTabNames([]);
      return;
    }
    let active = true;
    void getGoogleSpreadsheetMetadata(token, selectedSheet.id)
      .then((meta) => {
        if (active) setSheetTabNames(meta.sheetTitles);
      })
      .catch(() => {
        if (active) setSheetTabNames([]);
      });
    return () => {
      active = false;
    };
  }, [token, selectedSheet?.id]);

  const handleCreateSpreadsheet = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (creating) return;
    setCreating(true);
    setScopeNotice(null);
    try {
      const title =
        newSheetTitle.trim() || `Nuovo foglio ${new Date().toLocaleDateString('it-IT')}`;
      const created = await createGoogleSpreadsheet(token, title);
      setSpreadsheets((prev) => [created, ...prev]);
      setSelectedSheet(created);
      setNewSheetTitle('');
      setShowCreateBox(false);
      onNotify(`Foglio "${created.name}" creato su Google Sheets.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const msg = err instanceof Error ? err.message : 'Errore creazione foglio Google.';
        if (msg.toLowerCase().includes('insufficient') || msg.includes('403')) {
          setScopeNotice(
            'Permesso Google Sheets non ancora concesso: esci e riaccedi con Google per creare e modificare fogli di lavoro.'
          );
        }
        onNotify(msg, 'error');
      }
    } finally {
      setCreating(false);
    }
  };

  const buildEditorUrl = (sheet: GoogleSpreadsheetSummary) => {
    const base = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheet.id)}/edit`;
    const params =
      iframeMode === 'compact'
        ? '?embedded=true&rm=minimal'
        : '?embedded=true';
    return `${base}${params}`;
  };

  const directGoogleUrl = selectedSheet
    ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(selectedSheet.id)}/edit`
    : 'https://sheets.google.com';

  const loadSharePermissions = useCallback(
    async (sheetId: string) => {
      setLoadingPermissions(true);
      setShareError(null);
      try {
        const list = await listDrivePermissions(token, sheetId);
        setPermissions(list);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (err instanceof DriveEditScopeError) {
          setShareError(err.message);
          setPermissions([]);
        } else {
          setShareError(
            err instanceof Error ? err.message : 'Impossibile caricare le condivisioni.'
          );
        }
      } finally {
        setLoadingPermissions(false);
      }
    },
    [token, onAuthExpired]
  );

  const handleOpenShare = () => {
    if (!selectedSheet) return;
    setShareOpen(true);
    setShareEmail('');
    setShareError(null);
    void loadSharePermissions(selectedSheet.id);
  };

  const handleAddCollaborator = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedSheet || savingShare) return;
    const cleanEmail = shareEmail.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      onNotify('Inserisci un indirizzo email valido per condividere il foglio.', 'error');
      return;
    }
    setSavingShare(true);
    setShareError(null);
    try {
      const created = await createDrivePermission(token, selectedSheet.id, {
        type: 'user',
        role: shareRole,
        emailAddress: cleanEmail,
        sendNotificationEmail: shareNotify,
      });
      setPermissions((prev) => [...prev, created]);
      setShareEmail('');
      onNotify(`Foglio condiviso con ${cleanEmail}.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const msg = err instanceof Error ? err.message : 'Condivisione non riuscita.';
        setShareError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      setSavingShare(false);
    }
  };

  const handleChangePermRole = async (
    permId: string,
    role: 'writer' | 'commenter' | 'reader'
  ) => {
    if (!selectedSheet || updatingPermId) return;
    setUpdatingPermId(permId);
    try {
      const updated = await updateDrivePermissionRole(token, selectedSheet.id, permId, role);
      setPermissions((prev) => prev.map((p) => (p.id === permId ? updated : p)));
      onNotify('Ruolo di accesso aggiornato.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Errore aggiornamento ruolo.', 'error');
    } finally {
      setUpdatingPermId(null);
    }
  };

  const handleRemovePermission = async (permId: string) => {
    if (!selectedSheet || updatingPermId) return;
    setUpdatingPermId(permId);
    try {
      await deleteDrivePermission(token, selectedSheet.id, permId);
      setPermissions((prev) => prev.filter((p) => p.id !== permId));
      onNotify('Accesso rimosso.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile rimuovere l’accesso.', 'error');
    } finally {
      setUpdatingPermId(null);
    }
  };

  const anyonePerm = useMemo(
    () => permissions.find((p) => p.type === 'anyone') || null,
    [permissions]
  );

  const handleToggleAnyoneAccess = async (nextMode: 'off' | 'reader' | 'commenter' | 'writer') => {
    if (!selectedSheet || updatingPermId) return;
    setUpdatingPermId('anyone');
    setShareError(null);
    try {
      if (nextMode === 'off') {
        if (anyonePerm) {
          await deleteDrivePermission(token, selectedSheet.id, anyonePerm.id);
          setPermissions((prev) => prev.filter((p) => p.id !== anyonePerm.id));
          onNotify('Accesso pubblico tramite link disattivato.', 'success');
        }
      } else if (anyonePerm) {
        const updated = await updateDrivePermissionRole(
          token,
          selectedSheet.id,
          anyonePerm.id,
          nextMode
        );
        setPermissions((prev) => prev.map((p) => (p.id === anyonePerm.id ? updated : p)));
        onNotify('Permesso del link aggiornato.', 'success');
      } else {
        const created = await createDrivePermission(token, selectedSheet.id, {
          type: 'anyone',
          role: nextMode,
        });
        setPermissions((prev) => [...prev, created]);
        onNotify('Accesso tramite link attivato.', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else {
        const msg =
          err instanceof Error ? err.message : 'Impossibile aggiornare l’accesso tramite link.';
        setShareError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      setUpdatingPermId(null);
    }
  };

  const suggestedShareContacts = useMemo(() => {
    const q = shareEmail.trim().toLowerCase();
    const existingEmails = new Set(
      permissions.map((p) => (p.emailAddress || '').toLowerCase()).filter(Boolean)
    );
    return contacts
      .filter((c) => {
        const em = (c.email || '').trim().toLowerCase();
        if (!em || existingEmails.has(em)) return false;
        if (!q) return true;
        return em.includes(q) || c.name.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [contacts, permissions, shareEmail]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Top Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Google Sheets — Editor ufficiale
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedSheet
                ? `Aperto: ${selectedSheet.name}${
                    sheetTabNames.length > 0 ? ` (${sheetTabNames.join(', ')})` : ''
                  }`
                : 'Crea, apri e modifica i tuoi fogli di lavoro Google direttamente in Zeno'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateBox((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuovo foglio Google
          </button>

          {selectedSheet && (
            <>
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setIframeMode('full')}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    iframeMode === 'full'
                      ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-400'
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
                      ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-400'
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
                title="Ricarica l’editor Google Sheets"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Ricarica editor
              </button>

              <button
                type="button"
                onClick={handleOpenShare}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                title="Gestisci persone e link di condivisione del foglio"
              >
                <Share2 className="h-3.5 w-3.5" />
                Condividi
              </button>

              <a
                href={directGoogleUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title="Apri lo stesso foglio in una scheda dedicata di Google Sheets"
              >
                <ExternalLink className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Apri su Google
              </a>
            </>
          )}
        </div>
      </div>

      {scopeNotice && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          {scopeNotice}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Google Spreadsheets List */}
        <aside className="zeno-scroll flex w-72 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-slate-900/80">
          {showCreateBox && (
            <form
              onSubmit={(e) => void handleCreateSpreadsheet(e)}
              className="mb-3 rounded-xl border border-emerald-200 bg-white p-3 shadow-xs dark:border-emerald-900/60 dark:bg-slate-950"
            >
              <p className="mb-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                Crea nuovo Google Sheet
              </p>
              <input
                type="text"
                autoFocus
                value={newSheetTitle}
                onChange={(e) => setNewSheetTitle(e.target.value)}
                placeholder="Nome foglio (es. Budget 2026)"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
              placeholder="Cerca fogli Google..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
              I tuoi fogli ({spreadsheets.length})
            </span>
            <button
              type="button"
              onClick={() => void loadSheets()}
              className="text-[11px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Aggiorna
            </button>
          </div>

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800" />
              ))}
            </div>
          ) : spreadsheets.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-3 py-10 text-center">
              <FolderOpen className="h-8 w-8 text-slate-300 dark:text-slate-700" />
              <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nessun foglio trovato
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Clicca su “Nuovo foglio Google” per creare subito un foglio di lavoro.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {spreadsheets.map((file) => {
                const active = selectedSheet?.id === file.id;
                return (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedSheet(file)}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'bg-emerald-50 font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900'
                        : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <FileSpreadsheet
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        active ? 'text-emerald-600 dark:text-emerald-400' : 'text-emerald-600/70'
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
                          : 'Foglio Google'}
                      </p>
                    </div>
                  </button>
                );
              })}

              {nextPageToken && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadSheets(nextPageToken)}
                  className="mt-2 w-full rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {loadingMore ? 'Caricamento...' : 'Carica altri fogli'}
                </button>
              )}
            </div>
          )}
        </aside>

        {/* Right: Official Embedded Google Sheets Editor */}
        <section className="relative flex min-w-0 flex-1 flex-col bg-white dark:bg-slate-950">
          {!selectedSheet ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-400">
                <FileSpreadsheet className="h-7 w-7" />
              </div>
              <p className="mt-4 font-display text-base font-bold text-slate-800 dark:text-white">
                Seleziona o crea un foglio Google
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Puoi modificare formule, formattazione condizionale, grafici e tabelle pivot con l’editor ufficiale Google Sheets direttamente qui dentro.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateBox(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Crea il primo foglio
              </button>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <span>
                  Editor ufficiale Google Sheets attivo — il salvataggio è automatico su Google Drive.
                </span>
                <span>
                  Se il browser blocca i cookie Google di terze parti nell’iframe, usa{' '}
                  <a
                    href={directGoogleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Apri su Google
                  </a>
                  .
                </span>
              </div>
              <iframe
                key={`${selectedSheet.id}:${iframeMode}:${iframeTick}`}
                src={buildEditorUrl(selectedSheet)}
                title={selectedSheet.name}
                className="h-full w-full flex-1 border-0 bg-white"
                allow="clipboard-read; clipboard-write"
              />
            </>
          )}
        </section>
      </div>

      {/* Share Management Modal */}
      {shareOpen && selectedSheet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShareOpen(false);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="min-w-0">
                <h2 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                  Condividi “{selectedSheet.name}”
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gestisci collaboratori, ruoli e accesso tramite link di Google Drive
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll flex-1 space-y-5 overflow-y-auto p-5">
              {/* Add Collaborator Form */}
              <form onSubmit={(e) => void handleAddCollaborator(e)} className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Aggiungi persone o gruppi
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="email"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="collega@azienda.it"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <select
                    value={shareRole}
                    onChange={(e) =>
                      setShareRole(e.target.value as 'writer' | 'commenter' | 'reader')
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="writer">Editor</option>
                    <option value="commenter">Commentatore</option>
                    <option value="reader">Visualizzatore</option>
                  </select>
                  <button
                    type="submit"
                    disabled={savingShare || !shareEmail.trim()}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {savingShare ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    Condividi
                  </button>
                </div>

                {shareEmail.trim().length > 0 && suggestedShareContacts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedShareContacts.map((c) => (
                      <button
                        key={c.resourceName + c.email}
                        type="button"
                        onClick={() => setShareEmail(c.email)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {c.name !== c.email ? `${c.name} (${c.email})` : c.email}
                      </button>
                    ))}
                  </div>
                )}

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={shareNotify}
                    onChange={(e) => setShareNotify(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-600"
                  />
                  Invia email di notifica ai nuovi collaboratori
                </label>
              </form>

              {shareError && (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  <p>{shareError}</p>
                  <a
                    href={`${directGoogleUrl}&usp=sharing`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Gestisci condivisione direttamente su Google Drive
                  </a>
                </div>
              )}

              {/* People with access */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <Users className="h-3.5 w-3.5" />
                    Persone con accesso ({permissions.filter((p) => p.type !== 'anyone').length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadSharePermissions(selectedSheet.id)}
                    className="text-[11px] font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Aggiorna
                  </button>
                </div>

                {loadingPermissions ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                    Caricamento autorizzazioni...
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {permissions
                      .filter((p) => p.type !== 'anyone')
                      .map((perm) => {
                        const isOwner = perm.role === 'owner' || perm.role === 'organizer';
                        const label =
                          perm.displayName || perm.emailAddress || perm.type || 'Utente';
                        return (
                          <div
                            key={perm.id}
                            className="flex items-center justify-between gap-3 px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {label}
                              </p>
                              {perm.emailAddress && perm.emailAddress !== label && (
                                <p className="truncate text-[11px] text-slate-500">
                                  {perm.emailAddress}
                                </p>
                              )}
                            </div>
                            {isOwner ? (
                              <span className="shrink-0 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                Proprietario
                              </span>
                            ) : (
                              <div className="flex shrink-0 items-center gap-1.5">
                                <select
                                  disabled={updatingPermId === perm.id}
                                  value={
                                    perm.role === 'writer' ||
                                    perm.role === 'commenter' ||
                                    perm.role === 'reader'
                                      ? perm.role
                                      : 'reader'
                                  }
                                  onChange={(e) =>
                                    void handleChangePermRole(
                                      perm.id,
                                      e.target.value as 'writer' | 'commenter' | 'reader'
                                    )
                                  }
                                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                  <option value="writer">Editor</option>
                                  <option value="commenter">Commentatore</option>
                                  <option value="reader">Visualizzatore</option>
                                </select>
                                <button
                                  type="button"
                                  disabled={updatingPermId === perm.id}
                                  onClick={() => void handleRemovePermission(perm.id)}
                                  title="Rimuovi accesso"
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    {permissions.filter((p) => p.type !== 'anyone').length === 0 && (
                      <p className="px-3 py-3 text-xs text-slate-500">
                        Solo il proprietario ha accesso o permessi non elencabili con lo scope attuale.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Link Access Section */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {anyonePerm ? (
                      <Globe className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <Lock className="h-4 w-4 text-slate-500" />
                    )}
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Accesso tramite link
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {anyonePerm
                          ? 'Chiunque abbia il link può accedere al foglio'
                          : 'Con accesso limitato solo alle persone aggiunte sopra'}
                      </p>
                    </div>
                  </div>
                  <select
                    disabled={updatingPermId === 'anyone'}
                    value={
                      anyonePerm
                        ? anyonePerm.role === 'writer' ||
                          anyonePerm.role === 'commenter' ||
                          anyonePerm.role === 'reader'
                          ? anyonePerm.role
                          : 'reader'
                        : 'off'
                    }
                    onChange={(e) =>
                      void handleToggleAnyoneAccess(
                        e.target.value as 'off' | 'reader' | 'commenter' | 'writer'
                      )
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="off">Con limitazioni</option>
                    <option value="reader">Chiunque abbia il link (Visualizzatore)</option>
                    <option value="commenter">Chiunque abbia il link (Commentatore)</option>
                    <option value="writer">Chiunque abbia il link (Editor)</option>
                  </select>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(directGoogleUrl);
                        setLinkCopied(true);
                        window.setTimeout(() => setLinkCopied(false), 1800);
                        onNotify('Link del foglio copiato negli appunti.', 'success');
                      } catch {
                        onNotify('Copia non riuscita.', 'error');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                  >
                    {linkCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Link copiato
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copia link
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareOpen(false)}
                    className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                  >
                    Fine
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
