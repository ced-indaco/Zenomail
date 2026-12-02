import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mail,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
} from 'lucide-react';
import {
  loadZenoNotesFromDrive,
  NoteColor,
  saveZenoNotesToDrive,
  ZenoNote,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { ConfirmDialog } from './ConfirmDialog';

interface NotesViewProps {
  token: string;
  onComposeFromNote: (subject: string, bodyText: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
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

export const NotesView: React.FC<NotesViewProps> = ({
  token,
  onComposeFromNote,
  onAuthExpired,
  onNotify,
}) => {
  const [notes, setNotes] = useState<ZenoNote[]>([]);
  const [driveFileId, setDriveFileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');
  const [pendingDelete, setPendingDelete] = useState<ZenoNote | null>(null);
  const [deleting, setDeleting] = useState(false);

  const saveTimerRef = useRef<number | null>(null);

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
    loadNotes();
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [loadNotes]);

  const scheduleAutoSave = (nextNotes: ZenoNote[]) => {
    setDirty(true);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistNotes(nextNotes);
    }, 900);
  };

  const handleCreateNote = () => {
    const created: ZenoNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: '',
      content: '',
      color: 'amber',
      pinned: false,
      updatedAt: Date.now(),
    };
    const next = [created, ...notes];
    setNotes(next);
    scheduleAutoSave(next);
  };

  const handleUpdateNote = (id: string, patch: Partial<ZenoNote>, immediate = false) => {
    const next = notes.map((n) =>
      n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n
    );
    setNotes(next);
    if (immediate) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      void persistNotes(next);
    } else {
      scheduleAutoSave(next);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const next = notes.filter((n) => n.id !== pendingDelete.id);
      setNotes(next);
      await persistNotes(next);
      setPendingDelete(null);
      onNotify('Nota eliminata.', 'success');
    } finally {
      setDeleting(false);
    }
  };

  const visibleNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...notes]
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [notes, search]);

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
                Salvataggio su Google Drive...
              </>
            ) : dirty ? (
              'Modifiche in attesa di salvataggio...'
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Sincronizzato su Google Drive (zeno-notes.json)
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
        ) : visibleNotes.length === 0 ? (
          <div className="mx-auto mt-10 max-w-md rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
            <StickyNote className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-700" />
            <h3 className="mt-3 font-display text-base font-bold text-slate-900 dark:text-white">
              {search ? 'Nessuna nota corrispondente' : 'Le tue Note rapide aziendali'}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {search
                ? 'Prova a modificare la parola chiave cercata.'
                : 'Annota appunti telefonici, promemoria o bozze veloci: vengono salvati automaticamente sul tuo Google Drive e sincronizzati tra dispositivi.'}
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
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleNotes.map((note) => {
              const style = NOTE_STYLES[note.color] || NOTE_STYLES.amber;
              return (
                <div
                  key={note.id}
                  className={`flex flex-col rounded-xl border border-t-4 border-slate-200 shadow-sm transition-shadow hover:shadow-md dark:border-slate-800 ${style.borderTop} ${style.cardBg}`}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-3.5 py-2 dark:border-slate-800">
                    <input
                      type="text"
                      value={note.title}
                      onChange={(e) => handleUpdateNote(note.id, { title: e.target.value })}
                      placeholder="Titolo nota..."
                      className="min-w-0 flex-1 bg-transparent font-display text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-white"
                    />
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleUpdateNote(note.id, { pinned: !note.pinned }, true)}
                        className={`rounded p-1 transition-colors ${
                          note.pinned
                            ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                        title={note.pinned ? 'Rimuovi fissaggio in alto' : 'Fissa in alto'}
                      >
                        {note.pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(note)}
                        className="rounded p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Elimina nota"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={7}
                    value={note.content}
                    onChange={(e) => handleUpdateNote(note.id, { content: e.target.value })}
                    placeholder="Scrivi qui il tuo appunto..."
                    className="zeno-scroll w-full flex-1 resize-none bg-transparent p-3.5 text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-200 sm:text-sm"
                  />

                  <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 px-3.5 py-2 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      {(Object.keys(NOTE_STYLES) as NoteColor[]).map((cKey) => (
                        <button
                          key={cKey}
                          type="button"
                          onClick={() => handleUpdateNote(note.id, { color: cKey }, true)}
                          className={`h-3.5 w-3.5 rounded-full transition-transform ${
                            NOTE_STYLES[cKey].dot
                          } ${
                            note.color === cKey
                              ? 'scale-110 ring-2 ring-slate-700 ring-offset-1 dark:ring-white'
                              : 'opacity-65 hover:opacity-100'
                          }`}
                          title={NOTE_STYLES[cKey].label}
                        />
                      ))}
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
                        {new Date(note.updatedAt).toLocaleString('it-IT', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onComposeFromNote(
                          note.title.trim() || 'Appunto da Note rapide',
                          note.content
                        )
                      }
                      disabled={!note.title.trim() && !note.content.trim()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F6CBD] hover:text-[#0F6CBD] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      title="Invia questa nota come email"
                    >
                      <Mail className="h-3 w-3" />
                      Email
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        variant="danger"
        title="Eliminare questa nota?"
        description="La nota verrà rimossa dal file sincronizzato su Google Drive."
        details={[pendingDelete?.title || '(Nota senza titolo)']}
        confirmLabel="Elimina nota"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
