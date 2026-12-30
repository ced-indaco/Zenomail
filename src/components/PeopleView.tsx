import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Info,
  Loader2,
  Mail,
  MailOpen,
  Maximize2,
  MessageSquare,
  Paperclip,
  Pencil,
  Presentation,
  Reply,
  ReplyAll,
  Save,
  Search,
  Send,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  getThread,
  type EmailAttachment,
  type ParsedMessage,
  type ThreadSummary,
} from '../lib/gmailApi';
import { getCachedThread, setCachedThread } from '../lib/mailCache';
import { getAccessToken } from '../lib/workspaceAuth';
import {
  caseMatchesThreadId,
  subscribeProjectItems,
  updateLifecycleDetails,
  updateProjectItem,
  type ProjectItemKind,
  type ZenoEmailLifecycle,
  type ZenoProjectItem,
} from '../lib/lifecycleService';
import { type FollowUpItem } from '../lib/followUpService';
import { type WorkspaceContact } from '../lib/workspaceApis';
import { type ZenoPresenceStatus } from '../lib/presenceService';
import { type ZenoCollabDraft } from '../lib/liveEmailService';
import {
  extractWorkspaceDocLinksFromMessage,
  WORKSPACE_EMBED_META,
} from '../lib/workspaceLinks';
import {
  buildMeaningfulPeoplePreview,
  buildPeopleConversationGroups,
  derivePeopleContextInsights,
  detectPeoplePecKind,
  extractPeopleSharedFiles,
  filterAndSortPeopleGroups,
  formatPeopleDayDivider,
  formatPeopleTimestamp,
  type PeopleConversationGroup,
  type PeopleDerivedInsightItem,
  type PeopleFilterTab,
  type PeopleSharedFile,
  type PeopleSortMode,
  type PeopleTimelineMessage,
} from '../lib/peopleView';
import { UserAvatar } from './UserAvatar';
import {
  computeEmailMessageTickState,
  computeThreadRowTickState,
  isDsnBounceSender,
  isReadReceiptMessageSummary,
  MessageStatusTicks,
  type MessageTickResult,
} from './MessageStatusTicks';

type PeopleUiFilterTab = 'all' | PeopleFilterTab;

export interface PeopleReplyRequest {
  mode: 'reply' | 'replyAll';
  message: ParsedMessage;
  threadId: string;
  bodyText: string;
  ccOverride?: string;
  bccOverride?: string;
  useCollabDraft: boolean;
  existingCollabDraft?: ZenoCollabDraft | null;
}

export interface PeopleInlineSendResult {
  ok: boolean;
  threadId?: string;
  error?: string;
}

export interface PeopleViewProps {
  isMobile?: boolean;
  threads: ThreadSummary[];
  userEmail: string;
  selfPhotoUrl?: string | null;
  contacts: WorkspaceContact[];
  lifecycles: ZenoEmailLifecycle[];
  followUps: FollowUpItem[];
  collabDrafts: ZenoCollabDraft[];
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onSendInlineReply?: (req: PeopleReplyRequest) => Promise<PeopleInlineSendResult>;
  onComposeReply: (req: PeopleReplyRequest) => void;
  onOpenCollabDraft?: (draft: ZenoCollabDraft) => void;
  onOpenLifecycleCase?: (caseId: string) => void;
  onStartChat?: (email: string, name?: string) => void;
  onDownloadAttachment?: (messageId: string, att: EmailAttachment) => void;
  onSetThreadsReadState?: (
    threadIds: string[],
    markAsRead: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onClosePeopleView?: () => void;
  /** Optional read-only thread opener when the user wants full HTML view in Classic/Gmail. */
  onOpenThreadInStandardView?: (threadId: string) => void;
}

function getWorkspaceIcon(kind: 'document' | 'spreadsheets' | 'presentation') {
  if (kind === 'spreadsheets') {
    return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (kind === 'presentation') {
    return <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  return <FileText className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />;
}

function formatStageDotColor(color?: string): string {
  switch (color) {
    case 'emerald':
      return 'bg-emerald-500';
    case 'amber':
      return 'bg-amber-500';
    case 'rose':
      return 'bg-rose-500';
    case 'violet':
      return 'bg-violet-500';
    case 'teal':
      return 'bg-teal-500';
    case 'slate':
      return 'bg-slate-400';
    default:
      return 'bg-[#0F6CBD] dark:bg-[#479EF5]';
  }
}

const MIME_EXT_MAP: Array<[RegExp, string]> = [
  [/application\/pdf/i, 'pdf'],
  [/wordprocessingml\.document/i, 'docx'],
  [/application\/msword/i, 'doc'],
  [/spreadsheetml\.sheet/i, 'xlsx'],
  [/application\/vnd\.ms-excel/i, 'xls'],
  [/presentationml\.presentation/i, 'pptx'],
  [/application\/vnd\.ms-powerpoint/i, 'ppt'],
  [/text\/csv|application\/csv/i, 'csv'],
  [/opendocument\.text/i, 'odt'],
  [/opendocument\.spreadsheet/i, 'ods'],
  [/opendocument\.presentation/i, 'odp'],
  [/image\/png/i, 'png'],
  [/image\/jpe?g/i, 'jpg'],
  [/image\/webp/i, 'webp'],
  [/image\/gif/i, 'gif'],
  [/image\/bmp/i, 'bmp'],
  [/image\/svg\+xml/i, 'svg'],
  [/image\/tiff/i, 'tif'],
  [/image\/heic/i, 'heic'],
  [/application\/zip|x-zip-compressed/i, 'zip'],
  [/x-rar|vnd\.rar/i, 'rar'],
  [/x-7z-compressed/i, '7z'],
  [/application\/gzip|x-gzip/i, 'gz'],
  [/dxf/i, 'dxf'],
  [/dwg/i, 'dwg'],
  [/message\/rfc822/i, 'eml'],
  [/vnd\.ms-outlook/i, 'msg'],
  [/text\/calendar/i, 'ics'],
  [/application\/json/i, 'json'],
  [/application\/xml|text\/xml/i, 'xml'],
  [/text\/plain/i, 'txt'],
  [/text\/rtf|application\/rtf/i, 'rtf'],
];

function inferExtensionFromMime(mimeType?: string): string {
  const mime = (mimeType || '').trim();
  if (!mime) return '';
  for (const [pattern, ext] of MIME_EXT_MAP) {
    if (pattern.test(mime)) return ext;
  }
  return '';
}

function normalizeDisplayFilename(rawName?: string, mimeType?: string): string {
  const base = (rawName || '').trim() || 'Allegato';
  const hasExt = /\.[a-z0-9]{2,6}$/i.test(base);
  if (hasExt) return base;
  const inferred = inferExtensionFromMime(mimeType);
  return inferred ? `${base}.${inferred}` : base;
}

function formatPeopleBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function normalizePeopleThreadId(rawId?: string | null): string {
  const trimmed = (rawId || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('thread:')) return trimmed.slice('thread:'.length).trim();
  if (trimmed.startsWith('msg:')) return trimmed.slice('msg:'.length).trim();
  return trimmed;
}

function findCachedThreadForId(
  cachedThreadsById: Record<string, ThreadSummary>,
  rawId?: string | null
): ThreadSummary | undefined {
  const trimmed = (rawId || '').trim();
  if (!trimmed) return undefined;
  const norm = normalizePeopleThreadId(trimmed);
  return (
    cachedThreadsById[norm] ||
    cachedThreadsById[trimmed] ||
    cachedThreadsById[`thread:${norm}`] ||
    cachedThreadsById[`msg:${norm}`]
  );
}

function collectGroupThreadIds(group: PeopleConversationGroup | null): string[] {
  if (!group) return [];
  const seen = new Set<string>();
  const add = (raw?: string | null) => {
    const norm = normalizePeopleThreadId(raw);
    if (norm) seen.add(norm);
  };
  for (const tid of group.threadIds || []) add(tid);
  for (const st of group.sourceThreads || []) {
    add(st.id);
    add(st.lastMessage?.threadId);
    if (Array.isArray(st.messages)) {
      for (const m of st.messages) add(m?.threadId);
    }
  }
  for (const tm of group.messages || []) {
    add(tm.threadId);
    add(tm.message?.threadId);
  }
  return Array.from(seen);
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

const PEOPLE_HYDRATED_ATT_ATTEMPTS = new Set<string>();

function threadHasRichAttachments(th?: ThreadSummary | null): boolean {
  if (!th) return false;
  if (countThreadAttachments(th) > 0) return true;
  if (Array.isArray(th.messages) && th.messages.length > 0) return true;
  return false;
}

/**
 * Fallback read-only scan across both `threads` and `folders` stores in `zeno_mail_cache_v2`
 * matching by normalized threadId, messageId, or message.threadId (zero network calls).
 */
async function findThreadInLocalMailCache(
  accountKey: string,
  targetId: string
): Promise<ThreadSummary | null> {
  if (typeof indexedDB === 'undefined' || !targetId) return null;
  const normTarget = normalizePeopleThreadId(targetId);
  if (!normTarget) return null;

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('zeno_mail_cache_v2', 1);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        const finish = (result: ThreadSummary | null) => {
          try {
            db.close();
          } catch {
            // ignore close errors
          }
          resolve(result);
        };

        const storeNames = Array.from(db.objectStoreNames).filter(
          (name) => name === 'threads' || name === 'folders'
        );
        if (storeNames.length === 0) {
          finish(null);
          return;
        }

        const matchesThread = (th?: ThreadSummary | null): boolean => {
          if (!th) return false;
          if (normalizePeopleThreadId(th.id) === normTarget) return true;
          if (normalizePeopleThreadId(th.lastMessage?.id) === normTarget) return true;
          if (normalizePeopleThreadId(th.lastMessage?.threadId) === normTarget) return true;
          if (
            Array.isArray(th.messages) &&
            th.messages.some(
              (m) =>
                normalizePeopleThreadId(m?.id) === normTarget ||
                normalizePeopleThreadId(m?.threadId) === normTarget
            )
          ) {
            return true;
          }
          return false;
        };

        const scoreThread = (th?: ThreadSummary | null): number => {
          if (!th) return -1;
          return (
            (th.messages?.length || 0) * 100 +
            countThreadAttachments(th) * 10 +
            (th.hasAttachments ? 1 : 0)
          );
        };

        let best: ThreadSummary | null = null;
        let bestScore = -1;
        const consider = (th?: ThreadSummary | null) => {
          if (!th || !matchesThread(th)) return;
          const sc = scoreThread(th);
          if (sc > bestScore) {
            best = th;
            bestScore = sc;
          }
        };

        const tx = db.transaction(storeNames, 'readonly');
        tx.onerror = () => finish(best);
        tx.onabort = () => finish(best);

        let pending = storeNames.length;
        const doneOne = () => {
          pending -= 1;
          if (pending <= 0) finish(best);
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
              const entryEmail = (entry?.userEmail || '').trim().toLowerCase();
              if (
                accountKey &&
                entryEmail &&
                entryEmail !== accountKey &&
                entryEmail !== 'default'
              ) {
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
              if (
                accountKey &&
                entryEmail &&
                entryEmail !== accountKey &&
                entryEmail !== 'default'
              ) {
                continue;
              }
              if (Array.isArray(entry?.threads)) {
                for (const th of entry.threads) consider(th);
              }
            }
            doneOne();
          };
        }
      };
    } catch {
      resolve(null);
    }
  });
}

function isAttachmentInlineReferenced(att: EmailAttachment, htmlBody?: string): boolean {
  if (!htmlBody) return false;
  const mime = (att.mimeType || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const htmlLower = htmlBody.toLowerCase();
  const cid = (att.contentId || '').replace(/^<|>$/g, '').trim().toLowerCase();
  if (cid && htmlLower.includes(`cid:${cid}`)) {
    // Only treat cid: matches as inline embedded assets for image parts (never hide PDF/DOC/XLS/ZIP etc.)
    if (isImage || !mime || mime === 'application/octet-stream') return true;
  }
  if (isImage) {
    const loc = (att.contentLocation || '').trim().toLowerCase();
    if (loc) {
      const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const srcAttrRe = new RegExp(`\\bsrc\\s*=\\s*["'][^"']*${escaped}[^"']*["']`, 'i');
      if (srcAttrRe.test(htmlBody)) return true;
    }
  }
  return false;
}

function isRealSharedAttachment(att: EmailAttachment, htmlBody?: string): boolean {
  if (!att) return false;
  const mime = (att.mimeType || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  if (isAttachmentInlineReferenced(att, htmlBody)) return false;
  // Never filter out non-image documents (PDF, DOC, XLS, ZIP, CAD, CSV, TXT, EML, ICS, etc.)
  if (isImage && att.isInline && att.size > 0 && att.size < 4096) {
    return false;
  }
  return Boolean(
    att.filename?.trim() ||
      att.attachmentId?.trim() ||
      inferExtensionFromMime(mime) ||
      (att.size && att.size > 0)
  );
}

function extractNestedPayloadAttachments(msg: ParsedMessage): EmailAttachment[] {
  const out: EmailAttachment[] = [];
  const rawPayload = (msg as unknown as { payload?: unknown }).payload;
  if (!rawPayload || typeof rawPayload !== 'object') return out;

  const visit = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    const part = node as {
      partId?: string;
      filename?: string;
      mimeType?: string;
      body?: { attachmentId?: string; size?: number };
      headers?: Array<{ name?: string; value?: string }>;
      parts?: unknown[];
    };
    const mime = (part.mimeType || '').trim();
    const fname = (part.filename || '').trim();
    const attId = (part.body?.attachmentId || '').trim();
    const isMultipart = /^multipart\//i.test(mime);
    const dispHeader =
      part.headers?.find((h) => h.name?.toLowerCase() === 'content-disposition')?.value || '';
    const isDispAttachment = /attachment/i.test(dispHeader);
    if (!isMultipart && (fname || (attId && !/^text\/(plain|html)$/i.test(mime)) || isDispAttachment)) {
      const cidHeader =
        part.headers?.find((h) => h.name?.toLowerCase() === 'content-id')?.value || undefined;
      const locHeader =
        part.headers?.find((h) => h.name?.toLowerCase() === 'content-location')?.value || undefined;
      out.push({
        attachmentId: attId || `part-${part.partId || out.length + 1}`,
        filename: normalizeDisplayFilename(fname || `allegato-${out.length + 1}`, mime),
        mimeType: mime || 'application/octet-stream',
        size: Number(part.body?.size || 0),
        partId: part.partId,
        contentId: cidHeader,
        contentLocation: locHeader,
        isInline: /inline/i.test(dispHeader) && !isDispAttachment,
      });
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) visit(child, depth + 1);
    }
  };

  visit(rawPayload, 0);
  return out;
}

function collectRichMessagesForGroup(
  group: PeopleConversationGroup | null,
  cachedThreadsById: Record<string, ThreadSummary>
): { messages: ParsedMessage[]; messageMetaById: Map<string, { timestampMs: number; threadId: string; isOutgoing: boolean; senderName: string }> } {
  const byId = new Map<string, ParsedMessage>();
  const messageMetaById = new Map<
    string,
    { timestampMs: number; threadId: string; isOutgoing: boolean; senderName: string }
  >();
  if (!group) return { messages: [], messageMetaById };

  const mergeMsg = (msg: ParsedMessage | undefined | null, fallbackThreadId: string) => {
    if (!msg?.id) return;
    const existing = byId.get(msg.id);
    if (!existing) {
      byId.set(msg.id, msg);
      return;
    }
    const existingScore =
      (existing.textBody?.length || 0) +
      (existing.htmlBody?.length || 0) +
      (existing.attachments?.length || 0) * 500 +
      (existing.icsParts?.length || 0) * 300;
    const nextScore =
      (msg.textBody?.length || 0) +
      (msg.htmlBody?.length || 0) +
      (msg.attachments?.length || 0) * 500 +
      (msg.icsParts?.length || 0) * 300;
    if (nextScore > existingScore) {
      byId.set(msg.id, {
        ...existing,
        ...msg,
        textBody: msg.textBody || existing.textBody,
        htmlBody: msg.htmlBody || existing.htmlBody,
        snippet: msg.snippet || existing.snippet,
        attachments:
          (msg.attachments?.length || 0) >= (existing.attachments?.length || 0)
            ? msg.attachments
            : existing.attachments,
        icsParts:
          (msg.icsParts?.length || 0) >= (existing.icsParts?.length || 0)
            ? msg.icsParts
            : existing.icsParts,
      });
    } else if (
      (msg.attachments?.length || 0) > 0 &&
      (existing.attachments?.length || 0) === 0
    ) {
      byId.set(msg.id, { ...existing, attachments: msg.attachments });
    }
    if (!existing.threadId && fallbackThreadId) {
      byId.set(msg.id, { ...byId.get(msg.id)!, threadId: fallbackThreadId });
    }
  };

  for (const tm of group.messages) {
    messageMetaById.set(tm.id, {
      timestampMs: tm.timestampMs,
      threadId: tm.threadId,
      isOutgoing: tm.isOutgoing,
      senderName: tm.senderName,
    });
    mergeMsg(tm.message, tm.threadId);
  }

  const allThreads: ThreadSummary[] = [];
  const pushedThreads = new Set<ThreadSummary>();
  const pushThread = (th?: ThreadSummary) => {
    if (!th || pushedThreads.has(th)) return;
    pushedThreads.add(th);
    allThreads.push(th);
  };
  for (const st of group.sourceThreads) {
    pushThread(st);
    pushThread(findCachedThreadForId(cachedThreadsById, st.id));
    pushThread(findCachedThreadForId(cachedThreadsById, st.lastMessage?.threadId));
  }
  for (const tid of collectGroupThreadIds(group)) {
    pushThread(findCachedThreadForId(cachedThreadsById, tid));
  }

  for (const th of allThreads) {
    if (Array.isArray(th.messages)) {
      for (const m of th.messages) mergeMsg(m, th.id);
    }
    if (th.lastMessage) mergeMsg(th.lastMessage, th.id);
  }

  const messages = Array.from(byId.values()).sort(
    (a, b) => (a.internalDate || 0) - (b.internalDate || 0)
  );
  return { messages, messageMetaById };
}

function extractResilientSharedFiles(
  group: PeopleConversationGroup | null,
  cachedThreadsById: Record<string, ThreadSummary>
): { files: PeopleSharedFile[]; hasUnresolvedAttachmentHint: boolean } {
  if (!group) return { files: [], hasUnresolvedAttachmentHint: false };

  const baseFiles = extractPeopleSharedFiles(group);
  const { messages, messageMetaById } = collectRichMessagesForGroup(group, cachedThreadsById);

  const items: PeopleSharedFile[] = [];
  const seenIds = new Set<string>();
  const seenFileSigs = new Set<string>();
  const seenUrls = new Set<string>();

  const pushAttachment = (
    msgId: string,
    threadId: string,
    timestampMs: number,
    att: EmailAttachment,
    htmlBody?: string
  ) => {
    if (!isRealSharedAttachment(att, htmlBody)) return;
    const displayName = normalizeDisplayFilename(att.filename, att.mimeType);
    const nameKey = displayName.trim().toLowerCase();
    const attIdKey = att.attachmentId ? `${msgId}:${att.attachmentId}` : '';
    const fileSig = `${nameKey}|${att.size || 0}`;
    if (attIdKey && seenIds.has(attIdKey)) return;
    if (seenFileSigs.has(fileSig) && (att.size > 0 || nameKey !== 'allegato')) return;
    if (attIdKey) seenIds.add(attIdKey);
    seenFileSigs.add(fileSig);

    const extLabel = inferExtensionFromMime(att.mimeType).toUpperCase();
    const sizeStr = formatPeopleBytes(att.size);
    const subtitle = [extLabel, sizeStr].filter(Boolean).join(' · ') || att.mimeType || 'File';

    items.push({
      key: `att:${msgId}:${att.attachmentId || displayName}:${att.size || 0}`,
      source: 'attachment',
      name: displayName,
      subtitle,
      timestampMs,
      messageId: msgId,
      threadId,
      attachment: { ...att, filename: displayName },
    });
  };

  const htmlBodyByMsgId = new Map<string, string | undefined>();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    htmlBodyByMsgId.set(msg.id, msg.htmlBody);
    const meta = messageMetaById.get(msg.id);
    const threadId = msg.threadId || meta?.threadId || group.lastMessage.threadId;
    const timestampMs = msg.internalDate || meta?.timestampMs || group.lastTimestampMs;

    const msgAttachments: EmailAttachment[] = [
      ...(Array.isArray(msg.attachments) ? msg.attachments : []),
      ...extractNestedPayloadAttachments(msg),
    ];
    for (const att of msgAttachments) {
      pushAttachment(msg.id, threadId, timestampMs, att, msg.htmlBody);
    }

    const wsLinks = extractWorkspaceDocLinksFromMessage(msg.htmlBody, msg.textBody);
    for (const link of wsLinks) {
      const urlKey = (link.originalUrl || link.key || '').trim().toLowerCase();
      if (!urlKey || seenUrls.has(urlKey)) continue;
      seenUrls.add(urlKey);
      items.push({
        key: `ws:${link.key}`,
        source: 'workspace',
        name: link.label || WORKSPACE_EMBED_META[link.kind].name,
        subtitle: WORKSPACE_EMBED_META[link.kind].name,
        timestampMs,
        messageId: msg.id,
        threadId,
        workspaceLink: link,
      });
    }
  }

  // Also scan attachments directly exposed on PeopleTimelineMessage entries
  for (let i = group.messages.length - 1; i >= 0; i -= 1) {
    const tm = group.messages[i];
    if (!Array.isArray(tm.attachments) || tm.attachments.length === 0) continue;
    const tmHtml = htmlBodyByMsgId.get(tm.id) ?? tm.message?.htmlBody;
    for (const att of tm.attachments) {
      pushAttachment(tm.id, tm.threadId, tm.timestampMs, att, tmHtml);
    }
  }

  for (const bf of baseFiles) {
    if (bf.source === 'workspace' && bf.workspaceLink) {
      const urlKey = (bf.workspaceLink.originalUrl || bf.key).trim().toLowerCase();
      if (!seenUrls.has(urlKey)) {
        seenUrls.add(urlKey);
        items.push(bf);
      }
    } else if (bf.attachment) {
      pushAttachment(
        bf.messageId,
        bf.threadId,
        bf.timestampMs,
        bf.attachment,
        htmlBodyByMsgId.get(bf.messageId)
      );
    }
  }

  const sorted = items.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0)).slice(0, 24);
  const candidateIds = collectGroupThreadIds(group);
  const hasAnyAttachmentHint =
    group.sourceThreads.some((th) => {
      const cached =
        findCachedThreadForId(cachedThreadsById, th.id) ||
        findCachedThreadForId(cachedThreadsById, th.lastMessage?.threadId);
      return (
        Boolean(th.hasAttachments) ||
        Boolean(cached?.hasAttachments) ||
        countThreadAttachments(th) > 0 ||
        countThreadAttachments(cached) > 0
      );
    }) ||
    candidateIds.some((tid) => {
      const cached = findCachedThreadForId(cachedThreadsById, tid);
      return Boolean(cached?.hasAttachments) || countThreadAttachments(cached) > 0;
    }) ||
    group.messages.some(
      (tm) =>
        (Array.isArray(tm.attachments) && tm.attachments.length > 0) ||
        (Array.isArray(tm.message?.attachments) && tm.message.attachments.length > 0)
    ) ||
    messages.some(
      (msg) =>
        (Array.isArray(msg.attachments) && msg.attachments.length > 0) ||
        extractNestedPayloadAttachments(msg).length > 0
    );

  const hasUnresolvedAttachmentHint = sorted.length === 0 && hasAnyAttachmentHint;

  return { files: sorted, hasUnresolvedAttachmentHint };
}

function normalizeMessageTextForInsights(msg: ParsedMessage): string {
  const parts: string[] = [];
  if (msg.textBody?.trim()) {
    parts.push(msg.textBody);
  }
  if (msg.htmlBody?.trim()) {
    const stripped = msg.htmlBody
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
      .replace(/&#39;/gi, "'");
    if (!msg.textBody?.trim() || stripped.trim().length > msg.textBody.trim().length * 1.15) {
      parts.push(stripped);
    }
  }
  if (parts.length === 0 && msg.snippet?.trim()) {
    parts.push(msg.snippet);
  }
  if (parts.length === 0 && msg.subject?.trim()) {
    parts.push(msg.subject);
  }
  return parts
    .join('\n')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const RESILIENT_AGREEMENT_RE =
  /\b(confermo|confermato|confermiamo|resta confermato|accordo|d'accordo|d'intesa|accordato|approvato|approviamo|preventivo approvato|ok per|va bene per|perfetto per|provvedo|provvediamo|provvederemo|ci occupiamo|mi impegno|ci impegniamo|ti invio|le invio|ti mando|ti trasmetto|in allegato|allego|invier[oò]|inviamo entro|mando entro|garantiamo|procediamo|procedo con|ricevuto e confermato|pagamento concordato|fattura emessa|confirmed|agreed|approved|will send|we commit)\b/i;

const RESILIENT_DEADLINE_RE =
  /\b(entro il|entro la|entro domani|entro oggi|entro luned[iì]|entro marted[iì]|entro mercoled[iì]|entro gioved[iì]|entro venerd[iì]|entro fine settimana|entro fine mese|entro fine anno|scadenza|scade il|scade domani|previst[ao] per|consegna prevista|termine ultimo|proroga|non oltre il|prima del|da inviare entro|due by|deadline)\b/i;

const RESILIENT_APPOINTMENT_RE =
  /\b(riunione|appuntamento|incontro|videocall|videochiamata|chiamata|call|meet\.google\.com|google meet|zoom|teams|sentiamoci|ci sentiamo|ci vediamo|fissiamo|fissato per|in presenza|sopralluogo|visita|webinar|calendar|meeting|ore\s+\d{1,2}[:.]\d{2})\b/i;

const RESILIENT_DATE_HINT_RE =
  /\b(\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?|\d{1,2}\s+(?:gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)[a-z]*|\d{1,2}[:.]\d{2})\b/i;

function parseIcsAppointments(msg: ParsedMessage, sourceLabel: string, fallbackThreadId: string): PeopleDerivedInsightItem[] {
  const out: PeopleDerivedInsightItem[] = [];
  if (!Array.isArray(msg.icsParts) || msg.icsParts.length === 0) return out;
  msg.icsParts.forEach((rawIcs, idx) => {
    if (!rawIcs) return;
    const summary = rawIcs.match(/^SUMMARY(?:;[^:]*)?:(.+)$/im)?.[1]?.trim();
    const dtStartRaw = rawIcs.match(/^DTSTART(?:;[^:]*)?:(.+)$/im)?.[1]?.trim();
    if (!summary && !dtStartRaw) return;
    let dateHint: string | undefined;
    if (dtStartRaw) {
      const m = dtStartRaw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
      if (m) {
        dateHint = m[4]
          ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`
          : `${m[3]}/${m[2]}/${m[1]}`;
      }
    }
    out.push({
      id: `ics-${msg.id}-${idx}`,
      category: 'appointment',
      text: summary || 'Invito calendario (.ics)',
      dateHint,
      threadId: msg.threadId || fallbackThreadId,
      timestampMs: msg.internalDate || 0,
      sourceLabel: `Invito .ics · ${sourceLabel}`,
    });
  });
  return out;
}

function extractResilientContextInsights(params: {
  group: PeopleConversationGroup | null;
  cachedThreadsById: Record<string, ThreadSummary>;
  userEmail: string;
  contacts: WorkspaceContact[];
  followUps: FollowUpItem[];
}) {
  const { group, cachedThreadsById, userEmail, contacts, followUps } = params;
  const base = derivePeopleContextInsights({ group, userEmail, contacts, followUps });
  if (!group) return base;

  const agreements = [...base.agreements];
  const deadlines = [...base.deadlines];
  const appointments = [...base.appointments];
  const seen = new Set<string>();

  for (const list of [agreements, deadlines, appointments]) {
    for (const item of list) {
      seen.add(`${item.category}:${item.text.toLowerCase().replace(/\s+/g, ' ').slice(0, 72)}`);
    }
  }

  const pushUnique = (target: PeopleDerivedInsightItem[], item: PeopleDerivedInsightItem, limit = 8) => {
    const key = `${item.category}:${item.text.toLowerCase().replace(/\s+/g, ' ').slice(0, 72)}`;
    if (seen.has(key) || target.length >= limit) return;
    seen.add(key);
    target.push(item);
  };

  const { messages, messageMetaById } = collectRichMessagesForGroup(group, cachedThreadsById);
  const selfNorm = (userEmail || '').trim().toLowerCase();

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    const meta = messageMetaById.get(msg.id);
    const threadId = msg.threadId || meta?.threadId || group.lastMessage.threadId;
    const isOutgoing =
      meta?.isOutgoing ??
      Boolean(
        (selfNorm && (msg.fromEmail || '').trim().toLowerCase() === selfNorm) ||
          msg.labelIds?.includes('SENT')
      );
    const sourceLabel = isOutgoing
      ? 'Tu'
      : meta?.senderName?.split(' ')[0] || msg.fromName?.split(' ')[0] || 'Email';

    for (const icsItem of parseIcsAppointments(msg, sourceLabel, threadId)) {
      pushUnique(appointments, icsItem, 8);
    }

    const fullText = normalizeMessageTextForInsights(msg);
    if (!fullText) continue;

    const sentences = fullText
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.replace(/^>+\s*/, '').replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 14 && s.length <= 260);

    for (let sIdx = 0; sIdx < sentences.length; sIdx += 1) {
      const sentence = sentences[sIdx];
      const dateHint = sentence.match(RESILIENT_DATE_HINT_RE)?.[1];
      if (RESILIENT_APPOINTMENT_RE.test(sentence)) {
        pushUnique(
          appointments,
          {
            id: `res-app-${msg.id}-${sIdx}`,
            category: 'appointment',
            text: sentence,
            dateHint,
            threadId,
            timestampMs: msg.internalDate || meta?.timestampMs || 0,
            sourceLabel,
          },
          8
        );
      }
      if (RESILIENT_DEADLINE_RE.test(sentence)) {
        pushUnique(
          deadlines,
          {
            id: `res-due-${msg.id}-${sIdx}`,
            category: 'deadline',
            text: sentence,
            dateHint,
            threadId,
            timestampMs: msg.internalDate || meta?.timestampMs || 0,
            sourceLabel,
          },
          8
        );
      }
      if (RESILIENT_AGREEMENT_RE.test(sentence)) {
        pushUnique(
          agreements,
          {
            id: `res-agr-${msg.id}-${sIdx}`,
            category: 'agreement',
            text: sentence,
            dateHint,
            threadId,
            timestampMs: msg.internalDate || meta?.timestampMs || 0,
            sourceLabel,
          },
          8
        );
      }
    }
  }

  return {
    agreements: agreements.slice(0, 8),
    deadlines: deadlines.slice(0, 8),
    appointments: appointments.slice(0, 8),
    cachedRecap: base.cachedRecap,
  };
}

const READ_TICK_CLASS = 'text-[#0284C7]! dark:text-[#38BDF8]! [&>svg]:stroke-current';

function hasRecipientReplyInMessageToList(
  th: ThreadSummary | undefined | null,
  selfEmail: string
): boolean {
  const toList = th?.messageToList;
  if (!Array.isArray(toList) || toList.length <= 1) return false;
  const selfNorm = (selfEmail || '').trim().toLowerCase();
  if (!selfNorm) return false;
  let seenOutbound = false;
  for (const entry of toList) {
    const entryEmail = (entry?.fromEmail || '').trim().toLowerCase();
    if (!entryEmail) continue;
    if (entryEmail === selfNorm) {
      seenOutbound = true;
    } else if (seenOutbound && !isDsnBounceSender(entryEmail)) {
      return true;
    }
  }
  return false;
}

function resolvePeopleOutboundTick(params: {
  timelineMsg: PeopleTimelineMessage;
  group: PeopleConversationGroup;
  cachedThreadsById: Record<string, ThreadSummary>;
  userEmail: string;
  followUps: FollowUpItem[];
}): MessageTickResult | null {
  const { timelineMsg, group, cachedThreadsById, userEmail, followUps } = params;
  if (!timelineMsg.isOutgoing) return null;

  const rawThreadId = timelineMsg.threadId;
  const normThreadId = normalizePeopleThreadId(rawThreadId);
  const selfNorm = (userEmail || '').trim().toLowerCase();

  // Merge available local messages for this thread (timeline + sourceThreads + passive IndexedDB cache)
  const msgById = new Map<string, ParsedMessage>();
  const upsertMsg = (msg: ParsedMessage | undefined | null, fallbackTs = 0) => {
    if (!msg?.id) return;
    const normalized: ParsedMessage =
      msg.internalDate > 0 || fallbackTs <= 0
        ? msg
        : { ...msg, internalDate: fallbackTs };
    const existing = msgById.get(normalized.id);
    if (!existing) {
      msgById.set(normalized.id, normalized);
      return;
    }
    const existingScore =
      (existing.internalDate > 0 ? 1 : 0) +
      (existing.labelIds?.length || 0) +
      (existing.snippet?.length || 0) +
      (existing.subject?.length || 0);
    const nextScore =
      (normalized.internalDate > 0 ? 1 : 0) +
      (normalized.labelIds?.length || 0) +
      (normalized.snippet?.length || 0) +
      (normalized.subject?.length || 0);
    if (nextScore >= existingScore) {
      msgById.set(normalized.id, {
        ...existing,
        ...normalized,
        internalDate: Math.max(existing.internalDate || 0, normalized.internalDate || 0),
        subject: normalized.subject || existing.subject,
        snippet: normalized.snippet || existing.snippet,
        labelIds:
          (normalized.labelIds?.length || 0) >= (existing.labelIds?.length || 0)
            ? normalized.labelIds
            : existing.labelIds,
      });
    }
  };

  for (const item of group.messages) {
    if (normalizePeopleThreadId(item.threadId) === normThreadId) {
      upsertMsg(item.message, item.timestampMs);
    }
  }
  const sourceThread = group.sourceThreads.find(
    (t) =>
      normalizePeopleThreadId(t.id) === normThreadId ||
      normalizePeopleThreadId(t.lastMessage?.threadId) === normThreadId
  );
  const cachedThread =
    findCachedThreadForId(cachedThreadsById, normThreadId) ||
    findCachedThreadForId(cachedThreadsById, sourceThread?.id);
  for (const th of [sourceThread, cachedThread]) {
    if (!th) continue;
    if (Array.isArray(th.messages)) {
      for (const m of th.messages) upsertMsg(m);
    }
    if (th.lastMessage) upsertMsg(th.lastMessage);
  }
  upsertMsg(timelineMsg.message, timelineMsg.timestampMs);

  const threadMessages = Array.from(msgById.values()).sort(
    (a, b) => (a.internalDate || 0) - (b.internalDate || 0)
  );
  const targetMsg = msgById.get(timelineMsg.id) || {
    ...timelineMsg.message,
    internalDate: timelineMsg.message.internalDate || timelineMsg.timestampMs || 0,
  };

  const outbounds = threadMessages.filter((m) => {
    const labels = m.labelIds || [];
    if (m.isDraft || labels.includes('DRAFT')) return false;
    const fromNorm = (m.fromEmail || '').trim().toLowerCase();
    return labels.includes('SENT') || (Boolean(selfNorm) && fromNorm === selfNorm);
  });
  const latestOutbound = outbounds[outbounds.length - 1];
  const isLatestOutboundInThread =
    !latestOutbound || latestOutbound.id === targetMsg.id;

  const followUp =
    followUps.find(
      (f) =>
        normalizePeopleThreadId(f.threadId) === normThreadId && f.status === 'replied'
    ) ||
    followUps.find((f) => normalizePeopleThreadId(f.threadId) === normThreadId) ||
    null;
  const lifecycle =
    group.linkedLifecycles.find(
      (lc) =>
        (caseMatchesThreadId(lc, normThreadId) || caseMatchesThreadId(lc, rawThreadId)) &&
        lc.replyStatus === 'replied'
    ) ||
    group.linkedLifecycles.find(
      (lc) => caseMatchesThreadId(lc, normThreadId) || caseMatchesThreadId(lc, rawThreadId)
    ) ||
    null;

  const primaryTick = computeEmailMessageTickState({
    msg: targetMsg,
    threadMessages,
    userEmail,
    followUp,
    lifecycle,
    isLatestOutboundInThread,
  });

  if (primaryTick && (primaryTick.state === 'read' || primaryTick.state === 'failed')) {
    return primaryTick;
  }

  // Additional local thread-level read confirmations (consistent with MailView / MessageStatusTicks)
  if (isLatestOutboundInThread) {
    for (const th of [cachedThread, sourceThread]) {
      if (!th) continue;
      const rowTick = computeThreadRowTickState({
        thread: th,
        activeFolder: 'SENT',
        userEmail,
        followUp,
        lifecycle,
      });
      if (rowTick && (rowTick.state === 'read' || rowTick.state === 'failed')) {
        return rowTick;
      }
      // Also check messageToList directly even when `messages` has partial hydrated items
      if (hasRecipientReplyInMessageToList(th, userEmail)) {
        return {
          state: 'read',
          tooltip: 'Consegnata e letta dal destinatario (risposta rilevata nel thread)',
        };
      }
      if (
        isReadReceiptMessageSummary(
          th.lastMessage?.subject || '',
          th.snippet || th.lastMessage?.snippet || ''
        )
      ) {
        return {
          state: 'read',
          tooltip: 'Conferma di lettura rilevata nel thread',
        };
      }
    }

    // Check if any message in the same thread carries a read receipt (MDN)
    if (
      threadMessages.some(
        (m) =>
          m.id !== targetMsg.id &&
          isReadReceiptMessageSummary(m.subject || '', m.snippet || '')
      )
    ) {
      return {
        state: 'read',
        tooltip: 'Conferma di lettura (MDN) rilevata nel thread',
      };
    }
  }

  return primaryTick;
}

const PROJECT_ITEM_KIND_LABELS: Record<ProjectItemKind, string> = {
  note: 'Nota',
  task: 'Attività',
  drive: 'Drive',
  attachment: 'Allegato',
  thread: 'Email',
  contact: 'Contatto',
  calendar: 'Evento',
};

interface InlineLifecycleCardProps {
  lc: ZenoEmailLifecycle;
  onOpenLifecycleCase?: (caseId: string) => void;
}

const InlineLifecycleCard: React.FC<InlineLifecycleCardProps> = ({
  lc,
  onOpenLifecycleCase,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [optimistic, setOptimistic] = useState<{
    subject: string;
    projectRef: string;
    suggestedAction: string;
    notes: string;
  } | null>(null);
  const [draftSubject, setDraftSubject] = useState(lc.subject || '');
  const [draftRef, setDraftRef] = useState(lc.projectRef || '');
  const [draftAction, setDraftAction] = useState(lc.suggestedAction || '');
  const [draftNotes, setDraftNotes] = useState(lc.notes || '');
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsStatus, setDetailsStatus] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [items, setItems] = useState<ZenoProjectItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemDraftTitle, setItemDraftTitle] = useState('');
  const [itemDraftNotes, setItemDraftNotes] = useState('');
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [itemError, setItemError] = useState<string | null>(null);

  const effectiveSubject = optimistic?.subject ?? lc.subject;
  const effectiveRef = optimistic?.projectRef ?? lc.projectRef;
  const effectiveAction = optimistic?.suggestedAction ?? lc.suggestedAction;
  const effectiveNotes = optimistic?.notes ?? lc.notes;

  useEffect(() => {
    setOptimistic(null);
    setDraftSubject(lc.subject || '');
    setDraftRef(lc.projectRef || '');
    setDraftAction(lc.suggestedAction || '');
    setDraftNotes(lc.notes || '');
    setDetailsStatus(null);
  }, [lc.id, lc.subject, lc.projectRef, lc.suggestedAction, lc.notes]);

  useEffect(() => {
    if (!expanded) return;
    let active = true;
    setItemsLoading(true);
    setItemError(null);
    const unsub = subscribeProjectItems(
      lc.id,
      (nextItems) => {
        if (!active) return;
        setItems(nextItems);
        setItemsLoading(false);
      },
      () => {
        if (!active) return;
        setItemsLoading(false);
        setItemError('Impossibile leggere le voci salvate di questo record.');
      },
      Boolean(lc.isSharedRecord)
    );
    return () => {
      active = false;
      unsub();
    };
  }, [expanded, lc.id, lc.isSharedRecord]);

  const isDetailsDirty =
    draftSubject.trim() !== (effectiveSubject || '').trim() ||
    draftRef.trim() !== (effectiveRef || '').trim() ||
    draftAction.trim() !== (effectiveAction || '').trim() ||
    draftNotes.trim() !== (effectiveNotes || '').trim();

  const handleSaveDetails = async () => {
    if (lc.isClosed || savingDetails) return;
    const nextSubject = draftSubject.trim() || effectiveSubject || lc.templateName || 'Progetto';
    const nextRef = draftRef.trim();
    const nextAction = draftAction.trim();
    const nextNotes = draftNotes.trim();
    setSavingDetails(true);
    setDetailsStatus(null);
    try {
      await updateLifecycleDetails(lc, {
        subject: nextSubject,
        projectRef: nextRef,
        suggestedAction: nextAction,
        notes: nextNotes,
      });
      setOptimistic({
        subject: nextSubject,
        projectRef: nextRef,
        suggestedAction: nextAction,
        notes: nextNotes,
      });
      setDraftSubject(nextSubject);
      setDraftRef(nextRef);
      setDraftAction(nextAction);
      setDraftNotes(nextNotes);
      setDetailsStatus({ kind: 'ok', text: 'Modifiche salvate.' });
    } catch (err) {
      setDetailsStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Errore durante il salvataggio.',
      });
    } finally {
      setSavingDetails(false);
    }
  };

  const handleStartEditItem = (item: ZenoProjectItem) => {
    setEditingItemId(item.id);
    setItemDraftTitle(item.title || '');
    setItemDraftNotes(item.notes || '');
    setItemError(null);
  };

  const handleSaveItem = async (item: ZenoProjectItem) => {
    if (lc.isClosed || savingItemId) return;
    const nextTitle = itemDraftTitle.trim() || item.title;
    const nextNotes = itemDraftNotes.trim();
    setSavingItemId(item.id);
    setItemError(null);
    try {
      await updateProjectItem(lc, item, {
        title: nextTitle,
        notes: nextNotes,
      });
      setItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? { ...entry, title: nextTitle, notes: nextNotes, updatedAtMs: Date.now() }
            : entry
        )
      );
      setEditingItemId(null);
    } catch (err) {
      setItemError(
        err instanceof Error ? err.message : 'Errore durante il salvataggio della voce.'
      );
    } finally {
      setSavingItemId(null);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50 dark:border-slate-700/70 dark:bg-slate-800/60">
      <div className="flex items-start justify-between gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-w-0 flex-1 text-left"
          title={
            expanded
              ? 'Comprimi modifica progetto / lifecycle'
              : 'Espandi per modificare descrizione e voci salvate'
          }
        >
          <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            {effectiveRef || effectiveSubject || lc.templateName}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${formatStageDotColor(lc.stageColor)}`}
            />
            <span>{lc.stageLabel || 'Attivo'}</span>
            {lc.isClosed && <span>· Chiuso</span>}
          </p>
          {!expanded && effectiveNotes && (
            <p className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
              {effectiveNotes}
            </p>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-[#0F6CBD] dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
            aria-label={expanded ? 'Chiudi modifica' : 'Modifica descrizione e voci'}
            title={expanded ? 'Chiudi modifica' : 'Modifica descrizione e voci'}
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <Pencil className="h-3 w-3" />}
          </button>
          {onOpenLifecycleCase && (
            <button
              type="button"
              onClick={() => onOpenLifecycleCase(lc.id)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              aria-label="Apri scheda completa"
              title="Apri scheda completa"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="space-y-2.5 border-t border-slate-200/80 px-2.5 py-2.5 dark:border-slate-700/70">
          {lc.isClosed && (
            <p className="rounded-md bg-amber-50 px-2 py-1 text-[10.5px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Scheda chiusa: riaprila dalla vista completa per abilitare il salvataggio delle
              modifiche.
            </p>
          )}

          <div className="space-y-1.5">
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                Titolo
              </label>
              <input
                type="text"
                maxLength={240}
                disabled={lc.isClosed || savingDetails}
                value={draftSubject}
                onChange={(e) => {
                  setDraftSubject(e.target.value);
                  if (detailsStatus) setDetailsStatus(null);
                }}
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-[#479EF5]"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Rif. progetto
                </label>
                <input
                  type="text"
                  maxLength={120}
                  disabled={lc.isClosed || savingDetails}
                  value={draftRef}
                  onChange={(e) => {
                    setDraftRef(e.target.value);
                    if (detailsStatus) setDetailsStatus(null);
                  }}
                  placeholder="PRJ-2026"
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-[#479EF5]"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  Azione prevista
                </label>
                <input
                  type="text"
                  maxLength={240}
                  disabled={lc.isClosed || savingDetails}
                  value={draftAction}
                  onChange={(e) => {
                    setDraftAction(e.target.value);
                    if (detailsStatus) setDetailsStatus(null);
                  }}
                  placeholder="Prossimo passo..."
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-[#479EF5]"
                />
              </div>
            </div>

            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                Descrizione / Note
              </label>
              <textarea
                rows={3}
                maxLength={4000}
                disabled={lc.isClosed || savingDetails}
                value={draftNotes}
                onChange={(e) => {
                  setDraftNotes(e.target.value);
                  if (detailsStatus) setDetailsStatus(null);
                }}
                placeholder="Descrizione, accordi e note operative..."
                className="w-full resize-y rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-[#479EF5]"
              />
            </div>
          </div>

          {detailsStatus && (
            <p
              className={`text-[10.5px] font-medium ${
                detailsStatus.kind === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {detailsStatus.text}
            </p>
          )}

          {!lc.isClosed && (
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDraftSubject(effectiveSubject || '');
                  setDraftRef(effectiveRef || '');
                  setDraftAction(effectiveAction || '');
                  setDraftNotes(effectiveNotes || '');
                  setDetailsStatus(null);
                  setExpanded(false);
                }}
                className="rounded-md px-2 py-1 text-[10.5px] font-semibold text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-700"
              >
                Chiudi
              </button>
              <button
                type="button"
                disabled={!isDetailsDirty || savingDetails}
                onClick={() => void handleSaveDetails()}
                className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-[#0D5CA3] disabled:opacity-45 dark:bg-[#479EF5] dark:text-slate-950"
              >
                {savingDetails ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Save className="h-3 w-3" />
                )}
                <span>Salva</span>
              </button>
            </div>
          )}

          {/* Saved entries (voci) inside the Project / Lifecycle */}
          <div className="space-y-1.5 border-t border-slate-200/70 pt-2 dark:border-slate-700/60">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Voci salvate
              </span>
              {items.length > 0 && (
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  {items.length}
                </span>
              )}
            </div>

            {itemsLoading ? (
              <p className="flex items-center gap-1.5 text-[10.5px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Caricamento voci…</span>
              </p>
            ) : items.length === 0 ? (
              <p className="text-[10.5px] text-slate-400 dark:text-slate-500">
                Nessuna voce salvata in questo record.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {items.map((item) => {
                  const isEditingThis = editingItemId === item.id;
                  const isSavingThis = savingItemId === item.id;
                  return (
                    <li
                      key={item.id}
                      className="rounded-md border border-slate-200/70 bg-white px-2 py-1.5 dark:border-slate-700/60 dark:bg-slate-900/70"
                    >
                      {isEditingThis ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            maxLength={240}
                            disabled={lc.isClosed || isSavingThis}
                            value={itemDraftTitle}
                            onChange={(e) => setItemDraftTitle(e.target.value)}
                            placeholder="Titolo voce"
                            className="w-full rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <textarea
                            rows={2}
                            maxLength={2000}
                            disabled={lc.isClosed || isSavingThis}
                            value={itemDraftNotes}
                            onChange={(e) => setItemDraftNotes(e.target.value)}
                            placeholder="Descrizione o note della voce..."
                            className="w-full resize-y rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingItemId(null)}
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                              Annulla
                            </button>
                            <button
                              type="button"
                              disabled={lc.isClosed || isSavingThis}
                              onClick={() => void handleSaveItem(item)}
                              className="inline-flex items-center gap-1 rounded bg-[#0F6CBD] px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-[#0D5CA3] disabled:opacity-50 dark:bg-[#479EF5] dark:text-slate-950"
                            >
                              {isSavingThis && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                              <span>Salva voce</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-medium text-slate-800 dark:text-slate-100">
                              <span className="mr-1 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-semibold uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                {PROJECT_ITEM_KIND_LABELS[item.kind] || item.kind}
                              </span>
                              {item.title}
                            </p>
                            {item.notes && (
                              <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500 dark:text-slate-400">
                                {item.notes}
                              </p>
                            )}
                          </div>
                          {!lc.isClosed && (
                            <button
                              type="button"
                              onClick={() => handleStartEditItem(item)}
                              className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-[#0F6CBD] dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
                              aria-label="Modifica voce"
                              title="Modifica titolo e descrizione voce"
                            >
                              <Pencil className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {itemError && (
              <p className="text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                {itemError}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const PeopleView: React.FC<PeopleViewProps> = ({
  isMobile = false,
  threads,
  userEmail,
  selfPhotoUrl,
  contacts,
  lifecycles,
  followUps,
  collabDrafts,
  presenceByEmail,
  onSendInlineReply,
  onComposeReply,
  onOpenCollabDraft,
  onOpenLifecycleCase,
  onStartChat,
  onDownloadAttachment,
  onSetThreadsReadState,
  onOpenThreadInStandardView,
}) => {
  const [filterTab, setFilterTab] = useState<PeopleUiFilterTab>('all');
  const [sortMode, setSortMode] = useState<PeopleSortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const [replyMode, setReplyMode] = useState<'reply' | 'replyAll'>('reply');
  const [composerText, setComposerText] = useState('');
  const [showInlineCcFields, setShowInlineCcFields] = useState(false);
  const [inlineCc, setInlineCc] = useState('');
  const [inlineBcc, setInlineBcc] = useState('');
  const [sendingInline, setSendingInline] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [readBusyGroupKey, setReadBusyGroupKey] = useState<string | null>(null);
  const [readActionError, setReadActionError] = useState<string | null>(null);
  const [optimisticReadOverrides, setOptimisticReadOverrides] = useState<Record<string, boolean>>({});
  const [collabToggleOn, setCollabToggleOn] = useState(false);
  const [contextPanelOpen, setContextPanelOpen] = useState(!isMobile);
  const [textFocusMode, setTextFocusMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'timeline' | 'context'>('list');
  const [groupTransitionNotice, setGroupTransitionNotice] = useState<{
    threadId: string;
    targetGroupKey: string;
    displayName: string;
    addedEmails: string[];
  } | null>(null);
  const [cachedThreadsById, setCachedThreadsById] = useState<Record<string, ThreadSummary>>({});

  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevThreadKindRef = useRef<
    Map<string, { kind: 'person' | 'group'; groupKey: string; displayName: string }>
  >(new Map());

  // Pure in-memory grouping over the already loaded threads array (zero network/Firestore calls)
  const allGroups = useMemo(
    () =>
      buildPeopleConversationGroups({
        threads,
        userEmail,
        contacts,
        lifecycles,
        collabDrafts,
      }),
    [threads, userEmail, contacts, lifecycles, collabDrafts]
  );

  const tabCounts = useMemo(
    () => ({
      all: allGroups.length,
      people: allGroups.filter((g) => g.kind === 'person').length,
      groups: allGroups.filter((g) => g.kind === 'group').length,
      projects: allGroups.filter((g) => g.linkedLifecycles.length > 0).length,
    }),
    [allGroups]
  );

  const visibleGroups = useMemo(() => {
    if (filterTab === 'all') {
      const q = searchQuery.trim().toLowerCase();
      const filtered = q
        ? allGroups.filter((g) => g.searchText.includes(q))
        : allGroups;
      if (sortMode === 'alpha') {
        return [...filtered].sort((a, b) =>
          a.displayName.localeCompare(b.displayName, 'it', { sensitivity: 'base' })
        );
      }
      return [...filtered].sort((a, b) => (b.lastTimestampMs || 0) - (a.lastTimestampMs || 0));
    }
    return filterAndSortPeopleGroups(allGroups, filterTab, sortMode, searchQuery);
  }, [allGroups, filterTab, sortMode, searchQuery]);

  // Keep selected group valid when switching filters or reloading threads in memory
  useEffect(() => {
    if (visibleGroups.length === 0) {
      setSelectedGroupKey(null);
      return;
    }
    if (!selectedGroupKey || !visibleGroups.some((g) => g.groupKey === selectedGroupKey)) {
      setSelectedGroupKey(visibleGroups[0].groupKey);
    }
  }, [visibleGroups, selectedGroupKey]);

  const selectedGroup: PeopleConversationGroup | null = useMemo(
    () => visibleGroups.find((g) => g.groupKey === selectedGroupKey) || null,
    [visibleGroups, selectedGroupKey]
  );

  // Reset transient composer state when switching active conversation
  useEffect(() => {
    setComposerText('');
    setInlineCc('');
    setInlineBcc('');
    setShowInlineCcFields(false);
    setInlineError(null);
    setReadActionError(null);
    setCollabToggleOn(false);
    // Default to replyAll only if latest message in a group has multiple recipients
    if (selectedGroup && selectedGroup.kind === 'group') {
      const last = selectedGroup.lastMessage;
      const hasMulti = last.ccList.length > 0 || last.toList.length > 1;
      setReplyMode(hasMulti ? 'replyAll' : 'reply');
    } else {
      setReplyMode('reply');
    }
  }, [selectedGroupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Detect live transition when a 1-to-1 thread moves from Persone to Gruppi (e.g. CC added)
  useEffect(() => {
    const prevMap = prevThreadKindRef.current;
    const nextMap = new Map<
      string,
      { kind: 'person' | 'group'; groupKey: string; displayName: string }
    >();
    let detected: {
      threadId: string;
      targetGroupKey: string;
      displayName: string;
      addedEmails: string[];
    } | null = null;

    for (const g of allGroups) {
      for (const tid of g.threadIds) {
        const prev = prevMap.get(tid);
        if (prev && prev.kind === 'person' && g.kind === 'group') {
          detected = {
            threadId: tid,
            targetGroupKey: g.groupKey,
            displayName: g.displayName,
            addedEmails: g.addedParticipantEmails,
          };
        }
        nextMap.set(tid, {
          kind: g.kind,
          groupKey: g.groupKey,
          displayName: g.displayName,
        });
      }
    }

    prevThreadKindRef.current = nextMap;
    if (detected) {
      setGroupTransitionNotice(detected);
    }
  }, [allGroups]);

  // Scroll smoothly to bottom of timeline when conversation changes
  useEffect(() => {
    if (!selectedGroup) return;
    const raf = window.requestAnimationFrame(() => {
      timelineEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [selectedGroup?.groupKey]);

  const selectedThreadIdsKey = useMemo(
    () => (selectedGroup ? collectGroupThreadIds(selectedGroup).sort().join('|') : ''),
    [selectedGroup]
  );

  // Read-only IndexedDB lookup (threads + folders stores) followed by targeted single-thread
  // on-demand hydration ONLY for unresolved `hasAttachments: true` threads of the active conversation.
  useEffect(() => {
    if (!selectedGroup) return;
    const allIds = collectGroupThreadIds(selectedGroup);
    if (allIds.length === 0) return;
    const accountKey = (userEmail || 'default').trim().toLowerCase();
    let active = true;

    const mergeFoundThreads = (entries: Array<readonly [string, ThreadSummary]>) => {
      if (!active || entries.length === 0) return;
      setCachedThreadsById((prev) => {
        const next = { ...prev };
        let changed = false;
        const mergeKey = (key: string, thread: ThreadSummary) => {
          const normKey = normalizePeopleThreadId(key);
          if (!normKey) return;
          const prevThread = next[normKey];
          const prevRichness =
            (prevThread?.messages?.length || 0) * 100 +
            countThreadAttachments(prevThread) * 10 +
            (prevThread?.hasAttachments ? 1 : 0);
          const nextRichness =
            (thread.messages?.length || 0) * 100 +
            countThreadAttachments(thread) * 10 +
            (thread.hasAttachments ? 1 : 0);
          if (!prevThread || nextRichness > prevRichness) {
            next[normKey] = thread;
            changed = true;
          }
        };
        for (const [tid, thread] of entries) {
          mergeKey(tid, thread);
          if (thread.id && thread.id !== tid) mergeKey(thread.id, thread);
        }
        return changed ? next : prev;
      });
    };

    const runHydration = async () => {
      const idsToCheck = allIds.filter((tid) => {
        const existing = findCachedThreadForId(cachedThreadsById, tid);
        return !existing || !threadHasRichAttachments(existing);
      });
      if (idsToCheck.length === 0) return;

      const localEntries = await Promise.all(
        idsToCheck.map(async (tid) => {
          let cached = await getCachedThread(accountKey, tid).catch(() => null);
          if (!cached && accountKey !== 'default') {
            cached = await getCachedThread('default', tid).catch(() => null);
          }
          if (!cached || !threadHasRichAttachments(cached)) {
            const scanned = await findThreadInLocalMailCache(accountKey, tid).catch(() => null);
            if (
              scanned &&
              (!cached ||
                (scanned.messages?.length || 0) > (cached.messages?.length || 0) ||
                countThreadAttachments(scanned) > countThreadAttachments(cached))
            ) {
              cached = scanned;
            }
          }
          return [tid, cached] as const;
        })
      );
      if (!active) return;

      const foundLocal = localEntries.filter(
        (e): e is readonly [string, ThreadSummary] => Boolean(e[1])
      );
      mergeFoundThreads(foundLocal);

      const localById = new Map<string, ThreadSummary>(foundLocal);
      const sourceById = new Map<string, ThreadSummary>();
      for (const st of selectedGroup.sourceThreads) {
        const normSt = normalizePeopleThreadId(st.id);
        if (normSt) sourceById.set(normSt, st);
      }

      // Targeted on-demand fetch ONLY for threads of THIS selected conversation that flag
      // `hasAttachments: true` yet still lack hydrated `messages`/attachment metadata locally (max 4).
      const unresolvedAttIds = allIds
        .filter((tid) => {
          const st = sourceById.get(tid);
          const local = localById.get(tid) || findCachedThreadForId(cachedThreadsById, tid);
          const flagsAttachments = Boolean(st?.hasAttachments) || Boolean(local?.hasAttachments);
          if (!flagsAttachments) return false;
          const hasDetails =
            countThreadAttachments(st) > 0 ||
            countThreadAttachments(local) > 0 ||
            (local?.messages?.length || 0) > 0 ||
            (st?.messages?.length || 0) > 0;
          if (hasDetails) return false;
          const attemptKey = `${accountKey}::${tid}`;
          return !PEOPLE_HYDRATED_ATT_ATTEMPTS.has(attemptKey);
        })
        .slice(0, 4);

      if (unresolvedAttIds.length === 0) return;

      const token = await getAccessToken().catch(() => null);
      if (!active || !token) return;

      for (const tid of unresolvedAttIds) {
        PEOPLE_HYDRATED_ATT_ATTEMPTS.add(`${accountKey}::${tid}`);
      }

      const fetchedEntries = await Promise.all(
        unresolvedAttIds.map(async (tid) => {
          try {
            const full = await getThread(token, tid);
            if (full && Array.isArray(full.messages) && full.messages.length > 0) {
              void setCachedThread(accountKey, full).catch(() => {});
              return [tid, full] as const;
            }
          } catch {
            // Silent single-thread hydration failure: keep safe unresolved fallback message
          }
          return [tid, null] as const;
        })
      );
      if (!active) return;

      const validFetched = fetchedEntries.filter(
        (e): e is readonly [string, ThreadSummary] => Boolean(e[1])
      );
      mergeFoundThreads(validFetched);
    };

    void runHydration();

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void runHydration();
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      active = false;
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [selectedThreadIdsKey, selectedGroup, userEmail, cachedThreadsById]);

  const sharedFilesResult = useMemo(
    () => extractResilientSharedFiles(selectedGroup, cachedThreadsById),
    [selectedGroup, cachedThreadsById, threads]
  );
  const sharedFiles = sharedFilesResult.files;
  const hasUnresolvedAttachmentHint = sharedFilesResult.hasUnresolvedAttachmentHint;

  const insights = useMemo(
    () =>
      extractResilientContextInsights({
        group: selectedGroup,
        cachedThreadsById,
        userEmail,
        contacts,
        followUps,
      }),
    [selectedGroup, cachedThreadsById, userEmail, contacts, followUps]
  );

  const activeReplyTargetMsg: PeopleTimelineMessage | null = useMemo(() => {
    if (!selectedGroup) return null;
    const latestThreadId = selectedGroup.lastMessage.threadId;
    const inThread = selectedGroup.messages.filter((m) => m.threadId === latestThreadId);
    const latestIncoming = [...inThread].reverse().find((m) => !m.isOutgoing);
    return latestIncoming || selectedGroup.lastMessage;
  }, [selectedGroup]);

  const existingCollabDraft: ZenoCollabDraft | null =
    selectedGroup?.matchingCollabDrafts[0] || null;

  const canReplyAll = Boolean(
    activeReplyTargetMsg &&
      (activeReplyTargetMsg.ccList.length > 0 ||
        activeReplyTargetMsg.toList.length > 1 ||
        selectedGroup?.kind === 'group')
  );

  // Derived inline reply recipient preview (display only; actual RFC headers computed in MailView)
  const inlineRecipientPreview = useMemo(() => {
    if (!activeReplyTargetMsg) return { to: '', defaultCc: '' };
    const selfNorm = (userEmail || '').trim().toLowerCase();
    const isSelfFrom =
      Boolean(selfNorm) && activeReplyTargetMsg.senderEmail.trim().toLowerCase() === selfNorm;
    const rawTo = isSelfFrom
      ? activeReplyTargetMsg.toList[0] || activeReplyTargetMsg.senderEmail
      : activeReplyTargetMsg.senderEmail;
    const to = (rawTo.match(/<([^>]+)>/)?.[1] || rawTo).trim();
    const ccSet = new Set<string>();
    if (replyMode === 'replyAll') {
      for (const entry of [...activeReplyTargetMsg.toList, ...activeReplyTargetMsg.ccList]) {
        const em = (entry.match(/<([^>]+)>/)?.[1] || entry).trim().toLowerCase();
        if (!em || em === selfNorm || em === to.toLowerCase()) continue;
        ccSet.add(entry.trim());
      }
    }
    return { to, defaultCc: Array.from(ccSet).join(', ') };
  }, [activeReplyTargetMsg, replyMode, userEmail]);

  const promotedInSelectedPerson = useMemo(() => {
    if (!selectedGroup || selectedGroup.kind !== 'person') return null;
    return (
      allGroups.find(
        (g) =>
          g.kind === 'group' &&
          g.promotedFromPersonToGroup &&
          g.initialCounterpartyEmail === selectedGroup.primaryEmail
      ) || null
    );
  }, [allGroups, selectedGroup]);

  const activeTransitionBanner = useMemo(() => {
    if (filterTab !== 'people') return null;
    if (groupTransitionNotice) return groupTransitionNotice;
    if (promotedInSelectedPerson) {
      return {
        threadId: promotedInSelectedPerson.threadIds[0] || '',
        targetGroupKey: promotedInSelectedPerson.groupKey,
        displayName: promotedInSelectedPerson.displayName,
        addedEmails: promotedInSelectedPerson.addedParticipantEmails,
      };
    }
    return null;
  }, [filterTab, groupTransitionNotice, promotedInSelectedPerson]);

  const handleJumpToGroup = (targetGroupKey: string) => {
    setFilterTab('groups');
    setSelectedGroupKey(targetGroupKey);
    setGroupTransitionNotice(null);
    if (isMobile) {
      setMobilePane('timeline');
    }
  };

  const getEffectiveUnreadCount = (group: PeopleConversationGroup): number => {
    const hasOverride = group.sourceThreads.some(
      (t) => optimisticReadOverrides[t.id] !== undefined
    );
    if (!hasOverride) return group.unreadCount;
    return group.sourceThreads.filter((t) => {
      const ov = optimisticReadOverrides[t.id];
      return ov !== undefined ? ov : t.isUnread;
    }).length;
  };

  const handleToggleGroupReadState = async (
    group: PeopleConversationGroup,
    markAsRead: boolean
  ) => {
    if (!onSetThreadsReadState || readBusyGroupKey) return;
    const targetThreadIds = markAsRead
      ? group.sourceThreads
          .filter((t) => {
            const ov = optimisticReadOverrides[t.id];
            return ov !== undefined ? ov : t.isUnread;
          })
          .map((t) => t.id)
      : [group.lastMessage.threadId];

    const uniqueIds = Array.from(new Set(targetThreadIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const prevSnapshot: Record<string, boolean> = {};
    for (const tid of uniqueIds) {
      const src = group.sourceThreads.find((t) => t.id === tid);
      const ov = optimisticReadOverrides[tid];
      prevSnapshot[tid] = ov !== undefined ? ov : Boolean(src?.isUnread);
    }

    setReadActionError(null);
    setReadBusyGroupKey(group.groupKey);
    // Immediate optimistic badge update in PeopleView memory
    setOptimisticReadOverrides((prev) => {
      const next = { ...prev };
      for (const tid of uniqueIds) next[tid] = !markAsRead;
      return next;
    });

    try {
      const res = await onSetThreadsReadState(uniqueIds, markAsRead);
      if (!res.ok) {
        // Rollback PeopleView optimistic override
        setOptimisticReadOverrides((prev) => {
          const next = { ...prev };
          for (const tid of uniqueIds) next[tid] = prevSnapshot[tid];
          return next;
        });
        setReadActionError(res.error || 'Impossibile aggiornare lo stato di lettura.');
      } else {
        setOptimisticReadOverrides((prev) => {
          const next = { ...prev };
          for (const tid of uniqueIds) delete next[tid];
          return next;
        });
      }
    } catch {
      setOptimisticReadOverrides((prev) => {
        const next = { ...prev };
        for (const tid of uniqueIds) next[tid] = prevSnapshot[tid];
        return next;
      });
      setReadActionError('Impossibile aggiornare lo stato di lettura.');
    } finally {
      setReadBusyGroupKey(null);
    }
  };

  const toggleExpandMessage = (msgId: string) => {
    setExpandedMsgIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const expandableMessageIds = useMemo(
    () => (selectedGroup ? selectedGroup.messages.filter((m) => m.isLong).map((m) => m.id) : []),
    [selectedGroup]
  );

  const allLongExpanded =
    expandableMessageIds.length > 0 && expandableMessageIds.every((id) => Boolean(expandedMsgIds[id]));

  const handleToggleExpandAll = () => {
    if (expandableMessageIds.length === 0) return;
    setExpandedMsgIds((prev) => {
      const next = { ...prev };
      const shouldExpand = !allLongExpanded;
      for (const id of expandableMessageIds) {
        if (shouldExpand) next[id] = true;
        else delete next[id];
      }
      return next;
    });
  };

  const handleSelectGroup = (key: string) => {
    setSelectedGroupKey(key);
    if (isMobile) {
      setMobilePane('timeline');
    }
  };

  const handleSwitchInlineReplyMode = (nextMode: 'reply' | 'replyAll') => {
    setReplyMode(nextMode);
    setInlineError(null);
    if (nextMode === 'replyAll' && activeReplyTargetMsg) {
      const selfNorm = (userEmail || '').trim().toLowerCase();
      const rawTo =
        selfNorm && activeReplyTargetMsg.senderEmail.trim().toLowerCase() === selfNorm
          ? activeReplyTargetMsg.toList[0] || activeReplyTargetMsg.senderEmail
          : activeReplyTargetMsg.senderEmail;
      const toNorm = (rawTo.match(/<([^>]+)>/)?.[1] || rawTo).trim().toLowerCase();
      const defaultCcList = [...activeReplyTargetMsg.toList, ...activeReplyTargetMsg.ccList].filter(
        (entry) => {
          const em = (entry.match(/<([^>]+)>/)?.[1] || entry).trim().toLowerCase();
          return em && em !== selfNorm && em !== toNorm;
        }
      );
      if (defaultCcList.length > 0 && !inlineCc.trim()) {
        setInlineCc(Array.from(new Set(defaultCcList)).join(', '));
      }
    }
    window.requestAnimationFrame(() => {
      composerTextareaRef.current?.focus();
    });
  };

  const handleOpenFullEditor = () => {
    if (!activeReplyTargetMsg) return;
    if (collabToggleOn && existingCollabDraft && onOpenCollabDraft) {
      onOpenCollabDraft(existingCollabDraft);
      return;
    }
    onComposeReply({
      mode: replyMode,
      message: activeReplyTargetMsg.message,
      threadId: activeReplyTargetMsg.threadId,
      bodyText: composerText.trim(),
      ccOverride: showInlineCcFields ? inlineCc.trim() : undefined,
      bccOverride: showInlineCcFields ? inlineBcc.trim() : undefined,
      useCollabDraft: collabToggleOn,
      existingCollabDraft,
    });
    setComposerText('');
    setInlineCc('');
    setInlineBcc('');
    setShowInlineCcFields(false);
    setInlineError(null);
  };

  const handleSubmitQuickReply = async () => {
    if (!activeReplyTargetMsg || sendingInline) return;

    // [E] Existing collaborative draft match opens directly without altering schema
    if (collabToggleOn && existingCollabDraft && onOpenCollabDraft) {
      onOpenCollabDraft(existingCollabDraft);
      return;
    }

    const bodyText = composerText.trim();
    if (!onSendInlineReply) {
      handleOpenFullEditor();
      return;
    }

    if (!bodyText) {
      setInlineError('Scrivi un messaggio prima di inviare.');
      composerTextareaRef.current?.focus();
      return;
    }

    setInlineError(null);
    setSendingInline(true);
    try {
      const effectiveCc = showInlineCcFields
        ? inlineCc.trim()
        : replyMode === 'replyAll'
          ? inlineRecipientPreview.defaultCc
          : '';
      const result = await onSendInlineReply({
        mode: replyMode,
        message: activeReplyTargetMsg.message,
        threadId: activeReplyTargetMsg.threadId,
        bodyText,
        ccOverride: effectiveCc,
        bccOverride: showInlineCcFields ? inlineBcc.trim() : undefined,
        useCollabDraft: collabToggleOn,
        existingCollabDraft,
      });
      if (result.ok) {
        setComposerText('');
        setInlineCc('');
        setInlineBcc('');
        setShowInlineCcFields(false);
      } else if (result.error) {
        setInlineError(result.error);
      }
    } finally {
      setSendingInline(false);
    }
  };

  const showListCol = !isMobile || mobilePane === 'list';
  const showTimelineCol = !isMobile || mobilePane === 'timeline';
  const showContextCol = isMobile ? mobilePane === 'context' : contextPanelOpen && !textFocusMode;

  const renderFilterTab = (id: PeopleUiFilterTab, label: string, count: number) => {
    const active = filterTab === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => setFilterTab(id)}
        className={`flex min-w-0 flex-1 items-center justify-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[10.5px] font-semibold transition-colors ${
          active
            ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
        }`}
      >
        <span className="truncate">{label}</span>
        <span
          className={`font-mono text-[10px] tabular-nums ${
            active ? 'text-[#0F6CBD]/80 dark:text-[#479EF5]/80' : 'text-slate-400'
          }`}
        >
          {count}
        </span>
      </button>
    );
  };

  const renderInsightSection = (
    title: string,
    icon: React.ReactNode,
    items: {
      id: string;
      text: string;
      dateHint?: string;
      sourceLabel: string;
      threadId: string;
    }[],
    emptyLabel: string
  ) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {icon}
          <span>{title}</span>
        </span>
        {items.length > 0 && (
          <span className="font-mono text-[10px] text-slate-400 tabular-nums">{items.length}</span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-slate-400 dark:text-slate-500">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-lg bg-slate-50/90 px-2.5 py-2 text-[11px] leading-snug text-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
            >
              <p className="line-clamp-3">{item.text}</p>
              <p className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                <span>{item.sourceLabel}</span>
                {item.dateHint && (
                  <>
                    <span>·</span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {item.dateHint}
                    </span>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div
      className="flex min-h-0 flex-1 overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]"
      data-zeno-people-view="true"
    >
      {/* Column 1: Conversation List (Tutte | Persone | Gruppi | Progetti) */}
      {showListCol && (
        <aside
          className={`flex h-full min-h-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile ? 'w-full' : 'w-[300px] shrink-0 xl:w-[328px]'
          }`}
        >
          <div className="shrink-0 space-y-2 border-b border-slate-200 p-2.5 dark:border-slate-800">
            {/* 4-State Quick Filter */}
            <div
              className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800"
              role="tablist"
              aria-label="Filtra conversazioni People View"
            >
              {renderFilterTab('all', 'Tutte', tabCounts.all)}
              {renderFilterTab('people', 'Persone', tabCounts.people)}
              {renderFilterTab('groups', 'Gruppi', tabCounts.groups)}
              {renderFilterTab('projects', 'Progetti', tabCounts.projects)}
            </div>

            {/* Search + Sort Switch (Recenti default, A-Z alphabetical) */}
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtra contatti o oggetti…"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-[#479EF5]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Pulisci filtro"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div
                className="flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                title="Ordinamento elenco"
              >
                <button
                  type="button"
                  onClick={() => setSortMode('recent')}
                  className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                    sortMode === 'recent'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Recenti
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('alpha')}
                  className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                    sortMode === 'alpha'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  A–Z
                </button>
              </div>
            </div>
          </div>

          {/* Discreet banner when a 1-to-1 conversation moved to Gruppi due to added A/CC recipients */}
          {activeTransitionBanner && (
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-amber-200/80 bg-amber-50/90 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
              <div className="min-w-0">
                <p className="font-semibold leading-snug">
                  Ora include destinatari in CC: spostata in Gruppi
                </p>
                {activeTransitionBanner.displayName && (
                  <p className="truncate text-[10px] text-amber-800/80 dark:text-amber-300/80">
                    {activeTransitionBanner.displayName}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => handleJumpToGroup(activeTransitionBanner.targetGroupKey)}
                  className="mt-1 inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  <span>Vai a Gruppi</span>
                </button>
              </div>
              {groupTransitionNotice && (
                <button
                  type="button"
                  onClick={() => setGroupTransitionNotice(null)}
                  className="shrink-0 rounded p-0.5 text-amber-700/70 hover:bg-amber-100 hover:text-amber-900 dark:text-amber-300/70 dark:hover:bg-amber-900/40"
                  aria-label="Chiudi avviso"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          <div className="zeno-scroll min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {visibleGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800">
                  {filterTab === 'projects' ? (
                    <FolderKanban className="h-5 w-5" />
                  ) : filterTab === 'groups' ? (
                    <Users className="h-5 w-5" />
                  ) : filterTab === 'all' ? (
                    <MessageSquare className="h-5 w-5" />
                  ) : (
                    <User className="h-5 w-5" />
                  )}
                </div>
                <p className="mt-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Nessuna conversazione trovata
                </p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {filterTab === 'projects'
                    ? 'Nessuna email caricata è collegata a un progetto o lifecycle attivo.'
                    : filterTab === 'groups'
                      ? 'Non ci sono conversazioni multi-partecipante nei thread già caricati.'
                      : filterTab === 'all'
                        ? 'Nessuna conversazione nei thread già caricati.'
                        : 'Prova a cambiare filtro o a caricare altri messaggi nella vista principale.'}
                </p>
              </div>
            ) : (
              visibleGroups.map((group) => {
                const selected = group.groupKey === selectedGroup?.groupKey;
                const effectiveUnread = getEffectiveUnreadCount(group);
                const presence =
                  group.kind === 'person' && group.primaryEmail && presenceByEmail
                    ? presenceByEmail[group.primaryEmail]
                    : undefined;
                const lc = group.primaryLifecycle;

                return (
                  <button
                    key={group.groupKey}
                    type="button"
                    onClick={() => handleSelectGroup(group.groupKey)}
                    className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-sky-50/90 dark:bg-sky-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {group.kind === 'group' ? (
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <Users className="h-4 w-4" />
                      </div>
                    ) : (
                      <UserAvatar
                        name={group.displayName}
                        email={group.primaryEmail}
                        contacts={contacts}
                        selfEmail={userEmail}
                        selfPhotoUrl={selfPhotoUrl}
                        presenceStatus={presence}
                        size="md"
                        className="mt-0.5 shrink-0"
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-xs ${
                            effectiveUnread > 0
                              ? 'font-bold text-slate-900 dark:text-white'
                              : 'font-semibold text-slate-800 dark:text-slate-100'
                          }`}
                        >
                          {group.displayName}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] tabular-nums ${
                            effectiveUnread > 0
                              ? 'font-semibold text-[#0F6CBD] dark:text-[#479EF5]'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {formatPeopleTimestamp(group.lastTimestampMs)}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`flex min-w-0 items-center gap-1 truncate text-[11px] ${
                            effectiveUnread > 0
                              ? 'font-medium text-slate-700 dark:text-slate-200'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {group.lastMessage.isOutgoing && (() => {
                            const rowTick = resolvePeopleOutboundTick({
                              timelineMsg: group.lastMessage,
                              group,
                              cachedThreadsById,
                              userEmail,
                              followUps,
                            });
                            return (
                              <>
                                {rowTick && (
                                  <MessageStatusTicks
                                    state={rowTick.state}
                                    tooltip={rowTick.tooltip}
                                    className={
                                      rowTick.state === 'read'
                                        ? `${READ_TICK_CLASS} [&>svg]:h-3 [&>svg]:w-3`
                                        : '[&>svg]:h-3 [&>svg]:w-3'
                                    }
                                  />
                                )}
                                <span className="shrink-0 text-slate-400">Tu:</span>
                              </>
                            );
                          })()}
                          <span className="truncate">{group.lastMessage.previewText}</span>
                        </p>
                        {effectiveUnread > 0 && (
                          <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD] px-1 font-mono text-[10px] font-bold text-white tabular-nums dark:bg-[#479EF5] dark:text-slate-950">
                            {effectiveUnread}
                          </span>
                        )}
                      </div>

                      {group.promotedFromPersonToGroup && (
                        <p className="mt-1 truncate text-[10px] font-medium text-amber-700 dark:text-amber-400">
                          Da 1-a-1 · +{group.groupTransitionCount}{' '}
                          {group.groupTransitionCount === 1 ? 'in CC' : 'partecipanti'}
                        </p>
                      )}

                      {lc && (
                        <p className="mt-1 flex items-center gap-1.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${formatStageDotColor(
                              lc.stageColor
                            )}`}
                          />
                          <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                            {lc.projectRef || lc.templateName || 'Progetto'}
                          </span>
                          {lc.stageLabel && (
                            <>
                              <span>·</span>
                              <span className="truncate">{lc.stageLabel}</span>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Column 2: Chronological Email Timeline + Quick Composer */}
      {showTimelineCol && (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#F3F6FA] dark:bg-[#0E1525]">
          {!selectedGroup ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-slate-400 shadow-xs dark:bg-slate-900">
                <Users className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Seleziona una persona, un gruppo o un progetto
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                People View riorganizza in memoria i thread già caricati in una timeline continua,
                senza modificare sincronizzazione o regole.
              </p>
            </div>
          ) : (
            <>
              {/* Timeline Header */}
              <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-2.5">
                  {isMobile && (
                    <button
                      type="button"
                      onClick={() => setMobilePane('list')}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      aria-label="Torna all'elenco"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  )}
                  {selectedGroup.kind === 'group' ? (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <Users className="h-4 w-4" />
                    </div>
                  ) : (
                    <UserAvatar
                      name={selectedGroup.displayName}
                      email={selectedGroup.primaryEmail}
                      contacts={contacts}
                      selfEmail={userEmail}
                      selfPhotoUrl={selfPhotoUrl}
                      presenceStatus={
                        selectedGroup.primaryEmail && presenceByEmail
                          ? presenceByEmail[selectedGroup.primaryEmail]
                          : undefined
                      }
                      size="md"
                      className="shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {selectedGroup.displayName}
                    </h2>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {selectedGroup.subtitle}
                      <span className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {selectedGroup.messages.length}{' '}
                        {selectedGroup.messages.length === 1 ? 'msg' : 'msg'}
                      </span>
                      {selectedGroup.threadIds.length > 1 && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span className="font-mono tabular-nums">
                            {selectedGroup.threadIds.length} thread
                          </span>
                        </>
                      )}
                      {selectedGroup.promotedFromPersonToGroup && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            ex 1-a-1 (+{selectedGroup.groupTransitionCount} CC)
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onSetThreadsReadState && (() => {
                    const selectedUnread = getEffectiveUnreadCount(selectedGroup);
                    const isBusy = readBusyGroupKey === selectedGroup.groupKey;
                    const markAsRead = selectedUnread > 0;
                    return (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleGroupReadState(selectedGroup, markAsRead)}
                        className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                          markAsRead
                            ? 'border-[#0F6CBD]/35 bg-sky-50/90 text-[#0F6CBD] hover:bg-sky-100 dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                        title={
                          markAsRead
                            ? 'Segna come letti i messaggi non letti di questa conversazione'
                            : 'Segna conversazione come da leggere'
                        }
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : markAsRead ? (
                          <MailOpen className="h-3.5 w-3.5" />
                        ) : (
                          <Mail className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {markAsRead
                            ? selectedUnread > 1
                              ? `Segna come letti (${selectedUnread})`
                              : 'Segna come letto'
                            : 'Da leggere'}
                        </span>
                      </button>
                    );
                  })()}

                  {selectedGroup.primaryLifecycle && onOpenLifecycleCase && (
                    <button
                      type="button"
                      onClick={() => onOpenLifecycleCase(selectedGroup.primaryLifecycle!.id)}
                      className="hidden items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-[#0F6CBD]/50 hover:text-[#0F6CBD] sm:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-[#479EF5]"
                      title="Apri progetto / lifecycle collegato"
                    >
                      <FolderKanban className="h-3.5 w-3.5" />
                      <span>
                        {selectedGroup.primaryLifecycle.projectRef ||
                          selectedGroup.primaryLifecycle.stageLabel ||
                          'Progetto'}
                      </span>
                    </button>
                  )}

                  {selectedGroup.kind === 'person' && selectedGroup.primaryEmail && onStartChat && (
                    <button
                      type="button"
                      onClick={() =>
                        onStartChat(selectedGroup.primaryEmail, selectedGroup.displayName)
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-[#479EF5]"
                      title="Avvia chat"
                      aria-label="Avvia chat"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {expandableMessageIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleExpandAll}
                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                        allLongExpanded
                          ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] hover:bg-sky-100 dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                      title={
                        allLongExpanded
                          ? 'Comprimi tutti i messaggi lunghi in anteprima'
                          : 'Espandi tutti i messaggi della conversazione'
                      }
                    >
                      {allLongExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden md:inline">
                        {allLongExpanded ? 'Comprimi tutto' : 'Espandi tutto'}
                      </span>
                    </button>
                  )}

                  {!isMobile && (
                    <button
                      type="button"
                      onClick={() => setTextFocusMode((v) => !v)}
                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                        textFocusMode
                          ? 'border-[#0F6CBD]/45 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/45 dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                      title="Attiva o disattiva la modalità focus sul testo"
                    >
                      <Maximize2 className="h-3 w-3" />
                      <span className="hidden xl:inline">Focus</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (isMobile) {
                        setMobilePane('context');
                      } else {
                        setTextFocusMode(false);
                        setContextPanelOpen((v) => !v);
                      }
                    }}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                      showContextCol
                        ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                    title="Mostra/nascondi pannello contesto"
                  >
                    <Info className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Contesto</span>
                  </button>
                </div>
              </header>

              {readActionError && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-200/80 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300">
                  <span className="truncate">{readActionError}</span>
                  <button
                    type="button"
                    onClick={() => setReadActionError(null)}
                    className="shrink-0 rounded p-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/40"
                    aria-label="Chiudi avviso"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Message Timeline */}
              <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
                <div
                  className={`mx-auto flex flex-col gap-3 ${
                    textFocusMode ? 'max-w-4xl' : 'max-w-3xl'
                  }`}
                >
                  {selectedGroup.messages.map((m, idx) => {
                    const prev = idx > 0 ? selectedGroup.messages[idx - 1] : null;
                    const dayLabel = formatPeopleDayDivider(m.timestampMs);
                    const prevDayLabel = prev ? formatPeopleDayDivider(prev.timestampMs) : '';
                    const showDayDivider = !prev || dayLabel !== prevDayLabel;
                    const isExpanded = Boolean(expandedMsgIds[m.id]);
                    const hasCcOrBcc = m.ccList.length > 0 || m.bccList.length > 0;
                    const nonInlineAttachments = m.attachments.filter((a) => !a.isInline);
                    const pecKind = detectPeoplePecKind(m);
                    const pecLabel =
                      pecKind === 'accettazione'
                        ? 'PEC · Acc.'
                        : pecKind === 'consegna'
                          ? 'PEC · Cons.'
                          : pecKind === 'pec'
                            ? 'PEC'
                            : null;
                    const collapsedPreviewText = buildMeaningfulPeoplePreview(
                      m.plainText,
                      m.previewText
                    );
                    const timeStr = m.timestampMs
                      ? new Date(m.timestampMs).toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '';

                    return (
                      <React.Fragment key={m.id}>
                        {showDayDivider && dayLabel && (
                          <div
                            className="my-2 flex items-center gap-3"
                            role="separator"
                            aria-label={dayLabel}
                          >
                            <div className="h-px flex-1 bg-slate-300/80 dark:bg-slate-700/80" />
                            <span className="shrink-0 rounded-full border border-slate-300/80 bg-white px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 shadow-2xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {dayLabel}
                            </span>
                            <div className="h-px flex-1 bg-slate-300/80 dark:bg-slate-700/80" />
                          </div>
                        )}

                        {/* [A] Subject change indicator shown only when subject changes */}
                        {m.subjectChanged && (
                          <div className="mt-0.5 flex items-center justify-center">
                            <button
                              type="button"
                              onClick={() => onOpenThreadInStandardView?.(m.threadId)}
                              title={
                                onOpenThreadInStandardView
                                  ? 'Apri il thread completo nella vista standard'
                                  : m.subject
                              }
                              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-300/90 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 shadow-2xs transition-colors hover:border-[#0F6CBD]/50 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-[#7CC0FF]"
                            >
                              <span className="truncate">{m.subject}</span>
                            </button>
                          </div>
                        )}

                        <div
                          className={`flex w-full ${
                            m.isOutgoing ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          <article
                            className={`w-full rounded-xl border px-3.5 py-2.5 shadow-sm transition-colors ${
                              textFocusMode ? 'max-w-[94%] sm:max-w-[86%]' : 'max-w-[90%] sm:max-w-[80%]'
                            } ${
                              m.isOutgoing
                                ? 'border-[#0F6CBD]/45 border-r-4 border-r-[#0F6CBD] bg-[#DCEEFF] text-slate-950 dark:border-[#479EF5]/45 dark:border-r-[#479EF5] dark:bg-[#0E2E4F] dark:text-slate-50'
                                : 'border-slate-300 border-l-4 border-l-slate-500 bg-white text-slate-950 dark:border-slate-600 dark:border-l-slate-400 dark:bg-slate-800 dark:text-slate-50'
                            }`}
                          >
                            {/* Header line: sender + compact PEC/attachment badges + time */}
                            <div
                              className={`flex items-center justify-between gap-2 border-b pb-1.5 text-[11px] ${
                                m.isOutgoing
                                  ? 'border-[#0F6CBD]/20 dark:border-[#479EF5]/25'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`truncate font-bold ${
                                    m.isOutgoing
                                      ? 'text-[#0A4E8C] dark:text-[#7CC0FF]'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {m.isOutgoing ? 'Tu' : m.senderName}
                                </span>
                                {m.isOutgoing && (
                                  <span className="shrink-0 rounded bg-[#0F6CBD]/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0A4E8C] dark:bg-[#479EF5]/20 dark:text-[#93CDFF]">
                                    Inviata
                                  </span>
                                )}
                                {pecLabel && (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                                      pecKind === 'accettazione'
                                        ? 'border-sky-400/70 bg-sky-100 text-sky-900 dark:border-sky-600 dark:bg-sky-950/70 dark:text-sky-200'
                                        : pecKind === 'consegna'
                                          ? 'border-emerald-400/70 bg-emerald-100 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-200'
                                          : 'border-indigo-400/70 bg-indigo-100 text-indigo-900 dark:border-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-200'
                                    }`}
                                    title="Posta Elettronica Certificata (PEC)"
                                  >
                                    <ShieldCheck className="h-2.5 w-2.5" />
                                    {pecLabel}
                                  </span>
                                )}
                                {nonInlineAttachments.length > 0 && (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                      m.isOutgoing
                                        ? 'bg-white/75 text-[#0A4E8C] dark:bg-slate-900/60 dark:text-[#93CDFF]'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                                    }`}
                                    title={`${nonInlineAttachments.length} allegati`}
                                  >
                                    <Paperclip className="h-2.5 w-2.5" />
                                    {nonInlineAttachments.length}
                                  </span>
                                )}
                              </div>
                              <div
                                className={`flex shrink-0 items-center gap-1.5 text-[10px] font-medium ${
                                  m.isOutgoing
                                    ? 'text-[#0A4E8C]/85 dark:text-sky-200/90'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <span className="font-mono tabular-nums">{timeStr}</span>
                                {m.isOutgoing &&
                                  (() => {
                                    const tick = resolvePeopleOutboundTick({
                                      timelineMsg: m,
                                      group: selectedGroup,
                                      cachedThreadsById,
                                      userEmail,
                                      followUps,
                                    });
                                    return tick ? (
                                      <MessageStatusTicks
                                        state={tick.state}
                                        tooltip={tick.tooltip}
                                        className={
                                          tick.state === 'read' ? READ_TICK_CLASS : ''
                                        }
                                      />
                                    ) : null;
                                  })()}
                              </div>
                            </div>

                            {/* [B] Discreet CC / CCN indicator */}
                            {hasCcOrBcc && (
                              <div
                                className={`mt-1.5 space-y-0.5 text-[10px] ${
                                  m.isOutgoing
                                    ? 'text-[#0A4E8C]/85 dark:text-sky-200/85'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {m.ccList.length > 0 && (
                                  <p className="truncate">
                                    <span className="font-bold uppercase tracking-wide">CC:</span>{' '}
                                    {m.ccList.join(', ')}
                                  </p>
                                )}
                                {m.bccList.length > 0 && (
                                  <p className="truncate">
                                    <span className="font-bold uppercase tracking-wide">CCN:</span>{' '}
                                    {m.bccList.join(', ')}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* [C] Body with guaranteed 2+ meaningful lines preview for collapsed long emails */}
                            <div
                              className={`mt-2 min-h-[2.6em] text-[13px] leading-[1.48] ${
                                m.isOutgoing
                                  ? 'text-slate-950 dark:text-slate-50'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {m.isLong && !isExpanded ? (
                                <p className="line-clamp-3 whitespace-pre-line break-words">
                                  {collapsedPreviewText}
                                </p>
                              ) : (
                                <p className="whitespace-pre-line break-words">
                                  {m.plainText || m.previewText}
                                </p>
                              )}
                            </div>

                            {/* Inline attachments & Workspace links */}
                            {(nonInlineAttachments.length > 0 || m.workspaceLinks.length > 0) && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                {nonInlineAttachments.slice(0, isExpanded ? 12 : 3).map((att) => (
                                  <button
                                    key={`${m.id}-${att.attachmentId || att.filename}`}
                                    type="button"
                                    onClick={() => onDownloadAttachment?.(m.id, att)}
                                    disabled={!onDownloadAttachment}
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-default ${
                                      m.isOutgoing
                                        ? 'border-[#0F6CBD]/30 bg-white/90 text-slate-800 hover:border-[#0F6CBD] hover:text-[#0A4E8C] dark:border-[#479EF5]/35 dark:bg-slate-900/75 dark:text-slate-100'
                                        : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-[#0F6CBD]/60 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-900/80 dark:text-slate-100'
                                    }`}
                                    title={att.filename}
                                  >
                                    <Paperclip className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-300" />
                                    <span className="truncate">{att.filename}</span>
                                  </button>
                                ))}
                                {!isExpanded && nonInlineAttachments.length > 3 && (
                                  <span className="font-mono text-[10px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                                    +{nonInlineAttachments.length - 3}
                                  </span>
                                )}
                                {m.workspaceLinks.slice(0, isExpanded ? 8 : 2).map((link) => (
                                  <a
                                    key={link.key}
                                    href={link.originalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                                      m.isOutgoing
                                        ? 'border-[#0F6CBD]/30 bg-white/90 text-slate-800 hover:border-[#0F6CBD] hover:text-[#0A4E8C] dark:border-[#479EF5]/35 dark:bg-slate-900/75 dark:text-slate-100'
                                        : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-[#0F6CBD]/60 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-900/80 dark:text-slate-100'
                                    }`}
                                  >
                                    {getWorkspaceIcon(link.kind)}
                                    <span className="truncate">{link.label}</span>
                                  </a>
                                ))}
                              </div>
                            )}

                            {/* Collapse/Expand toggle for long emails */}
                            {m.isLong && (
                              <div className="mt-2 flex items-center justify-end">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandMessage(m.id)}
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                                    m.isOutgoing
                                      ? 'text-[#0A4E8C] hover:bg-white/75 dark:text-[#7CC0FF] dark:hover:bg-sky-900/60'
                                      : 'text-[#0F6CBD] hover:bg-sky-50 dark:text-[#7CC0FF] dark:hover:bg-slate-700'
                                  }`}
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="h-3.5 w-3.5" />
                                      <span>Riduci</span>
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3.5 w-3.5" />
                                      <span>Espandi email</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </article>
                        </div>
                      </React.Fragment>
                    );
                  })}
                  <div ref={timelineEndRef} />
                </div>
              </div>

              {/* [D] & [E] 100% Inline Composer bound to selected threadId */}
              <footer className="shrink-0 border-t border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto max-w-3xl space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* Explicit Rispondi / Rispondi a tutti switch (stays 100% inline) */}
                    <div className="flex items-center gap-1.5">
                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() => handleSwitchInlineReplyMode('reply')}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                            replyMode === 'reply'
                              ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <Reply className="h-3 w-3" />
                          <span>Rispondi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSwitchInlineReplyMode('replyAll')}
                          disabled={!canReplyAll && selectedGroup.kind === 'person'}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                            replyMode === 'replyAll'
                              ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <ReplyAll className="h-3 w-3" />
                          <span>Rispondi a tutti</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setShowInlineCcFields((prev) => {
                            const next = !prev;
                            if (next && !inlineCc.trim() && replyMode === 'replyAll') {
                              setInlineCc(inlineRecipientPreview.defaultCc);
                            }
                            return next;
                          });
                        }}
                        className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                          showInlineCcFields
                            ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800'
                        }`}
                      >
                        CC / CCN
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {/* [E] Collaborative draft toggle linked to existing collabDrafts/Compose flow */}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={collabToggleOn}
                          onChange={(e) => setCollabToggleOn(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                        />
                        <Users className="h-3.5 w-3.5 text-orange-500" />
                        <span>Bozza collaborativa</span>
                        {existingCollabDraft && (
                          <span className="font-mono text-[10px] text-orange-600 tabular-nums dark:text-orange-400">
                            · {existingCollabDraft.collaborators.length + 1} col.
                          </span>
                        )}
                      </label>

                      <button
                        type="button"
                        onClick={handleOpenFullEditor}
                        disabled={!activeReplyTargetMsg || sendingInline}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition-colors hover:border-[#0F6CBD]/40 hover:text-[#0F6CBD] disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-[#479EF5]"
                        title="Apri l'editor completo di composizione email"
                      >
                        <Maximize2 className="h-3 w-3" />
                        <span>Editor completo</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline recipient summary + optional editable CC/CCN */}
                  {inlineRecipientPreview.to && (
                    <div className="space-y-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                      <p className="truncate">
                        <span className="font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          A:
                        </span>{' '}
                        <span className="text-slate-700 dark:text-slate-200">
                          {inlineRecipientPreview.to}
                        </span>
                        {!showInlineCcFields &&
                          replyMode === 'replyAll' &&
                          inlineRecipientPreview.defaultCc && (
                            <>
                              <span className="mx-1.5">·</span>
                              <span className="font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                CC:
                              </span>{' '}
                              <span className="text-slate-600 dark:text-slate-300">
                                {inlineRecipientPreview.defaultCc}
                              </span>
                            </>
                          )}
                      </p>

                      {showInlineCcFields && (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          <input
                            type="text"
                            value={inlineCc}
                            onChange={(e) => setInlineCc(e.target.value)}
                            placeholder="CC (email separate da virgola)"
                            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={inlineBcc}
                            onChange={(e) => setInlineBcc(e.target.value)}
                            placeholder="CCN (opzionale, separate da virgola)"
                            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {collabToggleOn && existingCollabDraft && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-orange-50 px-2.5 py-1.5 text-[11px] text-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                      <span className="truncate">
                        Bozza esistente trovata: <strong>{existingCollabDraft.subject}</strong>
                      </span>
                      {onOpenCollabDraft && (
                        <button
                          type="button"
                          onClick={() => onOpenCollabDraft(existingCollabDraft)}
                          className="shrink-0 whitespace-nowrap font-semibold underline hover:no-underline"
                        >
                          Apri
                        </button>
                      )}
                    </div>
                  )}

                  {inlineError && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {inlineError}
                    </p>
                  )}

                  <div className="flex items-end gap-2">
                    <textarea
                      ref={composerTextareaRef}
                      rows={2}
                      value={composerText}
                      disabled={sendingInline}
                      onChange={(e) => {
                        setComposerText(e.target.value);
                        if (inlineError) setInlineError(null);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void handleSubmitQuickReply();
                        }
                      }}
                      placeholder={
                        replyMode === 'replyAll'
                          ? 'Scrivi una risposta a tutti inline (Ctrl/Cmd+Invio per inviare)…'
                          : 'Scrivi una risposta inline (Ctrl/Cmd+Invio per inviare)…'
                      }
                      className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-[#479EF5]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSubmitQuickReply()}
                      disabled={!activeReplyTargetMsg || sendingInline}
                      className="inline-flex h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0D5CA3] disabled:opacity-50 dark:bg-[#479EF5] dark:text-slate-950 dark:hover:bg-[#6CB2F7]"
                      title={
                        collabToggleOn && existingCollabDraft
                          ? 'Apri la bozza collaborativa esistente'
                          : 'Invia subito inline nel thread selezionato (Ctrl/Cmd+Invio)'
                      }
                    >
                      {sendingInline ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {collabToggleOn && existingCollabDraft
                          ? 'Apri bozza'
                          : sendingInline
                            ? 'Invio…'
                            : 'Invia'}
                      </span>
                    </button>
                  </div>
                </div>
              </footer>
            </>
          )}
        </section>
      )}

      {/* Column 3: Derived Context Panel (Files + Accordi/Promesse/Scadenze/Appuntamenti) */}
      {showContextCol && (
        <aside
          className={`flex h-full min-h-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile ? 'w-full' : 'w-[280px] shrink-0 xl:w-[308px]'
          }`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setMobilePane('timeline')}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Torna alla timeline"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Contesto conversazione
              </h3>
            </div>
            {!isMobile && (
              <button
                type="button"
                onClick={() => setContextPanelOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                aria-label="Chiudi pannello contesto"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="zeno-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-3.5">
            {!selectedGroup ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Nessuna conversazione selezionata.
              </p>
            ) : (
              <>
                {/* Linked Active Project / Lifecycle */}
                {selectedGroup.linkedLifecycles.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <FolderKanban className="h-3.5 w-3.5" />
                      <span>Progetti / Lifecycle</span>
                    </span>
                    <div className="space-y-1.5">
                      {selectedGroup.linkedLifecycles.map((lc) => (
                        <InlineLifecycleCard
                          key={lc.id}
                          lc={lc}
                          onOpenLifecycleCase={onOpenLifecycleCase}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Shared Files (Attachments + Workspace Docs) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <Paperclip className="h-3.5 w-3.5" />
                      <span>Ultimi file scambiati</span>
                    </span>
                    {sharedFiles.length > 0 && (
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {sharedFiles.length}
                      </span>
                    )}
                  </div>
                  {sharedFiles.length === 0 ? (
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      {hasUnresolvedAttachmentHint
                        ? 'Allegati presenti nel thread, ma non ancora presenti in cache locale: apri la conversazione nella vista standard per caricarne i dettagli.'
                        : 'Nessun file rilevato nella cache locale.'}
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {sharedFiles.map((file) =>
                        file.source === 'workspace' && file.workspaceLink ? (
                          <li key={file.key}>
                            <a
                              href={file.workspaceLink.originalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70"
                            >
                              {getWorkspaceIcon(file.workspaceLink.kind)}
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {file.subtitle} · {formatPeopleTimestamp(file.timestampMs)}
                                </p>
                              </div>
                              <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
                            </a>
                          </li>
                        ) : (
                          <li key={file.key}>
                            <button
                              type="button"
                              onClick={() =>
                                file.attachment &&
                                onDownloadAttachment?.(file.messageId, file.attachment)
                              }
                              disabled={!onDownloadAttachment || !file.attachment}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-slate-50 disabled:cursor-default dark:hover:bg-slate-800/70"
                            >
                              <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {file.subtitle} · {formatPeopleTimestamp(file.timestampMs)}
                                </p>
                              </div>
                            </button>
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>

                {/* Cached Recap Summary (strictly read-only if already generated in session) */}
                {insights.cachedRecap?.summary && (
                  <div className="rounded-lg bg-sky-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-slate-700 dark:bg-sky-950/35 dark:text-slate-200">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#0F6CBD] dark:text-[#479EF5]">
                      Riepilogo in memoria
                    </p>
                    <p>{insights.cachedRecap.summary}</p>
                  </div>
                )}

                {/* Derived Agreements & Promises */}
                {renderInsightSection(
                  'Accordi e promesse',
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
                  insights.agreements,
                  'Nessun accordo o impegno rilevato nei messaggi caricati.'
                )}

                {/* Derived Deadlines */}
                {renderInsightSection(
                  'Scadenze',
                  <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
                  insights.deadlines,
                  'Nessuna scadenza esplicita rilevata.'
                )}

                {/* Derived Appointments */}
                {renderInsightSection(
                  'Appuntamenti',
                  <Calendar className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />,
                  insights.appointments,
                  'Nessun appuntamento o call rilevato.'
                )}

                <p className="border-t border-slate-100 pt-3 text-[10px] leading-snug text-slate-400 dark:border-slate-800 dark:text-slate-500">
                  Sintesi calcolata in memoria dai messaggi già caricati, senza query o
                  sincronizzazioni aggiuntive.
                </p>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
