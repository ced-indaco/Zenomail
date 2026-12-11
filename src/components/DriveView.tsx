import React, { useCallback, useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Bold,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  GripVertical,
  HardDrive,
  Home,
  Italic,
  Languages,
  Link2,
  List,
  Loader2,
  Mail,
  Plus,
  Presentation,
  RefreshCw,
  Save,
  Search,
  Share2,
  Sparkles,
  Underline,
  X,
} from 'lucide-react';
import {
  createDriveDocument,
  createDriveFolder,
  downloadDriveFileAsBlob,
  DriveEditScopeError,
  DriveFile,
  InAppDriveContent,
  listDriveFiles,
  readDriveFileInApp,
  updateDriveDocument,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { askGeminiAssist } from '../lib/geminiClient';
import { OutgoingAttachment, WorkspaceAuthError } from '../lib/gmailApi';
import { ZENO_DRIVE_MIME, ZenoDraggedDriveFile } from '../lib/zenoDragDrop';
import { DriveShareModal } from './DriveShareModal';

interface DriveViewProps {
  token: string;
  isMobile?: boolean;
  contacts?: WorkspaceContact[];
  onAttachToCompose: (opts: {
    subject: string;
    linkHtml?: string;
    attachment?: OutgoingAttachment;
  }) => void;
  openFileRequest?: { file: DriveFile; nonce: number } | null;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function formatBytes(raw?: string): string {
  const bytes = Number(raw || 0);
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileTypeLabel(mime: string): string {
  if (mime === 'application/vnd.google-apps.folder') return 'Cartella';
  if (mime === 'application/vnd.google-apps.document') return 'Google Doc';
  if (mime === 'application/vnd.google-apps.spreadsheet') return 'Foglio Google';
  if (mime === 'application/vnd.google-apps.presentation') return 'Presentazione';
  if (mime === 'application/pdf') return 'PDF';
  return mime.split('/').pop()?.toUpperCase() || 'File';
}

function FileTypeIcon({ mime }: { mime: string }) {
  if (mime === 'application/vnd.google-apps.folder') {
    return <Folder className="h-4 w-4 text-amber-500" />;
  }
  if (mime === 'application/vnd.google-apps.spreadsheet') {
    return <FileSpreadsheet className="h-4 w-4 text-emerald-600" />;
  }
  if (mime === 'application/vnd.google-apps.presentation') {
    return <Presentation className="h-4 w-4 text-amber-600" />;
  }
  return <FileText className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />;
}

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"' && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csv[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length > 0 ? rows : [['']];
}

function serializeCsvRows(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((val) => {
          const s = val ?? '';
          if (/[",\n\r]/.test(s)) {
            return `"${s.replace(/"/g, '""')}"`;
          }
          return s;
        })
        .join(',')
    )
    .join('\n');
}

export const DriveView: React.FC<DriveViewProps> = ({
  token,
  isMobile = false,
  contacts = [],
  onAttachToCompose,
  openFileRequest,
  onAuthExpired,
  onNotify,
}) => {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [filterType, setFilterType] = useState<
    'all' | 'docs' | 'sheets' | 'slides' | 'pdf' | 'folders'
  >('all');
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);

  // Sharing modal target (works for both files and folders)
  const [shareTarget, setShareTarget] = useState<DriveFile | null>(null);

  // New folder modal state
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // In-App Viewer / Editor modal state
  const [viewerFile, setViewerFile] = useState<DriveFile | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerContent, setViewerContent] = useState<InAppDriveContent | null>(null);
  const [viewerObjectUrl, setViewerObjectUrl] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [geminiResult, setGeminiResult] = useState<{ title: string; text: string } | null>(null);
  const [geminiBusy, setGeminiBusy] = useState(false);
  const [geminiCopied, setGeminiCopied] = useState(false);
  const htmlEditorRef = useRef<HTMLDivElement>(null);

  // Create Document modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newKind, setNewKind] = useState<'doc' | 'sheet' | 'slide' | 'text'>('doc');
  const [newBody, setNewBody] = useState('');

  const [mutating, setMutating] = useState(false);

  const currentFolderId =
    folderStack.length > 0 ? folderStack[folderStack.length - 1].id : undefined;

  const cleanupViewerUrl = useCallback(() => {
    setViewerObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      cleanupViewerUrl();
    };
  }, [cleanupViewerUrl]);

  const loadFiles = useCallback(
    async (pageToken?: string) => {
      if (!pageToken) setLoading(true);
      try {
        const res = await listDriveFiles(
          token,
          submittedSearch,
          filterType,
          pageToken,
          currentFolderId
        );
        if (pageToken) {
          setFiles((prev) => [...prev, ...res.files]);
        } else {
          setFiles(res.files);
        }
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify(err instanceof Error ? err.message : 'Errore caricamento Google Drive.', 'error');
        }
      } finally {
        setLoading(false);
      }
    },
    [token, submittedSearch, filterType, currentFolderId, onAuthExpired, onNotify]
  );

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const handleOpenInZeno = async (file: DriveFile) => {
    if (file.mimeType === 'application/vnd.google-apps.folder') {
      setSearch('');
      setSubmittedSearch('');
      setFilterType('all');
      setFolderStack((prev) => {
        if (prev.some((f) => f.id === file.id)) return prev;
        return [...prev, { id: file.id, name: file.name }];
      });
      return;
    }

    cleanupViewerUrl();
    setViewerFile(file);
    setViewerContent(null);
    setGeminiResult(null);
    setViewerLoading(true);
    try {
      const content = await readDriveFileInApp(token, file);
      setViewerContent(content);
      if (content.kind === 'html') {
        const cleanHtml = DOMPurify.sanitize(content.textContent || '', {
          USE_PROFILES: { html: true },
          FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
        });
        setTextDraft(cleanHtml);
        setTimeout(() => {
          if (htmlEditorRef.current) {
            htmlEditorRef.current.innerHTML = cleanHtml || '<p><br></p>';
          }
        }, 0);
      } else if (content.kind === 'sheet') {
        setSheetRows(parseCsvRows(content.textContent || ''));
      } else if (content.kind === 'text') {
        setTextDraft(content.textContent || '');
      } else if ((content.kind === 'pdf' || content.kind === 'image') && content.blob) {
        setViewerObjectUrl(URL.createObjectURL(content.blob));
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setViewerFile(null);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Impossibile aprire il file.', 'error');
        setViewerFile(null);
      }
    } finally {
      setViewerLoading(false);
    }
  };

  const handleOpenInZenoRef = useRef(handleOpenInZeno);
  handleOpenInZenoRef.current = handleOpenInZeno;

  useEffect(() => {
    if (!openFileRequest?.file) return;
    void handleOpenInZenoRef.current(openFileRequest.file);
  }, [openFileRequest?.nonce, openFileRequest?.file]);

  const handleDownload = async (file: DriveFile) => {
    setBusyFileId(file.id);
    try {
      const { blob, filename } = await downloadDriveFileAsBlob(token, file);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Download non riuscito.', 'error');
    } finally {
      setBusyFileId(null);
    }
  };

  const handleEmailAttachment = async (file: DriveFile) => {
    setBusyFileId(file.id);
    try {
      const { blob, filename, mimeType } = await downloadDriveFileAsBlob(token, file);
      if (blob.size > 12 * 1024 * 1024) {
        onNotify('File troppo grande per allegato diretto (>12 MB): uso il link Drive.', 'error');
        onAttachToCompose({
          subject: `Condivisione file: ${file.name}`,
          linkHtml: `<p>Ti condivido il file da Google Drive: <a href="${file.webViewLink || '#'}">${file.name}</a></p>`,
        });
        return;
      }
      const base64Content = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const str = String(reader.result || '');
          const idx = str.indexOf(',');
          resolve(idx >= 0 ? str.slice(idx + 1) : str);
        };
        reader.readAsDataURL(blob);
      });
      onAttachToCompose({
        subject: `File allegato: ${file.name}`,
        attachment: { filename, mimeType, base64Content },
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile allegare il file.', 'error');
    } finally {
      setBusyFileId(null);
    }
  };

  const extractViewerPlainText = (): string => {
    if (!viewerContent) return '';
    if (viewerContent.kind === 'html') {
      const rawHtml = htmlEditorRef.current?.innerHTML || textDraft || '';
      return rawHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    if (viewerContent.kind === 'sheet') {
      return serializeCsvRows(sheetRows);
    }
    if (viewerContent.kind === 'text') {
      return textDraft;
    }
    return '';
  };

  const handleDriveGeminiAssist = async (mode: 'summarize' | 'translate') => {
    if (!viewerFile || !viewerContent || geminiBusy) return;
    const plain = extractViewerPlainText();
    if (!plain.trim()) {
      onNotify('Nessun testo leggibile estratto da questo file per Gemini.', 'error');
      return;
    }
    setGeminiBusy(true);
    setGeminiResult({
      title: mode === 'summarize' ? 'Riassunto Gemini' : 'Traduzione Gemini',
      text: '',
    });
    try {
      const prompt =
        mode === 'summarize'
          ? `Riassumi il file "${viewerFile.name}" evidenziando sintesi esecutiva, punti chiave e scadenze o azioni.`
          : `Se il documento "${viewerFile.name}" è prevalentemente in italiano traducilo in inglese professionale; se è in inglese o altra lingua traducilo fedelmente in italiano.`;
      const text = await askGeminiAssist(token, {
        task: 'drive_assist',
        prompt,
        context: plain.slice(0, 22_000),
      });
      setGeminiResult({
        title: mode === 'summarize' ? 'Riassunto Gemini' : 'Traduzione Gemini',
        text: text.trim() || 'Nessuna risposta generata.',
      });
    } catch (err) {
      setGeminiResult(null);
      const msg = err instanceof Error ? err.message : 'Elaborazione Gemini non riuscita.';
      if (msg.toLowerCase().includes('401') || msg.toLowerCase().includes('scaduta')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setGeminiBusy(false);
    }
  };

  const handleSaveEditedFileNow = async () => {
    if (!viewerFile || !viewerContent?.editable || mutating) return;
    let payloadContent = textDraft;
    let kind: 'doc' | 'sheet' | 'text' = 'text';
    if (viewerContent.kind === 'html') {
      payloadContent = htmlEditorRef.current?.innerHTML || '';
      kind = 'doc';
    } else if (viewerContent.kind === 'sheet') {
      payloadContent = serializeCsvRows(sheetRows);
      kind = 'sheet';
    }

    setMutating(true);
    try {
      try {
        await updateDriveDocument(token, viewerFile, payloadContent);
        onNotify(`"${viewerFile.name}" aggiornato su Google Drive.`, 'success');
        await loadFiles();
      } catch (err) {
        if (err instanceof DriveEditScopeError) {
          const copy = await createDriveDocument(token, {
            name: `${viewerFile.name} (Modificato)`,
            kind,
            content: payloadContent,
          });
          onNotify(`Nuova copia "${copy.name}" salvata su Google Drive.`, 'success');
          await loadFiles();
        } else {
          throw err;
        }
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione Drive non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleCreateDocumentNow = async () => {
    const cleanName = newTitle.trim();
    if (!cleanName || mutating) return;

    setMutating(true);
    try {
      const formattedContent =
        newKind === 'doc'
          ? `<p>${(newBody || '').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`
          : newKind === 'sheet'
          ? newBody || 'Colonna 1,Colonna 2,Colonna 3\n,,'
          : newBody;
      const created = await createDriveDocument(token, {
        name: cleanName,
        kind: newKind,
        content: formattedContent,
      });
      onNotify(`"${created.name}" creato su Google Drive.`, 'success');
      setCreateOpen(false);
      setNewTitle('');
      setNewBody('');
      await loadFiles();
      if (newKind !== 'slide') {
        await handleOpenInZeno(created);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione Drive non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleCreateFolderNow = async () => {
    const cleanName = newFolderName.trim();
    if (!cleanName || mutating) return;
    setMutating(true);
    try {
      const created = await createDriveFolder(token, cleanName, currentFolderId);
      onNotify(`Cartella "${created.name}" creata su Google Drive.`, 'success');
      setNewFolderOpen(false);
      setNewFolderName('');
      await loadFiles();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Creazione cartella non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Toolbar */}
      {isMobile ? (
        <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Nuovo doc
              </button>
              <button
                type="button"
                onClick={() => setNewFolderOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FolderPlus className="h-3.5 w-3.5 text-amber-500" />
                Cartella
              </button>
            </div>
            <button
              type="button"
              onClick={() => loadFiles()}
              disabled={loading}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              aria-label="Aggiorna Drive"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmittedSearch(search);
            }}
            className="relative"
          >
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cerca file su Drive..."
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSubmittedSearch('');
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {[
              { id: 'all' as const, label: 'Tutti' },
              { id: 'docs' as const, label: 'Docs' },
              { id: 'sheets' as const, label: 'Fogli' },
              { id: 'slides' as const, label: 'Slide' },
              { id: 'pdf' as const, label: 'PDF' },
              { id: 'folders' as const, label: 'Cartelle' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilterType(item.id)}
                className={`shrink-0 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${
                  filterType === item.id
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <Plus className="h-4 w-4" />
              Nuovo documento
            </button>

            <button
              type="button"
              onClick={() => setNewFolderOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Crea nuova cartella su Google Drive"
            >
              <FolderPlus className="h-3.5 w-3.5 text-amber-500" />
              Nuova cartella
            </button>

            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Google Drive
              </span>
            </div>

            <div className="flex flex-wrap items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {[
                { id: 'all' as const, label: 'Tutti' },
                { id: 'docs' as const, label: 'Docs' },
                { id: 'sheets' as const, label: 'Fogli' },
                { id: 'slides' as const, label: 'Presentazioni' },
                { id: 'pdf' as const, label: 'PDF' },
                { id: 'folders' as const, label: 'Cartelle' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilterType(item.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    filterType === item.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSubmittedSearch(search);
              }}
              className="relative"
            >
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca file su Drive..."
                className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </form>
            <button
              type="button"
              onClick={() => loadFiles()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Aggiorna
            </button>
          </div>
        </div>
      )}

      {/* File Table / Mobile Card List */}
      <div className={`zeno-scroll flex-1 overflow-auto ${isMobile ? 'p-3 pb-6' : 'p-4 sm:p-6'}`}>
        <div className="mx-auto max-w-6xl overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {folderStack.length > 0 && !submittedSearch && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setFolderStack([])}
                className="inline-flex items-center gap-1 rounded px-2 py-1 font-semibold text-slate-600 hover:bg-white hover:text-[#0F6CBD] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
              >
                <Home className="h-3.5 w-3.5" />
                Il mio Drive
              </button>
              {folderStack.map((crumb, idx) => {
                const isLast = idx === folderStack.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => setFolderStack((prev) => prev.slice(0, idx + 1))}
                      className={`max-w-[200px] truncate rounded px-2 py-1 ${
                        isLast
                          ? 'font-bold text-slate-900 dark:text-white'
                          : 'font-medium text-slate-600 hover:bg-white hover:text-[#0F6CBD] dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
          {loading && files.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-11 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : files.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <HardDrive className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Nessun file trovato su Google Drive
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Modifica i filtri o crea un nuovo documento direttamente da qui.
              </p>
            </div>
          ) : isMobile ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {files.map((file) => {
                const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                const isBusy = busyFileId === file.id;
                const dateLabel = file.modifiedTime
                  ? new Date(file.modifiedTime).toLocaleDateString('it-IT', {
                      day: '2-digit',
                      month: 'short',
                    })
                  : '';
                return (
                  <div key={file.id} className="space-y-2 p-3">
                    <button
                      type="button"
                      onClick={() => handleOpenInZeno(file)}
                      className="flex w-full items-start gap-2.5 text-left"
                    >
                      <div className="mt-0.5 shrink-0">
                        <FileTypeIcon mime={file.mimeType} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {file.name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {[getFileTypeLabel(file.mimeType), dateLabel, isFolder ? '' : formatBytes(file.size)]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5 pl-6">
                      <button
                        type="button"
                        onClick={() => handleOpenInZeno(file)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                      >
                        {isFolder ? <Folder className="h-3.5 w-3.5 text-amber-500" /> : <Eye className="h-3.5 w-3.5" />}
                        Apri
                      </button>
                      <button
                        type="button"
                        onClick={() => setShareTarget(file)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-[#0F6CBD] dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        Condividi
                      </button>
                      {!isFolder && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleEmailAttachment(file)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Mail className="h-3.5 w-3.5" />
                            Allega
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDownload(file)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            aria-label="Scarica file"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Nome file</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3">Ultima modifica</th>
                    <th className="px-4 py-3 text-right">Dimensione</th>
                    <th className="px-4 py-3 text-right">Azioni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {files.map((file) => {
                    const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                    const isBusy = busyFileId === file.id;
                    return (
                      <tr
                        key={file.id}
                        draggable={!isFolder}
                        onDragStart={(e) => {
                          if (isFolder) return;
                          e.dataTransfer.effectAllowed = 'copy';
                          const payload: ZenoDraggedDriveFile = {
                            id: file.id,
                            name: file.name,
                            mimeType: file.mimeType,
                            webViewLink: file.webViewLink,
                            size: file.size,
                          };
                          e.dataTransfer.setData(ZENO_DRIVE_MIME, JSON.stringify(payload));
                        }}
                        title={
                          isFolder
                            ? undefined
                            : 'Clicca per aprire · Oppure trascina su una bozza email aperta per allegarlo/linkarlo'
                        }
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${
                          !isFolder ? 'cursor-grab active:cursor-grabbing' : ''
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            {!isFolder && (
                              <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-300 dark:text-slate-600" />
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenInZeno(file)}
                              className="flex items-center gap-2.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                            >
                              <FileTypeIcon mime={file.mimeType} />
                              <span className="max-w-xs truncate font-semibold text-slate-900 dark:text-slate-100">
                                {file.name}
                              </span>
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                          {getFileTypeLabel(file.mimeType)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums dark:text-slate-400">
                          {file.modifiedTime
                            ? new Date(file.modifiedTime).toLocaleDateString('it-IT', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                              })
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums dark:text-slate-400">
                          {formatBytes(file.size)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setShareTarget(file)}
                              className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                              title={
                                isFolder
                                  ? 'Condividi cartella su Google Drive'
                                  : 'Condividi file su Google Drive'
                              }
                            >
                              <Share2 className="h-3 w-3" />
                              Condividi
                            </button>
                            {isFolder ? (
                              <button
                                type="button"
                                onClick={() => handleOpenInZeno(file)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                title="Apri cartella dentro Zeno"
                              >
                                <Folder className="h-3 w-3 text-amber-500" />
                                Apri
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenInZeno(file)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                                  title="Apri e modifica dentro Zeno"
                                >
                                  <Eye className="h-3 w-3" />
                                  Apri
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleEmailAttachment(file)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F6CBD] hover:text-[#0F6CBD] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  title="Invia questo file come allegato email"
                                >
                                  <Mail className="h-3 w-3" />
                                  Allega
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDownload(file)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  title="Scarica sul PC"
                                >
                                  <Download className="h-3 w-3" />
                                </button>
                              </>
                            )}
                            {file.webViewLink && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAttachToCompose({
                                      subject: `Link Google Drive: ${file.name}`,
                                      linkHtml: `<p>Ecco il collegamento su Google Drive:<br><a href="${file.webViewLink}">${file.name}</a></p>`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  title="Condividi link via email"
                                >
                                  <Link2 className="h-3 w-3" />
                                </button>
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                  title="Apri su Google Drive esterno"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {nextPageToken && (
            <div className="border-t border-slate-200 p-3 text-center dark:border-slate-800">
              <button
                type="button"
                onClick={() => loadFiles(nextPageToken)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Carica altri file
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Create New Document Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Nuovo file su Google Drive
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tipo di file
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { id: 'doc' as const, label: 'Google Doc', icon: FileText },
                    { id: 'sheet' as const, label: 'Foglio', icon: FileSpreadsheet },
                    { id: 'slide' as const, label: 'Slide', icon: Presentation },
                    { id: 'text' as const, label: 'Nota .txt', icon: FileText },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = newKind === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNewKind(opt.id)}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Titolo documento
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Es. Verbale riunione dicembre"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {newKind !== 'slide' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {newKind === 'sheet' ? 'Righe CSV iniziali (opzionale)' : 'Contenuto iniziale (opzionale)'}
                  </label>
                  <textarea
                    rows={5}
                    value={newBody}
                    onChange={(e) => setNewBody(e.target.value)}
                    placeholder={
                      newKind === 'sheet'
                        ? 'Voce,Quantità,Importo\nConsulenza,1,1200'
                        : 'Scrivi qui il testo iniziale del documento...'
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-3 font-sans text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={!newTitle.trim() || mutating}
                onClick={() => void handleCreateDocumentNow()}
                className="rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                Crea su Google Drive
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App File Viewer & Editor Modal */}
      {viewerFile && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 ${
            isMobile ? 'p-0' : 'p-3 sm:p-6'
          }`}
        >
          <div
            className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 ${
              isMobile
                ? 'h-dvh-screen pt-safe pb-safe rounded-none border-0'
                : 'h-[90vh] max-w-5xl rounded-xl border border-slate-200 dark:border-slate-800'
            }`}
          >
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2.5">
                <FileTypeIcon mime={viewerFile.mimeType} />
                <div className="min-w-0">
                  <h3 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                    {viewerFile.name}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {getFileTypeLabel(viewerFile.mimeType)} · Anteprima e modifica in Zeno
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {viewerContent &&
                  (viewerContent.kind === 'html' ||
                    viewerContent.kind === 'sheet' ||
                    viewerContent.kind === 'text') && (
                    <>
                      <button
                        type="button"
                        disabled={geminiBusy}
                        onClick={() => handleDriveGeminiAssist('summarize')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                      >
                        {geminiBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Riassumi
                      </button>
                      <button
                        type="button"
                        disabled={geminiBusy}
                        onClick={() => handleDriveGeminiAssist('translate')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Languages className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        Traduci
                      </button>
                    </>
                  )}
                {viewerContent?.editable && (
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void handleSaveEditedFileNow()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Salva modifiche su Drive
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShareTarget(viewerFile)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Condividi
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(viewerFile)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  Scarica
                </button>
                {viewerFile.webViewLink && (
                  <a
                    href={viewerFile.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Apri in Google
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    cleanupViewerUrl();
                    setViewerFile(null);
                    setViewerContent(null);
                    setGeminiResult(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="zeno-scroll flex-1 overflow-auto bg-[#F5F7FA] p-4 dark:bg-[#0B1120]">
              {geminiResult && (
                <div className="mx-auto mb-4 max-w-4xl rounded-xl border border-sky-200 bg-sky-50/80 p-4 dark:border-sky-900/60 dark:bg-sky-950/35">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span>{geminiResult.title}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {geminiResult.text && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(geminiResult.text);
                              setGeminiCopied(true);
                              setTimeout(() => setGeminiCopied(false), 1800);
                            } catch {
                              onNotify('Copia non riuscita.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {geminiCopied ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              Copiato
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copia
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setGeminiResult(null)}
                        className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {geminiBusy && !geminiResult.text ? (
                    <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                      Elaborazione del documento in corso...
                    </div>
                  ) : (
                    <div className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200 sm:text-sm">
                      {geminiResult.text}
                    </div>
                  )}
                </div>
              )}
              {viewerLoading ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  Caricamento contenuto da Google Drive...
                </div>
              ) : viewerContent?.kind === 'html' ? (
                <div className="mx-auto max-w-4xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800">
                  <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => document.execCommand('bold')}
                      className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
                      title="Grassetto (Ctrl+B / ⌘B)"
                    >
                      <Bold className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => document.execCommand('italic')}
                      className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
                      title="Corsivo (Ctrl+I / ⌘I)"
                    >
                      <Italic className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => document.execCommand('underline')}
                      className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
                      title="Sottolineato (Ctrl+U / ⌘U)"
                    >
                      <Underline className="h-3.5 w-3.5" />
                    </button>
                    <label
                      className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-slate-700 hover:bg-slate-200"
                      title="Colore testo"
                    >
                      <span className="text-[11px] font-bold leading-none">A</span>
                      <input
                        type="color"
                        defaultValue="#0F172A"
                        onChange={(e) => {
                          htmlEditorRef.current?.focus();
                          document.execCommand('styleWithCSS', false, 'true');
                          document.execCommand('foreColor', false, e.target.value);
                        }}
                        className="h-4 w-4 cursor-pointer rounded border border-slate-300 bg-transparent p-0"
                        aria-label="Colore testo documento"
                      />
                    </label>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => document.execCommand('insertUnorderedList')}
                      className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
                      title="Elenco puntato"
                    >
                      <List className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div
                    ref={htmlEditorRef}
                    contentEditable
                    onKeyDown={(e) => {
                      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
                      const k = e.key.toLowerCase();
                      if (k === 'b' || k === 'i' || k === 'u') {
                        e.preventDefault();
                        e.stopPropagation();
                        document.execCommand(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
                      }
                    }}
                    className="email-html-body min-h-[55vh] bg-white p-8 text-slate-900 focus:outline-none"
                  />
                </div>
              ) : viewerContent?.kind === 'sheet' ? (
                <div className="mx-auto max-w-5xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Fai clic su qualsiasi cella per modificarla, poi salva su Google Drive.
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSheetRows((prev) => [
                            ...prev,
                            new Array(Math.max(1, prev[0]?.length || 3)).fill(''),
                          ])
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        + Aggiungi riga
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSheetRows((prev) => prev.map((r) => [...r, '']))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        + Aggiungi colonna
                      </button>
                    </div>
                  </div>
                  <div className="overflow-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <table className="w-full border-collapse text-xs">
                      <tbody>
                        {sheetRows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? 'bg-slate-50 font-semibold dark:bg-slate-950'
                                : 'border-t border-slate-100 dark:border-slate-800'
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="min-w-[120px] border-r border-slate-100 p-0 dark:border-slate-800"
                              >
                                <input
                                  type="text"
                                  value={cell}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setSheetRows((prev) =>
                                      prev.map((r, ri) =>
                                        ri === rIdx
                                          ? r.map((c, ci) => (ci === cIdx ? val : c))
                                          : r
                                      )
                                    );
                                  }}
                                  className="w-full bg-transparent px-2.5 py-2 text-xs text-slate-900 focus:bg-sky-50/40 focus:outline-none dark:text-slate-100 dark:focus:bg-sky-950/30"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : viewerContent?.kind === 'text' ? (
                <div className="mx-auto max-w-4xl">
                  <textarea
                    rows={22}
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white p-5 font-mono text-xs leading-relaxed text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              ) : viewerContent?.kind === 'pdf' && viewerObjectUrl ? (
                <iframe
                  src={viewerObjectUrl}
                  title={viewerFile.name}
                  className="h-full min-h-[70vh] w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800"
                />
              ) : viewerContent?.kind === 'image' && viewerObjectUrl ? (
                <div className="flex h-full items-center justify-center">
                  <img
                    src={viewerObjectUrl}
                    alt={viewerFile.name}
                    className="max-h-[75vh] max-w-full rounded-xl border border-slate-200 object-contain shadow-sm dark:border-slate-800"
                  />
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                  <FileText className="h-12 w-12 text-slate-400" />
                  <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
                    Anteprima non disponibile per questo formato binario ({viewerFile.mimeType})
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Usa il pulsante Scarica o Apri in Google qui sopra.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* New Folder Modal */}
      {newFolderOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateFolderNow();
            }}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FolderPlus className="h-4 w-4 text-amber-500" />
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Nuova cartella Google Drive
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Nome cartella
              </label>
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Es. Progetti Clienti 2026"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={!newFolderName.trim() || mutating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {mutating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Crea cartella
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Share File or Folder Modal */}
      {shareTarget && (
        <DriveShareModal
          open={shareTarget !== null}
          onClose={() => setShareTarget(null)}
          fileId={shareTarget.id}
          fileName={shareTarget.name}
          directUrl={
            shareTarget.webViewLink ||
            (shareTarget.mimeType === 'application/vnd.google-apps.folder'
              ? `https://drive.google.com/drive/folders/${encodeURIComponent(shareTarget.id)}`
              : `https://drive.google.com/file/d/${encodeURIComponent(shareTarget.id)}/view`)
          }
          isFolder={shareTarget.mimeType === 'application/vnd.google-apps.folder'}
          token={token}
          contacts={contacts}
          accentVariant="blue"
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
