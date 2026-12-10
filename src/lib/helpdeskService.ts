import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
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
  REST_SERVER_TIMESTAMP,
  restIncrement,
  runQueryRest,
  type RestWriteOp,
} from './firestoreRest';
import {
  emailToPresenceId,
  handleFirestoreError,
  normalizeEmailKey,
  OperationType,
} from './presenceService';
import { OutgoingAttachment, sendEmail } from './gmailApi';
import {
  createDriveFolder,
  createDrivePermission,
  listDriveFiles,
  listMyWorkspaceGroups,
  uploadFileToDrive,
} from './workspaceApis';

export const HELPDESK_GROUP_EMAIL = 'helpdesk@gruppoks.it';
export const HELPDESK_ADMIN_EMAIL = 'ced@indaco-servizi.eu';

export const DEFAULT_HELPDESK_OPERATORS: { email: string; displayName: string }[] = [
  { email: 'fbalboni@indaco-servizi.eu', displayName: 'F. Balboni' },
  { email: 'gmarino@indaco-servizi.eu', displayName: 'G. Marino' },
];

const TICKETS_COLLECTION = 'zeno_tickets';
const OPERATORS_COLLECTION = 'zeno_helpdesk_operators';
const DRIVE_TICKETS_FOLDER_NAME = 'Zeno Assistenza';
const MAX_UPLOAD_FILES = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_EMAIL_INLINE_ATTACHMENTS_BYTES = 10 * 1024 * 1024;

export type TicketCategory = 'it_support' | 'hardware' | 'software' | 'accessi' | 'altro';
export type TicketPriority = 'bassa' | 'normale' | 'alta' | 'urgente';
export type TicketStatus = 'nuovo' | 'in_lavorazione' | 'chiuso';

export const TICKET_CATEGORIES: { id: TicketCategory; label: string }[] = [
  { id: 'it_support', label: 'Supporto IT' },
  { id: 'software', label: 'Software & App' },
  { id: 'hardware', label: 'Hardware & PC' },
  { id: 'accessi', label: 'Account & Accessi' },
  { id: 'altro', label: 'Altro' },
];

export const TICKET_PRIORITIES: { id: TicketPriority; label: string }[] = [
  { id: 'bassa', label: 'Bassa' },
  { id: 'normale', label: 'Normale' },
  { id: 'alta', label: 'Alta' },
  { id: 'urgente', label: 'Urgente' },
];

export const TICKET_STATUS_META: Record<
  TicketStatus,
  { label: string; dotColor: string; textClass: string; badgeClass: string }
> = {
  nuovo: {
    label: 'Nuovo',
    dotColor: '#0F6CBD',
    textClass: 'text-[#0F6CBD] dark:text-[#479EF5]',
    badgeClass: 'bg-sky-50 text-[#0F6CBD] border-sky-200 dark:bg-sky-950/50 dark:text-[#479EF5] dark:border-sky-800',
  },
  in_lavorazione: {
    label: 'In lavorazione',
    dotColor: '#D97706',
    textClass: 'text-amber-700 dark:text-amber-400',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  },
  chiuso: {
    label: 'Chiuso',
    dotColor: '#16A34A',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  },
};

export interface TicketAttachment {
  name: string;
  mimeType: string;
  size: number;
  driveFileId: string;
  webViewLink: string;
  isImage: boolean;
}

export interface ZenoTicket {
  id: string;
  ticketNumber: string;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  requesterUid: string;
  requesterEmail: string;
  requesterEmailHash: string;
  requesterName: string;
  assignedToEmail: string;
  assignedToName: string;
  lastMessagePreview: string;
  messageCount: number;
  closedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoTicketMessage {
  id: string;
  ticketId: string;
  senderUid: string;
  senderEmail: string;
  senderName: string;
  senderRole: 'requester' | 'helpdesk';
  kind: 'message' | 'status_change';
  body: string;
  attachments: TicketAttachment[];
  createdAtMs: number;
}

export interface ZenoHelpdeskOperatorRecord {
  emailHash: string;
  email: string;
  displayName: string;
  isDefault: boolean;
}

export interface UserHelpdeskRole {
  isOperator: boolean;
  isHelpdeskAdmin: boolean;
  isGroupMemberInGoogle: boolean;
}

let cachedDriveFolderByEmail = new Map<string, string>();
let connectionTested = false;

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
          'Salvataggio ticket scaduto: verifica la connessione e riprova.'
        );
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('zeno:tickets-mutated'));
        }
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function testHelpdeskFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await withTimeout(
      getDocFromServer(doc(db, 'test', 'connection')),
      4000,
      'Connection test timeout'
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifica la configurazione Firebase: il client Firestore risulta offline.');
    }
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
  return cleaned.length >= 3 ? cleaned : `tk_${Date.now()}`;
}

function generateTicketNumber(): string {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TK-${yy}${mm}${dd}-${rand}`;
}

function clampText(raw: string, maxLen: number, fallback = ''): string {
  const trimmed = (raw || '').trim();
  const val = trimmed || fallback;
  return val.slice(0, maxLen);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeDriveUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function mapTicketDoc(id: string, data: Record<string, unknown>): ZenoTicket {
  const statusRaw = String(data.status || 'nuovo');
  const status: TicketStatus =
    statusRaw === 'in_lavorazione' || statusRaw === 'chiuso' ? statusRaw : 'nuovo';
  const catRaw = String(data.category || 'it_support');
  const category: TicketCategory =
    catRaw === 'hardware' || catRaw === 'software' || catRaw === 'accessi' || catRaw === 'altro'
      ? catRaw
      : 'it_support';
  const prioRaw = String(data.priority || 'normale');
  const priority: TicketPriority =
    prioRaw === 'bassa' || prioRaw === 'alta' || prioRaw === 'urgente' ? prioRaw : 'normale';

  return {
    id,
    ticketNumber: String(data.ticketNumber || id),
    subject: String(data.subject || 'Richiesta supporto'),
    category,
    priority,
    status,
    requesterUid: String(data.requesterUid || ''),
    requesterEmail: String(data.requesterEmail || ''),
    requesterEmailHash: String(data.requesterEmailHash || ''),
    requesterName: String(data.requesterName || 'Utente'),
    assignedToEmail: String(data.assignedToEmail || ''),
    assignedToName: String(data.assignedToName || ''),
    lastMessagePreview: String(data.lastMessagePreview || ''),
    messageCount: typeof data.messageCount === 'number' ? data.messageCount : 1,
    closedAtMs: typeof data.closedAtMs === 'number' ? data.closedAtMs : 0,
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapTicketMessageDoc(id: string, data: Record<string, unknown>): ZenoTicketMessage {
  const rawAtts = Array.isArray(data.attachments) ? data.attachments : [];
  const attachments: TicketAttachment[] = rawAtts
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .slice(0, MAX_UPLOAD_FILES)
    .map((a) => ({
      name: String(a.name || 'allegato'),
      mimeType: String(a.mimeType || 'application/octet-stream'),
      size: typeof a.size === 'number' ? a.size : 0,
      driveFileId: String(a.driveFileId || ''),
      webViewLink: String(a.webViewLink || ''),
      isImage: Boolean(a.isImage),
    }))
    .filter((a) => Boolean(a.driveFileId));

  return {
    id,
    ticketId: String(data.ticketId || ''),
    senderUid: String(data.senderUid || ''),
    senderEmail: String(data.senderEmail || ''),
    senderName: String(data.senderName || 'Utente'),
    senderRole: data.senderRole === 'helpdesk' ? 'helpdesk' : 'requester',
    kind: data.kind === 'status_change' ? 'status_change' : 'message',
    body: String(data.body || ''),
    attachments,
    createdAtMs: toMillis(data.createdAt),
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
    email,
    displayName: clampText(user.displayName || '', 120, email.split('@')[0]),
  };
}

export function getSyncDefaultHelpdeskRole(email: string): UserHelpdeskRole {
  const cleanEmail = normalizeEmailKey(email);
  return {
    isOperator: DEFAULT_HELPDESK_OPERATORS.some((op) => op.email === cleanEmail),
    isHelpdeskAdmin: cleanEmail === HELPDESK_ADMIN_EMAIL,
    isGroupMemberInGoogle: false,
  };
}

export async function resolveUserHelpdeskRole(
  token: string | null,
  email: string
): Promise<UserHelpdeskRole> {
  const cleanEmail = normalizeEmailKey(email);
  const isDefaultOp = DEFAULT_HELPDESK_OPERATORS.some((op) => op.email === cleanEmail);
  const isHelpdeskAdmin = cleanEmail === HELPDESK_ADMIN_EMAIL;

  let isDynamicOp = false;
  const currentUser = auth.currentUser;
  if (currentUser?.emailVerified && cleanEmail) {
    const myHash = await emailToPresenceId(cleanEmail);
    if (myHash) {
      try {
        const snap = await withTimeout(
          getDoc(doc(db, OPERATORS_COLLECTION, myHash)),
          5000,
          'Timeout lettura ruolo helpdesk'
        );
        isDynamicOp = snap.exists();
      } catch {
        // Keep isDefaultOp / isHelpdeskAdmin intact
      }
    }
  }

  let isGroupMemberInGoogle = false;
  if (token && cleanEmail) {
    try {
      const res = await listMyWorkspaceGroups(token, cleanEmail);
      isGroupMemberInGoogle = res.groups.some(
        (g) => normalizeEmailKey(g.email) === HELPDESK_GROUP_EMAIL
      );
    } catch {
      // Cloud Identity check is best-effort enhancement
    }
  }

  return {
    isOperator: isDefaultOp || isDynamicOp,
    isHelpdeskAdmin,
    isGroupMemberInGoogle,
  };
}

export function subscribeHelpdeskOperators(
  onUpdate: (operators: ZenoHelpdeskOperatorRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  const path = OPERATORS_COLLECTION;

  const stopActive = () => {
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };

  const attachForUser = (user: User | null) => {
    stopActive();
    if (disposed) return;
    if (!user || !user.emailVerified) {
      return;
    }
    const q = query(collection(db, OPERATORS_COLLECTION), limit(50));
    activeUnsub = onSnapshot(
      q,
      async (snap) => {
        if (disposed) return;
        const byEmail = new Map<string, ZenoHelpdeskOperatorRecord>();
        for (const def of DEFAULT_HELPDESK_OPERATORS) {
          const hash = (await emailToPresenceId(def.email)) || def.email;
          byEmail.set(def.email, {
            emailHash: hash,
            email: def.email,
            displayName: def.displayName,
            isDefault: true,
          });
        }
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          const em = normalizeEmailKey(String(data.email || ''));
          if (!em) continue;
          byEmail.set(em, {
            emailHash: d.id,
            email: em,
            displayName: String(data.displayName || em.split('@')[0]),
            isDefault: DEFAULT_HELPDESK_OPERATORS.some((op) => op.email === em),
          });
        }
        if (!disposed) onUpdate(Array.from(byEmail.values()));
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
    if (disposed) return;
    if (user?.emailVerified && activeUnsub) return;
    attachForUser(user);
  });

  return () => {
    disposed = true;
    unsubAuth();
    stopActive();
  };
}

export async function addHelpdeskOperator(
  emailRaw: string,
  displayNameRaw?: string
): Promise<void> {
  const actor = requireVerifiedFirebaseUser();
  const cleanEmail = normalizeEmailKey(emailRaw);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Inserisci un indirizzo email valido.');
  }
  const emailHash = await emailToPresenceId(cleanEmail);
  if (!emailHash) {
    throw new Error('Impossibile calcolare l’identificativo dell’operatore.');
  }
  const path = `${OPERATORS_COLLECTION}/${emailHash}`;
  try {
    await withTimeout(
      setDoc(doc(db, OPERATORS_COLLECTION, emailHash), {
        emailHash,
        email: cleanEmail.slice(0, 254),
        displayName: clampText(displayNameRaw || '', 120, cleanEmail.split('@')[0]),
        addedByUid: actor.uid,
        createdAt: serverTimestamp(),
      }),
      8000,
      'Salvataggio operatore scaduto.'
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function removeHelpdeskOperator(emailRaw: string): Promise<void> {
  requireVerifiedFirebaseUser();
  const cleanEmail = normalizeEmailKey(emailRaw);
  if (DEFAULT_HELPDESK_OPERATORS.some((op) => op.email === cleanEmail)) {
    throw new Error('Gli operatori predefiniti di helpdesk@gruppoks.it non possono essere rimossi.');
  }
  const emailHash = await emailToPresenceId(cleanEmail);
  if (!emailHash) return;
  const path = `${OPERATORS_COLLECTION}/${emailHash}`;
  try {
    await withTimeout(
      deleteDoc(doc(db, OPERATORS_COLLECTION, emailHash)),
      8000,
      'Rimozione operatore scaduta.'
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeTickets(params: {
  isOperator?: boolean;
  canViewAll?: boolean;
  userUid?: string;
  onUpdate: (tickets: ZenoTicket[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  let disposed = false;
  let activeUnsubs: Unsubscribe[] = [];
  let attachedUid = '';
  const path = TICKETS_COLLECTION;
  const viewAll = Boolean(params.canViewAll ?? params.isOperator);

  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;

  const stopActive = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener('zeno:tickets-mutated', mutatedHandler);
      mutatedHandler = null;
    }
    activeUnsubs.forEach((u) => u());
    activeUnsubs = [];
    attachedUid = '';
  };

  const attachForUser = (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified || !user.email) {
      stopActive();
      params.onUpdate([]);
      return;
    }
    if (attachedUid === user.uid && activeUnsubs.length > 0) return;
    stopActive();
    attachedUid = user.uid;

    if (viewAll) {
      let sdkDelivered = false;
      const runRestAll = async () => {
        if (disposed || attachedUid !== user.uid) return;
        try {
          const rows = await runQueryRest({
            collectionId: TICKETS_COLLECTION,
            orderBy: { fieldPath: 'updatedAt', direction: 'DESCENDING' },
            limit: 120,
          });
          if (disposed) return;
          const list = rows
            .map((r) => mapTicketDoc(r.id, r.data))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          params.onUpdate(list);
        } catch (err) {
          if (!sdkDelivered && params.onError) params.onError(err);
        }
      };

      if (typeof window !== 'undefined') {
        fallbackTimer = window.setTimeout(() => {
          if (!sdkDelivered) void runRestAll();
        }, 3500);
        mutatedHandler = () => {
          void runRestAll();
        };
        window.addEventListener('zeno:tickets-mutated', mutatedHandler);
      }

      const q = query(collection(db, TICKETS_COLLECTION), orderBy('updatedAt', 'desc'), limit(120));
      const unsub = onSnapshot(
        q,
        (snap) => {
          if (disposed) return;
          sdkDelivered = true;
          const list = snap.docs
            .map((d) => mapTicketDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          params.onUpdate(list);
        },
        (err) => {
          if (disposed) return;
          if (params.onError) params.onError(err);
          else handleFirestoreError(err, OperationType.LIST, path);
        }
      );
      activeUnsubs.push(unsub);
      return;
    }

    const uidMap = new Map<string, ZenoTicket>();
    const hashMap = new Map<string, ZenoTicket>();
    let uidLoaded = false;
    let hashLoaded = false;
    let hashReady = false;

    const emitMerged = () => {
      if (disposed) return;
      if (!uidLoaded && !(hashReady && hashLoaded)) return;
      const merged = new Map<string, ZenoTicket>();
      uidMap.forEach((v, k) => merged.set(k, v));
      hashMap.forEach((v, k) => merged.set(k, v));
      const list = Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      params.onUpdate(list);
    };

    const runRestMine = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const myHash = await emailToPresenceId(normalizeEmailKey(user.email || ''));
        const reqs: Promise<void>[] = [
          runQueryRest({
            collectionId: TICKETS_COLLECTION,
            filters: [{ fieldPath: 'requesterUid', op: 'EQUAL', value: user.uid }],
            limit: 80,
          }).then((rows) => {
            if (disposed) return;
            uidMap.clear();
            rows.forEach((r) => uidMap.set(r.id, mapTicketDoc(r.id, r.data)));
            uidLoaded = true;
          }),
        ];
        if (myHash) {
          hashReady = true;
          reqs.push(
            runQueryRest({
              collectionId: TICKETS_COLLECTION,
              filters: [{ fieldPath: 'requesterEmailHash', op: 'EQUAL', value: myHash }],
              limit: 80,
            })
              .then((rows) => {
                if (disposed) return;
                hashMap.clear();
                rows.forEach((r) => hashMap.set(r.id, mapTicketDoc(r.id, r.data)));
                hashLoaded = true;
              })
              .catch(() => {
                hashLoaded = true;
              })
          );
        }
        await Promise.all(reqs);
        emitMerged();
      } catch (err) {
        if (!uidLoaded && params.onError) params.onError(err);
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!uidLoaded && !hashLoaded) void runRestMine();
      }, 3500);
      mutatedHandler = () => {
        void runRestMine();
      };
      window.addEventListener('zeno:tickets-mutated', mutatedHandler);
    }

    const qUid = query(
      collection(db, TICKETS_COLLECTION),
      where('requesterUid', '==', user.uid),
      limit(80)
    );
    const unsubUid = onSnapshot(
      qUid,
      (snap) => {
        if (disposed) return;
        uidMap.clear();
        snap.docs.forEach((d) => {
          uidMap.set(d.id, mapTicketDoc(d.id, d.data() as Record<string, unknown>));
        });
        uidLoaded = true;
        emitMerged();
      },
      (err) => {
        if (disposed) return;
        if (params.onError) params.onError(err);
        else handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    activeUnsubs.push(unsubUid);

    void emailToPresenceId(normalizeEmailKey(user.email)).then((myHash) => {
      if (disposed || !myHash || attachedUid !== user.uid) return;
      hashReady = true;
      const qHash = query(
        collection(db, TICKETS_COLLECTION),
        where('requesterEmailHash', '==', myHash),
        limit(80)
      );
      const unsubHash = onSnapshot(
        qHash,
        (snap) => {
          if (disposed) return;
          hashMap.clear();
          snap.docs.forEach((d) => {
            hashMap.set(d.id, mapTicketDoc(d.id, d.data() as Record<string, unknown>));
          });
          hashLoaded = true;
          emitMerged();
        },
        () => {
          // Keep requesterUid stream active if secondary email-hash query lags or errors
          hashLoaded = true;
          emitMerged();
        }
      );
      activeUnsubs.push(unsubHash);
    });
  };

  if (auth.currentUser?.emailVerified && auth.currentUser.email) {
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

export function subscribeTicketMessages(
  ticketId: string,
  onUpdate: (messages: ZenoTicketMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;
  const safeTicketId = sanitizeDocId(ticketId);
  const path = `${TICKETS_COLLECTION}/${safeTicketId}/messages`;

  const stopActive = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener('zeno:tickets-mutated', mutatedHandler);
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
    const runRestMessages = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          parentPath: `${TICKETS_COLLECTION}/${safeTicketId}`,
          collectionId: 'messages',
          orderBy: { fieldPath: 'createdAt', direction: 'ASCENDING' },
          limit: 200,
        });
        if (!disposed && !sdkDelivered) {
          onUpdate(rows.map((r) => mapTicketMessageDoc(r.id, r.data)));
        }
      } catch {
        // SDK error handler already notifies if needed
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!sdkDelivered) void runRestMessages();
      }, 3000);
      mutatedHandler = () => {
        sdkDelivered = false;
        void runRestMessages();
      };
      window.addEventListener('zeno:tickets-mutated', mutatedHandler);
    }

    const q = query(
      collection(db, TICKETS_COLLECTION, safeTicketId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(200)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        sdkDelivered = true;
        const items = snap.docs.map((d) =>
          mapTicketMessageDoc(d.id, d.data() as Record<string, unknown>)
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

async function ensureSupportDriveFolder(token: string, userEmail: string): Promise<string | undefined> {
  const key = normalizeEmailKey(userEmail);
  const cached = cachedDriveFolderByEmail.get(key);
  if (cached) return cached;

  try {
    const existing = await listDriveFiles(token, DRIVE_TICKETS_FOLDER_NAME, 'folders');
    const folder = existing.files.find(
      (f) =>
        f.mimeType === 'application/vnd.google-apps.folder' &&
        f.name.trim().toLowerCase() === DRIVE_TICKETS_FOLDER_NAME.toLowerCase()
    );
    if (folder?.id) {
      cachedDriveFolderByEmail.set(key, folder.id);
      return folder.id;
    }
    const created = await createDriveFolder(token, DRIVE_TICKETS_FOLDER_NAME);
    if (created?.id) {
      cachedDriveFolderByEmail.set(key, created.id);
      return created.id;
    }
  } catch {
    // Fallback to root Drive upload if folder lookup fails
  }
  return undefined;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Impossibile leggere il file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

async function prepareDriveAndEmailAttachments(
  token: string,
  userEmail: string,
  files: File[],
  extraShareEmails: string[] = []
): Promise<{ driveAttachments: TicketAttachment[]; emailAttachments: OutgoingAttachment[] }> {
  if (files.length === 0) {
    return { driveAttachments: [], emailAttachments: [] };
  }
  const bounded = files.slice(0, MAX_UPLOAD_FILES);
  for (const f of bounded) {
    if (f.size > MAX_FILE_BYTES) {
      throw new Error(`Il file "${f.name}" supera il limite di 20 MB per singolo allegato.`);
    }
  }

  const folderId = await withTimeout(
    ensureSupportDriveFolder(token, userEmail),
    8000,
    'Timeout cartella Drive'
  ).catch(() => undefined);
  const driveAttachments: TicketAttachment[] = [];
  const emailAttachments: OutgoingAttachment[] = [];
  let emailBytesTotal = 0;

  for (const file of bounded) {
    const safeName = clampText(file.name, 255, `allegato-${Date.now()}`);
    const mimeType = clampText(file.type, 128, 'application/octet-stream');
    const isImage = mimeType.startsWith('image/');

    const uploaded = await withTimeout(
      uploadFileToDrive(token, safeName, mimeType, file, folderId),
      20000,
      `Caricamento su Google Drive scaduto per "${safeName}".`
    );
    const webViewLink =
      uploaded.webViewLink && isSafeDriveUrl(uploaded.webViewLink)
        ? uploaded.webViewLink.slice(0, 512)
        : `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`;

    // Share strictly with helpdesk@gruppoks.it (and fallback to default operator emails if group share fails)
    try {
      await withTimeout(
        createDrivePermission(token, uploaded.id, {
          type: 'group',
          role: 'reader',
          emailAddress: HELPDESK_GROUP_EMAIL,
          sendNotificationEmail: false,
        }),
        6000,
        'Timeout condivisione gruppo'
      );
    } catch {
      for (const op of DEFAULT_HELPDESK_OPERATORS) {
        await withTimeout(
          createDrivePermission(token, uploaded.id, {
            type: 'user',
            role: 'reader',
            emailAddress: op.email,
            sendNotificationEmail: false,
          }),
          5000,
          'Timeout condivisione operatore'
        ).catch(() => {});
      }
    }

    for (const target of extraShareEmails) {
      const cleanTarget = normalizeEmailKey(target);
      if (!cleanTarget || cleanTarget === normalizeEmailKey(userEmail)) continue;
      await withTimeout(
        createDrivePermission(token, uploaded.id, {
          type: 'user',
          role: 'reader',
          emailAddress: cleanTarget,
          sendNotificationEmail: false,
        }),
        5000,
        'Timeout condivisione destinatario'
      ).catch(() => {});
    }

    driveAttachments.push({
      name: safeName,
      mimeType,
      size: Math.max(0, Math.round(file.size)),
      driveFileId: uploaded.id.slice(0, 128),
      webViewLink,
      isImage,
    });

    if (emailBytesTotal + file.size <= MAX_EMAIL_INLINE_ATTACHMENTS_BYTES) {
      try {
        const base64 = await withTimeout(
          fileToBase64(file),
          8000,
          `Lettura allegato scaduta per "${safeName}".`
        );
        emailAttachments.push({
          filename: safeName,
          mimeType,
          base64Content: base64,
        });
        emailBytesTotal += file.size;
      } catch {
        // Drive link still attached in email body
      }
    }
  }

  return { driveAttachments, emailAttachments };
}

function buildTicketNotificationHtml(params: {
  ticketNumber: string;
  subject: string;
  statusLabel: string;
  categoryLabel: string;
  priorityLabel: string;
  authorName: string;
  authorEmail: string;
  headline: string;
  bodyText: string;
  attachments: TicketAttachment[];
}): string {
  const safeBody = escapeHtml(params.bodyText).replace(/\n/g, '<br/>');
  const attachmentRows =
    params.attachments.length > 0
      ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0;">
          <p style="margin:0 0 6px;font-size:12px;font-weight:600;color:#475569;">Allegati su Google Drive (${params.attachments.length}):</p>
          <ul style="margin:0;padding-left:18px;font-size:13px;color:#0F6CBD;">
            ${params.attachments
              .map(
                (a) =>
                  `<li><a href="${escapeHtml(a.webViewLink)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.name)}</a></li>`
              )
              .join('')}
          </ul>
        </div>`
      : '';

  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;color:#0f172a;line-height:1.5;">
    <div style="padding:14px 18px;background:#0F6CBD;color:#ffffff;border-radius:10px 10px 0 0;">
      <div style="font-size:11px;opacity:0.85;letter-spacing:0.04em;">ZENO ASSISTENZA · ${escapeHtml(params.ticketNumber)}</div>
      <div style="font-size:16px;font-weight:700;margin-top:2px;">${escapeHtml(params.subject)}</div>
    </div>
    <div style="padding:18px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 10px 10px;background:#ffffff;">
      <p style="margin:0 0 12px;font-size:13px;color:#334155;"><strong>${escapeHtml(params.headline)}</strong></p>
      <div style="font-size:12px;color:#475569;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-bottom:14px;">
        <strong>Stato:</strong> ${escapeHtml(params.statusLabel)} &nbsp;·&nbsp;
        <strong>Categoria:</strong> ${escapeHtml(params.categoryLabel)} &nbsp;·&nbsp;
        <strong>Priorità:</strong> ${escapeHtml(params.priorityLabel)}<br/>
        <strong>Mittente:</strong> ${escapeHtml(params.authorName)} (${escapeHtml(params.authorEmail)})
      </div>
      ${
        safeBody
          ? `<div style="font-size:14px;color:#0f172a;white-space:normal;">${safeBody}</div>`
          : ''
      }
      ${attachmentRows}
      <p style="margin:18px 0 0;font-size:11px;color:#64748b;">
        Gestisci o rispondi al ticket direttamente nella sezione <strong>Assistenza</strong> di Zeno.
      </p>
    </div>
  </div>`;
}

export async function createSupportTicket(params: {
  token: string;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  body: string;
  files: File[];
}): Promise<{ ticketId: string; ticketNumber: string; emailWarning?: string }> {
  const actor = requireVerifiedFirebaseUser();
  const requesterEmailHash = await emailToPresenceId(actor.email);
  if (!requesterEmailHash) {
    throw new Error('Impossibile identificare il mittente del ticket.');
  }

  const subject = clampText(params.subject, 200);
  const body = clampText(params.body, 10000);
  if (!subject) {
    throw new Error('Inserisci un oggetto per il ticket.');
  }
  if (!body && params.files.length === 0) {
    throw new Error('Scrivi una descrizione o allega uno screenshot/file.');
  }

  const { driveAttachments, emailAttachments } = await prepareDriveAndEmailAttachments(
    params.token,
    actor.email,
    params.files
  );

  const ticketId = sanitizeDocId(`tk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const messageId = sanitizeDocId(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const ticketNumber = generateTicketNumber();

  const previewSource =
    body ||
    (driveAttachments.length > 0 ? `[Allegato: ${driveAttachments[0].name}]` : subject);
  const lastMessagePreview = previewSource.replace(/\s+/g, ' ').slice(0, 300);

  const ticketPayload = {
    id: ticketId,
    ticketNumber,
    subject,
    category: params.category,
    priority: params.priority,
    status: 'nuovo',
    requesterUid: actor.uid,
    requesterEmail: actor.email,
    requesterEmailHash,
    requesterName: actor.displayName,
    assignedToEmail: '',
    assignedToName: '',
    lastMessagePreview,
    messageCount: 1,
    closedAtMs: 0,
  };
  const messagePayload = {
    id: messageId,
    ticketId,
    senderUid: actor.uid,
    senderEmail: actor.email,
    senderName: actor.displayName,
    senderRole: 'requester',
    kind: 'message',
    body,
    attachments: driveAttachments,
  };

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const ticketRef = doc(db, TICKETS_COLLECTION, ticketId);
      const msgRef = doc(db, TICKETS_COLLECTION, ticketId, 'messages', messageId);

      batch.set(ticketRef, {
        ...ticketPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(msgRef, {
        ...messagePayload,
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'set',
        path: `${TICKETS_COLLECTION}/${ticketId}`,
        exists: false,
        data: {
          ...ticketPayload,
          createdAt: REST_SERVER_TIMESTAMP,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${TICKETS_COLLECTION}/${ticketId}/messages/${messageId}`,
        exists: false,
        data: {
          ...messagePayload,
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${TICKETS_COLLECTION}/${ticketId}`
  );

  // Send ticket notification exclusively to helpdesk@gruppoks.it
  const categoryLabel =
    TICKET_CATEGORIES.find((c) => c.id === params.category)?.label || params.category;
  const priorityLabel =
    TICKET_PRIORITIES.find((p) => p.id === params.priority)?.label || params.priority;

  let emailWarning: string | undefined;
  try {
    await withTimeout(
      sendEmail(params.token, {
        to: HELPDESK_GROUP_EMAIL,
        subject: `[${ticketNumber}] Nuovo ticket: ${subject}`,
        htmlBody: buildTicketNotificationHtml({
          ticketNumber,
          subject,
          statusLabel: 'Nuovo',
          categoryLabel,
          priorityLabel,
          authorName: actor.displayName,
          authorEmail: actor.email,
          headline: 'Nuova richiesta di assistenza ricevuta in Zeno',
          bodyText: body,
          attachments: driveAttachments,
        }),
        attachments: emailAttachments,
      }),
      15000,
      'Invio email di notifica scaduto.'
    );
  } catch (err) {
    emailWarning =
      err instanceof Error
        ? `Ticket salvato in Assistenza, ma notifica email a ${HELPDESK_GROUP_EMAIL} non inviata: ${err.message}`
        : `Ticket salvato in Assistenza, ma notifica email a ${HELPDESK_GROUP_EMAIL} non riuscita.`;
  }

  return { ticketId, ticketNumber, emailWarning };
}

export async function replyToSupportTicket(params: {
  token: string;
  ticket: ZenoTicket;
  senderRole: 'requester' | 'helpdesk';
  body: string;
  files: File[];
}): Promise<{ emailWarning?: string }> {
  if (params.senderRole !== 'helpdesk') {
    throw new Error('Solo i membri di helpdesk@gruppoks.it possono rispondere ai ticket.');
  }
  const actor = requireVerifiedFirebaseUser();
  const body = clampText(params.body, 10000);
  if (!body && params.files.length === 0) {
    throw new Error('Scrivi un messaggio o allega uno screenshot/file.');
  }

  const shareExtra = [params.ticket.requesterEmail];
  const { driveAttachments, emailAttachments } = await prepareDriveAndEmailAttachments(
    params.token,
    actor.email,
    params.files,
    shareExtra
  );

  const safeTicketId = sanitizeDocId(params.ticket.id);
  const messageId = sanitizeDocId(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const previewSource =
    body ||
    (driveAttachments.length > 0 ? `[Allegato: ${driveAttachments[0].name}]` : 'Risposta allegata');
  const lastMessagePreview = previewSource.replace(/\s+/g, ' ').slice(0, 300);

  let nextStatus: TicketStatus = params.ticket.status;
  if (params.ticket.status === 'nuovo' || params.ticket.status === 'chiuso') {
    nextStatus = 'in_lavorazione';
  }

  const assignedToEmail = params.ticket.assignedToEmail || actor.email;
  const assignedToName = params.ticket.assignedToName || actor.displayName;
  const replyMessagePayload = {
    id: messageId,
    ticketId: safeTicketId,
    senderUid: actor.uid,
    senderEmail: actor.email,
    senderName: actor.displayName,
    senderRole: 'helpdesk',
    kind: 'message',
    body,
    attachments: driveAttachments,
  };

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const ticketRef = doc(db, TICKETS_COLLECTION, safeTicketId);
      const msgRef = doc(db, TICKETS_COLLECTION, safeTicketId, 'messages', messageId);

      batch.update(ticketRef, {
        status: nextStatus,
        assignedToEmail,
        assignedToName,
        lastMessagePreview,
        messageCount: increment(1),
        closedAtMs: 0,
        updatedAt: serverTimestamp(),
      });

      batch.set(msgRef, {
        ...replyMessagePayload,
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'update',
        path: `${TICKETS_COLLECTION}/${safeTicketId}`,
        data: {
          status: nextStatus,
          assignedToEmail,
          assignedToName,
          lastMessagePreview,
          messageCount: restIncrement(1),
          closedAtMs: 0,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${TICKETS_COLLECTION}/${safeTicketId}/messages/${messageId}`,
        exists: false,
        data: {
          ...replyMessagePayload,
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${TICKETS_COLLECTION}/${safeTicketId}/messages/${messageId}`
  );

  const categoryLabel =
    TICKET_CATEGORIES.find((c) => c.id === params.ticket.category)?.label || params.ticket.category;
  const priorityLabel =
    TICKET_PRIORITIES.find((p) => p.id === params.ticket.priority)?.label || params.ticket.priority;
  const statusLabel = TICKET_STATUS_META[nextStatus].label;

  let emailWarning: string | undefined;
  try {
    if (params.ticket.requesterEmail) {
      const requesterIsGroupOnly =
        normalizeEmailKey(params.ticket.requesterEmail) === HELPDESK_GROUP_EMAIL;
      await withTimeout(
        sendEmail(params.token, {
          to: params.ticket.requesterEmail,
          cc: requesterIsGroupOnly ? undefined : HELPDESK_GROUP_EMAIL,
          subject: `Re: [${params.ticket.ticketNumber}] ${params.ticket.subject}`,
          htmlBody: buildTicketNotificationHtml({
            ticketNumber: params.ticket.ticketNumber,
            subject: params.ticket.subject,
            statusLabel,
            categoryLabel,
            priorityLabel,
            authorName: actor.displayName,
            authorEmail: actor.email,
            headline: `Risposta Helpdesk (${actor.displayName})`,
            bodyText: body,
            attachments: driveAttachments,
          }),
          attachments: emailAttachments,
        }),
        15000,
        'Invio email di notifica scaduto.'
      );
    }
  } catch (err) {
    emailWarning =
      err instanceof Error
        ? `Risposta salvata sul ticket, ma invio email non riuscito: ${err.message}`
        : 'Risposta salvata sul ticket, ma notifica email non riuscita.';
  }

  return { emailWarning };
}

export async function updateTicketWorkflowStatus(params: {
  token: string;
  ticket: ZenoTicket;
  action: 'take_over' | 'close' | 'reopen';
  note?: string;
}): Promise<{ emailWarning?: string }> {
  const actor = requireVerifiedFirebaseUser();
  const safeTicketId = sanitizeDocId(params.ticket.id);
  const messageId = sanitizeDocId(`st_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  let nextStatus: TicketStatus = params.ticket.status;
  let assignedToEmail = params.ticket.assignedToEmail;
  let assignedToName = params.ticket.assignedToName;
  let closedAtMs = 0;
  let statusText = '';

  if (params.action === 'take_over') {
    nextStatus = 'in_lavorazione';
    assignedToEmail = actor.email;
    assignedToName = actor.displayName;
    closedAtMs = 0;
    statusText = `Preso in carico da ${actor.displayName} (${actor.email})`;
  } else if (params.action === 'close') {
    nextStatus = 'chiuso';
    assignedToEmail = params.ticket.assignedToEmail || actor.email;
    assignedToName = params.ticket.assignedToName || actor.displayName;
    closedAtMs = Date.now();
    statusText = `Ticket chiuso da ${actor.displayName}`;
  } else {
    nextStatus = 'in_lavorazione';
    assignedToEmail = actor.email;
    assignedToName = actor.displayName;
    closedAtMs = 0;
    statusText = `Ticket riaperto da ${actor.displayName}`;
  }

  const cleanNote = clampText(params.note || '', 1500);
  const messageBody = cleanNote ? `${statusText}\n${cleanNote}` : statusText;
  const lastMessagePreview = messageBody.replace(/\s+/g, ' ').slice(0, 300);

  const statusMessagePayload = {
    id: messageId,
    ticketId: safeTicketId,
    senderUid: actor.uid,
    senderEmail: actor.email,
    senderName: actor.displayName,
    senderRole: 'helpdesk',
    kind: 'status_change',
    body: messageBody,
    attachments: [],
  };

  await commitBatch(
    () => {
      const batch = writeBatch(db);
      const ticketRef = doc(db, TICKETS_COLLECTION, safeTicketId);
      const msgRef = doc(db, TICKETS_COLLECTION, safeTicketId, 'messages', messageId);

      batch.update(ticketRef, {
        status: nextStatus,
        assignedToEmail,
        assignedToName,
        lastMessagePreview,
        messageCount: increment(1),
        closedAtMs,
        updatedAt: serverTimestamp(),
      });

      batch.set(msgRef, {
        ...statusMessagePayload,
        createdAt: serverTimestamp(),
      });

      return batch;
    },
    [
      {
        type: 'update',
        path: `${TICKETS_COLLECTION}/${safeTicketId}`,
        data: {
          status: nextStatus,
          assignedToEmail,
          assignedToName,
          lastMessagePreview,
          messageCount: restIncrement(1),
          closedAtMs,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${TICKETS_COLLECTION}/${safeTicketId}/messages/${messageId}`,
        exists: false,
        data: {
          ...statusMessagePayload,
          createdAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    `${TICKETS_COLLECTION}/${safeTicketId}`
  );

  const categoryLabel =
    TICKET_CATEGORIES.find((c) => c.id === params.ticket.category)?.label || params.ticket.category;
  const priorityLabel =
    TICKET_PRIORITIES.find((p) => p.id === params.ticket.priority)?.label || params.ticket.priority;
  const statusLabel = TICKET_STATUS_META[nextStatus].label;

  let emailWarning: string | undefined;
  if (params.ticket.requesterEmail) {
    try {
      const requesterIsGroupOnly =
        normalizeEmailKey(params.ticket.requesterEmail) === HELPDESK_GROUP_EMAIL;
      await withTimeout(
        sendEmail(params.token, {
          to: params.ticket.requesterEmail,
          cc: requesterIsGroupOnly ? undefined : HELPDESK_GROUP_EMAIL,
          subject: `[${params.ticket.ticketNumber}] Stato aggiornato: ${statusLabel} — ${params.ticket.subject}`,
          htmlBody: buildTicketNotificationHtml({
            ticketNumber: params.ticket.ticketNumber,
            subject: params.ticket.subject,
            statusLabel,
            categoryLabel,
            priorityLabel,
            authorName: actor.displayName,
            authorEmail: actor.email,
            headline: statusText,
            bodyText: cleanNote || `Lo stato della tua richiesta è ora: ${statusLabel}.`,
            attachments: [],
          }),
        }),
        15000,
        'Invio email di notifica scaduto.'
      );
    } catch (err) {
      emailWarning =
        err instanceof Error
          ? `Stato aggiornato, ma notifica email non inviata: ${err.message}`
          : 'Stato aggiornato, ma notifica email non riuscita.';
    }
  }

  return { emailWarning };
}

const ticketImageBlobUrlCache = new Map<string, string>();

export async function loadTicketDrivePreviewUrl(
  token: string,
  driveFileId: string
): Promise<string | null> {
  if (!token || !driveFileId) return null;
  const cached = ticketImageBlobUrlCache.get(driveFileId);
  if (cached) return cached;

  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    ticketImageBlobUrlCache.set(driveFileId, url);
    return url;
  } catch {
    return null;
  }
}
