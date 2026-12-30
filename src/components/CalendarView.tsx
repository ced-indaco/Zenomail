import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe,
  GripVertical,
  Lock,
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

function addDaysToYmd(ymd: string, delta: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + delta));
  return d.toISOString().slice(0, 10);
}

function diffYmdDays(fromYmd: string, toYmd: string): number {
  const a = fromYmd.split('-').map(Number);
  const b = toYmd.split('-').map(Number);
  if (a.length !== 3 || b.length !== 3 || a.some(Number.isNaN) || b.some(Number.isNaN)) return 0;
  const utcA = Date.UTC(a[0], a[1] - 1, a[2]);
  const utcB = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((utcB - utcA) / 86_400_000);
}

function toLocalYmd(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function ymdToLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function formatHourLabel(hour: number): string {
  return String(hour).padStart(2, '0');
}

function formatMinutesHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getEventKey(ev: WorkspaceEvent): string {
  return `${ev.calendarId || 'primary'}:${ev.id}`;
}

function isEventAllDay(ev: WorkspaceEvent): boolean {
  return !ev.start.dateTime && Boolean(ev.start.date);
}

const DEFAULT_WORK_START_HOUR = 8;
const DEFAULT_WORK_END_HOUR = 19; // Renders hour rows 08..18 inclusive (22 x 30-min slots)
const HOLIDAY_BAND_START_MIN = 9 * 60;
const HOLIDAY_BAND_END_MIN = 18 * 60;
const HOLIDAY_GRAY_HEX = '#64748B';
const SLOT_MINUTES = 30;
const SLOT_HEIGHT_PX = 28; // 56px per hour
const CALENDAR_STATE_STORAGE_PREFIX = 'zeno_cal_state_v1:';
const CALENDAR_SELECTION_SYNC_EVENT = 'zeno:calendar-selection-changed';
const VALID_VIEW_MODES: CalendarViewMode[] = ['day', 'workweek', 'week', 'month', 'agenda'];
const VALID_MOBILE_VIEW_MODES: ('agenda' | 'day' | 'month')[] = ['agenda', 'day', 'month'];

type EventAvailability = 'busy' | 'free';
type EventVisibility = 'private' | 'public';

interface PersistedEventMeta {
  availability?: EventAvailability;
  visibility?: EventVisibility;
}

interface PersistedCalendarState {
  selectedCalIds?: string[];
  viewMode?: CalendarViewMode;
  mobileViewMode?: 'agenda' | 'day' | 'month';
  hideWeekends?: boolean;
  showFullDayHours?: boolean;
  calendarViews?: Record<string, CalendarViewMode>;
  eventMeta?: Record<string, PersistedEventMeta>;
}

function getEventMetaKey(calendarId: string | undefined, eventId: string): string {
  return `${calendarId || 'primary'}:${eventId}`;
}

function resolveEventAvailability(
  ev: WorkspaceEvent,
  metaOverrides?: Record<string, PersistedEventMeta>
): EventAvailability {
  const key = getEventMetaKey(ev.calendarId, ev.id);
  const localVal = metaOverrides?.[key]?.availability;
  if (localVal === 'busy' || localVal === 'free') return localVal;

  const custom = ev.extendedProperties?.private?.zenoAvailability;
  if (custom === 'busy' || custom === 'free') return custom;

  const nativeTransparency = (ev as { transparency?: string }).transparency;
  if (nativeTransparency === 'transparent') return 'free';
  if (nativeTransparency === 'opaque') return 'busy';

  return 'busy';
}

function resolveEventVisibility(
  ev: WorkspaceEvent,
  metaOverrides?: Record<string, PersistedEventMeta>
): EventVisibility {
  const key = getEventMetaKey(ev.calendarId, ev.id);
  const localVal = metaOverrides?.[key]?.visibility;
  if (localVal === 'private' || localVal === 'public') return localVal;

  const custom = ev.extendedProperties?.private?.zenoVisibility;
  if (custom === 'private' || custom === 'public') return custom;

  const nativeVisibility = (ev as { visibility?: string }).visibility;
  if (nativeVisibility === 'public') return 'public';
  if (nativeVisibility === 'private' || nativeVisibility === 'confidential') return 'private';

  return 'private';
}

async function patchCalendarEventSafely(
  token: string,
  calendarId: string,
  editingEvent: WorkspaceEvent,
  payload: {
    summary: string;
    description: string;
    location: string;
    isAllDay: boolean;
    startDateTime: string;
    endDateTime: string;
    attendees: string[];
    addMeetLink: boolean;
    colorOption: CalendarEventColorOption | null;
  }
): Promise<WorkspaceEvent> {
  const safeCalId = (calendarId || 'primary').trim() || 'primary';
  const safeEventId = (editingEvent.id || '').trim();
  if (!safeEventId) {
    throw new Error('Identificativo evento mancante: ricarica il calendario e riprova.');
  }

  const wasAllDay = isEventAllDay(editingEvent);
  const fallbackStart = new Date();
  fallbackStart.setMinutes(0, 0, 0);

  let startObj: Record<string, string | null>;
  let endObj: Record<string, string | null>;

  if (payload.isAllDay) {
    const startYmd = (payload.startDateTime || editingEvent.start?.date || toLocalYmd(fallbackStart)).slice(0, 10);
    const rawEndYmd = (payload.endDateTime || startYmd).slice(0, 10);
    const validStartYmd = /^\d{4}-\d{2}-\d{2}$/.test(startYmd) ? startYmd : toLocalYmd(fallbackStart);
    const validEndYmd =
      /^\d{4}-\d{2}-\d{2}$/.test(rawEndYmd) && rawEndYmd >= validStartYmd ? rawEndYmd : validStartYmd;
    const exclusiveEnd = addDaysToYmd(validEndYmd, 1);

    startObj = wasAllDay
      ? { date: validStartYmd }
      : { date: validStartYmd, dateTime: null };
    endObj = wasAllDay
      ? { date: exclusiveEnd }
      : { date: exclusiveEnd, dateTime: null };
  } else {
    let parsedStart = payload.startDateTime ? new Date(payload.startDateTime) : new Date(NaN);
    if (Number.isNaN(parsedStart.getTime()) && editingEvent.start?.dateTime) {
      parsedStart = new Date(editingEvent.start.dateTime);
    }
    if (Number.isNaN(parsedStart.getTime())) {
      throw new Error('Data o ora di inizio non valida.');
    }

    let parsedEnd = payload.endDateTime ? new Date(payload.endDateTime) : new Date(NaN);
    if (Number.isNaN(parsedEnd.getTime()) && editingEvent.end?.dateTime) {
      parsedEnd = new Date(editingEvent.end.dateTime);
    }
    if (Number.isNaN(parsedEnd.getTime()) || parsedEnd.getTime() <= parsedStart.getTime()) {
      parsedEnd = new Date(parsedStart.getTime() + 60 * 60_000);
    }

    startObj = wasAllDay
      ? { dateTime: parsedStart.toISOString(), date: null }
      : {
          dateTime: parsedStart.toISOString(),
          ...(editingEvent.start?.timeZone ? { timeZone: editingEvent.start.timeZone } : {}),
        };
    endObj = wasAllDay
      ? { dateTime: parsedEnd.toISOString(), date: null }
      : {
          dateTime: parsedEnd.toISOString(),
          ...(editingEvent.end?.timeZone ? { timeZone: editingEvent.end.timeZone } : {}),
        };
  }

  const existingAttendeeByEmail = new Map<string, NonNullable<WorkspaceEvent['attendees']>[number]>();
  for (const att of editingEvent.attendees || []) {
    if (att?.email) {
      existingAttendeeByEmail.set(att.email.trim().toLowerCase(), att);
    }
  }
  const cleanAttendees = payload.attendees
    .map((em) => em.trim())
    .filter((em) => em && em.includes('@'))
    .map((email) => {
      const existing = existingAttendeeByEmail.get(email.toLowerCase());
      return existing ? { ...existing, email } : { email };
    });

  const body: Record<string, unknown> = {
    summary: payload.summary.trim() || 'Nuova riunione',
    description: payload.description ?? '',
    location: payload.location ?? '',
    start: startObj,
    end: endObj,
  };

  if (cleanAttendees.length > 0 || (editingEvent.attendees && editingEvent.attendees.length > 0)) {
    body.attendees = cleanAttendees;
  }

  // Only include colorId / extendedProperties when setting a color or clearing one that already exists.
  // Sending { colorId: null, extendedProperties: { private: { zenoColor: null } } } unnecessarily triggers 400 "Required" on some Google Calendar events.
  const hadGoogleColor = Boolean(editingEvent.colorId);
  const hadZenoColor = Boolean(editingEvent.extendedProperties?.private?.zenoColor);
  if (payload.colorOption) {
    body.colorId = payload.colorOption.googleColorId;
    body.extendedProperties = {
      private: {
        ...(editingEvent.extendedProperties?.private || {}),
        zenoColor: payload.colorOption.hex,
      },
    };
  } else {
    if (hadGoogleColor) {
      body.colorId = null;
    }
    if (hadZenoColor) {
      body.extendedProperties = {
        private: {
          ...(editingEvent.extendedProperties?.private || {}),
          zenoColor: null,
        },
      };
    }
  }

  const shouldCreateMeet = Boolean(payload.addMeetLink && !editingEvent.hangoutLink);
  if (shouldCreateMeet) {
    body.conferenceData = {
      createRequest: {
        requestId: `zeno-upd-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  const query = shouldCreateMeet ? '?conferenceDataVersion=1' : '';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(safeCalId)}/events/${encodeURIComponent(safeEventId)}${query}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );

  if (res.status === 401) {
    throw new WorkspaceAuthError();
  }
  if (!res.ok) {
    let errMsg = `Errore aggiornamento evento (${res.status})`;
    try {
      const errBody = (await res.json()) as {
        error?: { message?: string; errors?: { message?: string; reason?: string }[] };
      };
      const detail = errBody?.error?.errors?.[0]?.message || errBody?.error?.message;
      if (detail) errMsg = detail;
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(errMsg);
  }
  if (res.status === 204) return editingEvent;
  return (await res.json()) as WorkspaceEvent;
}

function getCalendarStateStorageKey(accountKey: string): string {
  const safe = (accountKey || 'default').trim().toLowerCase() || 'default';
  return `${CALENDAR_STATE_STORAGE_PREFIX}${encodeURIComponent(safe)}`;
}

function getCalendarAccountKey(calList: WorkspaceCalendar[]): string {
  const primary = calList.find((c) => c.primary)?.id?.trim().toLowerCase();
  if (primary) return primary;
  return 'default';
}

function readPersistedCalendarState(accountKey: string): PersistedCalendarState | null {
  try {
    const raw = localStorage.getItem(getCalendarStateStorageKey(accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as PersistedCalendarState;
  } catch {
    return null;
  }
}

function writePersistedCalendarState(
  accountKey: string,
  patch: Partial<PersistedCalendarState>
): void {
  try {
    const existing = readPersistedCalendarState(accountKey) || {};
    const next: PersistedCalendarState = {
      ...existing,
      ...patch,
    };
    localStorage.setItem(getCalendarStateStorageKey(accountKey), JSON.stringify(next));
  } catch {
    // ignore storage quota/privacy errors
  }
}

function emitCalendarSelectionSync(accountKey: string, selectedCalIds: string[]): void {
  try {
    window.dispatchEvent(
      new CustomEvent(CALENDAR_SELECTION_SYNC_EVENT, {
        detail: {
          storageKey: getCalendarStateStorageKey(accountKey),
          selectedCalIds,
        },
      })
    );
  } catch {
    // ignore environments without CustomEvent support
  }
}

function haveSameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((id) => setA.has(id));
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

function isWritableCalendar(cal?: WorkspaceCalendar | null): boolean {
  if (!cal) return false;
  if (isHolidayCalendar(cal)) return false;
  const role = (cal.accessRole || '').toLowerCase();
  if (!role) return true;
  return role === 'owner' || role === 'writer';
}

function isHolidayEvent(ev: WorkspaceEvent, holidayCalIds: Set<string>): boolean {
  if (ev.calendarId && holidayCalIds.has(ev.calendarId)) return true;
  const calIdLower = (ev.calendarId || '').toLowerCase();
  return calIdLower.includes('#holiday@') || calIdLower.includes('holiday@group.v.calendar.google.com');
}

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [15, 108, 189]; // fallback #0F6CBD
}

function shiftHexColor(hex: string, amount: number): string {
  const [r, g, b] = parseHexToRgb(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amount));
  const mix = (c: number) => Math.max(0, Math.min(255, Math.round(c + (target - c) * t)));
  const toHex = (c: number) => c.toString(16).padStart(2, '0');
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
}

function getRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

interface EventSurfaceTheme {
  baseHex: string;
  isLightBg: boolean;
  style: React.CSSProperties;
  mutedTextColor: string;
  iconHoverClass: string;
  subtleBadgeClass: string;
}

function getEventSurfaceTheme(baseHex: string, compact = false): EventSurfaceTheme {
  const lum = getRelativeLuminance(baseHex);
  const isLightBg = lum > 0.24;
  const topHex = shiftHexColor(baseHex, isLightBg ? 0.16 : 0.14);
  const bottomHex = shiftHexColor(baseHex, isLightBg ? -0.09 : -0.14);
  const borderHex = shiftHexColor(baseHex, isLightBg ? -0.22 : -0.26);
  const textColor = isLightBg ? '#0F172A' : '#FFFFFF';
  const mutedTextColor = isLightBg ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.88)';

  const style: React.CSSProperties = {
    backgroundColor: baseHex,
    backgroundImage: `linear-gradient(180deg, ${topHex} 0%, ${baseHex} 48%, ${bottomHex} 100%)`,
    borderColor: borderHex,
    color: textColor,
    boxShadow: compact
      ? `inset 0 1px 0 rgba(255,255,255,${isLightBg ? 0.42 : 0.24}), 0 1px 2px rgba(15,23,42,0.16)`
      : `inset 0 1px 0 rgba(255,255,255,${isLightBg ? 0.45 : 0.28}), inset 0 -1px 0 rgba(0,0,0,0.14), 0 2px 5px -1px rgba(15,23,42,0.22), 0 1px 2px rgba(15,23,42,0.12)`,
  };

  return {
    baseHex,
    isLightBg,
    style,
    mutedTextColor,
    iconHoverClass: isLightBg
      ? 'text-slate-800/75 hover:bg-slate-900/10 hover:text-slate-950'
      : 'text-white/80 hover:bg-white/20 hover:text-white',
    subtleBadgeClass: isLightBg
      ? 'bg-slate-900/10 text-slate-900'
      : 'bg-white/20 text-white',
  };
}

interface DraggedEventState {
  event: WorkspaceEvent;
  isAllDay: boolean;
  durationMs: number;
  offsetMinutes: number;
}

interface DropPreviewState {
  dayYmd: string;
  startMinutes: number | null; // null => all-day strip
}

interface DayTimedEventLayout {
  event: WorkspaceEvent;
  actualStartMin: number;
  actualEndMin: number;
  startsBeforeDay: boolean;
  endsAfterDay: boolean;
  colIndex: number;
  colCount: number;
}

function getTimedEventSegmentForDay(
  ev: WorkspaceEvent,
  day: Date
): { startMin: number; endMin: number; startsBeforeDay: boolean; endsAfterDay: boolean } | null {
  if (isEventAllDay(ev) || !ev.start.dateTime) return null;
  const dayStart = startOfDay(day).getTime();
  const dayEnd = dayStart + 86_400_000;
  const evStart = new Date(ev.start.dateTime).getTime();
  const rawEnd = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : evStart + 60 * 60_000;
  const evEnd = Math.max(rawEnd, evStart + 15 * 60_000);
  if (evEnd <= dayStart || evStart >= dayEnd) return null;
  const startMin = Math.max(0, (evStart - dayStart) / 60_000);
  const endMin = Math.min(24 * 60, (evEnd - dayStart) / 60_000);
  return {
    startMin,
    endMin,
    startsBeforeDay: evStart < dayStart,
    endsAfterDay: evEnd > dayEnd,
  };
}

function layoutTimedEvents(
  items: {
    event: WorkspaceEvent;
    startMin: number;
    endMin: number;
    startsBeforeDay: boolean;
    endsAfterDay: boolean;
  }[]
): DayTimedEventLayout[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (a.startMin !== b.startMin) return a.startMin - b.startMin;
    return b.endMin - a.endMin;
  });

  const clusters: (typeof sorted)[] = [];
  let currentCluster: typeof sorted = [];
  let clusterEnd = -1;

  for (const item of sorted) {
    if (currentCluster.length === 0 || item.startMin < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const out: DayTimedEventLayout[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: { item: (typeof sorted)[number]; colIndex: number }[] = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.startMin);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.endMin);
      } else {
        laneEnds[lane] = item.endMin;
      }
      assigned.push({ item, colIndex: lane });
    }
    const colCount = Math.max(1, laneEnds.length);
    for (const { item, colIndex } of assigned) {
      out.push({
        event: item.event,
        actualStartMin: item.startMin,
        actualEndMin: item.endMin,
        startsBeforeDay: item.startsBeforeDay,
        endsAfterDay: item.endsAfterDay,
        colIndex,
        colCount,
      });
    }
  }
  return out;
}

function getAllDayEventsForDay(events: WorkspaceEvent[], day: Date): WorkspaceEvent[] {
  const dayYmd = toLocalYmd(day);
  return events.filter((ev) => {
    if (!isEventAllDay(ev) || !ev.start.date) return false;
    const startYmd = ev.start.date.slice(0, 10);
    const rawEndYmd = ev.end?.date ? ev.end.date.slice(0, 10) : '';
    const inclusiveEnd = rawEndYmd ? subtractOneDayIsoDate(rawEndYmd) : startYmd;
    const effectiveEnd = inclusiveEnd >= startYmd ? inclusiveEnd : startYmd;
    return dayYmd >= startYmd && dayYmd <= effectiveEnd;
  });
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
    return 'workweek';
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
  const activeAccountKeyRef = useRef<string>('default');
  const hydratedAccountKeyRef = useRef<string | null>(null);
  const lastHydratedFetchSigRef = useRef<string | null>(null);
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
  const [newEventCalendarId, setNewEventCalendarId] = useState<string>('');
  const [newEventColor, setNewEventColor] = useState<CalendarEventColorOption | null>(null);
  const [newEventAvailability, setNewEventAvailability] = useState<EventAvailability>('busy');
  const [newEventVisibility, setNewEventVisibility] = useState<EventVisibility>('private');
  const [eventMetaOverrides, setEventMetaOverrides] = useState<Record<string, PersistedEventMeta>>(
    () => readPersistedCalendarState('default')?.eventMeta || {}
  );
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

  // Time grid & drag-and-drop state (Google Calendar-style)
  const [showFullDayHours, setShowFullDayHours] = useState(false);
  const [draggedEvent, setDraggedEvent] = useState<DraggedEventState | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreviewState | null>(null);
  const [movingEventKey, setMovingEventKey] = useState<string | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!draggedEvent) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraggedEvent(null);
        setDropPreview(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [draggedEvent]);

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

  const persistEventMeta = useCallback(
    (calendarId: string | undefined, eventId: string, meta: PersistedEventMeta | null) => {
      if (!eventId) return;
      const key = getEventMetaKey(calendarId, eventId);
      setEventMetaOverrides((prev) => {
        const next = { ...prev };
        if (meta) {
          next[key] = {
            availability: meta.availability === 'free' ? 'free' : 'busy',
            visibility: meta.visibility === 'public' ? 'public' : 'private',
          };
        } else {
          delete next[key];
        }
        writePersistedCalendarState(activeAccountKeyRef.current, { eventMeta: next });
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
    writePersistedCalendarState(activeAccountKeyRef.current, { viewMode: mode });
    try {
      localStorage.setItem('zeno_cal_view', mode);
    } catch {
      // ignore
    }
  };

  const handleChangeMobileViewMode = (mode: 'agenda' | 'day' | 'month') => {
    setMobileViewMode(mode);
    writePersistedCalendarState(activeAccountKeyRef.current, { mobileViewMode: mode });
    try {
      localStorage.setItem('zeno_cal_mobile_view', mode);
    } catch {
      // ignore
    }
  };

  const handleToggleHideWeekends = (next: boolean) => {
    setHideWeekends(next);
    writePersistedCalendarState(activeAccountKeyRef.current, { hideWeekends: next });
    try {
      localStorage.setItem('zeno_cal_hide_weekends', String(next));
    } catch {
      // ignore
    }
  };

  const handleToggleFullDayHours = () => {
    setShowFullDayHours((prev) => {
      const next = !prev;
      writePersistedCalendarState(activeAccountKeyRef.current, { showFullDayHours: next });
      return next;
    });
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

  const loadCalendarData = useCallback(async (force = false) => {
    const timeMin = dateRange.start.toISOString();
    const timeMax = dateRange.end.toISOString();
    const currentSig = `${activeAccountKeyRef.current}|${timeMin}|${timeMax}|${[...selectedCalIds]
      .sort()
      .join(',')}`;
    if (!force && lastHydratedFetchSigRef.current === currentSig) {
      lastHydratedFetchSigRef.current = null;
      return;
    }

    setLoading(true);
    try {
      const calList = await listCalendars(token);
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

      let baseIds: string[];
      const isFirstHydration = hydratedAccountKeyRef.current !== accountKey;

      if (isFirstHydration) {
        const persisted = readPersistedCalendarState(accountKey);
        if (persisted?.viewMode && VALID_VIEW_MODES.includes(persisted.viewMode)) {
          setViewMode(persisted.viewMode);
        }
        if (
          persisted?.mobileViewMode &&
          VALID_MOBILE_VIEW_MODES.includes(persisted.mobileViewMode)
        ) {
          setMobileViewMode(persisted.mobileViewMode);
        }
        if (typeof persisted?.hideWeekends === 'boolean') {
          setHideWeekends(persisted.hideWeekends);
        }
        if (typeof persisted?.showFullDayHours === 'boolean') {
          setShowFullDayHours(persisted.showFullDayHours);
        }
        if (persisted?.eventMeta && typeof persisted.eventMeta === 'object') {
          setEventMetaOverrides(persisted.eventMeta);
        } else {
          setEventMetaOverrides({});
        }

        const savedIds = Array.isArray(persisted?.selectedCalIds)
          ? persisted.selectedCalIds.filter((id) => typeof id === 'string' && validCalIdSet.has(id))
          : [];
        baseIds = savedIds.length > 0 ? savedIds : fallbackBaseIds;
        hydratedAccountKeyRef.current = accountKey;
      } else {
        const activeValid = selectedCalIds.filter((id) => validCalIdSet.has(id));
        baseIds = activeValid.length > 0 ? activeValid : fallbackBaseIds;
      }

      const effectiveIds = Array.from(new Set([...baseIds, ...holidayCalIds]));
      if (isFirstHydration) {
        writePersistedCalendarState(accountKey, { selectedCalIds: effectiveIds });
        emitCalendarSelectionSync(accountKey, effectiveIds);
        const nextSig = `${accountKey}|${timeMin}|${timeMax}|${[...effectiveIds].sort().join(',')}`;
        if (!haveSameIdSet(selectedCalIds, effectiveIds)) {
          lastHydratedFetchSigRef.current = nextSig;
        }
      }

      setSelectedCalIds((prev) => (haveSameIdSet(prev, effectiveIds) ? prev : effectiveIds));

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
    void loadCalendarData(false);
  }, [loadCalendarData, refreshTrigger]);

  const holidayCalendarIdSet = useMemo(
    () => new Set(calendars.filter(isHolidayCalendar).map((c) => c.id)),
    [calendars]
  );

  const createCalendarOptions = useMemo(() => {
    return calendars
      .filter((c) => !isHolidayCalendar(c))
      .sort((a, b) => {
        if (a.primary && !b.primary) return -1;
        if (!a.primary && b.primary) return 1;
        const aWritable = isWritableCalendar(a);
        const bWritable = isWritableCalendar(b);
        if (aWritable && !bWritable) return -1;
        if (!aWritable && bWritable) return 1;
        return (a.summary || a.id).localeCompare(b.summary || b.id, 'it');
      });
  }, [calendars]);

  const resolveDefaultCreateCalendarId = useCallback(
    (preferredId?: string): string => {
      const writable = createCalendarOptions.filter(isWritableCalendar);
      if (preferredId && writable.some((c) => c.id === preferredId)) {
        return preferredId;
      }
      const firstSelectedWritable = selectedCalIds.find((id) =>
        writable.some((c) => c.id === id)
      );
      if (firstSelectedWritable) return firstSelectedWritable;
      const primaryWritable = writable.find((c) => c.primary)?.id;
      if (primaryWritable) return primaryWritable;
      if (writable.length > 0) return writable[0].id;
      return calendars.find((c) => c.primary)?.id || 'primary';
    },
    [createCalendarOptions, selectedCalIds, calendars]
  );

  const effectiveCreateCalendarId = useMemo(() => {
    if (
      newEventCalendarId &&
      createCalendarOptions.some((c) => c.id === newEventCalendarId)
    ) {
      return newEventCalendarId;
    }
    return resolveDefaultCreateCalendarId();
  }, [newEventCalendarId, createCalendarOptions, resolveDefaultCreateCalendarId]);

  const selectedCreateCalendar = useMemo(
    () => calendars.find((c) => c.id === effectiveCreateCalendarId) || null,
    [calendars, effectiveCreateCalendarId]
  );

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
      setNewEventCalendarId(resolveDefaultCreateCalendarId());
      setShowNewModal(true);
      onClearInitialDraftEvent();
    }
  }, [initialDraftEvent, onClearInitialDraftEvent, resolveDefaultCreateCalendarId]);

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

  const resolveDisplayEventColor = useCallback(
    (ev: WorkspaceEvent) => {
      if (isHolidayEvent(ev, holidayCalendarIdSet)) {
        return HOLIDAY_GRAY_HEX;
      }
      return resolveEventAccentColor(ev, localColorOverrides);
    },
    [holidayCalendarIdSet, localColorOverrides]
  );

  const getHolidayEventsForDay = useCallback(
    (day: Date): WorkspaceEvent[] => {
      const allDayHolidays = getAllDayEventsForDay(events, day).filter((ev) =>
        isHolidayEvent(ev, holidayCalendarIdSet)
      );
      const timedHolidays = events.filter(
        (ev) =>
          isHolidayEvent(ev, holidayCalendarIdSet) &&
          Boolean(getTimedEventSegmentForDay(ev, day))
      );
      return [...allDayHolidays, ...timedHolidays];
    },
    [events, holidayCalendarIdSet]
  );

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
        const parsed = JSON.parse(ev.newValue) as PersistedCalendarState;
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

  const toggleCalendar = (id: string) => {
    if (holidayCalendarIdSet.has(id)) return; // Holidays layer is always active
    const toggled = selectedCalIds.includes(id)
      ? selectedCalIds.length > 1
        ? selectedCalIds.filter((x) => x !== id)
        : selectedCalIds
      : [...selectedCalIds, id];
    const next = Array.from(new Set([...toggled, ...holidayCalendarIdSet]));
    if (haveSameIdSet(selectedCalIds, next)) return;
    setSelectedCalIds(next);
    writePersistedCalendarState(activeAccountKeyRef.current, { selectedCalIds: next });
    emitCalendarSelectionSync(activeAccountKeyRef.current, next);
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

  const openNewEventModal = (
    targetDay?: Date,
    startMinutes?: number,
    preferredCalendarId?: string
  ) => {
    const now = new Date();
    const startDefault = targetDay ? new Date(targetDay) : new Date();
    const isSameAsToday = startDefault.toDateString() === now.toDateString();
    let endDefault: Date;
    if (typeof startMinutes === 'number') {
      const hh = Math.floor(startMinutes / 60);
      const mm = startMinutes % 60;
      startDefault.setHours(hh, mm, 0, 0);
      endDefault = new Date(startDefault.getTime() + 60 * 60_000);
    } else if (targetDay && !isSameAsToday) {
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
    setNewEventCalendarId(resolveDefaultCreateCalendarId(preferredCalendarId));
    setNewEventColor(null);
    setNewEventAvailability('busy');
    setNewEventVisibility('private');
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
      const rawStartYmd = (ev.start?.date || toLocalYmd(new Date())).slice(0, 10);
      const startYmd = /^\d{4}-\d{2}-\d{2}$/.test(rawStartYmd) ? rawStartYmd : toLocalYmd(new Date());
      const rawEndYmd = ev.end?.date ? ev.end.date.slice(0, 10) : '';
      const inclusiveEnd =
        rawEndYmd && /^\d{4}-\d{2}-\d{2}$/.test(rawEndYmd)
          ? subtractOneDayIsoDate(rawEndYmd)
          : startYmd;
      setStartDt(startYmd);
      setEndDt(inclusiveEnd >= startYmd ? inclusiveEnd : startYmd);
    } else {
      const rawStart = ev.start?.dateTime ? new Date(ev.start.dateTime) : new Date();
      const startDate = Number.isNaN(rawStart.getTime()) ? new Date() : rawStart;
      const rawEnd = ev.end?.dateTime ? new Date(ev.end.dateTime) : new Date(NaN);
      const endDate =
        Number.isNaN(rawEnd.getTime()) || rawEnd.getTime() <= startDate.getTime()
          ? new Date(startDate.getTime() + 60 * 60_000)
          : rawEnd;
      setStartDt(toLocalDateInput(startDate));
      setEndDt(toLocalDateInput(endDate));
    }

    setAddMeetLink(Boolean(ev.hangoutLink));
    const currentHex = resolveEventAccentColor(ev, localColorOverrides).toLowerCase();
    const matchedColor =
      ZENO_EVENT_COLORS.find((c) => c.hex.toLowerCase() === currentHex) || null;
    setNewEventColor(matchedColor);
    setNewEventAvailability(resolveEventAvailability(ev, eventMetaOverrides));
    setNewEventVisibility(resolveEventVisibility(ev, eventMetaOverrides));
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
        const calId =
          (editingEvent.calendarId || '').trim() ||
          calendars.find((c) => c.primary)?.id ||
          'primary';
        const updated = await patchCalendarEventSafely(token, calId, editingEvent, {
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
        persistLocalColorOverride(calId, updated.id || editingEvent.id, newEventColor ? newEventColor.hex : null);
        persistEventMeta(calId, updated.id || editingEvent.id, {
          availability: newEventAvailability,
          visibility: newEventVisibility,
        });
        onNotify('Evento aggiornato in Google Calendar.', 'success');
      } else {
        const targetCal = effectiveCreateCalendarId || calendars.find((c) => c.primary)?.id || 'primary';
        const targetCalObj = calendars.find((c) => c.id === targetCal) || null;
        if (targetCalObj && !isWritableCalendar(targetCalObj)) {
          onNotify(
            `Il calendario "${targetCalObj.summary || targetCal}" è di sola lettura e non consente la creazione di eventi.`,
            'error'
          );
          return;
        }
        const created = await createEvent(token, targetCal, {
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
        if (created?.id) {
          persistEventMeta(targetCal, created.id, {
            availability: newEventAvailability,
            visibility: newEventVisibility,
          });
        }
        if (targetCalObj && !selectedCalIds.includes(targetCal)) {
          const nextIds = Array.from(new Set([...selectedCalIds, targetCal, ...holidayCalendarIdSet]));
          setSelectedCalIds(nextIds);
          writePersistedCalendarState(activeAccountKeyRef.current, { selectedCalIds: nextIds });
          emitCalendarSelectionSync(activeAccountKeyRef.current, nextIds);
        }
        onNotify(
          targetCalObj && !targetCalObj.primary && targetCalObj.summary
            ? `Evento creato in "${targetCalObj.summary}".`
            : 'Evento creato in Google Calendar.',
          'success'
        );
      }
      setShowNewModal(false);
      setEditingEvent(null);
      setSummary('');
      setLocation('');
      setDescription('');
      setAttendeeEmails([]);
      setAttendeeInput('');
      setAttendeeDropdownOpen(false);
      setNewEventCalendarId('');
      setNewEventColor(null);
      setNewEventAvailability('busy');
      setNewEventVisibility('private');
      await loadCalendarData(true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const rawMsg = err instanceof Error ? err.message : '';
        const isReadOnlyError =
          /\b403\b|forbidden|readonly|read-only|writer|requiredAccessLevel|permission|insufficient/i.test(
            rawMsg
          );
        onNotify(
          isReadOnlyError
            ? 'Impossibile creare l’evento: il calendario selezionato potrebbe essere di sola lettura o senza permessi di scrittura.'
            : rawMsg || 'Operazione calendario fallita.',
          'error'
        );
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
      persistEventMeta(ev.calendarId || 'primary', ev.id, null);
      onNotify('Evento eliminato da Google Calendar.', 'success');
      setConfirmDeleteTarget(null);
      setSelectedEvent(null);
      await loadCalendarData(true);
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

  const gridStartHour = showFullDayHours ? 0 : DEFAULT_WORK_START_HOUR;
  const gridEndHour = showFullDayHours ? 24 : DEFAULT_WORK_END_HOUR;
  const gridStartMin = gridStartHour * 60;
  const gridEndMin = gridEndHour * 60;
  const gridHours = useMemo(
    () => Array.from({ length: gridEndHour - gridStartHour }, (_, idx) => gridStartHour + idx),
    [gridStartHour, gridEndHour]
  );
  const gridSlots = useMemo(
    () =>
      Array.from(
        { length: ((gridEndHour - gridStartHour) * 60) / SLOT_MINUTES },
        (_, idx) => gridStartMin + idx * SLOT_MINUTES
      ),
    [gridStartHour, gridEndHour, gridStartMin]
  );
  const totalGridHeight = gridSlots.length * SLOT_HEIGHT_PX;

  const outOfHoursSummary = useMemo(() => {
    if (showFullDayHours || effectiveViewMode === 'month' || effectiveViewMode === 'agenda') {
      return {
        before: [] as { day: Date; event: WorkspaceEvent; startMin: number; endMin: number; partial: boolean }[],
        after: [] as { day: Date; event: WorkspaceEvent; startMin: number; endMin: number; partial: boolean }[],
      };
    }
    const before: { day: Date; event: WorkspaceEvent; startMin: number; endMin: number; partial: boolean }[] = [];
    const after: { day: Date; event: WorkspaceEvent; startMin: number; endMin: number; partial: boolean }[] = [];
    for (const day of visibleDays) {
      for (const ev of events) {
        const seg = getTimedEventSegmentForDay(ev, day);
        if (!seg) continue;
        if (seg.startMin < gridStartMin) {
          before.push({
            day,
            event: ev,
            startMin: seg.startMin,
            endMin: seg.endMin,
            partial: seg.endMin > gridStartMin,
          });
        }
        if (seg.endMin > gridEndMin) {
          after.push({
            day,
            event: ev,
            startMin: seg.startMin,
            endMin: seg.endMin,
            partial: seg.startMin < gridEndMin,
          });
        }
      }
    }
    before.sort((a, b) => a.startMin - b.startMin);
    after.sort((a, b) => a.startMin - b.startMin);
    return { before, after };
  }, [showFullDayHours, effectiveViewMode, visibleDays, events, gridStartMin, gridEndMin]);

  const clearDragState = useCallback(() => {
    setDraggedEvent(null);
    setDropPreview(null);
  }, []);

  const handleEventDragStart = useCallback(
    (e: React.DragEvent, ev: WorkspaceEvent, forcedOffsetMin?: number) => {
      if (movingEventKey) {
        e.preventDefault();
        return;
      }
      const allDay = isEventAllDay(ev);
      let durationMs = 60 * 60_000;
      if (allDay && ev.start.date) {
        const sYmd = ev.start.date.slice(0, 10);
        const rawEnd = ev.end?.date ? ev.end.date.slice(0, 10) : '';
        const incEnd = rawEnd ? subtractOneDayIsoDate(rawEnd) : sYmd;
        const daysSpan = Math.max(1, diffYmdDays(sYmd, incEnd >= sYmd ? incEnd : sYmd) + 1);
        durationMs = daysSpan * 86_400_000;
      } else if (ev.start.dateTime) {
        const s = new Date(ev.start.dateTime).getTime();
        const rawE = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : s + 60 * 60_000;
        durationMs = Math.max(15 * 60_000, rawE - s);
      }

      let offsetMinutes = 0;
      if (!allDay) {
        if (typeof forcedOffsetMin === 'number') {
          offsetMinutes = forcedOffsetMin;
        } else {
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const relY = Math.max(0, e.clientY - rect.top);
          const rawSlots = Math.floor(relY / SLOT_HEIGHT_PX);
          const maxOffsetSlots = Math.max(0, Math.floor(durationMs / (SLOT_MINUTES * 60_000)) - 1);
          offsetMinutes = Math.min(maxOffsetSlots, rawSlots) * SLOT_MINUTES;
        }
      }

      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', getEventKey(ev));
      } catch {
        // ignore
      }
      setDraggedEvent({ event: ev, isAllDay: allDay, durationMs, offsetMinutes });
    },
    [movingEventKey]
  );

  const computeSnappedDropMinutes = useCallback(
    (rawSlotMinutes: number, dragState: DraggedEventState | null): number => {
      const offset = dragState && !dragState.isAllDay ? dragState.offsetMinutes : 0;
      const candidate = rawSlotMinutes - offset;
      const snapped = Math.round(candidate / SLOT_MINUTES) * SLOT_MINUTES;
      return Math.max(0, Math.min(24 * 60 - SLOT_MINUTES, snapped));
    },
    []
  );

  const handleDropMoveEvent = useCallback(
    async (targetDayYmd: string, targetStartMinutes: number | null) => {
      const dragState = draggedEvent;
      clearDragState();
      suppressClickUntilRef.current = Date.now() + 250;
      if (!dragState) return;

      const ev = dragState.event;
      const calId = ev.calendarId || 'primary';
      const evKey = getEventKey(ev);
      if (movingEventKey === evKey) return;

      const targetDayDate = ymdToLocalDate(targetDayYmd);
      const nextIsAllDay = targetStartMinutes === null;

      let nextStartInput = '';
      let nextEndInput = '';
      let optimisticStart: WorkspaceEvent['start'];
      let optimisticEnd: WorkspaceEvent['end'];
      let confirmLabel = '';

      if (nextIsAllDay) {
        let spanDays = 1;
        if (dragState.isAllDay && ev.start.date) {
          const origStart = ev.start.date.slice(0, 10);
          const rawEnd = ev.end?.date ? ev.end.date.slice(0, 10) : '';
          const origIncEnd = rawEnd ? subtractOneDayIsoDate(rawEnd) : origStart;
          spanDays = Math.max(1, diffYmdDays(origStart, origIncEnd >= origStart ? origIncEnd : origStart) + 1);
          if (origStart === targetDayYmd) return;
        }
        const incEndYmd = addDaysToYmd(targetDayYmd, spanDays - 1);
        nextStartInput = targetDayYmd;
        nextEndInput = incEndYmd;
        optimisticStart = { date: targetDayYmd };
        optimisticEnd = { date: addDaysToYmd(incEndYmd, 1) };
        confirmLabel = targetDayDate.toLocaleDateString('it-IT', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });
      } else {
        const clampedMin = Math.max(0, Math.min(24 * 60 - SLOT_MINUTES, targetStartMinutes));
        const newStart = new Date(
          targetDayDate.getFullYear(),
          targetDayDate.getMonth(),
          targetDayDate.getDate(),
          Math.floor(clampedMin / 60),
          clampedMin % 60,
          0,
          0
        );
        const effectiveDurationMs = dragState.isAllDay
          ? 60 * 60_000
          : Math.max(15 * 60_000, dragState.durationMs);
        const newEnd = new Date(newStart.getTime() + effectiveDurationMs);

        if (!dragState.isAllDay && ev.start.dateTime) {
          const prevStart = new Date(ev.start.dateTime);
          if (prevStart.getTime() === newStart.getTime()) return;
        }

        nextStartInput = toLocalDateInput(newStart);
        nextEndInput = toLocalDateInput(newEnd);
        optimisticStart = { dateTime: newStart.toISOString() };
        optimisticEnd = { dateTime: newEnd.toISOString() };
        confirmLabel = `${newStart.toLocaleDateString('it-IT', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        })} · ${formatMinutesHHMM(clampedMin)}–${newEnd.toLocaleTimeString('it-IT', {
          hour: '2-digit',
          minute: '2-digit',
        })}`;
      }

      const previousEvents = events;
      const previousSelected = selectedEvent;
      const optimisticEvent: WorkspaceEvent = {
        ...ev,
        start: optimisticStart,
        end: optimisticEnd,
      };

      setEvents((prev) =>
        prev.map((item) => (getEventKey(item) === evKey ? optimisticEvent : item))
      );
      setSelectedEvent((prev) =>
        prev && getEventKey(prev) === evKey ? optimisticEvent : prev
      );
      setMovingEventKey(evKey);

      try {
        const updated = await updateEvent(token, calId, ev.id, {
          summary: ev.summary || '(Senza titolo)',
          description: ev.description || '',
          location: ev.location || '',
          isAllDay: nextIsAllDay,
          startDateTime: nextStartInput,
          endDateTime: nextEndInput,
          attendees: (ev.attendees || []).map((a) => a.email).filter(Boolean),
          alreadyHasMeetLink: Boolean(ev.hangoutLink),
        });
        const merged: WorkspaceEvent = {
          ...optimisticEvent,
          ...updated,
          calendarId: calId,
          calendarColor: ev.calendarColor,
        };
        setEvents((prev) => prev.map((item) => (getEventKey(item) === evKey ? merged : item)));
        setSelectedEvent((prev) => (prev && getEventKey(prev) === evKey ? merged : prev));
        onNotify(`Evento spostato: ${confirmLabel}.`, 'success');
      } catch (err) {
        // Safe rollback on error
        setEvents(previousEvents);
        setSelectedEvent(previousSelected);
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify(
            err instanceof Error
              ? `Spostamento annullato: ${err.message}`
              : 'Impossibile spostare l’evento (calendario in sola lettura o errore di rete).',
            'error'
          );
        }
      } finally {
        setMovingEventKey(null);
      }
    },
    [
      draggedEvent,
      clearDragState,
      movingEventKey,
      events,
      selectedEvent,
      token,
      onNotify,
      onAuthExpired,
    ]
  );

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
                onClick={() => void loadCalendarData(true)}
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
              onClick={() => void loadCalendarData(true)}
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
                const isHolidayCal = isHolidayCalendar(cal);
                const checked = isHolidayCal || selectedCalIds.includes(cal.id);
                const swatchColor = isHolidayCal
                  ? HOLIDAY_GRAY_HEX
                  : cal.backgroundColor || '#0F6CBD';
                return (
                  <label
                    key={cal.id}
                    title={
                      isHolidayCal
                        ? 'Calendario Festività sempre attivo (grigio)'
                        : undefined
                    }
                    className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs ${
                      isHolidayCal
                        ? 'cursor-default bg-slate-100/90 text-slate-700 dark:bg-slate-800/80 dark:text-slate-200'
                        : 'cursor-pointer text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isHolidayCal}
                      onChange={() => toggleCalendar(cal.id)}
                      className={`h-3.5 w-3.5 rounded ${
                        isHolidayCal ? 'accent-slate-500 opacity-80' : 'accent-[#0F6CBD]'
                      }`}
                    />
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: swatchColor }}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {cal.primary ? 'Calendario principale' : cal.summary}
                    </span>
                    {isHolidayCal && (
                      <span className="shrink-0 rounded border border-slate-300 bg-slate-200/80 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-300">
                        Attivo
                      </span>
                    )}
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
                const dayHolidays = getHolidayEventsForDay(day);
                const isHolidayDay = dayHolidays.length > 0;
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
                      isMobile ? 'min-h-[68px] p-1' : 'min-h-[120px] p-2 hover:border-[#0F6CBD]/60 dark:hover:border-[#479EF5]/60'
                    } ${
                      isToday
                        ? isHolidayDay
                          ? 'border-[#0F6CBD] bg-slate-200/75 dark:border-[#479EF5] dark:bg-slate-700/60'
                          : 'border-[#0F6CBD] bg-sky-50/40 dark:border-[#479EF5] dark:bg-sky-950/30'
                        : isHolidayDay
                        ? 'border-slate-300 bg-slate-200/70 dark:border-slate-600 dark:bg-slate-700/50'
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
                        {isHolidayDay && !isMobile && (
                          <span className="rounded bg-slate-300/90 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-700 dark:bg-slate-600 dark:text-slate-100">
                            Festività
                          </span>
                        )}
                        {dayEvents.length > 0 && (
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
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
                        const evColor = resolveDisplayEventColor(ev);
                        const surface = getEventSurfaceTheme(evColor, true);
                        return (
                          <button
                            key={`${ev.calendarId}-${ev.id}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEvent(ev);
                            }}
                            style={surface.style}
                            className={`group/ev flex w-full items-center justify-between gap-1 rounded-md border text-left transition-all hover:brightness-[1.03] ${
                              isMobile ? 'px-1 py-0.5 text-[9px] font-semibold' : 'px-1.5 py-0.5 text-[11px] font-semibold'
                            }`}
                          >
                            <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                            <span className="flex shrink-0 items-center gap-0.5">
                              <span
                                role="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditEventModal(ev);
                                }}
                                title="Modifica evento"
                                className={`hidden shrink-0 rounded p-0.5 group-hover/ev:inline-flex ${surface.iconHoverClass}`}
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
                                className={`hidden shrink-0 rounded p-0.5 group-hover/ev:inline-flex ${surface.iconHoverClass}`}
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
                          const evColor = resolveDisplayEventColor(ev);
                          const surface = getEventSurfaceTheme(evColor);
                          const isHol = isHolidayEvent(ev, holidayCalendarIdSet);
                          return (
                            <button
                              key={`${ev.calendarId}-${ev.id}`}
                              type="button"
                              onClick={() => setSelectedEvent(ev)}
                              style={surface.style}
                              className="group/ev flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-all hover:brightness-[1.03]"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  className="w-20 shrink-0 font-mono text-xs font-semibold tabular-nums"
                                  style={{ color: surface.mutedTextColor }}
                                >
                                  {startStr}
                                </span>
                                <span className="truncate text-xs font-semibold">
                                  {ev.summary || '(Senza titolo)'}
                                </span>
                                {isHol && (
                                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${surface.subtleBadgeClass}`}>
                                    Festività
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {ev.hangoutLink && (
                                  <span className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${surface.subtleBadgeClass}`}>
                                    <Video className="h-3 w-3" /> Meet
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
                                  className={`rounded p-1 opacity-80 group-hover/ev:opacity-100 ${surface.iconHoverClass}`}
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
                                  className={`rounded p-1 opacity-80 group-hover/ev:opacity-100 ${surface.iconHoverClass}`}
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
              className={`flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 ${
                effectiveViewMode === 'day'
                  ? 'mx-auto max-w-4xl'
                  : visibleDays.length === 5
                  ? 'min-w-[740px]'
                  : 'min-w-[920px]'
              }`}
            >
              {/* Time Window Controls & Day Headers */}
              <div className="sticky top-0 z-20 flex border-b border-slate-200 bg-white/95 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
                <div className="flex w-14 shrink-0 flex-col items-center justify-center border-r border-slate-200 px-1 py-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={handleToggleFullDayHours}
                    title={
                      showFullDayHours
                        ? 'Torna alla fascia lavorativa 08:00–18:00'
                        : 'Espandi a tutte le 24 ore (00:00–23:30)'
                    }
                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                      showFullDayHours
                        ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white dark:border-[#479EF5] dark:bg-[#479EF5] dark:text-slate-950'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-[#0F6CBD] hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {showFullDayHours ? '00–24' : '08–18'}
                  </button>
                </div>

                <div
                  className="grid flex-1"
                  style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
                >
                  {visibleDays.map((day) => {
                    const dayYmd = toLocalYmd(day);
                    const isToday = toLocalYmd(nowClock) === dayYmd;
                    const dayHolidays = getHolidayEventsForDay(day);
                    const isHolidayDay = dayHolidays.length > 0;
                    const isDropDay = draggedEvent && dropPreview?.dayYmd === dayYmd;
                    return (
                      <div
                        key={dayYmd}
                        className={`flex items-center justify-between gap-1.5 border-r border-slate-200 px-2.5 py-2 last:border-r-0 dark:border-slate-800 ${
                          isDropDay
                            ? 'bg-sky-100/80 dark:bg-sky-900/40'
                            : isHolidayDay
                            ? 'bg-slate-200/75 dark:bg-slate-700/60'
                            : isToday
                            ? 'bg-sky-50/70 dark:bg-sky-950/35'
                            : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p
                              className={`text-[10px] font-semibold uppercase tracking-wide ${
                                isToday
                                  ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                                  : isHolidayDay
                                  ? 'text-slate-700 dark:text-slate-200'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {day.toLocaleDateString('it-IT', {
                                weekday: effectiveViewMode === 'day' ? 'long' : 'short',
                              })}
                            </p>
                            {isHolidayDay && (
                              <span className="truncate rounded bg-slate-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white dark:bg-slate-400 dark:text-slate-950">
                                Festività
                              </span>
                            )}
                          </div>
                          <p
                            className={`mt-0.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-sm font-bold tabular-nums ${
                              isToday
                                ? 'bg-[#0F6CBD] text-white dark:bg-[#479EF5] dark:text-slate-950'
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
                          className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition-colors hover:border-[#0F6CBD] hover:bg-[#0F6CBD] hover:text-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-[#479EF5] dark:hover:bg-[#479EF5] dark:hover:text-slate-950"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* All-day Events Row */}
              <div className="flex border-b border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/35">
                <div className="flex w-14 shrink-0 items-center justify-center border-r border-slate-200 px-1 py-1.5 text-center text-[9px] font-semibold uppercase leading-tight text-slate-400 dark:border-slate-800 dark:text-slate-500">
                  Tutto il giorno
                </div>
                <div
                  className="grid flex-1"
                  style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
                >
                  {visibleDays.map((day) => {
                    const dayYmd = toLocalYmd(day);
                    const allDayEvents = getAllDayEventsForDay(events, day);
                    const isAllDayDropTarget =
                      draggedEvent &&
                      dropPreview?.dayYmd === dayYmd &&
                      dropPreview?.startMinutes === null;
                    return (
                      <div
                        key={`allday-${dayYmd}`}
                        onDragOver={(e) => {
                          if (!draggedEvent) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dropPreview?.dayYmd !== dayYmd || dropPreview?.startMinutes !== null) {
                            setDropPreview({ dayYmd, startMinutes: null });
                          }
                        }}
                        onDrop={(e) => {
                          if (!draggedEvent) return;
                          e.preventDefault();
                          void handleDropMoveEvent(dayYmd, null);
                        }}
                        className={`min-h-[30px] space-y-1 border-r border-slate-200 p-1 transition-colors last:border-r-0 dark:border-slate-800 ${
                          isAllDayDropTarget
                            ? 'bg-sky-100/90 ring-1 ring-inset ring-[#0F6CBD] dark:bg-sky-900/50 dark:ring-[#479EF5]'
                            : ''
                        }`}
                      >
                        {allDayEvents.map((ev) => {
                          const evKey = getEventKey(ev);
                          const evColor = resolveDisplayEventColor(ev);
                          const surface = getEventSurfaceTheme(evColor, true);
                          const isBeingDragged = draggedEvent && getEventKey(draggedEvent.event) === evKey;
                          const isMoving = movingEventKey === evKey;
                          return (
                            <div
                              key={`ad-${dayYmd}-${evKey}`}
                              draggable={!movingEventKey}
                              onDragStart={(e) => handleEventDragStart(e, ev, 0)}
                              onDragEnd={clearDragState}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (Date.now() < suppressClickUntilRef.current) return;
                                setSelectedEvent(ev);
                              }}
                              style={surface.style}
                              className={`group/ev flex cursor-grab items-center justify-between gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold transition-all active:cursor-grabbing ${
                                isBeingDragged
                                  ? 'opacity-40 ring-1 ring-dashed ring-[#0F6CBD]'
                                  : isMoving
                                  ? 'opacity-65'
                                  : 'hover:brightness-[1.03]'
                              }`}
                            >
                              <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                              <span
                                role="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditEventModal(ev);
                                }}
                                title="Modifica evento"
                                className={`hidden shrink-0 rounded p-0.5 group-hover/ev:inline-flex ${surface.iconHoverClass}`}
                              >
                                <Pencil className="h-2.5 w-2.5" />
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Out-of-hours indicator (before 08:00) */}
              {!showFullDayHours && outOfHoursSummary.before.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/75 px-3 py-1.5 text-[11px] dark:border-amber-900/50 dark:bg-amber-950/35">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-amber-800 dark:text-amber-200">
                      <ChevronUp className="h-3.5 w-3.5" />
                      Prima delle 08:00 ({outOfHoursSummary.before.length}):
                    </span>
                    {outOfHoursSummary.before.slice(0, 6).map(({ day, event: ev, startMin, endMin }) => {
                      const evColor = resolveDisplayEventColor(ev);
                      const surface = getEventSurfaceTheme(evColor, true);
                      return (
                        <button
                          key={`pre-${toLocalYmd(day)}-${getEventKey(ev)}`}
                          type="button"
                          draggable={!movingEventKey}
                          onDragStart={(e) => handleEventDragStart(e, ev, 0)}
                          onDragEnd={clearDragState}
                          onClick={() => {
                            if (Date.now() < suppressClickUntilRef.current) return;
                            setSelectedEvent(ev);
                          }}
                          style={surface.style}
                          className="inline-flex max-w-[200px] items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition-all hover:brightness-[1.03]"
                          title="Clicca per aprire o trascina nella griglia"
                        >
                          <span
                            className="shrink-0 font-mono text-[10px] tabular-nums"
                            style={{ color: surface.mutedTextColor }}
                          >
                            {day.toLocaleDateString('it-IT', { weekday: 'short' })}{' '}
                            {formatMinutesHHMM(startMin)}–{formatMinutesHHMM(endMin)}
                          </span>
                          <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                        </button>
                      );
                    })}
                    {outOfHoursSummary.before.length > 6 && (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        +{outOfHoursSummary.before.length - 6} altri
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFullDayHours(true)}
                    className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                  >
                    Mostra 00–24
                  </button>
                </div>
              )}

              {/* Hourly & Half-Hourly Grid */}
              <div className="relative flex">
                {/* Left Hour Labels Gutter (08, 09, 10, ..., 18) */}
                <div
                  className="relative w-14 shrink-0 select-none border-r border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/30"
                  style={{ height: totalGridHeight }}
                >
                  {gridHours.map((hour, idx) => (
                    <div
                      key={`hl-${hour}`}
                      style={{ top: idx * 2 * SLOT_HEIGHT_PX, height: 2 * SLOT_HEIGHT_PX }}
                      className={`absolute left-0 right-0 flex flex-col justify-between pr-2 text-right ${
                        idx > 0 ? 'border-t border-slate-300 dark:border-slate-700' : ''
                      }`}
                    >
                      <span className="pt-0.5 font-mono text-[11px] font-bold leading-none text-slate-600 tabular-nums dark:text-slate-300">
                        {formatHourLabel(hour)}
                      </span>
                      <span className="flex items-center justify-end pb-0.5 font-mono text-[9px] leading-none text-slate-300 dark:text-slate-600">
                        :30
                      </span>
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                <div
                  className="relative grid flex-1"
                  style={{
                    gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))`,
                    height: totalGridHeight,
                  }}
                >
                  {visibleDays.map((day) => {
                    const dayYmd = toLocalYmd(day);
                    const isToday = toLocalYmd(nowClock) === dayYmd;
                    const nowMin = nowClock.getHours() * 60 + nowClock.getMinutes();
                    const showNowLine = isToday && nowMin >= gridStartMin && nowMin <= gridEndMin;
                    const nowTopPx = ((nowMin - gridStartMin) / SLOT_MINUTES) * SLOT_HEIGHT_PX;

                    const rawTimedItems = events
                      .map((ev) => {
                        const seg = getTimedEventSegmentForDay(ev, day);
                        if (!seg) return null;
                        if (seg.endMin <= gridStartMin || seg.startMin >= gridEndMin) return null;
                        return {
                          event: ev,
                          startMin: seg.startMin,
                          endMin: seg.endMin,
                          startsBeforeDay: seg.startsBeforeDay,
                          endsAfterDay: seg.endsAfterDay,
                        };
                      })
                      .filter((x): x is NonNullable<typeof x> => Boolean(x));

                    const laidOutEvents = layoutTimedEvents(rawTimedItems);

                    const previewForDay =
                      draggedEvent &&
                      dropPreview?.dayYmd === dayYmd &&
                      dropPreview.startMinutes !== null
                        ? dropPreview.startMinutes
                        : null;

                    const previewDurationMin = draggedEvent
                      ? draggedEvent.isAllDay
                        ? 60
                        : Math.max(30, draggedEvent.durationMs / 60_000)
                      : 60;

                    const dayHolidays = getHolidayEventsForDay(day);
                    const holidayBandStart = Math.max(gridStartMin, HOLIDAY_BAND_START_MIN);
                    const holidayBandEnd = Math.min(gridEndMin, HOLIDAY_BAND_END_MIN);
                    const showHolidayBand = dayHolidays.length > 0 && holidayBandEnd > holidayBandStart;
                    const holidayBandTopPx =
                      ((holidayBandStart - gridStartMin) / SLOT_MINUTES) * SLOT_HEIGHT_PX;
                    const holidayBandHeightPx =
                      ((holidayBandEnd - holidayBandStart) / SLOT_MINUTES) * SLOT_HEIGHT_PX;
                    const holidayLabel = dayHolidays
                      .map((h) => h.summary || 'Festività')
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <div
                        key={`col-${dayYmd}`}
                        className={`relative border-r border-slate-200 last:border-r-0 dark:border-slate-800 ${
                          isToday ? 'bg-sky-50/20 dark:bg-sky-950/15' : ''
                        }`}
                      >
                        {/* Uniform gray holiday campitura 09:00–18:00 strictly below events */}
                        {showHolidayBand && (
                          <div
                            aria-hidden="true"
                            style={{ top: holidayBandTopPx, height: holidayBandHeightPx }}
                            className="pointer-events-none absolute left-0 right-0 z-0 border-y border-slate-400/50 bg-slate-300/60 dark:border-slate-500/60 dark:bg-slate-600/45"
                          >
                            <div className="truncate px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-700/80 dark:text-slate-100/80">
                              Festività · {holidayLabel}
                            </div>
                          </div>
                        )}

                        {/* 30-minute interactive slot rows */}
                        {gridSlots.map((slotMin) => {
                          const isFullHour = slotMin % 60 === 0;
                          const isDropSlot =
                            previewForDay !== null &&
                            slotMin >= previewForDay &&
                            slotMin < previewDurationMin + previewForDay;
                          return (
                            <div
                              key={`slot-${dayYmd}-${slotMin}`}
                              data-day={dayYmd}
                              data-minutes={slotMin}
                              style={{
                                top: ((slotMin - gridStartMin) / SLOT_MINUTES) * SLOT_HEIGHT_PX,
                                height: SLOT_HEIGHT_PX,
                              }}
                              onClick={() => openNewEventModal(day, slotMin)}
                              onDragOver={(e) => {
                                if (!draggedEvent) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                const snappedStart = computeSnappedDropMinutes(slotMin, draggedEvent);
                                if (
                                  dropPreview?.dayYmd !== dayYmd ||
                                  dropPreview?.startMinutes !== snappedStart
                                ) {
                                  setDropPreview({ dayYmd, startMinutes: snappedStart });
                                }
                              }}
                              onDrop={(e) => {
                                if (!draggedEvent) return;
                                e.preventDefault();
                                const targetMin =
                                  dropPreview?.dayYmd === dayYmd &&
                                  dropPreview?.startMinutes !== null
                                    ? dropPreview.startMinutes
                                    : computeSnappedDropMinutes(slotMin, draggedEvent);
                                void handleDropMoveEvent(dayYmd, targetMin);
                              }}
                              title={`Clicca per creare un evento alle ${formatMinutesHHMM(slotMin)}`}
                              className={`absolute left-0 right-0 z-[1] cursor-pointer transition-colors ${
                                isFullHour
                                  ? slotMin > gridStartMin
                                    ? 'border-t border-slate-300 dark:border-slate-700'
                                    : ''
                                  : 'border-t border-dashed border-slate-200 dark:border-slate-800/80'
                              } ${
                                isDropSlot
                                  ? 'bg-sky-100/55 dark:bg-sky-900/30'
                                  : 'hover:bg-sky-50/55 dark:hover:bg-slate-800/40'
                              }`}
                            />
                          );
                        })}

                        {/* Loading skeleton hint on empty column */}
                        {loading && laidOutEvents.length === 0 && (
                          <div className="pointer-events-none absolute left-2 right-2 top-3 h-12 animate-pulse rounded-lg bg-slate-100/80 dark:bg-slate-800/60" />
                        )}

                        {/* Current time indicator line */}
                        {showNowLine && (
                          <div
                            className="pointer-events-none absolute left-0 right-0 z-20 flex items-center"
                            style={{ top: nowTopPx }}
                          >
                            <span className="-ml-1 h-2 w-2 rounded-full bg-rose-500 shadow-xs" />
                            <span className="h-[2px] flex-1 bg-rose-500" />
                          </div>
                        )}

                        {/* Drag & Drop Ghost Preview */}
                        {draggedEvent && previewForDay !== null && (() => {
                          const visStart = Math.max(gridStartMin, previewForDay);
                          const visEnd = Math.min(gridEndMin, previewForDay + previewDurationMin);
                          if (visEnd <= visStart) return null;
                          const topPx = ((visStart - gridStartMin) / SLOT_MINUTES) * SLOT_HEIGHT_PX;
                          const heightPx = Math.max(
                            24,
                            ((visEnd - visStart) / SLOT_MINUTES) * SLOT_HEIGHT_PX - 2
                          );
                          const previewColor = resolveDisplayEventColor(draggedEvent.event);
                          return (
                            <div
                              style={{
                                top: topPx + 1,
                                height: heightPx,
                                borderLeftColor: previewColor,
                                borderLeftWidth: '4px',
                              }}
                              className="pointer-events-none absolute left-1 right-1 z-30 flex flex-col overflow-hidden rounded-lg border border-dashed border-[#0F6CBD] bg-sky-100/85 px-2 py-0.5 text-slate-900 shadow-md dark:border-[#479EF5] dark:bg-sky-900/75 dark:text-white"
                            >
                              <span className="font-mono text-[10px] font-bold leading-tight text-[#0F6CBD] tabular-nums dark:text-sky-200">
                                {formatMinutesHHMM(previewForDay)} –{' '}
                                {formatMinutesHHMM(previewForDay + previewDurationMin)}
                              </span>
                              <span className="truncate text-[11px] font-semibold leading-tight">
                                {draggedEvent.event.summary || '(Senza titolo)'}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Timed Events */}
                        {laidOutEvents.map((layout) => {
                          const ev = layout.event;
                          const evKey = getEventKey(ev);
                          const evColor = resolveDisplayEventColor(ev);
                          const surface = getEventSurfaceTheme(evColor);
                          const visStart = Math.max(gridStartMin, layout.actualStartMin);
                          const visEnd = Math.min(gridEndMin, layout.actualEndMin);
                          const topPx = ((visStart - gridStartMin) / SLOT_MINUTES) * SLOT_HEIGHT_PX;
                          const rawHeightPx = ((visEnd - visStart) / SLOT_MINUTES) * SLOT_HEIGHT_PX;
                          const heightPx = Math.max(24, rawHeightPx - 2);
                          const widthPct = 100 / layout.colCount;
                          const leftPct = layout.colIndex * widthPct;
                          const isBeingDragged =
                            draggedEvent && getEventKey(draggedEvent.event) === evKey;
                          const isMoving = movingEventKey === evKey;
                          const isCompact = heightPx < 42;
                          const startsBeforeWindow = layout.actualStartMin < gridStartMin;
                          const endsAfterWindow = layout.actualEndMin > gridEndMin;
                          const timeText = `${
                            layout.startsBeforeDay ? '00:00' : formatMinutesHHMM(layout.actualStartMin)
                          }–${
                            layout.endsAfterDay ? '24:00' : formatMinutesHHMM(layout.actualEndMin)
                          }`;

                          return (
                            <div
                              key={`ev-${dayYmd}-${evKey}`}
                              draggable={!movingEventKey}
                              onDragStart={(e) => handleEventDragStart(e, ev)}
                              onDragEnd={clearDragState}
                              onDragOver={(e) => {
                                if (!draggedEvent) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                const colEl = e.currentTarget.parentElement;
                                if (!colEl) return;
                                const rect = colEl.getBoundingClientRect();
                                const relY = Math.max(0, e.clientY - rect.top);
                                const hoveredSlotMin =
                                  gridStartMin + Math.floor(relY / SLOT_HEIGHT_PX) * SLOT_MINUTES;
                                const snappedStart = computeSnappedDropMinutes(
                                  hoveredSlotMin,
                                  draggedEvent
                                );
                                if (
                                  dropPreview?.dayYmd !== dayYmd ||
                                  dropPreview?.startMinutes !== snappedStart
                                ) {
                                  setDropPreview({ dayYmd, startMinutes: snappedStart });
                                }
                              }}
                              onDrop={(e) => {
                                if (!draggedEvent) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const targetMin =
                                  dropPreview?.dayYmd === dayYmd &&
                                  dropPreview?.startMinutes !== null
                                    ? dropPreview.startMinutes
                                    : computeSnappedDropMinutes(layout.actualStartMin, draggedEvent);
                                void handleDropMoveEvent(dayYmd, targetMin);
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (Date.now() < suppressClickUntilRef.current) return;
                                setSelectedEvent(ev);
                              }}
                              style={{
                                ...surface.style,
                                top: topPx + 1,
                                height: heightPx,
                                left: `calc(${leftPct}% + 2px)`,
                                width: `calc(${widthPct}% - 4px)`,
                              }}
                              title={`${ev.summary || '(Senza titolo)'} (${timeText}) — Trascina per spostare`}
                              className={`group/ev absolute z-10 flex cursor-grab flex-col overflow-hidden rounded-lg border px-1.5 py-0.5 text-left transition-all active:cursor-grabbing ${
                                isBeingDragged
                                  ? 'opacity-35 ring-1 ring-dashed ring-[#0F6CBD]'
                                  : isMoving
                                  ? 'opacity-65 ring-1 ring-[#0F6CBD]/50'
                                  : 'hover:z-20 hover:brightness-[1.04]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-1">
                                <div className="flex min-w-0 items-center gap-1">
                                  <GripVertical
                                    className={`hidden h-2.5 w-2.5 shrink-0 group-hover/ev:inline ${
                                      surface.isLightBg ? 'text-slate-900/55' : 'text-white/75'
                                    }`}
                                  />
                                  <p className="truncate text-[11px] font-bold leading-tight">
                                    {ev.summary || '(Senza titolo)'}
                                  </p>
                                </div>
                                <div className="hidden shrink-0 items-center gap-0.5 group-hover/ev:flex">
                                  <span
                                    role="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openEditEventModal(ev);
                                    }}
                                    title="Modifica evento"
                                    className={`rounded p-0.5 ${surface.iconHoverClass}`}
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
                                    title="Cambia colore"
                                    className={`rounded p-0.5 ${surface.iconHoverClass}`}
                                  >
                                    <Palette className="h-2.5 w-2.5" />
                                  </span>
                                </div>
                              </div>
                              {!isCompact && (
                                <p
                                  className="mt-0.5 truncate font-mono text-[10px] font-medium leading-tight tabular-nums"
                                  style={{ color: surface.mutedTextColor }}
                                >
                                  {startsBeforeWindow ? '↑ ' : ''}
                                  {timeText}
                                  {endsAfterWindow ? ' ↓' : ''}
                                </p>
                              )}
                              {!isCompact && heightPx >= 62 && ev.hangoutLink && (
                                <span
                                  className={`mt-0.5 inline-flex w-fit items-center gap-1 rounded px-1 py-0.5 text-[10px] font-semibold ${surface.subtleBadgeClass}`}
                                >
                                  <Video className="h-2.5 w-2.5 shrink-0" />
                                  Meet
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Out-of-hours indicator (after 18:00 / 19:00) */}
              {!showFullDayHours && outOfHoursSummary.after.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/80 bg-amber-50/75 px-3 py-1.5 text-[11px] dark:border-amber-900/50 dark:bg-amber-950/35">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-amber-800 dark:text-amber-200">
                      <ChevronDown className="h-3.5 w-3.5" />
                      Dopo le 18:00 ({outOfHoursSummary.after.length}):
                    </span>
                    {outOfHoursSummary.after.slice(0, 6).map(({ day, event: ev, startMin, endMin }) => {
                      const evColor = resolveDisplayEventColor(ev);
                      const surface = getEventSurfaceTheme(evColor, true);
                      return (
                        <button
                          key={`post-${toLocalYmd(day)}-${getEventKey(ev)}`}
                          type="button"
                          draggable={!movingEventKey}
                          onDragStart={(e) => handleEventDragStart(e, ev, 0)}
                          onDragEnd={clearDragState}
                          onClick={() => {
                            if (Date.now() < suppressClickUntilRef.current) return;
                            setSelectedEvent(ev);
                          }}
                          style={surface.style}
                          className="inline-flex max-w-[200px] items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition-all hover:brightness-[1.03]"
                          title="Clicca per aprire o trascina nella griglia"
                        >
                          <span
                            className="shrink-0 font-mono text-[10px] tabular-nums"
                            style={{ color: surface.mutedTextColor }}
                          >
                            {day.toLocaleDateString('it-IT', { weekday: 'short' })}{' '}
                            {formatMinutesHHMM(startMin)}–{formatMinutesHHMM(endMin)}
                          </span>
                          <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                        </button>
                      );
                    })}
                    {outOfHoursSummary.after.length > 6 && (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        +{outOfHoursSummary.after.length - 6} altri
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFullDayHours(true)}
                    className="shrink-0 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                  >
                    Mostra 00–24
                  </button>
                </div>
              )}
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
                const isHolidayCal = isHolidayCalendar(cal);
                const checked = isHolidayCal || selectedCalIds.includes(cal.id);
                const swatchColor = isHolidayCal
                  ? HOLIDAY_GRAY_HEX
                  : cal.backgroundColor || '#0F6CBD';
                return (
                  <label
                    key={cal.id}
                    className={`flex min-h-[44px] items-center gap-3 rounded-xl border px-3 py-2 text-xs text-slate-800 dark:text-slate-100 ${
                      isHolidayCal
                        ? 'cursor-default border-slate-300 bg-slate-100/90 dark:border-slate-700 dark:bg-slate-800/80'
                        : 'cursor-pointer border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isHolidayCal}
                      onChange={() => toggleCalendar(cal.id)}
                      className={`h-4 w-4 rounded ${
                        isHolidayCal ? 'accent-slate-500 opacity-80' : 'accent-[#0F6CBD]'
                      }`}
                    />
                    <span
                      className="h-3 w-3 shrink-0 rounded-sm"
                      style={{ backgroundColor: swatchColor }}
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {cal.primary ? 'Calendario principale' : cal.summary}
                    </span>
                    {isHolidayCal && (
                      <span className="shrink-0 rounded border border-slate-300 bg-slate-200 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-300">
                        Sempre attivo
                      </span>
                    )}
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
        const activeColorHex = resolveDisplayEventColor(selectedEvent);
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
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const avail = resolveEventAvailability(selectedEvent, eventMetaOverrides);
                        const vis = resolveEventVisibility(selectedEvent, eventMetaOverrides);
                        return (
                          <>
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                                avail === 'free'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
                              }`}
                            >
                              {avail === 'free' ? (
                                <Check className="h-2.5 w-2.5" />
                              ) : (
                                <Clock className="h-2.5 w-2.5" />
                              )}
                              {avail === 'free' ? 'Disponibile' : 'Occupato'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                                vis === 'public'
                                  ? 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300'
                                  : 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {vis === 'public' ? (
                                <Globe className="h-2.5 w-2.5" />
                              ) : (
                                <Lock className="h-2.5 w-2.5" />
                              )}
                              {vis === 'public' ? 'Pubblico' : 'Privato'}
                            </span>
                          </>
                        );
                      })()}
                    </div>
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
        const activeColorHex = resolveDisplayEventColor(quickColorTarget);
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

              {!editingEvent && createCalendarOptions.length >= 2 && (
                <div>
                  <label
                    htmlFor="zeno-event-target-calendar"
                    className="block text-xs font-semibold text-slate-600 dark:text-slate-300"
                  >
                    Calendario di destinazione
                  </label>
                  <div className="relative mt-1 flex items-center">
                    <span
                      className="pointer-events-none absolute left-3 h-2.5 w-2.5 rounded-full ring-1 ring-black/10 dark:ring-white/20"
                      style={{
                        backgroundColor: selectedCreateCalendar?.backgroundColor || '#0F6CBD',
                      }}
                      aria-hidden="true"
                    />
                    <select
                      id="zeno-event-target-calendar"
                      value={effectiveCreateCalendarId}
                      onChange={(e) => setNewEventCalendarId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {createCalendarOptions.map((cal) => {
                        const writable = isWritableCalendar(cal);
                        const suffix = [
                          cal.primary ? 'Principale' : '',
                          !writable ? 'sola lettura' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <option key={cal.id} value={cal.id} disabled={!writable}>
                            {(cal.summary || cal.id) + (suffix ? ` (${suffix})` : '')}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              )}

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

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Disponibilità
                  </label>
                  <div
                    role="group"
                    aria-label="Disponibilità evento"
                    className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-700 dark:bg-slate-950/70"
                  >
                    <button
                      type="button"
                      onClick={() => setNewEventAvailability('busy')}
                      aria-pressed={newEventAvailability === 'busy'}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        newEventAvailability === 'busy'
                          ? 'bg-white text-rose-700 shadow-xs ring-1 ring-rose-200 dark:bg-slate-800 dark:text-rose-300 dark:ring-rose-800/70'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Occupato
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewEventAvailability('free')}
                      aria-pressed={newEventAvailability === 'free'}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        newEventAvailability === 'free'
                          ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-emerald-200 dark:bg-slate-800 dark:text-emerald-300 dark:ring-emerald-800/70'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Disponibile
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Visibilità
                  </label>
                  <div
                    role="group"
                    aria-label="Visibilità evento"
                    className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-700 dark:bg-slate-950/70"
                  >
                    <button
                      type="button"
                      onClick={() => setNewEventVisibility('private')}
                      aria-pressed={newEventVisibility === 'private'}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        newEventVisibility === 'private'
                          ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-300 dark:bg-slate-800 dark:text-white dark:ring-slate-600'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Privato
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewEventVisibility('public')}
                      aria-pressed={newEventVisibility === 'public'}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        newEventVisibility === 'public'
                          ? 'bg-white text-[#0F6CBD] shadow-xs ring-1 ring-sky-200 dark:bg-slate-800 dark:text-[#479EF5] dark:ring-sky-800/70'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Pubblico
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
