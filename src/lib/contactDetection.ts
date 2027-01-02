import { parseEmailAddress, splitEmailHeaderList } from './gmailApi';
import { getContactEmails, type WorkspaceContact } from './workspaceApis';

export type ParticipantRole = 'from' | 'to' | 'cc' | 'bcc';
export type ContactDetectionStatus = 'new' | 'update' | 'aligned';

export interface ContactDiffField {
  field: 'name' | 'givenName' | 'familyName' | 'organization';
  label: string;
  currentValue: string;
  suggestedValue: string;
}

export interface DetectedParticipant {
  email: string;
  displayName: string;
  roles: ParticipantRole[];
}

export interface DetectedContactProposal {
  email: string;
  roles: ParticipantRole[];
  status: ContactDetectionStatus;
  matchedContact: WorkspaceContact | null;
  suggestedDisplayName: string;
  suggestedGivenName: string;
  suggestedFamilyName: string;
  suggestedOrganization: string;
  diffs: ContactDiffField[];
}

export interface DetectableMessageLike {
  from?: string;
  fromName?: string;
  fromEmail?: string;
  to?: string;
  cc?: string;
  bcc?: string;
}

const EMAIL_SIMPLE_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

const COMPANY_SUFFIX_RE =
  /\b(s\.?\s?r\.?\s?l\.?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?s\.?|s\.?\s?c\.?\s?a\.?\s?r\.?\s?l\.?|ltd\.?|gmbh|inc\.?|llc|corp\.?|group|holding|srl|spa|snc|sas)\b/i;

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'me',
  'io',
  'sconosciuto',
  'unknown',
  'mittente',
  'undisclosed-recipients',
]);

const sendAsCacheByToken = new Map<string, string[]>();
const sendAsInFlightByToken = new Map<string, Promise<string[]>>();

/** Lowercase, trim, and strip angle brackets around a raw email string. */
export function normalizeRawEmail(raw?: string | null): string {
  if (!raw) return '';
  let cleaned = raw.trim().toLowerCase();
  const angle = cleaned.match(/<\s*([^\s<>]+@[^\s<>]+)\s*>/);
  if (angle) cleaned = angle[1].trim().toLowerCase();
  cleaned = cleaned.replace(/^["'<]+|[>"']+$/g, '').trim();
  return EMAIL_SIMPLE_RE.test(cleaned) ? cleaned : '';
}

/** Canonical form for identity matching (strips +tag and Gmail dot-insensitivity). */
export function normalizeCanonicalEmail(raw?: string | null): string {
  const email = normalizeRawEmail(raw);
  if (!email) return '';
  const atIdx = email.lastIndexOf('@');
  if (atIdx <= 0) return '';
  let local = email.slice(0, atIdx);
  let domain = email.slice(atIdx + 1);

  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function buildSelfEmailSet(params: {
  userEmail?: string;
  savedAccountEmails?: string[];
  sendAsAliases?: string[];
}): Set<string> {
  const set = new Set<string>();
  const add = (raw?: string | null) => {
    const exact = normalizeRawEmail(raw);
    if (!exact) return;
    set.add(exact);
    const canon = normalizeCanonicalEmail(exact);
    if (canon) set.add(canon);
  };
  add(params.userEmail);
  for (const e of params.savedAccountEmails || []) add(e);
  for (const e of params.sendAsAliases || []) add(e);
  return set;
}

export function isSelfEmailAddress(rawEmail: string, selfSet: Set<string>): boolean {
  const exact = normalizeRawEmail(rawEmail);
  if (!exact) return true;
  if (selfSet.has(exact)) return true;
  const canon = normalizeCanonicalEmail(exact);
  return Boolean(canon && selfSet.has(canon));
}

/**
 * Read-only lookup of Gmail sendAs aliases for the active token.
 * Fails silently so mail reading is never blocked.
 */
export async function fetchSendAsAliasEmails(token: string): Promise<string[]> {
  if (!token) return [];
  const cached = sendAsCacheByToken.get(token);
  if (cached) return cached;

  const existing = sendAsInFlightByToken.get(token);
  if (existing) return existing;

  const req = (async () => {
    try {
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { sendAs?: { sendAsEmail?: string }[] };
      const emails = (data.sendAs || [])
        .map((item) => normalizeRawEmail(item?.sendAsEmail))
        .filter(Boolean);
      sendAsCacheByToken.set(token, emails);
      return emails;
    } catch {
      return [];
    } finally {
      sendAsInFlightByToken.delete(token);
    }
  })();

  sendAsInFlightByToken.set(token, req);
  return req;
}

function normalizeCompareText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,;:'"`()\[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeCompare(raw?: string | null): string[] {
  const norm = normalizeCompareText(raw);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

function isBareEmailOrLocalPart(rawName: string, email: string): boolean {
  const cleaned = rawName.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!cleaned) return true;
  const lower = cleaned.toLowerCase();
  if (GENERIC_PLACEHOLDER_NAMES.has(lower)) return true;
  const cleanEmail = normalizeRawEmail(email);
  if (!cleanEmail) return false;
  if (lower === cleanEmail) return true;
  if (lower.includes('@')) return true;
  const local = cleanEmail.split('@')[0];
  if (lower === local) return true;
  // E.g. "mario.rossi" or "mario_rossi" exact match to email local part
  if (lower.replace(/[._-]+/g, '.') === local.replace(/[._-]+/g, '.')) {
    return true;
  }
  return false;
}

function cleanDisplayName(rawName: string | undefined, email: string): string {
  if (!rawName) return '';
  let cleaned = rawName.trim().replace(/^["']+|["']+$/g, '').trim();
  cleaned = cleaned.replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (isBareEmailOrLocalPart(cleaned, email)) return '';
  return cleaned;
}

function isNoiseOrgSegment(seg: string): boolean {
  const norm = normalizeCompareText(seg);
  if (!norm || norm.length < 2) return true;
  if (norm === 'via' || norm.startsWith('via ')) return true;
  if (norm === 'esterno' || norm === 'external' || norm === 'guest') return true;
  if (norm === 'google docs' || norm === 'google drive' || norm === 'google sheets') return true;
  return false;
}

/**
 * Extracts clean person name, given/family parts, and (when strongly signaled)
 * organization name from an email header display name.
 */
export function parseDisplayAndOrg(
  rawDisplayName: string,
  email: string
): {
  displayName: string;
  givenName: string;
  familyName: string;
  organization: string;
} {
  const cleaned = cleanDisplayName(rawDisplayName, email);
  if (!cleaned) {
    return { displayName: '', givenName: '', familyName: '', organization: '' };
  }

  let personName = cleaned;
  let organization = '';

  // Pattern 1: "Mario Rossi (ACME s.r.l.)"
  const parenMatch = cleaned.match(/^(.+?)\s*\(([^()]{2,80})\)\s*$/);
  if (parenMatch) {
    const left = parenMatch[1].trim();
    const right = parenMatch[2].trim();
    if (!isBareEmailOrLocalPart(left, email) && !isNoiseOrgSegment(right)) {
      personName = left;
      organization = right;
    }
  } else {
    // Pattern 2: "Mario Rossi - ACME s.r.l." or "Mario Rossi | ACME"
    const sepMatch = cleaned.match(/^(.+?)\s+(?:[-–—|])\s+(.{2,80})$/);
    if (sepMatch) {
      const left = sepMatch[1].trim();
      const right = sepMatch[2].trim();
      if (!isBareEmailOrLocalPart(left, email) && !isNoiseOrgSegment(right)) {
        personName = left;
        organization = right;
      }
    }
  }

  // Pattern 3: Standalone company name (e.g. "ITCO s.r.l." or "Spina Group S.p.A.")
  if (!organization && COMPANY_SUFFIX_RE.test(personName)) {
    organization = personName;
  }

  // Split "Cognome, Nome" or "Nome Cognome"
  let givenName = '';
  let familyName = '';
  if (organization && organization === personName) {
    // Pure company sender: keep displayName & organization, avoid fake first/last split
    givenName = personName;
    familyName = '';
  } else if (/^[^,]+,\s*[^,]+$/.test(personName)) {
    const [last, first] = personName.split(',').map((s) => s.trim());
    givenName = first;
    familyName = last;
    personName = `${first} ${last}`.trim();
  } else {
    const parts = personName.split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      givenName = parts[0];
      familyName = '';
    } else if (parts.length >= 2) {
      givenName = parts[0];
      familyName = parts.slice(1).join(' ');
    }
  }

  return {
    displayName: personName.trim(),
    givenName: givenName.trim(),
    familyName: familyName.trim(),
    organization: organization.trim(),
  };
}

function getContactEffectiveName(c: WorkspaceContact): string {
  const raw =
    (c.name || '').trim() ||
    [c.givenName, c.familyName].filter(Boolean).join(' ').trim();
  return cleanDisplayName(raw, c.email || '');
}

function isTokenSubset(shorter: string[], longer: string[]): boolean {
  if (shorter.length === 0 || shorter.length >= longer.length) return false;
  const longerSet = new Set(longer);
  return shorter.every((tok) => longerSet.has(tok));
}

function areSameTokenSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((tok, idx) => tok === sortedB[idx]);
}

function pickRicherName(current: string, candidate: string, email: string): string {
  const curClean = cleanDisplayName(current, email);
  const candClean = cleanDisplayName(candidate, email);
  if (!candClean) return curClean;
  if (!curClean) return candClean;
  const curTokens = tokenizeCompare(curClean);
  const candTokens = tokenizeCompare(candClean);
  if (candTokens.length > curTokens.length) return candClean;
  if (candTokens.length === curTokens.length && candClean.length > curClean.length) {
    return candClean;
  }
  return curClean;
}

/**
 * Extracts all unique non-self participants from from/to/cc/bcc headers.
 */
export function extractEmailParticipants(
  msg: DetectableMessageLike,
  selfSet: Set<string>
): DetectedParticipant[] {
  const byEmail = new Map<string, DetectedParticipant>();

  const addCandidate = (rawEmail: string, rawName: string, role: ParticipantRole) => {
    const email = normalizeRawEmail(rawEmail);
    if (!email) return;
    if (isSelfEmailAddress(email, selfSet)) return;

    const cleanName = cleanDisplayName(rawName, email);
    const existing = byEmail.get(email);
    if (!existing) {
      byEmail.set(email, {
        email,
        displayName: cleanName,
        roles: [role],
      });
    } else {
      if (!existing.roles.includes(role)) {
        existing.roles.push(role);
      }
      existing.displayName = pickRicherName(existing.displayName, cleanName, email);
    }
  };

  const ingestHeader = (rawHeader: string | undefined, role: ParticipantRole) => {
    if (!rawHeader || !rawHeader.trim()) return;
    for (const token of splitEmailHeaderList(rawHeader)) {
      const parsed = parseEmailAddress(token);
      if (!parsed.email) continue;
      addCandidate(parsed.email, parsed.name, role);
    }
  };

  if (msg.from && msg.from.trim()) {
    ingestHeader(msg.from, 'from');
  }
  if (msg.fromEmail && msg.fromEmail.trim()) {
    addCandidate(msg.fromEmail, msg.fromName || '', 'from');
  }
  ingestHeader(msg.to, 'to');
  ingestHeader(msg.cc, 'cc');
  ingestHeader(msg.bcc, 'bcc');

  return Array.from(byEmail.values());
}

/**
 * Computes meaningful differences between a stored contact (personal or directory)
 * and the information parsed from an email header.
 * Never flags downgrades (e.g. shorter name or bare email/local-part).
 */
export function computeContactDiffs(
  existing: WorkspaceContact,
  parsed: {
    displayName: string;
    givenName: string;
    familyName: string;
    organization: string;
  },
  email: string
): ContactDiffField[] {
  const diffs: ContactDiffField[] = [];
  const currentName = getContactEffectiveName(existing);
  const currentGiven = cleanDisplayName(existing.givenName || '', email);
  const currentFamily = cleanDisplayName(existing.familyName || '', email);
  const currentOrg = (existing.organization || '').trim();

  const sugName = parsed.displayName;
  const sugGiven = parsed.givenName;
  const sugFamily = parsed.familyName;
  const sugOrg = parsed.organization;

  const isPureCompanySignal = Boolean(sugOrg && sugOrg === sugName);

  // Name comparison (skip when email only gave a pure company name and contact already has a human name)
  if (sugName && !(isPureCompanySignal && currentName && !COMPANY_SUFFIX_RE.test(currentName))) {
    const curNorm = normalizeCompareText(currentName);
    const sugNorm = normalizeCompareText(sugName);
    const curTokens = tokenizeCompare(currentName);
    const sugTokens = tokenizeCompare(sugName);

    if (!curNorm) {
      diffs.push({
        field: 'name',
        label: 'Nome',
        currentValue: '',
        suggestedValue: sugName,
      });
    } else if (
      curNorm !== sugNorm &&
      !areSameTokenSet(curTokens, sugTokens) &&
      !isTokenSubset(sugTokens, curTokens)
    ) {
      // Distinguish givenName-only vs familyName-only vs full display name change
      const curGivenNorm = normalizeCompareText(currentGiven);
      const curFamilyNorm = normalizeCompareText(currentFamily);
      const sugGivenNorm = normalizeCompareText(sugGiven);
      const sugFamilyNorm = normalizeCompareText(sugFamily);

      if (curGivenNorm && curFamilyNorm && sugGivenNorm && sugFamilyNorm) {
        if (curGivenNorm !== sugGivenNorm && curFamilyNorm === sugFamilyNorm) {
          diffs.push({
            field: 'givenName',
            label: 'Nome',
            currentValue: currentGiven,
            suggestedValue: sugGiven,
          });
        } else if (curGivenNorm === sugGivenNorm && curFamilyNorm !== sugFamilyNorm) {
          diffs.push({
            field: 'familyName',
            label: 'Cognome',
            currentValue: currentFamily,
            suggestedValue: sugFamily,
          });
        } else {
          diffs.push({
            field: 'name',
            label: 'Nome',
            currentValue: currentName,
            suggestedValue: sugName,
          });
        }
      } else {
        diffs.push({
          field: 'name',
          label: 'Nome',
          currentValue: currentName,
          suggestedValue: sugName,
        });
      }
    }
  }

  // Organization comparison (only when strongly signaled by the email header)
  if (sugOrg) {
    const curOrgNorm = normalizeCompareText(currentOrg);
    const sugOrgNorm = normalizeCompareText(sugOrg);
    if (!curOrgNorm || curOrgNorm !== sugOrgNorm) {
      diffs.push({
        field: 'organization',
        label: 'Azienda',
        currentValue: currentOrg,
        suggestedValue: sugOrg,
      });
    }
  }

  return diffs;
}

export function buildCanonicalContactIndex(
  contacts: WorkspaceContact[]
): Map<string, WorkspaceContact> {
  const map = new Map<string, WorkspaceContact>();
  for (const c of contacts) {
    const allEmails = getContactEmails(c);
    for (const rawEmail of allEmails) {
      const exact = normalizeRawEmail(rawEmail);
      const canon = normalizeCanonicalEmail(rawEmail);
      for (const key of [exact, canon]) {
        if (!key) continue;
        const prev = map.get(key);
        if (!prev || (prev.source !== 'personal' && c.source === 'personal')) {
          map.set(key, c);
        }
      }
    }
  }
  return map;
}

export function detectContactProposalForParticipant(
  participant: DetectedParticipant,
  contactIndex: Map<string, WorkspaceContact>
): DetectedContactProposal {
  const exact = normalizeRawEmail(participant.email);
  const canon = normalizeCanonicalEmail(participant.email);
  const matched =
    (exact ? contactIndex.get(exact) : undefined) ||
    (canon ? contactIndex.get(canon) : undefined) ||
    null;

  const parsed = parseDisplayAndOrg(participant.displayName, participant.email);

  if (!matched) {
    return {
      email: exact || participant.email.toLowerCase(),
      roles: participant.roles,
      status: 'new',
      matchedContact: null,
      suggestedDisplayName: parsed.displayName,
      suggestedGivenName: parsed.givenName,
      suggestedFamilyName: parsed.familyName,
      suggestedOrganization: parsed.organization,
      diffs: [],
    };
  }

  const diffs = computeContactDiffs(matched, parsed, participant.email);
  return {
    email: exact || participant.email.toLowerCase(),
    roles: participant.roles,
    status: diffs.length > 0 ? 'update' : 'aligned',
    matchedContact: matched,
    suggestedDisplayName: parsed.displayName,
    suggestedGivenName: parsed.givenName,
    suggestedFamilyName: parsed.familyName,
    suggestedOrganization: parsed.organization,
    diffs,
  };
}

export function detectContactProposalsForMessage(
  msg: DetectableMessageLike,
  selfSet: Set<string>,
  contactIndex: Map<string, WorkspaceContact>
): DetectedContactProposal[] {
  const participants = extractEmailParticipants(msg, selfSet);
  return participants.map((p) => detectContactProposalForParticipant(p, contactIndex));
}

export function formatDiffSummary(diffs: ContactDiffField[]): string {
  return diffs
    .map((d) => `${d.label}: ${d.currentValue || '—'} → ${d.suggestedValue}`)
    .join(' · ');
}
