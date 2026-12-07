import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  MapPin,
  Repeat,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  downloadAttachmentStandardBase64,
  ParsedMessage,
  sendEmail,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import {
  buildIcsReplyString,
  findUserAttendeePartstat,
  ParsedIcsEvent,
  parseIcsEvents,
} from '../lib/icsParser';
import { isLikelyPhysicalLocation } from '../lib/addressExtractor';
import {
  findEventByICalUid,
  listCalendars,
  listEvents,
  syncIcsRsvpToGoogleCalendar,
  WorkspaceEvent,
} from '../lib/workspaceApis';

interface IcsInviteCardProps {
  token: string;
  message: ParsedMessage;
  userEmail: string;
  userName?: string;
  onOpenMap: (address: string, title?: string) => void;
  onWorkspaceMutated?: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onIcsLocationsDetected?: (locations: string[]) => void;
}

function decodeStandardBase64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function getEventBoundsMs(ev: WorkspaceEvent): { startMs: number; endMs: number } | null {
  if (ev.start.dateTime && ev.end.dateTime) {
    const s = new Date(ev.start.dateTime).getTime();
    const e = new Date(ev.end.dateTime).getTime();
    if (!Number.isNaN(s) && !Number.isNaN(e)) return { startMs: s, endMs: e };
  }
  if (ev.start.date) {
    const [sy, sm, sd] = ev.start.date.split('-').map(Number);
    const [ey, em, ed] = (ev.end.date || ev.start.date).split('-').map(Number);
    const s = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime();
    const e = new Date(ey, em - 1, ed, 0, 0, 0, 0).getTime();
    return { startMs: s, endMs: e };
  }
  return null;
}

export const IcsInviteCard: React.FC<IcsInviteCardProps> = ({
  token,
  message,
  userEmail,
  userName,
  onOpenMap,
  onWorkspaceMutated,
  onAuthExpired,
  onNotify,
  onIcsLocationsDetected,
}) => {
  const [events, setEvents] = useState<ParsedIcsEvent[]>([]);
  const [loadingIcs, setLoadingIcs] = useState(false);

  const [dayEvents, setDayEvents] = useState<WorkspaceEvent[]>([]);
  const [loadingAgenda, setLoadingAgenda] = useState(false);
  const [showDayAgenda, setShowDayAgenda] = useState(false);

  const [rsvpStateByUid, setRsvpStateByUid] = useState<
    Record<string, 'accepted' | 'tentative' | 'declined' | 'needsAction'>
  >({});
  const [sendRsvpReply, setSendRsvpReply] = useState(true);
  const [submittingRsvp, setSubmittingRsvp] = useState<string | null>(null);

  const icsAttachments = useMemo(
    () =>
      message.attachments.filter(
        (att) =>
          att.mimeType.toLowerCase().includes('text/calendar') ||
          att.mimeType.toLowerCase().includes('application/ics') ||
          att.filename.toLowerCase().endsWith('.ics')
      ),
    [message.attachments]
  );

  const hasIcsCandidate =
    Boolean(message.icsParts && message.icsParts.length > 0) || icsAttachments.length > 0;

  useEffect(() => {
    if (!hasIcsCandidate) {
      setEvents([]);
      return;
    }

    let cancelled = false;
    const loadIcs = async () => {
      setLoadingIcs(true);
      try {
        const rawPayloads: string[] = [...(message.icsParts || [])];
        if (rawPayloads.length === 0 && icsAttachments.length > 0) {
          for (const att of icsAttachments) {
            try {
              const stdB64 = await downloadAttachmentStandardBase64(token, message.id, att);
              const text = decodeStandardBase64ToUtf8(stdB64);
              if (text.trim()) rawPayloads.push(text);
            } catch {
              // ignore unreadable attachment
            }
          }
        }
        const parsedAll: ParsedIcsEvent[] = [];
        const seenUids = new Set<string>();
        for (const payload of rawPayloads) {
          for (const ev of parseIcsEvents(payload)) {
            if (!seenUids.has(ev.uid)) {
              seenUids.add(ev.uid);
              parsedAll.push(ev);
            }
          }
        }
        if (!cancelled) {
          setEvents(parsedAll);
          const locs = parsedAll
            .map((e) => e.location)
            .filter((l) => isLikelyPhysicalLocation(l));
          if (locs.length > 0) {
            onIcsLocationsDetected?.(locs);
          }
        }
      } finally {
        if (!cancelled) setLoadingIcs(false);
      }
    };

    void loadIcs();
    return () => {
      cancelled = true;
    };
  }, [hasIcsCandidate, message.id, message.icsParts, icsAttachments, token]);

  const primaryInvite = events[0] || null;

  // Fetch user's Google Calendar events on the invite day + current RSVP status from Google Calendar
  useEffect(() => {
    if (!primaryInvite) {
      setDayEvents([]);
      return;
    }

    let cancelled = false;
    const checkCalendarContext = async () => {
      setLoadingAgenda(true);
      try {
        const d = new Date(primaryInvite.startMs);
        const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
        const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

        const [cals, existingCalEvent] = await Promise.all([
          listCalendars(token).catch(() => []),
          findEventByICalUid(token, primaryInvite.uid, 'primary').catch(() => null),
        ]);

        const visibleCals = (cals.length > 0 ? cals : [{ id: 'primary', summary: 'Principale' }])
          .filter((c) => c.selected !== false)
          .slice(0, 4);

        const perCalLists = await Promise.all(
          visibleCals.map((c) =>
            listEvents(
              token,
              c.id,
              dayStart.toISOString(),
              dayEnd.toISOString(),
              c.backgroundColor
            ).catch(() => [])
          )
        );

        if (cancelled) return;
        const merged = perCalLists
          .flat()
          .filter((ev) => ev.status !== 'cancelled')
          .sort((a, b) => {
            const ba = getEventBoundsMs(a)?.startMs || 0;
            const bb = getEventBoundsMs(b)?.startMs || 0;
            return ba - bb;
          });

        setDayEvents(merged);

        // Resolve initial RSVP state from Google Calendar event if already synced, else from .ics attendee PARTSTAT
        const selfLower = userEmail.trim().toLowerCase();
        const calSelf = existingCalEvent?.attendees?.find(
          (a) => a.self || a.email?.toLowerCase() === selfLower
        );
        const calStat = calSelf?.responseStatus as
          | 'accepted'
          | 'tentative'
          | 'declined'
          | 'needsAction'
          | undefined;
        const icsStat = findUserAttendeePartstat(primaryInvite, userEmail);
        setRsvpStateByUid((prev) => ({
          ...prev,
          [primaryInvite.uid]: calStat || icsStat,
        }));
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        }
      } finally {
        if (!cancelled) setLoadingAgenda(false);
      }
    };

    void checkCalendarContext();
    return () => {
      cancelled = true;
    };
  }, [primaryInvite?.uid, primaryInvite?.startMs, token, userEmail]);

  if (!hasIcsCandidate) return null;
  if (loadingIcs && events.length === 0) {
    return (
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs text-[#0F6CBD] dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-[#479EF5]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>Lettura invito calendario (.ics) in corso...</span>
      </div>
    );
  }
  if (!primaryInvite) return null;

  const isCancelled =
    primaryInvite.method === 'CANCEL' || primaryInvite.status === 'CANCELLED';

  const currentRsvp = rsvpStateByUid[primaryInvite.uid] || 'needsAction';

  const conflictingEvents = dayEvents.filter((ev) => {
    if (ev.iCalUID && ev.iCalUID === primaryInvite.uid) return false;
    // Skip all-day calendar reminders unless invite itself is also all-day
    if (!primaryInvite.isAllDay && ev.start.date && !ev.start.dateTime) return false;
    const bounds = getEventBoundsMs(ev);
    if (!bounds) return false;
    return bounds.startMs < primaryInvite.endMs && bounds.endMs > primaryInvite.startMs;
  });

  const otherDayEvents = dayEvents.filter(
    (ev) => !(ev.iCalUID && ev.iCalUID === primaryInvite.uid)
  );

  const formatDateWindow = (ev: ParsedIcsEvent) => {
    const startDate = new Date(ev.startMs);
    const endDate = new Date(ev.endMs);
    if (ev.isAllDay) {
      return `${startDate.toLocaleDateString('it-IT', {
        weekday: 'long',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      })} (Tutto il giorno)`;
    }
    const sameDay = startDate.toDateString() === endDate.toDateString();
    const dateLabel = startDate.toLocaleDateString('it-IT', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    const startTime = startDate.toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const endTime = endDate.toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
    if (sameDay) {
      return `${dateLabel} · ${startTime} – ${endTime}`;
    }
    return `${dateLabel} ${startTime} → ${endDate.toLocaleDateString('it-IT', {
      day: '2-digit',
      month: 'short',
    })} ${endTime}`;
  };

  const handleRsvp = async (
    ev: ParsedIcsEvent,
    responseStatus: 'accepted' | 'tentative' | 'declined'
  ) => {
    if (submittingRsvp) return;
    setSubmittingRsvp(`${ev.uid}:${responseStatus}`);
    try {
      await syncIcsRsvpToGoogleCalendar(token, {
        iCalUID: ev.uid,
        summary: ev.summary,
        description: ev.description,
        location: ev.location,
        isAllDay: ev.isAllDay,
        startIso: ev.startIso,
        endIso: ev.endIso,
        organizerEmail: ev.organizerEmail,
        organizerName: ev.organizerName,
        attendees: ev.attendees,
        userEmail,
        responseStatus,
      });

      const statusIt =
        responseStatus === 'accepted'
          ? 'Accettato'
          : responseStatus === 'tentative'
          ? 'Forse'
          : 'Rifiutato';

      const icsPartStat =
        responseStatus === 'accepted'
          ? 'ACCEPTED'
          : responseStatus === 'tentative'
          ? 'TENTATIVE'
          : 'DECLINED';

      const targetOrganizer = ev.organizerEmail || message.fromEmail;
      const canSendRsvpEmail =
        sendRsvpReply &&
        targetOrganizer &&
        targetOrganizer.includes('@') &&
        targetOrganizer.toLowerCase() !== userEmail.trim().toLowerCase();

      if (canSendRsvpEmail) {
        const replyIcs = buildIcsReplyString(
          ev,
          userEmail,
          userName || userEmail,
          icsPartStat
        );
        const replyIcsBytes = new TextEncoder().encode(replyIcs);
        let binary = '';
        for (let i = 0; i < replyIcsBytes.length; i++) {
          binary += String.fromCharCode(replyIcsBytes[i]);
        }
        const replyIcsBase64 = btoa(binary);

        await sendEmail(token, {
          to: targetOrganizer,
          subject: `${statusIt}: ${ev.summary}`,
          threadId: message.threadId,
          inReplyTo: message.messageIdHeader || undefined,
          references: message.referencesHeader || message.messageIdHeader || undefined,
          htmlBody: `<p><strong>${statusIt}:</strong> ${ev.summary}</p><p>${formatDateWindow(
            ev
          )}</p><p>Risposta inviata tramite Zeno Mail.</p>`,
          attachments: [
            {
              filename: 'invite-reply.ics',
              mimeType: 'text/calendar; method=REPLY; charset="UTF-8"',
              base64Content: replyIcsBase64,
            },
          ],
        });
      }

      setRsvpStateByUid((prev) => ({ ...prev, [ev.uid]: responseStatus }));
      onWorkspaceMutated?.();
      onNotify(
        canSendRsvpEmail
          ? `Invito "${ev.summary}": ${statusIt}. Calendario aggiornato e risposta RSVP inviata.`
          : `Invito "${ev.summary}": ${statusIt} sul tuo Google Calendar.`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile aggiornare la risposta all’invito.',
          'error'
        );
      }
    } finally {
      setSubmittingRsvp(null);
    }
  };

  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50/85 via-white to-slate-50/80 shadow-xs dark:border-sky-900/60 dark:from-sky-950/35 dark:via-slate-900 dark:to-slate-950">
      {/* Banner Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-100 bg-sky-50/70 px-4 py-2.5 dark:border-sky-900/50 dark:bg-sky-950/40">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F6CBD] text-white dark:bg-[#479EF5] dark:text-slate-950">
            <CalendarCheck2 className="h-4 w-4" />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              {isCancelled ? 'Evento annullato (.ics)' : 'Invito Calendario (.ics)'}
            </span>
            {primaryInvite.organizerEmail && (
              <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                da {primaryInvite.organizerName || primaryInvite.organizerEmail}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {currentRsvp !== 'needsAction' && !isCancelled && (
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                currentRsvp === 'accepted'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : currentRsvp === 'tentative'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                  : 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
              }`}
            >
              {currentRsvp === 'accepted'
                ? 'Hai accettato'
                : currentRsvp === 'tentative'
                ? 'Risposta: Forse'
                : 'Hai rifiutato'}
            </span>
          )}
        </div>
      </div>

      {/* Event Details + Conflict Check */}
      <div className="space-y-3 p-4">
        <div>
          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            {primaryInvite.summary}
          </h4>

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Clock className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              {formatDateWindow(primaryInvite)}
            </span>

            {primaryInvite.rruleLabel && (
              <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <Repeat className="h-3 w-3" />
                {primaryInvite.rruleLabel}
              </span>
            )}

            {primaryInvite.attendees.length > 0 && (
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Users className="h-3.5 w-3.5" />
                {primaryInvite.attendees.length} partecipanti
              </span>
            )}
          </div>

          {primaryInvite.location && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="max-w-md break-words">{primaryInvite.location}</span>
              </span>
              {isLikelyPhysicalLocation(primaryInvite.location) && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenMap(primaryInvite.location, `Luogo invito: ${primaryInvite.summary}`)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  <MapPin className="h-3 w-3" />
                  Vedi su mappa OSM
                </button>
              )}
            </div>
          )}
        </div>

        {/* Agenda Overlap / Conflict Verification */}
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            loadingAgenda
              ? 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400'
              : conflictingEvents.length > 0
              ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {loadingAgenda ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Controllo conflitti sul tuo Google Calendar...</span>
                </>
              ) : conflictingEvents.length > 0 ? (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    Attenzione: {conflictingEvents.length}{' '}
                    {conflictingEvents.length === 1
                      ? 'sovrapposizione nella tua agenda'
                      : 'sovrapposizioni nella tua agenda'}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>Nessuna sovrapposizione: fascia oraria libera in agenda</span>
                </>
              )}
            </div>

            {!loadingAgenda && otherDayEvents.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDayAgenda((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold underline hover:opacity-80"
              >
                <Calendar className="h-3 w-3" />
                {showDayAgenda
                  ? 'Nascondi agenda del giorno'
                  : `Vedi agenda del giorno (${otherDayEvents.length})`}
              </button>
            )}
          </div>

          {conflictingEvents.length > 0 && (
            <ul className="mt-1.5 space-y-1 pl-6 text-[11px]">
              {conflictingEvents.map((ev) => {
                const startLbl = ev.start.dateTime
                  ? new Date(ev.start.dateTime).toLocaleTimeString('it-IT', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Tutto il giorno';
                const endLbl = ev.end.dateTime
                  ? new Date(ev.end.dateTime).toLocaleTimeString('it-IT', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';
                return (
                  <li key={`${ev.calendarId}:${ev.id}`} className="font-medium">
                    • {ev.summary || '(Senza titolo)'} ({startLbl}
                    {endLbl ? ` – ${endLbl}` : ''})
                  </li>
                );
              })}
            </ul>
          )}

          {showDayAgenda && otherDayEvents.length > 0 && (
            <div className="mt-2 border-t border-current/15 pt-2">
              <p className="mb-1 text-[11px] font-semibold opacity-80">
                Tutti i tuoi impegni di quel giorno:
              </p>
              <div className="space-y-1 text-[11px]">
                {otherDayEvents.map((ev) => {
                  const s = ev.start.dateTime
                    ? new Date(ev.start.dateTime).toLocaleTimeString('it-IT', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Tutto il giorno';
                  const e = ev.end.dateTime
                    ? new Date(ev.end.dateTime).toLocaleTimeString('it-IT', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '';
                  return (
                    <div key={`day-${ev.calendarId}:${ev.id}`} className="flex items-center gap-2">
                      <span className="font-mono font-semibold tabular-nums">
                        {s}
                        {e ? `–${e}` : ''}
                      </span>
                      <span className="truncate">{ev.summary || '(Senza titolo)'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Outlook-style Accept / Tentative / Decline Buttons */}
        {!isCancelled && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={submittingRsvp !== null}
                onClick={() => void handleRsvp(primaryInvite, 'accepted')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  currentRsvp === 'accepted'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-600 dark:hover:text-white'
                }`}
              >
                {submittingRsvp === `${primaryInvite.uid}:accepted` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Accetta
              </button>

              <button
                type="button"
                disabled={submittingRsvp !== null}
                onClick={() => void handleRsvp(primaryInvite, 'tentative')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  currentRsvp === 'tentative'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-500 hover:text-white dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-600 dark:hover:text-white'
                }`}
              >
                {submittingRsvp === `${primaryInvite.uid}:tentative` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <HelpCircle className="h-3.5 w-3.5" />
                )}
                Forse
              </button>

              <button
                type="button"
                disabled={submittingRsvp !== null}
                onClick={() => void handleRsvp(primaryInvite, 'declined')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  currentRsvp === 'declined'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'border border-red-300 bg-red-50 text-red-800 hover:bg-red-600 hover:text-white dark:border-red-900 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-600 dark:hover:text-white'
                }`}
              >
                {submittingRsvp === `${primaryInvite.uid}:declined` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
                Rifiuta
              </button>
            </div>

            {(primaryInvite.organizerEmail || message.fromEmail) && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={sendRsvpReply}
                  onChange={(e) => setSendRsvpReply(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                />
                <Send className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>Invia risposta RSVP all’organizzatore</span>
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
