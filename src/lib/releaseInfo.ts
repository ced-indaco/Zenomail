export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.4.4',
  updatedAtIso: '2026-12-28T14:35:00.000Z',
  changes: [
    'Vista Gmail: aggiunti badge compatti con il conteggio delle email non lette sui tab Principale, Promozioni, Social, Aggiornamenti e Forum (nascosto a 0, limite 99+), calcolati dai soli dati già caricati/in cache senza nuove richieste di rete.',
    'Assistenza: distinzione chiara tra Nuovo ticket (non ancora letto/preso in carico) e Risposta utente / nuova risposta su ticket esistenti tramite badge dedicati, bordi laterali e conteggio non letti locale rispetto all’ultimo stato visto, mantenendo coerenti i filtri Tutti, Nuovi, In corso e Chiusi.',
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
