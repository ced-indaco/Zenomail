import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  MessagesSquare,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Smile,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  getThread,
  listThreads,
  ThreadSummary,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { WorkspaceContact } from '../lib/workspaceApis';
import {
  isInternalWorkspaceDomain,
  normalizeEmailKey,
  ZenoPresenceStatus,
} from '../lib/presenceService';
import {
  addSharedThreadComment,
  deleteSharedThread,
  refreshSharedThreadEmailSnapshots,
  SharedThreadStatus,
  subscribeSharedThreadComments,
  subscribeSharedThreads,
  updateSharedThreadParticipants,
  updateSharedThreadStatus,
  ZenoSharedThread,
  ZenoSharedThreadComment,
} from '../lib/sharedThreadsService';
import { ComposeInitialState } from './ComposeModal';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { ShareThreadModal } from './ShareThreadModal';
import { UserAvatar } from './UserAvatar';

interface ThreadsViewProps {
  token: string;
  isMobile: boolean;
  userUid: string;
  userEmail: string;
  userName: string;
  contacts: WorkspaceContact[];
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  openSharedThreadRequest?: { threadDocId: string; nonce: number } | null;
  onOpenThreadInMail: (gmailThreadId: string) => void;
  onReplyToCustomer: (initial: ComposeInitialState) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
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

function formatThreadError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const raw = err.message?.trim() || '';
  if (!raw) return fallback;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) {
        if (/permission|insufficient/i.test(parsed.error)) {
          return 'Permessi insufficienti sul database Discussioni. Verifica l’accesso o riprova.';
        }
        return String(parsed.error);
      }
    } catch {
      // ignore JSON parse failure
    }
  }
  return raw;
}

export const ThreadsView: React.FC<ThreadsViewProps> = ({
  token,
  isMobile,
  userUid,
  userEmail,
  userName,
  contacts,
  presenceByEmail,
  openSharedThreadRequest,
  onOpenThreadInMail,
  onReplyToCustomer,
  onAuthExpired,
  onNotify,
}) => {
  const cleanSelfEmail = normalizeEmailKey(userEmail);

  const [threads, setThreads] = useState<ZenoSharedThread[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [threadsError, setThreadsError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | SharedThreadStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [comments, setComments] = useState<ZenoSharedThreadComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);

  const [emailContextExpanded, setEmailContextExpanded] = useState(true);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [syncingEmail, setSyncingEmail] = useState(false);
  const [deletingConfirm, setDeletingConfirm] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);

  // @Mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Participants modal state (owner only)
  const [participantsModalOpen, setParticipantsModalOpen] = useState(false);
  const [editParticipantsEmails, setEditParticipantsEmails] = useState<string[]>([]);
  const [participantSearch, setParticipantSearch] = useState('');
  const [savingParticipants, setSavingParticipants] = useState(false);

  // Quick "Condividi email" picker modal inside Threads
  const [pickMailModalOpen, setPickMailModalOpen] = useState(false);
  const [recentMailThreads, setRecentMailThreads] = useState<ThreadSummary[]>([]);
  const [loadingRecentMail, setLoadingRecentMail] = useState(false);
  const [pickMailSearch, setPickMailSearch] = useState('');
  const [shareModalTarget, setShareModalTarget] = useState<ThreadSummary | null>(null);

  const commentInputRef = useRef<HTMLTextAreaElement>(null);
  const commentsScrollRef = useRef<HTMLDivElement>(null);
  const commentsEndRef = useRef<HTMLDivElement>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Real-time subscription to shared threads
  useEffect(() => {
    setLoadingThreads(true);
    setThreadsError(null);
    const unsub = subscribeSharedThreads({
      userEmail: cleanSelfEmail,
      onUpdate: (list) => {
        setThreads(list);
        setThreadsError(null);
        setLoadingThreads(false);
        setSelectedId((prev) => {
          if (prev && list.some((t) => t.id === prev)) return prev;
          return !isMobile && list.length > 0 ? list[0].id : null;
        });
      },
      onError: (err) => {
        setLoadingThreads(false);
        setThreadsError(formatThreadError(err, 'Impossibile caricare i thread condivisi.'));
      },
    });
    return () => unsub();
  }, [cleanSelfEmail, userUid, isMobile, refreshTick]);

  // Honor external request to open a specific shared thread
  useEffect(() => {
    if (openSharedThreadRequest?.threadDocId) {
      setSelectedId(openSharedThreadRequest.threadDocId);
      setStatusFilter('all');
    }
  }, [openSharedThreadRequest]);

  const selectedThread = useMemo(
    () => threads.find((t) => t.id === selectedId) || null,
    [threads, selectedId]
  );

  useEffect(() => {
    setDeletingConfirm(false);
    setEmailContextExpanded(true);
  }, [selectedId]);

  // Real-time subscription to comments on the selected thread
  useEffect(() => {
    if (!selectedId) {
      setComments([]);
      return;
    }
    setLoadingComments(true);
    const unsub = subscribeSharedThreadComments(
      selectedId,
      (items) => {
        setComments(items);
        setLoadingComments(false);
      },
      (err) => {
        setLoadingComments(false);
        onNotify(formatThreadError(err, 'Impossibile caricare i commenti interni.'), 'error');
      }
    );
    return () => unsub();
  }, [selectedId, onNotify]);

  useEffect(() => {
    if (comments.length > 0) {
      const el = commentsScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    }
  }, [comments.length, selectedId]);

  const counts = useMemo(() => {
    return {
      all: threads.length,
      aperto: threads.filter((t) => t.status === 'aperto').length,
      risolto: threads.filter((t) => t.status === 'risolto').length,
    };
  }, [threads]);

  const visibleThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return threads.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.subject.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q) ||
        t.customerEmail.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.lastCommentPreview.toLowerCase().includes(q) ||
        t.participants.some(
          (p) =>
            p.displayName.toLowerCase().includes(q) ||
            p.email.toLowerCase().includes(q)
        )
      );
    });
  }, [threads, statusFilter, searchQuery]);

  // Mention suggestions when typing `@...`
  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null || !selectedThread) return [];
    const q = mentionQuery.toLowerCase();
    return selectedThread.participants
      .filter((p) => p.email !== cleanSelfEmail)
      .filter(
        (p) =>
          !q ||
          p.displayName.toLowerCase().includes(q) ||
          p.email.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [mentionQuery, selectedThread, cleanSelfEmail]);

  const handleCommentInputChange = (val: string) => {
    setCommentText(val);
    const el = commentInputRef.current;
    const cursor = el?.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]{0,30})$/);
    if (match) {
      setMentionQuery(match[1]);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (displayName: string) => {
    const el = commentInputRef.current;
    const cursor = el?.selectionStart ?? commentText.length;
    const beforeCursor = commentText.slice(0, cursor);
    const afterCursor = commentText.slice(cursor);
    const replacedBefore = beforeCursor.replace(/@([^\s@]{0,30})$/, `@${displayName} `);
    const next = replacedBefore + afterCursor;
    setCommentText(next);
    setMentionQuery(null);
    window.requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replacedBefore.length, replacedBefore.length);
      }
    });
  };

  const insertEmoji = (emoji: string) => {
    const el = commentInputRef.current;
    if (!el) {
      setCommentText((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? commentText.length;
    const end = el.selectionEnd ?? commentText.length;
    const next = commentText.slice(0, start) + emoji + commentText.slice(end);
    setCommentText(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSendComment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedThread || sendingComment || !commentText.trim()) return;
    setSendingComment(true);
    try {
      await addSharedThreadComment({
        thread: selectedThread,
        body: commentText,
        authorDisplayName: userName,
      });
      setCommentText('');
      setMentionQuery(null);
      setEmojiOpen(false);
    } catch (err) {
      onNotify(formatThreadError(err, 'Impossibile inviare il commento interno.'), 'error');
    } finally {
      setSendingComment(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!selectedThread || updatingStatus) return;
    const nextStatus: SharedThreadStatus =
      selectedThread.status === 'risolto' ? 'aperto' : 'risolto';
    setUpdatingStatus(true);
    try {
      await updateSharedThreadStatus({
        thread: selectedThread,
        nextStatus,
        actorDisplayName: userName,
      });
      onNotify(
        nextStatus === 'risolto'
          ? 'Discussione segnata come risolta.'
          : 'Discussione riaperta.',
        'success'
      );
    } catch (err) {
      onNotify(formatThreadError(err, 'Impossibile aggiornare lo stato.'), 'error');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSyncEmailFromGmail = async () => {
    if (!selectedThread || !token || syncingEmail) return;
    setSyncingEmail(true);
    try {
      const liveThread = await getThread(token, selectedThread.gmailThreadId);
      await refreshSharedThreadEmailSnapshots({
        sharedThread: selectedThread,
        liveGmailThread: liveThread,
      });
      onNotify('Messaggi email aggiornati dal tuo Gmail.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          formatThreadError(err, 'Impossibile sincronizzare i nuovi messaggi email.'),
          'error'
        );
      }
    } finally {
      setSyncingEmail(false);
    }
  };

  const handleDeleteThread = async () => {
    if (!selectedThread || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteSharedThread(selectedThread);
      setSelectedId(null);
      setDeletingConfirm(false);
      onNotify('Thread condiviso eliminato.', 'success');
    } catch (err) {
      onNotify(formatThreadError(err, 'Impossibile eliminare il thread condiviso.'), 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const openManageParticipants = () => {
    if (!selectedThread) return;
    setEditParticipantsEmails(
      selectedThread.participants
        .map((p) => p.email)
        .filter((em) => em !== cleanSelfEmail)
    );
    setParticipantSearch('');
    setParticipantsModalOpen(true);
  };

  const handleSaveParticipants = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedThread || savingParticipants) return;
    setSavingParticipants(true);
    try {
      await updateSharedThreadParticipants({
        thread: selectedThread,
        teammateEmails: editParticipantsEmails,
        contacts,
        actorDisplayName: userName,
      });
      setParticipantsModalOpen(false);
      onNotify('Partecipanti aggiornati.', 'success');
    } catch (err) {
      onNotify(formatThreadError(err, 'Impossibile aggiornare i partecipanti.'), 'error');
    } finally {
      setSavingParticipants(false);
    }
  };

  const openPickRecentEmailModal = async () => {
    setPickMailModalOpen(true);
    setPickMailSearch('');
    if (!token) return;
    setLoadingRecentMail(true);
    try {
      const res = await listThreads(token, { labelIds: ['INBOX'], maxResults: 20 });
      setRecentMailThreads(res.threads);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify('Impossibile caricare le email recenti da Gmail.', 'error');
      }
    } finally {
      setLoadingRecentMail(false);
    }
  };

  const handleSelectMailToShare = async (summary: ThreadSummary) => {
    setPickMailModalOpen(false);
    try {
      const full =
        summary.messages && summary.messages.length > 0
          ? summary
          : await getThread(token, summary.id);
      setShareModalTarget(full);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else setShareModalTarget(summary);
    }
  };

  const participantContactSuggestions = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    const seen = new Set<string>();
    const list: { email: string; name: string }[] = [];
    for (const c of contacts) {
      const em = normalizeEmailKey(c.email || '');
      if (!em || em === cleanSelfEmail || seen.has(em) || editParticipantsEmails.includes(em)) {
        continue;
      }
      seen.add(em);
      if (q) {
        const hay = `${c.name || ''} ${em} ${c.organization || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      } else if (!isInternalWorkspaceDomain(em)) {
        continue;
      }
      list.push({ email: em, name: c.name || em.split('@')[0] });
    }
    return list.slice(0, 10);
  }, [contacts, participantSearch, cleanSelfEmail, editParticipantsEmails]);

  const filteredRecentMails = useMemo(() => {
    const q = pickMailSearch.trim().toLowerCase();
    if (!q) return recentMailThreads;
    return recentMailThreads.filter(
      (t) =>
        (t.lastMessage.subject || '').toLowerCase().includes(q) ||
        (t.lastMessage.fromName || '').toLowerCase().includes(q) ||
        (t.lastMessage.fromEmail || '').toLowerCase().includes(q) ||
        (t.snippet || '').toLowerCase().includes(q)
    );
  }, [recentMailThreads, pickMailSearch]);

  const isOwner = Boolean(selectedThread && selectedThread.ownerUid === userUid);
  const showDetailOnMobile = isMobile && Boolean(selectedThread);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      {/* Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessagesSquare className="h-5 w-5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <h1 className="font-display truncate text-base font-bold text-slate-900 dark:text-white">
              Discussioni
            </h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            Condivisione email dei clienti e discussioni private del team senza inoltri esterni
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            disabled={loadingThreads}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Ricarica discussioni condivise"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingThreads ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
          <button
            type="button"
            onClick={() => void openPickRecentEmailModal()}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0]"
          >
            <Plus className="h-4 w-4" />
            Condividi email
          </button>
        </div>
      </div>

      {threadsError && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{threadsError}</span>
        </div>
      )}

      {/* Master-Detail Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left List */}
        <aside
          className={`${
            showDetailOnMobile ? 'hidden' : 'flex'
          } w-full flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:w-[370px] md:shrink-0 lg:w-[400px]`}
        >
          <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca oggetto, cliente, collega..."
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

            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
              {(
                [
                  { id: 'all', label: 'Tutti', count: counts.all },
                  { id: 'aperto', label: 'Aperti', count: counts.aperto },
                  { id: 'risolto', label: 'Risolti', count: counts.risolto },
                ] as { id: 'all' | SharedThreadStatus; label: string; count: number }[]
              ).map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    <span className="font-mono text-[11px] opacity-75 tabular-nums">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
            {loadingThreads ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-20 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70"
                  />
                ))}
              </div>
            ) : visibleThreads.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <MessagesSquare className="h-9 w-9 text-slate-300 dark:text-slate-600" />
                <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {threads.length === 0
                    ? 'Nessun thread condiviso'
                    : 'Nessun thread corrisponde ai filtri'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Condividi un’email ricevuta da un cliente per discuterne in privato con i tuoi colleghi.
                </p>
                <button
                  type="button"
                  onClick={() => void openPickRecentEmailModal()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Condividi email
                </button>
              </div>
            ) : (
              visibleThreads.map((th) => {
                const selected = th.id === selectedId;
                const preview = th.lastCommentPreview || th.snippet;
                return (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => setSelectedId(th.id)}
                    className={`flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors ${
                      selected
                        ? 'bg-sky-50/90 dark:bg-sky-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate font-medium">
                        {th.customerName || th.customerEmail || th.ownerName}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          th.status === 'risolto'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-[#0F6CBD] dark:text-[#479EF5]'
                        }`}
                      >
                        {th.status === 'risolto' ? 'Risolto' : 'Aperto'}
                      </span>
                    </div>

                    <p className="line-clamp-1 text-sm font-semibold text-slate-900 dark:text-white">
                      {th.subject}
                    </p>

                    {preview && (
                      <p className="line-clamp-1 text-xs text-slate-600 dark:text-slate-300">
                        {th.lastCommentAuthor ? `${th.lastCommentAuthor}: ` : ''}
                        {preview}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {th.ownerName}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{th.participants.length}</span>{' '}
                        partecipanti
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{th.commentCount}</span> commenti
                      </span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums">
                        {formatDateTimeShort(th.updatedAtMs)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Detail & Internal Comment Stream */}
        <section
          className={`${
            isMobile && !showDetailOnMobile ? 'hidden' : 'flex'
          } min-w-0 flex-1 flex-col bg-[#F5F7FA] dark:bg-[#0B1120]`}
        >
          {!selectedThread ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <MessagesSquare className="h-12 w-12 text-slate-300 dark:text-slate-700" />
              <h2 className="mt-3 text-base font-semibold text-slate-700 dark:text-slate-200">
                Seleziona un thread o condividine uno nuovo
              </h2>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                I colleghi invitati possono leggere le email del cliente e commentare internamente in tempo reale, senza inoltrare messaggi e senza esporre note al cliente.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="border-b border-slate-200 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {isMobile && (
                      <button
                        type="button"
                        onClick={() => setSelectedId(null)}
                        className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        aria-label="Torna alla lista Discussioni"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            selectedThread.status === 'risolto'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[#0F6CBD] dark:text-[#479EF5]'
                          }`}
                        >
                          {selectedThread.status === 'risolto' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5" />
                          )}
                          {selectedThread.status === 'risolto' ? 'Risolto' : 'Aperto'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <Lock className="h-3 w-3" />
                          Spazio privato team
                        </span>
                        {selectedThread.customerEmail && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">
                              Cliente: <strong className="font-medium text-slate-700 dark:text-slate-200">{selectedThread.customerName || selectedThread.customerEmail}</strong> ({selectedThread.customerEmail})
                            </span>
                          </>
                        )}
                      </div>

                      <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                        {selectedThread.subject}
                      </h2>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          Condiviso da{' '}
                          <strong className="font-medium text-slate-700 dark:text-slate-200">
                            {selectedThread.ownerName}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Partecipanti:{' '}
                          {selectedThread.participants.map((p) => p.displayName).join(', ')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {selectedThread.customerEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          const lastSnap =
                            selectedThread.emailSnapshots[selectedThread.emailSnapshots.length - 1];
                          const replyTo =
                            selectedThread.customerEmail || lastSnap?.fromEmail || '';
                          const subjectClean = selectedThread.subject.startsWith('Re:')
                            ? selectedThread.subject
                            : `Re: ${selectedThread.subject}`;
                          onReplyToCustomer({
                            mode: 'reply',
                            to: replyTo,
                            subject: subjectClean,
                            threadId: isOwner ? selectedThread.gmailThreadId : undefined,
                          });
                        }}
                        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        title="Rispondi al cliente via Gmail (senza includere i commenti interni)"
                      >
                        <Reply className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        Rispondi al cliente
                      </button>
                    )}

                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenThreadInMail(selectedThread.gmailThreadId)}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Apri la conversazione originale nella tua Posta"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Apri in Posta
                        </button>

                        <button
                          type="button"
                          disabled={syncingEmail}
                          onClick={() => void handleSyncEmailFromGmail()}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Aggiorna le email del cliente dal tuo Gmail"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5] ${
                              syncingEmail ? 'animate-spin' : ''
                            }`}
                          />
                          Sincronizza
                        </button>

                        <button
                          type="button"
                          onClick={openManageParticipants}
                          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Aggiungi o rimuovi colleghi partecipanti"
                        >
                          <Users className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Partecipanti ({selectedThread.participants.length})
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => void handleToggleStatus()}
                      className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        selectedThread.status === 'risolto'
                          ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      {selectedThread.status === 'risolto' ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" />
                          Riapri
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Segna risolto
                        </>
                      )}
                    </button>

                    {isOwner && !deletingConfirm && (
                      <button
                        type="button"
                        onClick={() => setDeletingConfirm(true)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        title="Elimina thread condiviso"
                        aria-label="Elimina thread condiviso"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {isOwner && deletingConfirm && (
                      <div className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 dark:border-red-900/60 dark:bg-red-950/40">
                        <span className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                          Eliminare?
                        </span>
                        <button
                          type="button"
                          disabled={deletingBusy}
                          onClick={() => void handleDeleteThread()}
                          className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          Sì
                        </button>
                        <button
                          type="button"
                          disabled={deletingBusy}
                          onClick={() => setDeletingConfirm(false)}
                          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-white dark:text-slate-300"
                        >
                          No
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Scrollable Split Body: Customer Email Snapshot + Private Team Comments */}
              <div ref={commentsScrollRef} className="zeno-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
                {/* Customer Email Context Accordion */}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setEmailContextExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Mail className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span className="truncate">
                        Email originale del cliente (
                        <span className="font-mono tabular-nums">
                          {selectedThread.emailSnapshots.length}
                        </span>{' '}
                        {selectedThread.emailSnapshots.length === 1 ? 'messaggio' : 'messaggi'})
                      </span>
                    </div>
                    {emailContextExpanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    )}
                  </button>

                  {emailContextExpanded && (
                    <div className="divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                      {selectedThread.emailSnapshots.map((snap) => (
                        <div key={snap.id} className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex min-w-0 items-center gap-2">
                              <UserAvatar
                                name={snap.fromName || snap.fromEmail}
                                email={snap.fromEmail}
                                presenceStatus={
                                  snap.fromEmail ? presenceByEmail?.[snap.fromEmail] : undefined
                                }
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-slate-900 dark:text-white">
                                  {snap.fromName || snap.fromEmail}
                                  {snap.fromEmail && snap.fromName !== snap.fromEmail && (
                                    <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                                      &lt;{snap.fromEmail}&gt;
                                    </span>
                                  )}
                                </p>
                                {snap.to && (
                                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                    A: {snap.to}
                                    {snap.cc ? ` · CC: ${snap.cc}` : ''}
                                  </p>
                                )}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatDateTimeShort(snap.dateMs)}
                            </span>
                          </div>

                          <div className="mt-2.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                            {snap.bodyText || '(Messaggio vuoto)'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Internal Discussion Divider */}
                <div className="flex items-center gap-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Discussione interna del team (privata)
                  </span>
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                </div>

                {/* Comments Stream */}
                {loadingComments ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Caricamento commenti interni...
                  </div>
                ) : comments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 px-6 py-8 text-center dark:border-slate-700 dark:bg-slate-900/40">
                    <MessageSquare className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Ancora nessun commento interno
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Scrivi qui sotto per confrontarti con il team o menziona un collega con @nome.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {comments.map((cm) => {
                      if (cm.kind !== 'comment') {
                        return (
                          <div
                            key={cm.id}
                            className="flex items-center justify-center gap-2 py-1 text-center text-[11px] text-slate-500 dark:text-slate-400"
                          >
                            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 dark:border-slate-800 dark:bg-slate-900">
                              {cm.body} ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatDateTimeShort(cm.createdAtMs)}
                              </span>
                            </span>
                          </div>
                        );
                      }

                      const isMine = cm.authorEmail === cleanSelfEmail;
                      return (
                        <div
                          key={cm.id}
                          className={`flex gap-3 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}
                        >
                          <UserAvatar
                            name={cm.authorName}
                            email={cm.authorEmail}
                            presenceStatus={presenceByEmail?.[cm.authorEmail]}
                            size="sm"
                          />
                          <div
                            className={`max-w-[85%] rounded-xl border p-3.5 md:max-w-[75%] ${
                              isMine
                                ? 'border-sky-200 bg-sky-50/75 dark:border-sky-900/70 dark:bg-sky-950/35'
                                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                            }`}
                          >
                            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {cm.authorName}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {formatDateTimeShort(cm.createdAtMs)}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                              {cm.body}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div ref={commentsEndRef} />
              </div>

              {/* Bottom Private Comment Composer */}
              <div className="relative border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                {/* @Mention Autocomplete Dropdown */}
                {mentionSuggestions.length > 0 && (
                  <div className="mb-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-950">
                    <div className="border-b border-slate-100 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:border-slate-800">
                      Menziona un collega nel thread
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {mentionSuggestions.map((p) => (
                        <button
                          key={p.emailHash}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            insertMention(p.displayName);
                          }}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-800"
                        >
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {p.displayName}
                          </span>
                          <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {p.email}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {emojiOpen && (
                  <div className="mb-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-lg dark:border-slate-700 dark:bg-slate-950">
                    <EmojiPickerPanel
                      onSelectEmoji={(em) => insertEmoji(em)}
                      maxHeightClass="max-h-44"
                    />
                  </div>
                )}

                <form onSubmit={handleSendComment} className="space-y-2">
                  <textarea
                    ref={commentInputRef}
                    rows={2}
                    value={commentText}
                    onChange={(e) => handleCommentInputChange(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendComment();
                      }
                    }}
                    placeholder="Scrivi un commento interno per il team (visibile solo ai partecipanti · usa @ per menzionare)..."
                    className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEmojiOpen((v) => !v)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <Smile className="h-3.5 w-3.5" />
                        Emoji
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = commentText
                            ? `${commentText}${commentText.endsWith(' ') ? '' : ' '}@`
                            : '@';
                          setCommentText(next);
                          setMentionQuery('');
                          window.requestAnimationFrame(() =>
                            commentInputRef.current?.focus({ preventScroll: true })
                          );
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <AtSign className="h-3.5 w-3.5" />
                        Menziona
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={sendingComment || !commentText.trim()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                    >
                      {sendingComment ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Invia commento
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Participants Management Modal (Owner Only) */}
      {participantsModalOpen && selectedThread && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingParticipants) setParticipantsModalOpen(false);
          }}
        >
          <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-sm font-bold">Gestisci partecipanti</h3>
              </div>
              <button
                type="button"
                onClick={() => setParticipantsModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveParticipants} className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5">
              <div className="flex flex-wrap gap-1.5">
                {editParticipantsEmails.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() =>
                      setEditParticipantsEmails((prev) => prev.filter((item) => item !== em))
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                  >
                    <span className="max-w-[200px] truncate">{em}</span>
                    <X className="h-3 w-3 shrink-0" />
                  </button>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={participantSearch}
                  onChange={(e) => setParticipantSearch(e.target.value)}
                  placeholder="Aggiungi collega o email..."
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmailKey(participantSearch)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizeEmailKey(participantSearch);
                      if (clean && clean !== cleanSelfEmail && !editParticipantsEmails.includes(clean)) {
                        setEditParticipantsEmails((prev) => [...prev, clean]);
                        setParticipantSearch('');
                      }
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:text-[#479EF5]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Aggiungi
                  </button>
                )}
              </div>

              {participantContactSuggestions.length > 0 && (
                <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800 zeno-scroll">
                  {participantContactSuggestions.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      onClick={() => {
                        setEditParticipantsEmails((prev) => [...prev, p.email]);
                        setParticipantSearch('');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-800"
                    >
                      <span className="truncate font-medium">
                        {p.name} <span className="text-slate-400">({p.email})</span>
                      </span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] opacity-60" />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setParticipantsModalOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={savingParticipants}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
                >
                  {savingParticipants && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Salva
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pick Recent Email from Inbox Modal */}
      {pickMailModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPickMailModalOpen(false);
          }}
        >
          <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h3 className="font-display text-sm font-bold">Scegli email da aggiungere a Discussione</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Seleziona una conversazione dalla Posta in arrivo
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickMailModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={pickMailSearch}
                  onChange={(e) => setPickMailSearch(e.target.value)}
                  placeholder="Filtra per mittente o oggetto..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {loadingRecentMail ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Caricamento email dalla Posta...
                </div>
              ) : filteredRecentMails.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Nessuna email recente trovata.
                </div>
              ) : (
                filteredRecentMails.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void handleSelectMailToShare(m)}
                    className="flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-sky-50/70 dark:hover:bg-slate-800/70"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-slate-900 dark:text-white">
                        {m.lastMessage.fromName || m.lastMessage.fromEmail}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                        {formatDateTimeShort(m.lastMessage.internalDate)}
                      </span>
                    </div>
                    <p className="truncate text-xs font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                      {m.lastMessage.subject || '(senza oggetto)'}
                    </p>
                    <p className="line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {m.snippet || m.lastMessage.snippet}
                    </p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Share Modal */}
      <ShareThreadModal
        open={Boolean(shareModalTarget)}
        thread={shareModalTarget}
        userEmail={userEmail}
        userName={userName}
        contacts={contacts}
        presenceByEmail={presenceByEmail}
        onClose={() => setShareModalTarget(null)}
        onShared={(sharedThreadId, updatedExisting) => {
          setShareModalTarget(null);
          setSelectedId(sharedThreadId);
          setStatusFilter('all');
          onNotify(
            updatedExisting
              ? 'Discussione aggiornata con i nuovi partecipanti.'
              : 'Email aggiunta allo spazio privato Discussioni.',
            'success'
          );
        }}
        onNotify={onNotify}
      />
    </div>
  );
};
