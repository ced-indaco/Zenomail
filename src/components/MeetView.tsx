import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Mail,
  Plus,
  RefreshCw,
  Video,
} from 'lucide-react';
import {
  createMeetSpace,
  listEvents,
  listMeetConferenceRecords,
  MeetConferenceRecord,
  MeetSpace,
  WorkspaceEvent,
} from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { ConfirmDialog } from './ConfirmDialog';

interface MeetViewProps {
  token: string;
  onShareMeetByEmail: (meetUri: string, code: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const MeetView: React.FC<MeetViewProps> = ({
  token,
  onShareMeetByEmail,
  onAuthExpired,
  onNotify,
}) => {
  const [createdSpace, setCreatedSpace] = useState<MeetSpace | null>(null);
  const [upcomingMeetEvents, setUpcomingMeetEvents] = useState<WorkspaceEvent[]>([]);
  const [records, setRecords] = useState<MeetConferenceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmCreate, setConfirmCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadMeetData = useCallback(async () => {
    setLoading(true);
    try {
      const now = new Date();
      const nextWeek = new Date();
      nextWeek.setDate(now.getDate() + 14);

      const [evs, recs] = await Promise.all([
        listEvents(token, 'primary', now.toISOString(), nextWeek.toISOString()).catch(() => []),
        listMeetConferenceRecords(token),
      ]);
      setUpcomingMeetEvents(evs.filter((e) => Boolean(e.hangoutLink)));
      setRecords(recs);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      setLoading(false);
    }
  }, [token, onAuthExpired]);

  useEffect(() => {
    loadMeetData();
  }, [loadMeetData]);

  const handleConfirmCreate = async () => {
    setCreating(true);
    try {
      const space = await createMeetSpace(token);
      setCreatedSpace(space);
      setConfirmCreate(false);
      onNotify('Stanza Google Meet creata.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setConfirmCreate(false);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Errore creazione stanza Meet.', 'error');
        setConfirmCreate(false);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Google Meet — Videoconferenze
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setConfirmCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
          >
            <Plus className="h-4 w-4" />
            Nuova riunione istantanea
          </button>
          <button
            type="button"
            onClick={loadMeetData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
        </div>
      </div>

      <div className="zeno-scroll flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {/* Created Instant Meet Room */}
          {createdSpace && (
            <div className="rounded-xl border border-[#0F6CBD]/40 bg-white p-5 dark:border-[#479EF5]/40 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#0F6CBD] dark:text-[#479EF5]">
                    Stanza Google Meet pronta
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                    {createdSpace.meetingUri}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Codice riunione: <span className="font-mono">{createdSpace.meetingCode}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(createdSpace.meetingUri)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copiato' : 'Copia link'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onShareMeetByEmail(createdSpace.meetingUri, createdSpace.meetingCode)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Invia invito via email
                  </button>
                  <a
                    href={createdSpace.meetingUri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    Avvia chiamata
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* Upcoming Calendar Meetings with Google Meet */}
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Prossime riunioni in calendario con Google Meet
              </h3>
            </div>
            {upcomingMeetEvents.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nessuna riunione Google Meet pianificata nei prossimi 14 giorni.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {upcomingMeetEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {ev.summary || '(Riunione)'}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        <Calendar className="h-3.5 w-3.5" />
                        {ev.start.dateTime
                          ? new Date(ev.start.dateTime).toLocaleString('it-IT', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ev.start.date}
                      </p>
                    </div>
                    {ev.hangoutLink && (
                      <a
                        href={ev.hangoutLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                      >
                        <Video className="h-3.5 w-3.5" />
                        Partecipa
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Conference Records */}
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Registro conferenze recenti (Google Meet API)
              </h3>
            </div>
            {records.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Nessuna sessione Google Meet registrata di recente.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {records.map((rec) => (
                  <div
                    key={rec.name}
                    className="flex items-center justify-between px-5 py-3 text-xs"
                  >
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {rec.space || rec.name}
                    </span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {rec.startTime
                        ? new Date(rec.startTime).toLocaleString('it-IT')
                        : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmCreate}
        title="Creare una nuova stanza Google Meet?"
        description="Verrà generato un nuovo spazio di videoconferenza istantaneo tramite il tuo account Google Workspace."
        confirmLabel="Crea stanza Meet"
        loading={creating}
        onConfirm={handleConfirmCreate}
        onCancel={() => setConfirmCreate(false)}
      />
    </div>
  );
};
