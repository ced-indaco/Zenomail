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

export async function askGeminiAssist(
  token: string,
  payload: {
    task: GeminiAssistTask;
    prompt: string;
    context?: string;
    tone?: string;
  }
): Promise<string> {
  const res = await fetch('/api/gemini/assist', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Gemini richiede l’avvio di Zeno con il server Node.js incluso (es. Cloud Run / VPS con `npm start`) per elaborare le richieste in sicurezza.'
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
    summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : 'Riunione da email',
    startDateTime: typeof parsed.startDateTime === 'string' ? parsed.startDateTime.trim() : '',
    endDateTime: typeof parsed.endDateTime === 'string' ? parsed.endDateTime.trim() : '',
    location: typeof parsed.location === 'string' ? parsed.location.trim() : '',
    attendees: Array.isArray(parsed.attendees)
      ? parsed.attendees.filter((a): a is string => typeof a === 'string' && a.includes('@'))
      : [],
    description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
  };
}

