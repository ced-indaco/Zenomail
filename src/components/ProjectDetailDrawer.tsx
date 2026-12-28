import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HardDrive,
  Link2,
  Loader2,
  Mail,
  MessageSquarePlus,
  Paperclip,
  Plus,
  Presentation,
  Reply,
  RotateCcw,
  Save,
  Search,
  Square,
  StickyNote,
  Trash2,
  Unlink,
  UploadCloud,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  downloadAttachment,
  getThread,
  listThreads,
  type ThreadSummary,
} from '../lib/gmailApi';
import {
  addBusinessDaysAtNine,
  addLifecycleTimelineNote,
  addProjectItem,
  addThreadToProject,
  deleteEmailLifecycle,
  deleteProjectItem,
  formatShortDueDate,
  LIFECYCLE_PRIORITY_META,
  removeThreadFromProject,
  subscribeLifecycleEvents,
  subscribeProjectItems,
  toggleProjectStatus,
  updateLifecycleDetails,
  updateProjectItem,
  type LifecycleEventKind,
  type LifecyclePriority,
  type ZenoEmailLifecycle,
  type ZenoLifecycleEvent,
  type ZenoProjectItem,
} from '../lib/lifecycleService';
import {
  createEvent,
  createTask,
  listDriveFiles,
  listEvents,
  listTaskLists,
  updateTask,
  uploadFileToDrive,
  type DriveFile,
  type WorkspaceContact,
  type WorkspaceEvent,
} from '../lib/workspaceApis';
import { parseWorkspaceDocUrl, type WorkspaceDocLink } from '../lib/workspaceLinks';
import { auth } from '../lib/workspaceAuth';
import { normalizeEmailKey } from '../lib/presenceService';
import type { ComposeInitialState } from './ComposeModal';
import { ShareProjectModal } from './ShareProjectModal';

interface ProjectDetailDrawerProps {
  project: ZenoEmailLifecycle;
  token: string;
  userEmail: string;
  userName?: string;
  isMobile: boolean;
  contacts: WorkspaceContact[];
  onClose: () => void;
  onOpenThreadInMail: (gmailThreadId: string) => void;
  onComposeReply: (initial: ComposeInitialState) => void;
  onOpenQuickEditDoc: (link: WorkspaceDocLink) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type ProjectTab = 'overview' | 'emails' | 'files' | 'contacts' | 'tasks' | 'calendar';

interface GoogleConversionTarget {
  mimeType: string;
  label: string;
}

function getGoogleConversionTarget(file: File): GoogleConversionTarget | null {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  // Google Docs
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    mime === 'application/rtf' ||
    mime === 'text/plain' ||
    mime === 'text/html' ||
    /\.(docx|doc|odt|rtf|txt|html|htm)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.document', label: 'Google Docs' };
  }

  // Google Sheets
  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values' ||
    /\.(xlsx|xls|ods|csv|tsv)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.spreadsheet', label: 'Fogli Google' };
  }

  // Google Slides
  if (
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.oasis.opendocument.presentation' ||
    /\.(pptx|ppt|odp)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.presentation', label: 'Presentazioni Google' };
  }

  return null;
}

async function uploadLocalFileWithOptionalConversion(
  token: string,
  file: File,
  convertToGoogle: boolean
): Promise<{ uploaded: DriveFile; convertedLabel: string | null }> {
  const sourceMime = file.type || 'application/octet-stream';
  const target = convertToGoogle ? getGoogleConversionTarget(file) : null;

  if (!target) {
    const uploaded = await uploadFileToDrive(token, file.name, sourceMime, file);
    return { uploaded, convertedLabel: null };
  }

  const baseName = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
  const metadata = {
    name: baseName,
    mimeType: target.mimeType,
  };
  const boundary = `zeno_drive_conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}\r\n--${boundary}\r\nContent-Type: ${sourceMime}\r\n\r\n`;
  const endPart = `\r\n--${boundary}--`;
  const body = new Blob([metaPart, file, endPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body,
    }
  );
  if (res.status === 401) {
    const authErr = new Error('Sessione Google scaduta.');
    authErr.name = 'WorkspaceAuthError';
    throw authErr;
  }
  if (!res.ok) {
    let detail = `Errore caricamento/conversione su Google Drive (${res.status}).`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(detail);
  }
  const uploaded = (await res.json()) as DriveFile;
  return { uploaded, convertedLabel: target.label };
}

function toDateInput(ms: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function fromDateInput(val: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return 0;
  const [y, m, d] = val.split('-').map(Number);
  return new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatEventDate(ms: number): string {
  return new Date(ms).toLocaleString('it-IT', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseAttachmentRef(item: ZenoProjectItem): { messageId: string; attachmentId: string } | null {
  if (item.refId && item.refId.includes('::')) {
    const [messageId, attachmentId] = item.refId.split('::');
    if (messageId && attachmentId) return { messageId, attachmentId };
  }
  const m = (item.notes || '').match(/^msg:([^|]+)\|att:(.+)$/);
  if (m && m[1] && m[2]) {
    return { messageId: m[1], attachmentId: m[2] };
  }
  return null;
}

function renderTimelineIcon(kind: LifecycleEventKind) {
  const cls = 'h-3.5 w-3.5';
  switch (kind) {
    case 'created':
      return <FolderKanban className={`${cls} text-[#0F6CBD] dark:text-[#479EF5]`} />;
    case 'thread_linked':
      return <Mail className={`${cls} text-sky-600 dark:text-sky-400`} />;
    case 'attachment_linked':
      return <Paperclip className={`${cls} text-slate-600 dark:text-slate-300`} />;
    case 'drive_linked':
      return <HardDrive className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'contact_linked':
      return <Users className={`${cls} text-indigo-600 dark:text-indigo-400`} />;
    case 'task_created':
      return <CheckSquare className={`${cls} text-sky-600 dark:text-sky-400`} />;
    case 'calendar_linked':
      return <Calendar className={`${cls} text-violet-600 dark:text-violet-400`} />;
    case 'closed':
      return <CheckCircle2 className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'reopened':
      return <RotateCcw className={`${cls} text-amber-600 dark:text-amber-400`} />;
    default:
      return <MessageSquarePlus className={`${cls} text-slate-500`} />;
  }
}

export const ProjectDetailDrawer: React.FC<ProjectDetailDrawerProps> = ({
  project,
  token,
  userEmail,
  userName,
  isMobile,
  contacts,
  onClose,
  onOpenThreadInMail,
  onComposeReply,
  onOpenQuickEditDoc,
  onAuthExpired,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<ProjectTab>('overview');
  const [projectItems, setProjectItems] = useState<ZenoProjectItem[]>([]);
  const [timelineEvents, setTimelineEvents] = useState<ZenoLifecycleEvent[]>([]);

  // Overview editable fields
  const [draftName, setDraftName] = useState(project.subject);
  const [draftCpName, setDraftCpName] = useState(project.counterpartyName);
  const [draftCpEmail, setDraftCpEmail] = useState(project.counterpartyEmail);
  const [draftPriority, setDraftPriority] = useState<LifecyclePriority>(project.priority);
  const [draftRef, setDraftRef] = useState(project.projectRef);
  const [draftValue, setDraftValue] = useState(project.estimatedValue);
  const [draftDueStr, setDraftDueStr] = useState(toDateInput(project.dueAtMs));
  const [draftNotes, setDraftNotes] = useState(project.notes);
  const [savingDetails, setSavingDetails] = useState(false);

  const [statusBusy, setStatusBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);

  const isProjectOwner = useMemo(() => {
    const uid = auth.currentUser?.uid;
    if (uid && project.ownerUid) return project.ownerUid === uid;
    return normalizeEmailKey(project.ownerEmail) === normalizeEmailKey(userEmail);
  }, [project.ownerUid, project.ownerEmail, userEmail]);

  const sharedColleagueCount = useMemo(() => {
    const ownerEmail = normalizeEmailKey(project.ownerEmail || '');
    if (Array.isArray(project.sharedWith) && project.sharedWith.length > 0) {
      return project.sharedWith.filter((p) => normalizeEmailKey(p.email) !== ownerEmail).length;
    }
    return Math.max(0, (project.sharedWithHashes?.length || 0) - 1);
  }, [project.sharedWith, project.sharedWithHashes, project.ownerEmail]);

  // Overview timeline note
  const [newTimelineNote, setNewTimelineNote] = useState('');
  const [addingTimelineNote, setAddingTimelineNote] = useState(false);

  // Emails tab: search & attach existing Gmail thread
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadQuery, setThreadQuery] = useState('');
  const [threadResults, setThreadResults] = useState<ThreadSummary[]>([]);
  const [searchingThreads, setSearchingThreads] = useState(false);
  const [attachingThreadId, setAttachingThreadId] = useState<string | null>(null);

  // Files & Drive tab
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [linkingDrive, setLinkingDrive] = useState(false);
  const [manualLinkOpen, setManualLinkOpen] = useState(false);
  const [manualDocUrl, setManualDocUrl] = useState('');
  const [manualDocTitle, setManualDocTitle] = useState('');
  const [busyAttId, setBusyAttId] = useState<string | null>(null);
  const [localUploadOpen, setLocalUploadOpen] = useState(false);
  const [localUploadFiles, setLocalUploadFiles] = useState<File[]>([]);
  const [convertUploadToGoogle, setConvertUploadToGoogle] = useState(false);
  const [uploadingLocalFiles, setUploadingLocalFiles] = useState(false);
  const [localUploadProgress, setLocalUploadProgress] = useState<string | null>(null);
  const [localUploadError, setLocalUploadError] = useState<string | null>(null);
  const localFileInputRef = useRef<HTMLInputElement>(null);

  // Contacts tab
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [manualContactName, setManualContactName] = useState('');
  const [manualContactEmail, setManualContactEmail] = useState('');
  const [addingContact, setAddingContact] = useState(false);

  // Tasks & Notes tab
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);
  const [togglingTaskId, setTogglingTaskId] = useState<string | null>(null);
  const [newProjectNoteTitle, setNewProjectNoteTitle] = useState('');
  const [newProjectNoteBody, setNewProjectNoteBody] = useState('');
  const [creatingNoteItem, setCreatingNoteItem] = useState(false);

  // Calendar tab
  const [calendarFormOpen, setCalendarFormOpen] = useState(false);
  const [calSummary, setCalSummary] = useState('');
  const [calDate, setCalDate] = useState(() => toDateInput(Date.now()));
  const [calStartTime, setCalStartTime] = useState('10:00');
  const [calEndTime, setCalEndTime] = useState('11:00');
  const [calLocation, setCalLocation] = useState('');
  const [calMeet, setCalMeet] = useState(true);
  const [calIncludeContacts, setCalIncludeContacts] = useState(true);
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [calPickerOpen, setCalPickerOpen] = useState(false);
  const [calExistingEvents, setCalExistingEvents] = useState<WorkspaceEvent[]>([]);
  const [loadingCalEvents, setLoadingCalEvents] = useState(false);

  useEffect(() => {
    setDraftName(project.subject);
    setDraftCpName(project.counterpartyName);
    setDraftCpEmail(project.counterpartyEmail);
    setDraftPriority(project.priority);
    setDraftRef(project.projectRef);
    setDraftValue(project.estimatedValue);
    setDraftDueStr(toDateInput(project.dueAtMs));
    setDraftNotes(project.notes);
    setConfirmDelete(false);
  }, [
    project.id,
    project.subject,
    project.counterpartyName,
    project.counterpartyEmail,
    project.priority,
    project.projectRef,
    project.estimatedValue,
    project.dueAtMs,
    project.notes,
  ]);

  useEffect(() => {
    setActiveTab('overview');
    setThreadSearchOpen(false);
    setDrivePickerOpen(false);
    setContactPickerOpen(false);
    setCalendarFormOpen(false);
    setCalPickerOpen(false);
  }, [project.id]);

  useEffect(() => {
    const unsubItems = subscribeProjectItems(
      project.id,
      (rows) => setProjectItems(rows),
      () => {},
      Boolean(project.isSharedRecord)
    );
    const unsubEvents = subscribeLifecycleEvents(
      project.id,
      (evs) => setTimelineEvents(evs),
      () => {},
      Boolean(project.isSharedRecord)
    );
    return () => {
      unsubItems();
      unsubEvents();
    };
  }, [project.id, project.isSharedRecord]);

  const grouped = useMemo(() => {
    const threads: ZenoProjectItem[] = [];
    const attachments: ZenoProjectItem[] = [];
    const drive: ZenoProjectItem[] = [];
    const projectContacts: ZenoProjectItem[] = [];
    const tasks: ZenoProjectItem[] = [];
    const notes: ZenoProjectItem[] = [];
    const calendar: ZenoProjectItem[] = [];

    for (const it of projectItems) {
      if (it.kind === 'thread') threads.push(it);
      else if (it.kind === 'attachment') attachments.push(it);
      else if (it.kind === 'drive') drive.push(it);
      else if (it.kind === 'contact') projectContacts.push(it);
      else if (it.kind === 'task') tasks.push(it);
      else if (it.kind === 'note') notes.push(it);
      else if (it.kind === 'calendar') calendar.push(it);
    }
    return { threads, attachments, drive, contacts: projectContacts, tasks, notes, calendar };
  }, [projectItems]);

  const linkedThreadIdsSet = useMemo(() => {
    const s = new Set(project.linkedThreadIds || []);
    for (const th of grouped.threads) {
      if (th.refId) s.add(th.refId);
    }
    return s;
  }, [project.linkedThreadIds, grouped.threads]);

  // Linked threadIds without a subcollection item (safety fallback)
  const fallbackThreadIds = useMemo(() => {
    const itemThreadIds = new Set(grouped.threads.map((t) => t.refId));
    return (project.linkedThreadIds || []).filter((id) => id && !itemThreadIds.has(id));
  }, [project.linkedThreadIds, grouped.threads]);

  const isDetailsDirty = useMemo(() => {
    return (
      draftName.trim() !== project.subject ||
      draftCpName.trim() !== project.counterpartyName ||
      draftCpEmail.trim().toLowerCase() !== project.counterpartyEmail.toLowerCase() ||
      draftPriority !== project.priority ||
      draftRef.trim() !== project.projectRef ||
      draftValue.trim() !== project.estimatedValue ||
      fromDateInput(draftDueStr) !== project.dueAtMs ||
      draftNotes.trim() !== project.notes
    );
  }, [
    project,
    draftName,
    draftCpName,
    draftCpEmail,
    draftPriority,
    draftRef,
    draftValue,
    draftDueStr,
    draftNotes,
  ]);

  const handleSaveDetails = async () => {
    if (project.isClosed || savingDetails || !isDetailsDirty) return;
    if (!draftName.trim()) {
      onNotify('Il nome del progetto non può essere vuoto.', 'error');
      return;
    }
    setSavingDetails(true);
    try {
      await updateLifecycleDetails(project, {
        subject: draftName.trim(),
        counterpartyName: draftCpName.trim(),
        counterpartyEmail: draftCpEmail.trim(),
        priority: draftPriority,
        projectRef: draftRef,
        estimatedValue: draftValue,
        dueAtMs: fromDateInput(draftDueStr),
        notes: draftNotes,
      });
      onNotify('Dettagli progetto salvati.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio dettagli.', 'error');
    } finally {
      setSavingDetails(false);
    }
  };

  const handleToggleOpenClosed = async () => {
    if (statusBusy) return;
    setStatusBusy(true);
    try {
      const nextClosed = !project.isClosed;
      await toggleProjectStatus({
        project,
        nextClosed,
        outcome: nextClosed ? 'Completato' : '',
      });
      onNotify(nextClosed ? 'Progetto segnato come Chiuso.' : 'Progetto riaperto (Aperto).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore aggiornamento stato progetto.', 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    if (deletingProject) return;
    setDeletingProject(true);
    try {
      await deleteEmailLifecycle(project.id, { isSharedRecord: Boolean(project.isSharedRecord) });
      onNotify('Progetto eliminato (le email originali restano in Gmail).', 'success');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossibile eliminare il progetto.', 'error');
    } finally {
      setDeletingProject(false);
    }
  };

  const handleAddTimelineNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (project.isClosed || addingTimelineNote || !newTimelineNote.trim()) return;
    setAddingTimelineNote(true);
    try {
      await addLifecycleTimelineNote(project, newTimelineNote);
      setNewTimelineNote('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore aggiunta nota.', 'error');
    } finally {
      setAddingTimelineNote(false);
    }
  };

  // Search Gmail threads to link into project
  const handleSearchGmailThreads = useCallback(
    async (queryStr: string) => {
      if (!token || searchingThreads) return;
      setSearchingThreads(true);
      try {
        const res = await listThreads(token, {
          q: queryStr.trim() || undefined,
          maxResults: 10,
        });
        setThreadResults(res.threads);
      } catch (err) {
        if (err instanceof Error && err.name === 'WorkspaceAuthError') {
          onAuthExpired();
        } else {
          onNotify('Impossibile cercare le conversazioni Gmail.', 'error');
        }
      } finally {
        setSearchingThreads(false);
      }
    },
    [token, searchingThreads, onAuthExpired, onNotify]
  );

  const handleAttachSearchedThread = async (summary: ThreadSummary) => {
    if (project.isClosed || attachingThreadId) return;
    setAttachingThreadId(summary.id);
    try {
      const fullThread = await getThread(token, summary.id);
      const res = await addThreadToProject({
        project,
        thread: fullThread,
        selfEmail: userEmail,
        includeResources: true,
      });
      if (res.alreadyLinked) {
        onNotify('Conversazione già collegata al progetto.', 'success');
      } else {
        onNotify('Conversazione collegata al progetto.', 'success');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile collegare la conversazione.',
          'error'
        );
      }
    } finally {
      setAttachingThreadId(null);
    }
  };

  const loadDrivePicker = useCallback(
    async (q: string) => {
      if (!token) return;
      setLoadingDrive(true);
      try {
        const res = await listDriveFiles(token, q.trim(), 'all');
        setDriveFiles(res.files.slice(0, 12));
      } catch (err) {
        if (err instanceof Error && err.name === 'WorkspaceAuthError') {
          onAuthExpired();
        } else {
          onNotify('Impossibile caricare i file da Google Drive.', 'error');
        }
      } finally {
        setLoadingDrive(false);
      }
    },
    [token, onAuthExpired, onNotify]
  );

  const handleLinkDriveFile = async (f: DriveFile) => {
    if (project.isClosed || linkingDrive) return;
    setLinkingDrive(true);
    try {
      const res = await addProjectItem(project, {
        kind: 'drive',
        uniqueKey: f.id,
        title: f.name,
        subtitle: f.mimeType?.includes('spreadsheet')
          ? 'Google Fogli'
          : f.mimeType?.includes('document')
          ? 'Google Docs'
          : f.mimeType?.includes('presentation')
          ? 'Google Presentazioni'
          : 'Google Drive',
        refId: f.id,
        url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        eventTitle: `Documento Drive collegato: ${f.name}`,
      });
      setDrivePickerOpen(false);
      onNotify(
        res.alreadyExisted ? 'Documento già collegato al progetto.' : `Collegato “${f.name}”.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore collegamento Drive.', 'error');
    } finally {
      setLinkingDrive(false);
    }
  };

  const handleAddManualDriveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (project.isClosed || linkingDrive || !manualDocUrl.trim()) return;
    const raw = manualDocUrl.trim();
    if (!raw.startsWith('https://')) {
      onNotify('Inserisci un URL HTTPS valido di Google Drive / Docs.', 'error');
      return;
    }
    const parsed = parseWorkspaceDocUrl(raw, manualDocTitle.trim() || undefined);
    setLinkingDrive(true);
    try {
      const title =
        manualDocTitle.trim() || parsed?.label || 'Documento Google Drive';
      const uniqueKey = parsed?.fileId || raw.slice(0, 80);
      await addProjectItem(project, {
        kind: 'drive',
        uniqueKey,
        title,
        subtitle: parsed
          ? parsed.kind === 'spreadsheets'
            ? 'Google Fogli'
            : parsed.kind === 'presentation'
            ? 'Google Presentazioni'
            : 'Google Docs'
          : 'Collegamento Drive',
        refId: parsed?.fileId || '',
        url: parsed?.originalUrl || raw,
        eventTitle: `Documento collegato: ${title}`,
      });
      setManualDocUrl('');
      setManualDocTitle('');
      setManualLinkOpen(false);
      onNotify(`Documento “${title}” aggiunto al progetto.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore aggiunta link.', 'error');
    } finally {
      setLinkingDrive(false);
    }
  };

  const handleDownloadAttachment = async (item: ZenoProjectItem) => {
    const parsed = parseAttachmentRef(item);
    if (!parsed || busyAttId) return;
    setBusyAttId(item.id);
    try {
      const blob = await downloadAttachment(token, parsed.messageId, {
        attachmentId: parsed.attachmentId,
        filename: item.title,
        mimeType: item.status || 'application/octet-stream',
        size: item.sizeBytes || 0,
      });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = item.title || 'allegato';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile scaricare l’allegato.', 'error');
      }
    } finally {
      setBusyAttId(null);
    }
  };

  const handleSaveAttachmentToDrive = async (item: ZenoProjectItem) => {
    const parsed = parseAttachmentRef(item);
    if (!parsed || busyAttId || project.isClosed) return;
    setBusyAttId(item.id);
    try {
      const blob = await downloadAttachment(token, parsed.messageId, {
        attachmentId: parsed.attachmentId,
        filename: item.title,
        mimeType: item.status || 'application/octet-stream',
        size: item.sizeBytes || 0,
      });
      const uploaded = await uploadFileToDrive(
        token,
        item.title,
        item.status || 'application/octet-stream',
        blob
      );
      await addProjectItem(project, {
        kind: 'drive',
        uniqueKey: uploaded.id,
        title: uploaded.name || item.title,
        subtitle: 'Salvato da allegato email',
        refId: uploaded.id,
        url: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
        eventTitle: `Allegato salvato su Drive: ${item.title}`,
      });
      onNotify(`“${item.title}” salvato su Google Drive e collegato al progetto.`, 'success');
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile salvare l’allegato su Drive.', 'error');
      }
    } finally {
      setBusyAttId(null);
    }
  };

  const handleUploadLocalFilesToDrive = async () => {
    if (uploadingLocalFiles || project.isClosed || localUploadFiles.length === 0) return;
    setUploadingLocalFiles(true);
    setLocalUploadError(null);
    let successCount = 0;
    const errors: string[] = [];

    try {
      for (let i = 0; i < localUploadFiles.length; i += 1) {
        const file = localUploadFiles[i];
        setLocalUploadProgress(`Caricamento ${i + 1}/${localUploadFiles.length}: ${file.name}`);
        try {
          const { uploaded, convertedLabel } = await uploadLocalFileWithOptionalConversion(
            token,
            file,
            convertUploadToGoogle
          );
          await addProjectItem(project, {
            kind: 'drive',
            uniqueKey: uploaded.id,
            title: uploaded.name || file.name,
            subtitle: convertedLabel
              ? `Caricato da PC · Convertito in ${convertedLabel}`
              : 'Caricato da PC (formato originale)',
            refId: uploaded.id,
            url: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
            eventTitle: convertedLabel
              ? `File caricato e convertito in ${convertedLabel}: ${uploaded.name || file.name}`
              : `File caricato su Drive: ${uploaded.name || file.name}`,
          });
          successCount += 1;
        } catch (err) {
          if (err instanceof Error && err.name === 'WorkspaceAuthError') {
            onAuthExpired();
            return;
          }
          const msg = err instanceof Error ? err.message : 'errore imprevisto';
          errors.push(`${file.name}: ${msg}`);
        }
      }

      if (successCount > 0) {
        onNotify(
          successCount === 1
            ? 'File caricato su Google Drive e collegato al progetto.'
            : `${successCount} file caricati su Google Drive e collegati al progetto.`,
          'success'
        );
      }

      if (errors.length > 0) {
        setLocalUploadError(errors.join(' · '));
        onNotify(`Alcuni file non sono stati caricati (${errors.length}).`, 'error');
      } else {
        setLocalUploadFiles([]);
        if (localFileInputRef.current) localFileInputRef.current.value = '';
        setLocalUploadOpen(false);
      }
    } finally {
      setUploadingLocalFiles(false);
      setLocalUploadProgress(null);
    }
  };

  const filteredDirectoryContacts = useMemo(() => {
    const existingEmails = new Set(grouped.contacts.map((c) => c.email.toLowerCase()));
    const q = contactSearch.trim().toLowerCase();
    return contacts
      .filter((c) => c.email && !existingEmails.has(c.email.toLowerCase()))
      .filter((c) => {
        if (!q) return true;
        return (
          (c.name || '').toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [contacts, grouped.contacts, contactSearch]);

  const handleAddContactItem = async (name: string, email: string, subtitle = 'Contatto progetto') => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim() || cleanEmail;
    if (!cleanEmail || !cleanEmail.includes('@') || addingContact || project.isClosed) {
      onNotify('Inserisci un indirizzo email valido.', 'error');
      return;
    }
    setAddingContact(true);
    try {
      const res = await addProjectItem(project, {
        kind: 'contact',
        uniqueKey: cleanEmail,
        title: cleanName,
        subtitle,
        refId: cleanEmail,
        email: cleanEmail,
        eventTitle: `Contatto aggiunto: ${cleanName}`,
      });
      setManualContactName('');
      setManualContactEmail('');
      onNotify(
        res.alreadyExisted ? 'Contatto già presente nel progetto.' : `Aggiunto ${cleanName}.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore aggiunta contatto.', 'error');
    } finally {
      setAddingContact(false);
    }
  };

  const handleCreateProjectTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || creatingTask || project.isClosed || !token) return;
    setCreatingTask(true);
    try {
      const lists = await listTaskLists(token);
      const listId = lists[0]?.id || '@default';
      const created = await createTask(token, listId, {
        title,
        notes: `Progetto Zeno: ${project.subject}${project.projectRef ? ` (${project.projectRef})` : ''}`,
        ...(newTaskDue ? { due: newTaskDue } : {}),
      });
      await addProjectItem(project, {
        kind: 'task',
        uniqueKey: created.id || `tk_${Date.now()}`,
        title: created.title || title,
        subtitle: 'Google Tasks',
        refId: created.id || '',
        secondaryRefId: listId,
        status: 'needsAction',
        dateMs: newTaskDue ? fromDateInput(newTaskDue) : Date.now(),
        eventTitle: `Attività aggiunta: ${title}`,
      });
      setNewTaskTitle('');
      setNewTaskDue('');
      onNotify(`Attività “${title}” creata in Google Tasks.`, 'success');
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile creare l’attività in Google Tasks.', 'error');
      }
    } finally {
      setCreatingTask(false);
    }
  };

  const handleToggleProjectTask = async (item: ZenoProjectItem) => {
    if (project.isClosed || togglingTaskId) return;
    const isCompleted = item.status === 'completed';
    const nextStatus = isCompleted ? 'needsAction' : 'completed';
    setTogglingTaskId(item.id);
    try {
      if (item.refId && token) {
        await updateTask(token, item.secondaryRefId || '@default', item.refId, {
          status: nextStatus,
        }).catch(() => {});
      }
      await updateProjectItem(project, item, { status: nextStatus });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore aggiornamento attività.', 'error');
    } finally {
      setTogglingTaskId(null);
    }
  };

  const handleCreateNoteItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newProjectNoteTitle.trim();
    if (!title || creatingNoteItem || project.isClosed) return;
    setCreatingNoteItem(true);
    try {
      await addProjectItem(project, {
        kind: 'note',
        title,
        subtitle: 'Nota operativa',
        notes: newProjectNoteBody.trim(),
        dateMs: Date.now(),
        eventTitle: `Nota aggiunta: ${title}`,
      });
      setNewProjectNoteTitle('');
      setNewProjectNoteBody('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio nota.', 'error');
    } finally {
      setCreatingNoteItem(false);
    }
  };

  const handleCreateCalendarEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const summary = (calSummary || `Riunione: ${project.subject}`).trim();
    if (!calDate || creatingEvent || project.isClosed || !token) return;
    setCreatingEvent(true);
    try {
      const startIso = `${calDate}T${calStartTime || '10:00'}:00`;
      const endIso = `${calDate}T${calEndTime || '11:00'}:00`;
      const attendees = calIncludeContacts
        ? Array.from(
            new Set(
              [
                ...grouped.contacts.map((c) => c.email),
                project.counterpartyEmail,
              ].filter((em) => em && em.includes('@'))
            )
          )
        : [];
      const created = await createEvent(token, 'primary', {
        summary,
        description: `Progetto Zeno: ${project.subject}${project.projectRef ? `\nRif.: ${project.projectRef}` : ''}`,
        location: calLocation.trim(),
        startDateTime: startIso,
        endDateTime: endIso,
        attendees,
        addMeetLink: calMeet,
      });
      const startMs = new Date(startIso).getTime();
      const endMs = new Date(endIso).getTime();
      await addProjectItem(project, {
        kind: 'calendar',
        uniqueKey: created.id || `cal_${Date.now()}`,
        title: created.summary || summary,
        subtitle: calLocation.trim() || (created.hangoutLink ? 'Google Meet' : 'Google Calendar'),
        refId: created.id || '',
        url: created.hangoutLink || created.htmlLink || '',
        dateMs: Number.isFinite(startMs) ? startMs : Date.now(),
        endDateMs: Number.isFinite(endMs) ? endMs : 0,
        notes: attendees.length > 0 ? `Partecipanti: ${attendees.join(', ')}` : '',
        eventTitle: `Appuntamento creato: ${summary}`,
      });
      setCalSummary('');
      setCalLocation('');
      setCalendarFormOpen(false);
      onNotify('Appuntamento creato in Google Calendar e collegato al progetto.', 'success');
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile creare l’appuntamento in Google Calendar.', 'error');
      }
    } finally {
      setCreatingEvent(false);
    }
  };

  const loadExistingCalendarEvents = useCallback(async () => {
    if (!token) return;
    setLoadingCalEvents(true);
    try {
      const now = Date.now();
      const min = new Date(now - 14 * 86400000).toISOString();
      const max = new Date(now + 60 * 86400000).toISOString();
      const rows = await listEvents(token, 'primary', min, max);
      setCalExistingEvents(rows.slice(0, 20));
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile leggere gli eventi da Google Calendar.', 'error');
      }
    } finally {
      setLoadingCalEvents(false);
    }
  }, [token, onAuthExpired, onNotify]);

  const handleAttachExistingCalendarEvent = async (ev: WorkspaceEvent) => {
    if (project.isClosed) return;
    const rawStart = ev.start?.dateTime || ev.start?.date || '';
    const rawEnd = ev.end?.dateTime || ev.end?.date || '';
    const startMs = rawStart ? new Date(rawStart).getTime() : Date.now();
    const endMs = rawEnd ? new Date(rawEnd).getTime() : 0;
    try {
      const res = await addProjectItem(project, {
        kind: 'calendar',
        uniqueKey: ev.id,
        title: ev.summary || '(Senza titolo)',
        subtitle: ev.location || (ev.hangoutLink ? 'Google Meet' : 'Google Calendar'),
        refId: ev.id,
        url: ev.hangoutLink || ev.htmlLink || '',
        dateMs: Number.isFinite(startMs) ? startMs : Date.now(),
        endDateMs: Number.isFinite(endMs) ? endMs : 0,
        eventTitle: `Evento collegato: ${ev.summary || '(Senza titolo)'}`,
      });
      setCalPickerOpen(false);
      onNotify(
        res.alreadyExisted ? 'Evento già collegato al progetto.' : 'Evento collegato al progetto.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore collegamento evento.', 'error');
    }
  };

  const tabs: Array<{ id: ProjectTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Panoramica' },
    { id: 'emails', label: 'Email', count: linkedThreadIdsSet.size },
    {
      id: 'files',
      label: 'File & Drive',
      count: grouped.drive.length + grouped.attachments.length,
    },
    { id: 'contacts', label: 'Contatti', count: grouped.contacts.length },
    { id: 'tasks', label: 'Attività', count: grouped.tasks.length + grouped.notes.length },
    { id: 'calendar', label: 'Calendario', count: grouped.calendar.length },
  ];

  const prioMeta = LIFECYCLE_PRIORITY_META[project.priority];

  return (
    <aside
      aria-label="Dettaglio Progetto"
      className={`${
        isMobile
          ? 'absolute inset-0 z-30 flex flex-col bg-white dark:bg-slate-900'
          : 'flex w-[520px] shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      {/* Header */}
      <div className="shrink-0 border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                <FolderKanban className="h-3.5 w-3.5" />
                Progetto
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                  project.isClosed
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                }`}
              >
                {project.isClosed ? 'Chiuso' : 'Aperto'}
              </span>
              <span className={`h-1.5 w-1.5 rounded-full ${prioMeta.dot}`} />
              <span className="text-slate-500 dark:text-slate-400">{prioMeta.label}</span>
              {project.projectRef && (
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  · {project.projectRef}
                </span>
              )}
              {!isProjectOwner ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  <Users className="h-3 w-3" />
                  Condiviso da {project.ownerName || project.ownerEmail}
                </span>
              ) : (
                sharedColleagueCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    <Users className="h-3 w-3" />
                    Condiviso ({sharedColleagueCount})
                  </span>
                )
              )}
            </div>
            <h2 className="mt-1 text-sm font-bold leading-snug text-slate-900 dark:text-white">
              {project.subject}
            </h2>
            {(project.counterpartyName || project.counterpartyEmail) && (
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                {project.counterpartyName}
                {project.counterpartyEmail && ` <${project.counterpartyEmail}>`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi scheda progetto"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action Strip */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {isProjectOwner && (
            <button
              type="button"
              disabled={statusBusy}
              onClick={() => void handleToggleOpenClosed()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                project.isClosed
                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
              }`}
            >
              {statusBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : project.isClosed ? (
                <RotateCcw className="h-3.5 w-3.5" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              {project.isClosed ? 'Riapri progetto' : 'Chiudi progetto'}
            </button>
          )}

          {isProjectOwner && (
            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                sharedColleagueCount > 0
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              {sharedColleagueCount > 0 ? `Condiviso (${sharedColleagueCount})` : 'Condividi'}
            </button>
          )}

          {project.counterpartyEmail && (
            <button
              type="button"
              onClick={() =>
                onComposeReply({
                  mode: 'new',
                  to: project.counterpartyEmail,
                  subject: `[${project.subject}] `,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-[#479EF5]"
            >
              <Reply className="h-3.5 w-3.5" />
              Scrivi
            </button>
          )}

          {!isProjectOwner && (
            <span className="ml-auto text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Collaboratore
            </span>
          )}

          {isProjectOwner && (!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
              title="Elimina progetto (le email restano in Gmail)"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : (
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleDeleteProject()}
                disabled={deletingProject}
                className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deletingProject ? '...' : 'Elimina'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-md px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                No
              </button>
            </div>
          ))}
        </div>

        {/* Sub-navigation tabs */}
        <div className="zeno-scroll mt-3 flex items-center gap-1 overflow-x-auto pb-0.5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                  active
                    ? 'bg-slate-900 font-semibold text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="font-mono text-[10px] opacity-80 tabular-nums">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {project.isClosed && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            Progetto concluso ({project.outcome || 'Completato'}). Riapri il progetto per aggiungere nuove email, file o attività.
          </div>
        )}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            {/* Quick Summary Grid */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('emails')}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-left hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-800/50"
              >
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {linkedThreadIdsSet.size}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Conversazioni</p>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('files')}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-left hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-800/50"
              >
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {grouped.drive.length + grouped.attachments.length}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">File & Drive</p>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('tasks')}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-left hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-800/50"
              >
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums dark:text-white">
                  {grouped.tasks.length + grouped.calendar.length}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Task & Eventi</p>
              </button>
            </div>

            {/* Editable Metadata */}
            <div className="space-y-2.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Scheda progetto
              </h3>
              <div>
                <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                  Nome progetto
                </label>
                <input
                  type="text"
                  maxLength={240}
                  disabled={project.isClosed}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Cliente / Referente
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    disabled={project.isClosed}
                    value={draftCpName}
                    onChange={(e) => setDraftCpName(e.target.value)}
                    placeholder="Nome cliente"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Email referente
                  </label>
                  <input
                    type="email"
                    maxLength={254}
                    disabled={project.isClosed}
                    value={draftCpEmail}
                    onChange={(e) => setDraftCpEmail(e.target.value)}
                    placeholder="cliente@azienda.it"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Codice / Rif.
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    disabled={project.isClosed}
                    value={draftRef}
                    onChange={(e) => setDraftRef(e.target.value)}
                    placeholder="PRJ-2026"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Valore stimato
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    disabled={project.isClosed}
                    value={draftValue}
                    onChange={(e) => setDraftValue(e.target.value)}
                    placeholder="€ 12.000"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Priorità
                  </label>
                  <select
                    disabled={project.isClosed}
                    value={draftPriority}
                    onChange={(e) => setDraftPriority(e.target.value as LifecyclePriority)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {(['bassa', 'normale', 'alta', 'urgente'] as LifecyclePriority[]).map((p) => (
                      <option key={p} value={p}>
                        {LIFECYCLE_PRIORITY_META[p].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Scadenza progetto
                  </label>
                  <input
                    type="date"
                    disabled={project.isClosed}
                    value={draftDueStr}
                    onChange={(e) => setDraftDueStr(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {!project.isClosed && (
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span>Scadenza rapida:</span>
                  {[3, 7, 14, 30].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setDraftDueStr(toDateInput(addBusinessDaysAtNine(days)))}
                      className="font-mono font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      +{days}g
                    </button>
                  ))}
                  {draftDueStr && (
                    <button
                      type="button"
                      onClick={() => setDraftDueStr('')}
                      className="ml-auto text-slate-400 hover:text-slate-600"
                    >
                      Rimuovi data
                    </button>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                  Note operative
                </label>
                <textarea
                  rows={3}
                  maxLength={4000}
                  disabled={project.isClosed}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Obiettivi, vincoli, accordi e stato avanzamento..."
                  className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              {isDetailsDirty && !project.isClosed && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleSaveDetails()}
                    disabled={savingDetails}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
                  >
                    {savingDetails ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Salva modifiche
                  </button>
                </div>
              )}
            </div>

            {/* Timeline */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Cronologia progetto
              </h3>
              {!project.isClosed && (
                <form onSubmit={handleAddTimelineNote} className="mb-3 flex gap-1.5">
                  <input
                    type="text"
                    maxLength={1000}
                    value={newTimelineNote}
                    onChange={(e) => setNewTimelineNote(e.target.value)}
                    placeholder="Registra aggiornamento (es. sentito cliente)..."
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={addingTimelineNote || !newTimelineNote.trim()}
                    className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {addingTimelineNote ? '...' : 'Aggiungi'}
                  </button>
                </form>
              )}

              {timelineEvents.length === 0 ? (
                <p className="text-xs text-slate-400">Nessun evento registrato.</p>
              ) : (
                <ol className="space-y-2.5 border-l border-slate-200 pl-3.5 dark:border-slate-800">
                  {timelineEvents.map((ev) => (
                    <li key={ev.id} className="relative">
                      <span className="absolute -left-[22px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                        {renderTimelineIcon(ev.kind)}
                      </span>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
                        {ev.title}
                      </p>
                      {ev.detail && (
                        <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-slate-500 dark:text-slate-400">
                          {ev.detail}
                        </p>
                      )}
                      <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                        {formatEventDate(ev.createdAtMs)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}

        {/* TAB 2: EMAILS */}
        {activeTab === 'emails' && (
          <div className="space-y-3">
            {!project.isClosed && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                {!threadSearchOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setThreadSearchOpen(true);
                      void handleSearchGmailThreads('');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Collega altra conversazione Gmail
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={threadQuery}
                          onChange={(e) => setThreadQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSearchGmailThreads(threadQuery);
                            }
                          }}
                          placeholder="Cerca in Gmail (oggetto, mittente, parola)..."
                          className="w-full rounded-md border border-slate-200 bg-white py-1 pl-7 pr-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSearchGmailThreads(threadQuery)}
                        disabled={searchingThreads}
                        className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0c5aa0]"
                      >
                        Cerca
                      </button>
                      <button
                        type="button"
                        onClick={() => setThreadSearchOpen(false)}
                        className="rounded p-1 text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="zeno-scroll max-h-48 divide-y divide-slate-200/70 overflow-y-auto rounded-md border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
                      {searchingThreads ? (
                        <div className="flex items-center justify-center py-4 text-xs text-slate-400">
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          Ricerca in Gmail...
                        </div>
                      ) : threadResults.length === 0 ? (
                        <p className="py-3 text-center text-[11px] text-slate-400">
                          Nessuna conversazione trovata.
                        </p>
                      ) : (
                        threadResults.map((t) => {
                          const already = linkedThreadIdsSet.has(t.id);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              disabled={already || Boolean(attachingThreadId)}
                              onClick={() => void handleAttachSearchedThread(t)}
                              className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs hover:bg-sky-50 disabled:opacity-60 dark:hover:bg-slate-800"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                  {t.lastMessage.subject || '(senza oggetto)'}
                                </p>
                                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {t.lastMessage.fromName || t.lastMessage.fromEmail}
                                </p>
                              </div>
                              {attachingThreadId === t.id ? (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F6CBD]" />
                              ) : already ? (
                                <span className="shrink-0 text-[10px] font-semibold text-emerald-600">
                                  Collegata
                                </span>
                              ) : (
                                <span className="shrink-0 text-[11px] font-semibold text-[#0F6CBD]">
                                  + Collega
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {grouped.threads.length === 0 && fallbackThreadIds.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                Nessuna email collegata ancora. Puoi collegarle da qui o usare “Aggiungi a progetto” da qualsiasi email in Mail.
              </div>
            ) : (
              <div className="space-y-2">
                {grouped.threads.map((th) => (
                  <div
                    key={th.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {th.title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {th.subtitle}
                          {th.dateMs > 0 && ` · ${formatShortDueDate(th.dateMs)}`}
                        </p>
                      </div>
                      {!project.isClosed && th.refId && (
                        <button
                          type="button"
                          onClick={() => void removeThreadFromProject(project, th.refId, th.id)}
                          title="Scollega conversazione"
                          className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {th.notes && (
                      <p
                        className={`mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-600 dark:text-slate-300 ${
                          sharedColleagueCount > 0 ? 'line-clamp-5' : 'line-clamp-2'
                        }`}
                      >
                        {th.notes}
                      </p>
                    )}
                    <div className="mt-2.5 flex items-center gap-2">
                      {th.refId && (
                        <button
                          type="button"
                          onClick={() => onOpenThreadInMail(th.refId)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Mail className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Apri in Mail
                        </button>
                      )}
                      {th.email && (
                        <button
                          type="button"
                          onClick={() =>
                            onComposeReply({
                              mode: 'reply',
                              to: th.email,
                              subject: /^re:/i.test(th.title) ? th.title : `Re: ${th.title}`,
                              threadId: th.refId,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                        >
                          <Reply className="h-3 w-3" />
                          Rispondi
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {fallbackThreadIds.map((tid) => (
                  <div
                    key={tid}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      Conversazione {tid}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenThreadInMail(tid)}
                      className="text-[11px] font-semibold text-[#0F6CBD] hover:underline"
                    >
                      Apri in Mail
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: FILES & DRIVE */}
        {activeTab === 'files' && (
          <div className="space-y-4">
            {/* Drive documents */}
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Google Drive, Docs, Fogli e Slide
                </h3>
                {!project.isClosed && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinkOpen((v) => !v);
                        setDrivePickerOpen(false);
                        setLocalUploadOpen(false);
                      }}
                      className="text-[11px] font-medium text-slate-600 hover:underline dark:text-slate-300"
                    >
                      + Link URL
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalUploadOpen((v) => !v);
                        setDrivePickerOpen(false);
                        setManualLinkOpen(false);
                        setLocalUploadError(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    >
                      <UploadCloud className="h-3 w-3" />
                      Carica da PC
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDrivePickerOpen((v) => !v);
                        setManualLinkOpen(false);
                        setLocalUploadOpen(false);
                        setDriveQuery('');
                        void loadDrivePicker('');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                    >
                      <HardDrive className="h-3 w-3" />
                      Collega da Drive
                    </button>
                  </div>
                )}
              </div>

              {localUploadOpen && !project.isClosed && (
                <div className="mb-3 space-y-2.5 rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Carica file dal PC su Google Drive
                    </span>
                    <button
                      type="button"
                      disabled={uploadingLocalFiles}
                      onClick={() => setLocalUploadOpen(false)}
                      className="rounded p-1 text-slate-400 hover:text-slate-600 disabled:opacity-50"
                      aria-label="Chiudi pannello caricamento"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <input
                    ref={localFileInputRef}
                    type="file"
                    multiple
                    disabled={uploadingLocalFiles}
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      if (picked.length > 0) {
                        setLocalUploadFiles(picked);
                        setLocalUploadError(null);
                      }
                    }}
                    className="block w-full cursor-pointer rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 file:mr-2.5 file:cursor-pointer file:rounded file:border-0 file:bg-[#0F6CBD] file:px-2.5 file:py-1 file:text-[11px] file:font-semibold file:text-white hover:file:bg-[#0c5aa0] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  />

                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200/80 bg-white/80 px-2.5 py-2 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={convertUploadToGoogle}
                      disabled={uploadingLocalFiles}
                      onChange={(e) => setConvertUploadToGoogle(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    <span>
                      <span className="font-semibold">Converti nei formati Google</span> (Docs,
                      Fogli, Slide) quando compatibile.{' '}
                      <span className="text-slate-500 dark:text-slate-400">
                        Disattivato di default: mantiene il file originale.
                      </span>
                    </span>
                  </label>

                  {localUploadFiles.length > 0 && (
                    <div className="space-y-1 rounded-md border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
                      {localUploadFiles.map((file, idx) => {
                        const target = convertUploadToGoogle
                          ? getGoogleConversionTarget(file)
                          : null;
                        return (
                          <div
                            key={`${file.name}-${file.size}-${idx}`}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                                {file.name}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  target
                                    ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {target ? `→ ${target.label}` : 'Originale'}
                              </span>
                              <button
                                type="button"
                                disabled={uploadingLocalFiles}
                                onClick={() =>
                                  setLocalUploadFiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="rounded p-0.5 text-slate-400 hover:text-rose-600 disabled:opacity-40"
                                aria-label={`Rimuovi ${file.name}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {localUploadProgress && (
                    <div className="flex items-center gap-2 text-[11px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span className="truncate">{localUploadProgress}</span>
                    </div>
                  )}

                  {localUploadError && (
                    <p className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                      {localUploadError}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={uploadingLocalFiles}
                      onClick={() => {
                        setLocalUploadFiles([]);
                        setLocalUploadError(null);
                        if (localFileInputRef.current) localFileInputRef.current.value = '';
                      }}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      Svuota
                    </button>
                    <button
                      type="button"
                      disabled={uploadingLocalFiles || localUploadFiles.length === 0}
                      onClick={() => void handleUploadLocalFilesToDrive()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#0F6CBD] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                    >
                      {uploadingLocalFiles ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UploadCloud className="h-3.5 w-3.5" />
                      )}
                      {uploadingLocalFiles ? 'Caricamento...' : 'Carica su Drive'}
                    </button>
                  </div>
                </div>
              )}

              {manualLinkOpen && !project.isClosed && (
                <form
                  onSubmit={handleAddManualDriveUrl}
                  className="mb-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60"
                >
                  <input
                    type="url"
                    required
                    value={manualDocUrl}
                    onChange={(e) => setManualDocUrl(e.target.value)}
                    placeholder="https://docs.google.com/..."
                    className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={manualDocTitle}
                      onChange={(e) => setManualDocTitle(e.target.value)}
                      placeholder="Nome documento (opzionale)"
                      className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={linkingDrive}
                      className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                    >
                      Aggiungi
                    </button>
                  </div>
                </form>
              )}

              {drivePickerOpen && !project.isClosed && (
                <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={driveQuery}
                      onChange={(e) => setDriveQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void loadDrivePicker(driveQuery);
                        }
                      }}
                      placeholder="Cerca file su Google Drive..."
                      className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void loadDrivePicker(driveQuery)}
                      className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-xs font-medium text-white"
                    >
                      Cerca
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrivePickerOpen(false)}
                      className="rounded p-1 text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="zeno-scroll mt-2 max-h-40 divide-y divide-slate-200/70 overflow-y-auto rounded-md border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
                    {loadingDrive ? (
                      <div className="flex items-center justify-center py-4 text-xs text-slate-400">
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Caricamento Drive...
                      </div>
                    ) : driveFiles.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-slate-400">
                        Nessun file trovato.
                      </p>
                    ) : (
                      driveFiles.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          disabled={linkingDrive}
                          onClick={() => void handleLinkDriveFile(f)}
                          className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{f.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {grouped.drive.length === 0 ? (
                <p className="text-xs text-slate-400">Nessun documento Drive collegato.</p>
              ) : (
                <div className="space-y-1.5">
                  {grouped.drive.map((drv) => {
                    const parsedDoc = drv.url ? parseWorkspaceDocUrl(drv.url, drv.title) : null;
                    const IconComp =
                      parsedDoc?.kind === 'spreadsheets'
                        ? FileSpreadsheet
                        : parsedDoc?.kind === 'presentation'
                        ? Presentation
                        : FileText;
                    return (
                      <div
                        key={drv.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <IconComp className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900 dark:text-white">
                              {drv.title}
                            </p>
                            {drv.subtitle && (
                              <p className="truncate text-[10px] text-slate-400">
                                {drv.subtitle}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {parsedDoc && (
                            <button
                              type="button"
                              onClick={() => onOpenQuickEditDoc(parsedDoc)}
                              className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                            >
                              Apri qui
                            </button>
                          )}
                          {drv.url && (
                            <a
                              href={drv.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded p-1 text-slate-400 hover:text-[#0F6CBD]"
                              title="Apri su Drive"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {!project.isClosed && (
                            <button
                              type="button"
                              onClick={() => void deleteProjectItem(project, drv)}
                              className="rounded p-1 text-slate-400 hover:text-rose-600"
                              title="Rimuovi collegamento"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Email Attachments */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Allegati dalle conversazioni collegate
              </h3>
              {grouped.attachments.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Nessun allegato estratto dalle email del progetto.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {grouped.attachments.map((att) => {
                    const ref = parseAttachmentRef(att);
                    const busy = busyAttId === att.id;
                    return (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900 dark:text-white">
                              {att.title}
                            </p>
                            <p className="truncate text-[10px] text-slate-400">
                              {formatBytes(att.sizeBytes)}
                              {att.sizeBytes > 0 && att.subtitle ? ' · ' : ''}
                              {att.subtitle}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {ref && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDownloadAttachment(att)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                title="Scarica allegato"
                              >
                                {busy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Download className="h-3 w-3" />
                                )}
                              </button>
                              {!project.isClosed && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleSaveAttachmentToDrive(att)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                                  title="Salva su Google Drive"
                                >
                                  <UploadCloud className="h-3 w-3" />
                                  Drive
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: CONTACTS */}
        {activeTab === 'contacts' && (
          <div className="space-y-3">
            {!project.isClosed && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                {!contactPickerOpen ? (
                  <button
                    type="button"
                    onClick={() => setContactPickerOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Aggiungi persona / referente al progetto
                  </button>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Dalla rubrica o manualmente
                      </span>
                      <button
                        type="button"
                        onClick={() => setContactPickerOpen(false)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {contacts.length > 0 && (
                      <div>
                        <input
                          type="text"
                          value={contactSearch}
                          onChange={(e) => setContactSearch(e.target.value)}
                          placeholder="Cerca nei contatti..."
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        {filteredDirectoryContacts.length > 0 && (
                          <div className="zeno-scroll mt-1.5 max-h-36 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                            {filteredDirectoryContacts.map((c) => (
                              <button
                                key={`${c.email}_${c.name}`}
                                type="button"
                                disabled={addingContact}
                                onClick={() =>
                                  void handleAddContactItem(
                                    c.name || c.email,
                                    c.email,
                                    c.jobTitle || c.organization || 'Rubrica contatti'
                                  )
                                }
                                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-800"
                              >
                                <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {c.name || c.email}
                                </span>
                                <span className="truncate text-[11px] text-slate-400">
                                  {c.email}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <input
                        type="text"
                        value={manualContactName}
                        onChange={(e) => setManualContactName(e.target.value)}
                        placeholder="Nome"
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <input
                        type="email"
                        value={manualContactEmail}
                        onChange={(e) => setManualContactEmail(e.target.value)}
                        placeholder="email@esempio.it"
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={addingContact || !manualContactEmail.trim()}
                      onClick={() =>
                        void handleAddContactItem(manualContactName, manualContactEmail)
                      }
                      className="rounded-md bg-[#0F6CBD] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                    >
                      Aggiungi manualmente
                    </button>
                  </div>
                )}
              </div>
            )}

            {grouped.contacts.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nessun contatto ancora associato al progetto.
              </p>
            ) : (
              <div className="space-y-1.5">
                {grouped.contacts.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-slate-900 dark:text-white">
                        {c.title}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {c.email || c.refId}
                        {c.subtitle ? ` · ${c.subtitle}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {c.email && (
                        <button
                          type="button"
                          onClick={() =>
                            onComposeReply({
                              mode: 'new',
                              to: c.email,
                              subject: `[${project.subject}] `,
                            })
                          }
                          className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                        >
                          Scrivi
                        </button>
                      )}
                      {!project.isClosed && (
                        <button
                          type="button"
                          onClick={() => void deleteProjectItem(project, c)}
                          className="rounded p-1 text-slate-400 hover:text-rose-600"
                          title="Rimuovi contatto dal progetto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: TASKS & NOTES */}
        {activeTab === 'tasks' && (
          <div className="space-y-4">
            {/* Google Tasks */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Attività Google Tasks collegate
              </h3>
              {!project.isClosed && (
                <form
                  onSubmit={handleCreateProjectTask}
                  className="mb-3 flex flex-wrap items-center gap-1.5"
                >
                  <input
                    type="text"
                    maxLength={200}
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="Nuova attività in Google Tasks..."
                    className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <input
                    type="date"
                    value={newTaskDue}
                    onChange={(e) => setNewTaskDue(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={creatingTask || !newTaskTitle.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {creatingTask ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Task
                  </button>
                </form>
              )}

              {grouped.tasks.length === 0 ? (
                <p className="text-xs text-slate-400">Nessuna attività collegata.</p>
              ) : (
                <div className="space-y-1.5">
                  {grouped.tasks.map((tk) => {
                    const done = tk.status === 'completed';
                    return (
                      <div
                        key={tk.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <button
                          type="button"
                          disabled={project.isClosed || togglingTaskId === tk.id}
                          onClick={() => void handleToggleProjectTask(tk)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {togglingTaskId === tk.id ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0F6CBD]" />
                          ) : done ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-emerald-600" />
                          ) : (
                            <Square className="h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <span
                            className={`truncate font-medium ${
                              done
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {tk.title}
                          </span>
                        </button>
                        {tk.dateMs > 0 && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            {formatShortDueDate(tk.dateMs)}
                          </span>
                        )}
                        {!project.isClosed && (
                          <button
                            type="button"
                            onClick={() => void deleteProjectItem(project, tk)}
                            className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                            title="Scollega attività"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Project Notes */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Note e decisioni del progetto
              </h3>
              {!project.isClosed && (
                <form
                  onSubmit={handleCreateNoteItem}
                  className="mb-3 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/50"
                >
                  <input
                    type="text"
                    maxLength={240}
                    value={newProjectNoteTitle}
                    onChange={(e) => setNewProjectNoteTitle(e.target.value)}
                    placeholder="Titolo nota (es. Specifiche approvate)"
                    className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={newProjectNoteBody}
                    onChange={(e) => setNewProjectNoteBody(e.target.value)}
                    placeholder="Dettagli o link utili..."
                    className="w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={creatingNoteItem || !newProjectNoteTitle.trim()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <StickyNote className="h-3 w-3" />
                      Salva nota
                    </button>
                  </div>
                </form>
              )}

              {grouped.notes.length === 0 ? (
                <p className="text-xs text-slate-400">Nessuna nota salvata.</p>
              ) : (
                <div className="space-y-2">
                  {grouped.notes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-slate-900 dark:text-white">{n.title}</p>
                        {!project.isClosed && (
                          <button
                            type="button"
                            onClick={() => void deleteProjectItem(project, n)}
                            className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      {n.notes && (
                        <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-600 dark:text-slate-300">
                          {n.notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 6: CALENDAR */}
        {activeTab === 'calendar' && (
          <div className="space-y-3">
            {!project.isClosed && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCalendarFormOpen((v) => !v);
                    setCalPickerOpen(false);
                    if (!calSummary) setCalSummary(`Riunione: ${project.subject}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  Nuovo appuntamento
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCalPickerOpen((v) => !v);
                    setCalendarFormOpen(false);
                    void loadExistingCalendarEvents();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Collega evento esistente
                </button>
              </div>
            )}

            {calendarFormOpen && !project.isClosed && (
              <form
                onSubmit={handleCreateCalendarEvent}
                className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60"
              >
                <input
                  type="text"
                  required
                  value={calSummary}
                  onChange={(e) => setCalSummary(e.target.value)}
                  placeholder="Titolo appuntamento"
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="date"
                    required
                    value={calDate}
                    onChange={(e) => setCalDate(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <input
                    type="time"
                    value={calStartTime}
                    onChange={(e) => setCalStartTime(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <input
                    type="time"
                    value={calEndTime}
                    onChange={(e) => setCalEndTime(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <input
                  type="text"
                  value={calLocation}
                  onChange={(e) => setCalLocation(e.target.value)}
                  placeholder="Luogo o stanza (opzionale)"
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={calMeet}
                    onChange={(e) => setCalMeet(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  <Video className="h-3.5 w-3.5 text-[#0F6CBD]" />
                  <span>Includi link Google Meet</span>
                </label>
                {(grouped.contacts.length > 0 || project.counterpartyEmail) && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={calIncludeContacts}
                      onChange={(e) => setCalIncludeContacts(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    <span>Invita i contatti del progetto</span>
                  </label>
                )}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCalendarFormOpen(false)}
                    className="rounded-md px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-200 dark:text-slate-300"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={creatingEvent}
                    className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
                  >
                    {creatingEvent && <Loader2 className="h-3 w-3 animate-spin" />}
                    Crea in Calendar
                  </button>
                </div>
              </form>
            )}

            {calPickerOpen && !project.isClosed && (
              <div className="zeno-scroll max-h-52 divide-y divide-slate-200/70 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                {loadingCalEvents ? (
                  <div className="flex items-center justify-center py-4 text-xs text-slate-400">
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Caricamento calendario...
                  </div>
                ) : calExistingEvents.length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-slate-400">
                    Nessun evento recente o imminente.
                  </p>
                ) : (
                  calExistingEvents.map((ev) => {
                    const startStr = ev.start?.dateTime || ev.start?.date || '';
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => void handleAttachExistingCalendarEvent(ev)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-800"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                            {ev.summary || '(Senza titolo)'}
                          </p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {startStr ? formatEventDate(new Date(startStr).getTime()) : ''}
                          </p>
                        </div>
                        <span className="shrink-0 text-[11px] font-semibold text-[#0F6CBD]">
                          + Collega
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {grouped.calendar.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nessun appuntamento o scadenza collegata al progetto.
              </p>
            ) : (
              <div className="space-y-2">
                {grouped.calendar.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {ev.title}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {ev.dateMs > 0 ? formatEventDate(ev.dateMs) : ''}
                          {ev.subtitle ? ` · ${ev.subtitle}` : ''}
                        </p>
                        {ev.notes && (
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.notes}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {ev.url && (
                          <a
                            href={ev.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                          >
                            Apri
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {!project.isClosed && (
                          <button
                            type="button"
                            onClick={() => void deleteProjectItem(project, ev)}
                            className="rounded p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ShareProjectModal
        open={shareModalOpen}
        project={project}
        userEmail={userEmail}
        userName={userName || userEmail}
        contacts={contacts}
        onClose={() => setShareModalOpen(false)}
        onNotify={onNotify}
      />
    </aside>
  );
};
