import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  Quote,
  RotateCcw,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { WorkspaceContact } from '../lib/workspaceApis';
import { EmailContactInput } from './EmailContactInput';
import { emailToPresenceId, normalizeEmailKey } from '../lib/presenceService';
import {
  addCollabComment,
  canInviteCollabEmail,
  COLLAB_CURSOR_IDLE_MS,
  deleteCollabComment,
  getCollaboratorColor,
  setCollabDraftReviewStatus,
  toggleCollabCommentResolved,
  updateCollabDraftCollaborators,
  type CollabFieldName,
  type CollabMember,
  type ZenoCollabComment,
  type ZenoCollabCursor,
  type ZenoCollabDraft,
} from '../lib/liveEmailService';

interface CollabDraftPanelProps {
  draft: ZenoCollabDraft | null;
  cursors: ZenoCollabCursor[];
  comments: ZenoCollabComment[];
  contacts?: WorkspaceContact[];
  currentUserUid: string;
  currentUserEmail: string;
  currentUserName: string;
  creating: boolean;
  nowMs: number;
  onStartSharing: (initialCollaborator?: { email: string; name?: string }) => Promise<void>;
  onCaptureSelectionQuote: () => string;
  onClose: () => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const FIELD_LABELS: Record<CollabFieldName, string> = {
  to: 'nel campo A',
  cc: 'nel campo Cc',
  bcc: 'nel campo Ccn',
  subject: 'nell’Oggetto',
  editor: 'nel testo',
  idle: 'in lettura',
};

function formatCommentTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('it-IT', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const CollabDraftPanel: React.FC<CollabDraftPanelProps> = ({
  draft,
  cursors,
  comments,
  contacts = [],
  currentUserUid,
  currentUserEmail,
  currentUserName,
  creating,
  nowMs,
  onStartSharing,
  onCaptureSelectionQuote,
  onClose,
  onNotify,
}) => {
  const [inviteValue, setInviteValue] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [busyInvite, setBusyInvite] = useState(false);
  const [busyReview, setBusyReview] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [commentQuote, setCommentQuote] = useState('');
  const [busyComment, setBusyComment] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);

  const isOwner = !draft || draft.ownerUid === currentUserUid;
  const isSent = draft?.status === 'sent';
  const myEmailNorm = normalizeEmailKey(currentUserEmail);

  const eligibleContacts = useMemo(() => {
    return contacts.filter((c) => canInviteCollabEmail(myEmailNorm, c.email).allowed);
  }, [contacts, myEmailNorm]);

  const excludedEmails = useMemo(() => {
    const out = [myEmailNorm];
    if (draft) {
      out.push(draft.ownerEmail);
      for (const m of draft.collaborators) out.push(m.email);
    }
    return out;
  }, [myEmailNorm, draft]);

  const activeCursorByEmail = useMemo(() => {
    const map = new Map<string, ZenoCollabCursor>();
    for (const c of cursors) {
      if (!c.active) continue;
      if (c.updatedAtMs && nowMs - c.updatedAtMs > COLLAB_CURSOR_IDLE_MS) continue;
      map.set(normalizeEmailKey(c.email), c);
    }
    return map;
  }, [cursors, nowMs]);

  const visibleComments = useMemo(() => {
    return showResolved ? comments : comments.filter((c) => !c.resolved);
  }, [comments, showResolved]);

  const unresolvedCount = useMemo(
    () => comments.filter((c) => !c.resolved).length,
    [comments]
  );

  const handleInviteSubmit = async (explicitEmail?: string, explicitName?: string) => {
    setInviteError(null);
    const raw = (explicitEmail ?? inviteValue).trim();
    if (!raw) {
      if (!draft) {
        await onStartSharing();
      }
      return;
    }
    const check = canInviteCollabEmail(myEmailNorm, raw);
    if (!check.allowed) {
      setInviteError(check.reason || 'Indirizzo non consentito per il co-authoring.');
      return;
    }
    const matchedContact = contacts.find((c) => normalizeEmailKey(c.email) === check.normalized);
    const displayName = explicitName || matchedContact?.name || check.normalized.split('@')[0];

    if (!draft) {
      setBusyInvite(true);
      try {
        await onStartSharing({ email: check.normalized, name: displayName });
        setInviteValue('');
      } catch (err) {
        setInviteError(err instanceof Error ? err.message : 'Errore condivisione bozza.');
      } finally {
        setBusyInvite(false);
      }
      return;
    }

    if (draft.collaborators.some((c) => c.email === check.normalized)) {
      setInviteError('Questo collega è già presente nella bozza.');
      return;
    }
    if (draft.collaborators.length >= 15) {
      setInviteError('Limite massimo di 15 collaboratori raggiunto.');
      return;
    }

    setBusyInvite(true);
    try {
      const emailHash = await emailToPresenceId(check.normalized);
      const next: CollabMember[] = [
        ...draft.collaborators,
        {
          email: check.normalized,
          emailHash,
          name: displayName,
          color: getCollaboratorColor(check.normalized),
        },
      ];
      await updateCollabDraftCollaborators(draft.id, next);
      setInviteValue('');
      onNotify?.(`${displayName} aggiunto alla bozza condivisa.`, 'success');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Impossibile aggiungere collega.');
    } finally {
      setBusyInvite(false);
    }
  };

  const handleRemoveCollaborator = async (emailHash: string) => {
    if (!draft || !isOwner || isSent) return;
    setBusyInvite(true);
    try {
      const next = draft.collaborators.filter((c) => c.emailHash !== emailHash);
      await updateCollabDraftCollaborators(draft.id, next);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore rimozione collaboratore.', 'error');
    } finally {
      setBusyInvite(false);
    }
  };

  const handleToggleReady = async () => {
    if (!draft || isSent || busyReview) return;
    setBusyReview(true);
    try {
      const next = draft.reviewStatus === 'ready' ? 'editing' : 'ready';
      await setCollabDraftReviewStatus(draft.id, next, currentUserName || currentUserEmail);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore cambio stato revisione.', 'error');
    } finally {
      setBusyReview(false);
    }
  };

  const handleAddComment = async () => {
    if (!draft || !commentBody.trim() || busyComment) return;
    setBusyComment(true);
    try {
      await addCollabComment({
        draftId: draft.id,
        authorName: currentUserName || currentUserEmail,
        quote: commentQuote,
        body: commentBody,
        currentTotalCount: comments.length,
        currentUnresolvedCount: unresolvedCount,
      });
      setCommentBody('');
      setCommentQuote('');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore invio commento.', 'error');
    } finally {
      setBusyComment(false);
    }
  };

  const handleAttachQuote = () => {
    const selected = onCaptureSelectionQuote().trim();
    if (!selected) {
      onNotify?.('Seleziona prima un passaggio del testo dell’email da citare.', 'info');
      return;
    }
    setCommentQuote(selected.slice(0, 280));
  };

  const handleToggleResolve = async (comment: ZenoCollabComment) => {
    if (!draft) return;
    try {
      await toggleCollabCommentResolved({
        draftId: draft.id,
        comment,
        actorName: currentUserName || currentUserEmail,
        allComments: comments,
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore aggiornamento commento.', 'error');
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!draft) return;
    try {
      await deleteCollabComment({ draftId: draft.id, commentId, allComments: comments });
      setConfirmDeleteCommentId(null);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Errore eliminazione commento.', 'error');
    }
  };

  const participantList: Array<{
    email: string;
    emailHash: string;
    name: string;
    color: string;
    isOwnerRow: boolean;
  }> = draft
    ? [
        {
          email: draft.ownerEmail,
          emailHash: draft.ownerEmailHash,
          name: draft.ownerName,
          color: getCollaboratorColor(draft.ownerEmail),
          isOwnerRow: true,
        },
        ...draft.collaborators.map((m) => ({ ...m, isOwnerRow: false })),
      ]
    : [];

  return (
    <aside className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/95 flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-orange-600 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
              Co-authoring bozza
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {draft
                ? isSent
                  ? 'Email inviata · sola lettura'
                  : draft.reviewStatus === 'ready'
                  ? 'Segnata pronta per l’invio'
                  : 'Modifica condivisa in tempo reale'
                : 'Solo colleghi del dominio Workspace'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Chiudi pannello co-authoring"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* Invite section */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
            {draft ? 'Collaboratori' : 'Condividi questa bozza'}
          </div>
          {!draft && (
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Invita uno o più colleghi aziendali per scrivere insieme il testo con cursori live e commenti a margine prima dell’invio.
            </p>
          )}
          {isOwner && !isSent && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <EmailContactInput
                    value={inviteValue}
                    onChange={(next) => {
                      setInviteValue(next);
                      setInviteError(null);
                    }}
                    contacts={eligibleContacts}
                    multiple={false}
                    formatSelected="email"
                    excludeEmails={excludedEmails}
                    placeholder="Collega aziendale…"
                    ariaLabel="Invita collega aziendale"
                    inputClassName="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                    onSelectContact={(contact) => {
                      void handleInviteSubmit(contact.email, contact.name);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleInviteSubmit();
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  disabled={busyInvite || creating || !inviteValue.trim()}
                  onClick={() => void handleInviteSubmit()}
                  className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                  title="Invita collega"
                >
                  {busyInvite || creating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              {inviteError && (
                <p className="text-[11px] text-red-600 dark:text-red-400">{inviteError}</p>
              )}
              {!draft && (
                <button
                  type="button"
                  disabled={creating || busyInvite}
                  onClick={() => void onStartSharing()}
                  className="w-full py-1.5 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                >
                  {creating ? 'Attivazione…' : 'Attiva bozza condivisa'}
                </button>
              )}
            </div>
          )}

          {draft && (
            <ul className="space-y-1.5 pt-1">
              {participantList.map((member) => {
                const cursor = activeCursorByEmail.get(normalizeEmailKey(member.email));
                const isSelf = normalizeEmailKey(member.email) === myEmailNorm;
                return (
                  <li
                    key={member.emailHash || member.email}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: member.color }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {member.name}
                          {isSelf ? ' (tu)' : ''}
                          {member.isOwnerRow ? ' · Autore' : ''}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {cursor ? `Attivo ${FIELD_LABELS[cursor.field]}` : member.email}
                        </div>
                      </div>
                    </div>
                    {isOwner && !member.isOwnerRow && !isSent && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveCollaborator(member.emailHash)}
                        disabled={busyInvite}
                        className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Rimuovi accesso"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Review status toggle */}
        {draft && !isSent && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Stato revisione
              </span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                  draft.reviewStatus === 'ready'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {draft.reviewStatus === 'ready' ? 'Pronta' : 'In modifica'}
              </span>
            </div>
            <button
              type="button"
              disabled={busyReview}
              onClick={() => void handleToggleReady()}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                draft.reviewStatus === 'ready'
                  ? 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {busyReview ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : draft.reviewStatus === 'ready' ? (
                <RotateCcw className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              {draft.reviewStatus === 'ready' ? 'Riapri in modifica' : 'Segna pronta per l’invio'}
            </button>
            {!isOwner && (
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                L’invio finale viene eseguito dalla casella di {draft.ownerName}.
              </p>
            )}
          </div>
        )}

        {/* Margin comments */}
        {draft && (
          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                <MessageSquarePlus className="w-3.5 h-3.5 text-orange-600" />
                <span>Commenti a margine ({unresolvedCount})</span>
              </div>
              {comments.length > unresolvedCount && (
                <button
                  type="button"
                  onClick={() => setShowResolved((v) => !v)}
                  className="text-[10px] font-semibold text-orange-600 hover:underline"
                >
                  {showResolved ? 'Solo aperti' : `Risolti (${comments.length - unresolvedCount})`}
                </button>
              )}
            </div>

            {/* New comment composer */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-2 space-y-1.5">
              {commentQuote && (
                <div className="flex items-start justify-between gap-1.5 rounded bg-orange-50 dark:bg-orange-950/30 border-l-2 border-orange-500 px-2 py-1 text-[10px] text-slate-700 dark:text-slate-300 italic">
                  <span className="line-clamp-2">“{commentQuote}”</span>
                  <button
                    type="button"
                    onClick={() => setCommentQuote('')}
                    className="text-slate-400 hover:text-slate-700 shrink-0"
                    aria-label="Rimuovi citazione"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              <textarea
                rows={2}
                value={commentBody}
                maxLength={1500}
                onChange={(e) => setCommentBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddComment();
                  }
                }}
                placeholder="Lascia una nota al collega…"
                className="w-full resize-none bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleAttachQuote}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 hover:text-orange-600 dark:text-slate-400"
                  title="Allega il testo selezionato nell’email"
                >
                  <Quote className="w-3 h-3" /> Allega selezione
                </button>
                <button
                  type="button"
                  disabled={!commentBody.trim() || busyComment}
                  onClick={() => void handleAddComment()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-semibold disabled:opacity-40"
                >
                  {busyComment ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  Commenta
                </button>
              </div>
            </div>

            {/* Comment threads */}
            {visibleComments.length === 0 ? (
              <p className="text-[11px] text-slate-400 text-center py-3">
                Nessun commento {showResolved ? '' : 'aperto'}.
              </p>
            ) : (
              <div className="space-y-2">
                {visibleComments.map((c) => {
                  const canDelete = c.authorUid === currentUserUid || isOwner;
                  return (
                    <div
                      key={c.id}
                      className={`rounded-xl border px-2.5 py-2 space-y-1 ${
                        c.resolved
                          ? 'border-slate-200/70 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/50 opacity-75'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: c.authorColor }}
                          />
                          <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate">
                            {c.authorName}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {formatCommentTime(c.createdAtMs)}
                        </span>
                      </div>
                      {c.quote && (
                        <div className="border-l-2 border-orange-400 pl-2 text-[10px] italic text-slate-500 dark:text-slate-400 line-clamp-2">
                          “{c.quote}”
                        </div>
                      )}
                      <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                        {c.body}
                      </p>
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => void handleToggleResolve(c)}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          {c.resolved ? (
                            <>
                              <RotateCcw className="w-3 h-3" /> Riapri
                            </>
                          ) : (
                            <>
                              <Check className="w-3 h-3" /> Risolvi
                            </>
                          )}
                        </button>
                        {canDelete &&
                          (confirmDeleteCommentId === c.id ? (
                            <div className="flex items-center gap-1.5 text-[10px]">
                              <button
                                type="button"
                                onClick={() => void handleDeleteComment(c.id)}
                                className="font-semibold text-red-600 hover:underline"
                              >
                                Elimina
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCommentId(null)}
                                className="text-slate-400 hover:text-slate-600"
                              >
                                Annulla
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCommentId(c.id)}
                              className="p-0.5 text-slate-400 hover:text-red-600"
                              title="Elimina commento"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
