import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, db } from './workspaceAuth';
import {
  commitRestWrites,
  REST_SERVER_TIMESTAMP,
  runQueryRest,
  type RestWriteOp,
} from './firestoreRest';
import {
  extractEmailDomain,
  handleFirestoreError,
  isFirestoreQuotaError,
  isInternalWorkspaceDomain,
  normalizeEmailKey,
  OperationType,
} from './presenceService';
import type { PortalCategoryId, PortalImageMode, PortalLinkItem } from './userPreferences';

const COLLECTION_NAME = 'zeno_portal_links';
const PORTAL_SCOPE = 'gruppoks';
const MAX_PORTAL_LINKS = 200;
const MAX_PORTAL_IMAGE_CHARS = 65536;
const SDK_WRITE_TIMEOUT_ERR = 'SDK_WRITE_TIMEOUT';

export const PORTAL_ADMIN_EMAILS = [
  'fbalboni@indaco-servizi.eu',
  'ced@indaco-servizi.eu',
] as const;

export function isPortalAdminEmail(email?: string | null): boolean {
  const clean = normalizeEmailKey(email || '');
  return PORTAL_ADMIN_EMAILS.includes(clean as (typeof PORTAL_ADMIN_EMAILS)[number]);
}

const DEFAULT_COLOR_BY_CATEGORY: Record<PortalCategoryId, string> = {
  appsheet: '#059669',
  portali: '#0F6CBD',
  gestionali: '#D97706',
  strumenti: '#7C3AED',
};

export interface SharedPortalLinkRecord extends PortalLinkItem {
  createdAtMs: number;
  updatedAtMs: number;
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

function sanitizeDocId(rawId?: string): string {
  const base = (rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (base.length >= 3 && /^[a-zA-Z0-9_-]{3,128}$/.test(base)) {
    return base;
  }
  return `portal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeCategory(raw?: string): PortalCategoryId {
  if (
    raw === 'appsheet' ||
    raw === 'portali' ||
    raw === 'gestionali' ||
    raw === 'strumenti'
  ) {
    return raw;
  }
  return 'portali';
}

function normalizeColor(raw: string | undefined, category: PortalCategoryId): string {
  const trimmed = (raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed;
  }
  return DEFAULT_COLOR_BY_CATEGORY[category];
}

function normalizePortalUrl(raw: string): string {
  const trimmed = raw.trim();
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (withProto.length < 10 || withProto.length > 512 || !/^https?:\/\/[^/\s]+/i.test(withProto)) {
    throw new Error('Inserisci un URL HTTP/HTTPS valido (massimo 512 caratteri).');
  }
  return withProto;
}

function sanitizeTitle(raw: string, fallbackUrl: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean) return clean.slice(0, 120);
  try {
    return new URL(fallbackUrl).hostname.replace(/^www\./, '').slice(0, 120) || 'Portale';
  } catch {
    return 'Portale';
  }
}

function sanitizeDescription(raw?: string): string {
  return (raw || '').trim().slice(0, 240);
}

function normalizeImageMode(raw?: string): PortalImageMode {
  return raw === 'button' ? 'button' : 'icon';
}

function sanitizeImageUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > MAX_PORTAL_IMAGE_CHARS) return '';
  if (
    /^data:image\/(png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) ||
    /^https:\/\/.+/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Impossibile leggere il file immagine.'));
      }
    };
    reader.onerror = () => reject(new Error('Errore durante la lettura del file .PNG.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('File .PNG non valido o danneggiato.'));
    img.src = src;
  });
}

export async function processPortalPngFile(file: File): Promise<string> {
  const isPng =
    file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
  if (!isPng) {
    throw new Error('Seleziona un file immagine in formato .PNG.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Il file .PNG è troppo grande (massimo 10 MB).');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const maxDim = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);

  if (
    maxDim > 0 &&
    maxDim <= 400 &&
    rawDataUrl.length <= MAX_PORTAL_IMAGE_CHARS &&
    /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(rawDataUrl)
  ) {
    return rawDataUrl;
  }

  const srcW = Math.max(1, img.naturalWidth || 128);
  const srcH = Math.max(1, img.naturalHeight || 128);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Elaborazione immagine non supportata dal browser.');
  }

  const maxSides = [320, 256, 200, 160, 128, 96];
  for (const targetMax of maxSides) {
    const scale = Math.min(1, targetMax / Math.max(srcW, srcH));
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const pngOut = canvas.toDataURL('image/png');
    if (
      pngOut.length <= MAX_PORTAL_IMAGE_CHARS &&
      /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(pngOut)
    ) {
      return pngOut;
    }
  }

  for (const targetMax of [280, 200, 144]) {
    const scale = Math.min(1, targetMax / Math.max(srcW, srcH));
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.88, 0.78, 0.68]) {
      const webpOut = canvas.toDataURL('image/webp', quality);
      if (
        webpOut.length <= MAX_PORTAL_IMAGE_CHARS &&
        /^data:image\/(png|webp);base64,[A-Za-z0-9+/=]+$/.test(webpOut)
      ) {
        return webpOut;
      }
    }
  }

  throw new Error('Immagine .PNG troppo complessa anche dopo il ridimensionamento.');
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

function requirePortalAdminUser(): User {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Sessione Firebase non verificata: effettua nuovamente l’accesso.');
  }
  if (!isPortalAdminEmail(user.email)) {
    throw new Error(
      'Solo fbalboni@indaco-servizi.eu e ced@indaco-servizi.eu possono modificare i collegamenti del Portale.'
    );
  }
  return user;
}

function notifyRestMutation() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zeno:portal-links-mutated'));
  }
}

function mapDocToPortalLink(
  docId: string,
  raw: Record<string, unknown>
): SharedPortalLinkRecord | null {
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!/^https?:\/\/.+/i.test(url)) return null;
  const category = normalizeCategory(typeof raw.category === 'string' ? raw.category : undefined);
  const title =
    typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : url;
  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim()
      : undefined;
  const color = normalizeColor(typeof raw.color === 'string' ? raw.color : undefined, category);
  const imageUrl = sanitizeImageUrl(typeof raw.imageUrl === 'string' ? raw.imageUrl : undefined);
  const imageMode = normalizeImageMode(
    typeof raw.imageMode === 'string' ? raw.imageMode : undefined
  );

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : docId,
    title,
    url,
    category,
    description,
    color,
    imageUrl: imageUrl || undefined,
    imageMode,
    createdAtMs: toMillis(raw.createdAt),
    updatedAtMs: toMillis(raw.updatedAt),
  };
}

function sortPortalLinks(list: SharedPortalLinkRecord[]): SharedPortalLinkRecord[] {
  return [...list].sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.title.localeCompare(b.title, 'it');
  });
}

export function subscribePortalLinks(params: {
  onUpdate: (links: SharedPortalLinkRecord[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;

  const stopActive = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener('zeno:portal-links-mutated', mutatedHandler);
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
    const email = normalizeEmailKey(user?.email || '');
    const domain = extractEmailDomain(email);
    const canRead =
      Boolean(user?.emailVerified) &&
      (isPortalAdminEmail(email) || isInternalWorkspaceDomain(domain));

    if (!user || !canRead) {
      stopActive();
      params.onUpdate([]);
      return;
    }

    if (attachedUid === user.uid && activeUnsub) return;
    stopActive();
    attachedUid = user.uid;

    let sdkDelivered = false;
    const runRestFetch = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          collectionId: COLLECTION_NAME,
          filters: [{ fieldPath: 'scope', op: 'EQUAL', value: PORTAL_SCOPE }],
          limit: MAX_PORTAL_LINKS,
        });
        if (!disposed && !sdkDelivered) {
          const mapped = rows
            .map((r) => mapDocToPortalLink(r.id, r.data))
            .filter((x): x is SharedPortalLinkRecord => Boolean(x));
          params.onUpdate(sortPortalLinks(mapped));
        }
      } catch {
        // SDK error listener reports permission/quota errors if present
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!sdkDelivered) void runRestFetch();
      }, 3000);
      mutatedHandler = () => {
        sdkDelivered = false;
        void runRestFetch();
      };
      window.addEventListener('zeno:portal-links-mutated', mutatedHandler);
    }

    const q = query(
      collection(db, COLLECTION_NAME),
      where('scope', '==', PORTAL_SCOPE),
      limit(MAX_PORTAL_LINKS)
    );

    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        sdkDelivered = true;
        const list: SharedPortalLinkRecord[] = [];
        snap.docs.forEach((docSnap) => {
          const mapped = mapDocToPortalLink(
            docSnap.id,
            docSnap.data() as Record<string, unknown>
          );
          if (mapped) list.push(mapped);
        });
        params.onUpdate(sortPortalLinks(list));
      },
      (err) => {
        if (disposed) return;
        if (isFirestoreQuotaError(err)) {
          params.onError?.(
            new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
          );
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_NAME);
        } catch (wrapped) {
          if (params.onError && wrapped instanceof Error) {
            params.onError(wrapped);
          }
        }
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

export async function createPortalLink(input: {
  id?: string;
  title: string;
  url: string;
  category: PortalCategoryId;
  description?: string;
  color?: string;
  imageUrl?: string;
  imageMode?: PortalImageMode;
}): Promise<string> {
  const user = requirePortalAdminUser();
  const safeId = sanitizeDocId(input.id);
  const safeUrl = normalizePortalUrl(input.url);
  const safeCategory = normalizeCategory(input.category);
  const safeTitle = sanitizeTitle(input.title, safeUrl);
  const safeDescription = sanitizeDescription(input.description);
  const safeColor = normalizeColor(input.color, safeCategory);
  const safeImageUrl = sanitizeImageUrl(input.imageUrl);
  const safeImageMode = safeImageUrl ? normalizeImageMode(input.imageMode) : 'icon';
  const safeUid = user.uid.slice(0, 128);
  const path = `${COLLECTION_NAME}/${safeId}`;

  const payload = {
    id: safeId,
    scope: PORTAL_SCOPE,
    title: safeTitle,
    url: safeUrl,
    category: safeCategory,
    description: safeDescription,
    color: safeColor,
    imageUrl: safeImageUrl,
    imageMode: safeImageMode,
    createdByUid: safeUid,
    updatedByUid: safeUid,
  };

  try {
    try {
      await withTimeout(
        setDoc(doc(db, COLLECTION_NAME, safeId), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        7000,
        SDK_WRITE_TIMEOUT_ERR
      );
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites([
          {
            type: 'set',
            path,
            exists: false,
            data: {
              ...payload,
              createdAt: REST_SERVER_TIMESTAMP,
              updatedAt: REST_SERVER_TIMESTAMP,
            },
          },
        ]);
        notifyRestMutation();
      } else {
        throw sdkErr;
      }
    }
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updatePortalLink(input: {
  id: string;
  title: string;
  url: string;
  category: PortalCategoryId;
  description?: string;
  color?: string;
  imageUrl?: string;
  imageMode?: PortalImageMode;
}): Promise<void> {
  const user = requirePortalAdminUser();
  const safeId = sanitizeDocId(input.id);
  const safeUrl = normalizePortalUrl(input.url);
  const safeCategory = normalizeCategory(input.category);
  const safeTitle = sanitizeTitle(input.title, safeUrl);
  const safeDescription = sanitizeDescription(input.description);
  const safeColor = normalizeColor(input.color, safeCategory);
  const safeImageUrl = sanitizeImageUrl(input.imageUrl);
  const safeImageMode = safeImageUrl ? normalizeImageMode(input.imageMode) : 'icon';
  const safeUid = user.uid.slice(0, 128);
  const path = `${COLLECTION_NAME}/${safeId}`;

  const updateFields = {
    title: safeTitle,
    url: safeUrl,
    category: safeCategory,
    description: safeDescription,
    color: safeColor,
    imageUrl: safeImageUrl,
    imageMode: safeImageMode,
    updatedByUid: safeUid,
  };

  try {
    try {
      await withTimeout(
        updateDoc(doc(db, COLLECTION_NAME, safeId), {
          ...updateFields,
          updatedAt: serverTimestamp(),
        }),
        7000,
        SDK_WRITE_TIMEOUT_ERR
      );
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites([
          {
            type: 'update',
            path,
            data: {
              ...updateFields,
              updatedAt: REST_SERVER_TIMESTAMP,
            },
          },
        ]);
        notifyRestMutation();
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deletePortalLink(linkId: string): Promise<void> {
  requirePortalAdminUser();
  const safeId = sanitizeDocId(linkId);
  const path = `${COLLECTION_NAME}/${safeId}`;

  try {
    try {
      await withTimeout(
        deleteDoc(doc(db, COLLECTION_NAME, safeId)),
        7000,
        SDK_WRITE_TIMEOUT_ERR
      );
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites([{ type: 'delete', path }]);
        notifyRestMutation();
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function batchCreatePortalLinks(
  items: Array<{
    id?: string;
    title: string;
    url: string;
    category: PortalCategoryId;
    description?: string;
    color?: string;
    imageUrl?: string;
    imageMode?: PortalImageMode;
  }>
): Promise<number> {
  const user = requirePortalAdminUser();
  const bounded = items.slice(0, MAX_PORTAL_LINKS);
  if (bounded.length === 0) return 0;

  const safeUid = user.uid.slice(0, 128);
  const restOps: RestWriteOp[] = [];
  const prepared = bounded.map((item, idx) => {
    const safeId = sanitizeDocId(
      item.id || `portal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`
    );
    const safeUrl = normalizePortalUrl(item.url);
    const safeCategory = normalizeCategory(item.category);
    const safeTitle = sanitizeTitle(item.title, safeUrl);
    const safeDescription = sanitizeDescription(item.description);
    const safeColor = normalizeColor(item.color, safeCategory);
    const safeImageUrl = sanitizeImageUrl(item.imageUrl);
    const safeImageMode = safeImageUrl ? normalizeImageMode(item.imageMode) : 'icon';
    return {
      id: safeId,
      scope: PORTAL_SCOPE,
      title: safeTitle,
      url: safeUrl,
      category: safeCategory,
      description: safeDescription,
      color: safeColor,
      imageUrl: safeImageUrl,
      imageMode: safeImageMode,
      createdByUid: safeUid,
      updatedByUid: safeUid,
    };
  });

  for (const row of prepared) {
    restOps.push({
      type: 'set',
      path: `${COLLECTION_NAME}/${row.id}`,
      exists: false,
      data: {
        ...row,
        createdAt: REST_SERVER_TIMESTAMP,
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    });
  }

  try {
    try {
      const batch = writeBatch(db);
      for (const row of prepared) {
        batch.set(doc(db, COLLECTION_NAME, row.id), {
          ...row,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await withTimeout(batch.commit(), 8000, SDK_WRITE_TIMEOUT_ERR);
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites(restOps);
        notifyRestMutation();
      } else {
        throw sdkErr;
      }
    }
    return prepared.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, COLLECTION_NAME);
  }
}

export async function replaceAllPortalLinks(
  existingIds: string[],
  nextItems: Array<{
    id?: string;
    title: string;
    url: string;
    category: PortalCategoryId;
    description?: string;
    color?: string;
    imageUrl?: string;
    imageMode?: PortalImageMode;
  }>
): Promise<number> {
  const user = requirePortalAdminUser();
  const safeUid = user.uid.slice(0, 128);
  const boundedNext = nextItems.slice(0, MAX_PORTAL_LINKS);

  const usedIds = new Set<string>();
  const prepared = boundedNext.map((item, idx) => {
    let safeId = sanitizeDocId(
      item.id || `portal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`
    );
    while (usedIds.has(safeId)) {
      safeId = sanitizeDocId(`portal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`);
    }
    usedIds.add(safeId);

    const safeUrl = normalizePortalUrl(item.url);
    const safeCategory = normalizeCategory(item.category);
    const safeTitle = sanitizeTitle(item.title, safeUrl);
    const safeDescription = sanitizeDescription(item.description);
    const safeColor = normalizeColor(item.color, safeCategory);
    const safeImageUrl = sanitizeImageUrl(item.imageUrl);
    const safeImageMode = safeImageUrl ? normalizeImageMode(item.imageMode) : 'icon';
    return {
      id: safeId,
      scope: PORTAL_SCOPE,
      title: safeTitle,
      url: safeUrl,
      category: safeCategory,
      description: safeDescription,
      color: safeColor,
      imageUrl: safeImageUrl,
      imageMode: safeImageMode,
      createdByUid: safeUid,
      updatedByUid: safeUid,
    };
  });

  const cleanDeletes = Array.from(new Set(existingIds.map((id) => sanitizeDocId(id))));
  const restOps: RestWriteOp[] = [];
  for (const oldId of cleanDeletes) {
    restOps.push({
      type: 'delete',
      path: `${COLLECTION_NAME}/${oldId}`,
    });
  }
  for (const row of prepared) {
    restOps.push({
      type: 'set',
      path: `${COLLECTION_NAME}/${row.id}`,
      data: {
        ...row,
        createdAt: REST_SERVER_TIMESTAMP,
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    });
  }

  try {
    try {
      const batch = writeBatch(db);
      for (const oldId of cleanDeletes) {
        batch.delete(doc(db, COLLECTION_NAME, oldId));
      }
      for (const row of prepared) {
        batch.set(doc(db, COLLECTION_NAME, row.id), {
          ...row,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await withTimeout(batch.commit(), 8000, SDK_WRITE_TIMEOUT_ERR);
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites(restOps);
        notifyRestMutation();
      } else {
        throw sdkErr;
      }
    }
    return prepared.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, COLLECTION_NAME);
  }
}
