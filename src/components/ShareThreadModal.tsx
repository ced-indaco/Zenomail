import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Lock,
  Mail,
  Search,
  Send,
  Smile,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ThreadSummary } from '../lib/gmailApi';
import type { WorkspaceContact } from '../lib/workspaceApis';
import {
  isInternalWorkspaceDomain,
  normalizeEmailKey,
  ZenoPresenceStatus,
} from '../lib/presenceService';
import { shareEmailThread } from '../lib/sharedThreadsService';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { UserAvatar } from './UserAvatar';

interface ShareThreadModalProps {
  open: boolean;
  thread: ThreadSummary | null;
  userEmail: string;
  userName: string;
  contacts: WorkspaceContact[];
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onClose: () => void;
  onShared: (sharedThreadId: string, updatedExisting: boolean) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ShareThreadModal: React.FC<ShareThreadModalProps> = ({
  open,
  thread,
  userEmail,
  userName,
  contacts,
  presenceByEmail,
  onClose,
  onShared,
  onNotify,
}) => {
  const [searchText, setSearchText] = useState('');
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [initialComment, setInitialComment] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const commentRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) {
      setSearchText('');
      setSelectedEmails([]);
      setInitialComment('');
      setEmojiOpen(false);
      setSaving(false);
      setErrorMsg(null);
    }
  }, [open, thread?.id]);

  const cleanSelfEmail = normalizeEmailKey(userEmail);

  const directorySuggestions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const seen = new Set<string>();
    const list: { email: string; name: string; org?: string; isInternal: boolean }[] = [];

    for (const c of contacts) {
      const em = normalizeEmailKey(c.email || '');
      if (!em || em === cleanSelfEmail || seen.has(em) || selectedEmails.includes(em)) continue;
      seen.add(em);
      const isInternal = isInternalWorkspaceDomain(em);
      if (q) {
        const hay = `${c.name || ''} ${em} ${c.organization || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      } else if (!isInternal) {
        continue;
      }
      list.push({
        email: em,
        name: c.name || em.split('@')[0],
        org: c.organization,
        isInternal,
      });
    }

    return list
      .sort((a, b) => {
        if (a.isInternal !== b.isInternal) return a.isInternal ? -1 : 1;
        return a.name.localeCompare(b.name, 'it');
      })
      .slice(0, 12);
  }, [contacts, searchText, cleanSelfEmail, selectedEmails]);

  const canAddTypedEmail = useMemo(() => {
    const clean = normalizeEmailKey(searchText);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
    if (clean === cleanSelfEmail || selectedEmails.includes(clean)) return false;
    return true;
  }, [searchText, cleanSelfEmail, selectedEmails]);

  const addTeammate = (email: string) => {
    const clean = normalizeEmailKey(email);
    if (!clean || clean === cleanSelfEmail || selectedEmails.includes(clean)) return;
    setSelectedEmails((prev) => [...prev, clean].slice(0, 24));
    setSearchText('');
    setErrorMsg(null);
  };

  const removeTeammate = (email: string) => {
    setSelectedEmails((prev) => prev.filter((e) => e !== email));
  };

  const insertEmoji = (emoji: string) => {
    const el = commentRef.current;
    if (!el) {
      setInitialComment((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart ?? initialComment.length;
    const end = el.selectionEnd ?? initialComment.length;
    const next = initialComment.slice(0, start) + emoji + initialComment.slice(end);
    setInitialComment(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thread || saving) return;

    const pendingTyped = canAddTypedEmail ? [normalizeEmailKey(searchText)] : [];
    const finalTargets = Array.from(new Set([...selectedEmails, ...pendingTyped]));

    if (finalTargets.length === 0) {
      setErrorMsg('Seleziona o inserisci almeno un collega con cui condividere il thread.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await shareEmailThread({
        thread,
        teammateEmails: finalTargets,
        initialComment,
        contacts,
        ownerDisplayName: userName,
      });
      onShared(res.sharedThreadId, res.updatedExisting);
    } catch (err) {
      let msg = 'Impossibile condividere il thread in Threads.';
      if (err instanceof Error && err.message?.trim()) {
        const raw = err.message.trim();
        if (raw.startsWith('{')) {
          try {
            const parsed = JSON.parse(raw) as { error?: string };
            if (parsed?.error) {
              msg = /permission|insufficient/i.test(parsed.error)
                ? 'Permessi insufficienti su Firestore per creare il thread. Riprova tra un istante o verifica l’accesso Google.'
                : String(parsed.error);
            }
          } catch {
            msg = raw;
          }
        } else {
          msg = raw;
        }
      }
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !thread) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Condividi thread con il team"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h2 className="font-display truncate text-base font-bold text-slate-900 dark:text-white">
                Condividi thread con il team
              </h2>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              Spazio privato su Zeno: i commenti interni non vengono mai inviati al cliente.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5">
          {/* Email Context Summary */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="truncate">{thread.lastMessage.subject || '(senza oggetto)'}</span>
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {thread.lastMessage.fromName || thread.lastMessage.fromEmail}
              {' · '}
              <span className="font-mono tabular-nums">
                {thread.messageCount || thread.messages?.length || 1} messaggi
              </span>
            </p>
          </div>

          {/* Selected Teammates */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Colleghi invitati nella discussione *
            </label>

            {selectedEmails.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedEmails.map((em) => {
                  const contact = contacts.find((c) => normalizeEmailKey(c.email) === em);
                  const label = contact?.name ? `${contact.name} (${em})` : em;
                  return (
                    <button
                      key={em}
                      type="button"
                      onClick={() => removeTeammate(em)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                      title={`Rimuovi ${label}`}
                    >
                      <span className="max-w-[220px] truncate">{contact?.name || em}</span>
                      <X className="h-3 w-3 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}

            <div className="relative mt-2 flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canAddTypedEmail) {
                      e.preventDefault();
                      addTeammate(searchText);
                    }
                  }}
                  placeholder="Cerca collega o scrivi email aziendale..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              {canAddTypedEmail && (
                <button
                  type="button"
                  onClick={() => addTeammate(searchText)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Aggiungi
                </button>
              )}
            </div>

            {directorySuggestions.length > 0 && (
              <div className="mt-2 max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/50 zeno-scroll">
                {directorySuggestions.map((person) => (
                  <button
                    key={person.email}
                    type="button"
                    onClick={() => addTeammate(person.email)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-sky-50/70 dark:hover:bg-slate-800/70"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar
                        name={person.name}
                        email={person.email}
                        presenceStatus={presenceByEmail?.[person.email]}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-white">
                          {person.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {person.email}
                          {person.org ? ` · ${person.org}` : ''}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                      <Check className="h-3 w-3 opacity-0 group-hover:opacity-100" />
                      Invita
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Optional Initial Internal Comment */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="share-thread-initial-comment"
                className="text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Primo commento interno per il team (opzionale)
              </label>
              <button
                type="button"
                onClick={() => setEmojiOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Smile className="h-3.5 w-3.5" />
                Emoji
              </button>
            </div>

            {emojiOpen && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2.5 shadow-sm dark:border-slate-700 dark:bg-slate-950">
                <EmojiPickerPanel
                  onSelectEmoji={(em) => insertEmoji(em)}
                  maxHeightClass="max-h-40"
                />
              </div>
            )}

            <textarea
              id="share-thread-initial-comment"
              ref={commentRef}
              rows={3}
              value={initialComment}
              onChange={(e) => setInitialComment(e.target.value)}
              placeholder="Es. Come preferite rispondere a questo cliente? @nome per menzionare un collega..."
              className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Condivisione...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  Condividi in Threads
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
