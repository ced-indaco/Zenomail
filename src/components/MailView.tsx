import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlarmClock,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Banknote,
  BellOff,
  Briefcase,
  Building2,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Database,
  Download,
  DraftingCompass,
  ExternalLink,
  Eye,
  EyeOff,
  File as FileIcon,
  FileArchive,
  FileCode,
  FileDown,
  FileEdit,
  FileImage,
  FileSpreadsheet,
  FileStack,
  FileText,
  FileType,
  Filter,
  Folder,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Forward,
  GripHorizontal,
  GripVertical,
  HardDriveUpload,
  History,
  Hourglass,
  Inbox,
  Info,
  Keyboard,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Mail,
  MailCheck,
  MailOpen,
  MapPin,
  Maximize2,
  Menu,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Minimize2,
  MonitorUp,
  MoreHorizontal,
  PanelBottom,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  PanelRightOpen,
  Paperclip,
  Pencil,
  PenSquare,
  Plus,
  Presentation,
  Printer,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  StickyNote,
  Table as TableIcon,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import {
  compareThreadsNewestFirst,
  createGmailFilter,
  createLabel,
  deleteDraft,
  deleteGmailFilter,
  deleteLabel,
  DiscoveredGroup,
  downloadAttachment,
  downloadAttachmentBytes,
  downloadAttachmentStandardBase64,
  EmailAttachment,
  extractGroupInfoFromMessage,
  findDraftIdByMessageId,
  getMailboxHistoryId,
  getSingleMessageAsThread,
  getTagDisplayName,
  getThread,
  GmailCategory,
  GmailFilter,
  GmailLabel,
  GmailSendAsAlias,
  hasHistoryUpdatesSince,
  isMessageRealGroupThread,
  isThreadSoleToMe,
  listGmailFilters,
  listLabels,
  listMessages,
  listSendAsAliases,
  listThreads,
  modifyMessageLabels,
  modifyThreadLabels,
  OutgoingAttachment,
  parseEmailAddress,
  ParsedListUnsubscribe,
  ParsedMessage,
  parseListUnsubscribe,
  sendDraft,
  sendEmail,
  sendReadReceiptConfirmation,
  sortThreadsNewestFirst,
  splitEmailHeaderList,
  ThreadSummary,
  trashMessage,
  trashThread,
  WorkspaceAuthError,
  ZENO_TAG_LABEL_PREFIX,
  ZENO_TAG_PALETTE,
} from '../lib/gmailApi';
import {
  ExternalMonitorPortal,
  openExternalMonitorWindow,
} from '../lib/externalMonitorWindow';
import {
  clearMailCacheForUser,
  deleteCachedFolderPrefix,
  getCachedFolder,
  getCachedThread,
  removeThreadFromCachedFolders,
  setCachedFolder,
  setCachedThread,
  updateCachedThreadFlags,
} from '../lib/mailCache';
import {
  buildImmediateCidMap,
  isAttachmentReferencedInline,
  replaceCidUrlsInHtml,
  resolveMissingCidImages,
  sanitizeEmailHtmlWithImages,
} from '../lib/emailImages';
import { askGeminiAssist, extractCalendarEventFromEmail } from '../lib/geminiClient';
import {
  buildMsgBlob,
  ParsedMsgEmail,
  parseMsgFile,
  sanitizeMsgFilename,
} from '../lib/msgFormat';
import {
  buildEmlBlob,
  parseEmlFile,
  sanitizeEmlFilename,
} from '../lib/emlFormat';
import {
  loadScheduledSends,
  removeScheduledSend,
  ScheduledEmailJob,
} from '../lib/scheduledSend';
import {
  ConversationOrder,
  MailViewMode,
  PaneWidths,
  ReadingPaneLayout,
  shouldIncludeSignature,
  type SignaturePlacement,
} from '../lib/userPreferences';
import {
  createDriveFolder,
  createGoogleDocWithContent,
  createTask,
  DriveFile,
  getContactEmails,
  getOfficeGoogleConversionTarget,
  listDriveFiles,
  listTaskLists,
  loadZenoNotesFromDrive,
  saveZenoNotesToDrive,
  uploadFileToDrive,
  WorkspaceContact,
  type ZenoNote,
} from '../lib/workspaceApis';
import {
  ensureSnoozedLabelId,
  getSnoozePresets,
  loadSnoozedEmails,
  removeSnoozedEmail,
  saveSnoozedEmail,
  SnoozedEmailItem,
} from '../lib/snoozeService';
import {
  FollowUpItem,
  loadFollowUps,
  removeFollowUp,
  saveFollowUp,
  updateFollowUp,
} from '../lib/followUpService';
import {
  analyzePecAndForward,
  buildPreReplyBriefing,
  extractOperationalEntities,
  extractThreadDocuments,
  loadCollapsedInsightsPrefs,
  loadDismissedProjectSuggestions,
  loadWaitingOverrides,
  saveCollapsedInsightsPrefs,
  saveDismissedProjectSuggestion,
  saveWaitingOverride,
  suggestNewLifecycleForThread,
  suggestProjectForThread,
  type OperationalEntity,
  type ProjectRoutingSuggestion,
} from '../lib/mailInsights';
import { ZENO_MAIL_MIME, ZenoDraggedMail } from '../lib/zenoDragDrop';
import {
  AttachmentPreviewModal,
  isPreviewableAttachment,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { AppInfoModal } from './AppInfoModal';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { InlineAttachmentViewer } from './InlineAttachmentViewer';
import { ComposeInitialState, ComposeModal } from './ComposeModal';
import {
  exportEmailToPdf,
  PrintableEmailDocument,
  printEmailDocument,
  sanitizePdfFilename,
} from '../lib/emailPrint';
import { normalizeEmailKey, ZenoPresenceStatus } from '../lib/presenceService';
import {
  buildCanonicalContactIndex,
  buildSelfEmailSet,
  detectContactProposalForParticipant,
  detectContactProposalsForMessage,
  fetchSendAsAliasEmails,
  formatDiffSummary,
  isSelfEmailAddress,
  normalizeRawEmail,
  type DetectedContactProposal,
} from '../lib/contactDetection';
import {
  buildSenderOptions,
  findMatchingSenderOption,
  resolvePreferredReplySender,
} from '../lib/senderOptions';
import { loadSavedAccounts } from '../lib/workspaceAuth';
import {
  ContactEditModal,
  ContactEditTarget,
  UnknownContactActionModal,
} from './ContactEditModal';
import { UserAvatar } from './UserAvatar';
import { OsmMapModal } from './OsmMapModal';
import { IcsInviteCard } from './IcsInviteCard';
import { MailMergeModal } from './MailMergeModal';
import { ShareThreadModal } from './ShareThreadModal';
import { EmailContactInput } from './EmailContactInput';
import { LiveEmailBlockCard } from './LiveEmailBlockCard';
import {
  deleteCollabDraft,
  extractLiveBlockIdsFromEmail,
  stripHydratedLiveBlockHtml,
  type ZenoCollabDraft,
} from '../lib/liveEmailService';
import { AddToProjectModal } from './AddToProjectModal';
import { LifecycleStartModal } from './LifecycleStartModal';
import {
  computeEmailMessageTickState,
  computeThreadRowTickState,
  MessageStatusTicks,
} from './MessageStatusTicks';
import { EmailToSheetModal, type EmailToSheetSource } from './EmailToSheetModal';
import { WorkspaceQuickEditDrawer } from './WorkspaceQuickEditDrawer';
import {
  extractWorkspaceDocLinksFromMessage,
  parseWorkspaceDocUrl,
  WORKSPACE_EMBED_META,
  type WorkspaceDocLink,
} from '../lib/workspaceLinks';
import {
  addThreadToProject,
  classifyEmailForLifecycle,
  DEFAULT_LIFECYCLE_TEMPLATES,
  LIFECYCLE_COLOR_STYLES,
  linkLifecycleTask,
  transitionLifecycleStage,
  type LifecycleRecordKind,
  type ZenoEmailLifecycle,
  type ZenoLifecycleTemplate,
} from '../lib/lifecycleService';
import {
  ExtractedAddress,
  extractAddressesFromEmailContent,
  extractAddressesWithGemini,
} from '../lib/addressExtractor';
import { ZenoRecapPanel } from './ZenoRecapPanel';
import {
  generateZenoRelationshipRecap,
  getCachedZenoRecap,
  resolveRecapCounterparty,
  type ZenoRelationshipRecap,
} from '../lib/zenoRecapService';
import { parsePstArchive } from '../lib/pstReader';
import {
  createFolderInPstArchive,
  createZenoPstArchive,
  HydratedPstArchive,
  listSavedPstArchives,
  loadHydratedPstArchive,
  SavedPstMeta,
  savePstArchive,
  subscribePstArchivesChanged,
} from '../lib/pstStorage';
import {
  findPstFolderById,
  flattenPstFolderTree,
  formatPstSize,
} from '../lib/pstTransfer';
import { PstTransferModal } from './PstTransferModal';
import { PstConsultationPane } from './PstConsultationPane';
import {
  PeopleView,
  type PeopleInlineSendResult,
  type PeopleReplyRequest,
} from './PeopleView';

interface MailViewProps {
  isActive?: boolean;
  isMobile?: boolean;
  token: string;
  userEmail: string;
  userName?: string;
  signature?: string;
  signaturePlacement?: SignaturePlacement;
  selfPhotoUrl?: string | null;
  contacts: WorkspaceContact[];
  searchQuery: string;
  readingPaneLayout: ReadingPaneLayout;
  onChangeReadingPaneLayout: (layout: ReadingPaneLayout) => void;
  conversationOrder: ConversationOrder;
  onChangeConversationOrder: (order: ConversationOrder) => void;
  mailViewMode: MailViewMode;
  onChangeMailViewMode: (mode: MailViewMode) => void;
  peopleViewOpen?: boolean;
  onChangePeopleViewOpen?: (open: boolean) => void;
  mailConversationView?: boolean;
  onChangeMailConversationView?: (grouped: boolean) => void;
  foldersCollapsed?: boolean;
  onToggleFoldersCollapsed?: () => void;
  autoMarkReadDelaySec: number;
  paneWidths: PaneWidths;
  onChangePaneWidths: (patch: Partial<PaneWidths>) => void;
  pinnedGroupEmails: string[];
  onChangePinnedGroupEmails: (emails: string[]) => void;
  onThreadMarkedRead?: () => void;
  onOptimisticUnreadDelta?: (delta: number) => void;
  onOpenCompose: (initial: ComposeInitialState) => void;
  onScheduleFromEmail: (
    summary: string,
    description: string,
    attendees: string,
    extra?: { startDateTime?: string; endDateTime?: string; location?: string }
  ) => void;
  onSendToWhatsApp: (text: string) => void;
  onActiveThreadContextChange?: (ctx: { subject: string; summaryText: string } | null) => void;
  onAuthExpired: () => void;
  onReauthAccount?: (
    targetEmail?: string,
    options?: { promptConsent?: boolean }
  ) => Promise<void> | void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  refreshTrigger: number;
  autoMailSyncTick?: number;
  scheduledRefreshTick?: number;
  snoozeRefreshTick?: number;
  draftDirtyTick?: number;
  onScheduledChanged?: () => void;
  onSnoozedChanged?: () => void;
  openThreadRequest?: { threadId: string; nonce: number } | null;
  onClearOpenThreadRequest?: () => void;
  targetFolderRequest?: { folderId: string; nonce: number } | null;
  followUps?: FollowUpItem[];
  onFollowUpsChanged?: () => void;
  onContactsChanged?: () => Promise<void> | void;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
  onDiscoverPresenceEmails?: (emails: string[]) => void;
  onStartChat?: (email: string, name?: string) => void;
  onOpenRulesModule?: () => void;
  onOpenSharedThread?: (sharedThreadId: string) => void;
  lifecycles?: ZenoEmailLifecycle[];
  lifecycleTemplates?: ZenoLifecycleTemplate[];
  onOpenLifecycleCase?: (caseId: string) => void;
  onOpenLifecycleTemplateStudio?: (initialTemplateId?: string) => void;
  collabDrafts?: ZenoCollabDraft[];
  onOpenCollabDraft?: (draft: ZenoCollabDraft) => void;
  onWorkspaceMutated?: () => void;
  openLocalEmailFileRequest?: { file: File; nonce: number } | null;
  onClearOpenLocalEmailFileRequest?: () => void;
}

type SystemFolderKey =
  | 'INBOX'
  | 'DRAFT'
  | 'SENT'
  | 'ARCHIVE'
  | 'SPAM'
  | 'TRASH'
  | 'STARRED';

const SYSTEM_FOLDERS: {
  id: SystemFolderKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'INBOX', label: 'Posta in arrivo', icon: Inbox },
  { id: 'STARRED', label: 'Contrassegnati', icon: Star },
  { id: 'DRAFT', label: 'Bozze', icon: FileEdit },
  { id: 'SENT', label: 'Posta inviata', icon: Send },
  { id: 'ARCHIVE', label: 'Archivio', icon: Archive },
  { id: 'SPAM', label: 'Posta indesiderata', icon: ShieldAlert },
  { id: 'TRASH', label: 'Posta eliminata', icon: Trash2 },
];

const GMAIL_CATEGORIES: { id: GmailCategory; label: string }[] = [
  { id: 'primary', label: 'Principale' },
  { id: 'promotions', label: 'Promozioni' },
  { id: 'social', label: 'Social' },
  { id: 'updates', label: 'Aggiornamenti' },
  { id: 'forums', label: 'Forum' },
];

type SelectedRowStylePreset = 'accent-bar' | 'frame' | 'neutral' | 'subtle' | 'depth-3d';

const SELECTED_ROW_STYLE_STORAGE_PREFIX = 'zeno_mail_sel_style_v1:';

const SELECTED_ROW_STYLE_OPTIONS: {
  id: SelectedRowStylePreset;
  label: string;
  rowClass: string;
  unreadRingClass: string;
}[] = [
  {
    id: 'accent-bar',
    label: 'Bordo accento',
    rowClass:
      'border-l-indigo-600 bg-indigo-50/75 ring-1 ring-inset ring-indigo-300/80 dark:border-l-indigo-400 dark:bg-indigo-950/45 dark:ring-indigo-500/45',
    unreadRingClass:
      'border-l-indigo-600 ring-2 ring-inset ring-indigo-500/80 dark:border-l-indigo-400 dark:ring-indigo-400/80',
  },
  {
    id: 'frame',
    label: 'Cornice',
    rowClass:
      'border-l-slate-900 bg-white ring-2 ring-inset ring-slate-900/75 dark:border-l-white dark:bg-slate-900 dark:ring-white/80',
    unreadRingClass:
      'border-l-slate-900 ring-2 ring-inset ring-slate-900/85 dark:border-l-white dark:ring-white/85',
  },
  {
    id: 'neutral',
    label: 'Sfondo neutro',
    rowClass:
      'border-l-slate-700 bg-slate-200/85 ring-1 ring-inset ring-slate-400/70 dark:border-l-slate-200 dark:bg-slate-700/80 dark:ring-slate-500/70',
    unreadRingClass:
      'border-l-slate-700 ring-2 ring-inset ring-slate-600/80 dark:border-l-slate-200 dark:ring-slate-300/80',
  },
  {
    id: 'subtle',
    label: 'Sottile',
    rowClass:
      'border-l-teal-600 bg-teal-50/55 dark:border-l-teal-400 dark:bg-teal-950/35',
    unreadRingClass:
      'border-l-teal-600 ring-1 ring-inset ring-teal-500/65 dark:border-l-teal-400 dark:ring-teal-400/60',
  },
  {
    id: 'depth-3d',
    label: 'Effetto 3D',
    rowClass:
      'z-[1] my-0.5 mx-1 rounded-lg border border-slate-300 border-l-4 border-l-[var(--zeno-accent)] bg-gradient-to-b from-white to-slate-100/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_3px_0_rgba(15,23,42,0.22),0_6px_12px_-4px_rgba(15,23,42,0.18)] dark:border-slate-600 dark:border-l-[var(--zeno-accent)] dark:from-slate-800 dark:to-slate-900 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_3px_0_rgba(0,0,0,0.6),0_8px_14px_-6px_rgba(0,0,0,0.55)]',
    unreadRingClass:
      'z-[1] my-0.5 mx-1 rounded-lg border border-[color-mix(in_srgb,var(--zeno-accent)_48%,#94a3b8)] border-l-4 border-l-[var(--zeno-accent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_3px_0_color-mix(in_srgb,var(--zeno-accent)_42%,rgba(15,23,42,0.38)),0_6px_12px_-4px_rgba(15,23,42,0.2)] dark:border-[color-mix(in_srgb,var(--zeno-accent)_55%,#475569)] dark:border-l-[var(--zeno-accent)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_3px_0_rgba(0,0,0,0.65),0_8px_14px_-6px_rgba(0,0,0,0.6)]',
  },
];

// Unread row surface & typography derived from the active theme primary (--zeno-accent).
const UNREAD_ROW_BG_CLASS =
  'bg-[color-mix(in_srgb,var(--zeno-accent)_12%,#ffffff)] hover:bg-[color-mix(in_srgb,var(--zeno-accent)_18%,#ffffff)] dark:bg-[color-mix(in_srgb,var(--zeno-accent)_22%,#0f172a)] dark:hover:bg-[color-mix(in_srgb,var(--zeno-accent)_30%,#0f172a)]';
const UNREAD_SENDER_COLOR_CLASS =
  'text-[color-mix(in_srgb,var(--zeno-accent)_62%,#475569)] dark:text-[color-mix(in_srgb,var(--zeno-accent)_55%,#cbd5e1)] in-[[data-theme=plastix-ceramix]]:text-[color-mix(in_srgb,var(--zeno-accent)_42%,#b45309)]';
const UNREAD_SUBJECT_COLOR_CLASS =
  'text-[color-mix(in_srgb,var(--zeno-accent)_88%,#0f172a)] dark:text-[color-mix(in_srgb,var(--zeno-accent)_82%,#ffffff)]';

type RowAttachmentBadgeKind =
  | 'pdf'
  | 'doc'
  | 'sheet'
  | 'csv'
  | 'slide'
  | 'cad'
  | 'png'
  | 'jpg'
  | 'image'
  | 'archive'
  | 'email'
  | 'text'
  | 'file';

interface RowAttachmentChip {
  kind: RowAttachmentBadgeKind;
  label: string;
  badgeClass: string;
  count: number;
  titles: string[];
}

interface ThreadAttachmentMeta {
  filenames: string[];
  chips: RowAttachmentChip[];
  totalFiles: number;
  hiddenCount: number;
}

const MAX_ROW_ATTACHMENT_CHIPS = 3;

function classifyRowAttachmentKind(
  filename: string,
  mimeType?: string
): { kind: RowAttachmentBadgeKind; label: string; badgeClass: string } {
  const lowerName = filename.trim().toLowerCase();
  const lowerMime = (mimeType || '').trim().toLowerCase();
  const extMatch = lowerName.match(/\.([a-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : '';

  if (ext === 'pdf' || lowerMime === 'application/pdf') {
    return {
      kind: 'pdf',
      label: 'PDF',
      badgeClass:
        'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800/80 dark:bg-rose-950/60 dark:text-rose-300',
    };
  }
  if (
    ['doc', 'docx', 'odt', 'rtf'].includes(ext) ||
    lowerMime.includes('wordprocessing') ||
    lowerMime === 'application/msword' ||
    lowerMime === 'application/rtf'
  ) {
    return {
      kind: 'doc',
      label: ext && ['doc', 'docx', 'odt', 'rtf'].includes(ext) ? ext.toUpperCase() : 'DOCX',
      badgeClass:
        'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-300',
    };
  }
  if (ext === 'csv' || lowerMime === 'text/csv' || lowerMime === 'application/csv') {
    return {
      kind: 'csv',
      label: 'CSV',
      badgeClass:
        'border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800/80 dark:bg-teal-950/60 dark:text-teal-300',
    };
  }
  if (
    ['xls', 'xlsx', 'ods'].includes(ext) ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('ms-excel')
  ) {
    return {
      kind: 'sheet',
      label: ext && ['xls', 'xlsx', 'ods'].includes(ext) ? ext.toUpperCase() : 'XLSX',
      badgeClass:
        'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  if (
    ['ppt', 'pptx', 'odp'].includes(ext) ||
    lowerMime.includes('presentation') ||
    lowerMime.includes('powerpoint')
  ) {
    return {
      kind: 'slide',
      label: ext && ['ppt', 'pptx', 'odp'].includes(ext) ? ext.toUpperCase() : 'PPTX',
      badgeClass:
        'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-300',
    };
  }
  if (
    ['dxf', 'dwg', 'step', 'stp', 'iges', 'igs', 'stl'].includes(ext) ||
    lowerMime.includes('acad') ||
    lowerMime.includes('dxf') ||
    lowerMime.includes('dwg')
  ) {
    return {
      kind: 'cad',
      label: (ext || 'CAD').toUpperCase().slice(0, 4),
      badgeClass:
        'border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800/80 dark:bg-violet-950/60 dark:text-violet-300',
    };
  }
  if (ext === 'png' || lowerMime === 'image/png') {
    return {
      kind: 'png',
      label: 'PNG',
      badgeClass:
        'border-cyan-300 bg-cyan-50 text-cyan-800 dark:border-cyan-800/80 dark:bg-cyan-950/60 dark:text-cyan-300',
    };
  }
  if (ext === 'jpg' || ext === 'jpeg' || lowerMime === 'image/jpeg' || lowerMime === 'image/jpg') {
    return {
      kind: 'jpg',
      label: 'JPG',
      badgeClass:
        'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800/80 dark:bg-sky-950/60 dark:text-sky-300',
    };
  }
  if (
    ['gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'heic'].includes(ext) ||
    lowerMime.startsWith('image/')
  ) {
    const imgLabel =
      ext && ['gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'heic'].includes(ext)
        ? ext === 'tiff'
          ? 'TIF'
          : ext.toUpperCase()
        : 'IMG';
    return {
      kind: 'image',
      label: imgLabel,
      badgeClass:
        'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-800 dark:border-fuchsia-800/80 dark:bg-fuchsia-950/60 dark:text-fuchsia-300',
    };
  }
  if (
    ['zip', 'rar', '7z', 'tar', 'gz', 'bz2'].includes(ext) ||
    lowerMime.includes('zip') ||
    lowerMime.includes('compressed') ||
    lowerMime.includes('x-rar') ||
    lowerMime.includes('x-7z')
  ) {
    return {
      kind: 'archive',
      label: (ext || 'ZIP').toUpperCase().slice(0, 4),
      badgeClass:
        'border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300',
    };
  }
  if (
    ['eml', 'msg'].includes(ext) ||
    lowerMime === 'message/rfc822' ||
    lowerMime.includes('ms-outlook')
  ) {
    return {
      kind: 'email',
      label: (ext || 'EML').toUpperCase().slice(0, 4),
      badgeClass:
        'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-800/80 dark:bg-indigo-950/60 dark:text-indigo-300',
    };
  }
  if (['txt', 'md', 'json', 'xml', 'log'].includes(ext) || lowerMime.startsWith('text/')) {
    return {
      kind: 'text',
      label: (ext || 'TXT').toUpperCase().slice(0, 4),
      badgeClass:
        'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
    };
  }
  return {
    kind: 'file',
    label: ext ? ext.toUpperCase().slice(0, 4) : 'FILE',
    badgeClass:
      'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
  };
}

function renderRowAttachmentIcon(kind: RowAttachmentBadgeKind) {
  switch (kind) {
    case 'pdf':
      return <FileText className="h-2.5 w-2.5 shrink-0" />;
    case 'doc':
      return <FileType className="h-2.5 w-2.5 shrink-0" />;
    case 'sheet':
      return <FileSpreadsheet className="h-2.5 w-2.5 shrink-0" />;
    case 'csv':
      return <TableIcon className="h-2.5 w-2.5 shrink-0" />;
    case 'slide':
      return <Presentation className="h-2.5 w-2.5 shrink-0" />;
    case 'cad':
      return <DraftingCompass className="h-2.5 w-2.5 shrink-0" />;
    case 'png':
    case 'jpg':
    case 'image':
      return <FileImage className="h-2.5 w-2.5 shrink-0" />;
    case 'archive':
      return <FileArchive className="h-2.5 w-2.5 shrink-0" />;
    case 'email':
      return <Mail className="h-2.5 w-2.5 shrink-0" />;
    case 'text':
      return <FileCode className="h-2.5 w-2.5 shrink-0" />;
    default:
      return <FileIcon className="h-2.5 w-2.5 shrink-0" />;
  }
}

function findCachedFullThread(
  cache: Map<string, ThreadSummary>,
  t: ThreadSummary,
  cacheKeyFor: (id: string) => string,
  activeThread: ThreadSummary | null
): ThreadSummary | undefined {
  const tid = t.id;
  const lastId = t.lastMessage?.id;
  if (
    activeThread &&
    (activeThread.id === tid ||
      (lastId && activeThread.lastMessage?.id === lastId) ||
      activeThread.messages?.some((m) => m.id === tid || m.threadId === tid))
  ) {
    return activeThread;
  }
  return (
    cache.get(cacheKeyFor(tid)) ||
    cache.get(tid) ||
    cache.get(`msg:${tid}`) ||
    (lastId ? cache.get(cacheKeyFor(lastId)) : undefined) ||
    (lastId ? cache.get(lastId) : undefined) ||
    (lastId ? cache.get(`msg:${lastId}`) : undefined)
  );
}

function extractThreadAttachmentMeta(
  t: ThreadSummary,
  cachedFull?: ThreadSummary
): ThreadAttachmentMeta {
  const candidateMessages: ParsedMessage[] = [];
  const seenMsgIds = new Set<string>();
  const pushMsg = (msg?: ParsedMessage) => {
    if (!msg) return;
    if (msg.id) {
      if (seenMsgIds.has(msg.id)) return;
      seenMsgIds.add(msg.id);
    }
    candidateMessages.push(msg);
  };
  if (cachedFull?.messages) {
    for (const m of cachedFull.messages) pushMsg(m);
  }
  if (t.messages) {
    for (const m of t.messages) pushMsg(m);
  }
  pushMsg(cachedFull?.lastMessage);
  pushMsg(t.lastMessage);

  const seenNames = new Set<string>();
  const seenAttIds = new Set<string>();
  const filenames: string[] = [];
  const grouped = new Map<string, RowAttachmentChip>();

  for (const msg of candidateMessages) {
    const atts = msg?.attachments;
    if (!atts || atts.length === 0) continue;
    for (const att of atts) {
      const cleanName = (att.filename || '').trim();
      if (!cleanName) continue;
      // Match the reading pane rule: only exclude attachments actually referenced via cid: in htmlBody.
      // Many clients send PDFs/images/docs with Content-Disposition: inline or Content-ID even when real attachments.
      if (isAttachmentReferencedInline(att, msg.htmlBody || '')) continue;
      const attKey = att.attachmentId ? `${msg.id || ''}:${att.attachmentId}` : '';
      if (attKey && seenAttIds.has(attKey)) continue;
      const nameKey = cleanName.toLowerCase();
      if (seenNames.has(nameKey)) continue;
      if (attKey) seenAttIds.add(attKey);
      seenNames.add(nameKey);
      filenames.push(cleanName);

      const info = classifyRowAttachmentKind(cleanName, att.mimeType);
      const chipKey = `${info.kind}:${info.label}`;
      const existing = grouped.get(chipKey);
      if (existing) {
        existing.count += 1;
        existing.titles.push(cleanName);
      } else {
        grouped.set(chipKey, {
          kind: info.kind,
          label: info.label,
          badgeClass: info.badgeClass,
          count: 1,
          titles: [cleanName],
        });
      }
    }
  }

  const allChips = Array.from(grouped.values());
  const chips = allChips.slice(0, MAX_ROW_ATTACHMENT_CHIPS);
  const shownFiles = chips.reduce((sum, c) => sum + c.count, 0);
  return {
    filenames,
    chips,
    totalFiles: filenames.length,
    hiddenCount: Math.max(0, filenames.length - shownFiles),
  };
}

function normalizeSearchText(value?: string | null): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const GMAIL_SEARCH_OPERATOR_RE =
  /(?:^|\s)(?:-|(?:from|to|cc|bcc|subject|has|is|in|label|category|after|before|older_than|newer_than|filename|size|larger|smaller|list|deliveredto):|"|\bOR\b)/i;

function getSelectedRowStyleStorageKey(accountKey?: string): string {
  const clean = (accountKey || 'default').trim().toLowerCase() || 'default';
  return `${SELECTED_ROW_STYLE_STORAGE_PREFIX}${encodeURIComponent(clean)}`;
}

function readSelectedRowStylePreset(accountKey?: string): SelectedRowStylePreset {
  if (typeof window === 'undefined') return 'accent-bar';
  try {
    const raw = window.localStorage.getItem(getSelectedRowStyleStorageKey(accountKey));
    if (
      raw === 'accent-bar' ||
      raw === 'frame' ||
      raw === 'neutral' ||
      raw === 'subtle' ||
      raw === 'depth-3d'
    ) {
      return raw;
    }
  } catch {
    // ignore storage access issues
  }
  return 'accent-bar';
}

function saveSelectedRowStylePreset(accountKey: string | undefined, preset: SelectedRowStylePreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getSelectedRowStyleStorageKey(accountKey), preset);
  } catch {
    // ignore storage quota errors
  }
}

// 3D tactile relief exclusively for enabled clickable controls in MailView.
// Disabled / aria-disabled controls stay flat (no offset shadow or press motion).
const MAIL_BTN_3D_BASE =
  'border border-slate-300 bg-gradient-to-b from-white to-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_0_rgba(15,23,42,0.2)] transition-[transform,box-shadow,background-color,border-color,color] duration-75 hover:from-white hover:to-slate-50 active:translate-y-[1.5px] active:shadow-[inset_0_1px_2px_rgba(15,23,42,0.2),0_0_0_rgba(15,23,42,0)] disabled:translate-y-0 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-none disabled:bg-slate-100/70 disabled:text-slate-400 disabled:shadow-none disabled:opacity-60 aria-disabled:translate-y-0 aria-disabled:cursor-not-allowed aria-disabled:border-slate-200 aria-disabled:bg-none aria-disabled:bg-slate-100/70 aria-disabled:text-slate-400 aria-disabled:shadow-none aria-disabled:opacity-60 dark:border-slate-600 dark:from-slate-800 dark:to-slate-900 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.55)] dark:hover:from-slate-700 dark:hover:to-slate-800 dark:active:shadow-[inset_0_1px_2px_rgba(0,0,0,0.5),0_0_0_rgba(0,0,0,0)] dark:disabled:border-slate-800 dark:disabled:bg-slate-900/60 dark:disabled:text-slate-500 dark:disabled:shadow-none';

const MAIL_BTN_3D_PRIMARY =
  'border border-[#094a84] bg-[#0F6CBD] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_0_rgba(9,74,132,0.65)] transition-[transform,box-shadow,background-color,filter] duration-75 hover:bg-[#0c5aa0] active:translate-y-[1px] active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.3),0_0_0_rgba(9,74,132,0)]';

const MAIL_BTN_PRIMARY_DISABLED =
  'cursor-not-allowed border border-neutral-200 bg-neutral-100/80 text-neutral-400 shadow-none opacity-60 dark:border-neutral-800 dark:bg-neutral-900/60 dark:text-neutral-500';

const MAIL_BTN_3D_SPECIAL_RED =
  'border border-red-300/90 bg-gradient-to-b from-white to-rose-50 text-red-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.92),0_2px_0_rgba(185,28,28,0.28)] transition-[transform,box-shadow,background-color,border-color] duration-75 hover:from-white hover:to-rose-100/80 active:translate-y-[1.5px] active:shadow-[inset_0_1px_2px_rgba(153,27,27,0.22),0_0_0_rgba(185,28,28,0)] disabled:translate-y-0 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-none disabled:bg-slate-100/70 disabled:text-slate-400 disabled:shadow-none disabled:opacity-60 aria-disabled:translate-y-0 aria-disabled:cursor-not-allowed aria-disabled:border-slate-200 aria-disabled:bg-none aria-disabled:bg-slate-100/70 aria-disabled:text-slate-400 aria-disabled:shadow-none aria-disabled:opacity-60 dark:border-red-500/60 dark:from-slate-800 dark:to-rose-950/60 dark:text-red-300 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.6)] dark:hover:from-slate-700 dark:hover:to-rose-950/80 dark:active:shadow-[inset_0_1px_2px_rgba(0,0,0,0.55),0_0_0_rgba(0,0,0,0)] dark:disabled:border-slate-800 dark:disabled:bg-slate-900/60 dark:disabled:text-slate-500 dark:disabled:shadow-none';

const MAIL_BTN_3D_SPECIAL_RED_ACTIVE =
  'border border-red-400 bg-gradient-to-b from-rose-50 to-rose-100 text-red-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_2px_0_rgba(153,27,27,0.35)] transition-[transform,box-shadow,background-color,border-color] duration-75 hover:from-rose-100 hover:to-rose-100 active:translate-y-[1.5px] active:shadow-[inset_0_1px_2px_rgba(153,27,27,0.28),0_0_0_rgba(153,27,27,0)] disabled:translate-y-0 disabled:shadow-none dark:border-red-400/80 dark:from-rose-950/80 dark:to-rose-900/80 dark:text-red-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.6)]';

const MAIL_BTN_3D_AMBER_ACTIVE =
  'border border-amber-400 bg-gradient-to-b from-amber-50 to-amber-100 text-amber-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_2px_0_rgba(180,83,9,0.3)] transition-[transform,box-shadow,background-color,border-color] duration-75 hover:from-amber-100 hover:to-amber-200/80 active:translate-y-[1.5px] active:shadow-[inset_0_1px_2px_rgba(146,64,14,0.25),0_0_0_rgba(180,83,9,0)] disabled:translate-y-0 disabled:shadow-none dark:border-amber-600 dark:from-amber-950/80 dark:to-amber-900/70 dark:text-amber-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.6)]';

const MAIL_BTN_3D_EMERALD =
  'border border-emerald-300 bg-gradient-to-b from-white to-emerald-50 text-emerald-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_0_rgba(4,120,87,0.26)] transition-[transform,box-shadow,background-color,border-color] duration-75 hover:from-white hover:to-emerald-100/80 active:translate-y-[1.5px] active:shadow-[inset_0_1px_2px_rgba(6,95,70,0.2),0_0_0_rgba(4,120,87,0)] disabled:translate-y-0 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-none disabled:bg-slate-100/70 disabled:text-slate-400 disabled:shadow-none disabled:opacity-60 dark:border-emerald-700/80 dark:from-slate-800 dark:to-emerald-950/60 dark:text-emerald-300 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.6)]';

function extractHeaderEmailAddresses(value?: string | null): string[] {
  if (!value) return [];
  const matches = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi);
  return matches ? matches.map((m) => m.toLowerCase()) : [];
}

function shouldShowReplyAll(
  participants: {
    from?: string | null;
    to?: string | null;
    cc?: string | null;
  },
  currentUserEmail?: string | null
): boolean {
  const selfLower = (currentUserEmail || '').trim().toLowerCase();
  const ccUnique = new Set(extractHeaderEmailAddresses(participants.cc));
  const ccOthers = new Set([...ccUnique].filter((e) => !selfLower || e !== selfLower));
  if (ccOthers.size > 0) return true;

  const allUnique = new Set<string>([
    ...extractHeaderEmailAddresses(participants.from),
    ...extractHeaderEmailAddresses(participants.to),
    ...ccUnique,
  ]);
  const othersUnique = new Set<string>();
  for (const em of allUnique) {
    if (!selfLower || em !== selfLower) othersUnique.add(em);
  }
  if (selfLower && othersUnique.size > 1) return true;
  return allUnique.size > 2;
}

const GROUP_ALL_ID = '__GROUPS_ALL__';
const GROUP_PREFIX = '__GROUP__:';
const SOLE_TO_ME_FOLDER_ID = '__SOLE_TO_ME__';
const SCHEDULED_FOLDER_ID = '__SCHEDULED__';
const SNOOZED_FOLDER_ID = '__SNOOZED__';
const FOLLOWUP_FOLDER_ID = '__FOLLOWUPS__';
const COLLAB_DRAFTS_FOLDER_ID = '__COLLAB_DRAFTS__';
const TAG_LABEL_PREFIX = ZENO_TAG_LABEL_PREFIX;

async function blobToBase64String(blob: Blob): Promise<string> {
  const ab = await blob.arrayBuffer();
  const bytes = new Uint8Array(ab);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatOutlookDate(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isSameDay = date.toDateString() === now.toDateString();
  if (isSameDay) {
    return date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'Ieri';
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isCachedThreadFresh(
  cached: ThreadSummary | null | undefined,
  summary?: ThreadSummary | null
): cached is ThreadSummary {
  if (!cached || cached.messages.length === 0) return false;
  if (!summary) return true;
  if (cached.messageCount !== summary.messageCount) return false;
  if (
    summary.lastMessage?.id &&
    cached.lastMessage?.id &&
    cached.lastMessage.id !== summary.lastMessage.id
  ) {
    return false;
  }
  if (
    summary.lastMessage?.internalDate &&
    (cached.lastMessage?.internalDate || 0) < summary.lastMessage.internalDate
  ) {
    return false;
  }
  if (summary.isUnread && !cached.isUnread) {
    return false;
  }
  return true;
}

function resolveThreadRecipientDisplay(
  thread: ThreadSummary,
  selfEmail: string,
  contactMap: Map<string, WorkspaceContact>
): { primaryName: string; primaryEmail: string; displayText: string } {
  const normSelf = normalizeEmailKey(selfEmail);
  const msgs = thread.messages || [];
  let rawToHeader = '';
  let fallbackCc = '';
  let fallbackBcc = '';

  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    const isSelf =
      (normSelf && normalizeEmailKey(m.fromEmail) === normSelf) ||
      (m.labelIds || []).includes('SENT');
    if (isSelf && (m.to || m.cc || m.bcc)) {
      rawToHeader = m.to || '';
      fallbackCc = m.cc || '';
      fallbackBcc = m.bcc || '';
      break;
    }
  }

  if (!rawToHeader && thread.messageToList && thread.messageToList.length > 0) {
    for (let i = thread.messageToList.length - 1; i >= 0; i--) {
      const entry = thread.messageToList[i];
      if (normSelf && normalizeEmailKey(entry.fromEmail) === normSelf && entry.to) {
        rawToHeader = entry.to;
        break;
      }
    }
    if (!rawToHeader) {
      const lastEntry = thread.messageToList[thread.messageToList.length - 1];
      if (lastEntry?.to) rawToHeader = lastEntry.to;
    }
  }

  if (!rawToHeader) {
    rawToHeader = thread.lastMessage?.to || '';
    fallbackCc = fallbackCc || thread.lastMessage?.cc || '';
    fallbackBcc = fallbackBcc || thread.lastMessage?.bcc || '';
  }

  const combinedRaw = rawToHeader.trim() || fallbackCc.trim() || fallbackBcc.trim();
  const tokens = splitEmailHeaderList(combinedRaw);
  const parsed = tokens
    .map((tok) => parseEmailAddress(tok))
    .filter((p) => Boolean(p.email || p.name));

  const nonSelfParsed = parsed.filter(
    (p) => !normSelf || !p.email || normalizeEmailKey(p.email) !== normSelf
  );
  const chosen = nonSelfParsed.length > 0 ? nonSelfParsed : parsed;

  if (chosen.length === 0) {
    return {
      primaryName: 'Nessun destinatario',
      primaryEmail: '',
      displayText: 'Nessun destinatario',
    };
  }

  const first = chosen[0];
  const firstEmailKey = (first.email || '').trim().toLowerCase();
  const matchedContact = firstEmailKey ? contactMap.get(firstEmailKey) : undefined;
  const primaryName =
    matchedContact?.name?.trim() ||
    (first.name && first.name.trim() && first.name.toLowerCase() !== firstEmailKey
      ? first.name.trim()
      : '') ||
    first.email ||
    'Destinatario';
  const primaryEmail = first.email || '';
  const displayText =
    chosen.length > 1 ? `${primaryName} (+${chosen.length - 1})` : primaryName;

  return { primaryName, primaryEmail, displayText };
}

export const MailView: React.FC<MailViewProps> = ({
  isActive = true,
  isMobile = false,
  token,
  userEmail,
  userName = '',
  signature = '',
  signaturePlacement,
  selfPhotoUrl,
  contacts,
  searchQuery,
  readingPaneLayout,
  onChangeReadingPaneLayout,
  conversationOrder,
  onChangeConversationOrder,
  mailViewMode,
  onChangeMailViewMode,
  peopleViewOpen: peopleViewOpenProp,
  onChangePeopleViewOpen,
  mailConversationView = true,
  onChangeMailConversationView,
  foldersCollapsed,
  onToggleFoldersCollapsed,
  autoMarkReadDelaySec,
  paneWidths,
  onChangePaneWidths,
  pinnedGroupEmails,
  onChangePinnedGroupEmails,
  onThreadMarkedRead,
  onOptimisticUnreadDelta,
  onOpenCompose,
  onScheduleFromEmail,
  onSendToWhatsApp,
  onActiveThreadContextChange,
  onAuthExpired,
  onReauthAccount,
  onNotify,
  refreshTrigger,
  autoMailSyncTick = 0,
  scheduledRefreshTick,
  snoozeRefreshTick = 0,
  draftDirtyTick = 0,
  onScheduledChanged,
  onSnoozedChanged,
  openThreadRequest,
  onClearOpenThreadRequest,
  targetFolderRequest,
  followUps: followUpsProp,
  onFollowUpsChanged,
  onContactsChanged,
  presenceByEmail,
  onDiscoverPresenceEmails,
  onStartChat,
  onOpenRulesModule,
  onOpenSharedThread,
  lifecycles = [],
  lifecycleTemplates = DEFAULT_LIFECYCLE_TEMPLATES,
  onOpenLifecycleCase,
  onOpenLifecycleTemplateStudio,
  collabDrafts = [],
  onOpenCollabDraft,
  onWorkspaceMutated,
  openLocalEmailFileRequest,
  onClearOpenLocalEmailFileRequest,
}) => {
  const [confirmDeleteCollabId, setConfirmDeleteCollabId] = useState<string | null>(null);
  const activeCollabDraftCount = useMemo(
    () => collabDrafts.filter((d) => d.status === 'draft').length,
    [collabDrafts]
  );
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [activeFolder, setActiveFolder] = useState<string>('INBOX');
  const [activeGmailCategory, setActiveGmailCategory] = useState<GmailCategory>('primary');
  const [revalidatingGmailCategory, setRevalidatingGmailCategory] = useState<GmailCategory | null>(
    null
  );
  const gmailCategoryPrefetchInFlightRef = useRef<Set<string>>(new Set());
  const gmailCategoryPrefetchLastTsRef = useRef<Map<string, number>>(new Map());
  const [gmailCategoryUnreadTick, setGmailCategoryUnreadTick] = useState(0);
  const [threadCacheMetaTick, setThreadCacheMetaTick] = useState(0);
  const [selectedRowStyle, setSelectedRowStyle] = useState<SelectedRowStylePreset>(() =>
    readSelectedRowStylePreset(userEmail)
  );
  useEffect(() => {
    setSelectedRowStyle(readSelectedRowStylePreset(userEmail));
  }, [userEmail]);
  const handleChangeSelectedRowStyle = useCallback(
    (next: SelectedRowStylePreset) => {
      setSelectedRowStyle(next);
      saveSelectedRowStylePreset(userEmail, next);
    },
    [userEmail]
  );
  const selectedRowStyleOption = useMemo(
    () =>
      SELECTED_ROW_STYLE_OPTIONS.find((opt) => opt.id === selectedRowStyle) ||
      SELECTED_ROW_STYLE_OPTIONS[0],
    [selectedRowStyle]
  );
  const selectedRowStyleClass = selectedRowStyleOption.rowClass;
  const selectedRowUnreadRingClass = selectedRowStyleOption.unreadRingClass;
  const [filterMode, setFilterMode] = useState<
    'all' | 'unread' | 'attachments' | 'sole_to_me' | 'waiting'
  >('all');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [localPeopleViewOpen, setLocalPeopleViewOpen] = useState(
    () => peopleViewOpenProp === true
  );
  const peopleViewOpen =
    typeof peopleViewOpenProp === 'boolean' ? peopleViewOpenProp : localPeopleViewOpen;
  const setPeopleViewOpen = useCallback(
    (next: boolean) => {
      setLocalPeopleViewOpen(next);
      onChangePeopleViewOpen?.(next);
    },
    [onChangePeopleViewOpen]
  );
  const [gmailPrimaryFallbackActive, setGmailPrimaryFallbackActive] = useState(false);
  const gmailPrimaryFallbackActiveRef = useRef(false);
  gmailPrimaryFallbackActiveRef.current = gmailPrimaryFallbackActive;
  const lastLoadedInboxThreadsRef = useRef<ThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [openedMsgEmail, setOpenedMsgEmail] = useState<ParsedMsgEmail | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [showTagMenu, setShowTagMenu] = useState(false);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewTagInput, setShowNewTagInput] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColorIdx, setNewTagColorIdx] = useState(0);
  const [inboxTagFilterId, setInboxTagFilterId] = useState<string>('ALL');
  const [folderFilter, setFolderFilter] = useState('');
  const [showAddGroupInput, setShowAddGroupInput] = useState(false);
  const [newGroupEmail, setNewGroupEmail] = useState('');
  const [discoveredGroupsMap, setDiscoveredGroupsMap] = useState<Record<string, DiscoveredGroup>>({});
  const [contactEditTarget, setContactEditTarget] = useState<ContactEditTarget | null>(null);
  const [optimisticContactsByKey, setOptimisticContactsByKey] = useState<
    Record<string, WorkspaceContact>
  >({});
  const [sendAsAliasRecords, setSendAsAliasRecords] = useState<GmailSendAsAlias[]>([]);
  const [sendAsAliases, setSendAsAliases] = useState<string[]>([]);
  const [expandedParticipantsByMsgId, setExpandedParticipantsByMsgId] = useState<
    Record<string, boolean>
  >({});
  const [dragFormatState, setDragFormatState] = useState<'eml' | 'msg'>('eml');

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    thread: ThreadSummary;
  } | null>(null);
  const [readerModalThread, setReaderModalThread] = useState<ThreadSummary | null>(null);
  const [readerModalLoading, setReaderModalLoading] = useState(false);
  const readerModalThreadRef = useRef<ThreadSummary | null>(null);
  const readerModalReqSeqRef = useRef(0);
  const [detachedPopupThread, setDetachedPopupThread] = useState<ThreadSummary | null>(null);
  const [detachedPopupLoading, setDetachedPopupLoading] = useState(false);
  const detachedPopupThreadRef = useRef<ThreadSummary | null>(null);
  const detachedPopupReqSeqRef = useRef(0);
  const detachedDockingBackRef = useRef(false);
  const lastHandledOpenThreadNonceRef = useRef<number | null>(null);
  const [detachedPos, setDetachedPos] = useState<{ x: number; y: number } | null>(null);
  const [detachedMaximized, setDetachedMaximized] = useState(false);
  const [isDraggingDetached, setIsDraggingDetached] = useState(false);
  const [detachedPipWindow, setDetachedPipWindow] = useState<Window | null>(null);
  const detachedPipRef = useRef<Window | null>(null);
  detachedPipRef.current = detachedPipWindow;

  const [forwardingMsgId, setForwardingMsgId] = useState<string | null>(null);
  const [quickReplyTarget, setQuickReplyTarget] = useState<{
    ownerKey: string; // msg.id or 'local-msg'
    gmailMsg?: ParsedMessage;
    localMsg?: ParsedMsgEmail;
    mode: 'reply' | 'replyAll' | 'forward';
    to: string;
    cc: string;
    showCc: boolean;
    subject: string;
    text: string;
    attachments: OutgoingAttachment[];
    loadingAttachments?: boolean;
    includeQuoted: boolean;
    requestReadReceipt: boolean;
  } | null>(null);
  const quickReplyAttachInputRef = useRef<HTMLInputElement>(null);
  const [sendingQuickReply, setSendingQuickReply] = useState(false);
  const [inlineComposeTarget, setInlineComposeTarget] = useState<{
    ownerKey: string; // msg.id or 'local-msg'
    threadId?: string;
    nonce: number;
    initial: ComposeInitialState;
  } | null>(null);
  const inlineComposeTargetRef = useRef<typeof inlineComposeTarget>(null);
  inlineComposeTargetRef.current = inlineComposeTarget;
  const inlineComposeNonceRef = useRef(0);
  const [readerToolsOpen, setReaderToolsOpen] = useState(false);
  const [isDroppingLocalEmailFile, setIsDroppingLocalEmailFile] = useState(false);
  const localEmailDropCounterRef = useRef(0);
  const lastHandledLocalEmailNonceRef = useRef<number | null>(null);
  const [readReceiptStatusByMsg, setReadReceiptStatusByMsg] = useState<
    Record<string, 'sent' | 'ignored'>
  >(() => {
    try {
      const key = `zeno_mdn_status_${(userEmail || 'default').trim().toLowerCase()}`;
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as Record<string, 'sent' | 'ignored'>) : {};
    } catch {
      return {};
    }
  });
  const [sendingReadReceiptMsgId, setSendingReadReceiptMsgId] = useState<string | null>(null);

  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [savingMsgId, setSavingMsgId] = useState<string | null>(null);
  const [exportingPdfKey, setExportingPdfKey] = useState<string | null>(null);
  const [draftActionKey, setDraftActionKey] = useState<string | null>(null);
  const [inlinePreviewState, setInlinePreviewState] = useState<{
    ownerKey: string;
    items: PreviewAttachmentItem[];
    index: number;
  } | null>(null);
  const [previewState, setPreviewState] = useState<{
    items: PreviewAttachmentItem[];
    initialIndex: number;
  } | null>(null);
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);
  const [appInfoOpen, setAppInfoOpen] = useState(false);
  const pwaInstall = usePWAInstall();
  const [scheduledJobs, setScheduledJobs] = useState<ScheduledEmailJob[]>(() =>
    loadScheduledSends(userEmail || 'default')
  );
  const [sendingScheduledId, setSendingScheduledId] = useState<string | null>(null);

  const [snoozedItems, setSnoozedItems] = useState<SnoozedEmailItem[]>(() =>
    loadSnoozedEmails(userEmail || 'default')
  );
  const [followUpItems, setFollowUpItems] = useState<FollowUpItem[]>(() =>
    followUpsProp || loadFollowUps(userEmail || 'default')
  );

  useEffect(() => {
    if (followUpsProp) {
      setFollowUpItems(followUpsProp);
    } else {
      setFollowUpItems(loadFollowUps(userEmail || 'default'));
    }
  }, [followUpsProp, userEmail, refreshTrigger]);
  const [snoozePickerThreads, setSnoozePickerThreads] = useState<ThreadSummary[] | null>(null);
  const [snoozeDate, setSnoozeDate] = useState('');
  const [snoozeTime, setSnoozeTime] = useState('08:30');
  const [snoozingBusy, setSnoozingBusy] = useState(false);

  const [driveSaveModal, setDriveSaveModal] = useState<{
    title: string;
    items: { messageId: string; att: EmailAttachment }[];
  } | null>(null);
  const [driveFolders, setDriveFolders] = useState<DriveFile[]>([]);
  const [loadingDriveFolders, setLoadingDriveFolders] = useState(false);
  const [selectedDriveFolderId, setSelectedDriveFolderId] = useState<string>('root');
  const [savingToDriveBusy, setSavingToDriveBusy] = useState(false);
  const [newDriveFolderName, setNewDriveFolderName] = useState('');
  const [creatingDriveFolder, setCreatingDriveFolder] = useState(false);

  const [exportingDocThreadId, setExportingDocThreadId] = useState<string | null>(null);
  const [exportedDocBanner, setExportedDocBanner] = useState<{
    threadId: string;
    title: string;
    webViewLink: string;
  } | null>(null);
  const [emailToSheetSource, setEmailToSheetSource] = useState<EmailToSheetSource | null>(null);
  const [quickEditWorkspaceLink, setQuickEditWorkspaceLink] = useState<WorkspaceDocLink | null>(null);
  const pendingSheetSelectionRef = useRef<string>('');

  const [ruleModal, setRuleModal] = useState<{
    threadId: string;
    fromName: string;
    fromEmail: string;
    subject: string;
  } | null>(null);
  const [ruleMatchMode, setRuleMatchMode] = useState<'exact' | 'domain' | 'subject'>('exact');
  const [ruleTargetLabelId, setRuleTargetLabelId] = useState<string>('');
  const [ruleNewLabelName, setRuleNewLabelName] = useState<string>('');
  const [ruleSkipInbox, setRuleSkipInbox] = useState<boolean>(false);
  const [ruleMarkRead, setRuleMarkRead] = useState<boolean>(false);
  const [ruleStar, setRuleStar] = useState<boolean>(false);
  const [ruleMoveToTrash, setRuleMoveToTrash] = useState<boolean>(false);
  const [ruleApplyNow, setRuleApplyNow] = useState<boolean>(true);
  const [ruleSaving, setRuleSaving] = useState<boolean>(false);
  const [showExistingRules, setShowExistingRules] = useState<boolean>(false);
  const [existingRules, setExistingRules] = useState<GmailFilter[]>([]);
  const [loadingRules, setLoadingRules] = useState<boolean>(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);

  const [unsubscribeModal, setUnsubscribeModal] = useState<{
    threadId: string;
    fromName: string;
    fromEmail: string;
    subject: string;
    parsed: ParsedListUnsubscribe;
  } | null>(null);
  const [unsubscribeArchiveNow, setUnsubscribeArchiveNow] = useState<boolean>(true);
  const [unsubscribingBusy, setUnsubscribingBusy] = useState<boolean>(false);

  const [autoReadCountdown, setAutoReadCountdown] = useState<number | null>(null);

  const [threadSummary, setThreadSummary] = useState<string | null>(null);
  const [summarizingThread, setSummarizingThread] = useState(false);
  const [draftingGeminiReply, setDraftingGeminiReply] = useState(false);
  const [extractingEvent, setExtractingEvent] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  const [zenoRecapOpen, setZenoRecapOpen] = useState(false);
  const [zenoRecapLoading, setZenoRecapLoading] = useState(false);
  const [zenoRecapError, setZenoRecapError] = useState<string | null>(null);
  const [zenoRecapData, setZenoRecapData] = useState<ZenoRelationshipRecap | null>(null);
  const zenoRecapSeqRef = useRef(0);

  const [draggingThreadIds, setDraggingThreadIds] = useState<string[]>([]);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number } | null>(null);
  const [shareThreadTarget, setShareThreadTarget] = useState<ThreadSummary | null>(null);
  const [lifecycleStartTarget, setLifecycleStartTarget] = useState<ThreadSummary | null>(null);
  const [lifecycleStartMode, setLifecycleStartMode] = useState<LifecycleRecordKind>('project');
  const [addToProjectTarget, setAddToProjectTarget] = useState<ThreadSummary | null>(null);
  const [dismissedLifecycleSuggestions, setDismissedLifecycleSuggestions] = useState<
    Record<string, boolean>
  >({});
  const [lifecycleInlineBusy, setLifecycleInlineBusy] = useState(false);

  // [1] Toolbar overflow & view switcher dropdowns
  const [showMoreActionsMenu, setShowMoreActionsMenu] = useState(false);
  const [showViewsMenu, setShowViewsMenu] = useState(false);
  const moreActionsMenuRef = useRef<HTMLDivElement>(null);
  const viewsMenuRef = useRef<HTMLDivElement>(null);
  const moveMenuRef = useRef<HTMLDivElement>(null);
  const tagMenuRef = useRef<HTMLDivElement>(null);
  const moreActionsPortalRef = useRef<HTMLDivElement>(null);
  const viewsPortalRef = useRef<HTMLDivElement>(null);
  const movePortalRef = useRef<HTMLDivElement>(null);
  const tagPortalRef = useRef<HTMLDivElement>(null);
  const archivesPortalRef = useRef<HTMLDivElement>(null);
  type ToolbarMenuKey = 'more' | 'views' | 'move' | 'tag' | 'archives';
  type ToolbarMenuPos = {
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  };
  const [toolbarMenuPos, setToolbarMenuPos] = useState<
    Partial<Record<ToolbarMenuKey, ToolbarMenuPos>>
  >({});

  const computeToolbarMenuPos = (
    anchorEl: HTMLElement | null,
    preferredWidth: number,
    alignRight: boolean,
    preferredMaxHeight = 460
  ): ToolbarMenuPos | null => {
    if (!anchorEl || typeof window === 'undefined') return null;
    const rect = anchorEl.getBoundingClientRect();
    const margin = 8;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(preferredWidth, Math.max(180, vw - margin * 2));
    const rawLeft = alignRight ? rect.right - width : rect.left;
    const left = Math.min(Math.max(margin, rawLeft), Math.max(margin, vw - width - margin));
    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      const maxHeight = Math.max(140, Math.min(preferredMaxHeight, spaceAbove));
      return {
        bottom: Math.max(margin, vh - rect.top + gap),
        left,
        width,
        maxHeight,
      };
    }
    const maxHeight = Math.max(160, Math.min(preferredMaxHeight, Math.max(spaceBelow, 160)));
    const top = Math.min(Math.max(margin, rect.bottom + gap), Math.max(margin, vh - 120));
    return {
      top,
      left,
      width,
      maxHeight,
    };
  };

  const openToolbarMenuPositioned = (
    key: ToolbarMenuKey,
    anchorEl: HTMLElement | null,
    preferredWidth: number,
    alignRight: boolean,
    preferredMaxHeight = 460
  ) => {
    const pos = computeToolbarMenuPos(anchorEl, preferredWidth, alignRight, preferredMaxHeight);
    if (pos) {
      setToolbarMenuPos((prev) => ({ ...prev, [key]: pos }));
    }
  };

  // [5], [6], [7], [8], [9] Mail insights state (safe localStorage fallback)
  const [insightsPanelsOpen, setInsightsPanelsOpen] = useState<{
    docsOpen: boolean;
    entitiesOpen: boolean;
  }>(() => loadCollapsedInsightsPrefs());
  const [dismissedProjectSuggestions, setDismissedProjectSuggestions] = useState<
    Record<string, boolean>
  >(() => loadDismissedProjectSuggestions(userEmail));
  const [linkingSuggestedProjectId, setLinkingSuggestedProjectId] = useState<string | null>(null);
  const [waitingOverrides, setWaitingOverrides] = useState<Record<string, boolean>>(() =>
    loadWaitingOverrides(userEmail)
  );
  const [dismissedBriefings, setDismissedBriefings] = useState<Record<string, boolean>>({});
  const [savingEntityKey, setSavingEntityKey] = useState<string | null>(null);

  useEffect(() => {
    setDismissedProjectSuggestions(loadDismissedProjectSuggestions(userEmail));
    setWaitingOverrides(loadWaitingOverrides(userEmail));
  }, [userEmail]);

  useEffect(() => {
    if (!showMoreActionsMenu && !showViewsMenu && !showMoveMenu && !showTagMenu) return;
    const repositionOpenMenus = () => {
      setToolbarMenuPos((prev) => {
        const next = { ...prev };
        if (showMoreActionsMenu) {
          const p = computeToolbarMenuPos(
            moreActionsMenuRef.current,
            isMobile ? 208 : 240,
            isMobile
          );
          if (p) next.more = p;
        }
        if (showViewsMenu) {
          const p = computeToolbarMenuPos(viewsMenuRef.current, 240, true);
          if (p) next.views = p;
        }
        if (showMoveMenu) {
          const p = computeToolbarMenuPos(moreActionsMenuRef.current, 240, isMobile, 360);
          if (p) next.move = p;
        }
        if (showTagMenu) {
          const p = computeToolbarMenuPos(moreActionsMenuRef.current, 240, isMobile, 380);
          if (p) next.tag = p;
        }
        return next;
      });
    };
    const isInsideAny = (target: Node, refs: Array<React.RefObject<HTMLDivElement | null>>) =>
      refs.some((r) => Boolean(r.current && r.current.contains(target)));

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        showMoreActionsMenu &&
        !isInsideAny(target, [moreActionsMenuRef, moreActionsPortalRef])
      ) {
        setShowMoreActionsMenu(false);
      }
      if (showViewsMenu && !isInsideAny(target, [viewsMenuRef, viewsPortalRef])) {
        setShowViewsMenu(false);
      }
      if (showMoveMenu && !isInsideAny(target, [moveMenuRef, movePortalRef])) {
        setShowMoveMenu(false);
      }
      if (showTagMenu && !isInsideAny(target, [tagMenuRef, tagPortalRef])) {
        setShowTagMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowMoreActionsMenu(false);
        setShowViewsMenu(false);
        setShowMoveMenu(false);
        setShowTagMenu(false);
      }
    };
    const handleScroll = (e: Event) => {
      const target = e.target;
      if (
        target instanceof Node &&
        isInsideAny(target, [moreActionsPortalRef, viewsPortalRef, movePortalRef, tagPortalRef])
      ) {
        return;
      }
      const affectsAnchor = (anchorEl: HTMLElement | null) =>
        target === document ||
        target === window ||
        (target instanceof Node && Boolean(anchorEl && target.contains(anchorEl)));

      if (showMoreActionsMenu && affectsAnchor(moreActionsMenuRef.current)) {
        setShowMoreActionsMenu(false);
      }
      if (showViewsMenu && affectsAnchor(viewsMenuRef.current)) {
        setShowViewsMenu(false);
      }
      if (showMoveMenu && affectsAnchor(moreActionsMenuRef.current)) {
        setShowMoveMenu(false);
      }
      if (showTagMenu && affectsAnchor(moreActionsMenuRef.current)) {
        setShowTagMenu(false);
      }
    };
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', repositionOpenMenus);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', repositionOpenMenus);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [showMoreActionsMenu, showViewsMenu, showMoveMenu, showTagMenu, isMobile]);

  // Persistent .PST Archives integration
  const [savedPstArchives, setSavedPstArchives] = useState<SavedPstMeta[]>([]);
  const [hydratedPstCache, setHydratedPstCache] = useState<Record<string, HydratedPstArchive>>({});
  const hydratedPstCacheRef = useRef<Record<string, HydratedPstArchive>>({});
  hydratedPstCacheRef.current = hydratedPstCache;
  const [loadingPstArchiveId, setLoadingPstArchiveId] = useState<string | null>(null);
  const [showArchivesMenu, setShowArchivesMenu] = useState(false);
  const [archivesMenuArchiveId, setArchivesMenuArchiveId] = useState<string | null>(null);
  const [showNewPstInlineInput, setShowNewPstInlineInput] = useState(false);
  const [newPstInlineName, setNewPstInlineName] = useState('');
  const [importingPstFile, setImportingPstFile] = useState(false);
  const [showNewPstFolderInlineInput, setShowNewPstFolderInlineInput] = useState(false);
  const [newPstFolderInlineName, setNewPstFolderInlineName] = useState('');
  const pstMenuImportInputRef = useRef<HTMLInputElement>(null);
  const archivesMenuRef = useRef<HTMLDivElement>(null);
  const [expandedSidebarPstIds, setExpandedSidebarPstIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!showArchivesMenu) return;
    const repositionArchivesMenu = () => {
      const p = computeToolbarMenuPos(moreActionsMenuRef.current, 320, isMobile, 460);
      if (p) setToolbarMenuPos((prev) => ({ ...prev, archives: p }));
    };
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inTrigger = Boolean(archivesMenuRef.current && archivesMenuRef.current.contains(target));
      const inPortal = Boolean(
        archivesPortalRef.current && archivesPortalRef.current.contains(target)
      );
      if (!inTrigger && !inPortal) {
        setShowArchivesMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowArchivesMenu(false);
    };
    const handleScroll = (e: Event) => {
      const target = e.target;
      if (
        target instanceof Node &&
        archivesPortalRef.current &&
        archivesPortalRef.current.contains(target)
      ) {
        return;
      }
      const affectsAnchor =
        target === document ||
        target === window ||
        (target instanceof Node &&
          Boolean(moreActionsMenuRef.current && target.contains(moreActionsMenuRef.current)));
      if (affectsAnchor) {
        setShowArchivesMenu(false);
      }
    };
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', repositionArchivesMenu);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', repositionArchivesMenu);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [showArchivesMenu, isMobile]);
  const [showSidebarNewPst, setShowSidebarNewPst] = useState(false);
  const [sidebarNewPstName, setSidebarNewPstName] = useState('');
  const [activePstConsultation, setActivePstConsultation] = useState<{
    archiveId: string;
    folderId: string;
  } | null>(null);
  const activePstConsultationRef = useRef<{ archiveId: string; folderId: string } | null>(null);
  activePstConsultationRef.current = activePstConsultation;
  const [pstTransferModalState, setPstTransferModalState] = useState<{
    itemIds: string[];
    preselectedArchiveId?: string;
    preselectedFolderId?: string;
  } | null>(null);
  const [dragOverPstTarget, setDragOverPstTarget] = useState<string | null>(null);

  const ensureHydratedPstArchive = useCallback(
    async (archiveId: string, force = false): Promise<HydratedPstArchive | null> => {
      if (!force && hydratedPstCacheRef.current[archiveId]) {
        return hydratedPstCacheRef.current[archiveId];
      }
      setLoadingPstArchiveId(archiveId);
      try {
        const hydrated = await loadHydratedPstArchive(archiveId);
        if (hydrated) {
          setHydratedPstCache((prev) => ({ ...prev, [archiveId]: hydrated }));
        }
        return hydrated;
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile aprire archivio .PST.',
          'error'
        );
        return null;
      } finally {
        setLoadingPstArchiveId((curr) => (curr === archiveId ? null : curr));
      }
    },
    [onNotify]
  );

  useEffect(() => {
    let active = true;
    const syncPstList = async () => {
      const list = await listSavedPstArchives();
      if (!active) return;
      setSavedPstArchives(list);
      const validIds = new Set(list.map((a) => a.id));
      const activeConsult = activePstConsultationRef.current;
      if (activeConsult && !validIds.has(activeConsult.archiveId)) {
        setActivePstConsultation(null);
      }
      const toRefresh = new Set<string>(
        Object.keys(hydratedPstCacheRef.current).filter((id) => validIds.has(id))
      );
      if (activeConsult && validIds.has(activeConsult.archiveId)) {
        toRefresh.add(activeConsult.archiveId);
      }
      for (const id of toRefresh) {
        const hydrated = await loadHydratedPstArchive(id).catch(() => null);
        if (active && hydrated) {
          setHydratedPstCache((prev) => ({ ...prev, [id]: hydrated }));
        }
      }
    };
    void syncPstList();
    const unsub = subscribePstArchivesChanged(() => {
      void syncPstList();
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const openPstConsultation = useCallback(
    async (archiveId: string, folderId?: string) => {
      const hydrated = await ensureHydratedPstArchive(archiveId);
      if (!hydrated) return;
      const flat = flattenPstFolderTree(hydrated.rootFolder);
      const matched = folderId ? findPstFolderById(hydrated.rootFolder, folderId) : null;
      const fallback = flat.find((f) => f.node.emailCount > 0)?.node || flat[0]?.node || hydrated.rootFolder;
      setActivePstConsultation({
        archiveId: hydrated.id,
        folderId: matched?.id || fallback.id,
      });
      setShowArchivesMenu(false);
      setShowMoveMenu(false);
      setShowTagMenu(false);
      if (isMobile) setMobileFoldersOpen(false);
    },
    [ensureHydratedPstArchive, isMobile]
  );

  const handleCreateZenoPstFromMail = useCallback(
    async (rawName: string, openInMenu = false) => {
      const clean = rawName.trim();
      if (!clean) return;
      try {
        const meta = await createZenoPstArchive(clean);
        setNewPstInlineName('');
        setSidebarNewPstName('');
        setShowNewPstInlineInput(false);
        setShowSidebarNewPst(false);
        await ensureHydratedPstArchive(meta.id, true);
        setExpandedSidebarPstIds((prev) => ({ ...prev, [meta.id]: true }));
        if (openInMenu) {
          setArchivesMenuArchiveId(meta.id);
        }
        onNotify(`Archivio "${meta.filename}" creato e salvato su questo computer.`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile creare archivio .PST.',
          'error'
        );
      }
    },
    [ensureHydratedPstArchive, onNotify]
  );

  const handleImportPstFromMail = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pst')) {
        onNotify('Seleziona un file .PST valido.', 'error');
        return;
      }
      setImportingPstFile(true);
      try {
        const parsed = await parsePstArchive(file);
        const meta = await savePstArchive(file.name, file.size, parsed.arrayBuffer);
        await ensureHydratedPstArchive(meta.id, true);
        setArchivesMenuArchiveId(meta.id);
        setExpandedSidebarPstIds((prev) => ({ ...prev, [meta.id]: true }));
        onNotify(
          `Archivio "${file.name}" importato e salvato localmente (${parsed.totalMessages} email).`,
          'success'
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? `Errore importazione .PST: ${err.message}` : 'Errore lettura .PST.',
          'error'
        );
      } finally {
        setImportingPstFile(false);
      }
    },
    [ensureHydratedPstArchive, onNotify]
  );

  const allProjects = useMemo(
    () => lifecycles.filter((item) => item.recordKind === 'project'),
    [lifecycles]
  );

  const allEmailLifecycles = useMemo(
    () => lifecycles.filter((item) => item.recordKind !== 'project'),
    [lifecycles]
  );

  const followUpByThreadId = useMemo(() => {
    const map = new Map<string, FollowUpItem>();
    for (const item of followUpItems) {
      if (item.threadId && !map.has(item.threadId)) {
        map.set(item.threadId, item);
      }
    }
    return map;
  }, [followUpItems]);

  const lifecycleByThreadId = useMemo(() => {
    const map = new Map<string, ZenoEmailLifecycle>();
    for (const item of lifecycles) {
      if (item.recordKind === 'project') continue;
      if (item.gmailThreadId && !item.gmailThreadId.startsWith('none_')) {
        map.set(item.gmailThreadId, item);
      }
    }
    for (const item of lifecycles) {
      if (item.recordKind === 'project') continue;
      for (const tid of item.linkedThreadIds || []) {
        if (tid && !tid.startsWith('none_') && !map.has(tid)) {
          map.set(tid, item);
        }
      }
    }
    return map;
  }, [lifecycles]);

  const projectsByThreadId = useMemo(() => {
    const map = new Map<string, ZenoEmailLifecycle[]>();
    for (const item of lifecycles) {
      if (item.recordKind !== 'project') continue;
      const ids = new Set<string>(item.linkedThreadIds || []);
      if (item.gmailThreadId && !item.gmailThreadId.startsWith('none_')) {
        ids.add(item.gmailThreadId);
      }
      ids.forEach((tid) => {
        const list = map.get(tid) || [];
        list.push(item);
        map.set(tid, list);
      });
    }
    return map;
  }, [lifecycles]);

  const lifecycleTemplateMap = useMemo(() => {
    const map = new Map<string, ZenoLifecycleTemplate>();
    const pool = lifecycleTemplates.length > 0 ? lifecycleTemplates : DEFAULT_LIFECYCLE_TEMPLATES;
    for (const tpl of pool) {
      map.set(tpl.id, tpl);
    }
    return map;
  }, [lifecycleTemplates]);

  const handleInlineLifecycleTask = useCallback(
    async (item: ZenoEmailLifecycle) => {
      if (!token || lifecycleInlineBusy || item.isClosed) return;
      setLifecycleInlineBusy(true);
      try {
        const lists = await listTaskLists(token);
        const listId = lists[0]?.id || '@default';
        const title = item.suggestedAction || `${item.templateName}: ${item.subject}`;
        const created = await createTask(token, listId, {
          title,
          notes: `Email Lifecycle (${item.templateName} · ${item.stageLabel})\nContatto: ${
            item.counterpartyName || item.counterpartyEmail
          }\nOggetto: ${item.subject}`,
          ...(item.dueAtMs > 0 ? { due: new Date(item.dueAtMs).toISOString() } : {}),
        });
        await linkLifecycleTask(item, {
          id: created.id || `task-${Date.now()}`,
          title: created.title || title,
        });
        onNotify(`Attività "${created.title || title}" collegata in Google Tasks.`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile creare l’attività in Google Tasks.',
          'error'
        );
      } finally {
        setLifecycleInlineBusy(false);
      }
    },
    [token, lifecycleInlineBusy, onNotify]
  );

  // Live draggable pane widths state synced with user preferences
  const [foldersW, setFoldersW] = useState(paneWidths.mailFoldersWidthPx);
  const [listW, setListW] = useState(paneWidths.mailListWidthPx);
  const [bottomHPct, setBottomHPct] = useState(paneWidths.mailBottomHeightPct);
  const [localFoldersCollapsed, setLocalFoldersCollapsed] = useState(false);

  const isFoldersCollapsed = foldersCollapsed ?? localFoldersCollapsed;
  const handleToggleFolders = () => {
    if (onToggleFoldersCollapsed) {
      onToggleFoldersCollapsed();
    } else {
      setLocalFoldersCollapsed((prev) => !prev);
    }
  };

  useEffect(() => {
    setFoldersW(paneWidths.mailFoldersWidthPx);
    setListW(paneWidths.mailListWidthPx);
    setBottomHPct(paneWidths.mailBottomHeightPct);
  }, [paneWidths.mailFoldersWidthPx, paneWidths.mailListWidthPx, paneWidths.mailBottomHeightPct]);

  useEffect(() => {
    setScheduledJobs(loadScheduledSends(userEmail || 'default'));
  }, [userEmail, refreshTrigger, scheduledRefreshTick]);

  useEffect(() => {
    setSnoozedItems(loadSnoozedEmails(userEmail || 'default'));
  }, [userEmail, refreshTrigger, snoozeRefreshTick]);

  const containerRef = useRef<HTMLDivElement>(null);
  const panesContainerRef = useRef<HTMLDivElement>(null);
  const msgOpenInputRef = useRef<HTMLInputElement>(null);
  const draggingKindRef = useRef<'folders' | 'list' | 'bottom' | null>(null);
  const autoReadCancelledRef = useRef<string | null>(null);
  const folderCacheRef = useRef<
    Map<string, { threads: ThreadSummary[]; nextPageToken?: string; historyId?: string; ts: number }>
  >(new Map());
  const threadCacheRef = useRef<Map<string, ThreadSummary>>(new Map());
  const inflightThreadPrefetchRef = useRef<Set<string>>(new Set());
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const selectedThreadIdRef = useRef<string | null>(null);
  const activeThreadRef = useRef<ThreadSummary | null>(null);
  const selectionAnchorIdRef = useRef<string | null>(null);
  const shiftCheckboxHandledRef = useRef<string | null>(null);
  const swipeTouchRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    dx: number;
    axis: 'x' | 'y' | null;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const folderAbortRef = useRef<AbortController | null>(null);
  const silentSyncInFlightRef = useRef<boolean>(false);
  const pendingForcedSilentSyncRef = useRef<boolean>(false);
  const lastSilentSyncAtRef = useRef<number>(0);
  const latestMailboxHistoryIdRef = useRef<string | undefined>(undefined);
  const allGroupsRef = useRef<DiscoveredGroup[]>([]);
  const readingPaneRef = useRef<HTMLElement | null>(null);
  const messageCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingScrollThreadRef = useRef<string | null>(null);
  const [highlightedUnreadMsgIds, setHighlightedUnreadMsgIds] = useState<string[]>([]);
  const [cidMapsByMsgId, setCidMapsByMsgId] = useState<Record<string, Record<string, string>>>({});
  const [osmMapTarget, setOsmMapTarget] = useState<{
    address: string;
    title?: string;
    thread?: ThreadSummary;
  } | null>(null);
  const [geminiLocationsByThread, setGeminiLocationsByThread] = useState<
    Record<string, ExtractedAddress[]>
  >({});
  const [icsLocationsByThread, setIcsLocationsByThread] = useState<Record<string, string[]>>({});
  const [detectingLocThreadId, setDetectingLocThreadId] = useState<string | null>(null);
  const [mailMergeOpen, setMailMergeOpen] = useState(false);
  const dragExportUrlsRef = useRef<Set<string>>(new Set());
  const dragExportCacheRef = useRef<
    Map<
      string,
      {
        emlUrl: string;
        emlBlobUrl: string;
        emlName: string;
        msgUrl: string;
        msgBlobUrl: string;
        msgName: string;
        withAttachments: boolean;
        httpReady: boolean;
      }
    >
  >(new Map());
  const localDragExportRef = useRef<{
    id: string;
    emlUrl: string;
    emlBlobUrl: string;
    emlName: string;
    msgUrl: string;
    msgBlobUrl: string;
    msgName: string;
  } | null>(null);
  const preferredDragFormatRef = useRef<'eml' | 'msg'>('eml');

  const updateDragFormat = useCallback((fmt: 'eml' | 'msg') => {
    preferredDragFormatRef.current = fmt;
    setDragFormatState(fmt);
  }, []);

  const itemCacheKey = useCallback(
    (id: string) => (mailConversationView ? id : `msg:${id}`),
    [mailConversationView]
  );

  const mutateItemLabels = useCallback(
    (itemId: string, addLabelIds: string[] = [], removeLabelIds: string[] = []) =>
      mailConversationView
        ? modifyThreadLabels(token, itemId, addLabelIds, removeLabelIds)
        : modifyMessageLabels(token, itemId, addLabelIds, removeLabelIds),
    [mailConversationView, token]
  );

  const trashItem = useCallback(
    (itemId: string) =>
      mailConversationView ? trashThread(token, itemId) : trashMessage(token, itemId),
    [mailConversationView, token]
  );

  const registerDragBlobUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    dragExportUrlsRef.current.add(url);
    window.setTimeout(() => {
      if (dragExportUrlsRef.current.has(url)) {
        dragExportUrlsRef.current.delete(url);
        URL.revokeObjectURL(url);
      }
    }, 120_000);
    return url;
  }, []);

  useEffect(() => {
    return () => {
      for (const url of dragExportUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      dragExportUrlsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

  useEffect(() => {
    activeThreadRef.current = activeThread;
  }, [activeThread]);

  useEffect(() => {
    if (activeFolder !== 'INBOX' && inboxTagFilterId !== 'ALL') {
      setInboxTagFilterId('ALL');
    }
  }, [activeFolder, inboxTagFilterId]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingKindRef.current) return;
      if (draggingKindRef.current === 'folders' && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const next = Math.min(340, Math.max(170, Math.round(e.clientX - rect.left)));
        setFoldersW(next);
      } else if (draggingKindRef.current === 'list' && panesContainerRef.current) {
        const rect = panesContainerRef.current.getBoundingClientRect();
        const next = Math.min(580, Math.max(280, Math.round(e.clientX - rect.left)));
        setListW(next);
      } else if (draggingKindRef.current === 'bottom' && panesContainerRef.current) {
        const rect = panesContainerRef.current.getBoundingClientRect();
        const pct = Math.min(72, Math.max(25, Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)));
        setBottomHPct(pct);
      }
    };
    const onUp = () => {
      if (!draggingKindRef.current) return;
      const kind = draggingKindRef.current;
      draggingKindRef.current = null;
      document.body.style.cursor = '';
      if (kind === 'folders') onChangePaneWidths({ mailFoldersWidthPx: foldersW });
      if (kind === 'list') onChangePaneWidths({ mailListWidthPx: listW });
      if (kind === 'bottom') onChangePaneWidths({ mailBottomHeightPct: bottomHPct });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [foldersW, listW, bottomHPct, onChangePaneWidths]);

  const loadLabelsAndFolders = useCallback(
    async (forceRefresh = false) => {
      try {
        const list = await listLabels(token, false, forceRefresh);
        setLabels(list);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
      }
    },
    [token, onAuthExpired]
  );

  // Discover groups automatically from loaded messages (ignoring newsletters & direct personal mail)
  useEffect(() => {
    if (threads.length === 0) return;
    setDiscoveredGroupsMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const th of threads) {
        const msgsToScan = th.messages.length > 0 ? th.messages : [th.lastMessage];
        for (const m of msgsToScan) {
          if (!m) continue;
          const info = extractGroupInfoFromMessage(m, {
            userEmail,
            knownGroupEmails: pinnedGroupEmails,
          });
          if (info) {
            const existing = next[info.key];
            if (!existing) {
              next[info.key] = { ...info, messageCount: 1 };
              changed = true;
            }
          }
        }
      }
      return changed ? next : prev;
    });
  }, [threads, userEmail, pinnedGroupEmails]);

  const allGroups = useMemo<DiscoveredGroup[]>(() => {
    const map = new Map<string, DiscoveredGroup>();
    for (const g of Object.values(discoveredGroupsMap)) {
      map.set(g.key, g);
    }
    for (const emailRaw of pinnedGroupEmails) {
      const clean = emailRaw.trim().toLowerCase();
      if (!clean) continue;
      if (!map.has(clean)) {
        const local = clean.split('@')[0].replace(/[._-]+/g, ' ');
        map.set(clean, {
          key: clean,
          name: local.replace(/\b\w/g, (c) => c.toUpperCase()) || clean,
          email: clean,
          query: `to:${clean} OR cc:${clean} OR deliveredto:${clean} OR list:${clean}`,
          messageCount: 0,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [discoveredGroupsMap, pinnedGroupEmails]);

  useEffect(() => {
    allGroupsRef.current = allGroups;
  }, [allGroups]);

  const folderCacheKey = useMemo(() => {
    const base = `${activeFolder}|${mailViewMode}|${mailConversationView ? 'conv' : 'flat'}|${activeGmailCategory}|${searchQuery.trim()}`;
    return filterMode === 'unread' ? `${base}|unread` : base;
  }, [activeFolder, mailViewMode, mailConversationView, activeGmailCategory, searchQuery, filterMode]);

  const buildFolderQueryParams = useCallback(
    (
      folder: string,
      mode: MailViewMode,
      category: GmailCategory,
      search: string,
      unreadOnly = false
    ): { labelIds?: string[]; q: string } => {
      let labelIds: string[] | undefined = undefined;
      const queryParts: string[] = [];

      if (folder === SOLE_TO_ME_FOLDER_ID) {
        labelIds = ['INBOX'];
        queryParts.push(userEmail.trim() ? `to:${userEmail.trim()}` : 'to:me');
      } else if (folder === GROUP_ALL_ID) {
        const knownParts = allGroupsRef.current
          .slice(0, 15)
          .map((g) => `(${g.query})`);
        const pinnedPart = pinnedGroupEmails
          .map((e) => `(to:${e} OR cc:${e} OR deliveredto:${e})`);
        const combined = Array.from(new Set([...knownParts, ...pinnedPart]));
        queryParts.push(combined.length > 0 ? `(${combined.join(' OR ')})` : 'list:googlegroups.com');
      } else if (folder.startsWith(GROUP_PREFIX)) {
        const groupKey = folder.slice(GROUP_PREFIX.length);
        const group = allGroupsRef.current.find((g) => g.key === groupKey);
        queryParts.push(
          group ? group.query : `to:${groupKey} OR cc:${groupKey} OR list:${groupKey}`
        );
      } else if (folder === 'ARCHIVE') {
        queryParts.push('-in:inbox -in:spam -in:trash');
      } else {
        labelIds = [folder];
        if (mode === 'gmail' && folder === 'INBOX') {
          queryParts.push(`category:${category}`);
        }
      }

      if (unreadOnly) {
        queryParts.push('is:unread');
      }

      if (search.trim()) {
        queryParts.push(search.trim());
      }

      return { labelIds, q: queryParts.join(' ') };
    },
    [pinnedGroupEmails, userEmail]
  );

  const patchThreadFlagsLocally = useCallback(
    (
      ids: string[],
      patch: {
        isUnread?: boolean;
        isStarred?: boolean;
        addLabelIds?: string[];
        removeLabelIds?: string[];
      }
    ) => {
      const idSet = new Set(ids);
      const addSet = new Set(patch.addLabelIds || []);
      const remSet = new Set(patch.removeLabelIds || []);
      const mergeLabels = (existing: string[] | undefined): string[] => {
        const next = new Set(existing || []);
        for (const a of addSet) next.add(a);
        for (const r of remSet) next.delete(r);
        return Array.from(next);
      };

      const apply = (t: ThreadSummary): ThreadSummary =>
        idSet.has(t.id)
          ? {
              ...t,
              isUnread: patch.isUnread ?? t.isUnread,
              isStarred: patch.isStarred ?? t.isStarred,
              labelIds:
                addSet.size > 0 || remSet.size > 0
                  ? mergeLabels(t.labelIds || t.lastMessage.labelIds)
                  : t.labelIds,
              messages: t.messages.map((m) => ({
                ...m,
                isUnread: patch.isUnread ?? m.isUnread,
                isStarred: patch.isStarred ?? m.isStarred,
                labelIds:
                  addSet.size > 0 || remSet.size > 0 ? mergeLabels(m.labelIds) : m.labelIds,
              })),
              lastMessage: {
                ...t.lastMessage,
                isUnread: patch.isUnread ?? t.lastMessage.isUnread,
                isStarred: patch.isStarred ?? t.lastMessage.isStarred,
                labelIds:
                  addSet.size > 0 || remSet.size > 0
                    ? mergeLabels(t.lastMessage.labelIds)
                    : t.lastMessage.labelIds,
              },
            }
          : t;

      setThreads((prev) => prev.map(apply));
      if (lastLoadedInboxThreadsRef.current.length > 0) {
        lastLoadedInboxThreadsRef.current = lastLoadedInboxThreadsRef.current.map(apply);
      }
      setActiveThread((prev) => (prev ? apply(prev) : prev));
      setReaderModalThread((prev) => {
        const next = prev ? apply(prev) : prev;
        readerModalThreadRef.current = next;
        return next;
      });
      setDetachedPopupThread((prev) => {
        const next = prev ? apply(prev) : prev;
        detachedPopupThreadRef.current = next;
        return next;
      });

      for (const [key, entry] of folderCacheRef.current.entries()) {
        folderCacheRef.current.set(key, {
          ...entry,
          threads: entry.threads.map(apply),
        });
      }
      if (patch.isUnread !== undefined) {
        setGmailCategoryUnreadTick((n) => n + 1);
      }
      for (const id of ids) {
        const cKey = itemCacheKey(id);
        const cachedFull = threadCacheRef.current.get(cKey);
        if (cachedFull) {
          threadCacheRef.current.set(cKey, apply(cachedFull));
        }
        if (patch.isUnread !== undefined || patch.isStarred !== undefined) {
          void updateCachedThreadFlags(userEmail || 'default', id, {
            isUnread: patch.isUnread,
            isStarred: patch.isStarred,
          });
        }
      }
    },
    [userEmail, itemCacheKey]
  );

  const markThreadReadInCaches = useCallback(
    (targetId: string) => {
      patchThreadFlagsLocally([targetId], { isUnread: false });
    },
    [patchThreadFlagsLocally]
  );

  const upsertThreadSummaryInList = useCallback(
    (full: ThreadSummary) => {
      if (!full?.id || !full.lastMessage) return;
      const summaryItem: ThreadSummary = {
        ...full,
        messages: [],
      };
      setThreads((prev) => {
        if (!prev.some((t) => t.id === full.id)) return prev;
        return sortThreadsNewestFirst(
          prev.map((t) => (t.id === full.id ? summaryItem : t))
        );
      });
      const cached = folderCacheRef.current.get(folderCacheKey);
      if (cached && cached.threads.some((t) => t.id === full.id)) {
        const nextThreads = sortThreadsNewestFirst(
          cached.threads.map((t) => (t.id === full.id ? summaryItem : t))
        );
        const nextEntry = {
          ...cached,
          threads: nextThreads,
          historyId: full.historyId || cached.historyId,
        };
        folderCacheRef.current.set(folderCacheKey, nextEntry);
        void setCachedFolder(userEmail || 'default', folderCacheKey, nextEntry);
      }
    },
    [folderCacheKey, userEmail]
  );

  const pruneStaleThreadCache = useCallback(
    (summaries: ThreadSummary[]) => {
      for (const summary of summaries) {
        const cKey = itemCacheKey(summary.id);
        const cached = threadCacheRef.current.get(cKey);
        if (cached && !isCachedThreadFresh(cached, summary)) {
          threadCacheRef.current.delete(cKey);
        }
      }
    },
    [itemCacheKey]
  );

  const prefetchThread = useCallback(
    async (itemId: string, summaryHint?: ThreadSummary) => {
      if (!token || !itemId) return;
      const cKey = itemCacheKey(itemId);
      const inMem = threadCacheRef.current.get(cKey);
      if (isCachedThreadFresh(inMem, summaryHint)) return;
      if (inMem) {
        threadCacheRef.current.delete(cKey);
      }
      if (inflightThreadPrefetchRef.current.has(cKey)) return;

      inflightThreadPrefetchRef.current.add(cKey);
      try {
        if (mailConversationView) {
          const inDb = await getCachedThread(userEmail || 'default', itemId);
          if (isCachedThreadFresh(inDb, summaryHint)) {
            threadCacheRef.current.set(cKey, inDb);
            if (inDb.hasAttachments || extractThreadAttachmentMeta(inDb).totalFiles > 0) {
              setThreadCacheMetaTick((n) => n + 1);
            }
            return;
          }
        }
        const full = mailConversationView
          ? await getThread(token, itemId)
          : await getSingleMessageAsThread(token, itemId);
        if (full && full.messages.length > 0) {
          threadCacheRef.current.set(cKey, full);
          if (full.hasAttachments || extractThreadAttachmentMeta(full).totalFiles > 0) {
            setThreadCacheMetaTick((n) => n + 1);
          }
          if (mailConversationView) {
            void setCachedThread(userEmail || 'default', full);
          }
        }
      } catch {
        // silent prefetch failure
      } finally {
        inflightThreadPrefetchRef.current.delete(cKey);
      }
    },
    [token, userEmail, mailConversationView, itemCacheKey]
  );

  // Passive local IndexedDB-only hydration for visible rows (zero network requests)
  // so previously cached threads display attachment type badges before the user clicks them.
  useEffect(() => {
    if (!mailConversationView || threads.length === 0) return;
    let cancelled = false;
    const missing = threads.filter((t) => !threadCacheRef.current.has(itemCacheKey(t.id)));
    if (missing.length === 0) return;
    void (async () => {
      let hydratedAnyWithAttachments = false;
      const accountKey = userEmail || 'default';
      for (const t of missing) {
        if (cancelled) return;
        const cached = await getCachedThread(accountKey, t.id);
        if (cancelled || !cached || !cached.messages || cached.messages.length === 0) continue;
        if (!isCachedThreadFresh(cached, t)) continue;
        threadCacheRef.current.set(itemCacheKey(t.id), cached);
        if (cached.hasAttachments || extractThreadAttachmentMeta(cached).totalFiles > 0) {
          hydratedAnyWithAttachments = true;
        }
      }
      if (!cancelled && hydratedAnyWithAttachments) {
        setThreadCacheMetaTick((n) => n + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threads, mailConversationView, userEmail, itemCacheKey]);

  const loadFolderThreads = useCallback(
    async (pageToken?: string, forceNetwork = false) => {
      if (
        activeFolder === SCHEDULED_FOLDER_ID ||
        activeFolder === SNOOZED_FOLDER_ID ||
        activeFolder === FOLLOWUP_FOLDER_ID ||
        activeFolder === COLLAB_DRAFTS_FOLDER_ID
      ) {
        folderAbortRef.current?.abort();
        setLoadingList(false);
        setLoadingMore(false);
        return;
      }

      const controller = new AbortController();
      let cachedEntry:
        | { threads: ThreadSummary[]; nextPageToken?: string; historyId?: string; ts: number }
        | undefined;

      if (pageToken) {
        setLoadingMore(true);
      } else {
        folderAbortRef.current?.abort();
        folderAbortRef.current = controller;
        setCheckedIds([]);
        selectionAnchorIdRef.current = null;

        cachedEntry = !forceNetwork ? folderCacheRef.current.get(folderCacheKey) : undefined;
        if (!cachedEntry && !forceNetwork) {
          const fromDb = await getCachedFolder(userEmail || 'default', folderCacheKey);
          if (controller.signal.aborted) return;
          if (fromDb && fromDb.threads.length > 0) {
            cachedEntry = {
              threads: fromDb.threads,
              nextPageToken: fromDb.nextPageToken,
              historyId: fromDb.historyId,
              ts: fromDb.ts,
            };
            folderCacheRef.current.set(folderCacheKey, cachedEntry);
          }
        }

        const isGmailCategoryInbox =
          mailViewMode === 'gmail' && activeFolder === 'INBOX' && !searchQuery.trim();
        const isGmailPrimaryInbox =
          isGmailCategoryInbox && activeGmailCategory === 'primary';

        if (!isGmailPrimaryInbox) {
          setGmailPrimaryFallbackActive(false);
        }

        if (cachedEntry && !(isGmailPrimaryInbox && cachedEntry.threads.length === 0)) {
          const sortedCached = sortThreadsNewestFirst(cachedEntry.threads);
          setThreads(sortedCached);
          if (activeFolder === 'INBOX' && !searchQuery.trim() && sortedCached.length > 0) {
            lastLoadedInboxThreadsRef.current = sortedCached;
          }
          setNextPageToken(cachedEntry.nextPageToken);
          setLoadingList(false);
          // Stale-while-revalidate: keep cached category list instantly visible
          const skipTtlMs = isGmailCategoryInbox ? 30_000 : 4_000;
          if (Date.now() - cachedEntry.ts < skipTtlMs) {
            setRevalidatingGmailCategory(null);
            return;
          }
          if (isGmailCategoryInbox) {
            setRevalidatingGmailCategory(activeGmailCategory);
          }
        } else {
          if (isGmailCategoryInbox) {
            setRevalidatingGmailCategory(activeGmailCategory);
          }
          setLoadingList(true);
        }
      }

      try {
        const isGmailPrimaryInbox =
          mailViewMode === 'gmail' &&
          activeFolder === 'INBOX' &&
          activeGmailCategory === 'primary' &&
          !searchQuery.trim();

        // Incremental history check for cached folders (stale-while-revalidate)
        if (
          !pageToken &&
          !forceNetwork &&
          cachedEntry?.historyId &&
          !searchQuery.trim() &&
          !(isGmailPrimaryInbox && cachedEntry.threads.length === 0)
        ) {
          const delta = await hasHistoryUpdatesSince(
            token,
            cachedEntry.historyId,
            controller.signal
          );
          if (controller.signal.aborted) return;
          if (!delta.changed) {
            const refreshedEntry = {
              ...cachedEntry,
              threads: sortThreadsNewestFirst(cachedEntry.threads),
              historyId: delta.latestHistoryId || cachedEntry.historyId,
              ts: Date.now(),
            };
            folderCacheRef.current.set(folderCacheKey, refreshedEntry);
            void setCachedFolder(userEmail || 'default', folderCacheKey, refreshedEntry);
            return;
          }
        }

        const unreadOnly = filterMode === 'unread';
        const { labelIds, q } = buildFolderQueryParams(
          activeFolder,
          mailViewMode,
          activeGmailCategory,
          searchQuery,
          unreadOnly
        );

        const pageLimit = unreadOnly ? 50 : activeFolder === SOLE_TO_ME_FOLDER_ID ? 45 : 20;
        const fetcher = mailConversationView ? listThreads : listMessages;

        const [firstRes, profileHid] = await Promise.all([
          fetcher(token, {
            labelIds,
            q,
            maxResults: pageLimit,
            pageToken,
            signal: controller.signal,
          }),
          getMailboxHistoryId(token, controller.signal).catch(() => undefined),
        ]);

        if (controller.signal.aborted) return;

        const knownGroupEmails = Array.from(
          new Set([
            ...pinnedGroupEmails.map((e) => e.trim().toLowerCase()),
            ...allGroupsRef.current.map((g) => g.email.trim().toLowerCase()),
          ])
        ).filter(Boolean);

        const applyFolderScopeFilter = (rawList: ThreadSummary[]) =>
          activeFolder === GROUP_ALL_ID
            ? rawList.filter((t) =>
                isMessageRealGroupThread(t.lastMessage, { userEmail, knownGroupEmails })
              )
            : activeFolder === SOLE_TO_ME_FOLDER_ID
            ? rawList.filter((t) => isThreadSoleToMe(t, userEmail))
            : rawList;

        let accumulatedThreads = applyFolderScopeFilter(firstRes.threads);
        let finalNextPageToken = firstRes.nextPageToken;
        let maxBatchHid = firstRes.latestHistoryId;

        if (!pageToken && unreadOnly && finalNextPageToken) {
          // Stream first 50 unread immediately, then auto-load remaining pages up to 8 pages (400 unread threads)
          setThreads(sortThreadsNewestFirst(accumulatedThreads));
          let pagesLoaded = 1;
          const MAX_UNREAD_PAGES = 8;
          while (finalNextPageToken && pagesLoaded < MAX_UNREAD_PAGES && !controller.signal.aborted) {
            const nextRes = await fetcher(token, {
              labelIds,
              q,
              maxResults: 50,
              pageToken: finalNextPageToken,
              signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            accumulatedThreads = [
              ...accumulatedThreads,
              ...applyFolderScopeFilter(nextRes.threads),
            ];
            finalNextPageToken = nextRes.nextPageToken;
            if (
              nextRes.latestHistoryId &&
              (!maxBatchHid || Number(nextRes.latestHistoryId) > Number(maxBatchHid))
            ) {
              maxBatchHid = nextRes.latestHistoryId;
            }
            pagesLoaded += 1;
            setThreads(sortThreadsNewestFirst(accumulatedThreads));
          }
          if (controller.signal.aborted) return;
        }

        let loadedThreads = sortThreadsNewestFirst(accumulatedThreads);
        let usedUncategorizedInboxFallback = false;

        // Google Workspace accounts often have INBOX mail without CATEGORY_PERSONAL (category:primary).
        // When Gmail Principale returns 0 threads, fall back cleanly to the uncategorized INBOX query
        // instead of hiding new emails silently (and avoid poisoning primary cache with empty []).
        if (
          !pageToken &&
          mailViewMode === 'gmail' &&
          activeFolder === 'INBOX' &&
          activeGmailCategory === 'primary' &&
          !searchQuery.trim() &&
          loadedThreads.length === 0
        ) {
          const classicInboxRes = await fetcher(token, {
            labelIds: ['INBOX'],
            q: unreadOnly ? 'is:unread' : '',
            maxResults: pageLimit,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          if (classicInboxRes.threads.length > 0) {
            loadedThreads = sortThreadsNewestFirst(
              applyFolderScopeFilter(classicInboxRes.threads)
            );
            finalNextPageToken = classicInboxRes.nextPageToken;
            usedUncategorizedInboxFallback = true;
            if (
              classicInboxRes.latestHistoryId &&
              (!maxBatchHid || Number(classicInboxRes.latestHistoryId) > Number(maxBatchHid))
            ) {
              maxBatchHid = classicInboxRes.latestHistoryId;
            }
          }
        }

        const mailboxHid =
          profileHid && maxBatchHid
            ? Number(profileHid) >= Number(maxBatchHid)
              ? profileHid
              : maxBatchHid
            : profileHid || maxBatchHid;
        if (mailboxHid) {
          latestMailboxHistoryIdRef.current = mailboxHid;
        }

        pruneStaleThreadCache(loadedThreads);

        if (pageToken) {
          setThreads((prev) => {
            const combined = sortThreadsNewestFirst([...prev, ...loadedThreads]);
            if (activeFolder === 'INBOX' && !searchQuery.trim() && combined.length > 0) {
              lastLoadedInboxThreadsRef.current = combined;
            }
            const nextEntry = {
              threads: combined,
              nextPageToken: finalNextPageToken,
              historyId: mailboxHid || cachedEntry?.historyId,
              ts: Date.now(),
            };
            folderCacheRef.current.set(folderCacheKey, nextEntry);
            void setCachedFolder(userEmail || 'default', folderCacheKey, nextEntry);
            return combined;
          });
        } else {
          setGmailPrimaryFallbackActive(usedUncategorizedInboxFallback);
          setThreads(loadedThreads);
          if (activeFolder === 'INBOX' && !searchQuery.trim() && loadedThreads.length > 0) {
            lastLoadedInboxThreadsRef.current = loadedThreads;
          }
          const nextEntry = {
            threads: loadedThreads,
            nextPageToken: finalNextPageToken,
            historyId: mailboxHid,
            ts: Date.now(),
          };
          if (usedUncategorizedInboxFallback) {
            const classicKey = `INBOX|classic|${mailConversationView ? 'conv' : 'flat'}|primary|${
              unreadOnly ? '|unread' : ''
            }`;
            folderCacheRef.current.set(classicKey, nextEntry);
            void setCachedFolder(userEmail || 'default', classicKey, nextEntry);
          } else {
            folderCacheRef.current.set(folderCacheKey, nextEntry);
            void setCachedFolder(userEmail || 'default', folderCacheKey, nextEntry);
          }

          const openId = selectedThreadIdRef.current;
          if (openId) {
            const updatedSummary = loadedThreads.find((t) => t.id === openId);
            const currentOpen = activeThreadRef.current;
            const isEditingOpenDraftInline =
              inlineComposeTargetRef.current?.threadId === openId &&
              inlineComposeTargetRef.current?.initial.mode === 'draft';
            const needsOpenRefresh =
              !isEditingOpenDraftInline &&
              ((updatedSummary &&
                (!currentOpen ||
                  currentOpen.id !== openId ||
                  !isCachedThreadFresh(currentOpen, updatedSummary))) ||
                (forceNetwork && currentOpen?.id === openId));
            if (needsOpenRefresh) {
              try {
                const full = mailConversationView
                  ? await getThread(token, openId)
                  : await getSingleMessageAsThread(token, openId);
                if (!controller.signal.aborted && selectedThreadIdRef.current === openId) {
                  threadCacheRef.current.set(itemCacheKey(openId), full);
                  if (mailConversationView) {
                    void setCachedThread(userEmail || 'default', full);
                  }
                  setActiveThread(full);
                  upsertThreadSummaryInList(full);
                  setExpandedMessages((prev) => {
                    const next = { ...prev };
                    for (const m of full.messages) {
                      if (m.isUnread || m.id === full.lastMessage?.id) {
                        next[m.id] = true;
                      }
                    }
                    return next;
                  });
                }
              } catch {
                // ignore background active thread refresh failure
              }
            }
          }
        }
        setNextPageToken(finalNextPageToken);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!cachedEntry) {
          onNotify(err instanceof Error ? err.message : 'Errore caricamento messaggi.', 'error');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingList(false);
          setLoadingMore(false);
          setRevalidatingGmailCategory(null);
        }
      }
    },
    [
      token,
      userEmail,
      activeFolder,
      activeGmailCategory,
      mailViewMode,
      mailConversationView,
      searchQuery,
      filterMode,
      folderCacheKey,
      buildFolderQueryParams,
      onAuthExpired,
      onNotify,
      pinnedGroupEmails,
      pruneStaleThreadCache,
      itemCacheKey,
      upsertThreadSummaryInList,
    ]
  );

  const syncActiveFolderSilently = useCallback(
    async (forceCheck = false) => {
      if (!token) return;
      if (loadingList || loadingMore) return;
      if (silentSyncInFlightRef.current) {
        if (forceCheck) {
          pendingForcedSilentSyncRef.current = true;
        }
        return;
      }
      if (
        activeFolder === SCHEDULED_FOLDER_ID ||
        activeFolder === SNOOZED_FOLDER_ID ||
        activeFolder === FOLLOWUP_FOLDER_ID ||
        activeFolder === COLLAB_DRAFTS_FOLDER_ID
      ) {
        return;
      }

      const now = Date.now();
      if (!forceCheck && now - lastSilentSyncAtRef.current < 2500) return;

      const targetCacheKey = folderCacheKey;
      const targetFolder = activeFolder;
      const cached = folderCacheRef.current.get(targetCacheKey);
      const startHistoryId = cached?.historyId || latestMailboxHistoryIdRef.current;

      silentSyncInFlightRef.current = true;
      lastSilentSyncAtRef.current = now;
      try {
        let nextHistoryId = startHistoryId;
        let historyDeltaChanged = Boolean(forceCheck);
        if (startHistoryId && !searchQuery.trim()) {
          const delta = await hasHistoryUpdatesSince(token, startHistoryId);
          if (!delta.changed && !forceCheck) {
            const refreshedHid = delta.latestHistoryId || startHistoryId;
            latestMailboxHistoryIdRef.current = refreshedHid;
            if (cached) {
              folderCacheRef.current.set(targetCacheKey, {
                ...cached,
                historyId: refreshedHid,
                ts: Date.now(),
              });
            }
            return;
          }
          if (delta.changed) {
            historyDeltaChanged = true;
          }
          if (delta.latestHistoryId) {
            nextHistoryId = delta.latestHistoryId;
          }
        }

        const unreadOnly = filterMode === 'unread';
        const { labelIds, q } = buildFolderQueryParams(
          targetFolder,
          mailViewMode,
          activeGmailCategory,
          searchQuery,
          unreadOnly
        );

        const [res, profileHid] = await Promise.all([
          (mailConversationView ? listThreads : listMessages)(token, {
            labelIds,
            q,
            maxResults: targetFolder === SOLE_TO_ME_FOLDER_ID ? 45 : unreadOnly ? 50 : 20,
          }),
          getMailboxHistoryId(token).catch(() => undefined),
        ]);

        const knownGroupEmails = Array.from(
          new Set([
            ...pinnedGroupEmails.map((e) => e.trim().toLowerCase()),
            ...allGroupsRef.current.map((g) => g.email.trim().toLowerCase()),
          ])
        ).filter(Boolean);

        const filteredFresh =
          targetFolder === GROUP_ALL_ID
            ? res.threads.filter((t) =>
                isMessageRealGroupThread(t.lastMessage, { userEmail, knownGroupEmails })
              )
            : targetFolder === SOLE_TO_ME_FOLDER_ID
            ? res.threads.filter((t) => isThreadSoleToMe(t, userEmail))
            : res.threads;
        const freshThreads = sortThreadsNewestFirst(filteredFresh);

        const candidateHid =
          res.latestHistoryId && nextHistoryId
            ? Number(res.latestHistoryId) >= Number(nextHistoryId)
              ? res.latestHistoryId
              : nextHistoryId
            : res.latestHistoryId || nextHistoryId;
        const finalHid =
          profileHid && candidateHid
            ? Number(profileHid) >= Number(candidateHid)
              ? profileHid
              : candidateHid
            : profileHid || candidateHid;
        if (finalHid) {
          latestMailboxHistoryIdRef.current = finalHid;
        }

        pruneStaleThreadCache(freshThreads);

        // Only mutate visible state if user is still on the exact same folder/filter key
        if (targetCacheKey === folderCacheKey) {
          const isEmptyPrimaryWithFallback =
            targetFolder === 'INBOX' &&
            mailViewMode === 'gmail' &&
            activeGmailCategory === 'primary' &&
            !searchQuery.trim() &&
            freshThreads.length === 0 &&
            gmailPrimaryFallbackActiveRef.current;

          if (isEmptyPrimaryWithFallback) {
            // Re-run INBOX fallback refresh instead of wiping visible uncategorized emails to []
            const classicRes = await (mailConversationView ? listThreads : listMessages)(token, {
              labelIds: ['INBOX'],
              q: unreadOnly ? 'is:unread' : '',
              maxResults: unreadOnly ? 50 : 20,
            });
            const classicFresh = sortThreadsNewestFirst(classicRes.threads);
            if (classicFresh.length > 0 && targetCacheKey === folderCacheKey) {
              setThreads(classicFresh);
              lastLoadedInboxThreadsRef.current = classicFresh;
              const classicKey = `INBOX|classic|${mailConversationView ? 'conv' : 'flat'}|primary|${
                unreadOnly ? '|unread' : ''
              }`;
              const classicEntry = {
                threads: classicFresh,
                nextPageToken: classicRes.nextPageToken,
                historyId: finalHid,
                ts: Date.now(),
              };
              folderCacheRef.current.set(classicKey, classicEntry);
              void setCachedFolder(userEmail || 'default', classicKey, classicEntry);
            }
          } else {
            const freshIds = new Set(freshThreads.map((t) => t.id));
            const oldestFreshTs =
              freshThreads.length > 0
                ? Math.min(...freshThreads.map((t) => t.lastMessage?.internalDate || 0))
                : res.threads.length === 0
                ? 0
                : Infinity;

            setThreads((prev) => {
              const olderTail = prev.filter(
                (t) => !freshIds.has(t.id) && (t.lastMessage?.internalDate || 0) < oldestFreshTs
              );
              const merged = sortThreadsNewestFirst([...freshThreads, ...olderTail]);
              if (targetFolder === 'INBOX' && !searchQuery.trim() && merged.length > 0) {
                lastLoadedInboxThreadsRef.current = merged;
              }
              const entry = {
                threads: merged,
                nextPageToken: res.nextPageToken,
                historyId: finalHid,
                ts: Date.now(),
              };
              folderCacheRef.current.set(targetCacheKey, entry);
              void setCachedFolder(userEmail || 'default', targetCacheKey, entry);
              return merged;
            });

            if (!nextPageToken && res.nextPageToken) {
              setNextPageToken(res.nextPageToken);
            }
          }

          // When mailbox history advanced, mark sibling Gmail category caches stale (preserving
          // their visible threads so badges never flash 0) and clear their 30s prefetch cooldown
          // so Promozioni/Social/Aggiornamenti/Forum counters refresh within ~1s instead of ~30-180s.
          const mailboxHistoryAdvanced =
            historyDeltaChanged ||
            Boolean(finalHid && startHistoryId && Number(finalHid) > Number(startHistoryId));
          if (
            mailboxHistoryAdvanced &&
            mailViewMode === 'gmail' &&
            targetFolder === 'INBOX' &&
            !searchQuery.trim()
          ) {
            const convToken = mailConversationView ? 'conv' : 'flat';
            const unreadSuffix = filterMode === 'unread' ? '|unread' : '';
            for (const cat of GMAIL_CATEGORIES) {
              if (cat.id === activeGmailCategory) continue;
              const siblingKey = `INBOX|gmail|${convToken}|${cat.id}|${unreadSuffix}`;
              const existing = folderCacheRef.current.get(siblingKey);
              folderCacheRef.current.set(
                siblingKey,
                existing
                  ? { ...existing, ts: 0 }
                  : { threads: [], nextPageToken: undefined, historyId: undefined, ts: 0 }
              );
              gmailCategoryPrefetchLastTsRef.current.delete(siblingKey);
            }
            setGmailCategoryUnreadTick((n) => n + 1);
          }

          // Refresh currently open thread / reader modal / detached popup if it received a new message
          const currentModal = readerModalThreadRef.current;
          const currentModalSeq = readerModalReqSeqRef.current;
          const currentPopup = detachedPopupThreadRef.current;
          const currentPopupSeq = detachedPopupReqSeqRef.current;
          const openTargets = new Map<string, ThreadSummary>();
          if (selectedThreadIdRef.current && activeThreadRef.current?.id === selectedThreadIdRef.current) {
            openTargets.set(selectedThreadIdRef.current, activeThreadRef.current);
          }
          if (currentModal?.id) {
            openTargets.set(currentModal.id, currentModal);
          }
          if (currentPopup?.id) {
            openTargets.set(currentPopup.id, currentPopup);
          }

          for (const [openId, currentOpen] of openTargets.entries()) {
            const isEditingOpenDraftInline =
              inlineComposeTargetRef.current?.threadId === openId &&
              inlineComposeTargetRef.current?.initial.mode === 'draft';
            if (isEditingOpenDraftInline) continue;
            const updatedSummary = freshThreads.find((t) => t.id === openId);
            if (updatedSummary && !isCachedThreadFresh(currentOpen, updatedSummary)) {
              try {
                const full = mailConversationView
                  ? await getThread(token, openId)
                  : await getSingleMessageAsThread(token, openId);
                threadCacheRef.current.set(itemCacheKey(openId), full);
                if (mailConversationView) {
                  void setCachedThread(userEmail || 'default', full);
                }
                upsertThreadSummaryInList(full);
                if (selectedThreadIdRef.current === openId) {
                  setActiveThread(full);
                  setExpandedMessages((prev) => {
                    const next = { ...prev };
                    for (const m of full.messages) {
                      if (m.isUnread || m.id === full.lastMessage?.id) {
                        next[m.id] = true;
                      }
                    }
                    return next;
                  });
                  const unreadIds = full.messages.filter((m) => m.isUnread).map((m) => m.id);
                  if (unreadIds.length > 0) {
                    setHighlightedUnreadMsgIds(unreadIds);
                  }
                }
                if (
                  readerModalReqSeqRef.current === currentModalSeq &&
                  readerModalThreadRef.current?.id === openId
                ) {
                  readerModalThreadRef.current = full;
                  setReaderModalThread((prev) => (prev && prev.id === openId ? full : prev));
                }
                if (
                  detachedPopupReqSeqRef.current === currentPopupSeq &&
                  detachedPopupThreadRef.current?.id === openId
                ) {
                  detachedPopupThreadRef.current = full;
                  setDetachedPopupThread((prev) => (prev && prev.id === openId ? full : prev));
                }
              } catch {
                // ignore background active thread refresh failure
              }
            }
          }
        } else {
          const entry = {
            threads: freshThreads,
            nextPageToken: res.nextPageToken,
            historyId: finalHid,
            ts: Date.now(),
          };
          folderCacheRef.current.set(targetCacheKey, entry);
          void setCachedFolder(userEmail || 'default', targetCacheKey, entry);
        }

        if (forceCheck && targetFolder !== 'INBOX') {
          Array.from(folderCacheRef.current.keys()).forEach((k) => {
            if (k.startsWith('INBOX|')) folderCacheRef.current.delete(k);
          });
        }

        void loadLabelsAndFolders(true);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        }
      } finally {
        silentSyncInFlightRef.current = false;
        if (pendingForcedSilentSyncRef.current) {
          pendingForcedSilentSyncRef.current = false;
          window.setTimeout(() => {
            void syncActiveFolderSilentlyRef.current(true);
          }, 0);
        }
      }
    },
    [
      token,
      userEmail,
      activeFolder,
      activeGmailCategory,
      mailViewMode,
      mailConversationView,
      searchQuery,
      filterMode,
      folderCacheKey,
      loadingList,
      loadingMore,
      nextPageToken,
      pinnedGroupEmails,
      pruneStaleThreadCache,
      buildFolderQueryParams,
      itemCacheKey,
      upsertThreadSummaryInList,
      loadLabelsAndFolders,
      onAuthExpired,
    ]
  );

  const syncActiveFolderSilentlyRef = useRef(syncActiveFolderSilently);
  syncActiveFolderSilentlyRef.current = syncActiveFolderSilently;

  useEffect(() => {
    loadLabelsAndFolders();
  }, [loadLabelsAndFolders, refreshTrigger]);

  useEffect(() => {
    const force = refreshTrigger > 0;
    if (force) {
      folderCacheRef.current.clear();
      threadCacheRef.current.clear();
    }
    loadFolderThreads(undefined, force);
    return () => {
      folderAbortRef.current?.abort();
    };
  }, [loadFolderThreads, refreshTrigger]);

  // Automatic background refresh triggered by App unread/history monitor, fast 5s history check, or tab focus
  useEffect(() => {
    if (autoMailSyncTick > 0) {
      void syncActiveFolderSilentlyRef.current(true);
    }
  }, [autoMailSyncTick]);

  useEffect(() => {
    if (!token) return;
    const pollMs = isActive ? 5_000 : 20_000;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncActiveFolderSilentlyRef.current(false);
      }
    }, pollMs);

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void syncActiveFolderSilentlyRef.current(false);
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
    };
  }, [token, isActive]);

  // Invalidate Bozze cache whenever Compose auto-saves or discards a draft
  useEffect(() => {
    if (!draftDirtyTick) return;
    for (const key of Array.from(folderCacheRef.current.keys())) {
      if (key.startsWith('DRAFT|')) {
        folderCacheRef.current.delete(key);
      }
    }
    void deleteCachedFolderPrefix(userEmail || 'default', 'DRAFT|');
    if (activeFolder === 'DRAFT') {
      void loadFolderThreads(undefined, true);
    }
  }, [draftDirtyTick, activeFolder, userEmail, loadFolderThreads]);

  const buildGmailCategoryCacheKey = useCallback(
    (category: GmailCategory) => {
      const base = `INBOX|gmail|${mailConversationView ? 'conv' : 'flat'}|${category}|${searchQuery.trim()}`;
      return filterMode === 'unread' ? `${base}|unread` : base;
    },
    [mailConversationView, searchQuery, filterMode]
  );

  const gmailCategoryUnreadCounts = useMemo<Record<GmailCategory, number>>(() => {
    const counts: Record<GmailCategory, number> = {
      primary: 0,
      promotions: 0,
      social: 0,
      updates: 0,
      forums: 0,
    };
    if (mailViewMode !== 'gmail' || activeFolder !== 'INBOX') return counts;

    const convToken = mailConversationView ? 'conv' : 'flat';
    const trimmedSearch = searchQuery.trim();
    const isUnreadFilter = filterMode === 'unread';

    for (const cat of GMAIL_CATEGORIES) {
      if (cat.id === activeGmailCategory) {
        let unread = 0;
        for (const t of threads) {
          if (t.isUnread) unread += 1;
        }
        counts[cat.id] = unread;
        continue;
      }

      if (trimmedSearch) {
        counts[cat.id] = 0;
        continue;
      }

      const primaryKey = buildGmailCategoryCacheKey(cat.id);
      const allKey = `INBOX|gmail|${convToken}|${cat.id}|`;
      const prefetchUnreadKey = `INBOX|gmail|${convToken}|${cat.id}||unread`;
      const cached =
        folderCacheRef.current.get(primaryKey) ||
        (isUnreadFilter ? folderCacheRef.current.get(prefetchUnreadKey) : undefined) ||
        folderCacheRef.current.get(allKey);

      if (cached && Array.isArray(cached.threads)) {
        let unread = 0;
        for (const t of cached.threads) {
          if (t.isUnread) unread += 1;
        }
        counts[cat.id] = unread;
      }
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mailViewMode,
    activeFolder,
    mailConversationView,
    searchQuery,
    filterMode,
    activeGmailCategory,
    threads,
    buildGmailCategoryCacheKey,
    gmailCategoryUnreadTick,
  ]);

  const handleSelectGmailCategory = useCallback(
    (nextCategory: GmailCategory) => {
      if (nextCategory === activeGmailCategory) return;
      const nextKey = buildGmailCategoryCacheKey(nextCategory);
      const mem = folderCacheRef.current.get(nextKey);
      const isPrimaryEmpty = nextCategory === 'primary' && mem && mem.threads.length === 0;
      if (mem && !isPrimaryEmpty) {
        const sortedCached = sortThreadsNewestFirst(mem.threads);
        setThreads(sortedCached);
        setNextPageToken(mem.nextPageToken);
        setLoadingList(false);
        setRevalidatingGmailCategory(Date.now() - mem.ts < 30_000 ? null : nextCategory);
      } else {
        setRevalidatingGmailCategory(nextCategory);
      }
      if (nextCategory !== 'primary') {
        setGmailPrimaryFallbackActive(false);
      }
      setActiveGmailCategory(nextCategory);
    },
    [activeGmailCategory, buildGmailCategoryCacheKey]
  );

  const prefetchGmailCategory = useCallback(
    async (category: GmailCategory, forceRefresh = false) => {
      if (!token || mailViewMode !== 'gmail' || activeFolder !== 'INBOX' || searchQuery.trim()) {
        return;
      }
      const unreadOnly = filterMode === 'unread';
      const catKey = `INBOX|gmail|${mailConversationView ? 'conv' : 'flat'}|${category}|${
        unreadOnly ? '|unread' : ''
      }`;
      if (gmailCategoryPrefetchInFlightRef.current.has(catKey)) return;

      const mem = folderCacheRef.current.get(catKey);
      const isInvalidated = Boolean(mem && mem.ts === 0);
      const shouldForce = forceRefresh || isInvalidated;
      if (mem && !shouldForce && Date.now() - mem.ts < 180_000) return;

      const lastAttempt = gmailCategoryPrefetchLastTsRef.current.get(catKey) || 0;
      const cooldownMs = shouldForce ? 2_000 : 30_000;
      if (Date.now() - lastAttempt < cooldownMs) return;

      gmailCategoryPrefetchInFlightRef.current.add(catKey);
      gmailCategoryPrefetchLastTsRef.current.set(catKey, Date.now());
      try {
        // Hydrate from IndexedDB first to avoid unnecessary API calls (skip early return when invalidated/forced)
        if (!mem) {
          const fromDb = await getCachedFolder(userEmail || 'default', catKey);
          if (fromDb && (fromDb.threads.length > 0 || Date.now() - fromDb.ts < 180_000)) {
            const dbEntry = {
              threads: fromDb.threads,
              nextPageToken: fromDb.nextPageToken,
              historyId: fromDb.historyId,
              ts: fromDb.ts,
            };
            folderCacheRef.current.set(catKey, dbEntry);
            setGmailCategoryUnreadTick((n) => n + 1);
            if (!shouldForce && Date.now() - fromDb.ts < 180_000) return;
          }
        }

        const { labelIds, q } = buildFolderQueryParams(
          'INBOX',
          'gmail',
          category,
          '',
          unreadOnly
        );
        const res = await (mailConversationView ? listThreads : listMessages)(token, {
          labelIds,
          q,
          maxResults: unreadOnly ? 50 : 20,
        });
        const entry = {
          threads: res.threads,
          nextPageToken: res.nextPageToken,
          historyId: res.latestHistoryId,
          ts: Date.now(),
        };
        folderCacheRef.current.set(catKey, entry);
        setGmailCategoryUnreadTick((n) => n + 1);
        void setCachedFolder(userEmail || 'default', catKey, entry);
      } catch {
        // silent background prefetch
      } finally {
        gmailCategoryPrefetchInFlightRef.current.delete(catKey);
      }
    },
    [
      token,
      userEmail,
      mailViewMode,
      mailConversationView,
      activeFolder,
      searchQuery,
      filterMode,
      buildFolderQueryParams,
    ]
  );

  // Prefetch top visible thread bodies & key sibling folders / Gmail categories gently in background
  useEffect(() => {
    if (!token || !isActive || loadingList || threads.length === 0) return;

    let cancelled = false;
    const unreadThreads = threads.filter((t) => t.isUnread).slice(0, 2);
    const topThreads = threads.slice(0, 2);
    const topTargetsMap = new Map<string, ThreadSummary>();
    for (const th of [...unreadThreads, ...topThreads]) {
      if (!topTargetsMap.has(th.id)) topTargetsMap.set(th.id, th);
    }
    const topTargets = Array.from(topTargetsMap.values()).slice(0, 3);

    const threadTimer = window.setTimeout(() => {
      if (cancelled) return;
      void (async () => {
        for (const th of topTargets) {
          if (cancelled) break;
          await prefetchThread(th.id, th);
        }
      })();
    }, 450);

    const siblingTimer =
      activeFolder === 'INBOX' && !searchQuery.trim()
        ? window.setTimeout(
            () => {
              if (cancelled) return;
              void (async () => {
                if (mailViewMode === 'gmail') {
                  // Prioritize adjacent Gmail categories (updates, forums, promotions, social) gently
                  const priorityOrder: GmailCategory[] = [
                    'updates',
                    'forums',
                    'promotions',
                    'social',
                    'primary',
                  ];
                  const adjacentCats = priorityOrder.filter((c) => c !== activeGmailCategory);
                  for (const cat of adjacentCats) {
                    if (cancelled) break;
                    await prefetchGmailCategory(cat);
                    if (cancelled) break;
                    await new Promise((resolve) => window.setTimeout(resolve, 80));
                  }
                  if (!cancelled) {
                    const sentKey = `SENT|gmail|${mailConversationView ? 'conv' : 'flat'}|${activeGmailCategory}|`;
                    const sentMem = folderCacheRef.current.get(sentKey);
                    if (!sentMem || Date.now() - sentMem.ts >= 180_000) {
                      try {
                        const { labelIds, q } = buildFolderQueryParams(
                          'SENT',
                          'gmail',
                          activeGmailCategory,
                          ''
                        );
                        const res = await (mailConversationView ? listThreads : listMessages)(
                          token,
                          { labelIds, q, maxResults: 20 }
                        );
                        if (!cancelled) {
                          const entry = {
                            threads: res.threads,
                            nextPageToken: res.nextPageToken,
                            historyId: res.latestHistoryId,
                            ts: Date.now(),
                          };
                          folderCacheRef.current.set(sentKey, entry);
                          void setCachedFolder(userEmail || 'default', sentKey, entry);
                        }
                      } catch {
                        // silent background prefetch
                      }
                    }
                  }
                } else {
                  const siblings: { folder: string; category: GmailCategory }[] = [
                    { folder: 'SENT', category: activeGmailCategory },
                    { folder: 'DRAFT', category: activeGmailCategory },
                  ];

                  for (const sib of siblings) {
                    if (cancelled) break;
                    const sibKey = `${sib.folder}|${mailViewMode}|${mailConversationView ? 'conv' : 'flat'}|${sib.category}|`;
                    const mem = folderCacheRef.current.get(sibKey);
                    if (mem && Date.now() - mem.ts < 180_000) continue;
                    try {
                      const { labelIds, q } = buildFolderQueryParams(
                        sib.folder,
                        mailViewMode,
                        sib.category,
                        ''
                      );
                      const res = await (mailConversationView ? listThreads : listMessages)(
                        token,
                        {
                          labelIds,
                          q,
                          maxResults: 20,
                        }
                      );
                      if (cancelled) break;
                      const entry = {
                        threads: res.threads,
                        nextPageToken: res.nextPageToken,
                        historyId: res.latestHistoryId,
                        ts: Date.now(),
                      };
                      folderCacheRef.current.set(sibKey, entry);
                      void setCachedFolder(userEmail || 'default', sibKey, entry);
                    } catch {
                      // silent background prefetch
                    }
                  }
                }
              })();
            },
            mailViewMode === 'gmail' ? 250 : 1800
          )
        : null;

    return () => {
      cancelled = true;
      window.clearTimeout(threadTimer);
      if (siblingTimer !== null) window.clearTimeout(siblingTimer);
    };
  }, [
    token,
    userEmail,
    isActive,
    loadingList,
    threads,
    activeFolder,
    mailViewMode,
    mailConversationView,
    activeGmailCategory,
    searchQuery,
    autoMailSyncTick,
    prefetchThread,
    prefetchGmailCategory,
    buildFolderQueryParams,
  ]);

  // Resolve inline cid: images for activeThread, readerModalThread & detachedPopupThread
  useEffect(() => {
    const candidateMessages: ParsedMessage[] = [];
    for (const th of [activeThread, readerModalThread, detachedPopupThread]) {
      if (th && th.messages.length > 0) {
        candidateMessages.push(...th.messages);
      }
    }
    if (candidateMessages.length === 0) return;

    const immediate: Record<string, Record<string, string>> = {};
    for (const msg of candidateMessages) {
      const m = buildImmediateCidMap(msg);
      if (Object.keys(m).length > 0) {
        immediate[msg.id] = m;
      }
    }
    if (Object.keys(immediate).length > 0) {
      setCidMapsByMsgId((prev) => ({ ...prev, ...immediate }));
    }

    if (!token) return;
    let cancelled = false;
    void (async () => {
      const seenIds = new Set<string>();
      const uniqueMsgs = candidateMessages.filter((m) => {
        if (seenIds.has(m.id)) return false;
        seenIds.add(m.id);
        return true;
      });
      const resolvedEntries = await Promise.all(
        uniqueMsgs.map(async (msg) => {
          const resolved = await resolveMissingCidImages(token, msg);
          return [msg.id, resolved] as const;
        })
      );
      if (cancelled) return;
      setCidMapsByMsgId((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [msgId, map] of resolvedEntries) {
          if (Object.keys(map).length === 0) continue;
          const cur = next[msgId] || {};
          if (Object.keys(map).length !== Object.keys(cur).length) {
            next[msgId] = { ...cur, ...map };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [activeThread, readerModalThread, detachedPopupThread, token]);

  // 5-second (configurable) Auto Mark-As-Read Dwell Timer
  useEffect(() => {
    if (
      !isActive ||
      !activeThread ||
      !activeThread.isUnread ||
      autoMarkReadDelaySec < 0 ||
      autoReadCancelledRef.current === activeThread.id
    ) {
      setAutoReadCountdown(null);
      return;
    }

    const targetId = activeThread.id;
    const executeAutoMarkRead = () => {
      markThreadReadInCaches(targetId);
      onOptimisticUnreadDelta?.(-1);
      mutateItemLabels(targetId, [], ['UNREAD'])
        .then(() => {
          onThreadMarkedRead?.();
        })
        .catch(() => {
          patchThreadFlagsLocally([targetId], { isUnread: true });
          onOptimisticUnreadDelta?.(1);
        });
    };

    if (autoMarkReadDelaySec === 0) {
      setAutoReadCountdown(null);
      executeAutoMarkRead();
      return;
    }

    let remaining = autoMarkReadDelaySec;
    setAutoReadCountdown(remaining);

    const intervalId = window.setInterval(() => {
      remaining = Math.max(0, remaining - 1);
      setAutoReadCountdown(remaining > 0 ? remaining : null);
    }, 1000);

    const timerId = window.setTimeout(() => {
      window.clearInterval(intervalId);
      setAutoReadCountdown(null);
      executeAutoMarkRead();
    }, autoMarkReadDelaySec * 1000);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(timerId);
    };
  }, [
    isActive,
    activeThread?.id,
    activeThread?.isUnread,
    autoMarkReadDelaySec,
    mutateItemLabels,
    onThreadMarkedRead,
    onOptimisticUnreadDelta,
    markThreadReadInCaches,
    patchThreadFlagsLocally,
  ]);

  const buildInitialExpandedMap = useCallback((thread: ThreadSummary): Record<string, boolean> => {
    const msgs = thread.messages || [];
    if (msgs.length === 0) {
      return thread.lastMessage ? { [thread.lastMessage.id]: true } : {};
    }
    const map: Record<string, boolean> = {};
    let hasUnread = false;
    for (const m of msgs) {
      if (m.isUnread) {
        map[m.id] = true;
        hasUnread = true;
      }
    }
    if (thread.lastMessage) {
      map[thread.lastMessage.id] = true;
    }
    if (!hasUnread && msgs.length === 1) {
      map[msgs[0].id] = true;
    }
    return map;
  }, []);

  const applyLoadedThread = useCallback(
    (thread: ThreadSummary) => {
      setActiveThread(thread);
      setExpandedMessages(buildInitialExpandedMap(thread));
      const unreadIds =
        thread.messages.length > 0
          ? thread.messages.filter((m) => m.isUnread).map((m) => m.id)
          : thread.isUnread && thread.lastMessage
          ? [thread.lastMessage.id]
          : [];
      setHighlightedUnreadMsgIds(unreadIds);
      pendingScrollThreadRef.current = thread.id;
    },
    [buildInitialExpandedMap]
  );

  const resolveFullThreadItem = useCallback(
    async (summary: ThreadSummary): Promise<ThreadSummary> => {
      const cKey = itemCacheKey(summary.id);
      const cachedFull = threadCacheRef.current.get(cKey);
      if (isCachedThreadFresh(cachedFull, summary)) {
        return cachedFull;
      }
      if (cachedFull) {
        threadCacheRef.current.delete(cKey);
      }
      if (summary.messages.length > 0) {
        threadCacheRef.current.set(cKey, summary);
        if (mailConversationView) {
          void setCachedThread(userEmail || 'default', summary);
        }
        return summary;
      }
      if (mailConversationView) {
        const fromDb = await getCachedThread(userEmail || 'default', summary.id);
        if (isCachedThreadFresh(fromDb, summary)) {
          threadCacheRef.current.set(cKey, fromDb);
          return fromDb;
        }
      }
      const full = mailConversationView
        ? await getThread(token, summary.id)
        : await getSingleMessageAsThread(token, summary.id);
      threadCacheRef.current.set(cKey, full);
      if (mailConversationView) {
        void setCachedThread(userEmail || 'default', full);
      }
      upsertThreadSummaryInList(full);
      return full;
    },
    [itemCacheKey, mailConversationView, token, userEmail, upsertThreadSummaryInList]
  );

  const handleSelectThread = async (summary: ThreadSummary) => {
    autoReadCancelledRef.current = null;
    setOpenedMsgEmail(null);
    setInlinePreviewState(null);
    setQuickReplyTarget(null);
    if (inlineComposeTargetRef.current?.threadId !== summary.id) {
      setInlineComposeTarget(null);
    }
    if (selectedThreadIdRef.current !== summary.id) {
      setReaderToolsOpen(false);
    }
    setSelectedThreadId(summary.id);
    selectedThreadIdRef.current = summary.id;
    setThreadSummary(null);

    const cKey = itemCacheKey(summary.id);
    const cachedFull = threadCacheRef.current.get(cKey);
    if (isCachedThreadFresh(cachedFull, summary)) {
      applyLoadedThread(cachedFull);
      setLoadingThread(false);
      return;
    }
    if (cachedFull) {
      threadCacheRef.current.delete(cKey);
    }

    applyLoadedThread(summary);

    if (summary.messages.length > 0) {
      threadCacheRef.current.set(cKey, summary);
      if (mailConversationView) {
        void setCachedThread(userEmail || 'default', summary);
      }
      return;
    }

    setLoadingThread(true);
    try {
      const full = await resolveFullThreadItem(summary);
      if (selectedThreadIdRef.current !== summary.id) return;
      applyLoadedThread(full);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      if (selectedThreadIdRef.current === summary.id) {
        setLoadingThread(false);
      }
    }
  };

  const resetHorizontalScrollLeak = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (document.documentElement.scrollLeft !== 0) document.documentElement.scrollLeft = 0;
    if (document.body.scrollLeft !== 0) document.body.scrollLeft = 0;
    if (containerRef.current) {
      if (containerRef.current.scrollLeft !== 0) containerRef.current.scrollLeft = 0;
      const mainEl = containerRef.current.closest('main');
      if (mainEl && mainEl.scrollLeft !== 0) mainEl.scrollLeft = 0;
      const mailWrapper = containerRef.current.parentElement;
      if (mailWrapper && mailWrapper.scrollLeft !== 0) mailWrapper.scrollLeft = 0;
      const bodyShell = mainEl?.parentElement;
      if (bodyShell && bodyShell.scrollLeft !== 0) bodyShell.scrollLeft = 0;
    }
    if (panesContainerRef.current && panesContainerRef.current.scrollLeft !== 0) {
      panesContainerRef.current.scrollLeft = 0;
    }
  }, []);

  const closeReaderModal = useCallback(() => {
    readerModalReqSeqRef.current += 1;
    readerModalThreadRef.current = null;
    setReaderModalThread(null);
    setReaderModalLoading(false);
    setInlinePreviewState(null);
    setQuickReplyTarget(null);
    setInlineComposeTarget(null);
    setReaderToolsOpen(false);
  }, []);

  const closeDetachedPopup = useCallback(() => {
    detachedPopupReqSeqRef.current += 1;
    detachedPopupThreadRef.current = null;
    detachedDockingBackRef.current = false;
    setIsDraggingDetached(false);
    if (detachedPipRef.current && !detachedPipRef.current.closed) {
      try {
        detachedPipRef.current.close();
      } catch {
        // ignore
      }
    }
    setDetachedPipWindow(null);
    setDetachedPopupThread(null);
    setDetachedPopupLoading(false);
    setInlinePreviewState(null);
    setQuickReplyTarget(null);
    setInlineComposeTarget(null);
    setReaderToolsOpen(false);
    window.requestAnimationFrame(() => resetHorizontalScrollLeak());
  }, [resetHorizontalScrollLeak]);

  const handleOpenThreadInModal = async (summary: ThreadSummary) => {
    const reqSeq = ++readerModalReqSeqRef.current;
    setOpenedMsgEmail(null);
    resetHorizontalScrollLeak();
    readerModalThreadRef.current = summary;
    setReaderModalThread(summary);
    setReaderModalLoading(summary.messages.length === 0);
    if (selectedThreadIdRef.current !== summary.id) {
      void handleSelectThread(summary);
    }
    try {
      const full = await resolveFullThreadItem(summary);
      if (readerModalReqSeqRef.current !== reqSeq || readerModalThreadRef.current?.id !== summary.id) {
        return;
      }
      readerModalThreadRef.current = full;
      setReaderModalThread((prev) => (prev && prev.id === summary.id ? full : prev));
      setExpandedMessages((prev) => ({ ...prev, ...buildInitialExpandedMap(full) }));
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      if (readerModalReqSeqRef.current === reqSeq) {
        setReaderModalLoading(false);
      }
    }
  };

  const handleOpenThreadInPopup = async (summary: ThreadSummary) => {
    const reqSeq = ++detachedPopupReqSeqRef.current;
    detachedDockingBackRef.current = false;
    setOpenedMsgEmail(null);
    setDetachedMaximized(false);
    resetHorizontalScrollLeak();
    if (typeof window !== 'undefined') {
      const popupW = Math.min(820, Math.max(300, window.innerWidth - 24));
      const popupH = Math.min(660, Math.max(260, window.innerHeight - 36));
      const maxX = Math.max(12, window.innerWidth - popupW - 12);
      const maxY = Math.max(12, window.innerHeight - popupH - 12);
      setDetachedPos((prev) => {
        if (!prev) {
          return {
            x: Math.max(12, Math.min(maxX, Math.round((window.innerWidth - popupW) / 2))),
            y: Math.max(12, Math.min(maxY, Math.round((window.innerHeight - popupH) / 2))),
          };
        }
        return {
          x: Math.max(12, Math.min(maxX, prev.x)),
          y: Math.max(12, Math.min(maxY, prev.y)),
        };
      });
    }
    detachedPopupThreadRef.current = summary;
    setDetachedPopupThread(summary);
    setDetachedPopupLoading(summary.messages.length === 0);
    if (selectedThreadIdRef.current !== summary.id) {
      void handleSelectThread(summary);
    }
    window.requestAnimationFrame(() => resetHorizontalScrollLeak());
    try {
      const full = await resolveFullThreadItem(summary);
      if (
        detachedPopupReqSeqRef.current !== reqSeq ||
        detachedPopupThreadRef.current?.id !== summary.id
      ) {
        return;
      }
      detachedPopupThreadRef.current = full;
      setDetachedPopupThread((prev) => (prev && prev.id === summary.id ? full : prev));
      setExpandedMessages((prev) => ({ ...prev, ...buildInitialExpandedMap(full) }));
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
    } finally {
      if (detachedPopupReqSeqRef.current === reqSeq) {
        setDetachedPopupLoading(false);
      }
    }
  };

  useEffect(() => {
    return () => {
      if (detachedPipRef.current && !detachedPipRef.current.closed) {
        try {
          detachedPipRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const openThreadDepsRef = useRef({
    itemCacheKey,
    mailConversationView,
    userEmail,
    effectiveReadingLayout: (isMobile ? 'right' : readingPaneLayout) as ReadingPaneLayout,
    isMobile,
    applyLoadedThread,
    upsertThreadSummaryInList,
    onAuthExpired,
    onNotify,
    onClearOpenThreadRequest,
    setPeopleViewOpen,
  });
  openThreadDepsRef.current = {
    itemCacheKey,
    mailConversationView,
    userEmail,
    effectiveReadingLayout: (isMobile ? 'right' : readingPaneLayout) as ReadingPaneLayout,
    isMobile,
    applyLoadedThread,
    upsertThreadSummaryInList,
    onAuthExpired,
    onNotify,
    onClearOpenThreadRequest,
    setPeopleViewOpen,
  };

  useEffect(() => {
    if (!openThreadRequest?.threadId || !token) return;
    if (lastHandledOpenThreadNonceRef.current === openThreadRequest.nonce) return;
    lastHandledOpenThreadNonceRef.current = openThreadRequest.nonce;

    const rawTid = openThreadRequest.threadId.trim();
    const tid = rawTid.startsWith('thread:') ? rawTid.slice('thread:'.length).trim() : rawTid;
    const deps = openThreadDepsRef.current;

    if (!tid || tid.startsWith('none_')) {
      deps.onNotify('Questo elemento non ha ancora un’email collegata.', 'error');
      deps.onClearOpenThreadRequest?.();
      return;
    }

    autoReadCancelledRef.current = null;
    deps.setPeopleViewOpen(false);
    setActivePstConsultation(null);
    setOpenedMsgEmail(null);
    setInlinePreviewState(null);
    setQuickReplyTarget(null);
    if (inlineComposeTargetRef.current?.threadId !== tid) {
      setInlineComposeTarget(null);
    }
    setReaderToolsOpen(false);
    setSelectedThreadId(tid);
    selectedThreadIdRef.current = tid;
    setThreadSummary(null);

    const cKey = deps.itemCacheKey(tid);
    const cachedFull =
      threadCacheRef.current.get(cKey) ||
      threadCacheRef.current.get(tid) ||
      threadCacheRef.current.get(`msg:${tid}`);
    const hasCachedMessages = Boolean(cachedFull && cachedFull.messages.length > 0);
    if (cachedFull && hasCachedMessages) {
      deps.applyLoadedThread(cachedFull);
      if (!deps.isMobile && deps.effectiveReadingLayout === 'hidden') {
        readerModalThreadRef.current = cachedFull;
        setReaderModalThread(cachedFull);
        setReaderModalLoading(false);
      }
    }

    setLoadingThread(!hasCachedMessages);
    if (!deps.isMobile && deps.effectiveReadingLayout === 'hidden' && !hasCachedMessages) {
      setReaderModalLoading(true);
    }

    void (async () => {
      try {
        let full: ThreadSummary | null = null;
        let lastErr: unknown = null;

        try {
          full = await getThread(token, tid);
        } catch (err) {
          if (err instanceof WorkspaceAuthError) throw err;
          lastErr = err;
          // Fallback: stored ID might be a Gmail messageId instead of a threadId
          try {
            const single = await getSingleMessageAsThread(token, tid);
            const realThreadId =
              single.lastMessage?.threadId || single.messages[0]?.threadId || '';
            if (realThreadId && realThreadId !== tid) {
              full = await getThread(token, realThreadId).catch((tErr) => {
                if (tErr instanceof WorkspaceAuthError) throw tErr;
                return single;
              });
            } else {
              full = single;
            }
          } catch (fallbackErr) {
            if (fallbackErr instanceof WorkspaceAuthError) throw fallbackErr;
            lastErr = lastErr || fallbackErr;
          }
        }

        if (!full) {
          throw lastErr || new Error('Email non trovata o non accessibile.');
        }

        const latestDeps = openThreadDepsRef.current;
        const resolvedId = full.id;
        threadCacheRef.current.set(latestDeps.itemCacheKey(tid), full);
        threadCacheRef.current.set(latestDeps.itemCacheKey(resolvedId), full);
        if (latestDeps.mailConversationView) {
          void setCachedThread(latestDeps.userEmail || 'default', full);
        }
        latestDeps.upsertThreadSummaryInList(full);

        // Guard only against a newer explicit user selection — never against unrelated re-renders
        if (selectedThreadIdRef.current !== tid && selectedThreadIdRef.current !== resolvedId) {
          return;
        }
        if (resolvedId !== tid) {
          setSelectedThreadId(resolvedId);
          selectedThreadIdRef.current = resolvedId;
        }
        if (!hasCachedMessages || !isCachedThreadFresh(cachedFull, full)) {
          latestDeps.applyLoadedThread(full);
        }
        if (!latestDeps.isMobile && latestDeps.effectiveReadingLayout === 'hidden') {
          readerModalThreadRef.current = full;
          setReaderModalThread(full);
        }
      } catch (err) {
        const latestDeps = openThreadDepsRef.current;
        if (err instanceof WorkspaceAuthError) {
          latestDeps.onAuthExpired();
          return;
        }
        if (selectedThreadIdRef.current === tid) {
          setSelectedThreadId(null);
          selectedThreadIdRef.current = null;
          setActiveThread(null);
          if (readerModalThreadRef.current?.id === tid) {
            readerModalThreadRef.current = null;
            setReaderModalThread(null);
          }
        }
        const rawMsg = err instanceof Error ? err.message : '';
        const isNotFoundOrDenied =
          /\b(404|not found|403|forbidden|permission|deleted)\b/i.test(rawMsg);
        latestDeps.onNotify(
          isNotFoundOrDenied
            ? 'Email non più disponibile: potrebbe essere stata eliminata, spostata nel Cestino o non accessibile con questo account.'
            : rawMsg
            ? `Impossibile aprire la conversazione: ${rawMsg}`
            : 'Impossibile aprire la conversazione collegata.',
          'error'
        );
      } finally {
        const latestDeps = openThreadDepsRef.current;
        setLoadingThread(false);
        setReaderModalLoading(false);
        latestDeps.onClearOpenThreadRequest?.();
      }
    })();
  }, [openThreadRequest?.nonce, openThreadRequest?.threadId, token]);

  const handleOpenMsgFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    const mime = (file.type || '').toLowerCase();
    const isMsg = lower.endsWith('.msg') || mime === 'application/vnd.ms-outlook';
    const isEml = lower.endsWith('.eml') || mime === 'message/rfc822';
    if (!isMsg && !isEml) {
      onNotify('Seleziona un file email valido (.msg oppure .eml).', 'error');
      return;
    }
    try {
      const parsed = isEml ? await parseEmlFile(file) : await parseMsgFile(file);
      closeReaderModal();
      closeDetachedPopup();
      setActivePstConsultation(null);
      setInlinePreviewState(null);
      setQuickReplyTarget(null);
      setInlineComposeTarget(null);
      setSelectedThreadId(null);
      selectedThreadIdRef.current = null;
      setActiveThread(null);
      setOpenedMsgEmail(parsed);
      onNotify(`File "${file.name}" aperto.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Impossibile aprire ${isEml ? '.eml' : '.msg'}: ${err.message}`
          : `Errore apertura file ${isEml ? '.eml' : '.msg'}.`,
        'error'
      );
    }
  };

  useEffect(() => {
    if (!openLocalEmailFileRequest?.file) return;
    if (lastHandledLocalEmailNonceRef.current === openLocalEmailFileRequest.nonce) return;
    const req = openLocalEmailFileRequest;
    lastHandledLocalEmailNonceRef.current = req.nonce;
    void handleOpenMsgFile(req.file).finally(() => {
      onClearOpenLocalEmailFileRequest?.();
    });
  }, [openLocalEmailFileRequest?.nonce, openLocalEmailFileRequest?.file]);

  const stageExportFileOnServer = useCallback(
    async (filename: string, base64Data: string): Promise<string | null> => {
      if (!token || !base64Data || base64Data.length > 12 * 1024 * 1024) return null;
      try {
        const res = await fetch('/api/export-temp', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            filename,
            contentType: 'application/octet-stream',
            base64Data,
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { path?: string };
        if (data?.path && typeof window !== 'undefined') {
          return `${window.location.origin}${data.path}`;
        }
      } catch {
        // fallback to data URI when static hosting without Express server
      }
      return null;
    },
    [token]
  );

  const getOrCreateSyncExportEntry = useCallback(
    (
      msg: ParsedMessage,
      atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [],
      withAttachments = false
    ) => {
      const existing = dragExportCacheRef.current.get(msg.id);
      if (existing && (!withAttachments || existing.withAttachments)) {
        return existing;
      }

      const emlName = sanitizeEmlFilename(msg.subject);
      const msgName = sanitizeMsgFilename(msg.subject);
      const emlBlob = buildEmlBlob({
        subject: msg.subject,
        senderName: msg.fromName,
        senderEmail: msg.fromEmail,
        to: msg.to,
        cc: msg.cc,
        deliveryTime: msg.internalDate,
        htmlBody: msg.htmlBody,
        textBody: msg.textBody,
        messageId: msg.messageIdHeader,
        references: msg.referencesHeader,
        attachments: atts,
      });
      const msgBlob = buildMsgBlob({
        subject: msg.subject,
        senderName: msg.fromName,
        senderEmail: msg.fromEmail,
        to: msg.to,
        cc: msg.cc,
        deliveryTime: msg.internalDate,
        htmlBody: msg.htmlBody,
        textBody: msg.textBody,
        attachments: atts,
      });

      const emlBlobUrl = registerDragBlobUrl(emlBlob);
      const msgBlobUrl = registerDragBlobUrl(msgBlob);

      const entry = {
        emlUrl: emlBlobUrl,
        emlBlobUrl,
        emlName,
        msgUrl: msgBlobUrl,
        msgBlobUrl,
        msgName,
        withAttachments,
        httpReady: false,
      };
      dragExportCacheRef.current.set(msg.id, entry);

      // Immediately prepare data: URI fallback + stage HTTP DownloadURL on Express server
      void (async () => {
        try {
          const [emlB64, msgB64] = await Promise.all([
            blobToBase64String(emlBlob),
            blobToBase64String(msgBlob),
          ]);
          const cur = dragExportCacheRef.current.get(msg.id);
          if (!cur) return;
          if (emlB64.length < 2_400_000) {
            cur.emlUrl = `data:application/octet-stream;base64,${emlB64}`;
          }
          if (msgB64.length < 2_400_000) {
            cur.msgUrl = `data:application/octet-stream;base64,${msgB64}`;
          }
          const [emlHttp, msgHttp] = await Promise.all([
            stageExportFileOnServer(emlName, emlB64),
            stageExportFileOnServer(msgName, msgB64),
          ]);
          const latest = dragExportCacheRef.current.get(msg.id);
          if (!latest) return;
          if (emlHttp) latest.emlUrl = emlHttp;
          if (msgHttp) latest.msgUrl = msgHttp;
          if (emlHttp || msgHttp) latest.httpReady = true;
        } catch {
          // keep blobUrl/dataUri fallback
        }
      })();

      return entry;
    },
    [registerDragBlobUrl, stageExportFileOnServer]
  );

  // Pre-build downloadable .EML / .MSG entries whenever reading a thread (pane, modal, or detached popup)
  useEffect(() => {
    const activeMsgs: ParsedMessage[] = [];
    for (const th of [activeThread, readerModalThread, detachedPopupThread]) {
      if (th && th.messages.length > 0) {
        activeMsgs.push(...th.messages);
      }
    }
    if (activeMsgs.length === 0) return;
    let cancelled = false;

    for (const msg of activeMsgs) {
      getOrCreateSyncExportEntry(msg);
    }

    if (!token) return;
    void (async () => {
      for (const msg of activeMsgs) {
        if (cancelled) break;
        const existing = dragExportCacheRef.current.get(msg.id);
        if (existing?.withAttachments) continue;
        const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
        for (const att of msg.attachments) {
          if (cancelled) break;
          if (att.size > 8 * 1024 * 1024) continue;
          try {
            const bytes = await downloadAttachmentBytes(token, msg.id, att);
            atts.push({ filename: att.filename, mimeType: att.mimeType, bytes });
          } catch {
            // skip unreadable attachment
          }
        }
        if (cancelled) break;
        getOrCreateSyncExportEntry(msg, atts, true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeThread, readerModalThread, detachedPopupThread, token, getOrCreateSyncExportEntry]);

  // Pre-build downloadable .EML / .MSG blobs when a local .msg / .eml file is open
  useEffect(() => {
    if (!openedMsgEmail) {
      localDragExportRef.current = null;
      return;
    }
    let cancelled = false;
    const basePayload = {
      subject: openedMsgEmail.subject,
      senderName: openedMsgEmail.senderName,
      senderEmail: openedMsgEmail.senderEmail,
      to: openedMsgEmail.displayTo,
      cc: openedMsgEmail.displayCc,
      deliveryTime: openedMsgEmail.deliveryTime,
      htmlBody: openedMsgEmail.bodyHtml,
      textBody: openedMsgEmail.bodyText,
    };
    const emlName = sanitizeEmlFilename(openedMsgEmail.subject);
    const msgName = sanitizeMsgFilename(openedMsgEmail.subject);
    const emlBlobInit = buildEmlBlob(basePayload);
    const msgBlobInit = buildMsgBlob(basePayload);
    const emlBlobUrlInit = registerDragBlobUrl(emlBlobInit);
    const msgBlobUrlInit = registerDragBlobUrl(msgBlobInit);

    localDragExportRef.current = {
      id: openedMsgEmail.id,
      emlUrl: emlBlobUrlInit,
      emlBlobUrl: emlBlobUrlInit,
      emlName,
      msgUrl: msgBlobUrlInit,
      msgBlobUrl: msgBlobUrlInit,
      msgName,
    };

    void (async () => {
      const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of openedMsgEmail.attachments) {
        if (cancelled) break;
        try {
          const blob = att.readBlob();
          const ab = await blob.arrayBuffer();
          atts.push({
            filename: att.filename,
            mimeType: att.mimeType || blob.type || 'application/octet-stream',
            bytes: new Uint8Array(ab),
          });
        } catch {
          // skip unreadable attachment
        }
      }
      if (cancelled) return;
      const fullPayload = { ...basePayload, attachments: atts };
      const fullEml = buildEmlBlob(fullPayload);
      const fullMsg = buildMsgBlob(fullPayload);
      const emlBlobUrl = registerDragBlobUrl(fullEml);
      const msgBlobUrl = registerDragBlobUrl(fullMsg);
      const [emlB64, msgB64] = await Promise.all([
        blobToBase64String(fullEml),
        blobToBase64String(fullMsg),
      ]);
      const [emlHttp, msgHttp] = await Promise.all([
        stageExportFileOnServer(emlName, emlB64),
        stageExportFileOnServer(msgName, msgB64),
      ]);
      if (cancelled) return;
      localDragExportRef.current = {
        id: openedMsgEmail.id,
        emlUrl: emlHttp || `data:application/octet-stream;base64,${emlB64}`,
        emlBlobUrl,
        emlName,
        msgUrl: msgHttp || `data:application/octet-stream;base64,${msgB64}`,
        msgBlobUrl,
        msgName,
      };
    })();

    return () => {
      cancelled = true;
    };
  }, [openedMsgEmail, registerDragBlobUrl, stageExportFileOnServer]);

  const prepareRowExport = useCallback(
    (summary: ThreadSummary) => {
      const fullThread = threadCacheRef.current.get(itemCacheKey(summary.id));
      const exportMsg = fullThread?.lastMessage || summary.lastMessage;
      getOrCreateSyncExportEntry(exportMsg);
    },
    [itemCacheKey, getOrCreateSyncExportEntry]
  );

  const startDragGmailExport = (
    e: React.DragEvent,
    msg: ParsedMessage,
    format: 'msg' | 'eml'
  ) => {
    updateDragFormat(format);
    const entry = getOrCreateSyncExportEntry(msg);
    const url = format === 'msg' ? entry.msgUrl : entry.emlUrl;
    const rawName = format === 'msg' ? entry.msgName : entry.emlName;
    const safeName = rawName.replace(/:/g, '_');
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/octet-stream:${safeName}:${url}`);
  };

  const startDragLocalExport = (
    e: React.DragEvent,
    localEmail: ParsedMsgEmail,
    format: 'msg' | 'eml'
  ) => {
    updateDragFormat(format);
    let cached = localDragExportRef.current;
    if (!cached || cached.id !== localEmail.id) {
      const payload = {
        subject: localEmail.subject,
        senderName: localEmail.senderName,
        senderEmail: localEmail.senderEmail,
        to: localEmail.displayTo,
        cc: localEmail.displayCc,
        deliveryTime: localEmail.deliveryTime,
        htmlBody: localEmail.bodyHtml,
        textBody: localEmail.bodyText,
      };
      const emlBlobUrl = registerDragBlobUrl(buildEmlBlob(payload));
      const msgBlobUrl = registerDragBlobUrl(buildMsgBlob(payload));
      cached = {
        id: localEmail.id,
        emlUrl: emlBlobUrl,
        emlBlobUrl,
        emlName: sanitizeEmlFilename(localEmail.subject),
        msgUrl: msgBlobUrl,
        msgBlobUrl,
        msgName: sanitizeMsgFilename(localEmail.subject),
      };
      localDragExportRef.current = cached;
    }
    const url = format === 'msg' ? cached.msgUrl : cached.emlUrl;
    const rawName = format === 'msg' ? cached.msgName : cached.emlName;
    const safeName = rawName.replace(/:/g, '_');
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `application/octet-stream:${safeName}:${url}`);
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveGmailMessageAs = async (msg: ParsedMessage, format: 'msg' | 'eml') => {
    if (savingMsgId) return;
    preferredDragFormatRef.current = format;
    setSavingMsgId(`${msg.id}:${format}`);
    try {
      const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of msg.attachments) {
        try {
          const bytes = await downloadAttachmentBytes(token, msg.id, att);
          atts.push({ filename: att.filename, mimeType: att.mimeType, bytes });
        } catch {
          // skip unreadable attachment rather than aborting export
        }
      }
      if (format === 'eml') {
        const blob = buildEmlBlob({
          subject: msg.subject,
          senderName: msg.fromName,
          senderEmail: msg.fromEmail,
          to: msg.to,
          cc: msg.cc,
          deliveryTime: msg.internalDate,
          htmlBody: msg.htmlBody,
          textBody: msg.textBody,
          messageId: msg.messageIdHeader,
          references: msg.referencesHeader,
          attachments: atts,
        });
        triggerBlobDownload(blob, sanitizeEmlFilename(msg.subject));
        onNotify('Messaggio salvato in formato standard (.eml).', 'success');
      } else {
        const blob = buildMsgBlob({
          subject: msg.subject,
          senderName: msg.fromName,
          senderEmail: msg.fromEmail,
          to: msg.to,
          cc: msg.cc,
          deliveryTime: msg.internalDate,
          htmlBody: msg.htmlBody,
          textBody: msg.textBody,
          attachments: atts,
        });
        triggerBlobDownload(blob, sanitizeMsgFilename(msg.subject));
        onNotify('Messaggio salvato in formato Outlook (.msg).', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(`Impossibile esportare il messaggio in .${format}.`, 'error');
    } finally {
      setSavingMsgId(null);
    }
  };

  const handleSaveLocalEmailAs = async (
    localEmail: ParsedMsgEmail,
    format: 'msg' | 'eml'
  ) => {
    preferredDragFormatRef.current = format;
    try {
      const atts: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of localEmail.attachments) {
        try {
          const blob = att.readBlob();
          const ab = await blob.arrayBuffer();
          atts.push({
            filename: att.filename,
            mimeType: att.mimeType || blob.type || 'application/octet-stream',
            bytes: new Uint8Array(ab),
          });
        } catch {
          // ignore unreadable attachment
        }
      }
      const payload = {
        subject: localEmail.subject,
        senderName: localEmail.senderName,
        senderEmail: localEmail.senderEmail,
        to: localEmail.displayTo,
        cc: localEmail.displayCc,
        deliveryTime: localEmail.deliveryTime,
        htmlBody: localEmail.bodyHtml,
        textBody: localEmail.bodyText,
        attachments: atts,
      };
      if (format === 'eml') {
        triggerBlobDownload(buildEmlBlob(payload), sanitizeEmlFilename(localEmail.subject));
        onNotify('Messaggio esportato in formato .EML.', 'success');
      } else {
        triggerBlobDownload(buildMsgBlob(payload), sanitizeMsgFilename(localEmail.subject));
        onNotify('Messaggio esportato in formato .MSG.', 'success');
      }
    } catch {
      onNotify(`Impossibile salvare il messaggio in formato .${format.toUpperCase()}.`, 'error');
    }
  };

  const userLabels = useMemo(
    () => labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name)),
    [labels]
  );

  const userFolderLabels = useMemo(
    () => userLabels.filter((l) => !l.name.startsWith(TAG_LABEL_PREFIX)),
    [userLabels]
  );

  const userTagLabels = useMemo(
    () =>
      labels
        .filter((l) => l.type === 'user' && l.name.startsWith(TAG_LABEL_PREFIX))
        .sort((a, b) => getTagDisplayName(a.name).localeCompare(getTagDisplayName(b.name))),
    [labels]
  );

  const filteredUserFolderLabels = useMemo(() => {
    const q = folderFilter.trim().toLowerCase();
    if (!q) return userFolderLabels;
    return userFolderLabels.filter((l) => l.name.toLowerCase().includes(q));
  }, [userFolderLabels, folderFilter]);

  useEffect(() => {
    if (!token) {
      setSendAsAliasRecords([]);
      setSendAsAliases([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      listSendAsAliases(token).catch(() => [] as GmailSendAsAlias[]),
      fetchSendAsAliasEmails(token).catch(() => [] as string[]),
    ])
      .then(([records, rawEmails]) => {
        if (cancelled) return;
        const safeRecords = Array.isArray(records) ? records : [];
        const safeRawEmails = Array.isArray(rawEmails) ? rawEmails : [];
        setSendAsAliasRecords(safeRecords);
        const merged = Array.from(
          new Set([
            ...safeRawEmails,
            ...safeRecords
              .filter((r) => (r?.verificationStatus || '').toLowerCase() !== 'pending')
              .map((r) => normalizeRawEmail(r?.sendAsEmail))
              .filter(Boolean),
          ])
        );
        setSendAsAliases(merged);
      })
      .catch(() => {
        if (!cancelled) {
          setSendAsAliasRecords([]);
          setSendAsAliases([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    setOptimisticContactsByKey((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const k of keys) {
        const local = next[k];
        const remote = contacts.find(
          (c) =>
            c.source === 'personal' &&
            (c.resourceName === local.resourceName ||
              (c.email || '').trim().toLowerCase() === k)
        );
        if (
          remote &&
          remote.name === local.name &&
          (remote.givenName || '') === (local.givenName || '') &&
          (remote.familyName || '') === (local.familyName || '') &&
          (remote.organization || '') === (local.organization || '')
        ) {
          delete next[k];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [contacts]);

  const selfEmailSet = useMemo(() => {
    try {
      const savedEmails = loadSavedAccounts().map((a) => a.email);
      return buildSelfEmailSet({
        userEmail,
        savedAccountEmails: savedEmails,
        sendAsAliases,
      });
    } catch {
      return buildSelfEmailSet({ userEmail });
    }
  }, [userEmail, sendAsAliases]);

  const senderOptions = useMemo(() => {
    try {
      return buildSenderOptions({
        userEmail,
        userName,
        sendAsAliases: sendAsAliasRecords,
        savedAccounts: loadSavedAccounts(),
      });
    } catch {
      return buildSenderOptions({ userEmail, userName });
    }
  }, [userEmail, userName, sendAsAliasRecords]);

  const mergedContacts = useMemo(() => {
    const overrides = Object.values(optimisticContactsByKey);
    if (overrides.length === 0) return contacts;
    const seenRes = new Set<string>();
    const out: WorkspaceContact[] = [];
    for (const c of [...overrides, ...contacts]) {
      const key = c.resourceName || `${c.source}:${(c.email || '').toLowerCase()}`;
      if (seenRes.has(key)) continue;
      seenRes.add(key);
      out.push(c);
    }
    return out;
  }, [contacts, optimisticContactsByKey]);

  const contactByEmail = useMemo(() => {
    return buildCanonicalContactIndex(mergedContacts);
  }, [mergedContacts]);

  const openQuickContactEdit = useCallback(
    (email: string, name?: string, proposal?: DetectedContactProposal) => {
      const cleanEmail = (email || '').trim().toLowerCase();
      const match =
        proposal?.matchedContact ?? (cleanEmail ? contactByEmail.get(cleanEmail) || null : null);
      setContactEditTarget({
        contact: match,
        email: (email || '').trim(),
        name: (name || '').trim(),
        suggestedName: proposal?.suggestedDisplayName,
        suggestedGivenName: proposal?.suggestedGivenName,
        suggestedFamilyName: proposal?.suggestedFamilyName,
        suggestedOrganization: proposal?.suggestedOrganization,
        diffs: proposal?.diffs,
      });
    },
    [contactByEmail]
  );

  const labelById = useMemo(() => {
    const map = new Map<string, GmailLabel>();
    for (const l of labels) map.set(l.id, l);
    return map;
  }, [labels]);

  const getThreadTagLabels = useCallback(
    (t: ThreadSummary): GmailLabel[] => {
      const ids = t.labelIds || t.lastMessage.labelIds || [];
      if (ids.length === 0) return [];
      const out: GmailLabel[] = [];
      for (const lbl of userTagLabels) {
        if (ids.includes(lbl.id)) out.push(lbl);
      }
      return out;
    },
    [userTagLabels]
  );

  const isThreadWaitingForReply = useCallback(
    (t: ThreadSummary): boolean => {
      if (waitingOverrides[t.id]) return true;
      const fu = followUpByThreadId.get(t.id);
      if (fu && (fu.status === 'waiting' || fu.status === 'due')) return true;
      const lc = lifecycleByThreadId.get(t.id);
      if (lc && !lc.isClosed && lc.monitorsReply && lc.replyStatus === 'waiting') return true;
      return false;
    },
    [waitingOverrides, followUpByThreadId, lifecycleByThreadId]
  );

  const waitingThreadsCount = useMemo(
    () => threads.filter((t) => isThreadWaitingForReply(t)).length,
    [threads, isThreadWaitingForReply]
  );

  const visibleThreads = useMemo(() => {
    const trimmedSearch = searchQuery.trim();
    const useLocalSearch = trimmedSearch.length > 0 && !GMAIL_SEARCH_OPERATOR_RE.test(trimmedSearch);
    const searchTokens = useLocalSearch
      ? normalizeSearchText(trimmedSearch).split(/\s+/).filter(Boolean)
      : [];

    const matchesFolderFilters = (t: ThreadSummary): boolean => {
      if (filterMode === 'unread' && !t.isUnread) return false;
      if (filterMode === 'attachments') {
        const cachedFull = findCachedFullThread(
          threadCacheRef.current,
          t,
          itemCacheKey,
          activeThread
        );
        const hasKnownAtt =
          t.hasAttachments ||
          Boolean(cachedFull?.hasAttachments) ||
          extractThreadAttachmentMeta(t, cachedFull).totalFiles > 0;
        if (!hasKnownAtt) return false;
      }
      if (filterMode === 'sole_to_me' && !isThreadSoleToMe(t, userEmail)) return false;
      if (filterMode === 'waiting' && !isThreadWaitingForReply(t)) return false;
      if (
        (activeFolder === 'INBOX' || activeFolder === SOLE_TO_ME_FOLDER_ID) &&
        inboxTagFilterId !== 'ALL' &&
        !(t.labelIds || t.lastMessage.labelIds || []).includes(inboxTagFilterId)
      ) {
        return false;
      }
      return true;
    };

    const scoreThreadForLocalSearch = (t: ThreadSummary): number => {
      if (searchTokens.length === 0) return 0;
      const cachedFull = findCachedFullThread(
        threadCacheRef.current,
        t,
        itemCacheKey,
        activeThread
      );
      const attMeta = extractThreadAttachmentMeta(t, cachedFull);
      const tagNames = getThreadTagLabels(t).map((lbl) => getTagDisplayName(lbl.name));
      const projectNames = (projectsByThreadId.get(t.id) || []).map((p) => p.subject);
      const lc = lifecycleByThreadId.get(t.id);
      const msgHeaders = (cachedFull?.messages || t.messages || []).map(
        (m) => `${m.fromName || ''} ${m.fromEmail || ''} ${m.to || ''} ${m.cc || ''} ${m.subject || ''}`
      );
      const cachedBody = (cachedFull?.messages || [])
        .map((m) => (m.textBody || '').slice(0, 4000))
        .join(' ');

      const primaryHaystack = normalizeSearchText(
        [
          t.lastMessage.fromName,
          t.lastMessage.fromEmail,
          t.lastMessage.from,
          t.lastMessage.subject,
          ...tagNames,
          ...projectNames,
          lc?.stageLabel || '',
          lc?.templateName || '',
          ...attMeta.filenames,
        ].join(' ')
      );
      const secondaryHaystack = normalizeSearchText(
        [
          t.snippet,
          t.lastMessage.to,
          t.lastMessage.cc,
          ...msgHeaders,
          cachedBody,
        ].join(' ')
      );
      const fullHaystack = `${primaryHaystack} ${secondaryHaystack}`;

      let score = 0;
      for (const tok of searchTokens) {
        if (!fullHaystack.includes(tok)) return 0;
        if (primaryHaystack.includes(tok)) {
          score += 3;
        } else {
          score += 1;
        }
      }
      return score;
    };

    const mergedById = new Map<string, ThreadSummary>();
    for (const t of threads) {
      mergedById.set(t.id, t);
    }

    if (useLocalSearch && searchTokens.length > 0) {
      // Supplement with cached unfiltered entries from the same folder/view/category
      // so accent-insensitive, tag, project, and attachment queries find local hits with zero extra fetches.
      const unfilteredKey = `${activeFolder}|${mailViewMode}|${mailConversationView ? 'conv' : 'flat'}|${activeGmailCategory}|`;
      const unfilteredCached = folderCacheRef.current.get(unfilteredKey);
      if (unfilteredCached && unfilteredCached.threads.length > 0) {
        for (const t of unfilteredCached.threads) {
          if (!mergedById.has(t.id) && scoreThreadForLocalSearch(t) > 0) {
            mergedById.set(t.id, t);
          }
        }
      }
    }

    const filtered = Array.from(mergedById.values()).filter(matchesFolderFilters);
    if (!useLocalSearch || searchTokens.length === 0) {
      return [...filtered].sort(compareThreadsNewestFirst);
    }

    const scored = filtered.map((t) => ({ thread: t, score: scoreThreadForLocalSearch(t) }));
    const effective = loadingList ? scored.filter((item) => item.score > 0) : scored;
    effective.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return compareThreadsNewestFirst(a.thread, b.thread);
    });
    return effective.map((item) => item.thread);
  }, [
    threads,
    filterMode,
    activeFolder,
    inboxTagFilterId,
    userEmail,
    isThreadWaitingForReply,
    searchQuery,
    loadingList,
    mailViewMode,
    mailConversationView,
    activeGmailCategory,
    itemCacheKey,
    getThreadTagLabels,
    projectsByThreadId,
    lifecycleByThreadId,
    activeThread,
    threadCacheMetaTick,
  ]);

  const targetThreadIds = useMemo(() => {
    if (checkedIds.length > 0) return checkedIds;
    if (selectedThreadId) return [selectedThreadId];
    return [];
  }, [checkedIds, selectedThreadId]);

  const selectThreadRange = useCallback(
    (targetId: string) => {
      const anchorId =
        selectionAnchorIdRef.current &&
        visibleThreads.some((item) => item.id === selectionAnchorIdRef.current)
          ? selectionAnchorIdRef.current
          : selectedThreadId &&
            visibleThreads.some((item) => item.id === selectedThreadId)
          ? selectedThreadId
          : null;

      if (!anchorId) {
        selectionAnchorIdRef.current = targetId;
        setCheckedIds([targetId]);
        return;
      }

      const startIdx = visibleThreads.findIndex((item) => item.id === anchorId);
      const endIdx = visibleThreads.findIndex((item) => item.id === targetId);
      if (startIdx === -1 || endIdx === -1) {
        selectionAnchorIdRef.current = targetId;
        setCheckedIds([targetId]);
        return;
      }

      const low = Math.min(startIdx, endIdx);
      const high = Math.max(startIdx, endIdx);
      const rangeIds = visibleThreads.slice(low, high + 1).map((item) => item.id);
      setCheckedIds(rangeIds);
      window.getSelection()?.removeAllRanges();
    },
    [visibleThreads, selectedThreadId]
  );

  const activeFolderTitle = useMemo(() => {
    if (activeFolder === SOLE_TO_ME_FOLDER_ID) return 'Solo per me';
    if (activeFolder === SCHEDULED_FOLDER_ID) return 'Invio programmato';
    if (activeFolder === SNOOZED_FOLDER_ID) return 'Posticipate';
    if (activeFolder === FOLLOWUP_FOLDER_ID) return 'In attesa di risposta (Follow-up)';
    if (activeFolder === COLLAB_DRAFTS_FOLDER_ID) return 'Bozze condivise';
    if (activeFolder === GROUP_ALL_ID) return 'Tutti i Gruppi';
    if (activeFolder.startsWith(GROUP_PREFIX)) {
      const key = activeFolder.slice(GROUP_PREFIX.length);
      return allGroups.find((g) => g.key === key)?.name || key;
    }
    const sys = SYSTEM_FOLDERS.find((f) => f.id === activeFolder);
    if (sys) return sys.label;
    const lbl = labelById.get(activeFolder);
    return lbl ? getTagDisplayName(lbl.name) : activeFolder;
  }, [activeFolder, labelById, allGroups]);

  const refreshAll = async () => {
    folderCacheRef.current.clear();
    if (selectedThreadId) {
      threadCacheRef.current.delete(itemCacheKey(selectedThreadId));
    }
    await clearMailCacheForUser(userEmail || 'default');
    await Promise.all([loadLabelsAndFolders(), loadFolderThreads(undefined, true)]);
  };

  const applyOptimisticRemoveThreads = (ids: string[]) => {
    const idSet = new Set(ids);
    const prevThreads = threads;
    const prevActive = activeThread;
    const prevSelectedId = selectedThreadId;
    const removedUnread = prevThreads.filter((t) => idSet.has(t.id) && t.isUnread).length;

    const remaining = prevThreads.filter((t) => !idSet.has(t.id));
    setThreads(remaining);
    setCheckedIds((prev) => prev.filter((id) => !idSet.has(id)));

    const cached = folderCacheRef.current.get(folderCacheKey);
    if (cached) {
      folderCacheRef.current.set(folderCacheKey, {
        ...cached,
        threads: cached.threads.filter((t) => !idSet.has(t.id)),
      });
    }
    void removeThreadFromCachedFolders(userEmail || 'default', ids, folderCacheKey);

    if (prevSelectedId && idSet.has(prevSelectedId)) {
      if (remaining.length > 0) {
        const oldIdx = prevThreads.findIndex((t) => t.id === prevSelectedId);
        const nextSummary = remaining[Math.min(Math.max(0, oldIdx), remaining.length - 1)];
        void handleSelectThread(nextSummary);
      } else {
        setSelectedThreadId(null);
        selectedThreadIdRef.current = null;
        setActiveThread(null);
      }
    }

    if (removedUnread > 0 && activeFolder === 'INBOX') {
      onOptimisticUnreadDelta?.(-removedUnread);
    }

    return () => {
      setThreads(prevThreads);
      if (cached) {
        folderCacheRef.current.set(folderCacheKey, cached);
        void setCachedFolder(userEmail || 'default', folderCacheKey, cached);
      }
      if (prevSelectedId) {
        setSelectedThreadId(prevSelectedId);
        selectedThreadIdRef.current = prevSelectedId;
        setActiveThread(prevActive);
      }
      if (removedUnread > 0 && activeFolder === 'INBOX') {
        onOptimisticUnreadDelta?.(removedUnread);
      }
    };
  };

  const invalidateTargetFolderCaches = useCallback(
    (targetFolderId: string) => {
      const prefix = `${targetFolderId}|`;
      for (const key of Array.from(folderCacheRef.current.keys())) {
        if (key.startsWith(prefix)) {
          folderCacheRef.current.delete(key);
        }
      }
      void deleteCachedFolderPrefix(userEmail || 'default', prefix);
    },
    [userEmail]
  );

  const requestTrash = (ids: string[]) => {
    if (ids.length === 0) return;
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('TRASH');
    onNotify(
      ids.length === 1
        ? 'Email spostata nel Cestino.'
        : `${ids.length} email spostate nel Cestino.`,
      'success'
    );
    void (async () => {
      try {
        await Promise.all(ids.map((id) => trashItem(id)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile spostare nel Cestino. Ripristinato.', 'error');
      }
    })();
  };

  const requestArchive = (ids: string[]) => {
    if (ids.length === 0) return;
    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const removeLabels = ['INBOX', ...(activeIsUserLabel ? [activeFolder] : [])];
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('ARCHIVE');
    onNotify(
      ids.length === 1 ? 'Email archiviata.' : `${ids.length} email archiviate.`,
      'success'
    );
    void (async () => {
      try {
        await Promise.all(ids.map((id) => mutateItemLabels(id, [], removeLabels)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile archiviare su Gmail. Ripristinato.', 'error');
      }
    })();
  };

  const requestSpam = (ids: string[]) => {
    if (ids.length === 0) return;
    const rollback = applyOptimisticRemoveThreads(ids);
    invalidateTargetFolderCaches('SPAM');
    onNotify('Segnalato come posta indesiderata.', 'success');
    void (async () => {
      try {
        await Promise.all(ids.map((id) => mutateItemLabels(id, ['SPAM'], ['INBOX'])));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile segnalare come Spam. Ripristinato.', 'error');
      }
    })();
  };

  const requestToggleRead = (ids: string[], markAsRead: boolean) => {
    if (ids.length === 0) return;
    if (!markAsRead && selectedThreadId && ids.includes(selectedThreadId)) {
      autoReadCancelledRef.current = selectedThreadId;
    }

    const prevUnreadDelta = threads.reduce((acc, t) => {
      if (!ids.includes(t.id)) return acc;
      if (markAsRead && t.isUnread) return acc - 1;
      if (!markAsRead && !t.isUnread) return acc + 1;
      return acc;
    }, 0);

    patchThreadFlagsLocally(ids, { isUnread: !markAsRead });
    if (prevUnreadDelta !== 0 && activeFolder === 'INBOX') {
      onOptimisticUnreadDelta?.(prevUnreadDelta);
    }
    onNotify(markAsRead ? 'Segnato come già letto.' : 'Segnato come da leggere.', 'success');

    void (async () => {
      try {
        await Promise.all(
          ids.map((id) =>
            mutateItemLabels(
              id,
              markAsRead ? [] : ['UNREAD'],
              markAsRead ? ['UNREAD'] : []
            )
          )
        );
        onThreadMarkedRead?.();
      } catch (err) {
        patchThreadFlagsLocally(ids, { isUnread: markAsRead });
        if (prevUnreadDelta !== 0 && activeFolder === 'INBOX') {
          onOptimisticUnreadDelta?.(-prevUnreadDelta);
        }
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile aggiornare lo stato di lettura.', 'error');
      }
    })();
  };

  const requestToggleStar = (thread: ThreadSummary) => {
    const nextStar = !thread.isStarred;
    patchThreadFlagsLocally([thread.id], { isStarred: nextStar });
    void (async () => {
      try {
        await mutateItemLabels(
          thread.id,
          nextStar ? ['STARRED'] : [],
          nextStar ? [] : ['STARRED']
        );
      } catch (err) {
        patchThreadFlagsLocally([thread.id], { isStarred: !nextStar });
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile aggiornare il contrassegno.', 'error');
      }
    })();
  };

  const requestToggleTag = (ids: string[], tagLabel: GmailLabel, add: boolean) => {
    if (ids.length === 0) return;
    const tagDisplay = getTagDisplayName(tagLabel.name);
    if (!add && activeFolder === tagLabel.id) {
      applyOptimisticRemoveThreads(ids);
    } else {
      patchThreadFlagsLocally(ids, {
        addLabelIds: add ? [tagLabel.id] : undefined,
        removeLabelIds: add ? undefined : [tagLabel.id],
      });
    }
    invalidateTargetFolderCaches(tagLabel.id);
    onNotify(
      add ? `Tag "${tagDisplay}" applicato.` : `Tag "${tagDisplay}" rimosso.`,
      'success'
    );

    void (async () => {
      try {
        await Promise.all(
          ids.map((id) =>
            mutateItemLabels(id, add ? [tagLabel.id] : [], add ? [] : [tagLabel.id])
          )
        );
      } catch (err) {
        patchThreadFlagsLocally(ids, {
          addLabelIds: add ? undefined : [tagLabel.id],
          removeLabelIds: add ? [tagLabel.id] : undefined,
        });
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify(`Impossibile aggiornare il tag "${tagDisplay}".`, 'error');
      }
    })();
  };

  const moveThreadsToLabel = (targetLabel: GmailLabel, idsOverride?: string[]) => {
    setShowMoveMenu(false);
    const idsToMove =
      idsOverride && idsOverride.length > 0 ? [...idsOverride] : [...targetThreadIds];
    if (idsToMove.length === 0) return;

    const isGroupFolder =
      activeFolder === GROUP_ALL_ID || activeFolder.startsWith(GROUP_PREFIX);
    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const shouldRemoveFromCurrent =
      activeFolder === 'INBOX' ||
      activeFolder === SOLE_TO_ME_FOLDER_ID ||
      activeFolder === 'SPAM' ||
      activeFolder === 'TRASH' ||
      activeIsUserLabel;

    const removeLabels: string[] = [];
    if (activeFolder === 'INBOX' || activeFolder === SOLE_TO_ME_FOLDER_ID || isGroupFolder) {
      removeLabels.push('INBOX');
    }
    if (activeFolder === 'SPAM') removeLabels.push('SPAM');
    if (activeFolder === 'TRASH') removeLabels.push('TRASH');
    if (activeIsUserLabel) removeLabels.push(activeFolder);

    const rollback = shouldRemoveFromCurrent ? applyOptimisticRemoveThreads(idsToMove) : null;
    invalidateTargetFolderCaches(targetLabel.id);
    if (isGroupFolder || activeFolder === SOLE_TO_ME_FOLDER_ID) invalidateTargetFolderCaches('INBOX');
    onNotify(`Spostato in "${getTagDisplayName(targetLabel.name)}".`, 'success');

    void (async () => {
      try {
        await Promise.all(
          idsToMove.map((id) => mutateItemLabels(id, [targetLabel.id], removeLabels))
        );
        onThreadMarkedRead?.();
      } catch (err) {
        rollback?.();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify(`Impossibile spostare in "${getTagDisplayName(targetLabel.name)}". Ripristinato.`, 'error');
      }
    })();
  };

  const handleMoveThreadsToInbox = (ids: string[]) => {
    setShowMoveMenu(false);
    if (ids.length === 0) return;
    const activeIsUserLabel = labelById.get(activeFolder)?.type === 'user';
    const shouldRemove =
      activeFolder === 'SPAM' || activeFolder === 'TRASH' || activeIsUserLabel;
    const removeLabels = [
      'SPAM',
      'TRASH',
      ...(activeIsUserLabel ? [activeFolder] : []),
    ];
    const rollback = shouldRemove ? applyOptimisticRemoveThreads(ids) : null;
    invalidateTargetFolderCaches('INBOX');
    onNotify('Spostato in Posta in arrivo.', 'success');
    void (async () => {
      try {
        await Promise.all(ids.map((id) => mutateItemLabels(id, ['INBOX'], removeLabels)));
        onThreadMarkedRead?.();
      } catch (err) {
        rollback?.();
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile spostare in Posta in arrivo.', 'error');
      }
    })();
  };

  const handleDropThreadsToFolder = (targetFolderId: string, ids: string[]) => {
    if (ids.length === 0 || targetFolderId === activeFolder) return;
    if (targetFolderId === 'TRASH') {
      requestTrash(ids);
      return;
    }
    if (targetFolderId === 'SPAM') {
      requestSpam(ids);
      return;
    }
    if (targetFolderId === 'ARCHIVE') {
      requestArchive(ids);
      return;
    }
    if (targetFolderId === 'INBOX') {
      handleMoveThreadsToInbox(ids);
      return;
    }
    if (targetFolderId === 'STARRED') {
      patchThreadFlagsLocally(ids, { isStarred: true });
      invalidateTargetFolderCaches('STARRED');
      onNotify(
        ids.length === 1 ? 'Messaggio contrassegnato.' : `${ids.length} messaggi contrassegnati.`,
        'success'
      );
      void (async () => {
        try {
          await Promise.all(ids.map((id) => mutateItemLabels(id, ['STARRED'], [])));
        } catch (err) {
          patchThreadFlagsLocally(ids, { isStarred: false });
          if (err instanceof WorkspaceAuthError) onAuthExpired();
          else onNotify('Impossibile contrassegnare i messaggi.', 'error');
        }
      })();
      return;
    }
    const lbl = labelById.get(targetFolderId);
    if (lbl) {
      if (lbl.name.startsWith(TAG_LABEL_PREFIX)) {
        // Dropping onto an Inbox Tag adds the tag WITHOUT removing INBOX
        requestToggleTag(ids, lbl, true);
      } else {
        moveThreadsToLabel(lbl, ids);
      }
    }
  };

  const isDroppableFolder = (targetId: string) =>
    targetId !== activeFolder &&
    (targetId === 'INBOX' ||
      targetId === 'STARRED' ||
      targetId === 'ARCHIVE' ||
      targetId === 'SPAM' ||
      targetId === 'TRASH' ||
      labelById.get(targetId)?.type === 'user');

  const getFolderDropProps = (targetId: string) => {
    const droppable = isDroppableFolder(targetId);
    if (!droppable) return {};
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = labelById.get(targetId)?.name.startsWith(TAG_LABEL_PREFIX)
          ? 'copy'
          : 'move';
        if (dragOverFolderId !== targetId) setDragOverFolderId(targetId);
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragOverFolderId((curr) => (curr === targetId ? null : curr));
      },
      onDrop: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids')) return;
        e.preventDefault();
        setDragOverFolderId(null);
        const raw = e.dataTransfer.getData('application/x-zeno-thread-ids');
        let ids: string[] = [];
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) ids = parsed.filter((x) => typeof x === 'string');
        } catch {
          ids = draggingThreadIds;
        }
        if (ids.length === 0) ids = draggingThreadIds;
        setDraggingThreadIds([]);
        handleDropThreadsToFolder(targetId, ids);
      },
    };
  };

  const requestCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    try {
      await createLabel(token, clean);
      setNewFolderName('');
      setShowNewFolderInput(false);
      onNotify(`Cartella "${clean}" creata.`, 'success');
      await loadLabelsAndFolders();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare la cartella.', 'error');
    }
  };

  const requestCreateTag = async () => {
    const clean = newTagName.trim().replace(/^Tag\//i, '').trim();
    if (!clean) return;
    const pal = ZENO_TAG_PALETTE[newTagColorIdx % ZENO_TAG_PALETTE.length];
    try {
      await createLabel(token, `${TAG_LABEL_PREFIX}${clean}`, {
        backgroundColor: pal.bg,
        textColor: pal.text,
      });
      setNewTagName('');
      setShowNewTagInput(false);
      onNotify(`Tag "${clean}" creato.`, 'success');
      await loadLabelsAndFolders();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare il tag.', 'error');
    }
  };

  const requestDeleteTag = async (lbl: GmailLabel) => {
    const display = getTagDisplayName(lbl.name);
    try {
      await deleteLabel(token, lbl.id);
      if (activeFolder === lbl.id) setActiveFolder('INBOX');
      if (inboxTagFilterId === lbl.id) setInboxTagFilterId('ALL');
      onNotify(`Tag "${display}" eliminato.`, 'success');
      await loadLabelsAndFolders();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile eliminare il tag.', 'error');
    }
  };

  const handleOpenRowContextMenu = (e: React.MouseEvent, thread: ThreadSummary) => {
    e.preventDefault();
    e.stopPropagation();
    setShowMoveMenu(false);
    setShowTagMenu(false);
    const menuW = 248;
    const menuH = 420;
    const x =
      typeof window !== 'undefined'
        ? Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 12))
        : e.clientX;
    const y =
      typeof window !== 'undefined'
        ? Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 12))
        : e.clientY;
    setContextMenu({ x, y, thread });
  };

  const requestCreateTaskFromEmail = async (msg: ParsedMessage) => {
    try {
      const lists = await listTaskLists(token);
      const defaultListId = lists[0]?.id || '@default';
      await createTask(token, defaultListId, {
        title: msg.subject,
        notes: `Da: ${msg.fromName} <${msg.fromEmail}>\n\n${msg.snippet}`,
      });
      onNotify('Attività creata in Google Tasks.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare attività.', 'error');
    }
  };

  const handleToggleWaitingForReply = useCallback(
    (thread: ThreadSummary) => {
      const userKey = userEmail || 'default';
      const currentlyWaiting = isThreadWaitingForReply(thread);
      const nextWaiting = !currentlyWaiting;
      const updatedOverrides = saveWaitingOverride(userKey, thread.id, nextWaiting);
      setWaitingOverrides(updatedOverrides);

      try {
        const existingFu = followUpByThreadId.get(thread.id);
        if (nextWaiting) {
          const sentMsg = thread.lastMessage;
          const remindAt = Date.now() + 2 * 24 * 60 * 60 * 1000;
          if (existingFu) {
            updateFollowUp(userKey, existingFu.id, {
              status: 'waiting',
              remindAt: Math.max(existingFu.remindAt || 0, remindAt),
              notifiedDue: false,
            });
          } else {
            saveFollowUp(userKey, {
              id: `fu_${thread.id}_${Date.now()}`,
              userEmail: userKey,
              threadId: thread.id,
              sentMessageId: sentMsg?.id,
              to: sentMsg?.to || sentMsg?.fromEmail || sentMsg?.fromName || 'Destinatario',
              subject: sentMsg?.subject || '(Senza oggetto)',
              snippet: sentMsg?.snippet || thread.snippet || '',
              sentAt: sentMsg?.internalDate || Date.now(),
              remindAt,
              status: 'waiting',
              createdAt: Date.now(),
            });
          }
          onNotify('Email segnata "In attesa di risposta" (promemoria +2 giorni).', 'success');
        } else {
          if (existingFu) {
            updateFollowUp(userKey, existingFu.id, { status: 'dismissed' });
          }
          onNotify('Rimossa dallo stato "In attesa di risposta".', 'success');
        }
        setFollowUpItems(loadFollowUps(userKey));
        onFollowUpsChanged?.();
      } catch {
        onNotify(
          nextWaiting
            ? 'Segnata localmente "In attesa di risposta".'
            : 'Rimossa localmente dallo stato "In attesa di risposta".',
          'success'
        );
      }
    },
    [userEmail, isThreadWaitingForReply, followUpByThreadId, onFollowUpsChanged, onNotify]
  );

  const handleAcceptSuggestedProject = useCallback(
    async (thread: ThreadSummary, suggestion: ProjectRoutingSuggestion) => {
      if (linkingSuggestedProjectId) return;
      if (suggestion.item.isClosed) {
        onOpenLifecycleCase?.(suggestion.item.id);
        return;
      }
      setLinkingSuggestedProjectId(suggestion.item.id);
      try {
        const res = await addThreadToProject({
          project: suggestion.item,
          thread,
          selfEmail: userEmail,
          includeResources: true,
        });
        if (res.alreadyLinked) {
          onNotify(`Conversazione già collegata a “${suggestion.item.subject}”.`, 'success');
        } else {
          onNotify(
            `Collegata a “${suggestion.item.subject}” (+${res.addedAttachments} allegati, +${res.addedDriveLinks} link Drive).`,
            'success'
          );
        }
        setDismissedProjectSuggestions(saveDismissedProjectSuggestion(userEmail, thread.id));
      } catch (err) {
        onNotify(
          err instanceof Error
            ? err.message
            : 'Impossibile collegare al progetto suggerito.',
          'error'
        );
      } finally {
        setLinkingSuggestedProjectId(null);
      }
    },
    [linkingSuggestedProjectId, userEmail, onOpenLifecycleCase, onNotify]
  );

  const handleCreateTaskFromEntity = useCallback(
    async (thread: ThreadSummary, entity: OperationalEntity) => {
      const busyKey = `task:${entity.id}`;
      if (savingEntityKey) return;
      setSavingEntityKey(busyKey);
      try {
        const lists = await listTaskLists(token);
        const defaultListId = lists[0]?.id || '@default';
        await createTask(token, defaultListId, {
          title: `${entity.label}: ${entity.value} — ${thread.lastMessage.subject}`.slice(0, 140),
          notes: `Estratto da email "${thread.lastMessage.subject}"\nMittente: ${thread.lastMessage.fromName} <${thread.lastMessage.fromEmail}>\n${entity.label}: ${entity.value}${entity.context ? ` (${entity.context})` : ''}`,
        });
        onNotify(`Task creato per ${entity.label.toLowerCase()} "${entity.value}".`, 'success');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify(err instanceof Error ? err.message : 'Impossibile creare il task.', 'error');
      } finally {
        setSavingEntityKey(null);
      }
    },
    [savingEntityKey, token, onAuthExpired, onNotify]
  );

  const handleCreateNoteFromEntity = useCallback(
    async (thread: ThreadSummary, entity: OperationalEntity) => {
      const busyKey = `note:${entity.id}`;
      if (savingEntityKey) return;
      setSavingEntityKey(busyKey);
      const noteText = `${entity.label}: ${entity.value}${entity.context ? ` (${entity.context})` : ''}\nEmail: ${thread.lastMessage.subject}\nDa: ${thread.lastMessage.fromName} <${thread.lastMessage.fromEmail}>`;
      try {
        const { fileId, notes } = await loadZenoNotesFromDrive(token);
        const newNote: ZenoNote = {
          id: `note-ent-${Date.now()}`,
          title: `${entity.label}: ${entity.value}`.slice(0, 60),
          content: noteText,
          color: entity.kind === 'deadline' ? 'amber' : entity.kind === 'amount' ? 'emerald' : 'sky',
          pinned: false,
          updatedAt: Date.now(),
        };
        await saveZenoNotesToDrive(token, [newNote, ...notes], fileId);
        onWorkspaceMutated?.();
        onNotify(`Nota creata in Zeno Note per "${entity.value}".`, 'success');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          try {
            await navigator.clipboard.writeText(noteText);
            onNotify('Drive non raggiungibile: testo nota copiato negli appunti.', 'success');
          } catch {
            onNotify('Impossibile salvare la nota.', 'error');
          }
        }
      } finally {
        setSavingEntityKey(null);
      }
    },
    [savingEntityKey, token, onWorkspaceMutated, onAuthExpired, onNotify]
  );

  const toggleInsightsPanel = useCallback((panel: 'docsOpen' | 'entitiesOpen') => {
    setInsightsPanelsOpen((prev) => {
      const next = { ...prev, [panel]: !prev[panel] };
      saveCollapsedInsightsPrefs(next);
      return next;
    });
  }, []);

  const handleDownloadAttachment = async (messageId: string, att: EmailAttachment) => {
    setDownloadingAttId(att.attachmentId);
    try {
      const blob = await downloadAttachment(token, messageId, att);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify('Impossibile scaricare l’allegato.', 'error');
      }
    } finally {
      setDownloadingAttId(null);
    }
  };

  const openDriveFolderPicker = async (
    items: { messageId: string; att: EmailAttachment }[],
    title: string
  ) => {
    if (items.length === 0) return;
    setDriveSaveModal({ title, items });
    setSelectedDriveFolderId('root');
    setNewDriveFolderName('');
    setLoadingDriveFolders(true);
    try {
      const res = await listDriveFiles(token, '', 'folders');
      setDriveFolders(res.files || []);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile caricare le cartelle di Google Drive.', 'error');
    } finally {
      setLoadingDriveFolders(false);
    }
  };

  const handleConfirmSaveToDrive = async () => {
    if (!driveSaveModal || savingToDriveBusy) return;
    setSavingToDriveBusy(true);
    const folderId = selectedDriveFolderId === 'root' ? undefined : selectedDriveFolderId;
    try {
      let savedCount = 0;
      for (const entry of driveSaveModal.items) {
        const blob = await downloadAttachment(token, entry.messageId, entry.att);
        await uploadFileToDrive(
          token,
          entry.att.filename,
          entry.att.mimeType,
          blob,
          folderId
        );
        savedCount += 1;
      }
      const folderLabel =
        selectedDriveFolderId === 'root'
          ? 'Il mio Drive'
          : driveFolders.find((f) => f.id === selectedDriveFolderId)?.name || 'Drive';
      onNotify(
        savedCount === 1
          ? `"${driveSaveModal.items[0].att.filename}" salvato in ${folderLabel}.`
          : `${savedCount} allegati salvati in ${folderLabel}.`,
        'success'
      );
      setDriveSaveModal(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Salvataggio su Drive non riuscito.', 'error');
    } finally {
      setSavingToDriveBusy(false);
    }
  };

  const handleCreateDriveFolderInModal = async () => {
    const name = newDriveFolderName.trim();
    if (!name || creatingDriveFolder) return;
    setCreatingDriveFolder(true);
    try {
      const created = await createDriveFolder(
        token,
        name,
        selectedDriveFolderId !== 'root' ? selectedDriveFolderId : undefined
      );
      setDriveFolders((prev) => [created, ...prev]);
      setSelectedDriveFolderId(created.id);
      setNewDriveFolderName('');
      onNotify(`Cartella "${created.name}" creata su Drive.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile creare la cartella su Drive.', 'error');
    } finally {
      setCreatingDriveFolder(false);
    }
  };

  const requestSaveAttachmentToDrive = (messageId: string, att: EmailAttachment) => {
    void openDriveFolderPicker([{ messageId, att }], `Salva "${att.filename}" in Google Drive`);
  };

  const htmlToCleanText = (html: string): string => {
    if (!html) return '';
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('style, script').forEach((n) => n.remove());
      return (doc.body?.innerText || doc.body?.textContent || '').trim();
    } catch {
      return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  };

  const handleExportThreadToGoogleDoc = async (thread: ThreadSummary) => {
    if (exportingDocThreadId) return;
    setExportingDocThreadId(thread.id);
    try {
      const full = await resolveFullThreadItem(thread).catch(() => thread);
      const msgsChronological = [...(full.messages.length > 0 ? full.messages : [full.lastMessage])].sort(
        (a, b) => a.internalDate - b.internalDate
      );
      const subjectTitle = full.lastMessage.subject || 'Conversazione email';
      const lines: string[] = [
        subjectTitle,
        `Esportata da Zeno · ${new Date().toLocaleString('it-IT')}`,
        `Messaggi nella conversazione: ${msgsChronological.length}`,
        '============================================================',
        '',
      ];
      for (const m of msgsChronological) {
        const dt = new Date(m.internalDate).toLocaleString('it-IT');
        lines.push(`Da: ${m.fromName} <${m.fromEmail}>`);
        if (m.to) lines.push(`A: ${m.to}`);
        if (m.cc) lines.push(`Cc: ${m.cc}`);
        lines.push(`Data: ${dt}`);
        lines.push('------------------------------------------------------------');
        const bodyTxt = m.textBody?.trim() || htmlToCleanText(m.htmlBody || '') || m.snippet || '';
        lines.push(bodyTxt);
        lines.push('');
        lines.push('============================================================');
        lines.push('');
      }
      const doc = await createGoogleDocWithContent(
        token,
        `Email — ${subjectTitle}`,
        lines.join('\n')
      );
      setExportedDocBanner({
        threadId: full.id,
        title: doc.name,
        webViewLink:
          doc.webViewLink || `https://docs.google.com/document/d/${encodeURIComponent(doc.id)}/edit`,
      });
      onNotify(`Thread esportato in Google Doc "${doc.name}".`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Esportazione in Google Doc non riuscita.', 'error');
    } finally {
      setExportingDocThreadId(null);
    }
  };

  const handleOpenEmailToSheet = async (thread: ThreadSummary) => {
    const capturedSelection =
      pendingSheetSelectionRef.current || window.getSelection()?.toString().trim() || '';
    pendingSheetSelectionRef.current = '';
    const full = await resolveFullThreadItem(thread).catch(() => thread);
    const msgsChronological = [
      ...(full.messages.length > 0 ? full.messages : [full.lastMessage]),
    ].sort((a, b) => a.internalDate - b.internalDate);
    const blocks = msgsChronological.map((m) => {
      const dt = m.internalDate ? new Date(m.internalDate).toLocaleString('it-IT') : '';
      const sender = m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail || '';
      const bodyTxt = m.textBody?.trim() || htmlToCleanText(m.htmlBody || '') || m.snippet || '';
      return [`Da: ${sender}`, dt ? `Data: ${dt}` : '', bodyTxt].filter(Boolean).join('\n');
    });
    const fullText = blocks.join('\n\n---\n\n').trim();
    if (!fullText && !capturedSelection) {
      onNotify('Questa email non contiene testo leggibile da estrarre.', 'error');
      return;
    }
    const last = full.lastMessage || thread.lastMessage;
    setEmailToSheetSource({
      subject: last.subject || '(senza oggetto)',
      fromLabel: last.fromName ? `${last.fromName} <${last.fromEmail}>` : last.fromEmail || '',
      dateLabel: last.internalDate ? new Date(last.internalDate).toLocaleString('it-IT') : '',
      fullText,
      selectedText: capturedSelection,
    });
  };

  const handleEmailBodyWorkspaceLinkClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
      return;
    }
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href') || anchor.href || '';
    if (!rawHref.toLowerCase().includes('docs.google.com')) return;
    const parsed = parseWorkspaceDocUrl(rawHref, anchor.textContent || undefined);
    if (!parsed) return;
    e.preventDefault();
    e.stopPropagation();
    setQuickEditWorkspaceLink(parsed);
  };

  const openSnoozePicker = (targetThreads: ThreadSummary[]) => {
    if (targetThreads.length === 0) return;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setSnoozeDate(
      `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
        tomorrow.getDate()
      ).padStart(2, '0')}`
    );
    setSnoozeTime('08:30');
    setSnoozePickerThreads(targetThreads);
  };

  const handleSnoozeThreadsNow = async (targetThreads: ThreadSummary[], wakeAt: number) => {
    if (targetThreads.length === 0 || snoozingBusy) return;
    if (!Number.isFinite(wakeAt) || wakeAt <= Date.now() + 30_000) {
      onNotify('Scegli una data e ora futura per posticipare.', 'error');
      return;
    }
    setSnoozingBusy(true);
    try {
      const labelId = await ensureSnoozedLabelId(token, userEmail || 'default');
      const idsToHide: string[] = [];
      for (const t of targetThreads) {
        await modifyThreadLabels(token, t.id, labelId ? [labelId] : [], ['INBOX']);
        saveSnoozedEmail(userEmail || 'default', {
          threadId: t.id,
          userEmail: (userEmail || 'default').toLowerCase(),
          subject: t.lastMessage.subject,
          fromName: t.lastMessage.fromName,
          fromEmail: t.lastMessage.fromEmail,
          snippet: t.snippet || t.lastMessage.snippet || '',
          wakeAt,
          snoozedAt: Date.now(),
          gmailLabelId: labelId,
        });
        idsToHide.push(t.id);
      }
      if (activeFolder === 'INBOX') {
        applyOptimisticRemoveThreads(idsToHide);
      }
      void removeThreadFromCachedFolders(userEmail || 'default', idsToHide);
      setSnoozedItems(loadSnoozedEmails(userEmail || 'default'));
      setSnoozePickerThreads(null);
      onSnoozedChanged?.();
      const formatted = new Date(wakeAt).toLocaleString('it-IT', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      onNotify(
        idsToHide.length === 1
          ? `Email posticipata fino a ${formatted}.`
          : `${idsToHide.length} email posticipate fino a ${formatted}.`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile posticipare.', 'error');
    } finally {
      setSnoozingBusy(false);
    }
  };

  const handleWakeSnoozedNow = async (item: SnoozedEmailItem) => {
    try {
      await modifyThreadLabels(
        token,
        item.threadId,
        ['INBOX', 'UNREAD'],
        item.gmailLabelId ? [item.gmailLabelId] : []
      );
      removeSnoozedEmail(userEmail || 'default', item.threadId);
      setSnoozedItems(loadSnoozedEmails(userEmail || 'default'));
      folderCacheRef.current.clear();
      onSnoozedChanged?.();
      onNotify(`"${item.subject}" riportata in Posta in arrivo.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile riportare in arrivo.', 'error');
    }
  };

  const openRuleModal = (
    target: { threadId: string; fromName: string; fromEmail: string; subject: string },
    preset?: 'archive' | 'trash'
  ) => {
    setRuleModal(target);
    setRuleMatchMode('exact');
    setRuleTargetLabelId('');
    setRuleNewLabelName('');
    setRuleSkipInbox(preset === 'archive');
    setRuleMarkRead(preset === 'trash');
    setRuleStar(false);
    setRuleMoveToTrash(preset === 'trash');
    setRuleApplyNow(true);
    setShowExistingRules(false);
    setRulesError(null);
    setConfirmDeleteRuleId(null);
  };

  const handleLoadExistingRules = async () => {
    setLoadingRules(true);
    setRulesError(null);
    try {
      const list = await listGmailFilters(token);
      setExistingRules(list);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else setRulesError(err instanceof Error ? err.message : 'Impossibile caricare le regole Gmail.');
    } finally {
      setLoadingRules(false);
    }
  };

  const handleDeleteExistingRule = async (filterId: string) => {
    if (deletingRuleId) return;
    setDeletingRuleId(filterId);
    try {
      await deleteGmailFilter(token, filterId);
      setExistingRules((prev) => prev.filter((f) => f.id !== filterId));
      setConfirmDeleteRuleId(null);
      onNotify('Regola Gmail eliminata.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile eliminare la regola.', 'error');
    } finally {
      setDeletingRuleId(null);
    }
  };

  const handleCreateRuleSubmit = async () => {
    if (!ruleModal || ruleSaving) return;
    const cleanEmail = (ruleModal.fromEmail || '').trim().toLowerCase();
    const atIdx = cleanEmail.indexOf('@');
    const domain = atIdx >= 0 ? cleanEmail.slice(atIdx + 1) : '';
    const cleanSubject = (ruleModal.subject || '').replace(/^(Re:|Fwd:|R:|I:)\s*/i, '').trim();

    if (!cleanEmail && ruleMatchMode !== 'subject') {
      onNotify('Indirizzo mittente non disponibile per questa regola.', 'error');
      return;
    }
    if (ruleMatchMode === 'domain' && !domain) {
      onNotify('Dominio mittente non valido.', 'error');
      return;
    }

    const creatingNewLabel = Boolean(ruleNewLabelName.trim());
    if (
      !ruleMoveToTrash &&
      !ruleTargetLabelId &&
      !creatingNewLabel &&
      !ruleSkipInbox &&
      !ruleMarkRead &&
      !ruleStar
    ) {
      onNotify('Seleziona almeno un’azione (etichetta, archivia, segna letta o cestino).', 'error');
      return;
    }

    setRuleSaving(true);
    try {
      let resolvedLabelId = ruleTargetLabelId;
      let resolvedLabelDisplay = '';
      if (!ruleMoveToTrash && creatingNewLabel) {
        const created = await createLabel(token, ruleNewLabelName.trim());
        resolvedLabelId = created.id;
        resolvedLabelDisplay = created.name;
        await loadLabelsAndFolders();
      } else if (resolvedLabelId) {
        resolvedLabelDisplay = getTagDisplayName(labelById.get(resolvedLabelId)?.name || resolvedLabelId);
      }

      const criteria: { from?: string; subject?: string } = {};
      if (ruleMatchMode === 'domain' && domain) {
        criteria.from = `@${domain}`;
      } else {
        criteria.from = cleanEmail;
        if (ruleMatchMode === 'subject' && cleanSubject) {
          criteria.subject = cleanSubject;
        }
      }

      const addLabelIds: string[] = [];
      const removeLabelIds: string[] = [];
      if (ruleMoveToTrash) {
        addLabelIds.push('TRASH');
        removeLabelIds.push('INBOX');
      } else {
        if (resolvedLabelId) addLabelIds.push(resolvedLabelId);
        if (ruleStar) addLabelIds.push('STARRED');
        if (ruleSkipInbox) removeLabelIds.push('INBOX');
        if (ruleMarkRead) removeLabelIds.push('UNREAD');
      }

      const createdFilter = await createGmailFilter(token, {
        criteria,
        action: { addLabelIds, removeLabelIds },
      });
      setExistingRules((prev) => [createdFilter, ...prev]);

      if (ruleApplyNow && ruleModal.threadId) {
        try {
          if (ruleMoveToTrash) {
            await trashItem(ruleModal.threadId);
            applyOptimisticRemoveThreads([ruleModal.threadId]);
          } else {
            await mutateItemLabels(ruleModal.threadId, addLabelIds, removeLabelIds);
            if (ruleSkipInbox && activeFolder === 'INBOX') {
              applyOptimisticRemoveThreads([ruleModal.threadId]);
            } else {
              patchThreadFlagsLocally([ruleModal.threadId], {
                addLabelIds,
                removeLabelIds,
                isUnread: ruleMarkRead ? false : undefined,
                isStarred: ruleStar ? true : undefined,
              });
            }
          }
          if (resolvedLabelId) invalidateTargetFolderCaches(resolvedLabelId);
        } catch {
          // filter created even if immediate thread update failed
        }
      }

      const targetDesc = ruleMoveToTrash
        ? 'nel Cestino'
        : resolvedLabelDisplay
        ? `in "${resolvedLabelDisplay}"`
        : ruleSkipInbox
        ? 'in Archivio'
        : 'automaticamente';
      onNotify(
        `Regola creata: le future email da ${criteria.from} verranno gestite ${targetDesc}.`,
        'success'
      );
      setRuleModal(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare la regola Gmail.', 'error');
    } finally {
      setRuleSaving(false);
    }
  };

  const openUnsubscribeModal = (
    thread: ThreadSummary,
    msg: ParsedMessage,
    parsed: ParsedListUnsubscribe
  ) => {
    setUnsubscribeArchiveNow(true);
    setUnsubscribeModal({
      threadId: thread.id,
      fromName: msg.fromName || msg.fromEmail,
      fromEmail: msg.fromEmail,
      subject: msg.subject,
      parsed,
    });
  };

  const handleConfirmUnsubscribeMailto = async () => {
    if (!unsubscribeModal?.parsed.mailto || unsubscribingBusy) return;
    const { to, subject, body } = unsubscribeModal.parsed.mailto;
    setUnsubscribingBusy(true);
    try {
      await sendEmail(token, {
        to,
        subject,
        htmlBody: `<p>${escapeHtmlText(body)}</p>`,
      });
      if (unsubscribeArchiveNow && unsubscribeModal.threadId) {
        requestArchive([unsubscribeModal.threadId]);
      }
      onNotify(`Richiesta di disiscrizione inviata a ${to}.`, 'success');
      setUnsubscribeModal(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio richiesta di disiscrizione non riuscito.', 'error');
    } finally {
      setUnsubscribingBusy(false);
    }
  };

  const handleUnsubscribeLinkClicked = () => {
    if (!unsubscribeModal) return;
    if (unsubscribeArchiveNow && unsubscribeModal.threadId) {
      requestArchive([unsubscribeModal.threadId]);
    }
    onNotify('Pagina di disiscrizione aperta in una nuova scheda.', 'success');
    setUnsubscribeModal(null);
  };

  const openGmailAttachmentPreview = (msg: ParsedMessage, clickedAtt: EmailAttachment) => {
    const previewables = msg.attachments.filter((a) =>
      isPreviewableAttachment(a.filename, a.mimeType)
    );
    const items: PreviewAttachmentItem[] = previewables.map((a) => ({
      id: `${msg.id}-${a.attachmentId}`,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      loadBlob: () => downloadAttachment(token, msg.id, a),
    }));
    const idx = Math.max(
      0,
      previewables.findIndex((a) => a.attachmentId === clickedAtt.attachmentId)
    );
    const clickedId = items[idx]?.id;
    setInlinePreviewState((prev) => {
      if (prev && prev.ownerKey === msg.id && prev.items[prev.index]?.id === clickedId) {
        return null;
      }
      return {
        ownerKey: msg.id,
        items,
        index: idx,
      };
    });
  };

  const openMsgAttachmentPreview = (msgEmail: ParsedMsgEmail, clickedAttIndex: number) => {
    const previewables = msgEmail.attachments.filter((a) =>
      isPreviewableAttachment(a.filename)
    );
    const items: PreviewAttachmentItem[] = previewables.map((a) => ({
      id: `msg-${msgEmail.filename}-${a.index}`,
      filename: a.filename,
      mimeType: '',
      size: a.size,
      loadBlob: async () => a.readBlob(),
    }));
    const idx = Math.max(
      0,
      previewables.findIndex((a) => a.index === clickedAttIndex)
    );
    const clickedId = items[idx]?.id;
    setInlinePreviewState((prev) => {
      if (prev && prev.ownerKey === 'local-msg' && prev.items[prev.index]?.id === clickedId) {
        return null;
      }
      return {
        ownerKey: 'local-msg',
        items,
        index: idx,
      };
    });
  };

  const handleSendScheduledNow = async (job: ScheduledEmailJob) => {
    if (sendingScheduledId) return;
    setSendingScheduledId(job.id);
    try {
      try {
        await sendDraft(token, job.draftId);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) throw err;
        await sendEmail(token, job.payload);
      }
      const next = removeScheduledSend(userEmail || 'default', job.id);
      setScheduledJobs(next);
      onScheduledChanged?.();
      onNotify(`Email programmata inviata a ${job.to}.`, 'success');
      await refreshAll();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio immediato non riuscito.', 'error');
    } finally {
      setSendingScheduledId(null);
    }
  };

  const handleCancelScheduledJob = async (job: ScheduledEmailJob, removeDraftToo: boolean) => {
    const next = removeScheduledSend(userEmail || 'default', job.id);
    setScheduledJobs(next);
    onScheduledChanged?.();
    if (removeDraftToo && job.draftId) {
      try {
        await deleteDraft(token, job.draftId);
      } catch {
        // ignore if already removed
      }
    }
    onNotify(
      removeDraftToo
        ? 'Invio programmato ed email in bozza eliminati.'
        : 'Programmazione annullata (il messaggio resta salvato in Bozze).',
      'success'
    );
  };

  const escapeHtmlText = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const extractFirstEmailAddress = (rawHeader: string): string => {
    if (!rawHeader) return '';
    const angleMatch = rawHeader.match(/<([^>\s]+@[^>\s]+)>/);
    if (angleMatch) return angleMatch[1].trim();
    const bareMatch = rawHeader.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    return bareMatch ? bareMatch[0].trim() : '';
  };

  const persistReadReceiptStatus = (msgId: string, status: 'sent' | 'ignored') => {
    setReadReceiptStatusByMsg((prev) => {
      const next = { ...prev, [msgId]: status };
      try {
        const key = `zeno_mdn_status_${(userEmail || 'default').trim().toLowerCase()}`;
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const handleSendReadReceipt = async (msg: ParsedMessage, receiptTo: string) => {
    if (!receiptTo || sendingReadReceiptMsgId) return;
    setSendingReadReceiptMsgId(msg.id);
    try {
      await sendReadReceiptConfirmation(token, {
        to: receiptTo,
        originalSubject: msg.subject,
        originalInternalDate: msg.internalDate,
        originalMessageId: msg.messageIdHeader,
        threadId: msg.threadId,
        readerEmail: userEmail,
        readerName: userName,
      });
      persistReadReceiptStatus(msg.id, 'sent');
      onNotify(`Conferma di lettura inviata a ${receiptTo}.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile inviare la conferma di lettura.', 'error');
    } finally {
      setSendingReadReceiptMsgId(null);
    }
  };

  const getThreadMessagesForReply = (msg: ParsedMessage): ParsedMessage[] => {
    const tid = (msg.threadId || '').trim();
    const cached =
      (activeThread && activeThread.id === tid ? activeThread : undefined) ||
      (tid ? threadCacheRef.current.get(itemCacheKey(tid)) : undefined) ||
      (tid ? threads.find((t) => t.id === tid) : undefined) ||
      (tid ? lastLoadedInboxThreadsRef.current.find((t) => t.id === tid) : undefined);
    if (cached?.messages && cached.messages.length > 0) return cached.messages;
    if (cached?.lastMessage) return [cached.lastMessage];
    return [msg];
  };

  const resolveReplyRecipients = (
    mode: 'reply' | 'replyAll',
    msg: ParsedMessage,
    explicitThreadMsgs?: ParsedMessage[]
  ): { to: string; cc: string } => {
    const isSelfAddress = (raw?: string | null): boolean =>
      Boolean(raw && raw.trim() && isSelfEmailAddress(raw, selfEmailSet));
    const isSelfSender =
      isSelfAddress(msg.fromEmail) ||
      (msg.labelIds || []).includes('SENT');

    const extractUnique = (
      rawValues: (string | undefined)[],
      excludeKeys: Set<string>,
      excludeSelf = true
    ): { list: string[]; keys: Set<string> } => {
      const list: string[] = [];
      const keys = new Set<string>();
      for (const raw of rawValues) {
        if (!raw) continue;
        for (const token of splitEmailHeaderList(raw)) {
          const trimmed = token.trim();
          if (!trimmed) continue;
          const parsed = parseEmailAddress(trimmed);
          const candidateEmail = parsed.email || trimmed;
          const emailKey = normalizeEmailKey(candidateEmail);
          if (
            !emailKey ||
            (excludeSelf && isSelfAddress(candidateEmail)) ||
            excludeKeys.has(emailKey) ||
            keys.has(emailKey)
          ) {
            continue;
          }
          keys.add(emailKey);
          list.push(trimmed);
        }
      }
      return { list, keys };
    };

    const selfExclude = new Set<string>();
    const normSelf = normalizeEmailKey(userEmail);
    if (normSelf) selfExclude.add(normSelf);

    const threadMsgs =
      explicitThreadMsgs && explicitThreadMsgs.length > 0
        ? explicitThreadMsgs
        : getThreadMessagesForReply(msg);

    if (isSelfSender) {
      let toResult = extractUnique([msg.to], selfExclude);
      if (toResult.list.length === 0) {
        toResult = extractUnique(
          [
            ...threadMsgs.map((m) => m.to),
            ...threadMsgs.map((m) => m.fromEmail),
            msg.cc,
          ],
          selfExclude
        );
      }

      if (mode === 'reply') {
        return {
          to: toResult.list.join(', ') || msg.fromEmail,
          cc: '',
        };
      }

      const ccExclude = new Set<string>(selfExclude);
      for (const k of toResult.keys) ccExclude.add(k);
      const ccResult = extractUnique(
        [msg.cc, ...threadMsgs.flatMap((m) => [m.fromEmail, m.to, m.cc])],
        ccExclude
      );
      return {
        to: toResult.list.join(', ') || msg.fromEmail,
        cc: ccResult.list.join(', '),
      };
    }

    const fromRaw = (msg.fromEmail || '').trim();
    const fromKey = normalizeEmailKey(fromRaw);
    if (mode === 'reply') {
      return { to: fromRaw, cc: '' };
    }

    const ccExclude = new Set<string>(selfExclude);
    if (fromKey) ccExclude.add(fromKey);
    const ccResult = extractUnique([msg.to, msg.cc], ccExclude);
    return {
      to: fromRaw,
      cc: ccResult.list.join(', '),
    };
  };

  const resolveLocalReplyRecipients = (
    mode: 'reply' | 'replyAll',
    localMsg: ParsedMsgEmail
  ): { to: string; cc: string } => {
    const isSelfAddress = (raw?: string | null): boolean =>
      Boolean(raw && raw.trim() && isSelfEmailAddress(raw, selfEmailSet));
    const isSelfSender = isSelfAddress(localMsg.senderEmail || '');
    const extractUnique = (
      rawValues: (string | undefined)[],
      excludeKeys: Set<string>,
      excludeSelf = true
    ): { list: string[]; keys: Set<string> } => {
      const list: string[] = [];
      const keys = new Set<string>();
      for (const raw of rawValues) {
        if (!raw) continue;
        for (const token of splitEmailHeaderList(raw)) {
          const trimmed = token.trim();
          if (!trimmed) continue;
          const parsed = parseEmailAddress(trimmed);
          const candidateEmail = parsed.email || trimmed;
          const emailKey = normalizeEmailKey(candidateEmail);
          if (
            !emailKey ||
            (excludeSelf && isSelfAddress(candidateEmail)) ||
            excludeKeys.has(emailKey) ||
            keys.has(emailKey)
          ) {
            continue;
          }
          keys.add(emailKey);
          list.push(trimmed);
        }
      }
      return { list, keys };
    };

    const selfExclude = new Set<string>();
    const normSelf = normalizeEmailKey(userEmail);
    if (normSelf) selfExclude.add(normSelf);

    if (isSelfSender) {
      let toResult = extractUnique([localMsg.displayTo], selfExclude);
      if (toResult.list.length === 0) {
        toResult = extractUnique([localMsg.displayCc], selfExclude);
      }
      if (mode === 'reply') {
        return { to: toResult.list.join(', ') || localMsg.senderEmail || '', cc: '' };
      }
      const ccExclude = new Set<string>(selfExclude);
      for (const k of toResult.keys) ccExclude.add(k);
      const ccResult = extractUnique([localMsg.displayCc], ccExclude);
      return {
        to: toResult.list.join(', ') || localMsg.senderEmail || '',
        cc: ccResult.list.join(', '),
      };
    }

    const fromRaw = (localMsg.senderEmail || '').trim();
    const fromKey = normalizeEmailKey(fromRaw);
    if (mode === 'reply') {
      return { to: fromRaw, cc: '' };
    }
    const ccExclude = new Set<string>(selfExclude);
    if (fromKey) ccExclude.add(fromKey);
    const ccResult = extractUnique([localMsg.displayTo, localMsg.displayCc], ccExclude);
    return { to: fromRaw, cc: ccResult.list.join(', ') };
  };

  const buildReplyAllCcList = (msg: ParsedMessage): string =>
    resolveReplyRecipients('replyAll', msg).cc;

  const buildQuotedBlockHtml = (
    msg: ParsedMessage,
    cidMap: Record<string, string>,
    isForward: boolean
  ): string => {
    const safeBodyHtml = msg.htmlBody
      ? sanitizeEmailHtmlWithImages(msg.htmlBody, cidMap)
      : `<pre>${escapeHtmlText(msg.textBody || msg.snippet || '')}</pre>`;
    const toLine = msg.to ? `<br><strong>A:</strong> ${escapeHtmlText(msg.to)}` : '';
    const ccLine = msg.cc ? `<br><strong>Cc:</strong> ${escapeHtmlText(msg.cc)}` : '';
    const banner = isForward
      ? `<p style="margin:0 0 8px 0;color:#64748b;font-size:12px;">---------- Messaggio inoltrato ----------</p>`
      : '';
    return `<div style="border-left:2px solid #cbd5e1;padding-left:12px;color:#475569;font-size:13px;">
      ${banner}
      <p><strong>Da:</strong> ${escapeHtmlText(msg.fromName)} &lt;${escapeHtmlText(msg.fromEmail)}&gt;<br>
      <strong>Inviato:</strong> ${escapeHtmlText(new Date(msg.internalDate).toLocaleString('it-IT'))}${toLine}${ccLine}<br>
      <strong>Oggetto:</strong> ${escapeHtmlText(msg.subject)}</p>
      ${safeBodyHtml}
    </div>`;
  };

  const buildReplyCompose = async (
    mode: 'reply' | 'replyAll' | 'forward',
    msg: ParsedMessage,
    initialBodyText?: string
  ) => {
    let cidMap = cidMapsByMsgId[msg.id] || {};
    if (msg.htmlBody && /\bcid:/i.test(msg.htmlBody) && Object.keys(cidMap).length === 0) {
      cidMap = await resolveMissingCidImages(token, msg).catch(() => ({}));
    }

    const quotedHeader = buildQuotedBlockHtml(msg, cidMap, mode === 'forward');

    if (mode === 'forward') {
      const nonInlineAttachments = msg.attachments.filter(
        (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
      );
      let initialAttachments: OutgoingAttachment[] | undefined;
      if (nonInlineAttachments.length > 0) {
        setForwardingMsgId(msg.id);
        try {
          let failedCount = 0;
          const loaded = await Promise.all(
            nonInlineAttachments.map(async (att) => {
              try {
                const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
                return {
                  filename: att.filename,
                  mimeType: att.mimeType,
                  base64Content,
                } as OutgoingAttachment;
              } catch {
                failedCount += 1;
                return null;
              }
            })
          );
          const valid = loaded.filter((item): item is OutgoingAttachment => item !== null);
          if (valid.length > 0) {
            initialAttachments = valid;
          }
          if (failedCount > 0) {
            onNotify(
              failedCount === 1
                ? 'Un allegato non è stato scaricato per l’inoltro.'
                : `${failedCount} allegati non sono stati scaricati per l’inoltro.`,
              'error'
            );
          }
        } finally {
          setForwardingMsgId(null);
        }
      }

      onOpenCompose({
        mode: 'forward',
        to: '',
        subject:
          msg.subject.startsWith('Fwd:') || msg.subject.startsWith('I:')
            ? msg.subject
            : `I: ${msg.subject}`,
        quotedHtml: quotedHeader,
        initialBodyText,
        initialAttachments,
      });
      return;
    }

    const replySubject =
      msg.subject.startsWith('Re:') || msg.subject.startsWith('R:')
        ? msg.subject
        : `Re: ${msg.subject}`;

    const resolved = resolveReplyRecipients(mode, msg);
    const isSentBySelf =
      Boolean(msg.fromEmail && isSelfEmailAddress(msg.fromEmail, selfEmailSet)) ||
      (msg.labelIds || []).includes('SENT');
    const preferredSender = resolvePreferredReplySender({
      fromEmail: msg.fromEmail,
      to: msg.to,
      cc: msg.cc,
      bcc: msg.bcc,
      isSentBySelf,
      senderOptions,
      userEmail,
      userName,
    });

    onOpenCompose({
      mode,
      fromEmail: preferredSender?.email,
      fromName: preferredSender?.displayName,
      to: resolved.to,
      cc: resolved.cc,
      subject: replySubject,
      quotedHtml: quotedHeader,
      threadId: msg.threadId,
      inReplyTo: msg.messageIdHeader,
      references: [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' '),
      initialBodyText,
    });
  };

  const scrollInlineComposerIntoView = (ownerKey: string) => {
    window.requestAnimationFrame(() => {
      const targetDoc =
        detachedPipRef.current && !detachedPipRef.current.closed
          ? detachedPipRef.current.document
          : document;
      const el = targetDoc.querySelector(`[data-zeno-inline-compose="${ownerKey}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const buildReplySubjectText = (subj: string) =>
    subj.startsWith('Re:') || subj.startsWith('R:') ? subj : `Re: ${subj}`;

  const buildForwardSubjectText = (subj: string) =>
    subj.startsWith('Fwd:') || subj.startsWith('I:') ? subj : `I: ${subj}`;

  const buildLocalReplyAllCcList = (localMsg: ParsedMsgEmail): string => {
    const combined = [localMsg.displayTo, localMsg.displayCc]
      .filter(Boolean)
      .join(', ')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        const parsed = parseEmailAddress(s);
        const candidate = parsed.email || s;
        if (isSelfEmailAddress(candidate, selfEmailSet)) return false;
        if (
          localMsg.senderEmail &&
          normalizeEmailKey(candidate) === normalizeEmailKey(localMsg.senderEmail)
        ) {
          return false;
        }
        return true;
      });
    return Array.from(new Set(combined)).join(', ');
  };

  const buildLocalQuotedBlockHtml = (localMsg: ParsedMsgEmail, isForward: boolean): string => {
    const safeBodyHtml = localMsg.bodyHtml
      ? sanitizeEmailHtmlWithImages(localMsg.bodyHtml)
      : `<pre>${escapeHtmlText(localMsg.bodyText || '')}</pre>`;
    const toLine = localMsg.displayTo
      ? `<br><strong>A:</strong> ${escapeHtmlText(localMsg.displayTo)}`
      : '';
    const ccLine = localMsg.displayCc
      ? `<br><strong>Cc:</strong> ${escapeHtmlText(localMsg.displayCc)}`
      : '';
    const banner = isForward
      ? `<p style="margin:0 0 8px 0;color:#64748b;font-size:12px;">---------- Messaggio inoltrato ----------</p>`
      : '';
    return `<div style="border-left:2px solid #cbd5e1;padding-left:12px;color:#475569;font-size:13px;">
      ${banner}
      <p><strong>Da:</strong> ${escapeHtmlText(localMsg.senderName)} &lt;${escapeHtmlText(localMsg.senderEmail)}&gt;${
      localMsg.deliveryTime
        ? `<br><strong>Inviato:</strong> ${escapeHtmlText(new Date(localMsg.deliveryTime).toLocaleString('it-IT'))}`
        : ''
    }${toLine}${ccLine}<br>
      <strong>Oggetto:</strong> ${escapeHtmlText(localMsg.subject)}</p>
      ${safeBodyHtml}
    </div>`;
  };

  const openInlineMessageAction = async (
    mode: 'reply' | 'replyAll' | 'forward',
    msg: ParsedMessage
  ) => {
    setExpandedMessages((prev) => (prev[msg.id] ? prev : { ...prev, [msg.id]: true }));
    setQuickReplyTarget(null);

    let cidMap = cidMapsByMsgId[msg.id] || {};
    if (msg.htmlBody && /\bcid:/i.test(msg.htmlBody) && Object.keys(cidMap).length === 0) {
      cidMap = await resolveMissingCidImages(token, msg).catch(() => ({}));
    }

    const quotedHeader = buildQuotedBlockHtml(msg, cidMap, mode === 'forward');

    if (mode === 'forward') {
      const nonInlineAttachments = msg.attachments.filter(
        (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
      );
      let initialAttachments: OutgoingAttachment[] | undefined;
      if (nonInlineAttachments.length > 0) {
        setForwardingMsgId(msg.id);
        try {
          let failedCount = 0;
          const loaded = await Promise.all(
            nonInlineAttachments.map(async (att) => {
              try {
                const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
                return {
                  filename: att.filename,
                  mimeType: att.mimeType,
                  base64Content,
                } as OutgoingAttachment;
              } catch {
                failedCount += 1;
                return null;
              }
            })
          );
          const valid = loaded.filter((item): item is OutgoingAttachment => item !== null);
          if (valid.length > 0) {
            initialAttachments = valid;
          }
          if (failedCount > 0) {
            onNotify(
              failedCount === 1
                ? 'Un allegato non è stato scaricato per l’inoltro.'
                : `${failedCount} allegati non sono stati scaricati per l’inoltro.`,
              'error'
            );
          }
        } finally {
          setForwardingMsgId(null);
        }
      }

      const nonce = ++inlineComposeNonceRef.current;
      setInlineComposeTarget({
        ownerKey: msg.id,
        threadId: msg.threadId,
        nonce,
        initial: {
          mode: 'forward',
          to: '',
          subject: buildForwardSubjectText(msg.subject),
          quotedHtml: quotedHeader,
          initialAttachments,
        },
      });
      scrollInlineComposerIntoView(msg.id);
      return;
    }

    const resolved = resolveReplyRecipients(mode, msg);
    const isSentBySelf =
      Boolean(msg.fromEmail && isSelfEmailAddress(msg.fromEmail, selfEmailSet)) ||
      (msg.labelIds || []).includes('SENT');
    const preferredSender = resolvePreferredReplySender({
      fromEmail: msg.fromEmail,
      to: msg.to,
      cc: msg.cc,
      bcc: msg.bcc,
      isSentBySelf,
      senderOptions,
      userEmail,
      userName,
    });
    const nonce = ++inlineComposeNonceRef.current;
    setInlineComposeTarget({
      ownerKey: msg.id,
      threadId: msg.threadId,
      nonce,
      initial: {
        mode,
        fromEmail: preferredSender?.email,
        fromName: preferredSender?.displayName,
        to: resolved.to,
        cc: resolved.cc,
        subject: buildReplySubjectText(msg.subject),
        quotedHtml: quotedHeader,
        threadId: msg.threadId,
        inReplyTo: msg.messageIdHeader,
        references: [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' '),
      },
    });
    scrollInlineComposerIntoView(msg.id);
  };

  const openInlineLocalMsgAction = async (
    mode: 'reply' | 'replyAll' | 'forward',
    localMsg: ParsedMsgEmail
  ) => {
    setQuickReplyTarget(null);
    const resolved =
      mode === 'forward' ? { to: '', cc: '' } : resolveLocalReplyRecipients(mode, localMsg);
    const subjectValue =
      mode === 'forward'
        ? buildForwardSubjectText(localMsg.subject)
        : buildReplySubjectText(localMsg.subject);
    const quotedHeader = buildLocalQuotedBlockHtml(localMsg, mode === 'forward');

    let initialAttachments: OutgoingAttachment[] | undefined;
    if (mode === 'forward' && localMsg.attachments.length > 0) {
      const loaded: OutgoingAttachment[] = [];
      for (const att of localMsg.attachments) {
        try {
          const blob = att.readBlob();
          const base64Content = await blobToBase64String(blob);
          if (base64Content) {
            loaded.push({
              filename: att.filename,
              mimeType: att.mimeType || blob.type || 'application/octet-stream',
              base64Content,
            });
          }
        } catch {
          // ignore unreadable attachment
        }
      }
      if (loaded.length > 0) {
        initialAttachments = loaded;
      }
    }

    const preferredLocalSender =
      mode === 'forward'
        ? null
        : resolvePreferredReplySender({
            fromEmail: localMsg.senderEmail,
            to: localMsg.displayTo,
            cc: localMsg.displayCc,
            isSentBySelf: Boolean(
              localMsg.senderEmail && isSelfEmailAddress(localMsg.senderEmail, selfEmailSet)
            ),
            senderOptions,
            userEmail,
            userName,
          });
    const nonce = ++inlineComposeNonceRef.current;
    setInlineComposeTarget({
      ownerKey: 'local-msg',
      nonce,
      initial: {
        mode,
        fromEmail: preferredLocalSender?.email,
        fromName: preferredLocalSender?.displayName,
        to: resolved.to,
        cc: resolved.cc || undefined,
        subject: subjectValue,
        quotedHtml: quotedHeader,
        initialAttachments,
      },
    });
    scrollInlineComposerIntoView('local-msg');
  };

  const switchQuickReplyMode = (nextMode: 'reply' | 'replyAll' | 'forward') => {
    if (!quickReplyTarget || quickReplyTarget.mode === nextMode) return;
    if (quickReplyTarget.gmailMsg) {
      const msg = quickReplyTarget.gmailMsg;
      const resolved =
        nextMode === 'forward'
          ? { to: '', cc: '' }
          : resolveReplyRecipients(nextMode, msg);
      const nextSubject =
        nextMode === 'forward'
          ? buildForwardSubjectText(msg.subject)
          : buildReplySubjectText(msg.subject);
      setQuickReplyTarget((prev) =>
        prev
          ? {
              ...prev,
              mode: nextMode,
              to: resolved.to,
              cc: resolved.cc,
              showCc: nextMode === 'replyAll' && Boolean(resolved.cc),
              subject: nextSubject,
            }
          : null
      );
      if (nextMode === 'forward' && quickReplyTarget.attachments.length === 0) {
        const nonInline = msg.attachments.filter(
          (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
        );
        if (nonInline.length > 0) {
          setQuickReplyTarget((prev) => (prev ? { ...prev, loadingAttachments: true } : null));
          void Promise.all(
            nonInline.map(async (att) => {
              try {
                const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
                return { filename: att.filename, mimeType: att.mimeType, base64Content } as OutgoingAttachment;
              } catch {
                return null;
              }
            })
          ).then((loaded) => {
            const valid = loaded.filter((i): i is OutgoingAttachment => i !== null);
            setQuickReplyTarget((prev) =>
              prev && prev.ownerKey === msg.id && prev.mode === 'forward'
                ? { ...prev, attachments: valid, loadingAttachments: false }
                : prev
            );
          });
        }
      }
      return;
    }

    if (quickReplyTarget.localMsg) {
      const localMsg = quickReplyTarget.localMsg;
      const resolved =
        nextMode === 'forward'
          ? { to: '', cc: '' }
          : resolveLocalReplyRecipients(nextMode, localMsg);
      const nextSubject =
        nextMode === 'forward'
          ? buildForwardSubjectText(localMsg.subject)
          : buildReplySubjectText(localMsg.subject);
      setQuickReplyTarget((prev) =>
        prev
          ? {
              ...prev,
              mode: nextMode,
              to: resolved.to,
              cc: resolved.cc,
              showCc: nextMode === 'replyAll' && Boolean(resolved.cc),
              subject: nextSubject,
            }
          : null
      );
    }
  };

  const handleAttachFilesToQuickReply = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: OutgoingAttachment[] = [];
    for (const file of Array.from(files)) {
      try {
        const base64Content = await blobToBase64String(file);
        added.push({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Content,
        });
      } catch {
        onNotify(`Impossibile leggere l'allegato "${file.name}".`, 'error');
      }
    }
    if (added.length > 0) {
      setQuickReplyTarget((prev) =>
        prev ? { ...prev, attachments: [...prev.attachments, ...added] } : null
      );
    }
  };

  const handleOpenQuickReplyInFullCompose = async () => {
    if (!quickReplyTarget) return;
    const current = quickReplyTarget;
    setQuickReplyTarget(null);

    if (current.gmailMsg) {
      const msg = current.gmailMsg;
      let cidMap = cidMapsByMsgId[msg.id] || {};
      if (msg.htmlBody && /\bcid:/i.test(msg.htmlBody) && Object.keys(cidMap).length === 0) {
        cidMap = await resolveMissingCidImages(token, msg).catch(() => ({}));
      }
      const quotedHtml = buildQuotedBlockHtml(msg, cidMap, current.mode === 'forward');
      onOpenCompose({
        mode: current.mode,
        to: current.to,
        cc: current.cc,
        subject: current.subject,
        quotedHtml,
        initialBodyText: current.text,
        initialAttachments: current.attachments.length > 0 ? current.attachments : undefined,
        ...(current.mode !== 'forward'
          ? {
              threadId: msg.threadId,
              inReplyTo: msg.messageIdHeader,
              references: [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' '),
            }
          : {}),
      });
      return;
    }

    if (current.localMsg) {
      const quotedHtml = buildLocalQuotedBlockHtml(current.localMsg, current.mode === 'forward');
      onOpenCompose({
        mode: current.mode,
        to: current.to,
        cc: current.cc,
        subject: current.subject,
        quotedHtml,
        initialBodyText: current.text,
        initialAttachments: current.attachments.length > 0 ? current.attachments : undefined,
      });
    }
  };

  const handleSendQuickReply = async () => {
    if (!quickReplyTarget || sendingQuickReply) return;
    const toClean = quickReplyTarget.to.trim();
    if (!toClean) {
      onNotify('Inserisci almeno un destinatario nel campo A.', 'error');
      return;
    }
    const text = quickReplyTarget.text.trim();
    if (!text && quickReplyTarget.attachments.length === 0) {
      onNotify('Scrivi un testo o aggiungi un allegato prima di inviare.', 'error');
      return;
    }

    setSendingQuickReply(true);
    try {
      const bodyParagraphs = text
        ? text
            .split(/\n{2,}/)
            .map((p) => `<p>${escapeHtmlText(p).replace(/\n/g, '<br>')}</p>`)
            .join('')
        : '<p><br></p>';
      const sigHtml =
        shouldIncludeSignature(signaturePlacement, quickReplyTarget.mode) &&
        signature &&
        signature.trim()
          ? `<br><div style="color:#475569;font-size:13px;border-top:1px solid #e2e8f0;padding-top:8px;">${
              /<[a-z][\s\S]*>/i.test(signature)
                ? signature
                : escapeHtmlText(signature).replace(/\n/g, '<br>')
            }</div>`
          : '';

      let quoteBlock = '';
      if (quickReplyTarget.includeQuoted) {
        if (quickReplyTarget.gmailMsg) {
          const gMsg = quickReplyTarget.gmailMsg;
          let cidMap = cidMapsByMsgId[gMsg.id] || {};
          if (gMsg.htmlBody && /\bcid:/i.test(gMsg.htmlBody) && Object.keys(cidMap).length === 0) {
            cidMap = await resolveMissingCidImages(token, gMsg).catch(() => ({}));
          }
          quoteBlock = `<br><br>${buildQuotedBlockHtml(
            gMsg,
            cidMap,
            quickReplyTarget.mode === 'forward'
          )}`;
        } else if (quickReplyTarget.localMsg) {
          quoteBlock = `<br><br>${buildLocalQuotedBlockHtml(
            quickReplyTarget.localMsg,
            quickReplyTarget.mode === 'forward'
          )}`;
        }
      }

      const gMsg = quickReplyTarget.gmailMsg;
      const isReplyInThread = Boolean(gMsg) && quickReplyTarget.mode !== 'forward';
      const preferredQuickSender = isReplyInThread && gMsg
        ? resolvePreferredReplySender({
            fromEmail: gMsg.fromEmail,
            to: gMsg.to,
            cc: gMsg.cc,
            bcc: gMsg.bcc,
            isSentBySelf:
              Boolean(gMsg.fromEmail && isSelfEmailAddress(gMsg.fromEmail, selfEmailSet)) ||
              (gMsg.labelIds || []).includes('SENT'),
            senderOptions,
            userEmail,
            userName,
          })
        : null;
      const primaryNorm = normalizeRawEmail(userEmail);
      const useQuickExplicitFrom = Boolean(
        preferredQuickSender && preferredQuickSender.email !== primaryNorm
      );

      await sendEmail(token, {
        ...(useQuickExplicitFrom && preferredQuickSender
          ? {
              from: preferredQuickSender.email,
              fromName: preferredQuickSender.displayName || undefined,
            }
          : {}),
        to: toClean,
        cc: quickReplyTarget.cc.trim() || undefined,
        subject: quickReplyTarget.subject.trim() || '(Nessun oggetto)',
        htmlBody: `${bodyParagraphs}${sigHtml}${quoteBlock}`,
        attachments:
          quickReplyTarget.attachments.length > 0 ? quickReplyTarget.attachments : undefined,
        ...(isReplyInThread && gMsg
          ? {
              threadId: gMsg.threadId,
              inReplyTo: gMsg.messageIdHeader,
              references: [gMsg.referencesHeader, gMsg.messageIdHeader].filter(Boolean).join(' '),
            }
          : {}),
        dispositionNotificationTo:
          quickReplyTarget.requestReadReceipt && userEmail.trim()
            ? (useQuickExplicitFrom && preferredQuickSender
                ? preferredQuickSender.email
                : userEmail.trim())
            : undefined,
      });

      const sentMode = quickReplyTarget.mode;
      const threadIdToRefresh = gMsg?.threadId;
      setQuickReplyTarget(null);
      onNotify(
        sentMode === 'forward'
          ? 'Email inoltrata tramite Google Workspace.'
          : 'Risposta inviata tramite Google Workspace.',
        'success'
      );
      onWorkspaceMutated?.();

      if (threadIdToRefresh) {
        const updated = await getThread(token, threadIdToRefresh).catch(() => null);
        if (updated) {
          threadCacheRef.current.set(itemCacheKey(updated.id), updated);
          if (mailConversationView) {
            void setCachedThread(userEmail || 'default', updated);
          }
          upsertThreadSummaryInList(updated);
          if (selectedThreadIdRef.current === updated.id) applyLoadedThread(updated);
          if (readerModalThreadRef.current?.id === updated.id) {
            readerModalThreadRef.current = updated;
            setReaderModalThread((prev) => (prev && prev.id === updated.id ? updated : prev));
          }
          if (detachedPopupThreadRef.current?.id === updated.id) {
            detachedPopupThreadRef.current = updated;
            setDetachedPopupThread((prev) => (prev && prev.id === updated.id ? updated : prev));
          }
        }
        void syncActiveFolderSilentlyRef.current(true);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio email non riuscito.', 'error');
    } finally {
      setSendingQuickReply(false);
    }
  };

  // Dedicated inline send callback for People View reusing existing sendEmail + RFC alignment + thread cache refresh
  const handleSendPeopleInlineReply = async (
    req: PeopleReplyRequest
  ): Promise<PeopleInlineSendResult> => {
    const rawThreadId = (req.threadId || req.message.threadId || '').trim();
    const resolvedThreadId = rawThreadId.startsWith('thread:')
      ? rawThreadId.slice('thread:'.length).trim()
      : rawThreadId;

    let alignedMessage = req.message;
    const matchedThreadForReply = resolvedThreadId
      ? threadCacheRef.current.get(itemCacheKey(resolvedThreadId)) ||
        threads.find((t) => t.id === resolvedThreadId) ||
        lastLoadedInboxThreadsRef.current.find((t) => t.id === resolvedThreadId)
      : undefined;
    const matchedThreadMsgs = matchedThreadForReply?.messages?.length
      ? matchedThreadForReply.messages
      : matchedThreadForReply?.lastMessage
        ? [matchedThreadForReply.lastMessage]
        : undefined;
    if (
      resolvedThreadId &&
      req.message.threadId &&
      req.message.threadId !== resolvedThreadId &&
      matchedThreadForReply
    ) {
      const threadMsgs = matchedThreadMsgs || [];
      const latestIncomingInThread = [...threadMsgs]
        .reverse()
        .find((m) => !m.fromEmail || !isSelfEmailAddress(m.fromEmail, selfEmailSet));
      alignedMessage = latestIncomingInThread || matchedThreadForReply.lastMessage || req.message;
    }

    const resolvedRecipients = resolveReplyRecipients(
      req.mode,
      alignedMessage,
      matchedThreadMsgs
    );
    const toClean = resolvedRecipients.to.trim();
    if (!toClean) {
      const msg = 'Nessun destinatario valido per questa risposta.';
      onNotify(msg, 'error');
      return { ok: false, error: msg };
    }

    const text = req.bodyText.trim();
    if (!text) {
      return { ok: false, error: 'Scrivi un messaggio prima di inviare.' };
    }

    const ccValue =
      req.ccOverride !== undefined ? req.ccOverride.trim() : resolvedRecipients.cc;
    const bccValue = req.bccOverride?.trim() || undefined;

    try {
      const bodyParagraphs = text
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtmlText(p).replace(/\n/g, '<br>')}</p>`)
        .join('');
      const sigHtml =
        shouldIncludeSignature(signaturePlacement, req.mode) &&
        signature &&
        signature.trim()
          ? `<br><div style="color:#475569;font-size:13px;border-top:1px solid #e2e8f0;padding-top:8px;">${
              /<[a-z][\s\S]*>/i.test(signature)
                ? signature
                : escapeHtmlText(signature).replace(/\n/g, '<br>')
            }</div>`
          : '';
      let cidMap = cidMapsByMsgId[alignedMessage.id] || {};
      if (
        alignedMessage.htmlBody &&
        /\bcid:/i.test(alignedMessage.htmlBody) &&
        Object.keys(cidMap).length === 0
      ) {
        cidMap = await resolveMissingCidImages(token, alignedMessage).catch(() => ({}));
      }
      const quoteBlock = `<br><br>${buildQuotedBlockHtml(alignedMessage, cidMap, false)}`;

      const preferredPeopleSender = resolvePreferredReplySender({
        fromEmail: alignedMessage.fromEmail,
        to: alignedMessage.to,
        cc: alignedMessage.cc,
        bcc: alignedMessage.bcc,
        isSentBySelf:
          Boolean(
            alignedMessage.fromEmail && isSelfEmailAddress(alignedMessage.fromEmail, selfEmailSet)
          ) || (alignedMessage.labelIds || []).includes('SENT'),
        senderOptions,
        userEmail,
        userName,
      });
      const primaryNorm = normalizeRawEmail(userEmail);
      const usePeopleExplicitFrom = Boolean(
        preferredPeopleSender && preferredPeopleSender.email !== primaryNorm
      );

      await sendEmail(token, {
        ...(usePeopleExplicitFrom && preferredPeopleSender
          ? {
              from: preferredPeopleSender.email,
              fromName: preferredPeopleSender.displayName || undefined,
            }
          : {}),
        to: toClean,
        cc: ccValue || undefined,
        bcc: bccValue,
        subject: buildReplySubjectText(alignedMessage.subject || '(Nessun oggetto)'),
        htmlBody: `${bodyParagraphs}${sigHtml}${quoteBlock}`,
        threadId: resolvedThreadId || undefined,
        inReplyTo: alignedMessage.messageIdHeader,
        references: [alignedMessage.referencesHeader, alignedMessage.messageIdHeader]
          .filter(Boolean)
          .join(' '),
      });

      onNotify('Risposta inviata tramite Google Workspace.', 'success');
      onWorkspaceMutated?.();

      if (resolvedThreadId) {
        const updated = await getThread(token, resolvedThreadId).catch(() => null);
        if (updated) {
          threadCacheRef.current.set(itemCacheKey(updated.id), updated);
          if (mailConversationView) {
            void setCachedThread(userEmail || 'default', updated);
          }
          upsertThreadSummaryInList(updated);
          if (selectedThreadIdRef.current === updated.id) applyLoadedThread(updated);
        }
      }

      return { ok: true, threadId: resolvedThreadId || undefined };
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        return { ok: false, error: 'Sessione scaduta.' };
      }
      const errorMsg = err instanceof Error ? err.message : 'Invio email non riuscito.';
      onNotify(errorMsg, 'error');
      return { ok: false, error: errorMsg };
    }
  };

  // Dedicated read/unread toggle callback for People View reusing existing label & cache helpers
  const handleSetPeopleThreadsReadState = useCallback(
    async (
      threadIds: string[],
      markAsRead: boolean
    ): Promise<{ ok: boolean; error?: string }> => {
      const uniqueIds = Array.from(
        new Set(threadIds.map((id) => (id || '').trim()).filter(Boolean))
      );
      if (uniqueIds.length === 0) return { ok: true };

      const lookupThread = (id: string): ThreadSummary | undefined =>
        threads.find((t) => t.id === id) ||
        lastLoadedInboxThreadsRef.current.find((t) => t.id === id) ||
        threadCacheRef.current.get(itemCacheKey(id));

      const targetIds = uniqueIds.filter((id) => {
        const th = lookupThread(id);
        return th ? th.isUnread === markAsRead : true;
      });
      if (targetIds.length === 0) return { ok: true };

      // Optimistic local & counter update
      patchThreadFlagsLocally(
        targetIds,
        markAsRead
          ? { isUnread: false, removeLabelIds: ['UNREAD'] }
          : { isUnread: true, addLabelIds: ['UNREAD'] }
      );
      onOptimisticUnreadDelta?.(markAsRead ? -targetIds.length : targetIds.length);

      const results = await Promise.allSettled(
        targetIds.map((id) =>
          mutateItemLabels(
            id,
            markAsRead ? [] : ['UNREAD'],
            markAsRead ? ['UNREAD'] : []
          )
        )
      );

      const failedIds: string[] = [];
      let authExpired = false;
      let firstError: string | undefined;

      results.forEach((res, idx) => {
        if (res.status === 'rejected') {
          failedIds.push(targetIds[idx]);
          if (res.reason instanceof WorkspaceAuthError) {
            authExpired = true;
          } else if (!firstError) {
            firstError =
              res.reason instanceof Error
                ? res.reason.message
                : 'Aggiornamento stato lettura non riuscito.';
          }
        }
      });

      if (failedIds.length > 0) {
        // Rollback only failed items
        patchThreadFlagsLocally(
          failedIds,
          markAsRead
            ? { isUnread: true, addLabelIds: ['UNREAD'] }
            : { isUnread: false, removeLabelIds: ['UNREAD'] }
        );
        onOptimisticUnreadDelta?.(markAsRead ? failedIds.length : -failedIds.length);
      }

      if (failedIds.length < targetIds.length) {
        onThreadMarkedRead?.();
      }

      if (authExpired) {
        onAuthExpired();
        return { ok: false, error: 'Sessione scaduta.' };
      }

      if (failedIds.length > 0) {
        const msg =
          firstError || 'Impossibile aggiornare lo stato di lettura di alcuni messaggi.';
        onNotify(msg, 'error');
        return { ok: false, error: msg };
      }

      return { ok: true };
    },
    [
      threads,
      itemCacheKey,
      patchThreadFlagsLocally,
      mutateItemLabels,
      onOptimisticUnreadDelta,
      onThreadMarkedRead,
      onAuthExpired,
      onNotify,
    ]
  );

  const renderInlineReplyComposer = (ownerKey: string) => {
    if (!inlineComposeTarget || inlineComposeTarget.ownerKey !== ownerKey) return null;

    const composeMode = inlineComposeTarget.initial.mode;
    const briefingKey = `${inlineComposeTarget.threadId || ownerKey}:${inlineComposeTarget.nonce}`;
    const showBriefing =
      (composeMode === 'reply' || composeMode === 'replyAll') &&
      !dismissedBriefings[briefingKey] &&
      Boolean(activeThread);
    const briefing = showBriefing && activeThread
      ? buildPreReplyBriefing(
          activeThread,
          contactByEmail,
          lifecycleByThreadId.get(activeThread.id),
          projectsByThreadId.get(activeThread.id) || [],
          userEmail
        )
      : null;

    return (
      <div data-zeno-inline-compose={ownerKey} className="mb-4 space-y-2.5">
        {briefing && (
          <div className="rounded-xl border border-sky-200 bg-sky-50/85 px-3.5 py-2.5 text-xs dark:border-sky-800/70 dark:bg-sky-950/35">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100">
                <Briefcase className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>Briefing pre-risposta</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDismissedBriefings((prev) => ({ ...prev, [briefingKey]: true }))
                }
                className="rounded p-0.5 text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Chiudi briefing pre-risposta"
                aria-label="Chiudi briefing pre-risposta"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {briefing.linkedCases.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {briefing.linkedCases.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenLifecycleCase?.(c.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors hover:opacity-90 ${
                      c.isClosed
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                        : 'border-sky-300 bg-white text-[#0F6CBD] dark:border-sky-700 dark:bg-slate-900 dark:text-[#479EF5]'
                    }`}
                    title={`Apri ${c.isProject ? 'progetto' : 'ciclo'}: ${c.title}`}
                  >
                    <FolderKanban className="h-3 w-3 shrink-0" />
                    <span className="max-w-[200px] truncate">{c.title}</span>
                    {c.projectRef && (
                      <span className="font-mono text-[10px] opacity-85">{c.projectRef}</span>
                    )}
                    <span className="text-[10px] font-medium opacity-85">· {c.stageLabel}</span>
                  </button>
                ))}
              </div>
            )}

            {briefing.contactRefs.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-700 dark:text-slate-200">
                <span className="font-semibold text-slate-800 dark:text-slate-100">Contatti:</span>
                {briefing.contactRefs.map((ref) => (
                  <span key={ref.email} className="inline-flex flex-wrap items-center gap-1">
                    <span className="font-medium text-slate-900 dark:text-white">{ref.name}</span>
                    <span className="text-slate-600 dark:text-slate-300">&lt;{ref.email}&gt;</span>
                    {ref.company && (
                      <span className="text-slate-600 dark:text-slate-300">· {ref.company}</span>
                    )}
                    {ref.phone && (
                      <span className="font-mono text-[10px] text-slate-700 dark:text-slate-200">
                        · {ref.phone}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}

            {briefing.lastMessages.length > 0 && (
              <div className="mt-2 space-y-1 border-t border-sky-200/80 pt-2 dark:border-sky-800/60">
                {briefing.lastMessages.map((lm) => (
                  <div
                    key={lm.id}
                    className="flex flex-wrap items-baseline gap-x-1.5 text-[11px] leading-snug text-slate-700 dark:text-slate-200"
                  >
                    <span className="font-semibold text-slate-900 dark:text-white">{lm.sender}</span>
                    <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300">
                      ({lm.dateLabel}):
                    </span>
                    <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-200">
                      {lm.excerpt}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <ComposeModal
          key={`${inlineComposeTarget.ownerKey}:${inlineComposeTarget.initial.mode}:${inlineComposeTarget.nonce}`}
          open={true}
          inline={true}
          isMobile={isMobile}
          initial={inlineComposeTarget.initial}
          token={token}
          userEmail={userEmail}
          userName={userName}
          senderOptions={senderOptions}
          signature={signature}
          signaturePlacement={signaturePlacement}
          contacts={contacts}
          onPopOut={(transferred) => {
            setInlineComposeTarget(null);
            onOpenCompose(transferred);
          }}
          onClose={() => setInlineComposeTarget(null)}
          onSent={() => {
            const tid = inlineComposeTarget.threadId;
            setInlineComposeTarget(null);
            invalidateTargetFolderCaches('SENT');
            invalidateTargetFolderCaches('DRAFT');
            onWorkspaceMutated?.();
            if (tid) {
              void getThread(token, tid)
                .then((updated) => {
                  if (!updated) return;
                  threadCacheRef.current.set(itemCacheKey(updated.id), updated);
                  if (mailConversationView) void setCachedThread(userEmail || 'default', updated);
                  upsertThreadSummaryInList(updated);
                  if (selectedThreadIdRef.current === updated.id) applyLoadedThread(updated);
                })
                .catch(() => {});
            }
            void syncActiveFolderSilentlyRef.current(true);
          }}
          onDraftChanged={() => invalidateTargetFolderCaches('DRAFT')}
          onScheduled={() => onScheduledChanged?.()}
          onFollowUpChanged={() => onFollowUpsChanged?.()}
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      </div>
    );
  };

  const handleEditDraft = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    if (
      inlineComposeTarget?.ownerKey === msg.id &&
      inlineComposeTarget.initial.mode === 'draft'
    ) {
      setExpandedMessages((prev) => (prev[msg.id] ? prev : { ...prev, [msg.id]: true }));
      scrollInlineComposerIntoView(msg.id);
      return;
    }

    setExpandedMessages((prev) => (prev[msg.id] ? prev : { ...prev, [msg.id]: true }));
    setQuickReplyTarget(null);
    setDraftActionKey(`${msg.id}:edit`);
    try {
      const [draftId, cidMap] = await Promise.all([
        findDraftIdByMessageId(token, msg.id, msg.threadId).catch((err) => {
          if (err instanceof WorkspaceAuthError) throw err;
          return null;
        }),
        resolveMissingCidImages(token, msg).catch(() => cidMapsByMsgId[msg.id] || {}),
      ]);

      const nonInlineAttachments = msg.attachments.filter(
        (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
      );
      const initialAttachments: OutgoingAttachment[] = [];
      for (const att of nonInlineAttachments) {
        try {
          const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
          initialAttachments.push({
            filename: att.filename,
            mimeType: att.mimeType,
            base64Content,
          });
        } catch {
          // skip unreadable attachment rather than blocking draft editing
        }
      }

      const bodyHtml = msg.htmlBody
        ? replaceCidUrlsInHtml(msg.htmlBody, cidMap, false)
        : msg.textBody
        ? `<p>${escapeHtmlText(msg.textBody).replace(/\n/g, '<br>')}</p>`
        : '<p><br></p>';

      const draftSender = findMatchingSenderOption(msg.fromEmail, senderOptions);
      const nonce = ++inlineComposeNonceRef.current;
      setInlineComposeTarget({
        ownerKey: msg.id,
        threadId: msg.threadId,
        nonce,
        initial: {
          mode: 'draft',
          draftId: draftId || undefined,
          fromEmail: draftSender?.email,
          fromName: draftSender?.displayName,
          to: msg.to || '',
          cc: msg.cc || '',
          bcc: msg.bcc || '',
          subject: msg.subject === '(Nessun oggetto)' ? '' : msg.subject,
          initialBodyHtml: bodyHtml,
          preserveBodyHtml: true,
          initialBodyText: msg.textBody || '',
          threadId: msg.threadId,
          inReplyTo: msg.messageIdHeader,
          references: msg.referencesHeader,
          initialAttachments,
        },
      });
      scrollInlineComposerIntoView(msg.id);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile aprire la bozza per la modifica.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const handleSendDraftNow = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    if (!msg.to || !msg.to.trim()) {
      onNotify('Aggiungi almeno un destinatario prima di inviare la bozza.', 'error');
      void handleEditDraft(msg);
      return;
    }

    setDraftActionKey(`${msg.id}:send`);
    const rollback =
      activeFolder === 'DRAFT' ? applyOptimisticRemoveThreads([msg.threadId]) : null;
    try {
      const draftId = await findDraftIdByMessageId(token, msg.id, msg.threadId);
      if (draftId) {
        await sendDraft(token, draftId);
      } else {
        const cidMap = await resolveMissingCidImages(token, msg).catch(
          () => cidMapsByMsgId[msg.id] || {}
        );
        const htmlBody = msg.htmlBody
          ? replaceCidUrlsInHtml(msg.htmlBody, cidMap, false)
          : `<pre>${escapeHtmlText(msg.textBody || msg.snippet || '')}</pre>`;
        const nonInline = msg.attachments.filter(
          (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
        );
        const attachments: OutgoingAttachment[] = [];
        for (const att of nonInline) {
          const base64Content = await downloadAttachmentStandardBase64(token, msg.id, att);
          attachments.push({
            filename: att.filename,
            mimeType: att.mimeType,
            base64Content,
          });
        }
        await sendEmail(token, {
          to: msg.to,
          cc: msg.cc,
          bcc: msg.bcc,
          subject: msg.subject,
          htmlBody,
          threadId: msg.threadId,
          inReplyTo: msg.messageIdHeader,
          references: msg.referencesHeader,
          attachments,
        });
        await trashThread(token, msg.threadId).catch(() => {});
      }
      folderCacheRef.current.clear();
      threadCacheRef.current.delete(msg.threadId);
      invalidateTargetFolderCaches('DRAFT');
      invalidateTargetFolderCaches('SENT');
      onNotify(`Bozza inviata a ${msg.to}.`, 'success');
      await refreshAll();
    } catch (err) {
      rollback?.();
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Invio bozza non riuscito.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const handleDeleteDraftNow = async (msg: ParsedMessage) => {
    if (draftActionKey) return;
    setDraftActionKey(`${msg.id}:delete`);
    const rollback =
      activeFolder === 'DRAFT' ? applyOptimisticRemoveThreads([msg.threadId]) : null;
    try {
      const draftId = await findDraftIdByMessageId(token, msg.id, msg.threadId);
      if (draftId) {
        await deleteDraft(token, draftId);
      } else {
        await trashThread(token, msg.threadId);
      }
      folderCacheRef.current.clear();
      threadCacheRef.current.delete(msg.threadId);
      invalidateTargetFolderCaches('DRAFT');
      onNotify('Bozza eliminata.', 'success');
    } catch (err) {
      rollback?.();
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile eliminare la bozza.', 'error');
    } finally {
      setDraftActionKey(null);
    }
  };

  const serializeThreadForGemini = (thread: ThreadSummary): string => {
    const sorted = [...thread.messages].sort((a, b) => a.internalDate - b.internalDate);
    return sorted
      .map((m, idx) => {
        const plain =
          m.textBody?.trim() ||
          (m.htmlBody ? m.htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '') ||
          m.snippet;
        return `[Messaggio ${idx + 1}] Da: ${m.fromName} <${m.fromEmail}> | Data: ${new Date(
          m.internalDate
        ).toLocaleString('it-IT')}\nOggetto: ${m.subject}\n${plain.slice(0, 3500)}`;
      })
      .join('\n\n---\n\n');
  };

  useEffect(() => {
    if (!onActiveThreadContextChange) return;
    if (!activeThread) {
      onActiveThreadContextChange(null);
      return;
    }
    onActiveThreadContextChange({
      subject: activeThread.lastMessage.subject,
      summaryText: serializeThreadForGemini(activeThread).slice(0, 10_000),
    });
  }, [activeThread, onActiveThreadContextChange]);

  const loadZenoRecapForThread = useCallback(
    async (targetThread: ThreadSummary, forceRefresh = false) => {
      if (!targetThread || !token) return;
      const reqSeq = ++zenoRecapSeqRef.current;

      if (!forceRefresh) {
        const cached = getCachedZenoRecap(targetThread, userEmail, contacts);
        if (cached) {
          setZenoRecapData(cached);
          setZenoRecapError(null);
          setZenoRecapLoading(false);
          return;
        }
      }

      setZenoRecapLoading(true);
      setZenoRecapError(null);
      if (!forceRefresh) {
        setZenoRecapData(null);
      }

      try {
        const recap = await generateZenoRelationshipRecap({
          token,
          userEmail,
          thread: targetThread,
          contacts,
          lifecycles,
          followUps: followUpItems,
          forceRefresh,
        });
        if (zenoRecapSeqRef.current !== reqSeq) return;
        setZenoRecapData(recap);
      } catch (err) {
        if (zenoRecapSeqRef.current !== reqSeq) return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossibile generare il recap della relazione.';
        if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
          onAuthExpired();
        } else {
          setZenoRecapError(msg);
        }
      } finally {
        if (zenoRecapSeqRef.current === reqSeq) {
          setZenoRecapLoading(false);
        }
      }
    },
    [token, userEmail, contacts, lifecycles, followUpItems, onAuthExpired]
  );

  const handleToggleZenoRecap = useCallback(
    async (targetThread: ThreadSummary | null = activeThread) => {
      if (!targetThread) return;
      if (zenoRecapOpen) {
        zenoRecapSeqRef.current += 1;
        setZenoRecapOpen(false);
        setZenoRecapLoading(false);
        return;
      }
      setZenoRecapOpen(true);
      await loadZenoRecapForThread(targetThread, false);
    },
    [activeThread, zenoRecapOpen, loadZenoRecapForThread]
  );

  const currentRecapReaderThread =
    detachedPopupThread || readerModalThread || activeThread || null;

  useEffect(() => {
    if (!zenoRecapOpen || !currentRecapReaderThread) return;
    void loadZenoRecapForThread(currentRecapReaderThread, false);
  }, [zenoRecapOpen, currentRecapReaderThread?.id, loadZenoRecapForThread]);

  const handleOpenThreadFromRecap = useCallback(
    async (threadId: string) => {
      if (!threadId || !token) return;
      if (readerModalThread) closeReaderModal();
      if (detachedPopupThread) closeDetachedPopup();

      const existing = threads.find((t) => t.id === threadId);
      if (existing) {
        void handleSelectThread(existing);
        return;
      }

      autoReadCancelledRef.current = null;
      setOpenedMsgEmail(null);
      setSelectedThreadId(threadId);
      selectedThreadIdRef.current = threadId;
      setThreadSummary(null);
      setLoadingThread(true);
      try {
        const full = await getThread(token, threadId);
        if (selectedThreadIdRef.current !== threadId) return;
        threadCacheRef.current.set(itemCacheKey(threadId), full);
        if (mailConversationView) {
          void setCachedThread(userEmail || 'default', full);
        }
        applyLoadedThread(full);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else {
          onNotify('Impossibile aprire la conversazione selezionata.', 'error');
        }
      } finally {
        if (selectedThreadIdRef.current === threadId) {
          setLoadingThread(false);
        }
      }
    },
    [
      token,
      readerModalThread,
      detachedPopupThread,
      threads,
      closeReaderModal,
      closeDetachedPopup,
      itemCacheKey,
      mailConversationView,
      userEmail,
      applyLoadedThread,
      onAuthExpired,
      onNotify,
    ]
  );

  const handleSummarizeWithGemini = async (targetThread: ThreadSummary | null = activeThread) => {
    if (!targetThread || summarizingThread) return;
    setSummarizingThread(true);
    try {
      const serialized = serializeThreadForGemini(targetThread);
      const text = await askGeminiAssist(token, {
        task: 'summarize_thread',
        prompt: '',
        context: serialized,
      });
      setThreadSummary(text.trim() || 'Nessun riepilogo disponibile.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile riassumere la conversazione.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setSummarizingThread(false);
    }
  };

  const handleGeminiReplyDraft = async (targetThread: ThreadSummary | null = activeThread) => {
    if (!targetThread || draftingGeminiReply) return;
    setDraftingGeminiReply(true);
    try {
      const serialized = serializeThreadForGemini(targetThread);
      const draft = await askGeminiAssist(token, {
        task: 'draft_email',
        prompt:
          'Prepara una risposta professionale, chiara e cortese indirizzata al mittente dell’ultimo messaggio della conversazione.',
        tone: 'Formale',
        context: serialized,
      });
      buildReplyCompose('reply', targetThread.lastMessage, draft.trim());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile generare la bozza.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setDraftingGeminiReply(false);
    }
  };

  const handleExtractEventWithGemini = async (targetThread: ThreadSummary | null = activeThread) => {
    if (!targetThread || extractingEvent) return;
    setExtractingEvent(true);
    try {
      const serialized = serializeThreadForGemini(targetThread);
      const extracted = await extractCalendarEventFromEmail(token, serialized);
      const attendeesSet = Array.from(
        new Set(
          [...(extracted.attendees || []), targetThread.lastMessage.fromEmail].filter(
            (e) => e && e.includes('@') && e.toLowerCase() !== userEmail.toLowerCase()
          )
        )
      );
      onScheduleFromEmail(
        extracted.summary || targetThread.lastMessage.subject,
        extracted.description || `Rif. email: ${targetThread.lastMessage.subject}`,
        attendeesSet.join(', '),
        {
          startDateTime: extracted.startDateTime || undefined,
          endDateTime: extracted.endDateTime || undefined,
          location: extracted.location || undefined,
        }
      );
      onNotify('Evento estratto con Zeno tools e precompilato in Calendar.', 'success');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Impossibile estrarre un evento da questa email.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setExtractingEvent(false);
    }
  };

  const handleDetectAddressesWithGemini = async (targetThread: ThreadSummary) => {
    if (detectingLocThreadId) return;
    setDetectingLocThreadId(targetThread.id);
    try {
      const serialized = serializeThreadForGemini(targetThread);
      const found = await extractAddressesWithGemini(token, serialized);
      setGeminiLocationsByThread((prev) => ({
        ...prev,
        [targetThread.id]: found,
      }));
      if (found.length === 0) {
        onNotify('Nessun indirizzo fisico, hotel o sede rilevato in questa email.', 'success');
      } else {
        onNotify(`Rilevat${found.length === 1 ? 'o 1 indirizzo' : `i ${found.length} indirizzi`} con Zeno tools.`, 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile estrarre indirizzi con Zeno tools.', 'error');
    } finally {
      setDetectingLocThreadId(null);
    }
  };

  const handleAddPinnedGroup = () => {
    const clean = newGroupEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      onNotify('Inserisci un indirizzo email di gruppo valido (es. team@azienda.it).', 'error');
      return;
    }
    if (!pinnedGroupEmails.includes(clean)) {
      onChangePinnedGroupEmails([...pinnedGroupEmails, clean]);
    }
    setActiveFolder(`${GROUP_PREFIX}${clean}`);
    setNewGroupEmail('');
    setShowAddGroupInput(false);
  };

  const activeMessage = activeThread?.lastMessage || null;
  const orderedMessages = useMemo(() => {
    if (!activeThread) return [];
    const copy =
      activeThread.messages.length > 0
        ? [...activeThread.messages]
        : activeThread.lastMessage
        ? [activeThread.lastMessage]
        : [];
    copy.sort((a, b) =>
      conversationOrder === 'newest-first'
        ? b.internalDate - a.internalDate
        : a.internalDate - b.internalDate
    );
    return copy;
  }, [activeThread, conversationOrder]);

  // Smoothly jump straight to the newest unread message when opening a conversation
  useEffect(() => {
    if (!activeThread || pendingScrollThreadRef.current !== activeThread.id) return;
    if (orderedMessages.length === 0) return;

    const firstUnreadMsg =
      [...orderedMessages]
        .sort((a, b) => b.internalDate - a.internalDate)
        .find((m) => m.isUnread || highlightedUnreadMsgIds.includes(m.id)) || null;

    pendingScrollThreadRef.current = null;
    window.requestAnimationFrame(() => {
      resetHorizontalScrollLeak();
      const pane = readingPaneRef.current;
      if (!pane) return;
      if (pane.scrollLeft !== 0) pane.scrollLeft = 0;
      if (firstUnreadMsg) {
        const el = messageCardRefs.current.get(firstUnreadMsg.id);
        if (el && pane.contains(el)) {
          const paneRect = pane.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const targetTop = Math.max(0, pane.scrollTop + (elRect.top - paneRect.top) - 16);
          pane.scrollTo({ top: targetTop, behavior: 'smooth' });
          return;
        }
      }
      pane.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [activeThread, orderedMessages, highlightedUnreadMsgIds, resetHorizontalScrollLeak]);

  const resolvePresence = (email?: string): ZenoPresenceStatus | undefined => {
    if (!email || !presenceByEmail) return undefined;
    const key = normalizeEmailKey(email);
    return key ? presenceByEmail[key] : undefined;
  };

  useEffect(() => {
    if (!onDiscoverPresenceEmails) return;
    const candidates: string[] = [];
    if (activeThread) {
      for (const m of activeThread.messages) {
        if (m.fromEmail) candidates.push(m.fromEmail);
      }
    }
    if (openedMsgEmail?.senderEmail) {
      candidates.push(openedMsgEmail.senderEmail);
    }
    if (candidates.length > 0) {
      onDiscoverPresenceEmails(candidates);
    }
  }, [activeThread, openedMsgEmail, onDiscoverPresenceEmails]);

  const runPrintDoc = async (docData: PrintableEmailDocument) => {
    try {
      await printEmailDocument(docData);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile avviare la stampa.',
        'error'
      );
    }
  };

  const runPdfExport = async (key: string, docData: PrintableEmailDocument) => {
    if (exportingPdfKey) return;
    setExportingPdfKey(key);
    try {
      const savedName = await exportEmailToPdf(
        docData,
        sanitizePdfFilename(docData.threadSubject)
      );
      onNotify(`PDF esportato: ${savedName}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile generare il file PDF.',
        'error'
      );
    } finally {
      setExportingPdfKey(null);
    }
  };

  const buildLocalPrintableDoc = (local: ParsedMsgEmail): PrintableEmailDocument => ({
    threadSubject: local.subject,
    messages: [
      {
        subject: local.subject,
        fromName: local.senderName,
        fromEmail: local.senderEmail,
        to: local.displayTo,
        dateMs: local.deliveryTime,
        htmlBody: local.bodyHtml ? sanitizeEmailHtmlWithImages(local.bodyHtml) : '',
        textBody: local.bodyText,
        attachments: local.attachments.map((att) => ({ filename: att.filename })),
      },
    ],
  });

  const activeAnyUnread =
    checkedIds.length > 0
      ? threads.some((t) => checkedIds.includes(t.id) && t.isUnread)
      : activeThread?.isUnread ?? false;

  const shortcutsActionRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutsActionRef.current = (e: KeyboardEvent) => {
    if (!isActive || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName || '';
    const isTyping =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(target?.isContentEditable) ||
      Boolean(target?.closest?.('[contenteditable="true"]'));
    const isInsideInlineComposeOrDialog =
      Boolean(inlineComposeTargetRef.current) ||
      Boolean(target?.closest?.('[data-zeno-inline-compose], [role="dialog"]'));

    if (e.key === 'Escape') {
      if (contextMenu) {
        e.preventDefault();
        setContextMenu(null);
      } else if (readerModalThreadRef.current) {
        e.preventDefault();
        closeReaderModal();
      } else if (detachedPopupThreadRef.current) {
        e.preventDefault();
        closeDetachedPopup();
      } else if (shortcutsHelpOpen) {
        e.preventDefault();
        setShortcutsHelpOpen(false);
      }
      return;
    }

    if (isTyping || isInsideInlineComposeOrDialog || e.metaKey || e.ctrlKey || e.altKey) return;
    if (previewState !== null) return;

    const key = e.key.toLowerCase();

    if (e.key === '?') {
      e.preventDefault();
      setShortcutsHelpOpen((v) => !v);
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      const input = document.querySelector<HTMLInputElement>('header input[type="text"]');
      input?.focus();
      input?.select();
      return;
    }
    if (key === 'n' || key === 'c') {
      e.preventDefault();
      onOpenCompose({ mode: 'new', to: '', subject: '' });
      return;
    }
    if (
      activeFolder === SCHEDULED_FOLDER_ID ||
      activeFolder === SNOOZED_FOLDER_ID ||
      activeFolder === FOLLOWUP_FOLDER_ID ||
      activeFolder === COLLAB_DRAFTS_FOLDER_ID
    )
      return;

    if (key === 'j' || e.key === 'ArrowDown') {
      if (visibleThreads.length === 0) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === selectedThreadId);
      const nextIdx = idx < 0 ? 0 : Math.min(visibleThreads.length - 1, idx + 1);
      void handleSelectThread(visibleThreads[nextIdx]);
      return;
    }
    if (key === 'k' || e.key === 'ArrowUp') {
      if (visibleThreads.length === 0) return;
      e.preventDefault();
      const idx = visibleThreads.findIndex((t) => t.id === selectedThreadId);
      const prevIdx = idx <= 0 ? 0 : idx - 1;
      void handleSelectThread(visibleThreads[prevIdx]);
      return;
    }
    if (key === 'r' && activeMessage) {
      e.preventDefault();
      void openInlineMessageAction('reply', activeMessage);
      return;
    }
    if (key === 'a' && activeMessage) {
      e.preventDefault();
      void openInlineMessageAction('replyAll', activeMessage);
      return;
    }
    if (key === 'f' && activeMessage) {
      e.preventDefault();
      void openInlineMessageAction('forward', activeMessage);
      return;
    }
    if (key === 'e' && targetThreadIds.length > 0) {
      e.preventDefault();
      requestArchive(targetThreadIds);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && targetThreadIds.length > 0) {
      e.preventDefault();
      requestTrash(targetThreadIds);
      return;
    }
    if (key === 'u' && targetThreadIds.length > 0) {
      e.preventDefault();
      requestToggleRead(targetThreadIds, activeAnyUnread);
      return;
    }
    if (key === 's' && activeThread) {
      e.preventDefault();
      requestToggleStar(activeThread);
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => shortcutsActionRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const detachedDragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isDraggingDetached) return;
    const onMove = (ev: MouseEvent) => {
      const w = Math.min(820, window.innerWidth - 32);
      const nextX = Math.max(8, Math.min(window.innerWidth - w - 8, ev.clientX - detachedDragOffsetRef.current.dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - 120, ev.clientY - detachedDragOffsetRef.current.dy));
      setDetachedPos({ x: nextX, y: nextY });
    };
    const onUp = () => {
      setIsDraggingDetached(false);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingDetached]);

  useEffect(() => {
    if (!contextMenu) return;
    const closeMenu = (ev: MouseEvent) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(ev.target as Node)) return;
      setContextMenu(null);
    };
    const closeOnScroll = () => setContextMenu(null);
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('blur', closeOnScroll);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('blur', closeOnScroll);
    };
  }, [contextMenu]);

  const [unknownContactActionTarget, setUnknownContactActionTarget] = useState<{
    email: string;
    displayName: string;
    proposal: DetectedContactProposal;
  } | null>(null);

  const [driveMenuAttKey, setDriveMenuAttKey] = useState<string | null>(null);
  const [driveAttFeedback, setDriveAttFeedback] = useState<
    Record<
      string,
      {
        busy?: boolean;
        error?: string;
        driveFile?: { name: string; webViewLink?: string; label: string };
      }
    >
  >({});

  useEffect(() => {
    if (!driveMenuAttKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDriveMenuAttKey(null);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-drive-choice-popover="1"]')) return;
      setDriveMenuAttKey(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [driveMenuAttKey]);

  const handleSaveOfficeAttachmentToDrive = async (
    messageId: string,
    att: EmailAttachment,
    convertToGoogle: boolean
  ) => {
    const attKey = `${messageId}:${att.attachmentId}`;
    const convTarget = convertToGoogle
      ? getOfficeGoogleConversionTarget(att.filename, att.mimeType)
      : null;
    setDriveMenuAttKey(null);
    setDriveAttFeedback((prev) => ({
      ...prev,
      [attKey]: { busy: true, error: undefined, driveFile: undefined },
    }));
    try {
      const blob = await downloadAttachment(token, messageId, att);
      const uploaded = await uploadFileToDrive(
        token,
        att.filename,
        att.mimeType,
        blob,
        undefined,
        convTarget
          ? { targetMimeType: convTarget.mimeType, stripExtensionOnConvert: true }
          : undefined
      );
      const label = convTarget ? `Convertito in ${convTarget.label}` : 'Salvato su Drive';
      setDriveAttFeedback((prev) => ({
        ...prev,
        [attKey]: {
          busy: false,
          error: undefined,
          driveFile: {
            name: uploaded.name || att.filename,
            webViewLink: uploaded.webViewLink,
            label,
          },
        },
      }));
      onNotify(
        convTarget
          ? `"${att.filename}" salvato e convertito in ${convTarget.label}.`
          : `"${att.filename}" salvato su Google Drive in formato originale.`,
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setDriveAttFeedback((prev) => ({
          ...prev,
          [attKey]: { busy: false },
        }));
        onAuthExpired();
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Salvataggio su Google Drive non riuscito.';
      setDriveAttFeedback((prev) => ({
        ...prev,
        [attKey]: { busy: false, error: message },
      }));
      onNotify(message, 'error');
    }
  };

  const toPrintableMsgForReader = (msg: ParsedMessage) => ({
    subject: msg.subject,
    fromName: msg.fromName,
    fromEmail: msg.fromEmail,
    to: msg.to,
    cc: msg.cc,
    dateMs: msg.internalDate,
    htmlBody: msg.htmlBody
      ? sanitizeEmailHtmlWithImages(msg.htmlBody, cidMapsByMsgId[msg.id] || {})
      : '',
    textBody: msg.textBody || msg.snippet,
    attachments: msg.attachments
      .filter((att) => !isAttachmentReferencedInline(att, msg.htmlBody))
      .map((att) => ({ filename: att.filename, size: att.size })),
  });

  const renderThreadReaderContent = (
    thread: ThreadSummary,
    mode: 'pane' | 'modal' | 'popup',
    isLoadingBody: boolean
  ) => {
    const msgs =
      thread.messages.length > 0
        ? [...thread.messages]
        : thread.lastMessage
        ? [thread.lastMessage]
        : [];
    msgs.sort((a, b) =>
      conversationOrder === 'newest-first'
        ? b.internalDate - a.internalDate
        : a.internalDate - b.internalDate
    );

    const liveThread = threads.find((t) => t.id === thread.id) || thread;
    const appliedTags = getThreadTagLabels(liveThread);
    const headerDraftMsg =
      msgs.find((m) => m.isDraft) ||
      (thread.lastMessage.isDraft || activeFolder === 'DRAFT' ? thread.lastMessage : null);
    const lastExportEntry = getOrCreateSyncExportEntry(thread.lastMessage);
    const allThreadAttachments = msgs.flatMap((m) =>
      m.attachments
        .filter((att) => !isAttachmentReferencedInline(att, m.htmlBody))
        .map((att) => ({ messageId: m.id, att }))
    );
    const unsubscribeSource = (() => {
      const ordered = [...msgs].sort((a, b) => b.internalDate - a.internalDate);
      for (const m of ordered) {
        const parsed = parseListUnsubscribe(m.listUnsubscribe);
        if (parsed.httpsUrl || parsed.mailto) {
          return { msg: m, parsed };
        }
      }
      return null;
    })();

    const detectedAddresses = (() => {
      const combinedText = msgs
        .map((m) => m.textBody || '')
        .filter(Boolean)
        .join('\n\n');
      const combinedHtml = msgs
        .map((m) => m.htmlBody || '')
        .filter(Boolean)
        .join('\n');
      const autoFound = extractAddressesFromEmailContent({
        subject: thread.lastMessage.subject,
        textBody: combinedText,
        htmlBody: combinedHtml,
        extraLocations: icsLocationsByThread[thread.id] || [],
      });
      const gemFound = geminiLocationsByThread[thread.id] || [];
      const seen = new Set<string>();
      const merged: ExtractedAddress[] = [];
      for (const item of [...gemFound, ...autoFound]) {
        const key = item.address.toLowerCase().replace(/[.,;:'"()]/g, '').replace(/\s+/g, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
      return merged.slice(0, 6);
    })();

    return (
      <div className={mode === 'pane' ? 'mx-auto min-w-0 max-w-4xl p-3 sm:p-6' : 'min-w-0 p-4 sm:p-5'}>
        {mode === 'pane' && (
          <button
            type="button"
            onClick={() => {
              setSelectedThreadId(null);
              selectedThreadIdRef.current = null;
              setActiveThread(null);
            }}
            className={`mb-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] shadow-2xs dark:border-slate-700 dark:bg-slate-900 dark:text-[#479EF5] ${
              isMobile ? 'inline-flex' : 'lg:hidden'
            }`}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Torna alla lista
          </button>
        )}

        {/* Subject Header & Cross-Workspace Actions */}
        {(() => {
          const pecInfo = analyzePecAndForward(liveThread);
          const threadDocs = extractThreadDocuments(liveThread, isAttachmentReferencedInline);
          const threadEntities = extractOperationalEntities(liveThread);
          const isWaitingReply = isThreadWaitingForReply(liveThread);
          const linkedPrjs = projectsByThreadId.get(thread.id) || [];
          const hasAnyLinkedProject = linkedPrjs.length > 0;
          const hasAnyLinkedLifecycle = Boolean(lifecycleByThreadId.get(thread.id));
          const isSuggestionDismissed = Boolean(dismissedProjectSuggestions[thread.id]);
          const projectSuggestion =
            !hasAnyLinkedProject && !isSuggestionDismissed
              ? suggestProjectForThread(liveThread, lifecycles, {
                  selfEmails: selfEmailSet,
                })
              : null;
          const newLifecycleSuggestion =
            !hasAnyLinkedProject &&
            !hasAnyLinkedLifecycle &&
            !isSuggestionDismissed &&
            !projectSuggestion
              ? suggestNewLifecycleForThread(liveThread, threadEntities, pecInfo, {
                  selfEmails: selfEmailSet,
                })
              : null;

          return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {pecInfo.isPec && (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      pecInfo.pecKind === 'accettazione'
                        ? 'border-sky-300 bg-sky-100 text-sky-900 dark:border-sky-700 dark:bg-sky-950/70 dark:text-sky-200'
                        : pecInfo.pecKind === 'consegna'
                        ? 'border-emerald-300 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200'
                        : 'border-indigo-300 bg-indigo-100 text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-200'
                    }`}
                    title="Messaggio di Posta Elettronica Certificata (PEC)"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    {pecInfo.badgeLabel}
                  </span>
                )}
                {pecInfo.isForward && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
                    title="Conversazione inoltrata"
                  >
                    <Forward className="h-3 w-3" />
                    {pecInfo.forwardDepth > 1 ? `Inoltro ×${pecInfo.forwardDepth}` : 'Inoltro'}
                  </span>
                )}
                {isWaitingReply && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                  >
                    <Hourglass className="h-3 w-3" />
                    In attesa di risposta
                  </span>
                )}
              </div>
              <h1 className="mt-1 font-display text-lg font-bold leading-snug text-slate-900 dark:text-white">
                {thread.lastMessage.subject}
              </h1>
              {pecInfo.isForward && (pecInfo.originalSender || pecInfo.forwarder) && (
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-amber-200/80 bg-amber-50/70 px-2.5 py-1 text-[11px] text-slate-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-slate-100">
                  {pecInfo.originalSender && (
                    <span>
                      <strong className="font-semibold">Mittente reale:</strong>{' '}
                      {pecInfo.originalSender.name}
                      {pecInfo.originalSender.email &&
                        pecInfo.originalSender.email !== pecInfo.originalSender.name.toLowerCase() && (
                          <span className="text-slate-600 dark:text-slate-300">
                            {' '}
                            &lt;{pecInfo.originalSender.email}&gt;
                          </span>
                        )}
                    </span>
                  )}
                  {pecInfo.originalSender && pecInfo.forwarder && (
                    <span aria-hidden="true" className="text-slate-400">·</span>
                  )}
                  {pecInfo.forwarder && (
                    <span>
                      <strong className="font-semibold">Inoltrato da:</strong>{' '}
                      {pecInfo.forwarder.name}
                      {pecInfo.forwarder.email &&
                        pecInfo.forwarder.email !== pecInfo.forwarder.name.toLowerCase() && (
                          <span className="text-slate-600 dark:text-slate-300">
                            {' '}
                            &lt;{pecInfo.forwarder.email}&gt;
                          </span>
                        )}
                    </span>
                  )}
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                {activeFolder === 'SENT' && (
                  <>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      A: {resolveThreadRecipientDisplay(liveThread, userEmail, contactByEmail).displayText}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>
                  {msgs.length} {msgs.length === 1 ? 'messaggio' : 'messaggi nella conversazione'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {liveThread.isUnread
                    ? mode === 'pane' && autoReadCountdown !== null
                      ? `Da leggere (letto tra ${autoReadCountdown}s)`
                      : 'Da leggere'
                    : 'Già letto'}
                </span>
              </div>

              {(appliedTags.length > 0 || userTagLabels.length > 0) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {appliedTags.map((lbl) => {
                    const bg = lbl.color?.backgroundColor || '#4986e7';
                    const fg = lbl.color?.textColor || '#ffffff';
                    return (
                      <span
                        key={lbl.id}
                        data-zeno-tag="1"
                        style={{ backgroundColor: bg, color: fg }}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold shadow-2xs"
                      >
                        <Tag className="h-3 w-3" />
                        <span>{getTagDisplayName(lbl.name)}</span>
                        <button
                          type="button"
                          onClick={() => requestToggleTag([thread.id], lbl, false)}
                          className="ml-0.5 rounded-full p-0.5 opacity-80 hover:opacity-100"
                          title={`Rimuovi tag ${getTagDisplayName(lbl.name)}`}
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    );
                  })}
                  {userTagLabels
                    .filter((lbl) => !appliedTags.some((a) => a.id === lbl.id))
                    .slice(0, 4)
                    .map((lbl) => {
                      const dot = lbl.color?.backgroundColor || '#4986e7';
                      return (
                        <button
                          key={lbl.id}
                          type="button"
                          onClick={() => requestToggleTag([thread.id], lbl, true)}
                          className="inline-flex items-center gap-1 rounded border border-dashed border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-slate-400 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          title={`Applica tag ${getTagDisplayName(lbl.name)}`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: dot }}
                          />
                          <span>+ {getTagDisplayName(lbl.name)}</span>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {headerDraftMsg && (
                  <>
                    <button
                      type="button"
                      disabled={draftActionKey !== null}
                      onClick={() => handleSendDraftNow(headerDraftMsg)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                        draftActionKey !== null ? MAIL_BTN_PRIMARY_DISABLED : MAIL_BTN_3D_PRIMARY
                      }`}
                      title="Invia questa bozza ora"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Invia
                    </button>
                    <button
                      type="button"
                      disabled={draftActionKey !== null}
                      onClick={() => void handleEditDraft(headerDraftMsg)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                        inlineComposeTarget?.ownerKey === headerDraftMsg.id &&
                        inlineComposeTarget.initial.mode === 'draft'
                          ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE
                          : MAIL_BTN_3D_BASE + ' text-slate-700 dark:text-slate-200'
                      }`}
                      title="Modifica questa bozza direttamente in questa finestra"
                    >
                      {draftActionKey === `${headerDraftMsg.id}:edit` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <PenSquare className="h-3.5 w-3.5" />
                      )}
                      Modifica
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleToggleWaitingForReply(liveThread)}
                  aria-pressed={isWaitingReply}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                    isWaitingReply
                      ? MAIL_BTN_3D_AMBER_ACTIVE
                      : `${MAIL_BTN_3D_BASE} text-slate-700 dark:text-slate-200`
                  }`}
                  title={
                    isWaitingReply
                      ? 'Rimuovi lo stato "In attesa di risposta"'
                      : 'Segna questa email come "In attesa di risposta" (promemoria follow-up)'
                  }
                >
                  <Hourglass className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span className="hidden sm:inline">
                    {isWaitingReply ? 'In attesa' : 'Attendi risposta'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setReaderToolsOpen((open) => !open)}
                  aria-expanded={readerToolsOpen}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    readerToolsOpen ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE : MAIL_BTN_3D_SPECIAL_RED
                  }`}
                  title={readerToolsOpen ? 'Nascondi gli strumenti' : 'Mostra gli strumenti'}
                >
                  <Wrench className="h-3.5 w-3.5" />
                  <span>{readerToolsOpen ? 'Nascondi tools' : 'Mostra tools'}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      readerToolsOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>
              {readerToolsOpen && (
                <div className="flex flex-wrap items-center gap-2">
                  {mode === 'pane' && (
                    <button
                      type="button"
                      onClick={() => void handleOpenThreadInPopup(thread)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                      title="Apri questa email in un popup separato e spostabile"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Popup
                    </button>
                  )}
              <button
                type="button"
                disabled={summarizingThread}
                onClick={() => void handleSummarizeWithGemini(thread)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_SPECIAL_RED}`}
                title="Riassumi questa conversazione con Zeno tools"
              >
                {summarizingThread ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Riassumi con Zeno tools
              </button>
              <button
                type="button"
                onClick={() => void handleToggleZenoRecap(thread)}
                aria-pressed={zenoRecapOpen}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  zenoRecapOpen ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE : MAIL_BTN_3D_SPECIAL_RED
                }`}
                title="Apri scheda laterale con memoria relazionale, offerte, impegni e appuntamenti con questo contatto"
              >
                {zenoRecapLoading && zenoRecapOpen ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <History className="h-3.5 w-3.5" />
                )}
                Zeno recap
              </button>
              {msgs.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeConversationOrder(
                      conversationOrder === 'newest-first' ? 'oldest-first' : 'newest-first'
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                  title="Cambia l'ordine cronologico dei messaggi nella conversazione"
                >
                  <ArrowUpDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  {conversationOrder === 'newest-first' ? 'Ultimo in cima' : 'Ultimo in fondo'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  void runPrintDoc({
                    threadSubject: thread.lastMessage.subject,
                    messages: msgs.map(toPrintableMsgForReader),
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Stampa questa email"
              >
                <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Stampa
              </button>
              <button
                type="button"
                disabled={exportingPdfKey !== null}
                onClick={() =>
                  void runPdfExport(`thread:${thread.id}`, {
                    threadSubject: thread.lastMessage.subject,
                    messages: msgs.map(toPrintableMsgForReader),
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Esporta e scarica questa email in formato PDF"
              >
                {exportingPdfKey === `thread:${thread.id}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                )}
                Stampa PDF
              </button>
              <a
                draggable
                href={lastExportEntry.msgUrl}
                download={lastExportEntry.msgName}
                onDragStart={(e) => startDragGmailExport(e, thread.lastMessage, 'msg')}
                onClick={(e) => {
                  e.preventDefault();
                  void handleSaveGmailMessageAs(thread.lastMessage, 'msg');
                }}
                className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Clicca per scaricare oppure trascina fuori sul Desktop per salvare in .MSG"
              >
                <GripVertical className="h-3 w-3 opacity-45" />
                {savingMsgId === `${thread.lastMessage.id}:msg` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                ) : (
                  <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                )}
                Salva .MSG
              </a>
              <a
                draggable
                href={lastExportEntry.emlUrl}
                download={lastExportEntry.emlName}
                onDragStart={(e) => startDragGmailExport(e, thread.lastMessage, 'eml')}
                onClick={(e) => {
                  e.preventDefault();
                  void handleSaveGmailMessageAs(thread.lastMessage, 'eml');
                }}
                className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Clicca per scaricare oppure trascina fuori sul Desktop per salvare in .EML"
              >
                <GripVertical className="h-3 w-3 opacity-45" />
                {savingMsgId === `${thread.lastMessage.id}:eml` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                ) : (
                  <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                )}
                Salva .EML
              </a>
              <button
                type="button"
                onClick={() => requestCreateTaskFromEmail(thread.lastMessage)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Trasforma questa email in attività Google Tasks"
              >
                <CheckSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Crea Task
              </button>
              <button
                type="button"
                onClick={() =>
                  onScheduleFromEmail(
                    thread.lastMessage.subject,
                    `Rif. email da ${thread.lastMessage.fromName}: ${thread.lastMessage.snippet}`,
                    thread.lastMessage.fromEmail,
                    detectedAddresses[0]?.address
                      ? { location: detectedAddresses[0].address }
                      : undefined
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Fissa una riunione Google Meet con il mittente"
              >
                <Video className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Fissa Meet
              </button>
              <button
                type="button"
                disabled={extractingEvent}
                onClick={() => void handleExtractEventWithGemini(thread)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_SPECIAL_RED}`}
                title="Estrai data, titolo e partecipanti con Zeno tools per Google Calendar"
              >
                {extractingEvent ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CalendarPlus className="h-3.5 w-3.5" />
                )}
                Estrai evento
              </button>
              {allThreadAttachments.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void openDriveFolderPicker(
                      allThreadAttachments,
                      `Salva ${allThreadAttachments.length} allegat${
                        allThreadAttachments.length === 1 ? 'o' : 'i'
                      } in Google Drive`
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_EMERALD}`}
                  title="Scegli una cartella Google Drive e salva tutti gli allegati"
                >
                  <HardDriveUpload className="h-3.5 w-3.5" />
                  Salva in Drive ({allThreadAttachments.length})
                </button>
              )}
              <button
                type="button"
                disabled={exportingDocThreadId === thread.id}
                onClick={() => void handleExportThreadToGoogleDoc(thread)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Esporta l'intera conversazione in un nuovo Google Doc formattato"
              >
                {exportingDocThreadId === thread.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                )}
                Esporta Doc
              </button>
              <button
                type="button"
                onMouseDown={() => {
                  pendingSheetSelectionRef.current = window.getSelection()?.toString().trim() || '';
                }}
                onClick={() => void handleOpenEmailToSheet(thread)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${MAIL_BTN_3D_EMERALD}`}
                title="Estrai dati strutturati dall'email (o dal testo evidenziato) in una riga di Google Fogli"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Invia a Foglio
              </button>
              <button
                type="button"
                onClick={() => openSnoozePicker([liveThread])}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Posticipa questa email a più tardi"
              >
                <AlarmClock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Posticipa
              </button>
              <button
                type="button"
                onClick={() =>
                  openRuleModal({
                    threadId: liveThread.id,
                    fromName: thread.lastMessage.fromName || thread.lastMessage.fromEmail,
                    fromEmail: thread.lastMessage.fromEmail,
                    subject: thread.lastMessage.subject,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Crea una regola automatica Gmail 1-click per questo mittente"
              >
                <Filter className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Crea regola
              </button>
              {unsubscribeSource && (
                <button
                  type="button"
                  onClick={() =>
                    openUnsubscribeModal(
                      liveThread,
                      unsubscribeSource.msg,
                      unsubscribeSource.parsed
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_SPECIAL_RED}`}
                  title="Disiscriviti da questa newsletter"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  Disiscriviti
                </button>
              )}
              <button
                type="button"
                onClick={() => setShareThreadTarget(liveThread)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_SPECIAL_RED}`}
                title="Aggiungi questa email a Discussioni per commenti interni privati con il team"
              >
                <MessagesSquare className="h-3.5 w-3.5" />
                Aggiungi a Discussione
              </button>
              {(() => {
                const linkedProjects = projectsByThreadId.get(thread.id) || [];
                const activeLc = lifecycleByThreadId.get(thread.id);
                const stStyle = activeLc
                  ? LIFECYCLE_COLOR_STYLES[activeLc.stageColor] || LIFECYCLE_COLOR_STYLES.blue
                  : null;
                return (
                  <>
                    {linkedProjects.map((prj) => (
                      <button
                        key={prj.id}
                        type="button"
                        onClick={() => onOpenLifecycleCase?.(prj.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors hover:opacity-90 ${
                          prj.isClosed
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'border-sky-200 bg-sky-50 text-[#0F6CBD] dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]'
                        }`}
                        title={`Apri progetto “${prj.subject}” (${prj.isClosed ? 'Chiuso' : 'Aperto'})`}
                      >
                        <FolderKanban className="h-3.5 w-3.5 shrink-0" />
                        <span className="max-w-[140px] truncate">{prj.subject}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAddToProjectTarget(liveThread)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F6CBD] dark:text-slate-200 dark:hover:text-[#479EF5] ${MAIL_BTN_3D_BASE}`}
                      title="Collega questa conversazione a un Progetto o a un Email Lifecycle esistente"
                    >
                      <FolderKanban className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Collega a Progetto / Lifecycle
                    </button>
                    {activeLc && stStyle ? (
                      <button
                        type="button"
                        onClick={() => onOpenLifecycleCase?.(activeLc.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors hover:opacity-90 ${stStyle.softBg} ${stStyle.softText} ${stStyle.softBorder}`}
                        title={`Apri in Email Lifecycle: ${activeLc.templateName} (${activeLc.stageLabel})`}
                      >
                        <span className={`h-2 w-2 rounded-full ${stStyle.dot}`} />
                        <span className="max-w-[140px] truncate">{activeLc.stageLabel}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setLifecycleStartMode('lifecycle');
                          setLifecycleStartTarget(liveThread);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#0F6CBD]/40 hover:bg-sky-50 hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-[#479EF5]/50 dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
                        title="Avvia un ciclo di vita operativo (offerta, assistenza, fattura, consegna, candidatura)"
                      >
                        <Workflow className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        Avvia Lifecycle
                      </button>
                    )}
                  </>
                );
              })()}
              <button
                type="button"
                onClick={() =>
                  onSendToWhatsApp(
                    `Rif. email "${thread.lastMessage.subject}" da ${thread.lastMessage.fromName}:\n${thread.lastMessage.snippet}`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title="Invia riepilogo su WhatsApp"
              >
                <MessageCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                WhatsApp
              </button>
                </div>
              )}
            </div>
          </div>

          {(() => {
            const activeLc = lifecycleByThreadId.get(thread.id);
            const tplPool =
              lifecycleTemplates.length > 0 ? lifecycleTemplates : DEFAULT_LIFECYCLE_TEMPLATES;
            if (activeLc) {
              const tpl =
                lifecycleTemplateMap.get(activeLc.templateId) ||
                DEFAULT_LIFECYCLE_TEMPLATES.find((t) => t.id === activeLc.templateId) ||
                tplPool[0];
              const isOverdue =
                !activeLc.isClosed &&
                activeLc.dueAtMs > 0 &&
                activeLc.dueAtMs < Date.now() &&
                activeLc.replyStatus !== 'replied';
              return (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Workflow className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {activeLc.templateName}
                      </span>
                      {activeLc.projectRef && (
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {activeLc.projectRef}
                        </span>
                      )}
                      {activeLc.estimatedValue && (
                        <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                          {activeLc.estimatedValue}
                        </span>
                      )}
                      {activeLc.isClosed && activeLc.outcome && (
                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          · Esito: {activeLc.outcome}
                        </span>
                      )}
                      {!activeLc.isClosed && activeLc.replyStatus === 'replied' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          <MailCheck className="h-3 w-3" />
                          Risposta ricevuta
                        </span>
                      )}
                      {isOverdue && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                          <Clock className="h-3 w-3" />
                          In ritardo
                        </span>
                      )}
                      {!activeLc.isClosed &&
                        !isOverdue &&
                        activeLc.monitorsReply &&
                        activeLc.replyStatus === 'waiting' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            <Eye className="h-3 w-3" />
                            In attesa di risposta
                          </span>
                        )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!activeLc.isClosed && !activeLc.linkedTaskId && (
                        <button
                          type="button"
                          disabled={lifecycleInlineBusy}
                          onClick={() => void handleInlineLifecycleTask(activeLc)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          title={activeLc.suggestedAction || 'Crea attività collegata in Google Tasks'}
                        >
                          <CheckSquare className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Crea attività
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenLifecycleCase?.(activeLc.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] ring-1 ring-slate-200 hover:bg-sky-50 dark:bg-slate-800 dark:text-[#479EF5] dark:ring-slate-700 dark:hover:bg-slate-700"
                      >
                        Apri scheda
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-1 overflow-x-auto pb-0.5">
                    {tpl.stages.map((st, idx) => {
                      const isCurrent = activeLc.stageId === st.id;
                      const isPast = idx < activeLc.stageIndex && !isCurrent;
                      const style = LIFECYCLE_COLOR_STYLES[st.color] || LIFECYCLE_COLOR_STYLES.blue;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          disabled={lifecycleInlineBusy || isCurrent}
                          onClick={() => {
                            if (st.isTerminal) {
                              onOpenLifecycleCase?.(activeLc.id);
                              return;
                            }
                            setLifecycleInlineBusy(true);
                            void transitionLifecycleStage({
                              item: activeLc,
                              template: tpl,
                              targetStageId: st.id,
                            })
                              .then(() => {
                                onNotify(`Fase aggiornata → ${st.label}`, 'success');
                              })
                              .catch((err) => {
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : 'Impossibile aggiornare la fase.',
                                  'error'
                                );
                              })
                              .finally(() => setLifecycleInlineBusy(false));
                          }}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                            isCurrent
                              ? `${style.softBg} ${style.softText} ${style.softBorder} font-semibold`
                              : isPast
                              ? 'border-slate-200/80 bg-white/70 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300'
                              : 'border-transparent bg-transparent font-normal text-slate-500 hover:border-slate-200 hover:bg-white hover:text-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:bg-slate-800'
                          }`}
                          title={
                            st.isTerminal
                              ? `Apri la scheda per chiudere con esito (${st.label})`
                              : `Sposta in "${st.label}"`
                          }
                        >
                          {isPast ? (
                            <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isCurrent ? style.dot : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                            />
                          )}
                          <span>
                            {idx + 1}. {st.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            if (dismissedLifecycleSuggestions[thread.id]) return null;
            const suggestion = classifyEmailForLifecycle(
              {
                subject: thread.lastMessage.subject || '',
                snippet: thread.lastMessage.snippet || thread.snippet || '',
                bodyText: thread.lastMessage.textBody || '',
                attachmentNames: (thread.lastMessage.attachments || []).map((a) => a.filename),
                counterpartyName: thread.lastMessage.fromName || '',
              },
              tplPool
            );
            if (suggestion.confidence === 'bassa') return null;

            return (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex min-w-0 items-center gap-2 text-slate-700 dark:text-slate-200">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="truncate">
                    Rilevato ciclo <strong>“{suggestion.template.name}”</strong>
                    {suggestion.suggestedAction ? ` · ${suggestion.suggestedAction}` : ''}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLifecycleStartTarget(liveThread)}
                    className="rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    Avvia
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDismissedLifecycleSuggestions((prev) => ({
                        ...prev,
                        [thread.id]: true,
                      }))
                    }
                    className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    title="Ignora suggerimento per questa email"
                    aria-label="Ignora suggerimento"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}

          {exportedDocBanner && exportedDocBanner.threadId === thread.id && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs dark:border-sky-900/60 dark:bg-sky-950/40">
              <span className="font-medium text-slate-800 dark:text-slate-100">
                Google Doc creato: <strong>{exportedDocBanner.title}</strong>
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={exportedDocBanner.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  <ExternalLink className="h-3 w-3" />
                  Apri Google Doc
                </a>
                <button
                  type="button"
                  onClick={() => setExportedDocBanner(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Zero-Cost Extracted Addresses & Free OpenStreetMap Strip */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              {detectedAddresses.length > 0 ? (
                <>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Luoghi rilevati:
                  </span>
                  {detectedAddresses.map((loc) => (
                    <div
                      key={loc.address}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2 py-1 text-[11px] text-slate-800 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-slate-200"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOsmMapTarget({
                            address: loc.address,
                            title: `${loc.label}: ${loc.address}`,
                            thread,
                          })
                        }
                        className="inline-flex max-w-[260px] items-center gap-1 truncate font-medium hover:text-emerald-700 dark:hover:text-emerald-300"
                        title={`Apri "${loc.address}" su mappa gratuita OpenStreetMap`}
                      >
                        <span className="truncate">{loc.address}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOsmMapTarget({
                            address: loc.address,
                            title: `${loc.label}: ${loc.address}`,
                            thread,
                          })
                        }
                        className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 shadow-2xs hover:bg-emerald-600 hover:text-white dark:bg-slate-800 dark:text-emerald-300"
                        title="Mostra mini-mappa OpenStreetMap"
                      >
                        Mappa
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onScheduleFromEmail(
                            thread.lastMessage.subject,
                            `Rif. email da ${thread.lastMessage.fromName}: ${thread.lastMessage.snippet}`,
                            thread.lastMessage.fromEmail,
                            { location: loc.address }
                          );
                          onNotify('Indirizzo precompilato nel campo Luogo in Calendar.', 'success');
                        }}
                        className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] shadow-2xs hover:bg-[#0F6CBD] hover:text-white dark:bg-slate-800 dark:text-[#479EF5]"
                        title="Usa questo indirizzo come Luogo in Google Calendar"
                      >
                        + Calendar
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <span className="text-[11px] text-slate-400">
                  Nessun indirizzo stradale rilevato automaticamente
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={detectingLocThreadId === thread.id}
              onClick={() => void handleDetectAddressesWithGemini(thread)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title="Analizza l'email con Zeno tools per trovare hotel, sedi o indirizzi (a costo €0)"
            >
              {detectingLocThreadId === thread.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <MapPin className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              )}
              Cerca indirizzi con Zeno tools
            </button>
          </div>

          {/* [6] Non-destructive routing suggestion to Progetti / Lifecycle */}
          {projectSuggestion && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs dark:border-sky-800/70 dark:bg-sky-950/35">
              <div className="flex min-w-0 items-center gap-2 text-slate-800 dark:text-slate-100">
                <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="truncate">
                  Suggerimento Progetti: <strong>“{projectSuggestion.item.subject}”</strong>
                  <span className="ml-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    ({projectSuggestion.reason})
                  </span>
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={linkingSuggestedProjectId !== null}
                  onClick={() => void handleAcceptSuggestedProject(liveThread, projectSuggestion)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {linkingSuggestedProjectId === projectSuggestion.item.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Link2 className="h-3 w-3" />
                  )}
                  {projectSuggestion.item.isClosed ? 'Apri' : 'Collega'}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLifecycleCase?.(projectSuggestion.item.id)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Apri scheda
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDismissedProjectSuggestions(
                      saveDismissedProjectSuggestion(userEmail, thread.id)
                    )
                  }
                  className="rounded p-1 text-slate-500 hover:bg-white/70 hover:text-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Ignora suggerimento per questa conversazione"
                  aria-label="Ignora suggerimento progetto"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* [B] Conservative suggestion to create a new project/lifecycle when no match exists */}
          {!projectSuggestion && newLifecycleSuggestion && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-1.5 text-xs dark:border-slate-700/80 dark:bg-slate-800/50">
              <div className="flex min-w-0 items-center gap-2 text-slate-700 dark:text-slate-200">
                {newLifecycleSuggestion.recommendedKind === 'project' ? (
                  <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                ) : (
                  <Workflow className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                )}
                <span className="truncate">
                  {newLifecycleSuggestion.recommendedKind === 'project'
                    ? 'Nessun progetto collegato · possibile nuovo progetto'
                    : 'Nessun ciclo collegato · possibile nuovo lifecycle'}
                  {newLifecycleSuggestion.reason && (
                    <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      ({newLifecycleSuggestion.reason})
                    </span>
                  )}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setLifecycleStartMode(newLifecycleSuggestion.recommendedKind);
                    setLifecycleStartTarget(liveThread);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:border-[#0F6CBD]/50 hover:bg-sky-50 dark:border-slate-600 dark:bg-slate-900 dark:text-[#479EF5] dark:hover:bg-slate-800"
                >
                  <Plus className="h-3 w-3" />
                  {newLifecycleSuggestion.recommendedKind === 'project'
                    ? 'Crea progetto'
                    : 'Crea ciclo'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDismissedProjectSuggestions(
                      saveDismissedProjectSuggestion(userEmail, thread.id)
                    )
                  }
                  className="rounded p-1 text-slate-500 hover:bg-white/70 hover:text-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  title="Ignora suggerimento per questa conversazione"
                  aria-label="Ignora suggerimento nuovo ciclo"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* [5] Collapsible Thread Attachments & Documents Panel */}
          {threadDocs.totalCount > 0 && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 dark:border-slate-700/80 dark:bg-slate-800/45">
              <button
                type="button"
                onClick={() => toggleInsightsPanel('docsOpen')}
                aria-expanded={insightsPanelsOpen.docsOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/70 dark:text-slate-100 dark:hover:bg-slate-800/80"
              >
                <span className="flex items-center gap-1.5">
                  <FileStack className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span>Allegati e documenti del thread</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 tabular-nums dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    {threadDocs.totalCount}
                  </span>
                  {threadDocs.pdfs.length > 0 && (
                    <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                      · {threadDocs.pdfs.length} PDF
                    </span>
                  )}
                  {threadDocs.emailFiles.length > 0 && (
                    <span className="text-[11px] font-medium text-sky-700 dark:text-sky-300">
                      · {threadDocs.emailFiles.length} .MSG/.EML
                    </span>
                  )}
                  {threadDocs.driveLinks.length > 0 && (
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      · {threadDocs.driveLinks.length} Drive/Docs
                    </span>
                  )}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-600 transition-transform dark:text-slate-300 ${
                    insightsPanelsOpen.docsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {insightsPanelsOpen.docsOpen && (
                <div className="space-y-2 border-t border-slate-200 px-3 py-2.5 text-xs dark:border-slate-700/80">
                  {[
                    { title: 'PDF', items: threadDocs.pdfs, cls: 'text-red-700 dark:text-red-300' },
                    {
                      title: 'Email allegate (.MSG / .EML)',
                      items: threadDocs.emailFiles,
                      cls: 'text-[#0F6CBD] dark:text-[#479EF5]',
                    },
                    {
                      title: 'Altri allegati',
                      items: threadDocs.otherAttachments,
                      cls: 'text-slate-700 dark:text-slate-200',
                    },
                  ]
                    .filter((g) => g.items.length > 0)
                    .map((group) => (
                      <div key={group.title} className="space-y-1">
                        <p className={`text-[10px] font-bold uppercase tracking-wide ${group.cls}`}>
                          {group.title}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {group.items.map((entry) => {
                            const srcMsg = msgs.find((x) => x.id === entry.messageId) || thread.lastMessage;
                            const canPrev = isPreviewableAttachment(entry.att.filename, entry.att.mimeType);
                            return (
                              <button
                                key={`${entry.messageId}:${entry.att.attachmentId}`}
                                type="button"
                                onClick={() =>
                                  canPrev
                                    ? openGmailAttachmentPreview(srcMsg, entry.att)
                                    : void handleDownloadAttachment(entry.messageId, entry.att)
                                }
                                className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:border-[#0F6CBD]/50 hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-[#479EF5]/50 dark:hover:text-[#479EF5]"
                                title={canPrev ? 'Anteprima rapida' : 'Scarica allegato'}
                              >
                                <Paperclip className="h-3 w-3 shrink-0 text-slate-500 dark:text-slate-300" />
                                <span className="truncate">{entry.att.filename}</span>
                                <span className="shrink-0 font-mono text-[10px] text-slate-600 tabular-nums dark:text-slate-300">
                                  {formatBytes(entry.att.size)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                  {threadDocs.driveLinks.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                        Link Drive / Google Docs
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {threadDocs.driveLinks.map((lnk) =>
                          lnk.workspaceLink ? (
                            <button
                              key={lnk.key}
                              type="button"
                              onClick={() => setQuickEditWorkspaceLink(lnk.workspaceLink!)}
                              className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                              title={`Apri "${lnk.label}" nel pannello interno`}
                            >
                              <FileText className="h-3 w-3 shrink-0" />
                              <span className="truncate">{lnk.label}</span>
                            </button>
                          ) : (
                            <a
                              key={lnk.key}
                              href={lnk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" />
                              <span className="truncate">{lnk.label}</span>
                            </a>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* [9] Guided Operational Entities Extraction Panel */}
          {threadEntities.length > 0 && (
            <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700/80 dark:bg-slate-800/40">
              <button
                type="button"
                onClick={() => toggleInsightsPanel('entitiesOpen')}
                aria-expanded={insightsPanelsOpen.entitiesOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/70 dark:text-slate-100 dark:hover:bg-slate-800/80"
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span>Entità operative rilevate</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 tabular-nums dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    {threadEntities.length}
                  </span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-600 transition-transform dark:text-slate-300 ${
                    insightsPanelsOpen.entitiesOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {insightsPanelsOpen.entitiesOpen && (
                <div className="flex flex-wrap gap-1.5 border-t border-slate-200 px-3 py-2.5 dark:border-slate-700/80">
                  {threadEntities.map((ent) => {
                    const EntityIcon =
                      ent.kind === 'deadline'
                        ? CalendarClock
                        : ent.kind === 'amount'
                        ? Banknote
                        : ent.kind === 'counterparty'
                        ? Building2
                        : Tag;
                    const chipTone =
                      ent.kind === 'deadline'
                        ? 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100'
                        : ent.kind === 'amount'
                        ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-100'
                        : ent.kind === 'counterparty'
                        ? 'border-indigo-200 bg-indigo-50/80 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/35 dark:text-indigo-100'
                        : 'border-sky-200 bg-sky-50/80 text-sky-950 dark:border-sky-800 dark:bg-sky-950/35 dark:text-sky-100';
                    return (
                      <div
                        key={ent.id}
                        className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-md border px-2 py-1 text-[11px] ${chipTone}`}
                      >
                        <EntityIcon className="h-3 w-3 shrink-0 opacity-85" />
                        <span className="font-semibold">{ent.label}:</span>
                        <span className="max-w-[200px] truncate font-mono font-medium">
                          {ent.value}
                        </span>
                        <button
                          type="button"
                          disabled={savingEntityKey !== null}
                          onClick={() => void handleCreateTaskFromEntity(liveThread, ent)}
                          className="ml-1 inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#0F6CBD] ring-1 ring-slate-200 hover:bg-[#0F6CBD] hover:text-white disabled:opacity-50 dark:bg-slate-900 dark:text-[#479EF5] dark:ring-slate-700"
                          title="Crea Task collegato in Google Tasks"
                        >
                          {savingEntityKey === `task:${ent.id}` ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <CheckSquare className="h-2.5 w-2.5" />
                          )}
                          Task
                        </button>
                        <button
                          type="button"
                          disabled={savingEntityKey !== null}
                          onClick={() => void handleCreateNoteFromEntity(liveThread, ent)}
                          className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700"
                          title="Crea Nota rapida in Zeno Note (con fallback copia appunti)"
                        >
                          {savingEntityKey === `note:${ent.id}` ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <StickyNote className="h-2.5 w-2.5" />
                          )}
                          Nota
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* [10] Contatti di questa conversazione (known: 3D card -> Contatti; unknown: ContactEditModal) */}
          {(() => {
            const byEmail = new Map<
              string,
              {
                email: string;
                displayName: string;
                roles: Array<'from' | 'to' | 'cc' | 'bcc'>;
                proposal: DetectedContactProposal;
              }
            >();
            for (const m of msgs) {
              const proposals = detectContactProposalsForMessage(
                {
                  from: m.from,
                  fromName: m.fromName,
                  fromEmail: m.fromEmail,
                  to: m.to,
                  cc: m.cc,
                },
                selfEmailSet,
                contactByEmail
              );
              for (const prop of proposals) {
                const emailKey = normalizeRawEmail(prop.email) || prop.email.trim().toLowerCase();
                if (!emailKey) continue;
                const existing = byEmail.get(emailKey);
                if (!existing) {
                  byEmail.set(emailKey, {
                    email: emailKey,
                    displayName: (prop.suggestedDisplayName || '').trim(),
                    roles: [...prop.roles],
                    proposal: prop,
                  });
                } else {
                  for (const r of prop.roles) {
                    if (!existing.roles.includes(r)) existing.roles.push(r);
                  }
                  const candName = (prop.suggestedDisplayName || '').trim();
                  if (candName && candName.length > existing.displayName.length) {
                    existing.displayName = candName;
                  }
                  if (!existing.proposal.matchedContact && prop.matchedContact) {
                    existing.proposal = prop;
                  }
                }
              }
            }

            const convContacts = Array.from(byEmail.values()).sort((a, b) => {
              const aKnown = a.proposal.matchedContact ? 0 : 1;
              const bKnown = b.proposal.matchedContact ? 0 : 1;
              return aKnown - bKnown;
            });

            if (convContacts.length === 0) return null;

            const knownCount = convContacts.filter((c) => Boolean(c.proposal.matchedContact)).length;
            const unknownCount = convContacts.length - knownCount;

            const formatRoleHint = (roles: Array<'from' | 'to' | 'cc' | 'bcc'>): string =>
              roles
                .filter((r) => r === 'from' || r === 'to' || r === 'cc')
                .map((r) => (r === 'from' ? 'Mittente' : r === 'to' ? 'A' : 'Cc'))
                .join(', ');

            const openInContacts = (contact: WorkspaceContact) => {
              try {
                sessionStorage.setItem(
                  'zeno_pending_contact_selection',
                  JSON.stringify({
                    email: (contact.email || '').trim().toLowerCase(),
                    resourceName: contact.resourceName || '',
                    name: contact.name || '',
                    nonce: Date.now(),
                  })
                );
              } catch {
                // ignore storage errors
              }

              // Desktop sidebar launcher (App.tsx is protected / untouched)
              const desktopContactsBtn = document.querySelector<HTMLButtonElement>(
                'button[title="Contatti e Directory"]'
              );
              if (desktopContactsBtn) {
                desktopContactsBtn.click();
                return;
              }

              // Mobile launcher sheet fallback
              const mobileMoreBtn = Array.from(
                document.querySelectorAll<HTMLButtonElement>('nav button')
              ).find((btn) => (btn.textContent || '').trim() === 'Altro');
              if (mobileMoreBtn) {
                mobileMoreBtn.click();
                window.setTimeout(() => {
                  const sheetContactsBtn = Array.from(
                    document.querySelectorAll<HTMLButtonElement>('button')
                  ).find((btn) => (btn.textContent || '').trim() === 'Contatti');
                  sheetContactsBtn?.click();
                }, 60);
                return;
              }

              window.dispatchEvent(new CustomEvent('zeno-preselect-contact'));
            };

            return (
              <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700/80 dark:bg-slate-800/40">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-3 py-1.5 dark:border-slate-700/70">
                  <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <Users className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    <span>Contatti di questa conversazione</span>
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 tabular-nums dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                      {convContacts.length}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    {knownCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200">
                        <UserCheck className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                        {knownCount} {knownCount === 1 ? 'noto' : 'noti'}
                      </span>
                    )}
                    {unknownCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <UserPlus className="h-3 w-3" />
                        {unknownCount} {unknownCount === 1 ? 'nuovo' : 'nuovi'}
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                  {convContacts.map((entry) => {
                    const matched = entry.proposal.matchedContact;
                    const roleHint = formatRoleHint(entry.roles);

                    if (matched) {
                      const label = (matched.name || entry.displayName || entry.email).trim();
                      const sub =
                        matched.organization && matched.organization.trim()
                          ? matched.organization.trim()
                          : entry.email;
                      return (
                        <button
                          key={`known:${entry.email}`}
                          type="button"
                          onClick={() => openInContacts(matched)}
                          title={`Apri ${label} in Contatti${roleHint ? ` · ${roleHint}` : ''} (${entry.email})`}
                          className="group inline-flex max-w-full cursor-pointer items-center gap-2 rounded-xl border border-slate-300/90 border-b-[3px] border-b-slate-400/80 bg-gradient-to-b from-white via-white to-slate-100/90 px-2.5 py-1.5 text-left text-slate-900 shadow-[0_3px_0_0_rgba(148,163,184,0.38),0_6px_14px_-6px_rgba(15,23,42,0.22),inset_0_1px_0_0_rgba(255,255,255,0.95)] hover:border-[#0F6CBD]/60 hover:border-b-[#0F6CBD]/75 hover:shadow-[0_4px_0_0_rgba(15,108,189,0.24),0_10px_18px_-8px_rgba(15,108,189,0.3),inset_0_1px_0_0_rgba(255,255,255,1)] active:border-b active:shadow-[0_1px_0_0_rgba(15,108,189,0.22),inset_0_1px_2px_rgba(15,23,42,0.12)] motion-safe:transition-all motion-safe:duration-150 motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0.5 motion-reduce:transform-none motion-reduce:transition-none dark:border-slate-600/85 dark:border-b-slate-950 dark:from-slate-700/95 dark:via-slate-800 dark:to-slate-900/95 dark:text-slate-100 dark:shadow-[0_3px_0_0_rgba(2,6,23,0.85),0_6px_16px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_0_rgba(255,255,255,0.14)] dark:hover:border-[#479EF5]/60 dark:hover:border-b-[#1d4ed8]/70 dark:hover:shadow-[0_4px_0_0_rgba(37,99,235,0.4),0_10px_18px_-8px_rgba(0,0,0,0.7),inset_0_1px_0_0_rgba(255,255,255,0.2)]"
                        >
                          <UserAvatar
                            name={label}
                            email={entry.email}
                            contacts={mergedContacts}
                            selfEmail={userEmail}
                            selfPhotoUrl={selfPhotoUrl}
                            presenceStatus={resolvePresence(entry.email)}
                            size="sm"
                          />
                          <span className="min-w-0 max-w-[200px]">
                            <span className="block truncate text-[11px] font-bold leading-tight text-slate-900 group-hover:text-[#0F6CBD] dark:text-slate-100 dark:group-hover:text-[#479EF5]">
                              {label}
                            </span>
                            {sub && sub.toLowerCase() !== label.toLowerCase() && (
                              <span className="block truncate text-[10px] leading-tight text-slate-500 dark:text-slate-400">
                                {sub}
                              </span>
                            )}
                          </span>
                          <UserCheck className="h-3 w-3 shrink-0 text-[#0F6CBD] opacity-80 dark:text-[#479EF5]" />
                        </button>
                      );
                    }

                    const displayLabel = entry.displayName || entry.email;
                    const showEmailSub =
                      Boolean(entry.displayName) &&
                      entry.displayName.toLowerCase() !== entry.email.toLowerCase();

                    return (
                      <button
                        key={`unknown:${entry.email}`}
                        type="button"
                        onClick={() =>
                          setUnknownContactActionTarget({
                            email: entry.email,
                            displayName: entry.displayName,
                            proposal: entry.proposal,
                          })
                        }
                        title={`Salva nuovo o aggiungi a contatto esistente${roleHint ? ` · ${roleHint}` : ''} (${entry.email})`}
                        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-slate-400/80 bg-white/60 px-2.5 py-1.5 text-left text-slate-700 transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/80 hover:text-[#0F6CBD] motion-reduce:transition-none dark:border-slate-600 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:border-[#479EF5] dark:hover:bg-sky-950/40 dark:hover:text-[#479EF5]"
                      >
                        <UserPlus className="h-3.5 w-3.5 shrink-0 opacity-85" />
                        <span className="min-w-0 max-w-[200px]">
                          <span className="block truncate text-[11px] font-semibold leading-tight">
                            {displayLabel}
                          </span>
                          {showEmailSub && (
                            <span className="block truncate font-mono text-[10px] leading-tight text-slate-500 dark:text-slate-400">
                              {entry.email}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 rounded bg-slate-200/75 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          Salva
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
          );
        })()}

        {/* Zeno tools Thread Summary Card */}
        {(summarizingThread || threadSummary) && (
          <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-900/60 dark:bg-sky-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>Riepilogo Zeno tools</span>
              </div>
              <div className="flex items-center gap-1.5">
                {threadSummary && (
                  <>
                    <button
                      type="button"
                      disabled={draftingGeminiReply}
                      onClick={() => void handleGeminiReplyDraft(thread)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                    >
                      {draftingGeminiReply ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Reply className="h-3 w-3" />
                      )}
                      Bozza risposta con Zeno tools
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(threadSummary);
                          setSummaryCopied(true);
                          setTimeout(() => setSummaryCopied(false), 1800);
                        } catch {
                          onNotify('Copia non riuscita.', 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {summaryCopied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          Copiato
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copia
                        </>
                      )}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setThreadSummary(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  title="Chiudi riepilogo"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {summarizingThread ? (
              <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
                Analisi della conversazione in corso...
              </div>
            ) : (
              <div className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200 sm:text-sm">
                {threadSummary}
              </div>
            )}
          </div>
        )}

        {/* Conversation Messages */}
        <div className="mt-4 space-y-3">
          {isLoadingBody && thread.messages.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2 text-xs font-medium text-[#0F6CBD] dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-[#479EF5]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Caricamento contenuto completo del messaggio...</span>
            </div>
          )}
          {inlineComposeTarget &&
            inlineComposeTarget.threadId === thread.id &&
            !msgs.some((m) => m.id === inlineComposeTarget.ownerKey) &&
            renderInlineReplyComposer(inlineComposeTarget.ownerKey)}
          {msgs.map((msg) => {
            const isExpanded = expandedMessages[msg.id] ?? true;
            const isHighlightedUnread =
              msg.isUnread || highlightedUnreadMsgIds.includes(msg.id);
            const liveBlockIds = extractLiveBlockIdsFromEmail(msg.htmlBody, msg.textBody);
            const htmlForSanitize =
              msg.htmlBody && liveBlockIds.length > 0
                ? stripHydratedLiveBlockHtml(msg.htmlBody, liveBlockIds)
                : msg.htmlBody;
            const sanitizedHtml = htmlForSanitize
              ? sanitizeEmailHtmlWithImages(htmlForSanitize, cidMapsByMsgId[msg.id] || {})
              : '';
            const visibleAttachments = msg.attachments.filter(
              (att) => !isAttachmentReferencedInline(att, msg.htmlBody)
            );
            const msgExportEntry = getOrCreateSyncExportEntry(msg);

            return (
              <div
                key={msg.id}
                data-zeno-message-card="1"
                ref={(node) => {
                  if (mode === 'pane') {
                    if (node) messageCardRefs.current.set(msg.id, node);
                    else messageCardRefs.current.delete(msg.id);
                  }
                }}
                className={`min-w-0 overflow-hidden rounded-xl border bg-white transition-colors dark:bg-slate-900 ${
                  isHighlightedUnread
                    ? 'border-l-4 border-sky-300 border-l-[#0F6CBD] ring-1 ring-sky-200/80 dark:border-sky-800 dark:border-l-[#479EF5] dark:ring-sky-900/60'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Message Header */}
                <div
                  onClick={() =>
                    setExpandedMessages((prev) => ({
                      ...prev,
                      [msg.id]: !isExpanded,
                    }))
                  }
                  className={`flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 transition-colors ${
                    isHighlightedUnread
                      ? 'bg-sky-50/65 hover:bg-sky-50 dark:bg-sky-950/30 dark:hover:bg-sky-950/45'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar
                      name={msg.fromName}
                      email={msg.fromEmail}
                      contacts={contacts}
                      selfEmail={userEmail}
                      selfPhotoUrl={selfPhotoUrl}
                      presenceStatus={resolvePresence(msg.fromEmail)}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isHighlightedUnread && (
                          <span className="rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-[#479EF5] dark:text-slate-950">
                            Nuova email
                          </span>
                        )}
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {msg.fromName}
                        </span>
                        {msg.fromEmail &&
                          msg.fromEmail.toLowerCase() !== msg.fromName.toLowerCase() && (
                            <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                              &lt;{msg.fromEmail}&gt;
                            </span>
                          )}
                        {msg.fromEmail &&
                          (() => {
                            const fromNormalized = normalizeRawEmail(msg.fromEmail);
                            const isSelfSender = isSelfEmailAddress(
                              msg.fromEmail,
                              selfEmailSet
                            );
                            const msgProposals = detectContactProposalsForMessage(
                              msg,
                              selfEmailSet,
                              contactByEmail
                            );
                            const senderProposal = fromNormalized
                              ? msgProposals.find((p) => p.email === fromNormalized)
                              : undefined;
                            const showSenderAction =
                              senderProposal &&
                              (senderProposal.status === 'new' ||
                                senderProposal.status === 'update');
                            const isUpdate = senderProposal?.status === 'update';
                            const diffSummary =
                              isUpdate && senderProposal
                                ? formatDiffSummary(senderProposal.diffs)
                                : '';
                            const isSenderOnline =
                              !isSelfSender && resolvePresence(msg.fromEmail) === 'online';
                            return (
                              <>
                                {showSenderAction && senderProposal && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openQuickContactEdit(
                                        senderProposal.email,
                                        senderProposal.suggestedDisplayName || msg.fromName,
                                        senderProposal
                                      );
                                    }}
                                    title={
                                      isUpdate
                                        ? `Modifica contatto · ${diffSummary}`
                                        : 'Salva contatto in Google Contacts'
                                    }
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                                      isUpdate
                                        ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:border-amber-300 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50'
                                        : 'border-slate-200 bg-slate-50 text-[#0F6CBD] hover:border-[#0F6CBD]/40 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5] dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {isUpdate ? (
                                      <Pencil className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <UserPlus className="h-3 w-3 shrink-0" />
                                    )}
                                    <span className="shrink-0">
                                      {isUpdate ? 'Modifica contatto' : 'Salva contatto'}
                                    </span>
                                    {isUpdate && diffSummary && (
                                      <span className="hidden max-w-[220px] truncate font-normal opacity-80 sm:inline">
                                        · {diffSummary}
                                      </span>
                                    )}
                                  </button>
                                )}
                                {isSenderOnline && onStartChat && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onStartChat(msg.fromEmail, msg.fromName);
                                    }}
                                    title={`Avvia chat su Google Chat con ${msg.fromName || msg.fromEmail}`}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 whitespace-nowrap shrink-0 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                                  >
                                    <MessageSquare className="h-3 w-3" />
                                    <span>Avvia chat</span>
                                  </button>
                                )}
                              </>
                            );
                          })()}
                      </div>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        A: {msg.to || 'me'}
                        {msg.cc ? ` · Cc: ${msg.cc}` : ''}
                        {msg.bcc ? ` · Ccn: ${msg.bcc}` : ''}
                      </p>
                      {(() => {
                        const fromNormalized = normalizeRawEmail(msg.fromEmail);
                        const otherProposals = detectContactProposalsForMessage(
                          msg,
                          selfEmailSet,
                          contactByEmail
                        ).filter(
                          (p) =>
                            p.status !== 'aligned' &&
                            (p.email !== fromNormalized || !fromNormalized)
                        );
                        if (otherProposals.length === 0) return null;
                        const expandedAll = Boolean(expandedParticipantsByMsgId[msg.id]);
                        const maxVisible = 3;
                        const visible = expandedAll
                          ? otherProposals
                          : otherProposals.slice(0, maxVisible);
                        const hiddenCount = otherProposals.length - visible.length;
                        const formatRole = (roles: DetectedContactProposal['roles']) => {
                          if (roles.includes('to')) return 'A';
                          if (roles.includes('cc')) return 'Cc';
                          if (roles.includes('bcc')) return 'Ccn';
                          return 'Da';
                        };
                        return (
                          <div
                            className="mt-1 flex flex-wrap items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {visible.map((p) => {
                              const isUpdate = p.status === 'update';
                              const diffSummary = isUpdate ? formatDiffSummary(p.diffs) : '';
                              const displayLabel = p.suggestedDisplayName || p.email;
                              return (
                                <button
                                  key={`${msg.id}-cd-${p.email}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openQuickContactEdit(
                                      p.email,
                                      p.suggestedDisplayName || p.email,
                                      p
                                    );
                                  }}
                                  title={
                                    isUpdate
                                      ? `${p.email} · Modifica contatto (${diffSummary})`
                                      : `${p.email} · Salva contatto`
                                  }
                                  className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                                    isUpdate
                                      ? 'border-amber-200/90 bg-amber-50/75 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200 dark:hover:bg-amber-900/45'
                                      : 'border-slate-200/90 bg-slate-50/90 text-slate-600 hover:border-[#0F6CBD]/40 hover:bg-sky-50 hover:text-[#0F6CBD] dark:border-slate-700/80 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-[#479EF5]/40 dark:hover:text-[#479EF5]'
                                  }`}
                                >
                                  {isUpdate ? (
                                    <Pencil className="h-2.5 w-2.5 shrink-0" />
                                  ) : (
                                    <UserPlus className="h-2.5 w-2.5 shrink-0" />
                                  )}
                                  <span className="opacity-65">{formatRole(p.roles)}:</span>
                                  <span className="max-w-[140px] truncate">{displayLabel}</span>
                                  <span className="shrink-0 font-semibold">
                                    · {isUpdate ? 'Modifica contatto' : 'Salva contatto'}
                                  </span>
                                  {isUpdate && diffSummary && (
                                    <span className="hidden max-w-[160px] truncate opacity-80 md:inline">
                                      ({diffSummary})
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                            {hiddenCount > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedParticipantsByMsgId((prev) => ({
                                    ...prev,
                                    [msg.id]: true,
                                  }));
                                }}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                              >
                                +{hiddenCount} altri
                              </button>
                            )}
                            {expandedAll && otherProposals.length > maxVisible && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedParticipantsByMsgId((prev) => ({
                                    ...prev,
                                    [msg.id]: false,
                                  }));
                                }}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                              >
                                Mostra meno
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {(() => {
                      const latestOutboundId = [...msgs]
                        .reverse()
                        .find(
                          (m) =>
                            !(m.labelIds || []).includes('DRAFT') &&
                            !m.isDraft &&
                            ((m.labelIds || []).includes('SENT') ||
                              (Boolean(userEmail) &&
                                normalizeEmailKey(m.fromEmail) === normalizeEmailKey(userEmail)))
                        )?.id;
                      const tick = computeEmailMessageTickState({
                        msg,
                        threadMessages: msgs,
                        userEmail,
                        followUp: followUpByThreadId.get(thread.id),
                        lifecycle: lifecycleByThreadId.get(thread.id),
                        isLatestOutboundInThread: msg.id === latestOutboundId,
                      });
                      if (!tick) return null;
                      return <MessageStatusTicks state={tick.state} tooltip={tick.tooltip} />;
                    })()}
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        isHighlightedUnread
                          ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {new Date(msg.internalDate).toLocaleString('it-IT', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                  </div>
                </div>

                {/* Message Body + Top Action Bar + Attachments */}
                {isExpanded && (
                  <div className="min-w-0 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
                    {/* Top Reply / Reply All / Forward & Message Actions */}
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        {(msg.isDraft || (activeFolder === 'DRAFT' && msgs.length === 1)) && (
                          <>
                            <button
                              type="button"
                              disabled={draftActionKey !== null}
                              onClick={() => handleSendDraftNow(msg)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                              Invia
                            </button>
                            <button
                              type="button"
                              disabled={draftActionKey !== null}
                              onClick={() => void handleEditDraft(msg)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                                inlineComposeTarget?.ownerKey === msg.id &&
                                inlineComposeTarget.initial.mode === 'draft'
                                  ? 'border-[#0F6CBD] bg-sky-100 text-[#094a84] ring-2 ring-[#0F6CBD]/25 dark:border-[#479EF5] dark:bg-sky-900/60 dark:text-white'
                                  : 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] hover:bg-sky-100 dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                              }`}
                              title="Modifica questa bozza direttamente in questa finestra"
                            >
                              {draftActionKey === `${msg.id}:edit` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <PenSquare className="h-3.5 w-3.5" />
                              )}
                              Modifica
                            </button>
                            <button
                              type="button"
                              disabled={draftActionKey !== null}
                              onClick={() => handleDeleteDraftNow(msg)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Elimina bozza
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              inlineComposeTarget?.ownerKey === msg.id &&
                              inlineComposeTarget.initial.mode === 'reply'
                            ) {
                              setInlineComposeTarget(null);
                            } else {
                              void openInlineMessageAction('reply', msg);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                            inlineComposeTarget?.ownerKey === msg.id &&
                            inlineComposeTarget.initial.mode === 'reply'
                              ? `${MAIL_BTN_3D_PRIMARY} translate-y-[1px] brightness-90`
                              : MAIL_BTN_3D_PRIMARY
                          }`}
                          title="Rispondi direttamente in questa finestra"
                        >
                          <Reply className="h-3.5 w-3.5" />
                          Rispondi
                        </button>
                        {shouldShowReplyAll(
                          {
                            from: msg.fromEmail || msg.from,
                            to: msg.to,
                            cc: msg.cc,
                          },
                          userEmail
                        ) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                inlineComposeTarget?.ownerKey === msg.id &&
                                inlineComposeTarget.initial.mode === 'replyAll'
                              ) {
                                setInlineComposeTarget(null);
                              } else {
                                void openInlineMessageAction('replyAll', msg);
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                              inlineComposeTarget?.ownerKey === msg.id &&
                              inlineComposeTarget.initial.mode === 'replyAll'
                                ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE
                                : `${MAIL_BTN_3D_BASE} text-slate-700 dark:text-slate-200`
                            }`}
                            title="Rispondi a tutti direttamente in questa finestra"
                          >
                            <ReplyAll className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                            Rispondi a tutti
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              inlineComposeTarget?.ownerKey === msg.id &&
                              inlineComposeTarget.initial.mode === 'forward'
                            ) {
                              setInlineComposeTarget(null);
                            } else {
                              void openInlineMessageAction('forward', msg);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                            inlineComposeTarget?.ownerKey === msg.id &&
                            inlineComposeTarget.initial.mode === 'forward'
                              ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE
                              : `${MAIL_BTN_3D_BASE} text-slate-700 dark:text-slate-200`
                          }`}
                          title="Inoltra direttamente in questa finestra"
                        >
                          <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Inoltra
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void runPrintDoc({
                              threadSubject: msg.subject,
                              messages: [toPrintableMsgForReader(msg)],
                            })
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Stampa questo singolo messaggio"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Stampa
                        </button>
                        <button
                          type="button"
                          disabled={exportingPdfKey !== null}
                          onClick={() =>
                            void runPdfExport(`msg:${msg.id}`, {
                              threadSubject: msg.subject,
                              messages: [toPrintableMsgForReader(msg)],
                            })
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Esporta questo messaggio in PDF"
                        >
                          {exportingPdfKey === `msg:${msg.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                          )}
                          Stampa PDF
                        </button>
                        <a
                          draggable
                          href={msgExportEntry.msgUrl}
                          download={msgExportEntry.msgName}
                          onDragStart={(e) => startDragGmailExport(e, msg, 'msg')}
                          onClick={(e) => {
                            e.preventDefault();
                            void handleSaveGmailMessageAs(msg, 'msg');
                          }}
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .MSG"
                          className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5" />
                          .MSG
                        </a>
                        <a
                          draggable
                          href={msgExportEntry.emlUrl}
                          download={msgExportEntry.emlName}
                          onDragStart={(e) => startDragGmailExport(e, msg, 'eml')}
                          onClick={(e) => {
                            e.preventDefault();
                            void handleSaveGmailMessageAs(msg, 'eml');
                          }}
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .EML"
                          className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5" />
                          .EML
                        </a>
                      </div>
                    </div>

                    {/* Read Receipt Confirmation Banner (Incoming Disposition-Notification-To / Return-Receipt-To) */}
                    {(() => {
                      const receiptTo = extractFirstEmailAddress(
                        msg.dispositionNotificationTo || msg.returnReceiptTo || ''
                      );
                      const isSelfSender =
                        userEmail &&
                        msg.fromEmail.trim().toLowerCase() === userEmail.trim().toLowerCase();
                      if (!receiptTo || msg.isDraft || isSelfSender) return null;
                      const status = readReceiptStatusByMsg[msg.id];
                      if (status === 'ignored') return null;
                      if (status === 'sent') {
                        return (
                          <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                            <MailCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>Conferma di lettura inviata a {receiptTo}.</span>
                          </div>
                        );
                      }
                      return (
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/85 px-3.5 py-2.5 text-xs dark:border-sky-900/60 dark:bg-sky-950/35">
                          <div className="flex min-w-0 items-center gap-2 text-slate-800 dark:text-slate-100">
                            <MailCheck className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                            <span>
                              Il mittente ha richiesto una <strong>conferma di lettura</strong> ({receiptTo}).
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              disabled={sendingReadReceiptMsgId === msg.id}
                              onClick={() => void handleSendReadReceipt(msg, receiptTo)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1 font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                            >
                              {sendingReadReceiptMsgId === msg.id && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              Invia conferma di lettura
                            </button>
                            <button
                              type="button"
                              disabled={sendingReadReceiptMsgId === msg.id}
                              onClick={() => persistReadReceiptStatus(msg.id, 'ignored')}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              Ignora
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Inline Composer (Rispondi / Rispondi a tutti / Inoltra) inside the same window */}
                    {renderInlineReplyComposer(msg.id)}

                    <IcsInviteCard
                      token={token}
                      message={msg}
                      userEmail={userEmail}
                      userName={userName}
                      onOpenMap={(address, title) =>
                        setOsmMapTarget({ address, title, thread })
                      }
                      onWorkspaceMutated={onWorkspaceMutated}
                      onAuthExpired={onAuthExpired}
                      onNotify={onNotify}
                      onIcsLocationsDetected={(locs) => {
                        setIcsLocationsByThread((prev) => {
                          const existing = prev[thread.id] || [];
                          if (
                            existing.length === locs.length &&
                            existing.every((v, i) => v === locs[i])
                          ) {
                            return prev;
                          }
                          return { ...prev, [thread.id]: locs };
                        });
                      }}
                    />

                    {liveBlockIds.length > 0 && (
                      <div className="my-2 space-y-2">
                        {liveBlockIds.map((blockId) => (
                          <LiveEmailBlockCard
                            key={blockId}
                            blockId={blockId}
                            googleToken={token}
                            userEmail={userEmail}
                            userName={userName}
                            onNotify={(text, kind) =>
                              onNotify(text, kind === 'error' ? 'error' : 'success')
                            }
                          />
                        ))}
                      </div>
                    )}

                    {visibleAttachments.length > 0 && (
                      <div className="mb-4 flex flex-wrap gap-2">
                        {visibleAttachments.map((att) => {
                          const canPreview = isPreviewableAttachment(att.filename, att.mimeType);
                          const convTarget = getOfficeGoogleConversionTarget(
                            att.filename,
                            att.mimeType
                          );
                          const attKey = `${msg.id}:${att.attachmentId}`;
                          const driveFb = driveAttFeedback[attKey];
                          const isMenuOpen = driveMenuAttKey === attKey;
                          const extLabel =
                            (att.filename || '').includes('.')
                              ? (att.filename.split('.').pop() || '').toUpperCase().slice(0, 6)
                              : '';
                          const safeDriveUrl =
                            driveFb?.driveFile?.webViewLink &&
                            /^https?:\/\//i.test(driveFb.driveFile.webViewLink)
                              ? driveFb.driveFile.webViewLink
                              : '';

                          return (
                            <div
                              key={att.attachmentId}
                              className="relative flex flex-col gap-1"
                            >
                              <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                                <button
                                  type="button"
                                  onClick={() =>
                                    canPreview
                                      ? openGmailAttachmentPreview(msg, att)
                                      : handleDownloadAttachment(msg.id, att)
                                  }
                                  className="inline-flex items-center gap-1.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                                  title={
                                    canPreview
                                      ? 'Anteprima PDF/immagine in Zeno'
                                      : 'Scarica allegato'
                                  }
                                >
                                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                  <span className="max-w-[180px] truncate">{att.filename}</span>
                                </button>
                                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  {formatBytes(att.size)}
                                </span>
                                {canPreview && (
                                  <button
                                    type="button"
                                    onClick={() => openGmailAttachmentPreview(msg, att)}
                                    className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                    title="Anteprima diretta in Zeno"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={downloadingAttId === att.attachmentId}
                                  onClick={() => handleDownloadAttachment(msg.id, att)}
                                  className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:text-[#479EF5]"
                                  title="Scarica allegato"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  data-drive-choice-popover={convTarget ? '1' : undefined}
                                  disabled={Boolean(driveFb?.busy)}
                                  aria-expanded={convTarget ? isMenuOpen : undefined}
                                  aria-haspopup={convTarget ? 'menu' : undefined}
                                  onClick={() => {
                                    if (convTarget) {
                                      setDriveMenuAttKey((prev) =>
                                        prev === attKey ? null : attKey
                                      );
                                    } else {
                                      requestSaveAttachmentToDrive(msg.id, att);
                                    }
                                  }}
                                  className="rounded p-1 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                                  title={
                                    convTarget
                                      ? `Salva su Google Drive (originale o converti in ${convTarget.label})`
                                      : 'Salva allegato su Google Drive'
                                  }
                                >
                                  {driveFb?.busy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <HardDriveUpload className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>

                              {convTarget && isMenuOpen && (
                                <div
                                  data-drive-choice-popover="1"
                                  role="menu"
                                  aria-label={`Opzioni Google Drive per ${att.filename}`}
                                  className="absolute right-0 top-full z-30 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() =>
                                      void handleSaveOfficeAttachmentToDrive(msg.id, att, false)
                                    }
                                    className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <HardDriveUpload className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                    <span className="min-w-0">
                                      <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                                        Salva originale
                                      </span>
                                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                        Mantieni formato{extLabel ? ` ${extLabel}` : ' originale'} su Drive
                                      </span>
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() =>
                                      void handleSaveOfficeAttachmentToDrive(msg.id, att, true)
                                    }
                                    className="mt-0.5 flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-sky-50 dark:hover:bg-sky-950/40"
                                  >
                                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                                    <span className="min-w-0">
                                      <span className="block text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                                        Salva e converti in {convTarget.label}
                                      </span>
                                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                        Crea un file nativo modificabile
                                      </span>
                                    </span>
                                  </button>
                                </div>
                              )}

                              {driveFb?.error && (
                                <p className="max-w-[300px] rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[10px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                                  {driveFb.error}
                                </p>
                              )}

                              {driveFb?.driveFile && (
                                <div className="inline-flex max-w-[300px] items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/90 px-2 py-1 text-[10px] text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                                  <span className="truncate font-medium">
                                    {driveFb.driveFile.label}
                                  </span>
                                  {safeDriveUrl && (
                                    <a
                                      href={safeDriveUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex shrink-0 items-center gap-0.5 font-semibold underline hover:opacity-80"
                                    >
                                      Apri in Drive
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {inlinePreviewState?.ownerKey === msg.id && (
                      <InlineAttachmentViewer
                        items={inlinePreviewState.items}
                        index={inlinePreviewState.index}
                        onChangeIndex={(nextIdx) =>
                          setInlinePreviewState((prev) =>
                            prev ? { ...prev, index: nextIdx } : prev
                          )
                        }
                        onClose={() => setInlinePreviewState(null)}
                        onExpandFullscreen={() =>
                          setPreviewState({
                            items: inlinePreviewState.items,
                            initialIndex: inlinePreviewState.index,
                          })
                        }
                        onError={(errMsg) => onNotify(errMsg, 'error')}
                      />
                    )}

                    {(() => {
                      const workspaceDocLinks = extractWorkspaceDocLinksFromMessage(
                        msg.htmlBody,
                        msg.textBody
                      );
                      if (workspaceDocLinks.length === 0) return null;
                      return (
                        <div className="mb-2 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <PanelRightOpen className="h-3 w-3" />
                            Apri qui:
                          </span>
                          {workspaceDocLinks.map((docLink) => {
                            const meta = WORKSPACE_EMBED_META[docLink.kind];
                            const DocIcon =
                              docLink.kind === 'spreadsheets'
                                ? FileSpreadsheet
                                : docLink.kind === 'presentation'
                                ? Presentation
                                : FileText;
                            return (
                              <button
                                key={docLink.key}
                                type="button"
                                onClick={() => setQuickEditWorkspaceLink(docLink)}
                                className={`inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${meta.chipClass}`}
                                title={`Apri "${docLink.label}" (${meta.name}) nel pannello interno`}
                              >
                                <DocIcon className={`h-3.5 w-3.5 shrink-0 ${meta.iconColorClass}`} />
                                <span className="truncate">{docLink.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* White paper container preserves HTML email contrast in both light & dark modes */}
                    <div
                      data-email-paper="1"
                      className="zeno-scroll min-w-0 max-w-full overflow-x-auto rounded-lg bg-white p-3 text-slate-900 [color-scheme:light]"
                    >
                      {sanitizedHtml ? (
                        <div
                          className="email-html-body"
                          onClick={handleEmailBodyWorkspaceLinkClick}
                          dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                        />
                      ) : (
                        <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                          {msg.textBody || msg.snippet}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const layoutVars = {
    '--zeno-mail-folders-w': `${foldersW}px`,
    '--zeno-mail-list-w': `${listW}px`,
    '--zeno-mail-bottom-h': `${bottomHPct}%`,
  } as React.CSSProperties;

  const effectiveReadingLayout: ReadingPaneLayout = isMobile ? 'right' : readingPaneLayout;
  const selectFolderFromAside = (folderId: string) => {
    setActivePstConsultation(null);
    setActiveFolder(folderId);
    if (isMobile) setMobileFoldersOpen(false);
  };

  useEffect(() => {
    if (targetFolderRequest?.folderId) {
      selectFolderFromAside(targetFolderRequest.folderId);
    }
  }, [targetFolderRequest]);

  return (
    <div
      ref={containerRef}
      style={layoutVars}
      onDragEnter={(e) => {
        if (
          !e.dataTransfer?.types?.includes(ZENO_MAIL_MIME) &&
          e.dataTransfer?.types?.includes('Files')
        ) {
          localEmailDropCounterRef.current += 1;
          setIsDroppingLocalEmailFile(true);
        }
      }}
      onDragOver={(e) => {
        if (
          !e.dataTransfer?.types?.includes(ZENO_MAIL_MIME) &&
          e.dataTransfer?.types?.includes('Files')
        ) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={() => {
        if (localEmailDropCounterRef.current > 0) {
          localEmailDropCounterRef.current -= 1;
          if (localEmailDropCounterRef.current === 0) {
            setIsDroppingLocalEmailFile(false);
          }
        }
      }}
      onDrop={(e) => {
        localEmailDropCounterRef.current = 0;
        setIsDroppingLocalEmailFile(false);
        if (e.dataTransfer?.types?.includes(ZENO_MAIL_MIME)) return;
        const droppedFiles = Array.from(e.dataTransfer?.files || []);
        const emailFile = droppedFiles.find((f) => /\.(msg|eml)$/i.test(f.name));
        if (emailFile) {
          e.preventDefault();
          void handleOpenMsgFile(emailFile);
        }
      }}
      className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]"
    >
      {isDroppingLocalEmailFile && (
        <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#0F6CBD] bg-sky-50/90 backdrop-blur-xs dark:border-[#479EF5] dark:bg-slate-900/90">
          <div className="rounded-xl bg-white px-5 py-4 text-center shadow-lg dark:bg-slate-800">
            <FolderOpen className="mx-auto h-7 w-7 text-[#0F6CBD] dark:text-[#479EF5]" />
            <p className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
              Rilascia qui il file .MSG o .EML per aprirlo in Zeno
            </p>
          </div>
        </div>
      )}
      {/* Mobile Compact Mail Toolbar OR Desktop Contextual Ribbon */}
      {isMobile ? (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setMobileFoldersOpen(true)}
              className="inline-flex min-h-[40px] min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Menu className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="truncate">{activeFolderTitle}</span>
              {(labelById.get(activeFolder)?.threadsUnread || 0) > 0 && (
                <span className="rounded bg-[#0F6CBD]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                  {labelById.get(activeFolder)?.threadsUnread}
                </span>
              )}
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setPeopleViewOpen(false);
                    onChangeMailViewMode('classic');
                  }}
                  className={`rounded px-2 py-1 text-[11px] font-semibold ${
                    !peopleViewOpen && mailViewMode === 'classic'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Classica
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPeopleViewOpen(false);
                    setActivePstConsultation(null);
                    onChangeMailViewMode('gmail');
                    if (activeFolder !== 'INBOX') setActiveFolder('INBOX');
                  }}
                  className={`rounded px-2 py-1 text-[11px] font-semibold ${
                    !peopleViewOpen && mailViewMode === 'gmail'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  Gmail
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivePstConsultation(null);
                    setPeopleViewOpen(true);
                  }}
                  className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-semibold ${
                    peopleViewOpen
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  People
                </button>
              </div>

              <button
                type="button"
                onClick={refreshAll}
                disabled={loadingList}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                title="Aggiorna"
                aria-label="Aggiorna"
              >
                <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
              </button>
              <div ref={moreActionsMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    if (!showMoreActionsMenu) {
                      openToolbarMenuPositioned('more', moreActionsMenuRef.current, 208, true);
                    }
                    setShowMoreActionsMenu((v) => !v);
                  }}
                  aria-expanded={showMoreActionsMenu}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                  title="Altre azioni"
                  aria-label="Altre azioni"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
                {showMoreActionsMenu &&
                  typeof document !== 'undefined' &&
                  (() => {
                    const pos =
                      toolbarMenuPos.more ??
                      computeToolbarMenuPos(moreActionsMenuRef.current, 208, true);
                    if (!pos) return null;
                    return createPortal(
                      <div
                        ref={moreActionsPortalRef}
                        style={{
                          position: 'fixed',
                          top: pos.top,
                          bottom: pos.bottom,
                          left: pos.left,
                          width: pos.width,
                          maxHeight: pos.maxHeight,
                          zIndex: 9999,
                        }}
                        className="zeno-scroll overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreActionsMenu(false);
                            setMailMergeOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-slate-700"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          Mail Merge
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreActionsMenu(false);
                            msgOpenInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <FolderOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Apri .MSG / .EML
                        </button>
                        <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreActionsMenu(false);
                            setAppInfoOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <Info className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Info e aggiornamento
                        </button>
                      </div>,
                      document.body
                    );
                  })()}
              </div>
            </div>
          </div>

          {targetThreadIds.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {checkedIds.length > 0 && (
                <span className="mr-1 shrink-0 text-[11px] font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                  {checkedIds.length} sel.
                </span>
              )}
              <button
                type="button"
                onClick={() => requestTrash(targetThreadIds)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-red-600 dark:text-red-400 ${MAIL_BTN_3D_BASE}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Elimina
              </button>
              <button
                type="button"
                onClick={() => requestArchive(targetThreadIds)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 ${MAIL_BTN_3D_BASE}`}
              >
                <Archive className="h-3.5 w-3.5" />
                Archivia
              </button>
              <button
                type="button"
                onClick={() => {
                  const selected = visibleThreads.filter((t) => targetThreadIds.includes(t.id));
                  if (selected.length > 0) openSnoozePicker(selected);
                }}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 ${MAIL_BTN_3D_BASE}`}
              >
                <AlarmClock className="h-3.5 w-3.5" />
                Posticipa
              </button>
              <button
                type="button"
                onClick={() => requestToggleRead(targetThreadIds, activeAnyUnread)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
              >
                {activeAnyUnread ? <MailOpen className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
                {activeAnyUnread ? 'Letto' : 'Da leggere'}
              </button>
              <button
                type="button"
                onClick={() => setPstTransferModalState({ itemIds: targetThreadIds })}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-[#0F6CBD] dark:text-[#479EF5] ${MAIL_BTN_3D_BASE}`}
              >
                <Archive className="h-3.5 w-3.5" />
                In .PST
              </button>
            </div>
          )}
        </div>
      ) : (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleFolders}
            aria-label={isFoldersCollapsed ? 'Mostra colonna cartelle' : 'Nascondi colonna cartelle'}
            aria-pressed={!isFoldersCollapsed}
            title={isFoldersCollapsed ? 'Mostra colonna cartelle' : 'Nascondi colonna cartelle'}
            className={`mr-0.5 hidden shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white md:inline-flex ${MAIL_BTN_3D_BASE}`}
          >
            {isFoldersCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              onOpenCompose({
                mode: 'new',
                to: '',
                subject: '',
              })
            }
            className={`mr-1 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold ${MAIL_BTN_3D_PRIMARY}`}
          >
            <PenSquare className="h-3.5 w-3.5" />
            Nuova email
          </button>

          <button
            type="button"
            disabled={!activeMessage}
            onClick={() => activeMessage && void openInlineMessageAction('reply', activeMessage)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold ${
              activeMessage ? MAIL_BTN_3D_PRIMARY : MAIL_BTN_PRIMARY_DISABLED
            }`}
            title="Rispondi all'email attiva"
          >
            <Reply className="h-3.5 w-3.5" />
            <span>Rispondi</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestArchive(targetThreadIds)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
            title="Archivia"
          >
            <Archive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">Archivia</span>
          </button>

          <button
            type="button"
            disabled={targetThreadIds.length === 0}
            onClick={() => requestTrash(targetThreadIds)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
            title="Elimina"
          >
            <Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
            <span className="hidden sm:inline">Elimina</span>
          </button>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-800" />

          {/* [1] Overflow Actions Menu ("Altro") */}
          <div ref={moreActionsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowViewsMenu(false);
                setShowMoveMenu(false);
                setShowTagMenu(false);
                setShowArchivesMenu(false);
                if (!showMoreActionsMenu) {
                  openToolbarMenuPositioned('more', moreActionsMenuRef.current, 240, false);
                }
                setShowMoreActionsMenu((v) => !v);
              }}
              aria-expanded={showMoreActionsMenu}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium ${
                showMoreActionsMenu
                  ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE
                  : `${MAIL_BTN_3D_BASE} text-slate-700 dark:text-slate-200`
              }`}
              title="Altre azioni email, organizzazione e strumenti"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
              <span>Altro</span>
              <ChevronDown className="h-3 w-3" />
            </button>

            {showMoreActionsMenu &&
              typeof document !== 'undefined' &&
              (() => {
                const pos =
                  toolbarMenuPos.more ??
                  computeToolbarMenuPos(moreActionsMenuRef.current, 240, false);
                if (!pos) return null;
                return createPortal(
                  <div
                    ref={moreActionsPortalRef}
                    style={{
                      position: 'fixed',
                      top: pos.top,
                      bottom: pos.bottom,
                      left: pos.left,
                      width: pos.width,
                      maxHeight: pos.maxHeight,
                      zIndex: 9999,
                    }}
                    className="zeno-scroll overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                {activeMessage &&
                  shouldShowReplyAll(
                    {
                      from: activeMessage.fromEmail || activeMessage.from,
                      to: activeMessage.to,
                      cc: activeMessage.cc,
                    },
                    userEmail
                  ) && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActionsMenu(false);
                        void openInlineMessageAction('replyAll', activeMessage);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <ReplyAll className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Rispondi a tutti
                    </button>
                  )}
                <button
                  type="button"
                  disabled={!activeMessage}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    if (activeMessage) void openInlineMessageAction('forward', activeMessage);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Inoltra
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />

                <button
                  type="button"
                  disabled={targetThreadIds.length === 0}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    const selected = visibleThreads.filter((t) => targetThreadIds.includes(t.id));
                    if (selected.length > 0) openSnoozePicker(selected);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <AlarmClock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  Posticipa
                </button>
                <button
                  type="button"
                  disabled={targetThreadIds.length === 0}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    requestToggleRead(targetThreadIds, activeAnyUnread);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {activeAnyUnread ? (
                    <MailOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  ) : (
                    <Mail className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  )}
                  {activeAnyUnread ? 'Segna come letto' : 'Segna da leggere'}
                </button>
                <button
                  type="button"
                  disabled={targetThreadIds.length === 0}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    requestSpam(targetThreadIds);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  Segna come indesiderata
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />

                <button
                  type="button"
                  disabled={targetThreadIds.length === 0}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setShowTagMenu(false);
                    setShowArchivesMenu(false);
                    openToolbarMenuPositioned(
                      'move',
                      moreActionsMenuRef.current,
                      240,
                      isMobile,
                      360
                    );
                    setShowMoveMenu(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <span className="flex items-center gap-2">
                    <FolderInput className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                    Sposta in...
                  </span>
                  <ChevronRight className="h-3 w-3 text-slate-500" />
                </button>
                <button
                  type="button"
                  disabled={targetThreadIds.length === 0}
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setShowMoveMenu(false);
                    setShowArchivesMenu(false);
                    openToolbarMenuPositioned(
                      'tag',
                      moreActionsMenuRef.current,
                      240,
                      isMobile,
                      380
                    );
                    setShowTagMenu(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <span className="flex items-center gap-2">
                    <Tag className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Tag / Categorie...
                  </span>
                  <ChevronRight className="h-3 w-3 text-slate-500" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setShowMoveMenu(false);
                    setShowTagMenu(false);
                    setArchivesMenuArchiveId(activePstConsultation?.archiveId || null);
                    if (activePstConsultation?.archiveId) {
                      void ensureHydratedPstArchive(activePstConsultation.archiveId);
                    }
                    openToolbarMenuPositioned(
                      'archives',
                      moreActionsMenuRef.current,
                      320,
                      isMobile,
                      460
                    );
                    setShowArchivesMenu(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <span className="flex items-center gap-2">
                    <Database className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Archivi .PST...
                  </span>
                  {savedPstArchives.length > 0 && (
                    <span className="font-mono text-[10px] font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                      {savedPstArchives.length}
                    </span>
                  )}
                </button>

                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />

                <button
                  type="button"
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setMailMergeOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-slate-700"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Mail Merge (da Google Sheet)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    msgOpenInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Apri file .MSG / .EML
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setShortcutsHelpOpen((v) => !v);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Keyboard className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                  Scorciatoie da tastiera (?)
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreActionsMenu(false);
                    setAppInfoOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Info className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                  Info e aggiornamento
                </button>
                  </div>,
                  document.body
                );
              })()}
          </div>

          {/* Anchor containers for existing Move / Tag / Archives .PST popovers */}
          <div ref={moveMenuRef} className="relative">
            {showMoveMenu &&
              typeof document !== 'undefined' &&
              (() => {
                const pos =
                  toolbarMenuPos.move ??
                  computeToolbarMenuPos(moreActionsMenuRef.current, 240, isMobile, 360);
                if (!pos) return null;
                return createPortal(
                  <div
                    ref={movePortalRef}
                    style={{
                      position: 'fixed',
                      top: pos.top,
                      bottom: pos.bottom,
                      left: pos.left,
                      width: pos.width,
                      maxHeight: pos.maxHeight,
                      zIndex: 9999,
                    }}
                    className="zeno-scroll overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                {activeFolder !== 'INBOX' && (
                  <button
                    type="button"
                    onClick={() => handleMoveThreadsToInbox(targetThreadIds)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Inbox className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    <span>Posta in arrivo</span>
                  </button>
                )}
                {activeFolder !== 'ARCHIVE' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoveMenu(false);
                      requestArchive(targetThreadIds);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Archive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Archivio</span>
                  </button>
                )}
                {activeFolder !== 'TRASH' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoveMenu(false);
                      requestTrash(targetThreadIds);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    <span>Posta eliminata</span>
                  </button>
                )}
                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                {userFolderLabels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">Nessuna cartella personalizzata</p>
                ) : (
                  userFolderLabels.map((lbl) => (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => moveThreadsToLabel(lbl)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Folder className="h-3.5 w-3.5 text-slate-400" />
                      <span className="truncate">{lbl.name}</span>
                    </button>
                  ))
                )}
                <div className="my-1 border-t border-slate-100 dark:border-slate-700" />
                <button
                  type="button"
                  onClick={() => {
                    setShowMoveMenu(false);
                    setPstTransferModalState({ itemIds: targetThreadIds });
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-700"
                >
                  <Archive className="h-3.5 w-3.5" />
                  <span>Sposta in archivio .PST...</span>
                </button>
                  </div>,
                  document.body
                );
              })()}
          </div>

          {/* Tag / Category Dropdown Anchor */}
          <div ref={tagMenuRef} className="relative">
            {showTagMenu &&
              typeof document !== 'undefined' &&
              (() => {
                const pos =
                  toolbarMenuPos.tag ??
                  computeToolbarMenuPos(moreActionsMenuRef.current, 240, isMobile, 380);
                if (!pos) return null;
                return createPortal(
                  <div
                    ref={tagPortalRef}
                    style={{
                      position: 'fixed',
                      top: pos.top,
                      bottom: pos.bottom,
                      left: pos.left,
                      width: pos.width,
                      maxHeight: pos.maxHeight,
                      zIndex: 9999,
                    }}
                    className="zeno-scroll overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                {userTagLabels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-slate-500">
                    Nessun tag creato. Creane uno sotto:
                  </p>
                ) : (
                  userTagLabels.map((lbl) => {
                    const firstTarget = threads.find((x) => x.id === targetThreadIds[0]);
                    const hasTag = firstTarget
                      ? (firstTarget.labelIds || firstTarget.lastMessage.labelIds || []).includes(
                          lbl.id
                        )
                      : false;
                    const dot = lbl.color?.backgroundColor || '#4986e7';
                    return (
                      <button
                        key={lbl.id}
                        type="button"
                        onClick={() => {
                          setShowTagMenu(false);
                          requestToggleTag(targetThreadIds, lbl, !hasTag);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dot }}
                          />
                          <span className="truncate">{getTagDisplayName(lbl.name)}</span>
                        </span>
                        {hasTag && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                        )}
                      </button>
                    );
                  })
                )}
                <div className="mt-1 border-t border-slate-100 p-2 dark:border-slate-700">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void requestCreateTag();
                        }
                      }}
                      placeholder="Nuovo tag..."
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={!newTagName.trim()}
                      onClick={() => void requestCreateTag()}
                      className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                    >
                      +
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1">
                    {ZENO_TAG_PALETTE.map((c, idx) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => setNewTagColorIdx(idx)}
                        title={c.name}
                        style={{ backgroundColor: c.bg }}
                        className={`h-3.5 w-3.5 rounded-full transition-transform ${
                          newTagColorIdx === idx
                            ? 'scale-110 ring-2 ring-slate-900 ring-offset-1 dark:ring-white'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                  </div>,
                  document.body
                );
              })()}
          </div>

          {/* Archivi (.PST) Quick Consultation & Move Dropdown Anchor */}
          <div ref={archivesMenuRef} className="relative">
            {showArchivesMenu &&
              typeof document !== 'undefined' &&
              (() => {
                const pos =
                  toolbarMenuPos.archives ??
                  computeToolbarMenuPos(moreActionsMenuRef.current, 320, isMobile, 460);
                if (!pos) return null;
                return createPortal(
                  <div
                    ref={archivesPortalRef}
                    style={{
                      position: 'fixed',
                      top: pos.top,
                      bottom: pos.bottom,
                      left: pos.left,
                      width: pos.width,
                      maxHeight: pos.maxHeight,
                      zIndex: 9999,
                    }}
                    className="zeno-scroll overflow-y-auto overflow-x-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                {targetThreadIds.length > 0 && !activePstConsultation && (
                  <div className="border-b border-slate-100 bg-sky-50/70 p-2 dark:border-slate-700 dark:bg-sky-950/30">
                    <button
                      type="button"
                      onClick={() => {
                        setShowArchivesMenu(false);
                        setPstTransferModalState({
                          itemIds: targetThreadIds,
                          preselectedArchiveId: archivesMenuArchiveId || undefined,
                        });
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Sposta / Copia {targetThreadIds.length} email in .PST...
                    </button>
                  </div>
                )}

                {!archivesMenuArchiveId ? (
                  <div>
                    <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 dark:border-slate-700">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                        Archivi .PST
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowNewPstInlineInput((v) => !v)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-700"
                        >
                          <Plus className="h-3 w-3" />
                          Nuovo .PST
                        </button>
                        <button
                          type="button"
                          disabled={importingPstFile}
                          onClick={() => pstMenuImportInputRef.current?.click()}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-700"
                        >
                          <Upload className="h-3 w-3" />
                          {importingPstFile ? 'Lettura...' : 'Importa'}
                        </button>
                      </div>
                    </div>

                    <input
                      ref={pstMenuImportInputRef}
                      type="file"
                      accept=".pst"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportPstFromMail(f);
                        if (pstMenuImportInputRef.current) pstMenuImportInputRef.current.value = '';
                      }}
                    />

                    {showNewPstInlineInput && (
                      <div className="flex items-center gap-1 border-b border-slate-100 p-2 dark:border-slate-700">
                        <input
                          type="text"
                          value={newPstInlineName}
                          onChange={(e) => setNewPstInlineName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleCreateZenoPstFromMail(newPstInlineName, true);
                            }
                          }}
                          placeholder="Nome nuovo archivio .PST..."
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!newPstInlineName.trim()}
                          onClick={() => void handleCreateZenoPstFromMail(newPstInlineName, true)}
                          className="rounded bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                        >
                          Crea
                        </button>
                      </div>
                    )}

                    <div className="zeno-scroll max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-700">
                      {savedPstArchives.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                          <p>Nessun archivio .PST salvato su questo PC.</p>
                          <p className="mt-1 text-[11px]">
                            Crea un nuovo .PST o importa un file Outlook .pst.
                          </p>
                        </div>
                      ) : (
                        savedPstArchives.map((arch) => (
                          <button
                            key={arch.id}
                            type="button"
                            onClick={() => {
                              setArchivesMenuArchiveId(arch.id);
                              void ensureHydratedPstArchive(arch.id);
                            }}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-700"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                {arch.filename}
                              </p>
                              <p className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                {arch.kind === 'zeno' ? 'Archivio Zeno' : 'Importato'} ·{' '}
                                {formatPstSize(arch.sizeBytes)}
                              </p>
                            </div>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  (() => {
                    const activeMeta = savedPstArchives.find((a) => a.id === archivesMenuArchiveId);
                    const hydrated = hydratedPstCache[archivesMenuArchiveId];
                    const isLoadingThis = loadingPstArchiveId === archivesMenuArchiveId;
                    const folderEntries = hydrated ? flattenPstFolderTree(hydrated.rootFolder) : [];
                    return (
                      <div>
                        <div className="flex items-center justify-between gap-1 border-b border-slate-100 px-2.5 py-2 dark:border-slate-700">
                          <button
                            type="button"
                            onClick={() => {
                              setArchivesMenuArchiveId(null);
                              setShowNewPstFolderInlineInput(false);
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-700"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            Archivi
                          </button>
                          <span className="truncate text-xs font-bold text-slate-800 dark:text-slate-100">
                            {activeMeta?.filename || 'Archivio'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowNewPstFolderInlineInput((v) => !v)}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-700"
                            title="Nuova cartella in questo .PST"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {showNewPstFolderInlineInput && hydrated && (
                          <div className="flex items-center gap-1 border-b border-slate-100 p-2 dark:border-slate-700">
                            <input
                              type="text"
                              value={newPstFolderInlineName}
                              onChange={(e) => setNewPstFolderInlineName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const clean = newPstFolderInlineName.trim();
                                  if (!clean) return;
                                  void createFolderInPstArchive(
                                    hydrated.id,
                                    hydrated.rootFolder.id,
                                    clean
                                  )
                                    .then(() => {
                                      setNewPstFolderInlineName('');
                                      setShowNewPstFolderInlineInput(false);
                                      return ensureHydratedPstArchive(hydrated.id, true);
                                    })
                                    .catch((err) =>
                                      onNotify(
                                        err instanceof Error
                                          ? err.message
                                          : 'Impossibile creare la cartella.',
                                        'error'
                                      )
                                    );
                                }
                              }}
                              placeholder="Nuova cartella nel .PST..."
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={!newPstFolderInlineName.trim()}
                              onClick={() => {
                                const clean = newPstFolderInlineName.trim();
                                if (!clean) return;
                                void createFolderInPstArchive(
                                  hydrated.id,
                                  hydrated.rootFolder.id,
                                  clean
                                )
                                  .then(() => {
                                    setNewPstFolderInlineName('');
                                    setShowNewPstFolderInlineInput(false);
                                    return ensureHydratedPstArchive(hydrated.id, true);
                                  })
                                  .catch((err) =>
                                    onNotify(
                                      err instanceof Error
                                        ? err.message
                                        : 'Impossibile creare la cartella.',
                                      'error'
                                    )
                                  );
                              }}
                              className="rounded bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              Crea
                            </button>
                          </div>
                        )}

                        <div className="zeno-scroll max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-700">
                          {isLoadingThis && !hydrated ? (
                            <div className="flex items-center justify-center gap-2 p-5 text-xs text-slate-500">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                              Apertura cartelle .PST...
                            </div>
                          ) : folderEntries.length === 0 ? (
                            <p className="p-4 text-center text-xs text-slate-500">
                              Nessuna cartella trovata in questo .PST.
                            </p>
                          ) : (
                            folderEntries.map(({ node, depth }) => {
                              const isCurrent =
                                activePstConsultation?.archiveId === hydrated.id &&
                                activePstConsultation?.folderId === node.id;
                              return (
                                <div
                                  key={node.id}
                                  className={`group/pstfolder flex items-center justify-between pr-2 transition-colors ${
                                    isCurrent
                                      ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                                      : 'hover:bg-sky-50/70 dark:hover:bg-slate-700/70'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => void openPstConsultation(hydrated.id, node.id)}
                                    style={{ paddingLeft: `${Math.min(depth, 4) * 12 + 12}px` }}
                                    className="flex min-w-0 flex-1 items-center justify-between py-2 text-left text-xs text-slate-700 dark:text-slate-200"
                                  >
                                    <span className="flex min-w-0 items-center gap-2">
                                      <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                      <span className="truncate">{node.name}</span>
                                    </span>
                                    <span className="ml-2 font-mono text-[11px] text-slate-400 tabular-nums">
                                      {node.emailCount}
                                    </span>
                                  </button>
                                  {targetThreadIds.length > 0 && !activePstConsultation && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setShowArchivesMenu(false);
                                        setPstTransferModalState({
                                          itemIds: targetThreadIds,
                                          preselectedArchiveId: hydrated.id,
                                          preselectedFolderId: node.id,
                                        });
                                      }}
                                      className="ml-1 hidden shrink-0 rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-semibold text-white group-hover/pstfolder:inline-flex"
                                      title="Sposta qui le email selezionate"
                                    >
                                      Sposta qui
                                    </button>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })()
                )}
                  </div>,
                  document.body
                );
              })()}
          </div>

          <input
            ref={msgOpenInputRef}
            type="file"
            accept=".msg,.eml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleOpenMsgFile(f);
              if (msgOpenInputRef.current) msgOpenInputRef.current.value = '';
            }}
          />
        </div>

        {/* Right Ribbon Controls: Compact View Dropdown & Always-Visible Refresh */}
        <div className="flex items-center gap-2">
          <div ref={viewsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowMoreActionsMenu(false);
                setShowMoveMenu(false);
                setShowTagMenu(false);
                setShowArchivesMenu(false);
                if (!showViewsMenu) {
                  openToolbarMenuPositioned('views', viewsMenuRef.current, 240, true);
                }
                setShowViewsMenu((v) => !v);
              }}
              aria-expanded={showViewsMenu}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                showViewsMenu
                  ? MAIL_BTN_3D_SPECIAL_RED_ACTIVE
                  : `${MAIL_BTN_3D_BASE} text-slate-700 dark:text-slate-200`
              }`}
              title="Cambia vista (Classica, Gmail, People View, Conversazioni, Riquadro di lettura)"
            >
              {peopleViewOpen ? (
                <Users className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              ) : mailViewMode === 'gmail' ? (
                <LayoutGrid className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              ) : (
                <List className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              )}
              <span>
                {peopleViewOpen
                  ? 'People View'
                  : mailViewMode === 'gmail'
                  ? 'Gmail'
                  : 'Classica'}
              </span>
              <ChevronDown className="h-3 w-3" />
            </button>

            {showViewsMenu &&
              typeof document !== 'undefined' &&
              (() => {
                const pos =
                  toolbarMenuPos.views ??
                  computeToolbarMenuPos(viewsMenuRef.current, 240, true);
                if (!pos) return null;
                return createPortal(
                  <div
                    ref={viewsPortalRef}
                    style={{
                      position: 'fixed',
                      top: pos.top,
                      bottom: pos.bottom,
                      left: pos.left,
                      width: pos.width,
                      maxHeight: pos.maxHeight,
                      zIndex: 9999,
                    }}
                    className="zeno-scroll overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800"
                  >
                <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Modalità posta
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowViewsMenu(false);
                    setPeopleViewOpen(false);
                    onChangeMailViewMode('classic');
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                    !peopleViewOpen && mailViewMode === 'classic'
                      ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <List className="h-3.5 w-3.5" />
                    Classica (cartelle)
                  </span>
                  {!peopleViewOpen && mailViewMode === 'classic' && <Check className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowViewsMenu(false);
                    setPeopleViewOpen(false);
                    setActivePstConsultation(null);
                    onChangeMailViewMode('gmail');
                    if (activeFolder !== 'INBOX') setActiveFolder('INBOX');
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                    !peopleViewOpen && mailViewMode === 'gmail'
                      ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Gmail (categorie)
                  </span>
                  {!peopleViewOpen && mailViewMode === 'gmail' && <Check className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowViewsMenu(false);
                    setActivePstConsultation(null);
                    setPeopleViewOpen(true);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                    peopleViewOpen
                      ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Users className="h-3.5 w-3.5" />
                    People View
                  </span>
                  {peopleViewOpen && <Check className="h-3.5 w-3.5" />}
                </button>

                {onChangeMailConversationView && (
                  <>
                    <div className="my-1.5 border-t border-slate-100 dark:border-slate-700" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowViewsMenu(false);
                        onChangeMailConversationView(!mailConversationView);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <span className="flex items-center gap-2">
                        <MessagesSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                        Raggruppa conversazioni
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-100">
                        {mailConversationView ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </>
                )}

                <div className="my-1.5 border-t border-slate-100 dark:border-slate-700" />
                <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Riquadro di lettura
                </p>
                <div className="grid grid-cols-3 gap-1 px-1 pb-0.5">
                  {[
                    { id: 'right' as const, icon: PanelRight, label: 'Destra' },
                    { id: 'bottom' as const, icon: PanelBottom, label: 'Basso' },
                    { id: 'hidden' as const, icon: EyeOff, label: 'Nascosto' },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setShowViewsMenu(false);
                          onChangeReadingPaneLayout(opt.id);
                        }}
                        className={`flex flex-col items-center gap-0.5 rounded-lg px-1.5 py-1.5 text-[10px] font-semibold transition-colors ${
                          readingPaneLayout === opt.id
                            ? 'bg-sky-50 text-[#0F6CBD] ring-1 ring-[#0F6CBD]/30 dark:bg-sky-950/60 dark:text-[#479EF5]'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                  </div>,
                  document.body
                );
              })()}
          </div>

          <button
            type="button"
            onClick={refreshAll}
            disabled={loadingList}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
            title="Invia e ricevi (Aggiorna)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Aggiorna</span>
          </button>
        </div>
      </div>
      )}

      {/* Main Workspace: Isolated People View OR Existing 3-Pane Outlook Workspace */}
      {peopleViewOpen ? (
        <PeopleView
          isMobile={isMobile}
          threads={(() => {
            const classicInboxKey = `INBOX|classic|${mailConversationView ? 'conv' : 'flat'}|primary|`;
            const baseThreads =
              threads.length > 0
                ? threads
                : lastLoadedInboxThreadsRef.current.length > 0
                  ? lastLoadedInboxThreadsRef.current
                  : folderCacheRef.current.get(classicInboxKey)?.threads || [];
            return baseThreads.map((t) => {
              const cached = threadCacheRef.current.get(itemCacheKey(t.id));
              return cached && (cached.messages?.length || 0) >= (t.messages?.length || 0)
                ? cached
                : t;
            });
          })()}
          userEmail={userEmail}
          selfPhotoUrl={selfPhotoUrl}
          contacts={contacts}
          lifecycles={lifecycles}
          followUps={followUpItems}
          collabDrafts={collabDrafts}
          presenceByEmail={presenceByEmail}
          onSendInlineReply={handleSendPeopleInlineReply}
          onComposeReply={(req: PeopleReplyRequest) => {
            if (req.useCollabDraft && req.existingCollabDraft && onOpenCollabDraft) {
              onOpenCollabDraft(req.existingCollabDraft);
              return;
            }
            const rawThreadId = (req.threadId || req.message.threadId || '').trim();
            const resolvedThreadId = rawThreadId.startsWith('thread:')
              ? rawThreadId.slice('thread:'.length).trim()
              : rawThreadId;

            // Keep reply message (In-Reply-To / References) strictly aligned with resolvedThreadId
            let alignedMessage = req.message;
            if (
              resolvedThreadId &&
              req.message.threadId &&
              req.message.threadId !== resolvedThreadId
            ) {
              const matchedThread =
                threadCacheRef.current.get(itemCacheKey(resolvedThreadId)) ||
                threads.find((t) => t.id === resolvedThreadId);
              if (matchedThread) {
                const threadMsgs = matchedThread.messages?.length
                  ? matchedThread.messages
                  : matchedThread.lastMessage
                    ? [matchedThread.lastMessage]
                    : [];
                const latestIncomingInThread = [...threadMsgs]
                  .reverse()
                  .find((m) => !m.fromEmail || !isSelfEmailAddress(m.fromEmail, selfEmailSet));
                alignedMessage = latestIncomingInThread || matchedThread.lastMessage || req.message;
              }
            }

            // Reuse existing compose/send engine passing explicit threadId & aligned RFC headers
            // (resolveReplyRecipients inside buildReplyCompose handles SENT/self messages accurately)
            void buildReplyCompose(
              req.mode,
              {
                ...alignedMessage,
                threadId: resolvedThreadId,
              },
              req.bodyText || undefined
            );
          }}
          onOpenCollabDraft={onOpenCollabDraft}
          onOpenLifecycleCase={onOpenLifecycleCase}
          onStartChat={onStartChat}
          onDownloadAttachment={(messageId, att) => {
            void handleDownloadAttachment(messageId, att);
          }}
          onSetThreadsReadState={handleSetPeopleThreadsReadState}
          onClosePeopleView={() => setPeopleViewOpen(false)}
          onOpenThreadInStandardView={(threadId) => {
            const cleanThreadId = (threadId || '').trim();
            setPeopleViewOpen(false);
            setActivePstConsultation(null);
            setOpenedMsgEmail(null);
            setInlinePreviewState(null);
            setQuickReplyTarget(null);
            setInlineComposeTarget(null);
            if (!cleanThreadId) return;

            autoReadCancelledRef.current = null;
            setSelectedThreadId(cleanThreadId);
            selectedThreadIdRef.current = cleanThreadId;
            setThreadSummary(null);

            const existing =
              threads.find((t) => t.id === cleanThreadId) ||
              threadCacheRef.current.get(itemCacheKey(cleanThreadId));
            if (existing) {
              void handleSelectThread(existing);
              return;
            }
            void handleOpenThreadFromRecap(cleanThreadId);
          }}
        />
      ) : (
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Pane 1: Folders Tree + Gruppi (Desktop Sidebar OR Mobile Slide-Over Drawer) */}
        {((!isMobile && !isFoldersCollapsed) || (isMobile && mobileFoldersOpen)) && (
        <>
        {isMobile && mobileFoldersOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileFoldersOpen(false)}
          />
        )}
        <aside
          className={
            isMobile
              ? 'zeno-no-scrollbar pt-safe pb-safe fixed inset-y-0 left-0 z-50 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto overscroll-contain border-r border-slate-200 bg-[#F8FAFC] p-3 pb-16 shadow-2xl dark:border-slate-800 dark:bg-slate-900'
              : 'zeno-no-scrollbar hidden h-full min-h-0 shrink-0 overflow-y-auto overscroll-contain border-r border-slate-200 bg-[#F8FAFC] p-2.5 pb-12 dark:border-slate-800 dark:bg-slate-900/80 md:block md:w-[var(--zeno-mail-folders-w)]'
          }
        >
          {isMobile && (
            <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-800">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Cartelle &amp; Etichette
              </span>
              <button
                type="button"
                onClick={() => setMobileFoldersOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                aria-label="Chiudi cartelle"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div className="mb-3">
            <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Cartelle
            </p>
            <div className="mt-0.5 space-y-0.5">
              {SYSTEM_FOLDERS.map((f) => {
                const Icon = f.icon;
                const unread = labelById.get(f.id)?.threadsUnread || 0;
                const active = activeFolder === f.id;
                const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(f.id);
                const isDropHover = dragOverFolderId === f.id;
                return (
                  <React.Fragment key={f.id}>
                    <button
                      type="button"
                      onClick={() => selectFolderFromAside(f.id)}
                      {...getFolderDropProps(f.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                        isDropHover
                          ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                          : active
                          ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                          : isDropTarget
                          ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                          : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{f.label}</span>
                      </span>
                      {unread > 0 && (
                        <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                          {unread}
                        </span>
                      )}
                    </button>
                    {f.id === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => selectFolderFromAside(COLLAB_DRAFTS_FOLDER_ID)}
                        title="Bozze email in co-authoring in tempo reale con colleghi del dominio"
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                          activeFolder === COLLAB_DRAFTS_FOLDER_ID
                            ? 'bg-orange-100/90 font-semibold text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                            : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Users className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                          <span className="truncate">Bozze condivise</span>
                        </span>
                        {activeCollabDraftCount > 0 && (
                          <span className="ml-2 font-mono text-[11px] font-semibold text-orange-600 tabular-nums dark:text-orange-400">
                            {activeCollabDraftCount}
                          </span>
                        )}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}

              <button
                type="button"
                onClick={() => selectFolderFromAside(SOLE_TO_ME_FOLDER_ID)}
                title="Email in cui sei l'unico destinatario nel campo A: (anche se altri sono in CC o BCC)"
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === SOLE_TO_ME_FOLDER_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <UserCheck className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="truncate">Solo per me</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => selectFolderFromAside(SCHEDULED_FOLDER_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === SCHEDULED_FOLDER_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span className="truncate">Programmate</span>
                </span>
                {scheduledJobs.length > 0 && (
                  <span className="ml-2 font-mono text-[11px] font-semibold text-[#0F6CBD] tabular-nums dark:text-[#479EF5]">
                    {scheduledJobs.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectFolderFromAside(SNOOZED_FOLDER_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === SNOOZED_FOLDER_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <AlarmClock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="truncate">Posticipate</span>
                </span>
                {snoozedItems.length > 0 && (
                  <span className="ml-2 font-mono text-[11px] font-semibold text-amber-600 tabular-nums dark:text-amber-400">
                    {snoozedItems.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectFolderFromAside(FOLLOWUP_FOLDER_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === FOLLOWUP_FOLDER_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Hourglass className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="truncate">In attesa</span>
                </span>
                {followUpItems.filter((i) => i.status === 'waiting' || i.status === 'due').length > 0 && (
                  <span className="ml-2 font-mono text-[11px] font-semibold text-amber-600 tabular-nums dark:text-amber-400">
                    {followUpItems.filter((i) => i.status === 'waiting' || i.status === 'due').length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Gruppi / Mailing list aziendali */}
          <div className="mb-3">
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Gruppi
              </p>
              <button
                type="button"
                onClick={() => setShowAddGroupInput((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Aggiungi email di un gruppo"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showAddGroupInput && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <EmailContactInput
                  type="email"
                  value={newGroupEmail}
                  onChange={setNewGroupEmail}
                  contacts={contacts}
                  placeholder="gruppo@azienda.it"
                  className="w-full"
                  inputClassName="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPinnedGroup();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddPinnedGroup}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white"
                >
                  Ok
                </button>
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              <button
                type="button"
                onClick={() => selectFolderFromAside(GROUP_ALL_ID)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  activeFolder === GROUP_ALL_ID
                    ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                    : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Users className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="truncate">Tutti i Gruppi</span>
                </span>
                {allGroups.length > 0 && (
                  <span className="ml-2 font-mono text-[10px] text-slate-400 tabular-nums">
                    {allGroups.length}
                  </span>
                )}
              </button>

              {allGroups.map((grp) => {
                const targetId = `${GROUP_PREFIX}${grp.key}`;
                const active = activeFolder === targetId;
                const isPinned = pinnedGroupEmails.includes(grp.key);
                return (
                  <div key={grp.key} className="group/item flex items-center">
                    <button
                      type="button"
                      onClick={() => selectFolderFromAside(targetId)}
                      title={grp.email || grp.name}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        active
                          ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                          : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Users className="h-3 w-3 shrink-0 text-slate-400" />
                      <span className="truncate">{grp.name}</span>
                    </button>
                    {isPinned && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangePinnedGroupEmails(
                            pinnedGroupEmails.filter((e) => e !== grp.key)
                          )
                        }
                        title="Rimuovi gruppo salvato"
                        className="hidden rounded p-1 text-slate-400 hover:text-red-500 group-hover/item:inline-flex"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tag / Categorie (restano in Posta in arrivo) */}
          <div className="mb-3">
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Tag e Categorie
              </p>
              <button
                type="button"
                onClick={() => setShowNewTagInput((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Crea nuovo Tag / Categoria"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewTagInput && (
              <div className="mb-2 mt-1 space-y-1.5 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-950">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void requestCreateTag();
                      }
                    }}
                    placeholder="Nome tag..."
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void requestCreateTag()}
                    disabled={!newTagName.trim()}
                    className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                  >
                    Ok
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  {ZENO_TAG_PALETTE.map((c, idx) => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setNewTagColorIdx(idx)}
                      title={c.name}
                      style={{ backgroundColor: c.bg }}
                      className={`h-3.5 w-3.5 rounded-full transition-transform ${
                        newTagColorIdx === idx
                          ? 'scale-110 ring-2 ring-slate-900 ring-offset-1 dark:ring-white'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              {userTagLabels.length === 0 ? (
                <p className="px-2.5 py-1 text-[11px] text-slate-400">
                  Nessun tag — clicca + per creare
                </p>
              ) : (
                userTagLabels.map((lbl) => {
                  const active = activeFolder === lbl.id;
                  const unread = lbl.threadsUnread || 0;
                  const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(lbl.id);
                  const isDropHover = dragOverFolderId === lbl.id;
                  const dot = lbl.color?.backgroundColor || '#4986e7';
                  return (
                    <div key={lbl.id} className="group/item flex items-center">
                      <button
                        type="button"
                        onClick={() => selectFolderFromAside(lbl.id)}
                        {...getFolderDropProps(lbl.id)}
                        title={`Tag ${getTagDisplayName(lbl.name)} — trascina qui un'email per taggarla mantenendola in Posta in arrivo`}
                        className={`flex min-w-0 flex-1 items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                          isDropHover
                            ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                            : active
                            ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                            : isDropTarget
                            ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                            : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dot }}
                          />
                          <span className="truncate">{getTagDisplayName(lbl.name)}</span>
                        </span>
                        {unread > 0 && (
                          <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                            {unread}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void requestDeleteTag(lbl)}
                        title={`Elimina tag ${getTagDisplayName(lbl.name)}`}
                        className="hidden rounded p-1 text-slate-400 hover:text-red-500 group-hover/item:inline-flex"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cartelle personalizzate
              </p>
              <button
                type="button"
                onClick={() => setShowNewFolderInput((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Nuova cartella"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewFolderInput && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void requestCreateFolder();
                    }
                  }}
                  placeholder="Nome cartella..."
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={requestCreateFolder}
                  disabled={!newFolderName.trim()}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Ok
                </button>
              </div>
            )}

            {userFolderLabels.length > 6 && (
              <div className="relative mb-1.5 mt-1 px-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  placeholder="Filtra cartelle..."
                  aria-label="Filtra cartelle"
                  className="w-full rounded-md border border-slate-200 bg-white py-1 pl-7 pr-6 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {folderFilter && (
                  <button
                    type="button"
                    onClick={() => setFolderFilter('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    title="Pulisci filtro"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              {filteredUserFolderLabels.length === 0 && folderFilter.trim() ? (
                <p className="px-2.5 py-2 text-[11px] text-slate-400">
                  Nessuna cartella per "{folderFilter.trim()}"
                </p>
              ) : (
                filteredUserFolderLabels.map((lbl) => {
                  const active = activeFolder === lbl.id;
                  const unread = lbl.threadsUnread || 0;
                  const isDropTarget = draggingThreadIds.length > 0 && isDroppableFolder(lbl.id);
                  const isDropHover = dragOverFolderId === lbl.id;
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => selectFolderFromAside(lbl.id)}
                      {...getFolderDropProps(lbl.id)}
                      title={`${lbl.name} — trascina un'email qui per spostarla`}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                        isDropHover
                          ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5] dark:ring-[#479EF5]'
                          : active
                          ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                          : isDropTarget
                          ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:outline-sky-700/70 dark:hover:bg-slate-800'
                          : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{lbl.name}</span>
                      </span>
                      {unread > 0 && (
                        <span className="ml-2 font-mono text-[11px] font-semibold tabular-nums">
                          {unread}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Archivi .PST locali */}
          <div className="mt-3">
            <div className="flex items-center justify-between px-2.5 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Archivi .PST
              </p>
              <button
                type="button"
                onClick={() => setShowSidebarNewPst((v) => !v)}
                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Crea un nuovo archivio .PST in Zeno"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showSidebarNewPst && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <input
                  type="text"
                  value={sidebarNewPstName}
                  onChange={(e) => setSidebarNewPstName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateZenoPstFromMail(sidebarNewPstName, false);
                    }
                  }}
                  placeholder="Nome .PST..."
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!sidebarNewPstName.trim()}
                  onClick={() => void handleCreateZenoPstFromMail(sidebarNewPstName, false)}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Ok
                </button>
              </div>
            )}

            <div className="mt-0.5 space-y-0.5">
              {savedPstArchives.length === 0 ? (
                <p className="px-2.5 py-1 text-[11px] text-slate-400">
                  Nessun .PST — clicca + per creare
                </p>
              ) : (
                savedPstArchives.map((arch) => {
                  const isExpanded = Boolean(expandedSidebarPstIds[arch.id]);
                  const hydrated = hydratedPstCache[arch.id];
                  const flatFolders = hydrated ? flattenPstFolderTree(hydrated.rootFolder) : [];
                  return (
                    <div key={arch.id}>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !isExpanded;
                          setExpandedSidebarPstIds((prev) => ({ ...prev, [arch.id]: next }));
                          if (next) void ensureHydratedPstArchive(arch.id);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                          activePstConsultation?.archiveId === arch.id
                            ? 'bg-sky-50 font-semibold text-[#0F6CBD] dark:bg-sky-950/50 dark:text-[#479EF5]'
                            : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <Database className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                          <span className="truncate">{arch.filename}</span>
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-0.5 space-y-0.5 pl-3">
                          {loadingPstArchiveId === arch.id && !hydrated ? (
                            <p className="px-2.5 py-1 text-[11px] text-slate-400">
                              Caricamento...
                            </p>
                          ) : (
                            flatFolders.map(({ node, depth }) => {
                              const isActiveFolder =
                                activePstConsultation?.archiveId === arch.id &&
                                activePstConsultation?.folderId === node.id;
                              const dropKey = `${arch.id}::${node.id}`;
                              const isDropHover = dragOverPstTarget === dropKey;
                              const isDropTarget = draggingThreadIds.length > 0;
                              return (
                                <button
                                  key={node.id}
                                  type="button"
                                  onClick={() => void openPstConsultation(arch.id, node.id)}
                                  onDragOver={(e) => {
                                    if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids'))
                                      return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverPstTarget !== dropKey) setDragOverPstTarget(dropKey);
                                  }}
                                  onDragLeave={(e) => {
                                    if (e.currentTarget.contains(e.relatedTarget as Node | null))
                                      return;
                                    setDragOverPstTarget((curr) => (curr === dropKey ? null : curr));
                                  }}
                                  onDrop={(e) => {
                                    if (!e.dataTransfer.types.includes('application/x-zeno-thread-ids'))
                                      return;
                                    e.preventDefault();
                                    setDragOverPstTarget(null);
                                    const raw = e.dataTransfer.getData('application/x-zeno-thread-ids');
                                    let ids: string[] = [];
                                    try {
                                      const parsed = JSON.parse(raw);
                                      if (Array.isArray(parsed)) {
                                        ids = parsed.filter((x) => typeof x === 'string');
                                      }
                                    } catch {
                                      ids = draggingThreadIds;
                                    }
                                    if (ids.length === 0) ids = draggingThreadIds;
                                    setDraggingThreadIds([]);
                                    if (ids.length > 0) {
                                      setPstTransferModalState({
                                        itemIds: ids,
                                        preselectedArchiveId: arch.id,
                                        preselectedFolderId: node.id,
                                      });
                                    }
                                  }}
                                  style={{ paddingLeft: `${Math.min(depth, 3) * 10 + 8}px` }}
                                  className={`flex w-full items-center justify-between rounded-lg py-1 pr-2 text-left text-xs transition-colors ${
                                    isDropHover
                                      ? 'bg-sky-100 font-semibold text-[#0F6CBD] ring-2 ring-[#0F6CBD] dark:bg-sky-900/50 dark:text-[#479EF5]'
                                      : isActiveFolder
                                      ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                                      : isDropTarget
                                      ? 'font-medium text-slate-700 outline-1 outline-dashed outline-sky-300/80 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                                      : 'font-medium text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    {isActiveFolder ? (
                                      <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                                    ) : (
                                      <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                    )}
                                    <span className="truncate">{node.name}</span>
                                  </span>
                                  {node.emailCount > 0 && (
                                    <span className="ml-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                      {node.emailCount}
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>
        </>
        )}

        {/* Resizer between Folders & Message List */}
        {!isMobile && !isFoldersCollapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          title="Trascina per ridimensionare la barra cartelle"
          onMouseDown={() => {
            draggingKindRef.current = 'folders';
            document.body.style.cursor = 'col-resize';
          }}
          className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40 md:block"
        />
        )}

        {/* Pane 2 + Pane 3 Container (or .PST Consultation Pane) */}
        <div
          ref={panesContainerRef}
          className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${
            !activePstConsultation && effectiveReadingLayout === 'bottom' ? 'flex-col' : 'flex-row'
          }`}
        >
          {activePstConsultation ? (
            (() => {
              const hydrated = hydratedPstCache[activePstConsultation.archiveId];
              if (!hydrated) {
                return (
                  <div className="flex flex-1 items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-[#0F6CBD]" />
                    Apertura archivio .PST...
                  </div>
                );
              }
              const flat = flattenPstFolderTree(hydrated.rootFolder);
              const selectedPstFolder =
                findPstFolderById(hydrated.rootFolder, activePstConsultation.folderId) ||
                flat[0]?.node ||
                hydrated.rootFolder;
              return (
                <PstConsultationPane
                  archive={hydrated}
                  selectedFolder={selectedPstFolder}
                  folders={flat}
                  token={token}
                  contacts={contacts}
                  isMobile={isMobile}
                  onSelectFolder={(folderId) =>
                    setActivePstConsultation({ archiveId: hydrated.id, folderId })
                  }
                  onCreateFolder={async (folderName) => {
                    const created = await createFolderInPstArchive(
                      hydrated.id,
                      hydrated.rootFolder.id,
                      folderName
                    );
                    await ensureHydratedPstArchive(hydrated.id, true);
                    setActivePstConsultation({ archiveId: hydrated.id, folderId: created.id });
                    onNotify(`Cartella "${created.name}" creata nel .PST.`, 'success');
                  }}
                  onRefreshArchive={async () => {
                    await ensureHydratedPstArchive(hydrated.id, true);
                  }}
                  onBackToMail={() => setActivePstConsultation(null)}
                  onForwardViaGmail={(initial) => onOpenCompose(initial)}
                  onTransferredToGmail={(targetLabelIds) => {
                    for (const lid of targetLabelIds) {
                      invalidateTargetFolderCaches(lid);
                    }
                    invalidateTargetFolderCaches('ARCHIVE');
                    void loadLabelsAndFolders(true);
                    onWorkspaceMutated?.();
                  }}
                  onAuthExpired={onAuthExpired}
                  onNotify={onNotify}
                />
              );
            })()
          ) : (
            <>
          {/* Pane 2: Message List */}
          <section
            className={`flex min-w-0 flex-col overflow-hidden bg-white dark:bg-slate-900 ${
              isMobile
                ? selectedThreadId || openedMsgEmail
                  ? 'hidden'
                  : 'w-full'
                : effectiveReadingLayout === 'hidden' && !openedMsgEmail
                ? 'w-full'
                : effectiveReadingLayout === 'bottom'
                ? 'h-[var(--zeno-mail-bottom-h)] w-full shrink-0 border-b border-slate-200 dark:border-slate-800'
                : selectedThreadId || openedMsgEmail
                ? 'hidden w-full border-r border-slate-200 dark:border-slate-800 lg:flex lg:w-[var(--zeno-mail-list-w)] lg:shrink-0'
                : 'w-full border-r border-slate-200 dark:border-slate-800 lg:w-[var(--zeno-mail-list-w)] lg:shrink-0'
            }`}
          >
            {/* List Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  checked={
                    visibleThreads.length > 0 && checkedIds.length === visibleThreads.length
                  }
                  onChange={(e) =>
                    setCheckedIds(e.target.checked ? visibleThreads.map((t) => t.id) : [])
                  }
                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  title="Seleziona tutti"
                />
                {!isFoldersCollapsed && (
                  <h2 className="hidden truncate font-display text-sm font-bold text-slate-900 dark:text-white md:block">
                    {activeFolderTitle}
                  </h2>
                )}
                <select
                  value={activeFolder}
                  onChange={(e) => setActiveFolder(e.target.value)}
                  aria-label="Seleziona cartella"
                  className={`rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white ${
                    isFoldersCollapsed ? '' : 'md:hidden'
                  }`}
                >
                  {SYSTEM_FOLDERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                  <option value={SOLE_TO_ME_FOLDER_ID}>Solo per me</option>
                  <option value={SCHEDULED_FOLDER_ID}>
                    Programmate ({scheduledJobs.length})
                  </option>
                  <option value={SNOOZED_FOLDER_ID}>
                    Posticipate ({snoozedItems.length})
                  </option>
                  <option value={FOLLOWUP_FOLDER_ID}>
                    In attesa ({followUpItems.filter((i) => i.status === 'waiting' || i.status === 'due').length})
                  </option>
                  <option value={COLLAB_DRAFTS_FOLDER_ID}>
                    Bozze condivise ({activeCollabDraftCount})
                  </option>
                  <option value={GROUP_ALL_ID}>Gruppi — Tutti</option>
                  {allGroups.map((g) => (
                    <option key={g.key} value={`${GROUP_PREFIX}${g.key}`}>
                      Gruppo: {g.name}
                    </option>
                  ))}
                  {userFolderLabels.map((lbl) => (
                    <option key={lbl.id} value={lbl.id}>
                      {lbl.name}
                    </option>
                  ))}
                  {userTagLabels.map((lbl) => (
                    <option key={lbl.id} value={lbl.id}>
                      Tag: {getTagDisplayName(lbl.name)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  className="hidden items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 sm:flex dark:border-slate-700 dark:bg-slate-800"
                  title="Formato file usato quando trascini un'email dalla lista in una cartella del PC"
                >
                  <span className="px-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                    Drag:
                  </span>
                  {(['eml', 'msg'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => updateDragFormat(fmt)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase transition-colors ${
                        dragFormatState === fmt
                          ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                      }`}
                    >
                      .{fmt}
                    </button>
                  ))}
                </div>

                <label
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  title="Stile di evidenziazione della mail selezionata nella lista"
                >
                  <span>Sel:</span>
                  <select
                    value={selectedRowStyle}
                    onChange={(e) =>
                      handleChangeSelectedRowStyle(e.target.value as SelectedRowStylePreset)
                    }
                    aria-label="Stile mail selezionata"
                    className="cursor-pointer rounded bg-transparent text-[10px] font-semibold text-slate-800 focus:outline-none dark:text-slate-100"
                  >
                    {SELECTED_ROW_STYLE_OPTIONS.map((opt) => (
                      <option
                        key={opt.id}
                        value={opt.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-wrap items-center rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                  {[
                    { id: 'all' as const, label: 'Tutti' },
                    { id: 'unread' as const, label: 'Da leggere' },
                    { id: 'attachments' as const, label: 'Allegati' },
                    { id: 'sole_to_me' as const, label: 'Solo per me' },
                    {
                      id: 'waiting' as const,
                      label: waitingThreadsCount > 0 ? `In attesa (${waitingThreadsCount})` : 'In attesa',
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFilterMode(f.id)}
                      title={
                        f.id === 'sole_to_me'
                          ? 'Mostra solo email dove sei l’unico destinatario (A:), ignorando CC/BCC'
                          : f.id === 'waiting'
                          ? 'Filtra le email segnate "In attesa di risposta" (follow-up attivi)'
                          : undefined
                      }
                      className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        filterMode === f.id
                          ? 'bg-white font-semibold text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                          : 'text-slate-700 hover:text-slate-950 dark:text-slate-200 dark:hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Gmail Categories Tabs (shown when MailViewMode === 'gmail' on INBOX) */}
            {mailViewMode === 'gmail' && activeFolder === 'INBOX' && (
              <>
                <div className="zeno-scroll flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/50">
                  {GMAIL_CATEGORIES.map((cat) => {
                    const active = activeGmailCategory === cat.id;
                    const isRevalidating = active && revalidatingGmailCategory === cat.id;
                    const unreadCount = gmailCategoryUnreadCounts[cat.id] || 0;
                    const unreadLabel = unreadCount > 99 ? '99+' : String(unreadCount);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => handleSelectGmailCategory(cat.id)}
                        onMouseEnter={() => void prefetchGmailCategory(cat.id)}
                        onFocus={() => void prefetchGmailCategory(cat.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'bg-white text-[#0F6CBD] shadow-sm dark:bg-slate-800 dark:text-[#479EF5]'
                            : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        <span>{cat.label}</span>
                        {unreadCount > 0 && (
                          <span
                            className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums ${
                              active
                                ? 'bg-[#0F6CBD] text-white dark:bg-[#479EF5] dark:text-slate-950'
                                : 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100'
                            }`}
                            title={`${unreadCount} non ${unreadCount === 1 ? 'letta' : 'lette'} in ${cat.label} (dai messaggi caricati)`}
                          >
                            {unreadLabel}
                          </span>
                        )}
                        {isRevalidating && (
                          <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin opacity-80" />
                        )}
                      </button>
                    );
                  })}
                </div>
                {gmailPrimaryFallbackActive && activeGmailCategory === 'primary' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/90 px-3 py-1.5 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
                    <span>
                      Nessuna email classificata in <strong>Principale</strong>: mostriamo tutta la
                      Posta in arrivo.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectGmailCategory('updates')}
                        className="font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                      >
                        Aggiornamenti
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeMailViewMode('classic')}
                        className="font-semibold text-amber-900 hover:underline dark:text-amber-200"
                      >
                        Vista Classica
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Inbox Tag Filter Bar */}
            {activeFolder === 'INBOX' && userTagLabels.length > 0 && (
              <div className="zeno-scroll flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50/60 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950/40">
                <Tag className="h-3 w-3 shrink-0 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setInboxTagFilterId('ALL')}
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    inboxTagFilterId === 'ALL'
                      ? 'bg-[#0F6CBD] text-white dark:bg-[#479EF5] dark:text-slate-950'
                      : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Tutti
                </button>
                {userTagLabels.map((lbl) => {
                  const active = inboxTagFilterId === lbl.id;
                  const dot = lbl.color?.backgroundColor || '#4986e7';
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      data-zeno-tag="1"
                      onClick={() => setInboxTagFilterId(active ? 'ALL' : lbl.id)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'ring-2 ring-[#0F6CBD] dark:ring-[#479EF5]'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                      style={active ? { backgroundColor: dot, color: lbl.color?.textColor || '#fff' } : undefined}
                    >
                      {!active && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: dot }}
                        />
                      )}
                      <span>{getTagDisplayName(lbl.name)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Desktop bulk selection banner */}
            {!isMobile && checkedIds.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-b border-sky-200 bg-sky-50 px-3.5 py-1.5 text-xs dark:border-sky-900/60 dark:bg-sky-950/40">
                <span className="font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                  {checkedIds.length} email {checkedIds.length === 1 ? 'selezionata' : 'selezionate'}
                  <span className="ml-2 hidden font-normal text-slate-500 xl:inline dark:text-slate-400">
                    (Shift+clic per intervallo)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCheckedIds([]);
                    selectionAnchorIdRef.current = null;
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-3 w-3" />
                  Deseleziona
                </button>
              </div>
            )}

            {/* Thread List or Scheduled Queue */}
            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto overflow-x-hidden dark:divide-slate-800">
              {activeFolder === SCHEDULED_FOLDER_ID ? (
                scheduledJobs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Clock className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                    <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Nessun invio programmato
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      Quando clicchi su <strong>Programma</strong> in Nuova email, i messaggi in attesa compaiono qui.
                    </p>
                  </div>
                ) : (
                  scheduledJobs.map((job) => (
                    <div
                      key={job.id}
                      className="space-y-2 bg-white px-4 py-3.5 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            A: {job.to}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                            {job.subject}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <MessageStatusTicks
                            state="sent"
                            tooltip="Email in attesa di invio programmato"
                          />
                          <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                            <Clock className="h-3 w-3" />
                            {new Date(job.scheduledAt).toLocaleString('it-IT', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={sendingScheduledId === job.id}
                          onClick={() => handleSendScheduledNow(job)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                        >
                          {sendingScheduledId === job.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          Invia ora
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelScheduledJob(job, false)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Sposta in Bozze
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelScheduledJob(job, true)}
                          className="rounded-md px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          Elimina
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : activeFolder === COLLAB_DRAFTS_FOLDER_ID ? (
                collabDrafts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Users className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                    <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Nessuna bozza condivisa
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      Apri una nuova email e clicca <strong>Co-author</strong> per scrivere a quattro mani con i colleghi del tuo dominio con cursori live e commenti a margine.
                    </p>
                  </div>
                ) : (
                  collabDrafts.map((cd) => {
                    const isMine = normalizeEmailKey(cd.ownerEmail) === normalizeEmailKey(userEmail);
                    const statusBadge =
                      cd.status === 'sent'
                        ? {
                            label: 'Inviata',
                            cls: 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                          }
                        : cd.reviewStatus === 'ready'
                        ? {
                            label: 'Pronta',
                            cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                          }
                        : {
                            label: 'In modifica',
                            cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
                          };
                    return (
                      <div
                        key={cd.id}
                        className="space-y-2 border-b border-slate-100 px-4 py-3 transition-colors hover:bg-orange-50/40 dark:border-slate-800/80 dark:hover:bg-orange-950/15"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenCollabDraft?.(cd)}
                          className="w-full text-left space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                              {cd.subject.trim() || '(Senza oggetto)'}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
                            >
                              {statusBadge.label}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-slate-600 dark:text-slate-300">
                            {cd.to.trim() ? `A: ${cd.to}` : 'Destinatario non ancora inserito'}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span>{isMine ? 'Creata da te' : `Di ${cd.ownerName}`}</span>
                            <span>
                              · {cd.collaborators.length + 1}{' '}
                              {cd.collaborators.length === 0 ? 'partecipante' : 'partecipanti'}
                            </span>
                            {cd.liveBlockIds.length > 0 && (
                              <span className="inline-flex items-center gap-0.5 font-semibold text-orange-700 dark:text-orange-300">
                                · <LayoutGrid className="h-3 w-3" /> {cd.liveBlockIds.length}
                              </span>
                            )}
                            {cd.unresolvedCommentCount > 0 && (
                              <span className="font-semibold text-orange-700 dark:text-orange-300">
                                · {cd.unresolvedCommentCount}{' '}
                                {cd.unresolvedCommentCount === 1 ? 'commento' : 'commenti'}
                              </span>
                            )}
                            {cd.updatedAtMs > 0 && (
                              <span className="ml-auto tabular-nums">
                                {formatOutlookDate(cd.updatedAtMs)}
                              </span>
                            )}
                          </div>
                        </button>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-1 overflow-hidden">
                            {cd.collaborators.slice(0, 4).map((m) => (
                              <span
                                key={m.emailHash}
                                title={m.email}
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold text-white"
                                style={{ backgroundColor: m.color }}
                              >
                                {(m.name || m.email).slice(0, 2).toUpperCase()}
                              </span>
                            ))}
                            {cd.collaborators.length > 4 && (
                              <span className="text-[10px] text-slate-400">
                                +{cd.collaborators.length - 4}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenCollabDraft?.(cd)}
                              className="rounded-md border border-orange-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-orange-700 hover:bg-orange-50 dark:border-orange-800 dark:bg-slate-900 dark:text-orange-300"
                            >
                              {cd.status === 'sent' ? 'Apri archivio' : 'Modifica insieme'}
                            </button>
                            {isMine &&
                              (confirmDeleteCollabId === cd.id ? (
                                <div className="flex items-center gap-1 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void deleteCollabDraft(cd.id)
                                        .then(() => {
                                          setConfirmDeleteCollabId(null);
                                          onNotify('Bozza condivisa eliminata.', 'success');
                                        })
                                        .catch((err) =>
                                          onNotify(
                                            err instanceof Error
                                              ? err.message
                                              : 'Errore eliminazione bozza.',
                                            'error'
                                          )
                                        );
                                    }}
                                    className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700"
                                  >
                                    Conferma
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCollabId(null)}
                                    className="px-1.5 py-1 text-slate-500 hover:text-slate-700"
                                  >
                                    Annulla
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCollabId(cd.id)}
                                  className="rounded-md px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                                >
                                  Elimina
                                </button>
                              ))}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )
              ) : activeFolder === SNOOZED_FOLDER_ID ? (
                snoozedItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <AlarmClock className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                    <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Nessuna email posticipata
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      Quando posticipi un’email con <strong>Posticipa</strong>, sparirà dalla Posta in arrivo fino all’ora scelta.
                    </p>
                  </div>
                ) : (
                  snoozedItems.map((item) => (
                    <div
                      key={item.threadId}
                      className="space-y-2 bg-white px-4 py-3.5 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              setLoadingThread(true);
                              setSelectedThreadId(item.threadId);
                              selectedThreadIdRef.current = item.threadId;
                              const full = await getThread(token, item.threadId);
                              setActiveThread(full);
                            } catch (err) {
                              if (err instanceof WorkspaceAuthError) onAuthExpired();
                              else onNotify('Impossibile aprire la conversazione.', 'error');
                            } finally {
                              setLoadingThread(false);
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-xs font-bold text-slate-900 hover:text-[#0F6CBD] dark:text-white dark:hover:text-[#479EF5]">
                            {item.fromName || item.fromEmail}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                            {item.subject}
                          </p>
                          {item.snippet && (
                            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {item.snippet}
                            </p>
                          )}
                        </button>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-700 tabular-nums dark:bg-amber-950/50 dark:text-amber-300">
                          <AlarmClock className="h-3 w-3" />
                          {new Date(item.wakeAt).toLocaleString('it-IT', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleWakeSnoozedNow(item)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                        >
                          <Inbox className="h-3 w-3" />
                          Riporta in arrivo ora
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const full = await getThread(token, item.threadId);
                              openSnoozePicker([full]);
                            } catch {
                              onNotify('Impossibile modificare orario.', 'error');
                            }
                          }}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Cambia orario
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : activeFolder === FOLLOWUP_FOLDER_ID ? (
                followUpItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Hourglass className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                    <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      Nessun follow-up attivo
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                      Quando invii un’email con il pulsante <strong>Follow-up</strong>, Zeno monitorerà la conversazione e ti avviserà se il destinatario non risponde entro la scadenza.
                    </p>
                  </div>
                ) : (
                  followUpItems.map((item) => {
                    const isDue = item.status === 'due';
                    const isReplied = item.status === 'replied';
                    const daysRemaining = Math.ceil(
                      (item.remindAt - Date.now()) / (24 * 60 * 60 * 1000)
                    );
                    return (
                      <div
                        key={item.id}
                        className={`space-y-2.5 px-4 py-3.5 transition-colors ${
                          isDue
                            ? 'bg-amber-50/70 dark:bg-amber-950/20'
                            : isReplied
                            ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                setLoadingThread(true);
                                setSelectedThreadId(item.threadId);
                                const full = await getThread(token, item.threadId);
                                applyLoadedThread(full);
                              } catch (err) {
                                if (err instanceof WorkspaceAuthError) onAuthExpired();
                                else onNotify('Impossibile aprire conversazione.', 'error');
                              } finally {
                                setLoadingThread(false);
                              }
                            }}
                            className="flex-1 min-w-0 text-left hover:underline"
                          >
                            <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                              A: {item.to}
                            </p>
                            <p className="mt-0.5 truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                              {item.subject}
                            </p>
                            {item.snippet && (
                              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {item.snippet}
                              </p>
                            )}
                          </button>

                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {isReplied ? (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 font-display text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                                <Check className="h-3 w-3" />
                                Risposta ricevuta
                              </span>
                            ) : isDue ? (
                              <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 font-display text-[10px] font-bold text-red-800 dark:bg-red-950/80 dark:text-red-300">
                                <AlertTriangle className="h-3 w-3" />
                                Scaduto: nessuna risposta
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 font-display text-[10px] font-bold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                                <Hourglass className="h-3 w-3" />
                                In attesa ({daysRemaining <= 0 ? 'oggi' : `${daysRemaining}g rimasti`})
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">
                              Scadenza: {new Date(item.remindAt).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                            </span>
                          </div>
                        </div>

                        {/* Actions Bar */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                setLoadingThread(true);
                                setSelectedThreadId(item.threadId);
                                const full = await getThread(token, item.threadId);
                                applyLoadedThread(full);
                              } catch (err) {
                                if (err instanceof WorkspaceAuthError) onAuthExpired();
                                else onNotify('Impossibile aprire conversazione.', 'error');
                              } finally {
                                setLoadingThread(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-[#0F6CBD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                          >
                            <MailOpen className="h-3 w-3" />
                            Apri discussione
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const recipientName = item.to.split('<')[0].replace(/"/g, '').trim();
                              onOpenCompose({
                                mode: 'reply',
                                to: item.to,
                                subject: item.subject.startsWith('Re:') ? item.subject : `Re: ${item.subject}`,
                                threadId: item.threadId,
                                initialBodyText: `Gentile ${recipientName || 'destinatario'},\n\nti scrivo per fare un breve punto della situazione e verificare se hai avuto modo di esaminare la mia precedente email.\n\nResto a completa disposizione per qualsiasi necessità o chiarimento.\n\nCordiali saluti`,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            title="Apri bozza di sollecito cortese"
                          >
                            <Send className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                            Sollecita
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const nextRemind = Math.max(Date.now(), item.remindAt) + 2 * 24 * 60 * 60 * 1000;
                              updateFollowUp(userEmail || 'default', item.id, {
                                remindAt: nextRemind,
                                status: 'waiting',
                                notifiedDue: false,
                              });
                              onFollowUpsChanged?.();
                              setFollowUpItems(loadFollowUps(userEmail || 'default'));
                              onNotify('Scadenza promemoria posticipata di 2 giorni.', 'success');
                            }}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          >
                            +2 giorni
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              updateFollowUp(userEmail || 'default', item.id, { status: 'dismissed' });
                              onFollowUpsChanged?.();
                              setFollowUpItems(loadFollowUps(userEmail || 'default'));
                              onNotify('Follow-up contrassegnato come gestito.', 'success');
                            }}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-800 dark:text-emerald-400"
                            title="Segna come completato / risposta gestita"
                          >
                            Risolto
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              removeFollowUp(userEmail || 'default', item.id);
                              onFollowUpsChanged?.();
                              setFollowUpItems(loadFollowUps(userEmail || 'default'));
                              onNotify('Follow-up rimosso.', 'success');
                            }}
                            className="ml-auto rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                            title="Elimina promemoria follow-up"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )
              ) : loadingList && visibleThreads.length === 0 ? (
                <div className="space-y-2 p-3">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                    />
                  ))}
                </div>
              ) : visibleThreads.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <Inbox className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                  <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Nessun messaggio in {activeFolderTitle}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {searchQuery
                      ? 'Prova a modificare i criteri di ricerca.'
                      : mailViewMode === 'gmail' && activeFolder === 'INBOX'
                        ? 'Nessuna email in questa categoria Gmail al momento.'
                        : 'La cartella è vuota al momento.'}
                  </p>
                  {!searchQuery && mailViewMode === 'gmail' && activeFolder === 'INBOX' && (
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => onChangeMailViewMode('classic')}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                      >
                        Mostra tutta la Posta in arrivo
                      </button>
                      {GMAIL_CATEGORIES.filter((c) => c.id !== activeGmailCategory).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectGmailCategory(c.id)}
                          onMouseEnter={() => void prefetchGmailCategory(c.id)}
                          className="rounded-lg px-2 py-1 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {loadingList && filterMode === 'unread' && (
                    <div className="flex items-center gap-2 border-b border-slate-100 bg-blue-50/70 px-3 py-2 text-[11px] font-medium text-[#0F6CBD] dark:border-slate-800 dark:bg-blue-950/30 dark:text-[#479EF5]">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span>Caricamento di tutti i messaggi non letti...</span>
                    </div>
                  )}
                  {visibleThreads.map((t) => {
                    const last = t.lastMessage;
                    const isSelected = selectedThreadId === t.id && !openedMsgEmail;
                    const isChecked = checkedIds.includes(t.id);
                    const isDraggingRow = draggingThreadIds.includes(t.id);
                    const rowTags = getThreadTagLabels(t);
                    const isSwipingRow = isMobile && swipeState?.id === t.id;
                    const swipeDx = isSwipingRow && swipeState ? swipeState.dx : 0;
                    const swipeReady = Math.abs(swipeDx) >= 84;

                    return (
                      <div key={t.id} className="relative overflow-hidden">
                        {isMobile && isSwipingRow && swipeDx !== 0 && (
                          <div
                            className={`pointer-events-none absolute inset-0 flex items-center px-5 text-xs font-bold tracking-wide text-white ${
                              swipeDx > 0
                                ? swipeReady
                                  ? 'justify-start bg-emerald-600'
                                  : 'justify-start bg-emerald-500/90'
                                : swipeReady
                                ? 'justify-end bg-red-600'
                                : 'justify-end bg-red-500/90'
                            }`}
                          >
                            {swipeDx > 0 ? (
                              <span
                                className={`inline-flex items-center gap-2 transition-transform duration-100 ${
                                  swipeReady ? 'scale-105' : 'scale-95 opacity-90'
                                }`}
                              >
                                <Archive className="h-4 w-4" />
                                Archivia
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-2 transition-transform duration-100 ${
                                  swipeReady ? 'scale-105' : 'scale-95 opacity-90'
                                }`}
                              >
                                Elimina
                                <Trash2 className="h-4 w-4" />
                              </span>
                            )}
                          </div>
                        )}

                        <div
                          draggable={!isMobile}
                          onMouseDown={(e) => {
                            if (!isMobile && e.shiftKey) {
                              e.preventDefault();
                            }
                            prepareRowExport(t);
                          }}
                          onTouchStart={
                            isMobile
                              ? (e) => {
                                  if (e.touches.length !== 1) return;
                                  const touch = e.touches[0];
                                  swipeTouchRef.current = {
                                    id: t.id,
                                    startX: touch.clientX,
                                    startY: touch.clientY,
                                    dx: 0,
                                    axis: null,
                                  };
                                }
                              : undefined
                          }
                          onTouchMove={
                            isMobile
                              ? (e) => {
                                  const st = swipeTouchRef.current;
                                  if (!st || st.id !== t.id || e.touches.length !== 1) return;
                                  const touch = e.touches[0];
                                  const dx = touch.clientX - st.startX;
                                  const dy = touch.clientY - st.startY;
                                  if (st.axis === null) {
                                    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
                                    if (Math.abs(dy) >= Math.abs(dx)) {
                                      st.axis = 'y';
                                      return;
                                    }
                                    st.axis = 'x';
                                  }
                                  if (st.axis === 'y') return;
                                  const clampedDx = Math.max(-136, Math.min(136, dx));
                                  st.dx = clampedDx;
                                  setSwipeState({ id: t.id, dx: clampedDx });
                                }
                              : undefined
                          }
                          onTouchEnd={
                            isMobile
                              ? () => {
                                  const st = swipeTouchRef.current;
                                  swipeTouchRef.current = null;
                                  setSwipeState(null);
                                  if (!st || st.id !== t.id || st.axis !== 'x') return;
                                  if (Math.abs(st.dx) > 12) {
                                    suppressClickUntilRef.current = Date.now() + 350;
                                  }
                                  if (st.dx <= -84) {
                                    requestTrash([t.id]);
                                  } else if (st.dx >= 84) {
                                    requestArchive([t.id]);
                                  }
                                }
                              : undefined
                          }
                          onTouchCancel={
                            isMobile
                              ? () => {
                                  swipeTouchRef.current = null;
                                  setSwipeState(null);
                                }
                              : undefined
                          }
                          onDragStart={(e) => {
                            if (isMobile) return;
                            const dragIds = checkedIds.includes(t.id) ? [...checkedIds] : [t.id];
                            setDraggingThreadIds(dragIds);
                            e.dataTransfer.effectAllowed = 'copyMove';
                            e.dataTransfer.setData(
                              'application/x-zeno-thread-ids',
                              JSON.stringify(dragIds)
                            );
                            const fullThread = threadCacheRef.current.get(itemCacheKey(t.id));
                            const exportMsg = fullThread?.lastMessage || t.lastMessage;
                            const mailPayload: ZenoDraggedMail = {
                              threadIds: dragIds,
                              threadId: t.id,
                              subject: exportMsg.subject,
                              fromName: exportMsg.fromName,
                              fromEmail: exportMsg.fromEmail,
                              snippet: exportMsg.snippet || t.snippet || '',
                            };
                            e.dataTransfer.setData(ZENO_MAIL_MIME, JSON.stringify(mailPayload));
                            const entry = getOrCreateSyncExportEntry(exportMsg);
                            const fmt = preferredDragFormatRef.current;
                            const exportUrl = fmt === 'msg' ? entry.msgUrl : entry.emlUrl;
                            const rawName = fmt === 'msg' ? entry.msgName : entry.emlName;
                            const exportName = rawName.replace(/:/g, '_');
                            e.dataTransfer.setData(
                              'DownloadURL',
                              `application/octet-stream:${exportName}:${exportUrl}`
                            );
                          }}
                          onDragEnd={() => {
                            setDraggingThreadIds([]);
                            setDragOverFolderId(null);
                          }}
                          onClick={(e) => {
                            if (isMobile && Date.now() < suppressClickUntilRef.current) {
                              return;
                            }
                            if (!isMobile && e.shiftKey) {
                              e.preventDefault();
                              selectThreadRange(t.id);
                              return;
                            }
                            selectionAnchorIdRef.current = t.id;
                            void handleSelectThread(t);
                          }}
                          onDoubleClick={() => void handleOpenThreadInModal(t)}
                          onContextMenu={(e) => handleOpenRowContextMenu(e, t)}
                          onMouseEnter={() => {
                            prepareRowExport(t);
                            if (hoverPrefetchTimerRef.current) {
                              window.clearTimeout(hoverPrefetchTimerRef.current);
                            }
                            hoverPrefetchTimerRef.current = window.setTimeout(() => {
                              void prefetchThread(t.id, t);
                            }, 80);
                          }}
                          onMouseLeave={() => {
                            if (hoverPrefetchTimerRef.current) {
                              window.clearTimeout(hoverPrefetchTimerRef.current);
                              hoverPrefetchTimerRef.current = null;
                            }
                          }}
                          style={
                            isMobile && isSwipingRow
                              ? { transform: `translate3d(${swipeDx}px, 0, 0)` }
                              : undefined
                          }
                          title={
                            isMobile
                              ? undefined
                              : 'Clic per selezionare · Shift+clic per intervallo · Doppio clic per aprire · Tasto destro per popup'
                          }
                          className={`group relative flex cursor-pointer items-start gap-2.5 border-l-4 px-3.5 py-3 ${
                            isMobile ? 'touch-pan-y ' : ''
                          }${
                            isSwipingRow
                              ? 'transition-none '
                              : isMobile
                              ? 'transition-[transform,colors] duration-150 '
                              : 'transition-colors '
                          }${isDraggingRow ? 'opacity-60 ' : ''}${
                            isSwipingRow
                              ? 'border-l-[#0F6CBD] bg-white dark:border-l-[#479EF5] dark:bg-slate-900'
                              : isSelected && t.isUnread
                              ? `${UNREAD_ROW_BG_CLASS} ${selectedRowUnreadRingClass}`
                              : isSelected
                              ? selectedRowStyleClass
                              : isChecked
                              ? 'border-l-[#0F6CBD]/80 bg-sky-50/95 hover:bg-sky-100/80 dark:border-l-[#479EF5]/80 dark:bg-slate-800/80 dark:hover:bg-slate-800'
                              : t.isUnread
                              ? `border-l-[var(--zeno-accent)] ${UNREAD_ROW_BG_CLASS}`
                              : 'border-l-transparent bg-slate-50/70 hover:bg-slate-100/90 dark:bg-slate-950/85 dark:hover:bg-slate-900'
                          }`}
                        >
                          <div className="flex shrink-0 flex-col items-center gap-2 pt-0.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!isMobile && e.shiftKey) {
                                  e.preventDefault();
                                  shiftCheckboxHandledRef.current = t.id;
                                  selectThreadRange(t.id);
                                } else {
                                  shiftCheckboxHandledRef.current = null;
                                }
                              }}
                              onChange={(e) => {
                                if (shiftCheckboxHandledRef.current === t.id) {
                                  shiftCheckboxHandledRef.current = null;
                                  return;
                                }
                                selectionAnchorIdRef.current = t.id;
                                setCheckedIds((prev) =>
                                  e.target.checked
                                    ? prev.includes(t.id)
                                      ? prev
                                      : [...prev, t.id]
                                    : prev.filter((id) => id !== t.id)
                                );
                              }}
                              className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                            />
                          </div>

                          {(() => {
                            const isSentDisplayRow =
                              activeFolder === 'SENT' ||
                              (activeFolder === 'DRAFT' &&
                                (!last.fromEmail ||
                                  normalizeEmailKey(last.fromEmail) ===
                                    normalizeEmailKey(userEmail)));
                            const sentRecip = isSentDisplayRow
                              ? resolveThreadRecipientDisplay(t, userEmail, contactByEmail)
                              : null;
                            const rowAvatarName = sentRecip ? sentRecip.primaryName : last.fromName;
                            const rowAvatarEmail = sentRecip
                              ? sentRecip.primaryEmail
                              : last.fromEmail;
                            const rowTick = computeThreadRowTickState({
                              thread: t,
                              activeFolder,
                              userEmail,
                              followUp: followUpByThreadId.get(t.id),
                              lifecycle: lifecycleByThreadId.get(t.id),
                            });
                            const cachedFullRow = findCachedFullThread(
                              threadCacheRef.current,
                              t,
                              itemCacheKey,
                              activeThread
                            );
                            const rowAttMeta =
                              cachedFullRow ||
                              t.hasAttachments ||
                              (t.messages?.length || 0) > 0 ||
                              (t.lastMessage?.attachments?.length || 0) > 0
                                ? extractThreadAttachmentMeta(t, cachedFullRow)
                                : { filenames: [], chips: [], totalFiles: 0, hiddenCount: 0 };
                            const rowHasAnyAttachments =
                              t.hasAttachments ||
                              Boolean(cachedFullRow?.hasAttachments) ||
                              rowAttMeta.totalFiles > 0;
                            return (
                              <>
                                <UserAvatar
                                  name={rowAvatarName}
                                  email={rowAvatarEmail}
                                  contacts={contacts}
                                  selfEmail={userEmail}
                                  selfPhotoUrl={selfPhotoUrl}
                                  presenceStatus={resolvePresence(rowAvatarEmail)}
                                  size="md"
                                />

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      {t.isUnread && (
                                        <span className="shrink-0 rounded bg-[#0F6CBD] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-[#479EF5] dark:text-slate-950">
                                          Nuova
                                        </span>
                                      )}
                                      <p
                                        className={`truncate ${
                                          t.isUnread
                                            ? `text-[12.67px] font-bold uppercase tracking-wide ${UNREAD_SENDER_COLOR_CLASS}`
                                            : isSelected
                                            ? 'text-xs font-normal text-slate-900 dark:text-slate-100'
                                            : 'text-xs font-medium text-slate-600 dark:text-slate-400'
                                        }`}
                                      >
                                        {sentRecip && (
                                          <span className="mr-1 font-medium text-slate-600 dark:text-slate-300">
                                            A:
                                          </span>
                                        )}
                                        {sentRecip ? sentRecip.displayText : last.fromName}
                                        {t.messageCount > 1 && (
                                          <span className="ml-1.5 font-mono text-[11px] font-semibold normal-case text-slate-600 tabular-nums dark:text-slate-300">
                                            ({t.messageCount})
                                          </span>
                                        )}
                                      </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {rowHasAnyAttachments && rowAttMeta.chips.length === 0 && (
                                        <span
                                          className="inline-flex items-center gap-0.5 text-slate-500 dark:text-slate-300"
                                          title={
                                            rowAttMeta.totalFiles > 0
                                              ? `${rowAttMeta.totalFiles} allegat${rowAttMeta.totalFiles === 1 ? 'o' : 'i'}`
                                              : 'Contiene allegati'
                                          }
                                        >
                                          <Paperclip className="h-3 w-3 shrink-0" />
                                          {rowAttMeta.totalFiles > 0 && (
                                            <span className="font-mono text-[10px] font-semibold tabular-nums">
                                              {rowAttMeta.totalFiles}
                                            </span>
                                          )}
                                        </span>
                                      )}
                                      {rowTick && (
                                        <MessageStatusTicks
                                          state={rowTick.state}
                                          tooltip={rowTick.tooltip}
                                        />
                                      )}
                                      <span
                                        className={`font-mono text-[11px] tabular-nums ${
                                          t.isUnread
                                            ? 'font-bold text-[#0F6CBD] dark:text-[#479EF5]'
                                            : isSelected
                                            ? 'font-medium text-slate-700 dark:text-slate-200'
                                            : 'text-slate-600 dark:text-slate-300'
                                        }`}
                                      >
                                        {formatOutlookDate(last.internalDate)}
                                      </span>
                                    </div>
                                  </div>

                            <p
                              className={`mt-0.5 truncate leading-snug ${
                                t.isUnread
                                  ? `text-[13.33px] font-bold uppercase tracking-wide ${UNREAD_SUBJECT_COLOR_CLASS}`
                                  : isSelected
                                  ? 'text-xs font-normal text-slate-900 dark:text-slate-100'
                                  : 'text-xs font-normal text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {last.subject}
                            </p>
                            <p
                              className={`mt-0.5 truncate text-[11px] ${
                                t.isUnread
                                  ? 'font-medium text-slate-800 dark:text-slate-200'
                                  : isSelected
                                  ? 'text-slate-700 dark:text-slate-200'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {t.snippet}
                            </p>
                            {(() => {
                              const rowLc = lifecycleByThreadId.get(t.id);
                              const rowProjects = projectsByThreadId.get(t.id) || [];
                              const rowPec = analyzePecAndForward(t);
                              const rowWaiting = isThreadWaitingForReply(t);
                              if (
                                !rowLc &&
                                rowProjects.length === 0 &&
                                rowTags.length === 0 &&
                                !rowPec.isPec &&
                                !rowPec.isForward &&
                                !rowWaiting &&
                                !rowHasAnyAttachments
                              ) {
                                return null;
                              }
                              const lcStyle = rowLc
                                ? LIFECYCLE_COLOR_STYLES[rowLc.stageColor] ||
                                  LIFECYCLE_COLOR_STYLES.blue
                                : null;
                              const lcOverdue =
                                rowLc &&
                                !rowLc.isClosed &&
                                rowLc.dueAtMs > 0 &&
                                rowLc.dueAtMs < Date.now() &&
                                rowLc.replyStatus !== 'replied';
                              return (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  {rowPec.isPec && (
                                    <span className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.25 text-[10px] font-bold uppercase text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200">
                                      <ShieldCheck className="h-2.5 w-2.5 shrink-0" />
                                      {rowPec.pecKind === 'accettazione'
                                        ? 'PEC Acc.'
                                        : rowPec.pecKind === 'consegna'
                                        ? 'PEC Cons.'
                                        : 'PEC'}
                                    </span>
                                  )}
                                  {rowPec.isForward && (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.25 text-[10px] font-bold uppercase text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200">
                                      <Forward className="h-2.5 w-2.5 shrink-0" />
                                      {rowPec.forwardDepth > 1 ? `Inoltro ×${rowPec.forwardDepth}` : 'Fwd'}
                                    </span>
                                  )}
                                  {rowWaiting && (
                                    <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.25 text-[10px] font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200">
                                      <Hourglass className="h-2.5 w-2.5 shrink-0" />
                                      In attesa
                                    </span>
                                  )}
                                  {rowProjects.slice(0, 2).map((prj) => (
                                    <span
                                      key={prj.id}
                                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.25 text-[10px] font-semibold ${
                                        prj.isClosed
                                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                          : 'border-sky-200 bg-sky-50 text-[#0F6CBD] dark:border-sky-800 dark:bg-sky-950/40 dark:text-[#479EF5]'
                                      }`}
                                      title={`Progetto: ${prj.subject} (${prj.isClosed ? 'Chiuso' : 'Aperto'})`}
                                    >
                                      <FolderKanban className="h-2.5 w-2.5 shrink-0" />
                                      <span className="max-w-[116px] truncate">{prj.subject}</span>
                                    </span>
                                  ))}
                                  {rowLc && lcStyle && (
                                    <span
                                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.25 text-[10px] font-semibold ${lcStyle.softBg} ${lcStyle.softText} ${lcStyle.softBorder}`}
                                      title={`Lifecycle: ${rowLc.templateName} · ${rowLc.stageLabel}`}
                                    >
                                      <span
                                        className={`h-1.5 w-1.5 rounded-full ${
                                          !rowLc.isClosed && rowLc.replyStatus === 'replied'
                                            ? 'bg-emerald-500'
                                            : lcOverdue
                                            ? 'bg-rose-500'
                                            : lcStyle.dot
                                        }`}
                                      />
                                      <span className="max-w-[116px] truncate">
                                        {rowLc.stageLabel}
                                      </span>
                                    </span>
                                  )}
                                  {rowTags.map((lbl) => (
                                    <span
                                      key={lbl.id}
                                      data-zeno-tag="1"
                                      style={{
                                        backgroundColor: lbl.color?.backgroundColor || '#4986e7',
                                        color: lbl.color?.textColor || '#ffffff',
                                      }}
                                      className="rounded px-1.5 py-0.25 text-[10px] font-semibold"
                                    >
                                      {getTagDisplayName(lbl.name)}
                                    </span>
                                  ))}
                                  {(rowAttMeta.chips.length > 0 || rowHasAnyAttachments) && (
                                    <div
                                      className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1"
                                      title={
                                        rowAttMeta.filenames.length > 0
                                          ? rowAttMeta.filenames.join('\n')
                                          : 'Contiene allegati'
                                      }
                                    >
                                      {rowAttMeta.chips.length > 0 ? (
                                        <>
                                          {rowAttMeta.chips.map((chip) => (
                                            <span
                                              key={`${chip.kind}:${chip.label}`}
                                              className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.25 font-mono text-[9.5px] font-bold leading-tight tracking-tight ${chip.badgeClass}`}
                                              title={`${chip.label} · ${chip.titles.join(', ')}`}
                                            >
                                              {renderRowAttachmentIcon(chip.kind)}
                                              <span>{chip.label}</span>
                                              {chip.count > 1 && (
                                                <span className="opacity-75">×{chip.count}</span>
                                              )}
                                            </span>
                                          ))}
                                          {rowAttMeta.hiddenCount > 0 && (
                                            <span
                                              className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-1 py-0.25 font-mono text-[9.5px] font-bold leading-tight text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                                              title={`Altri ${rowAttMeta.hiddenCount} allegat${rowAttMeta.hiddenCount === 1 ? 'o' : 'i'}\n${rowAttMeta.filenames.join('\n')}`}
                                            >
                                              +{rowAttMeta.hiddenCount}
                                            </span>
                                          )}
                                        </>
                                      ) : (
                                        <span
                                          className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-slate-100 px-1 py-0.25 font-mono text-[9.5px] font-bold leading-tight text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                                          aria-label={
                                            rowAttMeta.totalFiles > 0
                                              ? `${rowAttMeta.totalFiles} allegat${rowAttMeta.totalFiles === 1 ? 'o' : 'i'}`
                                              : 'Contiene allegati'
                                          }
                                          title={
                                            rowAttMeta.totalFiles > 0
                                              ? `${rowAttMeta.totalFiles} allegat${rowAttMeta.totalFiles === 1 ? 'o' : 'i'}`
                                              : 'Contiene allegati'
                                          }
                                        >
                                          <Paperclip className="h-2.5 w-2.5 shrink-0" />
                                          {rowAttMeta.totalFiles > 0 && (
                                            <span className="tabular-nums">
                                              {rowAttMeta.totalFiles}
                                            </span>
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                              </>
                            );
                          })()}

                          <div className="flex shrink-0 flex-col items-center gap-1">
                            {/* Quick hover star */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestToggleStar(t);
                              }}
                              className={`shrink-0 rounded p-1 transition-opacity ${
                                t.isStarred
                                  ? 'text-amber-500 opacity-100'
                                  : 'text-slate-400 opacity-0 hover:text-amber-500 group-hover:opacity-100'
                              }`}
                              title={t.isStarred ? 'Rimuovi contrassegno' : 'Contrassegna'}
                            >
                              <Star className={`h-3.5 w-3.5 ${t.isStarred ? 'fill-amber-400' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenThreadInPopup(t);
                              }}
                              className="shrink-0 rounded p-1 text-slate-400 opacity-0 transition-opacity hover:text-[#0F6CBD] group-hover:opacity-100 dark:hover:text-[#479EF5]"
                              title="Apri in popup separato"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {nextPageToken && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => loadFolderThreads(nextPageToken)}
                        disabled={loadingMore}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {loadingMore ? 'Caricamento...' : 'Carica altri messaggi'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* Resizer between List and Reading Pane */}
          {!isMobile && effectiveReadingLayout === 'right' && (
            <div
              role="separator"
              aria-orientation="vertical"
              title="Trascina per ridimensionare elenco messaggi"
              onMouseDown={() => {
                draggingKindRef.current = 'list';
                document.body.style.cursor = 'col-resize';
              }}
              className="hidden w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40 lg:block"
            />
          )}
          {!isMobile && effectiveReadingLayout === 'bottom' && (
            <div
              role="separator"
              aria-orientation="horizontal"
              title="Trascina per ridimensionare l’altezza dei riquadri"
              onMouseDown={() => {
                draggingKindRef.current = 'bottom';
                document.body.style.cursor = 'row-resize';
              }}
              className="h-1.5 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-[#0F6CBD]/40"
            />
          )}

          {/* Pane 3: Reading Pane + On-Demand Zeno Recap Side Panel */}
          {(effectiveReadingLayout !== 'hidden' || Boolean(openedMsgEmail)) && (
            <div
              className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${
                isMobile
                  ? selectedThreadId || openedMsgEmail
                    ? 'flex w-full'
                    : 'hidden'
                  : selectedThreadId || openedMsgEmail
                  ? 'flex'
                  : 'hidden lg:flex'
              }`}
            >
              <section
                ref={readingPaneRef}
                className={`zeno-scroll min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#F5F7FA] dark:bg-[#0B1120] ${
                  isMobile && (selectedThreadId || openedMsgEmail) ? 'w-full pb-20' : ''
                }`}
              >
              {openedMsgEmail ? (
                <div className="mx-auto max-w-4xl p-4 sm:p-6">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                      {openedMsgEmail.filename.toLowerCase().endsWith('.eml')
                        ? 'File email locale (.EML)'
                        : 'File Outlook locale (.MSG)'}
                      : {openedMsgEmail.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenedMsgEmail(null);
                        setInlinePreviewState(null);
                        setQuickReplyTarget(null);
                        setInlineComposeTarget(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                      Chiudi file
                    </button>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                      <div className="flex min-w-0 items-start gap-3">
                        <UserAvatar
                          name={openedMsgEmail.senderName}
                          email={openedMsgEmail.senderEmail}
                          contacts={contacts}
                          presenceStatus={resolvePresence(openedMsgEmail.senderEmail)}
                          size="lg"
                        />
                        <div className="min-w-0">
                          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                            {openedMsgEmail.subject}
                          </h1>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                            <span>
                              <strong>{openedMsgEmail.senderName}</strong>{' '}
                              {openedMsgEmail.senderEmail &&
                              openedMsgEmail.senderEmail.toLowerCase() !==
                                openedMsgEmail.senderName.toLowerCase()
                                ? `<${openedMsgEmail.senderEmail}>`
                                : ''}
                            </span>
                            {openedMsgEmail.senderEmail && (() => {
                              const isMsgSelf = isSelfEmailAddress(
                                openedMsgEmail.senderEmail,
                                selfEmailSet
                              );
                              const msgProposal = !isMsgSelf
                                ? detectContactProposalForParticipant(
                                    {
                                      email: openedMsgEmail.senderEmail,
                                      displayName: openedMsgEmail.senderName || '',
                                      roles: ['from'],
                                    },
                                    contactByEmail
                                  )
                                : null;
                              const showMsgBtn =
                                msgProposal &&
                                (msgProposal.status === 'new' ||
                                  msgProposal.status === 'update');
                              const isMsgUpdate = msgProposal?.status === 'update';
                              const msgDiff =
                                isMsgUpdate && msgProposal
                                  ? formatDiffSummary(msgProposal.diffs)
                                  : '';
                              return (
                              <>
                                {showMsgBtn && msgProposal && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openQuickContactEdit(
                                        msgProposal.email,
                                        msgProposal.suggestedDisplayName ||
                                          openedMsgEmail.senderName,
                                        msgProposal
                                      )
                                    }
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                      isMsgUpdate
                                        ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200'
                                        : 'border-slate-200 bg-slate-50 text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]'
                                    }`}
                                    title={
                                      isMsgUpdate
                                        ? `Modifica contatto · ${msgDiff}`
                                        : 'Salva questo contatto in Google Contacts'
                                    }
                                  >
                                    {isMsgUpdate ? (
                                      <Pencil className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <UserPlus className="h-3 w-3 shrink-0" />
                                    )}
                                    <span className="shrink-0">
                                      {isMsgUpdate ? 'Modifica contatto' : 'Salva contatto'}
                                    </span>
                                    {isMsgUpdate && msgDiff && (
                                      <span className="hidden max-w-[220px] truncate font-normal opacity-80 sm:inline">
                                        · {msgDiff}
                                      </span>
                                    )}
                                  </button>
                                )}
                                {onStartChat &&
                                  !isMsgSelf &&
                                  resolvePresence(openedMsgEmail.senderEmail) === 'online' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onStartChat(
                                          openedMsgEmail.senderEmail,
                                          openedMsgEmail.senderName
                                        )
                                      }
                                      title={`Avvia chat su Google Chat con ${
                                        openedMsgEmail.senderName || openedMsgEmail.senderEmail
                                      }`}
                                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 whitespace-nowrap shrink-0 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                                    >
                                      <MessageSquare className="h-3 w-3" />
                                      <span>Avvia chat</span>
                                    </button>
                                  )}
                              </>
                              );
                            })()}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            A: {openedMsgEmail.displayTo || '—'} ·{' '}
                            {new Date(openedMsgEmail.deliveryTime).toLocaleString('it-IT')}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void runPrintDoc(buildLocalPrintableDoc(openedMsgEmail))}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Stampa questa email"
                        >
                          <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Stampa
                        </button>
                        <button
                          type="button"
                          disabled={exportingPdfKey !== null}
                          onClick={() =>
                            void runPdfExport('local-msg', buildLocalPrintableDoc(openedMsgEmail))
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Esporta e scarica questa email in formato PDF"
                        >
                          {exportingPdfKey === 'local-msg' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                          )}
                          Stampa PDF
                        </button>
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => startDragLocalExport(e, openedMsgEmail, 'msg')}
                          onClick={() => handleSaveLocalEmailAs(openedMsgEmail, 'msg')}
                          className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .MSG"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Salva .MSG
                        </button>
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => startDragLocalExport(e, openedMsgEmail, 'eml')}
                          onClick={() => handleSaveLocalEmailAs(openedMsgEmail, 'eml')}
                          className={`inline-flex cursor-grab items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 active:cursor-grabbing dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          title="Clicca per scaricare oppure trascina sul Desktop per salvare in .EML"
                        >
                          <GripVertical className="h-3 w-3 opacity-45" />
                          <FileDown className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Salva .EML
                        </button>
                        <button
                          type="button"
                          onClick={() => void openInlineLocalMsgAction('reply', openedMsgEmail)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${MAIL_BTN_3D_PRIMARY}`}
                        >
                          <Reply className="h-3.5 w-3.5" />
                          Rispondi
                        </button>
                        {shouldShowReplyAll(
                          {
                            from: openedMsgEmail.senderEmail,
                            to: openedMsgEmail.displayTo,
                            cc: openedMsgEmail.displayCc,
                          },
                          userEmail
                        ) && (
                          <button
                            type="button"
                            onClick={() => void openInlineLocalMsgAction('replyAll', openedMsgEmail)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                          >
                            <ReplyAll className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                            Rispondi a tutti
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void openInlineLocalMsgAction('forward', openedMsgEmail)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 ${MAIL_BTN_3D_BASE}`}
                        >
                          <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          Inoltra
                        </button>
                      </div>
                    </div>

                    <div className="mt-4">{renderInlineReplyComposer('local-msg')}</div>

                    {openedMsgEmail.attachments.length > 0 && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {openedMsgEmail.attachments.map((att) => {
                          const canPreview = isPreviewableAttachment(att.filename);
                          return (
                            <div
                              key={att.index}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (canPreview) {
                                    openMsgAttachmentPreview(openedMsgEmail, att.index);
                                  } else {
                                    const blob = att.readBlob();
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = att.filename;
                                    document.body.appendChild(a);
                                    a.click();
                                    a.remove();
                                    URL.revokeObjectURL(url);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                                title={canPreview ? 'Anteprima in Zeno' : 'Scarica allegato'}
                              >
                                <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span className="max-w-[180px] truncate">{att.filename}</span>
                              </button>
                              {canPreview && (
                                <button
                                  type="button"
                                  onClick={() => openMsgAttachmentPreview(openedMsgEmail, att.index)}
                                  className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                  title="Anteprima in Zeno"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const blob = att.readBlob();
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = att.filename;
                                  document.body.appendChild(a);
                                  a.click();
                                  a.remove();
                                  URL.revokeObjectURL(url);
                                }}
                                className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                                title="Scarica allegato"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {inlinePreviewState?.ownerKey === 'local-msg' && (
                      <div className="mt-4">
                        <InlineAttachmentViewer
                          items={inlinePreviewState.items}
                          index={inlinePreviewState.index}
                          onChangeIndex={(nextIdx) =>
                            setInlinePreviewState((prev) =>
                              prev ? { ...prev, index: nextIdx } : prev
                            )
                          }
                          onClose={() => setInlinePreviewState(null)}
                          onExpandFullscreen={() =>
                            setPreviewState({
                              items: inlinePreviewState.items,
                              initialIndex: inlinePreviewState.index,
                            })
                          }
                          onError={(errMsg) => onNotify(errMsg, 'error')}
                        />
                      </div>
                    )}

                    <div
                      data-email-paper="1"
                      className="mt-4 rounded-lg bg-white p-3 text-slate-900 [color-scheme:light]"
                    >
                      {openedMsgEmail.bodyHtml ? (
                        <div
                          className="email-html-body"
                          onClick={handleEmailBodyWorkspaceLinkClick}
                          dangerouslySetInnerHTML={{
                            __html: sanitizeEmailHtmlWithImages(openedMsgEmail.bodyHtml),
                          }}
                        />
                      ) : (
                        <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                          {openedMsgEmail.bodyText || '(Messaggio senza contenuto)'}
                        </pre>
                      )}
                    </div>
                  </div>
                </div>
              ) : !activeThread ? (
                loadingThread && selectedThreadId ? (
                  <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                    <Loader2 className="h-7 w-7 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
                    <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-200">
                      Caricamento conversazione in corso…
                    </p>
                  </div>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                      <MailOpen className="h-7 w-7" />
                    </div>
                    <p className="mt-4 font-display text-base font-semibold text-slate-700 dark:text-slate-200">
                      Seleziona un elemento da leggere
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                      Fai clic su un messaggio nell’elenco per visualizzare l’intera conversazione,
                      scaricare gli allegati, esportare in .MSG o .EML oppure rispondere.
                    </p>
                  </div>
                )
              ) : (
                renderThreadReaderContent(activeThread, 'pane', loadingThread)
              )}
              </section>
              {zenoRecapOpen &&
                activeThread &&
                !openedMsgEmail &&
                !readerModalThread &&
                !detachedPopupThread && (
                  <ZenoRecapPanel
                    open={zenoRecapOpen}
                    loading={zenoRecapLoading}
                    error={zenoRecapError}
                    recap={zenoRecapData}
                    fallbackCounterparty={resolveRecapCounterparty(
                      activeThread,
                      userEmail,
                      contacts
                    )}
                    activeThreadId={activeThread.id}
                    variant="docked"
                    onClose={() => {
                      zenoRecapSeqRef.current += 1;
                      setZenoRecapOpen(false);
                      setZenoRecapLoading(false);
                    }}
                    onRefresh={() => void loadZenoRecapForThread(activeThread, true)}
                    onOpenThread={(tid) => void handleOpenThreadFromRecap(tid)}
                    onOpenLifecycleCase={onOpenLifecycleCase}
                  />
                )}
              </div>
            )}
            </>
          )}
        </div>
      </div>
      )}


      {previewState && (
        <AttachmentPreviewModal
          items={previewState.items}
          initialIndex={previewState.initialIndex}
          onClose={() => setPreviewState(null)}
          onError={(msg) => onNotify(msg, 'error')}
        />
      )}

      {shortcutsHelpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShortcutsHelpOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Scorciatoie da tastiera (Mail)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsHelpOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 text-xs">
              {[
                { keys: '↑ / ↓ oppure K / J', desc: 'Messaggio precedente / successivo' },
                { keys: 'N oppure C', desc: 'Nuova email' },
                { keys: 'R / A / F', desc: 'Rispondi / Rispondi a tutti / Inoltra' },
                { keys: 'E', desc: 'Archivia email selezionata' },
                { keys: 'Canc / Backspace', desc: 'Sposta nel Cestino' },
                { keys: 'U', desc: 'Segna come letta / da leggere' },
                { keys: 'S', desc: 'Aggiungi / rimuovi Contrassegno' },
                { keys: '/', desc: 'Vai alla barra di ricerca' },
                { keys: '?', desc: 'Apri o chiudi questa guida' },
              ].map((row) => (
                <div
                  key={row.keys}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950"
                >
                  <span className="text-slate-700 dark:text-slate-300">{row.desc}</span>
                  <kbd className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {appInfoOpen && (
        <AppInfoModal pwa={pwaInstall} onClose={() => setAppInfoOpen(false)} />
      )}
      {/* Double-Click Full Reader Modal (Portaled outside MailView overflow/filter tree) */}
      {readerModalThread &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={readerModalThread.lastMessage.subject || 'Lettura messaggio'}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-xs sm:p-6"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeReaderModal();
            }}
          >
            <div className="flex max-h-[92vh] w-full min-w-0 max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-[#F5F7FA] shadow-2xl dark:border-slate-800 dark:bg-[#0B1120]">
              <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex min-w-0 items-center gap-2">
                  <MailOpen className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {readerModalThread.lastMessage.subject}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const target = readerModalThread;
                      closeReaderModal();
                      void handleOpenThreadInPopup(target);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    title="Trasforma in finestra popup separata e spostabile"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Popup separato
                  </button>
                  <button
                    type="button"
                    onClick={closeReaderModal}
                    className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    title="Chiudi (Esc)"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="zeno-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
                {renderThreadReaderContent(readerModalThread, 'modal', readerModalLoading)}
              </div>
              {zenoRecapOpen && (
                <ZenoRecapPanel
                  open={zenoRecapOpen}
                  loading={zenoRecapLoading}
                  error={zenoRecapError}
                  recap={zenoRecapData}
                  fallbackCounterparty={resolveRecapCounterparty(
                    readerModalThread,
                    userEmail,
                    contacts
                  )}
                  activeThreadId={readerModalThread.id}
                  variant="overlay"
                  onClose={() => {
                    zenoRecapSeqRef.current += 1;
                    setZenoRecapOpen(false);
                    setZenoRecapLoading(false);
                  }}
                  onRefresh={() => void loadZenoRecapForThread(readerModalThread, true)}
                  onOpenThread={(tid) => void handleOpenThreadFromRecap(tid)}
                  onOpenLifecycleCase={onOpenLifecycleCase}
                />
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Draggable Detached Floating Reader Popup (with optional External 2nd-Monitor OS Window) */}
      {detachedPopupThread &&
        typeof document !== 'undefined' &&
        (() => {
          const inDetachedExternal = Boolean(detachedPipWindow && !detachedPipWindow.closed);
          const popupInner = (
            <div
              role="dialog"
              aria-modal="false"
              aria-label={detachedPopupThread.lastMessage.subject || 'Popup email'}
              style={
                inDetachedExternal
                  ? { width: '100%', height: '100%' }
                  : detachedMaximized
                  ? {
                      left: '12px',
                      top: '12px',
                      right: '12px',
                      bottom: '12px',
                    }
                  : {
                      left: `${Math.max(
                        12,
                        Math.min(
                          window.innerWidth - Math.min(820, Math.max(300, window.innerWidth - 24)) - 12,
                          detachedPos?.x ?? 48
                        )
                      )}px`,
                      top: `${Math.max(
                        12,
                        Math.min(
                          window.innerHeight - Math.min(660, Math.max(260, window.innerHeight - 36)) - 12,
                          detachedPos?.y ?? 48
                        )
                      )}px`,
                      width: 'min(820px, calc(100vw - 24px))',
                      height: 'min(660px, calc(100vh - 36px))',
                    }
              }
              className={
                inDetachedExternal
                  ? 'relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-[#F5F7FA] dark:bg-[#0B1120]'
                  : 'fixed z-[65] flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-300 bg-[#F5F7FA] shadow-2xl dark:border-slate-700 dark:bg-[#0B1120]'
              }
            >
              <div
                onMouseDown={(e) => {
                  if (inDetachedExternal || detachedMaximized) return;
                  if ((e.target as HTMLElement).closest('button')) return;
                  const rect = e.currentTarget.parentElement?.getBoundingClientRect();
                  detachedDragOffsetRef.current = {
                    dx: e.clientX - (rect?.left ?? detachedPos?.x ?? 48),
                    dy: e.clientY - (rect?.top ?? detachedPos?.y ?? 48),
                  };
                  setIsDraggingDetached(true);
                }}
                className={`flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-900 px-3.5 py-2 text-white select-none dark:border-slate-800 ${
                  inDetachedExternal || detachedMaximized ? '' : 'cursor-move'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="truncate text-xs font-semibold">
                    {detachedPopupThread.lastMessage.subject}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      if (detachedPipWindow && !detachedPipWindow.closed) {
                        detachedDockingBackRef.current = true;
                        detachedPipWindow.close();
                        setDetachedPipWindow(null);
                        return;
                      }
                      const win = await openExternalMonitorWindow({
                        title: `${detachedPopupThread.lastMessage.subject || 'Email'} — Zeno Mail`,
                        width: 860,
                        height: 680,
                        onError: (msg) => onNotify(msg, 'error'),
                      });
                      if (win) {
                        setIsDraggingDetached(false);
                        setDetachedMaximized(false);
                        setDetachedPipWindow(win);
                      }
                    }}
                    className={`rounded p-1 transition-colors ${
                      inDetachedExternal
                        ? 'bg-white/20 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                    title={
                      inDetachedExternal
                        ? 'Riporta finestra dentro Zeno Mail'
                        : 'Sposta su altro monitor (finestra esterna)'
                    }
                  >
                    <MonitorUp className="h-3.5 w-3.5" />
                  </button>
                  {!inDetachedExternal && (
                    <button
                      type="button"
                      onClick={() => setDetachedMaximized((v) => !v)}
                      className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                      title={detachedMaximized ? 'Ripristina dimensione' : 'Espandi'}
                    >
                      {detachedMaximized ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={closeDetachedPopup}
                    className="rounded p-1 text-slate-300 hover:bg-red-600 hover:text-white"
                    title="Chiudi popup"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="zeno-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
                {renderThreadReaderContent(detachedPopupThread, 'popup', detachedPopupLoading)}
              </div>
              {zenoRecapOpen && (
                <ZenoRecapPanel
                  open={zenoRecapOpen}
                  loading={zenoRecapLoading}
                  error={zenoRecapError}
                  recap={zenoRecapData}
                  fallbackCounterparty={resolveRecapCounterparty(
                    detachedPopupThread,
                    userEmail,
                    contacts
                  )}
                  activeThreadId={detachedPopupThread.id}
                  variant="overlay"
                  onClose={() => {
                    zenoRecapSeqRef.current += 1;
                    setZenoRecapOpen(false);
                    setZenoRecapLoading(false);
                  }}
                  onRefresh={() => void loadZenoRecapForThread(detachedPopupThread, true)}
                  onOpenThread={(tid) => void handleOpenThreadFromRecap(tid)}
                  onOpenLifecycleCase={onOpenLifecycleCase}
                />
              )}
            </div>
          );

          if (inDetachedExternal) {
            return (
              <ExternalMonitorPortal
                pipWindow={detachedPipWindow}
                title={`${detachedPopupThread.lastMessage.subject || 'Email'} — Zeno Mail`}
                onClosed={() => {
                  if (detachedDockingBackRef.current) {
                    detachedDockingBackRef.current = false;
                    setDetachedPipWindow(null);
                  } else {
                    closeDetachedPopup();
                  }
                }}
              >
                {popupInner}
              </ExternalMonitorPortal>
            );
          }

          return createPortal(popupInner, document.body);
        })()}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="zeno-scroll fixed z-50 max-h-[82vh] w-64 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1.5 text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void handleOpenThreadInModal(th);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-slate-800 hover:bg-sky-50 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <MailOpen className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>Apri email</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void handleOpenThreadInPopup(th);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-slate-800 hover:bg-sky-50 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ExternalLink className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>Apri in popup separato</span>
          </button>

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                await handleSelectThread(full);
                await openInlineMessageAction('reply', full.lastMessage);
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Reply className="h-3.5 w-3.5 text-slate-500" />
            <span>Rispondi</span>
          </button>
          {shouldShowReplyAll(
            {
              from: contextMenu.thread.lastMessage.fromEmail || contextMenu.thread.lastMessage.from,
              to: contextMenu.thread.lastMessage.to,
              cc: contextMenu.thread.lastMessage.cc,
            },
            userEmail
          ) && (
            <button
              type="button"
              onClick={() => {
                const th = contextMenu.thread;
                setContextMenu(null);
                void (async () => {
                  const full = await resolveFullThreadItem(th).catch(() => th);
                  await handleSelectThread(full);
                  await openInlineMessageAction('replyAll', full.lastMessage);
                })();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ReplyAll className="h-3.5 w-3.5 text-slate-500" />
              <span>Rispondi a tutti</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                await handleSelectThread(full);
                await openInlineMessageAction('forward', full.lastMessage);
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Forward className="h-3.5 w-3.5 text-slate-500" />
            <span>Inoltra</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                setShareThreadTarget(full);
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-800"
          >
            <MessagesSquare className="h-3.5 w-3.5" />
            <span>Aggiungi a Discussione</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                setAddToProjectTarget(full);
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-slate-700 hover:bg-sky-50 hover:text-[#0F6CBD] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
          >
            <FolderKanban className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>Collega a Progetto / Lifecycle...</span>
          </button>

          {(() => {
            const existingLc = lifecycleByThreadId.get(contextMenu.thread.id);
            return (
              <button
                type="button"
                onClick={() => {
                  const th = contextMenu.thread;
                  setContextMenu(null);
                  if (existingLc) {
                    onOpenLifecycleCase?.(existingLc.id);
                    return;
                  }
                  void (async () => {
                    const full = await resolveFullThreadItem(th).catch(() => th);
                    setLifecycleStartMode('lifecycle');
                    setLifecycleStartTarget(full);
                  })();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-slate-700 hover:bg-sky-50 hover:text-[#0F6CBD] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
              >
                <Workflow className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>
                  {existingLc
                    ? `Apri in Lifecycle (${existingLc.stageLabel})`
                    : 'Avvia Email Lifecycle / Progetto'}
                </span>
              </button>
            );
          })()}

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              requestToggleRead([th.id], th.isUnread);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {contextMenu.thread.isUnread ? (
              <MailOpen className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <Mail className="h-3.5 w-3.5 text-slate-500" />
            )}
            <span>{contextMenu.thread.isUnread ? 'Segna come letta' : 'Segna come da leggere'}</span>
          </button>

          {userTagLabels.length > 0 && (
            <>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Tag / Categorie
              </p>
              {userTagLabels.map((lbl) => {
                const th = contextMenu.thread;
                const hasTag = (th.labelIds || th.lastMessage.labelIds || []).includes(lbl.id);
                const dot = lbl.color?.backgroundColor || '#4986e7';
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      requestToggleTag([th.id], lbl, !hasTag);
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: dot }}
                      />
                      <span className="truncate">{getTagDisplayName(lbl.name)}</span>
                    </span>
                    {hasTag && <Check className="h-3 w-3 shrink-0 text-[#0F6CBD]" />}
                  </button>
                );
              })}
            </>
          )}

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Sposta in
          </p>
          {activeFolder !== 'INBOX' && (
            <button
              type="button"
              onClick={() => {
                const th = contextMenu.thread;
                setContextMenu(null);
                handleMoveThreadsToInbox([th.id]);
              }}
              className="flex w-full items-center gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Inbox className="h-3.5 w-3.5 text-[#0F6CBD]" />
              <span>Posta in arrivo</span>
            </button>
          )}
          {activeFolder !== 'ARCHIVE' && (
            <button
              type="button"
              onClick={() => {
                const th = contextMenu.thread;
                setContextMenu(null);
                requestArchive([th.id]);
              }}
              className="flex w-full items-center gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Archive className="h-3.5 w-3.5 text-emerald-600" />
              <span>Archivio</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              setPstTransferModalState({ itemIds: [th.id] });
            }}
            className="flex w-full items-center gap-2 px-3 py-1 text-left font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-800"
          >
            <Database className="h-3.5 w-3.5" />
            <span>Sposta / Copia in .PST...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              openSnoozePicker([th]);
            }}
            className="flex w-full items-center gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <AlarmClock className="h-3.5 w-3.5 text-amber-600" />
            <span>Posticipa email...</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              openRuleModal({
                threadId: th.id,
                fromName: th.lastMessage.fromName || th.lastMessage.fromEmail,
                fromEmail: th.lastMessage.fromEmail,
                subject: th.lastMessage.subject,
              });
            }}
            className="flex w-full items-center gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Filter className="h-3.5 w-3.5 text-[#0F6CBD]" />
            <span>Crea regola automatica...</span>
          </button>
          {userFolderLabels.map((lbl) => (
            <button
              key={lbl.id}
              type="button"
              onClick={() => {
                const th = contextMenu.thread;
                setContextMenu(null);
                moveThreadsToLabel(lbl, [th.id]);
              }}
              className="flex w-full items-center gap-2 px-3 py-1 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Folder className="h-3.5 w-3.5 text-slate-400" />
              <span className="truncate">{lbl.name}</span>
            </button>
          ))}

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                await handleSaveGmailMessageAs(full.lastMessage, 'eml');
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileDown className="h-3.5 w-3.5 text-slate-500" />
            <span>Salva come .EML</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              void (async () => {
                const full = await resolveFullThreadItem(th).catch(() => th);
                await handleSaveGmailMessageAs(full.lastMessage, 'msg');
              })();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-sky-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileDown className="h-3.5 w-3.5 text-slate-500" />
            <span>Salva come .MSG</span>
          </button>

          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            onClick={() => {
              const th = contextMenu.thread;
              setContextMenu(null);
              requestTrash([th.id]);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Elimina</span>
          </button>
        </div>
      )}

      <ContactEditModal
        open={contactEditTarget !== null}
        token={token}
        target={contactEditTarget}
        onClose={() => setContactEditTarget(null)}
        onSaved={async (saved) => {
          const allSavedEmails = getContactEmails(saved);
          if (allSavedEmails.length > 0) {
            setOptimisticContactsByKey((prev) => {
              const next = { ...prev };
              for (const addr of allSavedEmails) {
                next[addr.toLowerCase()] = saved;
              }
              return next;
            });
          }
          await onContactsChanged?.();
        }}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />

      <UnknownContactActionModal
        open={unknownContactActionTarget !== null}
        token={token}
        email={unknownContactActionTarget?.email || ''}
        displayName={unknownContactActionTarget?.displayName}
        contacts={mergedContacts}
        onClose={() => setUnknownContactActionTarget(null)}
        onCreateNew={() => {
          if (!unknownContactActionTarget) return;
          openQuickContactEdit(
            unknownContactActionTarget.email,
            unknownContactActionTarget.displayName,
            unknownContactActionTarget.proposal
          );
        }}
        onSaved={async (saved) => {
          const allSavedEmails = getContactEmails(saved);
          if (allSavedEmails.length > 0) {
            setOptimisticContactsByKey((prev) => {
              const next = { ...prev };
              for (const addr of allSavedEmails) {
                next[addr.toLowerCase()] = saved;
              }
              return next;
            });
          }
          await onContactsChanged?.();
        }}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />

      {/* Snooze Picker Modal */}
      {snoozePickerThreads && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !snoozingBusy) setSnoozePickerThreads(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <AlarmClock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Posticipa fino a...
                </h3>
              </div>
              <button
                type="button"
                disabled={snoozingBusy}
                onClick={() => setSnoozePickerThreads(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-1.5">
              {getSnoozePresets().map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={snoozingBusy}
                  onClick={() => void handleSnoozeThreadsNow(snoozePickerThreads, preset.wakeAt)}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:border-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-[#479EF5] dark:hover:bg-sky-950/40"
                >
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {preset.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {preset.sublabel}
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Oppure scegli data e ora
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={snoozeDate}
                  onChange={(e) => setSnoozeDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="time"
                  value={snoozeTime}
                  onChange={(e) => setSnoozeTime(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={snoozingBusy || !snoozeDate || !snoozeTime}
                  onClick={() => {
                    const targetMs = new Date(`${snoozeDate}T${snoozeTime}:00`).getTime();
                    void handleSnoozeThreadsNow(snoozePickerThreads, targetMs);
                  }}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {snoozingBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Conferma
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save Attachments to Drive Folder Picker Modal */}
      {driveSaveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingToDriveBusy) setDriveSaveModal(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2">
                <HardDriveUpload className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <h3 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                  {driveSaveModal.title}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingToDriveBusy}
                onClick={() => setDriveSaveModal(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3">
              <p className="mb-2 text-xs text-slate-600 dark:text-slate-300">
                Scegli la cartella di destinazione su Google Drive:
              </p>
              <div className="zeno-scroll max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setSelectedDriveFolderId('root')}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                    selectedDriveFolderId === 'root'
                      ? 'bg-[#0F6CBD] font-semibold text-white'
                      : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  <FolderOpen className="h-4 w-4 shrink-0" />
                  <span>Il mio Drive (Cartella principale)</span>
                </button>
                {loadingDriveFolders ? (
                  <div className="flex items-center justify-center py-4 text-xs text-slate-500">
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Caricamento cartelle...
                  </div>
                ) : (
                  driveFolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setSelectedDriveFolderId(folder.id)}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                        selectedDriveFolderId === folder.id
                          ? 'bg-[#0F6CBD] font-semibold text-white'
                          : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Folder className="h-4 w-4 shrink-0" />
                      <span className="truncate">{folder.name}</span>
                    </button>
                  ))
                )}
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <input
                  type="text"
                  value={newDriveFolderName}
                  onChange={(e) => setNewDriveFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateDriveFolderInModal();
                    }
                  }}
                  placeholder="+ Nuova cartella..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!newDriveFolderName.trim() || creatingDriveFolder}
                  onClick={() => void handleCreateDriveFolderInModal()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {creatingDriveFolder ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderPlus className="h-3.5 w-3.5" />
                  )}
                  Crea
                </button>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={savingToDriveBusy}
                onClick={() => setDriveSaveModal(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={savingToDriveBusy}
                onClick={() => void handleConfirmSaveToDrive()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {savingToDriveBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <HardDriveUpload className="h-3.5 w-3.5" />
                )}
                Salva qui ({driveSaveModal.items.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1-Click Gmail Rule Modal */}
      {ruleModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !ruleSaving) setRuleModal(null);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Regola automatica Gmail 1-click
                </h3>
              </div>
              <button
                type="button"
                disabled={ruleSaving}
                onClick={() => setRuleModal(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll max-h-[75vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
              {/* Criteria */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  1. Quando arriva un’email che corrisponde a:
                </p>
                <div className="grid gap-1.5">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-950">
                    <input
                      type="radio"
                      name="ruleMatchMode"
                      checked={ruleMatchMode === 'exact'}
                      onChange={() => setRuleMatchMode('exact')}
                      className="accent-[#0F6CBD]"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      Mittente esatto:
                    </span>
                    <span className="truncate font-mono text-[11px] text-[#0F6CBD] dark:text-[#479EF5]">
                      {ruleModal.fromEmail}
                    </span>
                  </label>
                  {ruleModal.fromEmail.includes('@') && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-950">
                      <input
                        type="radio"
                        name="ruleMatchMode"
                        checked={ruleMatchMode === 'domain'}
                        onChange={() => setRuleMatchMode('domain')}
                        className="accent-[#0F6CBD]"
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        Tutto il dominio:
                      </span>
                      <span className="truncate font-mono text-[11px] text-[#0F6CBD] dark:text-[#479EF5]">
                        @{ruleModal.fromEmail.split('@')[1]}
                      </span>
                    </label>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 hover:border-[#0F6CBD] dark:border-slate-800 dark:bg-slate-950">
                    <input
                      type="radio"
                      name="ruleMatchMode"
                      checked={ruleMatchMode === 'subject'}
                      onChange={() => setRuleMatchMode('subject')}
                      className="accent-[#0F6CBD]"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      Mittente + oggetto:
                    </span>
                    <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      “{ruleModal.subject.replace(/^(Re:|Fwd:|R:|I:)\s*/i, '').trim()}”
                    </span>
                  </label>
                </div>
              </div>

              {/* Actions */}
              <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  2. Esegui automaticamente queste azioni:
                </p>

                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Applica cartella o etichetta Gmail
                  </label>
                  <select
                    disabled={ruleMoveToTrash || Boolean(ruleNewLabelName.trim())}
                    value={ruleTargetLabelId}
                    onChange={(e) => setRuleTargetLabelId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="">— Nessuna etichetta aggiuntiva —</option>
                    {userFolderLabels.length > 0 && (
                      <optgroup label="Cartelle">
                        {userFolderLabels.map((lbl) => (
                          <option key={lbl.id} value={lbl.id}>
                            {lbl.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {userTagLabels.length > 0 && (
                      <optgroup label="Tag">
                        {userTagLabels.map((lbl) => (
                          <option key={lbl.id} value={lbl.id}>
                            {getTagDisplayName(lbl.name)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <input
                    type="text"
                    disabled={ruleMoveToTrash}
                    value={ruleNewLabelName}
                    onChange={(e) => setRuleNewLabelName(e.target.value)}
                    placeholder="Oppure crea nuova etichetta al volo (es. Fatture, Newsletter)..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleMoveToTrash}
                      checked={ruleSkipInbox || ruleMoveToTrash}
                      onChange={(e) => setRuleSkipInbox(e.target.checked)}
                      className="accent-[#0F6CBD]"
                    />
                    <span>Salta Posta in arrivo (Archivia automaticamente)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleMoveToTrash}
                      checked={ruleMarkRead}
                      onChange={(e) => setRuleMarkRead(e.target.checked)}
                      className="accent-[#0F6CBD]"
                    />
                    <span>Segna automaticamente come già letta</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleMoveToTrash}
                      checked={ruleStar}
                      onChange={(e) => setRuleStar(e.target.checked)}
                      className="accent-[#0F6CBD]"
                    />
                    <span>Aggiungi subito ai Speciali (Stella)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-rose-700 hover:bg-rose-50/70 dark:text-rose-300 dark:hover:bg-rose-950/30">
                    <input
                      type="checkbox"
                      checked={ruleMoveToTrash}
                      onChange={(e) => setRuleMoveToTrash(e.target.checked)}
                      className="accent-rose-600"
                    />
                    <span className="font-medium">Sposta sempre nel Cestino (ignora mittente)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border-t border-slate-100 px-1 pt-2 text-slate-700 dark:border-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={ruleApplyNow}
                      onChange={(e) => setRuleApplyNow(e.target.checked)}
                      className="accent-[#0F6CBD]"
                    />
                    <span className="font-medium">Applica subito anche a questa email aperta</span>
                  </label>
                </div>
              </div>

              {/* Active Gmail Rules Inspector */}
              <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    const next = !showExistingRules;
                    setShowExistingRules(next);
                    if (next) void handleLoadExistingRules();
                  }}
                  className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  {showExistingRules ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  Gestisci regole Gmail attive
                </button>

                {showExistingRules && (
                  <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                    {loadingRules ? (
                      <div className="flex items-center justify-center py-3 text-[11px] text-slate-500">
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Caricamento regole Gmail...
                      </div>
                    ) : rulesError ? (
                      <p className="px-2 py-1 text-[11px] text-rose-600 dark:text-rose-400">
                        {rulesError}
                      </p>
                    ) : existingRules.length === 0 ? (
                      <p className="px-2 py-2 text-center text-[11px] text-slate-500">
                        Nessuna regola automatica attiva su questo account.
                      </p>
                    ) : (
                      existingRules.map((flt) => {
                        const critParts = [
                          flt.criteria.from ? `Da: ${flt.criteria.from}` : '',
                          flt.criteria.to ? `A: ${flt.criteria.to}` : '',
                          flt.criteria.subject ? `Oggetto: ${flt.criteria.subject}` : '',
                          flt.criteria.query ? `Query: ${flt.criteria.query}` : '',
                        ].filter(Boolean);
                        const addNames = (flt.action.addLabelIds || []).map((id) =>
                          id === 'TRASH'
                            ? 'Cestino'
                            : id === 'STARRED'
                            ? 'Speciali'
                            : getTagDisplayName(labelById.get(id)?.name || id)
                        );
                        const remNames = (flt.action.removeLabelIds || []).map((id) =>
                          id === 'INBOX'
                            ? 'Salta Posta in arrivo'
                            : id === 'UNREAD'
                            ? 'Segna letta'
                            : getTagDisplayName(labelById.get(id)?.name || id)
                        );
                        const actionSummary = [...addNames, ...remNames].join(' · ') || 'Azione personalizzata';

                        return (
                          <div
                            key={flt.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                {critParts.join(' · ') || 'Criterio personalizzato'}
                              </p>
                              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                → {actionSummary}
                              </p>
                            </div>
                            {confirmDeleteRuleId === flt.id ? (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingRuleId === flt.id}
                                  onClick={() => void handleDeleteExistingRule(flt.id)}
                                  className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  {deletingRuleId === flt.id ? '...' : 'Elimina'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRuleId(null)}
                                  className="rounded px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRuleId(flt.id)}
                                className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                                title="Elimina questa regola"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
              {onOpenRulesModule ? (
                <button
                  type="button"
                  disabled={ruleSaving}
                  onClick={() => {
                    setRuleModal(null);
                    onOpenRulesModule();
                  }}
                  className="text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  Apri sezione Regole &amp; Tag →
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={ruleSaving}
                  onClick={() => setRuleModal(null)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={ruleSaving}
                  onClick={() => void handleCreateRuleSubmit()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {ruleSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Attiva regola Gmail
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Newsletter Unsubscribe Confirmation Modal */}
      {unsubscribeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !unsubscribingBusy) setUnsubscribeModal(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <BellOff className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Disiscriviti dalla newsletter
                </h3>
              </div>
              <button
                type="button"
                disabled={unsubscribingBusy}
                onClick={() => setUnsubscribeModal(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3 text-xs text-slate-600 dark:text-slate-300">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  {unsubscribeModal.fromName}
                </p>
                <p className="truncate font-mono text-[11px] text-slate-500">
                  {unsubscribeModal.fromEmail}
                </p>
              </div>

              {unsubscribeModal.parsed.mailto && (
                <div className="rounded-lg border border-rose-200/80 bg-rose-50/50 p-3 dark:border-rose-900/50 dark:bg-rose-950/20">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">
                    Disiscrizione automatica via email
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Verrà inviata un’email di disiscrizione a{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                      {unsubscribeModal.parsed.mailto.to}
                    </span>
                    .
                  </p>
                </div>
              )}

              {unsubscribeModal.parsed.httpsUrl && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">
                    Pagina ufficiale di disiscrizione
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {unsubscribeModal.parsed.httpsUrl}
                  </p>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2 pt-1 text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={unsubscribeArchiveNow}
                  onChange={(e) => setUnsubscribeArchiveNow(e.target.checked)}
                  className="accent-[#0F6CBD]"
                />
                <span>Archivia subito questa email dalla Posta in arrivo</span>
              </label>

              <button
                type="button"
                disabled={unsubscribingBusy}
                onClick={() => {
                  const target = {
                    threadId: unsubscribeModal.threadId,
                    fromName: unsubscribeModal.fromName,
                    fromEmail: unsubscribeModal.fromEmail,
                    subject: unsubscribeModal.subject,
                  };
                  setUnsubscribeModal(null);
                  openRuleModal(target, 'trash');
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:border-[#0F6CBD] hover:text-[#0F6CBD] dark:border-slate-700 dark:text-slate-300"
              >
                <Filter className="h-3.5 w-3.5" />
                Oppure crea una regola per cestinare sempre questo mittente
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={unsubscribingBusy}
                onClick={() => setUnsubscribeModal(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              {unsubscribeModal.parsed.httpsUrl && (
                <a
                  href={unsubscribeModal.parsed.httpsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleUnsubscribeLinkClicked}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Apri link disiscrizione
                </a>
              )}
              {unsubscribeModal.parsed.mailto && (
                <button
                  type="button"
                  disabled={unsubscribingBusy}
                  onClick={() => void handleConfirmUnsubscribeMailto()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {unsubscribingBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BellOff className="h-3.5 w-3.5" />
                  )}
                  Invia disiscrizione
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <OsmMapModal
        open={Boolean(osmMapTarget)}
        initialAddress={osmMapTarget?.address || ''}
        title={osmMapTarget?.title}
        onClose={() => setOsmMapTarget(null)}
        onUseInCalendar={
          osmMapTarget?.thread
            ? (addr) => {
                const t = osmMapTarget.thread!;
                onScheduleFromEmail(
                  t.lastMessage.subject,
                  `Rif. email da ${t.lastMessage.fromName}: ${t.lastMessage.snippet}`,
                  t.lastMessage.fromEmail,
                  { location: addr }
                );
                onNotify('Indirizzo inserito nel campo Luogo del nuovo evento.', 'success');
              }
            : undefined
        }
        onNotify={onNotify}
      />

      <MailMergeModal
        open={mailMergeOpen}
        onClose={() => setMailMergeOpen(false)}
        token={token}
        userEmail={userEmail}
        signature={signature}
        contacts={contacts}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
        onSentBatch={() => {
          void loadFolderThreads(undefined, true);
          onWorkspaceMutated?.();
        }}
      />

      <ShareThreadModal
        open={Boolean(shareThreadTarget)}
        thread={shareThreadTarget}
        userEmail={userEmail}
        userName={userName || userEmail}
        contacts={contacts}
        presenceByEmail={presenceByEmail}
        onClose={() => setShareThreadTarget(null)}
        onShared={(sharedThreadId, updatedExisting) => {
          setShareThreadTarget(null);
          onNotify(
            updatedExisting
              ? 'Email aggiornata in Discussioni.'
              : 'Email aggiunta privatamente a Discussioni.',
            'success'
          );
          onOpenSharedThread?.(sharedThreadId);
        }}
        onNotify={onNotify}
      />

      <AddToProjectModal
        open={Boolean(addToProjectTarget)}
        thread={addToProjectTarget}
        projects={allProjects}
        lifecycles={allEmailLifecycles}
        templates={
          lifecycleTemplates.length > 0 ? lifecycleTemplates : DEFAULT_LIFECYCLE_TEMPLATES
        }
        userEmail={userEmail}
        onClose={() => setAddToProjectTarget(null)}
        onAdded={(_projectId, _projectName, summaryText) => {
          setAddToProjectTarget(null);
          onNotify(summaryText, 'success');
        }}
        onOpenProject={(projectId) => {
          setAddToProjectTarget(null);
          onOpenLifecycleCase?.(projectId);
        }}
        onCreateNewProject={(th) => {
          setAddToProjectTarget(null);
          setLifecycleStartMode('project');
          setLifecycleStartTarget(th);
        }}
        onCreateNewLifecycle={(th) => {
          setAddToProjectTarget(null);
          setLifecycleStartMode('lifecycle');
          setLifecycleStartTarget(th);
        }}
        onNotify={onNotify}
      />

      <LifecycleStartModal
        open={Boolean(lifecycleStartTarget)}
        thread={lifecycleStartTarget}
        token={token}
        userEmail={userEmail}
        templates={
          lifecycleTemplates.length > 0 ? lifecycleTemplates : DEFAULT_LIFECYCLE_TEMPLATES
        }
        contacts={contacts}
        initialMode={lifecycleStartMode}
        onClose={() => setLifecycleStartTarget(null)}
        onCreated={(caseId, alreadyExisted, taskCreated, recordKind) => {
          setLifecycleStartTarget(null);
          if (recordKind === 'project') {
            onNotify(
              taskCreated
                ? 'Progetto creato (Aperto) con attività su Google Tasks.'
                : 'Progetto creato e conversazione collegata.',
              'success'
            );
            onOpenLifecycleCase?.(caseId);
            return;
          }
          if (alreadyExisted) {
            onNotify('Questa email ha già un ciclo di vita attivo.', 'success');
            onOpenLifecycleCase?.(caseId);
          } else {
            onNotify(
              taskCreated
                ? 'Email Lifecycle avviato e attività creata in Google Tasks.'
                : 'Email Lifecycle avviato con successo.',
              'success'
            );
          }
        }}
        onOpenTemplateStudio={() => {
          setLifecycleStartTarget(null);
          onOpenLifecycleTemplateStudio?.();
        }}
        onNotify={onNotify}
      />
      {/* Smartphone Floating Compose Button & Reader Bottom Quick Reply Bar */}
      {isMobile && !selectedThreadId && !openedMsgEmail && (
        <button
          type="button"
          onClick={() =>
            onOpenCompose({
              mode: 'new',
              to: '',
              subject: '',
            })
          }
          className="fixed right-4 z-20 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#0F6CBD] px-4 text-xs font-bold text-white shadow-xl transition-transform active:scale-95"
          style={{ bottom: 'calc(70px + env(safe-area-inset-bottom, 0px))' }}
          title="Nuova email"
        >
          <PenSquare className="h-4 w-4" />
          <span>Nuova email</span>
        </button>
      )}

      {isMobile && selectedThreadId && activeMessage && (
        <div
          className="fixed inset-x-0 z-20 flex items-center justify-around border-t border-slate-200 bg-white/95 px-2 py-1.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95"
          style={{ bottom: 'calc(58px + env(safe-area-inset-bottom, 0px))' }}
        >
          <button
            type="button"
            onClick={() => void openInlineMessageAction('reply', activeMessage)}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-lg text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]"
          >
            <Reply className="h-4 w-4" />
            Rispondi
          </button>
          <button
            type="button"
            onClick={() => void openInlineMessageAction('replyAll', activeMessage)}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <ReplyAll className="h-4 w-4" />
            Tutti
          </button>
          <button
            type="button"
            onClick={() => void openInlineMessageAction('forward', activeMessage)}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <Forward className="h-4 w-4" />
            Inoltra
          </button>
        </div>
      )}
      <EmailToSheetModal
        token={token}
        userEmail={userEmail}
        source={emailToSheetSource}
        onClose={() => setEmailToSheetSource(null)}
        onOpenSheetInDrawer={(sheetLink) => {
          setEmailToSheetSource(null);
          setQuickEditWorkspaceLink(sheetLink);
        }}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />
      <WorkspaceQuickEditDrawer
        token={token}
        userEmail={userEmail}
        link={quickEditWorkspaceLink}
        onClose={() => setQuickEditWorkspaceLink(null)}
        onAuthExpired={onAuthExpired}
        onReauthAccount={onReauthAccount}
        onNotify={onNotify}
      />

      {pstTransferModalState && (
        <PstTransferModal
          mode="gmail_to_pst"
          token={token}
          gmailItemIds={pstTransferModalState.itemIds}
          isConversationView={mailConversationView}
          preselectedArchiveId={pstTransferModalState.preselectedArchiveId}
          preselectedFolderId={pstTransferModalState.preselectedFolderId}
          onGmailMoved={async (movedIds, removeFromMail) => {
            if (!removeFromMail) return;
            const rollback = applyOptimisticRemoveThreads(movedIds);
            invalidateTargetFolderCaches('TRASH');
            try {
              await Promise.all(movedIds.map((id) => trashItem(id)));
              onThreadMarkedRead?.();
              void loadLabelsAndFolders(true);
            } catch (err) {
              rollback();
              if (err instanceof WorkspaceAuthError) onAuthExpired();
              else onNotify('Email salvata nel .PST, ma impossibile spostarla nel Cestino.', 'error');
            }
          }}
          onClose={() => setPstTransferModalState(null)}
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
