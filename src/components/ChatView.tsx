import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Hash,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smile,
  Sticker,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  addChatSpaceMember,
  batchGetPeopleByChatUserIds,
  ChatAppNotConfiguredError,
  ChatMessage,
  ChatSpace,
  findDirectMessageSpace,
  getGoogleChatWebUrl,
  listChatMembers,
  listChatMessages,
  listChatSpaces,
  listDirectoryPeople,
  removeChatSpaceMember,
  sendChatMessage,
  setupDirectMessageSpace,
  setupGroupChatSpace,
  uploadChatAttachment,
  UploadedChatAttachment,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { CHAT_STICKERS, ChatStickerDef, renderStickerToPngBlob } from '../lib/chatMedia';
import { normalizeEmailKey, PRESENCE_META, ZenoPresenceStatus } from '../lib/presenceService';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { UserAvatar } from './UserAvatar';
import { computeChatMessageTickState, MessageStatusTicks } from './MessageStatusTicks';
import {
  ChatAttachmentBubble,
  DetachedChatTarget,
  findContactForChatName,
  GroupSpaceMemberItem,
  normalizePersonText,
  parseInputEmailList,
  PendingLocalAttachment,
  PRESENCE_SORT_RANK,
} from './chatShared';
import {
  ChatReactionsBar,
  ChatReactionScopeBanner,
  useChatReactions,
} from './ChatReactionsBar';

import { EmailContactInput } from './EmailContactInput';

interface ChatViewProps {
  token: string;
  isMobile?: boolean;
  contacts: WorkspaceContact[];
  userEmail: string;
  userName: string;
  selfPhotoUrl?: string | null;
  unreadBySpace?: Record<string, number>;
  onSpaceRead?: (spaceName: string) => void;
  sidebarWidthPx?: number;
  onChangeSidebarWidthPx?: (px: number) => void;
  onIncomingMessage?: (sender: string, text: string, spaceName: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onDiscoverPresenceEmails?: (emails: string[]) => void;
  openChatRequest?: { email?: string; name?: string; spaceName?: string; nonce: number } | null;
  onClearOpenChatRequest?: () => void;
  onDetachChat?: (target: DetachedChatTarget) => void;
  detachedSpaceName?: string | null;
  onReauthorizeChat?: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  token,
  isMobile = false,
  contacts,
  userEmail,
  userName,
  selfPhotoUrl,
  unreadBySpace = {},
  onSpaceRead,
  sidebarWidthPx = 300,
  onChangeSidebarWidthPx,
  onIncomingMessage,
  onAuthExpired,
  onNotify,
  presenceByEmail,
  onDiscoverPresenceEmails,
  openChatRequest,
  onClearOpenChatRequest,
  onDetachChat,
  detachedSpaceName,
  onReauthorizeChat,
}) => {
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [spaceLabelMap, setSpaceLabelMap] = useState<Record<string, string>>({});
  const [spaceEmailMap, setSpaceEmailMap] = useState<Record<string, string>>({});
  const [spacePartnerUserIds, setSpacePartnerUserIds] = useState<Record<string, string>>({});
  const [chatUserEmailMap, setChatUserEmailMap] = useState<Record<string, string>>({});
  const [chatUserPhotoMap, setChatUserPhotoMap] = useState<Record<string, string>>({});
  const [groupSpaceMembers, setGroupSpaceMembers] = useState<
    Record<string, GroupSpaceMemberItem[]>
  >({});
  const [myChatUserIds, setMyChatUserIds] = useState<Record<string, string>>({});
  const [spaceInvitedPendingMap, setSpaceInvitedPendingMap] = useState<Record<string, boolean>>({});
  const [activeSpace, setActiveSpace] = useState<ChatSpace | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [startingChatEmail, setStartingChatEmail] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [presenceFilter, setPresenceFilter] = useState<'all' | 'online'>('all');

  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceMembers, setNewSpaceMembers] = useState('');

  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [loadingGroupMembers, setLoadingGroupMembers] = useState(false);
  const [addMemberInput, setAddMemberInput] = useState('');
  const [addingMembers, setAddingMembers] = useState(false);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<GroupSpaceMemberItem | null>(
    null
  );
  const [removingMembershipName, setRemovingMembershipName] = useState<string | null>(null);
  const [memberActionError, setMemberActionError] = useState<string | null>(null);

  const [configError, setConfigError] = useState<{ message: string; consoleUrl: string } | null>(
    null
  );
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

  const closedStorageKey = useMemo(
    () => `zeno_closed_chat_spaces_v1_${normalizeEmailKey(userEmail) || 'default'}`,
    [userEmail]
  );
  const [closedSpaceNames, setClosedSpaceNames] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(
        `zeno_closed_chat_spaces_v1_${normalizeEmailKey(userEmail) || 'default'}`
      );
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [showClosedSpaces, setShowClosedSpaces] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(closedStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setClosedSpaceNames(
        Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
      );
    } catch {
      setClosedSpaceNames([]);
    }
  }, [closedStorageKey]);

  const persistClosedSpaces = useCallback(
    (updater: (prev: string[]) => string[]) => {
      setClosedSpaceNames((prev) => {
        const next = Array.from(new Set(updater(prev)));
        try {
          localStorage.setItem(closedStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [closedStorageKey]
  );

  const handleCloseConversation = useCallback(
    (spaceName: string) => {
      persistClosedSpaces((prev) => [...prev, spaceName]);
      if (activeSpaceRef.current?.name === spaceName) {
        setActiveSpace(null);
        setMobileThreadOpen(false);
      }
    },
    [persistClosedSpaces]
  );

  const handleReopenClosedSpace = useCallback(
    (spaceName: string) => {
      persistClosedSpaces((prev) => prev.filter((name) => name !== spaceName));
    },
    [persistClosedSpaces]
  );

  // Automatically bring back a closed chat if new unread messages arrive in it
  useEffect(() => {
    const unreadNames = Object.entries(unreadBySpace)
      .filter(([, count]) => count > 0)
      .map(([name]) => name);
    if (unreadNames.length === 0) return;
    persistClosedSpaces((prev) => {
      const filtered = prev.filter((n) => !unreadNames.includes(n));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [unreadBySpace, persistClosedSpaces]);

  const [submitting, setSubmitting] = useState(false);

  const [localSidebarWidth, setLocalSidebarWidth] = useState(sidebarWidthPx);
  useEffect(() => {
    setLocalSidebarWidth(sidebarWidthPx);
  }, [sidebarWidthPx]);

  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const fileUploadRef = useRef<HTMLInputElement>(null);
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const resizingRef = useRef(false);
  const contactsRef = useRef<WorkspaceContact[]>(contacts);
  const activeSpaceRef = useRef<ChatSpace | null>(activeSpace);
  activeSpaceRef.current = activeSpace;
  const closedSpaceNamesRef = useRef<string[]>(closedSpaceNames);
  closedSpaceNamesRef.current = closedSpaceNames;
  const hasAutoSelectedInitialRef = useRef(false);
  const myChatUserIdsRef = useRef<Record<string, string>>(myChatUserIds);
  myChatUserIdsRef.current = myChatUserIds;
  const onSpaceReadRef = useRef(onSpaceRead);
  onSpaceReadRef.current = onSpaceRead;
  const onIncomingMessageRef = useRef(onIncomingMessage);
  onIncomingMessageRef.current = onIncomingMessage;
  const handledChatReqNonceRef = useRef<number>(0);
  const refreshedSpaceReqNonceRef = useRef<number>(0);
  const resolvedUserIdsRef = useRef<Set<string>>(new Set());
  const resolvedDmSpacesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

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
      // Once email is known inside Chat, default unknown/unregistered users to "Non collegato"
      return 'offline';
    },
    [presenceByEmail]
  );

  // Sync any newly updated contacts list into existing DM spaces without re-fetching Google Chat
  useEffect(() => {
    if (contacts.length === 0) return;
    const discovered: string[] = [];
    setSpaceEmailMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [spName, label] of Object.entries(spaceLabelMap)) {
        if (!next[spName] && label) {
          const matched = findContactForChatName(label, contacts);
          if (matched?.email) {
            next[spName] = matched.email;
            discovered.push(matched.email);
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
    if (discovered.length > 0) {
      onDiscoverPresenceEmails?.(discovered);
    }
  }, [contacts, spaceLabelMap, onDiscoverPresenceEmails]);

  const resolveDmSpaceNames = useCallback(
    async (rawSpaces: ChatSpace[]) => {
      const targetSpaces = rawSpaces.filter(
        (sp) =>
          !sp.singleUserBotDm &&
          !sp.displayName &&
          (sp.spaceType === 'DIRECT_MESSAGE' || sp.spaceType === 'GROUP_CHAT' || !sp.spaceType) &&
          !resolvedDmSpacesRef.current.has(sp.name)
      );
      if (targetSpaces.length === 0) return;

      const activeName = activeSpaceRef.current?.name;
      const ordered = [...targetSpaces].sort((a, b) => {
        if (a.name === activeName) return -1;
        if (b.name === activeName) return 1;
        return (b.lastActiveTime || '').localeCompare(a.lastActiveTime || '');
      });

      const currentContacts = contactsRef.current;
      const cleanSelfEmail = normalizeEmailKey(userEmail);
      const labelUpdates: Record<string, string> = {};
      const emailUpdates: Record<string, string> = {};
      const partnerIdUpdates: Record<string, string> = {};
      const selfIdUpdates: Record<string, string> = {};
      const invitedPendingUpdates: Record<string, boolean> = {};
      const userEmailUpdates: Record<string, string> = {};
      const userPhotoUpdates: Record<string, string> = {};
      const discoveredEmails: string[] = [];

      const userIdToResolve = new Map<
        string,
        { spName: string; displayName: string; isGroup: boolean }
      >();
      const spaceHumanMembers = new Map<
        string,
        { userId: string; displayName: string; isGroup: boolean }[]
      >();
      const fallbackMessageSpaces: { sp: ChatSpace; selfId?: string }[] = [];

      for (let i = 0; i < ordered.length; i += 4) {
        const chunk = ordered.slice(i, i + 4);
        await Promise.all(
          chunk.map(async (sp) => {
            const members = await listChatMembers(token, sp.name);
            const humanMembers = members.filter((m) => m.member?.type !== 'BOT');
            const isGroup = sp.spaceType !== 'DIRECT_MESSAGE';

            let selfMember = humanMembers.find((m) => {
              const uid = m.member?.name || '';
              if (uid && myChatUserIdsRef.current[sp.name] === uid) return true;
              const dName = m.member?.displayName || '';
              if (dName && userName && normalizePersonText(dName) === normalizePersonText(userName)) {
                return true;
              }
              return false;
            });

            if (selfMember?.member?.name) {
              selfIdUpdates[sp.name] = selfMember.member.name;
            }
            invitedPendingUpdates[sp.name] = humanMembers.some(
              (m) =>
                (!selfMember || m.member?.name !== selfMember.member?.name) &&
                m.state === 'INVITED'
            );

            if (isGroup) {
              const otherHumans = humanMembers.filter(
                (m) => !selfMember || m.member?.name !== selfMember.member?.name
              );
              const names = otherHumans
                .map((m) => m.member?.displayName?.trim())
                .filter((n): n is string => Boolean(n));
              if (names.length > 0) {
                labelUpdates[sp.name] =
                  names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
                resolvedDmSpacesRef.current.add(sp.name);
              }
              spaceHumanMembers.set(
                sp.name,
                otherHumans.map((m) => ({
                  userId: m.member?.name || '',
                  displayName: m.member?.displayName || '',
                  isGroup: true,
                }))
              );
              otherHumans.forEach((m) => {
                const uid = m.member?.name || '';
                if (uid && !resolvedUserIdsRef.current.has(uid)) {
                  userIdToResolve.set(uid, {
                    spName: sp.name,
                    displayName: m.member?.displayName || '',
                    isGroup: true,
                  });
                }
              });
              return;
            }

            // DIRECT_MESSAGE
            if (!selfMember && humanMembers.length >= 2) {
              // Queue all human member IDs so we can match self via email
              humanMembers.forEach((m) => {
                const uid = m.member?.name || '';
                if (uid && !resolvedUserIdsRef.current.has(uid)) {
                  userIdToResolve.set(uid, {
                    spName: sp.name,
                    displayName: m.member?.displayName || '',
                    isGroup: false,
                  });
                }
              });
              spaceHumanMembers.set(
                sp.name,
                humanMembers.map((m) => ({
                  userId: m.member?.name || '',
                  displayName: m.member?.displayName || '',
                  isGroup: false,
                }))
              );
            }

            const other =
              (selfMember
                ? humanMembers.find((m) => m.member?.name !== selfMember?.member?.name)
                : humanMembers[0]) || humanMembers[0];
            const otherDisplayName = other?.member?.displayName?.trim() || sp.displayName || '';
            const otherUserId = other?.member?.name || '';

            if (otherDisplayName) {
              labelUpdates[sp.name] = otherDisplayName;
              resolvedDmSpacesRef.current.add(sp.name);
            }
            if (otherUserId) {
              partnerIdUpdates[sp.name] = otherUserId;
            }

            const matchedContact = otherDisplayName
              ? findContactForChatName(otherDisplayName, currentContacts)
              : undefined;
            if (matchedContact?.email) {
              emailUpdates[sp.name] = matchedContact.email;
              discoveredEmails.push(matchedContact.email);
            }
            if (otherUserId && !resolvedUserIdsRef.current.has(otherUserId)) {
              userIdToResolve.set(otherUserId, {
                spName: sp.name,
                displayName: otherDisplayName,
                isGroup: false,
              });
            }
            if (!otherDisplayName) {
              fallbackMessageSpaces.push({ sp, selfId: selfMember?.member?.name });
            }
          })
        );
      }

      // Resolve member user IDs via Google People batchGet + directory fallback
      if (userIdToResolve.size > 0) {
        const idsToFetch = Array.from(userIdToResolve.keys());
        idsToFetch.forEach((id) => resolvedUserIdsRef.current.add(id));
        const resolvedPeople = await batchGetPeopleByChatUserIds(token, idsToFetch);

        // First identify selfMember by email where displayName didn't match
        for (const [spName, hList] of spaceHumanMembers.entries()) {
          if (hList[0]?.isGroup) continue;
          const selfByEmail = hList.find((h) => {
            const pEmail = resolvedPeople[h.userId]?.email;
            return pEmail && cleanSelfEmail && normalizeEmailKey(pEmail) === cleanSelfEmail;
          });
          if (selfByEmail) {
            selfIdUpdates[spName] = selfByEmail.userId;
            const partner = hList.find((h) => h.userId !== selfByEmail.userId);
            if (partner) {
              partnerIdUpdates[spName] = partner.userId;
              const pInfo = resolvedPeople[partner.userId];
              const bestLabel =
                partner.displayName ||
                pInfo?.name ||
                (pInfo?.email
                  ? currentContacts.find(
                      (c) => normalizeEmailKey(c.email) === normalizeEmailKey(pInfo.email || '')
                    )?.name || pInfo.email
                  : '');
              if (bestLabel) {
                labelUpdates[spName] = bestLabel;
                resolvedDmSpacesRef.current.add(spName);
              }
              if (pInfo?.email) {
                emailUpdates[spName] = pInfo.email;
                discoveredEmails.push(pInfo.email);
              }
            }
          }
        }

        const stillUnresolved: { userId: string; spName: string; displayName: string }[] = [];
        for (const [userId, info] of userIdToResolve.entries()) {
          const person = resolvedPeople[userId];
          if (person?.email) {
            userEmailUpdates[userId] = person.email;
            discoveredEmails.push(person.email);
            if (person.email && cleanSelfEmail && normalizeEmailKey(person.email) === cleanSelfEmail) {
              continue;
            }
            if (!info.isGroup && !emailUpdates[info.spName]) {
              emailUpdates[info.spName] = person.email;
            }
            if (!labelUpdates[info.spName] && !info.isGroup) {
              const contactByEmail = currentContacts.find(
                (c) => normalizeEmailKey(c.email) === normalizeEmailKey(person.email || '')
              );
              const best = person.name || contactByEmail?.name || person.email;
              if (best) {
                labelUpdates[info.spName] = best;
                resolvedDmSpacesRef.current.add(info.spName);
              }
            }
            if (person.photoUrl) {
              userPhotoUpdates[userId] = person.photoUrl;
            }
          } else if (person?.name && !info.isGroup && !labelUpdates[info.spName]) {
            labelUpdates[info.spName] = person.name;
            resolvedDmSpacesRef.current.add(info.spName);
          } else if (info.displayName && !info.isGroup) {
            stillUnresolved.push({ userId, spName: info.spName, displayName: info.displayName });
          }
        }

        // Targeted directory search fallback for unresolved names
        if (stillUnresolved.length > 0) {
          await Promise.all(
            stillUnresolved.slice(0, 8).map(async (item) => {
              try {
                const dirMatches = await listDirectoryPeople(token, item.displayName);
                const matched = findContactForChatName(item.displayName, dirMatches) || dirMatches[0];
                if (matched?.email) {
                  emailUpdates[item.spName] = matched.email;
                  userEmailUpdates[item.userId] = matched.email;
                  discoveredEmails.push(matched.email);
                  if (!labelUpdates[item.spName] && matched.name) {
                    labelUpdates[item.spName] = matched.name;
                    resolvedDmSpacesRef.current.add(item.spName);
                  }
                  if (matched.photoUrl) {
                    userPhotoUpdates[item.userId] = matched.photoUrl;
                  }
                }
              } catch {
                // ignore directory fallback failures
              }
            })
          );
        }
      }

      // Final fallback: read recent messages for any DM still without a name (common for cross-domain DMs)
      const unresolvedMsgSpaces = fallbackMessageSpaces.filter(
        ({ sp }) => !labelUpdates[sp.name]
      );
      for (let i = 0; i < unresolvedMsgSpaces.length; i += 4) {
        const batch = unresolvedMsgSpaces.slice(i, i + 4);
        await Promise.all(
          batch.map(async ({ sp, selfId }) => {
            try {
              const recent = await listChatMessages(token, sp.name, 6);
              const myKnownId = selfId || selfIdUpdates[sp.name] || myChatUserIdsRef.current[sp.name];
              for (let j = recent.length - 1; j >= 0; j--) {
                const msg = recent[j];
                if (!msg.sender || msg.sender.type === 'BOT') continue;
                const sId = msg.sender.name || '';
                const sName = msg.sender.displayName?.trim() || '';
                const isSelfSender =
                  (myKnownId && sId === myKnownId) ||
                  (cleanSelfEmail && sId === `users/${cleanSelfEmail}`) ||
                  (userName && sName && normalizePersonText(sName) === normalizePersonText(userName));
                if (!isSelfSender && sName) {
                  labelUpdates[sp.name] = sName;
                  if (sId) partnerIdUpdates[sp.name] = sId;
                  const matched = findContactForChatName(sName, currentContacts);
                  if (matched?.email && !emailUpdates[sp.name]) {
                    emailUpdates[sp.name] = matched.email;
                    discoveredEmails.push(matched.email);
                  }
                  resolvedDmSpacesRef.current.add(sp.name);
                  break;
                }
              }
            } catch {
              // ignore recent message lookup errors
            }
          })
        );
      }

      if (Object.keys(labelUpdates).length > 0) {
        setSpaceLabelMap((prev) => ({ ...prev, ...labelUpdates }));
      }
      if (Object.keys(emailUpdates).length > 0) {
        setSpaceEmailMap((prev) => ({ ...prev, ...emailUpdates }));
      }
      if (Object.keys(partnerIdUpdates).length > 0) {
        setSpacePartnerUserIds((prev) => ({ ...prev, ...partnerIdUpdates }));
      }
      if (Object.keys(userEmailUpdates).length > 0) {
        setChatUserEmailMap((prev) => ({ ...prev, ...userEmailUpdates }));
      }
      if (Object.keys(userPhotoUpdates).length > 0) {
        setChatUserPhotoMap((prev) => ({ ...prev, ...userPhotoUpdates }));
      }
      if (Object.keys(selfIdUpdates).length > 0) {
        setMyChatUserIds((prev) => ({ ...prev, ...selfIdUpdates }));
      }
      if (Object.keys(invitedPendingUpdates).length > 0) {
        setSpaceInvitedPendingMap((prev) => ({ ...prev, ...invitedPendingUpdates }));
      }
      if (discoveredEmails.length > 0) {
        onDiscoverPresenceEmails?.(discoveredEmails);
      }
    },
    [token, userEmail, userName, onDiscoverPresenceEmails]
  );

  const loadSpaces = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoadingSpaces(true);
        setConfigError(null);
      }
      try {
        const list = await listChatSpaces(token);
        setSpaces((prev) => {
          const ids = new Set(list.map((s) => s.name));
          const cur = activeSpaceRef.current;
          const extra =
            cur && !ids.has(cur.name)
              ? [prev.find((s) => s.name === cur.name) || cur]
              : [];
          return [...extra, ...list];
        });
        if (list.length > 0) {
          if (!hasAutoSelectedInitialRef.current) {
            hasAutoSelectedInitialRef.current = true;
            const closedSet = new Set(closedSpaceNamesRef.current);
            const defaultSpace =
              list.find((s) => !s.singleUserBotDm && !closedSet.has(s.name)) ||
              list.find((s) => !closedSet.has(s.name)) ||
              null;
            if (defaultSpace) {
              setActiveSpace((prev) => prev || defaultSpace);
            }
          }
          void resolveDmSpaceNames(list);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (err instanceof ChatAppNotConfiguredError) {
          setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
        } else if (!silent) {
          onNotify(err instanceof Error ? err.message : 'Errore Google Chat.', 'error');
        }
      } finally {
        if (!silent) setLoadingSpaces(false);
      }
    },
    [token, onAuthExpired, onNotify, resolveDmSpaceNames]
  );

  const loadMessages = useCallback(
    async (space: ChatSpace, silent = false) => {
      if (!silent) setLoadingMsgs(true);
      try {
        const list = await listChatMessages(token, space.name);
        // Backfill DM partner display name from loaded messages if still unresolved
        if (space.spaceType === 'DIRECT_MESSAGE' && !space.singleUserBotDm && !space.displayName) {
          const myId = myChatUserIdsRef.current[space.name];
          const cleanSelf = normalizeEmailKey(userEmail);
          for (let i = list.length - 1; i >= 0; i--) {
            const msg = list[i];
            if (!msg.sender || msg.sender.type === 'BOT') continue;
            const sId = msg.sender.name || '';
            const sName = msg.sender.displayName?.trim() || '';
            const isSelfSender =
              (myId && sId === myId) ||
              (cleanSelf && sId === `users/${cleanSelf}`) ||
              (userName && sName && normalizePersonText(sName) === normalizePersonText(userName));
            if (!isSelfSender && sName) {
              setSpaceLabelMap((prev) => (prev[space.name] ? prev : { ...prev, [space.name]: sName }));
              if (sId) {
                setSpacePartnerUserIds((prev) =>
                  prev[space.name] ? prev : { ...prev, [space.name]: sId }
                );
              }
              break;
            }
          }
        }
        setMessages((prev) => {
          if (silent && prev.length > 0 && list.length > prev.length) {
            const newest = list[list.length - 1];
            const myId = myChatUserIdsRef.current[space.name];
            const isSelf =
              (myId && newest.sender?.name === myId) ||
              (userName && newest.sender?.displayName?.toLowerCase() === userName.toLowerCase());
            if (!isSelf && onIncomingMessageRef.current) {
              const senderLabel =
                newest.sender?.displayName ||
                space.resolvedDisplayName ||
                space.displayName ||
                'Collega Google Chat';
              onIncomingMessageRef.current(
                senderLabel,
                newest.text || newest.formattedText || 'Nuovo allegato/messaggio',
                space.name
              );
            }
          }
          return list;
        });
        onSpaceReadRef.current?.(space.name);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (err instanceof ChatAppNotConfiguredError) {
          setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
        } else if (!silent) {
          onNotify(err instanceof Error ? err.message : 'Errore messaggi Google Chat.', 'error');
        }
      } finally {
        if (!silent) setLoadingMsgs(false);
      }
    },
    [token, userEmail, userName, onAuthExpired, onNotify]
  );

  const reloadActiveMessagesSilent = useCallback(() => {
    const cur = activeSpaceRef.current;
    if (cur) {
      return loadMessages(cur, true);
    }
    return Promise.resolve();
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
    spaceName: activeSpace?.name,
    messages,
    myChatUserId: activeSpace ? myChatUserIds[activeSpace.name] : undefined,
    userName,
    onSetMessages: setMessages,
    onReloadMessages: reloadActiveMessagesSilent,
    onAuthExpired,
    onNotify,
  });

  useEffect(() => {
    loadSpaces(false);
  }, [loadSpaces]);

  const loadGroupMembers = useCallback(
    async (spaceName: string, force = false) => {
      if (!spaceName) return;
      if (!force && groupSpaceMembers[spaceName]) return;
      if (force) setLoadingGroupMembers(true);
      try {
        const members = await listChatMembers(token, spaceName);
        const humans = members.filter((m) => m.member?.type !== 'BOT');
        const currentContacts = contactsRef.current;
        const unresolvedIds: string[] = [];
        const prelim = humans.map((m) => {
          const dName = m.member?.displayName || '';
          const uId = m.member?.name || '';
          const matched = dName ? findContactForChatName(dName, currentContacts) : undefined;
          const knownEmail = matched?.email || (uId ? chatUserEmailMap[uId] : undefined);
          if ((!knownEmail || !dName) && uId) {
            unresolvedIds.push(uId);
          }
          return {
            membershipName: m.name,
            name: dName || matched?.name || 'Collega Workspace',
            userId: uId || undefined,
            email: knownEmail,
            role: m.role,
            state: m.state,
          };
        });

        let resolvedPeople: Record<string, { name?: string; email?: string; photoUrl?: string }> =
          {};
        if (unresolvedIds.length > 0) {
          resolvedPeople = await batchGetPeopleByChatUserIds(token, unresolvedIds);
        }

        const userEmailUpdates: Record<string, string> = {};
        const userPhotoUpdates: Record<string, string> = {};
        const discovered: string[] = [];
        let detectedSelfId = '';
        const cleanSelfEmail = normalizeEmailKey(userEmail);

        const finalMembers: GroupSpaceMemberItem[] = prelim.map((pm) => {
          const p = pm.userId ? resolvedPeople[pm.userId] : undefined;
          const email = pm.email || p?.email;
          const name =
            pm.name && pm.name !== 'Collega Workspace'
              ? pm.name
              : p?.name || email || 'Collega Workspace';
          if (email && pm.userId) {
            userEmailUpdates[pm.userId] = email;
          }
          if (p?.photoUrl && pm.userId) {
            userPhotoUpdates[pm.userId] = p.photoUrl;
          }
          if (email) discovered.push(email);
          if (
            !detectedSelfId &&
            pm.userId &&
            ((email && cleanSelfEmail && normalizeEmailKey(email) === cleanSelfEmail) ||
              (userName && normalizePersonText(name) === normalizePersonText(userName)))
          ) {
            detectedSelfId = pm.userId;
          }
          return {
            membershipName: pm.membershipName,
            name,
            email,
            userId: pm.userId,
            role: pm.role,
            state: pm.state,
          };
        });

        setGroupSpaceMembers((prev) => ({ ...prev, [spaceName]: finalMembers }));
        setSpaceInvitedPendingMap((prev) => ({
          ...prev,
          [spaceName]: finalMembers.some(
            (m) => (!detectedSelfId || m.userId !== detectedSelfId) && m.state === 'INVITED'
          ),
        }));
        if (detectedSelfId) {
          setMyChatUserIds((prev) =>
            prev[spaceName] === detectedSelfId ? prev : { ...prev, [spaceName]: detectedSelfId }
          );
        }
        if (Object.keys(userEmailUpdates).length > 0) {
          setChatUserEmailMap((prev) => ({ ...prev, ...userEmailUpdates }));
        }
        if (Object.keys(userPhotoUpdates).length > 0) {
          setChatUserPhotoMap((prev) => ({ ...prev, ...userPhotoUpdates }));
        }
        if (discovered.length > 0) {
          onDiscoverPresenceEmails?.(discovered);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        }
      } finally {
        if (force) setLoadingGroupMembers(false);
      }
    },
    [token, groupSpaceMembers, chatUserEmailMap, userEmail, userName, onDiscoverPresenceEmails, onAuthExpired]
  );

  // Resolve Group Space members & their emails so we can show who is online inside Group Spaces
  useEffect(() => {
    if (!activeSpace || activeSpace.spaceType === 'DIRECT_MESSAGE' || configError) return;
    if (groupSpaceMembers[activeSpace.name]) return;
    void loadGroupMembers(activeSpace.name, false);
  }, [activeSpace, configError, groupSpaceMembers, loadGroupMembers]);

  useEffect(() => {
    setMembersModalOpen(false);
    setConfirmRemoveMember(null);
    setMemberActionError(null);
    setAddMemberInput('');
    setSendError(null);
  }, [activeSpace?.name]);

  useEffect(() => {
    if (activeSpace && !configError) {
      prevMsgCountRef.current = 0;
      onSpaceReadRef.current?.(activeSpace.name);
      loadMessages(activeSpace, false);
      if (!activeSpace.singleUserBotDm) {
        focusComposer();
      }
    }
  }, [activeSpace, configError, loadMessages, focusComposer]);

  useEffect(() => {
    if (configError) return;
    const msgTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && activeSpace) {
        loadMessages(activeSpace, true);
      }
    }, 6500);
    const spaceTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadSpaces(true);
      }
    }, 30000);
    return () => {
      window.clearInterval(msgTimer);
      window.clearInterval(spaceTimer);
    };
  }, [activeSpace, configError, loadMessages, loadSpaces]);

  useEffect(() => {
    if (messages.length !== prevMsgCountRef.current) {
      prevMsgCountRef.current = messages.length;
      const el = messagesScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    }
  }, [messages]);

  // Sidebar resizer mouse drag handlers
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const clamped = Math.min(440, Math.max(220, Math.round(e.clientX - 112)));
      setLocalSidebarWidth(clamped);
    };
    const onMouseUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      document.body.style.cursor = '';
      onChangeSidebarWidthPx?.(localSidebarWidth);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [localSidebarWidth, onChangeSidebarWidthPx]);

  const getSpaceEmail = useCallback(
    (sp: ChatSpace): string => {
      if (sp.partnerEmail) return sp.partnerEmail;
      if (spaceEmailMap[sp.name]) return spaceEmailMap[sp.name];
      const partnerUid = spacePartnerUserIds[sp.name];
      if (partnerUid && chatUserEmailMap[partnerUid]) return chatUserEmailMap[partnerUid];
      return '';
    },
    [spaceEmailMap, spacePartnerUserIds, chatUserEmailMap]
  );

  const getSpaceTitle = useCallback(
    (sp: ChatSpace): string => {
      if (sp.displayName) return sp.displayName;
      if (sp.resolvedDisplayName && sp.resolvedDisplayName !== 'Chat diretta') {
        return sp.resolvedDisplayName;
      }
      if (spaceLabelMap[sp.name] && spaceLabelMap[sp.name] !== 'Chat diretta') {
        return spaceLabelMap[sp.name];
      }
      const partnerMail = getSpaceEmail(sp);
      if (partnerMail) {
        const matched = contacts.find(
          (c) => c.email && normalizeEmailKey(c.email) === normalizeEmailKey(partnerMail)
        );
        if (matched?.name) return matched.name;
      }
      if (sp.spaceType !== 'DIRECT_MESSAGE') {
        const members = (groupSpaceMembers[sp.name] || []).filter(
          (m) => !m.email || normalizeEmailKey(m.email) !== normalizeEmailKey(userEmail)
        );
        const memberNames = members.map((m) => m.name).filter((n) => n && n !== 'Collega Workspace');
        if (memberNames.length > 0) {
          return memberNames.length > 3
            ? `${memberNames.slice(0, 3).join(', ')} +${memberNames.length - 3}`
            : memberNames.join(', ');
        }
      }
      if (partnerMail) return partnerMail;
      if (sp.singleUserBotDm) return 'App / Bot Google Chat';
      return sp.spaceType === 'DIRECT_MESSAGE' ? 'Chat diretta' : 'Gruppo Google Chat';
    },
    [spaceLabelMap, getSpaceEmail, contacts, groupSpaceMembers, userEmail]
  );

  const onlineContactsCount = useMemo(() => {
    const selfKey = normalizeEmailKey(userEmail);
    const activeEmails = new Set<string>();
    for (const c of contacts) {
      const key = normalizeEmailKey(c.email || '');
      if (!key || key === selfKey) continue;
      const st = resolvePresence(key);
      if (st === 'online' || st === 'busy') {
        activeEmails.add(key);
      }
    }
    for (const sp of spaces) {
      if (sp.spaceType !== 'DIRECT_MESSAGE' || sp.singleUserBotDm) continue;
      const key = normalizeEmailKey(getSpaceEmail(sp));
      if (!key || key === selfKey) continue;
      const st = resolvePresence(key);
      if (st === 'online' || st === 'busy') {
        activeEmails.add(key);
      }
    }
    return activeEmails.size;
  }, [contacts, spaces, getSpaceEmail, userEmail, resolvePresence]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts
      .filter((c) => c.email && c.email.toLowerCase() !== userEmail.toLowerCase())
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          (c.organization || '').toLowerCase().includes(q)
      )
      .filter((c) => {
        if (presenceFilter !== 'online') return true;
        const st = resolvePresence(c.email);
        return st === 'online' || st === 'busy';
      })
      .sort((a, b) => {
        const ra = PRESENCE_SORT_RANK[resolvePresence(a.email) || 'offline'];
        const rb = PRESENCE_SORT_RANK[resolvePresence(b.email) || 'offline'];
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'it');
      })
      .slice(0, 80);
  }, [contacts, searchQuery, userEmail, presenceFilter, resolvePresence]);

  const closedSpaceSet = useMemo(() => new Set(closedSpaceNames), [closedSpaceNames]);
  const closedCount = useMemo(
    () => spaces.filter((sp) => closedSpaceSet.has(sp.name)).length,
    [spaces, closedSpaceSet]
  );

  const filteredSpaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return spaces.filter((sp) => {
      if (!q && !showClosedSpaces && closedSpaceSet.has(sp.name)) return false;
      if (q && !getSpaceTitle(sp).toLowerCase().includes(q)) return false;
      if (presenceFilter === 'online' && sp.spaceType === 'DIRECT_MESSAGE') {
        const em = getSpaceEmail(sp);
        const st = resolvePresence(em);
        return st === 'online' || st === 'busy';
      }
      return true;
    });
  }, [spaces, searchQuery, showClosedSpaces, closedSpaceSet, getSpaceTitle, presenceFilter, getSpaceEmail, resolvePresence]);

  const directEmailCandidate = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
    if (trimmed.toLowerCase() === userEmail.toLowerCase()) return null;
    if (filteredContacts.some((c) => c.email.toLowerCase() === trimmed.toLowerCase())) return null;
    return trimmed;
  }, [searchQuery, userEmail, filteredContacts]);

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
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleOpenOrStartDm = useCallback(
    async (email: string, displayName?: string) => {
      if (!email || startingChatEmail) return;
      onDiscoverPresenceEmails?.([email]);
      setStartingChatEmail(email);
      try {
        const existing = await findDirectMessageSpace(token, email);
        if (existing) {
          handleReopenClosedSpace(existing.name);
          const resolvedName =
            displayName ||
            contactsRef.current.find(
              (c) => c.email && normalizeEmailKey(c.email) === normalizeEmailKey(email)
            )?.name ||
            email;
          const enriched: ChatSpace = {
            ...existing,
            resolvedDisplayName: resolvedName,
            partnerEmail: email,
          };
          setSpaceLabelMap((prev) => ({
            ...prev,
            [existing.name]: resolvedName,
          }));
          setSpaceEmailMap((prev) => ({
            ...prev,
            [existing.name]: email,
          }));
          setSpaces((prev) =>
            prev.some((s) => s.name === existing.name)
              ? prev.map((s) => (s.name === existing.name ? enriched : s))
              : [enriched, ...prev]
          );
          setActiveSpace(enriched);
          setMobileThreadOpen(true);
          setStartingChatEmail(null);
          return;
        }

        const created = await setupDirectMessageSpace(token, email);
        handleReopenClosedSpace(created.name);
        const resolvedName =
          displayName ||
          contactsRef.current.find(
            (c) => c.email && normalizeEmailKey(c.email) === normalizeEmailKey(email)
          )?.name ||
          email;
        const enriched: ChatSpace = {
          ...created,
          resolvedDisplayName: resolvedName,
          partnerEmail: email,
        };
        setSpaceLabelMap((prev) => ({
          ...prev,
          [created.name]: resolvedName,
        }));
        setSpaceEmailMap((prev) => ({
          ...prev,
          [created.name]: email,
        }));
        setSpaces((prev) => [enriched, ...prev.filter((s) => s.name !== created.name)]);
        setActiveSpace(enriched);
        setMobileThreadOpen(true);
        onNotify(`Chat avviata con ${resolvedName}.`, 'success');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (err instanceof ChatAppNotConfiguredError) {
          setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
        } else {
          const rawMsg = err instanceof Error ? err.message : 'Impossibile avviare la conversazione.';
          const friendly = rawMsg.toLowerCase().includes('permission denied')
            ? 'Google Chat non autorizza l’avvio di questa chat con i permessi attuali. Prova a riautorizzare Google Chat o verifica il destinatario.'
            : rawMsg;
          onNotify(friendly, 'error');
        }
      } finally {
        setStartingChatEmail(null);
      }
    },
    [token, startingChatEmail, onDiscoverPresenceEmails, onNotify, onAuthExpired, handleReopenClosedSpace]
  );

  useEffect(() => {
    if (!openChatRequest) return;
    if (handledChatReqNonceRef.current === openChatRequest.nonce) return;

    if (openChatRequest.spaceName) {
      const targetSp = spaces.find((s) => s.name === openChatRequest.spaceName);
      if (targetSp) {
        handledChatReqNonceRef.current = openChatRequest.nonce;
        handleReopenClosedSpace(targetSp.name);
        if (openChatRequest.name && !targetSp.displayName) {
          setSpaceLabelMap((prev) =>
            prev[targetSp.name] ? prev : { ...prev, [targetSp.name]: openChatRequest.name! }
          );
        }
        onClearOpenChatRequest?.();
        setActiveSpace(targetSp);
        setMobileThreadOpen(true);
        onSpaceRead?.(targetSp.name);
      } else if (refreshedSpaceReqNonceRef.current !== openChatRequest.nonce) {
        refreshedSpaceReqNonceRef.current = openChatRequest.nonce;
        void loadSpaces(true);
      }
      return;
    }

    if (!openChatRequest.email) return;
    handledChatReqNonceRef.current = openChatRequest.nonce;
    const { email: targetEmail, name: targetName } = openChatRequest;
    onClearOpenChatRequest?.();
    void handleOpenOrStartDm(targetEmail, targetName);
  }, [
    openChatRequest,
    spaces,
    loadSpaces,
    onClearOpenChatRequest,
    handleOpenOrStartDm,
    onSpaceRead,
    handleReopenClosedSpace,
  ]);

  const requestCreateGroupSpace = async () => {
    const cleanName = newSpaceName.trim();
    if (!cleanName || submitting) return;
    const memberEmails = parseInputEmailList(newSpaceMembers);
    const selfDomain = (userEmail.split('@')[1] || '').trim().toLowerCase();
    const hasExternalDomain = Boolean(
      selfDomain &&
        memberEmails.some((em) => {
          const dom = (em.split('@')[1] || '').trim().toLowerCase();
          return dom && dom !== selfDomain;
        })
    );

    setSubmitting(true);
    try {
      const createdRaw = await setupGroupChatSpace(token, cleanName, memberEmails, {
        externalUserAllowed: hasExternalDomain,
      });
      const created: ChatSpace = {
        ...createdRaw,
        displayName: createdRaw.displayName || cleanName,
        resolvedDisplayName: createdRaw.displayName || cleanName,
      };
      handleReopenClosedSpace(created.name);
      setSpaceLabelMap((prev) => ({ ...prev, [created.name]: created.displayName || cleanName }));
      setSpaces((prev) => [created, ...prev.filter((s) => s.name !== created.name)]);
      setActiveSpace(created);
      setMobileThreadOpen(true);
      setNewSpaceName('');
      setNewSpaceMembers('');
      setNewSpaceOpen(false);
      onNotify(`Spazio "${cleanName}" creato in Google Chat.`, 'success');
      void loadGroupMembers(created.name, true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Operazione non riuscita.';
        const friendly = rawMsg.toLowerCase().includes('permission denied')
          ? 'Permesso negato da Google Chat per la creazione dello spazio. Prova a riautorizzare i permessi Chat dell’account.'
          : rawMsg;
        onNotify(friendly, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isMemberSelf = useCallback(
    (member: GroupSpaceMemberItem, spaceName: string): boolean => {
      const myId = myChatUserIds[spaceName];
      if (myId && member.userId && myId === member.userId) return true;
      const cleanSelf = normalizeEmailKey(userEmail);
      if (cleanSelf && member.email && normalizeEmailKey(member.email) === cleanSelf) return true;
      if (userName && member.name && normalizePersonText(member.name) === normalizePersonText(userName)) {
        return true;
      }
      return false;
    },
    [myChatUserIds, userEmail, userName]
  );

  const handleAddMembersToSpace = async () => {
    if (!activeSpace || addingMembers) return;
    const candidateEmails = parseInputEmailList(addMemberInput);
    if (candidateEmails.length === 0) {
      setMemberActionError('Inserisci almeno un indirizzo email valido.');
      return;
    }

    const existingEmails = new Set(
      (groupSpaceMembers[activeSpace.name] || [])
        .map((m) => (m.email ? normalizeEmailKey(m.email) : ''))
        .filter(Boolean)
    );
    const toAdd = candidateEmails.filter((em) => !existingEmails.has(normalizeEmailKey(em)));
    if (toAdd.length === 0) {
      setMemberActionError('Tutti gli indirizzi inseriti fanno già parte di questo spazio.');
      return;
    }

    setAddingMembers(true);
    setMemberActionError(null);
    let addedCount = 0;
    const failed: string[] = [];
    let lastErrMsg = '';

    try {
      for (const email of toAdd) {
        try {
          await addChatSpaceMember(token, activeSpace.name, email);
          addedCount++;
        } catch (err) {
          if (err instanceof WorkspaceAuthError) {
            onAuthExpired();
            return;
          }
          if (err instanceof ChatAppNotConfiguredError) {
            setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
            return;
          }
          failed.push(email);
          lastErrMsg = err instanceof Error ? err.message : 'Errore sconosciuto';
        }
      }

      if (addedCount > 0) {
        setAddMemberInput(failed.join(', '));
        await loadGroupMembers(activeSpace.name, true);
        onNotify(
          addedCount === 1
            ? `Membro aggiunto allo spazio.`
            : `${addedCount} membri aggiunti allo spazio.`,
          'success'
        );
      }

      if (failed.length > 0) {
        const friendlyErr = lastErrMsg.toLowerCase().includes('permission')
          ? `${lastErrMsg} (Solo i gestori dello spazio possono aggiungere nuovi membri.)`
          : lastErrMsg;
        setMemberActionError(
          `Impossibile aggiungere ${failed.join(', ')}: ${friendlyErr}`
        );
      }
    } finally {
      setAddingMembers(false);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!activeSpace || !confirmRemoveMember || removingMembershipName) return;
    const target = confirmRemoveMember;
    const spaceName = activeSpace.name;
    const spaceTitle = getSpaceTitle(activeSpace);
    const removingSelf = isMemberSelf(target, spaceName);

    setRemovingMembershipName(target.membershipName);
    setMemberActionError(null);
    try {
      await removeChatSpaceMember(token, target.membershipName);
      setConfirmRemoveMember(null);

      if (removingSelf) {
        setMembersModalOpen(false);
        setSpaces((prev) => {
          const next = prev.filter((s) => s.name !== spaceName);
          setActiveSpace(next[0] || null);
          return next;
        });
        onNotify(`Hai lasciato lo spazio "${spaceTitle}".`, 'success');
      } else {
        await loadGroupMembers(spaceName, true);
        onNotify(`${target.name} rimosso dallo spazio.`, 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Rimozione non riuscita.';
        const friendly = rawMsg.toLowerCase().includes('permission')
          ? `${rawMsg} (Solo i gestori dello spazio possono rimuovere altri membri.)`
          : rawMsg;
        setMemberActionError(friendly);
        onNotify(friendly, 'error');
      }
    } finally {
      setRemovingMembershipName(null);
    }
  };

  const getSpaceCrossDomainInfo = useCallback(
    (space: ChatSpace): { isCrossDomain: boolean; blockedDomain: string } => {
      const selfDomain = (userEmail.split('@')[1] || '').trim().toLowerCase();
      const partnerMail = getSpaceEmail(space);
      const partnerDomain = (partnerMail.split('@')[1] || '').trim().toLowerCase();
      const members = groupSpaceMembers[space.name] || [];
      let externalMemberDomain = '';
      if (selfDomain) {
        for (const m of members) {
          const mDom = ((m.email || '').split('@')[1] || '').trim().toLowerCase();
          if (mDom && mDom !== selfDomain) {
            externalMemberDomain = mDom;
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
    },
    [userEmail, getSpaceEmail, groupSpaceMembers]
  );

  const reportChatSendFailure = useCallback(
    (err: unknown, space: ChatSpace) => {
      const rawMsg = err instanceof Error ? err.message : 'Invio non riuscito.';
      const isPermDenied =
        rawMsg.toLowerCase().includes('permission denied') ||
        rawMsg.toLowerCase().includes('permission_denied') ||
        rawMsg.toLowerCase().includes('insufficient') ||
        rawMsg.includes('(403)');
      if (isPermDenied && space.singleUserBotDm) {
        const botMsg =
          'Questa è una chat automatica di un’app/bot Google Chat (sola lettura): non è possibile rispondere da qui.';
        setSendError({ message: botMsg, isPermissionDenied: true, isBotDm: true });
        onNotify(botMsg, 'error');
        return;
      }
      if (isPermDenied) {
        const { isCrossDomain, blockedDomain } = getSpaceCrossDomainInfo(space);
        setSendError({
          message: rawMsg,
          isPermissionDenied: true,
          isBotDm: false,
          isCrossDomain,
          blockedDomain,
        });

        // Probe space memberships with showInvited=true to detect unaccepted invitations
        const spaceName = space.name;
        const myId = myChatUserIdsRef.current[spaceName];
        void listChatMembers(token, spaceName)
          .then((members) => {
            const hasInvited = members.some(
              (m) =>
                m.state === 'INVITED' &&
                m.member?.type !== 'BOT' &&
                (!myId || m.member?.name !== myId)
            );
            if (hasInvited && activeSpaceRef.current?.name === spaceName) {
              setSendError((prev) =>
                prev ? { ...prev, isInvitedPending: true } : prev
              );
            }
          })
          .catch(() => {
            // non-blocking diagnostic check
          });

        if (isCrossDomain) {
          onNotify(
            blockedDomain
              ? `Prima chat con @${blockedDomain} da accettare su Google Chat / Gmail Web (oppure limite dominio).`
              : 'Richiesta chat tra domini da accettare su Google Chat / Gmail Web (oppure limite Workspace).',
            'error'
          );
          return;
        }
        const permMsg =
          space.spaceType !== 'DIRECT_MESSAGE'
            ? 'Invio negato in questo spazio: potrebbe avere un invito in attesa, essere di soli annunci oppure richiedere consenso.'
            : 'Google Chat ha negato l’invio: verifica se c’è una richiesta chat da accettare su Google Chat Web.';
        onNotify(permMsg, 'error');
        return;
      }
      setSendError({ message: rawMsg, isPermissionDenied: false, isBotDm: false });
      onNotify(rawMsg, 'error');
    },
    [token, onNotify, getSpaceCrossDomainInfo]
  );

  const handleSendMessageDirect = async () => {
    if (!activeSpace || submitting) return;
    const textToSend = draftMsg.trim();
    const toUpload = [...pendingAttachments];
    if (!textToSend && toUpload.length === 0) return;

    // Clear text right away and keep input focused so user never has to re-click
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
          activeSpace.name,
          item.file,
          item.filename,
          item.mimeType
        );
        uploadedAttachments.push(up);
      }
      await sendChatMessage(token, activeSpace.name, textToSend, uploadedAttachments);
      for (const item of toUpload) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      await loadMessages(activeSpace, true);
    } catch (err) {
      // Restore draft and pending attachments if upload/sending failed
      setDraftMsg((curr) => curr || textToSend);
      if (toUpload.length > 0) {
        setPendingAttachments((curr) => (curr.length > 0 ? curr : toUpload));
      }
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        reportChatSendFailure(err, activeSpace);
      }
    } finally {
      setSubmitting(false);
      focusComposer();
    }
  };

  const handleSendSticker = async (sticker: ChatStickerDef) => {
    if (!activeSpace || submitting || sendingStickerId) return;
    setSendingStickerId(sticker.id);
    setPickerMode('none');
    setSendError(null);
    focusComposer();
    try {
      const blob = await renderStickerToPngBlob(sticker);
      const uploaded = await uploadChatAttachment(
        token,
        activeSpace.name,
        blob,
        `sticker-${sticker.id}.png`,
        'image/png'
      );
      await sendChatMessage(token, activeSpace.name, '', [uploaded]);
      await loadMessages(activeSpace, true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        reportChatSendFailure(err, activeSpace);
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

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header (hidden on mobile when actively inside a chat thread so thread gets full vertical room) */}
      {!(isMobile && mobileThreadOpen && activeSpace && !configError) && (
        <div
          className={`flex shrink-0 min-w-0 items-center justify-between gap-2 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            isMobile ? 'px-3 py-2' : 'px-4 py-2.5'
          }`}
        >
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Google Chat
            </span>
            {userEmail && !isMobile && (
              <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 md:inline">
                · {userEmail}
              </span>
            )}
            {!configError && activeSpace && !isMobile && (
              <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 sm:inline">
                · Sincronizzazione attiva
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!configError && (
              <a
                href="https://chat.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                title="Apri Google Chat Web per vedere o accettare richieste chat da altri domini"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                {!isMobile && <span>Richieste Chat</span>}
              </a>
            )}
            {!configError && (
              <button
                type="button"
                onClick={() => setNewSpaceOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Plus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Nuovo spazio
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                loadSpaces(false);
                if (activeSpace) loadMessages(activeSpace, false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingSpaces || loadingMsgs ? 'animate-spin' : ''}`}
              />
              {!isMobile && <span>Aggiorna</span>}
            </button>
          </div>
        </div>
      )}

      {configError ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-xl rounded-xl border border-amber-200 bg-white p-6 dark:border-amber-900/50 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Attivazione una tantum di Google Chat (solo Amministratore)
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  La chat funziona interamente dentro Zeno Mail senza uscire dall’app, ma Google
                  richiede all’amministratore del progetto di completare <strong>una sola volta</strong>{' '}
                  questi due requisiti:
                </p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs text-slate-700 dark:text-slate-300">
                  <li>
                    Account aziendale <strong>Google Workspace Business o Enterprise</strong> con
                    Google Chat abilitato (gli account gratuiti @gmail.com non sono supportati).
                  </li>
                  <li>
                    Compilazione una tantum di <strong>Nome app</strong>, <strong>URL Avatar</strong>{' '}
                    e <strong>Descrizione</strong> nella scheda{' '}
                    <strong>Google Chat API &gt; Configuration</strong> della Google Cloud Console
                    (gli utenti finali non dovranno fare nulla).
                  </li>
                </ol>
                <p className="mt-3 rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                  {configError.message}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <a
                    href={configError.consoleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    Configura Google Chat nella Console (1 volta)
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => loadSpaces(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Riprova in Zeno
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Column: Contacts & Active Conversations */}
          <aside
            style={isMobile ? undefined : { width: `${localSidebarWidth}px` }}
            className={`${
              isMobile
                ? mobileThreadOpen && activeSpace
                  ? 'hidden'
                  : 'flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden bg-white dark:bg-slate-900'
                : 'flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cerca contatto, email o spazio..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-2 flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setPresenceFilter('all')}
                  className={`flex-1 rounded-md px-2 py-1 font-medium transition-colors ${
                    presenceFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Tutti
                </button>
                <button
                  type="button"
                  onClick={() => setPresenceFilter('online')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 font-medium transition-colors ${
                    presenceFilter === 'online'
                      ? 'bg-white text-emerald-700 shadow-2xs dark:bg-slate-800 dark:text-emerald-400'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: PRESENCE_META.online.dotColor }}
                  />
                  Online ({onlineContactsCount})
                </button>
              </div>

              {newSpaceOpen && (
                <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-950">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Nuovo spazio di gruppo
                    </span>
                    <button
                      type="button"
                      onClick={() => setNewSpaceOpen(false)}
                      className="text-slate-400 hover:text-slate-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={newSpaceName}
                    onChange={(e) => setNewSpaceName(e.target.value)}
                    placeholder="Nome spazio (es. Team Commerciale)"
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <EmailContactInput
                    multiple
                    value={newSpaceMembers}
                    onChange={setNewSpaceMembers}
                    contacts={contacts}
                    placeholder="Email colleghi (separate da virgola)"
                    inputClassName="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={!newSpaceName.trim() || submitting}
                    onClick={() => void requestCreateGroupSpace()}
                    className="w-full rounded-lg bg-[#0F6CBD] py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-40"
                  >
                    Crea spazio
                  </button>
                </div>
              )}
            </div>

            <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-2.5">
              {directEmailCandidate && (
                <button
                  type="button"
                  onClick={() => handleOpenOrStartDm(directEmailCandidate)}
                  className="flex w-full items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-left text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                >
                  <UserPlus className="h-4 w-4 shrink-0" />
                  <span className="truncate">Avvia chat con {directEmailCandidate}</span>
                </button>
              )}

              {/* Active Spaces & Recent Conversations */}
              <div>
                <div className="flex items-center justify-between px-2 py-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Conversazioni e Spazi ({filteredSpaces.length})
                  </p>
                  {closedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowClosedSpaces((v) => !v)}
                      className="text-[10px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      {showClosedSpaces ? 'Nascondi chiuse' : `Chiuse (${closedCount})`}
                    </button>
                  )}
                </div>
                <div className="mt-1 space-y-0.5">
                  {loadingSpaces && spaces.length === 0 ? (
                    <div className="space-y-1.5 p-1">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div
                          key={i}
                          className="h-9 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                        />
                      ))}
                    </div>
                  ) : filteredSpaces.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-slate-400">
                      Nessuna conversazione attiva. Seleziona un contatto sotto per iniziare.
                    </p>
                  ) : (
                    filteredSpaces.map((sp) => {
                      const active = activeSpace?.name === sp.name;
                      const isDm = sp.spaceType === 'DIRECT_MESSAGE';
                      const title = getSpaceTitle(sp);
                      const partnerMail = getSpaceEmail(sp);
                      const partnerUid = spacePartnerUserIds[sp.name];
                      const dmPresence = isDm && !sp.singleUserBotDm ? resolvePresence(partnerMail) : undefined;
                      const dmMeta = dmPresence ? PRESENCE_META[dmPresence] : null;
                      const unreadNum = unreadBySpace[sp.name] || 0;
                      const isClosed = closedSpaceSet.has(sp.name);
                      return (
                        <div
                          key={sp.name}
                          className={`group flex w-full items-center gap-1 rounded-lg pr-1 transition-colors ${
                            active
                              ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : unreadNum > 0
                              ? 'bg-sky-50/40 text-slate-900 hover:bg-slate-50 dark:bg-sky-950/20 dark:text-white'
                              : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              handleReopenClosedSpace(sp.name);
                              setActiveSpace(sp);
                              setMobileThreadOpen(true);
                              onSpaceRead?.(sp.name);
                            }}
                            className={`flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-xs ${
                              active || unreadNum > 0 ? 'font-semibold' : 'font-medium'
                            }`}
                          >
                            {isDm ? (
                              <UserAvatar
                                name={title}
                                email={partnerMail}
                                photoUrl={partnerUid ? chatUserPhotoMap[partnerUid] : undefined}
                                contacts={contacts}
                                selfEmail={userEmail}
                                selfPhotoUrl={selfPhotoUrl}
                                presenceStatus={dmPresence}
                                size="sm"
                              />
                            ) : (
                              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                                <Hash className="h-3.5 w-3.5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate">{title}</p>
                              {sp.singleUserBotDm ? (
                                <p className="truncate text-[10px] font-normal text-slate-400">
                                  Bot / App · sola lettura
                                </p>
                              ) : dmMeta ? (
                                <p
                                  className="mt-0.5 flex items-center gap-1 truncate text-[10px] font-medium"
                                  style={{ color: dmPresence === 'offline' ? '#64748b' : dmMeta.dotColor }}
                                >
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: dmMeta.dotColor }}
                                  />
                                  <span className="truncate">{dmMeta.label}</span>
                                </p>
                              ) : (
                                partnerMail && (
                                  <p className="truncate text-[10px] font-normal text-slate-400">
                                    {partnerMail}
                                  </p>
                                )
                              )}
                            </div>
                            {unreadNum > 0 && (
                              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0F6CBD] px-1.5 font-mono text-[10px] font-bold text-white tabular-nums">
                                {unreadNum > 99 ? '99+' : unreadNum}
                              </span>
                            )}
                          </button>
                          {!isClosed ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCloseConversation(sp.name);
                              }}
                              title="Chiudi questa chat"
                              aria-label={`Chiudi chat ${title}`}
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition-opacity hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 ${
                                isMobile
                                  ? 'opacity-80'
                                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                              }`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReopenClosedSpace(sp.name);
                              }}
                              title="Riapri nell'elenco"
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:text-[#479EF5] dark:hover:bg-sky-900/40"
                            >
                              Riapri
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Contacts & Directory */}
              <div>
                <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Contatti Workspace ({filteredContacts.length})
                </p>
                <div className="mt-1 space-y-0.5">
                  {filteredContacts.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-slate-400">
                      {presenceFilter === 'online'
                        ? 'Nessun contatto online o occupato in questo momento.'
                        : 'Nessun contatto corrispondente. Digita un indirizzo email per avviare una chat.'}
                    </p>
                  ) : (
                    filteredContacts.map((c) => {
                      const isOpening = startingChatEmail === c.email;
                      const isSelectedContact =
                        activeSpace?.partnerEmail?.toLowerCase() === c.email.toLowerCase();
                      const contactPresence = resolvePresence(c.email) || 'offline';
                      const contactMeta = PRESENCE_META[contactPresence];
                      return (
                        <button
                          key={`${c.source}-${c.resourceName}-${c.email}`}
                          type="button"
                          disabled={Boolean(startingChatEmail)}
                          onClick={() => handleOpenOrStartDm(c.email, c.name)}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            isSelectedContact
                              ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <UserAvatar
                            name={c.name}
                            email={c.email}
                            photoUrl={c.photoUrl}
                            contacts={contacts}
                            presenceStatus={contactPresence}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {c.name}
                              </p>
                              <span
                                className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold"
                                style={{
                                  color: contactPresence === 'offline' ? '#64748b' : contactMeta.dotColor,
                                }}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: contactMeta.dotColor }}
                                />
                                {contactMeta.label}
                              </span>
                            </div>
                            <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                              {c.email}
                            </p>
                          </div>
                          {isOpening && (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F6CBD]" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </aside>

          {/* Draggable vertical resizer */}
          {!isMobile && (
            <div
              role="separator"
              aria-orientation="vertical"
              title="Trascina per ridimensionare elenco Chat"
              onMouseDown={() => {
                resizingRef.current = true;
                document.body.style.cursor = 'col-resize';
              }}
              className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40 sm:block"
            />
          )}

          {/* Right Column: Active Chat Thread & Composer */}
          <div
            className={`min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
              isMobile && !(mobileThreadOpen && activeSpace) ? 'hidden' : 'flex'
            }`}
          >
            {activeSpace && (
              <div
                className={`flex shrink-0 min-w-0 items-center justify-between gap-2 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
                  isMobile ? 'px-3 py-2.5' : 'px-5 py-3'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {isMobile && (
                    <button
                      type="button"
                      onClick={() => setMobileThreadOpen(false)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      aria-label="Torna alle chat"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  )}
                  {activeSpace.spaceType === 'DIRECT_MESSAGE' ? (
                    <UserAvatar
                      name={getSpaceTitle(activeSpace)}
                      email={getSpaceEmail(activeSpace)}
                      photoUrl={
                        spacePartnerUserIds[activeSpace.name]
                          ? chatUserPhotoMap[spacePartnerUserIds[activeSpace.name]]
                          : undefined
                      }
                      contacts={contacts}
                      selfEmail={userEmail}
                      selfPhotoUrl={selfPhotoUrl}
                      presenceStatus={resolvePresence(getSpaceEmail(activeSpace))}
                      size="md"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                      <Hash className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                        {getSpaceTitle(activeSpace)}
                      </h2>
                      {activeSpace.spaceType === 'DIRECT_MESSAGE' && !activeSpace.singleUserBotDm && (() => {
                        const st = resolvePresence(getSpaceEmail(activeSpace));
                        if (!st) return null;
                        const meta = PRESENCE_META[st];
                        return (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: meta.bgColor,
                              color: meta.textColor,
                              borderColor: meta.borderColor,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: meta.dotColor }}
                            />
                            {meta.label}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {getSpaceEmail(activeSpace)
                        ? getSpaceEmail(activeSpace)
                        : activeSpace.spaceType === 'DIRECT_MESSAGE'
                        ? 'Messaggio diretto Google Chat'
                        : (() => {
                            const members = groupSpaceMembers[activeSpace.name] || [];
                            if (members.length === 0) return 'Spazio Google Chat';
                            const onlineCount = members.filter((m) => {
                              const st = resolvePresence(m.email);
                              return st === 'online' || st === 'busy';
                            }).length;
                            return `${members.length} membri · ${onlineCount} online`;
                          })()}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {activeSpace.spaceType !== 'DIRECT_MESSAGE' && !activeSpace.singleUserBotDm && (
                    <button
                      type="button"
                      onClick={() => {
                        setMemberActionError(null);
                        setConfirmRemoveMember(null);
                        setAddMemberInput('');
                        setMembersModalOpen(true);
                        void loadGroupMembers(activeSpace.name, true);
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-[#0F6CBD]/40 hover:bg-sky-50 hover:text-[#0F6CBD] whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-[#479EF5]/50 dark:hover:text-[#479EF5]"
                      title="Visualizza, aggiungi o rimuovi membri di questo spazio"
                    >
                      <Users className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span>
                        {isMobile
                          ? groupSpaceMembers[activeSpace.name]?.length ?? 'Membri'
                          : `Membri (${groupSpaceMembers[activeSpace.name]?.length ?? '…'})`}
                      </span>
                    </button>
                  )}
                  {onDetachChat && (
                    <button
                      type="button"
                      onClick={() => {
                        const partnerUid = spacePartnerUserIds[activeSpace.name];
                        onDetachChat({
                          space: activeSpace,
                          title: getSpaceTitle(activeSpace),
                          partnerEmail: getSpaceEmail(activeSpace) || undefined,
                          partnerUserId: partnerUid,
                          partnerPhotoUrl: partnerUid ? chatUserPhotoMap[partnerUid] : undefined,
                          myChatUserId: myChatUserIds[activeSpace.name],
                          knownUserEmails: chatUserEmailMap,
                          knownUserPhotos: chatUserPhotoMap,
                          memberCount: groupSpaceMembers[activeSpace.name]?.length,
                          hasInvitedPending: spaceInvitedPendingMap[activeSpace.name],
                        });
                      }}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        detachedSpaceName === activeSpace.name
                          ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/50 dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-[#0F6CBD]/40 hover:bg-sky-50 hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-[#479EF5]/50 dark:hover:text-[#479EF5]'
                      }`}
                      title="Apri questa chat in un popup separato per rimanere in chat mentre lavori su email, documenti o attività"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      {!isMobile && (
                        <span>
                          {detachedSpaceName === activeSpace.name ? 'Popup aperto' : 'Popup'}
                        </span>
                      )}
                    </button>
                  )}
                  {isMobile && (
                    <button
                      type="button"
                      onClick={() => loadMessages(activeSpace, false)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      aria-label="Aggiorna messaggi"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingMsgs ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCloseConversation(activeSpace.name)}
                    className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:border-red-900/50 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                    title="Chiudi questa chat"
                    aria-label="Chiudi chat aperta"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            <div ref={messagesScrollRef} className={`zeno-scroll min-h-0 flex-1 space-y-3 overflow-y-auto ${isMobile ? 'p-3' : 'p-5'}`}>
              {!activeSpace ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <MessageSquare className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                  <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Seleziona un contatto o uno spazio
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                    Fai clic su un collega nell’elenco a sinistra per aprire la chat esistente o
                    avviare subito una nuova conversazione Google Chat.
                  </p>
                </div>
              ) : loadingMsgs && messages.length === 0 ? (
                <div className="space-y-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-16 animate-pulse rounded-xl bg-white dark:bg-slate-900"
                    />
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <p className="text-xs font-medium text-slate-500">
                    Nessun messaggio ancora in questa chat. Scrivi qui sotto per iniziare!
                  </p>
                </div>
              ) : (
                <>
                  {messages.map((m, msgIdx) => {
                    const myMemberId = activeSpace ? myChatUserIds[activeSpace.name] : undefined;
                    const isSelf = Boolean(
                      (myMemberId && m.sender?.name === myMemberId) ||
                        (userName &&
                          m.sender?.displayName?.toLowerCase() === userName.toLowerCase())
                    );
                    const chatTick = computeChatMessageTickState({
                      msg: m,
                      msgIndex: msgIdx,
                      allMessages: messages,
                      isSelf,
                      isBotDm: Boolean(activeSpace?.singleUserBotDm),
                      hasInvitedPending: Boolean(
                        activeSpace && spaceInvitedPendingMap[activeSpace.name]
                      ),
                      myMemberId,
                      userName,
                    });
                    const partnerTitle = getSpaceTitle(activeSpace);
                    const partnerMail = getSpaceEmail(activeSpace);
                    const senderLabel = isSelf
                      ? 'Tu'
                      : m.sender?.displayName ||
                        (activeSpace.spaceType === 'DIRECT_MESSAGE'
                          ? partnerTitle
                          : m.sender?.name || 'Collega Workspace');
                    const senderId = m.sender?.name || '';
                    const avatarName = isSelf ? userName : senderLabel;
                    const avatarEmail = isSelf
                      ? userEmail
                      : activeSpace.spaceType === 'DIRECT_MESSAGE'
                      ? partnerMail
                      : (senderId && chatUserEmailMap[senderId]) ||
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
                            photoUrl={senderId ? chatUserPhotoMap[senderId] : undefined}
                            contacts={contacts}
                            selfEmail={userEmail}
                            selfPhotoUrl={selfPhotoUrl}
                            presenceStatus={resolvePresence(avatarEmail)}
                            size="sm"
                          />
                        )}
                        <div
                          className={`flex flex-col ${
                            isSelf ? 'items-end' : 'items-start'
                          } ${isMobile ? 'max-w-[85%]' : 'max-w-[75%]'}`}
                        >
                          <div
                            className={`w-fit max-w-full ${isMobile ? 'px-3 py-2' : 'px-4 py-2.5'} rounded-xl ${
                              isSelf
                                ? 'bg-[#0F6CBD] text-white'
                                : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-4">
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
                              <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed">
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
                            myChatUserId={myMemberId}
                            userName={userName}
                            detailedReactions={reactionsByMessage[m.name]}
                            busyEmoji={busyByMessage[m.name]}
                            preferPopoverDown={msgIdx <= 1}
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
                  })}
                  <div ref={messagesEndRef} />
                </>
              )}
            </div>

            {activeSpace && (
              <div
                className={`relative shrink-0 border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
                  isMobile ? 'p-2' : 'p-3'
                }`}
              >
                {activeSpace.singleUserBotDm ? (
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                    <AlertCircle className="h-4 w-4 shrink-0 text-slate-400" />
                    <span>
                      Notifiche automatiche di un’app/bot Google Chat (sola lettura): non è possibile inviare risposte qui.
                    </span>
                  </div>
                ) : (
                  <>
                {/* Emoji / Sticker Popover */}
                {pickerMode !== 'none' && (
                  <div className="absolute bottom-full left-3 z-30 mb-2 w-80 max-w-[92vw] rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPickerMode('emoji')}
                          className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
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
                          className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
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
                      <EmojiPickerPanel onSelectEmoji={handleInsertEmoji} maxHeightClass="max-h-56" />
                    ) : (
                      <div className="zeno-scroll grid max-h-60 grid-cols-2 gap-2 overflow-y-auto">
                        {CHAT_STICKERS.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            disabled={Boolean(sendingStickerId)}
                            onClick={() => handleSendSticker(st)}
                            className="flex items-center gap-2 rounded-lg border p-2 text-left transition-transform hover:scale-[1.02] disabled:opacity-50"
                            style={{
                              backgroundColor: st.bgStart,
                              borderColor: st.border,
                              color: st.textColor,
                            }}
                          >
                            <span className="text-xl">{st.emoji}</span>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold">{st.title}</p>
                              <p className="truncate text-[10px] opacity-80">{st.subtitle}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pending Image / File Attachments Bar */}
                {pendingAttachments.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-2">
                    {pendingAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        {att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.filename}
                            className="h-8 w-8 rounded object-cover"
                          />
                        ) : (
                          <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span className="max-w-[140px] truncate text-slate-700 dark:text-slate-200">
                          {att.filename}
                        </span>
                        <button
                          type="button"
                          onClick={() => removePendingAttachment(att.id)}
                          className="text-slate-400 hover:text-red-600"
                          title="Rimuovi allegato"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <ChatReactionScopeBanner
                  visible={reactionScopePromptVisible}
                  onReauthorizeChat={onReauthorizeChat}
                  onDismiss={dismissReactionScopePrompt}
                />

                {sendError && (
                  <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    <div className="flex min-w-0 items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div className="min-w-0 space-y-1.5">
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
                            <p className="text-[11px] leading-relaxed opacity-90">
                              Quando avvii per la prima volta una chat con un dominio diverso
                              {sendError.blockedDomain ? ` (@${sendError.blockedDomain})` : ''}, Google Chat
                              mostra una richiesta di accettazione in Gmail / Google Chat Web (le API Google
                              non permettono ad app esterne come Zeno di accettarla al posto dell’utente). Una
                              volta accettata lì, la chat su Zeno si sblocca subito.
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <a
                                href={getGoogleChatWebUrl(activeSpace.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Apri Google Chat Web per accettare / rispondere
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
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                                >
                                  {copiedDraft ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  {copiedDraft ? 'Copiata' : 'Copia bozza'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSendError(null);
                                  void loadSpaces(false);
                                  void loadMessages(activeSpace, false);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                              >
                                Aggiorna chat
                              </button>
                            </div>
                            <div className="mt-1 rounded-lg border border-amber-200/80 bg-white/70 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-900 dark:border-amber-800/60 dark:bg-slate-900/60 dark:text-amber-200/90">
                              <span className="font-semibold">Admin Workspace:</span> per ridurre le richieste
                              manuali, in{' '}
                              <a
                                href="https://admin.google.com/ac/apps/gmail/chat"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100"
                              >
                                Impostazioni Google Chat &gt; Inviti chat
                              </a>{' '}
                              puoi attivare l’accettazione automatica e in{' '}
                              <a
                                href="https://admin.google.com/ac/owl/list?tab=configuredApps"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100"
                              >
                                Controlli API
                              </a>{' '}
                              mantenere Zeno come <strong>Attendibile</strong>.
                            </div>
                          </>
                        ) : sendError.isPermissionDenied ? (
                          <>
                            <p className="font-semibold">
                              Invio non consentito da Google Chat
                            </p>
                            <p className="text-[11px] leading-relaxed opacity-90">
                              {activeSpace.spaceType !== 'DIRECT_MESSAGE'
                                ? 'Questo spazio potrebbe avere un invito ancora da accettare, consentire i messaggi solo ai gestori oppure mancare il consenso Chat su questo account.'
                                : 'Se è la prima chat con questo contatto, accetta la richiesta in Gmail / Google Chat Web; altrimenti puoi rispondere da lì o verificare il consenso.'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <a
                                href={getGoogleChatWebUrl(activeSpace.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                              >
                                <ExternalLink className="h-3 w-3" />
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
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                                >
                                  {copiedDraft ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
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
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  Riautorizza Google Chat
                                </button>
                              )}
                              {activeSpace.spaceType === 'DIRECT_MESSAGE' &&
                                getSpaceEmail(activeSpace) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const mail = getSpaceEmail(activeSpace);
                                      const title = getSpaceTitle(activeSpace);
                                      setSendError(null);
                                      if (mail) void handleOpenOrStartDm(mail, title);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                                  >
                                    Riapri chat con collega
                                  </button>
                                )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSendError(null);
                                  void loadSpaces(false);
                                  void loadMessages(activeSpace, false);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                              >
                                Aggiorna chat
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
                      aria-label="Chiudi avviso invio"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessageDirect();
                  }}
                  className={`flex items-center ${isMobile ? 'gap-1' : 'gap-1.5'}`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setPickerMode((m) => (m === 'emoji' ? 'none' : 'emoji'))
                    }
                    className={`shrink-0 rounded-lg transition-colors ${isMobile ? 'p-1.5' : 'p-2'} ${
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
                    onClick={() =>
                      setPickerMode((m) => (m === 'sticker' ? 'none' : 'sticker'))
                    }
                    className={`shrink-0 rounded-lg transition-colors ${isMobile ? 'p-1.5' : 'p-2'} ${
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
                    className={`shrink-0 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 ${
                      isMobile ? 'p-1.5' : 'p-2'
                    }`}
                    title="Invia immagine (puoi anche incollare screenshot con Ctrl+V)"
                  >
                    <ImageIcon className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => fileUploadRef.current?.click()}
                    className={`shrink-0 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 ${
                      isMobile ? 'p-1.5' : 'p-2'
                    }`}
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
                    placeholder={isMobile ? 'Messaggio...' : `Scrivi a ${getSpaceTitle(activeSpace)}...`}
                    className={`min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 ${
                      isMobile ? 'px-2.5 py-2' : 'px-3.5 py-2'
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={(!draftMsg.trim() && pendingAttachments.length === 0) || submitting}
                    className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0F6CBD] text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50 ${
                      isMobile ? 'h-9 w-9 p-0' : 'px-4 py-2'
                    }`}
                    aria-label="Invia messaggio"
                  >
                    {submitting || sendingStickerId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {!isMobile && <span>Invia</span>}
                  </button>
                </form>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Group Space Members Management Modal */}
      {membersModalOpen &&
        activeSpace &&
        activeSpace.spaceType !== 'DIRECT_MESSAGE' &&
        !activeSpace.singleUserBotDm && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !addingMembers && !removingMembershipName) {
                setMembersModalOpen(false);
              }
            }}
          >
            <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                    <Users className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                      Membri di «{getSpaceTitle(activeSpace)}»
                    </h3>
                    <p className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      {(groupSpaceMembers[activeSpace.name] || []).length} partecipanti
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={loadingGroupMembers}
                    onClick={() => void loadGroupMembers(activeSpace.name, true)}
                    title="Aggiorna elenco membri"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${loadingGroupMembers ? 'animate-spin' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    disabled={addingMembers || Boolean(removingMembershipName)}
                    onClick={() => setMembersModalOpen(false)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    aria-label="Chiudi gestione membri"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Add member bar */}
              <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Aggiungi membro allo spazio
                </label>
                <div className="flex items-center gap-2">
                  <EmailContactInput
                    multiple
                    value={addMemberInput}
                    onChange={(val) => {
                      setAddMemberInput(val);
                      if (memberActionError) setMemberActionError(null);
                    }}
                    contacts={contacts}
                    excludeEmails={(groupSpaceMembers[activeSpace.name] || [])
                      .map((m) => m.email || '')
                      .filter(Boolean)}
                    placeholder="Nome o email collega (separati da virgola)..."
                    className="flex-1"
                    inputClassName="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={addingMembers || !addMemberInput.trim()}
                    onClick={() => void handleAddMembersToSpace()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45 whitespace-nowrap"
                  >
                    {addingMembers ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    Aggiungi
                  </button>
                </div>
                {memberActionError && (
                  <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                    {memberActionError}
                  </p>
                )}
              </div>

              {/* Explicit Removal Confirmation Banner */}
              {confirmRemoveMember && (
                <div className="border-b border-rose-200 bg-rose-50/90 px-5 py-3 dark:border-rose-900/60 dark:bg-rose-950/40">
                  <p className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                    {isMemberSelf(confirmRemoveMember, activeSpace.name)
                      ? `Vuoi uscire dallo spazio «${getSpaceTitle(activeSpace)}»?`
                      : `Rimuovere ${confirmRemoveMember.name}${
                          confirmRemoveMember.email ? ` (${confirmRemoveMember.email})` : ''
                        } dallo spazio «${getSpaceTitle(activeSpace)}»?`}
                  </p>
                  <div className="mt-2.5 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={Boolean(removingMembershipName)}
                      onClick={() => setConfirmRemoveMember(null)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Annulla
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(removingMembershipName)}
                      onClick={() => void handleConfirmRemoveMember()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      {removingMembershipName === confirmRemoveMember.membershipName ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserMinus className="h-3.5 w-3.5" />
                      )}
                      {isMemberSelf(confirmRemoveMember, activeSpace.name)
                        ? 'Conferma uscita'
                        : 'Conferma rimozione'}
                    </button>
                  </div>
                </div>
              )}

              {/* Current Members List */}
              <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {loadingGroupMembers && (groupSpaceMembers[activeSpace.name] || []).length === 0 ? (
                  <div className="space-y-2 p-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-11 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                      />
                    ))}
                  </div>
                ) : (groupSpaceMembers[activeSpace.name] || []).length === 0 ? (
                  <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nessun partecipante trovato per questo spazio.
                  </div>
                ) : (
                  (groupSpaceMembers[activeSpace.name] || []).map((member) => {
                    const self = isMemberSelf(member, activeSpace.name);
                    const presence = resolvePresence(member.email) || 'offline';
                    const presenceMeta = PRESENCE_META[presence];
                    const isManager = member.role === 'ROLE_MANAGER';
                    const isPendingConfirm =
                      confirmRemoveMember?.membershipName === member.membershipName;
                    return (
                      <div
                        key={member.membershipName}
                        className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <UserAvatar
                            name={member.name}
                            email={member.email}
                            photoUrl={member.userId ? chatUserPhotoMap[member.userId] : undefined}
                            contacts={contacts}
                            selfEmail={userEmail}
                            selfPhotoUrl={selfPhotoUrl}
                            presenceStatus={presence}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="truncate font-semibold text-slate-900 dark:text-white">
                                {member.name}
                              </span>
                              {self && (
                                <span className="text-[11px] font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                                  · Tu
                                </span>
                              )}
                              {isManager && (
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                  · Gestore
                                </span>
                              )}
                              {member.state === 'INVITED' && (
                                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                  · Invitato (in attesa)
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {member.email ? `${member.email} · ` : ''}
                              <span
                                style={{
                                  color: presence === 'offline' ? '#64748b' : presenceMeta.dotColor,
                                }}
                              >
                                {presenceMeta.label}
                              </span>
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={Boolean(removingMembershipName) || addingMembers}
                          onClick={() => {
                            setMemberActionError(null);
                            setConfirmRemoveMember(isPendingConfirm ? null : member);
                          }}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-45 ${
                            isPendingConfirm
                              ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/40 dark:hover:text-rose-300'
                          }`}
                          title={self ? 'Esci da questo spazio' : `Rimuovi ${member.name} dallo spazio`}
                        >
                          <UserMinus className="h-3 w-3" />
                          <span>{self ? 'Esci' : 'Rimuovi'}</span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
    </div>
  );
};
