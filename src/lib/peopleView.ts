import {
  parseEmailAddress,
  splitEmailHeaderList,
  type EmailAttachment,
  type ParsedMessage,
  type ThreadSummary,
} from './gmailApi';
import {
  caseMatchesThreadId,
  type ZenoEmailLifecycle,
} from './lifecycleService';
import { type FollowUpItem } from './followUpService';
import { type WorkspaceContact } from './workspaceApis';
import { type ZenoCollabDraft } from './liveEmailService';
import {
  extractWorkspaceDocLinksFromMessage,
  WORKSPACE_EMBED_META,
  type WorkspaceDocLink,
} from './workspaceLinks';
import {
  getCachedZenoRecap,
  type ZenoRelationshipRecap,
} from './zenoRecapService';

export type PeopleFilterTab = 'people' | 'groups' | 'projects';
export type PeopleSortMode = 'recent' | 'alpha';

export interface PeopleParticipant {
  email: string;
  name: string;
}

export interface PeopleTimelineMessage {
  id: string;
  threadId: string;
  message: ParsedMessage;
  isOutgoing: boolean;
  senderName: string;
  senderEmail: string;
  timestampMs: number;
  subject: string;
  normalizedSubject: string;
  /** True when normalized subject differs from the previous message in timeline ([A]). */
  subjectChanged: boolean;
  toList: string[];
  ccList: string[];
  bccList: string[];
  plainText: string;
  previewText: string;
  isLong: boolean;
  attachments: EmailAttachment[];
  workspaceLinks: WorkspaceDocLink[];
  isUnread: boolean;
}

export interface PeopleConversationGroup {
  /** Deterministic key: `person:<email>` for 1-to-1, `thread:<threadId>` for multi-participant/fallback. */
  groupKey: string;
  kind: 'person' | 'group';
  displayName: string;
  subtitle: string;
  primaryEmail: string;
  participants: PeopleParticipant[];
  /** Distinct Gmail thread IDs aggregated inside this group. */
  threadIds: string[];
  /** Raw ThreadSummary items belonging to this group (in-memory references). */
  sourceThreads: ThreadSummary[];
  /** Chronologically sorted timeline messages (oldest → newest). */
  messages: PeopleTimelineMessage[];
  lastMessage: PeopleTimelineMessage;
  lastTimestampMs: number;
  unreadCount: number;
  /** Linked active/open lifecycle or project records already present in metadata. */
  linkedLifecycles: ZenoEmailLifecycle[];
  primaryLifecycle: ZenoEmailLifecycle | null;
  /** Matching collaborative drafts already present in memory. */
  matchingCollabDrafts: ZenoCollabDraft[];
  /** True when a thread started as 1-to-1 and later added extra To/CC participants (promoted to group). */
  promotedFromPersonToGroup: boolean;
  /** Original 1-to-1 counterparty email before additional participants were added. */
  initialCounterpartyEmail: string;
  /** Distinct external emails added in A/CC after the first message. */
  addedParticipantEmails: string[];
  /** Number of extra participants added relative to the first message. */
  groupTransitionCount: number;
  /** Search index string (lowercased). */
  searchText: string;
}

export interface PeopleSharedFile {
  key: string;
  source: 'attachment' | 'workspace';
  name: string;
  subtitle: string;
  timestampMs: number;
  messageId: string;
  threadId: string;
  attachment?: EmailAttachment;
  workspaceLink?: WorkspaceDocLink;
}

export interface PeopleDerivedInsightItem {
  id: string;
  category: 'agreement' | 'deadline' | 'appointment';
  text: string;
  dateHint?: string;
  threadId: string;
  timestampMs: number;
  sourceLabel: string;
}

export interface PeopleContextInsights {
  agreements: PeopleDerivedInsightItem[];
  deadlines: PeopleDerivedInsightItem[];
  appointments: PeopleDerivedInsightItem[];
  cachedRecap: ZenoRelationshipRecap | null;
}

/** Trim + lowercase normalization for deterministic email grouping keys. */
export function normalizePeopleEmail(raw?: string | null): string {
  if (!raw) return '';
  const parsed = parseEmailAddress(raw);
  return (parsed.email || raw).trim().toLowerCase();
}

/** Strips Re:/Fwd:/Fw:/R:/I: prefixes so subject changes are only flagged when the topic truly changes. */
export function normalizePeopleSubject(raw?: string | null): string {
  if (!raw) return '';
  let s = raw.trim().replace(/\s+/g, ' ');
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s.replace(/^(re|fwd|fw|r|i|aw|tr)\s*(\[\d+\])?\s*:\s*/i, '').trim();
  }
  return s.toLowerCase();
}

function htmlToPlainText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Strip quoted reply history lines for cleaner timeline cards while keeping original body intact. */
function stripQuotedTail(text: string): string {
  if (!text) return '';
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (
      i > 0 &&
      (/^il\s+.+\s+ha scritto:?$/i.test(trimmed) ||
        /^on\s+.+\s+wrote:?$/i.test(trimmed) ||
        /^-{3,}\s*(messaggio originale|original message|messaggio inoltrato|forwarded message)/i.test(
          trimmed
        ) ||
        /^da:\s+.+\s*$/i.test(trimmed))
    ) {
      break;
    }
    if (i > 0 && trimmed.startsWith('>') && out.length >= 1) {
      continue;
    }
    out.push(line);
  }
  const cleaned = out.join('\n').trim();
  return cleaned || text.trim();
}

function getMessagePlainText(msg: ParsedMessage): string {
  const raw = msg.textBody?.trim()
    ? msg.textBody.trim()
    : msg.htmlBody
      ? htmlToPlainText(msg.htmlBody)
      : msg.snippet || '';
  return stripQuotedTail(raw);
}

function buildContactLookup(contacts: WorkspaceContact[]): Map<string, WorkspaceContact> {
  const map = new Map<string, WorkspaceContact>();
  for (const c of contacts) {
    const key = normalizePeopleEmail(c.email);
    if (key && !map.has(key)) {
      map.set(key, c);
    }
  }
  return map;
}

function extractParticipantsFromHeader(rawHeader?: string | null): PeopleParticipant[] {
  const out: PeopleParticipant[] = [];
  const tokens = splitEmailHeaderList(rawHeader);
  for (const token of tokens) {
    const parsed = parseEmailAddress(token);
    const email = (parsed.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    out.push({
      email,
      name: (parsed.name || '').trim(),
    });
  }
  return out;
}

function extractHeaderDisplayList(rawHeader?: string | null): string[] {
  if (!rawHeader) return [];
  return splitEmailHeaderList(rawHeader)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function getThreadMessages(thread: ThreadSummary): ParsedMessage[] {
  if (Array.isArray(thread.messages) && thread.messages.length > 0) {
    return thread.messages;
  }
  return thread.lastMessage ? [thread.lastMessage] : [];
}

function isOutgoingMessage(msg: ParsedMessage, normalizedSelf: string): boolean {
  if (!normalizedSelf) return Boolean(msg.labelIds?.includes('SENT'));
  const fromNorm = normalizePeopleEmail(msg.fromEmail || msg.from);
  if (fromNorm && fromNorm === normalizedSelf) return true;
  return Boolean(msg.labelIds?.includes('SENT'));
}

function resolveDisplayName(
  email: string,
  candidateName: string,
  contactMap: Map<string, WorkspaceContact>
): string {
  const contact = contactMap.get(email);
  if (contact?.name?.trim()) return contact.name.trim();
  const cleanCandidate = candidateName.replace(/^["']+|["']+$/g, '').trim();
  if (cleanCandidate && cleanCandidate.toLowerCase() !== email) {
    return cleanCandidate;
  }
  const local = email.split('@')[0] || email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function matchLifecyclesForThread(
  threadId: string,
  lifecycles: ZenoEmailLifecycle[]
): ZenoEmailLifecycle[] {
  if (!threadId || lifecycles.length === 0) return [];
  return lifecycles.filter((c) => caseMatchesThreadId(c, threadId));
}

function pickPrimaryLifecycle(items: ZenoEmailLifecycle[]): ZenoEmailLifecycle | null {
  if (items.length === 0) return null;
  const open = items.filter((c) => !c.isClosed);
  const pool = open.length > 0 ? open : items;
  return [...pool].sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))[0] || null;
}

function matchCollabDraftsForGroup(
  threadIds: Set<string>,
  primaryEmail: string,
  subjectSet: Set<string>,
  collabDrafts: ZenoCollabDraft[]
): ZenoCollabDraft[] {
  if (collabDrafts.length === 0) return [];
  return collabDrafts.filter((d) => {
    if (d.status !== 'draft') return false;
    if (d.sentThreadId && threadIds.has(d.sentThreadId)) return true;
    const draftTo = normalizePeopleEmail(d.to);
    if (primaryEmail && draftTo === primaryEmail) return true;
    const normSubj = normalizePeopleSubject(d.subject);
    if (normSubj && subjectSet.has(normSubj)) return true;
    return false;
  });
}

const LEADING_GREETING_LINE_RE =
  /^(?:buongiorno|buonasera|buon\s+pomeriggio|salve|ciao|gentil[ei](?:\s+(?:sig\.?(?:ra|ri)?|dott\.?(?:ssa)?|avv\.?|ing\.?|arch\.?|cliente|clienti|collega|colleghi|fornitore|ufficio|team|staff))?|egregi[oa]|spett\.?(?:le)?|car[oa]|hi|hello|dear|good\s+(?:morning|afternoon|evening))[\s,.:;!a-zA-ZÀ-ÿ'’.-]{0,42}[,:;!]?\s*$/i;

/**
 * Strips empty leading lines and greeting-only opening lines for collapsed previews
 * so users immediately see at least 2 lines of actual message content.
 * Falls back safely to the original text if stripping would leave nothing.
 */
export function buildMeaningfulPeoplePreview(text: string, fallback = ''): string {
  const source = (text || fallback || '').replace(/\r\n/g, '\n').trim();
  if (!source) return '(Nessun testo)';
  const lines = source
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return '(Nessun testo)';

  let startIdx = 0;
  // Strip up to 2 leading greeting-only lines only when meaningful lines remain after them
  while (
    startIdx < lines.length - 1 &&
    startIdx < 2 &&
    lines[startIdx].length <= 56 &&
    LEADING_GREETING_LINE_RE.test(lines[startIdx])
  ) {
    startIdx += 1;
  }

  const remaining = lines.slice(startIdx).join('\n').trim();
  return remaining || lines.join('\n').trim();
}

export type PeoplePecKind = 'pec' | 'accettazione' | 'consegna' | null;

/** Lightweight display-only PEC detector for timeline header badges. */
export function detectPeoplePecKind(msg: Pick<PeopleTimelineMessage, 'subject' | 'senderEmail' | 'senderName'>): PeoplePecKind {
  const subject = msg.subject || '';
  if (/\bACCETTAZIONE\s*:|ricevuta\s+di\s+accettazione/i.test(subject)) return 'accettazione';
  if (/\bCONSEGNA\s*:|ricevuta\s+di\s+avvenuta\s+consegna/i.test(subject)) return 'consegna';
  if (/\bPOSTA\s+CERTIFICATA\b/i.test(subject)) return 'pec';
  const email = (msg.senderEmail || '').toLowerCase();
  const domain = email.includes('@') ? email.slice(email.lastIndexOf('@') + 1) : '';
  if (
    domain.startsWith('pec.') ||
    domain.includes('.pec.') ||
    domain === 'pec.it' ||
    domain === 'legalmail.it' ||
    domain === 'arubapec.it' ||
    domain === 'postecert.it' ||
    /\bposta\s+certificata\b/i.test(msg.senderName || '')
  ) {
    return 'pec';
  }
  return null;
}

function buildCompactPreview(text: string, maxLen = 115): string {
  const meaningful = buildMeaningfulPeoplePreview(text);
  const oneLine = meaningful.replace(/\s+/g, ' ').trim();
  if (!oneLine) return '(Nessun testo)';
  return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen - 1).trimEnd()}…` : oneLine;
}

function isLongEmailBody(plainText: string, message: ParsedMessage): boolean {
  if (plainText.length > 180) return true;
  if (plainText.split('\n').filter((l) => l.trim().length > 0).length > 3) return true;
  if ((message.htmlBody || '').length > 900) return true;
  return false;
}

/**
 * Builds a pure, deterministic in-memory projection of conversations grouped by:
 * - normalized counterparty email (`trim + lowercase`) for 1-to-1 conversations
 * - `thread:<threadId>` fallback for multi-participant threads or threads with no single external counterparty
 */
export function buildPeopleConversationGroups(params: {
  threads: ThreadSummary[];
  userEmail: string;
  contacts: WorkspaceContact[];
  lifecycles: ZenoEmailLifecycle[];
  collabDrafts: ZenoCollabDraft[];
}): PeopleConversationGroup[] {
  const { threads, userEmail, contacts, lifecycles, collabDrafts } = params;
  const selfEmail = normalizePeopleEmail(userEmail);
  const contactMap = buildContactLookup(contacts);

  interface Bucket {
    groupKey: string;
    kind: 'person' | 'group';
    primaryEmail: string;
    nameHint: string;
    participantsByEmail: Map<string, PeopleParticipant>;
    threadIds: Set<string>;
    sourceThreads: ThreadSummary[];
    rawMessagesById: Map<string, { msg: ParsedMessage; threadId: string }>;
    lifecyclesById: Map<string, ZenoEmailLifecycle>;
  }

  const buckets = new Map<string, Bucket>();

  for (const thread of threads) {
    if (!thread?.id) continue;
    const msgs = getThreadMessages(thread);
    if (msgs.length === 0) continue;

    // Collect distinct non-self participants across the entire thread
    const externalParticipants = new Map<string, PeopleParticipant>();
    let hasGroupListHeader = false;

    for (const msg of msgs) {
      if (msg.listId || msg.listPost || msg.xGoogleGroupId) {
        hasGroupListHeader = true;
      }
      const fromEmail = normalizePeopleEmail(msg.fromEmail || msg.from);
      if (fromEmail && fromEmail !== selfEmail && fromEmail.includes('@')) {
        const prev = externalParticipants.get(fromEmail);
        if (!prev || (!prev.name && msg.fromName)) {
          externalParticipants.set(fromEmail, {
            email: fromEmail,
            name: (msg.fromName || prev?.name || '').trim(),
          });
        }
      }
      const headerEntries = [
        ...extractParticipantsFromHeader(msg.to),
        ...extractParticipantsFromHeader(msg.cc),
      ];
      for (const p of headerEntries) {
        if (p.email === selfEmail) continue;
        const prev = externalParticipants.get(p.email);
        if (!prev || (!prev.name && p.name)) {
          externalParticipants.set(p.email, {
            email: p.email,
            name: p.name || prev?.name || '',
          });
        }
      }
    }

    // Deterministic grouping rule:
    // - 1-to-1 (exactly 1 external participant & not a mailing list/group) -> normalized email
    // - multi-participant / mailing list / fallback -> threadId
    const extList = Array.from(externalParticipants.values());
    const isOneToOne = extList.length === 1 && !hasGroupListHeader;
    const groupKey = isOneToOne
      ? `person:${extList[0].email}`
      : `thread:${thread.id}`;
    const kind: 'person' | 'group' = isOneToOne ? 'person' : 'group';

    let bucket = buckets.get(groupKey);
    if (!bucket) {
      bucket = {
        groupKey,
        kind,
        primaryEmail: isOneToOne ? extList[0].email : extList[0]?.email || '',
        nameHint: isOneToOne ? extList[0].name : '',
        participantsByEmail: new Map(),
        threadIds: new Set(),
        sourceThreads: [],
        rawMessagesById: new Map(),
        lifecyclesById: new Map(),
      };
      buckets.set(groupKey, bucket);
    }

    bucket.threadIds.add(thread.id);
    if (!bucket.sourceThreads.some((s) => s.id === thread.id)) {
      bucket.sourceThreads.push(thread);
    }

    for (const p of extList) {
      const prev = bucket.participantsByEmail.get(p.email);
      if (!prev || (!prev.name && p.name)) {
        bucket.participantsByEmail.set(p.email, p);
      }
    }
    if (isOneToOne && !bucket.nameHint && extList[0].name) {
      bucket.nameHint = extList[0].name;
    }

    for (const msg of msgs) {
      if (!msg?.id) continue;
      if (!bucket.rawMessagesById.has(msg.id)) {
        bucket.rawMessagesById.set(msg.id, { msg, threadId: msg.threadId || thread.id });
      }
    }

    const threadLifecycles = matchLifecyclesForThread(thread.id, lifecycles);
    for (const lc of threadLifecycles) {
      bucket.lifecyclesById.set(lc.id, lc);
    }
  }

  const groups: PeopleConversationGroup[] = [];

  for (const bucket of buckets.values()) {
    const sortedRaw = Array.from(bucket.rawMessagesById.values()).sort(
      (a, b) => (a.msg.internalDate || 0) - (b.msg.internalDate || 0)
    );
    if (sortedRaw.length === 0) continue;

    let prevNormSubject = '';
    const subjectSet = new Set<string>();

    const timelineMessages: PeopleTimelineMessage[] = sortedRaw.map(({ msg, threadId }, idx) => {
      const outgoing = isOutgoingMessage(msg, selfEmail);
      const senderEmail = normalizePeopleEmail(msg.fromEmail || msg.from);
      const senderName = resolveDisplayName(senderEmail, msg.fromName || '', contactMap);
      const rawSubject = (msg.subject || '(Senza oggetto)').trim();
      const normSubj = normalizePeopleSubject(rawSubject);
      if (normSubj) subjectSet.add(normSubj);
      // Flag [A]: show subject indicator on the first message or whenever the topic changes
      const subjectChanged = idx === 0 || (normSubj !== prevNormSubject && Boolean(normSubj));
      prevNormSubject = normSubj;

      const plainText = getMessagePlainText(msg);
      const workspaceLinks = extractWorkspaceDocLinksFromMessage(msg.htmlBody, msg.textBody);
      const toList = extractHeaderDisplayList(msg.to);
      const ccList = extractHeaderDisplayList(msg.cc);
      const bccList = extractHeaderDisplayList(msg.bcc);

      return {
        id: msg.id,
        threadId,
        message: msg,
        isOutgoing: outgoing,
        senderName,
        senderEmail,
        timestampMs: msg.internalDate || 0,
        subject: rawSubject,
        normalizedSubject: normSubj,
        subjectChanged,
        toList,
        ccList,
        bccList,
        plainText,
        previewText: buildCompactPreview(plainText || msg.snippet || '', 155),
        isLong: isLongEmailBody(plainText, msg),
        attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
        workspaceLinks,
        isUnread: Boolean(msg.isUnread),
      };
    });

    const lastMessage = timelineMessages[timelineMessages.length - 1];
    const participants = Array.from(bucket.participantsByEmail.values()).map((p) => ({
      email: p.email,
      name: resolveDisplayName(p.email, p.name, contactMap),
    }));

    const unreadCount = bucket.sourceThreads.filter((t) => t.isUnread).length;
    const linkedLifecycles = Array.from(bucket.lifecyclesById.values()).sort(
      (a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)
    );
    const primaryLifecycle = pickPrimaryLifecycle(linkedLifecycles);

    let displayName = '';
    let subtitle = '';
    if (bucket.kind === 'person') {
      displayName = resolveDisplayName(bucket.primaryEmail, bucket.nameHint, contactMap);
      subtitle = bucket.primaryEmail;
    } else {
      displayName =
        (lastMessage.subject || '(Gruppo)').replace(/^(re|fwd|fw|r|i)\s*:\s*/gi, '').trim() ||
        'Conversazione di gruppo';
      subtitle =
        participants.length > 0
          ? participants
              .slice(0, 3)
              .map((p) => p.name.split(' ')[0] || p.email)
              .join(', ') + (participants.length > 3 ? ` +${participants.length - 3}` : '')
          : 'Thread multi-partecipante';
    }

    const matchingCollabDrafts = matchCollabDraftsForGroup(
      bucket.threadIds,
      bucket.kind === 'person' ? bucket.primaryEmail : '',
      subjectSet,
      collabDrafts
    );

    const searchParts = [
      displayName,
      subtitle,
      bucket.primaryEmail,
      ...participants.map((p) => `${p.name} ${p.email}`),
      ...linkedLifecycles.map((c) => `${c.subject} ${c.projectRef} ${c.stageLabel} ${c.templateName}`),
      lastMessage.subject,
      lastMessage.previewText,
    ];

    // Detect 1-to-1 conversations that later added extra To/CC recipients (promoted to group)
    const firstMsgExt = new Set<string>();
    const laterAddedExt = new Set<string>();
    const collectMsgExt = (msg: ParsedMessage): string[] => {
      const found: string[] = [];
      const fromE = normalizePeopleEmail(msg.fromEmail || msg.from);
      if (fromE && fromE !== selfEmail && fromE.includes('@')) found.push(fromE);
      for (const p of extractParticipantsFromHeader(msg.to)) {
        if (p.email !== selfEmail) found.push(p.email);
      }
      for (const p of extractParticipantsFromHeader(msg.cc)) {
        if (p.email !== selfEmail) found.push(p.email);
      }
      return found;
    };
    sortedRaw.forEach(({ msg }, idx) => {
      for (const em of collectMsgExt(msg)) {
        if (idx === 0) {
          firstMsgExt.add(em);
        } else if (!firstMsgExt.has(em)) {
          laterAddedExt.add(em);
        }
      }
    });
    const promotedFromPersonToGroup =
      bucket.kind === 'group' && firstMsgExt.size === 1 && laterAddedExt.size > 0;
    const initialCounterpartyEmail = promotedFromPersonToGroup
      ? Array.from(firstMsgExt)[0] || ''
      : '';
    const addedParticipantEmails = promotedFromPersonToGroup
      ? Array.from(laterAddedExt)
      : [];

    groups.push({
      groupKey: bucket.groupKey,
      kind: bucket.kind,
      displayName,
      subtitle,
      primaryEmail: bucket.primaryEmail,
      participants,
      threadIds: Array.from(bucket.threadIds),
      sourceThreads: bucket.sourceThreads,
      messages: timelineMessages,
      lastMessage,
      lastTimestampMs: lastMessage.timestampMs,
      unreadCount,
      linkedLifecycles,
      primaryLifecycle,
      matchingCollabDrafts,
      promotedFromPersonToGroup,
      initialCounterpartyEmail,
      addedParticipantEmails,
      groupTransitionCount: addedParticipantEmails.length,
      searchText: searchParts.join(' ').toLowerCase(),
    });
  }

  return groups;
}

export function filterAndSortPeopleGroups(
  groups: PeopleConversationGroup[],
  filter: PeopleFilterTab,
  sortMode: PeopleSortMode,
  query: string
): PeopleConversationGroup[] {
  const q = query.trim().toLowerCase();

  const filtered = groups.filter((g) => {
    if (filter === 'people' && g.kind !== 'person') return false;
    if (filter === 'groups' && g.kind !== 'group') return false;
    if (filter === 'projects' && g.linkedLifecycles.length === 0) return false;
    if (q && !g.searchText.includes(q)) return false;
    return true;
  });

  if (sortMode === 'alpha') {
    return [...filtered].sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'it', { sensitivity: 'base' })
    );
  }

  return [...filtered].sort((a, b) => (b.lastTimestampMs || 0) - (a.lastTimestampMs || 0));
}

export function extractPeopleSharedFiles(
  group: PeopleConversationGroup | null
): PeopleSharedFile[] {
  if (!group) return [];
  const seen = new Set<string>();
  const items: PeopleSharedFile[] = [];

  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    const m = group.messages[i];
    for (const att of m.attachments) {
      if (att.isInline) continue;
      const key = `att:${m.id}:${att.attachmentId || att.filename}:${att.size || 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        key,
        source: 'attachment',
        name: att.filename || 'Allegato',
        subtitle: att.size ? formatBytesCompact(att.size) : att.mimeType || 'File',
        timestampMs: m.timestampMs,
        messageId: m.id,
        threadId: m.threadId,
        attachment: att,
      });
    }
    for (const link of m.workspaceLinks) {
      const key = `ws:${link.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        key,
        source: 'workspace',
        name: link.label || WORKSPACE_EMBED_META[link.kind].name,
        subtitle: WORKSPACE_EMBED_META[link.kind].name,
        timestampMs: m.timestampMs,
        messageId: m.id,
        threadId: m.threadId,
        workspaceLink: link,
      });
    }
  }

  return items.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0)).slice(0, 18);
}

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return 'File';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const AGREEMENT_RE =
  /\b(confermo|confermato|confermiamo|accordo|d'accordo|approvato|approviamo|ok per|va bene per|perfetto per|provvedo|provvediamo|mi impegno|ci impegniamo|ti invio|le invio|invier[oò]|inviamo entro|mando entro|garantiamo|procediamo con|procedo con|fatto|ricevuto e confermato|confirmed|agreed|approved|will send|we commit)\b/i;

const DEADLINE_RE =
  /\b(entro il|entro domani|entro luned[iì]|entro marted[iì]|entro mercoled[iì]|entro gioved[iì]|entro venerd[iì]|entro fine settimana|entro fine mese|scadenza|scade il|deadline|termine ultimo|due by|prima del|non oltre il)\b/i;

const APPOINTMENT_RE =
  /\b(riunione|appuntamento|incontro|videocall|videochiamata|chiamata|call|meet\.google\.com|google meet|zoom|teams|sentiamoci|ci sentiamo|ci vediamo|fissiamo|calendar|meeting)\b/i;

const DATE_HINT_RE =
  /\b(\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*|\d{1,2}:\d{2})\b/i;

function splitCandidateSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 16 && s.length <= 240);
}

/**
 * Pure in-memory context synthesis:
 * - Reads linked lifecycles & follow-ups already present in app state
 * - Reads session-cached Zeno recap if already generated (zero network/LLM calls)
 * - Extracts agreements, promises, deadlines and appointments deterministically from loaded messages
 */
export function derivePeopleContextInsights(params: {
  group: PeopleConversationGroup | null;
  userEmail: string;
  contacts: WorkspaceContact[];
  followUps: FollowUpItem[];
}): PeopleContextInsights {
  const { group, userEmail, contacts, followUps } = params;
  if (!group) {
    return { agreements: [], deadlines: [], appointments: [], cachedRecap: null };
  }

  const agreements: PeopleDerivedInsightItem[] = [];
  const deadlines: PeopleDerivedInsightItem[] = [];
  const appointments: PeopleDerivedInsightItem[] = [];
  const seenText = new Set<string>();

  const pushUnique = (
    target: PeopleDerivedInsightItem[],
    item: PeopleDerivedInsightItem,
    limit: number
  ) => {
    const key = `${item.category}:${item.text.toLowerCase().slice(0, 65)}`;
    if (seenText.has(key) || target.length >= limit) return;
    seenText.add(key);
    target.push(item);
  };

  // 1. Existing cached recap (strictly read-only, zero API call)
  let cachedRecap: ZenoRelationshipRecap | null = null;
  for (const th of group.sourceThreads) {
    const found = getCachedZenoRecap(th, userEmail, contacts);
    if (found) {
      cachedRecap = found;
      break;
    }
  }

  if (cachedRecap) {
    for (let i = 0; i < (cachedRecap.commitments || []).length; i += 1) {
      const c = cachedRecap.commitments[i];
      pushUnique(
        agreements,
        {
          id: `recap-comm-${i}`,
          category: 'agreement',
          text: c.text,
          threadId: c.threadId || group.lastMessage.threadId,
          timestampMs: cachedRecap.generatedAtMs || group.lastTimestampMs,
          sourceLabel:
            c.owner === 'noi'
              ? 'Impegno nostro'
              : c.owner === 'cliente'
                ? 'Impegno controparte'
                : 'Accordo',
        },
        6
      );
    }
    for (let i = 0; i < (cachedRecap.upcomingEvents || []).length; i += 1) {
      const ev = cachedRecap.upcomingEvents[i];
      pushUnique(
        appointments,
        {
          id: `recap-ev-${ev.id || i}`,
          category: 'appointment',
          text: ev.summary,
          dateHint: ev.startStr,
          threadId: group.lastMessage.threadId,
          timestampMs: group.lastTimestampMs,
          sourceLabel: ev.meetLink ? 'Google Meet' : 'Calendario',
        },
        6
      );
    }
  }

  // 2. Linked lifecycles / projects metadata already in memory
  for (const lc of group.linkedLifecycles) {
    if (lc.dueAtMs && lc.dueAtMs > 0) {
      pushUnique(
        deadlines,
        {
          id: `lc-due-${lc.id}`,
          category: 'deadline',
          text: lc.subject || lc.projectRef || lc.templateName,
          dateHint: new Date(lc.dueAtMs).toLocaleDateString('it-IT', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          }),
          threadId: lc.gmailThreadId || group.lastMessage.threadId,
          timestampMs: lc.dueAtMs,
          sourceLabel: lc.stageLabel || 'Lifecycle',
        },
        6
      );
    }
    if (lc.suggestedAction?.trim()) {
      pushUnique(
        agreements,
        {
          id: `lc-action-${lc.id}`,
          category: 'agreement',
          text: lc.suggestedAction.trim(),
          threadId: lc.gmailThreadId || group.lastMessage.threadId,
          timestampMs: lc.updatedAtMs || group.lastTimestampMs,
          sourceLabel: lc.recordKind === 'project' ? 'Progetto' : 'Lifecycle',
        },
        6
      );
    }
  }

  // 3. Follow-ups already in memory
  const threadIdSet = new Set(group.threadIds);
  for (const fu of followUps) {
    if (!threadIdSet.has(fu.threadId)) continue;
    if (fu.status === 'dismissed' || fu.status === 'replied') continue;
    pushUnique(
      deadlines,
      {
        id: `fu-${fu.id}`,
        category: 'deadline',
        text: `Follow-up: ${fu.subject || fu.to}`,
        dateHint: new Date(fu.remindAt).toLocaleDateString('it-IT', {
          day: '2-digit',
          month: 'short',
        }),
        threadId: fu.threadId,
        timestampMs: fu.remindAt,
        sourceLabel: fu.status === 'due' ? 'Scaduto' : 'In attesa',
      },
      6
    );
  }

  // 4. Deterministic sentence extraction from latest → oldest messages
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    const m = group.messages[i];
    const sentences = splitCandidateSentences(m.plainText);
    const sourceLabel = m.isOutgoing ? 'Tu' : m.senderName.split(' ')[0] || 'Email';

    for (let sIdx = 0; sIdx < sentences.length; sIdx += 1) {
      const sentence = sentences[sIdx];
      const dateMatch = sentence.match(DATE_HINT_RE);
      const dateHint = dateMatch ? dateMatch[1] : undefined;

      if (APPOINTMENT_RE.test(sentence)) {
        pushUnique(
          appointments,
          {
            id: `app-${m.id}-${sIdx}`,
            category: 'appointment',
            text: sentence,
            dateHint,
            threadId: m.threadId,
            timestampMs: m.timestampMs,
            sourceLabel,
          },
          6
        );
      } else if (DEADLINE_RE.test(sentence)) {
        pushUnique(
          deadlines,
          {
            id: `due-${m.id}-${sIdx}`,
            category: 'deadline',
            text: sentence,
            dateHint,
            threadId: m.threadId,
            timestampMs: m.timestampMs,
            sourceLabel,
          },
          6
        );
      } else if (AGREEMENT_RE.test(sentence)) {
        pushUnique(
          agreements,
          {
            id: `agr-${m.id}-${sIdx}`,
            category: 'agreement',
            text: sentence,
            dateHint,
            threadId: m.threadId,
            timestampMs: m.timestampMs,
            sourceLabel,
          },
          6
        );
      }
    }
  }

  return { agreements, deadlines, appointments, cachedRecap };
}

export function formatPeopleTimestamp(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000);
  if (diffDays === 1) return 'Ieri';
  if (diffDays < 7 && diffDays > 0) {
    return d.toLocaleDateString('it-IT', { weekday: 'short' });
  }
  return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
}

export function formatPeopleDayDivider(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return 'Oggi';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return 'Ieri';
  }
  return d.toLocaleDateString('it-IT', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}
