import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileEdit,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Forward,
  GripVertical,
  HardDriveUpload,
  Inbox,
  Keyboard,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  MailOpen,
  MessageCircle,
  PanelBottom,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Paperclip,
  Pencil,
  PenSquare,
  Plus,
  Printer,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  createLabel,
  deleteDraft,
  DiscoveredGroup,
  downloadAttachment,
  downloadAttachmentBytes,
  downloadAttachmentStandardBase64,
  EmailAttachment,
  extractGroupInfoFromMessage,
  findDraftIdByMessageId,
  getThread,
  GmailCategory,
  GmailLabel,
  hasHistoryUpdatesSince,
  isMessageRealGroupThread,
  listLabels,
  listThreads,
  modifyThreadLabels,
  OutgoingAttachment,
  ParsedMessage,
  sendDraft,
  sendEmail,
  ThreadSummary,
  trashThread,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import {
  clearMailCacheForUser,
  deleteCachedFolderPrefix,
  getCachedFolder,
  getCachedThread,
  removeThreadFromCachedFolders,
  setCachedFolder,
  setCachedThread,
  updateCachedThreadFlags,
} from '../lib/mailCache';
import {
  buildImmediateCidMap,
  isAttachmentReferencedInline,
  replaceCidUrlsInHtml,
  resolveMissingCidImages,
  sanitizeEmailHtmlWithImages,
} from '../lib/emailImages';
import { askGeminiAssist, extractCalendarEventFromEmail } from '../lib/geminiClient';
import {
  buildMsgBlob,
  ParsedMsgEmail,
  parseMsgFile,
  sanitizeMsgFilename,
} from '../lib/msgFormat';
import {
  buildEmlBlob,
  parseEmlFile,
  sanitizeEmlFilename,
} from '../lib/emlFormat';
import {
  loadScheduledSends,
  removeScheduledSend,
  ScheduledEmailJob,
} from '../lib/scheduledSend';
import {
  ConversationOrder,
  MailViewMode,
  PaneWidths,
  ReadingPaneLayout,
} from '../lib/userPreferences';
import { createTask, listTaskLists, uploadFileToDrive, WorkspaceContact } from '../lib/workspaceApis';
import {
  AttachmentPreviewModal,
  isPreviewableAttachment,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { ComposeInitialState } from './ComposeModal';
import {
  exportEmailToPdf,
  PrintableEmailDocument,
  printEmailDocument,
  sanitizePdfFilename,
} from '../lib/emailPrint';
import { normalizeEmailKey, ZenoPresenceStatus } from '../lib/presenceService';
import { ContactEditModal, ContactEditTarget } from './ContactEditModal';
import { UserAvatar } from './UserAvatar';

interface MailViewProps {
  isActive?: boolean;
  token: string;
  userEmail: string;
  userName?: string;
  selfPhotoUrl?: string | null;
  contacts: WorkspaceContact[];
  searchQuery: string;
  readingPaneLayout: ReadingPaneLayout;
  onChangeReadingPaneLayout: (layout: ReadingPaneLayout) => void;
  conversationOrder: ConversationOrder;
  onChangeConversationOrder: (order: ConversationOrder) => void;
  mailViewMode: MailViewMode;
  onChangeMailViewMode: (mode: MailViewMode) => void;
  foldersCollapsed?: boolean;
  onToggleFoldersCollapsed?: () => void;
  autoMarkReadDelaySec: number;
  paneWidths: PaneWidths;
  onChangePaneWidths: (patch: Partial<PaneWidths>) => void;
  pinnedGroupEmails: string[];
  onChangePinnedGroupEmails: (emails: string[]) => void;
  onThreadMarkedRead?: () => void;
  onOptimisticUnreadDelta?: (delta: number) => void;
  onOpenCompose: (initial: ComposeInitialState) => void;
  onScheduleFromEmail: (
    summary: string,
    description: string,
    attendees: string,
    extra?: { startDateTime?: string; endDateTime?: string; location?: string }
  ) => void;
  onSendToWhatsApp: (text: string) => void;
  onActiveThreadContextChange?: (ctx: { subject: string; summaryText: string } | null) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  refreshTrigger: number;
  scheduledRefreshTick?: number;
  draftDirtyTick?: number;
  onScheduledChanged?: () => void;
  openThreadRequest?: { threadId: string; nonce: number } | null;
  onContactsChanged?: () => Promise<void> | void;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
}

type SystemFolderKey =
  | 'INBOX'
  | 'DRAFT'
  | 'SENT'
  | 'ARCHIVE'
  | 'SPAM'
  | 'TRASH'
  | 'STARRED';

const SYSTEM_FOLDERS: {
  id: SystemFolderKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'INBOX', label: 'Posta in arrivo', icon: Inbox },
  { id: 'STARRED', label: 'Contrassegnati', icon: Star },
  { id: 'DRAFT', label: 'Bozze', icon: FileEdit },
  { id: 'SENT', label: 'Posta inviata', icon: Send },
  { id: 'ARCHIVE', label: 'Archivio', icon: Archive },
  { id: 'SPAM', label: 'Posta indesiderata', icon: ShieldAlert },
  { id: 'TRASH', label: 'Posta eliminata', icon: Trash2 },
];

const GMAIL_CATEGORIES: { id: GmailCategory; label: string }[] = [
  { id: 'primary', label: 'Principale' },
  { id: 'promotions', label: 'Promozioni' },
  { id: 'social', label: 'Social' },
  { id: 'updates', label: 'Aggiornamenti' },
  { id: 'forums', label: 'Forum' },
];

const GROUP_ALL_ID = '__GROUPS_ALL__';
const GROUP_PREFIX = '__GROUP__:';
const SCHEDULED_FOLDER_ID = '__SCHEDULED__';

function formatOutlookDate(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isSameDay = date.toDateString() === now.toDateString();
  if (isSameDay) {
    return date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'Ieri';
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const MailView: React.FC<MailViewProps> = ({
  isActive = true,
  token,
  userEmail,
  selfPhotoUrl,
  contacts,
  searchQuery,
  readingPaneLayout,
  onChangeReadingPaneLayout,
  conversationOrder,
  onChangeConversationOrder,
  mailViewMode,
  onChangeMailViewMode,
  foldersCollapsed,
  onToggleFoldersCollapsed,
  autoMarkReadDelaySec,
  paneWidths,
  onChangePaneWidths,
  pinnedGroupEmails,
  onChangePinnedGroupEmails,
  onThreadMarkedRead,
  onOptimisticUnreadDelta,
  onOpenCompose,
  onScheduleFromEmail,
  onSendToWhatsApp,
  onActiveThreadContextChange,
  onAuthExpired,
  onNotify,
  refreshTrigger,
  scheduledRefreshTick,
  draftDirtyTick = 0,
  onScheduledChanged,
  openThreadRequest,
  onContactsChanged,
  presenceByEmail,
}) => {
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [activeFolder, setActiveFolder] = useState<string>('INBOX');
  const [activeGmailCategory, setActiveGmailCategory] = useState<GmailCategory>('primary');
  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'attachments'>('all');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [openedMsgEmail, setOpenedMsgEmail] = useState<ParsedMsgEmail | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderFilter, setFolderFilter] = useState('');
  const [showAddGroupInput, setShowAddGroupInput] = useState(false);
  const [newGroupEmail, setNewGroupEmail] = useState('');
  const [discoveredGroupsMap, setDiscoveredGroupsMap] = useState<Record<string, DiscoveredGroup>>({});
  const [contactEditTarget, setContactEditTarget] = useState<ContactEditTarget | null>(null);

  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [savingMsgId, setSavingMsgId] = useState<string | null>(null);
  const [exportingPdfKey, setExportingPdfKey] = useState<string | null>(null);
  const [draftActionKey, setDraftActionKey] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    items: PreviewAttachmentItem[];
    initialIndex: number;
  } | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [scheduledJobs, setScheduledJobs] = useState<ScheduledEmailJob[]>(() =>
    loadScheduledSends(userEmail || 'default')
  );
  const [sendingScheduledId, setSendingScheduledId] = useState<string | null>(null);

  const [autoReadCountdown, setAutoReadCountdown] = useState<number | null>(null);

  const [threadSummary, setThreadSummary] = useState<string | null>(null);
  const [summarizingThread, setSummarizingThread] = useState(false);
  const [draftingGeminiReply, setDraftingGeminiReply] = useState(false);
  const [extractingEvent, setExtractingEvent] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  const [draggingThreadIds, setDraggingThreadIds] = useState<string[]>([]);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);

  // Live draggable pane widths state synced with user preferences
  const [foldersW, setFoldersW] = useState(paneWidths.mailFoldersWidthPx);
  const [listW, setListW] = useState(paneWidths.mailListWidthPx);
  const [bottomHPct, setBottomHPct] = useState(paneWidths.mailBottomHeightPct);
  const [localFoldersCollapsed, setLocalFoldersCollapsed] = useState(false);

  const isFoldersCollapsed = foldersCollapsed ?? localFoldersCollapsed;
  const handleToggleFolders = () => {
    if (onToggleFoldersCollapsed) {
      onToggleFoldersCollapsed();
    } else {
      setLocalFoldersCollapsed((prev) => !prev);
    }
  };

  useEffect(() => {
    setFoldersW(paneWidths.mailFoldersWidthPx);
    setListW(paneWidths.mailListWidthPx);
    setBottomHPct(paneWidths.mailBottomHeightPct);
  }, [paneWidths.mailFoldersWidthPx, paneWidths.mailListWidthPx, paneWidths.mailBottomHeightPct]);

  useEffect(() => {
    setScheduledJobs(loadScheduledSends(userEmail || 'default'));
  }, [userEmail, refreshTrigger, scheduledRefreshTick]);

  const containerRef = useRef<HTMLDivElement>(null);
  const panesContainerRef = useRef<HTMLDivElement>(null);
  const msgOpenInputRef = useRef<HTMLInputElement>(null);
  const draggingKindRef = useRef<'folders' | 'list' | 'bottom' | null>(null);
  const autoReadCancelledRef = useRef<string | null>(null);
  const folderCacheRef = useRef<
    Map<string, { threads: ThreadSummary[]; nextPageToken?: string; historyId?: string; ts: number }>
  >(new Map());
  const threadCacheRef = useRef<Map<string, ThreadSummary>>(new Map());
  const inflightThreadPrefetchRef = useRef<Set<string>>(new Set());
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const selectedThreadIdRef = useRef<string | null>(null);
  const folderAbortRef = useRef<AbortController | null>(null);
  const allGroupsRef = useRef<DiscoveredGroup[]>([]);
  const readingPaneRef = useRef<HTMLElement | null>(null);
  const messageCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingScrollThreadRef = useRef<string | null>(null);
  const [highlightedUnreadMsgIds, setHighlightedUnreadMsgIds] = useState<string[]>([]);
  const [cidMapsByMsgId, setCidMapsByMsgId] = useState<Record<string, Record<string, string>>>({});
  const dragExportUrlsRef = useRef<Set<string>>(new Set());
  const dragExportCacheRef = useRef<
    Map<
      string,
      {
        emlUrl: string;
        emlName: string;
        msgUrl: string;
        msgName: string;
        withAttachments: boolean;
      }
    >
  >(new Map());
  const localDragExportRef = useRef<{
    id: string;
    emlUrl: string;
    emlName: string;
    msgUrl: string;
    msgName: string;
  } | null>(null);
  const preferredDragFormatRef = useRef<'eml' | 'msg'>('eml');

  const registerDragBlobUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    dragExportUrlsRef.current.add(url);
    window.setTimeout(() => {
      if (dragExportUrlsRef.current.has(url)) {
        dragExportUrlsRef.current.delete(url);
        URL.revokeObjectURL(url);
      }
    }, 120_000);
    return url;
  }, []);

  useEffect(() => {
    return () => {
      for (const url of dragExportUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      dragExportUrlsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingKindRef.current) return;
      if (draggingKindRef.current === 'folders' && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const next = Math.min(340, Math.max(170, Math.round(e.clientX - rect.left)));
        setFoldersW(next);
      } else if (draggingKindRef.current === 'list' && panesContainerRef.current) {
        const rect = panesContainerRef.current.getBoundingClientRect();
        const next = Math.min(580, Math.max(280, Math.round(e.clientX - rect.left)));
        setListW(next);
      } else if (draggingKindRef.current === 'bottom' && panesContainerRef.current) {
        const rect = panesContainerRef.current.getBoundingClientRect();
        const pct = Math.min(72, Math.max(25, Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)));
        setBottomHPct(pct);
      }
    };
    const onUp = () => {
      if (!draggingKindRef.current) return;
      const kind = draggingKindRef.current;
      draggingKindRef.current = null;
      document.body.style.cursor = '';
      if (kind === 'folders') onChangePaneWidths({ mailFoldersWidthPx: foldersW });
      if (kind === 'list') onChangePaneWidths({ mailListWidthPx: listW });
      if (kind === 'bottom') onChangePaneWidths({ mailBottomHeightPct: bottomHPct });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [foldersW, listW, bottomHPct, onChangePaneWidths]);

  const loadLabelsAndFolders = useCallback(async () => {
    try {
      const list = await listLabels(token);
      setLabels(list);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    }
  }, [token, onAuthExpired]);

  // Discover groups automatically from loaded messages (ignoring newsletters & direct personal mail)
  useEffect(() => {
    if (threads.length === 0) return;
    setDiscoveredGroupsMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const th of threads) {
        const msgsToScan = th.messages.length > 0 ? th.messages : [th.lastMessage];
        for (const m of msgsToScan) {
          if (!m) continue;
          const info = extractGroupInfoFromMessage(m, {
            userEmail,
            knownGroupEmails: pinnedGroupEmails,
          });
          if (info) {
            const existing = next[info.key];
            if (!existing) {
              next[info.key] = { ...info, messageCount: 1 };
              changed = true;
            }
          }
        }
      }
      return changed ? next : prev;
    });
  }, [threads, userEmail, pinnedGroupEmails]);

  const allGroups = useMemo<DiscoveredGroup[]>(() => {
    const map = new Map<string, DiscoveredGroup>();
    for (const g of Object.values(discoveredGroupsMap)) {
      map.set(g.key, g);
    }
    for (const emailRaw of pinnedGroupEmails) {
      const clean = emailRaw.trim().toLowerCase();
      if (!clean) continue;
      if (!map.has(clean)) {
        const local = clean.split('@')[0].replace(/[._-]+/g, ' ');
        map.set(clean, {
          key: clean,
          name: local.replace(/\b\w/g, (c) => c.toUpperCase()) || clean,
          email: clean,
          query: `to:${clean} OR cc:${clean} OR deliveredto:${clean} OR list:${clean}`,
          messageCount: 0,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [discoveredGroupsMap, pinnedGroupEmails]);

  useEffect(() => {
    allGroupsRef.current = allGroups;
  }, [allGroups]);

  const folderCacheKey = useMemo(
    () => `${activeFolder}|${mailViewMode}|${activeGmailCategory}|${searchQuery.trim()}`,
    [activeFolder, mailViewMode, activeGmailCategory, searchQuery]
  );

  const buildFolderQueryParams = useCallback(
    (
      folder: string,
      mode: MailViewMode,
      category: GmailCategory,
      search: string
    ): { labelIds?: string[]; q: string } => {
      let labelIds: string[] | undefined = undefined;
      const queryParts: string[] = [];

      if (folder === GROUP_ALL_ID) {
        const knownParts = allGroupsRef.current
          .slice(0, 15)
          .map((g) => `(${g.query})`);
        const pinnedPart = pinnedGroupEmails
          .map((e) => `(to:${e} OR cc:${e} OR deliveredto:${e})`);
        const combined = Array.from(new Set([...knownParts, ...pinnedPart]));
        queryParts.push(combined.length > 0 ? `(${combined.join(' OR ')})` : 'list:googlegroups.com');
      } else if (folder.startsWith(GROUP_PREFIX)) {
        const groupKey = folder.slice(GROUP_PREFIX.length);
        const group = allGroupsRef.current.find((g) => g.key === groupKey);
        queryParts.push(
          group ? group.query : `to:${groupKey} OR cc:${groupKey} OR list:${groupKey}`
        );
      } else if (folder === 'ARCHIVE') {
        queryParts.push('-in:inbox -in:spam -in:trash');
      } else {
        labelIds = [folder];
        if (mode === 'gmail' && folder === 'INBOX') {
          queryParts.push(`category:${category}`);
        }
      }

      if (search.trim()) {
        queryParts.push(search.trim());
      }

      return { labelIds, q: queryParts.join(' ') };
    },
    [pinnedGroupEmails]
  );

  const patchThreadFlagsLocally = useCallback(
    (ids: string[], patch: { isUnread?: boolean; isStarred?: boolean }) => {
      const idSet = new Set(ids);
      const apply = (t: ThreadSummary): ThreadSummary =>
        idSet.has(t.id)
          ? {
              ...t,
              isUnread: patch.isUnread ?? t.isUnread,
              isStarred: patch.isStarred ?? t.isStarred,
              messages: t.messages.map((m) => ({
                ...m,
                isUnread: patch.isUnread ?? m.isUnread,
                isStarred: patch.isStarred ?? m.isStarred,
              })),
              lastMessage: {
                ...t.lastMessage,
                isUnread: patch.isUnread ?? t.lastMessage.isUnread,
                isStarred: patch.isStarred ?? t.lastMessage.isStarred,
              },
            }
          : t;

      setThreads((prev) => prev.map(apply));
      setActiveThread((prev) => (prev ? apply(prev) : prev));

      for (const [key, entry] of folderCacheRef.current.entries()) {
        folderCacheRef.current.set(key, {
          ...entry,
          threads: entry.threads.map(apply),
        });
      }
      for (const id of ids) {
        const cachedFull = threadCacheRef.current.get(id);
        if (cachedFull) {
          threadCacheRef.current.set(id, apply(cachedFull));
        }
        void updateCachedThreadFlags(userEmail || 'default', id, patch);
      }
    },
    [userEmail]
  );

  const markThreadReadInCaches = useCallback(
    (targetId: string) => {
      patchThreadFlagsLocally([targetId], { isUnread: false });
    },
    [patchThreadFlagsLocally]
  );

  const prefetchThread = useCallback(
    async (threadId: string) => {
      if (!token || !threadId) return;
      const inMem = threadCacheRef.current.get(threadId);
      if (inMem && inMem.messages.length > 0) return;
      if (inflightThreadPrefetchRef.current.has(threadId)) return;

      inflightThreadPrefetchRef.current.add(threadId);
      try {
        const inDb = await getCachedThread(userEmail || 'default', threadId);
        if (inDb && inDb.messages.length > 0) {
          threadCacheRef.current.set(threadId, inDb);
          return;
        }
        const full = await getThread(token, threadId);
        if (full && full.messages.length > 0) {
          threadCacheRef.current.set(full.id, full);
          void setCachedThread(userEmail || 'default', full);
        }
      } catch {
        // silent prefetch failure
      } finally {
        inflightThreadPrefetchRef.current.delete(threadId);
      }
    },
    [token, userEmail]
  );

  const loadFolderThreads = useCallback(
    async (pageToken?: string, forceNetwork = false) => {
      if (activeFolder === SCHEDULED_FOLDER_ID) {
        folderAbortRef.current?.abort();
        setLoadingList(false);
        setLoadingMore(false);
        return;
      }

      const controller = new AbortController();
      let cachedEntry:
        | { threads: ThreadSummary[]; nextPageToken?: string; historyId?: string; ts: number }
        | undefined;

      if (pageToken) {
        setLoadingMore(true);
      } else {
        folderAbortRef.current?.abort();
        folderAbortRef.current = controller;
        setCheckedIds([]);

        cachedEntry = !forceNetwork ? folderCacheRef.current.get(folderCacheKey) : undefined;
        if (!cachedEntry && !forceNetwork) {
          const fromDb = await getCachedFolder(userEmail || 'default', folderCacheKey);
          if (controller.signal.aborted) return;
          if (fromDb && fromDb.threads.length > 0) {
            cachedEntry = {
              threads: fromDb.threads,
              nextPageToken: fromDb.nextPageToken,
              historyId: fromDb.historyId,
              ts: fromDb.ts,
            };
            folderCacheRef.current.set(folderCacheKey, cachedEntry);
          }
        }

        if (cachedEntry) {
          setThreads(cachedEntry.threads);
          setNextPageToken(cachedEntry.nextPageToken);
          setLoadingList(false);
          // Skip network if fresh in memory (< 30s)
          if (Date.now() - cachedEntry.ts < 30_000) {
            return;
          }
        } else {
          setLoadingList(true);
        }
      }

      try {
        // Incremental history check for INBOX stale-while-revalidate
        if (
          !pageToken &&
          !forceNetwork &&
          cachedEntry?.historyId &&
          activeFolder === 'INBOX' &&
          !searchQuery.trim()
        ) {
          const delta = await hasHistoryUpdatesSince(
            token,
            cachedEntry.historyId,
            controller.signal
          );
          if (controller.signal.aborted) return;
          if (!delta.changed) {
            const refreshedEntry = {
              ...cachedEntry,
              historyId: delta.latestHistoryId || cachedEntry.historyId,
              ts: Date.now(),
            };
            folderCacheRef.current.set(folderCacheKey, refreshedEntry);
            void setCachedFolder(userEmail || 'default', folderCacheKey, refreshedEntry);
            return;
          }
        }

        const { labelIds, q } = buildFolderQueryParams(
          activeFolder,
          mailViewMode,
          activeGmailCategory,
          searchQuery
        );

        const res = await listThreads(token, {
          labelIds,
          q,
          maxResults: 20,
          pageToken,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        const knownGroupEmails = Array.from(
          new Set([
            ...pinnedGroupEmails.map((e) => e.trim().toLowerCase()),
            ...allGroupsRef.current.map((g) => g.email.trim().toLowerCase()),
          ])
        ).filter(Boolean);

        const loadedThreads =
          activeFolder === GROUP_ALL_ID
            ? res.threads.filter((t) =>
                isMessageRealGroupThread(t.lastMessage, { userEmail, knownGroupEmails })
              )
            : res.threads;

        if (pageToken) {
          setThreads((prev) => {
            const existingIds = new Set(prev.map((p) => p.id));
            const combined = [...prev, ...loadedThreads.filter((t) => !existingIds.has(t.id))];
            const nextEntry = {
              threads: combined,
              nextPageToken: res.nextPageToken,
              historyId: res.latestHistoryId || cachedEntry?.historyId,
              ts: Date.now(),
            };
            folderCacheRef.current.set(folderCacheKey, nextEntry);
            void setCachedFolder(userEmail || 'default', folderCacheKey, nextEntry);
            return combined;
          });
        } else {
          setThreads(loadedThreads);
          const nextEntry = {
            threads: loadedThreads,
            nextPageToken: res.nextPageToken,
            historyId: res.latestHistoryId,
            ts: Date.now(),
          };
          folderCacheRef.current.set(folderCacheKey, nextEntry);
          void setCachedFolder(userEmail || 'default', folderCacheKey, nextEntry);
        }
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!cachedEntry) {
          onNotify(err instanceof Error ? err.message : 'Errore caricamento messaggi.', 'error');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingList(false);
          setLoadingMore(false);
        }
      }
    },
    [
      token,
      userEmail,
      activeFolder,
      activeGmailCategory,
      mailViewMode,
      searchQuery,
      folderCacheKey,
      buildFolderQueryParams,
      onAuthExpired,
      onNotify,
    ]
  );

  useEffect(() => {
    loadLabelsAndFolders();
  }, [loadLabelsAndFolders, refreshTrigger]);

  useEffect(() => {
    const force = refreshTrigger > 0;
    if (force) {
      folderCacheRef.current.clear();
      threadCacheRef.current.clear();
    }
    loadFolderThreads(undefined, force);
    return () => {
      folderAbortRef.current?.abort();
    };
  }, [loadFolderThreads, refreshTrigger]);

  // Invalidate Bozze cache whenever Compose auto-saves or discards a draft
  useEffect(() => {
    if (!draftDirtyTick) return;
    for (const key of Array.from(folderCacheRef.current.keys())) {
      if (key.startsWith('DRAFT|')) {
        folderCacheRef.current.delete(key);
      }
    }
    void deleteCachedFolderPrefix(userEmail || 'default', 'DRAFT|');
    if (activeFolder === 'DRAFT') {
      void loadFolderThreads(undefined, true);
    }
  }, [draftDirtyTick, activeFolder, userEmail, loadFolderThreads]);

  // Prefetch unread + top visible thread bodies & key sibling folders in background
  useEffect(() => {
    if (!token || !isActive || loadingList || threads.length === 0) return;

    let cancelled = false;
    const unreadIds = threads.filter((t) => t.isUnread).slice(0, 5).map((t) => t.id);
    const topIds = threads.slice(0, 5).map((t) => t.id);
    const topTargets = Array.from(new Set([...unreadIds, ...topIds])).slice(0, 6);

    const threadTimer = window.setTimeout(() => {
      if (cancelled) return;
      void (async () => {
        for (const id of topTargets) {
          if (cancelled) break;
          await prefetchThread(id);
        }
      })();
    }, 100);

    const siblingTimer =
      activeFolder === 'INBOX' && !searchQuery.trim()
        ? window.setTimeout(() => {
            if (cancelled) return;
            void (async () => {
              const siblings: { folder: string; category: GmailCategory }[] =
                mailViewMode === 'gmail'
                  ? [
                      { folder: 'INBOX', category: 'promotions' },
                      { folder: 'INBOX', category: 'updates' },
                      { folder: 'SENT', category: activeGmailCategory },
                    ]
                  : [
                      { folder: 'SENT', category: activeGmailCategory },
                      { folder: 'DRAFT', category: activeGmailCategory },
                      { folder: 'STARRED', category: activeGmailCategory },
                    ];

              for (const sib of siblings) {
                if (cancelled) break;
                const sibKey = `${sib.folder}|${mailViewMode}|${sib.category}|`;
                const mem = folderCacheRef.current.get(sibKey);
                if (mem && Date.now() - mem.ts < 60_000) continue;
                try {
                  const { labelIds, q } = buildFolderQueryParams(
                    sib.folder,
                    mailViewMode,
                    sib.category,
                    ''
                  );
                  const res = await listThreads(token, { labelIds, q, maxResults: 20 });
                  if (cancelled) break;
                  const entry = {
                    threads: res.threads,
                    nextPageToken: res.nextPageToken,
                    historyId: res.latestHistoryId,
                    ts: Date.now(),
                  };
                  folderCacheRef.current.set(sibKey, entry);
                  void setCachedFolder(userEmail || 'default', sibKey, entry);
                } catch {
                  // silent background prefetch
                }
              }
            })();
          }, 550)
        : null;

    return () => {
      cancelled = true;
      window.clearTimeout(threadTimer);
      if (siblingTimer !== null) window.clearTimeout(siblingTimer);
    };
  }, [
    token,
    userEmail,
    isActive,
    loadingList,
    threads,
    activeFolder,
    mailViewMode,
    activeGmailCategory,
    searchQuery,
    prefetchThread,
    buildFolderQueryParams,
  ]);

  // Resolve inline cid: images as soon as activeThread messages are loaded
  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;

    const immediate: Record<string, Record<string, string>> = {};
    for (const msg of activeThread.messages) {
      const m = buildImmediateCidMap(msg);
      if (Object.keys(m).length > 0) {
        immediate[msg.id] = m;
      }
    }
    if (Object.keys(immediate).length > 0) {
      setCidMapsByMsgId((prev) => ({ ...prev, ...immediate }));
    }

    if (!token) return;
    let cancelled = false;
    void (async () => {
      const resolvedEntries = await Promise.all(
        activeThread.messages.map(async (msg) => {
          const resolved = await resolveMissingCidImages(token, msg);
          return [msg.id, resolved] as const;
        })
      );
      if (cancelled) return;
      setCidMapsByMsgId((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [msgId, map] of resolvedEntries) {
          if (Object.keys(map).length === 0) continue;
          const cur = next[msgId] || {};
          if (Object.keys(map).length !== Object.keys(cur).length) {
            next[msgId] = { ...cur, ...map };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [activeThread, token]);

  // 5-second (configurable) Auto Mark-As-Read Dwell Timer
  useEffect(() => {
    if (
      !isActive ||
      !activeThread ||
      !activeThread.isUnread ||
      autoMarkReadDelaySec < 0 ||
      autoReadCancelledRef.current === activeThread.id
    ) {
      setAutoReadCountdown(null);
      return;
    }

    const targetId = activeThread.id;
    const executeAutoMarkRead = () => {
      markThreadReadInCaches(targetId);
      onOptimisticUnreadDelta?.(-1);
      modifyThreadLabels(token, targetId, [], ['UNREAD'])
        .then(() => {
          onThreadMarkedRead?.();
        })
        .catch(() => {
          patchThreadFlagsLocally([targetId], { isUnread: true });
          onOptimisticUnreadDelta?.(1);
        });
    };

    if (autoMarkReadDelaySec === 0) {
      setAutoReadCountdown(null);
      executeAutoMarkRead();
      return;
    }

    let remaining = autoMarkReadDelaySec;
    setAutoReadCountdown(remaining);

    const intervalId = window.setInterval(() => {
      remaining = Math.max(0, remaining - 1);
      setAutoReadCountdown(remaining > 0 ? remaining : null);
    }, 1000);

    const timerId = window.setTimeout(() => {
      window.clearInterval(intervalId);
      setAutoReadCountdown(null);
      executeAutoMarkRead();
    }, autoMarkReadDelaySec * 1000);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(timerId);
    };
  }, [
    isActive,
    activeThread?.id,
    activeThread?.isUnread,
    autoMarkReadDelaySec,
    token,
    onThreadMarkedRead,
    onOptimisticUnreadDelta,
    markThreadReadInCaches,
    patchThreadFlagsLocally,
  ]);

  const buildInitialExpandedMap = useCallback((thread: ThreadSummary): Record<string, boolean> => {
    const msgs = thread.messages || [];
    if (msgs.length === 0) {
      return thread.lastMessage ? { [thread.lastMessage.id]: true } : {};
    }
    const map: Record<string, boolean> = {};
    let hasUnread = false;
    for (const m of msgs) {
      if (m.isUnread) {
        map[m.id] = true;
        hasUnread = true;
      }
    }
    if (thread.lastMessage) {
      map[thread.lastMessage.id] = true;
    }
    if (!hasUnread && msgs.length === 1) {
      map[msgs[0].id] = true;
    }
    return map;
  }, []);

  const applyLoadedThread = useCallback(
    (thread: ThreadSummary) => {
      setActiveThread(thread);
      setExpandedMessages(buildInitialExpandedMap(thread));
      const unreadIds =
        thread.messages.length > 0
          ? thread.messages.filter((m) => m.isUnread).map((m) => m.id)
          : thread.isUnread && thread.lastMessage
          ? [thread.lastMessage.id]
          : [];
      setHighlightedUnreadMsgIds(unreadIds);
      pendingScrollThreadRef.current = thread.id;
    },
    [buildInitialExpandedMap]
  );

  const handleSelectThread = async (summary: ThreadSummary) => {
    autoReadCancelledRef.current = null;
    setOpenedMsgEmail(null);
    setSelectedThreadId(summary.id);
    selectedThreadIdRef.current = summary.id;
    setThreadSummary(null);

    const cachedFull = threadCacheRef.current.get(summary.id);
    if (cachedFull && cachedFull.messages.length > 0) {
      applyLoadedThread(cachedFull);
      setLoadingThread(false);
      return;
    }

    applyLoadedThread(summary);

    if (summary.messages.length > 0) {
      threadCacheRef.current.set(summary.id, summary);
      void setCachedThread(userEmail || 'default', summary);
      return;
    }

    setLoadingThread(true);
    try {
      const fromDb = await getCachedThread(userEmail || 'default', summary.id);
      if (selectedThreadIdRef.current !== summary.id) return;
      if (fromDb && fromDb.messages.length > 0) {
        threadCacheRef.current.set(fromDb.id, fromDb);
        applyLoadedThread(fromDb);
        setLoadingThread(false);
        return;
      }

      const full = await getThread(token, summary.id);
      threadCacheRef.current.set(full.id, full);
      void setCachedThread(userEmail || 'default', full);
      if (selectedThreadIdRef.current !== summary.id) return;
      applyLoadedThread(full);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      if (selectedThreadIdRef.current === summary.id) {
        setLoadingThread(false);
      }
    }
  };

  useEffect(() => {
    if (!openThreadRequest?.threadId || !token) return;
    const tid = openThreadRequest.threadId;
    let active = true;

    autoReadCancelledRef.current = null;
    setOpenedMsgEmail(null);
    setSelectedThreadId(tid);
    setThreadSummary(null);

    const cachedFull = threadCacheRef.current.get(tid);
    if (cachedFull && cachedFull.messages.length > 0) {
      applyLoadedThread(cachedFull);
      setLoadingThread(false);
      return;
    }

    setLoadingThread(true);
    void (async () => {
      try {
        const full = await getThread(token, tid);
        if (!active) return;
        threadCacheRef.current.set(full.id, full);
        applyLoadedThread(full);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
      } finally {
        if (active) setLoadingThread(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [openThreadRequest?.nonce, openThreadRequest?.threadId, token, onAuthExpired, applyLoadedThread]);

  const handleOpenMsgFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    const isMsg = lower.endsWith('.msg');
    const isEml = lower.endsWith('.eml');
    if (!isMsg && !isEml) {
      onNotify('Seleziona un file email valido (.msg oppure .eml).', 'error');
      return;
    }
    try {
      const parsed = isEml ? await parseEmlFile(file) : await parseMsgFile(file);
      setSelectedThreadId(null);
      setActiveThread(null);
      setOpenedMsgEmail(parsed);
      onNotify(`File "${file.name}" aperto.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Impossibile aprire ${isEml ? '.eml' : '.msg'}: ${err.message}`
          : `Errore apertura file ${isEml ? '.eml' : '.msg'}.`,
        'error'
      );
    }
  };

  const getOrCreateSyncExportEntry = useCallback(
    (
      msg: ParsedMessage,
      atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [],
      withAttachments = false
    ) => {
      const existing = dragExportCacheRef.current.get(msg.id);
      if (existing && (!withAttachments || existing.withAttachments)) {
        return existing;
      }

      const emlName = sanitizeEmlFilename(msg.subject);
      const msgName = sanitizeMsgFilename(msg.subject);
      const emlBlob = buildEmlBlob({
        subject: msg.subject,
        senderName: msg.fromName,
        senderEmail: msg.fromEmail,
        to: msg.to,
        cc: msg.cc,
        deliveryTime: msg.internalDate,
        htmlBody: msg.htmlBody,
        textBody: msg.textBody,
        messageId: msg.messageIdHeader,
        references: msg.referencesHeader,
        attachments: atts,
      });
      const msgBlob = buildMsgBlob({
        subject: msg.subject,
        senderName: msg.fromName,
        senderEmail: msg.fromEmail,
        to: msg.to,
        cc: msg.cc,
        deliveryTime: msg.internalDate,
        htmlBody: msg.htmlBody,
        textBody: msg.textBody,
        attachments: atts,
      });

      const entry = {
        emlUrl: registerDragBlobUrl(emlBlob),
        emlName,
        msgUrl: registerDragBlobUrl(msgBlob),
        msgName,
        withAttachments,
      };
      dragExportCacheRef.current.set(msg.id, entry);
      return entry;
    },
    [registerDragBlobUrl]
  );

  // Pre-build downloadable .EML / .MSG blobs for activeThread so dragging out to Desktop/folder works synchronously
  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;
    let cancelled = false;

    for (const msg of activeThread.messages) {
      getOrCreateSyncExportEntry(msg);
    }

    if (!token) return;
    void (async () => {
      for (const msg of activeThread.messages) {
        if (cancelled) break;
        const existing = dragExportCacheRef.current.get(msg.id);
        if (existing?.withAttachments) continue;
        const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
        for (const att of msg.attachments) {
          if (cancelled) break;
          if (att.size > 12 * 1024 * 1024) continue;
          try {
            const bytes = await downloadAttachmentBytes(token, msg.id, att);
            atts.push({ filename: att.filename, mimeType: att.mimeType, bytes });
          } catch {
            // skip unreadable attachment
          }
        }
        if (cancelled) break;
        getOrCreateSyncExportEntry(msg, atts, true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeThread, token, getOrCreateSyncExportEntry]);

  // Pre-build downloadable .EML / .MSG blobs when a local .msg / .eml file is open
  useEffect(() => {
    if (!openedMsgEmail) {
      localDragExportRef.current = null;
      return;
    }
    let cancelled = false;
    const basePayload = {
      subject: openedMsgEmail.subject,
      senderName: openedMsgEmail.senderName,
      senderEmail: openedMsgEmail.senderEmail,
      to: openedMsgEmail.displayTo,
      cc: openedMsgEmail.displayCc,
      deliveryTime: openedMsgEmail.deliveryTime,
      htmlBody: openedMsgEmail.bodyHtml,
      textBody: openedMsgEmail.bodyText,
    };
    const emlName = sanitizeEmlFilename(openedMsgEmail.subject);
    const msgName = sanitizeMsgFilename(openedMsgEmail.subject);

    localDragExportRef.current = {
      id: openedMsgEmail.id,
      emlUrl: registerDragBlobUrl(buildEmlBlob(basePayload)),
      emlName,
      msgUrl: registerDragBlobUrl(buildMsgBlob(basePayload)),
      msgName,
    };

    if (openedMsgEmail.attachments.length > 0) {
      void (async () => {
        const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
        for (const att of openedMsgEmail.attachments) {
          if (cancelled) break;
          try {
            const blob = att.readBlob();
            const ab = await blob.arrayBuffer();
            atts.push({
              filename: att.filename,
              mimeType: att.mimeType || blob.type || 'application/octet-stream',
              bytes: new Uint8Array(ab),
            });
          } catch {
            // skip unreadable attachment
          }
        }
        if (cancelled) return;
        const fullPayload = { ...basePayload, attachments: atts };
        localDragExportRef.current = {
          id: openedMsgEmail.id,
          emlUrl: registerDragBlobUrl(buildEmlBlob(fullPayload)),
          emlName,
          msgUrl: registerDragBlobUrl(buildMsgBlob(fullPayload)),
          msgName,
        };
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [openedMsgEmail, registerDragBlobUrl]);

  const startDragGmailExport = (
    e: React.DragEvent,
    msg: ParsedMessage,
    format: 'msg' | 'eml'
  ) => {
    preferredDragFormatRef.current = format;
    const entry = getOrCreateSyncExportEntry(msg);
    const url = format === 'msg' ? entry.msgUrl : entry.emlUrl;
    const name = format === 'msg' ? entry.msgName : entry.emlName;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/octet-stream:${name}:${url}`);
  };

  const startDragLocalExport = (
    e: React.DragEvent,
    localEmail: ParsedMsgEmail,
    format: 'msg' | 'eml'
  ) => {
    preferredDragFormatRef.current = format;
    let cached = localDragExportRef.current;
    if (!cached || cached.id !== localEmail.id) {
      const payload = {
        subject: localEmail.subject,
        senderName: localEmail.senderName,
        senderEmail: localEmail.senderEmail,
        to: localEmail.displayTo,
        cc: localEmail.displayCc,
        deliveryTime: localEmail.deliveryTime,
        htmlBody: localEmail.bodyHtml,
        textBody: localEmail.bodyText,
      };
      cached = {
        id: localEmail.id,
        emlUrl: registerDragBlobUrl(buildEmlBlob(payload)),
        emlName: sanitizeEmlFilename(localEmail.subject),
        msgUrl: registerDragBlobUrl(buildMsgBlob(payload)),
        msgName: sanitizeMsgFilename(localEmail.subject),
      };
      localDragExportRef.current = cached;
    }
    const url = format === 'msg' ? cached.msgUrl : cached.emlUrl;
    const name = format === 'msg' ? cached.msgName : cached.emlName;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/octet-stream:${name}:${url}`);
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveGmailMessageAs = async (msg: ParsedMessage, format: 'msg' | 'eml') => {
    if (savingMsgId) return;
    preferredDragFormatRef.current = format;
    setSavingMsgId(`${msg.id}:${format}`);
    try {
      const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of msg.attachments) {
        try {
          const bytes = await downloadAttachmentBytes(token, msg.id, att);
          atts.push({ filename: att.filename, mimeType: att.mimeType, bytes });
        } catch {
          // skip unreadable attachment rather than aborting export
        }
      }
      if (format === 'eml') {
        const blob = buildEmlBlob({
          subject: msg.subject,
          senderName: msg.fromName,
          senderEmail: msg.fromEmail,
          to: msg.to,
          cc: msg.cc,
          deliveryTime: msg.internalDate,
          htmlBody: msg.htmlBody,
          textBody: msg.textBody,
          messageId: msg.messageIdHeader,
          references: msg.referencesHeader,
          attachments: atts,
        });
        triggerBlobDownload(blob, sanitizeEmlFilename(msg.subject));
        onNotify('Messaggio salvato in formato standard (.eml).', 'success');
      } else {
        const blob = buildMsgBlob({
          subject: msg.subject,
          senderName: msg.fromName,
          senderEmail: msg.fromEmail,
          to: msg.to,
          cc: msg.cc,
          deliveryTime: msg.internalDate,
          htmlBody: msg.htmlBody,
          textBody: msg.textBody,
          attachments: atts,
        });
        triggerBlobDownload(blob, sanitizeMsgFilename(msg.subject));
        onNotify('Messaggio salvato in formato Outlook (.msg).', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(`Impossibile esportare il messaggio in .${format}.`, 'error');
    } finally {
      setSavingMsgId(null);
    }
  };

  const handleSaveLocalEmailAs = async (
    localEmail: ParsedMsgEmail,
    format: 'msg' | 'eml'
  ) => {
    preferredDragFormatRef.current = format;
    try {
      const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of localEmail.attachments) {
        try {
          const blob = att.readBlob();
          const ab = await blob.arrayBuffer();
          atts.push({
            filename: att.filename,
            mimeType: att.mimeType || blob.type || 'application/octet-stream',
            bytes: new Uint8Array(ab),
          });
        } catch {
          // ignore unreadable attachment
        }
      }
      const payload = {
        subject: localEmail.subject,
        senderName: localEmail.senderName,
        senderEmail: localEmail.senderEmail,
        to: localEmail.displayTo,
        cc: localEmail.displayCc,
        deliveryTime: localEmail.deliveryTime,
        htmlBody: localEmail.bodyHtml,
        textBody: localEmail.bodyText,
        attachments: atts,
      };
      if (format === 'eml') {
        triggerBlobDownload(buildEmlBlob(payload), sanitizeEmlFilename(localEmail.subject));
        onNotify('Messaggio esportato in formato .EML.', 'success');
      } else {
        triggerBlobDownload(buildMsgBlob(payload), sanitizeMsgFilename(localEmail.subject));
        onNotify('Messaggio esportato in formato .MSG.', 'success');
      }
    } catch {
      onNotify(`Impossibile salvare il messaggio in formato .${format.toUpperCase()}.`, 'error');
    }
  };

  const userLabels = useMemo(
    () => labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name)),
    [labels]
  );

  const filteredUserLabels = useMemo(() => {
    const q = folderFilter.trim().toLowerCase();
    if (!q) return userLabels;
    return userLabels.filter((l) => l.name.toLowerCase().includes(q));
  }, [userLabels, folderFilter]);

  const contactByEmail = useMemo(() => {
    const map = new Map<string, WorkspaceContact>();
    for (const c of contacts) {
      const key = (c.email || '').trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (!existing || (existing.source !== 'personal' && c.source === 'personal')) {
        map.set(key, c);
      }
    }
    return map;
  }, [contacts]);

  const openQuickContactEdit = useCallback(
    (email: string, name?: string) => {
      const cleanEmail = (email || '').trim().toLowerCase();
      const match = cleanEmail ? contactByEmail.get(cleanEmail) || null : null;
      setContactEditTarget({
        contact: match,
        email: (email || '').trim(),
        name: (name || '').trim(),
      });
    },
    [contactByEmail]
  );

  const labelById = useMemo(() => {
    const map = new Map<string, GmailLabel>();
    for (const l of labels) map.set(l.id, l);
    return map;
  }, [labels]);

  const visibleThreads = useMemo(() => {
    return threads.filter((t) => {
      if (filterMode === 'unread') return t.isUnread;
      if (filterMode === 'attachments') return t.hasAttachments;
      return true;
    });
  }, [threads, filterMode]);

  const targetThreadIds = useMemo(() => {
    if (checkedIds.length > 0) return checkedIds;
    if (selectedThreadId) return [selectedThreadId];
    return [];
  }, [checkedIds, selectedThreadId]);

  const activeFolderTitle = useMemo(() => {
    if (activeFolder === SCHEDULED_FOLDER_ID) return 'Invio programmato';
    if (activeFolder === GROUP_ALL_ID) return 'Tutti i Gruppi';
    if (activeFolder.startsWith(GROUP_PREFIX)) {
      const key = activeFolder.slice(GROUP_PREFIX.length);
      return allGroups.find((g) => g.key === key)?.name || key;
    }
    const sys = SYSTEM_FOLDERS.find((f) => f.id === activeFolder);
    if (sys) return sys.label;
    return labelById.get(activeFolder)?.name || activeFolder;
  }, [activeFolder, labelById, allGroups]);

  const refreshAll = async () => {
    folderCacheRef.current.clear();
    if (selectedThreadId) {
      threadCacheRef.current.delete(selectedThreadId);
    }
    await clearMailCacheForUser(userEmail || 'default');
    await Promise.all([loadLabelsAndFolders(), loadFolderThreads(undefined, true)]);
  };

  const applyOptimisticRemoveThreads = (ids: string[]) => {
    const idSet = new Set(ids);
    const prevThreads = threads;
    const prevActive = activeThread;
    const prevSelectedId = selectedThreadId;
    const removedUnread = prevThreads.filter((t) => idSet.has(t.id) && t.isUnread).length;

    const remaining = prevThreads.filter((t) => !idSet.has(t.id));
    setThreads(remaining);
    setCheckedIds((prev) => prev.filter((id) => !idSet.has(id)));

    const cached = folderCacheRef.current.get(folderCacheKey);
    if (cached) {
      folderCacheRef.current.set(folderCacheKey, {
        ...cached,
        threads: cached.threads.filter((t) => !idSet.has(t.id)),
      });
    }
    void removeThreadFromCachedFolders(userEmail || 'default', ids, folderCacheKey);

    if (prevSelectedId && idSet.has(prevSelectedId)) {
      if (remaining.length > 0) {
        const oldIdx = prevThreads.findIndex((t) => t.id === prevSelectedId);
        const nextSummary = remaining[Math.min(Math.max(0, oldIdx), remaining.length - 1)];
        void handleSelectThread(nextSummary);
      } else {
        setSelectedThreadId(null);
        selectedThreadIdRef.current = null;
        setActiveThread(null);
      }
    }

    if (removedUnread > 0 && activeFolder === 'INBOX') {
      onOptimisticUnreadDelta?.(-removedUnread);
    }

    return () => {
      setThreads(prevThreads);
      if (cached) {
        folderCacheRef.current.set(folderCacheKey, cached);
        void setCachedFolder(userEmail || 'default', folderCacheKey, cached);
      }
      if (prevSelectedId) {
        setSelectedThreadId(prevSelectedId);
        selectedThreadIdRef.current = prevSelectedId;
        setActiveThread(prevActive);
      }
      if (removedUnread > 0 && activeFolder === 'INBOX') {
        onOptimisticUnreadDelta?.(removedUnread);
      }
    };
  };

  const invalidateTargetFolderCaches = useCallback(
    (targetFolderId: string) => {
      const prefix = `${targetFolderId}|`;
      for (const key of Array.from(folderCacheRef.current.keys())) {
        if (key.startsWith(prefix)) {
          folderCacheRef.current.delete(key);
        }
      }
      void deleteCachedFolderPrefix(userEmail || 'default', prefix);
    },
    [userEmail]
  );

  const requestTrash = (ids: string[]) => {
    if (ids.length === 0) return;
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('TRASH');
    onNotify(
      ids.length === 1
        ? 'Conversazione spostata nel Cestino.'
        : `${ids.length} conversazioni spostate nel Cestino.`,
      'success'
    );
    void (async () => {
      try {
        await Promise.all(ids.map((id) => trashThread(token, id)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile spostare nel Cestino. Ripristinato.', 'error');
      }
    })();
  };

  const requestArchive = (ids: string[]) => {
    if (ids.length === 0) return;
    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const removeLabels = ['INBOX', ...(activeIsUserLabel ? [activeFolder] : [])];
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('ARCHIVE');
    onNotify(
      ids.length === 1 ? 'Conversazione archiviata.' : `${ids.length} conversazioni archiviate.`,
      'success'
    );
    void (async () => {
      try {
        await Promise.all(ids.map((id) => modifyThreadLabels(token, id, [], removeLabels)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile archiviare su Gmail. Ripristinato.', 'error');
      }
    })();
  };

  const requestSpam = (ids: string[]) => {
    if (ids.length === 0) return;
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('SPAM');
    onNotify('Segnalato come posta indesiderata.', 'success');
    void (async () => {
      try {
        await Promise.all(ids.map((id) => modifyThreadLabels(token, id, ['SPAM'], ['INBOX'])));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile segnalare come Spam. Ripristinato.', 'error');
      }
    })();
  };

  const requestToggleRead = (ids: string[], markAsRead: boolean) => {
    if (ids.length === 0) return;
    if (!markAsRead && selectedThreadId && ids.includes(selectedThreadId)) {
      autoReadCancelledRef.current = selectedThreadId;
    }

    const prevUnreadDelta = threads.reduce((acc, t) => {
      if (!ids.includes(t.id)) return acc;
      if (markAsRead && t.isUnread) return acc - 1;
      if (!markAsRead && !t.isUnread) return acc + 1;
      return acc;
    }, 0);

    patchThreadFlagsLocally(ids, { isUnread: !markAsRead });
    if (prevUnreadDelta !== 0 && activeFolder === 'INBOX') {
      onOptimisticUnreadDelta?.(prevUnreadDelta);
    }
    onNotify(markAsRead ? 'Segnato come già letto.' : 'Segnato come da leggere.', 'success');

    void (async () => {
      try {
        await Promise.all(
          ids.map((id) =>
            modifyThreadLabels(
              token,
              id,
              markAsRead ? [] : ['UNREAD'],
              markAsRead ? ['UNREAD'] : []
            )
          )
        );
        onThreadMarkedRead?.();
      } catch (err) {
        patchThreadFlagsLocally(ids, { isUnread: markAsRead });
        if (prevUnreadDelta !== 0 && activeFolder === 'INBOX') {
          onOptimisticUnreadDelta?.(-prevUnreadDelta);
        }
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile aggiornare lo stato di lettura.', 'error');
      }
    })();
  };

  const requestToggleStar = (thread: ThreadSummary) => {
    const nextStar = !thread.isStarred;
    patchThreadFlagsLocally([thread.id], { isStarred: nextStar });
    void (async () => {
      try {
        await modifyThreadLabels(
          token,
          thread.id,
          nextStar ? ['STARRED'] : [],
          nextStar ? [] : ['STARRED']
        );
      } catch (err) {
        patchThreadFlagsLocally([thread.id], { isStarred: !nextStar });
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile aggiornare il contrassegno.', 'error');
      }
    })();
  };

  const moveThreadsToLabel = (targetLabel: GmailLabel, idsOverride?: string[]) => {
    setShowMoveMenu(false);
    const idsToMove =
      idsOverride && idsOverride.length > 0 ? [...idsOverride] : [...targetThreadIds];
    if (idsToMove.length === 0) return;

    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const shouldRemoveFromCurrent =
      activeFolder === 'INBOX' ||
      activeFolder === 'SPAM' ||
      activeFolder === 'TRASH' ||
      activeIsUserLabel;

    const removeLabels: string[] = [];
    if (activeFolder === 'INBOX') removeLabels.push('INBOX');
    else if (activeFolder === 'SPAM') removeLabels.push('SPAM');
    else if (activeFolder === 'TRASH') removeLabels.push('TRASH');
    else if (activeIsUserLabel) removeLabels.push(activeFolder);

    const rollback = shouldRemoveFromCurrent ? applyOptimisticRemoveThreads(idsToMove) : null;
    invalidateTargetFolderCaches(targetLabel.id);
    onNotify(`Spostato in "${targetLabel.name}".`, 'success');

    void (async () => {
      try {
        await Promise.all(
          idsToMove.map((id) => modifyThreadLabels(token, id, [targetLabel.id], removeLabels))
        );
        onThreadMarkedRead?.();
      } catch (err) {
        rollback?.();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify(`Impossibile spostare in "${targetLabel.name}". Ripristinato.`, 'error');
      }
    })();
  };

  const handleMoveThreadsToInbox = (ids: string[]) => {
    if (ids.length === 0) return;
    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const shouldRemove =
      activeFolder === 'SPAM' || activeFolder === 'TRASH' || activeIsUserLabel;
    const removeLabels = [
      'SPAM',
      'TRASH',
      ...(activeIsUserLabel ? [activeFolder] : []),
    ];
    const rollback = shouldRemove ? applyOptimisticRemoveThreads(ids) : null;
    invalidateTargetFolderCaches('INBOX');
    onNotify('Spostato in Posta in arrivo.', 'success');
    void (async () => {
      try {
        await Promise.all(ids.map((id) => modifyThreadLabels(token, id, ['INBOX'], removeLabels)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback?.();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile spostare in Posta in arrivo.', 'error');
      }
    })();
  };

  const handleDropThreadsToFolder = (targetFolderId: string, ids: string[]) => {
    if (ids.length === 0 || targetFolderId === activeFolder) return;
    if (targetFolderId === 'TRASH') {
      requestTrash(ids);
      return;
    }
    if (targetFolderId === 'SPAM') {
      requestSpam(ids);
      return;
    }
    if (targetFolderId === 'ARCHIVE') {
      requestArchive(ids);
      return;
    }
    if (targetFolderId === 'INBOX') {
      handleMoveThreadsToInbox(ids);
      return;
    }
    if (targetFolderId === 'STARRED') {
      patchThreadFlagsLocally(ids, { isStarred: true });
      invalidateTargetFolderCaches('STARRED');
      onNotify(
        ids.length === 1 ? 'Messaggio contrassegnato.' : `${ids.length} messaggi contrassegnati.`,
        'success'
      );
      void (async () => {
        try {
          await Promise.all(ids.map((id) => modifyThreadLabels(token, id, ['STARRED'], [])));
        } catch (err) {
          patchThreadFlagsLocally(ids, { isStarred: false });
          if (err instanceof WorkspaceAuthError) onAuthExpired();
          else onNotify('Impossibile contrassegnare i messaggi.', 'error');
        }
      })();
      return;
    }
    const lbl = labelById.get(targetFolderId);
    if (lbl) {
      moveThreadsToLabel(lbl, ids);
    }
  };

  const isDroppableFolder = (targetId: string) =>
    targetId !== activeFolder &&
    (targetId === 'INBOX' ||
      targetId === 'STARRED' ||
      targetId === 'ARCHIVE' ||
      targetId === 'SPAM' ||
      targetId === 'TRASH' ||
      labelById.get(targetId)?.type === 'user');

  const getFolderDropProps = (targetId: string) => {
    const droppable = isDroppableFolder(targetId);
    if (!droppable) return {};
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverFolderId !== targetId) setDragOverFolderId(targetId);
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragOverFolderId((curr) => (curr === targetId ? null : curr));
      },
      onDrop: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids')) return;
        e.preventDefault();
        setDragOverFolderId(null);
        const raw = e.dataTransfer.getData('application/x-zeno-thread-ids');
        let ids: string[] = [];
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) ids = parsed.filter((x) => typeof x === 'string');
        } catch {
          ids = draggingThreadIds;
        }
        if (ids.length === 0) ids = draggingThreadIds;
        setDraggingThreadIds([]);
        handleDropThreadsToFolder(targetId, ids);
      },
    };
  };

  const requestCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    try {
      await createLabel(token, clean);
      setNewFolderName('');
      setShowNewFolderInput(false);
      onNotify(`Cartella "${clean}" creata.`, 'success');
      await loadLabelsAndFolders();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare la cartella.', 'error');
    }
  };

  const requestCreateTaskFromEmail = async (msg: ParsedMessage) => {
    try {
      const lists = await listTaskLists(token);
      const defaultListId = lists[0]?.id || '@default';
      await createTask(token, defaultListId, {
        title: msg.subject,
        notes: `Da: ${msg.fromName} <${msg.fromEmail}>\n\n${msg.snippet}`,
      });
      onNotify('Attività creata in Google Tasks.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare attività.', 'error');
    }
  };

  const handleDownloadAttachment = async (messageId: string, att: EmailAttachment) => {
    setDownloadingAttId(att.attachmentId);
    try {
      const blob = await downloadAttachment(token, messageId, att);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify('Impossibile scaricare l’allegato.', 'error');
      }
    } finally {
      setDownloadingAttId(null);
    }
  };

  const requestSaveAttachmentToDrive = async (messageId: string, att: EmailAttachment) => {
    try {
      const blob = await downloadAttachment(token, messageId, att);
      await uploadFileToDrive(token, att.filename, att.mimeType, blob);
      onNotify(`"${att.filename}" salvato su Google Drive.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Salvataggio su Drive non riuscito.', 'error');
    }
  };

  const openGmailAttachmentPreview = (msg: ParsedMessage, clickedAtt: EmailAttachment) => {
    const previewables = msg.attachments.filter((a) =>
      isPreviewableAttachment(a.filename, a.mimeType)
    );
    const items: PreviewAttachmentItem[] = previewables.map((a) => ({
      id: `${msg.id}-${a.attachmentId}`,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      loadBlob: () => downloadAttachment(token, msg.id, a),
    }));
    const idx = previewables.findIndex((a) => a.attachmentId === clickedAtt.attachmentId);
    setPreviewState({
      items,
      initialIndex: Math.max(0, idx),
    });
  };

  const openMsgAttachmentPreview = (msgEmail: ParsedMsgEmail, clickedAttIndex: number) => {
    const previewables = msgEmail.attachments.filter((a) =>
      isPreviewableAttachment(a.filename)
    );
    const items: PreviewAttachmentItem[] = previewables.map((a) => ({
      id: `msg-${msgEmail.filename}-${a.index}`,
      filename: a.filename,
      mimeType: '',
      size: a.size,
      loadBlob: async () => a.readBlob(),
    }));
    const idx = previewables.findIndex((a) => a.index === clickedAttIndex);
    setPreviewState({
      items,
      initialIndex: Math.max(0, idx),
    });
  };

  const handleSendScheduledNow = async (job: ScheduledEmailJob) => {
    if (sendingScheduledId) return;
    setSendingScheduledId(job.id);
    try {
      try {
        await sendDraft(token, job.draftId);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) throw err;
        await sendEmail(token, job.payload);
      }
      const next = removeScheduledSend(userEmail || 'default', job.id);
      setScheduledJobs(next);
      onScheduledChanged?.();
      onNotify(`Email programmata inviata a ${job.to}.`, 'success');
      await refreshAll();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio immediato non riuscito.', 'error');
    } finally {
      setSendingScheduledId(null);
    }
  };

  const handleCancelScheduledJob = async (job: ScheduledEmailJob, removeDraftToo: boolean) => {
    const next = removeScheduledSend(userEmail || 'default', job.id);
    setScheduledJobs(next);
    onScheduledChanged?.();
    if (removeDraftToo && job.draftId) {
      try {
        await deleteDraft(token, job.draftId);
      } catch {
        // ignore if already removed
      }
    }
    onNotify(
      removeDraftToo
        ? 'Invio programmato ed email in bozza eliminati.'
        : 'Programmazione annullata (il messaggio resta salvato in Bozze).',
      'success'
    );
  };

  const escapeHtmlText = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const buildReplyCompose = (
    mode: 'reply' | 'replyAll' | 'forward',
    msg: ParsedMessage,
    initialBodyText?: string
  ) => {
    const safeBodyHtml = msg.htmlBody
      ? sanitizeEmailHtmlWithImages(msg.htmlBody, cidMapsByMsgId[msg.id] || {})
      : `<pre>${escapeHtmlText(msg.textBody || msg.snippet || '')}</pre>`;

    const quotedHeader = `<div style="border-left:2px solid #cbd5e1;padding-left:12px;color:#475569;font-size:13px;">
      <p><strong>Da:</strong> ${escapeHtmlText(msg.fromName)} &lt;${escapeHtmlText(msg.fromEmail)}&gt;<br>
      <strong>Inviato:</strong> ${escapeHtmlText(new Date(msg.internalDate).toLocaleString('it-IT'))}<br>
      <strong>Oggetto:</strong> ${escapeHtmlText(msg.subject)}</p>
      ${safeBodyHtml}
    </div>`;

    if (mode === 'forward') {
      onOpenCompose({
        mode: 'forward',
        to: '',
        subject:
          msg.subject.startsWith('Fwd:') || msg.subject.startsWith('I:')
            ? msg.subject
            : `I: ${msg.subject}`,
        quotedHtml: quotedHeader,
        initialBodyText,
      });
      return;
    }

    const replySubject =
      msg.subject.startsWith('Re:') || msg.subject.startsWith('R:')
        ? msg.subject
        : `Re: ${msg.subject}`;

    let ccList = '';
    if (mode === 'replyAll') {
      const combined = [msg.to, msg.cc]
        .filter(Boolean)
        .join(', ')
        .split(',')
        .map((s) => s.trim())
        .filter(
          (s) =>
            s &&
            !s.toLowerCase().includes(userEmail.toLowerCase()) &&
            !s.toLowerCase().includes(msg.fromEmail.toLowerCase())
        );
      ccList = Array.from(new Set(combined)).join(', ');
    }

    onOpenCompose({
      mode,
      to: msg.fromEmail,
      cc: ccList,
      subject: replySubject,
      quotedHtml: quotedHeader,
      threadId: msg.threadId,
      inReplyTo: msg.messageIdHeader,
      references: [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' '),
      initialBodyText,
    });
  };

  const handleEditDraft = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    setDraftActionKey(`${msg.id}:edit`);
    try {
      const [draftId, cidMap] = await Promise.all([
        findDraftIdByMessageId(token, msg.id, msg.threadId).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return null;
        }),
        resolveMissingCidImages(token, msg).catch(() => cidMapsByMsgId[msg.id] || {}),
      ]);

      const nonInlineAttachments = msg.attachments.filter(
        (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
      );
      const initialAttachments: OutgoingAttachment[] = [];
      for (const att of nonInlineAttachments) {
        try {
          const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
          initialAttachments.push({
            filename: att.filename,
            mimeType: att.mimeType,
            base64Content,
          });
        } catch {
          // skip unreadable attachment rather than blocking draft editing
        }
      }

      const bodyHtml = msg.htmlBody
        ? replaceCidUrlsInHtml(msg.htmlBody, cidMap, false)
        : msg.textBody
        ? `<p>${escapeHtmlText(msg.textBody).replace(/\n/g, '<br>')}</p>`
        : '<p><br></p>';

      onOpenCompose({
        mode: 'draft',
        draftId: draftId || undefined,
        to: msg.to || '',
        cc: msg.cc || '',
        bcc: msg.bcc || '',
        subject: msg.subject === '(Nessun oggetto)' ? '' : msg.subject,
        initialBodyHtml: bodyHtml,
        initialBodyText: msg.textBody || '',
        threadId: msg.threadId,
        inReplyTo: msg.messageIdHeader,
        references: msg.referencesHeader,
        initialAttachments,
      });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile aprire la bozza per la modifica.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const handleSendDraftNow = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    if (!msg.to || !msg.to.trim()) {
      onNotify('Aggiungi almeno un destinatario prima di inviare la bozza.', 'error');
      void handleEditDraft(msg);
      return;
    }

    setDraftActionKey(`${msg.id}:send`);
    const rollback =
      activeFolder === 'DRAFT' ? applyOptimisticRemoveThreads([msg.threadId]) : null;
    try {
      const draftId = await findDraftIdByMessageId(token, msg.id, msg.threadId);
      if (draftId) {
        await sendDraft(token, draftId);
      } else {
        const cidMap = await resolveMissingCidImages(token, msg).catch(
          () => cidMapsByMsgId[msg.id] || {}
        );
        const htmlBody = msg.htmlBody
          ? replaceCidUrlsInHtml(msg.htmlBody, cidMap, false)
          : `<pre>${escapeHtmlText(msg.textBody || msg.snippet || '')}</pre>`;
        const nonInline = msg.attachments.filter(
          (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
        );
        const attachments: OutgoingAttachment[] = [];
        for (const att of nonInline) {
          const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
          attachments.push({
            filename: att.filename,
            mimeType: att.mimeType,
            base64Content,
          });
        }
        await sendEmail(token, {
          to: msg.to,
          cc: msg.cc,
          bcc: msg.bcc,
          subject: msg.subject,
          htmlBody,
          threadId: msg.threadId,
          inReplyTo: msg.messageIdHeader,
          references: msg.referencesHeader,
          attachments,
        });
        await trashThread(token, msg.threadId).catch(() => {});
      }
      folderCacheRef.current.clear();
      threadCacheRef.current.delete(msg.threadId);
      invalidateTargetFolderCaches('DRAFT');
      invalidateTargetFolderCaches('SENT');
      onNotify(`Bozza inviata a ${msg.to}.`, 'success');
      await refreshAll();
    } catch (err) {
      rollback?.();
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio bozza non riuscito.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const handleDeleteDraftNow = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    setDraftActionKey(`${msg.id}:delete`);
    const rollback =
      activeFolder === 'DRAFT' ? applyOptimisticRemoveThreads([msg.threadId]) : null;
    try {
      const draftId = await findDraftIdByMessageId(token, msg.id, msg.threadId);
      if (draftId) {
        await deleteDraft(token, draftId);
      } else {
        await trashThread(token, msg.threadId);
      }
      folderCacheRef.current.clear();
      threadCacheRef.current.delete(msg.threadId);
      invalidateTargetFolderCaches('DRAFT');
      onNotify('Bozza eliminata.', 'success');
    } catch (err) {
      rollback?.();
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile eliminare la bozza.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const serializeThreadForGemini = (thread: ThreadSummary): string => {
    const sorted = [...thread.messages].sort((a, b) => a.internalDate - b.internalDate);
    return sorted
      .map((m, idx) => {
        const plain =
          m.textBody?.trim() ||
          (m.htmlBody ? m.htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '') ||
          m.snippet;
        return `[Messaggio ${idx + 1}] Da: ${m.fromName} <${m.fromEmail}> | Data: ${new Date(
          m.internalDate
        ).toLocaleString('it-IT')}\nOggetto: ${m.subject}\n${plain.slice(0, 3500)}`;
      })
      .join('\n\n---\n\n');
  };

  useEffect(() => {
    if (!onActiveThreadContextChange) return;
    if (!activeThread) {
      onActiveThreadContextChange(null);
      return;
    }
    onActiveThreadContextChange({
      subject: activeThread.lastMessage.subject,
      summaryText: serializeThreadForGemini(activeThread).slice(0, 10_000),
    });
  }, [activeThread, onActiveThreadContextChange]);

  const handleSummarizeWithGemini = async () => {
    if (!activeThread || summarizingThread) return;
    setSummarizingThread(true);
    try {
      const serialized = serializeThreadForGemini(activeThread);
      const text = await askGeminiAssist(token, {
        task: 'summarize_thread',
        prompt: '',
        context: serialized,
      });
      setThreadSummary(text.trim() || 'Nessun riepilogo disponibile.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile riassumere la conversazione.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setSummarizingThread(false);
    }
  };

  const handleGeminiReplyDraft = async () => {
    if (!activeThread || draftingGeminiReply) return;
    setDraftingGeminiReply(true);
    try {
      const serialized = serializeThreadForGemini(activeThread);
      const draft = await askGeminiAssist(token, {
        task: 'draft_email',
        prompt:
          'Prepara una risposta professionale, chiara e cortese indirizzata al mittente dell’ultimo messaggio della conversazione.',
        tone: 'Formale',
        context: serialized,
      });
      buildReplyCompose('reply', activeThread.lastMessage, draft.trim());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile generare la bozza.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setDraftingGeminiReply(false);
    }
  };

  const handleExtractEventWithGemini = async () => {
    if (!activeThread || extractingEvent) return;
    setExtractingEvent(true);
    try {
      const serialized = serializeThreadForGemini(activeThread);
      const extracted = await extractCalendarEventFromEmail(token, serialized);
      const attendeesSet = Array.from(
        new Set(
          [...(extracted.attendees || []), activeThread.lastMessage.fromEmail].filter(
            (e) => e && e.includes('@') && e.toLowerCase() !== userEmail.toLowerCase()
          )
        )
      );
      onScheduleFromEmail(
        extracted.summary || activeThread.lastMessage.subject,
        extracted.description || `Rif. email: ${activeThread.lastMessage.subject}`,
        attendeesSet.join(', '),
        {
          startDateTime: extracted.startDateTime || undefined,
          endDateTime: extracted.endDateTime || undefined,
          location: extracted.location || undefined,
        }
      );
      onNotify('Evento estratto da Gemini e precompilato in Calendar.', 'success');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Impossibile estrarre un evento da questa email.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setExtractingEvent(false);
    }
  };

  const handleAddPinnedGroup = () => {
    const clean = newGroupEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      onNotify('Inserisci un indirizzo email di gruppo valido (es. team@azienda.it).', 'error');
      return;
    }
    if (!pinnedGroupEmails.includes(clean)) {
      onChangePinnedGroupEmails([...pinnedGroupEmails, clean]);
    }
    setActiveFolder(`${GROUP_PREFIX}${clean}`);
    setNewGroupEmail('');
    setShowAddGroupInput(false);
  };

  const activeMessage = activeThread?.lastMessage || null;
  const orderedMessages = useMemo(() => {
    if (!activeThread) return [];
    const copy =
      activeThread.messages.length > 0
        ? [...activeThread.messages]
        : activeThread.lastMessage
        ? [activeThread.lastMessage]
        : [];
    copy.sort((a, b) =>
      conversationOrder === 'newest-first'
        ? b.internalDate - a.internalDate
        : a.internalDate - b.internalDate
    );
    return copy;
  }, [activeThread, conversationOrder]);

  // Smoothly jump straight to the newest unread message when opening a conversation
  useEffect(() => {
    if (!activeThread || pendingScrollThreadRef.current !== activeThread.id) return;
    if (orderedMessages.length === 0) return;

    const firstUnreadMsg =
      orderedMessages.find(
        (m) => m.isUnread || highlightedUnreadMsgIds.includes(m.id)
      ) || null;

    pendingScrollThreadRef.current = null;
    window.requestAnimationFrame(() => {
      if (firstUnreadMsg) {
        const el = messageCardRefs.current.get(firstUnreadMsg.id);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      }
      readingPaneRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [activeThread, orderedMessages, highlightedUnreadMsgIds]);

  const sanitizedMessagesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const msg of orderedMessages) {
      if (msg.htmlBody) {
        map[msg.id] = sanitizeEmailHtmlWithImages(msg.htmlBody, cidMapsByMsgId[msg.id] || {});
      } else {
        map[msg.id] = '';
      }
    }
    return map;
  }, [orderedMessages, cidMapsByMsgId]);

  const resolvePresence = (email?: string): ZenoPresenceStatus | undefined => {
    if (!email || !presenceByEmail) return undefined;
    const key = normalizeEmailKey(email);
    return key ? presenceByEmail[key] : undefined;
  };

  const toPrintableGmailMessage = (msg: ParsedMessage) => ({
    subject: msg.subject,
    fromName: msg.fromName,
    fromEmail: msg.fromEmail,
    to: msg.to,
    cc: msg.cc,
    dateMs: msg.internalDate,
    htmlBody: sanitizedMessagesById[msg.id] || '',
    textBody: msg.textBody || msg.snippet,
    attachments: msg.attachments
      .filter((att) => !isAttachmentReferencedInline(att, msg.htmlBody))
      .map((att) => ({ filename: att.filename, size: att.size })),
  });

  const runPrintDoc = async (docData: PrintableEmailDocument) => {
    try {
      await printEmailDocument(docData);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile avviare la stampa.',
        'error'
      );
    }
  };

  const runPdfExport = async (key: string, docData: PrintableEmailDocument) => {
    if (exportingPdfKey) return;
    setExportingPdfKey(key);
    try {
      const savedName = await exportEmailToPdf(
        docData,
        sanitizePdfFilename(docData.threadSubject)
      );
      onNotify(`PDF esportato: ${savedName}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile generare il file PDF.',
        'error'
      );
    } finally {
      setExportingPdfKey(null);
    }
  };

  const buildLocalPrintableDoc = (local: ParsedMsgEmail): PrintableEmailDocument => ({
    threadSubject: local.subject,
    messages: [
      {
        subject: local.subject,
        fromName: local.senderName,
        fromEmail: local.senderEmail,
        to: local.displayTo,
        dateMs: local.deliveryTime,
        htmlBody: local.bodyHtml ? sanitizeEmailHtmlWithImages(local.bodyHtml) : '',
        textBody: local.bodyText,
        attachments: local.attachments.map((att) => ({ filename: att.filename })),
      },
    ],
  });

  const activeAnyUnread =
    checkedIds.length > 0
      ? threads.some((t) => checkedIds.includes(t.id) && t.isUnread)
      : activeThread?.isUnread ?? false;

  const shortcutsActionRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutsActionRef.current = (e: KeyboardEvent) => {
    if (!isActive) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName || '';
    const isTyping =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(target?.isContentEditable);

    if (e.key === 'Escape') {
      if (shortcutsHelpOpen) {
        e.preventDefault();
        setShortcutsHelpOpen(false);
      }
      return;
    }

    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
    if (previewState !== null) return;

    const key = e.key.toLowerCase();

    if (e.key === '?') {
      e.preventDefault();
      setShortcutsHelpOpen((v) => !v);
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      const input = document.querySelector<HTMLInputElement>('header input[type="text"]');
      input?.focus();
      input?.select();
      return;
    }
    if (key === 'n' || key === 'c') {
      e.preventDefault();
      onOpenCompose({ mode: 'new', to: '', subject: '' });
      return;
    }
    if (activeFolder === SCHEDULED_FOLDER_ID) return;

    if (key === 'j' || e.key === 'ArrowDown') {
      if (visibleThreads.length === 0) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === selectedThreadId);
      const nextIdx = idx < 0 ? 0 : Math.min(visibleThreads.length - 1, idx + 1);
      void handleSelectThread(visibleThreads[nextIdx]);
      return;
    }
    if (key === 'k' || e.key === 'ArrowUp') {
      if (visibleThreads.length === 0) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === selectedThreadId);
      const prevIdx = idx <= 0 ? 0 : idx - 1;
      void handleSelectThread(visibleThreads[prevIdx]);
      return;
    }
    if (key === 'r' && activeMessage) {
      e.preventDefault();
      buildReplyCompose('reply', activeMessage);
      return;
    }
    if (key === 'a' && activeMessage) {
      e.preventDefault();
      buildReplyCompose('replyAll', activeMessage);
      return;
    }
    if (key === 'f' && activeMessage) {
      e.preventDefault();
      buildReplyCompose('forward', activeMessage);
      return;
    }
    if (key === 'e' && targetThreadIds.length > 0) {
      e.preventDefault();
      requestArchive(targetThreadIds);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && targetThreadIds.length > 0) {
      e.preventDefault();
      requestTrash(targetThreadIds);
      return;
    }
    if (key === 'u' && targetThreadIds.length > 0) {
      e.preventDefault();
      requestToggleRead(targetThreadIds, activeAnyUnread);
      return;
    }
    if (key === 's' && activeThread) {
      e.preventDefault();
      requestToggleStar(activeThread);
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => shortcutsActionRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const layoutVars = {
    '--zeno-mail-folders-w': `${foldersW}px`,
    '--zeno-mail-list-w': `${listW}px`,
    '--zeno-mail-bottom-h': `${bottomHPct}%`,
  } as React.CSSProperties;

  return (
    <div
      ref={containerRef}
      style={layoutVars}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]"
    >
      {/* Outlook Contextual Ribbon */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleFolders}
            aria-label={isFoldersCollapsed ? 'Mostra colonna cartelle' : 'Nascondi colonna cartelle'}
            aria-pressed={!isFoldersCollapsed}
            title={isFoldersCollapsed ? 'Mostra colonna cartelle' : 'Nascondi colonna cartelle'}
            className="mr-0.5 hidden shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white md:inline-flex"
          >
            {isFoldersCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              onOpenCompose({
                mode: 'new',
                to: '',
                subject: '',
              })
            }
            className="mr-1.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0]"
          >
            <PenSquare className="h-3.5 w-3.5" />
            Nuova email
          </button>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-800" />

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestTrash(targetThreadIds)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Elimina"
          >
            <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
            <span className="hidden sm:inline">Elimina</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestArchive(targetThreadIds)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Archivia"
          >
            <Archive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">Archivia</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestSpam(targetThreadIds)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Segna come posta indesiderata"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span className="hidden lg:inline">Indesiderata</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestToggleRead(targetThreadIds, activeAnyUnread)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {activeAnyUnread ? (
              <MailOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <Mail className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            )}
            <span className="hidden md:inline">
              {activeAnyUnread ? 'Segna come letto' : 'Segna da leggere'}
            </span>
          </button>

          {/* Move To Dropdown */}
          <div className="relative">
            <button
              type="button"
              disabled={targetThreadIds.length === 0}
              onClick={() => setShowMoveMenu((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FolderInput className="h-3.5 w-3.5 text-slate-500" />
              <span className="hidden md:inline">Sposta in</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            {showMoveMenu && (
              <div className="zeno-scroll absolute left-0 top-9 z-30 max-h-72 w-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800">
                {userLabels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">Nessuna cartella personalizzata</p>
                ) : (
                  userLabels.map((lbl) => (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => moveThreadsToLabel(lbl)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Folder className="h-3.5 w-3.5 text-slate-400" />
                      <span className="truncate">{lbl.name}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="hidden h-5 w-px bg-slate-200 dark:bg-slate-800 sm:block" />

          <button
            type="button"
            disabled={!activeMessage}
            onClick={() => activeMessage && buildReplyCompose('reply', activeMessage)}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 sm:inline-flex"
          >
            <Reply className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Rispondi
          </button>

          <button
            type="button"
            disabled={!activeMessage}
            onClick={() => activeMessage && buildReplyCompose('replyAll', activeMessage)}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 lg:inline-flex"
          >
            <ReplyAll className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Rispondi a tutti
          </button>

          <button
            type="button"
            disabled={!activeMessage}
            onClick={() => activeMessage && buildReplyCompose('forward', activeMessage)}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 lg:inline-flex"
          >
            <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Inoltra
          </button>

          <div className="hidden h-5 w-px bg-slate-200 dark:bg-slate-800 xl:block" />

          <button
            type="button"
            onClick={() => msgOpenInputRef.current?.click()}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 sm:inline-flex"
            title="Apri e leggi un file email .msg o .eml dal PC"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>Apri .MSG/.EML</span>
          </button>
          <input
            ref={msgOpenInputRef}
            type="file"
            accept=".msg,.eml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleOpenMsgFile(f);
              if (msgOpenInputRef.current) msgOpenInputRef.current.value = '';
            }}
          />
        </div>

        {/* Right Ribbon Controls: View Mode (Classic vs Gmail), Reading Pane Layout & Refresh */}
        <div className="flex items-center gap-2">
          <div
            className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
            title="Scegli visualizzazione Classica (cartelle) o Gmail (categorie)"
          >
            <button
              type="button"
              onClick={() => onChangeMailViewMode('classic')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                mailViewMode === 'classic'
                  ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <List className="h-3 w-3" />
              <span>Classica</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeMailViewMode('gmail');
                if (activeFolder !== 'INBOX') setActiveFolder('INBOX');
              }}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                mailViewMode === 'gmail'
                  ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              <span>Gmail</span>
            </button>
          </div>

          <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800 md:flex">
            {[
              { id: 'right' as const, icon: PanelRight, title: 'Riquadro a destra' },
              { id: 'bottom' as const, icon: PanelBottom, title: 'Riquadro in basso' },
              { id: 'hidden' as const, icon: EyeOff, title: 'Nascondi riquadro' },
            ].map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.title}
                  onClick={() => onChangeReadingPaneLayout(opt.id)}
                  className={`rounded p-1 transition-colors ${
                    readingPaneLayout === opt.id
                      ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShortcutsHelpOpen((v) => !v)}
            className={`hidden shrink-0 items-center justify-center rounded-lg border p-1.5 transition-colors md:inline-flex ${
              shortcutsHelpOpen
                ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
            title="Scorciatoie da tastiera (?)"
            aria-label="Scorciatoie da tastiera"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={refreshAll}
            disabled={loadingList}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="Invia e ricevi (Aggiorna)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Aggiorna</span>
          </button>
        </div>
      </div>

      {/* Main 3-Pane Outlook Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Pane 1: Folders Tree + Gruppi */}
        {!isFoldersCollapsed && (
        <aside className="zeno-scroll hidden h-full min-h-0 shrink-0 overflow-y-auto overscroll-contain border-r border-slate-200 bg-[#F8FAFC] p-2.5 pb-12 dark:border-slate-800 dark:bg-slate-900/80 md:block md:w-[var(--zeno-mail-folders-w)]">
          <div className="mb-3">
            <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Preferiti
            </p>
            <div className="mt-0.5 space-y-0.5">
              {(['INBOX', 'SENT', 'DRAFT'] as SystemFolderKey[]).map((fId) => {
                const f = SYSTEM_FOLDERS.find((item) => item.id === fId)!;
                const Icon = f.icon;
                const unread =
                  labelById.get(f.id)?.threadsUnread || labelById.get(f.id)?.messagesUnread || 0;
                const active = activeFolder === f.id;
                const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(f.id);
                const isDropHover = dragOverFolderId === f.id;
                return (
                  <button
                    key={`fav-${f.id}`}
                    type="button"
                    onClick={() => setActiveFolder(f.id)}
                    {...getFolderDropProps(f.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      isDropHover
                        ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                        : active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                        : isDropTarget
                        ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                        : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{f.label}</span>
                    </span>
                    {unread > 0 && (
                      <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                        {unread}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mb-3">
            <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Cartelle
            </p>
            <div className="mt-0.5 space-y-0.5">
              {SYSTEM_FOLDERS.map((f) => {
                const Icon = f.icon;
                const unread = labelById.get(f.id)?.threadsUnread || 0;
                const active = activeFolder === f.id;
                const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(f.id);
                const isDropHover = dragOverFolderId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFolder(f.id)}
                    {...getFolderDropProps(f.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      isDropHover
                        ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                        : active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                        : isDropTarget
                        ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                        : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{f.label}</span>
                    </span>
                    {unread > 0 && (
                      <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                        {unread}
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setActiveFolder(SCHEDULED_FOLDER_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === SCHEDULED_FOLDER_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span className="truncate">Programmate</span>
                </span>
                {scheduledJobs.length > 0 && (
                  <span className="ml-2 font-mono text-[11px] font-semibold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                    {scheduledJobs.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Gruppi / Mailing list aziendali */}
          <div className="mb-3">
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Gruppi
              </p>
              <button
                type="button"
                onClick={() => setShowAddGroupInput((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Aggiungi email di un gruppo"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showAddGroupInput && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <input
                  type="email"
                  value={newGroupEmail}
                  onChange={(e) => setNewGroupEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPinnedGroup();
                    }
                  }}
                  placeholder="gruppo@azienda.it"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddPinnedGroup}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white"
                >
                  Ok
                </button>
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              <button
                type="button"
                onClick={() => setActiveFolder(GROUP_ALL_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === GROUP_ALL_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Users className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="truncate">Tutti i Gruppi</span>
                </span>
                {allGroups.length > 0 && (
                  <span className="ml-2 font-mono text-[10px] text-slate-400 tabular-nums">
                    {allGroups.length}
                  </span>
                )}
              </button>

              {allGroups.map((grp) => {
                const targetId = `${GROUP_PREFIX}${grp.key}`;
                const active = activeFolder === targetId;
                const isPinned = pinnedGroupEmails.includes(grp.key);
                return (
                  <div key={grp.key} className="group/item flex items-center">
                    <button
                      type="button"
                      onClick={() => setActiveFolder(targetId)}
                      title={grp.email || grp.name}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        active
                          ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                          : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Users className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="truncate">{grp.name}</span>
                    </button>
                    {isPinned && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangePinnedGroupEmails(
                            pinnedGroupEmails.filter((e) => e !== grp.key)
                          )
                        }
                        title="Rimuovi gruppo salvato"
                        className="hidden rounded p-1 text-slate-400 hover:text-red-500 group-hover/item:inline-flex"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Etichette
              </p>
              <button
                type="button"
                onClick={() => setShowNewFolderInput((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Nuova cartella"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewFolderInput && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nome cartella..."
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={requestCreateFolder}
                  disabled={!newFolderName.trim()}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Ok
                </button>
              </div>
            )}

            {userLabels.length > 6 && (
              <div className="relative mb-1.5 mt-1 px-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  placeholder="Filtra cartelle..."
                  aria-label="Filtra cartelle"
                  className="w-full rounded-md border border-slate-200 bg-white py-1 pl-7 pr-6 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {folderFilter && (
                  <button
                    type="button"
                    onClick={() => setFolderFilter('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    title="Pulisci filtro"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              {filteredUserLabels.length === 0 && folderFilter.trim() ? (
                <p className="px-2.5 py-2 text-[11px] text-slate-400">
                  Nessuna cartella per "{folderFilter.trim()}"
                </p>
              ) : (
                filteredUserLabels.map((lbl) => {
                  const active = activeFolder === lbl.id;
                  const unread = lbl.threadsUnread || 0;
                  const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(lbl.id);
                  const isDropHover = dragOverFolderId === lbl.id;
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => setActiveFolder(lbl.id)}
                      {...getFolderDropProps(lbl.id)}
                      title={`${lbl.name} — trascina un'email qui per spostarla`}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                        isDropHover
                          ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                          : active
                          ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                          : isDropTarget
                          ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                          : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{lbl.name}</span>
                      </span>
                      {unread > 0 && (
                        <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                          {unread}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>
        )}

        {/* Resizer between Folders & Message List */}
        {!isFoldersCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          title="Trascina per ridimensionare la barra cartelle"
          onMouseDown={() => {
            draggingKindRef.current = 'folders';
            document.body.style.cursor = 'col-resize';
          }}
          className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40 md:block"
        />
        )}

        {/* Pane 2 + Pane 3 Container */}
        <div
          ref={panesContainerRef}
          className={`flex min-h-0 flex-1 overflow-hidden ${
            readingPaneLayout === 'bottom' ? 'flex-col' : 'flex-row'
          }`}
        >
          {/* Pane 2: Message List */}
          <section
            className={`flex flex-col overflow-hidden bg-white dark:bg-slate-900 ${
              readingPaneLayout === 'hidden'
                ? 'w-full'
                : readingPaneLayout === 'bottom'
                ? 'h-[var(--zeno-mail-bottom-h)] w-full shrink-0 border-b border-slate-200 dark:border-slate-800'
                : selectedThreadId || openedMsgEmail
                ? 'hidden w-full border-r border-slate-200 dark:border-slate-800 lg:flex lg:w-[var(--zeno-mail-list-w)] lg:shrink-0'
                : 'w-full border-r border-slate-200 dark:border-slate-800 lg:w-[var(--zeno-mail-list-w)] lg:shrink-0'
            }`}
          >
            {/* List Header */}
            <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={
                    visibleThreads.length > 0 && checkedIds.length === visibleThreads.length
                  }
                  onChange={(e) =>
                    setCheckedIds(e.target.checked ? visibleThreads.map((t) => t.id) : [])
                  }
                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  title="Seleziona tutti"
                />
                {!isFoldersCollapsed && (
                  <h2 className="hidden truncate font-display text-sm font-bold text-slate-900 dark:text-white md:block">
                    {activeFolderTitle}
                  </h2>
                )}
                <select
                  value={activeFolder}
                  onChange={(e) => setActiveFolder(e.target.value)}
                  aria-label="Seleziona cartella"
                  className={`rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white ${
                    isFoldersCollapsed ? '' : 'md:hidden'
                  }`}
                >
                  {SYSTEM_FOLDERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                  <option value={SCHEDULED_FOLDER_ID}>
                    Programmate ({scheduledJobs.length})
                  </option>
                  <option value={GROUP_ALL_ID}>Gruppi — Tutti</option>
                  {allGroups.map((g) => (
                    <option key={g.key} value={`${GROUP_PREFIX}${g.key}`}>
                      Gruppo: {g.name}
                    </option>
                  ))}
                  {userLabels.map((lbl) => (
                    <option key={lbl.id} value={lbl.id}>
                      {lbl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                {[
                  { id: 'all' as const, label: 'Tutti' },
                  { id: 'unread' as const, label: 'Da leggere' },
                  { id: 'attachments' as const, label: 'Allegati' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterMode(f.id)}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      filterMode === f.id
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Gmail Categories Tabs (shown when MailViewMode === 'gmail' on INBOX) */}
            {mailViewMode === 'gmail' && activeFolder === 'INBOX' && (
              <div className="zeno-scroll flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/50">
                {GMAIL_CATEGORIES.map((cat) => {
                  const active = activeGmailCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveGmailCategory(cat.id)}
                      className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                          : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Thread List or Scheduled Queue */}
            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {activeFolder === SCHEDULED_FOLDER_ID ? (
                scheduledJobs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Clock className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                    <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Nessun invio programmato
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      Quando clicchi su <strong>Programma</strong> in Nuova email, i messaggi in attesa compaiono qui.
                    </p>
                  </div>
                ) : (
                  scheduledJobs.map((job) => (
                    <div
                      key={job.id}
                      className="space-y-2 bg-white px-4 py-3.5 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            A: {job.to}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                            {job.subject}
                          </p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                          <Clock className="h-3 w-3" />
                          {new Date(job.scheduledAt).toLocaleString('it-IT', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={sendingScheduledId === job.id}
                          onClick={() => handleSendScheduledNow(job)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                        >
                          {sendingScheduledId === job.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          Invia ora
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelScheduledJob(job, false)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Sposta in Bozze
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelScheduledJob(job, true)}
                          className="rounded-md px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          Elimina
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : loadingList && visibleThreads.length === 0 ? (
                <div className="space-y-2 p-3">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                    />
                  ))}
                </div>
              ) : visibleThreads.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <Inbox className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                  <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Nessun messaggio in {activeFolderTitle}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {searchQuery
                      ? 'Prova a modificare i criteri di ricerca.'
                      : 'La cartella è vuota al momento.'}
                  </p>
                </div>
              ) : (
                <>
                  {visibleThreads.map((t) => {
                    const last = t.lastMessage;
                    const isSelected = selectedThreadId === t.id && !openedMsgEmail;
                    const isChecked = checkedIds.includes(t.id);
                    const isDraggingRow = draggingThreadIds.includes(t.id);

                    return (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={(e) => {
                          const dragIds = checkedIds.includes(t.id) ? [...checkedIds] : [t.id];
                          setDraggingThreadIds(dragIds);
                          e.dataTransfer.effectAllowed = 'copyMove';
                          e.dataTransfer.setData(
                            'application/x-zeno-thread-ids',
                            JSON.stringify(dragIds)
                          );
                          const fullThread = threadCacheRef.current.get(t.id);
                          const exportMsg = fullThread?.lastMessage || t.lastMessage;
                          const entry = getOrCreateSyncExportEntry(exportMsg);
                          const fmt = preferredDragFormatRef.current;
                          const exportUrl = fmt === 'msg' ? entry.msgUrl : entry.emlUrl;
                          const exportName = fmt === 'msg' ? entry.msgName : entry.emlName;
                          e.dataTransfer.setData(
                            'DownloadURL',
                            `application/octet-stream:${exportName}:${exportUrl}`
                          );
                        }}
                        onDragEnd={() => {
                          setDraggingThreadIds([]);
                          setDragOverFolderId(null);
                        }}
                        onClick={() => handleSelectThread(t)}
                        onMouseEnter={() => {
                          if (hoverPrefetchTimerRef.current) {
                            window.clearTimeout(hoverPrefetchTimerRef.current);
                          }
                          hoverPrefetchTimerRef.current = window.setTimeout(() => {
                            void prefetchThread(t.id);
                          }, 80);
                        }}
                        onMouseLeave={() => {
                          if (hoverPrefetchTimerRef.current) {
                            window.clearTimeout(hoverPrefetchTimerRef.current);
                            hoverPrefetchTimerRef.current = null;
                          }
                        }}
                        title="Trascina su una cartella per spostare, oppure fuori su Desktop/cartella per salvare il file email"
                        className={`group relative flex cursor-pointer items-start gap-2.5 border-l-4 px-3.5 py-3 transition-colors ${
                          isDraggingRow ? 'opacity-60 ' : ''
                        }${
                          isSelected
                            ? 'border-l-[#0F6CBD] bg-sky-100/70 dark:border-l-[#479EF5] dark:bg-sky-950/60'
                            : t.isUnread
                            ? 'border-l-[#0F6CBD] bg-sky-50/75 hover:bg-sky-100/60 dark:border-l-[#479EF5] dark:bg-sky-950/25 dark:hover:bg-sky-950/40'
                            : 'border-l-transparent bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex shrink-0 flex-col items-center gap-2 pt-0.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              setCheckedIds((prev) =>
                                e.target.checked
                                  ? [...prev, t.id]
                                  : prev.filter((id) => id !== t.id)
                              );
                            }}
                            className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                          />
                          {t.isUnread && (
                            <span
                              className="h-2.5 w-2.5 rounded-full bg-[#0F6CBD] ring-2 ring-sky-200 dark:bg-[#479EF5] dark:ring-sky-900"
                              title="Nuova email non letta"
                            />
                          )}
                        </div>

                        <UserAvatar
                          name={last.fromName}
                          email={last.fromEmail}
                          contacts={contacts}
                          selfEmail={userEmail}
                          selfPhotoUrl={selfPhotoUrl}
                          presenceStatus={resolvePresence(last.fromEmail)}
                          size="md"
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {t.isUnread && (
                                <span className="shrink-0 rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-[#479EF5] dark:text-slate-950">
                                  Nuova
                                </span>
                              )}
                              <p
                                className={`truncate text-xs ${
                                  t.isUnread
                                    ? 'font-bold text-slate-950 dark:text-white'
                                    : 'font-medium text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {last.fromName}
                                {t.messageCount > 1 && (
                                  <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-400 tabular-nums">
                                    ({t.messageCount})
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {t.hasAttachments && (
                                <Paperclip className="h-3 w-3 text-slate-400" />
                              )}
                              <span
                                className={`font-mono text-[11px] tabular-nums ${
                                  t.isUnread
                                    ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                                    : 'text-slate-400'
                                }`}
                              >
                                {formatOutlookDate(last.internalDate)}
                              </span>
                            </div>
                          </div>

                          <p
                            className={`mt-0.5 truncate text-xs ${
                              t.isUnread
                                ? 'font-bold text-slate-950 dark:text-white'
                                : 'font-normal text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {last.subject}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {t.snippet}
                          </p>
                        </div>

                        {/* Quick hover star */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            requestToggleStar(t);
                          }}
                          className={`shrink-0 rounded p-1 transition-opacity ${
                            t.isStarred
                              ? 'text-amber-500 opacity-100'
                              : 'text-slate-400 opacity-0 hover:text-amber-500 group-hover:opacity-100'
                          }`}
                          title={t.isStarred ? 'Rimuovi contrassegno' : 'Contrassegna'}
                        >
                          <Star className={`h-3.5 w-3.5 ${t.isStarred ? 'fill-amber-400' : ''}`} />
                        </button>
                      </div>
                    );
                  })}

                  {nextPageToken && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => loadFolderThreads(nextPageToken)}
                        disabled={loadingMore}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {loadingMore ? 'Caricamento...' : 'Carica altri messaggi'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* Resizer between List and Reading Pane */}
          {readingPaneLayout === 'right' && (
            <div
              role="separator"
              aria-orientation="vertical"
              title="Trascina per ridimensionare elenco messaggi"
              onMouseDown={() => {
                draggingKindRef.current = 'list';
                document.body.style.cursor = 'col-resize';
              }}
              className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40 lg:block"
            />
          )}
          {readingPaneLayout === 'bottom' && (
            <div
              role="separator"
              aria-orientation="horizontal"
              title="Trascina per ridimensionare l’altezza dei riquadri"
              onMouseDown={() => {
                draggingKindRef.current = 'bottom';
                document.body.style.cursor = 'row-resize';
              }}
              className="h-1.5 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40"
            />
          )}

          {/* Pane 3: Reading Pane */}
          {readingPaneLayout !== 'hidden' && (
            <section
              ref={readingPaneRef}
              className={`zeno-scroll flex-1 overflow-y-auto bg-[#F5F7FA] dark:bg-[#0B1120] ${
                selectedThreadId || openedMsgEmail ? 'block' : 'hidden lg:block'
              }`}
            >
              {openedMsgEmail ? (
                <div className="mx-auto max-w-4xl p-4 sm:p-6">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                      {openedMsgEmail.filename.toLowerCase().endsWith('.eml')
                        ? 'File email locale (.EML)'
                        : 'File Outlook locale (.MSG)'}
                      : {openedMsgEmail.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenedMsgEmail(null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                      Chiudi file
                    </button>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                      <div className="flex min-w-0 items-start gap-3">
                        <UserAvatar
                          name={openedMsgEmail.senderName}
                          email={openedMsgEmail.senderEmail}
                          contacts={contacts}
                          presenceStatus={resolvePresence(openedMsgEmail.senderEmail)}
                          size="lg"
                        />
                        <div className="min-w-0">
                          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                            {openedMsgEmail.subject}
                          </h1>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <span>
                              <strong>{openedMsgEmail.senderName}</strong>{' '}
                              {openedMsgEmail.senderEmail &&
                              openedMsgEmail.senderEmail.toLowerCase() !==
                                openedMsgEmail.senderName.toLowerCase()
                                ? `<${openedMsgEmail.senderEmail}>`
                                : ''}
                            </span>
                            {openedMsgEmail.senderEmail && (
                              <button
                                type="button"
                                onClick={() =>
                                  openQuickContactEdit(
                                    openedMsgEmail.senderEmail,
                                    openedMsgEmail.senderName
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                                title="Modifica o salva questo contatto in Google Contacts"
                              >
                                <Pencil className="h-3 w-3" />
                                {contactByEmail.get(openedMsgEmail.senderEmail.toLowerCase())?.source ===
                                'personal'
                                  ? 'Modifica contatto'
                                  : 'Salva contatto'}
                              </button>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            A: {openedMsgEmail.displayTo || '—'} ·{' '}
                            {new Date(openedMsgEmail.deliveryTime).toLocaleString('it-IT')}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void runPrintDoc(buildLocalPrintableDoc(openedMsgEmail))}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Stampa questa email"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Stampa
                        </button>
                        <button
                          type="button"
                          disabled={exportingPdfKey !== null}
                          onClick={() =>
                            void runPdfExport('local-msg', buildLocalPrintableDoc(openedMsgEmail))
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Esporta e scarica questa email in formato PDF"
                        >
                          {exportingPdfKey === 'local-msg' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                          )}
                          Stampa PDF
                        </button>
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => startDragLocalExport(e, openedMsgEmail, 'msg')}
                          onClick={() => handleSaveLocalEmailAs(openedMsgEmail, 'msg')}
                          className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 active:cursor-grabbing dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .MSG"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Salva .MSG
                        </button>
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => startDragLocalExport(e, openedMsgEmail, 'eml')}
                          onClick={() => handleSaveLocalEmailAs(openedMsgEmail, 'eml')}
                          className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 active:cursor-grabbing dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .EML"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Salva .EML
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCompose({
                              mode: 'forward',
                              to: '',
                              subject: `I: ${openedMsgEmail.subject}`,
                              quotedHtml:
                                openedMsgEmail.bodyHtml ||
                                `<pre>${escapeHtmlText(openedMsgEmail.bodyText)}</pre>`,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                        >
                          <Forward className="h-3.5 w-3.5" />
                          Inoltra via Gmail
                        </button>
                      </div>
                    </div>

                    {openedMsgEmail.attachments.length > 0 && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {openedMsgEmail.attachments.map((att) => {
                          const canPreview = isPreviewableAttachment(att.filename);
                          return (
                            <div
                              key={att.index}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (canPreview) {
                                    openMsgAttachmentPreview(openedMsgEmail, att.index);
                                  } else {
                                    const blob = att.readBlob();
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = att.filename;
                                    document.body.appendChild(a);
                                    a.click();
                                    a.remove();
                                    URL.revokeObjectURL(url);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                                title={canPreview ? 'Anteprima in Zeno' : 'Scarica allegato'}
                              >
                                <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span className="max-w-[180px] truncate">{att.filename}</span>
                              </button>
                              {canPreview && (
                                <button
                                  type="button"
                                  onClick={() => openMsgAttachmentPreview(openedMsgEmail, att.index)}
                                  className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                  title="Anteprima in Zeno"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const blob = att.readBlob();
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = att.filename;
                                  document.body.appendChild(a);
                                  a.click();
                                  a.remove();
                                  URL.revokeObjectURL(url);
                                }}
                                className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                title="Scarica allegato"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div
                      data-email-paper="1"
                      className="mt-4 rounded-lg bg-white p-3 text-slate-900"
                    >
                      {openedMsgEmail.bodyHtml ? (
                        <div
                          className="email-html-body"
                          dangerouslySetInnerHTML={{
                            __html: sanitizeEmailHtmlWithImages(openedMsgEmail.bodyHtml),
                          }}
                        />
                      ) : (
                        <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                          {openedMsgEmail.bodyText || '(Messaggio senza contenuto)'}
                        </pre>
                      )}
                    </div>
                  </div>
                </div>
              ) : !activeThread ? (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                    <MailOpen className="h-7 w-7" />
                  </div>
                  <p className="mt-4 font-display text-base font-semibold text-slate-700 dark:text-slate-200">
                    Seleziona un elemento da leggere
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                    Fai clic su un messaggio nell’elenco per visualizzare l’intera conversazione,
                    scaricare gli allegati, esportare in .MSG o .EML oppure rispondere.
                  </p>
                </div>
              ) : (
                <div className="mx-auto max-w-4xl p-4 sm:p-6">
                  {/* Mobile back button */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(null);
                      setActiveThread(null);
                    }}
                    className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-[#0F6CBD] lg:hidden"
                  >
                    ← Torna alla lista
                  </button>

                  {/* Subject Header & Cross-Workspace Actions */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h1 className="font-display text-lg font-bold leading-snug text-slate-900 dark:text-white">
                          {activeThread.lastMessage.subject}
                        </h1>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{activeThread.messageCount} messaggi nella conversazione</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {activeThread.isUnread
                              ? autoReadCountdown !== null
                                ? `Da leggere (letto tra ${autoReadCountdown}s)`
                                : 'Da leggere'
                              : 'Già letto'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(() => {
                          const headerDraftMsg =
                            activeThread.messages.find((m) => m.isDraft) ||
                            (activeThread.lastMessage.isDraft || activeFolder === 'DRAFT'
                              ? activeThread.lastMessage
                              : null);
                          if (!headerDraftMsg) return null;
                          return (
                            <>
                              <button
                                type="button"
                                disabled={draftActionKey !== null}
                                onClick={() => handleSendDraftNow(headerDraftMsg)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0c5aa0] disabled:opacity-50"
                                title="Invia questa bozza ora"
                              >
                                <Send className="h-3.5 w-3.5" />
                                Invia
                              </button>
                              <button
                                type="button"
                                disabled={draftActionKey !== null}
                                onClick={() => void handleEditDraft(headerDraftMsg)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F6CBD] bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]"
                                title="Modifica questa bozza"
                              >
                                {draftActionKey === `${headerDraftMsg.id}:edit` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <PenSquare className="h-3.5 w-3.5" />
                                )}
                                Modifica
                              </button>
                            </>
                          );
                        })()}
                        <button
                          type="button"
                          disabled={summarizingThread}
                          onClick={handleSummarizeWithGemini}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                          title="Riassumi questa conversazione con Gemini"
                        >
                          {summarizingThread ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          Riassumi con Gemini
                        </button>
                        {activeThread.messages.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              onChangeConversationOrder(
                                conversationOrder === 'newest-first'
                                  ? 'oldest-first'
                                  : 'newest-first'
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            title="Cambia l'ordine cronologico dei messaggi nella conversazione"
                          >
                            <ArrowUpDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                            {conversationOrder === 'newest-first'
                              ? 'Ultimo in cima'
                              : 'Ultimo in fondo'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void runPrintDoc({
                              threadSubject: activeThread.lastMessage.subject,
                              messages: orderedMessages.map(toPrintableGmailMessage),
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Stampa questa conversazione email"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Stampa
                        </button>
                        <button
                          type="button"
                          disabled={exportingPdfKey !== null}
                          onClick={() =>
                            void runPdfExport(`thread:${activeThread.id}`, {
                              threadSubject: activeThread.lastMessage.subject,
                              messages: orderedMessages.map(toPrintableGmailMessage),
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Esporta e scarica questa email in formato PDF"
                        >
                          {exportingPdfKey === `thread:${activeThread.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                          )}
                          Stampa PDF
                        </button>
                        <button
                          type="button"
                          draggable
                          disabled={savingMsgId !== null}
                          onDragStart={(e) =>
                            startDragGmailExport(e, activeThread.lastMessage, 'msg')
                          }
                          onClick={() => handleSaveGmailMessageAs(activeThread.lastMessage, 'msg')}
                          className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 active:cursor-grabbing disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Clicca per scaricare oppure trascina fuori sul Desktop per salvare in .MSG"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          {savingMsgId === `${activeThread.lastMessage.id}:msg` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          )}
                          Salva .MSG
                        </button>
                        <button
                          type="button"
                          draggable
                          disabled={savingMsgId !== null}
                          onDragStart={(e) =>
                            startDragGmailExport(e, activeThread.lastMessage, 'eml')
                          }
                          onClick={() => handleSaveGmailMessageAs(activeThread.lastMessage, 'eml')}
                          className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 active:cursor-grabbing disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Clicca per scaricare oppure trascina fuori sul Desktop per salvare in .EML"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          {savingMsgId === `${activeThread.lastMessage.id}:eml` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          )}
                          Salva .EML
                        </button>
                        <button
                          type="button"
                          onClick={() => requestCreateTaskFromEmail(activeThread.lastMessage)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Trasforma questa email in attività Google Tasks"
                        >
                          <CheckSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Crea attività
                        </button>
                        <button
                          type="button"
                          disabled={extractingEvent}
                          onClick={handleExtractEventWithGemini}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                          title="Estrai data, titolo e partecipanti con Gemini per Google Calendar"
                        >
                          {extractingEvent ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CalendarPlus className="h-3.5 w-3.5" />
                          )}
                          Estrai evento
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onScheduleFromEmail(
                              activeThread.lastMessage.subject,
                              `Rif. email da ${activeThread.lastMessage.fromName}: ${activeThread.lastMessage.snippet}`,
                              activeThread.lastMessage.fromEmail
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Pianifica riunione in Google Calendar con il mittente"
                        >
                          <CalendarPlus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Riunione
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSendToWhatsApp(
                              `Rif. email "${activeThread.lastMessage.subject}" da ${activeThread.lastMessage.fromName}:\n${activeThread.lastMessage.snippet}`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Invia riepilogo su WhatsApp"
                        >
                          <MessageCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          WhatsApp
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Gemini Thread Summary Card */}
                  {(summarizingThread || threadSummary) && (
                    <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-900/60 dark:bg-sky-950/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                          <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                          <span>Riepilogo Gemini</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {threadSummary && (
                            <>
                              <button
                                type="button"
                                disabled={draftingGeminiReply}
                                onClick={handleGeminiReplyDraft}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                              >
                                {draftingGeminiReply ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Reply className="h-3 w-3" />
                                )}
                                Bozza risposta con Gemini
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(threadSummary);
                                    setSummaryCopied(true);
                                    setTimeout(() => setSummaryCopied(false), 1800);
                                  } catch {
                                    onNotify('Copia non riuscita.', 'error');
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                {summaryCopied ? (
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
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setThreadSummary(null)}
                            className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            title="Chiudi riepilogo"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {summarizingThread ? (
                        <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
                          Analisi della conversazione in corso...
                        </div>
                      ) : (
                        <div className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200 sm:text-sm">
                          {threadSummary}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Conversation Messages */}
                  <div className="mt-4 space-y-3">
                    {loadingThread && activeThread.messages.length === 0 && (
                      <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2 text-xs font-medium text-[#0F6CBD] dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-[#479EF5]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Caricamento contenuto completo del messaggio...</span>
                      </div>
                    )}
                    {orderedMessages.map((msg) => {
                      const isExpanded = expandedMessages[msg.id] ?? true;
                      const isHighlightedUnread =
                        msg.isUnread || highlightedUnreadMsgIds.includes(msg.id);
                      const sanitizedHtml = sanitizedMessagesById[msg.id] || '';
                      const visibleAttachments = msg.attachments.filter(
                        (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
                      );

                      return (
                        <div
                          key={msg.id}
                          ref={(node) => {
                            if (node) messageCardRefs.current.set(msg.id, node);
                            else messageCardRefs.current.delete(msg.id);
                          }}
                          className={`overflow-hidden rounded-xl border bg-white transition-colors dark:bg-slate-900 ${
                            isHighlightedUnread
                              ? 'border-l-4 border-sky-300 border-l-[#0F6CBD] ring-1 ring-sky-200/80 dark:border-sky-800 dark:border-l-[#479EF5] dark:ring-sky-900/60'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {/* Message Header */}
                          <div
                            onClick={() =>
                              setExpandedMessages((prev) => ({
                                ...prev,
                                [msg.id]: !isExpanded,
                              }))
                            }
                            className={`flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 transition-colors ${
                              isHighlightedUnread
                                ? 'bg-sky-50/65 hover:bg-sky-50 dark:bg-sky-950/30 dark:hover:bg-sky-950/45'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <UserAvatar
                                name={msg.fromName}
                                email={msg.fromEmail}
                                contacts={contacts}
                                selfEmail={userEmail}
                                selfPhotoUrl={selfPhotoUrl}
                                presenceStatus={resolvePresence(msg.fromEmail)}
                                size="lg"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isHighlightedUnread && (
                                    <span className="rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-[#479EF5] dark:text-slate-950">
                                      Nuova email
                                    </span>
                                  )}
                                  <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                    {msg.fromName}
                                  </span>
                                  {msg.fromEmail &&
                                    msg.fromEmail.toLowerCase() !== msg.fromName.toLowerCase() && (
                                      <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                                        &lt;{msg.fromEmail}&gt;
                                      </span>
                                    )}
                                  {msg.fromEmail &&
                                    (() => {
                                      const matched = contactByEmail.get(
                                        msg.fromEmail.trim().toLowerCase()
                                      );
                                      const isPersonal = matched?.source === 'personal';
                                      return (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            openQuickContactEdit(msg.fromEmail, msg.fromName);
                                          }}
                                          title={
                                            isPersonal
                                              ? 'Modifica scheda contatto in 1 click'
                                              : 'Salva o modifica contatto in Google Contacts'
                                          }
                                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#0F6CBD] transition-colors hover:border-[#0F6CBD]/40 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5] dark:hover:bg-slate-700"
                                        >
                                          {isPersonal ? (
                                            <Pencil className="h-3 w-3" />
                                          ) : (
                                            <UserPlus className="h-3 w-3" />
                                          )}
                                          <span>
                                            {isPersonal ? 'Modifica contatto' : 'Salva contatto'}
                                          </span>
                                        </button>
                                      );
                                    })()}
                                </div>
                                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                                  A: {msg.to || 'me'}
                                  {msg.cc ? ` · Cc: ${msg.cc}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`font-mono text-xs tabular-nums ${
                                  isHighlightedUnread
                                    ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {new Date(msg.internalDate).toLocaleString('it-IT', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-slate-400" />
                              ) : (
                                <ChevronRight className="h-4 w-4 text-slate-400" />
                              )}
                            </div>
                          </div>

                          {/* Message Body + Top Action Bar + Attachments */}
                          {isExpanded && (
                            <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
                              {/* Top Reply / Reply All / Forward & Message Actions */}
                              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                                <div className="flex flex-wrap items-center gap-2">
                                  {(msg.isDraft ||
                                    (activeFolder === 'DRAFT' &&
                                      orderedMessages.length === 1)) && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={draftActionKey !== null}
                                        onClick={() => handleSendDraftNow(msg)}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                                      >
                                        <Send className="h-3.5 w-3.5" />
                                        Invia
                                      </button>
                                      <button
                                        type="button"
                                        disabled={draftActionKey !== null}
                                        onClick={() => void handleEditDraft(msg)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F6CBD] bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-50 dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]"
                                      >
                                        {draftActionKey === `${msg.id}:edit` ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <PenSquare className="h-3.5 w-3.5" />
                                        )}
                                        Modifica
                                      </button>
                                      <button
                                        type="button"
                                        disabled={draftActionKey !== null}
                                        onClick={() => handleDeleteDraftNow(msg)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        Elimina bozza
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('reply', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#0c5aa0]"
                                  >
                                    <Reply className="h-3.5 w-3.5" />
                                    Rispondi
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('replyAll', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <ReplyAll className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                                    Rispondi a tutti
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('forward', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                                    Inoltra
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runPrintDoc({
                                        threadSubject: msg.subject,
                                        messages: [toPrintableGmailMessage(msg)],
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                    title="Stampa questo singolo messaggio"
                                  >
                                    <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                                    Stampa
                                  </button>
                                  <button
                                    type="button"
                                    disabled={exportingPdfKey !== null}
                                    onClick={() =>
                                      void runPdfExport(`msg:${msg.id}`, {
                                        threadSubject: msg.subject,
                                        messages: [toPrintableGmailMessage(msg)],
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                    title="Esporta questo messaggio in PDF"
                                  >
                                    {exportingPdfKey === `msg:${msg.id}` ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                                    ) : (
                                      <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                                    )}
                                    Stampa PDF
                                  </button>
                                  <button
                                    type="button"
                                    draggable
                                    disabled={savingMsgId !== null}
                                    onDragStart={(e) => startDragGmailExport(e, msg, 'msg')}
                                    onClick={() => handleSaveGmailMessageAs(msg, 'msg')}
                                    title="Clicca per scaricare oppure trascina sul Desktop per salvare in .MSG"
                                    className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 active:cursor-grabbing disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <GripVertical className="h-3 w-3 opacity-45" />
                                    <FileDown className="h-3.5 w-3.5" />
                                    .MSG
                                  </button>
                                  <button
                                    type="button"
                                    draggable
                                    disabled={savingMsgId !== null}
                                    onDragStart={(e) => startDragGmailExport(e, msg, 'eml')}
                                    onClick={() => handleSaveGmailMessageAs(msg, 'eml')}
                                    title="Clicca per scaricare oppure trascina sul Desktop per salvare in .EML"
                                    className="inline-flex cursor-grab items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 active:cursor-grabbing disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <GripVertical className="h-3 w-3 opacity-45" />
                                    <FileDown className="h-3.5 w-3.5" />
                                    .EML
                                  </button>
                                </div>
                              </div>

                              {visibleAttachments.length > 0 && (
                                <div className="mb-4 flex flex-wrap gap-2">
                                  {visibleAttachments.map((att) => {
                                    const canPreview = isPreviewableAttachment(
                                      att.filename,
                                      att.mimeType
                                    );
                                    return (
                                      <div
                                        key={att.attachmentId}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                                      >
                                        <button
                                          type="button"
                                          onClick={() =>
                                            canPreview
                                              ? openGmailAttachmentPreview(msg, att)
                                              : handleDownloadAttachment(msg.id, att)
                                          }
                                          className="inline-flex items-center gap-1.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                                          title={
                                            canPreview
                                              ? 'Anteprima PDF/immagine in Zeno'
                                              : 'Scarica allegato'
                                          }
                                        >
                                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                          <span className="max-w-[180px] truncate">
                                            {att.filename}
                                          </span>
                                        </button>
                                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                          {formatBytes(att.size)}
                                        </span>
                                        {canPreview && (
                                          <button
                                            type="button"
                                            onClick={() => openGmailAttachmentPreview(msg, att)}
                                            className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                            title="Anteprima diretta in Zeno"
                                          >
                                            <Eye className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={downloadingAttId === att.attachmentId}
                                          onClick={() => handleDownloadAttachment(msg.id, att)}
                                          className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:text-[#479EF5]"
                                          title="Scarica allegato"
                                        >
                                          <Download className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => requestSaveAttachmentToDrive(msg.id, att)}
                                          className="rounded p-1 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400"
                                          title="Salva allegato su Google Drive"
                                        >
                                          <HardDriveUpload className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* White paper container preserves HTML email contrast in both light & dark modes */}
                              <div
                                data-email-paper="1"
                                className="rounded-lg bg-white p-3 text-slate-900"
                              >
                                {sanitizedHtml ? (
                                  <div
                                    className="email-html-body"
                                    dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                                  />
                                ) : (
                                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                                    {msg.textBody || msg.snippet}
                                  </pre>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {previewState && (
        <AttachmentPreviewModal
          items={previewState.items}
          initialIndex={previewState.initialIndex}
          onClose={() => setPreviewState(null)}
          onError={(msg) => onNotify(msg, 'error')}
        />
      )}

      {shortcutsHelpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShortcutsHelpOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Scorciatoie da tastiera (Mail)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsHelpOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 text-xs">
              {[
                { keys: '↑ / ↓ oppure K / J', desc: 'Messaggio precedente / successivo' },
                { keys: 'N oppure C', desc: 'Nuova email' },
                { keys: 'R / A / F', desc: 'Rispondi / Rispondi a tutti / Inoltra' },
                { keys: 'E', desc: 'Archivia email selezionata' },
                { keys: 'Canc / Backspace', desc: 'Sposta nel Cestino' },
                { keys: 'U', desc: 'Segna come letta / da leggere' },
                { keys: 'S', desc: 'Aggiungi / rimuovi Contrassegno' },
                { keys: '/', desc: 'Vai alla barra di ricerca' },
                { keys: '?', desc: 'Apri o chiudi questa guida' },
              ].map((row) => (
                <div
                  key={row.keys}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950"
                >
                  <span className="text-slate-700 dark:text-slate-300">{row.desc}</span>
                  <kbd className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      <ContactEditModal
        open={contactEditTarget !== null}
        token={token}
        target={contactEditTarget}
        onClose={() => setContactEditTarget(null)}
        onSaved={async () => {
          await onContactsChanged?.();
        }}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />
    </div>
  );
};
