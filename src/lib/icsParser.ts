export type IcsPartStat = 'ACCEPTED' | 'TENTATIVE' | 'DECLINED' | 'NEEDS-ACTION' | string;

export interface IcsAttendee {
  email: string;
  name?: string;
  partStat: IcsPartStat;
  role?: string;
}

export interface ParsedIcsEvent {
  uid: string;
  sequence: number;
  method: string; // REQUEST, CANCEL, REPLY, PUBLISH
  status?: string; // CONFIRMED, CANCELLED, TENTATIVE
  summary: string;
  description: string;
  location: string;
  startIso: string; // YYYY-MM-DD for all-day or ISO datetime
  endIso: string;
  startMs: number;
  endMs: number;
  isAllDay: boolean;
  timeZone?: string;
  organizerEmail?: string;
  organizerName?: string;
  attendees: IcsAttendee[];
  rrule?: string;
  rruleLabel?: string;
  rawText: string;
}

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const unfolded = normalized.replace(/\n[ \t]/g, '');
  return unfolded.split('\n').filter((l) => l.length > 0);
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function parseIcsPropertyLine(line: string): {
  name: string;
  params: Record<string, string>;
  value: string;
} | null {
  // Split property name+params from value on the first unquoted colon
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx === -1) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments: string[] = [];
  let current = '';
  inQuotes = false;
  for (let i = 0; i < left.length; i++) {
    const ch = left[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ';' && !inQuotes) {
      segments.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  segments.push(current);

  const name = (segments[0] || '').trim().toUpperCase();
  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i++) {
    const eq = segments[i].indexOf('=');
    if (eq > 0) {
      const k = segments[i].slice(0, eq).trim().toUpperCase();
      const v = segments[i].slice(eq + 1).trim().replace(/^"|"$/g, '');
      params[k] = v;
    }
  }

  return { name, params, value };
}

function parseIcsDurationMs(durationStr: string): number {
  const m = durationStr
    .trim()
    .match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return 60 * 60_000;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = Number(m[2] || 0);
  const days = Number(m[3] || 0);
  const hours = Number(m[4] || 0);
  const mins = Number(m[5] || 0);
  const secs = Number(m[6] || 0);
  const ms = ((((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
  return sign * (ms || 60 * 60_000);
}

function parseIcsDateValue(
  rawValue: string,
  params: Record<string, string>
): { iso: string; ms: number; isAllDay: boolean; timeZone?: string } {
  const clean = rawValue.trim();
  const valueType = (params.VALUE || '').toUpperCase();
  const tzid = params.TZID;

  // All-day YYYYMMDD
  if (valueType === 'DATE' || /^\d{8}$/.test(clean)) {
    const y = Number(clean.slice(0, 4));
    const mo = Number(clean.slice(4, 6));
    const d = Number(clean.slice(6, 8));
    const iso = `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
    const ms = new Date(y, mo - 1, d, 0, 0, 0, 0).getTime();
    return { iso, ms, isAllDay: true, timeZone: tzid };
  }

  // DateTime YYYYMMDDTHHMMSS(Z)
  const dtMatch = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (dtMatch) {
    const y = Number(dtMatch[1]);
    const mo = Number(dtMatch[2]);
    const d = Number(dtMatch[3]);
    const h = Number(dtMatch[4]);
    const mi = Number(dtMatch[5]);
    const s = Number(dtMatch[6]);
    const isUtc = Boolean(dtMatch[7]);

    if (isUtc) {
      const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
      return { iso: date.toISOString(), ms: date.getTime(), isAllDay: false, timeZone: 'UTC' };
    }

    // If TZID is specified and browser Intl supports it, compute accurate instant
    if (tzid) {
      try {
        const approxUtc = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
        const fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: tzid,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
        const parts = Object.fromEntries(fmt.formatToParts(approxUtc).map((p) => [p.type, p.value]));
        const tzAsUtc = Date.UTC(
          Number(parts.year),
          Number(parts.month) - 1,
          Number(parts.day),
          Number(parts.hour === '24' ? '0' : parts.hour),
          Number(parts.minute),
          Number(parts.second)
        );
        const offsetMs = tzAsUtc - approxUtc.getTime();
        const realMs = Date.UTC(y, mo - 1, d, h, mi, s) - offsetMs;
        return {
          iso: new Date(realMs).toISOString(),
          ms: realMs,
          isAllDay: false,
          timeZone: tzid,
        };
      } catch {
        // Fallback to local time if non-IANA TZID (e.g. "W. Europe Standard Time")
      }
    }

    const localDate = new Date(y, mo - 1, d, h, mi, s);
    return {
      iso: localDate.toISOString(),
      ms: localDate.getTime(),
      isAllDay: false,
      timeZone: tzid,
    };
  }

  const fallback = new Date(clean);
  if (!Number.isNaN(fallback.getTime())) {
    return { iso: fallback.toISOString(), ms: fallback.getTime(), isAllDay: false, timeZone: tzid };
  }

  const now = Date.now();
  return { iso: new Date(now).toISOString(), ms: now, isAllDay: false };
}

function formatRruleSummary(rrule: string): string {
  const parts = Object.fromEntries(
    rrule
      .split(';')
      .map((kv) => kv.split('='))
      .filter((pair) => pair.length === 2)
      .map(([k, v]) => [k.trim().toUpperCase(), v.trim().toUpperCase()])
  );
  const freqMap: Record<string, string> = {
    DAILY: 'Ogni giorno',
    WEEKLY: 'Ogni settimana',
    MONTHLY: 'Ogni mese',
    YEARLY: 'Ogni anno',
  };
  const base = freqMap[parts.FREQ] || 'Evento ricorrente';
  if (parts.COUNT) return `${base} (${parts.COUNT} occorrenze)`;
  return base;
}

function cleanMailto(raw: string): string {
  return raw.replace(/^mailto:/i, '').trim();
}

export function parseIcsEvents(icsText: string): ParsedIcsEvent[] {
  if (!icsText || !icsText.toUpperCase().includes('BEGIN:VEVENT')) return [];
  const lines = unfoldIcsLines(icsText);

  let calendarMethod = 'PUBLISH';
  const events: ParsedIcsEvent[] = [];

  let inEvent = false;
  let current: {
    uid: string;
    sequence: number;
    status?: string;
    summary: string;
    description: string;
    location: string;
    dtStart?: { value: string; params: Record<string, string> };
    dtEnd?: { value: string; params: Record<string, string> };
    duration?: string;
    organizerEmail?: string;
    organizerName?: string;
    attendees: IcsAttendee[];
    rrule?: string;
  } | null = null;

  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      current = {
        uid: '',
        sequence: 0,
        summary: '',
        description: '',
        location: '',
        attendees: [],
      };
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (inEvent && current && current.dtStart) {
        const start = parseIcsDateValue(current.dtStart.value, current.dtStart.params);
        let end: { iso: string; ms: number; isAllDay: boolean; timeZone?: string };
        if (current.dtEnd) {
          end = parseIcsDateValue(current.dtEnd.value, current.dtEnd.params);
        } else {
          const durMs = current.duration
            ? parseIcsDurationMs(current.duration)
            : start.isAllDay
            ? 24 * 60 * 60_000
            : 60 * 60_000;
          const endMs = start.ms + durMs;
          end = {
            iso: start.isAllDay
              ? new Date(endMs).toISOString().slice(0, 10)
              : new Date(endMs).toISOString(),
            ms: endMs,
            isAllDay: start.isAllDay,
            timeZone: start.timeZone,
          };
        }

        events.push({
          uid: current.uid || `ics-${start.ms}`,
          sequence: current.sequence,
          method: calendarMethod,
          status: current.status,
          summary: current.summary || 'Invito a evento',
          description: current.description,
          location: current.location,
          startIso: start.iso,
          endIso: end.iso,
          startMs: start.ms,
          endMs: end.ms,
          isAllDay: start.isAllDay,
          timeZone: start.timeZone,
          organizerEmail: current.organizerEmail,
          organizerName: current.organizerName,
          attendees: current.attendees,
          rrule: current.rrule,
          rruleLabel: current.rrule ? formatRruleSummary(current.rrule) : undefined,
          rawText: icsText,
        });
      }
      inEvent = false;
      current = null;
      continue;
    }

    const parsed = parseIcsPropertyLine(line);
    if (!parsed) continue;

    if (!inEvent) {
      if (parsed.name === 'METHOD') {
        calendarMethod = parsed.value.trim().toUpperCase();
      }
      continue;
    }

    if (!current) continue;
    switch (parsed.name) {
      case 'UID':
        current.uid = parsed.value.trim();
        break;
      case 'SEQUENCE':
        current.sequence = Number(parsed.value.trim()) || 0;
        break;
      case 'STATUS':
        current.status = parsed.value.trim().toUpperCase();
        break;
      case 'SUMMARY':
        current.summary = unescapeIcsText(parsed.value);
        break;
      case 'DESCRIPTION':
        current.description = unescapeIcsText(parsed.value);
        break;
      case 'LOCATION':
        current.location = unescapeIcsText(parsed.value);
        break;
      case 'DTSTART':
        current.dtStart = { value: parsed.value, params: parsed.params };
        break;
      case 'DTEND':
        current.dtEnd = { value: parsed.value, params: parsed.params };
        break;
      case 'DURATION':
        current.duration = parsed.value.trim();
        break;
      case 'RRULE':
        current.rrule = parsed.value.trim();
        break;
      case 'ORGANIZER':
        current.organizerEmail = cleanMailto(parsed.value);
        if (parsed.params.CN) current.organizerName = unescapeIcsText(parsed.params.CN);
        break;
      case 'ATTENDEE': {
        const email = cleanMailto(parsed.value);
        if (email) {
          current.attendees.push({
            email,
            name: parsed.params.CN ? unescapeIcsText(parsed.params.CN) : undefined,
            partStat: (parsed.params.PARTSTAT || 'NEEDS-ACTION').toUpperCase(),
            role: parsed.params.ROLE,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  return events;
}

export function findUserAttendeePartstat(
  event: ParsedIcsEvent,
  userEmail: string
): 'accepted' | 'tentative' | 'declined' | 'needsAction' {
  const cleanSelf = userEmail.trim().toLowerCase();
  const match = event.attendees.find((a) => a.email.toLowerCase() === cleanSelf);
  const stat = match?.partStat?.toUpperCase() || '';
  if (stat === 'ACCEPTED') return 'accepted';
  if (stat === 'TENTATIVE') return 'tentative';
  if (stat === 'DECLINED') return 'declined';
  return 'needsAction';
}

function toIcsUtcStamp(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export function buildIcsReplyString(
  event: ParsedIcsEvent,
  responderEmail: string,
  responderName: string,
  status: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED'
): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Zeno Mail//Workspace Calendar//IT',
    'VERSION:2.0',
    'METHOD:REPLY',
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `SEQUENCE:${event.sequence}`,
    `DTSTAMP:${toIcsUtcStamp(Date.now())}`,
  ];

  if (event.isAllDay) {
    lines.push(`DTSTART;VALUE=DATE:${event.startIso.replace(/-/g, '').slice(0, 8)}`);
    lines.push(`DTEND;VALUE=DATE:${event.endIso.replace(/-/g, '').slice(0, 8)}`);
  } else {
    lines.push(`DTSTART:${toIcsUtcStamp(event.startMs)}`);
    lines.push(`DTEND:${toIcsUtcStamp(event.endMs)}`);
  }

  if (event.organizerEmail) {
    const cn = event.organizerName ? `;CN="${event.organizerName.replace(/"/g, '')}"` : '';
    lines.push(`ORGANIZER${cn}:mailto:${event.organizerEmail}`);
  }

  const selfCn = responderName ? `;CN="${responderName.replace(/"/g, '')}"` : '';
  lines.push(`ATTENDEE;PARTSTAT=${status}${selfCn}:mailto:${responderEmail}`);
  lines.push(`SUMMARY:${escapeIcsText(event.summary)}`);
  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');

  return lines.join('\r\n');
}
