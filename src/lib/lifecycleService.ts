import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
  type WriteBatch,
} from 'firebase/firestore';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, db } from './workspaceAuth';
import {
  commitRestWrites,
  getDocumentRest,
  REST_SERVER_TIMESTAMP,
  restIncrement,
  runQueryRest,
  type RestWriteOp,
} from './firestoreRest';
import {
  emailToPresenceId,
  handleFirestoreError,
  isFirestoreQuotaError,
  normalizeEmailKey,
  OperationType,
} from './presenceService';
import { getThread, type ThreadSummary } from './gmailApi';
import { extractThreadReplySince } from './followUpService';
import { askGeminiAssist } from './geminiClient';

const LIFECYCLES_COLLECTION = 'zeno_lifecycles';
const TEMPLATES_COLLECTION = 'zeno_lifecycle_templates';
const LIFECYCLES_MUTATED_EVENT = 'zeno:lifecycles-mutated';
const TEMPLATES_MUTATED_EVENT = 'zeno:lifecycle-templates-mutated';

export const LIFECYCLE_COLORS = [
  'slate',
  'blue',
  'indigo',
  'violet',
  'amber',
  'emerald',
  'rose',
  'teal',
] as const;

export type LifecycleColorKey = (typeof LIFECYCLE_COLORS)[number];

export const LIFECYCLE_ICONS = [
  'briefcase',
  'headset',
  'receipt',
  'truck',
  'user_check',
  'layers',
  'file_text',
  'wrench',
  'shield',
] as const;

export type LifecycleIconKey = (typeof LIFECYCLE_ICONS)[number];

export type LifecyclePriority = 'bassa' | 'normale' | 'alta' | 'urgente';
export type LifecycleReplyStatus = 'none' | 'waiting' | 'replied' | 'overdue';
export type LifecycleEventKind =
  | 'created'
  | 'stage_change'
  | 'task_created'
  | 'drive_linked'
  | 'outbound_sent'
  | 'reply_received'
  | 'note'
  | 'closed'
  | 'reopened';

export interface LifecycleStageDef {
  id: string;
  label: string;
  description: string;
  color: LifecycleColorKey;
  monitorsReply: boolean;
  autoOnOutbound: boolean;
  isTerminal: boolean;
}

export interface ZenoLifecycleTemplate {
  /** Logical identifier referenced by cases (e.g. "offerta" or custom Firestore doc id). */
  id: string;
  /** Backing Firestore document id when customized or custom-created. */
  firestoreDocId?: string;
  isBuiltIn: boolean;
  isCustomized?: boolean;
  name: string;
  description: string;
  iconKey: LifecycleIconKey;
  accentColor: LifecycleColorKey;
  keywords: string[];
  defaultTaskPrefix: string;
  defaultFollowUpDays: number;
  outcomeOptions: string[];
  stages: LifecycleStageDef[];
}

export interface ZenoEmailLifecycle {
  id: string;
  gmailThreadId: string;
  subject: string;
  counterpartyName: string;
  counterpartyEmail: string;
  snippet: string;
  templateId: string;
  templateName: string;
  stageId: string;
  stageLabel: string;
  stageIndex: number;
  stageColor: LifecycleColorKey;
  isClosed: boolean;
  outcome: string;
  priority: LifecyclePriority;
  projectRef: string;
  estimatedValue: string;
  driveFileId: string;
  driveFileName: string;
  driveFileUrl: string;
  linkedTaskId: string;
  linkedTaskTitle: string;
  suggestedAction: string;
  notes: string;
  dueAtMs: number;
  monitorsReply: boolean;
  replyStatus: LifecycleReplyStatus;
  lastOutboundAtMs: number;
  lastInboundAtMs: number;
  stageEnteredAtMs: number;
  historyCount: number;
  ownerUid: string;
  ownerEmail: string;
  ownerEmailHash: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoLifecycleEvent {
  id: string;
  caseId: string;
  ownerUid: string;
  kind: LifecycleEventKind;
  title: string;
  detail: string;
  fromStageLabel: string;
  toStageLabel: string;
  createdAtMs: number;
}

export interface LifecycleClassification {
  template: ZenoLifecycleTemplate;
  confidence: 'alta' | 'media' | 'bassa';
  score: number;
  matchedKeywords: string[];
  suggestedStageIndex: number;
  suggestedAction: string;
  detectedRef: string;
  detectedValue: string;
  suggestedPriority: LifecyclePriority;
  suggestedDueAtMs: number;
}

export const LIFECYCLE_COLOR_STYLES: Record<
  LifecycleColorKey,
  {
    label: string;
    hex: string;
    dot: string;
    bar: string;
    softBg: string;
    softText: string;
    softBorder: string;
  }
> = {
  slate: {
    label: 'Ardesia',
    hex: '#64748b',
    dot: 'bg-slate-500',
    bar: 'bg-slate-400 dark:bg-slate-500',
    softBg: 'bg-slate-100 dark:bg-slate-800/80',
    softText: 'text-slate-700 dark:text-slate-200',
    softBorder: 'border-slate-300/80 dark:border-slate-700',
  },
  blue: {
    label: 'Blu',
    hex: '#0284c7',
    dot: 'bg-sky-600',
    bar: 'bg-sky-600 dark:bg-sky-500',
    softBg: 'bg-sky-50 dark:bg-sky-950/45',
    softText: 'text-sky-800 dark:text-sky-300',
    softBorder: 'border-sky-200 dark:border-sky-800/80',
  },
  indigo: {
    label: 'Indaco',
    hex: '#4f46e5',
    dot: 'bg-indigo-600',
    bar: 'bg-indigo-600 dark:bg-indigo-500',
    softBg: 'bg-indigo-50 dark:bg-indigo-950/45',
    softText: 'text-indigo-800 dark:text-indigo-300',
    softBorder: 'border-indigo-200 dark:border-indigo-800/80',
  },
  violet: {
    label: 'Viola',
    hex: '#7c3aed',
    dot: 'bg-violet-600',
    bar: 'bg-violet-600 dark:bg-violet-500',
    softBg: 'bg-violet-50 dark:bg-violet-950/45',
    softText: 'text-violet-800 dark:text-violet-300',
    softBorder: 'border-violet-200 dark:border-violet-800/80',
  },
  amber: {
    label: 'Ambra',
    hex: '#d97706',
    dot: 'bg-amber-500',
    bar: 'bg-amber-500 dark:bg-amber-400',
    softBg: 'bg-amber-50 dark:bg-amber-950/45',
    softText: 'text-amber-800 dark:text-amber-300',
    softBorder: 'border-amber-200 dark:border-amber-800/80',
  },
  emerald: {
    label: 'Smeraldo',
    hex: '#059669',
    dot: 'bg-emerald-600',
    bar: 'bg-emerald-600 dark:bg-emerald-500',
    softBg: 'bg-emerald-50 dark:bg-emerald-950/45',
    softText: 'text-emerald-800 dark:text-emerald-300',
    softBorder: 'border-emerald-200 dark:border-emerald-800/80',
  },
  rose: {
    label: 'Rosso',
    hex: '#e11d48',
    dot: 'bg-rose-600',
    bar: 'bg-rose-600 dark:bg-rose-500',
    softBg: 'bg-rose-50 dark:bg-rose-950/45',
    softText: 'text-rose-800 dark:text-rose-300',
    softBorder: 'border-rose-200 dark:border-rose-800/80',
  },
  teal: {
    label: 'Ottanio',
    hex: '#0d9488',
    dot: 'bg-teal-600',
    bar: 'bg-teal-600 dark:bg-teal-500',
    softBg: 'bg-teal-50 dark:bg-teal-950/45',
    softText: 'text-teal-800 dark:text-teal-300',
    softBorder: 'border-teal-200 dark:border-teal-800/80',
  },
};

export const LIFECYCLE_PRIORITY_META: Record<
  LifecyclePriority,
  { label: string; dot: string; text: string }
> = {
  bassa: { label: 'Bassa', dot: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-400' },
  normale: { label: 'Normale', dot: 'bg-sky-500', text: 'text-slate-700 dark:text-slate-300' },
  alta: { label: 'Alta', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' },
  urgente: { label: 'Urgente', dot: 'bg-rose-600', text: 'text-rose-700 dark:text-rose-300' },
};

export const DEFAULT_LIFECYCLE_TEMPLATES: ZenoLifecycleTemplate[] = [
  {
    id: 'offerta',
    isBuiltIn: true,
    name: 'Offerta / Preventivo',
    description: 'Dalla richiesta commerciale fino a elaborazione, invio, attesa risposta ed esito trattativa.',
    iconKey: 'briefcase',
    accentColor: 'blue',
    keywords: [
      'preventivo',
      'preventivi',
      'offerta',
      'quotazione',
      'listino',
      'fornitura',
      'proposta commerciale',
      'rfq',
      'quote',
      'quotation',
      'gara',
      'stima costi',
      'prezzo',
      'rinnovo contratto',
    ],
    defaultTaskPrefix: 'Preparare offerta',
    defaultFollowUpDays: 4,
    outcomeOptions: ['Accettata', 'Rifiutata', 'Chiusa senza esito'],
    stages: [
      {
        id: 'nuova',
        label: 'Nuova',
        description: 'Richiesta ricevuta via email da prendere in visione.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'da_elaborare',
        label: 'Da elaborare',
        description: 'Richiesta riconosciuta con attività proposta da pianificare.',
        color: 'amber',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'in_lavorazione',
        label: 'In lavorazione',
        description: 'Collegata a un progetto, codice preventivo o documento Drive.',
        color: 'blue',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'inviata',
        label: 'Inviata',
        description: 'Offerta trasmessa al cliente.',
        color: 'indigo',
        monitorsReply: true,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'in_attesa',
        label: 'In attesa',
        description: 'Zeno monitora automaticamente la risposta del cliente.',
        color: 'violet',
        monitorsReply: true,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'conclusa',
        label: 'Conclusa',
        description: 'Il cliente accetta, rifiuta oppure la trattativa viene chiusa.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  },
  {
    id: 'assistenza',
    isBuiltIn: true,
    name: 'Assistenza',
    description: 'Gestione segnalazioni, guasti, reclami e richieste di supporto fino alla risoluzione.',
    iconKey: 'headset',
    accentColor: 'rose',
    keywords: [
      'assistenza',
      'supporto',
      'guasto',
      'problema',
      'errore',
      'bloccato',
      'non funziona',
      'reclamo',
      'ticket',
      'anomalia',
      'segnalazione',
      'intervento tecnico',
      'bug',
      'helpdesk',
    ],
    defaultTaskPrefix: 'Verificare segnalazione',
    defaultFollowUpDays: 2,
    outcomeOptions: ['Risolta', 'Non riproducibile', 'Chiusa'],
    stages: [
      {
        id: 'nuova',
        label: 'Nuova',
        description: 'Segnalazione ricevuta.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'da_analizzare',
        label: 'Da analizzare',
        description: 'Verifica tecnica iniziale e riproduzione.',
        color: 'amber',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'in_carico',
        label: 'In carico',
        description: 'Intervento o soluzione in preparazione.',
        color: 'blue',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'attesa_riscontro',
        label: 'Attesa riscontro',
        description: 'In attesa di conferma o dettagli dal richiedente.',
        color: 'violet',
        monitorsReply: true,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'risolta',
        label: 'Risolta',
        description: 'Richiesta conclusa e confermata.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  },
  {
    id: 'fattura',
    isBuiltIn: true,
    name: 'Fattura',
    description: 'Controllo amministrativo, approvazione, messa in pagamento e saldo documenti fiscali.',
    iconKey: 'receipt',
    accentColor: 'teal',
    keywords: [
      'fattura',
      'fatture',
      'nota di credito',
      'pagamento',
      'bonifico',
      'iban',
      'sollecito',
      'scadenza pagamento',
      'invoice',
      'proforma',
      'pro-forma',
      'quietanza',
      'estratto conto',
    ],
    defaultTaskPrefix: 'Verificare fattura',
    defaultFollowUpDays: 5,
    outcomeOptions: ['Saldata', 'Contestata', 'Annullata / Stornata'],
    stages: [
      {
        id: 'ricevuta',
        label: 'Ricevuta',
        description: 'Documento amministrativo pervenuto.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'da_verificare',
        label: 'Da verificare',
        description: 'Controllo importi, ordine e dati fiscali.',
        color: 'amber',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'approvata',
        label: 'Approvata',
        description: 'Validata per la contabilizzazione.',
        color: 'blue',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'in_pagamento',
        label: 'In pagamento',
        description: 'In attesa disposizione o conferma incasso.',
        color: 'indigo',
        monitorsReply: true,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'saldata',
        label: 'Saldata',
        description: 'Ciclo amministrativo completato.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  },
  {
    id: 'consegna',
    isBuiltIn: true,
    name: 'Consegna / Ordine',
    description: 'Tracciamento ordini, preparazione merce, spedizioni, corrieri ed esito consegna.',
    iconKey: 'truck',
    accentColor: 'amber',
    keywords: [
      'consegna',
      'spedizione',
      'corriere',
      'tracking',
      'ddt',
      'bolla',
      'ordine',
      'ritiro merce',
      'magazzino',
      'collo',
      'bancale',
      'tracking number',
      'shipment',
      'delivery',
    ],
    defaultTaskPrefix: 'Monitorare consegna',
    defaultFollowUpDays: 3,
    outcomeOptions: ['Consegnata', 'Reso / Contestazione', 'Annullata'],
    stages: [
      {
        id: 'ricevuto',
        label: 'Ordine ricevuto',
        description: 'Richiesta ordine o avviso spedizione ricevuto.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'preparazione',
        label: 'In preparazione',
        description: 'Allestimento merce o emissione DDT.',
        color: 'amber',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'spedita',
        label: 'Spedita',
        description: 'Affidata al corriere con avviso inviato.',
        color: 'blue',
        monitorsReply: false,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'in_transito',
        label: 'In transito',
        description: 'Monitoraggio conferma ricezione o anomalie.',
        color: 'violet',
        monitorsReply: true,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'consegnata',
        label: 'Consegnata',
        description: 'Merce consegnata correttamente.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  },
  {
    id: 'candidatura',
    isBuiltIn: true,
    name: 'Candidatura',
    description: 'Selezione del personale: ricezione CV, screening, colloquio, proposta e chiusura.',
    iconKey: 'user_check',
    accentColor: 'violet',
    keywords: [
      'candidatura',
      'curriculum',
      'curriculum vitae',
      'posizione aperta',
      'colloquio',
      'recruiting',
      'assunzione',
      'lavora con noi',
      'selezione personale',
      'stage',
      'tirocinio',
      'cv',
    ],
    defaultTaskPrefix: 'Valutare candidatura',
    defaultFollowUpDays: 5,
    outcomeOptions: ['Assunto / Accettata', 'In archivio talent', 'Non idonea / Rifiutata'],
    stages: [
      {
        id: 'ricevuta',
        label: 'Ricevuta',
        description: 'Candidatura pervenuta.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'screening',
        label: 'Screening CV',
        description: 'Valutazione profilo ed esperienza.',
        color: 'amber',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'colloquio',
        label: 'Colloquio',
        description: 'Incontro conoscitivo o tecnico pianificato.',
        color: 'blue',
        monitorsReply: true,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'proposta',
        label: 'Proposta inviata',
        description: 'Offerta inviata in attesa di conferma.',
        color: 'indigo',
        monitorsReply: true,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'conclusa',
        label: 'Conclusa',
        description: 'Iter di selezione chiuso.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  },
];

const BUILTIN_ID_SET = new Set(DEFAULT_LIFECYCLE_TEMPLATES.map((t) => t.id));
const COLOR_SET = new Set<string>(LIFECYCLE_COLORS);
const ICON_SET = new Set<string>(LIFECYCLE_ICONS);
const PRIORITY_SET = new Set<string>(['bassa', 'normale', 'alta', 'urgente']);
const REPLY_STATUS_SET = new Set<string>(['none', 'waiting', 'replied', 'overdue']);
const EVENT_KIND_SET = new Set<string>([
  'created',
  'stage_change',
  'task_created',
  'drive_linked',
  'outbound_sent',
  'reply_received',
  'note',
  'closed',
  'reopened',
]);

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(timeoutMessage)), ms);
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

const SDK_WRITE_TIMEOUT_ERR = 'SDK_WRITE_TIMEOUT';

async function commitBatchWithFallback(
  buildBatch: () => WriteBatch,
  restOps: RestWriteOp[],
  path: string,
  eventName: string,
  timeoutMessage: string
): Promise<void> {
  try {
    try {
      await withTimeout(buildBatch().commit(), 7000, SDK_WRITE_TIMEOUT_ERR);
    } catch (sdkErr) {
      if (sdkErr instanceof Error && sdkErr.message === SDK_WRITE_TIMEOUT_ERR) {
        await commitRestWrites(restOps, 15000, timeoutMessage);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(eventName));
        }
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number' && Number.isFinite(ts)) return Math.max(0, Math.round(ts));
  if (
    ts &&
    typeof ts === 'object' &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return Math.max(0, Math.round((ts as { toMillis: () => number }).toMillis()));
  }
  return Date.now();
}

function toNonNegInt(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.round(val));
  }
  return Math.max(0, Math.round(fallback));
}

function sanitizeDocId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length >= 3 ? cleaned : `${prefix}_${Date.now()}`;
}

export function sanitizeStageId(raw: string, fallbackIndex: number): string {
  const normalized = (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return normalized || `fase_${fallbackIndex + 1}`;
}

function clampText(raw: string, maxLen: number, fallback = ''): string {
  const trimmed = (raw || '').trim();
  return (trimmed || fallback).slice(0, maxLen);
}

function normalizeSearchText(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function asColor(raw: unknown, fallback: LifecycleColorKey = 'slate'): LifecycleColorKey {
  const str = String(raw || '');
  return COLOR_SET.has(str) ? (str as LifecycleColorKey) : fallback;
}

function asIcon(raw: unknown, fallback: LifecycleIconKey = 'layers'): LifecycleIconKey {
  const str = String(raw || '');
  return ICON_SET.has(str) ? (str as LifecycleIconKey) : fallback;
}

function asPriority(raw: unknown): LifecyclePriority {
  const str = String(raw || 'normale');
  return PRIORITY_SET.has(str) ? (str as LifecyclePriority) : 'normale';
}

function asReplyStatus(raw: unknown): LifecycleReplyStatus {
  const str = String(raw || 'none');
  return REPLY_STATUS_SET.has(str) ? (str as LifecycleReplyStatus) : 'none';
}

function asEventKind(raw: unknown): LifecycleEventKind {
  const str = String(raw || 'note');
  return EVENT_KIND_SET.has(str) ? (str as LifecycleEventKind) : 'note';
}

function requireVerifiedUser(): { uid: string; email: string } {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Sessione Firebase non verificata: effettua nuovamente l’accesso.');
  }
  return {
    uid: user.uid.slice(0, 128),
    email: normalizeEmailKey(user.email).slice(0, 254),
  };
}

export function buildLifecycleDocId(ownerEmailHash: string, gmailThreadId: string): string {
  return sanitizeDocId(`lc_${ownerEmailHash.slice(0, 12)}_${gmailThreadId}`, 'lc');
}

function buildBuiltInOverrideDocId(ownerEmailHash: string, builtInId: string): string {
  return sanitizeDocId(`ov_${ownerEmailHash.slice(0, 12)}_${builtInId}`, 'ov');
}

function extractBuiltInIdFromOverrideDocId(docId: string, ownerEmailHash: string): string | null {
  const prefix = `ov_${ownerEmailHash.slice(0, 12)}_`;
  if (!docId.startsWith(prefix)) return null;
  const candidate = docId.slice(prefix.length);
  return BUILTIN_ID_SET.has(candidate) ? candidate : null;
}

function makeEventId(prefix: string): string {
  return sanitizeDocId(`${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, prefix);
}

export function addBusinessDaysAtNine(days: number, fromMs = Date.now()): number {
  const d = new Date(fromMs);
  let remaining = Math.max(1, Math.min(60, Math.round(days)));
  while (remaining > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

export function formatDaysInStage(enteredAtMs: number, nowMs = Date.now()): string {
  const diffMs = Math.max(0, nowMs - enteredAtMs);
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 1) return 'ora';
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}g`;
}

export function formatShortDueDate(dueAtMs: number): string {
  if (!dueAtMs || dueAtMs <= 0) return '';
  return new Date(dueAtMs).toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'short',
  });
}

function mapTemplateDoc(
  docId: string,
  data: Record<string, unknown>,
  ownerEmailHash: string
): ZenoLifecycleTemplate | null {
  const rawStages = Array.isArray(data.stages) ? data.stages : [];
  const usedIds = new Set<string>();
  const stages: LifecycleStageDef[] = rawStages
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 10)
    .map((s, idx) => {
      let sid = sanitizeStageId(String(s.id || s.label || ''), idx);
      while (usedIds.has(sid)) {
        sid = `${sid.slice(0, 34)}_${idx + 1}`;
      }
      usedIds.add(sid);
      return {
        id: sid,
        label: clampText(String(s.label || ''), 40, `Fase ${idx + 1}`),
        description: clampText(String(s.description || ''), 140),
        color: asColor(s.color, idx === rawStages.length - 1 ? 'emerald' : 'blue'),
        monitorsReply: Boolean(s.monitorsReply),
        autoOnOutbound: Boolean(s.autoOnOutbound),
        isTerminal: Boolean(s.isTerminal),
      };
    });

  if (stages.length < 2) return null;

  const builtInId = extractBuiltInIdFromOverrideDocId(docId, ownerEmailHash);
  const keywords = Array.isArray(data.keywords)
    ? data.keywords
        .map((k) => clampText(String(k || '').toLowerCase(), 48))
        .filter(Boolean)
        .slice(0, 25)
    : [];
  const outcomes = Array.isArray(data.outcomeOptions)
    ? data.outcomeOptions
        .map((o) => clampText(String(o || ''), 40))
        .filter(Boolean)
        .slice(0, 8)
    : [];

  return {
    id: builtInId || docId,
    firestoreDocId: docId,
    isBuiltIn: Boolean(builtInId),
    isCustomized: Boolean(builtInId),
    name: clampText(String(data.name || ''), 80, 'Ciclo personalizzato'),
    description: clampText(String(data.description || ''), 240),
    iconKey: asIcon(data.iconKey, 'layers'),
    accentColor: asColor(data.accentColor, 'blue'),
    keywords,
    defaultTaskPrefix: clampText(String(data.defaultTaskPrefix || ''), 80, 'Gestire'),
    defaultFollowUpDays: Math.max(1, Math.min(60, toNonNegInt(data.defaultFollowUpDays, 3))),
    outcomeOptions: outcomes.length > 0 ? outcomes : ['Conclusa'],
    stages,
  };
}

export function mergeLifecycleTemplates(
  customDocs: ZenoLifecycleTemplate[]
): ZenoLifecycleTemplate[] {
  const overrideMap = new Map<string, ZenoLifecycleTemplate>();
  const customOnly: ZenoLifecycleTemplate[] = [];
  for (const tpl of customDocs) {
    if (tpl.isBuiltIn && BUILTIN_ID_SET.has(tpl.id)) {
      overrideMap.set(tpl.id, tpl);
    } else {
      customOnly.push(tpl);
    }
  }
  const mergedBuiltIns = DEFAULT_LIFECYCLE_TEMPLATES.map((base) => overrideMap.get(base.id) || base);
  customOnly.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  return [...mergedBuiltIns, ...customOnly];
}

function mapLifecycleDoc(id: string, data: Record<string, unknown>): ZenoEmailLifecycle {
  return {
    id,
    gmailThreadId: String(data.gmailThreadId || ''),
    subject: String(data.subject || '(senza oggetto)'),
    counterpartyName: String(data.counterpartyName || ''),
    counterpartyEmail: String(data.counterpartyEmail || ''),
    snippet: String(data.snippet || ''),
    templateId: String(data.templateId || 'offerta'),
    templateName: String(data.templateName || 'Offerta / Preventivo'),
    stageId: String(data.stageId || 'nuova'),
    stageLabel: String(data.stageLabel || 'Nuova'),
    stageIndex: Math.min(9, toNonNegInt(data.stageIndex, 0)),
    stageColor: asColor(data.stageColor, 'slate'),
    isClosed: Boolean(data.isClosed),
    outcome: String(data.outcome || ''),
    priority: asPriority(data.priority),
    projectRef: String(data.projectRef || ''),
    estimatedValue: String(data.estimatedValue || ''),
    driveFileId: String(data.driveFileId || ''),
    driveFileName: String(data.driveFileName || ''),
    driveFileUrl: String(data.driveFileUrl || ''),
    linkedTaskId: String(data.linkedTaskId || ''),
    linkedTaskTitle: String(data.linkedTaskTitle || ''),
    suggestedAction: String(data.suggestedAction || ''),
    notes: String(data.notes || ''),
    dueAtMs: toNonNegInt(data.dueAtMs, 0),
    monitorsReply: Boolean(data.monitorsReply),
    replyStatus: asReplyStatus(data.replyStatus),
    lastOutboundAtMs: toNonNegInt(data.lastOutboundAtMs, 0),
    lastInboundAtMs: toNonNegInt(data.lastInboundAtMs, 0),
    stageEnteredAtMs: toNonNegInt(data.stageEnteredAtMs, toMillis(data.updatedAt)),
    historyCount: Math.min(2000, toNonNegInt(data.historyCount, 0)),
    ownerUid: String(data.ownerUid || ''),
    ownerEmail: String(data.ownerEmail || ''),
    ownerEmailHash: String(data.ownerEmailHash || ''),
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapEventDoc(id: string, data: Record<string, unknown>): ZenoLifecycleEvent {
  return {
    id,
    caseId: String(data.caseId || ''),
    ownerUid: String(data.ownerUid || ''),
    kind: asEventKind(data.kind),
    title: String(data.title || 'Aggiornamento'),
    detail: String(data.detail || ''),
    fromStageLabel: String(data.fromStageLabel || ''),
    toStageLabel: String(data.toStageLabel || ''),
    createdAtMs: toMillis(data.createdAt),
  };
}

function detectCounterparty(
  input: {
    messages?: ThreadSummary['messages'];
    lastMessage?: ThreadSummary['lastMessage'];
    fromName?: string;
    fromEmail?: string;
    to?: string;
  },
  selfEmail: string
): { name: string; email: string } {
  const selfLower = normalizeEmailKey(selfEmail);
  if (input.messages && input.messages.length > 0) {
    const ext = input.messages.find(
      (m) => normalizeEmailKey(m.fromEmail || '') && normalizeEmailKey(m.fromEmail) !== selfLower
    );
    if (ext) {
      return {
        name: clampText(ext.fromName || ext.fromEmail || 'Contatto', 120),
        email: clampText(normalizeEmailKey(ext.fromEmail || ''), 254),
      };
    }
  }
  const last = input.lastMessage;
  const fromEmail = normalizeEmailKey(last?.fromEmail || input.fromEmail || '');
  if (fromEmail && fromEmail !== selfLower) {
    return {
      name: clampText(last?.fromName || input.fromName || fromEmail, 120),
      email: clampText(fromEmail, 254),
    };
  }
  const toRaw = last?.to || input.to || '';
  const match = toRaw.match(/([^<,]*?)<([^>\s@]+@[^>\s@]+)>/);
  if (match) {
    return {
      name: clampText(match[1].replace(/["']/g, '') || match[2], 120),
      email: clampText(normalizeEmailKey(match[2]), 254),
    };
  }
  const emailOnly = toRaw.match(/[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+/);
  if (emailOnly) {
    return {
      name: clampText(emailOnly[0].split('@')[0], 120),
      email: clampText(normalizeEmailKey(emailOnly[0]), 254),
    };
  }
  return {
    name: clampText(last?.fromName || input.fromName || 'Contatto', 120),
    email: clampText(fromEmail, 254),
  };
}

function extractReferenceCode(text: string): string {
  const patterns = [
    /\b((?:PRV|PREV|OFF|ORD|FT|FAT|FATT|DDT|TK|TICKET|PRJ|PROG|RIF|COMM|CTR)[-/#.\s]?\d{2,6}(?:[-/]\d{2,6})?)\b/i,
    /\b(?:preventivo|offerta|ordine|fattura|pratica|commessa)\s+(?:n[°.r]?\s*)([A-Z0-9]{2,4}[-/]?\d{2,6}(?:[-/]\d{2,4})?)\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      return clampText(m[1].replace(/\s+/g, ' '), 60);
    }
  }
  return '';
}

function extractMonetaryValue(text: string): string {
  const m =
    text.match(/(?:€|EUR)\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)/i) ||
    text.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)\s*(?:€|euro|EUR)\b/i);
  if (!m || !m[1]) return '';
  return clampText(`€ ${m[1]}`, 40);
}

function cleanSubjectForTask(subject: string): string {
  return (subject || '')
    .replace(/^(?:\s*(?:re|fwd|fw|r|i)\s*:\s*)+/gi, '')
    .trim()
    .slice(0, 120);
}

export function classifyEmailForLifecycle(
  input: {
    subject: string;
    snippet?: string;
    bodyText?: string;
    attachmentNames?: string[];
    counterpartyName?: string;
  },
  templates: ZenoLifecycleTemplate[]
): LifecycleClassification {
  const pool = templates.length > 0 ? templates : DEFAULT_LIFECYCLE_TEMPLATES;
  const normSubject = normalizeSearchText(input.subject);
  const normBody = normalizeSearchText(
    `${input.snippet || ''} ${(input.bodyText || '').slice(0, 1800)} ${(input.attachmentNames || []).join(' ')}`
  );
  const rawCombined = `${input.subject || ''}\n${input.snippet || ''}\n${(input.bodyText || '').slice(0, 1600)}`;

  let bestTemplate = pool[0];
  let bestScore = 0;
  let bestMatches: string[] = [];

  for (const tpl of pool) {
    let score = 0;
    const matched: string[] = [];
    for (const rawKw of tpl.keywords) {
      const kw = normalizeSearchText(rawKw);
      if (!kw) continue;
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = kw.length <= 3 ? new RegExp(`\\b${escaped}\\b`, 'i') : new RegExp(escaped, 'i');
      const inSubj = re.test(normSubject);
      const inBody = re.test(normBody);
      if (inSubj) {
        score += 3;
        matched.push(rawKw);
      } else if (inBody) {
        score += 1.5;
        matched.push(rawKw);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestTemplate = tpl;
      bestMatches = matched.slice(0, 4);
    }
  }

  const confidence: 'alta' | 'media' | 'bassa' =
    bestScore >= 4.5 ? 'alta' : bestScore >= 2.5 ? 'media' : 'bassa';

  const urgentRe = /\b(urgente|urgentissimo|immediato|asap|entro oggi|bloccante|scadut[oa]|ultimo sollecito)\b/i;
  const highRe = /\b(priorit[àa]|entro domani|sollecito|importante|attesa urgente)\b/i;
  const suggestedPriority: LifecyclePriority = urgentRe.test(rawCombined)
    ? 'urgente'
    : highRe.test(rawCombined)
    ? 'alta'
    : 'normale';

  const cleanSubj = cleanSubjectForTask(input.subject);
  const cp = (input.counterpartyName || '').trim();
  const prefix = (bestTemplate.defaultTaskPrefix || 'Gestire').trim();
  const suggestedAction = clampText(
    cp && cleanSubj
      ? `${prefix} per ${cp} — ${cleanSubj}`
      : cleanSubj
      ? `${prefix}: ${cleanSubj}`
      : prefix,
    240
  );

  // If confidently recognized and template has a second non-terminal stage (e.g. "Da elaborare"), suggest it
  const secondStage = bestTemplate.stages[1];
  const suggestedStageIndex =
    confidence !== 'bassa' && secondStage && !secondStage.isTerminal ? 1 : 0;

  return {
    template: bestTemplate,
    confidence,
    score: bestScore,
    matchedKeywords: bestMatches,
    suggestedStageIndex,
    suggestedAction,
    detectedRef: extractReferenceCode(rawCombined),
    detectedValue: extractMonetaryValue(rawCombined),
    suggestedPriority,
    suggestedDueAtMs: addBusinessDaysAtNine(bestTemplate.defaultFollowUpDays || 3),
  };
}

export async function analyzeEmailLifecycleWithGemini(
  token: string,
  thread: ThreadSummary,
  templates: ZenoLifecycleTemplate[]
): Promise<{
  templateId: string;
  suggestedAction: string;
  projectRef: string;
  estimatedValue: string;
  priority: LifecyclePriority;
  followUpDays: number;
  summaryNote: string;
}> {
  const last = thread.lastMessage;
  const rawBody = (last.textBody || last.snippet || '').slice(0, 2200);
  const templateList = templates
    .map((t) => `- id: "${t.id}" | nome: "${t.name}" | fasi: ${t.stages.map((s) => s.label).join(' → ')}`)
    .join('\n');

  const raw = await askGeminiAssist(token, {
    task: 'chat',
    prompt:
      'Analizza questa email aziendale per avviare un processo Email Lifecycle in Zeno. ' +
      'Restituisci ESCLUSIVAMENTE un JSON valido (senza markdown) con queste chiavi esatte: ' +
      'templateId (scegli uno degli id elenco sotto), ' +
      'suggestedAction (breve attività operativa concreta in italiano, max 140 caratteri), ' +
      'projectRef (eventuale codice preventivo, ordine, fattura o commessa trovato nel testo, oppure ""), ' +
      'estimatedValue (eventuale importo economico es. "€ 4.500", oppure ""), ' +
      'priority ("bassa" | "normale" | "alta" | "urgente"), ' +
      'followUpDays (intero 1..30 consigliato per il controllo risposta), ' +
      'summaryNote (1 frase breve in italiano con le conseguenze operative principali, max 240 caratteri).\n\n' +
      `Cicli di vita disponibili:\n${templateList}`,
    context: `Oggetto: ${last.subject}\nDa: ${last.fromName} <${last.fromEmail}>\nTesto:\n${rawBody}`,
  });

  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  const matchedTpl =
    templates.find((t) => t.id === String(parsed.templateId || '')) || templates[0];

  return {
    templateId: matchedTpl.id,
    suggestedAction: clampText(String(parsed.suggestedAction || ''), 240),
    projectRef: clampText(String(parsed.projectRef || ''), 120),
    estimatedValue: clampText(String(parsed.estimatedValue || ''), 40),
    priority: asPriority(parsed.priority),
    followUpDays: Math.max(1, Math.min(30, toNonNegInt(parsed.followUpDays, matchedTpl.defaultFollowUpDays))),
    summaryNote: clampText(String(parsed.summaryNote || ''), 500),
  };
}

export async function createOrReplaceEmailLifecycle(params: {
  gmailThreadId: string;
  subject: string;
  snippet: string;
  messages?: ThreadSummary['messages'];
  lastMessage?: ThreadSummary['lastMessage'];
  fromName?: string;
  fromEmail?: string;
  to?: string;
  template: ZenoLifecycleTemplate;
  stageIndex: number;
  priority: LifecyclePriority;
  projectRef?: string;
  estimatedValue?: string;
  suggestedAction?: string;
  notes?: string;
  dueAtMs?: number;
  linkedTaskId?: string;
  linkedTaskTitle?: string;
  outcome?: string;
  selfEmail: string;
}): Promise<{ caseId: string; alreadyExisted: boolean }> {
  const actor = requireVerifiedUser();
  const ownerEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(ownerEmailHash)) {
    throw new Error('Impossibile verificare il profilo per il salvataggio.');
  }

  const caseId = buildLifecycleDocId(ownerEmailHash, params.gmailThreadId);
  const docPath = `${LIFECYCLES_COLLECTION}/${caseId}`;
  const docRef = doc(db, LIFECYCLES_COLLECTION, caseId);

  let exists = false;
  try {
    const snap = await withTimeout(getDoc(docRef), 3500, 'SDK_GET_TIMEOUT');
    exists = snap.exists();
  } catch {
    const rest = await getDocumentRest(docPath, 5000).catch(() => null);
    exists = Boolean(rest);
  }
  if (exists) {
    return { caseId, alreadyExisted: true };
  }

  const stages = params.template.stages;
  const safeIdx = Math.max(0, Math.min(stages.length - 1, Math.trunc(params.stageIndex)));
  const stage = stages[safeIdx];
  const isClosed = Boolean(stage.isTerminal);
  const outcome = isClosed
    ? clampText(params.outcome || params.template.outcomeOptions[0] || 'Conclusa', 60)
    : '';
  const nowMs = Date.now();
  const dueAtMs = toNonNegInt(params.dueAtMs ?? 0, 0);
  const monitorsReply = !isClosed && Boolean(stage.monitorsReply);
  const replyStatus: LifecycleReplyStatus = monitorsReply
    ? dueAtMs > 0 && dueAtMs <= nowMs
      ? 'overdue'
      : 'waiting'
    : 'none';

  const cp = detectCounterparty(params, params.selfEmail || actor.email);
  const createdEventId = makeEventId('ev');
  const hasTask = Boolean(params.linkedTaskId && params.linkedTaskTitle);
  const taskEventId = hasTask ? makeEventId('tk') : '';

  const basePayload = {
    id: caseId,
    gmailThreadId: clampText(params.gmailThreadId, 128, caseId),
    subject: clampText(params.subject, 240, '(senza oggetto)'),
    counterpartyName: cp.name,
    counterpartyEmail: cp.email,
    snippet: clampText(params.snippet || '', 300),
    templateId: clampText(params.template.id, 128, 'offerta'),
    templateName: clampText(params.template.name, 80, 'Offerta / Preventivo'),
    stageId: sanitizeStageId(stage.id, safeIdx),
    stageLabel: clampText(stage.label, 40, 'Nuova'),
    stageIndex: safeIdx,
    stageColor: asColor(stage.color, 'slate'),
    isClosed,
    outcome,
    priority: asPriority(params.priority),
    projectRef: clampText(params.projectRef || '', 120),
    estimatedValue: clampText(params.estimatedValue || '', 40),
    driveFileId: '',
    driveFileName: '',
    driveFileUrl: '',
    linkedTaskId: hasTask ? clampText(params.linkedTaskId || '', 128) : '',
    linkedTaskTitle: hasTask ? clampText(params.linkedTaskTitle || '', 200) : '',
    suggestedAction: clampText(params.suggestedAction || '', 240),
    notes: clampText(params.notes || '', 4000),
    dueAtMs,
    monitorsReply,
    replyStatus,
    lastOutboundAtMs: stage.autoOnOutbound ? nowMs : 0,
    lastInboundAtMs: toNonNegInt(params.lastMessage?.internalDate ?? nowMs, nowMs),
    stageEnteredAtMs: nowMs,
    historyCount: hasTask ? 2 : 1,
    ownerUid: actor.uid,
    ownerEmail: actor.email,
    ownerEmailHash,
  };

  const createdEvent = {
    id: createdEventId,
    caseId,
    ownerUid: actor.uid,
    kind: 'created' as const,
    title: clampText(`Ciclo "${basePayload.templateName}" avviato in fase ${basePayload.stageLabel}`, 160),
    detail: clampText(
      [
        basePayload.projectRef ? `Rif. ${basePayload.projectRef}` : '',
        basePayload.estimatedValue ? `Valore ${basePayload.estimatedValue}` : '',
        basePayload.suggestedAction ? `Prossima attività: ${basePayload.suggestedAction}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      1000
    ),
    fromStageLabel: '',
    toStageLabel: basePayload.stageLabel,
  };

  const taskEvent = hasTask
    ? {
        id: taskEventId,
        caseId,
        ownerUid: actor.uid,
        kind: 'task_created' as const,
        title: 'Attività creata in Google Tasks',
        detail: clampText(basePayload.linkedTaskTitle, 1000),
        fromStageLabel: '',
        toStageLabel: basePayload.stageLabel,
      }
    : null;

  const restOps: RestWriteOp[] = [
    {
      type: 'set',
      path: docPath,
      exists: false,
      data: {
        ...basePayload,
        createdAt: REST_SERVER_TIMESTAMP,
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    },
    {
      type: 'set',
      path: `${docPath}/events/${createdEventId}`,
      exists: false,
      data: {
        ...createdEvent,
        createdAt: REST_SERVER_TIMESTAMP,
      },
    },
  ];
  if (taskEvent) {
    restOps.push({
      type: 'set',
      path: `${docPath}/events/${taskEventId}`,
      exists: false,
      data: {
        ...taskEvent,
        createdAt: REST_SERVER_TIMESTAMP,
      },
    });
  }

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.set(doc(db, LIFECYCLES_COLLECTION, caseId), {
        ...basePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, LIFECYCLES_COLLECTION, caseId, 'events', createdEventId), {
        ...createdEvent,
        createdAt: serverTimestamp(),
      });
      if (taskEvent) {
        batch.set(doc(db, LIFECYCLES_COLLECTION, caseId, 'events', taskEventId), {
          ...taskEvent,
          createdAt: serverTimestamp(),
        });
      }
      return batch;
    },
    restOps,
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Salvataggio ciclo di vita scaduto: verifica la connessione e riprova.'
  );

  return { caseId, alreadyExisted: false };
}

export async function transitionLifecycleStage(params: {
  item: ZenoEmailLifecycle;
  template: ZenoLifecycleTemplate;
  targetStageId: string;
  outcome?: string;
  note?: string;
  customDueAtMs?: number;
}): Promise<void> {
  const actor = requireVerifiedUser();
  const idx = params.template.stages.findIndex((s) => s.id === params.targetStageId);
  if (idx === -1) {
    throw new Error('Fase di destinazione non trovata nel ciclo selezionato.');
  }
  const target = params.template.stages[idx];
  const nowMs = Date.now();
  const safeCaseId = sanitizeDocId(params.item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventId = makeEventId('st');
  const safeStageId = sanitizeStageId(target.id, idx);
  const safeStageLabel = clampText(target.label, 40, 'Fase');
  const safeStageColor = asColor(target.color, 'blue');

  const isSwitchingTemplate = params.template.id !== params.item.templateId;
  const noteText = clampText(params.note || '', 1000);

  // Branch A: Close open lifecycle into terminal stage
  if (!params.item.isClosed && target.isTerminal) {
    const cleanOutcome = clampText(
      params.outcome || params.template.outcomeOptions[0] || 'Conclusa',
      60
    );
    const ev = {
      id: eventId,
      caseId: safeCaseId,
      ownerUid: actor.uid,
      kind: 'closed' as const,
      title: clampText(`Pratica conclusa · Esito: ${cleanOutcome}`, 160),
      detail: noteText,
      fromStageLabel: clampText(params.item.stageLabel, 40),
      toStageLabel: safeStageLabel,
    };
    const updateFields = {
      stageId: safeStageId,
      stageLabel: safeStageLabel,
      stageIndex: idx,
      stageColor: safeStageColor,
      isClosed: true,
      outcome: cleanOutcome,
      monitorsReply: false,
      replyStatus: 'none' as const,
      stageEnteredAtMs: nowMs,
    };
    await commitBatchWithFallback(
      () => {
        const batch = writeBatch(db);
        batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
          ...updateFields,
          historyCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
          ...ev,
          createdAt: serverTimestamp(),
        });
        return batch;
      },
      [
        {
          type: 'update',
          path: docPath,
          data: {
            ...updateFields,
            historyCount: restIncrement(1),
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        },
        {
          type: 'set',
          path: `${docPath}/events/${eventId}`,
          exists: false,
          data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
        },
      ],
      docPath,
      LIFECYCLES_MUTATED_EVENT,
      'Chiusura ciclo scaduta: riprova.'
    );
    return;
  }

  // Branch B: Reopen closed lifecycle into a non-terminal stage
  if (params.item.isClosed) {
    if (target.isTerminal) return;
    const monitorsReply = Boolean(target.monitorsReply);
    const nextDue =
      params.customDueAtMs !== undefined
        ? toNonNegInt(params.customDueAtMs, 0)
        : monitorsReply
        ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, nowMs)
        : params.item.dueAtMs;
    const replyStatus: LifecycleReplyStatus = monitorsReply
      ? nextDue > 0 && nextDue <= nowMs
        ? 'overdue'
        : 'waiting'
      : 'none';
    const ev = {
      id: eventId,
      caseId: safeCaseId,
      ownerUid: actor.uid,
      kind: 'reopened' as const,
      title: clampText(`Pratica riaperta in fase ${safeStageLabel}`, 160),
      detail: noteText,
      fromStageLabel: clampText(params.item.stageLabel, 40),
      toStageLabel: safeStageLabel,
    };
    const updateFields = {
      stageId: safeStageId,
      stageLabel: safeStageLabel,
      stageIndex: idx,
      stageColor: safeStageColor,
      isClosed: false,
      outcome: '',
      monitorsReply,
      replyStatus,
      stageEnteredAtMs: nowMs,
      dueAtMs: nextDue,
    };
    await commitBatchWithFallback(
      () => {
        const batch = writeBatch(db);
        batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
          ...updateFields,
          historyCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
          ...ev,
          createdAt: serverTimestamp(),
        });
        return batch;
      },
      [
        {
          type: 'update',
          path: docPath,
          data: {
            ...updateFields,
            historyCount: restIncrement(1),
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        },
        {
          type: 'set',
          path: `${docPath}/events/${eventId}`,
          exists: false,
          data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
        },
      ],
      docPath,
      LIFECYCLES_MUTATED_EVENT,
      'Riapertura ciclo scaduta: riprova.'
    );
    return;
  }

  // Branch C: Open -> Open transition (or switch template)
  if (!isSwitchingTemplate && params.item.stageId === safeStageId && !noteText) {
    return;
  }
  const monitorsReply = Boolean(target.monitorsReply);
  const nextDue =
    params.customDueAtMs !== undefined
      ? toNonNegInt(params.customDueAtMs, 0)
      : monitorsReply && params.item.dueAtMs <= nowMs
      ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, nowMs)
      : params.item.dueAtMs;
  const replyStatus: LifecycleReplyStatus = monitorsReply
    ? nextDue > 0 && nextDue <= nowMs
      ? 'overdue'
      : 'waiting'
    : 'none';
  const lastOutboundAtMs = target.autoOnOutbound
    ? Math.max(params.item.lastOutboundAtMs, nowMs)
    : params.item.lastOutboundAtMs;

  const evTitle = isSwitchingTemplate
    ? clampText(`Ciclo cambiato in "${params.template.name}" → ${safeStageLabel}`, 160)
    : clampText(`Spostata da ${params.item.stageLabel} a ${safeStageLabel}`, 160);
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'stage_change' as const,
    title: evTitle,
    detail: clampText(
      noteText || (monitorsReply ? 'Monitoraggio risposta cliente attivato.' : ''),
      1000
    ),
    fromStageLabel: clampText(params.item.stageLabel, 40),
    toStageLabel: safeStageLabel,
  };

  const updateFields = {
    templateId: clampText(params.template.id, 128, 'offerta'),
    templateName: clampText(params.template.name, 80, 'Ciclo'),
    stageId: safeStageId,
    stageLabel: safeStageLabel,
    stageIndex: idx,
    stageColor: safeStageColor,
    monitorsReply,
    replyStatus,
    dueAtMs: nextDue,
    stageEnteredAtMs: nowMs,
    lastOutboundAtMs,
    lastInboundAtMs: params.item.lastInboundAtMs,
  };

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        ...updateFields,
        historyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
        ...ev,
        createdAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          ...updateFields,
          historyCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${docPath}/events/${eventId}`,
        exists: false,
        data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
      },
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Aggiornamento fase scaduto: riprova.'
  );
}

export async function updateLifecycleDetails(
  item: ZenoEmailLifecycle,
  patch: {
    priority?: LifecyclePriority;
    projectRef?: string;
    estimatedValue?: string;
    suggestedAction?: string;
    notes?: string;
    dueAtMs?: number;
    monitorsReply?: boolean;
    replyStatus?: LifecycleReplyStatus;
  }
): Promise<void> {
  requireVerifiedUser();
  if (item.isClosed) {
    throw new Error('Riapri la pratica per modificarne i dettagli.');
  }
  const safeCaseId = sanitizeDocId(item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const nowMs = Date.now();
  const nextMonitors =
    patch.monitorsReply !== undefined ? Boolean(patch.monitorsReply) : item.monitorsReply;
  const nextDue = patch.dueAtMs !== undefined ? toNonNegInt(patch.dueAtMs, 0) : item.dueAtMs;
  const nextReplyStatus: LifecycleReplyStatus =
    patch.replyStatus !== undefined
      ? asReplyStatus(patch.replyStatus)
      : nextMonitors
      ? item.replyStatus === 'replied'
        ? 'replied'
        : nextDue > 0 && nextDue <= nowMs
        ? 'overdue'
        : 'waiting'
      : 'none';

  const nextFields: Record<string, unknown> = {
    priority: patch.priority !== undefined ? asPriority(patch.priority) : item.priority,
    projectRef:
      patch.projectRef !== undefined ? clampText(patch.projectRef, 120) : item.projectRef,
    estimatedValue:
      patch.estimatedValue !== undefined
        ? clampText(patch.estimatedValue, 40)
        : item.estimatedValue,
    suggestedAction:
      patch.suggestedAction !== undefined
        ? clampText(patch.suggestedAction, 240)
        : item.suggestedAction,
    notes: patch.notes !== undefined ? clampText(patch.notes, 4000) : item.notes,
    dueAtMs: nextDue,
    monitorsReply: nextMonitors,
    replyStatus: nextReplyStatus,
  };

  // Skip no-op writes to save Firestore quota
  const hasChange = Object.entries(nextFields).some(
    ([k, v]) => (item as unknown as Record<string, unknown>)[k] !== v
  );
  if (!hasChange) return;

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        ...nextFields,
        updatedAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          ...nextFields,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Salvataggio dettagli scaduto: riprova.'
  );
}

export async function addLifecycleTimelineNote(
  item: ZenoEmailLifecycle,
  body: string
): Promise<void> {
  const actor = requireVerifiedUser();
  if (item.isClosed) {
    throw new Error('Riapri la pratica per aggiungere una nota alla cronologia.');
  }
  const cleanBody = clampText(body, 1000);
  if (!cleanBody) return;
  const safeCaseId = sanitizeDocId(item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventId = makeEventId('nt');
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'note' as const,
    title: 'Nota operativa',
    detail: cleanBody,
    fromStageLabel: '',
    toStageLabel: clampText(item.stageLabel, 40),
  };

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        historyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
        ...ev,
        createdAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          historyCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${docPath}/events/${eventId}`,
        exists: false,
        data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
      },
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Salvataggio nota scaduto: riprova.'
  );
}

export async function linkLifecycleTask(
  item: ZenoEmailLifecycle,
  task: { id: string; title: string } | null
): Promise<void> {
  const actor = requireVerifiedUser();
  if (item.isClosed) {
    throw new Error('Riapri la pratica per collegare un’attività.');
  }
  const safeCaseId = sanitizeDocId(item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventId = makeEventId('tk');
  const linkedTaskId = task ? clampText(task.id, 128) : '';
  const linkedTaskTitle = task ? clampText(task.title, 200) : '';
  const ev = task
    ? {
        id: eventId,
        caseId: safeCaseId,
        ownerUid: actor.uid,
        kind: 'task_created' as const,
        title: 'Attività collegata a Google Tasks',
        detail: clampText(linkedTaskTitle, 1000),
        fromStageLabel: '',
        toStageLabel: clampText(item.stageLabel, 40),
      }
    : null;

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        linkedTaskId,
        linkedTaskTitle,
        ...(ev ? { historyCount: increment(1) } : {}),
        updatedAt: serverTimestamp(),
      });
      if (ev) {
        batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
          ...ev,
          createdAt: serverTimestamp(),
        });
      }
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          linkedTaskId,
          linkedTaskTitle,
          ...(ev ? { historyCount: restIncrement(1) } : {}),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      ...(ev
        ? [
            {
              type: 'set' as const,
              path: `${docPath}/events/${eventId}`,
              exists: false,
              data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
            },
          ]
        : []),
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Collegamento attività scaduto: riprova.'
  );
}

export async function linkLifecycleDriveFile(
  item: ZenoEmailLifecycle,
  file: { id: string; name: string; webViewLink?: string } | null
): Promise<void> {
  const actor = requireVerifiedUser();
  if (item.isClosed) {
    throw new Error('Riapri la pratica per collegare un documento.');
  }
  const safeCaseId = sanitizeDocId(item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventId = makeEventId('dr');
  const driveFileId = file ? clampText(file.id, 128) : '';
  const driveFileName = file ? clampText(file.name, 200) : '';
  const driveFileUrl = file ? clampText(file.webViewLink || '', 512) : '';
  const ev = file
    ? {
        id: eventId,
        caseId: safeCaseId,
        ownerUid: actor.uid,
        kind: 'drive_linked' as const,
        title: 'Documento Google Drive collegato',
        detail: clampText(driveFileName, 1000),
        fromStageLabel: '',
        toStageLabel: clampText(item.stageLabel, 40),
      }
    : null;

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        driveFileId,
        driveFileName,
        driveFileUrl,
        ...(ev ? { historyCount: increment(1) } : {}),
        updatedAt: serverTimestamp(),
      });
      if (ev) {
        batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
          ...ev,
          createdAt: serverTimestamp(),
        });
      }
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          driveFileId,
          driveFileName,
          driveFileUrl,
          ...(ev ? { historyCount: restIncrement(1) } : {}),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      ...(ev
        ? [
            {
              type: 'set' as const,
              path: `${docPath}/events/${eventId}`,
              exists: false,
              data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
            },
          ]
        : []),
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Collegamento file Drive scaduto: riprova.'
  );
}

export async function recordLifecycleOutboundReply(params: {
  item: ZenoEmailLifecycle;
  template: ZenoLifecycleTemplate;
  sentAtMs?: number;
  snippet?: string;
}): Promise<{ advancedToLabel: string | null }> {
  if (params.item.isClosed) return { advancedToLabel: null };
  const actor = requireVerifiedUser();
  const sentAtMs = toNonNegInt(params.sentAtMs ?? Date.now(), Date.now());
  const outboundIdx = params.template.stages.findIndex((s) => s.autoOnOutbound && !s.isTerminal);
  const shouldAdvance = outboundIdx !== -1 && outboundIdx > params.item.stageIndex;
  const target = shouldAdvance ? params.template.stages[outboundIdx] : null;
  const nextMonitors = target ? Boolean(target.monitorsReply) : params.item.monitorsReply;
  const nextDue =
    nextMonitors && params.item.dueAtMs <= sentAtMs
      ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, sentAtMs)
      : params.item.dueAtMs;
  const safeCaseId = sanitizeDocId(params.item.id, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventId = makeEventId('out');

  const updateFields = {
    stageId: target ? sanitizeStageId(target.id, outboundIdx) : params.item.stageId,
    stageLabel: target ? clampText(target.label, 40) : params.item.stageLabel,
    stageIndex: target ? outboundIdx : params.item.stageIndex,
    stageColor: target ? asColor(target.color, 'indigo') : params.item.stageColor,
    monitorsReply: nextMonitors,
    replyStatus: (nextMonitors ? 'waiting' : 'none') as LifecycleReplyStatus,
    lastOutboundAtMs: sentAtMs,
    stageEnteredAtMs: target ? sentAtMs : params.item.stageEnteredAtMs,
    dueAtMs: nextDue,
    snippet: params.snippet ? clampText(params.snippet, 300) : params.item.snippet,
  };

  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'outbound_sent' as const,
    title: target
      ? clampText(`Risposta inviata · avanzata automaticamente a ${updateFields.stageLabel}`, 160)
      : 'Risposta email inviata',
    detail: nextMonitors ? 'Monitoraggio risposta della controparte attivo.' : '',
    fromStageLabel: target ? clampText(params.item.stageLabel, 40) : '',
    toStageLabel: updateFields.stageLabel,
  };

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
        ...updateFields,
        historyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
        ...ev,
        createdAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          ...updateFields,
          historyCount: restIncrement(1),
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
      {
        type: 'set',
        path: `${docPath}/events/${eventId}`,
        exists: false,
        data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
      },
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Aggiornamento invio email scaduto.'
  );

  return { advancedToLabel: target ? updateFields.stageLabel : null };
}

export async function syncLifecyclesWithGmail(
  token: string,
  userEmail: string,
  items: ZenoEmailLifecycle[]
): Promise<{ checked: number; repliedCount: number; overdueCount: number }> {
  const actor = requireVerifiedUser();
  const cleanSelf = normalizeEmailKey(userEmail || actor.email);
  const candidates = items
    .filter((i) => !i.isClosed && i.monitorsReply && (i.replyStatus === 'waiting' || i.replyStatus === 'overdue'))
    .slice(0, 12);

  let checked = 0;
  let repliedCount = 0;
  let overdueCount = 0;
  const nowMs = Date.now();

  for (const item of candidates) {
    if (!item.gmailThreadId) continue;
    checked += 1;
    try {
      const thread = await getThread(token, item.gmailThreadId);
      const baseline = Math.max(item.lastOutboundAtMs, item.stageEnteredAtMs);
      const replyInfo = extractThreadReplySince(thread, cleanSelf, baseline);
      const safeCaseId = sanitizeDocId(item.id, 'lc');
      const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;

      if (replyInfo.replied) {
        const repliedAtMs = toNonNegInt(replyInfo.repliedAt ?? nowMs, nowMs);
        const eventId = makeEventId('rep');
        const snippet = clampText(thread.snippet || thread.lastMessage?.snippet || item.snippet, 300);
        const ev = {
          id: eventId,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'reply_received' as const,
          title: clampText(`Risposta ricevuta da ${replyInfo.repliedFrom || item.counterpartyName || 'contatto'}`, 160),
          detail: snippet,
          fromStageLabel: '',
          toStageLabel: clampText(item.stageLabel, 40),
        };
        await commitBatchWithFallback(
          () => {
            const batch = writeBatch(db);
            batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
              replyStatus: 'replied',
              lastInboundAtMs: repliedAtMs,
              snippet,
              historyCount: increment(1),
              updatedAt: serverTimestamp(),
            });
            batch.set(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eventId), {
              ...ev,
              createdAt: serverTimestamp(),
            });
            return batch;
          },
          [
            {
              type: 'update',
              path: docPath,
              data: {
                replyStatus: 'replied',
                lastInboundAtMs: repliedAtMs,
                snippet,
                historyCount: restIncrement(1),
                updatedAt: REST_SERVER_TIMESTAMP,
              },
            },
            {
              type: 'set',
              path: `${docPath}/events/${eventId}`,
              exists: false,
              data: { ...ev, createdAt: REST_SERVER_TIMESTAMP },
            },
          ],
          docPath,
          LIFECYCLES_MUTATED_EVENT,
          'Aggiornamento risposta ricevuta scaduto.'
        );
        repliedCount += 1;
      } else if (item.dueAtMs > 0 && item.dueAtMs <= nowMs && item.replyStatus === 'waiting') {
        await commitBatchWithFallback(
          () => {
            const batch = writeBatch(db);
            batch.update(doc(db, LIFECYCLES_COLLECTION, safeCaseId), {
              replyStatus: 'overdue',
              updatedAt: serverTimestamp(),
            });
            return batch;
          },
          [
            {
              type: 'update',
              path: docPath,
              data: {
                replyStatus: 'overdue',
                updatedAt: REST_SERVER_TIMESTAMP,
              },
            },
          ],
          docPath,
          LIFECYCLES_MUTATED_EVENT,
          'Aggiornamento stato in ritardo scaduto.'
        );
        overdueCount += 1;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        throw err;
      }
    }
  }

  return { checked, repliedCount, overdueCount };
}

export async function deleteEmailLifecycle(caseId: string): Promise<void> {
  requireVerifiedUser();
  const safeCaseId = sanitizeDocId(caseId, 'lc');
  const docPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const eventIds = await withTimeout(
    getDocs(query(collection(db, LIFECYCLES_COLLECTION, safeCaseId, 'events'), limit(250))),
    3500,
    'SDK_LIST_TIMEOUT'
  )
    .then((snap) => snap.docs.map((d) => d.id))
    .catch(async () => {
      const rows = await runQueryRest({
        parentPath: docPath,
        collectionId: 'events',
        limit: 250,
      }).catch(() => []);
      return rows.map((r) => r.id);
    });

  const restOps: RestWriteOp[] = [
    ...eventIds.map((eid) => ({
      type: 'delete' as const,
      path: `${docPath}/events/${eid}`,
    })),
    {
      type: 'delete' as const,
      path: docPath,
    },
  ];

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      eventIds.forEach((eid) => {
        batch.delete(doc(db, LIFECYCLES_COLLECTION, safeCaseId, 'events', eid));
      });
      batch.delete(doc(db, LIFECYCLES_COLLECTION, safeCaseId));
      return batch;
    },
    restOps,
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Eliminazione ciclo di vita scaduta: riprova.'
  );
}

export async function saveLifecycleTemplate(draft: {
  id?: string;
  isBuiltIn?: boolean;
  firestoreDocId?: string;
  name: string;
  description: string;
  iconKey: LifecycleIconKey;
  accentColor: LifecycleColorKey;
  keywords: string[];
  defaultTaskPrefix: string;
  defaultFollowUpDays: number;
  outcomeOptions: string[];
  stages: LifecycleStageDef[];
}): Promise<string> {
  const actor = requireVerifiedUser();
  const ownerEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(ownerEmailHash)) {
    throw new Error('Impossibile identificare l’utente.');
  }

  const name = clampText(draft.name, 80);
  if (!name) throw new Error('Inserisci un nome per il ciclo di vita.');

  const usedIds = new Set<string>();
  const stages: LifecycleStageDef[] = draft.stages.slice(0, 10).map((s, idx) => {
    let sid = sanitizeStageId(s.id || s.label, idx);
    while (usedIds.has(sid)) {
      sid = `${sid.slice(0, 34)}_${idx + 1}`;
    }
    usedIds.add(sid);
    return {
      id: sid,
      label: clampText(s.label, 40, `Fase ${idx + 1}`),
      description: clampText(s.description || '', 140),
      color: asColor(s.color, idx === draft.stages.length - 1 ? 'emerald' : 'blue'),
      monitorsReply: Boolean(s.monitorsReply),
      autoOnOutbound: Boolean(s.autoOnOutbound),
      isTerminal: Boolean(s.isTerminal),
    };
  });
  if (stages.length < 2) {
    throw new Error('Un ciclo di vita deve avere almeno 2 fasi.');
  }

  const isOverride = Boolean(draft.isBuiltIn && draft.id && BUILTIN_ID_SET.has(draft.id));
  const docId = isOverride
    ? buildBuiltInOverrideDocId(ownerEmailHash, draft.id!)
    : draft.firestoreDocId
    ? sanitizeDocId(draft.firestoreDocId, 'tpl')
    : sanitizeDocId(`tpl_${ownerEmailHash.slice(0, 8)}_${Date.now().toString(36)}`, 'tpl');

  const docPath = `${TEMPLATES_COLLECTION}/${docId}`;
  const docRef = doc(db, TEMPLATES_COLLECTION, docId);
  let exists = false;
  try {
    const snap = await withTimeout(getDoc(docRef), 3500, 'SDK_GET_TIMEOUT');
    exists = snap.exists();
  } catch {
    const rest = await getDocumentRest(docPath, 5000).catch(() => null);
    exists = Boolean(rest);
  }

  const keywords = draft.keywords
    .map((k) => clampText(k.toLowerCase(), 48))
    .filter(Boolean)
    .slice(0, 25);
  const outcomes = draft.outcomeOptions
    .map((o) => clampText(o, 40))
    .filter(Boolean)
    .slice(0, 8);
  const outcomeOptions = outcomes.length > 0 ? outcomes : ['Conclusa'];
  const mutableFields = {
    name,
    description: clampText(draft.description || '', 240),
    iconKey: asIcon(draft.iconKey, 'layers'),
    accentColor: asColor(draft.accentColor, 'blue'),
    keywords,
    defaultTaskPrefix: clampText(draft.defaultTaskPrefix || '', 80, 'Gestire'),
    defaultFollowUpDays: Math.max(1, Math.min(60, toNonNegInt(draft.defaultFollowUpDays, 3))),
    outcomeOptions,
    stages,
  };

  if (exists) {
    await commitBatchWithFallback(
      () => {
        const batch = writeBatch(db);
        batch.update(docRef, {
          ...mutableFields,
          updatedAt: serverTimestamp(),
        });
        return batch;
      },
      [
        {
          type: 'update',
          path: docPath,
          data: {
            ...mutableFields,
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        },
      ],
      docPath,
      TEMPLATES_MUTATED_EVENT,
      'Salvataggio ciclo personalizzato scaduto: riprova.'
    );
  } else {
    const createPayload = {
      id: docId,
      ownerUid: actor.uid,
      ownerEmailHash,
      ...mutableFields,
    };
    await commitBatchWithFallback(
      () => {
        const batch = writeBatch(db);
        batch.set(docRef, {
          ...createPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return batch;
      },
      [
        {
          type: 'set',
          path: docPath,
          exists: false,
          data: {
            ...createPayload,
            createdAt: REST_SERVER_TIMESTAMP,
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        },
      ],
      docPath,
      TEMPLATES_MUTATED_EVENT,
      'Creazione ciclo personalizzato scaduta: riprova.'
    );
  }

  return isOverride ? draft.id! : docId;
}

export async function deleteLifecycleTemplateDoc(firestoreDocId: string): Promise<void> {
  requireVerifiedUser();
  const safeId = sanitizeDocId(firestoreDocId, 'tpl');
  const docPath = `${TEMPLATES_COLLECTION}/${safeId}`;
  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, TEMPLATES_COLLECTION, safeId));
      return batch;
    },
    [{ type: 'delete', path: docPath }],
    docPath,
    TEMPLATES_MUTATED_EVENT,
    'Eliminazione ciclo personalizzato scaduta: riprova.'
  );
}

export function subscribeEmailLifecycles(params: {
  onUpdate: (items: ZenoEmailLifecycle[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;

  const stop = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener(LIFECYCLES_MUTATED_EVENT, mutatedHandler);
      mutatedHandler = null;
    }
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
    attachedUid = '';
  };

  const attach = (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified) {
      stop();
      params.onUpdate([]);
      return;
    }
    if (attachedUid === user.uid && activeUnsub) return;
    stop();
    attachedUid = user.uid;

    let delivered = false;
    const fetchRest = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          collectionId: LIFECYCLES_COLLECTION,
          filters: [{ fieldPath: 'ownerUid', op: 'EQUAL', value: user.uid }],
          limit: 150,
        });
        if (disposed) return;
        const list = rows
          .map((r) => mapLifecycleDoc(r.id, r.data))
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        params.onUpdate(list);
      } catch (err) {
        if (!delivered) params.onError?.(err);
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!delivered) void fetchRest();
      }, 3500);
      mutatedHandler = () => {
        void fetchRest();
      };
      window.addEventListener(LIFECYCLES_MUTATED_EVENT, mutatedHandler);
    }

    const q = query(
      collection(db, LIFECYCLES_COLLECTION),
      where('ownerUid', '==', user.uid),
      limit(150)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        delivered = true;
        const list = snap.docs
          .map((d) => mapLifecycleDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        params.onUpdate(list);
      },
      (err) => {
        if (disposed) return;
        if (isFirestoreQuotaError(err)) {
          params.onError?.(
            new Error('Limite giornaliero Firestore raggiunto (reset automatico a mezzanotte Pacific).')
          );
          return;
        }
        if (params.onError) params.onError(err);
        else handleFirestoreError(err, OperationType.LIST, LIFECYCLES_COLLECTION);
      }
    );
  };

  if (auth.currentUser?.emailVerified) {
    attach(auth.currentUser);
  }
  const unsubAuth = onAuthStateChanged(auth, attach);

  return () => {
    disposed = true;
    unsubAuth();
    stop();
  };
}

export function subscribeLifecycleTemplates(params: {
  onUpdate: (templates: ZenoLifecycleTemplate[]) => void;
  onError?: (err: unknown) => void;
}): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;

  const stop = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener(TEMPLATES_MUTATED_EVENT, mutatedHandler);
      mutatedHandler = null;
    }
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
    attachedUid = '';
  };

  const attach = async (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified || !user.email) {
      stop();
      params.onUpdate(DEFAULT_LIFECYCLE_TEMPLATES);
      return;
    }
    if (attachedUid === user.uid && activeUnsub) return;
    stop();
    attachedUid = user.uid;

    const ownerHash = await emailToPresenceId(normalizeEmailKey(user.email));
    if (disposed || attachedUid !== user.uid) return;

    let delivered = false;
    const fetchRest = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          collectionId: TEMPLATES_COLLECTION,
          filters: [{ fieldPath: 'ownerUid', op: 'EQUAL', value: user.uid }],
          limit: 40,
        });
        if (disposed) return;
        const custom = rows
          .map((r) => mapTemplateDoc(r.id, r.data, ownerHash))
          .filter((t): t is ZenoLifecycleTemplate => Boolean(t));
        params.onUpdate(mergeLifecycleTemplates(custom));
      } catch (err) {
        if (!delivered) params.onError?.(err);
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!delivered) void fetchRest();
      }, 3500);
      mutatedHandler = () => {
        void fetchRest();
      };
      window.addEventListener(TEMPLATES_MUTATED_EVENT, mutatedHandler);
    }

    const q = query(
      collection(db, TEMPLATES_COLLECTION),
      where('ownerUid', '==', user.uid),
      limit(40)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        delivered = true;
        const custom = snap.docs
          .map((d) => mapTemplateDoc(d.id, d.data() as Record<string, unknown>, ownerHash))
          .filter((t): t is ZenoLifecycleTemplate => Boolean(t));
        params.onUpdate(mergeLifecycleTemplates(custom));
      },
      (err) => {
        if (disposed) return;
        if (params.onError) params.onError(err);
        else handleFirestoreError(err, OperationType.LIST, TEMPLATES_COLLECTION);
      }
    );
  };

  if (auth.currentUser?.emailVerified && auth.currentUser.email) {
    void attach(auth.currentUser);
  }
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    void attach(u);
  });

  return () => {
    disposed = true;
    unsubAuth();
    stop();
  };
}

export function subscribeLifecycleEvents(
  caseId: string,
  onUpdate: (events: ZenoLifecycleEvent[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;
  const safeId = sanitizeDocId(caseId, 'lc');
  const path = `${LIFECYCLES_COLLECTION}/${safeId}/events`;

  const stop = () => {
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (mutatedHandler && typeof window !== 'undefined') {
      window.removeEventListener(LIFECYCLES_MUTATED_EVENT, mutatedHandler);
      mutatedHandler = null;
    }
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
    attachedUid = '';
  };

  const attach = (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified) {
      stop();
      onUpdate([]);
      return;
    }
    if (attachedUid === user.uid && activeUnsub) return;
    stop();
    attachedUid = user.uid;

    let delivered = false;
    const fetchRest = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const rows = await runQueryRest({
          parentPath: `${LIFECYCLES_COLLECTION}/${safeId}`,
          collectionId: 'events',
          orderBy: { fieldPath: 'createdAt', direction: 'DESCENDING' },
          limit: 120,
        });
        if (!disposed) {
          onUpdate(rows.map((r) => mapEventDoc(r.id, r.data)));
        }
      } catch {
        // Handled by primary listener if fatal
      }
    };

    if (typeof window !== 'undefined') {
      fallbackTimer = window.setTimeout(() => {
        if (!delivered) void fetchRest();
      }, 3000);
      mutatedHandler = () => {
        void fetchRest();
      };
      window.addEventListener(LIFECYCLES_MUTATED_EVENT, mutatedHandler);
    }

    const q = query(
      collection(db, LIFECYCLES_COLLECTION, safeId, 'events'),
      orderBy('createdAt', 'desc'),
      limit(120)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        delivered = true;
        onUpdate(snap.docs.map((d) => mapEventDoc(d.id, d.data() as Record<string, unknown>)));
      },
      (err) => {
        if (disposed) return;
        if (onError) onError(err);
        else handleFirestoreError(err, OperationType.LIST, path);
      }
    );
  };

  if (auth.currentUser?.emailVerified) {
    attach(auth.currentUser);
  }
  const unsubAuth = onAuthStateChanged(auth, attach);

  return () => {
    disposed = true;
    unsubAuth();
    stop();
  };
}
