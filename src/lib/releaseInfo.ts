export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.4.0',
  updatedAtIso: '2026-12-27T13:52:45.000Z',
  changes: [
    'Cambio scheda Gmail più rapido con cache locale immediata (stale-while-revalidate) e prefetch discreto delle categorie adiacenti.',
    'People View aggiornata: anteprime di almeno 2 righe prive di saluti vuoti, maggiore contrasto tra email inviate e ricevute, separatori di data, badge PEC/allegati e comandi Espandi tutto / Focus.',
    'Suggerimento Progetti più preciso: esclusione di domini interni e provider generici, soglia minima multi-segnale e proposta discreta per la creazione di nuovi cicli operativi.',
    'Menu della toolbar renderizzati sopra tutti i pannelli (portal fissi con clamp ai bordi dello schermo).',
    'Nuova sezione Info con dettagli dell’ultima release, stato installazione PWA e crediti.',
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
