import CFB from 'cfb';

export interface MsgAttachmentItem {
  index: number;
  filename: string;
  mimeType: string;
  size: number;
  readBlob: () => Blob;
}

export interface ParsedMsgEmail {
  id: string;
  filename: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  displayTo: string;
  displayCc: string;
  deliveryTime: number;
  bodyText: string;
  bodyHtml: string;
  hasAttachments: boolean;
  isRead: boolean;
  attachments: MsgAttachmentItem[];
}

export interface MsgExportInput {
  subject: string;
  senderName: string;
  senderEmail: string;
  to: string;
  cc?: string;
  deliveryTime: number;
  htmlBody?: string;
  textBody?: string;
  attachments?: {
    filename: string;
    mimeType?: string;
    bytes: Uint8Array;
  }[];
}

function encodeUtf16Le(str: string): Uint8Array {
  const buf = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    buf[i * 2] = code & 0xff;
    buf[i * 2 + 1] = (code >> 8) & 0xff;
  }
  return buf;
}

function decodeUtf16Le(bytes: Uint8Array): string {
  const len = bytes.length - (bytes.length % 2);
  let out = '';
  for (let i = 0; i < len; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeAnsi(bytes: Uint8Array): string {
  // Trim trailing null byte if present
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  const slice = bytes.subarray(0, end);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(slice);
    } catch {
      return Array.from(slice, (b) => String.fromCharCode(b)).join('');
    }
  }
}

function filetimeToUnixMs(low: number, high: number): number {
  const big = (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0);
  if (big === 0n) return 0;
  const EPOCH_DIFF = 116444736000000000n;
  if (big < EPOCH_DIFF) return 0;
  return Number((big - EPOCH_DIFF) / 10000n);
}

function unixMsToFiletime(ms: number): { low: number; high: number } {
  const EPOCH_DIFF = 116444736000000000n;
  const big = BigInt(Math.max(0, Math.floor(ms))) * 10000n + EPOCH_DIFF;
  const low = Number(big & 0xffffffffn);
  const high = Number((big >> 32n) & 0xffffffffn);
  return { low, high };
}

function toBytes(content: unknown): Uint8Array {
  if (!content) return new Uint8Array(0);
  if (content instanceof Uint8Array) return content;
  if (Array.isArray(content)) return new Uint8Array(content);
  return new Uint8Array(0);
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
    txt: 'text/plain',
    csv: 'text/csv',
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

function readMapiStringProp(
  entries: Map<string, Uint8Array>,
  prefix: string,
  propTagHex: string
): string {
  const unicodeKey = `${prefix}__substg1.0_${propTagHex}001F`.toLowerCase();
  const uBytes = entries.get(unicodeKey);
  if (uBytes && uBytes.length > 0) {
    return decodeUtf16Le(uBytes).trim();
  }
  const ansiKey = `${prefix}__substg1.0_${propTagHex}001E`.toLowerCase();
  const aBytes = entries.get(ansiKey);
  if (aBytes && aBytes.length > 0) {
    return decodeAnsi(aBytes).trim();
  }
  return '';
}

function parsePropertiesStream(bytes: Uint8Array, headerSize: number): {
  deliveryTime?: number;
  submitTime?: number;
  messageFlags?: number;
  recipType?: number;
} {
  const result: {
    deliveryTime?: number;
    submitTime?: number;
    messageFlags?: number;
    recipType?: number;
  } = {};
  if (bytes.length < headerSize + 16) return result;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = headerSize; offset + 16 <= bytes.length; offset += 16) {
    const propType = view.getUint16(offset, true);
    const propId = view.getUint16(offset + 2, true);
    if (propType === 0x0040) {
      const low = view.getUint32(offset + 8, true);
      const high = view.getUint32(offset + 12, true);
      const ms = filetimeToUnixMs(low, high);
      if (ms > 0) {
        if (propId === 0x0e06) result.deliveryTime = ms;
        if (propId === 0x0039) result.submitTime = ms;
      }
    } else if (propType === 0x0003) {
      const val = view.getUint32(offset + 8, true);
      if (propId === 0x0e07) result.messageFlags = val;
      if (propId === 0x0c15) result.recipType = val;
    }
  }
  return result;
}

function extractHeaderValue(headersText: string, headerName: string): string {
  if (!headersText) return '';
  const regex = new RegExp(`^${headerName}:\\s*(.+(?:\\r?\\n[ \\t].+)*)`, 'im');
  const match = headersText.match(regex);
  if (!match) return '';
  return match[1].replace(/\r?\n[ \t]+/g, ' ').trim();
}

export function parseMsgBuffer(arrayBuf: ArrayBuffer, filename: string): ParsedMsgEmail {
  const container = CFB.read(new Uint8Array(arrayBuf), { type: 'array' });
  const entries = new Map<string, Uint8Array>();

  const fullPaths = container.FullPaths || [];
  const fileIndex = container.FileIndex || [];
  for (let i = 0; i < fileIndex.length; i++) {
    const entry = fileIndex[i];
    const fp = (fullPaths[i] || entry?.name || '').replace(/\\/g, '/');
    if (!fp || entry.type !== 2) continue; // only streams (type 2)
    // Normalize removing leading "Root Entry/"
    const normalized = fp
      .replace(/^Root Entry\/?/i, '')
      .replace(/^\//, '')
      .toLowerCase();
    entries.set(normalized, toBytes(entry.content));
  }

  const subject = readMapiStringProp(entries, '', '0037') || filename.replace(/\.msg$/i, '');
  let senderName =
    readMapiStringProp(entries, '', '0C1A') ||
    readMapiStringProp(entries, '', '0042') ||
    '';
  let senderEmail =
    readMapiStringProp(entries, '', '0C1F') ||
    readMapiStringProp(entries, '', '0065') ||
    readMapiStringProp(entries, '', '5D01') ||
    readMapiStringProp(entries, '', '5D02') ||
    '';
  if (senderEmail.startsWith('/O=') || senderEmail.startsWith('/o=')) {
    const smtpAlt = readMapiStringProp(entries, '', '5D01') || readMapiStringProp(entries, '', '39FE');
    if (smtpAlt && smtpAlt.includes('@')) senderEmail = smtpAlt;
  }

  let displayTo = readMapiStringProp(entries, '', '0E04');
  let displayCc = readMapiStringProp(entries, '', '0E03');
  const headersText = readMapiStringProp(entries, '', '007D');

  if (!senderEmail && headersText) {
    const fromHeader = extractHeaderValue(headersText, 'From');
    const m = fromHeader.match(/<([^>]+@[^>]+)>/) || fromHeader.match(/([^\s<>]+@[^\s<>]+)/);
    if (m) senderEmail = m[1].trim();
    if (!senderName && fromHeader) {
      senderName = fromHeader.replace(/<[^>]+>/g, '').replace(/"/g, '').trim();
    }
  }

  // Parse recipient storages
  const recipFolders = new Set<string>();
  for (const key of entries.keys()) {
    const match = key.match(/^(__recip_version1\.0_#[^/]+\/)/);
    if (match) recipFolders.add(match[1]);
  }
  const toFallback: string[] = [];
  const ccFallback: string[] = [];
  for (const rf of Array.from(recipFolders).sort()) {
    const rName = readMapiStringProp(entries, rf, '3001');
    const rEmail =
      readMapiStringProp(entries, rf, '39FE') || readMapiStringProp(entries, rf, '3003');
    const propBytes = entries.get(`${rf}__properties_version1.0`);
    const parsedProps = propBytes ? parsePropertiesStream(propBytes, 8) : {};
    const formatted =
      rName && rEmail && rName.toLowerCase() !== rEmail.toLowerCase()
        ? `${rName} <${rEmail}>`
        : rEmail || rName;
    if (formatted) {
      if (parsedProps.recipType === 2) ccFallback.push(formatted);
      else toFallback.push(formatted);
    }
  }
  if (!displayTo && toFallback.length > 0) displayTo = toFallback.join('; ');
  if (!displayCc && ccFallback.length > 0) displayCc = ccFallback.join('; ');

  // Dates & flags from top-level __properties_version1.0 (32-byte header)
  const rootPropBytes = entries.get('__properties_version1.0');
  const rootProps = rootPropBytes ? parsePropertiesStream(rootPropBytes, 32) : {};
  let deliveryTime = rootProps.deliveryTime || rootProps.submitTime || 0;
  if (!deliveryTime && headersText) {
    const dateHdr = extractHeaderValue(headersText, 'Date');
    if (dateHdr) {
      const parsedDate = Date.parse(dateHdr);
      if (!Number.isNaN(parsedDate)) deliveryTime = parsedDate;
    }
  }
  if (!deliveryTime) deliveryTime = Date.now();

  const bodyText = readMapiStringProp(entries, '', '1000');
  let bodyHtml = '';
  const htmlBin = entries.get('__substg1.0_10130102');
  if (htmlBin && htmlBin.length > 0) {
    bodyHtml = decodeAnsi(htmlBin);
  } else {
    bodyHtml = readMapiStringProp(entries, '', '1013');
  }

  // Attachments
  const attachFolders = new Set<string>();
  for (const key of entries.keys()) {
    const match = key.match(/^(__attach_version1\.0_#[^/]+\/)/);
    if (match) attachFolders.add(match[1]);
  }
  const attachments: MsgAttachmentItem[] = [];
  let attIdx = 0;
  for (const af of Array.from(attachFolders).sort()) {
    const dataBytes = entries.get(`${af}__substg1.0_37010102`);
    if (!dataBytes || dataBytes.length === 0) continue;
    const fname =
      readMapiStringProp(entries, af, '3707') ||
      readMapiStringProp(entries, af, '3704') ||
      readMapiStringProp(entries, af, '3001') ||
      `allegato-${attIdx + 1}`;
    const mimeType = readMapiStringProp(entries, af, '370E') || guessMimeFromFilename(fname);
    const bytesCopy = new Uint8Array(dataBytes);
    attachments.push({
      index: attIdx++,
      filename: fname,
      mimeType,
      size: bytesCopy.byteLength,
      readBlob: () => new Blob([bytesCopy], { type: mimeType }),
    });
  }

  return {
    id: `msg-${filename}-${deliveryTime}-${Math.random().toString(36).slice(2, 7)}`,
    filename,
    subject,
    senderName: senderName || senderEmail || 'Mittente sconosciuto',
    senderEmail,
    displayTo,
    displayCc,
    deliveryTime,
    bodyText,
    bodyHtml,
    hasAttachments: attachments.length > 0,
    isRead: rootProps.messageFlags !== undefined ? Boolean(rootProps.messageFlags & 1) : true,
    attachments,
  };
}

export async function parseMsgFile(file: File): Promise<ParsedMsgEmail> {
  const buf = await file.arrayBuffer();
  return parseMsgBuffer(buf, file.name);
}

// ==========================================
// .MSG WRITER (MS-OXMSG OLE2 CFBF)
// ==========================================

interface FixedPropEntry {
  propType: number;
  propId: number;
  flags: number;
  valLow: number;
  valHigh: number;
}

function buildPropertiesStreamBuffer(
  isRoot: boolean,
  recipientCount: number,
  attachmentCount: number,
  entries: FixedPropEntry[]
): Uint8Array {
  const headerSize = isRoot ? 32 : 8;
  const buf = new Uint8Array(headerSize + entries.length * 16);
  const view = new DataView(buf.buffer);

  if (isRoot) {
    // 8 bytes reserved = 0
    view.setUint32(8, recipientCount, true); // nextRecipientId
    view.setUint32(12, attachmentCount, true); // nextAttachmentId
    view.setUint32(16, recipientCount, true);
    view.setUint32(20, attachmentCount, true);
    // 8 bytes reserved = 0
  }

  let offset = headerSize;
  for (const e of entries) {
    view.setUint16(offset, e.propType, true);
    view.setUint16(offset + 2, e.propId, true);
    view.setUint32(offset + 4, e.flags, true);
    view.setUint32(offset + 8, e.valLow, true);
    view.setUint32(offset + 12, e.valHigh, true);
    offset += 16;
  }
  return buf;
}

function parseRecipientList(raw: string, recipType: 1 | 2): { name: string; email: string; type: 1 | 2 }[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(?:"?([^"]*)"?\s*)?<([^<>]+@[^<>]+)>$/);
      if (m) {
        return {
          name: (m[1] || m[2]).trim(),
          email: m[2].trim(),
          type: recipType,
        };
      }
      return {
        name: part,
        email: part.includes('@') ? part : '',
        type: recipType,
      };
    });
}

function pad8(idx: number): string {
  return idx.toString(16).toUpperCase().padStart(8, '0');
}

export function buildMsgBlob(input: MsgExportInput): Blob {
  const cfb = CFB.utils.cfb_new();
  const addStream = (path: string, data: Uint8Array) => {
    CFB.utils.cfb_add(cfb, path, Array.from(data));
  };

  const addUnicodeProp = (prefix: string, tagHex: string, value: string): FixedPropEntry | null => {
    if (!value) return null;
    const encoded = encodeUtf16Le(value);
    addStream(`${prefix}__substg1.0_${tagHex}001F`, encoded);
    return {
      propType: 0x001f,
      propId: parseInt(tagHex, 16),
      flags: 0x06,
      valLow: encoded.byteLength + 2,
      valHigh: 0,
    };
  };

  const addBinaryProp = (prefix: string, tagHex: string, data: Uint8Array): FixedPropEntry => {
    addStream(`${prefix}__substg1.0_${tagHex}0102`, data);
    return {
      propType: 0x0102,
      propId: parseInt(tagHex, 16),
      flags: 0x06,
      valLow: data.byteLength,
      valHigh: 0,
    };
  };

  const recipients = [
    ...parseRecipientList(input.to, 1),
    ...parseRecipientList(input.cc || '', 2),
  ];
  const attachments = input.attachments || [];

  const ft = unixMsToFiletime(input.deliveryTime || Date.now());
  const plainText =
    input.textBody?.trim() ||
    (input.htmlBody
      ? input.htmlBody
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : '');

  const rootVarEntries: (FixedPropEntry | null)[] = [
    addUnicodeProp('', '001A', 'IPM.Note'),
    addUnicodeProp('', '0037', input.subject || '(Nessun oggetto)'),
    addUnicodeProp('', '0E1D', input.subject || '(Nessun oggetto)'),
    addUnicodeProp('', '0C1A', input.senderName || input.senderEmail || 'Mittente'),
    addUnicodeProp('', '0042', input.senderName || input.senderEmail || 'Mittente'),
    addUnicodeProp('', '0C1E', 'SMTP'),
    addUnicodeProp('', '0064', 'SMTP'),
    addUnicodeProp('', '0C1F', input.senderEmail || ''),
    addUnicodeProp('', '0065', input.senderEmail || ''),
    addUnicodeProp('', '0E04', input.to || ''),
    addUnicodeProp('', '0E03', input.cc || ''),
    addUnicodeProp('', '1000', plainText || ' '),
  ];

  if (input.htmlBody && input.htmlBody.trim()) {
    const htmlBytes = new TextEncoder().encode(input.htmlBody);
    rootVarEntries.push(addBinaryProp('', '1013', htmlBytes));
  }

  const rootFixedEntries: FixedPropEntry[] = [
    { propType: 0x0003, propId: 0x0e07, flags: 0x06, valLow: 1, valHigh: 0 }, // PR_MESSAGE_FLAGS (read)
    { propType: 0x0003, propId: 0x340d, flags: 0x06, valLow: 0x00040000, valHigh: 0 }, // STORE_UNICODE_OK
    { propType: 0x0003, propId: 0x3fde, flags: 0x06, valLow: 65001, valHigh: 0 }, // PR_INTERNET_CPID UTF-8
    { propType: 0x000b, propId: 0x0e1b, flags: 0x06, valLow: attachments.length > 0 ? 1 : 0, valHigh: 0 }, // PR_HASATTACH
    { propType: 0x0040, propId: 0x0039, flags: 0x06, valLow: ft.low, valHigh: ft.high }, // PR_CLIENT_SUBMIT_TIME
    { propType: 0x0040, propId: 0x0e06, flags: 0x06, valLow: ft.low, valHigh: ft.high }, // PR_MESSAGE_DELIVERY_TIME
    ...rootVarEntries.filter((e): e is FixedPropEntry => e !== null),
  ];

  addStream(
    '__properties_version1.0',
    buildPropertiesStreamBuffer(true, recipients.length, attachments.length, rootFixedEntries)
  );

  // Write recipient storages
  recipients.forEach((rec, idx) => {
    const prefix = `__recip_version1.0_#${pad8(idx)}/`;
    const varRecProps: (FixedPropEntry | null)[] = [
      addUnicodeProp(prefix, '3001', rec.name || rec.email),
      addUnicodeProp(prefix, '3002', 'SMTP'),
      addUnicodeProp(prefix, '3003', rec.email || rec.name),
      addUnicodeProp(prefix, '39FE', rec.email || ''),
    ];
    const recProps: FixedPropEntry[] = [
      { propType: 0x0003, propId: 0x0c15, flags: 0x06, valLow: rec.type, valHigh: 0 }, // MAPI_TO=1, MAPI_CC=2
      { propType: 0x0003, propId: 0x0ffe, flags: 0x06, valLow: 6, valHigh: 0 }, // MAPI_MAILUSER
      ...varRecProps.filter((e): e is FixedPropEntry => e !== null),
    ];
    addStream(
      `${prefix}__properties_version1.0`,
      buildPropertiesStreamBuffer(false, 0, 0, recProps)
    );
  });

  // Write attachment storages
  attachments.forEach((att, idx) => {
    const prefix = `__attach_version1.0_#${pad8(idx)}/`;
    const mime = att.mimeType || guessMimeFromFilename(att.filename);
    const shortName = att.filename.slice(0, 64);
    const varAttProps: (FixedPropEntry | null)[] = [
      addUnicodeProp(prefix, '3707', att.filename),
      addUnicodeProp(prefix, '3704', shortName),
      addUnicodeProp(prefix, '3001', att.filename),
      addUnicodeProp(prefix, '370E', mime),
      addBinaryProp(prefix, '3701', att.bytes),
    ];
    const attProps: FixedPropEntry[] = [
      { propType: 0x0003, propId: 0x3705, flags: 0x06, valLow: 1, valHigh: 0 }, // ATTACH_BY_VALUE
      { propType: 0x0003, propId: 0x0e20, flags: 0x06, valLow: att.bytes.byteLength + 2048, valHigh: 0 },
      { propType: 0x0003, propId: 0x0ffe, flags: 0x06, valLow: 7, valHigh: 0 }, // MAPI_ATTACH
      ...varAttProps.filter((e): e is FixedPropEntry => e !== null),
    ];
    addStream(
      `${prefix}__properties_version1.0`,
      buildPropertiesStreamBuffer(false, 0, 0, attProps)
    );
  });

  const outRaw = CFB.write(cfb, { type: 'array' }) as Uint8Array;
  const outArray = new Uint8Array(outRaw.length);
  outArray.set(outRaw);
  return new Blob([outArray], { type: 'application/vnd.ms-outlook' });
}

export function sanitizeMsgFilename(subject: string): string {
  const clean = (subject || 'messaggio')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${clean || 'messaggio'}.msg`;
}
