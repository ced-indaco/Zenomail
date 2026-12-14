import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Archive,
  ArrowLeft,
  Copy,
  Download,
  Eye,
  Filter,
  Folder,
  FolderPlus,
  Forward,
  HardDriveUpload,
  Mail,
  MailCheck,
  Paperclip,
  Search,
  X,
} from 'lucide-react';
import { PstAttachmentItem, PstEmailItem, PstFolderNode } from '../lib/pstReader';
import { HydratedPstArchive } from '../lib/pstStorage';
import { FlatPstFolderEntry, formatPstSize } from '../lib/pstTransfer';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { uploadFileToDrive, WorkspaceContact } from '../lib/workspaceApis';
import { buildMsgBlob, sanitizeMsgFilename } from '../lib/msgFormat';
import { buildEmlBlob, sanitizeEmlFilename } from '../lib/emlFormat';
import {
  AttachmentPreviewModal,
  isPreviewableAttachment,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { ComposeInitialState } from './ComposeModal';
import { UserAvatar } from './UserAvatar';
import { EmailContactInput } from './EmailContactInput';
import { PstTransferModal } from './PstTransferModal';

export interface PstConsultationPaneProps {
  archive: HydratedPstArchive;
  selectedFolder: PstFolderNode;
  folders: FlatPstFolderEntry[];
  token: string;
  contacts: WorkspaceContact[];
  isMobile?: boolean;
  onSelectFolder: (folderId: string) => void;
  onCreateFolder: (folderName: string) => Promise<void>;
  onRefreshArchive: () => Promise<void>;
  onBackToMail: () => void;
  onForwardViaGmail: (initial: ComposeInitialState) => void;
  onTransferredToGmail: (targetLabelIds: string[]) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SearchEntry {
  email: PstEmailItem;
  folderName: string;
  folderId: string;
}

export const PstConsultationPane: React.FC<PstConsultationPaneProps> = ({
  archive,
  selectedFolder,
  folders,
  token,
  contacts,
  isMobile = false,
  onSelectFolder,
  onCreateFolder,
  onRefreshArchive,
  onBackToMail,
  onForwardViaGmail,
  onTransferredToGmail,
  onAuthExpired,
  onNotify,
}) => {
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(
    () => selectedFolder.emails[0]?.id || null
  );
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [searchScope, setSearchScope] = useState<'folder' | 'archive'>('folder');
  const [filterSender, setFilterSender] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterOnlyAttachments, setFilterOnlyAttachments] = useState(false);

  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [previewState, setPreviewState] = useState<{
    items: PreviewAttachmentItem[];
    initialIndex: number;
  } | null>(null);

  const [transferModal, setTransferModal] = useState<{
    emails: PstEmailItem[];
    defaultAction: 'copy' | 'transfer';
  } | null>(null);

  // Keep checkedIds & selectedEmailId consistent when switching archive/folder
  useEffect(() => {
    setCheckedIds([]);
    setSelectedEmailId(selectedFolder.emails[0]?.id || null);
  }, [archive.id, selectedFolder.id]);

  const filteredEntries = useMemo<SearchEntry[]>(() => {
    const pool: SearchEntry[] =
      searchScope === 'archive'
        ? folders.flatMap(({ node }) =>
            node.emails.map((email) => ({
              email,
              folderName: node.name,
              folderId: node.id,
            }))
          )
        : selectedFolder.emails.map((email) => ({
            email,
            folderName: selectedFolder.name,
            folderId: selectedFolder.id,
          }));

    const q = search.trim().toLowerCase();
    const senderQ = filterSender.trim().toLowerCase();
    const fromMs = filterDateFrom ? new Date(`${filterDateFrom}T00:00:00`).getTime() : null;
    const toMs = filterDateTo ? new Date(`${filterDateTo}T23:59:59`).getTime() : null;

    return pool
      .filter(({ email }) => {
        if (filterOnlyAttachments && !email.hasAttachments) return false;
        if (fromMs !== null && email.deliveryTime < fromMs) return false;
        if (toMs !== null && email.deliveryTime > toMs) return false;
        if (senderQ) {
          const senderMatch =
            email.senderName.toLowerCase().includes(senderQ) ||
            email.senderEmail.toLowerCase().includes(senderQ) ||
            email.displayTo.toLowerCase().includes(senderQ);
          if (!senderMatch) return false;
        }
        if (q) {
          const textMatch =
            email.subject.toLowerCase().includes(q) ||
            email.senderName.toLowerCase().includes(q) ||
            email.senderEmail.toLowerCase().includes(q) ||
            email.bodyText.toLowerCase().includes(q) ||
            (email.bodyHtml &&
              email.bodyHtml.replace(/<[^>]+>/g, ' ').toLowerCase().includes(q));
          if (!textMatch) return false;
        }
        return true;
      })
      .sort((a, b) => b.email.deliveryTime - a.email.deliveryTime);
  }, [
    folders,
    selectedFolder,
    searchScope,
    search,
    filterSender,
    filterDateFrom,
    filterDateTo,
    filterOnlyAttachments,
  ]);

  const selectedEmail = useMemo(() => {
    if (!selectedEmailId) return null;
    return (
      filteredEntries.find((e) => e.email.id === selectedEmailId)?.email ||
      selectedFolder.emails.find((e) => e.id === selectedEmailId) ||
      null
    );
  }, [filteredEntries, selectedFolder.emails, selectedEmailId]);

  const checkedEmails = useMemo(() => {
    const idSet = new Set(checkedIds);
    return filteredEntries.map((e) => e.email).filter((e) => idSet.has(e.id));
  }, [filteredEntries, checkedIds]);

  const allVisibleChecked =
    filteredEntries.length > 0 && checkedIds.length === filteredEntries.length;

  const hasActiveFilters =
    searchScope === 'archive' ||
    filterSender.trim().length > 0 ||
    filterDateFrom.length > 0 ||
    filterDateTo.length > 0 ||
    filterOnlyAttachments;

  const resetFilters = () => {
    setSearch('');
    setSearchScope('folder');
    setFilterSender('');
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterOnlyAttachments(false);
  };

  const handleSubmitNewFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || creatingFolder) return;
    setCreatingFolder(true);
    try {
      await onCreateFolder(clean);
      setNewFolderName('');
      setShowNewFolderInput(false);
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSaveAsFormat = async (email: PstEmailItem, fmt: 'msg' | 'eml') => {
    try {
      const attPayload: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of email.attachments) {
        const blob = att.readBlob();
        if (!blob) continue;
        const ab = await blob.arrayBuffer();
        attPayload.push({
          filename: att.filename,
          mimeType: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(ab),
        });
      }
      const payload = {
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc,
        deliveryTime: email.deliveryTime,
        htmlBody: email.bodyHtml,
        textBody: email.bodyText,
        attachments: attPayload,
      };
      const blob = fmt === 'msg' ? buildMsgBlob(payload) : buildEmlBlob(payload);
      const filename =
        fmt === 'msg' ? sanitizeMsgFilename(email.subject) : sanitizeEmlFilename(email.subject);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Messaggio salvato in formato .${fmt.toUpperCase()}.`, 'success');
    } catch {
      onNotify(`Impossibile salvare il messaggio in formato .${fmt.toUpperCase()}.`, 'error');
    }
  };

  const handleDownloadAttachment = (att: PstAttachmentItem) => {
    const blob = att.readBlob();
    if (!blob) {
      onNotify('Impossibile estrarre questo allegato dal .PST.', 'error');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handlePreviewAttachment = (email: PstEmailItem, clickedIdx: number) => {
    const previewable = email.attachments.filter((att) => isPreviewableAttachment(att.filename));
    if (previewable.length === 0) return;
    const items: PreviewAttachmentItem[] = previewable.map((att) => ({
      id: `${email.id}-${att.index}-${att.filename}`,
      filename: att.filename,
      mimeType: '',
      size: att.size,
      loadBlob: async () => {
        const blob = att.readBlob();
        if (!blob) throw new Error('Impossibile estrarre l’allegato per l’anteprima.');
        return blob;
      },
    }));
    const idx = Math.max(
      0,
      previewable.findIndex((att) => att.index === clickedIdx)
    );
    setPreviewState({ items, initialIndex: idx });
  };

  const handleUploadAttachmentToDrive = async (att: PstAttachmentItem) => {
    if (uploadingDrive) return;
    setUploadingDrive(true);
    try {
      const blob = att.readBlob();
      if (!blob) throw new Error('Impossibile leggere i dati dell’allegato.');
      await uploadFileToDrive(
        token,
        att.filename,
        blob.type || 'application/octet-stream',
        blob
      );
      onNotify(`"${att.filename}" salvato su Google Drive.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Upload su Drive fallito.', 'error');
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleForwardEmail = (email: PstEmailItem) => {
    const body = email.bodyHtml
      ? email.bodyHtml
      : `<pre>${email.bodyText.replace(/</g, '&lt;')}</pre>`;
    onForwardViaGmail({
      mode: 'forward',
      to: '',
      subject: `I: ${email.subject}`,
      quotedHtml: `<div style="border-left:2px solid #cbd5e1;padding-left:12px;color:#475569;font-size:13px;">
        <p><strong>Da archivio .PST (${archive.filename})</strong><br>
        <strong>Mittente:</strong> ${email.senderName} &lt;${email.senderEmail}&gt;<br>
        <strong>Data:</strong> ${new Date(email.deliveryTime).toLocaleString('it-IT')}<br>
        <strong>Oggetto:</strong> ${email.subject}</p>
        ${body}
      </div>`,
    });
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Consultation Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-sky-50/70 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={onBackToMail}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Torna alla Posta
          </button>

          <div className="flex min-w-0 items-center gap-1.5 text-slate-700 dark:text-slate-200">
            <Archive className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="truncate font-semibold">{archive.filename}</span>
            <span className="text-slate-400">·</span>
            <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {archive.kind === 'zeno' ? 'Archivio Zeno' : 'Importato'} · {archive.totalMessages}{' '}
              email · {formatPstSize(archive.sizeBytes)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={selectedFolder.id}
            onChange={(e) => {
              setSearchScope('folder');
              onSelectFolder(e.target.value);
            }}
            aria-label="Cartella interna .PST"
            className="max-w-[210px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {folders.map(({ node, depth }) => (
              <option key={node.id} value={node.id}>
                {'— '.repeat(Math.min(depth, 3))}
                {node.name} ({node.emailCount})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowNewFolderInput((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="Crea una nuova cartella in questo .PST"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="hidden sm:inline">Nuova cartella</span>
          </button>
        </div>
      </div>

      {showNewFolderInput && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSubmitNewFolder();
              }
            }}
            placeholder={`Nuova cartella dentro ${archive.filename}...`}
            className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={!newFolderName.trim() || creatingFolder}
            onClick={() => void handleSubmitNewFolder()}
            className="rounded-lg bg-[#0F6CBD] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Crea
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolderInput(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Split List + Reading Pane */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Email List */}
        <section
          className={`flex min-w-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile
              ? selectedEmail
                ? 'hidden'
                : 'w-full'
              : 'w-80 shrink-0 lg:w-96'
          }`}
        >
          <div className="border-b border-slate-200 p-2.5 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    searchScope === 'archive'
                      ? 'Cerca in tutto il .PST...'
                      : `Cerca in ${selectedFolder.name}...`
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  showFilters || hasActiveFilters
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                Filtri
              </button>
            </div>

            {showFilters && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Ambito:</span>
                  <div className="flex rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setSearchScope('folder')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        searchScope === 'folder'
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Cartella
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchScope('archive')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        searchScope === 'archive'
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Tutto il .PST
                    </button>
                  </div>
                </div>

                <EmailContactInput
                  openOnFocus={false}
                  value={filterSender}
                  onChange={setFilterSender}
                  contacts={contacts}
                  placeholder="Mittente o destinatario..."
                  inputClassName="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500">Da data</label>
                    <input
                      type="date"
                      value={filterDateFrom}
                      onChange={(e) => setFilterDateFrom(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500">A data</label>
                    <input
                      type="date"
                      value={filterDateTo}
                      onChange={(e) => setFilterDateTo(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={filterOnlyAttachments}
                      onChange={(e) => setFilterOnlyAttachments(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    Solo con allegati
                  </label>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    Azzera filtri
                  </button>
                </div>
              </div>
            )}

            {/* Selection Header & Bulk Copy / Transfer Bar */}
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={allVisibleChecked}
                  onChange={(e) =>
                    setCheckedIds(
                      e.target.checked ? filteredEntries.map((item) => item.email.id) : []
                    )
                  }
                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                />
                <span>
                  {checkedEmails.length > 0
                    ? `${checkedEmails.length} selezionate`
                    : selectedFolder.name}
                </span>
              </label>
              <span className="font-mono tabular-nums">{filteredEntries.length} email</span>
            </div>

            {checkedEmails.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setTransferModal({ emails: checkedEmails, defaultAction: 'copy' })
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  Copia in Zeno
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTransferModal({ emails: checkedEmails, defaultAction: 'transfer' })
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <MailCheck className="h-3.5 w-3.5 shrink-0" />
                  Trasferisci in Zeno
                </button>
              </div>
            )}
          </div>

          <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {filteredEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nessuna email in questa cartella del .PST.
              </div>
            ) : (
              filteredEntries.map(({ email, folderName }) => {
                const active = selectedEmail?.id === email.id;
                const checked = checkedIds.includes(email.id);
                return (
                  <div
                    key={email.id}
                    onClick={() => setSelectedEmailId(email.id)}
                    className={`flex cursor-pointer items-start gap-2.5 px-3 py-3 transition-colors ${
                      active
                        ? 'bg-sky-50/90 dark:bg-sky-950/50'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        setCheckedIds((prev) =>
                          e.target.checked
                            ? [...prev, email.id]
                            : prev.filter((id) => id !== email.id)
                        );
                      }}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[#0F6CBD]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {email.senderName}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                          {new Date(email.deliveryTime).toLocaleDateString('it-IT', {
                            day: '2-digit',
                            month: '2-digit',
                            year: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-700 dark:text-slate-300">
                        {email.subject}
                      </p>
                      <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[11px] text-slate-400">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {email.hasAttachments && <Paperclip className="h-3 w-3 shrink-0" />}
                          <span className="truncate">{email.bodyText.slice(0, 60)}</span>
                        </div>
                        {searchScope === 'archive' && folderName && (
                          <span className="shrink-0 text-[10px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                            {folderName}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Reading Pane */}
        <section
          className={`zeno-scroll flex-1 overflow-y-auto p-5 ${
            isMobile && !selectedEmail ? 'hidden' : 'block'
          }`}
        >
          {!selectedEmail ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-slate-400">
              <Mail className="h-10 w-10 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
                Seleziona un messaggio dall’archivio .PST
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setSelectedEmailId(null)}
                  className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Torna all’elenco
                </button>
              )}

              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div className="flex min-w-0 items-start gap-3">
                  <UserAvatar
                    name={selectedEmail.senderName}
                    email={selectedEmail.senderEmail}
                    contacts={contacts}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {selectedEmail.subject}
                    </h2>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      <strong>{selectedEmail.senderName}</strong>{' '}
                      {selectedEmail.senderEmail ? `<${selectedEmail.senderEmail}>` : ''}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      A: {selectedEmail.displayTo || '—'} ·{' '}
                      {new Date(selectedEmail.deliveryTime).toLocaleString('it-IT')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setTransferModal({
                        emails: [selectedEmail],
                        defaultAction: 'copy',
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copia in Zeno
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTransferModal({
                        emails: [selectedEmail],
                        defaultAction: 'transfer',
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    <MailCheck className="h-3.5 w-3.5" />
                    Trasferisci in Zeno
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveAsFormat(selectedEmail, 'msg')}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    .MSG
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveAsFormat(selectedEmail, 'eml')}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    .EML
                  </button>
                  <button
                    type="button"
                    onClick={() => handleForwardEmail(selectedEmail)}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Inoltra
                  </button>
                </div>
              </div>

              {selectedEmail.attachments.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {selectedEmail.attachments.map((att) => {
                    const canPreview = isPreviewableAttachment(att.filename);
                    return (
                      <div
                        key={att.index}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                        {canPreview ? (
                          <button
                            type="button"
                            onClick={() => handlePreviewAttachment(selectedEmail, att.index)}
                            className="max-w-[180px] truncate text-left font-medium text-slate-700 hover:text-[#0F6CBD] hover:underline dark:text-slate-200 dark:hover:text-[#479EF5]"
                          >
                            {att.filename}
                          </button>
                        ) : (
                          <span className="max-w-[180px] truncate font-medium text-slate-700 dark:text-slate-200">
                            {att.filename}
                          </span>
                        )}
                        {canPreview && (
                          <button
                            type="button"
                            onClick={() => handlePreviewAttachment(selectedEmail, att.index)}
                            className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-800"
                            title="Anteprima"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownloadAttachment(att)}
                          className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                          title="Scarica"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={uploadingDrive}
                          onClick={() => void handleUploadAttachmentToDrive(att)}
                          className="rounded p-1 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400"
                          title="Salva su Google Drive"
                        >
                          <HardDriveUpload className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div data-email-paper="1" className="mt-5 rounded-lg bg-white p-3 text-slate-900">
                {selectedEmail.bodyHtml ? (
                  <div
                    className="email-html-body"
                    dangerouslySetInnerHTML={{
                      __html: DOMPurify.sanitize(selectedEmail.bodyHtml, {
                        USE_PROFILES: { html: true },
                        FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
                      }),
                    }}
                  />
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                    {selectedEmail.bodyText || '(Messaggio senza contenuto testuale)'}
                  </pre>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {transferModal && (
        <PstTransferModal
          mode="pst_to_gmail"
          token={token}
          sourceArchiveId={archive.id}
          sourceArchiveName={archive.filename}
          pstEmails={transferModal.emails}
          defaultAction={transferModal.defaultAction}
          onPstTransferred={(transferredIds, removedFromPst, targetLabelIds) => {
            if (removedFromPst) {
              setCheckedIds((prev) => prev.filter((id) => !transferredIds.includes(id)));
              void onRefreshArchive();
            }
            onTransferredToGmail(targetLabelIds);
          }}
          onClose={() => setTransferModal(null)}
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      )}

      {previewState && (
        <AttachmentPreviewModal
          items={previewState.items}
          initialIndex={previewState.initialIndex}
          onClose={() => setPreviewState(null)}
          onError={(msg) => onNotify(msg, 'error')}
        />
      )}
    </div>
  );
};
