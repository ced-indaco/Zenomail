import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Loader2,
  Mail,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Share2,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  loadZenoNotesFromDrive,
  NoteColor,
  NoteSize,
  saveZenoNotesToDrive,
  WorkspaceContact,
  ZenoNote,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  deleteOwnedSharedNote,
  subscribeSharedNotes,
  updateCollaboratorSharedNote,
  upsertOwnedSharedNote,
  ZenoSharedNoteDoc,
} from '../lib/notesShareService';
import {
  normalizeEmailKey,
  PRESENCE_META,
  ZenoPresenceStatus,
} from '../lib/presenceService';
import { auth } from '../lib/workspaceAuth';

interface NotesViewProps {
  token: string;
  userEmail: string;
  userName: string;
  contacts: WorkspaceContact[];
  presenceByEmail: Record<string, ZenoPresenceStatus>;
  onComposeFromNote: (subject: string, bodyText: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SharedLocalLayout {
  pinned?: boolean;
  size?: NoteSize;
  heightRows?: number;
}

interface UnifiedNoteItem {
  key: string;
  noteId: string;
  isOwnedByMe: boolean;
  isShared: boolean;
  ownerName: string;
  updatedByName?: string;
  title: string;
  content: string;
  color: NoteColor;
  pinned: boolean;
  size: NoteSize;
  heightRows: number;
  updatedAt: number;
  sharedWithEmails: string[];
  sharedRecipientCount: number;
}

const NOTE_STYLES: Record<
  NoteColor,
  { label: string; dot: string; borderTop: string; cardBg: string }
> = {
  amber: {
    label: 'Giallo',
    dot: 'bg-amber-400',
    borderTop: 'border-t-amber-400',
    cardBg: 'bg-amber-50/60 dark:bg-amber-950/20',
  },
  sky: {
    label: 'Azzurro',
    dot: 'bg-sky-400',
    borderTop: 'border-t-sky-500',
    cardBg: 'bg-sky-50/60 dark:bg-sky-950/20',
  },
  emerald: {
    label: 'Verde',
    dot: 'bg-emerald-400',
    borderTop: 'border-t-emerald-500',
    cardBg: 'bg-emerald-50/60 dark:bg-emerald-950/20',
  },
  slate: {
    label: 'Neutro',
    dot: 'bg-slate-400',
    borderTop: 'border-t-slate-400',
    cardBg: 'bg-white dark:bg-slate-900',
  },
};

const SIZE_OPTIONS: { id: NoteSize; label: string; short: string; gridClass: string }[] = [
  { id: 'compact', label: 'Compatta (1 col)', short: 'S', gridClass: 'col-span-1' },
  { id: 'normal', label: 'Normale (1 col)', short: 'M', gridClass: 'col-span-1' },
  { id: 'wide', label: 'Larga (2 col)', short: 'L', gridClass: 'sm:col-span-2' },
  {
    id: 'full',
    label: 'Tutta larghezza',
    short: 'XL',
    gridClass: 'sm:col-span-2 lg:col-span-3',
  },
];

function getGridSpanClass(size?: NoteSize): string {
  return SIZE_OPTIONS.find((s) => s.id === size)?.gridClass || 'col-span-1';
}

function clampRows(rows?: number): number {
  if (typeof rows !== 'number' || !Number.isFinite(rows)) return 7;
  return Math.min(24, Math.max(4, Math.round(rows)));
}

function formatNotesSyncError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (!raw) return fallback;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        if (/missing or insufficient permissions/i.test(parsed.error)) {
          return 'Permessi Firestore insufficienti per le note condivise.';
        }
        return parsed.error;
      }
    } catch {
      // ignore invalid json
    }
  }
  if (/missing or insufficient permissions/i.test(raw)) {
    return 'Permessi Firestore insufficienti per le note condivise.';
  }
  return raw;
}

function loadSharedLayouts(userEmail: string): Record<string, SharedLocalLayout> {
  try {
    const raw = localStorage.getItem(`zeno_shared_note_layouts_${normalizeEmailKey(userEmail)}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SharedLocalLayout>) : {};
  } catch {
    return {};
  }
}

function saveSharedLayouts(userEmail: string, layouts: Record<string, SharedLocalLayout>) {
  try {
    localStorage.setItem(
      `zeno_shared_note_layouts_${normalizeEmailKey(userEmail)}`,
      JSON.stringify(layouts)
    );
  } catch {
    // ignore quota errors
  }
}

export const NotesView: React.FC<NotesViewProps> = ({
  token,
  userEmail,
  userName,
  contacts,
  presenceByEmail,
  onComposeFromNote,
  onAuthExpired,
  onNotify,
}) => {
  const [notes, setNotes] = useState<ZenoNote[]>([]);
  const [sharedWithMe, setSharedWithMe] = useState<ZenoSharedNoteDoc[]>([]);
  const [sharedLayouts, setSharedLayouts] = useState<Record<string, SharedLocalLayout>>(() =>
    loadSharedLayouts(userEmail)
  );
  const [driveFileId, setDriveFileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');

  // Share modal state
  const [shareNoteId, setShareNoteId] = useState<string | null>(null);
  const [shareInput, setShareInput] = useState('');
  const [shareRecipients, setShareRecipients] = useState<string[]>([]);
  const [shareSaving, setShareSaving] = useState(false);

  const saveTimerRef = useRef<number | null>(null);
  const sharedSaveTimersRef = useRef<Record<string, number>>({});
  const notesRef = useRef<ZenoNote[]>([]);
  const lastRemoteAppliedRef = useRef<Record<string, number>>({});

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    setSharedLayouts(loadSharedLayouts(userEmail));
  }, [userEmail]);

  const persistNotes = useCallback(
    async (nextNotes: ZenoNote[], fileIdOverride?: string | null) => {
      setSaving(true);
      try {
        const nextFileId = await saveZenoNotesToDrive(
          token,
          nextNotes,
          fileIdOverride !== undefined ? fileIdOverride : driveFileId
        );
        setDriveFileId(nextFileId);
        setDirty(false);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify(
            err instanceof Error ? err.message : 'Errore salvataggio note su Google Drive.',
            'error'
          );
        }
      } finally {
        setSaving(false);
      }
    },
    [token, driveFileId, onAuthExpired, onNotify]
  );

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await loadZenoNotesFromDrive(token);
      setDriveFileId(res.fileId);
      setNotes(res.notes);
      setDirty(false);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile caricare le note da Google Drive.',
          'error'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token, onAuthExpired, onNotify]);

  useEffect(() => {
    void loadNotes();
    const timersMap = sharedSaveTimersRef.current;
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      Object.values(timersMap).forEach((t) => window.clearTimeout(t));
    };
  }, [loadNotes]);

  // Real-time Firestore subscription for shared notes (both incoming and collaborator edits on mine)
  useEffect(() => {
    if (!userEmail) return;
    let notifiedSyncErr = false;
    const unsub = subscribeSharedNotes({
      userEmail,
      onUpdate: ({ sharedWithMe: incomingShared, ownedSharedById }) => {
        notifiedSyncErr = false;
        setSharedWithMe(incomingShared);

        // Merge collaborator edits back into owned Drive notes if remote version is newer
        const myUid = auth.currentUser?.uid || '';
        const currentNotes = notesRef.current;
        let changed = false;
        const merged = currentNotes.map((local) => {
          const remote = ownedSharedById[local.id];
          if (!remote) return local;
          const prevApplied = lastRemoteAppliedRef.current[local.id] || 0;
          if (
            remote.updatedAtMs > local.updatedAt &&
            remote.updatedAtMs > prevApplied &&
            remote.updatedByUid &&
            remote.updatedByUid !== myUid
          ) {
            lastRemoteAppliedRef.current[local.id] = remote.updatedAtMs;
            changed = true;
            return {
              ...local,
              title: remote.title,
              content: remote.content,
              color: remote.color,
              updatedAt: remote.updatedAtMs,
            };
          }
          return local;
        });

        if (changed) {
          setNotes(merged);
          void persistNotes(merged);
        }
      },
      onError: (err) => {
        if (notifiedSyncErr) return;
        notifiedSyncErr = true;
        onNotify(
          `Sincronizzazione note condivise: ${formatNotesSyncError(err, 'errore di connessione.')}`,
          'error'
        );
      },
    });
    return () => unsub();
  }, [userEmail, persistNotes, onNotify]);

  const scheduleAutoSave = (nextNotes: ZenoNote[], changedOwnedShared?: ZenoNote | null) => {
    setDirty(true);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistNotes(nextNotes);
      if (changedOwnedShared && (changedOwnedShared.sharedWithEmails?.length || 0) > 0) {
        void upsertOwnedSharedNote({
          noteId: changedOwnedShared.id,
          ownerName: userName || userEmail,
          recipientEmails: changedOwnedShared.sharedWithEmails || [],
          title: changedOwnedShared.title,
          content: changedOwnedShared.content,
          color: changedOwnedShared.color,
          pinned: changedOwnedShared.pinned,
          size: changedOwnedShared.size || 'normal',
          heightRows: clampRows(changedOwnedShared.heightRows),
        }).catch((err) => {
          onNotify(
            formatNotesSyncError(err, 'Errore sincronizzazione nota condivisa.'),
            'error'
          );
        });
      }
    }, 1050);
  };

  const handleCreateNote = () => {
    const created: ZenoNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: '',
      content: '',
      color: 'amber',
      pinned: false,
      size: 'normal',
      heightRows: 7,
      updatedAt: Date.now(),
    };
    const next = [created, ...notes];
    setNotes(next);
    scheduleAutoSave(next);
  };

  const handleUpdateOwnedNote = (
    id: string,
    patch: Partial<ZenoNote>,
    immediate = false
  ) => {
    let updatedNote: ZenoNote | null = null;
    const next = notes.map((n) => {
      if (n.id !== id) return n;
      updatedNote = { ...n, ...patch, updatedAt: Date.now() };
      return updatedNote;
    });
    setNotes(next);
    if (immediate) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      void persistNotes(next);
      if (updatedNote && ((updatedNote as ZenoNote).sharedWithEmails?.length || 0) > 0) {
        const target = updatedNote as ZenoNote;
        void upsertOwnedSharedNote({
          noteId: target.id,
          ownerName: userName || userEmail,
          recipientEmails: target.sharedWithEmails || [],
          title: target.title,
          content: target.content,
          color: target.color,
          pinned: target.pinned,
          size: target.size || 'normal',
          heightRows: clampRows(target.heightRows),
        }).catch((err) => {
          onNotify(
            formatNotesSyncError(err, 'Errore sincronizzazione nota condivisa.'),
            'error'
          );
        });
      }
    } else {
      scheduleAutoSave(next, updatedNote);
    }
  };

  const handleUpdateSharedWithMeLayout = (noteId: string, patch: SharedLocalLayout) => {
    setSharedLayouts((prev) => {
      const next = {
        ...prev,
        [noteId]: { ...(prev[noteId] || {}), ...patch },
      };
      saveSharedLayouts(userEmail, next);
      return next;
    });
  };

  const handleUpdateSharedWithMeContent = (
    note: ZenoSharedNoteDoc,
    patch: Partial<Pick<ZenoSharedNoteDoc, 'title' | 'content' | 'color'>>,
    immediate = false
  ) => {
    const nextTitle = patch.title !== undefined ? patch.title : note.title;
    const nextContent = patch.content !== undefined ? patch.content : note.content;
    const nextColor = patch.color !== undefined ? patch.color : note.color;

    setSharedWithMe((prev) =>
      prev.map((item) =>
        item.id === note.id
          ? {
              ...item,
              title: nextTitle,
              content: nextContent,
              color: nextColor,
              updatedAtMs: Date.now(),
              updatedByName: userName || userEmail,
            }
          : item
      )
    );

    if (sharedSaveTimersRef.current[note.id]) {
      window.clearTimeout(sharedSaveTimersRef.current[note.id]);
    }

    const runSave = () => {
      void updateCollaboratorSharedNote({
        noteId: note.id,
        editorName: userName || userEmail,
        title: nextTitle,
        content: nextContent,
        color: nextColor,
      }).catch((err) => {
        onNotify(
          formatNotesSyncError(err, 'Errore aggiornamento nota condivisa.'),
          'error'
        );
      });
    };

    if (immediate) {
      runSave();
    } else {
      sharedSaveTimersRef.current[note.id] = window.setTimeout(runSave, 1100);
    }
  };

  const handleDeleteNoteNow = async (noteId: string) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const target = notes.find((n) => n.id === noteId);
    const next = notes.filter((n) => n.id !== noteId);
    setNotes(next);
    await persistNotes(next);
    if (target?.sharedWithEmails?.length || target?.sharedNoteId) {
      await deleteOwnedSharedNote(noteId).catch(() => {});
    }
    onNotify('Nota eliminata.', 'success');
  };

  const handleOpenShareModal = (note: ZenoNote) => {
    setShareNoteId(note.id);
    setShareRecipients([...(note.sharedWithEmails || [])]);
    setShareInput('');
  };

  const handleAddRecipientEmail = (rawEmail: string) => {
    const clean = normalizeEmailKey(rawEmail);
    const selfClean = normalizeEmailKey(userEmail);
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      onNotify('Inserisci un indirizzo email valido.', 'error');
      return;
    }
    if (clean === selfClean) {
      onNotify('Sei già il proprietario di questa nota.', 'error');
      return;
    }
    if (shareRecipients.includes(clean)) {
      setShareInput('');
      return;
    }
    if (shareRecipients.length >= 20) {
      onNotify('Puoi condividere una nota con massimo 20 utenti.', 'error');
      return;
    }
    setShareRecipients((prev) => [...prev, clean]);
    setShareInput('');
  };

  const handleToggleRecipientEmail = (email: string) => {
    const clean = normalizeEmailKey(email);
    const selfClean = normalizeEmailKey(userEmail);
    if (!clean || clean === selfClean) return;
    setShareRecipients((prev) => {
      if (prev.includes(clean)) return prev.filter((x) => x !== clean);
      if (prev.length >= 20) {
        onNotify('Puoi condividere una nota con massimo 20 utenti.', 'error');
        return prev;
      }
      return [...prev, clean];
    });
  };

  const handleSaveSharing = async (overrideRecipients?: string[]) => {
    if (!shareNoteId) return;
    const targetNote = notes.find((n) => n.id === shareNoteId);
    if (!targetNote) return;

    const finalRecipients = Array.from(
      new Set((overrideRecipients ?? shareRecipients).map((e) => normalizeEmailKey(e)).filter(Boolean))
    ).slice(0, 20);

    setShareSaving(true);
    try {
      const sharedId = await upsertOwnedSharedNote({
        noteId: targetNote.id,
        ownerName: userName || userEmail,
        recipientEmails: finalRecipients,
        title: targetNote.title,
        content: targetNote.content,
        color: targetNote.color,
        pinned: targetNote.pinned,
        size: targetNote.size || 'normal',
        heightRows: clampRows(targetNote.heightRows),
      });

      const nextNotes = notes.map((n) =>
        n.id === targetNote.id
          ? {
              ...n,
              sharedWithEmails: finalRecipients,
              sharedNoteId: sharedId || undefined,
              updatedAt: Date.now(),
            }
          : n
      );
      setNotes(nextNotes);
      await persistNotes(nextNotes);
      setShareNoteId(null);
      onNotify(
        finalRecipients.length > 0
          ? `Nota condivisa con ${finalRecipients.length} utent${finalRecipients.length === 1 ? 'e' : 'i'}.`
          : 'Condivisione rimossa: la nota ora è privata.',
        'success'
      );
    } catch (err) {
      onNotify(
        formatNotesSyncError(err, 'Impossibile aggiornare la condivisione.'),
        'error'
      );
    } finally {
      setShareSaving(false);
    }
  };

  const filteredContactsForShare = useMemo(() => {
    const q = shareInput.trim().toLowerCase();
    const selfClean = normalizeEmailKey(userEmail);
    const seen = new Set<string>();
    return contacts
      .filter((c) => {
        const em = normalizeEmailKey(c.email || '');
        if (!em || em === selfClean || seen.has(em)) return false;
        seen.add(em);
        if (!q) return true;
        return (
          em.includes(q) ||
          (c.name || '').toLowerCase().includes(q) ||
          (c.organization || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [contacts, shareInput, userEmail]);

  const unifiedNotes = useMemo<UnifiedNoteItem[]>(() => {
    const ownedItems: UnifiedNoteItem[] = notes.map((n) => ({
      key: `own_${n.id}`,
      noteId: n.id,
      isOwnedByMe: true,
      isShared: (n.sharedWithEmails?.length || 0) > 0,
      ownerName: userName || userEmail,
      title: n.title,
      content: n.content,
      color: n.color,
      pinned: n.pinned,
      size: n.size || 'normal',
      heightRows: clampRows(n.heightRows ?? (n.size === 'compact' ? 4 : 7)),
      updatedAt: n.updatedAt,
      sharedWithEmails: n.sharedWithEmails || [],
      sharedRecipientCount: n.sharedWithEmails?.length || 0,
    }));

    const sharedItems: UnifiedNoteItem[] = sharedWithMe.map((s) => {
      const localPref = sharedLayouts[s.id] || {};
      const size = localPref.size ?? s.size ?? 'normal';
      return {
        key: `shared_${s.id}`,
        noteId: s.id,
        isOwnedByMe: false,
        isShared: true,
        ownerName: s.ownerName,
        updatedByName: s.updatedByName,
        title: s.title,
        content: s.content,
        color: s.color,
        pinned: localPref.pinned !== undefined ? localPref.pinned : s.pinned,
        size,
        heightRows: clampRows(localPref.heightRows ?? s.heightRows),
        updatedAt: s.updatedAtMs,
        sharedWithEmails: [],
        sharedRecipientCount: s.sharedWithHashes.length,
      };
    });

    const q = search.trim().toLowerCase();
    return [...ownedItems, ...sharedItems]
      .filter(
        (item) =>
          !q ||
          item.title.toLowerCase().includes(q) ||
          item.content.toLowerCase().includes(q) ||
          item.ownerName.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [notes, sharedWithMe, sharedLayouts, search, userName, userEmail]);

  const pinnedNotes = useMemo(() => unifiedNotes.filter((n) => n.pinned), [unifiedNotes]);
  const unpinnedNotes = useMemo(() => unifiedNotes.filter((n) => !n.pinned), [unifiedNotes]);

  const renderNoteCard = (item: UnifiedNoteItem) => {
    const style = NOTE_STYLES[item.color] || NOTE_STYLES.amber;
    const sharedDoc = !item.isOwnedByMe
      ? sharedWithMe.find((s) => s.id === item.noteId) || null
      : null;

    const currentRows = clampRows(item.heightRows);
    const minHeightPx = Math.max(96, currentRows * 22);

    const handleChangeSize = (nextSize: NoteSize) => {
      const nextRows =
        nextSize === 'compact'
          ? 4
          : nextSize === 'wide' && currentRows < 8
          ? 9
          : nextSize === 'full' && currentRows < 9
          ? 10
          : item.size === 'compact' && nextSize === 'normal'
          ? 7
          : currentRows;

      if (item.isOwnedByMe) {
        handleUpdateOwnedNote(
          item.noteId,
          { size: nextSize, heightRows: nextRows },
          true
        );
      } else {
        handleUpdateSharedWithMeLayout(item.noteId, {
          size: nextSize,
          heightRows: nextRows,
        });
      }
    };

    const handleStepHeight = (delta: number) => {
      const nextRows = clampRows(currentRows + delta);
      if (item.isOwnedByMe) {
        handleUpdateOwnedNote(item.noteId, { heightRows: nextRows }, true);
      } else {
        handleUpdateSharedWithMeLayout(item.noteId, { heightRows: nextRows });
      }
    };

    const handleTextareaMouseUp = (e: React.MouseEvent<HTMLTextAreaElement>) => {
      const measuredPx = e.currentTarget.clientHeight;
      if (!measuredPx) return;
      const estimatedRows = clampRows(Math.round((measuredPx - 20) / 22));
      if (Math.abs(estimatedRows - currentRows) >= 1) {
        if (item.isOwnedByMe) {
          handleUpdateOwnedNote(item.noteId, { heightRows: estimatedRows }, true);
        } else {
          handleUpdateSharedWithMeLayout(item.noteId, { heightRows: estimatedRows });
        }
      }
    };

    return (
      <div
        key={item.key}
        className={`flex flex-col rounded-xl border border-t-4 shadow-sm transition-all hover:shadow-md ${
          item.pinned
            ? 'border-[#0F6CBD]/40 ring-1 ring-[#0F6CBD]/15 dark:border-[#479EF5]/40'
            : 'border-slate-200 dark:border-slate-800'
        } ${style.borderTop} ${style.cardBg} ${getGridSpanClass(item.size)}`}
      >
        {/* Top Title + Actions */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-3.5 py-2 dark:border-slate-800">
          <input
            type="text"
            value={item.title}
            onChange={(e) => {
              if (item.isOwnedByMe) {
                handleUpdateOwnedNote(item.noteId, { title: e.target.value });
              } else if (sharedDoc) {
                handleUpdateSharedWithMeContent(sharedDoc, { title: e.target.value });
              }
            }}
            placeholder="Titolo nota..."
            className="min-w-0 flex-1 bg-transparent font-display text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-white"
          />

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                if (item.isOwnedByMe) {
                  handleUpdateOwnedNote(item.noteId, { pinned: !item.pinned }, true);
                } else {
                  handleUpdateSharedWithMeLayout(item.noteId, { pinned: !item.pinned });
                }
              }}
              className={`rounded p-1 transition-colors ${
                item.pinned
                  ? 'bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]'
                  : 'text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200'
              }`}
              title={item.pinned ? 'Rimuovi fissaggio in alto' : 'Fissa in alto'}
            >
              {item.pinned ? (
                <Pin className="h-3.5 w-3.5 fill-current" />
              ) : (
                <PinOff className="h-3.5 w-3.5" />
              )}
            </button>

            {item.isOwnedByMe && (
              <button
                type="button"
                onClick={() => {
                  const target = notes.find((n) => n.id === item.noteId);
                  if (target) handleOpenShareModal(target);
                }}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium transition-colors ${
                  item.isShared
                    ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                }`}
                title={
                  item.isShared
                    ? `Condivisa con ${item.sharedRecipientCount} utent${
                        item.sharedRecipientCount === 1 ? 'e' : 'i'
                      }`
                    : 'Condividi nota con uno o più utenti'
                }
              >
                <Share2 className="h-3.5 w-3.5" />
                {item.isShared && <span>{item.sharedRecipientCount}</span>}
              </button>
            )}

            {item.isOwnedByMe && (
              <button
                type="button"
                onClick={() => void handleDeleteNoteNow(item.noteId)}
                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                title="Elimina nota"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sharing metadata banner when shared */}
        {(!item.isOwnedByMe || item.isShared) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/50 bg-slate-100/60 px-3.5 py-1 text-[11px] text-slate-600 dark:border-slate-800/70 dark:bg-slate-800/40 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Users className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
              {item.isOwnedByMe
                ? `Condivisa con: ${item.sharedWithEmails.join(', ')}`
                : `Condivisa da ${item.ownerName}`}
            </span>
            {item.updatedByName && !item.isOwnedByMe && (
              <span className="text-[10px] text-slate-400">
                Ultima modifica: {item.updatedByName}
              </span>
            )}
          </div>
        )}

        {/* Resizable Textarea */}
        <textarea
          rows={currentRows}
          style={{ minHeight: `${minHeightPx}px` }}
          value={item.content}
          onChange={(e) => {
            if (item.isOwnedByMe) {
              handleUpdateOwnedNote(item.noteId, { content: e.target.value });
            } else if (sharedDoc) {
              handleUpdateSharedWithMeContent(sharedDoc, { content: e.target.value });
            }
          }}
          onMouseUp={handleTextareaMouseUp}
          placeholder="Scrivi qui il tuo appunto... (puoi trascinare l'angolo in basso a destra per cambiare altezza)"
          className="zeno-scroll w-full flex-1 resize-y bg-transparent p-3.5 text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-200 sm:text-sm"
        />

        {/* Footer: Colors + Size controls + Timestamp + Email */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 px-3 py-2 dark:border-slate-800">
          <div className="flex items-center gap-1.5">
            {(Object.keys(NOTE_STYLES) as NoteColor[]).map((cKey) => (
              <button
                key={cKey}
                type="button"
                onClick={() => {
                  if (item.isOwnedByMe) {
                    handleUpdateOwnedNote(item.noteId, { color: cKey }, true);
                  } else if (sharedDoc) {
                    handleUpdateSharedWithMeContent(sharedDoc, { color: cKey }, true);
                  }
                }}
                className={`h-3.5 w-3.5 rounded-full transition-transform ${
                  NOTE_STYLES[cKey].dot
                } ${
                  item.color === cKey
                    ? 'scale-110 ring-2 ring-slate-700 ring-offset-1 dark:ring-white'
                    : 'opacity-65 hover:opacity-100'
                }`}
                title={NOTE_STYLES[cKey].label}
              />
            ))}
            <span className="ml-1 font-mono text-[10px] text-slate-400 tabular-nums">
              {new Date(item.updatedAt).toLocaleString('it-IT', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Width + Height Controls */}
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-white/80 p-0.5 dark:border-slate-700 dark:bg-slate-800/90">
              {SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleChangeSize(opt.id)}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    item.size === opt.id
                      ? 'bg-[#0F6CBD] text-white'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100'
                  }`}
                  title={opt.label}
                >
                  {opt.short}
                </button>
              ))}
              <span className="mx-0.5 h-3 w-px bg-slate-200 dark:bg-slate-700" />
              <button
                type="button"
                onClick={() => handleStepHeight(-2)}
                disabled={currentRows <= 4}
                className="rounded px-1 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-35 dark:text-slate-400 dark:hover:bg-slate-700"
                title="Riduci altezza"
              >
                <Minimize2 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => handleStepHeight(2)}
                disabled={currentRows >= 24}
                className="rounded px-1 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-35 dark:text-slate-400 dark:hover:bg-slate-700"
                title="Aumenta altezza"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                onComposeFromNote(
                  item.title.trim() || 'Appunto da Note rapide',
                  item.content
                )
              }
              disabled={!item.title.trim() && !item.content.trim()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F6CBD] hover:text-[#0F6CBD] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Invia questa nota come email"
            >
              <Mail className="h-3 w-3" />
              Email
            </button>
          </div>
        </div>
      </div>
    );
  };

  const modalTargetNote = shareNoteId ? notes.find((n) => n.id === shareNoteId) : null;

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleCreateNote}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
          >
            <Plus className="h-4 w-4" />
            Nuova nota
          </button>

          <div className="flex items-center gap-2">
            <StickyNote className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Note rapide
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                Salvataggio...
              </>
            ) : dirty ? (
              'Modifiche in attesa di salvataggio...'
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Sincronizzato su Drive e condivisioni live
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca nelle note..."
              className="w-52 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (dirty) {
                void persistNotes(notes);
              } else {
                void loadNotes();
              }
            }}
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || saving ? 'animate-spin' : ''}`} />
            {dirty ? 'Salva ora' : 'Aggiorna'}
          </button>
        </div>
      </div>

      {/* Notes Grid */}
      <div className="zeno-scroll flex-1 overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-52 animate-pulse rounded-xl bg-white dark:bg-slate-900"
              />
            ))}
          </div>
        ) : unifiedNotes.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
            <StickyNote className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-700" />
            <h3 className="mt-3 font-display text-base font-bold text-slate-900 dark:text-white">
              {search ? 'Nessuna nota corrispondente' : 'Le tue Note rapide aziendali'}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {search
                ? 'Prova a modificare la parola chiave cercata.'
                : 'Annota appunti, fissali in alto, regolane dimensione e condividili in tempo reale con i colleghi.'}
            </p>
            {!search && (
              <button
                type="button"
                onClick={handleCreateNote}
                className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                <Plus className="h-4 w-4" />
                Crea la prima nota
              </button>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-6">
            {pinnedNotes.length > 0 && (
              <section>
                <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#0F6CBD] dark:text-[#479EF5]">
                  <Pin className="h-3.5 w-3.5" />
                  <span>Fissate in alto ({pinnedNotes.length})</span>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {pinnedNotes.map(renderNoteCard)}
                </div>
              </section>
            )}

            {unpinnedNotes.length > 0 && (
              <section>
                {pinnedNotes.length > 0 && (
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <span>Altre note ({unpinnedNotes.length})</span>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {unpinnedNotes.map(renderNoteCard)}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Share Modal */}
      {shareNoteId && modalTargetNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Share2 className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Condividi nota
                  </h3>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {modalTargetNote.title.trim() || 'Nota senza titolo'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareNoteId(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5">
              {/* Add email */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Aggiungi collega o indirizzo email
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={shareInput}
                    onChange={(e) => setShareInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (shareInput.includes('@')) {
                          handleAddRecipientEmail(shareInput);
                        }
                      }
                    }}
                    placeholder="Cerca in rubrica o digita nome@azienda.it..."
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddRecipientEmail(shareInput)}
                    disabled={!shareInput.includes('@')}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-40"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Aggiungi
                  </button>
                </div>
              </div>

              {/* Selected recipients */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Utenti con accesso ({shareRecipients.length}/20)
                  </span>
                  {shareRecipients.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShareRecipients([])}
                      className="text-[11px] font-medium text-red-600 hover:underline dark:text-red-400"
                    >
                      Rimuovi tutti
                    </button>
                  )}
                </div>
                {shareRecipients.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-400 dark:border-slate-800">
                    Nessun destinatario selezionato (nota privata).
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {shareRecipients.map((em) => (
                      <span
                        key={em}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#0F6CBD]/30 bg-sky-50 px-2.5 py-1 text-xs font-medium text-[#0F6CBD] dark:border-[#479EF5]/30 dark:bg-sky-950/40 dark:text-[#479EF5]"
                      >
                        {em}
                        <button
                          type="button"
                          onClick={() =>
                            setShareRecipients((prev) => prev.filter((x) => x !== em))
                          }
                          className="rounded p-0.5 hover:bg-sky-200/60 dark:hover:bg-sky-900"
                          title={`Rimuovi ${em}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Directory / Contacts quick selector */}
              {filteredContactsForShare.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Rubrica &amp; Colleghi Zeno
                  </div>
                  <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {filteredContactsForShare.map((c) => {
                      const clean = normalizeEmailKey(c.email);
                      const selected = shareRecipients.includes(clean);
                      const status = presenceByEmail[clean] || 'offline';
                      const pMeta = PRESENCE_META[status];
                      return (
                        <button
                          key={clean}
                          type="button"
                          onClick={() => handleToggleRecipientEmail(clean)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-sky-50/80 dark:bg-sky-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: pMeta.dotColor }}
                              title={pMeta.label}
                            />
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-slate-900 dark:text-white">
                                {c.name || clean}
                              </div>
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {clean}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                              selected
                                ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50">
              {(modalTargetNote.sharedWithEmails?.length || 0) > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleSaveSharing([])}
                  disabled={shareSaving}
                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400"
                >
                  Rendi privata
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">
                  I destinatari vedranno e potranno modificare la nota su Zeno.
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShareNoteId(null)}
                  disabled={shareSaving}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSharing()}
                  disabled={shareSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {shareSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Salva condivisione
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
