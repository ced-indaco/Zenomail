export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.5.0',
  updatedAtIso: '2026-12-28T15:40:00.000Z',
  changes: [
    'Mail: evidenza della riga selezionata ben distinta dalle email non lette, con selettore compatto personalizzabile (Bordo accento, Cornice, Sfondo neutro, Sottile) salvato localmente per account.',
    'Calendario: risolto l’errore "Required" in modifica/salvataggio evento normalizzando date, orari, calendarId, partecipanti e rimuovendo campi null superflui dal PATCH.',
    'Progetti: aggiunto caricamento file dal PC locale su Google Drive nella scheda File con opzione esplicita di conversione nei formati Google (Docs, Fogli, Slide), disattivata di default per mantenere il file originale.',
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
