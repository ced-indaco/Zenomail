import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ChevronDown,
  FileText,
  Folder,
  FolderInput,
  Inbox,
  Loader2,
  Mail,
  PenSquare,
  Plus,
  Printer,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  extractGroupInfoFromMessage,
  getThread,
  GmailLabel,
  isMessageRealGroupThread,
  listLabels,
  listThreads,
  modifyThreadLabels,
  ParsedMessage,
  ThreadSummary,
  trashThread,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import {
  buildImmediateCidMap,
  isAttachmentReferencedInline,
  resolveMissingCidImages,
  sanitizeEmailHtmlWithImages,
} from '../lib/emailImages';
import {
  exportEmailToPdf,
  printEmailDocument,
  sanitizePdfFilename,
} from '../lib/emailPrint';
import { normalizeEmailKey, ZenoPresenceStatus } from '../lib/presenceService';
import {
  listMyWorkspaceGroups,
  WorkspaceContact,
  WorkspaceGroupMembership,
} from '../lib/workspaceApis';
import { ComposeInitialState } from './ComposeModal';
import { UserAvatar } from './UserAvatar';
import { EmailContactInput } from './EmailContactInput';

interface GroupsViewProps {
  token: string;
  userEmail: string;
  selfPhotoUrl?: string | null;
  contacts: WorkspaceContact[];
  searchQuery: string;
  pinnedGroupEmails: string[];
  onChangePinnedGroupEmails: (emails: string[]) => void;
  onOpenCompose: (initial: ComposeInitialState) => void;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onMailMutated?: () => void;
  refreshTrigger: number;
}

interface MergedWorkspaceGroup {
  email: string;
  displayName: string;
  description?: string;
  roles: string[];
  query: string;
  source: 'workspace' | 'discovered' | 'pinned';
}

export const GroupsView: React.FC<GroupsViewProps> = ({
  token,
  userEmail,
  selfPhotoUrl,
  contacts,
  searchQuery,
  pinnedGroupEmails,
  onChangePinnedGroupEmails,
  onOpenCompose,
  presenceByEmail,
  onAuthExpired,
  onNotify,
  onMailMutated,
  refreshTrigger,
}) => {
  const [workspaceGroups, setWorkspaceGroups] = useState<WorkspaceGroupMembership[]>([]);
  const [discoveredGroups, setDiscoveredGroups] = useState<MergedWorkspaceGroup[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [apiNotice, setApiNotice] = useState<string | null>(null);

  const [selectedGroupEmail, setSelectedGroupEmail] = useState<string>('__ALL__');
  const [groupFilterText, setGroupFilterText] = useState('');
  const [showAddInput, setShowAddInput] = useState(false);
  const [newGroupEmail, setNewGroupEmail] = useState('');

  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [selectedThread, setSelectedThread] = useState<ThreadSummary | null>(null);
  const [loadingThreadDetail, setLoadingThreadDetail] = useState(false);
  const [cidMapsByMsgId, setCidMapsByMsgId] = useState<Record<string, Record<string, string>>>({});
  const [exportingPdf, setExportingPdf] = useState(false);
  const [userFolders, setUserFolders] = useState<GmailLabel[]>([]);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [movingThread, setMovingThread] = useState(false);

  const loadGroupsList = useCallback(async () => {
    setLoadingGroups(true);
    setApiNotice(null);
    try {
      const [identityRes, gmailSample] = await Promise.all([
        listMyWorkspaceGroups(token, userEmail),
        listThreads(token, { q: 'list:*', maxResults: 30 }).catch(() => ({ threads: [] })),
      ]);

      setWorkspaceGroups(identityRes.groups);
      if (!identityRes.apiSupported && identityRes.errorMessage) {
        const lower = identityRes.errorMessage.toLowerCase();
        if (lower.includes('insufficient') || lower.includes('403')) {
          setApiNotice(
            'Elenco diretto da Google Groups (Cloud Identity) non disponibile per questo account o permesso: mostrati i gruppi rilevati da Gmail e quelli aggiunti manualmente.'
          );
        }
      }

      const knownEmails = [
        ...identityRes.groups.map((g) => g.email.toLowerCase()),
        ...pinnedGroupEmails.map((e) => e.trim().toLowerCase()),
      ].filter(Boolean);

      const found: Record<string, MergedWorkspaceGroup> = {};
      for (const t of gmailSample.threads) {
        const info = extractGroupInfoFromMessage(t.lastMessage, {
          userEmail,
          knownGroupEmails: knownEmails,
        });
        if (!info || !info.email) continue;
        const em = info.email.toLowerCase();
        if (!found[em]) {
          found[em] = {
            email: em,
            displayName: info.name,
            roles: [],
            query: info.query,
            source: 'discovered',
          };
        }
      }
      setDiscoveredGroups(Object.values(found));
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile caricare i gruppi Google.',
          'error'
        );
      }
    } finally {
      setLoadingGroups(false);
    }
  }, [token, userEmail, pinnedGroupEmails, onAuthExpired, onNotify]);

  useEffect(() => {
    void loadGroupsList();
  }, [loadGroupsList, refreshTrigger]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void listLabels(token)
      .then((all) => {
        if (!active) return;
        const folders = all
          .filter((l) => l.type === 'user' && !l.name.startsWith('Tag/'))
          .sort((a, b) => a.name.localeCompare(b.name, 'it'));
        setUserFolders(folders);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      active = false;
    };
  }, [token, refreshTrigger]);

  const mergedGroups = useMemo<MergedWorkspaceGroup[]>(() => {
    const map = new Map<string, MergedWorkspaceGroup>();

    for (const g of workspaceGroups) {
      const email = g.email.toLowerCase();
      map.set(email, {
        email,
        displayName: g.displayName || email.split('@')[0],
        description: g.description,
        roles: g.roles,
        query: `(to:${email} OR cc:${email} OR deliveredto:${email} OR list:${email.replace('@', '.')})`,
        source: 'workspace',
      });
    }

    for (const g of discoveredGroups) {
      if (!map.has(g.email)) {
        map.set(g.email, g);
      }
    }

    for (const pinned of pinnedGroupEmails) {
      const clean = pinned.trim().toLowerCase();
      if (!clean || map.has(clean)) continue;
      map.set(clean, {
        email: clean,
        displayName: clean.split('@')[0].replace(/[._-]+/g, ' '),
        roles: [],
        query: `(to:${clean} OR cc:${clean} OR deliveredto:${clean} OR list:${clean.replace('@', '.')})`,
        source: 'pinned',
      });
    }

    return Array.from(map.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'it')
    );
  }, [workspaceGroups, discoveredGroups, pinnedGroupEmails]);

  const filteredGroups = useMemo(() => {
    const q = groupFilterText.trim().toLowerCase();
    if (!q) return mergedGroups;
    return mergedGroups.filter(
      (g) =>
        g.displayName.toLowerCase().includes(q) ||
        g.email.toLowerCase().includes(q) ||
        (g.description || '').toLowerCase().includes(q)
    );
  }, [mergedGroups, groupFilterText]);

  const activeGroup = useMemo(
    () => mergedGroups.find((g) => g.email === selectedGroupEmail) || null,
    [mergedGroups, selectedGroupEmail]
  );

  const loadGroupThreads = useCallback(async () => {
    setLoadingThreads(true);
    try {
      const knownEmails = mergedGroups.map((g) => g.email.toLowerCase());
      let q = '';
      if (selectedGroupEmail !== '__ALL__' && activeGroup) {
        q = activeGroup.query;
      } else if (selectedGroupEmail !== '__ALL__') {
        q = `(to:${selectedGroupEmail} OR cc:${selectedGroupEmail} OR deliveredto:${selectedGroupEmail})`;
      } else if (mergedGroups.length > 0) {
        q = mergedGroups
          .slice(0, 15)
          .map((g) => `(${g.query})`)
          .join(' OR ');
      } else {
        q = 'list:googlegroups.com';
      }

      if (searchQuery.trim()) {
        q = `(${q}) ${searchQuery.trim()}`;
      }
      const res = await listThreads(token, { q, maxResults: 30 });
      const filteredThreads =
        selectedGroupEmail === '__ALL__'
          ? res.threads.filter((t) =>
              isMessageRealGroupThread(t.lastMessage, {
                userEmail,
                knownGroupEmails: knownEmails,
              })
            )
          : res.threads;
      setThreads(filteredThreads);
      if (filteredThreads.length === 0) {
        setSelectedThread(null);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile caricare le conversazioni del gruppo.',
          'error'
        );
      }
    } finally {
      setLoadingThreads(false);
    }
  }, [
    token,
    userEmail,
    selectedGroupEmail,
    activeGroup,
    mergedGroups,
    searchQuery,
    onAuthExpired,
    onNotify,
  ]);

  useEffect(() => {
    void loadGroupThreads();
  }, [loadGroupThreads, refreshTrigger]);

  const handleSelectThread = async (summary: ThreadSummary) => {
    setSelectedThread(summary);
    setLoadingThreadDetail(true);
    try {
      const full = await getThread(token, summary.id);
      setSelectedThread(full);

      const immediate: Record<string, Record<string, string>> = {};
      for (const m of full.messages) {
        immediate[m.id] = buildImmediateCidMap(m);
      }
      setCidMapsByMsgId((prev) => ({ ...prev, ...immediate }));

      for (const m of full.messages) {
        void resolveMissingCidImages(token, m).then((resolved) => {
          if (Object.keys(resolved).length > 0) {
            setCidMapsByMsgId((prev) => ({
              ...prev,
              [m.id]: { ...(prev[m.id] || {}), ...resolved },
            }));
          }
        });
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile aprire la conversazione.',
          'error'
        );
      }
    } finally {
      setLoadingThreadDetail(false);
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
    setSelectedGroupEmail(clean);
    setNewGroupEmail('');
    setShowAddInput(false);
  };

  const resolvePresence = (email?: string): ZenoPresenceStatus | undefined => {
    if (!email || !presenceByEmail) return undefined;
    const key = normalizeEmailKey(email);
    return key ? presenceByEmail[key] : undefined;
  };

  const sanitizedById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const msg of selectedThread?.messages || []) {
      map[msg.id] = msg.htmlBody
        ? sanitizeEmailHtmlWithImages(msg.htmlBody, cidMapsByMsgId[msg.id] || {})
        : '';
    }
    return map;
  }, [selectedThread, cidMapsByMsgId]);

  const buildThreadPrintable = (thread: ThreadSummary) => ({
    threadSubject: thread.lastMessage.subject,
    messages: (thread.messages.length > 0 ? thread.messages : [thread.lastMessage]).map((msg) => ({
      subject: msg.subject,
      fromName: msg.fromName,
      fromEmail: msg.fromEmail,
      to: msg.to,
      cc: msg.cc,
      dateMs: msg.internalDate,
      htmlBody: sanitizedById[msg.id] || '',
      textBody: msg.textBody || msg.snippet,
      attachments: msg.attachments
        .filter((att) => !isAttachmentReferencedInline(att, msg.htmlBody))
        .map((att) => ({ filename: att.filename, size: att.size })),
    })),
  });

  const handlePrint = async () => {
    if (!selectedThread) return;
    try {
      await printEmailDocument(buildThreadPrintable(selectedThread));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Stampa non riuscita.', 'error');
    }
  };

  const handleExportPdf = async () => {
    if (!selectedThread || exportingPdf) return;
    setExportingPdf(true);
    try {
      const saved = await exportEmailToPdf(
        buildThreadPrintable(selectedThread),
        sanitizePdfFilename(selectedThread.lastMessage.subject)
      );
      onNotify(`PDF esportato: ${saved}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore esportazione PDF.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleMoveSelectedThreadToFolder = async (
    target: { id: string; label: string }
  ) => {
    if (!selectedThread || movingThread) return;
    setMoveMenuOpen(false);
    setMovingThread(true);
    const tid = selectedThread.id;
    try {
      if (target.id === 'TRASH') {
        await trashThread(token, tid);
        setThreads((prev) => prev.filter((t) => t.id !== tid));
        setSelectedThread(null);
      } else if (target.id === 'ARCHIVE') {
        await modifyThreadLabels(token, tid, [], ['INBOX']);
      } else if (target.id === 'INBOX') {
        await modifyThreadLabels(token, tid, ['INBOX'], ['SPAM', 'TRASH']);
      } else {
        await modifyThreadLabels(token, tid, [target.id], ['INBOX']);
      }
      onNotify(`Discussione spostata in "${target.label}".`, 'success');
      onMailMutated?.();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else
        onNotify(
          err instanceof Error ? err.message : 'Impossibile spostare la discussione.',
          'error'
        );
    } finally {
      setMovingThread(false);
    }
  };

  const composeReply = (msg: ParsedMessage, all: boolean) => {
    const cleanTarget = all && activeGroup ? activeGroup.email : msg.fromEmail || activeGroup?.email || '';
    const extraCc = all
      ? [msg.to, msg.cc]
          .join(', ')
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter((s) => s && !s.toLowerCase().includes(userEmail.toLowerCase()))
          .join(', ')
      : '';
    onOpenCompose({
      mode: all ? 'replyAll' : 'reply',
      to: cleanTarget,
      cc: extraCc,
      subject: msg.subject.startsWith('R:') || msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`,
      threadId: msg.threadId,
      inReplyTo: msg.messageIdHeader,
      references: msg.referencesHeader || msg.messageIdHeader,
      quotedHtml: sanitizedById[msg.id] || msg.textBody || '',
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Ribbon */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Gruppi Google Workspace
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mergedGroups.length} {mergedGroups.length === 1 ? 'gruppo disponibile' : 'gruppi disponibili'}
              {activeGroup ? ` · Selezionato: ${activeGroup.email}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeGroup && (
            <button
              type="button"
              onClick={() =>
                onOpenCompose({
                  mode: 'new',
                  to: activeGroup.email,
                  subject: '',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <PenSquare className="h-3.5 w-3.5" />
              Scrivi al gruppo
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddInput((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Aggiungi gruppo
          </button>
          <button
            type="button"
            onClick={() => {
              void loadGroupsList();
              void loadGroupThreads();
            }}
            disabled={loadingGroups || loadingThreads}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingGroups || loadingThreads ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
        </div>
      </div>

      {apiNotice && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          {apiNotice}
        </div>
      )}

      {/* 3-Column Groups Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: User's Google Groups */}
        <aside className="zeno-scroll flex w-64 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="relative mb-2.5">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={groupFilterText}
              onChange={(e) => setGroupFilterText(e.target.value)}
              placeholder="Cerca gruppi..."
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {groupFilterText && (
              <button
                type="button"
                onClick={() => setGroupFilterText('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {showAddInput && (
            <div className="mb-3 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-950">
              <p className="mb-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Email gruppo Workspace
              </p>
              <EmailContactInput
                type="email"
                value={newGroupEmail}
                onChange={setNewGroupEmail}
                contacts={contacts}
                placeholder="es. vendite@azienda.it"
                inputClassName="rounded border border-slate-200 px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddPinnedGroup();
                }}
              />
              <div className="mt-2 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowAddInput(false)}
                  className="rounded px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={handleAddPinnedGroup}
                  className="rounded bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  Salva
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setSelectedGroupEmail('__ALL__')}
            className={`mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
              selectedGroupEmail === '__ALL__'
                ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Mail className="h-4 w-4 shrink-0" />
            <span className="truncate">Tutti i messaggi dei gruppi</span>
          </button>

          <p className="mt-2 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            I miei gruppi ({filteredGroups.length})
          </p>

          {loadingGroups ? (
            <div className="mt-2 space-y-2 px-1">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-200/70 dark:bg-slate-800" />
              ))}
            </div>
          ) : filteredGroups.length === 0 ? (
            <p className="px-2 py-4 text-xs text-slate-500 dark:text-slate-400">
              Nessun gruppo Google Workspace rilevato. Usa “Aggiungi gruppo” per aggiungere l’indirizzo email del gruppo.
            </p>
          ) : (
            <div className="space-y-1">
              {filteredGroups.map((g) => {
                const isSelected = selectedGroupEmail === g.email;
                const isPinned = pinnedGroupEmails.includes(g.email);
                return (
                  <div
                    key={g.email}
                    className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'bg-sky-100/80 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                        : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedGroupEmail(g.email)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-semibold">{g.displayName}</p>
                      <p className="truncate text-[10px] opacity-75">{g.email}</p>
                    </button>
                    {isPinned && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangePinnedGroupEmails(
                            pinnedGroupEmails.filter((item) => item !== g.email)
                          )
                        }
                        title="Rimuovi gruppo manuale"
                        className="rounded p-1 text-slate-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Middle: Group Thread List */}
        <section className="zeno-scroll w-80 shrink-0 overflow-y-auto border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:w-96">
          <div className="border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
            <h2 className="truncate text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              {activeGroup ? activeGroup.displayName : 'Tutti i gruppi'}
            </h2>
          </div>

          {loadingThreads ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : threads.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <Inbox className="h-9 w-9 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nessuna discussione trovata
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Seleziona un altro gruppo o invia il primo messaggio al gruppo.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {threads.map((t) => {
                const active = selectedThread?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void handleSelectThread(t)}
                    className={`flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition-colors ${
                      active
                        ? 'bg-sky-50 dark:bg-sky-950/45'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <UserAvatar
                      name={t.lastMessage.fromName}
                      email={t.lastMessage.fromEmail}
                      contacts={contacts}
                      selfEmail={userEmail}
                      selfPhotoUrl={selfPhotoUrl}
                      presenceStatus={resolvePresence(t.lastMessage.fromEmail)}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {t.lastMessage.fromName}
                        </p>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {new Date(t.lastMessage.internalDate).toLocaleDateString('it-IT', {
                            day: '2-digit',
                            month: 'short',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                        {t.lastMessage.subject}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {t.snippet}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Conversation Reader */}
        <section className="zeno-scroll flex-1 overflow-y-auto p-5">
          {!selectedThread ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Users className="h-10 w-10 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Seleziona una discussione di gruppo
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                Leggi i messaggi dei tuoi Google Workspace Groups, rispondi al gruppo o esporta/stampa in PDF.
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {selectedThread.lastMessage.subject}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {selectedThread.messageCount} messaggi nella discussione
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <button
                      type="button"
                      disabled={movingThread}
                      onClick={() => setMoveMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {movingThread ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                      ) : (
                        <FolderInput className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      )}
                      <span>Sposta in cartella</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>
                    {moveMenuOpen && (
                      <div className="zeno-scroll absolute right-0 top-9 z-30 max-h-72 w-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            void handleMoveSelectedThreadToFolder({
                              id: 'INBOX',
                              label: 'Posta in arrivo',
                            })
                          }
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <Inbox className="h-3.5 w-3.5 text-[#0F6CBD]" />
                          <span>Posta in arrivo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleMoveSelectedThreadToFolder({
                              id: 'ARCHIVE',
                              label: 'Archivio',
                            })
                          }
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <Archive className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Archivio</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleMoveSelectedThreadToFolder({
                              id: 'TRASH',
                              label: 'Posta eliminata',
                            })
                          }
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Posta eliminata</span>
                        </button>
                        {userFolders.length > 0 && (
                          <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                        )}
                        {userFolders.map((lbl) => (
                          <button
                            key={lbl.id}
                            type="button"
                            onClick={() =>
                              void handleMoveSelectedThreadToFolder({
                                id: lbl.id,
                                label: lbl.name,
                              })
                            }
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Folder className="h-3.5 w-3.5 text-slate-400" />
                            <span className="truncate">{lbl.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePrint()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Stampa
                  </button>
                  <button
                    type="button"
                    disabled={exportingPdf}
                    onClick={() => void handleExportPdf()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {exportingPdf ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    )}
                    Stampa PDF
                  </button>
                </div>
              </div>

              {loadingThreadDetail && selectedThread.messages.length === 0 ? (
                <div className="h-40 animate-pulse rounded-xl bg-white dark:bg-slate-900" />
              ) : (
                (selectedThread.messages.length > 0
                  ? selectedThread.messages
                  : [selectedThread.lastMessage]
                ).map((msg) => {
                  const html = sanitizedById[msg.id] || '';
                  return (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                        <div className="flex items-center gap-3">
                          <UserAvatar
                            name={msg.fromName}
                            email={msg.fromEmail}
                            contacts={contacts}
                            selfEmail={userEmail}
                            selfPhotoUrl={selfPhotoUrl}
                            presenceStatus={resolvePresence(msg.fromEmail)}
                            size="md"
                          />
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              {msg.fromName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              A: {msg.to}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs text-slate-400">
                          {new Date(msg.internalDate).toLocaleString('it-IT')}
                        </span>
                      </div>

                      <div data-email-paper="1" className="mt-4 rounded-lg bg-white p-3 text-slate-900">
                        {html ? (
                          <div
                            className="email-html-body"
                            dangerouslySetInnerHTML={{ __html: html }}
                          />
                        ) : (
                          <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                            {msg.textBody || msg.snippet}
                          </pre>
                        )}
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => composeReply(msg, false)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Reply className="h-3.5 w-3.5" />
                          Rispondi al mittente
                        </button>
                        <button
                          type="button"
                          onClick={() => composeReply(msg, true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                        >
                          <ReplyAll className="h-3.5 w-3.5" />
                          Rispondi al gruppo
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
