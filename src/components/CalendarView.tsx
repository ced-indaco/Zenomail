import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  MapPin,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  CalendarEventColorOption,
  createEvent,
  deleteEvent,
  listCalendars,
  listEvents,
  resolveEventAccentColor,
  updateEvent,
  updateEventColor,
  WorkspaceCalendar,
  WorkspaceContact,
  WorkspaceEvent,
  ZENO_EVENT_COLORS,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { isLikelyPhysicalLocation } from '../lib/addressExtractor';
import { ConfirmDialog } from './ConfirmDialog';
import { OsmMapModal } from './OsmMapModal';
import { UserAvatar } from './UserAvatar';

type CalendarViewMode = 'day' | 'workweek' | 'week' | 'month' | 'agenda';

interface CalendarViewProps {
  token: string;
  isMobile?: boolean;
  contacts?: WorkspaceContact[];
  refreshTrigger?: number;
  initialDraftEvent?: {
    summary: string;
    description: string;
    attendees: string;
    startDateTime?: string;
    endDateTime?: string;
    location?: string;
  } | null;
  onClearInitialDraftEvent: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function normalizeSearchText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extractAttendeeEmails(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angleMatch = trimmed.match(/<\s*([^\s<>]+@[^\s<>]+)\s*>/);
    const candidate = (angleMatch ? angleMatch[1] : trimmed).trim();
    const key = candidate.toLowerCase();
    if (candidate && candidate.includes('@') && !seen.has(key)) {
      seen.add(key);
      out.push(candidate);
    }
  }
  return out;
}

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfWeekMonday(date: Date): Date {
  const d = startOfDay(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return d;
}

function startOfMonth(date: Date): Date {
  const d = startOfDay(date);
  d.setDate(1);
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

function toLocalDateInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function subtractOneDayIsoDate(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return d.toISOString().slice(0, 10);
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  token,
  isMobile = false,
  contacts = [],
  refreshTrigger = 0,
  initialDraftEvent,
  onClearInitialDraftEvent,
  onAuthExpired,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<CalendarViewMode>(() => {
    try {
      const saved = localStorage.getItem('zeno_cal_view') as CalendarViewMode | null;
      if (saved && ['day', 'workweek', 'week', 'month', 'agenda'].includes(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'week';
  });

  const [mobileViewMode, setMobileViewMode] = useState<'agenda' | 'day' | 'month'>(() => {
    try {
      const saved = localStorage.getItem('zeno_cal_mobile_view');
      if (saved === 'agenda' || saved === 'day' || saved === 'month') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'agenda';
  });
  const [mobileCalendarsOpen, setMobileCalendarsOpen] = useState(false);

  const effectiveViewMode: CalendarViewMode = isMobile ? mobileViewMode : viewMode;

  const [hideWeekends, setHideWeekends] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zeno_cal_hide_weekends') === 'true';
    } catch {
      return false;
    }
  });

  const [cursorDate, setCursorDate] = useState<Date>(() => startOfDay(new Date()));
  const [calendars, setCalendars] = useState<WorkspaceCalendar[]>([]);
  const [selectedCalIds, setSelectedCalIds] = useState<string[]>([]);
  const [events, setEvents] = useState<WorkspaceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<WorkspaceEvent | null>(null);

  // Create / Edit Event modal state
  const [showNewModal, setShowNewModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState<WorkspaceEvent | null>(null);
  const [summary, setSummary] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [attendeeEmails, setAttendeeEmails] = useState<string[]>([]);
  const [attendeeInput, setAttendeeInput] = useState('');
  const [attendeeDropdownOpen, setAttendeeDropdownOpen] = useState(false);
  const [attendeeHighlightIdx, setAttendeeHighlightIdx] = useState(0);
  const attendeeInputRef = useRef<HTMLInputElement>(null);
  const [isAllDay, setIsAllDay] = useState(false);
  const [startDt, setStartDt] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return toLocalDateInput(d);
  });
  const [endDt, setEndDt] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 2);
    return toLocalDateInput(d);
  });
  const [addMeetLink, setAddMeetLink] = useState(true);
  const [newEventColor, setNewEventColor] = useState<CalendarEventColorOption | null>(null);
  const [localColorOverrides, setLocalColorOverrides] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('zeno_cal_event_colors_v1');
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [quickColorTarget, setQuickColorTarget] = useState<WorkspaceEvent | null>(null);
  const [savingColorId, setSavingColorId] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<WorkspaceEvent | null>(null);
  const [osmMapTarget, setOsmMapTarget] = useState<{
    address: string;
    mode: 'view' | 'form';
  } | null>(null);

  const [mutating, setMutating] = useState(false);

  const contactByEmailMap = useMemo(() => {
    const map = new Map<string, WorkspaceContact>();
    for (const c of contacts) {
      const key = (c.email || '').trim().toLowerCase();
      if (!key) continue;
      if (!map.has(key) || (map.get(key)?.source !== 'personal' && c.source === 'personal')) {
        map.set(key, c);
      }
    }
    return map;
  }, [contacts]);

  const attendeeSuggestions = useMemo(() => {
    const query = normalizeSearchText(attendeeInput);
    if (!attendeeDropdownOpen || query.length < 1) return [];
    const addedSet = new Set(attendeeEmails.map((e) => e.trim().toLowerCase()));
    const scored: { contact: WorkspaceContact; score: number }[] = [];
    for (const c of contacts) {
      const emailClean = (c.email || '').trim();
      if (!emailClean || addedSet.has(emailClean.toLowerCase())) continue;
      const nameNorm = normalizeSearchText(c.name || '');
      const givenNorm = normalizeSearchText(c.givenName || '');
      const familyNorm = normalizeSearchText(c.familyName || '');
      const emailNorm = normalizeSearchText(emailClean);
      const localNorm = emailNorm.split('@')[0] || '';
      const orgNorm = normalizeSearchText(c.organization || '');

      let score = 0;
      if (
        nameNorm.startsWith(query) ||
        givenNorm.startsWith(query) ||
        familyNorm.startsWith(query) ||
        localNorm.startsWith(query)
      ) {
        score = 4;
      } else if (nameNorm.split(/\s+/).some((w) => w.startsWith(query))) {
        score = 3;
      } else if (nameNorm.includes(query) || emailNorm.includes(query)) {
        score = 2;
      } else if (orgNorm.includes(query)) {
        score = 1;
      }
      if (score > 0) {
        scored.push({ contact: c, score });
      }
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.contact.name || a.contact.email).localeCompare(b.contact.name || b.contact.email);
    });
    return scored.slice(0, 8).map((s) => s.contact);
  }, [attendeeDropdownOpen, attendeeInput, attendeeEmails, contacts]);

  useEffect(() => {
    setAttendeeHighlightIdx(0);
  }, [attendeeInput, attendeeSuggestions.length]);

  const addAttendeeEmail = useCallback((rawEmail: string) => {
    const extracted = extractAttendeeEmails(rawEmail);
    if (extracted.length === 0) return false;
    setAttendeeEmails((prev) => {
      const seen = new Set(prev.map((e) => e.trim().toLowerCase()));
      const next = [...prev];
      for (const em of extracted) {
        const key = em.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          next.push(em);
        }
      }
      return next;
    });
    return true;
  }, []);

  const removeAttendeeEmail = useCallback((emailToRemove: string) => {
    const key = emailToRemove.trim().toLowerCase();
    setAttendeeEmails((prev) => prev.filter((e) => e.trim().toLowerCase() !== key));
  }, []);

  const handleSelectAttendeeContact = useCallback(
    (contact: WorkspaceContact) => {
      addAttendeeEmail(contact.email);
      setAttendeeInput('');
      setAttendeeDropdownOpen(false);
      setAttendeeHighlightIdx(0);
      attendeeInputRef.current?.focus();
    },
    [addAttendeeEmail]
  );

  const persistLocalColorOverride = useCallback(
    (calendarId: string, eventId: string, hex: string | null) => {
      const key = `${calendarId || 'primary'}:${eventId}`;
      setLocalColorOverrides((prev) => {
        const next = { ...prev };
        if (hex) {
          next[key] = hex;
        } else {
          delete next[key];
        }
        try {
          localStorage.setItem('zeno_cal_event_colors_v1', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  const handleChangeEventColor = async (
    ev: WorkspaceEvent,
    colorOption: CalendarEventColorOption | null
  ) => {
    const calId = ev.calendarId || 'primary';
    const nextPrivate = {
      ...(ev.extendedProperties?.private || {}),
    };
    if (colorOption) {
      nextPrivate.zenoColor = colorOption.hex;
    } else {
      delete nextPrivate.zenoColor;
    }

    const optimisticPatch: WorkspaceEvent = {
      ...ev,
      colorId: colorOption ? colorOption.googleColorId : undefined,
      extendedProperties: {
        ...(ev.extendedProperties || {}),
        private: nextPrivate,
      },
    };

    // Instant optimistic update
    persistLocalColorOverride(calId, ev.id, colorOption ? colorOption.hex : null);
    setEvents((prev) =>
      prev.map((item) => (item.id === ev.id && (item.calendarId || 'primary') === calId ? optimisticPatch : item))
    );
    setSelectedEvent((prev) =>
      prev && prev.id === ev.id && (prev.calendarId || 'primary') === calId ? optimisticPatch : prev
    );
    setQuickColorTarget(null);
    setSavingColorId(ev.id);

    try {
      const updated = await updateEventColor(
        token,
        calId,
        ev.id,
        colorOption,
        ev.extendedProperties?.private
      );
      const merged: WorkspaceEvent = {
        ...optimisticPatch,
        ...updated,
        calendarId: calId,
        calendarColor: ev.calendarColor,
      };
      setEvents((prev) =>
        prev.map((item) => (item.id === ev.id && (item.calendarId || 'primary') === calId ? merged : item))
      );
      setSelectedEvent((prev) =>
        prev && prev.id === ev.id && (prev.calendarId || 'primary') === calId ? merged : prev
      );
      onNotify(
        colorOption
          ? `Colore evento impostato su "${colorOption.name}".`
          : 'Colore predefinito del calendario ripristinato.',
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        // Keep local color override even if the calendar is read-only / shared
        onNotify(
          'Colore applicato in Zeno (questo calendario potrebbe essere in sola lettura su Google).',
          'success'
        );
      }
    } finally {
      setSavingColorId(null);
    }
  };

  const handleChangeViewMode = (mode: CalendarViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem('zeno_cal_view', mode);
    } catch {
      // ignore
    }
  };

  const handleChangeMobileViewMode = (mode: 'agenda' | 'day' | 'month') => {
    setMobileViewMode(mode);
    try {
      localStorage.setItem('zeno_cal_mobile_view', mode);
    } catch {
      // ignore
    }
  };

  const handleToggleHideWeekends = (next: boolean) => {
    setHideWeekends(next);
    try {
      localStorage.setItem('zeno_cal_hide_weekends', String(next));
    } catch {
      // ignore
    }
  };

  const dateRange = useMemo(() => {
    if (effectiveViewMode === 'day') {
      const start = startOfDay(cursorDate);
      return { start, end: addDays(start, 1) };
    }
    if (effectiveViewMode === 'workweek' || effectiveViewMode === 'week') {
      const start = startOfWeekMonday(cursorDate);
      return { start, end: addDays(start, 7) };
    }
    if (effectiveViewMode === 'month') {
      const monthFirst = startOfMonth(cursorDate);
      const gridStart = startOfWeekMonday(monthFirst);
      return { start: gridStart, end: addDays(gridStart, 42) };
    }
    // agenda: 14 days from cursorDate
    const start = startOfDay(cursorDate);
    return { start, end: addDays(start, 14) };
  }, [effectiveViewMode, cursorDate]);

  const loadCalendarData = useCallback(async () => {
    setLoading(true);
    try {
      const calList = await listCalendars(token);
      setCalendars(calList);
      const activeIds =
        selectedCalIds.length > 0
          ? selectedCalIds
          : calList.filter((c) => c.primary || c.accessRole === 'owner').map((c) => c.id);
      const effectiveIds = activeIds.length > 0 ? activeIds : calList.slice(0, 1).map((c) => c.id);
      if (selectedCalIds.length === 0) setSelectedCalIds(effectiveIds);

      const timeMin = dateRange.start.toISOString();
      const timeMax = dateRange.end.toISOString();

      const allEvs = await Promise.all(
        effectiveIds.map((id) => {
          const cal = calList.find((c) => c.id === id);
          return listEvents(token, id, timeMin, timeMax, cal?.backgroundColor).catch(() => []);
        })
      );
      setEvents(allEvs.flat());
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore caricamento calendario.', 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [token, dateRange, selectedCalIds, onAuthExpired, onNotify]);

  useEffect(() => {
    loadCalendarData();
  }, [loadCalendarData, refreshTrigger]);

  useEffect(() => {
    if (initialDraftEvent) {
      setEditingEvent(null);
      setIsAllDay(false);
      setSummary(initialDraftEvent.summary);
      setDescription(initialDraftEvent.description);
      setAttendeeEmails(extractAttendeeEmails(initialDraftEvent.attendees || ''));
      setAttendeeInput('');
      setAttendeeDropdownOpen(false);
      if (initialDraftEvent.location !== undefined) {
        setLocation(initialDraftEvent.location);
      }
      if (initialDraftEvent.startDateTime) {
        setStartDt(initialDraftEvent.startDateTime.slice(0, 16));
      }
      if (initialDraftEvent.endDateTime) {
        setEndDt(initialDraftEvent.endDateTime.slice(0, 16));
      }
      setShowNewModal(true);
      onClearInitialDraftEvent();
    }
  }, [initialDraftEvent, onClearInitialDraftEvent]);

  const visibleDays = useMemo(() => {
    if (effectiveViewMode === 'day') {
      return [startOfDay(cursorDate)];
    }
    if (effectiveViewMode === 'workweek' || (effectiveViewMode === 'week' && hideWeekends)) {
      const mon = startOfWeekMonday(cursorDate);
      return Array.from({ length: 5 }, (_, i) => addDays(mon, i));
    }
    if (effectiveViewMode === 'week') {
      const mon = startOfWeekMonday(cursorDate);
      return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
    }
    if (effectiveViewMode === 'month') {
      const monthFirst = startOfMonth(cursorDate);
      const gridStart = startOfWeekMonday(monthFirst);
      const all = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
      return hideWeekends ? all.filter((d) => !isWeekend(d)) : all;
    }
    // agenda
    const all = Array.from({ length: 14 }, (_, i) => addDays(startOfDay(cursorDate), i));
    return hideWeekends ? all.filter((d) => !isWeekend(d)) : all;
  }, [effectiveViewMode, cursorDate, hideWeekends]);

  const toggleCalendar = (id: string) => {
    setSelectedCalIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  const navigateStep = (direction: -1 | 1) => {
    if (effectiveViewMode === 'day') {
      setCursorDate((d) => addDays(d, direction));
    } else if (effectiveViewMode === 'month') {
      setCursorDate((d) => addMonths(d, direction));
    } else if (effectiveViewMode === 'agenda') {
      setCursorDate((d) => addDays(d, direction * 14));
    } else {
      setCursorDate((d) => addDays(d, direction * 7));
    }
  };

  const rangeLabel = useMemo(() => {
    if (effectiveViewMode === 'day') {
      return new Intl.DateTimeFormat('it-IT', {
        weekday: isMobile ? 'short' : 'long',
        day: 'numeric',
        month: isMobile ? 'short' : 'long',
        year: 'numeric',
      }).format(cursorDate);
    }
    if (effectiveViewMode === 'month') {
      return new Intl.DateTimeFormat('it-IT', {
        month: 'long',
        year: 'numeric',
      }).format(cursorDate);
    }
    const start = visibleDays[0] || cursorDate;
    const end = visibleDays[visibleDays.length - 1] || cursorDate;
    const fmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
    return `${fmt.format(start)} – ${fmt.format(end)} ${end.getFullYear()}`;
  }, [effectiveViewMode, cursorDate, visibleDays, isMobile]);

  const openNewEventModal = (targetDay?: Date) => {
    const now = new Date();
    const startDefault = targetDay ? new Date(targetDay) : new Date();
    const isSameAsToday = startDefault.toDateString() === now.toDateString();
    let endDefault: Date;
    if (targetDay && !isSameAsToday) {
      startDefault.setHours(9, 0, 0, 0);
      endDefault = new Date(startDefault.getTime() + 60 * 60_000);
    } else if (now.getHours() >= 23) {
      startDefault.setHours(23, 0, 0, 0);
      endDefault = new Date(startDefault);
      endDefault.setHours(23, 59, 0, 0);
    } else {
      startDefault.setHours(now.getHours() + 1, 0, 0, 0);
      endDefault = new Date(startDefault.getTime() + 60 * 60_000);
    }
    setEditingEvent(null);
    setSummary('');
    setLocation('');
    setDescription('');
    setAttendeeEmails([]);
    setAttendeeInput('');
    setAttendeeDropdownOpen(false);
    setAttendeeHighlightIdx(0);
    setIsAllDay(false);
    setStartDt(toLocalDateInput(startDefault));
    setEndDt(toLocalDateInput(endDefault));
    setAddMeetLink(true);
    setNewEventColor(null);
    setShowNewModal(true);
  };

  const openEditEventModal = (ev: WorkspaceEvent) => {
    const allDay = !ev.start.dateTime && Boolean(ev.start.date);
    setEditingEvent(ev);
    setSelectedEvent(null);
    setSummary(ev.summary || '');
    setLocation(ev.location || '');
    setDescription(ev.description || '');
    setAttendeeEmails(
      extractAttendeeEmails(
        (ev.attendees || [])
          .map((a) => a.email)
          .filter(Boolean)
          .join(', ')
      )
    );
    setAttendeeInput('');
    setAttendeeDropdownOpen(false);
    setAttendeeHighlightIdx(0);
    setIsAllDay(allDay);

    if (allDay) {
      const startYmd = (ev.start.date || toLocalDateInput(new Date())).slice(0, 10);
      const rawEndYmd = ev.end?.date ? ev.end.date.slice(0, 10) : '';
      const inclusiveEnd = rawEndYmd ? subtractOneDayIsoDate(rawEndYmd) : startYmd;
      setStartDt(startYmd);
      setEndDt(inclusiveEnd >= startYmd ? inclusiveEnd : startYmd);
    } else {
      const startDate = ev.start.dateTime ? new Date(ev.start.dateTime) : new Date();
      const endDate = ev.end?.dateTime
        ? new Date(ev.end.dateTime)
        : new Date(startDate.getTime() + 60 * 60_000);
      setStartDt(toLocalDateInput(startDate));
      setEndDt(toLocalDateInput(endDate));
    }

    setAddMeetLink(Boolean(ev.hangoutLink));
    const currentHex = resolveEventAccentColor(ev, localColorOverrides).toLowerCase();
    const matchedColor =
      ZENO_EVENT_COLORS.find((c) => c.hex.toLowerCase() === currentHex) || null;
    setNewEventColor(matchedColor);
    setShowNewModal(true);
  };

  const handleToggleAllDay = (nextAllDay: boolean) => {
    setIsAllDay(nextAllDay);
    if (nextAllDay) {
      const s = (startDt || toLocalDateInput(new Date())).slice(0, 10);
      const e = (endDt || s).slice(0, 10);
      setStartDt(s);
      setEndDt(e >= s ? e : s);
    } else {
      const s = (startDt || toLocalDateInput(new Date())).slice(0, 10);
      const e = (endDt || s).slice(0, 10);
      setStartDt(`${s}T09:00`);
      setEndDt(`${e >= s ? e : s}T10:00`);
    }
  };

  const handleSaveEventNow = async () => {
    if (mutating) return;
    setMutating(true);
    try {
      const pendingEmails = extractAttendeeEmails(attendeeInput);
      const attendeeSeen = new Set<string>();
      const attendeeList: string[] = [];
      for (const em of [...attendeeEmails, ...pendingEmails]) {
        const clean = em.trim();
        const key = clean.toLowerCase();
        if (clean && !attendeeSeen.has(key)) {
          attendeeSeen.add(key);
          attendeeList.push(clean);
        }
      }

      if (editingEvent) {
        const calId = editingEvent.calendarId || 'primary';
        const updated = await updateEvent(token, calId, editingEvent.id, {
          summary: summary.trim() || 'Nuova riunione',
          location: location.trim(),
          description: description.trim(),
          isAllDay,
          startDateTime: startDt,
          endDateTime: endDt,
          attendees: attendeeList,
          addMeetLink,
          alreadyHasMeetLink: Boolean(editingEvent.hangoutLink),
          colorOption: newEventColor,
          existingPrivateProps: editingEvent.extendedProperties?.private,
        });
        persistLocalColorOverride(calId, updated.id || editingEvent.id, newEventColor ? newEventColor.hex : null);
        onNotify('Evento aggiornato in Google Calendar.', 'success');
      } else {
        const targetCal = calendars.find((c) => c.primary)?.id || 'primary';
        await createEvent(token, targetCal, {
          summary: summary.trim() || 'Nuova riunione',
          location: location.trim(),
          description: description.trim(),
          isAllDay,
          startDateTime: startDt,
          endDateTime: endDt,
          attendees: attendeeList,
          addMeetLink,
          colorOption: newEventColor,
        });
        onNotify('Evento creato in Google Calendar.', 'success');
      }
      setShowNewModal(false);
      setEditingEvent(null);
      setSummary('');
      setLocation('');
      setDescription('');
      setAttendeeEmails([]);
      setAttendeeInput('');
      setAttendeeDropdownOpen(false);
      setNewEventColor(null);
      await loadCalendarData();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione calendario fallita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDeleteEvent = async () => {
    if (mutating || !confirmDeleteTarget) return;
    const ev = confirmDeleteTarget;
    setMutating(true);
    try {
      await deleteEvent(token, ev.calendarId || 'primary', ev.id);
      onNotify('Evento eliminato da Google Calendar.', 'success');
      setConfirmDeleteTarget(null);
      setSelectedEvent(null);
      await loadCalendarData();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione calendario fallita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const getEventsForDay = (day: Date) => {
    const dayIso = day.toDateString();
    return events.filter((ev) => {
      const startVal = ev.start.dateTime || ev.start.date;
      if (!startVal) return false;
      return new Date(startVal).toDateString() === dayIso;
    });
  };

  return (
    <div className="relative flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Calendar Ribbon */}
      {isMobile ? (
        <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <div className="flex min-w-0 items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => navigateStep(-1)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center text-slate-600 dark:text-slate-300"
                  aria-label="Periodo precedente"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="truncate px-1.5 text-xs font-semibold capitalize text-slate-800 tabular-nums dark:text-slate-100">
                  {rangeLabel}
                </span>
                <button
                  type="button"
                  onClick={() => navigateStep(1)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center text-slate-600 dark:text-slate-300"
                  aria-label="Periodo successivo"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setCursorDate(startOfDay(new Date()))}
                className="h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Oggi
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMobileCalendarsOpen(true)}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title="Scegli calendari"
              >
                <CalendarIcon className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>{selectedCalIds.length}</span>
              </button>
              <button
                type="button"
                onClick={loadCalendarData}
                disabled={loading}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                aria-label="Sincronizza calendario"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {[
              { id: 'agenda' as const, label: 'Agenda' },
              { id: 'day' as const, label: 'Giorno' },
              { id: 'month' as const, label: 'Mese' },
            ].map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => handleChangeMobileViewMode(v.id)}
                className={`h-8 rounded-md text-xs font-semibold transition-colors ${
                  mobileViewMode === v.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openNewEventModal(effectiveViewMode === 'day' ? cursorDate : undefined)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <Plus className="h-4 w-4" />
              Nuovo evento
            </button>
            <button
              type="button"
              onClick={() => setCursorDate(startOfDay(new Date()))}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Oggi
            </button>
            <div className="flex items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => navigateStep(-1)}
                className="p-1.5 text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Periodo precedente"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-3 text-xs font-semibold capitalize text-slate-800 tabular-nums dark:text-slate-100">
                {rangeLabel}
              </span>
              <button
                type="button"
                onClick={() => navigateStep(1)}
                className="p-1.5 text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Periodo successivo"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Switcher */}
            <div className="flex flex-wrap items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {[
                { id: 'day' as const, label: 'Giorno' },
                { id: 'workweek' as const, label: 'Sett. lav.' },
                { id: 'week' as const, label: 'Settimana' },
                { id: 'month' as const, label: 'Mese' },
                { id: 'agenda' as const, label: 'Agenda' },
              ].map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => handleChangeViewMode(v.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === v.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            {/* Hide Weekends Toggle */}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={hideWeekends || viewMode === 'workweek'}
                disabled={viewMode === 'workweek' || viewMode === 'day'}
                onChange={(e) => handleToggleHideWeekends(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
              />
              <span>Nascondi weekend</span>
            </label>

            <button
              type="button"
              onClick={loadCalendarData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sincronizza
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Calendars Sidebar (Desktop) */}
        {!isMobile && (
          <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:flex">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              I miei calendari
            </h3>
            <div className="mt-3 space-y-1.5">
              {calendars.map((cal) => {
                const checked = selectedCalIds.includes(cal.id);
                return (
                  <label
                    key={cal.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCalendar(cal.id)}
                      className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: cal.backgroundColor || '#0F6CBD' }}
                    />
                    <span className="truncate font-medium">
                      {cal.primary ? 'Calendario principale' : cal.summary}
                    </span>
                  </label>
                );
              })}
            </div>
          </aside>
        )}

        {/* Main Calendar Canvas */}
        <div className={`zeno-scroll flex-1 overflow-auto ${isMobile ? 'p-2.5 pb-20' : 'p-4'}`}>
          {effectiveViewMode === 'month' ? (
            <div
              className={`grid ${isMobile ? 'gap-1' : 'min-w-[700px] gap-2'} ${
                hideWeekends ? 'grid-cols-5' : 'grid-cols-7'
              }`}
            >
              {(hideWeekends
                ? ['Lun', 'Mar', 'Mer', 'Gio', 'Ven']
                : ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom']
              ).map((label) => (
                <div
                  key={label}
                  className={`${
                    isMobile ? 'px-0.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
                  } text-center font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400`}
                >
                  {label}
                </div>
              ))}

              {visibleDays.map((day) => {
                const dayEvents = getEventsForDay(day);
                const isToday = new Date().toDateString() === day.toDateString();
                const inCurrentMonth = day.getMonth() === cursorDate.getMonth();
                return (
                  <div
                    key={day.toISOString()}
                    onClick={() => {
                      if (isMobile) {
                        setCursorDate(startOfDay(day));
                        handleChangeMobileViewMode('day');
                      } else {
                        openNewEventModal(day);
                      }
                    }}
                    title={
                      isMobile
                        ? undefined
                        : `Clicca per creare un evento il ${day.toLocaleDateString('it-IT', {
                            day: 'numeric',
                            month: 'long',
                          })}`
                    }
                    className={`group/day flex cursor-pointer flex-col rounded-xl border transition-colors ${
                      isMobile ? 'min-h-[68px] p-1' : 'min-h-[120px] p-2 hover:border-[#0F6CBD]/60 hover:bg-sky-50/25 dark:hover:border-[#479EF5]/60 dark:hover:bg-slate-800/60'
                    } ${
                      isToday
                        ? 'border-[#0F6CBD] bg-sky-50/40 dark:border-[#479EF5] dark:bg-sky-950/30'
                        : inCurrentMonth
                        ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                        : 'border-slate-200/60 bg-slate-50/60 opacity-65 dark:border-slate-800/60 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          isToday
                            ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {day.getDate()}
                      </span>
                      <div className="flex items-center gap-1">
                        {dayEvents.length > 0 && (
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {dayEvents.length}
                          </span>
                        )}
                        {!isMobile && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openNewEventModal(day);
                            }}
                            title={`Nuovo evento il ${day.toLocaleDateString('it-IT', {
                              day: 'numeric',
                              month: 'long',
                            })}`}
                            aria-label={`Nuovo evento il ${day.toLocaleDateString('it-IT', {
                              day: 'numeric',
                              month: 'long',
                            })}`}
                            className="flex h-5 w-5 items-center justify-center rounded-md text-slate-400 opacity-0 transition-all hover:bg-[#0F6CBD] hover:text-white group-hover/day:opacity-100 focus:opacity-100 dark:hover:bg-[#479EF5] dark:hover:text-slate-950"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className={isMobile ? 'mt-1 space-y-0.5' : 'mt-1.5 space-y-1'}>
                      {dayEvents.slice(0, isMobile ? 2 : 3).map((ev) => {
                        const evColor = resolveEventAccentColor(ev, localColorOverrides);
                        return (
                          <button
                            key={`${ev.calendarId}-${ev.id}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEvent(ev);
                            }}
                            style={{ borderLeftColor: evColor, borderLeftWidth: '3px' }}
                            className={`group/ev flex w-full items-center justify-between gap-1 rounded border border-slate-200 bg-slate-50 text-left text-slate-800 hover:border-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 ${
                              isMobile ? 'px-1 py-0.5 text-[9px]' : 'px-1.5 py-0.5 text-[11px]'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: evColor }}
                              />
                              <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-0.5">
                              <span
                                role="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditEventModal(ev);
                                }}
                                title="Modifica evento"
                                className="hidden shrink-0 rounded p-0.5 text-slate-400 hover:bg-white hover:text-[#0F6CBD] group-hover/ev:inline-flex dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
                              >
                                <Pencil className="h-2.5 w-2.5" />
                              </span>
                              <span
                                role="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setQuickColorTarget(ev);
                                }}
                                title="Cambia colore evento"
                                className="hidden shrink-0 rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 group-hover/ev:inline-flex dark:hover:bg-slate-700 dark:hover:text-white"
                              >
                                <Palette className="h-2.5 w-2.5" />
                              </span>
                            </span>
                          </button>
                        );
                      })}
                      {dayEvents.length > (isMobile ? 2 : 3) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCursorDate(startOfDay(day));
                            if (isMobile) handleChangeMobileViewMode('day');
                            else handleChangeViewMode('day');
                          }}
                          className="px-1 text-left text-[10px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                        >
                          +{dayEvents.length - (isMobile ? 2 : 3)} altri
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : effectiveViewMode === 'agenda' ? (
            <div className="mx-auto max-w-4xl space-y-3">
              {visibleDays.map((day) => {
                const dayEvents = getEventsForDay(day);
                const isToday = new Date().toDateString() === day.toDateString();
                return (
                  <div
                    key={day.toISOString()}
                    className={`rounded-xl border bg-white p-4 dark:bg-slate-900 ${
                      isToday
                        ? 'border-[#0F6CBD] dark:border-[#479EF5]'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                      <p
                        className={`font-display text-sm font-bold capitalize ${
                          isToday
                            ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {day.toLocaleDateString('it-IT', {
                          weekday: 'long',
                          day: 'numeric',
                          month: 'long',
                        })}
                      </p>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {dayEvents.length} eventi
                        </span>
                        <button
                          type="button"
                          onClick={() => openNewEventModal(day)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] transition-colors hover:border-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5] dark:hover:bg-slate-700"
                          title={`Nuovo evento il ${day.toLocaleDateString('it-IT', {
                            day: 'numeric',
                            month: 'long',
                          })}`}
                        >
                          <Plus className="h-3 w-3" />
                          <span>Nuovo</span>
                        </button>
                      </div>
                    </div>
                    {dayEvents.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => openNewEventModal(day)}
                        className="mt-2.5 flex w-full items-center justify-between rounded-lg border border-dashed border-slate-200 px-3 py-2 text-left text-xs text-slate-400 transition-colors hover:border-[#0F6CBD]/60 hover:bg-sky-50/40 hover:text-[#0F6CBD] dark:border-slate-800 dark:hover:border-[#479EF5]/60 dark:hover:bg-slate-800/50 dark:hover:text-[#479EF5]"
                      >
                        <span>Nessun impegno programmato.</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold">
                          <Plus className="h-3 w-3" />
                          Aggiungi
                        </span>
                      </button>
                    ) : (
                      <div className="mt-2.5 space-y-2">
                        {dayEvents.map((ev) => {
                          const startStr = ev.start.dateTime
                            ? new Date(ev.start.dateTime).toLocaleTimeString('it-IT', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Tutto il giorno';
                          const evColor = resolveEventAccentColor(ev, localColorOverrides);
                          return (
                            <button
                              key={`${ev.calendarId}-${ev.id}`}
                              type="button"
                              onClick={() => setSelectedEvent(ev)}
                              style={{ borderLeftColor: evColor, borderLeftWidth: '4px' }}
                              className="group/ev flex w-full items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-left hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-950/60"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: evColor }}
                                />
                                <span className="w-20 shrink-0 font-mono text-xs font-medium text-slate-500 tabular-nums">
                                  {startStr}
                                </span>
                                <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {ev.summary || '(Senza titolo)'}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {ev.hangoutLink && (
                                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                                    <Video className="h-3.5 w-3.5" /> Meet
                                  </span>
                                )}
                                <span
                                  role="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditEventModal(ev);
                                  }}
                                  title="Modifica evento"
                                  className="rounded p-1 text-slate-400 opacity-70 hover:bg-white hover:text-[#0F6CBD] group-hover/ev:opacity-100 dark:hover:bg-slate-800"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </span>
                                <span
                                  role="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setQuickColorTarget(ev);
                                  }}
                                  title="Cambia colore evento"
                                  className="rounded p-1 text-slate-400 opacity-70 hover:bg-white hover:text-[#0F6CBD] group-hover/ev:opacity-100 dark:hover:bg-slate-800"
                                >
                                  <Palette className="h-3.5 w-3.5" />
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className={`grid gap-2.5 ${
                effectiveViewMode === 'day'
                  ? 'mx-auto max-w-3xl grid-cols-1'
                  : visibleDays.length === 5
                  ? 'min-w-[680px] grid-cols-5'
                  : 'min-w-[820px] grid-cols-7'
              }`}
            >
              {visibleDays.map((day) => {
                const dayIso = day.toDateString();
                const isToday = new Date().toDateString() === dayIso;
                const dayEvents = getEventsForDay(day);

                return (
                  <div
                    key={dayIso}
                    className={`flex flex-col rounded-xl border bg-white dark:bg-slate-900 ${
                      isMobile ? 'min-h-[300px]' : 'min-h-[460px]'
                    } ${
                      isToday
                        ? 'border-[#0F6CBD] dark:border-[#479EF5]'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div
                      className={`group/dayhdr flex items-center justify-between gap-2 border-b px-3 py-2.5 ${
                        isToday
                          ? 'border-[#0F6CBD]/20 bg-sky-50/70 dark:bg-sky-950/40'
                          : 'border-slate-100 dark:border-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium uppercase text-slate-500 dark:text-slate-400">
                          {day.toLocaleDateString('it-IT', {
                            weekday: effectiveViewMode === 'day' ? 'long' : 'short',
                          })}
                        </p>
                        <p
                          className={`mt-0.5 text-lg font-bold tabular-nums ${
                            isToday
                              ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {day.getDate()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openNewEventModal(day)}
                        title={`Nuovo evento il ${day.toLocaleDateString('it-IT', {
                          day: 'numeric',
                          month: 'long',
                        })}`}
                        aria-label={`Nuovo evento il ${day.toLocaleDateString('it-IT', {
                          day: 'numeric',
                          month: 'long',
                        })}`}
                        className={
                          effectiveViewMode === 'day'
                            ? 'inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]'
                            : 'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white/90 text-slate-500 transition-colors hover:border-[#0F6CBD] hover:bg-[#0F6CBD] hover:text-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-[#479EF5] dark:hover:bg-[#479EF5] dark:hover:text-slate-950'
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {effectiveViewMode === 'day' && <span>Nuovo evento</span>}
                      </button>
                    </div>

                    <div
                      onClick={(e) => {
                        if (e.target === e.currentTarget) {
                          openNewEventModal(day);
                        }
                      }}
                      title={`Clicca per creare un evento il ${day.toLocaleDateString('it-IT', {
                        day: 'numeric',
                        month: 'long',
                      })}`}
                      className="group/daybody flex-1 cursor-pointer space-y-2 p-2"
                    >
                      {loading && dayEvents.length === 0 ? (
                        <div className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
                      ) : dayEvents.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => openNewEventModal(day)}
                          className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-transparent py-6 text-center text-[11px] text-slate-400 transition-colors hover:border-[#0F6CBD]/50 hover:bg-sky-50/40 hover:text-[#0F6CBD] dark:hover:border-[#479EF5]/50 dark:hover:bg-slate-800/50 dark:hover:text-[#479EF5]"
                        >
                          <span>Nessun evento</span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold opacity-75 group-hover/daybody:opacity-100">
                            <Plus className="h-3 w-3" />
                            Aggiungi
                          </span>
                        </button>
                      ) : (
                        dayEvents.map((ev) => {
                          const startStr = ev.start.dateTime
                            ? new Date(ev.start.dateTime).toLocaleTimeString('it-IT', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Tutto il giorno';
                          const evColor = resolveEventAccentColor(ev, localColorOverrides);
                          return (
                            <button
                              key={`${ev.calendarId}-${ev.id}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEvent(ev);
                              }}
                              style={{ borderLeftColor: evColor, borderLeftWidth: '4px' }}
                              className="group/ev w-full rounded-lg border border-slate-200 bg-slate-50/80 p-2 text-left transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/60 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-[#479EF5] dark:hover:bg-slate-800"
                            >
                              <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-500 tabular-nums dark:text-slate-400">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: evColor }}
                                  />
                                  <span>{startStr}</span>
                                </div>
                                <div className="flex items-center gap-0.5">
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openEditEventModal(ev);
                                    }}
                                    title="Modifica evento"
                                    className="rounded p-0.5 text-slate-400 opacity-0 transition-opacity hover:bg-white hover:text-[#0F6CBD] group-hover/ev:opacity-100 dark:hover:bg-slate-700"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </span>
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setQuickColorTarget(ev);
                                    }}
                                    title="Cambia colore evento (1 click)"
                                    className="rounded p-0.5 text-slate-400 opacity-0 transition-opacity hover:bg-white hover:text-[#0F6CBD] group-hover/ev:opacity-100 dark:hover:bg-slate-700"
                                  >
                                    <Palette className="h-3 w-3" />
                                  </span>
                                </div>
                              </div>
                              <p className="mt-1 line-clamp-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {ev.summary || '(Senza titolo)'}
                              </p>
                              {ev.hangoutLink && (
                                <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                                  <Video className="h-3 w-3" /> Google Meet
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Floating New Event FAB */}
      {isMobile && !showNewModal && !selectedEvent && (
        <button
          type="button"
          onClick={() => openNewEventModal(effectiveViewMode === 'day' ? cursorDate : undefined)}
          className="fixed bottom-20 right-4 z-20 inline-flex h-12 items-center gap-2 rounded-full bg-[#0F6CBD] px-4 text-xs font-semibold text-white shadow-lg transition-transform active:scale-95"
        >
          <Plus className="h-4 w-4" />
          Nuovo evento
        </button>
      )}

      {/* Mobile Calendars & Options Sheet */}
      {isMobile && mobileCalendarsOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileCalendarsOpen(false);
          }}
        >
          <div className="pb-safe max-h-[80vh] overflow-y-auto rounded-t-3xl border-t border-slate-200 bg-white px-4 pb-6 pt-3 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                I miei calendari
              </h3>
              <button
                type="button"
                onClick={() => setMobileCalendarsOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              {calendars.map((cal) => {
                const checked = selectedCalIds.includes(cal.id);
                return (
                  <label
                    key={cal.id}
                    className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-100"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCalendar(cal.id)}
                      className="h-4 w-4 rounded accent-[#0F6CBD]"
                    />
                    <span
                      className="h-3 w-3 shrink-0 rounded-sm"
                      style={{ backgroundColor: cal.backgroundColor || '#0F6CBD' }}
                    />
                    <span className="truncate font-semibold">
                      {cal.primary ? 'Calendario principale' : cal.summary}
                    </span>
                  </label>
                );
              })}
            </div>
            <label className="mt-4 flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <span>Nascondi sabato e domenica</span>
              <input
                type="checkbox"
                checked={hideWeekends}
                onChange={(e) => handleToggleHideWeekends(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0F6CBD]"
              />
            </label>
          </div>
        </div>
      )}

      {/* Selected Event Inspector Modal */}
      {selectedEvent && (() => {
        const activeColorHex = resolveEventAccentColor(selectedEvent, localColorOverrides);
        return (
          <div
            className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 ${
              isMobile ? 'p-0' : 'p-3 sm:p-4'
            }`}
          >
            <div
              className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 ${
                isMobile
                  ? 'h-dvh-screen pt-safe pb-safe rounded-none border-0'
                  : 'max-h-[calc(100vh-1.5rem)] max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Sticky Header */}
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div className="flex min-w-0 items-start gap-3">
                  <div
                    className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white shadow-xs"
                    style={{ backgroundColor: activeColorHex }}
                  >
                    <CalendarIcon className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                      {selectedEvent.summary || '(Senza titolo)'}
                    </h3>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {selectedEvent.start.dateTime
                          ? `${new Date(selectedEvent.start.dateTime).toLocaleString('it-IT', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}${
                              selectedEvent.end?.dateTime
                                ? ` – ${new Date(selectedEvent.end.dateTime).toLocaleTimeString('it-IT', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''
                            }`
                          : selectedEvent.start.date}
                      </span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Chiudi finestra evento"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Responsive 2-Column Body */}
              <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                  {/* Details Column */}
                  <div className="space-y-2.5 text-xs text-slate-700 md:col-span-7 dark:text-slate-300">
                    {selectedEvent.location && (
                      <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
                        <div className="flex min-w-0 items-start gap-2">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="break-words">{selectedEvent.location}</span>
                        </div>
                        {isLikelyPhysicalLocation(selectedEvent.location) && (
                          <button
                            type="button"
                            onClick={() =>
                              setOsmMapTarget({
                                address: selectedEvent.location || '',
                                mode: 'view',
                              })
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                            title="Apri mappa gratuita OpenStreetMap"
                          >
                            <MapPin className="h-3 w-3" />
                            Mappa
                          </button>
                        )}
                      </div>
                    )}
                    {selectedEvent.hangoutLink && (
                      <a
                        href={selectedEvent.hangoutLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-50 px-3 py-2 font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:bg-sky-950/60 dark:text-[#479EF5]"
                      >
                        <Video className="h-4 w-4" />
                        Partecipa con Google Meet
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {selectedEvent.attendees && selectedEvent.attendees.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <Users className="h-3.5 w-3.5 shrink-0" />
                          <span>Partecipanti ({selectedEvent.attendees.length})</span>
                        </div>
                        <div className="zeno-scroll max-h-24 space-y-0.5 overflow-y-auto pr-1 text-[11px]">
                          {selectedEvent.attendees.map((a) => (
                            <p key={a.email} className="truncate">
                              {a.displayName ? `${a.displayName} (${a.email})` : a.email}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedEvent.description ? (
                      <div className="zeno-scroll max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed dark:border-slate-800 dark:bg-slate-950">
                        {selectedEvent.description}
                      </div>
                    ) : (
                      !selectedEvent.location &&
                      !selectedEvent.hangoutLink &&
                      (!selectedEvent.attendees || selectedEvent.attendees.length === 0) && (
                        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400 dark:border-slate-800">
                          Nessun dettaglio aggiuntivo per questo evento.
                        </p>
                      )
                    )}
                  </div>

                  {/* 1-Click 24-Color Picker Column */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 md:col-span-5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        <Palette className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        Colore (1 click)
                      </span>
                      <button
                        type="button"
                        disabled={savingColorId === selectedEvent.id}
                        onClick={() => void handleChangeEventColor(selectedEvent, null)}
                        className="text-[11px] font-medium text-slate-500 hover:text-[#0F6CBD] dark:text-slate-400 dark:hover:text-[#479EF5]"
                      >
                        Predefinito
                      </button>
                    </div>
                    <div className="mt-2.5 grid grid-cols-6 gap-1.5">
                      {ZENO_EVENT_COLORS.map((c) => {
                        const isSelected = activeColorHex.toLowerCase() === c.hex.toLowerCase();
                        return (
                          <button
                            key={c.id}
                            type="button"
                            disabled={savingColorId === selectedEvent.id}
                            onClick={() => void handleChangeEventColor(selectedEvent, c)}
                            title={c.name}
                            aria-label={`Imposta colore ${c.name}`}
                            style={{ backgroundColor: c.hex }}
                            className={`flex h-6.5 w-6.5 items-center justify-center rounded-full border-2 transition-transform hover:scale-110 ${
                              isSelected
                                ? 'border-slate-900 ring-2 ring-slate-900/20 dark:border-white dark:ring-white/30'
                                : 'border-white/90 dark:border-slate-900'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3 text-white drop-shadow-xs" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="flex flex-wrap shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50">
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => setConfirmDeleteTarget(selectedEvent)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Elimina evento
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => openEditEventModal(selectedEvent)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Modifica evento
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEvent(null)}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Chiudi
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick 1-Click Color Modal directly from Calendar Cards */}
      {quickColorTarget && (() => {
        const activeColorHex = resolveEventAccentColor(quickColorTarget, localColorOverrides);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setQuickColorTarget(null);
            }}
          >
            <div className="flex max-h-[calc(100vh-1.5rem)] w-full max-w-sm flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex shrink-0 items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Colore evento
                  </p>
                  <h4 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {quickColorTarget.summary || '(Senza titolo)'}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickColorTarget(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="zeno-scroll mt-3.5 grid min-h-0 flex-1 grid-cols-6 gap-2.5 overflow-y-auto py-0.5">
                {ZENO_EVENT_COLORS.map((c) => {
                  const isSelected = activeColorHex.toLowerCase() === c.hex.toLowerCase();
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => void handleChangeEventColor(quickColorTarget, c)}
                      title={c.name}
                      style={{ backgroundColor: c.hex }}
                      className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-110 ${
                        isSelected
                          ? 'border-slate-900 ring-2 ring-slate-900/20 dark:border-white dark:ring-white/30'
                          : 'border-white dark:border-slate-900'
                      }`}
                    >
                      {isSelected && <Check className="h-4 w-4 text-white drop-shadow-xs" />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 flex shrink-0 justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleChangeEventColor(quickColorTarget, null)}
                  className="text-xs font-medium text-slate-500 hover:text-[#0F6CBD] dark:text-slate-400"
                >
                  Ripristina predefinito
                </button>
                <button
                  type="button"
                  onClick={() => setQuickColorTarget(null)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300"
                >
                  Chiudi
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* New / Edit Event Modal */}
      {showNewModal && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 ${
            isMobile ? 'p-0' : 'p-3 sm:p-4'
          }`}
        >
          <div
            className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 ${
              isMobile
                ? 'h-dvh-screen pt-safe pb-safe rounded-none border-0'
                : 'max-h-[calc(100vh-1.5rem)] max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {editingEvent
                  ? 'Modifica evento in Google Calendar'
                  : 'Nuovo evento in Google Calendar'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowNewModal(false);
                  setEditingEvent(null);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Titolo evento
                </label>
                <input
                  type="text"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Es. Allineamento settimanale team"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950/40">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={isAllDay}
                    onChange={(e) => handleToggleAllDay(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  Evento tutto il giorno
                </label>
                {editingEvent && (
                  <span className="text-[11px] text-slate-400">
                    Modifica diretta sincronizzata su Google Calendar
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {isAllDay ? 'Data inizio' : 'Inizio'}
                  </label>
                  <input
                    type={isAllDay ? 'date' : 'datetime-local'}
                    value={startDt}
                    onChange={(e) => setStartDt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {isAllDay ? 'Data fine' : 'Fine'}
                  </label>
                  <input
                    type={isAllDay ? 'date' : 'datetime-local'}
                    value={endDt}
                    onChange={(e) => setEndDt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div className="relative">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Partecipanti
                  </label>
                  <div
                    onClick={() => attendeeInputRef.current?.focus()}
                    className="mt-1 flex min-h-[36px] flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus-within:border-[#0F6CBD] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {attendeeEmails.map((em) => {
                      const matched = contactByEmailMap.get(em.trim().toLowerCase());
                      const editMatch = editingEvent?.attendees?.find(
                        (a) => a.email?.toLowerCase() === em.trim().toLowerCase()
                      );
                      const label = matched?.name || editMatch?.displayName || em;
                      return (
                        <span
                          key={em.toLowerCase()}
                          title={em}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-slate-100"
                        >
                          <span className="truncate">{label}</span>
                          {label.toLowerCase() !== em.toLowerCase() && (
                            <span className="hidden truncate text-[10px] text-slate-500 sm:inline dark:text-slate-400">
                              &lt;{em}&gt;
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeAttendeeEmail(em);
                            }}
                            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-sky-100 hover:text-red-600 dark:hover:bg-slate-800"
                            aria-label={`Rimuovi ${em}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      );
                    })}
                    <input
                      ref={attendeeInputRef}
                      type="text"
                      value={attendeeInput}
                      onFocus={() => setAttendeeDropdownOpen(true)}
                      onBlur={() => {
                        if (attendeeInput.includes('@')) {
                          if (addAttendeeEmail(attendeeInput)) {
                            setAttendeeInput('');
                          }
                        }
                        setAttendeeDropdownOpen(false);
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (/[,;\n]/.test(val)) {
                          const segments = val.split(/[,;\n]/);
                          const trailing = segments.pop() ?? '';
                          const toCommit = segments.join(',');
                          if (toCommit.trim()) {
                            addAttendeeEmail(toCommit);
                          }
                          setAttendeeInput(trailing.trimStart());
                        } else {
                          setAttendeeInput(val);
                        }
                        setAttendeeDropdownOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown' && attendeeSuggestions.length > 0) {
                          e.preventDefault();
                          setAttendeeDropdownOpen(true);
                          setAttendeeHighlightIdx((prev) => (prev + 1) % attendeeSuggestions.length);
                        } else if (e.key === 'ArrowUp' && attendeeSuggestions.length > 0) {
                          e.preventDefault();
                          setAttendeeDropdownOpen(true);
                          setAttendeeHighlightIdx((prev) =>
                            prev <= 0 ? attendeeSuggestions.length - 1 : prev - 1
                          );
                        } else if (e.key === 'Enter' || (e.key === 'Tab' && attendeeInput.trim() && attendeeSuggestions.length > 0)) {
                          if (attendeeDropdownOpen && attendeeSuggestions.length > 0) {
                            e.preventDefault();
                            const picked =
                              attendeeSuggestions[attendeeHighlightIdx] || attendeeSuggestions[0];
                            if (picked) handleSelectAttendeeContact(picked);
                          } else if (e.key === 'Enter' && attendeeInput.trim()) {
                            e.preventDefault();
                            if (addAttendeeEmail(attendeeInput)) {
                              setAttendeeInput('');
                              setAttendeeDropdownOpen(false);
                            }
                          }
                        } else if (e.key === 'Backspace' && !attendeeInput && attendeeEmails.length > 0) {
                          removeAttendeeEmail(attendeeEmails[attendeeEmails.length - 1]);
                        } else if (e.key === 'Escape' && attendeeDropdownOpen) {
                          e.preventDefault();
                          e.stopPropagation();
                          setAttendeeDropdownOpen(false);
                        }
                      }}
                      placeholder={
                        attendeeEmails.length === 0
                          ? 'Cerca per nome o email nei Contatti...'
                          : 'Aggiungi partecipante...'
                      }
                      className="min-w-[160px] flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                    />
                  </div>

                  {attendeeDropdownOpen && attendeeInput.trim().length > 0 && (
                    <div className="zeno-scroll absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800">
                      {attendeeSuggestions.length > 0 ? (
                        attendeeSuggestions.map((c, idx) => (
                          <button
                            key={`${c.source}-${c.resourceName}-${c.email}`}
                            type="button"
                            onMouseEnter={() => setAttendeeHighlightIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectAttendeeContact(c);
                            }}
                            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                              idx === attendeeHighlightIdx
                                ? 'bg-sky-50 dark:bg-slate-700'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-700/70'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <UserAvatar
                                name={c.name}
                                email={c.email}
                                photoUrl={c.photoUrl}
                                contacts={contacts}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                  {c.name || c.email}
                                </p>
                                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {c.email}
                                  {c.organization ? ` · ${c.organization}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 text-[10px] font-medium text-slate-400">
                              {c.source === 'directory' ? 'Directory' : 'Contatti'}
                            </span>
                          </button>
                        ))
                      ) : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(attendeeInput.trim()) ? (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            if (addAttendeeEmail(attendeeInput)) {
                              setAttendeeInput('');
                              setAttendeeDropdownOpen(false);
                            }
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-700"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Invita {attendeeInput.trim()}</span>
                        </button>
                      ) : (
                        <p className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                          Nessun contatto trovato per «{attendeeInput.trim()}». Inserisci l’indirizzo email completo.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Luogo o indirizzo
                  </label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Via Roma 10, Milano oppure Sala Riunioni A"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setOsmMapTarget({
                          address: location.trim(),
                          mode: 'form',
                        })
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                      title="Cerca o verifica l’indirizzo su OpenStreetMap (gratuito)"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      Mappa
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={addMeetLink}
                    disabled={Boolean(editingEvent?.hangoutLink)}
                    onChange={(e) => setAddMeetLink(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#0F6CBD] disabled:opacity-60"
                  />
                  {editingEvent?.hangoutLink
                    ? 'Link Google Meet già collegato a questo evento'
                    : 'Genera automaticamente link Google Meet'}
                </label>
                {newEventColor && (
                  <button
                    type="button"
                    onClick={() => setNewEventColor(null)}
                    className="text-[11px] font-medium text-slate-500 hover:text-[#0F6CBD]"
                  >
                    Ripristina colore ({newEventColor.name})
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Colore evento (opzionale)
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ZENO_EVENT_COLORS.map((c) => {
                    const active = newEventColor?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setNewEventColor(active ? null : c)}
                        title={c.name}
                        style={{ backgroundColor: c.hex }}
                        className={`flex h-5.5 w-5.5 items-center justify-center rounded-full border-2 transition-transform hover:scale-110 ${
                          active
                            ? 'border-slate-900 ring-2 ring-slate-900/20 dark:border-white'
                            : 'border-white dark:border-slate-900'
                        }`}
                      >
                        {active && <Check className="h-3 w-3 text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Descrizione / Ordine del giorno
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex shrink-0 justify-end gap-2.5 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => {
                  setShowNewModal(false);
                  setEditingEvent(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={!summary.trim() || mutating}
                onClick={() => void handleSaveEventNow()}
                className="rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {editingEvent ? 'Salva modifiche' : 'Salva evento'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title="Eliminare questo evento?"
        description="L’evento verrà rimosso definitivamente da Google Calendar."
        details={
          confirmDeleteTarget
            ? [confirmDeleteTarget.summary || '(Senza titolo)']
            : undefined
        }
        confirmLabel="Elimina evento"
        variant="danger"
        loading={mutating}
        onConfirm={() => void handleConfirmDeleteEvent()}
        onCancel={() => setConfirmDeleteTarget(null)}
      />

      <OsmMapModal
        open={Boolean(osmMapTarget)}
        initialAddress={osmMapTarget?.address || ''}
        onClose={() => setOsmMapTarget(null)}
        onApplyToLocationField={
          osmMapTarget?.mode === 'form' ? (addr) => setLocation(addr) : undefined
        }
        onNotify={onNotify}
      />
    </div>
  );
};
