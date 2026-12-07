import { getThread, ThreadSummary } from './gmailApi';

export type FollowUpStatus = 'waiting' | 'due' | 'replied' | 'dismissed';

export interface FollowUpItem {
  id: string;
  userEmail: string;
  threadId: string;
  sentMessageId?: string;
  to: string;
  subject: string;
  snippet?: string;
  sentAt: number;
  remindAt: number;
  status: FollowUpStatus;
  repliedAt?: number;
  repliedFrom?: string;
  notifiedDue?: boolean;
  createdAt: number;
}

export interface FollowUpPreset {
  id: string;
  label: string;
  shortLabel: string;
  days: number;
  remindAt: number;
}

const STORAGE_KEY = 'zeno_followups_v1';

function readAllFollowUps(): FollowUpItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FollowUpItem[]) : [];
  } catch {
    return [];
  }
}

function writeAllFollowUps(items: FollowUpItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function loadFollowUps(userEmail: string): FollowUpItem[] {
  const clean = userEmail.trim().toLowerCase();
  if (!clean) return [];
  const now = Date.now();
  return readAllFollowUps()
    .filter((item) => item.userEmail === clean && item.status !== 'dismissed')
    .map((item) => {
      if (item.status === 'waiting' && item.remindAt <= now) {
        return { ...item, status: 'due' as const };
      }
      return item;
    })
    .sort((a, b) => {
      const rank = (s: FollowUpStatus) => (s === 'due' ? 0 : s === 'waiting' ? 1 : 2);
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return a.remindAt - b.remindAt;
    });
}

export function saveFollowUp(userEmail: string, item: FollowUpItem): void {
  const clean = userEmail.trim().toLowerCase();
  if (!clean) return;
  const normalized: FollowUpItem = { ...item, userEmail: clean };
  const existing = readAllFollowUps().filter(
    (entry) =>
      !(
        entry.userEmail === clean &&
        (entry.id === normalized.id || entry.threadId === normalized.threadId)
      )
  );
  existing.push(normalized);
  writeAllFollowUps(existing);
}

export function updateFollowUp(
  userEmail: string,
  idOrThreadId: string,
  patch: Partial<FollowUpItem>
): void {
  const clean = userEmail.trim().toLowerCase();
  if (!clean) return;
  const next = readAllFollowUps().map((entry) => {
    if (
      entry.userEmail === clean &&
      (entry.id === idOrThreadId || entry.threadId === idOrThreadId)
    ) {
      return { ...entry, ...patch };
    }
    return entry;
  });
  writeAllFollowUps(next);
}

export function removeFollowUp(userEmail: string, idOrThreadId: string): void {
  const clean = userEmail.trim().toLowerCase();
  if (!clean) return;
  const next = readAllFollowUps().filter(
    (entry) =>
      !(
        entry.userEmail === clean &&
        (entry.id === idOrThreadId || entry.threadId === idOrThreadId)
      )
  );
  writeAllFollowUps(next);
}

export function getFollowUpPresets(now = new Date()): FollowUpPreset[] {
  const makeTarget = (days: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(9, 0, 0, 0);
    if (d.getTime() <= now.getTime() + 60 * 60 * 1000) {
      return now.getTime() + days * 24 * 60 * 60 * 1000;
    }
    return d.getTime();
  };

  return [
    { id: '1d', label: 'Tra 24 ore (domani 09:00)', shortLabel: '1g', days: 1, remindAt: makeTarget(1) },
    { id: '2d', label: 'Tra 2 giorni', shortLabel: '2g', days: 2, remindAt: makeTarget(2) },
    { id: '3d', label: 'Tra 3 giorni', shortLabel: '3g', days: 3, remindAt: makeTarget(3) },
    { id: '5d', label: 'Tra 5 giorni', shortLabel: '5g', days: 5, remindAt: makeTarget(5) },
    { id: '7d', label: 'Tra 1 settimana', shortLabel: '7g', days: 7, remindAt: makeTarget(7) },
  ];
}

export function extractThreadReplySince(
  thread: ThreadSummary,
  selfEmail: string,
  sentAt: number,
  sentMessageId?: string
): { replied: boolean; repliedAt?: number; repliedFrom?: string } {
  const cleanSelf = selfEmail.trim().toLowerCase();
  const messages = thread.messages && thread.messages.length > 0 ? thread.messages : [thread.lastMessage];

  for (const msg of messages) {
    if (!msg) continue;
    if (sentMessageId && msg.id === sentMessageId) continue;
    const sender = (msg.fromEmail || '').trim().toLowerCase();
    const isOtherPerson = sender !== '' && sender !== cleanSelf;
    // Allow 5s skew against local clock vs Gmail internalDate
    if (isOtherPerson && msg.internalDate >= sentAt - 5_000) {
      return {
        replied: true,
        repliedAt: msg.internalDate,
        repliedFrom: msg.fromName || msg.fromEmail,
      };
    }
  }
  return { replied: false };
}

export async function syncFollowUpsWithGmail(
  token: string,
  userEmail: string
): Promise<{
  items: FollowUpItem[];
  newlyDue: FollowUpItem[];
  newlyReplied: FollowUpItem[];
}> {
  const clean = userEmail.trim().toLowerCase();
  const current = loadFollowUps(clean);
  const active = current.filter((i) => i.status === 'waiting' || i.status === 'due');
  const newlyDue: FollowUpItem[] = [];
  const newlyReplied: FollowUpItem[] = [];

  if (active.length === 0) {
    return { items: current, newlyDue, newlyReplied };
  }

  const now = Date.now();
  // Check up to 15 active tracked threads per sync cycle to keep quota light
  for (const item of active.slice(0, 15)) {
    if (!item.threadId) continue;
    try {
      const thread = await getThread(token, item.threadId);
      const replyInfo = extractThreadReplySince(thread, clean, item.sentAt, item.sentMessageId);
      if (replyInfo.replied) {
        const updated: Partial<FollowUpItem> = {
          status: 'replied',
          repliedAt: replyInfo.repliedAt || now,
          repliedFrom: replyInfo.repliedFrom || item.to,
        };
        updateFollowUp(clean, item.id, updated);
        newlyReplied.push({ ...item, ...updated });
      } else if (item.remindAt <= now && (!item.notifiedDue || item.status === 'waiting')) {
        const updated: Partial<FollowUpItem> = {
          status: 'due',
          notifiedDue: true,
        };
        updateFollowUp(clean, item.id, updated);
        if (!item.notifiedDue) {
          newlyDue.push({ ...item, ...updated });
        }
      }
    } catch (err) {
      // Let auth error bubble so caller triggers session refresh
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        throw err;
      }
      // If thread was deleted or unreachable, check deadline locally
      if (item.remindAt <= now && !item.notifiedDue) {
        updateFollowUp(clean, item.id, { status: 'due', notifiedDue: true });
        newlyDue.push({ ...item, status: 'due', notifiedDue: true });
      }
    }
  }

  return {
    items: loadFollowUps(clean),
    newlyDue,
    newlyReplied,
  };
}

export interface ForgottenAttachmentDetection {
  detected: boolean;
  matchedPhrase: string;
}

const NEGATION_RE =
  /\b(senza\s+(?:alcun\s+|nessun\s+)?allegat[oaie]|nessun\s+allegato|non\s+allego|non\s+(?:è|sono)\s+allegat[oaie]|without\s+attachment)\b/i;

const ATTACHMENT_CUE_RE =
  /\b(in\s+allegato|ti\s+allego|vi\s+allego|le\s+allego|allego|allegat[oaie]\s+(?:alla|a\s+questa|trovi|trovate|qui|file|pdf|documento|fattura|preventivo)|ved[ia]\s+(?:l['’]?\s*)?allegat[oaie]|trov[ia]\s+(?:in\s+)?allegato|invio\s+in\s+allegato|si\s+allega|attached\s+(?:please\s+find|is|are|here)|please\s+find\s+attached|see\s+attached|i(?:'ve|\s+have)?\s+attached)\b/i;

export function detectForgottenAttachment(
  subject: string,
  userWrittenText: string,
  attachmentsCount: number
): ForgottenAttachmentDetection {
  if (attachmentsCount > 0) {
    return { detected: false, matchedPhrase: '' };
  }
  const combined = `${subject || ''}\n${userWrittenText || ''}`.replace(/\s+/g, ' ').trim();
  if (!combined) {
    return { detected: false, matchedPhrase: '' };
  }
  if (NEGATION_RE.test(combined)) {
    // Remove negated segments before checking positive cues
    const withoutNegation = combined.replace(new RegExp(NEGATION_RE.source, 'gi'), ' ');
    const match = withoutNegation.match(ATTACHMENT_CUE_RE);
    return match ? { detected: true, matchedPhrase: match[0] } : { detected: false, matchedPhrase: '' };
  }
  const match = combined.match(ATTACHMENT_CUE_RE);
  return match ? { detected: true, matchedPhrase: match[0] } : { detected: false, matchedPhrase: '' };
}
