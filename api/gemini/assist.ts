import type { IncomingMessage, ServerResponse } from 'node:http';
import { GeminiAssistBody, handleGeminiAssistRequest } from '../../lib/geminiAssistHandler.js';

type VercelLikeRequest = IncomingMessage & {
  body?: GeminiAssistBody | string;
};

async function readJsonBody(req: VercelLikeRequest): Promise<GeminiAssistBody | null> {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as GeminiAssistBody;
    } catch {
      return null;
    }
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GeminiAssistBody;
  } catch {
    return null;
  }
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Metodo non consentito. Usa POST.' }));
    return;
  }

  const body = await readJsonBody(req);
  const authHeader =
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization
      : Array.isArray(req.headers.authorization)
        ? req.headers.authorization[0]
        : undefined;

  const result = await handleGeminiAssistRequest(authHeader, body);
  res.statusCode = result.status;
  res.end(JSON.stringify(result.payload));
}
