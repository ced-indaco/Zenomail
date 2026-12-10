import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
  type WriteBatch,
} from 'firebase/firestore';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, db } from './workspaceAuth';
import {
  commitRestWrites,
  getDocumentRest,
  REST_SERVER_TIMESTAMP,
  restIncrement,
  runQueryRest,
  type RestWriteOp,
} from './firestoreRest';
import {
  emailToPresenceId,
  handleFirestoreError,
  isFirestoreQuotaError,
  normalizeEmailKey,
  OperationType,
} from './presenceService';
import type { ParsedMessage, ThreadSummary } from './gmailApi';
import type { WorkspaceContact } from './workspaceApis';

const SHARED_THREADS_COLLECTION = 'zeno_shared_threads';
const MAX_SNAPSHOT_MESSAGES = 15;
const MAX_PARTICIPANTS = 25;

export type SharedThreadStatus = 'aperto' | 'risolto';
export type SharedThreadCommentKind = 'comment' | 'status_change' | 'participants_update';

export interface SharedThreadEmailSnapshot {
  id: string;
  fromName: string;
  fromEmail: string;
  to: string;
  cc: string;
  dateMs: number;
  bodyText: string;
}

export interface SharedThreadParticipant {
  emailHash: string;
  email: string;
  displayName: string;
}

export interface ZenoSharedThread {
  id: string;
  gmailThreadId: string;
  subject: string;
  customerName: string;
  customerEmail: string;
  snippet: string;
  emailSnapshots: SharedThreadEmailSnapshot[];
  ownerUid: string;
  ownerEmail: string;
  ownerEmailHash: string;
  ownerName: string;
  participantHashes: string[];
  participants: SharedThreadParticipant[];
  status: SharedThreadStatus;
  lastCommentPreview: string;
  lastCommentAuthor: string;
  commentCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoSharedThreadComment {
  id: string;
  threadDocId: string;
  authorUid: string;
  authorEmail: string;
  authorEmailHash: string;
  authorName: string;
  kind: SharedThreadCommentKind;
  body: string;
  mentionHashes: string[];
  createdAtMs: number;
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const SDK_WRITE_TIMEOUT_ERR = 'SDK_WRITE_TIMEOUT';

async function commitBatch(
  buildBatch: () => WriteBatch,
  restOps: RestWriteOp[],
  path: string
): Promise<void> {
  try {
    try {
      await withTimeout(buildBatch().commit(), 7000, SDK_WRITE_TIMEOUT_ERR);
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites(
          restOps,
          15000,
          'Salvataggio thread condiviso scaduto: verifica la connessione e riprova.'
        );
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('zeno:threads-mutated'));
        }
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (
    ts &&
    typeof ts === 'object' &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length >= 3 ? cleaned : `th_${Date.now()}`;
}

function clampText(raw: string, maxLen: number, fallback = ''): string {
  const trimmed = (raw || '').trim();
  const val = trimmed || fallback;
  return val.slice(0, maxLen);
}

function htmlToPlainReadableText(html: string): string {
  if (!html) return '';
  try {
    const parser = new DOMParser();
    const docHtml = parser.parseFromString(html, 'text/html');
    docHtml.querySelectorAll('style, script, head').forEach((el) => el.remove());
    const text = docHtml.body?.innerText || docHtml.body?.textContent || '';
    return text.replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}

export function buildSharedThreadDocId(ownerEmailHash: string, gmailThreadId: string): string {
  return sanitizeDocId(`th_${ownerEmailHash.slice(0, 12)}_${gmailThreadId}`);
}

export function buildEmailSnapshots(thread: ThreadSummary): SharedThreadEmailSnapshot[] {
  const rawList: ParsedMessage[] =
    thread.messages && thread.messages.length > 0 ? thread.messages : [thread.lastMessage];
  const sorted = [...rawList].sort((a, b) => (a.internalDate || 0) - (b.internalDate || 0));
  const bounded = sorted.slice(-MAX_SNAPSHOT_MESSAGES);

  return bounded.map((msg, idx) => {
    const plain = (msg.textBody || '').trim() || htmlToPlainReadableText(msg.htmlBody || '') || msg.snippet || '';
    return {
      id: clampText(msg.id || `msg_${idx}`, 128, `msg_${idx}`),
      fromName: clampText(msg.fromName || msg.fromEmail || 'Mittente', 120),
      fromEmail: clampText(normalizeEmailKey(msg.fromEmail || ''), 254),
      to: clampText(msg.to || '', 500),
      cc: clampText(msg.cc || '', 500),
      dateMs:
        typeof msg.internalDate === 'number' && Number.isFinite(msg.internalDate) && msg.internalDate >= 0
          ? Math.round(msg.internalDate)
          : Date.now(),
      bodyText: plain.slice(0, 8000),
    };
  });
}

function detectCustomerContact(
  thread: ThreadSummary,
  selfEmail: string
): { name: string; email: string } {
  const rawList: ParsedMessage[] =
    thread.messages && thread.messages.length > 0 ? thread.messages : [thread.lastMessage];
  const selfLower = normalizeEmailKey(selfEmail);
  const externalMsg =
    rawList.find((m) => normalizeEmailKey(m.fromEmail || '') && normalizeEmailKey(m.fromEmail) !== selfLower) ||
    thread.lastMessage;
  return {
    name: clampText(externalMsg.fromName || externalMsg.fromEmail || 'Cliente', 120),
    email: clampText(normalizeEmailKey(externalMsg.fromEmail || ''), 254),
  };
}

function requireVerifiedFirebaseUser(): {
  uid: string;
  email: string;
  displayName: string;
} {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Sessione Firebase non verificata: effettua nuovamente l’accesso.');
  }
  const email = normalizeEmailKey(user.email);
  return {
    uid: user.uid.slice(0, 128),
    email: email.slice(0, 254),
    displayName: clampText(user.displayName || '', 120, email.split('@')[0]),
  };
}

async function resolveParticipantRecords(
  emails: string[],
  contacts: WorkspaceContact[],
  owner: { email: string; displayName: string; emailHash: string }
): Promise<{ participantHashes: string[]; participants: SharedThreadParticipant[] }> {
  const seenEmails = new Set<string>([owner.email]);
  const participants: SharedThreadParticipant[] = [
    {
      emailHash: owner.emailHash,
      email: owner.email,
      displayName: owner.displayName,
    },
  ];
  const participantHashes: string[] = [owner.emailHash];

  for (const rawEmail of emails) {
    if (participants.length >= MAX_PARTICIPANTS) break;
    const clean = normalizeEmailKey(rawEmail);
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || seenEmails.has(clean)) continue;
    const hash = await emailToPresenceId(clean);
    if (!/^[a-f0-9]{64}$/.test(hash)) continue;
    seenEmails.add(clean);
    const matched = contacts.find((c) => normalizeEmailKey(c.email) === clean);
    const displayName = clampText(matched?.name || '', 120, clean.split('@')[0]);
    participantHashes.push(hash);
    participants.push({
      emailHash: hash,
      email: clean.slice(0, 254),
      displayName,
    });
  }

  return { participantHashes, participants };
}

function extractMentionHashes(body: string, participants: SharedThreadParticipant[]): string[] {
  const lower = body.toLowerCase();
  const matched = new Set<string>();
  for (const p of participants) {
    const emailTag = `@${p.email.toLowerCase()}`;
    const firstPart = p.email.split('@')[0].toLowerCase();
    const nameLower = p.displayName.toLowerCase();
    const compactName = nameLower.replace(/\s+/g, '');
    if (
      lower.includes(emailTag) ||
      (firstPart && lower.includes(`@${firstPart}`)) ||
      (nameLower && lower.includes(`@${nameLower}`)) ||
      (compactName && lower.includes(`@${compactName}`))
    ) {
      matched.add(p.emailHash);
    }
    if (matched.size >= 20) break;
  }
  return Array.from(matched);
}

function mapSharedThreadDoc(id: string, data: Record<string, unknown>): ZenoSharedThread {
  const rawSnapshots = Array.isArray(data.emailSnapshots) ? data.emailSnapshots : [];
  const emailSnapshots: SharedThreadEmailSnapshot[] = rawSnapshots
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, MAX_SNAPSHOT_MESSAGES)
    .map((item, idx) => ({
      id: String(item.id || `msg_${idx}`),
      fromName: String(item.fromName || 'Mittente'),
      fromEmail: String(item.fromEmail || ''),
      to: String(item.to || ''),
      cc: String(item.cc || ''),
      dateMs: typeof item.dateMs === 'number' ? item.dateMs : Date.now(),
      bodyText: String(item.bodyText || ''),
    }));

  const rawParticipants = Array.isArray(data.participants) ? data.participants : [];
  const participants: SharedThreadParticipant[] = rawParticipants
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, MAX_PARTICIPANTS)
    .map((p) => ({
      emailHash: String(p.emailHash || ''),
      email: String(p.email || ''),
      displayName: String(p.displayName || String(p.email || '').split('@')[0] || 'Collega'),
    }))
    .filter((p) => Boolean(p.emailHash && p.email));

  return {
    id,
    gmailThreadId: String(data.gmailThreadId || ''),
    subject: String(data.subject || '(senza oggetto)'),
    customerName: String(data.customerName || ''),
    customerEmail: String(data.customerEmail || ''),
    snippet: String(data.snippet || ''),
    emailSnapshots,
    ownerUid: String(data.ownerUid || ''),
    ownerEmail: String(data.ownerEmail || ''),
    ownerEmailHash: String(data.ownerEmailHash || ''),
    ownerName: String(data.ownerName || 'Utente'),
    participantHashes: Array.isArray(data.participantHashes)
      ? data.participantHashes.filter((h): h is string => typeof h === 'string')
      : [],
    participants,
    status: data.status === 'risolto' ? 'risolto' : 'aperto',
    lastCommentPreview: String(data.lastCommentPreview || ''),
    lastCommentAuthor: String(data.lastCommentAuthor || ''),
    commentCount: typeof data.commentCount === 'number' ? data.commentCount : 0,
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapCommentDoc(id: string, data: Record<string, unknown>): ZenoSharedThreadComment {
  const kindRaw = String(data.kind || 'comment');
  const kind: SharedThreadCommentKind =
    kindRaw === 'status_change' || kindRaw === 'participants_update' ? kindRaw : 'comment';
  return {
    id,
    threadDocId: String(data.threadDocId || ''),
    authorUid: String(data.authorUid || ''),
    authorEmail: String(data.authorEmail || ''),
    authorEmailHash: String(data.authorEmailHash || ''),
    authorName: String(data.authorName || 'Collega'),
    kind,
    body: String(data.body || ''),
    mentionHashes: Array.isArray(data.mentionHashes)
      ? data.mentionHashes.filter((h): h is string => typeof h === 'string')
      : [],
    createdAtMs: toMillis(data.createdAt),
  };
}

export async function shareEmailThread(params: {
  thread: ThreadSummary;
  teammateEmails: string[];
  initialComment?: string;
  contacts: WorkspaceContact[];
  ownerDisplayName?: string;
}): Promise<{ sharedThreadId: string; updatedExisting: boolean }> {
  const actor = requireVerifiedFirebaseUser();
  const ownerName = clampText(params.ownerDisplayName || actor.displayName, 120, actor.email);
  const ownerEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(ownerEmailHash)) {
    throw new Error('Impossibile identificare l’utente per la condivisione.');
  }

  const { participantHashes, participants } = await resolveParticipantRecords(
    params.teammateEmails,
    params.contacts,
    {
      email: actor.email,
      displayName: ownerName,
      emailHash: ownerEmailHash,
    }
  );

  if (participants.length < 2) {
    throw new Error('Aggiungi almeno un collega del team con cui condividere questo thread.');
  }

  const docId = buildSharedThreadDocId(ownerEmailHash, params.thread.id);
  const docPath = `${SHARED_THREADS_COLLECTION}/${docId}`;
  const docRef = doc(db, SHARED_THREADS_COLLECTION, docId);
  let existingData: ZenoSharedThread | null = null;
  try {
    const existingSnap = await withTimeout(getDoc(docRef), 3500, 'SDK_GET_TIMEOUT');
    if (existingSnap.exists()) {
      existingData = mapSharedThreadDoc(
        existingSnap.id,
        existingSnap.data() as Record<string, unknown>
      );
    }
  } catch {
    const restExisting = await getDocumentRest(docPath, 5000).catch(() => null);
    if (restExisting) {
      existingData = mapSharedThreadDoc(restExisting.id || docId, restExisting.data);
    }
  }

  const snapshots = buildEmailSnapshots(params.thread);
  const customer = detectCustomerContact(params.thread, actor.email);
  const subject = clampText(params.thread.lastMessage.subject || '(senza oggetto)', 240, '(senza oggetto)');
  const snippet = clampText(params.thread.snippet || params.thread.lastMessage.snippet || '', 300);
  const cleanComment = clampText(params.initialComment || '', 10000);
  const commentId = cleanComment
    ? sanitizeDocId(`cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    : '';
  const mentionHashes = cleanComment ? extractMentionHashes(cleanComment, participants) : [];

  if (existingData) {
    const mergedMap = new Map<string, SharedThreadParticipant>();
    // Keep owner first so ownerEmailHash is always retained within MAX_PARTICIPANTS
    mergedMap.set(ownerEmailHash, {
      emailHash: ownerEmailHash,
      email: actor.email,
      displayName: ownerName,
    });
    for (const p of existingData.participants) mergedMap.set(p.emailHash, p);
    for (const p of participants) mergedMap.set(p.emailHash, p);
    const mergedParticipants = Array.from(mergedMap.values()).slice(0, MAX_PARTICIPANTS);
    const mergedHashes = mergedParticipants.map((p) => p.emailHash);
    const commentPath = `${SHARED_THREADS_COLLECTION}/${docId}/comments/${commentId}`;
    const restOps: RestWriteOp[] = [
      {
        type: 'update',
        path: docPath,
        data: {
          subject,
          snippet,
          emailSnapshots: snapshots,
          participantHashes: mergedHashes,
          participants: mergedParticipants,
          status: 'aperto',
          lastCommentPreview: cleanComment
            ? cleanComment.replace(/\s+/g, ' ').slice(0, 300)
            : existingData.lastCommentPreview.slice(0, 300),
          lastCommentAuthor: cleanComment ? ownerName : existingData.lastCommentAuthor.slice(0, 120),
          commentCount: cleanComment ? restIncrement(1) : existingData.commentCount,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ];
    if (cleanComment && commentId) {
      restOps.push({
        type: 'set',
        path: commentPath,
        exists: false,
        data: {
          id: commentId,
          threadDocId: docId,
          authorUid: actor.uid,
          authorEmail: actor.email,
          authorEmailHash: ownerEmailHash,
          authorName: ownerName,
          kind: 'comment',
          body: cleanComment,
          mentionHashes,
          createdAt: REST_SERVER_TIMESTAMP,
        },
      });
    }

    await commitBatch(
      () => {
        const batch = writeBatch(db);
        const tRef = doc(db, SHARED_THREADS_COLLECTION, docId);
        batch.update(tRef, {
          subject,
          snippet,
          emailSnapshots: snapshots,
          participantHashes: mergedHashes,
          participants: mergedParticipants,
          status: 'aperto',
          lastCommentPreview: cleanComment
            ? cleanComment.replace(/\s+/g, ' ').slice(0, 300)
            : existingData.lastCommentPreview.slice(0, 300),
          lastCommentAuthor: cleanComment ? ownerName : existingData.lastCommentAuthor.slice(0, 120),
          commentCount: cleanComment ? increment(1) : existingData.commentCount,
          updatedAt: serverTimestamp(),
        });

        if (cleanComment && commentId) {
          const cRef = doc(db, SHARED_THREADS_COLLECTION, docId, 'comments', commentId);
          batch.set(cRef, {
            id: commentId,
            threadDocId: docId,
            authorUid: actor.uid,
            authorEmail: actor.email,
            authorEmailHash: ownerEmailHash,
            authorName: ownerName,
            kind: 'comment',
            body: cleanComment,
            mentionHashes,
            createdAt: serverTimestamp(),
          });
        }
        return batch;
      },
      restOps,
      docPath
    );

    return { sharedThreadId: docId, updatedExisting: true };
  }

  const threadPayload = {
    id: docId,
    gmailThreadId: clampText(params.thread.id, 128, docId),
    subject,
    customerName: customer.name,
    customerEmail: customer.email,
    snippet,
    emailSnapshots: snapshots,
    ownerUid: actor.uid,
    ownerEmail: actor.email,
    ownerEmailHash,
    ownerName,
    participantHashes,
    participants,
    status: 'aperto',
    lastCommentPreview: cleanComment ? cleanComment.replace(/\s+/g, ' ').slice(0, 300) : '',
    lastCommentAuthor: cleanComment ? ownerName : '',
    commentCount: cleanComment ? 1 : 0,
  };
  const restCreateOps: RestWriteOp[] = [
    {
      type: 'set',
      path: docPath,
      exists: false,
      data: {
        ...threadPayload,
        createdAt: REST_SERVER_TIMESTAMP,
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    },
  ];
  if (cleanComment && commentId) {
    restCreateOps.push({
      type: 'set',
      path: `${SHARED_THREADS_COLLECTION}/${docId}/comments/${commentId}`,
      exists: false,
      data: {
        id: commentId,
        threadDocId: docId,
        authorUid: actor.uid,
        authorEmail: actor.email,
        authorEmailHash: ownerEmailHash,
        authorName: ownerName,
        kind: 'comment',
        body: cleanComment,
        mentionHashes,
        createdAt: REST_SERVER_TIMESTAMP,
      },
    });
  }

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const tRef = doc(db, SHARED_THREADS_COLLECTION, docId);

      batch.set(tRef, {
        ...threadPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (cleanComment && commentId) {
        const cRef = doc(db, SHARED_THREADS_COLLECTION, docId, 'comments', commentId);
        batch.set(cRef, {
          id: commentId,
          threadDocId: docId,
          authorUid: actor.uid,
          authorEmail: actor.email,
          authorEmailHash: ownerEmailHash,
          authorName: ownerName,
          kind: 'comment',
          body: cleanComment,
          mentionHashes,
          createdAt: serverTimestamp(),
        });
      }

      return batch;
    },
    restCreateOps,
    docPath
  );

  return { sharedThreadId: docId, updatedExisting: false };
}

export async function addSharedThreadComment(params: {
  thread: ZenoSharedThread;
  body: string;
  authorDisplayName?: string;
}): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  const authorEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(authorEmailHash)) {
    throw new Error('Impossibile identificare l’autore del commento.');
  }
  const body = clampText(params.body, 10000);
  if (!body) {
    throw new Error('Scrivi un commento prima di inviare.');
  }
  const authorName = clampText(params.authorDisplayName || actor.displayName, 120, actor.email);
  const safeThreadId = sanitizeDocId(params.thread.id);
  const commentId = sanitizeDocId(`cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const mentionHashes = extractMentionHashes(body, params.thread.participants);
  const preview = body.replace(/\s+/g, ' ').slice(0, 300);

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const tRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId);
      const cRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

      batch.update(tRef, {
        lastCommentPreview: preview,
        lastCommentAuthor: authorName,
        commentCount: increment(1),
        updatedAt: serverTimestamp(),
      });

      batch.set(cRef, {
        id: commentId,
        threadDocId: safeThreadId,
        authorUid: actor.uid,
        authorEmail: actor.email,
        authorEmailHash,
        authorName,
        kind: 'comment',
        body,
        mentionHashes,
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'update',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
        data: {
          lastCommentPreview: preview,
          lastCommentAuthor: authorName,
          commentCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${commentId}`,
        exists: false,
        data: {
          id: commentId,
          threadDocId: safeThreadId,
          authorUid: actor.uid,
          authorEmail: actor.email,
          authorEmailHash,
          authorName,
          kind: 'comment',
          body,
          mentionHashes,
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${commentId}`
  );
}

export async function updateSharedThreadStatus(params: {
  thread: ZenoSharedThread;
  nextStatus: SharedThreadStatus;
  actorDisplayName?: string;
}): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  const authorEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(authorEmailHash)) return;
  const authorName = clampText(params.actorDisplayName || actor.displayName, 120, actor.email);
  const safeThreadId = sanitizeDocId(params.thread.id);
  const commentId = sanitizeDocId(`st_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const body =
    params.nextStatus === 'risolto'
      ? `${authorName} ha segnato la discussione come risolta`
      : `${authorName} ha riaperto la discussione`;

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const tRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId);
      const cRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

      batch.update(tRef, {
        status: params.nextStatus,
        lastCommentPreview: body.slice(0, 300),
        lastCommentAuthor: authorName,
        commentCount: increment(1),
        updatedAt: serverTimestamp(),
      });

      batch.set(cRef, {
        id: commentId,
        threadDocId: safeThreadId,
        authorUid: actor.uid,
        authorEmail: actor.email,
        authorEmailHash,
        authorName,
        kind: 'status_change',
        body,
        mentionHashes: [],
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'update',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
        data: {
          status: params.nextStatus,
          lastCommentPreview: body.slice(0, 300),
          lastCommentAuthor: authorName,
          commentCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${commentId}`,
        exists: false,
        data: {
          id: commentId,
          threadDocId: safeThreadId,
          authorUid: actor.uid,
          authorEmail: actor.email,
          authorEmailHash,
          authorName,
          kind: 'status_change',
          body,
          mentionHashes: [],
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${SHARED_THREADS_COLLECTION}/${safeThreadId}`
  );
}

export async function updateSharedThreadParticipants(params: {
  thread: ZenoSharedThread;
  teammateEmails: string[];
  contacts: WorkspaceContact[];
  actorDisplayName?: string;
}): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  if (actor.uid !== params.thread.ownerUid) {
    throw new Error('Solo chi ha condiviso il thread può modificare i partecipanti.');
  }
  const ownerEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(ownerEmailHash)) return;
  const actorName = clampText(params.actorDisplayName || actor.displayName, 120, actor.email);

  const { participantHashes, participants } = await resolveParticipantRecords(
    params.teammateEmails,
    params.contacts,
    {
      email: actor.email,
      displayName: actorName,
      emailHash: ownerEmailHash,
    }
  );
  if (participants.length < 2) {
    throw new Error('Il thread deve avere almeno un collega partecipante oltre a te.');
  }

  const safeThreadId = sanitizeDocId(params.thread.id);
  const commentId = sanitizeDocId(`pt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const namesSummary = participants
    .filter((p) => p.emailHash !== ownerEmailHash)
    .map((p) => p.displayName)
    .join(', ');
  const body = clampText(`${actorName} ha aggiornato i partecipanti: ${namesSummary}`, 1000);

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const tRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId);
      const cRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

      batch.update(tRef, {
        participantHashes,
        participants,
        lastCommentPreview: body.slice(0, 300),
        lastCommentAuthor: actorName,
        commentCount: increment(1),
        updatedAt: serverTimestamp(),
      });

      batch.set(cRef, {
        id: commentId,
        threadDocId: safeThreadId,
        authorUid: actor.uid,
        authorEmail: actor.email,
        authorEmailHash: ownerEmailHash,
        authorName: actorName,
        kind: 'participants_update',
        body,
        mentionHashes: [],
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'update',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
        data: {
          participantHashes,
          participants,
          lastCommentPreview: body.slice(0, 300),
          lastCommentAuthor: actorName,
          commentCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${commentId}`,
        exists: false,
        data: {
          id: commentId,
          threadDocId: safeThreadId,
          authorUid: actor.uid,
          authorEmail: actor.email,
          authorEmailHash: ownerEmailHash,
          authorName: actorName,
          kind: 'participants_update',
          body,
          mentionHashes: [],
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${SHARED_THREADS_COLLECTION}/${safeThreadId}`
  );
}

export async function refreshSharedThreadEmailSnapshots(params: {
  sharedThread: ZenoSharedThread;
  liveGmailThread: ThreadSummary;
}): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  if (actor.uid !== params.sharedThread.ownerUid) {
    throw new Error('Solo chi ha originato il thread può sincronizzare nuove email dal proprio Gmail.');
  }
  const safeThreadId = sanitizeDocId(params.sharedThread.id);
  const snapshots = buildEmailSnapshots(params.liveGmailThread);
  const snippet = clampText(
    params.liveGmailThread.snippet || params.liveGmailThread.lastMessage.snippet || '',
    300
  );

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const tRef = doc(db, SHARED_THREADS_COLLECTION, safeThreadId);
      batch.update(tRef, {
        snippet,
        emailSnapshots: snapshots,
        updatedAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
        data: {
          snippet,
          emailSnapshots: snapshots,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${SHARED_THREADS_COLLECTION}/${safeThreadId}`
  );
}

export async function deleteSharedThread(thread: ZenoSharedThread): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  if (actor.uid !== thread.ownerUid) {
    throw new Error('Solo il proprietario può eliminare questo thread condiviso.');
  }
  const safeThreadId = sanitizeDocId(thread.id);
  const commentIds = await withTimeout(
    getDocs(query(collection(db, SHARED_THREADS_COLLECTION, safeThreadId, 'comments'), limit(250))),
    3500,
    'SDK_LIST_TIMEOUT'
  )
    .then((snap) => snap.docs.map((d) => d.id))
    .catch(async () => {
      const restComments = await runQueryRest({
        parentPath: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
        collectionId: 'comments',
        limit: 250,
      }).catch(() => []);
      return restComments.map((d) => d.id);
    });

  const restDeleteOps: RestWriteOp[] = [
    ...commentIds.map((cid) => ({
      type: 'delete' as const,
      path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${cid}`,
    })),
    {
      type: 'delete' as const,
      path: `${SHARED_THREADS_COLLECTION}/${safeThreadId}`,
    },
  ];

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      commentIds.forEach((cid) => {
        batch.delete(doc(db, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', cid));
      });
      batch.delete(doc(db, SHARED_THREADS_COLLECTION, safeThreadId));
      return batch;
    },
    restDeleteOps,
    `${SHARED_THREADS_COLLECTION}/${safeThreadId}`
  );
}

export function subscribeSharedThreads(params: {
  userEmail: string;
  onUpdate: (threads: ZenoSharedThread[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  let disposed = false;
  let activeUnsubs: Unsubscribe[] = [];
  let attachedKey = '';

  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;

  const stopActive = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener('zeno:threads-mutated', mutatedHandler);
      mutatedHandler = null;
    }
    activeUnsubs.forEach((u) => u());
    activeUnsubs = [];
    attachedKey = '';
  };

  const attachForUser = async (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified || !user.email) {
      stopActive();
      params.onUpdate([]);
      return;
    }

    const authEmail = normalizeEmailKey(user.email);
    const paramEmail = normalizeEmailKey(params.userEmail || authEmail);
    const nextKey = `${user.uid}|${authEmail}|${paramEmail}`;
    if (attachedKey === nextKey && activeUnsubs.length > 0) return;

    stopActive();
    attachedKey = nextKey;

    const authHash = await emailToPresenceId(authEmail);
    const paramHash =
      paramEmail && paramEmail !== authEmail ? await emailToPresenceId(paramEmail) : '';
    if (disposed || attachedKey !== nextKey) return;

    const ownerDocs = new Map<string, ZenoSharedThread>();
    const participantDocs = new Map<string, ZenoSharedThread>();
    const altParticipantDocs = new Map<string, ZenoSharedThread>();
    let ownerLoaded = false;
    let participantLoaded = false;

    const emitMerged = () => {
      if (disposed) return;
      if (!ownerLoaded && !participantLoaded) return;
      const merged = new Map<string, ZenoSharedThread>();
      ownerDocs.forEach((v, k) => merged.set(k, v));
      participantDocs.forEach((v, k) => merged.set(k, v));
      altParticipantDocs.forEach((v, k) => merged.set(k, v));
      const list = Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      params.onUpdate(list);
    };

    const runRestFetch = async () => {
      if (disposed || attachedKey !== nextKey) return;
      try {
        const queries: Promise<void>[] = [
          runQueryRest({
            collectionId: SHARED_THREADS_COLLECTION,
            filters: [{ fieldPath: 'ownerUid', op: 'EQUAL', value: user.uid }],
            limit: 100,
          }).then((rows) => {
            if (disposed) return;
            ownerDocs.clear();
            rows.forEach((r) => ownerDocs.set(r.id, mapSharedThreadDoc(r.id, r.data)));
            ownerLoaded = true;
          }),
        ];
        if (authHash) {
          queries.push(
            runQueryRest({
              collectionId: SHARED_THREADS_COLLECTION,
              filters: [{ fieldPath: 'participantHashes', op: 'ARRAY_CONTAINS', value: authHash }],
              limit: 100,
            }).then((rows) => {
              if (disposed) return;
              participantDocs.clear();
              rows.forEach((r) => participantDocs.set(r.id, mapSharedThreadDoc(r.id, r.data)));
              participantLoaded = true;
            })
          );
        }
        await Promise.all(queries);
        emitMerged();
      } catch (err) {
        if (!ownerLoaded && !participantLoaded && params.onError) {
          params.onError(err);
        }
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!ownerLoaded && !participantLoaded) {
          void runRestFetch();
        }
      }, 3500);
      mutatedHandler = () => {
        void runRestFetch();
      };
      window.addEventListener('zeno:threads-mutated', mutatedHandler);
    }

    const handleStreamErr = (err: unknown, isPrimary: boolean) => {
      if (disposed) return;
      if (isFirestoreQuotaError(err)) {
        params.onError?.(
          new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
        );
        return;
      }
      if (!isPrimary) return;
      if (params.onError) params.onError(err);
      else handleFirestoreError(err, OperationType.LIST, SHARED_THREADS_COLLECTION);
    };

    const qOwner = query(
      collection(db, SHARED_THREADS_COLLECTION),
      where('ownerUid', '==', user.uid),
      limit(100)
    );
    activeUnsubs.push(
      onSnapshot(
        qOwner,
        (snap) => {
          if (disposed) return;
          ownerDocs.clear();
          snap.docs.forEach((d) => {
            ownerDocs.set(d.id, mapSharedThreadDoc(d.id, d.data() as Record<string, unknown>));
          });
          ownerLoaded = true;
          emitMerged();
        },
        (err) => handleStreamErr(err, !authHash)
      )
    );

    if (authHash) {
      const qParticipant = query(
        collection(db, SHARED_THREADS_COLLECTION),
        where('participantHashes', 'array-contains', authHash),
        limit(100)
      );
      activeUnsubs.push(
        onSnapshot(
          qParticipant,
          (snap) => {
            if (disposed) return;
            participantDocs.clear();
            snap.docs.forEach((d) => {
              participantDocs.set(
                d.id,
                mapSharedThreadDoc(d.id, d.data() as Record<string, unknown>)
              );
            });
            participantLoaded = true;
            emitMerged();
          },
          (err) => handleStreamErr(err, true)
        )
      );
    }

    if (paramHash && paramHash !== authHash) {
      const qAlt = query(
        collection(db, SHARED_THREADS_COLLECTION),
        where('participantHashes', 'array-contains', paramHash),
        limit(100)
      );
      activeUnsubs.push(
        onSnapshot(
          qAlt,
          (snap) => {
            if (disposed) return;
            altParticipantDocs.clear();
            snap.docs.forEach((d) => {
              altParticipantDocs.set(
                d.id,
                mapSharedThreadDoc(d.id, d.data() as Record<string, unknown>)
              );
            });
            emitMerged();
          },
          () => {
            // Non-fatal secondary alias lookup
          }
        )
      );
    }
  };

  if (auth.currentUser?.emailVerified && auth.currentUser.email) {
    void attachForUser(auth.currentUser);
  }

  const unsubAuth = onAuthStateChanged(auth, (user) => {
    void attachForUser(user);
  });

  return () => {
    disposed = true;
    unsubAuth();
    stopActive();
  };
}

export function subscribeSharedThreadComments(
  threadDocId: string,
  onUpdate: (comments: ZenoSharedThreadComment[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;
  const safeId = sanitizeDocId(threadDocId);
  const path = `${SHARED_THREADS_COLLECTION}/${safeId}/comments`;

  const stopActive = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener('zeno:threads-mutated', mutatedHandler);
      mutatedHandler = null;
    }
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
      attachedUid = '';
    }
  };

  const attachForUser = (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified) {
      stopActive();
      onUpdate([]);
      return;
    }
    if (attachedUid === user.uid && activeUnsub) return;
    stopActive();
    attachedUid = user.uid;

    let sdkDelivered = false;
    const runRestComments = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          parentPath: `${SHARED_THREADS_COLLECTION}/${safeId}`,
          collectionId: 'comments',
          orderBy: { fieldPath: 'createdAt', direction: 'ASCENDING' },
          limit: 250,
        });
        if (!disposed && !sdkDelivered) {
          onUpdate(rows.map((r) => mapCommentDoc(r.id, r.data)));
        }
      } catch {
        // SDK error handler already notifies if needed
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!sdkDelivered) void runRestComments();
      }, 3000);
      mutatedHandler = () => {
        sdkDelivered = false;
        void runRestComments();
      };
      window.addEventListener('zeno:threads-mutated', mutatedHandler);
    }

    const q = query(
      collection(db, SHARED_THREADS_COLLECTION, safeId, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(250)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        sdkDelivered = true;
        const items = snap.docs.map((d) =>
          mapCommentDoc(d.id, d.data() as Record<string, unknown>)
        );
        onUpdate(items);
      },
      (err) => {
        if (disposed) return;
        if (onError) onError(err);
        else handleFirestoreError(err, OperationType.LIST, path);
      }
    );
  };

  if (auth.currentUser?.emailVerified) {
    attachForUser(auth.currentUser);
  }

  const unsubAuth = onAuthStateChanged(auth, (user) => {
    attachForUser(user);
  });

  return () => {
    disposed = true;
    unsubAuth();
    stopActive();
  };
}
