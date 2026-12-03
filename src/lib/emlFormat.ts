import { MsgAttachmentItem, MsgExportInput, ParsedMsgEmail } from './msgFormat';

export interface EmlExportInput extends MsgExportInput {
  messageId?: string;
  references?: string;
}

function bytesToLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return out;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function normalizeCharset(rawCharset?: string): string {
  const c = (rawCharset || 'utf-8').trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (!c || c === 'utf8' || c === 'utf-8') return 'utf-8';
  if (c === 'us-ascii' || c === 'ascii') return 'utf-8';
  if (c === 'latin1' || c === 'latin-1' || c === 'iso8859-1' || c === 'iso-8859-1') {
    return 'windows-1252';
  }
  if (c === 'cp1252' || c === 'windows-1252') return 'windows-1252';
  if (c === 'iso-8859-15' || c === 'latin9') return 'iso-8859-15';
  return c;
}

function decodeWithCharset(bytes: Uint8Array, rawCharset?: string): string {
  if (bytes.length === 0) return '';
  const charset = normalizeCharset(rawCharset);
  try {
    return new TextDecoder(charset, { fatal: charset === 'utf-8' }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return bytesToLatin1(bytes);
    }
  }
}

function decodeBase64ToBytes(b64Text: string): Uint8Array {
  const cleaned = b64Text.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleaned) return new Uint8Array(0);
  const pad = cleaned.length % 4;
  const padded = pad ? cleaned + '='.repeat(4 - pad) : cleaned;
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

function decodeQuotedPrintableToBytes(qpText: string): Uint8Array {
  // Remove soft line breaks first
  const unfolded = qpText.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    const ch = unfolded[i];
    if (ch === '=' && i + 2 < unfolded.length) {
      const hex = unfolded.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(unfolded.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(bytes);
}

function decodeRfc2047(input: string): string {
  if (!input || !input.includes('=?')) return input;
  // RFC 2047 §6.2: whitespace between adjacent encoded-words is ignored
  const collapsed = input.replace(/\?=\s+=\?/g, '?==?');
  return collapsed.replace(
    /=\?([^?]+)\?([BQbq])\?([^?]*)\?=/g,
    (_full, charset: string, enc: string, payload: string) => {
      try {
        if (enc.toUpperCase() === 'B') {
          return decodeWithCharset(decodeBase64ToBytes(payload), charset);
        }
        // Q-encoding: '_' represents space 0x20
        const normalized = payload.replace(/_/g, ' ');
        return decodeWithCharset(decodeQuotedPrintableToBytes(normalized), charset);
      } catch {
        return payload;
      }
    }
  );
}

function decodeRfc2231Value(raw: string): string {
  const m = raw.match(/^([^']*)'[^']*'(.*)$/);
  const charset = m ? m[1] : 'utf-8';
  const encoded = m ? m[2] : raw;
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === '%' && i + 2 < encoded.length && /^[0-9A-Fa-f]{2}$/.test(encoded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i) & 0xff);
    }
  }
  return decodeWithCharset(new Uint8Array(bytes), charset);
}

function parseHeaderParams(headerValue: string): {
  main: string;
  params: Record<string, string>;
} {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < headerValue.length; i++) {
    const ch = headerValue[i];
    if (ch === '"' && headerValue[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ';' && !inQuotes) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  const main = (parts[0] || '').trim().toLowerCase();
  const params: Record<string, string> = {};
  const extSegments: Record<string, { index: number; raw: string; encoded: boolean }[]> = {};

  for (let i = 1; i < parts.length; i++) {
    const eqIdx = parts[i].indexOf('=');
    if (eqIdx <= 0) continue;
    const rawKey = parts[i].slice(0, eqIdx).trim().toLowerCase();
    let rawVal = parts[i].slice(eqIdx + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      rawVal = rawVal.slice(1, -1).replace(/\\(["\\])/g, '$1');
    }

    const rfc2231Multi = rawKey.match(/^([^*]+)\*(\d+)(\*)?$/);
    if (rfc2231Multi) {
      const baseKey = rfc2231Multi[1];
      const segIndex = parseInt(rfc2231Multi[2], 10);
      const isEncoded = Boolean(rfc2231Multi[3]);
      if (!extSegments[baseKey]) extSegments[baseKey] = [];
      extSegments[baseKey].push({ index: segIndex, raw: rawVal, encoded: isEncoded });
      continue;
    }

    if (rawKey.endsWith('*')) {
      const baseKey = rawKey.slice(0, -1);
      params[baseKey] = decodeRfc2231Value(rawVal);
      continue;
    }

    params[rawKey] = decodeRfc2047(rawVal);
  }

  for (const [baseKey, segs] of Object.entries(extSegments)) {
    segs.sort((a, b) => a.index - b.index);
    const combined = segs.map((s) => s.raw).join('');
    params[baseKey] = segs[0]?.encoded ? decodeRfc2231Value(combined) : decodeRfc2047(combined);
  }

  return { main, params };
}

function splitHeadersAndBody(rawLatin1: string): { headerText: string; bodyLatin1: string } {
  const match = rawLatin1.match(/\r?\n\r?\n/);
  if (!match || match.index === undefined) {
    // Check if the entity starts with headers only (no blank line)
    if (/^[A-Za-z0-9-]+:/m.test(rawLatin1.slice(0, 200))) {
      return { headerText: rawLatin1, bodyLatin1: '' };
    }
    return { headerText: '', bodyLatin1: rawLatin1 };
  }
  return {
    headerText: rawLatin1.slice(0, match.index),
    bodyLatin1: rawLatin1.slice(match.index + match[0].length),
  };
}

function parseHeadersMap(headerText: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!headerText) return map;
  const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ');
  const lines = unfolded.split(/\r?\n/);
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (key in map) {
      map[key] = `${map[key]}, ${val}`;
    } else {
      map[key] = val;
    }
  }
  return map;
}

function splitMultipartBody(bodyLatin1: string, boundary: string): string[] {
  const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const delimiterRe = new RegExp(`(?:^|\\r?\\n)--${escaped}(?:--)?[ \\t]*(?=\\r?\\n|$)`, 'g');
  const matches: { index: number; len: number; isClosing: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = delimiterRe.exec(bodyLatin1)) !== null) {
    const token = m[0];
    matches.push({
      index: m.index,
      len: token.length,
      isClosing: token.trimEnd().endsWith(`--${boundary}--`),
    });
  }

  if (matches.length === 0) return [];
  const parts: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    if (matches[i].isClosing) break;
    const startAfterToken = matches[i].index + matches[i].len;
    // Skip immediate line break after boundary line
    let contentStart = startAfterToken;
    if (bodyLatin1.startsWith('\r\n', contentStart)) contentStart += 2;
    else if (bodyLatin1.startsWith('\n', contentStart)) contentStart += 1;

    const end = i + 1 < matches.length ? matches[i + 1].index : bodyLatin1.length;
    if (end >= contentStart) {
      parts.push(bodyLatin1.slice(contentStart, end));
    }
  }
  return parts;
}

function decodePartBytes(bodyLatin1: string, transferEncoding: string): Uint8Array {
  const enc = transferEncoding.trim().toLowerCase();
  if (enc === 'base64') {
    return decodeBase64ToBytes(bodyLatin1);
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintableToBytes(bodyLatin1);
  }
  return latin1ToBytes(bodyLatin1);
}

function guessMimeFromFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
    msg: 'application/vnd.ms-outlook',
    eml: 'message/rfc822',
  };
  return map[ext] || 'application/octet-stream';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function wrapBase64(b64: string, lineLength = 76): string {
  const clean = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += lineLength) {
    lines.push(clean.slice(i, i + lineLength));
  }
  return lines.join('\r\n');
}

function encodeRfc2047(text: string): string {
  if (!text) return '';
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  const bytes = new TextEncoder().encode(text);
  // Split into safe chunks so encoded-words stay reasonably short
  return `=?UTF-8?B?${bytesToBase64(bytes)}?=`;
}

function parseAddressHeader(rawHeader: string): { name: string; email: string } {
  const decoded = decodeRfc2047(rawHeader || '').trim();
  if (!decoded) return { name: '', email: '' };
  const angleMatch = decoded.match(/^(?:"?([^"]*)"?\s*)?<([^<>]+@[^<>]+)>$/);
  if (angleMatch) {
    const email = angleMatch[2].trim();
    const name = angleMatch[1].replace(/^["']|["']$/g, '').trim() || email;
    return { name, email };
  }
  const emailOnly = decoded.match(/([^\s<>]+@[^\s<>]+)/);
  if (emailOnly) {
    const email = emailOnly[1].trim();
    const rest = decoded.replace(email, '').replace(/[<>"]/g, '').trim();
    return { name: rest || email, email };
  }
  return { name: decoded, email: '' };
}

interface EmlAccumulator {
  htmlParts: string[];
  textParts: string[];
  cidDataUrls: Map<string, string>;
  attachments: MsgAttachmentItem[];
  nestedCounter: number;
}

function walkMimeEntity(entityLatin1: string, acc: EmlAccumulator) {
  const { headerText, bodyLatin1 } = splitHeadersAndBody(entityLatin1);
  const headers = parseHeadersMap(headerText);

  const ctParsed = parseHeaderParams(headers['content-type'] || 'text/plain; charset="utf-8"');
  const cdParsed = headers['content-disposition']
    ? parseHeaderParams(headers['content-disposition'])
    : { main: '', params: {} as Record<string, string> };

  const mimeType = ctParsed.main || 'text/plain';
  const transferEncoding = headers['content-transfer-encoding'] || '7bit';
  const contentId = (headers['content-id'] || '').replace(/^<|>$/g, '').trim();
  const explicitFilename = cdParsed.params['filename'] || ctParsed.params['name'] || '';

  if (mimeType.startsWith('multipart/') && ctParsed.params['boundary']) {
    const subParts = splitMultipartBody(bodyLatin1, ctParsed.params['boundary']);
    for (const part of subParts) {
      walkMimeEntity(part, acc);
    }
    return;
  }

  if (mimeType === 'message/rfc822') {
    const rawBytes = decodePartBytes(bodyLatin1, transferEncoding);
    const fname =
      explicitFilename || `messaggio-allegato-${++acc.nestedCounter}.eml`;
    const copy = new Uint8Array(rawBytes);
    acc.attachments.push({
      index: acc.attachments.length,
      filename: fname,
      mimeType: 'message/rfc822',
      size: copy.byteLength,
      readBlob: () => new Blob([copy], { type: 'message/rfc822' }),
    });
    return;
  }

  const isExplicitAttachment = cdParsed.main === 'attachment';
  const isTextBody =
    (mimeType === 'text/html' || mimeType === 'text/plain') &&
    !isExplicitAttachment &&
    !explicitFilename;

  if (isTextBody) {
    const bytes = decodePartBytes(bodyLatin1, transferEncoding);
    const text = decodeWithCharset(bytes, ctParsed.params['charset']);
    if (mimeType === 'text/html') {
      acc.htmlParts.push(text);
    } else {
      acc.textParts.push(text);
    }
    return;
  }

  const bytes = decodePartBytes(bodyLatin1, transferEncoding);
  if (bytes.byteLength === 0 && !explicitFilename) return;

  const resolvedMime =
    mimeType === 'application/octet-stream' && explicitFilename
      ? guessMimeFromFilename(explicitFilename)
      : mimeType;

  if (contentId && resolvedMime.startsWith('image/') && bytes.byteLength < 5 * 1024 * 1024) {
    acc.cidDataUrls.set(contentId, `data:${resolvedMime};base64,${bytesToBase64(bytes)}`);
  }

  const isInlineCidImage =
    Boolean(contentId) && resolvedMime.startsWith('image/') && cdParsed.main !== 'attachment';

  if (isInlineCidImage) {
    return;
  }

  const ext = resolvedMime.split('/')[1]?.split(';')[0] || 'bin';
  const fallbackName = explicitFilename || `allegato-${acc.attachments.length + 1}.${ext}`;
  const bytesCopy = new Uint8Array(bytes);

  acc.attachments.push({
    index: acc.attachments.length,
    filename: fallbackName,
    mimeType: resolvedMime,
    size: bytesCopy.byteLength,
    readBlob: () => new Blob([bytesCopy], { type: resolvedMime }),
  });
}

function stripHtmlForPlainFallback(html: string): string {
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
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseEmlBuffer(arrayBuf: ArrayBuffer, filename: string): ParsedMsgEmail {
  const bytes = new Uint8Array(arrayBuf);
  const rawLatin1 = bytesToLatin1(bytes);
  const { headerText } = splitHeadersAndBody(rawLatin1);
  const headers = parseHeadersMap(headerText);

  const subject =
    decodeRfc2047(headers['subject'] || '').trim() || filename.replace(/\.eml$/i, '');
  const sender = parseAddressHeader(headers['from'] || '');
  const displayTo = decodeRfc2047(headers['to'] || '').trim();
  const displayCc = decodeRfc2047(headers['cc'] || '').trim();

  let deliveryTime = 0;
  if (headers['date']) {
    const parsedMs = Date.parse(decodeRfc2047(headers['date']));
    if (!Number.isNaN(parsedMs)) deliveryTime = parsedMs;
  }
  if (!deliveryTime) deliveryTime = Date.now();

  const acc: EmlAccumulator = {
    htmlParts: [],
    textParts: [],
    cidDataUrls: new Map(),
    attachments: [],
    nestedCounter: 0,
  };

  walkMimeEntity(rawLatin1, acc);

  let bodyHtml = acc.htmlParts.join('\n').trim();
  if (bodyHtml && acc.cidDataUrls.size > 0) {
    bodyHtml = bodyHtml.replace(
      /src=(["'])cid:([^"']+)\1/gi,
      (full, quote: string, cidRaw: string) => {
        const cleanCid = cidRaw.replace(/^<|>$/g, '').trim();
        const dataUrl = acc.cidDataUrls.get(cleanCid);
        return dataUrl ? `src=${quote}${dataUrl}${quote}` : full;
      }
    );
  }

  const bodyText =
    acc.textParts.join('\n\n').trim() ||
    (bodyHtml ? stripHtmlForPlainFallback(bodyHtml) : '');

  return {
    id: `eml-${filename}-${deliveryTime}-${Math.random().toString(36).slice(2, 7)}`,
    filename,
    subject,
    senderName: sender.name || sender.email || 'Mittente sconosciuto',
    senderEmail: sender.email,
    displayTo,
    displayCc,
    deliveryTime,
    bodyText,
    bodyHtml,
    hasAttachments: acc.attachments.length > 0,
    isRead: true,
    attachments: acc.attachments,
  };
}

export async function parseEmlFile(file: File): Promise<ParsedMsgEmail> {
  const buf = await file.arrayBuffer();
  return parseEmlBuffer(buf, file.name);
}

// ==========================================
// .EML WRITER (RFC 5322 / MIME message/rfc822)
// ==========================================

function formatEmlAddressList(raw: string): string {
  if (!raw || !raw.trim()) return '';
  return raw
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(?:"?([^"]*)"?\s*)?<([^<>]+@[^<>]+)>$/);
      if (m) {
        const name = (m[1] || '').replace(/"/g, '').trim();
        const email = m[2].trim();
        return name && name.toLowerCase() !== email.toLowerCase()
          ? `${encodeRfc2047(name)} <${email}>`
          : email;
      }
      return encodeRfc2047(part);
    })
    .join(', ');
}

function formatFromHeader(name: string, email: string): string {
  const cleanEmail = (email || '').trim();
  const cleanName = (name || '').replace(/"/g, '').trim();
  if (cleanEmail && cleanEmail.includes('@')) {
    if (!cleanName || cleanName.toLowerCase() === cleanEmail.toLowerCase()) {
      return cleanEmail;
    }
    return `${encodeRfc2047(cleanName)} <${cleanEmail}>`;
  }
  return cleanName ? `${encodeRfc2047(cleanName)} <archivio@zenomail.it>` : 'archivio@zenomail.it';
}

function toUtf8Base64Wrapped(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return wrapBase64(bytesToBase64(bytes));
}

export function buildEmlBlob(input: EmlExportInput): Blob {
  const rand = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const boundaryMixed = `----=_ZenoEmlMixed_${rand}`;
  const boundaryAlt = `----=_ZenoEmlAlt_${rand}`;

  const lines: string[] = [
    'MIME-Version: 1.0',
    `Date: ${new Date(input.deliveryTime || Date.now()).toUTCString()}`,
    `From: ${formatFromHeader(input.senderName, input.senderEmail)}`,
    `To: ${formatEmlAddressList(input.to) || 'undisclosed-recipients:;'}`,
  ];

  if (input.cc && input.cc.trim()) {
    lines.push(`Cc: ${formatEmlAddressList(input.cc)}`);
  }
  lines.push(`Subject: ${encodeRfc2047(input.subject || '(Nessun oggetto)')}`);
  if (input.messageId && input.messageId.trim()) {
    lines.push(`Message-ID: ${input.messageId.trim()}`);
  } else {
    lines.push(`Message-ID: <zeno-${rand}@zenomail.it>`);
  }
  if (input.references && input.references.trim()) {
    lines.push(`References: ${input.references.trim()}`);
  }

  const hasHtml = Boolean(input.htmlBody && input.htmlBody.trim());
  const plainText =
    input.textBody?.trim() ||
    (hasHtml ? stripHtmlForPlainFallback(input.htmlBody!) : '') ||
    ' ';
  const attachments = input.attachments || [];

  const appendBodyPart = () => {
    if (hasHtml) {
      lines.push(`Content-Type: multipart/alternative; boundary="${boundaryAlt}"`);
      lines.push('');
      lines.push(`--${boundaryAlt}`);
      lines.push('Content-Type: text/plain; charset="UTF-8"');
      lines.push('Content-Transfer-Encoding: base64');
      lines.push('');
      lines.push(toUtf8Base64Wrapped(plainText));
      lines.push(`--${boundaryAlt}`);
      lines.push('Content-Type: text/html; charset="UTF-8"');
      lines.push('Content-Transfer-Encoding: base64');
      lines.push('');
      lines.push(toUtf8Base64Wrapped(input.htmlBody!));
      lines.push(`--${boundaryAlt}--`);
    } else {
      lines.push('Content-Type: text/plain; charset="UTF-8"');
      lines.push('Content-Transfer-Encoding: base64');
      lines.push('');
      lines.push(toUtf8Base64Wrapped(plainText));
    }
  };

  if (attachments.length === 0) {
    appendBodyPart();
  } else {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundaryMixed}"`);
    lines.push('');
    lines.push(`--${boundaryMixed}`);
    appendBodyPart();

    for (const att of attachments) {
      const mime = att.mimeType || guessMimeFromFilename(att.filename);
      const encodedName = encodeRfc2047(att.filename);
      lines.push(`--${boundaryMixed}`);
      lines.push(`Content-Type: ${mime}; name="${encodedName}"`);
      lines.push(`Content-Disposition: attachment; filename="${encodedName}"`);
      lines.push('Content-Transfer-Encoding: base64');
      lines.push('');
      lines.push(wrapBase64(bytesToBase64(att.bytes)));
    }
    lines.push(`--${boundaryMixed}--`);
  }

  return new Blob([lines.join('\r\n')], { type: 'message/rfc822' });
}

export function sanitizeEmlFilename(subject: string): string {
  const clean = (subject || 'messaggio')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${clean || 'messaggio'}.eml`;
}
