import { createLabel, listLabels } from './gmailApi';

export interface SnoozedEmailItem {
  threadId: string;
  userEmail: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  snippet: string;
  wakeAt: number;
  snoozedAt: number;
  gmailLabelId?: string;
}

export interface SnoozePresetOption {
  id: string;
  label: string;
  sublabel: string;
  wakeAt: number;
}

const STORAGE_KEY = 'zeno_snoozed_emails_v1';
export const SNOOZE_LABEL_NAME = 'Zeno/Posticipate';

const cachedSnoozeLabelIds = new Map<string, string>();

function readAllSnoozes(): SnoozedEmailItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SnoozedEmailItem[]) : [];
  } catch {
    return [];
  }
}

function writeAllSnoozes(items: SnoozedEmailItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

export function loadSnoozedEmails(userEmail: string): SnoozedEmailItem[] {
  const clean = userEmail.trim().toLowerCase();
  return readAllSnoozes()
    .filter((item) => item.userEmail === clean)
    .sort((a, b) => a.wakeAt - b.wakeAt);
}

export function saveSnoozedEmail(userEmail: string, item: SnoozedEmailItem): void {
  const clean = userEmail.trim().toLowerCase();
  const normalized: SnoozedEmailItem = { ...item, userEmail: clean };
  const existing = readAllSnoozes().filter(
    (entry) => !(entry.userEmail === clean && entry.threadId === normalized.threadId)
  );
  existing.push(normalized);
  writeAllSnoozes(existing);
}

export function removeSnoozedEmail(userEmail: string, threadId: string): void {
  const clean = userEmail.trim().toLowerCase();
  const existing = readAllSnoozes().filter(
    (entry) => !(entry.userEmail === clean && entry.threadId === threadId)
  );
  writeAllSnoozes(existing);
}

export function getDueSnoozedEmails(userEmail: string, now = Date.now()): SnoozedEmailItem[] {
  const clean = userEmail.trim().toLowerCase();
  return readAllSnoozes().filter((entry) => entry.userEmail === clean && entry.wakeAt <= now);
}

export function getSnoozePresets(now = new Date()): SnoozePresetOption[] {
  const options: SnoozePresetOption[] = [];

  if (now.getHours() < 17) {
    const laterToday = new Date(now);
    laterToday.setHours(18, 0, 0, 0);
    options.push({
      id: 'later-today',
      label: 'Più tardi oggi',
      sublabel: 'Oggi · 18:00',
      wakeAt: laterToday.getTime(),
    });
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 30, 0, 0);
  options.push({
    id: 'tomorrow',
    label: 'Domani mattina',
    sublabel: `${tomorrow.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} · 08:30`,
    wakeAt: tomorrow.getTime(),
  });

  // Saturday 09:00
  const day = now.getDay();
  const daysUntilSat = day === 6 ? 7 : (6 - day + 7) % 7;
  const weekend = new Date(now);
  weekend.setDate(weekend.getDate() + daysUntilSat);
  weekend.setHours(9, 0, 0, 0);
  options.push({
    id: 'weekend',
    label: 'Questo weekend',
    sublabel: `${weekend.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} · 09:00`,
    wakeAt: weekend.getTime(),
  });

  // Next Monday 08:30
  const daysUntilMon = day === 1 ? 7 : (8 - day) % 7 || 7;
  const monday = new Date(now);
  monday.setDate(monday.getDate() + daysUntilMon);
  monday.setHours(8, 30, 0, 0);
  options.push({
    id: 'next-week',
    label: 'Prossima settimana',
    sublabel: `${monday.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} · 08:30`,
    wakeAt: monday.getTime(),
  });

  return options;
}

export async function ensureSnoozedLabelId(
  token: string,
  userEmail: string
): Promise<string | undefined> {
  const cacheKey = `${userEmail.trim().toLowerCase()}:${SNOOZE_LABEL_NAME}`;
  const cached = cachedSnoozeLabelIds.get(cacheKey);
  if (cached) return cached;

  try {
    const labels = await listLabels(token);
    const existing = labels.find(
      (l) => l.name.toLowerCase() === SNOOZE_LABEL_NAME.toLowerCase()
    );
    if (existing) {
      cachedSnoozeLabelIds.set(cacheKey, existing.id);
      return existing.id;
    }
    const created = await createLabel(token, SNOOZE_LABEL_NAME, {
      backgroundColor: '#f2c960',
      textColor: '#000000',
    });
    if (created?.id) {
      cachedSnoozeLabelIds.set(cacheKey, created.id);
      return created.id;
    }
  } catch {
    // Non-fatal: local snooze still works cleanly even without Gmail label creation
  }
  return undefined;
}
