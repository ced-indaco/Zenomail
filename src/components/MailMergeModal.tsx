import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { askGeminiAssist } from '../lib/geminiClient';
import { OutgoingAttachment, sendEmail, WorkspaceAuthError } from '../lib/gmailApi';
import {
  getGoogleSpreadsheetMetadata,
  getGoogleSpreadsheetValues,
  GoogleSpreadsheetSummary,
  listGoogleSpreadsheets,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { EmailContactInput } from './EmailContactInput';

interface MailMergeModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  userEmail: string;
  signature?: string;
  contacts?: WorkspaceContact[];
  initialSpreadsheet?: GoogleSpreadsheetSummary | null;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onSentBatch?: () => void;
}

interface ParsedSheetRow {
  rowNumber: number; // 1-based sheet row
  cells: Record<string, string>;
}

type RowSendStatus = 'pending' | 'sending' | 'sent' | 'error';

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function interpolateTemplate(template: string, cells: Record<string, string>): string {
  const lowerLookup = new Map<string, string>();
  for (const [k, v] of Object.entries(cells)) {
    lowerLookup.set(k.trim().toLowerCase(), v);
  }
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, rawKey: string) => {
    const cleanKey = rawKey.trim();
    if (cleanKey in cells) return cells[cleanKey] ?? '';
    const lowerVal = lowerLookup.get(cleanKey.toLowerCase());
    return lowerVal ?? '';
  });
}

function renderBodyTextToHtml(text: string): string {
  const blocks = text.trim().split(/\n{2,}/);
  if (blocks.length === 0 || (blocks.length === 1 && !blocks[0])) return '<p></p>';
  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('\n');
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Impossibile leggere ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const MailMergeModal: React.FC<MailMergeModalProps> = ({
  open,
  onClose,
  token,
  signature = '',
  contacts = [],
  initialSpreadsheet = null,
  onAuthExpired,
  onNotify,
  onSentBatch,
}) => {
  // Spreadsheet list & selection
  const [spreadsheets, setSpreadsheets] = useState<GoogleSpreadsheetSummary[]>([]);
  const [sheetSearch, setSheetSearch] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const [showSheetPicker, setShowSheetPicker] = useState(!initialSpreadsheet);
  const [selectedSheet, setSelectedSheet] = useState<GoogleSpreadsheetSummary | null>(
    initialSpreadsheet
  );

  // Tabs & table data
  const [tabNames, setTabNames] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string>('');
  const [loadingValues, setLoadingValues] = useState(false);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<ParsedSheetRow[]>([]);

  // Mapping & row selection
  const [emailCol, setEmailCol] = useState<string>('');
  const [nameCol, setNameCol] = useState<string>('');
  const [selectedRowNums, setSelectedRowNums] = useState<Set<number>>(new Set());

  // Compose template
  const [subjectTpl, setSubjectTpl] = useState('');
  const [bodyTpl, setBodyTpl] = useState(
    'Gentile {{Nome}},\n\nti scriviamo in merito a...\n\nCordiali saluti,'
  );
  const [ccField, setCcField] = useState('');
  const [bccField, setBccField] = useState('');
  const [includeSignature, setIncludeSignature] = useState(Boolean(signature.trim()));
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [lastFocusedField, setLastFocusedField] = useState<'subject' | 'body'>('body');
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  // Gemini template helper
  const [aiGoal, setAiGoal] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);

  // Preview & Batch send
  const [previewIdx, setPreviewIdx] = useState(0);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [sending, setSending] = useState(false);
  const [rowStatus, setRowStatus] = useState<Record<number, { status: RowSendStatus; error?: string }>>(
    {}
  );
  const abortSendingRef = useRef(false);

  // Sync initialSpreadsheet when modal opens
  useEffect(() => {
    if (!open) return;
    setConfirmingSend(false);
    setRowStatus({});
    setPreviewIdx(0);
    setIncludeSignature(Boolean(signature.trim()));
    if (initialSpreadsheet) {
      setSelectedSheet(initialSpreadsheet);
      setShowSheetPicker(false);
    } else {
      setShowSheetPicker(true);
    }
  }, [open, initialSpreadsheet?.id, signature]);

  // Load Google Spreadsheets list when picker is open or no sheet selected
  const loadSpreadsheetList = useCallback(
    async (query = '') => {
      setLoadingList(true);
      try {
        const res = await listGoogleSpreadsheets(token, query.trim());
        setSpreadsheets(res.files);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile elencare i fogli Google.', 'error');
      } finally {
        setLoadingList(false);
      }
    },
    [token, onAuthExpired, onNotify]
  );

  useEffect(() => {
    if (!open) return;
    if (showSheetPicker || !selectedSheet) {
      void loadSpreadsheetList(sheetSearch);
    }
  }, [open, showSheetPicker, sheetSearch, loadSpreadsheetList, selectedSheet]);

  // Load sheet tabs + values
  const loadSheetData = useCallback(
    async (sheet: GoogleSpreadsheetSummary, preferredTab?: string) => {
      setLoadingValues(true);
      setRowStatus({});
      setConfirmingSend(false);
      try {
        const meta = await getGoogleSpreadsheetMetadata(token, sheet.id);
        const tabs = meta.sheetTitles.length > 0 ? meta.sheetTitles : ['Foglio1'];
        setTabNames(tabs);
        const chosenTab =
          preferredTab && tabs.includes(preferredTab) ? preferredTab : tabs[0];
        setActiveTab(chosenTab);

        const valRes = await getGoogleSpreadsheetValues(token, sheet.id, chosenTab);
        const rawRows = valRes.values.filter((r) => r.some((cell) => cell.trim().length > 0));
        if (rawRows.length === 0) {
          setHeaders([]);
          setRows([]);
          setSelectedRowNums(new Set());
          return;
        }

        const headerRaw = rawRows[0];
        const parsedHeaders: string[] = [];
        const usedNames = new Set<string>();
        headerRaw.forEach((h, i) => {
          const base = h.trim() || `Colonna_${i + 1}`;
          let candidate = base;
          let suffix = 2;
          while (usedNames.has(candidate.toLowerCase())) {
            candidate = `${base}_${suffix++}`;
          }
          usedNames.add(candidate.toLowerCase());
          parsedHeaders.push(candidate);
        });

        const parsedRows: ParsedSheetRow[] = rawRows.slice(1).map((r, idx) => {
          const cells: Record<string, string> = {};
          parsedHeaders.forEach((colName, cIdx) => {
            cells[colName] = (r[cIdx] ?? '').trim();
          });
          return {
            rowNumber: idx + 2,
            cells,
          };
        });

        setHeaders(parsedHeaders);
        setRows(parsedRows);

        // Auto-detect Email and Name columns
        const detectedEmail =
          parsedHeaders.find((h) =>
            /^(e-?mail|mail|posta|pec|destinatario|indirizzo email)$/i.test(h.trim())
          ) ||
          parsedHeaders.find((h) => /mail|pec/i.test(h)) ||
          parsedHeaders.find((h) =>
            parsedRows.some((r) => EMAIL_VALID_RE.test(r.cells[h] || ''))
          ) ||
          parsedHeaders[0] ||
          '';

        const detectedName =
          parsedHeaders.find((h) =>
            /^(nome|cliente|ragione\s*sociale|contatto|referente|nominativo|name)$/i.test(
              h.trim()
            )
          ) ||
          parsedHeaders.find((h) => /nome|client|cognom|name/i.test(h)) ||
          '';

        const detectedSubject = parsedHeaders.find((h) =>
          /^(oggetto|subject|titolo)$/i.test(h.trim())
        );

        setEmailCol(detectedEmail);
        setNameCol(detectedName);

        // Pre-select valid email rows
        const validSet = new Set<number>();
        for (const r of parsedRows) {
          if (EMAIL_VALID_RE.test((r.cells[detectedEmail] || '').trim())) {
            validSet.add(r.rowNumber);
          }
        }
        setSelectedRowNums(validSet);
        setPreviewIdx(0);

        // Helpful default template based on sheet columns
        if (detectedSubject) {
          setSubjectTpl(`{{${detectedSubject}}}`);
        } else if (!subjectTpl.trim()) {
          setSubjectTpl(
            detectedName
              ? `Comunicazione per {{${detectedName}}}`
              : `Comunicazione — ${sheet.name}`
          );
        }

        const firstVar = detectedName ? `{{${detectedName}}}` : 'Cliente';
        const extraCols = parsedHeaders
          .filter((h) => h !== detectedEmail && h !== detectedName && h !== detectedSubject)
          .slice(0, 4);
        if (extraCols.length > 0) {
          setBodyTpl(
            `Gentile ${firstVar},\n\n` +
              `in riferimento ai seguenti dati:\n` +
              extraCols.map((c) => `• ${c}: {{${c}}}`).join('\n') +
              `\n\nRestiamo a disposizione per qualsiasi chiarimento.\n\nCordiali saluti,`
          );
        } else {
          setBodyTpl(
            `Gentile ${firstVar},\n\nti scriviamo in merito a...\n\nCordiali saluti,`
          );
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify(
            err instanceof Error ? err.message : 'Impossibile leggere i dati dal foglio Google.',
            'error'
          );
        }
      } finally {
        setLoadingValues(false);
      }
    },
    [token, onAuthExpired, onNotify, subjectTpl]
  );

  useEffect(() => {
    if (!open || !selectedSheet) return;
    void loadSheetData(selectedSheet);
  }, [open, selectedSheet?.id]);

  // Recompute valid selectable rows whenever user changes emailCol manually
  const validRows = useMemo(
    () =>
      rows.filter((r) => EMAIL_VALID_RE.test((r.cells[emailCol] || '').trim())),
    [rows, emailCol]
  );

  const selectedValidRows = useMemo(
    () => validRows.filter((r) => selectedRowNums.has(r.rowNumber)),
    [validRows, selectedRowNums]
  );

  const previewRow = selectedValidRows[previewIdx] || validRows[0] || rows[0] || null;

  const insertPlaceholder = (col: string) => {
    const tag = `{{${col}}}`;
    if (lastFocusedField === 'subject' && subjectInputRef.current) {
      const el = subjectInputRef.current;
      const start = el.selectionStart ?? subjectTpl.length;
      const end = el.selectionEnd ?? subjectTpl.length;
      const next = subjectTpl.slice(0, start) + tag + subjectTpl.slice(end);
      setSubjectTpl(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + tag.length, start + tag.length);
      });
    } else if (bodyTextareaRef.current) {
      const el = bodyTextareaRef.current;
      const start = el.selectionStart ?? bodyTpl.length;
      const end = el.selectionEnd ?? bodyTpl.length;
      const next = bodyTpl.slice(0, start) + tag + bodyTpl.slice(end);
      setBodyTpl(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + tag.length, start + tag.length);
      });
    } else {
      setBodyTpl((prev) => `${prev}${prev.endsWith(' ') ? '' : ' '}${tag}`);
    }
  };

  const handleGenerateWithGemini = async () => {
    if (!aiGoal.trim() || generatingAi || headers.length === 0) return;
    setGeneratingAi(true);
    try {
      const sampleRow = previewRow?.cells || {};
      const prompt = [
        `Genera un modello email professionale in italiano per Mail Merge.`,
        `Obiettivo dell'utente: ${aiGoal.trim()}`,
        `Colonne disponibili da usare esattamente come segnaposto {{NomeColonna}}: ${headers
          .map((h) => `{{${h}}}`)
          .join(', ')}`,
        `Esempio prima riga: ${JSON.stringify(sampleRow)}`,
        `Restituisci SOLO JSON valido senza markdown: {"subject":"...","body":"..."}`,
      ].join('\n');

      const raw = await askGeminiAssist(token, {
        task: 'chat',
        prompt,
      });
      const cleaned = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
      const s = cleaned.indexOf('{');
      const e = cleaned.lastIndexOf('}');
      if (s >= 0 && e > s) {
        const parsed = JSON.parse(cleaned.slice(s, e + 1)) as {
          subject?: string;
          body?: string;
        };
        if (parsed.subject) setSubjectTpl(parsed.subject);
        if (parsed.body) setBodyTpl(parsed.body);
        onNotify('Modello email generato da Gemini con i campi del foglio.', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile generare il modello con Gemini.', 'error');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleAddAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: OutgoingAttachment[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 15 * 1024 * 1024) {
        onNotify(`${f.name} supera 15 MB e non è stato allegato.`, 'error');
        continue;
      }
      const b64 = await readFileAsBase64(f);
      added.push({
        filename: f.name,
        mimeType: f.type || 'application/octet-stream',
        base64Content: b64,
      });
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  };

  const handleSendBatch = async () => {
    if (sending || selectedValidRows.length === 0) return;
    if (!subjectTpl.trim()) {
      onNotify('Inserisci un oggetto prima di avviare l’invio.', 'error');
      return;
    }

    setConfirmingSend(false);
    setSending(true);
    abortSendingRef.current = false;

    const initialStatuses: Record<number, { status: RowSendStatus; error?: string }> = {};
    for (const r of selectedValidRows) {
      initialStatuses[r.rowNumber] = { status: 'pending' };
    }
    setRowStatus(initialStatuses);

    let sentCount = 0;
    let errCount = 0;

    for (let i = 0; i < selectedValidRows.length; i++) {
      if (abortSendingRef.current) break;
      const row = selectedValidRows[i];
      const toEmail = (row.cells[emailCol] || '').trim();
      const toName = nameCol ? (row.cells[nameCol] || '').trim() : '';
      const formattedTo = toName ? `${toName} <${toEmail}>` : toEmail;

      const renderedSubj = interpolateTemplate(subjectTpl, row.cells).trim() || '(Senza oggetto)';
      const renderedBodyText = interpolateTemplate(bodyTpl, row.cells);
      const renderedHtmlBody =
        renderBodyTextToHtml(renderedBodyText) +
        (includeSignature && signature.trim()
          ? `<br/><div class="zeno-signature">${signature}</div>`
          : '');

      setRowStatus((prev) => ({
        ...prev,
        [row.rowNumber]: { status: 'sending' },
      }));

      try {
        await sendEmail(token, {
          to: formattedTo,
          cc: ccField.trim() || undefined,
          bcc: bccField.trim() || undefined,
          subject: renderedSubj,
          htmlBody: renderedHtmlBody,
          attachments: attachments.length > 0 ? attachments : undefined,
        });
        sentCount += 1;
        setRowStatus((prev) => ({
          ...prev,
          [row.rowNumber]: { status: 'sent' },
        }));
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          setSending(false);
          onAuthExpired();
          return;
        }
        errCount += 1;
        setRowStatus((prev) => ({
          ...prev,
          [row.rowNumber]: {
            status: 'error',
            error: err instanceof Error ? err.message : 'Errore invio',
          },
        }));
      }

      if (i < selectedValidRows.length - 1 && !abortSendingRef.current) {
        await new Promise((r) => setTimeout(r, 320));
      }
    }

    setSending(false);
    if (sentCount > 0) {
      onSentBatch?.();
    }
    if (abortSendingRef.current) {
      onNotify(`Invio multiplo interrotto (${sentCount} inviate).`, 'error');
    } else if (errCount === 0) {
      onNotify(`Mail Merge completato: ${sentCount} email personalizzate inviate!`, 'success');
    } else {
      onNotify(
        `Mail Merge completato: ${sentCount} inviate, ${errCount} non riuscite.`,
        'error'
      );
    }
  };

  if (!open) return null;

  const renderedPreviewSubject = previewRow
    ? interpolateTemplate(subjectTpl, previewRow.cells)
    : subjectTpl;
  const renderedPreviewBody = previewRow
    ? interpolateTemplate(bodyTpl, previewRow.cells)
    : bodyTpl;
  const previewRecipientEmail = previewRow ? (previewRow.cells[emailCol] || '').trim() : '';
  const previewRecipientName =
    previewRow && nameCol ? (previewRow.cells[nameCol] || '').trim() : '';

  const sentProgressCount = Object.values(rowStatus).filter(
    (s) => s.status === 'sent' || s.status === 'error'
  ).length;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                Mail Merge da Google Fogli
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {selectedSheet
                  ? `Foglio attivo: ${selectedSheet.name}${activeTab ? ` · Scheda "${activeTab}"` : ''}`
                  : 'Seleziona un foglio Google con colonne Email, Nome e campi personalizzati'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedSheet && (
              <>
                <button
                  type="button"
                  disabled={loadingValues || sending}
                  onClick={() => void loadSheetData(selectedSheet, activeTab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingValues ? 'animate-spin' : ''}`} />
                  Aggiorna dati
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setShowSheetPicker((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                >
                  Cambia foglio
                </button>
              </>
            )}
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800"
              aria-label="Chiudi Mail Merge"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {showSheetPicker || !selectedSheet ? (
          <div className="zeno-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
            <div className="mx-auto w-full max-w-2xl space-y-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={sheetSearch}
                  onChange={(e) => setSheetSearch(e.target.value)}
                  placeholder="Cerca tra i tuoi fogli Google..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-4 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {loadingList ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-600" />
                  Caricamento fogli Google...
                </div>
              ) : spreadsheets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-slate-700">
                  Nessun Google Sheet trovato su Drive.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {spreadsheets.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedSheet(f);
                        setShowSheetPicker(false);
                      }}
                      className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition-colors hover:border-emerald-400 hover:bg-emerald-50/40 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-emerald-700"
                    >
                      <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                          {f.name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {f.modifiedTime
                            ? `Modificato ${new Date(f.modifiedTime).toLocaleDateString('it-IT')}`
                            : 'Foglio Google'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : loadingValues ? (
          <div className="flex flex-1 flex-col items-center justify-center py-16 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <p className="mt-2">Lettura intestazioni e righe da Google Fogli...</p>
          </div>
        ) : headers.length === 0 || rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
            <FileSpreadsheet className="h-10 w-10 text-slate-300 dark:text-slate-700" />
            <p className="mt-3 text-sm font-bold text-slate-800 dark:text-white">
              Nessuna riga trovata nella scheda “{activeTab}”
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Assicurati che la riga 1 contenga le intestazioni delle colonne (es. Nome, Email,
              Oggetto, Importo) e che dalla riga 2 in poi siano presenti i destinatari.
            </p>
            {tabNames.length > 1 && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {tabNames.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => void loadSheetData(selectedSheet, t)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      t === activeTab
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 overflow-hidden lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Left Column: Column Mapping + Template Editor */}
            <div className="zeno-scroll flex min-h-0 flex-col gap-4 overflow-y-auto p-5 lg:col-span-7">
              {/* Sheet Tab & Mapping Row */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Scheda (Tab)
                  </label>
                  <select
                    disabled={sending}
                    value={activeTab}
                    onChange={(e) => void loadSheetData(selectedSheet, e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {tabNames.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Colonna Email *
                  </label>
                  <select
                    disabled={sending}
                    value={emailCol}
                    onChange={(e) => {
                      const col = e.target.value;
                      setEmailCol(col);
                      const valid = new Set<number>();
                      for (const r of rows) {
                        if (EMAIL_VALID_RE.test((r.cells[col] || '').trim())) {
                          valid.add(r.rowNumber);
                        }
                      }
                      setSelectedRowNums(valid);
                      setPreviewIdx(0);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Colonna Nome (opz.)
                  </label>
                  <select
                    disabled={sending}
                    value={nameCol}
                    onChange={(e) => setNameCol(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="">(Solo indirizzo email)</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Variable Placeholders */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Campi dinamici (clicca per inserire nel punto del cursore)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Destinazione: {lastFocusedField === 'subject' ? 'Oggetto' : 'Corpo email'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {headers.map((col) => (
                    <button
                      key={col}
                      type="button"
                      disabled={sending}
                      onClick={() => insertPlaceholder(col)}
                      className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 font-mono text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                    >
                      {`{{${col}}}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Gemini AI Template Writer */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-200/80 bg-sky-50/50 p-2.5 dark:border-sky-900/50 dark:bg-sky-950/25">
                <Sparkles className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                <input
                  type="text"
                  disabled={sending || generatingAi}
                  value={aiGoal}
                  onChange={(e) => setAiGoal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleGenerateWithGemini();
                    }
                  }}
                  placeholder="Chiedi a Gemini di scrivere il modello (es. Sollecito cortese fattura con Importo e Scadenza)..."
                  className="min-w-[200px] flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-400"
                />
                <button
                  type="button"
                  disabled={!aiGoal.trim() || generatingAi || sending}
                  onClick={() => void handleGenerateWithGemini()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {generatingAi ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  Genera modello
                </button>
              </div>

              {/* Subject & Body */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Oggetto email (supporta {`{{Colonna}}`})
                  </label>
                  <input
                    ref={subjectInputRef}
                    type="text"
                    disabled={sending}
                    value={subjectTpl}
                    onFocus={() => setLastFocusedField('subject')}
                    onChange={(e) => setSubjectTpl(e.target.value)}
                    placeholder="Es. Aggiornamento per {{Nome}} — {{Oggetto}}"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Testo messaggio personalizzato
                  </label>
                  <textarea
                    ref={bodyTextareaRef}
                    rows={8}
                    disabled={sending}
                    value={bodyTpl}
                    onFocus={() => setLastFocusedField('body')}
                    onChange={(e) => setBodyTpl(e.target.value)}
                    placeholder="Gentile {{Nome}}, ..."
                    className="zeno-scroll mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <EmailContactInput
                    disabled={sending}
                    multiple
                    value={ccField}
                    onChange={setCcField}
                    contacts={contacts}
                    placeholder="CC fisso opzionale (es. amministrazione@azienda.it)"
                    inputClassName="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <EmailContactInput
                    disabled={sending}
                    multiple
                    value={bccField}
                    onChange={setBccField}
                    contacts={contacts}
                    placeholder="CCN / BCC fisso opzionale"
                    inputClassName="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {/* Attachments + Signature Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={attachInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleAddAttachments(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => attachInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Allega file comune
                    </button>
                    {attachments.map((att, idx) => (
                      <span
                        key={`${att.filename}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span className="max-w-[140px] truncate">{att.filename}</span>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  {signature.trim() && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        disabled={sending}
                        checked={includeSignature}
                        onChange={(e) => setIncludeSignature(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                      />
                      Includi la tua firma Zeno
                    </label>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Recipients Checklist + Row-by-Row Live Preview */}
            <div className="zeno-scroll flex min-h-0 flex-col gap-3 overflow-y-auto bg-slate-50/70 p-5 lg:col-span-5 dark:bg-slate-950/50">
              {/* Live Row Preview Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Mail className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Anteprima prima dell’invio
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={selectedValidRows.length === 0}
                      onClick={() =>
                        setPreviewIdx((i) =>
                          i <= 0 ? Math.max(0, selectedValidRows.length - 1) : i - 1
                        )
                      }
                      className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[74px] text-center font-mono text-[11px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                      {selectedValidRows.length > 0
                        ? `${Math.min(previewIdx + 1, selectedValidRows.length)} / ${
                            selectedValidRows.length
                          }`
                        : '0 / 0'}
                    </span>
                    <button
                      type="button"
                      disabled={selectedValidRows.length === 0}
                      onClick={() =>
                        setPreviewIdx((i) =>
                          i + 1 >= selectedValidRows.length ? 0 : i + 1
                        )
                      }
                      className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {previewRow ? (
                  <div className="mt-2.5 space-y-2 text-xs">
                    <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950">
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        <strong className="text-slate-700 dark:text-slate-200">A:</strong>{' '}
                        {previewRecipientName
                          ? `${previewRecipientName} <${previewRecipientEmail || '—'}>`
                          : previewRecipientEmail || '—'}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        <strong className="text-slate-700 dark:text-slate-200">Oggetto:</strong>{' '}
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {renderedPreviewSubject || '(Vuoto)'}
                        </span>
                      </p>
                    </div>

                    <div
                      data-email-paper="1"
                      className="zeno-scroll max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-900"
                    >
                      <div className="whitespace-pre-wrap">{renderedPreviewBody}</div>
                      {includeSignature && signature.trim() && (
                        <div
                          className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-600"
                          dangerouslySetInnerHTML={{ __html: signature }}
                        />
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-slate-400">
                    Nessun destinatario valido selezionato.
                  </p>
                )}
              </div>

              {/* Recipient Rows List + Progress */}
              <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Users className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Destinatari ({selectedValidRows.length} / {validRows.length} validi)
                  </span>

                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      if (selectedValidRows.length === validRows.length) {
                        setSelectedRowNums(new Set());
                      } else {
                        setSelectedRowNums(new Set(validRows.map((r) => r.rowNumber)));
                      }
                    }}
                    className="text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    {selectedValidRows.length === validRows.length
                      ? 'Deseleziona tutti'
                      : 'Seleziona tutti'}
                  </button>
                </div>

                {rows.length > validRows.length && (
                  <p className="mb-2 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    {rows.length - validRows.length} righe ignorate perché prive di email valida nella colonna “{emailCol}”.
                  </p>
                )}

                <div className="zeno-scroll max-h-56 flex-1 space-y-1 overflow-y-auto pr-1">
                  {rows.map((r) => {
                    const email = (r.cells[emailCol] || '').trim();
                    const isValid = EMAIL_VALID_RE.test(email);
                    const isChecked = isValid && selectedRowNums.has(r.rowNumber);
                    const statusObj = rowStatus[r.rowNumber];
                    const nameVal = nameCol ? (r.cells[nameCol] || '').trim() : '';
                    const selIdx = selectedValidRows.findIndex((s) => s.rowNumber === r.rowNumber);

                    return (
                      <div
                        key={r.rowNumber}
                        onClick={() => {
                          if (selIdx >= 0) setPreviewIdx(selIdx);
                        }}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                          selIdx >= 0 && selIdx === previewIdx
                            ? 'border-[#0F6CBD]/50 bg-sky-50/70 dark:border-[#479EF5]/50 dark:bg-sky-950/40'
                            : 'border-slate-100 bg-slate-50/50 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-950/50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <label
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            disabled={!isValid || sending}
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedRowNums((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(r.rowNumber);
                                else next.delete(r.rowNumber);
                                return next;
                              });
                            }}
                            className="h-3.5 w-3.5 shrink-0 rounded accent-[#0F6CBD]"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                              {nameVal || email || `Riga ${r.rowNumber}`}
                            </p>
                            {nameVal && (
                              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                {email || 'Email mancante'}
                              </p>
                            )}
                          </div>
                        </label>

                        {statusObj ? (
                          <span className="shrink-0">
                            {statusObj.status === 'sending' && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                            )}
                            {statusObj.status === 'sent' && (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            )}
                            {statusObj.status === 'error' && (
                              <span title={statusObj.error}>
                                <AlertCircle className="h-3.5 w-3.5 text-red-600" />
                              </span>
                            )}
                            {statusObj.status === 'pending' && (
                              <span className="text-[10px] text-slate-400">In coda</span>
                            )}
                          </span>
                        ) : !isValid ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">
                            No email
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {sending ? (
              <span className="inline-flex items-center gap-2 font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Invio in corso: {sentProgressCount} / {selectedValidRows.length} email
              </span>
            ) : (
              <span>
                Ogni destinatario riceverà un’email individuale personalizzata via Gmail.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {sending ? (
              <button
                type="button"
                onClick={() => {
                  abortSendingRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
              >
                <Square className="h-3.5 w-3.5" />
                Interrompi invio
              </button>
            ) : confirmingSend ? (
              <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 dark:border-amber-800 dark:bg-amber-950/40">
                <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Confermi l’invio di {selectedValidRows.length} email?
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmingSend(false)}
                  className="rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-white dark:text-slate-300"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendBatch()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Check className="h-3.5 w-3.5" />
                  Sì, invia ora
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Chiudi
                </button>
                <button
                  type="button"
                  disabled={selectedValidRows.length === 0 || !subjectTpl.trim()}
                  onClick={() => setConfirmingSend(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  Invia {selectedValidRows.length > 0 ? `${selectedValidRows.length} email` : ''}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
