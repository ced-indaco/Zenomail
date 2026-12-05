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
  normalizeEmailKey,
  OperationType,
} from './presenceService';
import type { NoteColor, NoteSize } from './workspaceApis';

const COLLECTION_NAME = 'zeno_shared_notes';
const MAX_SHARED_RECIPIENTS = 20;

export interface ZenoSharedNoteDoc {
  id: string;
  ownerUid: string;
  ownerEmailHash: string;
  ownerName: string;
  sharedWithHashes: string[];
  title: string;
  content: string;
  color: NoteColor;
  pinned: boolean;
  size: NoteSize;
  heightRows: number;
  updatedByUid: string;
  updatedByName: string;
  updatedAtMs: number;
  isOwnedByMe: boolean;
}

function sanitizeNoteId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length >= 3 ? cleaned : `note_${cleaned || Date.now()}`;
}

function clampHeightRows(rows?: number): number {
  if (typeof rows !== 'number' || !Number.isFinite(rows)) return 7;
  return Math.min(24, Math.max(4, Math.round(rows)));
}

function normalizeColor(color?: string): NoteColor {
  if (color === 'sky' || color === 'emerald' || color === 'slate') return color;
  return 'amber';
}

function normalizeSize(size?: string): NoteSize {
  if (size === 'compact' || size === 'wide' || size === 'full') return size;
  return 'normal';
}

function sanitizeDisplayName(name: string | null | undefined, fallback = 'Utente Zeno'): string {
  const trimmed = (name || '').trim();
  return (trimmed || fallback).slice(0, 120);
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

export async function upsertOwnedSharedNote(params: {
  noteId: string;
  ownerName: string;
  recipientEmails: string[];
  title: string;
  content: string;
  color?: NoteColor;
  pinned?: boolean;
  size?: NoteSize;
  heightRows?: number;
}): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Sessione Firebase non verificata: effettua nuovamente l’accesso.');
  }

  const selfEmail = normalizeEmailKey(user.email);
  const ownerEmailHash = await emailToPresenceId(selfEmail);
  if (!ownerEmailHash) return null;

  const cleanEmails = Array.from(
    new Set(
      params.recipientEmails
        .map((e) => normalizeEmailKey(e))
        .filter((e) => e.includes('@') && e !== selfEmail)
    )
  ).slice(0, MAX_SHARED_RECIPIENTS);

  const safeId = sanitizeNoteId(params.noteId);
  const path = `${COLLECTION_NAME}/${safeId}`;
  const docRef = doc(db, COLLECTION_NAME, safeId);

  if (cleanEmails.length === 0) {
    try {
      const existingSnap = await getDoc(docRef);
      if (existingSnap.exists() && existingSnap.data()?.ownerUid === user.uid) {
        await deleteDoc(docRef);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    return null;
  }

  const hashList = (
    await Promise.all(cleanEmails.map((email) => emailToPresenceId(email)))
  ).filter((h) => /^[a-f0-9]{64}$/.test(h));

  if (hashList.length === 0) {
    return null;
  }

  const safeOwnerName = sanitizeDisplayName(params.ownerName || user.displayName, selfEmail);
  const safeTitle = (params.title || '').slice(0, 200);
  const safeContent = (params.content || '').slice(0, 20000);
  const safeColor = normalizeColor(params.color);
  const safePinned = Boolean(params.pinned);
  const safeSize = normalizeSize(params.size);
  const safeHeightRows = clampHeightRows(params.heightRows);
  const safeUid = user.uid.slice(0, 128);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        title: safeTitle,
        content: safeContent,
        color: safeColor,
        pinned: safePinned,
        size: safeSize,
        heightRows: safeHeightRows,
        sharedWithHashes: hashList,
        updatedByUid: safeUid,
        updatedByName: safeOwnerName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: safeId,
        ownerUid: safeUid,
        ownerEmailHash,
        ownerName: safeOwnerName,
        sharedWithHashes: hashList,
        title: safeTitle,
        content: safeContent,
        color: safeColor,
        pinned: safePinned,
        size: safeSize,
        heightRows: safeHeightRows,
        updatedByUid: safeUid,
        updatedByName: safeOwnerName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateCollaboratorSharedNote(params: {
  noteId: string;
  editorName: string;
  title: string;
  content: string;
  color: NoteColor;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Sessione Firebase non verificata.');
  }

  const safeId = sanitizeNoteId(params.noteId);
  const path = `${COLLECTION_NAME}/${safeId}`;
  const docRef = doc(db, COLLECTION_NAME, safeId);
  const safeEditorName = sanitizeDisplayName(
    params.editorName || user.displayName,
    normalizeEmailKey(user.email)
  );

  try {
    await updateDoc(docRef, {
      title: (params.title || '').slice(0, 200),
      content: (params.content || '').slice(0, 20000),
      color: normalizeColor(params.color),
      updatedByUid: user.uid.slice(0, 128),
      updatedByName: safeEditorName,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteOwnedSharedNote(noteId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const safeId = sanitizeNoteId(noteId);
  const path = `${COLLECTION_NAME}/${safeId}`;
  const docRef = doc(db, COLLECTION_NAME, safeId);

  try {
    const snap = await getDoc(docRef);
    if (snap.exists() && snap.data()?.ownerUid === user.uid) {
      await deleteDoc(docRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function mapDocToSharedNote(
  raw: Record<string, unknown>,
  currentUid: string
): ZenoSharedNoteDoc | null {
  const id = typeof raw.id === 'string' ? raw.id : '';
  const ownerUid = typeof raw.ownerUid === 'string' ? raw.ownerUid : '';
  if (!id || !ownerUid) return null;

  return {
    id,
    ownerUid,
    ownerEmailHash: typeof raw.ownerEmailHash === 'string' ? raw.ownerEmailHash : '',
    ownerName: sanitizeDisplayName(typeof raw.ownerName === 'string' ? raw.ownerName : ''),
    sharedWithHashes: Array.isArray(raw.sharedWithHashes)
      ? raw.sharedWithHashes.filter((x): x is string => typeof x === 'string')
      : [],
    title: typeof raw.title === 'string' ? raw.title : '',
    content: typeof raw.content === 'string' ? raw.content : '',
    color: normalizeColor(typeof raw.color === 'string' ? raw.color : undefined),
    pinned: Boolean(raw.pinned),
    size: normalizeSize(typeof raw.size === 'string' ? raw.size : undefined),
    heightRows: clampHeightRows(typeof raw.heightRows === 'number' ? raw.heightRows : 7),
    updatedByUid: typeof raw.updatedByUid === 'string' ? raw.updatedByUid : ownerUid,
    updatedByName: sanitizeDisplayName(
      typeof raw.updatedByName === 'string' ? raw.updatedByName : ''
    ),
    updatedAtMs: toMillis(raw.updatedAt),
    isOwnedByMe: ownerUid === currentUid,
  };
}

export function subscribeSharedNotes(params: {
  userEmail: string;
  onUpdate: (data: {
    sharedWithMe: ZenoSharedNoteDoc[];
    ownedSharedById: Record<string, ZenoSharedNoteDoc>;
  }) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    return () => {};
  }

  let cancelled = false;
  let unsubSharedWithMe: Unsubscribe | null = null;
  let unsubOwned: Unsubscribe | null = null;

  let sharedWithMeList: ZenoSharedNoteDoc[] = [];
  let ownedSharedMap: Record<string, ZenoSharedNoteDoc> = {};

  const emit = () => {
    if (cancelled) return;
    params.onUpdate({
      sharedWithMe: sharedWithMeList,
      ownedSharedById: ownedSharedMap,
    });
  };

  void (async () => {
    const cleanEmail = normalizeEmailKey(params.userEmail || user.email || '');
    const myHash = await emailToPresenceId(cleanEmail);
    if (cancelled || !myHash) return;

    const sharedQuery = query(
      collection(db, COLLECTION_NAME),
      where('sharedWithHashes', 'array-contains', myHash),
      limit(100)
    );
    unsubSharedWithMe = onSnapshot(
      sharedQuery,
      (snap) => {
        const list: ZenoSharedNoteDoc[] = [];
        snap.forEach((docSnap) => {
          const mapped = mapDocToSharedNote(
            docSnap.data() as Record<string, unknown>,
            user.uid
          );
          if (mapped && !mapped.isOwnedByMe) {
            list.push(mapped);
          }
        });
        sharedWithMeList = list;
        emit();
      },
      (err) => {
        if (isFirestoreQuotaError(err)) {
          params.onError?.(
            new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
          );
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_NAME);
        } catch (wrapped) {
          if (params.onError && wrapped instanceof Error) params.onError(wrapped);
        }
      }
    );

    const ownedQuery = query(
      collection(db, COLLECTION_NAME),
      where('ownerUid', '==', user.uid),
      limit(100)
    );
    unsubOwned = onSnapshot(
      ownedQuery,
      (snap) => {
        const map: Record<string, ZenoSharedNoteDoc> = {};
        snap.forEach((docSnap) => {
          const mapped = mapDocToSharedNote(
            docSnap.data() as Record<string, unknown>,
            user.uid
          );
          if (mapped) {
            map[mapped.id] = mapped;
          }
        });
        ownedSharedMap = map;
        emit();
      },
      (err) => {
        if (isFirestoreQuotaError(err)) {
          params.onError?.(
            new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
          );
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_NAME);
        } catch (wrapped) {
          if (params.onError && wrapped instanceof Error) params.onError(wrapped);
        }
      }
    );
  })();

  return () => {
    cancelled = true;
    unsubSharedWithMe?.();
    unsubOwned?.();
  };
}
