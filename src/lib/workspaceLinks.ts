export type WorkspaceEmbedKind = 'document' | 'spreadsheets' | 'presentation';

export interface WorkspaceDocLink {
  key: string;
  kind: WorkspaceEmbedKind;
  fileId: string;
  label: string;
  originalUrl: string;
  gid?: string;
}

export const WORKSPACE_EMBED_META: Record<
  WorkspaceEmbedKind,
  {
    name: string;
    shortName: string;
    chipClass: string;
    badgeClass: string;
    iconColorClass: string;
  }
> = {
  document: {
    name: 'Google Docs',
    shortName: 'Doc',
    chipClass:
      'border-sky-200 bg-sky-50/90 text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-[#479EF5] dark:hover:bg-sky-950/80',
    badgeClass:
      'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]',
    iconColorClass: 'text-[#0F6CBD] dark:text-[#479EF5]',
  },
  spreadsheets: {
    name: 'Google Fogli',
    shortName: 'Foglio',
    chipClass:
      'border-emerald-200 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80',
    badgeClass:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
    iconColorClass: 'text-emerald-600 dark:text-emerald-400',
  },
  presentation: {
    name: 'Google Presentazioni',
    shortName: 'Slide',
    chipClass:
      'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80',
    badgeClass:
      'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    iconColorClass: 'text-amber-600 dark:text-amber-400',
  },
};

const FILE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;
const GID_RE = /^[0-9]{1,20}$/;
const PATH_RE = /^\/(?:a\/[^/]+\/)?(document|spreadsheets|presentation)(?:\/u\/\d+)?\/d\/([a-zA-Z0-9_-]{10,128})(?:\/|$)/i;
const RAW_URL_RE = /https:\/\/docs\.google\.com\/[^\s"'<>()]+/gi;

function extractGid(parsed: URL): string | undefined {
  const fromQuery = parsed.searchParams.get('gid') || '';
  if (GID_RE.test(fromQuery)) return fromQuery;
  const hashMatch = (parsed.hash || '').match(/gid=([0-9]{1,20})/);
  if (hashMatch && GID_RE.test(hashMatch[1])) return hashMatch[1];
  return undefined;
}

function cleanDisplayLabel(candidate: string | undefined, kind: WorkspaceEmbedKind): string {
  const raw = (candidate || '').replace(/\s+/g, ' ').trim();
  if (!raw) return WORKSPACE_EMBED_META[kind].name;
  // Ignore raw URLs or generic click words as display labels
  if (/^https?:\/\//i.test(raw) || raw.toLowerCase() === 'apri' || raw.toLowerCase() === 'clicca qui') {
    return WORKSPACE_EMBED_META[kind].name;
  }
  return raw.length > 48 ? `${raw.slice(0, 45).trimEnd()}…` : raw;
}

export function parseWorkspaceDocUrl(rawUrl: string, labelHint?: string): WorkspaceDocLink | null {
  const trimmed = rawUrl.trim().replace(/[),.;!?]+$/, '');
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'docs.google.com') {
    return null;
  }
  const match = parsed.pathname.match(PATH_RE);
  if (!match) return null;
  const kind = match[1].toLowerCase() as WorkspaceEmbedKind;
  const fileId = match[2];
  if (!FILE_ID_RE.test(fileId)) return null;
  const gid = kind === 'spreadsheets' ? extractGid(parsed) : undefined;
  return {
    key: `${kind}:${fileId}${gid ? `:${gid}` : ''}`,
    kind,
    fileId,
    label: cleanDisplayLabel(labelHint, kind),
    originalUrl: buildWorkspaceExternalUrlParts(kind, fileId, gid),
    gid,
  };
}

function buildWorkspaceExternalUrlParts(
  kind: WorkspaceEmbedKind,
  fileId: string,
  gid?: string
): string {
  const base = `https://docs.google.com/${kind}/d/${encodeURIComponent(fileId)}/edit`;
  return gid && GID_RE.test(gid) ? `${base}#gid=${encodeURIComponent(gid)}` : base;
}

export function isMicrosoftEdgeBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /\bEdg(?:A|iOS)?\//i.test(navigator.userAgent || '');
}

export function shouldAvoidGoogleIframeEmbed(): boolean {
  if (isMicrosoftEdgeBrowser()) return true;
  if (typeof window === 'undefined') return false;
  try {
    if (window.self !== window.top) return true;
  } catch {
    // Cross-origin frame access error indicates we are embedded in an iframe
    return true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isFirefox = /\bFirefox\//i.test(ua);
  const isSafariOnly =
    /\bSafari\//i.test(ua) && !/\b(?:Chrome|Chromium|CriOS|Edg|OPR)\//i.test(ua);
  return isFirefox || isSafariOnly;
}

export function appendAuthUserParam(rawUrl: string, authUserEmail?: string): string {
  const cleanEmail = (authUserEmail || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return rawUrl;
    parsed.searchParams.set('authuser', cleanEmail);
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function buildWorkspaceEmbedUrl(
  link: WorkspaceDocLink,
  mode: 'compact' | 'full' | 'preview' = 'compact',
  authUserEmail?: string
): string {
  if (!FILE_ID_RE.test(link.fileId)) return 'about:blank';
  const gidSuffix =
    link.kind === 'spreadsheets' && link.gid && GID_RE.test(link.gid)
      ? `#gid=${encodeURIComponent(link.gid)}`
      : '';
  if (mode === 'preview') {
    return appendAuthUserParam(
      `https://docs.google.com/${link.kind}/d/${encodeURIComponent(link.fileId)}/preview${gidSuffix}`,
      authUserEmail
    );
  }
  const base = `https://docs.google.com/${link.kind}/d/${encodeURIComponent(link.fileId)}/edit`;
  const query = mode === 'compact' ? '?embedded=true&rm=minimal' : '?embedded=true';
  return appendAuthUserParam(`${base}${query}${gidSuffix}`, authUserEmail);
}

export function buildWorkspaceExternalUrl(
  link: WorkspaceDocLink,
  authUserEmail?: string
): string {
  if (!FILE_ID_RE.test(link.fileId)) return appendAuthUserParam('https://docs.google.com', authUserEmail);
  return appendAuthUserParam(
    buildWorkspaceExternalUrlParts(link.kind, link.fileId, link.gid),
    authUserEmail
  );
}

export function extractWorkspaceDocLinksFromMessage(
  html?: string,
  text?: string
): WorkspaceDocLink[] {
  const byKey = new Map<string, WorkspaceDocLink>();
  const addLink = (link: WorkspaceDocLink | null) => {
    if (!link) return;
    const existing = byKey.get(link.key);
    const defaultLabel = WORKSPACE_EMBED_META[link.kind].name;
    if (!existing || (existing.label === defaultLabel && link.label !== defaultLabel)) {
      byKey.set(link.key, link);
    }
  };

  if (html && html.includes('docs.google.com')) {
    const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorRe.exec(html)) !== null) {
      const href = (match[1] || match[2] || match[3] || '')
        .replace(/&amp;/gi, '&')
        .trim();
      if (!href.toLowerCase().includes('docs.google.com')) continue;
      const innerText = (match[4] || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"');
      addLink(parseWorkspaceDocUrl(href, innerText));
      if (byKey.size >= 8) break;
    }

    if (byKey.size < 8) {
      const bareMatches = html.replace(/&amp;/gi, '&').match(RAW_URL_RE) || [];
      for (const raw of bareMatches) {
        addLink(parseWorkspaceDocUrl(raw));
        if (byKey.size >= 8) break;
      }
    }
  }

  if (byKey.size < 8 && text && text.includes('docs.google.com')) {
    const textMatches = text.match(RAW_URL_RE) || [];
    for (const raw of textMatches) {
      addLink(parseWorkspaceDocUrl(raw));
      if (byKey.size >= 8) break;
    }
  }

  return Array.from(byKey.values());
}
