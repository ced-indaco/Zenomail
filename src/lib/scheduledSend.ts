import { ComposePayload } from './gmailApi';

export interface ScheduledEmailJob {
  id: string;
  userEmail: string;
  draftId: string;
  to: string;
  subject: string;
  scheduledAt: number;
  createdAt: number;
  payload: ComposePayload;
}

function storageKey(email: string): string {
  return `zeno_scheduled_sends_v1:${email.trim().toLowerCase()}`;
}

export function loadScheduledSends(email: string): ScheduledEmailJob[] {
  const clean = email.trim().toLowerCase();
  if (!clean) return [];
  try {
    const raw = localStorage.getItem(storageKey(clean));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ScheduledEmailJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === 'string' && typeof j.scheduledAt === 'number')
      .sort((a, b) => a.scheduledAt - b.scheduledAt);
  } catch {
    return [];
  }
}

function persistScheduledSends(email: string, jobs: ScheduledEmailJob[]): void {
  const clean = email.trim().toLowerCase();
  if (!clean) return;
  try {
    localStorage.setItem(storageKey(clean), JSON.stringify(jobs));
  } catch {
    // ignore storage quota errors
  }
}

export function addScheduledSend(email: string, job: ScheduledEmailJob): ScheduledEmailJob[] {
  const existing = loadScheduledSends(email).filter((j) => j.id !== job.id);
  const next = [...existing, job].sort((a, b) => a.scheduledAt - b.scheduledAt);
  persistScheduledSends(email, next);
  return next;
}

export function removeScheduledSend(email: string, jobId: string): ScheduledEmailJob[] {
  const next = loadScheduledSends(email).filter((j) => j.id !== jobId);
  persistScheduledSends(email, next);
  return next;
}

export function getDueScheduledSends(email: string, now = Date.now()): ScheduledEmailJob[] {
  return loadScheduledSends(email).filter((j) => j.scheduledAt <= now);
}
