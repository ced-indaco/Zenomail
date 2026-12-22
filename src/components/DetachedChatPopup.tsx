import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronUp,
  Copy,
  ExternalLink,
  GripHorizontal,
  Hash,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MonitorUp,
  Paperclip,
  RefreshCw,
  Send,
  Smile,
  Sticker,
  X,
} from 'lucide-react';
import {
  batchGetPeopleByChatUserIds,
  ChatMessage,
  ChatSpace,
  getGoogleChatWebUrl,
  listChatMembers,
  listChatMessages,
  sendChatMessage,
  uploadChatAttachment,
  UploadedChatAttachment,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { CHAT_STICKERS, ChatStickerDef, renderStickerToPngBlob } from '../lib/chatMedia';
import { normalizeEmailKey, PRESENCE_META, ZenoPresenceStatus } from '../lib/presenceService';
import { ExternalMonitorPortal, openExternalMonitorWindow } from '../lib/externalMonitorWindow';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { UserAvatar } from './UserAvatar';
import { computeChatMessageTickState, MessageStatusTicks } from './MessageStatusTicks';
import {
  ChatAttachmentBubble,
  DetachedChatTarget,
  findContactForChatName,
  normalizePersonText,
  PendingLocalAttachment,
} from './chatShared';
import {
  ChatReactionsBar,
  ChatReactionScopeBanner,
  useChatReactions,
} from './ChatReactionsBar';

interface DetachedChatPopupProps {
  target: DetachedChatTarget;
  token: string;
  isMobile?: boolean;
  contacts: WorkspaceContact[];
  userEmail: string;
  userName: string;
  selfPhotoUrl?: string | null;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  minimized: boolean;
  onToggleMinimized: (next: boolean) => void;
  unreadWhileMinimized: number;
  onClearUnread: () => void;
  onIncomingMessage?: (sender: string, text: string, spaceName: string) => void;
  onOpenInFullChat?: (space: ChatSpace) => void;
  onDiscoverPresenceEmails?: (emails: string[]) => void;
  onReauthorizeChat?: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onClose: () => void;
}

const DEFAULT_POPUP_W = 450;
const DEFAULT_POPUP_H = 590;

export const DetachedChatPopup: React.FC<DetachedChatPopupProps> = ({
  target,
  token,
  isMobile = false,
  contacts,
  userEmail,
  userName,
  selfPhotoUrl,
  presenceByEmail,
  minimized,
  onToggleMinimized,
  unreadWhileMinimized,
  onClearUnread,
  onIncomingMessage,
  onOpenInFullChat,
  onDiscoverPresenceEmails,
  onReauthorizeChat,
  onAuthExpired,
  onNotify,
  onClose,
}) => {
  const { space, title, partnerEmail, partnerPhotoUrl } = target;
  const isDm = space.spaceType === 'DIRECT_MESSAGE';

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(true);
  const [draftMsg, setDraftMsg] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingLocalAttachment[]>([]);
  const [pickerMode, setPickerMode] = useState<'none' | 'emoji' | 'sticker'>('none');
  const [sendingStickerId, setSendingStickerId] = useState<string | null>(null);
  const [sendError, setSendError] = useState<{
    message: string;
    isPermissionDenied?: boolean;
    isBotDm?: boolean;
    isCrossDomain?: boolean;
    blockedDomain?: string;
    isInvitedPending?: boolean;
  } | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [myChatUserId, setMyChatUserId] = useState<string>(target.myChatUserId || '');
  const [userEmailMap, setUserEmailMap] = useState<Record<string, string>>(
    target.knownUserEmails || {}
  );
  const [userPhotoMap, setUserPhotoMap] = useState<Record<string, string>>(
    target.knownUserPhotos || {}
  );
  const [memberEmails, setMemberEmails] = useState<string[]>([]);
  const [memberCount, setMemberCount] = useState<number>(target.memberCount || 0);
  const [hasInvitedPending, setHasInvitedPending] = useState<boolean>(
    Boolean(target.hasInvitedPending)
  );
  const [resolvedMemberTitle, setResolvedMemberTitle] = useState<string>('');

  // Floating position / maximize / external 2nd-monitor state
  const [popupPos, setPopupPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 48, y: 48 };
    const w = Math.min(DEFAULT_POPUP_W, Math.max(300, window.innerWidth - 24));
    const h = Math.min(DEFAULT_POPUP_H, Math.max(280, window.innerHeight - 36));
    return {
      x: Math.max(12, window.innerWidth - w - 24),
      y: Math.max(12, window.innerHeight - h - 24),
    };
  });
  const [maximized, setMaximized] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipRef = useRef<Window | null>(null);
  pipRef.current = pipWindow;
  const pipDockingBackRef = useRef(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const fileUploadRef = useRef<HTMLInputElement>(null);
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const contactsRef = useRef<WorkspaceContact[]>(contacts);
  contactsRef.current = contacts;
  const myChatUserIdRef = useRef<string>(myChatUserId);
  myChatUserIdRef.current = myChatUserId;
  const onIncomingMessageRef = useRef(onIncomingMessage);
  onIncomingMessageRef.current = onIncomingMessage;
  const onClearUnreadRef = useRef(onClearUnread);
  onClearUnreadRef.current = onClearUnread;

  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => {
      composerInputRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const resolvePresence = useCallback(
    (email?: string): ZenoPresenceStatus | undefined => {
      if (!email) return undefined;
      if (presenceByEmail) {
        const key = normalizeEmailKey(email);
        if (key && key in presenceByEmail) {
          return presenceByEmail[key];
        }
      }
      return 'offline';
    },
    [presenceByEmail]
  );

  // Sync metadata when switching target space
  useEffect(() => {
    setMyChatUserId(target.myChatUserId || '');
    setUserEmailMap(target.knownUserEmails || {});
    setUserPhotoMap(target.knownUserPhotos || {});
    setMemberCount(target.memberCount || 0);
    setHasInvitedPending(Boolean(target.hasInvitedPending));
    setMemberEmails([]);
    setResolvedMemberTitle('');
    setMessages([]);
    setSendError(null);
    prevMsgCountRef.current = 0;
    setPickerMode('none');
    setPendingAttachments((prev) => {
      prev.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
      return [];
    });
    if (!minimized) {
      onClearUnread();
      focusComposer();
    }
  }, [target.space.name]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close PiP external window cleanly if popup unmounts
  useEffect(() => {
    return () => {
      if (pipRef.current && !pipRef.current.closed) {
        pipDockingBackRef.current = true;
        pipRef.current.close();
      }
    };
  }, []);

  // Load members for group spaces (or self ID if missing)
  useEffect(() => {
    if (!token || !space.name) return;
    if (isDm && myChatUserIdRef.current) return;
    let cancelled = false;
    const loadMembersMeta = async () => {
      try {
        const members = await listChatMembers(token, space.name);
        if (cancelled) return;
        const humans = members.filter((m) => m.member?.type !== 'BOT');
        if (!isDm) setMemberCount(humans.length);

        const emailUpdates: Record<string, string> = {};
        const photoUpdates: Record<string, string> = {};
        const discovered: string[] = [];
        const unresolvedIds: string[] = [];
        const cleanSelf = normalizeEmailKey(userEmail);
        let detectedSelfId = myChatUserIdRef.current;

        for (const m of humans) {
          const uId = m.member?.name || '';
          const dName = m.member?.displayName || '';
          const matched = dName ? findContactForChatName(dName, contactsRef.current) : undefined;
          if (matched?.email) {
            if (uId) emailUpdates[uId] = matched.email;
            discovered.push(matched.email);
            if (!detectedSelfId && uId && cleanSelf && normalizeEmailKey(matched.email) === cleanSelf) {
              detectedSelfId = uId;
            }
          } else if (uId && !userEmailMap[uId]) {
            unresolvedIds.push(uId);
          }
          if (!detectedSelfId && uId && dName && userName && normalizePersonText(dName) === normalizePersonText(userName)) {
            detectedSelfId = uId;
          }
        }

        if (unresolvedIds.length > 0 && !isDm) {
          const resolved = await batchGetPeopleByChatUserIds(token, unresolvedIds.slice(0, 20)).catch(
            () => ({} as Record<string, { name?: string; email?: string; photoUrl?: string }>)
          );
          if (cancelled) return;
          for (const [uid, info] of Object.entries(resolved)) {
            if (info?.email) {
              emailUpdates[uid] = info.email;
              discovered.push(info.email);
              if (!detectedSelfId && cleanSelf && normalizeEmailKey(info.email) === cleanSelf) {
                detectedSelfId = uid;
              }
            }
            if (info?.photoUrl) {
              photoUpdates[uid] = info.photoUrl;
            }
          }
        }

        if (detectedSelfId && detectedSelfId !== myChatUserIdRef.current) {
          setMyChatUserId(detectedSelfId);
        }
        setHasInvitedPending(
          humans.some(
            (m) => (!detectedSelfId || m.member?.name !== detectedSelfId) && m.state === 'INVITED'
          )
        );
        const nonSelfNames = humans
          .filter((m) => !detectedSelfId || m.member?.name !== detectedSelfId)
          .map((m) => m.member?.displayName?.trim() || '')
          .filter(Boolean);
        if (nonSelfNames.length > 0) {
          setResolvedMemberTitle(
            isDm
              ? nonSelfNames[0]
              : nonSelfNames.length > 3
              ? `${nonSelfNames.slice(0, 3).join(', ')} +${nonSelfNames.length - 3}`
              : nonSelfNames.join(', ')
          );
        }
        if (Object.keys(emailUpdates).length > 0) {
          setUserEmailMap((prev) => ({ ...prev, ...emailUpdates }));
        }
        if (Object.keys(photoUpdates).length > 0) {
          setUserPhotoMap((prev) => ({ ...prev, ...photoUpdates }));
        }
        if (discovered.length > 0) {
          setMemberEmails(Array.from(new Set(discovered.map((e) => normalizeEmailKey(e)))));
          onDiscoverPresenceEmails?.(discovered);
        }
      } catch {
        // non-blocking metadata hydration
      }
    };
    void loadMembersMeta();
    return () => {
      cancelled = true;
    };
  }, [token, space.name, isDm, userEmail, userName, onDiscoverPresenceEmails]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingMsgs(true);
      try {
        const list = await listChatMessages(token, space.name);
        setMessages((prev) => {
          if (silent && prev.length > 0 && list.length > prev.length) {
            const newest = list[list.length - 1];
            const myId = myChatUserIdRef.current;
            const isSelf =
              (myId && newest.sender?.name === myId) ||
              (userName && newest.sender?.displayName?.toLowerCase() === userName.toLowerCase());
            if (!isSelf) {
              onIncomingMessageRef.current?.(
                newest.sender?.displayName || title || 'Collega Google Chat',
                newest.text || newest.formattedText || 'Nuovo allegato/messaggio',
                space.name
              );
            }
          }
          return list;
        });
        if (!minimized || (pipRef.current && !pipRef.current.closed)) {
          onClearUnreadRef.current();
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!silent) {
          onNotify(err instanceof Error ? err.message : 'Errore messaggi Google Chat.', 'error');
        }
      } finally {
        if (!silent) setLoadingMsgs(false);
      }
    },
    [token, space.name, title, userName, minimized, onAuthExpired, onNotify]
  );

  const reloadMessagesSilent = useCallback(() => {
    return loadMessages(true);
  }, [loadMessages]);

  const {
    reactionsByMessage,
    busyByMessage,
    scopePromptVisible: reactionScopePromptVisible,
    dismissScopePrompt: dismissReactionScopePrompt,
    ensureMessageReactions,
    toggleReaction,
  } = useChatReactions({
    token,
    spaceName: space.name,
    messages,
    myChatUserId,
    userName,
    onSetMessages: setMessages,
    onReloadMessages: reloadMessagesSilent,
    onAuthExpired,
    onNotify,
  });

  useEffect(() => {
    void loadMessages(false);
    const timer = window.setInterval(() => {
      const externalOpen = Boolean(pipRef.current && !pipRef.current.closed);
      if (document.visibilityState === 'visible' || externalOpen) {
        void loadMessages(true);
      }
    }, 6500);
    return () => window.clearInterval(timer);
  }, [loadMessages]);

  useEffect(() => {
    if (messages.length !== prevMsgCountRef.current) {
      prevMsgCountRef.current = messages.length;
      if (!minimized || (pipRef.current && !pipRef.current.closed)) {
        const el = messagesScrollRef.current;
        if (el) {
          window.requestAnimationFrame(() => {
            el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
          });
        }
      }
    }
  }, [messages, minimized]);

  // Dragging logic
  useEffect(() => {
    if (!isDragging) return;
    const onMove = (ev: MouseEvent) => {
      const w = Math.min(DEFAULT_POPUP_W, window.innerWidth - 24);
      const nextX = Math.max(
        8,
        Math.min(window.innerWidth - w - 8, ev.clientX - dragOffsetRef.current.dx)
      );
      const nextY = Math.max(
        8,
        Math.min(window.innerHeight - 96, ev.clientY - dragOffsetRef.current.dy)
      );
      setPopupPos({ x: nextX, y: nextY });
    };
    const onUp = () => {
      setIsDragging(false);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging]);

  const addLocalFiles = (files: File[]) => {
    const next: PendingLocalAttachment[] = [];
    for (const file of files) {
      if (file.size > 20 * 1024 * 1024) {
        onNotify(`Il file "${file.name}" supera il limite di 20 MB.`, 'error');
        continue;
      }
      const isImg = (file.type || '').startsWith('image/');
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        filename: file.name || `immagine-${Date.now()}.png`,
        mimeType: file.type || 'application/octet-stream',
        previewUrl: isImg ? URL.createObjectURL(file) : undefined,
        isImage: isImg,
      });
    }
    if (next.length > 0) {
      setPendingAttachments((prev) => [...prev, ...next]);
      focusComposer();
    }
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found?.previewUrl) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const crossDomainInfo = useMemo(() => {
    const selfDomain = (userEmail.split('@')[1] || '').trim().toLowerCase();
    const partnerDomain = ((partnerEmail || '').split('@')[1] || '').trim().toLowerCase();
    const allKnownEmails = [...memberEmails, ...Object.values(userEmailMap)];
    let externalMemberDomain = '';
    if (selfDomain) {
      for (const em of allKnownEmails) {
        const dom = ((em || '').split('@')[1] || '').trim().toLowerCase();
        if (dom && dom !== selfDomain) {
          externalMemberDomain = dom;
          break;
        }
      }
    }
    const hasDifferentPartnerDomain = Boolean(
      selfDomain && partnerDomain && partnerDomain !== selfDomain
    );
    const isCrossDomain = Boolean(
      space.externalUserAllowed || hasDifferentPartnerDomain || externalMemberDomain
    );
    const blockedDomain =
      (hasDifferentPartnerDomain ? partnerDomain : externalMemberDomain) || '';
    return { isCrossDomain, blockedDomain };
  }, [space.externalUserAllowed, userEmail, partnerEmail, memberEmails, userEmailMap]);

  const reportSendFailure = useCallback(
    (err: unknown) => {
      const rawMsg = err instanceof Error ? err.message : 'Invio non riuscito.';
      const isPermDenied =
        rawMsg.toLowerCase().includes('permission denied') ||
        rawMsg.toLowerCase().includes('permission_denied') ||
        rawMsg.toLowerCase().includes('insufficient') ||
        rawMsg.includes('(403)');
      if (isPermDenied && space.singleUserBotDm) {
        const botMsg =
          'Chat automatica di un’app/bot (sola lettura): non è possibile rispondere qui.';
        setSendError({ message: botMsg, isPermissionDenied: true, isBotDm: true });
        onNotify(botMsg, 'error');
        return;
      }
      if (isPermDenied) {
        setSendError({
          message: rawMsg,
          isPermissionDenied: true,
          isBotDm: false,
          isCrossDomain: crossDomainInfo.isCrossDomain,
          blockedDomain: crossDomainInfo.blockedDomain,
        });

        const spaceName = space.name;
        const myId = myChatUserIdRef.current;
        void listChatMembers(token, spaceName)
          .then((members) => {
            const hasInvited = members.some(
              (m) =>
                m.state === 'INVITED' &&
                m.member?.type !== 'BOT' &&
                (!myId || m.member?.name !== myId)
            );
            if (hasInvited) {
              setSendError((prev) => (prev ? { ...prev, isInvitedPending: true } : prev));
            }
          })
          .catch(() => {
            // non-blocking diagnostic check
          });

        if (crossDomainInfo.isCrossDomain) {
          onNotify(
            crossDomainInfo.blockedDomain
              ? `Prima chat con @${crossDomainInfo.blockedDomain} da accettare su Google Chat / Gmail Web.`
              : 'Richiesta chat tra domini da accettare su Google Chat / Gmail Web.',
            'error'
          );
          return;
        }
        onNotify(
          isDm
            ? 'Invio negato: verifica se c’è una richiesta chat da accettare su Google Chat Web.'
            : 'Invio negato in questo spazio: potrebbe avere un invito in attesa o essere di soli annunci.',
          'error'
        );
        return;
      }
      setSendError({ message: rawMsg, isPermissionDenied: false, isBotDm: false });
      onNotify(rawMsg, 'error');
    },
    [token, space.name, space.singleUserBotDm, isDm, onNotify, crossDomainInfo]
  );

  const handleSendMessageDirect = async () => {
    if (submitting) return;
    const textToSend = draftMsg.trim();
    const toUpload = [...pendingAttachments];
    if (!textToSend && toUpload.length === 0) return;

    setDraftMsg('');
    setPendingAttachments([]);
    setPickerMode('none');
    setSendError(null);
    focusComposer();
    setSubmitting(true);

    try {
      const uploadedAttachments: UploadedChatAttachment[] = [];
      for (const item of toUpload) {
        const up = await uploadChatAttachment(
          token,
          space.name,
          item.file,
          item.filename,
          item.mimeType
        );
        uploadedAttachments.push(up);
      }
      await sendChatMessage(token, space.name, textToSend, uploadedAttachments);
      for (const item of toUpload) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      await loadMessages(true);
    } catch (err) {
      setDraftMsg((curr) => curr || textToSend);
      if (toUpload.length > 0) {
        setPendingAttachments((curr) => (curr.length > 0 ? curr : toUpload));
      }
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        reportSendFailure(err);
      }
    } finally {
      setSubmitting(false);
      focusComposer();
    }
  };

  const handleSendSticker = async (sticker: ChatStickerDef) => {
    if (submitting || sendingStickerId) return;
    setSendingStickerId(sticker.id);
    setPickerMode('none');
    setSendError(null);
    focusComposer();
    try {
      const blob = await renderStickerToPngBlob(sticker);
      const uploaded = await uploadChatAttachment(
        token,
        space.name,
        blob,
        `sticker-${sticker.id}.png`,
        'image/png'
      );
      await sendChatMessage(token, space.name, '', [uploaded]);
      await loadMessages(true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        reportSendFailure(err);
      }
    } finally {
      setSendingStickerId(null);
      focusComposer();
    }
  };

  const handleInsertEmoji = (emoji: string) => {
    const input = composerInputRef.current;
    if (input && typeof input.selectionStart === 'number') {
      const start = input.selectionStart;
      const end = input.selectionEnd ?? start;
      const next = `${draftMsg.slice(0, start)}${emoji}${draftMsg.slice(end)}`;
      setDraftMsg(next);
      window.requestAnimationFrame(() => {
        if (composerInputRef.current) {
          composerInputRef.current.focus();
          const pos = start + emoji.length;
          composerInputRef.current.setSelectionRange(pos, pos);
        }
      });
    } else {
      setDraftMsg((prev) => `${prev}${emoji}`);
      focusComposer();
    }
  };

  const dmPresence =
    isDm && !space.singleUserBotDm && partnerEmail ? resolvePresence(partnerEmail) : undefined;
  const dmMeta = dmPresence ? PRESENCE_META[dmPresence] : null;
  const groupOnlineCount = memberEmails.filter((em) => {
    const st = resolvePresence(em);
    return st === 'online' || st === 'busy';
  }).length;

  const displayTitle = useMemo(() => {
    if (space.displayName) return space.displayName;
    if (title && title !== 'Chat diretta' && title !== space.name) return title;
    if (partnerEmail) {
      const matched = contacts.find(
        (c) => c.email && normalizeEmailKey(c.email) === normalizeEmailKey(partnerEmail)
      );
      if (matched?.name) return matched.name;
    }
    if (resolvedMemberTitle) return resolvedMemberTitle;
    if (isDm) {
      const cleanSelf = normalizeEmailKey(userEmail);
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (!msg.sender || msg.sender.type === 'BOT') continue;
        const sId = msg.sender.name || '';
        const sName = msg.sender.displayName?.trim() || '';
        const isSelfSender =
          (myChatUserId && sId === myChatUserId) ||
          (cleanSelf && sId === `users/${cleanSelf}`) ||
          (userName && sName && normalizePersonText(sName) === normalizePersonText(userName));
        if (!isSelfSender && sName) return sName;
      }
    }
    if (partnerEmail) return partnerEmail;
    return title || (isDm ? 'Chat diretta' : 'Gruppo Google Chat');
  }, [space.displayName, space.name, title, partnerEmail, contacts, resolvedMemberTitle, isDm, userEmail, messages, myChatUserId, userName]);

  const inExternal = Boolean(pipWindow && !pipWindow.closed);

  // Minimized floating dock bar (only when not inside external PiP window)
  if (minimized && !inExternal) {
    if (typeof document === 'undefined') return null;
    return createPortal(
      <div
        role="region"
        aria-label={`Chat ridotta: ${displayTitle}`}
        className={`fixed z-[75] flex items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-white shadow-2xl ${
          isMobile ? 'bottom-18 left-3 right-3' : 'bottom-4 right-4 w-[310px]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onToggleMinimized(false);
            onClearUnread();
            focusComposer();
          }}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          title="Espandi chat"
        >
          {isDm ? (
            <UserAvatar
              name={displayTitle}
              email={partnerEmail}
              photoUrl={partnerPhotoUrl}
              contacts={contacts}
              selfEmail={userEmail}
              selfPhotoUrl={selfPhotoUrl}
              presenceStatus={dmPresence}
              size="sm"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/30 text-[#479EF5]">
              <Hash className="h-3.5 w-3.5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-white">{displayTitle}</p>
            <p className="truncate text-[10px] text-slate-300">
              {unreadWhileMinimized > 0
                ? `${unreadWhileMinimized} ${
                    unreadWhileMinimized === 1 ? 'nuovo messaggio' : 'nuovi messaggi'
                  }`
                : dmMeta
                ? dmMeta.label
                : 'Chat in popup · Clicca per aprire'}
            </p>
          </div>
          {unreadWhileMinimized > 0 && (
            <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#0F6CBD] px-1.5 font-mono text-[10px] font-bold text-white tabular-nums">
              {unreadWhileMinimized > 99 ? '99+' : unreadWhileMinimized}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              onToggleMinimized(false);
              onClearUnread();
              focusComposer();
            }}
            className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Ripristina popup chat"
            aria-label="Ripristina popup chat"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-300 hover:bg-red-600 hover:text-white"
            title="Chiudi popup chat"
            aria-label="Chiudi popup chat"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>,
      document.body
    );
  }

  if (typeof document === 'undefined') return null;

  const popupContent = (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={`Popup chat: ${displayTitle}`}
      style={
        inExternal
          ? { width: '100%', height: '100%' }
          : maximized || isMobile
          ? {
              left: isMobile ? '8px' : '12px',
              top: isMobile ? '12px' : '12px',
              right: isMobile ? '8px' : '12px',
              bottom: isMobile ? '12px' : '12px',
            }
          : {
              left: `${Math.max(
                12,
                Math.min(
                  window.innerWidth - Math.min(DEFAULT_POPUP_W, Math.max(300, window.innerWidth - 24)) - 12,
                  popupPos.x
                )
              )}px`,
              top: `${Math.max(
                12,
                Math.min(
                  window.innerHeight - Math.min(DEFAULT_POPUP_H, Math.max(280, window.innerHeight - 36)) - 12,
                  popupPos.y
                )
              )}px`,
              width: `min(${DEFAULT_POPUP_W}px, calc(100vw - 24px))`,
              height: `min(${DEFAULT_POPUP_H}px, calc(100vh - 36px))`,
            }
      }
      className={
        inExternal
          ? 'relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]'
          : 'fixed z-[75] flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-300 bg-[#F5F7FA] shadow-2xl dark:border-slate-700 dark:bg-[#0B1120]'
      }
    >
      {/* Popup Top Bar */}
      <div
        onMouseDown={(e) => {
          if (inExternal || maximized || isMobile) return;
          if ((e.target as HTMLElement).closest('button')) return;
          const rect = e.currentTarget.parentElement?.getBoundingClientRect();
          dragOffsetRef.current = {
            dx: e.clientX - (rect?.left ?? popupPos.x),
            dy: e.clientY - (rect?.top ?? popupPos.y),
          };
          setIsDragging(true);
        }}
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-white select-none ${
          inExternal || maximized || isMobile ? '' : 'cursor-move'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {!inExternal && !isMobile && (
            <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" />
          )}
          {isDm ? (
            <UserAvatar
              name={displayTitle}
              email={partnerEmail}
              photoUrl={partnerPhotoUrl}
              contacts={contacts}
              selfEmail={userEmail}
              selfPhotoUrl={selfPhotoUrl}
              presenceStatus={dmPresence}
              size="sm"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/30 text-[#479EF5]">
              <Hash className="h-3.5 w-3.5" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-white">{displayTitle}</span>
              {dmMeta && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-slate-300">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: dmMeta.dotColor }}
                  />
                  {dmMeta.label}
                </span>
              )}
            </div>
            <p className="truncate text-[10px] text-slate-400">
              {partnerEmail
                ? partnerEmail
                : isDm
                ? 'Google Chat · Popup attivo'
                : memberCount > 0
                ? `${memberCount} membri${groupOnlineCount > 0 ? ` · ${groupOnlineCount} online` : ''}`
                : 'Spazio Google Chat · Popup attivo'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void loadMessages(false)}
            className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Aggiorna messaggi"
            aria-label="Aggiorna messaggi"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingMsgs ? 'animate-spin' : ''}`} />
          </button>

          {onOpenInFullChat && !inExternal && (
            <button
              type="button"
              onClick={() => onOpenInFullChat(space)}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              title="Vai alla vista Chat completa"
              aria-label="Vai alla vista Chat completa"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}

          {!isMobile && (
            <button
              type="button"
              onClick={async () => {
                if (pipWindow && !pipWindow.closed) {
                  pipDockingBackRef.current = true;
                  pipWindow.close();
                  setPipWindow(null);
                  return;
                }
                const win = await openExternalMonitorWindow({
                  title: `${displayTitle} — Zeno Chat`,
                  width: 480,
                  height: 640,
                  onError: (msg) => onNotify(msg, 'error'),
                });
                if (win) {
                  setIsDragging(false);
                  setMaximized(false);
                  onToggleMinimized(false);
                  setPipWindow(win);
                }
              }}
              className={`rounded p-1 transition-colors ${
                inExternal
                  ? 'bg-white/20 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
              title={
                inExternal
                  ? 'Riporta chat dentro Zeno'
                  : 'Sposta su altro monitor o finestra separata'
              }
              aria-label={inExternal ? 'Riporta chat dentro Zeno' : 'Sposta su altro monitor'}
            >
              <MonitorUp className="h-3.5 w-3.5" />
            </button>
          )}

          {!inExternal && (
            <button
              type="button"
              onClick={() => {
                setMaximized(false);
                onToggleMinimized(true);
              }}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              title="Riduci a icona"
              aria-label="Riduci a icona"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          )}

          {!inExternal && !isMobile && (
            <button
              type="button"
              onClick={() => setMaximized((v) => !v)}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              title={maximized ? 'Ripristina dimensione' : 'Espandi'}
              aria-label={maximized ? 'Ripristina dimensione' : 'Espandi'}
            >
              {maximized ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-300 hover:bg-red-600 hover:text-white"
            title="Chiudi popup chat"
            aria-label="Chiudi popup chat"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Messages Body */}
      <div
        ref={messagesScrollRef}
        className="zeno-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5"
      >
        {loadingMsgs && messages.length === 0 ? (
          <div className="space-y-2.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-14 animate-pulse rounded-xl bg-white dark:bg-slate-900"
              />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Nessun messaggio ancora in questa chat. Scrivi qui sotto per iniziare!
            </p>
          </div>
        ) : (
          messages.map((m, msgIdx) => {
            const isSelf = Boolean(
              (myChatUserId && m.sender?.name === myChatUserId) ||
                (userName && m.sender?.displayName?.toLowerCase() === userName.toLowerCase())
            );
            const chatTick = computeChatMessageTickState({
              msg: m,
              msgIndex: msgIdx,
              allMessages: messages,
              isSelf,
              isBotDm: Boolean(space.singleUserBotDm),
              hasInvitedPending,
              myMemberId: myChatUserId,
              userName,
            });
            const senderLabel = isSelf
              ? 'Tu'
              : m.sender?.displayName ||
                (isDm ? title : m.sender?.name || 'Collega Workspace');
            const senderId = m.sender?.name || '';
            const avatarName = isSelf ? userName : senderLabel;
            const avatarEmail = isSelf
              ? userEmail
              : isDm
              ? partnerEmail
              : (senderId && userEmailMap[senderId]) ||
                findContactForChatName(senderLabel, contacts)?.email;

            return (
              <div
                key={m.name}
                className={`group flex items-end gap-2 ${isSelf ? 'justify-end' : 'justify-start'}`}
              >
                {!isSelf && (
                  <UserAvatar
                    name={avatarName}
                    email={avatarEmail}
                    photoUrl={senderId ? userPhotoMap[senderId] : undefined}
                    contacts={contacts}
                    selfEmail={userEmail}
                    selfPhotoUrl={selfPhotoUrl}
                    presenceStatus={resolvePresence(avatarEmail)}
                    size="sm"
                  />
                )}
                <div
                  className={`flex max-w-[82%] flex-col ${
                    isSelf ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`w-fit max-w-full rounded-xl px-3 py-2 ${
                      isSelf
                        ? 'bg-[#0F6CBD] text-white'
                        : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          isSelf ? 'text-white/90' : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {senderLabel}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] tabular-nums ${
                          isSelf ? 'text-white/75' : 'text-slate-400'
                        }`}
                      >
                        <span>
                          {m.createTime
                            ? new Date(m.createTime).toLocaleString('it-IT', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                        {chatTick && (
                          <MessageStatusTicks
                            state={chatTick.state}
                            tone="blueBubble"
                            tooltip={chatTick.tooltip}
                          />
                        )}
                      </span>
                    </div>
                    {(m.text || m.formattedText) && (
                      <p className="mt-0.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[13px] leading-relaxed">
                        {m.text || m.formattedText}
                      </p>
                    )}
                    {Array.isArray(m.attachment) &&
                      m.attachment.length > 0 &&
                      m.attachment.map((att, idx) => (
                        <ChatAttachmentBubble
                          key={att.name || `${m.name}-att-${idx}`}
                          token={token}
                          att={att}
                          isSelf={isSelf}
                        />
                      ))}
                  </div>
                  <ChatReactionsBar
                    message={m}
                    isSelf={isSelf}
                    myChatUserId={myChatUserId}
                    userName={userName}
                    detailedReactions={reactionsByMessage[m.name]}
                    busyEmoji={busyByMessage[m.name]}
                    preferPopoverDown={msgIdx <= 1}
                    isCompact
                    onEnsureDetails={ensureMessageReactions}
                    onToggleReaction={toggleReaction}
                  />
                </div>
                {isSelf && (
                  <UserAvatar
                    name={userName}
                    email={userEmail}
                    contacts={contacts}
                    selfEmail={userEmail}
                    selfPhotoUrl={selfPhotoUrl}
                    presenceStatus={resolvePresence(userEmail)}
                    size="sm"
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <div className="relative shrink-0 border-t border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
        {space.singleUserBotDm ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>Chat automatica di un’app/bot (sola lettura).</span>
          </div>
        ) : (
          <>
        <ChatReactionScopeBanner
          visible={reactionScopePromptVisible}
          onReauthorizeChat={onReauthorizeChat}
          onDismiss={dismissReactionScopePrompt}
        />

        {sendError && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="flex min-w-0 items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 space-y-1">
                {sendError.isBotDm ? (
                  <p className="font-medium">{sendError.message}</p>
                ) : sendError.isPermissionDenied && (sendError.isCrossDomain || sendError.isInvitedPending) ? (
                  <>
                    <p className="font-semibold">
                      {sendError.isInvitedPending
                        ? 'Richiesta chat in attesa di accettazione'
                        : 'Prima chat tra domini o richiesta da accettare'}
                      {sendError.blockedDomain ? ` (@${sendError.blockedDomain})` : ''}
                    </p>
                    <p className="leading-snug opacity-90">
                      Per la prima chat con un altro dominio
                      {sendError.blockedDomain ? ` (@${sendError.blockedDomain})` : ''}, occorre accettare la
                      richiesta una volta in Gmail / Google Chat Web (le API non consentono l’accettazione da
                      app esterne).
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <a
                        href={getGoogleChatWebUrl(space.name)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-[#0F6CBD] px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-[#0c5aa0]"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        Apri Chat Web per accettare / rispondere
                      </a>
                      {draftMsg.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(draftMsg).then(() => {
                              setCopiedDraft(true);
                              window.setTimeout(() => setCopiedDraft(false), 2000);
                              onNotify('Bozza copiata negli appunti.', 'success');
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                        >
                          {copiedDraft ? (
                            <Check className="h-2.5 w-2.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" />
                          )}
                          {copiedDraft ? 'Copiata' : 'Copia bozza'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSendError(null);
                          void loadMessages(false);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                      >
                        Aggiorna
                      </button>
                    </div>
                    <p className="text-[10px] leading-snug opacity-90">
                      Admin Workspace:{' '}
                      <a
                        href="https://admin.google.com/ac/apps/gmail/chat"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline"
                      >
                        Impostazioni Chat (Inviti chat)
                      </a>
                      {' · '}
                      <a
                        href="https://admin.google.com/ac/owl/list?tab=configuredApps"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline"
                      >
                        Controlli API
                      </a>
                    </p>
                  </>
                ) : sendError.isPermissionDenied ? (
                  <>
                    <p className="font-semibold">Invio non consentito da Google Chat</p>
                    <p className="leading-snug opacity-90">
                      {isDm
                        ? 'Se è la prima chat con questo contatto, accetta la richiesta su Google Chat Web; altrimenti verifica il consenso dell’account.'
                        : 'Spazio con invito in attesa, di soli annunci oppure permessi Chat da riautorizzare.'}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <a
                        href={getGoogleChatWebUrl(space.name)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-[#0F6CBD] px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-[#0c5aa0]"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        Rispondi in Google Chat Web
                      </a>
                      {draftMsg.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(draftMsg).then(() => {
                              setCopiedDraft(true);
                              window.setTimeout(() => setCopiedDraft(false), 2000);
                              onNotify('Bozza copiata negli appunti.', 'success');
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                        >
                          {copiedDraft ? (
                            <Check className="h-2.5 w-2.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-2.5 w-2.5" />
                          )}
                          {copiedDraft ? 'Copiata' : 'Copia bozza'}
                        </button>
                      )}
                      {onReauthorizeChat && (
                        <button
                          type="button"
                          onClick={() => {
                            setSendError(null);
                            onReauthorizeChat();
                          }}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                          Riautorizza Chat
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSendError(null);
                          void loadMessages(false);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                      >
                        Aggiorna
                      </button>
                    </div>
                  </>
                ) : (
                  <p>{sendError.message}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSendError(null)}
              className="rounded p-0.5 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
              aria-label="Chiudi errore"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        {pickerMode !== 'none' && (
          <div className="absolute bottom-full left-2.5 z-30 mb-2 w-72 max-w-[92%] rounded-xl border border-slate-200 bg-white p-2.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPickerMode('emoji')}
                  className={`rounded-md px-2 py-1 text-xs font-semibold ${
                    pickerMode === 'emoji'
                      ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300'
                  }`}
                >
                  Emoticon
                </button>
                <button
                  type="button"
                  onClick={() => setPickerMode('sticker')}
                  className={`rounded-md px-2 py-1 text-xs font-semibold ${
                    pickerMode === 'sticker'
                      ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300'
                  }`}
                >
                  Adesivi
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPickerMode('none');
                  focusComposer();
                }}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {pickerMode === 'emoji' ? (
              <EmojiPickerPanel onSelectEmoji={handleInsertEmoji} maxHeightClass="max-h-48" />
            ) : (
              <div className="zeno-scroll grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto">
                {CHAT_STICKERS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    disabled={Boolean(sendingStickerId)}
                    onClick={() => void handleSendSticker(st)}
                    className="flex items-center gap-2 rounded-lg border p-1.5 text-left transition-transform hover:scale-[1.02] disabled:opacity-50"
                    style={{
                      backgroundColor: st.bgStart,
                      borderColor: st.border,
                      color: st.textColor,
                    }}
                  >
                    <span className="text-lg">{st.emoji}</span>
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-bold">{st.title}</p>
                      <p className="truncate text-[10px] opacity-80">{st.subtitle}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {pendingAttachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                {att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.filename}
                    className="h-7 w-7 rounded object-cover"
                  />
                ) : (
                  <Paperclip className="h-3 w-3 text-slate-400" />
                )}
                <span className="max-w-[120px] truncate text-slate-700 dark:text-slate-200">
                  {att.filename}
                </span>
                <button
                  type="button"
                  onClick={() => removePendingAttachment(att.id)}
                  className="text-slate-400 hover:text-red-600"
                  title="Rimuovi allegato"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendMessageDirect();
          }}
          className="flex items-center gap-1"
        >
          <button
            type="button"
            onClick={() => setPickerMode((m) => (m === 'emoji' ? 'none' : 'emoji'))}
            className={`shrink-0 rounded-lg p-1.5 transition-colors ${
              pickerMode === 'emoji'
                ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
            title="Inserisci emoticon"
          >
            <Smile className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setPickerMode((m) => (m === 'sticker' ? 'none' : 'sticker'))}
            className={`shrink-0 rounded-lg p-1.5 transition-colors ${
              pickerMode === 'sticker'
                ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
            title="Invia adesivo"
          >
            <Sticker className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => imageUploadRef.current?.click()}
            className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
            title="Invia immagine (o incolla screenshot con Ctrl+V)"
          >
            <ImageIcon className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => fileUploadRef.current?.click()}
            className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
            title="Allega file"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <input
            ref={imageUploadRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) addLocalFiles(files);
              if (imageUploadRef.current) imageUploadRef.current.value = '';
            }}
          />
          <input
            ref={fileUploadRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) addLocalFiles(files);
              if (fileUploadRef.current) fileUploadRef.current.value = '';
            }}
          />

          <input
            ref={composerInputRef}
            type="text"
            value={draftMsg}
            onChange={(e) => setDraftMsg(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgFiles: File[] = [];
              for (const it of items) {
                if (it.kind === 'file' && it.type.startsWith('image/')) {
                  const f = it.getAsFile();
                  if (f) imgFiles.push(f);
                }
              }
              if (imgFiles.length > 0) {
                e.preventDefault();
                addLocalFiles(imgFiles);
              }
            }}
            placeholder={`Scrivi a ${title}...`}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />

          <button
            type="submit"
            disabled={(!draftMsg.trim() && pendingAttachments.length === 0) || submitting}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg bg-[#0F6CBD] px-3 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
            aria-label="Invia messaggio"
          >
            {submitting || sendingStickerId ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </form>
          </>
        )}
      </div>
    </div>
  );

  if (inExternal) {
    return (
      <ExternalMonitorPortal
        pipWindow={pipWindow}
        title={`${title} — Zeno Chat`}
        onClosed={() => {
          if (pipDockingBackRef.current) {
            pipDockingBackRef.current = false;
            setPipWindow(null);
          } else {
            onClose();
          }
        }}
      >
        {popupContent}
      </ExternalMonitorPortal>
    );
  }

  return createPortal(popupContent, document.body);
};
