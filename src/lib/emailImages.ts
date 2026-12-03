import DOMPurify from 'dompurify';
import { EmailAttachment, ParsedMessage, downloadAttachment } from './gmailApi';

const resolvedCidCache = new Map<string, string>();
const inflightCidFetches = new Map<string, Promise<string | null>>();

function normalizeCid(raw: string): string {
  let clean = (raw || '').trim();
  if (clean.toLowerCase().startsWith('cid:')) {
    clean = clean.slice(4);
  }
  clean = clean.replace(/^<|>$/g, '').trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // keep raw if malformed URI encoding
  }
  return clean.toLowerCase();
}

function base64UrlToDataUri(dataUrlSafe: string, mimeType: string): string {
  const std = (dataUrlSafe || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const pad = std.length % 4;
  const padded = pad ? std + '='.repeat(4 - pad) : std;
  const safeMime = mimeType && mimeType.includes('/') ? mimeType.split(';')[0] : 'image/png';
  return `data:${safeMime};base64,${padded}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Errore lettura allegato'));
    reader.readAsDataURL(blob);
  });
}

function findMatchingAttachmentForCid(
  cidRaw: string,
  attachments: EmailAttachment[]
): EmailAttachment | undefined {
  const target = normalizeCid(cidRaw);
  if (!target) return undefined;

  for (const att of attachments) {
    if (att.contentId && normalizeCid(att.contentId) === target) {
      return att;
    }
    if (att.contentLocation && normalizeCid(att.contentLocation) === target) {
      return att;
    }
  }

  const targetPrefix = target.split('@')[0];
  for (const att of attachments) {
    if (att.contentId) {
      const attCid = normalizeCid(att.contentId);
      if (attCid.split('@')[0] === targetPrefix && targetPrefix.length >= 3) {
        return att;
      }
    }
    if (att.filename && normalizeCid(att.filename) === target) {
      return att;
    }
  }
  return undefined;
}

export function extractCidReferences(html: string): string[] {
  if (!html) return [];
  const refs = new Set<string>();
  const regex = /(?:src|background)=["']?\s*cid:([^"'\s>]+)|url\(\s*["']?cid:([^"'\s)]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(html)) !== null) {
    const raw = m[1] || m[2];
    if (raw) refs.add(raw.trim());
  }
  return Array.from(refs);
}

export function isAttachmentReferencedInline(
  att: EmailAttachment,
  htmlBody: string
): boolean {
  if (!att.isInline) return false;
  if (!htmlBody) return false;
  const refs = extractCidReferences(htmlBody);
  if (refs.length === 0) return false;
  const attCid = att.contentId ? normalizeCid(att.contentId) : '';
  const attLoc = att.contentLocation ? normalizeCid(att.contentLocation) : '';
  const attName = att.filename ? normalizeCid(att.filename) : '';
  return refs.some((r) => {
    const nr = normalizeCid(r);
    if (attCid && (nr === attCid || nr.split('@')[0] === attCid.split('@')[0])) return true;
    if (attLoc && nr === attLoc) return true;
    if (attName && nr === attName) return true;
    return false;
  });
}

export function buildImmediateCidMap(msg: ParsedMessage): Record<string, string> {
  const map: Record<string, string> = {};
  if (!msg.htmlBody) return map;

  const cids = extractCidReferences(msg.htmlBody);
  for (const rawCid of cids) {
    const att = findMatchingAttachmentForCid(rawCid, msg.attachments);
    if (!att) continue;
    const cacheKey = `${msg.id}::${att.attachmentId}`;
    const cached = resolvedCidCache.get(cacheKey);
    if (cached) {
      map[normalizeCid(rawCid)] = cached;
      continue;
    }
    if (att.inlineBase64Data) {
      const dataUri = base64UrlToDataUri(att.inlineBase64Data, att.mimeType);
      resolvedCidCache.set(cacheKey, dataUri);
      map[normalizeCid(rawCid)] = dataUri;
    }
  }
  return map;
}

export async function resolveMissingCidImages(
  token: string,
  msg: ParsedMessage
): Promise<Record<string, string>> {
  const map = buildImmediateCidMap(msg);
  if (!msg.htmlBody || !token) return map;

  const cids = extractCidReferences(msg.htmlBody);
  const toFetch: { normCid: string; att: EmailAttachment }[] = [];
  const seenAttIds = new Set<string>();

  for (const rawCid of cids) {
    const norm = normalizeCid(rawCid);
    if (map[norm]) continue;
    const att = findMatchingAttachmentForCid(rawCid, msg.attachments);
    if (!att || !att.attachmentId || att.inlineBase64Data) continue;
    if (att.attachmentId.startsWith('inline-')) continue;
    toFetch.push({ normCid: norm, att });
  }

  if (toFetch.length === 0) return map;

  await Promise.all(
    toFetch.map(async ({ normCid, att }) => {
      const cacheKey = `${msg.id}::${att.attachmentId}`;
      const existingCached = resolvedCidCache.get(cacheKey);
      if (existingCached) {
        map[normCid] = existingCached;
        return;
      }

      if (seenAttIds.has(cacheKey)) return;
      seenAttIds.add(cacheKey);

      let promise = inflightCidFetches.get(cacheKey);
      if (!promise) {
        promise = (async () => {
          try {
            const blob = await downloadAttachment(token, msg.id, att);
            const dataUrl = await blobToDataUrl(blob);
            if (dataUrl) {
              resolvedCidCache.set(cacheKey, dataUrl);
            }
            return dataUrl || null;
          } catch {
            return null;
          } finally {
            inflightCidFetches.delete(cacheKey);
          }
        })();
        inflightCidFetches.set(cacheKey, promise);
      }

      const dataUrl = await promise;
      if (dataUrl) {
        map[normCid] = dataUrl;
      }
    })
  );

  // Also ensure duplicate cids referencing the same attachment are populated
  for (const rawCid of cids) {
    const norm = normalizeCid(rawCid);
    if (!map[norm]) {
      const att = findMatchingAttachmentForCid(rawCid, msg.attachments);
      if (att) {
        const cached = resolvedCidCache.get(`${msg.id}::${att.attachmentId}`);
        if (cached) map[norm] = cached;
      }
    }
  }

  return map;
}

const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function replaceCidUrlsInHtml(
  html: string,
  cidMap: Record<string, string>,
  replaceUnresolvedWithBlank = true
): string {
  if (!html) return html;
  if (Object.keys(cidMap).length === 0 && !replaceUnresolvedWithBlank) return html;

  return html
    .replace(
      /(src|background)=(["']?)\s*cid:([^"'\s>]+)\2/gi,
      (full, attr: string, quote: string, cidVal: string) => {
        const resolved = cidMap[normalizeCid(cidVal)];
        const replacement = resolved || (replaceUnresolvedWithBlank ? TRANSPARENT_PIXEL : '');
        if (!replacement) return full;
        const q = quote || '"';
        return `${attr}=${q}${replacement}${q}`;
      }
    )
    .replace(
      /url\(\s*(["']?)cid:([^"'\s)]+)\1\s*\)/gi,
      (full, quote: string, cidVal: string) => {
        const resolved = cidMap[normalizeCid(cidVal)];
        const replacement = resolved || (replaceUnresolvedWithBlank ? TRANSPARENT_PIXEL : '');
        if (!replacement) return full;
        const q = quote || '"';
        return `url(${q}${replacement}${q})`;
      }
    );
}

const ALLOWED_EMAIL_URI_REGEX =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|data|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i;

export function sanitizeEmailHtmlWithImages(
  rawHtml: string,
  cidMap: Record<string, string> = {}
): string {
  if (!rawHtml) return '';
  const withResolvedCids = replaceCidUrlsInHtml(rawHtml, cidMap, true);

  const clean = DOMPurify.sanitize(withResolvedCids, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
    ADD_ATTR: ['target', 'rel', 'referrerpolicy', 'loading', 'data-src'],
    ALLOWED_URI_REGEXP: ALLOWED_EMAIL_URI_REGEX,
  });

  if (typeof DOMParser === 'undefined') {
    return clean;
  }

  try {
    const doc = new DOMParser().parseFromString(clean, 'text/html');
    const imgs = doc.querySelectorAll('img');
    imgs.forEach((img) => {
      const currentSrc = (img.getAttribute('src') || '').trim();
      const dataSrc = (img.getAttribute('data-src') || '').trim();
      if ((!currentSrc || currentSrc.startsWith('cid:')) && dataSrc) {
        if (dataSrc.startsWith('cid:')) {
          const mapped = cidMap[normalizeCid(dataSrc)];
          if (mapped) img.setAttribute('src', mapped);
        } else if (/^(https?:|data:image\/)/i.test(dataSrc)) {
          img.setAttribute('src', dataSrc);
        }
      }
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.setAttribute('loading', 'eager');
    });

    const links = doc.querySelectorAll('a[href]');
    links.forEach((a) => {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });

    return doc.body.innerHTML;
  } catch {
    return clean;
  }
}
