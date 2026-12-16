export interface LocalLaunchFileRequest {
  file: File;
  nonce: number;
  forwardedFromSecondaryWindow?: boolean;
}

interface StoredPendingLaunch {
  id: 'latest';
  nonce: number;
  name: string;
  type: string;
  lastModified: number;
  buffer: ArrayBuffer;
  createdAt: number;
}

type LaunchSubscriber = (req: LocalLaunchFileRequest) => void;

const DB_NAME = 'zeno_local_launch_db_v1';
const STORE_NAME = 'pending_files';
const PENDING_KEY = 'latest';
const PENDING_TTL_MS = 5 * 60 * 1000;
const CHANNEL_NAME = 'zeno_file_launch_v1';

let initialized = false;
let isWindowAuthenticated = false;
let latestMemoryRequest: LocalLaunchFileRequest | null = null;
const subscribers = new Set<LaunchSubscriber>();
let broadcastChannel: BroadcastChannel | null = null;
const windowInstanceId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function isSupportedEmailFile(file: File): boolean {
  if (/\.(eml|msg)$/i.test(file.name)) return true;
  const mime = (file.type || '').toLowerCase();
  return mime === 'message/rfc822' || mime === 'application/vnd.ms-outlook';
}

function openLaunchDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistPendingLaunch(record: StoredPendingLaunch): Promise<void> {
  const db = await openLaunchDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

async function readPendingLaunch(): Promise<StoredPendingLaunch | null> {
  const db = await openLaunchDb();
  if (!db) return null;
  try {
    return await new Promise<StoredPendingLaunch | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const getReq = tx.objectStore(STORE_NAME).get(PENDING_KEY);
      getReq.onsuccess = () => {
        const val = getReq.result as StoredPendingLaunch | undefined;
        resolve(val || null);
      };
      getReq.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

async function deletePendingLaunch(): Promise<void> {
  const db = await openLaunchDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(PENDING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

function emitRequest(req: LocalLaunchFileRequest): void {
  latestMemoryRequest = req;
  for (const cb of Array.from(subscribers)) {
    try {
      cb(req);
    } catch {
      // ignore subscriber errors
    }
  }
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (broadcastChannel) return broadcastChannel;
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (ev: MessageEvent) => {
      const data = ev.data as
        | {
            kind?: string;
            senderId?: string;
            targetId?: string;
            nonce?: number;
            name?: string;
            type?: string;
            lastModified?: number;
            buffer?: ArrayBuffer;
          }
        | undefined;
      if (!data || data.senderId === windowInstanceId) return;

      if (data.kind === 'PING_AUTH_WINDOW' && isWindowAuthenticated) {
        ch.postMessage({
          kind: 'PONG_AUTH_WINDOW',
          senderId: windowInstanceId,
          targetId: data.senderId,
        });
        return;
      }

      if (
        data.kind === 'FORWARD_EMAIL_FILE' &&
        isWindowAuthenticated &&
        data.name &&
        data.buffer instanceof ArrayBuffer
      ) {
        const file = new File([data.buffer], data.name, {
          type: data.type || '',
          lastModified: data.lastModified || Date.now(),
        });
        const nonce = typeof data.nonce === 'number' ? data.nonce : Date.now();
        emitRequest({ file, nonce, forwardedFromSecondaryWindow: true });
      }
    };
    broadcastChannel = ch;
    return ch;
  } catch {
    return null;
  }
}

async function forwardFileToExistingAuthWindowIfPresent(
  file: File,
  buffer: ArrayBuffer,
  nonce: number
): Promise<boolean> {
  if (isWindowAuthenticated) return false;
  const ch = ensureBroadcastChannel();
  if (!ch) return false;

  const hasAuthPeer = await new Promise<boolean>((resolve) => {
    let settled = false;
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data as { kind?: string; targetId?: string } | undefined;
      if (d?.kind === 'PONG_AUTH_WINDOW' && d.targetId === windowInstanceId) {
        settled = true;
        ch.removeEventListener('message', onMsg);
        resolve(true);
      }
    };
    ch.addEventListener('message', onMsg);
    ch.postMessage({ kind: 'PING_AUTH_WINDOW', senderId: windowInstanceId });
    window.setTimeout(() => {
      if (!settled) {
        ch.removeEventListener('message', onMsg);
        resolve(false);
      }
    }, 180);
  });

  if (!hasAuthPeer) return false;

  try {
    ch.postMessage({
      kind: 'FORWARD_EMAIL_FILE',
      senderId: windowInstanceId,
      nonce,
      name: file.name,
      type: file.type,
      lastModified: file.lastModified,
      buffer: buffer.slice(0),
    });
    return true;
  } catch {
    return false;
  }
}

export function initLocalLaunchCapture(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;
  ensureBroadcastChannel();

  const w = window as unknown as {
    launchQueue?: {
      setConsumer: (
        cb: (params: { files?: Array<{ getFile: () => Promise<File> }> }) => void
      ) => void;
    };
  };

  if (w.launchQueue && typeof w.launchQueue.setConsumer === 'function') {
    w.launchQueue.setConsumer(async (launchParams) => {
      const files = launchParams?.files;
      if (!files || files.length === 0) return;

      for (const handle of files) {
        try {
          const rawFile = await handle.getFile();
          if (!isSupportedEmailFile(rawFile)) continue;

          const buffer = await rawFile.arrayBuffer();
          const stableFile = new File([buffer], rawFile.name, {
            type: rawFile.type,
            lastModified: rawFile.lastModified || Date.now(),
          });
          const nonce = Date.now();

          await persistPendingLaunch({
            id: PENDING_KEY,
            nonce,
            name: stableFile.name,
            type: stableFile.type,
            lastModified: stableFile.lastModified,
            buffer,
            createdAt: Date.now(),
          });

          emitRequest({ file: stableFile, nonce });
          void forwardFileToExistingAuthWindowIfPresent(stableFile, buffer, nonce);
          break;
        } catch {
          // ignore unreadable OS file handle and try next file
        }
      }
    });
  }
}

export function setAuthenticatedLaunchWindow(authenticated: boolean): void {
  isWindowAuthenticated = authenticated;
  if (typeof window !== 'undefined') {
    ensureBroadcastChannel();
  }
}

export function subscribeLocalLaunchFile(cb: LaunchSubscriber): () => void {
  initLocalLaunchCapture();
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

export async function getPendingLocalLaunchFile(): Promise<LocalLaunchFileRequest | null> {
  if (latestMemoryRequest) {
    return latestMemoryRequest;
  }
  const stored = await readPendingLaunch();
  if (!stored) return null;
  if (Date.now() - stored.createdAt > PENDING_TTL_MS) {
    await deletePendingLaunch();
    return null;
  }
  const file = new File([stored.buffer], stored.name, {
    type: stored.type,
    lastModified: stored.lastModified,
  });
  const req: LocalLaunchFileRequest = { file, nonce: stored.nonce };
  latestMemoryRequest = req;
  return req;
}

export async function clearPendingLocalLaunchFile(nonce?: number): Promise<void> {
  if (nonce !== undefined && latestMemoryRequest && latestMemoryRequest.nonce !== nonce) {
    return;
  }
  latestMemoryRequest = null;
  await deletePendingLaunch();
}
