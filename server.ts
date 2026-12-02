import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import 'dotenv/config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Cache verified Google OAuth access tokens briefly in memory (90s)
const verifiedTokenCache = new Map<string, { email: string; expiresAt: number }>();

async function verifyWorkspaceBearerToken(authHeader: string | undefined): Promise<string | null> {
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

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/gemini/assist', async (req, res) => {
    const userIdentity = await verifyWorkspaceBearerToken(req.headers.authorization);
    if (!userIdentity) {
      res.status(401).json({
        error: 'Sessione Google Workspace non valida o scaduta. Accedi nuovamente.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Chiave Gemini API non configurata sul server. Verifica la variabile GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      task?: string;
      prompt?: string;
      context?: string;
      tone?: string;
    };

    const task = typeof body?.task === 'string' ? body.task : 'chat';
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const context = typeof body?.context === 'string' ? body.context.trim().slice(0, 24_000) : '';
    const tone = typeof body?.tone === 'string' ? body.tone.trim() : '';

    if (!prompt && !context) {
      res.status(400).json({ error: 'Inserisci una richiesta o un testo da elaborare.' });
      return;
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
      res.json({ text: response.text || '' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore chiamata Gemini API.';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
      res.status(status).json({ error: msg });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build dist/ non trovata. Esegui npm run build.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Zeno server attivo su http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Errore avvio server Zeno:', err);
  process.exit(1);
});
