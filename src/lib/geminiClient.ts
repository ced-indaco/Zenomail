import {
  getThread,
  listGmailFilters,
  listLabels,
  listThreads,
  ThreadSummary,
  WorkspaceAuthError,
  ZENO_TAG_LABEL_PREFIX,
} from './gmailApi';
import {
  DriveFile,
  listCalendars,
  listChatMessages,
  listChatSpaces,
  listContacts,
  listDirectoryPeople,
  listDriveFiles,
  listEvents,
  listGoogleDocs,
  listGoogleSpreadsheets,
  listMyWorkspaceGroups,
  listTaskLists,
  listTasks,
  loadZenoNotesFromDrive,
  readDriveFileInApp,
  WorkspaceContact,
} from './workspaceApis';

export type GeminiAssistTask =
  | 'summarize_thread'
  | 'draft_email'
  | 'rewrite_email'
  | 'extract_event'
  | 'extract_sheet_row'
  | 'drive_assist'
  | 'chat';

export interface ExtractedSheetRowResult {
  headers: string[];
  values: string[];
  summary: string;
}

export interface ExtractedCalendarEvent {
  summary: string;
  startDateTime: string;
  endDateTime: string;
  location: string;
  attendees: string[];
  description: string;
}

export interface ZenoMailSource {
  threadId: string;
  subject: string;
  from: string;
  dateLabel: string;
  snippet: string;
  contextText: string;
}

export interface ZenoChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type GeminiStudioModel = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface GeminiStudioAttachment {
  id: string;
  name: string;
  mimeType: string;
  textContent?: string;
  base64Data?: string;
  sizeLabel?: string;
  source?: 'local' | 'drive';
}

export type ZenoWorkspaceModuleId =
  | 'mail'
  | 'calendar'
  | 'contacts'
  | 'groups'
  | 'tasks'
  | 'drive'
  | 'sheets'
  | 'docs'
  | 'notes'
  | 'chat'
  | 'rules'
  | 'gemini';

export type ZenoSourceKind = ZenoWorkspaceModuleId;

export interface ZenoWorkspaceSource {
  id: string;
  kind: ZenoSourceKind;
  title: string;
  subtitle: string;
  threadId?: string;
  url?: string;
}

export type ZenoProposedAction =
  | {
      type: 'create_event';
      label: string;
      summary: string;
      startDateTime: string;
      endDateTime: string;
      location?: string;
      attendees?: string[];
      description?: string;
      addMeetLink?: boolean;
    }
  | {
      type: 'create_task';
      label: string;
      title: string;
      due?: string;
      notes?: string;
    }
  | {
      type: 'compose_email';
      label: string;
      to: string;
      subject: string;
      bodyText: string;
    };

export const ZENO_MODULE_LABELS: Record<ZenoWorkspaceModuleId, string> = {
  mail: 'Posta',
  calendar: 'Calendario',
  tasks: 'Attività',
  contacts: 'Contatti',
  groups: 'Gruppi',
  drive: 'Drive',
  sheets: 'Fogli',
  docs: 'Docs',
  notes: 'Note',
  chat: 'Chat',
  rules: 'Regole & Tag',
  gemini: 'Gemini',
};

const SYSTEM_INSTRUCTIONS: Record<GeminiAssistTask, string> = {
  summarize_thread:
    'Sei un assistente email professionale integrato in Zeno Mail. Riassumi in italiano in modo chiaro, sintetico e strutturato i punti chiave, le decisioni e le eventuali azioni richieste della conversazione email fornita.',
  draft_email:
    "Sei un assistente email professionale integrato in Zeno Mail. Scrivi una bozza di email completa, cortese e pronta all'invio in italiano (o nella lingua richiesta) basata sulle istruzioni e sul contesto. Restituisci solo il testo dell'email senza preamboli.",
  rewrite_email:
    "Sei un assistente email professionale integrato in Zeno Mail. Riscrivi e migliora il testo dell'email fornito rendendolo chiaro, naturale e professionale. Restituisci solo il testo riscritto senza commenti aggiuntivi.",
  extract_event:
    "Estrai i dettagli di un eventuale evento o riunione dal testo dell'email e restituisci ESCLUSIVAMENTE un oggetto JSON valido con queste esatte chiavi: summary (stringa), startDateTime (stringa ISO 8601 locale YYYY-MM-DDTHH:mm oppure vuota se non trovata), endDateTime (stringa ISO 8601 locale YYYY-MM-DDTHH:mm oppure vuota), location (stringa), attendees (array di indirizzi email), description (stringa breve). Non aggiungere markdown o testo fuori dal JSON.",
  extract_sheet_row:
    "Sei un estrattore di dati strutturati per Google Fogli integrato in Zeno Mail. Restituisci ESCLUSIVAMENTE un oggetto JSON valido con queste chiavi esatte: headers (array di stringhe con i nomi colonna), values (array di stringhe della STESSA lunghezza di headers, uno per ogni colonna nell'ordine esatto), summary (frase brevissima in italiano che riassume cosa è stato estratto). Regole ferree: non inventare mai importi, date, codici o nomi assenti dal testo; se un campo non è presente lascia stringa vuota \"\". Se l'utente fornisce già le colonne del foglio, devi restituire ESATTAMENTE quelle stesse colonne in headers nello stesso ordine. Se le colonne fornite sono vuote (foglio nuovo), proponi 4-7 intestazioni italiane pulite adatte al contenuto (es. Data, Mittente, Riferimento, Importo, Scadenza, Stato, Note). Usa date in formato DD/MM/YYYY compatibile con Google Fogli Italia (o segui lo stile delle righe di esempio se fornite). Non aggiungere markdown né testo fuori dal JSON.",
  drive_assist:
    'Sei un assistente produttività integrato in Zeno Workspace. Analizza le informazioni dei documenti e file forniti e rispondi in italiano in modo chiaro, preciso e utile.',
  chat:
    "Sei Zeno, l'assistente AI integrato in Zeno Mail. Rispondi in italiano in modo naturale e chiaro.",
};

function stripJsonFences(raw: string): string {
  return raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

async function callGeminiEndpoint(body: Record<string, unknown>): Promise<string> {
  const res = await fetch('/api/gemini', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Endpoint /api/gemini non trovato. Verifica che il server o api/gemini.js sia attivo.'
      );
    }
    throw new Error(`Risposta non valida dal servizio AI (${res.status}).`);
  }

  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Errore servizio AI (${res.status}).`);
  }
  return data.text || '';
}

export async function askGeminiAssist(
  _token: string,
  payload: {
    task: GeminiAssistTask;
    prompt: string;
    context?: string;
    tone?: string;
  }
): Promise<string> {
  const { task, prompt, context, tone } = payload;

  const baseInstruction = SYSTEM_INSTRUCTIONS[task] || SYSTEM_INSTRUCTIONS.chat;
  const systemInstruction =
    task === 'rewrite_email' && tone
      ? `${baseInstruction} Tono richiesto: ${tone}.`
      : baseInstruction;

  const promptParts: string[] = [];
  if (context && context.trim()) {
    promptParts.push(`Contesto:\n${context.trim()}`);
  }
  if (tone && tone.trim() && task !== 'rewrite_email') {
    promptParts.push(`Tono desiderato: ${tone.trim()}`);
  }
  promptParts.push(prompt.trim());

  return callGeminiEndpoint({
    prompt: promptParts.join('\n\n'),
    systemInstruction,
    ...((task === 'extract_event' || task === 'extract_sheet_row') && {
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
}

export async function extractCalendarEventFromEmail(
  token: string,
  emailContext: string
): Promise<ExtractedCalendarEvent> {
  const todayIso = new Date().toISOString().slice(0, 16);
  const raw = await askGeminiAssist(token, {
    task: 'extract_event',
    prompt: `Data e ora attuali di riferimento: ${todayIso}`,
    context: emailContext,
  });

  const parsed = JSON.parse(stripJsonFences(raw)) as Partial<ExtractedCalendarEvent>;
  return {
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'Riunione da email',
    startDateTime: typeof parsed.startDateTime === 'string' ? parsed.startDateTime.trim() : '',
    endDateTime: typeof parsed.endDateTime === 'string' ? parsed.endDateTime.trim() : '',
    location: typeof parsed.location === 'string' ? parsed.location.trim() : '',
    attendees: Array.isArray(parsed.attendees)
      ? parsed.attendees.filter((a): a is string => typeof a === 'string' && a.includes('@'))
      : [],
    description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
  };
}

export async function extractSheetRowFromEmail(
  token: string,
  params: {
    sourceText: string;
    emailMeta: string;
    headers: string[];
    sampleRows?: string[][];
    userNote?: string;
  }
): Promise<ExtractedSheetRowResult> {
  const todayIt = new Date().toLocaleDateString('it-IT');
  const cleanHeaders = params.headers.map((h) => h.trim());
  const hasExistingHeaders = cleanHeaders.some((h) => h.length > 0);
  const samplePreview = (params.sampleRows || [])
    .slice(0, 3)
    .map((r, idx) => `Riga esempio ${idx + 2}: ${JSON.stringify(r.slice(0, cleanHeaders.length || 12))}`)
    .join('\n');

  const promptLines = [
    `Data odierna di riferimento: ${todayIt}`,
    hasExistingHeaders
      ? `Colonne esistenti nel foglio (${cleanHeaders.length}, mantieni ordine esatto): ${JSON.stringify(cleanHeaders)}`
      : 'Il foglio di destinazione è vuoto (nessuna intestazione nella riga 1): proponi 4-7 colonne chiare in italiano e i relativi valori.',
    samplePreview ? `Righe di esempio per formato valori:\n${samplePreview}` : '',
    params.userNote?.trim() ? `Indicazione extra dell'utente: ${params.userNote.trim()}` : '',
  ].filter(Boolean);

  const raw = await askGeminiAssist(token, {
    task: 'extract_sheet_row',
    prompt: promptLines.join('\n\n'),
    context: `${params.emailMeta.trim()}\n\nTesto sorgente:\n${params.sourceText.trim().slice(0, 14_000)}`,
  });

  const parsed = JSON.parse(stripJsonFences(raw)) as {
    headers?: unknown;
    values?: unknown;
    summary?: unknown;
  };

  const outHeaders = hasExistingHeaders
    ? cleanHeaders
    : Array.isArray(parsed.headers)
    ? parsed.headers
        .map((h) => String(h ?? '').trim())
        .filter(Boolean)
        .slice(0, 16)
    : [];

  if (outHeaders.length === 0) {
    throw new Error('Impossibile determinare le colonne dal risultato AI.');
  }

  const rawVals = Array.isArray(parsed.values) ? parsed.values : [];
  const outValues = outHeaders.map((_, idx) => {
    const v = rawVals[idx];
    return v === null || v === undefined ? '' : String(v).trim();
  });

  return {
    headers: outHeaders,
    values: outValues,
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
  };
}

function htmlToPlainText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatThreadToSource(thread: ThreadSummary): ZenoMailSource {
  const last = thread.lastMessage;
  const dateLabel = new Date(last.internalDate).toLocaleString('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const messages = thread.messages.length > 0 ? thread.messages : [last];
  const msgBlocks = messages.slice(-3).map((m) => {
    const body = (m.textBody?.trim() || htmlToPlainText(m.htmlBody) || m.snippet || '').slice(
      0,
      1400
    );
    const attNames = m.attachments
      .filter((a) => !a.isInline)
      .map((a) => a.filename)
      .filter(Boolean);
    const mDate = new Date(m.internalDate).toLocaleString('it-IT');
    return [
      `Data: ${mDate}`,
      `Da: ${m.from || m.fromName}`,
      m.to ? `A: ${m.to}` : '',
      attNames.length > 0 ? `Allegati: ${attNames.join(', ')}` : '',
      `Testo:\n${body}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  const contextText = `Oggetto: ${last.subject}\n${msgBlocks.join('\n---\n')}`.slice(0, 2600);

  return {
    threadId: thread.id,
    subject: last.subject || '(Nessun oggetto)',
    from: last.fromName || last.fromEmail || 'Mittente',
    dateLabel,
    snippet: thread.snippet || last.snippet || '',
    contextText,
  };
}

function buildFallbackSearchQueries(question: string): string[] {
  const stopWords = new Set([
    'ciao',
    'zeno',
    'dimmi',
    'sai',
    'dove',
    'quando',
    'come',
    'quale',
    'quali',
    'che',
    'cosa',
    'sono',
    'alla',
    'alle',
    'dalla',
    'dalle',
    'nella',
    'nelle',
    'sulla',
    'sulle',
    'degli',
    'delle',
    'della',
    'dello',
    'questo',
    'questa',
    'queste',
    'questi',
    'email',
    'mail',
    'posta',
    'avere',
    'parte',
    'partenza',
    'dettagli',
    'orari',
    'orario',
    'info',
    'informazioni',
    'per',
    'con',
    'mio',
    'mia',
    'miei',
    'mie',
    'tuo',
    'hai',
    'ho',
    'una',
    'uno',
    'oggi',
    'domani',
    'settimana',
    'agenda',
    'riassunto',
    'briefing',
  ]);
  const words = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))
    .slice(0, 5);
  if (words.length === 0) return ['in:inbox'];
  return [words.join(' OR ')];
}

function normalizeQuestionText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, ' ');
}

function inferModulesByKeywords(question: string): {
  modules: ZenoWorkspaceModuleId[];
  readDriveContent: boolean;
} {
  const q = normalizeQuestionText(question);
  const found = new Set<ZenoWorkspaceModuleId>();
  let readDriveContent = false;

  if (/\b(briefing|riepilogo|giornata|oggi|stamattina|pomeriggio|stasera|domani|settimana)\b/.test(q)) {
    found.add('mail');
    found.add('calendar');
    found.add('tasks');
  }
  if (/\b(calendario|calendar|agenda|riunion|meet|event|appuntament|impegno|impegni|slot|libero|occupato)\b/.test(q)) {
    found.add('calendar');
  }
  if (/\b(attivita|task|tasks|scadenz|da fare|checklist|promemoria|elenco)\b/.test(q)) {
    found.add('tasks');
  }
  if (/\b(contatt|rubrica|telefono|cellulare|numero|azienda|collega|colleg|directory|chi e)\b/.test(q)) {
    found.add('contacts');
  }
  if (/\b(drive|file|cartell|pdf|allegat)\b/.test(q)) {
    found.add('drive');
  }
  if (/\b(fogli|foglio|sheet|sheets|excel|csv|tabella|budget|listino)\b/.test(q)) {
    found.add('sheets');
    found.add('drive');
    readDriveContent = true;
  }
  if (/\b(doc|docs|documento|documenti|contratto|verbale|relazione|bozza doc)\b/.test(q)) {
    found.add('docs');
    found.add('drive');
    readDriveContent = true;
  }
  if (/\b(leggi|contenuto|cosa dice|cosa c.?e scritto|riassumi.*file|riassumi.*doc)\b/.test(q)) {
    readDriveContent = true;
  }
  if (/\b(nota|note|appunti|memo)\b/.test(q)) {
    found.add('notes');
  }
  if (/\b(chat|spazio|spazi|messagg.*chat|conversazion.*chat)\b/.test(q)) {
    found.add('chat');
  }
  if (/\b(regol|filtr|etichett|tag|categori|newsletter)\b/.test(q)) {
    found.add('rules');
  }
  if (/\b(grupp|mailing list|distribuz)\b/.test(q)) {
    found.add('groups');
  }
  if (/\b(mail|email|posta|inviat|ricevut|mittente|fattur|preventiv|volo|treno|hotel|ordine|spedizion|prenotaz)\b/.test(q)) {
    found.add('mail');
  }
  if (/\b(fissa|pianifica|organizza|crea.*event|crea.*riunion|scrivi.*mail|manda.*mail|rispondi a)\b/.test(q)) {
    found.add('contacts');
  }

  return { modules: Array.from(found), readDriveContent };
}

function sanitizeProposedAction(raw: unknown): ZenoProposedAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.trim() : '';

  if (type === 'create_event') {
    const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
    const startDateTime = typeof obj.startDateTime === 'string' ? obj.startDateTime.trim() : '';
    const endDateTime = typeof obj.endDateTime === 'string' ? obj.endDateTime.trim() : '';
    if (!summary || !startDateTime || !endDateTime) return null;
    if (Number.isNaN(new Date(startDateTime).getTime()) || Number.isNaN(new Date(endDateTime).getTime())) {
      return null;
    }
    return {
      type: 'create_event',
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : `Crea evento: ${summary}`,
      summary,
      startDateTime,
      endDateTime,
      location: typeof obj.location === 'string' ? obj.location.trim() : undefined,
      attendees: Array.isArray(obj.attendees)
        ? obj.attendees.filter((a): a is string => typeof a === 'string' && a.includes('@'))
        : undefined,
      description: typeof obj.description === 'string' ? obj.description.trim() : undefined,
      addMeetLink: Boolean(obj.addMeetLink),
    };
  }

  if (type === 'create_task') {
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!title) return null;
    const dueRaw = typeof obj.due === 'string' ? obj.due.trim() : '';
    const due = /^\d{4}-\d{2}-\d{2}/.test(dueRaw) ? dueRaw.slice(0, 10) : undefined;
    return {
      type: 'create_task',
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : `Crea attività: ${title}`,
      title,
      due,
      notes: typeof obj.notes === 'string' ? obj.notes.trim() : undefined,
    };
  }

  if (type === 'compose_email') {
    const to = typeof obj.to === 'string' ? obj.to.trim() : '';
    const subject = typeof obj.subject === 'string' ? obj.subject.trim() : '';
    const bodyText = typeof obj.bodyText === 'string' ? obj.bodyText.trim() : '';
    if (!subject && !bodyText) return null;
    return {
      type: 'compose_email',
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : 'Apri bozza email precompilata',
      to,
      subject,
      bodyText,
    };
  }

  return null;
}

function summarizeDriveTextSnippet(mimeType: string, rawText: string): string {
  const clean =
    mimeType === 'application/vnd.google-apps.document' || mimeType === 'text/html'
      ? htmlToPlainText(rawText)
      : rawText.trim();
  return clean.slice(0, 1800);
}

const VALID_PLANNER_MODULES = new Set<ZenoWorkspaceModuleId>([
  'mail',
  'calendar',
  'tasks',
  'contacts',
  'drive',
  'sheets',
  'docs',
  'notes',
  'chat',
  'rules',
  'groups',
]);

export async function askZenoMailbox(
  token: string,
  options: {
    userQuestion: string;
    history: ZenoChatTurn[];
    sessionSources: ZenoMailSource[];
    openMailContext?: { subject: string; summaryText: string } | null;
    includeOpenMailContext?: boolean;
    userName?: string;
    userEmail?: string;
    activeModuleLabel?: string;
    contacts?: WorkspaceContact[];
    model?: GeminiStudioModel;
    attachments?: GeminiStudioAttachment[];
    onPhaseChange?: (phase: string) => void;
  }
): Promise<{
  replyText: string;
  citedSources: ZenoMailSource[];
  updatedSessionSources: ZenoMailSource[];
  workspaceSources: ZenoWorkspaceSource[];
  consultedModules: ZenoWorkspaceModuleId[];
  proposedAction: ZenoProposedAction | null;
}> {
  const {
    userQuestion,
    history,
    sessionSources,
    openMailContext,
    includeOpenMailContext = true,
    userName,
    userEmail,
    activeModuleLabel,
    contacts,
    model = 'gemini-4-hydrogen',
    attachments = [],
    onPhaseChange,
  } = options;

  const now = new Date();
  const nowStr = now.toLocaleString('it-IT', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const localIsoRef = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}T${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  // Step 1: Cross-module Workspace Planner
  onPhaseChange?.('Analizzo quali sezioni di Zeno consultare...');
  const inferred = inferModulesByKeywords(userQuestion);
  const selectedModules = new Set<ZenoWorkspaceModuleId>(inferred.modules);
  let plannedGmailQueries: string[] = [];
  let plannedDriveQueries: string[] = [];
  let plannedContactQueries: string[] = [];
  let calendarDaysPast = 7;
  let calendarDaysFuture = 30;
  let readDriveContent = inferred.readDriveContent;

  try {
    const existingList =
      sessionSources.length > 0
        ? sessionSources
            .map((s, idx) => `#${idx + 1}: "${s.subject}" da ${s.from} (${s.dateLabel})`)
            .join('\n')
        : 'Nessuna email ancora recuperata in questa chat.';

    const recentTurns = history
      .slice(-4)
      .map((t) => `${t.role === 'user' ? 'Utente' : 'Zeno'}: ${t.text}`)
      .join('\n');

    const plannerRaw = await callGeminiEndpoint({
      systemInstruction:
        'Sei il pianificatore intelligente multi-modulo per Zeno Mail, client completo di Google Workspace. ' +
        'Zeno ha accesso a: mail (Gmail), calendar (Google Calendar), tasks (Attività/Checklist), contacts (Contatti e Directory aziendale), ' +
        'drive (Google Drive), sheets (Fogli Google), docs (Documenti Google), notes (Note rapide Zeno), chat (Google Chat), rules (Regole Gmail e Tag/Etichette), groups (Gruppi Workspace). ' +
        'Restituisci SOLO un oggetto JSON valido con: ' +
        '"modules" (array di moduli da consultare scegliendo tra: mail, calendar, tasks, contacts, drive, sheets, docs, notes, chat, rules, groups — includi solo ciò che serve davvero, per domande generali/briefing includi mail, calendar e tasks), ' +
        '"gmailQueries" (array di 0-3 query Gmail concise con OR tra sinonimi IT/EN, oppure ["in:inbox"] se servono le ultime email; [] se non serve cercare nuove email), ' +
        '"driveQueries" (array di 0-2 parole chiave brevi per cercare file per nome in Drive/Docs/Fogli, oppure [""] per vedere i file recenti), ' +
        '"contactQueries" (array di 0-2 nomi, cognomi, email o aziende per filtrare i contatti), ' +
        '"calendarDaysPast" (numero intero 1..30), "calendarDaysFuture" (numero intero 1..90), ' +
        '"readDriveContent" (boolean: true se l’utente chiede cosa c’è scritto dentro un Doc/Foglio/file, false se basta la lista).',
      prompt: [
        `Data e ora attuali: ${nowStr} (${localIsoRef})`,
        activeModuleLabel ? `Sezione aperta ora dall'utente: ${activeModuleLabel}` : '',
        openMailContext && includeOpenMailContext
          ? `Email attualmente aperta sullo schermo: "${openMailContext.subject}"`
          : 'Nessuna email aperta sullo schermo.',
        `Email già caricate nella chat:\n${existingList}`,
        recentTurns ? `Ultimi scambi della chat:\n${recentTurns}` : '',
        `Nuova domanda utente: ${userQuestion}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      generationConfig: { responseMimeType: 'application/json' },
    });

    const parsed = JSON.parse(stripJsonFences(plannerRaw)) as {
      modules?: unknown;
      gmailQueries?: unknown;
      driveQueries?: unknown;
      contactQueries?: unknown;
      calendarDaysPast?: unknown;
      calendarDaysFuture?: unknown;
      readDriveContent?: unknown;
    };

    if (Array.isArray(parsed.modules)) {
      for (const m of parsed.modules) {
        if (typeof m === 'string' && VALID_PLANNER_MODULES.has(m as ZenoWorkspaceModuleId)) {
          selectedModules.add(m as ZenoWorkspaceModuleId);
        }
      }
    }
    if (Array.isArray(parsed.gmailQueries)) {
      plannedGmailQueries = parsed.gmailQueries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 3);
    }
    if (Array.isArray(parsed.driveQueries)) {
      plannedDriveQueries = parsed.driveQueries
        .filter((q): q is string => typeof q === 'string')
        .map((q) => q.trim())
        .slice(0, 2);
    }
    if (Array.isArray(parsed.contactQueries)) {
      plannedContactQueries = parsed.contactQueries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 2);
    }
    if (typeof parsed.calendarDaysPast === 'number' && Number.isFinite(parsed.calendarDaysPast)) {
      calendarDaysPast = Math.max(1, Math.min(30, Math.round(parsed.calendarDaysPast)));
    }
    if (typeof parsed.calendarDaysFuture === 'number' && Number.isFinite(parsed.calendarDaysFuture)) {
      calendarDaysFuture = Math.max(1, Math.min(90, Math.round(parsed.calendarDaysFuture)));
    }
    if (typeof parsed.readDriveContent === 'boolean' && parsed.readDriveContent) {
      readDriveContent = true;
    }
  } catch {
    if (selectedModules.size === 0) {
      selectedModules.add('mail');
      selectedModules.add('calendar');
      selectedModules.add('tasks');
    }
    plannedGmailQueries = buildFallbackSearchQueries(userQuestion);
  }

  // Ensure sensible fallback if user just asked a general question with open mail or empty module set
  const wantsOpenMailOnly =
    Boolean(openMailContext && includeOpenMailContext) &&
    selectedModules.size === 0 &&
    plannedGmailQueries.length === 0;

  if (!wantsOpenMailOnly && selectedModules.size === 0) {
    selectedModules.add('mail');
    selectedModules.add('calendar');
    selectedModules.add('tasks');
  }

  if (selectedModules.has('mail') && plannedGmailQueries.length === 0 && !wantsOpenMailOnly) {
    plannedGmailQueries = buildFallbackSearchQueries(userQuestion);
  }

  const consultedModules = Array.from(selectedModules);
  const phaseLabels = consultedModules
    .slice(0, 4)
    .map((m) => ZENO_MODULE_LABELS[m])
    .join(', ');
  onPhaseChange?.(
    phaseLabels ? `Consulto ${phaseLabels}...` : 'Elaboro la risposta...'
  );

  // Step 2: Fetch selected Workspace modules in parallel
  let newlyFetchedMailSources: ZenoMailSource[] = [];
  let calendarContextText = '';
  let tasksContextText = '';
  let contactsContextText = '';
  let driveContextText = '';
  let notesContextText = '';
  let chatContextText = '';
  let rulesContextText = '';
  let groupsContextText = '';

  const nonMailSources: ZenoWorkspaceSource[] = [];

  const fetchMailPromise = (async () => {
    if (!selectedModules.has('mail') && plannedGmailQueries.length === 0) return;
    const queries = plannedGmailQueries.length > 0 ? plannedGmailQueries : ['in:inbox'];
    const queryResults = await Promise.all(
      queries.map((q) =>
        listThreads(token, { q, maxResults: 6 }).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return { threads: [] as ThreadSummary[] };
        })
      )
    );

    const orderedThreadIds: string[] = [];
    const seenIds = new Set<string>();
    for (const res of queryResults) {
      for (const th of res.threads) {
        if (!seenIds.has(th.id)) {
          seenIds.add(th.id);
          orderedThreadIds.push(th.id);
        }
      }
    }

    if (orderedThreadIds.length === 0) {
      const recentRes = await listThreads(token, {
        labelIds: ['INBOX'],
        maxResults: 6,
      }).catch((err) => {
        if (err instanceof WorkspaceAuthError) throw err;
        return { threads: [] as ThreadSummary[] };
      });
      for (const th of recentRes.threads) {
        if (!seenIds.has(th.id)) {
          seenIds.add(th.id);
          orderedThreadIds.push(th.id);
        }
      }
    }

    const existingMap = new Map(sessionSources.map((s) => [s.threadId, s]));
    const idsToFetch = orderedThreadIds.filter((id) => !existingMap.has(id)).slice(0, 5);

    if (idsToFetch.length > 0) {
      const fetchedThreads = await Promise.all(
        idsToFetch.map((tid) =>
          getThread(token, tid).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return null;
          })
        )
      );
      newlyFetchedMailSources = fetchedThreads
        .filter((th): th is ThreadSummary => th !== null)
        .map(formatThreadToSource);
    } else if (orderedThreadIds.length > 0) {
      newlyFetchedMailSources = orderedThreadIds
        .map((id) => existingMap.get(id))
        .filter((s): s is ZenoMailSource => Boolean(s))
        .slice(0, 4);
    }
  })();

  const fetchCalendarPromise = (async () => {
    if (!selectedModules.has('calendar')) return;
    try {
      const calendars = await listCalendars(token);
      const targetCals = [
        ...calendars.filter((c) => c.primary),
        ...calendars.filter((c) => !c.primary).slice(0, 2),
      ];
      if (targetCals.length === 0) {
        targetCals.push({ id: 'primary', summary: 'Principale', primary: true });
      }
      const timeMin = new Date(now.getTime() - calendarDaysPast * 86_400_000).toISOString();
      const timeMax = new Date(now.getTime() + calendarDaysFuture * 86_400_000).toISOString();
      const eventsNested = await Promise.all(
        targetCals.map((cal) =>
          listEvents(token, cal.id, timeMin, timeMax, cal.backgroundColor).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [];
          })
        )
      );
      const allEvents = eventsNested
        .flat()
        .filter((ev) => ev.status !== 'cancelled')
        .sort((a, b) => {
          const sa = a.start.dateTime || a.start.date || '';
          const sb = b.start.dateTime || b.start.date || '';
          return sa.localeCompare(sb);
        })
        .slice(0, 25);

      if (allEvents.length === 0) {
        calendarContextText = `Nessun evento trovato su Google Calendar tra -${calendarDaysPast} e +${calendarDaysFuture} giorni.`;
        return;
      }

      const lines = allEvents.map((ev) => {
        const startStr = ev.start.dateTime
          ? new Date(ev.start.dateTime).toLocaleString('it-IT', {
              weekday: 'short',
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : `${ev.start.date || ''} (Tutto il giorno)`;
        const endTime = ev.end.dateTime
          ? new Date(ev.end.dateTime).toLocaleTimeString('it-IT', {
              hour: '2-digit',
              minute: '2-digit',
            })
          : '';
        const att = (ev.attendees || [])
          .slice(0, 5)
          .map((a) => a.displayName || a.email)
          .join(', ');
        return [
          `• ${startStr}${endTime ? `–${endTime}` : ''}: ${ev.summary || '(Senza titolo)'}`,
          ev.location ? `Luogo: ${ev.location}` : '',
          ev.hangoutLink ? `Meet: ${ev.hangoutLink}` : '',
          att ? `Partecipanti: ${att}` : '',
          ev.description ? `Note: ${ev.description.slice(0, 140)}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
      });
      calendarContextText = lines.join('\n');

      for (const ev of allEvents.slice(0, 3)) {
        const startShort = ev.start.dateTime
          ? new Date(ev.start.dateTime).toLocaleString('it-IT', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : ev.start.date || '';
        nonMailSources.push({
          id: `cal-${ev.id}`,
          kind: 'calendar',
          title: ev.summary || '(Evento senza titolo)',
          subtitle: startShort,
          url: ev.hangoutLink || ev.htmlLink,
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchTasksPromise = (async () => {
    if (!selectedModules.has('tasks')) return;
    try {
      const lists = await listTaskLists(token);
      if (lists.length === 0) {
        tasksContextText = 'Nessun elenco attività trovato su Google Tasks.';
        return;
      }
      const selectedLists = lists.slice(0, 3);
      const tasksNested = await Promise.all(
        selectedLists.map(async (tl) => {
          const items = await listTasks(token, tl.id).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [];
          });
          return { listTitle: tl.title, items };
        })
      );

      const pendingLines: string[] = [];
      const doneLines: string[] = [];
      let sourceCount = 0;

      for (const group of tasksNested) {
        for (const t of group.items) {
          const dueLabel = t.due ? `Scadenza: ${t.due.slice(0, 10)}` : '';
          const noteLabel = t.notes ? `Note: ${t.notes.slice(0, 140)}` : '';
          const subLabel = t.parent ? '[voce checklist] ' : '';
          const line = `• [${group.listTitle}] ${subLabel}${t.title}${dueLabel ? ` · ${dueLabel}` : ''}${
            noteLabel ? ` · ${noteLabel}` : ''
          }`;
          if (t.status === 'needsAction') {
            pendingLines.push(line);
            if (!t.parent && sourceCount < 3) {
              nonMailSources.push({
                id: `task-${t.id}`,
                kind: 'tasks',
                title: t.title,
                subtitle: t.due ? `Scade ${t.due.slice(0, 10)}` : group.listTitle,
              });
              sourceCount += 1;
            }
          } else if (doneLines.length < 6) {
            doneLines.push(`✓ ${line.slice(2)}`);
          }
        }
      }

      if (pendingLines.length === 0 && doneLines.length === 0) {
        tasksContextText = 'Nessuna attività presente in Google Tasks.';
      } else {
        tasksContextText = [
          pendingLines.length > 0 ? `Da completare:\n${pendingLines.slice(0, 22).join('\n')}` : '',
          doneLines.length > 0 ? `Completate di recente:\n${doneLines.join('\n')}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchContactsPromise = (async () => {
    if (!selectedModules.has('contacts')) return;
    try {
      let pool = contacts && contacts.length > 0 ? contacts : [];
      if (pool.length === 0) {
        const [personal, directory] = await Promise.all([
          listContacts(token).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [] as WorkspaceContact[];
          }),
          listDirectoryPeople(token).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [] as WorkspaceContact[];
          }),
        ]);
        const seen = new Set<string>();
        pool = [...personal, ...directory].filter((c) => {
          const key = (c.email || c.resourceName).toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }

      if (pool.length === 0) {
        contactsContextText = 'Rubrica contatti vuota o non ancora caricata.';
        return;
      }

      const terms = [
        ...plannedContactQueries.map((q) => normalizeQuestionText(q)),
        ...normalizeQuestionText(userQuestion)
          .replace(/[^\p{L}\p{N}\s@.]/gu, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3),
      ].filter(Boolean);

      const matched = pool.filter((c) => {
        const hay = normalizeQuestionText(
          `${c.name} ${c.email} ${c.phone || ''} ${c.organization || ''} ${c.jobTitle || ''}`
        );
        return terms.some((t) => hay.includes(t));
      });

      const listToShow = (matched.length > 0 ? matched : pool).slice(0, 15);
      contactsContextText = listToShow
        .map((c) =>
          [
            `• ${c.name}`,
            c.email ? `<${c.email}>` : '',
            c.phone ? `Tel: ${c.phone}` : '',
            c.organization ? `Azienda: ${c.organization}` : '',
            c.jobTitle ? `Ruolo: ${c.jobTitle}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        )
        .join('\n');

      for (const c of (matched.length > 0 ? matched : listToShow).slice(0, 2)) {
        nonMailSources.push({
          id: `contact-${c.resourceName || c.email}`,
          kind: 'contacts',
          title: c.name,
          subtitle: c.email || c.phone || c.organization || 'Contatto',
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchDriveDocsSheetsPromise = (async () => {
    const needDrive = selectedModules.has('drive');
    const needDocs = selectedModules.has('docs');
    const needSheets = selectedModules.has('sheets');
    if (!needDrive && !needDocs && !needSheets) return;

    try {
      const queries = plannedDriveQueries.length > 0 ? plannedDriveQueries : [''];
      const collectedFiles: DriveFile[] = [];
      const seenFileIds = new Set<string>();

      const addFile = (f: DriveFile) => {
        if (!seenFileIds.has(f.id)) {
          seenFileIds.add(f.id);
          collectedFiles.push(f);
        }
      };

      const promises: Promise<void>[] = [];
      if (needDrive) {
        for (const q of queries) {
          promises.push(
            listDriveFiles(token, q, 'all')
              .then((res) => res.files.slice(0, 10).forEach(addFile))
              .catch((err) => {
                if (err instanceof WorkspaceAuthError) throw err;
              })
          );
        }
      }
      if (needDocs) {
        for (const q of queries) {
          promises.push(
            listGoogleDocs(token, q)
              .then((res) =>
                res.files.slice(0, 8).forEach((d) =>
                  addFile({
                    id: d.id,
                    name: d.name,
                    mimeType: 'application/vnd.google-apps.document',
                    modifiedTime: d.modifiedTime,
                    webViewLink: d.webViewLink,
                    owners: d.owners,
                    shared: d.shared,
                  })
                )
              )
              .catch((err) => {
                if (err instanceof WorkspaceAuthError) throw err;
              })
          );
        }
      }
      if (needSheets) {
        for (const q of queries) {
          promises.push(
            listGoogleSpreadsheets(token, q)
              .then((res) =>
                res.files.slice(0, 8).forEach((s) =>
                  addFile({
                    id: s.id,
                    name: s.name,
                    mimeType: 'application/vnd.google-apps.spreadsheet',
                    modifiedTime: s.modifiedTime,
                    webViewLink: s.webViewLink,
                    owners: s.owners,
                    shared: s.shared,
                  })
                )
              )
              .catch((err) => {
                if (err instanceof WorkspaceAuthError) throw err;
              })
          );
        }
      }

      await Promise.all(promises);

      // If keyword search returned empty, grab recent Drive files as fallback
      if (collectedFiles.length === 0 && queries.some((q) => q.length > 0)) {
        const fallback = await listDriveFiles(token, '', 'all').catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return { files: [] as DriveFile[] };
        });
        fallback.files.slice(0, 10).forEach(addFile);
      }

      if (collectedFiles.length === 0) {
        driveContextText = 'Nessun file trovato su Google Drive / Docs / Fogli.';
        return;
      }

      const fileLines = collectedFiles.slice(0, 16).map((f) => {
        const kindTag =
          f.mimeType === 'application/vnd.google-apps.document'
            ? 'Doc'
            : f.mimeType === 'application/vnd.google-apps.spreadsheet'
            ? 'Foglio'
            : f.mimeType === 'application/vnd.google-apps.folder'
            ? 'Cartella'
            : f.mimeType === 'application/pdf'
            ? 'PDF'
            : 'File';
        const mod = f.modifiedTime
          ? new Date(f.modifiedTime).toLocaleDateString('it-IT')
          : '';
        return `• [${kindTag}] ${f.name}${mod ? ` · Modificato: ${mod}` : ''}`;
      });

      const readableSnippets: string[] = [];
      if (readDriveContent) {
        const candidates = collectedFiles
          .filter(
            (f) =>
              f.mimeType === 'application/vnd.google-apps.document' ||
              f.mimeType === 'application/vnd.google-apps.spreadsheet' ||
              f.mimeType.startsWith('text/') ||
              f.name.toLowerCase().endsWith('.csv')
          )
          .slice(0, 2);

        for (const file of candidates) {
          try {
            const content = await readDriveFileInApp(token, file);
            if (content.textContent) {
              const snippet = summarizeDriveTextSnippet(file.mimeType, content.textContent);
              if (snippet) {
                readableSnippets.push(`--- Contenuto "${file.name}" ---\n${snippet}`);
              }
            }
          } catch (err) {
            if (err instanceof WorkspaceAuthError) throw err;
          }
        }
      }

      driveContextText = [
        `Elenco file trovati:\n${fileLines.join('\n')}`,
        readableSnippets.length > 0 ? readableSnippets.join('\n\n') : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      for (const f of collectedFiles.slice(0, 3)) {
        const kind: ZenoSourceKind =
          f.mimeType === 'application/vnd.google-apps.document'
            ? 'docs'
            : f.mimeType === 'application/vnd.google-apps.spreadsheet'
            ? 'sheets'
            : 'drive';
        nonMailSources.push({
          id: `${kind}-${f.id}`,
          kind,
          title: f.name,
          subtitle: f.modifiedTime
            ? `Aggiornato ${new Date(f.modifiedTime).toLocaleDateString('it-IT')}`
            : ZENO_MODULE_LABELS[kind],
          url: f.webViewLink,
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchNotesPromise = (async () => {
    if (!selectedModules.has('notes')) return;
    try {
      const { notes } = await loadZenoNotesFromDrive(token);
      if (notes.length === 0) {
        notesContextText = 'Nessuna nota rapida trovata in Zeno Note.';
        return;
      }
      const sorted = [...notes].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
      );
      notesContextText = sorted
        .slice(0, 12)
        .map(
          (n) =>
            `• ${n.pinned ? '📌 ' : ''}${n.title || '(Senza titolo)'}: ${(n.content || '').slice(
              0,
              280
            )}`
        )
        .join('\n');

      for (const n of sorted.slice(0, 2)) {
        nonMailSources.push({
          id: `note-${n.id}`,
          kind: 'notes',
          title: n.title || 'Nota rapida',
          subtitle: new Date(n.updatedAt).toLocaleDateString('it-IT'),
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchChatPromise = (async () => {
    if (!selectedModules.has('chat')) return;
    try {
      const spaces = await listChatSpaces(token);
      if (spaces.length === 0) {
        chatContextText = 'Nessuno spazio Google Chat trovato.';
        return;
      }
      const topSpaces = [...spaces]
        .sort((a, b) => (b.lastActiveTime || '').localeCompare(a.lastActiveTime || ''))
        .slice(0, 4);

      const spaceLogs = await Promise.all(
        topSpaces.map(async (sp) => {
          const msgs = await listChatMessages(token, sp.name, 6).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [];
          });
          const label = sp.resolvedDisplayName || sp.displayName || sp.partnerEmail || sp.name;
          const formattedMsgs = msgs
            .filter((m) => (m.text || m.formattedText || '').trim())
            .map((m) => {
              const sender = m.sender?.displayName || m.sender?.name || 'Utente';
              const date = m.createTime
                ? new Date(m.createTime).toLocaleString('it-IT', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
              return `  - [${date}] ${sender}: ${(m.text || m.formattedText || '').slice(0, 240)}`;
            });
          return formattedMsgs.length > 0
            ? `Spazio "${label}":\n${formattedMsgs.join('\n')}`
            : `Spazio "${label}": (nessun messaggio recente)`;
        })
      );

      chatContextText = spaceLogs.join('\n\n');
      if (topSpaces[0]) {
        nonMailSources.push({
          id: `chat-${topSpaces[0].name}`,
          kind: 'chat',
          title:
            topSpaces[0].resolvedDisplayName ||
            topSpaces[0].displayName ||
            topSpaces[0].partnerEmail ||
            'Google Chat',
          subtitle: `${topSpaces.length} chat consultate`,
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      chatContextText = 'Google Chat non configurato o non accessibile su questo account.';
    }
  })();

  const fetchRulesPromise = (async () => {
    if (!selectedModules.has('rules')) return;
    try {
      const [filters, labels] = await Promise.all([
        listGmailFilters(token).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return [];
        }),
        listLabels(token).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return [];
        }),
      ]);

      const labelById = new Map(labels.map((l) => [l.id, l.name]));
      const userTags = labels.filter(
        (l) => l.type === 'user' || l.name.startsWith(ZENO_TAG_LABEL_PREFIX)
      );

      const filterLines = filters.slice(0, 15).map((f) => {
        const crit = [
          f.criteria.from ? `Da: ${f.criteria.from}` : '',
          f.criteria.to ? `A: ${f.criteria.to}` : '',
          f.criteria.subject ? `Oggetto: ${f.criteria.subject}` : '',
          f.criteria.query ? `Query: ${f.criteria.query}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        const added = (f.action.addLabelIds || [])
          .map((id) => labelById.get(id) || id)
          .join(', ');
        const removed = (f.action.removeLabelIds || []).join(', ');
        return `• Se [${crit || 'criterio'}]: aggiungi [${added || '-'}], rimuovi [${removed || '-'}]`;
      });

      const tagLines = userTags.slice(0, 20).map((l) => l.name);

      rulesContextText = [
        filterLines.length > 0
          ? `Regole / Filtri Gmail attivi (${filters.length}):\n${filterLines.join('\n')}`
          : 'Nessun filtro Gmail configurato.',
        tagLines.length > 0 ? `Tag ed etichette utente: ${tagLines.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      nonMailSources.push({
        id: 'rules-overview',
        kind: 'rules',
        title: `${filters.length} regole Gmail · ${userTags.length} tag`,
        subtitle: 'Regole & Tag',
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  const fetchGroupsPromise = (async () => {
    if (!selectedModules.has('groups') || !userEmail) return;
    try {
      const res = await listMyWorkspaceGroups(token, userEmail);
      if (!res.apiSupported || res.groups.length === 0) {
        groupsContextText = res.errorMessage
          ? `Gruppi Workspace non disponibili (${res.errorMessage}).`
          : 'Nessun gruppo Workspace trovato per questo account.';
        return;
      }
      groupsContextText = res.groups
        .slice(0, 20)
        .map(
          (g) =>
            `• ${g.displayName} <${g.email}> (${g.roles.join(', ') || 'MEMBER'})${
              g.description ? ` — ${g.description.slice(0, 120)}` : ''
            }`
        )
        .join('\n');

      nonMailSources.push({
        id: 'groups-overview',
        kind: 'groups',
        title: `${res.groups.length} gruppi Workspace`,
        subtitle: res.groups[0]?.email || 'Gruppi',
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
    }
  })();

  await Promise.all([
    fetchMailPromise,
    fetchCalendarPromise,
    fetchTasksPromise,
    fetchContactsPromise,
    fetchDriveDocsSheetsPromise,
    fetchNotesPromise,
    fetchChatPromise,
    fetchRulesPromise,
    fetchGroupsPromise,
  ]);

  // Merge newly fetched email sources with existing session sources (keep newest up to 10)
  const mergedMap = new Map<string, ZenoMailSource>();
  for (const s of newlyFetchedMailSources) {
    mergedMap.set(s.threadId, s);
  }
  for (const s of sessionSources) {
    if (!mergedMap.has(s.threadId)) {
      mergedMap.set(s.threadId, s);
    }
  }
  const updatedSessionSources = Array.from(mergedMap.values()).slice(0, 10);

  // Step 3: Build multi-turn unified Workspace response (+ optional confirmed action proposal)
  onPhaseChange?.('Zeno sta preparando la risposta...');

  const workspaceSections: string[] = [];
  if (openMailContext && includeOpenMailContext) {
    workspaceSections.push(
      `[EMAIL ATTUALMENTE APERTA]\nOggetto: ${openMailContext.subject}\n${openMailContext.summaryText}`
    );
  }
  if (updatedSessionSources.length > 0 && (selectedModules.has('mail') || newlyFetchedMailSources.length > 0 || sessionSources.length > 0)) {
    const blocks = updatedSessionSources.map(
      (s, i) => `[EMAIL #${i + 1} · ID:${s.threadId}]\n${s.contextText}`
    );
    workspaceSections.push(`[POSTA / GMAIL]\n${blocks.join('\n\n---\n\n')}`);
  }
  if (calendarContextText) {
    workspaceSections.push(`[GOOGLE CALENDAR]\n${calendarContextText}`);
  }
  if (tasksContextText) {
    workspaceSections.push(`[ATTIVITÀ / GOOGLE TASKS]\n${tasksContextText}`);
  }
  if (contactsContextText) {
    workspaceSections.push(`[CONTATTI & DIRECTORY]\n${contactsContextText}`);
  }
  if (driveContextText) {
    workspaceSections.push(`[DRIVE, DOCS & FOGLI]\n${driveContextText}`);
  }
  if (notesContextText) {
    workspaceSections.push(`[NOTE RAPIDE ZENO]\n${notesContextText}`);
  }
  if (chatContextText) {
    workspaceSections.push(`[GOOGLE CHAT]\n${chatContextText}`);
  }
  if (rulesContextText) {
    workspaceSections.push(`[REGOLE GMAIL & TAG]\n${rulesContextText}`);
  }
  if (groupsContextText) {
    workspaceSections.push(`[GRUPPI WORKSPACE]\n${groupsContextText}`);
  }
  for (const att of attachments) {
    if (att.textContent && att.textContent.trim()) {
      workspaceSections.push(
        `[ALLEGATO FORNITO DALL'UTENTE: "${att.name}"]\n${att.textContent.trim().slice(0, 8000)}`
      );
    }
  }

  const imageParts = attachments
    .filter((att) => att.base64Data && att.mimeType.startsWith('image/'))
    .map((att) => ({
      inlineData: {
        mimeType: att.mimeType,
        data: att.base64Data as string,
      },
    }));

  const contents = [
    ...history.slice(-10).map((turn) => ({
      role: turn.role === 'user' ? 'user' : 'model',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [
        ...imageParts,
        {
          text: [
            `Data e ora attuali: ${nowStr} (ISO locale di riferimento: ${localIsoRef})`,
            userName ? `Nome utente: ${userName.split(' ')[0]}` : '',
            userEmail ? `Email utente: ${userEmail}` : '',
            workspaceSections.length > 0
              ? `Dati recuperati in tempo reale da Zeno Workspace:\n\n${workspaceSections.join(
                  '\n\n====================\n\n'
                )}`
              : 'Nessun dato Workspace recuperato.',
            `Messaggio dell'utente:\n${userQuestion}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ],
    },
  ];

  const systemInstruction =
    'Sei Zeno, l’assistente intelligente completo di Zeno Mail con accesso integrato a Posta, Google Calendar, Attività (Tasks), Contatti & Directory, Drive, Docs, Fogli, Note, Google Chat, Gruppi e Regole. ' +
    'Parla sempre in italiano con tono amichevole, diretto, sveglio e naturale (dai del "tu", zero burocrazia), con risposte chiare e facili da leggere o ascoltare ad alta voce. ' +
    'Basati ESCLUSIVAMENTE sui dati reali recuperati da Zeno Workspace o sugli allegati forniti: non inventare mai date, orari, nomi, numeri o contenuti. Se un dato manca, dillo chiaramente e suggerisci dove cercarlo. ' +
    'Restituisci SEMPRE un oggetto JSON valido con questa struttura esatta:\n' +
    '{\n' +
    '  "replyText": "La tua risposta completa in italiano",\n' +
    '  "proposedAction": null oppure un oggetto azione se l’utente chiede esplicitamente di creare/fissare un evento, un’attività o preparare/scrivere un’email:\n' +
    '    - Eventi Calendar: { "type": "create_event", "label": "Fissa su Calendar: ...", "summary": "...", "startDateTime": "YYYY-MM-DDTHH:mm", "endDateTime": "YYYY-MM-DDTHH:mm", "location": "", "attendees": ["..."], "description": "", "addMeetLink": false }\n' +
    '    - Attività Tasks: { "type": "create_task", "label": "Aggiungi ad Attività: ...", "title": "...", "due": "YYYY-MM-DD", "notes": "" }\n' +
    '    - Bozza Email: { "type": "compose_email", "label": "Prepara bozza per ...", "to": "email@...", "subject": "...", "bodyText": "..." }\n' +
    '}\n' +
    'Imposta "proposedAction": null per tutte le domande puramente informative.';

  const rawAnswer = await callGeminiEndpoint({
    model,
    contents,
    systemInstruction,
    generationConfig: { responseMimeType: 'application/json' },
  });

  let replyText = '';
  let proposedAction: ZenoProposedAction | null = null;

  try {
    const parsed = JSON.parse(stripJsonFences(rawAnswer)) as {
      replyText?: unknown;
      proposedAction?: unknown;
    };
    if (typeof parsed.replyText === 'string' && parsed.replyText.trim()) {
      replyText = parsed.replyText.trim();
    }
    proposedAction = sanitizeProposedAction(parsed.proposedAction);
  } catch {
    replyText = rawAnswer.trim();
  }

  if (!replyText) {
    replyText = rawAnswer.trim() || 'Eccomi! Dimmi pure altro se ti serve.';
  }

  const citedSources =
    newlyFetchedMailSources.length > 0
      ? newlyFetchedMailSources.slice(0, 4)
      : selectedModules.has('mail')
      ? sessionSources.slice(0, 3)
      : [];

  const workspaceSources: ZenoWorkspaceSource[] = [
    ...citedSources.map((s) => ({
      id: `mail-${s.threadId}`,
      kind: 'mail' as const,
      title: s.subject,
      subtitle: `${s.from} · ${s.dateLabel.split(',')[0]}`,
      threadId: s.threadId,
    })),
    ...nonMailSources,
  ].slice(0, 7);

  return {
    replyText,
    citedSources,
    updatedSessionSources,
    workspaceSources,
    consultedModules,
    proposedAction,
  };
}

export async function askGeminiStudioGeneral(options: {
  userQuestion: string;
  history: ZenoChatTurn[];
  model?: GeminiStudioModel;
  attachments?: GeminiStudioAttachment[];
  userName?: string;
}): Promise<{ replyText: string }> {
  const {
    userQuestion,
    history,
    model = 'gemini-4-hydrogen',
    attachments = [],
    userName,
  } = options;

  const textBlocks = attachments
    .filter((a) => a.textContent && a.textContent.trim())
    .map((a) => `[ALLEGATO "${a.name}"]\n${a.textContent!.trim().slice(0, 12000)}`);

  const imageParts = attachments
    .filter((a) => a.base64Data && a.mimeType.startsWith('image/'))
    .map((a) => ({
      inlineData: {
        mimeType: a.mimeType,
        data: a.base64Data as string,
      },
    }));

  const contents = [
    ...history.slice(-14).map((turn) => ({
      role: turn.role === 'user' ? 'user' : 'model',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [
        ...imageParts,
        {
          text: [
            textBlocks.length > 0 ? textBlocks.join('\n\n---\n\n') : '',
            userQuestion,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ],
    },
  ];

  const systemInstruction =
    `Sei Gemini Studio integrato in Zeno Mail per Google Workspace Business Starter${
      userName ? ` (utente: ${userName.split(' ')[0]})` : ''
    }. ` +
    'Rispondi sempre in italiano chiaro, strutturato, pratico e professionale (salvo diversa richiesta linguistica dell’utente). ' +
    'Aiuta con scrittura email, verbali, traduzioni, analisi di documenti/immagini allegati, formule per Google Fogli, sintesi operative e brainstorming aziendale.';

  const replyText = await callGeminiEndpoint({
    model,
    contents,
    systemInstruction,
  });

  return { replyText: replyText.trim() };
}

export async function transcribeVoiceWithGemini(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const cleanMime = mimeType.split(';')[0] || 'audio/webm';
  return callGeminiEndpoint({
    model: 'gemini-3.5-transcribe',
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: base64Audio,
            },
          },
          {
            text: 'Trascrivi esattamente in italiano (o nella lingua parlata) questa domanda vocale rivolta all’assistente email Zeno. Restituisci solo il testo trascritto senza aggiungere altro.',
          },
        ],
      },
    ],
  });
}

export interface ZenoRecapAiResponse {
  summary: string;
  recentTopicsAndOffers: {
    title: string;
    detail: string;
    dateLabel?: string;
    threadId?: string;
  }[];
  commitments: {
    owner: 'noi' | 'cliente' | 'entrambi';
    text: string;
    threadId?: string;
  }[];
  openQuestions: {
    text: string;
    severity: 'alta' | 'normale';
    threadId?: string;
  }[];
}

export async function generateZenoRecapJson(params: {
  counterpartyLabel: string;
  userEmail: string;
  contextText: string;
  validThreadIds: Set<string>;
}): Promise<ZenoRecapAiResponse> {
  const todayIt = new Date().toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const systemInstruction =
    'Sei Zeno Recap, la memoria relazionale integrata in Zeno Mail. ' +
    'Analizza esclusivamente i dati reali forniti (cronologia Gmail, Progetti, Email Lifecycle, Follow-up, Calendar, Tasks) ' +
    'per preparare chi sta per rispondere a una conversazione con un contatto/cliente esterno. ' +
    'Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura esatta:\n' +
    '{\n' +
    '  "summary": "Sintesi chiara in italiano (2-3 frasi) sullo stato della relazione, cosa è successo di recente e qual è il focus attuale.",\n' +
    '  "recentTopicsAndOffers": [\n' +
    '    { "title": "Argomento o offerta sintetica", "detail": "Dettaglio con cifre, riferimenti o condizioni reali presenti nei messaggi", "dateLabel": "es. 04 dic", "threadId": "ID esatto del thread Gmail se presente o stringa vuota" }\n' +
    '  ],\n' +
    '  "commitments": [\n' +
    '    { "owner": "noi" | "cliente" | "entrambi", "text": "Promessa o impegno esplicito preso", "threadId": "ID esatto del thread Gmail o stringa vuota" }\n' +
    '  ],\n' +
    '  "openQuestions": [\n' +
    '    { "text": "Questione aperta, domanda senza risposta o punto in sospeso", "severity": "alta" | "normale", "threadId": "ID esatto del thread Gmail o stringa vuota" }\n' +
    '  ]\n' +
    '}\n' +
    'Regole ferree:\n' +
    '- Scrivi in italiano conciso, concreto e professionale.\n' +
    '- NON inventare mai importi, preventivi, date, promesse o impegni non presenti nei testi forniti.\n' +
    '- Massimo 5 voci per recentTopicsAndOffers, 6 per commitments, 5 per openQuestions. Se una categoria non ha elementi reali, restituisci array vuoto [].\n' +
    '- Usa "threadId" solo copiando esattamente uno degli ID [threadId: ...] presenti nel contesto, altrimenti "".';

  const raw = await callGeminiEndpoint({
    model: 'gemini-4-hydrogen',
    systemInstruction,
    prompt: `Data odierna: ${todayIt}\nUtente Zeno: ${params.userEmail || 'me'}\nInterlocutore analizzato: ${params.counterpartyLabel}\n\n${params.contextText}`,
    generationConfig: { responseMimeType: 'application/json' },
  });

  const parsed = JSON.parse(stripJsonFences(raw)) as {
    summary?: unknown;
    recentTopicsAndOffers?: unknown;
    commitments?: unknown;
    openQuestions?: unknown;
  };

  const resolveThreadId = (val: unknown): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const clean = val.trim();
    return clean && params.validThreadIds.has(clean) ? clean : undefined;
  };

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'Nessuna sintesi disponibile per questo interlocutore.';

  const recentTopicsAndOffers = Array.isArray(parsed.recentTopicsAndOffers)
    ? parsed.recentTopicsAndOffers
        .map((item) => {
          const obj = (item || {}) as Record<string, unknown>;
          const title = typeof obj.title === 'string' ? obj.title.trim() : '';
          const detail = typeof obj.detail === 'string' ? obj.detail.trim() : '';
          if (!title && !detail) return null;
          return {
            title: title || 'Argomento discusso',
            detail,
            dateLabel: typeof obj.dateLabel === 'string' ? obj.dateLabel.trim() || undefined : undefined,
            threadId: resolveThreadId(obj.threadId),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 6)
    : [];

  const commitments = Array.isArray(parsed.commitments)
    ? parsed.commitments
        .map((item) => {
          const obj = (item || {}) as Record<string, unknown>;
          const text = typeof obj.text === 'string' ? obj.text.trim() : '';
          if (!text) return null;
          const rawOwner = typeof obj.owner === 'string' ? obj.owner.trim().toLowerCase() : '';
          const owner: 'noi' | 'cliente' | 'entrambi' =
            rawOwner === 'noi' || rawOwner === 'cliente' || rawOwner === 'entrambi'
              ? rawOwner
              : 'entrambi';
          return {
            owner,
            text,
            threadId: resolveThreadId(obj.threadId),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 6)
    : [];

  const openQuestions = Array.isArray(parsed.openQuestions)
    ? parsed.openQuestions
        .map((item) => {
          const obj = (item || {}) as Record<string, unknown>;
          const text = typeof obj.text === 'string' ? obj.text.trim() : '';
          if (!text) return null;
          const rawSeverity = typeof obj.severity === 'string' ? obj.severity.trim().toLowerCase() : '';
          const severity: 'alta' | 'normale' = rawSeverity === 'alta' ? 'alta' : 'normale';
          return {
            text,
            severity,
            threadId: resolveThreadId(obj.threadId),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 6)
    : [];

  return {
    summary,
    recentTopicsAndOffers,
    commitments,
    openQuestions,
  };
}

