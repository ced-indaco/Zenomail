import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from './workspaceAuth';
import {
  commitRestWrites,
  getDocumentRest,
  REST_SERVER_TIMESTAMP,
  runQueryRest,
} from './firestoreRest';

export type ZenoPresenceStatus = 'online' | 'busy' | 'vacation' | 'sick' | 'offline';
export type AutoAbsenceType = 'none' | 'ferie' | 'malattia';

export interface ZenoPresenceRecord {
  ownerUid: string;
  emailHash: string;
  domain: string;
  status: ZenoPresenceStatus;
  manualBusy: boolean;
  autoAbsenceType: AutoAbsenceType;
  autoAbsenceUntil: number;
  inMeeting: boolean;
  lastSeenMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const raw =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'object' && error !== null && 'code' in error
      ? `${String((error as { code?: unknown }).code)} ${String((error as { message?: unknown }).message || '')}`
      : String(error || '');
  const lower = raw.toLowerCase();
  return (
    lower.includes('resource-exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('free daily')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const PRESENCE_META: Record<
  ZenoPresenceStatus,
  {
    label: string;
    shortLabel: string;
    dotColor: string;
    bgColor: string;
    textColor: string;
    borderColor: string;
  }
> = {
  online: {
    label: 'Online',
    shortLabel: 'Online',
    dotColor: '#16a34a',
    bgColor: '#ecfdf5',
    textColor: '#166534',
    borderColor: '#bbf7d0',
  },
  busy: {
    label: 'Occupato',
    shortLabel: 'Occupato',
    dotColor: '#dc2626',
    bgColor: '#fef2f2',
    textColor: '#991b1b',
    borderColor: '#fecaca',
  },
  vacation: {
    label: 'Ferie',
    shortLabel: 'Ferie',
    dotColor: '#7c3aed',
    bgColor: '#f5f3ff',
    textColor: '#5b21b6',
    borderColor: '#ddd6fe',
  },
  sick: {
    label: 'Malattia',
    shortLabel: 'Malattia',
    dotColor: '#ea580c',
    bgColor: '#fff7ed',
    textColor: '#9a3412',
    borderColor: '#fed7aa',
  },
  offline: {
    label: 'Non collegato',
    shortLabel: 'Non collegato',
    dotColor: '#94a3b8',
    bgColor: '#f8fafc',
    textColor: '#475569',
    borderColor: '#e2e8f0',
  },
};

const COLLECTION_NAME = 'zeno_presence';
const STALE_HEARTBEAT_MS = 480_000; // 8 minutes without heartbeat => offline (tolerates background tab throttling)
const HEARTBEAT_MIN_WRITE_MS = 105_000; // safely below 150s heartbeat timer to avoid jitter skips
const PRESENCE_FETCH_CACHE_TTL_MS = 120_000; // cache individual presence lookups for 2 minutes
const REST_FALLBACK_POLL_MS = 90_000; // refresh REST fallback only while SDK onSnapshot has not delivered

const PUBLIC_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
]);

let firestoreQuotaCooldownUntil = 0;

interface CachedPresenceSync {
  exists: boolean;
  status: ZenoPresenceStatus;
  manualBusy: boolean;
  inMeeting: boolean;
  autoAbsenceType: AutoAbsenceType;
  autoAbsenceUntil: number;
  lastWriteMs: number;
  record: ZenoPresenceRecord;
}

const ownSyncCache = new Map<string, CachedPresenceSync>();
const presenceLookupCache = new Map<string, { record: ZenoPresenceRecord | null; fetchedAt: number }>();

export function normalizeEmailKey(email: string): string {
  const clean = email.trim().toLowerCase();
  const match = clean.match(/<([^>]+)>/);
  return (match ? match[1] : clean).trim().toLowerCase();
}

export function extractEmailDomain(email: string): string {
  const clean = normalizeEmailKey(email);
  const parts = clean.split('@');
  return parts.length === 2 ? parts[1].trim().toLowerCase() : '';
}

export function isPublicMailDomain(domain: string): boolean {
  return !domain || PUBLIC_MAIL_DOMAINS.has(domain.trim().toLowerCase());
}

export const INTERNAL_WORKSPACE_DOMAINS = new Set<string>([
  'indaco-servizi.eu',
  'ks-servizi.eu',
  'spmitalia.it',
  'mcpitalia.it',
  'itco-italia.it',
  'whybrid.it',
  'am-italia.it',
  'am-italia.eu',
  'esa-italia.it',
  'esa-italia.eu',
  'giorgi-italia.it',
  'gf-italia.it',
  'cams.srl',
  'ergata.it',
  'gruppoks.it',
  'klimec.it',
  'masrl.it',
  'mcautomationsrl.it',
]);

export const INTERNAL_WORKSPACE_DOMAINS_LIST = Array.from(INTERNAL_WORKSPACE_DOMAINS);

export function isInternalWorkspaceDomain(domain: string): boolean {
  if (!domain) return false;
  return INTERNAL_WORKSPACE_DOMAINS.has(domain.trim().toLowerCase());
}

const TAB_REGISTRY_TTL_MS = 10 * 60_000;
const CURRENT_TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

function getTabRegistryKey(email: string): string {
  return `zeno_presence_tabs_v1_${normalizeEmailKey(email)}`;
}

function readActiveTabs(email: string, nowMs = Date.now()): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getTabRegistryKey(email));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [id, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts < TAB_REGISTRY_TTL_MS) {
        clean[id] = ts;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function touchActivePresenceTab(email: string): void {
  if (typeof window === 'undefined' || !email) return;
  const nowMs = Date.now();
  const tabs = readActiveTabs(email, nowMs);
  tabs[CURRENT_TAB_ID] = nowMs;
  try {
    window.localStorage.setItem(getTabRegistryKey(email), JSON.stringify(tabs));
  } catch {
    // ignore storage errors
  }
}

/** Removes the current tab from the registry and returns the number of other still-active tabs. */
export function releaseActivePresenceTab(email: string): number {
  if (typeof window === 'undefined' || !email) return 0;
  const nowMs = Date.now();
  const tabs = readActiveTabs(email, nowMs);
  delete tabs[CURRENT_TAB_ID];
  const remaining = Object.keys(tabs).length;
  try {
    if (remaining === 0) {
      window.localStorage.removeItem(getTabRegistryKey(email));
    } else {
      window.localStorage.setItem(getTabRegistryKey(email), JSON.stringify(tabs));
    }
  } catch {
    // ignore storage errors
  }
  return remaining;
}

const hashCache = new Map<string, string>();

export async function emailToPresenceId(email: string): Promise<string> {
  const clean = normalizeEmailKey(email);
  if (!clean || !clean.includes('@')) return '';
  const cached = hashCache.get(clean);
  if (cached) return cached;
  const bytes = new TextEncoder().encode(clean);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  hashCache.set(clean, hex);
  return hex;
}

export function computeOwnEffectiveStatus(params: {
  isLoggedIn: boolean;
  manualBusy: boolean;
  inMeeting: boolean;
  autoAbsenceType: AutoAbsenceType;
  autoAbsenceUntil?: number;
  nowMs?: number;
}): ZenoPresenceStatus {
  const nowMs = params.nowMs ?? Date.now();
  const absenceValid =
    params.autoAbsenceType !== 'none' &&
    (!params.autoAbsenceUntil || params.autoAbsenceUntil === 0 || nowMs <= params.autoAbsenceUntil);

  if (absenceValid) {
    return params.autoAbsenceType === 'malattia' ? 'sick' : 'vacation';
  }
  if (!params.isLoggedIn) {
    return 'offline';
  }
  if (params.inMeeting || params.manualBusy) {
    return 'busy';
  }
  return 'online';
}

export function resolveEffectivePresence(
  record: Partial<ZenoPresenceRecord> | null | undefined,
  nowMs = Date.now()
): ZenoPresenceStatus {
  if (!record) return 'offline';
  const until = typeof record.autoAbsenceUntil === 'number' ? record.autoAbsenceUntil : 0;
  const absenceActive =
    (record.autoAbsenceType === 'ferie' || record.autoAbsenceType === 'malattia') &&
    (until === 0 || nowMs <= until);

  if (absenceActive) {
    return record.autoAbsenceType === 'malattia' ? 'sick' : 'vacation';
  }

  if (record.status === 'offline') {
    return 'offline';
  }

  const lastSeen = typeof record.lastSeenMs === 'number' ? record.lastSeenMs : 0;
  if (!lastSeen || nowMs - lastSeen > STALE_HEARTBEAT_MS) {
    return 'offline';
  }

  if (record.inMeeting || record.manualBusy || record.status === 'busy') {
    return 'busy';
  }
  if (record.status === 'vacation') return 'vacation';
  if (record.status === 'sick') return 'sick';
  return 'online';
}

export async function upsertOwnPresence(params: {
  email: string;
  isLoggedIn: boolean;
  manualBusy: boolean;
  inMeeting: boolean;
  autoAbsenceType: AutoAbsenceType;
  autoAbsenceUntil?: number;
}): Promise<ZenoPresenceRecord | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) return null;

  const cleanEmail = normalizeEmailKey(params.email || user.email);
  const authEmail = normalizeEmailKey(user.email);
  if (cleanEmail !== authEmail) return null;

  const domain = extractEmailDomain(cleanEmail);
  if (!domain || domain.length < 3 || domain.length > 120) return null;

  const emailHash = await emailToPresenceId(cleanEmail);
  if (!emailHash) return null;

  const nowMs = Math.floor(Date.now());
  const autoAbsenceUntil = Math.max(0, Math.floor(params.autoAbsenceUntil || 0));
  const manualBusy = params.isLoggedIn ? Boolean(params.manualBusy) : false;
  const inMeeting = params.isLoggedIn ? Boolean(params.inMeeting) : false;
  const status = computeOwnEffectiveStatus({
    isLoggedIn: params.isLoggedIn,
    manualBusy,
    inMeeting,
    autoAbsenceType: params.autoAbsenceType,
    autoAbsenceUntil,
    nowMs,
  });

  const cached = ownSyncCache.get(emailHash);
  const stateUnchanged =
    cached &&
    cached.status === status &&
    cached.manualBusy === manualBusy &&
    cached.inMeeting === inMeeting &&
    cached.autoAbsenceType === params.autoAbsenceType &&
    cached.autoAbsenceUntil === autoAbsenceUntil;

  if (
    stateUnchanged &&
    params.isLoggedIn &&
    nowMs - cached.lastWriteMs < HEARTBEAT_MIN_WRITE_MS
  ) {
    return cached.record;
  }

  if (nowMs < firestoreQuotaCooldownUntil) {
    return cached?.record || null;
  }

  const path = `${COLLECTION_NAME}/${emailHash}`;
  const docRef = doc(db, COLLECTION_NAME, emailHash);

  const mutablePayload = {
    status,
    manualBusy,
    autoAbsenceType: params.autoAbsenceType,
    autoAbsenceUntil,
    inMeeting,
    lastSeenMs: params.isLoggedIn ? nowMs : 0,
    updatedAt: serverTimestamp(),
  };

  const runWithTimeout = async <T>(p: Promise<T>, ms: number, tag: string): Promise<T> => {
    let timer = 0;
    try {
      return await Promise.race([
        p,
        new Promise<T>((_res, rej) => {
          timer = window.setTimeout(() => rej(new Error(tag)), ms);
        }),
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  };

  let docExists = cached?.exists ?? false;
  try {
    if (!cached) {
      try {
        const existingSnap = await runWithTimeout(getDoc(docRef), 3500, 'SDK_GET_TIMEOUT');
        docExists = existingSnap.exists();
      } catch (getErr) {
        if (getErr instanceof Error && getErr.message === 'SDK_GET_TIMEOUT') {
          const restDoc = await getDocumentRest(path, 5000).catch(() => null);
          docExists = Boolean(restDoc);
        } else {
          throw getErr;
        }
      }
    }
    try {
      if (docExists) {
        await runWithTimeout(updateDoc(docRef, mutablePayload), 5000, 'SDK_WRITE_TIMEOUT');
      } else {
        await runWithTimeout(
          setDoc(docRef, {
            ownerUid: user.uid.slice(0, 128),
            emailHash,
            domain,
            ...mutablePayload,
            createdAt: serverTimestamp(),
          }),
          5000,
          'SDK_WRITE_TIMEOUT'
        );
        docExists = true;
      }
    } catch (writeErr) {
      if (writeErr instanceof Error && writeErr.message === 'SDK_WRITE_TIMEOUT') {
        const restMutable = {
          status,
          manualBusy,
          autoAbsenceType: params.autoAbsenceType,
          autoAbsenceUntil,
          inMeeting,
          lastSeenMs: params.isLoggedIn ? nowMs : 0,
          updatedAt: REST_SERVER_TIMESTAMP,
        };
        if (docExists) {
          await commitRestWrites([{ type: 'update', path, data: restMutable }], 8000);
        } else {
          await commitRestWrites(
            [
              {
                type: 'set',
                path,
                exists: false,
                data: {
                  ownerUid: user.uid.slice(0, 128),
                  emailHash,
                  domain,
                  ...restMutable,
                  createdAt: REST_SERVER_TIMESTAMP,
                },
              },
            ],
            8000
          );
          docExists = true;
        }
      } else {
        throw writeErr;
      }
    }
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      firestoreQuotaCooldownUntil = Date.now() + 10 * 60_000;
      return cached?.record || null;
    }
    // If cached exists check was stale (doc removed externally), fallback to setDoc once
    if (docExists) {
      ownSyncCache.delete(emailHash);
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  const record: ZenoPresenceRecord = {
    ownerUid: user.uid,
    emailHash,
    domain,
    status,
    manualBusy,
    autoAbsenceType: params.autoAbsenceType,
    autoAbsenceUntil,
    inMeeting,
    lastSeenMs: mutablePayload.lastSeenMs,
  };

  ownSyncCache.set(emailHash, {
    exists: docExists,
    status,
    manualBusy,
    inMeeting,
    autoAbsenceType: params.autoAbsenceType,
    autoAbsenceUntil,
    lastWriteMs: nowMs,
    record,
  });

  return record;
}

export async function setOwnOfflineOnLogout(params: {
  email: string;
  autoAbsenceType: AutoAbsenceType;
  autoAbsenceUntil?: number;
}): Promise<void> {
  // Always resets manualBusy to false on logout as required.
  await upsertOwnPresence({
    email: params.email,
    isLoggedIn: false,
    manualBusy: false,
    inMeeting: false,
    autoAbsenceType: params.autoAbsenceType,
    autoAbsenceUntil: params.autoAbsenceUntil,
  });
}

async function queryDomainPresenceRest(domain: string): Promise<Record<string, ZenoPresenceRecord>> {
  const isGroup = isInternalWorkspaceDomain(domain);
  const runSingle = async () =>
    runQueryRest({
      collectionId: COLLECTION_NAME,
      filters: [{ fieldPath: 'domain', op: 'EQUAL', value: domain }],
      limit: 150,
    });

  let rows: { id: string; data: Record<string, unknown> }[];
  if (isGroup) {
    try {
      rows = await runQueryRest({
        collectionId: COLLECTION_NAME,
        filters: [{ fieldPath: 'domain', op: 'IN', value: INTERNAL_WORKSPACE_DOMAINS_LIST }],
        limit: 150,
      });
    } catch {
      rows = await runSingle();
    }
  } else {
    rows = await runSingle();
  }

  const next: Record<string, ZenoPresenceRecord> = {};
  rows.forEach((r) => {
    const data = r.data as unknown as ZenoPresenceRecord;
    if (data?.emailHash) next[data.emailHash] = data;
  });
  return next;
}

export async function refreshDomainPresenceOnce(
  userEmail: string
): Promise<Record<string, ZenoPresenceRecord>> {
  const domain = extractEmailDomain(userEmail);
  if (
    !auth.currentUser ||
    !auth.currentUser.emailVerified ||
    isPublicMailDomain(domain) ||
    Date.now() < firestoreQuotaCooldownUntil
  ) {
    return {};
  }
  try {
    return await queryDomainPresenceRest(domain);
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      firestoreQuotaCooldownUntil = Date.now() + 10 * 60_000;
    }
    return {};
  }
}

export function subscribeDomainPresence(
  userEmail: string,
  onRecords: (recordsByHash: Record<string, ZenoPresenceRecord>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const domain = extractEmailDomain(userEmail);
  if (isPublicMailDomain(domain)) {
    return () => {};
  }

  let disposed = false;
  let sdkDelivered = false;
  let activeSnapshotUnsub: Unsubscribe | null = null;
  let initialFallbackTimer = 0;
  let pollFallbackTimer = 0;
  let triedSingleDomainFallback = false;

  const stopFallbackTimers = () => {
    if (initialFallbackTimer) {
      window.clearTimeout(initialFallbackTimer);
      initialFallbackTimer = 0;
    }
    if (pollFallbackTimer) {
      window.clearInterval(pollFallbackTimer);
      pollFallbackTimer = 0;
    }
  };

  const runRestRefresh = () => {
    if (disposed || sdkDelivered || Date.now() < firestoreQuotaCooldownUntil) return;
    if (!auth.currentUser || !auth.currentUser.emailVerified) return;
    void queryDomainPresenceRest(domain)
      .then((next) => {
        if (!disposed && !sdkDelivered) {
          onRecords(next);
        }
      })
      .catch((error) => {
        if (isFirestoreQuotaError(error)) {
          firestoreQuotaCooldownUntil = Date.now() + 10 * 60_000;
        }
      });
  };

  const ensureFallbackPolling = () => {
    if (typeof window === 'undefined' || disposed || sdkDelivered) return;
    if (!initialFallbackTimer) {
      initialFallbackTimer = window.setTimeout(() => {
        initialFallbackTimer = 0;
        runRestRefresh();
      }, 2500);
    }
    if (!pollFallbackTimer) {
      pollFallbackTimer = window.setInterval(() => {
        runRestRefresh();
      }, REST_FALLBACK_POLL_MS);
    }
  };

  const attachSnapshot = (useGroupQuery: boolean) => {
    if (disposed) return;
    if (activeSnapshotUnsub) {
      activeSnapshotUnsub();
      activeSnapshotUnsub = null;
    }
    const q = useGroupQuery
      ? query(
          collection(db, COLLECTION_NAME),
          where('domain', 'in', INTERNAL_WORKSPACE_DOMAINS_LIST),
          limit(150)
        )
      : query(
          collection(db, COLLECTION_NAME),
          where('domain', '==', domain),
          limit(150)
        );

    activeSnapshotUnsub = onSnapshot(
      q,
      (snapshot) => {
        sdkDelivered = true;
        stopFallbackTimers();
        const next: Record<string, ZenoPresenceRecord> = {};
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as ZenoPresenceRecord;
          if (data?.emailHash) {
            next[data.emailHash] = data;
          }
        });
        onRecords(next);
      },
      (error) => {
        if (isFirestoreQuotaError(error)) {
          firestoreQuotaCooldownUntil = Date.now() + 10 * 60_000;
          stopFallbackTimers();
          return;
        }
        // If multi-domain `in` query fails (e.g., cached older rules), immediately fall back to own domain + REST.
        if (useGroupQuery && !triedSingleDomainFallback) {
          triedSingleDomainFallback = true;
          runRestRefresh();
          ensureFallbackPolling();
          attachSnapshot(false);
          return;
        }
        runRestRefresh();
        ensureFallbackPolling();
        try {
          handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME);
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) {
            onError(wrapped);
          }
        }
      }
    );
  };

  const startForUser = () => {
    if (disposed || activeSnapshotUnsub) return;
    if (!auth.currentUser || !auth.currentUser.emailVerified) return;
    ensureFallbackPolling();
    attachSnapshot(isInternalWorkspaceDomain(domain));
  };

  startForUser();
  const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
    if (fbUser && fbUser.emailVerified) {
      startForUser();
    } else {
      sdkDelivered = false;
      stopFallbackTimers();
      if (activeSnapshotUnsub) {
        activeSnapshotUnsub();
        activeSnapshotUnsub = null;
      }
    }
  });

  return () => {
    disposed = true;
    stopFallbackTimers();
    unsubAuth();
    if (activeSnapshotUnsub) {
      activeSnapshotUnsub();
      activeSnapshotUnsub = null;
    }
  };
}

export async function fetchPresenceForEmails(
  emails: string[],
  options?: { force?: boolean }
): Promise<Record<string, ZenoPresenceRecord>> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return {};

  const now = Date.now();
  const deduped = Array.from(
    new Set(
      emails
        .map((e) => normalizeEmailKey(e))
        .filter((e) => e.includes('@') && !e.includes('noreply') && !e.includes('no-reply'))
    )
  );
  // Prioritize internal workspace colleagues so external inbox senders never crowd them out.
  deduped.sort((a, b) => {
    const ia = isInternalWorkspaceDomain(extractEmailDomain(a)) ? 0 : 1;
    const ib = isInternalWorkspaceDomain(extractEmailDomain(b)) ? 0 : 1;
    return ia - ib;
  });
  const uniqueClean = deduped.slice(0, 40);

  const results: Record<string, ZenoPresenceRecord> = {};
  const toFetch: { hash: string }[] = [];

  for (const email of uniqueClean) {
    const hash = await emailToPresenceId(email);
    if (!hash) continue;
    const cached = presenceLookupCache.get(hash);
    if (!options?.force && cached && now - cached.fetchedAt < PRESENCE_FETCH_CACHE_TTL_MS) {
      if (cached.record) {
        results[hash] = cached.record;
      }
      continue;
    }
    toFetch.push({ hash });
  }

  if (toFetch.length === 0 || now < firestoreQuotaCooldownUntil) {
    return results;
  }

  const readDocWithRestFallback = async (hash: string): Promise<ZenoPresenceRecord | null> => {
    const docPath = `${COLLECTION_NAME}/${hash}`;
    let timer = 0;
    try {
      const snap = await Promise.race([
        getDoc(doc(db, COLLECTION_NAME, hash)),
        new Promise<never>((_res, rej) => {
          timer = window.setTimeout(() => rej(new Error('SDK_GET_TIMEOUT')), 3500);
        }),
      ]);
      return snap.exists() ? (snap.data() as ZenoPresenceRecord) : null;
    } catch (err) {
      if (err instanceof Error && err.message === 'SDK_GET_TIMEOUT') {
        const restDoc = await getDocumentRest(docPath, 5000).catch(() => null);
        return restDoc ? (restDoc.data as unknown as ZenoPresenceRecord) : null;
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  };

  await Promise.all(
    toFetch.map(async ({ hash }) => {
      const docPath = `${COLLECTION_NAME}/${hash}`;
      try {
        const record = await readDocWithRestFallback(hash);
        presenceLookupCache.set(hash, { record, fetchedAt: Date.now() });
        if (record) {
          results[hash] = record;
        }
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          firestoreQuotaCooldownUntil = Date.now() + 10 * 60_000;
          return;
        }
        try {
          handleFirestoreError(error, OperationType.GET, docPath);
        } catch {
          // ignore after structured log
        }
      }
    })
  );
  return results;
}
