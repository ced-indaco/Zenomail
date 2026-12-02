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
    "Sei Gemini, l'assistente AI integrato in Zeno Mail. Rispondi in italiano (salvo diversa richiesta) in modo chiaro, professionale e direttamente utilizzabile.",
};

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

  const res = await fetch('/api/gemini', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: promptParts.join('\n\n'),
      systemInstruction,
      ...(task === 'extract_event' && {
        generationConfig: { responseMimeType: 'application/json' },
      }),
    }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Endpoint /api/gemini non trovato su Vercel. Verifica che il file api/gemini.js sia presente nella cartella principale del repository.'
      );
    }
    throw new Error(`Risposta non valida dal servizio Gemini (${res.status}).`);
  }

  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Errore servizio Gemini (${res.status}).`);
  }
  return data.text || '';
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
