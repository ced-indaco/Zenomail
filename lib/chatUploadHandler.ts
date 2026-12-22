export interface ChatUploadParams {
  spaceName?: string;
  filename?: string;
  mimeType?: string;
}

export interface ChatUploadHandlerResult {
  status: number;
  payload: Record<string, unknown>;
}

const MAX_CHAT_UPLOAD_BYTES = 25 * 1024 * 1024;
const VALID_SPACE_NAME_RE = /^spaces\/[A-Za-z0-9_-]+$/;
const SAFE_MIME_RE = /^[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]*\/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]*$/;

function sanitizeHeaderValue(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || '')
    .replace(/[\r\n\x00-\x1F\x7F]+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export async function handleChatUploadAttachment(
  authHeader: string | undefined,
  params: ChatUploadParams,
  fileBuffer: Buffer | null
): Promise<ChatUploadHandlerResult> {
  const header = (authHeader || '').trim();
  if (!header.startsWith('Bearer ')) {
    return {
      status: 401,
      payload: {
        error: 'Token OAuth mancante o non valido. Effettua nuovamente l’accesso.',
        code: 'UNAUTHENTICATED',
      },
    };
  }
  const token = header.slice(7).trim();
  if (token.length < 10) {
    return {
      status: 401,
      payload: {
        error: 'Token OAuth non valido o scaduto. Effettua nuovamente l’accesso.',
        code: 'UNAUTHENTICATED',
      },
    };
  }

  const cleanSpaceName = (params.spaceName || '').trim().replace(/^\/+/, '');
  if (!VALID_SPACE_NAME_RE.test(cleanSpaceName)) {
    return {
      status: 400,
      payload: {
        error: 'Identificativo spazio Google Chat non valido.',
        code: 'INVALID_SPACE',
      },
    };
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    return {
      status: 400,
      payload: {
        error: 'Il file allegato è vuoto o mancante.',
        code: 'EMPTY_FILE',
      },
    };
  }

  if (fileBuffer.length > MAX_CHAT_UPLOAD_BYTES) {
    return {
      status: 413,
      payload: {
        error: 'File troppo grande per l’invio in Google Chat (limite massimo 25 MB).',
        code: 'FILE_TOO_LARGE',
      },
    };
  }

  const safeName = sanitizeHeaderValue(params.filename, 'allegato.bin')
    .replace(/"/g, "'")
    .slice(0, 180);
  const candidateMime = sanitizeHeaderValue(params.mimeType, 'application/octet-stream');
  const safeMime = SAFE_MIME_RE.test(candidateMime) ? candidateMime : 'application/octet-stream';

  const boundary = `zeno_chat_att_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metaPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify({ filename: safeName })}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${safeMime}\r\n\r\n`,
    'utf8'
  );
  const endPart = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const multipartBody = Buffer.concat([metaPart, fileBuffer, endPart]);

  try {
    const upstream = await fetch(
      `https://chat.googleapis.com/upload/v1/${cleanSpaceName}/attachments:upload?uploadType=multipart`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
          'Content-Length': String(multipartBody.length),
        },
        body: multipartBody,
      }
    );

    const rawText = await upstream.text();
    if (!upstream.ok) {
      let message = `Errore caricamento allegato Google Chat (${upstream.status}).`;
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string; status?: string } };
        if (parsed?.error?.message) {
          message = parsed.error.message;
        }
      } catch {
        const trimmed = rawText.trim().slice(0, 300);
        if (trimmed) {
          message = `Errore caricamento allegato Google Chat (${upstream.status}): ${trimmed}`;
        }
      }
      return {
        status: upstream.status,
        payload: {
          error: message,
          status: upstream.status,
        },
      };
    }

    let data: { attachmentDataRef?: { attachmentUploadToken?: string } } = {};
    try {
      data = JSON.parse(rawText) as { attachmentDataRef?: { attachmentUploadToken?: string } };
    } catch {
      return {
        status: 502,
        payload: {
          error: 'Risposta Google Chat non valida dopo il caricamento dell’allegato.',
        },
      };
    }

    const uploadToken = data.attachmentDataRef?.attachmentUploadToken;
    if (!uploadToken) {
      return {
        status: 502,
        payload: {
          error: 'Risposta upload Google Chat priva di token allegato.',
        },
      };
    }

    return {
      status: 200,
      payload: {
        contentName: safeName,
        contentType: safeMime,
        attachmentDataRef: { attachmentUploadToken: uploadToken },
      },
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'errore di rete sconosciuto';
    return {
      status: 502,
      payload: {
        error: `Impossibile raggiungere i server upload di Google Chat (${detail}).`,
      },
    };
  }
}
