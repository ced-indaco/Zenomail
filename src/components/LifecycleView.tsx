import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HardDrive,
  List,
  Loader2,
  Mail,
  MailCheck,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  Reply,
  RotateCcw,
  Save,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Unlink,
  UploadCloud,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import {
  addBusinessDaysAtNine,
  addLifecycleTimelineNote,
  addProjectItem,
  addThreadToProject,
  decodeItemStageStatus,
  deleteEmailLifecycle,
  deleteProjectItem,
  encodeItemStageStatus,
  formatDaysInStage,
  formatShortDueDate,
  LIFECYCLE_COLOR_STYLES,
  LIFECYCLE_PRIORITY_META,
  linkLifecycleDriveFile,
  linkLifecycleTask,
  PROJECT_TEMPLATE,
  removeThreadFromProject,
  subscribeLifecycleEvents,
  subscribeProjectItems,
  syncLifecyclesWithGmail,
  toggleProjectStatus,
  transitionLifecycleStage,
  updateLifecycleDetails,
  updateProjectItem,
  type LifecycleEventKind,
  type LifecyclePriority,
  type LifecycleStageDef,
  type ZenoEmailLifecycle,
  type ZenoLifecycleEvent,
  type ZenoLifecycleTemplate,
  type ZenoProjectItem,
} from '../lib/lifecycleService';
import {
  downloadAttachment,
  getThread,
  listThreads,
  type ThreadSummary,
} from '../lib/gmailApi';
import {
  createTask,
  listDriveFiles,
  listTaskLists,
  uploadFileToDrive,
  type DriveFile,
  type WorkspaceContact,
} from '../lib/workspaceApis';
import { parseWorkspaceDocUrl, type WorkspaceDocLink } from '../lib/workspaceLinks';
import type { ComposeInitialState } from './ComposeModal';
import { LifecycleIcon } from './LifecycleIcon';
import { LifecycleStartModal } from './LifecycleStartModal';
import { ProjectDetailDrawer } from './ProjectDetailDrawer';
import { WorkspaceQuickEditDrawer } from './WorkspaceQuickEditDrawer';

interface LifecycleViewProps {
  token: string;
  userEmail: string;
  userName?: string;
  isMobile: boolean;
  items: ZenoEmailLifecycle[];
  templates: ZenoLifecycleTemplate[];
  contacts?: WorkspaceContact[];
  openCaseRequest?: { caseId: string; nonce: number } | null;
  onClearOpenCaseRequest?: () => void;
  onOpenTemplateStudio: (initialTemplateId?: string) => void;
  onOpenThreadInMail: (gmailThreadId: string) => void;
  onGoToMail: () => void;
  onComposeReply: (initial: ComposeInitialState) => void;
  onAuthExpired: () => void;
  onReauthAccount?: (
    targetEmail?: string,
    options?: { promptConsent?: boolean }
  ) => Promise<void> | void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type StatusFilter = 'active' | 'attention' | 'closed' | 'all';
const DRAG_CASE_MIME = 'application/x-zeno-lifecycle-id';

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

function formatEventDate(ms: number): string {
  return new Date(ms).toLocaleString('it-IT', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

function renderEventIcon(kind: LifecycleEventKind) {
  const cls = 'h-3.5 w-3.5';
  switch (kind) {
    case 'created':
      return <Workflow className={`${cls} text-[#0F6CBD] dark:text-[#479EF5]`} />;
    case 'stage_change':
      return <ArrowRight className={`${cls} text-indigo-600 dark:text-indigo-400`} />;
    case 'task_created':
      return <CheckSquare className={`${cls} text-sky-600 dark:text-sky-400`} />;
    case 'drive_linked':
      return <HardDrive className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'thread_linked':
      return <Mail className={`${cls} text-sky-600 dark:text-sky-400`} />;
    case 'attachment_linked':
      return <Paperclip className={`${cls} text-slate-600 dark:text-slate-300`} />;
    case 'outbound_sent':
      return <Send className={`${cls} text-indigo-600 dark:text-indigo-400`} />;
    case 'reply_received':
      return <MailCheck className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'closed':
      return <CheckCircle2 className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'reopened':
      return <RotateCcw className={`${cls} text-amber-600 dark:text-amber-400`} />;
    default:
      return <MessageSquarePlus className={`${cls} text-slate-500`} />;
  }
}

export const LifecycleView: React.FC<LifecycleViewProps> = ({
  token,
  userEmail,
  userName,
  isMobile,
  items,
  templates,
  contacts = [],
  openCaseRequest,
  onClearOpenCaseRequest,
  onOpenTemplateStudio,
  onOpenThreadInMail,
  onGoToMail,
  onComposeReply,
  onAuthExpired,
  onReauthAccount,
  onNotify,
}) => {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('all');
  const [displayMode, setDisplayMode] = useState<'kanban' | 'list'>('list');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [searchText, setSearchText] = useState<string>('');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [draggedCaseId, setDraggedCaseId] = useState<string | null>(null);
  const [dropStageId, setDropStageId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [quickEditDoc, setQuickEditDoc] = useState<WorkspaceDocLink | null>(null);

  // Outcome confirmation dialog when transitioning into a terminal stage
  const [pendingClose, setPendingClose] = useState<{
    item: ZenoEmailLifecycle;
    template: ZenoLifecycleTemplate;
    stage: LifecycleStageDef;
    outcome: string;
    note: string;
  } | null>(null);
  const [transitioningId, setTransitioningId] = useState<string | null>(null);

  // Detail drawer editable draft state (explicit save — zero writes per keystroke)
  const [draftSubject, setDraftSubject] = useState<string>('');
  const [editingSubject, setEditingSubject] = useState<boolean>(false);
  const [optimisticSubjects, setOptimisticSubjects] = useState<Record<string, string>>({});
  const [draftPriority, setDraftPriority] = useState<LifecyclePriority>('normale');
  const [draftRef, setDraftRef] = useState<string>('');
  const [draftValue, setDraftValue] = useState<string>('');
  const [draftAction, setDraftAction] = useState<string>('');
  const [draftDueStr, setDraftDueStr] = useState<string>('');
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [savingDetails, setSavingDetails] = useState(false);
  const prevSelectedCaseIdRef = useRef<string | null>(null);
  const editingSubjectRef = useRef(false);
  editingSubjectRef.current = editingSubject;

  const [timelineEvents, setTimelineEvents] = useState<ZenoLifecycleEvent[]>([]);
  const [newNoteText, setNewNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingCase, setDeletingCase] = useState(false);

  // Inline Drive file picker & multi-resource items inside Email Lifecycle drawer
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [linkingDrive, setLinkingDrive] = useState(false);
  const [manualLinkOpen, setManualLinkOpen] = useState(false);
  const [manualDocUrl, setManualDocUrl] = useState('');
  const [manualDocTitle, setManualDocTitle] = useState('');
  const [caseItems, setCaseItems] = useState<ZenoProjectItem[]>([]);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadQuery, setThreadQuery] = useState('');
  const [threadResults, setThreadResults] = useState<ThreadSummary[]>([]);
  const [searchingThreads, setSearchingThreads] = useState(false);
  const [attachingThreadId, setAttachingThreadId] = useState<string | null>(null);
  const [attachStageId, setAttachStageId] = useState<string>('');
  const [moveCaseWithAttach, setMoveCaseWithAttach] = useState<boolean>(false);
  const [updatingThreadStageKey, setUpdatingThreadStageKey] = useState<string | null>(null);
  const [busyAttId, setBusyAttId] = useState<string | null>(null);

  const initializedTabRef = useRef(false);

  const templateMap = useMemo(() => {
    const m = new Map<string, ZenoLifecycleTemplate>();
    m.set(PROJECT_TEMPLATE.id, PROJECT_TEMPLATE);
    templates.forEach((t) => m.set(t.id, t));
    return m;
  }, [templates]);

  // Smart default tab selection once records arrive
  useEffect(() => {
    if (initializedTabRef.current || items.length === 0) return;
    initializedTabRef.current = true;
    const hasOpenProjects = items.some((i) => i.recordKind === 'project' && !i.isClosed);
    const hasOpenLifecycles = items.some((i) => i.recordKind !== 'project' && !i.isClosed);
    if (hasOpenProjects && !hasOpenLifecycles) {
      setSelectedTemplateId('project');
      setDisplayMode('kanban');
    } else if (hasOpenProjects && hasOpenLifecycles) {
      setSelectedTemplateId('all');
      setDisplayMode('list');
    } else {
      const firstOpen = items.find((i) => !i.isClosed);
      if (firstOpen && templateMap.has(firstOpen.templateId)) {
        setSelectedTemplateId(firstOpen.templateId);
        setDisplayMode('kanban');
      } else {
        setSelectedTemplateId('all');
        setDisplayMode('list');
      }
    }
  }, [items, templateMap]);

  // Handle deep-link request from MailView
  useEffect(() => {
    if (!openCaseRequest?.caseId) return;
    const found = items.find((i) => i.id === openCaseRequest.caseId);
    setSelectedCaseId(openCaseRequest.caseId);
    if (found) {
      if (found.recordKind === 'project') {
        setSelectedTemplateId('project');
      } else if (templateMap.has(found.templateId)) {
        setSelectedTemplateId(found.templateId);
      } else {
        setSelectedTemplateId('all');
        setDisplayMode('list');
      }
      if (found.isClosed) {
        setStatusFilter('all');
      }
      onClearOpenCaseRequest?.();
    }
  }, [openCaseRequest, items, templateMap, onClearOpenCaseRequest]);

  const activeTemplate = useMemo(
    () =>
      selectedTemplateId === 'all'
        ? null
        : selectedTemplateId === 'project'
        ? PROJECT_TEMPLATE
        : templateMap.get(selectedTemplateId) || templates[0] || null,
    [selectedTemplateId, templateMap, templates]
  );

  const selectedCase = useMemo(
    () => (selectedCaseId ? items.find((i) => i.id === selectedCaseId) || null : null),
    [items, selectedCaseId]
  );

  const selectedCaseTemplate = useMemo(
    () =>
      selectedCase
        ? selectedCase.recordKind === 'project'
          ? PROJECT_TEMPLATE
          : templateMap.get(selectedCase.templateId) || templates[0] || null
        : null,
    [selectedCase, templateMap, templates]
  );

  // Sync draft state when opening or refreshing a case
  useEffect(() => {
    if (!selectedCase) {
      prevSelectedCaseIdRef.current = null;
      setEditingSubject(false);
      setDraftSubject('');
      setTimelineEvents([]);
      setCaseItems([]);
      setDrivePickerOpen(false);
      setManualLinkOpen(false);
      setThreadSearchOpen(false);
      setThreadResults([]);
      setThreadQuery('');
      setAttachStageId('');
      setMoveCaseWithAttach(false);
      setConfirmDelete(false);
      return;
    }
    const switchedCase = prevSelectedCaseIdRef.current !== selectedCase.id;
    prevSelectedCaseIdRef.current = selectedCase.id;
    if (switchedCase) {
      setEditingSubject(false);
      setDraftSubject(selectedCase.subject);
    } else if (!editingSubjectRef.current) {
      setDraftSubject((prev) =>
        prev.trim() === selectedCase.subject.trim() ? prev : selectedCase.subject
      );
    }
    setDraftPriority(selectedCase.priority);
    setDraftRef(selectedCase.projectRef);
    setDraftValue(selectedCase.estimatedValue);
    setDraftAction(selectedCase.suggestedAction);
    setDraftDueStr(toDateInput(selectedCase.dueAtMs));
    setDraftNotes(selectedCase.notes);
    setAttachStageId(selectedCase.stageId || '');
    setConfirmDelete(false);
  }, [
    selectedCase?.id,
    selectedCase?.subject,
    selectedCase?.priority,
    selectedCase?.projectRef,
    selectedCase?.estimatedValue,
    selectedCase?.suggestedAction,
    selectedCase?.dueAtMs,
    selectedCase?.notes,
    selectedCase?.stageId,
  ]);

  // Drop optimistic title overrides once Firestore snapshot matches
  useEffect(() => {
    setOptimisticSubjects((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        const found = items.find((i) => i.id === id);
        if (!found || found.subject === next[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [items]);

  const getDisplaySubject = useCallback(
    (item: ZenoEmailLifecycle) => optimisticSubjects[item.id] ?? item.subject,
    [optimisticSubjects]
  );

  // Subscribe to timeline events & multi-email / multi-Drive items for open Email Lifecycle drawer
  useEffect(() => {
    if (!selectedCase?.id || selectedCase.recordKind === 'project') {
      setCaseItems([]);
      return;
    }
    const unsubEvents = subscribeLifecycleEvents(
      selectedCase.id,
      (evs) => setTimelineEvents(evs),
      () => {}
    );
    const unsubItems = subscribeProjectItems(
      selectedCase.id,
      (list) => setCaseItems(list),
      () => {}
    );
    return () => {
      unsubEvents();
      unsubItems();
    };
  }, [selectedCase?.id, selectedCase?.recordKind]);

  const groupedCaseItems = useMemo(() => {
    const threads: ZenoProjectItem[] = [];
    const drive: ZenoProjectItem[] = [];
    const attachments: ZenoProjectItem[] = [];
    for (const it of caseItems) {
      if (it.kind === 'thread') threads.push(it);
      else if (it.kind === 'drive') drive.push(it);
      else if (it.kind === 'attachment') attachments.push(it);
    }
    return { threads, drive, attachments };
  }, [caseItems]);

  const linkedThreadIdsSet = useMemo(() => {
    const s = new Set<string>();
    if (!selectedCase) return s;
    if (selectedCase.gmailThreadId && !selectedCase.gmailThreadId.startsWith('none_')) {
      s.add(selectedCase.gmailThreadId);
    }
    (selectedCase.linkedThreadIds || []).forEach((id) => {
      if (id && !id.startsWith('none_')) s.add(id);
    });
    groupedCaseItems.threads.forEach((t) => {
      if (t.refId) s.add(t.refId);
    });
    return s;
  }, [selectedCase, groupedCaseItems.threads]);

  const fallbackThreadIds = useMemo(() => {
    const inItems = new Set(groupedCaseItems.threads.map((t) => t.refId));
    return Array.from(linkedThreadIdsSet).filter((id) => !inItems.has(id));
  }, [linkedThreadIdsSet, groupedCaseItems.threads]);

  // Escape closes pendingClose or detail drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingClose) {
        setPendingClose(null);
      } else if (drivePickerOpen) {
        setDrivePickerOpen(false);
      } else if (selectedCaseId) {
        setSelectedCaseId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingClose, drivePickerOpen, selectedCaseId]);

  const metrics = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let projectsOpen = 0;
    let waiting = 0;
    let replied = 0;
    let overdue = 0;
    let closed = 0;
    for (const item of items) {
      if (item.isClosed) {
        closed += 1;
        continue;
      }
      active += 1;
      if (item.recordKind === 'project') {
        projectsOpen += 1;
      }
      if (item.replyStatus === 'replied') {
        replied += 1;
      } else if (
        item.replyStatus === 'overdue' ||
        (item.dueAtMs > 0 && item.dueAtMs <= now)
      ) {
        overdue += 1;
      } else if (item.monitorsReply || item.replyStatus === 'waiting') {
        waiting += 1;
      }
    }
    return { active, projectsOpen, waiting, replied, overdue, closed };
  }, [items]);

  const openCountByTemplate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (!item.isClosed) {
        const key = item.recordKind === 'project' ? 'project' : item.templateId;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const now = Date.now();
    const q = searchText.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedTemplateId === 'project') {
        if (item.recordKind !== 'project') return false;
      } else if (selectedTemplateId !== 'all') {
        if (item.recordKind === 'project' || item.templateId !== selectedTemplateId) {
          return false;
        }
      }
      if (statusFilter === 'active' && item.isClosed) return false;
      if (statusFilter === 'closed' && !item.isClosed) return false;
      if (statusFilter === 'attention') {
        if (item.isClosed) return false;
        const needsLook =
          item.replyStatus === 'replied' ||
          item.replyStatus === 'overdue' ||
          (item.dueAtMs > 0 && item.dueAtMs <= now);
        if (!needsLook) return false;
      }
      if (!q) return true;
      const displayTitle = getDisplaySubject(item);
      const hay = `${displayTitle} ${item.counterpartyName} ${item.counterpartyEmail} ${item.projectRef} ${item.estimatedValue} ${item.suggestedAction} ${item.stageLabel} ${item.templateName} ${item.notes}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, selectedTemplateId, statusFilter, searchText, getDisplaySubject]);

  const handleSyncReplies = useCallback(async () => {
    if (syncing || !token) return;
    setSyncing(true);
    try {
      const res = await syncLifecyclesWithGmail(token, userEmail, items);
      if (res.checked === 0) {
        onNotify('Nessuna pratica attualmente in attesa di risposta da verificare.', 'success');
      } else if (res.repliedCount > 0 || res.overdueCount > 0) {
        const parts: string[] = [];
        if (res.repliedCount > 0) {
          parts.push(`${res.repliedCount} ${res.repliedCount === 1 ? 'risposta ricevuta' : 'risposte ricevute'}`);
        }
        if (res.overdueCount > 0) {
          parts.push(`${res.overdueCount} in ritardo`);
        }
        onNotify(`Controllo completato: ${parts.join(', ')}.`, 'success');
      } else {
        onNotify(`Verificate ${res.checked} pratiche in attesa: nessuna nuova risposta.`, 'success');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'WorkspaceAuthError') {
        onAuthExpired();
      } else {
        onNotify('Impossibile verificare le risposte su Gmail.', 'error');
      }
    } finally {
      setSyncing(false);
    }
  }, [syncing, token, userEmail, items, onAuthExpired, onNotify]);

  const requestStageMove = useCallback(
    async (item: ZenoEmailLifecycle, tpl: ZenoLifecycleTemplate, targetStage: LifecycleStageDef) => {
      if (transitioningId === item.id) return;

      if (item.recordKind === 'project') {
        const nextClosed = targetStage.id === 'chiuso' || targetStage.isTerminal;
        if (nextClosed === item.isClosed) return;
        setTransitioningId(item.id);
        try {
          await toggleProjectStatus({
            project: item,
            nextClosed,
            outcome: nextClosed ? 'Completato' : '',
          });
          onNotify(
            nextClosed ? `Progetto “${item.subject}” chiuso.` : `Progetto “${item.subject}” riaperto.`,
            'success'
          );
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Errore stato progetto.', 'error');
        } finally {
          setTransitioningId(null);
        }
        return;
      }

      if (item.templateId === tpl.id && item.stageId === targetStage.id) return;

      if (!item.isClosed && targetStage.isTerminal) {
        setPendingClose({
          item,
          template: tpl,
          stage: targetStage,
          outcome: tpl.outcomeOptions[0] || 'Conclusa',
          note: '',
        });
        return;
      }

      setTransitioningId(item.id);
      try {
        await transitionLifecycleStage({
          item,
          template: tpl,
          targetStageId: targetStage.id,
        });
        onNotify(
          item.isClosed
            ? `Pratica riaperta in fase “${targetStage.label}”.`
            : `Fase aggiornata a “${targetStage.label}”.`,
          'success'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Errore cambio fase.', 'error');
      } finally {
        setTransitioningId(null);
      }
    },
    [transitioningId, onNotify]
  );

  const confirmCloseCase = async () => {
    if (!pendingClose) return;
    setTransitioningId(pendingClose.item.id);
    try {
      await transitionLifecycleStage({
        item: pendingClose.item,
        template: pendingClose.template,
        targetStageId: pendingClose.stage.id,
        outcome: pendingClose.outcome,
        note: pendingClose.note,
      });
      onNotify(`Pratica conclusa (${pendingClose.outcome}).`, 'success');
      setPendingClose(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore chiusura pratica.', 'error');
    } finally {
      setTransitioningId(null);
    }
  };

  const isDetailsDirty = useMemo(() => {
    if (!selectedCase) return false;
    const trimmedSubject = draftSubject.trim();
    const subjectChanged =
      trimmedSubject.length > 0 && trimmedSubject !== selectedCase.subject.trim();
    return (
      subjectChanged ||
      draftPriority !== selectedCase.priority ||
      draftRef.trim() !== selectedCase.projectRef ||
      draftValue.trim() !== selectedCase.estimatedValue ||
      draftAction.trim() !== selectedCase.suggestedAction ||
      fromDateInput(draftDueStr) !== selectedCase.dueAtMs ||
      draftNotes.trim() !== selectedCase.notes
    );
  }, [
    selectedCase,
    draftSubject,
    draftPriority,
    draftRef,
    draftValue,
    draftAction,
    draftDueStr,
    draftNotes,
  ]);

  const handleSaveTitleOnly = async () => {
    if (!selectedCase || selectedCase.isClosed || savingDetails) return;
    const trimmed = draftSubject.trim();
    if (!trimmed) {
      setDraftSubject(selectedCase.subject);
      setEditingSubject(false);
      onNotify('Il titolo non può essere vuoto.', 'error');
      return;
    }
    if (trimmed === selectedCase.subject.trim()) {
      setDraftSubject(trimmed);
      setEditingSubject(false);
      return;
    }
    const caseId = selectedCase.id;
    const prevSubject = selectedCase.subject;
    setSavingDetails(true);
    setOptimisticSubjects((prev) => ({ ...prev, [caseId]: trimmed }));
    try {
      await updateLifecycleDetails(selectedCase, { subject: trimmed });
      setDraftSubject(trimmed);
      setEditingSubject(false);
      onNotify('Titolo aggiornato.', 'success');
    } catch (err) {
      setOptimisticSubjects((prev) => {
        const next = { ...prev };
        delete next[caseId];
        return next;
      });
      setDraftSubject(prevSubject);
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio titolo.', 'error');
    } finally {
      setSavingDetails(false);
    }
  };

  const handleSaveDetails = async () => {
    if (!selectedCase || selectedCase.isClosed || savingDetails || !isDetailsDirty) return;
    const trimmedSubject = draftSubject.trim();
    const nextSubject = trimmedSubject || selectedCase.subject;
    const subjectChanged = nextSubject !== selectedCase.subject;
    const caseId = selectedCase.id;
    setSavingDetails(true);
    if (subjectChanged) {
      setOptimisticSubjects((prev) => ({ ...prev, [caseId]: nextSubject }));
    }
    try {
      await updateLifecycleDetails(selectedCase, {
        ...(subjectChanged ? { subject: nextSubject } : {}),
        priority: draftPriority,
        projectRef: draftRef,
        estimatedValue: draftValue,
        suggestedAction: draftAction,
        dueAtMs: fromDateInput(draftDueStr),
        notes: draftNotes,
      });
      if (subjectChanged) {
        setDraftSubject(nextSubject);
        setEditingSubject(false);
      }
      onNotify('Dettagli salvati.', 'success');
    } catch (err) {
      if (subjectChanged) {
        setOptimisticSubjects((prev) => {
          const next = { ...prev };
          delete next[caseId];
          return next;
        });
      }
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio dettagli.', 'error');
    } finally {
      setSavingDetails(false);
    }
  };

  const handleToggleReplyMonitoring = async () => {
    if (!selectedCase || selectedCase.isClosed) return;
    const next = !selectedCase.monitorsReply;
    const defaultDays = selectedCaseTemplate?.defaultFollowUpDays || 3;
    const nextDue =
      next && selectedCase.dueAtMs <= Date.now()
        ? addBusinessDaysAtNine(defaultDays)
        : selectedCase.dueAtMs;
    try {
      await updateLifecycleDetails(selectedCase, {
        monitorsReply: next,
        dueAtMs: nextDue,
        replyStatus: next ? 'waiting' : 'none',
      });
      onNotify(
        next ? 'Monitoraggio risposta attivato.' : 'Monitoraggio risposta disattivato.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Aggiornamento non riuscito.', 'error');
    }
  };

  const handleCreateLinkedTask = async () => {
    if (!selectedCase || selectedCase.isClosed || creatingTask || !token) return;
    const title = (draftAction || selectedCase.suggestedAction || selectedCase.subject)
      .trim()
      .slice(0, 200);
    if (!title) return;
    setCreatingTask(true);
    try {
      const lists = await listTaskLists(token);
      const listId = lists[0]?.id || '@default';
      const created = await createTask(token, listId, {
        title,
        notes: [
          `Ciclo Zeno: ${selectedCase.templateName} (${selectedCase.stageLabel})`,
          `Contatto: ${selectedCase.counterpartyName} <${selectedCase.counterpartyEmail}>`,
          draftRef.trim() ? `Rif.: ${draftRef.trim()}` : '',
          draftValue.trim() ? `Valore: ${draftValue.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        ...(draftDueStr ? { due: draftDueStr } : {}),
      });
      await linkLifecycleTask(selectedCase, {
        id: created.id || `tk_${Date.now()}`,
        title: created.title || title,
      });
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

  const loadDrivePickerFiles = useCallback(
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

  const handleSearchLifecycleThreads = useCallback(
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

  const handleAttachThreadToLifecycle = async (summary: ThreadSummary) => {
    if (!selectedCase || selectedCase.isClosed || attachingThreadId) return;
    const chosenStage =
      selectedCaseTemplate?.stages.find((s) => s.id === attachStageId) ||
      selectedCaseTemplate?.stages.find((s) => s.id === selectedCase.stageId) ||
      selectedCaseTemplate?.stages[0];

    setAttachingThreadId(summary.id);
    try {
      const fullThread = await getThread(token, summary.id);
      const res = await addThreadToProject({
        project: selectedCase,
        thread: fullThread,
        selfEmail: userEmail,
        includeResources: true,
        stageId: chosenStage?.id || selectedCase.stageId,
        stageLabel: chosenStage?.label || selectedCase.stageLabel,
      });
      if (
        !res.alreadyLinked &&
        moveCaseWithAttach &&
        chosenStage &&
        selectedCaseTemplate &&
        chosenStage.id !== selectedCase.stageId &&
        !chosenStage.isTerminal
      ) {
        await transitionLifecycleStage({
          item: selectedCase,
          template: selectedCaseTemplate,
          targetStageId: chosenStage.id,
        });
      }
      if (res.alreadyLinked) {
        onNotify('Conversazione già collegata a questo Email Lifecycle.', 'success');
      } else {
        onNotify(
          chosenStage
            ? `Email collegata (Fase: ${chosenStage.label}).`
            : 'Email collegata al Lifecycle.',
          'success'
        );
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

  const handleChangeThreadItemStage = async (
    thItem: ZenoProjectItem,
    targetStage: LifecycleStageDef
  ) => {
    if (!selectedCase || selectedCase.isClosed || updatingThreadStageKey) return;
    setUpdatingThreadStageKey(thItem.id);
    try {
      await updateProjectItem(selectedCase, thItem, {
        status: encodeItemStageStatus(targetStage.id, targetStage.label),
      });
      onNotify(`Email assegnata alla fase “${targetStage.label}”.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile aggiornare la fase dell’email.',
        'error'
      );
    } finally {
      setUpdatingThreadStageKey(null);
    }
  };

  const handleSetFallbackThreadStage = async (
    tid: string,
    targetStage: LifecycleStageDef
  ) => {
    if (!selectedCase || selectedCase.isClosed || updatingThreadStageKey) return;
    setUpdatingThreadStageKey(tid);
    try {
      const isPrimary = tid === selectedCase.gmailThreadId;
      await addProjectItem(selectedCase, {
        kind: 'thread',
        uniqueKey: tid,
        title: isPrimary ? selectedCase.subject : `Conversazione ${tid}`,
        subtitle: isPrimary
          ? selectedCase.counterpartyName || selectedCase.counterpartyEmail || 'Email iniziale'
          : 'Conversazione Gmail',
        refId: tid,
        email: isPrimary ? selectedCase.counterpartyEmail : '',
        status: encodeItemStageStatus(targetStage.id, targetStage.label),
        dateMs: selectedCase.createdAtMs || Date.now(),
        notes: isPrimary ? selectedCase.snippet : '',
        eventTitle: `Fase email impostata su: ${targetStage.label}`,
      });
      onNotify(`Email posizionata nella fase “${targetStage.label}”.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile impostare la fase dell’email.',
        'error'
      );
    } finally {
      setUpdatingThreadStageKey(null);
    }
  };

  const handleSelectDriveFile = async (file: DriveFile) => {
    if (!selectedCase || selectedCase.isClosed || linkingDrive) return;
    setLinkingDrive(true);
    try {
      const res = await addProjectItem(selectedCase, {
        kind: 'drive',
        uniqueKey: file.id,
        title: file.name,
        subtitle: file.mimeType?.includes('spreadsheet')
          ? 'Google Fogli'
          : file.mimeType?.includes('document')
          ? 'Google Docs'
          : file.mimeType?.includes('presentation')
          ? 'Google Presentazioni'
          : 'Google Drive',
        refId: file.id,
        url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
        eventTitle: `Documento Drive collegato: ${file.name}`,
      });
      setDrivePickerOpen(false);
      onNotify(
        res.alreadyExisted
          ? 'Documento già collegato a questo Lifecycle.'
          : `Collegato “${file.name}”.`,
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
    if (!selectedCase || selectedCase.isClosed || linkingDrive || !manualDocUrl.trim()) return;
    const raw = manualDocUrl.trim();
    if (!raw.startsWith('https://')) {
      onNotify('Inserisci un URL HTTPS valido di Google Drive / Docs.', 'error');
      return;
    }
    const parsed = parseWorkspaceDocUrl(raw, manualDocTitle.trim() || undefined);
    setLinkingDrive(true);
    try {
      const title = manualDocTitle.trim() || parsed?.label || 'Documento Google Drive';
      const uniqueKey = parsed?.fileId || raw.slice(0, 80);
      await addProjectItem(selectedCase, {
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
      onNotify(`Documento “${title}” aggiunto al Lifecycle.`, 'success');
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
    if (!parsed || busyAttId || !selectedCase || selectedCase.isClosed) return;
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
      await addProjectItem(selectedCase, {
        kind: 'drive',
        uniqueKey: uploaded.id,
        title: uploaded.name || item.title,
        subtitle: 'Salvato da allegato email',
        refId: uploaded.id,
        url: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
        eventTitle: `Allegato salvato su Drive: ${item.title}`,
      });
      onNotify(`“${item.title}” salvato su Google Drive e collegato al Lifecycle.`, 'success');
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

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || selectedCase.isClosed || addingNote || !newNoteText.trim()) return;
    setAddingNote(true);
    try {
      await addLifecycleTimelineNote(selectedCase, newNoteText);
      setNewNoteText('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio nota.', 'error');
    } finally {
      setAddingNote(false);
    }
  };

  const handleDeleteCase = async () => {
    if (!selectedCase || deletingCase) return;
    setDeletingCase(true);
    try {
      await deleteEmailLifecycle(selectedCase.id, { isSharedRecord: Boolean(selectedCase.isSharedRecord) });
      setSelectedCaseId(null);
      setConfirmDelete(false);
      onNotify('Ciclo di vita rimosso (l’email originale rimane in Gmail).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossibile eliminare il ciclo.', 'error');
    } finally {
      setDeletingCase(false);
    }
  };

  const effectiveMode: 'kanban' | 'list' =
    selectedTemplateId === 'all' || !activeTemplate ? 'list' : displayMode;

  const visibleKanbanStages = useMemo(() => {
    if (!activeTemplate) return [];
    if (statusFilter === 'closed') {
      return activeTemplate.stages.filter((s) => s.isTerminal);
    }
    return activeTemplate.stages;
  }, [activeTemplate, statusFilter]);

  const renderReplyIndicator = (item: ZenoEmailLifecycle) => {
    if (item.isClosed) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          <span className="truncate">{item.outcome || 'Conclusa'}</span>
        </span>
      );
    }
    if (item.replyStatus === 'replied') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
          <MailCheck className="h-3 w-3 shrink-0" />
          Risposta ricevuta
        </span>
      );
    }
    const isPastDue = item.dueAtMs > 0 && item.dueAtMs <= Date.now();
    if (item.replyStatus === 'overdue' || isPastDue) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-400">
          <AlertCircle className="h-3 w-3 shrink-0" />
          In ritardo{item.dueAtMs > 0 ? ` · ${formatShortDueDate(item.dueAtMs)}` : ''}
        </span>
      );
    }
    if (item.monitorsReply || item.replyStatus === 'waiting') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 dark:text-violet-300">
          <Eye className="h-3 w-3 shrink-0" />
          In attesa{item.dueAtMs > 0 ? ` · ${formatShortDueDate(item.dueAtMs)}` : ''}
        </span>
      );
    }
    if (item.dueAtMs > 0) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
          <Calendar className="h-3 w-3 shrink-0" />
          {formatShortDueDate(item.dueAtMs)}
        </span>
      );
    }
    return null;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Toolbar */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h1 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Progetti ed Email Lifecycle
              </h1>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => {
                  setSelectedTemplateId('project');
                  setStatusFilter('active');
                }}
                className="hover:text-slate-900 dark:hover:text-white"
              >
                <span className="font-mono font-semibold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                  {metrics.projectsOpen}
                </span>{' '}
                progetti aperti
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => setStatusFilter('active')}
                className={`hover:text-slate-900 dark:hover:text-white ${
                  statusFilter === 'active' ? 'font-semibold text-slate-900 dark:text-white' : ''
                }`}
              >
                <span className="font-mono tabular-nums">{metrics.active}</span> attivi
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span>
                <span className="font-mono tabular-nums text-violet-700 dark:text-violet-300">
                  {metrics.waiting}
                </span>{' '}
                in attesa
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => setStatusFilter('attention')}
                className={`hover:text-emerald-700 dark:hover:text-emerald-300 ${
                  metrics.replied > 0 ? 'font-semibold text-emerald-700 dark:text-emerald-400' : ''
                }`}
              >
                <span className="font-mono tabular-nums">{metrics.replied}</span> risposte ricevute
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => setStatusFilter('attention')}
                className={`hover:text-rose-700 dark:hover:text-rose-300 ${
                  metrics.overdue > 0 ? 'font-semibold text-rose-700 dark:text-rose-400' : ''
                }`}
              >
                <span className="font-mono tabular-nums">{metrics.overdue}</span> in ritardo
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => setStatusFilter('closed')}
                className={`hover:text-slate-900 dark:hover:text-white ${
                  statusFilter === 'closed' ? 'font-semibold text-slate-900 dark:text-white' : ''
                }`}
              >
                <span className="font-mono tabular-nums">{metrics.closed}</span> chiusi
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCreateProjectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <FolderKanban className="h-3.5 w-3.5" />
              <span>+ Nuovo Progetto</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSyncReplies()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Controlla su Gmail se sono arrivate risposte alle pratiche in attesa"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Verifica...' : 'Verifica risposte'}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenTemplateStudio(
                  selectedTemplateId === 'all' || selectedTemplateId === 'project'
                    ? undefined
                    : selectedTemplateId
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Personalizza cicli</span>
            </button>
          </div>
        </div>

        {/* Process & Projects Filter Tabs */}
        <div className="zeno-scroll mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => {
              setSelectedTemplateId('all');
              setDisplayMode('list');
            }}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
              selectedTemplateId === 'all'
                ? 'bg-slate-900 font-semibold text-white dark:bg-white dark:text-slate-900'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <span>Tutti</span>
            <span className="font-mono text-[11px] opacity-75 tabular-nums">{metrics.active}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedTemplateId('project');
              setDisplayMode('kanban');
            }}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
              selectedTemplateId === 'project'
                ? 'bg-sky-50 font-semibold text-[#0F6CBD] ring-1 ring-[#0F6CBD]/30 dark:bg-sky-950/60 dark:text-[#479EF5] dark:ring-[#479EF5]/40'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5 shrink-0" />
            <span>Progetti</span>
            {(openCountByTemplate.get('project') || 0) > 0 && (
              <span className="font-mono text-[11px] opacity-75 tabular-nums">
                {openCountByTemplate.get('project')}
              </span>
            )}
          </button>

          {templates.map((tpl) => {
            const active = selectedTemplateId === tpl.id;
            const count = openCountByTemplate.get(tpl.id) || 0;
            const accent = LIFECYCLE_COLOR_STYLES[tpl.accentColor];
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setSelectedTemplateId(tpl.id);
                  setDisplayMode('kanban');
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
                  active
                    ? 'bg-sky-50 font-semibold text-[#0F6CBD] ring-1 ring-[#0F6CBD]/30 dark:bg-sky-950/60 dark:text-[#479EF5] dark:ring-[#479EF5]/40'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${accent.dot}`} />
                <span>{tpl.name}</span>
                {count > 0 && (
                  <span className="font-mono text-[11px] opacity-75 tabular-nums">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search & View Switch */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[210px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cerca oggetto, cliente, codice preventivo, note..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800/80 dark:text-white"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                aria-label="Pulisci ricerca"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800/70">
              {(
                [
                  { id: 'active', label: 'Attive' },
                  { id: 'attention', label: 'Da presidiare' },
                  { id: 'closed', label: 'Concluse' },
                  { id: 'all', label: 'Tutte' },
                ] as { id: StatusFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    statusFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {selectedTemplateId !== 'all' && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800/70">
                <button
                  type="button"
                  onClick={() => setDisplayMode('kanban')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                    displayMode === 'kanban'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                  title="Vista pipeline a colonne"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Pipeline</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayMode('list')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                    displayMode === 'list'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                  title="Vista elenco tabellare"
                >
                  <List className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Elenco</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content + Slide-Over Detail Workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="zeno-scroll flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
          {items.length === 0 ? (
            /* Clean onboarding state when user has no Projects or Lifecycles yet */
            <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-5 py-10">
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-8">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                    <FolderKanban className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Organizza Progetti multi-email e processi Email Lifecycle
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Riunisci conversazioni Gmail, allegati, documenti Google Drive, contatti, attività e appuntamenti in un solo spazio, oppure segui pratiche a fasi fino alla chiusura.
                    </p>
                  </div>
                </div>

                {/* Live ordered stage strip preview of selected template */}
                <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(activeTemplate || templates[0]).stages.map((st, idx) => {
                    const color = LIFECYCLE_COLOR_STYLES[st.color];
                    return (
                      <div
                        key={st.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${color.dot}`} />
                          <span className="font-mono text-[10px] font-semibold text-slate-400">
                            0{idx + 1}
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                            {st.label}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                          {st.description || 'Fase configurabile.'}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Crea un <strong>Nuovo Progetto</strong> qui oppure apri una mail e usa <strong>Aggiungi a progetto</strong> o trascinala su <strong>Progetti</strong>.
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCreateProjectOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                    >
                      <FolderKanban className="h-3.5 w-3.5" />
                      Nuovo Progetto
                    </button>
                    <button
                      type="button"
                      onClick={onGoToMail}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Vai a Mail
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : effectiveMode === 'kanban' && activeTemplate ? (
            /* Pipeline Kanban Columns */
            <div className="flex min-h-0 flex-1 items-stretch gap-3 p-4">
              {visibleKanbanStages.map((stage, colIdx) => {
                const realIdx = activeTemplate.stages.findIndex((s) => s.id === stage.id);
                const nextStage =
                  realIdx >= 0 && realIdx < activeTemplate.stages.length - 1
                    ? activeTemplate.stages[realIdx + 1]
                    : null;
                const stColor = LIFECYCLE_COLOR_STYLES[stage.color];
                const colItems = filteredItems.filter((item) => {
                  if (item.stageId === stage.id) return true;
                  // Fallback bucket if user renamed/removed a stage from a template
                  const existsInTpl = activeTemplate.stages.some((s) => s.id === item.stageId);
                  if (!existsInTpl) {
                    const fallbackIdx = Math.min(item.stageIndex, activeTemplate.stages.length - 1);
                    return fallbackIdx === realIdx;
                  }
                  return false;
                });
                const isDropTarget = dropStageId === stage.id && draggedCaseId !== null;

                return (
                  <section
                    key={stage.id}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes(DRAG_CASE_MIME)) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropStageId !== stage.id) setDropStageId(stage.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropStageId === stage.id) setDropStageId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const cid = e.dataTransfer.getData(DRAG_CASE_MIME);
                      setDropStageId(null);
                      setDraggedCaseId(null);
                      const dragged = items.find((i) => i.id === cid);
                      if (dragged) {
                        void requestStageMove(dragged, activeTemplate, stage);
                      }
                    }}
                    className={`flex min-h-[340px] w-[272px] shrink-0 flex-col overflow-hidden rounded-xl border transition-colors ${
                      isDropTarget
                        ? 'border-[#0F6CBD] bg-sky-50/70 ring-1 ring-[#0F6CBD]/40 dark:border-[#479EF5] dark:bg-sky-950/30'
                        : 'border-slate-200 bg-[#EEF2F6]/70 dark:border-slate-800 dark:bg-slate-900/55'
                    }`}
                  >
                    <div className={`h-1 w-full shrink-0 ${stColor.bar}`} />
                    <div
                      className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-3 py-2.5 dark:border-slate-800"
                      title={stage.description || stage.label}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold text-slate-400">
                          {realIdx + 1 || colIdx + 1}
                        </span>
                        <h2 className="truncate text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">
                          {stage.label}
                        </h2>
                        {stage.autoOnOutbound && (
                          <span title="Avanza automaticamente qui quando invii una risposta">
                            <Send className="h-3 w-3 shrink-0 text-indigo-500" />
                          </span>
                        )}
                        {stage.monitorsReply && (
                          <span title="Monitora automaticamente la risposta del cliente">
                            <Eye className="h-3 w-3 shrink-0 text-violet-500" />
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                        {colItems.length}
                      </span>
                    </div>

                    <div className="zeno-scroll flex-1 space-y-2 overflow-y-auto p-2.5">
                      {colItems.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-300/80 px-3 py-5 text-center text-[11px] text-slate-400 dark:border-slate-700/80 dark:text-slate-500">
                          {stage.isTerminal && statusFilter === 'active'
                            ? 'Trascina qui per concludere'
                            : 'Nessuna email'}
                        </div>
                      ) : (
                        colItems.map((item) => {
                          const isSelected = selectedCaseId === item.id;
                          const prio = LIFECYCLE_PRIORITY_META[item.priority];
                          const replyCue = renderReplyIndicator(item);
                          return (
                            <article
                              key={item.id}
                              draggable={!isMobile}
                              onDragStart={(e) => {
                                e.dataTransfer.setData(DRAG_CASE_MIME, item.id);
                                e.dataTransfer.effectAllowed = 'move';
                                setDraggedCaseId(item.id);
                              }}
                              onDragEnd={() => {
                                setDraggedCaseId(null);
                                setDropStageId(null);
                              }}
                              onClick={() => setSelectedCaseId(item.id)}
                              className={`group cursor-pointer rounded-lg border bg-white p-3 transition-colors dark:bg-slate-900 ${
                                isSelected
                                  ? 'border-[#0F6CBD] ring-1 ring-[#0F6CBD] dark:border-[#479EF5] dark:ring-[#479EF5]'
                                  : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                              } ${transitioningId === item.id ? 'opacity-60' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="flex min-w-0 items-center gap-1.5 truncate">
                                  <span
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${prio.dot}`}
                                    title={`Priorità ${prio.label}`}
                                  />
                                  <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                                    {item.counterpartyName || item.counterpartyEmail || 'Contatto'}
                                  </span>
                                </span>
                                <span
                                  className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] tabular-nums text-slate-400"
                                  title="Tempo nella fase attuale"
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {formatDaysInStage(item.stageEnteredAtMs)}
                                </span>
                              </div>

                              <h3 className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-slate-900 dark:text-white">
                                {getDisplaySubject(item)}
                              </h3>
                              {item.recordKind === 'project' && (item.sharedWithHashes?.length || 0) > 1 && (
                                <span
                                  className="mt-1 inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                  title={`Progetto condiviso (${(item.sharedWithHashes?.length || 1) - 1} colleghi)`}
                                >
                                  <Users className="h-2.5 w-2.5" />
                                  Condiviso ({(item.sharedWithHashes?.length || 1) - 1})
                                </span>
                              )}

                              {(item.projectRef || item.estimatedValue) && (
                                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                  {item.projectRef && (
                                    <span className="truncate">{item.projectRef}</span>
                                  )}
                                  {item.estimatedValue && (
                                    <span className="font-semibold text-slate-800 tabular-nums dark:text-slate-100">
                                      {item.estimatedValue}
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                                <div className="flex min-w-0 items-center gap-2">
                                  {item.recordKind === 'project' ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                      <Mail className="h-3 w-3 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                                      <span className="font-mono tabular-nums">
                                        {item.linkedThreadIds.length}
                                      </span>{' '}
                                      email
                                    </span>
                                  ) : (
                                    replyCue || (
                                      <span className="truncate text-[11px] text-slate-400">
                                        {item.linkedTaskId
                                          ? 'Attività collegata'
                                          : item.driveFileId
                                          ? 'Documento collegato'
                                          : 'Apri scheda'}
                                      </span>
                                    )
                                  )}
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  {item.linkedTaskId && (
                                    <span title={`Google Task: ${item.linkedTaskTitle}`}>
                                      <CheckSquare className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                                    </span>
                                  )}
                                  {item.driveFileId && (
                                    <span title={`Drive: ${item.driveFileName}`}>
                                      <FileText className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                                    </span>
                                  )}
                                  {item.recordKind === 'project' ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const targetStage = item.isClosed
                                          ? PROJECT_TEMPLATE.stages[0]
                                          : PROJECT_TEMPLATE.stages[1];
                                        void requestStageMove(item, PROJECT_TEMPLATE, targetStage);
                                      }}
                                      title={item.isClosed ? 'Riapri progetto' : 'Chiudi progetto'}
                                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] opacity-90 hover:bg-sky-50 group-hover:opacity-100 dark:text-[#479EF5] dark:hover:bg-sky-950/60"
                                    >
                                      {item.isClosed ? (
                                        <RotateCcw className="h-3 w-3" />
                                      ) : (
                                        <CheckCircle2 className="h-3 w-3" />
                                      )}
                                    </button>
                                  ) : (
                                    nextStage &&
                                    !item.isClosed && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void requestStageMove(item, activeTemplate, nextStage);
                                        }}
                                        title={`Sposta in ${nextStage.label}`}
                                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] opacity-90 hover:bg-sky-50 group-hover:opacity-100 dark:text-[#479EF5] dark:hover:bg-sky-950/60"
                                      >
                                        <ArrowRight className="h-3 w-3" />
                                      </button>
                                    )
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            /* Unified Cross-Process List / Table View */
            <div className="p-4">
              {filteredItems.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  Nessun elemento corrisponde ai filtri selezionati.
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredItems.map((item) => {
                      const isProject = item.recordKind === 'project';
                      const tpl = isProject ? PROJECT_TEMPLATE : templateMap.get(item.templateId);
                      const stageCount = tpl ? tpl.stages.length : Math.max(item.stageIndex + 1, 5);
                      const stColor = LIFECYCLE_COLOR_STYLES[item.stageColor];
                      const prio = LIFECYCLE_PRIORITY_META[item.priority];
                      const isSelected = selectedCaseId === item.id;
                      const replyCue = renderReplyIndicator(item);
                      const firstThreadId = isProject
                        ? item.linkedThreadIds.find((id) => Boolean(id && !id.startsWith('none_'))) ||
                          (item.gmailThreadId && !item.gmailThreadId.startsWith('none_')
                            ? item.gmailThreadId
                            : '')
                        : item.gmailThreadId && !item.gmailThreadId.startsWith('none_')
                        ? item.gmailThreadId
                        : '';
                      return (
                        <div
                          key={item.id}
                          onClick={() => setSelectedCaseId(item.id)}
                          className={`flex cursor-pointer flex-col gap-2 px-4 py-3 transition-colors sm:flex-row sm:items-center sm:gap-4 ${
                            isSelected
                              ? 'bg-sky-50/70 dark:bg-sky-950/35'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${prio.dot}`}
                                title={`Priorità ${prio.label}`}
                              />
                              {isProject && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                                  <FolderKanban className="h-2.5 w-2.5" />
                                  Progetto
                                </span>
                              )}
                              {isProject && (item.sharedWithHashes?.length || 0) > 1 && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                  <Users className="h-2.5 w-2.5" />
                                  Condiviso ({(item.sharedWithHashes?.length || 1) - 1})
                                </span>
                              )}
                              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {getDisplaySubject(item)}
                              </p>
                            </div>
                            <p className="mt-0.5 truncate pl-4 text-[11px] text-slate-500 dark:text-slate-400">
                              {item.counterpartyName || item.counterpartyEmail || 'Nessun referente'}
                              <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                              <span>{isProject ? `${item.linkedThreadIds.length} email collegate` : tpl?.name || item.templateName}</span>
                              {item.projectRef && (
                                <>
                                  <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                                  <span className="font-mono text-slate-600 dark:text-slate-300">
                                    {item.projectRef}
                                  </span>
                                </>
                              )}
                              {item.estimatedValue && (
                                <>
                                  <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                                  <span className="font-mono font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                                    {item.estimatedValue}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>

                          {/* Status pill for Progetto OR segmented lifecycle progress bar */}
                          {isProject ? (
                            <div className="flex w-full shrink-0 items-center gap-2 sm:w-48">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  item.isClosed
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                    : 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                                }`}
                              >
                                {item.isClosed ? 'Chiuso' : 'Aperto'}
                              </span>
                            </div>
                          ) : (
                            <div className="flex w-full shrink-0 flex-col gap-1 sm:w-48">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className={`truncate font-semibold ${stColor.softText}`}>
                                  {item.stageLabel}
                                </span>
                                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                  {Math.min(item.stageIndex + 1, stageCount)}/{stageCount}
                                </span>
                              </div>
                              <div className="flex gap-1">
                                {Array.from({ length: stageCount }).map((_, idx) => (
                                  <span
                                    key={idx}
                                    className={`h-1.5 flex-1 rounded-xs ${
                                      idx <= item.stageIndex
                                        ? stColor.bar
                                        : 'bg-slate-200 dark:bg-slate-700'
                                    }`}
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex shrink-0 items-center justify-between gap-3 sm:w-44 sm:justify-end">
                            <div>{!isProject && replyCue}</div>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatDaysInStage(item.stageEnteredAtMs)}
                            </span>
                            {firstThreadId && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenThreadInMail(firstThreadId);
                                }}
                                title="Apri conversazione in Mail"
                                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-[#0F6CBD] dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
                              >
                                <Mail className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Slide-Over Detail Drawer (Project Workspace OR Email Lifecycle) */}
        {selectedCase && selectedCase.recordKind === 'project' ? (
          <ProjectDetailDrawer
            project={selectedCase}
            token={token}
            userEmail={userEmail}
            userName={userName}
            isMobile={isMobile}
            contacts={contacts}
            onClose={() => setSelectedCaseId(null)}
            onOpenThreadInMail={onOpenThreadInMail}
            onComposeReply={onComposeReply}
            onOpenQuickEditDoc={(link) => setQuickEditDoc(link)}
            onAuthExpired={onAuthExpired}
            onNotify={onNotify}
          />
        ) : (
          selectedCase &&
          selectedCaseTemplate && (
          <aside
            aria-label="Dettaglio Email Lifecycle"
            className={`${
              isMobile
                ? 'absolute inset-0 z-30 flex flex-col bg-white dark:bg-slate-900'
                : 'flex w-[440px] shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            {/* Drawer Header */}
            <div className="shrink-0 border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <LifecycleIcon iconKey={selectedCaseTemplate.iconKey} className="h-3.5 w-3.5" />
                    <span className="truncate">{selectedCaseTemplate.name}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      in fase da {formatDaysInStage(selectedCase.stageEnteredAtMs)}
                    </span>
                  </div>
                  {editingSubject && !selectedCase.isClosed ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSaveTitleOnly();
                      }}
                      className="mt-1 flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        maxLength={240}
                        disabled={savingDetails}
                        value={draftSubject}
                        onChange={(e) => setDraftSubject(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setDraftSubject(getDisplaySubject(selectedCase));
                            setEditingSubject(false);
                          }
                        }}
                        aria-label="Titolo pratica"
                        className="min-w-0 flex-1 rounded-md border border-[#0F6CBD] bg-white px-2 py-1 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F6CBD]/25 dark:border-[#479EF5] dark:bg-slate-800 dark:text-white"
                      />
                      <button
                        type="submit"
                        disabled={savingDetails || !draftSubject.trim()}
                        aria-label="Salva titolo"
                        title="Salva titolo"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#0F6CBD] text-white hover:bg-[#0c5aa0] disabled:opacity-60"
                      >
                        {savingDetails ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={savingDetails}
                        onClick={() => {
                          setDraftSubject(getDisplaySubject(selectedCase));
                          setEditingSubject(false);
                        }}
                        aria-label="Annulla modifica titolo"
                        title="Annulla"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  ) : (
                    <div className="mt-1 flex items-start gap-1.5">
                      <h2 className="min-w-0 flex-1 break-words text-sm font-bold leading-snug text-slate-900 dark:text-white">
                        {getDisplaySubject(selectedCase)}
                      </h2>
                      {!selectedCase.isClosed && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraftSubject(getDisplaySubject(selectedCase));
                            setEditingSubject(true);
                          }}
                          title="Modifica titolo"
                          aria-label="Modifica titolo"
                          className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-[#0F6CBD] dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {selectedCase.counterpartyName}
                    {selectedCase.counterpartyEmail && ` <${selectedCase.counterpartyEmail}>`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCaseId(null)}
                  aria-label="Chiudi scheda"
                  className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={
                    !selectedCase.gmailThreadId ||
                    selectedCase.gmailThreadId.startsWith('none_')
                  }
                  onClick={() => {
                    if (
                      !selectedCase.gmailThreadId ||
                      selectedCase.gmailThreadId.startsWith('none_')
                    ) {
                      onNotify('Questo elemento non ha ancora un’email collegata.', 'error');
                      return;
                    }
                    onOpenThreadInMail(selectedCase.gmailThreadId);
                  }}
                  title={
                    !selectedCase.gmailThreadId ||
                    selectedCase.gmailThreadId.startsWith('none_')
                      ? 'Nessuna email collegata'
                      : 'Apri conversazione in Mail'
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Mail className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Apri in Mail
                </button>
                {selectedCase.counterpartyEmail && (
                  <button
                    type="button"
                    onClick={() => {
                      const displaySubject = getDisplaySubject(selectedCase);
                      onComposeReply({
                        mode: 'reply',
                        to: selectedCase.counterpartyEmail,
                        subject: /^re:/i.test(displaySubject)
                          ? displaySubject
                          : `Re: ${displaySubject}`,
                        threadId: selectedCase.gmailThreadId,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-[#479EF5]"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    Rispondi
                  </button>
                )}
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                    title="Rimuovi dal Lifecycle (non elimina la mail)"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDeleteCase()}
                      disabled={deletingCase}
                      className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      {deletingCase ? '...' : 'Rimuovi'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-md px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      No
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="zeno-scroll flex-1 space-y-5 overflow-y-auto px-4 py-4">
              {/* Closed outcome banner or reply status strip */}
              {selectedCase.isClosed ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <div className="min-w-0">
                    <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                      Conclusa · {selectedCase.outcome || 'Chiusa'}
                    </p>
                    <p className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
                      Clicca su una fase precedente per riaprire la pratica.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const prev =
                        selectedCaseTemplate.stages.find((s) => !s.isTerminal) ||
                        selectedCaseTemplate.stages[0];
                      if (prev) void requestStageMove(selectedCase, selectedCaseTemplate, prev);
                    }}
                    className="shrink-0 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                  >
                    Riapri
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="min-w-0">
                    {renderReplyIndicator(selectedCase) || (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Monitoraggio risposta non attivo
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleReplyMonitoring()}
                    className="shrink-0 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    {selectedCase.monitorsReply ? 'Sospendi' : 'Monitora risposta'}
                  </button>
                </div>
              )}

              {/* Interactive Stage Selector */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Fase attuale
                  </h3>
                  {!selectedCase.isClosed && templates.length > 1 && (
                    <select
                      value={selectedCaseTemplate.id}
                      onChange={(e) => {
                        const nextTpl = templateMap.get(e.target.value);
                        if (!nextTpl || nextTpl.id === selectedCase.templateId) return;
                        void requestStageMove(selectedCase, nextTpl, nextTpl.stages[0]);
                      }}
                      aria-label="Cambia tipo di ciclo"
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          Ciclo: {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {selectedCaseTemplate.stages.map((st, idx) => {
                    const isCurrent = selectedCase.stageId === st.id;
                    const isPast = !isCurrent && idx < selectedCase.stageIndex;
                    const c = LIFECYCLE_COLOR_STYLES[st.color];
                    return (
                      <button
                        key={st.id}
                        type="button"
                        disabled={transitioningId === selectedCase.id || (selectedCase.isClosed && st.isTerminal)}
                        onClick={() => void requestStageMove(selectedCase, selectedCaseTemplate, st)}
                        className={`w-full text-left flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                          isCurrent
                            ? `${c.softBg} ${c.softBorder} ${c.softText} font-bold`
                            : isPast
                            ? 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isPast ? (
                          <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <span className={`h-2 w-2 shrink-0 rounded-full ${c.dot}`} />
                        )}
                        <span className="truncate">
                          {idx + 1}. {st.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Linked Google Task */}
              <div>
                <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Attività proposta / Google Tasks
                </h3>
                {selectedCase.linkedTaskId ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs dark:border-sky-900/60 dark:bg-sky-950/35">
                    <div className="flex min-w-0 items-center gap-2">
                      <CheckSquare className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {selectedCase.linkedTaskTitle}
                      </span>
                    </div>
                    {!selectedCase.isClosed && (
                      <button
                        type="button"
                        onClick={() => void linkLifecycleTask(selectedCase, null)}
                        title="Scollega attività"
                        className="shrink-0 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <Unlink className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      type="text"
                      maxLength={240}
                      disabled={selectedCase.isClosed}
                      value={draftAction}
                      onChange={(e) => setDraftAction(e.target.value)}
                      placeholder="Es. Preparare preventivo aggiornato"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    {!selectedCase.isClosed && (
                      <button
                        type="button"
                        onClick={() => void handleCreateLinkedTask()}
                        disabled={creatingTask}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {creatingTask ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        )}
                        Crea in Google Tasks
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Linked Emails (multi-thread with per-email stage/phase selector) */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Email collegate ({linkedThreadIdsSet.size})
                  </h3>
                  {!selectedCase.isClosed && (
                    <button
                      type="button"
                      onClick={() => {
                        const opening = !threadSearchOpen;
                        setThreadSearchOpen(opening);
                        if (opening) {
                          setAttachStageId(selectedCase.stageId);
                          void handleSearchLifecycleThreads('');
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      <Plus className="h-3 w-3" />
                      Collega email
                    </button>
                  )}
                </div>

                {threadSearchOpen && !selectedCase.isClosed && (
                  <div className="mb-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        In quale fase o stadio posizionare l’email aggiunta?
                      </label>
                      <select
                        value={attachStageId || selectedCase.stageId}
                        onChange={(e) => setAttachStageId(e.target.value)}
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {selectedCaseTemplate.stages.map((st, idx) => (
                          <option key={st.id} value={st.id}>
                            {idx + 1}. {st.label}
                          </option>
                        ))}
                      </select>
                      {attachStageId &&
                        attachStageId !== selectedCase.stageId &&
                        !selectedCaseTemplate.stages.find((s) => s.id === attachStageId)
                          ?.isTerminal && (
                          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={moveCaseWithAttach}
                              onChange={(e) => setMoveCaseWithAttach(e.target.checked)}
                              className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                            />
                            <span>Sposta anche la pratica in questa fase</span>
                          </label>
                        )}
                    </div>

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
                              void handleSearchLifecycleThreads(threadQuery);
                            }
                          }}
                          placeholder="Cerca in Gmail (oggetto, mittente, parola)..."
                          className="w-full rounded-md border border-slate-200 bg-white py-1 pl-7 pr-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSearchLifecycleThreads(threadQuery)}
                        disabled={searchingThreads}
                        className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0c5aa0]"
                      >
                        Cerca
                      </button>
                      <button
                        type="button"
                        onClick={() => setThreadSearchOpen(false)}
                        aria-label="Chiudi ricerca email"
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
                              onClick={() => void handleAttachThreadToLifecycle(t)}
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

                <div className="space-y-2">
                  {groupedCaseItems.threads.map((th) => {
                    const parsedStage = decodeItemStageStatus(th.status, selectedCaseTemplate);
                    const matchedStage =
                      selectedCaseTemplate.stages.find(
                        (s) => s.id === parsedStage?.stageId
                      ) ||
                      selectedCaseTemplate.stages.find(
                        (s) => s.id === selectedCase.stageId
                      ) ||
                      selectedCaseTemplate.stages[0];
                    const stColor = matchedStage
                      ? LIFECYCLE_COLOR_STYLES[matchedStage.color] ||
                        LIFECYCLE_COLOR_STYLES.blue
                      : LIFECYCLE_COLOR_STYLES.blue;
                    const isPrimaryThread = th.refId === selectedCase.gmailThreadId;
                    return (
                      <div
                        key={th.id}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {th.title}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {th.subtitle}
                              {th.dateMs > 0 && ` · ${formatShortDueDate(th.dateMs)}`}
                            </p>
                          </div>
                          {!selectedCase.isClosed && th.refId && !isPrimaryThread && (
                            <button
                              type="button"
                              onClick={() =>
                                void removeThreadFromProject(selectedCase, th.refId, th.id)
                              }
                              title="Scollega conversazione"
                              className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Unlink className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${stColor.dot}`} />
                            {!selectedCase.isClosed ? (
                              <select
                                aria-label="Fase assegnata all'email"
                                disabled={updatingThreadStageKey === th.id}
                                value={matchedStage?.id || selectedCase.stageId}
                                onChange={(e) => {
                                  const nextSt = selectedCaseTemplate.stages.find(
                                    (s) => s.id === e.target.value
                                  );
                                  if (nextSt) void handleChangeThreadItemStage(th, nextSt);
                                }}
                                className={`max-w-[190px] rounded border px-1.5 py-0.5 text-[11px] font-semibold ${stColor.softBg} ${stColor.softBorder} ${stColor.softText}`}
                              >
                                {selectedCaseTemplate.stages.map((st, idx) => (
                                  <option key={st.id} value={st.id}>
                                    {idx + 1}. {st.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stColor.softBg} ${stColor.softBorder} ${stColor.softText}`}
                              >
                                {parsedStage?.stageLabel || matchedStage?.label || selectedCase.stageLabel}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {th.refId && (
                              <button
                                type="button"
                                onClick={() => onOpenThreadInMail(th.refId)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                <Mail className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                                Apri
                              </button>
                            )}
                            {th.email && (
                              <button
                                type="button"
                                onClick={() =>
                                  onComposeReply({
                                    mode: 'reply',
                                    to: th.email,
                                    subject: /^re:/i.test(th.title)
                                      ? th.title
                                      : `Re: ${th.title}`,
                                    threadId: th.refId,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                              >
                                <Reply className="h-3 w-3" />
                                Rispondi
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {fallbackThreadIds.map((tid) => {
                    const isPrimary = tid === selectedCase.gmailThreadId;
                    const stColor =
                      LIFECYCLE_COLOR_STYLES[selectedCase.stageColor] ||
                      LIFECYCLE_COLOR_STYLES.blue;
                    return (
                      <div
                        key={tid}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {isPrimary ? selectedCase.subject : `Conversazione ${tid}`}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {isPrimary
                                ? `${selectedCase.counterpartyName || selectedCase.counterpartyEmail || 'Email principale'}`
                                : 'Conversazione collegata'}
                            </p>
                          </div>
                          {!selectedCase.isClosed && !isPrimary && (
                            <button
                              type="button"
                              onClick={() => void removeThreadFromProject(selectedCase, tid)}
                              title="Scollega conversazione"
                              className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Unlink className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${stColor.dot}`} />
                            {!selectedCase.isClosed ? (
                              <select
                                aria-label="Fase assegnata all'email"
                                disabled={updatingThreadStageKey === tid}
                                value={selectedCase.stageId}
                                onChange={(e) => {
                                  const nextSt = selectedCaseTemplate.stages.find(
                                    (s) => s.id === e.target.value
                                  );
                                  if (nextSt) void handleSetFallbackThreadStage(tid, nextSt);
                                }}
                                className={`max-w-[190px] rounded border px-1.5 py-0.5 text-[11px] font-semibold ${stColor.softBg} ${stColor.softBorder} ${stColor.softText}`}
                              >
                                {selectedCaseTemplate.stages.map((st, idx) => (
                                  <option key={st.id} value={st.id}>
                                    {idx + 1}. {st.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stColor.softBg} ${stColor.softBorder} ${stColor.softText}`}
                              >
                                {selectedCase.stageLabel}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenThreadInMail(tid)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            <Mail className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                            Apri
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Linked Google Drive Documents & Extracted Attachments */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Google Drive e Documenti
                  </h3>
                  {!selectedCase.isClosed && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setManualLinkOpen((v) => !v);
                          setDrivePickerOpen(false);
                        }}
                        className="text-[11px] font-medium text-slate-600 hover:underline dark:text-slate-300"
                      >
                        + Link URL
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDrivePickerOpen((v) => !v);
                          setManualLinkOpen(false);
                          setDriveQuery('');
                          void loadDrivePickerFiles('');
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                      >
                        <HardDrive className="h-3 w-3" />
                        Collega da Drive
                      </button>
                    </div>
                  )}
                </div>

                {manualLinkOpen && !selectedCase.isClosed && (
                  <form
                    onSubmit={handleAddManualDriveUrl}
                    className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60"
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

                {drivePickerOpen && !selectedCase.isClosed && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={driveQuery}
                        onChange={(e) => setDriveQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void loadDrivePickerFiles(driveQuery);
                          }
                        }}
                        placeholder="Cerca preventivo, PDF, foglio su Google Drive..."
                        className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => void loadDrivePickerFiles(driveQuery)}
                        className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0c5aa0]"
                      >
                        Cerca
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrivePickerOpen(false)}
                        aria-label="Chiudi ricerca Drive"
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
                            onClick={() => void handleSelectDriveFile(f)}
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

                {!selectedCase.driveFileId && groupedCaseItems.drive.length === 0 ? (
                  <p className="text-xs text-slate-400">Nessun file Google Drive collegato.</p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedCase.driveFileId && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                        <a
                          href={
                            selectedCase.driveFileUrl ||
                            `https://drive.google.com/file/d/${selectedCase.driveFileId}/view`
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-w-0 flex-1 items-center gap-2 font-medium text-slate-800 hover:text-[#0F6CBD] dark:text-slate-100 dark:hover:text-[#479EF5]"
                        >
                          <FileText className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span className="truncate">{selectedCase.driveFileName}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                        </a>
                        <div className="flex shrink-0 items-center gap-1">
                          {(() => {
                            const legacyUrl =
                              selectedCase.driveFileUrl ||
                              `https://drive.google.com/file/d/${selectedCase.driveFileId}/view`;
                            const parsedLegacy = parseWorkspaceDocUrl(
                              legacyUrl,
                              selectedCase.driveFileName
                            );
                            if (!parsedLegacy) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => setQuickEditDoc(parsedLegacy)}
                                className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
                              >
                                Apri qui
                              </button>
                            );
                          })()}
                          {!selectedCase.isClosed && (
                            <button
                              type="button"
                              onClick={() => void linkLifecycleDriveFile(selectedCase, null)}
                              title="Scollega documento"
                              className="shrink-0 rounded p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Unlink className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {groupedCaseItems.drive.map((drv) => {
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
                                onClick={() => setQuickEditDoc(parsedDoc)}
                                className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]"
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
                            {!selectedCase.isClosed && (
                              <button
                                type="button"
                                onClick={() => void deleteProjectItem(selectedCase, drv)}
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

                {groupedCaseItems.attachments.length > 0 && (
                  <div className="pt-1">
                    <h4 className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Allegati dalle email collegate ({groupedCaseItems.attachments.length})
                    </h4>
                    <div className="space-y-1.5">
                      {groupedCaseItems.attachments.map((att) => {
                        const ref = parseAttachmentRef(att);
                        const busy = busyAttId === att.id;
                        return (
                          <div
                            key={att.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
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
                            {ref && (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDownloadAttachment(att)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  title="Scarica allegato"
                                >
                                  {busy ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Download className="h-3 w-3" />
                                  )}
                                </button>
                                {!selectedCase.isClosed && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleSaveAttachmentToDrive(att)}
                                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                                    title="Salva su Google Drive"
                                  >
                                    <UploadCloud className="h-3 w-3" />
                                    Drive
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Project Ref, Value, Priority, Due Date & Notes */}
              <div className="space-y-2.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Dettagli operativi
                </h3>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    Titolo pratica / Lifecycle
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    disabled={selectedCase.isClosed}
                    value={draftSubject}
                    onChange={(e) => setDraftSubject(e.target.value)}
                    placeholder="Titolo visualizzato in elenco e scheda"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Progetto / Rif.
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      disabled={selectedCase.isClosed}
                      value={draftRef}
                      onChange={(e) => setDraftRef(e.target.value)}
                      placeholder="PRV-2026-042"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Valore
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      disabled={selectedCase.isClosed}
                      value={draftValue}
                      onChange={(e) => setDraftValue(e.target.value)}
                      placeholder="€ 8.500"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      Priorità
                    </label>
                    <select
                      disabled={selectedCase.isClosed}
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
                      Scadenza / Follow-up
                    </label>
                    <input
                      type="date"
                      disabled={selectedCase.isClosed}
                      value={draftDueStr}
                      onChange={(e) => setDraftDueStr(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>
                {!selectedCase.isClosed && (
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>Rapido:</span>
                    {[2, 3, 5, 7].map((days) => (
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
                    Note interne
                  </label>
                  <textarea
                    rows={3}
                    maxLength={4000}
                    disabled={selectedCase.isClosed}
                    value={draftNotes}
                    onChange={(e) => setDraftNotes(e.target.value)}
                    placeholder="Appunti su trattativa, fornitori, condizioni concordate..."
                    className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                {isDetailsDirty && !selectedCase.isClosed && (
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

              {/* Immutable Timeline */}
              <div>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Cronologia
                </h3>
                {!selectedCase.isClosed && (
                  <form onSubmit={handleAddNote} className="mb-3 flex gap-1.5">
                    <input
                      type="text"
                      maxLength={1000}
                      value={newNoteText}
                      onChange={(e) => setNewNoteText(e.target.value)}
                      placeholder="Registra un aggiornamento (es. chiamato cliente)..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={addingNote || !newNoteText.trim()}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {addingNote ? '...' : 'Aggiungi'}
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
                          {renderEventIcon(ev.kind)}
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
            </div>
          </aside>
          )
        )}
      </div>

      {/* Standalone New Project Modal */}
      <LifecycleStartModal
        open={createProjectOpen}
        thread={null}
        token={token}
        userEmail={userEmail}
        templates={templates}
        contacts={contacts}
        initialMode="project"
        onClose={() => setCreateProjectOpen(false)}
        onCreated={(caseId) => {
          setCreateProjectOpen(false);
          setSelectedTemplateId('project');
          setSelectedCaseId(caseId);
          onNotify('Progetto creato (stato: Aperto).', 'success');
        }}
        onNotify={onNotify}
      />

      {/* In-Place Workspace Quick Edit Drawer for Project Docs/Sheets/Slides */}
      <WorkspaceQuickEditDrawer
        token={token}
        userEmail={userEmail}
        link={quickEditDoc}
        onClose={() => setQuickEditDoc(null)}
        onAuthExpired={onAuthExpired}
        onReauthAccount={onReauthAccount}
        onNotify={onNotify}
      />

      {/* Closure Outcome Dialog */}
      {pendingClose && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[142] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={() => setPendingClose(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Concludi pratica · {pendingClose.stage.label}
            </h3>
            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {pendingClose.item.subject}
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Esito finale
                </label>
                <div className="space-y-1.5">
                  {pendingClose.template.outcomeOptions.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setPendingClose((p) => (p ? { ...p, outcome: opt } : null))}
                      className={`w-full text-left flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors ${
                        pendingClose.outcome === opt
                          ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/45 dark:text-emerald-300'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{opt}</span>
                      {pendingClose.outcome === opt && <Check className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nota conclusiva (opzionale)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={pendingClose.note}
                  onChange={(e) => setPendingClose((p) => (p ? { ...p, note: e.target.value } : null))}
                  placeholder="Es. Ordine firmato ricevuto via PEC..."
                  className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingClose(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => void confirmCloseCase()}
                disabled={transitioningId === pendingClose.item.id}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Conferma chiusura
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
