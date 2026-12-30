import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Circle,
  ExternalLink,
  Filter,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Video,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  createTask,
  listCalendars,
  listEvents,
  listTaskLists,
  listTasks,
  resolveEventAccentColor,
  updateTask,
  WorkspaceCalendar,
  WorkspaceEvent,
  WorkspaceTask,
} from '../lib/workspaceApis';
import { parseDraggedMail, ZENO_MAIL_MIME } from '../lib/zenoDragDrop';

interface MyDayPanelProps {
  token: string;
  isMobile?: boolean;
  onClose: () => void;
  onOpenCalendar: () => void;
  onOpenTasks: () => void;
  onScheduleFromEmail: (
    summary: string,
    description: string,
    attendees: string,
    extra?: { startDateTime?: string; endDateTime?: string; location?: string }
  ) => void;
  onMeetCallStarted?: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function getTodayDateKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function formatEventTimeRange(ev: WorkspaceEvent): string {
  if (ev.start?.date && !ev.start?.dateTime) return 'Tutto il giorno';
  if (!ev.start?.dateTime) return '—';
  const start = new Date(ev.start.dateTime);
  const startStr = start.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (!ev.end?.dateTime) return startStr;
  const end = new Date(ev.end.dateTime);
  const endStr = end.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `${startStr} – ${endStr}`;
}

const CALENDAR_STATE_STORAGE_PREFIX = 'zeno_cal_state_v1:';
const CALENDAR_SELECTION_SYNC_EVENT = 'zeno:calendar-selection-changed';

function getCalendarStateStorageKey(accountKey: string): string {
  const safe = (accountKey || 'default').trim().toLowerCase() || 'default';
  return `${CALENDAR_STATE_STORAGE_PREFIX}${encodeURIComponent(safe)}`;
}

function getCalendarAccountKey(calList: WorkspaceCalendar[]): string {
  const primary = calList.find((c) => c.primary)?.id?.trim().toLowerCase();
  if (primary) return primary;
  return 'default';
}

function isHolidayCalendar(cal?: WorkspaceCalendar | null): boolean {
  if (!cal) return false;
  const id = (cal.id || '').toLowerCase();
  const summary = (cal.summary || '').toLowerCase();
  return (
    id.includes('#holiday@') ||
    id.includes('holiday@group.v.calendar.google.com') ||
    /\bfestivit[aà]\b|\bholiday(?:s)?\b|\bgiorni festivi\b|\bfeste\b/i.test(summary)
  );
}

function haveSameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((id) => setA.has(id));
}

function readPersistedSelectedCalIds(accountKey: string): string[] | null {
  try {
    const raw = localStorage.getItem(getCalendarStateStorageKey(accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { selectedCalIds?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.selectedCalIds)) {
      return null;
    }
    return parsed.selectedCalIds.filter((id): id is string => typeof id === 'string');
  } catch {
    return null;
  }
}

function writePersistedSelectedCalIds(accountKey: string, selectedCalIds: string[]): void {
  const storageKey = getCalendarStateStorageKey(accountKey);
  try {
    const raw = localStorage.getItem(storageKey);
    const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const safeExisting = existing && typeof existing === 'object' ? existing : {};
    localStorage.setItem(storageKey, JSON.stringify({ ...safeExisting, selectedCalIds }));
  } catch {
    // ignore storage quota/privacy errors
  }
  try {
    window.dispatchEvent(
      new CustomEvent(CALENDAR_SELECTION_SYNC_EVENT, {
        detail: { storageKey, selectedCalIds },
      })
    );
  } catch {
    // ignore environments without CustomEvent support
  }
}

export const MyDayPanel: React.FC<MyDayPanelProps> = ({
  token,
  isMobile = false,
  onClose,
  onOpenCalendar,
  onOpenTasks,
  onScheduleFromEmail,
  onMeetCallStarted,
  onAuthExpired,
  onNotify,
}) => {
  const [calendars, setCalendars] = useState<WorkspaceCalendar[]>([]);
  const [selectedCalIds, setSelectedCalIds] = useState<string[]>([]);
  const [eventsByCalId, setEventsByCalId] = useState<Record<string, WorkspaceEvent[]>>({});
  const [showCalFilter, setShowCalFilter] = useState(false);
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [defaultTaskListId, setDefaultTaskListId] = useState<string>('@default');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [togglingTaskId, setTogglingTaskId] = useState<string | null>(null);

  const [dragTarget, setDragTarget] = useState<'calendar' | 'tasks' | null>(null);

  const activeAccountKeyRef = useRef<string>('default');
  const loadedCalIdsRef = useRef<Set<string>>(new Set());
  const loadingCalIdsRef = useRef<Set<string>>(new Set());

  const holidayCalendarIdSet = useMemo(
    () => new Set(calendars.filter(isHolidayCalendar).map((c) => c.id)),
    [calendars]
  );

  const fetchTodayEventsForCalendars = useCallback(
    async (calList: WorkspaceCalendar[], targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date();
      end.setHours(23, 59, 59, 999);
      const timeMin = start.toISOString();
      const timeMax = end.toISOString();

      targetIds.forEach((id) => loadingCalIdsRef.current.add(id));
      try {
        const results = await Promise.all(
          targetIds.map(async (id) => {
            const cal = calList.find((c) => c.id === id);
            const evs = await listEvents(
              token,
              id,
              timeMin,
              timeMax,
              cal?.backgroundColor
            ).catch(() => [] as WorkspaceEvent[]);
            return [id, evs] as const;
          })
        );

        setEventsByCalId((prev) => {
          const next = { ...prev };
          for (const [id, evs] of results) {
            next[id] = evs;
            loadedCalIdsRef.current.add(id);
          }
          return next;
        });
      } finally {
        targetIds.forEach((id) => loadingCalIdsRef.current.delete(id));
      }
    },
    [token]
  );

  const loadMyDay = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);

      try {
        const [rawCalendars, taskLists] = await Promise.all([
          listCalendars(token).catch(() => [
            {
              id: 'primary',
              summary: 'Principale',
              primary: true,
              backgroundColor: '#0F6CBD',
            },
          ]),
          listTaskLists(token).catch(() => []),
        ]);

        const calList: WorkspaceCalendar[] =
          rawCalendars.length > 0
            ? rawCalendars
            : [
                {
                  id: 'primary',
                  summary: 'Principale',
                  primary: true,
                  backgroundColor: '#0F6CBD',
                },
              ];
        setCalendars(calList);

        const accountKey = getCalendarAccountKey(calList);
        activeAccountKeyRef.current = accountKey;

        const holidayCalIds = calList.filter(isHolidayCalendar).map((c) => c.id);
        const validCalIdSet = new Set(calList.map((c) => c.id));
        const defaultOwnerIds = calList
          .filter((c) => c.primary || c.accessRole === 'owner')
          .map((c) => c.id);
        const fallbackBaseIds =
          defaultOwnerIds.length > 0 ? defaultOwnerIds : calList.slice(0, 1).map((c) => c.id);

        const persistedIds = readPersistedSelectedCalIds(accountKey);
        const savedValidIds = Array.isArray(persistedIds)
          ? persistedIds.filter((id) => validCalIdSet.has(id))
          : [];
        const baseIds = savedValidIds.length > 0 ? savedValidIds : fallbackBaseIds;
        const effectiveIds = Array.from(new Set([...baseIds, ...holidayCalIds]));

        if (!Array.isArray(persistedIds) || savedValidIds.length === 0) {
          writePersistedSelectedCalIds(accountKey, effectiveIds);
        }
        setSelectedCalIds((prev) => (haveSameIdSet(prev, effectiveIds) ? prev : effectiveIds));

        await fetchTodayEventsForCalendars(calList, effectiveIds);

        const targetListId = taskLists[0]?.id || '@default';
        setDefaultTaskListId(targetListId);
        const rawTasks = await listTasks(token, targetListId).catch(() => [] as WorkspaceTask[]);
        setTasks(rawTasks);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify(err instanceof Error ? err.message : 'Errore caricamento La mia giornata.', 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, fetchTodayEventsForCalendars, onAuthExpired, onNotify]
  );

  useEffect(() => {
    void loadMyDay(false);
  }, [loadMyDay]);

  useEffect(() => {
    const applySyncedIds = (incomingIds: unknown) => {
      if (!Array.isArray(incomingIds)) return;
      const validIds =
        calendars.length > 0
          ? incomingIds.filter(
              (id): id is string =>
                typeof id === 'string' && calendars.some((c) => c.id === id)
            )
          : incomingIds.filter((id): id is string => typeof id === 'string');
      const nextIds = Array.from(new Set([...validIds, ...holidayCalendarIdSet]));
      if (nextIds.length === 0) return;
      setSelectedCalIds((prev) => (haveSameIdSet(prev, nextIds) ? prev : nextIds));
    };

    const handleCustomSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ storageKey?: string; selectedCalIds?: unknown }>).detail;
      if (!detail) return;
      if (detail.storageKey !== getCalendarStateStorageKey(activeAccountKeyRef.current)) return;
      applySyncedIds(detail.selectedCalIds);
    };

    const handleStorageSync = (ev: StorageEvent) => {
      if (ev.key !== getCalendarStateStorageKey(activeAccountKeyRef.current) || !ev.newValue) {
        return;
      }
      try {
        const parsed = JSON.parse(ev.newValue) as { selectedCalIds?: unknown };
        applySyncedIds(parsed?.selectedCalIds);
      } catch {
        // ignore malformed storage entry
      }
    };

    window.addEventListener(CALENDAR_SELECTION_SYNC_EVENT, handleCustomSync);
    window.addEventListener('storage', handleStorageSync);
    return () => {
      window.removeEventListener(CALENDAR_SELECTION_SYNC_EVENT, handleCustomSync);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [calendars, holidayCalendarIdSet]);

  useEffect(() => {
    if (calendars.length === 0 || selectedCalIds.length === 0) return;
    const missingIds = selectedCalIds.filter(
      (id) => !loadedCalIdsRef.current.has(id) && !loadingCalIdsRef.current.has(id)
    );
    if (missingIds.length === 0) return;
    void fetchTodayEventsForCalendars(calendars, missingIds);
  }, [calendars, selectedCalIds, fetchTodayEventsForCalendars]);

  const toggleCalendar = (id: string) => {
    if (holidayCalendarIdSet.has(id)) return;
    const toggled = selectedCalIds.includes(id)
      ? selectedCalIds.length > 1
        ? selectedCalIds.filter((x) => x !== id)
        : selectedCalIds
      : [...selectedCalIds, id];
    const next = Array.from(new Set([...toggled, ...holidayCalendarIdSet]));
    if (haveSameIdSet(selectedCalIds, next)) return;
    setSelectedCalIds(next);
    writePersistedSelectedCalIds(activeAccountKeyRef.current, next);
  };

  const events = useMemo(() => {
    const enabledSet = new Set(selectedCalIds);
    const combined: WorkspaceEvent[] = [];
    for (const calId of enabledSet) {
      const list = eventsByCalId[calId];
      if (list && list.length > 0) combined.push(...list);
    }
    return Array.from(
      new Map(combined.map((ev) => [`${ev.calendarId || 'primary'}:${ev.id}`, ev])).values()
    ).sort((a, b) => {
      const ta = a.start?.dateTime ? new Date(a.start.dateTime).getTime() : 0;
      const tb = b.start?.dateTime ? new Date(b.start.dateTime).getTime() : 0;
      return ta - tb;
    });
  }, [eventsByCalId, selectedCalIds]);

  const sortedCalendars = useMemo(() => {
    return [...calendars].sort((a, b) => {
      if (a.primary && !b.primary) return -1;
      if (!a.primary && b.primary) return 1;
      const aHol = isHolidayCalendar(a);
      const bHol = isHolidayCalendar(b);
      if (aHol && !bHol) return 1;
      if (!aHol && bHol) return -1;
      return (a.summary || '').localeCompare(b.summary || '', 'it');
    });
  }, [calendars]);

  const todayKey = useMemo(() => getTodayDateKey(), []);

  const visibleTasks = useMemo(() => {
    const active = tasks.filter((t) => !t.parent && t.status !== 'completed');
    return active.sort((a, b) => {
      const aDue = a.due ? a.due.slice(0, 10) : '';
      const bDue = b.due ? b.due.slice(0, 10) : '';
      const aToday = aDue && aDue <= todayKey ? 0 : 1;
      const bToday = bDue && bDue <= todayKey ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      if (aDue && bDue) return aDue.localeCompare(bDue);
      if (aDue) return -1;
      if (bDue) return 1;
      return (a.position || '').localeCompare(b.position || '');
    });
  }, [tasks, todayKey]);

  const handleToggleTask = async (task: WorkspaceTask) => {
    if (togglingTaskId === task.id) return;
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setTogglingTaskId(task.id);
    setTasks((prev) =>
      prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item))
    );
    try {
      await updateTask(token, defaultTaskListId, task.id, { status: nextStatus });
      if (nextStatus === 'completed') {
        onNotify(`Attività "${task.title}" completata.`, 'success');
      }
    } catch (err) {
      setTasks((prev) =>
        prev.map((item) => (item.id === task.id ? { ...item, status: task.status } : item))
      );
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile aggiornare l’attività.', 'error');
    } finally {
      setTogglingTaskId(null);
    }
  };

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || addingTask) return;
    setAddingTask(true);
    try {
      const todayEnd = new Date();
      todayEnd.setHours(18, 0, 0, 0);
      const created = await createTask(token, defaultTaskListId, {
        title,
        due: todayEnd.toISOString(),
      });
      setTasks((prev) => [created, ...prev]);
      setNewTaskTitle('');
      onNotify('Attività aggiunta per oggi.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile creare l’attività.', 'error');
    } finally {
      setAddingTask(false);
    }
  };

  const handleDropMailToCalendar = (e: React.DragEvent) => {
    const mail = parseDraggedMail(e.dataTransfer);
    setDragTarget(null);
    if (!mail) return;
    e.preventDefault();
    onScheduleFromEmail(
      mail.subject,
      `Rif. email da ${mail.fromName || mail.fromEmail}: ${mail.snippet}`,
      mail.fromEmail
    );
    onNotify('Email pronta da pianificare in Calendar.', 'success');
  };

  const handleDropMailToTasks = async (e: React.DragEvent) => {
    const mail = parseDraggedMail(e.dataTransfer);
    setDragTarget(null);
    if (!mail) return;
    e.preventDefault();
    try {
      const todayEnd = new Date();
      todayEnd.setHours(18, 0, 0, 0);
      const created = await createTask(token, defaultTaskListId, {
        title: mail.subject,
        notes: `Da: ${mail.fromName} <${mail.fromEmail}>\n\n${mail.snippet}`,
        due: todayEnd.toISOString(),
      });
      setTasks((prev) => [created, ...prev]);
      onNotify(`Attività "${mail.subject}" creata per oggi.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile creare attività dall’email.', 'error');
    }
  };

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString('it-IT', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
      }),
    []
  );

  const nowMs = Date.now();

  return (
    <aside
      className={
        isMobile
          ? 'pt-safe pb-safe fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-900'
          : 'flex h-full w-80 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
      }
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <h2 className="font-display text-xs font-bold uppercase tracking-wide text-slate-900 dark:text-white">
              La mia giornata
            </h2>
          </div>
          <p className="mt-0.5 truncate text-[11px] capitalize text-slate-500 dark:text-slate-400">
            {todayFormatted}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadMyDay(true)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="Aggiorna impegni e attività"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="Chiudi pannello La mia giornata"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Loader2 className="h-5 w-5 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
        </div>
      ) : (
        <div className="zeno-scroll flex min-h-0 flex-1 flex-col divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
          {/* Section 1: Today's Calendar */}
          <section
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes(ZENO_MAIL_MIME)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                if (dragTarget !== 'calendar') setDragTarget('calendar');
              }
            }}
            onDragLeave={() => {
              if (dragTarget === 'calendar') setDragTarget(null);
            }}
            onDrop={handleDropMailToCalendar}
            className={`p-3.5 transition-colors ${
              dragTarget === 'calendar'
                ? 'bg-sky-50/90 ring-2 ring-inset ring-[#0F6CBD] dark:bg-sky-950/50 dark:ring-[#479EF5]'
                : ''
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenCalendar}
                className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600 hover:text-[#0F6CBD] dark:text-slate-300 dark:hover:text-[#479EF5]"
              >
                <span>Agenda di oggi</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({events.length})
                </span>
                <ExternalLink className="h-2.5 w-2.5 opacity-60" />
              </button>
              <div className="flex items-center gap-1">
                {sortedCalendars.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowCalFilter((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                      showCalFilter
                        ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                    }`}
                    title="Filtra calendari visibili (sincronizzato con Calendar)"
                    aria-expanded={showCalFilter}
                  >
                    <Filter className="h-3 w-3" />
                    <span className="font-mono text-[10px] tabular-nums">
                      {selectedCalIds.length}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onScheduleFromEmail('', '', '')}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
                  title="Nuovo evento / riunione Meet"
                >
                  <CalendarPlus className="h-3 w-3" />
                  Nuovo
                </button>
              </div>
            </div>

            {showCalFilter && sortedCalendars.length > 0 && (
              <div className="mb-2.5 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/80 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                {sortedCalendars.map((cal) => {
                  const isHol = isHolidayCalendar(cal);
                  const checked = isHol || selectedCalIds.includes(cal.id);
                  const dotColor = isHol ? '#64748B' : cal.backgroundColor || '#0F6CBD';
                  return (
                    <label
                      key={cal.id}
                      className={`flex items-center gap-2 rounded px-1.5 py-1 text-[11px] ${
                        isHol
                          ? 'cursor-default text-slate-500 dark:text-slate-400'
                          : 'cursor-pointer text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-900'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isHol}
                        onChange={() => toggleCalendar(cal.id)}
                        className="h-3 w-3 rounded border-slate-300 text-[#0F6CBD] focus:ring-[#0F6CBD] disabled:opacity-60"
                      />
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="min-w-0 flex-1 truncate">{cal.summary || cal.id}</span>
                      {isHol && (
                        <Lock className="h-2.5 w-2.5 shrink-0 opacity-60" aria-label="Sempre attivo" />
                      )}
                    </label>
                  );
                })}
              </div>
            )}

            {dragTarget === 'calendar' && (
              <div className="mb-2 rounded-lg border border-dashed border-[#0F6CBD] bg-white/90 px-2.5 py-2 text-center text-[11px] font-semibold text-[#0F6CBD] dark:border-[#479EF5] dark:bg-slate-900 dark:text-[#479EF5]">
                Rilascia qui l’email per fissare una riunione in Calendar
              </div>
            )}

            {events.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Nessun impegno in calendario per oggi.
              </p>
            ) : (
              <div className="space-y-2">
                {events.map((ev) => {
                  const accent = resolveEventAccentColor(ev);
                  const startMs = ev.start?.dateTime ? new Date(ev.start.dateTime).getTime() : 0;
                  const endMs = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : 0;
                  const isHappeningNow = Boolean(startMs && endMs && nowMs >= startMs && nowMs <= endMs);
                  const isPast = Boolean(endMs && nowMs > endMs);

                  return (
                    <div
                      key={`${ev.calendarId || 'primary'}-${ev.id}`}
                      className={`relative overflow-hidden rounded-lg border p-2.5 transition-colors ${
                        isHappeningNow
                          ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/35'
                          : isPast
                          ? 'border-slate-200/70 bg-slate-50/60 opacity-65 dark:border-slate-800 dark:bg-slate-950/40'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/60'
                      }`}
                    >
                      <span
                        className="absolute bottom-0 left-0 top-0 w-1"
                        style={{ backgroundColor: accent }}
                      />
                      <div className="pl-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                            {formatEventTimeRange(ev)}
                          </span>
                          {isHappeningNow && (
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F6CBD] dark:text-[#479EF5]">
                              Adesso
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {ev.summary || '(Senza titolo)'}
                        </p>
                        {ev.location && (
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.location}
                          </p>
                        )}
                        {ev.hangoutLink && (
                          <div className="mt-2">
                            <a
                              href={ev.hangoutLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => onMeetCallStarted?.()}
                              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <Video className="h-3 w-3" />
                              Entra in Meet
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 2: Google Tasks */}
          <section
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes(ZENO_MAIL_MIME)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                if (dragTarget !== 'tasks') setDragTarget('tasks');
              }
            }}
            onDragLeave={() => {
              if (dragTarget === 'tasks') setDragTarget(null);
            }}
            onDrop={handleDropMailToTasks}
            className={`flex-1 p-3.5 transition-colors ${
              dragTarget === 'tasks'
                ? 'bg-sky-50/90 ring-2 ring-inset ring-[#0F6CBD] dark:bg-sky-950/50 dark:ring-[#479EF5]'
                : ''
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onOpenTasks}
                className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600 hover:text-[#0F6CBD] dark:text-slate-300 dark:hover:text-[#479EF5]"
              >
                <span>Attività</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({visibleTasks.length})
                </span>
                <ExternalLink className="h-2.5 w-2.5 opacity-60" />
              </button>
            </div>

            <form onSubmit={handleQuickAddTask} className="mb-2.5 flex items-center gap-1.5">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="+ Nuova attività per oggi..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!newTaskTitle.trim() || addingTask}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD] text-white hover:bg-[#0c5aa0] disabled:opacity-40"
                title="Aggiungi attività"
              >
                {addingTask ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
              </button>
            </form>

            {dragTarget === 'tasks' && (
              <div className="mb-2 rounded-lg border border-dashed border-[#0F6CBD] bg-white/90 px-2.5 py-2 text-center text-[11px] font-semibold text-[#0F6CBD] dark:border-[#479EF5] dark:bg-slate-900 dark:text-[#479EF5]">
                Rilascia qui l’email per trasformarla in attività
              </div>
            )}

            {visibleTasks.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Nessuna attività aperta. Trascina un’email qui per aggiungerla al volo!
              </p>
            ) : (
              <div className="space-y-1.5">
                {visibleTasks.slice(0, 14).map((task) => {
                  const dueKey = task.due ? task.due.slice(0, 10) : '';
                  const isOverdue = Boolean(dueKey && dueKey < todayKey);
                  const isToday = Boolean(dueKey && dueKey === todayKey);
                  const completed = task.status === 'completed';

                  return (
                    <div
                      key={task.id}
                      className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700"
                    >
                      <button
                        type="button"
                        disabled={togglingTaskId === task.id}
                        onClick={() => void handleToggleTask(task)}
                        className="mt-0.5 shrink-0 text-slate-400 hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                        title={completed ? 'Riapri attività' : 'Segna completata'}
                      >
                        {completed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <Circle className="h-4 w-4" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-xs font-medium leading-snug ${
                            completed
                              ? 'text-slate-400 line-through'
                              : 'text-slate-800 dark:text-slate-100'
                          }`}
                        >
                          {task.title}
                        </p>
                        {(dueKey || task.notes) && (
                          <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                            {isOverdue ? (
                              <span className="font-semibold text-red-600 dark:text-red-400">
                                Scaduta ·{' '}
                                {new Date(dueKey).toLocaleDateString('it-IT', {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                              </span>
                            ) : isToday ? (
                              <span className="font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                                Scade oggi
                              </span>
                            ) : dueKey ? (
                              <span className="font-mono text-slate-400 tabular-nums">
                                {new Date(dueKey).toLocaleDateString('it-IT', {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </aside>
  );
};
