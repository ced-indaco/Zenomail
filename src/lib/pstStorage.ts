import {
  countFolderMessages,
  parsePstBuffer,
  PstEmailItem,
  PstFolderNode,
} from './pstReader';

const DB_NAME = 'zeno_pst_storage';
const DB_VERSION = 2;
const STORE_ARCHIVES = 'archives';
const STORE_MUTATIONS = 'archive_mutations';

export const PST_ARCHIVES_CHANGED_EVENT = 'zeno-pst-archives-changed';

export type PstArchiveKind = 'imported' | 'zeno';

export interface SavedPstMeta {
  id: string;
  filename: string;
  sizeBytes: number;
  savedAt: number;
  kind: PstArchiveKind;
}

export interface SavedPstRecord extends SavedPstMeta {
  buffer: ArrayBuffer;
}

export interface StoredPstAttachment {
  filename: string;
  mimeType: string;
  data: ArrayBuffer;
}

export interface StoredPstEmail {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  displayTo: string;
  displayCc: string;
  deliveryTime: number;
  bodyText: string;
  bodyHtml: string;
  hasAttachments: boolean;
  isRead: boolean;
  attachments: StoredPstAttachment[];
  sourceThreadId?: string;
  sourceMessageId?: string;
}

export interface StoredPstFolderSpec {
  id: string;
  parentId: string;
  name: string;
  createdAt: number;
}

export interface PstArchiveMutationState {
  archiveId: string;
  deletedEmailIds: string[];
  addedFolders: StoredPstFolderSpec[];
  addedEmailsByFolder: Record<string, StoredPstEmail[]>;
  updatedAt: number;
}

export interface HydratedPstArchive {
  id: string;
  filename: string;
  sizeBytes: number;
  savedAt: number;
  kind: PstArchiveKind;
  rootFolder: PstFolderNode;
  totalMessages: number;
}

function requestPersistentOriginStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore in restricted environments
  }
}

export function notifyPstArchivesChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PST_ARCHIVES_CHANGED_EVENT));
  }
}

export function subscribePstArchivesChanged(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener(PST_ARCHIVES_CHANGED_EVENT, handler);
  return () => window.removeEventListener(PST_ARCHIVES_CHANGED_EVENT, handler);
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
      if (!db.objectStoreNames.contains(STORE_ARCHIVES)) {
        db.createObjectStore(STORE_ARCHIVES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MUTATIONS)) {
        db.createObjectStore(STORE_MUTATIONS, { keyPath: 'archiveId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura IndexedDB.'));
  });
}

function normalizePstFilename(rawName: string): string {
  const clean = rawName.trim().replace(/[\\/:*?"<>|]/g, '-');
  if (!clean) return 'Archivio Zeno.pst';
  return clean.toLowerCase().endsWith('.pst') ? clean : `${clean}.pst`;
}

function emptyMutationState(archiveId: string): PstArchiveMutationState {
  return {
    archiveId,
    deletedEmailIds: [],
    addedFolders: [],
    addedEmailsByFolder: {},
    updatedAt: Date.now(),
  };
}

function estimateStoredEmailsBytes(addedEmailsByFolder: Record<string, StoredPstEmail[]>): number {
  let total = 0;
  for (const list of Object.values(addedEmailsByFolder)) {
    for (const email of list) {
      total +=
        (email.subject?.length || 0) * 2 +
        (email.bodyHtml?.length || 0) * 2 +
        (email.bodyText?.length || 0) * 2 +
        256;
      for (const att of email.attachments || []) {
        total += att.data?.byteLength || 0;
      }
    }
  }
  return total;
}

function toMeta(record: Partial<SavedPstRecord> & { id: string; filename: string }): SavedPstMeta {
  return {
    id: record.id,
    filename: record.filename,
    sizeBytes: record.sizeBytes || 0,
    savedAt: record.savedAt || Date.now(),
    kind: record.kind === 'zeno' ? 'zeno' : 'imported',
  };
}

async function getMutationState(db: IDBDatabase, archiveId: string): Promise<PstArchiveMutationState> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MUTATIONS, 'readonly');
    const store = tx.objectStore(STORE_MUTATIONS);
    const req = store.get(archiveId);
    req.onsuccess = () => {
      const existing = req.result as PstArchiveMutationState | undefined;
      resolve(
        existing
          ? {
              archiveId,
              deletedEmailIds: existing.deletedEmailIds || [],
              addedFolders: existing.addedFolders || [],
              addedEmailsByFolder: existing.addedEmailsByFolder || {},
              updatedAt: existing.updatedAt || Date.now(),
            }
          : emptyMutationState(archiveId)
      );
    };
    req.onerror = () => reject(req.error || new Error('Errore lettura dati archivio PST.'));
  });
}

async function putMutationState(
  db: IDBDatabase,
  state: PstArchiveMutationState,
  updatedSizeBytes?: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_MUTATIONS, STORE_ARCHIVES], 'readwrite');
    tx.objectStore(STORE_MUTATIONS).put({
      ...state,
      updatedAt: Date.now(),
    });
    if (updatedSizeBytes !== undefined) {
      const archStore = tx.objectStore(STORE_ARCHIVES);
      const getReq = archStore.get(state.archiveId);
      getReq.onsuccess = () => {
        const rec = getReq.result as SavedPstRecord | undefined;
        if (rec) {
          archStore.put({
            ...rec,
            sizeBytes: updatedSizeBytes,
          });
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Errore salvataggio archivio PST.'));
  });
}

export async function savePstArchive(
  filename: string,
  sizeBytes: number,
  buffer: ArrayBuffer
): Promise<SavedPstMeta> {
  requestPersistentOriginStorage();
  const db = await openPstDb();
  const id = `pst_${Date.now()}_${filename}`;
  const record: SavedPstRecord = {
    id,
    filename,
    sizeBytes,
    savedAt: Date.now(),
    kind: 'imported',
    buffer,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_ARCHIVES, STORE_MUTATIONS], 'readwrite');
    const store = tx.objectStore(STORE_ARCHIVES);
    const mutStore = tx.objectStore(STORE_MUTATIONS);
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      // Replace any earlier imported copy with the same filename so we don't accumulate duplicates
      const existing = (getAllReq.result as SavedPstRecord[]) || [];
      for (const item of existing) {
        if (
          item.filename.toLowerCase() === filename.toLowerCase() &&
          (item.kind || 'imported') === 'imported'
        ) {
          store.delete(item.id);
          mutStore.delete(item.id);
        }
      }
      store.put(record);
    };
    tx.oncomplete = () => {
      db.close();
      notifyPstArchivesChanged();
      resolve(toMeta(record));
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Impossibile salvare archivio PST in locale.'));
    };
  });
}

export async function createZenoPstArchive(
  rawName: string,
  starterFolderNames: string[] = ['Posta in arrivo', 'Posta inviata', 'Archivio']
): Promise<SavedPstMeta> {
  requestPersistentOriginStorage();
  const filename = normalizePstFilename(rawName);
  const db = await openPstDb();

  try {
    const existingList = await new Promise<SavedPstRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ARCHIVES, 'readonly');
      const req = tx.objectStore(STORE_ARCHIVES).getAll();
      req.onsuccess = () => resolve((req.result as SavedPstRecord[]) || []);
      req.onerror = () => reject(req.error);
    });

    if (existingList.some((a) => a.filename.toLowerCase() === filename.toLowerCase())) {
      throw new Error(`Esiste già un archivio chiamato "${filename}".`);
    }

    const now = Date.now();
    const id = `zenopst_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const record: SavedPstRecord = {
      id,
      filename,
      sizeBytes: 0,
      savedAt: now,
      kind: 'zeno',
      buffer: new ArrayBuffer(0),
    };

    const cleanFolders = Array.from(
      new Set(starterFolderNames.map((n) => n.trim()).filter(Boolean))
    );
    const addedFolders: StoredPstFolderSpec[] = (
      cleanFolders.length > 0 ? cleanFolders : ['Posta in arrivo', 'Archivio']
    ).map((name, idx) => ({
      id: `${id}/folder_${now}_${idx}`,
      parentId: `${id}/root`,
      name,
      createdAt: now + idx,
    }));

    const mutation: PstArchiveMutationState = {
      archiveId: id,
      deletedEmailIds: [],
      addedFolders,
      addedEmailsByFolder: {},
      updatedAt: now,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_ARCHIVES, STORE_MUTATIONS], 'readwrite');
      tx.objectStore(STORE_ARCHIVES).put(record);
      tx.objectStore(STORE_MUTATIONS).put(mutation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Impossibile creare archivio PST.'));
    });

    notifyPstArchivesChanged();
    return toMeta(record);
  } finally {
    db.close();
  }
}

export async function listSavedPstArchives(): Promise<SavedPstMeta[]> {
  try {
    const db = await openPstDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ARCHIVES, 'readonly');
      const store = tx.objectStore(STORE_ARCHIVES);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as SavedPstRecord[]) || [];
        const metas: SavedPstMeta[] = rows
          .map((row) => toMeta(row))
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
    const tx = db.transaction(STORE_ARCHIVES, 'readonly');
    const store = tx.objectStore(STORE_ARCHIVES);
    const req = store.get(id);
    req.onsuccess = () => {
      db.close();
      const rec = req.result as SavedPstRecord | undefined;
      resolve(rec ? { ...rec, kind: rec.kind === 'zeno' ? 'zeno' : 'imported' } : null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

function storedEmailToPstItem(email: StoredPstEmail): PstEmailItem {
  return {
    id: email.id,
    subject: email.subject || '(Nessun oggetto)',
    senderName: email.senderName || 'Mittente sconosciuto',
    senderEmail: email.senderEmail || '',
    displayTo: email.displayTo || '',
    displayCc: email.displayCc || '',
    deliveryTime: email.deliveryTime || Date.now(),
    bodyText: email.bodyText || '',
    bodyHtml: email.bodyHtml || '',
    hasAttachments: Boolean(email.hasAttachments || (email.attachments && email.attachments.length > 0)),
    isRead: email.isRead ?? true,
    attachments: (email.attachments || []).map((att, idx) => ({
      index: idx,
      filename: att.filename || `allegato-${idx + 1}`,
      size: att.data?.byteLength || 0,
      readBlob: () =>
        new Blob([att.data], { type: att.mimeType || 'application/octet-stream' }),
    })),
  };
}

function mergeMutationsIntoRoot(
  root: PstFolderNode,
  mutation: PstArchiveMutationState
): PstFolderNode {
  const deletedSet = new Set(mutation.deletedEmailIds || []);
  const foldersById = new Map<string, PstFolderNode>();

  const cloneAndFilter = (node: PstFolderNode): PstFolderNode => {
    const cloned: PstFolderNode = {
      id: node.id,
      name: node.name,
      emails: node.emails.filter((e) => !deletedSet.has(e.id)),
      subfolders: node.subfolders.map(cloneAndFilter),
      emailCount: 0,
      unreadCount: node.unreadCount,
    };
    foldersById.set(cloned.id, cloned);
    return cloned;
  };

  const hydratedRoot = cloneAndFilter(root);

  // Attach user-created folders in creation order
  const sortedAddedFolders = [...(mutation.addedFolders || [])].sort(
    (a, b) => a.createdAt - b.createdAt
  );
  for (const spec of sortedAddedFolders) {
    if (foldersById.has(spec.id)) continue;
    const node: PstFolderNode = {
      id: spec.id,
      name: spec.name,
      emailCount: 0,
      unreadCount: 0,
      emails: [],
      subfolders: [],
    };
    const parent = foldersById.get(spec.parentId) || hydratedRoot;
    parent.subfolders.push(node);
    foldersById.set(node.id, node);
  }

  // Merge user-moved / copied emails into target folders
  for (const [folderId, addedList] of Object.entries(mutation.addedEmailsByFolder || {})) {
    const targetFolder = foldersById.get(folderId) || hydratedRoot;
    const existingIds = new Set(targetFolder.emails.map((e) => e.id));
    for (const stored of addedList) {
      if (deletedSet.has(stored.id) || existingIds.has(stored.id)) continue;
      targetFolder.emails.push(storedEmailToPstItem(stored));
    }
    targetFolder.emails.sort((a, b) => b.deliveryTime - a.deliveryTime);
  }

  const finalizeCounts = (node: PstFolderNode) => {
    node.emails.sort((a, b) => b.deliveryTime - a.deliveryTime);
    node.emailCount = node.emails.length;
    node.unreadCount = node.emails.filter((e) => !e.isRead).length;
    for (const sub of node.subfolders) {
      finalizeCounts(sub);
    }
  };
  finalizeCounts(hydratedRoot);

  return hydratedRoot;
}

export async function loadHydratedPstArchive(id: string): Promise<HydratedPstArchive | null> {
  const db = await openPstDb();
  let record: SavedPstRecord | undefined;
  let mutation: PstArchiveMutationState;

  try {
    record = await new Promise<SavedPstRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_ARCHIVES, 'readonly');
      const req = tx.objectStore(STORE_ARCHIVES).get(id);
      req.onsuccess = () => resolve(req.result as SavedPstRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;
    mutation = await getMutationState(db, id);
  } finally {
    db.close();
  }

  const kind: PstArchiveKind = record.kind === 'zeno' ? 'zeno' : 'imported';
  let baseRoot: PstFolderNode;
  if (kind === 'zeno') {
    baseRoot = {
      id: `${id}/root`,
      name: record.filename.replace(/\.pst$/i, ''),
      emailCount: 0,
      unreadCount: 0,
      emails: [],
      subfolders: [],
    };
  } else {
    const parsed = await parsePstBuffer(record.buffer, record.filename, record.sizeBytes);
    baseRoot = parsed.rootFolder;
  }

  const hydratedRoot = mergeMutationsIntoRoot(baseRoot, mutation);
  const totalMessages = countFolderMessages(hydratedRoot);
  const effectiveSizeBytes =
    kind === 'zeno'
      ? Math.max(record.sizeBytes || 0, estimateStoredEmailsBytes(mutation.addedEmailsByFolder))
      : record.sizeBytes;

  return {
    id: record.id,
    filename: record.filename,
    sizeBytes: effectiveSizeBytes,
    savedAt: record.savedAt,
    kind,
    rootFolder: hydratedRoot,
    totalMessages,
  };
}

export async function createFolderInPstArchive(
  archiveId: string,
  parentFolderId: string,
  rawFolderName: string
): Promise<StoredPstFolderSpec> {
  const cleanName = rawFolderName.trim();
  if (!cleanName) throw new Error('Inserisci il nome della cartella.');

  requestPersistentOriginStorage();
  const db = await openPstDb();
  try {
    const state = await getMutationState(db, archiveId);
    const parentId = parentFolderId || `${archiveId}/root`;
    const duplicate = state.addedFolders.some(
      (f) => f.parentId === parentId && f.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`La cartella "${cleanName}" esiste già.`);
    }
    const spec: StoredPstFolderSpec = {
      id: `${archiveId}/folder_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      parentId,
      name: cleanName,
      createdAt: Date.now(),
    };
    state.addedFolders.push(spec);
    await putMutationState(db, state);
    notifyPstArchivesChanged();
    return spec;
  } finally {
    db.close();
  }
}

export async function addEmailsToPstFolder(
  archiveId: string,
  folderId: string,
  emails: StoredPstEmail[]
): Promise<number> {
  if (emails.length === 0) return 0;
  requestPersistentOriginStorage();
  const db = await openPstDb();
  try {
    const archive = await new Promise<SavedPstRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_ARCHIVES, 'readonly');
      const req = tx.objectStore(STORE_ARCHIVES).get(archiveId);
      req.onsuccess = () => resolve(req.result as SavedPstRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!archive) throw new Error('Archivio PST non trovato.');

    const state = await getMutationState(db, archiveId);
    const currentList = state.addedEmailsByFolder[folderId] || [];
    const existingIds = new Set(currentList.map((e) => e.id));
    const existingMsgIds = new Set(
      currentList.map((e) => e.sourceMessageId).filter((v): v is string => Boolean(v))
    );

    let addedCount = 0;
    const nextList = [...currentList];
    for (const email of emails) {
      if (email.sourceMessageId && existingMsgIds.has(email.sourceMessageId)) continue;
      if (existingIds.has(email.id)) continue;
      nextList.push(email);
      existingIds.add(email.id);
      if (email.sourceMessageId) existingMsgIds.add(email.sourceMessageId);
      addedCount++;
    }

    state.addedEmailsByFolder[folderId] = nextList;
    const nextSize =
      archive.kind === 'zeno' ? estimateStoredEmailsBytes(state.addedEmailsByFolder) : undefined;
    await putMutationState(db, state, nextSize);
    notifyPstArchivesChanged();
    return addedCount;
  } finally {
    db.close();
  }
}

export async function removeEmailsFromPstArchive(
  archiveId: string,
  emailIds: string[]
): Promise<void> {
  if (emailIds.length === 0) return;
  const targetSet = new Set(emailIds);
  requestPersistentOriginStorage();
  const db = await openPstDb();

  try {
    const archive = await new Promise<SavedPstRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_ARCHIVES, 'readonly');
      const req = tx.objectStore(STORE_ARCHIVES).get(archiveId);
      req.onsuccess = () => resolve(req.result as SavedPstRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!archive) return;

    const state = await getMutationState(db, archiveId);
    const deletedSet = new Set(state.deletedEmailIds || []);
    const removedFromAdded = new Set<string>();

    for (const [folderId, list] of Object.entries(state.addedEmailsByFolder || {})) {
      const filtered: StoredPstEmail[] = [];
      for (const item of list) {
        if (targetSet.has(item.id)) {
          removedFromAdded.add(item.id);
        } else {
          filtered.push(item);
        }
      }
      state.addedEmailsByFolder[folderId] = filtered;
    }

    for (const id of targetSet) {
      if (!removedFromAdded.has(id)) {
        deletedSet.add(id);
      }
    }
    state.deletedEmailIds = Array.from(deletedSet);

    const nextSize =
      archive.kind === 'zeno' ? estimateStoredEmailsBytes(state.addedEmailsByFolder) : undefined;
    await putMutationState(db, state, nextSize);
    notifyPstArchivesChanged();
  } finally {
    db.close();
  }
}

export async function deleteSavedPstArchive(id: string): Promise<void> {
  const db = await openPstDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_ARCHIVES, STORE_MUTATIONS], 'readwrite');
    tx.objectStore(STORE_ARCHIVES).delete(id);
    tx.objectStore(STORE_MUTATIONS).delete(id);
    tx.oncomplete = () => {
      db.close();
      notifyPstArchivesChanged();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
