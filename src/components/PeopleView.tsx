import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Info,
  Loader2,
  Mail,
  MailOpen,
  Maximize2,
  MessageSquare,
  Paperclip,
  Presentation,
  Reply,
  ReplyAll,
  Search,
  Send,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { type EmailAttachment, type ParsedMessage, type ThreadSummary } from '../lib/gmailApi';
import { type ZenoEmailLifecycle } from '../lib/lifecycleService';
import { type FollowUpItem } from '../lib/followUpService';
import { type WorkspaceContact } from '../lib/workspaceApis';
import { type ZenoPresenceStatus } from '../lib/presenceService';
import { type ZenoCollabDraft } from '../lib/liveEmailService';
import {
  buildMeaningfulPeoplePreview,
  buildPeopleConversationGroups,
  derivePeopleContextInsights,
  detectPeoplePecKind,
  extractPeopleSharedFiles,
  filterAndSortPeopleGroups,
  formatPeopleDayDivider,
  formatPeopleTimestamp,
  type PeopleConversationGroup,
  type PeopleFilterTab,
  type PeopleSortMode,
  type PeopleTimelineMessage,
} from '../lib/peopleView';
import { UserAvatar } from './UserAvatar';
import {
  computeEmailMessageTickState,
  MessageStatusTicks,
} from './MessageStatusTicks';

export interface PeopleReplyRequest {
  mode: 'reply' | 'replyAll';
  message: ParsedMessage;
  threadId: string;
  bodyText: string;
  ccOverride?: string;
  bccOverride?: string;
  useCollabDraft: boolean;
  existingCollabDraft?: ZenoCollabDraft | null;
}

export interface PeopleInlineSendResult {
  ok: boolean;
  threadId?: string;
  error?: string;
}

export interface PeopleViewProps {
  isMobile?: boolean;
  threads: ThreadSummary[];
  userEmail: string;
  selfPhotoUrl?: string | null;
  contacts: WorkspaceContact[];
  lifecycles: ZenoEmailLifecycle[];
  followUps: FollowUpItem[];
  collabDrafts: ZenoCollabDraft[];
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onSendInlineReply?: (req: PeopleReplyRequest) => Promise<PeopleInlineSendResult>;
  onComposeReply: (req: PeopleReplyRequest) => void;
  onOpenCollabDraft?: (draft: ZenoCollabDraft) => void;
  onOpenLifecycleCase?: (caseId: string) => void;
  onStartChat?: (email: string, name?: string) => void;
  onDownloadAttachment?: (messageId: string, att: EmailAttachment) => void;
  onSetThreadsReadState?: (
    threadIds: string[],
    markAsRead: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onClosePeopleView?: () => void;
  /** Optional read-only thread opener when the user wants full HTML view in Classic/Gmail. */
  onOpenThreadInStandardView?: (threadId: string) => void;
}

function getWorkspaceIcon(kind: 'document' | 'spreadsheets' | 'presentation') {
  if (kind === 'spreadsheets') {
    return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (kind === 'presentation') {
    return <Presentation className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  return <FileText className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />;
}

function formatStageDotColor(color?: string): string {
  switch (color) {
    case 'emerald':
      return 'bg-emerald-500';
    case 'amber':
      return 'bg-amber-500';
    case 'rose':
      return 'bg-rose-500';
    case 'violet':
      return 'bg-violet-500';
    case 'teal':
      return 'bg-teal-500';
    case 'slate':
      return 'bg-slate-400';
    default:
      return 'bg-[#0F6CBD] dark:bg-[#479EF5]';
  }
}

export const PeopleView: React.FC<PeopleViewProps> = ({
  isMobile = false,
  threads,
  userEmail,
  selfPhotoUrl,
  contacts,
  lifecycles,
  followUps,
  collabDrafts,
  presenceByEmail,
  onSendInlineReply,
  onComposeReply,
  onOpenCollabDraft,
  onOpenLifecycleCase,
  onStartChat,
  onDownloadAttachment,
  onSetThreadsReadState,
  onOpenThreadInStandardView,
}) => {
  const [filterTab, setFilterTab] = useState<PeopleFilterTab>('people');
  const [sortMode, setSortMode] = useState<PeopleSortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const [replyMode, setReplyMode] = useState<'reply' | 'replyAll'>('reply');
  const [composerText, setComposerText] = useState('');
  const [showInlineCcFields, setShowInlineCcFields] = useState(false);
  const [inlineCc, setInlineCc] = useState('');
  const [inlineBcc, setInlineBcc] = useState('');
  const [sendingInline, setSendingInline] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [readBusyGroupKey, setReadBusyGroupKey] = useState<string | null>(null);
  const [readActionError, setReadActionError] = useState<string | null>(null);
  const [optimisticReadOverrides, setOptimisticReadOverrides] = useState<Record<string, boolean>>({});
  const [collabToggleOn, setCollabToggleOn] = useState(false);
  const [contextPanelOpen, setContextPanelOpen] = useState(!isMobile);
  const [textFocusMode, setTextFocusMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'timeline' | 'context'>('list');
  const [groupTransitionNotice, setGroupTransitionNotice] = useState<{
    threadId: string;
    targetGroupKey: string;
    displayName: string;
    addedEmails: string[];
  } | null>(null);

  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevThreadKindRef = useRef<
    Map<string, { kind: 'person' | 'group'; groupKey: string; displayName: string }>
  >(new Map());

  // Pure in-memory grouping over the already loaded threads array (zero network/Firestore calls)
  const allGroups = useMemo(
    () =>
      buildPeopleConversationGroups({
        threads,
        userEmail,
        contacts,
        lifecycles,
        collabDrafts,
      }),
    [threads, userEmail, contacts, lifecycles, collabDrafts]
  );

  const tabCounts = useMemo(
    () => ({
      people: allGroups.filter((g) => g.kind === 'person').length,
      groups: allGroups.filter((g) => g.kind === 'group').length,
      projects: allGroups.filter((g) => g.linkedLifecycles.length > 0).length,
    }),
    [allGroups]
  );

  const visibleGroups = useMemo(
    () => filterAndSortPeopleGroups(allGroups, filterTab, sortMode, searchQuery),
    [allGroups, filterTab, sortMode, searchQuery]
  );

  // Keep selected group valid when switching filters or reloading threads in memory
  useEffect(() => {
    if (visibleGroups.length === 0) {
      setSelectedGroupKey(null);
      return;
    }
    if (!selectedGroupKey || !visibleGroups.some((g) => g.groupKey === selectedGroupKey)) {
      setSelectedGroupKey(visibleGroups[0].groupKey);
    }
  }, [visibleGroups, selectedGroupKey]);

  const selectedGroup: PeopleConversationGroup | null = useMemo(
    () => visibleGroups.find((g) => g.groupKey === selectedGroupKey) || null,
    [visibleGroups, selectedGroupKey]
  );

  // Reset transient composer state when switching active conversation
  useEffect(() => {
    setComposerText('');
    setInlineCc('');
    setInlineBcc('');
    setShowInlineCcFields(false);
    setInlineError(null);
    setReadActionError(null);
    setCollabToggleOn(false);
    // Default to replyAll only if latest message in a group has multiple recipients
    if (selectedGroup && selectedGroup.kind === 'group') {
      const last = selectedGroup.lastMessage;
      const hasMulti = last.ccList.length > 0 || last.toList.length > 1;
      setReplyMode(hasMulti ? 'replyAll' : 'reply');
    } else {
      setReplyMode('reply');
    }
  }, [selectedGroupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Detect live transition when a 1-to-1 thread moves from Persone to Gruppi (e.g. CC added)
  useEffect(() => {
    const prevMap = prevThreadKindRef.current;
    const nextMap = new Map<
      string,
      { kind: 'person' | 'group'; groupKey: string; displayName: string }
    >();
    let detected: {
      threadId: string;
      targetGroupKey: string;
      displayName: string;
      addedEmails: string[];
    } | null = null;

    for (const g of allGroups) {
      for (const tid of g.threadIds) {
        const prev = prevMap.get(tid);
        if (prev && prev.kind === 'person' && g.kind === 'group') {
          detected = {
            threadId: tid,
            targetGroupKey: g.groupKey,
            displayName: g.displayName,
            addedEmails: g.addedParticipantEmails,
          };
        }
        nextMap.set(tid, {
          kind: g.kind,
          groupKey: g.groupKey,
          displayName: g.displayName,
        });
      }
    }

    prevThreadKindRef.current = nextMap;
    if (detected) {
      setGroupTransitionNotice(detected);
    }
  }, [allGroups]);

  // Scroll smoothly to bottom of timeline when conversation changes
  useEffect(() => {
    if (!selectedGroup) return;
    const raf = window.requestAnimationFrame(() => {
      timelineEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [selectedGroup?.groupKey]);

  const sharedFiles = useMemo(
    () => extractPeopleSharedFiles(selectedGroup),
    [selectedGroup]
  );

  const insights = useMemo(
    () =>
      derivePeopleContextInsights({
        group: selectedGroup,
        userEmail,
        contacts,
        followUps,
      }),
    [selectedGroup, userEmail, contacts, followUps]
  );

  const activeReplyTargetMsg: PeopleTimelineMessage | null = useMemo(() => {
    if (!selectedGroup) return null;
    const latestThreadId = selectedGroup.lastMessage.threadId;
    const inThread = selectedGroup.messages.filter((m) => m.threadId === latestThreadId);
    const latestIncoming = [...inThread].reverse().find((m) => !m.isOutgoing);
    return latestIncoming || selectedGroup.lastMessage;
  }, [selectedGroup]);

  const existingCollabDraft: ZenoCollabDraft | null =
    selectedGroup?.matchingCollabDrafts[0] || null;

  const canReplyAll = Boolean(
    activeReplyTargetMsg &&
      (activeReplyTargetMsg.ccList.length > 0 ||
        activeReplyTargetMsg.toList.length > 1 ||
        selectedGroup?.kind === 'group')
  );

  // Derived inline reply recipient preview (display only; actual RFC headers computed in MailView)
  const inlineRecipientPreview = useMemo(() => {
    if (!activeReplyTargetMsg) return { to: '', defaultCc: '' };
    const selfNorm = (userEmail || '').trim().toLowerCase();
    const isSelfFrom =
      Boolean(selfNorm) && activeReplyTargetMsg.senderEmail.trim().toLowerCase() === selfNorm;
    const rawTo = isSelfFrom
      ? activeReplyTargetMsg.toList[0] || activeReplyTargetMsg.senderEmail
      : activeReplyTargetMsg.senderEmail;
    const to = (rawTo.match(/<([^>]+)>/)?.[1] || rawTo).trim();
    const ccSet = new Set<string>();
    if (replyMode === 'replyAll') {
      for (const entry of [...activeReplyTargetMsg.toList, ...activeReplyTargetMsg.ccList]) {
        const em = (entry.match(/<([^>]+)>/)?.[1] || entry).trim().toLowerCase();
        if (!em || em === selfNorm || em === to.toLowerCase()) continue;
        ccSet.add(entry.trim());
      }
    }
    return { to, defaultCc: Array.from(ccSet).join(', ') };
  }, [activeReplyTargetMsg, replyMode, userEmail]);

  const promotedInSelectedPerson = useMemo(() => {
    if (!selectedGroup || selectedGroup.kind !== 'person') return null;
    return (
      allGroups.find(
        (g) =>
          g.kind === 'group' &&
          g.promotedFromPersonToGroup &&
          g.initialCounterpartyEmail === selectedGroup.primaryEmail
      ) || null
    );
  }, [allGroups, selectedGroup]);

  const activeTransitionBanner = useMemo(() => {
    if (filterTab !== 'people') return null;
    if (groupTransitionNotice) return groupTransitionNotice;
    if (promotedInSelectedPerson) {
      return {
        threadId: promotedInSelectedPerson.threadIds[0] || '',
        targetGroupKey: promotedInSelectedPerson.groupKey,
        displayName: promotedInSelectedPerson.displayName,
        addedEmails: promotedInSelectedPerson.addedParticipantEmails,
      };
    }
    return null;
  }, [filterTab, groupTransitionNotice, promotedInSelectedPerson]);

  const handleJumpToGroup = (targetGroupKey: string) => {
    setFilterTab('groups');
    setSelectedGroupKey(targetGroupKey);
    setGroupTransitionNotice(null);
    if (isMobile) {
      setMobilePane('timeline');
    }
  };

  const getEffectiveUnreadCount = (group: PeopleConversationGroup): number => {
    const hasOverride = group.sourceThreads.some(
      (t) => optimisticReadOverrides[t.id] !== undefined
    );
    if (!hasOverride) return group.unreadCount;
    return group.sourceThreads.filter((t) => {
      const ov = optimisticReadOverrides[t.id];
      return ov !== undefined ? ov : t.isUnread;
    }).length;
  };

  const handleToggleGroupReadState = async (
    group: PeopleConversationGroup,
    markAsRead: boolean
  ) => {
    if (!onSetThreadsReadState || readBusyGroupKey) return;
    const targetThreadIds = markAsRead
      ? group.sourceThreads
          .filter((t) => {
            const ov = optimisticReadOverrides[t.id];
            return ov !== undefined ? ov : t.isUnread;
          })
          .map((t) => t.id)
      : [group.lastMessage.threadId];

    const uniqueIds = Array.from(new Set(targetThreadIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const prevSnapshot: Record<string, boolean> = {};
    for (const tid of uniqueIds) {
      const src = group.sourceThreads.find((t) => t.id === tid);
      const ov = optimisticReadOverrides[tid];
      prevSnapshot[tid] = ov !== undefined ? ov : Boolean(src?.isUnread);
    }

    setReadActionError(null);
    setReadBusyGroupKey(group.groupKey);
    // Immediate optimistic badge update in PeopleView memory
    setOptimisticReadOverrides((prev) => {
      const next = { ...prev };
      for (const tid of uniqueIds) next[tid] = !markAsRead;
      return next;
    });

    try {
      const res = await onSetThreadsReadState(uniqueIds, markAsRead);
      if (!res.ok) {
        // Rollback PeopleView optimistic override
        setOptimisticReadOverrides((prev) => {
          const next = { ...prev };
          for (const tid of uniqueIds) next[tid] = prevSnapshot[tid];
          return next;
        });
        setReadActionError(res.error || 'Impossibile aggiornare lo stato di lettura.');
      } else {
        setOptimisticReadOverrides((prev) => {
          const next = { ...prev };
          for (const tid of uniqueIds) delete next[tid];
          return next;
        });
      }
    } catch {
      setOptimisticReadOverrides((prev) => {
        const next = { ...prev };
        for (const tid of uniqueIds) next[tid] = prevSnapshot[tid];
        return next;
      });
      setReadActionError('Impossibile aggiornare lo stato di lettura.');
    } finally {
      setReadBusyGroupKey(null);
    }
  };

  const toggleExpandMessage = (msgId: string) => {
    setExpandedMsgIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const expandableMessageIds = useMemo(
    () => (selectedGroup ? selectedGroup.messages.filter((m) => m.isLong).map((m) => m.id) : []),
    [selectedGroup]
  );

  const allLongExpanded =
    expandableMessageIds.length > 0 && expandableMessageIds.every((id) => Boolean(expandedMsgIds[id]));

  const handleToggleExpandAll = () => {
    if (expandableMessageIds.length === 0) return;
    setExpandedMsgIds((prev) => {
      const next = { ...prev };
      const shouldExpand = !allLongExpanded;
      for (const id of expandableMessageIds) {
        if (shouldExpand) next[id] = true;
        else delete next[id];
      }
      return next;
    });
  };

  const handleSelectGroup = (key: string) => {
    setSelectedGroupKey(key);
    if (isMobile) {
      setMobilePane('timeline');
    }
  };

  const handleSwitchInlineReplyMode = (nextMode: 'reply' | 'replyAll') => {
    setReplyMode(nextMode);
    setInlineError(null);
    if (nextMode === 'replyAll' && activeReplyTargetMsg) {
      const selfNorm = (userEmail || '').trim().toLowerCase();
      const rawTo =
        selfNorm && activeReplyTargetMsg.senderEmail.trim().toLowerCase() === selfNorm
          ? activeReplyTargetMsg.toList[0] || activeReplyTargetMsg.senderEmail
          : activeReplyTargetMsg.senderEmail;
      const toNorm = (rawTo.match(/<([^>]+)>/)?.[1] || rawTo).trim().toLowerCase();
      const defaultCcList = [...activeReplyTargetMsg.toList, ...activeReplyTargetMsg.ccList].filter(
        (entry) => {
          const em = (entry.match(/<([^>]+)>/)?.[1] || entry).trim().toLowerCase();
          return em && em !== selfNorm && em !== toNorm;
        }
      );
      if (defaultCcList.length > 0 && !inlineCc.trim()) {
        setInlineCc(Array.from(new Set(defaultCcList)).join(', '));
      }
    }
    window.requestAnimationFrame(() => {
      composerTextareaRef.current?.focus();
    });
  };

  const handleOpenFullEditor = () => {
    if (!activeReplyTargetMsg) return;
    if (collabToggleOn && existingCollabDraft && onOpenCollabDraft) {
      onOpenCollabDraft(existingCollabDraft);
      return;
    }
    onComposeReply({
      mode: replyMode,
      message: activeReplyTargetMsg.message,
      threadId: activeReplyTargetMsg.threadId,
      bodyText: composerText.trim(),
      ccOverride: showInlineCcFields ? inlineCc.trim() : undefined,
      bccOverride: showInlineCcFields ? inlineBcc.trim() : undefined,
      useCollabDraft: collabToggleOn,
      existingCollabDraft,
    });
    setComposerText('');
    setInlineCc('');
    setInlineBcc('');
    setShowInlineCcFields(false);
    setInlineError(null);
  };

  const handleSubmitQuickReply = async () => {
    if (!activeReplyTargetMsg || sendingInline) return;

    // [E] Existing collaborative draft match opens directly without altering schema
    if (collabToggleOn && existingCollabDraft && onOpenCollabDraft) {
      onOpenCollabDraft(existingCollabDraft);
      return;
    }

    const bodyText = composerText.trim();
    if (!onSendInlineReply) {
      handleOpenFullEditor();
      return;
    }

    if (!bodyText) {
      setInlineError('Scrivi un messaggio prima di inviare.');
      composerTextareaRef.current?.focus();
      return;
    }

    setInlineError(null);
    setSendingInline(true);
    try {
      const effectiveCc = showInlineCcFields
        ? inlineCc.trim()
        : replyMode === 'replyAll'
          ? inlineRecipientPreview.defaultCc
          : '';
      const result = await onSendInlineReply({
        mode: replyMode,
        message: activeReplyTargetMsg.message,
        threadId: activeReplyTargetMsg.threadId,
        bodyText,
        ccOverride: effectiveCc,
        bccOverride: showInlineCcFields ? inlineBcc.trim() : undefined,
        useCollabDraft: collabToggleOn,
        existingCollabDraft,
      });
      if (result.ok) {
        setComposerText('');
        setInlineCc('');
        setInlineBcc('');
        setShowInlineCcFields(false);
      } else if (result.error) {
        setInlineError(result.error);
      }
    } finally {
      setSendingInline(false);
    }
  };

  const showListCol = !isMobile || mobilePane === 'list';
  const showTimelineCol = !isMobile || mobilePane === 'timeline';
  const showContextCol = isMobile ? mobilePane === 'context' : contextPanelOpen && !textFocusMode;

  const renderFilterTab = (id: PeopleFilterTab, label: string, count: number) => {
    const active = filterTab === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => setFilterTab(id)}
        className={`flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
          active
            ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
        }`}
      >
        <span className="truncate">{label}</span>
        <span
          className={`font-mono text-[10px] tabular-nums ${
            active ? 'text-[#0F6CBD]/80 dark:text-[#479EF5]/80' : 'text-slate-400'
          }`}
        >
          {count}
        </span>
      </button>
    );
  };

  const renderInsightSection = (
    title: string,
    icon: React.ReactNode,
    items: {
      id: string;
      text: string;
      dateHint?: string;
      sourceLabel: string;
      threadId: string;
    }[],
    emptyLabel: string
  ) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {icon}
          <span>{title}</span>
        </span>
        {items.length > 0 && (
          <span className="font-mono text-[10px] text-slate-400 tabular-nums">{items.length}</span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-slate-400 dark:text-slate-500">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-lg bg-slate-50/90 px-2.5 py-2 text-[11px] leading-snug text-slate-700 dark:bg-slate-800/60 dark:text-slate-200"
            >
              <p className="line-clamp-3">{item.text}</p>
              <p className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                <span>{item.sourceLabel}</span>
                {item.dateHint && (
                  <>
                    <span>·</span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {item.dateHint}
                    </span>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div
      className="flex min-h-0 flex-1 overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]"
      data-zeno-people-view="true"
    >
      {/* Column 1: Conversation List (Persone | Gruppi | Progetti) */}
      {showListCol && (
        <aside
          className={`flex h-full min-h-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile ? 'w-full' : 'w-[300px] shrink-0 xl:w-[328px]'
          }`}
        >
          <div className="shrink-0 space-y-2 border-b border-slate-200 p-2.5 dark:border-slate-800">
            {/* 3-State Quick Filter */}
            <div
              className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800"
              role="tablist"
              aria-label="Filtra conversazioni People View"
            >
              {renderFilterTab('people', 'Persone', tabCounts.people)}
              {renderFilterTab('groups', 'Gruppi', tabCounts.groups)}
              {renderFilterTab('projects', 'Progetti', tabCounts.projects)}
            </div>

            {/* Search + Sort Switch (Recenti default, A-Z alphabetical) */}
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtra contatti o oggetti…"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-[#479EF5]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Pulisci filtro"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div
                className="flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                title="Ordinamento elenco"
              >
                <button
                  type="button"
                  onClick={() => setSortMode('recent')}
                  className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                    sortMode === 'recent'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Recenti
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('alpha')}
                  className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                    sortMode === 'alpha'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  A–Z
                </button>
              </div>
            </div>
          </div>

          {/* Discreet banner when a 1-to-1 conversation moved to Gruppi due to added A/CC recipients */}
          {activeTransitionBanner && (
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-amber-200/80 bg-amber-50/90 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
              <div className="min-w-0">
                <p className="font-semibold leading-snug">
                  Ora include destinatari in CC: spostata in Gruppi
                </p>
                {activeTransitionBanner.displayName && (
                  <p className="truncate text-[10px] text-amber-800/80 dark:text-amber-300/80">
                    {activeTransitionBanner.displayName}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => handleJumpToGroup(activeTransitionBanner.targetGroupKey)}
                  className="mt-1 inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  <span>Vai a Gruppi</span>
                </button>
              </div>
              {groupTransitionNotice && (
                <button
                  type="button"
                  onClick={() => setGroupTransitionNotice(null)}
                  className="shrink-0 rounded p-0.5 text-amber-700/70 hover:bg-amber-100 hover:text-amber-900 dark:text-amber-300/70 dark:hover:bg-amber-900/40"
                  aria-label="Chiudi avviso"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          <div className="zeno-scroll min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {visibleGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800">
                  {filterTab === 'projects' ? (
                    <FolderKanban className="h-5 w-5" />
                  ) : filterTab === 'groups' ? (
                    <Users className="h-5 w-5" />
                  ) : (
                    <User className="h-5 w-5" />
                  )}
                </div>
                <p className="mt-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Nessuna conversazione trovata
                </p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {filterTab === 'projects'
                    ? 'Nessuna email caricata è collegata a un progetto o lifecycle attivo.'
                    : filterTab === 'groups'
                      ? 'Non ci sono conversazioni multi-partecipante nei thread già caricati.'
                      : 'Prova a cambiare filtro o a caricare altri messaggi nella vista principale.'}
                </p>
              </div>
            ) : (
              visibleGroups.map((group) => {
                const selected = group.groupKey === selectedGroup?.groupKey;
                const effectiveUnread = getEffectiveUnreadCount(group);
                const presence =
                  group.kind === 'person' && group.primaryEmail && presenceByEmail
                    ? presenceByEmail[group.primaryEmail]
                    : undefined;
                const lc = group.primaryLifecycle;

                return (
                  <button
                    key={group.groupKey}
                    type="button"
                    onClick={() => handleSelectGroup(group.groupKey)}
                    className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-sky-50/90 dark:bg-sky-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {group.kind === 'group' ? (
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <Users className="h-4 w-4" />
                      </div>
                    ) : (
                      <UserAvatar
                        name={group.displayName}
                        email={group.primaryEmail}
                        contacts={contacts}
                        selfEmail={userEmail}
                        selfPhotoUrl={selfPhotoUrl}
                        presenceStatus={presence}
                        size="md"
                        className="mt-0.5 shrink-0"
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-xs ${
                            effectiveUnread > 0
                              ? 'font-bold text-slate-900 dark:text-white'
                              : 'font-semibold text-slate-800 dark:text-slate-100'
                          }`}
                        >
                          {group.displayName}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[10px] tabular-nums ${
                            effectiveUnread > 0
                              ? 'font-semibold text-[#0F6CBD] dark:text-[#479EF5]'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {formatPeopleTimestamp(group.lastTimestampMs)}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`truncate text-[11px] ${
                            effectiveUnread > 0
                              ? 'font-medium text-slate-700 dark:text-slate-200'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {group.lastMessage.isOutgoing && (
                            <span className="mr-1 text-slate-400">Tu:</span>
                          )}
                          {group.lastMessage.previewText}
                        </p>
                        {effectiveUnread > 0 && (
                          <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD] px-1 font-mono text-[10px] font-bold text-white tabular-nums dark:bg-[#479EF5] dark:text-slate-950">
                            {effectiveUnread}
                          </span>
                        )}
                      </div>

                      {group.promotedFromPersonToGroup && (
                        <p className="mt-1 truncate text-[10px] font-medium text-amber-700 dark:text-amber-400">
                          Da 1-a-1 · +{group.groupTransitionCount}{' '}
                          {group.groupTransitionCount === 1 ? 'in CC' : 'partecipanti'}
                        </p>
                      )}

                      {lc && (
                        <p className="mt-1 flex items-center gap-1.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${formatStageDotColor(
                              lc.stageColor
                            )}`}
                          />
                          <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                            {lc.projectRef || lc.templateName || 'Progetto'}
                          </span>
                          {lc.stageLabel && (
                            <>
                              <span>·</span>
                              <span className="truncate">{lc.stageLabel}</span>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* Column 2: Chronological Email Timeline + Quick Composer */}
      {showTimelineCol && (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#F3F6FA] dark:bg-[#0E1525]">
          {!selectedGroup ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-slate-400 shadow-xs dark:bg-slate-900">
                <Users className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Seleziona una persona, un gruppo o un progetto
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                People View riorganizza in memoria i thread già caricati in una timeline continua,
                senza modificare sincronizzazione o regole.
              </p>
            </div>
          ) : (
            <>
              {/* Timeline Header */}
              <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-2.5">
                  {isMobile && (
                    <button
                      type="button"
                      onClick={() => setMobilePane('list')}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      aria-label="Torna all'elenco"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  )}
                  {selectedGroup.kind === 'group' ? (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <Users className="h-4 w-4" />
                    </div>
                  ) : (
                    <UserAvatar
                      name={selectedGroup.displayName}
                      email={selectedGroup.primaryEmail}
                      contacts={contacts}
                      selfEmail={userEmail}
                      selfPhotoUrl={selfPhotoUrl}
                      presenceStatus={
                        selectedGroup.primaryEmail && presenceByEmail
                          ? presenceByEmail[selectedGroup.primaryEmail]
                          : undefined
                      }
                      size="md"
                      className="shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {selectedGroup.displayName}
                    </h2>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {selectedGroup.subtitle}
                      <span className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {selectedGroup.messages.length}{' '}
                        {selectedGroup.messages.length === 1 ? 'msg' : 'msg'}
                      </span>
                      {selectedGroup.threadIds.length > 1 && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span className="font-mono tabular-nums">
                            {selectedGroup.threadIds.length} thread
                          </span>
                        </>
                      )}
                      {selectedGroup.promotedFromPersonToGroup && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            ex 1-a-1 (+{selectedGroup.groupTransitionCount} CC)
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onSetThreadsReadState && (() => {
                    const selectedUnread = getEffectiveUnreadCount(selectedGroup);
                    const isBusy = readBusyGroupKey === selectedGroup.groupKey;
                    const markAsRead = selectedUnread > 0;
                    return (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleGroupReadState(selectedGroup, markAsRead)}
                        className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                          markAsRead
                            ? 'border-[#0F6CBD]/35 bg-sky-50/90 text-[#0F6CBD] hover:bg-sky-100 dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                        title={
                          markAsRead
                            ? 'Segna come letti i messaggi non letti di questa conversazione'
                            : 'Segna conversazione come da leggere'
                        }
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : markAsRead ? (
                          <MailOpen className="h-3.5 w-3.5" />
                        ) : (
                          <Mail className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {markAsRead
                            ? selectedUnread > 1
                              ? `Segna come letti (${selectedUnread})`
                              : 'Segna come letto'
                            : 'Da leggere'}
                        </span>
                      </button>
                    );
                  })()}

                  {selectedGroup.primaryLifecycle && onOpenLifecycleCase && (
                    <button
                      type="button"
                      onClick={() => onOpenLifecycleCase(selectedGroup.primaryLifecycle!.id)}
                      className="hidden items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-[#0F6CBD]/50 hover:text-[#0F6CBD] sm:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-[#479EF5]"
                      title="Apri progetto / lifecycle collegato"
                    >
                      <FolderKanban className="h-3.5 w-3.5" />
                      <span>
                        {selectedGroup.primaryLifecycle.projectRef ||
                          selectedGroup.primaryLifecycle.stageLabel ||
                          'Progetto'}
                      </span>
                    </button>
                  )}

                  {selectedGroup.kind === 'person' && selectedGroup.primaryEmail && onStartChat && (
                    <button
                      type="button"
                      onClick={() =>
                        onStartChat(selectedGroup.primaryEmail, selectedGroup.displayName)
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-[#479EF5]"
                      title="Avvia chat"
                      aria-label="Avvia chat"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {expandableMessageIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleExpandAll}
                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                        allLongExpanded
                          ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] hover:bg-sky-100 dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                      title={
                        allLongExpanded
                          ? 'Comprimi tutti i messaggi lunghi in anteprima'
                          : 'Espandi tutti i messaggi della conversazione'
                      }
                    >
                      {allLongExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden md:inline">
                        {allLongExpanded ? 'Comprimi tutto' : 'Espandi tutto'}
                      </span>
                    </button>
                  )}

                  {!isMobile && (
                    <button
                      type="button"
                      onClick={() => setTextFocusMode((v) => !v)}
                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                        textFocusMode
                          ? 'border-[#0F6CBD]/45 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/45 dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                      title="Attiva o disattiva la modalità focus sul testo"
                    >
                      <Maximize2 className="h-3 w-3" />
                      <span className="hidden xl:inline">Focus</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (isMobile) {
                        setMobilePane('context');
                      } else {
                        setTextFocusMode(false);
                        setContextPanelOpen((v) => !v);
                      }
                    }}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                      showContextCol
                        ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                    title="Mostra/nascondi pannello contesto"
                  >
                    <Info className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Contesto</span>
                  </button>
                </div>
              </header>

              {readActionError && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-200/80 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300">
                  <span className="truncate">{readActionError}</span>
                  <button
                    type="button"
                    onClick={() => setReadActionError(null)}
                    className="shrink-0 rounded p-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/40"
                    aria-label="Chiudi avviso"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Message Timeline */}
              <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
                <div
                  className={`mx-auto flex flex-col gap-3 ${
                    textFocusMode ? 'max-w-4xl' : 'max-w-3xl'
                  }`}
                >
                  {selectedGroup.messages.map((m, idx) => {
                    const prev = idx > 0 ? selectedGroup.messages[idx - 1] : null;
                    const dayLabel = formatPeopleDayDivider(m.timestampMs);
                    const prevDayLabel = prev ? formatPeopleDayDivider(prev.timestampMs) : '';
                    const showDayDivider = !prev || dayLabel !== prevDayLabel;
                    const isExpanded = Boolean(expandedMsgIds[m.id]);
                    const hasCcOrBcc = m.ccList.length > 0 || m.bccList.length > 0;
                    const nonInlineAttachments = m.attachments.filter((a) => !a.isInline);
                    const pecKind = detectPeoplePecKind(m);
                    const pecLabel =
                      pecKind === 'accettazione'
                        ? 'PEC · Acc.'
                        : pecKind === 'consegna'
                          ? 'PEC · Cons.'
                          : pecKind === 'pec'
                            ? 'PEC'
                            : null;
                    const collapsedPreviewText = buildMeaningfulPeoplePreview(
                      m.plainText,
                      m.previewText
                    );
                    const timeStr = m.timestampMs
                      ? new Date(m.timestampMs).toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '';

                    return (
                      <React.Fragment key={m.id}>
                        {showDayDivider && dayLabel && (
                          <div
                            className="my-2 flex items-center gap-3"
                            role="separator"
                            aria-label={dayLabel}
                          >
                            <div className="h-px flex-1 bg-slate-300/80 dark:bg-slate-700/80" />
                            <span className="shrink-0 rounded-full border border-slate-300/80 bg-white px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 shadow-2xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              {dayLabel}
                            </span>
                            <div className="h-px flex-1 bg-slate-300/80 dark:bg-slate-700/80" />
                          </div>
                        )}

                        {/* [A] Subject change indicator shown only when subject changes */}
                        {m.subjectChanged && (
                          <div className="mt-0.5 flex items-center justify-center">
                            <button
                              type="button"
                              onClick={() => onOpenThreadInStandardView?.(m.threadId)}
                              title={
                                onOpenThreadInStandardView
                                  ? 'Apri il thread completo nella vista standard'
                                  : m.subject
                              }
                              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-300/90 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 shadow-2xs transition-colors hover:border-[#0F6CBD]/50 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-[#7CC0FF]"
                            >
                              <span className="truncate">{m.subject}</span>
                            </button>
                          </div>
                        )}

                        <div
                          className={`flex w-full ${
                            m.isOutgoing ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          <article
                            className={`w-full rounded-xl border px-3.5 py-2.5 shadow-sm transition-colors ${
                              textFocusMode ? 'max-w-[94%] sm:max-w-[86%]' : 'max-w-[90%] sm:max-w-[80%]'
                            } ${
                              m.isOutgoing
                                ? 'border-[#0F6CBD]/45 border-r-4 border-r-[#0F6CBD] bg-[#DCEEFF] text-slate-950 dark:border-[#479EF5]/45 dark:border-r-[#479EF5] dark:bg-[#0E2E4F] dark:text-slate-50'
                                : 'border-slate-300 border-l-4 border-l-slate-500 bg-white text-slate-950 dark:border-slate-600 dark:border-l-slate-400 dark:bg-slate-800 dark:text-slate-50'
                            }`}
                          >
                            {/* Header line: sender + compact PEC/attachment badges + time */}
                            <div
                              className={`flex items-center justify-between gap-2 border-b pb-1.5 text-[11px] ${
                                m.isOutgoing
                                  ? 'border-[#0F6CBD]/20 dark:border-[#479EF5]/25'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`truncate font-bold ${
                                    m.isOutgoing
                                      ? 'text-[#0A4E8C] dark:text-[#7CC0FF]'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {m.isOutgoing ? 'Tu' : m.senderName}
                                </span>
                                {m.isOutgoing && (
                                  <span className="shrink-0 rounded bg-[#0F6CBD]/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0A4E8C] dark:bg-[#479EF5]/20 dark:text-[#93CDFF]">
                                    Inviata
                                  </span>
                                )}
                                {pecLabel && (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                                      pecKind === 'accettazione'
                                        ? 'border-sky-400/70 bg-sky-100 text-sky-900 dark:border-sky-600 dark:bg-sky-950/70 dark:text-sky-200'
                                        : pecKind === 'consegna'
                                          ? 'border-emerald-400/70 bg-emerald-100 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-200'
                                          : 'border-indigo-400/70 bg-indigo-100 text-indigo-900 dark:border-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-200'
                                    }`}
                                    title="Posta Elettronica Certificata (PEC)"
                                  >
                                    <ShieldCheck className="h-2.5 w-2.5" />
                                    {pecLabel}
                                  </span>
                                )}
                                {nonInlineAttachments.length > 0 && (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                      m.isOutgoing
                                        ? 'bg-white/75 text-[#0A4E8C] dark:bg-slate-900/60 dark:text-[#93CDFF]'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                                    }`}
                                    title={`${nonInlineAttachments.length} allegati`}
                                  >
                                    <Paperclip className="h-2.5 w-2.5" />
                                    {nonInlineAttachments.length}
                                  </span>
                                )}
                              </div>
                              <div
                                className={`flex shrink-0 items-center gap-1.5 text-[10px] font-medium ${
                                  m.isOutgoing
                                    ? 'text-[#0A4E8C]/85 dark:text-sky-200/90'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <span className="font-mono tabular-nums">{timeStr}</span>
                                {m.isOutgoing &&
                                  (() => {
                                    const tick = computeEmailMessageTickState({
                                      msg: m.message,
                                      threadMessages: selectedGroup.messages
                                        .filter((item) => item.threadId === m.threadId)
                                        .map((item) => item.message),
                                      userEmail,
                                    });
                                    return tick ? (
                                      <MessageStatusTicks
                                        state={tick.state}
                                        tooltip={tick.tooltip}
                                      />
                                    ) : null;
                                  })()}
                              </div>
                            </div>

                            {/* [B] Discreet CC / CCN indicator */}
                            {hasCcOrBcc && (
                              <div
                                className={`mt-1.5 space-y-0.5 text-[10px] ${
                                  m.isOutgoing
                                    ? 'text-[#0A4E8C]/85 dark:text-sky-200/85'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {m.ccList.length > 0 && (
                                  <p className="truncate">
                                    <span className="font-bold uppercase tracking-wide">CC:</span>{' '}
                                    {m.ccList.join(', ')}
                                  </p>
                                )}
                                {m.bccList.length > 0 && (
                                  <p className="truncate">
                                    <span className="font-bold uppercase tracking-wide">CCN:</span>{' '}
                                    {m.bccList.join(', ')}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* [C] Body with guaranteed 2+ meaningful lines preview for collapsed long emails */}
                            <div
                              className={`mt-2 min-h-[2.6em] text-[13px] leading-[1.48] ${
                                m.isOutgoing
                                  ? 'text-slate-950 dark:text-slate-50'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {m.isLong && !isExpanded ? (
                                <p className="line-clamp-3 whitespace-pre-line break-words">
                                  {collapsedPreviewText}
                                </p>
                              ) : (
                                <p className="whitespace-pre-line break-words">
                                  {m.plainText || m.previewText}
                                </p>
                              )}
                            </div>

                            {/* Inline attachments & Workspace links */}
                            {(nonInlineAttachments.length > 0 || m.workspaceLinks.length > 0) && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                {nonInlineAttachments.slice(0, isExpanded ? 12 : 3).map((att) => (
                                  <button
                                    key={`${m.id}-${att.attachmentId || att.filename}`}
                                    type="button"
                                    onClick={() => onDownloadAttachment?.(m.id, att)}
                                    disabled={!onDownloadAttachment}
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-default ${
                                      m.isOutgoing
                                        ? 'border-[#0F6CBD]/30 bg-white/90 text-slate-800 hover:border-[#0F6CBD] hover:text-[#0A4E8C] dark:border-[#479EF5]/35 dark:bg-slate-900/75 dark:text-slate-100'
                                        : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-[#0F6CBD]/60 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-900/80 dark:text-slate-100'
                                    }`}
                                    title={att.filename}
                                  >
                                    <Paperclip className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-300" />
                                    <span className="truncate">{att.filename}</span>
                                  </button>
                                ))}
                                {!isExpanded && nonInlineAttachments.length > 3 && (
                                  <span className="font-mono text-[10px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                                    +{nonInlineAttachments.length - 3}
                                  </span>
                                )}
                                {m.workspaceLinks.slice(0, isExpanded ? 8 : 2).map((link) => (
                                  <a
                                    key={link.key}
                                    href={link.originalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                                      m.isOutgoing
                                        ? 'border-[#0F6CBD]/30 bg-white/90 text-slate-800 hover:border-[#0F6CBD] hover:text-[#0A4E8C] dark:border-[#479EF5]/35 dark:bg-slate-900/75 dark:text-slate-100'
                                        : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-[#0F6CBD]/60 hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-900/80 dark:text-slate-100'
                                    }`}
                                  >
                                    {getWorkspaceIcon(link.kind)}
                                    <span className="truncate">{link.label}</span>
                                  </a>
                                ))}
                              </div>
                            )}

                            {/* Collapse/Expand toggle for long emails */}
                            {m.isLong && (
                              <div className="mt-2 flex items-center justify-end">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandMessage(m.id)}
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                                    m.isOutgoing
                                      ? 'text-[#0A4E8C] hover:bg-white/75 dark:text-[#7CC0FF] dark:hover:bg-sky-900/60'
                                      : 'text-[#0F6CBD] hover:bg-sky-50 dark:text-[#7CC0FF] dark:hover:bg-slate-700'
                                  }`}
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="h-3.5 w-3.5" />
                                      <span>Riduci</span>
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="h-3.5 w-3.5" />
                                      <span>Espandi email</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </article>
                        </div>
                      </React.Fragment>
                    );
                  })}
                  <div ref={timelineEndRef} />
                </div>
              </div>

              {/* [D] & [E] 100% Inline Composer bound to selected threadId */}
              <footer className="shrink-0 border-t border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto max-w-3xl space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* Explicit Rispondi / Rispondi a tutti switch (stays 100% inline) */}
                    <div className="flex items-center gap-1.5">
                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() => handleSwitchInlineReplyMode('reply')}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                            replyMode === 'reply'
                              ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <Reply className="h-3 w-3" />
                          <span>Rispondi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSwitchInlineReplyMode('replyAll')}
                          disabled={!canReplyAll && selectedGroup.kind === 'person'}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                            replyMode === 'replyAll'
                              ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <ReplyAll className="h-3 w-3" />
                          <span>Rispondi a tutti</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setShowInlineCcFields((prev) => {
                            const next = !prev;
                            if (next && !inlineCc.trim() && replyMode === 'replyAll') {
                              setInlineCc(inlineRecipientPreview.defaultCc);
                            }
                            return next;
                          });
                        }}
                        className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                          showInlineCcFields
                            ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800'
                        }`}
                      >
                        CC / CCN
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {/* [E] Collaborative draft toggle linked to existing collabDrafts/Compose flow */}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={collabToggleOn}
                          onChange={(e) => setCollabToggleOn(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                        />
                        <Users className="h-3.5 w-3.5 text-orange-500" />
                        <span>Bozza collaborativa</span>
                        {existingCollabDraft && (
                          <span className="font-mono text-[10px] text-orange-600 tabular-nums dark:text-orange-400">
                            · {existingCollabDraft.collaborators.length + 1} col.
                          </span>
                        )}
                      </label>

                      <button
                        type="button"
                        onClick={handleOpenFullEditor}
                        disabled={!activeReplyTargetMsg || sendingInline}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition-colors hover:border-[#0F6CBD]/40 hover:text-[#0F6CBD] disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-[#479EF5]"
                        title="Apri l'editor completo di composizione email"
                      >
                        <Maximize2 className="h-3 w-3" />
                        <span>Editor completo</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline recipient summary + optional editable CC/CCN */}
                  {inlineRecipientPreview.to && (
                    <div className="space-y-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                      <p className="truncate">
                        <span className="font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          A:
                        </span>{' '}
                        <span className="text-slate-700 dark:text-slate-200">
                          {inlineRecipientPreview.to}
                        </span>
                        {!showInlineCcFields &&
                          replyMode === 'replyAll' &&
                          inlineRecipientPreview.defaultCc && (
                            <>
                              <span className="mx-1.5">·</span>
                              <span className="font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                CC:
                              </span>{' '}
                              <span className="text-slate-600 dark:text-slate-300">
                                {inlineRecipientPreview.defaultCc}
                              </span>
                            </>
                          )}
                      </p>

                      {showInlineCcFields && (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          <input
                            type="text"
                            value={inlineCc}
                            onChange={(e) => setInlineCc(e.target.value)}
                            placeholder="CC (email separate da virgola)"
                            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={inlineBcc}
                            onChange={(e) => setInlineBcc(e.target.value)}
                            placeholder="CCN (opzionale, separate da virgola)"
                            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {collabToggleOn && existingCollabDraft && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-orange-50 px-2.5 py-1.5 text-[11px] text-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                      <span className="truncate">
                        Bozza esistente trovata: <strong>{existingCollabDraft.subject}</strong>
                      </span>
                      {onOpenCollabDraft && (
                        <button
                          type="button"
                          onClick={() => onOpenCollabDraft(existingCollabDraft)}
                          className="shrink-0 whitespace-nowrap font-semibold underline hover:no-underline"
                        >
                          Apri
                        </button>
                      )}
                    </div>
                  )}

                  {inlineError && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {inlineError}
                    </p>
                  )}

                  <div className="flex items-end gap-2">
                    <textarea
                      ref={composerTextareaRef}
                      rows={2}
                      value={composerText}
                      disabled={sendingInline}
                      onChange={(e) => {
                        setComposerText(e.target.value);
                        if (inlineError) setInlineError(null);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void handleSubmitQuickReply();
                        }
                      }}
                      placeholder={
                        replyMode === 'replyAll'
                          ? 'Scrivi una risposta a tutti inline (Ctrl/Cmd+Invio per inviare)…'
                          : 'Scrivi una risposta inline (Ctrl/Cmd+Invio per inviare)…'
                      }
                      className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-[#479EF5]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSubmitQuickReply()}
                      disabled={!activeReplyTargetMsg || sendingInline}
                      className="inline-flex h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0D5CA3] disabled:opacity-50 dark:bg-[#479EF5] dark:text-slate-950 dark:hover:bg-[#6CB2F7]"
                      title={
                        collabToggleOn && existingCollabDraft
                          ? 'Apri la bozza collaborativa esistente'
                          : 'Invia subito inline nel thread selezionato (Ctrl/Cmd+Invio)'
                      }
                    >
                      {sendingInline ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {collabToggleOn && existingCollabDraft
                          ? 'Apri bozza'
                          : sendingInline
                            ? 'Invio…'
                            : 'Invia'}
                      </span>
                    </button>
                  </div>
                </div>
              </footer>
            </>
          )}
        </section>
      )}

      {/* Column 3: Derived Context Panel (Files + Accordi/Promesse/Scadenze/Appuntamenti) */}
      {showContextCol && (
        <aside
          className={`flex h-full min-h-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile ? 'w-full' : 'w-[280px] shrink-0 xl:w-[308px]'
          }`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setMobilePane('timeline')}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Torna alla timeline"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Contesto conversazione
              </h3>
            </div>
            {!isMobile && (
              <button
                type="button"
                onClick={() => setContextPanelOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                aria-label="Chiudi pannello contesto"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="zeno-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-3.5">
            {!selectedGroup ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Nessuna conversazione selezionata.
              </p>
            ) : (
              <>
                {/* Linked Active Project / Lifecycle */}
                {selectedGroup.linkedLifecycles.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <FolderKanban className="h-3.5 w-3.5" />
                      <span>Progetti / Lifecycle</span>
                    </span>
                    <div className="space-y-1.5">
                      {selectedGroup.linkedLifecycles.map((lc) => (
                        <button
                          key={lc.id}
                          type="button"
                          onClick={() => onOpenLifecycleCase?.(lc.id)}
                          disabled={!onOpenLifecycleCase}
                          className="flex w-full items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-left transition-colors hover:bg-sky-50/70 disabled:cursor-default dark:bg-slate-800/60 dark:hover:bg-sky-950/30"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {lc.projectRef || lc.subject || lc.templateName}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${formatStageDotColor(
                                  lc.stageColor
                                )}`}
                              />
                              <span>{lc.stageLabel || 'Attivo'}</span>
                              {lc.isClosed && <span>· Chiuso</span>}
                            </p>
                          </div>
                          {onOpenLifecycleCase && (
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Shared Files (Attachments + Workspace Docs) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <Paperclip className="h-3.5 w-3.5" />
                      <span>Ultimi file scambiati</span>
                    </span>
                    {sharedFiles.length > 0 && (
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {sharedFiles.length}
                      </span>
                    )}
                  </div>
                  {sharedFiles.length === 0 ? (
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      Nessun allegato o link Drive rilevato nei messaggi caricati.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {sharedFiles.map((file) =>
                        file.source === 'workspace' && file.workspaceLink ? (
                          <li key={file.key}>
                            <a
                              href={file.workspaceLink.originalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/70"
                            >
                              {getWorkspaceIcon(file.workspaceLink.kind)}
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {file.subtitle} · {formatPeopleTimestamp(file.timestampMs)}
                                </p>
                              </div>
                              <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" />
                            </a>
                          </li>
                        ) : (
                          <li key={file.key}>
                            <button
                              type="button"
                              onClick={() =>
                                file.attachment &&
                                onDownloadAttachment?.(file.messageId, file.attachment)
                              }
                              disabled={!onDownloadAttachment || !file.attachment}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-slate-50 disabled:cursor-default dark:hover:bg-slate-800/70"
                            >
                              <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {file.name}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {file.subtitle} · {formatPeopleTimestamp(file.timestampMs)}
                                </p>
                              </div>
                            </button>
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>

                {/* Cached Recap Summary (strictly read-only if already generated in session) */}
                {insights.cachedRecap?.summary && (
                  <div className="rounded-lg bg-sky-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-slate-700 dark:bg-sky-950/35 dark:text-slate-200">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#0F6CBD] dark:text-[#479EF5]">
                      Riepilogo in memoria
                    </p>
                    <p>{insights.cachedRecap.summary}</p>
                  </div>
                )}

                {/* Derived Agreements & Promises */}
                {renderInsightSection(
                  'Accordi e promesse',
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
                  insights.agreements,
                  'Nessun accordo o impegno rilevato nei messaggi caricati.'
                )}

                {/* Derived Deadlines */}
                {renderInsightSection(
                  'Scadenze',
                  <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
                  insights.deadlines,
                  'Nessuna scadenza esplicita rilevata.'
                )}

                {/* Derived Appointments */}
                {renderInsightSection(
                  'Appuntamenti',
                  <Calendar className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />,
                  insights.appointments,
                  'Nessun appuntamento o call rilevato.'
                )}

                <p className="border-t border-slate-100 pt-3 text-[10px] leading-snug text-slate-400 dark:border-slate-800 dark:text-slate-500">
                  Sintesi calcolata in memoria dai messaggi già caricati, senza query o
                  sincronizzazioni aggiuntive.
                </p>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
