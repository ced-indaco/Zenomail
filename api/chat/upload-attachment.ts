import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleChatUploadAttachment } from '../../lib/chatUploadHandler.js';

type VercelLikeRequest = IncomingMessage & {
  body?: Buffer | Uint8Array | string;
};

async function readBinaryBody(req: VercelLikeRequest): Promise<Buffer | null> {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (req.body instanceof Uint8Array) {
    return Buffer.from(req.body);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'binary') : chunk);
  }
  if (chunks.length === 0) return null;
  return Buffer.concat(chunks);
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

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

  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const authHeader =
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization
      : Array.isArray(req.headers.authorization)
        ? req.headers.authorization[0]
        : undefined;

  const fileBuffer = await readBinaryBody(req);
  const result = await handleChatUploadAttachment(
    authHeader,
    {
      spaceName: parsedUrl.searchParams.get('space') || undefined,
      filename: parsedUrl.searchParams.get('filename') || undefined,
      mimeType: parsedUrl.searchParams.get('mimeType') || undefined,
    },
    fileBuffer
  );

  res.statusCode = result.status;
  res.end(JSON.stringify(result.payload));
}
