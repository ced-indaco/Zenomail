import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Loader2,
  LogOut,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  User,
  Users,
} from 'lucide-react';
import { WorkspaceContact } from '../lib/workspaceApis';

interface WhatsAppViewProps {
  token: string;
  contacts: WorkspaceContact[];
  initialDraft?: { phone?: string; name?: string; text?: string } | null;
  onClearInitialDraft?: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type WaConnectionPhase = 'disconnected' | 'connecting' | 'qr' | 'connected' | 'error';

interface WaChatSummary {
  jid: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageText: string;
  lastTimestamp: number;
}

interface WaMessageItem {
  id: string;
  jid: string;
  fromMe: boolean;
  senderName: string;
  text: string;
  timestamp: number;
}

interface WaStatusSnapshot {
  status: WaConnectionPhase;
  qrDataUrl: string | null;
  me: { id: string; name?: string; phone?: string } | null;
  error: string | null;
  chats: WaChatSummary[];
  hasSavedSession: boolean;
}

const QUICK_TEMPLATES = [
  {
    label: 'Conferma ricezione email',
    text: 'Buongiorno, le confermo la ricezione della sua email. La aggiorno a breve.',
  },
  {
    label: 'Richiamo a breve',
    text: 'Buongiorno, sono momentaneamente impegnato in riunione. La richiamo appena possibile.',
  },
  {
    label: 'Documenti inviati via mail',
    text: 'Buongiorno, le ho appena inviato i documenti richiesti via email. Mi faccia sapere se li ha ricevuti correttamente.',
  },
];

function normalizePhoneForWhatsApp(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('3') && digits.length >= 9 && digits.length <= 10) {
    return `39${digits}`;
  }
  return digits;
}

function phoneToJid(raw: string): string {
  const clean = normalizePhoneForWhatsApp(raw);
  return clean.length >= 6 ? `${clean}@s.whatsapp.net` : '';
}

function formatWaTime(tsSec: number): string {
  if (!tsSec) return '';
  const d = new Date(tsSec * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
}

function normalizeGatewayBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isEphemeralAiStudioHost(urlOrOrigin: string): boolean {
  if (!urlOrOrigin) return false;
  try {
    const host = new URL(urlOrOrigin).hostname;
    return /^ais-(dev|pre)-/i.test(host);
  } catch {
    return false;
  }
}

function readCustomGatewayUrl(): string {
  const envUrl = normalizeGatewayBaseUrl(import.meta.env.VITE_WHATSAPP_GATEWAY_URL || '') || '';
  try {
    const rawSaved = localStorage.getItem('zeno_wa_gateway_url') || '';
    const saved = normalizeGatewayBaseUrl(rawSaved) || '';
    if (saved && isEphemeralAiStudioHost(saved)) {
      localStorage.removeItem('zeno_wa_gateway_url');
      return envUrl && !isEphemeralAiStudioHost(envUrl) ? envUrl : '';
    }
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  return envUrl && !isEphemeralAiStudioHost(envUrl) ? envUrl : '';
}

function isNetworkFetchError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /load failed|failed to fetch|networkerror|network request failed/i.test(msg);
}

function formatGatewayError(err: unknown, fallback: string): string {
  if (isNetworkFetchError(err)) {
    return 'Server WhatsApp Node.js non raggiungibile da questo browser.';
  }
  return err instanceof Error && err.message ? err.message : fallback;
}

async function probeGatewayHealth(baseUrl: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${baseUrl}/api/whatsapp/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string };
    return Boolean(data?.ok) && data?.service === 'zeno-whatsapp-gateway';
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

function isNodeHostRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^ais-(dev|pre)-/i.test(host) ||
    host.endsWith('.run.app')
  );
}

export const WhatsAppView: React.FC<WhatsAppViewProps> = ({
  token,
  contacts,
  initialDraft,
  onClearInitialDraft,
  onAuthExpired,
  onNotify,
}) => {
  const contactsWithPhone = useMemo(
    () => contacts.filter((c) => Boolean(c.phone && c.phone.trim())),
    [contacts]
  );

  const [gatewayBase, setGatewayBase] = useState<string>('');
  const [gatewayUrlDraft, setGatewayUrlDraft] = useState<string>(() => readCustomGatewayUrl());
  const [gatewaySupported, setGatewaySupported] = useState<boolean>(false);
  const [checkingGateway, setCheckingGateway] = useState<boolean>(true);
  const [savingGatewayUrl, setSavingGatewayUrl] = useState<boolean>(false);
  const [waState, setWaState] = useState<WaStatusSnapshot>({
    status: 'disconnected',
    qrDataUrl: null,
    me: null,
    error: null,
    chats: [],
    hasSavedSession: false,
  });
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // Active chat & messages
  const [leftTab, setLeftTab] = useState<'chats' | 'contacts'>('chats');
  const [search, setSearch] = useState('');
  const [activeJid, setActiveJid] = useState<string>('');
  const [activeTitle, setActiveTitle] = useState<string>('');
  const [messages, setMessages] = useState<WaMessageItem[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [composerText, setComposerText] = useState(initialDraft?.text || '');
  const [sending, setSending] = useState(false);

  // New chat by manual number
  const [showNewNumberBox, setShowNewNumberBox] = useState(false);
  const [newNumberInput, setNewNumberInput] = useState('');

  // Fallback bridge state (for external wa.me when disconnected or serverless)
  const [selectedContact, setSelectedContact] = useState<WorkspaceContact | null>(null);
  const [phoneInput, setPhoneInput] = useState(initialDraft?.phone || '');
  const [fallbackText, setFallbackText] = useState(initialDraft?.text || '');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const autoConnectAttemptedRef = useRef(false);

  const detectGateway = useCallback(async (notifyOnFail = false): Promise<boolean> => {
    setCheckingGateway(true);
    try {
      const sameOriginOk = await probeGatewayHealth('');
      if (sameOriginOk) {
        try {
          localStorage.removeItem('zeno_wa_gateway_url');
        } catch {
          // ignore
        }
        setGatewayBase('');
        setGatewaySupported(true);
        return true;
      }

      const customUrl = readCustomGatewayUrl();
      const sameAsOrigin =
        typeof window !== 'undefined' && customUrl === window.location.origin;
      if (customUrl && !sameAsOrigin) {
        const externalOk = await probeGatewayHealth(customUrl);
        if (externalOk) {
          setGatewayBase(customUrl);
          setGatewaySupported(true);
          return true;
        }
      }

      setGatewayBase('');
      setGatewaySupported(false);
      if (notifyOnFail) {
        onNotify(
          'Backend Node.js WhatsApp non attivo su questo dominio.',
          'error'
        );
      }
      return false;
    } finally {
      setCheckingGateway(false);
    }
  }, [onNotify]);

  const apiUrl = useCallback(
    (path: string) => `${gatewayBase ? gatewayBase : ''}${path}`,
    [gatewayBase]
  );

  useEffect(() => {
    if (initialDraft) {
      if (initialDraft.phone) {
        setPhoneInput(initialDraft.phone);
        const jid = phoneToJid(initialDraft.phone);
        if (jid) {
          setActiveJid(jid);
          setActiveTitle(initialDraft.name || initialDraft.phone);
        }
      }
      if (initialDraft.text) {
        setComposerText(initialDraft.text);
        setFallbackText(initialDraft.text);
      }
      onClearInitialDraft?.();
    }
  }, [initialDraft, onClearInitialDraft]);

  const handleConnect = useCallback(
    async (forceNewQr = false) => {
      if (!token) return;
      setConnecting(true);
      try {
        const res = await fetch(apiUrl('/api/whatsapp/connect'), {
          method: 'POST',
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ forceNewQr }),
        });
        if (res.status === 401) {
          onAuthExpired();
          return;
        }
        const contentType = res.headers.get('content-type') || '';
        if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
          setGatewaySupported(false);
          return;
        }
        const data = (await res.json()) as WaStatusSnapshot & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Impossibile avviare il collegamento WhatsApp Web.');
        }
        setGatewaySupported(true);
        setWaState(data);
      } catch (err) {
        if (!gatewayBase && isNodeHostRuntime()) {
          setWaState((prev) => ({
            ...prev,
            status: 'error',
            error: formatGatewayError(
              err,
              'Errore temporaneo nel contattare il server WhatsApp integrato.'
            ),
          }));
        } else if (isNetworkFetchError(err)) {
          setGatewaySupported(false);
          if (forceNewQr) {
            onNotify('Server WhatsApp Node.js non raggiungibile da questo browser.', 'error');
          }
        } else {
          onNotify(
            formatGatewayError(err, 'Errore connessione WhatsApp Web.'),
            'error'
          );
        }
      } finally {
        setConnecting(false);
      }
    },
    [token, apiUrl, gatewayBase, onAuthExpired, onNotify]
  );

  const fetchStatus = useCallback(async () => {
    if (!token || !gatewaySupported) return;
    try {
      const res = await fetch(apiUrl('/api/whatsapp/status'), {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
        setGatewaySupported(false);
        return;
      }
      const data = (await res.json()) as WaStatusSnapshot & { error?: string };
      if (res.ok) {
        setGatewaySupported(true);
        setWaState(data);
        if (data.status === 'connected' && !activeJid && data.chats.length > 0) {
          setActiveJid(data.chats[0].jid);
          setActiveTitle(data.chats[0].name);
        } else if (
          data.status === 'disconnected' &&
          !autoConnectAttemptedRef.current
        ) {
          autoConnectAttemptedRef.current = true;
          void handleConnect(false);
        }
      }
    } catch {
      if (!gatewayBase && isNodeHostRuntime()) {
        setGatewaySupported(true);
      } else {
        setGatewaySupported(false);
      }
    }
  }, [token, gatewaySupported, apiUrl, gatewayBase, activeJid, onAuthExpired, handleConnect]);

  const fetchMessages = useCallback(
    async (jid: string, quiet = false) => {
      if (!token || !jid || !gatewaySupported) return;
      if (!quiet) setLoadingMsgs(true);
      try {
        const res = await fetch(apiUrl(`/api/whatsapp/messages?jid=${encodeURIComponent(jid)}`), {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          onAuthExpired();
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { jid: string; messages: WaMessageItem[] };
          setMessages(data.messages || []);
        }
      } catch {
        // ignore transient errors during poll
      } finally {
        if (!quiet) setLoadingMsgs(false);
      }
    },
    [token, apiUrl, gatewaySupported, onAuthExpired]
  );

  useEffect(() => {
    void detectGateway(false);
  }, [detectGateway]);

  useEffect(() => {
    if (gatewaySupported && !checkingGateway) {
      void fetchStatus();
    }
  }, [gatewaySupported, checkingGateway, fetchStatus]);

  // Poll status faster while pairing QR, calmly while connected
  useEffect(() => {
    if (!gatewaySupported) return;
    const intervalMs =
      connecting || waState.status === 'qr' || waState.status === 'connecting'
        ? 1500
        : waState.status === 'connected'
        ? 3500
        : 0;
    if (!intervalMs) return;

    const timer = window.setInterval(() => {
      void fetchStatus();
      if (waState.status === 'connected' && activeJid) {
        void fetchMessages(activeJid, true);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [gatewaySupported, connecting, waState.status, activeJid, fetchStatus, fetchMessages]);

  useEffect(() => {
    if (waState.status === 'connected' && activeJid) {
      void fetchMessages(activeJid, false);
    }
  }, [waState.status, activeJid, fetchMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeJid]);

  const handleDisconnect = async () => {
    setDisconnecting(true);
    autoConnectAttemptedRef.current = true;
    try {
      const res = await fetch(apiUrl('/api/whatsapp/logout'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      setWaState({
        status: 'disconnected',
        qrDataUrl: null,
        me: null,
        error: null,
        chats: [],
        hasSavedSession: false,
      });
      setActiveJid('');
      setActiveTitle('');
      setMessages([]);
      onNotify('Sessione WhatsApp Web scollegata.', 'success');
    } catch (err) {
      onNotify(
        formatGatewayError(err, 'Errore durante la disconnessione.'),
        'error'
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveGatewayUrl = async () => {
    const normalized = normalizeGatewayBaseUrl(gatewayUrlDraft);
    if (normalized === null) {
      onNotify(
        'Inserisci un URL HTTPS valido del server Node Zeno oppure lascia vuoto.',
        'error'
      );
      return;
    }
    if (normalized && isEphemeralAiStudioHost(normalized)) {
      onNotify(
        'Gli indirizzi temporanei di AI Studio (ais-pre / ais-dev) non possono essere usati come server esterno da un altro dominio.',
        'error'
      );
      return;
    }

    setSavingGatewayUrl(true);
    try {
      const target = normalized || '';
      const healthy = await probeGatewayHealth(target);
      if (!healthy) {
        onNotify(
          normalized
            ? 'Server Node Zeno non raggiungibile da questo browser (verifica che sia avviato e accessibile in HTTPS).'
            : 'Nessun backend Node.js attivo su questo indirizzo.',
          'error'
        );
        return;
      }
      try {
        if (normalized) {
          localStorage.setItem('zeno_wa_gateway_url', normalized);
        } else {
          localStorage.removeItem('zeno_wa_gateway_url');
        }
      } catch {
        // ignore storage errors
      }
      autoConnectAttemptedRef.current = false;
      setGatewayUrlDraft(normalized);
      setGatewayBase(normalized);
      setGatewaySupported(true);
      onNotify(
        normalized
          ? 'Server Node Zeno collegato con successo!'
          : 'Server locale integrato ripristinato.',
        'success'
      );
    } finally {
      setSavingGatewayUrl(false);
    }
  };

  const handleRetryGateway = async () => {
    autoConnectAttemptedRef.current = false;
    const ok = await detectGateway(true);
    if (ok) {
      void handleConnect(false);
    }
  };

  const handleSendEmbedded = async () => {
    const clean = composerText.trim();
    if (!activeJid || !clean || sending) return;
    setSending(true);
    try {
      const res = await fetch(apiUrl('/api/whatsapp/send'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ to: activeJid, text: clean }),
      });
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        jid?: string;
        message?: WaMessageItem;
        error?: string;
      };
      if (!res.ok || !data.message) {
        throw new Error(data.error || 'Invio messaggio non riuscito.');
      }
      setComposerText('');
      setMessages((prev) =>
        prev.some((m) => m.id === data.message!.id) ? prev : [...prev, data.message!]
      );
      void fetchStatus();
    } catch (err) {
      onNotify(formatGatewayError(err, 'Invio WhatsApp fallito.'), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleStartNewNumberChat = () => {
    const jid = phoneToJid(newNumberInput);
    if (!jid) {
      onNotify('Inserisci un numero valido con prefisso (es. +39 333 1234567).', 'error');
      return;
    }
    setActiveJid(jid);
    setActiveTitle(newNumberInput.trim());
    setNewNumberInput('');
    setShowNewNumberBox(false);
    setLeftTab('chats');
  };

  const filteredChats = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return waState.chats;
    return waState.chats.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.jid.toLowerCase().includes(q) ||
        c.lastMessageText.toLowerCase().includes(q)
    );
  }, [waState.chats, search]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contactsWithPhone;
    return contactsWithPhone.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.organization || '').toLowerCase().includes(q)
    );
  }, [contactsWithPhone, search]);

  const targetPhone = normalizePhoneForWhatsApp(phoneInput || selectedContact?.phone || '');
  const waUrl = targetPhone
    ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(fallbackText.trim())}`
    : '';

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Top Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <MessageCircle className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            WhatsApp Web in Zeno
          </span>
          {gatewaySupported && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                waState.status === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : waState.status === 'qr' || waState.status === 'connecting'
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  waState.status === 'connected'
                    ? 'bg-emerald-500'
                    : waState.status === 'qr' || waState.status === 'connecting'
                    ? 'animate-pulse bg-amber-500'
                    : 'bg-slate-400'
                }`}
              />
              {waState.status === 'connected'
                ? `Connesso${waState.me?.phone ? ` (+${waState.me.phone})` : ''}`
                : waState.status === 'qr'
                ? 'In attesa scansione QR'
                : waState.status === 'connecting'
                ? 'Connessione...'
                : 'Non collegato'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {gatewaySupported && waState.status === 'connected' && (
            <>
              <button
                type="button"
                onClick={() => {
                  void fetchStatus();
                  if (activeJid) void fetchMessages(activeJid, false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Aggiorna
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                {disconnecting ? 'Scollegamento...' : 'Disconnetti WhatsApp'}
              </button>
            </>
          )}

          {gatewaySupported && waState.status !== 'connected' && (
            <button
              type="button"
              disabled={connecting}
              onClick={() =>
                void handleConnect(
                  waState.status === 'qr' ||
                    waState.status === 'error' ||
                    waState.status === 'connecting' ||
                    (waState.status === 'disconnected' && !waState.hasSavedSession)
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              {connecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <QrCode className="h-3.5 w-3.5" />
              )}
              {waState.status === 'qr' ? 'Rigenera QR' : 'Collega WhatsApp (QR)'}
            </button>
          )}

          <a
            href="https://web.whatsapp.com"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <span>WhatsApp Web esterno</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* CONNECTED: Embedded WhatsApp Web Split Interface inside Zeno */}
      {gatewaySupported && waState.status === 'connected' ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Pane: Synced WhatsApp Chats & Google Contacts */}
          <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white sm:w-80 dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setLeftTab('chats')}
                  className={`flex-1 rounded-md py-1 text-xs font-semibold transition-colors ${
                    leftTab === 'chats'
                      ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  Chat ({waState.chats.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('contacts')}
                  className={`flex-1 rounded-md py-1 text-xs font-semibold transition-colors ${
                    leftTab === 'contacts'
                      ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  Rubrica ({contactsWithPhone.length})
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      leftTab === 'chats' ? 'Cerca chat o messaggi...' : 'Cerca contatto Google...'
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewNumberBox((v) => !v)}
                  title="Scrivi a nuovo numero"
                  className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              {showNewNumberBox && (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                  <input
                    type="tel"
                    value={newNumberInput}
                    onChange={(e) => setNewNumberInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleStartNewNumberChat();
                    }}
                    placeholder="+39 333 1234567"
                    className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleStartNewNumberChat}
                    className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Apri
                  </button>
                </div>
              )}
            </div>

            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {leftTab === 'chats' ? (
                filteredChats.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {waState.chats.length === 0
                      ? 'Sincronizzazione delle chat recenti in corso... Oppure scegli un contatto in Rubrica.'
                      : 'Nessuna chat trovata per questa ricerca.'}
                  </div>
                ) : (
                  filteredChats.map((chat) => {
                    const isActive = activeJid === chat.jid;
                    return (
                      <button
                        key={chat.jid}
                        type="button"
                        onClick={() => {
                          setActiveJid(chat.jid);
                          setActiveTitle(chat.name);
                        }}
                        className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                          isActive
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/35'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          {chat.isGroup ? (
                            <Users className="h-4 w-4" />
                          ) : (
                            chat.name.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {chat.name}
                            </p>
                            {chat.lastTimestamp > 0 && (
                              <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                                {formatWaTime(chat.lastTimestamp)}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {chat.lastMessageText || (chat.isGroup ? 'Gruppo WhatsApp' : chat.jid.split('@')[0])}
                            </p>
                            {chat.unreadCount > 0 && (
                              <span className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1 font-mono text-[10px] font-bold text-white">
                                {chat.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )
              ) : filteredContacts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Nessun contatto Google con numero di telefono. Usa il tasto + in alto per scrivere a qualsiasi numero.
                </div>
              ) : (
                filteredContacts.map((c) => {
                  const jid = phoneToJid(c.phone || '');
                  const isActive = Boolean(jid && activeJid === jid);
                  return (
                    <button
                      key={`${c.source}-${c.resourceName}-${c.phone}`}
                      type="button"
                      onClick={() => {
                        if (!jid) return;
                        setActiveJid(jid);
                        setActiveTitle(c.name);
                      }}
                      className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        isActive
                          ? 'bg-emerald-50/80 dark:bg-emerald-950/35'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {c.name}
                        </p>
                        <p className="truncate font-mono text-[11px] text-slate-500 tabular-nums">
                          {c.phone}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Pane: Live Conversation & Composer */}
          <div className="flex min-w-0 flex-1 flex-col bg-[#EFEAE2] dark:bg-[#0B141A]">
            {!activeJid ? (
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <MessageCircle className="h-7 w-7" />
                </div>
                <h3 className="mt-4 font-display text-base font-bold text-slate-900 dark:text-white">
                  WhatsApp Web collegato in Zeno
                </h3>
                <p className="mt-1 max-w-sm text-xs text-slate-600 dark:text-slate-400">
                  Seleziona una conversazione a sinistra, scegli un collega dalla Rubrica oppure
                  clicca su <strong>+</strong> per scrivere subito a un numero WhatsApp.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {activeJid.endsWith('@g.us') ? (
                        <Users className="h-4 w-4" />
                      ) : (
                        (activeTitle || 'WA').slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {activeTitle || activeJid.split('@')[0]}
                      </p>
                      <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {activeJid.endsWith('@g.us')
                          ? 'Gruppo WhatsApp'
                          : `+${activeJid.split('@')[0]}`}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Message History */}
                <div className="zeno-scroll flex-1 space-y-2 overflow-y-auto px-4 py-4">
                  {loadingMsgs && messages.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-xs text-slate-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Caricamento messaggi...
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="mx-auto max-w-sm rounded-xl border border-slate-200/70 bg-white/90 px-4 py-3 text-center text-xs text-slate-600 shadow-xs dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300">
                      Nessun messaggio recente in memoria per questa chat. Scrivi qui sotto per
                      inviare subito su WhatsApp.
                    </div>
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-xl px-3.5 py-2 text-xs shadow-xs ${
                            msg.fromMe
                              ? 'bg-[#D9FDD3] text-slate-900 dark:bg-emerald-900 dark:text-emerald-50'
                              : 'bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                          }`}
                        >
                          {!msg.fromMe && activeJid.endsWith('@g.us') && (
                            <p className="mb-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                              {msg.senderName}
                            </p>
                          )}
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </p>
                          <p className="mt-1 text-right font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                            {formatWaTime(msg.timestamp)}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Live Composer */}
                <div className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {QUICK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => setComposerText(tpl.text)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendEmbedded();
                        }
                      }}
                      placeholder="Scrivi un messaggio WhatsApp (Invio per spedire)..."
                      className="min-h-[42px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={!composerText.trim() || sending}
                      onClick={() => void handleSendEmbedded()}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Invia
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* NOT CONNECTED YET: Live QR Pairing Inside Zeno + Quick Contacts Fallback */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200 bg-white sm:flex dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cerca contatto o numero..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {filteredContacts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Nessun contatto Google con numero salvato.
                </div>
              ) : (
                filteredContacts.map((c) => {
                  const active = selectedContact?.resourceName === c.resourceName;
                  return (
                    <button
                      key={`${c.source}-${c.resourceName}-${c.phone}`}
                      type="button"
                      onClick={() => {
                        setSelectedContact(c);
                        setPhoneInput(c.phone || '');
                      }}
                      className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {c.name}
                        </p>
                        <p className="truncate font-mono text-[11px] text-slate-500 tabular-nums">
                          {c.phone}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <div className="zeno-scroll flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-2xl space-y-5">
              {/* Embedded QR Code Pairing Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                {checkingGateway ? (
                  <div className="flex items-center gap-3 py-4 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                    <span>Verifica disponibilità server WhatsApp Web...</span>
                  </div>
                ) : gatewaySupported ? (
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                    <div className="flex shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-950">
                      {waState.status === 'qr' && waState.qrDataUrl ? (
                        <img
                          src={waState.qrDataUrl}
                          alt="QR Code WhatsApp Web"
                          className="h-48 w-48 rounded-lg bg-white p-1.5 shadow-xs"
                        />
                      ) : waState.status === 'connecting' ||
                        connecting ||
                        (waState.status === 'qr' && !waState.qrDataUrl) ? (
                        <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 text-slate-500">
                          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
                          <span className="text-xs font-medium">Generazione QR WhatsApp...</span>
                        </div>
                      ) : (
                        <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 text-slate-400">
                          <QrCode className="h-14 w-14 text-emerald-600/80" />
                          <span className="text-center text-[11px]">
                            Clicca "Collega WhatsApp (QR)" per visualizzare il codice
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-3">
                      <div className="flex items-center gap-2">
                        <Smartphone className="h-4 w-4 text-emerald-600" />
                        <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          Usa WhatsApp Web dentro Zeno
                        </h2>
                      </div>

                      <ol className="space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        <li>
                          1. Clicca su <strong>Collega WhatsApp (QR)</strong> qui sotto.
                        </li>
                        <li>
                          2. Sul telefono apri <strong>WhatsApp → Dispositivi collegati → Collega un dispositivo</strong>.
                        </li>
                        <li>
                          3. Inquadra il QR: chat e messaggi appariranno subito dentro Zeno!
                        </li>
                      </ol>

                      {waState.error && (
                        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{waState.error}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={connecting}
                          onClick={() =>
                            void handleConnect(
                              waState.status === 'qr' ||
                                waState.status === 'error' ||
                                waState.status === 'connecting' ||
                                (waState.status === 'disconnected' && !waState.hasSavedSession)
                            )
                          }
                          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {connecting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <QrCode className="h-3.5 w-3.5" />
                          )}
                          {waState.status === 'qr'
                            ? 'Genera nuovo QR'
                            : 'Collega WhatsApp (QR)'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-start gap-3">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                      <div className="min-w-0 flex-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          WhatsApp Web con QR richiede il server Node.js di Zeno
                        </p>
                        <p className="mt-1">
                          Su questo hosting statico non è attivo un server Node.js persistente per
                          mantenere la sessione QR di WhatsApp Web. Puoi usare{' '}
                          <strong>WhatsApp Web esterno</strong> oppure l’invio rapido tramite
                          rubrica qui sotto.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <a
                        href="https://web.whatsapp.com"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Apri WhatsApp Web esterno</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleRetryGateway()}
                        disabled={connecting || checkingGateway}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {connecting || checkingGateway ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        Riprova connessione
                      </button>
                    </div>

                    <details className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-950">
                      <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
                        Collega server Node.js esterno (opzionale)
                      </summary>
                      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        Se hai pubblicato Zeno con <code>npm start</code> su Cloud Run, Railway,
                        Render o VPS, incolla qui il suo URL HTTPS:
                      </p>
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="url"
                          value={gatewayUrlDraft}
                          onChange={(e) => setGatewayUrlDraft(e.target.value)}
                          placeholder="https://server-zeno.tuodominio.it"
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={savingGatewayUrl}
                          onClick={() => void handleSaveGatewayUrl()}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                        >
                          {savingGatewayUrl ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <QrCode className="h-3.5 w-3.5" />
                          )}
                          {savingGatewayUrl ? 'Verifica...' : 'Collega URL'}
                        </button>
                      </div>
                    </details>
                  </div>
                )}
              </div>

              {/* Quick External Composer */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Invio rapido tramite rubrica (senza QR)
                </h3>
                <div className="mt-3 space-y-3">
                  {selectedContact && (
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      <span>
                        Destinatario: <strong>{selectedContact.name}</strong>
                      </span>
                    </div>
                  )}
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="+39 333 1234567"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => setFallbackText(tpl.text)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={3}
                    value={fallbackText}
                    onChange={(e) => setFallbackText(e.target.value)}
                    placeholder="Scrivi un messaggio rapido..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="flex justify-end">
                    <a
                      href={waUrl || '#'}
                      target="_blank"
                      rel="noreferrer"
                      aria-disabled={!targetPhone || !fallbackText.trim()}
                      onClick={(e) => {
                        if (!targetPhone || !fallbackText.trim()) e.preventDefault();
                      }}
                      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors ${
                        targetPhone && fallbackText.trim()
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'cursor-not-allowed bg-emerald-600/50'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Apri in WhatsApp
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
