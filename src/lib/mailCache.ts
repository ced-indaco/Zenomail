import { ThreadSummary } from './gmailApi';

export interface CachedFolderEntry {
  cacheKey: string;
  userEmail: string;
  threads: ThreadSummary[];
  nextPageToken?: string;
  historyId?: string;
  ts: number;
}

interface CachedThreadEntry {
  threadCacheKey: string;
  userEmail: string;
  thread: ThreadSummary;
  ts: number;
}

const DB_NAME = 'zeno_mail_cache_v2';
const DB_VERSION = 1;
const STORE_FOLDERS = 'folders';
const STORE_THREADS = 'threads';
const MAX_CACHED_THREADS = 250;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
          db.createObjectStore(STORE_FOLDERS, { keyPath: 'cacheKey' });
        }
        if (!db.objectStoreNames.contains(STORE_THREADS)) {
          const store = db.createObjectStore(STORE_THREADS, { keyPath: 'threadCacheKey' });
          store.createIndex('ts', 'ts', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function makeFolderKey(userEmail: string, folderKey: string): string {
  return `${(userEmail || 'default').trim().toLowerCase()}::${folderKey}`;
}

function makeThreadKey(userEmail: string, threadId: string): string {
  return `${(userEmail || 'default').trim().toLowerCase()}::${threadId}`;
}

export async function getCachedFolder(
  userEmail: string,
  folderKey: string
): Promise<CachedFolderEntry | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = makeFolderKey(userEmail, folderKey);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readonly');
      const req = tx.objectStore(STORE_FOLDERS).get(key);
      req.onsuccess = () => resolve((req.result as CachedFolderEntry) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedFolder(
  userEmail: string,
  folderKey: string,
  data: {
    threads: ThreadSummary[];
    nextPageToken?: string;
    historyId?: string;
    ts: number;
  }
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();
  const entry: CachedFolderEntry = {
    cacheKey: makeFolderKey(normalizedEmail, folderKey),
    userEmail: normalizedEmail,
    threads: data.threads.slice(0, 60),
    nextPageToken: data.nextPageToken,
    historyId: data.historyId,
    ts: data.ts,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      tx.objectStore(STORE_FOLDERS).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedThread(
  userEmail: string,
  threadId: string
): Promise<ThreadSummary | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = makeThreadKey(userEmail, threadId);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_THREADS, 'readonly');
      const req = tx.objectStore(STORE_THREADS).get(key);
      req.onsuccess = () => {
        const res = req.result as CachedThreadEntry | undefined;
        resolve(res?.thread || null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedThread(
  userEmail: string,
  thread: ThreadSummary
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();
  const entry: CachedThreadEntry = {
    threadCacheKey: makeThreadKey(normalizedEmail, thread.id),
    userEmail: normalizedEmail,
    thread,
    ts: Date.now(),
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_THREADS, 'readwrite');
      const store = tx.objectStore(STORE_THREADS);
      store.put(entry);

      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - MAX_CACHED_THREADS;
        if (excess > 0) {
          let removed = 0;
          const idx = store.index('ts');
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor && removed < excess) {
              cursor.delete();
              removed++;
              cursor.continue();
            }
          };
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function updateCachedThreadFlags(
  userEmail: string,
  threadId: string,
  patch: { isUnread?: boolean; isStarred?: boolean }
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_THREADS, STORE_FOLDERS], 'readwrite');
      const threadStore = tx.objectStore(STORE_THREADS);
      const tKey = makeThreadKey(normalizedEmail, threadId);
      const tReq = threadStore.get(tKey);
      tReq.onsuccess = () => {
        const existing = tReq.result as CachedThreadEntry | undefined;
        if (existing?.thread) {
          const t = existing.thread;
          existing.thread = {
            ...t,
            isUnread: patch.isUnread ?? t.isUnread,
            isStarred: patch.isStarred ?? t.isStarred,
            messages: t.messages.map((m) => ({
              ...m,
              isUnread: patch.isUnread ?? m.isUnread,
              isStarred: patch.isStarred ?? m.isStarred,
            })),
            lastMessage: {
              ...t.lastMessage,
              isUnread: patch.isUnread ?? t.lastMessage.isUnread,
              isStarred: patch.isStarred ?? t.lastMessage.isStarred,
            },
          };
          threadStore.put(existing);
        }
      };

      const folderStore = tx.objectStore(STORE_FOLDERS);
      const cursorReq = folderStore.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const entry = cursor.value as CachedFolderEntry;
        if (entry.userEmail === normalizedEmail) {
          let changed = false;
          const nextThreads = entry.threads.map((t) => {
            if (t.id !== threadId) return t;
            changed = true;
            return {
              ...t,
              isUnread: patch.isUnread ?? t.isUnread,
              isStarred: patch.isStarred ?? t.isStarred,
              messages: t.messages.map((m) => ({
                ...m,
                isUnread: patch.isUnread ?? m.isUnread,
                isStarred: patch.isStarred ?? m.isStarred,
              })),
              lastMessage: {
                ...t.lastMessage,
                isUnread: patch.isUnread ?? t.lastMessage.isUnread,
                isStarred: patch.isStarred ?? t.lastMessage.isStarred,
              },
            };
          });
          if (changed) {
            cursor.update({ ...entry, threads: nextThreads });
          }
        }
        cursor.continue();
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function removeThreadFromCachedFolders(
  userEmail: string,
  threadIds: string[],
  folderKeyFilter?: string
): Promise<void> {
  const db = await openCacheDb();
  if (!db || threadIds.length === 0) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();
  const idSet = new Set(threadIds);
  const exactKey = folderKeyFilter ? makeFolderKey(normalizedEmail, folderKeyFilter) : null;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      const store = tx.objectStore(STORE_FOLDERS);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const entry = cursor.value as CachedFolderEntry;
        if (entry.userEmail === normalizedEmail && (!exactKey || entry.cacheKey === exactKey)) {
          const filtered = entry.threads.filter((t) => !idSet.has(t.id));
          if (filtered.length !== entry.threads.length) {
            cursor.update({ ...entry, threads: filtered });
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedFolderPrefix(
  userEmail: string,
  folderPrefix: string
): Promise<void> {
  const db = await openCacheDb();
  if (!db || !folderPrefix) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();
  const fullPrefix = makeFolderKey(normalizedEmail, folderPrefix);

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      const store = tx.objectStore(STORE_FOLDERS);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const entry = cursor.value as CachedFolderEntry;
        if (entry.userEmail === normalizedEmail && entry.cacheKey.startsWith(fullPrefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearMailCacheForUser(userEmail: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const normalizedEmail = (userEmail || 'default').trim().toLowerCase();

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_FOLDERS, STORE_THREADS], 'readwrite');
      for (const storeName of [STORE_FOLDERS, STORE_THREADS]) {
        const store = tx.objectStore(storeName);
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          if ((cursor.value as { userEmail?: string })?.userEmail === normalizedEmail) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
