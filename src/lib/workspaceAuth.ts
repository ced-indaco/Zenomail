import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/cloud-identity.groups.readonly',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.spaces.create',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.messages.create',
  'https://www.googleapis.com/auth/chat.messages.reactions',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
  'https://www.googleapis.com/auth/chat.memberships',
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/meetings.space.readonly',
];

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const configuredDatabaseId = (
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId || ''
).trim();
export const firestoreProjectId = firebaseConfig.projectId;
export const firestoreApiKey = firebaseConfig.apiKey;
export const firestoreDatabaseId =
  configuredDatabaseId && configuredDatabaseId !== '(default)'
    ? configuredDatabaseId
    : '(default)';
const firestoreSettings =
  typeof window !== 'undefined' ? { experimentalForceLongPolling: true } : {};
export const db =
  firestoreDatabaseId !== '(default)'
    ? initializeFirestore(app, firestoreSettings, firestoreDatabaseId)
    : initializeFirestore(app, firestoreSettings);
export const legacyNamedDb = db;

let isSigningIn = false;
// In-memory access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

const SAVED_ACCOUNTS_KEY = 'zeno_saved_accounts_v1';

export interface SavedWorkspaceAccount {
  email: string;
  displayName: string;
  photoUrl?: string;
  lastUsedAt: number;
}

export function loadSavedAccounts(): SavedWorkspaceAccount[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped = new Map<string, SavedWorkspaceAccount>();
    for (const item of parsed) {
      if (!item || typeof item.email !== 'string') continue;
      const email = item.email.trim().toLowerCase();
      if (!email) continue;
      deduped.set(email, {
        email,
        displayName:
          typeof item.displayName === 'string' && item.displayName.trim()
            ? item.displayName.trim()
            : email.split('@')[0],
        photoUrl: typeof item.photoUrl === 'string' && item.photoUrl ? item.photoUrl : undefined,
        lastUsedAt: typeof item.lastUsedAt === 'number' ? item.lastUsedAt : 0,
      });
    }
    return Array.from(deduped.values()).sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  } catch {
    return [];
  }
}

function isDefaultGooglePhotoUrl(url?: string | null): boolean {
  const clean = (url || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.includes('/a/default-user') ||
    clean.includes('/aaaaaaaaaaa/') ||
    clean.includes('s2/profiles/images/silhouette')
  );
}

export function upsertSavedAccount(account: {
  email: string;
  displayName?: string | null;
  photoUrl?: string | null;
}): SavedWorkspaceAccount[] {
  const email = account.email.trim().toLowerCase();
  if (!email) return loadSavedAccounts();
  const all = loadSavedAccounts();
  const prev = all.find((a) => a.email === email);
  const existing = all.filter((a) => a.email !== email);
  const incomingPhoto = (account.photoUrl || '').trim();
  const prevPhoto = (prev?.photoUrl || '').trim();
  const nextPhoto =
    incomingPhoto && !isDefaultGooglePhotoUrl(incomingPhoto)
      ? incomingPhoto
      : prevPhoto && !isDefaultGooglePhotoUrl(prevPhoto)
      ? prevPhoto
      : undefined;
  const next: SavedWorkspaceAccount[] = [
    {
      email,
      displayName: (account.displayName || '').trim() || prev?.displayName || email.split('@')[0],
      photoUrl: nextPhoto,
      lastUsedAt: Date.now(),
    },
    ...existing,
  ].slice(0, 8);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function removeSavedAccount(emailToRemove: string): SavedWorkspaceAccount[] {
  const target = emailToRemove.trim().toLowerCase();
  const next = loadSavedAccounts().filter((a) => a.email !== target);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function buildGoogleProvider(options?: {
  loginHint?: string;
  forceSelectAccount?: boolean;
  promptConsent?: boolean;
}): GoogleAuthProvider {
  const authProvider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => authProvider.addScope(scope));
  const params: Record<string, string> = {};
  if (options?.loginHint?.trim() && !options?.forceSelectAccount) {
    params.login_hint = options.loginHint.trim();
  }
  if (options?.promptConsent) {
    params.prompt = 'consent';
  } else if (!params.login_hint || options?.forceSelectAccount) {
    params.prompt = 'select_account';
  }
  authProvider.setCustomParameters(params);
  return authProvider;
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSignIn = async (options?: {
  loginHint?: string;
  forceSelectAccount?: boolean;
}): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    const authProvider = buildGoogleProvider(options);
    const result = await signInWithPopup(auth, authProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Impossibile ottenere il token di accesso da Google.');
    }

    cachedAccessToken = credential.accessToken;
    if (result.user.email) {
      upsertSavedAccount({
        email: result.user.email,
        displayName: result.user.displayName,
        photoUrl: result.user.photoURL,
      });
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const refreshAccessToken = async (
  emailHint?: string,
  options?: { promptConsent?: boolean }
): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    const refreshProvider = buildGoogleProvider({
      loginHint: emailHint,
      promptConsent: options?.promptConsent,
    });
    const result = await signInWithPopup(auth, refreshProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Impossibile rinnovare il token di accesso Google.');
    }
    cachedAccessToken = credential.accessToken;
    if (result.user.email) {
      upsertSavedAccount({
        email: result.user.email,
        displayName: result.user.displayName,
        photoUrl: result.user.photoURL,
      });
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const clearCachedToken = () => {
  cachedAccessToken = null;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
