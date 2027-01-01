import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  BellOff,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderOpen,
  Globe,
  HardDrive,
  Headset,
  Info,
  LayoutGrid,
  LogOut,
  Mail,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Monitor,
  Palette,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  StickyNote,
  Terminal,
  Type,
  UserPlus,
  Users,
  Video,
  FolderKanban,
  X,
} from 'lucide-react';
import { DeviceModePreference, useDeviceMode } from './lib/deviceMode';
import {
  applyThemeToDocument,
  getThemeById,
  ZENO_FONTS,
  ZENO_THEMES,
} from './lib/themes';
import {
  clearCachedToken,
  googleSignIn,
  initAuth,
  loadSavedAccounts,
  logout,
  refreshAccessToken,
  removeSavedAccount,
  SavedWorkspaceAccount,
  upsertSavedAccount,
} from './lib/workspaceAuth';
import {
  markCollabDraftSent,
  subscribeCollabDraftsList,
  type ZenoCollabDraft,
} from './lib/liveEmailService';
import {
  ChatAppNotConfiguredError,
  createTask,
  DriveFile,
  listChatMessages,
  listChatSpaces,
  listContacts,
  listDirectoryPeople,
  listEvents,
  listTaskLists,
  WorkspaceContact,
} from './lib/workspaceApis';
import {
  ComposePayload,
  deleteDraft,
  detectActiveVacationStatus,
  getInboxStatus,
  getMailboxHistoryId,
  getVacationSettings,
  GmailSendAsAlias,
  listSendAsAliases,
  listThreads,
  modifyThreadLabels,
  sendDraft,
  sendEmail,
  WorkspaceAuthError,
} from './lib/gmailApi';
import { buildSenderOptions } from './lib/senderOptions';
import { getDueScheduledSends, removeScheduledSend } from './lib/scheduledSend';
import { getDueSnoozedEmails, removeSnoozedEmail } from './lib/snoozeService';
import { parseDraggedMail, ZENO_MAIL_MIME } from './lib/zenoDragDrop';
import {
  getLastSignedInEmail,
  loadDriveUserPreferences,
  loadLocalUserPreferences,
  PaneWidths,
  saveDriveUserPreferences,
  saveLocalUserPreferences,
  setLastSignedInEmail,
  UserPreferences,
} from './lib/userPreferences';
import {
  AutoAbsenceType,
  computeOwnEffectiveStatus,
  emailToPresenceId,
  extractEmailDomain,
  fetchPresenceForEmails,
  isInternalWorkspaceDomain,
  isPublicMailDomain,
  normalizeEmailKey,
  PRESENCE_META,
  refreshDomainPresenceOnce,
  releaseActivePresenceTab,
  resolveEffectivePresence,
  setOwnOfflineOnLogout,
  subscribeDomainPresence,
  touchActivePresenceTab,
  upsertOwnPresence,
  ZenoPresenceRecord,
  ZenoPresenceStatus,
} from './lib/presenceService';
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
  setStoredNotificationSounds,
  updateAppBadge,
} from './lib/notifications';
import { SignInScreen } from './components/SignInScreen';
import { MailView } from './components/MailView';
import { CalendarView } from './components/CalendarView';
import { ContactsView } from './components/ContactsView';
import { TasksView } from './components/TasksView';
import { DriveView } from './components/DriveView';
import { ChatView } from './components/ChatView';
import { DetachedChatPopup } from './components/DetachedChatPopup';
import type { DetachedChatTarget } from './components/chatShared';
import { MeetView } from './components/MeetView';
import { RulesView } from './components/RulesView';
import { NotesView } from './components/NotesView';
import { GroupsView } from './components/GroupsView';
import { SheetsView } from './components/SheetsView';
import { DocsView } from './components/DocsView';
import { PstViewer } from './components/PstViewer';
import { WhatsAppView } from './components/WhatsAppView';
import { AppInfoView } from './components/AppInfoModal';
import { ComposeInitialState, ComposeModal } from './components/ComposeModal';
import { SettingsModal } from './components/SettingsModal';
import { UserAvatar } from './components/UserAvatar';
import { OfflineIndicator, PWAInstallButton } from './components/PWAComponents';
import { GeminiPanel } from './components/GeminiPanel';
import { GeminiView } from './components/GeminiView';
import { GeminiIaHubView } from './components/GeminiIaHubView';
import { SupportView } from './components/SupportView';
import { ThreadsView } from './components/ThreadsView';
import { PortalView } from './components/PortalView';
import { MyDayPanel } from './components/MyDayPanel';
import {
  CommandPaletteModal,
  PaletteModuleId,
} from './components/CommandPaletteModal';
import {
  FollowUpItem,
  getFollowUpPresets,
  loadFollowUps,
  saveFollowUp,
  syncFollowUpsWithGmail,
  updateFollowUp,
} from './lib/followUpService';
import {
  getSyncDefaultHelpdeskRole,
  resolveUserHelpdeskRole,
  subscribeTickets,
  testHelpdeskFirestoreConnection,
  UserHelpdeskRole,
} from './lib/helpdeskService';
import { subscribeSharedThreads } from './lib/sharedThreadsService';
import {
  caseMatchesThreadId,
  classifyEmailForLifecycle,
  createOrReplaceEmailLifecycle,
  DEFAULT_LIFECYCLE_TEMPLATES,
  recordLifecycleOutboundReply,
  subscribeEmailLifecycles,
  subscribeLifecycleTemplates,
  type ZenoEmailLifecycle,
  type ZenoLifecycleTemplate,
} from './lib/lifecycleService';
import { LifecycleView } from './components/LifecycleView';
import { LifecycleTemplateModal } from './components/LifecycleTemplateModal';
import { LocalEmailLaunchModal } from './components/LocalEmailLaunchModal';
import {
  clearPendingLocalLaunchFile,
  getPendingLocalLaunchFile,
  LocalLaunchFileRequest,
  setAuthenticatedLaunchWindow,
  subscribeLocalLaunchFile,
} from './lib/localLaunchQueue';

function isDefaultGooglePhotoUrl(url?: string | null): boolean {
  const clean = (url || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.includes('/a/default-user') ||
    clean.includes('/aaaaaaaaaaa/') ||
    clean.includes('s2/profiles/images/silhouette')
  );
}

function cleanUsablePhotoUrl(url?: string | null): string | undefined {
  const trimmed = (url || '').trim();
  if (!trimmed || isDefaultGooglePhotoUrl(trimmed)) return undefined;
  return trimmed;
}

async function fetchSelfProfilePhoto(accessToken: string): Promise<{
  email?: string;
  name?: string;
  photoUrl?: string;
}> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const [meData, userInfoData] = await Promise.all([
    fetch(
      'https://people.googleapis.com/v1/people/me?personFields=names,emailAddresses,photos',
      { headers }
    )
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null),
    fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null),
  ]);

  const rawPhotos: {
    url?: string;
    default?: boolean;
    metadata?: { primary?: boolean };
  }[] = Array.isArray(meData?.photos) ? meData.photos : [];
  const mePhoto = rawPhotos
    .filter(
      (p) =>
        p &&
        typeof p.url === 'string' &&
        !p.default &&
        Boolean(cleanUsablePhotoUrl(p.url))
    )
    .sort(
      (a, b) =>
        Number(Boolean(b.metadata?.primary)) - Number(Boolean(a.metadata?.primary))
    )[0]?.url;

  const userInfoPhoto =
    typeof userInfoData?.picture === 'string'
      ? cleanUsablePhotoUrl(userInfoData.picture)
      : undefined;
  const email = (
    (typeof userInfoData?.email === 'string' ? userInfoData.email : '') ||
    (typeof meData?.emailAddresses?.[0]?.value === 'string'
      ? meData.emailAddresses[0].value
      : '')
  )
    .trim()
    .toLowerCase();
  const name = (
    (typeof userInfoData?.name === 'string' ? userInfoData.name : '') ||
    (typeof meData?.names?.[0]?.displayName === 'string'
      ? meData.names[0].displayName
      : '')
  ).trim();

  return {
    email: email || undefined,
    name: name || undefined,
    photoUrl: userInfoPhoto || cleanUsablePhotoUrl(mePhoto),
  };
}

function resolveAccountPhotoUrl(
  user: User | null,
  userEmail: string,
  contacts: WorkspaceContact[],
  savedAccounts: SavedWorkspaceAccount[]
): string | undefined {
  const normEmail = userEmail.trim().toLowerCase();
  if (normEmail) {
    const fromContacts = cleanUsablePhotoUrl(
      contacts.find(
        (c) =>
          Boolean(cleanUsablePhotoUrl(c.photoUrl)) &&
          c.email.trim().toLowerCase() === normEmail
      )?.photoUrl
    );
    if (fromContacts) return fromContacts;
  }
  const fromUser = cleanUsablePhotoUrl(user?.photoURL);
  if (fromUser) return fromUser;
  const fromProvider = cleanUsablePhotoUrl(
    user?.providerData?.find((p) => p && cleanUsablePhotoUrl(p.photoURL))?.photoURL
  );
  if (fromProvider) return fromProvider;
  if (normEmail) {
    const fromSaved = cleanUsablePhotoUrl(
      savedAccounts.find(
        (a) =>
          Boolean(cleanUsablePhotoUrl(a.photoUrl)) &&
          a.email.trim().toLowerCase() === normEmail
      )?.photoUrl
    );
    if (fromSaved) return fromSaved;
  }
  return undefined;
}

type ActiveModule =
  | 'mail'
  | 'calendar'
  | 'contacts'
  | 'groups'
  | 'tasks'
  | 'drive'
  | 'sheets'
  | 'docs'
  | 'notes'
  | 'chat'
  | 'meet'
  | 'rules'
  | 'threads'
  | 'lifecycle'
  | 'portal'
  | 'support'
  | 'gemini'
  | 'gemini-ia'
  | 'pst'
  | 'whatsapp'
  | 'info';

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error';
}

interface ChatPopupItem {
  id: string;
  senderLabel: string;
  spaceName?: string;
  spaceTitle?: string;
  previewText: string;
  isNewChat?: boolean;
  createdAt: number;
}

export default function App() {
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedWorkspaceAccount[]>(() =>
    loadSavedAccounts()
  );
  const [sendAsAliasRecords, setSendAsAliasRecords] = useState<GmailSendAsAlias[]>([]);

  useEffect(() => {
    if (!token) {
      setSendAsAliasRecords([]);
      return;
    }
    let cancelled = false;
    void listSendAsAliases(token)
      .then((aliases) => {
        if (!cancelled) setSendAsAliasRecords(Array.isArray(aliases) ? aliases : []);
      })
      .catch(() => {
        if (!cancelled) setSendAsAliasRecords([]);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const authUserEmail = user?.email || '';
  const authUserName = user?.displayName || user?.email || 'Utente Workspace';

  const senderOptions = useMemo(() => {
    try {
      return buildSenderOptions({
        userEmail: authUserEmail,
        userName: authUserName,
        sendAsAliases: sendAsAliasRecords,
        savedAccounts,
      });
    } catch {
      const clean = authUserEmail.trim().toLowerCase();
      return clean
        ? [
            {
              email: clean,
              displayName: authUserName.trim(),
              source: 'primary' as const,
              isPrimary: true,
              isVerified: true,
            },
          ]
        : [];
    }
  }, [authUserEmail, authUserName, sendAsAliasRecords, savedAccounts]);

  const [activeModule, setActiveModule] = useState<ActiveModule>('mail');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [autoMailSyncTick, setAutoMailSyncTick] = useState(0);
  const [scheduledRefreshTick, setScheduledRefreshTick] = useState(0);
  const [snoozeRefreshTick, setSnoozeRefreshTick] = useState(0);
  const [draftDirtyTick, setDraftDirtyTick] = useState(0);
  const [openThreadRequest, setOpenThreadRequest] = useState<{
    threadId: string;
    nonce: number;
  } | null>(null);
  const [openLocalEmailFileRequest, setOpenLocalEmailFileRequest] =
    useState<LocalLaunchFileRequest | null>(null);
  const [openChatRequest, setOpenChatRequest] = useState<{
    email?: string;
    name?: string;
    spaceName?: string;
    nonce: number;
  } | null>(null);
  const [detachedChat, setDetachedChat] = useState<DetachedChatTarget | null>(null);
  const [detachedChatMinimized, setDetachedChatMinimized] = useState(false);
  const [detachedChatUnread, setDetachedChatUnread] = useState(0);
  const detachedChatRef = useRef<{ spaceName: string; minimized: boolean } | null>(null);
  detachedChatRef.current = detachedChat
    ? { spaceName: detachedChat.space.name, minimized: detachedChatMinimized }
    : null;
  const [lifecycles, setLifecycles] = useState<ZenoEmailLifecycle[]>([]);
  const lifecyclesRef = useRef<ZenoEmailLifecycle[]>([]);
  const [lifecycleTemplates, setLifecycleTemplates] = useState<ZenoLifecycleTemplate[]>(
    DEFAULT_LIFECYCLE_TEMPLATES
  );
  const lifecycleTemplatesRef = useRef<ZenoLifecycleTemplate[]>(DEFAULT_LIFECYCLE_TEMPLATES);
  const [openLifecycleCaseRequest, setOpenLifecycleCaseRequest] = useState<{
    caseId: string;
    nonce: number;
  } | null>(null);
  const [lifecycleStudioState, setLifecycleStudioState] = useState<{
    open: boolean;
    initialTemplateId?: string;
  }>({ open: false });

  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadLocalUserPreferences(getLastSignedInEmail())
  );
  const [appearanceTab, setAppearanceTab] = useState<'theme' | 'font'>('theme');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsFocusSection, setSettingsFocusSection] = useState<'general' | 'ooo'>('general');
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [presenceMenuOpen, setPresenceMenuOpen] = useState(false);

  const {
    preference: deviceModePref,
    setPreference: setDeviceModePref,
    detectedType: detectedDeviceType,
    isMobile,
  } = useDeviceMode();
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileThemeModalOpen, setMobileThemeModalOpen] = useState(false);

  // Zeno Presence state ("manualBusy" always resets on logout)
  const [manualBusy, setManualBusy] = useState(false);
  const [inCalendarMeeting, setInCalendarMeeting] = useState(false);
  const [manualMeetCallUntilMs, setManualMeetCallUntilMs] = useState(0);
  const [autoAbsenceType, setAutoAbsenceType] = useState<AutoAbsenceType>('none');
  const [autoAbsenceUntil, setAutoAbsenceUntil] = useState(0);
  const [presenceRecordsByHash, setPresenceRecordsByHash] = useState<
    Record<string, ZenoPresenceRecord>
  >({});
  const [emailToHashMap, setEmailToHashMap] = useState<Record<string, string>>({});
  const [discoveredPresenceEmails, setDiscoveredPresenceEmails] = useState<string[]>([]);
  const [presenceTick, setPresenceTick] = useState(0);

  const [composeSessions, setComposeSessions] = useState<
    {
      id: string;
      initial: ComposeInitialState;
      isMinimized: boolean;
      zOrder: number;
    }[]
  >([]);
  const composeZCounterRef = useRef(110);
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
  const [chatPopups, setChatPopups] = useState<ChatPopupItem[]>([]);
  const [geminiOpen, setGeminiOpen] = useState(false);
  const [myDayOpen, setMyDayOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zeno_myday_open') === 'true';
    } catch {
      return false;
    }
  });
  const [navDropHoverId, setNavDropHoverId] = useState<ActiveModule | null>(null);
  const [activeMailContext, setActiveMailContext] = useState<{
    subject: string;
    summaryText: string;
  } | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatUnreadBySpace, setChatUnreadBySpace] = useState<Record<string, number>>({});
  const [desktopNotifOn, setDesktopNotifOn] = useState<boolean>(
    () =>
      (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
      getInAppAlertsEnabled()
  );
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>(() =>
    loadFollowUps(getLastSignedInEmail() || '')
  );
  const [targetFolderRequest, setTargetFolderRequest] = useState<{
    folderId: string;
    nonce: number;
  } | null>(null);
  const [focusNewTaskNonce, setFocusNewTaskNonce] = useState(0);
  const [openDriveFileRequest, setOpenDriveFileRequest] = useState<{
    file: DriveFile;
    nonce: number;
  } | null>(null);
  const [helpdeskRole, setHelpdeskRole] = useState<UserHelpdeskRole>({
    isOperator: false,
    isHelpdeskAdmin: false,
    isGroupMemberInGoogle: false,
  });
  const [supportNewCount, setSupportNewCount] = useState(0);
  const [openThreadsCount, setOpenThreadsCount] = useState(0);
  const [openSharedThreadRequest, setOpenSharedThreadRequest] = useState<{
    threadDocId: string;
    nonce: number;
  } | null>(null);

  const [collabDrafts, setCollabDrafts] = useState<ZenoCollabDraft[]>([]);

  interface PendingSendItem {
    id: string;
    payload: ComposePayload;
    followUpDays?: number;
    activeDraftId?: string;
    collabDraftId?: string;
    liveBlockIds?: string[];
    sessionInitial: ComposeInitialState;
    secondsLeft: number;
  }
  const [pendingSend, setPendingSend] = useState<PendingSendItem | null>(null);
  const pendingSendRef = useRef<PendingSendItem | null>(null);
  pendingSendRef.current = pendingSend;
  const prevUnreadCountRef = useRef<number | null>(null);
  const prevInboxTotalRef = useRef<number | null>(null);
  const prevInboxHistoryIdRef = useRef<string | null>(null);
  const lastFocusPollAtRef = useRef<number>(0);
  const drivePrefsFileIdRef = useRef<string | null>(null);
  const loadedEmailRef = useRef<string>('');
  const driveSyncTimerRef = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(token);
  const userEmailRef = useRef<string>('');
  const activeModuleRef = useRef<ActiveModule>(activeModule);
  const activeChatSpaceRef = useRef<string | null>(null);
  const chatLastSeenMsgRef = useRef<Record<string, string>>({});
  const chatBaselineReadyRef = useRef(false);
  const chatNotifiedMsgNamesRef = useRef<Set<string>>(new Set());
  const chatPopupTimersRef = useRef<Record<string, number>>({});
  const chatUnavailableRef = useRef(false);
  const sendingScheduledIdsRef = useRef<Set<string>>(new Set());
  const wakingSnoozeIdsRef = useRef<Set<string>>(new Set());
  const autoAbsenceTypeRef = useRef<AutoAbsenceType>(autoAbsenceType);
  const autoAbsenceUntilRef = useRef<number>(autoAbsenceUntil);
  const oooAbsencePrefRef = useRef<'ferie' | 'malattia' | 'other'>(preferences.oooAbsenceType);
  const [sessionRefreshNeeded, setSessionRefreshNeeded] = useState(false);
  const [refreshingSession, setRefreshingSession] = useState(false);
  const lastActivityAtRef = useRef<number>(Date.now());
  const sessionTimeoutMinutesRef = useRef<number>(preferences.sessionTimeoutMinutes);
  const presenceMenuContainerRef = useRef<HTMLDivElement>(null);
  const profileMenuContainerRef = useRef<HTMLDivElement>(null);
  const themeMenuContainerRef = useRef<HTMLDivElement>(null);
  const navScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!presenceMenuOpen && !profileMenuOpen && !themeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        presenceMenuOpen &&
        presenceMenuContainerRef.current &&
        !presenceMenuContainerRef.current.contains(target)
      ) {
        setPresenceMenuOpen(false);
      }
      if (
        profileMenuOpen &&
        profileMenuContainerRef.current &&
        !profileMenuContainerRef.current.contains(target)
      ) {
        setProfileMenuOpen(false);
      }
      if (
        themeMenuOpen &&
        themeMenuContainerRef.current &&
        !themeMenuContainerRef.current.contains(target)
      ) {
        setThemeMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPresenceMenuOpen(false);
        setProfileMenuOpen(false);
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [presenceMenuOpen, profileMenuOpen, themeMenuOpen]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    userEmailRef.current = (user?.email || '').trim().toLowerCase();
  }, [user?.email]);

  useEffect(() => {
    activeModuleRef.current = activeModule;
  }, [activeModule]);

  useEffect(() => {
    let active = true;
    void getPendingLocalLaunchFile().then((pending) => {
      if (active && pending) {
        setOpenLocalEmailFileRequest(pending);
        setActiveModule('mail');
      }
    });
    const unsub = subscribeLocalLaunchFile((req) => {
      setOpenLocalEmailFileRequest(req);
      setActiveModule('mail');
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    setAuthenticatedLaunchWindow(Boolean(token && !needsAuth));
  }, [token, needsAuth]);

  useEffect(() => {
    autoAbsenceTypeRef.current = autoAbsenceType;
    autoAbsenceUntilRef.current = autoAbsenceUntil;
  }, [autoAbsenceType, autoAbsenceUntil]);

  useEffect(() => {
    oooAbsencePrefRef.current = preferences.oooAbsenceType;
  }, [preferences.oooAbsenceType]);

  useEffect(() => {
    const theme = getThemeById(preferences.themeId);
    applyThemeToDocument(
      theme,
      preferences.fontId,
      preferences.customColors,
      preferences.uiFontSizePct,
      preferences.customBackground
    );
  }, [
    preferences.themeId,
    preferences.fontId,
    preferences.customColors,
    preferences.uiFontSizePct,
    preferences.customBackground,
  ]);

  useEffect(() => {
    setStoredNotificationSounds(
      preferences.notificationSoundId,
      preferences.chatNotificationSoundId
    );
  }, [preferences.notificationSoundId, preferences.chatNotificationSoundId]);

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
    return () => {
      unsubscribe();
      if (driveSyncTimerRef.current) {
        window.clearTimeout(driveSyncTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    void testHelpdeskFirestoreConnection();
  }, []);

  useEffect(() => {
    const email = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !email) {
      setHelpdeskRole({
        isOperator: false,
        isHelpdeskAdmin: false,
        isGroupMemberInGoogle: false,
      });
      setSupportNewCount(0);
      return;
    }

    setHelpdeskRole(getSyncDefaultHelpdeskRole(email));
    let cancelled = false;
    void resolveUserHelpdeskRole(token, email)
      .then((role) => {
        if (!cancelled) setHelpdeskRole(role);
      })
      .catch(() => {
        // Fallback already covers default operators
      });

    return () => {
      cancelled = true;
    };
  }, [token, needsAuth, user?.email]);

  useEffect(() => {
    const email = (user?.email || '').trim().toLowerCase();
    const uid = user?.uid || '';
    const canViewAllTickets = helpdeskRole.isOperator || helpdeskRole.isHelpdeskAdmin;
    if (!token || needsAuth || !email || !uid || !canViewAllTickets) {
      setSupportNewCount(0);
      return;
    }

    const unsub = subscribeTickets({
      isOperator: helpdeskRole.isOperator,
      canViewAll: true,
      userUid: uid,
      onUpdate: (tickets) => {
        setSupportNewCount(tickets.filter((t) => t.status === 'nuovo').length);
      },
      onError: () => {
        setSupportNewCount(0);
      },
    });

    return () => {
      unsub();
    };
  }, [token, needsAuth, user?.email, user?.uid, helpdeskRole.isOperator, helpdeskRole.isHelpdeskAdmin]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.scrollTop = 0;
      document.documentElement.scrollLeft = 0;
      document.body.scrollTop = 0;
      document.body.scrollLeft = 0;
    }
  }, [activeModule, needsAuth]);

  useEffect(() => {
    const email = (user?.email || '').trim().toLowerCase();
    const uid = user?.uid || '';
    if (!token || needsAuth || !email || !uid) {
      setOpenThreadsCount(0);
      return;
    }

    const unsub = subscribeSharedThreads({
      userEmail: email,
      onUpdate: (threads) => {
        setOpenThreadsCount(threads.filter((t) => t.status === 'aperto').length);
      },
      onError: () => {
        setOpenThreadsCount(0);
      },
    });

    return () => {
      unsub();
    };
  }, [token, needsAuth, user?.email, user?.uid]);

  useEffect(() => {
    lifecyclesRef.current = lifecycles;
  }, [lifecycles]);

  useEffect(() => {
    lifecycleTemplatesRef.current = lifecycleTemplates;
  }, [lifecycleTemplates]);

  useEffect(() => {
    const email = user?.email || '';
    const uid = user?.uid || '';
    if (!token || needsAuth || !email || !uid || !user?.emailVerified) {
      setCollabDrafts([]);
      return;
    }
    return subscribeCollabDraftsList(uid, email, setCollabDrafts);
  }, [token, needsAuth, user?.email, user?.uid, user?.emailVerified]);

  useEffect(() => {
    const email = user?.email || '';
    const uid = user?.uid || '';
    if (!token || needsAuth || !email || !uid || !user?.emailVerified) {
      setLifecycles([]);
      setLifecycleTemplates(DEFAULT_LIFECYCLE_TEMPLATES);
      return;
    }

    const unsubCases = subscribeEmailLifecycles({
      onUpdate: (items) => {
        setLifecycles(items);
      },
      onError: () => {
        // Keep last consistent list on transient listener interruption
      },
    });
    const unsubTemplates = subscribeLifecycleTemplates({
      onUpdate: (templates) => {
        setLifecycleTemplates(templates.length > 0 ? templates : DEFAULT_LIFECYCLE_TEMPLATES);
      },
      onError: () => {
        // Fallback to currently loaded or default templates
      },
    });

    return () => {
      unsubCases();
      unsubTemplates();
    };
  }, [token, needsAuth, user?.email, user?.uid, user?.emailVerified]);

  const openLifecyclesCount = useMemo(
    () => lifecycles.filter((item) => !item.isClosed).length,
    [lifecycles]
  );

  useEffect(() => {
    sessionTimeoutMinutesRef.current = preferences.sessionTimeoutMinutes;
  }, [preferences.sessionTimeoutMinutes]);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3600);
  }, []);

  const handleAuthExpired = useCallback(() => {
    const timeoutMs = (sessionTimeoutMinutesRef.current || 60) * 60_000;
    const idleMs = Date.now() - lastActivityAtRef.current;
    clearCachedToken();

    // If user is still within their configured session timeout window (e.g. 90-150 min),
    // keep the active workspace intact and prompt a 1-click Google OAuth token renewal.
    if (userEmailRef.current && idleMs < timeoutMs) {
      setSessionRefreshNeeded(true);
      return;
    }

    setToken(null);
    setSessionRefreshNeeded(false);
    setNeedsAuth(true);
    loadedEmailRef.current = '';
    setAuthError('La sessione Google Workspace è scaduta. Accedi nuovamente per continuare.');
  }, []);

  // Global keyboard shortcut for Command Palette (Ctrl+K / ⌘K)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Undo Send (Annulla Invio) Handlers
  const handleCancelPendingSend = useCallback(() => {
    const current = pendingSendRef.current;
    if (!current) return;
    composeZCounterRef.current += 1;
    setComposeSessions((prev) => [
      ...prev,
      {
        id: `compose-restored-${Date.now()}`,
        initial: current.sessionInitial,
        isMinimized: false,
        zOrder: composeZCounterRef.current,
      },
    ]);
    setPendingSend(null);
    notify('Invio annullato. La bozza è ancora disponibile.', 'success');
  }, [notify]);

  const handleDispatchPendingSendImmediate = useCallback(
    async (overrideItem?: PendingSendItem) => {
      const current = overrideItem || pendingSendRef.current;
      const curToken = tokenRef.current;
      if (!current || !curToken) return;
      setPendingSend((prev) => (prev?.id === current.id ? null : prev));
      try {
      const res = await sendEmail(curToken, current.payload);
      if (current.collabDraftId) {
        void markCollabDraftSent(
          current.collabDraftId,
          res?.threadId || '',
          current.liveBlockIds
        ).catch(() => {});
      }
      if (current.activeDraftId) {
        await deleteDraft(curToken, current.activeDraftId).catch(() => {});
        setDraftDirtyTick((n) => n + 1);
      }
      if (current.followUpDays && res?.threadId && userEmailRef.current) {
        const preset =
          getFollowUpPresets().find((p) => p.days === current.followUpDays) ||
          getFollowUpPresets()[2];
        const remindAt = preset
          ? preset.remindAt
          : Date.now() + current.followUpDays * 24 * 60 * 60 * 1000;
        const uEmail = userEmailRef.current;
        saveFollowUp(uEmail, {
          id: `fup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userEmail: uEmail,
          threadId: res.threadId,
          sentMessageId: res.id,
          to: current.payload.to,
          subject: current.payload.subject || '(senza oggetto)',
          snippet: current.payload.htmlBody.replace(/<[^>]+>/g, ' ').slice(0, 140),
          sentAt: Date.now(),
          remindAt,
          status: 'waiting',
          createdAt: Date.now(),
        });
        setFollowUps(loadFollowUps(uEmail));
        notify(
          `Email inviata · Follow-up attivo (promemoria tra ${current.followUpDays} ${
            current.followUpDays === 1 ? 'giorno' : 'giorni'
          }).`,
          'success'
        );
      } else {
        notify('Email inviata tramite Google Workspace.', 'success');
      }
      if (res?.threadId) {
        const matchedCase = lifecyclesRef.current.find(
          (item) => item.gmailThreadId === res.threadId && !item.isClosed
        );
        if (matchedCase) {
          const tpl =
            lifecycleTemplatesRef.current.find((t) => t.id === matchedCase.templateId) ||
            DEFAULT_LIFECYCLE_TEMPLATES.find((t) => t.id === matchedCase.templateId) ||
            lifecycleTemplatesRef.current[0] ||
            DEFAULT_LIFECYCLE_TEMPLATES[0];
          const plainSnippet = current.payload.htmlBody
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 180);
          void recordLifecycleOutboundReply({
            item: matchedCase,
            template: tpl,
            sentAtMs: Date.now(),
            snippet: plainSnippet,
          })
            .then((outcome) => {
              if (outcome.advancedToLabel) {
                notify(
                  `Lifecycle aggiornato automaticamente → ${outcome.advancedToLabel}`,
                  'success'
                );
              }
            })
            .catch(() => {});
        }
      }
      setRefreshTrigger((n) => n + 1);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        handleAuthExpired();
      } else {
        notify(err instanceof Error ? err.message : 'Invio non riuscito.', 'error');
      }
    }
  }, [notify, handleAuthExpired]);

  // Countdown timer for Undo Send
  useEffect(() => {
    if (!pendingSend) return;
    if (pendingSend.secondsLeft <= 1) {
      void handleDispatchPendingSendImmediate();
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingSend((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [pendingSend, handleDispatchPendingSendImmediate]);

  // Background Follow-up Monitor (syncs thread replies and detects overdue reminders)
  useEffect(() => {
    if (!token || !user?.email) return;
    const uEmail = user.email.toLowerCase().trim();
    setFollowUps(loadFollowUps(uEmail));

    const syncLoop = async () => {
      try {
        const { items, newlyDue } = await syncFollowUpsWithGmail(token, uEmail);
        setFollowUps(items);
        for (const f of newlyDue) {
          playNotificationChime('mail');
          sendDesktopNotification(
            'Zeno Mail · Follow-up scaduto',
            `Nessuna risposta da ${f.to} per "${f.subject}".`
          );
          notify(`Follow-up scaduto: nessuna risposta da ${f.to}`, 'error');
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) handleAuthExpired();
      }
    };

    const interval = window.setInterval(syncLoop, 45_000);
    const timeout = window.setTimeout(syncLoop, 4_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [token, user?.email, notify, handleAuthExpired]);

  const persistPreferences = useCallback((next: UserPreferences) => {
    const email = userEmailRef.current;
    if (!email) return;
    saveLocalUserPreferences(email, next);
    const currentToken = tokenRef.current;
    if (!currentToken) return;
    if (driveSyncTimerRef.current) {
      window.clearTimeout(driveSyncTimerRef.current);
    }
    driveSyncTimerRef.current = window.setTimeout(async () => {
      try {
        const savedId = await saveDriveUserPreferences(
          currentToken,
          email,
          next,
          drivePrefsFileIdRef.current
        );
        if (savedId) {
          drivePrefsFileIdRef.current = savedId;
        }
      } catch {
        // local storage already persisted; Drive retry happens on next change
      }
    }, 1200);
  }, []);

  const updatePreferences = useCallback(
    (patch: Partial<UserPreferences>) => {
      setPreferences((prev) => {
        const next: UserPreferences = {
          ...prev,
          ...patch,
          updatedAt: Date.now(),
        };
        persistPreferences(next);
        return next;
      });
    },
    [persistPreferences]
  );

  const updatePaneWidths = useCallback(
    (patch: Partial<PaneWidths>) => {
      setPreferences((prev) => {
        const next: UserPreferences = {
          ...prev,
          paneWidths: {
            ...prev.paneWidths,
            ...patch,
          },
          updatedAt: Date.now(),
        };
        persistPreferences(next);
        return next;
      });
    },
    [persistPreferences]
  );

  useEffect(() => {
    const email = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !email) return;
    if (loadedEmailRef.current === email) return;

    loadedEmailRef.current = email;
    setLastSignedInEmail(email);
    setSavedAccounts(
      upsertSavedAccount({
        email,
        displayName: user?.displayName,
        photoUrl:
          cleanUsablePhotoUrl(user?.photoURL) ||
          cleanUsablePhotoUrl(
            user?.providerData?.find((p) => cleanUsablePhotoUrl(p?.photoURL))?.photoURL
          ),
      })
    );

    const localPrefs = loadLocalUserPreferences(email);
    setPreferences(localPrefs);

    let cancelled = false;
    void (async () => {
      try {
        const { fileId, prefs: drivePrefs } = await loadDriveUserPreferences(token, email);
        if (cancelled) return;
        drivePrefsFileIdRef.current = fileId;
        if (drivePrefs && drivePrefs.updatedAt > localPrefs.updatedAt) {
          setPreferences(drivePrefs);
          saveLocalUserPreferences(email, drivePrefs);
        } else if (!fileId && localPrefs.updatedAt > 0) {
          const createdId = await saveDriveUserPreferences(token, email, localPrefs, null);
          if (!cancelled && createdId) {
            drivePrefsFileIdRef.current = createdId;
          }
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleAuthExpired();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, needsAuth, user?.email, handleAuthExpired]);

  const loadWorkspaceContacts = useCallback(async () => {
    if (!token) return;
    setLoadingContacts(true);
    try {
      const [personal, directory, selfProfile] = await Promise.all([
        listContacts(token).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return [];
        }),
        listDirectoryPeople(token).catch(() => []),
        fetchSelfProfilePhoto(token),
      ]);
      const byKey = new Map<string, WorkspaceContact>();
      const mergeContact = (c: WorkspaceContact) => {
        const key = (c.email || c.resourceName).trim().toLowerCase();
        if (!key) return;
        const normalizedPhoto = cleanUsablePhotoUrl(c.photoUrl);
        const existing = byKey.get(key);
        if (!existing) {
          byKey.set(key, {
            ...c,
            email: c.email.trim(),
            photoUrl: normalizedPhoto,
          });
          return;
        }
        const existingPhoto = cleanUsablePhotoUrl(existing.photoUrl);
        byKey.set(key, {
          ...existing,
          name: existing.name || c.name,
          phone: existing.phone || c.phone,
          organization: existing.organization || c.organization,
          jobTitle: existing.jobTitle || c.jobTitle,
          photoUrl: existingPhoto || normalizedPhoto,
        });
      };

      for (const c of [...personal, ...directory]) {
        mergeContact(c);
      }

      const activeEmail = (userEmailRef.current || '').trim().toLowerCase();
      const selfEmail = selfProfile.email || activeEmail;
      if (
        selfEmail &&
        selfProfile.photoUrl &&
        (!activeEmail || selfEmail === activeEmail)
      ) {
        const existingSelf = byKey.get(selfEmail);
        if (existingSelf) {
          byKey.set(selfEmail, {
            ...existingSelf,
            name: existingSelf.name || selfProfile.name || selfEmail,
            photoUrl: selfProfile.photoUrl,
          });
        } else {
          byKey.set(selfEmail, {
            resourceName: 'people/me',
            name: selfProfile.name || selfEmail,
            email: selfEmail,
            photoUrl: selfProfile.photoUrl,
            source: 'directory',
          });
        }
        setSavedAccounts(
          upsertSavedAccount({
            email: selfEmail,
            displayName: selfProfile.name || undefined,
            photoUrl: selfProfile.photoUrl,
          })
        );
      }

      setContacts(Array.from(byKey.values()));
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
      const [{ unreadCount: nextCount, totalCount: nextTotal }, nextHistoryId] = await Promise.all([
        getInboxStatus(token),
        getMailboxHistoryId(token).catch(() => undefined),
      ]);
      setUnreadCount(nextCount);

      const prevCount = prevUnreadCountRef.current;
      const prevTotal = prevInboxTotalRef.current;
      const prevHistoryId = prevInboxHistoryIdRef.current;
      prevUnreadCountRef.current = nextCount;
      prevInboxTotalRef.current = nextTotal;
      if (nextHistoryId) {
        prevInboxHistoryIdRef.current = nextHistoryId;
      }

      const historyChanged = Boolean(
        prevHistoryId !== null && nextHistoryId && nextHistoryId !== prevHistoryId
      );
      if (
        (prevCount !== null && nextCount !== prevCount) ||
        (prevTotal !== null && nextTotal !== prevTotal) ||
        historyChanged
      ) {
        setAutoMailSyncTick((n) => n + 1);
      }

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
            playNotificationChime('mail');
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

  const dismissChatPopup = useCallback((popupId: string) => {
    const timerId = chatPopupTimersRef.current[popupId];
    if (timerId) {
      window.clearTimeout(timerId);
      delete chatPopupTimersRef.current[popupId];
    }
    setChatPopups((prev) => prev.filter((item) => item.id !== popupId));
  }, []);

  const clearAllChatPopups = useCallback(() => {
    for (const timerId of Object.values(chatPopupTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    chatPopupTimersRef.current = {};
    setChatPopups([]);
  }, []);

  const triggerChatAlert = useCallback(
    (
      senderLabel: string,
      previewText: string,
      messageKey?: string,
      meta?: { spaceName?: string; spaceTitle?: string; isNewChat?: boolean }
    ) => {
      if (messageKey) {
        if (chatNotifiedMsgNamesRef.current.has(messageKey)) return;
        chatNotifiedMsgNamesRef.current.add(messageKey);
      }

      const cleanPreview =
        previewText.replace(/\s+/g, ' ').trim() || 'Nuovo messaggio in Google Chat';
      const popupId = `chat-pop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      setChatPopups((prev) => {
        const nextItem: ChatPopupItem = {
          id: popupId,
          senderLabel,
          spaceName: meta?.spaceName,
          spaceTitle: meta?.spaceTitle,
          previewText: cleanPreview,
          isNewChat: meta?.isNewChat,
          createdAt: Date.now(),
        };
        const deduped = meta?.spaceName
          ? prev.filter((item) => item.spaceName !== meta.spaceName)
          : prev;
        return [nextItem, ...deduped].slice(0, 3);
      });

      chatPopupTimersRef.current[popupId] = window.setTimeout(() => {
        delete chatPopupTimersRef.current[popupId];
        setChatPopups((prev) => prev.filter((item) => item.id !== popupId));
      }, 15_000);

      const osAllowed =
        getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled();
      const inAppAllowed = getInAppAlertsEnabled();
      if (osAllowed) {
        const osTitle = meta?.isNewChat
          ? `Nuova chat · ${senderLabel}`
          : `Google Chat · ${senderLabel}`;
        sendDesktopNotification(osTitle, cleanPreview, () => {
          setActiveModule('chat');
          if (meta?.spaceName) {
            setOpenChatRequest({ spaceName: meta.spaceName, nonce: Date.now() });
          }
        });
      }
      if (inAppAllowed) {
        playNotificationChime('chat');
      }
    },
    []
  );

  const pollChatNotifications = useCallback(async () => {
    if (!token || needsAuth || chatUnavailableRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try {
      const spaces = await listChatSpaces(token);
      const topSpaces = spaces
        .filter((sp) => !sp.singleUserBotDm)
        .sort((a, b) => (b.lastActiveTime || '').localeCompare(a.lastActiveTime || ''))
        .slice(0, 12);

      const selfEmail = (user?.email || '').trim().toLowerCase();
      const selfName = (user?.displayName || '').trim().toLowerCase();
      const isBaselineReady = chatBaselineReadyRef.current;

      for (let i = 0; i < topSpaces.length; i += 3) {
        const chunk = topSpaces.slice(i, i + 3);
        await Promise.all(
          chunk.map(async (sp) => {
            try {
              const msgs = await listChatMessages(token, sp.name, 1);
              const newest = msgs[msgs.length - 1];
              const msgKey = newest?.name || '__empty__';

              const isNewSpace = !(sp.name in chatLastSeenMsgRef.current);
              if (!isBaselineReady) {
                chatLastSeenMsgRef.current[sp.name] = msgKey;
                return;
              }

              const hasNewMessage = Boolean(
                newest?.name && newest.name !== chatLastSeenMsgRef.current[sp.name]
              );
              if (!isNewSpace && !hasNewMessage) {
                return;
              }

              chatLastSeenMsgRef.current[sp.name] = msgKey;

              const senderNameLower = (newest?.sender?.displayName || '').trim().toLowerCase();
              const isSelf = Boolean(
                newest &&
                  ((selfName && senderNameLower === selfName) ||
                    (selfEmail && newest.sender?.name === `users/${selfEmail}`))
              );
              if (isSelf) return;

              const isViewingInPopup =
                detachedChatRef.current?.spaceName === sp.name &&
                !detachedChatRef.current.minimized;
              const isViewingSpace =
                (activeModuleRef.current === 'chat' && activeChatSpaceRef.current === sp.name) ||
                isViewingInPopup;

              if (
                detachedChatRef.current?.spaceName === sp.name &&
                detachedChatRef.current.minimized
              ) {
                setDetachedChatUnread((n) => n + 1);
              }
              if (!isViewingSpace) {
                setChatUnreadBySpace((prev) => ({
                  ...prev,
                  [sp.name]: (prev[sp.name] || 0) + 1,
                }));
              }

              const spaceTitle = sp.displayName?.trim() || undefined;
              const senderLabel =
                newest?.sender?.displayName || spaceTitle || 'Nuova conversazione Google Chat';
              const preview = newest
                ? newest.text || newest.formattedText || 'Nuovo allegato/messaggio'
                : 'Nuova chat avviata su Google Chat';
              const dedupeKey = newest?.name || `new-space:${sp.name}`;

              if (!isViewingSpace) {
                triggerChatAlert(senderLabel, preview, dedupeKey, {
                  spaceName: sp.name,
                  spaceTitle,
                  isNewChat: isNewSpace,
                });
              }
            } catch (err) {
              if (err instanceof WorkspaceAuthError) throw err;
              if (err instanceof ChatAppNotConfiguredError) throw err;
            }
          })
        );
      }

      if (!isBaselineReady) {
        chatBaselineReadyRef.current = true;
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        handleAuthExpired();
      } else if (err instanceof ChatAppNotConfiguredError) {
        chatUnavailableRef.current = true;
      }
    }
  }, [token, needsAuth, user?.displayName, user?.email, handleAuthExpired, triggerChatAlert]);

  useEffect(() => {
    if (!token || needsAuth || sessionRefreshNeeded) {
      if (!token || needsAuth) {
        prevUnreadCountRef.current = null;
        prevInboxTotalRef.current = null;
        prevInboxHistoryIdRef.current = null;
        setUnreadCount(0);
        setChatUnreadBySpace({});
        setDetachedChat(null);
        setDetachedChatMinimized(false);
        setDetachedChatUnread(0);
        chatLastSeenMsgRef.current = {};
        chatBaselineReadyRef.current = false;
        chatNotifiedMsgNamesRef.current.clear();
        clearAllChatPopups();
        chatUnavailableRef.current = false;
        updateAppBadge(0);
      }
      return;
    }
    void pollInboxUnread();
    const mailTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollInboxUnread();
      }
    }, 8_000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusPollAtRef.current < 2000) return;
      lastFocusPollAtRef.current = now;
      void pollInboxUnread();
      void pollChatNotifications();
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    void pollChatNotifications();
    const chatTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollChatNotifications();
      }
    }, 10_000);

    return () => {
      window.clearInterval(mailTimer);
      window.clearInterval(chatTimer);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [
    token,
    needsAuth,
    sessionRefreshNeeded,
    refreshTrigger,
    pollInboxUnread,
    pollChatNotifications,
    clearAllChatPopups,
  ]);

  // Configurable inactivity auto-logout monitor (30..150 minutes)
  useEffect(() => {
    if (!token || needsAuth) return;

    lastActivityAtRef.current = Date.now();
    let lastTouch = Date.now();

    const markActivity = () => {
      const now = Date.now();
      if (now - lastTouch > 4000) {
        lastTouch = now;
        lastActivityAtRef.current = now;
      }
    };

    const events: (keyof WindowEventMap)[] = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    for (const evName of events) {
      window.addEventListener(evName, markActivity, { passive: true });
    }

    const timeoutCheck = window.setInterval(async () => {
      const limitMins = preferences.sessionTimeoutMinutes || 60;
      const elapsed = Date.now() - lastActivityAtRef.current;
      if (elapsed >= limitMins * 60_000) {
        window.clearInterval(timeoutCheck);
        setSessionRefreshNeeded(false);
        setManualBusy(false);
        setManualMeetCallUntilMs(0);
        const currentEmail = userEmailRef.current;
        if (currentEmail) {
          await Promise.race([
            setOwnOfflineOnLogout({
              email: currentEmail,
              autoAbsenceType: autoAbsenceTypeRef.current,
              autoAbsenceUntil: autoAbsenceUntilRef.current,
            }).catch(() => {}),
            new Promise<void>((resolve) => window.setTimeout(resolve, 1000)),
          ]);
        }
        await logout();
        loadedEmailRef.current = '';
        drivePrefsFileIdRef.current = null;
        setToken(null);
        setUser(null);
        setNeedsAuth(true);
        setAuthError(
          `Disconnessione automatica dopo ${limitMins} minuti di inattività. Accedi nuovamente per continuare.`
        );
      }
    }, 15_000);

    return () => {
      for (const evName of events) {
        window.removeEventListener(evName, markActivity);
      }
      window.clearInterval(timeoutCheck);
    };
  }, [token, needsAuth, preferences.sessionTimeoutMinutes]);

  // Poll Calendar for active Meet/meetings & Gmail vacation responder for Ferie/Malattia
  useEffect(() => {
    const cleanEmail = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || sessionRefreshNeeded || !cleanEmail) {
      setInCalendarMeeting(false);
      return;
    }

    let cancelled = false;

    const pollMeetingAndVacation = async () => {
      const now = Date.now();
      try {
        const [eventsRes, vacationRes] = await Promise.all([
          listEvents(
            token,
            'primary',
            new Date(now - 15 * 60_000).toISOString(),
            new Date(now + 5 * 60_000).toISOString()
          ).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return [];
          }),
          getVacationSettings(token).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            return null;
          }),
        ]);

        if (cancelled) return;

        const hasActiveMeeting = eventsRes.some((ev) => {
          if (ev.status === 'cancelled') return false;
          if (!ev.start?.dateTime || !ev.end?.dateTime) return false;
          const declinedBySelf = ev.attendees?.some(
            (a) => a.email?.toLowerCase() === cleanEmail && a.responseStatus === 'declined'
          );
          if (declinedBySelf) return false;
          const startMs = new Date(ev.start.dateTime).getTime();
          const endMs = new Date(ev.end.dateTime).getTime();
          if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
          if (now < startMs || now > endMs) return false;
          return (
            Boolean(ev.hangoutLink) ||
            Boolean(ev.attendees && ev.attendees.length > 0) ||
            /\b(meet|riunione|call|meeting|videocall|colloquio)\b/i.test(ev.summary || '')
          );
        });
        setInCalendarMeeting(hasActiveMeeting);

        if (vacationRes) {
          const detected = detectActiveVacationStatus(
            vacationRes,
            oooAbsencePrefRef.current || 'ferie',
            now
          );
          setAutoAbsenceType(detected.absenceType);
          setAutoAbsenceUntil(detected.endMs);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleAuthExpired();
        }
      }
    };

    void pollMeetingAndVacation();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollMeetingAndVacation();
      }
    }, 120_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, needsAuth, sessionRefreshNeeded, user?.email, refreshTrigger, handleAuthExpired]);

  // 30s tick for presence expiry & meeting call timer recomputation
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPresenceTick((n) => n + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Compute own effective presence & sync to Firestore heartbeat
  const inMeetingNow = inCalendarMeeting || Date.now() < manualMeetCallUntilMs;
  const ownPresenceStatus: ZenoPresenceStatus = useMemo(
    () =>
      computeOwnEffectiveStatus({
        isLoggedIn: Boolean(token && !needsAuth),
        manualBusy,
        inMeeting: inMeetingNow,
        autoAbsenceType,
        autoAbsenceUntil,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, needsAuth, manualBusy, inMeetingNow, autoAbsenceType, autoAbsenceUntil, presenceTick]
  );

  useEffect(() => {
    const cleanEmail = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !cleanEmail) return;

    let cancelled = false;
    const syncOwn = async () => {
      if (cancelled) return;
      touchActivePresenceTab(cleanEmail);
      try {
        await upsertOwnPresence({
          email: cleanEmail,
          isLoggedIn: true,
          manualBusy,
          inMeeting: inCalendarMeeting || Date.now() < manualMeetCallUntilMs,
          autoAbsenceType,
          autoAbsenceUntil,
        });
      } catch {
        // Non-blocking heartbeat sync
      }
    };

    void syncOwn();
    // Run every 150s even while minimized/in background so active desktop users stay visible.
    const heartbeat = window.setInterval(() => {
      void syncOwn();
    }, 150_000);

    // Resync promptly when waking from sleep or bringing Zeno back to the foreground.
    const handleReturnToApp = () => {
      if (document.visibilityState === 'visible') {
        void syncOwn();
      }
    };

    const handlePageExit = () => {
      const remainingTabs = releaseActivePresenceTab(cleanEmail);
      if (remainingTabs > 0) return;
      void setOwnOfflineOnLogout({
        email: cleanEmail,
        autoAbsenceType: autoAbsenceTypeRef.current,
        autoAbsenceUntil: autoAbsenceUntilRef.current,
      }).catch(() => {});
    };

    window.addEventListener('focus', handleReturnToApp);
    document.addEventListener('visibilitychange', handleReturnToApp);
    window.addEventListener('pagehide', handlePageExit);
    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      window.removeEventListener('focus', handleReturnToApp);
      document.removeEventListener('visibilitychange', handleReturnToApp);
      window.removeEventListener('pagehide', handlePageExit);
    };
  }, [
    token,
    needsAuth,
    user?.email,
    manualBusy,
    inCalendarMeeting,
    manualMeetCallUntilMs,
    autoAbsenceType,
    autoAbsenceUntil,
  ]);

  // Real-time same-domain Zeno presence subscription + contact presence hydration
  useEffect(() => {
    const cleanEmail = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !cleanEmail) {
      setPresenceRecordsByHash({});
      return;
    }

    const unsubscribe = subscribeDomainPresence(
      cleanEmail,
      (domainRecords) => {
        setPresenceRecordsByHash((prev) => ({
          ...prev,
          ...domainRecords,
        }));
      },
      () => {
        // Non-blocking domain presence listener fallback
      }
    );

    return () => unsubscribe();
  }, [token, needsAuth, user?.email]);

  const handleDiscoverPresenceEmails = useCallback((emails: string[]) => {
    const cleanList = emails
      .map((e) => normalizeEmailKey(e))
      .filter((e) => e.includes('@') && !e.includes('noreply') && !e.includes('no-reply'));
    if (cleanList.length === 0) return;
    setDiscoveredPresenceEmails((prev) => {
      const existing = new Set(prev);
      let added = false;
      const next = [...prev];
      for (const em of cleanList) {
        if (!existing.has(em)) {
          existing.add(em);
          next.push(em);
          added = true;
        }
      }
      return added ? next : prev;
    });
  }, []);

  const handleStartChatWith = useCallback((email: string, name?: string) => {
    const cleanEmail = email.trim();
    if (!cleanEmail) return;
    setOpenChatRequest({ email: cleanEmail, name, nonce: Date.now() });
    setActiveModule('chat');
  }, []);

  useEffect(() => {
    const cleanSelf = normalizeEmailKey(user?.email || '');
    const allEmails = Array.from(
      new Set(
        [
          cleanSelf,
          ...contacts.map((c) => normalizeEmailKey(c.email || '')),
          ...discoveredPresenceEmails,
        ].filter((e) => e.includes('@') && !e.includes('noreply') && !e.includes('no-reply'))
      )
    );
    if (allEmails.length === 0) return;

    let cancelled = false;
    const syncHashesAndTargets = async () => {
      const nextMap: Record<string, string> = {};
      await Promise.all(
        allEmails.map(async (em) => {
          const hash = await emailToPresenceId(em);
          if (hash) nextMap[em] = hash;
        })
      );
      if (!cancelled) {
        setEmailToHashMap((prev) => ({ ...prev, ...nextMap }));
      }

      if (!token || needsAuth || !cleanSelf) return;
      const ownDomain = extractEmailDomain(cleanSelf);
      const ownIsGroup = isInternalWorkspaceDomain(ownDomain);
      // Same-domain (and all Gruppo KS domains) are streamed via subscribeDomainPresence; only fetch external discovered targets.
      const targetsToFetch = isPublicMailDomain(ownDomain)
        ? allEmails
        : allEmails.filter((em) => {
            const emDomain = extractEmailDomain(em);
            const coveredByStream =
              emDomain === ownDomain || (ownIsGroup && isInternalWorkspaceDomain(emDomain));
            return !coveredByStream && discoveredPresenceEmails.includes(em);
          });

      if (targetsToFetch.length > 0) {
        const fetched = await fetchPresenceForEmails(targetsToFetch).catch(() => ({}));
        if (!cancelled && Object.keys(fetched).length > 0) {
          setPresenceRecordsByHash((prev) => ({ ...prev, ...fetched }));
        }
      }
    };

    void syncHashesAndTargets();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncHashesAndTargets();
      }
    }, 180_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, needsAuth, user?.email, contacts, discoveredPresenceEmails]);

  const presenceLastManualRefreshRef = useRef<number>(0);
  const [refreshingPresence, setRefreshingPresence] = useState(false);

  const handleRefreshPresence = useCallback(
    async (force = false) => {
      const cleanSelf = normalizeEmailKey(user?.email || '');
      if (!token || needsAuth || !cleanSelf) return;
      const now = Date.now();
      if (!force && now - presenceLastManualRefreshRef.current < 30_000) return;
      presenceLastManualRefreshRef.current = now;
      if (force) setRefreshingPresence(true);
      try {
        const fresh = await refreshDomainPresenceOnce(cleanSelf);
        if (Object.keys(fresh).length > 0) {
          setPresenceRecordsByHash((prev) => ({ ...prev, ...fresh }));
        }
        setPresenceTick((n) => n + 1);
      } finally {
        if (force) setRefreshingPresence(false);
      }
    },
    [token, needsAuth, user?.email]
  );

  useEffect(() => {
    if (activeModule === 'chat' || presenceMenuOpen) {
      void handleRefreshPresence(false);
    }
  }, [activeModule, presenceMenuOpen, handleRefreshPresence]);

  const presenceByEmail: Record<string, ZenoPresenceStatus> = useMemo(() => {
    const now = Date.now();
    const map: Record<string, ZenoPresenceStatus> = {};
    const cleanSelf = normalizeEmailKey(user?.email || '');
    const ownDomain = extractEmailDomain(cleanSelf);
    const sameOrgDomain = Boolean(ownDomain && !isPublicMailDomain(ownDomain));
    const ownIsGroup = isInternalWorkspaceDomain(ownDomain);

    for (const [emailKey, hash] of Object.entries(emailToHashMap)) {
      const rec = presenceRecordsByHash[hash];
      if (rec) {
        map[emailKey] = resolveEffectivePresence(rec, now);
      } else if (
        sameOrgDomain &&
        (extractEmailDomain(emailKey) === ownDomain ||
          (ownIsGroup && isInternalWorkspaceDomain(extractEmailDomain(emailKey))))
      ) {
        map[emailKey] = 'offline';
      }
    }

    if (cleanSelf) {
      map[cleanSelf] = ownPresenceStatus;
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailToHashMap, presenceRecordsByHash, user?.email, ownPresenceStatus, presenceTick]);

  const onlineColleaguesSummary = useMemo(() => {
    const now = Date.now();
    const cleanSelf = normalizeEmailKey(user?.email || '');
    const selfHash = cleanSelf ? emailToHashMap[cleanSelf] : '';
    const contactsByEmail = new Map<string, WorkspaceContact>();
    for (const c of contacts) {
      const key = normalizeEmailKey(c.email || '');
      if (key && !contactsByEmail.has(key)) {
        contactsByEmail.set(key, c);
      }
    }

    const matchedHashes = new Set<string>();
    const list: { email: string; name: string; photoUrl?: string; status: ZenoPresenceStatus }[] = [];
    for (const [emailKey, hash] of Object.entries(emailToHashMap)) {
      if (!emailKey || emailKey === cleanSelf) continue;
      const st = presenceByEmail[emailKey];
      if (st === 'online' || st === 'busy') {
        matchedHashes.add(hash);
        const contact = contactsByEmail.get(emailKey);
        list.push({
          email: emailKey,
          name: contact?.name || emailKey.split('@')[0],
          photoUrl: contact?.photoUrl,
          status: st,
        });
      }
    }

    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'online' ? -1 : 1;
      return a.name.localeCompare(b.name, 'it');
    });

    let unmatchedActiveCount = 0;
    for (const [hash, rec] of Object.entries(presenceRecordsByHash)) {
      if (!hash || hash === selfHash || matchedHashes.has(hash)) continue;
      const st = resolveEffectivePresence(rec, now);
      if (st === 'online' || st === 'busy') {
        unmatchedActiveCount += 1;
      }
    }

    return {
      list,
      unmatchedActiveCount,
      totalActive: list.length + unmatchedActiveCount,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, emailToHashMap, presenceByEmail, presenceRecordsByHash, user?.email, presenceTick]);

  useEffect(() => {
    const cleanEmail = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !cleanEmail) return;

    let cancelled = false;

    const processDueScheduledSends = async () => {
      const dueJobs = getDueScheduledSends(cleanEmail);
      if (dueJobs.length === 0) return;

      for (const job of dueJobs) {
        if (cancelled) break;
        if (sendingScheduledIdsRef.current.has(job.id)) continue;
        sendingScheduledIdsRef.current.add(job.id);

        try {
          try {
            await sendDraft(token, job.draftId);
          } catch (draftErr) {
            if (draftErr instanceof WorkspaceAuthError) {
              throw draftErr;
            }
            // Fallback to direct MIME send if the Gmail draft was removed or modified externally
            await sendEmail(token, job.payload);
          }

          removeScheduledSend(cleanEmail, job.id);
          if (!cancelled) {
            setRefreshTrigger((n) => n + 1);
            setScheduledRefreshTick((n) => n + 1);
            const summaryTitle = `Email programmata inviata a ${job.to}`;
            notify(summaryTitle, 'success');
            if (getInAppAlertsEnabled()) {
              playNotificationChime('mail');
            }
            if (
              getNotificationPermission() === 'granted' &&
              getDesktopNotificationsEnabled()
            ) {
              sendDesktopNotification(summaryTitle, job.subject || '(senza oggetto)', () =>
                setActiveModule('mail')
              );
            }
          }
        } catch (err) {
          if (err instanceof WorkspaceAuthError) {
            handleAuthExpired();
            break;
          }
          if (!cancelled) {
            notify(
              err instanceof Error
                ? `Invio programmato non riuscito (${job.to}): ${err.message}`
                : `Invio programmato non riuscito per ${job.to}.`,
              'error'
            );
          }
        } finally {
          sendingScheduledIdsRef.current.delete(job.id);
        }
      }
    };

    void processDueScheduledSends();
    const timer = window.setInterval(() => {
      void processDueScheduledSends();
    }, 10_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, needsAuth, user?.email, handleAuthExpired, notify]);

  useEffect(() => {
    const cleanEmail = (user?.email || '').trim().toLowerCase();
    if (!token || needsAuth || !cleanEmail) return;

    let cancelled = false;

    const processDueSnoozes = async () => {
      const due = getDueSnoozedEmails(cleanEmail);
      if (due.length === 0) return;

      for (const item of due) {
        if (cancelled) break;
        if (wakingSnoozeIdsRef.current.has(item.threadId)) continue;
        wakingSnoozeIdsRef.current.add(item.threadId);
        try {
          await modifyThreadLabels(
            token,
            item.threadId,
            ['INBOX', 'UNREAD'],
            item.gmailLabelId ? [item.gmailLabelId] : []
          );
          removeSnoozedEmail(cleanEmail, item.threadId);
          if (!cancelled) {
            setRefreshTrigger((n) => n + 1);
            setSnoozeRefreshTick((n) => n + 1);
            const title = `Email posticipata tornata in arrivo: ${item.subject}`;
            notify(title, 'success');
            if (getInAppAlertsEnabled()) {
              playNotificationChime('mail');
            }
            if (
              getNotificationPermission() === 'granted' &&
              getDesktopNotificationsEnabled()
            ) {
              sendDesktopNotification('Email posticipata in arrivo', item.subject, () =>
                setActiveModule('mail')
              );
            }
          }
        } catch (err) {
          if (err instanceof WorkspaceAuthError) {
            handleAuthExpired();
            break;
          }
        } finally {
          wakingSnoozeIdsRef.current.delete(item.threadId);
        }
      }
    };

    void processDueSnoozes();
    const timer = window.setInterval(() => {
      void processDueSnoozes();
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, needsAuth, user?.email, handleAuthExpired, notify]);

  const chatUnreadCount = Object.values(chatUnreadBySpace).reduce((sum, n) => sum + n, 0);

  useEffect(() => {
    if (!token || needsAuth) {
      updateAppBadge(0);
      return;
    }
    updateAppBadge(unreadCount + chatUnreadCount);
  }, [token, needsAuth, unreadCount, chatUnreadCount]);

  useEffect(() => {
    if (!settingsOpen) {
      setDesktopNotifOn(
        (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
          getInAppAlertsEnabled()
      );
    }
  }, [settingsOpen]);

  const applyAuthenticatedAccount = useCallback(
    (nextUser: User, nextToken: string) => {
      const prevEmail = userEmailRef.current;
      const nextEmail = (nextUser.email || '').trim().toLowerCase();

      if (nextUser.email) {
        setSavedAccounts(
          upsertSavedAccount({
            email: nextUser.email,
            displayName: nextUser.displayName,
            photoUrl:
              cleanUsablePhotoUrl(nextUser.photoURL) ||
              cleanUsablePhotoUrl(
                nextUser.providerData?.find((p) => cleanUsablePhotoUrl(p?.photoURL))
                  ?.photoURL
              ),
          })
        );
      }

      if (prevEmail && nextEmail && prevEmail !== nextEmail) {
        void setOwnOfflineOnLogout({
          email: prevEmail,
          autoAbsenceType: autoAbsenceTypeRef.current,
          autoAbsenceUntil: autoAbsenceUntilRef.current,
        }).catch(() => {});

        loadedEmailRef.current = '';
        drivePrefsFileIdRef.current = null;
        prevUnreadCountRef.current = null;
        prevInboxTotalRef.current = null;
        prevInboxHistoryIdRef.current = null;
        chatLastSeenMsgRef.current = {};
        chatBaselineReadyRef.current = false;
        chatNotifiedMsgNamesRef.current.clear();
        clearAllChatPopups();
        chatUnavailableRef.current = false;
        setComposeSessions([]);
        setContacts([]);
        setUnreadCount(0);
        setChatUnreadBySpace({});
        setActiveMailContext(null);
        setManualBusy(false);
        setManualMeetCallUntilMs(0);
        setAutoAbsenceType('none');
        setAutoAbsenceUntil(0);
        setSearchDraft('');
        setSearchQuery('');
        setPendingSend(null);
        setPreferences(loadLocalUserPreferences(nextEmail));
        setFollowUps(loadFollowUps(nextEmail));
      }

      lastActivityAtRef.current = Date.now();
      setManualBusy(false);
      setManualMeetCallUntilMs(0);
      setUser(nextUser);
      setToken(nextToken);
      setSessionRefreshNeeded(false);
      setNeedsAuth(false);
      setRefreshTrigger((n) => n + 1);
    },
    []
  );

  const handleLogin = async (targetEmail?: string) => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn(
        targetEmail ? { loginHint: targetEmail } : { forceSelectAccount: true }
      );
      if (result) {
        applyAuthenticatedAccount(result.user, result.accessToken);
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

  const handleSwitchOrAddAccount = async (targetEmail?: string) => {
    setProfileMenuOpen(false);
    setPresenceMenuOpen(false);
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn(
        targetEmail ? { loginHint: targetEmail } : { forceSelectAccount: true }
      );
      if (result) {
        const nextEmail = result.user.email || 'account Google';
        applyAuthenticatedAccount(result.user, result.accessToken);
        notify(`Account attivo: ${nextEmail}`, 'success');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      notify(
        err instanceof Error
          ? err.message
          : 'Impossibile cambiare o aggiungere account Google.',
        'error'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRemoveSavedAccount = (emailToRemove: string) => {
    setSavedAccounts(removeSavedAccount(emailToRemove));
  };

  const handleRefreshGoogleSession = useCallback(async () => {
    setRefreshingSession(true);
    try {
      const result = await refreshAccessToken(user?.email || undefined);
      if (result) {
        lastActivityAtRef.current = Date.now();
        setUser(result.user);
        setToken(result.accessToken);
        setSessionRefreshNeeded(false);
        setRefreshTrigger((n) => n + 1);
        notify('Sessione Google Workspace rinnovata.', 'success');
      }
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossibile rinnovare la sessione. Riprova.',
        'error'
      );
    } finally {
      setRefreshingSession(false);
    }
  }, [user?.email, notify]);

  const handleReauthAccount = useCallback(
    async (targetEmail?: string, options?: { promptConsent?: boolean }) => {
      const emailHint = (targetEmail || userEmailRef.current || '').trim() || undefined;
      setRefreshingSession(true);
      try {
        const result = await refreshAccessToken(emailHint, {
          promptConsent: options?.promptConsent ?? true,
        });
        if (result) {
          lastActivityAtRef.current = Date.now();
          setUser(result.user);
          setToken(result.accessToken);
          setSessionRefreshNeeded(false);
          setSavedAccounts(loadSavedAccounts());
          setRefreshTrigger((n) => n + 1);
          notify(
            `Account ${result.user.email || emailHint || ''} riautenticato senza rimuovere gli altri account salvati.`,
            'success'
          );
        }
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          return;
        }
        notify(
          err instanceof Error
            ? err.message
            : 'Impossibile riautenticare questo account. Riprova.',
          'error'
        );
      } finally {
        setRefreshingSession(false);
      }
    },
    [notify]
  );

  const handleReauthorizeChat = useCallback(async () => {
    try {
      const result = await refreshAccessToken(userEmailRef.current || undefined, {
        promptConsent: true,
      });
      if (result) {
        lastActivityAtRef.current = Date.now();
        setUser(result.user);
        setToken(result.accessToken);
        setSessionRefreshNeeded(false);
        chatUnavailableRef.current = false;
        setRefreshTrigger((n) => n + 1);
        notify('Permessi Google Chat aggiornati. Riprova a inviare il messaggio.', 'success');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      notify(
        err instanceof Error
          ? err.message
          : 'Impossibile aggiornare i permessi Google Chat.',
        'error'
      );
    }
  }, [notify]);

  const handleChatSpaceRead = useCallback((spaceName: string) => {
    activeChatSpaceRef.current = spaceName;
    setChatUnreadBySpace((prev) => {
      if (!prev[spaceName]) return prev;
      const next = { ...prev };
      delete next[spaceName];
      return next;
    });
  }, []);

  const handleChatIncomingMessage = useCallback(
    (sender: string, text: string, spaceName: string) => {
      const isViewingSpace =
        activeModuleRef.current === 'chat' && activeChatSpaceRef.current === spaceName;
      if (!isViewingSpace) {
        setChatUnreadBySpace((prev) => ({
          ...prev,
          [spaceName]: (prev[spaceName] || 0) + 1,
        }));
        triggerChatAlert(sender, text, undefined, { spaceName });
      }
    },
    [triggerChatAlert]
  );

  const handleClearOpenChatRequest = useCallback(() => {
    setOpenChatRequest(null);
  }, []);

  const handleDetachChatFromView = useCallback((target: DetachedChatTarget) => {
    setDetachedChat(target);
    setDetachedChatMinimized(false);
    setDetachedChatUnread(0);
    setChatUnreadBySpace((prev) => {
      if (!prev[target.space.name]) return prev;
      const next = { ...prev };
      delete next[target.space.name];
      return next;
    });
  }, []);

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    setPresenceMenuOpen(false);
    setSessionRefreshNeeded(false);
    setManualBusy(false);
    setManualMeetCallUntilMs(0);
    const currentEmail = user?.email || userEmailRef.current;
    if (currentEmail) {
      await Promise.race([
        setOwnOfflineOnLogout({
          email: currentEmail,
          autoAbsenceType,
          autoAbsenceUntil,
        }).catch(() => {}),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1000)),
      ]);
    }
    await logout();
    loadedEmailRef.current = '';
    drivePrefsFileIdRef.current = null;
    chatLastSeenMsgRef.current = {};
    chatBaselineReadyRef.current = false;
    chatNotifiedMsgNamesRef.current.clear();
    clearAllChatPopups();
    setHelpdeskRole({
      isOperator: false,
      isHelpdeskAdmin: false,
      isGroupMemberInGoogle: false,
    });
    setSupportNewCount(0);
    setToken(null);
    setUser(null);
    setNeedsAuth(true);
  };

  const handleOpenCompose = useCallback((initial: ComposeInitialState) => {
    setComposeSessions((prev) => {
      if (initial.draftId) {
        const existingIdx = prev.findIndex((s) => s.initial.draftId === initial.draftId);
        if (existingIdx >= 0) {
          composeZCounterRef.current += 1;
          const nextZ = composeZCounterRef.current;
          return prev.map((s, idx) =>
            idx === existingIdx ? { ...s, isMinimized: false, zOrder: nextZ } : s
          );
        }
      }
      composeZCounterRef.current += 1;
      const newSession = {
        id: `compose-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        initial,
        isMinimized: false,
        zOrder: composeZCounterRef.current,
      };
      const base = prev.length >= 4 ? prev.slice(1) : prev;
      return [...base, newSession];
    });
  }, []);

  const handleToggleMyDay = () => {
    setMyDayOpen((prev) => {
      const next = !prev;
      if (next) setGeminiOpen(false);
      try {
        localStorage.setItem('zeno_myday_open', next ? 'true' : 'false');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveModule('mail');
    setSearchQuery(searchDraft);
  };

  const handleNavResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = preferences.paneWidths.navWidthPx;
    const onMove = (ev: MouseEvent) => {
      const nextW = Math.min(200, Math.max(92, Math.round(startW + (ev.clientX - startX))));
      updatePaneWidths({ navWidthPx: nextW });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (needsAuth || !token) {
    if (openLocalEmailFileRequest?.file) {
      const quickAccountEmail = savedAccounts[0]?.email || getLastSignedInEmail() || undefined;
      return (
        <>
          <LocalEmailLaunchModal
            file={openLocalEmailFileRequest.file}
            isLoggingIn={isLoggingIn}
            savedAccountEmail={quickAccountEmail}
            onSignIn={() => void handleLogin(quickAccountEmail)}
            onCloseToSignIn={() => {
              const nonce = openLocalEmailFileRequest.nonce;
              setOpenLocalEmailFileRequest(null);
              void clearPendingLocalLaunchFile(nonce);
            }}
          />
          <OfflineIndicator />
        </>
      );
    }
    return (
      <>
        <SignInScreen
          onSignIn={() => handleLogin()}
          onSignInWithHint={(email) => handleLogin(email)}
          onRemoveSavedAccount={handleRemoveSavedAccount}
          savedAccounts={savedAccounts}
          isLoggingIn={isLoggingIn}
          errorMessage={authError}
          lastUserEmail={getLastSignedInEmail()}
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
    { id: 'groups', label: 'Gruppi', title: 'Google Groups Workspace' },
    { id: 'tasks', label: 'Attività', title: 'Google Tasks' },
    { id: 'drive', label: 'Drive', title: 'Google Drive' },
    { id: 'sheets', label: 'Fogli', title: 'Google Sheets (Editor)' },
    { id: 'docs', label: 'Docs', title: 'Google Docs (Editor)' },
    { id: 'notes', label: 'Note', title: 'Note rapide su Google Drive' },
    { id: 'threads', label: 'Discussioni', title: 'Condivisione email e discussioni interne del team' },
    {
      id: 'lifecycle',
      label: 'Progetti',
      title: 'Progetti ed Email Lifecycle: commesse multi-email, documenti, contatti e pratiche',
    },
    { id: 'chat', label: 'Chat', title: 'Google Chat' },
    { id: 'meet', label: 'Meet', title: 'Google Meet' },
    { id: 'rules', label: 'Regole', title: 'Regole Gmail, Tag e Categorie' },
    { id: 'portal', label: 'Portale', title: 'Portale aziendale (ced.gruppoks.it) e app AppSheet' },
    { id: 'support', label: 'Assistenza', title: 'Ticket Assistenza IT (helpdesk@gruppoks.it)' },
    { id: 'gemini', label: 'Zeno tools', title: 'Zeno tools — Strumenti AI sulle email e Workspace' },
    { id: 'gemini-ia', label: 'Gemini IA', title: 'Apri Gemini (gemini.google.com) in una nuova scheda' },
  ];

  const toolNavItems: {
    id: ActiveModule;
    label: string;
    title: string;
  }[] = [
    { id: 'pst', label: 'Archivio PST', title: 'Archivio Outlook (.PST)' },
    { id: 'whatsapp', label: 'WhatsApp', title: 'WhatsApp' },
    { id: 'info', label: 'Info', title: 'Informazioni versione, aggiornamenti e installazione app' },
  ];

  const userName = authUserName;
  const userEmail = authUserEmail;
  const resolvedSelfPhotoUrl = resolveAccountPhotoUrl(
    user,
    userEmail,
    contacts,
    savedAccounts
  );
  const ownPresenceMeta = PRESENCE_META[ownPresenceStatus];

  const allNavItems = [...primaryNavItems, ...toolNavItems];
  const activeNavMeta = allNavItems.find((item) => item.id === activeModule);
  const isMobilePrimaryTab =
    activeModule === 'mail' ||
    activeModule === 'calendar' ||
    activeModule === 'chat' ||
    activeModule === 'tasks';

  const getMobileModuleIcon = (id: ActiveModule, cls = 'h-5 w-5') => {
    switch (id) {
      case 'mail':
        return <Mail className={cls} />;
      case 'calendar':
        return <CalendarDays className={cls} />;
      case 'contacts':
        return <Users className={cls} />;
      case 'groups':
        return <Users className={cls} />;
      case 'tasks':
        return <CheckSquare className={cls} />;
      case 'drive':
        return <HardDrive className={cls} />;
      case 'sheets':
        return <FileSpreadsheet className={cls} />;
      case 'docs':
        return <FileText className={cls} />;
      case 'notes':
        return <StickyNote className={cls} />;
      case 'threads':
        return <MessagesSquare className={cls} />;
      case 'lifecycle':
        return <FolderKanban className={cls} />;
      case 'chat':
        return <MessageSquare className={cls} />;
      case 'meet':
        return <Video className={cls} />;
      case 'rules':
        return <Filter className={cls} />;
      case 'portal':
        return <Globe className={cls} />;
      case 'support':
        return <Headset className={cls} />;
      case 'gemini':
        return <Sparkles className={cls} />;
      case 'gemini-ia':
        return <ExternalLink className={cls} />;
      case 'pst':
        return <FolderOpen className={cls} />;
      case 'whatsapp':
        return <MessageCircle className={cls} />;
      case 'info':
        return <Info className={cls} />;
    }
  };

  return (
    <div
      className="relative flex h-dvh-screen w-full flex-col overflow-hidden bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100"
    >
      {preferences.customBackground?.mode !== 'none' && (
        <div id="zeno-wallpaper-layer" aria-hidden="true" />
      )}

      {/* Top Header Bar (Adapts automatically between Smartphone & Desktop) */}
      <header
        className={`relative z-30 flex shrink-0 items-center justify-between border-b border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white ${
          isMobile ? 'pt-safe min-h-13 gap-2 px-3' : 'h-12 gap-6 px-4'
        }`}
      >
        {isMobile && mobileSearchOpen ? (
          <form
            onSubmit={(e) => {
              handleSearchSubmit(e);
              setMobileSearchOpen(false);
            }}
            className="flex w-full items-center gap-2 py-1"
          >
            <button
              type="button"
              onClick={() => setMobileSearchOpen(false)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Chiudi ricerca"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                autoFocus
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                placeholder="Cerca email, mittenti, allegati..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-500 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400"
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
            </div>
          </form>
        ) : (
          <>
            {/* Zone 1: Uploaded Zeno Brand Logo */}
            <div className="flex min-w-0 items-center gap-2 whitespace-nowrap shrink-0">
              <img
                src="/assets/aistudio/Zeno_Mail_d5c66c2d.png"
                alt="Zeno"
                className={`${isMobile ? 'h-6' : 'h-7'} w-auto object-contain dark:hidden`}
              />
              <img
                src="/assets/aistudio/ZenoFavicon1_9e0c0ab3.png"
                alt="Zeno"
                className={`hidden ${isMobile ? 'h-6' : 'h-7'} w-auto rounded object-contain dark:block`}
              />
              {isMobile && activeNavMeta && (
                <span className="truncate font-display text-sm font-bold text-slate-800 dark:text-slate-100">
                  {activeNavMeta.label}
                </span>
              )}
            </div>

            {/* Zone 2: Global Search Bar (Desktop inline, Mobile button trigger) */}
            {!isMobile && (
              <form onSubmit={handleSearchSubmit} className="relative hidden max-w-md flex-1 sm:block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder="Cerca email, mittenti o allegati (es. from:nome has:attachment)..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-14 text-xs text-slate-900 placeholder:text-slate-500 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400"
                />
                {!searchDraft ? (
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-500 hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                    title="Command Palette (Ctrl+K o ⌘K)"
                  >
                    ⌘K
                  </button>
                ) : (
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
            )}

            {/* Zone 3: Mobile Search + Gemini + MyDay + PWA Install + Account */}
            <div className={`flex items-center shrink-0 ${isMobile ? 'gap-1.5' : 'gap-2.5'}`}>
              {isMobile && (
                <>
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    title="Command Palette (Ctrl+K)"
                    aria-label="Command Palette"
                  >
                    <Terminal className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSearchOpen(true)}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
                      searchQuery
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                    title="Cerca nelle email"
                    aria-label="Cerca nelle email"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                </>
              )}
          <button
            type="button"
            onClick={handleToggleMyDay}
            className={`inline-flex items-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              isMobile ? 'h-10 w-10 justify-center p-0' : 'px-2.5 py-1.5'
            } ${
              myDayOpen
                ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Mostra o nascondi La mia giornata (impegni e attività di oggi)"
            aria-label="La mia giornata"
          >
            <CalendarCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            {!isMobile && <span className="hidden md:inline">La mia giornata</span>}
          </button>

          <button
            type="button"
            data-zeno-gemini-btn="1"
            onClick={() => {
              setGeminiOpen((v) => {
                const next = !v;
                if (next) setMyDayOpen(false);
                return next;
              });
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              isMobile ? 'h-10 w-10 justify-center p-0' : 'px-2.5 py-1.5'
            } ${
              geminiOpen
                ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Parla o scrivi a Zeno per cercare nelle tue email"
            aria-label="Chiedi a Zeno"
          >
            <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            {!isMobile && <span className="hidden sm:inline">Chiedi a Zeno</span>}
          </button>

          {!isMobile && isNotificationSupported() && (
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
                  playNotificationChime('mail');
                  notify('Notifiche desktop Windows/macOS attivate.', 'success');
                } else {
                  setInAppAlertsEnabled(true);
                  setDesktopNotifOn(true);
                  playNotificationChime('mail');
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

          {!isMobile && <PWAInstallButton compact />}

          {/* Live Zeno Presence Selector */}
          <div ref={presenceMenuContainerRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setPresenceMenuOpen((v) => !v);
                setProfileMenuOpen(false);
              }}
              title="Stato presenza visibile solo in Zeno Mail"
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors hover:opacity-90"
              style={{
                backgroundColor: ownPresenceMeta.bgColor,
                color: ownPresenceMeta.textColor,
                borderColor: ownPresenceMeta.borderColor,
              }}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: ownPresenceMeta.dotColor }}
              />
              <span className="hidden md:inline">
                {ownPresenceMeta.label}
                {onlineColleaguesSummary.totalActive > 0
                  ? ` · ${onlineColleaguesSummary.totalActive}`
                  : ''}
              </span>
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>

            {presenceMenuOpen && (
              <div className="absolute right-0 top-10 z-50 w-72 rounded-xl border border-slate-200 bg-white p-2.5 text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                <div className="mb-2 border-b border-slate-100 px-1.5 pb-2 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
                    Stato presenza Zeno Mail
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Visibile solo agli altri utenti collegati a Zeno Mail.
                  </p>
                </div>

                {autoAbsenceType !== 'none' && (
                  <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                    Risponditore automatico attivo → stato impostato su{' '}
                    <strong>{ownPresenceMeta.label}</strong>.
                  </div>
                )}

                {inMeetingNow && autoAbsenceType === 'none' && (
                  <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                    Riunione Google Meet / Calendar in corso → stato <strong>Occupato</strong>.
                  </div>
                )}

                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setManualBusy(false);
                      setManualMeetCallUntilMs(0);
                      setPresenceMenuOpen(false);
                      notify('Stato Zeno impostato su Online.', 'success');
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      ownPresenceStatus === 'online'
                        ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: PRESENCE_META.online.dotColor }}
                      />
                      <span>Online</span>
                    </span>
                    {ownPresenceStatus === 'online' && <Check className="h-3.5 w-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setManualBusy(true);
                      setPresenceMenuOpen(false);
                      notify('Stato Zeno impostato su Occupato (si azzera al logout).', 'success');
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      ownPresenceStatus === 'busy'
                        ? 'bg-red-50 font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: PRESENCE_META.busy.dotColor }}
                      />
                      <span>
                        <span className="block">Occupato</span>
                        <span className="block text-[10px] font-normal text-slate-400">
                          Si resetta al logout
                        </span>
                      </span>
                    </span>
                    {ownPresenceStatus === 'busy' && <Check className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <div className="mb-1.5 flex items-center justify-between px-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Colleghi collegati ({onlineColleaguesSummary.totalActive})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRefreshPresence(true)}
                      disabled={refreshingPresence}
                      title="Aggiorna elenco colleghi collegati"
                      className="rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshingPresence ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {onlineColleaguesSummary.totalActive === 0 ? (
                    <p className="px-2 py-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Nessun altro collega collegato a Zeno Mail in questo momento.
                    </p>
                  ) : (
                    <div className="zeno-scroll max-h-44 space-y-0.5 overflow-y-auto">
                      {onlineColleaguesSummary.list.map((colleague) => {
                        const meta = PRESENCE_META[colleague.status];
                        return (
                          <button
                            key={colleague.email}
                            type="button"
                            onClick={() => {
                              setPresenceMenuOpen(false);
                              handleStartChatWith(colleague.email, colleague.name);
                            }}
                            title={`Apri Chat — ${colleague.email}`}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <UserAvatar
                              name={colleague.name}
                              email={colleague.email}
                              photoUrl={colleague.photoUrl}
                              contacts={contacts}
                              presenceStatus={colleague.status}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {colleague.name}
                              </p>
                              <p
                                className="truncate text-[10px] font-medium"
                                style={{ color: meta.dotColor }}
                              >
                                {meta.label}
                              </p>
                            </div>
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          </button>
                        );
                      })}
                      {onlineColleaguesSummary.unmatchedActiveCount > 0 && (
                        <p className="px-2 py-1 text-[10px] text-slate-500 dark:text-slate-400">
                          +{onlineColleaguesSummary.unmatchedActiveCount}{' '}
                          {onlineColleaguesSummary.unmatchedActiveCount === 1
                            ? 'altro utente collegato'
                            : 'altri utenti collegati'}{' '}
                          non in rubrica.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setPresenceMenuOpen(false);
                      setSettingsFocusSection('ooo');
                      setSettingsOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
                  >
                    <CalendarOff className="h-3.5 w-3.5 shrink-0" />
                    <span>Imposta Ferie / Malattia...</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div ref={profileMenuContainerRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setProfileMenuOpen((v) => !v);
                setPresenceMenuOpen(false);
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <UserAvatar
                name={userName}
                email={userEmail}
                photoUrl={resolvedSelfPhotoUrl}
                contacts={contacts}
                selfEmail={userEmail}
                selfPhotoUrl={resolvedSelfPhotoUrl}
                presenceStatus={ownPresenceStatus}
                size="sm"
              />
              <span className="hidden max-w-[140px] truncate md:inline">{userName}</span>
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 top-11 z-50 w-76 max-w-[calc(100vw-24px)] rounded-xl border border-slate-200 bg-white p-3 text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                <p className="truncate text-sm font-semibold">{userName}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">{userEmail}</p>

                {/* Saved Multi-Account Switcher */}
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <span>Account in Zeno</span>
                    <span className="text-[10px] font-normal text-slate-400">Cambio rapido</span>
                  </div>
                  <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto zeno-scroll">
                    {savedAccounts.map((acc) => {
                      const isCurrent =
                        acc.email.toLowerCase() === userEmail.trim().toLowerCase();
                      return (
                        <div
                          key={acc.email}
                          className={`flex items-center gap-2 rounded-md px-1.5 py-1 text-xs ${
                            isCurrent
                              ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/50 dark:text-[#479EF5]'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={isCurrent || isLoggingIn}
                            onClick={() => handleSwitchOrAddAccount(acc.email)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
                          >
                            <UserAvatar
                              name={acc.displayName}
                              email={acc.email}
                              photoUrl={acc.photoUrl || undefined}
                              contacts={contacts}
                              selfEmail={userEmail}
                              selfPhotoUrl={resolvedSelfPhotoUrl}
                              size="xs"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold leading-tight">
                                {acc.displayName}
                              </span>
                              <span className="block truncate text-[10px] opacity-80">
                                {acc.email}
                              </span>
                            </span>
                          </button>
                          {isCurrent ? (
                            <span className="shrink-0 rounded bg-[#0F6CBD]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] dark:bg-[#479EF5]/20 dark:text-[#479EF5]">
                              Attivo
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRemoveSavedAccount(acc.email)}
                              title="Rimuovi dall'elenco"
                              aria-label={`Rimuovi ${acc.email}`}
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={isLoggingIn}
                    onClick={() => handleSwitchOrAddAccount()}
                    className="mt-1.5 flex w-full items-center gap-2 rounded-md border border-dashed border-slate-300 px-2 py-1.5 text-left text-[11px] font-semibold text-[#0F6CBD] hover:border-[#0F6CBD] hover:bg-sky-50/70 disabled:opacity-50 dark:border-slate-700 dark:text-[#479EF5] dark:hover:border-[#479EF5] dark:hover:bg-sky-950/30"
                  >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" />
                    <span>Aggiungi o cambia account Google</span>
                  </button>
                </div>

                {/* Automatic / Manual Device Mode Selector */}
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      Vista dispositivo
                    </span>
                    <span className="text-slate-400">
                      Rilevato: {detectedDeviceType === 'mobile' ? 'Smartphone' : 'Desktop'}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800">
                    {(
                      [
                        { id: 'auto', label: 'Auto' },
                        { id: 'mobile', label: 'Telefono' },
                        { id: 'desktop', label: 'PC' },
                      ] as { id: DeviceModePreference; label: string }[]
                    ).map((opt) => {
                      const selected = deviceModePref === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setDeviceModePref(opt.id);
                            setMobileMoreOpen(false);
                            setMobileSearchOpen(false);
                          }}
                          className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                            selected
                              ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {opt.id === 'mobile' && <Smartphone className="h-3 w-3" />}
                          {opt.id === 'desktop' && <Monitor className="h-3 w-3" />}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setSettingsFocusSection('general');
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
          </>
        )}
      </header>

      {/* Body: Left Outlook App Rail (Desktop) + Active Module */}
      <div
        className="relative z-10 flex min-h-0 min-w-0 flex-1 overflow-hidden"
        style={{ '--zeno-nav-w': `${preferences.paneWidths.navWidthPx}px` } as React.CSSProperties}
      >
        {/* Left Text Navigation Column (Desktop only) */}
        {!isMobile && (
        <nav
          aria-label="Moduli Workspace"
          onWheel={(e) => {
            const target = e.target as Element | null;
            if (target?.closest('[data-zeno-theme-popover="true"]')) return;
            const container = navScrollRef.current;
            if (!container) return;
            if (target && container.contains(target)) return;
            if (e.deltaY !== 0) {
              container.scrollTop += e.deltaY;
            }
          }}
          onKeyDown={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest('[data-zeno-theme-popover="true"]')) return;
            const navEl = e.currentTarget;
            const scrollEl = navScrollRef.current;
            const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'];
            if (!keys.includes(e.key)) return;
            e.preventDefault();

            if (e.key === 'PageDown' && scrollEl) {
              scrollEl.scrollTop += Math.max(120, scrollEl.clientHeight * 0.7);
              return;
            }
            if (e.key === 'PageUp' && scrollEl) {
              scrollEl.scrollTop -= Math.max(120, scrollEl.clientHeight * 0.7);
              return;
            }

            const allButtons = Array.from(
              navEl.querySelectorAll<HTMLButtonElement>('button')
            ).filter((btn) => !btn.closest('[data-zeno-theme-popover="true"]'));
            if (allButtons.length === 0) return;

            const currentIndex = target ? allButtons.indexOf(target as HTMLButtonElement) : -1;
            let nextIndex = 0;
            if (e.key === 'ArrowDown') {
              nextIndex = currentIndex >= 0 ? Math.min(allButtons.length - 1, currentIndex + 1) : 0;
            } else if (e.key === 'ArrowUp') {
              nextIndex = currentIndex >= 0 ? Math.max(0, currentIndex - 1) : allButtons.length - 1;
            } else if (e.key === 'Home') {
              nextIndex = 0;
            } else if (e.key === 'End') {
              nextIndex = allButtons.length - 1;
            }

            const nextBtn = allButtons[nextIndex];
            if (!nextBtn) return;
            nextBtn.focus({ preventScroll: true });

            if (scrollEl && scrollEl.contains(nextBtn)) {
              const btnTop = nextBtn.offsetTop - scrollEl.offsetTop;
              const btnBottom = btnTop + nextBtn.offsetHeight;
              const viewTop = scrollEl.scrollTop;
              const viewBottom = viewTop + scrollEl.clientHeight;
              if (btnTop < viewTop) {
                scrollEl.scrollTop = Math.max(0, btnTop - 6);
              } else if (btnBottom > viewBottom) {
                scrollEl.scrollTop = btnBottom - scrollEl.clientHeight + 6;
              }
            }
          }}
          className="relative z-20 flex min-h-0 w-24 shrink-0 flex-col justify-between border-r border-slate-200 bg-[#EEF2F6] px-2 py-2.5 dark:border-slate-800 dark:bg-slate-950 sm:w-[var(--zeno-nav-w)]"
        >
          <div
            ref={navScrollRef}
            className="zeno-no-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden"
          >
            {primaryNavItems.map((item) => {
              const active = activeModule === item.id;
              const badgeCount =
                item.id === 'mail'
                  ? unreadCount
                  : item.id === 'chat'
                  ? Math.max(chatUnreadCount, detachedChatUnread)
                  : item.id === 'threads'
                  ? openThreadsCount
                  : item.id === 'lifecycle'
                  ? openLifecyclesCount
                  : item.id === 'support'
                  ? supportNewCount
                  : 0;
              const isDropModule =
                item.id === 'tasks' || item.id === 'calendar' || item.id === 'lifecycle';
              const isDropHover = navDropHoverId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveModule(item.id);
                    if (item.id === 'gemini') setGeminiOpen(false);
                  }}
                  onDragOver={
                    isDropModule
                      ? (e) => {
                          if (e.dataTransfer?.types?.includes(ZENO_MAIL_MIME)) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'copy';
                            if (navDropHoverId !== item.id) setNavDropHoverId(item.id);
                          }
                        }
                      : undefined
                  }
                  onDragLeave={
                    isDropModule
                      ? () => {
                          if (navDropHoverId === item.id) setNavDropHoverId(null);
                        }
                      : undefined
                  }
                  onDrop={
                    isDropModule
                      ? async (e) => {
                          const mail = parseDraggedMail(e.dataTransfer);
                          setNavDropHoverId(null);
                          if (!mail || !token) return;
                          e.preventDefault();
                          if (item.id === 'calendar') {
                            setDraftEventFromMail({
                              summary: mail.subject,
                              description: `Rif. email da ${mail.fromName || mail.fromEmail}: ${mail.snippet}`,
                              attendees: mail.fromEmail,
                            });
                            setActiveModule('calendar');
                            notify('Email pronta per pianificazione in Calendar.', 'success');
                          } else if (item.id === 'tasks') {
                            try {
                              const lists = await listTaskLists(token);
                              const defaultListId = lists[0]?.id || '@default';
                              await createTask(token, defaultListId, {
                                title: mail.subject,
                                notes: `Da: ${mail.fromName} <${mail.fromEmail}>\n\n${mail.snippet}`,
                              });
                              notify(`Attività "${mail.subject}" creata in Google Tasks.`, 'success');
                            } catch (err) {
                              if (err instanceof WorkspaceAuthError) handleAuthExpired();
                              else notify('Impossibile creare attività in Google Tasks.', 'error');
                            }
                          } else if (item.id === 'lifecycle') {
                            const existing = lifecyclesRef.current.find((c) =>
                              caseMatchesThreadId(c, mail.threadId)
                            );
                            if (existing) {
                              setOpenLifecycleCaseRequest({
                                caseId: existing.id,
                                nonce: Date.now(),
                              });
                              setActiveModule('lifecycle');
                              notify(
                                existing.recordKind === 'project'
                                  ? `Email già collegata al progetto “${existing.subject}”.`
                                  : `Email già tracciata in Progetti (${existing.stageLabel}).`,
                                'success'
                              );
                              return;
                            }
                            try {
                              const tplPool =
                                lifecycleTemplatesRef.current.length > 0
                                  ? lifecycleTemplatesRef.current
                                  : DEFAULT_LIFECYCLE_TEMPLATES;
                              const cls = classifyEmailForLifecycle(
                                {
                                  subject: mail.subject,
                                  snippet: mail.snippet,
                                  counterpartyName: mail.fromName,
                                },
                                tplPool
                              );
                              const created = await createOrReplaceEmailLifecycle({
                                gmailThreadId: mail.threadId,
                                subject: mail.subject || '(senza oggetto)',
                                snippet: mail.snippet || '',
                                fromName: mail.fromName,
                                fromEmail: mail.fromEmail,
                                template: cls.template,
                                stageIndex: cls.suggestedStageIndex,
                                priority: cls.suggestedPriority,
                                projectRef: cls.detectedRef,
                                estimatedValue: cls.detectedValue,
                                suggestedAction: cls.suggestedAction,
                                dueAtMs: cls.suggestedDueAtMs,
                                selfEmail: user?.email || '',
                              });
                              setOpenLifecycleCaseRequest({
                                caseId: created.caseId,
                                nonce: Date.now(),
                              });
                              setActiveModule('lifecycle');
                              notify(
                                created.alreadyExisted
                                  ? 'Scheda Email Lifecycle aperta.'
                                  : `Lifecycle avviato: ${cls.template.name}.`,
                                'success'
                              );
                            } catch (err) {
                              notify(
                                err instanceof Error
                                  ? err.message
                                  : 'Impossibile avviare il ciclo di vita.',
                                'error'
                              );
                            }
                          }
                        }
                      : undefined
                  }
                  title={
                    item.id === 'chat' && badgeCount > 0
                      ? `${item.title} (${badgeCount} nuov${badgeCount === 1 ? 'o messaggio' : 'i messaggi'})`
                      : isDropModule
                      ? `${item.title} (puoi anche trascinare un’email qui sopra)`
                      : item.title
                  }
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    isDropHover
                      ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/60 dark:text-[#479EF5] dark:ring-[#479EF5]'
                      : active
                      ? 'border-l-2 border-[#0F6CBD] bg-white font-semibold text-[#0F6CBD] shadow-sm dark:border-[#479EF5] dark:bg-slate-800 dark:text-[#479EF5]'
                      : item.id === 'chat' && badgeCount > 0
                      ? 'font-semibold text-slate-900 hover:bg-white/70 dark:text-white dark:hover:bg-slate-800'
                      : 'font-medium text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {item.id === 'chat' && badgeCount > 0 && (
                      <span
                        className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badgeCount > 0 && (
                    <span
                      aria-label={
                        item.id === 'chat'
                          ? `${badgeCount} nuovi messaggi Chat`
                          : `${badgeCount} non letti`
                      }
                      className={`ml-1.5 inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold leading-none text-white tabular-nums shadow-xs ${
                        item.id === 'chat'
                          ? 'bg-red-600 ring-1 ring-white/40 shadow-sm'
                          : item.id === 'support'
                          ? 'bg-amber-600'
                          : 'bg-[#0F6CBD] dark:bg-[#2563EB]'
                      }`}
                    >
                      {badgeCount > 99 ? '99+' : badgeCount}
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

          <div
            ref={themeMenuContainerRef}
            className="relative flex shrink-0 flex-col gap-1 border-t border-slate-300/80 pt-2 dark:border-slate-800"
          >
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
                style={{
                  backgroundColor:
                    preferences.customColors.accent || getThemeById(preferences.themeId).accent,
                }}
              />
              <span className="truncate">Temi & Font</span>
            </button>

            {themeMenuOpen && (
              <div
                data-zeno-theme-popover="true"
                className="absolute bottom-10 left-full z-50 ml-2 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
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
                      const active = preferences.themeId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            updatePreferences({ themeId: t.id });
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
                              className={`h-3 w-3 shrink-0 border ${
                                t.tactileBrutal
                                  ? 'rounded-[2px]'
                                  : 'rounded-full border-slate-300/80'
                              }`}
                              style={{
                                backgroundColor: t.accent,
                                ...(t.tactileBrutal
                                  ? {
                                      borderColor: t.isDark ? '#71717A' : t.border,
                                      boxShadow: t.isDark
                                        ? '1.5px 1.5px 0 #000000'
                                        : `1.5px 1.5px 0 ${t.border}`,
                                    }
                                  : {}),
                              }}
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
                    <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Dimensione
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updatePreferences({
                              uiFontSizePct: Math.max(85, preferences.uiFontSizePct - 5),
                            })
                          }
                          className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Riduci testo"
                        >
                          A-
                        </button>
                        <button
                          type="button"
                          onClick={() => updatePreferences({ uiFontSizePct: 100 })}
                          className="min-w-[44px] rounded px-1.5 py-0.5 text-center font-mono text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                          title="Ripristina 100%"
                        >
                          {preferences.uiFontSizePct}%
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updatePreferences({
                              uiFontSizePct: Math.min(150, preferences.uiFontSizePct + 5),
                            })
                          }
                          className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          title="Ingrandisci testo"
                        >
                          A+
                        </button>
                      </div>
                    </div>
                    {ZENO_FONTS.map((f) => {
                      const active = preferences.fontId === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            updatePreferences({ fontId: f.id });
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
              onClick={() => {
                setSettingsFocusSection('general');
                setSettingsOpen(true);
              }}
              title="Impostazioni"
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <span className="truncate">Impostazioni</span>
            </button>
          </div>
        </nav>
        )}

        {!isMobile && (
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={handleNavResizeMouseDown}
            title="Trascina per ridimensionare la barra moduli"
            className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/35 sm:block"
          />
        )}

        {/* Active Module Viewport */}
        <main
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
            isMobile ? 'pb-[calc(58px+env(safe-area-inset-bottom,0px))]' : ''
          }`}
        >
          <div
            className={
              activeModule === 'mail'
                ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                : 'hidden'
            }
          >
            <MailView
              key={userEmail || 'anon'}
              isActive={activeModule === 'mail'}
              isMobile={isMobile}
              token={token}
              userEmail={userEmail}
              userName={userName}
              signature={preferences.signature}
              signaturePlacement={preferences.signaturePlacement}
              selfPhotoUrl={resolvedSelfPhotoUrl || null}
              contacts={contacts}
              searchQuery={searchQuery}
              readingPaneLayout={preferences.readingPaneLayout}
              onChangeReadingPaneLayout={(layout) =>
                updatePreferences({ readingPaneLayout: layout })
              }
              conversationOrder={preferences.conversationOrder}
              onChangeConversationOrder={(order) =>
                updatePreferences({ conversationOrder: order })
              }
              mailViewMode={preferences.mailViewMode}
              onChangeMailViewMode={(mode) => updatePreferences({ mailViewMode: mode })}
              peopleViewOpen={preferences.peopleViewOpen}
              onChangePeopleViewOpen={(open) => updatePreferences({ peopleViewOpen: open })}
              mailConversationView={preferences.mailConversationView}
              onChangeMailConversationView={(grouped) =>
                updatePreferences({ mailConversationView: grouped })
              }
              foldersCollapsed={preferences.mailFoldersCollapsed}
              onToggleFoldersCollapsed={() =>
                updatePreferences({
                  mailFoldersCollapsed: !preferences.mailFoldersCollapsed,
                })
              }
              autoMarkReadDelaySec={preferences.autoMarkReadDelaySec}
              paneWidths={preferences.paneWidths}
              onChangePaneWidths={updatePaneWidths}
              pinnedGroupEmails={preferences.pinnedGroupEmails}
              onChangePinnedGroupEmails={(emails) =>
                updatePreferences({ pinnedGroupEmails: emails })
              }
              onThreadMarkedRead={() => void pollInboxUnread()}
              onOptimisticUnreadDelta={(delta) =>
                setUnreadCount((prev) => Math.max(0, prev + delta))
              }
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
              onReauthAccount={handleReauthAccount}
              onNotify={notify}
              refreshTrigger={refreshTrigger}
              autoMailSyncTick={autoMailSyncTick}
              scheduledRefreshTick={scheduledRefreshTick}
              snoozeRefreshTick={snoozeRefreshTick}
              draftDirtyTick={draftDirtyTick}
              onScheduledChanged={() => setScheduledRefreshTick((n) => n + 1)}
              onSnoozedChanged={() => {
                setSnoozeRefreshTick((n) => n + 1);
                void pollInboxUnread();
              }}
              openThreadRequest={openThreadRequest}
              onClearOpenThreadRequest={() => setOpenThreadRequest(null)}
              targetFolderRequest={targetFolderRequest}
              followUps={followUps}
              onFollowUpsChanged={() => {
                if (user?.email) {
                  setFollowUps(loadFollowUps(user.email));
                }
              }}
              onContactsChanged={loadWorkspaceContacts}
              presenceByEmail={presenceByEmail}
              onDiscoverPresenceEmails={handleDiscoverPresenceEmails}
              onStartChat={handleStartChatWith}
              onOpenRulesModule={() => setActiveModule('rules')}
              onOpenSharedThread={(sharedThreadId) => {
                setOpenSharedThreadRequest({ threadDocId: sharedThreadId, nonce: Date.now() });
                setActiveModule('threads');
              }}
              lifecycles={lifecycles}
              lifecycleTemplates={lifecycleTemplates}
              onOpenLifecycleCase={(caseId) => {
                setOpenLifecycleCaseRequest({ caseId, nonce: Date.now() });
                setActiveModule('lifecycle');
              }}
              onOpenLifecycleTemplateStudio={(initialTemplateId) => {
                setLifecycleStudioState({ open: true, initialTemplateId });
              }}
              collabDrafts={collabDrafts}
              onOpenCollabDraft={(draft) =>
                handleOpenCompose({
                  mode: 'draft',
                  draftId:
                    draft.ownerUid === user?.uid && draft.gmailDraftId
                      ? draft.gmailDraftId
                      : undefined,
                  to: draft.to,
                  cc: draft.cc,
                  bcc: draft.bcc,
                  subject: draft.subject,
                  initialBodyHtml: draft.bodyHtml,
                  collabDraftId: draft.id,
                  initialLiveBlockIds: draft.liveBlockIds,
                })
              }
              onWorkspaceMutated={() => setRefreshTrigger((n) => n + 1)}
              openLocalEmailFileRequest={openLocalEmailFileRequest}
              onClearOpenLocalEmailFileRequest={() => {
                setOpenLocalEmailFileRequest((prev) => {
                  if (prev) void clearPendingLocalLaunchFile(prev.nonce);
                  return null;
                });
              }}
            />
          </div>

          {activeModule === 'calendar' && (
            <CalendarView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              contacts={contacts}
              initialDraftEvent={draftEventFromMail}
              onClearInitialDraftEvent={() => setDraftEventFromMail(null)}
              refreshTrigger={refreshTrigger}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'contacts' && (
            <ContactsView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              isMobile={isMobile}
              contacts={contacts}
              loading={loadingContacts}
              onRefresh={loadWorkspaceContacts}
              onStartChat={handleStartChatWith}
              onComposeTo={(email, name) => {
                handleOpenCompose({
                  mode: 'new',
                  to: name ? `${name} <${email}>` : email,
                  subject: '',
                });
              }}
              onOpenThreadInMail={(threadId) => {
                setActiveModule('mail');
                setOpenThreadRequest({ threadId, nonce: Date.now() });
              }}
              onSearchInMail={(query) => {
                setSearchDraft(query);
                setSearchQuery(query);
                setActiveModule('mail');
              }}
              presenceByEmail={presenceByEmail}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'groups' && (
            <GroupsView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              selfPhotoUrl={resolvedSelfPhotoUrl || null}
              contacts={contacts}
              searchQuery={searchQuery}
              pinnedGroupEmails={preferences.pinnedGroupEmails}
              onChangePinnedGroupEmails={(emails) =>
                updatePreferences({ pinnedGroupEmails: emails })
              }
              onOpenCompose={handleOpenCompose}
              presenceByEmail={presenceByEmail}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
              onMailMutated={() => setRefreshTrigger((n) => n + 1)}
              refreshTrigger={refreshTrigger}
            />
          )}

          {activeModule === 'tasks' && (
            <TasksView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              refreshTrigger={refreshTrigger}
              focusNewTaskNonce={focusNewTaskNonce}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'drive' && (
            <DriveView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              contacts={contacts}
              openFileRequest={openDriveFileRequest}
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

          {activeModule === 'sheets' && (
            <SheetsView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              signature={preferences.signature}
              contacts={contacts}
              searchQuery={searchQuery}
              onAuthExpired={handleAuthExpired}
              onReauthAccount={handleReauthAccount}
              onNotify={notify}
              refreshTrigger={refreshTrigger}
            />
          )}

          {activeModule === 'docs' && (
            <DocsView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              contacts={contacts}
              searchQuery={searchQuery}
              onAuthExpired={handleAuthExpired}
              onReauthAccount={handleReauthAccount}
              onNotify={notify}
              refreshTrigger={refreshTrigger}
            />
          )}

          {activeModule === 'notes' && (
            <NotesView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              userName={userName}
              contacts={contacts}
              presenceByEmail={presenceByEmail}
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

          {activeModule === 'threads' && (
            <ThreadsView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              userUid={user?.uid || ''}
              userEmail={userEmail}
              userName={userName}
              contacts={contacts}
              presenceByEmail={presenceByEmail}
              openSharedThreadRequest={openSharedThreadRequest}
              onOpenThreadInMail={(gmailThreadId) => {
                setActiveModule('mail');
                setOpenThreadRequest({ threadId: gmailThreadId, nonce: Date.now() });
              }}
              onReplyToCustomer={(initial) => handleOpenCompose(initial)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'lifecycle' && token && (
            <LifecycleView
              key={userEmail || 'anon'}
              token={token}
              userEmail={userEmail}
              userName={userName}
              isMobile={isMobile}
              items={lifecycles}
              templates={lifecycleTemplates}
              contacts={contacts}
              openCaseRequest={openLifecycleCaseRequest}
              onClearOpenCaseRequest={() => setOpenLifecycleCaseRequest(null)}
              onOpenTemplateStudio={(initialTemplateId) => {
                setLifecycleStudioState({ open: true, initialTemplateId });
              }}
              onOpenThreadInMail={(gmailThreadId) => {
                const raw = (gmailThreadId || '').trim();
                const cleanId = raw.startsWith('thread:')
                  ? raw.slice('thread:'.length).trim()
                  : raw;
                if (!cleanId || cleanId.startsWith('none_')) {
                  notify('Questo elemento non ha ancora un’email collegata.', 'error');
                  return;
                }
                setOpenThreadRequest((prev) => ({
                  threadId: cleanId,
                  nonce: Math.max(Date.now(), (prev?.nonce ?? 0) + 1),
                }));
                setActiveModule('mail');
              }}
              onGoToMail={() => setActiveModule('mail')}
              onComposeReply={(initial) => handleOpenCompose(initial)}
              onAuthExpired={handleAuthExpired}
              onReauthAccount={handleReauthAccount}
              onNotify={notify}
            />
          )}

          {activeModule === 'chat' && (
            <ChatView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              contacts={contacts}
              userEmail={userEmail}
              userName={userName}
              selfPhotoUrl={resolvedSelfPhotoUrl || null}
              unreadBySpace={chatUnreadBySpace}
              onSpaceRead={handleChatSpaceRead}
              sidebarWidthPx={preferences.paneWidths.chatSidebarWidthPx}
              onChangeSidebarWidthPx={(px) => updatePaneWidths({ chatSidebarWidthPx: px })}
              onIncomingMessage={handleChatIncomingMessage}
              presenceByEmail={presenceByEmail}
              onDiscoverPresenceEmails={handleDiscoverPresenceEmails}
              openChatRequest={openChatRequest}
              onClearOpenChatRequest={handleClearOpenChatRequest}
              onDetachChat={handleDetachChatFromView}
              detachedSpaceName={detachedChat?.space.name || null}
              onReauthorizeChat={handleReauthorizeChat}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'meet' && (
            <MeetView
              key={userEmail || 'anon'}
              token={token}
              onShareMeetByEmail={(meetUri, code) => {
                handleOpenCompose({
                  mode: 'new',
                  to: '',
                  subject: `Invito Google Meet (${code})`,
                  quotedHtml: `<p>Partecipa alla videoconferenza Google Meet:</p><p><a href="${meetUri}">${meetUri}</a></p>`,
                });
              }}
              onMeetCallStarted={() => setManualMeetCallUntilMs(Date.now() + 45 * 60_000)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'rules' && (
            <RulesView
              key={userEmail || 'anon'}
              token={token}
              contacts={contacts}
              searchQuery={searchQuery}
              refreshTrigger={refreshTrigger}
              onSearchInMail={(query) => {
                setSearchDraft(query);
                setSearchQuery(query);
                setActiveModule('mail');
              }}
              onLabelsChanged={() => setRefreshTrigger((n) => n + 1)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'portal' && (
            <PortalView
              key={userEmail || 'anon'}
              userEmail={userEmail}
              isMobile={isMobile}
              onNotify={notify}
            />
          )}

          {activeModule === 'support' && (
            <SupportView
              key={userEmail || 'anon'}
              token={token}
              isMobile={isMobile}
              userUid={user?.uid || ''}
              userEmail={userEmail}
              userName={userName}
              contacts={contacts}
              helpdeskRole={helpdeskRole}
              onNotify={notify}
            />
          )}

          {activeModule === 'gemini' && (
            <GeminiView
              key={userEmail || 'anon'}
              token={token}
              userName={userName}
              userEmail={userEmail}
              contacts={contacts}
              onOpenCompose={handleOpenCompose}
              onOpenEmailThread={(threadId) => {
                setActiveModule('mail');
                setOpenThreadRequest({ threadId, nonce: Date.now() });
              }}
              onNavigateModule={(mod) => {
                setActiveModule(mod);
                if (mod === 'gemini') setGeminiOpen(false);
              }}
              onWorkspaceMutated={() => setRefreshTrigger((n) => n + 1)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'gemini-ia' && (
            <GeminiIaHubView
              userEmail={userEmail}
              mailContext={activeMailContext}
              onOpenZenoTools={() => {
                setActiveModule('gemini');
                setGeminiOpen(false);
              }}
              onOpenMail={() => setActiveModule('mail')}
              onNotify={notify}
            />
          )}

          {activeModule === 'pst' && (
            <PstViewer
              token={token}
              contacts={contacts}
              onForwardViaGmail={(initial) => handleOpenCompose(initial)}
              onWorkspaceMutated={() => setRefreshTrigger((n) => n + 1)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'whatsapp' && (
            <WhatsAppView
              token={token}
              contacts={contacts}
              initialDraft={whatsappDraft}
              onClearInitialDraft={() => setWhatsappDraft(null)}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          )}

          {activeModule === 'info' && <AppInfoView />}
        </main>

        {myDayOpen && (
          <MyDayPanel
            key={userEmail || 'anon'}
            token={token}
            isMobile={isMobile}
            onClose={() => {
              setMyDayOpen(false);
              try {
                localStorage.setItem('zeno_myday_open', 'false');
              } catch {
                // ignore
              }
            }}
            onOpenCalendar={() => {
              setActiveModule('calendar');
              if (isMobile) setMyDayOpen(false);
            }}
            onOpenTasks={() => {
              setActiveModule('tasks');
              if (isMobile) setMyDayOpen(false);
            }}
            onScheduleFromEmail={(summary, description, attendees, extra) => {
              setDraftEventFromMail({
                summary,
                description,
                attendees,
                ...(extra || {}),
              });
              setActiveModule('calendar');
              if (isMobile) setMyDayOpen(false);
            }}
            onMeetCallStarted={() => setManualMeetCallUntilMs(Date.now() + 45 * 60_000)}
            onAuthExpired={handleAuthExpired}
            onNotify={notify}
          />
        )}

        {geminiOpen && (
          <GeminiPanel
            token={token}
            isMobile={isMobile}
            userName={userName}
            userEmail={userEmail}
            activeModuleLabel={
              [...primaryNavItems, ...toolNavItems].find((item) => item.id === activeModule)?.label ||
              'Workspace'
            }
            contacts={contacts}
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
            onOpenCompose={handleOpenCompose}
            onOpenEmailThread={(threadId) => {
              setActiveModule('mail');
              setOpenThreadRequest({ threadId, nonce: Date.now() });
            }}
            onNavigateModule={(mod) => {
              setActiveModule(mod);
              if (mod === 'gemini') setGeminiOpen(false);
            }}
            onWorkspaceMutated={() => setRefreshTrigger((n) => n + 1)}
            onAuthExpired={handleAuthExpired}
            onNotify={notify}
          />
        )}
      </div>

      {/* Multi-draft Dockable Compose Windows */}
      {(() => {
        const minimizedSessions = composeSessions.filter((s) => s.isMinimized);
        return composeSessions.map((session, idx) => {
          const dockIdx = session.isMinimized
            ? minimizedSessions.findIndex((m) => m.id === session.id)
            : 0;
          return (
            <ComposeModal
              key={session.id}
              open={true}
              isMobile={isMobile}
              initial={session.initial}
              token={token}
              userEmail={userEmail}
              userName={userName}
              senderOptions={senderOptions}
              signature={preferences.signature}
              signaturePlacement={preferences.signaturePlacement}
              contacts={contacts}
              minimized={session.isMinimized}
              dockIndex={Math.max(0, dockIdx)}
              openOrderIndex={idx}
              zIndex={session.zOrder}
              onMinimizeChange={(nextMin) => {
                setComposeSessions((prev) =>
                  prev.map((s) => {
                    if (s.id !== session.id) return s;
                    if (!nextMin) {
                      composeZCounterRef.current += 1;
                      return { ...s, isMinimized: false, zOrder: composeZCounterRef.current };
                    }
                    return { ...s, isMinimized: true };
                  })
                );
              }}
              onFocus={() => {
                setComposeSessions((prev) => {
                  const maxZ = Math.max(...prev.map((s) => s.zOrder), 110);
                  const target = prev.find((s) => s.id === session.id);
                  if (!target || target.zOrder === maxZ) return prev;
                  composeZCounterRef.current = Math.max(composeZCounterRef.current + 1, maxZ + 1);
                  const nextZ = composeZCounterRef.current;
                  return prev.map((s) => (s.id === session.id ? { ...s, zOrder: nextZ } : s));
                });
              }}
              onClose={() =>
                setComposeSessions((prev) => prev.filter((s) => s.id !== session.id))
              }
              onSent={() => setRefreshTrigger((n) => n + 1)}
              onDraftChanged={() => setDraftDirtyTick((n) => n + 1)}
              onScheduled={() => setScheduledRefreshTick((n) => n + 1)}
              onFollowUpChanged={() => {
                if (user?.email) {
                  setFollowUps(loadFollowUps(user.email));
                }
              }}
              onQueueSend={(queueData) => {
                const previousPending = pendingSendRef.current;
                if (previousPending) {
                  pendingSendRef.current = null;
                  void handleDispatchPendingSendImmediate(previousPending);
                }
                setPendingSend({
                  id: `ps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  payload: queueData.payload,
                  followUpDays: queueData.followUpDays,
                  activeDraftId: queueData.activeDraftId,
                  collabDraftId: queueData.collabDraftId,
                  liveBlockIds: queueData.liveBlockIds,
                  sessionInitial: queueData.sessionInitial,
                  secondsLeft: 5,
                });
              }}
              onAuthExpired={handleAuthExpired}
              onNotify={notify}
            />
          );
        });
      })()}

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsFocusSection('general');
        }}
        userEmail={userEmail}
        token={token}
        preferences={preferences}
        onUpdatePreferences={updatePreferences}
        onAuthExpired={handleAuthExpired}
        onNotify={notify}
        focusSection={settingsFocusSection}
        onVacationUpdated={(vacSettings, absenceType) => {
          const detected = detectActiveVacationStatus(vacSettings, absenceType);
          setAutoAbsenceType(detected.absenceType);
          setAutoAbsenceUntil(detected.endMs);
        }}
      />

      {/* Mid-session Google OAuth 1-Click Renewal Modal (keeps open work intact up to 150 min) */}
      {sessionRefreshNeeded && (
        <div
          className="fixed inset-0 z-[230] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Rinnova collegamento Google Workspace
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  La tua sessione Zeno (impostata a{' '}
                  <strong>{preferences.sessionTimeoutMinutes} minuti</strong>) è ancora attiva e il tuo lavoro è stato mantenuto. Google richiede solo di confermare il token dopo 60 minuti.
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="truncate">Account: {userEmail}</span>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={refreshingSession}
                onClick={handleLogout}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Disconnetti
              </button>
              <button
                type="button"
                disabled={refreshingSession}
                onClick={handleRefreshGoogleSession}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingSession ? 'animate-spin' : ''}`} />
                {refreshingSession ? 'Rinnovo in corso...' : 'Continua con 1 click'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      {isMobile && (
        <nav
          aria-label="Navigazione Smartphone"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95"
        >
          <div className="grid h-[58px] grid-cols-5 items-center">
            {[
              { id: 'mail' as ActiveModule, label: 'Posta', icon: Mail, badge: unreadCount },
              { id: 'calendar' as ActiveModule, label: 'Calendar', icon: CalendarDays, badge: 0 },
              { id: 'chat' as ActiveModule, label: 'Chat', icon: MessageSquare, badge: Math.max(chatUnreadCount, detachedChatUnread) },
              { id: 'tasks' as ActiveModule, label: 'Attività', icon: CheckSquare, badge: 0 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeModule === tab.id && !mobileMoreOpen;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setActiveModule(tab.id);
                  }}
                  className={`relative flex h-full flex-col items-center justify-center gap-0.5 text-[10px] transition-colors ${
                    active
                      ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                      : 'font-medium text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {tab.badge > 0 && (
                      <span
                        className={`absolute -right-2.5 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold leading-none text-white tabular-nums shadow-xs ${
                          tab.id === 'chat' ? 'bg-red-600' : 'bg-[#0F6CBD]'
                        }`}
                      >
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    )}
                  </div>
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              className={`flex h-full flex-col items-center justify-center gap-0.5 text-[10px] transition-colors ${
                mobileMoreOpen || !isMobilePrimaryTab
                  ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                  : 'font-medium text-slate-500 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="h-5 w-5" />
              <span className="truncate">Altro</span>
            </button>
          </div>
        </nav>
      )}

      {/* Mobile "Altro" Workspace App Launcher Sheet */}
      {isMobile && mobileMoreOpen && (
        <div
          className="fixed inset-0 z-[220] flex flex-col justify-end bg-slate-950/55 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMoreOpen(false);
          }}
        >
          <div className="pb-safe max-h-[82vh] overflow-y-auto rounded-t-3xl border-t border-slate-200 bg-white px-4 pb-6 pt-3 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Tutti i moduli Zeno Workspace
              </h2>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Chiudi menu moduli"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {allNavItems
                .filter(
                  (item) =>
                    item.id !== 'mail' &&
                    item.id !== 'calendar' &&
                    item.id !== 'chat' &&
                    item.id !== 'tasks'
                )
                .map((item) => {
                  const active = activeModule === item.id;
                  const modBadge =
                    item.id === 'support'
                      ? supportNewCount
                      : item.id === 'threads'
                      ? openThreadsCount
                      : item.id === 'lifecycle'
                      ? openLifecyclesCount
                      : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveModule(item.id);
                        setMobileMoreOpen(false);
                        if (item.id === 'gemini') setGeminiOpen(false);
                      }}
                      className={`relative flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-center text-xs transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-sky-50 font-semibold text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-slate-50/80 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-200'
                      }`}
                    >
                      <div className="relative">
                        {getMobileModuleIcon(item.id, 'h-5 w-5')}
                        {modBadge > 0 && (
                          <span className="absolute -right-2.5 -top-1 rounded-full bg-[#0F6CBD] px-1 font-mono text-[9px] font-bold leading-tight text-white tabular-nums">
                            {modBadge > 99 ? '99+' : modBadge}
                          </span>
                        )}
                      </div>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
            </div>

            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setMobileThemeModalOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Palette className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Temi & Font
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setSettingsFocusSection('general');
                    setSettingsOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Settings className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Impostazioni
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <PWAInstallButton compact={false} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Themes & Fonts Sheet */}
      {isMobile && mobileThemeModalOpen && (
        <div
          className="fixed inset-0 z-[220] flex flex-col justify-end bg-slate-950/55 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileThemeModalOpen(false);
          }}
        >
          <div className="pb-safe flex max-h-[82vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Temi, Colori & Font
              </h3>
              <button
                type="button"
                onClick={() => setMobileThemeModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center border-b border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setAppearanceTab('theme')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                  appearanceTab === 'theme'
                    ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Palette className="h-3.5 w-3.5" />
                Colori ({ZENO_THEMES.length})
              </button>
              <button
                type="button"
                onClick={() => setAppearanceTab('font')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                  appearanceTab === 'font'
                    ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                Font ({ZENO_FONTS.length})
              </button>
            </div>
            <div className="zeno-scroll flex-1 space-y-1 overflow-y-auto p-3">
              {appearanceTab === 'theme'
                ? ZENO_THEMES.map((t) => {
                    const active = preferences.themeId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          updatePreferences({ themeId: t.id });
                          setMobileThemeModalOpen(false);
                        }}
                        className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs ${
                          active
                            ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <span
                            className={`h-4 w-4 shrink-0 border ${
                              t.tactileBrutal
                                ? 'rounded-[2px]'
                                : 'rounded-full border-slate-300/80'
                            }`}
                            style={{
                              backgroundColor: t.accent,
                              ...(t.tactileBrutal
                                ? {
                                    borderColor: t.isDark ? '#71717A' : t.border,
                                    boxShadow: t.isDark
                                      ? '1.5px 1.5px 0 #000000'
                                      : `1.5px 1.5px 0 ${t.border}`,
                                  }
                                : {}),
                            }}
                          />
                          <span className="truncate">{t.name}</span>
                        </span>
                        {active && <Check className="h-4 w-4 shrink-0" />}
                      </button>
                    );
                  })
                : ZENO_FONTS.map((f) => {
                    const active = preferences.fontId === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          updatePreferences({ fontId: f.id });
                          setMobileThemeModalOpen(false);
                        }}
                        className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs ${
                          active
                            ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="truncate"
                          style={f.cssFamily ? { fontFamily: f.cssFamily } : undefined}
                        >
                          {f.name}
                        </span>
                        {active && <Check className="h-4 w-4 shrink-0" />}
                      </button>
                    );
                  })}
            </div>
          </div>
        </div>
      )}

      {/* Undo Send (Annulla Invio) Floating Countdown Pill */}
      {pendingSend && (
        <div
          role="alert"
          className={`fixed z-[240] flex items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs text-white shadow-2xl dark:border-slate-600 ${
            isMobile
              ? 'bottom-20 left-4 right-4 justify-between'
              : 'bottom-6 left-1/2 -translate-x-1/2'
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"></span>
              <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500"></span>
            </span>
            <span className="truncate">
              Invio a <strong>{pendingSend.payload.to}</strong> tra {pendingSend.secondsLeft}s...
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleCancelPendingSend}
              className="rounded-lg bg-amber-500 px-3 py-1 font-bold text-slate-950 transition-colors hover:bg-amber-400"
            >
              Annulla invio
            </button>
            <button
              type="button"
              onClick={() => void handleDispatchPendingSendImmediate()}
              className="text-[11px] text-slate-400 underline hover:text-white"
            >
              Invia subito
            </button>
          </div>
        </div>
      )}

      {/* Universal Command Palette (Ctrl+K / ⌘K) */}
      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        token={token || ''}
        contacts={contacts}
        followUps={followUps}
        currentThemeId={preferences.themeId}
        myDayOpen={myDayOpen}
        onNavigateModule={(mod) => {
          setActiveModule(mod as ActiveModule);
          if (mod === 'gemini') setGeminiOpen(false);
        }}
        onOpenCompose={(to, name) => {
          handleOpenCompose({
            mode: 'new',
            to: to ? (name ? `${name} <${to}>` : to) : '',
            subject: '',
          });
        }}
        onOpenNewCalendarEvent={() => {
          setActiveModule('calendar');
          setDraftEventFromMail({
            summary: 'Nuovo evento',
            description: '',
            attendees: '',
          });
        }}
        onOpenNewTask={() => {
          setActiveModule('tasks');
          setFocusNewTaskNonce(Date.now());
        }}
        onOpenDriveFile={(file) => {
          setActiveModule('drive');
          setOpenDriveFileRequest({ file, nonce: Date.now() });
        }}
        onOpenThreadInMail={(threadId) => {
          setActiveModule('mail');
          setOpenThreadRequest({ threadId, nonce: Date.now() });
        }}
        onOpenFollowUpsFolder={() => {
          setActiveModule('mail');
          setTargetFolderRequest({ folderId: '__FOLLOWUPS__', nonce: Date.now() });
        }}
        onSearchInMail={(query) => {
          setActiveModule('mail');
          setSearchDraft(query);
          setSearchQuery(query);
        }}
        onToggleMyDay={handleToggleMyDay}
        onToggleGeminiPanel={() => {
          setGeminiOpen((prev) => {
            const next = !prev;
            if (next) setMyDayOpen(false);
            return next;
          });
        }}
        onOpenSettings={(section) => {
          setSettingsFocusSection(section || 'general');
          setSettingsOpen(true);
        }}
        onSelectTheme={(themeId) => updatePreferences({ themeId })}
        onAuthExpired={handleAuthExpired}
      />

      <LifecycleTemplateModal
        open={lifecycleStudioState.open}
        templates={lifecycleTemplates}
        initialTemplateId={lifecycleStudioState.initialTemplateId}
        onClose={() => setLifecycleStudioState({ open: false })}
        onSaved={() => {
          setLifecycleStudioState({ open: false });
        }}
        onNotify={notify}
      />

      {/* Visible Interactive Chat Notification Pop-up Stack */}
      {chatPopups.length > 0 && (
        <div
          aria-live="assertive"
          className={`fixed z-[245] flex flex-col gap-2.5 ${
            isMobile ? 'left-3 right-3 top-16' : 'right-4 top-16 w-[360px]'
          }`}
        >
          {chatPopups.map((popup) => {
            const handleOpenPopupChat = () => {
              dismissChatPopup(popup.id);
              if (popup.spaceName) {
                setChatUnreadBySpace((prev) => {
                  if (!prev[popup.spaceName!]) return prev;
                  const next = { ...prev };
                  delete next[popup.spaceName!];
                  return next;
                });
              }
              if (popup.spaceName && detachedChat?.space.name === popup.spaceName) {
                setDetachedChatMinimized(false);
                setDetachedChatUnread(0);
                return;
              }
              setActiveModule('chat');
              if (popup.spaceName) {
                const nameHint =
                  popup.spaceTitle ||
                  (popup.senderLabel &&
                  popup.senderLabel !== 'Nuova conversazione Google Chat' &&
                  popup.senderLabel !== 'Collega Google Chat'
                    ? popup.senderLabel
                    : undefined);
                setOpenChatRequest({ spaceName: popup.spaceName, name: nameHint, nonce: Date.now() });
              }
            };

            return (
              <div
                key={popup.id}
                role="alertdialog"
                aria-label={popup.isNewChat ? 'Nuova chat Google Chat' : 'Nuovo messaggio Google Chat'}
                className="overflow-hidden rounded-2xl border border-red-200/90 bg-white shadow-2xl ring-1 ring-slate-900/10 dark:border-red-900/70 dark:bg-slate-900 dark:ring-white/10"
              >
                <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-rose-500 to-amber-500" />
                <div className="p-3.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow-sm">
                        <MessageSquare className="h-4 w-4" />
                        <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-400 dark:border-slate-900" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md bg-red-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            {popup.isNewChat ? 'Nuova chat' : 'Nuovo messaggio Chat'}
                          </span>
                          {popup.spaceTitle && popup.spaceTitle !== popup.senderLabel && (
                            <span className="truncate text-[11px] font-medium text-slate-400 dark:text-slate-500">
                              in {popup.spaceTitle}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-bold text-slate-900 dark:text-white">
                          {popup.senderLabel}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => dismissChatPopup(popup.id)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      title="Chiudi avviso"
                      aria-label="Chiudi avviso chat"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenPopupChat}
                    className="mt-2 block w-full rounded-xl bg-slate-50 px-3 py-2 text-left text-xs leading-relaxed text-slate-700 transition-colors hover:bg-slate-100 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span className="line-clamp-2">{popup.previewText}</span>
                  </button>

                  <div className="mt-2.5 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => dismissChatPopup(popup.id)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                    >
                      Ignora
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenPopupChat}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-red-700"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Apri chat
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed z-[250] rounded-lg px-4 py-2.5 text-xs font-semibold text-white shadow-lg ${
            isMobile ? 'bottom-20 left-4 right-4 text-center' : 'bottom-4 right-4'
          } ${toast.type === 'error' ? 'bg-red-600' : 'bg-slate-900 dark:bg-[#0F6CBD]'}`}
        >
          {toast.message}
        </div>
      )}

      {detachedChat && token && !needsAuth && (
        <DetachedChatPopup
          target={detachedChat}
          token={token}
          isMobile={isMobile}
          contacts={contacts}
          userEmail={userEmail}
          userName={userName}
          selfPhotoUrl={resolvedSelfPhotoUrl || null}
          presenceByEmail={presenceByEmail}
          minimized={detachedChatMinimized}
          onToggleMinimized={(next) => {
            setDetachedChatMinimized(next);
            if (!next) {
              setDetachedChatUnread(0);
            }
          }}
          unreadWhileMinimized={detachedChatUnread}
          onClearUnread={() => {
            setDetachedChatUnread(0);
            setChatUnreadBySpace((prev) => {
              if (!prev[detachedChat.space.name]) return prev;
              const next = { ...prev };
              delete next[detachedChat.space.name];
              return next;
            });
          }}
          onIncomingMessage={(sender, text, spaceName) => {
            if (detachedChatMinimized) {
              setDetachedChatUnread((n) => n + 1);
              setChatUnreadBySpace((prev) => ({
                ...prev,
                [spaceName]: (prev[spaceName] || 0) + 1,
              }));
              triggerChatAlert(sender, text, undefined, {
                spaceName,
                spaceTitle: detachedChat.title,
              });
            }
          }}
          onOpenInFullChat={(sp) => {
            setActiveModule('chat');
            setOpenChatRequest({ spaceName: sp.name, nonce: Date.now() });
          }}
          onDiscoverPresenceEmails={handleDiscoverPresenceEmails}
          onReauthorizeChat={handleReauthorizeChat}
          onAuthExpired={handleAuthExpired}
          onNotify={notify}
          onClose={() => {
            setDetachedChat(null);
            setDetachedChatMinimized(false);
            setDetachedChatUnread(0);
          }}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
