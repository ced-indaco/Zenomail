import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  FolderKanban,
  FolderPlus,
  Loader2,
  Mail,
  Search,
  X,
} from 'lucide-react';
import type { ThreadSummary } from '../lib/gmailApi';
import {
  addThreadToProject,
  caseMatchesThreadId,
  LIFECYCLE_PRIORITY_META,
  type ZenoEmailLifecycle,
} from '../lib/lifecycleService';

interface AddToProjectModalProps {
  open: boolean;
  thread: ThreadSummary | null;
  projects: ZenoEmailLifecycle[];
  userEmail: string;
  onClose: () => void;
  onAdded: (projectId: string, projectName: string, summaryText: string) => void;
  onOpenProject: (projectId: string) => void;
  onCreateNewProject: (thread: ThreadSummary) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const AddToProjectModal: React.FC<AddToProjectModalProps> = ({
  open,
  thread,
  projects,
  userEmail,
  onClose,
  onAdded,
  onOpenProject,
  onCreateNewProject,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setBusyId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyId) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busyId, onClose]);

  const openProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects
      .filter((p) => p.recordKind === 'project' && !p.isClosed)
      .filter((p) => {
        if (!q) return true;
        const hay = `${p.subject} ${p.counterpartyName} ${p.projectRef} ${p.notes}`.toLowerCase();
        return hay.includes(q);
      });
  }, [projects, search]);

  if (!open || !thread) return null;

  const handlePickProject = async (project: ZenoEmailLifecycle) => {
    if (busyId) return;
    if (caseMatchesThreadId(project, thread.id)) {
      onOpenProject(project.id);
      onClose();
      return;
    }
    setBusyId(project.id);
    try {
      const res = await addThreadToProject({
        project,
        thread,
        selfEmail: userEmail,
        includeResources: true,
      });
      if (res.alreadyLinked) {
        onNotify(`Conversazione già presente in “${project.subject}”.`, 'success');
        onOpenProject(project.id);
        onClose();
        return;
      }
      const extras: string[] = [];
      if (res.addedAttachments > 0) extras.push(`${res.addedAttachments} allegati`);
      if (res.addedDriveLinks > 0) extras.push(`${res.addedDriveLinks} link Drive`);
      if (res.addedContacts > 0) extras.push(`${res.addedContacts} contatti`);
      const summaryText =
        extras.length > 0
          ? `Aggiunta a “${project.subject}” (+${extras.join(', ')})`
          : `Conversazione aggiunta a “${project.subject}”`;
      onAdded(project.id, project.subject, summaryText);
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile collegare l’email al progetto.',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-to-prj-title"
      className="fixed inset-0 z-[142] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={() => {
        if (!busyId) onClose();
      }}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h2
                id="add-to-prj-title"
                className="font-display text-base font-bold text-slate-900 dark:text-white"
              >
                Aggiungi a progetto
              </h2>
            </div>
            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {thread.lastMessage.subject || '(senza oggetto)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyId)}
            aria-label="Chiudi"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca tra i progetti aperti..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="zeno-scroll flex-1 space-y-2 overflow-y-auto px-5 py-3">
          {openProjects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-700">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {search.trim()
                  ? 'Nessun progetto aperto corrisponde alla ricerca.'
                  : 'Non hai ancora progetti aperti.'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Crea un nuovo progetto a partire da questa conversazione: collegherà in automatico email, allegati, link Drive e partecipanti.
              </p>
            </div>
          ) : (
            openProjects.map((prj) => {
              const linked = caseMatchesThreadId(prj, thread.id);
              const prio = LIFECYCLE_PRIORITY_META[prj.priority];
              const isBusy = busyId === prj.id;
              return (
                <button
                  key={prj.id}
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void handlePickProject(prj)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    linked
                      ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                      : 'border-slate-200 bg-white hover:border-[#0F6CBD] hover:bg-sky-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-[#479EF5] dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${prio.dot}`} />
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {prj.subject}
                      </span>
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 truncate pl-4 text-[11px] text-slate-500 dark:text-slate-400">
                      {prj.counterpartyName && <span>{prj.counterpartyName}</span>}
                      {prj.projectRef && <span className="font-mono">{prj.projectRef}</span>}
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Mail className="h-2.5 w-2.5" />
                        {prj.linkedThreadIds.length}
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0">
                    {isBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#0F6CBD]" />
                    ) : linked ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Apri
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        Collega
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateNewProject(thread);
            }}
            disabled={Boolean(busyId)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nuovo progetto con questa email
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyId)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
};
