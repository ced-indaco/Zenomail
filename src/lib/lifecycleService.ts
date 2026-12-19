import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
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
import {
  getThread,
  parseEmailAddress,
  splitEmailHeaderList,
  type ThreadSummary,
} from './gmailApi';
import { extractThreadReplySince } from './followUpService';
import { askGeminiAssist } from './geminiClient';
import { extractWorkspaceDocLinksFromMessage } from './workspaceLinks';

const LIFECYCLES_COLLECTION = 'zeno_lifecycles';
const SHARED_PROJECTS_COLLECTION = 'zeno_shared_projects';
const TEMPLATES_COLLECTION = 'zeno_lifecycle_templates';
const LIFECYCLES_MUTATED_EVENT = 'zeno:lifecycles-mutated';
const TEMPLATES_MUTATED_EVENT = 'zeno:lifecycle-templates-mutated';

function getRecordCollection(item?: Pick<ZenoEmailLifecycle, 'isSharedRecord'> | null): string {
  return item?.isSharedRecord ? SHARED_PROJECTS_COLLECTION : LIFECYCLES_COLLECTION;
}

function getCollectionName(isShared?: boolean): string {
  return isShared ? SHARED_PROJECTS_COLLECTION : LIFECYCLES_COLLECTION;
}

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

export type LifecycleRecordKind = 'lifecycle' | 'project';
export type ProjectItemKind =
  | 'thread'
  | 'attachment'
  | 'drive'
  | 'contact'
  | 'task'
  | 'calendar'
  | 'note';

export type LifecyclePriority = 'bassa' | 'normale' | 'alta' | 'urgente';
export type LifecycleReplyStatus = 'none' | 'waiting' | 'replied' | 'overdue';
export type LifecycleEventKind =
  | 'created'
  | 'stage_change'
  | 'task_created'
  | 'drive_linked'
  | 'thread_linked'
  | 'attachment_linked'
  | 'contact_linked'
  | 'calendar_linked'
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

export interface ProjectCollaborator {
  emailHash: string;
  email: string;
  displayName: string;
}

export interface ZenoEmailLifecycle {
  id: string;
  recordKind: LifecycleRecordKind;
  gmailThreadId: string;
  linkedThreadIds: string[];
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
  ownerName?: string;
  sharedWithHashes?: string[];
  sharedWith?: ProjectCollaborator[];
  /** True when backed by the isolated zeno_shared_projects collection. */
  isSharedRecord?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ZenoProjectItem {
  id: string;
  caseId: string;
  ownerUid: string;
  kind: ProjectItemKind;
  title: string;
  subtitle: string;
  refId: string;
  secondaryRefId: string;
  url: string;
  email: string;
  status: string;
  dateMs: number;
  endDateMs: number;
  sizeBytes: number;
  notes: string;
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
  'thread_linked',
  'attachment_linked',
  'contact_linked',
  'calendar_linked',
  'outbound_sent',
  'reply_received',
  'note',
  'closed',
  'reopened',
]);
const PROJECT_ITEM_KIND_SET = new Set<string>([
  'thread',
  'attachment',
  'drive',
  'contact',
  'task',
  'calendar',
  'note',
]);

export const PROJECT_TEMPLATE: ZenoLifecycleTemplate = {
  id: 'project',
  isBuiltIn: true,
  name: 'Progetto',
  description:
    'Contenitore multi-email integrato con allegati, Drive, contatti, attività Google Tasks, note e calendario.',
  iconKey: 'layers',
  accentColor: 'blue',
  keywords: ['progetto', 'commessa', 'cantiere', 'iniziativa'],
  defaultTaskPrefix: 'Aggiornare progetto',
  defaultFollowUpDays: 5,
  outcomeOptions: ['Completato', 'Sospeso / Archiviato', 'Annullato'],
  stages: [
    {
      id: 'aperto',
      label: 'Aperto',
      description: 'Progetto attivo: raccoglie conversazioni, file, contatti, attività e appuntamenti.',
      color: 'blue',
      monitorsReply: false,
      autoOnOutbound: false,
      isTerminal: false,
    },
    {
      id: 'chiuso',
      label: 'Chiuso',
      description: 'Progetto concluso e archiviato.',
      color: 'emerald',
      monitorsReply: false,
      autoOnOutbound: false,
      isTerminal: true,
    },
  ],
};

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

const LIFECYCLE_REQUIRED_KEYS = [
  'id',
  'gmailThreadId',
  'subject',
  'counterpartyName',
  'counterpartyEmail',
  'snippet',
  'templateId',
  'templateName',
  'stageId',
  'stageLabel',
  'stageIndex',
  'stageColor',
  'isClosed',
  'outcome',
  'priority',
  'projectRef',
  'estimatedValue',
  'driveFileId',
  'driveFileName',
  'driveFileUrl',
  'linkedTaskId',
  'linkedTaskTitle',
  'suggestedAction',
  'notes',
  'dueAtMs',
  'monitorsReply',
  'replyStatus',
  'lastOutboundAtMs',
  'lastInboundAtMs',
  'stageEnteredAtMs',
  'historyCount',
  'ownerUid',
  'ownerEmail',
  'ownerEmailHash',
  'createdAt',
  'updatedAt',
];

const LIFECYCLE_ALLOWED_KEYS = new Set([
  ...LIFECYCLE_REQUIRED_KEYS,
  'recordKind',
  'linkedThreadIds',
]);

async function diagnoseLifecyclePermissionError(
  path: string,
  restOps: RestWriteOp[],
  restErrMsg?: string
): Promise<string> {
  try {
    const parts = path.split('/').filter(Boolean);
    const parentPath =
      (parts[0] === LIFECYCLES_COLLECTION || parts[0] === SHARED_PROJECTS_COLLECTION) && parts[1]
        ? `${parts[0]}/${parts[1]}`
        : path;
    const opsSummary = restOps
      .map((op) => {
        const segs = op.path.split('/').filter(Boolean);
        return `${op.type}:${segs.length >= 3 ? segs[segs.length - 2] : 'doc'}`;
      })
      .join(',');
    const parentOp = restOps.find((op) => op.path === parentPath && op.type !== 'delete');
    const sentKeys =
      parentOp && 'data' in parentOp ? Object.keys(parentOp.data).join('+') : 'none';
    const sentHc =
      parentOp && 'data' in parentOp && typeof parentOp.data.historyCount === 'number'
        ? parentOp.data.historyCount
        : '?';

    let restStatus = 'ok';
    let docData: Record<string, unknown> | null = null;
    try {
      const res = await getDocumentRest(parentPath, 4000);
      if (!res) {
        restStatus = 'not_found';
      } else {
        docData = res.data;
      }
    } catch (e) {
      restStatus = `err(${e instanceof Error ? e.message.slice(0, 60) : 'fail'})`;
    }

    const host = typeof window !== 'undefined' ? window.location.host : 'ssr';
    if (!docData) {
      return `diag[host=${host} parent=${restStatus} ops=${opsSummary} sent=${sentKeys} rest=${restErrMsg || 'n/a'}]`;
    }

    const missingKeys = LIFECYCLE_REQUIRED_KEYS.filter((k) => !(k in docData!));
    const extraKeys = Object.keys(docData).filter((k) => !LIFECYCLE_ALLOWED_KEYS.has(k));
    const badInts = ['stageIndex', 'dueAtMs', 'lastOutboundAtMs', 'lastInboundAtMs', 'stageEnteredAtMs', 'historyCount'].filter(
      (k) => typeof docData![k] !== 'number' || !Number.isInteger(docData![k]) || (docData![k] as number) < 0
    );
    const uidMatch = String(docData.ownerUid || '') === String(auth.currentUser?.uid || '');
    const emailLower = String(auth.currentUser?.email || '').trim().toLowerCase();
    const emailMatch = String(docData.ownerEmail || '').toLowerCase() === emailLower;
    let hashMatch = 'n/a';
    try {
      const expectedHash = emailLower ? await emailToPresenceId(emailLower) : '';
      hashMatch = String(String(docData.ownerEmailHash || '') === expectedHash);
    } catch {
      hashMatch = 'err';
    }
    const isClosed = String(docData.isClosed);
    const existingHc = typeof docData.historyCount === 'number' ? docData.historyCount : '?';
    const recordKind = 'recordKind' in docData ? String(docData.recordKind) : 'missing';
    const subjLen = typeof docData.subject === 'string' ? docData.subject.length : -1;
    const notesLen = typeof docData.notes === 'string' ? docData.notes.length : -1;

    return `diag[host=${host} uidMatch=${uidMatch} emailMatch=${emailMatch} hashMatch=${hashMatch} closed=${isClosed} rk=${recordKind} hc=${existingHc}->${sentHc} subjLen=${subjLen} notesLen=${notesLen} miss=${missingKeys.join('+') || 'none'} extra=${extraKeys.join('+') || 'none'} badInt=${badInts.join('+') || 'none'} ops=${opsSummary} sent=${sentKeys} rest=${restErrMsg || 'n/a'}]`;
  } catch {
    return 'diag[unavailable]';
  }
}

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
      const sdkMsg = sdkErr instanceof Error ? sdkErr.message : String(sdkErr || '');
      const isTimeout = sdkMsg === SDK_WRITE_TIMEOUT_ERR;
      const isPermDenied =
        sdkMsg.toLowerCase().includes('permission') ||
        sdkMsg.toLowerCase().includes('insufficient');

      if (isTimeout) {
        await commitRestWrites(restOps, 15000, timeoutMessage);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(eventName));
        }
      } else if (
        isPermDenied &&
        (path.startsWith(LIFECYCLES_COLLECTION) || path.startsWith(SHARED_PROJECTS_COLLECTION))
      ) {
        let restErrMsg = '';
        try {
          await commitRestWrites(restOps, 10000, timeoutMessage);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(eventName));
          }
          return;
        } catch (restErr) {
          restErrMsg = restErr instanceof Error ? restErr.message.slice(0, 120) : 'rest_fail';
        }
        const diag = await diagnoseLifecyclePermissionError(path, restOps, restErrMsg);
        throw new Error(`${sdkMsg} (${diag})`);
      } else {
        throw sdkErr;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function commitParentUpdateThenEvents(params: {
  safeCaseId: string;
  collectionName?: string;
  updateFields: Record<string, unknown>;
  events?: Array<{ id: string; data: Record<string, unknown> }>;
  timeoutMessage: string;
}): Promise<void> {
  const coll = params.collectionName || LIFECYCLES_COLLECTION;
  const docPath = `${coll}/${params.safeCaseId}`;
  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, coll, params.safeCaseId), {
        ...params.updateFields,
        updatedAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: docPath,
        data: {
          ...params.updateFields,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    params.timeoutMessage
  );

  for (const ev of params.events || []) {
    const evPath = `${docPath}/events/${ev.id}`;
    await commitBatchWithFallback(
      () => {
        const batch = writeBatch(db);
        batch.set(doc(db, coll, params.safeCaseId, 'events', ev.id), {
          ...ev.data,
          createdAt: serverTimestamp(),
        });
        return batch;
      },
      [
        {
          type: 'set',
          path: evPath,
          exists: false,
          data: { ...ev.data, createdAt: REST_SERVER_TIMESTAMP },
        },
      ],
      evPath,
      LIFECYCLES_MUTATED_EVENT,
      params.timeoutMessage
    );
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

function nextLifecycleHistoryCount(current: unknown): number {
  return Math.min(2000, toNonNegInt(current, 0) + 1);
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

function asProjectItemKind(raw: unknown): ProjectItemKind {
  const str = String(raw || 'note');
  return PROJECT_ITEM_KIND_SET.has(str) ? (str as ProjectItemKind) : 'note';
}

function sanitizeHttpsUrl(raw: string | undefined): string {
  const cleaned = (raw || '').replace(/[\r\n\t]+/g, '').trim();
  if (!cleaned) return '';
  if (!/^https:\/\//i.test(cleaned)) return '';
  return `https://${cleaned.slice(8)}`.slice(0, 512);
}

async function readLiveLifecycleParent(
  safeCaseId: string,
  fallback: ZenoEmailLifecycle,
  collectionName?: string
): Promise<{
  historyCount: number;
  isClosed: boolean;
  linkedThreadIds: string[];
  stageLabel: string;
  snippet: string;
  dueAtMs: number;
  lastOutboundAtMs: number;
  lastInboundAtMs: number;
  stageEnteredAtMs: number;
  mapped?: ZenoEmailLifecycle;
}> {
  const coll = collectionName || getRecordCollection(fallback);
  const docPath = `${coll}/${safeCaseId}`;
  let raw: Record<string, unknown> | null = null;
  try {
    const rest = await getDocumentRest(docPath, 4500);
    if (rest) raw = rest.data;
  } catch {
    raw = null;
  }
  if (!raw) {
    try {
      const snap = await withTimeout(
        getDocFromServer(doc(db, coll, safeCaseId)),
        3500,
        'SDK_GET_TIMEOUT'
      );
      if (snap.exists()) {
        raw = snap.data() as Record<string, unknown>;
      }
    } catch {
      raw = null;
    }
  }
  if (!raw) {
    return {
      historyCount: toNonNegInt(fallback.historyCount, 0),
      isClosed: Boolean(fallback.isClosed),
      linkedThreadIds: Array.isArray(fallback.linkedThreadIds) ? fallback.linkedThreadIds : [],
      stageLabel: fallback.stageLabel || '',
      snippet: fallback.snippet || '',
      dueAtMs: toNonNegInt(fallback.dueAtMs, 0),
      lastOutboundAtMs: toNonNegInt(fallback.lastOutboundAtMs, 0),
      lastInboundAtMs: toNonNegInt(fallback.lastInboundAtMs, 0),
      stageEnteredAtMs: toNonNegInt(fallback.stageEnteredAtMs, Date.now()),
    };
  }
  const mapped = mapLifecycleDoc(safeCaseId, raw, coll === SHARED_PROJECTS_COLLECTION);
  return {
    historyCount: mapped.historyCount,
    isClosed: mapped.isClosed,
    linkedThreadIds: mapped.linkedThreadIds,
    stageLabel: mapped.stageLabel,
    snippet: mapped.snippet,
    dueAtMs: mapped.dueAtMs,
    lastOutboundAtMs: mapped.lastOutboundAtMs,
    lastInboundAtMs: mapped.lastInboundAtMs,
    stageEnteredAtMs: mapped.stageEnteredAtMs,
    mapped,
  };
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

export function buildProjectDocId(ownerEmailHash: string): string {
  return sanitizeDocId(
    `prj_${ownerEmailHash.slice(0, 10)}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 6)}`,
    'prj'
  );
}

export function caseMatchesThreadId(item: ZenoEmailLifecycle, gmailThreadId: string): boolean {
  if (!gmailThreadId) return false;
  if (Array.isArray(item.linkedThreadIds) && item.linkedThreadIds.includes(gmailThreadId)) {
    return true;
  }
  return Boolean(
    item.gmailThreadId &&
      !item.gmailThreadId.startsWith('none_') &&
      item.gmailThreadId === gmailThreadId
  );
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

export function buildProjectItemId(kind: ProjectItemKind, uniqueKey: string): string {
  const prefixMap: Record<ProjectItemKind, string> = {
    thread: 'th',
    attachment: 'att',
    drive: 'drv',
    contact: 'ct',
    task: 'tk',
    calendar: 'cal',
    note: 'nt',
  };
  const prefix = prefixMap[kind] || 'it';
  return sanitizeDocId(`${prefix}_${uniqueKey}`, prefix);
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

function mapLifecycleDoc(
  id: string,
  data: Record<string, unknown>,
  isSharedRecord = false
): ZenoEmailLifecycle {
  const gmailThreadId = String(data.gmailThreadId || '');
  const recordKind: LifecycleRecordKind =
    data.recordKind === 'project' || data.templateId === 'project' ? 'project' : 'lifecycle';
  const rawLinked = Array.isArray(data.linkedThreadIds)
    ? data.linkedThreadIds.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 80)
    : [];
  const linkedThreadIds =
    rawLinked.length > 0
      ? rawLinked
      : gmailThreadId && !gmailThreadId.startsWith('none_')
      ? [gmailThreadId]
      : [];

  const rawSharedHashes = Array.isArray(data.sharedWithHashes)
    ? data.sharedWithHashes
        .map((h) => String(h || '').trim().toLowerCase())
        .filter((h) => /^[a-f0-9]{64}$/.test(h))
        .slice(0, 25)
    : [];
  const rawSharedWith: ProjectCollaborator[] = Array.isArray(data.sharedWith)
    ? data.sharedWith
        .map((item) => {
          const obj = (item || {}) as Record<string, unknown>;
          const emailHash = String(obj.emailHash || '').trim().toLowerCase();
          const email = normalizeEmailKey(String(obj.email || ''));
          const displayName = String(obj.displayName || email || '').trim().slice(0, 120);
          if (!/^[a-f0-9]{64}$/.test(emailHash) || email.length < 3 || !displayName) return null;
          return { emailHash, email: email.slice(0, 254), displayName };
        })
        .filter((x): x is ProjectCollaborator => Boolean(x))
        .slice(0, 25)
    : [];

  return {
    id,
    recordKind,
    gmailThreadId,
    linkedThreadIds,
    subject: String(data.subject || '(senza oggetto)'),
    counterpartyName: String(data.counterpartyName || ''),
    counterpartyEmail: String(data.counterpartyEmail || ''),
    snippet: String(data.snippet || ''),
    templateId: String(data.templateId || (recordKind === 'project' ? 'project' : 'offerta')),
    templateName: String(
      data.templateName || (recordKind === 'project' ? 'Progetto' : 'Offerta / Preventivo')
    ),
    stageId: String(data.stageId || (recordKind === 'project' ? 'aperto' : 'nuova')),
    stageLabel: String(data.stageLabel || (recordKind === 'project' ? 'Aperto' : 'Nuova')),
    stageIndex: Math.min(9, toNonNegInt(data.stageIndex, 0)),
    stageColor: asColor(data.stageColor, recordKind === 'project' ? 'blue' : 'slate'),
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
    ownerName: typeof data.ownerName === 'string' ? data.ownerName.slice(0, 120) : undefined,
    sharedWithHashes: rawSharedHashes.length > 0 ? rawSharedHashes : undefined,
    sharedWith: rawSharedWith.length > 0 ? rawSharedWith : undefined,
    isSharedRecord,
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapProjectItemDoc(id: string, data: Record<string, unknown>): ZenoProjectItem {
  return {
    id,
    caseId: String(data.caseId || ''),
    ownerUid: String(data.ownerUid || ''),
    kind: asProjectItemKind(data.kind),
    title: String(data.title || 'Elemento'),
    subtitle: String(data.subtitle || ''),
    refId: String(data.refId || ''),
    secondaryRefId: String(data.secondaryRefId || ''),
    url: String(data.url || ''),
    email: String(data.email || ''),
    status: String(data.status || ''),
    dateMs: toNonNegInt(data.dateMs, 0),
    endDateMs: toNonNegInt(data.endDateMs, 0),
    sizeBytes: toNonNegInt(data.sizeBytes, 0),
    notes: String(data.notes || ''),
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

  const safeThreadId = clampText(params.gmailThreadId, 128, caseId);
  const basePayload = {
    id: caseId,
    recordKind: 'lifecycle' as const,
    gmailThreadId: safeThreadId,
    linkedThreadIds: [safeThreadId],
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

  const liveParent = await readLiveLifecycleParent(safeCaseId, params.item);
  const effectiveIsClosed = liveParent.isClosed;
  const effectiveStageLabel = liveParent.stageLabel || params.item.stageLabel;
  const effectiveDueAtMs = liveParent.dueAtMs;
  const effectiveLastOutbound = liveParent.lastOutboundAtMs;
  const effectiveLastInbound = liveParent.lastInboundAtMs;

  // Branch A: Close open lifecycle into terminal stage
  if (!effectiveIsClosed && target.isTerminal) {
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
      fromStageLabel: clampText(effectiveStageLabel, 40),
      toStageLabel: safeStageLabel,
    };
    const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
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
      historyCount: nextHistoryCount,
    };
    await commitParentUpdateThenEvents({
      safeCaseId,
      updateFields,
      events: [{ id: eventId, data: ev }],
      timeoutMessage: 'Chiusura ciclo scaduta: riprova.',
    });
    return;
  }

  // Branch B: Reopen closed lifecycle into a non-terminal stage
  if (effectiveIsClosed) {
    if (target.isTerminal) return;
    const monitorsReply = Boolean(target.monitorsReply);
    const nextDue =
      params.customDueAtMs !== undefined
        ? toNonNegInt(params.customDueAtMs, 0)
        : monitorsReply
        ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, nowMs)
        : effectiveDueAtMs;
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
      fromStageLabel: clampText(effectiveStageLabel, 40),
      toStageLabel: safeStageLabel,
    };
    const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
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
      historyCount: nextHistoryCount,
    };
    await commitParentUpdateThenEvents({
      safeCaseId,
      updateFields,
      events: [{ id: eventId, data: ev }],
      timeoutMessage: 'Riapertura ciclo scaduta: riprova.',
    });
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
      : monitorsReply && effectiveDueAtMs <= nowMs
      ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, nowMs)
      : effectiveDueAtMs;
  const replyStatus: LifecycleReplyStatus = monitorsReply
    ? nextDue > 0 && nextDue <= nowMs
      ? 'overdue'
      : 'waiting'
    : 'none';
  const lastOutboundAtMs = target.autoOnOutbound
    ? Math.max(effectiveLastOutbound, nowMs)
    : effectiveLastOutbound;

  const evTitle = isSwitchingTemplate
    ? clampText(`Ciclo cambiato in "${params.template.name}" → ${safeStageLabel}`, 160)
    : clampText(`Spostata da ${effectiveStageLabel} a ${safeStageLabel}`, 160);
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
    fromStageLabel: clampText(effectiveStageLabel, 40),
    toStageLabel: safeStageLabel,
  };

  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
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
    lastInboundAtMs: effectiveLastInbound,
    historyCount: nextHistoryCount,
  };

  await commitParentUpdateThenEvents({
    safeCaseId,
    updateFields,
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Aggiornamento fase scaduto: riprova.',
  });
}

export async function updateLifecycleDetails(
  item: ZenoEmailLifecycle,
  patch: {
    subject?: string;
    counterpartyName?: string;
    counterpartyEmail?: string;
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
    throw new Error('Riapri la scheda per modificarne i dettagli.');
  }
  const safeCaseId = sanitizeDocId(item.id, 'lc');
  const coll = getRecordCollection(item);
  const docPath = `${coll}/${safeCaseId}`;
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
    subject:
      patch.subject !== undefined
        ? clampText(patch.subject, 240, item.subject || 'Progetto')
        : item.subject,
    counterpartyName:
      patch.counterpartyName !== undefined
        ? clampText(patch.counterpartyName, 120)
        : item.counterpartyName,
    counterpartyEmail:
      patch.counterpartyEmail !== undefined
        ? clampText(normalizeEmailKey(patch.counterpartyEmail), 254)
        : item.counterpartyEmail,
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
      batch.update(doc(db, coll, safeCaseId), {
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
  const coll = getRecordCollection(item);
  const liveParent = await readLiveLifecycleParent(safeCaseId, item, coll);
  if (liveParent.isClosed) {
    throw new Error('Riapri la pratica per aggiungere una nota alla cronologia.');
  }
  const eventId = makeEventId('nt');
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'note' as const,
    title: 'Nota operativa',
    detail: cleanBody,
    fromStageLabel: '',
    toStageLabel: clampText(liveParent.stageLabel || item.stageLabel, 40),
  };

  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);

  await commitParentUpdateThenEvents({
    safeCaseId,
    collectionName: coll,
    updateFields: { historyCount: nextHistoryCount },
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Salvataggio nota scaduto: riprova.',
  });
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
  const liveParent = await readLiveLifecycleParent(safeCaseId, item);
  if (liveParent.isClosed) {
    throw new Error('Riapri la pratica per collegare un’attività.');
  }
  const eventId = makeEventId('tk');
  const linkedTaskId = task ? clampText(task.id, 128) : '';
  const linkedTaskTitle = task ? clampText(task.title, 200) : '';
  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
  const ev = task
    ? {
        id: eventId,
        caseId: safeCaseId,
        ownerUid: actor.uid,
        kind: 'task_created' as const,
        title: 'Attività collegata a Google Tasks',
        detail: clampText(linkedTaskTitle, 1000),
        fromStageLabel: '',
        toStageLabel: clampText(liveParent.stageLabel || item.stageLabel, 40),
      }
    : null;

  await commitParentUpdateThenEvents({
    safeCaseId,
    updateFields: {
      linkedTaskId,
      linkedTaskTitle,
      ...(ev ? { historyCount: nextHistoryCount } : {}),
    },
    events: ev ? [{ id: eventId, data: ev }] : [],
    timeoutMessage: 'Collegamento attività scaduto: riprova.',
  });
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
  const liveParent = await readLiveLifecycleParent(safeCaseId, item);
  if (liveParent.isClosed) {
    throw new Error('Riapri la pratica per collegare un documento.');
  }
  const eventId = makeEventId('dr');
  const driveFileId = file ? clampText(file.id, 128) : '';
  const driveFileName = file ? clampText(file.name, 200) : '';
  const driveFileUrl = file
    ? sanitizeHttpsUrl(file.webViewLink) ||
      (driveFileId ? `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/view` : '')
    : '';
  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
  const ev = file
    ? {
        id: eventId,
        caseId: safeCaseId,
        ownerUid: actor.uid,
        kind: 'drive_linked' as const,
        title: 'Documento Google Drive collegato',
        detail: clampText(driveFileName, 1000),
        fromStageLabel: '',
        toStageLabel: clampText(liveParent.stageLabel || item.stageLabel, 40),
      }
    : null;

  await commitParentUpdateThenEvents({
    safeCaseId,
    updateFields: {
      driveFileId,
      driveFileName,
      driveFileUrl,
      ...(ev ? { historyCount: nextHistoryCount } : {}),
    },
    events: ev ? [{ id: eventId, data: ev }] : [],
    timeoutMessage: 'Collegamento file Drive scaduto: riprova.',
  });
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
  const safeCaseId = sanitizeDocId(params.item.id, 'lc');
  const liveParent = await readLiveLifecycleParent(safeCaseId, params.item);
  if (liveParent.isClosed) return { advancedToLabel: null };
  const outboundIdx = params.template.stages.findIndex((s) => s.autoOnOutbound && !s.isTerminal);
  const shouldAdvance = outboundIdx !== -1 && outboundIdx > params.item.stageIndex;
  const target = shouldAdvance ? params.template.stages[outboundIdx] : null;
  const nextMonitors = target ? Boolean(target.monitorsReply) : params.item.monitorsReply;
  const nextDue =
    nextMonitors && liveParent.dueAtMs <= sentAtMs
      ? addBusinessDaysAtNine(params.template.defaultFollowUpDays || 3, sentAtMs)
      : liveParent.dueAtMs;
  const eventId = makeEventId('out');

  const updateFields = {
    stageId: target ? sanitizeStageId(target.id, outboundIdx) : params.item.stageId,
    stageLabel: target ? clampText(target.label, 40) : (liveParent.stageLabel || params.item.stageLabel),
    stageIndex: target ? outboundIdx : params.item.stageIndex,
    stageColor: target ? asColor(target.color, 'indigo') : params.item.stageColor,
    monitorsReply: nextMonitors,
    replyStatus: (nextMonitors ? 'waiting' : 'none') as LifecycleReplyStatus,
    lastOutboundAtMs: sentAtMs,
    stageEnteredAtMs: target ? sentAtMs : liveParent.stageEnteredAtMs,
    dueAtMs: nextDue,
    snippet: params.snippet ? clampText(params.snippet, 300) : (liveParent.snippet || params.item.snippet),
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
    fromStageLabel: target ? clampText(liveParent.stageLabel || params.item.stageLabel, 40) : '',
    toStageLabel: updateFields.stageLabel,
  };

  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);

  await commitParentUpdateThenEvents({
    safeCaseId,
    updateFields: {
      ...updateFields,
      historyCount: nextHistoryCount,
    },
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Aggiornamento invio email scaduto.',
  });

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
        const liveParent = await readLiveLifecycleParent(safeCaseId, item);
        if (liveParent.isClosed) continue;
        const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
        const ev = {
          id: eventId,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'reply_received' as const,
          title: clampText(`Risposta ricevuta da ${replyInfo.repliedFrom || item.counterpartyName || 'contatto'}`, 160),
          detail: snippet,
          fromStageLabel: '',
          toStageLabel: clampText(liveParent.stageLabel || item.stageLabel, 40),
        };
        await commitParentUpdateThenEvents({
          safeCaseId,
          updateFields: {
            replyStatus: 'replied',
            lastInboundAtMs: repliedAtMs,
            snippet,
            historyCount: nextHistoryCount,
          },
          events: [{ id: eventId, data: ev }],
          timeoutMessage: 'Aggiornamento risposta ricevuta scaduto.',
        });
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

async function deleteCollectionDocWithSubcollections(
  coll: string,
  safeCaseId: string,
  timeoutMessage: string
): Promise<void> {
  const docPath = `${coll}/${safeCaseId}`;
  const [eventIds, itemIds] = await Promise.all([
    withTimeout(
      getDocs(query(collection(db, coll, safeCaseId, 'events'), limit(200))),
      3500,
      'SDK_LIST_TIMEOUT'
    )
      .then((snap) => snap.docs.map((d) => d.id))
      .catch(async () => {
        const rows = await runQueryRest({
          parentPath: docPath,
          collectionId: 'events',
          limit: 200,
        }).catch(() => []);
        return rows.map((r) => r.id);
      }),
    withTimeout(
      getDocs(query(collection(db, coll, safeCaseId, 'items'), limit(250))),
      3500,
      'SDK_LIST_TIMEOUT'
    )
      .then((snap) => snap.docs.map((d) => d.id))
      .catch(async () => {
        const rows = await runQueryRest({
          parentPath: docPath,
          collectionId: 'items',
          limit: 250,
        }).catch(() => []);
        return rows.map((r) => r.id);
      }),
  ]);

  const restOps: RestWriteOp[] = [
    ...eventIds.map((eid) => ({
      type: 'delete' as const,
      path: `${docPath}/events/${eid}`,
    })),
    ...itemIds.map((iid) => ({
      type: 'delete' as const,
      path: `${docPath}/items/${iid}`,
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
        batch.delete(doc(db, coll, safeCaseId, 'events', eid));
      });
      itemIds.forEach((iid) => {
        batch.delete(doc(db, coll, safeCaseId, 'items', iid));
      });
      batch.delete(doc(db, coll, safeCaseId));
      return batch;
    },
    restOps,
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    timeoutMessage
  );
}

export async function deleteEmailLifecycle(
  caseId: string,
  options?: { isSharedRecord?: boolean }
): Promise<void> {
  requireVerifiedUser();
  const safeCaseId = sanitizeDocId(caseId, 'lc');
  if (options?.isSharedRecord) {
    await deleteCollectionDocWithSubcollections(
      SHARED_PROJECTS_COLLECTION,
      safeCaseId,
      'Eliminazione progetto condiviso scaduta: riprova.'
    );
    // Clean up owner's original private backup record in zeno_lifecycles if present.
    await deleteCollectionDocWithSubcollections(
      LIFECYCLES_COLLECTION,
      safeCaseId,
      'Pulizia copia privata progetto scaduta.'
    ).catch(() => {});
    return;
  }
  await deleteCollectionDocWithSubcollections(
    LIFECYCLES_COLLECTION,
    safeCaseId,
    'Eliminazione scheda scaduta: riprova.'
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
  let activeUnsubs: Unsubscribe[] = [];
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
    for (const u of activeUnsubs) u();
    activeUnsubs = [];
    attachedUid = '';
  };

  const attach = async (user: User | null) => {
    if (disposed) return;
    if (!user || !user.emailVerified) {
      stop();
      params.onUpdate([]);
      return;
    }
    if (attachedUid === user.uid && activeUnsubs.length > 0) return;
    stop();
    attachedUid = user.uid;

    const authEmail = normalizeEmailKey(user.email || '');
    const authHash = authEmail ? await emailToPresenceId(authEmail).catch(() => '') : '';
    if (disposed || attachedUid !== user.uid) return;

    const ownedMap = new Map<string, ZenoEmailLifecycle>();
    const sharedMap = new Map<string, ZenoEmailLifecycle>();
    let delivered = false;

    const emitMerged = () => {
      if (disposed) return;
      const merged = new Map<string, ZenoEmailLifecycle>();
      // Owned private docs first, then shared docs override same id so owner collaborates on the single live shared record.
      ownedMap.forEach((v, k) => merged.set(k, v));
      sharedMap.forEach((v, k) => merged.set(k, v));
      const list = Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      params.onUpdate(list);
    };

    const fetchRest = async () => {
      if (disposed || attachedUid !== user.uid) return;
      try {
        const queries = [
          runQueryRest({
            collectionId: LIFECYCLES_COLLECTION,
            filters: [{ fieldPath: 'ownerUid', op: 'EQUAL', value: user.uid }],
            limit: 150,
          }),
        ];
        if (/^[a-f0-9]{64}$/.test(authHash)) {
          queries.push(
            runQueryRest({
              collectionId: SHARED_PROJECTS_COLLECTION,
              filters: [{ fieldPath: 'sharedWithHashes', op: 'ARRAY_CONTAINS', value: authHash }],
              limit: 100,
            }).catch(() => [])
          );
        }
        const [ownedRows, sharedRows = []] = await Promise.all(queries);
        if (disposed) return;
        ownedMap.clear();
        ownedRows.forEach((r) => ownedMap.set(r.id, mapLifecycleDoc(r.id, r.data, false)));
        sharedMap.clear();
        sharedRows.forEach((r) => sharedMap.set(r.id, mapLifecycleDoc(r.id, r.data, true)));
        emitMerged();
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

    const qOwned = query(
      collection(db, LIFECYCLES_COLLECTION),
      where('ownerUid', '==', user.uid),
      limit(150)
    );
    activeUnsubs.push(
      onSnapshot(
        qOwned,
        (snap) => {
          if (disposed) return;
          delivered = true;
          ownedMap.clear();
          snap.docs.forEach((d) => {
            ownedMap.set(d.id, mapLifecycleDoc(d.id, d.data() as Record<string, unknown>));
          });
          emitMerged();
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
      )
    );

    if (/^[a-f0-9]{64}$/.test(authHash)) {
      const qShared = query(
        collection(db, SHARED_PROJECTS_COLLECTION),
        where('sharedWithHashes', 'array-contains', authHash),
        limit(100)
      );
      activeUnsubs.push(
        onSnapshot(
          qShared,
          (snap) => {
            if (disposed) return;
            delivered = true;
            sharedMap.clear();
            snap.docs.forEach((d) => {
              sharedMap.set(d.id, mapLifecycleDoc(d.id, d.data() as Record<string, unknown>, true));
            });
            emitMerged();
          },
          () => {
            // Non-fatal fallback: keep owned projects and lifecycles active
          }
        )
      );
    }
  };

  if (auth.currentUser?.emailVerified) {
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
  onError?: (err: unknown) => void,
  isSharedRecord = false
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;
  const coll = getCollectionName(isSharedRecord);
  const safeId = sanitizeDocId(caseId, 'lc');
  const path = `${coll}/${safeId}/events`;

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
          parentPath: `${coll}/${safeId}`,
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
      collection(db, coll, safeId, 'events'),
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

// =========================================================
// PROGETTI INTEGRATI (MULTI-THREAD, FILE, CONTATTI, TASK, CALENDAR)
// =========================================================

interface ExtractedThreadResources {
  contacts: Array<{ id: string; name: string; email: string }>;
  attachments: Array<{
    id: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    messageId: string;
    attachmentId: string;
    threadId: string;
    dateMs: number;
    fromName: string;
  }>;
  driveLinks: Array<{
    id: string;
    fileId: string;
    name: string;
    url: string;
    kindLabel: string;
  }>;
}

export function extractThreadResourcesForProject(
  thread: ThreadSummary,
  selfEmail: string
): ExtractedThreadResources {
  const selfLower = normalizeEmailKey(selfEmail);
  const contactMap = new Map<string, { id: string; name: string; email: string }>();
  const attachmentList: ExtractedThreadResources['attachments'] = [];
  const seenAtt = new Set<string>();
  const driveMap = new Map<string, ExtractedThreadResources['driveLinks'][number]>();

  const registerAddr = (rawName: string, rawEmail: string) => {
    const email = normalizeEmailKey(rawEmail);
    if (!email || !email.includes('@') || email === selfLower) return;
    const cleanName = clampText(rawName || email.split('@')[0], 120, email);
    if (!contactMap.has(email) && contactMap.size < 12) {
      contactMap.set(email, {
        id: buildProjectItemId('contact', email),
        name: cleanName,
        email: clampText(email, 254),
      });
    }
  };

  const messages =
    thread.messages && thread.messages.length > 0 ? thread.messages : [thread.lastMessage];

  for (const msg of messages) {
    if (!msg) continue;
    registerAddr(msg.fromName || '', msg.fromEmail || '');
    for (const rawHeader of [msg.to, msg.cc]) {
      for (const token of splitEmailHeaderList(rawHeader)) {
        const parsed = parseEmailAddress(token);
        registerAddr(parsed.name, parsed.email);
      }
    }

    for (let idx = 0; idx < (msg.attachments || []).length; idx++) {
      const att = msg.attachments[idx];
      if (!att || !att.attachmentId || !att.filename) continue;
      const dedupeKey = `${msg.id}:${att.attachmentId}:${att.filename}`;
      if (seenAtt.has(dedupeKey) || attachmentList.length >= 16) continue;
      seenAtt.add(dedupeKey);
      attachmentList.push({
        id: buildProjectItemId('attachment', `${msg.id.slice(0, 20)}_${idx}_${att.filename.slice(0, 14)}`),
        filename: clampText(att.filename, 240, 'allegato'),
        mimeType: clampText(att.mimeType || 'application/octet-stream', 180),
        sizeBytes: toNonNegInt(att.size, 0),
        messageId: clampText(msg.id, 180),
        attachmentId: clampText(att.attachmentId, 180),
        threadId: clampText(thread.id, 180),
        dateMs: toNonNegInt(msg.internalDate, Date.now()),
        fromName: clampText(msg.fromName || msg.fromEmail || '', 120),
      });
    }

    const docLinks = extractWorkspaceDocLinksFromMessage(msg.htmlBody, msg.textBody);
    for (const link of docLinks) {
      if (driveMap.has(link.fileId) || driveMap.size >= 10) continue;
      const kindLabel =
        link.kind === 'spreadsheets'
          ? 'Google Fogli'
          : link.kind === 'presentation'
          ? 'Google Presentazioni'
          : 'Google Docs';
      driveMap.set(link.fileId, {
        id: buildProjectItemId('drive', link.fileId),
        fileId: clampText(link.fileId, 180),
        name: clampText(link.label || kindLabel, 240, kindLabel),
        url: sanitizeHttpsUrl(link.originalUrl),
        kindLabel,
      });
    }
  }

  return {
    contacts: Array.from(contactMap.values()),
    attachments: attachmentList,
    driveLinks: Array.from(driveMap.values()),
  };
}

function buildProjectItemPayload(params: {
  id: string;
  caseId: string;
  ownerUid: string;
  kind: ProjectItemKind;
  title: string;
  subtitle?: string;
  refId?: string;
  secondaryRefId?: string;
  url?: string;
  email?: string;
  status?: string;
  dateMs?: number;
  endDateMs?: number;
  sizeBytes?: number;
  notes?: string;
}): Record<string, unknown> {
  return {
    id: sanitizeDocId(params.id, 'it'),
    caseId: sanitizeDocId(params.caseId, 'lc'),
    ownerUid: clampText(params.ownerUid, 128),
    kind: params.kind,
    title: clampText(params.title, 240, 'Elemento'),
    subtitle: clampText(params.subtitle || '', 300),
    refId: clampText(params.refId || '', 200),
    secondaryRefId: clampText(params.secondaryRefId || '', 200),
    url: sanitizeHttpsUrl(params.url),
    email: clampText(normalizeEmailKey(params.email || ''), 254),
    status: clampText(params.status || '', 60),
    dateMs: toNonNegInt(params.dateMs ?? 0, 0),
    endDateMs: toNonNegInt(params.endDateMs ?? 0, 0),
    sizeBytes: toNonNegInt(params.sizeBytes ?? 0, 0),
    notes: clampText(params.notes || '', 2000),
  };
}

async function listExistingProjectItemIds(
  caseId: string,
  collectionName = LIFECYCLES_COLLECTION
): Promise<{ ids: Set<string>; complete: boolean }> {
  const safeCaseId = sanitizeDocId(caseId, 'lc');
  const docPath = `${collectionName}/${safeCaseId}`;
  try {
    const rows = await runQueryRest({
      parentPath: docPath,
      collectionId: 'items',
      limit: 250,
    });
    return {
      ids: new Set(rows.map((r) => r.id)),
      complete: rows.length < 250,
    };
  } catch {
    try {
      const snap = await withTimeout(
        getDocs(query(collection(db, collectionName, safeCaseId, 'items'), limit(250))),
        3500,
        'SDK_LIST_TIMEOUT'
      );
      return {
        ids: new Set(snap.docs.map((d) => d.id)),
        complete: snap.docs.length < 250,
      };
    } catch {
      return { ids: new Set<string>(), complete: false };
    }
  }
}

async function projectItemExists(
  safeCaseId: string,
  safeItemId: string,
  collectionName = LIFECYCLES_COLLECTION
): Promise<boolean> {
  const itemPath = `${collectionName}/${safeCaseId}/items/${safeItemId}`;
  try {
    const rest = await getDocumentRest(itemPath, 4000);
    return Boolean(rest);
  } catch {
    try {
      const snap = await withTimeout(
        getDocFromServer(doc(db, collectionName, safeCaseId, 'items', safeItemId)),
        3000,
        'SDK_GET_TIMEOUT'
      );
      return snap.exists();
    } catch {
      return false;
    }
  }
}

async function commitProjectItemChunks(
  safeCaseId: string,
  items: Array<{ id: string; payload: Record<string, unknown> }>,
  timeoutMessage: string,
  collectionName = LIFECYCLES_COLLECTION
): Promise<void> {
  const docPath = `${collectionName}/${safeCaseId}`;
  // Keep each follow-up batch <= 3 items (<= 9 rule lookups) to stay safely under both 10 and 20 lookup caps.
  for (let i = 0; i < items.length; i += 3) {
    const chunk = items.slice(i, i + 3);
    try {
      await commitBatchWithFallback(
        () => {
          const batch = writeBatch(db);
          for (const it of chunk) {
            batch.set(doc(db, collectionName, safeCaseId, 'items', it.id), {
              ...it.payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          return batch;
        },
        chunk.map((it) => ({
          type: 'set' as const,
          path: `${docPath}/items/${it.id}`,
          exists: false,
          data: {
            ...it.payload,
            createdAt: REST_SERVER_TIMESTAMP,
            updatedAt: REST_SERVER_TIMESTAMP,
          },
        })),
        `${docPath}/items/${chunk[0].id}`,
        LIFECYCLES_MUTATED_EVENT,
        timeoutMessage
      );
    } catch {
      // Fallback per-item so an already-existing item never blocks new items in the same chunk.
      for (const it of chunk) {
        const already = await projectItemExists(safeCaseId, it.id, collectionName);
        if (already) continue;
        await commitBatchWithFallback(
          () => {
            const batch = writeBatch(db);
            batch.set(doc(db, collectionName, safeCaseId, 'items', it.id), {
              ...it.payload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return batch;
          },
          [
            {
              type: 'set' as const,
              path: `${docPath}/items/${it.id}`,
              exists: false,
              data: {
                ...it.payload,
                createdAt: REST_SERVER_TIMESTAMP,
                updatedAt: REST_SERVER_TIMESTAMP,
              },
            },
          ],
          `${docPath}/items/${it.id}`,
          LIFECYCLES_MUTATED_EVENT,
          timeoutMessage
        );
      }
    }
  }
}

export async function createProjectCard(params: {
  name: string;
  thread?: ThreadSummary | null;
  counterpartyName?: string;
  counterpartyEmail?: string;
  priority: LifecyclePriority;
  projectRef?: string;
  estimatedValue?: string;
  suggestedAction?: string;
  notes?: string;
  dueAtMs?: number;
  linkedTaskId?: string;
  linkedTaskTitle?: string;
  selfEmail: string;
}): Promise<{ caseId: string }> {
  const actor = requireVerifiedUser();
  const ownerEmailHash = await emailToPresenceId(actor.email);
  if (!/^[a-f0-9]{64}$/.test(ownerEmailHash)) {
    throw new Error('Impossibile verificare il profilo per il salvataggio.');
  }

  const caseId = buildProjectDocId(ownerEmailHash);
  const docPath = `${LIFECYCLES_COLLECTION}/${caseId}`;
  const nowMs = Date.now();
  const dueAtMs = toNonNegInt(params.dueAtMs ?? 0, 0);
  const hasThread = Boolean(params.thread?.id);
  const thread = params.thread || null;
  const cp = thread
    ? detectCounterparty(
        {
          messages: thread.messages,
          lastMessage: thread.lastMessage,
        },
        params.selfEmail || actor.email
      )
    : {
        name: clampText(params.counterpartyName || '', 120),
        email: clampText(normalizeEmailKey(params.counterpartyEmail || ''), 254),
      };

  const hasTask = Boolean(params.linkedTaskId && params.linkedTaskTitle);
  const linkedThreadIds = thread ? [clampText(thread.id, 128)] : [];

  const subItems: Array<{ id: string; payload: Record<string, unknown> }> = [];
  if (thread) {
    const last = thread.lastMessage;
    const threadItemId = buildProjectItemId('thread', thread.id);
    subItems.push({
      id: threadItemId,
      payload: buildProjectItemPayload({
        id: threadItemId,
        caseId,
        ownerUid: actor.uid,
        kind: 'thread',
        title: last.subject || '(senza oggetto)',
        subtitle: `${last.fromName || last.fromEmail} · ${thread.messages?.length || 1} msg`,
        refId: thread.id,
        secondaryRefId: last.id || '',
        email: last.fromEmail || '',
        dateMs: toNonNegInt(last.internalDate, nowMs),
        notes: thread.snippet || last.snippet || '',
      }),
    });

    const extracted = extractThreadResourcesForProject(thread, params.selfEmail || actor.email);
    for (const c of extracted.contacts.slice(0, 8)) {
      subItems.push({
        id: c.id,
        payload: buildProjectItemPayload({
          id: c.id,
          caseId,
          ownerUid: actor.uid,
          kind: 'contact',
          title: c.name,
          subtitle: 'Partecipante email',
          refId: c.email,
          email: c.email,
          dateMs: nowMs,
        }),
      });
    }
    for (const att of extracted.attachments.slice(0, 10)) {
      subItems.push({
        id: att.id,
        payload: buildProjectItemPayload({
          id: att.id,
          caseId,
          ownerUid: actor.uid,
          kind: 'attachment',
          title: att.filename,
          subtitle: `${att.fromName || 'Allegato'} · ${att.mimeType}`,
          refId: `${att.messageId}::${att.attachmentId}`.slice(0, 200),
          secondaryRefId: att.threadId,
          status: att.mimeType.slice(0, 60),
          dateMs: att.dateMs,
          sizeBytes: att.sizeBytes,
          notes: `msg:${att.messageId}|att:${att.attachmentId}`.slice(0, 2000),
        }),
      });
    }
    for (const drv of extracted.driveLinks.slice(0, 6)) {
      subItems.push({
        id: drv.id,
        payload: buildProjectItemPayload({
          id: drv.id,
          caseId,
          ownerUid: actor.uid,
          kind: 'drive',
          title: drv.name,
          subtitle: drv.kindLabel,
          refId: drv.fileId,
          secondaryRefId: drv.kindLabel,
          url: drv.url,
          dateMs: nowMs,
        }),
      });
    }
  } else if (cp.email || cp.name) {
    const cid = buildProjectItemId('contact', cp.email || cp.name);
    subItems.push({
      id: cid,
      payload: buildProjectItemPayload({
        id: cid,
        caseId,
        ownerUid: actor.uid,
        kind: 'contact',
        title: cp.name || cp.email,
        subtitle: 'Referente progetto',
        refId: cp.email || cp.name,
        email: cp.email,
        dateMs: nowMs,
      }),
    });
  }

  if (hasTask && params.linkedTaskId && params.linkedTaskTitle) {
    const tkItemId = buildProjectItemId('task', params.linkedTaskId);
    subItems.push({
      id: tkItemId,
      payload: buildProjectItemPayload({
        id: tkItemId,
        caseId,
        ownerUid: actor.uid,
        kind: 'task',
        title: params.linkedTaskTitle,
        subtitle: 'Google Tasks',
        refId: params.linkedTaskId,
        secondaryRefId: '@default',
        status: 'needsAction',
        dateMs: dueAtMs || nowMs,
      }),
    });
  }

  const basePayload = {
    id: caseId,
    recordKind: 'project' as const,
    gmailThreadId: thread ? clampText(thread.id, 128, caseId) : `none_${caseId.slice(0, 24)}`,
    linkedThreadIds,
    subject: clampText(params.name, 240, 'Nuovo progetto'),
    counterpartyName: clampText(params.counterpartyName || cp.name, 120),
    counterpartyEmail: clampText(normalizeEmailKey(params.counterpartyEmail || cp.email), 254),
    snippet: clampText(
      thread ? thread.snippet || thread.lastMessage.snippet || '' : params.notes || '',
      300
    ),
    templateId: 'project',
    templateName: 'Progetto',
    stageId: 'aperto',
    stageLabel: 'Aperto',
    stageIndex: 0,
    stageColor: 'blue' as const,
    isClosed: false,
    outcome: '',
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
    monitorsReply: false,
    replyStatus: 'none' as const,
    lastOutboundAtMs: 0,
    lastInboundAtMs: thread ? toNonNegInt(thread.lastMessage?.internalDate ?? nowMs, nowMs) : nowMs,
    stageEnteredAtMs: nowMs,
    historyCount: hasTask ? 2 : 1,
    ownerUid: actor.uid,
    ownerEmail: actor.email,
    ownerEmailHash,
  };

  const createdEventId = makeEventId('ev');
  const createdEvent = {
    id: createdEventId,
    caseId,
    ownerUid: actor.uid,
    kind: 'created' as const,
    title: clampText(`Progetto “${basePayload.subject}” creato (Aperto)`, 160),
    detail: clampText(
      [
        hasThread ? `Email collegata: ${thread?.lastMessage.subject || ''}` : 'Progetto creato',
        basePayload.projectRef ? `Rif. ${basePayload.projectRef}` : '',
        basePayload.estimatedValue ? `Valore ${basePayload.estimatedValue}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      1000
    ),
    fromStageLabel: '',
    toStageLabel: 'Aperto',
  };

  const taskEventId = hasTask ? makeEventId('tk') : '';
  const taskEvent = hasTask
    ? {
        id: taskEventId,
        caseId,
        ownerUid: actor.uid,
        kind: 'task_created' as const,
        title: 'Attività creata in Google Tasks',
        detail: clampText(basePayload.linkedTaskTitle, 1000),
        fromStageLabel: '',
        toStageLabel: 'Aperto',
      }
    : null;

  const firstBatchItemCount = hasTask ? 1 : 2;
  const initialSubItems = subItems.slice(0, firstBatchItemCount);
  const remainingSubItems = subItems.slice(firstBatchItemCount);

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
      data: { ...createdEvent, createdAt: REST_SERVER_TIMESTAMP },
    },
    ...(taskEvent
      ? [
          {
            type: 'set' as const,
            path: `${docPath}/events/${taskEventId}`,
            exists: false,
            data: { ...taskEvent, createdAt: REST_SERVER_TIMESTAMP },
          },
        ]
      : []),
    ...initialSubItems.map((it) => ({
      type: 'set' as const,
      path: `${docPath}/items/${it.id}`,
      exists: false,
      data: {
        ...it.payload,
        createdAt: REST_SERVER_TIMESTAMP,
        updatedAt: REST_SERVER_TIMESTAMP,
      },
    })),
  ];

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
      for (const it of initialSubItems) {
        batch.set(doc(db, LIFECYCLES_COLLECTION, caseId, 'items', it.id), {
          ...it.payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return batch;
    },
    restOps,
    docPath,
    LIFECYCLES_MUTATED_EVENT,
    'Creazione progetto scaduta: verifica la connessione e riprova.'
  );

  if (remainingSubItems.length > 0) {
    await commitProjectItemChunks(
      caseId,
      remainingSubItems,
      'Salvataggio risorse iniziali del progetto scaduto: riprova.'
    );
  }

  return { caseId };
}

export async function toggleProjectStatus(params: {
  project: ZenoEmailLifecycle;
  nextClosed: boolean;
  outcome?: string;
  note?: string;
}): Promise<void> {
  const actor = requireVerifiedUser();
  const safeCaseId = sanitizeDocId(params.project.id, 'prj');
  const coll = getRecordCollection(params.project);
  const liveParent = await readLiveLifecycleParent(safeCaseId, params.project, coll);
  const eventId = makeEventId(params.nextClosed ? 'cls' : 'rop');
  const nowMs = Date.now();
  const noteText = clampText(params.note || '', 1000);

  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);

  if (params.nextClosed && !liveParent.isClosed) {
    const cleanOutcome = clampText(params.outcome || 'Completato', 60);
    const updateFields = {
      stageId: 'chiuso',
      stageLabel: 'Chiuso',
      stageIndex: 1,
      stageColor: 'emerald' as const,
      isClosed: true,
      outcome: cleanOutcome,
      monitorsReply: false,
      replyStatus: 'none' as const,
      stageEnteredAtMs: nowMs,
      historyCount: nextHistoryCount,
    };
    const ev = {
      id: eventId,
      caseId: safeCaseId,
      ownerUid: actor.uid,
      kind: 'closed' as const,
      title: clampText(`Progetto chiuso · ${cleanOutcome}`, 160),
      detail: noteText,
      fromStageLabel: 'Aperto',
      toStageLabel: 'Chiuso',
    };
    await commitParentUpdateThenEvents({
      safeCaseId,
      collectionName: coll,
      updateFields,
      events: [{ id: eventId, data: ev }],
      timeoutMessage: 'Chiusura progetto scaduta: riprova.',
    });
  } else if (!params.nextClosed && liveParent.isClosed) {
    const updateFields = {
      stageId: 'aperto',
      stageLabel: 'Aperto',
      stageIndex: 0,
      stageColor: 'blue' as const,
      isClosed: false,
      outcome: '',
      monitorsReply: false,
      replyStatus: 'none' as const,
      stageEnteredAtMs: nowMs,
      dueAtMs: liveParent.dueAtMs,
      historyCount: nextHistoryCount,
    };
    const ev = {
      id: eventId,
      caseId: safeCaseId,
      ownerUid: actor.uid,
      kind: 'reopened' as const,
      title: 'Progetto riaperto (Aperto)',
      detail: noteText,
      fromStageLabel: 'Chiuso',
      toStageLabel: 'Aperto',
    };
    await commitParentUpdateThenEvents({
      safeCaseId,
      collectionName: coll,
      updateFields,
      events: [{ id: eventId, data: ev }],
      timeoutMessage: 'Riapertura progetto scaduta: riprova.',
    });
  }
}

export function encodeItemStageStatus(stageId: string, stageLabel?: string): string {
  const sid = clampText(stageId, 28);
  if (!sid) return '';
  const lbl = clampText(stageLabel || '', 28);
  return lbl ? `${sid}|${lbl}`.slice(0, 60) : sid;
}

export function decodeItemStageStatus(
  status?: string,
  template?: ZenoLifecycleTemplate | null
): { stageId: string; stageLabel: string } | null {
  const raw = (status || '').trim();
  if (!raw) return null;
  const pipeIdx = raw.indexOf('|');
  const sid = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim();
  const storedLabel = (pipeIdx >= 0 ? raw.slice(pipeIdx + 1) : '').trim();
  const matchedStage = template?.stages.find(
    (s) => s.id === sid || s.label.toLowerCase() === raw.toLowerCase()
  );
  if (matchedStage) {
    return { stageId: matchedStage.id, stageLabel: matchedStage.label };
  }
  if (storedLabel) return { stageId: sid, stageLabel: storedLabel };
  return { stageId: sid, stageLabel: sid };
}

export async function addThreadToProject(params: {
  project: ZenoEmailLifecycle;
  thread: ThreadSummary;
  selfEmail: string;
  includeResources?: boolean;
  stageId?: string;
  stageLabel?: string;
}): Promise<{
  alreadyLinked: boolean;
  addedAttachments: number;
  addedDriveLinks: number;
  addedContacts: number;
}> {
  const actor = requireVerifiedUser();
  if (params.project.isClosed) {
    throw new Error('Riapri la scheda prima di aggiungere nuove email.');
  }

  const safeCaseId = sanitizeDocId(params.project.id, 'prj');
  const coll = getRecordCollection(params.project);
  const cleanThreadId = clampText(params.thread.id, 128);
  if (!cleanThreadId) {
    throw new Error('Thread email non valido.');
  }

  const [liveParent, listing] = await Promise.all([
    readLiveLifecycleParent(safeCaseId, params.project, coll),
    listExistingProjectItemIds(safeCaseId, coll),
  ]);

  if (liveParent.isClosed) {
    throw new Error('Riapri la scheda prima di aggiungere nuove email.');
  }

  const existingIds = new Set(liveParent.linkedThreadIds || params.project.linkedThreadIds || []);
  const primaryThreadId =
    params.project.gmailThreadId && !params.project.gmailThreadId.startsWith('none_')
      ? params.project.gmailThreadId
      : '';
  if (primaryThreadId) {
    existingIds.add(primaryThreadId);
  }
  const threadItemId = buildProjectItemId('thread', cleanThreadId);
  const existingSubIds = listing.ids;
  if (!listing.complete && !existingSubIds.has(threadItemId)) {
    if (await projectItemExists(safeCaseId, threadItemId, coll)) {
      existingSubIds.add(threadItemId);
    }
  }

  if (existingIds.has(cleanThreadId) && existingSubIds.has(threadItemId)) {
    return {
      alreadyLinked: true,
      addedAttachments: 0,
      addedDriveLinks: 0,
      addedContacts: 0,
    };
  }

  const nextThreadIds = Array.from(new Set([...existingIds, cleanThreadId])).slice(0, 80);
  const nowMs = Date.now();
  const last = params.thread.lastMessage;
  const candidateSubCreates: Array<{
    id: string;
    kind: ProjectItemKind;
    payload: Record<string, unknown>;
  }> = [];

  // If this is a legacy Email Lifecycle whose primary email didn't have a subcollection item yet,
  // seed it cleanly so the user sees all conversations & their stages together.
  if (
    params.project.recordKind !== 'project' &&
    primaryThreadId &&
    primaryThreadId !== cleanThreadId
  ) {
    const primaryItemId = buildProjectItemId('thread', primaryThreadId);
    const primaryExists =
      existingSubIds.has(primaryItemId) ||
      (!listing.complete && (await projectItemExists(safeCaseId, primaryItemId, coll)));
    if (!primaryExists) {
      existingSubIds.add(primaryItemId);
      candidateSubCreates.push({
        id: primaryItemId,
        kind: 'thread',
        payload: buildProjectItemPayload({
          id: primaryItemId,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'thread',
          title: params.project.subject || '(senza oggetto)',
          subtitle:
            params.project.counterpartyName ||
            params.project.counterpartyEmail ||
            'Email iniziale',
          refId: primaryThreadId,
          email: params.project.counterpartyEmail || '',
          status: encodeItemStageStatus(
            params.project.stageId,
            liveParent.stageLabel || params.project.stageLabel
          ),
          dateMs: toNonNegInt(params.project.createdAtMs, nowMs),
          notes: liveParent.snippet || params.project.snippet || '',
        }),
      });
    }
  }

  const resolvedStageStatus = params.stageId
    ? encodeItemStageStatus(params.stageId, params.stageLabel)
    : encodeItemStageStatus(
        params.project.stageId,
        liveParent.stageLabel || params.project.stageLabel
      );

  if (!existingSubIds.has(threadItemId)) {
    existingSubIds.add(threadItemId);
    const plainPreview = (
      last.textBody ||
      (last.htmlBody ? last.htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '') ||
      params.thread.snippet ||
      last.snippet ||
      ''
    ).trim();
    candidateSubCreates.push({
      id: threadItemId,
      kind: 'thread',
      payload: buildProjectItemPayload({
        id: threadItemId,
        caseId: safeCaseId,
        ownerUid: actor.uid,
        kind: 'thread',
        title: last.subject || '(senza oggetto)',
        subtitle: `${last.fromName || last.fromEmail} · ${params.thread.messages?.length || 1} msg`,
        refId: cleanThreadId,
        secondaryRefId: last.id || '',
        email: last.fromEmail || '',
        status: resolvedStageStatus,
        dateMs: toNonNegInt(last.internalDate, nowMs),
        notes: plainPreview.slice(0, 1900),
      }),
    });
  }

  if (params.includeResources !== false) {
    const extracted = extractThreadResourcesForProject(
      params.thread,
      params.selfEmail || actor.email
    );
    for (const c of extracted.contacts) {
      if (existingSubIds.has(c.id)) continue;
      existingSubIds.add(c.id);
      candidateSubCreates.push({
        id: c.id,
        kind: 'contact',
        payload: buildProjectItemPayload({
          id: c.id,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'contact',
          title: c.name,
          subtitle: 'Partecipante email',
          refId: c.email,
          email: c.email,
          dateMs: nowMs,
        }),
      });
    }
    for (const att of extracted.attachments) {
      if (existingSubIds.has(att.id)) continue;
      existingSubIds.add(att.id);
      candidateSubCreates.push({
        id: att.id,
        kind: 'attachment',
        payload: buildProjectItemPayload({
          id: att.id,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'attachment',
          title: att.filename,
          subtitle: `${att.fromName || 'Allegato'} · ${att.mimeType}`,
          refId: `${att.messageId}::${att.attachmentId}`.slice(0, 200),
          secondaryRefId: att.threadId,
          status: att.mimeType.slice(0, 60),
          dateMs: att.dateMs,
          sizeBytes: att.sizeBytes,
          notes: `msg:${att.messageId}|att:${att.attachmentId}`.slice(0, 2000),
        }),
      });
    }
    for (const drv of extracted.driveLinks) {
      if (existingSubIds.has(drv.id)) continue;
      existingSubIds.add(drv.id);
      candidateSubCreates.push({
        id: drv.id,
        kind: 'drive',
        payload: buildProjectItemPayload({
          id: drv.id,
          caseId: safeCaseId,
          ownerUid: actor.uid,
          kind: 'drive',
          title: drv.name,
          subtitle: drv.kindLabel,
          refId: drv.fileId,
          secondaryRefId: drv.kindLabel,
          url: drv.url,
          dateMs: nowMs,
        }),
      });
    }
  }

  let subCreates = candidateSubCreates.slice(0, 35);
  if (!listing.complete && subCreates.length > 0) {
    const existenceChecks = await Promise.all(
      subCreates.map(async (it) => ({
        it,
        exists: it.id === threadItemId ? false : await projectItemExists(safeCaseId, it.id, coll),
      }))
    );
    subCreates = existenceChecks.filter((entry) => !entry.exists).map((entry) => entry.it);
  }

  const addedAttachments = subCreates.filter((s) => s.kind === 'attachment').length;
  const addedDriveLinks = subCreates.filter((s) => s.kind === 'drive').length;
  const addedContacts = subCreates.filter((s) => s.kind === 'contact').length;

  const eventId = makeEventId('th');
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'thread_linked' as const,
    title: clampText(`Conversazione collegata: ${last.subject || '(senza oggetto)'}`, 160),
    detail: clampText(
      [
        last.fromName || last.fromEmail,
        params.stageLabel ? `Fase: ${params.stageLabel}` : '',
        addedAttachments > 0 ? `+${addedAttachments} allegati` : '',
        addedDriveLinks > 0 ? `+${addedDriveLinks} file Drive` : '',
        addedContacts > 0 ? `+${addedContacts} contatti` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      1000
    ),
    fromStageLabel: '',
    toStageLabel: clampText(
      params.stageLabel || liveParent.stageLabel || params.project.stageLabel || 'Aperto',
      40
    ),
  };

  const nextSnippet = clampText(
    params.thread.snippet || last.snippet || liveParent.snippet || params.project.snippet,
    300
  );

  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);

  await commitParentUpdateThenEvents({
    safeCaseId,
    collectionName: coll,
    updateFields: {
      linkedThreadIds: nextThreadIds,
      snippet: nextSnippet,
      historyCount: nextHistoryCount,
    },
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Collegamento conversazione scaduto: riprova.',
  });

  if (subCreates.length > 0) {
    await commitProjectItemChunks(
      safeCaseId,
      subCreates,
      'Salvataggio risorse collegate alla conversazione scaduto: riprova.',
      coll
    );
  }

  return {
    alreadyLinked: false,
    addedAttachments,
    addedDriveLinks,
    addedContacts,
  };
}

export async function removeThreadFromProject(
  project: ZenoEmailLifecycle,
  gmailThreadId: string,
  itemDocId?: string
): Promise<void> {
  const actor = requireVerifiedUser();
  if (project.isClosed) {
    throw new Error('Riapri la scheda per scollegare una conversazione.');
  }
  const safeCaseId = sanitizeDocId(project.id, 'prj');
  const coll = getRecordCollection(project);
  const docPath = `${coll}/${safeCaseId}`;
  const liveParent = await readLiveLifecycleParent(safeCaseId, project, coll);
  if (liveParent.isClosed) {
    throw new Error('Riapri la scheda per scollegare una conversazione.');
  }
  const targetItemId = sanitizeDocId(
    itemDocId || buildProjectItemId('thread', gmailThreadId),
    'th'
  );
  const nextThreadIds = (liveParent.linkedThreadIds || project.linkedThreadIds || []).filter(
    (id) => id !== gmailThreadId
  );
  const eventId = makeEventId('nt');
  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: 'note' as const,
    title: 'Conversazione scollegata',
    detail: clampText(gmailThreadId, 1000),
    fromStageLabel: '',
    toStageLabel: clampText(liveParent.stageLabel || project.stageLabel || 'Aperto', 40),
  };

  await commitParentUpdateThenEvents({
    safeCaseId,
    collectionName: coll,
    updateFields: {
      linkedThreadIds: nextThreadIds,
      historyCount: nextHistoryCount,
    },
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Scollegamento conversazione scaduto: riprova.',
  });

  const itemPath = `${docPath}/items/${targetItemId}`;
  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, coll, safeCaseId, 'items', targetItemId));
      return batch;
    },
    [{ type: 'delete', path: itemPath }],
    itemPath,
    LIFECYCLES_MUTATED_EVENT,
    'Rimozione conversazione scaduta: riprova.'
  );
}

export async function addProjectItem(
  project: ZenoEmailLifecycle,
  draft: {
    kind: ProjectItemKind;
    uniqueKey?: string;
    title: string;
    subtitle?: string;
    refId?: string;
    secondaryRefId?: string;
    url?: string;
    email?: string;
    status?: string;
    dateMs?: number;
    endDateMs?: number;
    sizeBytes?: number;
    notes?: string;
    eventTitle?: string;
  }
): Promise<{ itemId: string; alreadyExisted: boolean }> {
  const actor = requireVerifiedUser();
  if (project.isClosed) {
    throw new Error('Riapri la scheda per aggiungere elementi.');
  }
  const safeCaseId = sanitizeDocId(project.id, 'prj');
  const coll = getRecordCollection(project);
  const docPath = `${coll}/${safeCaseId}`;
  const itemId = draft.uniqueKey
    ? buildProjectItemId(draft.kind, draft.uniqueKey)
    : makeEventId(draft.kind.slice(0, 3));
  const itemPath = `${docPath}/items/${itemId}`;
  const itemRef = doc(db, coll, safeCaseId, 'items', itemId);

  const [liveParent, exists] = await Promise.all([
    readLiveLifecycleParent(safeCaseId, project, coll),
    projectItemExists(safeCaseId, itemId, coll),
  ]);

  if (liveParent.isClosed) {
    throw new Error('Riapri la scheda per aggiungere elementi.');
  }
  if (exists) {
    return { itemId, alreadyExisted: true };
  }

  const payload = buildProjectItemPayload({
    id: itemId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: draft.kind,
    title: draft.title,
    subtitle: draft.subtitle,
    refId: draft.refId,
    secondaryRefId: draft.secondaryRefId,
    url: draft.url,
    email: draft.email,
    status: draft.status,
    dateMs: draft.dateMs ?? Date.now(),
    endDateMs: draft.endDateMs ?? 0,
    sizeBytes: draft.sizeBytes ?? 0,
    notes: draft.notes,
  });

  const eventKindMap: Record<ProjectItemKind, LifecycleEventKind> = {
    thread: 'thread_linked',
    attachment: 'attachment_linked',
    drive: 'drive_linked',
    contact: 'contact_linked',
    task: 'task_created',
    calendar: 'calendar_linked',
    note: 'note',
  };
  const eventId = makeEventId('pi');
  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);
  const ev = {
    id: eventId,
    caseId: safeCaseId,
    ownerUid: actor.uid,
    kind: eventKindMap[draft.kind] || 'note',
    title: clampText(draft.eventTitle || `Aggiunto al progetto: ${draft.title}`, 160),
    detail: clampText(draft.subtitle || draft.notes || '', 1000),
    fromStageLabel: '',
    toStageLabel: clampText(liveParent.stageLabel || project.stageLabel || 'Aperto', 40),
  };

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.set(itemRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'set',
        path: itemPath,
        exists: false,
        data: {
          ...payload,
          createdAt: REST_SERVER_TIMESTAMP,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    itemPath,
    LIFECYCLES_MUTATED_EVENT,
    'Salvataggio elemento progetto scaduto: riprova.'
  );

  await commitParentUpdateThenEvents({
    safeCaseId,
    collectionName: coll,
    updateFields: { historyCount: nextHistoryCount },
    events: [{ id: eventId, data: ev }],
    timeoutMessage: 'Aggiornamento cronologia progetto scaduto: riprova.',
  });

  return { itemId, alreadyExisted: false };
}

export async function updateProjectItem(
  project: ZenoEmailLifecycle,
  item: ZenoProjectItem,
  patch: Partial<
    Pick<
      ZenoProjectItem,
      'title' | 'subtitle' | 'url' | 'email' | 'status' | 'dateMs' | 'endDateMs' | 'sizeBytes' | 'notes'
    >
  >
): Promise<void> {
  requireVerifiedUser();
  if (project.isClosed) {
    throw new Error('Riapri la scheda per aggiornare gli elementi.');
  }
  const safeCaseId = sanitizeDocId(project.id, 'prj');
  const coll = getRecordCollection(project);
  const safeItemId = sanitizeDocId(item.id, 'it');
  const itemPath = `${coll}/${safeCaseId}/items/${safeItemId}`;
  const updateData = {
    title: patch.title !== undefined ? clampText(patch.title, 240, item.title) : item.title,
    subtitle: patch.subtitle !== undefined ? clampText(patch.subtitle, 300) : item.subtitle,
    url: patch.url !== undefined ? sanitizeHttpsUrl(patch.url) : item.url,
    email:
      patch.email !== undefined ? clampText(normalizeEmailKey(patch.email), 254) : item.email,
    status: patch.status !== undefined ? clampText(patch.status, 60) : item.status,
    dateMs: patch.dateMs !== undefined ? toNonNegInt(patch.dateMs, 0) : item.dateMs,
    endDateMs: patch.endDateMs !== undefined ? toNonNegInt(patch.endDateMs, 0) : item.endDateMs,
    sizeBytes: patch.sizeBytes !== undefined ? toNonNegInt(patch.sizeBytes, 0) : item.sizeBytes,
    notes: patch.notes !== undefined ? clampText(patch.notes, 2000) : item.notes,
  };

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.update(doc(db, coll, safeCaseId, 'items', safeItemId), {
        ...updateData,
        updatedAt: serverTimestamp(),
      });
      return batch;
    },
    [
      {
        type: 'update',
        path: itemPath,
        data: {
          ...updateData,
          updatedAt: REST_SERVER_TIMESTAMP,
        },
      },
    ],
    itemPath,
    LIFECYCLES_MUTATED_EVENT,
    'Aggiornamento elemento progetto scaduto.'
  );
}

export async function deleteProjectItem(
  project: ZenoEmailLifecycle,
  item: ZenoProjectItem
): Promise<void> {
  requireVerifiedUser();
  const safeCaseId = sanitizeDocId(project.id, 'prj');
  const coll = getRecordCollection(project);
  const safeItemId = sanitizeDocId(item.id, 'it');
  const itemPath = `${coll}/${safeCaseId}/items/${safeItemId}`;

  await commitBatchWithFallback(
    () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, coll, safeCaseId, 'items', safeItemId));
      return batch;
    },
    [{ type: 'delete', path: itemPath }],
    itemPath,
    LIFECYCLES_MUTATED_EVENT,
    'Rimozione elemento progetto scaduta.'
  );
}

export function subscribeProjectItems(
  caseId: string,
  onUpdate: (items: ZenoProjectItem[]) => void,
  onError?: (err: unknown) => void,
  isSharedRecord = false
): Unsubscribe {
  let disposed = false;
  let activeUnsub: Unsubscribe | null = null;
  let attachedUid = '';
  let fallbackTimer: number | null = null;
  let mutatedHandler: (() => void) | null = null;
  const coll = getCollectionName(isSharedRecord);
  const safeId = sanitizeDocId(caseId, 'lc');
  const path = `${coll}/${safeId}/items`;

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
          parentPath: `${coll}/${safeId}`,
          collectionId: 'items',
          limit: 200,
        });
        if (!disposed) {
          onUpdate(
            rows
              .map((r) => mapProjectItemDoc(r.id, r.data))
              .sort((a, b) => b.createdAtMs - a.createdAtMs)
          );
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
      collection(db, coll, safeId, 'items'),
      limit(200)
    );
    activeUnsub = onSnapshot(
      q,
      (snap) => {
        if (disposed) return;
        delivered = true;
        onUpdate(
          snap.docs
            .map((d) => mapProjectItemDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
        );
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

function buildSharedProjectCreatePayload(params: {
  safeCaseId: string;
  source: ZenoEmailLifecycle;
  ownerUid: string;
  ownerEmail: string;
  ownerHash: string;
  ownerName: string;
  sharedWith: ProjectCollaborator[];
  sharedWithHashes: string[];
  historyCount: number;
}): Record<string, unknown> {
  const s = params.source;
  const gmailThreadId = clampText(s.gmailThreadId || `none_${params.safeCaseId}`, 128, `none_${params.safeCaseId}`);
  const linkedThreadIds = Array.from(
    new Set(
      (Array.isArray(s.linkedThreadIds) ? s.linkedThreadIds : [])
        .map((t) => clampText(String(t || ''), 128))
        .filter(Boolean)
    )
  ).slice(0, 80);

  return {
    id: params.safeCaseId,
    gmailThreadId,
    linkedThreadIds,
    recordKind: 'project',
    subject: clampText(s.subject, 240, 'Progetto condiviso'),
    counterpartyName: clampText(s.counterpartyName, 120),
    counterpartyEmail: clampText(normalizeEmailKey(s.counterpartyEmail), 254),
    snippet: clampText(s.snippet, 300),
    templateId: clampText(s.templateId || 'project', 128, 'project'),
    templateName: clampText(s.templateName || 'Progetto', 80, 'Progetto'),
    stageId: sanitizeStageId(s.stageId || (s.isClosed ? 'chiuso' : 'aperto'), s.isClosed ? 1 : 0),
    stageLabel: clampText(s.stageLabel || (s.isClosed ? 'Chiuso' : 'Aperto'), 40, s.isClosed ? 'Chiuso' : 'Aperto'),
    stageIndex: Math.min(9, toNonNegInt(s.stageIndex, s.isClosed ? 1 : 0)),
    stageColor: asColor(s.stageColor, s.isClosed ? 'emerald' : 'blue'),
    isClosed: Boolean(s.isClosed),
    outcome: clampText(s.outcome, 60),
    priority: asPriority(s.priority),
    projectRef: clampText(s.projectRef, 120),
    estimatedValue: clampText(s.estimatedValue, 40),
    driveFileId: clampText(s.driveFileId, 128),
    driveFileName: clampText(s.driveFileName, 200),
    driveFileUrl: sanitizeHttpsUrl(s.driveFileUrl),
    linkedTaskId: clampText(s.linkedTaskId, 128),
    linkedTaskTitle: clampText(s.linkedTaskTitle, 200),
    suggestedAction: clampText(s.suggestedAction, 240),
    notes: clampText(s.notes, 4000),
    dueAtMs: toNonNegInt(s.dueAtMs, 0),
    monitorsReply: Boolean(s.monitorsReply),
    replyStatus: asReplyStatus(s.replyStatus),
    lastOutboundAtMs: toNonNegInt(s.lastOutboundAtMs, 0),
    lastInboundAtMs: toNonNegInt(s.lastInboundAtMs, 0),
    stageEnteredAtMs: toNonNegInt(s.stageEnteredAtMs, Date.now()),
    historyCount: Math.min(2000, toNonNegInt(params.historyCount, 0)),
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    ownerEmailHash: params.ownerHash,
    ownerName: params.ownerName,
    sharedWithHashes: params.sharedWithHashes,
    sharedWith: params.sharedWith,
  };
}

async function copySubcollectionsBetweenCollections(params: {
  safeCaseId: string;
  fromCollection: string;
  toCollection: string;
  ownerUid: string;
  copyItems: boolean;
  copyEvents: boolean;
}): Promise<void> {
  const fromPath = `${params.fromCollection}/${params.safeCaseId}`;
  const toPath = `${params.toCollection}/${params.safeCaseId}`;

  if (params.copyItems) {
    const srcItems = await runQueryRest({
      parentPath: fromPath,
      collectionId: 'items',
      limit: 200,
    }).catch(() => []);
    const existingDest = await listExistingProjectItemIds(params.safeCaseId, params.toCollection);
    const toCopy = srcItems
      .filter((r) => !existingDest.ids.has(r.id))
      .map((r) => {
        const mapped = mapProjectItemDoc(r.id, r.data);
        return {
          id: sanitizeDocId(r.id, 'it'),
          payload: buildProjectItemPayload({
            id: sanitizeDocId(r.id, 'it'),
            caseId: params.safeCaseId,
            ownerUid: params.ownerUid,
            kind: mapped.kind,
            title: mapped.title,
            subtitle: mapped.subtitle,
            refId: mapped.refId,
            secondaryRefId: mapped.secondaryRefId,
            url: mapped.url,
            email: mapped.email,
            status: mapped.status,
            dateMs: mapped.dateMs,
            endDateMs: mapped.endDateMs,
            sizeBytes: mapped.sizeBytes,
            notes: mapped.notes,
          }),
        };
      });
    if (toCopy.length > 0) {
      await commitProjectItemChunks(
        params.safeCaseId,
        toCopy,
        'Copia elementi nel progetto condiviso scaduta.',
        params.toCollection
      ).catch(() => {});
    }
  }

  if (params.copyEvents) {
    const srcEvents = await runQueryRest({
      parentPath: fromPath,
      collectionId: 'events',
      limit: 80,
    }).catch(() => []);
    for (const r of srcEvents) {
      const evId = sanitizeDocId(r.id, 'ev');
      const mapped = mapEventDoc(evId, r.data);
      const evPath = `${toPath}/events/${evId}`;
      await commitBatchWithFallback(
        () => {
          const batch = writeBatch(db);
          batch.set(doc(db, params.toCollection, params.safeCaseId, 'events', evId), {
            id: evId,
            caseId: params.safeCaseId,
            ownerUid: params.ownerUid,
            kind: mapped.kind,
            title: clampText(mapped.title, 160, 'Aggiornamento'),
            detail: clampText(mapped.detail, 1000),
            fromStageLabel: clampText(mapped.fromStageLabel, 40),
            toStageLabel: clampText(mapped.toStageLabel, 40),
            createdAt: serverTimestamp(),
          });
          return batch;
        },
        [
          {
            type: 'set',
            path: evPath,
            exists: false,
            data: {
              id: evId,
              caseId: params.safeCaseId,
              ownerUid: params.ownerUid,
              kind: mapped.kind,
              title: clampText(mapped.title, 160, 'Aggiornamento'),
              detail: clampText(mapped.detail, 1000),
              fromStageLabel: clampText(mapped.fromStageLabel, 40),
              toStageLabel: clampText(mapped.toStageLabel, 40),
              createdAt: REST_SERVER_TIMESTAMP,
            },
          },
        ],
        evPath,
        LIFECYCLES_MUTATED_EVENT,
        'Copia cronologia progetto scaduta.'
      ).catch(() => {});
    }
  }
}

export async function updateProjectSharing(params: {
  project: ZenoEmailLifecycle;
  teammateEmails: string[];
  contacts?: Array<{ email?: string; name?: string }>;
  ownerDisplayName?: string;
}): Promise<{ sharedWith: ProjectCollaborator[]; sharedWithHashes: string[] }> {
  const actor = requireVerifiedUser();
  if (params.project.ownerUid !== actor.uid) {
    throw new Error('Solo il proprietario del progetto può gestire la condivisione.');
  }

  const safeCaseId = sanitizeDocId(params.project.id, 'prj');
  const sourceColl = getRecordCollection(params.project);
  const liveParent = await readLiveLifecycleParent(safeCaseId, params.project, sourceColl);
  const latest = liveParent.mapped || params.project;
  const ownerEmail = normalizeEmailKey(latest.ownerEmail || actor.email);
  const ownerHash =
    latest.ownerEmailHash && /^[a-f0-9]{64}$/.test(latest.ownerEmailHash)
      ? latest.ownerEmailHash
      : await emailToPresenceId(ownerEmail);
  const ownerName = clampText(
    params.ownerDisplayName || latest.ownerName || auth.currentUser?.displayName || ownerEmail,
    120,
    ownerEmail
  );

  const nameLookup = new Map<string, string>();
  for (const prev of latest.sharedWith || []) {
    if (prev.email && prev.displayName) {
      nameLookup.set(normalizeEmailKey(prev.email), prev.displayName);
    }
  }
  for (const c of params.contacts || []) {
    const em = normalizeEmailKey(c.email || '');
    if (em && c.name?.trim()) {
      nameLookup.set(em, c.name.trim());
    }
  }

  const uniqueEmails = Array.from(
    new Set(
      params.teammateEmails
        .map((e) => normalizeEmailKey(e))
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e !== ownerEmail)
    )
  ).slice(0, 24);

  const eventId = makeEventId('sh');
  const nextHistoryCount = nextLifecycleHistoryCount(liveParent.historyCount);

  if (uniqueEmails.length > 0) {
    const ownerRecord: ProjectCollaborator = {
      emailHash: ownerHash,
      email: ownerEmail.slice(0, 254),
      displayName: ownerName,
    };
    const teammateRecords = await Promise.all(
      uniqueEmails.map(async (em): Promise<ProjectCollaborator> => {
        const hash = await emailToPresenceId(em);
        const displayName = clampText(nameLookup.get(em) || em.split('@')[0] || em, 120, em);
        return { emailHash: hash, email: em.slice(0, 254), displayName };
      })
    );
    const sharedWith = [ownerRecord, ...teammateRecords].slice(0, 25);
    const sharedWithHashes = Array.from(new Set(sharedWith.map((p) => p.emailHash))).slice(0, 25);
    const eventTitle = clampText(
      `Progetto condiviso con ${uniqueEmails.length} ${uniqueEmails.length === 1 ? 'collega' : 'colleghi'}`,
      160
    );
    const eventDetail = clampText(
      sharedWith
        .slice(1)
        .map((p) => p.displayName || p.email)
        .join(', '),
      1000
    );

    const sharedDocPath = `${SHARED_PROJECTS_COLLECTION}/${safeCaseId}`;
    const existingShared = await getDocumentRest(sharedDocPath, 4000).catch(() => null);

    if (!existingShared) {
      const payload = buildSharedProjectCreatePayload({
        safeCaseId,
        source: latest,
        ownerUid: actor.uid,
        ownerEmail,
        ownerHash,
        ownerName,
        sharedWith,
        sharedWithHashes,
        historyCount: nextHistoryCount,
      });

      await commitBatchWithFallback(
        () => {
          const batch = writeBatch(db);
          batch.set(doc(db, SHARED_PROJECTS_COLLECTION, safeCaseId), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          return batch;
        },
        [
          {
            type: 'set',
            path: sharedDocPath,
            exists: false,
            data: {
              ...payload,
              createdAt: REST_SERVER_TIMESTAMP,
              updatedAt: REST_SERVER_TIMESTAMP,
            },
          },
        ],
        sharedDocPath,
        LIFECYCLES_MUTATED_EVENT,
        'Creazione progetto condiviso scaduta: riprova.'
      );

      await copySubcollectionsBetweenCollections({
        safeCaseId,
        fromCollection: LIFECYCLES_COLLECTION,
        toCollection: SHARED_PROJECTS_COLLECTION,
        ownerUid: actor.uid,
        copyItems: !latest.isClosed,
        copyEvents: true,
      });

      const evPath = `${sharedDocPath}/events/${eventId}`;
      await commitBatchWithFallback(
        () => {
          const batch = writeBatch(db);
          batch.set(doc(db, SHARED_PROJECTS_COLLECTION, safeCaseId, 'events', eventId), {
            id: eventId,
            caseId: safeCaseId,
            ownerUid: actor.uid,
            kind: 'note',
            title: eventTitle,
            detail: eventDetail,
            fromStageLabel: '',
            toStageLabel: clampText(liveParent.stageLabel || latest.stageLabel || 'Aperto', 40),
            createdAt: serverTimestamp(),
          });
          return batch;
        },
        [
          {
            type: 'set',
            path: evPath,
            exists: false,
            data: {
              id: eventId,
              caseId: safeCaseId,
              ownerUid: actor.uid,
              kind: 'note',
              title: eventTitle,
              detail: eventDetail,
              fromStageLabel: '',
              toStageLabel: clampText(liveParent.stageLabel || latest.stageLabel || 'Aperto', 40),
              createdAt: REST_SERVER_TIMESTAMP,
            },
          },
        ],
        evPath,
        LIFECYCLES_MUTATED_EVENT,
        'Salvataggio evento condivisione scaduto.'
      ).catch(() => {});
    } else {
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: SHARED_PROJECTS_COLLECTION,
        updateFields: {
          ownerName,
          sharedWithHashes,
          sharedWith,
          historyCount: nextHistoryCount,
        },
        events: [
          {
            id: eventId,
            data: {
              id: eventId,
              caseId: safeCaseId,
              ownerUid: actor.uid,
              kind: 'note',
              title: eventTitle,
              detail: eventDetail,
              fromStageLabel: '',
              toStageLabel: clampText(liveParent.stageLabel || latest.stageLabel || 'Aperto', 40),
            },
          },
        ],
        timeoutMessage: 'Aggiornamento condivisione progetto scaduto: riprova.',
      });
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LIFECYCLES_MUTATED_EVENT));
    }
    return { sharedWith, sharedWithHashes };
  }

  // Unshare: sync latest state back into owner's private zeno_lifecycles doc (respecting original rule groups & historyCount delta cap), then remove shared doc.
  const privateDocPath = `${LIFECYCLES_COLLECTION}/${safeCaseId}`;
  const privateSnap = await getDocumentRest(privateDocPath, 4000).catch(() => null);

  if (privateSnap) {
    const privateMapped = mapLifecycleDoc(safeCaseId, privateSnap.data, false);
    let currentHc = toNonNegInt(privateMapped.historyCount, 0);
    const bumpHc = () => {
      currentHc = Math.min(2000, currentHc + 1);
      return currentHc;
    };

    // 1. If currently closed on private doc and reopened on shared doc, reopen first
    if (privateMapped.isClosed && !latest.isClosed) {
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: LIFECYCLES_COLLECTION,
        updateFields: {
          stageId: 'aperto',
          stageLabel: 'Aperto',
          stageIndex: 0,
          stageColor: 'blue',
          isClosed: false,
          outcome: '',
          monitorsReply: false,
          replyStatus: 'none',
          stageEnteredAtMs: toNonNegInt(latest.stageEnteredAtMs, Date.now()),
          dueAtMs: toNonNegInt(latest.dueAtMs, 0),
          historyCount: bumpHc(),
        },
        timeoutMessage: 'Riapertura copia privata scaduta.',
      }).catch(() => {});
    }

    // 2. Sync operational details while open (separate rule group)
    if (!latest.isClosed) {
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: LIFECYCLES_COLLECTION,
        updateFields: {
          subject: clampText(latest.subject, 240, 'Progetto'),
          counterpartyName: clampText(latest.counterpartyName, 120),
          counterpartyEmail: clampText(normalizeEmailKey(latest.counterpartyEmail), 254),
          snippet: clampText(latest.snippet, 300),
          priority: asPriority(latest.priority),
          projectRef: clampText(latest.projectRef, 120),
          estimatedValue: clampText(latest.estimatedValue, 40),
          suggestedAction: clampText(latest.suggestedAction, 240),
          notes: clampText(latest.notes, 4000),
          dueAtMs: toNonNegInt(latest.dueAtMs, 0),
          monitorsReply: Boolean(latest.monitorsReply),
          replyStatus: asReplyStatus(latest.replyStatus),
          historyCount: bumpHc(),
        },
        events: [
          {
            id: eventId,
            data: {
              id: eventId,
              caseId: safeCaseId,
              ownerUid: actor.uid,
              kind: 'note',
              title: 'Condivisione progetto rimossa (ora privato)',
              detail: '',
              fromStageLabel: '',
              toStageLabel: clampText(latest.stageLabel || 'Aperto', 40),
            },
          },
        ],
        timeoutMessage: 'Ripristino dettagli progetto privato scaduto.',
      });

      // 3. Sync linkedThreadIds (separate rule group)
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: LIFECYCLES_COLLECTION,
        updateFields: {
          linkedThreadIds: Array.isArray(latest.linkedThreadIds) ? latest.linkedThreadIds.slice(0, 80) : [],
          historyCount: bumpHc(),
        },
        timeoutMessage: 'Ripristino conversazioni progetto privato scaduto.',
      }).catch(() => {});

      // 4. Sync Task & Drive refs (separate rule group)
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: LIFECYCLES_COLLECTION,
        updateFields: {
          linkedTaskId: clampText(latest.linkedTaskId, 128),
          linkedTaskTitle: clampText(latest.linkedTaskTitle, 200),
          driveFileId: clampText(latest.driveFileId, 128),
          driveFileName: clampText(latest.driveFileName, 200),
          driveFileUrl: sanitizeHttpsUrl(latest.driveFileUrl),
          historyCount: bumpHc(),
        },
        timeoutMessage: 'Ripristino file/attività progetto privato scaduto.',
      }).catch(() => {});

      // 5. Copy any new items back into owner's private copy
      await copySubcollectionsBetweenCollections({
        safeCaseId,
        fromCollection: SHARED_PROJECTS_COLLECTION,
        toCollection: LIFECYCLES_COLLECTION,
        ownerUid: actor.uid,
        copyItems: true,
        copyEvents: false,
      });
    } else if (!privateMapped.isClosed && latest.isClosed) {
      // Close private copy to match shared project
      await commitParentUpdateThenEvents({
        safeCaseId,
        collectionName: LIFECYCLES_COLLECTION,
        updateFields: {
          stageId: 'chiuso',
          stageLabel: 'Chiuso',
          stageIndex: 1,
          stageColor: 'emerald',
          isClosed: true,
          outcome: clampText(latest.outcome || 'Completato', 60),
          monitorsReply: false,
          replyStatus: 'none',
          stageEnteredAtMs: toNonNegInt(latest.stageEnteredAtMs, Date.now()),
          historyCount: bumpHc(),
        },
        events: [
          {
            id: eventId,
            data: {
              id: eventId,
              caseId: safeCaseId,
              ownerUid: actor.uid,
              kind: 'note',
              title: 'Condivisione progetto rimossa (ora privato)',
              detail: '',
              fromStageLabel: '',
              toStageLabel: 'Chiuso',
            },
          },
        ],
        timeoutMessage: 'Chiusura copia privata scaduta.',
      }).catch(() => {});
    }
  }

  await deleteCollectionDocWithSubcollections(
    SHARED_PROJECTS_COLLECTION,
    safeCaseId,
    'Rimozione condivisione progetto scaduta: riprova.'
  ).catch(() => {});

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LIFECYCLES_MUTATED_EVENT));
  }
  return { sharedWith: [], sharedWithHashes: [] };
}
