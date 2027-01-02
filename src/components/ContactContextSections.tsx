import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderKanban,
  HardDriveUpload,
  ListTodo,
  Loader2,
  Mail,
  MapPin,
  Paperclip,
  RefreshCw,
  Sparkles,
  StickyNote,
  Video,
  X,
} from 'lucide-react';
import {
  AttachmentPreviewModal,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { InlineAttachmentViewer } from './InlineAttachmentViewer';
import {
  downloadAttachment,
  EmailAttachment,
  getThread,
  ThreadSummary,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { sanitizeEmailHtmlWithImages } from '../lib/emailImages';
import { getCachedThread } from '../lib/mailCache';
import type { FollowUpItem } from '../lib/followUpService';
import {
  subscribeEmailLifecycles,
  subscribeProjectItems,
  ZenoEmailLifecycle,
  ZenoProjectItem,
} from '../lib/lifecycleService';
import {
  subscribeSharedNotes,
  ZenoSharedNoteDoc,
} from '../lib/notesShareService';
import { extractWorkspaceDocLinksFromMessage } from '../lib/workspaceLinks';
import {
  DriveFile,
  getContactEmails,
  listCalendars,
  listEvents,
  listTaskLists,
  listTasks,
  loadZenoNotesFromDrive,
  resolveEventAccentColor,
  uploadFileToDrive,
  WorkspaceContact,
  WorkspaceEvent,
  WorkspaceTask,
  ZenoNote,
} from '../lib/workspaceApis';

export interface ContactThreadModalTarget {
  threadId: string;
  highlightFilename?: string;
  highlightAttachmentId?: string;
  fallbackSubject?: string;
}

interface ContactContextSectionsProps {
  contact: WorkspaceContact;
  allContacts: WorkspaceContact[];
  recentThreads: ThreadSummary[];
  token: string;
  userEmail: string;
  onOpenThreadInMail?: (threadId: string) => void;
  onOpenThreadModal?: (target: ContactThreadModalTarget) => void;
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
const EMPTY_CACHE_TTL_MS = 30 * 1000;
const MAX_ON_DEMAND_HYDRATE = 4;
const FOLLOWUP_STORAGE_KEY = 'zeno_followups_v1';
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

interface CachedPayload<T> {
  ts: number;
  items: T;
  hadError?: boolean;
}

// Session-scoped in-memory caches and in-flight deduplication (zero network loops)
const driveNotesCache = new Map<string, CachedPayload<ZenoNote[]>>();
const tasksCache = new Map<string, CachedPayload<Array<{ task: WorkspaceTask; listTitle: string }>>>();
const eventsCache = new Map<string, CachedPayload<WorkspaceEvent[]>>();
const inFlightNotes = new Map<string, Promise<ZenoNote[]>>();
const inFlightTasks = new Map<string, Promise<Array<{ task: WorkspaceTask; listTitle: string }>>>();
const inFlightEvents = new Map<string, Promise<WorkspaceEvent[]>>();
const FAILED_THREAD_RETRY_MS = 60 * 1000;
interface ThreadFetchOutcome {
  thread: ThreadSummary | null;
  error: string;
}
const fetchedThreadCache = new Map<string, ThreadSummary>();
const inFlightThreadFetches = new Map<string, Promise<ThreadFetchOutcome>>();
const failedThreadAttempts = new Map<string, number>();

interface DocsDiagnostics {
  contactKey: string;
  recentCount: number;
  lifecycleThreadCount: number;
  cacheEntriesScanned: number;
  cacheMatches: number;
  hydratedCount: number;
  hasAttachmentsFlagCount: number;
  rawAttachmentsFound: number;
  filteredOutAttachments: number;
  linksFound: number;
  fetchAttempted: number;
  fetchSucceeded: number;
  fetchFailed: number;
  lastError: string;
}

const EMPTY_DOCS_DIAG: DocsDiagnostics = {
  contactKey: '',
  recentCount: 0,
  lifecycleThreadCount: 0,
  cacheEntriesScanned: 0,
  cacheMatches: 0,
  hydratedCount: 0,
  hasAttachmentsFlagCount: 0,
  rawAttachmentsFound: 0,
  filteredOutAttachments: 0,
  linksFound: 0,
  fetchAttempted: 0,
  fetchSucceeded: 0,
  fetchFailed: 0,
  lastError: '',
};

function isCacheFresh<T>(entry?: CachedPayload<T>): boolean {
  if (!entry) return false;
  if (entry.hadError) return false;
  const age = Date.now() - entry.ts;
  const isEmpty = Array.isArray(entry.items) && entry.items.length === 0;
  return age < (isEmpty ? EMPTY_CACHE_TTL_MS : CACHE_TTL_MS);
}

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

function normalizeThreadId(raw?: string | null): string {
  return (raw || '').trim().toLowerCase();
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

/**
 * Strictly validates that a ThreadSummary belongs to the active contact via exact email aliases
 * or via an explicit thread ID belonging to one of the contact's matched lifecycles/projects.
 * Never admits stale threads belonging to a previously selected contact (even on the same domain).
 */
function threadBelongsToContact(
  th: ThreadSummary | null | undefined,
  emailAliases: Set<string>,
  verifiedLifecycleThreadIds?: Set<string>
): boolean {
  if (!th || !th.id) return false;
  const normId = normalizeThreadId(th.id);
  if (verifiedLifecycleThreadIds && verifiedLifecycleThreadIds.has(normId)) return true;
  if (
    verifiedLifecycleThreadIds &&
    th.lastMessage?.threadId &&
    verifiedLifecycleThreadIds.has(normalizeThreadId(th.lastMessage.threadId))
  ) {
    return true;
  }
  if (emailAliases.size === 0) return false;

  const hasAliasInList = (emails: string[]): boolean => emails.some((e) => emailAliases.has(e));
  const checkMsg = (
    m?: {
      from?: string;
      fromEmail?: string;
      to?: string;
      cc?: string;
      bcc?: string;
      deliveredTo?: string;
    } | null
  ): boolean => {
    if (!m) return false;
    const from = extractBareEmail(m.fromEmail || m.from);
    if (from && emailAliases.has(from)) return true;
    const recips = [
      ...extractEmailList(m.to),
      ...extractEmailList(m.cc),
      ...extractEmailList(m.bcc),
      ...extractEmailList(m.deliveredTo),
    ];
    return hasAliasInList(recips);
  };

  if (checkMsg(th.lastMessage)) return true;
  if (Array.isArray(th.messages) && th.messages.some(checkMsg)) return true;
  if (
    Array.isArray(th.messageToList) &&
    th.messageToList.some((entry) => {
      const from = extractBareEmail(entry?.fromEmail);
      if (from && emailAliases.has(from)) return true;
      return hasAliasInList(extractEmailList(entry?.to));
    })
  ) {
    return true;
  }
  return false;
}

function isSafeHttpUrl(url?: string | null): boolean {
  const clean = (url || '').trim();
  return /^https?:\/\//i.test(clean);
}

function inferExtensionFromMime(mime?: string): string {
  const clean = (mime || '').split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'application/x-rar-compressed': 'rar',
    'application/x-7z-compressed': '7z',
    'text/csv': 'csv',
    'text/plain': 'txt',
    'text/calendar': 'ics',
    'application/ics': 'ics',
    'message/rfc822': 'eml',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
  };
  return map[clean] || '';
}

function normalizeDisplayFilename(name?: string, mime?: string, fallbackIdx = 1): string {
  const trimmed = (name || '').trim();
  if (trimmed) return trimmed;
  const ext = inferExtensionFromMime(mime);
  return ext ? `allegato-${fallbackIdx}.${ext}` : `allegato-${fallbackIdx}`;
}

function isAttachmentInlineReferenced(att: EmailAttachment, htmlBody?: string): boolean {
  const html = (htmlBody || '').toLowerCase();
  if (!html) return false;
  const cid = (att.contentId || '').replace(/^<|>$/g, '').trim().toLowerCase();
  if (cid && html.includes(`cid:${cid}`)) return true;
  const loc = (att.contentLocation || '').trim().toLowerCase();
  if (loc && loc.length >= 6 && html.includes(loc)) return true;
  return false;
}

function isRealAttachment(att: EmailAttachment, htmlBody?: string): boolean {
  if (!att) return false;
  const mime = (att.mimeType || '').toLowerCase();
  const name = (att.filename || '').trim();
  const isImage = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name);
  if (isAttachmentInlineReferenced(att, htmlBody)) return false;
  // Never filter out non-image documents (PDF, DOC, XLS, ZIP, CAD, CSV, TXT, EML, ICS, etc.)
  if (isImage && att.isInline && att.size > 0 && att.size < 4096) {
    return false;
  }
  return Boolean(
    name ||
      att.attachmentId?.trim() ||
      inferExtensionFromMime(mime) ||
      (att.size && att.size > 0)
  );
}

function countThreadAttachments(th?: ThreadSummary | null): number {
  if (!th) return 0;
  let total = 0;
  if (Array.isArray(th.messages)) {
    for (const m of th.messages) {
      total += Array.isArray(m?.attachments) ? m.attachments.length : 0;
    }
  }
  total += Array.isArray(th.lastMessage?.attachments) ? th.lastMessage.attachments.length : 0;
  return total;
}

function threadHasHydratedBodyOrAttachments(th?: ThreadSummary | null): boolean {
  if (!th) return false;
  if (countThreadAttachments(th) > 0) return true;
  if (Array.isArray(th.messages) && th.messages.length > 0) {
    return th.messages.some(
      (m) =>
        Boolean(
          (m?.htmlBody || '').trim() ||
            (m?.textBody || '').trim() ||
            (m?.attachments?.length || 0) > 0
        )
    );
  }
  return false;
}

interface RawPayloadPartLike {
  partId?: string;
  filename?: string;
  mimeType?: string;
  body?: { attachmentId?: string; size?: number };
  headers?: Array<{ name?: string; value?: string }>;
  parts?: RawPayloadPartLike[];
}

function extractAttachmentsFromRawParts(
  root: unknown,
  depth = 0,
  out: EmailAttachment[] = []
): EmailAttachment[] {
  if (!root || typeof root !== 'object' || depth > 8) return out;
  const part = root as RawPayloadPartLike;
  const mime = (part.mimeType || '').trim();
  const filename = (part.filename || '').trim();
  const attId = (part.body?.attachmentId || '').trim();
  const isMultipart = /^multipart\//i.test(mime);
  const hdrs = Array.isArray(part.headers) ? part.headers : [];
  const disp = hdrs.find((h) => (h?.name || '').toLowerCase() === 'content-disposition')?.value || '';
  const isDispAttachment = /attachment/i.test(disp);

  if (
    !isMultipart &&
    (filename || (attId && !/^text\/(plain|html)$/i.test(mime)) || isDispAttachment)
  ) {
    const cid = hdrs.find((h) => (h?.name || '').toLowerCase() === 'content-id')?.value;
    const loc = hdrs.find((h) => (h?.name || '').toLowerCase() === 'content-location')?.value;
    out.push({
      attachmentId: attId || `part-${part.partId || out.length + 1}`,
      filename: normalizeDisplayFilename(filename, mime, out.length + 1),
      mimeType: mime || 'application/octet-stream',
      size: typeof part.body?.size === 'number' ? part.body.size : 0,
      partId: part.partId,
      contentId: cid,
      contentLocation: loc,
      isInline: /inline/i.test(disp) && !isDispAttachment,
    });
  }
  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      extractAttachmentsFromRawParts(child, depth + 1, out);
    }
  }
  return out;
}

interface ExtractedDriveLink {
  key: string;
  label: string;
  url: string;
}

const DRIVE_LINK_RE =
  /https:\/\/drive\.google\.com\/(?:(?:u\/\d+\/)?(?:file\/d\/([a-zA-Z0-9_-]{10,128})|drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{10,128})|open\?[^"'<>\s]*id=([a-zA-Z0-9_-]{10,128})))/gi;

function extractDriveLinksFromMessage(html?: string, text?: string): ExtractedDriveLink[] {
  const byKey = new Map<string, ExtractedDriveLink>();
  const addDrive = (rawUrl: string, labelHint?: string) => {
    const cleanUrl = rawUrl.replace(/&amp;/gi, '&').replace(/[),.;!?]+$/, '').trim();
    if (!isSafeHttpUrl(cleanUrl)) return;
    const m = cleanUrl.match(
      /^https:\/\/drive\.google\.com\/(?:u\/\d+\/)?(?:file\/d\/([a-zA-Z0-9_-]{10,128})|drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{10,128})|open\?[^#]*\bid=([a-zA-Z0-9_-]{10,128}))/i
    );
    if (!m) return;
    const isFolder = Boolean(m[2]);
    const id = m[1] || m[2] || m[3];
    if (!id) return;
    const key = `${isFolder ? 'folder' : 'file'}:${id}`;
    const cleanedHint = (labelHint || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
    const usableHint =
      cleanedHint &&
      !/^https?:\/\//i.test(cleanedHint) &&
      !/^(apri|clicca qui|open)$/i.test(cleanedHint)
        ? cleanedHint.slice(0, 60)
        : isFolder
        ? 'Cartella Google Drive'
        : 'File Google Drive';
    const existing = byKey.get(key);
    const isDefault = (l: string) => l === 'File Google Drive' || l === 'Cartella Google Drive';
    if (!existing || (isDefault(existing.label) && !isDefault(usableHint))) {
      byKey.set(key, { key, label: usableHint, url: cleanUrl });
    }
  };

  if (html && html.toLowerCase().includes('drive.google.com')) {
    const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorRe.exec(html)) !== null) {
      const href = match[1] || match[2] || match[3] || '';
      if (href.toLowerCase().includes('drive.google.com')) {
        addDrive(href, match[4]);
      }
      if (byKey.size >= 8) break;
    }
    if (byKey.size < 8) {
      const bare = html.replace(/&amp;/gi, '&').match(DRIVE_LINK_RE) || [];
      for (const raw of bare) {
        addDrive(raw);
        if (byKey.size >= 8) break;
      }
    }
  }
  if (byKey.size < 8 && text && text.toLowerCase().includes('drive.google.com')) {
    const bare = text.match(DRIVE_LINK_RE) || [];
    for (const raw of bare) {
      addDrive(raw);
      if (byKey.size >= 8) break;
    }
  }
  return Array.from(byKey.values());
}

/**
 * Defensive read-only scan across both `threads` and `folders` stores in `zeno_mail_cache_v2`.
 * Matches threads by normalized thread/message IDs OR by contact email aliases (zero network calls).
 */
async function scanLocalMailCacheForContact(params: {
  accountKey: string;
  targetIds: Set<string>;
  emailAliases: Set<string>;
}): Promise<{ threads: ThreadSummary[]; entriesScanned: number }> {
  if (typeof indexedDB === 'undefined') return { threads: [], entriesScanned: 0 };
  const { accountKey, targetIds, emailAliases } = params;
  if (targetIds.size === 0 && emailAliases.size === 0) return { threads: [], entriesScanned: 0 };

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('zeno_mail_cache_v2', 1);
      req.onerror = () => resolve({ threads: [], entriesScanned: 0 });
      req.onblocked = () => resolve({ threads: [], entriesScanned: 0 });
      req.onsuccess = () => {
        const db = req.result;
        let entriesScanned = 0;
        const finish = (items: ThreadSummary[]) => {
          try {
            db.close();
          } catch {
            // ignore
          }
          resolve({ threads: items, entriesScanned });
        };

        const storeNames = Array.from(db.objectStoreNames).filter(
          (name) => name === 'threads' || name === 'folders'
        );
        if (storeNames.length === 0) {
          finish([]);
          return;
        }

        const bestById = new Map<string, { th: ThreadSummary; score: number }>();

        const scoreThread = (th: ThreadSummary): number =>
          (th.messages?.length || 0) * 100 +
          countThreadAttachments(th) * 10 +
          (threadHasHydratedBodyOrAttachments(th) ? 5 : 0) +
          (th.hasAttachments ? 1 : 0);

        const matchesThread = (th?: ThreadSummary | null): boolean => {
          if (!th) return false;
          if (targetIds.has(normalizeThreadId(th.id))) return true;
          if (targetIds.has(normalizeThreadId(th.lastMessage?.id))) return true;
          if (targetIds.has(normalizeThreadId(th.lastMessage?.threadId))) return true;
          if (
            Array.isArray(th.messages) &&
            th.messages.some(
              (m) =>
                targetIds.has(normalizeThreadId(m?.id)) ||
                targetIds.has(normalizeThreadId(m?.threadId))
            )
          ) {
            return true;
          }
          if (emailAliases.size > 0) {
            const checkMsg = (
              m?: {
                from?: string;
                fromEmail?: string;
                to?: string;
                cc?: string;
                bcc?: string;
                deliveredTo?: string;
              } | null
            ) => {
              if (!m) return false;
              const from = extractBareEmail(m.fromEmail || m.from);
              if (from && emailAliases.has(from)) return true;
              const recips = [
                ...extractEmailList(m.to),
                ...extractEmailList(m.cc),
                ...extractEmailList(m.bcc),
                ...extractEmailList(m.deliveredTo),
              ];
              return recips.some((e) => emailAliases.has(e));
            };
            if (checkMsg(th.lastMessage)) return true;
            if (Array.isArray(th.messages) && th.messages.some(checkMsg)) return true;
            if (
              Array.isArray(th.messageToList) &&
              th.messageToList.some((entry) => {
                const from = extractBareEmail(entry?.fromEmail);
                if (from && emailAliases.has(from)) return true;
                return extractEmailList(entry?.to).some((e) => emailAliases.has(e));
              })
            ) {
              return true;
            }
          }
          return false;
        };

        const consider = (th?: ThreadSummary | null) => {
          if (!th || !th.id || !matchesThread(th)) return;
          const idKey = normalizeThreadId(th.id);
          const sc = scoreThread(th);
          const prev = bestById.get(idKey);
          if (!prev || sc > prev.score) {
            bestById.set(idKey, { th, score: sc });
          }
        };

        const tx = db.transaction(storeNames, 'readonly');
        tx.onerror = () => finish(Array.from(bestById.values()).map((v) => v.th));
        tx.onabort = () => finish(Array.from(bestById.values()).map((v) => v.th));

        let pending = storeNames.length;
        const doneOne = () => {
          pending -= 1;
          if (pending <= 0) {
            finish(Array.from(bestById.values()).map((v) => v.th));
          }
        };

        if (storeNames.includes('threads')) {
          const getAllReq = tx.objectStore('threads').getAll();
          getAllReq.onerror = doneOne;
          getAllReq.onsuccess = () => {
            const entries = (getAllReq.result || []) as Array<{
              userEmail?: string;
              thread?: ThreadSummary;
            }>;
            for (const entry of entries) {
              entriesScanned += 1;
              const entryEmail = (entry?.userEmail || '').trim().toLowerCase();
              if (accountKey && entryEmail && entryEmail !== accountKey && entryEmail !== 'default') {
                continue;
              }
              consider(entry?.thread);
            }
            doneOne();
          };
        }

        if (storeNames.includes('folders')) {
          const getAllReq = tx.objectStore('folders').getAll();
          getAllReq.onerror = doneOne;
          getAllReq.onsuccess = () => {
            const entries = (getAllReq.result || []) as Array<{
              userEmail?: string;
              threads?: ThreadSummary[];
            }>;
            for (const entry of entries) {
              const entryEmail = (entry?.userEmail || '').trim().toLowerCase();
              if (accountKey && entryEmail && entryEmail !== accountKey && entryEmail !== 'default') {
                continue;
              }
              if (Array.isArray(entry?.threads)) {
                for (const th of entry.threads) {
                  entriesScanned += 1;
                  consider(th);
                }
              }
            }
            doneOne();
          };
        }
      };
    } catch {
      resolve({ threads: [], entriesScanned: 0 });
    }
  });
}

function readAllFollowUpsDefensive(userEmail: string): FollowUpItem[] {
  try {
    const raw = localStorage.getItem(FOLLOWUP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean = (userEmail || '').trim().toLowerCase();
    const now = Date.now();
    return (parsed as FollowUpItem[])
      .filter((item) => {
        if (!item || item.status === 'dismissed') return false;
        const owner = (item.userEmail || '').trim().toLowerCase();
        if (!clean) return true;
        return owner === clean || owner === 'default' || owner === '';
      })
      .map((item) => {
        if (item.status === 'waiting' && item.remindAt <= now) {
          return { ...item, status: 'due' as const };
        }
        return item;
      })
      .sort((a, b) => {
        const rank = (s: string) => (s === 'due' ? 0 : s === 'waiting' ? 1 : 2);
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        return (a.remindAt || 0) - (b.remindAt || 0);
      });
  } catch {
    return [];
  }
}

function readSelectedCalendarIds(userEmail: string): string[] | null {
  try {
    const keys = [
      (userEmail || '').trim().toLowerCase(),
      'default',
    ].filter(Boolean);
    for (const key of keys) {
      const raw = localStorage.getItem(`${CALENDAR_STATE_PREFIX}${encodeURIComponent(key)}`);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { selectedCalIds?: unknown };
      if (!Array.isArray(parsed?.selectedCalIds)) continue;
      const list = parsed.selectedCalIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      );
      if (list.length > 0) return list;
    }
    return null;
  } catch {
    return null;
  }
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

interface DocContextItem {
  id: string;
  title: string;
  directionLabel: 'Ricevuto' | 'Inviato' | 'Link Drive' | 'Pratica';
  subtitle: string;
  dateMs: number;
  url?: string;
  threadId?: string;
  attachmentId?: string;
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
  isSharedRecord: boolean;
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
  onOpenThreadModal,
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
  const mountedRef = useRef(true);
  const activeSessionKeyRef = useRef(sessionKey);
  activeSessionKeyRef.current = sessionKey;
  const activeContactKeyRef = useRef('');
  const docsRequestIdRef = useRef(0);
  const activeLifecycleSubKeyRef = useRef('');
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Re-read follow-ups when window regains focus or storage changes
  const [followUpTick, setFollowUpTick] = useState(0);
  useEffect(() => {
    const bump = () => setFollowUpTick((v) => v + 1);
    window.addEventListener('focus', bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener('focus', bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  // Hydrated threads scoped by active contactKey + dev diagnostics (prevents stale cross-contact leakage)
  const [hydratedState, setHydratedState] = useState<{
    contactKey: string;
    map: Record<string, ThreadSummary>;
    diag: DocsDiagnostics;
    refreshTick: number;
  }>({
    contactKey: '',
    map: {},
    diag: EMPTY_DOCS_DIAG,
    refreshTick: 0,
  });
  const [hydratingDocs, setHydratingDocs] = useState(false);

  // Read-only Firestore subscriptions already present in Zeno Mail
  const [lifecycles, setLifecycles] = useState<ZenoEmailLifecycle[]>([]);
  const [projectItemsState, setProjectItemsState] = useState<{
    subKey: string;
    byCaseId: Record<string, ZenoProjectItem[]>;
  }>({ subKey: '', byCaseId: {} });
  const [sharedNotes, setSharedNotes] = useState<ZenoSharedNoteDoc[]>([]);

  // Session-cached API reads (auto-loaded once per session, refreshable cleanly)
  const [driveNotes, setDriveNotes] = useState<ZenoNote[] | null>(() => {
    const cached = driveNotesCache.get(sessionKey);
    return isCacheFresh(cached) ? cached!.items : null;
  });
  const [loadingDriveNotes, setLoadingDriveNotes] = useState(false);

  const [tasksData, setTasksData] = useState<Array<{ task: WorkspaceTask; listTitle: string }> | null>(() => {
    const cached = tasksCache.get(sessionKey);
    return isCacheFresh(cached) ? cached!.items : null;
  });
  const [loadingTasks, setLoadingTasks] = useState(false);

  const [eventsData, setEventsData] = useState<WorkspaceEvent[] | null>(() => {
    const cached = eventsCache.get(sessionKey);
    return isCacheFresh(cached) ? cached!.items : null;
  });
  const [loadingEvents, setLoadingEvents] = useState(false);

  const normUserEmail = useMemo(() => extractBareEmail(userEmail), [userEmail]);
  const selfDomain = useMemo(() => getEmailDomain(normUserEmail), [normUserEmail]);

  const baseMatcher = useMemo(() => {
    const primaryEmail = extractBareEmail(contact.email);
    const fullNameNorm = normalizeTextForMatch(contact.name);
    const emailAliases = new Set<string>();
    if (primaryEmail) emailAliases.add(primaryEmail);
    for (const rawAlias of getContactEmails(contact)) {
      const bare = extractBareEmail(rawAlias);
      if (bare) emailAliases.add(bare);
    }

    const fullNameWords = fullNameNorm.split(' ').filter((w) => w.length >= 2);
    if (fullNameWords.length >= 2 && fullNameNorm.length >= 6) {
      for (const c of allContacts) {
        if (normalizeTextForMatch(c.name) === fullNameNorm) {
          for (const rawAlias of getContactEmails(c)) {
            const e = extractBareEmail(rawAlias);
            if (e) emailAliases.add(e);
          }
        }
      }
    }

    const rawDomain = getEmailDomain(primaryEmail);
    const externalDomain =
      rawDomain && !FREE_EMAIL_DOMAINS.has(rawDomain) && rawDomain !== selfDomain
        ? rawDomain
        : '';

    const verifiedRecentThreads = recentThreads.filter((t) =>
      threadBelongsToContact(t, emailAliases)
    );
    const recentThreadIds = new Set<string>();
    for (const t of verifiedRecentThreads) {
      if (t.id) recentThreadIds.add(normalizeThreadId(t.id));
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
      return (
        lower.includes(`@${externalDomain}`) ||
        new RegExp(`\\b${externalDomain.replace(/\./g, '\\.')}\\b`).test(lower)
      );
    };

    const hasFullName = (raw?: string | null): boolean =>
      containsFullName(normalizeTextForMatch(raw), fullNameNorm);

    return {
      primaryEmail,
      fullNameNorm,
      emailAliases,
      externalDomain,
      verifiedRecentThreads,
      recentThreadIds,
      hasExactEmail,
      hasEmailInList,
      hasExternalDomainInList,
      hasExternalDomainInText,
      hasFullName,
    };
  }, [contact.email, contact.emails, contact.name, allContacts, recentThreads, selfDomain]);

  // Unique key for active account + contact (updated synchronously on every render)
  const contactKey = useMemo(
    () =>
      `${(userEmail || 'default').trim().toLowerCase()}::${contact.resourceName || ''}::${
        baseMatcher.primaryEmail || ''
      }::${baseMatcher.fullNameNorm || 'unknown'}`,
    [userEmail, contact.resourceName, baseMatcher.primaryEmail, baseMatcher.fullNameNorm]
  );
  activeContactKeyRef.current = contactKey;

  // Read-only Firestore subscriptions (mounted once per userEmail)
  useEffect(() => {
    if (!userEmail.trim()) return;
    let active = true;
    const unsubLifecycles = subscribeEmailLifecycles({
      onUpdate: (items) => {
        if (active) setLifecycles(items);
      },
      onError: () => {
        // Degrade silently in read-only contact context
      },
    });
    const unsubNotes = subscribeSharedNotes({
      userEmail,
      onUpdate: ({ sharedWithMe, ownedSharedById }) => {
        if (!active) return;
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
      active = false;
      unsubLifecycles();
      unsubNotes();
    };
  }, [userEmail]);

  // 1) Progetti e lifecycle matching (uses only verifiedRecentThreads so stale ContactsView threads never leak)
  const { allMatchedLifecycleIds, matchedLifecycles } = useMemo<{
    allMatchedLifecycleIds: Set<string>;
    matchedLifecycles: ProjectContextItem[];
  }>(() => {
    const allIds = new Set<string>();
    const results: ProjectContextItem[] = [];
    for (const lc of lifecycles) {
      const counterparty = extractBareEmail(lc.counterpartyEmail);
      const collaboratorEmails = (lc.sharedWith || []).map((c) => extractBareEmail(c.email));
      const owner = extractBareEmail(lc.ownerEmail);
      const allLcEmails = [counterparty, ...collaboratorEmails, owner].filter(
        (e) => e && e !== normUserEmail
      );

      let reason: MatchReason | null = null;
      if (baseMatcher.hasEmailInList(allLcEmails)) {
        reason = 'Diretto';
      } else if (
        (lc.gmailThreadId && baseMatcher.recentThreadIds.has(normalizeThreadId(lc.gmailThreadId))) ||
        (lc.linkedThreadIds || []).some((tid) => baseMatcher.recentThreadIds.has(normalizeThreadId(tid)))
      ) {
        reason = 'Thread';
      } else if (baseMatcher.hasFullName(lc.counterpartyName)) {
        reason = 'Nome';
      } else if (counterparty && baseMatcher.hasExternalDomainInList([counterparty])) {
        reason = 'Dominio';
      }

      if (!reason) continue;
      allIds.add(lc.id);
      results.push({
        id: lc.id,
        recordKind: lc.recordKind === 'project' ? 'project' : 'lifecycle',
        title: lc.subject || lc.projectRef || lc.templateName || 'Pratica',
        stageLabel: lc.isClosed ? lc.outcome || 'Chiusa' : lc.stageLabel || 'Attiva',
        isClosed: Boolean(lc.isClosed),
        dueAtMs: lc.dueAtMs || 0,
        threadId: lc.gmailThreadId || lc.linkedThreadIds?.[0] || '',
        isSharedRecord: Boolean(lc.isSharedRecord),
        reason,
      });
    }
    return {
      allMatchedLifecycleIds: allIds,
      matchedLifecycles: results
        .sort((a, b) => {
          if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1;
          return (b.dueAtMs || 0) - (a.dueAtMs || 0);
        })
        .slice(0, MAX_ITEMS),
    };
  }, [lifecycles, baseMatcher, normUserEmail]);

  // Subscribe read-only to project items of the top 4 matched lifecycles/projects (strictly scoped by subKey)
  const matchedLifecycleSubKey = useMemo(
    () =>
      matchedLifecycles
        .slice(0, 4)
        .map((m) => `${m.id}:${m.isSharedRecord ? 1 : 0}`)
        .join('|'),
    [matchedLifecycles]
  );
  activeLifecycleSubKeyRef.current = `${contactKey}::${matchedLifecycleSubKey}`;

  const projectItemsByCaseId = useMemo<Record<string, ZenoProjectItem[]>>(() => {
    const expectedSubKey = `${contactKey}::${matchedLifecycleSubKey}`;
    if (projectItemsState.subKey !== expectedSubKey) return {};
    const filtered: Record<string, ZenoProjectItem[]> = {};
    for (const [caseId, items] of Object.entries(projectItemsState.byCaseId)) {
      if (allMatchedLifecycleIds.has(caseId)) {
        filtered[caseId] = items;
      }
    }
    return filtered;
  }, [projectItemsState, contactKey, matchedLifecycleSubKey, allMatchedLifecycleIds]);

  useEffect(() => {
    const expectedSubKey = `${contactKey}::${matchedLifecycleSubKey}`;
    const targets = matchedLifecycles.slice(0, 4);
    if (targets.length === 0) {
      setProjectItemsState({ subKey: expectedSubKey, byCaseId: {} });
      return;
    }
    let active = true;
    const allowedIds = new Set(targets.map((t) => t.id));
    // Immediately clear items from previous contact's lifecycles
    setProjectItemsState((prev) =>
      prev.subKey === expectedSubKey ? prev : { subKey: expectedSubKey, byCaseId: {} }
    );
    const unsubs = targets.map((t) =>
      subscribeProjectItems(
        t.id,
        (items) => {
          if (
            !active ||
            !mountedRef.current ||
            activeLifecycleSubKeyRef.current !== expectedSubKey ||
            !allowedIds.has(t.id)
          ) {
            return;
          }
          setProjectItemsState((prev) => ({
            subKey: expectedSubKey,
            byCaseId:
              prev.subKey === expectedSubKey
                ? { ...prev.byCaseId, [t.id]: items }
                : { [t.id]: items },
          }));
        },
        () => {
          // ignore
        },
        t.isSharedRecord
      )
    );
    return () => {
      active = false;
      for (const u of unsubs) u();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactKey, matchedLifecycleSubKey]);

  // Unified verified thread ID set: verifiedRecentThreads + matched lifecycles + active project items
  const { allContactThreadIds, verifiedLifecycleThreadIds, rawThreadIdByNorm, lifecycleThreadCount } = useMemo(() => {
    const rawMap = new Map<string, string>();
    const lcThreadIds = new Set<string>();
    const addId = (raw: string | null | undefined, fromLifecycle: boolean) => {
      const trimmed = (raw || '').trim();
      if (!trimmed) return;
      const norm = normalizeThreadId(trimmed);
      if (!rawMap.has(norm)) rawMap.set(norm, trimmed);
      if (fromLifecycle) lcThreadIds.add(norm);
    };

    for (const t of baseMatcher.verifiedRecentThreads) addId(t.id, false);

    let lcCount = 0;
    for (const lc of lifecycles) {
      if (!allMatchedLifecycleIds.has(lc.id)) continue;
      if (lc.gmailThreadId) {
        addId(lc.gmailThreadId, true);
        lcCount += 1;
      }
      for (const tid of lc.linkedThreadIds || []) {
        if (tid) {
          addId(tid, true);
          lcCount += 1;
        }
      }
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind === 'thread' && item.refId) {
          addId(item.refId, true);
          lcCount += 1;
        } else if (item.kind === 'attachment' && item.secondaryRefId) {
          addId(item.secondaryRefId, true);
          lcCount += 1;
        }
      }
    }

    return {
      allContactThreadIds: new Set<string>(rawMap.keys()),
      verifiedLifecycleThreadIds: lcThreadIds,
      rawThreadIdByNorm: rawMap,
      lifecycleThreadCount: lcCount,
    };
  }, [baseMatcher.verifiedRecentThreads, lifecycles, allMatchedLifecycleIds, projectItemsByCaseId]);

  const linkedTaskIdsFromLifecycles = useMemo(() => {
    const taskIds = new Set<string>();
    for (const lc of lifecycles) {
      if (!allMatchedLifecycleIds.has(lc.id)) continue;
      if (lc.linkedTaskId) taskIds.add(lc.linkedTaskId);
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind === 'task' && item.refId) taskIds.add(item.refId);
      }
    }
    return taskIds;
  }, [lifecycles, allMatchedLifecycleIds, projectItemsByCaseId]);

  // Include verified recentThreads IDs + hasAttachments flags so hydration re-evaluates when ContactsView updates
  const recentThreadsHydrateKey = useMemo(
    () =>
      baseMatcher.verifiedRecentThreads
        .map((t) => `${t.id}:${t.hasAttachments ? 1 : 0}`)
        .join(','),
    [baseMatcher.verifiedRecentThreads]
  );

  const threadIdsKey = useMemo(
    () => Array.from(allContactThreadIds).slice(0, 24).join(','),
    [allContactThreadIds]
  );

  // Strictly scope hydratedThreadsById during render: must match active contactKey AND pass ownership check
  const hydratedThreadsById = useMemo<Record<string, ThreadSummary>>(() => {
    if (hydratedState.contactKey !== contactKey) return {};
    const scoped: Record<string, ThreadSummary> = {};
    for (const [k, th] of Object.entries(hydratedState.map)) {
      if (threadBelongsToContact(th, baseMatcher.emailAliases, verifiedLifecycleThreadIds)) {
        scoped[k] = th;
      }
    }
    return scoped;
  }, [hydratedState, contactKey, baseMatcher.emailAliases, verifiedLifecycleThreadIds]);

  const activeDiag = hydratedState.contactKey === contactKey ? hydratedState.diag : EMPTY_DOCS_DIAG;
  const docsRefreshTick = hydratedState.contactKey === contactKey ? hydratedState.refreshTick : 0;

  // Hydrate documents with strict contactKey + monotonic requestId guards so late responses can NEVER leak
  useEffect(() => {
    let active = true;
    const reqId = ++docsRequestIdRef.current;
    const reqContactKey = contactKey;
    const accountKey = (userEmail || 'default').trim().toLowerCase() || 'default';
    const emailAliasesSnapshot = new Set(baseMatcher.emailAliases);
    const lcThreadIdsSnapshot = new Set(verifiedLifecycleThreadIds);
    const verifiedRecentSnapshot = baseMatcher.verifiedRecentThreads;
    const prioritizedNormIds = Array.from(allContactThreadIds).slice(0, 24);
    const targetIds = new Set<string>(prioritizedNormIds);

    const isStillCurrent = () =>
      active &&
      mountedRef.current &&
      activeContactKeyRef.current === reqContactKey &&
      docsRequestIdRef.current === reqId;

    const belongsToThisRequest = (th?: ThreadSummary | null) =>
      threadBelongsToContact(th, emailAliasesSnapshot, lcThreadIdsSnapshot);

    // Synchronously clear previous contact's hydrated map on contactKey switch
    setHydratedState((prev) =>
      prev.contactKey === reqContactKey
        ? prev
        : {
            contactKey: reqContactKey,
            map: {},
            diag: { ...EMPTY_DOCS_DIAG, contactKey: reqContactKey },
            refreshTick: 0,
          }
    );

    if (targetIds.size === 0 && emailAliasesSnapshot.size === 0) {
      setHydratingDocs(false);
      return;
    }

    const scoreThread = (x: ThreadSummary) =>
      (x.messages?.length || 0) * 100 +
      countThreadAttachments(x) * 10 +
      (threadHasHydratedBodyOrAttachments(x) ? 5 : 0) +
      (x.hasAttachments ? 1 : 0);

    const mergeBest = (target: Map<string, ThreadSummary>, th?: ThreadSummary | null) => {
      if (!th || !th.id || !belongsToThisRequest(th)) return;
      const k = normalizeThreadId(th.id);
      const prev = target.get(k);
      if (!prev || scoreThread(th) > scoreThread(prev)) {
        target.set(k, th);
      }
    };

    const run = async () => {
      setHydratingDocs(true);
      let fetchAttempted = 0;
      let fetchSucceeded = 0;
      let fetchFailed = 0;
      let lastError = '';

      try {
        // Direct keyed reads using ORIGINAL-CASE thread IDs (fast path)
        const directResults = await Promise.all(
          prioritizedNormIds.map(async (normId) => {
            const rawId = rawThreadIdByNorm.get(normId) || normId;
            let found = await getCachedThread(accountKey, rawId).catch(() => null);
            if (!found && rawId !== normId) {
              found = await getCachedThread(accountKey, normId).catch(() => null);
            }
            if (!found && accountKey !== 'default') {
              found = await getCachedThread('default', rawId).catch(() => null);
            }
            return found;
          })
        );

        // Full read-only scan across both `threads` and `folders` stores
        const scanResult = await scanLocalMailCacheForContact({
          accountKey,
          targetIds,
          emailAliases: emailAliasesSnapshot,
        }).catch(() => ({ threads: [] as ThreadSummary[], entriesScanned: 0 }));

        if (!isStillCurrent()) return;

        const merged = new Map<string, ThreadSummary>();
        // Every single source is strictly re-validated by belongsToThisRequest
        for (const t of verifiedRecentSnapshot) mergeBest(merged, t);
        for (const normId of prioritizedNormIds) {
          const cachedMem = fetchedThreadCache.get(`${accountKey}::${normId}`);
          if (cachedMem) mergeBest(merged, cachedMem);
        }
        for (const t of directResults) mergeBest(merged, t);
        for (const t of scanResult.threads) mergeBest(merged, t);

        for (const t of scanResult.threads) {
          const normId = normalizeThreadId(t.id);
          const cachedMem = fetchedThreadCache.get(`${accountKey}::${normId}`);
          if (cachedMem) mergeBest(merged, cachedMem);
        }

        const commitMerged = () => {
          if (!isStillCurrent()) return;
          const nextObj: Record<string, ThreadSummary> = {};
          let hydratedCount = 0;
          let hasAttachmentsFlagCount = 0;
          merged.forEach((v, k) => {
            nextObj[k] = v;
            if (threadHasHydratedBodyOrAttachments(v)) hydratedCount += 1;
            if (v.hasAttachments) hasAttachmentsFlagCount += 1;
          });
          setHydratedState((prev) => {
            if (activeContactKeyRef.current !== reqContactKey || docsRequestIdRef.current !== reqId) {
              return prev;
            }
            const combined: Record<string, ThreadSummary> = {};
            if (prev.contactKey === reqContactKey) {
              for (const [k, v] of Object.entries(prev.map)) {
                if (belongsToThisRequest(v)) combined[k] = v;
              }
            }
            for (const [k, v] of Object.entries(nextObj)) {
              const cur = combined[k];
              if (!cur || scoreThread(v) >= scoreThread(cur)) {
                combined[k] = v;
              }
            }
            return {
              contactKey: reqContactKey,
              map: combined,
              refreshTick: prev.contactKey === reqContactKey ? prev.refreshTick : 0,
              diag: {
                contactKey: reqContactKey,
                recentCount: verifiedRecentSnapshot.length,
                lifecycleThreadCount,
                cacheEntriesScanned: scanResult.entriesScanned,
                cacheMatches: scanResult.threads.length,
                hydratedCount,
                hasAttachmentsFlagCount,
                rawAttachmentsFound: 0,
                filteredOutAttachments: 0,
                linksFound: 0,
                fetchAttempted,
                fetchSucceeded,
                fetchFailed,
                lastError,
              },
            };
          });
        };

        commitMerged();

        // Bounded on-demand hydration (max 4 unhydrated threads, prioritizing hasAttachments === true then newest)
        if (!token) return;
        const now = Date.now();
        const candidateNormIds = Array.from(
          new Set([
            ...verifiedRecentSnapshot.map((t) => normalizeThreadId(t.id)),
            ...prioritizedNormIds,
          ])
        ).filter((normId) => {
          if (!normId) return false;
          const attemptKey = `${accountKey}::${normId}`;
          if (fetchedThreadCache.has(attemptKey)) return false;
          const failedAt = failedThreadAttempts.get(attemptKey);
          if (failedAt && now - failedAt < FAILED_THREAD_RETRY_MS) return false;
          const cur = merged.get(normId);
          return !cur || !threadHasHydratedBodyOrAttachments(cur);
        });

        // Sort: hasAttachments === true first, then most recent internalDate
        candidateNormIds.sort((a, b) => {
          const ta = merged.get(a);
          const tb = merged.get(b);
          const attDiff = Number(Boolean(tb?.hasAttachments)) - Number(Boolean(ta?.hasAttachments));
          if (attDiff !== 0) return attDiff;
          const da = ta?.lastMessage?.internalDate || 0;
          const db = tb?.lastMessage?.internalDate || 0;
          return db - da;
        });

        const toFetch = candidateNormIds.slice(0, MAX_ON_DEMAND_HYDRATE);
        fetchAttempted = toFetch.length;
        if (toFetch.length === 0) return;

        const fetchedOutcomes = await Promise.all(
          toFetch.map(async (normId): Promise<ThreadFetchOutcome> => {
            const cacheKey = `${accountKey}::${normId}`;
            const rawId = rawThreadIdByNorm.get(normId) || normId;
            let p = inFlightThreadFetches.get(cacheKey);
            if (!p) {
              p = getThread(token, rawId)
                .then((th): ThreadFetchOutcome => {
                  if (th && th.id) {
                    fetchedThreadCache.set(cacheKey, th);
                    failedThreadAttempts.delete(cacheKey);
                    return { thread: th, error: '' };
                  }
                  failedThreadAttempts.set(cacheKey, Date.now());
                  return { thread: null, error: 'Risposta thread vuota' };
                })
                .catch((err): ThreadFetchOutcome => {
                  if (err instanceof WorkspaceAuthError) throw err;
                  failedThreadAttempts.set(cacheKey, Date.now());
                  return {
                    thread: null,
                    error: err instanceof Error ? err.message : 'Errore recupero thread',
                  };
                })
                .finally(() => {
                  inFlightThreadFetches.delete(cacheKey);
                });
              inFlightThreadFetches.set(cacheKey, p);
            }
            return p;
          })
        );

        if (!isStillCurrent()) return;

        let changed = false;
        for (const outcome of fetchedOutcomes) {
          if (outcome.thread && outcome.thread.id && belongsToThisRequest(outcome.thread)) {
            mergeBest(merged, outcome.thread);
            fetchSucceeded += 1;
            changed = true;
          } else {
            fetchFailed += 1;
            if (outcome.error) lastError = outcome.error;
          }
        }
        if (changed || fetchFailed > 0) {
          commitMerged();
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError && isStillCurrent()) {
          onAuthExpired();
        } else if (isStillCurrent()) {
          lastError = err instanceof Error ? err.message : 'Errore idratazione documenti';
        }
      } finally {
        if (isStillCurrent()) setHydratingDocs(false);
      }
    };

    void run();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    contactKey,
    threadIdsKey,
    recentThreadsHydrateKey,
    docsRefreshTick,
    baseMatcher.primaryEmail,
    userEmail,
    token,
    onAuthExpired,
  ]);

  // Session-cached API loaders with in-flight deduplication and clean force-refresh support
  const loadDriveNotes = useCallback(
    async (force = false) => {
      if (!token) return;
      const cached = driveNotesCache.get(sessionKey);
      if (!force && isCacheFresh(cached)) {
        setDriveNotes(cached!.items);
        return;
      }
      setLoadingDriveNotes(true);
      try {
        let p = !force ? inFlightNotes.get(sessionKey) : undefined;
        if (!p) {
          p = loadZenoNotesFromDrive(token)
            .then((res) => {
              driveNotesCache.set(sessionKey, { ts: Date.now(), items: res.notes });
              return res.notes;
            })
            .catch((err) => {
              if (err instanceof WorkspaceAuthError) throw err;
              driveNotesCache.set(sessionKey, { ts: Date.now(), items: [], hadError: true });
              return [];
            })
            .finally(() => {
              inFlightNotes.delete(sessionKey);
            });
          inFlightNotes.set(sessionKey, p);
        }
        const notes = await p;
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setDriveNotes(notes);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setDriveNotes([]);
        }
      } finally {
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setLoadingDriveNotes(false);
        }
      }
    },
    [token, sessionKey, onAuthExpired]
  );

  const loadTasks = useCallback(
    async (force = false) => {
      if (!token) return;
      const cached = tasksCache.get(sessionKey);
      if (!force && isCacheFresh(cached)) {
        setTasksData(cached!.items);
        return;
      }
      setLoadingTasks(true);
      try {
        let p = !force ? inFlightTasks.get(sessionKey) : undefined;
        if (!p) {
          p = (async () => {
            const lists = (await listTaskLists(token)).slice(0, 6);
            const fetched = await Promise.all(
              lists.map((l) =>
                listTasks(token, l.id)
                  .then((tasks) =>
                    tasks.map((task) => ({ task, listTitle: l.title || 'Attività' }))
                  )
                  .catch((err) => {
                    if (err instanceof WorkspaceAuthError) throw err;
                    return [];
                  })
              )
            );
            const all = fetched.flat();
            tasksCache.set(sessionKey, { ts: Date.now(), items: all });
            return all;
          })()
            .catch((err) => {
              if (err instanceof WorkspaceAuthError) throw err;
              tasksCache.set(sessionKey, { ts: Date.now(), items: [], hadError: true });
              return [];
            })
            .finally(() => {
              inFlightTasks.delete(sessionKey);
            });
          inFlightTasks.set(sessionKey, p);
        }
        const all = await p;
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setTasksData(all);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setTasksData([]);
        }
      } finally {
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setLoadingTasks(false);
        }
      }
    },
    [token, sessionKey, onAuthExpired]
  );

  const loadEvents = useCallback(
    async (force = false) => {
      if (!token) return;
      const cached = eventsCache.get(sessionKey);
      if (!force && isCacheFresh(cached)) {
        setEventsData(cached!.items);
        return;
      }
      setLoadingEvents(true);
      try {
        let p = !force ? inFlightEvents.get(sessionKey) : undefined;
        if (!p) {
          p = (async () => {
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
            // Ensure primary is always queried first
            targetCalendars = [...targetCalendars].sort(
              (a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary))
            );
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
            return items;
          })()
            .catch((err) => {
              if (err instanceof WorkspaceAuthError) throw err;
              eventsCache.set(sessionKey, { ts: Date.now(), items: [], hadError: true });
              return [];
            })
            .finally(() => {
              inFlightEvents.delete(sessionKey);
            });
          inFlightEvents.set(sessionKey, p);
        }
        const items = await p;
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setEventsData(items);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setEventsData([]);
        }
      } finally {
        if (mountedRef.current && activeSessionKeyRef.current === sessionKey) {
          setLoadingEvents(false);
        }
      }
    },
    [token, sessionKey, userEmail, onAuthExpired]
  );

  // Auto-load session caches once per session so Note/Attività/Appuntamenti futuri show real counts right away
  useEffect(() => {
    if (!token) return;
    void loadDriveNotes(false);
    void loadTasks(false);
    void loadEvents(false);
  }, [sessionKey, token, loadDriveNotes, loadTasks, loadEvents]);

  const toggleSection = (key: SectionKey) => {
    setExpanded((prev) => {
      const nextOpen = !prev[key];
      if (nextOpen) {
        if (key === 'notes' && !isCacheFresh(driveNotesCache.get(sessionKey))) {
          void loadDriveNotes(false);
        }
        if (key === 'tasks' && !isCacheFresh(tasksCache.get(sessionKey))) {
          void loadTasks(false);
        }
        if (key === 'events' && !isCacheFresh(eventsCache.get(sessionKey))) {
          void loadEvents(false);
        }
      }
      return { ...prev, [key]: nextOpen };
    });
  };

  // 2) Documenti ricevuti e inviati (from recentThreads + hydratedThreadsById + lifecycles + projectItems)
  const { matchedDocuments, docsCounters } = useMemo<{
    matchedDocuments: DocContextItem[];
    docsCounters: {
      rawAttachmentsFound: number;
      filteredOutAttachments: number;
      linksFound: number;
    };
  }>(() => {
    const byKey = new Map<string, DocContextItem>();
    let rawAttachmentsFound = 0;
    let filteredOutAttachments = 0;
    let linksFound = 0;

    const addDoc = (item: DocContextItem) => {
      const normTitle = item.title.trim().toLowerCase();
      if (!normTitle) return;
      const k = `${normTitle}::${item.url || item.threadId || ''}`;
      if (!byKey.has(k)) {
        byKey.set(k, item);
      }
    };

    const allThreads = new Map<string, ThreadSummary>();
    for (const t of baseMatcher.verifiedRecentThreads) {
      if (t.id && threadBelongsToContact(t, baseMatcher.emailAliases, verifiedLifecycleThreadIds)) {
        allThreads.set(normalizeThreadId(t.id), t);
      }
    }
    for (const [k, t] of Object.entries(hydratedThreadsById)) {
      if (!threadBelongsToContact(t, baseMatcher.emailAliases, verifiedLifecycleThreadIds)) {
        continue;
      }
      const cur = allThreads.get(k);
      if (
        !cur ||
        (t.messages?.length || 0) >= (cur.messages?.length || 0) ||
        countThreadAttachments(t) > countThreadAttachments(cur)
      ) {
        allThreads.set(k, t);
      }
    }

    for (const t of allThreads.values()) {
      const msgs =
        Array.isArray(t.messages) && t.messages.length > 0
          ? t.messages
          : t.lastMessage
          ? [t.lastMessage]
          : [];

      for (const msg of msgs) {
        if (!msg) continue;
        const sender = extractBareEmail(msg.fromEmail || msg.from);
        const recipients = [
          ...extractEmailList(msg.to),
          ...extractEmailList(msg.cc),
          ...extractEmailList(msg.bcc),
        ];
        const isFromContact = Boolean(sender && baseMatcher.emailAliases.has(sender));
        const isFromSelf = Boolean(normUserEmail && sender === normUserEmail);
        const isDomainMatch =
          !isFromContact &&
          (baseMatcher.hasExternalDomainInList([sender]) ||
            baseMatcher.hasExternalDomainInList(recipients));
        const directionLabel: DocContextItem['directionLabel'] = isFromContact
          ? 'Ricevuto'
          : isFromSelf
          ? 'Inviato'
          : 'Ricevuto';
        const reason: MatchReason = isFromContact
          ? 'Email'
          : isFromSelf && baseMatcher.hasEmailInList(recipients)
          ? 'Email'
          : isDomainMatch
          ? 'Dominio'
          : 'Thread';

        const directAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
        const rawPayloadAtts = extractAttachmentsFromRawParts(
          (msg as unknown as { payload?: unknown })?.payload
        );
        const combinedAtts = [...directAtts, ...rawPayloadAtts];
        rawAttachmentsFound += combinedAtts.length;
        for (const att of combinedAtts) {
          if (!isRealAttachment(att, msg.htmlBody)) {
            filteredOutAttachments += 1;
            continue;
          }
          const displayName = normalizeDisplayFilename(att.filename, att.mimeType);
          addDoc({
            id: `att:${t.id}:${msg.id}:${att.attachmentId || displayName}`,
            title: displayName,
            directionLabel,
            subtitle: [formatBytesShort(att.size), msg.subject || ''].filter(Boolean).join(' · '),
            dateMs: msg.internalDate || 0,
            threadId: t.id,
            attachmentId: att.attachmentId || undefined,
            reason,
          });
        }

        const textAndSnippet = [msg.textBody || '', msg.snippet || '', t.snippet || '']
          .filter(Boolean)
          .join('\n');
        const wsLinks = extractWorkspaceDocLinksFromMessage(msg.htmlBody, textAndSnippet);
        linksFound += wsLinks.length;
        for (const link of wsLinks) {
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

        const driveLinks = extractDriveLinksFromMessage(msg.htmlBody, textAndSnippet);
        linksFound += driveLinks.length;
        for (const dl of driveLinks) {
          addDoc({
            id: `drv:${t.id}:${dl.key}`,
            title: dl.label,
            directionLabel: 'Link Drive',
            subtitle: msg.subject || dl.url,
            dateMs: msg.internalDate || 0,
            url: isSafeHttpUrl(dl.url) ? dl.url : undefined,
            threadId: t.id,
            reason,
          });
        }
      }
    }

    // Drive files & attachment items linked to ALL matched lifecycles/projects
    for (const lc of lifecycles) {
      if (!allMatchedLifecycleIds.has(lc.id)) continue;
      if (lc.driveFileName || lc.driveFileUrl) {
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
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind !== 'attachment' && item.kind !== 'drive') continue;
        addDoc({
          id: `pi:${lc.id}:${item.id}`,
          title: item.title || 'Documento pratica',
          directionLabel: 'Pratica',
          subtitle: [formatBytesShort(item.sizeBytes), item.subtitle || lc.subject || '']
            .filter(Boolean)
            .join(' · '),
          dateMs: item.dateMs || item.updatedAtMs || 0,
          url: isSafeHttpUrl(item.url) ? item.url : undefined,
          threadId:
            item.kind === 'attachment'
              ? item.secondaryRefId || lc.gmailThreadId || undefined
              : lc.gmailThreadId || undefined,
          reason: 'Pratica',
        });
      }
    }

    return {
      matchedDocuments: Array.from(byKey.values())
        .sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0))
        .slice(0, MAX_ITEMS),
      docsCounters: {
        rawAttachmentsFound,
        filteredOutAttachments,
        linksFound,
      },
    };
  }, [
    baseMatcher,
    verifiedLifecycleThreadIds,
    hydratedThreadsById,
    lifecycles,
    allMatchedLifecycleIds,
    projectItemsByCaseId,
    normUserEmail,
  ]);

  // 3) Follow-up (defensive localStorage read + normalized aliases + lifecycle threadIds + name match)
  const matchedFollowUps = useMemo<FollowUpContextItem[]>(() => {
    void followUpTick;
    const all = readAllFollowUpsDefensive(userEmail);
    const results: FollowUpContextItem[] = [];
    for (const item of all) {
      const recipients = extractEmailList(item.to);
      const normTid = normalizeThreadId(item.threadId);
      const textBlob = `${item.to || ''} ${item.subject || ''} ${item.snippet || ''}`;
      let reason: MatchReason | null = null;
      if (baseMatcher.hasEmailInList(recipients) || baseMatcher.hasExactEmail(item.to)) {
        reason = 'Email';
      } else if (normTid && allContactThreadIds.has(normTid)) {
        reason = 'Thread';
      } else if (baseMatcher.hasFullName(textBlob)) {
        reason = 'Nome';
      } else if (
        baseMatcher.hasExternalDomainInList(recipients) ||
        baseMatcher.hasExternalDomainInText(item.to)
      ) {
        reason = 'Dominio';
      }
      if (!reason || item.status === 'dismissed') continue;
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
  }, [userEmail, baseMatcher, allContactThreadIds, followUpTick]);

  // 4) Note (Drive notes + Firestore shared notes + project item notes)
  const matchedNotes = useMemo<NoteContextItem[]>(() => {
    const byId = new Map<string, NoteContextItem>();

    const checkTextReason = (text: string): MatchReason | null => {
      if (baseMatcher.hasExactEmail(text)) return 'Email';
      if (baseMatcher.hasFullName(text)) return 'Nome';
      if (baseMatcher.hasExternalDomainInText(text)) return 'Dominio';
      return null;
    };

    for (const n of driveNotes || []) {
      const sharedEmails = (n.sharedWithEmails || []).map((e) => extractBareEmail(e));
      let reason: MatchReason | null = null;
      if (baseMatcher.hasEmailInList(sharedEmails)) {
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
      if (!sn.isOwnedByMe && baseMatcher.hasFullName(sn.ownerName)) {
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

    const matchedLcIds = new Set(matchedLifecycles.map((m) => m.id));
    for (const lc of lifecycles) {
      if (!matchedLcIds.has(lc.id)) continue;
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind !== 'note') continue;
        const id = `pi-note:${lc.id}:${item.id}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          title: item.title || `Nota · ${lc.subject || 'Pratica'}`,
          snippet: (item.notes || item.subtitle || '').replace(/\s+/g, ' ').trim().slice(0, 110),
          updatedAtMs: item.updatedAtMs || item.createdAtMs || 0,
          pinned: false,
          isShared: Boolean(lc.isSharedRecord),
          reason: 'Pratica',
        });
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      })
      .slice(0, MAX_ITEMS);
  }, [driveNotes, sharedNotes, lifecycles, matchedLifecycles, projectItemsByCaseId, baseMatcher]);

  // 5) Attività (Google Tasks + project item tasks)
  const matchedTasks = useMemo<TaskContextItem[]>(() => {
    const byId = new Map<string, TaskContextItem>();
    for (const { task, listTitle } of tasksData || []) {
      if (!task.title?.trim()) continue;
      const combined = `${task.title} ${task.notes || ''}`;
      let reason: MatchReason | null = null;
      if (linkedTaskIdsFromLifecycles.has(task.id)) {
        reason = 'Pratica';
      } else if (baseMatcher.hasExactEmail(combined)) {
        reason = 'Email';
      } else if (baseMatcher.hasFullName(combined)) {
        reason = 'Nome';
      } else if (baseMatcher.hasExternalDomainInText(combined)) {
        reason = 'Dominio';
      } else if (
        Array.from(allContactThreadIds).some((tid) => tid.length >= 8 && combined.toLowerCase().includes(tid))
      ) {
        reason = 'Thread';
      }
      if (!reason) continue;
      const dueMs = task.due ? new Date(task.due).getTime() : 0;
      byId.set(task.id, {
        id: task.id,
        title: task.title.trim(),
        listTitle,
        completed: task.status === 'completed',
        dueMs: Number.isNaN(dueMs) ? 0 : dueMs,
        reason,
      });
    }

    const matchedLcIds = new Set(matchedLifecycles.map((m) => m.id));
    for (const lc of lifecycles) {
      if (!matchedLcIds.has(lc.id)) continue;
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind !== 'task') continue;
        const tid = item.refId || `pi-task:${lc.id}:${item.id}`;
        if (byId.has(tid)) continue;
        byId.set(tid, {
          id: tid,
          title: item.title || 'Attività pratica',
          listTitle: lc.subject || lc.templateName || 'Pratica',
          completed: item.status === 'completed' || item.status === 'done',
          dueMs: item.dateMs || 0,
          reason: 'Pratica',
        });
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.dueMs && b.dueMs) return a.dueMs - b.dueMs;
        if (a.dueMs) return -1;
        if (b.dueMs) return 1;
        return 0;
      })
      .slice(0, MAX_ITEMS);
  }, [
    tasksData,
    baseMatcher,
    linkedTaskIdsFromLifecycles,
    allContactThreadIds,
    lifecycles,
    matchedLifecycles,
    projectItemsByCaseId,
  ]);

  // 6) Appuntamenti futuri (Google Calendar events + project item future events)
  const matchedEvents = useMemo<EventContextItem[]>(() => {
    const nowMs = Date.now();
    const byId = new Map<string, EventContextItem>();

    for (const ev of eventsData || []) {
      if (ev.status === 'cancelled') continue;
      const { startMs, endMs } = getEventTimes(ev);
      if (endMs < nowMs) continue;

      const attendeeEmails = (ev.attendees || []).map((a) => extractBareEmail(a.email)).filter(Boolean);
      const organizerEmail = extractBareEmail(ev.organizer?.email);
      const participantNames = [
        ev.organizer?.displayName || '',
        ...(ev.attendees || []).map((a) => a.displayName || ''),
      ].join(' ');
      const textFields = `${ev.summary || ''} ${ev.description || ''} ${ev.location || ''}`;

      let reason: MatchReason | null = null;
      if (baseMatcher.hasEmailInList(attendeeEmails)) {
        reason = 'Partecipante';
      } else if (organizerEmail && baseMatcher.emailAliases.has(organizerEmail)) {
        reason = 'Organizzatore';
      } else if (baseMatcher.hasExactEmail(textFields)) {
        reason = 'Email';
      } else if (baseMatcher.hasFullName(participantNames) || baseMatcher.hasFullName(textFields)) {
        reason = 'Nome';
      } else if (
        baseMatcher.hasExternalDomainInList(
          [organizerEmail, ...attendeeEmails].filter((e) => e && e !== normUserEmail)
        )
      ) {
        reason = 'Dominio';
      }

      if (!reason) continue;
      const key = `${ev.calendarId || 'primary'}:${ev.id}`;
      byId.set(key, {
        id: key,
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

    const matchedLcIds = new Set(matchedLifecycles.map((m) => m.id));
    for (const lc of lifecycles) {
      if (!matchedLcIds.has(lc.id)) continue;
      const pItems = projectItemsByCaseId[lc.id] || [];
      for (const item of pItems) {
        if (item.kind !== 'calendar') continue;
        const endMs = item.endDateMs || item.dateMs || 0;
        if (!item.dateMs || endMs < nowMs) continue;
        const id = `pi-ev:${lc.id}:${item.id}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          title: item.title || 'Appuntamento pratica',
          whenLabel: new Date(item.dateMs).toLocaleDateString('it-IT', {
            weekday: 'short',
            day: '2-digit',
            month: 'short',
          }),
          startMs: item.dateMs,
          hasMeet: Boolean(item.url && item.url.includes('meet.google.com')),
          accentColor: '#0F6CBD',
          htmlLink: isSafeHttpUrl(item.url) ? item.url : undefined,
          reason: 'Pratica',
        });
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => a.startMs - b.startMs)
      .slice(0, MAX_ITEMS);
  }, [eventsData, baseMatcher, normUserEmail, lifecycles, matchedLifecycles, projectItemsByCaseId]);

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
    count: number;
    loading?: boolean;
    onRefresh?: () => void;
    emptyText: string;
    children: React.ReactNode;
  }) => {
    const isOpen = expanded[params.key];
    return (
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40">
        <div className="flex items-center justify-between gap-1 pr-2">
          <button
            type="button"
            onClick={() => toggleSection(params.key)}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/60"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[#0F6CBD] dark:text-[#479EF5]">{params.icon}</span>
              <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {params.title}
              </span>
              {params.loading ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-slate-400" />
              ) : (
                <span className="shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                  {params.count}
                </span>
              )}
            </div>
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>
          {isOpen && params.onRefresh && (
            <button
              type="button"
              disabled={params.loading}
              onClick={params.onRefresh}
              title={`Aggiorna ${params.title}`}
              aria-label={`Aggiorna ${params.title}`}
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RefreshCw className={`h-3 w-3 ${params.loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        {isOpen && (
          <div className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {params.loading && params.count === 0 ? (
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
        loading: (hydratingDocs || hydratedState.contactKey !== contactKey) && matchedDocuments.length === 0,
        onRefresh: () => {
          const accountKey = (userEmail || 'default').trim().toLowerCase() || 'default';
          for (const normId of allContactThreadIds) {
            failedThreadAttempts.delete(`${accountKey}::${normId}`);
          }
          setHydratedState((prev) => ({
            contactKey,
            map: prev.contactKey === contactKey ? prev.map : {},
            diag: prev.contactKey === contactKey ? prev.diag : { ...EMPTY_DOCS_DIAG, contactKey },
            refreshTick: (prev.contactKey === contactKey ? prev.refreshTick : 0) + 1,
          }));
        },
        emptyText: import.meta.env.DEV
          ? `Nessun documento o allegato correlato trovato nelle conversazioni note. [dev: thread=${activeDiag.recentCount}+${activeDiag.lifecycleThreadCount} · cache=${activeDiag.cacheMatches}/${activeDiag.cacheEntriesScanned} · idrati=${activeDiag.hydratedCount} · flagAtt=${activeDiag.hasAttachmentsFlagCount} · att=${docsCounters.rawAttachmentsFound}(-${docsCounters.filteredOutAttachments}) · link=${docsCounters.linksFound} · fetch=${activeDiag.fetchSucceeded}/${activeDiag.fetchAttempted}${activeDiag.lastError ? ` · err=${activeDiag.lastError}` : ''}]`
          : 'Nessun documento o allegato correlato trovato nelle conversazioni note.',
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
                ) : doc.threadId && (onOpenThreadModal || onOpenThreadInMail) ? (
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

          if (doc.threadId && (onOpenThreadModal || onOpenThreadInMail)) {
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => {
                  if (onOpenThreadModal) {
                    onOpenThreadModal({
                      threadId: doc.threadId!,
                      highlightFilename: doc.title,
                      highlightAttachmentId: doc.attachmentId,
                      fallbackSubject: doc.subtitle,
                    });
                  } else if (onOpenThreadInMail) {
                    onOpenThreadInMail(doc.threadId!);
                  }
                }}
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
        count: matchedNotes.length,
        loading: loadingDriveNotes && driveNotes === null,
        onRefresh: () => void loadDriveNotes(true),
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
        count: matchedTasks.length,
        loading: loadingTasks && tasksData === null,
        onRefresh: () => void loadTasks(true),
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
                  Stato:{' '}
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {item.stageLabel}
                  </span>
                  {item.dueAtMs > 0 ? ` · Scad. ${formatDateIt(item.dueAtMs)}` : ''}
                </p>
              </div>
              {item.threadId && (onOpenThreadModal || onOpenThreadInMail) && (
                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
            </>
          );
          if (item.threadId && (onOpenThreadModal || onOpenThreadInMail)) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (onOpenThreadModal) {
                    onOpenThreadModal({
                      threadId: item.threadId,
                      fallbackSubject: item.title,
                    });
                  } else if (onOpenThreadInMail) {
                    onOpenThreadInMail(item.threadId);
                  }
                }}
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
              {fu.threadId && (onOpenThreadModal || onOpenThreadInMail) && (
                <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
            </>
          );

          if (fu.threadId && (onOpenThreadModal || onOpenThreadInMail)) {
            return (
              <button
                key={fu.id}
                type="button"
                onClick={() => {
                  if (onOpenThreadModal) {
                    onOpenThreadModal({
                      threadId: fu.threadId,
                      fallbackSubject: fu.subject,
                    });
                  } else if (onOpenThreadInMail) {
                    onOpenThreadInMail(fu.threadId);
                  }
                }}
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
        count: matchedEvents.length,
        loading: loadingEvents && eventsData === null,
        onRefresh: () => void loadEvents(true),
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

// ==========================================
// THREAD & ATTACHMENT PREVIEW MODAL (CONTACTS)
// ==========================================

interface GoogleConversionTarget {
  mimeType: string;
  label: string;
}

function isPdfAttachment(att: EmailAttachment): boolean {
  const mime = (att.mimeType || '').split(';')[0].trim().toLowerCase();
  const name = (att.filename || '').trim().toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function getAttachmentGoogleConversionTarget(att: EmailAttachment): GoogleConversionTarget | null {
  if (isPdfAttachment(att)) return null;
  const mime = (att.mimeType || '').split(';')[0].trim().toLowerCase();
  const name = (att.filename || '').trim().toLowerCase();

  // Google Docs
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    mime === 'application/rtf' ||
    mime === 'text/plain' ||
    mime === 'text/html' ||
    /\.(docx|doc|odt|rtf|txt|html|htm)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.document', label: 'Google Documenti' };
  }

  // Google Sheets
  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values' ||
    /\.(xlsx|xls|ods|csv|tsv)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.spreadsheet', label: 'Fogli Google' };
  }

  // Google Slides
  if (
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.oasis.opendocument.presentation' ||
    /\.(pptx|ppt|odp)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.presentation', label: 'Presentazioni Google' };
  }

  return null;
}

async function uploadBlobToDriveWithConversion(
  token: string,
  filename: string,
  sourceMime: string,
  blob: Blob,
  target: GoogleConversionTarget
): Promise<DriveFile> {
  const cleanSourceMime = sourceMime || 'application/octet-stream';
  const baseName = filename.replace(/\.[^/.]+$/, '').trim() || filename;
  const metadata = {
    name: baseName,
    mimeType: target.mimeType,
  };
  const boundary = `zeno_contact_conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}\r\n--${boundary}\r\nContent-Type: ${cleanSourceMime}\r\n\r\n`;
  const endPart = `\r\n--${boundary}--`;
  const body = new Blob([metaPart, blob, endPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body,
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    let detail = `Conversione su Google Drive non riuscita (${res.status}).`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // ignore JSON parse errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<DriveFile>;
}

function formatDateTimeIt(ms?: number | null): string {
  if (!ms || Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleString('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

interface AttachmentFeedback {
  busy?: 'download' | 'drive' | 'convert';
  error?: string;
  driveFile?: { name: string; webViewLink?: string; label: string };
}

export interface ContactThreadModalProps {
  target: ContactThreadModalTarget | null;
  initialThread?: ThreadSummary | null;
  token: string;
  userEmail: string;
  onClose: () => void;
  onOpenInMail?: (threadId: string) => void;
  onAuthExpired: () => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

export const ContactThreadModal: React.FC<ContactThreadModalProps> = ({
  target,
  initialThread,
  token,
  userEmail,
  onClose,
  onOpenInMail,
  onAuthExpired,
  onNotify,
}) => {
  const [thread, setThread] = useState<ThreadSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const [attFeedback, setAttFeedback] = useState<Record<string, AttachmentFeedback>>({});
  const reqIdRef = useRef(0);
  const highlightedElRef = useRef<HTMLDivElement | null>(null);
  const scrolledKeyRef = useRef('');

  const targetThreadId = (target?.threadId || '').trim();
  const targetNormId = normalizeThreadId(targetThreadId);
  const targetAttId = (target?.highlightAttachmentId || '').trim();
  const targetFilenameNorm = (target?.highlightFilename || '').trim().toLowerCase();

  // Close with ESC (layered: fullscreen PDF -> inline PDF -> ContactThreadModal)
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-zeno-pdf-fullscreen="1"]')) {
          return;
        }
        if (document.querySelector('[data-zeno-pdf-inline="1"]')) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('zeno-close-contact-pdf-preview'));
          return;
        }
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  // Cache-first readonly load, falling back to single-thread getThread only if body/attachments missing
  useEffect(() => {
    if (!target || !targetThreadId) {
      setThread(null);
      setLoading(false);
      setLoadError(null);
      setExpandedMsgIds({});
      setAttFeedback({});
      scrolledKeyRef.current = '';
      return;
    }

    let active = true;
    const reqId = ++reqIdRef.current;
    const accountKey = (userEmail || 'default').trim().toLowerCase() || 'default';
    setLoadError(null);
    setAttFeedback({});
    scrolledKeyRef.current = '';

    const load = async () => {
      let best: ThreadSummary | null = null;
      const consider = (cand?: ThreadSummary | null) => {
        if (!cand || !cand.id) return;
        if (normalizeThreadId(cand.id) !== targetNormId) return;
        if (
          !best ||
          (threadHasHydratedBodyOrAttachments(cand) && !threadHasHydratedBodyOrAttachments(best)) ||
          (cand.messages?.length || 0) > (best.messages?.length || 0) ||
          countThreadAttachments(cand) > countThreadAttachments(best)
        ) {
          best = cand;
        }
      };

      consider(initialThread);
      consider(fetchedThreadCache.get(`${accountKey}::${targetNormId}`));

      // Readonly local IndexedDB cache check
      const fromDb =
        (await getCachedThread(accountKey, targetThreadId).catch(() => null)) ||
        (targetThreadId !== targetNormId
          ? await getCachedThread(accountKey, targetNormId).catch(() => null)
          : null) ||
        (accountKey !== 'default'
          ? await getCachedThread('default', targetThreadId).catch(() => null)
          : null);
      consider(fromDb);

      if (!active || reqIdRef.current !== reqId) return;
      if (best) {
        setThread(best);
      } else {
        setThread(null);
      }

      const needsFetch = !best || !threadHasHydratedBodyOrAttachments(best);
      if (!needsFetch) {
        setLoading(false);
        return;
      }

      if (!token) {
        setLoading(false);
        if (!best) setLoadError('Sessione non disponibile per caricare il messaggio.');
        return;
      }

      setLoading(true);
      try {
        const full = await getThread(token, targetThreadId);
        if (!active || reqIdRef.current !== reqId) return;
        if (full && full.id) {
          fetchedThreadCache.set(`${accountKey}::${targetNormId}`, full);
          setThread(full);
        } else if (!best) {
          setLoadError('Conversazione non trovata.');
        }
      } catch (err) {
        if (!active || reqIdRef.current !== reqId) return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!best) {
          setLoadError(
            err instanceof Error ? err.message : 'Impossibile caricare la conversazione.'
          );
        }
      } finally {
        if (active && reqIdRef.current === reqId) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [target, targetThreadId, targetNormId, initialThread, token, userEmail, onAuthExpired]);

  const messages = useMemo(() => {
    if (!thread) return [];
    const list =
      Array.isArray(thread.messages) && thread.messages.length > 0
        ? thread.messages
        : thread.lastMessage
        ? [thread.lastMessage]
        : [];
    return [...list].sort((a, b) => (a.internalDate || 0) - (b.internalDate || 0));
  }, [thread]);

  const isHighlightedAttachment = useCallback(
    (att: EmailAttachment, displayName: string): boolean => {
      if (targetAttId && att.attachmentId && att.attachmentId === targetAttId) return true;
      if (targetFilenameNorm) {
        const cleanDisplay = displayName.trim().toLowerCase();
        const cleanRaw = (att.filename || '').trim().toLowerCase();
        if (cleanDisplay === targetFilenameNorm || cleanRaw === targetFilenameNorm) return true;
      }
      return false;
    },
    [targetAttId, targetFilenameNorm]
  );

  // Auto-expand latest message and any message containing the highlighted attachment
  useEffect(() => {
    if (messages.length === 0) return;
    const next: Record<string, boolean> = {};
    let foundHighlight = false;
    for (const msg of messages) {
      const direct = Array.isArray(msg.attachments) ? msg.attachments : [];
      const rawParts = extractAttachmentsFromRawParts(
        (msg as unknown as { payload?: unknown })?.payload
      );
      const hasMatch = [...direct, ...rawParts].some((att) => {
        if (!isRealAttachment(att, msg.htmlBody)) return false;
        const name = normalizeDisplayFilename(att.filename, att.mimeType);
        return isHighlightedAttachment(att, name);
      });
      if (hasMatch) {
        next[msg.id] = true;
        foundHighlight = true;
      }
    }
    const last = messages[messages.length - 1];
    if (last && (!foundHighlight || messages.length === 1)) {
      next[last.id] = true;
    }
    setExpandedMsgIds(next);
  }, [messages, isHighlightedAttachment]);

  // Smoothly bring highlighted attachment into view once expanded
  useEffect(() => {
    if (!target || (!targetAttId && !targetFilenameNorm) || messages.length === 0) return;
    const key = `${targetThreadId}::${targetAttId}::${targetFilenameNorm}`;
    if (scrolledKeyRef.current === key) return;
    const timer = window.setTimeout(() => {
      if (highlightedElRef.current) {
        highlightedElRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scrolledKeyRef.current = key;
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [target, targetThreadId, targetAttId, targetFilenameNorm, messages, expandedMsgIds]);

  const [pdfPreviewItem, setPdfPreviewItem] = useState<PreviewAttachmentItem | null>(null);
  const [pdfFullscreenOpen, setPdfFullscreenOpen] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState<string | null>(null);

  const closePdfPreview = useCallback(() => {
    setPdfFullscreenOpen(false);
    setPdfPreviewItem(null);
    setPdfPreviewError(null);
  }, []);

  useEffect(() => {
    closePdfPreview();
  }, [target, targetThreadId, closePdfPreview]);

  useEffect(() => {
    const onCloseInlinePdf = () => {
      closePdfPreview();
    };
    window.addEventListener('zeno-close-contact-pdf-preview', onCloseInlinePdf);
    return () =>
      window.removeEventListener('zeno-close-contact-pdf-preview', onCloseInlinePdf);
  }, [closePdfPreview]);

  const openPdfPreview = (
    msgId: string,
    att: EmailAttachment,
    displayName: string,
    fbKey: string
  ) => {
    if (!isPdfAttachment(att)) return;
    setPdfPreviewError(null);
    setPdfFullscreenOpen(false);
    let cachedBlobPromise: Promise<Blob> | null = null;
    const loadBlob = () => {
      if (!cachedBlobPromise) {
        cachedBlobPromise = downloadAttachment(token, msgId, {
          ...att,
          filename: displayName,
          mimeType: 'application/pdf',
        }).catch((err) => {
          cachedBlobPromise = null;
          if (err instanceof WorkspaceAuthError) {
            onAuthExpired();
          }
          throw err;
        });
      }
      return cachedBlobPromise;
    };
    setPdfPreviewItem({
      id: fbKey,
      filename: displayName,
      mimeType: 'application/pdf',
      size: att.size,
      loadBlob,
    });
  };

  const handleAttachmentAction = async (
    action: 'download' | 'drive' | 'convert',
    msgId: string,
    att: EmailAttachment,
    displayName: string
  ) => {
    const key = `${msgId}:${att.attachmentId || displayName}`;
    setAttFeedback((prev) => ({
      ...prev,
      [key]: { ...prev[key], busy: action, error: undefined },
    }));

    try {
      const effectiveAtt: EmailAttachment = {
        ...att,
        filename: displayName,
        mimeType: att.mimeType || 'application/octet-stream',
      };
      const blob = await downloadAttachment(token, msgId, effectiveAtt);

      if (action === 'download') {
        triggerBrowserDownload(blob, displayName);
        setAttFeedback((prev) => ({
          ...prev,
          [key]: { ...prev[key], busy: undefined, error: undefined },
        }));
        onNotify?.(`Download di "${displayName}" avviato.`, 'success');
        return;
      }

      if (action === 'drive') {
        const uploaded = await uploadFileToDrive(
          token,
          displayName,
          effectiveAtt.mimeType,
          blob
        );
        setAttFeedback((prev) => ({
          ...prev,
          [key]: {
            busy: undefined,
            error: undefined,
            driveFile: {
              name: uploaded.name || displayName,
              webViewLink: uploaded.webViewLink,
              label: 'Salvato su Drive',
            },
          },
        }));
        onNotify?.(`"${displayName}" salvato su Google Drive.`, 'success');
        return;
      }

      const convTarget = getAttachmentGoogleConversionTarget(effectiveAtt);
      if (!convTarget) {
        throw new Error('Formato non convertibile in documento nativo Google.');
      }
      const converted = await uploadBlobToDriveWithConversion(
        token,
        displayName,
        effectiveAtt.mimeType,
        blob,
        convTarget
      );
      setAttFeedback((prev) => ({
        ...prev,
        [key]: {
          busy: undefined,
          error: undefined,
          driveFile: {
            name: converted.name || displayName,
            webViewLink: converted.webViewLink,
            label: `Convertito in ${convTarget.label}`,
          },
        },
      }));
      onNotify?.(`"${displayName}" convertito in ${convTarget.label} su Drive.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Operazione sull’allegato non riuscita.';
      setAttFeedback((prev) => ({
        ...prev,
        [key]: { ...prev[key], busy: undefined, error: message },
      }));
      onNotify?.(message, 'error');
    }
  };

  if (!target) return null;

  const modalTitle =
    messages[messages.length - 1]?.subject ||
    thread?.lastMessage?.subject ||
    target.fallbackSubject ||
    'Conversazione email';

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px] sm:p-6 dark:bg-black/65"
        onClick={() => {
          if (!pdfFullscreenOpen) onClose();
        }}
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
        data-zeno-pdf-inline={pdfPreviewItem ? '1' : undefined}
      >
        <div
          className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          onClick={(e) => e.stopPropagation()}
        >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3.5 sm:px-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h2 className="truncate font-display text-sm font-bold text-slate-900 sm:text-base dark:text-slate-100">
                {modalTitle}
              </h2>
              {messages.length > 1 && (
                <span className="shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                  {messages.length} msg
                </span>
              )}
            </div>
            {(target.highlightFilename || target.highlightAttachmentId) && (
              <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-[#0F6CBD] dark:text-[#479EF5]">
                <Paperclip className="h-3 w-3 shrink-0" />
                Allegato in evidenza:{' '}
                <span className="font-semibold">{target.highlightFilename || 'Allegato'}</span>
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenInMail && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInMail(thread?.id || targetThreadId);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Apri in Mail</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi"
              title="Chiudi (ESC)"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading && messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
              <span>Caricamento conversazione…</span>
            </div>
          ) : loadError && messages.length === 0 ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              {loadError}
            </div>
          ) : messages.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nessun contenuto disponibile per questa conversazione.
            </p>
          ) : (
            <>
              {pdfPreviewItem && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={closePdfPreview}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Torna alla mail
                    </button>
                    <span className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Anteprima PDF · {pdfPreviewItem.filename}
                    </span>
                  </div>
                  {pdfPreviewError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-300">
                      {pdfPreviewError}
                    </div>
                  )}
                  <InlineAttachmentViewer
                    items={[pdfPreviewItem]}
                    index={0}
                    onChangeIndex={() => {}}
                    onClose={closePdfPreview}
                    onExpandFullscreen={() => setPdfFullscreenOpen(true)}
                    onError={(msg) => {
                      setPdfPreviewError(msg);
                      onNotify?.(msg, 'error');
                    }}
                  />
                </div>
              )}

              <div className={pdfPreviewItem ? 'hidden' : 'space-y-3'}>
                {loading && (
                  <div className="flex items-center gap-2 rounded-lg border border-sky-100 bg-sky-50/70 px-3 py-1.5 text-[11px] text-[#0F6CBD] dark:border-sky-900/40 dark:bg-sky-950/30 dark:text-[#479EF5]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Aggiornamento corpo e allegati in corso…
                  </div>
                )}

                {messages.map((msg) => {
                const isOpen = Boolean(expandedMsgIds[msg.id]);
                const directAtts = Array.isArray(msg.attachments) ? msg.attachments : [];
                const rawAtts = extractAttachmentsFromRawParts(
                  (msg as unknown as { payload?: unknown })?.payload
                );
                const seenAtt = new Set<string>();
                const realAtts: Array<{ att: EmailAttachment; displayName: string }> = [];
                for (const att of [...directAtts, ...rawAtts]) {
                  if (!isRealAttachment(att, msg.htmlBody)) continue;
                  const displayName = normalizeDisplayFilename(att.filename, att.mimeType);
                  const dedupeKey = `${att.attachmentId || ''}:${displayName.toLowerCase()}`;
                  if (seenAtt.has(dedupeKey)) continue;
                  seenAtt.add(dedupeKey);
                  realAtts.push({ att, displayName });
                }

                const sanitizedHtml =
                  isOpen && msg.htmlBody ? sanitizeEmailHtmlWithImages(msg.htmlBody) : '';

                return (
                  <div
                    key={msg.id}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/40"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedMsgIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-100/70 dark:hover:bg-slate-800/50"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                            {msg.fromName || msg.fromEmail || msg.from || 'Mittente'}
                          </span>
                          {msg.fromName && msg.fromEmail && (
                            <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              &lt;{msg.fromEmail}&gt;
                            </span>
                          )}
                          {realAtts.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              <Paperclip className="h-2.5 w-2.5" />
                              {realAtts.length}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          A: {msg.to || '—'}
                          {msg.cc ? ` · Cc: ${msg.cc}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="font-mono tabular-nums">
                          {formatDateTimeIt(msg.internalDate)}
                        </span>
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900">
                        {sanitizedHtml ? (
                          <div className="overflow-x-auto rounded-lg border border-slate-100 bg-white p-3 text-xs leading-relaxed text-slate-800 dark:border-slate-800">
                            <div
                              className="prose prose-sm max-w-none break-words [&_a]:text-[#0F6CBD] [&_a]:underline [&_img]:max-w-full [&_img]:h-auto [&_table]:max-w-full"
                              dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                            />
                          </div>
                        ) : (
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                            {msg.textBody || msg.snippet || '(Messaggio privo di testo)'}
                          </p>
                        )}

                        {realAtts.length > 0 && (
                          <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              <Paperclip className="h-3 w-3" />
                              Allegati ({realAtts.length})
                            </p>
                            <div className="space-y-2">
                              {realAtts.map(({ att, displayName }) => {
                                const fbKey = `${msg.id}:${att.attachmentId || displayName}`;
                                const fb = attFeedback[fbKey];
                                const highlighted = isHighlightedAttachment(att, displayName);
                                const convTarget = getAttachmentGoogleConversionTarget(att);
                                const canDownload = Boolean(
                                  att.attachmentId || att.inlineBase64Data
                                );
                                const isBusy = Boolean(fb?.busy);

                                return (
                                  <div
                                    key={fbKey}
                                    ref={highlighted ? highlightedElRef : undefined}
                                    className={`rounded-xl border p-2.5 transition-colors ${
                                      highlighted
                                        ? 'border-[#0F6CBD]/60 bg-sky-50/70 ring-2 ring-[#0F6CBD]/25 dark:border-[#479EF5]/60 dark:bg-sky-950/35 dark:ring-[#479EF5]/25'
                                        : 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/50'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex min-w-0 flex-1 items-center gap-2">
                                        <FileText className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5">
                                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                              {displayName}
                                            </p>
                                            {highlighted && (
                                              <span className="shrink-0 rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white dark:bg-[#479EF5] dark:text-slate-950">
                                                In evidenza
                                              </span>
                                            )}
                                          </div>
                                          <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                            {[formatBytesShort(att.size), att.mimeType]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {isPdfAttachment(att) && (
                                          <button
                                            type="button"
                                            disabled={!canDownload}
                                            onClick={() =>
                                              openPdfPreview(
                                                msg.id,
                                                att,
                                                displayName,
                                                fbKey
                                              )
                                            }
                                            title="Anteprima diretta PDF in Zeno"
                                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F6CBD] transition-colors hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5] dark:hover:bg-sky-950"
                                          >
                                            <Eye className="h-3 w-3" />
                                            Anteprima
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          disabled={!canDownload || isBusy}
                                          onClick={() =>
                                            void handleAttachmentAction(
                                              'download',
                                              msg.id,
                                              att,
                                              displayName
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                        >
                                          {fb?.busy === 'download' ? (
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                          ) : (
                                            <Download className="h-3 w-3" />
                                          )}
                                          Download
                                        </button>

                                        <button
                                          type="button"
                                          disabled={!canDownload || isBusy}
                                          onClick={() =>
                                            void handleAttachmentAction(
                                              'drive',
                                              msg.id,
                                              att,
                                              displayName
                                            )
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F6CBD] transition-colors hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5] dark:hover:bg-sky-950"
                                        >
                                          {fb?.busy === 'drive' ? (
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                          ) : (
                                            <HardDriveUpload className="h-3 w-3" />
                                          )}
                                          Drive
                                        </button>

                                        {convTarget && (
                                          <button
                                            type="button"
                                            disabled={!canDownload || isBusy}
                                            onClick={() =>
                                              void handleAttachmentAction(
                                                'convert',
                                                msg.id,
                                                att,
                                                displayName
                                              )
                                            }
                                            title={`Salva su Drive e converti in ${convTarget.label}`}
                                            className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#0c5aa0] disabled:opacity-50 dark:bg-[#2F85DE] dark:hover:bg-[#1f71c7]"
                                          >
                                            {fb?.busy === 'convert' ? (
                                              <Loader2 className="h-3 w-3 animate-spin" />
                                            ) : (
                                              <Sparkles className="h-3 w-3" />
                                            )}
                                            Drive & Converti
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {fb?.error && (
                                      <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300">
                                        {fb.error}
                                      </p>
                                    )}

                                    {fb?.driveFile && (
                                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                                        <span className="truncate">
                                          {fb.driveFile.label}:{' '}
                                          <span className="font-semibold">{fb.driveFile.name}</span>
                                        </span>
                                        {isSafeHttpUrl(fb.driveFile.webViewLink) && (
                                          <a
                                            href={fb.driveFile.webViewLink}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:opacity-80"
                                          >
                                            Apri in Drive
                                            <ExternalLink className="h-3 w-3" />
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>

    {pdfFullscreenOpen && pdfPreviewItem && (
      <div data-zeno-pdf-fullscreen="1">
        <AttachmentPreviewModal
          items={[pdfPreviewItem]}
          initialIndex={0}
          onClose={() => setPdfFullscreenOpen(false)}
          onError={(msg) => {
            setPdfPreviewError(msg);
            onNotify?.(msg, 'error');
          }}
        />
      </div>
    )}
    </>
  );
};
