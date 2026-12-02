import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Archive,
  ArrowUpDown,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileEdit,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Forward,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Send,
  ShieldAlert,
  Star,
  Trash2,
  CalendarPlus,
  PanelRight,
  PanelBottom,
  EyeOff,
  HardDriveUpload,
  MessageCircle,
  Sparkles,
  Loader2,
  Copy,
  Check,
  X,
} from 'lucide-react';
import {
  createLabel,
  downloadAttachment,
  EmailAttachment,
  getThread,
  GmailLabel,
  listLabels,
  listThreads,
  modifyThreadLabels,
  ParsedMessage,
  ThreadSummary,
  trashThread,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { askGeminiAssist, extractCalendarEventFromEmail } from '../lib/geminiClient';
import { createTask, listTaskLists, uploadFileToDrive } from '../lib/workspaceApis';
import { ComposeInitialState } from './ComposeModal';
import { ConfirmDialog } from './ConfirmDialog';
import {
  ConversationOrder,
  PreviewLinesCount,
  ReadingPaneLayout,
} from './SettingsModal';

interface MailViewProps {
  token: string;
  userEmail: string;
  searchQuery: string;
  readingPaneLayout: ReadingPaneLayout;
  onChangeReadingPaneLayout: (layout: ReadingPaneLayout) => void;
  conversationOrder: ConversationOrder;
  onChangeConversationOrder: (order: ConversationOrder) => void;
  previewLines?: PreviewLinesCount;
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
}

type SystemFolderKey =
  | 'INBOX'
  | 'DRAFT'
  | 'SENT'
  | 'ARCHIVE'
  | 'SPAM'
  | 'TRASH'
  | 'STARRED';

interface PendingMailMutation {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  variant: 'primary' | 'danger';
  execute: () => Promise<void>;
}

interface AttachmentPreviewState {
  filename: string;
  mimeType: string;
  kind: 'pdf' | 'docx' | 'image';
  objectUrl?: string;
  docxParagraphs?: string[];
  messageId: string;
  attachment: EmailAttachment;
}

interface FolderCacheEntry {
  threads: ThreadSummary[];
  nextPageToken?: string;
  fetchedAt: number;
}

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

const PREVIEW_CLAMP_CLASS: Record<PreviewLinesCount, string> = {
  1: 'line-clamp-1',
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
};

const CACHE_STALE_MS = 20_000;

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

function getPreviewKind(att: EmailAttachment): 'pdf' | 'docx' | 'image' | null {
  const name = att.filename.toLowerCase();
  const mime = (att.mimeType || '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    name.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(name)) {
    return 'image';
  }
  return null;
}

async function extractDocxParagraphs(blob: Blob): Promise<string[]> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;

    const compression = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const fileNameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);

    const fileNameBytes = bytes.slice(offset + 30, offset + 30 + fileNameLen);
    const entryName = new TextDecoder('utf-8').decode(fileNameBytes);
    const dataStart = offset + 30 + fileNameLen + extraLen;
    const dataEnd = dataStart + compressedSize;

    if (entryName === 'word/document.xml' && dataEnd <= bytes.length) {
      const compressedData = bytes.slice(dataStart, dataEnd);
      let xmlText = '';

      if (compression === 0) {
        xmlText = new TextDecoder('utf-8').decode(compressedData);
      } else if (compression === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(compressedData);
        writer.close();
        const decompressedBuf = await new Response(ds.readable).arrayBuffer();
        xmlText = new TextDecoder('utf-8').decode(decompressedBuf);
      }

      if (xmlText) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
        const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));
        const lines = paragraphs
          .map((p) =>
            Array.from(p.getElementsByTagName('w:t'))
              .map((t) => t.textContent || '')
              .join('')
              .trim()
          )
          .filter(Boolean);
        return lines;
      }
      break;
    }

    if (compressedSize === 0 && fileNameLen === 0) break;
    offset = dataEnd;
  }

  return [];
}

function sanitizeEmailHtml(
  rawHtml: string,
  inlineUrls: Record<string, string>
): string {
  const clean = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|mailto|tel|data|blob|cid):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
    ADD_ATTR: ['target', 'rel', 'src', 'alt', 'width', 'height', 'style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
  });

  const doc = new DOMParser().parseFromString(clean, 'text/html');
  const images = Array.from(doc.querySelectorAll('img'));
  for (const img of images) {
    const src = img.getAttribute('src') || '';
    if (src.toLowerCase().startsWith('cid:')) {
      const cidKey = src.slice(4).replace(/^<|>$/g, '').trim().toLowerCase();
      const cidNoDomain = cidKey.split('@')[0];
      const matchedUrl = inlineUrls[cidKey] || inlineUrls[cidNoDomain];
      if (matchedUrl) {
        img.setAttribute('src', matchedUrl);
      }
    }
    img.setAttribute('loading', 'eager');
    img.setAttribute('referrerpolicy', 'no-referrer');
    const existingStyle = img.getAttribute('style') || '';
    img.setAttribute(
      'style',
      `${existingStyle};max-width:100%;height:auto;display:inline-block;`
    );
  }

  return doc.body.innerHTML;
}

function getExtendedPreviewText(t: ThreadSummary): string {
  const raw = t.lastMessage.textBody?.trim() || t.snippet || '';
  return raw.replace(/\s+/g, ' ').trim();
}

export const MailView: React.FC<MailViewProps> = ({
  token,
  userEmail,
  searchQuery,
  readingPaneLayout,
  onChangeReadingPaneLayout,
  conversationOrder,
  onChangeConversationOrder,
  previewLines = 2,
  onOpenCompose,
  onScheduleFromEmail,
  onSendToWhatsApp,
  onActiveThreadContextChange,
  onAuthExpired,
  onNotify,
  refreshTrigger,
}) => {
  const folderCacheRef = useRef>(new Map());
  const threadDetailCacheRef = useRef>(new Map());
  const listRequestSeqRef = useRef(0);
  const labelsFetchedAtRef = useRef(0);
  const inlineImageUrlsRef = useRef<Record<string, string>>({});

  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [activeFolder, setActiveFolder] = useState<string>('INBOX');
  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'attachments'>('all');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [previewingAttId, setPreviewingAttId] = useState<string | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentPreviewState | null>(null);
  const [inlineImageUrls, setInlineImageUrls] = useState<Record<string, string>>({});

  const [threadSummary, setThreadSummary] = useState<string | null>(null);
  const [summarizingThread, setSummarizingThread] = useState(false);
  const [draftingGeminiReply, setDraftingGeminiReply] = useState(false);
  const [extractingEvent, setExtractingEvent] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  const [pendingMutation, setPendingMutation] = useState<PendingMailMutation | null>(null);
  const [mutating, setMutating] = useState(false);

  inlineImageUrlsRef.current = inlineImageUrls;

  useEffect(() => {
    folderCacheRef.current?.clear();
    threadDetailCacheRef.current?.clear();
    labelsFetchedAtRef.current = 0;
  }, [token]);

  useEffect(() => {
    return () => {
      Object.values(inlineImageUrlsRef.current || {}).forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const getFolderCacheKey = useCallback(
    (folder: string, q: string) => `${folder}::${q.trim()}`,
    []
  );

  const loadLabelsAndFolders = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && labelsFetchedAtRef.current > 0 && now - labelsFetchedAtRef.current < 30_000) {
        return;
      }
      try {
        const list = await listLabels(token);
        labelsFetchedAtRef.current = Date.now();
        setLabels(list);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
      }
    },
    [token, onAuthExpired]
  );

  const loadFolderThreads = useCallback(
    async (options?: { pageToken?: string; forceRefresh?: boolean }) => {
      const pageToken = options?.pageToken;
      const forceRefresh = Boolean(options?.forceRefresh);
      const cacheKey = getFolderCacheKey(activeFolder, searchQuery);
      const cached = !pageToken ? folderCacheRef.current?.get(cacheKey) : undefined;
      const hasFreshCache =
        Boolean(cached) &&
        !forceRefresh &&
        Date.now() - (cached?.fetchedAt || 0) < CACHE_STALE_MS;

      const reqSeq = ++listRequestSeqRef.current;

      if (pageToken) {
        setLoadingMore(true);
      } else if (cached) {
        setThreads(cached.threads);
        setNextPageToken(cached.nextPageToken);
        setCheckedIds([]);
        setLoadingList(false);
        if (hasFreshCache) {
          return;
        }
      } else {
        setCheckedIds([]);
        setLoadingList(true);
      }

      try {
        let labelIds: string[] | undefined = undefined;
        const queryParts: string[] = [];

        if (activeFolder === 'ARCHIVE') {
          queryParts.push('-in:inbox -in:spam -in:trash');
        } else {
          labelIds = [activeFolder];
        }

        if (searchQuery.trim()) {
          queryParts.push(searchQuery.trim());
        }

        const res = await listThreads(token, {
          labelIds,
          q: queryParts.join(' '),
          maxResults: 25,
          pageToken,
        });

        if (reqSeq !== listRequestSeqRef.current) return;

        if (pageToken) {
          setThreads((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const merged = [...prev, ...res.threads.filter((item) => !seen.has(item.id))];
            folderCacheRef.current?.set(cacheKey, {
              threads: merged,
              nextPageToken: res.nextPageToken,
              fetchedAt: Date.now(),
            });
            return merged;
          });
          setNextPageToken(res.nextPageToken);
        } else {
          setThreads(res.threads);
          setNextPageToken(res.nextPageToken);
          folderCacheRef.current?.set(cacheKey, {
            threads: res.threads,
            nextPageToken: res.nextPageToken,
            fetchedAt: Date.now(),
          });
        }
      } catch (err) {
        if (reqSeq !== listRequestSeqRef.current) return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!cached) {
          onNotify(err instanceof Error ? err.message : 'Errore caricamento messaggi.', 'error');
        }
      } finally {
        if (reqSeq === listRequestSeqRef.current) {
          setLoadingList(false);
          setLoadingMore(false);
        }
      }
    },
    [token, activeFolder, searchQuery, getFolderCacheKey, onAuthExpired, onNotify]
  );

  useEffect(() => {
    void loadLabelsAndFolders(refreshTrigger > 0);
  }, [loadLabelsAndFolders, refreshTrigger]);

  useEffect(() => {
    void loadFolderThreads({ forceRefresh: refreshTrigger > 0 });
  }, [loadFolderThreads, refreshTrigger]);

  useEffect(() => {
    if (!activeThread || !activeThread.isUnread) return;
    const threadId = activeThread.id;

    const timer = window.setTimeout(async () => {
      try {
        await modifyThreadLabels(token, threadId, [], ['UNREAD']);
        setThreads((prev) =>
          prev.map((t) => (t.id === threadId ? { ...t, isUnread: false } : t))
        );
        folderCacheRef.current?.forEach((entry, key) => {
          folderCacheRef.current?.set(key, {
            ...entry,
            threads: entry.threads.map((t) =>
              t.id === threadId ? { ...t, isUnread: false } : t
            ),
          });
        });
        setActiveThread((prev) => {
          if (!prev || prev.id !== threadId) return prev;
          const updated = { ...prev, isUnread: false };
          threadDetailCacheRef.current?.set(threadId, updated);
          return updated;
        });
        void loadLabelsAndFolders(true);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
      }
    }, 20_000);

    return () => window.clearTimeout(timer);
  }, [activeThread?.id, activeThread?.isUnread, token, loadLabelsAndFolders, onAuthExpired]);

  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;
    let cancelled = false;

    const resolveCidImages = async () => {
      const updates: Record<string, string> = {};
      for (const msg of activeThread.messages) {
        if (!msg.htmlBody || !msg.htmlBody.toLowerCase().includes('cid:')) continue;
        const inlineCandidates = msg.attachments.filter(
          (a) => a.contentId || (a.mimeType || '').toLowerCase().startsWith('image/')
        );
        for (const att of inlineCandidates) {
          const cidFull = att.contentId?.trim().toLowerCase();
          const cidShort = cidFull?.split('@')[0];
          const lookupKey = cidFull || `${msg.id}-${att.attachmentId}`;

          if (inlineImageUrlsRef.current[lookupKey]) continue;
          try {
            const blob = await downloadAttachment(token, msg.id, att);
            if (cancelled) return;
            const url = URL.createObjectURL(blob);
            updates[lookupKey] = url;
            if (cidFull) updates[cidFull] = url;
            if (cidShort) updates[cidShort] = url;
          } catch {
            // ignore single inline image failure
          }
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setInlineImageUrls((prev) => ({ ...prev, ...updates }));
      }
    };

    void resolveCidImages();
    return () => {
      cancelled = true;
    };
  }, [activeThread, token]);

  const handleSelectThread = async (summary: ThreadSummary) => {
    setSelectedThreadId(summary.id);
    setThreadSummary(null);
    const cachedDetail = threadDetailCacheRef.current?.get(summary.id);
    const initialThread = cachedDetail || summary;
    setActiveThread(initialThread);
    setExpandedMessages({ [initialThread.lastMessage.id]: true });

    if (initialThread.messages.length > 0) {
      return;
    }

    setLoadingThread(true);
    try {
      const full = await getThread(token, summary.id);
      threadDetailCacheRef.current?.set(summary.id, full);
      setActiveThread((curr) => (curr?.id === summary.id ? full : curr));
      setExpandedMessages({ [full.lastMessage.id]: true });
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      setLoadingThread(false);
    }
  };

  const userLabels = useMemo(
    () => labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name)),
    [labels]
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
    const sys = SYSTEM_FOLDERS.find((f) => f.id === activeFolder);
    if (sys) return sys.label;
    return labelById.get(activeFolder)?.name || activeFolder;
  }, [activeFolder, labelById]);

  const refreshAll = async () => {
    folderCacheRef.current?.clear();
    await Promise.all([
      loadLabelsAndFolders(true),
      loadFolderThreads({ forceRefresh: true }),
    ]);
  };

  const handleTrashImmediate = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await Promise.all(ids.map((id) => trashThread(token, id)));
      if (selectedThreadId && ids.includes(selectedThreadId)) {
        setSelectedThreadId(null);
        setActiveThread(null);
      }
      ids.forEach((id) => threadDetailCacheRef.current?.delete(id));
      onNotify(`${ids.length} conversazione/i spostata/e nel Cestino.`, 'success');
      await refreshAll();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Eliminazione non riuscita.', 'error');
      }
    }
  };

  const handleArchiveImmediate = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await Promise.all(ids.map((id) => modifyThreadLabels(token, id, [], ['INBOX'])));
      if (selectedThreadId && ids.includes(selectedThreadId)) {
        setSelectedThreadId(null);
        setActiveThread(null);
      }
      onNotify('Conversazione/i archiviata/e.', 'success');
      await refreshAll();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Archiviazione non riuscita.', 'error');
      }
    }
  };

  const requestSpam = (ids: string[]) => {
    if (ids.length === 0) return;
    setPendingMutation({
      title: `Segnalare ${ids.length} conversazione/i come Posta indesiderata?`,
      description: 'I messaggi verranno spostati nella cartella Spam di Gmail.',
      details: ids.map(
        (id) => threads.find((t) => t.id === id)?.lastMessage.subject || `Thread ${id}`
      ),
      confirmLabel: 'Segna come Spam',
      variant: 'danger',
      execute: async () => {
        await Promise.all(ids.map((id) => modifyThreadLabels(token, id, ['SPAM'], ['INBOX'])));
        if (selectedThreadId && ids.includes(selectedThreadId)) {
          setSelectedThreadId(null);
          setActiveThread(null);
        }
        onNotify('Segnalazione Spam completata.', 'success');
        await refreshAll();
      },
    });
  };

  const handleToggleReadImmediate = async (ids: string[], markAsRead: boolean) => {
    if (ids.length === 0) return;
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
      setThreads((prev) =>
        prev.map((t) => (ids.includes(t.id) ? { ...t, isUnread: !markAsRead } : t))
      );
      folderCacheRef.current?.forEach((entry, key) => {
        folderCacheRef.current?.set(key, {
          ...entry,
          threads: entry.threads.map((t) =>
            ids.includes(t.id) ? { ...t, isUnread: !markAsRead } : t
          ),
        });
      });
      if (selectedThreadId && ids.includes(selectedThreadId)) {
        setActiveThread((prev) => (prev ? { ...prev, isUnread: !markAsRead } : prev));
      }
      onNotify(markAsRead ? 'Segnato come già letto.' : 'Segnato come da leggere.', 'success');
      await loadLabelsAndFolders(true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Aggiornamento stato non riuscito.', 'error');
      }
    }
  };

  const requestToggleStar = (thread: ThreadSummary) => {
    const nextStar = !thread.isStarred;
    setPendingMutation({
      title: nextStar ? 'Contrassegnare conversazione?' : 'Rimuovere contrassegno?',
      description: nextStar
        ? 'La conversazione verrà aggiunta ai Contrassegnati di Gmail.'
        : 'La conversazione verrà rimossa dai Contrassegnati.',
      details: [thread.lastMessage.subject],
      confirmLabel: nextStar ? 'Contrassegna' : 'Rimuovi contrassegno',
      variant: 'primary',
      execute: async () => {
        await modifyThreadLabels(
          token,
          thread.id,
          nextStar ? ['STARRED'] : [],
          nextStar ? [] : ['STARRED']
        );
        await refreshAll();
        if (selectedThreadId === thread.id) {
          const updated = await getThread(token, thread.id);
          threadDetailCacheRef.current?.set(thread.id, updated);
          setActiveThread(updated);
        }
      },
    });
  };

  const requestMoveToLabel = (targetLabel: GmailLabel) => {
    setShowMoveMenu(false);
    if (targetThreadIds.length === 0) return;
    setPendingMutation({
      title: `Spostare in "${targetLabel.name}"?`,
      description: `${targetThreadIds.length} conversazione/i verranno spostate nella cartella "${targetLabel.name}".`,
      details: targetThreadIds.map(
        (id) => threads.find((t) => t.id === id)?.lastMessage.subject || `Thread ${id}`
      ),
      confirmLabel: 'Sposta',
      variant: 'primary',
      execute: async () => {
        await Promise.all(
          targetThreadIds.map((id) => modifyThreadLabels(token, id, [targetLabel.id], ['INBOX']))
        );
        onNotify(`Spostato in "${targetLabel.name}".`, 'success');
        await refreshAll();
      },
    });
  };

  const requestCreateFolder = () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    setPendingMutation({
      title: `Creare nuova cartella "${clean}"?`,
      description: 'Verrà creata una nuova etichetta/cartella nel tuo account Gmail.',
      details: [`Nome cartella: ${clean}`],
      confirmLabel: 'Crea cartella',
      variant: 'primary',
      execute: async () => {
        await createLabel(token, clean);
        setNewFolderName('');
        setShowNewFolderInput(false);
        onNotify(`Cartella "${clean}" creata.`, 'success');
        await loadLabelsAndFolders(true);
      },
    });
  };

  const requestCreateTaskFromEmail = (msg: ParsedMessage) => {
    setPendingMutation({
      title: 'Creare attività in Google Tasks da questa email?',
      description: 'Verrà aggiunta una nuova attività collegata all’oggetto e al mittente.',
      details: [`Titolo: ${msg.subject}`, `Da: ${msg.fromName} <${msg.fromEmail}>`],
      confirmLabel: 'Crea attività',
      variant: 'primary',
      execute: async () => {
        const lists = await listTaskLists(token);
        const defaultListId = lists[0]?.id || '@default';
        await createTask(token, defaultListId, {
          title: msg.subject,
          notes: `Da: ${msg.fromName} <${msg.fromEmail}>\n\n${msg.snippet}`,
        });
        onNotify('Attività creata in Google Tasks.', 'success');
      },
    });
  };

  const handleConfirmMutation = async () => {
    if (!pendingMutation) return;
    setMutating(true);
    try {
      await pendingMutation.execute();
      setPendingMutation(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setPendingMutation(null);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
        setPendingMutation(null);
      }
    } finally {
      setMutating(false);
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

  const handlePreviewAttachment = async (messageId: string, att: EmailAttachment) => {
    const kind = getPreviewKind(att);
    if (!kind) return;

    setPreviewingAttId(att.attachmentId);
    try {
      const rawBlob = await downloadAttachment(token, messageId, att);

      if (kind === 'pdf') {
        const pdfBlob = new Blob([rawBlob], { type: 'application/pdf' });
        const objectUrl = URL.createObjectURL(pdfBlob);
        setAttachmentPreview({
          filename: att.filename,
          mimeType: 'application/pdf',
          kind: 'pdf',
          objectUrl,
          messageId,
          attachment: att,
        });
      } else if (kind === 'image') {
        const objectUrl = URL.createObjectURL(rawBlob);
        setAttachmentPreview({
          filename: att.filename,
          mimeType: att.mimeType,
          kind: 'image',
          objectUrl,
          messageId,
          attachment: att,
        });
      } else if (kind === 'docx') {
        const paragraphs = await extractDocxParagraphs(rawBlob);
        setAttachmentPreview({
          filename: att.filename,
          mimeType: att.mimeType,
          kind: 'docx',
          docxParagraphs: paragraphs,
          messageId,
          attachment: att,
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify('Impossibile aprire l’anteprima dell’allegato.', 'error');
      }
    } finally {
      setPreviewingAttId(null);
    }
  };

  const closeAttachmentPreview = () => {
    if (attachmentPreview?.objectUrl) {
      URL.revokeObjectURL(attachmentPreview.objectUrl);
    }
    setAttachmentPreview(null);
  };

  const requestSaveAttachmentToDrive = (messageId: string, att: EmailAttachment) => {
    setPendingMutation({
      title: `Salvare "${att.filename}" su Google Drive?`,
      description: 'L’allegato verrà caricato nella cartella principale del tuo Google Drive.',
      details: [`File: ${att.filename} (${formatBytes(att.size)})`],
      confirmLabel: 'Salva su Drive',
      variant: 'primary',
      execute: async () => {
        const blob = await downloadAttachment(token, messageId, att);
        await uploadFileToDrive(token, att.filename, att.mimeType, blob);
        onNotify(`"${att.filename}" salvato su Google Drive.`, 'success');
      },
    });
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
      ? sanitizeEmailHtml(msg.htmlBody, inlineImageUrls)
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

  const activeMessage = activeThread?.lastMessage || null;
  const orderedMessages = useMemo(() => {
    if (!activeThread) return [];
    const copy = [...activeThread.messages];
    copy.sort((a, b) =>
      conversationOrder === 'newest-first'
        ? b.internalDate - a.internalDate
        : a.internalDate - b.internalDate
    );
    return copy;
  }, [activeThread, conversationOrder]);

  const activeAnyUnread =
    checkedIds.length > 0
      ? threads.some((t) => checkedIds.includes(t.id) && t.isUnread)
      : activeThread?.isUnread ?? false;

  const previewClampClass = PREVIEW_CLAMP_CLASS[previewLines] || 'line-clamp-2';

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Outlook Contextual Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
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
            onClick={() => handleTrashImmediate(targetThreadIds)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Elimina"
          >
            <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
            <span className="hidden sm:inline">Elimina</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => handleArchiveImmediate(targetThreadIds)}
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
            onClick={() => handleToggleReadImmediate(targetThreadIds, activeAnyUnread)}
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
              <div className="absolute left-0 top-9 z-30 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800">
                {userLabels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">Nessuna cartella personalizzata</p>
                ) : (
                  userLabels.map((lbl) => (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => requestMoveToLabel(lbl)}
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
        </div>

        {/* Right Ribbon Controls: Reading Pane Layout & Refresh */}
        <div className="flex items-center gap-2">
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
        {/* Pane 1: Folders Tree */}
        <aside className="zeno-scroll hidden w-56 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] p-2.5 dark:border-slate-800 dark:bg-slate-900/80 md:flex">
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
                return (
                  <button
                    key={`fav-${f.id}`}
                    type="button"
                    onClick={() => setActiveFolder(f.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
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
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFolder(f.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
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

            <div className="mt-0.5 space-y-0.5">
              {userLabels.map((lbl) => {
                const active = activeFolder === lbl.id;
                const unread = lbl.threadsUnread || 0;
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    onClick={() => setActiveFolder(lbl.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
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
              })}
            </div>
          </div>
        </aside>

        {/* Pane 2 + Pane 3 Container */}
        <div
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
                ? 'h-[45%] w-full border-b border-slate-200 dark:border-slate-800'
                : selectedThreadId
                ? 'hidden w-full border-r border-slate-200 dark:border-slate-800 lg:flex lg:w-[370px] lg:shrink-0'
                : 'w-full border-r border-slate-200 dark:border-slate-800 lg:w-[370px] lg:shrink-0'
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
                <h2 className="hidden font-display text-sm font-bold text-slate-900 dark:text-white md:block">
                  {activeFolderTitle}
                </h2>
                <select
                  value={activeFolder}
                  onChange={(e) => setActiveFolder(e.target.value)}
                  aria-label="Seleziona cartella"
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white md:hidden"
                >
                  {SYSTEM_FOLDERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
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

            {/* Thread List */}
            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {loadingList && visibleThreads.length === 0 ? (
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
                    const isSelected = selectedThreadId === t.id;
                    const isChecked = checkedIds.includes(t.id);
                    const initials = last.fromName
                      .split(' ')
                      .slice(0, 2)
                      .map((p) => p[0])
                      .join('')
                      .toUpperCase();
                    const previewText = getExtendedPreviewText(t);

                    return (
                      <div
                        key={t.id}
                        onClick={() => handleSelectThread(t)}
                        className={`group relative flex cursor-pointer items-start gap-2.5 px-3.5 py-3 transition-colors ${
                          isSelected
                            ? 'bg-sky-50/90 dark:bg-sky-950/45'
                            : t.isUnread
                            ? 'bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                            : 'bg-slate-50/35 hover:bg-slate-50 dark:bg-slate-900/60 dark:hover:bg-slate-800/70'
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
                              className="h-2 w-2 rounded-full bg-[#0F6CBD] dark:bg-[#479EF5]"
                              title="Non letto"
                            />
                          )}
                        </div>

                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200/80 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {initials || '?'}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p
                              className={`truncate text-xs ${
                                t.isUnread
                                  ? 'font-bold text-slate-900 dark:text-white'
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
                            <div className="flex shrink-0 items-center gap-1.5">
                              {t.hasAttachments && (
                                <Paperclip className="h-3 w-3 text-slate-400" />
                              )}
                              <span
                                className={`font-mono text-[11px] tabular-nums ${
                                  t.isUnread
                                    ? 'font-semibold text-[#0F6CBD] dark:text-[#479EF5]'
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
                                ? 'font-semibold text-slate-900 dark:text-slate-100'
                                : 'font-normal text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {last.subject}
                          </p>
                          <p
                            className={`mt-0.5 break-words text-[11px] leading-snug text-slate-500 dark:text-slate-400 ${previewClampClass}`}
                          >
                            {previewText}
                          </p>
                        </div>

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
                        onClick={() => loadFolderThreads({ pageToken: nextPageToken })}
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

          {/* Pane 3: Reading Pane */}
          {readingPaneLayout !== 'hidden' && (
            <section
              className={`zeno-scroll flex-1 overflow-y-auto bg-[#F5F7FA] dark:bg-[#0B1120] ${
                selectedThreadId ? 'block' : 'hidden lg:block'
              }`}
            >
              {!activeThread ? (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                    <MailOpen className="h-7 w-7" />
                  </div>
                  <p className="mt-4 font-display text-base font-semibold text-slate-700 dark:text-slate-200">
                    Seleziona un elemento da leggere
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                    Fai clic su un messaggio nell’elenco per visualizzare l’intera conversazione,
                    scaricare gli allegati o rispondere.
                  </p>
                </div>
              ) : (
                <div className="mx-auto max-w-4xl p-4 sm:p-6">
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
                          <span>{activeThread.isUnread ? 'Da leggere' : 'Già letto'}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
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
                    {loadingThread && orderedMessages.length === 0 ? (
                      <div className="h-48 animate-pulse rounded-xl bg-white dark:bg-slate-900" />
                    ) : (
                      orderedMessages.map((msg) => {
                        const isExpanded = expandedMessages[msg.id] ?? true;
                        const sanitizedHtml = msg.htmlBody
                          ? sanitizeEmailHtml(msg.htmlBody, inlineImageUrls)
                          : '';
                        const visibleAttachments = msg.attachments.filter((a) => !a.isInline);

                        return (
                          <div
                            key={msg.id}
                            className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                          >
                            {/* Message Header */}
                            <div
                              onClick={() =>
                                setExpandedMessages((prev) => ({
                                  ...prev,
                                  [msg.id]: !isExpanded,
                                }))
                              }
                              className="flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD]/10 text-xs font-bold text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                                  {msg.fromName.slice(0, 2).toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                      {msg.fromName}
                                    </span>
                                    <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                                      &lt;{msg.fromEmail}&gt;
                                    </span>
                                  </div>
                                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                                    A: {msg.to || 'me'}
                                    {msg.cc ? ` · Cc: ${msg.cc}` : ''}
                                  </p>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2">
                                <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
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

                            {/* Message Body + Attachments */}
                            {isExpanded && (
                              <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
                                {visibleAttachments.length > 0 && (
                                  <div className="mb-4 flex flex-wrap gap-2">
                                    {visibleAttachments.map((att) => {
                                      const previewKind = getPreviewKind(att);
                                      return (
                                        <div
                                          key={att.attachmentId}
                                          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                                        >
                                          <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                                          <span
                                            onClick={() =>
                                              previewKind && handlePreviewAttachment(msg.id, att)
                                            }
                                            className={`max-w-[180px] truncate ${
                                              previewKind
                                                ? 'cursor-pointer hover:text-[#0F6CBD] hover:underline dark:hover:text-[#479EF5]'
                                                : ''
                                            }`}
                                          >
                                            {att.filename}
                                          </span>
                                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                            {formatBytes(att.size)}
                                          </span>
                                          {previewKind && (
                                            <button
                                              type="button"
                                              disabled={previewingAttId === att.attachmentId}
                                              onClick={() => handlePreviewAttachment(msg.id, att)}
                                              className="rounded p-1 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60"
                                              title="Anteprima rapida"
                                            >
                                              {previewingAttId === att.attachmentId ? (
                                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                              ) : (
                                                <Eye className="h-3.5 w-3.5" />
                                              )}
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
                                            onClick={() =>
                                              requestSaveAttachmentToDrive(msg.id, att)
                                            }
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
                                <div className="overflow-x-auto rounded-lg bg-white p-3 text-slate-900">
                                  {sanitizedHtml ? (
                                    <div
                                      className="email-html-body [&_img]:h-auto [&_img]:max-w-full"
                                      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                                    />
                                  ) : (
                                    <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                                      {msg.textBody || msg.snippet}
                                    </pre>
                                  )}
                                </div>

                                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('reply', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <Reply className="h-3.5 w-3.5" />
                                    Rispondi
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('replyAll', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <ReplyAll className="h-3.5 w-3.5" />
                                    Rispondi a tutti
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => buildReplyCompose('forward', msg)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <Forward className="h-3.5 w-3.5" />
                                    Inoltra
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Quick Preview Modal per PDF, DOCX e Immagini */}
      {attachmentPreview && (
        <div
          onClick={closeAttachmentPreview}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2.5">
                <FileText className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                  {attachmentPreview.filename}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {attachmentPreview.kind}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadAttachment(
                      attachmentPreview.messageId,
                      attachmentPreview.attachment
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Scarica
                </button>
                <button
                  type="button"
                  onClick={closeAttachmentPreview}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  title="Chiudi anteprima"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
              {attachmentPreview.kind === 'pdf' && attachmentPreview.objectUrl && (
                <iframe
                  src={attachmentPreview.objectUrl}
                  title={attachmentPreview.filename}
                  className="h-full w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
                />
              )}

              {attachmentPreview.kind === 'image' && attachmentPreview.objectUrl && (
                <div className="flex h-full items-center justify-center">
                  <img
                    src={attachmentPreview.objectUrl}
                    alt={attachmentPreview.filename}
                    className="max-h-full max-w-full rounded-lg object-contain shadow-md"
                  />
                </div>
              )}

              {attachmentPreview.kind === 'docx' && (
                <div className="mx-auto min-h-full max-w-3xl rounded-xl border border-slate-200 bg-white p-8 text-slate-900 shadow-sm">
                  {attachmentPreview.docxParagraphs &&
                  attachmentPreview.docxParagraphs.length > 0 ? (
                    <div className="space-y-3 text-sm leading-relaxed">
                      {attachmentPreview.docxParagraphs.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </div>
                  ) : (
                    <div className="py-12 text-center text-sm text-slate-500">
                      Nessun testo estraibile da questo documento DOCX. Usa il pulsante{' '}
                      <strong>Scarica</strong> in alto per aprirlo con Word o LibreOffice.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingMutation !== null}
        title={pendingMutation?.title || ''}
        description={pendingMutation?.description || ''}
        details={pendingMutation?.details}
        confirmLabel={pendingMutation?.confirmLabel || 'Conferma'}
        variant={pendingMutation?.variant || 'primary'}
        loading={mutating}
        onConfirm={handleConfirmMutation}
        onCancel={() => setPendingMutation(null)}
      />
    </div>
  );
};
