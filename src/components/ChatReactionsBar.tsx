import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Plus, RefreshCw, SmilePlus, X } from 'lucide-react';
import {
  ChatEmojiReactionSummary,
  ChatMessage,
  ChatReaction,
  ChatReactionScopeError,
  createChatReaction,
  deleteChatReaction,
  listChatMessageReactions,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { recordRecentEmoji } from '../lib/chatMedia';
import { EmojiPickerPanel } from './EmojiPickerPanel';

export const QUICK_CHAT_REACTIONS: Array<{ emoji: string; label: string }> = [
  { emoji: '👍', label: 'Mi piace' },
  { emoji: '❤️', label: 'Cuore' },
  { emoji: '🤣', label: 'Ride a crepapelle' },
  { emoji: '😂', label: 'Risata' },
  { emoji: '😮', label: 'Sorpresa' },
  { emoji: '👏', label: 'Applausi' },
  { emoji: '🙏', label: 'Grazie' },
  { emoji: '🎉', label: 'Festa' },
];

function buildSummarySignature(summaries?: ChatEmojiReactionSummary[]): string {
  if (!summaries || summaries.length === 0) return '';
  return summaries
    .filter((s) => (s.reactionCount || 0) > 0)
    .map((s) => `${s.emoji?.unicode || s.emoji?.customEmoji?.emojiName || '?'}:${s.reactionCount || 0}`)
    .sort()
    .join('|');
}

function applyOptimisticReactionDelta(
  summaries: ChatEmojiReactionSummary[] | undefined,
  unicodeEmoji: string,
  delta: 1 | -1
): ChatEmojiReactionSummary[] {
  const next = (summaries || []).map((s) => ({
    emoji: s.emoji ? { ...s.emoji } : undefined,
    reactionCount: s.reactionCount || 0,
  }));
  const idx = next.findIndex((s) => s.emoji?.unicode === unicodeEmoji);
  if (idx >= 0) {
    const updatedCount = (next[idx].reactionCount || 0) + delta;
    if (updatedCount <= 0) {
      next.splice(idx, 1);
    } else {
      next[idx].reactionCount = updatedCount;
    }
  } else if (delta > 0) {
    next.push({
      emoji: { unicode: unicodeEmoji },
      reactionCount: 1,
    });
  }
  return next;
}

export interface UseChatReactionsOptions {
  token: string;
  spaceName?: string | null;
  messages: ChatMessage[];
  myChatUserId?: string;
  userName?: string;
  onSetMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onReloadMessages: () => Promise<void> | void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function useChatReactions({
  token,
  spaceName,
  messages,
  myChatUserId,
  userName,
  onSetMessages,
  onReloadMessages,
  onAuthExpired,
  onNotify,
}: UseChatReactionsOptions) {
  const [reactionsByMessage, setReactionsByMessage] = useState<Record<string, ChatReaction[]>>({});
  const [busyByMessage, setBusyByMessage] = useState<Record<string, string | null>>({});
  const [scopePromptVisible, setScopePromptVisible] = useState(false);

  const fetchedSignatureRef = useRef<Record<string, string>>({});
  const inFlightDetailsRef = useRef<Set<string>>(new Set());
  const passiveScopeBlockedRef = useRef(false);
  const reactionsRef = useRef(reactionsByMessage);
  reactionsRef.current = reactionsByMessage;

  // Reset per-space caches cleanly when switching spaces or token
  useEffect(() => {
    setReactionsByMessage({});
    setBusyByMessage({});
    fetchedSignatureRef.current = {};
    inFlightDetailsRef.current.clear();
  }, [spaceName]);

  useEffect(() => {
    passiveScopeBlockedRef.current = false;
    setScopePromptVisible(false);
  }, [token]);

  const isReactionMine = useCallback(
    (reaction: ChatReaction): boolean => {
      if (myChatUserId && reaction.user?.name === myChatUserId) return true;
      if (
        userName &&
        reaction.user?.displayName &&
        reaction.user.displayName.trim().toLowerCase() === userName.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    },
    [myChatUserId, userName]
  );

  const ensureMessageReactions = useCallback(
    async (messageName: string, force = false): Promise<ChatReaction[] | null> => {
      if (!token || !messageName || messageName.startsWith('local-optimistic-')) return null;
      if (!force && reactionsRef.current[messageName]) {
        return reactionsRef.current[messageName];
      }
      if (inFlightDetailsRef.current.has(messageName)) {
        return reactionsRef.current[messageName] || null;
      }
      inFlightDetailsRef.current.add(messageName);
      try {
        const list = await listChatMessageReactions(token, messageName);
        setReactionsByMessage((prev) => ({ ...prev, [messageName]: list }));
        return list;
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          return null;
        }
        if (err instanceof ChatReactionScopeError) {
          passiveScopeBlockedRef.current = true;
          return null;
        }
        return null;
      } finally {
        inFlightDetailsRef.current.delete(messageName);
      }
    },
    [token, onAuthExpired]
  );

  // Passively hydrate reaction details only for messages that have emojiReactionSummaries
  useEffect(() => {
    if (!token || !spaceName || passiveScopeBlockedRef.current) return;
    const candidates = messages.filter((m) => {
      if (!m.name || m.name.startsWith('local-optimistic-')) return false;
      const sig = buildSummarySignature(m.emojiReactionSummaries);
      if (!sig) return false;
      return fetchedSignatureRef.current[m.name] !== sig;
    });
    if (candidates.length === 0) return;

    let cancelled = false;
    const run = async () => {
      for (const msg of candidates.slice(0, 8)) {
        if (cancelled || passiveScopeBlockedRef.current) break;
        const sig = buildSummarySignature(msg.emojiReactionSummaries);
        fetchedSignatureRef.current[msg.name] = sig;
        await ensureMessageReactions(msg.name, true);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [token, spaceName, messages, ensureMessageReactions]);

  const toggleReaction = useCallback(
    async (msg: ChatMessage, unicodeEmoji: string) => {
      if (!token || !spaceName || !msg.name || msg.name.startsWith('local-optimistic-')) return;
      if (busyByMessage[msg.name]) return;

      recordRecentEmoji(unicodeEmoji);
      setBusyByMessage((prev) => ({ ...prev, [msg.name]: unicodeEmoji }));

      try {
        let currentReactions = reactionsRef.current[msg.name];
        if (!currentReactions) {
          currentReactions = await listChatMessageReactions(token, msg.name);
          setReactionsByMessage((prev) => ({ ...prev, [msg.name]: currentReactions! }));
        }

        const existingSelf = currentReactions.find(
          (r) => r.emoji?.unicode === unicodeEmoji && isReactionMine(r)
        );

        if (existingSelf) {
          onSetMessages((prev) =>
            prev.map((m) =>
              m.name === msg.name
                ? {
                    ...m,
                    emojiReactionSummaries: applyOptimisticReactionDelta(
                      m.emojiReactionSummaries,
                      unicodeEmoji,
                      -1
                    ),
                  }
                : m
            )
          );
          setReactionsByMessage((prev) => ({
            ...prev,
            [msg.name]: (prev[msg.name] || []).filter((r) => r.name !== existingSelf.name),
          }));

          await deleteChatReaction(token, existingSelf.name);
          fetchedSignatureRef.current[msg.name] = '';
          void onReloadMessages();
        } else {
          onSetMessages((prev) =>
            prev.map((m) =>
              m.name === msg.name
                ? {
                    ...m,
                    emojiReactionSummaries: applyOptimisticReactionDelta(
                      m.emojiReactionSummaries,
                      unicodeEmoji,
                      1
                    ),
                  }
                : m
            )
          );

          const created = await createChatReaction(token, msg.name, unicodeEmoji);
          setReactionsByMessage((prev) => {
            const prevList = prev[msg.name] || [];
            const filtered = prevList.filter((r) => r.name !== created.name);
            return {
              ...prev,
              [msg.name]: [...filtered, created],
            };
          });
          fetchedSignatureRef.current[msg.name] = '';
          void onReloadMessages();
        }
      } catch (err) {
        void onReloadMessages();
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (err instanceof ChatReactionScopeError) {
          setScopePromptVisible(true);
          onNotify(err.message, 'error');
        } else {
          const msgText =
            err instanceof Error ? err.message : 'Impossibile aggiornare la reazione emoji.';
          onNotify(msgText, 'error');
        }
      } finally {
        setBusyByMessage((prev) => ({ ...prev, [msg.name]: null }));
      }
    },
    [
      token,
      spaceName,
      busyByMessage,
      isReactionMine,
      onSetMessages,
      onReloadMessages,
      onAuthExpired,
      onNotify,
    ]
  );

  return {
    reactionsByMessage,
    busyByMessage,
    scopePromptVisible,
    dismissScopePrompt: () => setScopePromptVisible(false),
    ensureMessageReactions,
    toggleReaction,
    isReactionMine,
  };
}

export const ChatReactionScopeBanner: React.FC<{
  visible: boolean;
  onReauthorizeChat?: () => void;
  onDismiss: () => void;
}> = ({ visible, onReauthorizeChat, onDismiss }) => {
  if (!visible) return null;
  return (
    <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Autorizzazione Reazioni Google Chat richiesta</p>
          <p className="mt-0.5 text-[11px] opacity-90">
            Per aggiungere o rimuovere reazioni emoji, clicca su Riautorizza Google Chat e conferma il permesso richiesto.
          </p>
          {onReauthorizeChat && (
            <button
              type="button"
              onClick={() => {
                onDismiss();
                onReauthorizeChat();
              }}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-[#D91E2A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#b51722]"
            >
              <RefreshCw className="h-3 w-3" />
              Riautorizza Google Chat
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded p-0.5 text-amber-700 hover:bg-amber-200/60 dark:text-amber-300 dark:hover:bg-amber-900/60"
        title="Chiudi"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

interface ChatReactionsBarProps {
  message: ChatMessage;
  isSelf: boolean;
  myChatUserId?: string;
  userName?: string;
  detailedReactions?: ChatReaction[];
  busyEmoji?: string | null;
  preferPopoverDown?: boolean;
  isCompact?: boolean;
  onToggleReaction: (message: ChatMessage, unicodeEmoji: string) => void;
  onEnsureDetails?: (messageName: string) => void;
}

export const ChatReactionsBar: React.FC<ChatReactionsBarProps> = ({
  message,
  isSelf,
  myChatUserId,
  userName,
  detailedReactions,
  busyEmoji,
  preferPopoverDown = false,
  isCompact = false,
  onToggleReaction,
  onEnsureDetails,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullPickerOpen, setFullPickerOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const isOptimistic = !message.name || message.name.startsWith('local-optimistic-');

  const summaries = useMemo(() => {
    return (message.emojiReactionSummaries || []).filter(
      (s) => (s.reactionCount || 0) > 0 && (s.emoji?.unicode || s.emoji?.customEmoji?.emojiName)
    );
  }, [message.emojiReactionSummaries]);

  useEffect(() => {
    if (!menuOpen) {
      setFullPickerOpen(false);
      return;
    }
    const doc = containerRef.current?.ownerDocument || document;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    doc.addEventListener('mousedown', handlePointerDown);
    doc.addEventListener('keydown', handleKeyDown);
    return () => {
      doc.removeEventListener('mousedown', handlePointerDown);
      doc.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const checkMine = (unicode: string): boolean => {
    if (!detailedReactions || detailedReactions.length === 0) return false;
    return detailedReactions.some((r) => {
      if (r.emoji?.unicode !== unicode) return false;
      if (myChatUserId && r.user?.name === myChatUserId) return true;
      if (
        userName &&
        r.user?.displayName &&
        r.user.displayName.trim().toLowerCase() === userName.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });
  };

  const getReactorTooltip = (unicode: string): string => {
    const names = (detailedReactions || [])
      .filter((r) => r.emoji?.unicode === unicode)
      .map((r) => {
        if (myChatUserId && r.user?.name === myChatUserId) return 'Tu';
        return r.user?.displayName || 'Collega Workspace';
      });
    const uniqueNames = Array.from(new Set(names));
    if (uniqueNames.length > 0) {
      return `${unicode} ${uniqueNames.join(', ')} — clicca per mettere o togliere`;
    }
    return `${unicode} — clicca per mettere o togliere la reazione`;
  };

  if (isOptimistic && summaries.length === 0) return null;

  const popoverPosClass = `${preferPopoverDown ? 'top-full mt-1.5' : 'bottom-full mb-1.5'} ${
    isSelf ? 'right-0' : 'left-0'
  }`;

  return (
    <div
      ref={containerRef}
      className={`relative mt-1 flex flex-wrap items-center gap-1 ${
        isSelf ? 'justify-end' : 'justify-start'
      }`}
    >
      {summaries.map((s, idx) => {
        const unicode = s.emoji?.unicode;
        const customName = s.emoji?.customEmoji?.emojiName;
        const label = unicode || (customName ? `:${customName}:` : '');
        if (!label) return null;
        const isMine = unicode ? checkMine(unicode) : false;
        const isBusy = Boolean(unicode && busyEmoji === unicode);

        return (
          <button
            key={`${message.name}-rx-${unicode || customName || idx}`}
            type="button"
            disabled={!unicode || Boolean(busyEmoji) || isOptimistic}
            onMouseEnter={() => {
              if (message.name && !isOptimistic) {
                onEnsureDetails?.(message.name);
              }
            }}
            onClick={() => {
              if (unicode) onToggleReaction(message, unicode);
            }}
            title={unicode ? getReactorTooltip(unicode) : `Emoji personalizzata ${label}`}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums transition-all ${
              isMine
                ? 'border-[#0F6CBD]/50 bg-sky-50 text-[#0F6CBD] ring-1 ring-[#0F6CBD]/20 dark:border-[#479EF5]/50 dark:bg-sky-950/70 dark:text-[#66B2FF]'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            } ${isBusy ? 'scale-95 opacity-60' : ''}`}
          >
            <span className={isCompact ? 'text-xs leading-none' : 'text-[13px] leading-none'}>
              {label}
            </span>
            <span>{s.reactionCount || 1}</span>
          </button>
        );
      })}

      {!isOptimistic && (
        <div className="relative inline-flex items-center">
          <button
            type="button"
            disabled={Boolean(busyEmoji)}
            onClick={() => setMenuOpen((prev) => !prev)}
            title="Aggiungi reazione emoji"
            aria-label="Aggiungi reazione emoji"
            className={`inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[11px] transition-all ${
              menuOpen
                ? 'border-[#0F6CBD]/50 bg-sky-50 text-[#0F6CBD] opacity-100 dark:border-[#479EF5]/50 dark:bg-sky-950/70 dark:text-[#479EF5]'
                : summaries.length > 0
                ? 'border-slate-200 bg-white/90 text-slate-400 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                : 'border-transparent bg-transparent text-slate-400 opacity-75 hover:border-slate-200 hover:bg-white hover:text-slate-700 group-hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 dark:hover:border-slate-700 dark:hover:bg-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <SmilePlus className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div
              className={`absolute z-40 rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 ${popoverPosClass} ${
                fullPickerOpen ? (isCompact ? 'w-64 p-2.5' : 'w-72 p-3') : 'p-1.5'
              }`}
            >
              {/* Quick-react strip */}
              <div className="flex items-center gap-0.5">
                {QUICK_CHAT_REACTIONS.map((item) => {
                  const isMine = checkMine(item.emoji);
                  return (
                    <button
                      key={item.emoji}
                      type="button"
                      title={item.label}
                      onClick={() => {
                        setMenuOpen(false);
                        onToggleReaction(message, item.emoji);
                      }}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg text-base transition-transform hover:scale-110 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        isMine ? 'bg-sky-50 ring-1 ring-[#0F6CBD]/40 dark:bg-sky-950/70' : ''
                      }`}
                    >
                      {item.emoji}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setFullPickerOpen((prev) => !prev)}
                  title={fullPickerOpen ? 'Nascondi tutte le emoji' : 'Altre emoji (es. cerca "crepapelle")'}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-semibold transition-colors ${
                    fullPickerOpen
                      ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Plus className={`h-3.5 w-3.5 transition-transform ${fullPickerOpen ? 'rotate-45' : ''}`} />
                </button>
              </div>

              {/* Expandable Full Emoji Picker */}
              {fullPickerOpen && (
                <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <EmojiPickerPanel
                    maxHeightClass={isCompact ? 'max-h-44' : 'max-h-52'}
                    onSelectEmoji={(em) => {
                      setMenuOpen(false);
                      onToggleReaction(message, em);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
