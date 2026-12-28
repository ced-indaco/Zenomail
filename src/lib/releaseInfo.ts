export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.4.3',
  updatedAtIso: '2026-12-28T12:58:19.000Z',
  changes: [
    'Calendario: salvataggio persistente per account della selezione dei calendari aggiuntivi e delle preferenze di vista (vista griglia, vista mobile, weekend, fascia 08–18 / 00–24), mantenendo il calendario Festività sempre attivo in grigio.',
    'Lista email: rimosso il pallino blu come segnale principale per le email non lette, oggetto in grassetto leggermente più grande (+0,5 pt) e contrasto netto tra righe non lette e lette sia in tema chiaro sia in tema scuro.',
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
