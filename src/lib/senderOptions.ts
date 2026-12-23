import {
  splitEmailHeaderList,
  type GmailSendAsAlias,
} from './gmailApi';
import {
  normalizeCanonicalEmail,
  normalizeRawEmail,
} from './contactDetection';
import type { SavedWorkspaceAccount } from './workspaceAuth';

export type SenderOptionSource = 'primary' | 'sendAs' | 'savedAccount' | 'preference';

export interface SenderOption {
  email: string;
  displayName: string;
  source: SenderOptionSource;
  isPrimary: boolean;
  isDefault?: boolean;
  isVerified: boolean;
}

export interface BuildSenderOptionsParams {
  userEmail?: string;
  userName?: string;
  sendAsAliases?: GmailSendAsAlias[];
  savedAccounts?: SavedWorkspaceAccount[];
  extraEmails?: string[];
}

const SOURCE_PRIORITY: Record<SenderOptionSource, number> = {
  primary: 4,
  sendAs: 3,
  savedAccount: 2,
  preference: 1,
};

/**
 * Builds a deduplicated, normalized list of sender ("Da") options combining:
 * - primary account
 * - authorized Gmail sendAs aliases (skipping pending/unverified aliases)
 * - secondary addresses already cached in savedAccounts / extra preferences
 */
export function buildSenderOptions(params: BuildSenderOptionsParams): SenderOption[] {
  const map = new Map<string, SenderOption>();
  const primaryEmail = normalizeRawEmail(params.userEmail);

  const upsert = (candidate: SenderOption) => {
    const email = normalizeRawEmail(candidate.email);
    if (!email) return;
    const existing = map.get(email);
    if (!existing) {
      map.set(email, {
        ...candidate,
        email,
        displayName: candidate.displayName.trim(),
      });
      return;
    }

    const keepNewSource = SOURCE_PRIORITY[candidate.source] > SOURCE_PRIORITY[existing.source];
    map.set(email, {
      email,
      displayName: candidate.displayName.trim() || existing.displayName,
      source: keepNewSource ? candidate.source : existing.source,
      isPrimary: existing.isPrimary || candidate.isPrimary,
      isDefault: existing.isDefault || candidate.isDefault,
      isVerified: existing.isVerified || candidate.isVerified,
    });
  };

  if (primaryEmail) {
    upsert({
      email: primaryEmail,
      displayName: (params.userName || '').trim(),
      source: 'primary',
      isPrimary: true,
      isVerified: true,
    });
  }

  for (const alias of params.sendAsAliases || []) {
    const status = (alias.verificationStatus || '').toLowerCase();
    if (status === 'pending') continue;
    const email = normalizeRawEmail(alias.sendAsEmail);
    if (!email) continue;
    const isPrimary = Boolean(alias.isPrimary) || (primaryEmail !== '' && email === primaryEmail);
    upsert({
      email,
      displayName: (alias.displayName || '').trim(),
      source: isPrimary ? 'primary' : 'sendAs',
      isPrimary,
      isDefault: Boolean(alias.isDefault),
      isVerified: true,
    });
  }

  for (const acc of params.savedAccounts || []) {
    const email = normalizeRawEmail(acc.email);
    if (!email) continue;
    const isPrimary = primaryEmail !== '' && email === primaryEmail;
    upsert({
      email,
      displayName: (acc.displayName || '').trim(),
      source: isPrimary ? 'primary' : 'savedAccount',
      isPrimary,
      isVerified: isPrimary,
    });
  }

  for (const raw of params.extraEmails || []) {
    const email = normalizeRawEmail(raw);
    if (!email) continue;
    const isPrimary = primaryEmail !== '' && email === primaryEmail;
    upsert({
      email,
      displayName: '',
      source: isPrimary ? 'primary' : 'preference',
      isPrimary,
      isVerified: isPrimary,
    });
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
    if (Boolean(a.isDefault) !== Boolean(b.isDefault)) return a.isDefault ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

export function formatSenderOptionLabel(option: SenderOption): string {
  const base =
    option.displayName &&
    option.displayName.toLowerCase() !== option.email.toLowerCase()
      ? `${option.displayName} <${option.email}>`
      : option.email;
  if (option.isPrimary) return `${base} (principale)`;
  if (option.source === 'sendAs') return `${base} (alias)`;
  if (option.source === 'savedAccount') return `${base} (account salvato)`;
  return base;
}

export function findMatchingSenderOption(
  rawEmail: string | undefined | null,
  senderOptions: SenderOption[],
  options?: { verifiedOnly?: boolean }
): SenderOption | null {
  const exact = normalizeRawEmail(rawEmail);
  if (!exact) return null;
  const canon = normalizeCanonicalEmail(exact);
  const pool = options?.verifiedOnly
    ? senderOptions.filter((o) => o.isVerified)
    : senderOptions;

  const exactMatch = pool.find((o) => o.email === exact);
  if (exactMatch) return exactMatch;
  if (canon) {
    const canonMatch = pool.find((o) => normalizeCanonicalEmail(o.email) === canon);
    if (canonMatch) return canonMatch;
  }
  return null;
}

export function resolvePrimarySenderOption(
  senderOptions: SenderOption[],
  fallbackUserEmail?: string,
  fallbackUserName?: string
): SenderOption | null {
  const primary = senderOptions.find((o) => o.isPrimary);
  if (primary) return primary;
  const fallback = normalizeRawEmail(fallbackUserEmail);
  if (fallback) {
    return (
      findMatchingSenderOption(fallback, senderOptions) || {
        email: fallback,
        displayName: (fallbackUserName || '').trim(),
        source: 'primary',
        isPrimary: true,
        isVerified: true,
      }
    );
  }
  return senderOptions[0] || null;
}

/**
 * Selects the sender ("Da") to preselect when replying / replying-all:
 * prefers the verified alias/address the original message was addressed to (To > Cc > Bcc,
 * or From when replying to a SENT message), otherwise falls back to the primary account.
 */
export function resolvePreferredReplySender(params: {
  fromEmail?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  isSentBySelf?: boolean;
  senderOptions: SenderOption[];
  userEmail?: string;
  userName?: string;
}): SenderOption | null {
  const { senderOptions, userEmail, userName } = params;
  const fallback = resolvePrimarySenderOption(senderOptions, userEmail, userName);
  if (senderOptions.length === 0) return fallback;

  const extractList = (raw?: string) =>
    raw ? splitEmailHeaderList(raw).map((t) => normalizeRawEmail(t)).filter(Boolean) : [];

  const candidateGroups: string[][] = params.isSentBySelf
    ? [
        params.fromEmail ? [normalizeRawEmail(params.fromEmail)].filter(Boolean) : [],
        extractList(params.to),
        extractList(params.cc),
        extractList(params.bcc),
      ]
    : [
        extractList(params.to),
        extractList(params.cc),
        extractList(params.bcc),
      ];

  // Prioritize enabled/verified senders (primary & authorized sendAs aliases)
  for (const group of candidateGroups) {
    for (const addr of group) {
      const match = findMatchingSenderOption(addr, senderOptions, { verifiedOnly: true });
      if (match) return match;
    }
  }

  return fallback;
}
