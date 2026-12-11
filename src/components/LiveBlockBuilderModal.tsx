import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CheckSquare,
  FileSpreadsheet,
  ListTodo,
  Loader2,
  Plus,
  ShieldCheck,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  createGoogleSpreadsheet,
  createTask,
  createTaskList,
  getGoogleSpreadsheetMetadata,
  getGoogleSpreadsheetValues,
  listGoogleSpreadsheets,
  listTaskLists,
  listTasks,
  updateGoogleSpreadsheetValues,
  type GoogleSpreadsheetSummary,
  type WorkspaceTaskList,
} from '../lib/workspaceApis';
import {
  createLiveBlock,
  extractEmailsFromHeaderList,
  PROGRESS_STATUS_OPTIONS,
  sheetMatrixToTableBlock,
  tableBlockToSheetMatrix,
  type LiveBlockKind,
  type ZenoLiveBlock,
} from '../lib/liveEmailService';

interface LiveBlockBuilderModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (block: ZenoLiveBlock) => void;
  token: string;
  userName: string;
  userEmail: string;
  recipientHeaders: { to?: string; cc?: string; bcc?: string };
  extraAllowedEmails?: string[];
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type TaskLinkMode = 'none' | 'create' | 'existing' | 'import';
type SheetLinkMode = 'none' | 'create' | 'import';

export const LiveBlockBuilderModal: React.FC<LiveBlockBuilderModalProps> = ({
  open,
  onClose,
  onCreated,
  token,
  userName,
  recipientHeaders,
  extraAllowedEmails = [],
  onNotify,
}) => {
  const [kind, setKind] = useState<LiveBlockKind>('poll');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [allowOrgAccess, setAllowOrgAccess] = useState(true);

  // Poll fields
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [options, setOptions] = useState<string[]>(['Opzione 1', 'Opzione 2']);

  // Checklist fields
  const [approvalMode, setApprovalMode] = useState(true);
  const [items, setItems] = useState<string[]>(['Verifica budget e condizioni', 'Approva invio al cliente']);
  const [taskLinkMode, setTaskLinkMode] = useState<TaskLinkMode>('none');
  const [taskLists, setTaskLists] = useState<WorkspaceTaskList[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [selectedTaskListId, setSelectedTaskListId] = useState('');
  const [newTaskListTitle, setNewTaskListTitle] = useState('');

  // Table fields
  const [columns, setColumns] = useState<string[]>(['Attività', 'Responsabile', 'Scadenza']);
  const [rows, setRows] = useState<Array<{ cells: string[]; status: string }>>([
    { cells: ['Analisi tecnica', '', ''], status: 'In corso' },
    { cells: ['Offerta commerciale', '', ''], status: 'Da fare' },
  ]);
  const [sheetLinkMode, setSheetLinkMode] = useState<SheetLinkMode>('none');
  const [spreadsheets, setSpreadsheets] = useState<GoogleSpreadsheetSummary[]>([]);
  const [loadingSheets, setLoadingSheets] = useState(false);
  const [selectedSheetId, setSelectedSheetId] = useState('');
  const [sheetTabs, setSheetTabs] = useState<string[]>([]);
  const [selectedSheetTab, setSelectedSheetTab] = useState('');
  const [newSheetTitle, setNewSheetTitle] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open, kind]);

  useEffect(() => {
    if (!open || kind !== 'checklist' || !token) return;
    if (taskLinkMode !== 'existing' && taskLinkMode !== 'import') return;
    if (taskLists.length > 0) return;
    setLoadingTasks(true);
    void listTaskLists(token)
      .then((lists) => {
        setTaskLists(lists);
        if (lists[0]) setSelectedTaskListId(lists[0].id);
      })
      .catch(() => setError('Impossibile leggere le liste di Google Tasks.'))
      .finally(() => setLoadingTasks(false));
  }, [open, kind, taskLinkMode, token, taskLists.length]);

  useEffect(() => {
    if (!open || kind !== 'table' || !token || sheetLinkMode !== 'import') return;
    if (spreadsheets.length > 0) return;
    setLoadingSheets(true);
    void listGoogleSpreadsheets(token)
      .then((res) => {
        setSpreadsheets(res.files);
        if (res.files[0]) setSelectedSheetId(res.files[0].id);
      })
      .catch(() => setError('Impossibile caricare i tuoi Google Fogli.'))
      .finally(() => setLoadingSheets(false));
  }, [open, kind, sheetLinkMode, token, spreadsheets.length]);

  useEffect(() => {
    if (!open || kind !== 'table' || sheetLinkMode !== 'import' || !selectedSheetId || !token) return;
    void getGoogleSpreadsheetMetadata(token, selectedSheetId)
      .then((meta) => {
        setSheetTabs(meta.sheetTitles);
        setSelectedSheetTab(meta.sheetTitles[0] || '');
      })
      .catch(() => {
        setSheetTabs([]);
        setSelectedSheetTab('');
      });
  }, [open, kind, sheetLinkMode, selectedSheetId, token]);

  if (!open) return null;

  const handleImportPreviewFromTasks = async () => {
    if (!selectedTaskListId || !token) return;
    setLoadingTasks(true);
    setError(null);
    try {
      const tasks = await listTasks(token, selectedTaskListId);
      const valid = tasks.filter((t) => t.title?.trim()).slice(0, 12);
      if (valid.length === 0) {
        setError('La lista selezionata non contiene attività.');
      } else {
        setItems(valid.map((t) => t.title.trim()));
        if (!title.trim()) {
          const found = taskLists.find((l) => l.id === selectedTaskListId);
          if (found) setTitle(found.title);
        }
      }
    } catch {
      setError('Errore durante l’importazione da Google Tasks.');
    } finally {
      setLoadingTasks(false);
    }
  };

  const handleImportPreviewFromSheet = async () => {
    if (!selectedSheetId || !token) return;
    setLoadingSheets(true);
    setError(null);
    try {
      const data = await getGoogleSpreadsheetValues(token, selectedSheetId, selectedSheetTab || undefined);
      const parsed = sheetMatrixToTableBlock(data.values);
      setColumns(parsed.columns);
      setRows(parsed.rows.map((r) => ({ cells: r.cells, status: r.status })));
      if (!title.trim()) {
        const found = spreadsheets.find((s) => s.id === selectedSheetId);
        if (found) setTitle(found.name);
      }
    } catch {
      setError('Errore durante la lettura del Google Foglio selezionato.');
    } finally {
      setLoadingSheets(false);
    }
  };

  const handleAddColumn = () => {
    if (columns.length >= 5) return;
    setColumns((prev) => [...prev, `Colonna ${prev.length + 1}`]);
    setRows((prev) => prev.map((r) => ({ ...r, cells: [...r.cells, ''] })));
  };

  const handleRemoveColumn = (colIdx: number) => {
    if (columns.length <= 1) return;
    setColumns((prev) => prev.filter((_, i) => i !== colIdx));
    setRows((prev) => prev.map((r) => ({ ...r, cells: r.cells.filter((_, i) => i !== colIdx) })));
  };

  const handleAddRow = () => {
    if (rows.length >= 12) return;
    setRows((prev) => [...prev, { cells: columns.map(() => ''), status: 'Da fare' }]);
  };

  const handleCreate = async () => {
    setError(null);
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Inserisci un titolo per il blocco.');
      return;
    }

    const recipients = extractEmailsFromHeaderList(
      recipientHeaders.to,
      recipientHeaders.cc,
      recipientHeaders.bcc,
      ...extraAllowedEmails
    );

    setSubmitting(true);
    try {
      if (kind === 'poll') {
        const cleanOptions = options.map((o) => o.trim()).filter(Boolean).slice(0, 8);
        if (cleanOptions.length < 2) {
          setError('Aggiungi almeno 2 opzioni per il sondaggio.');
          setSubmitting(false);
          return;
        }
        const block = await createLiveBlock({
          kind: 'poll',
          title: cleanTitle,
          subtitle,
          ownerName: userName,
          allowOrgAccess,
          recipientEmails: recipients,
          allowMultiple,
          options: cleanOptions.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
        });
        onCreated(block);
        onNotify?.('Mini-sondaggio vivo aggiunto alla bozza.', 'success');
        onClose();
        return;
      }

      if (kind === 'checklist') {
        const cleanItems = items.map((i) => i.trim()).filter(Boolean).slice(0, 12);
        if (cleanItems.length < 1 && taskLinkMode !== 'import') {
          setError('Aggiungi almeno una voce alla checklist.');
          setSubmitting(false);
          return;
        }
        let syncProvider: 'none' | 'tasks' = 'none';
        let syncResourceId = '';
        let syncTitle = '';
        let lastSyncedAtMs = 0;
        let preparedItems: Array<{
          id: string;
          text: string;
          done: boolean;
          approval: 'pending' | 'approved' | 'rejected';
          googleTaskId: string;
        }> = cleanItems.map((text, idx) => ({
          id: `chk_${idx + 1}`,
          text,
          done: false,
          approval: 'pending',
          googleTaskId: '',
        }));

        if (taskLinkMode === 'create' && token) {
          const list = await createTaskList(token, newTaskListTitle.trim() || cleanTitle);
          syncProvider = 'tasks';
          syncResourceId = list.id;
          syncTitle = list.title;
          for (const it of preparedItems) {
            const created = await createTask(token, list.id, { title: it.text });
            it.googleTaskId = created.id;
          }
          lastSyncedAtMs = Date.now();
        } else if (taskLinkMode === 'existing' && selectedTaskListId && token) {
          const found = taskLists.find((l) => l.id === selectedTaskListId);
          syncProvider = 'tasks';
          syncResourceId = selectedTaskListId;
          syncTitle = found?.title || 'Google Tasks';
          for (const it of preparedItems) {
            const created = await createTask(token, selectedTaskListId, { title: it.text });
            it.googleTaskId = created.id;
          }
          lastSyncedAtMs = Date.now();
        } else if (taskLinkMode === 'import' && selectedTaskListId && token) {
          const found = taskLists.find((l) => l.id === selectedTaskListId);
          const remote = (await listTasks(token, selectedTaskListId))
            .filter((t) => t.title?.trim())
            .slice(0, 12);
          if (remote.length === 0) {
            setError('La lista Google Tasks selezionata è vuota.');
            setSubmitting(false);
            return;
          }
          syncProvider = 'tasks';
          syncResourceId = selectedTaskListId;
          syncTitle = found?.title || 'Google Tasks';
          preparedItems = remote.map((t, idx) => ({
            id: `chk_${idx + 1}`,
            text: t.title.trim(),
            done: t.status === 'completed',
            approval: t.status === 'completed' ? 'approved' : 'pending',
            googleTaskId: t.id,
          }));
          lastSyncedAtMs = Date.now();
        }

        const block = await createLiveBlock({
          kind: 'checklist',
          title: cleanTitle,
          subtitle,
          ownerName: userName,
          allowOrgAccess,
          recipientEmails: recipients,
          approvalMode,
          items: preparedItems,
          syncProvider,
          syncResourceId,
          syncTitle,
          lastSyncedAtMs,
        });
        onCreated(block);
        onNotify?.(
          syncProvider === 'tasks'
            ? `Checklist viva collegata a Google Tasks (${syncTitle}).`
            : 'Checklist viva aggiunta alla bozza.',
          'success'
        );
        onClose();
        return;
      }

      // Table
      let cleanCols = columns.map((c) => c.trim()).filter(Boolean).slice(0, 5);
      if (cleanCols.length === 0) cleanCols = ['Attività', 'Responsabile'];
      let cleanRows = rows.slice(0, 12).map((r, idx) => ({
        id: `row_${idx + 1}`,
        cells: cleanCols.map((_, cIdx) => (r.cells[cIdx] || '').trim()),
        status: r.status || 'Da fare',
        updatedByName: userName,
        updatedAtMs: Date.now(),
      }));

      let syncProvider: 'none' | 'sheets' = 'none';
      let syncResourceId = '';
      let syncSubId = '';
      let syncTitle = '';
      let syncUrl = '';
      let lastSyncedAtMs = 0;

      if (sheetLinkMode === 'create' && token) {
        const created = await createGoogleSpreadsheet(token, newSheetTitle.trim() || cleanTitle);
        const meta = await getGoogleSpreadsheetMetadata(token, created.id);
        const firstTab = meta.sheetTitles[0] || '';
        const matrix = tableBlockToSheetMatrix(cleanCols, cleanRows);
        await updateGoogleSpreadsheetValues(token, created.id, firstTab || undefined, matrix);
        syncProvider = 'sheets';
        syncResourceId = created.id;
        syncSubId = firstTab;
        syncTitle = meta.title || created.name;
        syncUrl = meta.spreadsheetUrl || created.webViewLink || '';
        lastSyncedAtMs = Date.now();
      } else if (sheetLinkMode === 'import' && selectedSheetId && token) {
        const meta = await getGoogleSpreadsheetMetadata(token, selectedSheetId);
        const tab = selectedSheetTab || meta.sheetTitles[0] || '';
        const values = await getGoogleSpreadsheetValues(token, selectedSheetId, tab || undefined);
        const parsed = sheetMatrixToTableBlock(values.values);
        cleanCols = parsed.columns;
        cleanRows = parsed.rows.map((r) => ({
          ...r,
          updatedByName: 'Google Fogli',
          updatedAtMs: Date.now(),
        }));
        syncProvider = 'sheets';
        syncResourceId = selectedSheetId;
        syncSubId = tab;
        syncTitle = meta.title;
        syncUrl = meta.spreadsheetUrl;
        lastSyncedAtMs = Date.now();
      }

      const block = await createLiveBlock({
        kind: 'table',
        title: cleanTitle,
        subtitle,
        ownerName: userName,
        allowOrgAccess,
        recipientEmails: recipients,
        columns: cleanCols,
        rows: cleanRows,
        syncProvider,
        syncResourceId,
        syncSubId,
        syncTitle,
        syncUrl,
        lastSyncedAtMs,
      });
      onCreated(block);
      onNotify?.(
        syncProvider === 'sheets'
          ? `Tabella viva collegata a Google Fogli (${syncTitle}).`
          : 'Tabella di avanzamento viva aggiunta alla bozza.',
        'success'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore durante la creazione del blocco.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Inserisci blocco interattivo
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              I destinatari in Zeno Mail aggiornano il blocco dal vivo; negli altri client vedono il riepilogo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
            aria-label="Chiudi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Type selector tabs */}
        <div className="grid grid-cols-3 gap-2 px-5 pt-4">
          <button
            type="button"
            onClick={() => setKind('poll')}
            className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
              kind === 'poll'
                ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Mini-sondaggio
          </button>
          <button
            type="button"
            onClick={() => setKind('checklist')}
            className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
              kind === 'checklist'
                ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            Checklist / Approvazione
          </button>
          <button
            type="button"
            onClick={() => setKind('table')}
            className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
              kind === 'table'
                ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Table2 className="w-4 h-4" />
            Tabella avanzamento
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {kind === 'poll' ? 'Domanda del sondaggio' : 'Titolo blocco'}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                placeholder={
                  kind === 'poll'
                    ? 'Es. Quale data preferite per il kickoff?'
                    : kind === 'checklist'
                    ? 'Es. Approvazione budget Q3 – Fornitura server'
                    : 'Es. Stato avanzamento commessa #204'
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nota o importo (opzionale)
              </label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                maxLength={280}
                placeholder="Es. Budget stimato € 14.500 + IVA · Risposta richiesta entro venerdì"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
              />
            </div>
          </div>

          {/* POLL CONFIG */}
          {kind === 'poll' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Opzioni ({options.length}/8)
                </span>
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMultiple}
                    onChange={(e) => setAllowMultiple(e.target.checked)}
                    className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                  />
                  Consenti scelta multipla
                </label>
              </div>
              <div className="space-y-2">
                {options.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-xs font-mono text-slate-400 w-5 text-right">{idx + 1}.</span>
                    <input
                      type="text"
                      value={opt}
                      maxLength={120}
                      onChange={(e) =>
                        setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder={`Opzione ${idx + 1}`}
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      disabled={options.length <= 2}
                      onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-30"
                      aria-label="Rimuovi opzione"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              {options.length < 8 && (
                <button
                  type="button"
                  onClick={() => setOptions((prev) => [...prev, ''])}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700"
                >
                  <Plus className="w-3.5 h-3.5" /> Aggiungi opzione
                </button>
              )}
            </div>
          )}

          {/* CHECKLIST / APPROVAL CONFIG */}
          {kind === 'checklist' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setApprovalMode(true)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${
                    approvalMode
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  Approvazione (Approva / Rifiuta)
                </button>
                <button
                  type="button"
                  onClick={() => setApprovalMode(false)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${
                    !approvalMode
                      ? 'border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <CheckSquare className="w-4 h-4 shrink-0" />
                  Attività con spunta semplice
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <ListTodo className="w-4 h-4 text-blue-600" />
                  Sincronizzazione bidirezionale Google Tasks
                </div>
                <select
                  value={taskLinkMode}
                  onChange={(e) => setTaskLinkMode(e.target.value as TaskLinkMode)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="none">Solo in tempo reale su Zeno Mail (nessuna lista esterna)</option>
                  <option value="create">Crea una nuova lista in Google Tasks e collega le voci</option>
                  <option value="existing">Aggiungi e collega a una lista Google Tasks esistente</option>
                  <option value="import">Importa e sincronizza da una lista Google Tasks esistente</option>
                </select>
                {taskLinkMode === 'create' && (
                  <input
                    type="text"
                    value={newTaskListTitle}
                    onChange={(e) => setNewTaskListTitle(e.target.value)}
                    placeholder="Nome nuova lista Tasks (opzionale, usa il titolo blocco)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  />
                )}
                {(taskLinkMode === 'existing' || taskLinkMode === 'import') && (
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedTaskListId}
                      onChange={(e) => setSelectedTaskListId(e.target.value)}
                      disabled={loadingTasks}
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                    >
                      {taskLists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title}
                        </option>
                      ))}
                    </select>
                    {taskLinkMode === 'import' && (
                      <button
                        type="button"
                        onClick={handleImportPreviewFromTasks}
                        disabled={loadingTasks || !selectedTaskListId}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {loadingTasks ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Carica anteprima'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Voci ({items.length}/12)
                </span>
                {items.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="text-xs font-mono text-slate-400 w-5 text-right">{idx + 1}.</span>
                    <input
                      type="text"
                      value={item}
                      maxLength={200}
                      onChange={(e) =>
                        setItems((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder="Descrizione voce o punto da approvare"
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      disabled={items.length <= 1}
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-30"
                      aria-label="Rimuovi voce"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {items.length < 12 && (
                  <button
                    type="button"
                    onClick={() => setItems((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700"
                  >
                    <Plus className="w-3.5 h-3.5" /> Aggiungi voce
                  </button>
                )}
              </div>
            </div>
          )}

          {/* PROGRESS TABLE CONFIG */}
          {kind === 'table' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Sincronizzazione bidirezionale Google Fogli
                </div>
                <select
                  value={sheetLinkMode}
                  onChange={(e) => setSheetLinkMode(e.target.value as SheetLinkMode)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="none">Solo in tempo reale su Zeno Mail (nessun foglio esterno)</option>
                  <option value="create">Crea un nuovo Google Foglio sincronizzato automaticamente</option>
                  <option value="import">Collega e importa da un Google Foglio esistente</option>
                </select>
                {sheetLinkMode === 'create' && (
                  <input
                    type="text"
                    value={newSheetTitle}
                    onChange={(e) => setNewSheetTitle(e.target.value)}
                    placeholder="Nome del nuovo Google Foglio (opzionale)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  />
                )}
                {sheetLinkMode === 'import' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedSheetId}
                      onChange={(e) => setSelectedSheetId(e.target.value)}
                      disabled={loadingSheets}
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                    >
                      {spreadsheets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {sheetTabs.length > 1 && (
                      <select
                        value={selectedSheetTab}
                        onChange={(e) => setSelectedSheetTab(e.target.value)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                      >
                        {sheetTabs.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={handleImportPreviewFromSheet}
                      disabled={loadingSheets || !selectedSheetId}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {loadingSheets ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Carica dati'}
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Colonne ({columns.length}/5) + Stato automatico
                  </span>
                  {columns.length < 5 && (
                    <button
                      type="button"
                      onClick={handleAddColumn}
                      className="text-xs font-semibold text-orange-600 hover:text-orange-700"
                    >
                      + Colonna
                    </button>
                  )}
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-800">
                      <tr>
                        {columns.map((col, cIdx) => (
                          <th key={cIdx} className="p-1.5 border-b border-r border-slate-200 dark:border-slate-700">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={col}
                                maxLength={80}
                                onChange={(e) =>
                                  setColumns((prev) => prev.map((v, i) => (i === cIdx ? e.target.value : v)))
                                }
                                className="w-full bg-transparent font-semibold text-slate-700 dark:text-slate-200 focus:outline-none px-1"
                              />
                              {columns.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveColumn(cIdx)}
                                  className="text-slate-400 hover:text-red-500"
                                  aria-label="Rimuovi colonna"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </th>
                        ))}
                        <th className="p-1.5 border-b border-r border-slate-200 dark:border-slate-700 text-left font-semibold text-slate-600 dark:text-slate-300 w-28">
                          Stato
                        </th>
                        <th className="p-1.5 border-b border-slate-200 dark:border-slate-700 w-8" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b last:border-b-0 border-slate-200 dark:border-slate-700">
                          {columns.map((_, cIdx) => (
                            <td key={cIdx} className="p-1 border-r border-slate-200 dark:border-slate-700">
                              <input
                                type="text"
                                value={row.cells[cIdx] || ''}
                                maxLength={180}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((r, i) =>
                                      i === rIdx
                                        ? {
                                            ...r,
                                            cells: r.cells.map((cv, ci) =>
                                              ci === cIdx ? e.target.value : cv
                                            ),
                                          }
                                        : r
                                    )
                                  )
                                }
                                placeholder="…"
                                className="w-full bg-transparent px-1.5 py-1 text-slate-800 dark:text-slate-100 focus:outline-none"
                              />
                            </td>
                          ))}
                          <td className="p-1 border-r border-slate-200 dark:border-slate-700">
                            <select
                              value={row.status}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((r, i) => (i === rIdx ? { ...r, status: e.target.value } : r))
                                )
                              }
                              className="w-full bg-white dark:bg-slate-900 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100"
                            >
                              {PROGRESS_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              disabled={rows.length <= 1}
                              onClick={() => setRows((prev) => prev.filter((_, i) => i !== rIdx))}
                              className="text-slate-400 hover:text-red-500 disabled:opacity-30"
                              aria-label="Rimuovi riga"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rows.length < 12 && (
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700"
                  >
                    <Plus className="w-3.5 h-3.5" /> Aggiungi riga
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Workspace org access */}
          <label className="flex items-start gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={allowOrgAccess}
              onChange={(e) => setAllowOrgAccess(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
            />
            <span className="text-xs text-slate-600 dark:text-slate-300">
              <strong className="font-semibold text-slate-800 dark:text-slate-100">
                Consenti a tutto il dominio aziendale
              </strong>{' '}
              — utile se invii a gruppi, alias o mailing list aziendali. I destinatari in A/Cc/Ccn vengono autorizzati automaticamente all’invio.
            </span>
          </label>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Annulla
          </button>
          <button
            type="button"
            onClick={handleCreate}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold shadow-sm disabled:opacity-60 transition-colors"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Inserisci nell’email
          </button>
        </div>
      </div>
    </div>
  );
};
