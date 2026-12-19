import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FolderKanban,
  Loader2,
  Lock,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { WorkspaceContact } from '../lib/workspaceApis';
import {
  isInternalWorkspaceDomain,
  normalizeEmailKey,
} from '../lib/presenceService';
import {
  updateProjectSharing,
  type ZenoEmailLifecycle,
} from '../lib/lifecycleService';
import { UserAvatar } from './UserAvatar';

interface ShareProjectModalProps {
  open: boolean;
  project: ZenoEmailLifecycle | null;
  userEmail: string;
  userName: string;
  contacts: WorkspaceContact[];
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ShareProjectModal: React.FC<ShareProjectModalProps> = ({
  open,
  project,
  userEmail,
  userName,
  contacts,
  onClose,
  onNotify,
}) => {
  const [searchText, setSearchText] = useState('');
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cleanSelfEmail = normalizeEmailKey(userEmail || project?.ownerEmail || '');

  useEffect(() => {
    if (!open || !project) return;
    const ownerEmail = normalizeEmailKey(project.ownerEmail || cleanSelfEmail);
    const initial = (project.sharedWith || [])
      .map((p) => normalizeEmailKey(p.email))
      .filter((em) => em && em !== ownerEmail);
    setSelectedEmails(Array.from(new Set(initial)));
    setSearchText('');
    setSaving(false);
    setErrorMsg(null);
  }, [open, project, cleanSelfEmail]);

  const nameByEmail = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of project?.sharedWith || []) {
      const em = normalizeEmailKey(p.email);
      if (em && p.displayName) map.set(em, p.displayName);
    }
    for (const c of contacts) {
      const em = normalizeEmailKey(c.email || '');
      if (em && c.name?.trim()) map.set(em, c.name.trim());
    }
    return map;
  }, [project?.sharedWith, contacts]);

  const directorySuggestions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const seen = new Set<string>();
    const list: { email: string; name: string; org?: string; isInternal: boolean }[] = [];

    for (const c of contacts) {
      const em = normalizeEmailKey(c.email || '');
      if (!em || em === cleanSelfEmail || seen.has(em) || selectedEmails.includes(em)) continue;
      seen.add(em);
      const isInternal = isInternalWorkspaceDomain(em);
      if (q) {
        const hay = `${c.name || ''} ${em} ${c.organization || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      } else if (!isInternal) {
        continue;
      }
      list.push({
        email: em,
        name: c.name || em.split('@')[0],
        org: c.organization,
        isInternal,
      });
    }

    return list
      .sort((a, b) => {
        if (a.isInternal !== b.isInternal) return a.isInternal ? -1 : 1;
        return a.name.localeCompare(b.name, 'it');
      })
      .slice(0, 12);
  }, [contacts, searchText, cleanSelfEmail, selectedEmails]);

  const canAddTypedEmail = useMemo(() => {
    const clean = normalizeEmailKey(searchText);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
    if (clean === cleanSelfEmail || selectedEmails.includes(clean)) return false;
    return true;
  }, [searchText, cleanSelfEmail, selectedEmails]);

  const addTeammate = (email: string) => {
    const clean = normalizeEmailKey(email);
    if (!clean || clean === cleanSelfEmail || selectedEmails.includes(clean)) return;
    setSelectedEmails((prev) => [...prev, clean].slice(0, 24));
    setSearchText('');
    setErrorMsg(null);
  };

  const removeTeammate = (email: string) => {
    setSelectedEmails((prev) => prev.filter((e) => e !== email));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || saving) return;

    const pendingTyped = canAddTypedEmail ? [normalizeEmailKey(searchText)] : [];
    const finalTargets = Array.from(new Set([...selectedEmails, ...pendingTyped]));

    setSaving(true);
    setErrorMsg(null);
    try {
      await updateProjectSharing({
        project,
        teammateEmails: finalTargets,
        contacts,
        ownerDisplayName: userName,
      });
      onNotify(
        finalTargets.length > 0
          ? `Progetto condiviso con ${finalTargets.length} ${finalTargets.length === 1 ? 'collega' : 'colleghi'}.`
          : 'Condivisione rimossa: il progetto ora è privato.',
        'success'
      );
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error && err.message?.trim()
          ? err.message.trim()
          : 'Impossibile aggiornare la condivisione del progetto.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !project) return null;

  const wasPreviouslyShared = (project.sharedWith || []).some(
    (p) => normalizeEmailKey(p.email) !== normalizeEmailKey(project.ownerEmail || cleanSelfEmail)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Condividi progetto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h2 className="font-display truncate text-base font-bold text-slate-900 dark:text-white">
                Condividi progetto
              </h2>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              Scheda, note, timeline e collegamenti si aggiornano live per tutti gli invitati.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5">
          {/* Project Summary */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="truncate">{project.subject}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Le email collegate sono visibili ai colleghi come anteprima nel progetto. Per i file Google Drive collegati, verifica che abbiano i permessi di condivisione su Drive.
            </p>
          </div>

          {/* Selected collaborators */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Colleghi con accesso ({selectedEmails.length}/24)
            </label>

            {selectedEmails.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedEmails.map((em) => {
                  const display = nameByEmail.get(em) || em.split('@')[0];
                  return (
                    <span
                      key={em}
                      className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 py-1 pl-1.5 pr-2 text-xs font-medium text-slate-800 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-slate-100"
                    >
                      <UserAvatar name={display} email={em} size="xs" />
                      <span className="max-w-[160px] truncate">{display}</span>
                      <button
                        type="button"
                        onClick={() => removeTeammate(em)}
                        className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200/80 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400"
                        title={`Rimuovi ${display}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                Nessun collega selezionato: il progetto resterà privato (visibile solo a te).
              </p>
            )}

            {/* Search / add input */}
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canAddTypedEmail) {
                    e.preventDefault();
                    addTeammate(searchText);
                  }
                }}
                placeholder="Cerca collega per nome o inserisci email..."
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {canAddTypedEmail && (
              <button
                type="button"
                onClick={() => addTeammate(searchText)}
                className="mt-2 inline-flex w-full items-center gap-2 rounded-lg border border-dashed border-sky-300 bg-sky-50/70 px-3 py-2 text-left text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100/70 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
              >
                <UserPlus className="h-3.5 w-3.5 shrink-0" />
                <span>Aggiungi «{normalizeEmailKey(searchText)}»</span>
              </button>
            )}

            {directorySuggestions.length > 0 && (
              <div className="mt-2 max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {directorySuggestions.map((person) => (
                  <button
                    key={person.email}
                    type="button"
                    onClick={() => addTeammate(person.email)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar name={person.name} email={person.email} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {person.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {person.email}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[#0F6CBD] dark:text-[#479EF5]">
                      {person.isInternal ? 'Aggiungi' : 'Esterno'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            {wasPreviouslyShared && selectedEmails.length > 0 ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setSelectedEmails([])}
                className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
              >
                Rimuovi tutti
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {saving
                  ? 'Salvataggio...'
                  : selectedEmails.length > 0 || canAddTypedEmail
                  ? 'Salva condivisione'
                  : wasPreviouslyShared
                  ? 'Rendi privato'
                  : 'Chiudi senza condividere'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
