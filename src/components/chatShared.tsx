import React, { useEffect, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Loader2 } from 'lucide-react';
import {
  ChatAttachmentMeta,
  ChatSpace,
  fetchChatMediaBlob,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { ZenoPresenceStatus } from '../lib/presenceService';

export interface DetachedChatTarget {
  space: ChatSpace;
  title: string;
  partnerEmail?: string;
  partnerUserId?: string;
  partnerPhotoUrl?: string;
  myChatUserId?: string;
  knownUserEmails?: Record<string, string>;
  knownUserPhotos?: Record<string, string>;
  memberCount?: number;
  hasInvitedPending?: boolean;
}

export interface PendingLocalAttachment {
  id: string;
  file: File | Blob;
  filename: string;
  mimeType: string;
  previewUrl?: string;
  isImage: boolean;
}

export interface GroupSpaceMemberItem {
  membershipName: string;
  name: string;
  email?: string;
  userId?: string;
  role?: string;
  state?: string;
}

export const PRESENCE_SORT_RANK: Record<ZenoPresenceStatus, number> = {
  online: 0,
  busy: 1,
  vacation: 2,
  sick: 3,
  offline: 4,
};

export function normalizePersonText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function findContactForChatName(
  displayName: string,
  contacts: WorkspaceContact[]
): WorkspaceContact | undefined {
  const norm = normalizePersonText(displayName);
  if (!norm) return undefined;

  // 1. Exact full name match
  const exact = contacts.find((c) => normalizePersonText(c.name) === norm);
  if (exact) return exact;

  // 2. First/Last or swapped Last/First match
  const tokensNorm = norm.split(' ').filter(Boolean).sort().join(' ');
  const swapped = contacts.find((c) => {
    const full = normalizePersonText(c.name);
    if (full.split(' ').filter(Boolean).sort().join(' ') === tokensNorm) return true;
    const givenFamily = normalizePersonText(`${c.givenName || ''} ${c.familyName || ''}`);
    const familyGiven = normalizePersonText(`${c.familyName || ''} ${c.givenName || ''}`);
    return Boolean(givenFamily && (givenFamily === norm || familyGiven === norm));
  });
  if (swapped) return swapped;

  // 3. Local-part email match (e.g. displayName == "fbalboni")
  return contacts.find((c) => {
    const local = (c.email || '').split('@')[0]?.toLowerCase() || '';
    return local && local === norm;
  });
}

export function parseInputEmailList(raw: string): string[] {
  const tokens = raw
    .split(/[,;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    const angleMatch = tok.match(/<([^<>\s]+@[^<>\s]+)>/);
    const candidate = (angleMatch ? angleMatch[1] : tok).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) continue;
    const key = candidate.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      emails.push(candidate);
    }
  }
  return emails;
}

export const ChatAttachmentBubble: React.FC<{
  token: string;
  att: ChatAttachmentMeta;
  isSelf: boolean;
}> = ({ token, att, isSelf }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const resourceName = att.attachmentDataRef?.resourceName || '';
  const isImage = (att.contentType || '').startsWith('image/');
  const filename = att.contentName || 'allegato';

  useEffect(() => {
    if (!resourceName || !isImage) return;
    let active = true;
    let createdUrl = '';
    setLoading(true);
    fetchChatMediaBlob(token, resourceName)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        // ignore preview failure
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [token, resourceName, isImage]);

  const handleDownload = async () => {
    try {
      if (objectUrl) {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      if (resourceName) {
        const blob = await fetchChatMediaBlob(token, resourceName);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else if (att.downloadUri) {
        const a = document.createElement('a');
        a.href = att.downloadUri;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch {
      // ignore
    }
  };

  if (isImage) {
    return (
      <div className="mt-2 overflow-hidden rounded-lg border border-black/10 bg-white/95 dark:border-white/10 dark:bg-slate-950">
        {objectUrl ? (
          <img
            src={objectUrl}
            alt={filename}
            onClick={handleDownload}
            className="max-h-60 w-auto cursor-pointer rounded-md object-contain p-1"
            title="Fai clic per scaricare"
          />
        ) : loading ? (
          <div className="flex h-24 w-44 items-center justify-center text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200"
          >
            <ImageIcon className="h-4 w-4" />
            <span className="truncate">{filename}</span>
            <Download className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      className={`mt-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
        isSelf
          ? 'border-white/25 bg-white/15 text-white hover:bg-white/25'
          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200'
      }`}
    >
      <FileText className="h-3.5 w-3.5 shrink-0" />
      <span className="max-w-[200px] truncate">{filename}</span>
      <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
    </button>
  );
};
