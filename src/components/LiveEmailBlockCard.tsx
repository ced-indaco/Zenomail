import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  ListTodo,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Table2,
  Unlock,
  X,
} from 'lucide-react';
import {
  addChecklistItem,
  addProgressTableRow,
  castPollVote,
  PROGRESS_STATUS_OPTIONS,
  setChecklistApproval,
  subscribeLiveBlock,
  subscribePollVotes,
  syncChecklistBlockWithGoogleTasks,
  syncTableBlockWithGoogleSheets,
  toggleChecklistItem,
  toggleLiveBlockLock,
  updateProgressTableRow,
  type ApprovalState,
  type LiveTableRow,
  type ZenoLiveBlock,
  type ZenoLiveBlockVote,
} from '../lib/liveEmailService';
import { emailToPresenceId } from '../lib/presenceService';
import { auth } from '../lib/workspaceAuth';

interface LiveEmailBlockCardProps {
  blockId: string;
  googleToken?: string | null;
  userEmail: string;
  userName: string;
  compact?: boolean;
  onRemove?: (blockId: string) => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function statusChipClasses(status: string): string {
  const s = status.toLowerCase();
  if (s.includes('complet')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
  }
  if (s.includes('corso')) {
    return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
  }
  if (s.includes('revis')) {
    return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

function nextCycleStatus(current: string): string {
  const idx = PROGRESS_STATUS_OPTIONS.findIndex(
    (st) => st.toLowerCase() === current.trim().toLowerCase()
  );
  if (idx < 0) return PROGRESS_STATUS_OPTIONS[0];
  return PROGRESS_STATUS_OPTIONS[(idx + 1) % PROGRESS_STATUS_OPTIONS.length];
}

function formatShortTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const LiveEmailBlockCard: React.FC<LiveEmailBlockCardProps> = ({
  blockId,
  googleToken,
  userEmail,
  userName,
  compact = false,
  onRemove,
  onNotify,
}) => {
  const [block, setBlock] = useState<ZenoLiveBlock | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [votes, setVotes] = useState<ZenoLiveBlockVote[]>([]);
  const [myHash, setMyHash] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [newItemText, setNewItemText] = useState('');
  const [addingItem, setAddingItem] = useState(false);
  const [draftCells, setDraftCells] = useState<Record<string, string[]>>({});
  const autoPushedRef = useRef(false);

  const actorName = userName || userEmail.split('@')[0] || 'Collega';
  const isOwner = Boolean(block && auth.currentUser?.uid && block.ownerUid === auth.currentUser.uid);

  useEffect(() => {
    let active = true;
    void emailToPresenceId(userEmail).then((h) => {
      if (active) setMyHash(h);
    });
    return () => {
      active = false;
    };
  }, [userEmail]);

  useEffect(() => {
    setLoading(true);
    setAccessDenied(false);
    const unsub = subscribeLiveBlock(blockId, (data, denied) => {
      setBlock(data);
      setAccessDenied(denied);
      setLoading(false);
    });
    return unsub;
  }, [blockId]);

  useEffect(() => {
    if (!block || block.kind !== 'poll') {
      setVotes([]);
      return;
    }
    return subscribePollVotes(block.id, setVotes);
  }, [block?.id, block?.kind]);

  // If the owner opens a linked block that has pending colleague updates, gently push once.
  useEffect(() => {
    if (
      !block ||
      !isOwner ||
      !googleToken ||
      !block.pendingExternalPush ||
      autoPushedRef.current ||
      block.syncProvider === 'none'
    ) {
      return;
    }
    autoPushedRef.current = true;
    setSyncing(true);
    const promise =
      block.syncProvider === 'tasks'
        ? syncChecklistBlockWithGoogleTasks({ block, token: googleToken, actorName })
        : syncTableBlockWithGoogleSheets({ block, token: googleToken, actorName, direction: 'push' });
    void promise
      .then(() => setSyncNotice('Aggiornamenti dei colleghi sincronizzati con Google Workspace.'))
      .catch(() => {
        autoPushedRef.current = false;
      })
      .finally(() => setSyncing(false));
  }, [block, isOwner, googleToken, actorName]);

  const myVoteOptionIds = useMemo(() => {
    if (!myHash) return [];
    const mine = votes.find((v) => v.voterEmailHash === myHash);
    return mine ? mine.optionIds : [];
  }, [votes, myHash]);

  const pollStats = useMemo(() => {
    const votersByOption = new Map<string, string[]>();
    let totalBallots = 0;
    for (const v of votes) {
      if (v.optionIds.length > 0) totalBallots += 1;
      for (const optId of v.optionIds) {
        const list = votersByOption.get(optId) || [];
        list.push(v.voterName || v.voterEmail);
        votersByOption.set(optId, list);
      }
    }
    return { votersByOption, totalBallots };
  }, [votes]);

  if (loading) {
    return (
      <div className="my-2 rounded-xl border border-orange-200/80 dark:border-orange-900/50 bg-orange-50/40 dark:bg-slate-800/50 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600" />
        Caricamento blocco interattivo…
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="my-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
        <span>Non hai accesso a questo blocco interattivo.</span>
        {onRemove && (
          <button
            type="button"
            onClick={() => onRemove(blockId)}
            className="text-slate-400 hover:text-red-600 p-1"
            aria-label="Rimuovi blocco"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (!block) {
    if (!onRemove) return null;
    return (
      <div className="my-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2 flex items-center justify-between text-xs text-slate-500">
        <span>Blocco interattivo non trovato ({blockId}).</span>
        <button
          type="button"
          onClick={() => onRemove(blockId)}
          className="text-slate-400 hover:text-red-600 p-1"
          aria-label="Rimuovi blocco"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const locked = block.status === 'locked';

  const handleVote = async (optionId: string) => {
    if (locked || busyKey) return;
    setBusyKey(optionId);
    setSyncNotice(null);
    try {
      await castPollVote({
        block,
        optionId,
        currentMyOptionIds: myVoteOptionIds,
        voterName: actorName,
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore durante il voto.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleItem = async (itemId: string) => {
    if (locked || busyKey) return;
    setBusyKey(itemId);
    setSyncNotice(null);
    try {
      const res = await toggleChecklistItem({ block, itemId, actorName, googleToken });
      if (res.pendingExternalPush && block.syncProvider === 'tasks') {
        setSyncNotice('Salvato dal vivo · Google Tasks si allineerà quando il mittente apre la mail.');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore aggiornamento voce.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSetApproval = async (itemId: string, approval: ApprovalState) => {
    if (locked || busyKey) return;
    setBusyKey(`${itemId}_${approval}`);
    setSyncNotice(null);
    try {
      const res = await setChecklistApproval({ block, itemId, approval, actorName, googleToken });
      if (res.pendingExternalPush && block.syncProvider === 'tasks') {
        setSyncNotice('Decisione salvata dal vivo · Google Tasks si allineerà dal profilo del mittente.');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore approvazione voce.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddChecklistItem = async () => {
    const clean = newItemText.trim();
    if (!clean || locked || busyKey) return;
    setBusyKey('add_item');
    try {
      await addChecklistItem({ block, text: clean, actorName, googleToken });
      setNewItemText('');
      setAddingItem(false);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Impossibile aggiungere voce.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCycleRowStatus = async (row: LiveTableRow) => {
    if (locked || busyKey) return;
    setBusyKey(row.id);
    setSyncNotice(null);
    try {
      const res = await updateProgressTableRow({
        block,
        rowId: row.id,
        cells: draftCells[row.id] ?? row.cells,
        status: nextCycleStatus(row.status),
        actorName,
        googleToken,
      });
      if (res.pendingExternalPush && block.syncProvider === 'sheets') {
        setSyncNotice('Salvato dal vivo · In attesa di allineamento sul Google Foglio.');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore aggiornamento riga.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCommitRowCells = async (row: LiveTableRow) => {
    const edited = draftCells[row.id];
    if (!edited || locked) return;
    const changed = edited.some((v, idx) => v !== (row.cells[idx] ?? ''));
    setDraftCells((prev) => {
      const copy = { ...prev };
      delete copy[row.id];
      return copy;
    });
    if (!changed) return;
    setBusyKey(row.id);
    setSyncNotice(null);
    try {
      const res = await updateProgressTableRow({
        block,
        rowId: row.id,
        cells: edited,
        status: row.status,
        actorName,
        googleToken,
      });
      if (res.pendingExternalPush && block.syncProvider === 'sheets') {
        setSyncNotice('Salvato dal vivo · In attesa di allineamento sul Google Foglio.');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore salvataggio cella.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddRow = async () => {
    if (locked || busyKey) return;
    setBusyKey('add_row');
    try {
      await addProgressTableRow({ block, actorName, googleToken });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Impossibile aggiungere riga.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncExternal = async (direction: 'auto' | 'push' | 'pull' = 'auto') => {
    if (!googleToken || syncing) return;
    setSyncing(true);
    setSyncNotice(null);
    try {
      if (block.syncProvider === 'tasks') {
        const res = await syncChecklistBlockWithGoogleTasks({ block, token: googleToken, actorName });
        const summary = `Google Tasks sincronizzato (${res.pushed} inviate, ${res.pulled} ricevute).`;
        setSyncNotice(summary);
        onNotify?.(summary, 'success');
      } else if (block.syncProvider === 'sheets') {
        const res = await syncTableBlockWithGoogleSheets({
          block,
          token: googleToken,
          actorName,
          direction,
        });
        const summary =
          res.mode === 'pushed'
            ? 'Modifiche inviate su Google Fogli.'
            : 'Tabella aggiornata da Google Fogli.';
        setSyncNotice(summary);
        onNotify?.(summary, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sincronizzazione non riuscita.';
      setSyncNotice(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleLock = async () => {
    if (!isOwner || busyKey) return;
    setBusyKey('lock');
    try {
      await toggleLiveBlockLock(block, actorName);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Impossibile aggiornare stato.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const KindIcon =
    block.kind === 'poll'
      ? BarChart3
      : block.kind === 'checklist'
      ? block.approvalMode
        ? ShieldCheck
        : CheckSquare
      : Table2;

  const kindLabel =
    block.kind === 'poll'
      ? block.allowMultiple
        ? 'Mini-sondaggio · Scelta multipla'
        : 'Mini-sondaggio'
      : block.kind === 'checklist'
      ? block.approvalMode
        ? 'Checklist di approvazione'
        : 'Checklist sincronizzata'
      : 'Tabella di avanzamento';

  return (
    <div
      className={`rounded-xl border border-orange-200 dark:border-orange-900/60 bg-white dark:bg-slate-900 shadow-sm overflow-hidden ${
        compact ? 'text-xs' : 'my-2.5'
      }`}
    >
      {/* Header bar */}
      <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 bg-orange-50/70 dark:bg-orange-950/25 border-b border-orange-100 dark:border-orange-900/40">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
            <KindIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{kindLabel}</span>
            {locked && (
              <span className="inline-flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 normal-case font-semibold">
                <Lock className="w-2.5 h-2.5" /> Chiuso
              </span>
            )}
          </div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
            {block.title}
          </h4>
          {block.subtitle && (
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{block.subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {block.syncProvider !== 'none' && googleToken && !compact && (
            <button
              type="button"
              onClick={() =>
                handleSyncExternal(
                  block.syncProvider === 'sheets' && !block.pendingExternalPush ? 'pull' : 'auto'
                )
              }
              disabled={syncing}
              title={
                block.syncProvider === 'tasks'
                  ? 'Sincronizza con Google Tasks'
                  : block.pendingExternalPush
                  ? 'Invia modifiche su Google Fogli'
                  : 'Aggiorna dati da Google Fogli'
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                block.pendingExternalPush
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-700'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>{block.pendingExternalPush ? 'Allinea ora' : 'Sincronizza'}</span>
            </button>
          )}
          {block.syncProvider === 'sheets' && block.syncUrl && (
            <a
              href={block.syncUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={`Apri "${block.syncTitle || 'Google Foglio'}"`}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {isOwner && !compact && (
            <button
              type="button"
              onClick={handleToggleLock}
              disabled={busyKey === 'lock'}
              title={locked ? 'Riapri blocco alle modifiche' : 'Chiudi/blocca modifiche'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/80 dark:hover:bg-slate-800 dark:text-slate-400"
            >
              {locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(block.id)}
              title="Rimuovi blocco dalla bozza"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="p-3.5 space-y-2">
        {/* POLL */}
        {block.kind === 'poll' && (
          <div className="space-y-2">
            {block.options.map((opt) => {
              const voters = pollStats.votersByOption.get(opt.id) || [];
              const pct =
                pollStats.totalBallots > 0
                  ? Math.round((voters.length / pollStats.totalBallots) * 100)
                  : 0;
              const selected = myVoteOptionIds.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={locked || busyKey !== null}
                  onClick={() => handleVote(opt.id)}
                  title={voters.length > 0 ? `Voti: ${voters.join(', ')}` : 'Clicca per votare'}
                  className={`relative w-full text-left rounded-lg border px-3 py-2 overflow-hidden transition-colors ${
                    selected
                      ? 'border-orange-500 bg-orange-50/30 dark:bg-orange-950/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-orange-300 dark:hover:border-orange-700'
                  } ${locked ? 'cursor-default opacity-90' : 'cursor-pointer'}`}
                >
                  <div
                    className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                      selected
                        ? 'bg-orange-200/55 dark:bg-orange-600/25'
                        : 'bg-slate-100 dark:bg-slate-800/80'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-4 h-4 ${
                          block.allowMultiple ? 'rounded-md' : 'rounded-full'
                        } border flex items-center justify-center shrink-0 ${
                          selected
                            ? 'border-orange-600 bg-orange-600 text-white'
                            : 'border-slate-400 bg-white dark:bg-slate-900'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {opt.label}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                      {voters.length} · {pct}%
                    </span>
                  </div>
                  {voters.length > 0 && !compact && (
                    <div className="relative pl-6 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {voters.slice(0, 5).join(', ')}
                      {voters.length > 5 ? ` +${voters.length - 5}` : ''}
                    </div>
                  )}
                </button>
              );
            })}
            <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
              {pollStats.totalBallots === 1
                ? '1 partecipante ha votato'
                : `${pollStats.totalBallots} partecipanti hanno votato`}
            </div>
          </div>
        )}

        {/* CHECKLIST / APPROVAL */}
        {block.kind === 'checklist' && (
          <div className="space-y-1.5">
            {block.items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 px-2.5 py-2 bg-slate-50/40 dark:bg-slate-950/40"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {!block.approvalMode && (
                    <button
                      type="button"
                      disabled={locked || busyKey !== null}
                      onClick={() => handleToggleItem(item.id)}
                      className="mt-0.5 text-orange-600 hover:text-orange-700 disabled:opacity-50 shrink-0"
                      aria-label={item.done ? 'Segna da fare' : 'Segna completata'}
                    >
                      {item.done ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400" />
                      )}
                    </button>
                  )}
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-medium ${
                        !block.approvalMode && item.done
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {item.text}
                    </div>
                    {item.updatedByName && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.updatedByName}
                        {item.updatedAtMs ? ` · ${formatShortTime(item.updatedAtMs)}` : ''}
                      </div>
                    )}
                  </div>
                </div>
                {block.approvalMode && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={locked || busyKey !== null}
                      onClick={() =>
                        handleSetApproval(
                          item.id,
                          item.approval === 'approved' ? 'pending' : 'approved'
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                        item.approval === 'approved'
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-700'
                      }`}
                    >
                      <Check className="w-3 h-3" /> Approva
                    </button>
                    <button
                      type="button"
                      disabled={locked || busyKey !== null}
                      onClick={() =>
                        handleSetApproval(
                          item.id,
                          item.approval === 'rejected' ? 'pending' : 'rejected'
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                        item.approval === 'rejected'
                          ? 'border-red-600 bg-red-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-red-400 hover:text-red-700'
                      }`}
                    >
                      <X className="w-3 h-3" /> Rifiuta
                    </button>
                  </div>
                )}
              </div>
            ))}
            {!locked && block.items.length < 12 && !compact && (
              addingItem ? (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newItemText}
                    maxLength={200}
                    autoFocus
                    onChange={(e) => setNewItemText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddChecklistItem();
                      } else if (e.key === 'Escape') {
                        setAddingItem(false);
                      }
                    }}
                    placeholder="Nuova voce…"
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddChecklistItem()}
                    disabled={!newItemText.trim() || busyKey !== null}
                    className="px-2.5 py-1 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 disabled:opacity-50"
                  >
                    Aggiungi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingItem(false);
                      setNewItemText('');
                    }}
                    className="p-1 text-slate-400 hover:text-slate-700"
                    aria-label="Annulla"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingItem(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:text-orange-700 pt-1"
                >
                  <Plus className="w-3 h-3" /> Aggiungi voce
                </button>
              )
            )}
          </div>
        )}

        {/* PROGRESS TABLE */}
        {block.kind === 'table' && (
          <div className="space-y-1.5">
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/90">
                  <tr>
                    {block.columns.map((col, idx) => (
                      <th
                        key={idx}
                        className="text-left px-2.5 py-1.5 font-semibold text-slate-600 dark:text-slate-300 border-b border-r border-slate-200 dark:border-slate-700"
                      >
                        {col}
                      </th>
                    ))}
                    <th className="text-left px-2.5 py-1.5 font-semibold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 w-32">
                      Stato
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row) => {
                    const currentCells = draftCells[row.id] ?? row.cells;
                    return (
                      <tr
                        key={row.id}
                        className="border-b last:border-b-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
                      >
                        {block.columns.map((_, cIdx) => (
                          <td
                            key={cIdx}
                            className="p-1 border-r border-slate-200 dark:border-slate-800 align-middle"
                          >
                            {locked || compact ? (
                              <span className="block px-1.5 py-1 text-slate-800 dark:text-slate-200">
                                {row.cells[cIdx] || '—'}
                              </span>
                            ) : (
                              <input
                                type="text"
                                value={currentCells[cIdx] ?? ''}
                                maxLength={180}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setDraftCells((prev) => {
                                    const base = prev[row.id] ? [...prev[row.id]] : [...row.cells];
                                    base[cIdx] = nextVal;
                                    return { ...prev, [row.id]: base };
                                  });
                                }}
                                onBlur={() => void handleCommitRowCells(row)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    (e.currentTarget as HTMLInputElement).blur();
                                  }
                                }}
                                className="w-full bg-transparent px-1.5 py-1 rounded text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-orange-500"
                              />
                            )}
                          </td>
                        ))}
                        <td className="px-2 py-1.5 align-middle">
                          <button
                            type="button"
                            disabled={locked || busyKey !== null}
                            onClick={() => void handleCycleRowStatus(row)}
                            title={locked ? row.status : 'Clicca per cambiare stato'}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-opacity ${statusChipClasses(
                              row.status
                            )} ${locked ? 'cursor-default' : 'cursor-pointer hover:opacity-80'}`}
                          >
                            {row.status}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!locked && block.rows.length < 12 && !compact && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleAddRow()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:text-orange-700"
              >
                <Plus className="w-3 h-3" /> Aggiungi riga
              </button>
            )}
          </div>
        )}

        {syncNotice && (
          <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
            {syncNotice}
          </div>
        )}
      </div>

      {/* Subtle footer metadata */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[10px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          {block.syncProvider === 'tasks' && (
            <>
              <ListTodo className="w-3 h-3 text-blue-600 shrink-0" />
              <span className="truncate">Google Tasks: {block.syncTitle || 'Collegato'}</span>
            </>
          )}
          {block.syncProvider === 'sheets' && (
            <>
              <FileSpreadsheet className="w-3 h-3 text-emerald-600 shrink-0" />
              <span className="truncate">
                Google Fogli: {block.syncTitle || 'Collegato'}
                {block.syncSubId ? ` (${block.syncSubId})` : ''}
              </span>
            </>
          )}
          {block.syncProvider === 'none' && <span>Sincronizzato dal vivo su Zeno Mail</span>}
          {block.pendingExternalPush && (
            <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 font-semibold">
              · <Clock className="w-2.5 h-2.5" /> in attesa di allineamento
            </span>
          )}
        </div>
        {block.lastUpdatedByName && (
          <span className="shrink-0">
            Ultimo aggiornamento: {block.lastUpdatedByName}
            {block.updatedAtMs ? ` · ${formatShortTime(block.updatedAtMs)}` : ''}
          </span>
        )}
      </div>
    </div>
  );
};
