export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.5.2',
  updatedAtIso: '2026-12-30T09:51:00.000Z',
  changes: [
    'Calendar / La mia giornata: selezione dei calendari attivi sincronizzata in tempo reale tramite zeno_cal_state_v1:<account>.selectedCalIds, con layer Festività sempre attivo, filtro compatto in Agenda di oggi e fetch incrementale solo dei calendari mancanti.',
    'Mail: badge/icone compatte del tipo allegato (PDF, DOCX, XLSX, DXF, IMG, archivi, ecc.) con deduplica e contatore +N sulla riga email, senza chiamate di rete extra.',
    'Mail: mittente e oggetto delle email nuove/non lette in MAIUSCOLO con tracking leggibile, mantenendo dimensioni, grassetto e colori del tema attivo.',
    'Mail: aggiunta la 5ª opzione "Effetto 3D" nel selettore Sel: per la riga selezionata (persistita localmente per account e leggibile anche sulle non lette).',
    'Mail: ricerca locale/istantanea potenziata con normalizzazione minuscole/accenti, token multipli e corrispondenza su mittente, destinatari, oggetto, snippet, nomi allegati, tag e progetti.',
  ],
  credits: 'Applicazione ideata e sviluppata da Francesco Balboni',
};

export function getReleaseVersion(version?: string | null): string {
  const clean = (version || '').trim();
  return clean || 'N/D';
}

export function formatReleaseDateIt(iso?: string | null): string {
  if (!iso || !iso.trim()) return 'Data non disponibile';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Data non disponibile';
  try {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    const hours = String(parsed.getHours()).padStart(2, '0');
    const minutes = String(parsed.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return parsed.toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
