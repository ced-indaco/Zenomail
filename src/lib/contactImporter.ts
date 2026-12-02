import { parseEmailAddress } from './gmailApi';
import { parsePstBuffer, PstFolderNode } from './pstReader';
import { listSavedPstArchives, loadSavedPstArchive } from './pstStorage';

export interface ImportableContact {
  id: string;
  givenName: string;
  familyName: string;
  email: string;
  phone: string;
  organization: string;
  jobTitle: string;
  sourceLabel: string;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function splitFullName(fullName: string): { givenName: string; familyName: string } {
  const clean = fullName.trim();
  if (!clean) return { givenName: '', familyName: '' };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { givenName: parts[0], familyName: '' };
  return {
    givenName: parts[0],
    familyName: parts.slice(1).join(' '),
  };
}

export function parseCsvContacts(rawText: string): ImportableContact[] {
  const text = rawText.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const commaCount = (headerLine.match(/,/g) || []).length;
  const semiCount = (headerLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const headers = splitCsvLine(headerLine, delimiter).map((h) => h.toLowerCase());

  const findCol = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const idxGiven = findCol(['first name', 'given name', 'nome']);
  const idxFamily = findCol(['last name', 'family name', 'cognome']);
  const idxFull = findCol(['name', 'display name', 'nome completo', 'nominativo']);
  const idxEmail = findCol([
    'e-mail address',
    'email',
    'e-mail',
    'indirizzo di posta elettronica',
    'mail',
  ]);
  const idxPhone = findCol([
    'mobile phone',
    'business phone',
    'home phone',
    'phone',
    'telefono',
    'cellulare',
  ]);
  const idxOrg = findCol(['company', 'organization', 'società', 'azienda', 'ditta']);
  const idxTitle = findCol(['job title', 'title', 'ruolo', 'qualifica']);

  const parsed: ImportableContact[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const email = (idxEmail >= 0 ? cols[idxEmail] : '')?.trim() || '';
    let givenName = (idxGiven >= 0 ? cols[idxGiven] : '')?.trim() || '';
    let familyName = (idxFamily >= 0 ? cols[idxFamily] : '')?.trim() || '';
    const fullName = (idxFull >= 0 ? cols[idxFull] : '')?.trim() || '';

    if (!givenName && !familyName && fullName) {
      const split = splitFullName(fullName);
      givenName = split.givenName;
      familyName = split.familyName;
    }

    if (!givenName && !familyName && !email) continue;
    if (!givenName && email) {
      givenName = email.split('@')[0];
    }

    parsed.push({
      id: `csv_${i}_${email || givenName}`,
      givenName,
      familyName,
      email,
      phone: (idxPhone >= 0 ? cols[idxPhone] : '')?.trim() || '',
      organization: (idxOrg >= 0 ? cols[idxOrg] : '')?.trim() || '',
      jobTitle: (idxTitle >= 0 ? cols[idxTitle] : '')?.trim() || '',
      sourceLabel: 'File CSV',
    });
  }

  return parsed;
}

export function parseVcfContacts(rawText: string): ImportableContact[] {
  // Unfold folded vCard lines (CRLF + space/tab)
  const unfolded = rawText.replace(/\r?\n[ \t]/g, '');
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const parsed: ImportableContact[] = [];

  cards.forEach((card, idx) => {
    const lines = card.split(/\r?\n/);
    let givenName = '';
    let familyName = '';
    let fn = '';
    let email = '';
    let phone = '';
    let organization = '';
    let jobTitle = '';

    for (const rawLine of lines) {
      const colonIdx = rawLine.indexOf(':');
      if (colonIdx === -1) continue;
      const key = rawLine.slice(0, colonIdx).toUpperCase();
      const val = rawLine.slice(colonIdx + 1).trim();
      if (!val) continue;

      if (key === 'N' || key.startsWith('N;')) {
        const parts = val.split(';');
        familyName = (parts[0] || '').trim();
        givenName = (parts[1] || '').trim();
      } else if (key === 'FN' || key.startsWith('FN;')) {
        fn = val;
      } else if ((key === 'EMAIL' || key.startsWith('EMAIL;')) && !email) {
        email = val;
      } else if ((key === 'TEL' || key.startsWith('TEL;')) && !phone) {
        phone = val;
      } else if (key === 'ORG' || key.startsWith('ORG;')) {
        organization = val.replace(/;+$/, '').replace(/;/g, ' ');
      } else if (key === 'TITLE' || key.startsWith('TITLE;')) {
        jobTitle = val;
      }
    }

    if (!givenName && !familyName && fn) {
      const split = splitFullName(fn);
      givenName = split.givenName;
      familyName = split.familyName;
    }

    if (!givenName && !familyName && !email) return;
    if (!givenName && email) givenName = email.split('@')[0];

    parsed.push({
      id: `vcf_${idx}_${email || givenName}`,
      givenName,
      familyName,
      email,
      phone,
      organization,
      jobTitle,
      sourceLabel: 'File vCard (.vcf)',
    });
  });

  return parsed;
}

export async function extractContactsFromSavedPstArchives(): Promise<ImportableContact[]> {
  const metas = await listSavedPstArchives();
  if (metas.length === 0) return [];

  const byEmail = new Map<string, ImportableContact>();

  const collectFolder = (folder: PstFolderNode, archiveName: string) => {
    for (const msg of folder.emails) {
      const addCandidate = (rawName: string, rawEmail: string) => {
        const cleanEmail = rawEmail.trim().toLowerCase();
        if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('.local')) return;
        const cleanName = rawName.trim().replace(/^["']|["']$/g, '');
        const existing = byEmail.get(cleanEmail);
        if (!existing || (existing.givenName === cleanEmail.split('@')[0] && cleanName)) {
          const split =
            cleanName && cleanName.toLowerCase() !== cleanEmail
              ? splitFullName(cleanName)
              : { givenName: cleanEmail.split('@')[0], familyName: '' };
          byEmail.set(cleanEmail, {
            id: `pst_${cleanEmail}`,
            givenName: split.givenName,
            familyName: split.familyName,
            email: cleanEmail,
            phone: '',
            organization: '',
            jobTitle: '',
            sourceLabel: `PST (${archiveName})`,
          });
        }
      };

      if (msg.senderEmail) {
        addCandidate(msg.senderName, msg.senderEmail);
      }

      for (const rawList of [msg.displayTo, msg.displayCc]) {
        if (!rawList) continue;
        for (const token of rawList.split(/[;,]/)) {
          const parsed = parseEmailAddress(token.trim());
          if (parsed.email && parsed.email.includes('@')) {
            addCandidate(parsed.name, parsed.email);
          }
        }
      }
    }

    for (const sub of folder.subfolders) {
      collectFolder(sub, archiveName);
    }
  };

  for (const meta of metas) {
    try {
      const rec = await loadSavedPstArchive(meta.id);
      if (!rec) continue;
      const parsed = await parsePstBuffer(rec.buffer, rec.filename, rec.sizeBytes);
      collectFolder(parsed.rootFolder, meta.filename);
    } catch {
      // skip corrupted archive
    }
  }

  return Array.from(byEmail.values()).sort((a, b) =>
    `${a.givenName} ${a.familyName}`.localeCompare(`${b.givenName} ${b.familyName}`)
  );
}
