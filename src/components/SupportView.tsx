import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  File as FileIcon,
  Headset,
  Image as ImageIcon,
  Inbox,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceContact } from '../lib/workspaceApis';
import { auth } from '../lib/workspaceAuth';
import {
  addHelpdeskOperator,
  createSupportTicket,
  HELPDESK_GROUP_EMAIL,
  loadTicketDrivePreviewUrl,
  removeHelpdeskOperator,
  replyToSupportTicket,
  subscribeHelpdeskOperators,
  subscribeTicketMessages,
  subscribeTickets,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUS_META,
  TicketAttachment,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  updateTicketWorkflowStatus,
  UserHelpdeskRole,
  ZenoHelpdeskOperatorRecord,
  ZenoTicket,
  ZenoTicketMessage,
} from '../lib/helpdeskService';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { UserAvatar } from './UserAvatar';
import { EmailContactInput } from './EmailContactInput';

interface SupportViewProps {
  token: string;
  isMobile: boolean;
  userUid: string;
  userEmail: string;
  userName: string;
  contacts: WorkspaceContact[];
  helpdeskRole: UserHelpdeskRole;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

interface PendingFileItem {
  id: string;
  file: File;
  previewUrl?: string;
}

interface TicketSeenState {
  updatedAtMs: number;
  messageCount: number;
  lastSenderRole?: 'requester' | 'helpdesk';
  lastSenderEmail?: string;
  seenAtMs: number;
}

type TicketSeenMap = Record<string, TicketSeenState>;

type TicketNoveltyKind = 'none' | 'new_ticket' | 'user_reply' | 'helpdesk_reply' | 'update';

interface TicketNoveltyInfo {
  kind: TicketNoveltyKind;
  unreadCount: number;
  hasUnread: boolean;
}

function getSupportSeenStorageKey(accountKey: string): string {
  const clean = (accountKey || 'default').trim().toLowerCase() || 'default';
  return `zeno_support_seen_v1:${clean}`;
}

function loadTicketSeenMap(storageKey: string): TicketSeenMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as TicketSeenMap;
  } catch {
    return {};
  }
}

function saveTicketSeenMap(storageKey: string, map: TicketSeenMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function classifyTicketNovelty(
  tk: ZenoTicket,
  seen: TicketSeenState | undefined,
  selfEmailLower: string,
  canViewAllTickets: boolean
): TicketNoveltyInfo {
  if (tk.status === 'chiuso') {
    return { kind: 'none', unreadCount: 0, hasUnread: false };
  }

  const msgCount = Number.isFinite(tk.messageCount) ? tk.messageCount : 0;
  const updatedMs = tk.updatedAtMs || tk.createdAtMs || 0;
  const isOwnTicket =
    Boolean(selfEmailLower) && tk.requesterEmail.trim().toLowerCase() === selfEmailLower;

  if (!seen) {
    if (tk.status === 'nuovo') {
      if (isOwnTicket && !canViewAllTickets) {
        return { kind: 'none', unreadCount: 0, hasUnread: false };
      }
      return { kind: 'new_ticket', unreadCount: Math.max(1, msgCount), hasUnread: true };
    }
    if (tk.status === 'in_lavorazione' && msgCount > 1) {
      return {
        kind: canViewAllTickets ? 'user_reply' : 'update',
        unreadCount: 0,
        hasUnread: true,
      };
    }
    return { kind: 'none', unreadCount: 0, hasUnread: false };
  }

  const msgDelta = Math.max(0, msgCount - (seen.messageCount || 0));
  const hasNewerActivity = msgDelta > 0 || updatedMs > (seen.updatedAtMs || 0);

  if (!hasNewerActivity) {
    return { kind: 'none', unreadCount: 0, hasUnread: false };
  }

  if (tk.status === 'nuovo' && msgCount <= 1) {
    if (isOwnTicket && !canViewAllTickets) {
      return { kind: 'none', unreadCount: 0, hasUnread: false };
    }
    return { kind: 'new_ticket', unreadCount: msgDelta || 1, hasUnread: true };
  }

  const lastRole = seen.lastSenderRole;
  const lastSenderLower = (seen.lastSenderEmail || '').trim().toLowerCase();
  const isFromSelf = Boolean(selfEmailLower) && lastSenderLower === selfEmailLower && msgDelta === 0;
  if (isFromSelf) {
    return { kind: 'none', unreadCount: 0, hasUnread: false };
  }

  if (lastRole === 'requester') {
    return { kind: 'user_reply', unreadCount: msgDelta, hasUnread: true };
  }
  if (lastRole === 'helpdesk' && !canViewAllTickets) {
    return { kind: 'helpdesk_reply', unreadCount: msgDelta, hasUnread: true };
  }
  return {
    kind: canViewAllTickets ? 'user_reply' : 'update',
    unreadCount: msgDelta,
    hasUnread: true,
  };
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTimeShort(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getCategoryLabel(cat: TicketCategory): string {
  return TICKET_CATEGORIES.find((c) => c.id === cat)?.label || 'Supporto IT';
}

function getPriorityLabel(prio: TicketPriority): string {
  return TICKET_PRIORITIES.find((p) => p.id === prio)?.label || 'Normale';
}

function formatSupportError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const raw = err.message?.trim() || '';
  if (!raw) return fallback;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) {
        const msg = String(parsed.error);
        if (/permission|insufficient/i.test(msg)) {
          return 'Permessi insufficienti sul database Assistenza. Riprova tra un istante o verifica l’accesso Google.';
        }
        if (/timeout|scaduto/i.test(msg)) {
          return msg;
        }
        return msg;
      }
    } catch {
      // ignore JSON parse failure
    }
  }
  return raw;
}

const TicketAttachmentImage: React.FC<{
  token: string;
  attachment: TicketAttachment;
  onOpenLightbox: (url: string, name: string, webViewLink: string) => void;
}> = ({ token, attachment, onOpenLightbox }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    loadTicketDrivePreviewUrl(token, attachment.driveFileId).then((url) => {
      if (!active) return;
      if (url) setBlobUrl(url);
      else setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [token, attachment.driveFileId]);

  if (failed) {
    return (
      <a
        href={attachment.webViewLink}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-[#479EF5]"
      >
        <ImageIcon className="h-4 w-4 shrink-0" />
        <span className="truncate">{attachment.name}</span>
        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
      </a>
    );
  }

  if (!blobUrl) {
    return (
      <div className="flex h-36 w-52 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        Caricamento immagine...
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenLightbox(blobUrl, attachment.name, attachment.webViewLink)}
      className="group relative block max-w-xs overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left transition-transform hover:scale-[1.01] dark:border-slate-700 dark:bg-slate-950"
      title={`Ingrandisci ${attachment.name}`}
    >
      <img
        src={blobUrl}
        alt={attachment.name}
        referrerPolicy="no-referrer"
        className="max-h-56 w-auto object-contain"
      />
      <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/95 dark:text-slate-300">
        <span className="truncate">{attachment.name}</span>
        <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
          {formatBytes(attachment.size)}
        </span>
      </div>
    </button>
  );
};

export const SupportView: React.FC<SupportViewProps> = ({
  token,
  isMobile,
  userUid,
  userEmail,
  userName,
  contacts,
  helpdeskRole,
  onNotify,
}) => {
  const effectiveUid = userUid || auth.currentUser?.uid || '';
  const [tickets, setTickets] = useState<ZenoTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [ticketsError, setTicketsError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | TicketStatus>('all');
  const [operatorScope, setOperatorScope] = useState<'queue' | 'mine'>('queue');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ZenoTicketMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Reply box state
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<PendingFileItem[]>([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [replyEmojiOpen, setReplyEmojiOpen] = useState(false);
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const replyFileInputRef = useRef<HTMLInputElement>(null);
  const replyImageInputRef = useRef<HTMLInputElement>(null);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Client-side last-seen state for ticket novelty badges (no Firestore schema changes)
  const selfEmailLower = userEmail.trim().toLowerCase();
  const seenStorageKey = useMemo(
    () => getSupportSeenStorageKey(userEmail || effectiveUid || 'default'),
    [userEmail, effectiveUid]
  );
  const [seenMap, setSeenMap] = useState<TicketSeenMap>(() =>
    loadTicketSeenMap(getSupportSeenStorageKey(userEmail || effectiveUid || 'default'))
  );
  const explicitlyOpenedTicketIdRef = useRef<string | null>(null);

  useEffect(() => {
    setSeenMap(loadTicketSeenMap(seenStorageKey));
  }, [seenStorageKey]);

  const markTicketSeen = useCallback(
    (
      ticketId: string,
      snapshot: {
        updatedAtMs: number;
        messageCount: number;
        lastSenderRole?: 'requester' | 'helpdesk';
        lastSenderEmail?: string;
      }
    ) => {
      if (!ticketId) return;
      setSeenMap((prev) => {
        const existing = prev[ticketId];
        const nextEntry: TicketSeenState = {
          updatedAtMs: Math.max(existing?.updatedAtMs || 0, snapshot.updatedAtMs || 0),
          messageCount: Math.max(existing?.messageCount || 0, snapshot.messageCount || 0),
          lastSenderRole: snapshot.lastSenderRole ?? existing?.lastSenderRole,
          lastSenderEmail: snapshot.lastSenderEmail ?? existing?.lastSenderEmail,
          seenAtMs: Date.now(),
        };
        if (
          existing &&
          existing.updatedAtMs === nextEntry.updatedAtMs &&
          existing.messageCount === nextEntry.messageCount &&
          existing.lastSenderRole === nextEntry.lastSenderRole &&
          existing.lastSenderEmail === nextEntry.lastSenderEmail
        ) {
          return prev;
        }
        const nextMap = { ...prev, [ticketId]: nextEntry };
        saveTicketSeenMap(seenStorageKey, nextMap);
        return nextMap;
      });
    },
    [seenStorageKey]
  );

  const handleSelectTicket = useCallback(
    (tk: ZenoTicket) => {
      explicitlyOpenedTicketIdRef.current = tk.id;
      setSelectedTicketId(tk.id);
      markTicketSeen(tk.id, {
        updatedAtMs: tk.updatedAtMs || tk.createdAtMs || Date.now(),
        messageCount: tk.messageCount || 0,
      });
    },
    [markTicketSeen]
  );

  // New Ticket Modal state
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] = useState<TicketCategory>('it_support');
  const [newPriority, setNewPriority] = useState<TicketPriority>('normale');
  const [newBody, setNewBody] = useState('');
  const [newFiles, setNewFiles] = useState<PendingFileItem[]>([]);
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newEmojiOpen, setNewEmojiOpen] = useState(false);
  const newTextareaRef = useRef<HTMLTextAreaElement>(null);
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const newImageInputRef = useRef<HTMLInputElement>(null);

  // Helpdesk Operators Admin Modal state
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [operators, setOperators] = useState<ZenoHelpdeskOperatorRecord[]>([]);
  const [opEmailInput, setOpEmailInput] = useState('');
  const [opNameInput, setOpNameInput] = useState('');
  const [savingOperator, setSavingOperator] = useState(false);

  // Image Lightbox state
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
    webViewLink: string;
  } | null>(null);

  const canManageOperators = helpdeskRole.isOperator || helpdeskRole.isHelpdeskAdmin;
  const canViewAllTickets = helpdeskRole.isOperator || helpdeskRole.isHelpdeskAdmin;

  // Subscribe to tickets in real time
  useEffect(() => {
    setLoadingTickets(true);
    setTicketsError(null);
    const unsub = subscribeTickets({
      isOperator: helpdeskRole.isOperator,
      canViewAll: canViewAllTickets,
      userUid: effectiveUid,
      onUpdate: (list) => {
        setTickets(list);
        setTicketsError(null);
        setLoadingTickets(false);
        setSelectedTicketId((prev) => {
          if (prev && list.some((t) => t.id === prev)) return prev;
          return !isMobile && list.length > 0 ? list[0].id : null;
        });
      },
      onError: (err) => {
        setLoadingTickets(false);
        setTicketsError(
          formatSupportError(err, 'Impossibile caricare i ticket di assistenza.')
        );
      },
    });
    return () => unsub();
  }, [helpdeskRole.isOperator, canViewAllTickets, effectiveUid, isMobile, refreshTick]);

  // Subscribe to operators when team modal is open (or operator/admin)
  useEffect(() => {
    if (!canManageOperators || !teamModalOpen) return;
    const unsub = subscribeHelpdeskOperators(
      (list) => setOperators(list),
      (err) => {
        onNotify(
          formatSupportError(err, 'Impossibile caricare gli operatori helpdesk.'),
          'error'
        );
      }
    );
    return () => unsub();
  }, [canManageOperators, teamModalOpen, onNotify]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  // Subscribe to selected ticket messages
  useEffect(() => {
    if (!selectedTicketId) {
      setMessages([]);
      return;
    }
    setLoadingMessages(true);
    const unsub = subscribeTicketMessages(
      selectedTicketId,
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        onNotify(
          formatSupportError(err, 'Impossibile leggere i messaggi del ticket.'),
          'error'
        );
      }
    );
    return () => unsub();
  }, [selectedTicketId, onNotify]);

  useEffect(() => {
    if (messages.length > 0) {
      const el = threadScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
      if (selectedTicket && explicitlyOpenedTicketIdRef.current === selectedTicket.id) {
        const lastMsg = [...messages].reverse().find((m) => m.kind === 'message') || messages[messages.length - 1];
        markTicketSeen(selectedTicket.id, {
          updatedAtMs: Math.max(selectedTicket.updatedAtMs || 0, lastMsg?.createdAtMs || 0),
          messageCount: Math.max(selectedTicket.messageCount || 0, messages.filter((m) => m.kind === 'message').length),
          lastSenderRole: lastMsg?.senderRole,
          lastSenderEmail: lastMsg?.senderEmail,
        });
      }
    }
  }, [messages, selectedTicket, selectedTicketId, markTicketSeen]);

  const scopedTickets = useMemo(() => {
    if (canViewAllTickets && operatorScope === 'mine') {
      const cleanSelf = userEmail.trim().toLowerCase();
      return tickets.filter(
        (t) =>
          t.requesterEmail.toLowerCase() === cleanSelf ||
          t.assignedToEmail.toLowerCase() === cleanSelf
      );
    }
    return tickets;
  }, [tickets, canViewAllTickets, operatorScope, userEmail]);

  const ticketNoveltyById = useMemo(() => {
    const map: Record<string, TicketNoveltyInfo> = {};
    for (const tk of scopedTickets) {
      map[tk.id] = classifyTicketNovelty(tk, seenMap[tk.id], selfEmailLower, canViewAllTickets);
    }
    return map;
  }, [scopedTickets, seenMap, selfEmailLower, canViewAllTickets]);

  const counts = useMemo(() => {
    return {
      all: scopedTickets.length,
      nuovo: scopedTickets.filter((t) => t.status === 'nuovo').length,
      in_lavorazione: scopedTickets.filter((t) => t.status === 'in_lavorazione').length,
      chiuso: scopedTickets.filter((t) => t.status === 'chiuso').length,
    };
  }, [scopedTickets]);

  const noveltyCounts = useMemo(() => {
    let nuovo = 0;
    let in_lavorazione = 0;
    for (const tk of scopedTickets) {
      if (ticketNoveltyById[tk.id]?.hasUnread) {
        if (tk.status === 'nuovo') nuovo += 1;
        else if (tk.status === 'in_lavorazione') in_lavorazione += 1;
      }
    }
    return {
      all: nuovo + in_lavorazione,
      nuovo,
      in_lavorazione,
      chiuso: 0,
    };
  }, [scopedTickets, ticketNoveltyById]);

  const visibleTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedTickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.subject.toLowerCase().includes(q) ||
        t.ticketNumber.toLowerCase().includes(q) ||
        t.requesterName.toLowerCase().includes(q) ||
        t.requesterEmail.toLowerCase().includes(q) ||
        t.assignedToName.toLowerCase().includes(q) ||
        t.lastMessagePreview.toLowerCase().includes(q)
      );
    });
  }, [scopedTickets, statusFilter, searchQuery]);

  const appendFilesToQueue = useCallback(
    (
      fileList: FileList | File[],
      setter: React.Dispatch<React.SetStateAction<PendingFileItem[]>>
    ) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      setter((prev) => {
        const availableSlots = Math.max(0, 10 - prev.length);
        if (availableSlots === 0) {
          onNotify('Massimo 10 allegati per singolo messaggio.', 'error');
          return prev;
        }
        const nextItems: PendingFileItem[] = [];
        for (const f of incoming.slice(0, availableSlots)) {
          if (f.size > 20 * 1024 * 1024) {
            onNotify(`"${f.name}" supera il limite di 20 MB.`, 'error');
            continue;
          }
          const isImg = (f.type || '').startsWith('image/');
          nextItems.push({
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file: f,
            previewUrl: isImg ? URL.createObjectURL(f) : undefined,
          });
        }
        return [...prev, ...nextItems];
      });
    },
    [onNotify]
  );

  const removeQueuedFile = (
    id: string,
    setter: React.Dispatch<React.SetStateAction<PendingFileItem[]>>
  ) => {
    setter((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearQueuedFiles = (setter: React.Dispatch<React.SetStateAction<PendingFileItem[]>>) => {
    setter((prev) => {
      prev.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      return [];
    });
  };

  const handlePasteMedia = (
    e: React.ClipboardEvent<HTMLTextAreaElement>,
    setter: React.Dispatch<React.SetStateAction<PendingFileItem[]>>
  ) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) {
          const ext = (f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
          const named =
            f.name && f.name !== 'image.png'
              ? f
              : new File([f], `screenshot-${Date.now()}.${ext}`, { type: f.type || 'image/png' });
          pastedFiles.push(named);
        }
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      appendFilesToQueue(pastedFiles, setter);
      onNotify(
        pastedFiles.length === 1
          ? 'Screenshot incollato negli allegati.'
          : `${pastedFiles.length} immagini incollate negli allegati.`,
        'success'
      );
    }
  };

  const insertEmojiIntoTextarea = (
    emoji: string,
    textarea: HTMLTextAreaElement | null,
    value: string,
    setValue: (next: string) => void
  ) => {
    if (!textarea) {
      setValue(value + emoji);
      return;
    }
    const start = textarea.selectionStart ?? value.length;
    const end = textarea.selectionEnd ?? value.length;
    const next = value.slice(0, start) + emoji + value.slice(end);
    setValue(next);
    window.requestAnimationFrame(() => {
      textarea.focus();
      const pos = start + emoji.length;
      textarea.setSelectionRange(pos, pos);
    });
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingTicket) return;
    setCreateError(null);
    setCreatingTicket(true);
    try {
      const res = await createSupportTicket({
        token,
        subject: newSubject,
        category: newCategory,
        priority: newPriority,
        body: newBody,
        files: newFiles.map((f) => f.file),
      });
      setNewSubject('');
      setNewCategory('it_support');
      setNewPriority('normale');
      setNewBody('');
      clearQueuedFiles(setNewFiles);
      setNewEmojiOpen(false);
      setNewModalOpen(false);
      explicitlyOpenedTicketIdRef.current = res.ticketId;
      markTicketSeen(res.ticketId, {
        updatedAtMs: Date.now(),
        messageCount: 1,
        lastSenderRole: 'requester',
        lastSenderEmail: userEmail,
      });
      setSelectedTicketId(res.ticketId);
      setStatusFilter('all');
      if (res.emailWarning) {
        onNotify(res.emailWarning, 'error');
      } else {
        onNotify(`Ticket ${res.ticketNumber} aperto e inviato a ${HELPDESK_GROUP_EMAIL}.`, 'success');
      }
    } catch (err) {
      const msg = formatSupportError(err, 'Impossibile aprire il ticket di assistenza.');
      setCreateError(msg);
      onNotify(msg, 'error');
    } finally {
      setCreatingTicket(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !helpdeskRole.isOperator || sendingReply) return;
    setSendingReply(true);
    try {
      const res = await replyToSupportTicket({
        token,
        ticket: selectedTicket,
        senderRole: 'helpdesk',
        body: replyText,
        files: replyFiles.map((f) => f.file),
      });
      setReplyText('');
      clearQueuedFiles(setReplyFiles);
      setReplyEmojiOpen(false);
      explicitlyOpenedTicketIdRef.current = selectedTicket.id;
      markTicketSeen(selectedTicket.id, {
        updatedAtMs: Date.now(),
        messageCount: (selectedTicket.messageCount || 0) + 1,
        lastSenderRole: 'helpdesk',
        lastSenderEmail: userEmail,
      });
      if (res.emailWarning) {
        onNotify(res.emailWarning, 'error');
      } else {
        onNotify('Risposta inviata al richiedente.', 'success');
      }
    } catch (err) {
      onNotify(
        formatSupportError(err, 'Impossibile inviare la risposta sul ticket.'),
        'error'
      );
    } finally {
      setSendingReply(false);
    }
  };

  const handleWorkflowAction = async (action: 'take_over' | 'close' | 'reopen') => {
    if (!selectedTicket || !helpdeskRole.isOperator || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      const res = await updateTicketWorkflowStatus({
        token,
        ticket: selectedTicket,
        action,
      });
      explicitlyOpenedTicketIdRef.current = selectedTicket.id;
      markTicketSeen(selectedTicket.id, {
        updatedAtMs: Date.now(),
        messageCount: selectedTicket.messageCount || 0,
        lastSenderRole: 'helpdesk',
        lastSenderEmail: userEmail,
      });
      if (res.emailWarning) {
        onNotify(res.emailWarning, 'error');
      } else if (action === 'take_over') {
        onNotify('Ticket preso in carico (In lavorazione).', 'success');
      } else if (action === 'close') {
        onNotify('Ticket chiuso con successo.', 'success');
      } else {
        onNotify('Ticket riaperto (In lavorazione).', 'success');
      }
    } catch (err) {
      onNotify(
        formatSupportError(err, 'Impossibile aggiornare lo stato del ticket.'),
        'error'
      );
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleAddOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingOperator || !opEmailInput.trim()) return;
    setSavingOperator(true);
    try {
      const matchedContact = contacts.find(
        (c) => c.email.trim().toLowerCase() === opEmailInput.trim().toLowerCase()
      );
      await addHelpdeskOperator(opEmailInput, opNameInput || matchedContact?.name);
      setOpEmailInput('');
      setOpNameInput('');
      onNotify('Operatore aggiunto al team helpdesk.', 'success');
    } catch (err) {
      onNotify(
        formatSupportError(err, 'Impossibile aggiungere l’operatore.'),
        'error'
      );
    } finally {
      setSavingOperator(false);
    }
  };

  const handleRemoveOperator = async (emailToRemove: string) => {
    try {
      await removeHelpdeskOperator(emailToRemove);
      onNotify(`Operatore ${emailToRemove} rimosso.`, 'success');
    } catch (err) {
      onNotify(
        formatSupportError(err, 'Impossibile rimuovere l’operatore.'),
        'error'
      );
    }
  };

  const renderStatusIcon = (status: TicketStatus, cls = 'h-3.5 w-3.5') => {
    if (status === 'nuovo') return <Inbox className={cls} />;
    if (status === 'in_lavorazione') return <Clock className={cls} />;
    return <CheckCircle2 className={cls} />;
  };

  const showDetailOnMobile = isMobile && Boolean(selectedTicket);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      {/* Top Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Headset className="h-5 w-5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <h1 className="font-display truncate text-base font-bold text-slate-900 dark:text-white">
              Assistenza
            </h1>
            {helpdeskRole.isOperator ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]">
                <ShieldCheck className="h-3 w-3" />
                Operatore helpdesk
              </span>
            ) : helpdeskRole.isHelpdeskAdmin ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                Supervisione CED (sola lettura)
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            Richieste indirizzate esclusivamente al gruppo {HELPDESK_GROUP_EMAIL}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewAllTickets && (
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setOperatorScope('queue')}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  operatorScope === 'queue'
                    ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                Tutti i ticket
              </button>
              <button
                type="button"
                onClick={() => setOperatorScope('mine')}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  operatorScope === 'mine'
                    ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
              >
                {helpdeskRole.isOperator ? 'Assegnati / Miei' : 'I miei ticket'}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            disabled={loadingTickets}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Ricarica elenco ticket"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingTickets ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>

          {canManageOperators && (
            <button
              type="button"
              onClick={() => setTeamModalOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Users className="h-3.5 w-3.5" />
              Team Helpdesk
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setNewModalOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0c5aa0]"
          >
            <Plus className="h-4 w-4" />
            Nuovo ticket
          </button>
        </div>
      </div>

      {ticketsError && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{ticketsError}</span>
        </div>
      )}

      {/* Master-Detail Content */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Ticket List */}
        <aside
          className={`${
            showDetailOnMobile ? 'hidden' : 'flex'
          } w-full flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:w-[370px] md:shrink-0 lg:w-[400px]`}
        >
          {/* Search + Status Filter Tabs */}
          <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca ticket, codice TK o utente..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Pulisci ricerca"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
              {(
                [
                  { id: 'all', label: 'Tutti', count: counts.all, unread: noveltyCounts.all },
                  { id: 'nuovo', label: 'Nuovi', count: counts.nuovo, unread: noveltyCounts.nuovo },
                  {
                    id: 'in_lavorazione',
                    label: 'In corso',
                    count: counts.in_lavorazione,
                    unread: noveltyCounts.in_lavorazione,
                  },
                  { id: 'chiuso', label: 'Chiusi', count: counts.chiuso, unread: 0 },
                ] as { id: 'all' | TicketStatus; label: string; count: number; unread: number }[]
              ).map((tab) => {
                const active = statusFilter === tab.id;
                const tabUnreadLabel = tab.unread > 99 ? '99+' : String(tab.unread);
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    <span className="font-mono text-[10px] opacity-75 tabular-nums">
                      {tab.count}
                    </span>
                    {tab.unread > 0 && tab.id !== 'all' && (
                      <span
                        className={`inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none tabular-nums ${
                          tab.id === 'nuovo'
                            ? 'bg-[#0F6CBD] text-white dark:bg-[#479EF5] dark:text-slate-950'
                            : 'bg-amber-500 text-slate-950 dark:bg-amber-400 dark:text-slate-950'
                        }`}
                        title={
                          tab.id === 'nuovo'
                            ? `${tab.unread} nuovi ticket da leggere`
                            : `${tab.unread} ticket con novità da leggere`
                        }
                      >
                        {tabUnreadLabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ticket Rows */}
          <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
            {loadingTickets ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-20 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70"
                  />
                ))}
              </div>
            ) : visibleTickets.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <Headset className="h-9 w-9 text-slate-300 dark:text-slate-600" />
                <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {tickets.length === 0
                    ? 'Nessun ticket di assistenza'
                    : 'Nessun ticket corrisponde ai filtri'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Apri una richiesta per scrivere al gruppo {HELPDESK_GROUP_EMAIL} con screenshot o allegati.
                </p>
                <button
                  type="button"
                  onClick={() => setNewModalOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Apri nuovo ticket
                </button>
              </div>
            ) : (
              visibleTickets.map((tk) => {
                const selected = tk.id === selectedTicketId;
                const statusMeta = TICKET_STATUS_META[tk.status];
                const novelty = ticketNoveltyById[tk.id] || {
                  kind: 'none' as TicketNoveltyKind,
                  unreadCount: 0,
                  hasUnread: false,
                };
                const isNewTicket = novelty.kind === 'new_ticket';
                const isUserReply = novelty.kind === 'user_reply';
                const isHelpdeskReply = novelty.kind === 'helpdesk_reply';
                const isGenericUpdate = novelty.kind === 'update';
                const hasReplyNovelty = isUserReply || isHelpdeskReply || isGenericUpdate;
                const unreadSuffix =
                  novelty.unreadCount > 0
                    ? ` (+${novelty.unreadCount > 99 ? '99+' : novelty.unreadCount})`
                    : '';

                const rowBorderClass = isNewTicket
                  ? 'border-l-4 border-l-[#0F6CBD] dark:border-l-[#479EF5]'
                  : hasReplyNovelty
                    ? 'border-l-4 border-l-amber-500 dark:border-l-amber-400'
                    : 'border-l-4 border-l-transparent';

                const rowBgClass = selected
                  ? 'bg-sky-50/90 dark:bg-sky-950/35'
                  : isNewTicket
                    ? 'bg-sky-50/55 hover:bg-sky-50 dark:bg-sky-950/20 dark:hover:bg-sky-950/30'
                    : hasReplyNovelty
                      ? 'bg-amber-50/60 hover:bg-amber-50/90 dark:bg-amber-950/20 dark:hover:bg-amber-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50';

                return (
                  <button
                    key={tk.id}
                    type="button"
                    onClick={() => handleSelectTicket(tk)}
                    className={`flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition-colors ${rowBorderClass} ${rowBgClass}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {novelty.hasUnread && (
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              isNewTicket
                                ? 'bg-[#0F6CBD] dark:bg-[#479EF5]'
                                : 'bg-amber-500 dark:bg-amber-400'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                          {tk.ticketNumber}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {isNewTicket && (
                          <span className="inline-flex items-center gap-1 rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs dark:bg-[#479EF5] dark:text-slate-950">
                            <Sparkles className="h-2.5 w-2.5" />
                            Nuovo ticket
                          </span>
                        )}
                        {isUserReply && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-xs dark:bg-amber-400 dark:text-slate-950">
                            <MessageSquare className="h-2.5 w-2.5" />
                            {`Risposta utente${unreadSuffix}`}
                          </span>
                        )}
                        {isHelpdeskReply && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-xs dark:bg-amber-400 dark:text-slate-950">
                            <MessageSquare className="h-2.5 w-2.5" />
                            {`Risposta IT${unreadSuffix}`}
                          </span>
                        )}
                        {isGenericUpdate && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-xs dark:bg-amber-400 dark:text-slate-950">
                            <MessageSquare className="h-2.5 w-2.5" />
                            {`Nuova risposta${unreadSuffix}`}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {renderStatusIcon(tk.status, 'h-3 w-3')}
                          {statusMeta.label}
                        </span>
                      </div>
                    </div>

                    <p
                      className={`line-clamp-1 text-sm text-slate-900 dark:text-white ${
                        novelty.hasUnread ? 'font-bold' : 'font-semibold'
                      }`}
                    >
                      {tk.subject}
                    </p>

                    <p className="line-clamp-1 text-xs text-slate-600 dark:text-slate-300">
                      {tk.lastMessagePreview || 'Nessun dettaglio'}
                    </p>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {tk.requesterName} · {getCategoryLabel(tk.category)}
                        {tk.assignedToName ? ` · Preso da ${tk.assignedToName}` : ''}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums">
                        {formatDateTimeShort(tk.updatedAtMs)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Conversation & Workflow Pane */}
        <section
          className={`${
            isMobile && !showDetailOnMobile ? 'hidden' : 'flex'
          } min-w-0 flex-1 flex-col bg-[#F5F7FA] dark:bg-[#0B1120]`}
        >
          {!selectedTicket ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <Headset className="h-12 w-12 text-slate-300 dark:text-slate-700" />
              <h2 className="mt-3 text-base font-semibold text-slate-700 dark:text-slate-200">
                Seleziona un ticket o aprine uno nuovo
              </h2>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Tutti i messaggi e gli allegati vengono inoltrati esclusivamente ai membri di{' '}
                <strong>{HELPDESK_GROUP_EMAIL}</strong> e restano tracciati con stati in tempo reale.
              </p>
            </div>
          ) : (
            <>
              {/* Ticket Detail Header */}
              <div className="border-b border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {isMobile && (
                      <button
                        type="button"
                        onClick={() => setSelectedTicketId(null)}
                        className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        aria-label="Torna alla lista ticket"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                          {selectedTicket.ticketNumber}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            TICKET_STATUS_META[selectedTicket.status].badgeClass
                          }`}
                        >
                          {renderStatusIcon(selectedTicket.status, 'h-3 w-3')}
                          {TICKET_STATUS_META[selectedTicket.status].label}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {getCategoryLabel(selectedTicket.category)} · Priorità{' '}
                          {getPriorityLabel(selectedTicket.priority)}
                        </span>
                      </div>

                      <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                        {selectedTicket.subject}
                      </h2>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          Aperto da{' '}
                          <strong className="font-medium text-slate-700 dark:text-slate-200">
                            {selectedTicket.requesterName}
                          </strong>{' '}
                          ({selectedTicket.requesterEmail})
                        </span>
                        <span>·</span>
                        <span>Destinatario: {HELPDESK_GROUP_EMAIL}</span>
                        {selectedTicket.assignedToName && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700 dark:text-amber-400">
                              In carico a <strong>{selectedTicket.assignedToName}</strong>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Operator Workflow Buttons */}
                  {helpdeskRole.isOperator && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(selectedTicket.status === 'nuovo' ||
                        (selectedTicket.status === 'in_lavorazione' &&
                          selectedTicket.assignedToEmail.toLowerCase() !==
                            userEmail.trim().toLowerCase())) && (
                        <button
                          type="button"
                          disabled={updatingStatus}
                          onClick={() => handleWorkflowAction('take_over')}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Prendi in carico
                        </button>
                      )}

                      {selectedTicket.status !== 'chiuso' ? (
                        <button
                          type="button"
                          disabled={updatingStatus}
                          onClick={() => handleWorkflowAction('close')}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Chiudi ticket
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={updatingStatus}
                          onClick={() => handleWorkflowAction('reopen')}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Riapri ticket
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Conversation Thread */}
              <div ref={threadScrollRef} className="zeno-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                {loadingMessages ? (
                  <div className="flex items-center justify-center py-10 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Caricamento conversazione...
                  </div>
                ) : (
                  messages.map((msg) => {
                    if (msg.kind === 'status_change') {
                      return (
                        <div
                          key={msg.id}
                          className="flex items-center justify-center gap-2 py-1 text-center text-[11px] text-slate-500 dark:text-slate-400"
                        >
                          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                          <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
                            {msg.body} ·{' '}
                            <span className="font-mono tabular-nums">
                              {formatDateTimeShort(msg.createdAtMs)}
                            </span>
                          </span>
                          <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                        </div>
                      );
                    }

                    const isHelpdeskMsg = msg.senderRole === 'helpdesk';
                    return (
                      <div
                        key={msg.id}
                        className={`flex gap-3 ${isHelpdeskMsg ? 'flex-row-reverse' : 'flex-row'}`}
                      >
                        <UserAvatar
                          name={msg.senderName}
                          email={msg.senderEmail}
                          size="sm"
                        />
                        <div
                          className={`max-w-[85%] rounded-xl border p-3.5 shadow-2xs md:max-w-[75%] ${
                            isHelpdeskMsg
                              ? 'border-sky-200 bg-sky-50/70 dark:border-sky-900/70 dark:bg-sky-950/30'
                              : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                          }`}
                        >
                          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {msg.senderName}
                            </span>
                            {isHelpdeskMsg && (
                              <span className="text-[11px] font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                                · Helpdesk
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatDateTimeShort(msg.createdAtMs)}
                            </span>
                          </div>

                          {msg.body && (
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                              {msg.body}
                            </p>
                          )}

                          {msg.attachments.length > 0 && (
                            <div className="mt-3 space-y-2">
                              {msg.attachments.map((att, idx) =>
                                att.isImage ? (
                                  <TicketAttachmentImage
                                    key={`${att.driveFileId}-${idx}`}
                                    token={token}
                                    attachment={att}
                                    onOpenLightbox={(url, name, webViewLink) =>
                                      setLightboxImage({ url, name, webViewLink })
                                    }
                                  />
                                ) : (
                                  <a
                                    key={`${att.driveFileId}-${idx}`}
                                    href={att.webViewLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 hover:border-[#0F6CBD] hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                  >
                                    <span className="flex min-w-0 items-center gap-2">
                                      <FileIcon className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                                      <span className="truncate font-medium">{att.name}</span>
                                    </span>
                                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                      {formatBytes(att.size)}
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </span>
                                  </a>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Reply Composer or Closed Banner */}
              <div className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                {selectedTicket.status === 'chiuso' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      Questo ticket è stato chiuso.
                      {selectedTicket.closedAtMs > 0
                        ? ` (${formatDateTimeShort(selectedTicket.closedAtMs)})`
                        : ''}
                    </span>
                    {helpdeskRole.isOperator && (
                      <button
                        type="button"
                        disabled={updatingStatus}
                        onClick={() => handleWorkflowAction('reopen')}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-300"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Riapri per rispondere
                      </button>
                    )}
                  </div>
                ) : !helpdeskRole.isOperator ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                    <span className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span>
                        {helpdeskRole.isHelpdeskAdmin ? (
                          <>
                            Modalità <strong>Supervisione CED</strong>: visualizzi tutti i ticket aziendali. Solo gli operatori di <strong>{HELPDESK_GROUP_EMAIL}</strong> possono prendere in carico, rispondere o chiudere il ticket
                            {selectedTicket.assignedToName
                              ? ` · In carico a ${selectedTicket.assignedToName}`
                              : ''}
                            .
                          </>
                        ) : (
                          <>
                            Richiesta inviata a <strong>{HELPDESK_GROUP_EMAIL}</strong>. Solo i membri
                            del gruppo helpdesk possono rispondere o chiudere il ticket
                            {selectedTicket.assignedToName
                              ? ` · In carico a ${selectedTicket.assignedToName}`
                              : ''}
                            .
                          </>
                        )}
                      </span>
                    </span>
                  </div>
                ) : (
                  <form onSubmit={handleSendReply} className="space-y-2.5">
                    {replyFiles.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {replyFiles.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                          >
                            {item.previewUrl ? (
                              <img
                                src={item.previewUrl}
                                alt={item.file.name}
                                className="h-7 w-7 rounded object-cover"
                              />
                            ) : (
                              <FileIcon className="h-3.5 w-3.5 text-[#0F6CBD]" />
                            )}
                            <span className="max-w-[150px] truncate">{item.file.name}</span>
                            <button
                              type="button"
                              onClick={() => removeQueuedFile(item.id, setReplyFiles)}
                              className="text-slate-400 hover:text-red-600"
                              aria-label={`Rimuovi ${item.file.name}`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="relative">
                      <textarea
                        ref={replyTextareaRef}
                        rows={2}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        onPaste={(e) => handlePasteMedia(e, setReplyFiles)}
                        placeholder="Rispondi al richiedente (puoi incollare screenshot con Ctrl+V)..."
                        className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />

                      {replyEmojiOpen && (
                        <div className="absolute bottom-full left-0 z-30 mb-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                          <EmojiPickerPanel
                            onSelectEmoji={(em) =>
                              insertEmojiIntoTextarea(
                                em,
                                replyTextareaRef.current,
                                replyText,
                                setReplyText
                              )
                            }
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={replyImageInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files) appendFilesToQueue(e.target.files, setReplyFiles);
                            e.target.value = '';
                          }}
                        />
                        <input
                          ref={replyFileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files) appendFilesToQueue(e.target.files, setReplyFiles);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setReplyEmojiOpen((v) => !v)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title="Inserisci emoji"
                        >
                          <Smile className="h-3.5 w-3.5" />
                          Emoji
                        </button>
                        <button
                          type="button"
                          onClick={() => replyImageInputRef.current?.click()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title="Allega screenshot o immagine"
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          Immagine
                        </button>
                        <button
                          type="button"
                          onClick={() => replyFileInputRef.current?.click()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          title="Allega file"
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          Allegato
                        </button>
                      </div>

                      <button
                        type="submit"
                        disabled={sendingReply || (!replyText.trim() && replyFiles.length === 0)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                      >
                        {sendingReply ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        {sendingReply ? 'Invio...' : 'Invia risposta'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* New Ticket Modal */}
      {newModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creatingTicket) setNewModalOpen(false);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Nuovo ticket di assistenza
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Inviato unicamente al gruppo <strong>{HELPDESK_GROUP_EMAIL}</strong> · Stato iniziale: Nuovo
                </p>
              </div>
              <button
                type="button"
                disabled={creatingTicket}
                onClick={() => setNewModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Oggetto richiesta *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Es. Stampante ufficio amministrazione non raggiunge la rete"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Categoria
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as TicketCategory)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {TICKET_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Priorità
                  </label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as TicketPriority)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {TICKET_PRIORITIES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="relative">
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Descrizione del problema (supporta emoji e Ctrl+V per incollare screenshot)
                </label>
                <textarea
                  ref={newTextareaRef}
                  rows={5}
                  maxLength={10000}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  onPaste={(e) => handlePasteMedia(e, setNewFiles)}
                  placeholder="Descrivi cosa sta succedendo, eventuali messaggi di errore o incolla uno screenshot..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />

                {newEmojiOpen && (
                  <div className="absolute bottom-12 left-0 z-30 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <EmojiPickerPanel
                      onSelectEmoji={(em) =>
                        insertEmojiIntoTextarea(em, newTextareaRef.current, newBody, setNewBody)
                      }
                    />
                  </div>
                )}
              </div>

              {newFiles.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Allegati pronti ({newFiles.length}/10)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {newFiles.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        {item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="h-8 w-8 rounded object-cover"
                          />
                        ) : (
                          <FileIcon className="h-4 w-4 text-[#0F6CBD]" />
                        )}
                        <div className="min-w-0">
                          <p className="max-w-[160px] truncate font-medium">{item.file.name}</p>
                          <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {formatBytes(item.file.size)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeQueuedFile(item.id, setNewFiles)}
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Rimuovi ${item.file.name}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {createError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={newImageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) appendFilesToQueue(e.target.files, setNewFiles);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={newFileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) appendFilesToQueue(e.target.files, setNewFiles);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setNewEmojiOpen((v) => !v)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Smile className="h-3.5 w-3.5" />
                    Emoji
                  </button>
                  <button
                    type="button"
                    onClick={() => newImageInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Immagine
                  </button>
                  <button
                    type="button"
                    onClick={() => newFileInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    Allegato
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={creatingTicket}
                    onClick={() => setNewModalOpen(false)}
                    className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={creatingTicket}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {creatingTicket ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {creatingTicket ? 'Invio in corso...' : 'Invia ticket'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Helpdesk Operators Management Modal */}
      {teamModalOpen && canManageOperators && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTeamModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Membri autorizzati {HELPDESK_GROUP_EMAIL}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Possono prendere in carico, rispondere e chiudere tutti i ticket.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTeamModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="zeno-scroll max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {operators.map((op) => (
                  <div
                    key={op.email}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar name={op.displayName} email={op.email} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-white">
                          {op.displayName}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {op.email}
                        </p>
                      </div>
                    </div>
                    {op.isDefault ? (
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        Predefinito
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRemoveOperator(op.email)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        title={`Rimuovi ${op.email}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddOperator} className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Aggiungi membro di {HELPDESK_GROUP_EMAIL}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <EmailContactInput
                    type="email"
                    required
                    value={opEmailInput}
                    onChange={setOpEmailInput}
                    contacts={contacts}
                    onSelectContact={(c) => {
                      if (!opNameInput.trim() && c.name?.trim() && c.name.trim().toLowerCase() !== c.email.trim().toLowerCase()) {
                        setOpNameInput(c.name.trim());
                      }
                    }}
                    placeholder="email@indaco-servizi.eu"
                    inputClassName="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={opNameInput}
                    onChange={(e) => setOpNameInput(e.target.value)}
                    placeholder="Nome operatore (opzionale)"
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingOperator}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {savingOperator ? 'Salvataggio...' : 'Aggiungi operatore'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxImage(null);
          }}
        >
          <div className="mb-3 flex w-full max-w-4xl items-center justify-between text-white">
            <span className="truncate text-sm font-semibold">{lightboxImage.name}</span>
            <div className="flex items-center gap-2">
              <a
                href={lightboxImage.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Apri su Drive
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20"
                aria-label="Chiudi anteprima"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name}
            className="max-h-[82vh] max-w-full rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
