import { WorkspaceAuthError } from './gmailApi';
import {
  clampBgBlurPx,
  clampBgOpacityPct,
  CustomBackgroundConfig,
  CustomThemeColors,
  FontId,
  sanitizeBackgroundImageUrl,
  ThemeId,
  ZENO_BG_PRESETS,
  ZENO_FONTS,
  ZENO_THEMES,
} from './themes';

export type ReadingPaneLayout = 'right' | 'bottom' | 'hidden';
export type ConversationOrder = 'oldest-first' | 'newest-first';
export type MailViewMode = 'classic' | 'gmail';

export type PortalCategoryId = 'appsheet' | 'portali' | 'gestionali' | 'strumenti';

export interface PortalLinkItem {
  id: string;
  title: string;
  url: string;
  category: PortalCategoryId;
  description?: string;
  color?: string;
}

export const DEFAULT_PORTAL_LINKS: PortalLinkItem[] = [
  {
    id: 'portal-ced-home',
    title: 'Portale CED (ced.gruppoks.it)',
    url: 'https://ced.gruppoks.it',
    category: 'portali',
    description: 'Home principale del portale aziendale Gruppo KS',
    color: '#0F6CBD',
  },
  {
    id: 'portal-appsheet-home',
    title: 'Applicazioni AppSheet',
    url: 'https://www.appsheet.com/Home/Apps',
    category: 'appsheet',
    description: 'Elenco completo delle app aziendali create con AppSheet',
    color: '#059669',
  },
  {
    id: 'portal-google-sites',
    title: 'Google Sites aziendali',
    url: 'https://sites.google.com',
    category: 'portali',
    description: 'Pagine intranet ed elenchi operativi Workspace',
    color: '#2563EB',
  },
  {
    id: 'portal-looker-studio',
    title: 'Report & Dashboard (Looker)',
    url: 'https://lookerstudio.google.com',
    category: 'strumenti',
    description: 'Reportistica e cruscotti dati aziendali',
    color: '#7C3AED',
  },
];

export interface PaneWidths {
  navWidthPx: number;
  mailFoldersWidthPx: number;
  mailListWidthPx: number;
  mailBottomHeightPct: number;
  chatSidebarWidthPx: number;
}

export interface UserPreferences {
  themeId: ThemeId;
  fontId: FontId;
  uiFontSizePct: number; // 85..150 (default 100)
  customColors: CustomThemeColors;
  customBackground: CustomBackgroundConfig;
  paneWidths: PaneWidths;
  readingPaneLayout: ReadingPaneLayout;
  conversationOrder: ConversationOrder;
  mailViewMode: MailViewMode;
  mailConversationView: boolean;
  mailFoldersCollapsed: boolean;
  autoMarkReadDelaySec: number; // default 5; -1 disables auto mark read
  signature: string; // rich HTML or legacy plain text
  pinnedGroupEmails: string[];
  portalLinks?: PortalLinkItem[];
  sessionTimeoutMinutes: number; // 30..150 (default 60)
  oooAbsenceType: 'ferie' | 'malattia' | 'other';
  updatedAt: number;
}

export const DEFAULT_PANE_WIDTHS: PaneWidths = {
  navWidthPx: 112,
  mailFoldersWidthPx: 224,
  mailListWidthPx: 370,
  mailBottomHeightPct: 45,
  chatSidebarWidthPx: 300,
};

const LAST_USER_KEY = 'zeno_last_user_email';
const DRIVE_PREFS_FILENAME = 'zeno-preferences.json';

export function getDefaultPreferences(): UserPreferences {
  let legacyTheme: ThemeId = 'outlook-classic';
  let legacyFont: FontId = 'theme';
  let legacySig = '';
  let legacyPane: ReadingPaneLayout = 'right';
  let legacyOrder: ConversationOrder = 'oldest-first';

  try {
    const t = localStorage.getItem('zeno_theme_id');
    if (t && ZENO_THEMES.some((item) => item.id === t)) legacyTheme = t as ThemeId;
    else if (localStorage.getItem('zeno_theme') === 'dark') legacyTheme = 'officina-dark';

    const f = localStorage.getItem('zeno_font_id');
    if (f && ZENO_FONTS.some((item) => item.id === f)) legacyFont = f as FontId;

    legacySig = localStorage.getItem('zeno_signature') || '';

    const p = localStorage.getItem('zeno_reading_pane');
    if (p === 'right' || p === 'bottom' || p === 'hidden') legacyPane = p;

    const o = localStorage.getItem('zeno_conversation_order');
    if (o === 'newest-first' || o === 'oldest-first') legacyOrder = o;
  } catch {
    // ignore storage errors
  }

  return {
    themeId: legacyTheme,
    fontId: legacyFont,
    uiFontSizePct: 100,
    customColors: {},
    customBackground: {
      mode: 'none',
      opacityPct: 86,
      blurPx: 4,
    },
    paneWidths: { ...DEFAULT_PANE_WIDTHS },
    readingPaneLayout: legacyPane,
    conversationOrder: legacyOrder,
    mailViewMode: 'classic',
    mailConversationView: true,
    mailFoldersCollapsed: false,
    autoMarkReadDelaySec: 5,
    signature: legacySig,
    pinnedGroupEmails: [],
    sessionTimeoutMinutes: 60,
    oooAbsenceType: 'ferie',
    updatedAt: 0,
  };
}

function prefsStorageKey(email: string): string {
  return `zeno_user_prefs_v2:${email.trim().toLowerCase()}`;
}

export function getLastSignedInEmail(): string {
  try {
    return localStorage.getItem(LAST_USER_KEY) || '';
  } catch {
    return '';
  }
}

export function setLastSignedInEmail(email: string): void {
  try {
    if (email.trim()) {
      localStorage.setItem(LAST_USER_KEY, email.trim().toLowerCase());
    }
  } catch {
    // ignore
  }
}

function normalizePreferences(raw: Partial<UserPreferences> | null | undefined): UserPreferences {
  const base = getDefaultPreferences();
  if (!raw || typeof raw !== 'object') return base;

  const themeId =
    raw.themeId && ZENO_THEMES.some((t) => t.id === raw.themeId) ? raw.themeId : base.themeId;
  const fontId =
    raw.fontId && ZENO_FONTS.some((f) => f.id === raw.fontId) ? raw.fontId : base.fontId;

  const clamp = (n: unknown, min: number, max: number, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;

  return {
    themeId,
    fontId,
    uiFontSizePct: clamp(raw.uiFontSizePct, 85, 150, 100),
    customColors: {
      canvas: typeof raw.customColors?.canvas === 'string' ? raw.customColors.canvas : undefined,
      rail: typeof raw.customColors?.rail === 'string' ? raw.customColors.rail : undefined,
      surface: typeof raw.customColors?.surface === 'string' ? raw.customColors.surface : undefined,
      border: typeof raw.customColors?.border === 'string' ? raw.customColors.border : undefined,
      accent: typeof raw.customColors?.accent === 'string' ? raw.customColors.accent : undefined,
    },
    customBackground: (() => {
      const bgRaw = raw.customBackground;
      const mode: CustomBackgroundConfig['mode'] =
        bgRaw?.mode === 'preset' || bgRaw?.mode === 'image' ? bgRaw.mode : 'none';
      const presetId =
        typeof bgRaw?.presetId === 'string' && ZENO_BG_PRESETS.some((p) => p.id === bgRaw.presetId)
          ? bgRaw.presetId
          : undefined;
      const safeDataUrl =
        typeof bgRaw?.imageDataUrl === 'string' && bgRaw.imageDataUrl.startsWith('data:image/')
          ? sanitizeBackgroundImageUrl(bgRaw.imageDataUrl)
          : '';
      const safeRemoteUrl =
        typeof bgRaw?.imageUrl === 'string' && bgRaw.imageUrl.startsWith('https://')
          ? sanitizeBackgroundImageUrl(bgRaw.imageUrl)
          : '';
      return {
        mode:
          mode === 'preset' && !presetId
            ? 'none'
            : mode === 'image' && !safeDataUrl && !safeRemoteUrl
            ? 'none'
            : mode,
        presetId,
        imageDataUrl: safeDataUrl || undefined,
        imageUrl: safeRemoteUrl || undefined,
        opacityPct: clampBgOpacityPct(bgRaw?.opacityPct),
        blurPx: clampBgBlurPx(bgRaw?.blurPx),
      };
    })(),
    paneWidths: {
      navWidthPx: clamp(raw.paneWidths?.navWidthPx, 92, 200, DEFAULT_PANE_WIDTHS.navWidthPx),
      mailFoldersWidthPx: clamp(
        raw.paneWidths?.mailFoldersWidthPx,
        170,
        340,
        DEFAULT_PANE_WIDTHS.mailFoldersWidthPx
      ),
      mailListWidthPx: clamp(
        raw.paneWidths?.mailListWidthPx,
        280,
        580,
        DEFAULT_PANE_WIDTHS.mailListWidthPx
      ),
      mailBottomHeightPct: clamp(
        raw.paneWidths?.mailBottomHeightPct,
        25,
        72,
        DEFAULT_PANE_WIDTHS.mailBottomHeightPct
      ),
      chatSidebarWidthPx: clamp(
        raw.paneWidths?.chatSidebarWidthPx,
        220,
        440,
        DEFAULT_PANE_WIDTHS.chatSidebarWidthPx
      ),
    },
    readingPaneLayout:
      raw.readingPaneLayout === 'right' ||
      raw.readingPaneLayout === 'bottom' ||
      raw.readingPaneLayout === 'hidden'
        ? raw.readingPaneLayout
        : base.readingPaneLayout,
    conversationOrder:
      raw.conversationOrder === 'newest-first' || raw.conversationOrder === 'oldest-first'
        ? raw.conversationOrder
        : base.conversationOrder,
    mailViewMode: raw.mailViewMode === 'gmail' ? 'gmail' : 'classic',
    mailConversationView: raw.mailConversationView !== false,
    mailFoldersCollapsed: Boolean(raw.mailFoldersCollapsed),
    autoMarkReadDelaySec:
      typeof raw.autoMarkReadDelaySec === 'number' && Number.isFinite(raw.autoMarkReadDelaySec)
        ? raw.autoMarkReadDelaySec
        : 5,
    signature: typeof raw.signature === 'string' ? raw.signature : base.signature,
    pinnedGroupEmails: Array.isArray(raw.pinnedGroupEmails)
      ? raw.pinnedGroupEmails.filter((e): e is string => typeof e === 'string' && e.includes('@'))
      : [],
    portalLinks: Array.isArray(raw.portalLinks)
      ? raw.portalLinks
          .filter(
            (item): item is PortalLinkItem =>
              Boolean(item) &&
              typeof item.id === 'string' &&
              typeof item.title === 'string' &&
              typeof item.url === 'string' &&
              /^https?:\/\//i.test(item.url.trim())
          )
          .map((item) => ({
            id: item.id,
            title: item.title.trim().slice(0, 120) || item.url.trim(),
            url: item.url.trim(),
            category:
              item.category === 'appsheet' ||
              item.category === 'portali' ||
              item.category === 'gestionali' ||
              item.category === 'strumenti'
                ? item.category
                : 'portali',
            description:
              typeof item.description === 'string' ? item.description.trim().slice(0, 240) : undefined,
            color: typeof item.color === 'string' ? item.color : undefined,
          }))
      : undefined,
    sessionTimeoutMinutes: clamp(raw.sessionTimeoutMinutes, 30, 150, 60),
    oooAbsenceType:
      raw.oooAbsenceType === 'malattia' || raw.oooAbsenceType === 'other'
        ? raw.oooAbsenceType
        : 'ferie',
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export function loadLocalUserPreferences(email: string): UserPreferences {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return getDefaultPreferences();
  try {
    const rawStr = localStorage.getItem(prefsStorageKey(cleanEmail));
    if (!rawStr) {
      return getDefaultPreferences();
    }
    return normalizePreferences(JSON.parse(rawStr) as Partial<UserPreferences>);
  } catch {
    return getDefaultPreferences();
  }
}

export function saveLocalUserPreferences(email: string, prefs: UserPreferences): void {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return;
  try {
    setLastSignedInEmail(cleanEmail);
    localStorage.setItem(prefsStorageKey(cleanEmail), JSON.stringify(prefs));
  } catch {
    // ignore quota error
  }
}

export async function loadDriveUserPreferences(
  token: string,
  email: string
): Promise<{ fileId: string | null; prefs: UserPreferences | null }> {
  const params = new URLSearchParams({
    q: `name = '${DRIVE_PREFS_FILENAME}' and trashed = false`,
    pageSize: '5',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime)',
  });
  const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (listRes.status === 401) throw new WorkspaceAuthError();
  if (!listRes.ok) return { fileId: null, prefs: null };
  const listData = (await listRes.json()) as { files?: { id: string }[] };
  const target = listData.files?.[0];
  if (!target) return { fileId: null, prefs: null };

  const fileRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(target.id)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (fileRes.status === 401) throw new WorkspaceAuthError();
  if (!fileRes.ok) return { fileId: target.id, prefs: null };

  try {
    const parsed = (await fileRes.json()) as {
      email?: string;
      preferences?: Partial<UserPreferences>;
    };
    if (
      parsed.email &&
      email &&
      parsed.email.toLowerCase() !== email.trim().toLowerCase()
    ) {
      return { fileId: target.id, prefs: null };
    }
    return {
      fileId: target.id,
      prefs: parsed.preferences ? normalizePreferences(parsed.preferences) : null,
    };
  } catch {
    return { fileId: target.id, prefs: null };
  }
}

export async function saveDriveUserPreferences(
  token: string,
  email: string,
  prefs: UserPreferences,
  existingFileId?: string | null
): Promise<string | null> {
  const payload = JSON.stringify(
    {
      version: 2,
      email: email.trim().toLowerCase(),
      updatedAt: prefs.updatedAt,
      preferences: prefs,
    },
    null,
    2
  );

  if (existingFileId) {
    const patchRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=media&fields=id`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: payload,
      }
    );
    if (patchRes.status === 401) throw new WorkspaceAuthError();
    if (patchRes.ok) {
      const data = (await patchRes.json()) as { id?: string };
      return data.id || existingFileId;
    }
  }

  const boundary = `zeno_prefs_${Date.now()}`;
  const metadata = {
    name: DRIVE_PREFS_FILENAME,
    mimeType: 'application/json',
  };
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${payload}\r\n` +
    `--${boundary}--`;

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (createRes.status === 401) throw new WorkspaceAuthError();
  if (!createRes.ok) return null;
  const created = (await createRes.json()) as { id?: string };
  return created.id || null;
}
