import React from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckSquare,
  Clock,
  ExternalLink,
  FolderKanban,
  Handshake,
  History,
  Mail,
  MessageSquareWarning,
  Phone,
  RefreshCw,
  Video,
  Workflow,
  X,
} from 'lucide-react';
import type { ZenoRelationshipRecap } from '../lib/zenoRecapService';

interface ZenoRecapPanelProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  recap: ZenoRelationshipRecap | null;
  fallbackCounterparty?: {
    name: string;
    email: string;
    companyOrRole?: string;
  } | null;
  activeThreadId?: string | null;
  variant?: 'docked' | 'overlay';
  onClose: () => void;
  onRefresh: () => void;
  onOpenThread: (threadId: string) => void;
  onOpenLifecycleCase?: (caseId: string) => void;
}

export const ZenoRecapPanel: React.FC<ZenoRecapPanelProps> = ({
  open,
  loading,
  error,
  recap,
  fallbackCounterparty,
  activeThreadId,
  variant = 'docked',
  onClose,
  onRefresh,
  onOpenThread,
  onOpenLifecycleCase,
}) => {
  if (!open) return null;

  const displayName =
    recap?.counterpartyName || fallbackCounterparty?.name || 'Interlocutore';
  const displayEmail =
    recap?.counterpartyEmail || fallbackCounterparty?.email || '';
  const displayRole =
    recap?.companyOrRole || fallbackCounterparty?.companyOrRole;

  const panelBody = (
    <aside
      aria-label="Zeno recap — Memoria relazionale"
      className={
        variant === 'docked'
          ? 'fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-[400px] flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 xl:static xl:z-auto xl:w-[370px] xl:max-w-none xl:shrink-0 xl:shadow-none 2xl:w-[400px]'
          : 'fixed inset-y-0 right-0 z-[75] flex h-full w-full max-w-[400px] flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900'
      }
    >
      {/* Header */}
      <div className="shrink-0 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <History className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white">
              Zeno recap
            </span>
            {recap && !loading && (
              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                {new Date(recap.generatedAtMs).toLocaleTimeString('it-IT', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Aggiorna memoria relazionale con i dati più recenti"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              Aggiorna
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Chiudi Zeno recap"
              aria-label="Chiudi Zeno recap"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Counterparty Identity */}
        <div className="mt-2.5 flex items-start justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800/80">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
              {displayName}
            </p>
            {displayEmail && (
              <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {displayEmail}
              </p>
            )}
            {displayRole && (
              <p className="mt-0.5 truncate text-[11px] text-slate-600 dark:text-slate-300">
                {displayRole}
              </p>
            )}
          </div>
          {recap?.phone && (
            <a
              href={`tel:${recap.phone}`}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 tabular-nums hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Chiama contatto"
            >
              <Phone className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
              {recap.phone}
            </a>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {loading && !recap ? (
          <div className="space-y-4">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Raccolgo storico email, offerte, impegni, progetti e calendario per{' '}
              <span className="font-semibold text-slate-900 dark:text-white">{displayName}</span>…
            </p>
            <div className="space-y-2">
              <div className="h-3 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-14 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/80" />
            </div>
            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="h-3 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/80" />
              <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/80" />
            </div>
            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="h-3 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/80" />
            </div>
          </div>
        ) : error && !recap ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 dark:border-rose-900/60 dark:bg-rose-950/30">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                  Impossibile generare il recap
                </p>
                <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  Riprova
                </button>
              </div>
            </div>
          </div>
        ) : recap ? (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
            {error && (
              <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                Aggiornamento non riuscito: {error}
              </div>
            )}

            {loading && (
              <div className="pb-3 text-[11px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                Aggiornamento memoria in corso…
              </div>
            )}

            {/* 1. Sintesi Relazione */}
            <section className="pb-3.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Quadro della relazione
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {recap.summary}
              </p>
            </section>

            {/* 2. Progetti, Lifecycle & Follow-up attivi */}
            {(recap.relatedCases.length > 0 || recap.relatedFollowUps.length > 0) && (
              <section className="py-3.5">
                <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <FolderKanban className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Progetti, Lifecycle e Attesi
                </h3>
                <div className="mt-2 space-y-1.5">
                  {recap.relatedCases.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onOpenLifecycleCase?.(c.id)}
                      className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-left transition-colors hover:border-[#0F6CBD]/40 hover:bg-slate-50 dark:border-slate-800 dark:hover:border-[#479EF5]/40 dark:hover:bg-slate-800/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {c.recordKind === 'project' ? (
                            <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                          ) : (
                            <Workflow className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                          )}
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                            {c.title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                          <span
                            className={
                              c.isClosed
                                ? 'font-medium text-emerald-700 dark:text-emerald-400'
                                : 'font-medium text-[#0F6CBD] dark:text-[#479EF5]'
                            }
                          >
                            {c.statusLabel}
                          </span>
                          {c.ref && (
                            <span className="font-mono text-[10px] text-slate-500">
                              {c.ref}
                            </span>
                          )}
                          {c.value && (
                            <span className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums dark:text-slate-100">
                              {c.value}
                            </span>
                          )}
                        </div>
                      </div>
                      <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </button>
                  ))}

                  {recap.relatedFollowUps.map((fu) => {
                    const overdue = fu.dueAtMs < Date.now();
                    return (
                      <button
                        key={fu.id}
                        type="button"
                        onClick={() => onOpenThread(fu.threadId)}
                        className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-left transition-colors hover:border-[#0F6CBD]/40 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <Clock
                              className={`h-3.5 w-3.5 shrink-0 ${
                                overdue
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            />
                            <span className="truncate text-xs font-medium text-slate-900 dark:text-white">
                              Follow-up: {fu.subject}
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                            {overdue ? 'Scaduto il ' : 'Promemoria '}
                            {new Date(fu.dueAtMs).toLocaleDateString('it-IT', {
                              day: '2-digit',
                              month: 'short',
                            })}
                          </p>
                        </div>
                        <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 3. Offerte, cifre e argomenti recenti */}
            <section className="py-3.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Offerte e argomenti discussi
              </h3>
              {recap.recentTopicsAndOffers.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Nessuna offerta o preventivo specifico rilevato nello storico recente.
                </p>
              ) : (
                <ul className="mt-2 space-y-2.5">
                  {recap.recentTopicsAndOffers.map((item, idx) => (
                    <li key={`${item.title}-${idx}`} className="text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </span>
                        {item.dateLabel && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            {item.dateLabel}
                          </span>
                        )}
                      </div>
                      {item.detail && (
                        <p className="mt-0.5 leading-relaxed text-slate-600 dark:text-slate-300">
                          {item.detail}
                        </p>
                      )}
                      {item.threadId && item.threadId !== activeThreadId && (
                        <button
                          type="button"
                          onClick={() => onOpenThread(item.threadId!)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                        >
                          <Mail className="h-3 w-3" />
                          Apri email collegata
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 4. Impegni e promesse */}
            <section className="py-3.5">
              <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <Handshake className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Impegni e promesse presi
              </h3>
              {recap.commitments.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Nessun impegno formale rilevato nei messaggi recenti.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {recap.commitments.map((c, idx) => (
                    <li key={`${c.owner}-${idx}`} className="text-xs leading-relaxed">
                      <div className="flex items-start gap-2">
                        <span
                          className={`mt-0.5 shrink-0 font-mono text-[10px] font-bold uppercase ${
                            c.owner === 'noi'
                              ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                              : c.owner === 'cliente'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {c.owner === 'noi'
                            ? 'NOI'
                            : c.owner === 'cliente'
                            ? 'CONTATTO'
                            : 'ENTRAMBI'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="text-slate-800 dark:text-slate-200">{c.text}</span>
                          {c.threadId && c.threadId !== activeThreadId && (
                            <button
                              type="button"
                              onClick={() => onOpenThread(c.threadId!)}
                              className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                            >
                              Email
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 5. Questioni ancora aperte */}
            <section className="py-3.5">
              <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <MessageSquareWarning className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Questioni ancora aperte
              </h3>
              {recap.openQuestions.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Nessuna questione in sospeso rilevata.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {recap.openQuestions.map((q, idx) => (
                    <li
                      key={idx}
                      className={`border-l-2 pl-2.5 text-xs leading-relaxed ${
                        q.severity === 'alta'
                          ? 'border-rose-500 text-slate-900 dark:text-white'
                          : 'border-amber-400 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span>{q.text}</span>
                      {q.threadId && q.threadId !== activeThreadId && (
                        <button
                          type="button"
                          onClick={() => onOpenThread(q.threadId!)}
                          className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                        >
                          Vedi email
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 6. Appuntamenti futuri (Calendar) & Attività aperte (Tasks) */}
            {(recap.upcomingEvents.length > 0 || recap.relatedTasks.length > 0) && (
              <section className="py-3.5 space-y-3">
                {recap.upcomingEvents.length > 0 && (
                  <div>
                    <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <Calendar className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Appuntamenti programmati
                    </h3>
                    <div className="mt-2 space-y-1.5">
                      {recap.upcomingEvents.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-800"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white">
                                {ev.summary}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                                {ev.startStr}
                              </p>
                              {ev.location && (
                                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {ev.location}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {ev.meetLink && (
                                <a
                                  href={ev.meetLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                                  title="Partecipa su Google Meet"
                                >
                                  <Video className="h-3 w-3" />
                                  Meet
                                </a>
                              )}
                              {ev.htmlLink && (
                                <a
                                  href={ev.htmlLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                                  title="Apri in Google Calendar"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {recap.relatedTasks.length > 0 && (
                  <div>
                    <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <CheckSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Attività aperte (Tasks)
                    </h3>
                    <ul className="mt-2 space-y-1.5">
                      {recap.relatedTasks.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-baseline justify-between gap-2 text-xs text-slate-800 dark:text-slate-200"
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">
                            · {t.title}
                          </span>
                          {t.due && (
                            <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                              {new Date(t.due).toLocaleDateString('it-IT', {
                                day: '2-digit',
                                month: 'short',
                              })}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            {/* 7. Ultime comunicazioni email */}
            <section className="pt-3.5">
              <h3 className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>Ultime comunicazioni ({recap.recentThreads.length})</span>
              </h3>
              <div className="mt-2 divide-y divide-slate-100 border border-slate-200 rounded-lg dark:divide-slate-800 dark:border-slate-800">
                {recap.recentThreads.map((th) => {
                  const isCurrent = th.threadId === activeThreadId;
                  return (
                    <button
                      key={th.threadId}
                      type="button"
                      onClick={() => onOpenThread(th.threadId)}
                      className={`flex w-full flex-col gap-0.5 px-2.5 py-2 text-left transition-colors ${
                        isCurrent
                          ? 'bg-sky-50/70 dark:bg-sky-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {th.subject}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                          {th.dateMs
                            ? new Date(th.dateMs).toLocaleDateString('it-IT', {
                                day: '2-digit',
                                month: 'short',
                              })
                            : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="truncate">{th.snippet}</span>
                        <span className="shrink-0 font-mono text-[10px]">
                          {isCurrent ? 'Aperta' : th.fromSelf ? 'Inviata' : 'Ricevuta'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </aside>
  );

  return (
    <>
      <div
        className={
          variant === 'docked'
            ? 'fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-xs xl:hidden'
            : 'fixed inset-0 z-[70] bg-slate-950/40 backdrop-blur-xs'
        }
        onClick={onClose}
      />
      {panelBody}
    </>
  );
};
