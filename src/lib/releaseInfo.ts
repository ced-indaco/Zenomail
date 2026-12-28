export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.4.2',
  updatedAtIso: '2026-12-28T08:49:00.000Z',
  changes: [
    'Calendario: colorazione piena degli eventi con calcolo automatico del contrasto WCAG (testo chiaro/scuro in base alla luminanza del colore) su griglia, riga Tutto il giorno, bande fuori fascia e viste Mese/Agenda.',
    'Effetto tridimensionale leggero sulle card degli eventi (gradiente verticale, highlight superiore, bordo coerente e ombra morbida) senza appesantire il drag & drop.',
    'Calendario Festività sempre attivo e non disattivabile dalla vista principale, con palette grigia dedicata e badge coerenti.',
    'Campitura uniforme in grigio sulla fascia 09:00–18:00 nei giorni festivi, posizionata sotto gli eventi per mantenerli sempre ben leggibili.',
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
