export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.4.1',
  updatedAtIso: '2026-12-27T19:53:09.000Z',
  changes: [
    'Calendario impostato di default su Settimana lavorativa (Lunedì–Venerdì, fascia 08:00–18:00), con cambio vista manuale invariato, indicatori per eventi fuori fascia e toggle 00–24.',
    'Nuova griglia oraria stile Google Calendar con righe da 30 minuti, separatori distinti tra ora intera e mezzora ed etichette numeriche 08–18.',
    'Drag & drop diretto degli appuntamenti tra orari (snap a 30 minuti) e giorni, con anteprima visiva, aggiornamento su Google Calendar e rollback automatico in caso di errore.',
    'Sezione Info posizionata direttamente sotto WhatsApp nella navigazione principale.',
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
