export interface ZenoReleaseInfo {
  appName: string;
  version: string;
  updatedAtIso: string;
  changes: string[];
  credits: string;
}

export const ZENO_RELEASE_INFO: ZenoReleaseInfo = {
  appName: 'Zeno Mail',
  version: '2.5.4',
  updatedAtIso: '2027-01-02T09:40:00.000Z',
  changes: [
    'v2.5.4: introdotta la funzione di disegno inline nella composizione email e aggiornata la sezione Contatti con ultime email scambiate e Contesto relazionale (documenti/allegati con azioni Download, Drive, Drive & Converti per non-PDF e anteprima diretta dei PDF, oltre a progetti, note, attività, follow-up e appuntamenti consultabili in popup senza perdere selezione, ricerca o filtri).',
    'PeopleView: idratazione locale resiliente degli allegati in Contesto conversazione (findThreadInLocalMailCache + fetch on-demand limitato sulla conversazione selezionata) e spunte azzurre coerenti sull\'ultimo messaggio inviato.',
    'MailView: invalidazione immediata delle categorie secondarie su avanzamento historyId per azzerare il ritardo di circa 1 minuto sui contatori non letti.',
    'Avatar account: risoluzione multi-sorgente con recupero live del profilo (people/me e userinfo), filtro delle sagome predefinite Google e protezione da sovrascrittura in workspaceAuth.ts.',
    'Composizione email: editor schizzi e annotazioni inline (EmailSketchModal.tsx + ComposeModal.tsx) con supporto penna/gomma/touch/Apple Pencil ed esportazione PNG (con fallback WebP).',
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
