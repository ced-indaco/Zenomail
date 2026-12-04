import React, { useMemo, useState } from 'react';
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
  const [imgFailed, setImgFailed] = useState(false);

  const resolvedPhoto = useMemo(() => {
    if (photoUrl) return photoUrl;
    const targetEmail = (email || '').trim().toLowerCase();
    if (selfEmail && selfPhotoUrl && targetEmail === selfEmail.trim().toLowerCase()) {
      return selfPhotoUrl;
    }
    if (!contacts || contacts.length === 0) return undefined;
    if (targetEmail) {
      const byEmail = contacts.find((c) => c.email.toLowerCase() === targetEmail && c.photoUrl);
      if (byEmail?.photoUrl) return byEmail.photoUrl;
    }
    const targetName = (name || '').trim().toLowerCase();
    if (targetName) {
      const byName = contacts.find((c) => c.name.toLowerCase() === targetName && c.photoUrl);
      if (byName?.photoUrl) return byName.photoUrl;
    }
    return undefined;
  }, [photoUrl, email, name, contacts, selfEmail, selfPhotoUrl]);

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
      {resolvedPhoto && !imgFailed ? (
        <img
          src={resolvedPhoto}
          alt={name || email || 'Utente'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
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

