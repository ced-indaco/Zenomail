import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import {
  type GeminiAssistBody,
  type GeminiChatBody,
  handleGeminiAssistRequest,
  handleGeminiChatRequest,
} from './lib/geminiAssistHandler.ts';
import {
  handleWaConnect,
  handleWaGetMessages,
  handleWaLogout,
  handleWaSendMessage,
  handleWaStatus,
} from './lib/whatsappGateway.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_WA_ORIGINS = new Set<string>([
  'https://zenomail.it',
  'https://www.zenomail.it',
  ...(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
]);

function isAllowedWaOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  if (ALLOWED_WA_ORIGINS.has(origin)) return origin;
  if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(origin)) {
    return origin;
  }
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    return origin;
  }
  return null;
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '10mb' }));

  app.use('/api/whatsapp', (req, res, next) => {
    const allowedOrigin = isAllowedWaOrigin(req.headers.origin);
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.post('/api/gemini', async (req, res) => {
    const result = await handleGeminiChatRequest(req.body as GeminiChatBody);
    res.status(result.status).json(result.payload);
  });

  app.post('/api/gemini/assist', async (req, res) => {
    const result = await handleGeminiAssistRequest(
      req.headers.authorization,
      req.body as GeminiAssistBody
    );
    res.status(result.status).json(result.payload);
  });

  app.post('/api/whatsapp/connect', async (req, res) => {
    const forceNewQr = Boolean((req.body as { forceNewQr?: boolean } | undefined)?.forceNewQr);
    const result = await handleWaConnect(req.headers.authorization, forceNewQr);
    res.status(result.status).json(result.payload);
  });

  app.get('/api/whatsapp/status', async (req, res) => {
    const result = await handleWaStatus(req.headers.authorization);
    res.status(result.status).json(result.payload);
  });

  app.get('/api/whatsapp/messages', async (req, res) => {
    const jid = typeof req.query.jid === 'string' ? req.query.jid : undefined;
    const result = await handleWaGetMessages(req.headers.authorization, jid);
    res.status(result.status).json(result.payload);
  });

  app.post('/api/whatsapp/send', async (req, res) => {
    const result = await handleWaSendMessage(
      req.headers.authorization,
      req.body as { to?: string; text?: string }
    );
    res.status(result.status).json(result.payload);
  });

  app.post('/api/whatsapp/logout', async (req, res) => {
    const result = await handleWaLogout(req.headers.authorization);
    res.status(result.status).json(result.payload);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: disableHmr
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
                  return code.replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR disabled: WebSocket connection skipped */'
                  );
                }
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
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
