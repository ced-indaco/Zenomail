import { WorkspaceAuthError } from './gmailApi';

function isWorkspaceRateLimit(status: number, message: string): boolean {
  if (status === 429) return true;
  if (status === 403) {
    const lower = message.toLowerCase();
    return (
      lower.includes('quota') ||
      lower.includes('rate limit') ||
      lower.includes('ratelimit') ||
      lower.includes('too many requests')
    );
  }
  return false;
}

async function googleApiFetch<T>(
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const maxRetries = 2;
  let attempt = 0;

  while (true) {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });

    if (res.status === 401) {
      throw new WorkspaceAuthError();
    }

    if (!res.ok) {
      let errMsg = `Errore Google Workspace (${res.status})`;
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) errMsg = errBody.error.message;
      } catch {
        // ignore
      }
      if (attempt < maxRetries && isWorkspaceRateLimit(res.status, errMsg)) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 1200 * attempt + Math.round(Math.random() * 300)));
        continue;
      }
      if (isWorkspaceRateLimit(res.status, errMsg)) {
        throw new Error(
          'Limite temporaneo di richieste Google Workspace raggiunto. Riprova tra qualche secondo.'
        );
      }
      throw new Error(errMsg);
    }

    if (res.status === 204) return {} as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
}

// ==========================================
// GOOGLE CALENDAR API
// ==========================================

export interface WorkspaceCalendar {
  id: string;
  summary: string;
  primary?: boolean;
  selected?: boolean;
  backgroundColor?: string;
  foregroundColor?: string;
  accessRole?: string;
}

export interface CalendarEventColorOption {
  id: string;
  name: string;
  hex: string;
  googleColorId: string;
}

export const ZENO_EVENT_COLORS: CalendarEventColorOption[] = [
  { id: 'c01', name: 'Blu Zeno', hex: '#0F6CBD', googleColorId: '9' },
  { id: 'c02', name: 'Cobalto', hex: '#2563EB', googleColorId: '9' },
  { id: 'c03', name: 'Indaco', hex: '#4F46E5', googleColorId: '1' },
  { id: 'c04', name: 'Lavanda', hex: '#7986CB', googleColorId: '1' },
  { id: 'c05', name: 'Viola', hex: '#7C3AED', googleColorId: '3' },
  { id: 'c06', name: 'Uva', hex: '#8E24AA', googleColorId: '3' },
  { id: 'c07', name: 'Magenta', hex: '#C026D3', googleColorId: '3' },
  { id: 'c08', name: 'Fenicottero', hex: '#E67C73', googleColorId: '4' },
  { id: 'c09', name: 'Corallo', hex: '#F43F5E', googleColorId: '4' },
  { id: 'c10', name: 'Pomodoro', hex: '#D50000', googleColorId: '11' },
  { id: 'c11', name: 'Cremisi', hex: '#B91C1C', googleColorId: '11' },
  { id: 'c12', name: 'Mandarino', hex: '#F4511E', googleColorId: '6' },
  { id: 'c13', name: 'Arancio', hex: '#EA580C', googleColorId: '6' },
  { id: 'c14', name: 'Ambra', hex: '#D97706', googleColorId: '5' },
  { id: 'c15', name: 'Banana', hex: '#F6BF26', googleColorId: '5' },
  { id: 'c16', name: 'Lime', hex: '#65A30D', googleColorId: '2' },
  { id: 'c17', name: 'Salvia', hex: '#33B679', googleColorId: '2' },
  { id: 'c18', name: 'Basilico', hex: '#0B8043', googleColorId: '10' },
  { id: 'c19', name: 'Smeraldo', hex: '#059669', googleColorId: '10' },
  { id: 'c20', name: 'Turchese', hex: '#0D9488', googleColorId: '7' },
  { id: 'c21', name: 'Pavone', hex: '#039BE5', googleColorId: '7' },
  { id: 'c22', name: 'Ciano', hex: '#0891B2', googleColorId: '7' },
  { id: 'c23', name: 'Ardesia', hex: '#475569', googleColorId: '8' },
  { id: 'c24', name: 'Grafite', hex: '#616161', googleColorId: '8' },
];

export const GOOGLE_CALENDAR_COLOR_MAP: Record<string, string> = {
  '1': '#7986CB',
  '2': '#33B679',
  '3': '#8E24AA',
  '4': '#E67C73',
  '5': '#F6BF26',
  '6': '#F4511E',
  '7': '#039BE5',
  '8': '#616161',
  '9': '#3F51B5',
  '10': '#0B8043',
  '11': '#D50000',
};

export interface WorkspaceEvent {
  id: string;
  iCalUID?: string;
  summary?: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  hangoutLink?: string;
  htmlLink?: string;
  status?: string;
  colorId?: string;
  extendedProperties?: {
    private?: Record<string, string>;
    shared?: Record<string, string>;
  };
  organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: { email: string; displayName?: string; responseStatus?: string; self?: boolean }[];
  calendarId?: string;
  calendarColor?: string;
}

export function resolveEventAccentColor(
  ev: WorkspaceEvent,
  localOverrides?: Record<string, string>
): string {
  const custom = ev.extendedProperties?.private?.zenoColor;
  if (custom && /^#[0-9A-Fa-f]{6}$/.test(custom)) return custom;
  const overrideKey = `${ev.calendarId || 'primary'}:${ev.id}`;
  if (localOverrides?.[overrideKey]) return localOverrides[overrideKey];
  if (ev.colorId && GOOGLE_CALENDAR_COLOR_MAP[ev.colorId]) {
    return GOOGLE_CALENDAR_COLOR_MAP[ev.colorId];
  }
  return ev.calendarColor || '#0F6CBD';
}

export async function listCalendars(token: string): Promise<WorkspaceCalendar[]> {
  const res = await googleApiFetch<{ items?: WorkspaceCalendar[] }>(
    token,
    'https://www.googleapis.com/calendar/v3/users/me/calendarList'
  );
  return res.items || [];
}

export async function listEvents(
  token: string,
  calendarId: string,
  timeMin: string,
  timeMax: string,
  calendarColor?: string
): Promise<WorkspaceEvent[]> {
  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '150',
  });
  const res = await googleApiFetch<{ items?: WorkspaceEvent[] }>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`
  );
  return (res.items || []).map((ev) => ({
    ...ev,
    calendarId,
    calendarColor,
  }));
}

export interface CreateEventPayload {
  summary: string;
  description?: string;
  location?: string;
  isAllDay?: boolean;
  startDateTime: string;
  endDateTime: string;
  attendees?: string[];
  addMeetLink?: boolean;
  colorOption?: CalendarEventColorOption | null;
}

function addOneDayIsoDate(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return ymd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1));
  return d.toISOString().slice(0, 10);
}

export async function createEvent(
  token: string,
  calendarId: string,
  payload: CreateEventPayload
): Promise<WorkspaceEvent> {
  const startObj = payload.isAllDay
    ? { date: payload.startDateTime.slice(0, 10) }
    : { dateTime: new Date(payload.startDateTime).toISOString() };

  const endDateInclusive = payload.endDateTime.slice(0, 10);
  const startDateOnly = payload.startDateTime.slice(0, 10);
  const effectiveEndDate =
    endDateInclusive >= startDateOnly ? endDateInclusive : startDateOnly;

  const endObj = payload.isAllDay
    ? { date: addOneDayIsoDate(effectiveEndDate) }
    : { dateTime: new Date(payload.endDateTime).toISOString() };

  const body: Record<string, unknown> = {
    summary: payload.summary,
    description: payload.description || '',
    location: payload.location || '',
    start: startObj,
    end: endObj,
    attendees: (payload.attendees || [])
      .filter((e) => e.trim())
      .map((email) => ({ email: email.trim() })),
  };

  if (payload.colorOption) {
    body.colorId = payload.colorOption.googleColorId;
    body.extendedProperties = {
      private: {
        zenoColor: payload.colorOption.hex,
      },
    };
  }

  if (payload.addMeetLink) {
    body.conferenceData = {
      createRequest: {
        requestId: `zeno-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  const query = payload.addMeetLink ? '?conferenceDataVersion=1' : '';
  return googleApiFetch<WorkspaceEvent>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${query}`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export interface UpdateEventPayload {
  summary: string;
  description?: string;
  location?: string;
  isAllDay?: boolean;
  startDateTime: string;
  endDateTime: string;
  attendees?: string[];
  addMeetLink?: boolean;
  alreadyHasMeetLink?: boolean;
  colorOption?: CalendarEventColorOption | null;
  existingPrivateProps?: Record<string, string>;
}

export async function updateEvent(
  token: string,
  calendarId: string,
  eventId: string,
  payload: UpdateEventPayload
): Promise<WorkspaceEvent> {
  const startDateOnly = payload.startDateTime.slice(0, 10);
  const endDateInclusive = payload.endDateTime.slice(0, 10);
  const effectiveEndDate =
    endDateInclusive >= startDateOnly ? endDateInclusive : startDateOnly;

  const startObj = payload.isAllDay
    ? { date: startDateOnly, dateTime: null }
    : { dateTime: new Date(payload.startDateTime).toISOString(), date: null };

  const endObj = payload.isAllDay
    ? { date: addOneDayIsoDate(effectiveEndDate), dateTime: null }
    : { dateTime: new Date(payload.endDateTime).toISOString(), date: null };

  const body: Record<string, unknown> = {
    summary: payload.summary,
    description: payload.description ?? '',
    location: payload.location ?? '',
    start: startObj,
    end: endObj,
    attendees: (payload.attendees || [])
      .filter((e) => e.trim())
      .map((email) => ({ email: email.trim() })),
  };

  if (payload.colorOption !== undefined) {
    const nextPrivate: Record<string, string | null> = {
      ...(payload.existingPrivateProps || {}),
      zenoColor: payload.colorOption ? payload.colorOption.hex : null,
    };
    body.colorId = payload.colorOption ? payload.colorOption.googleColorId : null;
    body.extendedProperties = {
      private: nextPrivate,
    };
  }

  const shouldCreateMeet = Boolean(payload.addMeetLink && !payload.alreadyHasMeetLink);
  if (shouldCreateMeet) {
    body.conferenceData = {
      createRequest: {
        requestId: `zeno-upd-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  const query = shouldCreateMeet ? '?conferenceDataVersion=1' : '';
  return googleApiFetch<WorkspaceEvent>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}${query}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function findEventByICalUid(
  token: string,
  iCalUID: string,
  calendarId = 'primary'
): Promise<WorkspaceEvent | null> {
  if (!iCalUID.trim()) return null;
  const params = new URLSearchParams({
    iCalUID: iCalUID.trim(),
    maxResults: '5',
    showDeleted: 'false',
  });
  const res = await googleApiFetch<{ items?: WorkspaceEvent[] }>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendarId
    )}/events?${params.toString()}`
  );
  const items = res.items || [];
  return items[0] ? { ...items[0], calendarId } : null;
}

export async function syncIcsRsvpToGoogleCalendar(
  token: string,
  payload: {
    iCalUID: string;
    summary: string;
    description?: string;
    location?: string;
    isAllDay: boolean;
    startIso: string;
    endIso: string;
    organizerEmail?: string;
    organizerName?: string;
    attendees?: { email: string; name?: string; partStat?: string }[];
    userEmail: string;
    responseStatus: 'accepted' | 'tentative' | 'declined';
  }
): Promise<WorkspaceEvent | null> {
  const existing = await findEventByICalUid(token, payload.iCalUID, 'primary').catch(() => null);
  const selfLower = payload.userEmail.trim().toLowerCase();

  const buildAttendees = (
    base: Array<{ email: string; displayName?: string; responseStatus?: string }> = []
  ) => {
    const map = new Map<string, { email: string; displayName?: string; responseStatus?: string }>();
    for (const a of base) {
      if (a.email) {
        map.set(a.email.toLowerCase(), {
          email: a.email,
          ...(a.displayName ? { displayName: a.displayName } : {}),
          ...(a.responseStatus ? { responseStatus: a.responseStatus } : {}),
        });
      }
    }
    const existingSelf = map.get(selfLower);
    map.set(selfLower, {
      email: payload.userEmail.trim(),
      ...(existingSelf?.displayName ? { displayName: existingSelf.displayName } : {}),
      responseStatus: payload.responseStatus,
    });
    return Array.from(map.values());
  };

  if (existing) {
    const mergedAttendees = buildAttendees(existing.attendees || []);
    return googleApiFetch<WorkspaceEvent>(
      token,
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
        existing.id
      )}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          attendees: mergedAttendees,
        }),
      }
    );
  }

  // If declining an external invite that isn't even on Calendar yet, do not clutter the calendar
  if (payload.responseStatus === 'declined') {
    return null;
  }

  const startObj = payload.isAllDay
    ? { date: payload.startIso.slice(0, 10) }
    : { dateTime: new Date(payload.startIso).toISOString() };
  const endObj = payload.isAllDay
    ? { date: payload.endIso.slice(0, 10) }
    : { dateTime: new Date(payload.endIso).toISOString() };

  const seededAttendees = buildAttendees(
    (payload.attendees || []).map((a) => ({
      email: a.email,
      displayName: a.name,
      responseStatus:
        a.partStat === 'ACCEPTED'
          ? 'accepted'
          : a.partStat === 'TENTATIVE'
          ? 'tentative'
          : a.partStat === 'DECLINED'
          ? 'declined'
          : 'needsAction',
    }))
  );

  // Try events/import with iCalUID first so future updates/cancellations stay linked
  try {
    return await googleApiFetch<WorkspaceEvent>(
      token,
      'https://www.googleapis.com/calendar/v3/calendars/primary/events/import',
      {
        method: 'POST',
        body: JSON.stringify({
          iCalUID: payload.iCalUID,
          summary: payload.summary,
          description: payload.description || '',
          location: payload.location || '',
          start: startObj,
          end: endObj,
          ...(payload.organizerEmail
            ? {
                organizer: {
                  email: payload.organizerEmail,
                  ...(payload.organizerName ? { displayName: payload.organizerName } : {}),
                },
              }
            : {}),
          attendees: seededAttendees,
        }),
      }
    );
  } catch {
    // Fallback to standard events.insert if organizer domain restrictions prevent /import
    return createEvent(token, 'primary', {
      summary: payload.summary,
      description: [
        payload.description || '',
        payload.organizerEmail ? `Organizzatore: ${payload.organizerName || payload.organizerEmail}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      location: payload.location || '',
      isAllDay: payload.isAllDay,
      startDateTime: payload.isAllDay
        ? payload.startIso.slice(0, 10)
        : new Date(payload.startIso).toISOString(),
      endDateTime: payload.isAllDay
        ? payload.endIso.slice(0, 10)
        : new Date(payload.endIso).toISOString(),
      attendees: seededAttendees.map((a) => a.email),
    });
  }
}

export async function updateEventColor(
  token: string,
  calendarId: string,
  eventId: string,
  colorOption: CalendarEventColorOption | null,
  existingPrivateProps?: Record<string, string>
): Promise<WorkspaceEvent> {
  const nextPrivate: Record<string, string | null> = {
    ...(existingPrivateProps || {}),
    zenoColor: colorOption ? colorOption.hex : null,
  };
  const body: Record<string, unknown> = {
    colorId: colorOption ? colorOption.googleColorId : null,
    extendedProperties: {
      private: nextPrivate,
    },
  };
  return googleApiFetch<WorkspaceEvent>(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function deleteEvent(
  token: string,
  calendarId: string,
  eventId: string
): Promise<void> {
  await googleApiFetch(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' }
  );
}

// ==========================================
// GOOGLE PEOPLE & DIRECTORY API
// ==========================================

export interface WorkspaceContact {
  resourceName: string;
  etag?: string;
  name: string;
  givenName?: string;
  familyName?: string;
  email: string;
  emails?: string[];
  phone?: string;
  phones?: string[];
  organization?: string;
  jobTitle?: string;
  photoUrl?: string;
  source: 'personal' | 'directory';
}

/** Returns deduplicated, trimmed email addresses (case-insensitive) preserving order (primary first). */
export function normalizeContactEmailList(
  rawEmails?: Array<string | undefined | null>,
  fallbackEmail?: string | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val?: string | null) => {
    const clean = (val || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const e of rawEmails || []) push(e);
  push(fallbackEmail);
  return out;
}

/** Returns deduplicated, trimmed phone numbers (ignoring whitespace/punctuation dupes) preserving order (primary first). */
export function normalizeContactPhoneList(
  rawPhones?: Array<string | undefined | null>,
  fallbackPhone?: string | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val?: string | null) => {
    const clean = (val || '').trim();
    if (!clean) return;
    const key = clean.replace(/[\s().-]+/g, '').toLowerCase() || clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const p of rawPhones || []) push(p);
  push(fallbackPhone);
  return out;
}

/** Backward-compatible getter: returns all unique emails for a contact with primary email first. */
export function getContactEmails(contact?: Partial<WorkspaceContact> | null): string[] {
  if (!contact) return [];
  return normalizeContactEmailList([contact.email, ...(contact.emails || [])], null);
}

/** Backward-compatible getter: returns all unique phone numbers for a contact with primary phone first. */
export function getContactPhones(contact?: Partial<WorkspaceContact> | null): string[] {
  if (!contact) return [];
  return normalizeContactPhoneList([contact.phone, ...(contact.phones || [])], null);
}

interface RawPerson {
  resourceName: string;
  etag?: string;
  names?: { displayName?: string; givenName?: string; familyName?: string }[];
  emailAddresses?: { value?: string; type?: string }[];
  phoneNumbers?: { value?: string; type?: string }[];
  organizations?: { name?: string; title?: string }[];
  photos?: { url?: string }[];
}

function mapRawPerson(p: RawPerson, source: 'personal' | 'directory'): WorkspaceContact | null {
  const emails = normalizeContactEmailList((p.emailAddresses || []).map((e) => e.value));
  const phones = normalizeContactPhoneList((p.phoneNumbers || []).map((ph) => ph.value));
  const email = emails[0] || '';
  const phone = phones[0];
  const nameObj = p.names?.[0];
  const name =
    nameObj?.displayName ||
    [nameObj?.givenName, nameObj?.familyName].filter(Boolean).join(' ') ||
    email;
  if (!name && !email) return null;
  return {
    resourceName: p.resourceName,
    etag: p.etag,
    name: name || email,
    givenName: nameObj?.givenName,
    familyName: nameObj?.familyName,
    email,
    emails,
    phone,
    phones,
    organization: p.organizations?.[0]?.name,
    jobTitle: p.organizations?.[0]?.title,
    photoUrl: p.photos?.[0]?.url,
    source,
  };
}

export async function listContacts(token: string): Promise<WorkspaceContact[]> {
  const res = await googleApiFetch<{ connections?: RawPerson[] }>(
    token,
    'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations,photos&pageSize=200&sortOrder=FIRST_NAME_ASCENDING'
  );
  return (res.connections || [])
    .map((p) => mapRawPerson(p, 'personal'))
    .filter((c): c is WorkspaceContact => c !== null);
}

export async function listDirectoryPeople(token: string, query = ''): Promise<WorkspaceContact[]> {
  const fetchWithSources = async (sourcesParam: string): Promise<WorkspaceContact[]> => {
    const collected: WorkspaceContact[] = [];
    let pageToken = '';
    for (let page = 0; page < 3; page++) {
      const base = query.trim()
        ? `https://people.googleapis.com/v1/people:searchDirectoryPeople?query=${encodeURIComponent(
            query.trim()
          )}&readMask=names,emailAddresses,phoneNumbers,organizations,photos&${sourcesParam}&pageSize=50${
            pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
          }`
        : `https://people.googleapis.com/v1/people:listDirectoryPeople?readMask=names,emailAddresses,phoneNumbers,organizations,photos&${sourcesParam}&pageSize=500${
            pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
          }`;
      const res = await googleApiFetch<{ people?: RawPerson[]; nextPageToken?: string }>(token, base);
      for (const p of res.people || []) {
        const mapped = mapRawPerson(p, 'directory');
        if (mapped) collected.push(mapped);
      }
      if (!res.nextPageToken || query.trim()) break;
      pageToken = res.nextPageToken;
    }
    return collected;
  };

  try {
    return await fetchWithSources(
      'sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE&sources=DIRECTORY_SOURCE_TYPE_DOMAIN_CONTACT'
    );
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    try {
      return await fetchWithSources('sources=DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE');
    } catch {
      // Consumer Gmail accounts or restricted domains may return 403/400 on directory API
      return [];
    }
  }
}

export interface ResolvedChatPerson {
  userResourceName: string;
  name?: string;
  email?: string;
  photoUrl?: string;
}

export async function batchGetPeopleByChatUserIds(
  token: string,
  chatUserResourceNames: string[]
): Promise<Record<string, ResolvedChatPerson>> {
  const ids = Array.from(
    new Set(
      chatUserResourceNames
        .map((u) => u.trim())
        .filter((u) => /^users\/[A-Za-z0-9._-]+$/.test(u))
    )
  );
  if (ids.length === 0) return {};

  const out: Record<string, ResolvedChatPerson> = {};
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const params = new URLSearchParams();
    for (const userRes of chunk) {
      const personId = userRes.replace(/^users\//, '');
      params.append('resourceNames', `people/${personId}`);
    }
    params.set('personFields', 'names,emailAddresses,photos');
    try {
      const res = await googleApiFetch<{
        responses?: { httpStatusCode?: number; requestedResourceName?: string; person?: RawPerson }[];
      }>(token, `https://people.googleapis.com/v1/people:batchGet?${params.toString()}`);

      for (const item of res.responses || []) {
        const person = item.person;
        if (!person) continue;
        const rawRes = person.resourceName || item.requestedResourceName || '';
        const chatUserRes = rawRes.startsWith('people/')
          ? rawRes.replace(/^people\//, 'users/')
          : rawRes;
        if (!chatUserRes) continue;
        const email = person.emailAddresses?.[0]?.value?.trim();
        const name = person.names?.[0]?.displayName?.trim();
        const photoUrl = person.photos?.[0]?.url;
        if (email || name || photoUrl) {
          out[chatUserRes] = {
            userResourceName: chatUserRes,
            name,
            email,
            photoUrl,
          };
        }
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) throw err;
      // Non-fatal fallback if domain restricts batchGet
    }
  }
  return out;
}

export interface ContactFormPayload {
  givenName: string;
  familyName: string;
  email: string;
  emails?: string[];
  phone?: string;
  phones?: string[];
  organization?: string;
  jobTitle?: string;
}

export async function createContact(
  token: string,
  payload: ContactFormPayload
): Promise<WorkspaceContact> {
  const emails = normalizeContactEmailList(payload.emails, payload.email);
  const phones = normalizeContactPhoneList(payload.phones, payload.phone);
  const primaryEmail = emails[0] || '';
  const primaryPhone = phones[0];
  const body = {
    names: [{ givenName: payload.givenName, familyName: payload.familyName }],
    emailAddresses: emails.map((value) => ({ value })),
    phoneNumbers: phones.map((value) => ({ value })),
    organizations:
      payload.organization || payload.jobTitle
        ? [{ name: payload.organization || '', title: payload.jobTitle || '' }]
        : [],
  };
  const created = await googleApiFetch<RawPerson>(
    token,
    'https://people.googleapis.com/v1/people:createContact?personFields=names,emailAddresses,phoneNumbers,organizations,photos',
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
  return (
    mapRawPerson(created, 'personal') || {
      resourceName: created.resourceName,
      etag: created.etag,
      name: `${payload.givenName} ${payload.familyName}`.trim() || primaryEmail,
      givenName: payload.givenName,
      familyName: payload.familyName,
      email: primaryEmail,
      emails,
      phone: primaryPhone,
      phones,
      organization: payload.organization,
      jobTitle: payload.jobTitle,
      source: 'personal',
    }
  );
}

export async function updateContact(
  token: string,
  resourceName: string,
  payload: ContactFormPayload,
  knownEtag?: string
): Promise<WorkspaceContact> {
  let etag = knownEtag;
  let latestPerson: RawPerson | null = null;
  try {
    const latest = await googleApiFetch<RawPerson>(
      token,
      `https://people.googleapis.com/v1/${resourceName}?personFields=names,emailAddresses,phoneNumbers,organizations,photos`
    );
    latestPerson = latest;
    if (latest.etag) etag = latest.etag;
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    if (!etag) throw err;
  }

  const emails = normalizeContactEmailList(payload.emails, payload.email);
  const phones = normalizeContactPhoneList(payload.phones, payload.phone);
  const primaryEmail = emails[0] || '';
  const primaryPhone = phones[0];

  const existingEmailType = new Map<string, string>();
  for (const e of latestPerson?.emailAddresses || []) {
    const key = (e.value || '').trim().toLowerCase();
    if (key && e.type) existingEmailType.set(key, e.type);
  }
  const existingPhoneType = new Map<string, string>();
  for (const ph of latestPerson?.phoneNumbers || []) {
    const key = (ph.value || '').trim().replace(/[\s().-]+/g, '').toLowerCase();
    if (key && ph.type) existingPhoneType.set(key, ph.type);
  }

  const body = {
    etag,
    names: [{ givenName: payload.givenName, familyName: payload.familyName }],
    emailAddresses: emails.map((value) => {
      const type = existingEmailType.get(value.toLowerCase());
      return type ? { value, type } : { value };
    }),
    phoneNumbers: phones.map((value) => {
      const key = value.replace(/[\s().-]+/g, '').toLowerCase();
      const type = existingPhoneType.get(key);
      return type ? { value, type } : { value };
    }),
    organizations:
      payload.organization || payload.jobTitle
        ? [{ name: payload.organization || '', title: payload.jobTitle || '' }]
        : [],
  };

  const updated = await googleApiFetch<RawPerson>(
    token,
    `https://people.googleapis.com/v1/${resourceName}:updateContact?updatePersonFields=names,emailAddresses,phoneNumbers,organizations&personFields=names,emailAddresses,phoneNumbers,organizations,photos`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );

  return (
    mapRawPerson(updated, 'personal') || {
      resourceName: updated.resourceName || resourceName,
      etag: updated.etag,
      name: `${payload.givenName} ${payload.familyName}`.trim() || primaryEmail,
      givenName: payload.givenName,
      familyName: payload.familyName,
      email: primaryEmail,
      emails,
      phone: primaryPhone,
      phones,
      organization: payload.organization,
      jobTitle: payload.jobTitle,
      source: 'personal',
    }
  );
}

export async function deleteContact(token: string, resourceName: string): Promise<void> {
  await googleApiFetch(
    token,
    `https://people.googleapis.com/v1/${resourceName}:deleteContact`,
    { method: 'DELETE' }
  );
}

// ==========================================
// GOOGLE TASKS API
// ==========================================

export interface WorkspaceTaskList {
  id: string;
  title: string;
  updated?: string;
}

export interface WorkspaceTask {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  updated?: string;
  parent?: string;
  position?: string;
}

export async function listTaskLists(token: string): Promise<WorkspaceTaskList[]> {
  const res = await googleApiFetch<{ items?: WorkspaceTaskList[] }>(
    token,
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists'
  );
  return res.items || [];
}

export async function createTaskList(
  token: string,
  title: string
): Promise<WorkspaceTaskList> {
  const cleanTitle = title.trim() || 'Checklist Zeno Mail';
  return googleApiFetch<WorkspaceTaskList>(
    token,
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
    {
      method: 'POST',
      body: JSON.stringify({ title: cleanTitle }),
    }
  );
}

export async function listTasks(token: string, taskListId: string): Promise<WorkspaceTask[]> {
  const res = await googleApiFetch<{ items?: WorkspaceTask[] }>(
    token,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?showCompleted=true&showHidden=true&maxResults=100`
  );
  return res.items || [];
}

function formatTaskDueRfc3339(rawDue: string): string {
  const trimmed = rawDue.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00.000Z`;
  }
  return new Date(trimmed).toISOString();
}

export async function createTask(
  token: string,
  taskListId: string,
  payload: { title: string; notes?: string; due?: string; parent?: string }
): Promise<WorkspaceTask> {
  const body: Record<string, string> = { title: payload.title };
  if (payload.notes) body.notes = payload.notes;
  if (payload.due) body.due = formatTaskDueRfc3339(payload.due);
  const query = payload.parent ? `?parent=${encodeURIComponent(payload.parent)}` : '';
  return googleApiFetch<WorkspaceTask>(
    token,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks${query}`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export interface UpdateTaskPatch {
  title?: string;
  notes?: string | null;
  status?: 'needsAction' | 'completed';
  due?: string | null;
}

export async function updateTask(
  token: string,
  taskListId: string,
  taskId: string,
  patch: UpdateTaskPatch
): Promise<WorkspaceTask> {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.notes !== undefined) body.notes = patch.notes ?? '';
  if (patch.status !== undefined) {
    body.status = patch.status;
    if (patch.status === 'needsAction') {
      body.completed = null;
    }
  }
  if (patch.due !== undefined) {
    body.due = patch.due ? formatTaskDueRfc3339(patch.due) : null;
  }

  return googleApiFetch<WorkspaceTask>(
    token,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function deleteTask(
  token: string,
  taskListId: string,
  taskId: string
): Promise<void> {
  await googleApiFetch(
    token,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'DELETE' }
  );
}

// ==========================================
// GOOGLE DRIVE API
// ==========================================

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  iconLink?: string;
  owners?: { displayName?: string; emailAddress?: string }[];
  shared?: boolean;
}

export async function listDriveFiles(
  token: string,
  query = '',
  filterType: 'all' | 'docs' | 'sheets' | 'slides' | 'pdf' | 'folders' = 'all',
  pageToken?: string,
  parentFolderId?: string
): Promise<{ files: DriveFile[]; nextPageToken?: string }> {
  const qParts: string[] = ['trashed = false'];
  if (parentFolderId && !query.trim()) {
    const escapedParent = parentFolderId.replace(/'/g, "\\'");
    qParts.push(`'${escapedParent}' in parents`);
  }
  if (query.trim()) {
    const escaped = query.trim().replace(/'/g, "\\'");
    qParts.push(`name contains '${escaped}'`);
  }
  if (filterType === 'docs') {
    qParts.push("mimeType = 'application/vnd.google-apps.document'");
  } else if (filterType === 'sheets') {
    qParts.push("mimeType = 'application/vnd.google-apps.spreadsheet'");
  } else if (filterType === 'slides') {
    qParts.push("mimeType = 'application/vnd.google-apps.presentation'");
  } else if (filterType === 'pdf') {
    qParts.push("mimeType = 'application/pdf'");
  } else if (filterType === 'folders') {
    qParts.push("mimeType = 'application/vnd.google-apps.folder'");
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '40',
    orderBy: 'folder,modifiedTime desc',
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,owners,shared)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (pageToken) params.set('pageToken', pageToken);

  const res = await googleApiFetch<{ files?: DriveFile[]; nextPageToken?: string }>(
    token,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  return {
    files: res.files || [],
    nextPageToken: res.nextPageToken,
  };
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentFolderId?: string
): Promise<DriveFile> {
  const cleanName = name.trim() || 'Nuova cartella';
  const body: Record<string, unknown> = {
    name: cleanName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentFolderId) {
    body.parents = [parentFolderId];
  }
  return googleApiFetch<DriveFile>(
    token,
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink,owners,shared&supportsAllDrives=true',
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export async function downloadDriveFileAsBlob(
  token: string,
  file: DriveFile
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const isGoogleWorkspaceDoc = file.mimeType.startsWith('application/vnd.google-apps.');
  let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;
  let outMime = file.mimeType || 'application/octet-stream';
  let outName = file.name;

  if (isGoogleWorkspaceDoc) {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=application/pdf`;
    outMime = 'application/pdf';
    if (!outName.toLowerCase().endsWith('.pdf')) outName = `${outName}.pdf`;
  }

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    throw new Error(`Impossibile scaricare "${file.name}" da Google Drive (${res.status}).`);
  }
  const blob = await res.blob();
  return { blob, filename: outName, mimeType: outMime };
}

export class DriveEditScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveEditScopeError';
  }
}

export interface InAppDriveContent {
  kind: 'html' | 'sheet' | 'text' | 'pdf' | 'image' | 'binary';
  textContent?: string;
  blob?: Blob;
  editable: boolean;
}

export async function readDriveFileInApp(
  token: string,
  file: DriveFile
): Promise<InAppDriveContent> {
  const mime = file.mimeType || '';
  if (mime === 'application/vnd.google-apps.document') {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/html`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) throw new WorkspaceAuthError();
    if (!res.ok) throw new Error(`Impossibile aprire "${file.name}" (${res.status}).`);
    return { kind: 'html', textContent: await res.text(), editable: true };
  }

  if (mime === 'application/vnd.google-apps.spreadsheet') {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) throw new WorkspaceAuthError();
    if (!res.ok) throw new Error(`Impossibile aprire "${file.name}" (${res.status}).`);
    return { kind: 'sheet', textContent: await res.text(), editable: true };
  }

  if (mime === 'application/vnd.google-apps.presentation') {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=application/pdf`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) throw new WorkspaceAuthError();
    if (!res.ok) throw new Error(`Impossibile aprire "${file.name}" (${res.status}).`);
    return { kind: 'pdf', blob: await res.blob(), editable: false };
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) throw new Error(`Impossibile aprire "${file.name}" (${res.status}).`);

  if (mime === 'application/pdf') {
    return { kind: 'pdf', blob: await res.blob(), editable: false };
  }
  if (mime.startsWith('image/')) {
    return { kind: 'image', blob: await res.blob(), editable: false };
  }
  if (
    mime === 'text/csv' ||
    file.name.toLowerCase().endsWith('.csv')
  ) {
    return { kind: 'sheet', textContent: await res.text(), editable: true };
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    /\.(txt|md|json|log|xml|html|htm)$/i.test(file.name)
  ) {
    const text = await res.text();
    const isHtml = mime === 'text/html' || /\.(html|htm)$/i.test(file.name);
    return { kind: isHtml ? 'html' : 'text', textContent: text, editable: true };
  }

  return { kind: 'binary', blob: await res.blob(), editable: false };
}

export async function createDriveDocument(
  token: string,
  opts: {
    name: string;
    kind: 'doc' | 'sheet' | 'slide' | 'text';
    content: string;
  }
): Promise<DriveFile> {
  if (opts.kind === 'slide') {
    return googleApiFetch<DriveFile>(
      token,
      'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink',
      {
        method: 'POST',
        body: JSON.stringify({
          name: opts.name,
          mimeType: 'application/vnd.google-apps.presentation',
        }),
      }
    );
  }

  const targetMime =
    opts.kind === 'doc'
      ? 'application/vnd.google-apps.document'
      : opts.kind === 'sheet'
      ? 'application/vnd.google-apps.spreadsheet'
      : 'text/plain';

  const sourceMime =
    opts.kind === 'doc'
      ? 'text/html'
      : opts.kind === 'sheet'
      ? 'text/csv'
      : 'text/plain';

  const boundary = `zeno_doc_${Date.now()}`;
  const metadata = { name: opts.name, mimeType: targetMime };
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${sourceMime}; charset=UTF-8\r\n\r\n` +
    `${opts.content}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    throw new Error(`Creazione file su Google Drive non riuscita (${res.status}).`);
  }
  return res.json() as Promise<DriveFile>;
}

export async function updateDriveDocument(
  token: string,
  file: DriveFile,
  content: string
): Promise<DriveFile> {
  const sourceMime =
    file.mimeType === 'application/vnd.google-apps.document' || file.mimeType === 'text/html'
      ? 'text/html'
      : file.mimeType === 'application/vnd.google-apps.spreadsheet' ||
        file.mimeType === 'text/csv' ||
        file.name.toLowerCase().endsWith('.csv')
      ? 'text/csv'
      : 'text/plain';

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      file.id
    )}?uploadType=media&fields=id,name,mimeType,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `${sourceMime}; charset=UTF-8`,
      },
      body: content,
    }
  );

  if (res.status === 401) throw new WorkspaceAuthError();
  if (res.status === 403) {
    throw new DriveEditScopeError(
      'Questo file preesistente è in sola lettura per Zeno (scope drive.file). Puoi salvarne una nuova copia modificata direttamente su Drive.'
    );
  }
  if (!res.ok) {
    throw new Error(`Aggiornamento file non riuscito (${res.status}).`);
  }
  return res.json() as Promise<DriveFile>;
}

export interface GoogleOfficeConversionTarget {
  mimeType:
    | 'application/vnd.google-apps.document'
    | 'application/vnd.google-apps.spreadsheet'
    | 'application/vnd.google-apps.presentation';
  label: 'Documenti Google' | 'Fogli Google' | 'Presentazioni Google';
}

/**
 * Strict whitelist for convertible Office/OpenDocument/CSV attachments.
 * Explicitly returns null for PDFs, images, audio/video, archives, and any other format.
 */
export function getOfficeGoogleConversionTarget(
  filename: string,
  mimeType?: string
): GoogleOfficeConversionTarget | null {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const name = (filename || '').trim().toLowerCase();

  if (
    mime === 'application/pdf' ||
    name.endsWith('.pdf') ||
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    /\.(png|jpe?g|gif|webp|svg|bmp|ico|heic|tiff?|mp3|wav|ogg|m4a|mp4|mov|avi|mkv|webm|zip|rar|7z|tar|gz)$/i.test(
      name
    )
  ) {
    return null;
  }

  // Documenti Google (Word / OpenDocument Text)
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.oasis.opendocument.text' ||
    /\.(docx|doc|odt)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.document', label: 'Documenti Google' };
  }

  // Fogli Google (Excel / OpenDocument Spreadsheet / CSV)
  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    /\.(xlsx|xls|ods|csv)$/i.test(name)
  ) {
    return { mimeType: 'application/vnd.google-apps.spreadsheet', label: 'Fogli Google' };
  }

  // Presentazioni Google (PowerPoint / OpenDocument Presentation)
  if (
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.oasis.opendocument.presentation' ||
    /\.(pptx|ppt|odp)$/i.test(name)
  ) {
    return {
      mimeType: 'application/vnd.google-apps.presentation',
      label: 'Presentazioni Google',
    };
  }

  return null;
}

export async function uploadFileToDrive(
  token: string,
  filename: string,
  mimeType: string,
  blob: Blob,
  parentFolderId?: string,
  options?: { targetMimeType?: string; stripExtensionOnConvert?: boolean }
): Promise<DriveFile> {
  const sourceMime = mimeType || 'application/octet-stream';
  const targetMime = options?.targetMimeType?.trim();
  const metadataName =
    targetMime && options?.stripExtensionOnConvert !== false
      ? filename.replace(/\.[^/.]+$/, '').trim() || filename
      : filename;
  const metadata: {
    name: string;
    mimeType: string;
    parents?: string[];
  } = {
    name: metadataName,
    mimeType: targetMime || sourceMime,
  };
  if (parentFolderId && parentFolderId !== 'root') {
    metadata.parents = [parentFolderId];
  }
  const boundary = `zeno_drive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}\r\n--${boundary}\r\nContent-Type: ${sourceMime}\r\n\r\n`;
  const endPart = `\r\n--${boundary}--`;

  const body = new Blob([metaPart, blob, endPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body,
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    let detail = `Salvataggio su Google Drive non riuscito (${res.status}).`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // ignore JSON parse errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<DriveFile>;
}

// ==========================================
// QUICK NOTES (STORED IN GOOGLE DRIVE JSON)
// ==========================================

export type NoteColor = 'amber' | 'sky' | 'emerald' | 'slate';
export type NoteSize = 'compact' | 'normal' | 'wide' | 'full';

export interface ZenoNote {
  id: string;
  title: string;
  content: string;
  color: NoteColor;
  pinned: boolean;
  size?: NoteSize;
  heightRows?: number;
  sharedWithEmails?: string[];
  sharedNoteId?: string;
  updatedAt: number;
}

const ZENO_NOTES_FILENAME = 'zeno-notes.json';

export async function loadZenoNotesFromDrive(
  token: string
): Promise<{ fileId: string | null; notes: ZenoNote[] }> {
  const params = new URLSearchParams({
    q: `name = '${ZENO_NOTES_FILENAME}' and trashed = false`,
    pageSize: '5',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime)',
  });
  const listRes = await googleApiFetch<{ files?: DriveFile[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  const target = listRes.files?.[0];
  if (!target) {
    return { fileId: null, notes: [] };
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(target.id)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    throw new Error(`Impossibile leggere le note da Google Drive (${res.status}).`);
  }
  try {
    const parsed = (await res.json()) as { notes?: ZenoNote[] } | ZenoNote[];
    const notes = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.notes)
      ? parsed.notes
      : [];
    return { fileId: target.id, notes };
  } catch {
    return { fileId: target.id, notes: [] };
  }
}

export async function saveZenoNotesToDrive(
  token: string,
  notes: ZenoNote[],
  existingFileId?: string | null
): Promise<string> {
  const payload = JSON.stringify({ version: 1, updatedAt: Date.now(), notes }, null, 2);

  if (existingFileId) {
    const patchRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=media&fields=id`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: payload,
      }
    );
    if (patchRes.status === 401) throw new WorkspaceAuthError();
    if (patchRes.ok) {
      const data = (await patchRes.json()) as { id: string };
      return data.id || existingFileId;
    }
    if (patchRes.status !== 403 && patchRes.status !== 404) {
      throw new Error(`Salvataggio note su Drive non riuscito (${patchRes.status}).`);
    }
  }

  const boundary = `zeno_notes_${Date.now()}`;
  const metadata = {
    name: ZENO_NOTES_FILENAME,
    mimeType: 'application/json',
  };
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${payload}\r\n` +
    `--${boundary}--`;

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (createRes.status === 401) throw new WorkspaceAuthError();
  if (!createRes.ok) {
    throw new Error(`Creazione archivio note su Drive non riuscita (${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

// ==========================================
// GOOGLE CHAT API
// ==========================================

export class ChatAppNotConfiguredError extends Error {
  consoleUrl: string;
  constructor(message: string, projectId = 'gen-lang-client-0648672829') {
    super(message);
    this.name = 'ChatAppNotConfiguredError';
    this.consoleUrl = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${projectId}`;
  }
}

export interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
  singleUserBotDm?: boolean;
  spaceThreadingState?: string;
  externalUserAllowed?: boolean;
  lastActiveTime?: string;
  resolvedDisplayName?: string;
  partnerEmail?: string;
}

export interface ChatMembership {
  name: string;
  role?: string;
  state?: 'MEMBERSHIP_STATE_UNSPECIFIED' | 'JOINED' | 'INVITED' | 'NOT_A_MEMBER';
  member?: {
    name?: string;
    displayName?: string;
    type?: string;
  };
}

export interface ChatAttachmentMeta {
  name?: string;
  contentName?: string;
  contentType?: string;
  attachmentDataRef?: {
    resourceName?: string;
    attachmentUploadToken?: string;
  };
  driveDataRef?: {
    driveFileId?: string;
  };
  thumbnailUri?: string;
  downloadUri?: string;
  source?: string;
}

export class ChatReactionScopeError extends Error {
  constructor(message = 'Permesso Google Chat Reazioni non ancora autorizzato.') {
    super(message);
    this.name = 'ChatReactionScopeError';
  }
}

export interface ChatEmoji {
  unicode?: string;
  customEmoji?: {
    uid?: string;
    name?: string;
    emojiName?: string;
  };
}

export interface ChatEmojiReactionSummary {
  emoji?: ChatEmoji;
  reactionCount?: number;
}

export interface ChatReaction {
  name: string;
  user?: {
    name?: string;
    displayName?: string;
    type?: string;
  };
  emoji?: ChatEmoji;
}

export interface ChatMessage {
  name: string;
  text?: string;
  formattedText?: string;
  createTime?: string;
  sender?: {
    name?: string;
    displayName?: string;
    type?: string;
  };
  attachment?: ChatAttachmentMeta[];
  emojiReactionSummaries?: ChatEmojiReactionSummary[];
}

export interface UploadedChatAttachment {
  contentName: string;
  contentType: string;
  attachmentDataRef: {
    attachmentUploadToken: string;
  };
}

function handleChatHttpError(status: number, errBodyText: string): never {
  let errMsg = `Errore Google Chat (${status})`;
  try {
    const errBody = JSON.parse(errBodyText);
    if (errBody?.error?.message) errMsg = errBody.error.message;
  } catch {
    // ignore
  }
  if (status === 404 && errMsg.toLowerCase().includes('chat app not found')) {
    throw new ChatAppNotConfiguredError(errMsg);
  }
  if (errMsg.toLowerCase().includes('chat app not found')) {
    throw new ChatAppNotConfiguredError(errMsg);
  }
  throw new Error(errMsg);
}

export async function listChatSpaces(token: string): Promise<ChatSpace[]> {
  for (let attempt = 0; attempt <= 2; attempt++) {
    const res = await fetch('https://chat.googleapis.com/v1/spaces?pageSize=50', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) throw new WorkspaceAuthError();
    if (res.ok) {
      const data = (await res.json()) as { spaces?: ChatSpace[] };
      return data.spaces || [];
    }
    const bodyText = await res.text();
    if (attempt < 2 && isWorkspaceRateLimit(res.status, bodyText)) {
      await new Promise((r) => setTimeout(r, 1400 * (attempt + 1)));
      continue;
    }
    handleChatHttpError(res.status, bodyText);
  }
  return [];
}

export async function listChatMembers(
  token: string,
  spaceName: string
): Promise<ChatMembership[]> {
  try {
    const all: ChatMembership[] = [];
    let pageToken = '';
    for (let page = 0; page < 4; page++) {
      const qs = new URLSearchParams({ pageSize: '100', showInvited: 'true' });
      if (pageToken) qs.set('pageToken', pageToken);
      const cleanSpaceName = spaceName.trim().replace(/^\/+/, '');
      const res = await fetch(
        `https://chat.googleapis.com/v1/${cleanSpaceName}/members?${qs.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (res.status === 401) throw new WorkspaceAuthError();
      if (!res.ok) return all;
      const data = (await res.json()) as {
        memberships?: ChatMembership[];
        nextPageToken?: string;
      };
      if (Array.isArray(data.memberships)) {
        all.push(...data.memberships);
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return all;
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    return [];
  }
}

export async function addChatSpaceMember(
  token: string,
  spaceName: string,
  email: string
): Promise<ChatMembership> {
  const cleanEmail = email.trim();
  const res = await fetch(`https://chat.googleapis.com/v1/${spaceName}/members`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      member: {
        name: `users/${cleanEmail}`,
        type: 'HUMAN',
      },
    }),
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
  return (await res.json()) as ChatMembership;
}

export async function removeChatSpaceMember(
  token: string,
  membershipName: string
): Promise<void> {
  const cleanName = membershipName.replace(/^\/+/, '');
  const res = await fetch(`https://chat.googleapis.com/v1/${cleanName}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
}

export async function findDirectMessageSpace(
  token: string,
  email: string
): Promise<ChatSpace | null> {
  const cleanEmail = email.trim();
  if (!cleanEmail) return null;
  const userResource = `users/${cleanEmail}`;
  const res = await fetch(
    `https://chat.googleapis.com/v1/spaces:findDirectMessage?name=${encodeURIComponent(
      userResource
    )}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (res.status === 404) {
    const bodyText = await res.text();
    if (bodyText.toLowerCase().includes('chat app not found')) {
      handleChatHttpError(res.status, bodyText);
    }
    return null;
  }
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
  return (await res.json()) as ChatSpace;
}

export async function setupDirectMessageSpace(
  token: string,
  email: string
): Promise<ChatSpace> {
  const cleanEmail = email.trim();
  const res = await fetch('https://chat.googleapis.com/v1/spaces:setup', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      space: {
        spaceType: 'DIRECT_MESSAGE',
        singleUserBotDm: false,
      },
      memberships: [
        {
          member: {
            name: `users/${cleanEmail}`,
            type: 'HUMAN',
          },
        },
      ],
    }),
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
  return (await res.json()) as ChatSpace;
}

export function getGoogleChatWebUrl(spaceName?: string | null): string {
  const cleanId = (spaceName || '').trim().replace(/^\/+/, '').replace(/^spaces\//, '');
  return cleanId
    ? `https://chat.google.com/#chat/space/${encodeURIComponent(cleanId)}`
    : 'https://chat.google.com/';
}

export async function setupGroupChatSpace(
  token: string,
  displayName: string,
  memberEmails: string[],
  options?: { externalUserAllowed?: boolean }
): Promise<ChatSpace> {
  const cleanEmails = Array.from(
    new Set(memberEmails.map((e) => e.trim()).filter(Boolean))
  );
  const spacePayload: Record<string, unknown> = {
    spaceType: 'SPACE',
    displayName: displayName.trim(),
  };
  if (options?.externalUserAllowed) {
    spacePayload.externalUserAllowed = true;
  }
  const res = await fetch('https://chat.googleapis.com/v1/spaces:setup', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      space: spacePayload,
      memberships: cleanEmails.map((email) => ({
        member: {
          name: `users/${email}`,
          type: 'HUMAN',
        },
      })),
    }),
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
  return (await res.json()) as ChatSpace;
}

export async function listChatMessages(
  token: string,
  spaceName: string,
  pageSize = 60
): Promise<ChatMessage[]> {
  const cleanSpaceName = spaceName.trim().replace(/^\/+/, '');
  for (let attempt = 0; attempt <= 2; attempt++) {
    const res = await fetch(
      `https://chat.googleapis.com/v1/${cleanSpaceName}/messages?pageSize=${pageSize}&orderBy=createTime desc`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (res.status === 401) throw new WorkspaceAuthError();
    if (res.ok) {
      const data = (await res.json()) as { messages?: ChatMessage[] };
      return (data.messages || []).reverse();
    }
    const bodyText = await res.text();
    if (attempt < 2 && isWorkspaceRateLimit(res.status, bodyText)) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      continue;
    }
    handleChatHttpError(res.status, bodyText);
  }
  return [];
}

const MAX_CHAT_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export async function uploadChatAttachment(
  token: string,
  spaceName: string,
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<UploadedChatAttachment> {
  const safeName = filename || 'allegato.bin';
  const safeMime = mimeType || 'application/octet-stream';
  const cleanSpaceName = spaceName.trim().replace(/^\/+/, '');

  if (blob.size === 0) {
    throw new Error(`Il file "${safeName}" è vuoto e non può essere inviato.`);
  }
  if (blob.size > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(
      `Il file "${safeName}" supera il limite di 25 MB per il caricamento in Google Chat.`
    );
  }

  const qs = new URLSearchParams({
    space: cleanSpaceName,
    filename: safeName,
    mimeType: safeMime,
  });

  let res: Response;
  try {
    res = await fetch(`/api/chat/upload-attachment?${qs.toString()}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: blob,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'errore di rete';
    throw new Error(
      `Connessione non riuscita durante il caricamento dell’allegato "${safeName}" (${detail}).`
    );
  }

  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    const rawText = await res.text();
    let serverErrMsg = '';
    try {
      const parsed = JSON.parse(rawText) as { error?: string | { message?: string } };
      if (typeof parsed?.error === 'string') {
        serverErrMsg = parsed.error;
      } else if (parsed?.error?.message) {
        serverErrMsg = parsed.error.message;
      }
    } catch {
      // ignore non-JSON body
    }
    if (res.status === 413) {
      throw new Error(
        serverErrMsg ||
          `Il file "${safeName}" supera il limite massimo consentito per Google Chat (25 MB).`
      );
    }
    if (serverErrMsg) {
      handleChatHttpError(res.status, JSON.stringify({ error: { message: serverErrMsg } }));
    }
    handleChatHttpError(res.status, rawText);
  }

  const data = (await res.json()) as {
    attachmentDataRef?: { attachmentUploadToken?: string };
    contentName?: string;
    contentType?: string;
  };
  const uploadToken = data.attachmentDataRef?.attachmentUploadToken;
  if (!uploadToken) {
    throw new Error('Risposta upload Google Chat priva di token allegato.');
  }
  return {
    contentName: data.contentName || safeName,
    contentType: data.contentType || safeMime,
    attachmentDataRef: { attachmentUploadToken: uploadToken },
  };
}

export async function fetchChatMediaBlob(
  token: string,
  resourceName: string
): Promise<Blob> {
  const cleanRes = resourceName.replace(/^\/+/, '');
  const res = await fetch(
    `https://chat.googleapis.com/v1/media/${cleanRes}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    throw new Error(`Impossibile scaricare media Google Chat (${res.status}).`);
  }
  return res.blob();
}

export async function sendChatMessage(
  token: string,
  spaceName: string,
  text: string,
  attachments?: UploadedChatAttachment[]
): Promise<ChatMessage> {
  const cleanSpaceName = spaceName.trim().replace(/^\/+/, '');
  const payload: Record<string, unknown> = {};
  if (text.trim()) {
    payload.text = text;
  }
  if (attachments && attachments.length > 0) {
    payload.attachment = attachments;
  }
  const res = await fetch(`https://chat.googleapis.com/v1/${cleanSpaceName}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    handleChatHttpError(res.status, await res.text());
  }
  return (await res.json()) as ChatMessage;
}

function isReactionScopeError(status: number, errBodyText: string): boolean {
  if (status !== 403) return false;
  const lower = errBodyText.toLowerCase();
  return (
    lower.includes('insufficient') ||
    lower.includes('scope') ||
    lower.includes('access_token_scope_insufficient') ||
    lower.includes('request had insufficient authentication scopes')
  );
}

export async function listChatMessageReactions(
  token: string,
  messageName: string
): Promise<ChatReaction[]> {
  const cleanMessageName = messageName.trim().replace(/^\/+/, '');
  if (!cleanMessageName) return [];
  const res = await fetch(
    `https://chat.googleapis.com/v1/${cleanMessageName}/reactions?pageSize=100`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    const errText = await res.text();
    if (isReactionScopeError(res.status, errText)) {
      throw new ChatReactionScopeError(
        'Autorizza il permesso Google Chat Reazioni cliccando su «Riautorizza Google Chat».'
      );
    }
    handleChatHttpError(res.status, errText);
  }
  const data = (await res.json()) as { reactions?: ChatReaction[] };
  return data.reactions || [];
}

export async function createChatReaction(
  token: string,
  messageName: string,
  unicodeEmoji: string
): Promise<ChatReaction> {
  const cleanMessageName = messageName.trim().replace(/^\/+/, '');
  const res = await fetch(`https://chat.googleapis.com/v1/${cleanMessageName}/reactions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      emoji: { unicode: unicodeEmoji },
    }),
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    const errText = await res.text();
    if (isReactionScopeError(res.status, errText)) {
      throw new ChatReactionScopeError(
        'Per aggiungere reazioni emoji devi cliccare su «Riautorizza Google Chat» e confermare il nuovo permesso.'
      );
    }
    handleChatHttpError(res.status, errText);
  }
  return (await res.json()) as ChatReaction;
}

export async function deleteChatReaction(
  token: string,
  reactionName: string
): Promise<void> {
  const cleanReactionName = reactionName.trim().replace(/^\/+/, '');
  if (!cleanReactionName) return;
  const res = await fetch(`https://chat.googleapis.com/v1/${cleanReactionName}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    const errText = await res.text();
    if (isReactionScopeError(res.status, errText)) {
      throw new ChatReactionScopeError(
        'Per rimuovere reazioni emoji devi cliccare su «Riautorizza Google Chat» e confermare il nuovo permesso.'
      );
    }
    handleChatHttpError(res.status, errText);
  }
}

// ==========================================
// GOOGLE MEET API v2
// ==========================================

export interface MeetSpace {
  name: string;
  meetingUri: string;
  meetingCode: string;
  config?: {
    accessType?: string;
  };
}

export interface MeetConferenceRecord {
  name: string;
  startTime?: string;
  endTime?: string;
  space?: string;
}

export async function createMeetSpace(token: string): Promise<MeetSpace> {
  return googleApiFetch<MeetSpace>(token, 'https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function listMeetConferenceRecords(token: string): Promise<MeetConferenceRecord[]> {
  try {
    const res = await googleApiFetch<{ conferenceRecords?: MeetConferenceRecord[] }>(
      token,
      'https://meet.googleapis.com/v2/conferenceRecords?pageSize=15'
    );
    return res.conferenceRecords || [];
  } catch {
    return [];
  }
}

// ==========================================
// GOOGLE GROUPS (CLOUD IDENTITY API)
// ==========================================

export interface WorkspaceGroupMembership {
  groupResourceName: string;
  email: string;
  displayName: string;
  description?: string;
  roles: string[];
}

export async function listMyWorkspaceGroups(
  token: string,
  userEmail: string
): Promise<{ groups: WorkspaceGroupMembership[]; apiSupported: boolean; errorMessage?: string }> {
  const cleanEmail = userEmail.trim().toLowerCase();
  if (!cleanEmail) {
    return { groups: [], apiSupported: false };
  }

  const collected: WorkspaceGroupMembership[] = [];
  let pageToken: string | undefined;

  try {
    for (let page = 0; page < 4; page++) {
      const params = new URLSearchParams({
        query: `member_key_id == '${cleanEmail}'`,
        pageSize: '100',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const res = await fetch(
        `https://cloudidentity.googleapis.com/v1/groups/-/memberships:searchDirectGroups?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (res.status === 401) {
        throw new WorkspaceAuthError();
      }
      if (!res.ok) {
        let msg = `Cloud Identity (${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson?.error?.message) msg = errJson.error.message;
        } catch {
          // ignore
        }
        return { groups: [], apiSupported: false, errorMessage: msg };
      }

      const data = (await res.json()) as {
        memberships?: Array<{
          group?: string;
          groupKey?: { id?: string };
          displayName?: string;
          description?: string;
          roles?: Array<{ name?: string }>;
        }>;
        nextPageToken?: string;
      };

      for (const item of data.memberships || []) {
        const email = (item.groupKey?.id || '').trim().toLowerCase();
        if (!email) continue;
        collected.push({
          groupResourceName: item.group || email,
          email,
          displayName: item.displayName?.trim() || email.split('@')[0],
          description: item.description?.trim(),
          roles: (item.roles || [])
            .map((r) => r.name || '')
            .filter(Boolean),
        });
      }

      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    collected.sort((a, b) => a.displayName.localeCompare(b.displayName, 'it'));
    return { groups: collected, apiSupported: true };
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    return {
      groups: [],
      apiSupported: false,
      errorMessage: err instanceof Error ? err.message : 'Cloud Identity non disponibile.',
    };
  }
}

// ==========================================
// GOOGLE SHEETS API v4
// ==========================================

export interface GoogleSpreadsheetSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  owners?: { displayName?: string; emailAddress?: string }[];
  shared?: boolean;
}

export async function listGoogleSpreadsheets(
  token: string,
  searchQuery = '',
  pageToken?: string
): Promise<{ files: GoogleSpreadsheetSummary[]; nextPageToken?: string }> {
  const res = await listDriveFiles(token, searchQuery, 'sheets', pageToken);
  return {
    files: res.files.map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(f.id)}/edit`,
      owners: f.owners,
      shared: f.shared,
    })),
    nextPageToken: res.nextPageToken,
  };
}

export async function createGoogleSpreadsheet(
  token: string,
  title: string
): Promise<GoogleSpreadsheetSummary> {
  const cleanTitle = title.trim() || `Foglio di lavoro ${new Date().toLocaleDateString('it-IT')}`;
  const res = await googleApiFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
  }>(token, 'https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: cleanTitle,
        locale: 'it_IT',
      },
    }),
  });

  return {
    id: res.spreadsheetId,
    name: res.properties?.title || cleanTitle,
    modifiedTime: new Date().toISOString(),
    webViewLink:
      res.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(res.spreadsheetId)}/edit`,
  };
}

export async function getGoogleSpreadsheetMetadata(
  token: string,
  spreadsheetId: string
): Promise<{
  id: string;
  title: string;
  spreadsheetUrl: string;
  sheetTitles: string[];
  sheets: Array<{ sheetId: number; title: string }>;
}> {
  const res = await googleApiFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title)`
  );
  const sheets = (res.sheets || [])
    .map((s) => ({
      sheetId: Number(s.properties?.sheetId ?? 0),
      title: s.properties?.title || '',
    }))
    .filter((s) => Boolean(s.title));
  return {
    id: res.spreadsheetId,
    title: res.properties?.title || 'Foglio senza titolo',
    spreadsheetUrl:
      res.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${encodeURIComponent(res.spreadsheetId)}/edit`,
    sheetTitles: sheets.map((s) => s.title),
    sheets,
  };
}

export interface SpreadsheetCellStyle {
  backgroundColor?: string;
  color?: string;
  fontWeight?: 'bold' | 'normal';
  fontStyle?: 'italic' | 'normal';
  textDecoration?: string;
  fontSize?: number;
  fontFamily?: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  wrapStrategy?: 'WRAP' | 'CLIP' | 'OVERFLOW_CELL';
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
}

export interface SpreadsheetMergeRange {
  startRow: number;
  endRow: number; // exclusive
  startCol: number;
  endCol: number; // exclusive
}

export interface SpreadsheetGridData {
  range: string;
  values: string[][];
  styles: (SpreadsheetCellStyle | null)[][];
  merges: SpreadsheetMergeRange[];
  colWidths: number[];
  rowHeights: number[];
  hasFormatting: boolean;
}

interface GoogleRgbColor {
  red?: number;
  green?: number;
  blue?: number;
}

interface SheetsBorderSpec {
  style?: string;
  color?: GoogleRgbColor;
  colorStyle?: { rgbColor?: GoogleRgbColor };
}

interface SheetsCellData {
  formattedValue?: string;
  effectiveFormat?: {
    backgroundColor?: GoogleRgbColor;
    backgroundColorStyle?: { rgbColor?: GoogleRgbColor };
    textFormat?: {
      foregroundColor?: GoogleRgbColor;
      foregroundColorStyle?: { rgbColor?: GoogleRgbColor };
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      fontSize?: number;
      fontFamily?: string;
    };
    horizontalAlignment?: string;
    verticalAlignment?: string;
    wrapStrategy?: string;
    borders?: {
      top?: SheetsBorderSpec;
      right?: SheetsBorderSpec;
      bottom?: SheetsBorderSpec;
      left?: SheetsBorderSpec;
    };
  };
}

interface SheetsGridResponse {
  spreadsheetId?: string;
  sheets?: Array<{
    properties?: { sheetId?: number; title?: string };
    merges?: Array<{
      startRowIndex?: number;
      endRowIndex?: number;
      startColumnIndex?: number;
      endColumnIndex?: number;
    }>;
    data?: Array<{
      startRow?: number;
      startColumn?: number;
      rowData?: Array<{ values?: SheetsCellData[] }>;
      columnMetadata?: Array<{ pixelSize?: number }>;
      rowMetadata?: Array<{ pixelSize?: number }>;
    }>;
  }>;
}

function googleRgbToHex(rgb?: GoogleRgbColor | null): string | null {
  if (!rgb || typeof rgb !== 'object') return null;
  if (
    typeof rgb.red !== 'number' &&
    typeof rgb.green !== 'number' &&
    typeof rgb.blue !== 'number'
  ) {
    return null;
  }
  const clamp = (v?: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    return Math.max(0, Math.min(255, Math.round(n * 255)));
  };
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(clamp(rgb.red))}${toHex(clamp(rgb.green))}${toHex(clamp(rgb.blue))}`;
}

function sanitizeWorkspaceFontFamily(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^A-Za-z0-9\s,'"-]/g, '').trim();
  return cleaned || undefined;
}

function mapSheetsBorder(border?: SheetsBorderSpec): string | undefined {
  if (!border?.style || border.style === 'NONE') return undefined;
  const color =
    googleRgbToHex(border.colorStyle?.rgbColor) ||
    googleRgbToHex(border.color) ||
    '#CBD5E1';
  switch (border.style) {
    case 'SOLID_THICK':
      return `3px solid ${color}`;
    case 'SOLID_MEDIUM':
      return `2px solid ${color}`;
    case 'DASHED':
      return `1px dashed ${color}`;
    case 'DOTTED':
      return `1px dotted ${color}`;
    case 'DOUBLE':
      return `3px double ${color}`;
    case 'SOLID':
    default:
      return `1px solid ${color}`;
  }
}

export async function getGoogleSpreadsheetValues(
  token: string,
  spreadsheetId: string,
  sheetTitle?: string
): Promise<{ range: string; values: string[][] }> {
  const safeSheet = sheetTitle
    ? `'${sheetTitle.replace(/'/g, "''")}'!A1:Z500`
    : 'A1:Z500';
  const res = await googleApiFetch<{ range?: string; values?: string[][] }>(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(safeSheet)}?valueRenderOption=FORMATTED_VALUE`
  );
  return {
    range: res.range || safeSheet,
    values: (res.values || []).map((row) => row.map((cell) => String(cell ?? ''))),
  };
}

export async function getGoogleSpreadsheetGrid(
  token: string,
  spreadsheetId: string,
  sheetTitle?: string
): Promise<SpreadsheetGridData> {
  const MAX_ROWS = 300;
  const MAX_COLS = 26;
  const safeSheet = sheetTitle
    ? `'${sheetTitle.replace(/'/g, "''")}'!A1:Z${MAX_ROWS}`
    : `A1:Z${MAX_ROWS}`;

  try {
    const fields =
      'spreadsheetId,sheets(properties(sheetId,title),merges,data(startRow,startColumn,rowData(values(formattedValue,effectiveFormat(backgroundColor,backgroundColorStyle,textFormat(foregroundColor,foregroundColorStyle,bold,italic,underline,strikethrough,fontSize,fontFamily),horizontalAlignment,verticalAlignment,wrapStrategy,borders))),columnMetadata(pixelSize),rowMetadata(pixelSize)))';
    const params = new URLSearchParams({
      includeGridData: 'true',
      ranges: safeSheet,
      fields,
    });
    const res = await googleApiFetch<SheetsGridResponse>(
      token,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}?${params.toString()}`
    );

    const sheet =
      (sheetTitle
        ? res.sheets?.find((s) => s.properties?.title === sheetTitle)
        : undefined) || res.sheets?.[0];
    const gridData = sheet?.data?.[0];
    const rawRowData = gridData?.rowData || [];

    const merges: SpreadsheetMergeRange[] = (sheet?.merges || [])
      .map((m) => ({
        startRow: Number(m.startRowIndex ?? 0),
        endRow: Number(m.endRowIndex ?? 0),
        startCol: Number(m.startColumnIndex ?? 0),
        endCol: Number(m.endColumnIndex ?? 0),
      }))
      .filter(
        (m) =>
          m.startRow >= 0 &&
          m.startCol >= 0 &&
          m.endRow > m.startRow &&
          m.endCol > m.startCol &&
          m.startRow < MAX_ROWS &&
          m.startCol < MAX_COLS &&
          (m.endRow - m.startRow > 1 || m.endCol - m.startCol > 1)
      )
      .map((m) => ({
        startRow: m.startRow,
        endRow: Math.min(m.endRow, MAX_ROWS),
        startCol: m.startCol,
        endCol: Math.min(m.endCol, MAX_COLS),
      }));

    let hasFormatting = merges.length > 0;
    let lastMeaningfulRow = -1;
    let lastMeaningfulCol = -1;

    for (const m of merges) {
      if (m.endRow - 1 > lastMeaningfulRow) lastMeaningfulRow = m.endRow - 1;
      if (m.endCol - 1 > lastMeaningfulCol) lastMeaningfulCol = m.endCol - 1;
    }

    const tempValues: string[][] = [];
    const tempStyles: (SpreadsheetCellStyle | null)[][] = [];

    for (let r = 0; r < rawRowData.length; r += 1) {
      const cells = rawRowData[r]?.values || [];
      const rowVals: string[] = [];
      const rowStyles: (SpreadsheetCellStyle | null)[] = [];

      for (let c = 0; c < cells.length; c += 1) {
        const cell = cells[c];
        const text = String(cell?.formattedValue ?? '');
        const fmt = cell?.effectiveFormat;
        let style: SpreadsheetCellStyle | null = null;
        let cellHasVisualSignal = false;

        if (fmt) {
          const bgHex =
            googleRgbToHex(fmt.backgroundColorStyle?.rgbColor) ||
            googleRgbToHex(fmt.backgroundColor);
          const fgHex =
            googleRgbToHex(fmt.textFormat?.foregroundColorStyle?.rgbColor) ||
            googleRgbToHex(fmt.textFormat?.foregroundColor);
          const borderTop = mapSheetsBorder(fmt.borders?.top);
          const borderRight = mapSheetsBorder(fmt.borders?.right);
          const borderBottom = mapSheetsBorder(fmt.borders?.bottom);
          const borderLeft = mapSheetsBorder(fmt.borders?.left);

          const isNonWhiteBg = Boolean(bgHex && bgHex.toLowerCase() !== '#ffffff');
          const isNonBlackFg = Boolean(fgHex && fgHex.toLowerCase() !== '#000000');
          const isBold = Boolean(fmt.textFormat?.bold);
          const isItalic = Boolean(fmt.textFormat?.italic);
          const isUnderline = Boolean(fmt.textFormat?.underline);
          const isStrike = Boolean(fmt.textFormat?.strikethrough);
          const alignUpper = (fmt.horizontalAlignment || '').toUpperCase();
          const textAlign: 'left' | 'center' | 'right' | undefined =
            alignUpper === 'CENTER'
              ? 'center'
              : alignUpper === 'RIGHT'
              ? 'right'
              : alignUpper === 'LEFT'
              ? 'left'
              : undefined;
          const vAlignUpper = (fmt.verticalAlignment || '').toUpperCase();
          const verticalAlign: 'top' | 'middle' | 'bottom' | undefined =
            vAlignUpper === 'TOP'
              ? 'top'
              : vAlignUpper === 'BOTTOM'
              ? 'bottom'
              : vAlignUpper === 'MIDDLE'
              ? 'middle'
              : undefined;
          const wrapUpper = (fmt.wrapStrategy || '').toUpperCase();
          const wrapStrategy: 'WRAP' | 'CLIP' | 'OVERFLOW_CELL' | undefined =
            wrapUpper === 'WRAP' || wrapUpper === 'CLIP' || wrapUpper === 'OVERFLOW_CELL'
              ? wrapUpper
              : undefined;
          const decParts: string[] = [];
          if (isUnderline) decParts.push('underline');
          if (isStrike) decParts.push('line-through');

          const fontSize =
            typeof fmt.textFormat?.fontSize === 'number' &&
            Number.isFinite(fmt.textFormat.fontSize) &&
            fmt.textFormat.fontSize > 0
              ? fmt.textFormat.fontSize
              : undefined;
          const fontFamily = sanitizeWorkspaceFontFamily(fmt.textFormat?.fontFamily);

          const hasBorder = Boolean(borderTop || borderRight || borderBottom || borderLeft);
          const hasMeaningfulStyle =
            isNonWhiteBg ||
            isNonBlackFg ||
            isBold ||
            isItalic ||
            decParts.length > 0 ||
            textAlign === 'center' ||
            textAlign === 'right' ||
            hasBorder;

          if (hasMeaningfulStyle) {
            hasFormatting = true;
          }
          if (isNonWhiteBg || hasBorder) {
            cellHasVisualSignal = true;
          }

          if (
            bgHex ||
            fgHex ||
            isBold ||
            isItalic ||
            decParts.length > 0 ||
            fontSize ||
            fontFamily ||
            textAlign ||
            verticalAlign ||
            wrapStrategy ||
            hasBorder
          ) {
            style = {
              ...(bgHex ? { backgroundColor: bgHex } : {}),
              ...(fgHex ? { color: fgHex } : {}),
              ...(isBold ? { fontWeight: 'bold' as const } : {}),
              ...(isItalic ? { fontStyle: 'italic' as const } : {}),
              ...(decParts.length > 0 ? { textDecoration: decParts.join(' ') } : {}),
              ...(fontSize ? { fontSize } : {}),
              ...(fontFamily ? { fontFamily } : {}),
              ...(textAlign ? { textAlign } : {}),
              ...(verticalAlign ? { verticalAlign } : {}),
              ...(wrapStrategy ? { wrapStrategy } : {}),
              ...(borderTop ? { borderTop } : {}),
              ...(borderRight ? { borderRight } : {}),
              ...(borderBottom ? { borderBottom } : {}),
              ...(borderLeft ? { borderLeft } : {}),
            };
          }
        }

        if (text !== '' || cellHasVisualSignal) {
          if (r > lastMeaningfulRow) lastMeaningfulRow = r;
          if (c > lastMeaningfulCol) lastMeaningfulCol = c;
        }

        rowVals.push(text);
        rowStyles.push(style);
      }

      tempValues.push(rowVals);
      tempStyles.push(rowStyles);
    }

    const rowCount = lastMeaningfulRow + 1;
    const colCount = lastMeaningfulCol + 1;
    const values =
      rowCount > 0 && colCount > 0
        ? tempValues.slice(0, rowCount).map((row) => {
            const out: string[] = [];
            for (let c = 0; c < colCount; c += 1) out.push(row[c] ?? '');
            return out;
          })
        : [];
    const styles =
      rowCount > 0 && colCount > 0
        ? tempStyles.slice(0, rowCount).map((row) => {
            const out: (SpreadsheetCellStyle | null)[] = [];
            for (let c = 0; c < colCount; c += 1) out.push(row[c] ?? null);
            return out;
          })
        : [];

    const colWidths = (gridData?.columnMetadata || [])
      .slice(0, Math.max(0, colCount))
      .map((cm) =>
        typeof cm?.pixelSize === 'number' && Number.isFinite(cm.pixelSize)
          ? Math.max(48, Math.min(480, Math.round(cm.pixelSize)))
          : 0
      );
    const rowHeights = (gridData?.rowMetadata || [])
      .slice(0, Math.max(0, rowCount))
      .map((rm) =>
        typeof rm?.pixelSize === 'number' && Number.isFinite(rm.pixelSize)
          ? Math.max(22, Math.min(240, Math.round(rm.pixelSize)))
          : 0
      );

    return {
      range: safeSheet,
      values,
      styles,
      merges,
      colWidths,
      rowHeights,
      hasFormatting,
    };
  } catch (err) {
    if (err instanceof WorkspaceAuthError) throw err;
    const fallback = await getGoogleSpreadsheetValues(token, spreadsheetId, sheetTitle);
    return {
      range: fallback.range,
      values: fallback.values,
      styles: [],
      merges: [],
      colWidths: [],
      rowHeights: [],
      hasFormatting: false,
    };
  }
}

function columnIndexToLetter(index: number): string {
  let n = Math.max(1, index);
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export async function updateGoogleSpreadsheetValues(
  token: string,
  spreadsheetId: string,
  sheetTitle: string | undefined,
  values: string[][]
): Promise<{ updatedRange: string; updatedRows: number }> {
  const rowCount = Math.max(1, values.length);
  const colCount = Math.max(
    1,
    values.reduce((max, row) => Math.max(max, row.length), 1)
  );
  const endCol = columnIndexToLetter(colCount);
  const a1Range = sheetTitle
    ? `'${sheetTitle.replace(/'/g, "''")}'!A1:${endCol}${rowCount}`
    : `A1:${endCol}${rowCount}`;
  const res = await googleApiFetch<{ updatedRange?: string; updatedRows?: number }>(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(a1Range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: a1Range,
        majorDimension: 'ROWS',
        values,
      }),
    }
  );
  return {
    updatedRange: res.updatedRange || a1Range,
    updatedRows: Number(res.updatedRows ?? rowCount),
  };
}

function parseRowNumberFromA1Range(range: string): number | null {
  const bang = range.includes('!') ? range.split('!').pop() || range : range;
  const match = bang.match(/^[A-Za-z]+(\d+)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

export async function appendGoogleSpreadsheetRow(
  token: string,
  spreadsheetId: string,
  sheetTitle: string | undefined,
  rowValues: string[]
): Promise<{ updatedRange: string; updatedRowNumber: number | null }> {
  const safeSheet = sheetTitle
    ? `'${sheetTitle.replace(/'/g, "''")}'!A1`
    : 'A1';
  const res = await googleApiFetch<{
    updates?: { updatedRange?: string };
  }>(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(safeSheet)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS&includeValuesInResponse=false`,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [rowValues],
      }),
    }
  );
  const updatedRange = res.updates?.updatedRange || safeSheet;
  return {
    updatedRange,
    updatedRowNumber: parseRowNumberFromA1Range(updatedRange),
  };
}

export async function updateGoogleSpreadsheetSingleRow(
  token: string,
  spreadsheetId: string,
  sheetTitle: string | undefined,
  rowNumber: number,
  rowValues: string[]
): Promise<{ updatedRange: string; updatedRowNumber: number }> {
  const safeRow = Math.max(1, Math.floor(rowNumber));
  const endCol = columnIndexToLetter(Math.max(1, rowValues.length));
  const a1Range = sheetTitle
    ? `'${sheetTitle.replace(/'/g, "''")}'!A${safeRow}:${endCol}${safeRow}`
    : `A${safeRow}:${endCol}${safeRow}`;
  const res = await googleApiFetch<{ updatedRange?: string }>(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(a1Range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: a1Range,
        majorDimension: 'ROWS',
        values: [rowValues],
      }),
    }
  );
  return {
    updatedRange: res.updatedRange || a1Range,
    updatedRowNumber: safeRow,
  };
}

export async function getDriveFileTitle(
  token: string,
  fileId: string
): Promise<{ name: string; mimeType?: string } | null> {
  const cleanId = fileId.trim();
  if (!/^[a-zA-Z0-9_-]{10,128}$/.test(cleanId)) return null;
  try {
    const res = await googleApiFetch<{ id?: string; name?: string; mimeType?: string }>(
      token,
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        cleanId
      )}?fields=id,name,mimeType&supportsAllDrives=true`
    );
    return res?.name ? { name: res.name, mimeType: res.mimeType } : null;
  } catch {
    return null;
  }
}

// ==========================================
// GOOGLE DOCS API v1
// ==========================================

export interface GoogleDocSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  owners?: { displayName?: string; emailAddress?: string }[];
  shared?: boolean;
}

export async function listGoogleDocs(
  token: string,
  searchQuery = '',
  pageToken?: string
): Promise<{ files: GoogleDocSummary[]; nextPageToken?: string }> {
  const res = await listDriveFiles(token, searchQuery, 'docs', pageToken);
  return {
    files: res.files.map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      webViewLink:
        f.webViewLink || `https://docs.google.com/document/d/${encodeURIComponent(f.id)}/edit`,
      owners: f.owners,
      shared: f.shared,
    })),
    nextPageToken: res.nextPageToken,
  };
}

export async function createGoogleDoc(
  token: string,
  title: string
): Promise<GoogleDocSummary> {
  const cleanTitle = title.trim() || `Documento ${new Date().toLocaleDateString('it-IT')}`;
  const res = await googleApiFetch<{
    documentId: string;
    title?: string;
  }>(token, 'https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    body: JSON.stringify({
      title: cleanTitle,
    }),
  });

  return {
    id: res.documentId,
    name: res.title || cleanTitle,
    modifiedTime: new Date().toISOString(),
    webViewLink: `https://docs.google.com/document/d/${encodeURIComponent(res.documentId)}/edit`,
  };
}

export async function createGoogleDocWithContent(
  token: string,
  title: string,
  textContent: string
): Promise<GoogleDocSummary> {
  const doc = await createGoogleDoc(token, title);
  const cleanText = textContent.replace(/\r\n/g, '\n');
  if (cleanText.trim()) {
    await googleApiFetch(
      token,
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(doc.id)}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: cleanText,
              },
            },
          ],
        }),
      }
    );
  }
  return doc;
}

export async function getGoogleDocMetadata(
  token: string,
  documentId: string
): Promise<{ id: string; title: string; documentUrl: string; revisionId?: string }> {
  const res = await googleApiFetch<{
    documentId: string;
    title?: string;
    revisionId?: string;
  }>(
    token,
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}?fields=documentId,title,revisionId`
  );
  return {
    id: res.documentId,
    title: res.title || 'Documento senza titolo',
    documentUrl: `https://docs.google.com/document/d/${encodeURIComponent(res.documentId)}/edit`,
    revisionId: res.revisionId,
  };
}

interface DocsColorContainer {
  color?: {
    rgbColor?: GoogleRgbColor;
  };
}

interface DocsDimension {
  magnitude?: number;
  unit?: string;
}

interface DocsBorderSpec {
  color?: DocsColorContainer;
  width?: DocsDimension;
  dashStyle?: string;
}

interface DocsParagraphElement {
  textRun?: {
    content?: string;
    textStyle?: {
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      fontSize?: DocsDimension;
      weightedFontFamily?: { fontFamily?: string; weight?: number };
      foregroundColor?: DocsColorContainer;
      backgroundColor?: DocsColorContainer;
      baselineOffset?: string;
      link?: { url?: string };
    };
  };
  horizontalRule?: Record<string, unknown>;
}

interface DocsParagraphStyle {
  namedStyleType?: string;
  alignment?: string;
  lineSpacing?: number;
  spaceAbove?: DocsDimension;
  spaceBelow?: DocsDimension;
  indentFirstLine?: DocsDimension;
  indentStart?: DocsDimension;
  indentEnd?: DocsDimension;
  shading?: { backgroundColor?: DocsColorContainer };
  borderTop?: DocsBorderSpec;
  borderBottom?: DocsBorderSpec;
  borderLeft?: DocsBorderSpec;
  borderRight?: DocsBorderSpec;
}

interface DocsTableCellStyle {
  backgroundColor?: DocsColorContainer;
  borderTop?: DocsBorderSpec;
  borderBottom?: DocsBorderSpec;
  borderLeft?: DocsBorderSpec;
  borderRight?: DocsBorderSpec;
  contentAlignment?: string;
  paddingTop?: DocsDimension;
  paddingBottom?: DocsDimension;
  paddingLeft?: DocsDimension;
  paddingRight?: DocsDimension;
  rowSpan?: number;
  columnSpan?: number;
}

interface DocsStructuralElement {
  startIndex?: number;
  endIndex?: number;
  paragraph?: {
    elements?: DocsParagraphElement[];
    paragraphStyle?: DocsParagraphStyle;
    bullet?: { listId?: string; nestingLevel?: number };
  };
  table?: {
    tableStyle?: {
      tableColumnProperties?: Array<{
        widthType?: string;
        width?: DocsDimension;
      }>;
    };
    tableRows?: Array<{
      tableRowStyle?: { minRowHeight?: DocsDimension };
      tableCells?: Array<{
        content?: DocsStructuralElement[];
        tableCellStyle?: DocsTableCellStyle;
      }>;
    }>;
  };
  tableOfContents?: {
    content?: DocsStructuralElement[];
  };
}

interface DocsListDefinition {
  listProperties?: {
    nestingLevels?: Array<{
      glyphType?: string;
    }>;
  };
}

interface DocsDocumentResponse {
  documentId: string;
  title?: string;
  revisionId?: string;
  documentStyle?: {
    background?: {
      color?: DocsColorContainer;
    };
  };
  lists?: Record<string, DocsListDefinition>;
  body?: {
    content?: DocsStructuralElement[];
  };
}

export interface GoogleDocContent {
  id: string;
  title: string;
  documentUrl: string;
  revisionId?: string;
  plainText: string;
  semanticHtml: string;
  endIndex: number;
  hasRichElements: boolean;
  backgroundColor?: string;
}

function escapeDocHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeDocLinkUrl(raw?: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function docsDimToPt(dim?: DocsDimension): number | null {
  if (!dim || typeof dim.magnitude !== 'number' || !Number.isFinite(dim.magnitude)) return null;
  if (dim.magnitude < 0) return null;
  if (!dim.unit || dim.unit === 'PT') return Math.round(dim.magnitude * 10) / 10;
  return null;
}

function docsBorderToCss(border?: DocsBorderSpec): string | null {
  const widthPt = docsDimToPt(border?.width);
  if (widthPt !== null && widthPt <= 0) return null;
  const color = googleRgbToHex(border?.color?.color?.rgbColor);
  if (!color && widthPt === null) return null;
  const w = Math.max(0.5, Math.min(6, widthPt ?? 1));
  const styleUpper = (border?.dashStyle || 'SOLID').toUpperCase();
  const cssStyle =
    styleUpper === 'DASH' ? 'dashed' : styleUpper === 'DOT' ? 'dotted' : 'solid';
  return `${w}pt ${cssStyle} ${color || '#CBD5E1'}`;
}

function getHexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 1;
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(parseInt(clean.slice(0, 2), 16));
  const g = toLinear(parseInt(clean.slice(2, 4), 16));
  const b = toLinear(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = getHexLuminance(hexA);
  const l2 = getHexLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function isOrderedListBullet(
  bullet: { listId?: string; nestingLevel?: number } | undefined,
  lists: Record<string, DocsListDefinition> | undefined
): boolean {
  if (!bullet?.listId || !lists) return false;
  const level = Math.max(0, bullet.nestingLevel ?? 0);
  const glyph = (lists[bullet.listId]?.listProperties?.nestingLevels?.[level]?.glyphType || '').toUpperCase();
  return (
    glyph === 'DECIMAL' ||
    glyph === 'ZERO_DECIMAL' ||
    glyph === 'UPPER_ALPHA' ||
    glyph === 'ALPHA' ||
    glyph === 'UPPER_ROMAN' ||
    glyph === 'ROMAN'
  );
}

function renderParagraphToHtmlAndText(
  paragraph: NonNullable<DocsStructuralElement['paragraph']>,
  parentBgHex: string
): { text: string; html: string; formatted: boolean } {
  const elements = paragraph.elements || [];
  const pStyle = paragraph.paragraphStyle;
  const paraBgHex = googleRgbToHex(pStyle?.shading?.backgroundColor?.color?.rgbColor);
  const effectiveParaBg = paraBgHex || parentBgHex || '#FFFFFF';

  let text = '';
  let innerHtml = '';
  let formatted = false;

  for (const el of elements) {
    if (el.horizontalRule) {
      innerHtml += '<hr style="border:0;border-top:1px solid #CBD5E1;margin:8pt 0;"/>';
      formatted = true;
      continue;
    }

    const run = el.textRun;
    if (!run?.content) continue;
    text += run.content;
    const rawVisible = run.content.replace(/\n$/, '');
    if (!rawVisible) continue;
    let piece = escapeDocHtml(rawVisible).replace(/\n/g, '<br/>');
    const style = run.textStyle;
    const spanStyles: string[] = [];

    if (style?.bold) {
      piece = `<strong>${piece}</strong>`;
      formatted = true;
    }
    if (style?.italic) {
      piece = `<em>${piece}</em>`;
      formatted = true;
    }
    if (style?.underline) {
      piece = `<u>${piece}</u>`;
      formatted = true;
    }
    if (style?.strikethrough) {
      piece = `<s>${piece}</s>`;
      formatted = true;
    }
    if (style?.baselineOffset === 'SUPERSCRIPT') {
      piece = `<sup>${piece}</sup>`;
      formatted = true;
    } else if (style?.baselineOffset === 'SUBSCRIPT') {
      piece = `<sub>${piece}</sub>`;
      formatted = true;
    }

    const runBgHex = googleRgbToHex(style?.backgroundColor?.color?.rgbColor);
    const effectiveRunBg = runBgHex || effectiveParaBg;
    if (runBgHex) {
      spanStyles.push(`background-color:${runBgHex}`);
      formatted = true;
    }

    const fgHex = googleRgbToHex(style?.foregroundColor?.color?.rgbColor);
    if (fgHex) {
      const contrast = getContrastRatio(fgHex, effectiveRunBg);
      const isLightBg = getHexLuminance(effectiveRunBg) > 0.85;
      const safeFg = contrast < 2 && isLightBg ? '#1E293B' : fgHex;
      spanStyles.push(`color:${safeFg}`);
      if (fgHex.toLowerCase() !== '#000000') formatted = true;
    }

    const fontSizePt = docsDimToPt(style?.fontSize);
    if (fontSizePt && fontSizePt >= 6 && fontSizePt <= 72) {
      spanStyles.push(`font-size:${fontSizePt}pt`);
      if (Math.abs(fontSizePt - 11) > 0.5) formatted = true;
    }

    const fontFam = sanitizeWorkspaceFontFamily(style?.weightedFontFamily?.fontFamily);
    if (fontFam) {
      spanStyles.push(`font-family:${fontFam}`);
      formatted = true;
    }

    if (spanStyles.length > 0) {
      piece = `<span style="${escapeDocHtml(spanStyles.join(';'))}">${piece}</span>`;
    }

    const safeHref = sanitizeDocLinkUrl(style?.link?.url);
    if (safeHref) {
      piece = `<a href="${escapeDocHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${piece}</a>`;
      formatted = true;
    }
    innerHtml += piece;
  }

  const named = pStyle?.namedStyleType || 'NORMAL_TEXT';
  let tag = 'p';
  if (named === 'TITLE') tag = 'h1';
  else if (named === 'SUBTITLE') tag = 'p';
  else if (named === 'HEADING_1') tag = 'h1';
  else if (named === 'HEADING_2') tag = 'h2';
  else if (named === 'HEADING_3') tag = 'h3';
  else if (named === 'HEADING_4' || named === 'HEADING_5' || named === 'HEADING_6') tag = 'h4';

  const blockStyles: string[] = [];
  const alignUpper = (pStyle?.alignment || '').toUpperCase();
  if (alignUpper === 'CENTER') {
    blockStyles.push('text-align:center');
    formatted = true;
  } else if (alignUpper === 'END') {
    blockStyles.push('text-align:right');
    formatted = true;
  } else if (alignUpper === 'JUSTIFIED') {
    blockStyles.push('text-align:justify');
    formatted = true;
  }

  if (paraBgHex) {
    blockStyles.push(`background-color:${paraBgHex}`);
    blockStyles.push('padding:2pt 4pt');
    formatted = true;
  }

  const spaceAbovePt = docsDimToPt(pStyle?.spaceAbove);
  if (spaceAbovePt !== null && spaceAbovePt <= 72) {
    blockStyles.push(`margin-top:${spaceAbovePt}pt`);
  }
  const spaceBelowPt = docsDimToPt(pStyle?.spaceBelow);
  if (spaceBelowPt !== null && spaceBelowPt <= 72) {
    blockStyles.push(`margin-bottom:${spaceBelowPt}pt`);
  }
  if (typeof pStyle?.lineSpacing === 'number' && pStyle.lineSpacing >= 80 && pStyle.lineSpacing <= 300) {
    blockStyles.push(`line-height:${(pStyle.lineSpacing / 100).toFixed(2)}`);
  }

  const indentStartPt = docsDimToPt(pStyle?.indentStart);
  if (!paragraph.bullet && indentStartPt && indentStartPt <= 180) {
    blockStyles.push(`padding-left:${indentStartPt}pt`);
    formatted = true;
  }
  const indentFirstPt = docsDimToPt(pStyle?.indentFirstLine);
  if (!paragraph.bullet && indentFirstPt && indentFirstPt <= 180) {
    blockStyles.push(`text-indent:${indentFirstPt}pt`);
    formatted = true;
  }

  const bTop = docsBorderToCss(pStyle?.borderTop);
  const bBottom = docsBorderToCss(pStyle?.borderBottom);
  const bLeft = docsBorderToCss(pStyle?.borderLeft);
  const bRight = docsBorderToCss(pStyle?.borderRight);
  if (bTop) blockStyles.push(`border-top:${bTop}`);
  if (bBottom) blockStyles.push(`border-bottom:${bBottom}`);
  if (bLeft) blockStyles.push(`border-left:${bLeft}`);
  if (bRight) blockStyles.push(`border-right:${bRight}`);
  if (bTop || bBottom || bLeft || bRight) formatted = true;

  if (tag !== 'p' || paragraph.bullet) {
    formatted = true;
  }

  const styleAttr =
    blockStyles.length > 0 ? ` style="${escapeDocHtml(blockStyles.join(';'))}"` : '';

  if (!innerHtml) {
    return { text, html: `<p${styleAttr}><br/></p>`, formatted };
  }

  if (paragraph.bullet) {
    const nest = Math.max(0, Math.min(6, paragraph.bullet.nestingLevel ?? 0));
    const liStyles = [...blockStyles];
    if (nest > 0) liStyles.push(`margin-left:${nest * 16}pt`);
    const liAttr = liStyles.length > 0 ? ` style="${escapeDocHtml(liStyles.join(';'))}"` : '';
    return { text, html: `<li${liAttr}>${innerHtml}</li>`, formatted: true };
  }

  return {
    text,
    html: `<${tag}${styleAttr}>${innerHtml}</${tag}>`,
    formatted,
  };
}

function extractDocsBody(
  content: DocsStructuralElement[],
  lists: Record<string, DocsListDefinition> | undefined,
  parentBgHex: string
): {
  plainText: string;
  semanticHtml: string;
  endIndex: number;
  hasRichElements: boolean;
} {
  let plainText = '';
  const htmlParts: string[] = [];
  let openListTag: 'ul' | 'ol' | null = null;
  let endIndex = 1;
  let hasRichElements = false;

  const closeListIfOpen = () => {
    if (openListTag) {
      htmlParts.push(`</${openListTag}>`);
      openListTag = null;
    }
  };

  for (const el of content) {
    if (typeof el.endIndex === 'number' && el.endIndex > endIndex) {
      endIndex = el.endIndex;
    }

    if (el.paragraph) {
      const { text, html, formatted } = renderParagraphToHtmlAndText(el.paragraph, parentBgHex);
      if (formatted) hasRichElements = true;
      plainText += text;
      if (el.paragraph.bullet) {
        const listTag: 'ul' | 'ol' = isOrderedListBullet(el.paragraph.bullet, lists) ? 'ol' : 'ul';
        if (openListTag !== listTag) {
          closeListIfOpen();
          htmlParts.push(`<${listTag}>`);
          openListTag = listTag;
        }
        htmlParts.push(html);
      } else {
        closeListIfOpen();
        htmlParts.push(html);
      }
      continue;
    }

    if (el.table) {
      closeListIfOpen();
      hasRichElements = true;
      const rows = el.table.tableRows || [];
      const colProps = el.table.tableStyle?.tableColumnProperties || [];
      const colWidths = colProps
        .map((cp) => (cp.widthType === 'FIXED_WIDTH' ? docsDimToPt(cp.width) : null))
        .filter((w): w is number => w !== null && w > 0);
      const totalWidthPt = colWidths.reduce((sum, w) => sum + w, 0);
      const colGroupHtml =
        colWidths.length === colProps.length && totalWidthPt > 0
          ? `<colgroup>${colWidths
              .map((w) => `<col style="width:${((w / totalWidthPt) * 100).toFixed(1)}%"/>`)
              .join('')}</colgroup>`
          : '';

      const rowHtml: string[] = [];
      for (const row of rows) {
        const minHeightPt = docsDimToPt(row.tableRowStyle?.minRowHeight);
        const trStyleAttr =
          minHeightPt && minHeightPt > 0 && minHeightPt <= 400
            ? ` style="min-height:${minHeightPt}pt"`
            : '';
        const cells = row.tableCells || [];
        const cellTexts: string[] = [];
        const cellHtmls: string[] = [];
        for (const cell of cells) {
          const cs = cell.tableCellStyle;
          const cellBgHex = googleRgbToHex(cs?.backgroundColor?.color?.rgbColor);
          const nested = extractDocsBody(cell.content || [], lists, cellBgHex || parentBgHex);
          cellTexts.push(nested.plainText.replace(/\n+/g, ' ').trim());

          const tdStyles: string[] = [];
          if (cellBgHex) tdStyles.push(`background-color:${cellBgHex}`);
          const bTop = docsBorderToCss(cs?.borderTop);
          const bRight = docsBorderToCss(cs?.borderRight);
          const bBottom = docsBorderToCss(cs?.borderBottom);
          const bLeft = docsBorderToCss(cs?.borderLeft);
          if (bTop) tdStyles.push(`border-top:${bTop}`);
          if (bRight) tdStyles.push(`border-right:${bRight}`);
          if (bBottom) tdStyles.push(`border-bottom:${bBottom}`);
          if (bLeft) tdStyles.push(`border-left:${bLeft}`);

          const pTop = docsDimToPt(cs?.paddingTop);
          const pRight = docsDimToPt(cs?.paddingRight);
          const pBottom = docsDimToPt(cs?.paddingBottom);
          const pLeft = docsDimToPt(cs?.paddingLeft);
          if (pTop !== null) tdStyles.push(`padding-top:${pTop}pt`);
          if (pRight !== null) tdStyles.push(`padding-right:${pRight}pt`);
          if (pBottom !== null) tdStyles.push(`padding-bottom:${pBottom}pt`);
          if (pLeft !== null) tdStyles.push(`padding-left:${pLeft}pt`);

          const vAlign = (cs?.contentAlignment || '').toUpperCase();
          if (vAlign === 'MIDDLE') tdStyles.push('vertical-align:middle');
          else if (vAlign === 'BOTTOM') tdStyles.push('vertical-align:bottom');
          else if (vAlign === 'TOP') tdStyles.push('vertical-align:top');

          const attrs: string[] = [];
          if (typeof cs?.rowSpan === 'number' && cs.rowSpan > 1) {
            attrs.push(`rowspan="${Math.floor(cs.rowSpan)}"`);
          }
          if (typeof cs?.columnSpan === 'number' && cs.columnSpan > 1) {
            attrs.push(`colspan="${Math.floor(cs.columnSpan)}"`);
          }
          if (tdStyles.length > 0) {
            attrs.push(`style="${escapeDocHtml(tdStyles.join(';'))}"`);
          }
          const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
          cellHtmls.push(`<td${attrStr}>${nested.semanticHtml || '<p><br/></p>'}</td>`);
        }
        plainText += `${cellTexts.join('\t')}\n`;
        rowHtml.push(`<tr${trStyleAttr}>${cellHtmls.join('')}</tr>`);
      }
      htmlParts.push(
        `<table style="width:100%;border-collapse:collapse">${colGroupHtml}<tbody>${rowHtml.join('')}</tbody></table>`
      );
      continue;
    }

    if (el.tableOfContents?.content) {
      closeListIfOpen();
      const toc = extractDocsBody(el.tableOfContents.content, lists, parentBgHex);
      if (toc.plainText) plainText += toc.plainText;
      if (toc.semanticHtml) htmlParts.push(toc.semanticHtml);
      if (toc.hasRichElements) hasRichElements = true;
    }
  }

  closeListIfOpen();

  // Google Docs bodies always terminate with a mandatory trailing newline at endIndex - 1
  const cleanPlainText = plainText.endsWith('\n') ? plainText.slice(0, -1) : plainText;
  return {
    plainText: cleanPlainText,
    semanticHtml: htmlParts.join(''),
    endIndex,
    hasRichElements,
  };
}

export async function getGoogleDocContent(
  token: string,
  documentId: string
): Promise<GoogleDocContent> {
  const res = await googleApiFetch<DocsDocumentResponse>(
    token,
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`
  );
  const docBgHex =
    googleRgbToHex(res.documentStyle?.background?.color?.color?.rgbColor) || '#FFFFFF';
  const extracted = extractDocsBody(res.body?.content || [], res.lists, docBgHex);
  return {
    id: res.documentId,
    title: res.title || 'Documento senza titolo',
    documentUrl: `https://docs.google.com/document/d/${encodeURIComponent(res.documentId)}/edit`,
    revisionId: res.revisionId,
    plainText: extracted.plainText,
    semanticHtml: extracted.semanticHtml,
    endIndex: Math.max(1, extracted.endIndex),
    hasRichElements: extracted.hasRichElements,
    backgroundColor: docBgHex,
  };
}

export async function updateGoogleDocPlainText(
  token: string,
  documentId: string,
  nextText: string
): Promise<void> {
  const meta = await googleApiFetch<DocsDocumentResponse>(
    token,
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
      documentId
    )}?fields=documentId,body.content(startIndex,endIndex)`
  );
  const content = meta.body?.content || [];
  let docEndIndex = 1;
  for (const item of content) {
    if (typeof item.endIndex === 'number' && item.endIndex > docEndIndex) {
      docEndIndex = item.endIndex;
    }
  }

  const requests: Array<Record<string, unknown>> = [];
  // Final character at (docEndIndex - 1) is the immutable trailing newline
  if (docEndIndex > 2) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex: docEndIndex - 1,
        },
      },
    });
  }

  const normalized = nextText.replace(/\r\n/g, '\n');
  if (normalized.length > 0) {
    requests.push({
      insertText: {
        location: { index: 1 },
        text: normalized,
      },
    });
  }

  if (requests.length === 0) return;

  await googleApiFetch(
    token,
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }
  );
}

export async function exportPresentationAsPdfBlob(
  token: string,
  fileId: string
): Promise<Blob> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=application/pdf`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (!res.ok) {
    throw new Error(`Impossibile esportare l’anteprima della presentazione (${res.status}).`);
  }
  return res.blob();
}

// ==========================================
// GOOGLE DRIVE SHARING / PERMISSIONS API v3
// ==========================================

export interface DrivePermission {
  id: string;
  type: 'user' | 'group' | 'domain' | 'anyone';
  role: 'owner' | 'organizer' | 'fileOrganizer' | 'writer' | 'commenter' | 'reader';
  emailAddress?: string;
  displayName?: string;
  photoLink?: string;
  allowFileDiscovery?: boolean;
}

export async function listDrivePermissions(
  token: string,
  fileId: string
): Promise<DrivePermission[]> {
  const params = new URLSearchParams({
    fields: 'permissions(id,type,role,emailAddress,displayName,photoLink,allowFileDiscovery)',
    supportsAllDrives: 'true',
  });
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (res.status === 403 || res.status === 404) {
    let msg =
      'Permessi insufficienti per gestire la condivisione da Zeno (se hai appena aggiornato Zeno, esci e riaccedi con Google per abilitare i permessi Drive completi). Puoi comunque gestire la condivisione su Google.';
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) msg = `${errBody.error.message}`;
    } catch {
      // ignore
    }
    throw new DriveEditScopeError(msg);
  }
  if (!res.ok) {
    throw new Error(`Impossibile leggere i permessi del file (${res.status}).`);
  }
  const data = (await res.json()) as { permissions?: DrivePermission[] };
  return data.permissions || [];
}

export async function createDrivePermission(
  token: string,
  fileId: string,
  opts: {
    type: 'user' | 'group' | 'domain' | 'anyone';
    role: 'writer' | 'commenter' | 'reader';
    emailAddress?: string;
    domain?: string;
    sendNotificationEmail?: boolean;
  }
): Promise<DrivePermission> {
  const params = new URLSearchParams({
    fields: 'id,type,role,emailAddress,displayName,photoLink,allowFileDiscovery',
    supportsAllDrives: 'true',
  });
  if (opts.type === 'user' || opts.type === 'group') {
    params.set('sendNotificationEmail', opts.sendNotificationEmail === false ? 'false' : 'true');
  }
  const body: Record<string, unknown> = {
    type: opts.type,
    role: opts.role,
  };
  if (opts.emailAddress) body.emailAddress = opts.emailAddress.trim();
  if (opts.domain) body.domain = opts.domain.trim();
  if (opts.type === 'anyone') body.allowFileDiscovery = false;

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (res.status === 401) throw new WorkspaceAuthError();
  if (res.status === 403) {
    throw new DriveEditScopeError(
      'Permessi non sufficienti per modificare la condivisione da Zeno (esci e riaccedi con Google per attivare i permessi Drive completi). In alternativa usa "Apri su Google".'
    );
  }
  if (!res.ok) {
    let errMsg = `Impossibile condividere l’elemento (${res.status}).`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) errMsg = errBody.error.message;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }
  return res.json() as Promise<DrivePermission>;
}

export async function updateDrivePermissionRole(
  token: string,
  fileId: string,
  permissionId: string,
  role: 'writer' | 'commenter' | 'reader'
): Promise<DrivePermission> {
  const params = new URLSearchParams({
    fields: 'id,type,role,emailAddress,displayName,photoLink,allowFileDiscovery',
    supportsAllDrives: 'true',
  });
  return googleApiFetch<DrivePermission>(
    token,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?${params.toString()}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }
  );
}

export async function deleteDrivePermission(
  token: string,
  fileId: string,
  permissionId: string
): Promise<void> {
  await googleApiFetch(
    token,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`,
    { method: 'DELETE' }
  );
}

