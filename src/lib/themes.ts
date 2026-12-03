export type ThemeId =
  | 'outlook-classic'
  | 'saas-minimal'
  | 'warm-neutral'
  | 'officina-dark'
  | 'rosso-spm'
  | 'excel-2024'
  | 'apple-minimal'
  | 'blueprint-tecnico'
  | 'material-3'
  | 'lcars'
  | 'fallout-pipboy'
  | 'alien-nostromo'
  | 'braun-atelier'
  | 'plastic'
  | 'blade-runner'
  | 'belle-epoque';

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
}

export interface CustomThemeColors {
  accent?: string;
  accentHover?: string;
  canvas?: string;
  rail?: string;
  surface?: string;
  elevated?: string;
  border?: string;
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
  {
    id: 'plastic',
    name: 'Plastic',
    description: 'Superfici chiare e lucide con azzurro policarbonato',
    isDark: false,
    accent: '#0284C7',
    accentHover: '#0369A1',
    canvas: '#F0F6FA',
    rail: '#E2EEF6',
    surface: '#FFFFFF',
    elevated: '#EBF4FA',
    border: '#CFE2EE',
    swatchBg: '#F0F6FA',
    swatchRail: '#E2EEF6',
    swatchAccent: '#0284C7',
  },
  {
    id: 'blade-runner',
    name: 'Blade Runner',
    description: 'Atmosfera notturna ad alto contrasto e ambra',
    isDark: true,
    accent: '#F59E0B',
    accentHover: '#D97706',
    canvas: '#090D16',
    rail: '#05080F',
    surface: '#111827',
    elevated: '#1A2438',
    border: '#25324B',
    swatchBg: '#090D16',
    swatchRail: '#05080F',
    swatchAccent: '#F59E0B',
    monoUI: true,
  },
{
    id: 'studio-architettonico',
    name: 'Studio Architettonico',
    description: 'Grafite profonda, squadratura CAD e ciano tecnico ad alto contrasto',
    isDark: true,
    accent: '#38BDF8',
    accentHover: '#0EA5E9',
    canvas: '#0A0E14',
    rail: '#111822',
    surface: '#17202C',
    elevated: '#222E3E',
    border: '#33445A',
    swatchBg: '#0A0E14',
    swatchRail: '#111822',
    swatchAccent: '#38BDF8',
  },
  {
    id: 'bauhaus-brutalismo',
    name: 'Bauhaus / Brutalismo',
    description: 'Nero carbone, bianco ottico e rosso vermiglio ad altissimo contrasto',
    isDark: true,
    accent: '#E62E1B',
    accentHover: '#C41E0E',
    canvas: '#09090B',
    rail: '#121215',
    surface: '#18181C',
    elevated: '#26262C',
    border: '#F4F4F5',
    swatchBg: '#09090B',
    swatchRail: '#FFFFFF',
    swatchAccent: '#E62E1B',
  },
  {
    id: 'belle-epoque',
    name: 'Belle Epoque',
    description: 'Palette editoriale avorio e bordeaux d’epoca',
    isDark: false,
    accent: '#881337',
    accentHover: '#6B0F2B',
    canvas: '#FBF7F0',
    rail: '#F2EAE0',
    surface: '#FFFDF9',
    elevated: '#F6EFE4',
    border: '#E5DACB',
    swatchBg: '#FBF7F0',
    swatchRail: '#F2EAE0',
    swatchAccent: '#881337',
  },
];

export type FontId =
  | 'theme'
  | 'atkinson-hyperlegible'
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

export function getThemeById(id: string | null | undefined): ZenoTheme {
  return ZENO_THEMES.find((t) => t.id === id) || ZENO_THEMES[0];
}

export function getFontById(id: string | null | undefined): ZenoFont {
  return ZENO_FONTS.find((f) => f.id === id) || ZENO_FONTS[0];
}

export function applyThemeToDocument(
  theme: ZenoTheme,
  fontId: FontId = 'theme',
  customColors?: CustomThemeColors
): void {
  const root = document.documentElement;
  const accent = customColors?.accent?.trim() || theme.accent;
  const accentHover = customColors?.accentHover?.trim() || theme.accentHover;
  const canvas = customColors?.canvas?.trim() || theme.canvas;
  const rail = customColors?.rail?.trim() || theme.rail;
  const surface = customColors?.surface?.trim() || theme.surface;
  const elevated = customColors?.elevated?.trim() || theme.elevated;
  const border = customColors?.border?.trim() || theme.border;

  root.setAttribute('data-theme', theme.id);
  root.classList.toggle('dark', theme.isDark);
  root.style.setProperty('--zeno-accent', accent);
  root.style.setProperty('--zeno-accent-hover', accentHover);
  root.style.setProperty('--zeno-canvas', canvas);
  root.style.setProperty('--zeno-rail', rail);
  root.style.setProperty('--zeno-surface', surface);
  root.style.setProperty('--zeno-elevated', elevated);
  root.style.setProperty('--zeno-border', border);

  const selectedFont = getFontById(fontId);
  if (selectedFont.id === 'theme' || !selectedFont.cssFamily) {
    root.style.setProperty(
      '--zeno-ui-font',
      theme.monoUI ? 'var(--font-mono)' : 'var(--font-sans)'
    );
    root.style.setProperty(
      '--zeno-display-font',
      theme.monoUI ? 'var(--font-mono)' : 'var(--font-display)'
    );
  } else {
    root.style.setProperty('--zeno-ui-font', selectedFont.cssFamily);
    root.style.setProperty('--zeno-display-font', selectedFont.cssFamily);
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', accent);
  }
}
