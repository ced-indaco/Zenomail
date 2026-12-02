import React, { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  Check,
  Eye,
  LogOut,
  Palette,
  Search,
  Settings,
  Sparkles,
  Terminal,
  Type,
  X,
} from 'lucide-react';
import {
  applyThemeToDocument,
  FontId,
  getThemeById,
  ThemeId,
  ZENO_FONTS,
  ZENO_THEMES,
} from './lib/themes';
import {
  clearCachedToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/workspaceAuth';
import {
  listContacts,
  listDirectoryPeople,
  WorkspaceContact,
} from './lib/workspaceApis';
import { getInboxStatus, listThreads, WorkspaceAuthError } from './lib/gmailApi';
import {
  getDesktopNotificationsEnabled,
  getInAppAlertsEnabled,
  getNotificationPermission,
  isEmbeddedIframe,
  isNotificationSupported,
  playNotificationChime,
  requestDesktopNotificationPermission,
  sendDesktopNotification,
  setDesktopNotificationsEnabled,
  setInAppAlertsEnabled,
  updateAppBadge,
} from './lib/notifications';
import { SignInScreen } from './components/SignInScreen';
import { MailView } from './components/MailView';
import { CalendarView } from './components/CalendarView';
import { ContactsView } from './components/ContactsView';
import { TasksView } from './components/TasksView';
import { DriveView } from './components/DriveView';
import { ChatView } from './components/ChatView';
import { MeetView } from './components/MeetView';
import { NotesView } from './components/NotesView';
import { PstViewer } from './components/PstViewer';
import { WhatsAppView } from './components/WhatsAppView';
import { ComposeInitialState, ComposeModal } from './components/ComposeModal';
import {
  ConversationOrder,
  FONT_SCALE_OPTIONS,
  FontScaleId,
  PreviewLinesCount,
  ReadingPaneLayout,
  SettingsModal,
} from './components/SettingsModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAComponents';
import { GeminiPanel } from './components/GeminiPanel';

type ActiveModule =
  | 'mail'
  | 'calendar'
  | 'contacts'
  | 'tasks'
  | 'drive'
  | 'notes'
  | 'chat'
  | 'meet'
  | 'pst'
  | 'whatsapp';

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error';
}

export default function App() {
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeModule, setActiveModule] = useState<ActiveModule>('mail');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [themeId, setThemeId] = useState<ThemeId>(() => {
    try {
      const savedId = localStorage.getItem('zeno_theme_id');
      if (savedId && ZENO_THEMES.some((t) => t.id === savedId)) {
        return savedId as ThemeId;
      }
      if (localStorage.getItem('zeno_theme') === 'dark') {
        return 'officina-dark';
      }
    } catch {
      // ignore
    }
    return 'outlook-classic';
  });

  const [fontId, setFontId] = useState<FontId>(() => {
    try {
      const saved = localStorage.getItem('zeno_font_id');
      if (saved && ZENO_FONTS.some((f) => f.id === saved)) {
        return saved as FontId;
      }
    } catch {
      // ignore
    }
    return 'theme';
  });

  const [fontScale, setFontScale] = useState<FontScaleId>(() => {
    try {
      const saved = localStorage.getItem('zeno_font_scale');
      if (saved === 'sm' || saved === 'md' || saved === 'lg' || saved === 'xl') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'md';
  });

  const [previewLines, setPreviewLines] = useState<PreviewLinesCount>(() => {
    try {
      const saved = Number(localStorage.getItem('zeno_preview_lines'));
      if (saved === 1 || saved === 2 || saved === 3 || saved === 4) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 2;
  });

  const [appearanceTab, setAppearanceTab] = useState<'theme' | 'font'>('theme');

  const [conversationOrder, setConversationOrder] = useState<ConversationOrder>(() => {
    try {
      const saved = localStorage.getItem('zeno_conversation_order');
      if (saved === 'newest-first' || saved === 'oldest-first') return saved;
    } catch {
      // ignore
    }
    return 'oldest-first';
  });

  const [readingPaneLayout, setReadingPaneLayout] = useState<ReadingPaneLayout>(() => {
    try {
      const saved = localStorage.getItem('zeno_reading_pane');
      if (saved === 'right' || saved === 'bottom' || saved === 'hidden') return saved;
    } catch {
      // ignore
    }
    return 'right';
  });

  const [signature, setSignature] = useState<string>(() => {
    try {
      return localStorage.getItem('zeno_signature') || '';
    } catch {
      return '';
    }
  });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [composeInitial, setComposeInitial] = useState<ComposeInitialState | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [draftEventFromMail, setDraftEventFromMail] = useState<{
    summary: string;
    description: string;
    attendees: string;
    startDateTime?: string;
    endDateTime?: string;
    location?: string;
  } | null>(null);
  const [whatsappDraft, setWhatsappDraft] = useState<{
    phone?: string;
    name?: string;
    text?: string;
  } | null>(null);

  const [contacts, setContacts] = useState<WorkspaceContact[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [geminiOpen, setGeminiOpen] = useState(false);
  const [activeMailContext, setActiveMailContext] = useState<{
    subject: string;
    summaryText: string;
  } | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [desktopNotifOn, setDesktopNotifOn] = useState<boolean>(
    () =>
      (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
      getInAppAlertsEnabled()
  );
  const prevUnreadCountRef = useRef<number | null>(null);

  useEffect(() => {
    const theme = getThemeById(themeId);
    applyThemeToDocument(theme, fontId);
    try {
      localStorage.setItem('zeno_theme_id', theme.id);
      localStorage.setItem('zeno_theme', theme.isDark ? 'dark' : 'light');
      localStorage.setItem('zeno_font_id', fontId);
    } catch {
      // ignore
    }
  }, [themeId, fontId]);

  useEffect(() => {
    const opt = FONT_SCALE_OPTIONS.find((o) => o.id === fontScale) || FONT_SCALE_OPTIONS[1];
    document.documentElement.style.fontSize = `${opt.percent}%`;
    try {
      localStorage.setItem('zeno_font_scale', fontScale);
    } catch {
      // ignore
    }
  }, [fontScale]);

  const handleChangeFontScale = (scale: FontScaleId) => {
    setFontScale(scale);
    try {
      localStorage.setItem('zeno_font_scale', scale);
    } catch {
      // ignore
    }
  };

  const handleChangePreviewLines = (lines: PreviewLinesCount) => {
    setPreviewLines(lines);
    try {
      localStorage.setItem('zeno_preview_lines', String(lines));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const unsubscribe = initAuth(
      (u, t) => {
        setUser(u);
        setToken(t);
        setNeedsAuth(false);
      },
      () => {
        setToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3600);
  }, []);

  const handleAuthExpired = useCallback(() => {
    clearCachedToken();
    setToken(null);
    setNeedsAuth(true);
    setAuthError('La sessione Google Workspace è scaduta. Accedi nuovamente per continuare.');
  }, []);

  const loadWorkspaceContacts = useCallback(async () => {
    if (!token) return;
    setLoadingContacts(true);
    try {
      const [personal, directory] = await Promise.all([
        listContacts(token).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return [];
        }),
        listDirectoryPeople(token).catch(() => []),
      ]);
      const seen = new Set<string>();
      const merged: WorkspaceContact[] = [];
      for (const c of [...directory, ...personal]) {
        const key = (c.email || c.resourceName).toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(c);
        }
      }
      setContacts(merged);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        handleAuthExpired();
      }
    } finally {
      setLoadingContacts(false);
    }
  }, [token, handleAuthExpired]);

  useEffect(() => {
    if (token && !needsAuth) {
      loadWorkspaceContacts();
    }
  }, [token, needsAuth, loadWorkspaceContacts]);

  const pollInboxUnread = useCallback(async () => {
    if (!token || needsAuth) return;
    try {
      const { unreadCount: nextCount } = await getInboxStatus(token);
      setUnreadCount(nextCount);
      updateAppBadge(nextCount);

      const prevCount = prevUnreadCountRef.current;
      prevUnreadCountRef.current = nextCount;

      if (prevCount !== null && nextCount > prevCount) {
        const osAllowed =
          getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled();
        const inAppAllowed = getInAppAlertsEnabled();

        if (osAllowed || inAppAllowed) {
          let title = 'Nuove email in arrivo';
          let body = `Hai ${nextCount} messaggi non letti in Posta in arrivo.`;
          try {
            const latest = await listThreads(token, {
              labelIds: ['INBOX'],
              q: 'is:unread',
              maxResults: 1,
            });
            const newest = latest.threads[0]?.lastMessage;
            if (newest) {
              title = `Nuova email da ${newest.fromName}`;
              body = `${newest.subject}${newest.snippet ? ` — ${newest.snippet}` : ''}`;
            }
          } catch {
            // fallback to generic summary
          }
          if (osAllowed) {
            sendDesktopNotification(title, body, () => setActiveModule('mail'));
          }
          if (inAppAllowed) {
            playNotificationChime();
            notify(`${title}: ${body}`, 'success');
          }
        }
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        handleAuthExpired();
      }
    }
  }, [token, needsAuth, handleAuthExpired, notify]);

  useEffect(() => {
    if (!token || needsAuth) {
      prevUnreadCountRef.current = null;
      setUnreadCount(0);
      updateAppBadge(0);
      return;
    }
    void pollInboxUnread();
    const timer = window.setInterval(() => {
      void pollInboxUnread();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [token, needsAuth, refreshTrigger, pollInboxUnread]);

  useEffect(() => {
    if (!settingsOpen) {
      setDesktopNotifOn(
        (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
          getInAppAlertsEnabled()
      );
    }
  }, [settingsOpen]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setToken(result.accessToken);
        setNeedsAuth(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Accesso non riuscito. Verifica i permessi di Google Workspace.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await logout();
    setToken(null);
    setUser(null);
    setNeedsAuth(true);
  };

  const handleSaveSignature = (sig: string) => {
    setSignature(sig);
    try {
      localStorage.setItem('zeno_signature', sig);
    } catch {
      // ignore
    }
  };

  const handleChangeReadingPaneLayout = (layout: ReadingPaneLayout) => {
    setReadingPaneLayout(layout);
    try {
      localStorage.setItem('zeno_reading_pane', layout);
    } catch {
      // ignore
    }
  };

  const handleChangeConversationOrder = (order: ConversationOrder) => {
    setConversationOrder(order);
    try {
      localStorage.setItem('zeno_conversation_order', order);
    } catch {
      // ignore
    }
  };

  const handleOpenCompose = (initial: ComposeInitialState) => {
    setComposeInitial(initial);
    setComposeOpen(true);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveModule('mail');
    setSearchQuery(searchDraft);
  };

  if (needsAuth || !token) {
    return (
      <>
        <SignInScreen
          onSignIn={handleLogin}
          isLoggingIn={isLoggingIn}
          errorMessage={authError}
        />
        <OfflineIndicator />
      </>
    );
  }

  const primaryNavItems: {
    id: ActiveModule;
    label: string;
    title: string;
  }[] = [
    { id: 'mail', label: 'Mail', title: 'Posta Gmail' },
    { id: 'calendar', label: 'Calendar', title: 'Google Calendar' },
    { id: 'contacts', label: 'Contatti', title: 'Contatti e Directory' },
    { id: 'tasks', label: 'Attività', title: 'Google Tasks' },
    { id: 'drive', label: 'Drive', title: 'Google Drive' },
    { id: 'notes', label: 'Note', title: 'Note rapide su Google Drive' },
    { id: 'chat', label: 'Chat', title: 'Google Chat' },
    { id: 'meet', label: 'Meet', title: 'Google Meet' },
  ];

  const toolNavItems: {
    id: ActiveModule;
    label: string;
    title: string;
  }[] = [
    { id: 'pst', label: 'Archivio PST', title: 'Archivio Outlook (.PST)' },
    { id: 'whatsapp', label: 'WhatsApp', title: 'WhatsApp' },
  ];

  const userName = user?.displayName || user?.email || 'Utente Workspace';
  const userEmail = user?.email || '';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      {/* Top Outlook Header Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-6 border-b border-slate-200 bg-white px-4 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white">
        {/* Zone 1: Uploaded Zeno Brand Logo */}
        <div className="flex shrink-0 items-center whitespace-nowrap">
          <img
            src="/assets/aistudio/Zeno_Mail_d5c66c2d.png"
            alt="Zeno"
            className="h-7 w-auto object-contain dark:hidden"
          />
          <img
            src="/assets/aistudio/ZenoFavicon1_9e0c0ab3.png"
            alt="Zeno"
            className="hidden h-7 w-auto rounded object-contain dark:block"
          />
        </div>

        {/* Zone 2: Global Search Bar */}
        <form onSubmit={handleSearchSubmit} className="relative hidden max-w-md flex-1 sm:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Cerca email, mittenti o allegati (es. from:nome has:attachment)..."
            className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-500 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400"
          />
          {searchDraft && (
            <button
              type="button"
              onClick={() => {
                setSearchDraft('');
                setSearchQuery('');
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Pulisci ricerca"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </form>

        {/* Zone 3: Gemini + PWA Install + Account */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setGeminiOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              geminiOpen
                ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Apri assistente Gemini"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="hidden sm:inline">Chiedi a Gemini</span>
          </button>

          {isNotificationSupported() && (
            <button
              type="button"
              onClick={async () => {
                if (desktopNotifOn) {
                  setDesktopNotificationsEnabled(false);
                  setInAppAlertsEnabled(false);
                  setDesktopNotifOn(false);
                  notify('Avvisi e notifiche disattivati.', 'success');
                  return;
                }

                const perm = await requestDesktopNotificationPermission();
                if (perm === 'granted') {
                  setDesktopNotificationsEnabled(true);
                  setInAppAlertsEnabled(true);
                  setDesktopNotifOn(true);
                  sendDesktopNotification(
                    'Zeno — Notifiche desktop attive',
                    'Riceverai un avviso su Windows/macOS all’arrivo di nuovi messaggi.'
                  );
                  playNotificationChime();
                  notify('Notifiche desktop Windows/macOS attivate.', 'success');
                } else {
                  setInAppAlertsEnabled(true);
                  setDesktopNotifOn(true);
                  playNotificationChime();
                  if (isEmbeddedIframe()) {
                    notify(
                      'Avvisi in-app, suono e badge attivati. (Le notifiche di sistema OS richiedono l’apertura diretta su zenomail.it o come App Desktop, fuori dall’anteprima.)',
                      'success'
                    );
                  } else if (perm === 'denied') {
                    notify(
                      'Avvisi in-app e badge attivati. Per i popup di sistema, consenti le notifiche per questo sito nelle impostazioni di Chrome/Safari.',
                      'success'
                    );
                  } else {
                    notify(
                      'Avvisi in-app e badge attivati. Conferma il permesso del browser per ricevere anche i popup di sistema.',
                      'success'
                    );
                  }
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                desktopNotifOn
                  ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/40 dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
              title={
                desktopNotifOn
                  ? 'Avvisi e notifiche attive (clicca per disattivare)'
                  : 'Attiva avvisi e notifiche desktop'
              }
            >
              {desktopNotifOn ? (
                <Bell className="h-3.5 w-3.5" />
              ) : (
                <BellOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">
                {desktopNotifOn ? 'Avvisi on' : 'Avvisi off'}
              </span>
            </button>
          )}

          <PWAInstallButton compact />

          <div className="relative">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={userName}
                  referrerPolicy="no-referrer"
                  className="h-7 w-7 rounded-full object-cover"
                />
              ) : (
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0F6CBD]/10 text-[11px] font-bold text-[#0F6CBD] dark:bg-[#479EF5]/20 dark:text-[#479EF5]">
                  {userName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <span className="hidden max-w-[140px] truncate md:inline">{userName}</span>
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 top-10 z-50 w-64 rounded-xl border border-slate-200 bg-white p-3 text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                <p className="truncate text-sm font-semibold">{userName}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">{userEmail}</p>
                <div className="mt-3 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    Impostazioni & Firma
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Disconnetti account
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Body: Left Outlook App Rail + Active Module */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Text Navigation Column */}
        <nav
          aria-label="Moduli Workspace"
          className="flex w-24 shrink-0 flex-col justify-between border-r border-slate-200 bg-[#EEF2F6] px-2 py-2.5 dark:border-slate-800 dark:bg-slate-950 sm:w-28"
        >
          <div className="flex flex-col gap-1">
            {primaryNavItems.map((item) => {
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  title={item.title}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    active
                      ? 'border-l-2 border-[#0F6CBD] bg-white font-semibold text-[#0F6CBD] shadow-sm dark:border-[#479EF5] dark:bg-slate-800 dark:text-[#479EF5]'
                      : 'font-medium text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  {item.id === 'mail' && unreadCount > 0 && (
                    <span className="ml-1 font-mono text-[11px] font-bold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="my-1.5 h-px w-full bg-slate-300/80 dark:bg-slate-800" />

            {toolNavItems.map((item) => {
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  title={item.title}
                  className={`flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    active
                      ? item.id === 'whatsapp'
                        ? 'border-l-2 border-emerald-600 bg-white font-semibold text-emerald-600 shadow-sm dark:border-emerald-400 dark:bg-slate-800 dark:text-emerald-400'
                        : 'border-l-2 border-[#0F6CBD] bg-white font-semibold text-[#0F6CBD] shadow-sm dark:border-[#479EF5] dark:bg-slate-800 dark:text-[#479EF5]'
                      : 'font-medium text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative flex flex-col gap-1 border-t border-slate-300/80 pt-2 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setThemeMenuOpen((v) => !v)}
              title="Cambia tema e font"
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                themeMenuOpen
                  ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                  : 'text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
              }`}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full border border-slate-300/80"
                style={{ backgroundColor: getThemeById(themeId).accent }}
              />
              <span className="truncate">Temi & Font</span>
            </button>

            {themeMenuOpen && (
              <div className="absolute bottom-10 left-24 z-50 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:left-28">
                <div className="flex items-center border-b border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setAppearanceTab('theme')}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                      appearanceTab === 'theme'
                        ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Palette className="h-3.5 w-3.5" />
                    Colori ({ZENO_THEMES.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAppearanceTab('font')}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                      appearanceTab === 'font'
                        ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Type className="h-3.5 w-3.5" />
                    Font ({ZENO_FONTS.length})
                  </button>
                </div>

                {appearanceTab === 'theme' ? (
                  <div className="zeno-scroll max-h-[60vh] space-y-0.5 overflow-y-auto p-2">
                    {ZENO_THEMES.map((t) => {
                      const active = themeId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setThemeId(t.id);
                            setThemeMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                            active
                              ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span
                              className="h-3 w-3 shrink-0 rounded-full border border-slate-300/80"
                              style={{ backgroundColor: t.accent }}
                            />
                            <span className="truncate">{t.name}</span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="zeno-scroll max-h-[60vh] space-y-0.5 overflow-y-auto p-2">
                    {ZENO_FONTS.map((f) => {
                      const active = fontId === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            setFontId(f.id);
                            setThemeMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            active
                              ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            {f.badge === 'theme' && (
                              <Type className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                            )}
                            {f.badge === 'a11y' && (
                              <Eye className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            )}
                            {f.badge === 'mono' && (
                              <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                            )}
                            <span
                              className="truncate"
                              style={f.cssFamily ? { fontFamily: f.cssFamily } : undefined}
                            >
                              {f.name}
                            </span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Impostazioni"
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <span className="truncate">Impostazioni</span>
            </button>
          </div>
        </nav>

        {/* Active Module Viewport */}
        <main className="min-w-0 flex-1 overflow-hidden">
          {activeModule === 'mail' && (
            <MailView
              token={token}
              userEmail={userEmail}
              searchQuery={searchQuery}
              readingPaneLayout={readingPaneLayout}
              onChangeReadingPaneLayout={handleChangeReadingPaneLayout}
              conversationOrder={conversationOrder}
              onChangeConversationOrder={handleChangeConversationOrder}
              previewLines={previewLines}
              onOpenCompose={handleOpenCompose}
              onScheduleFromEmail={(summary, description, attendees, extra) => {
                setDraftEventFromMail({
                  summary,
                  description,
                  attendees,
                  ...(extra || {}),
                });
                setActiveModule('calendar');
              }}
              onSendToWhatsApp={(text) => {
                setWhatsappDraft({ text });
                setActiveModule('whatsapp');
              }}
              onActiveThreadContextChange={setActiveMailContext}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
              refreshTrigger={refreshTrigger}
            />
          )}

          {activeModule === 'calendar' && (
            <CalendarView
              token={token}
              initialDraftEvent={draftEventFromMail}
              onClearInitialDraftEvent={() => setDraftEventFromMail(null)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'contacts' && (
            <ContactsView
              token={token}
              contacts={contacts}
              loading={loadingContacts}
              onRefresh={loadWorkspaceContacts}
              onComposeTo={(email, name) => {
                handleOpenCompose({
                  mode: 'new',
                  to: name ? `${name} <${email}>` : email,
                  subject: '',
                });
              }}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'tasks' && (
            <TasksView
              token={token}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'drive' && (
            <DriveView
              token={token}
              onAttachToCompose={({ subject, linkHtml, attachment }) => {
                handleOpenCompose({
                  mode: 'new',
                  to: '',
                  subject,
                  quotedHtml: linkHtml,
                  initialAttachments: attachment ? [attachment] : undefined,
                });
              }}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'notes' && (
            <NotesView
              token={token}
              onComposeFromNote={(subject, bodyText) =>
                handleOpenCompose({
                  mode: 'new',
                  to: '',
                  subject,
                  initialBodyText: bodyText,
                })
              }
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'chat' && (
            <ChatView
              token={token}
              contacts={contacts}
              userEmail={userEmail}
              userName={userName}
              onIncomingMessage={(sender, text) => {
                const osAllowed =
                  getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled();
                const inAppAllowed = getInAppAlertsEnabled();
                if (osAllowed) {
                  sendDesktopNotification(`Google Chat · ${sender}`, text, () =>
                    setActiveModule('chat')
                  );
                }
                if (inAppAllowed) {
                  playNotificationChime();
                  notify(`Google Chat · ${sender}: ${text.slice(0, 80)}`, 'success');
                }
              }}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'meet' && (
            <MeetView
              token={token}
              onShareMeetByEmail={(meetUri, code) => {
                handleOpenCompose({
                  mode: 'new',
                  to: '',
                  subject: `Invito Google Meet (${code})`,
                  quotedHtml: `<p>Partecipa alla videoconferenza Google Meet:</p><p><a href="${meetUri}">${meetUri}</a></p>`,
                });
              }}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'pst' && (
            <PstViewer
              token={token}
              onForwardViaGmail={(initial) => handleOpenCompose(initial)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'whatsapp' && (
            <WhatsAppView
              contacts={contacts}
              initialDraft={whatsappDraft}
              onClearInitialDraft={() => setWhatsappDraft(null)}
            />
          )}
        </main>

        {geminiOpen && (
          <GeminiPanel
            token={token}
            activeModuleLabel={
              [...primaryNavItems, ...toolNavItems].find((item) => item.id === activeModule)?.label ||
              'Workspace'
            }
            mailContext={activeModule === 'mail' ? activeMailContext : null}
            onClose={() => setGeminiOpen(false)}
            onUseAsEmail={(text) => {
              handleOpenCompose({
                mode: 'new',
                to: '',
                subject:
                  activeModule === 'mail' && activeMailContext
                    ? `Re: ${activeMailContext.subject}`
                    : '',
                initialBodyText: text,
              });
            }}
            onAuthExpired={handleAuthExpired}
            onNotify={notify}
          />
        )}
      </div>

      {/* Compose Window */}
      <ComposeModal
        open={composeOpen}
        initial={composeInitial}
        token={token}
        signature={signature}
        contacts={contacts}
        onClose={() => setComposeOpen(false)}
        onSent={() => setRefreshTrigger((n) => n + 1)}
        onAuthExpired={handleAuthExpired}
        onNotify={notify}
      />

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        signature={signature}
        onSaveSignature={handleSaveSignature}
        readingPaneLayout={readingPaneLayout}
        onChangeReadingPaneLayout={handleChangeReadingPaneLayout}
        conversationOrder={conversationOrder}
        onChangeConversationOrder={handleChangeConversationOrder}
        previewLines={previewLines}
        onChangePreviewLines={handleChangePreviewLines}
        themeId={themeId}
        onChangeTheme={setThemeId}
        fontId={fontId}
        onChangeFont={setFontId}
        fontScale={fontScale}
        onChangeFontScale={handleChangeFontScale}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 rounded-lg px-4 py-2.5 text-xs font-semibold text-white shadow-lg ${
            toast.type === 'error' ? 'bg-red-600' : 'bg-slate-900 dark:bg-[#0F6CBD]'
          }`}
        >
          {toast.message}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
