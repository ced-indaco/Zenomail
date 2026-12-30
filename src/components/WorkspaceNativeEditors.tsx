import React, { useCallback, useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  exportPresentationAsPdfBlob,
  getGoogleDocContent,
  getGoogleSpreadsheetGrid,
  getGoogleSpreadsheetMetadata,
  GoogleDocContent,
  SpreadsheetCellStyle,
  SpreadsheetMergeRange,
  updateGoogleDocPlainText,
  updateGoogleSpreadsheetValues,
} from '../lib/workspaceApis';

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function normalizeGrid(rawRows: string[][], minRows = 12, minCols = 6): string[][] {
  const maxCols = Math.max(
    minCols,
    rawRows.reduce((acc, r) => Math.max(acc, r.length), 0)
  );
  const totalRows = Math.max(minRows, rawRows.length);
  const out: string[][] = [];
  for (let r = 0; r < totalRows; r += 1) {
    const source = rawRows[r] || [];
    const row: string[] = [];
    for (let c = 0; c < maxCols; c += 1) {
      row.push(String(source[c] ?? ''));
    }
    out.push(row);
  }
  return out;
}

function getHexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 1;
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = getHexLuminance(hexA);
  const l2 = getHexLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const ALLOWED_DOC_CSS_PROPS = new Set<string>([
  'color',
  'background-color',
  'font-weight',
  'font-style',
  'font-size',
  'font-family',
  'text-align',
  'text-decoration',
  'text-indent',
  'line-height',
  'letter-spacing',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'padding',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-collapse',
  'vertical-align',
  'width',
  'min-width',
  'max-width',
  'height',
  'min-height',
  'white-space',
]);

function sanitizeInlineStyleValue(rawStyle: string): string {
  const safeDecls: string[] = [];
  for (const part of rawStyle.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (!ALLOWED_DOC_CSS_PROPS.has(prop) || !val) continue;
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|data:|behavior:|@import|\/\*|\\/i.test(val)) {
      continue;
    }
    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls.join('; ');
}

function sanitizeSafeDocHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeDocHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  const attrHook = (
    _node: Element,
    data: { attrName: string; attrValue: string; keepAttr: boolean }
  ) => {
    const name = data.attrName.toLowerCase();
    if (name.startsWith('on')) {
      data.keepAttr = false;
      return;
    }
    if (name === 'style') {
      const cleaned = sanitizeInlineStyleValue(data.attrValue);
      if (!cleaned) {
        data.keepAttr = false;
      } else {
        data.attrValue = cleaned;
      }
      return;
    }
    if (name === 'href') {
      const safeHref = sanitizeSafeDocHref(data.attrValue);
      if (!safeHref) {
        data.keepAttr = false;
      } else {
        data.attrValue = safeHref;
      }
    }
  };

  const afterHook = (node: Element) => {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  };

  DOMPurify.addHook('uponSanitizeAttribute', attrHook);
  DOMPurify.addHook('afterSanitizeAttributes', afterHook);
  try {
    return DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: [
        'script',
        'iframe',
        'object',
        'embed',
        'style',
        'link',
        'meta',
        'form',
        'input',
        'button',
        'textarea',
        'select',
        'svg',
        'math',
        'base',
      ],
      FORBID_ATTR: ['srcdoc', 'formaction', 'action', 'xlink:href'],
      ADD_ATTR: ['style', 'target', 'rel', 'colspan', 'rowspan'],
    });
  } finally {
    DOMPurify.removeHook('uponSanitizeAttribute');
    DOMPurify.removeHook('afterSanitizeAttributes');
  }
}

interface NativeDocEditorProps {
  token: string;
  documentId: string;
  documentTitle: string;
  externalUrl: string;
  refreshNonce?: number;
  isEdgeNotice?: boolean;
  onSwitchToGoogleIframe?: () => void;
  onTitleResolved?: (title: string) => void;
  onAuthExpired: () => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

export const NativeDocEditor: React.FC<NativeDocEditorProps> = ({
  token,
  documentId,
  documentTitle,
  externalUrl,
  refreshNonce = 0,
  isEdgeNotice = false,
  onSwitchToGoogleIframe,
  onTitleResolved,
  onAuthExpired,
  onNotify,
}) => {
  const [docContent, setDocContent] = useState<GoogleDocContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const [draftText, setDraftText] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localReload, setLocalReload] = useState(0);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setConfirmSaveOpen(false);
    try {
      const content = await getGoogleDocContent(token, documentId);
      setDocContent(content);
      setDraftText(content.plainText);
      if (content.title && onTitleResolved) {
        onTitleResolved(content.title);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile caricare il documento tramite Google Docs API.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token, documentId, onAuthExpired, onTitleResolved]);

  useEffect(() => {
    setMode('read');
    void loadDocument();
  }, [loadDocument, refreshNonce, localReload]);

  const sanitizedHtml = useMemo(() => {
    if (!docContent?.semanticHtml) return '';
    return sanitizeDocHtml(docContent.semanticHtml);
  }, [docContent?.semanticHtml]);

  const hasUnsavedChanges = useMemo(() => {
    if (!docContent) return false;
    return draftText.replace(/\r\n/g, '\n') !== docContent.plainText.replace(/\r\n/g, '\n');
  }, [docContent, draftText]);

  const handleConfirmSave = async () => {
    if (saving || !docContent) return;
    setSaving(true);
    try {
      await updateGoogleDocPlainText(token, documentId, draftText);
      const refreshed = await getGoogleDocContent(token, documentId);
      setDocContent(refreshed);
      setDraftText(refreshed.plainText);
      setConfirmSaveOpen(false);
      onNotify?.(`Documento "${refreshed.title}" salvato su Google Docs.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossibile salvare il documento su Google Docs.';
        onNotify?.(msg, 'error');
        setConfirmSaveOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--zeno-canvas)]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--zeno-border)] bg-[var(--zeno-surface)] px-4 py-2 text-xs">
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
            <FileText className="h-3.5 w-3.5" />
            Editor Zeno (Docs API)
          </span>
          {isEdgeNotice && (
            <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-400">
              · Attivo su Microsoft Edge per evitare il blocco Google 400 dell’iframe
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setMode('read')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'read'
                  ? 'bg-[#0F6CBD] text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <Eye className="h-3 w-3" />
              Lettura
            </button>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'edit'
                  ? 'bg-[#0F6CBD] text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <Pencil className="h-3 w-3" />
              Modifica testo
            </button>
          </div>

          {mode === 'edit' && (
            <button
              type="button"
              disabled={!hasUnsavedChanges || saving || loading}
              onClick={() => setConfirmSaveOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              Salva su Google Docs
            </button>
          )}

          <button
            type="button"
            onClick={() => setLocalReload((n) => n + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="Ricarica contenuto da Google Docs"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>

          {onSwitchToGoogleIframe && (
            <button
              type="button"
              onClick={onSwitchToGoogleIframe}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title="Prova comunque a caricare l'iframe ufficiale Google"
            >
              Iframe Google
            </button>
          )}

          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ExternalLink className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
            Apri su Google
          </a>
        </div>
      </div>

      {confirmSaveOpen && docContent && (
        <div
          role="alertdialog"
          aria-modal="false"
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold">
                Confermi l’aggiornamento di “{docContent.title || documentTitle}” su Google Docs?
              </p>
              {docContent.hasRichElements && (
                <p className="mt-0.5 text-[11px] opacity-90">
                  Il documento contiene formattazione o tabelle: il salvataggio da Editor Zeno sostituisce il corpo con il testo modificato. Per preservare stili complessi usa «Apri su Google».
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmSaveOpen(false)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-200"
            >
              Annulla
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleConfirmSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Conferma e salva
            </button>
          </div>
        </div>
      )}

      <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-[#0F6CBD]" />
            <span className="text-xs font-medium">Caricamento documento tramite Google Docs API…</span>
          </div>
        ) : errorMsg ? (
          <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-white p-5 text-center shadow-xs dark:border-rose-900/50 dark:bg-slate-900">
            <AlertTriangle className="mx-auto h-7 w-7 text-rose-500" />
            <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
              Impossibile leggere il documento in Zeno
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{errorMsg}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void loadDocument()}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Riprova
              </button>
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Apri su Google Docs
              </a>
            </div>
          </div>
        ) : mode === 'edit' ? (
          <div className="mx-auto flex h-full max-w-4xl flex-col gap-2">
            {docContent?.hasRichElements && (
              <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                Modalità testo semplice: le modifiche verranno salvate su Google Docs dopo la tua conferma. Per formattazione avanzata o commenti apri il documento su Google.
              </div>
            )}
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Scrivi il contenuto del documento..."
              className="min-h-[420px] w-full flex-1 resize-none rounded-xl border border-slate-200 bg-white p-6 font-sans text-sm leading-relaxed text-slate-900 shadow-xs focus:border-[#0F6CBD] focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        ) : (
          <article
            className={
              docContent?.hasRichElements
                ? 'mx-auto max-w-4xl rounded-xl border border-[var(--zeno-border)] bg-white px-7 py-8 text-slate-900 shadow-xs'
                : 'mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white px-7 py-8 shadow-xs dark:border-slate-800 dark:bg-slate-900'
            }
            style={
              docContent?.hasRichElements && docContent.backgroundColor
                ? { backgroundColor: docContent.backgroundColor }
                : undefined
            }
          >
            <h2
              className={
                docContent?.hasRichElements
                  ? 'mb-5 border-b border-slate-200/80 pb-3 font-display text-xl font-bold text-slate-900'
                  : 'mb-5 border-b border-slate-100 pb-3 font-display text-xl font-bold text-slate-900 dark:border-slate-800 dark:text-white'
              }
            >
              {docContent?.title || documentTitle}
            </h2>
            {sanitizedHtml && docContent?.plainText.trim() ? (
              <div
                className={
                  docContent.hasRichElements
                    ? 'max-w-none text-sm leading-relaxed text-slate-900 [&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-3.5 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:mb-1 [&_h4]:mt-2.5 [&_h4]:text-base [&_h4]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-0.5 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:p-2 [&_td]:align-top [&_a]:text-[#0F6CBD] [&_a]:underline'
                    : 'prose prose-sm max-w-none text-slate-800 dark:prose-invert dark:text-slate-200 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-200 [&_td]:p-2 dark:[&_td]:border-slate-700 [&_a]:text-[#0F6CBD] [&_a]:underline'
                }
                dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
              />
            ) : (
              <p className="text-xs italic text-slate-500 dark:text-slate-400">
                Documento vuoto. Passa a «Modifica testo» per iniziare a scrivere.
              </p>
            )}
          </article>
        )}
      </div>
    </div>
  );
};

interface NativeSheetEditorProps {
  token: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  initialGid?: string;
  externalUrl: string;
  refreshNonce?: number;
  isEdgeNotice?: boolean;
  onSwitchToGoogleIframe?: () => void;
  onTitleResolved?: (title: string) => void;
  onAuthExpired: () => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

export const NativeSheetEditor: React.FC<NativeSheetEditorProps> = ({
  token,
  spreadsheetId,
  spreadsheetTitle,
  initialGid,
  externalUrl,
  refreshNonce = 0,
  isEdgeNotice = false,
  onSwitchToGoogleIframe,
  onTitleResolved,
  onAuthExpired,
  onNotify,
}) => {
  const [tabs, setTabs] = useState<Array<{ sheetId: number; title: string }>>([]);
  const [activeTab, setActiveTab] = useState<string>('');
  const [rows, setRows] = useState<string[][]>(() => normalizeGrid([]));
  const [originalRows, setOriginalRows] = useState<string[][]>(() => normalizeGrid([]));
  const [cellStyles, setCellStyles] = useState<(SpreadsheetCellStyle | null)[][]>([]);
  const [merges, setMerges] = useState<SpreadsheetMergeRange[]>([]);
  const [colWidths, setColWidths] = useState<number[]>([]);
  const [rowHeights, setRowHeights] = useState<number[]>([]);
  const [hasFormatting, setHasFormatting] = useState(false);
  const [editingCell, setEditingCell] = useState<{ r: number; c: number } | null>(null);
  const [originalDataShape, setOriginalDataShape] = useState<{ rows: number; cols: number }>({
    rows: 0,
    cols: 0,
  });
  const [resolvedTitle, setResolvedTitle] = useState(spreadsheetTitle);
  const [loading, setLoading] = useState(true);
  const [loadingTab, setLoadingTab] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<string | null>(null);
  const [localReload, setLocalReload] = useState(0);

  const loadTabValues = useCallback(
    async (tabTitle: string) => {
      setLoadingTab(true);
      setErrorMsg(null);
      setConfirmSaveOpen(false);
      setPendingTabSwitch(null);
      setEditingCell(null);
      try {
        const res = await getGoogleSpreadsheetGrid(token, spreadsheetId, tabTitle || undefined);
        const raw = res.values || [];
        const origCols = raw.reduce((acc, r) => Math.max(acc, r.length), 0);
        setOriginalDataShape({ rows: raw.length, cols: origCols });
        const normalized = normalizeGrid(raw, Math.max(15, raw.length + 3), Math.max(6, origCols + 1));
        setRows(normalized);
        setOriginalRows(normalized.map((r) => [...r]));
        setCellStyles(res.styles || []);
        setMerges(res.merges || []);
        setColWidths(res.colWidths || []);
        setRowHeights(res.rowHeights || []);
        setHasFormatting(Boolean(res.hasFormatting));
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Impossibile leggere i dati del foglio tramite Google Sheets API.'
          );
        }
      } finally {
        setLoadingTab(false);
      }
    },
    [token, spreadsheetId, onAuthExpired]
  );

  const loadSpreadsheet = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setConfirmSaveOpen(false);
    setPendingTabSwitch(null);
    try {
      const meta = await getGoogleSpreadsheetMetadata(token, spreadsheetId);
      setResolvedTitle(meta.title || spreadsheetTitle);
      if (meta.title && onTitleResolved) {
        onTitleResolved(meta.title);
      }
      const nextTabs = meta.sheets.length
        ? meta.sheets
        : meta.sheetTitles.map((t, i) => ({ sheetId: i, title: t }));
      setTabs(nextTabs);

      let chosenTab = nextTabs[0]?.title || '';
      if (initialGid) {
        const numericGid = Number(initialGid);
        const matched = nextTabs.find((t) => t.sheetId === numericGid);
        if (matched) chosenTab = matched.title;
      }
      setActiveTab(chosenTab);
      await loadTabValues(chosenTab);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile caricare il foglio tramite Google Sheets API.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [token, spreadsheetId, spreadsheetTitle, initialGid, onAuthExpired, onTitleResolved, loadTabValues]);

  useEffect(() => {
    void loadSpreadsheet();
  }, [loadSpreadsheet, refreshNonce, localReload]);

  const isDirty = useMemo(() => {
    if (rows.length !== originalRows.length) return true;
    for (let r = 0; r < rows.length; r += 1) {
      const curRow = rows[r] || [];
      const origRow = originalRows[r] || [];
      if (curRow.length !== origRow.length) return true;
      for (let c = 0; c < curRow.length; c += 1) {
        if (curRow[c] !== origRow[c]) return true;
      }
    }
    return false;
  }, [rows, originalRows]);

  const colCount = rows[0]?.length || 0;

  const mergeLookup = useMemo(() => {
    const anchors = new Map<string, { rowSpan: number; colSpan: number }>();
    const covered = new Set<string>();
    for (const m of merges) {
      if (m.startRow >= rows.length || m.startCol >= colCount) continue;
      const clampedEndRow = Math.min(m.endRow, rows.length);
      const clampedEndCol = Math.min(m.endCol, colCount);
      const rowSpan = clampedEndRow - m.startRow;
      const colSpan = clampedEndCol - m.startCol;
      if (rowSpan <= 1 && colSpan <= 1) continue;
      anchors.set(`${m.startRow}:${m.startCol}`, { rowSpan, colSpan });
      for (let r = m.startRow; r < clampedEndRow; r += 1) {
        for (let c = m.startCol; c < clampedEndCol; c += 1) {
          if (r === m.startRow && c === m.startCol) continue;
          covered.add(`${r}:${c}`);
        }
      }
    }
    return { anchors, covered };
  }, [merges, rows.length, colCount]);

  const row0HasCustomStyle = useMemo(() => {
    const r0 = cellStyles[0];
    if (!r0) return false;
    return r0.some(
      (s) =>
        Boolean(
          s &&
            ((s.backgroundColor && s.backgroundColor.toLowerCase() !== '#ffffff') ||
              (s.color && s.color.toLowerCase() !== '#000000') ||
              s.fontWeight === 'bold' ||
              s.textAlign === 'center' ||
              s.textAlign === 'right')
        )
    );
  }, [cellStyles]);

  const handleTabClick = (tabTitle: string) => {
    if (tabTitle === activeTab || loadingTab) return;
    if (isDirty) {
      setPendingTabSwitch(tabTitle);
      return;
    }
    setActiveTab(tabTitle);
    void loadTabValues(tabTitle);
  };

  const handleConfirmTabSwitch = () => {
    if (!pendingTabSwitch) return;
    const target = pendingTabSwitch;
    setPendingTabSwitch(null);
    setActiveTab(target);
    void loadTabValues(target);
  };

  const computePayloadRows = (): string[][] => {
    let lastNonEmptyRow = -1;
    let lastNonEmptyCol = -1;
    rows.forEach((row, rIdx) => {
      row.forEach((cell, cIdx) => {
        if (cell !== '') {
          if (rIdx > lastNonEmptyRow) lastNonEmptyRow = rIdx;
          if (cIdx > lastNonEmptyCol) lastNonEmptyCol = cIdx;
        }
      });
    });

    const targetRows = Math.max(1, lastNonEmptyRow + 1, originalDataShape.rows);
    const targetCols = Math.max(1, lastNonEmptyCol + 1, originalDataShape.cols);

    const payload: string[][] = [];
    for (let r = 0; r < targetRows; r += 1) {
      const src = rows[r] || [];
      const outRow: string[] = [];
      for (let c = 0; c < targetCols; c += 1) {
        outRow.push(src[c] ?? '');
      }
      payload.push(outRow);
    }
    return payload;
  };

  const handleConfirmSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const payload = computePayloadRows();
      await updateGoogleSpreadsheetValues(token, spreadsheetId, activeTab || undefined, payload);
      setConfirmSaveOpen(false);
      await loadTabValues(activeTab);
      onNotify?.(
        `Foglio "${resolvedTitle}"${activeTab ? ` (${activeTab})` : ''} salvato su Google Sheets.`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossibile salvare il foglio su Google Sheets.';
        onNotify?.(msg, 'error');
        setConfirmSaveOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--zeno-canvas)]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--zeno-border)] bg-[var(--zeno-surface)] px-4 py-2 text-xs">
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Editor Zeno (Sheets API)
          </span>
          {isEdgeNotice && (
            <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-400">
              · Attivo su Microsoft Edge per evitare il blocco Google 400 dell’iframe
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loading || loadingTab}
            onClick={() =>
              setRows((prev) => [...prev, new Array(Math.max(1, prev[0]?.length || 6)).fill('')])
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3 w-3" />
            Riga
          </button>

          <button
            type="button"
            disabled={loading || loadingTab}
            onClick={() => setRows((prev) => prev.map((r) => [...r, '']))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3 w-3" />
            Colonna
          </button>

          <button
            type="button"
            disabled={!isDirty || saving || loading || loadingTab}
            onClick={() => setConfirmSaveOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
            Salva su Google Sheets
          </button>

          <button
            type="button"
            onClick={() => setLocalReload((n) => n + 1)}
            disabled={loading || loadingTab}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="Ricarica valori da Google Sheets"
          >
            <RefreshCw className={`h-3 w-3 ${loading || loadingTab ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>

          {onSwitchToGoogleIframe && (
            <button
              type="button"
              onClick={onSwitchToGoogleIframe}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title="Prova comunque a caricare l'iframe ufficiale Google"
            >
              Iframe Google
            </button>
          )}

          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ExternalLink className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            Apri su Google
          </a>
        </div>
      </div>

      {tabs.length > 0 && (
        <div className="zeno-scroll flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/70">
          {tabs.map((tab) => {
            const isActive = tab.title === activeTab;
            return (
              <button
                key={`${tab.sheetId}-${tab.title}`}
                type="button"
                onClick={() => handleTabClick(tab.title)}
                className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  isActive
                    ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                {tab.title}
              </button>
            );
          })}
        </div>
      )}

      {pendingTabSwitch && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-100">
          <span>
            Hai modifiche non salvate in «{activeTab}». Vuoi passare comunque alla scheda «{pendingTabSwitch}» scartandole?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingTabSwitch(null)}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-amber-800 dark:bg-slate-900 dark:text-slate-200"
            >
              Resta qui
            </button>
            <button
              type="button"
              onClick={handleConfirmTabSwitch}
              className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Scarta e cambia scheda
            </button>
          </div>
        </div>
      )}

      {confirmSaveOpen && (
        <div
          role="alertdialog"
          aria-modal="false"
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-100"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span>
              Confermi di salvare le modifiche sulla scheda{' '}
              <strong>“{activeTab || 'principale'}”</strong> del foglio{' '}
              <strong>“{resolvedTitle}”</strong> su Google Sheets?
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmSaveOpen(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
              Annulla
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleConfirmSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Conferma e salva
            </button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-3">
        {loading || loadingTab ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="text-xs font-medium">Caricamento foglio tramite Google Sheets API…</span>
          </div>
        ) : errorMsg ? (
          <div className="mx-auto mt-8 max-w-lg rounded-xl border border-rose-200 bg-white p-5 text-center shadow-xs dark:border-rose-900/50 dark:bg-slate-900">
            <AlertTriangle className="mx-auto h-7 w-7 text-rose-500" />
            <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
              Impossibile leggere il foglio in Zeno
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{errorMsg}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void loadSpreadsheet()}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Riprova
              </button>
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Apri su Google Sheets
              </a>
            </div>
          </div>
        ) : (
          <div
            className={
              hasFormatting
                ? 'overflow-auto rounded-xl border border-[var(--zeno-border)] bg-white shadow-xs'
                : 'overflow-auto rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900'
            }
          >
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-[10px] font-semibold text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                  <th className="sticky left-0 top-0 z-20 w-10 border-b border-r border-slate-200 bg-slate-100 px-2 py-1.5 text-center dark:border-slate-800 dark:bg-slate-950">
                    #
                  </th>
                  {Array.from({ length: colCount }).map((_, cIdx) => {
                    const widthPx = colWidths[cIdx];
                    return (
                      <th
                        key={cIdx}
                        style={widthPx ? { width: widthPx, minWidth: widthPx } : undefined}
                        className={`sticky top-0 z-10 border-b border-r border-slate-200 bg-slate-100 px-2 py-1.5 text-center dark:border-slate-800 dark:bg-slate-950 ${
                          widthPx ? '' : 'min-w-[130px]'
                        }`}
                      >
                        {colIndexToLetter(cIdx)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => {
                  const rowHeightPx = rowHeights[rIdx];
                  const useFallbackHeaderTint = rIdx === 0 && !hasFormatting && !row0HasCustomStyle;
                  return (
                    <tr
                      key={rIdx}
                      style={rowHeightPx ? { height: rowHeightPx } : undefined}
                      className={
                        useFallbackHeaderTint
                          ? 'bg-emerald-50/40 font-semibold dark:bg-emerald-950/20'
                          : hasFormatting
                          ? 'border-t border-slate-200/70'
                          : 'border-t border-slate-100 dark:border-slate-800/80'
                      }
                    >
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-[10px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                        {rIdx + 1}
                      </td>
                      {row.map((cell, cIdx) => {
                        const key = `${rIdx}:${cIdx}`;
                        if (mergeLookup.covered.has(key)) return null;
                        const span = mergeLookup.anchors.get(key);
                        const style = cellStyles[rIdx]?.[cIdx] || null;
                        const widthPx = colWidths[cIdx];
                        const isEditing =
                          editingCell?.r === rIdx && editingCell?.c === cIdx;

                        const explicitBg = style?.backgroundColor;
                        const effectiveBg = explicitBg || (hasFormatting ? '#ffffff' : undefined);
                        let effectiveFg = style?.color;
                        if (effectiveFg && effectiveBg) {
                          const contrast = getContrastRatio(effectiveFg, effectiveBg);
                          if (contrast < 2) {
                            effectiveFg =
                              getHexLuminance(effectiveBg) > 0.5 ? '#0F172A' : '#FFFFFF';
                          }
                        } else if (!effectiveFg && explicitBg) {
                          effectiveFg =
                            getHexLuminance(explicitBg) > 0.5 ? '#0F172A' : '#FFFFFF';
                        } else if (!effectiveFg && hasFormatting) {
                          effectiveFg = '#0F172A';
                        }

                        const tdStyle: React.CSSProperties = {
                          ...(widthPx && !span ? { width: widthPx, minWidth: widthPx } : {}),
                          ...(explicitBg ? { backgroundColor: explicitBg } : {}),
                          ...(style?.borderTop ? { borderTop: style.borderTop } : {}),
                          ...(style?.borderRight ? { borderRight: style.borderRight } : {}),
                          ...(style?.borderBottom ? { borderBottom: style.borderBottom } : {}),
                          ...(style?.borderLeft ? { borderLeft: style.borderLeft } : {}),
                          ...(style?.verticalAlign ? { verticalAlign: style.verticalAlign } : {}),
                        };

                        const textStyle: React.CSSProperties = {
                          ...(effectiveFg ? { color: effectiveFg } : {}),
                          ...(style?.fontWeight ? { fontWeight: style.fontWeight } : {}),
                          ...(style?.fontStyle ? { fontStyle: style.fontStyle } : {}),
                          ...(style?.textDecoration ? { textDecoration: style.textDecoration } : {}),
                          ...(style?.fontSize
                            ? { fontSize: `${Math.max(9, Math.min(28, style.fontSize))}px` }
                            : {}),
                          ...(style?.fontFamily ? { fontFamily: style.fontFamily } : {}),
                          ...(style?.textAlign ? { textAlign: style.textAlign } : {}),
                        };

                        const isWrap = style?.wrapStrategy === 'WRAP';

                        return (
                          <td
                            key={cIdx}
                            rowSpan={span?.rowSpan}
                            colSpan={span?.colSpan}
                            style={tdStyle}
                            onClick={() => setEditingCell({ r: rIdx, c: cIdx })}
                            className={`relative p-0 ${
                              widthPx && !span ? '' : 'min-w-[130px]'
                            } ${
                              style?.borderRight
                                ? ''
                                : hasFormatting
                                ? 'border-r border-slate-200/70'
                                : 'border-r border-slate-100 dark:border-slate-800/80'
                            } ${isEditing ? 'ring-2 ring-inset ring-[var(--zeno-accent)]' : ''}`}
                          >
                            {isEditing ? (
                              <input
                                type="text"
                                autoFocus
                                value={cell}
                                aria-label={`Cella ${colIndexToLetter(cIdx)}${rIdx + 1}`}
                                style={textStyle}
                                onBlur={() =>
                                  setEditingCell((cur) =>
                                    cur && cur.r === rIdx && cur.c === cIdx ? null : cur
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape' || e.key === 'Enter') {
                                    setEditingCell(null);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    const nextCol = e.shiftKey ? cIdx - 1 : cIdx + 1;
                                    if (nextCol >= 0 && nextCol < colCount) {
                                      setEditingCell({ r: rIdx, c: nextCol });
                                    } else {
                                      setEditingCell(null);
                                    }
                                  }
                                }}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setRows((prev) =>
                                    prev.map((r, ri) =>
                                      ri === rIdx
                                        ? r.map((c, ci) => (ci === cIdx ? nextVal : c))
                                        : r
                                    )
                                  );
                                }}
                                className={`w-full bg-transparent px-2.5 py-1.5 text-xs focus:outline-none ${
                                  hasFormatting
                                    ? ''
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              />
                            ) : (
                              <div
                                role="button"
                                tabIndex={0}
                                aria-label={`Cella ${colIndexToLetter(cIdx)}${rIdx + 1}`}
                                onFocus={() => setEditingCell({ r: rIdx, c: cIdx })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setEditingCell({ r: rIdx, c: cIdx });
                                  }
                                }}
                                style={textStyle}
                                className={`min-h-[26px] w-full cursor-text px-2.5 py-1.5 text-xs ${
                                  isWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-nowrap'
                                } ${
                                  hasFormatting
                                    ? ''
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {cell || '\u00A0'}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface NativePresentationPreviewProps {
  token: string;
  fileId: string;
  title: string;
  externalUrl: string;
  refreshNonce?: number;
  isEdgeNotice?: boolean;
  onSwitchToGoogleIframe?: () => void;
  onAuthExpired: () => void;
}

export const NativePresentationPreview: React.FC<NativePresentationPreviewProps> = ({
  token,
  fileId,
  title,
  externalUrl,
  refreshNonce = 0,
  isEdgeNotice = false,
  onSwitchToGoogleIframe,
  onAuthExpired,
}) => {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localReload, setLocalReload] = useState(0);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setErrorMsg(null);

    void exportPresentationAsPdfBlob(token, fileId)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setPdfUrl(createdUrl);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Impossibile generare l’anteprima PDF della presentazione.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [token, fileId, refreshNonce, localReload, onAuthExpired]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F5F7FA] dark:bg-slate-950">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
            <Presentation className="h-3.5 w-3.5" />
            Anteprima Zeno (PDF da Drive API)
          </span>
          {isEdgeNotice && (
            <span className="hidden text-[11px] text-slate-500 sm:inline dark:text-slate-400">
              · Evita il blocco Google 400 dell’iframe su Microsoft Edge
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setLocalReload((n) => n + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
          {onSwitchToGoogleIframe && (
            <button
              type="button"
              onClick={onSwitchToGoogleIframe}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Iframe Google
            </button>
          )}
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ExternalLink className="h-3 w-3 text-amber-600 dark:text-amber-400" />
            Modifica su Google
          </a>
        </div>
      </div>

      <div className="min-h-0 flex-1 bg-white dark:bg-slate-950">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
            <span className="text-xs font-medium">Caricamento anteprima presentazione…</span>
          </div>
        ) : errorMsg || !pdfUrl ? (
          <div className="mx-auto mt-10 max-w-md rounded-xl border border-rose-200 bg-white p-5 text-center shadow-xs dark:border-rose-900/50 dark:bg-slate-900">
            <AlertTriangle className="mx-auto h-7 w-7 text-rose-500" />
            <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
              Anteprima interna non disponibile
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {errorMsg || 'Usa «Modifica su Google» per aprire la presentazione.'}
            </p>
            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Apri su Google Presentazioni
            </a>
          </div>
        ) : (
          <iframe src={pdfUrl} title={title} className="h-full w-full border-0 bg-white" />
        )}
      </div>
    </div>
  );
};
