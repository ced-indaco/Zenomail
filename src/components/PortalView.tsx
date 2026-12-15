import React, { useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Building2,
  ClipboardPaste,
  Download,
  ExternalLink,
  Globe,
  Grid2x2,
  LayoutGrid,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEFAULT_PORTAL_LINKS,
  PortalCategoryId,
  PortalLinkItem,
} from '../lib/userPreferences';

interface PortalViewProps {
  links?: PortalLinkItem[];
  onChangeLinks: (nextLinks: PortalLinkItem[]) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  isMobile?: boolean;
}

const PORTAL_MAIN_URL = 'https://ced.gruppoks.it';

const CATEGORY_META: Record<
  PortalCategoryId,
  {
    label: string;
    badgeCls: string;
    iconBgCls: string;
    defaultColor: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  appsheet: {
    label: 'AppSheet',
    badgeCls:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
    iconBgCls: 'bg-emerald-600 text-white',
    defaultColor: '#059669',
    icon: AppWindow,
  },
  portali: {
    label: 'Portali & Pagine',
    badgeCls:
      'bg-sky-50 text-[#0F6CBD] border-sky-200 dark:bg-sky-950/50 dark:text-[#479EF5] dark:border-sky-800/70',
    iconBgCls: 'bg-[#0F6CBD] text-white',
    defaultColor: '#0F6CBD',
    icon: Building2,
  },
  gestionali: {
    label: 'Gestionali',
    badgeCls:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
    iconBgCls: 'bg-amber-600 text-white',
    defaultColor: '#D97706',
    icon: Grid2x2,
  },
  strumenti: {
    label: 'Strumenti',
    badgeCls:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/70',
    iconBgCls: 'bg-violet-600 text-white',
    defaultColor: '#7C3AED',
    icon: Wrench,
  },
};

const COLOR_SWATCHES = ['#0F6CBD', '#059669', '#D97706', '#7C3AED', '#DC2626', '#0D9488'];

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function getHostnameLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function inferCategoryFromUrl(url: string): PortalCategoryId {
  const lower = url.toLowerCase();
  if (lower.includes('appsheet.com')) return 'appsheet';
  if (lower.includes('ced.gruppoks.it') || lower.includes('sites.google.com')) return 'portali';
  if (lower.includes('lookerstudio') || lower.includes('docs.google') || lower.includes('drive.google')) {
    return 'strumenti';
  }
  return 'portali';
}

function parseLinksFromPastedSource(rawText: string): PortalLinkItem[] {
  const seen = new Set<string>();
  const results: PortalLinkItem[] = [];

  const pushEntry = (titleRaw: string, urlRaw: string) => {
    const normalized = normalizeUrlInput(urlRaw);
    if (!/^https?:\/\/[^\s"'<>]+/i.test(normalized)) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const category = inferCategoryFromUrl(normalized);
    let cleanTitle = titleRaw.replace(/\s+/g, ' ').trim();
    if (!cleanTitle || /^https?:\/\//i.test(cleanTitle)) {
      try {
        const u = new URL(normalized);
        const appName = u.searchParams.get('appName');
        const pathTail = u.pathname.split('/').filter(Boolean).pop();
        cleanTitle = appName
          ? appName.replace(/[-_]/g, ' ')
          : pathTail
          ? decodeURIComponent(pathTail).replace(/[-_]/g, ' ')
          : u.hostname;
      } catch {
        cleanTitle = normalized;
      }
    }

    results.push({
      id: `portal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle.slice(0, 100),
      url: normalized,
      category,
      color: CATEGORY_META[category].defaultColor,
    });
  };

  if (/<a\b[^>]*href=/i.test(rawText)) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawText, 'text/html');
    const anchors = Array.from(doc.querySelectorAll('a[href]'));
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) continue;
      const label = (a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '').trim();
      pushEntry(label, href);
    }
  }

  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const mdMatch = line.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/i);
    if (mdMatch) {
      pushEntry(mdMatch[1], mdMatch[2]);
      continue;
    }
    const urlMatches = line.match(/https?:\/\/[^\s"'<>]+/gi);
    if (urlMatches) {
      for (const matchedUrl of urlMatches) {
        const beforeUrl = line.slice(0, line.indexOf(matchedUrl)).replace(/[-:|–—\t]+$/, '').trim();
        pushEntry(beforeUrl, matchedUrl);
      }
    }
  }

  return results;
}

export const PortalView: React.FC<PortalViewProps> = ({
  links,
  onChangeLinks,
  onNotify,
  isMobile = false,
}) => {
  const effectiveLinks = useMemo(
    () => (links && links.length > 0 ? links : DEFAULT_PORTAL_LINKS),
    [links]
  );

  const [viewMode, setViewMode] = useState<'grid' | 'embed'>('grid');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | PortalCategoryId>('all');

  const [editorState, setEditorState] = useState<{
    mode: 'add' | 'edit';
    id?: string;
    title: string;
    url: string;
    category: PortalCategoryId;
    description: string;
    color: string;
  } | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSourceText, setImportSourceText] = useState('');
  const [parsedImportItems, setParsedImportItems] = useState<
    Array<{ item: PortalLinkItem; selected: boolean }>
  >([]);

  const jsonInputRef = useRef<HTMLInputElement>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<'all' | PortalCategoryId, number> = {
      all: effectiveLinks.length,
      appsheet: 0,
      portali: 0,
      gestionali: 0,
      strumenti: 0,
    };
    for (const item of effectiveLinks) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [effectiveLinks]);

  const filteredLinks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return effectiveLinks.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    });
  }, [effectiveLinks, searchTerm, categoryFilter]);

  const openAddModal = () => {
    setEditorState({
      mode: 'add',
      title: '',
      url: '',
      category: 'appsheet',
      description: '',
      color: CATEGORY_META.appsheet.defaultColor,
    });
  };

  const openEditModal = (item: PortalLinkItem) => {
    setEditorState({
      mode: 'edit',
      id: item.id,
      title: item.title,
      url: item.url,
      category: item.category,
      description: item.description || '',
      color: item.color || CATEGORY_META[item.category].defaultColor,
    });
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editorState) return;
    const normalizedUrl = normalizeUrlInput(editorState.url);
    if (!/^https?:\/\/[^/]+/i.test(normalizedUrl)) {
      onNotify('Inserisci un indirizzo URL valido (es. https://ced.gruppoks.it/...).', 'error');
      return;
    }
    const cleanTitle = editorState.title.trim() || getHostnameLabel(normalizedUrl);
    const cleanDesc = editorState.description.trim();

    if (editorState.mode === 'add') {
      const nextItem: PortalLinkItem = {
        id: `portal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        url: normalizedUrl,
        category: editorState.category,
        description: cleanDesc || undefined,
        color: editorState.color,
      };
      onChangeLinks([...effectiveLinks, nextItem]);
      onNotify(`Pulsante "${cleanTitle}" aggiunto al Portale.`, 'success');
    } else if (editorState.id) {
      onChangeLinks(
        effectiveLinks.map((item) =>
          item.id === editorState.id
            ? {
                ...item,
                title: cleanTitle,
                url: normalizedUrl,
                category: editorState.category,
                description: cleanDesc || undefined,
                color: editorState.color,
              }
            : item
        )
      );
      onNotify(`Pulsante "${cleanTitle}" aggiornato.`, 'success');
    }
    setEditorState(null);
  };

  const handleDeleteItem = (item: PortalLinkItem) => {
    const next = effectiveLinks.filter((entry) => entry.id !== item.id);
    onChangeLinks(next);
    onNotify(`"${item.title}" rimosso dal Portale.`, 'success');
  };

  const handleAnalyzeImport = () => {
    const found = parseLinksFromPastedSource(importSourceText);
    if (found.length === 0) {
      onNotify('Nessun link HTTP/HTTPS trovato nel testo incollato.', 'error');
      return;
    }
    const existingUrls = new Set(effectiveLinks.map((l) => l.url.toLowerCase()));
    setParsedImportItems(
      found.map((item) => ({
        item,
        selected: !existingUrls.has(item.url.toLowerCase()),
      }))
    );
  };

  const handleConfirmImportLinks = () => {
    const toAdd = parsedImportItems.filter((p) => p.selected).map((p) => p.item);
    if (toAdd.length === 0) {
      onNotify('Seleziona almeno un collegamento da importare.', 'error');
      return;
    }
    const existingUrls = new Set(effectiveLinks.map((l) => l.url.toLowerCase()));
    const deduped = toAdd.filter((item) => !existingUrls.has(item.url.toLowerCase()));
    onChangeLinks([...effectiveLinks, ...deduped]);
    onNotify(`${deduped.length} collegamenti aggiunti al Portale.`, 'success');
    setImportModalOpen(false);
    setImportSourceText('');
    setParsedImportItems([]);
  };

  const handleExportJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            portal: 'ced.gruppoks.it',
            exportedAt: new Date().toISOString(),
            links: effectiveLinks,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zeno-portale-gruppoks.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('Configurazione Portale esportata in JSON.', 'success');
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { links?: PortalLinkItem[] } | PortalLinkItem[];
      const rawList = Array.isArray(parsed) ? parsed : parsed.links;
      if (!Array.isArray(rawList) || rawList.length === 0) {
        onNotify('Il file JSON non contiene collegamenti validi.', 'error');
        return;
      }
      const valid: PortalLinkItem[] = rawList
        .filter((l) => l && typeof l.url === 'string' && /^https?:\/\//i.test(l.url.trim()))
        .map((l, i) => ({
          id: l.id || `portal-${Date.now()}-${i}`,
          title: (l.title || l.url).trim(),
          url: l.url.trim(),
          category:
            l.category === 'appsheet' ||
            l.category === 'portali' ||
            l.category === 'gestionali' ||
            l.category === 'strumenti'
              ? l.category
              : inferCategoryFromUrl(l.url),
          description: l.description?.trim() || undefined,
          color: l.color,
        }));
      if (valid.length === 0) {
        onNotify('Nessun URL valido trovato nel file JSON.', 'error');
        return;
      }
      onChangeLinks(valid);
      onNotify(`${valid.length} pulsanti caricati nel Portale.`, 'success');
    } catch {
      onNotify('Impossibile leggere il file JSON.', 'error');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD] text-white">
            <Globe className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
              Portale Aziendale
            </h1>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              ced.gruppoks.it · App AppSheet, pagine operative e gestionali aziendali
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'grid' && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cerca applicazione..."
                className="h-8 w-44 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 sm:w-52"
              />
            </div>
          )}

          {/* Switch between Button Grid and Embedded Portal Iframe */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'grid'
                  ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Griglia pulsanti
            </button>
            <button
              type="button"
              onClick={() => setViewMode('embed')}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'embed'
                  ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Sito ced.gruppoks.it
            </button>
          </div>

          <a
            href={PORTAL_MAIN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Apri https://ced.gruppoks.it in una scheda del browser"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Apri portale
          </a>

          {viewMode === 'grid' && (
            <>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                title="Incolla i link o l'HTML copiati da ced.gruppoks.it per creare automaticamente tutti i pulsanti"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="hidden sm:inline">Importa link</span>
              </button>

              {!isMobile && (
                <>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    title="Esporta griglia Portale in un file JSON condivisibile con i colleghi"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Esporta
                  </button>
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    title="Carica una configurazione Portale da file JSON"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Carica
                  </button>
                  <input
                    ref={jsonInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportJsonFile(f);
                      if (jsonInputRef.current) jsonInputRef.current.value = '';
                    }}
                  />
                </>
              )}

              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#0c5aa0]"
              >
                <Plus className="h-3.5 w-3.5" />
                Aggiungi app / pagina
              </button>
            </>
          )}
        </div>
      </div>

      {viewMode === 'embed' ? (
        <div className="flex min-h-0 flex-1 flex-col p-3 sm:p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/90 px-3.5 py-2 text-xs text-slate-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-slate-200">
            <span>
              Visualizzazione diretta di <strong>ced.gruppoks.it</strong>. Se l’accesso SSO aziendale o le policy del browser bloccano il riquadro interno, usa{' '}
              <strong>Apri portale</strong> in alto o passa a <strong>Griglia pulsanti</strong>.
            </span>
            <a
              href={PORTAL_MAIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Apri in scheda separata
            </a>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <iframe
              src={PORTAL_MAIN_URL}
              title="Portale ced.gruppoks.it"
              className="h-full w-full border-0 bg-white"
            />
          </div>
        </div>
      ) : (
        <div className="zeno-scroll flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-6xl space-y-5">
            {/* Quick Category Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    categoryFilter === 'all'
                      ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  Tutte
                  <span className="font-mono text-[11px] opacity-85 tabular-nums">
                    {categoryCounts.all}
                  </span>
                </button>
                {(Object.keys(CATEGORY_META) as PortalCategoryId[]).map((catId) => {
                  const meta = CATEGORY_META[catId];
                  const Icon = meta.icon;
                  const active = categoryFilter === catId;
                  return (
                    <button
                      key={catId}
                      type="button"
                      onClick={() => setCategoryFilter(catId)}
                      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {meta.label}
                      <span className="font-mono text-[11px] opacity-85 tabular-nums">
                        {categoryCounts[catId]}
                      </span>
                    </button>
                  );
                })}
              </div>

              {links && links.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeLinks(DEFAULT_PORTAL_LINKS);
                    onNotify('Griglia Portale ripristinata ai pulsanti iniziali.', 'success');
                  }}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  title="Ripristina i pulsanti predefiniti"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Ripristina base
                </button>
              )}
            </div>

            {/* Responsive Grid of Launcher Buttons */}
            {filteredLinks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <Globe className="mx-auto h-9 w-9 text-slate-400" />
                <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Nessuna applicazione trovata
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Prova a cambiare filtro oppure aggiungi un nuovo collegamento aziendale o AppSheet.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredLinks.map((item) => {
                  const meta = CATEGORY_META[item.category] || CATEGORY_META.portali;
                  const Icon = meta.icon;
                  const accentColor = item.color || meta.defaultColor;
                  return (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group relative flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition-all hover:border-[#0F6CBD] hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-[#479EF5]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white shadow-xs"
                            style={{ backgroundColor: accentColor }}
                          >
                            <Icon className="h-5 w-5" />
                          </div>

                          <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                openEditModal(item);
                              }}
                              className="rounded-md border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              title="Modifica pulsante"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                handleDeleteItem(item);
                              }}
                              className="rounded-md border border-slate-200 bg-white p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              title="Rimuovi pulsante"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <h2 className="mt-3 line-clamp-2 text-sm font-bold text-slate-900 group-hover:text-[#0F6CBD] dark:text-white dark:group-hover:text-[#479EF5]">
                          {item.title}
                        </h2>
                        {item.description && (
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                            {item.description}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                        >
                          {meta.label}
                        </span>
                        <span className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium text-slate-400 group-hover:text-[#0F6CBD] dark:group-hover:text-[#479EF5]">
                          <span className="truncate">{getHostnameLabel(item.url)}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </span>
                      </div>
                    </a>
                  );
                })}

                {/* Quick "+ Aggiungi" tile */}
                <button
                  type="button"
                  onClick={openAddModal}
                  className="flex min-h-[146px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 p-4 text-center text-slate-500 transition-colors hover:border-[#0F6CBD] hover:bg-white hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400 dark:hover:border-[#479EF5] dark:hover:text-[#479EF5]"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
                    <Plus className="h-4 w-4" />
                  </div>
                  <span className="text-xs font-semibold">Aggiungi pagina o app AppSheet</span>
                </button>
              </div>
            )}

            {/* Helper Tip Card for Populating from ced.gruppoks.it */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <div className="flex min-w-0 items-center gap-2.5">
                <Sparkles className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>
                  I tuoi pulsanti si sincronizzano automaticamente su Google Drive. Puoi importare in blocco tutte le app di{' '}
                  <strong>ced.gruppoks.it</strong> usando <strong>Importa link</strong> oppure condividere la configurazione con <strong>Esporta / Carica</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Importa link dal portale
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Portal Button Modal */}
      {editorState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditorState(null);
          }}
        >
          <form
            onSubmit={handleSaveEditor}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {editorState.mode === 'add'
                  ? 'Nuovo pulsante Portale'
                  : 'Modifica pulsante Portale'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorState(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  Nome applicazione / pagina *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={editorState.title}
                  onChange={(e) =>
                    setEditorState((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  placeholder="es. Commesse AppSheet, Richiesta Ferie, CED..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  Indirizzo URL *
                </label>
                <input
                  type="text"
                  required
                  value={editorState.url}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditorState((prev) => {
                      if (!prev) return prev;
                      const autoCat =
                        prev.mode === 'add' && val.toLowerCase().includes('appsheet.com')
                          ? 'appsheet'
                          : prev.category;
                      return {
                        ...prev,
                        url: val,
                        category: autoCat,
                      };
                    });
                  }}
                  placeholder="https://www.appsheet.com/start/... oppure https://ced.gruppoks.it/..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    Categoria
                  </label>
                  <select
                    value={editorState.category}
                    onChange={(e) => {
                      const cat = e.target.value as PortalCategoryId;
                      setEditorState((prev) =>
                        prev
                          ? {
                              ...prev,
                              category: cat,
                              color: CATEGORY_META[cat].defaultColor,
                            }
                          : prev
                      );
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {(Object.keys(CATEGORY_META) as PortalCategoryId[]).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_META[k].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                    Colore icona
                  </label>
                  <div className="flex h-[34px] items-center gap-1.5">
                    {COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() =>
                          setEditorState((prev) => (prev ? { ...prev, color: swatch } : prev))
                        }
                        style={{ backgroundColor: swatch }}
                        className={`h-6 w-6 rounded-md transition-transform ${
                          editorState.color === swatch
                            ? 'scale-110 ring-2 ring-slate-900 ring-offset-1 dark:ring-white'
                            : 'opacity-80 hover:opacity-100'
                        }`}
                        aria-label={`Colore ${swatch}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  Descrizione breve (opzionale)
                </label>
                <input
                  type="text"
                  value={editorState.description}
                  onChange={(e) =>
                    setEditorState((prev) =>
                      prev ? { ...prev, description: e.target.value } : prev
                    )
                  }
                  placeholder="es. Gestione ordini, rapportini tecnici, modulistica..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorState(null)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                {editorState.mode === 'add' ? 'Aggiungi' : 'Salva modifiche'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Link / HTML Importer Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImportModalOpen(false);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Importa collegamenti da ced.gruppoks.it
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Incolla un elenco di URL, link Markdown o il codice HTML della pagina portale per generare i pulsanti.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto zeno-scroll">
              <textarea
                rows={5}
                value={importSourceText}
                onChange={(e) => setImportSourceText(e.target.value)}
                placeholder={'Esempio:\nCommesse AppSheet - https://www.appsheet.com/start/...\nPortale CED - https://ced.gruppoks.it/...\noppure incolla <a href="...">Nome</a> copiati dalla pagina'}
                className="w-full shrink-0 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleAnalyzeImport}
                  disabled={!importSourceText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F6CBD] bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Estrai collegamenti
                </button>
                {parsedImportItems.length > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {parsedImportItems.filter((p) => p.selected).length} di{' '}
                    {parsedImportItems.length} selezionati
                  </span>
                )}
              </div>

              {parsedImportItems.length > 0 && (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {parsedImportItems.map((entry, idx) => (
                    <label
                      key={entry.item.url}
                      className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <input
                        type="checkbox"
                        checked={entry.selected}
                        onChange={(e) =>
                          setParsedImportItems((prev) =>
                            prev.map((p, i) =>
                              i === idx ? { ...p, selected: e.target.checked } : p
                            )
                          )
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 text-[#0F6CBD]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {entry.item.title}
                        </p>
                        <p className="truncate font-mono text-[11px] text-slate-500">
                          {entry.item.url}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          CATEGORY_META[entry.item.category].badgeCls
                        }`}
                      >
                        {CATEGORY_META[entry.item.category].label}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Chiudi
              </button>
              <button
                type="button"
                disabled={parsedImportItems.filter((p) => p.selected).length === 0}
                onClick={handleConfirmImportLinks}
                className="rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                Aggiungi selezionati
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
