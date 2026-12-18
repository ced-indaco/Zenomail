import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  FolderKanban,
  FolderPlus,
  Loader2,
  Mail,
  Search,
  Workflow,
  X,
} from 'lucide-react';
import type { ThreadSummary } from '../lib/gmailApi';
import {
  addThreadToProject,
  caseMatchesThreadId,
  DEFAULT_LIFECYCLE_TEMPLATES,
  LIFECYCLE_COLOR_STYLES,
  LIFECYCLE_PRIORITY_META,
  transitionLifecycleStage,
  type ZenoEmailLifecycle,
  type ZenoLifecycleTemplate,
} from '../lib/lifecycleService';

interface AddToProjectModalProps {
  open: boolean;
  thread: ThreadSummary | null;
  projects: ZenoEmailLifecycle[];
  lifecycles?: ZenoEmailLifecycle[];
  templates?: ZenoLifecycleTemplate[];
  userEmail: string;
  onClose: () => void;
  onAdded: (projectId: string, projectName: string, summaryText: string) => void;
  onOpenProject: (projectId: string) => void;
  onCreateNewProject: (thread: ThreadSummary) => void;
  onCreateNewLifecycle?: (thread: ThreadSummary) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const AddToProjectModal: React.FC<AddToProjectModalProps> = ({
  open,
  thread,
  projects,
  lifecycles = [],
  templates = DEFAULT_LIFECYCLE_TEMPLATES,
  userEmail,
  onClose,
  onAdded,
  onOpenProject,
  onCreateNewProject,
  onCreateNewLifecycle,
  onNotify,
}) => {
  const [targetTab, setTargetTab] = useState<'project' | 'lifecycle'>('project');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedLifecycleId, setSelectedLifecycleId] = useState<string | null>(null);
  const [selectedStageId, setSelectedStageId] = useState<string>('');
  const [syncCaseStage, setSyncCaseStage] = useState<boolean>(false);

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

  const openLifecycles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lifecycles
      .filter((l) => l.recordKind !== 'project' && !l.isClosed)
      .filter((l) => {
        if (!q) return true;
        const hay = `${l.subject} ${l.counterpartyName} ${l.counterpartyEmail} ${l.templateName} ${l.stageLabel} ${l.projectRef} ${l.notes}`.toLowerCase();
        return hay.includes(q);
      });
  }, [lifecycles, search]);

  const templateMap = useMemo(() => {
    const m = new Map<string, ZenoLifecycleTemplate>();
    const pool = templates.length > 0 ? templates : DEFAULT_LIFECYCLE_TEMPLATES;
    pool.forEach((t) => m.set(t.id, t));
    return m;
  }, [templates]);

  const selectedLifecycle = useMemo(
    () => openLifecycles.find((l) => l.id === selectedLifecycleId) || null,
    [openLifecycles, selectedLifecycleId]
  );

  const selectedTemplate = useMemo(() => {
    if (!selectedLifecycle) return null;
    return (
      templateMap.get(selectedLifecycle.templateId) ||
      DEFAULT_LIFECYCLE_TEMPLATES.find((t) => t.id === selectedLifecycle.templateId) ||
      templates[0] ||
      DEFAULT_LIFECYCLE_TEMPLATES[0]
    );
  }, [selectedLifecycle, templateMap, templates]);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setBusyId(null);
    setSelectedLifecycleId(null);
    setSelectedStageId('');
    setSyncCaseStage(false);
    setTargetTab(
      projects.some((p) => p.recordKind === 'project' && !p.isClosed)
        ? 'project'
        : lifecycles.some((l) => l.recordKind !== 'project' && !l.isClosed)
        ? 'lifecycle'
        : 'project'
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyId) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedLifecycle) {
      setSelectedStageId('');
      return;
    }
    const stages = selectedTemplate?.stages || [];
    const currentExists = stages.some((s) => s.id === selectedLifecycle.stageId);
    setSelectedStageId(
      currentExists ? selectedLifecycle.stageId : stages[0]?.id || selectedLifecycle.stageId
    );
  }, [selectedLifecycle, selectedTemplate]);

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

  const handleConfirmAttachToLifecycle = async () => {
    if (!selectedLifecycle || busyId) return;
    if (caseMatchesThreadId(selectedLifecycle, thread.id)) {
      onOpenProject(selectedLifecycle.id);
      onClose();
      return;
    }
    const chosenStage =
      selectedTemplate?.stages.find((s) => s.id === selectedStageId) ||
      selectedTemplate?.stages[0];
    setBusyId(selectedLifecycle.id);
    try {
      const res = await addThreadToProject({
        project: selectedLifecycle,
        thread,
        selfEmail: userEmail,
        includeResources: true,
        stageId: chosenStage?.id || selectedLifecycle.stageId,
        stageLabel: chosenStage?.label || selectedLifecycle.stageLabel,
      });

      if (
        !res.alreadyLinked &&
        syncCaseStage &&
        chosenStage &&
        selectedTemplate &&
        chosenStage.id !== selectedLifecycle.stageId &&
        !chosenStage.isTerminal
      ) {
        await transitionLifecycleStage({
          item: selectedLifecycle,
          template: selectedTemplate,
          targetStageId: chosenStage.id,
        });
      }

      if (res.alreadyLinked) {
        onNotify(`Conversazione già collegata a “${selectedLifecycle.subject}”.`, 'success');
        onOpenProject(selectedLifecycle.id);
        onClose();
        return;
      }

      const stagePart = chosenStage ? ` · Fase: ${chosenStage.label}` : '';
      const extras: string[] = [];
      if (res.addedAttachments > 0) extras.push(`${res.addedAttachments} allegati`);
      if (res.addedDriveLinks > 0) extras.push(`${res.addedDriveLinks} link Drive`);
      const extraText = extras.length > 0 ? ` (+${extras.join(', ')})` : '';
      onAdded(
        selectedLifecycle.id,
        selectedLifecycle.subject,
        `Email collegata a “${selectedLifecycle.subject}”${stagePart}${extraText}`
      );
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile collegare l’email al Lifecycle.',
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
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {targetTab === 'project' ? (
                <FolderKanban className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              ) : (
                <Workflow className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              )}
              <h2
                id="add-to-prj-title"
                className="font-display text-base font-bold text-slate-900 dark:text-white"
              >
                Collega email a Progetto o Lifecycle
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

        {/* Target Kind Switcher */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={() => {
              setTargetTab('project');
              setSelectedLifecycleId(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              targetTab === 'project'
                ? 'bg-white text-[#0F6CBD] shadow-2xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#479EF5] dark:ring-slate-700'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            Progetti ({projects.filter((p) => p.recordKind === 'project' && !p.isClosed).length})
          </button>
          <button
            type="button"
            onClick={() => setTargetTab('lifecycle')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              targetTab === 'lifecycle'
                ? 'bg-white text-[#0F6CBD] shadow-2xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#479EF5] dark:ring-slate-700'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Workflow className="h-3.5 w-3.5" />
            Email Lifecycle ({lifecycles.filter((l) => l.recordKind !== 'project' && !l.isClosed).length})
          </button>
        </div>

        <div className="border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                targetTab === 'project'
                  ? 'Cerca tra i progetti aperti...'
                  : 'Cerca tra gli Email Lifecycle attivi...'
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="zeno-scroll flex-1 space-y-2 overflow-y-auto px-5 py-3">
          {targetTab === 'project' ? (
            openProjects.length === 0 ? (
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
            )
          ) : openLifecycles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-700">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {search.trim()
                  ? 'Nessun Email Lifecycle attivo corrisponde alla ricerca.'
                  : 'Non hai ancora Email Lifecycle attivi.'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Avvia un nuovo Email Lifecycle da questa conversazione oppure collega più email a una pratica esistente.
              </p>
            </div>
          ) : (
            openLifecycles.map((lc) => {
              const linked = caseMatchesThreadId(lc, thread.id);
              const isSelected = selectedLifecycleId === lc.id;
              const stStyle =
                LIFECYCLE_COLOR_STYLES[lc.stageColor] || LIFECYCLE_COLOR_STYLES.blue;
              const linkedCount = Math.max(
                1,
                new Set([
                  ...(lc.gmailThreadId && !lc.gmailThreadId.startsWith('none_')
                    ? [lc.gmailThreadId]
                    : []),
                  ...(lc.linkedThreadIds || []),
                ]).size
              );
              const stages = selectedTemplate?.stages || [];

              return (
                <div
                  key={lc.id}
                  className={`rounded-lg border transition-colors ${
                    linked
                      ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                      : isSelected
                      ? 'border-[#0F6CBD] bg-sky-50/50 dark:border-[#479EF5] dark:bg-sky-950/30'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                  }`}
                >
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => {
                      if (linked) {
                        onOpenProject(lc.id);
                        onClose();
                        return;
                      }
                      setSelectedLifecycleId(isSelected ? null : lc.id);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${stStyle.dot}`} />
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {lc.subject}
                        </span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 truncate pl-4 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{lc.templateName}</span>
                        <span>·</span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {lc.stageLabel}
                        </span>
                        {lc.counterpartyName && <span>· {lc.counterpartyName}</span>}
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Mail className="h-2.5 w-2.5" />
                          {linkedCount}
                        </span>
                      </p>
                    </div>
                    <div className="shrink-0">
                      {linked ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Apri
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                            isSelected
                              ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {isSelected ? 'Selezionato' : 'Scegli fase'}
                        </span>
                      )}
                    </div>
                  </button>

                  {isSelected && !linked && (
                    <div className="border-t border-sky-200/80 px-3.5 py-3 dark:border-sky-900/60">
                      <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        In quale fase o stadio posizionare questa email?
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {stages.map((st, idx) => {
                          const c = LIFECYCLE_COLOR_STYLES[st.color] || LIFECYCLE_COLOR_STYLES.blue;
                          const picked = selectedStageId === st.id;
                          return (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => setSelectedStageId(st.id)}
                              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                                picked
                                  ? `${c.softBg} ${c.softBorder} ${c.softText} font-bold ring-1 ring-[#0F6CBD]/30`
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              <span className={`h-2 w-2 shrink-0 rounded-full ${c.dot}`} />
                              <span className="truncate">
                                {idx + 1}. {st.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {stages.find((s) => s.id === selectedStageId) &&
                        !stages.find((s) => s.id === selectedStageId)?.isTerminal &&
                        selectedStageId !== lc.stageId && (
                          <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={syncCaseStage}
                              onChange={(e) => setSyncCaseStage(e.target.checked)}
                              className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                            />
                            <span>Sposta anche la pratica in questa fase</span>
                          </label>
                        )}

                      <div className="mt-3 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedLifecycleId(null)}
                          disabled={Boolean(busyId)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          Annulla
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConfirmAttachToLifecycle()}
                          disabled={Boolean(busyId)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F6CBD] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
                        >
                          {busyId === lc.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          Collega in questa fase
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          {targetTab === 'lifecycle' && onCreateNewLifecycle ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateNewLifecycle(thread);
              }}
              disabled={Boolean(busyId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Workflow className="h-3.5 w-3.5" />
              Nuovo Email Lifecycle
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateNewProject(thread);
              }}
              disabled={Boolean(busyId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Nuovo progetto con questa email
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyId)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
};
