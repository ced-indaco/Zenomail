import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  CheckSquare,
  Circle,
  ListChecks,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  createTask,
  deleteTask,
  listTaskLists,
  listTasks,
  updateTask,
  WorkspaceTask,
  WorkspaceTaskList,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { ConfirmDialog } from './ConfirmDialog';

interface TasksViewProps {
  token: string;
  isMobile?: boolean;
  refreshTrigger?: number;
  focusNewTaskNonce?: number;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const TasksView: React.FC<TasksViewProps> = ({
  token,
  isMobile = false,
  refreshTrigger = 0,
  focusNewTaskNonce = 0,
  onAuthExpired,
  onNotify,
}) => {
  const [lists, setLists] = useState<WorkspaceTaskList[]>([]);
  const [activeListId, setActiveListId] = useState<string>('');
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('active');
  const [loading, setLoading] = useState(true);

  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const newTitleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusNewTaskNonce) return;
    const frame = window.requestAnimationFrame(() => {
      newTitleInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusNewTaskNonce]);

  // Checklist sub-items UI state keyed by parent task ID
  const [subItemDrafts, setSubItemDrafts] = useState<Record<string, string>>({});
  const [openChecklistTaskIds, setOpenChecklistTaskIds] = useState<Record<string, boolean>>({});
  const [editingTask, setEditingTask] = useState<WorkspaceTask | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDue, setEditDue] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<'needsAction' | 'completed'>('needsAction');
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{
    task: WorkspaceTask;
    isSubItem: boolean;
  } | null>(null);
  const [mutating, setMutating] = useState(false);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const taskLists = await listTaskLists(token);
      setLists(taskLists);
      const listId = activeListId || taskLists[0]?.id || '@default';
      if (!activeListId && taskLists[0]?.id) setActiveListId(taskLists[0].id);
      const items = await listTasks(token, listId);
      setTasks(items);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore caricamento attività.', 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [token, activeListId, onAuthExpired, onNotify]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks, refreshTrigger]);

  const subtasksByParent = useMemo(() => {
    const map: Record<string, WorkspaceTask[]> = {};
    for (const item of tasks) {
      if (!item.parent) continue;
      if (!map[item.parent]) map[item.parent] = [];
      map[item.parent].push(item);
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => (a.position || '').localeCompare(b.position || ''));
    }
    return map;
  }, [tasks]);

  const filteredTopLevelTasks = useMemo(() => {
    return tasks
      .filter((t) => !t.parent)
      .filter((t) => {
        if (filter === 'active') return t.status !== 'completed';
        if (filter === 'completed') return t.status === 'completed';
        return true;
      })
      .sort((a, b) => (a.position || '').localeCompare(b.position || ''));
  }, [tasks, filter]);

  const handleCreateTaskNow = async () => {
    if (mutating || !newTitle.trim()) return;
    const listId = activeListId || '@default';
    setMutating(true);
    try {
      await createTask(token, listId, {
        title: newTitle.trim(),
        notes: newNotes.trim() || undefined,
        due: newDue || undefined,
      });
      onNotify('Attività creata in Google Tasks.', 'success');
      setNewTitle('');
      setNewDue('');
      setNewNotes('');
      await loadTasks();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore Google Tasks.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleAddChecklistItem = async (parentTaskId: string) => {
    const title = (subItemDrafts[parentTaskId] || '').trim();
    if (mutating || !title) return;
    const listId = activeListId || '@default';
    setMutating(true);
    try {
      const created = await createTask(token, listId, {
        title,
        parent: parentTaskId,
      });
      setSubItemDrafts((prev) => ({ ...prev, [parentTaskId]: '' }));
      setOpenChecklistTaskIds((prev) => ({ ...prev, [parentTaskId]: true }));
      setTasks((prev) => [...prev, created]);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile aggiungere voce alla checklist.',
          'error'
        );
      }
    } finally {
      setMutating(false);
    }
  };

  const handleToggleTaskNow = async (task: WorkspaceTask, isSubItem = false) => {
    if (mutating) return;
    const listId = activeListId || '@default';
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setTasks((prev) =>
      prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item))
    );
    setMutating(true);
    try {
      await updateTask(token, listId, task.id, { status: nextStatus });
      if (!isSubItem) {
        onNotify(
          nextStatus === 'completed' ? 'Attività completata.' : 'Attività riaperta.',
          'success'
        );
      }
      await loadTasks();
    } catch (err) {
      setTasks((prev) =>
        prev.map((item) => (item.id === task.id ? { ...item, status: task.status } : item))
      );
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore Google Tasks.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const openEditTaskModal = (task: WorkspaceTask) => {
    setEditingTask(task);
    setEditTitle(task.title || '');
    setEditNotes(task.notes || '');
    setEditDue(task.due ? task.due.slice(0, 10) : '');
    setEditStatus(task.status);
  };

  const handleSaveTaskEdit = async () => {
    if (mutating || !editingTask || !editTitle.trim()) return;
    const listId = activeListId || '@default';
    setMutating(true);
    try {
      const updated = await updateTask(token, listId, editingTask.id, {
        title: editTitle.trim(),
        notes: editNotes.trim(),
        status: editStatus,
        ...(editingTask.parent ? {} : { due: editDue.trim() ? editDue.trim() : null }),
      });
      setTasks((prev) =>
        prev.map((item) => (item.id === editingTask.id ? { ...item, ...updated } : item))
      );
      setEditingTask(null);
      onNotify(
        editingTask.parent ? 'Voce checklist aggiornata.' : 'Attività aggiornata in Google Tasks.',
        'success'
      );
      await loadTasks();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore aggiornamento attività.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDeleteTask = async () => {
    if (mutating || !confirmDeleteTarget) return;
    const { task, isSubItem } = confirmDeleteTarget;
    const listId = activeListId || '@default';
    setMutating(true);
    try {
      await deleteTask(token, listId, task.id);
      setTasks((prev) =>
        prev.filter((item) => item.id !== task.id && item.parent !== task.id)
      );
      setConfirmDeleteTarget(null);
      if (!isSubItem) {
        onNotify('Attività eliminata da Google Tasks.', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore Google Tasks.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
          isMobile ? 'px-3 py-2' : 'gap-3 px-4 py-2.5'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!isMobile && (
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Attività & To Do (Google Tasks)
            </span>
          )}
          <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {[
              { id: 'active' as const, label: isMobile ? 'Da fare' : 'Da completare' },
              { id: 'completed' as const, label: 'Completate' },
              { id: 'all' as const, label: 'Tutte' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3 sm:py-1 ${
                  filter === item.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadTasks()}
          disabled={loading}
          className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 ${
            isMobile ? 'h-9 px-2.5' : 'px-3 py-1.5'
          }`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {!isMobile && <span>Sincronizza</span>}
        </button>
      </div>

      {/* Mobile Horizontal Scrollable Task Lists Chips */}
      {isMobile && lists.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          {lists.map((list) => {
            const active = list.id === activeListId;
            return (
              <button
                key={list.id}
                type="button"
                onClick={() => setActiveListId(list.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <ListTodo className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[160px] truncate">{list.title}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Lists Sidebar (Desktop) */}
        {!isMobile && (
          <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:block">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Elenchi attività
            </h3>
            <div className="mt-3 space-y-1">
              {lists.map((list) => {
                const active = list.id === activeListId;
                return (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => setActiveListId(list.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <ListTodo className="h-4 w-4 shrink-0" />
                    <span className="truncate">{list.title}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Tasks List + Add Form */}
        <div className={`zeno-scroll flex-1 overflow-y-auto ${isMobile ? 'p-3 pb-6' : 'p-6'}`}>
          <div className="mx-auto max-w-3xl space-y-4 sm:space-y-5">
            {/* Quick Add Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  ref={newTitleInputRef}
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateTaskNow();
                  }}
                  placeholder="Aggiungi una nuova attività..."
                  className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="date"
                  value={newDue}
                  onChange={(e) => setNewDue(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                />
                <button
                  type="button"
                  disabled={mutating || !newTitle.trim()}
                  onClick={() => void handleCreateTaskNow()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  Aggiungi
                </button>
              </div>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Note opzionali..."
                className="mt-2 w-full rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-800 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200"
              />
            </div>

            {/* Tasks Rows */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              {loading && filteredTopLevelTasks.length === 0 ? (
                <div className="space-y-2 p-4">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-12 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                    />
                  ))}
                </div>
              ) : filteredTopLevelTasks.length === 0 ? (
                <div className="px-6 py-14 text-center">
                  <CheckCircle2 className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-700" />
                  <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Nessuna attività in questa vista
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Puoi creare un’attività qui sopra oppure direttamente da qualsiasi email ricevuta.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredTopLevelTasks.map((t) => {
                    const completed = t.status === 'completed';
                    const checklist = subtasksByParent[t.id] || [];
                    const completedSubCount = checklist.filter(
                      (s) => s.status === 'completed'
                    ).length;
                    const showChecklistEditor =
                      Boolean(openChecklistTaskIds[t.id]) || checklist.length > 0;

                    return (
                      <div
                        key={t.id}
                        className="px-4 py-3.5 transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => void handleToggleTaskNow(t)}
                              className="mt-0.5 text-slate-400 hover:text-[#0F6CBD] disabled:opacity-50 dark:hover:text-[#479EF5]"
                              title={completed ? 'Segna come da completare' : 'Segna come completata'}
                            >
                              {completed ? (
                                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Circle className="h-5 w-5" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p
                                  className={`text-sm font-medium ${
                                    completed
                                      ? 'text-slate-400 line-through'
                                      : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {t.title}
                                </p>
                                {checklist.length > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                                    <ListChecks className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                                    {completedSubCount}/{checklist.length}
                                  </span>
                                )}
                              </div>
                              {t.notes && (
                                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                  {t.notes}
                                </p>
                              )}
                              {t.due && (
                                <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 tabular-nums dark:text-amber-400">
                                  <Calendar className="h-3 w-3" />
                                  Scadenza: {new Date(t.due).toLocaleDateString('it-IT')}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => openEditTaskModal(t)}
                              className="rounded p-1.5 text-slate-400 hover:bg-sky-50 hover:text-[#0F6CBD] disabled:opacity-50 dark:hover:bg-sky-950/40 dark:hover:text-[#479EF5]"
                              title="Modifica attività"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOpenChecklistTaskIds((prev) => ({
                                  ...prev,
                                  [t.id]: !prev[t.id],
                                }))
                              }
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                                showChecklistEditor
                                  ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                              }`}
                              title="Aggiungi o gestisci elenco spuntabile"
                            >
                              <ListChecks className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Checklist</span>
                            </button>
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => setConfirmDeleteTarget({ task: t, isSubItem: false })}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              title="Elimina attività"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {/* Inline Checkable Sub-List */}
                        {showChecklistEditor && (
                          <div className="ml-8 mt-2.5 space-y-1.5 border-l-2 border-slate-200 pl-3 dark:border-slate-700">
                            {checklist.map((sub) => {
                              const subDone = sub.status === 'completed';
                              return (
                                <div
                                  key={sub.id}
                                  className="group/sub flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
                                >
                                  <button
                                    type="button"
                                    disabled={mutating}
                                    onClick={() => void handleToggleTaskNow(sub, true)}
                                    className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:opacity-60"
                                  >
                                    {subDone ? (
                                      <CheckSquare className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <Square className="h-4 w-4 shrink-0 text-slate-400 hover:text-[#0F6CBD]" />
                                    )}
                                    <span
                                      className={`truncate text-xs ${
                                        subDone
                                          ? 'text-slate-400 line-through'
                                          : 'text-slate-700 dark:text-slate-200'
                                      }`}
                                    >
                                      {sub.title}
                                    </span>
                                  </button>
                                  <div
                                    className={`flex shrink-0 items-center gap-0.5 ${
                                      isMobile
                                        ? 'opacity-100'
                                        : 'opacity-0 transition-opacity group-hover/sub:opacity-100'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      disabled={mutating}
                                      onClick={() => openEditTaskModal(sub)}
                                      className="rounded p-0.5 text-slate-400 hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                                      title="Modifica voce"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={mutating}
                                      onClick={() =>
                                        setConfirmDeleteTarget({ task: sub, isSubItem: true })
                                      }
                                      className="rounded p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                      title="Rimuovi voce"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}

                            <div className="flex items-center gap-1.5 pt-1">
                              <input
                                type="text"
                                value={subItemDrafts[t.id] || ''}
                                onChange={(e) =>
                                  setSubItemDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleAddChecklistItem(t.id);
                                  }
                                }}
                                placeholder="Aggiungi voce da spuntare..."
                                className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                disabled={mutating || !(subItemDrafts[t.id] || '').trim()}
                                onClick={() => void handleAddChecklistItem(t.id)}
                                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                              >
                                <Plus className="h-3 w-3" />
                                Aggiungi
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Edit Task Modal */}
      {editingTask && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 ${
            isMobile ? 'p-0' : 'p-3 sm:p-4'
          }`}
          onClick={(e) => {
            if (e.target === e.currentTarget && !mutating) setEditingTask(null);
          }}
        >
          <div
            className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 ${
              isMobile
                ? 'h-dvh-screen pt-safe pb-safe rounded-none border-0'
                : 'max-h-[calc(100vh-1.5rem)] max-w-lg rounded-xl border border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {editingTask.parent ? 'Modifica voce checklist' : 'Modifica attività'}
              </h3>
              <button
                type="button"
                disabled={mutating}
                onClick={() => setEditingTask(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Titolo
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && editTitle.trim()) {
                      e.preventDefault();
                      void handleSaveTaskEdit();
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {!editingTask.parent && (
                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Data di scadenza
                    </label>
                    {editDue && (
                      <button
                        type="button"
                        onClick={() => setEditDue('')}
                        className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400"
                      >
                        Rimuovi scadenza
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={editDue}
                    onChange={(e) => setEditDue(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Note
                </label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Dettagli o promemoria..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editStatus === 'completed'}
                  onChange={(e) =>
                    setEditStatus(e.target.checked ? 'completed' : 'needsAction')
                  }
                  className="h-4 w-4 rounded accent-[#0F6CBD]"
                />
                Segna come completata
              </label>
            </div>

            <div className="flex shrink-0 justify-end gap-2.5 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50">
              <button
                type="button"
                disabled={mutating}
                onClick={() => setEditingTask(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={!editTitle.trim() || mutating}
                onClick={() => void handleSaveTaskEdit()}
                className="rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                Salva modifiche
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title={
          confirmDeleteTarget?.isSubItem
            ? 'Rimuovere questa voce checklist?'
            : 'Eliminare questa attività?'
        }
        description={
          confirmDeleteTarget?.isSubItem
            ? 'La voce verrà eliminata definitivamente da Google Tasks.'
            : 'L’attività e le eventuali voci della checklist verranno eliminate definitivamente da Google Tasks.'
        }
        details={confirmDeleteTarget ? [confirmDeleteTarget.task.title] : undefined}
        confirmLabel="Elimina"
        variant="danger"
        loading={mutating}
        onConfirm={() => void handleConfirmDeleteTask()}
        onCancel={() => setConfirmDeleteTarget(null)}
      />
    </div>
  );
};
