export interface EmojiCategory {
  label: string;
  emojis: string[];
}

export interface EmojiEntry {
  emoji: string;
  keywords: string;
}

export interface EmojiCatalogGroup {
  id: string;
  label: string;
  icon: string;
  items: EmojiEntry[];
}

export const EMOJI_CATALOG: EmojiCatalogGroup[] = [
  {
    id: 'reazioni',
    label: 'Frequenti & Reazioni',
    icon: '👍',
    items: [
      { emoji: '👍', keywords: 'ok pollice su approvo bene yes like' },
      { emoji: '👏', keywords: 'applausi bravo complimenti ottimo' },
      { emoji: '🙏', keywords: 'grazie prego favore mani giunte' },
      { emoji: '✅', keywords: 'fatto completato check ok spunta confermato' },
      { emoji: '🎉', keywords: 'festa auguri celebrazione congratulazioni party' },
      { emoji: '🔥', keywords: 'fuoco top bomba super fantastico' },
      { emoji: '❤️', keywords: 'cuore amore grazie affetto' },
      { emoji: '💯', keywords: 'cento perfetto massimo top' },
      { emoji: '👌', keywords: 'perfetto ok daccordo inteso' },
      { emoji: '🤝', keywords: 'accordo stretta mano collaborazione partnership' },
      { emoji: '⭐', keywords: 'stella preferito importante voto' },
      { emoji: '🚀', keywords: 'razzo lancio partenza veloce forza' },
      { emoji: '💡', keywords: 'idea lampadina spunto suggerimento' },
      { emoji: '👀', keywords: 'occhi guardo controllo vedo attenzione' },
      { emoji: '💪', keywords: 'forza muscolo energia coraggio team' },
      { emoji: '🏆', keywords: 'trofeo vittoria premio migliore' },
    ],
  },
  {
    id: 'faccine',
    label: 'Faccine & Emozioni',
    icon: '😊',
    items: [
      { emoji: '😊', keywords: 'sorriso felice gentile cordiale grazie' },
      { emoji: '😄', keywords: 'risata contento sorriso allegro' },
      { emoji: '😁', keywords: 'sorrisone entusiasmo felice' },
      { emoji: '😅', keywords: 'sudore imbarazzo sollievo haha' },
      { emoji: '😂', keywords: 'ridere lacrime divertente lol hahaha' },
      { emoji: '🤣', keywords: 'ridere crepapelle rotfl lacrime divertente lol hahaha' },
      { emoji: '😉', keywords: 'occhiolino intesa simpatico' },
      { emoji: '🙂', keywords: 'sorriso leggero cordiale' },
      { emoji: '😍', keywords: 'innamorato cuori adoro fantastico' },
      { emoji: '🤩', keywords: 'stelle entusiasta wow meraviglioso' },
      { emoji: '😎', keywords: 'occhiali cool figo rilassato' },
      { emoji: '🤔', keywords: 'pensieroso dubbio rifletto domanda' },
      { emoji: '😮', keywords: 'sorpreso wow stupore' },
      { emoji: '🥳', keywords: 'festa compleanno auguri party' },
      { emoji: '😇', keywords: 'angelo innocente bravo buono' },
      { emoji: '🙌', keywords: 'evviva mani alzate gioia successo' },
      { emoji: '👋', keywords: 'ciao saluto benvenuto arrivederci' },
      { emoji: '🤗', keywords: 'abbraccio affetto benvenuto' },
      { emoji: '😌', keywords: 'sollievo sereno calma' },
      { emoji: '😔', keywords: 'dispiaciuto triste peccato scusa' },
      { emoji: '🙏', keywords: 'scusa favore grazie' },
    ],
  },
  {
    id: 'ufficio',
    label: 'Ufficio & Lavoro',
    icon: '💼',
    items: [
      { emoji: '📄', keywords: 'documento file pagina contratto pdf' },
      { emoji: '📎', keywords: 'graffetta allegato file email' },
      { emoji: '📧', keywords: 'email posta messaggio lettera' },
      { emoji: '📅', keywords: 'calendario data appuntamento riunione scadenza' },
      { emoji: '📞', keywords: 'telefono chiamata numero contatto' },
      { emoji: '💼', keywords: 'lavoro valigetta ufficio business progetto' },
      { emoji: '☕', keywords: 'caffe pausa break colazione' },
      { emoji: '⏰', keywords: 'sveglia orario scadenza promemoria urgente' },
      { emoji: '📊', keywords: 'grafico dati report statistiche analisi' },
      { emoji: '📈', keywords: 'crescita aumento positivo vendite' },
      { emoji: '📌', keywords: 'puntina nota fissato importante' },
      { emoji: '🔍', keywords: 'lente cerca analisi controllo verifica' },
      { emoji: '📝', keywords: 'appunti nota scrivere bozza verbale' },
      { emoji: '📁', keywords: 'cartella archivio drive' },
      { emoji: '💻', keywords: 'computer laptop smart working meet' },
      { emoji: '🔒', keywords: 'lucchetto privato sicurezza password riservato' },
    ],
  },
  {
    id: 'viaggi',
    label: 'Viaggi & Logistica',
    icon: '✈️',
    items: [
      { emoji: '✈️', keywords: 'aereo volo viaggio aeroporto partenza' },
      { emoji: '🚆', keywords: 'treno frecciarossa italo stazione viaggio' },
      { emoji: '🚗', keywords: 'auto macchina spostamento trasferta' },
      { emoji: '🏨', keywords: 'hotel albergo prenotazione camera soggiorno' },
      { emoji: '📍', keywords: 'posizione luogo indirizzo mappa sede' },
      { emoji: '🧳', keywords: 'valigia bagaglio trasferta viaggio' },
      { emoji: '📦', keywords: 'pacco spedizione consegna ordine corriere' },
      { emoji: '🍽️', keywords: 'pranzo cena ristorante tavolo' },
      { emoji: '🥂', keywords: 'brindisi aperitivo evento auguri' },
      { emoji: '☀️', keywords: 'sole estate meteo buongiorno' },
      { emoji: '🌤️', keywords: 'meteo nuvole giorno' },
      { emoji: '🎂', keywords: 'torta compleanno festa auguri' },
    ],
  },
  {
    id: 'simboli',
    label: 'Simboli & Stati',
    icon: '⚡',
    items: [
      { emoji: '❗', keywords: 'attenzione esclamativo urgente importante' },
      { emoji: '❓', keywords: 'domanda dubbio quesito punto interrogativo' },
      { emoji: '⚠️', keywords: 'avviso attenzione allerta pericolo' },
      { emoji: '❌', keywords: 'no errore annullato chiuso rifiutato' },
      { emoji: '⏳', keywords: 'clessidra attesa in corso tempo' },
      { emoji: '🔄', keywords: 'aggiorna sincronizza ripeti ciclo' },
      { emoji: '➡️', keywords: 'freccia avanti prossimo vedi' },
      { emoji: '✨', keywords: 'scintille magia nuovo speciale ai' },
      { emoji: '⚡', keywords: 'fulmine veloce rapido urgente' },
      { emoji: '🟢', keywords: 'verde disponibile attivo ok' },
      { emoji: '🟡', keywords: 'giallo attesa occupato attenzione' },
      { emoji: '🔴', keywords: 'rosso urgente fermo offline' },
      { emoji: '💶', keywords: 'euro soldi fattura pagamento prezzo preventivo' },
      { emoji: '🧾', keywords: 'scontrino ricevuta fattura spesa' },
      { emoji: '🎯', keywords: 'obiettivo target focus centro' },
      { emoji: '🗓️', keywords: 'agenda programma pianificazione' },
    ],
  },
];

export const CHAT_EMOJI_GROUPS: EmojiCategory[] = EMOJI_CATALOG.map((grp) => ({
  label: grp.label,
  emojis: grp.items.map((item) => item.emoji),
}));

const RECENT_EMOJIS_KEY = 'zeno_recent_emojis_v1';
const MAX_RECENT_EMOJIS = 12;

export function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, MAX_RECENT_EMOJIS);
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji: string): string[] {
  const prev = loadRecentEmojis().filter((e) => e !== emoji);
  const next = [emoji, ...prev].slice(0, MAX_RECENT_EMOJIS);
  try {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export interface ChatStickerDef {
  id: string;
  title: string;
  subtitle: string;
  emoji: string;
  bgStart: string;
  bgEnd: string;
  border: string;
  textColor: string;
}

export const CHAT_STICKERS: ChatStickerDef[] = [
  {
    id: 'approvato',
    title: 'Approvato!',
    subtitle: 'Via libera confermato',
    emoji: '✅',
    bgStart: '#ECFDF5',
    bgEnd: '#D1FAE5',
    border: '#10B981',
    textColor: '#065F46',
  },
  {
    id: 'grazie',
    title: 'Grazie mille!',
    subtitle: 'Ottima collaborazione',
    emoji: '🙏',
    bgStart: '#EFF6FF',
    bgEnd: '#DBEAFE',
    border: '#0F6CBD',
    textColor: '#1E3A8A',
  },
  {
    id: 'ottimo',
    title: 'Ottimo lavoro!',
    subtitle: 'Risultato eccellente',
    emoji: '🏆',
    bgStart: '#FFFBEB',
    bgEnd: '#FEF3C7',
    border: '#F59E0B',
    textColor: '#92400E',
  },
  {
    id: 'riunione',
    title: 'In riunione',
    subtitle: 'Rispondo appena esco',
    emoji: '📅',
    bgStart: '#EEF2FF',
    bgEnd: '#E0E7FF',
    border: '#6366F1',
    textColor: '#3730A3',
  },
  {
    id: 'ci-sono',
    title: 'Ci sono!',
    subtitle: 'Disponibile ora',
    emoji: '👋',
    bgStart: '#F0FDFA',
    bgEnd: '#CCFBF1',
    border: '#14B8A6',
    textColor: '#115E59',
  },
  {
    id: 'caffe',
    title: 'Pausa caffè?',
    subtitle: '5 minuti al volo',
    emoji: '☕',
    bgStart: '#FDF4EB',
    bgEnd: '#FDE8D7',
    border: '#C2410C',
    textColor: '#7C2D12',
  },
  {
    id: 'ricevuto',
    title: 'Ricevuto',
    subtitle: 'Preso in carico',
    emoji: '👍',
    bgStart: '#F0F9FF',
    bgEnd: '#E0F2FE',
    border: '#0284C7',
    textColor: '#075985',
  },
  {
    id: 'forza',
    title: 'Avanti così!',
    subtitle: 'Team Gruppo KS',
    emoji: '🚀',
    bgStart: '#FAF5FF',
    bgEnd: '#F3E8FF',
    border: '#9333EA',
    textColor: '#581C87',
  },
];

export async function renderStickerToPngBlob(sticker: ChatStickerDef): Promise<Blob> {
  const width = 420;
  const height = 160;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D non disponibile.');
  }

  // Rounded sticker card with subtle border
  const pad = 8;
  const r = 28;
  const w = width - pad * 2;
  const h = height - pad * 2;

  const grad = ctx.createLinearGradient(pad, pad, width - pad, height - pad);
  grad.addColorStop(0, sticker.bgStart);
  grad.addColorStop(1, sticker.bgEnd);

  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.lineTo(pad + w - r, pad);
  ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
  ctx.lineTo(pad + w, pad + h - r);
  ctx.quadraticCurveTo(pad + w, pad + h, pad + w - r, pad + h);
  ctx.lineTo(pad + r, pad + h);
  ctx.quadraticCurveTo(pad, pad + h, pad, pad + h - r);
  ctx.lineTo(pad, pad + r);
  ctx.quadraticCurveTo(pad, pad, pad + r, pad);
  ctx.closePath();

  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = sticker.border;
  ctx.stroke();

  // Circle badge for emoji
  ctx.beginPath();
  ctx.arc(82, height / 2, 42, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = sticker.border;
  ctx.stroke();

  ctx.font = '46px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sticker.emoji, 82, height / 2 + 3);

  // Title + Subtitle
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = sticker.textColor;
  ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(sticker.title, 145, 76);

  ctx.fillStyle = sticker.textColor;
  ctx.globalAlpha = 0.78;
  ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(sticker.subtitle, 145, 110);
  ctx.globalAlpha = 1;

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Impossibile creare PNG dello sticker.'));
    }, 'image/png');
  });
}
