import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  ListTodo,
  Loader2,
  MapPin,
  StickyNote,
  Video,
} from 'lucide-react';
import { EmailAttachment, ThreadSummary, WorkspaceAuthError } from '../lib/gmailApi';
import { getCachedThread } from '../lib/mailCache';
import { loadFollowUps } from '../lib/followUpService';
import {
  subscribeEmailLifecycles,
  ZenoEmailLifecycle,
} from '../lib/lifecycleService';
import {
  subscribeSharedNotes,
  ZenoSharedNoteDoc,
} from '../lib/notesShareService';
import { extractWorkspaceDocLinksFromMessage } from '../lib/workspaceLinks';
import {
  listCalendars,
  listEvents,
  listTaskLists,
  listTasks,
  loadZenoNotesFromDrive,
  resolveEventAccentColor,
  WorkspaceContact,
  WorkspaceEvent,
  WorkspaceTask,
  ZenoNote,
} from '../lib/workspaceApis';

interface ContactContextSectionsProps {
  contact: WorkspaceContact;
  allContacts: WorkspaceContact[];
  recentThreads: ThreadSummary[];
  token: string;
  userEmail: string;
  onOpenThreadInMail?: (threadId: string) => void;
  onAuthExpired: () => void;
}

type SectionKey =
  | 'documents'
  | 'notes'
  | 'tasks'
  | 'projects'
  | 'followups'
  | 'events';

type MatchReason =
  | 'Email'
  | 'Diretto'
  | 'Thread'
  | 'Condivisa'
  | 'Autore'
  | 'Nome'
  | 'Pratica'
  | 'Partecipante'
  | 'Organizzatore'
  | 'Dominio';

const MAX_ITEMS = 5;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CALENDAR_STATE_PREFIX = 'zeno_cal_state_v1:';
const HOLIDAY_CAL_SUFFIX = '#holiday@group.v.calendar.google.com';

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.it',
  'hotmail.com',
  'hotmail.it',
  'live.com',
  'live.it',
  'msn.com',
  'yahoo.com',
  'yahoo.it',
  'icloud.com',
  'me.com',
  'mac.com',
  'libero.it',
  'virgilio.it',
  'tiscali.it',
  'alice.it',
  'tin.it',
  'fastwebnet.it',
  'pec.it',
  'legalmail.it',
  'aruba.it',
  'poste.it',
  'proton.me',
  'protonmail.com',
]);

interface CachedTasksPayload {
  ts: number;
  items: Array<{ task: WorkspaceTask; listTitle: string }>;
}

interface CachedEventsPayload {
  ts: number;
  items: WorkspaceEvent[];
}

interface CachedDriveNotesPayload {
  ts: number;
  items: ZenoNote[];
}

// Session-scoped in-memory caches (never stored in localStorage, prevent repeated API fetches)
const driveNotesCache = new Map<string, CachedDriveNotesPayload>();
const tasksCache = new Map<string, CachedTasksPayload>();
const eventsCache = new Map<string, CachedEventsPayload>();

function makeSessionKey(userEmail: string, token: string): string {
  const email = (userEmail || 'default').trim().toLowerCase();
  const tokTail = (token || '').slice(-12);
  return `${email}::${tokTail}`;
}

function extractBareEmail(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/<([^>]+)>/);
  const candidate = (match ? match[1] : trimmed).replace(/["']/g, '').trim().toLowerCase();
  return candidate.includes('@') ? candidate : '';
}

function extractEmailList(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\n]+/)
    .map((part) => extractBareEmail(part))
    .filter(Boolean);
}

function getEmailDomain(email?: string | null): string {
  const bare = extractBareEmail(email);
  const idx = bare.lastIndexOf('@');
  return idx >= 0 ? bare.slice(idx + 1).trim().toLowerCase() : '';
}

function normalizeTextForMatch(raw?: string | null): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9@._\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsFullName(haystack: string, normalizedFullName: string): boolean {
  if (!haystack || !normalizedFullName) return false;
  const words = normalizedFullName.split(' ').filter((w) => w.length >= 2);
  if (words.length < 2 || normalizedFullName.length < 6) return false;
  const escaped = normalizedFullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
}

function isSafeHttpUrl(url?: string | null): boolean {
  const clean = (url || '').trim();
  return /^https?:\/\//i.test(clean);
}

function isRealAttachment(att: EmailAttachment): boolean {
  const name = (att.filename || '').trim();
  if (!name) return false;
  const mime = (att.mimeType || '').toLowerCase();
  const isImage = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name);
  if (att.isInline && (att.contentId || att.contentLocation) && isImage) {
    return false;
  }
  if (isImage && att.size > 0 && att.size < 18 * 1024 && /logo|icon|banner|signature|firma/i.test(name)) {
    return false;
  }
  return true;
}

function formatBytesShort(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateIt(ms?: number | null): string {
  if (!ms || Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatEventDateRange(ev: WorkspaceEvent): string {
  if (ev.start?.date) {
    const [y, m, d] = ev.start.date.split('-').map(Number);
    if (y && m && d) {
      const dt = new Date(y, m - 1, d);
      return `${dt.toLocaleDateString('it-IT', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      })} · Tutto il giorno`;
    }
    return `${ev.start.date} · Tutto il giorno`;
  }
  if (ev.start?.dateTime) {
    const start = new Date(ev.start.dateTime);
    if (Number.isNaN(start.getTime())) return '';
    const datePart = start.toLocaleDateString('it-IT', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    });
    const timePart = start.toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} · ${timePart}`;
  }
  return '';
}

function getEventTimes(ev: WorkspaceEvent): { startMs: number; endMs: number } {
  const startRaw = ev.start?.dateTime || (ev.start?.date ? `${ev.start.date}T00:00:00` : '');
  const endRaw = ev.end?.dateTime || (ev.end?.date ? `${ev.end.date}T23:59:59` : startRaw);
  const startMs = startRaw ? new Date(startRaw).getTime() : 0;
  const endMs = endRaw ? new Date(endRaw).getTime() : startMs;
  return {
    startMs: Number.isNaN(startMs) ? 0 : startMs,
    endMs: Number.isNaN(endMs) ? startMs : endMs,
  };
}

function readSelectedCalendarIds(userEmail: string): string[] | null {
  try {
    const safe = (userEmail || 'default').trim().toLowerCase() || 'default';
    const raw = localStorage.getItem(`${CALENDAR_STATE_PREFIX}${encodeURIComponent(safe)}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { selectedCalIds?: unknown };
    if (!Array.isArray(parsed?.selectedCalIds)) return null;
    const list = parsed.selectedCalIds.filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0
    );
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

interface DocContextItem {
  id: string;
  title: string;
  directionLabel: 'Ricevuto' | 'Inviato' | 'Link Drive' | 'Pratica';
  subtitle: string;
  dateMs: number;
  url?: string;
  threadId?: string;
  reason: MatchReason;
}

interface NoteContextItem {
  id: string;
  title: string;
  snippet: string;
  updatedAtMs: number;
  pinned: boolean;
  isShared: boolean;
  reason: MatchReason;
}

interface TaskContextItem {
  id: string;
  title: string;
  listTitle: string;
  completed: boolean;
  dueMs: number;
  reason: MatchReason;
}

interface ProjectContextItem {
  id: string;
  recordKind: 'lifecycle' | 'project';
  title: string;
  stageLabel: string;
  isClosed: boolean;
  dueAtMs: number;
  threadId: string;
  reason: MatchReason;
}

interface FollowUpContextItem {
  id: string;
  threadId: string;
  subject: string;
  status: 'waiting' | 'due' | 'replied';
  remindAt: number;
  reason: MatchReason;
}

interface EventContextItem {
  id: string;
  title: string;
  whenLabel: string;
  startMs: number;
  location?: string;
  hasMeet: boolean;
  accentColor: string;
  htmlLink?: string;
  reason: MatchReason;
}

export const ContactContextSections: React.FC<ContactContextSectionsProps> = ({
  contact,
  allContacts,
  recentThreads,
  token,
  userEmail,
  onOpenThreadInMail,
  onAuthExpired,
}) => {
  const [expanded, setExpanded] = useState<Record<SectionKey, boolean>>({
    documents: false,
    notes: false,
    tasks: false,
    projects: false,
    followups: false,
    events: false,
  });

  const sessionKey = makeSessionKey(userEmail, token);

  // Local passive IDB cache hydrated only for already-fetched recentThreads (zero network calls)
  const [cachedThreadsById, setCachedThreadsById] = useState<Record<string, ThreadSummary>>({});

  // Read-only Firestore subscriptions already present in Zeno Mail
  const [lifecycles, setLifecycles] = useState<ZenoEmailLifecycle[]>([]);
  const [sharedNotes, setSharedNotes] = useState<ZenoSharedNoteDoc[]>([]);

  // Lazy-loaded session-cached API reads (only triggered when the user expands the section)
  const [driveNotes, setDriveNotes] = useState<ZenoNote[] | null>(
    () => driveNotesCache.get(sessionKey)?.items ?? null
  );
  const [loadingDriveNotes, setLoadingDriveNotes] = useState(false);

  const [tasksData, setTasksData] = useState<Array<{ task: WorkspaceTask; listTitle: string }> | null>(
    () => tasksCache.get(sessionKey)?.items ?? null
  );
  const [loadingTasks, setLoadingTasks] = useState(false);

  const [eventsData, setEventsData] = useState<WorkspaceEvent[] | null>(
    () => eventsCache.get(sessionKey)?.items ?? null
  );
  const [loadingEvents, setLoadingEvents] = useState(false);

  const normUserEmail = useMemo(() => extractBareEmail(userEmail), [userEmail]);
  const selfDomain = useMemo(() => getEmailDomain(normUserEmail), [normUserEmail]);

  const matcher = useMemo(() => {
    const primaryEmail = extractBareEmail(contact.email);
    const fullNameNorm = normalizeTextForMatch(contact.name);
    const emailAliases = new Set<string>();
    if (primaryEmail) emailAliases.add(primaryEmail);

    // Include aliases sharing the exact same multi-word normalized full name
    const fullNameWords = fullNameNorm.split(' ').filter((w) => w.length >= 2);
    if (fullNameWords.length >= 2 && fullNameNorm.length >= 6) {
      for (const c of allContacts) {
        if (normalizeTextForMatch(c.name) === fullNameNorm) {
          const e = extractBareEmail(c.email);
          if (e) emailAliases.add(e);
        }
      }
    }

    const rawDomain = getEmailDomain(primaryEmail);
    const externalDomain =
      rawDomain && !FREE_EMAIL_DOMAINS.has(rawDomain) && rawDomain !== selfDomain
        ? rawDomain
        : '';

    const threadIds = new Set<string>();
    for (const t of recentThreads) {
      if (t.id) threadIds.add(t.id);
    }

    const hasExactEmail = (raw?: string | null): boolean => {
      if (emailAliases.size === 0 || !raw) return false;
      const lower = raw.toLowerCase();
      for (const alias of emailAliases) {
        if (lower.includes(alias)) return true;
      }
      return false;
    };

    const hasEmailInList = (emails: string[]): boolean =>
      emails.some((e) => emailAliases.has(e));

    const hasExternalDomainInList = (emails: string[]): boolean => {
      if (!externalDomain) return false;
      return emails.some((e) => getEmailDomain(e) === externalDomain);
    };

    const hasExternalDomainInText = (raw?: string | null): boolean => {
      if (!externalDomain || !raw) return false;
      const lower = raw.toLowerCase();
      return lower.includes(`@${externalDomain}`) || new RegExp(`\\b${externalDomain.replace(/\./g, '\\.')}\\b`).test(lower);
    };

    const hasFullName = (raw?: string | null): boolean =>
      containsFullName(normalizeTextForMatch(raw), fullNameNorm);

    return {
      primaryEmail,
      fullNameNorm,
      emailAliases,
      externalDomain,
      threadIds,
      hasExactEmail,
      hasEmailInList,
      hasExternalDomainInList,
      hasExternalDomainInText,
      hasFullName,
    };
  }, [contact.email, contact.name, allContacts, recentThreads, selfDomain]);

  // Passive IndexedDB lookup only for the already-fetched recentThreads (max 8, zero network)
  useEffect(() => {
    let cancelled = false;
    const ids = recentThreads.map((t) => t.id).filter(Boolean).slice(0, 8);
    if (ids.length === 0) {
      setCachedThreadsById({});
      return;
    }
    void Promise.all(
      ids.map(async (id) => {
        const found = await getCachedThread(userEmail, id).catch(() => null);
        return found ? ([id, found] as const) : null;
      })
    ).then((rows) => {
      if (cancelled) return;
      const map: Record<string, ThreadSummary> = {};
      for (const r of rows) {
        if (r) map[r[0]] = r[1];
      }
      setCachedThreadsById(map);
    });
    return () => {
      cancelled = true;
    };
  }, [recentThreads, userEmail]);

  // Read-only Firestore subscriptions (mounted once per session inside ContactContextSections)
  useEffect(() => {
    if (!userEmail.trim()) return;
    const unsubLifecycles = subscribeEmailLifecycles({
      onUpdate: (items) => setLifecycles(items),
      onError: () => {
        // Degrade silently in read-only contact context
      },
    });
    const unsubNotes = subscribeSharedNotes({
      userEmail,
      onUpdate: ({ sharedWithMe, ownedSharedById }) => {
        const ownedList = Object.values(ownedSharedById);
        const byId = new Map<string, ZenoSharedNoteDoc>();
        for (const n of [...ownedList, ...sharedWithMe]) {
          byId.set(n.id, n);
        }
        setSharedNotes(Array.from(byId.values()));
      },
      onError: () => {
        // Degrade silently
      },
    });
    return () => {
      unsubLifecycles();
      unsubNotes();
    };
  }, [userEmail]);

  // Sync cached session payloads if token/userEmail changed
  useEffect(() => {
    const cachedNotes = driveNotesCache.get(sessionKey);
    setDriveNotes(
      cachedNotes && Date.now() - cachedNotes.ts < CACHE_TTL_MS ? cachedNotes.items : null
    );
    const cachedT = tasksCache.get(sessionKey);
    setTasksData(cachedT && Date.now() - cachedT.ts < CACHE_TTL_MS ? cachedT.items : null);
    const cachedE = eventsCache.get(sessionKey);
    setEventsData(cachedE && Date.now() - cachedE.ts < CACHE_TTL_MS ? cachedE.items : null);
  }, [sessionKey]);

  const ensureDriveNotesLoaded = useCallback(async () => {
    if (!token) return;
    const cached = driveNotesCache.get(sessionKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      setDriveNotes(cached.items);
      return;
    }
    if (loadingDriveNotes) return;
    setLoadingDriveNotes(true);
    try {
      const res = await loadZenoNotesFromDrive(token);
      driveNotesCache.set(sessionKey, { ts: Date.now(), items: res.notes });
      setDriveNotes(res.notes);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        setDriveNotes([]);
      }
    } finally {
      setLoadingDriveNotes(false);
    }
  }, [token, sessionKey, loadingDriveNotes, onAuthExpired]);

  const ensureTasksLoaded = useCallback(async () => {
    if (!token) return;
    const cached = tasksCache.get(sessionKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      setTasksData(cached.items);
      return;
    }
    if (loadingTasks) return;
    setLoadingTasks(true);
    try {
      const lists = (await listTaskLists(token)).slice(0, 4);
      const all: Array<{ task: WorkspaceTask; listTitle: string }> = [];
      const fetched = await Promise.all(
        lists.map((l) =>
          listTasks(token, l.id)
            .then((tasks) => tasks.map((task) => ({ task, listTitle: l.title || 'Attività' })))
            .catch((err) => {
              if (err instanceof WorkspaceAuthError) throw err;
              return [];
            })
        )
      );
      for (const batch of fetched) {
        all.push(...batch);
      }
      tasksCache.set(sessionKey, { ts: Date.now(), items: all });
      setTasksData(all);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        setTasksData([]);
      }
    } finally {
      setLoadingTasks(false);
    }
  }, [token, sessionKey, loadingTasks, onAuthExpired]);

  const ensureEventsLoaded = useCallback(async () => {
    if (!token) return;
    const cached = eventsCache.get(sessionKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      setEventsData(cached.items);
      return;
    }
    if (loadingEvents) return;
    setLoadingEvents(true);
    try {
      const calendars = await listCalendars(token);
      const nonHoliday = calendars.filter(
        (c) => !c.id.toLowerCase().endsWith(HOLIDAY_CAL_SUFFIX)
      );
      const primaryCal = nonHoliday.find((c) => c.primary);
      const savedSelected = readSelectedCalendarIds(userEmail);
      let targetCalendars = nonHoliday;
      if (savedSelected && savedSelected.length > 0) {
        const set = new Set(savedSelected);
        targetCalendars = nonHoliday.filter((c) => set.has(c.id) || c.primary);
      }
      if (targetCalendars.length === 0 && primaryCal) {
        targetCalendars = [primaryCal];
      }
      const picked = targetCalendars.slice(0, 4);

      const now = new Date();
      const timeMin = now.toISOString();
      const timeMax = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString();
      const batches = await Promise.all(
        picked.map((cal) =>
          listEvents(token, cal.id, timeMin, timeMax, cal.backgroundColor).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [];
          })
        )
      );
      const byId = new Map<string, WorkspaceEvent>();
      for (const batch of batches) {
        for (const ev of batch) {
          const key = ev.iCalUID || `${ev.calendarId || 'primary'}:${ev.id}`;
          if (!byId.has(key)) byId.set(key, ev);
        }
      }
      const items = Array.from(byId.values());
      eventsCache.set(sessionKey, { ts: Date.now(), items });
      setEventsData(items);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        setEventsData([]);
      }
    } finally {
      setLoadingEvents(false);
    }
  }, [token, sessionKey, userEmail, loadingEvents, onAuthExpired]);

  const toggleSection = (key: SectionKey) => {
    setExpanded((prev) => {
      const nextOpen = !prev[key];
      if (nextOpen) {
        if (key === 'notes' && driveNotes === null) void ensureDriveNotesLoaded();
        if (key === 'tasks' && tasksData === null) void ensureTasksLoaded();
        if (key === 'events' && eventsData === null) void ensureEventsLoaded();
      }
      return { ...prev, [key]: nextOpen };
    });
  };

  // 1) Progetti e lifecycle (needed also for matching Drive files / linked tasks)
  const matchedLifecycles = useMemo<ProjectContextItem[]>(() => {
    const results: ProjectContextItem[] = [];
    for (const lc of lifecycles) {
      const counterparty = extractBareEmail(lc.counterpartyEmail);
      const collaboratorEmails = (lc.sharedWith || []).map((c) => extractBareEmail(c.email));
      const owner = extractBareEmail(lc.ownerEmail);
      const allLcEmails = [counterparty, ...collaboratorEmails, owner].filter(
        (e) => e && e !== normUserEmail
      );

      let reason: MatchReason | null = null;
      if (matcher.hasEmailInList(allLcEmails)) {
        reason = 'Diretto';
      } else if (
        (lc.gmailThreadId && matcher.threadIds.has(lc.gmailThreadId)) ||
        (lc.linkedThreadIds || []).some((tid) => matcher.threadIds.has(tid))
      ) {
        reason = 'Thread';
      } else if (matcher.hasFullName(lc.counterpartyName)) {
        reason = 'Nome';
      } else if (counterparty && matcher.hasExternalDomainInList([counterparty])) {
        reason = 'Dominio';
      }

      if (!reason) continue;
      results.push({
        id: lc.id,
        recordKind: lc.recordKind === 'project' ? 'project' : 'lifecycle',
        title: lc.subject || lc.projectRef || lc.templateName || 'Pratica',
        stageLabel: lc.isClosed ? lc.outcome || 'Chiusa' : lc.stageLabel || 'Attiva',
        isClosed: Boolean(lc.isClosed),
        dueAtMs: lc.dueAtMs || 0,
        threadId: lc.gmailThreadId || lc.linkedThreadIds?.[0] || '',
        reason,
      });
    }
    return results
      .sort((a, b) => {
        if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1;
        return (b.dueAtMs || 0) - (a.dueAtMs || 0);
      })
      .slice(0, MAX_ITEMS);
  }, [lifecycles, matcher, normUserEmail]);

  const linkedTaskIdsFromLifecycles = useMemo(() => {
    const matchedIds = new Set(matchedLifecycles.map((m) => m.id));
    const taskIds = new Set<string>();
    for (const lc of lifecycles) {
      if (matchedIds.has(lc.id) && lc.linkedTaskId) {
        taskIds.add(lc.linkedTaskId);
      }
    }
    return taskIds;
  }, [lifecycles, matchedLifecycles]);

  // 2) Documenti ricevuti e inviati (from recentThreads + passive IDB cache + matched lifecycles)
  const matchedDocuments = useMemo<DocContextItem[]>(() => {
    const byKey = new Map<string, DocContextItem>();
    const addDoc = (item: DocContextItem) => {
      const k = `${item.title.toLowerCase()}::${item.url || item.threadId || ''}`;
      if (!byKey.has(k)) {
        byKey.set(k, item);
      }
    };

    for (const t of recentThreads) {
      const hydrated = cachedThreadsById[t.id];
      const msgs =
        hydrated?.messages && hydrated.messages.length > 0
          ? hydrated.messages
          : t.messages && t.messages.length > 0
          ? t.messages
          : t.lastMessage
          ? [t.lastMessage]
          : [];

      for (const msg of msgs) {
        if (!msg) continue;
        const sender = extractBareEmail(msg.fromEmail);
        const recipients = [...extractEmailList(msg.to), ...extractEmailList(msg.cc)];
        const isFromContact = matcher.emailAliases.has(sender);
        const isFromSelf = Boolean(normUserEmail && sender === normUserEmail);
        const isDomainMatch =
          !isFromContact &&
          (matcher.hasExternalDomainInList([sender]) ||
            matcher.hasExternalDomainInList(recipients));
        const directionLabel: DocContextItem['directionLabel'] = isFromContact
          ? 'Ricevuto'
          : isFromSelf
          ? 'Inviato'
          : 'Ricevuto';
        const reason: MatchReason = isFromContact
          ? 'Email'
          : isFromSelf && matcher.hasEmailInList(recipients)
          ? 'Email'
          : isDomainMatch
          ? 'Dominio'
          : 'Thread';

        for (const att of msg.attachments || []) {
          if (!isRealAttachment(att)) continue;
          addDoc({
            id: `att:${t.id}:${msg.id}:${att.attachmentId || att.filename}`,
            title: att.filename,
            directionLabel,
            subtitle: [formatBytesShort(att.size), msg.subject || ''].filter(Boolean).join(' · '),
            dateMs: msg.internalDate || 0,
            threadId: t.id,
            reason,
          });
        }

        const links = extractWorkspaceDocLinksFromMessage(msg.htmlBody, msg.textBody);
        for (const link of links) {
          addDoc({
            id: `lnk:${t.id}:${link.key}`,
            title: link.label || 'Documento Workspace',
            directionLabel: 'Link Drive',
            subtitle: msg.subject || link.originalUrl,
            dateMs: msg.internalDate || 0,
            url: isSafeHttpUrl(link.originalUrl) ? link.originalUrl : undefined,
            threadId: t.id,
            reason,
          });
        }
      }
    }

    // Drive files explicitly linked to matched lifecycles/projects
    const matchedLcIds = new Set(matchedLifecycles.map((m) => m.id));
    for (const lc of lifecycles) {
      if (!matchedLcIds.has(lc.id)) continue;
      if (!lc.driveFileName && !lc.driveFileUrl) continue;
      addDoc({
        id: `lc:${lc.id}:drive`,
        title: lc.driveFileName || 'File Drive collegato',
        directionLabel: 'Pratica',
        subtitle: lc.subject || lc.templateName || 'Pratica',
        dateMs: lc.updatedAtMs || lc.createdAtMs || 0,
        url: isSafeHttpUrl(lc.driveFileUrl) ? lc.driveFileUrl : undefined,
        threadId: lc.gmailThreadId || undefined,
        reason: 'Pratica',
      });
    }

    return Array.from(byKey.values())
      .sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0))
      .slice(0, MAX_ITEMS);
  }, [recentThreads, cachedThreadsById, lifecycles, matchedLifecycles, matcher, normUserEmail]);

  // 3) Follow-up (100% localStorage)
  const matchedFollowUps = useMemo<FollowUpContextItem[]>(() => {
    const all = loadFollowUps(userEmail);
    const results: FollowUpContextItem[] = [];
    for (const item of all) {
      const recipients = extractEmailList(item.to);
      let reason: MatchReason | null = null;
      if (matcher.hasEmailInList(recipients)) {
        reason = 'Email';
      } else if (item.threadId && matcher.threadIds.has(item.threadId)) {
        reason = 'Thread';
      } else if (matcher.hasExternalDomainInList(recipients)) {
        reason = 'Dominio';
      }
      if (!reason) continue;
      if (item.status === 'dismissed') continue;
      results.push({
        id: item.id,
        threadId: item.threadId,
        subject: item.subject || '(Senza oggetto)',
        status: item.status,
        remindAt: item.remindAt,
        reason,
      });
    }
    return results.slice(0, MAX_ITEMS);
  }, [userEmail, matcher]);

  // 4) Note (Firestore shared notes + lazy-cached Drive notes)
  const matchedNotes = useMemo<NoteContextItem[]>(() => {
    const byId = new Map<string, NoteContextItem>();

    const checkTextReason = (text: string): MatchReason | null => {
      if (matcher.hasExactEmail(text)) return 'Email';
      if (matcher.hasFullName(text)) return 'Nome';
      if (matcher.hasExternalDomainInText(text)) return 'Dominio';
      return null;
    };

    for (const n of driveNotes || []) {
      const sharedEmails = (n.sharedWithEmails || []).map((e) => extractBareEmail(e));
      let reason: MatchReason | null = null;
      if (matcher.hasEmailInList(sharedEmails)) {
        reason = 'Condivisa';
      } else {
        reason = checkTextReason(`${n.title || ''} ${n.content || ''}`);
      }
      if (!reason) continue;
      byId.set(n.id, {
        id: n.id,
        title: (n.title || '').trim() || 'Nota senza titolo',
        snippet: (n.content || '').replace(/\s+/g, ' ').trim().slice(0, 110),
        updatedAtMs: n.updatedAt || 0,
        pinned: Boolean(n.pinned),
        isShared: sharedEmails.length > 0,
        reason,
      });
    }

    for (const sn of sharedNotes) {
      let reason: MatchReason | null = null;
      if (!sn.isOwnedByMe && matcher.hasFullName(sn.ownerName)) {
        reason = 'Autore';
      } else {
        reason = checkTextReason(`${sn.title || ''} ${sn.content || ''}`);
      }
      if (!reason || byId.has(sn.id)) continue;
      byId.set(sn.id, {
        id: sn.id,
        title: (sn.title || '').trim() || 'Nota condivisa',
        snippet: (sn.content || '').replace(/\s+/g, ' ').trim().slice(0, 110),
        updatedAtMs: sn.updatedAtMs || 0,
        pinned: Boolean(sn.pinned),
        isShared: true,
        reason,
      });
    }

    return Array.from(byId.values())
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      })
      .slice(0, MAX_ITEMS);
  }, [driveNotes, sharedNotes, matcher]);

  // 5) Attività (lazy-cached Google Tasks)
  const matchedTasks = useMemo<TaskContextItem[]>(() => {
    if (!tasksData) return [];
    const results: TaskContextItem[] = [];
    for (const { task, listTitle } of tasksData) {
      if (!task.title?.trim()) continue;
      const combined = `${task.title} ${task.notes || ''}`;
      let reason: MatchReason | null = null;
      if (linkedTaskIdsFromLifecycles.has(task.id)) {
        reason = 'Pratica';
      } else if (matcher.hasExactEmail(combined)) {
        reason = 'Email';
      } else if (matcher.hasFullName(combined)) {
        reason = 'Nome';
      } else if (matcher.hasExternalDomainInText(combined)) {
        reason = 'Dominio';
      } else if (
        Array.from(matcher.threadIds).some((tid) => tid.length >= 8 && combined.includes(tid))
      ) {
        reason = 'Thread';
      }
      if (!reason) continue;
      const dueMs = task.due ? new Date(task.due).getTime() : 0;
      results.push({
        id: task.id,
        title: task.title.trim(),
        listTitle,
        completed: task.status === 'completed',
        dueMs: Number.isNaN(dueMs) ? 0 : dueMs,
        reason,
      });
    }
    return results
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.dueMs && b.dueMs) return a.dueMs - b.dueMs;
        if (a.dueMs) return -1;
        if (b.dueMs) return 1;
        return 0;
      })
      .slice(0, MAX_ITEMS);
  }, [tasksData, matcher, linkedTaskIdsFromLifecycles]);

  // 6) Appuntamenti futuri (lazy-cached Google Calendar events)
  const matchedEvents = useMemo<EventContextItem[]>(() => {
    if (!eventsData) return [];
    const nowMs = Date.now();
    const results: EventContextItem[] = [];
    for (const ev of eventsData) {
      if (ev.status === 'cancelled') continue;
      const { startMs, endMs } = getEventTimes(ev);
      if (endMs < nowMs) continue;

      const attendeeEmails = (ev.attendees || []).map((a) => extractBareEmail(a.email)).filter(Boolean);
      const organizerEmail = extractBareEmail(ev.organizer?.email);
      const participantNames = [
        ev.organizer?.displayName || '',
        ...(ev.attendees || []).map((a) => a.displayName || ''),
      ].join(' ');
      const textFields = `${ev.summary || ''} ${ev.description || ''}`;

      let reason: MatchReason | null = null;
      if (matcher.hasEmailInList(attendeeEmails)) {
        reason = 'Partecipante';
      } else if (organizerEmail && matcher.emailAliases.has(organizerEmail)) {
        reason = 'Organizzatore';
      } else if (matcher.hasFullName(participantNames) || matcher.hasFullName(textFields)) {
        reason = 'Nome';
      } else if (matcher.hasExactEmail(textFields)) {
        reason = 'Email';
      } else if (
        matcher.hasExternalDomainInList(
          [organizerEmail, ...attendeeEmails].filter((e) => e && e !== normUserEmail)
        )
      ) {
        reason = 'Dominio';
      }

      if (!reason) continue;
      results.push({
        id: `${ev.calendarId || 'primary'}:${ev.id}`,
        title: (ev.summary || '').trim() || '(Senza titolo)',
        whenLabel: formatEventDateRange(ev),
        startMs,
        location: ev.location?.trim() || undefined,
        hasMeet: Boolean(ev.hangoutLink),
        accentColor: resolveEventAccentColor(ev),
        htmlLink: isSafeHttpUrl(ev.htmlLink) ? ev.htmlLink : undefined,
        reason,
      });
    }
    return results.sort((a, b) => a.startMs - b.startMs).slice(0, MAX_ITEMS);
  }, [eventsData, matcher, normUserEmail]);

  const renderBadge = (reason: MatchReason) => (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
        reason === 'Dominio'
          ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
      }`}
    >
      {reason}
    </span>
  );

  const renderSection = (params: {
    key: SectionKey;
    title: string;
    icon: React.ReactNode;
    count: number | null;
    loading?: boolean;
    lazyHint?: boolean;
    emptyText: string;
    children: React.ReactNode;
  }) => {
    const isOpen = expanded[params.key];
    return (
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40">
        <button
          type="button"
          onClick={() => toggleSection(params.key)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/60"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-[#0F6CBD] dark:text-[#479EF5]">{params.icon}</span>
            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {params.title}
            </span>
            {params.loading ? (
              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-slate-400" />
            ) : params.count !== null ? (
              <span className="shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                {params.count}
              </span>
            ) : params.lazyHint ? (
              <span className="shrink-0 text-[10px] text-slate-400">Apri</span>
            ) : null}
          </div>
          {isOpen ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
        </button>

        {isOpen && (
          <div className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {params.loading ? (
              <div className="flex items-center gap-2 px-3 py-3 text-[11px] text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                Caricamento in corso…
              </div>
            ) : params.count === 0 ? (
              <p className="px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                {params.emptyText}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {params.children}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mt-6 space-y-2 border-t border-slate-200 pt-5 dark:border-slate-800">
      <h3 className="mb-2.5 font-display text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Contesto relazionale
      </h3>

      {renderSection({
        key: 'documents',
        title: 'Documenti ricevuti e inviati',
        icon: <FileText className="h-3.5 w-3.5" />,
        count: matchedDocuments.length,
        emptyText: 'Nessun documento o allegato correlato trovato nelle fonti locali.',
        children: matchedDocuments.map((doc) => {
          const content = (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {doc.title}
                  </p>
                  {renderBadge(doc.reason)}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {doc.directionLabel}
                  </span>
                  {doc.subtitle ? ` · ${doc.subtitle}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400">
                {doc.dateMs > 0 && (
                  <span className="font-mono tabular-nums">{formatDateIt(doc.dateMs)}</span>
                )}
                {doc.url ? (
                  <ExternalLink className="h-3 w-3" />
                ) : doc.threadId && onOpenThreadInMail ? (
                  <ChevronRight className="h-3 w-3" />
                ) : null}
              </div>
            </>
          );

          if (doc.url) {
            return (
              <a
                key={doc.id}
                href={doc.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {content}
              </a>
            );
          }

          if (doc.threadId && onOpenThreadInMail) {
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onOpenThreadInMail(doc.threadId!)}
                className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {content}
              </button>
            );
          }

          return (
            <div key={doc.id} className="flex items-start justify-between gap-2 px-3 py-2">
              {content}
            </div>
          );
        }),
      })}

      {renderSection({
        key: 'notes',
        title: 'Note',
        icon: <StickyNote className="h-3.5 w-3.5" />,
        count: driveNotes === null && matchedNotes.length === 0 ? null : matchedNotes.length,
        loading: loadingDriveNotes,
        lazyHint: driveNotes === null,
        emptyText: 'Nessuna nota correlata trovata per questo contatto.',
        children: matchedNotes.map((note) => (
          <div key={note.id} className="px-3 py-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {note.title}
                </p>
                {renderBadge(note.reason)}
              </div>
              {note.updatedAtMs > 0 && (
                <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                  {formatDateIt(note.updatedAtMs)}
                </span>
              )}
            </div>
            {note.snippet && (
              <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                {note.snippet}
              </p>
            )}
          </div>
        )),
      })}

      {renderSection({
        key: 'tasks',
        title: 'Attività',
        icon: <ListTodo className="h-3.5 w-3.5" />,
        count: tasksData === null ? null : matchedTasks.length,
        loading: loadingTasks,
        lazyHint: tasksData === null,
        emptyText: 'Nessuna attività correlata trovata in Google Tasks.',
        children: matchedTasks.map((task) => (
          <div key={task.id} className="flex items-start gap-2 px-3 py-2">
            {task.completed ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p
                  className={`truncate text-xs font-semibold ${
                    task.completed
                      ? 'text-slate-500 line-through dark:text-slate-400'
                      : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {task.title}
                </p>
                {renderBadge(task.reason)}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {task.listTitle}
                {task.dueMs > 0 ? ` · Scad. ${formatDateIt(task.dueMs)}` : ''}
              </p>
            </div>
          </div>
        )),
      })}

      {renderSection({
        key: 'projects',
        title: 'Progetti e lifecycle',
        icon: <FolderKanban className="h-3.5 w-3.5" />,
        count: matchedLifecycles.length,
        emptyText: 'Nessun progetto o lifecycle associato a questo contatto.',
        children: matchedLifecycles.map((item) => {
          const inner = (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                    {item.recordKind === 'project' ? 'Progetto' : 'Lifecycle'}
                  </span>
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {item.title}
                  </p>
                  {renderBadge(item.reason)}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  Stato: <span className="font-medium text-slate-600 dark:text-slate-300">{item.stageLabel}</span>
                  {item.dueAtMs > 0 ? ` · Scad. ${formatDateIt(item.dueAtMs)}` : ''}
                </p>
              </div>
              {item.threadId && onOpenThreadInMail && (
                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
            </>
          );
          if (item.threadId && onOpenThreadInMail) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenThreadInMail(item.threadId)}
                className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {inner}
              </button>
            );
          }
          return (
            <div key={item.id} className="flex items-start justify-between gap-2 px-3 py-2">
              {inner}
            </div>
          );
        }),
      })}

      {renderSection({
        key: 'followups',
        title: 'Follow-up',
        icon: <Clock className="h-3.5 w-3.5" />,
        count: matchedFollowUps.length,
        emptyText: 'Nessun follow-up in attesa o in scadenza per questo contatto.',
        children: matchedFollowUps.map((fu) => {
          const statusLabel =
            fu.status === 'due'
              ? 'Scaduto'
              : fu.status === 'replied'
              ? 'Risposto'
              : 'In attesa';
          const statusTone =
            fu.status === 'due'
              ? 'text-red-600 dark:text-red-400'
              : fu.status === 'replied'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-amber-600 dark:text-amber-400';

          const inner = (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {fu.subject}
                  </p>
                  {renderBadge(fu.reason)}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  <span className={`font-semibold ${statusTone}`}>{statusLabel}</span>
                  {fu.remindAt > 0 ? ` · Promemoria ${formatDateIt(fu.remindAt)}` : ''}
                </p>
              </div>
              {fu.threadId && onOpenThreadInMail && (
                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
            </>
          );

          if (fu.threadId && onOpenThreadInMail) {
            return (
              <button
                key={fu.id}
                type="button"
                onClick={() => onOpenThreadInMail(fu.threadId)}
                className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {inner}
              </button>
            );
          }
          return (
            <div key={fu.id} className="flex items-start justify-between gap-2 px-3 py-2">
              {inner}
            </div>
          );
        }),
      })}

      {renderSection({
        key: 'events',
        title: 'Appuntamenti futuri',
        icon: <CalendarDays className="h-3.5 w-3.5" />,
        count: eventsData === null ? null : matchedEvents.length,
        loading: loadingEvents,
        lazyHint: eventsData === null,
        emptyText: 'Nessun appuntamento futuro trovato nei prossimi 90 giorni.',
        children: matchedEvents.map((ev) => {
          const inner = (
            <>
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: ev.accentColor }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {ev.title}
                  </p>
                  {renderBadge(ev.reason)}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{ev.whenLabel}</span>
                  {ev.hasMeet && (
                    <span className="inline-flex items-center gap-0.5 text-[#0F6CBD] dark:text-[#479EF5]">
                      <Video className="h-3 w-3" /> Meet
                    </span>
                  )}
                  {ev.location && (
                    <span className="inline-flex min-w-0 items-center gap-0.5 truncate">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{ev.location}</span>
                    </span>
                  )}
                </p>
              </div>
              {ev.htmlLink && <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />}
            </>
          );

          if (ev.htmlLink) {
            return (
              <a
                key={ev.id}
                href={ev.htmlLink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
              >
                {inner}
              </a>
            );
          }

          return (
            <div key={ev.id} className="flex items-start gap-2 px-3 py-2">
              {inner}
            </div>
          );
        }),
      })}
    </div>
  );
};
