import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Folder,
  FolderPlus,
  Inbox,
  Loader2,
  MailCheck,
  Plus,
  X,
} from 'lucide-react';
import { GmailLabel, listLabels, WorkspaceAuthError, ZENO_TAG_LABEL_PREFIX } from '../lib/gmailApi';
import { PstEmailItem } from '../lib/pstReader';
import {
  addEmailsToPstFolder,
  createFolderInPstArchive,
  createZenoPstArchive,
  HydratedPstArchive,
  listSavedPstArchives,
  loadHydratedPstArchive,
  SavedPstMeta,
} from '../lib/pstStorage';
import {
  extractGmailItemsToStoredPstEmails,
  FlatPstFolderEntry,
  flattenPstFolderTree,
  formatPstSize,
  importPstEmailsToGmailBatch,
} from '../lib/pstTransfer';

export interface PstTransferModalProps {
  mode: 'gmail_to_pst' | 'pst_to_gmail';
  token: string;
  // For gmail_to_pst
  gmailItemIds?: string[];
  isConversationView?: boolean;
  preselectedArchiveId?: string;
  preselectedFolderId?: string;
  onGmailMoved?: (movedIds: string[], removeFromMail: boolean) => Promise<void> | void;
  // For pst_to_gmail
  sourceArchiveId?: string;
  sourceArchiveName?: string;
  pstEmails?: PstEmailItem[];
  defaultAction?: 'copy' | 'transfer';
  onPstTransferred?: (transferredIds: string[], removedFromPst: boolean, targetLabelIds: string[]) => void;
  onClose: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const PstTransferModal: React.FC<PstTransferModalProps> = ({
  mode,
  token,
  gmailItemIds = [],
  isConversationView = true,
  preselectedArchiveId,
  preselectedFolderId,
  onGmailMoved,
  sourceArchiveId,
  sourceArchiveName,
  pstEmails = [],
  defaultAction = 'copy',
  onPstTransferred,
  onClose,
  onAuthExpired,
  onNotify,
}) => {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
    succeeded?: number;
    failed?: number;
    currentSubject: string;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // gmail_to_pst state
  const [archives, setArchives] = useState<SavedPstMeta[]>([]);
  const [loadingArchives, setLoadingArchives] = useState(false);
  const [targetArchiveId, setTargetArchiveId] = useState(preselectedArchiveId || '');
  const [hydratedTarget, setHydratedTarget] = useState<HydratedPstArchive | null>(null);
  const [loadingTargetFolders, setLoadingTargetFolders] = useState(false);
  const [targetFolderId, setTargetFolderId] = useState(preselectedFolderId || '');
  const [removeFromGmail, setRemoveFromGmail] = useState(true);
  const [showNewPstInput, setShowNewPstInput] = useState(false);
  const [newPstName, setNewPstName] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // pst_to_gmail state
  const [pstAction, setPstAction] = useState<'copy' | 'transfer'>(defaultAction);
  const [gmailTargetMode, setGmailTargetMode] = useState<
    'inbox' | 'archive' | 'existing_label' | 'new_label'
  >('inbox');
  const [gmailLabels, setGmailLabels] = useState<GmailLabel[]>([]);
  const [loadingLabels, setLoadingLabels] = useState(false);
  const [selectedLabelId, setSelectedLabelId] = useState('');
  const [newLabelName, setNewLabelName] = useState('');
  const [alsoKeepInInbox, setAlsoKeepInInbox] = useState(false);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [preserveUnread, setPreserveUnread] = useState(false);

  const loadArchiveList = useCallback(async () => {
    setLoadingArchives(true);
    try {
      const list = await listSavedPstArchives();
      setArchives(list);
      setTargetArchiveId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        if (preselectedArchiveId && list.some((a) => a.id === preselectedArchiveId)) {
          return preselectedArchiveId;
        }
        const firstZeno = list.find((a) => a.kind === 'zeno');
        return firstZeno?.id || list[0]?.id || '';
      });
    } finally {
      setLoadingArchives(false);
    }
  }, [preselectedArchiveId]);

  useEffect(() => {
    if (mode !== 'gmail_to_pst') return;
    void loadArchiveList();
  }, [mode, loadArchiveList]);

  const loadTargetArchiveFolders = useCallback(
    async (archiveId: string) => {
      if (!archiveId) {
        setHydratedTarget(null);
        setTargetFolderId('');
        return;
      }
      setLoadingTargetFolders(true);
      try {
        const hydrated = await loadHydratedPstArchive(archiveId);
        setHydratedTarget(hydrated);
        if (hydrated) {
          const flat = flattenPstFolderTree(hydrated.rootFolder);
          setTargetFolderId((prev) => {
            if (prev && flat.some((f) => f.node.id === prev)) return prev;
            if (preselectedFolderId && flat.some((f) => f.node.id === preselectedFolderId)) {
              return preselectedFolderId;
            }
            return flat[0]?.node.id || hydrated.rootFolder.id;
          });
        }
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile aprire le cartelle del .PST.',
          'error'
        );
      } finally {
        setLoadingTargetFolders(false);
      }
    },
    [onNotify, preselectedFolderId]
  );

  useEffect(() => {
    if (mode !== 'gmail_to_pst') return;
    void loadTargetArchiveFolders(targetArchiveId);
  }, [mode, targetArchiveId, loadTargetArchiveFolders]);

  useEffect(() => {
    if (mode !== 'pst_to_gmail') return;
    let active = true;
    setLoadingLabels(true);
    listLabels(token, false)
      .then((list) => {
        if (!active) return;
        const userOnly = list
          .filter((l) => l.type === 'user')
          .sort((a, b) => a.name.localeCompare(b.name));
        setGmailLabels(userOnly);
        if (userOnly.length > 0) {
          setSelectedLabelId((prev) => prev || userOnly[0].id);
        }
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof WorkspaceAuthError) {
          onClose();
          onAuthExpired();
        }
      })
      .finally(() => {
        if (active) setLoadingLabels(false);
      });
    return () => {
      active = false;
    };
  }, [mode, token, onClose, onAuthExpired]);

  const folderEntries = useMemo<FlatPstFolderEntry[]>(() => {
    if (!hydratedTarget) return [];
    return flattenPstFolderTree(hydratedTarget.rootFolder);
  }, [hydratedTarget]);

  const handleCreateNewPst = async () => {
    const clean = newPstName.trim();
    if (!clean) return;
    try {
      const meta = await createZenoPstArchive(clean);
      setNewPstName('');
      setShowNewPstInput(false);
      await loadArchiveList();
      setTargetArchiveId(meta.id);
      onNotify(`Archivio "${meta.filename}" creato in locale.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossibile creare archivio .PST.', 'error');
    }
  };

  const handleCreateNewFolderInPst = async () => {
    const clean = newFolderName.trim();
    if (!clean || !hydratedTarget) return;
    try {
      const created = await createFolderInPstArchive(
        hydratedTarget.id,
        hydratedTarget.rootFolder.id,
        clean
      );
      setNewFolderName('');
      setShowNewFolderInput(false);
      await loadTargetArchiveFolders(hydratedTarget.id);
      setTargetFolderId(created.id);
      onNotify(`Cartella "${created.name}" creata in ${hydratedTarget.filename}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossibile creare la cartella.', 'error');
    }
  };

  const handleConfirmGmailToPst = async () => {
    if (busy || !hydratedTarget || !targetFolderId || gmailItemIds.length === 0) return;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({ done: 0, total: gmailItemIds.length, currentSubject: '' });

    try {
      const extracted = await extractGmailItemsToStoredPstEmails(
        token,
        gmailItemIds,
        isConversationView,
        {
          signal: controller.signal,
          onProgress: (done, total, subject) => {
            setProgress({ done, total, currentSubject: subject });
          },
        }
      );

      if (controller.signal.aborted) {
        onNotify('Operazione annullata.', 'error');
        return;
      }

      await addEmailsToPstFolder(hydratedTarget.id, targetFolderId, extracted);
      const targetFolderName =
        folderEntries.find((f) => f.node.id === targetFolderId)?.node.name || 'Cartella PST';

      if (onGmailMoved) {
        await onGmailMoved(gmailItemIds, removeFromGmail);
      }

      onNotify(
        removeFromGmail
          ? `${gmailItemIds.length} email spostate in "${hydratedTarget.filename} / ${targetFolderName}".`
          : `${gmailItemIds.length} email copiate in "${hydratedTarget.filename} / ${targetFolderName}".`,
        'success'
      );
      onClose();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onClose();
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Errore durante il salvataggio nel .PST.',
          'error'
        );
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const handleConfirmPstToGmail = async () => {
    if (busy || !sourceArchiveId || pstEmails.length === 0) return;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await importPstEmailsToGmailBatch(token, {
        archiveId: sourceArchiveId,
        emails: pstEmails,
        targetMode: gmailTargetMode,
        existingLabelId: selectedLabelId,
        newLabelName,
        alsoKeepInInbox,
        includeAttachments,
        preserveUnreadStatus: preserveUnread,
        removeFromPstAfterSuccess: pstAction === 'transfer',
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      onPstTransferred?.(
        res.transferredEmailIds,
        pstAction === 'transfer',
        res.targetLabelIds
      );

      if (res.aborted) {
        onNotify(
          `Operazione interrotta: ${res.succeeded} email ${
            pstAction === 'transfer' ? 'trasferite' : 'copiate'
          } in "${res.targetLabelDisplay}".`,
          'success'
        );
      } else {
        onNotify(
          `${res.succeeded} email ${
            pstAction === 'transfer' ? 'trasferite dal .PST' : 'copiate dal .PST'
          } in "${res.targetLabelDisplay}"${
            res.failed > 0 ? ` · ${res.failed} non riuscite` : ''
          }.`,
          res.succeeded > 0 ? 'success' : 'error'
        );
      }
      if (!res.aborted || res.succeeded > 0) {
        onClose();
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onClose();
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Operazione verso la posta Zeno non riuscita.',
          'error'
        );
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const formatGmailLabelDisplay = (name: string) =>
    name.startsWith(ZENO_TAG_LABEL_PREFIX)
      ? `Tag: ${name.slice(ZENO_TAG_LABEL_PREFIX.length)}`
      : name;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {mode === 'gmail_to_pst' ? (
              <Archive className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <MailCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            )}
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {mode === 'gmail_to_pst'
                ? 'Archivia email in .PST'
                : 'Copia o trasferisci in Zeno'}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {mode === 'gmail_to_pst' ? (
            <>
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Elementi selezionati
                </span>
                <span className="font-mono font-semibold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                  {gmailItemIds.length}
                </span>
              </div>

              {/* Action Mode */}
              <div>
                <p className="mb-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  Modalità operazione
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRemoveFromGmail(true)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      removeFromGmail
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">Sposta nel .PST</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Salva nel .PST e sposta la copia Gmail nel Cestino
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRemoveFromGmail(false)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      !removeFromGmail
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">Copia nel .PST</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Salva nel .PST mantenendo l’email in Zeno
                    </p>
                  </button>
                </div>
              </div>

              {/* Target Archive Selector */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    1. Archivio .PST di destinazione
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowNewPstInput((v) => !v)}
                    className="inline-flex items-center gap-1 font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nuovo .PST
                  </button>
                </div>

                {showNewPstInput && (
                  <div className="mb-2 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newPstName}
                      onChange={(e) => setNewPstName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCreateNewPst();
                        }
                      }}
                      placeholder="Es. Archivio Clienti 2025..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={!newPstName.trim()}
                      onClick={() => void handleCreateNewPst()}
                      className="shrink-0 rounded-lg bg-[#0F6CBD] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                    >
                      Crea
                    </button>
                  </div>
                )}

                {loadingArchives ? (
                  <p className="py-2 text-slate-500">Caricamento archivi...</p>
                ) : archives.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-slate-500 dark:border-slate-700">
                    <p>Nessun archivio .PST presente su questo computer.</p>
                    <button
                      type="button"
                      onClick={() => setShowNewPstInput(true)}
                      className="mt-2 inline-flex items-center gap-1 font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Crea il tuo primo .PST adesso
                    </button>
                  </div>
                ) : (
                  <select
                    disabled={busy}
                    value={targetArchiveId}
                    onChange={(e) => {
                      setTargetArchiveId(e.target.value);
                      setTargetFolderId('');
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {archives.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.filename} ({a.kind === 'zeno' ? 'Zeno' : 'Importato'} ·{' '}
                        {formatPstSize(a.sizeBytes)})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Target Folder Selector */}
              {targetArchiveId && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      2. Cartella interna del .PST
                    </span>
                    <button
                      type="button"
                      disabled={busy || !hydratedTarget}
                      onClick={() => setShowNewFolderInput((v) => !v)}
                      className="inline-flex items-center gap-1 font-semibold text-[#0F6CBD] hover:underline disabled:opacity-40 dark:text-[#479EF5]"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Nuova cartella
                    </button>
                  </div>

                  {showNewFolderInput && (
                    <div className="mb-2 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleCreateNewFolderInPst();
                          }
                        }}
                        placeholder="Nome cartella nel .PST..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={!newFolderName.trim()}
                        onClick={() => void handleCreateNewFolderInPst()}
                        className="shrink-0 rounded-lg bg-[#0F6CBD] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                      >
                        Crea
                      </button>
                    </div>
                  )}

                  {loadingTargetFolders ? (
                    <div className="flex items-center gap-2 py-3 text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Lettura cartelle...
                    </div>
                  ) : (
                    <div className="zeno-scroll max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                      {folderEntries.map(({ node, depth }) => {
                        const selected = targetFolderId === node.id;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            disabled={busy}
                            onClick={() => setTargetFolderId(node.id)}
                            style={{ paddingLeft: `${Math.min(depth, 4) * 14 + 10}px` }}
                            className={`flex w-full items-center justify-between py-2 pr-3 text-left transition-colors ${
                              selected
                                ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                                : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              <span className="truncate">{node.name}</span>
                            </span>
                            <span className="ml-2 flex items-center gap-2">
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {node.emailCount}
                              </span>
                              {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                <span className="truncate font-semibold text-slate-700 dark:text-slate-200">
                  Origine: {sourceArchiveName || 'Archivio .PST'}
                </span>
                <span className="ml-2 shrink-0 font-mono font-semibold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                  {pstEmails.length} email
                </span>
              </div>

              {/* Copy vs Transfer */}
              <div>
                <p className="mb-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  1. Operazione sul .PST
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPstAction('copy')}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      pstAction === 'copy'
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">Copia in Zeno</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Importa in Gmail mantenendo le email nel .PST
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPstAction('transfer')}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      pstAction === 'transfer'
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <p className="font-semibold">Trasferisci in Zeno</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Importa in Gmail e rimuove le email dal .PST
                    </p>
                  </button>
                </div>
              </div>

              {/* Destination inside Zeno / Gmail */}
              <div>
                <p className="mb-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  2. Destinazione in Zeno
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'inbox' as const, label: 'Posta in arrivo', icon: Inbox },
                    { id: 'archive' as const, label: 'Archivio Gmail', icon: Archive },
                    {
                      id: 'existing_label' as const,
                      label: `Cartella esistente (${gmailLabels.length})`,
                      icon: Folder,
                    },
                    { id: 'new_label' as const, label: 'Nuova cartella / etichetta', icon: FolderPlus },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const disabledOpt =
                      busy || (opt.id === 'existing_label' && gmailLabels.length === 0);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabledOpt}
                        onClick={() => setGmailTargetMode(opt.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors disabled:opacity-45 ${
                          gmailTargetMode === opt.id
                            ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                {gmailTargetMode === 'existing_label' && (
                  <select
                    disabled={busy || loadingLabels}
                    value={selectedLabelId}
                    onChange={(e) => setSelectedLabelId(e.target.value)}
                    className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {gmailLabels.map((lbl) => (
                      <option key={lbl.id} value={lbl.id}>
                        {formatGmailLabelDisplay(lbl.name)}
                      </option>
                    ))}
                  </select>
                )}

                {gmailTargetMode === 'new_label' && (
                  <input
                    type="text"
                    disabled={busy}
                    value={newLabelName}
                    onChange={(e) => setNewLabelName(e.target.value)}
                    placeholder="Es. Recuperate da PST"
                    className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                )}

                {(gmailTargetMode === 'existing_label' || gmailTargetMode === 'new_label') && (
                  <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={alsoKeepInInbox}
                      onChange={(e) => setAlsoKeepInInbox(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    Mostra anche in Posta in arrivo
                  </label>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={includeAttachments}
                    onChange={(e) => setIncludeAttachments(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  Includi allegati originali (fino a 8 MB per singolo file)
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={preserveUnread}
                    onChange={(e) => setPreserveUnread(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  Mantieni stato originale “Da leggere”
                </label>
              </div>
            </>
          )}

          {progress && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900/60 dark:bg-sky-950/30">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                <span className="flex items-center gap-1.5">
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />}
                  Avanzamento: {progress.done} / {progress.total}
                </span>
                {progress.succeeded !== undefined && (
                  <span className="font-mono text-[11px] tabular-nums">
                    {progress.succeeded} ok · {progress.failed || 0} errori
                  </span>
                )}
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-[#0F6CBD] transition-all"
                  style={{
                    width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                  }}
                />
              </div>
              {progress.currentSubject && (
                <p className="mt-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {progress.currentSubject}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              Interrompi
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Annulla
              </button>
              {mode === 'gmail_to_pst' ? (
                <button
                  type="button"
                  disabled={!hydratedTarget || !targetFolderId || gmailItemIds.length === 0}
                  onClick={() => void handleConfirmGmailToPst()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {removeFromGmail ? 'Sposta nel .PST' : 'Copia nel .PST'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    pstEmails.length === 0 ||
                    (gmailTargetMode === 'existing_label' && !selectedLabelId) ||
                    (gmailTargetMode === 'new_label' && !newLabelName.trim())
                  }
                  onClick={() => void handleConfirmPstToGmail()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45"
                >
                  <MailCheck className="h-3.5 w-3.5" />
                  {pstAction === 'transfer' ? 'Trasferisci in Zeno' : 'Copia in Zeno'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
