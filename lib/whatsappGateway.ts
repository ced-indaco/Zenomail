import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  proto,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { verifyWorkspaceBearerToken } from './geminiAssistHandler.ts';

export type WaConnectionPhase =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'error';

export interface WaChatSummary {
  jid: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageText: string;
  lastTimestamp: number;
}

export interface WaMessageItem {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface WaStatusSnapshot {
  status: WaConnectionPhase;
  qrDataUrl: string | null;
  me: { id: string; name?: string; phone?: string } | null;
  error: string | null;
  chats: WaChatSummary[];
  hasSavedSession: boolean;
}

interface UserWaSession {
  userKey: string;
  sessionDir: string;
  socket: WASocket | null;
  status: WaConnectionPhase;
  qrDataUrl: string | null;
  me: { id: string; name?: string; phone?: string } | null;
  error: string | null;
  chats: Map<string, WaChatSummary>;
  contactNames: Map<string, string>;
  messagesByJid: Map<string, WaMessageItem[]>;
  reconnectAttempts: number;
  explicitlyStopped: boolean;
  connectingPromise: Promise<void> | null;
  reconnectTimer: NodeJS.Timeout | null;
  stateWaiters: Set<() => void>;
  startedAt: number;
}

const WA_SESSIONS_BASE = path.resolve(os.tmpdir(), 'zeno-whatsapp-sessions');
fs.mkdirSync(WA_SESSIONS_BASE, { recursive: true });

const JID_REGEX = /^[a-zA-Z0-9._-]+@(s\.whatsapp\.net|g\.us|lid)$/;
const MAX_CHATS_IN_MEMORY = 250;
const MAX_MESSAGES_PER_CHAT = 200;

const sessions = new Map<string, UserWaSession>();

const silentLogger = {
  level: 'silent',
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
  child: () => silentLogger,
};

function getUserKey(userIdentity: string): string {
  return crypto
    .createHash('sha256')
    .update(userIdentity.trim().toLowerCase())
    .digest('hex')
    .slice(0, 32);
}

function getConfinedSessionDir(userKey: string): string {
  if (!/^[a-f0-9]{32}$/.test(userKey)) {
    throw new Error('Identificativo sessione non valido.');
  }
  const resolved = path.resolve(WA_SESSIONS_BASE, userKey);
  if (!resolved.startsWith(WA_SESSIONS_BASE + path.sep)) {
    throw new Error('Percorso sessione non consentito.');
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function hasPersistedCreds(sessionDir: string): boolean {
  try {
    return fs.existsSync(path.join(sessionDir, 'creds.json'));
  } catch {
    return false;
  }
}

export function normalizeRecipientJid(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (JID_REGEX.test(trimmed)) return trimmed;
  let digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Auto-prepend Italian country code when given a local mobile number (e.g. 3331234567)
  if (digits.startsWith('3') && digits.length >= 9 && digits.length <= 10) {
    digits = `39${digits}`;
  }
  if (digits.length < 6 || digits.length > 16) return null;
  return `${digits}@s.whatsapp.net`;
}

function formatJidDisplayFallback(jid: string): string {
  if (!jid) return 'Chat WhatsApp';
  if (jid.endsWith('@g.us')) {
    return `Gruppo ${jid.split('@')[0].slice(-6)}`;
  }
  const num = jid.split('@')[0].split(':')[0];
  return num ? `+${num}` : jid;
}

function isSupportedChatJid(jid: string | null | undefined): jid is string {
  if (!jid) return false;
  if (jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) {
    return false;
  }
  return JID_REGEX.test(jid);
}

function toTimestampSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (raw && typeof raw === 'object' && 'toNumber' in raw && typeof (raw as { toNumber: () => number }).toNumber === 'function') {
    const n = (raw as { toNumber: () => number }).toNumber();
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed > 1e12 ? Math.floor(parsed / 1000) : Math.floor(parsed);
  }
  return Math.floor(Date.now() / 1000);
}

function extractMessageText(message: proto.IMessage | null | undefined): string {
  if (!message) return '';
  if (message.ephemeralMessage?.message) {
    return extractMessageText(message.ephemeralMessage.message);
  }
  if (message.viewOnceMessage?.message) {
    return extractMessageText(message.viewOnceMessage.message);
  }
  if (message.viewOnceMessageV2?.message) {
    return extractMessageText(message.viewOnceMessageV2.message);
  }
  if (typeof message.conversation === 'string' && message.conversation.trim()) {
    return message.conversation;
  }
  if (message.extendedTextMessage?.text) {
    return message.extendedTextMessage.text;
  }
  if (message.imageMessage) {
    return message.imageMessage.caption
      ? `[Immagine] ${message.imageMessage.caption}`
      : '[Immagine]';
  }
  if (message.videoMessage) {
    return message.videoMessage.caption
      ? `[Video] ${message.videoMessage.caption}`
      : '[Video]';
  }
  if (message.documentMessage) {
    return `[Documento: ${message.documentMessage.fileName || 'Allegato'}]`;
  }
  if (message.documentWithCaptionMessage?.message?.documentMessage) {
    const docMsg = message.documentWithCaptionMessage.message.documentMessage;
    return `[Documento: ${docMsg.fileName || 'Allegato'}]`;
  }
  if (message.audioMessage) {
    return message.audioMessage.ptt ? '[Messaggio vocale]' : '[Audio]';
  }
  if (message.stickerMessage) {
    return '[Sticker]';
  }
  if (message.locationMessage) {
    return '[Posizione condivisa]';
  }
  if (message.contactMessage) {
    return `[Contatto: ${message.contactMessage.displayName || 'vCard'}]`;
  }
  if (message.reactionMessage?.text) {
    return `[Reazione ${message.reactionMessage.text}]`;
  }
  return '';
}

function getOrCreateSession(userIdentity: string): UserWaSession {
  const userKey = getUserKey(userIdentity);
  const existing = sessions.get(userKey);
  if (existing) return existing;

  const sessionDir = getConfinedSessionDir(userKey);
  const created: UserWaSession = {
    userKey,
    sessionDir,
    socket: null,
    status: 'disconnected',
    qrDataUrl: null,
    me: null,
    error: null,
    chats: new Map(),
    contactNames: new Map(),
    messagesByJid: new Map(),
    reconnectAttempts: 0,
    explicitlyStopped: false,
    connectingPromise: null,
    reconnectTimer: null,
    stateWaiters: new Set(),
    startedAt: 0,
  };
  sessions.set(userKey, created);
  return created;
}

function notifyStateWaiters(session: UserWaSession) {
  for (const resolve of session.stateWaiters) {
    resolve();
  }
  session.stateWaiters.clear();
}

function waitForSessionReady(session: UserWaSession, timeoutMs = 4500): Promise<void> {
  if (
    (session.status === 'qr' && Boolean(session.qrDataUrl)) ||
    session.status === 'connected' ||
    session.status === 'error'
  ) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.stateWaiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    session.stateWaiters.add(done);
  });
}

function upsertChatRecord(
  session: UserWaSession,
  jid: string,
  patch: Partial<WaChatSummary>
) {
  if (!isSupportedChatJid(jid)) return;
  const prev = session.chats.get(jid);
  const contactName = session.contactNames.get(jid);
  const next: WaChatSummary = {
    jid,
    name: patch.name?.trim() || prev?.name || contactName || formatJidDisplayFallback(jid),
    isGroup: patch.isGroup ?? prev?.isGroup ?? jid.endsWith('@g.us'),
    unreadCount: patch.unreadCount ?? prev?.unreadCount ?? 0,
    lastMessageText: patch.lastMessageText ?? prev?.lastMessageText ?? '',
    lastTimestamp: Math.max(patch.lastTimestamp ?? 0, prev?.lastTimestamp ?? 0),
  };
  session.chats.set(jid, next);

  if (session.chats.size > MAX_CHATS_IN_MEMORY) {
    // Evict oldest inactive chat
    let oldestJid = '';
    let oldestTs = Number.POSITIVE_INFINITY;
    for (const [key, item] of session.chats.entries()) {
      if (item.lastTimestamp < oldestTs) {
        oldestTs = item.lastTimestamp;
        oldestJid = key;
      }
    }
    if (oldestJid) {
      session.chats.delete(oldestJid);
    }
  }
}

function ingestWAMessage(session: UserWaSession, msg: WAMessage) {
  const jid = msg.key?.remoteJid;
  if (!isSupportedChatJid(jid)) return;

  const text = extractMessageText(msg.message);
  if (!text) return;

  const msgId = msg.key?.id || `wa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const timestamp = toTimestampSeconds(msg.messageTimestamp);
  const fromMe = Boolean(msg.key?.fromMe);
  const participantJid = msg.key?.participant || jid;
  const senderName = fromMe
    ? session.me?.name || 'Tu'
    : msg.pushName?.trim() ||
      session.contactNames.get(participantJid) ||
      session.contactNames.get(jid) ||
      formatJidDisplayFallback(participantJid);

  if (!fromMe && msg.pushName?.trim() && !jid.endsWith('@g.us')) {
    session.contactNames.set(jid, msg.pushName.trim());
  }

  const list = session.messagesByJid.get(jid) || [];
  if (!list.some((item) => item.id === msgId)) {
    list.push({
      id: msgId,
      jid,
      fromMe,
      senderName,
      text,
      timestamp,
    });
    list.sort((a, b) => a.timestamp - b.timestamp);
    if (list.length > MAX_MESSAGES_PER_CHAT) {
      list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
    }
    session.messagesByJid.set(jid, list);
  }

  upsertChatRecord(session, jid, {
    name: !jid.endsWith('@g.us') && msg.pushName?.trim() ? msg.pushName.trim() : undefined,
    lastMessageText: fromMe ? `Tu: ${text}` : text,
    lastTimestamp: timestamp,
  });
}

async function startSocket(session: UserWaSession): Promise<void> {
  if (session.connectingPromise) {
    return session.connectingPromise;
  }

  session.connectingPromise = (async () => {
    try {
      if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer);
        session.reconnectTimer = null;
      }
      if (session.socket) {
        try {
          session.socket.end(undefined);
        } catch {
          // ignore
        }
        session.socket = null;
      }

      session.explicitlyStopped = false;
      session.error = null;
      session.status = 'connecting';
      session.startedAt = Date.now();
      let hadOpenConnection = false;

      const { state, saveCreds } = await useMultiFileAuthState(session.sessionDir);
      let version: [number, number, number] | undefined;
      try {
        const latest = await Promise.race([
          fetchLatestWaWebVersion(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('version_timeout')), 3500)
          ),
        ]);
        version = latest.version;
      } catch {
        version = undefined;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: silentLogger as unknown as Parameters<typeof makeWASocket>[0]['logger'],
        browser: Browsers.macOS('Zeno Mail'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 30_000,
        qrTimeout: 45_000,
      });

      session.socket = sock;

      sock.ev.on('creds.update', () => {
        void saveCreds().catch(() => {});
      });

      sock.ev.on('connection.update', (update) => {
        if (session.socket !== sock) return;

        if (update.qr) {
          session.error = null;
          void QRCode.toDataURL(update.qr, {
            width: 260,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          })
            .then((dataUrl) => {
              if (session.socket !== sock) return;
              session.qrDataUrl = dataUrl;
              session.status = 'qr';
              notifyStateWaiters(session);
            })
            .catch(() => {
              if (session.socket !== sock) return;
              session.status = 'error';
              session.error = 'Impossibile generare l’immagine QR Code.';
              notifyStateWaiters(session);
            });
        }

        if (update.connection === 'connecting') {
          if (session.status !== 'qr') {
            session.status = 'connecting';
          }
        } else if (update.connection === 'open') {
          hadOpenConnection = true;
          session.status = 'connected';
          session.qrDataUrl = null;
          session.error = null;
          session.reconnectAttempts = 0;
          const rawId = sock.user?.id || '';
          const phone = rawId ? rawId.split(':')[0].split('@')[0] : undefined;
          session.me = {
            id: rawId,
            name: sock.user?.name || undefined,
            phone,
          };
          notifyStateWaiters(session);

          // Preload participating group names gracefully
          void sock
            .groupFetchAllParticipating()
            .then((groups) => {
              for (const [jid, meta] of Object.entries(groups || {})) {
                upsertChatRecord(session, jid, {
                  name: meta.subject,
                  isGroup: true,
                });
              }
            })
            .catch(() => {});
        } else if (update.connection === 'close') {
          const errObj = update.lastDisconnect?.error as
            | { output?: { statusCode?: number }; message?: string }
            | undefined;
          const statusCode = errObj?.output?.statusCode;

          if (session.explicitlyStopped) {
            session.status = 'disconnected';
            session.qrDataUrl = null;
            notifyStateWaiters(session);
            return;
          }

          if (statusCode === DisconnectReason.loggedOut) {
            session.qrDataUrl = null;
            session.me = null;
            session.chats.clear();
            session.messagesByJid.clear();
            try {
              fs.rmSync(session.sessionDir, { recursive: true, force: true });
              fs.mkdirSync(session.sessionDir, { recursive: true });
            } catch {
              // ignore
            }
            if (!hadOpenConnection && session.reconnectAttempts < 1) {
              session.reconnectAttempts += 1;
              session.status = 'connecting';
              session.reconnectTimer = setTimeout(() => {
                void startSocket(session);
              }, 800);
              return;
            }
            session.status = 'disconnected';
            session.error =
              'Sessione WhatsApp scollegata o QR scaduto. Clicca "Collega WhatsApp (QR)" per generare un nuovo codice.';
            notifyStateWaiters(session);
            return;
          }

          const shouldRestart =
            statusCode === DisconnectReason.restartRequired ||
            (statusCode !== DisconnectReason.forbidden && session.reconnectAttempts < 4);

          if (shouldRestart) {
            session.reconnectAttempts += 1;
            session.status = 'connecting';
            session.reconnectTimer = setTimeout(() => {
              void startSocket(session);
            }, 1200);
          } else {
            session.status = 'error';
            session.qrDataUrl = null;
            session.error =
              errObj?.message ||
              'Connessione a WhatsApp Web interrotta. Clicca "Rigenera QR" per ricollegarti.';
            notifyStateWaiters(session);
          }
        }
      });

      sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
          const display = c.name || c.notify || c.verifiedName;
          if (c.id && display) {
            session.contactNames.set(c.id, display);
            if (session.chats.has(c.id)) {
              upsertChatRecord(session, c.id, { name: display });
            }
          }
        }
      });

      sock.ev.on('contacts.update', (contacts) => {
        for (const c of contacts) {
          const display = c.name || c.notify || c.verifiedName;
          if (c.id && display) {
            session.contactNames.set(c.id, display);
            if (session.chats.has(c.id)) {
              upsertChatRecord(session, c.id, { name: display });
            }
          }
        }
      });

      sock.ev.on('chats.upsert', (chats) => {
        for (const c of chats) {
          if (!c.id || !isSupportedChatJid(c.id)) continue;
          upsertChatRecord(session, c.id, {
            name: c.name || undefined,
            unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : undefined,
            lastTimestamp: c.conversationTimestamp
              ? toTimestampSeconds(c.conversationTimestamp)
              : undefined,
          });
        }
      });

      sock.ev.on('chats.update', (updates) => {
        for (const u of updates) {
          if (!u.id || !isSupportedChatJid(u.id)) continue;
          upsertChatRecord(session, u.id, {
            name: u.name || undefined,
            unreadCount: typeof u.unreadCount === 'number' ? u.unreadCount : undefined,
            lastTimestamp: u.conversationTimestamp
              ? toTimestampSeconds(u.conversationTimestamp)
              : undefined,
          });
        }
      });

      sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
        for (const c of contacts || []) {
          const display = c.name || c.notify || c.verifiedName;
          if (c.id && display) {
            session.contactNames.set(c.id, display);
          }
        }
        for (const c of chats || []) {
          if (!c.id || !isSupportedChatJid(c.id)) continue;
          upsertChatRecord(session, c.id, {
            name: c.name || undefined,
            unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : undefined,
            lastTimestamp: c.conversationTimestamp
              ? toTimestampSeconds(c.conversationTimestamp)
              : undefined,
          });
        }
        for (const m of messages || []) {
          ingestWAMessage(session, m);
        }
      });

      sock.ev.on('messages.upsert', ({ messages }) => {
        for (const m of messages || []) {
          ingestWAMessage(session, m);
        }
      });
    } catch (err) {
      session.status = 'error';
      session.qrDataUrl = null;
      session.error =
        err instanceof Error ? err.message : 'Errore inizializzazione gateway WhatsApp Web.';
      notifyStateWaiters(session);
    } finally {
      session.connectingPromise = null;
    }
  })();

  return session.connectingPromise;
}

function buildStatusSnapshot(session: UserWaSession): WaStatusSnapshot {
  const chats = Array.from(session.chats.values()).sort(
    (a, b) => b.lastTimestamp - a.lastTimestamp
  );
  return {
    status: session.status,
    qrDataUrl: session.qrDataUrl,
    me: session.me,
    error: session.error,
    chats,
    hasSavedSession: hasPersistedCreds(session.sessionDir),
  };
}

export async function handleWaConnect(
  authHeader: string | undefined,
  forceNewQr = false
): Promise<{ status: number; payload: WaStatusSnapshot | { error: string } }> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: { error: 'Sessione Google Workspace non valida. Effettua di nuovo l’accesso.' },
    };
  }

  const session = getOrCreateSession(userIdentity);
  const stuckConnecting =
    session.status === 'connecting' &&
    !session.connectingPromise &&
    (!session.socket || (session.startedAt > 0 && Date.now() - session.startedAt > 15_000));
  const brokenQr = session.status === 'qr' && !session.qrDataUrl;
  const shouldForceRestart = forceNewQr || stuckConnecting || brokenQr;

  if (shouldForceRestart) {
    session.explicitlyStopped = true;
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    try {
      session.socket?.end(undefined);
    } catch {
      // ignore
    }
    session.socket = null;
    session.qrDataUrl = null;
    session.me = null;
    session.error = null;
    session.reconnectAttempts = 0;
    if (forceNewQr) {
      try {
        fs.rmSync(session.sessionDir, { recursive: true, force: true });
        fs.mkdirSync(session.sessionDir, { recursive: true });
      } catch {
        // ignore
      }
    }
  }

  if (
    session.status === 'disconnected' ||
    session.status === 'error' ||
    shouldForceRestart
  ) {
    await startSocket(session);
  }

  // Wait briefly so the QR data URL is already included in the connect response
  if (session.status === 'connecting' || (session.status === 'qr' && !session.qrDataUrl)) {
    await waitForSessionReady(session, 4500);
  }

  return { status: 200, payload: buildStatusSnapshot(session) };
}

export async function handleWaStatus(
  authHeader: string | undefined
): Promise<{ status: number; payload: WaStatusSnapshot | { error: string } }> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: { error: 'Sessione Google Workspace non valida.' },
    };
  }

  const session = getOrCreateSession(userIdentity);
  // Auto-resume saved pairing seamlessly on server restart if creds.json exists
  if (
    session.status === 'disconnected' &&
    !session.explicitlyStopped &&
    hasPersistedCreds(session.sessionDir)
  ) {
    void startSocket(session);
  }

  return { status: 200, payload: buildStatusSnapshot(session) };
}

export async function handleWaGetMessages(
  authHeader: string | undefined,
  jidRaw: string | undefined
): Promise<{
  status: number;
  payload: { jid: string; messages: WaMessageItem[] } | { error: string };
}> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: { error: 'Sessione Google Workspace non valida.' },
    };
  }

  const jid = typeof jidRaw === 'string' ? normalizeRecipientJid(jidRaw) : null;
  if (!jid) {
    return { status: 400, payload: { error: 'Destinatario JID non valido.' } };
  }

  const session = getOrCreateSession(userIdentity);
  const existingChat = session.chats.get(jid);
  if (existingChat && existingChat.unreadCount > 0) {
    upsertChatRecord(session, jid, { unreadCount: 0 });
  }
  const messages = session.messagesByJid.get(jid) || [];
  return { status: 200, payload: { jid, messages } };
}

export async function handleWaSendMessage(
  authHeader: string | undefined,
  body: { to?: string; text?: string } | null | undefined
): Promise<{
  status: number;
  payload: { ok: true; jid: string; message: WaMessageItem } | { error: string };
}> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: { error: 'Sessione Google Workspace non valida.' },
    };
  }

  const toRaw = typeof body?.to === 'string' ? body.to : '';
  const textRaw = typeof body?.text === 'string' ? body.text.trim() : '';
  const jid = normalizeRecipientJid(toRaw);

  if (!jid) {
    return { status: 400, payload: { error: 'Numero o destinatario WhatsApp non valido.' } };
  }
  if (!textRaw || textRaw.length > 4096) {
    return {
      status: 400,
      payload: { error: 'Il testo del messaggio deve contenere tra 1 e 4096 caratteri.' },
    };
  }

  const session = getOrCreateSession(userIdentity);
  if (session.status !== 'connected' || !session.socket) {
    return {
      status: 409,
      payload: { error: 'Collega prima WhatsApp Web inquadrando il codice QR.' },
    };
  }

  try {
    const sent = await session.socket.sendMessage(jid, { text: textRaw });
    const nowSec = Math.floor(Date.now() / 1000);
    const msgItem: WaMessageItem = {
      id: sent?.key?.id || `local-${Date.now()}`,
      jid,
      fromMe: true,
      senderName: session.me?.name || 'Tu',
      text: textRaw,
      timestamp: nowSec,
    };

    const list = session.messagesByJid.get(jid) || [];
    if (!list.some((item) => item.id === msgItem.id)) {
      list.push(msgItem);
      if (list.length > MAX_MESSAGES_PER_CHAT) {
        list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
      }
      session.messagesByJid.set(jid, list);
    }
    upsertChatRecord(session, jid, {
      lastMessageText: `Tu: ${textRaw}`,
      lastTimestamp: nowSec,
      unreadCount: 0,
    });

    return { status: 200, payload: { ok: true, jid, message: msgItem } };
  } catch (err) {
    return {
      status: 502,
      payload: {
        error: err instanceof Error ? err.message : 'Invio messaggio WhatsApp non riuscito.',
      },
    };
  }
}

export async function handleWaLogout(
  authHeader: string | undefined
): Promise<{ status: number; payload: { ok: true } | { error: string } }> {
  const userIdentity = await verifyWorkspaceBearerToken(authHeader);
  if (!userIdentity) {
    return {
      status: 401,
      payload: { error: 'Sessione Google Workspace non valida.' },
    };
  }

  const userKey = getUserKey(userIdentity);
  const session = sessions.get(userKey);
  if (session) {
    session.explicitlyStopped = true;
    if (session.reconnectTimer) {
      clearTimeout(session.reconnectTimer);
      session.reconnectTimer = null;
    }
    try {
      await session.socket?.logout();
    } catch {
      try {
        session.socket?.end(undefined);
      } catch {
        // ignore
      }
    }
    session.socket = null;
    session.qrDataUrl = null;
    session.me = null;
    session.status = 'disconnected';
    session.chats.clear();
    session.messagesByJid.clear();
    try {
      fs.rmSync(session.sessionDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    sessions.delete(userKey);
  } else {
    const dir = getConfinedSessionDir(userKey);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  return { status: 200, payload: { ok: true } };
}
