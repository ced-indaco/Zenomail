export interface EmojiCategory {
  label: string;
  emojis: string[];
}

export const CHAT_EMOJI_GROUPS: EmojiCategory[] = [
  {
    label: 'Frequenti & Reazioni',
    emojis: ['👍', '👏', '🙏', '✅', '🎉', '🔥', '❤️', '💯', '👌', '🤝', '⭐', '🚀'],
  },
  {
    label: 'Espressioni',
    emojis: ['😊', '😄', '😁', '😅', '😉', '🤔', '😮', '🥳', '😎', '🙌', '🤩', '😇'],
  },
  {
    label: 'Ufficio & Lavoro',
    emojis: ['📄', '📎', '📧', '📅', '📞', '💼', '☕', '⏰', '💡', '📊', '📌', '🔍'],
  },
];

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
