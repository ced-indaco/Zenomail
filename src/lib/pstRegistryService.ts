import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './workspaceAuth';
import {
  emailToPresenceId,
  handleFirestoreError,
  isFirestoreQuotaError,
  OperationType,
} from './presenceService';
import type { PstArchiveKind } from './pstStorage';

const COLLECTION_NAME = 'zeno_pst_registry';
const DEVICE_ID_STORAGE_KEY = 'zeno_pst_device_id_v1';

export interface ZenoPstRegistryEntry {
  id: string;
  ownerUid: string;
  ownerEmailHash: string;
  filename: string;
  kind: PstArchiveKind;
  sizeBytes: number;
  totalMessages: number;
  deviceId: string;
  deviceLabel: string;
  savedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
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

function safeIdHash(raw: string): string {
  // Deterministic FNV-1a 64-bit hex encoded safely for Firestore doc IDs
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function getOrCreatePstDeviceId(): string {
  if (typeof window === 'undefined') return 'dev_server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,80}$/.test(existing)) {
      return existing;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    const created = `dev_${Date.now().toString(36)}_${rand}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev_session_${safeIdHash(typeof navigator !== 'undefined' ? navigator.userAgent : 'web')}`;
  }
}

export function isRunningAsStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mqStandalone = window.matchMedia?.('(display-mode: standalone)').matches;
    const mqMinimal = window.matchMedia?.('(display-mode: minimal-ui)').matches;
    const mqWco = window.matchMedia?.('(display-mode: window-controls-overlay)').matches;
    const iosStandalone = Boolean(
      (window.navigator as unknown as { standalone?: boolean })?.standalone
    );
    return Boolean(mqStandalone || mqMinimal || mqWco || iosStandalone);
  } catch {
    return false;
  }
}

export function getCurrentZenoInterfaceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser Web';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const pwa = isRunningAsStandalonePwa();

  let osLabel = 'Computer';
  if (/iPhone/i.test(ua)) osLabel = 'iPhone';
  else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1)) {
    osLabel = 'iPad';
  } else if (/Android/i.test(ua)) {
    osLabel = /Mobile/i.test(ua) ? 'Android' : 'Tablet Android';
  } else if (/Win/i.test(platform) || /Windows/i.test(ua)) {
    osLabel = 'PC Windows';
  } else if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
    osLabel = 'Mac';
  } else if (/CrOS/i.test(ua)) {
    osLabel = 'Chromebook';
  } else if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
    osLabel = 'PC Linux';
  }

  let browserLabel = 'Browser';
  if (/Edg\//i.test(ua)) browserLabel = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browserLabel = 'Opera';
  else if (/Firefox\//i.test(ua)) browserLabel = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browserLabel = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserLabel = 'Safari';

  if (pwa) {
    return `PWA su ${osLabel}`.slice(0, 120);
  }
  return `Browser ${browserLabel} su ${osLabel}`.slice(0, 120);
}

export function buildPstRegistryEntryId(
  ownerEmailHash: string,
  deviceId: string,
  filename: string
): string {
  const normName = filename.trim().toLowerCase();
  const keyHash = safeIdHash(`${ownerEmailHash}:${deviceId}:${normName}`);
  const shortDev = deviceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 20);
  return `pstreg_${shortDev}_${keyHash}`.slice(0, 128);
}

export async function upsertPstRegistryEntry(params: {
  filename: string;
  kind: PstArchiveKind;
  sizeBytes: number;
  totalMessages?: number;
  savedAtMs?: number;
}): Promise<ZenoPstRegistryEntry | null> {
  const user = auth.currentUser;
  const email = user?.email?.trim().toLowerCase() || '';
  if (!user || !email) return null;

  const ownerEmailHash = await emailToPresenceId(email);
  const deviceId = getOrCreatePstDeviceId();
  const deviceLabel = getCurrentZenoInterfaceLabel();
  const cleanFilename = params.filename.trim().slice(0, 200) || 'archivio.pst';
  const entryId = buildPstRegistryEntryId(ownerEmailHash, deviceId, cleanFilename);
  const safeSize = Math.max(0, Math.min(53687091200, Math.round(params.sizeBytes || 0)));
  const safeMsgs = Math.max(0, Math.min(5000000, Math.round(params.totalMessages || 0)));
  const safeSavedAt = Math.max(
    0,
    Math.min(9999999999999, Math.round(params.savedAtMs || Date.now()))
  );

  const ref = doc(db, COLLECTION_NAME, entryId);
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        filename: cleanFilename,
        kind: params.kind === 'zeno' ? 'zeno' : 'imported',
        sizeBytes: safeSize,
        totalMessages: safeMsgs,
        deviceLabel,
        savedAtMs: safeSavedAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: entryId,
        ownerUid: user.uid,
        ownerEmailHash,
        filename: cleanFilename,
        kind: params.kind === 'zeno' ? 'zeno' : 'imported',
        sizeBytes: safeSize,
        totalMessages: safeMsgs,
        deviceId,
        deviceLabel,
        savedAtMs: safeSavedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id: entryId,
      ownerUid: user.uid,
      ownerEmailHash,
      filename: cleanFilename,
      kind: params.kind === 'zeno' ? 'zeno' : 'imported',
      sizeBytes: safeSize,
      totalMessages: safeMsgs,
      deviceId,
      deviceLabel,
      savedAtMs: safeSavedAt,
      createdAtMs: safeSavedAt,
      updatedAtMs: Date.now(),
    };
  } catch (err) {
    if (isFirestoreQuotaError(err)) return null;
    handleFirestoreError(err, OperationType.WRITE, `${COLLECTION_NAME}/${entryId}`);
  }
}

export async function deletePstRegistryEntryByFilename(filename: string): Promise<void> {
  const user = auth.currentUser;
  const email = user?.email?.trim().toLowerCase() || '';
  if (!user || !email || !filename.trim()) return;

  const ownerEmailHash = await emailToPresenceId(email);
  const deviceId = getOrCreatePstDeviceId();
  const entryId = buildPstRegistryEntryId(ownerEmailHash, deviceId, filename);
  await deletePstRegistryEntryById(entryId);
}

export async function deletePstRegistryEntryById(entryId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !entryId) return;
  try {
    await deleteDoc(doc(db, COLLECTION_NAME, entryId));
  } catch (err) {
    if (isFirestoreQuotaError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, `${COLLECTION_NAME}/${entryId}`);
  }
}

export function subscribePstRegistry(params: {
  userUid: string;
  onUpdate: (entries: ZenoPstRegistryEntry[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('ownerUid', '==', params.userUid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ZenoPstRegistryEntry[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: String(data.id || d.id),
            ownerUid: String(data.ownerUid || ''),
            ownerEmailHash: String(data.ownerEmailHash || ''),
            filename: String(data.filename || ''),
            kind: (data.kind === 'zeno' ? 'zeno' : 'imported') as PstArchiveKind,
            sizeBytes: Number(data.sizeBytes || 0),
            totalMessages: Number(data.totalMessages || 0),
            deviceId: String(data.deviceId || ''),
            deviceLabel: String(data.deviceLabel || 'Altra interfaccia'),
            savedAtMs: Number(data.savedAtMs || 0),
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt),
          };
        })
        .sort((a, b) => (b.savedAtMs || b.updatedAtMs) - (a.savedAtMs || a.updatedAtMs));
      params.onUpdate(list);
    },
    (err) => {
      if (params.onError) {
        params.onError(err);
      } else if (!isFirestoreQuotaError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_NAME);
        } catch {
          // avoid uncaught snapshot throw
        }
      }
    }
  );
}
