import type { EmailAttachment, ParsedMessage, ThreadSummary } from './gmailApi';
import type { ZenoEmailLifecycle } from './lifecycleService';
import type { WorkspaceContact } from './workspaceApis';
import {
  extractWorkspaceDocLinksFromMessage,
  type WorkspaceDocLink,
} from './workspaceLinks';

export interface PecForwardAnalysis {
  isPec: boolean;
  pecKind: 'pec' | 'accettazione' | 'consegna' | null;
  isForward: boolean;
  forwardDepth: number;
  originalSender: { name: string; email: string } | null;
  forwarder: { name: string; email: string } | null;
  badgeLabel: string | null;
}

export interface ThreadDocAttachment {
  messageId: string;
  att: EmailAttachment;
  kind: 'pdf' | 'email' | 'other';
  messageDate: number;
}

export interface ThreadDriveLink {
  key: string;
  label: string;
  url: string;
  kind: 'document' | 'spreadsheets' | 'presentation' | 'drive';
  workspaceLink?: WorkspaceDocLink;
}

export interface ThreadDocumentsSummary {
  pdfs: ThreadDocAttachment[];
  emailFiles: ThreadDocAttachment[];
  otherAttachments: ThreadDocAttachment[];
  driveLinks: ThreadDriveLink[];
  totalCount: number;
}

export interface ProjectRoutingSuggestion {
  item: ZenoEmailLifecycle;
  reason: string;
  score: number;
  matchedCode?: string;
}

export type OperationalEntityKind = 'code' | 'deadline' | 'amount' | 'counterparty';

export interface OperationalEntity {
  id: string;
  kind: OperationalEntityKind;
  label: string;
  value: string;
  context?: string;
}

export interface PreReplyBriefing {
  lastMessages: Array<{
    id: string;
    sender: string;
    dateLabel: string;
    excerpt: string;
  }>;
  contactRefs: Array<{
    name: string;
    email: string;
    company?: string;
    phone?: string;
  }>;
  linkedCases: Array<{
    id: string;
    title: string;
    stageLabel: string;
    projectRef?: string;
    isProject: boolean;
    isClosed: boolean;
  }>;
}

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.it',
  'outlook.com',
  'outlook.it',
  'hotmail.com',
  'hotmail.it',
  'live.com',
  'live.it',
  'icloud.com',
  'me.com',
  'libero.it',
  'alice.it',
  'tim.it',
  'tin.it',
  'tiscali.it',
  'virgilio.it',
  'fastwebnet.it',
  'pec.it',
  'legalmail.it',
  'arubapec.it',
  'poste.it',
  'postecert.it',
]);

function stripHtmlToPlainText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getMessagePlainText(msg: ParsedMessage): string {
  const txt = (msg.textBody || '').trim();
  if (txt.length >= 20) return txt;
  const fromHtml = stripHtmlToPlainText(msg.htmlBody || '');
  return fromHtml || txt || msg.snippet || '';
}

function extractDomain(email: string): string {
  const clean = (email || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx < 0) return '';
  return clean.slice(atIdx + 1).replace(/[>\s,;]+$/, '');
}

function isCorporateDomain(domain: string): boolean {
  if (!domain || !domain.includes('.')) return false;
  if (FREE_EMAIL_DOMAINS.has(domain)) return false;
  if (domain.startsWith('pec.') || domain.includes('.pec.') || domain.startsWith('cert.')) {
    return false;
  }
  return true;
}

function parseRawSenderValue(raw: string): { name: string; email: string } | null {
  const clean = raw
    .replace(/\s+/g, ' ')
    .replace(/^(da|from)\s*:\s*/i, '')
    .trim();
  if (!clean) return null;

  const angleMatch = clean.match(/^"?([^"<]*?)"?\s*<\s*([^>\s]+@[^>\s]+)\s*>/);
  if (angleMatch) {
    const email = angleMatch[2].trim().toLowerCase();
    const name = angleMatch[1].trim() || email;
    return { name, email };
  }

  const emailOnly = clean.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (emailOnly) {
    const email = emailOnly[1].toLowerCase();
    const namePart = clean
      .replace(emailOnly[0], '')
      .replace(/[<>"'()[\]]/g, '')
      .trim();
    return { name: namePart || email, email };
  }

  if (clean.length >= 2 && clean.length <= 80) {
    return { name: clean, email: '' };
  }
  return null;
}

export function analyzePecAndForward(thread: ThreadSummary): PecForwardAnalysis {
  const msgs =
    thread.messages && thread.messages.length > 0
      ? thread.messages
      : thread.lastMessage
      ? [thread.lastMessage]
      : [];
  const last = thread.lastMessage || msgs[msgs.length - 1];
  const subject = last?.subject || '';

  const isAccettazione = /\bACCETTAZIONE\s*:|ricevuta\s+di\s+accettazione/i.test(subject);
  const isConsegna = /\bCONSEGNA\s*:|ricevuta\s+di\s+avvenuta\s+consegna/i.test(subject);
  const subjectIsPec = /\bPOSTA\s+CERTIFICATA\b/i.test(subject);
  const senderDomain = extractDomain(last?.fromEmail || '');
  const senderIsPec =
    senderDomain.startsWith('pec.') ||
    senderDomain.includes('.pec.') ||
    senderDomain === 'pec.it' ||
    senderDomain === 'legalmail.it' ||
    senderDomain === 'arubapec.it' ||
    senderDomain === 'postecert.it' ||
    /\bposta\s+certificata\b/i.test(last?.fromName || '');

  const isPec = subjectIsPec || isAccettazione || isConsegna || senderIsPec;
  const pecKind: PecForwardAnalysis['pecKind'] = isAccettazione
    ? 'accettazione'
    : isConsegna
    ? 'consegna'
    : isPec
    ? 'pec'
    : null;

  const fwdMatches = subject.match(/\b(fwd|fw|i|inoltro|rif\.?\s*inoltro)\s*:/gi) || [];
  let bodyFwdCount = 0;
  let originalSender: { name: string; email: string } | null = null;

  for (const m of [...msgs].reverse()) {
    const plain = getMessagePlainText(m);
    const blockMatches = plain.match(
      /(?:-{2,}\s*(?:Forwarded message|Messaggio inoltrato|Inizio messaggio inoltrato|Original Message|Messaggio originale)\s*-{2,}|Inizio messaggio inoltrato:)/gi
    );
    if (blockMatches) {
      bodyFwdCount = Math.max(bodyFwdCount, blockMatches.length);
    }

    if (!originalSender) {
      const markerIdx = plain.search(
        /(?:-{2,}\s*(?:Forwarded message|Messaggio inoltrato|Inizio messaggio inoltrato|Original Message|Messaggio originale)|Inizio messaggio inoltrato:|^\s*Da:\s*.+\n\s*(?:Date|Data|Inviato|Sent):)/im
      );
      if (markerIdx >= 0) {
        const slice = plain.slice(markerIdx, markerIdx + 600);
        const fromLines = slice.match(/^(?:Da|From)\s*:\s*(.+)$/gim);
        if (fromLines && fromLines.length > 0) {
          // Pick the deepest distinct sender if available
          for (let i = fromLines.length - 1; i >= 0; i--) {
            const parsed = parseRawSenderValue(fromLines[i]);
            if (
              parsed &&
              (!last?.fromEmail ||
                !parsed.email ||
                parsed.email.toLowerCase() !== last.fromEmail.toLowerCase())
            ) {
              originalSender = parsed;
              break;
            }
          }
        }
      }
    }
  }

  const forwardDepth = Math.max(fwdMatches.length, bodyFwdCount);
  const isForward = forwardDepth > 0;
  const forwarder =
    isForward && last
      ? {
          name: last.fromName || last.fromEmail || 'Mittente',
          email: (last.fromEmail || '').toLowerCase(),
        }
      : null;

  let badgeLabel: string | null = null;
  if (pecKind === 'accettazione') badgeLabel = 'PEC · Accettazione';
  else if (pecKind === 'consegna') badgeLabel = 'PEC · Consegna';
  else if (pecKind === 'pec') badgeLabel = 'PEC';
  else if (isForward) badgeLabel = forwardDepth > 1 ? `Inoltro ×${forwardDepth}` : 'Inoltro';

  return {
    isPec,
    pecKind,
    isForward,
    forwardDepth,
    originalSender,
    forwarder,
    badgeLabel,
  };
}

function classifyAttachmentKind(att: EmailAttachment): 'pdf' | 'email' | 'other' {
  const name = (att.filename || '').toLowerCase();
  const mime = (att.mimeType || '').toLowerCase();
  if (name.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (
    name.endsWith('.msg') ||
    name.endsWith('.eml') ||
    mime === 'message/rfc822' ||
    mime === 'application/vnd.ms-outlook'
  ) {
    return 'email';
  }
  return 'other';
}

const DRIVE_GENERIC_URL_RE =
  /https:\/\/drive\.google\.com\/(?:file\/d\/|drive\/(?:u\/\d+\/)?folders\/|open\?id=)[^\s"'<>()]+/gi;

export function extractThreadDocuments(
  thread: ThreadSummary,
  isInlinePredicate?: (att: EmailAttachment, htmlBody: string) => boolean
): ThreadDocumentsSummary {
  const msgs =
    thread.messages && thread.messages.length > 0
      ? thread.messages
      : thread.lastMessage
      ? [thread.lastMessage]
      : [];

  const pdfs: ThreadDocAttachment[] = [];
  const emailFiles: ThreadDocAttachment[] = [];
  const otherAttachments: ThreadDocAttachment[] = [];
  const seenAttKeys = new Set<string>();
  const driveLinks: ThreadDriveLink[] = [];
  const seenLinkKeys = new Set<string>();

  for (const m of msgs) {
    for (const att of m.attachments || []) {
      if (isInlinePredicate && isInlinePredicate(att, m.htmlBody || '')) continue;
      const dedupeKey = `${att.filename.toLowerCase()}|${att.size}`;
      if (seenAttKeys.has(dedupeKey)) continue;
      seenAttKeys.add(dedupeKey);
      const kind = classifyAttachmentKind(att);
      const entry: ThreadDocAttachment = {
        messageId: m.id,
        att,
        kind,
        messageDate: m.internalDate,
      };
      if (kind === 'pdf') pdfs.push(entry);
      else if (kind === 'email') emailFiles.push(entry);
      else otherAttachments.push(entry);
    }

    const wsLinks = extractWorkspaceDocLinksFromMessage(m.htmlBody || '', m.textBody || '');
    for (const wl of wsLinks) {
      if (seenLinkKeys.has(wl.key)) continue;
      seenLinkKeys.add(wl.key);
      driveLinks.push({
        key: wl.key,
        label: wl.label,
        url: wl.originalUrl,
        kind: wl.kind,
        workspaceLink: wl,
      });
    }

    const combinedRaw = `${m.htmlBody || ''}\n${m.textBody || ''}`;
    let match: RegExpExecArray | null;
    DRIVE_GENERIC_URL_RE.lastIndex = 0;
    while ((match = DRIVE_GENERIC_URL_RE.exec(combinedRaw)) !== null) {
      const cleanedUrl = match[0].replace(/[),.;!?]+$/, '');
      if (seenLinkKeys.has(cleanedUrl)) continue;
      seenLinkKeys.add(cleanedUrl);
      const isFolder = cleanedUrl.includes('/folders/');
      driveLinks.push({
        key: cleanedUrl,
        label: isFolder ? 'Cartella Google Drive' : 'File Google Drive',
        url: cleanedUrl,
        kind: 'drive',
      });
    }
  }

  return {
    pdfs,
    emailFiles,
    otherAttachments,
    driveLinks: driveLinks.slice(0, 12),
    totalCount: pdfs.length + emailFiles.length + otherAttachments.length + driveLinks.length,
  };
}

function extractCandidateCodes(text: string): string[] {
  const out = new Set<string>();
  if (!text) return [];
  const patterns = [
    /\[?\bIDPCD\s*[:=-]\s*([A-Z0-9_./-]{3,32})\]?/gi,
    /\b(\d{2}-\d{3}-\d{2,4})\b/g,
    /\b(0\d{5}|\d{6})\b/g,
    /\b(?:commessa|ordine|offerta|pratica|rif\.?)\s*(?:n\.?|nr\.?|#|:)?\s*([A-Z0-9][A-Z0-9_./-]{3,20})/gi,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const val = (m[1] || m[0]).trim();
      if (val.length >= 4) out.add(val.toUpperCase());
    }
  }
  return Array.from(out);
}

const ITALIAN_STOPWORDS = new Set([
  'della', 'dello', 'degli', 'delle', 'nella', 'nello', 'negli', 'nelle',
  'sulla', 'sullo', 'sugli', 'sulle', 'questo', 'questa', 'questi', 'queste',
  'ricerca', 'richiesta', 'email', 'risposta', 'inoltro', 'gentile', 'saluti',
  'buongiorno', 'buonasera', 'grazie', 'allegato', 'allegati', 'documento',
  'documentazione', 'messaggio', 'posta', 'certificata', 'nuova', 'corso',
  'aggiornamento', 'conferma', 'invio', 'progetto', 'pratica', 'ciclo',
]);

function tokenizeKeywords(text: string): Set<string> {
  const out = new Set<string>();
  const words = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9àèéìòù]+/g, ' ')
    .split(/\s+/);
  for (const w of words) {
    if (w.length >= 5 && !ITALIAN_STOPWORDS.has(w)) {
      out.add(w);
    }
  }
  return out;
}

export function suggestProjectForThread(
  thread: ThreadSummary,
  lifecycles: ZenoEmailLifecycle[]
): ProjectRoutingSuggestion | null {
  if (!thread || !lifecycles || lifecycles.length === 0) return null;
  const last = thread.lastMessage;
  if (!last) return null;

  const subject = last.subject || '';
  const snippet = last.snippet || thread.snippet || '';
  const threadText = `${subject} ${snippet}`;
  const threadTextUpper = threadText.toUpperCase();
  const threadCodes = extractCandidateCodes(threadText);
  const threadKeywords = tokenizeKeywords(subject);

  const participantEmails = new Set<string>();
  const participantDomains = new Set<string>();
  const msgs = thread.messages?.length ? thread.messages : [last];
  for (const m of msgs) {
    const raw = [m.fromEmail, m.to, m.cc].filter(Boolean).join(',');
    const found = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of found) {
      const low = em.toLowerCase();
      participantEmails.add(low);
      const dom = extractDomain(low);
      if (isCorporateDomain(dom)) participantDomains.add(dom);
    }
  }

  let best: ProjectRoutingSuggestion | null = null;

  for (const item of lifecycles) {
    if (!item.id) continue;
    // Skip if already linked to this thread
    if (item.gmailThreadId === thread.id) continue;
    if ((item.linkedThreadIds || []).includes(thread.id)) continue;

    let score = 0;
    const reasons: string[] = [];
    let matchedCode: string | undefined;

    const itemRef = (item.projectRef || '').trim().toUpperCase();
    if (itemRef && itemRef.length >= 4 && threadTextUpper.includes(itemRef)) {
      score += 100;
      matchedCode = item.projectRef;
      reasons.push(`codice ${item.projectRef}`);
    } else {
      const itemCodes = extractCandidateCodes(`${item.subject || ''} ${item.projectRef || ''}`);
      const commonCode = itemCodes.find((c) => threadCodes.includes(c));
      if (commonCode) {
        score += 90;
        matchedCode = commonCode;
        reasons.push(`riferimento ${commonCode}`);
      }
    }

    const cpEmail = (item.counterpartyEmail || '').trim().toLowerCase();
    if (cpEmail && participantEmails.has(cpEmail)) {
      score += 40;
      reasons.push(`contatto ${cpEmail}`);
    } else if (cpEmail) {
      const cpDom = extractDomain(cpEmail);
      if (isCorporateDomain(cpDom) && participantDomains.has(cpDom)) {
        score += 28;
        reasons.push(`dominio ${cpDom}`);
      }
    }

    const itemKeywords = tokenizeKeywords(item.subject || '');
    let kwOverlap = 0;
    for (const kw of itemKeywords) {
      if (threadKeywords.has(kw)) kwOverlap += 1;
    }
    if (kwOverlap >= 2) {
      score += kwOverlap * 14;
      reasons.push(`${kwOverlap} parole chiave`);
    }

    if (item.recordKind === 'project' && score > 0) score += 8;
    if (item.isClosed) score -= 20;

    if (score >= 28 && (!best || score > best.score)) {
      best = {
        item,
        reason: reasons.slice(0, 2).join(' · ') || 'corrispondenza rilevata',
        score,
        matchedCode,
      };
    }
  }

  return best;
}

export function extractOperationalEntities(thread: ThreadSummary): OperationalEntity[] {
  const msgs =
    thread.messages && thread.messages.length > 0
      ? thread.messages
      : thread.lastMessage
      ? [thread.lastMessage]
      : [];
  const last = thread.lastMessage || msgs[msgs.length - 1];
  const subject = last?.subject || '';
  const combinedText = [subject, ...msgs.map((m) => getMessagePlainText(m).slice(0, 4000))].join(
    '\n'
  );

  const entities: OperationalEntity[] = [];
  const seen = new Set<string>();
  const pushUnique = (
    kind: OperationalEntityKind,
    label: string,
    rawValue: string,
    context?: string
  ) => {
    const value = rawValue.replace(/\s+/g, ' ').trim();
    if (!value) return;
    const key = `${kind}:${value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    entities.push({ id: key, kind, label, value, context });
  };

  // 1. Contract / ID / Job codes
  const idpcdRe = /\[?\b(IDPCD\s*[:=-]\s*[A-Z0-9_./-]{2,32})\]?/gi;
  let m: RegExpExecArray | null;
  let codeCount = 0;
  while ((m = idpcdRe.exec(combinedText)) !== null && codeCount < 4) {
    pushUnique('code', 'Codice', m[1].replace(/\s+/g, ' '));
    codeCount += 1;
  }

  const refCodeRe =
    /\b((?:Commessa|Ordine|Offerta|Pratica|Preventivo|Ticket|Fattura)\s*(?:n\.?|nr\.?|#|:)?\s*[A-Z0-9][A-Z0-9_./-]{2,20})/gi;
  while ((m = refCodeRe.exec(combinedText)) !== null && codeCount < 4) {
    const val = m[1].trim();
    if (!/\d/.test(val)) continue;
    pushUnique('code', 'Riferimento', val);
    codeCount += 1;
  }

  const projCodeRe = /\b(\d{2}-\d{3}-\d{2,4})\b/g;
  while ((m = projCodeRe.exec(subject)) !== null && codeCount < 4) {
    pushUnique('code', 'Codice progetto', m[1]);
    codeCount += 1;
  }

  const jobNumRe = /(?:^|\s|\|)(0\d{5})(?:\s|\||$|-)/g;
  while ((m = jobNumRe.exec(subject)) !== null && codeCount < 4) {
    pushUnique('code', 'Commessa', m[1]);
    codeCount += 1;
  }

  // 2. Monetary amounts
  let amountCount = 0;
  const amountRe =
    /(?:(?:€|EUR)\s*\d{1,3}(?:[.\s]\d{3})*(?:,\d{1,2})?|\b\d{1,3}(?:[.\s]\d{3})*(?:,\d{1,2})?\s*(?:€|EUR)\b)/gi;
  while ((m = amountRe.exec(combinedText)) !== null && amountCount < 4) {
    const raw = m[0].trim();
    if (raw === '€0' || raw === '0 €') continue;
    pushUnique('amount', 'Importo', raw);
    amountCount += 1;
  }

  // 3. Deadlines / operational dates
  let dateCount = 0;
  const monthNames =
    'gen(?:naio)?|feb(?:braio)?|mar(?:zo)?|apr(?:ile)?|mag(?:gio)?|giu(?:gno)?|lug(?:lio)?|ago(?:sto)?|set(?:tembre)?|ott(?:obre)?|nov(?:embre)?|dic(?:embre)?';
  const deadlineRe = new RegExp(
    `(scadenza|entro(?:\\s+il)?|termine|consegna|validità|ritiro|data\\s+trasferta|appuntamento|riunione)\\s*[:\\-]?\\s*(\\d{1,2}[\\/\\.-]\\d{1,2}(?:[\\/\\.-]\\d{2,4})?|\\d{1,2}\\s+(?:${monthNames})(?:\\s+\\d{4})?)`,
    'gi'
  );
  while ((m = deadlineRe.exec(combinedText)) !== null && dateCount < 4) {
    pushUnique('deadline', m[1].trim(), m[2].trim());
    dateCount += 1;
  }

  // Fallback: explicit date in subject
  if (dateCount === 0) {
    const subjectDateRe = /\b(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/g;
    while ((m = subjectDateRe.exec(subject)) !== null && dateCount < 2) {
      pushUnique('deadline', 'Data', m[1]);
      dateCount += 1;
    }
  }

  // 4. Counterparties (corporate domains / external senders)
  let cpCount = 0;
  const domainsSeen = new Set<string>();
  for (const msg of msgs) {
    const dom = extractDomain(msg.fromEmail || '');
    if (isCorporateDomain(dom) && !domainsSeen.has(dom) && cpCount < 3) {
      domainsSeen.add(dom);
      const displayName =
        msg.fromName && msg.fromName.toLowerCase() !== (msg.fromEmail || '').toLowerCase()
          ? msg.fromName
          : dom;
      pushUnique('counterparty', 'Controparte', displayName, dom);
      cpCount += 1;
    }
  }

  return entities.slice(0, 12);
}

export function buildPreReplyBriefing(
  thread: ThreadSummary,
  contactByEmail: Map<string, WorkspaceContact>,
  linkedLifecycle: ZenoEmailLifecycle | undefined,
  linkedProjects: ZenoEmailLifecycle[],
  selfEmail: string
): PreReplyBriefing {
  const selfLow = (selfEmail || '').trim().toLowerCase();
  const msgs =
    thread.messages && thread.messages.length > 0
      ? [...thread.messages]
      : thread.lastMessage
      ? [thread.lastMessage]
      : [];
  msgs.sort((a, b) => b.internalDate - a.internalDate);

  const lastMessages = msgs.slice(0, 3).map((m) => {
    const raw = (m.snippet || getMessagePlainText(m)).replace(/\s+/g, ' ').trim();
    const excerpt = raw.length > 140 ? `${raw.slice(0, 137).trimEnd()}…` : raw;
    return {
      id: m.id,
      sender: m.fromName || m.fromEmail || 'Mittente',
      dateLabel: new Date(m.internalDate).toLocaleString('it-IT', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
      excerpt: excerpt || '(Nessun testo disponibile)',
    };
  });

  const contactRefs: PreReplyBriefing['contactRefs'] = [];
  const seenEmails = new Set<string>();
  for (const m of msgs) {
    const candidates = [m.fromEmail, m.to, m.cc].filter(Boolean).join(',');
    const found = candidates.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of found) {
      const low = em.toLowerCase();
      if (low === selfLow || seenEmails.has(low)) continue;
      seenEmails.add(low);
      const matched = contactByEmail.get(low);
      if (matched) {
        contactRefs.push({
          name: matched.name || low,
          email: low,
          company: matched.organization || undefined,
          phone: matched.phone || undefined,
        });
      } else if (low === (m.fromEmail || '').toLowerCase()) {
        contactRefs.push({
          name: m.fromName || low,
          email: low,
        });
      }
      if (contactRefs.length >= 4) break;
    }
    if (contactRefs.length >= 4) break;
  }

  const linkedCases: PreReplyBriefing['linkedCases'] = [];
  if (linkedLifecycle) {
    linkedCases.push({
      id: linkedLifecycle.id,
      title: linkedLifecycle.subject || linkedLifecycle.templateName,
      stageLabel: linkedLifecycle.stageLabel || linkedLifecycle.templateName,
      projectRef: linkedLifecycle.projectRef,
      isProject: false,
      isClosed: Boolean(linkedLifecycle.isClosed),
    });
  }
  for (const prj of linkedProjects) {
    linkedCases.push({
      id: prj.id,
      title: prj.subject || prj.templateName,
      stageLabel: prj.stageLabel || prj.templateName,
      projectRef: prj.projectRef,
      isProject: true,
      isClosed: Boolean(prj.isClosed),
    });
  }

  return { lastMessages, contactRefs, linkedCases };
}

// --- Safe localStorage helpers with automatic fallback ---

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

function userKeySuffix(userEmail: string): string {
  return (userEmail || 'default').trim().toLowerCase() || 'default';
}

export function loadDismissedProjectSuggestions(userEmail: string): Record<string, boolean> {
  return safeReadJson<Record<string, boolean>>(
    `zeno_dismissed_prj_suggest_${userKeySuffix(userEmail)}`,
    {}
  );
}

export function saveDismissedProjectSuggestion(
  userEmail: string,
  threadId: string
): Record<string, boolean> {
  const key = `zeno_dismissed_prj_suggest_${userKeySuffix(userEmail)}`;
  const next = { ...loadDismissedProjectSuggestions(userEmail), [threadId]: true };
  safeWriteJson(key, next);
  return next;
}

export function loadWaitingOverrides(userEmail: string): Record<string, boolean> {
  return safeReadJson<Record<string, boolean>>(
    `zeno_waiting_reply_overrides_${userKeySuffix(userEmail)}`,
    {}
  );
}

export function saveWaitingOverride(
  userEmail: string,
  threadId: string,
  waiting: boolean
): Record<string, boolean> {
  const key = `zeno_waiting_reply_overrides_${userKeySuffix(userEmail)}`;
  const current = { ...loadWaitingOverrides(userEmail) };
  if (waiting) current[threadId] = true;
  else delete current[threadId];
  safeWriteJson(key, current);
  return current;
}

export function loadCollapsedInsightsPrefs(): { docsOpen: boolean; entitiesOpen: boolean } {
  return safeReadJson('zeno_mail_insights_panels_v1', {
    docsOpen: false,
    entitiesOpen: false,
  });
}

export function saveCollapsedInsightsPrefs(prefs: {
  docsOpen: boolean;
  entitiesOpen: boolean;
}): void {
  safeWriteJson('zeno_mail_insights_panels_v1', prefs);
}
