import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './workspaceAuth';
import {
  emailToPresenceId,
  extractEmailDomain,
  isInternalWorkspaceDomain,
  isPublicMailDomain,
  normalizeEmailKey,
} from './presenceService';
import {
  commitRestWrites,
  getDocumentRest,
  REST_SERVER_TIMESTAMP,
  runQueryRest,
} from './firestoreRest';
import {
  createTask,
  getGoogleSpreadsheetValues,
  listTasks,
  updateGoogleSpreadsheetValues,
  updateTask,
} from './workspaceApis';

// ==========================================
// CONSTANTS & TYPES
// ==========================================

export const COLLAB_DRAFTS_COLLECTION = 'zeno_collab_drafts';
export const LIVE_BLOCKS_COLLECTION = 'zeno_live_blocks';
export const COLLAB_DRAFTS_MUTATED_EVENT = 'zeno:collab-drafts-mutated';
export const LIVE_BLOCKS_MUTATED_EVENT = 'zeno:live-blocks-mutated';

export const COLLAB_CURSOR_IDLE_MS = 45_000;
export const COLLAB_CURSOR_THROTTLE_MS = 1_150;
export const COLLAB_DRAFT_SAVE_DEBOUNCE_MS = 1_050;

export const PROGRESS_STATUS_OPTIONS = [
  'Da fare',
  'In corso',
  'In revisione',
  'Completato',
] as const;

export type CollabFieldName = 'to' | 'cc' | 'bcc' | 'subject' | 'editor' | 'idle';
export type CollabDraftStatus = 'draft' | 'sent';
export type CollabReviewStatus = 'editing' | 'ready';
export type LiveBlockKind = 'poll' | 'checklist' | 'table';
export type LiveBlockStatus = 'open' | 'locked';
export type LiveBlockSyncProvider = 'none' | 'tasks' | 'sheets';
export type ApprovalState = 'pending' | 'approved' | 'rejected';

export interface CollabMember {
  email: string;
  emailHash: string;
  name: string;
  color: string;
}

export interface ZenoCollabDraft {
  id: string;
  ownerUid: string;
  ownerEmail: string;
  ownerEmailHash: string;
  ownerName: string;
  workspaceDomain: string;
  collaboratorHashes: string[];
  collaborators: CollabMember[];
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyHtml: string;
  liveBlockIds: string[];
  status: CollabDraftStatus;
  reviewStatus: CollabReviewStatus;
  sentThreadId: string;
  gmailDraftId: string;
  revision: number;
  commentCount: number;
  unresolvedCommentCount: number;
  lastEditorUid: string;
  lastEditorEmail: string;
  lastEditorName: string;
  lastEditorSessionId: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoCollabCursor {
  emailHash: string;
  ownerUid: string;
  email: string;
  name: string;
  color: string;
  field: CollabFieldName;
  charOffset: number;
  selectionEnd: number;
  caretX: number;
  caretY: number;
  active: boolean;
  updatedAtMs: number;
}

export interface ZenoCollabComment {
  id: string;
  draftId: string;
  authorUid: string;
  authorEmail: string;
  authorEmailHash: string;
  authorName: string;
  authorColor: string;
  quote: string;
  body: string;
  resolved: boolean;
  resolvedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LivePollOption {
  id: string;
  label: string;
}

export interface LiveChecklistItem {
  id: string;
  text: string;
  done: boolean;
  approval: ApprovalState;
  note: string;
  updatedByName: string;
  updatedAtMs: number;
  googleTaskId: string;
}

export interface LiveTableRow {
  id: string;
  cells: string[];
  status: string;
  updatedByName: string;
  updatedAtMs: number;
}

export interface ZenoLiveBlock {
  id: string;
  kind: LiveBlockKind;
  title: string;
  subtitle: string;
  status: LiveBlockStatus;
  ownerUid: string;
  ownerEmail: string;
  ownerEmailHash: string;
  ownerName: string;
  workspaceDomain: string;
  allowOrgAccess: boolean;
  participantHashes: string[];
  allowMultiple: boolean;
  approvalMode: boolean;
  options: LivePollOption[];
  items: LiveChecklistItem[];
  columns: string[];
  rows: LiveTableRow[];
  syncProvider: LiveBlockSyncProvider;
  syncResourceId: string;
  syncSubId: string;
  syncTitle: string;
  syncUrl: string;
  lastSyncedAtMs: number;
  pendingExternalPush: boolean;
  lastUpdatedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoLiveBlockVote {
  blockId: string;
  voterUid: string;
  voterEmail: string;
  voterEmailHash: string;
  voterName: string;
  optionIds: string[];
  updatedAtMs: number;
}

// ==========================================
// HELPERS & SANITIZATION
// ==========================================

const COLLAB_COLORS = [
  '#ea580c', // orange
  '#2563eb', // blue
  '#059669', // emerald
  '#7c3aed', // violet
  '#db2777', // pink
  '#0891b2', // cyan
  '#ca8a04', // amber
  '#dc2626', // red
];

export function getCollaboratorColor(email: string): string {
  const key = normalizeEmailKey(email);
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

export function generateCollabSessionId(): string {
  return `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function generateDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 6);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function clampInt(value: unknown, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function parseTimestampMs(raw: unknown): number {
  if (!raw) return 0;
  if (raw instanceof Timestamp) return raw.toMillis();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof raw === 'object' && raw !== null && 'seconds' in raw) {
    const s = Number((raw as { seconds: unknown }).seconds);
    if (Number.isFinite(s)) return s * 1000;
  }
  return 0;
}

function sanitizeSyncUrl(raw: unknown): string {
  const value = clampString(raw, 500).trim();
  return value.startsWith('https://') ? value : '';
}

function emitDomEvent(name: string, detail?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    // ignore dispatch failure
  }
}

function requireVerifiedAuth(): { uid: string; email: string; displayName: string } {
  const user = auth.currentUser;
  if (!user || !user.email || !user.emailVerified) {
    throw new Error('Sessione Workspace non verificata. Ricarica o effettua di nuovo l’accesso.');
  }
  return {
    uid: user.uid,
    email: normalizeEmailKey(user.email),
    displayName: clampString(user.displayName || user.email.split('@')[0] || 'Collega', 120),
  };
}

export function canInviteCollabEmail(
  selfEmail: string,
  candidateEmail: string
): { allowed: boolean; reason?: string; normalized: string } {
  const selfNorm = normalizeEmailKey(selfEmail);
  const candNorm = normalizeEmailKey(candidateEmail);
  if (!candNorm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candNorm)) {
    return { allowed: false, reason: 'Inserisci un indirizzo email valido.', normalized: candNorm };
  }
  if (candNorm === selfNorm) {
    return { allowed: false, reason: 'Sei già il proprietario della bozza.', normalized: candNorm };
  }
  const selfDomain = extractEmailDomain(selfNorm);
  const candDomain = extractEmailDomain(candNorm);
  if (isPublicMailDomain(selfDomain)) {
    return {
      allowed: false,
      reason: 'Il co-authoring è disponibile solo per account Google Workspace aziendali.',
      normalized: candNorm,
    };
  }
  if (isPublicMailDomain(candDomain)) {
    return {
      allowed: false,
      reason: 'Puoi invitare solo colleghi con indirizzo aziendale Workspace.',
      normalized: candNorm,
    };
  }
  const sameOrg =
    selfDomain === candDomain ||
    (isInternalWorkspaceDomain(selfDomain) && isInternalWorkspaceDomain(candDomain));
  if (!sameOrg) {
    return {
      allowed: false,
      reason: `Dominio esterno (${candDomain}): puoi collaborare solo con colleghi della tua organizzazione.`,
      normalized: candNorm,
    };
  }
  return { allowed: true, normalized: candNorm };
}

export function extractEmailsFromHeaderList(...headers: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const emailRegex = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
  for (const h of headers) {
    if (!h) continue;
    const matches = h.match(emailRegex);
    if (!matches) continue;
    for (const raw of matches) {
      const norm = normalizeEmailKey(raw);
      if (norm) seen.add(norm);
    }
  }
  return Array.from(seen);
}

// ==========================================
// CONTENTEDITABLE CARET MAPPING HELPERS
// ==========================================

export function getEditorCharOffsets(editor: HTMLElement): { start: number; end: number } | null {
  const doc = editor.ownerDocument;
  const sel = doc.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
    return null;
  }
  const measureTo = (container: Node, offset: number): number => {
    const pre = doc.createRange();
    pre.selectNodeContents(editor);
    pre.setEnd(container, offset);
    return pre.toString().length;
  };
  const start = clampInt(measureTo(range.startContainer, range.startOffset), 0, 120000);
  const end = clampInt(measureTo(range.endContainer, range.endOffset), 0, 120000);
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

function locateTextPosition(
  editor: HTMLElement,
  targetOffset: number
): { node: Node; offset: number } | null {
  const doc = editor.ownerDocument;
  const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, targetOffset);
  let lastText: Text | null = null;
  let current = walker.nextNode() as Text | null;
  while (current) {
    const len = current.data.length;
    if (remaining <= len) {
      return { node: current, offset: remaining };
    }
    remaining -= len;
    lastText = current;
    current = walker.nextNode() as Text | null;
  }
  if (lastText) {
    return { node: lastText, offset: lastText.data.length };
  }
  return { node: editor, offset: editor.childNodes.length };
}

export function restoreEditorCharOffsets(
  editor: HTMLElement,
  start: number,
  end: number
): void {
  const doc = editor.ownerDocument;
  const sel = doc.getSelection();
  if (!sel) return;
  const startPos = locateTextPosition(editor, start);
  const endPos = locateTextPosition(editor, Math.max(start, end));
  if (!startPos || !endPos) return;
  try {
    const range = doc.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore invalid restored offset
  }
}

export function measureCharOffsetCoords(
  editor: HTMLElement,
  charOffset: number
): { x: number; y: number; height: number } | null {
  const pos = locateTextPosition(editor, charOffset);
  if (!pos) return null;
  const editorRect = editor.getBoundingClientRect();
  if (editorRect.width === 0 && editorRect.height === 0) return null;
  try {
    const range = editor.ownerDocument.createRange();
    range.setStart(pos.node, pos.offset);
    range.collapse(true);
    let rect = range.getClientRects()[0] || range.getBoundingClientRect();
    if ((!rect || (rect.width === 0 && rect.height === 0)) && pos.node.nodeType === Node.TEXT_NODE) {
      const textNode = pos.node as Text;
      if (textNode.data.length > 0) {
        const probe = editor.ownerDocument.createRange();
        const s = Math.max(0, Math.min(pos.offset - 1, textNode.data.length - 1));
        probe.setStart(textNode, s);
        probe.setEnd(textNode, Math.min(s + 1, textNode.data.length));
        const probeRect = probe.getClientRects()[0] || probe.getBoundingClientRect();
        if (probeRect && probeRect.height > 0) {
          rect = new DOMRect(
            pos.offset > s ? probeRect.right : probeRect.left,
            probeRect.top,
            2,
            probeRect.height
          );
        }
      }
    }
    if (!rect || rect.height === 0) {
      return { x: 16, y: 14, height: 18 };
    }
    const x = Math.max(4, Math.min(editor.scrollWidth - 8, rect.left - editorRect.left + editor.scrollLeft));
    const y = Math.max(4, Math.min(Math.max(editor.scrollHeight, 40000), rect.top - editorRect.top + editor.scrollTop));
    return { x: Math.round(x), y: Math.round(y), height: Math.max(15, Math.min(28, Math.round(rect.height))) };
  } catch {
    return null;
  }
}

// ==========================================
// DECODERS & NORMALIZERS
// ==========================================

function decodeMember(raw: unknown): CollabMember | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const email = normalizeEmailKey(clampString(obj.email, 254));
  const emailHash = clampString(obj.emailHash, 64).toLowerCase();
  if (!email || !emailHash) return null;
  const name = clampString(obj.name, 120) || email.split('@')[0];
  const color = clampString(obj.color, 20) || getCollaboratorColor(email);
  return { email, emailHash, name, color };
}

function decodeCollabDraft(id: string, data: Record<string, unknown>): ZenoCollabDraft {
  const collaborators = Array.isArray(data.collaborators)
    ? data.collaborators.map(decodeMember).filter((m): m is CollabMember => Boolean(m)).slice(0, 15)
    : [];
  const collaboratorHashes = Array.isArray(data.collaboratorHashes)
    ? data.collaboratorHashes.map((h) => clampString(h, 64).toLowerCase()).filter(Boolean).slice(0, 15)
    : collaborators.map((c) => c.emailHash);
  const liveBlockIds = Array.isArray(data.liveBlockIds)
    ? Array.from(new Set(data.liveBlockIds.map((b) => clampString(b, 128).trim()).filter(Boolean))).slice(0, 8)
    : [];
  return {
    id: clampString(data.id, 128) || id,
    ownerUid: clampString(data.ownerUid, 128),
    ownerEmail: normalizeEmailKey(clampString(data.ownerEmail, 254)),
    ownerEmailHash: clampString(data.ownerEmailHash, 64).toLowerCase(),
    ownerName: clampString(data.ownerName, 120) || 'Proprietario',
    workspaceDomain: clampString(data.workspaceDomain, 120).toLowerCase(),
    collaboratorHashes,
    collaborators,
    to: clampString(data.to, 4000),
    cc: clampString(data.cc, 4000),
    bcc: clampString(data.bcc, 4000),
    subject: clampString(data.subject, 500),
    bodyHtml: clampString(data.bodyHtml, 120000),
    liveBlockIds,
    status: data.status === 'sent' ? 'sent' : 'draft',
    reviewStatus: data.reviewStatus === 'ready' ? 'ready' : 'editing',
    sentThreadId: clampString(data.sentThreadId, 128),
    gmailDraftId: clampString(data.gmailDraftId, 128),
    revision: clampInt(data.revision, 0, 1_000_000),
    commentCount: clampInt(data.commentCount, 0, 5_000),
    unresolvedCommentCount: clampInt(data.unresolvedCommentCount, 0, 5_000),
    lastEditorUid: clampString(data.lastEditorUid, 128),
    lastEditorEmail: normalizeEmailKey(clampString(data.lastEditorEmail, 254)),
    lastEditorName: clampString(data.lastEditorName, 120),
    lastEditorSessionId: clampString(data.lastEditorSessionId, 80),
    createdAtMs: parseTimestampMs(data.createdAt),
    updatedAtMs: parseTimestampMs(data.updatedAt),
  };
}

function decodeCollabCursor(id: string, data: Record<string, unknown>): ZenoCollabCursor {
  const fieldRaw = clampString(data.field, 20);
  const field: CollabFieldName =
    fieldRaw === 'to' ||
    fieldRaw === 'cc' ||
    fieldRaw === 'bcc' ||
    fieldRaw === 'subject' ||
    fieldRaw === 'editor'
      ? fieldRaw
      : 'idle';
  const email = normalizeEmailKey(clampString(data.email, 254));
  return {
    emailHash: clampString(data.emailHash, 64).toLowerCase() || id,
    ownerUid: clampString(data.ownerUid, 128),
    email,
    name: clampString(data.name, 120) || email.split('@')[0] || 'Collega',
    color: clampString(data.color, 20) || getCollaboratorColor(email),
    field,
    charOffset: clampInt(data.charOffset, 0, 120000),
    selectionEnd: clampInt(data.selectionEnd, 0, 120000),
    caretX: clampInt(data.caretX, 0, 10000),
    caretY: clampInt(data.caretY, 0, 50000),
    active: Boolean(data.active),
    updatedAtMs: parseTimestampMs(data.updatedAt),
  };
}

function decodeCollabComment(id: string, data: Record<string, unknown>): ZenoCollabComment {
  const authorEmail = normalizeEmailKey(clampString(data.authorEmail, 254));
  return {
    id: clampString(data.id, 128) || id,
    draftId: clampString(data.draftId, 128),
    authorUid: clampString(data.authorUid, 128),
    authorEmail,
    authorEmailHash: clampString(data.authorEmailHash, 64).toLowerCase(),
    authorName: clampString(data.authorName, 120) || authorEmail.split('@')[0] || 'Collega',
    authorColor: clampString(data.authorColor, 20) || getCollaboratorColor(authorEmail),
    quote: clampString(data.quote, 280),
    body: clampString(data.body, 1500),
    resolved: Boolean(data.resolved),
    resolvedByName: clampString(data.resolvedByName, 120),
    createdAtMs: parseTimestampMs(data.createdAt),
    updatedAtMs: parseTimestampMs(data.updatedAt),
  };
}

function normalizePollOptions(raw: unknown): LivePollOption[] {
  if (!Array.isArray(raw)) return [];
  const out: LivePollOption[] = [];
  for (let i = 0; i < raw.length && out.length < 8; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = clampString(obj.label, 120).trim();
    if (!label) continue;
    const id = clampString(obj.id, 48).trim() || `opt_${i + 1}`;
    out.push({ id, label });
  }
  return out;
}

function normalizeChecklistItems(raw: unknown): LiveChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveChecklistItem[] = [];
  for (let i = 0; i < raw.length && out.length < 12; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const text = clampString(obj.text, 200).trim();
    if (!text) continue;
    const approvalRaw = obj.approval;
    const approval: ApprovalState =
      approvalRaw === 'approved' || approvalRaw === 'rejected' ? approvalRaw : 'pending';
    out.push({
      id: clampString(obj.id, 48).trim() || `chk_${i + 1}`,
      text,
      done: Boolean(obj.done),
      approval,
      note: clampString(obj.note, 200),
      updatedByName: clampString(obj.updatedByName, 120),
      updatedAtMs: clampInt(obj.updatedAtMs, 0, 9_999_999_999_999),
      googleTaskId: clampString(obj.googleTaskId, 200),
    });
  }
  return out;
}

function normalizeTableColumns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c) => clampString(c, 80).trim())
    .filter(Boolean)
    .slice(0, 5);
}

function normalizeTableRows(raw: unknown, colCount: number): LiveTableRow[] {
  if (!Array.isArray(raw)) return [];
  const safeCols = Math.max(1, Math.min(5, colCount));
  const out: LiveTableRow[] = [];
  for (let i = 0; i < raw.length && out.length < 12; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawCells = Array.isArray(obj.cells) ? obj.cells : [];
    const cells: string[] = [];
    for (let c = 0; c < safeCols; c += 1) {
      cells.push(clampString(rawCells[c] ?? '', 180));
    }
    const status = clampString(obj.status, 40).trim() || 'Da fare';
    out.push({
      id: clampString(obj.id, 48).trim() || `row_${i + 1}`,
      cells,
      status,
      updatedByName: clampString(obj.updatedByName, 120),
      updatedAtMs: clampInt(obj.updatedAtMs, 0, 9_999_999_999_999),
    });
  }
  return out;
}

function decodeLiveBlock(id: string, data: Record<string, unknown>): ZenoLiveBlock {
  const kindRaw = data.kind;
  const kind: LiveBlockKind =
    kindRaw === 'checklist' || kindRaw === 'table' ? kindRaw : 'poll';
  const syncRaw = data.syncProvider;
  const syncProvider: LiveBlockSyncProvider =
    syncRaw === 'tasks' || syncRaw === 'sheets' ? syncRaw : 'none';
  const columns = normalizeTableColumns(data.columns);
  const participantHashes = Array.isArray(data.participantHashes)
    ? Array.from(
        new Set(data.participantHashes.map((h) => clampString(h, 64).toLowerCase()).filter(Boolean))
      ).slice(0, 30)
    : [];
  return {
    id: clampString(data.id, 128) || id,
    kind,
    title: clampString(data.title, 160) || 'Blocco interattivo',
    subtitle: clampString(data.subtitle, 280),
    status: data.status === 'locked' ? 'locked' : 'open',
    ownerUid: clampString(data.ownerUid, 128),
    ownerEmail: normalizeEmailKey(clampString(data.ownerEmail, 254)),
    ownerEmailHash: clampString(data.ownerEmailHash, 64).toLowerCase(),
    ownerName: clampString(data.ownerName, 120) || 'Mittente',
    workspaceDomain: clampString(data.workspaceDomain, 120).toLowerCase(),
    allowOrgAccess: Boolean(data.allowOrgAccess),
    participantHashes,
    allowMultiple: Boolean(data.allowMultiple),
    approvalMode: Boolean(data.approvalMode),
    options: normalizePollOptions(data.options),
    items: normalizeChecklistItems(data.items),
    columns,
    rows: normalizeTableRows(data.rows, columns.length || 1),
    syncProvider,
    syncResourceId: clampString(data.syncResourceId, 200),
    syncSubId: clampString(data.syncSubId, 200),
    syncTitle: clampString(data.syncTitle, 200),
    syncUrl: sanitizeSyncUrl(data.syncUrl),
    lastSyncedAtMs: clampInt(data.lastSyncedAtMs, 0, 9_999_999_999_999),
    pendingExternalPush: Boolean(data.pendingExternalPush),
    lastUpdatedByName: clampString(data.lastUpdatedByName, 120),
    createdAtMs: parseTimestampMs(data.createdAt),
    updatedAtMs: parseTimestampMs(data.updatedAt),
  };
}

function decodeLiveBlockVote(id: string, data: Record<string, unknown>): ZenoLiveBlockVote {
  const voterEmail = normalizeEmailKey(clampString(data.voterEmail, 254));
  const optionIds = Array.isArray(data.optionIds)
    ? Array.from(new Set(data.optionIds.map((o) => clampString(o, 64)).filter(Boolean))).slice(0, 8)
    : [];
  return {
    blockId: clampString(data.blockId, 128),
    voterUid: clampString(data.voterUid, 128),
    voterEmail,
    voterEmailHash: clampString(data.voterEmailHash, 64).toLowerCase() || id,
    voterName: clampString(data.voterName, 120) || voterEmail.split('@')[0] || 'Collega',
    optionIds,
    updatedAtMs: parseTimestampMs(data.updatedAt),
  };
}

// ==========================================
// COLLABORATIVE DRAFTS CRUD & SUBSCRIPTIONS
// ==========================================

export async function createCollabDraft(params: {
  ownerName: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyHtml: string;
  liveBlockIds: string[];
  gmailDraftId?: string;
  sessionId: string;
  initialCollaborators?: Array<{ email: string; name?: string }>;
}): Promise<ZenoCollabDraft> {
  const user = requireVerifiedAuth();
  const workspaceDomain = extractEmailDomain(user.email);
  if (isPublicMailDomain(workspaceDomain)) {
    throw new Error('La condivisione bozze in tempo reale richiede un dominio Google Workspace aziendale.');
  }
  const ownerEmailHash = await emailToPresenceId(user.email);
  const ownerName = clampString(params.ownerName || user.displayName, 120);
  const members: CollabMember[] = [];
  const memberHashes: string[] = [];
  for (const cand of params.initialCollaborators || []) {
    if (members.length >= 15) break;
    const check = canInviteCollabEmail(user.email, cand.email);
    if (!check.allowed) continue;
    const hash = await emailToPresenceId(check.normalized);
    if (!hash || memberHashes.includes(hash)) continue;
    memberHashes.push(hash);
    members.push({
      email: check.normalized,
      emailHash: hash,
      name: clampString(cand.name || check.normalized.split('@')[0], 120),
      color: getCollaboratorColor(check.normalized),
    });
  }

  const id = generateDocId('cd');
  const liveBlockIds = Array.from(
    new Set(params.liveBlockIds.map((b) => clampString(b, 128).trim()).filter(Boolean))
  ).slice(0, 8);
  const now = Date.now();
  const payload = {
    id,
    ownerUid: user.uid,
    ownerEmail: user.email,
    ownerEmailHash,
    ownerName,
    workspaceDomain,
    collaboratorHashes: memberHashes,
    collaborators: members,
    to: clampString(params.to, 4000),
    cc: clampString(params.cc, 4000),
    bcc: clampString(params.bcc, 4000),
    subject: clampString(params.subject, 500),
    bodyHtml: clampString(params.bodyHtml, 120000),
    liveBlockIds,
    status: 'draft' as CollabDraftStatus,
    reviewStatus: 'editing' as CollabReviewStatus,
    sentThreadId: '',
    gmailDraftId: clampString(params.gmailDraftId || '', 128),
    revision: 1,
    commentCount: 0,
    unresolvedCommentCount: 0,
    lastEditorUid: user.uid,
    lastEditorEmail: user.email,
    lastEditorName: ownerName,
    lastEditorSessionId: clampString(params.sessionId, 80),
    createdAt: REST_SERVER_TIMESTAMP,
    updatedAt: REST_SERVER_TIMESTAMP,
  };

  await commitRestWrites(
    [{ type: 'set', path: `${COLLAB_DRAFTS_COLLECTION}/${id}`, data: payload, exists: false }],
    15000,
    'Creazione bozza condivisa scaduta: riprova.'
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id });

  return {
    ...payload,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export async function updateCollabDraftContent(params: {
  draftId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyHtml: string;
  liveBlockIds: string[];
  gmailDraftId?: string;
  currentRevision: number;
  editorName: string;
  sessionId: string;
}): Promise<number> {
  const user = requireVerifiedAuth();
  const nextRev = clampInt(params.currentRevision + 1, 1, 1_000_000);
  const liveBlockIds = Array.from(
    new Set(params.liveBlockIds.map((b) => clampString(b, 128).trim()).filter(Boolean))
  ).slice(0, 8);
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}`,
        data: {
          to: clampString(params.to, 4000),
          cc: clampString(params.cc, 4000),
          bcc: clampString(params.bcc, 4000),
          subject: clampString(params.subject, 500),
          bodyHtml: clampString(params.bodyHtml, 120000),
          liveBlockIds,
          gmailDraftId: clampString(params.gmailDraftId || '', 128),
          revision: nextRev,
          lastEditorUid: user.uid,
          lastEditorEmail: user.email,
          lastEditorName: clampString(params.editorName || user.displayName, 120),
          lastEditorSessionId: clampString(params.sessionId, 80),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000,
    'Sincronizzazione bozza condivisa scaduta.'
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: params.draftId });
  return nextRev;
}

export async function updateCollabDraftCollaborators(
  draftId: string,
  collaborators: CollabMember[]
): Promise<void> {
  requireVerifiedAuth();
  const clean: CollabMember[] = [];
  const hashes: string[] = [];
  for (const m of collaborators) {
    if (clean.length >= 15) break;
    const hash = clampString(m.emailHash, 64).toLowerCase();
    const email = normalizeEmailKey(clampString(m.email, 254));
    if (!hash || !email || hashes.includes(hash)) continue;
    hashes.push(hash);
    clean.push({
      email,
      emailHash: hash,
      name: clampString(m.name || email.split('@')[0], 120),
      color: clampString(m.color || getCollaboratorColor(email), 20),
    });
  }
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${draftId}`,
        data: {
          collaboratorHashes: hashes,
          collaborators: clean,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000,
    'Aggiornamento collaboratori bozza scaduto.'
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: draftId });
}

export async function setCollabDraftReviewStatus(
  draftId: string,
  reviewStatus: CollabReviewStatus,
  editorName: string
): Promise<void> {
  const user = requireVerifiedAuth();
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${draftId}`,
        data: {
          reviewStatus,
          lastEditorUid: user.uid,
          lastEditorEmail: user.email,
          lastEditorName: clampString(editorName || user.displayName, 120),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: draftId });
}

export async function markCollabDraftSent(
  draftId: string,
  sentThreadId: string,
  liveBlockIds?: string[]
): Promise<void> {
  const user = requireVerifiedAuth();
  const myHash = await emailToPresenceId(user.email);
  const ops: Parameters<typeof commitRestWrites>[0] = [
    {
      type: 'update',
      path: `${COLLAB_DRAFTS_COLLECTION}/${draftId}`,
      data: {
        status: 'sent',
        sentThreadId: clampString(sentThreadId || '', 128),
        ...(liveBlockIds
          ? {
              liveBlockIds: Array.from(
                new Set(liveBlockIds.map((b) => clampString(b, 128).trim()).filter(Boolean))
              ).slice(0, 8),
            }
          : {}),
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    },
  ];
  if (myHash) {
    ops.push({
      type: 'delete',
      path: `${COLLAB_DRAFTS_COLLECTION}/${draftId}/cursors/${myHash}`,
    });
  }
  await commitRestWrites(ops, 12000);
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: draftId });
}

export async function deleteCollabDraft(draftId: string): Promise<void> {
  requireVerifiedAuth();
  await commitRestWrites(
    [{ type: 'delete', path: `${COLLAB_DRAFTS_COLLECTION}/${draftId}` }],
    12000,
    'Eliminazione bozza condivisa scaduta.'
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: draftId });
}

export function subscribeCollabDraftsList(
  userUid: string,
  userEmail: string,
  onUpdate: (drafts: ZenoCollabDraft[]) => void
): Unsubscribe {
  let cancelled = false;
  const ownedMap = new Map<string, ZenoCollabDraft>();
  const sharedMap = new Map<string, ZenoCollabDraft>();
  const unsubs: Unsubscribe[] = [];

  const emitMerged = () => {
    if (cancelled) return;
    const merged = new Map<string, ZenoCollabDraft>();
    for (const d of sharedMap.values()) merged.set(d.id, d);
    for (const d of ownedMap.values()) merged.set(d.id, d);
    const list = Array.from(merged.values()).sort((a, b) => {
      if (a.status !== b.status) return a.status === 'draft' ? -1 : 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
    onUpdate(list);
  };

  const refreshViaRest = async (myHash: string) => {
    try {
      const [ownedRows, sharedRows] = await Promise.all([
        runQueryRest({
          collectionId: COLLAB_DRAFTS_COLLECTION,
          filters: [{ fieldPath: 'ownerUid', op: 'EQUAL', value: userUid }],
          limit: 40,
          timeoutMs: 9000,
        }).catch(() => []),
        !isPublicMailDomain(extractEmailDomain(userEmail)) && myHash
          ? runQueryRest({
              collectionId: COLLAB_DRAFTS_COLLECTION,
              filters: [{ fieldPath: 'collaboratorHashes', op: 'ARRAY_CONTAINS', value: myHash }],
              limit: 40,
              timeoutMs: 9000,
            }).catch(() => [])
          : Promise.resolve([]),
      ]);
      if (cancelled) return;
      ownedMap.clear();
      for (const row of ownedRows) ownedMap.set(row.id, decodeCollabDraft(row.id, row.data));
      sharedMap.clear();
      for (const row of sharedRows) sharedMap.set(row.id, decodeCollabDraft(row.id, row.data));
      emitMerged();
    } catch {
      // silent fallback
    }
  };

  let myHashCached = '';
  const handleMutated = () => {
    void refreshViaRest(myHashCached);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(COLLAB_DRAFTS_MUTATED_EVENT, handleMutated);
  }

  void emailToPresenceId(userEmail).then((myHash) => {
    if (cancelled) return;
    myHashCached = myHash;
    void refreshViaRest(myHash);

    const ownedQ = query(
      collection(db, COLLAB_DRAFTS_COLLECTION),
      where('ownerUid', '==', userUid),
      limit(40)
    );
    unsubs.push(
      onSnapshot(
        ownedQ,
        (snap) => {
          ownedMap.clear();
          snap.forEach((docSnap) => {
            ownedMap.set(docSnap.id, decodeCollabDraft(docSnap.id, docSnap.data()));
          });
          emitMerged();
        },
        () => {
          void refreshViaRest(myHash);
        }
      )
    );

    if (myHash && !isPublicMailDomain(extractEmailDomain(userEmail))) {
      const sharedQ = query(
        collection(db, COLLAB_DRAFTS_COLLECTION),
        where('collaboratorHashes', 'array-contains', myHash),
        limit(40)
      );
      unsubs.push(
        onSnapshot(
          sharedQ,
          (snap) => {
            sharedMap.clear();
            snap.forEach((docSnap) => {
              sharedMap.set(docSnap.id, decodeCollabDraft(docSnap.id, docSnap.data()));
            });
            emitMerged();
          },
          () => {
            void refreshViaRest(myHash);
          }
        )
      );
    }
  });

  return () => {
    cancelled = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(COLLAB_DRAFTS_MUTATED_EVENT, handleMutated);
    }
    for (const u of unsubs) u();
  };
}

export function subscribeCollabDraft(
  draftId: string,
  onUpdate: (draft: ZenoCollabDraft | null) => void,
  onError?: (message: string) => void
): Unsubscribe {
  let cancelled = false;
  void getDocumentRest(`${COLLAB_DRAFTS_COLLECTION}/${draftId}`, 8000)
    .then((res) => {
      if (cancelled) return;
      if (res) onUpdate(decodeCollabDraft(res.id, res.data));
    })
    .catch(() => {});

  const ref = doc(db, COLLAB_DRAFTS_COLLECTION, draftId);
  const unsub = onSnapshot(
    ref,
    (snap) => {
      if (cancelled) return;
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(decodeCollabDraft(snap.id, snap.data()));
    },
    (err) => {
      if (cancelled) return;
      onError?.(err?.message || 'Impossibile accedere alla bozza condivisa.');
    }
  );
  return () => {
    cancelled = true;
    unsub();
  };
}

// ==========================================
// REAL-TIME CURSORS
// ==========================================

export async function upsertCollabCursor(params: {
  draftId: string;
  name: string;
  field: CollabFieldName;
  charOffset: number;
  selectionEnd: number;
  caretX: number;
  caretY: number;
  active: boolean;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email || !user.emailVerified) return;
  const email = normalizeEmailKey(user.email);
  const emailHash = await emailToPresenceId(email);
  if (!emailHash) return;
  await commitRestWrites(
    [
      {
        type: 'set',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}/cursors/${emailHash}`,
        data: {
          emailHash,
          ownerUid: user.uid,
          email,
          name: clampString(params.name || user.displayName || email.split('@')[0], 120),
          color: getCollaboratorColor(email),
          field: params.field,
          charOffset: clampInt(params.charOffset, 0, 120000),
          selectionEnd: clampInt(params.selectionEnd, 0, 120000),
          caretX: clampInt(params.caretX, 0, 10000),
          caretY: clampInt(params.caretY, 0, 50000),
          active: Boolean(params.active),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    6000
  ).catch(() => {});
}

export async function clearCollabCursor(draftId: string, name: string): Promise<void> {
  await upsertCollabCursor({
    draftId,
    name,
    field: 'idle',
    charOffset: 0,
    selectionEnd: 0,
    caretX: 0,
    caretY: 0,
    active: false,
  });
}

export function subscribeCollabCursors(
  draftId: string,
  onUpdate: (cursors: ZenoCollabCursor[]) => void
): Unsubscribe {
  const q = query(collection(db, COLLAB_DRAFTS_COLLECTION, draftId, 'cursors'), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const list: ZenoCollabCursor[] = [];
      snap.forEach((docSnap) => {
        list.push(decodeCollabCursor(docSnap.id, docSnap.data()));
      });
      onUpdate(list);
    },
    () => {}
  );
}

// ==========================================
// MARGIN COMMENTS
// ==========================================

export async function addCollabComment(params: {
  draftId: string;
  authorName: string;
  quote?: string;
  body: string;
  currentTotalCount: number;
  currentUnresolvedCount: number;
}): Promise<ZenoCollabComment> {
  const user = requireVerifiedAuth();
  const body = clampString(params.body, 1500).trim();
  if (!body) throw new Error('Scrivi un commento prima di inviarlo.');
  const authorEmailHash = await emailToPresenceId(user.email);
  const authorName = clampString(params.authorName || user.displayName, 120);
  const authorColor = getCollaboratorColor(user.email);
  const id = generateDocId('cmt');
  const nextTotal = clampInt(params.currentTotalCount + 1, 1, 5000);
  const nextUnresolved = clampInt(params.currentUnresolvedCount + 1, 1, nextTotal);
  const now = Date.now();
  const commentData = {
    id,
    draftId: params.draftId,
    authorUid: user.uid,
    authorEmail: user.email,
    authorEmailHash,
    authorName,
    authorColor,
    quote: clampString(params.quote || '', 280).trim(),
    body,
    resolved: false,
    resolvedByName: '',
    createdAt: REST_SERVER_TIMESTAMP,
    updatedAt: REST_SERVER_TIMESTAMP,
  };
  await commitRestWrites(
    [
      {
        type: 'set',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}/comments/${id}`,
        data: commentData,
        exists: false,
      },
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}`,
        data: {
          commentCount: nextTotal,
          unresolvedCommentCount: nextUnresolved,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000,
    'Salvataggio commento scaduto.'
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: params.draftId });
  return { ...commentData, createdAtMs: now, updatedAtMs: now };
}

export async function toggleCollabCommentResolved(params: {
  draftId: string;
  comment: ZenoCollabComment;
  actorName: string;
  allComments: ZenoCollabComment[];
}): Promise<void> {
  const user = requireVerifiedAuth();
  const nextResolved = !params.comment.resolved;
  const resolvedByName = nextResolved ? clampString(params.actorName || user.displayName, 120) : '';
  const total = clampInt(params.allComments.length, 0, 5000);
  const unresolved = clampInt(
    params.allComments.reduce((acc, c) => {
      const isRes = c.id === params.comment.id ? nextResolved : c.resolved;
      return acc + (isRes ? 0 : 1);
    }, 0),
    0,
    total
  );
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}/comments/${params.comment.id}`,
        data: {
          resolved: nextResolved,
          resolvedByName,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}`,
        data: {
          commentCount: total,
          unresolvedCommentCount: unresolved,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: params.draftId });
}

export async function deleteCollabComment(params: {
  draftId: string;
  commentId: string;
  allComments: ZenoCollabComment[];
}): Promise<void> {
  requireVerifiedAuth();
  const remaining = params.allComments.filter((c) => c.id !== params.commentId);
  const total = clampInt(remaining.length, 0, 5000);
  const unresolved = clampInt(remaining.filter((c) => !c.resolved).length, 0, total);
  await commitRestWrites(
    [
      {
        type: 'delete',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}/comments/${params.commentId}`,
      },
      {
        type: 'update',
        path: `${COLLAB_DRAFTS_COLLECTION}/${params.draftId}`,
        data: {
          commentCount: total,
          unresolvedCommentCount: unresolved,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000
  );
  emitDomEvent(COLLAB_DRAFTS_MUTATED_EVENT, { id: params.draftId });
}

export function subscribeCollabComments(
  draftId: string,
  onUpdate: (comments: ZenoCollabComment[]) => void
): Unsubscribe {
  const q = query(collection(db, COLLAB_DRAFTS_COLLECTION, draftId, 'comments'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: ZenoCollabComment[] = [];
      snap.forEach((docSnap) => {
        list.push(decodeCollabComment(docSnap.id, docSnap.data()));
      });
      list.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onUpdate(list);
    },
    () => {}
  );
}

// ==========================================
// LIVE EMAIL BLOCKS CRUD & SUBSCRIPTIONS
// ==========================================

export async function createLiveBlock(params: {
  kind: LiveBlockKind;
  title: string;
  subtitle?: string;
  ownerName: string;
  allowOrgAccess: boolean;
  recipientEmails?: string[];
  allowMultiple?: boolean;
  approvalMode?: boolean;
  options?: Array<{ id?: string; label: string }>;
  items?: Array<{
    id?: string;
    text: string;
    done?: boolean;
    approval?: ApprovalState;
    note?: string;
    googleTaskId?: string;
  }>;
  columns?: string[];
  rows?: Array<{ id?: string; cells: string[]; status?: string }>;
  syncProvider?: LiveBlockSyncProvider;
  syncResourceId?: string;
  syncSubId?: string;
  syncTitle?: string;
  syncUrl?: string;
  lastSyncedAtMs?: number;
}): Promise<ZenoLiveBlock> {
  const user = requireVerifiedAuth();
  const ownerEmailHash = await emailToPresenceId(user.email);
  const workspaceDomain = extractEmailDomain(user.email);
  const ownerName = clampString(params.ownerName || user.displayName, 120);
  const title = clampString(params.title, 160).trim();
  if (!title) throw new Error('Inserisci un titolo per il blocco interattivo.');

  const hashSet = new Set<string>([ownerEmailHash]);
  for (const raw of params.recipientEmails || []) {
    if (hashSet.size >= 30) break;
    const h = await emailToPresenceId(raw);
    if (h) hashSet.add(h);
  }
  const participantHashes = Array.from(hashSet).slice(0, 30);

  const columns =
    params.kind === 'table'
      ? normalizeTableColumns(params.columns && params.columns.length > 0 ? params.columns : ['Attività', 'Responsabile'])
      : [];
  const rows =
    params.kind === 'table'
      ? normalizeTableRows(
          (params.rows || []).map((r, idx) => ({
            id: r.id || `row_${idx + 1}`,
            cells: r.cells,
            status: r.status || 'Da fare',
            updatedByName: ownerName,
            updatedAtMs: Date.now(),
          })),
          columns.length || 1
        )
      : [];
  const options = params.kind === 'poll' ? normalizePollOptions(params.options) : [];
  const items =
    params.kind === 'checklist'
      ? normalizeChecklistItems(
          (params.items || []).map((it, idx) => ({
            id: it.id || `chk_${idx + 1}`,
            text: it.text,
            done: Boolean(it.done),
            approval: it.approval || 'pending',
            note: it.note || '',
            updatedByName: '',
            updatedAtMs: 0,
            googleTaskId: it.googleTaskId || '',
          }))
        )
      : [];

  if (params.kind === 'poll' && options.length < 2) {
    throw new Error('Inserisci almeno 2 opzioni per il mini-sondaggio.');
  }
  if (params.kind === 'checklist' && items.length < 1) {
    throw new Error('Inserisci almeno una voce per la checklist.');
  }
  if (params.kind === 'table' && columns.length < 1) {
    throw new Error('Inserisci almeno una colonna per la tabella di avanzamento.');
  }

  const id = generateDocId('lb');
  const now = Date.now();
  const payload = {
    id,
    kind: params.kind,
    title,
    subtitle: clampString(params.subtitle || '', 280).trim(),
    status: 'open' as LiveBlockStatus,
    ownerUid: user.uid,
    ownerEmail: user.email,
    ownerEmailHash,
    ownerName,
    workspaceDomain,
    allowOrgAccess: Boolean(params.allowOrgAccess) && !isPublicMailDomain(workspaceDomain),
    participantHashes,
    allowMultiple: params.kind === 'poll' ? Boolean(params.allowMultiple) : false,
    approvalMode: params.kind === 'checklist' ? Boolean(params.approvalMode) : false,
    options,
    items,
    columns,
    rows,
    syncProvider: params.syncProvider || ('none' as LiveBlockSyncProvider),
    syncResourceId: clampString(params.syncResourceId || '', 200),
    syncSubId: clampString(params.syncSubId || '', 200),
    syncTitle: clampString(params.syncTitle || '', 200),
    syncUrl: sanitizeSyncUrl(params.syncUrl || ''),
    lastSyncedAtMs: clampInt(params.lastSyncedAtMs || 0, 0, 9_999_999_999_999),
    pendingExternalPush: false,
    lastUpdatedByName: ownerName,
    createdAt: REST_SERVER_TIMESTAMP,
    updatedAt: REST_SERVER_TIMESTAMP,
  };

  await commitRestWrites(
    [{ type: 'set', path: `${LIVE_BLOCKS_COLLECTION}/${id}`, data: payload, exists: false }],
    15000,
    'Creazione blocco interattivo scaduta: riprova.'
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id });
  return { ...payload, createdAtMs: now, updatedAtMs: now };
}

export async function getLiveBlockById(blockId: string): Promise<ZenoLiveBlock | null> {
  const res = await getDocumentRest(`${LIVE_BLOCKS_COLLECTION}/${blockId}`, 8000);
  if (!res) return null;
  return decodeLiveBlock(res.id, res.data);
}

export async function grantLiveBlockParticipants(
  blockId: string,
  emails: string[]
): Promise<ZenoLiveBlock | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  const block = await getLiveBlockById(blockId).catch(() => null);
  if (!block) return null;
  if (block.ownerUid !== user.uid) return block;
  const hashSet = new Set<string>(block.participantHashes);
  for (const email of emails) {
    if (hashSet.size >= 30) break;
    const h = await emailToPresenceId(email);
    if (h) hashSet.add(h);
  }
  const merged = Array.from(hashSet).slice(0, 30);
  if (merged.length === block.participantHashes.length) return block;
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${blockId}`,
        data: {
          participantHashes: merged,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    10000
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: blockId });
  return { ...block, participantHashes: merged };
}

export async function toggleLiveBlockLock(block: ZenoLiveBlock, actorName: string): Promise<void> {
  requireVerifiedAuth();
  const nextStatus: LiveBlockStatus = block.status === 'open' ? 'locked' : 'open';
  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${block.id}`,
        data: {
          status: nextStatus,
          lastUpdatedByName: clampString(actorName, 120),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    10000
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: block.id });
}

export async function deleteLiveBlock(blockId: string): Promise<void> {
  requireVerifiedAuth();
  await commitRestWrites([{ type: 'delete', path: `${LIVE_BLOCKS_COLLECTION}/${blockId}` }], 10000);
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: blockId });
}

export function subscribeLiveBlock(
  blockId: string,
  onUpdate: (block: ZenoLiveBlock | null, accessDenied: boolean) => void
): Unsubscribe {
  let cancelled = false;
  const refresh = async () => {
    try {
      const docData = await getLiveBlockById(blockId);
      if (cancelled) return;
      onUpdate(docData, false);
    } catch (err) {
      if (cancelled) return;
      const msg = String(err instanceof Error ? err.message : err).toLowerCase();
      if (msg.includes('permission') || msg.includes('403') || msg.includes('missing or insufficient')) {
        onUpdate(null, true);
      }
    }
  };
  void refresh();

  const onMutated = (ev: Event) => {
    const detail = (ev as CustomEvent<{ id?: string }>).detail;
    if (!detail?.id || detail.id === blockId) {
      void refresh();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(LIVE_BLOCKS_MUTATED_EVENT, onMutated);
  }

  const ref = doc(db, LIVE_BLOCKS_COLLECTION, blockId);
  const unsub = onSnapshot(
    ref,
    (snap) => {
      if (cancelled) return;
      if (!snap.exists()) {
        onUpdate(null, false);
        return;
      }
      onUpdate(decodeLiveBlock(snap.id, snap.data()), false);
    },
    (err) => {
      if (cancelled) return;
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        onUpdate(null, true);
      } else {
        void refresh();
      }
    }
  );
  return () => {
    cancelled = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(LIVE_BLOCKS_MUTATED_EVENT, onMutated);
    }
    unsub();
  };
}

// ==========================================
// POLL VOTES
// ==========================================

export async function castPollVote(params: {
  block: ZenoLiveBlock;
  optionId: string;
  currentMyOptionIds: string[];
  voterName: string;
}): Promise<string[]> {
  const user = requireVerifiedAuth();
  if (params.block.status !== 'open') {
    throw new Error('Questo sondaggio è chiuso.');
  }
  const voterEmailHash = await emailToPresenceId(user.email);
  let nextOptions: string[];
  if (params.block.allowMultiple) {
    if (params.currentMyOptionIds.includes(params.optionId)) {
      nextOptions = params.currentMyOptionIds.filter((o) => o !== params.optionId);
    } else {
      nextOptions = [...params.currentMyOptionIds, params.optionId];
    }
  } else {
    nextOptions = params.currentMyOptionIds.includes(params.optionId) ? [] : [params.optionId];
  }
  const validIds = new Set(params.block.options.map((o) => o.id));
  nextOptions = nextOptions.filter((id) => validIds.has(id)).slice(0, 8);

  await commitRestWrites(
    [
      {
        type: 'set',
        path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}/votes/${voterEmailHash}`,
        data: {
          blockId: params.block.id,
          voterUid: user.uid,
          voterEmail: user.email,
          voterEmailHash,
          voterName: clampString(params.voterName || user.displayName, 120),
          optionIds: nextOptions,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    10000,
    'Registrazione voto scaduta.'
  );
  return nextOptions;
}

export function subscribePollVotes(
  blockId: string,
  onUpdate: (votes: ZenoLiveBlockVote[]) => void
): Unsubscribe {
  const q = query(collection(db, LIVE_BLOCKS_COLLECTION, blockId, 'votes'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: ZenoLiveBlockVote[] = [];
      snap.forEach((docSnap) => {
        list.push(decodeLiveBlockVote(docSnap.id, docSnap.data()));
      });
      onUpdate(list);
    },
    () => {}
  );
}

// ==========================================
// CHECKLIST / APPROVAL & GOOGLE TASKS SYNC
// ==========================================

async function pushChecklistItemsToGoogleTasks(
  token: string,
  block: ZenoLiveBlock,
  items: LiveChecklistItem[]
): Promise<{ items: LiveChecklistItem[]; synced: boolean; syncedAtMs: number }> {
  if (block.syncProvider !== 'tasks' || !block.syncResourceId || !token) {
    return { items, synced: false, syncedAtMs: block.lastSyncedAtMs };
  }
  const updated = items.map((it) => ({ ...it }));
  let allOk = true;
  for (const item of updated) {
    const status: 'completed' | 'needsAction' =
      block.approvalMode ? (item.approval === 'approved' ? 'completed' : 'needsAction') : item.done ? 'completed' : 'needsAction';
    const noteLines: string[] = [];
    if (block.approvalMode) {
      const label =
        item.approval === 'approved'
          ? 'Approvato'
          : item.approval === 'rejected'
          ? 'Rifiutato'
          : 'In attesa';
      noteLines.push(`Stato approvazione: ${label}`);
    }
    if (item.updatedByName) {
      noteLines.push(`Aggiornato da ${item.updatedByName} via Zeno Mail`);
    }
    if (item.note) {
      noteLines.push(item.note);
    }
    const notesText = noteLines.join(' · ');
    try {
      if (item.googleTaskId) {
        await updateTask(token, block.syncResourceId, item.googleTaskId, {
          title: item.text,
          status,
          ...(notesText ? { notes: notesText } : {}),
        });
      } else {
        const created = await createTask(token, block.syncResourceId, {
          title: item.text,
          notes: notesText || undefined,
        });
        item.googleTaskId = clampString(created.id, 200);
        if (status === 'completed') {
          await updateTask(token, block.syncResourceId, created.id, { status: 'completed' });
        }
      }
    } catch {
      allOk = false;
    }
  }
  return {
    items: updated,
    synced: allOk,
    syncedAtMs: allOk ? Date.now() : block.lastSyncedAtMs,
  };
}

export async function updateChecklistItemsLive(params: {
  block: ZenoLiveBlock;
  nextItems: LiveChecklistItem[];
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const user = requireVerifiedAuth();
  if (params.block.status !== 'open') {
    throw new Error('Questa checklist è bloccata.');
  }
  const actor = clampString(params.actorName || user.displayName, 120);
  let normalized = normalizeChecklistItems(params.nextItems);
  let lastSyncedAtMs = params.block.lastSyncedAtMs;
  let pendingExternalPush = params.block.pendingExternalPush;

  if (params.block.syncProvider === 'tasks' && params.block.syncResourceId) {
    if (params.block.ownerUid === user.uid && params.googleToken) {
      const res = await pushChecklistItemsToGoogleTasks(params.googleToken, params.block, normalized);
      normalized = res.items;
      lastSyncedAtMs = res.syncedAtMs;
      pendingExternalPush = !res.synced;
    } else {
      pendingExternalPush = true;
    }
  }

  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}`,
        data: {
          items: normalized,
          lastSyncedAtMs: clampInt(lastSyncedAtMs, 0, 9_999_999_999_999),
          pendingExternalPush,
          lastUpdatedByName: actor,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000,
    'Aggiornamento checklist scaduto.'
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: params.block.id });
  return { pendingExternalPush };
}

export async function toggleChecklistItem(params: {
  block: ZenoLiveBlock;
  itemId: string;
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const now = Date.now();
  const nextItems = params.block.items.map((it) =>
    it.id === params.itemId
      ? {
          ...it,
          done: !it.done,
          updatedByName: clampString(params.actorName, 120),
          updatedAtMs: now,
        }
      : it
  );
  return updateChecklistItemsLive({
    block: params.block,
    nextItems,
    actorName: params.actorName,
    googleToken: params.googleToken,
  });
}

export async function setChecklistApproval(params: {
  block: ZenoLiveBlock;
  itemId: string;
  approval: ApprovalState;
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const now = Date.now();
  const nextItems = params.block.items.map((it) =>
    it.id === params.itemId
      ? {
          ...it,
          approval: params.approval,
          done: params.approval === 'approved',
          updatedByName: clampString(params.actorName, 120),
          updatedAtMs: now,
        }
      : it
  );
  return updateChecklistItemsLive({
    block: params.block,
    nextItems,
    actorName: params.actorName,
    googleToken: params.googleToken,
  });
}

export async function addChecklistItem(params: {
  block: ZenoLiveBlock;
  text: string;
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const clean = clampString(params.text, 200).trim();
  if (!clean) throw new Error('Inserisci il testo della voce.');
  if (params.block.items.length >= 12) {
    throw new Error('Hai raggiunto il limite massimo di 12 voci per blocco.');
  }
  const nextItems: LiveChecklistItem[] = [
    ...params.block.items,
    {
      id: `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      text: clean,
      done: false,
      approval: 'pending',
      note: '',
      updatedByName: clampString(params.actorName, 120),
      updatedAtMs: Date.now(),
      googleTaskId: '',
    },
  ];
  return updateChecklistItemsLive({
    block: params.block,
    nextItems,
    actorName: params.actorName,
    googleToken: params.googleToken,
  });
}

export async function syncChecklistBlockWithGoogleTasks(params: {
  block: ZenoLiveBlock;
  token: string;
  actorName: string;
}): Promise<{ pushed: number; pulled: number }> {
  const user = requireVerifiedAuth();
  if (params.block.syncProvider !== 'tasks' || !params.block.syncResourceId) {
    throw new Error('Questo blocco non è collegato a una lista Google Tasks.');
  }
  if (params.block.ownerUid !== user.uid) {
    throw new Error(
      'Le liste Google Tasks sono personali del mittente: le tue modifiche sono salvate e verranno allineate quando il mittente apre o sincronizza la mail.'
    );
  }
  const remoteTasks = await listTasks(params.token, params.block.syncResourceId);
  const remoteById = new Map(remoteTasks.map((t) => [t.id, t]));
  const merged: LiveChecklistItem[] = [];
  let pushed = 0;
  let pulled = 0;

  for (const local of params.block.items) {
    const remote = local.googleTaskId ? remoteById.get(local.googleTaskId) : undefined;
    if (!remote) {
      const created = await createTask(params.token, params.block.syncResourceId, {
        title: local.text,
        notes: local.updatedByName ? `Aggiornato da ${local.updatedByName} via Zeno Mail` : undefined,
      });
      const shouldBeDone = params.block.approvalMode ? local.approval === 'approved' : local.done;
      if (shouldBeDone) {
        await updateTask(params.token, params.block.syncResourceId, created.id, { status: 'completed' });
      }
      merged.push({ ...local, googleTaskId: clampString(created.id, 200) });
      pushed += 1;
      continue;
    }

    const remoteDone = remote.status === 'completed';
    const remoteUpdatedMs = remote.updated ? Date.parse(remote.updated) || 0 : 0;
    const localDone = params.block.approvalMode ? local.approval === 'approved' : local.done;

    if (params.block.pendingExternalPush || local.updatedAtMs > remoteUpdatedMs + 1500) {
      if (localDone !== remoteDone || local.text.trim() !== (remote.title || '').trim()) {
        await updateTask(params.token, params.block.syncResourceId, remote.id, {
          title: local.text,
          status: localDone ? 'completed' : 'needsAction',
        });
        pushed += 1;
      }
      merged.push(local);
    } else if (remoteDone !== localDone || (remote.title && remote.title.trim() !== local.text.trim())) {
      merged.push({
        ...local,
        text: clampString(remote.title || local.text, 200),
        done: remoteDone,
        approval: params.block.approvalMode
          ? remoteDone
            ? 'approved'
            : local.approval === 'approved'
            ? 'pending'
            : local.approval
          : local.approval,
        updatedByName: 'Google Tasks',
        updatedAtMs: remoteUpdatedMs || Date.now(),
      });
      pulled += 1;
    } else {
      merged.push(local);
    }
  }

  // Pull up to max 12 newly added tasks from the linked task list
  const knownTaskIds = new Set(merged.map((m) => m.googleTaskId).filter(Boolean));
  for (const remote of remoteTasks) {
    if (merged.length >= 12) break;
    if (!remote.id || knownTaskIds.has(remote.id) || !remote.title?.trim()) continue;
    const remoteDone = remote.status === 'completed';
    merged.push({
      id: `chk_${remote.id.replace(/[^a-zA-Z0-9]/g, '').slice(-8) || merged.length + 1}`,
      text: clampString(remote.title, 200),
      done: remoteDone,
      approval: remoteDone ? 'approved' : 'pending',
      note: clampString(remote.notes || '', 200),
      updatedByName: 'Google Tasks',
      updatedAtMs: remote.updated ? Date.parse(remote.updated) || Date.now() : Date.now(),
      googleTaskId: clampString(remote.id, 200),
    });
    pulled += 1;
  }

  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}`,
        data: {
          items: normalizeChecklistItems(merged),
          lastSyncedAtMs: Date.now(),
          pendingExternalPush: false,
          lastUpdatedByName: clampString(params.actorName || user.displayName, 120),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: params.block.id });
  return { pushed, pulled };
}

// ==========================================
// PROGRESS TABLE & GOOGLE SHEETS SYNC
// ==========================================

export function tableBlockToSheetMatrix(columns: string[], rows: LiveTableRow[]): string[][] {
  const header = [...columns, 'Stato', 'Ultimo aggiornamento'];
  const body = rows.map((row) => [
    ...columns.map((_, idx) => row.cells[idx] ?? ''),
    row.status || 'Da fare',
    row.updatedByName || '',
  ]);
  return [header, ...body];
}

export function sheetMatrixToTableBlock(values: string[][]): {
  columns: string[];
  rows: Array<{ id: string; cells: string[]; status: string }>;
} {
  const nonEmpty = values.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
  if (nonEmpty.length === 0) {
    return {
      columns: ['Attività', 'Responsabile'],
      rows: [{ id: 'row_1', cells: ['Nuova voce', ''], status: 'Da fare' }],
    };
  }
  const rawHeader = nonEmpty[0].map((h) => clampString(String(h ?? '').trim(), 80));
  const statusIdx = rawHeader.findIndex((h) => h.toLowerCase() === 'stato' || h.toLowerCase() === 'status');
  const updatedIdx = rawHeader.findIndex(
    (h) => h.toLowerCase() === 'ultimo aggiornamento' || h.toLowerCase() === 'aggiornato da'
  );
  const dataColIndices: number[] = [];
  for (let i = 0; i < rawHeader.length && dataColIndices.length < 5; i += 1) {
    if (i === statusIdx || i === updatedIdx) continue;
    dataColIndices.push(i);
  }
  if (dataColIndices.length === 0) dataColIndices.push(0);
  const columns = dataColIndices.map((idx, pos) => rawHeader[idx] || `Colonna ${pos + 1}`);

  const rows = nonEmpty.slice(1, 13).map((r, rowIndex) => ({
    id: `row_${rowIndex + 1}`,
    cells: dataColIndices.map((colIdx) => clampString(String(r[colIdx] ?? ''), 180)),
    status:
      statusIdx >= 0 && String(r[statusIdx] ?? '').trim()
        ? clampString(String(r[statusIdx]).trim(), 40)
        : 'Da fare',
  }));
  return { columns, rows };
}

export async function updateTableRowsLive(params: {
  block: ZenoLiveBlock;
  nextRows: LiveTableRow[];
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const user = requireVerifiedAuth();
  if (params.block.status !== 'open') {
    throw new Error('Questa tabella è bloccata.');
  }
  const actor = clampString(params.actorName || user.displayName, 120);
  const normalized = normalizeTableRows(params.nextRows, params.block.columns.length || 1);
  let lastSyncedAtMs = params.block.lastSyncedAtMs;
  let pendingExternalPush = params.block.pendingExternalPush;

  if (params.block.syncProvider === 'sheets' && params.block.syncResourceId) {
    if (params.googleToken) {
      try {
        const matrix = tableBlockToSheetMatrix(params.block.columns, normalized);
        await updateGoogleSpreadsheetValues(
          params.googleToken,
          params.block.syncResourceId,
          params.block.syncSubId || undefined,
          matrix
        );
        lastSyncedAtMs = Date.now();
        pendingExternalPush = false;
      } catch {
        // Recipient lacks direct edit rights on the Google Sheet; saved live in Firestore for owner push.
        pendingExternalPush = true;
      }
    } else {
      pendingExternalPush = true;
    }
  }

  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}`,
        data: {
          rows: normalized,
          lastSyncedAtMs: clampInt(lastSyncedAtMs, 0, 9_999_999_999_999),
          pendingExternalPush,
          lastUpdatedByName: actor,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000,
    'Aggiornamento tabella scaduto.'
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: params.block.id });
  return { pendingExternalPush };
}

export async function updateProgressTableRow(params: {
  block: ZenoLiveBlock;
  rowId: string;
  cells: string[];
  status: string;
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  const now = Date.now();
  const nextRows = params.block.rows.map((r) =>
    r.id === params.rowId
      ? {
          ...r,
          cells: params.cells.map((c) => clampString(c, 180)),
          status: clampString(params.status, 40) || 'Da fare',
          updatedByName: clampString(params.actorName, 120),
          updatedAtMs: now,
        }
      : r
  );
  return updateTableRowsLive({
    block: params.block,
    nextRows,
    actorName: params.actorName,
    googleToken: params.googleToken,
  });
}

export async function addProgressTableRow(params: {
  block: ZenoLiveBlock;
  actorName: string;
  googleToken?: string | null;
}): Promise<{ pendingExternalPush: boolean }> {
  if (params.block.rows.length >= 12) {
    throw new Error('Hai raggiunto il limite massimo di 12 righe per blocco.');
  }
  const colLen = Math.max(1, params.block.columns.length);
  const nextRows: LiveTableRow[] = [
    ...params.block.rows,
    {
      id: `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      cells: Array.from({ length: colLen }, (_, idx) => (idx === 0 ? 'Nuova attività' : '')),
      status: 'Da fare',
      updatedByName: clampString(params.actorName, 120),
      updatedAtMs: Date.now(),
    },
  ];
  return updateTableRowsLive({
    block: params.block,
    nextRows,
    actorName: params.actorName,
    googleToken: params.googleToken,
  });
}

export async function syncTableBlockWithGoogleSheets(params: {
  block: ZenoLiveBlock;
  token: string;
  actorName: string;
  direction: 'auto' | 'push' | 'pull';
}): Promise<{ mode: 'pushed' | 'pulled' }> {
  const user = requireVerifiedAuth();
  if (params.block.syncProvider !== 'sheets' || !params.block.syncResourceId) {
    throw new Error('Questo blocco non è collegato a un Google Foglio.');
  }
  const shouldPush =
    params.direction === 'push' ||
    (params.direction === 'auto' && params.block.pendingExternalPush);

  if (shouldPush) {
    const matrix = tableBlockToSheetMatrix(params.block.columns, params.block.rows);
    await updateGoogleSpreadsheetValues(
      params.token,
      params.block.syncResourceId,
      params.block.syncSubId || undefined,
      matrix
    );
    await commitRestWrites(
      [
        {
          type: 'update',
          path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}`,
          data: {
            rows: params.block.rows,
            lastSyncedAtMs: Date.now(),
            pendingExternalPush: false,
            lastUpdatedByName: clampString(params.actorName || user.displayName, 120),
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        },
      ],
      12000
    );
    emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: params.block.id });
    return { mode: 'pushed' };
  }

  const res = await getGoogleSpreadsheetValues(
    params.token,
    params.block.syncResourceId,
    params.block.syncSubId || undefined
  );
  const parsed = sheetMatrixToTableBlock(res.values);
  const isOwner = params.block.ownerUid === user.uid;
  const targetCols = isOwner && parsed.columns.length > 0 ? parsed.columns : params.block.columns;
  const nextRows = normalizeTableRows(
    parsed.rows.map((r) => ({
      ...r,
      updatedByName: 'Google Fogli',
      updatedAtMs: Date.now(),
    })),
    targetCols.length || 1
  );

  await commitRestWrites(
    [
      {
        type: 'update',
        path: `${LIVE_BLOCKS_COLLECTION}/${params.block.id}`,
        data: {
          ...(isOwner ? { columns: targetCols } : {}),
          rows: nextRows,
          lastSyncedAtMs: Date.now(),
          pendingExternalPush: false,
          lastUpdatedByName: 'Google Fogli',
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    12000
  );
  emitDomEvent(LIVE_BLOCKS_MUTATED_EVENT, { id: params.block.id });
  return { mode: 'pulled' };
}

// ==========================================
// EMAIL HTML FALLBACK EMBEDDING & PARSING
// ==========================================

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LIVE_BLOCK_MARKER_REGEX = /\[zeno-live:([a-zA-Z0-9_\-]{6,80})\]/g;

export function extractLiveBlockIdsFromEmail(
  htmlBody?: string,
  textBody?: string
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const scan = (src?: string) => {
    if (!src) return;
    LIVE_BLOCK_MARKER_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = LIVE_BLOCK_MARKER_REGEX.exec(src);
    while (match && found.length < 8) {
      const id = match[1];
      if (id && !seen.has(id)) {
        seen.add(id);
        found.push(id);
      }
      match = LIVE_BLOCK_MARKER_REGEX.exec(src);
    }
  };
  scan(htmlBody);
  scan(textBody);
  return found;
}

export function stripHydratedLiveBlockHtml(html: string, hydratedIds: string[]): string {
  if (!html || hydratedIds.length === 0) return html;
  let out = html;
  for (const id of hydratedIds) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const commentBlockRegex = new RegExp(
      `<!--ZENO_LIVE_START:${escaped}-->[\\s\\S]*?<!--ZENO_LIVE_END:${escaped}-->`,
      'g'
    );
    out = out.replace(commentBlockRegex, '');
  }
  return out;
}

export function buildLiveBlockEmailFallbackHtml(block: ZenoLiveBlock): string {
  const kindLabel =
    block.kind === 'poll'
      ? 'MINI-SONDAGGIO INTERATTIVO'
      : block.kind === 'checklist'
      ? block.approvalMode
        ? 'CHECKLIST DI APPROVAZIONE'
        : 'CHECKLIST INTERATTIVA'
      : 'TABELLA DI AVANZAMENTO';

  let innerHtml = '';
  if (block.kind === 'poll') {
    innerHtml = `<ul style="margin:8px 0 0 0;padding-left:18px;color:#1e293b;font-size:13px;line-height:1.5;">${block.options
      .map((o) => `<li style="margin:3px 0;">${escapeHtml(o.label)}</li>`)
      .join('')}</ul>`;
  } else if (block.kind === 'checklist') {
    innerHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;border-collapse:collapse;">${block.items
      .map((it) => {
        const badge = block.approvalMode
          ? it.approval === 'approved'
            ? '&#9989; Approvato'
            : it.approval === 'rejected'
            ? '&#10060; Rifiutato'
            : '&#9203; In attesa'
          : it.done
          ? '&#9745;'
          : '&#9744;';
        return `<tr><td style="padding:4px 0;font-size:13px;color:#1e293b;border-bottom:1px solid #e2e8f0;"><strong style="margin-right:6px;">${badge}</strong>${escapeHtml(
          it.text
        )}</td></tr>`;
      })
      .join('')}</table>`;
  } else {
    const headerCells = [...block.columns, 'Stato']
      .map(
        (c) =>
          `<th align="left" style="padding:6px 8px;background:#f1f5f9;border:1px solid #cbd5e1;font-size:12px;color:#334155;">${escapeHtml(
            c
          )}</th>`
      )
      .join('');
    const bodyRows = block.rows
      .map((r) => {
        const cells = block.columns
          .map(
            (_, idx) =>
              `<td style="padding:6px 8px;border:1px solid #e2e8f0;font-size:12px;color:#1e293b;">${escapeHtml(
                r.cells[idx] || ''
              )}</td>`
          )
          .join('');
        return `<tr>${cells}<td style="padding:6px 8px;border:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#0f172a;">${escapeHtml(
          r.status
        )}</td></tr>`;
      })
      .join('');
    innerHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;border-collapse:collapse;"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  }

  const syncLine =
    block.syncProvider === 'sheets' && block.syncUrl
      ? `<a href="${escapeHtml(
          block.syncUrl
        )}" target="_blank" rel="noopener noreferrer" style="color:#ea580c;text-decoration:underline;font-weight:600;">Apri su Google Fogli</a>`
      : block.syncProvider === 'tasks' && block.syncTitle
      ? `Collegato a Google Tasks: ${escapeHtml(block.syncTitle)}`
      : 'Apri questa email in Zeno Mail per interagire in tempo reale';

  return `<!--ZENO_LIVE_START:${block.id}--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;border:1px solid #fed7aa;border-radius:10px;background:#fffaf5;border-collapse:separate;"><tr><td style="padding:12px 14px;font-family:Arial,Helvetica,sans-serif;"><div style="font-size:10px;font-weight:700;letter-spacing:0.06em;color:#c2410c;">${kindLabel}</div><div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:3px;">${escapeHtml(
    block.title
  )}</div>${
    block.subtitle
      ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${escapeHtml(block.subtitle)}</div>`
      : ''
  }${innerHtml}<div style="margin-top:10px;padding-top:8px;border-top:1px dashed #fdba74;font-size:11px;color:#64748b;">${syncLine} &middot; <span style="font-family:monospace;color:#94a3b8;">[zeno-live:${escapeHtml(
    block.id
  )}]</span></div></td></tr></table><!--ZENO_LIVE_END:${block.id}-->`;
}
