import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Hash,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ChatAppNotConfiguredError,
  ChatMessage,
  ChatSpace,
  findDirectMessageSpace,
  listChatMembers,
  listChatMessages,
  listChatSpaces,
  sendChatMessage,
  setupDirectMessageSpace,
  setupGroupChatSpace,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { ConfirmDialog } from './ConfirmDialog';

interface ChatViewProps {
  token: string;
  contacts: WorkspaceContact[];
  userEmail: string;
  userName: string;
  onIncomingMessage?: (sender: string, text: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface PendingChatAction {
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  execute: () => Promise<void>;
}

export const ChatView: React.FC<ChatViewProps> = ({
  token,
  contacts,
  userEmail,
  userName,
  onIncomingMessage,
  onAuthExpired,
  onNotify,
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
  const [pendingAction, setPendingAction] = useState<PendingChatAction | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);

  const contactsByEmail = useMemo(() => {
    const map = new Map<string, WorkspaceContact>();
    for (const c of contacts) {
      if (c.email) map.set(c.email.toLowerCase(), c);
    }
    return map;
  }, [contacts]);

  const resolveDmSpaceNames = useCallback(
    async (rawSpaces: ChatSpace[]) => {
      const dmSpaces = rawSpaces.filter(
        (sp) => sp.spaceType === 'DIRECT_MESSAGE' && !sp.displayName && !sp.singleUserBotDm
      );
      if (dmSpaces.length === 0) return;

      const labelUpdates: Record<string, string> = {};
      const emailUpdates: Record<string, string> = {};
      const selfIdUpdates: Record<string, string> = {};

      await Promise.all(
        dmSpaces.slice(0, 25).map(async (sp) => {
          const members = await listChatMembers(token, sp.name);
          const humanMembers = members.filter((m) => m.member?.type !== 'BOT');

          const selfMember = humanMembers.find((m) => {
            const mName = m.member?.name || '';
            const mDisplay = m.member?.displayName || '';
            return (
              (userEmail && mName.toLowerCase() === `users/${userEmail.toLowerCase()}`) ||
              (userName && mDisplay && mDisplay.toLowerCase() === userName.toLowerCase())
            );
          });
          if (selfMember?.member?.name) {
            selfIdUpdates[sp.name] = selfMember.member.name;
          }

          const other =
            humanMembers.find((m) =>
              selfMember?.member?.name
                ? m.member?.name !== selfMember.member.name
                : Boolean(m.member?.displayName || m.member?.name)
            ) || humanMembers[0];

          const memberResource = other?.member?.name || '';
          const extractedEmail = memberResource.startsWith('users/')
            ? memberResource.slice(6)
            : '';
          const isEmail = extractedEmail.includes('@');
          const matchedContact = isEmail
            ? contactsByEmail.get(extractedEmail.toLowerCase())
            : undefined;

          if (isEmail) {
            emailUpdates[sp.name] = extractedEmail;
          }

          let resolvedName =
            other?.member?.displayName ||
            matchedContact?.name ||
            (isEmail ? extractedEmail : '');

          // Fallback: se l'API membri non espone il displayName, controlla l'ultimo messaggio dell'interlocutore
          if (!resolvedName) {
            try {
              const recentMsgs = await listChatMessages(token, sp.name);
              const partnerMsg = recentMsgs.find((m) => {
                const sName = m.sender?.name || '';
                const sDisp = m.sender?.displayName || '';
                if (selfMember?.member?.name && sName === selfMember.member.name) return false;
                if (userName && sDisp && sDisp.toLowerCase() === userName.toLowerCase()) return false;
                return Boolean(sDisp);
              });
              if (partnerMsg?.sender?.displayName) {
                resolvedName = partnerMsg.sender.displayName;
              }
            } catch {
              // ignore fallback error
            }
          }

          if (resolvedName) {
            labelUpdates[sp.name] = resolvedName;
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
    [token, userEmail, userName, contactsByEmail]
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

        if (space.spaceType === 'DIRECT_MESSAGE' && !spaceLabelMap[space.name]) {
          const myId = myChatUserIds[space.name];
          const partnerMsg = list.find((m) => {
            const sName = m.sender?.name || '';
            const sDisp = m.sender?.displayName || '';
            if (myId && sName === myId) return false;
            if (userName && sDisp && sDisp.toLowerCase() === userName.toLowerCase()) return false;
            return Boolean(sDisp);
          });
          if (partnerMsg?.sender?.displayName) {
            setSpaceLabelMap((prev) => ({
              ...prev,
              [space.name]: partnerMsg.sender!.displayName!,
            }));
          }
        }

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
                spaceLabelMap[space.name] ||
                space.resolvedDisplayName ||
                space.displayName ||
                'Collega Google Chat';
              onIncomingMessage(senderLabel, newest.text || newest.formattedText || 'Nuovo messaggio');
            }
          }
          return list;
        });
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
    [token, myChatUserIds, spaceLabelMap, userName, onIncomingMessage, onAuthExpired, onNotify]
  );

  useEffect(() => {
    loadSpaces(false);
  }, [loadSpaces]);

  useEffect(() => {
    if (activeSpace && !configError) {
      prevMsgCountRef.current = 0;
      loadMessages(activeSpace, false);
    }
  }, [activeSpace, configError, loadMessages]);

  useEffect(() => {
    if (configError) return;
    const msgTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && activeSpace) {
        loadMessages(activeSpace, true);
      }
    }, 4000);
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

  const getSpaceTitle = useCallback(
    (sp: ChatSpace): string => {
      if (sp.displayName) return sp.displayName;
      if (spaceLabelMap[sp.name]) return spaceLabelMap[sp.name];
      if (sp.resolvedDisplayName) return sp.resolvedDisplayName;
      const email = sp.partnerEmail || spaceEmailMap[sp.name];
      if (email) {
        const contact = contactsByEmail.get(email.toLowerCase());
        return contact?.name || email;
      }
      if (sp.singleUserBotDm) return 'App / Bot Google Chat';
      return sp.spaceType === 'DIRECT_MESSAGE' ? 'Chat diretta' : sp.name;
    },
    [spaceLabelMap, spaceEmailMap, contactsByEmail]
  );

  const getSpaceSubtitleEmail = useCallback(
    (sp: ChatSpace): string | undefined => {
      return sp.partnerEmail || spaceEmailMap[sp.name];
    },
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
    return spaces.filter((sp) => {
      const title = getSpaceTitle(sp).toLowerCase();
      const email = (getSpaceSubtitleEmail(sp) || '').toLowerCase();
      return title.includes(q) || email.includes(q);
    });
  }, [spaces, searchQuery, getSpaceTitle, getSpaceSubtitleEmail]);

  const directEmailCandidate = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
    if (trimmed.toLowerCase() === userEmail.toLowerCase()) return null;
    if (filteredContacts.some((c) => c.email.toLowerCase() === trimmed.toLowerCase())) return null;
    return trimmed;
  }, [searchQuery, userEmail, filteredContacts]);

  const handleOpenOrStartDm = async (email: string, displayName?: string) => {
    if (!email || startingChatEmail) return;
    const lowerEmail = email.toLowerCase();

    const alreadyLoaded = spaces.find(
      (s) =>
        s.spaceType === 'DIRECT_MESSAGE' &&
        (s.partnerEmail?.toLowerCase() === lowerEmail ||
          spaceEmailMap[s.name]?.toLowerCase() === lowerEmail)
    );
    if (alreadyLoaded) {
      if (displayName) {
        setSpaceLabelMap((prev) => ({ ...prev, [alreadyLoaded.name]: displayName }));
      }
      setActiveSpace(alreadyLoaded);
      return;
    }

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

      setStartingChatEmail(null);
      setPendingAction({
        title: `Avviare nuova chat con ${displayName || email}?`,
        description:
          'Verrà creata una conversazione diretta su Google Chat con questo contatto aziendale.',
        details: [`Contatto: ${displayName ? `${displayName} <${email}>` : email}`],
        confirmLabel: 'Avvia chat',
        execute: async () => {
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
        },
      });
    } catch (err) {
      setStartingChatEmail(null);
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile avviare la conversazione.',
          'error'
        );
      }
    }
  };

  const requestCreateGroupSpace = () => {
    const cleanName = newSpaceName.trim();
    if (!cleanName) return;
    const memberEmails = newSpaceMembers
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));

    setPendingAction({
      title: `Creare il nuovo spazio "${cleanName}"?`,
      description: 'Verrà creato un nuovo spazio Google Chat per collaborare con il team.',
      details: [
        `Nome spazio: ${cleanName}`,
        memberEmails.length > 0
          ? `Partecipanti invitati: ${memberEmails.join(', ')}`
          : 'Solo te inizialmente',
      ],
      confirmLabel: 'Crea spazio',
      execute: async () => {
        const created = await setupGroupChatSpace(token, cleanName, memberEmails);
        setSpaces((prev) => [created, ...prev]);
        setActiveSpace(created);
        setNewSpaceName('');
        setNewSpaceMembers('');
        setNewSpaceOpen(false);
        onNotify(`Spazio "${cleanName}" creato in Google Chat.`, 'success');
      },
    });
  };

  const handleSendMessageDirect = async () => {
    if (!activeSpace || !draftMsg.trim() || submitting) return;
    const textToSend = draftMsg.trim();
    setSubmitting(true);
    try {
      await sendChatMessage(token, activeSpace.name, textToSend);
      setDraftMsg('');
      await loadMessages(activeSpace, true);
    } catch (err) {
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
    }
  };

  const handleConfirmPending = async () => {
    if (!pendingAction) return;
    setSubmitting(true);
    try {
      await pendingAction.execute();
      setPendingAction(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setPendingAction(null);
        onAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        setPendingAction(null);
        setConfigError({ message: err.message, consoleUrl: err.consoleUrl });
      } else {
        const rawMsg = err instanceof Error ? err.message : 'Operazione non riuscita.';
        const friendly = rawMsg.toLowerCase().includes('permission denied')
          ? `${rawMsg} — Verifica in Google Cloud Console (Google Chat API > Configurazione > Visibilità) che l'app sia abilitata per tutto il dominio.`
          : rawMsg;
        onNotify(friendly, 'error');
        setPendingAction(null);
      }
    } finally {
      setSubmitting(false);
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
          <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:w-80">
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
                    disabled={!newSpaceName.trim()}
                    onClick={requestCreateGroupSpace}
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
                      const subEmail = getSpaceSubtitleEmail(sp);
                      return (
                        <button
                          key={sp.name}
                          type="button"
                          onClick={() => setActiveSpace(sp)}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : 'font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isDm ? (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD]/10 text-[11px] font-bold text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                              {title.slice(0, 2).toUpperCase()}
                            </div>
                          ) : (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                              <Hash className="h-3.5 w-3.5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate">{title}</p>
                            {subEmail && subEmail.toLowerCase() !== title.toLowerCase() && (
                              <p className="truncate text-[10px] font-normal text-slate-400">
                                {subEmail}
                              </p>
                            )}
                          </div>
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
                      const activeSubEmail = activeSpace ? getSpaceSubtitleEmail(activeSpace) : undefined;
                      const isSelectedContact =
                        activeSubEmail?.toLowerCase() === c.email.toLowerCase();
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
                          {c.photoUrl ? (
                            <img
                              src={c.photoUrl}
                              alt={c.name}
                              referrerPolicy="no-referrer"
                              className="h-7 w-7 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200/80 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              {(c.name || c.email).slice(0, 2).toUpperCase()}
                            </div>
                          )}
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

          {/* Right Column: Active Chat Thread & Composer */}
          <div className="flex min-w-0 flex-1 flex-col">
            {activeSpace && (
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-2.5">
                  {activeSpace.spaceType === 'DIRECT_MESSAGE' ? (
                    <Users className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  ) : (
                    <Hash className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  )}
                  <div className="min-w-0">
                    <h2 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                      {getSpaceTitle(activeSpace)}
                    </h2>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {getSpaceSubtitleEmail(activeSpace)
                        ? getSpaceSubtitleEmail(activeSpace)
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
                    const isSelf =
                      (myMemberId && m.sender?.name === myMemberId) ||
                      (userName &&
                        m.sender?.displayName?.toLowerCase() === userName.toLowerCase());
                    const senderLabel = isSelf
                      ? 'Tu'
                      : m.sender?.displayName ||
                        (activeSpace.spaceType === 'DIRECT_MESSAGE'
                          ? getSpaceTitle(activeSpace)
                          : m.sender?.name || 'Collega Workspace');

                    return (
                      <div
                        key={m.name}
                        className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-xl px-4 py-2.5 ${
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
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
                            {m.text || m.formattedText || ''}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </>
              )}
            </div>

            {activeSpace && (
              <div className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendMessageDirect();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={draftMsg}
                    onChange={(e) => setDraftMsg(e.target.value)}
                    disabled={submitting}
                    placeholder={`Scrivi a ${getSpaceTitle(activeSpace)}...`}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!draftMsg.trim() || submitting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {submitting ? (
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

      <ConfirmDialog
        open={pendingAction !== null}
        title={pendingAction?.title || ''}
        description={pendingAction?.description || ''}
        details={pendingAction?.details}
        confirmLabel={pendingAction?.confirmLabel || 'Conferma'}
        loading={submitting}
        onConfirm={handleConfirmPending}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
};
