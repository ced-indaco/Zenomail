import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  appendGoogleSpreadsheetRow,
  createGoogleSpreadsheet,
  getGoogleSpreadsheetMetadata,
  getGoogleSpreadsheetValues,
  type GoogleSpreadsheetSummary,
  listGoogleSpreadsheets,
  updateGoogleSpreadsheetSingleRow,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { extractSheetRowFromEmail } from '../lib/geminiClient';
import { normalizeEmailKey } from '../lib/presenceService';
import type { WorkspaceDocLink } from '../lib/workspaceLinks';

export interface EmailToSheetSource {
  subject: string;
  fromLabel: string;
  dateLabel: string;
  fullText: string;
  selectedText: string;
}

interface EmailToSheetModalProps {
  token: string;
  userEmail: string;
  source: EmailToSheetSource | null;
  onClose: () => void;
  onOpenSheetInDrawer: (link: WorkspaceDocLink) => void;
  onAuthExpired: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

interface RememberedSheetChoice {
  spreadsheetId: string;
  spreadsheetName: string;
  sheetTitle: string;
}

function getStorageKey(userEmail: string): string {
  return `zeno_last_export_sheet_v1_${normalizeEmailKey(userEmail || 'default')}`;
}

function loadRememberedSheet(userEmail: string): RememberedSheetChoice | null {
  try {
    const raw = localStorage.getItem(getStorageKey(userEmail));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedSheetChoice>;
    if (!parsed.spreadsheetId) return null;
    return {
      spreadsheetId: String(parsed.spreadsheetId),
      spreadsheetName: String(parsed.spreadsheetName || ''),
      sheetTitle: String(parsed.sheetTitle || ''),
    };
  } catch {
    return null;
  }
}

function saveRememberedSheet(userEmail: string, choice: RememberedSheetChoice): void {
  try {
    localStorage.setItem(getStorageKey(userEmail), JSON.stringify(choice));
  } catch {
    // ignore storage errors
  }
}

function colIndexLabel(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export const EmailToSheetModal: React.FC<EmailToSheetModalProps> = ({
  token,
  userEmail,
  source,
  onClose,
  onOpenSheetInDrawer,
  onAuthExpired,
  onNotify,
}) => {
  const [sourceScope, setSourceScope] = useState<'selection' | 'full'>('full');
  const [searchQuery, setSearchQuery] = useState('');
  const [spreadsheets, setSpreadsheets] = useState<GoogleSpreadsheetSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  const [creatingNew, setCreatingNew] = useState(false);
  const [newSheetName, setNewSheetName] = useState('');
  const [savingNewSheet, setSavingNewSheet] = useState(false);

  const [selectedSheet, setSelectedSheet] = useState<GoogleSpreadsheetSummary | null>(null);
  const [sheetTitles, setSheetTitles] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState('');
  const [loadingTab, setLoadingTab] = useState(false);

  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [hasExistingHeaders, setHasExistingHeaders] = useState(false);
  const [writeHeaderRow, setWriteHeaderRow] = useState(true);
  const [headers, setHeaders] = useState<string[]>([]);
  const [values, setValues] = useState<string[]>([]);
  const [aiSummary, setAiSummary] = useState('');
  const [userNote, setUserNote] = useState('');
  const [extracting, setExtracting] = useState(false);

  const [insertMode, setInsertMode] = useState<'append' | 'row'>('append');
  const [targetRowInput, setTargetRowInput] = useState('2');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedResult, setSavedResult] = useState<{
    spreadsheetId: string;
    spreadsheetName: string;
    sheetTitle: string;
    updatedRange: string;
    rowNumber: number | null;
  } | null>(null);

  const searchTimerRef = useRef<number | null>(null);
  const autoExtractedKeyRef = useRef<string>('');

  const hasSelection = Boolean(source?.selectedText && source.selectedText.trim().length > 0);
  const effectiveSourceText = useMemo(() => {
    if (!source) return '';
    return sourceScope === 'selection' && hasSelection
      ? source.selectedText.trim()
      : source.fullText.trim();
  }, [source, sourceScope, hasSelection]);

  const sourceScopeRef = useRef<'selection' | 'full'>(sourceScope);
  const effectiveSourceTextRef = useRef<string>(effectiveSourceText);
  sourceScopeRef.current = sourceScope;
  effectiveSourceTextRef.current = effectiveSourceText;

  const emailMeta = useMemo(() => {
    if (!source) return '';
    return [
      `Oggetto: ${source.subject || '(senza oggetto)'}`,
      `Mittente: ${source.fromLabel || 'sconosciuto'}`,
      source.dateLabel ? `Data email: ${source.dateLabel}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }, [source]);

  const nextAppendRow = useMemo(() => {
    if (sheetRows.length === 0) return writeHeaderRow ? 2 : 1;
    return sheetRows.length + 1;
  }, [sheetRows.length, writeHeaderRow]);

  const targetRowNumber = useMemo(() => {
    const n = Number.parseInt(targetRowInput, 10);
    return Number.isFinite(n) && n >= 1 ? n : nextAppendRow;
  }, [targetRowInput, nextAppendRow]);

  const targetRowHasExistingData = useMemo(() => {
    if (insertMode !== 'row') return false;
    const row = sheetRows[targetRowNumber - 1];
    return Boolean(row && row.some((c) => c.trim().length > 0));
  }, [insertMode, sheetRows, targetRowNumber]);

  const runExtraction = useCallback(
    async (
      cols: string[],
      rowsSnapshot: string[][],
      noteOverride?: string
    ) => {
      const activeSourceText = effectiveSourceTextRef.current.trim();
      if (!source || !activeSourceText) return;
      setExtracting(true);
      setErrorMsg('');
      setSavedResult(null);
      try {
        const result = await extractSheetRowFromEmail(token, {
          sourceText: activeSourceText,
          emailMeta,
          headers: cols,
          sampleRows: rowsSnapshot.slice(1, 4),
          userNote: noteOverride !== undefined ? noteOverride : userNote,
        });
        setHeaders(result.headers);
        setValues(result.values);
        setAiSummary(result.summary);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          onClose();
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Errore durante l’estrazione con AI.';
        setErrorMsg(msg);
        if (cols.length > 0) {
          setHeaders(cols);
          setValues((prev) => (prev.length === cols.length ? prev : cols.map(() => '')));
        } else if (headers.length === 0) {
          const fallbackCols = ['Data', 'Mittente', 'Oggetto', 'Importo', 'Note'];
          setHeaders(fallbackCols);
          setValues(fallbackCols.map(() => ''));
        }
      } finally {
        setExtracting(false);
      }
    },
    [source, token, emailMeta, userNote, onAuthExpired, onClose, headers.length]
  );

  const loadTabData = useCallback(
    async (
      sheet: GoogleSpreadsheetSummary,
      tabTitle: string,
      shouldAutoExtract: boolean
    ) => {
      setLoadingTab(true);
      setErrorMsg('');
      setSavedResult(null);
      try {
        const res = await getGoogleSpreadsheetValues(token, sheet.id, tabTitle);
        const rows = res.values || [];
        setSheetRows(rows);
        const rawFirst = rows[0] || [];
        // Trim trailing empty header slots
        let lastNonEmpty = rawFirst.length - 1;
        while (lastNonEmpty >= 0 && !rawFirst[lastNonEmpty].trim()) {
          lastNonEmpty -= 1;
        }
        const detectedHeaders =
          lastNonEmpty >= 0
            ? rawFirst
                .slice(0, lastNonEmpty + 1)
                .map((h, i) => h.trim() || `Colonna ${colIndexLabel(i)}`)
            : [];
        const hasHdr = detectedHeaders.length > 0;
        setHasExistingHeaders(hasHdr);
        setWriteHeaderRow(!hasHdr);
        setHeaders(detectedHeaders);
        setValues(detectedHeaders.map(() => ''));
        setAiSummary('');
        setTargetRowInput(String(rows.length > 0 ? rows.length + 1 : 2));

        saveRememberedSheet(userEmail, {
          spreadsheetId: sheet.id,
          spreadsheetName: sheet.name,
          sheetTitle: tabTitle,
        });

        const extractKey = `${sheet.id}::${tabTitle}::${sourceScopeRef.current}`;
        if (shouldAutoExtract && autoExtractedKeyRef.current !== extractKey) {
          autoExtractedKeyRef.current = extractKey;
          void runExtraction(detectedHeaders, rows);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          onClose();
          return;
        }
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile leggere le colonne del foglio selezionato.'
        );
      } finally {
        setLoadingTab(false);
      }
    },
    [token, userEmail, runExtraction, onAuthExpired, onClose]
  );

  const selectSpreadsheet = useCallback(
    async (sheet: GoogleSpreadsheetSummary, preferredTab?: string) => {
      setSelectedSheet(sheet);
      setSheetTitles([]);
      setActiveTab('');
      setSheetRows([]);
      setHeaders([]);
      setValues([]);
      setAiSummary('');
      setSavedResult(null);
      setErrorMsg('');
      setLoadingTab(true);
      try {
        const meta = await getGoogleSpreadsheetMetadata(token, sheet.id);
        const tabs = meta.sheetTitles.length > 0 ? meta.sheetTitles : ['Foglio1'];
        setSheetTitles(tabs);
        const chosenTab =
          preferredTab && tabs.includes(preferredTab) ? preferredTab : tabs[0];
        setActiveTab(chosenTab);
        await loadTabData(sheet, chosenTab, true);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          onClose();
          return;
        }
        setLoadingTab(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile aprire i dettagli di questo Foglio Google.'
        );
      }
    },
    [token, loadTabData, onAuthExpired, onClose]
  );

  // Initialize modal state whenever a new email source opens it
  useEffect(() => {
    if (!source) return;
    const initialScope: 'selection' | 'full' = source.selectedText.trim() ? 'selection' : 'full';
    sourceScopeRef.current = initialScope;
    effectiveSourceTextRef.current =
      initialScope === 'selection' ? source.selectedText.trim() : source.fullText.trim();
    setSourceScope(initialScope);
    setSearchQuery('');
    setCreatingNew(false);
    setNewSheetName('');
    setUserNote('');
    setInsertMode('append');
    setSavedResult(null);
    setErrorMsg('');
    autoExtractedKeyRef.current = '';

    const remembered = loadRememberedSheet(userEmail);
    let cancelled = false;
    setLoadingList(true);
    void listGoogleSpreadsheets(token, '')
      .then((res) => {
        if (cancelled) return;
        setSpreadsheets(res.files);
        if (remembered) {
          const found = res.files.find((f) => f.id === remembered.spreadsheetId);
          if (found) {
            void selectSpreadsheet(found, remembered.sheetTitle);
            return;
          }
        }
        setSelectedSheet(null);
        setSheetTitles([]);
        setActiveTab('');
        setHeaders([]);
        setValues([]);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          onClose();
          return;
        }
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossibile caricare l’elenco dei Fogli Google.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // Debounced spreadsheet search in Drive
  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      setLoadingList(true);
      void listGoogleSpreadsheets(token, q.trim())
        .then((res) => setSpreadsheets(res.files))
        .catch(() => {})
        .finally(() => setLoadingList(false));
    }, 300);
  };

  useEffect(() => {
    if (!source) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    };
  }, [source, onClose]);

  const handleCreateSpreadsheet = async () => {
    const title = newSheetName.trim();
    if (!title || savingNewSheet) return;
    setSavingNewSheet(true);
    setErrorMsg('');
    try {
      const created = await createGoogleSpreadsheet(token, title);
      setSpreadsheets((prev) => [created, ...prev.filter((f) => f.id !== created.id)]);
      setCreatingNew(false);
      setNewSheetName('');
      await selectSpreadsheet(created);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        onClose();
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Errore durante la creazione del Foglio Google.'
      );
    } finally {
      setSavingNewSheet(false);
    }
  };

  const handleSaveRow = async () => {
    if (!selectedSheet || !activeTab || headers.length === 0 || submitting) return;
    const cleanHeaders = headers.map((h, i) => h.trim() || `Colonna ${colIndexLabel(i)}`);
    const cleanValues = cleanHeaders.map((_, i) => (values[i] ?? '').trim());
    if (cleanValues.every((v) => !v)) {
      setErrorMsg('Compila almeno un campo prima di salvare la riga.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      let updatedRange = '';
      let rowNumber: number | null = null;

      if (!hasExistingHeaders && writeHeaderRow) {
        await updateGoogleSpreadsheetSingleRow(token, selectedSheet.id, activeTab, 1, cleanHeaders);
        setHasExistingHeaders(true);
        const destRow = insertMode === 'row' && targetRowNumber >= 2 ? targetRowNumber : 2;
        const res = await updateGoogleSpreadsheetSingleRow(
          token,
          selectedSheet.id,
          activeTab,
          destRow,
          cleanValues
        );
        updatedRange = res.updatedRange;
        rowNumber = res.updatedRowNumber;
        setSheetRows([cleanHeaders, cleanValues]);
      } else if (insertMode === 'row') {
        const res = await updateGoogleSpreadsheetSingleRow(
          token,
          selectedSheet.id,
          activeTab,
          targetRowNumber,
          cleanValues
        );
        updatedRange = res.updatedRange;
        rowNumber = res.updatedRowNumber;
        setSheetRows((prev) => {
          const next = [...prev];
          next[targetRowNumber - 1] = cleanValues;
          return next;
        });
      } else {
        const res = await appendGoogleSpreadsheetRow(
          token,
          selectedSheet.id,
          activeTab,
          cleanValues
        );
        updatedRange = res.updatedRange;
        rowNumber = res.updatedRowNumber;
        setSheetRows((prev) => [...prev, cleanValues]);
      }

      setSavedResult({
        spreadsheetId: selectedSheet.id,
        spreadsheetName: selectedSheet.name,
        sheetTitle: activeTab,
        updatedRange,
        rowNumber,
      });
      onNotify(
        `Riga salvata su «${selectedSheet.name}» (${activeTab}${rowNumber ? `, riga ${rowNumber}` : ''}).`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        onClose();
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Impossibile scrivere la riga sul Foglio Google.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!source) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Invia dati email a Google Fogli"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/80">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
              <FileSpreadsheet className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                Invia dati a Google Fogli
              </h2>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {source.subject || '(senza oggetto)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-white"
            title="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-4">
          {/* Source scope selector (shown cleanly when user highlighted text) */}
          {hasSelection && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <span className="font-medium text-emerald-900 dark:text-emerald-200">
                Testo selezionato rilevato ({source.selectedText.trim().length} caratteri)
              </span>
              <div className="inline-flex rounded-lg border border-emerald-200 bg-white p-0.5 text-[11px] dark:border-emerald-800 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    sourceScopeRef.current = 'selection';
                    effectiveSourceTextRef.current = source.selectedText.trim();
                    setSourceScope('selection');
                  }}
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    sourceScope === 'selection'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Solo selezione
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sourceScopeRef.current = 'full';
                    effectiveSourceTextRef.current = source.fullText.trim();
                    setSourceScope('full');
                  }}
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    sourceScope === 'full'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Intera email
                </button>
              </div>
            </div>
          )}

          {/* 1. Target spreadsheet */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                1. Foglio Google di destinazione
              </label>
              <button
                type="button"
                onClick={() => {
                  setCreatingNew((v) => !v);
                  setNewSheetName(
                    source.subject ? `Raccolta — ${source.subject.slice(0, 40)}` : 'Nuovo registro email'
                  );
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
              >
                <Plus className="h-3 w-3" />
                {creatingNew ? 'Annulla nuovo' : 'Nuovo foglio'}
              </button>
            </div>

            {creatingNew && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-2 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                <input
                  type="text"
                  value={newSheetName}
                  onChange={(e) => setNewSheetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateSpreadsheet();
                  }}
                  placeholder="Nome del nuovo Foglio Google"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!newSheetName.trim() || savingNewSheet}
                  onClick={() => void handleCreateSpreadsheet()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {savingNewSheet && <Loader2 className="h-3 w-3 animate-spin" />}
                  Crea
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Cerca tra i tuoi Fogli Google…"
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="zeno-scroll max-h-32 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50 p-1 dark:border-slate-800 dark:bg-slate-950/50">
              {loadingList && spreadsheets.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Caricamento Fogli…
                </div>
              ) : spreadsheets.length === 0 ? (
                <p className="py-3 text-center text-xs text-slate-500">
                  Nessun Foglio trovato. Prova un altro nome o creane uno nuovo.
                </p>
              ) : (
                spreadsheets.slice(0, 20).map((sheet) => {
                  const active = selectedSheet?.id === sheet.id;
                  return (
                    <button
                      key={sheet.id}
                      type="button"
                      onClick={() => void selectSpreadsheet(sheet)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        active
                          ? 'bg-emerald-600 font-semibold text-white'
                          : 'text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 opacity-85" />
                        <span className="truncate">{sheet.name}</span>
                      </span>
                      {sheet.modifiedTime && (
                        <span
                          className={`shrink-0 text-[10px] ${
                            active ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {new Date(sheet.modifiedTime).toLocaleDateString('it-IT')}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 2. Sheet tab & target row */}
          {selectedSheet && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Scheda (tab)
                </label>
                <select
                  value={activeTab}
                  disabled={loadingTab || sheetTitles.length === 0}
                  onChange={(e) => {
                    const nextTab = e.target.value;
                    setActiveTab(nextTab);
                    void loadTabData(selectedSheet, nextTab, true);
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {sheetTitles.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Posizione inserimento
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex flex-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-950">
                    <button
                      type="button"
                      onClick={() => setInsertMode('append')}
                      className={`flex-1 rounded-md px-2 py-1 font-medium ${
                        insertMode === 'append'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      In fondo (riga {nextAppendRow})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInsertMode('row')}
                      className={`flex-1 rounded-md px-2 py-1 font-medium ${
                        insertMode === 'row'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Riga precisa
                    </button>
                  </div>
                  {insertMode === 'row' && (
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={targetRowInput}
                      onChange={(e) => setTargetRowInput(e.target.value)}
                      aria-label="Numero riga di destinazione"
                      className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {targetRowHasExistingData && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                La riga {targetRowNumber} contiene già dei dati e verrà sovrascritta.
              </span>
            </div>
          )}

          {/* 3. Column mapping & AI preview */}
          {selectedSheet && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    2. Mappatura colonne e anteprima
                  </p>
                  {aiSummary && !extracting && (
                    <p className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                      {aiSummary}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={loadingTab || extracting}
                  onClick={() =>
                    void runExtraction(hasExistingHeaders ? headers : [], sheetRows)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/50 dark:text-[#479EF5]"
                >
                  {extracting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {headers.length > 0 && values.some((v) => v)
                    ? 'Riestrai con AI'
                    : 'Estrai con AI'}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !extracting && !loadingTab) {
                      void runExtraction(hasExistingHeaders ? headers : [], sheetRows, userNote);
                    }
                  }}
                  placeholder="Indicazione facoltativa (es. «usa totale imponibile senza IVA»)"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                {userNote.trim() && (
                  <button
                    type="button"
                    disabled={extracting || loadingTab}
                    onClick={() =>
                      void runExtraction(hasExistingHeaders ? headers : [], sheetRows, userNote)
                    }
                    title="Applica indicazione e riestrai"
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>

              {loadingTab || extracting ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                  <span>
                    {loadingTab
                      ? 'Lettura intestazioni dal Foglio Google…'
                      : 'Estrazione e mappatura colonne con Gemini…'}
                  </span>
                </div>
              ) : headers.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Premi «Estrai con AI» per analizzare il testo e proporre automaticamente le colonne.
                </p>
              ) : (
                <div className="space-y-2">
                  {!hasExistingHeaders && (
                    <label className="flex items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={writeHeaderRow}
                        onChange={(e) => setWriteHeaderRow(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                      />
                      Foglio vuoto: scrivi anche queste intestazioni nella riga 1
                    </label>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {headers.map((colName, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="mb-1 flex items-center justify-between gap-1.5">
                          <span className="shrink-0 font-mono text-[10px] font-bold text-slate-400">
                            {colIndexLabel(idx)}
                          </span>
                          {hasExistingHeaders ? (
                            <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                              {colName}
                            </span>
                          ) : (
                            <input
                              type="text"
                              value={colName}
                              onChange={(e) =>
                                setHeaders((prev) =>
                                  prev.map((h, i) => (i === idx ? e.target.value : h))
                                )
                              }
                              className="min-w-0 flex-1 rounded border border-transparent px-1 py-0 text-[11px] font-semibold text-slate-800 hover:border-slate-200 focus:border-emerald-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                            />
                          )}
                          {!hasExistingHeaders && headers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                setHeaders((prev) => prev.filter((_, i) => i !== idx));
                                setValues((prev) => prev.filter((_, i) => i !== idx));
                              }}
                              title="Rimuovi colonna"
                              className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          value={values[idx] ?? ''}
                          onChange={(e) =>
                            setValues((prev) =>
                              headers.map((_, i) => (i === idx ? e.target.value : prev[i] ?? ''))
                            )
                          }
                          placeholder="—"
                          className="w-full rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    ))}
                  </div>

                  {!hasExistingHeaders && headers.length < 16 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaders((prev) => [...prev, `Colonna ${colIndexLabel(prev.length)}`]);
                        setValues((prev) => [...prev, '']);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      <Plus className="h-3 w-3" />
                      Aggiungi colonna
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {savedResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
              <span className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                Salvato in «{savedResult.spreadsheetName}» · {savedResult.updatedRange}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const id = savedResult.spreadsheetId;
                    const name = savedResult.spreadsheetName;
                    onClose();
                    onOpenSheetInDrawer({
                      key: `spreadsheets:${id}`,
                      kind: 'spreadsheets',
                      fileId: id,
                      label: name,
                      originalUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  <PanelRightOpen className="h-3 w-3" />
                  Apri foglio qui
                </button>
                <a
                  href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(
                    savedResult.spreadsheetId
                  )}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-300"
                >
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {savedResult ? 'Chiudi' : 'Annulla'}
          </button>
          <button
            type="button"
            disabled={!selectedSheet || !activeTab || headers.length === 0 || extracting || loadingTab || submitting}
            onClick={() => void handleSaveRow()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            {insertMode === 'row'
              ? `Scrivi su riga ${targetRowNumber}`
              : `Aggiungi riga (${nextAppendRow})`}
          </button>
        </div>
      </div>
    </div>
  );
};
