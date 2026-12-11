import { GoogleGenAI } from '@google/genai';

// Cache verified Google OAuth access tokens briefly in memory (90s)
const verifiedTokenCache = new Map<string, { email: string; expiresAt: number }>();

export async function verifyWorkspaceBearerToken(
  authHeader: string | undefined
): Promise<string | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const cached = verifiedTokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.email;
  }

  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: string; sub?: string };
    const identity = data.email || data.sub || 'workspace-user';
    verifiedTokenCache.set(token, {
      email: identity,
      expiresAt: Date.now() + 90_000,
    });
    if (verifiedTokenCache.size > 500) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }
    return identity;
  } catch {
    return null;
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeminiAssistBody {
  task?: string;
  prompt?: string;
  context?: string;
  tone?: string;
}

export async function handleGeminiAssistRequest(
  authHeader: string | undefined,
  body: GeminiAssistBody | null | undefined
): Promise<{ status: number; payload: { text?: string; error?: string } }> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: {
        error: 'Sessione Google Workspace non valida o scaduta. Accedi nuovamente.',
      },
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      payload: {
        error:
          'Chiave Gemini API non configurata sul server. Verifica la variabile GEMINI_API_KEY nelle impostazioni ambiente (Settings > Secrets su AI Studio o Environment Variables su Vercel).',
      },
    };
  }

  const task = typeof body?.task === 'string' ? body.task : 'chat';
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const context = typeof body?.context === 'string' ? body.context.trim().slice(0, 24_000) : '';
  const tone = typeof body?.tone === 'string' ? body.tone.trim() : '';

  if (!prompt && !context) {
    return {
      status: 400,
      payload: { error: 'Inserisci una richiesta o un testo da elaborare.' },
    };
  }

  let systemInstruction =
    'Sei Gemini integrato in Zeno, un client aziendale di posta e produttività per Google Workspace. ' +
    'Rispondi sempre in italiano chiaro, professionale e conciso (salvo esplicita richiesta di traduzione). ' +
    'Non inventare mai fatti, date o allegati non presenti nel contesto fornito.';

  let contents = '';
  let responseMimeType: string | undefined = undefined;

  if (task === 'summarize_thread') {
    systemInstruction +=
      ' Riassumi la conversazione email in modo strutturato: 1) Sintesi in 2-3 frasi, 2) Punti chiave e decisioni, 3) Azioni richieste o scadenze se presenti.';
    contents = `Conversazione email da riassumere:\n\n${context}\n\n${prompt || ''}`.trim();
  } else if (task === 'draft_email' || task === 'rewrite_email') {
    systemInstruction +=
      ' Scrivi solo il corpo del messaggio email pronto da inviare (senza oggetto né firme fittizie, a meno che non siano richiesti). Mantieni uno stile naturale e aziendale.';
    const parts = [
      prompt ? `Istruzione dell'utente: ${prompt}` : '',
      tone ? `Tono desiderato: ${tone}` : '',
      context ? `Contesto / Bozza attuale / Email a cui rispondere:\n${context}` : '',
    ].filter(Boolean);
    contents = parts.join('\n\n');
  } else if (task === 'extract_event') {
    responseMimeType = 'application/json';
    systemInstruction =
      'Sei un estrattore di eventi Google Calendar per Zeno. Analizza la conversazione email e restituisci ESCLUSIVAMENTE un oggetto JSON valido con queste chiavi esatte: ' +
      '"summary" (titolo breve e chiaro dell’evento o appuntamento), ' +
      '"startDateTime" (formato locale YYYY-MM-DDTHH:mm, es. 2026-12-03T09:30; se la data non è chiara usa il giorno lavorativo successivo alle 09:00), ' +
      '"endDateTime" (formato locale YYYY-MM-DDTHH:mm, di default 1 ora dopo l’inizio se non specificato), ' +
      '"location" (luogo, indirizzo o "Google Meet" se call/videoconferenza, altrimenti ""), ' +
      '"attendees" (array di stringhe con soli indirizzi email validi trovati nella conversazione, senza duplicati), ' +
      '"description" (breve ordine del giorno in italiano estratto dall’email).';
    contents = `${prompt ? `${prompt}\n\n` : ''}Email da cui estrarre l'evento:\n\n${context}`.trim();
  } else if (task === 'extract_sheet_row') {
    responseMimeType = 'application/json';
    systemInstruction =
      'Sei un estrattore di dati strutturati per Google Fogli integrato in Zeno Mail. ' +
      'Restituisci ESCLUSIVAMENTE un oggetto JSON valido con le chiavi esatte: "headers" (array di stringhe), ' +
      '"values" (array di stringhe della stessa lunghezza di headers) e "summary" (breve riepilogo in italiano). ' +
      'Non inventare mai valori assenti dal contesto: lascia "" se un dato non è presente. ' +
      'Se sono fornite colonne esistenti, mantieni esattamente quelle nello stesso ordine.';
    contents = `${prompt ? `${prompt}\n\n` : ''}Contenuto da estrarre:\n\n${context}`.trim();
  } else if (task === 'drive_assist') {
    systemInstruction +=
      ' Elabora il contenuto del documento Google Drive fornito secondo le istruzioni dell’utente (riassunto chiaro per punti o traduzione fedele mantenendo la struttura).';
    contents = [
      prompt ? `Richiesta: ${prompt}` : 'Riassumi questo documento in italiano.',
      context ? `Contenuto documento:\n${context}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  } else {
    const parts = [
      context ? `Contesto corrente in Zeno:\n${context}` : '',
      prompt ? `Richiesta utente (${userIdentity}):\n${prompt}` : '',
    ].filter(Boolean);
    contents = parts.join('\n\n');
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        ...(responseMimeType ? { responseMimeType } : {}),
      },
    });
    return { status: 200, payload: { text: response.text || '' } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore chiamata Gemini API.';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
    return { status, payload: { error: msg } };
  }
}

export interface GeminiChatBody {
  prompt?: string;
  contents?: unknown;
  systemInstruction?: string | { parts?: { text?: string }[] };
  generationConfig?: { responseMimeType?: string };
  model?: string;
}

const ALLOWED_SERVER_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-3.5-transcribe',
]);

export async function handleGeminiChatRequest(
  body: GeminiChatBody | null | undefined
): Promise<{ status: number; payload: { text?: string; modelUsed?: string; error?: string } }> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      payload: {
        error:
          'Chiave Gemini API non configurata sul server. Verifica la variabile GEMINI_API_KEY nelle impostazioni ambiente (Settings > Secrets su AI Studio o Environment Variables su Vercel).',
      },
    };
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const formattedContents = body?.contents || (prompt ? prompt : null);
  if (!formattedContents) {
    return {
      status: 400,
      payload: { error: 'Manca il campo "prompt" o "contents".' },
    };
  }

  let systemInstruction: string | undefined = undefined;
  if (typeof body?.systemInstruction === 'string') {
    systemInstruction = body.systemInstruction;
  } else if (
    body?.systemInstruction &&
    Array.isArray(body.systemInstruction.parts)
  ) {
    systemInstruction = body.systemInstruction.parts
      .map((p) => p?.text || '')
      .filter(Boolean)
      .join('\n');
  }

  const requestedModel =
    typeof body?.model === 'string' && ALLOWED_SERVER_MODELS.has(body.model)
      ? body.model
      : 'gemini-4-hydrogen';

  const responseMimeType =
    typeof body?.generationConfig?.responseMimeType === 'string'
      ? body.generationConfig.responseMimeType
      : undefined;

  try {
    const response = await ai.models.generateContent({
      model: requestedModel,
      contents: formattedContents as Parameters<typeof ai.models.generateContent>[0]['contents'],
      config: {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(responseMimeType ? { responseMimeType } : {}),
      },
    });
    return {
      status: 200,
      payload: { text: response.text || '', modelUsed: requestedModel },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore chiamata Gemini API.';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
    return { status, payload: { error: msg } };
  }
}
