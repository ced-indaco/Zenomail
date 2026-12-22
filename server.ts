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
import {
  handleOsmGeocodeRequest,
  handleOsmReverseGeocodeRequest,
} from './lib/osmGeocodeHandler.ts';
import { handleChatUploadAttachment } from './lib/chatUploadHandler.ts';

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
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const allowedOrigin = isAllowedWaOrigin(req.headers.origin);
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    } else if (req.path === '/health' && req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/whatsapp/health', (_req, res) => {
    res.status(200).json({ ok: true, service: 'zeno-whatsapp-gateway' });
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

  app.get('/api/geocode', async (req, res) => {
    const result = await handleOsmGeocodeRequest({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      lat: typeof req.query.lat === 'string' ? req.query.lat : undefined,
      lon: typeof req.query.lon === 'string' ? req.query.lon : undefined,
    });
    res.status(result.status).json(result.payload);
  });

  app.get('/api/reverse-geocode', async (req, res) => {
    const result = await handleOsmReverseGeocodeRequest({
      lat: typeof req.query.lat === 'string' ? req.query.lat : undefined,
      lon: typeof req.query.lon === 'string' ? req.query.lon : undefined,
    });
    res.status(result.status).json(result.payload);
  });

  app.post(
    '/api/chat/upload-attachment',
    express.raw({ type: () => true, limit: '26mb' }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const fileBuffer = Buffer.isBuffer(req.body) ? req.body : null;
      const result = await handleChatUploadAttachment(
        req.headers.authorization,
        {
          spaceName: typeof req.query.space === 'string' ? req.query.space : undefined,
          filename: typeof req.query.filename === 'string' ? req.query.filename : undefined,
          mimeType: typeof req.query.mimeType === 'string' ? req.query.mimeType : undefined,
        },
        fileBuffer
      );
      res.status(result.status).json(result.payload);
    }
  );

  app.use(
    '/api/chat/upload-attachment',
    (
      err: { status?: number; type?: string; message?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({
          error: 'File troppo grande per l’invio in Google Chat (limite massimo 25 MB).',
        });
        return;
      }
      next(err);
    }
  );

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

  // Temporary file staging for reliable browser drag-out (.EML / .MSG) exports
  interface StagedExportEntry {
    data: Buffer;
    filename: string;
    contentType: string;
    expiresAt: number;
  }
  const stagedExports = new Map<string, StagedExportEntry>();
  const EXPORT_TTL_MS = 10 * 60_000;
  const MAX_STAGED_EXPORTS = 40;

  const pruneStagedExports = () => {
    const now = Date.now();
    for (const [k, v] of stagedExports.entries()) {
      if (v.expiresAt <= now) {
        stagedExports.delete(k);
      }
    }
    while (stagedExports.size > MAX_STAGED_EXPORTS) {
      const oldestKey = stagedExports.keys().next().value;
      if (!oldestKey) break;
      stagedExports.delete(oldestKey);
    }
  };

  app.post('/api/export-temp', (req, res) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ') || authHeader.slice(7).trim().length < 10) {
      res.status(401).json({ error: 'Token di autorizzazione mancante o non valido.' });
      return;
    }

    const body = req.body as {
      filename?: string;
      contentType?: string;
      base64Data?: string;
    };
    const rawB64 = typeof body?.base64Data === 'string' ? body.base64Data.trim() : '';
    if (!rawB64) {
      res.status(400).json({ error: 'Contenuto file mancante.' });
      return;
    }

    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length === 0 || buf.length > 9 * 1024 * 1024) {
      res.status(400).json({ error: 'Dimensione file non valida.' });
      return;
    }

    pruneStagedExports();
    const rawName = typeof body.filename === 'string' ? body.filename : 'email.eml';
    const safeName =
      rawName
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140) || 'email.eml';
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

    stagedExports.set(id, {
      data: buf,
      filename: safeName,
      contentType:
        typeof body.contentType === 'string' && body.contentType.trim()
          ? body.contentType.trim()
          : 'application/octet-stream',
      expiresAt: Date.now() + EXPORT_TTL_MS,
    });

    res.json({
      ok: true,
      id,
      path: `/api/export-temp/${encodeURIComponent(id)}?name=${encodeURIComponent(safeName)}`,
    });
  });

  app.get('/api/export-temp/:id', (req, res) => {
    pruneStagedExports();
    const id = String(req.params.id || '');
    const entry = stagedExports.get(id);
    if (!entry) {
      res.status(404).send('File esportazione scaduto o non trovato.');
      return;
    }
    const asciiFallback = entry.filename.replace(/[^\x20-\x7E]/g, '_');
    const encodedUtf8 = encodeURIComponent(entry.filename);
    res.setHeader('Content-Type', entry.contentType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(entry.data);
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
