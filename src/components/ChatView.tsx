import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileText,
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
  UserPlus,
  X,
} from 'lucide-react';
import {
  ChatAppNotConfiguredError,
  ChatAttachmentMeta,
  ChatMessage,
  ChatSpace,
  fetchChatMediaBlob,
  findDirectMessageSpace,
  listChatMembers,
  listChatMessages,
  listChatSpaces,
  sendChatMessage,
  setupDirectMessageSpace,
  setupGroupChatSpace,
  uploadChatAttachment,
  UploadedChatAttachment,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { CHAT_EMOJI_GROUPS, CHAT_STICKERS, ChatStickerDef, renderStickerToPngBlob } from '../lib/chatMedia';
import { normalizeEmailKey, PRESENCE_META, ZenoPresenceStatus } from '../lib/presenceService';
import { UserAvatar } from './UserAvatar';

interface ChatViewProps {
  token: string;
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
}

interface PendingLocalAttachment {
  id: string;
  file: File | Blob;
  filename: string;
  mimeType: string;
  previewUrl?: string;
  isImage: boolean;
}

const ChatAttachmentBubble: React.FC<{
  token: string;
  att: ChatAttachmentMeta;
  isSelf: boolean;
}> = ({ token, att, isSelf }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const resourceName = att.attachmentDataRef?.resourceName || '';
  const isImage = (att.contentType || '').startsWith('image/');
  const filename = att.contentName || 'allegato';

  useEffect(() => {
    if (!resourceName || !isImage) return;
    let active = true;
    let createdUrl = '';
    setLoading(true);
    fetchChatMediaBlob(token, resourceName)
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        // ignore preview failure
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [token, resourceName, isImage]);

  const handleDownload = async () => {
    try {
      if (objectUrl) {
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      if (resourceName) {
        const blob = await fetchChatMediaBlob(token, resourceName);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } else if (att.downloadUri) {
        const a = document.createElement('a');
        a.href = att.downloadUri;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch {
      // ignore
    }
  };

  if (isImage) {
    return (
      <div className="mt-2 overflow-hidden rounded-lg border border-black/10 bg-white/95 dark:border-white/10 dark:bg-slate-950">
        {objectUrl ? (
          <img
            src={objectUrl}
            alt={filename}
            onClick={handleDownload}
            className="max-h-60 w-auto cursor-pointer rounded-md object-contain p-1"
            title="Fai clic per scaricare"
          />
        ) : loading ? (
          <div className="flex h-24 w-44 items-center justify-center text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200"
          >
            <ImageIcon className="h-4 w-4" />
            <span className="truncate">{filename}</span>
            <Download className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      className={`mt-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
        isSelf
          ? 'border-white/25 bg-white/15 text-white hover:bg-white/25'
          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200'
      }`}
    >
      <FileText className="h-3.5 w-3.5 shrink-0" />
      <span className="max-w-[200px] truncate">{filename}</span>
      <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
    </button>
  );
};

export const ChatView: React.FC<ChatViewProps> = ({
  token,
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
}) => {
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [spaceLabelMap, setSpaceLabelMap] = useState<Record<string, string>>({});
  const [spaceEmailMap, setSpaceEmailMap] = useState<Record<string, string>>({});
  const [myChatUserIds, setMyChatUserIds] = useState<Record<string, string>>({});
  const [activeSpace, setActiveSpace] = useState<ChatSpace | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [startingChatEmail, setStartingChatEmail] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceMembers, setNewSpaceMembers] = useState('');

  const [configError, setConfigError] = useState<{ message: string; consoleUrl: string } | null>(
    null
  );
  const [draftMsg, setDraftMsg] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingLocalAttachment[]>([]);
  const [pickerMode, setPickerMode] = useState<'none' | 'emoji' | 'sticker'>('none');
  const [sendingStickerId, setSendingStickerId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const [localSidebarWidth, setLocalSidebarWidth] = useState(sidebarWidthPx);
  useEffect(() => {
    setLocalSidebarWidth(sidebarWidthPx);
  }, [sidebarWidthPx]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const fileUploadRef = useRef<HTMLInputElement>(null);
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const resizingRef = useRef(false);

  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => {
      composerInputRef.current?.focus();
    });
  }, []);

  const resolvePresence = (email?: string): ZenoPresenceStatus | undefined => {
    if (!email || !presenceByEmail) return undefined;
    const key = normalizeEmailKey(email);
    return key ? presenceByEmail[key] : undefined;
  };

  const resolveDmSpaceNames = useCallback(
    async (rawSpaces: ChatSpace[]) => {
      const dmSpaces = rawSpaces.filter(
        (sp) => sp.spaceType === 'DIRECT_MESSAGE' && !sp.displayName
      );
      if (dmSpaces.length === 0) return;

      const labelUpdates: Record<string, string> = {};
      const emailUpdates: Record<string, string> = {};
      const selfIdUpdates: Record<string, string> = {};

      await Promise.all(
        dmSpaces.slice(0, 20).map(async (sp) => {
          const members = await listChatMembers(token, sp.name);
          const humanMembers = members.filter((m) => m.member?.type !== 'BOT');
          const selfMember = humanMembers.find(
            (m) =>
              m.member?.displayName &&
              userName &&
              m.member.displayName.toLowerCase() === userName.toLowerCase()
          );
          if (selfMember?.member?.name) {
            selfIdUpdates[sp.name] = selfMember.member.name;
          }
          const other =
            humanMembers.find((m) => m.member?.name !== selfMember?.member?.name) ||
            humanMembers[0];
          if (other?.member?.displayName) {
            labelUpdates[sp.name] = other.member.displayName;
            const matchedContact = contacts.find(
              (c) => c.name.toLowerCase() === other.member?.displayName?.toLowerCase()
            );
            if (matchedContact?.email) {
              emailUpdates[sp.name] = matchedContact.email;
            }
          }
        })
      );

      if (Object.keys(labelUpdates).length > 0) {
        setSpaceLabelMap((prev) => ({ ...prev, ...labelUpdates }));
      }
      if (Object.keys(emailUpdates).length > 0) {
        setSpaceEmailMap((prev) => ({ ...prev, ...emailUpdates }));
      }
      if (Object.keys(selfIdUpdates).length > 0) {
        setMyChatUserIds((prev) => ({ ...prev, ...selfIdUpdates }));
      }
    },
    [token, userName, contacts]
  );

  const loadSpaces = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoadingSpaces(true);
        setConfigError(null);
      }
      try {
        const list = await listChatSpaces(token);
        setSpaces(list);
        if (list.length > 0) {
          setActiveSpace((prev) => prev || list[0]);
          resolveDmSpaceNames(list);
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
        setMessages((prev) => {
          if (silent && prev.length > 0 && list.length > prev.length) {
            const newest = list[list.length - 1];
            const myId = myChatUserIds[space.name];
            const isSelf =
              (myId && newest.sender?.name === myId) ||
              (userName && newest.sender?.displayName?.toLowerCase() === userName.toLowerCase());
            if (!isSelf && onIncomingMessage) {
              const senderLabel =
                newest.sender?.displayName ||
                space.resolvedDisplayName ||
                space.displayName ||
                'Collega Google Chat';
              onIncomingMessage(
                senderLabel,
                newest.text || newest.formattedText || 'Nuovo allegato/messaggio',
                space.name
              );
            }
          }
          return list;
        });
        onSpaceRead?.(space.name);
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
    [token, myChatUserIds, userName, onIncomingMessage, onSpaceRead, onAuthExpired, onNotify]
  );

  useEffect(() => {
    loadSpaces(false);
  }, [loadSpaces]);

  useEffect(() => {
    if (activeSpace && !configError) {
      prevMsgCountRef.current = 0;
      onSpaceRead?.(activeSpace.name);
      loadMessages(activeSpace, false);
      focusComposer();
    }
  }, [activeSpace, configError, loadMessages, onSpaceRead, focusComposer]);

  useEffect(() => {
    if (configError) return;
    const msgTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && activeSpace) {
        loadMessages(activeSpace, true);
      }
    }, 4500);
    const spaceTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadSpaces(true);
      }
    }, 15000);
    return () => {
      window.clearInterval(msgTimer);
      window.clearInterval(spaceTimer);
    };
  }, [activeSpace, configError, loadMessages, loadSpaces]);

  useEffect(() => {
    if (messages.length !== prevMsgCountRef.current) {
      prevMsgCountRef.current = messages.length;
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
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

  const getSpaceTitle = useCallback(
    (sp: ChatSpace): string => {
      if (sp.displayName) return sp.displayName;
      if (sp.resolvedDisplayName) return sp.resolvedDisplayName;
      if (spaceLabelMap[sp.name]) return spaceLabelMap[sp.name];
      if (sp.singleUserBotDm) return 'App / Bot Google Chat';
      return sp.spaceType === 'DIRECT_MESSAGE' ? 'Chat diretta' : sp.name;
    },
    [spaceLabelMap]
  );

  const getSpaceEmail = useCallback(
    (sp: ChatSpace): string => sp.partnerEmail || spaceEmailMap[sp.name] || '',
    [spaceEmailMap]
  );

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
      .slice(0, 60);
  }, [contacts, searchQuery, userEmail]);

  const filteredSpaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return spaces;
    return spaces.filter((sp) => getSpaceTitle(sp).toLowerCase().includes(q));
  }, [spaces, searchQuery, getSpaceTitle]);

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

  const handleOpenOrStartDm = async (email: string, displayName?: string) => {
    if (!email || startingChatEmail) return;
    setStartingChatEmail(email);
    try {
      const existing = await findDirectMessageSpace(token, email);
      if (existing) {
        const enriched: ChatSpace = {
          ...existing,
          resolvedDisplayName: displayName || email,
          partnerEmail: email,
        };
        setSpaceLabelMap((prev) => ({
          ...prev,
          [existing.name]: displayName || email,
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
        setStartingChatEmail(null);
        return;
      }

      const created = await setupDirectMessageSpace(token, email);
      const enriched: ChatSpace = {
        ...created,
        resolvedDisplayName: displayName || email,
        partnerEmail: email,
      };
      setSpaceLabelMap((prev) => ({
        ...prev,
        [created.name]: displayName || email,
      }));
      setSpaceEmailMap((prev) => ({
        ...prev,
        [created.name]: email,
      }));
      setSpaces((prev) => [enriched, ...prev.filter((s) => s.name !== created.name)]);
      setActiveSpace(enriched);
      onNotify(`Chat avviata con ${displayName || email}.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Impossibile avviare la conversazione.';
        const friendly = rawMsg.toLowerCase().includes('permission denied')
          ? `${rawMsg} — Verifica in Google Cloud Console (Google Chat API > Configurazione > Visibilità) che l'app sia abilitata per tutto il dominio.`
          : rawMsg;
        onNotify(friendly, 'error');
      }
    } finally {
      setStartingChatEmail(null);
    }
  };

  const requestCreateGroupSpace = async () => {
    const cleanName = newSpaceName.trim();
    if (!cleanName || submitting) return;
    const memberEmails = newSpaceMembers
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));

    setSubmitting(true);
    try {
      const created = await setupGroupChatSpace(token, cleanName, memberEmails);
      setSpaces((prev) => [created, ...prev]);
      setActiveSpace(created);
      setNewSpaceName('');
      setNewSpaceMembers('');
      setNewSpaceOpen(false);
      onNotify(`Spazio "${cleanName}" creato in Google Chat.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Operazione non riuscita.';
        const friendly = rawMsg.toLowerCase().includes('permission denied')
          ? `${rawMsg} — Verifica in Google Cloud Console (Google Chat API > Configurazione > Visibilità) che l'app sia abilitata per tutto il dominio.`
          : rawMsg;
        onNotify(friendly, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendMessageDirect = async () => {
    if (!activeSpace || submitting) return;
    const textToSend = draftMsg.trim();
    const toUpload = [...pendingAttachments];
    if (!textToSend && toUpload.length === 0) return;

    // Clear text right away and keep input focused so user never has to re-click
    setDraftMsg('');
    setPendingAttachments([]);
    setPickerMode('none');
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
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      await sendChatMessage(token, activeSpace.name, textToSend, uploadedAttachments);
      await loadMessages(activeSpace, true);
    } catch (err) {
      // Restore draft if sending failed
      setDraftMsg((curr) => curr || textToSend);
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Invio non riuscito.';
        const friendly = rawMsg.toLowerCase().includes('permission denied')
          ? `${rawMsg} — Se succede per un collega del dominio, attiva la Visibilità per tutto il dominio in Google Cloud Console > Google Chat API > Configurazione.`
          : rawMsg;
        onNotify(friendly, 'error');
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
        onNotify(
          err instanceof Error ? err.message : 'Impossibile inviare lo sticker.',
          'error'
        );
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
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Google Chat
          </span>
          {userEmail && (
            <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 md:inline">
              · {userEmail}
            </span>
          )}
          {!configError && activeSpace && (
            <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 sm:inline">
              · Sincronizzazione attiva
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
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
            Aggiorna
          </button>
        </div>
      </div>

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
            style={{ width: `${localSidebarWidth}px` }}
            className="flex shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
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
                  <input
                    type="text"
                    value={newSpaceMembers}
                    onChange={(e) => setNewSpaceMembers(e.target.value)}
                    placeholder="Email colleghi (separate da virgola)"
                    className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
                <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Conversazioni e Spazi ({filteredSpaces.length})
                </p>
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
                      const unreadNum = unreadBySpace[sp.name] || 0;
                      return (
                        <button
                          key={sp.name}
                          type="button"
                          onClick={() => {
                            setActiveSpace(sp);
                            onSpaceRead?.(sp.name);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : unreadNum > 0
                              ? 'bg-sky-50/40 font-semibold text-slate-900 hover:bg-slate-50 dark:bg-sky-950/20 dark:text-white'
                              : 'font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isDm ? (
                            <UserAvatar
                              name={title}
                              email={partnerMail}
                              contacts={contacts}
                              selfEmail={userEmail}
                              selfPhotoUrl={selfPhotoUrl}
                              presenceStatus={resolvePresence(partnerMail)}
                              size="sm"
                            />
                          ) : (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                              <Hash className="h-3.5 w-3.5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate">{title}</p>
                            {partnerMail && (
                              <p className="truncate text-[10px] font-normal text-slate-400">
                                {partnerMail}
                              </p>
                            )}
                          </div>
                          {unreadNum > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0F6CBD] px-1.5 font-mono text-[10px] font-bold text-white tabular-nums">
                              {unreadNum > 99 ? '99+' : unreadNum}
                            </span>
                          )}
                        </button>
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
                      Nessun contatto corrispondente. Digita un indirizzo email per avviare una chat.
                    </p>
                  ) : (
                    filteredContacts.map((c) => {
                      const isOpening = startingChatEmail === c.email;
                      const isSelectedContact =
                        activeSpace?.partnerEmail?.toLowerCase() === c.email.toLowerCase();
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
                            presenceStatus={resolvePresence(c.email)}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                              {c.name}
                            </p>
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

          {/* Right Column: Active Chat Thread & Composer */}
          <div className="flex min-w-0 flex-1 flex-col">
            {activeSpace && (
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-2.5">
                  {activeSpace.spaceType === 'DIRECT_MESSAGE' ? (
                    <UserAvatar
                      name={getSpaceTitle(activeSpace)}
                      email={getSpaceEmail(activeSpace)}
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
                      {activeSpace.spaceType === 'DIRECT_MESSAGE' && (() => {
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
                        : 'Spazio Google Chat'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="zeno-scroll flex-1 space-y-3 overflow-y-auto p-5">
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
                  {messages.map((m) => {
                    const myMemberId = activeSpace ? myChatUserIds[activeSpace.name] : undefined;
                    const isSelf = Boolean(
                      (myMemberId && m.sender?.name === myMemberId) ||
                        (userName &&
                          m.sender?.displayName?.toLowerCase() === userName.toLowerCase())
                    );
                    const partnerTitle = getSpaceTitle(activeSpace);
                    const partnerMail = getSpaceEmail(activeSpace);
                    const senderLabel = isSelf
                      ? 'Tu'
                      : m.sender?.displayName ||
                        (activeSpace.spaceType === 'DIRECT_MESSAGE'
                          ? partnerTitle
                          : m.sender?.name || 'Collega Workspace');
                    const avatarName = isSelf ? userName : senderLabel;
                    const avatarEmail = isSelf
                      ? userEmail
                      : activeSpace.spaceType === 'DIRECT_MESSAGE'
                      ? partnerMail
                      : undefined;

                    return (
                      <div
                        key={m.name}
                        className={`flex items-end gap-2 ${isSelf ? 'justify-end' : 'justify-start'}`}
                      >
                        {!isSelf && (
                          <UserAvatar
                            name={avatarName}
                            email={avatarEmail}
                            contacts={contacts}
                            selfEmail={userEmail}
                            selfPhotoUrl={selfPhotoUrl}
                            presenceStatus={resolvePresence(avatarEmail)}
                            size="sm"
                          />
                        )}
                        <div
                          className={`max-w-[75%] rounded-xl px-4 py-2.5 ${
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
                              className={`font-mono text-[10px] tabular-nums ${
                                isSelf ? 'text-white/75' : 'text-slate-400'
                              }`}
                            >
                              {m.createTime
                                ? new Date(m.createTime).toLocaleString('it-IT', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : ''}
                            </span>
                          </div>
                          {(m.text || m.formattedText) && (
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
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
              <div className="relative border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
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
                      <div className="zeno-scroll max-h-56 space-y-2.5 overflow-y-auto">
                        {CHAT_EMOJI_GROUPS.map((grp) => (
                          <div key={grp.label}>
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              {grp.label}
                            </p>
                            <div className="mt-1 grid grid-cols-6 gap-1">
                              {grp.emojis.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => handleInsertEmoji(em)}
                                  className="flex h-8 items-center justify-center rounded-md text-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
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

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessageDirect();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setPickerMode((m) => (m === 'emoji' ? 'none' : 'emoji'))
                    }
                    className={`rounded-lg p-2 transition-colors ${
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
                    className={`rounded-lg p-2 transition-colors ${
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
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                    title="Invia immagine (puoi anche incollare screenshot con Ctrl+V)"
                  >
                    <ImageIcon className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => fileUploadRef.current?.click()}
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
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
                    placeholder={`Scrivi a ${getSpaceTitle(activeSpace)}...`}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={(!draftMsg.trim() && pendingAttachments.length === 0) || submitting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {submitting || sendingStickerId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Invia
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
