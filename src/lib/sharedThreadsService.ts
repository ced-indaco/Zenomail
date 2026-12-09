import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
  type WriteBatch,
} from 'firebase/firestore';
import { auth, db, legacyNamedDb } from './workspaceAuth';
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

let activeThreadsDb: Firestore = db;

function getAlternateThreadsDb(current: Firestore): Firestore {
  if (legacyNamedDb === db) return current;
  return current === db ? legacyNamedDb : db;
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

function isFallbackTriggerError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message || '') : '';
  return (
    code === 'permission-denied' ||
    code === 'not-found' ||
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    /missing or insufficient permissions|client is offline|not[- ]found|timeout|scadut|deadline-exceeded|unavailable|offline/i.test(
      msg
    )
  );
}

async function commitBatchWithFallback(
  buildBatch: (targetDb: Firestore) => WriteBatch,
  path: string
): Promise<void> {
  const primary = activeThreadsDb;
  const alternate = getAlternateThreadsDb(primary);

  try {
    await withTimeout(
      buildBatch(primary).commit(),
      7000,
      'Salvataggio thread condiviso scaduto: verifica la connessione e riprova.'
    );
    return;
  } catch (err) {
    if (alternate !== primary && isFallbackTriggerError(err)) {
      try {
        await withTimeout(
          buildBatch(alternate).commit(),
          7000,
          'Salvataggio thread condiviso scaduto.'
        );
        activeThreadsDb = alternate;
        return;
      } catch (altErr) {
        handleFirestoreError(altErr, OperationType.WRITE, path);
      }
    }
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
  const docRef = doc(activeThreadsDb, SHARED_THREADS_COLLECTION, docId);
  const existingSnap = await getDoc(docRef).catch(() => null);

  const snapshots = buildEmailSnapshots(params.thread);
  const customer = detectCustomerContact(params.thread, actor.email);
  const subject = clampText(params.thread.lastMessage.subject || '(senza oggetto)', 240, '(senza oggetto)');
  const snippet = clampText(params.thread.snippet || params.thread.lastMessage.snippet || '', 300);
  const cleanComment = clampText(params.initialComment || '', 10000);
  const commentId = cleanComment
    ? sanitizeDocId(`cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    : '';
  const mentionHashes = cleanComment ? extractMentionHashes(cleanComment, participants) : [];

  if (existingSnap?.exists()) {
    const existingData = mapSharedThreadDoc(existingSnap.id, existingSnap.data() as Record<string, unknown>);
    const mergedMap = new Map<string, SharedThreadParticipant>();
    for (const p of existingData.participants) mergedMap.set(p.emailHash, p);
    for (const p of participants) mergedMap.set(p.emailHash, p);
    const mergedParticipants = Array.from(mergedMap.values()).slice(0, MAX_PARTICIPANTS);
    const mergedHashes = mergedParticipants.map((p) => p.emailHash);
    const nextCommentCount = cleanComment ? existingData.commentCount + 1 : existingData.commentCount;

    await commitBatchWithFallback((targetDb) => {
      const batch = writeBatch(targetDb);
      const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, docId);
      batch.update(tRef, {
        subject,
        snippet,
        emailSnapshots: snapshots,
        participantHashes: mergedHashes,
        participants: mergedParticipants,
        status: 'aperto',
        lastCommentPreview: cleanComment
          ? cleanComment.replace(/\s+/g, ' ').slice(0, 300)
          : existingData.lastCommentPreview,
        lastCommentAuthor: cleanComment ? ownerName : existingData.lastCommentAuthor,
        commentCount: nextCommentCount,
        updatedAt: serverTimestamp(),
      });

      if (cleanComment && commentId) {
        const cRef = doc(targetDb, SHARED_THREADS_COLLECTION, docId, 'comments', commentId);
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
    }, `${SHARED_THREADS_COLLECTION}/${docId}`);

    return { sharedThreadId: docId, updatedExisting: true };
  }

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, docId);

    batch.set(tRef, {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (cleanComment && commentId) {
      const cRef = doc(targetDb, SHARED_THREADS_COLLECTION, docId, 'comments', commentId);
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
  }, `${SHARED_THREADS_COLLECTION}/${docId}`);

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

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId);
    const cRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

    batch.update(tRef, {
      lastCommentPreview: preview,
      lastCommentAuthor: authorName,
      commentCount: params.thread.commentCount + 1,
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
  }, `${SHARED_THREADS_COLLECTION}/${safeThreadId}/comments/${commentId}`);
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

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId);
    const cRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

    batch.update(tRef, {
      status: params.nextStatus,
      lastCommentPreview: body.slice(0, 300),
      lastCommentAuthor: authorName,
      commentCount: params.thread.commentCount + 1,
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
  }, `${SHARED_THREADS_COLLECTION}/${safeThreadId}`);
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

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId);
    const cRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', commentId);

    batch.update(tRef, {
      participantHashes,
      participants,
      lastCommentPreview: body.slice(0, 300),
      lastCommentAuthor: actorName,
      commentCount: params.thread.commentCount + 1,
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
  }, `${SHARED_THREADS_COLLECTION}/${safeThreadId}`);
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

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    const tRef = doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId);
    batch.update(tRef, {
      snippet,
      emailSnapshots: snapshots,
      updatedAt: serverTimestamp(),
    });
    return batch;
  }, `${SHARED_THREADS_COLLECTION}/${safeThreadId}`);
}

export async function deleteSharedThread(thread: ZenoSharedThread): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  if (actor.uid !== thread.ownerUid) {
    throw new Error('Solo il proprietario può eliminare questo thread condiviso.');
  }
  const safeThreadId = sanitizeDocId(thread.id);
  const commentsSnap = await getDocs(
    query(collection(activeThreadsDb, SHARED_THREADS_COLLECTION, safeThreadId, 'comments'), limit(250))
  ).catch(() => null);

  await commitBatchWithFallback((targetDb) => {
    const batch = writeBatch(targetDb);
    if (commentsSnap) {
      commentsSnap.docs.forEach((d) => {
        batch.delete(doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId, 'comments', d.id));
      });
    }
    batch.delete(doc(targetDb, SHARED_THREADS_COLLECTION, safeThreadId));
    return batch;
  }, `${SHARED_THREADS_COLLECTION}/${safeThreadId}`);
}

export function subscribeSharedThreads(params: {
  userEmail: string;
  onUpdate: (threads: ZenoSharedThread[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    params.onUpdate([]);
    return () => {};
  }

  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;

  const attach = (targetDb: Firestore, myHash: string, allowFallback: boolean) => {
    if (disposed) return;
    const q = query(
      collection(targetDb, SHARED_THREADS_COLLECTION),
      where('participantHashes', 'array-contains', myHash),
      limit(100)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        activeThreadsDb = targetDb;
        const list = snap.docs
          .map((d) => mapSharedThreadDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        params.onUpdate(list);
      },
      (err) => {
        if (disposed) return;
        if (allowFallback && isFallbackTriggerError(err)) {
          const fallbackDb = getAlternateThreadsDb(targetDb);
          if (fallbackDb !== targetDb) {
            if (activeUnsub) {
              activeUnsub();
              activeUnsub = null;
            }
            attach(fallbackDb, myHash, false);
            return;
          }
        }
        if (isFirestoreQuotaError(err)) {
          params.onError?.(
            new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
          );
          return;
        }
        if (params.onError) params.onError(err);
        else handleFirestoreError(err, OperationType.LIST, SHARED_THREADS_COLLECTION);
      }
    );
  };

  void (async () => {
    const cleanEmail = normalizeEmailKey(params.userEmail || user.email || '');
    const myHash = await emailToPresenceId(cleanEmail);
    if (disposed || !myHash) return;
    attach(activeThreadsDb, myHash, true);
  })();

  return () => {
    disposed = true;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}

export function subscribeSharedThreadComments(
  threadDocId: string,
  onUpdate: (comments: ZenoSharedThreadComment[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const safeId = sanitizeDocId(threadDocId);
  const path = `${SHARED_THREADS_COLLECTION}/${safeId}/comments`;
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;

  const attach = (targetDb: Firestore, allowFallback: boolean) => {
    if (disposed) return;
    const q = query(
      collection(targetDb, SHARED_THREADS_COLLECTION, safeId, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(250)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        const items = snap.docs.map((d) =>
          mapCommentDoc(d.id, d.data() as Record<string, unknown>)
        );
        onUpdate(items);
      },
      (err) => {
        if (disposed) return;
        if (allowFallback && isFallbackTriggerError(err)) {
          const fallbackDb = getAlternateThreadsDb(targetDb);
          if (fallbackDb !== targetDb) {
            if (activeUnsub) {
              activeUnsub();
              activeUnsub = null;
            }
            attach(fallbackDb, false);
            return;
          }
        }
        if (onError) onError(err);
        else handleFirestoreError(err, OperationType.LIST, path);
      }
    );
  };

  attach(activeThreadsDb, true);

  return () => {
    disposed = true;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}
