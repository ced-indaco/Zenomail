import React, { useEffect, useMemo, useState } from 'react';
import { PRESENCE_META, ZenoPresenceStatus } from '../lib/presenceService';
import { WorkspaceContact } from '../lib/workspaceApis';

interface UserAvatarProps {
  name?: string;
  email?: string;
  photoUrl?: string;
  contacts?: WorkspaceContact[];
  selfEmail?: string;
  selfPhotoUrl?: string | null;
  presenceStatus?: ZenoPresenceStatus;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SAVED_ACCOUNTS_KEY = 'zeno_saved_accounts_v1';

const PALETTE = [
  { bg: '#E0F2FE', text: '#0369A1', darkBg: '#0C4A6E', darkText: '#7DD3FC' },
  { bg: '#DCFCE7', text: '#15803D', darkBg: '#14532D', darkText: '#86EFAC' },
  { bg: '#FEF3C7', text: '#B45309', darkBg: '#78350F', darkText: '#FCD34D' },
  { bg: '#EDE9FE', text: '#6D28D9', darkBg: '#4C1D95', darkText: '#C4B5FD' },
  { bg: '#FCE7F3', text: '#BE185D', darkBg: '#831843', darkText: '#F9A8D4' },
  { bg: '#E0E7FF', text: '#4338CA', darkBg: '#312E81', darkText: '#A5B4FC' },
  { bg: '#CCFBF1', text: '#0F766E', darkBg: '#134E4A', darkText: '#5EEAD4' },
];

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

function extractNormalizedEmail(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/<([^>]+)>/);
  return (match ? match[1] : trimmed).trim().toLowerCase();
}

function isDefaultGoogleAvatarUrl(url?: string | null): boolean {
  const clean = (url || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.includes('/a/default-user') ||
    clean.includes('/aaaaaaaaaaa/') ||
    clean.includes('s2/profiles/images/silhouette')
  );
}

function normalizeAvatarUrl(url?: string | null): string | undefined {
  const trimmed = (url || '').trim();
  if (!trimmed) return undefined;
  let normalized: string | undefined;
  if (trimmed.startsWith('//')) {
    normalized = `https:${trimmed}`;
  } else if (trimmed.startsWith('http://')) {
    normalized = `https://${trimmed.slice('http://'.length)}`;
  } else if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/')
  ) {
    normalized = trimmed;
  }
  if (!normalized || isDefaultGoogleAvatarUrl(normalized)) return undefined;
  return normalized;
}

function getSavedAccountPhotoUrl(targetEmail: string): string | undefined {
  if (!targetEmail) return undefined;
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const match = parsed.find(
      (item) =>
        item &&
        typeof item.email === 'string' &&
        extractNormalizedEmail(item.email) === targetEmail &&
        typeof item.photoUrl === 'string' &&
        item.photoUrl.trim()
    );
    return match ? normalizeAvatarUrl(match.photoUrl) : undefined;
  } catch {
    return undefined;
  }
}

function getInitials(name?: string, email?: string): string {
  const source = (name || email || '?').trim();
  if (!source) return '?';
  const cleaned = source.replace(/["'<>]/g, '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[words.length - 1][0] || ''}`.toUpperCase();
  }
  if (cleaned.includes('@')) {
    const local = cleaned.split('@')[0];
    const parts = local.split(/[._-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
    }
    return local.slice(0, 2).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name,
  email,
  photoUrl,
  contacts,
  selfEmail,
  selfPhotoUrl,
  presenceStatus,
  size = 'sm',
  className = '',
}) => {
  const targetEmail = extractNormalizedEmail(email);
  const targetName = (name || '').trim().toLowerCase();
  const normSelfEmail = extractNormalizedEmail(selfEmail);
  const isSelf = Boolean(targetEmail && normSelfEmail && targetEmail === normSelfEmail);

  const [failedUrls, setFailedUrls] = useState<string[]>([]);

  useEffect(() => {
    setFailedUrls([]);
  }, [targetEmail, targetName]);

  const photoCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (raw?: string | null) => {
      const clean = normalizeAvatarUrl(raw);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    };

    if (contacts && contacts.length > 0 && targetEmail) {
      for (const c of contacts) {
        if (c.photoUrl && extractNormalizedEmail(c.email) === targetEmail) {
          push(c.photoUrl);
        }
      }
    }
    push(photoUrl);
    if (isSelf) {
      push(selfPhotoUrl);
    }
    if (contacts && contacts.length > 0 && targetName) {
      for (const c of contacts) {
        if (c.photoUrl && c.name.trim().toLowerCase() === targetName) {
          push(c.photoUrl);
        }
      }
    }
    if (isSelf) {
      push(getSavedAccountPhotoUrl(targetEmail));
    }
    return list;
  }, [photoUrl, isSelf, selfPhotoUrl, contacts, targetEmail, targetName]);

  const resolvedPhoto = photoCandidates.find((u) => !failedUrls.includes(u));

  const sizeClass =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'sm'
      ? 'h-7 w-7 text-[11px]'
      : size === 'md'
      ? 'h-8 w-8 text-[11px]'
      : 'h-9 w-9 text-xs';

  const dotSizeClass =
    size === 'xs'
      ? 'h-2 w-2 border'
      : size === 'sm'
      ? 'h-2.5 w-2.5 border-[1.5px]'
      : size === 'md'
      ? 'h-2.5 w-2.5 border-[1.5px]'
      : 'h-3 w-3 border-2';

  const initials = useMemo(() => getInitials(name, email), [name, email]);
  const color = useMemo(() => {
    const seed = (email || name || 'zeno').trim().toLowerCase();
    return PALETTE[hashString(seed) % PALETTE.length];
  }, [email, name]);

  const presenceMeta = presenceStatus ? PRESENCE_META[presenceStatus] : null;
  const titleText = presenceMeta
    ? `${name || email || 'Utente'} — Stato Zeno: ${presenceMeta.label}`
    : name || email;

  return (
    <div className={`relative inline-flex shrink-0 ${className}`} title={titleText}>
      {resolvedPhoto ? (
        <img
          src={resolvedPhoto}
          alt={name || email || 'Utente'}
          referrerPolicy="no-referrer"
          decoding="async"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth === 0) {
              setFailedUrls((prev) =>
                prev.includes(resolvedPhoto) ? prev : [...prev, resolvedPhoto]
              );
            }
          }}
          onError={() => {
            setFailedUrls((prev) =>
              prev.includes(resolvedPhoto) ? prev : [...prev, resolvedPhoto]
            );
          }}
          className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-slate-200/80 dark:ring-slate-700`}
        />
      ) : (
        <div
          className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full font-bold uppercase select-none`}
          style={{ backgroundColor: color.bg, color: color.text }}
        >
          {initials}
        </div>
      )}
      {presenceMeta && (
        <span
          aria-label={`Stato Zeno: ${presenceMeta.label}`}
          className={`absolute -right-0.5 -bottom-0.5 rounded-full border-white dark:border-slate-900 ${dotSizeClass}`}
          style={{ backgroundColor: presenceMeta.dotColor }}
        />
      )}
    </div>
  );
};

