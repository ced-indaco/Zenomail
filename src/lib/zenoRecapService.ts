import {
  getThread,
  listThreads,
  parseEmailAddress,
  splitEmailHeaderList,
  ThreadSummary,
  WorkspaceAuthError,
} from './gmailApi';
import {
  listEvents,
  listTaskLists,
  listTasks,
  WorkspaceContact,
  WorkspaceEvent,
} from './workspaceApis';
import { caseMatchesThreadId, type ZenoEmailLifecycle } from './lifecycleService';
import { type FollowUpItem } from './followUpService';
import { normalizeEmailKey } from './presenceService';
import { generateZenoRecapJson } from './geminiClient';

export interface ZenoRecapTopicOrOffer {
  title: string;
  detail: string;
  dateLabel?: string;
  threadId?: string;
}

export interface ZenoRecapCommitment {
  owner: 'noi' | 'cliente' | 'entrambi';
  text: string;
  threadId?: string;
}

export interface ZenoRecapOpenQuestion {
  text: string;
  severity: 'alta' | 'normale';
  threadId?: string;
}

export interface ZenoRecapRecentThread {
  threadId: string;
  subject: string;
  dateMs: number;
  snippet: string;
  fromSelf: boolean;
  messageCount: number;
}

export interface ZenoRecapUpcomingEvent {
  id: string;
  summary: string;
  startStr: string;
  location?: string;
  htmlLink?: string;
  meetLink?: string;
}

export interface ZenoRecapRelatedTask {
  id: string;
  title: string;
  due?: string;
  listTitle?: string;
}

export interface ZenoRecapRelatedCase {
  id: string;
  title: string;
  recordKind: 'project' | 'lifecycle';
  statusLabel: string;
  isClosed: boolean;
  value?: string;
  ref?: string;
}

export interface ZenoRecapRelatedFollowUp {
  id: string;
  threadId: string;
  subject: string;
  dueAtMs: number;
  status: string;
}

export interface ZenoRelationshipRecap {
  cacheKey: string;
  counterpartyName: string;
  counterpartyEmail: string;
  companyOrRole?: string;
  phone?: string;
  photoUrl?: string;
  generatedAtMs: number;
  summary: string;
  recentTopicsAndOffers: ZenoRecapTopicOrOffer[];
  commitments: ZenoRecapCommitment[];
  openQuestions: ZenoRecapOpenQuestion[];
  recentThreads: ZenoRecapRecentThread[];
  upcomingEvents: ZenoRecapUpcomingEvent[];
  relatedTasks: ZenoRecapRelatedTask[];
  relatedCases: ZenoRecapRelatedCase[];
  relatedFollowUps: ZenoRecapRelatedFollowUp[];
}

const sessionRecapCache = new Map<string, ZenoRelationshipRecap>();

export function buildZenoRecapCacheKey(userEmail: string, counterpartyEmail: string, fallbackThreadId: string): string {
  const selfKey = normalizeEmailKey(userEmail || 'default') || 'default';
  const cpKey = normalizeEmailKey(counterpartyEmail || '') || `thread:${fallbackThreadId}`;
  return `${selfKey}::${cpKey}`;
}

export function resolveRecapCounterparty(
  thread: ThreadSummary,
  userEmail: string,
  contacts: WorkspaceContact[]
): {
  name: string;
  email: string;
  companyOrRole?: string;
  phone?: string;
  photoUrl?: string;
} {
  const selfLower = normalizeEmailKey(userEmail || '');
  const msgs =
    thread.messages && thread.messages.length > 0
      ? thread.messages
      : thread.lastMessage
      ? [thread.lastMessage]
      : [];

  let foundEmail = '';
  let foundName = '';

  // 1. Prefer the most recent external sender in the thread
  const sortedNewest = [...msgs].sort((a, b) => b.internalDate - a.internalDate);
  for (const m of sortedNewest) {
    const email = normalizeEmailKey(m.fromEmail || '');
    if (email && email !== selfLower) {
      foundEmail = email;
      foundName = (m.fromName || '').trim();
      break;
    }
  }

  // 2. If all messages were sent by self, inspect recipients (To / Cc)
  if (!foundEmail) {
    for (const m of sortedNewest) {
      const candidates = [
        ...splitEmailHeaderList(m.to || ''),
        ...splitEmailHeaderList(m.cc || ''),
      ];
      for (const raw of candidates) {
        const parsed = parseEmailAddress(raw);
        const email = normalizeEmailKey(parsed.email || '');
        if (email && email !== selfLower) {
          foundEmail = email;
          foundName = (parsed.name || '').trim();
          break;
        }
      }
      if (foundEmail) break;
    }
  }

  // 3. Fallback to lastMessage sender
  if (!foundEmail && thread.lastMessage) {
    foundEmail = normalizeEmailKey(thread.lastMessage.fromEmail || '');
    foundName = (thread.lastMessage.fromName || '').trim();
  }

  const matchedContact = foundEmail
    ? contacts.find((c) => normalizeEmailKey(c.email || '') === foundEmail)
    : undefined;

  const displayName =
    (matchedContact?.name || '').trim() ||
    foundName ||
    (foundEmail ? foundEmail.split('@')[0] : 'Interlocutore');

  const companyOrRole = [matchedContact?.jobTitle, matchedContact?.organization]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(' · ');

  return {
    name: displayName,
    email: foundEmail,
    companyOrRole: companyOrRole || undefined,
    phone: matchedContact?.phone?.trim() || undefined,
    photoUrl: matchedContact?.photoUrl?.trim() || undefined,
  };
}

export function getCachedZenoRecap(
  thread: ThreadSummary,
  userEmail: string,
  contacts: WorkspaceContact[]
): ZenoRelationshipRecap | null {
  const cp = resolveRecapCounterparty(thread, userEmail, contacts);
  const key = buildZenoRecapCacheKey(userEmail, cp.email, thread.id);
  return sessionRecapCache.get(key) || null;
}

function htmlToCompactText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractCompactMessageText(msg: ThreadSummary['lastMessage']): string {
  const raw = (msg.textBody || '').trim() || htmlToCompactText(msg.htmlBody || '') || msg.snippet || '';
  return raw.replace(/\s+\n/g, '\n').trim().slice(0, 850);
}

function formatEventStartItalian(ev: WorkspaceEvent): string {
  const raw = ev.start?.dateTime || ev.start?.date || '';
  if (!raw) return 'Data da definire';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('it-IT', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    });
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleString('it-IT', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeGmailSearchValue(value: string): string {
  return value.replace(/"/g, '').trim();
}

export async function generateZenoRelationshipRecap(params: {
  token: string;
  userEmail: string;
  thread: ThreadSummary;
  contacts: WorkspaceContact[];
  lifecycles: ZenoEmailLifecycle[];
  followUps: FollowUpItem[];
  forceRefresh?: boolean;
}): Promise<ZenoRelationshipRecap> {
  const { token, userEmail, thread, contacts, lifecycles, followUps, forceRefresh } = params;
  const selfLower = normalizeEmailKey(userEmail || '');
  const cp = resolveRecapCounterparty(thread, userEmail, contacts);
  const cacheKey = buildZenoRecapCacheKey(userEmail, cp.email, thread.id);

  if (!forceRefresh) {
    const cached = sessionRecapCache.get(cacheKey);
    if (cached) return cached;
  }

  const now = new Date();
  const futureLimit = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

  // 1. Fetch Gmail history, Calendar events, and Google Tasks lists in parallel
  const gmailQuery = cp.email
    ? `from:${escapeGmailSearchValue(cp.email)} OR to:${escapeGmailSearchValue(cp.email)}`
    : '';

  const [gmailListRes, eventsRes, taskListsRes] = await Promise.allSettled([
    gmailQuery
      ? listThreads(token, { q: gmailQuery, maxResults: 9 })
      : Promise.resolve({ threads: [thread], nextPageToken: undefined }),
    listEvents(token, 'primary', now.toISOString(), futureLimit.toISOString()),
    listTaskLists(token),
  ]);

  if (gmailListRes.status === 'rejected' && gmailListRes.reason instanceof WorkspaceAuthError) {
    throw gmailListRes.reason;
  }

  const listedThreads: ThreadSummary[] =
    gmailListRes.status === 'fulfilled' ? gmailListRes.value.threads : [];

  // Combine listed threads with currently open thread (ensuring open thread is always present & first)
  const threadMap = new Map<string, ThreadSummary>();
  threadMap.set(thread.id, thread);
  for (const t of listedThreads) {
    if (!threadMap.has(t.id)) {
      threadMap.set(t.id, t);
    }
  }

  const candidateThreads = Array.from(threadMap.values())
    .sort((a, b) => (b.lastMessage?.internalDate || 0) - (a.lastMessage?.internalDate || 0))
    .slice(0, 7);

  // Hydrate threads that don't yet have full message bodies
  const hydratedSettled = await Promise.allSettled(
    candidateThreads.map(async (t) => {
      const hasBody =
        t.messages &&
        t.messages.length > 0 &&
        t.messages.some((m) => (m.textBody || m.htmlBody || '').trim().length > 0);
      if (hasBody) return t;
      return getThread(token, t.id);
    })
  );

  for (const res of hydratedSettled) {
    if (res.status === 'rejected' && res.reason instanceof WorkspaceAuthError) {
      throw res.reason;
    }
  }

  const fullThreads: ThreadSummary[] = hydratedSettled.map((res, idx) =>
    res.status === 'fulfilled' ? res.value : candidateThreads[idx]
  );

  const validThreadIds = new Set(fullThreads.map((t) => t.id));
  const cpNameLower = cp.name.trim().toLowerCase();
  const cpEmailLower = cp.email.trim().toLowerCase();

  // 2. Match Zeno Progetti & Email Lifecycle
  const matchedCases = lifecycles.filter((c) => {
    if (caseMatchesThreadId(c, thread.id)) return true;
    for (const tid of validThreadIds) {
      if (caseMatchesThreadId(c, tid)) return true;
    }
    const cEmail = normalizeEmailKey(c.counterpartyEmail || '');
    if (cpEmailLower && cEmail && cEmail === cpEmailLower) return true;
    if (cpNameLower.length >= 5 && (c.counterpartyName || '').toLowerCase().includes(cpNameLower)) {
      return true;
    }
    return false;
  });

  // 3. Match Follow-up items
  const matchedFollowUps = followUps
    .filter((f) => {
      if (f.status === 'dismissed' || f.status === 'replied') return false;
      if (validThreadIds.has(f.threadId)) return true;
      if (
        cpEmailLower &&
        splitEmailHeaderList(f.to || '').some(
          (raw) => normalizeEmailKey(parseEmailAddress(raw).email || '') === cpEmailLower
        )
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => a.remindAt - b.remindAt);

  // 4. Match upcoming Google Calendar events
  const allUpcomingEvents = eventsRes.status === 'fulfilled' ? eventsRes.value : [];
  const matchedEvents: ZenoRecapUpcomingEvent[] = allUpcomingEvents
    .filter((ev) => {
      if (ev.status === 'cancelled') return false;
      const attendeeMatch = (ev.attendees || []).some(
        (a) => cpEmailLower && normalizeEmailKey(a.email || '') === cpEmailLower
      );
      if (attendeeMatch) return true;
      const organizerMatch =
        cpEmailLower && normalizeEmailKey(ev.organizer?.email || '') === cpEmailLower;
      if (organizerMatch) return true;
      const haystack = `${ev.summary || ''} ${ev.description || ''}`.toLowerCase();
      if (cpEmailLower && haystack.includes(cpEmailLower)) return true;
      if (cpNameLower.length >= 5 && haystack.includes(cpNameLower)) return true;
      return false;
    })
    .slice(0, 6)
    .map((ev) => ({
      id: ev.id,
      summary: ev.summary?.trim() || '(Appuntamento senza titolo)',
      startStr: formatEventStartItalian(ev),
      location: ev.location?.trim() || undefined,
      htmlLink: ev.htmlLink || undefined,
      meetLink: ev.hangoutLink || undefined,
    }));

  // 5. Match open Google Tasks (top 2 task lists)
  const linkedCaseTaskIds = new Set(
    matchedCases.map((c) => c.linkedTaskId).filter((id): id is string => Boolean(id))
  );
  const caseRefs = matchedCases
    .map((c) => c.projectRef?.trim().toLowerCase())
    .filter((r): r is string => Boolean(r && r.length >= 3));

  const taskLists = taskListsRes.status === 'fulfilled' ? taskListsRes.value.slice(0, 2) : [];
  const tasksSettled = await Promise.allSettled(
    taskLists.map(async (tl) => ({
      listTitle: tl.title,
      tasks: await listTasks(token, tl.id),
    }))
  );

  const matchedTasks: ZenoRecapRelatedTask[] = [];
  for (const res of tasksSettled) {
    if (res.status !== 'fulfilled') continue;
    const { listTitle, tasks } = res.value;
    for (const task of tasks) {
      if (task.status === 'completed') continue;
      const hay = `${task.title || ''} ${task.notes || ''}`.toLowerCase();
      const hit =
        linkedCaseTaskIds.has(task.id) ||
        (cpEmailLower && hay.includes(cpEmailLower)) ||
        (cpNameLower.length >= 4 && hay.includes(cpNameLower)) ||
        caseRefs.some((r) => hay.includes(r));
      if (hit) {
        matchedTasks.push({
          id: task.id,
          title: task.title,
          due: task.due,
          listTitle,
        });
      }
    }
  }

  // 6. Build structured prompt context for Gemini
  const threadBlocks = fullThreads.map((t) => {
    const msgs =
      t.messages && t.messages.length > 0
        ? [...t.messages].sort((a, b) => a.internalDate - b.internalDate).slice(-3)
        : t.lastMessage
        ? [t.lastMessage]
        : [];
    const msgLines = msgs
      .map((m) => {
        const dtStr = new Date(m.internalDate).toLocaleString('it-IT', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        const isSelf = normalizeEmailKey(m.fromEmail || '') === selfLower;
        const sender = isSelf ? `NOI (${m.fromEmail})` : `${m.fromName || m.fromEmail} (${m.fromEmail})`;
        const atts =
          m.attachments && m.attachments.length > 0
            ? `\nAllegati: ${m.attachments.map((a) => a.filename).join(', ')}`
            : '';
        return `  - [${dtStr}] Da: ${sender}${atts}\n    Testo: ${extractCompactMessageText(m)}`;
      })
      .join('\n');

    return `[threadId: ${t.id}] Oggetto: ${t.lastMessage?.subject || '(Senza oggetto)'}\n${msgLines}`;
  });

  const casesBlock =
    matchedCases.length > 0
      ? matchedCases
          .map(
            (c) =>
              `- [${c.recordKind === 'project' ? 'Progetto' : 'Lifecycle'}] "${c.subject}" · Stato: ${
                c.isClosed ? `Chiuso (${c.outcome || 'completato'})` : c.stageLabel
              }${c.estimatedValue ? ` · Valore: ${c.estimatedValue}` : ''}${
                c.projectRef ? ` · Rif: ${c.projectRef}` : ''
              }${c.notes ? ` · Note: ${c.notes.slice(0, 220)}` : ''}`
          )
          .join('\n')
      : 'Nessun progetto o lifecycle collegato.';

  const followUpsBlock =
    matchedFollowUps.length > 0
      ? matchedFollowUps
          .map(
            (f) =>
              `- [threadId: ${f.threadId}] "${f.subject}" · Scadenza promemoria: ${new Date(
                f.remindAt
              ).toLocaleDateString('it-IT')} (${f.status})`
          )
          .join('\n')
      : 'Nessun follow-up attivo.';

  const eventsBlock =
    matchedEvents.length > 0
      ? matchedEvents
          .map((e) => `- ${e.startStr}: ${e.summary}${e.location ? ` (${e.location})` : ''}`)
          .join('\n')
      : 'Nessun appuntamento futuro programmato.';

  const tasksBlock =
    matchedTasks.length > 0
      ? matchedTasks
          .slice(0, 8)
          .map(
            (t) =>
              `- ${t.title}${t.due ? ` (scad. ${new Date(t.due).toLocaleDateString('it-IT')})` : ''}`
          )
          .join('\n')
      : 'Nessuna attività aperta collegata.';

  const contextText = [
    `=== PROGETTI & EMAIL LIFECYCLE ===\n${casesBlock}`,
    `=== FOLLOW-UP IN ATTESA ===\n${followUpsBlock}`,
    `=== APPUNTAMENTI FUTURI (CALENDAR) ===\n${eventsBlock}`,
    `=== ATTIVITÀ APERTE (TASKS) ===\n${tasksBlock}`,
    `=== CRONOLOGIA EMAIL CON ${cp.email || cp.name} (PIÙ RECENTI) ===\n${threadBlocks.join('\n\n')}`,
  ]
    .join('\n\n')
    .slice(0, 26_000);

  const aiResult = await generateZenoRecapJson({
    counterpartyLabel: cp.email ? `${cp.name} <${cp.email}>` : cp.name,
    userEmail,
    contextText,
    validThreadIds,
  });

  const recentThreads: ZenoRecapRecentThread[] = fullThreads.map((t) => ({
    threadId: t.id,
    subject: t.lastMessage?.subject || '(Senza oggetto)',
    dateMs: t.lastMessage?.internalDate || 0,
    snippet: t.lastMessage?.snippet || t.snippet || '',
    fromSelf: normalizeEmailKey(t.lastMessage?.fromEmail || '') === selfLower,
    messageCount: Math.max(t.messages?.length || 0, 1),
  }));

  const relatedCases: ZenoRecapRelatedCase[] = matchedCases.map((c) => ({
    id: c.id,
    title: c.subject,
    recordKind: c.recordKind === 'project' ? 'project' : 'lifecycle',
    statusLabel: c.isClosed ? `Chiuso${c.outcome ? ` · ${c.outcome}` : ''}` : c.stageLabel,
    isClosed: c.isClosed,
    value: c.estimatedValue || undefined,
    ref: c.projectRef || undefined,
  }));

  const relatedFollowUps: ZenoRecapRelatedFollowUp[] = matchedFollowUps.map((f) => ({
    id: f.id,
    threadId: f.threadId,
    subject: f.subject,
    dueAtMs: f.remindAt,
    status: f.status,
  }));

  const result: ZenoRelationshipRecap = {
    cacheKey,
    counterpartyName: cp.name,
    counterpartyEmail: cp.email,
    companyOrRole: cp.companyOrRole,
    phone: cp.phone,
    photoUrl: cp.photoUrl,
    generatedAtMs: Date.now(),
    summary: aiResult.summary,
    recentTopicsAndOffers: aiResult.recentTopicsAndOffers,
    commitments: aiResult.commitments,
    openQuestions: aiResult.openQuestions,
    recentThreads,
    upcomingEvents: matchedEvents,
    relatedTasks: matchedTasks.slice(0, 6),
    relatedCases,
    relatedFollowUps,
  };

  sessionRecapCache.set(cacheKey, result);
  return result;
}
