import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Circle, ListTodo, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const TasksView: React.FC<TasksViewProps> = ({ token, onAuthExpired, onNotify }) => {
  const [lists, setLists] = useState<WorkspaceTaskList[]>([]);
  const [activeListId, setActiveListId] = useState<string>('');
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('active');
  const [loading, setLoading] = useState(true);

  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newNotes, setNewNotes] = useState('');

  const [pendingAction, setPendingAction] = useState<
    | { type: 'create' }
    | { type: 'toggle'; task: WorkspaceTask }
    | { type: 'delete'; task: WorkspaceTask }
    | null
  >(null);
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
    loadTasks();
  }, [loadTasks]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === 'active') return t.status !== 'completed';
      if (filter === 'completed') return t.status === 'completed';
      return true;
    });
  }, [tasks, filter]);

  const handleConfirm = async () => {
    if (!pendingAction) return;
    const listId = activeListId || '@default';
    setMutating(true);
    try {
      if (pendingAction.type === 'create') {
        await createTask(token, listId, {
          title: newTitle.trim(),
          notes: newNotes.trim() || undefined,
          due: newDue || undefined,
        });
        onNotify('Attività creata in Google Tasks.', 'success');
        setNewTitle('');
        setNewDue('');
        setNewNotes('');
      } else if (pendingAction.type === 'toggle') {
        const nextStatus =
          pendingAction.task.status === 'completed' ? 'needsAction' : 'completed';
        await updateTask(token, listId, pendingAction.task.id, { status: nextStatus });
        onNotify(
          nextStatus === 'completed' ? 'Attività completata.' : 'Attività riaperta.',
          'success'
        );
      } else if (pendingAction.type === 'delete') {
        await deleteTask(token, listId, pendingAction.task.id);
        onNotify('Attività eliminata da Google Tasks.', 'success');
      }
      setPendingAction(null);
      await loadTasks();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setPendingAction(null);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore Google Tasks.', 'error');
        setPendingAction(null);
      }
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Attività & To Do (Google Tasks)
          </span>
          <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {[
              { id: 'active' as const, label: 'Da completare' },
              { id: 'completed' as const, label: 'Completate' },
              { id: 'all' as const, label: 'Tutte' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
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
          onClick={loadTasks}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sincronizza
        </button>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Lists Sidebar */}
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

        {/* Tasks List + Add Form */}
        <div className="zeno-scroll flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {/* Quick Add Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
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
                  disabled={!newTitle.trim()}
                  onClick={() => setPendingAction({ type: 'create' })}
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
              {loading && filteredTasks.length === 0 ? (
                <div className="space-y-2 p-4">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
                  ))}
                </div>
              ) : filteredTasks.length === 0 ? (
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
                  {filteredTasks.map((t) => {
                    const completed = t.status === 'completed';
                    return (
                      <div
                        key={t.id}
                        className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <button
                            type="button"
                            onClick={() => setPendingAction({ type: 'toggle', task: t })}
                            className="mt-0.5 text-slate-400 hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                            title={completed ? 'Segna come da completare' : 'Segna come completata'}
                          >
                            {completed ? (
                              <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Circle className="h-5 w-5" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium ${
                                completed
                                  ? 'text-slate-400 line-through'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {t.title}
                            </p>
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
                        <button
                          type="button"
                          onClick={() => setPendingAction({ type: 'delete', task: t })}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          title="Elimina attività"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        variant={pendingAction?.type === 'delete' ? 'danger' : 'primary'}
        title={
          pendingAction?.type === 'create'
            ? 'Creare attività in Google Tasks?'
            : pendingAction?.type === 'delete'
            ? 'Eliminare questa attività?'
            : 'Aggiornare lo stato dell’attività?'
        }
        description={
          pendingAction?.type === 'create'
            ? 'L’attività verrà aggiunta al tuo elenco su Google Tasks.'
            : pendingAction?.type === 'delete'
            ? 'L’attività verrà eliminata definitivamente da Google Tasks.'
            : pendingAction?.task.status === 'completed'
            ? 'L’attività verrà riaperta come da completare.'
            : 'L’attività verrà contrassegnata come completata.'
        }
        details={
          pendingAction?.type === 'create'
            ? [newTitle]
            : pendingAction
            ? [pendingAction.task.title]
            : []
        }
        confirmLabel={pendingAction?.type === 'delete' ? 'Elimina' : 'Conferma'}
        loading={mutating}
        onConfirm={handleConfirm}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
};
