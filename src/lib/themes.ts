export type ThemeId =
  | 'outlook-classic'
  | 'plastix-ceramix'
  | 'op-zeno'
  | 'mission-control-1975'
  | 'amber-phosphor'
  | 'sap-fiori'
  | 'saas-minimal'
  | 'warm-neutral'
  | 'officina-dark'
  | 'rosso-spm'
  | 'excel-2024'
  | 'apple-minimal'
  | 'blueprint-tecnico'
  | 'material-3'
  | 'windows-11'
  | 'ubuntu-26'
  | 'lcars'
  | 'fallout-pipboy'
  | 'alien-nostromo'
  | 'braun-atelier';

export interface ZenoTheme {
  id: ThemeId;
  name: string;
  description: string;
  isDark: boolean;
  accent: string;
  accentHover: string;
  canvas: string;
  rail: string;
  surface: string;
  elevated: string;
  border: string;
  swatchBg: string;
  swatchRail: string;
  swatchAccent: string;
  monoUI?: boolean;
  uiFont?: string;
  displayFont?: string;
  tactileBrutal?: boolean;
}

export const ZENO_THEMES: ZenoTheme[] = [
  {
    id: 'outlook-classic',
    name: 'Outlook Classico',
    description: 'Blu Microsoft e grigio perla',
    isDark: false,
    accent: '#0F6CBD',
    accentHover: '#0C5AA0',
    canvas: '#F5F7FA',
    rail: '#EEF2F6',
    surface: '#FFFFFF',
    elevated: '#F1F5F9',
    border: '#E2E8F0',
    swatchBg: '#F5F7FA',
    swatchRail: '#EEF2F6',
    swatchAccent: '#0F6CBD',
  },
  {
    id: 'plastix-ceramix',
    name: 'Plastix Ceramix',
    description: 'Ceramica opaca, nero profondo e rosso CMF/Nothing',
    isDark: false,
    accent: '#E11923',
    accentHover: '#C2131C',
    canvas: '#DFE1E6',
    rail: '#D0D3D9',
    surface: '#F4F5F7',
    elevated: '#E6E8ED',
    border: '#272930',
    swatchBg: '#DFE1E6',
    swatchRail: '#111115',
    swatchAccent: '#E11923',
    uiFont: "'Archivo', -apple-system, BlinkMacSystemFont, sans-serif",
    displayFont: "'Chakra Petch', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'op-zeno',
    name: 'OP-Zeno',
    description: 'Cassette Futurism: scocca ABS calda, tasti 3D, arancio sicurezza e Dymo',
    isDark: false,
    accent: '#FF4F00',
    accentHover: '#D94300',
    canvas: '#E2E0D8',
    rail: '#D5D2C8',
    surface: '#F4F3EE',
    elevated: '#E8E6DF',
    border: '#1C1C1A',
    swatchBg: '#E2E0D8',
    swatchRail: '#F4F3EE',
    swatchAccent: '#FF4F00',
    uiFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    displayFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    tactileBrutal: true,
  },
  {
    id: 'mission-control-1975',
    name: 'Mission Control 1975',
    description: 'Console Apollo: alluminio anodizzato, bachelite, ambra e ciano radar',
    isDark: false,
    accent: '#D97706',
    accentHover: '#B45309',
    canvas: '#CFD4D9',
    rail: '#C1C7CD',
    surface: '#ECEEF0',
    elevated: '#DFE3E8',
    border: '#0F172A',
    swatchBg: '#CFD4D9',
    swatchRail: '#ECEEF0',
    swatchAccent: '#D97706',
    uiFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    displayFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    tactileBrutal: true,
  },
  {
    id: 'amber-phosphor',
    name: 'Amber Phosphor',
    description: 'Cyber-Industrial Dark: scocca antracite, tasti tattili e fosforo ambra',
    isDark: true,
    accent: '#F59E0B',
    accentHover: '#D97706',
    canvas: '#18181B',
    rail: '#121215',
    surface: '#222226',
    elevated: '#2B2B31',
    border: '#71717A',
    swatchBg: '#18181B',
    swatchRail: '#222226',
    swatchAccent: '#F59E0B',
    uiFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    displayFont: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    tactileBrutal: true,
  },
  {
    id: 'sap-fiori',
    name: 'SAP Fiori',
    description: 'Horizon Blue aziendale pulito',
    isDark: false,
    accent: '#0070F2',
    accentHover: '#0057C2',
    canvas: '#F5F6F7',
    rail: '#EAECEE',
    surface: '#FFFFFF',
    elevated: '#EFF1F4',
    border: '#D9DFE6',
    swatchBg: '#F5F6F7',
    swatchRail: '#EAECEE',
    swatchAccent: '#0070F2',
  },
  {
    id: 'saas-minimal',
    name: 'SaaS Minimal',
    description: 'Monocromatico grafite essenziale',
    isDark: false,
    accent: '#18181B',
    accentHover: '#27272A',
    canvas: '#FAFAFA',
    rail: '#F4F4F5',
    surface: '#FFFFFF',
    elevated: '#F4F4F5',
    border: '#E4E4E7',
    swatchBg: '#FAFAFA',
    swatchRail: '#F4F4F5',
    swatchAccent: '#18181B',
  },
  {
    id: 'warm-neutral',
    name: 'Warm Neutral',
    description: 'Carta avorio calda e tono caffè',
    isDark: false,
    accent: '#8C5327',
    accentHover: '#70411E',
    canvas: '#F7F4EF',
    rail: '#ECE6DC',
    surface: '#FCFBF8',
    elevated: '#F1ECE3',
    border: '#E3DDD2',
    swatchBg: '#F7F4EF',
    swatchRail: '#ECE6DC',
    swatchAccent: '#8C5327',
  },
  {
    id: 'officina-dark',
    name: 'Officina Dark',
    description: 'Antracite industriale e ambra',
    isDark: true,
    accent: '#F59E0B',
    accentHover: '#D97706',
    canvas: '#121417',
    rail: '#0B0D0F',
    surface: '#1B1F24',
    elevated: '#242A31',
    border: '#2D343D',
    swatchBg: '#121417',
    swatchRail: '#0B0D0F',
    swatchAccent: '#F59E0B',
  },
  {
    id: 'rosso-spm',
    name: 'Rosso SPM',
    description: 'Rosso tecnico su base chiara',
    isDark: false,
    accent: '#C81E1E',
    accentHover: '#A61717',
    canvas: '#F9F6F6',
    rail: '#F1EAEA',
    surface: '#FFFFFF',
    elevated: '#F5EFEF',
    border: '#E7DCDC',
    swatchBg: '#F9F6F6',
    swatchRail: '#F1EAEA',
    swatchAccent: '#C81E1E',
  },
  {
    id: 'excel-2024',
    name: 'Excel 2024',
    description: 'Verde Office e griglie nitide',
    isDark: false,
    accent: '#107C41',
    accentHover: '#0B5E31',
    canvas: '#F3F6F4',
    rail: '#E7EFEA',
    surface: '#FFFFFF',
    elevated: '#ECF3EF',
    border: '#D5E2DA',
    swatchBg: '#F3F6F4',
    swatchRail: '#E7EFEA',
    swatchAccent: '#107C41',
  },
  {
    id: 'apple-minimal',
    name: 'Apple Minimal',
    description: 'macOS Silver e System Blue',
    isDark: false,
    accent: '#007AFF',
    accentHover: '#0062CC',
    canvas: '#F5F5F7',
    rail: '#ECECEE',
    surface: '#FFFFFF',
    elevated: '#F0F0F2',
    border: '#DFDFE4',
    swatchBg: '#F5F5F7',
    swatchRail: '#ECECEE',
    swatchAccent: '#007AFF',
  },
  {
    id: 'blueprint-tecnico',
    name: 'Blueprint Tecnico',
    description: 'Tavola blu ciano da progettazione',
    isDark: true,
    accent: '#38BDF8',
    accentHover: '#0EA5E9',
    canvas: '#0A2246',
    rail: '#071833',
    surface: '#0E2C59',
    elevated: '#14386E',
    border: '#1E4A8A',
    swatchBg: '#0A2246',
    swatchRail: '#071833',
    swatchAccent: '#38BDF8',
    monoUI: true,
  },
  {
    id: 'material-3',
    name: 'Google Material Design 3',
    description: 'Tonalità Google Workspace Material You',
    isDark: false,
    accent: '#0B57D0',
    accentHover: '#0842A0',
    canvas: '#F0F4F9',
    rail: '#E3E9F2',
    surface: '#FFFFFF',
    elevated: '#E9EEF6',
    border: '#D3DCE8',
    swatchBg: '#F0F4F9',
    swatchRail: '#E3E9F2',
    swatchAccent: '#0B57D0',
  },
  {
    id: 'windows-11',
    name: 'Windows 11',
    description: 'Fluent Mica chiaro e blu accento',
    isDark: false,
    accent: '#0067C0',
    accentHover: '#005299',
    canvas: '#F3F3F3',
    rail: '#EAEAEA',
    surface: '#FFFFFF',
    elevated: '#F0F0F0',
    border: '#E0E0E0',
    swatchBg: '#F3F3F3',
    swatchRail: '#EAEAEA',
    swatchAccent: '#0067C0',
  },
  {
    id: 'ubuntu-26',
    name: 'Ubuntu 26',
    description: 'Arancione Canonical e prugna chiaro',
    isDark: false,
    accent: '#E95420',
    accentHover: '#C74315',
    canvas: '#F7F4F6',
    rail: '#EDE6EB',
    surface: '#FFFFFF',
    elevated: '#F2ECF0',
    border: '#E2D8DF',
    swatchBg: '#F7F4F6',
    swatchRail: '#EDE6EB',
    swatchAccent: '#E95420',
  },
  {
    id: 'lcars',
    name: 'LCARS',
    description: 'Console scura nero assoluto e oro',
    isDark: true,
    accent: '#FF9900',
    accentHover: '#E08600',
    canvas: '#000000',
    rail: '#12101A',
    surface: '#14121D',
    elevated: '#1E1B2B',
    border: '#332D47',
    swatchBg: '#000000',
    swatchRail: '#12101A',
    swatchAccent: '#FF9900',
  },
  {
    id: 'fallout-pipboy',
    name: 'Fallout Pip-Boy',
    description: 'Terminale verde fosforo CRT',
    isDark: true,
    accent: '#22C55E',
    accentHover: '#16A34A',
    canvas: '#061209',
    rail: '#030A05',
    surface: '#0A1C0E',
    elevated: '#102916',
    border: '#194022',
    swatchBg: '#061209',
    swatchRail: '#030A05',
    swatchAccent: '#22C55E',
    monoUI: true,
  },
  {
    id: 'alien-nostromo',
    name: 'Alien Nostromo MU-TH-UR',
    description: 'Terminale retro scuro verde-acqua',
    isDark: true,
    accent: '#2DD4BF',
    accentHover: '#14B8A6',
    canvas: '#070B0A',
    rail: '#040605',
    surface: '#0D1412',
    elevated: '#141F1C',
    border: '#1F302C',
    swatchBg: '#070B0A',
    swatchRail: '#040605',
    swatchAccent: '#2DD4BF',
    monoUI: true,
  },
  {
    id: 'braun-atelier',
    name: 'Swiss Industrial Braun Atelier',
    description: 'Pietra opaca e arancio segnale Dieter Rams',
    isDark: false,
    accent: '#EA580C',
    accentHover: '#C2410C',
    canvas: '#F4F3EF',
    rail: '#E7E5DF',
    surface: '#FCFBF9',
    elevated: '#ECEAE4',
    border: '#DCD9D0',
    swatchBg: '#F4F3EF',
    swatchRail: '#E7E5DF',
    swatchAccent: '#EA580C',
  },
];

export type FontId =
  | 'theme'
  | 'atkinson-hyperlegible'
  | 'chakra-petch'
  | 'archivo'
  | 'geist-sans'
  | 'plus-jakarta-sans'
  | 'inter'
  | 'manrope'
  | 'instrument-sans'
  | 'satoshi'
  | 'outfit'
  | 'sora'
  | 'space-grotesk'
  | 'bricolage-grotesque'
  | 'ibm-plex-sans'
  | 'roboto'
  | 'jetbrains-mono'
  | 'system-ui';

export interface ZenoFont {
  id: FontId;
  name: string;
  cssFamily: string;
  badge?: 'theme' | 'a11y' | 'mono';
}

export const ZENO_FONTS: ZenoFont[] = [
  { id: 'theme', name: 'Font Tema', cssFamily: '', badge: 'theme' },
  {
    id: 'atkinson-hyperlegible',
    name: 'Atkinson Hyperlegible',
    cssFamily: "'Atkinson Hyperlegible', -apple-system, BlinkMacSystemFont, sans-serif",
    badge: 'a11y',
  },
  {
    id: 'chakra-petch',
    name: 'Chakra Petch (Hardware)',
    cssFamily: "'Chakra Petch', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'archivo',
    name: 'Archivo (Industriale)',
    cssFamily: "'Archivo', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'geist-sans',
    name: 'Geist Sans',
    cssFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'plus-jakarta-sans',
    name: 'Plus Jakarta Sans',
    cssFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'inter',
    name: 'Inter',
    cssFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'manrope',
    name: 'Manrope',
    cssFamily: "'Manrope', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'instrument-sans',
    name: 'Instrument Sans',
    cssFamily: "'Instrument Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'satoshi',
    name: 'Satoshi',
    cssFamily: "'Satoshi', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'outfit',
    name: 'Outfit',
    cssFamily: "'Outfit', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'sora',
    name: 'Sora',
    cssFamily: "'Sora', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'space-grotesk',
    name: 'Space Grotesk',
    cssFamily: "'Space Grotesk', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'bricolage-grotesque',
    name: 'Bricolage Grotesque',
    cssFamily: "'Bricolage Grotesque', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'ibm-plex-sans',
    name: 'IBM Plex Sans',
    cssFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'roboto',
    name: 'Roboto',
    cssFamily: "'Roboto', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    cssFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
    badge: 'mono',
  },
  {
    id: 'system-ui',
    name: 'System UI',
    cssFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  },
];

export interface CustomThemeColors {
  canvas?: string;
  rail?: string;
  surface?: string;
  border?: string;
  accent?: string;
}

export type BackgroundFitMode = 'cover' | 'contain' | 'center' | 'repeat';
export type BackgroundOverlayTone = 'none' | 'dark' | 'light';
export type DynamicBgPresetId = 'day-night' | 'aurora-mesh' | 'minimal-waves';
export type BackgroundMotionSpeed = 'slow' | 'normal';

export interface CustomBackgroundConfig {
  mode: 'none' | 'solid' | 'preset' | 'dynamic' | 'image';
  presetId?: string;
  solidColor?: string;
  dynamicPresetId?: DynamicBgPresetId;
  imageDataUrl?: string;
  imageUrl?: string;
  imageWidth?: number;
  imageHeight?: number;
  fitMode?: BackgroundFitMode;
  overlayTone?: BackgroundOverlayTone;
  overlayPct?: number; // 0..70 (default 0)
  motionEnabled?: boolean; // default true for dynamic
  motionSpeed?: BackgroundMotionSpeed; // default 'slow'
  opacityPct?: number; // 45..96 (default 86)
  blurPx?: number; // 0..24 (default 0)
}

export interface ZenoDynamicBgPreset {
  id: DynamicBgPresetId;
  name: string;
  description: string;
  previewCss: string;
}

export const ZENO_DYNAMIC_BG_PRESETS: ZenoDynamicBgPreset[] = [
  {
    id: 'day-night',
    name: 'Ciclo giorno/notte',
    description: 'Transizione morbida alba, cielo e sera',
    previewCss: 'linear-gradient(135deg, #bae6fd 0%, #fde68a 45%, #312e81 100%)',
  },
  {
    id: 'aurora-mesh',
    name: 'Aurora lenta',
    description: 'Seta cromatica in lento movimento',
    previewCss:
      'radial-gradient(80% 80% at 20% 25%, #38bdf8 0%, transparent 60%), radial-gradient(75% 75% at 80% 75%, #818cf8 0%, transparent 60%), linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
  },
  {
    id: 'minimal-waves',
    name: 'Onde minimali',
    description: 'Strati leggeri azzurro-ardesia a basso contrasto',
    previewCss:
      'repeating-radial-gradient(circle at 50% 120%, rgba(15, 108, 189, 0.16) 0, rgba(15, 108, 189, 0.16) 18px, transparent 18px, transparent 42px), linear-gradient(160deg, #e0f2fe 0%, #f1f5f9 100%)',
  },
];

export const ZENO_SOLID_BG_SWATCHES: { name: string; hex: string }[] = [
  { name: 'Ghiaccio', hex: '#eef2f6' },
  { name: 'Carta calda', hex: '#f5f0e6' },
  { name: 'Salvia tenue', hex: '#e7efe9' },
  { name: 'Avio chiaro', hex: '#e4edf5' },
  { name: 'Lavanda polverosa', hex: '#eceaf5' },
  { name: 'Ardesia', hex: '#1e293b' },
  { name: 'Blu notte', hex: '#0f172a' },
  { name: 'Abete scuro', hex: '#0d221c' },
];

export interface ZenoBgPreset {
  id: string;
  name: string;
  description: string;
  cssBackground: string;
  cssSize?: string;
  cssRepeat?: string;
  recommendedDark?: boolean;
}

export const ZENO_BG_PRESETS: ZenoBgPreset[] = [
  {
    id: 'aurora-nord',
    name: 'Aurora Boreale',
    description: 'Seta azzurro glaciale e lavanda',
    cssBackground:
      'radial-gradient(120% 90% at 12% 10%, #bae6fd 0%, transparent 55%), radial-gradient(95% 85% at 88% 18%, #ddd6fe 0%, transparent 52%), linear-gradient(145deg, #e0f2fe 0%, #eef2ff 50%, #f8fafc 100%)',
  },
  {
    id: 'pietra-alpina',
    name: 'Pietra Alpina',
    description: 'Tonalità minerale neutra e riposante',
    cssBackground:
      'radial-gradient(100% 80% at 80% 15%, #cbd5e1 0%, transparent 55%), radial-gradient(90% 80% at 15% 85%, #e2e8f0 0%, transparent 55%), linear-gradient(135deg, #f1f5f9 0%, #cbd5e1 100%)',
  },
  {
    id: 'tramonto-caldo',
    name: 'Tramonto Caldo',
    description: 'Sabbia dorata, pesca e ambra tenue',
    cssBackground:
      'radial-gradient(110% 85% at 15% 15%, #fde68a 0%, transparent 55%), radial-gradient(90% 85% at 85% 80%, #fecdd3 0%, transparent 55%), linear-gradient(140deg, #fffbeb 0%, #ffedd5 55%, #fef2f2 100%)',
  },
  {
    id: 'carta-tecnica',
    name: 'Carta Tecnica',
    description: 'Griglia di progettazione sottile',
    cssBackground:
      'linear-gradient(to right, rgba(15, 108, 189, 0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(15, 108, 189, 0.09) 1px, transparent 1px), linear-gradient(160deg, #f1f5f9 0%, #e2e8f0 100%)',
    cssSize: '28px 28px, 28px 28px, 100% 100%',
    cssRepeat: 'repeat, repeat, no-repeat',
  },
  {
    id: 'indaco-velluto',
    name: 'Indaco Velluto',
    description: 'Blu notte e riflessi cobalto',
    cssBackground:
      'radial-gradient(105% 80% at 18% 15%, #1d4ed8 0%, transparent 58%), radial-gradient(95% 85% at 85% 85%, #4338ca 0%, transparent 55%), linear-gradient(150deg, #090d1f 0%, #111936 55%, #0f172a 100%)',
    recommendedDark: true,
  },
  {
    id: 'bosco-scuro',
    name: 'Bosco Notturno',
    description: 'Verde abete profondo e petrolio',
    cssBackground:
      'radial-gradient(110% 80% at 20% 20%, #0f766e 0%, transparent 55%), radial-gradient(90% 80% at 85% 80%, #15803d 0%, transparent 52%), linear-gradient(145deg, #04120e 0%, #071e1a 55%, #0a1412 100%)',
    recommendedDark: true,
  },
  {
    id: 'acciaio-blu',
    name: 'Acciaio & Cobalto',
    description: 'Sfumatura industriale antracite-blu',
    cssBackground:
      'radial-gradient(100% 75% at 82% 14%, #0284c7 0%, transparent 54%), radial-gradient(85% 85% at 12% 88%, #334155 0%, transparent 55%), linear-gradient(155deg, #0f172a 0%, #1e293b 55%, #0b1120 100%)',
    recommendedDark: true,
  },
  {
    id: 'oro-zeno',
    name: 'Luce Zeno',
    description: 'Accento caldo oro e blu cobalto',
    cssBackground:
      'radial-gradient(115% 85% at 14% 12%, #facc15 0%, transparent 48%), radial-gradient(95% 85% at 88% 84%, #60a5fa 0%, transparent 50%), linear-gradient(145deg, #fef9c3 0%, #f1f5f9 55%, #dbeafe 100%)',
  },
];

export function sanitizeBackgroundImageUrl(raw: string | undefined): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    return val;
  }
  if (/^https:\/\/[^\s"'<>\\]+$/i.test(val)) {
    return val;
  }
  return '';
}

export function sanitizeSolidHexColor(raw: string | undefined, fallback = '#e4edf5'): string {
  const val = (raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;
}

export function clampBgOpacityPct(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 86;
  return Math.min(96, Math.max(45, Math.round(val)));
}

export function clampBgBlurPx(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.min(24, Math.max(0, Math.round(val)));
}

export function clampBgOverlayPct(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.min(70, Math.max(0, Math.round(val)));
}

function darkenHex(hex: string, amount = 0.14): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const num = parseInt(clean, 16);
  const r = Math.max(0, Math.round(((num >> 16) & 0xff) * (1 - amount)));
  const g = Math.max(0, Math.round(((num >> 8) & 0xff) * (1 - amount)));
  const b = Math.max(0, Math.round((num & 0xff) * (1 - amount)));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export function getThemeById(id: string | null | undefined): ZenoTheme {
  return ZENO_THEMES.find((t) => t.id === id) || ZENO_THEMES[0];
}

export function getFontById(id: string | null | undefined): ZenoFont {
  return ZENO_FONTS.find((f) => f.id === id) || ZENO_FONTS[0];
}

export function clampUiFontSizePct(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 100;
  return Math.min(150, Math.max(85, Math.round(val)));
}

export function applyThemeToDocument(
  theme: ZenoTheme,
  fontId: FontId = 'theme',
  customColors?: CustomThemeColors,
  uiFontSizePct = 100,
  customBackground?: CustomBackgroundConfig
): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme.id);
  if (theme.tactileBrutal) {
    root.setAttribute('data-tactile-brutal', '1');
  } else {
    root.removeAttribute('data-tactile-brutal');
  }
  root.classList.toggle('dark', theme.isDark);

  const safePct = clampUiFontSizePct(uiFontSizePct);
  root.style.fontSize = `${safePct}%`;
  root.style.setProperty('--zeno-font-scale', String(safePct / 100));

  const accent = customColors?.accent?.trim() || theme.accent;
  const accentHover = customColors?.accent?.trim()
    ? darkenHex(customColors.accent.trim(), 0.14)
    : theme.accentHover;
  const canvas = customColors?.canvas?.trim() || theme.canvas;
  const rail = customColors?.rail?.trim() || theme.rail;
  const surface = customColors?.surface?.trim() || theme.surface;
  const border = customColors?.border?.trim() || theme.border;

  root.style.setProperty('--zeno-accent', accent);
  root.style.setProperty('--zeno-accent-hover', accentHover);
  root.style.setProperty('--zeno-canvas', canvas);
  root.style.setProperty('--zeno-rail', rail);
  root.style.setProperty('--zeno-surface', surface);
  root.style.setProperty('--zeno-elevated', theme.elevated);
  root.style.setProperty('--zeno-border', border);

  const selectedFont = getFontById(fontId);
  if (selectedFont.id === 'theme' || !selectedFont.cssFamily) {
    root.style.setProperty(
      '--zeno-ui-font',
      theme.uiFont || (theme.monoUI ? 'var(--font-mono)' : 'var(--font-sans)')
    );
    root.style.setProperty(
      '--zeno-display-font',
      theme.displayFont || (theme.monoUI ? 'var(--font-mono)' : 'var(--font-display)')
    );
  } else {
    root.style.setProperty('--zeno-ui-font', selectedFont.cssFamily);
    root.style.setProperty('--zeno-display-font', selectedFont.cssFamily);
  }

  let hasCustomBg = false;
  let resolvedBgImage = 'none';
  let resolvedBgColor = 'transparent';
  let resolvedBgSize = 'cover';
  let resolvedBgPosition = 'center';
  let resolvedBgRepeat = 'no-repeat';
  let dynamicPresetId: DynamicBgPresetId | '' = '';

  if (customBackground?.mode === 'solid') {
    resolvedBgColor = sanitizeSolidHexColor(
      customBackground.solidColor,
      theme.isDark ? '#0f172a' : '#e4edf5'
    );
    hasCustomBg = true;
  } else if (customBackground?.mode === 'preset' && customBackground.presetId) {
    const preset = ZENO_BG_PRESETS.find((p) => p.id === customBackground.presetId);
    if (preset) {
      resolvedBgImage = preset.cssBackground;
      resolvedBgSize = preset.cssSize || 'cover';
      resolvedBgRepeat = preset.cssRepeat || 'no-repeat';
      hasCustomBg = true;
    }
  } else if (customBackground?.mode === 'dynamic' && customBackground.dynamicPresetId) {
    const exists = ZENO_DYNAMIC_BG_PRESETS.some(
      (p) => p.id === customBackground.dynamicPresetId
    );
    if (exists) {
      dynamicPresetId = customBackground.dynamicPresetId;
      hasCustomBg = true;
    }
  } else if (customBackground?.mode === 'image') {
    const safeUrl = sanitizeBackgroundImageUrl(
      customBackground.imageDataUrl || customBackground.imageUrl
    );
    if (safeUrl) {
      const fitMode: BackgroundFitMode = customBackground.fitMode || 'cover';
      resolvedBgImage = `url("${safeUrl}")`;
      resolvedBgColor = theme.isDark ? '#0b1120' : '#eef2f6';
      if (fitMode === 'contain') {
        resolvedBgSize = 'contain';
        resolvedBgRepeat = 'no-repeat';
        resolvedBgPosition = 'center';
      } else if (fitMode === 'center') {
        resolvedBgSize = 'auto';
        resolvedBgRepeat = 'no-repeat';
        resolvedBgPosition = 'center';
      } else if (fitMode === 'repeat') {
        resolvedBgSize = 'auto';
        resolvedBgRepeat = 'repeat';
        resolvedBgPosition = 'top left';
      } else {
        resolvedBgSize = 'cover';
        resolvedBgRepeat = 'no-repeat';
        resolvedBgPosition = 'center';
      }
      hasCustomBg = true;
    }
  }

  if (hasCustomBg) {
    const opacityPct = clampBgOpacityPct(customBackground?.opacityPct);
    const blurPx = clampBgBlurPx(customBackground?.blurPx);
    const overlayTone: BackgroundOverlayTone = customBackground?.overlayTone || 'none';
    const overlayPct = clampBgOverlayPct(customBackground?.overlayPct);
    const overlayAlpha = overlayTone === 'none' || overlayPct <= 0 ? 0 : overlayPct / 100;
    const overlayColor =
      overlayAlpha <= 0
        ? 'transparent'
        : overlayTone === 'dark'
          ? `rgba(15, 23, 42, ${overlayAlpha.toFixed(2)})`
          : `rgba(255, 255, 255, ${overlayAlpha.toFixed(2)})`;
    // Scale slightly ONLY when blur is actively applied in cover mode so edges don't turn transparent
    const bgScale =
      blurPx > 0 && (customBackground?.mode === 'image' ? (customBackground.fitMode || 'cover') === 'cover' : true)
        ? 1 + Math.min(0.06, blurPx * 0.004)
        : 1;
    const motionEnabled = customBackground?.motionEnabled !== false;
    const motionSpeed: BackgroundMotionSpeed =
      customBackground?.motionSpeed === 'normal' ? 'normal' : 'slow';

    root.setAttribute('data-custom-bg', '1');
    if (dynamicPresetId) {
      root.setAttribute('data-bg-dynamic', dynamicPresetId);
      root.setAttribute('data-bg-motion', motionEnabled ? '1' : '0');
      root.style.setProperty('--zeno-bg-anim-factor', motionSpeed === 'normal' ? '1' : '1.8');
    } else {
      root.removeAttribute('data-bg-dynamic');
      root.removeAttribute('data-bg-motion');
      root.style.removeProperty('--zeno-bg-anim-factor');
    }

    root.style.setProperty('--zeno-bg-image', resolvedBgImage);
    root.style.setProperty('--zeno-bg-color', resolvedBgColor);
    root.style.setProperty('--zeno-bg-size', resolvedBgSize);
    root.style.setProperty('--zeno-bg-position', resolvedBgPosition);
    root.style.setProperty('--zeno-bg-repeat', resolvedBgRepeat);
    root.style.setProperty('--zeno-bg-blur', `${blurPx}px`);
    root.style.setProperty('--zeno-bg-scale', bgScale.toFixed(3));
    root.style.setProperty('--zeno-bg-overlay-color', overlayColor);
    root.style.setProperty('--zeno-surface-alpha', `${opacityPct}%`);
    root.style.setProperty('--zeno-rail-alpha', `${Math.max(40, opacityPct - 6)}%`);
    root.style.setProperty('--zeno-canvas-alpha', `${Math.max(18, opacityPct - 24)}%`);
  } else {
    root.removeAttribute('data-custom-bg');
    root.removeAttribute('data-bg-dynamic');
    root.removeAttribute('data-bg-motion');
    root.style.removeProperty('--zeno-bg-image');
    root.style.removeProperty('--zeno-bg-color');
    root.style.removeProperty('--zeno-bg-size');
    root.style.removeProperty('--zeno-bg-position');
    root.style.removeProperty('--zeno-bg-repeat');
    root.style.removeProperty('--zeno-bg-blur');
    root.style.removeProperty('--zeno-bg-scale');
    root.style.removeProperty('--zeno-bg-overlay-color');
    root.style.removeProperty('--zeno-bg-anim-factor');
    root.style.removeProperty('--zeno-surface-alpha');
    root.style.removeProperty('--zeno-rail-alpha');
    root.style.removeProperty('--zeno-canvas-alpha');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', accent);
  }
}
