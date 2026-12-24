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

export interface SuggestProjectOptions {
  selfEmails?: Iterable<string>;
  internalDomains?: Iterable<string>;
}

export interface NewLifecycleSuggestion {
  recommendedKind: 'project' | 'lifecycle';
  reason: string;
  confidence: number;
  suggestedCode?: string;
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
  'mac.com',
  'libero.it',
  'alice.it',
  'tim.it',
  'tin.it',
  'tiscali.it',
  'virgilio.it',
  'fastwebnet.it',
  'inwind.it',
  'iol.it',
  'email.it',
  'gmx.com',
  'gmx.net',
  'proton.me',
  'protonmail.com',
  'pec.it',
  'legalmail.it',
  'arubapec.it',
  'aruba.it',
  'poste.it',
  'postecert.it',
  'cert.legalmail.it',
  'namirial.it',
  'infocert.it',
  'register.it',
  'telecompost.it',
  'sicurezzapostale.it',
  'google.com',
  'microsoft.com',
  'apple.com',
  'linkedin.com',
  'facebookmail.com',
  'amazon.it',
  'amazon.com',
  'paypal.it',
  'paypal.com',
  'github.com',
  'gitlab.com',
  'slack.com',
  'zoom.us',
  'dropbox.com',
  'trello.com',
  'notion.so',
  'salesforce.com',
  'mailchimp.com',
  'sendgrid.net',
  'brevo.com',
  'hubspot.com',
  'zendesk.com',
  'freshdesk.com',
  'stripe.com',
]);

const AUTOMATED_LOCAL_PART_RE =
  /^(?:no[-_.]?reply|donotreply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?|notifications?|notif|alerts?|newsletter|news|marketing|promo|promotions|automated|auto|system|robot|updates?|digest|calendar[-_.]?notification|drive[-_.]?shares|comments[-_.]?noreply|noreply[-_.]?.+)$/i;

const AUTOMATED_BODY_RE =
  /\b(?:unsubscribe|disiscriviti|cancella\s+(?:la\s+)?iscrizione|annulla\s+iscrizione|gestisci\s+(?:le\s+tue\s+)?preferenze|ricevi\s+questa\s+email\s+perch[eé]|messaggio\s+generato\s+automaticamente|non\s+rispondere\s+a\s+questa\s+email|this\s+is\s+an\s+automated\s+message|please\s+do\s+not\s+reply|view\s+in\s+browser|visualizza\s+nel\s+browser)\b/i;

const TRIVIAL_NOTIFICATION_SUBJECT_RE =
  /\b(?:codice\s+di\s+verifica|verification\s+code|one[- ]?time\s+password|\botp\b|reimposta\s+password|reset\s+password|accesso\s+rilevato|new\s+sign[- ]?in|permesso\s+[eè]\s+stato\s+approvato|il\s+tuo\s+permesso|conferma\s+iscrizione|benvenuto\s+in|newsletter|webinar|sconto|promozione|aggiornamento\s+(?:privacy|termini)|privacy\s+policy|terms\s+of\s+service|backup\s+completato|riepilogo\s+settimanale|ricevuta\s+di\s+(?:accettazione|avvenuta\s+consegna))\b/i;

const FORMAL_REQUEST_RE =
  /\b(?:richiesta\s+(?:di\s+)?(?:offerta|preventivo|assistenza|intervento|documentazione|quotazione)|invio\s+(?:offerta|preventivo|ordine|contratto|fattura|documentazione)|conferma\s+(?:d'ordine|ordine)|commessa|contratto|capitolato|bando\s+di\s+gara|gara\s+d'appalto|affidamento|incarico|diffida|contestazione|segnalazione\s+guasto|apertura\s+ticket|sopralluogo|appalto|fornitura)\b/i;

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
  if (
    domain.startsWith('pec.') ||
    domain.includes('.pec.') ||
    domain.startsWith('cert.') ||
    domain.includes('.cert.') ||
    domain.endsWith('.googleusercontent.com') ||
    domain.endsWith('.amazonses.com') ||
    domain.endsWith('.mailgun.org')
  ) {
    return false;
  }
  return true;
}

function isAutomatedEmail(email: string): boolean {
  const clean = (email || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return false;
  const local = clean.slice(0, atIdx);
  return AUTOMATED_LOCAL_PART_RE.test(local);
}

function buildOwnIdentitySets(options?: SuggestProjectOptions): {
  ownEmails: Set<string>;
  ownDomains: Set<string>;
} {
  const ownEmails = new Set<string>();
  const ownDomains = new Set<string>();
  if (options?.selfEmails) {
    for (const raw of options.selfEmails) {
      const clean = (raw || '').trim().toLowerCase();
      if (!clean) continue;
      ownEmails.add(clean);
      const dom = extractDomain(clean);
      if (isCorporateDomain(dom)) {
        ownDomains.add(dom);
      }
    }
  }
  if (options?.internalDomains) {
    for (const rawDom of options.internalDomains) {
      const dom = (rawDom || '').trim().toLowerCase().replace(/^@+/, '');
      if (isCorporateDomain(dom)) {
        ownDomains.add(dom);
      }
    }
  }
  return { ownEmails, ownDomains };
}

function isOwnDomain(domain: string, ownDomains: Set<string>): boolean {
  if (!domain || ownDomains.size === 0) return false;
  if (ownDomains.has(domain)) return true;
  for (const own of ownDomains) {
    if (domain.endsWith(`.${own}`)) return true;
  }
  return false;
}

function isExternalRelevantEmail(
  email: string,
  ownEmails: Set<string>,
  ownDomains: Set<string>
): boolean {
  const clean = (email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return false;
  if (ownEmails.has(clean)) return false;
  if (isAutomatedEmail(clean)) return false;
  const dom = extractDomain(clean);
  if (!isCorporateDomain(dom)) return false;
  if (isOwnDomain(dom, ownDomains)) return false;
  return true;
}

function isAutomatedOrNewsletterThread(thread: ThreadSummary): boolean {
  const last = thread.lastMessage;
  if (!last) return true;
  const subject = last.subject || '';
  if (TRIVIAL_NOTIFICATION_SUBJECT_RE.test(subject)) return true;
  if (isAutomatedEmail(last.fromEmail || '')) return true;
  const plainSample = `${last.snippet || ''}\n${getMessagePlainText(last).slice(0, 3500)}`;
  if (AUTOMATED_BODY_RE.test(plainSample)) return true;
  return false;
}

function stripQuotedOrSignatureText(text: string): string {
  if (!text) return '';
  const cutMarkers = [
    /^-{2,}\s*(?:Forwarded message|Messaggio inoltrato|Original Message|Messaggio originale)/im,
    /^Inizio messaggio inoltrato:/im,
    /^Il\s+[\s\S]{5,80}\s+ha\s+scritto:/im,
    /^On\s+[\s\S]{5,80}\s+wrote:/im,
    /^--\s*$/m,
  ];
  let cutIdx = text.length;
  for (const re of cutMarkers) {
    const idx = text.search(re);
    if (idx >= 0 && idx < cutIdx) cutIdx = idx;
  }
  return text.slice(0, cutIdx).trim();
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
    /(?:^|[\s|\[(\-])(0\d{5})(?:$|[\s|\])\-,.:])/g,
    /\b(?:commessa|ordine|offerta|pratica|preventivo|contratto|ticket|rif\.?\s*progetto)\s*(?:n\.?|nr\.?|#|:)?\s*([A-Z0-9][A-Z0-9_./-]{3,20})/gi,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const val = (m[1] || m[0]).trim();
      if (val.length >= 4 && /\d/.test(val)) {
        out.add(val.toUpperCase());
      }
    }
  }
  return Array.from(out);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTokenCaseInsensitive(haystackUpper: string, refUpper: string): boolean {
  if (!refUpper || refUpper.length < 4) return false;
  const re = new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(refUpper)}(?:$|[^A-Z0-9])`);
  return re.test(haystackUpper);
}

const ITALIAN_STOPWORDS = new Set([
  'della', 'dello', 'degli', 'delle', 'nella', 'nello', 'negli', 'nelle',
  'sulla', 'sullo', 'sugli', 'sulle', 'questo', 'questa', 'questi', 'queste',
  'ricerca', 'richiesta', 'email', 'risposta', 'inoltro', 'inoltrato', 'oggetto',
  'gentile', 'gentili', 'spett', 'cordiali', 'saluti', 'buongiorno', 'buonasera',
  'grazie', 'cortese', 'attesa', 'riscontro', 'allegato', 'allegati', 'allegata',
  'documento', 'documentazione', 'messaggio', 'posta', 'certificata', 'nuova',
  'nuovo', 'nuovi', 'corso', 'aggiornamento', 'conferma', 'invio', 'inviato',
  'inviata', 'progetto', 'pratica', 'ciclo', 'italia', 'servizi', 'gruppo',
  'azienda', 'ufficio', 'amministrazione', 'cliente', 'fornitore', 'comunicazione',
  'segreteria', 'avviso', 'scadenza', 'preventivo', 'fattura', 'ordine', 'offerta',
  'contratto', 'riunione', 'appuntamento', 'domani', 'settimana', 'presente',
  'seguente', 'riferimento', 'verifica', 'richiedere', 'condivisione', 'interno',
  'esterna', 'commerciale', 'tecnico', 'operativo', 'reparto', 'nostro', 'nostra',
  'vostro', 'vostra', 'tutti', 'tutte', 'avere', 'essere', 'stato', 'stata',
  'primo', 'secondo', 'accettazione', 'consegna', 'ricevuta', 'notifica',
  'info', 'team', 'staff', 're', 'fw', 'fwd', 'rif',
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

const MIN_PROJECT_SUGGESTION_SCORE = 55;

export function suggestProjectForThread(
  thread: ThreadSummary,
  lifecycles: ZenoEmailLifecycle[],
  options?: SuggestProjectOptions
): ProjectRoutingSuggestion | null {
  if (!thread || !lifecycles || lifecycles.length === 0) return null;
  const last = thread.lastMessage;
  if (!last) return null;

  const { ownEmails, ownDomains } = buildOwnIdentitySets(options);
  const subject = last.subject || '';
  const bodyPrimary = stripQuotedOrSignatureText(getMessagePlainText(last)).slice(0, 3500);
  const snippet = last.snippet || thread.snippet || '';
  const threadHeaderText = `${subject} ${snippet}`;
  const threadFullText = `${subject} ${bodyPrimary} ${snippet}`;
  const threadFullUpper = threadFullText.toUpperCase();
  const threadCodes = extractCandidateCodes(threadFullText);
  const threadSubjectKeywords = tokenizeKeywords(subject);
  const threadBodyKeywords = tokenizeKeywords(`${snippet} ${bodyPrimary}`);
  const isAutomated = isAutomatedOrNewsletterThread(thread);

  // Collect ONLY external, non-own, non-generic, non-automated header participants
  const externalParticipantEmails = new Set<string>();
  const externalParticipantDomains = new Set<string>();
  const msgs = thread.messages?.length ? thread.messages : [last];
  for (const m of msgs) {
    const raw = [m.fromEmail, m.to, m.cc].filter(Boolean).join(',');
    const found = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of found) {
      const low = em.toLowerCase();
      if (!isExternalRelevantEmail(low, ownEmails, ownDomains)) continue;
      externalParticipantEmails.add(low);
      const dom = extractDomain(low);
      if (isCorporateDomain(dom) && !isOwnDomain(dom, ownDomains)) {
        externalParticipantDomains.add(dom);
      }
    }
  }

  // Also avoid matching arbitrary non-code words when checking projectRef in text
  const hasExplicitRefInText = (ref: string): { matched: boolean; inHeader: boolean } => {
    const clean = (ref || '').trim().toUpperCase();
    if (!clean || clean.length < 4) return { matched: false, inHeader: false };
    // Pure alphabetic single words need >= 6 chars to avoid noisy hits
    const looksLikeCode = /\d/.test(clean) || /[-_/]/.test(clean);
    if (!looksLikeCode && clean.length < 6) return { matched: false, inHeader: false };
    const inHeader = containsWholeTokenCaseInsensitive(threadHeaderText.toUpperCase(), clean);
    const inFull = inHeader || containsWholeTokenCaseInsensitive(threadFullUpper, clean);
    return { matched: inFull, inHeader };
  };

  let best: ProjectRoutingSuggestion | null = null;

  for (const item of lifecycles) {
    if (!item.id) continue;
    // Skip if already linked to this thread
    if (item.gmailThreadId === thread.id) continue;
    if ((item.linkedThreadIds || []).includes(thread.id)) continue;

    let score = 0;
    const reasons: string[] = [];
    let matchedCode: string | undefined;
    let hasStrongCodeMatch = false;
    let hasExternalMatch = false;

    const itemRef = (item.projectRef || '').trim();
    const refCheck = itemRef ? hasExplicitRefInText(itemRef) : { matched: false, inHeader: false };
    if (refCheck.matched) {
      score += refCheck.inHeader ? 115 : 100;
      matchedCode = itemRef;
      hasStrongCodeMatch = true;
      reasons.push(`codice ${itemRef}`);
    } else {
      const itemCodes = extractCandidateCodes(`${item.subject || ''} ${itemRef}`);
      const commonCode = itemCodes.find((c) => threadCodes.includes(c));
      if (commonCode) {
        score += 95;
        matchedCode = commonCode;
        hasStrongCodeMatch = true;
        reasons.push(`riferimento ${commonCode}`);
      }
    }

    // For automated/newsletter/receipt threads, only allow explicit strong code matches
    if (isAutomated && !hasStrongCodeMatch) {
      continue;
    }

    // Only consider external corporate counterparty (never own account/domain, free provider, or noreply)
    const cpEmail = (item.counterpartyEmail || '').trim().toLowerCase();
    if (cpEmail && isExternalRelevantEmail(cpEmail, ownEmails, ownDomains)) {
      if (externalParticipantEmails.has(cpEmail)) {
        score += 28;
        hasExternalMatch = true;
        reasons.push(`contatto ${cpEmail}`);
      } else {
        const cpDom = extractDomain(cpEmail);
        if (
          isCorporateDomain(cpDom) &&
          !isOwnDomain(cpDom, ownDomains) &&
          externalParticipantDomains.has(cpDom)
        ) {
          score += 18;
          hasExternalMatch = true;
          reasons.push(`dominio ${cpDom}`);
        }
      }
    }

    const itemKeywords = tokenizeKeywords(item.subject || '');
    let subjectKwOverlap = 0;
    let bodyOnlyKwOverlap = 0;
    let maxMatchedSubjectKwLen = 0;
    for (const kw of itemKeywords) {
      if (threadSubjectKeywords.has(kw)) {
        subjectKwOverlap += 1;
        if (kw.length > maxMatchedSubjectKwLen) maxMatchedSubjectKwLen = kw.length;
      } else if (threadBodyKeywords.has(kw)) {
        bodyOnlyKwOverlap += 1;
      }
    }
    const totalKwOverlap = subjectKwOverlap + bodyOnlyKwOverlap;
    const subjectOverlapRatio =
      itemKeywords.size > 0 ? subjectKwOverlap / itemKeywords.size : 0;

    if (subjectKwOverlap >= 2) {
      score += subjectKwOverlap * 24;
      reasons.push(`${subjectKwOverlap} parole chiave`);
    } else if (hasExternalMatch && subjectKwOverlap === 1 && maxMatchedSubjectKwLen >= 5) {
      score += 28;
      reasons.push('oggetto coerente');
    } else if (hasExternalMatch && totalKwOverlap >= 2) {
      score += 26;
      reasons.push(`${totalKwOverlap} parole chiave`);
    } else if (hasStrongCodeMatch && totalKwOverlap >= 1) {
      score += 12;
    }

    // Multi-signal corroboration bonus (external domain/email + keywords)
    if (hasExternalMatch && (subjectKwOverlap >= 1 || totalKwOverlap >= 2)) {
      score += 12;
    }

    // Require a genuinely reliable signal combination — never suggest on a lone contact/domain
    const hasReliableMatch =
      hasStrongCodeMatch ||
      (hasExternalMatch && (subjectKwOverlap >= 1 || totalKwOverlap >= 2)) ||
      subjectKwOverlap >= 3 ||
      (subjectKwOverlap >= 2 && itemKeywords.size >= 2 && subjectOverlapRatio >= 0.6);

    if (!hasReliableMatch) continue;

    if (item.recordKind === 'project') score += 4;
    if (item.isClosed) score -= hasStrongCodeMatch ? 12 : 25;

    if (score >= MIN_PROJECT_SUGGESTION_SCORE && (!best || score > best.score)) {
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

export function suggestNewLifecycleForThread(
  thread: ThreadSummary,
  entities: OperationalEntity[],
  pecInfo: PecForwardAnalysis,
  options?: SuggestProjectOptions
): NewLifecycleSuggestion | null {
  if (!thread || !thread.lastMessage) return null;
  if (pecInfo.pecKind === 'accettazione' || pecInfo.pecKind === 'consegna') return null;
  if (isAutomatedOrNewsletterThread(thread)) return null;

  const { ownEmails, ownDomains } = buildOwnIdentitySets(options);
  const last = thread.lastMessage;
  const subject = last.subject || '';
  const bodyPrimary = stripQuotedOrSignatureText(getMessagePlainText(last)).slice(0, 2500);
  const combined = `${subject}\n${bodyPrimary}`;

  const codeEntities = entities.filter((e) => e.kind === 'code');
  const amountEntities = entities.filter((e) => e.kind === 'amount');
  const deadlineEntities = entities.filter((e) => e.kind === 'deadline');
  const externalCpEntities = entities.filter((e) => {
    if (e.kind !== 'counterparty') return false;
    const dom = (e.context || '').trim().toLowerCase();
    if (!dom || !isCorporateDomain(dom)) return false;
    if (isOwnDomain(dom, ownDomains)) return false;
    return true;
  });

  // Check if at least one external participant exists in the message headers
  const headerEmails = ([last.fromEmail, last.to, last.cc].filter(Boolean).join(',').match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
  ) || []).map((e) => e.toLowerCase());
  const hasExternalHeader = headerEmails.some((em) =>
    isExternalRelevantEmail(em, ownEmails, ownDomains)
  );

  const isFormalPec = pecInfo.isPec && pecInfo.pecKind === 'pec';
  const hasFormalRequest = FORMAL_REQUEST_RE.test(combined);
  const hasProjectLikeCode = codeEntities.some((e) =>
    /\b(?:idpcd|commessa|contratto|appalto|\d{2}-\d{3}-\d{2,4}|0\d{5})\b/i.test(e.value)
  );

  // Avoid suggesting creation on simple forwards without strong concrete signals
  if (pecInfo.isForward && codeEntities.length === 0 && !isFormalPec) {
    return null;
  }

  let confidence = 0;
  const reasons: string[] = [];

  if (codeEntities.length > 0) {
    confidence += 40;
    reasons.push(codeEntities[0].value);
  }
  if (isFormalPec) {
    confidence += 35;
    reasons.push('PEC formale');
  }
  if (hasFormalRequest) {
    confidence += 22;
    reasons.push('richiesta operativa');
  }
  if (amountEntities.length > 0) {
    confidence += 18;
    reasons.push('importo rilevato');
  }
  if (deadlineEntities.length > 0) {
    confidence += 14;
    reasons.push('scadenza rilevata');
  }
  if (externalCpEntities.length > 0 || hasExternalHeader) {
    confidence += 12;
  }

  const hasConcreteAnchor =
    (codeEntities.length > 0 &&
      (externalCpEntities.length > 0 ||
        hasExternalHeader ||
        amountEntities.length > 0 ||
        deadlineEntities.length > 0 ||
        isFormalPec ||
        hasFormalRequest)) ||
    (isFormalPec &&
      (codeEntities.length > 0 ||
        amountEntities.length > 0 ||
        deadlineEntities.length > 0 ||
        hasFormalRequest)) ||
    (hasFormalRequest && amountEntities.length > 0 && deadlineEntities.length > 0 && hasExternalHeader);

  if (!hasConcreteAnchor || confidence < 60) {
    return null;
  }

  const recommendedKind: 'project' | 'lifecycle' = hasProjectLikeCode ? 'project' : 'lifecycle';

  return {
    recommendedKind,
    reason: reasons.slice(0, 2).join(' · '),
    confidence,
    suggestedCode: codeEntities[0]?.value,
  };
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
