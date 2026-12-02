const DB_NAME = 'zeno_pst_storage';
const DB_VERSION = 1;
const STORE_NAME = 'archives';

export interface SavedPstMeta {
  id: string;
  filename: string;
  sizeBytes: number;
  savedAt: number;
}

export interface SavedPstRecord extends SavedPstMeta {
  buffer: ArrayBuffer;
}

function openPstDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile in questo browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura IndexedDB.'));
  });
}

export async function savePstArchive(
  filename: string,
  sizeBytes: number,
  buffer: ArrayBuffer
): Promise<SavedPstMeta> {
  const db = await openPstDb();
  const id = `pst_${Date.now()}_${filename}`;
  const record: SavedPstRecord = {
    id,
    filename,
    sizeBytes,
    savedAt: Date.now(),
    buffer,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      // Replace any earlier copy with the same filename so we don't accumulate duplicates
      const existing = (getAllReq.result as SavedPstRecord[]) || [];
      for (const item of existing) {
        if (item.filename.toLowerCase() === filename.toLowerCase()) {
          store.delete(item.id);
        }
      }
      store.put(record);
    };
    tx.oncomplete = () => {
      db.close();
      resolve({
        id: record.id,
        filename: record.filename,
        sizeBytes: record.sizeBytes,
        savedAt: record.savedAt,
      });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Impossibile salvare archivio PST in locale.'));
    };
  });
}

export async function listSavedPstArchives(): Promise<SavedPstMeta[]> {
  try {
    const db = await openPstDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as SavedPstRecord[]) || [];
        const metas: SavedPstMeta[] = rows
          .map(({ id, filename, sizeBytes, savedAt }) => ({
            id,
            filename,
            sizeBytes,
            savedAt,
          }))
          .sort((a, b) => b.savedAt - a.savedAt);
        db.close();
        resolve(metas);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return [];
  }
}

export async function loadSavedPstArchive(id: string): Promise<SavedPstRecord | null> {
  const db = await openPstDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as SavedPstRecord) || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function deleteSavedPstArchive(id: string): Promise<void> {
  const db = await openPstDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
