export type ZenoThemeId = 'plastic' | 'blade-runner' | 'belle-epoque';

export type ZenoFontId = 'inter' | 'jetbrains-mono' | 'georgia' | 'system-sans';

export interface ThemePalette {
  accent: string;
  bg: string;
  surface: string;
  text: string;
}

export interface ThemePresetDefinition {
  id: ZenoThemeId;
  label: string;
  description: string;
  isDark: boolean;
  palette: ThemePalette;
}

export interface FontOptionDefinition {
  id: ZenoFontId;
  label: string;
  cssFamily: string;
}

export interface CustomColorOverrides {
  accent?: string;
  bg?: string;
  surface?: string;
  text?: string;
}

export const THEME_PRESETS: Record<ZenoThemeId, ThemePresetDefinition> = {
  plastic: {
    id: 'plastic',
    label: 'Plastic',
    description: 'Superfici chiare e lucide con accenti azzurro policarbonato.',
    isDark: false,
    palette: {
      accent: '#0284C7',
      bg: '#F0F6FA',
      surface: '#FFFFFF',
      text: '#0F172A',
    },
  },
  'blade-runner': {
    id: 'blade-runner',
    label: 'Blade Runner',
    description: 'Atmosfera notturna ad alto contrasto con accenti ambra e neon.',
    isDark: true,
    palette: {
      accent: '#F59E0B',
      bg: '#090D16',
      surface: '#111827',
      text: '#F8FAFC',
    },
  },
  'belle-epoque': {
    id: 'belle-epoque',
    label: 'Belle Epoque',
    description: 'Palette editoriale avorio e bordeaux ispirata a inizio Novecento.',
    isDark: false,
    palette: {
      accent: '#881337',
      bg: '#FBF7F0',
      surface: '#FFFDF9',
      text: '#1C1917',
    },
  },
};

export const FONT_OPTIONS: FontOptionDefinition[] = [
  {
    id: 'inter',
    label: 'Inter (Moderna)',
    cssFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  {
    id: 'system-sans',
    label: 'Sans di sistema',
    cssFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  {
    id: 'georgia',
    label: 'Georgia (Editoriale)',
    cssFamily: "Georgia, 'Times New Roman', serif",
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono (Tecnico)',
    cssFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
];

export function resolveThemePalette(
  themeId: ZenoThemeId,
  customColors?: CustomColorOverrides
): ThemePalette {
  const base = THEME_PRESETS[themeId]?.palette || THEME_PRESETS.plastic.palette;
  return {
    accent: customColors?.accent?.trim() || base.accent,
    bg: customColors?.bg?.trim() || base.bg,
    surface: customColors?.surface?.trim() || base.surface,
    text: customColors?.text?.trim() || base.text,
  };
}

export function applyThemeToDocument(params: {
  themeId: ZenoThemeId;
  fontId: ZenoFontId;
  customColors?: CustomColorOverrides;
}): void {
  const preset = THEME_PRESETS[params.themeId] || THEME_PRESETS.plastic;
  const palette = resolveThemePalette(preset.id, params.customColors);
  const font = FONT_OPTIONS.find((f) => f.id === params.fontId) || FONT_OPTIONS[0];

  const root = document.documentElement;
  root.classList.toggle('dark', preset.isDark);
  root.setAttribute('data-zeno-theme', preset.id);
  root.style.setProperty('--zeno-accent', palette.accent);
  root.style.setProperty('--zeno-bg', palette.bg);
  root.style.setProperty('--zeno-surface', palette.surface);
  root.style.setProperty('--zeno-text', palette.text);
  root.style.setProperty('--zeno-font', font.cssFamily);
  document.body.style.fontFamily = font.cssFamily;
}
