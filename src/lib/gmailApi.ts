export class WorkspaceAuthError extends Error {
  constructor(message = 'Sessione scaduta. Effettua nuovamente l’accesso con Google.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

export interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user';
  messagesTotal?: number;
  messagesUnread?: number;
  threadsTotal?: number;
  threadsUnread?: number;
  color?: {
    textColor?: string;
    backgroundColor?: string;
  };
}

export interface EmailAttachment {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
  partId?: string;
  contentId?: string;
  contentLocation?: string;
  inlineBase64Data?: string;
  isInline?: boolean;
}

export interface ParsedMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  internalDate: number;
  from: string;
  fromName: string;
  fromEmail: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  dateStr: string;
  messageIdHeader: string;
  referencesHeader: string;
  htmlBody: string;
  textBody: string;
  attachments: EmailAttachment[];
  isUnread: boolean;
  isStarred: boolean;
  isDraft: boolean;
  listId?: string;
  listPost?: string;
  listUnsubscribe?: string;
  precedence?: string;
  xGoogleGroupId?: string;
  deliveredTo?: string;
  dispositionNotificationTo?: string;
  returnReceiptTo?: string;
  icsParts?: string[];
}

export type GmailCategory = 'primary' | 'promotions' | 'social' | 'updates' | 'forums';

export interface DiscoveredGroup {
  key: string;
  name: string;
  email: string;
  listId?: string;
  query: string;
  messageCount: number;
}

export interface ThreadSummary {
  id: string;
  snippet: string;
  historyId?: string;
  labelIds?: string[];
  messages: ParsedMessage[];
  lastMessage: ParsedMessage;
  messageToList?: { fromEmail: string; to: string }[];
  isUnread: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  messageCount: number;
}

export interface OutgoingAttachment {
  filename: string;
  mimeType: string;
  base64Content: string; // standard base64 without data: prefix
}

const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Operazione annullata', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Operazione annullata', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isQuotaRateLimitError(status: number, reason: string, message: string): boolean {
  if (status === 429) return true;
  if (status === 403) {
    const combined = `${reason} ${message}`.toLowerCase();
    return (
      combined.includes('quota') ||
      combined.includes('ratelimitexceeded') ||
      combined.includes('userratelimitexceeded') ||
      combined.includes('total query cost') ||
      combined.includes('too many concurrent requests')
    );
  }
  return false;
}

interface GmailFetchOptions {
  signal?: AbortSignal;
  maxRetries?: number;
  onRateLimitWait?: (waitMs: number, attempt: number) => void;
}

const MAX_CONCURRENT_GMAIL_REQUESTS = 6;
let activeGmailRequests = 0;
const gmailWaitQueue: Array<() => void> = [];

async function acquireGmailSlot(signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Operazione annullata', 'AbortError');
  }
  if (activeGmailRequests < MAX_CONCURRENT_GMAIL_REQUESTS) {
    activeGmailRequests += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      signal?.removeEventListener('abort', onAbort);
      activeGmailRequests += 1;
      resolve();
    };
    const onAbort = () => {
      const idx = gmailWaitQueue.indexOf(onReady);
      if (idx >= 0) gmailWaitQueue.splice(idx, 1);
      reject(new DOMException('Operazione annullata', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    gmailWaitQueue.push(onReady);
  });
}

function releaseGmailSlot(): void {
  activeGmailRequests = Math.max(0, activeGmailRequests - 1);
  const next = gmailWaitQueue.shift();
  if (next) next();
}

async function gmailFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {},
  options: GmailFetchOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const sig = options.signal ?? init.signal;
  let attempt = 0;

  while (true) {
    await acquireGmailSlot(sig);
    let res: Response;
    try {
      res = await fetch(`${GMAIL_BASE}${path}`, {
        ...init,
        signal: sig,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      });
    } finally {
      releaseGmailSlot();
    }

    if (res.status === 401) {
      throw new WorkspaceAuthError();
    }

    if (!res.ok) {
      let errMsg = `Errore Gmail (${res.status})`;
      let errReason = '';
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) errMsg = errBody.error.message;
        if (Array.isArray(errBody?.error?.errors) && errBody.error.errors[0]?.reason) {
          errReason = String(errBody.error.errors[0].reason);
        }
      } catch {
        // ignore json parse failure
      }

      const isQuota = isQuotaRateLimitError(res.status, errReason, errMsg);
      if (attempt < maxRetries && isQuota) {
        attempt++;
        const waitMs = 1500 * Math.pow(2, attempt - 1) + Math.round(Math.random() * 400);
        options.onRateLimitWait?.(waitMs, attempt);
        await sleep(waitMs, options.signal ?? (init.signal ?? undefined));
        continue;
      }

      if (isQuota) {
        throw new Error(
          'Limite temporaneo di richieste Google Gmail raggiunto. Riprova tra qualche secondo.'
        );
      }
      throw new Error(errMsg);
    }

    if (res.status === 204) {
      return {} as T;
    }

    return res.json() as Promise<T>;
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runner() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function decodeBase64Url(data?: string): string {
  if (!data) return '';
  try {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    const padded = pad ? base64 + '='.repeat(4 - pad) : base64;
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function base64UrlToBlob(data: string, mimeType: string): Blob {
  const base64 = (data || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4;
  const padded = pad ? base64 + '='.repeat(4 - pad) : base64;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeUtf8Header(text: string): string {
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export function parseEmailAddress(raw: string): { name: string; email: string } {
  if (!raw) return { name: 'Sconosciuto', email: '' };
  const trimmed = raw.trim();

  // Case 1: Display Name <email@domain> or <email@domain>
  const angleMatch = trimmed.match(/^(.*?)<\s*([^\s<>]+@[^\s<>]+)\s*>\s*$/);
  if (angleMatch) {
    const email = angleMatch[2].trim();
    const name = angleMatch[1].trim().replace(/^["']+|["']+$/g, '').trim() || email;
    return { name, email };
  }

  // Case 2: Any embedded <email@domain> with trailing comment/note
  const embeddedAngle = trimmed.match(/<\s*([^\s<>]+@[^\s<>]+)\s*>/);
  if (embeddedAngle) {
    const email = embeddedAngle[1].trim();
    const before = trimmed
      .slice(0, embeddedAngle.index)
      .trim()
      .replace(/^["']+|["']+$/g, '')
      .trim();
    return { name: before || email, email };
  }

  // Case 3: Bare email address (with or without surrounding quotes)
  const unquoted = trimmed.replace(/^["']+|["']+$/g, '').trim();
  if (/^[^\s<>]+@[^\s<>]+$/.test(unquoted)) {
    return { name: unquoted, email: unquoted };
  }

  // Case 4: Whitespace-separated "Name email@domain"
  const trailingEmailMatch = trimmed.match(/^(.*?)\s+([^\s<>]+@[^\s<>]+)$/);
  if (trailingEmailMatch) {
    const email = trailingEmailMatch[2].trim();
    const name = trailingEmailMatch[1].trim().replace(/^["']+|["']+$/g, '').trim() || email;
    return { name, email };
  }

  return { name: unquoted || 'Sconosciuto', email: unquoted };
}

export function splitEmailHeaderList(rawHeader?: string | null): string[] {
  if (!rawHeader || !rawHeader.trim()) return [];
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let angleDepth = 0;

  for (let i = 0; i < rawHeader.length; i++) {
    const ch = rawHeader[i];
    if (ch === '"' && rawHeader[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === '<') {
      angleDepth += 1;
      current += ch;
    } else if (!inQuotes && ch === '>' && angleDepth > 0) {
      angleDepth -= 1;
      current += ch;
    } else if (!inQuotes && angleDepth === 0 && ch === ',') {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function extractEmailAddressesFromHeader(rawHeader?: string | null): string[] {
  const tokens = splitEmailHeaderList(rawHeader);
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const parsed = parseEmailAddress(token);
    const email = (parsed.email || '').trim().toLowerCase();
    if (email && email.includes('@') && !seen.has(email)) {
      seen.add(email);
      emails.push(email);
    }
  }
  return emails;
}

export function isSoleToRecipient(
  msg: Pick<ParsedMessage, 'to'> | undefined | null,
  userEmail: string
): boolean {
  const cleanUser = (userEmail || '').trim().toLowerCase();
  if (!cleanUser || !msg) return false;
  const toEmails = extractEmailAddressesFromHeader(msg.to);
  return toEmails.length === 1 && toEmails[0] === cleanUser;
}

export function isThreadSoleToMe(thread: ThreadSummary, userEmail: string): boolean {
  const cleanUser = (userEmail || '').trim().toLowerCase();
  if (!cleanUser) return false;

  const entries: { fromEmail: string; to: string }[] =
    thread.messages && thread.messages.length > 0
      ? thread.messages.map((m) => ({ fromEmail: m.fromEmail, to: m.to }))
      : thread.messageToList && thread.messageToList.length > 0
      ? thread.messageToList
      : [{ fromEmail: thread.lastMessage.fromEmail, to: thread.lastMessage.to }];

  // Check newest incoming message first so replying in a 1-on-1 thread preserves "Solo per me"
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if ((entry.fromEmail || '').trim().toLowerCase() !== cleanUser) {
      return isSoleToRecipient({ to: entry.to }, cleanUser);
    }
  }

  return isSoleToRecipient(thread.lastMessage, cleanUser);
}

interface RawGmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: RawGmailPart[];
}

interface RawGmailMessage {
  id: string;
  threadId: string;
  historyId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: RawGmailPart;
}

function extractHeaders(headers: { name: string; value: string }[] = []): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers) {
    map[h.name.toLowerCase()] = h.value;
  }
  return map;
}

function hasNonInlineAttachmentInPart(part: RawGmailPart | undefined): boolean {
  if (!part) return false;
  const headers = extractHeaders(part.headers);
  const disposition = (headers['content-disposition'] || '').toLowerCase();
  const contentId = headers['content-id']?.replace(/^<|>$/g, '').trim();
  const mime = (part.mimeType || '').toLowerCase();

  if (
    part.filename &&
    part.filename.length > 0 &&
    !disposition.includes('inline') &&
    !contentId &&
    !(disposition.length === 0 && mime.startsWith('image/'))
  ) {
    return true;
  }

  if (part.parts && part.parts.length > 0) {
    return part.parts.some((child) => hasNonInlineAttachmentInPart(child));
  }
  return false;
}

function walkParts(
  part: RawGmailPart | undefined,
  acc: { html: string; text: string; icsParts: string[]; attachments: EmailAttachment[] }
) {
  if (!part) return;
  const mime = (part.mimeType || '').toLowerCase();
  const headers = extractHeaders(part.headers);
  const contentId = (headers['content-id'] || headers['x-attachment-id'])
    ?.replace(/^<|>$/g, '')
    .trim();
  const contentLocation = headers['content-location']?.trim();
  const disposition = (headers['content-disposition'] || '').toLowerCase();

  const hasAttachmentId = Boolean(part.body?.attachmentId);
  const hasInlineData = Boolean(part.body?.data);
  const isCalendarPart =
    mime === 'text/calendar' ||
    mime === 'application/ics' ||
    (part.filename || '').toLowerCase().endsWith('.ics');

  if (isCalendarPart && hasInlineData) {
    const decodedIcs = decodeBase64Url(part.body!.data);
    if (decodedIcs.trim()) {
      acc.icsParts.push(decodedIcs);
    }
  }

  const isTextBodyPart =
    (mime === 'text/html' || mime === 'text/plain') &&
    hasInlineData &&
    !disposition.includes('attachment') &&
    (!part.filename || part.filename.length === 0);

  if (isTextBodyPart) {
    if (mime === 'text/html') {
      acc.html += decodeBase64Url(part.body!.data);
    } else {
      acc.text += decodeBase64Url(part.body!.data);
    }
  } else if (
    (part.filename && part.filename.length > 0 && (hasAttachmentId || hasInlineData)) ||
    (contentId && (hasAttachmentId || hasInlineData)) ||
    (mime.startsWith('image/') && (hasAttachmentId || hasInlineData))
  ) {
    const ext = mime.split('/')[1]?.split(';')[0] || 'bin';
    const fallbackName = contentId
      ? `inline-${contentId.replace(/[^a-zA-Z0-9._-]/g, '_')}.${ext}`
      : `allegato-${part.partId || acc.attachments.length + 1}.${ext}`;
    const isInline =
      Boolean(contentId) ||
      Boolean(contentLocation) ||
      disposition.includes('inline') ||
      (!part.filename && mime.startsWith('image/'));

    acc.attachments.push({
      attachmentId: part.body?.attachmentId || `inline-${part.partId || acc.attachments.length}`,
      filename: part.filename && part.filename.length > 0 ? part.filename : fallbackName,
      mimeType: part.mimeType || 'application/octet-stream',
      size: part.body?.size || (part.body?.data ? Math.round((part.body.data.length * 3) / 4) : 0),
      partId: part.partId,
      contentId,
      contentLocation,
      inlineBase64Data: !hasAttachmentId && hasInlineData ? part.body!.data : undefined,
      isInline,
    });
  }

  if (part.parts && part.parts.length > 0) {
    for (const child of part.parts) {
      walkParts(child, acc);
    }
  }
}

export function parseGmailMessage(
  raw: RawGmailMessage,
  options: { metadataOnly?: boolean } = {}
): ParsedMessage {
  const headers = extractHeaders(raw.payload?.headers);
  const fromRaw = headers['from'] || '';
  const { name: fromName, email: fromEmail } = parseEmailAddress(fromRaw);
  const labelIds = raw.labelIds || [];
  const acc = { html: '', text: '', icsParts: [] as string[], attachments: [] as EmailAttachment[] };

  if (!options.metadataOnly) {
    walkParts(raw.payload, acc);
  }

  return {
    id: raw.id,
    threadId: raw.threadId,
    labelIds,
    snippet: decodeHtmlEntities(raw.snippet || ''),
    internalDate: Number(raw.internalDate || Date.now()),
    from: fromRaw,
    fromName,
    fromEmail,
    to: headers['to'] || '',
    cc: headers['cc'] || '',
    bcc: headers['bcc'] || '',
    subject: headers['subject'] || '(Nessun oggetto)',
    dateStr: headers['date'] || '',
    messageIdHeader: headers['message-id'] || '',
    referencesHeader: headers['references'] || '',
    htmlBody: acc.html,
    textBody: acc.text,
    attachments: acc.attachments,
    isUnread: labelIds.includes('UNREAD'),
    isStarred: labelIds.includes('STARRED'),
    isDraft: labelIds.includes('DRAFT'),
    listId: headers['list-id'] || '',
    listPost: headers['list-post'] || '',
    listUnsubscribe: headers['list-unsubscribe'] || '',
    precedence: headers['precedence'] || '',
    xGoogleGroupId: headers['x-google-group-id'] || '',
    deliveredTo: headers['delivered-to'] || '',
    dispositionNotificationTo: headers['disposition-notification-to'] || '',
    returnReceiptTo: headers['return-receipt-to'] || '',
    icsParts: acc.icsParts.length > 0 ? acc.icsParts : undefined,
  };
}

export interface GroupFilterOptions {
  userEmail?: string;
  knownGroupEmails?: string[];
}

const NEWSLETTER_OR_AUTO_LIST_RE =
  /\b(noreply|no-reply|donotreply|newsletter|marketing|promo|promotions|notifications?|alerts?|bounce|billing|invoices?|support|helpdesk|mailer|digest|sendgrid|mailchimp|hubspot|klaviyo|amazonses|mandrill|postmark|intercom|zendesk|freshdesk|mailgun)\b/i;

export function extractGroupInfoFromMessage(
  msg: ParsedMessage,
  options?: GroupFilterOptions
): { key: string; name: string; email: string; listId?: string; query: string } | null {
  const listIdRaw = (msg.listId || '').trim();
  const listPostRaw = (msg.listPost || '').trim();
  const xGroupId = (msg.xGoogleGroupId || '').trim();
  if (!listIdRaw && !xGroupId && !listPostRaw) return null;

  let email = '';
  const postMatch = listPostRaw.match(/<mailto:([^>\s]+@[^>\s]+)>/i);
  if (postMatch) {
    email = postMatch[1].trim().toLowerCase();
  }

  let listId = '';
  let labelName = '';
  if (listIdRaw) {
    const lidMatch = listIdRaw.match(/^(.*?)<([^>]+)>$/);
    if (lidMatch) {
      labelName = lidMatch[1].replace(/^["']|["']$/g, '').trim();
      listId = lidMatch[2].trim();
    } else {
      listId = listIdRaw.replace(/[<>]/g, '').trim();
    }
  }

  if (!email && listId) {
    // Convert List-Id like "amministrazione.gruppoks.it" or "team.googlegroups.com"
    const cleanLid = listId.replace(/\.googlegroups\.com$/i, '@googlegroups.com');
    if (cleanLid.includes('@')) {
      email = cleanLid.toLowerCase();
    } else if (listId.includes('.')) {
      const dotIdx = listId.indexOf('.');
      email = `${listId.slice(0, dotIdx)}@${listId.slice(dotIdx + 1)}`.toLowerCase();
    }
  }

  const knownSet = new Set(
    (options?.knownGroupEmails || []).map((g) => g.trim().toLowerCase()).filter(Boolean)
  );
  const isGoogleGroupHeader =
    Boolean(xGroupId) ||
    listId.toLowerCase().endsWith('.googlegroups.com') ||
    email.endsWith('@googlegroups.com');
  const isKnownGroup = Boolean(email && knownSet.has(email));

  if (!isGoogleGroupHeader && !isKnownGroup) {
    // Newsletters & marketing automation always carry List-Unsubscribe or bulk/noreply list IDs
    if (msg.listUnsubscribe && msg.listUnsubscribe.trim().length > 0) {
      return null;
    }
    if (
      NEWSLETTER_OR_AUTO_LIST_RE.test(listId) ||
      (email && NEWSLETTER_OR_AUTO_LIST_RE.test(email))
    ) {
      return null;
    }

    // Direct email sent To/Cc user@domain without targeting a group address in To/Cc
    const userEmailClean = (options?.userEmail || '').trim().toLowerCase();
    const toLower = (msg.to || '').toLowerCase();
    const ccLower = (msg.cc || '').toLowerCase();
    if (userEmailClean && (toLower.includes(userEmailClean) || ccLower.includes(userEmailClean))) {
      const sentToGroupAddress = Boolean(
        email && (toLower.includes(email) || ccLower.includes(email))
      );
      if (!sentToGroupAddress) {
        return null;
      }
    }
  }

  const display =
    labelName ||
    (email ? email.split('@')[0].replace(/[._-]+/g, ' ') : listId || `Gruppo ${xGroupId}`);
  const prettyName = display
    ? display.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : email || listId;

  const key = (email || listId || xGroupId).toLowerCase();
  const query = listId
    ? `list:${listId}`
    : email
    ? `(to:${email} OR cc:${email} OR deliveredto:${email})`
    : 'list:googlegroups.com';

  return {
    key,
    name: prettyName,
    email,
    listId: listId || undefined,
    query,
  };
}

export function isMessageRealGroupThread(
  msg: ParsedMessage,
  options?: GroupFilterOptions
): boolean {
  const known = (options?.knownGroupEmails || [])
    .map((g) => g.trim().toLowerCase())
    .filter(Boolean);
  if (known.length > 0) {
    const toLower = (msg.to || '').toLowerCase();
    const ccLower = (msg.cc || '').toLowerCase();
    const delLower = (msg.deliveredTo || '').toLowerCase();
    const lidLower = (msg.listId || '').toLowerCase();
    const matchesKnown = known.some(
      (g) =>
        toLower.includes(g) ||
        ccLower.includes(g) ||
        delLower.includes(g) ||
        lidLower.includes(g.replace('@', '.'))
    );
    if (matchesKnown) return true;
  }
  return extractGroupInfoFromMessage(msg, options) !== null;
}

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export const ZENO_TAG_LABEL_PREFIX = 'Tag/';

export const ZENO_TAG_PALETTE: { bg: string; text: string; name: string }[] = [
  { bg: '#4986e7', text: '#ffffff', name: 'Blu' },
  { bg: '#16a765', text: '#ffffff', name: 'Verde' },
  { bg: '#f2c960', text: '#000000', name: 'Giallo' },
  { bg: '#ff7537', text: '#ffffff', name: 'Arancio' },
  { bg: '#fb4c2f', text: '#ffffff', name: 'Rosso' },
  { bg: '#a479e2', text: '#ffffff', name: 'Viola' },
  { bg: '#b694e8', text: '#000000', name: 'Lavanda' },
  { bg: '#a4c2f4', text: '#000000', name: 'Azzurro' },
];

export function getTagDisplayName(rawName: string): string {
  return rawName.startsWith(ZENO_TAG_LABEL_PREFIX)
    ? rawName.slice(ZENO_TAG_LABEL_PREFIX.length)
    : rawName;
}

let cachedLabelsByToken: { token: string; labels: GmailLabel[]; fetchedAt: number } | null = null;

export function invalidateLabelsCache(): void {
  cachedLabelsByToken = null;
}

export async function listLabels(
  token: string,
  hydrateCounts = false,
  forceRefresh = false
): Promise<GmailLabel[]> {
  if (
    !forceRefresh &&
    cachedLabelsByToken &&
    cachedLabelsByToken.token === token &&
    Date.now() - cachedLabelsByToken.fetchedAt < 60_000
  ) {
    return cachedLabelsByToken.labels;
  }

  const data = await gmailFetch<{ labels?: GmailLabel[] }>(token, '/labels');
  const rawLabels = data.labels || [];
  if (!hydrateCounts) {
    cachedLabelsByToken = { token, labels: rawLabels, fetchedAt: Date.now() };
    return rawLabels;
  }

  const priorityIds = new Set(['INBOX', 'DRAFT', 'SENT', 'SPAM', 'TRASH', 'STARRED']);
  const toHydrate = rawLabels.filter((l) => priorityIds.has(l.id)).slice(0, 6);

  const hydrated = await runWithConcurrency(toHydrate, 2, async (l) => {
    try {
      return await gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(l.id)}`);
    } catch {
      return l;
    }
  });

  const map = new Map<string, GmailLabel>();
  for (const l of rawLabels) map.set(l.id, l);
  for (const l of hydrated) map.set(l.id, l);
  const result = Array.from(map.values());
  cachedLabelsByToken = { token, labels: result, fetchedAt: Date.now() };
  return result;
}

export async function hydrateUserLabelsCounts(
  token: string,
  labels: GmailLabel[]
): Promise<GmailLabel[]> {
  const userList = labels.filter((l) => l.type === 'user').slice(0, 60);
  if (userList.length === 0) return labels;
  const hydrated = await runWithConcurrency(userList, 4, async (l) => {
    try {
      return await gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(l.id)}`);
    } catch {
      return l;
    }
  });
  const map = new Map<string, GmailLabel>();
  for (const l of labels) map.set(l.id, l);
  for (const h of hydrated) map.set(h.id, h);
  return Array.from(map.values());
}

export async function createLabel(
  token: string,
  name: string,
  color?: { backgroundColor: string; textColor: string }
): Promise<GmailLabel> {
  cachedLabelsByToken = null;
  try {
    return await gmailFetch<GmailLabel>(token, '/labels', {
      method: 'POST',
      body: JSON.stringify({
        name,
        labelListVisibility: 'labelShow',
        messageListVisibility: 'show',
        ...(color ? { color } : {}),
      }),
    });
  } catch (err) {
    if (color) {
      return gmailFetch<GmailLabel>(token, '/labels', {
        method: 'POST',
        body: JSON.stringify({
          name,
          labelListVisibility: 'labelShow',
          messageListVisibility: 'show',
        }),
      });
    }
    throw err;
  }
}

export async function updateLabel(
  token: string,
  labelId: string,
  patch: {
    name?: string;
    color?: { backgroundColor: string; textColor: string } | null;
  }
): Promise<GmailLabel> {
  cachedLabelsByToken = null;
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.color !== undefined) body.color = patch.color;
  try {
    return await gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(labelId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (patch.color && patch.name) {
      return gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(labelId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: patch.name }),
      });
    }
    throw err;
  }
}

export async function deleteLabel(token: string, labelId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/labels/${encodeURIComponent(labelId)}`, {
    method: 'DELETE',
  });
}

export interface ListThreadsOptions {
  labelIds?: string[];
  q?: string;
  maxResults?: number;
  pageToken?: string;
  signal?: AbortSignal;
}

interface BatchThreadMeta {
  id: string;
  historyId?: string;
  messages?: RawGmailMessage[];
}

async function batchGetThreadsMetadata(
  token: string,
  threadIds: string[],
  metadataHeadersQuery: string,
  signal?: AbortSignal
): Promise<Map<string, BatchThreadMeta>> {
  const results = new Map<string, BatchThreadMeta>();
  if (threadIds.length === 0) return results;

  const CHUNK_SIZE = 50;
  for (let offset = 0; offset < threadIds.length; offset += CHUNK_SIZE) {
    if (signal?.aborted) break;
    const chunk = threadIds.slice(offset, offset + CHUNK_SIZE);
    const boundary = `zeno_batch_${Date.now()}_${offset}_${Math.random().toString(36).slice(2)}`;
    const bodyLines: string[] = [];

    for (let i = 0; i < chunk.length; i++) {
      const tid = chunk[i];
      bodyLines.push(`--${boundary}`);
      bodyLines.push('Content-Type: application/http');
      bodyLines.push(`Content-ID: <item-${offset + i}>`);
      bodyLines.push('');
      bodyLines.push(
        `GET /gmail/v1/users/me/threads/${encodeURIComponent(tid)}?format=metadata${metadataHeadersQuery} HTTP/1.1`
      );
      bodyLines.push('');
    }
    bodyLines.push(`--${boundary}--`);

    const res = await fetch('https://gmail.googleapis.com/batch/gmail/v1', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/mixed; boundary=${boundary}`,
      },
      body: bodyLines.join('\r\n'),
    });

    if (res.status === 401) {
      throw new WorkspaceAuthError();
    }
    if (!res.ok) {
      throw new Error(`Gmail batch error (${res.status})`);
    }

    const contentType = res.headers.get('content-type') || '';
    const boundaryMatch = contentType.match(/boundary=([^\s;]+)/i);
    if (!boundaryMatch) {
      throw new Error('Risposta batch non valida.');
    }
    const respBoundary = boundaryMatch[1].replace(/^"|"$/g, '');
    const rawText = await res.text();
    const parts = rawText.split(`--${respBoundary}`);

    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '--') continue;

      // Inner HTTP response starts after the outer MIME headers (first blank line)
      const outerSplit = trimmed.split(/\r?\n\r?\n/);
      if (outerSplit.length < 2) continue;

      const httpPart = outerSplit.slice(1).join('\r\n\r\n');
      const innerBlankIdx = httpPart.search(/\r?\n\r?\n/);
      if (innerBlankIdx < 0) continue;

      const httpHeaderBlock = httpPart.slice(0, innerBlankIdx);
      const httpBodyBlock = httpPart.slice(innerBlankIdx).trim();

      const statusLine = httpHeaderBlock.split(/\r?\n/)[0] || '';
      const statusMatch = statusLine.match(/HTTP\/\d\.\d\s+(\d{3})/);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 500;
      if (statusCode === 401) {
        throw new WorkspaceAuthError();
      }
      if (statusCode < 200 || statusCode >= 300 || !httpBodyBlock) continue;

      try {
        const parsed = JSON.parse(httpBodyBlock) as BatchThreadMeta;
        if (parsed?.id) {
          results.set(parsed.id, parsed);
        }
      } catch {
        // skip malformed batch entry; fallback will pick it up
      }
    }
  }

  return results;
}

export function compareThreadsNewestFirst(a: ThreadSummary, b: ThreadSummary): number {
  const diff = (b.lastMessage?.internalDate || 0) - (a.lastMessage?.internalDate || 0);
  if (diff !== 0) return diff;
  return Number(b.historyId || 0) - Number(a.historyId || 0);
}

export function sortThreadsNewestFirst(threads: ThreadSummary[]): ThreadSummary[] {
  const byId = new Map<string, ThreadSummary>();
  for (const t of threads) {
    if (!t?.id) continue;
    const prev = byId.get(t.id);
    if (!prev) {
      byId.set(t.id, t);
      continue;
    }
    const prevTs = prev.lastMessage?.internalDate || 0;
    const nextTs = t.lastMessage?.internalDate || 0;
    if (
      nextTs > prevTs ||
      (nextTs === prevTs && (t.messageCount || 0) >= (prev.messageCount || 0))
    ) {
      byId.set(t.id, t);
    }
  }
  return Array.from(byId.values()).sort(compareThreadsNewestFirst);
}

export async function listThreads(
  token: string,
  options: ListThreadsOptions = {}
): Promise<{
  threads: ThreadSummary[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
  latestHistoryId?: string;
}> {
  const params = new URLSearchParams();
  params.set('maxResults', String(options.maxResults ?? 20));
  if (options.pageToken) params.set('pageToken', options.pageToken);
  if (options.q && options.q.trim()) params.set('q', options.q.trim());
  if (options.labelIds && options.labelIds.length > 0) {
    for (const lid of options.labelIds) {
      params.append('labelIds', lid);
    }
  }

  const listRes = await gmailFetch<{
    threads?: { id: string; snippet: string; historyId?: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>(token, `/threads?${params.toString()}`, {}, { signal: options.signal });

  const rawThreads = listRes.threads || [];
  if (rawThreads.length === 0) {
    return { threads: [], nextPageToken: undefined, resultSizeEstimate: 0 };
  }

  const metadataHeadersQuery =
    '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=List-Id&metadataHeaders=List-Post&metadataHeaders=List-Unsubscribe&metadataHeaders=Precedence&metadataHeaders=X-Google-Group-Id&metadataHeaders=Delivered-To&metadataHeaders=Disposition-Notification-To&metadataHeaders=Return-Receipt-To';

  const metaById = new Map<string, BatchThreadMeta>();
  try {
    const batchMap = await batchGetThreadsMetadata(
      token,
      rawThreads.map((t) => t.id),
      metadataHeadersQuery,
      options.signal
    );
    for (const [k, v] of batchMap.entries()) {
      metaById.set(k, v);
    }
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    // Fallback below will fetch missing threads
  }

  const missingThreads = rawThreads.filter((t) => !metaById.has(t.id));
  if (missingThreads.length > 0) {
    await runWithConcurrency(missingThreads, 6, async (t) => {
      try {
        const meta = await gmailFetch<BatchThreadMeta>(
          token,
          `/threads/${encodeURIComponent(t.id)}?format=metadata${metadataHeadersQuery}`,
          {},
          { signal: options.signal }
        );
        if (meta?.id) {
          metaById.set(meta.id, meta);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
      }
      return null;
    });
  }

  const viewingTrash =
    Boolean(options.labelIds?.includes('TRASH')) ||
    /\bin:trash\b/i.test(options.q || '');

  let latestHistoryId: string | undefined;
  const threads: ThreadSummary[] = [];

  for (const t of rawThreads) {
    const meta = metaById.get(t.id);
    if (!meta) continue;
    const rawMsgs = meta.messages || [];
    const parsedMsgs = rawMsgs
      .map((m) => parseGmailMessage(m, { metadataOnly: true }))
      .sort((a, b) => a.internalDate - b.internalDate);
    if (parsedMsgs.length === 0) continue;

    const nonTrashedMsgs = viewingTrash
      ? parsedMsgs
      : parsedMsgs.filter((m) => !(m.labelIds || []).includes('TRASH'));
    const effectiveMsgs = nonTrashedMsgs.length > 0 ? nonTrashedMsgs : parsedMsgs;
    const effectiveIds = new Set(effectiveMsgs.map((m) => m.id));
    const effectiveRawMsgs = rawMsgs.filter((m) => effectiveIds.has(m.id));
    const lastMessage = effectiveMsgs[effectiveMsgs.length - 1];

    const hid = meta.historyId || t.historyId;
    if (hid && (!latestHistoryId || Number(hid) > Number(latestHistoryId))) {
      latestHistoryId = hid;
    }
    threads.push({
      id: meta.id,
      snippet: decodeHtmlEntities(lastMessage.snippet || t.snippet),
      historyId: hid,
      labelIds: Array.from(new Set(effectiveMsgs.flatMap((m) => m.labelIds || []))),
      messages: [],
      lastMessage,
      messageToList: effectiveMsgs.map((m) => ({ fromEmail: m.fromEmail, to: m.to })),
      isUnread: effectiveMsgs.some((m) => m.isUnread),
      isStarred: effectiveMsgs.some((m) => m.isStarred),
      hasAttachments: (effectiveRawMsgs.length > 0 ? effectiveRawMsgs : rawMsgs).some((m) =>
        hasNonInlineAttachmentInPart(m.payload)
      ),
      messageCount: effectiveMsgs.length,
    });
  }

  threads.sort(compareThreadsNewestFirst);

  return {
    threads,
    nextPageToken: listRes.nextPageToken,
    resultSizeEstimate: listRes.resultSizeEstimate,
    latestHistoryId,
  };
}

export async function getMailboxHistoryId(
  token: string,
  signal?: AbortSignal
): Promise<string | undefined> {
  try {
    const profile = await gmailFetch<{ historyId?: string }>(
      token,
      '/profile',
      {},
      { signal, maxRetries: 0 }
    );
    return profile.historyId;
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return undefined;
  }
}

export async function hasHistoryUpdatesSince(
  token: string,
  startHistoryId: string,
  signal?: AbortSignal
): Promise<{ changed: boolean; latestHistoryId?: string }> {
  try {
    const res = await gmailFetch<{
      history?: { id: string }[];
      historyId?: string;
    }>(
      token,
      `/history?startHistoryId=${encodeURIComponent(startHistoryId)}&maxResults=10`,
      {},
      { signal, maxRetries: 0 }
    );
    const hasChanges = Array.isArray(res.history) && res.history.length > 0;
    return {
      changed: hasChanges,
      latestHistoryId: res.historyId || startHistoryId,
    };
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return { changed: true };
  }
}

export async function getThread(token: string, threadId: string): Promise<ThreadSummary> {
  const full = await gmailFetch<{
    id: string;
    historyId?: string;
    messages?: RawGmailMessage[];
  }>(token, `/threads/${encodeURIComponent(threadId)}?format=full`);

  const parsedMsgs = (full.messages || [])
    .map((m) => parseGmailMessage(m, { metadataOnly: false }))
    .sort((a, b) => a.internalDate - b.internalDate);
  const lastMessage = parsedMsgs[parsedMsgs.length - 1];
  return {
    id: full.id,
    snippet: lastMessage?.snippet || '',
    historyId: full.historyId,
    labelIds: Array.from(new Set(parsedMsgs.flatMap((m) => m.labelIds || []))),
    messages: parsedMsgs,
    lastMessage,
    messageToList: parsedMsgs.map((m) => ({ fromEmail: m.fromEmail, to: m.to })),
    isUnread: parsedMsgs.some((m) => m.isUnread),
    isStarred: parsedMsgs.some((m) => m.isStarred),
    hasAttachments: parsedMsgs.some((m) => m.attachments.some((a) => !a.isInline)),
    messageCount: parsedMsgs.length,
  };
}

async function batchGetMessagesMetadata(
  token: string,
  messageIds: string[],
  metadataHeadersQuery: string,
  signal?: AbortSignal
): Promise<Map<string, RawGmailMessage>> {
  const results = new Map<string, RawGmailMessage>();
  if (messageIds.length === 0) return results;

  const CHUNK_SIZE = 50;
  for (let offset = 0; offset < messageIds.length; offset += CHUNK_SIZE) {
    if (signal?.aborted) break;
    const chunk = messageIds.slice(offset, offset + CHUNK_SIZE);
    const boundary = `zeno_msg_batch_${Date.now()}_${offset}_${Math.random().toString(36).slice(2)}`;
    const bodyLines: string[] = [];

    for (let i = 0; i < chunk.length; i++) {
      const mid = chunk[i];
      bodyLines.push(`--${boundary}`);
      bodyLines.push('Content-Type: application/http');
      bodyLines.push(`Content-ID: <msg-${offset + i}>`);
      bodyLines.push('');
      bodyLines.push(
        `GET /gmail/v1/users/me/messages/${encodeURIComponent(mid)}?format=metadata${metadataHeadersQuery} HTTP/1.1`
      );
      bodyLines.push('');
    }
    bodyLines.push(`--${boundary}--`);

    const res = await fetch('https://gmail.googleapis.com/batch/gmail/v1', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/mixed; boundary=${boundary}`,
      },
      body: bodyLines.join('\r\n'),
    });

    if (res.status === 401) {
      throw new WorkspaceAuthError();
    }
    if (!res.ok) {
      throw new Error(`Gmail message batch error (${res.status})`);
    }

    const contentType = res.headers.get('content-type') || '';
    const boundaryMatch = contentType.match(/boundary=([^\s;]+)/i);
    if (!boundaryMatch) {
      throw new Error('Risposta batch messaggi non valida.');
    }
    const respBoundary = boundaryMatch[1].replace(/^"|"$/g, '');
    const rawText = await res.text();
    const parts = rawText.split(`--${respBoundary}`);

    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '--') continue;

      const outerSplit = trimmed.split(/\r?\n\r?\n/);
      if (outerSplit.length < 2) continue;

      const httpPart = outerSplit.slice(1).join('\r\n\r\n');
      const innerBlankIdx = httpPart.search(/\r?\n\r?\n/);
      if (innerBlankIdx < 0) continue;

      const httpHeaderBlock = httpPart.slice(0, innerBlankIdx);
      const httpBodyBlock = httpPart.slice(innerBlankIdx).trim();

      const statusLine = httpHeaderBlock.split(/\r?\n/)[0] || '';
      const statusMatch = statusLine.match(/HTTP\/\d\.\d\s+(\d{3})/);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 500;
      if (statusCode === 401) {
        throw new WorkspaceAuthError();
      }
      if (statusCode < 200 || statusCode >= 300 || !httpBodyBlock) continue;

      try {
        const parsed = JSON.parse(httpBodyBlock) as RawGmailMessage;
        if (parsed?.id) {
          results.set(parsed.id, parsed);
        }
      } catch {
        // skip malformed batch entry
      }
    }
  }

  return results;
}

export async function listMessages(
  token: string,
  options: ListThreadsOptions = {}
): Promise<{
  threads: ThreadSummary[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
  latestHistoryId?: string;
}> {
  const params = new URLSearchParams();
  params.set('maxResults', String(options.maxResults ?? 20));
  if (options.pageToken) params.set('pageToken', options.pageToken);
  if (options.q && options.q.trim()) params.set('q', options.q.trim());
  if (options.labelIds && options.labelIds.length > 0) {
    for (const lid of options.labelIds) {
      params.append('labelIds', lid);
    }
  }

  const listRes = await gmailFetch<{
    messages?: { id: string; threadId: string }[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>(token, `/messages?${params.toString()}`, {}, { signal: options.signal });

  const rawMsgsList = listRes.messages || [];
  if (rawMsgsList.length === 0) {
    return { threads: [], nextPageToken: undefined, resultSizeEstimate: 0 };
  }

  const metadataHeadersQuery =
    '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=List-Id&metadataHeaders=List-Post&metadataHeaders=List-Unsubscribe&metadataHeaders=Precedence&metadataHeaders=X-Google-Group-Id&metadataHeaders=Delivered-To&metadataHeaders=Disposition-Notification-To&metadataHeaders=Return-Receipt-To';

  const metaById = new Map<string, RawGmailMessage>();
  try {
    const batchMap = await batchGetMessagesMetadata(
      token,
      rawMsgsList.map((m) => m.id),
      metadataHeadersQuery,
      options.signal
    );
    for (const [k, v] of batchMap.entries()) {
      metaById.set(k, v);
    }
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  const missingMsgs = rawMsgsList.filter((m) => !metaById.has(m.id));
  if (missingMsgs.length > 0) {
    await runWithConcurrency(missingMsgs, 6, async (m) => {
      try {
        const meta = await gmailFetch<RawGmailMessage>(
          token,
          `/messages/${encodeURIComponent(m.id)}?format=metadata${metadataHeadersQuery}`,
          {},
          { signal: options.signal }
        );
        if (meta?.id) {
          metaById.set(meta.id, meta);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
      }
      return null;
    });
  }

  let latestHistoryId: string | undefined;
  const items: ThreadSummary[] = [];

  for (const m of rawMsgsList) {
    const raw = metaById.get(m.id);
    if (!raw) continue;
    const parsed = parseGmailMessage(raw, { metadataOnly: true });
    const hid = raw.historyId;
    if (hid && (!latestHistoryId || Number(hid) > Number(latestHistoryId))) {
      latestHistoryId = hid;
    }
    items.push({
      id: parsed.id,
      snippet: decodeHtmlEntities(parsed.snippet),
      historyId: hid,
      labelIds: parsed.labelIds,
      messages: [],
      lastMessage: parsed,
      isUnread: parsed.isUnread,
      isStarred: parsed.isStarred,
      hasAttachments: hasNonInlineAttachmentInPart(raw.payload),
      messageCount: 1,
    });
  }

  items.sort(compareThreadsNewestFirst);

  return {
    threads: items,
    nextPageToken: listRes.nextPageToken,
    resultSizeEstimate: listRes.resultSizeEstimate,
    latestHistoryId,
  };
}

export async function getSingleMessageAsThread(
  token: string,
  messageId: string
): Promise<ThreadSummary> {
  const raw = await gmailFetch<RawGmailMessage>(
    token,
    `/messages/${encodeURIComponent(messageId)}?format=full`
  );
  const parsed = parseGmailMessage(raw, { metadataOnly: false });
  return {
    id: parsed.id,
    snippet: parsed.snippet,
    historyId: raw.historyId,
    labelIds: parsed.labelIds,
    messages: [parsed],
    lastMessage: parsed,
    isUnread: parsed.isUnread,
    isStarred: parsed.isStarred,
    hasAttachments: parsed.attachments.some((a) => !a.isInline),
    messageCount: 1,
  };
}

export async function modifyThreadLabels(
  token: string,
  threadId: string,
  addLabelIds: string[] = [],
  removeLabelIds: string[] = []
): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/threads/${encodeURIComponent(threadId)}/modify`, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  });
}

export async function modifyMessageLabels(
  token: string,
  messageId: string,
  addLabelIds: string[] = [],
  removeLabelIds: string[] = []
): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  });
}

export async function trashThread(token: string, threadId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/threads/${encodeURIComponent(threadId)}/trash`, {
    method: 'POST',
  });
}

export async function trashMessage(token: string, messageId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/trash`, {
    method: 'POST',
  });
}

export async function untrashThread(token: string, threadId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/threads/${encodeURIComponent(threadId)}/untrash`, {
    method: 'POST',
  });
}

export async function untrashMessage(token: string, messageId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/untrash`, {
    method: 'POST',
  });
}

export async function downloadAttachment(
  token: string,
  messageId: string,
  attachment: EmailAttachment
): Promise<Blob> {
  if (attachment.inlineBase64Data) {
    return base64UrlToBlob(attachment.inlineBase64Data, attachment.mimeType);
  }
  const res = await gmailFetch<{ data: string }>(
    token,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachment.attachmentId)}`
  );
  return base64UrlToBlob(res.data || '', attachment.mimeType);
}

export async function downloadAttachmentBytes(
  token: string,
  messageId: string,
  attachment: EmailAttachment
): Promise<Uint8Array> {
  const res = await gmailFetch<{ data: string }>(
    token,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachment.attachmentId)}`
  );
  const base64 = (res.data || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4;
  const padded = pad ? base64 + '='.repeat(4 - pad) : base64;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ComposePayload {
  from?: string;
  fromName?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  htmlBody: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: OutgoingAttachment[];
  dispositionNotificationTo?: string;
  autoSubmitted?: string;
}

interface InlineCidImage {
  cid: string;
  mimeType: string;
  base64Data: string;
  filename: string;
}

function extractInlineCidImages(html: string): {
  htmlWithCids: string;
  inlineImages: InlineCidImage[];
} {
  const inlineImages: InlineCidImage[] = [];
  const dataUriRegex = /src=(["'])(data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\r\n]+))\1/gi;

  const htmlWithCids = html.replace(
    dataUriRegex,
    (_full, quote: string, _dataUrl: string, mimeRaw: string, b64Raw: string) => {
      const idx = inlineImages.length;
      const mimeType = mimeRaw.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeRaw.toLowerCase();
      const ext = mimeType.split('/')[1] || 'png';
      const cid = `zeno-inline-${Date.now()}-${idx}@zeno.local`;
      inlineImages.push({
        cid,
        mimeType,
        base64Data: b64Raw.replace(/\s+/g, ''),
        filename: `inline-${idx + 1}.${ext}`,
      });
      return `src=${quote}cid:${cid}${quote}`;
    }
  );

  return { htmlWithCids, inlineImages };
}

function buildMimeMessage(payload: ComposePayload): string {
  const rand = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const boundaryMixed = `----=_ZenoMixed_${rand}`;
  const boundaryRelated = `----=_ZenoRelated_${rand}`;

  const lines: string[] = [
    `MIME-Version: 1.0`,
  ];
  if (payload.from && payload.from.trim().includes('@')) {
    lines.push(`From: ${formatMimeAddress(payload.fromName || '', payload.from)}`);
  }
  lines.push(`To: ${payload.to}`);
  if (payload.cc && payload.cc.trim()) lines.push(`Cc: ${payload.cc.trim()}`);
  if (payload.bcc && payload.bcc.trim()) lines.push(`Bcc: ${payload.bcc.trim()}`);
  lines.push(`Subject: ${encodeUtf8Header(payload.subject || '(Nessun oggetto)')}`);
  if (payload.inReplyTo) lines.push(`In-Reply-To: ${payload.inReplyTo}`);
  if (payload.references) lines.push(`References: ${payload.references}`);
  if (payload.dispositionNotificationTo && payload.dispositionNotificationTo.trim()) {
    const receiptAddr = payload.dispositionNotificationTo.trim();
    lines.push(`Disposition-Notification-To: ${receiptAddr}`);
    lines.push(`Return-Receipt-To: ${receiptAddr}`);
  }
  if (payload.autoSubmitted && payload.autoSubmitted.trim()) {
    lines.push(`Auto-Submitted: ${payload.autoSubmitted.trim()}`);
  }

  const { htmlWithCids, inlineImages } = extractInlineCidImages(payload.htmlBody || '');
  const hasAttachments = Boolean(payload.attachments && payload.attachments.length > 0);
  const hasInline = inlineImages.length > 0;

  if (!hasAttachments && !hasInline) {
    lines.push(`Content-Type: text/html; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: base64`);
    lines.push('');
    lines.push(toStandardBase64(htmlWithCids));
  } else if (!hasAttachments && hasInline) {
    lines.push(`Content-Type: multipart/related; boundary="${boundaryRelated}"`);
    lines.push('');
    lines.push(`--${boundaryRelated}`);
    lines.push(`Content-Type: text/html; charset="UTF-8"`);
    lines.push(`Content-Transfer-Encoding: base64`);
    lines.push('');
    lines.push(toStandardBase64(htmlWithCids));

    for (const img of inlineImages) {
      lines.push(`--${boundaryRelated}`);
      lines.push(`Content-Type: ${img.mimeType}; name="${img.filename}"`);
      lines.push(`Content-ID: <${img.cid}>`);
      lines.push(`Content-Disposition: inline; filename="${img.filename}"`);
      lines.push(`Content-Transfer-Encoding: base64`);
      lines.push('');
      lines.push(img.base64Data);
    }
    lines.push(`--${boundaryRelated}--`);
  } else {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundaryMixed}"`);
    lines.push('');

    if (hasInline) {
      lines.push(`--${boundaryMixed}`);
      lines.push(`Content-Type: multipart/related; boundary="${boundaryRelated}"`);
      lines.push('');
      lines.push(`--${boundaryRelated}`);
      lines.push(`Content-Type: text/html; charset="UTF-8"`);
      lines.push(`Content-Transfer-Encoding: base64`);
      lines.push('');
      lines.push(toStandardBase64(htmlWithCids));

      for (const img of inlineImages) {
        lines.push(`--${boundaryRelated}`);
        lines.push(`Content-Type: ${img.mimeType}; name="${img.filename}"`);
        lines.push(`Content-ID: <${img.cid}>`);
        lines.push(`Content-Disposition: inline; filename="${img.filename}"`);
        lines.push(`Content-Transfer-Encoding: base64`);
        lines.push('');
        lines.push(img.base64Data);
      }
      lines.push(`--${boundaryRelated}--`);
    } else {
      lines.push(`--${boundaryMixed}`);
      lines.push(`Content-Type: text/html; charset="UTF-8"`);
      lines.push(`Content-Transfer-Encoding: base64`);
      lines.push('');
      lines.push(toStandardBase64(htmlWithCids));
    }

    for (const att of payload.attachments!) {
      lines.push(`--${boundaryMixed}`);
      lines.push(
        `Content-Type: ${att.mimeType || 'application/octet-stream'}; name="${encodeUtf8Header(att.filename)}"`
      );
      lines.push(`Content-Disposition: attachment; filename="${encodeUtf8Header(att.filename)}"`);
      lines.push(`Content-Transfer-Encoding: base64`);
      lines.push('');
      lines.push(att.base64Content);
    }
    lines.push(`--${boundaryMixed}--`);
  }

  return lines.join('\r\n');
}

function toStandardBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function sendEmail(
  token: string,
  payload: ComposePayload
): Promise<{ id: string; threadId?: string }> {
  const mime = buildMimeMessage(payload);
  const raw = encodeBase64Url(mime);
  return gmailFetch<{ id: string; threadId?: string }>(token, '/messages/send', {
    method: 'POST',
    body: JSON.stringify({
      raw,
      ...(payload.threadId ? { threadId: payload.threadId } : {}),
    }),
  });
}

function escapeReceiptHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendReadReceiptConfirmation(
  token: string,
  params: {
    to: string;
    originalSubject: string;
    originalInternalDate?: number;
    originalMessageId?: string;
    threadId?: string;
    readerEmail?: string;
    readerName?: string;
  }
): Promise<{ id: string; threadId?: string }> {
  const readAt = new Date().toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const sentAt = params.originalInternalDate
    ? new Date(params.originalInternalDate).toLocaleString('it-IT', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  const readerLabel = params.readerName
    ? `${params.readerName}${params.readerEmail ? ` <${params.readerEmail}>` : ''}`
    : params.readerEmail || 'Destinatario';
  const subj = params.originalSubject?.trim() || '(Nessun oggetto)';

  const htmlBody = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #1e293b; font-size: 14px; line-height: 1.5;">
      <p style="margin: 0 0 10px 0;"><strong>Conferma di lettura / Read Receipt</strong></p>
      <p style="margin: 0 0 10px 0;">
        Il messaggio seguente è stato visualizzato da <strong>${escapeReceiptHtml(readerLabel)}</strong> il <strong>${escapeReceiptHtml(readAt)}</strong>.
      </p>
      <div style="border-left: 3px solid #0F6CBD; padding-left: 12px; color: #475569; font-size: 13px;">
        <div><strong>Oggetto:</strong> ${escapeReceiptHtml(subj)}</div>
        ${sentAt ? `<div><strong>Inviato il:</strong> ${escapeReceiptHtml(sentAt)}</div>` : ''}
      </div>
    </div>
  `.trim();

  return sendEmail(token, {
    to: params.to,
    subject: `Letto: ${subj}`,
    htmlBody,
    threadId: params.threadId,
    inReplyTo: params.originalMessageId || undefined,
    references: params.originalMessageId || undefined,
    autoSubmitted: 'auto-replied',
  });
}

export async function saveDraft(token: string, payload: ComposePayload): Promise<{ id: string }> {
  const mime = buildMimeMessage(payload);
  const raw = encodeBase64Url(mime);
  return gmailFetch<{ id: string }>(token, '/drafts', {
    method: 'POST',
    body: JSON.stringify({
      message: {
        raw,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
      },
    }),
  });
}

export async function updateDraft(
  token: string,
  draftId: string,
  payload: ComposePayload
): Promise<{ id: string }> {
  const mime = buildMimeMessage(payload);
  const raw = encodeBase64Url(mime);
  return gmailFetch<{ id: string }>(token, `/drafts/${encodeURIComponent(draftId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      message: {
        raw,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
      },
    }),
  });
}

export async function findDraftIdByMessageId(
  token: string,
  messageId: string,
  threadId?: string
): Promise<string | null> {
  let pageToken: string | undefined;
  let threadMatchFallback: string | null = null;

  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({ maxResults: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await gmailFetch<{
      drafts?: { id: string; message?: { id?: string; threadId?: string } }[];
      nextPageToken?: string;
    }>(token, `/drafts?${params.toString()}`);

    const list = res.drafts || [];
    for (const d of list) {
      if (d.message?.id === messageId) {
        return d.id;
      }
      if (!threadMatchFallback && threadId && d.message?.threadId === threadId) {
        threadMatchFallback = d.id;
      }
    }

    if (!res.nextPageToken) break;
    pageToken = res.nextPageToken;
  }

  return threadMatchFallback;
}

export async function sendDraft(
  token: string,
  draftId: string
): Promise<{ id: string; threadId?: string }> {
  cachedLabelsByToken = null;
  return gmailFetch<{ id: string; threadId?: string }>(token, '/drafts/send', {
    method: 'POST',
    body: JSON.stringify({ id: draftId }),
  });
}

export async function deleteDraft(token: string, draftId: string): Promise<void> {
  cachedLabelsByToken = null;
  await gmailFetch(token, `/drafts/${encodeURIComponent(draftId)}`, {
    method: 'DELETE',
  });
}

export async function downloadAttachmentStandardBase64(
  token: string,
  messageId: string,
  attachment: EmailAttachment
): Promise<string> {
  if (attachment.inlineBase64Data) {
    const std = attachment.inlineBase64Data.replace(/-/g, '+').replace(/_/g, '/');
    const pad = std.length % 4;
    return pad ? std + '='.repeat(4 - pad) : std;
  }
  const res = await gmailFetch<{ data: string }>(
    token,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachment.attachmentId)}`
  );
  const std = (res.data || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = std.length % 4;
  return pad ? std + '='.repeat(4 - pad) : std;
}

export async function getInboxStatus(
  token: string
): Promise<{ unreadCount: number; totalCount: number }> {
  const label = await gmailFetch<GmailLabel>(token, '/labels/INBOX');
  return {
    unreadCount: label.messagesUnread ?? label.threadsUnread ?? 0,
    totalCount: label.messagesTotal ?? label.threadsTotal ?? 0,
  };
}

function formatMimeAddress(name: string, email: string): string {
  const cleanEmail = email.trim();
  const cleanName = name.trim().replace(/"/g, '');
  if (cleanEmail && cleanEmail.includes('@')) {
    if (!cleanName || cleanName.toLowerCase() === cleanEmail.toLowerCase()) {
      return cleanEmail;
    }
    return `${encodeUtf8Header(cleanName)} <${cleanEmail}>`;
  }
  return cleanName ? `${encodeUtf8Header(cleanName)} <archivio@pst.local>` : 'archivio@pst.local';
}

export interface ImportPstEmailPayload {
  fromName: string;
  fromEmail: string;
  to: string;
  cc?: string;
  subject: string;
  deliveryTime: number;
  htmlBody?: string;
  textBody?: string;
  attachments?: OutgoingAttachment[];
  labelIds: string[];
  markAsUnread?: boolean;
}

export async function importEmailToGmail(
  token: string,
  payload: ImportPstEmailPayload,
  options?: {
    signal?: AbortSignal;
    onRateLimitWait?: (waitMs: number, attempt: number) => void;
  }
): Promise<{ id: string }> {
  const boundaryMixed = `----=_ZenoImport_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const dateHeader = new Date(payload.deliveryTime || Date.now()).toUTCString();
  const lines: string[] = [
    'MIME-Version: 1.0',
    `Date: ${dateHeader}`,
    `From: ${formatMimeAddress(payload.fromName, payload.fromEmail)}`,
    `To: ${payload.to?.trim() ? payload.to.trim() : 'undisclosed-recipients:;'}`,
  ];
  if (payload.cc && payload.cc.trim()) {
    lines.push(`Cc: ${payload.cc.trim()}`);
  }
  lines.push(`Subject: ${encodeUtf8Header(payload.subject || '(Nessun oggetto)')}`);

  const hasHtml = Boolean(payload.htmlBody && payload.htmlBody.trim());
  const contentType = hasHtml ? 'text/html; charset="UTF-8"' : 'text/plain; charset="UTF-8"';
  const bodyContent = hasHtml ? payload.htmlBody! : payload.textBody || '';
  const hasAttachments = payload.attachments && payload.attachments.length > 0;

  if (!hasAttachments) {
    lines.push(`Content-Type: ${contentType}`);
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(toStandardBase64(bodyContent));
  } else {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundaryMixed}"`);
    lines.push('');
    lines.push(`--${boundaryMixed}`);
    lines.push(`Content-Type: ${contentType}`);
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(toStandardBase64(bodyContent));

    for (const att of payload.attachments!) {
      lines.push(`--${boundaryMixed}`);
      lines.push(
        `Content-Type: ${att.mimeType || 'application/octet-stream'}; name="${encodeUtf8Header(att.filename)}"`
      );
      lines.push(`Content-Disposition: attachment; filename="${encodeUtf8Header(att.filename)}"`);
      lines.push('Content-Transfer-Encoding: base64');
      lines.push('');
      lines.push(att.base64Content);
    }
    lines.push(`--${boundaryMixed}--`);
  }

  const raw = encodeBase64Url(lines.join('\r\n'));
  const finalLabels = Array.from(
    new Set([
      ...payload.labelIds,
      ...(payload.markAsUnread ? ['UNREAD'] : []),
    ])
  );

  return gmailFetch<{ id: string }>(
    token,
    '/messages/import?internalDateSource=dateHeader',
    {
      method: 'POST',
      body: JSON.stringify({
        raw,
        labelIds: finalLabels,
      }),
    },
    {
      maxRetries: 5,
      signal: options?.signal,
      onRateLimitWait: options?.onRateLimitWait,
    }
  );
}

// ==========================================
// GMAIL VACATION / OUT-OF-OFFICE AUTO-RESPONDER
// ==========================================

export interface GmailVacationSettings {
  enableAutoReply: boolean;
  responseSubject?: string;
  responseBodyPlainText?: string;
  responseBodyHtml?: string;
  restrictToContacts?: boolean;
  restrictToDomain?: boolean;
  startTime?: string; // epoch milliseconds as string
  endTime?: string; // epoch milliseconds as string
}

export interface GmailSendAsAlias {
  sendAsEmail: string;
  displayName?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
  verificationStatus?: string;
}

const sendAsAliasesCacheByToken = new Map<string, GmailSendAsAlias[]>();
const sendAsAliasesInFlightByToken = new Map<string, Promise<GmailSendAsAlias[]>>();

/**
 * Read-only fetch of Gmail sendAs aliases for the active token.
 * Fails silently (returns []) on 403/network/parse errors so composing is never blocked.
 */
export async function listSendAsAliases(token: string): Promise<GmailSendAsAlias[]> {
  if (!token) return [];
  const cached = sendAsAliasesCacheByToken.get(token);
  if (cached) return cached;

  const inFlight = sendAsAliasesInFlightByToken.get(token);
  if (inFlight) return inFlight;

  const req = (async () => {
    try {
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { sendAs?: GmailSendAsAlias[] };
      const list = Array.isArray(data.sendAs)
        ? data.sendAs
            .filter((item) => Boolean(item && typeof item.sendAsEmail === 'string' && item.sendAsEmail.includes('@')))
            .map((item) => ({
              sendAsEmail: item.sendAsEmail.trim().toLowerCase(),
              displayName: typeof item.displayName === 'string' ? item.displayName.trim() : undefined,
              isPrimary: Boolean(item.isPrimary),
              isDefault: Boolean(item.isDefault),
              verificationStatus:
                typeof item.verificationStatus === 'string' ? item.verificationStatus : undefined,
            }))
        : [];
      sendAsAliasesCacheByToken.set(token, list);
      return list;
    } catch {
      return [];
    } finally {
      sendAsAliasesInFlightByToken.delete(token);
    }
  })();

  sendAsAliasesInFlightByToken.set(token, req);
  return req;
}

export async function getVacationSettings(token: string): Promise<GmailVacationSettings> {
  return gmailFetch<GmailVacationSettings>(token, '/settings/vacation');
}

export async function updateVacationSettings(
  token: string,
  settings: GmailVacationSettings
): Promise<GmailVacationSettings> {
  const payload: GmailVacationSettings = {
    enableAutoReply: Boolean(settings.enableAutoReply),
    responseSubject: settings.responseSubject || '',
    responseBodyPlainText: settings.responseBodyPlainText || '',
    responseBodyHtml: settings.responseBodyHtml || '',
    restrictToContacts: Boolean(settings.restrictToContacts),
    restrictToDomain: Boolean(settings.restrictToDomain),
  };
  if (settings.startTime && /^\d+$/.test(settings.startTime)) {
    payload.startTime = settings.startTime;
  }
  if (settings.endTime && /^\d+$/.test(settings.endTime)) {
    payload.endTime = settings.endTime;
  }
  return gmailFetch<GmailVacationSettings>(token, '/settings/vacation', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function detectActiveVacationStatus(
  settings: GmailVacationSettings | null | undefined,
  preferredType: 'ferie' | 'malattia' | 'other' = 'ferie',
  nowMs = Date.now()
): { active: boolean; absenceType: 'none' | 'ferie' | 'malattia'; endMs: number } {
  if (!settings || !settings.enableAutoReply) {
    return { active: false, absenceType: 'none', endMs: 0 };
  }

  const startMs = settings.startTime ? Number(settings.startTime) : 0;
  const endMs = settings.endTime ? Number(settings.endTime) : 0;

  if (startMs > 0 && nowMs < startMs) {
    return { active: false, absenceType: 'none', endMs: 0 };
  }
  if (endMs > 0 && nowMs > endMs) {
    return { active: false, absenceType: 'none', endMs: 0 };
  }

  const combinedText = `${settings.responseSubject || ''} ${
    settings.responseBodyPlainText || ''
  } ${settings.responseBodyHtml || ''}`.toLowerCase();

  let absenceType: 'ferie' | 'malattia' = preferredType === 'malattia' ? 'malattia' : 'ferie';
  if (
    preferredType === 'other' &&
    /\b(malatt|infortun|indispost|ospedal|medic|sick|illness|assenza per salute)\b/i.test(
      combinedText
    )
  ) {
    absenceType = 'malattia';
  } else if (preferredType === 'malattia') {
    absenceType = 'malattia';
  }

  return {
    active: true,
    absenceType,
    endMs: endMs > 0 ? endMs : 0,
  };
}

// ==========================================
// NEWSLETTER UNSUBSCRIBE PARSER & GMAIL FILTERS (1-CLICK RULES)
// ==========================================

export interface ParsedListUnsubscribe {
  httpsUrl?: string;
  mailto?: {
    to: string;
    subject: string;
    body: string;
    rawUri: string;
  };
}

export function parseListUnsubscribe(headerValue?: string | null): ParsedListUnsubscribe {
  if (!headerValue || !headerValue.trim()) return {};

  const candidates: string[] = [];
  const bracketMatches = headerValue.matchAll(/<([^>]+)>/g);
  for (const m of bracketMatches) {
    if (m[1]) candidates.push(m[1].trim());
  }
  if (candidates.length === 0) {
    for (const token of headerValue.split(/[,\s]+/)) {
      const clean = token.trim();
      if (clean) candidates.push(clean);
    }
  }

  const out: ParsedListUnsubscribe = {};

  for (const raw of candidates) {
    const lower = raw.toLowerCase();
    if (!out.httpsUrl && (lower.startsWith('https://') || lower.startsWith('http://'))) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          out.httpsUrl = parsed.toString();
        }
      } catch {
        // ignore invalid URL
      }
    } else if (!out.mailto && lower.startsWith('mailto:')) {
      const withoutScheme = raw.slice(7);
      const qIdx = withoutScheme.indexOf('?');
      const toPartRaw = qIdx >= 0 ? withoutScheme.slice(0, qIdx) : withoutScheme;
      const queryPart = qIdx >= 0 ? withoutScheme.slice(qIdx + 1) : '';
      let toEmail = toPartRaw.trim();
      try {
        toEmail = decodeURIComponent(toEmail).trim();
      } catch {
        // keep raw
      }
      if (toEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        const params = new URLSearchParams(queryPart);
        const subject = (params.get('subject') || params.get('Subject') || 'Unsubscribe').trim();
        const body = (
          params.get('body') ||
          params.get('Body') ||
          'Please unsubscribe this email address from your mailing list.'
        ).trim();
        out.mailto = {
          to: toEmail,
          subject: subject || 'Unsubscribe',
          body,
          rawUri: raw,
        };
      }
    }
  }

  return out;
}

export interface GmailFilterCriteria {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  negatedQuery?: string;
  hasAttachment?: boolean;
  excludeChats?: boolean;
}

export interface GmailFilterAction {
  addLabelIds?: string[];
  removeLabelIds?: string[];
  forward?: string;
}

export interface GmailFilter {
  id: string;
  criteria: GmailFilterCriteria;
  action: GmailFilterAction;
}

export async function listGmailFilters(token: string): Promise<GmailFilter[]> {
  try {
    const res = await gmailFetch<{ filter?: GmailFilter[] }>(token, '/settings/filters');
    return res.filter || [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/insufficient|permission|scope|403/i.test(msg)) {
      throw new Error(
        'Permesso impostazioni Gmail non autorizzato. Esci e rientra con Google per abilitare la gestione delle regole.'
      );
    }
    throw err;
  }
}

export async function createGmailFilter(
  token: string,
  payload: {
    criteria: GmailFilterCriteria;
    action: GmailFilterAction;
  }
): Promise<GmailFilter> {
  const criteria: GmailFilterCriteria = {};
  if (payload.criteria.from?.trim()) criteria.from = payload.criteria.from.trim();
  if (payload.criteria.to?.trim()) criteria.to = payload.criteria.to.trim();
  if (payload.criteria.subject?.trim()) criteria.subject = payload.criteria.subject.trim();
  if (payload.criteria.query?.trim()) criteria.query = payload.criteria.query.trim();
  if (payload.criteria.negatedQuery?.trim()) criteria.negatedQuery = payload.criteria.negatedQuery.trim();
  if (payload.criteria.hasAttachment) criteria.hasAttachment = true;
  if (payload.criteria.excludeChats) criteria.excludeChats = true;

  const action: GmailFilterAction = {};
  const addIds = (payload.action.addLabelIds || []).filter(Boolean);
  const removeIds = (payload.action.removeLabelIds || []).filter(Boolean);
  if (addIds.length > 0) action.addLabelIds = Array.from(new Set(addIds));
  if (removeIds.length > 0) action.removeLabelIds = Array.from(new Set(removeIds));
  if (payload.action.forward?.trim()) action.forward = payload.action.forward.trim();

  if (!action.addLabelIds && !action.removeLabelIds && !action.forward) {
    throw new Error('Seleziona almeno un’azione per la regola Gmail.');
  }

  try {
    return await gmailFetch<GmailFilter>(token, '/settings/filters', {
      method: 'POST',
      body: JSON.stringify({ criteria, action }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/already exists/i.test(msg)) {
      throw new Error('Esiste già una regola Gmail identica per questi criteri.');
    }
    if (/insufficient|permission|scope|403/i.test(msg)) {
      throw new Error(
        'Permesso impostazioni Gmail non autorizzato. Esci e rientra con Google per creare regole automatiche.'
      );
    }
    throw err;
  }
}

export async function deleteGmailFilter(token: string, filterId: string): Promise<void> {
  try {
    await gmailFetch(token, `/settings/filters/${encodeURIComponent(filterId)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/insufficient|permission|scope|403/i.test(msg)) {
      throw new Error(
        'Permesso impostazioni Gmail non autorizzato. Esci e rientra con Google per eliminare la regola.'
      );
    }
    throw err;
  }
}



