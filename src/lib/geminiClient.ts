import {
  getThread,
  listThreads,
  ThreadSummary,
  WorkspaceAuthError,
} from './gmailApi';

export type GeminiAssistTask =
  | 'summarize_thread'
  | 'draft_email'
  | 'rewrite_email'
  | 'extract_event'
  | 'drive_assist'
  | 'chat';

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

const SYSTEM_INSTRUCTIONS: Record<GeminiAssistTask, string> = {
  summarize_thread:
    'Sei un assistente email professionale integrato in Zeno Mail. Riassumi in italiano in modo chiaro, sintetico e strutturato i punti chiave, le decisioni e le eventuali azioni richieste della conversazione email fornita.',
  draft_email:
    "Sei un assistente email professionale integrato in Zeno Mail. Scrivi una bozza di email completa, cortese e pronta all'invio in italiano (o nella lingua richiesta) basata sulle istruzioni e sul contesto. Restituisci solo il testo dell'email senza preamboli.",
  rewrite_email:
    "Sei un assistente email professionale integrato in Zeno Mail. Riscrivi e migliora il testo dell'email fornito rendendolo chiaro, naturale e professionale. Restituisci solo il testo riscritto senza commenti aggiuntivi.",
  extract_event:
    "Estrai i dettagli di un eventuale evento o riunione dal testo dell'email e restituisci ESCLUSIVAMENTE un oggetto JSON valido con queste esatte chiavi: summary (stringa), startDateTime (stringa ISO 8601 locale YYYY-MM-DDTHH:mm oppure vuota se non trovata), endDateTime (stringa ISO 8601 locale YYYY-MM-DDTHH:mm oppure vuota), location (stringa), attendees (array di indirizzi email), description (stringa breve). Non aggiungere markdown o testo fuori dal JSON.",
  drive_assist:
    'Sei un assistente produttività integrato in Zeno Workspace. Analizza le informazioni dei documenti e file forniti e rispondi in italiano in modo chiaro, preciso e utile.',
  chat:
    "Sei Zeno, l'assistente AI integrato in Zeno Mail. Rispondi in italiano in modo naturale e chiaro.",
};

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
    ...(task === 'extract_event' && {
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

  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as Partial<ExtractedCalendarEvent>;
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

export async function askZenoMailbox(
  token: string,
  options: {
    userQuestion: string;
    history: ZenoChatTurn[];
    sessionSources: ZenoMailSource[];
    openMailContext?: { subject: string; summaryText: string } | null;
    includeOpenMailContext?: boolean;
    userName?: string;
    onPhaseChange?: (phase: string) => void;
  }
): Promise<{
  replyText: string;
  citedSources: ZenoMailSource[];
  updatedSessionSources: ZenoMailSource[];
}> {
  const {
    userQuestion,
    history,
    sessionSources,
    openMailContext,
    includeOpenMailContext = true,
    userName,
    onPhaseChange,
  } = options;

  const nowStr = new Date().toLocaleString('it-IT', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Step 1: Plan whether we need to search Gmail and which queries to run
  onPhaseChange?.('Analizzo la tua domanda...');
  let needsSearch = true;
  let plannedQueries: string[] = [];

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
        'Sei il pianificatore di ricerca Gmail per l’assistente Zeno. Restituisci SOLO un oggetto JSON valido con: ' +
        '"needsSearch" (boolean: false solo se la domanda riguarda chiaramente la email aperta o le email già recuperate in sessione oppure è puro saluto/chiacchiera; true se serve cercare nuove email in Gmail), ' +
        '"gmailQueries" (array di 1-3 query Gmail concise, usando operatori come OR tra sinonimi italiani/inglesi, es. "volo OR flight OR boarding OR Ryanair OR ITA" oppure "hotel OR booking OR albergo OR prenotazione", oppure "in:inbox" per domande generiche sulle ultime email).',
      prompt: [
        `Data e ora attuali: ${nowStr}`,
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

    const cleaned = plannerRaw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as {
      needsSearch?: boolean;
      gmailQueries?: unknown;
    };

    if (typeof parsed.needsSearch === 'boolean') {
      needsSearch = parsed.needsSearch;
    }
    if (Array.isArray(parsed.gmailQueries)) {
      plannedQueries = parsed.gmailQueries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 3);
    }
  } catch {
    plannedQueries = buildFallbackSearchQueries(userQuestion);
  }

  if (needsSearch && plannedQueries.length === 0) {
    plannedQueries = buildFallbackSearchQueries(userQuestion);
  }

  // Step 2: Run Gmail searches & hydrate full thread bodies
  let newlyFetchedSources: ZenoMailSource[] = [];
  if (needsSearch) {
    onPhaseChange?.('Cerco tra le tue email...');
    const queryResults = await Promise.all(
      plannedQueries.map((q) =>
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

    // Fallback to recent Inbox if queries found nothing
    if (orderedThreadIds.length === 0) {
      const recentRes = await listThreads(token, {
        labelIds: ['INBOX'],
        maxResults: 8,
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
    const idsToFetch = orderedThreadIds.filter((id) => !existingMap.has(id)).slice(0, 6);

    if (idsToFetch.length > 0) {
      onPhaseChange?.(`Leggo ${idsToFetch.length} conversazioni trovate...`);
      const fetchedThreads = await Promise.all(
        idsToFetch.map((tid) =>
          getThread(token, tid).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return null;
          })
        )
      );
      newlyFetchedSources = fetchedThreads
        .filter((th): th is ThreadSummary => th !== null)
        .map(formatThreadToSource);
    } else if (orderedThreadIds.length > 0) {
      // Matched threads that were already in sessionSources
      newlyFetchedSources = orderedThreadIds
        .map((id) => existingMap.get(id))
        .filter((s): s is ZenoMailSource => Boolean(s))
        .slice(0, 5);
    }
  }

  // Merge newly fetched sources with existing session sources (keep newest up to 10)
  const mergedMap = new Map<string, ZenoMailSource>();
  for (const s of newlyFetchedSources) {
    mergedMap.set(s.threadId, s);
  }
  for (const s of sessionSources) {
    if (!mergedMap.has(s.threadId)) {
      mergedMap.set(s.threadId, s);
    }
  }
  const updatedSessionSources = Array.from(mergedMap.values()).slice(0, 10);

  // Step 3: Build multi-turn conversational Gemini request
  onPhaseChange?.('Zeno sta preparando la risposta...');

  const emailContextSections: string[] = [];
  if (openMailContext && includeOpenMailContext) {
    emailContextSections.push(
      `[EMAIL ATTUALMENTE APERTA]\nOggetto: ${openMailContext.subject}\n${openMailContext.summaryText}`
    );
  }
  if (updatedSessionSources.length > 0) {
    const blocks = updatedSessionSources.map(
      (s, i) => `[EMAIL #${i + 1} · ID:${s.threadId}]\n${s.contextText}`
    );
    emailContextSections.push(blocks.join('\n\n====================\n\n'));
  }

  const contents = [
    ...history.slice(-10).map((turn) => ({
      role: turn.role === 'user' ? 'user' : 'model',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [
        {
          text: [
            `Data e ora attuali: ${nowStr}`,
            userName ? `Nome utente: ${userName.split(' ')[0]}` : '',
            emailContextSections.length > 0
              ? `Contesto dalle email dell'utente:\n\n${emailContextSections.join('\n\n')}`
              : 'Nessuna email specifica recuperata finora.',
            `Messaggio dell'utente:\n${userQuestion}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ],
    },
  ];

  const systemInstruction =
    'Sei Zeno, l’assistente personale integrato in Zeno Mail ("parla alla propria email"). ' +
    'Parla sempre in italiano con un tono colloquiale, amichevole, informale e naturale (dai del "tu", come un assistente sveglio e alla mano, mai burocratico). ' +
    'Mantieni il filo della conversazione precedente senza ripeterti inutilmente nei follow-up. ' +
    'Basati SOLO sulle informazioni presenti nelle email fornite (orari di voli, gate/terminal, codici prenotazione/PNR, hotel, treni, date, mittenti, allegati, importi). ' +
    'Scrivi risposte chiare, dirette e scorrevoli anche se lette ad alta voce: metti bene in evidenza orari, date e codici importanti. ' +
    'Se una cosa non c’è nelle email recuperate, dillo con sincerità in modo simpatico e suggerisci eventualmente come riformulare la ricerca. Non inventare mai dati.';

  const replyText = await callGeminiEndpoint({
    contents,
    systemInstruction,
  });

  const citedSources =
    newlyFetchedSources.length > 0
      ? newlyFetchedSources.slice(0, 4)
      : needsSearch
      ? []
      : sessionSources.slice(0, 3);

  return {
    replyText,
    citedSources,
    updatedSessionSources,
  };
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
