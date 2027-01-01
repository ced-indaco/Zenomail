import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  AlertTriangle,
  Bold,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  GripHorizontal,
  HardDrive,
  Hourglass,
  ImagePlus,
  Italic,
  LayoutGrid,
  Link2,
  List,
  ListOrdered,
  Loader2,
  MailCheck,
  Maximize2,
  Minimize2,
  Minus,
  MonitorUp,
  Paperclip,
  PenTool,
  RotateCcw,
  Save,
  Send,
  Smile,
  Sparkles,
  Trash2,
  Underline,
  Users,
  X,
} from 'lucide-react';
import {
  ComposePayload,
  deleteDraft,
  OutgoingAttachment,
  saveDraft,
  sendEmail,
  updateDraft,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { sanitizeEmailHtmlWithImages } from '../lib/emailImages';
import { addScheduledSend } from '../lib/scheduledSend';
import { shouldIncludeSignature, type SignaturePlacement } from '../lib/userPreferences';
import {
  findMatchingSenderOption,
  formatSenderOptionLabel,
  resolvePrimarySenderOption,
  type SenderOption,
} from '../lib/senderOptions';
import {
  detectForgottenAttachment,
  getFollowUpPresets,
  saveFollowUp,
} from '../lib/followUpService';
import { askGeminiAssist } from '../lib/geminiClient';
import {
  EmailSketchModal,
  type EmailSketchInsertResult,
  type SketchImageOption,
} from './EmailSketchModal';
import {
  downloadDriveFileAsBlob,
  DriveFile,
  listDriveFiles,
  WorkspaceContact,
} from '../lib/workspaceApis';
import {
  parseDraggedDriveFile,
  ZENO_DRIVE_MIME,
  ZenoDraggedDriveFile,
} from '../lib/zenoDragDrop';
import { EmojiPickerPanel } from './EmojiPickerPanel';
import { EmailContactInput } from './EmailContactInput';
import { CollabDraftPanel } from './CollabDraftPanel';
import { LiveBlockBuilderModal } from './LiveBlockBuilderModal';
import { LiveEmailBlockCard } from './LiveEmailBlockCard';
import { auth } from '../lib/workspaceAuth';
import {
  isInternalWorkspaceDomain,
  isPublicMailDomain,
  normalizeEmailKey,
} from '../lib/presenceService';
import {
  buildLiveBlockEmailFallbackHtml,
  clearCollabCursor,
  COLLAB_CURSOR_IDLE_MS,
  COLLAB_CURSOR_THROTTLE_MS,
  COLLAB_DRAFT_SAVE_DEBOUNCE_MS,
  createCollabDraft,
  extractEmailsFromHeaderList,
  generateCollabSessionId,
  getEditorCharOffsets,
  getLiveBlockById,
  grantLiveBlockParticipants,
  markCollabDraftSent,
  measureCharOffsetCoords,
  restoreEditorCharOffsets,
  setCollabDraftReviewStatus,
  subscribeCollabComments,
  subscribeCollabCursors,
  subscribeCollabDraft,
  updateCollabDraftContent,
  upsertCollabCursor,
  type CollabFieldName,
  type ZenoCollabComment,
  type ZenoCollabCursor,
  type ZenoCollabDraft,
  type ZenoLiveBlock,
} from '../lib/liveEmailService';
import {
  ExternalMonitorPortal,
  openExternalMonitorWindow,
} from '../lib/externalMonitorWindow';

const COMPOSE_FONT_OPTIONS = [
  { label: 'Carattere predefinito', value: '' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Calibri', value: 'Calibri, Carlito, Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", Helvetica, sans-serif' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
];

const COMPOSE_FONT_SIZES = ['12px', '14px', '16px', '18px', '22px', '26px'];

const COMPOSE_TEXT_COLORS: { name: string; hex: string }[] = [
  { name: 'Nero inchiostro', hex: '#0F172A' },
  { name: 'Ardesia scuro', hex: '#334155' },
  { name: 'Grigio medio', hex: '#64748B' },
  { name: 'Grigio chiaro', hex: '#94A3B8' },
  { name: 'Marrone scuro', hex: '#78350F' },
  { name: 'Rosso scuro', hex: '#991B1B' },
  { name: 'Rosso', hex: '#DC2626' },
  { name: 'Corallo', hex: '#E11D48' },
  { name: 'Arancione scuro', hex: '#C2410C' },
  { name: 'Arancione', hex: '#EA580C' },
  { name: 'Ambra', hex: '#D97706' },
  { name: 'Ocra', hex: '#CA8A04' },
  { name: 'Verde bosco', hex: '#166534' },
  { name: 'Verde', hex: '#16A34A' },
  { name: 'Smeraldo', hex: '#059669' },
  { name: 'Ottanio', hex: '#0D9488' },
  { name: 'Ciano', hex: '#0891B2' },
  { name: 'Azzurro', hex: '#0284C7' },
  { name: 'Blu Zeno', hex: '#0F6CBD' },
  { name: 'Blu navy', hex: '#1E3A8A' },
  { name: 'Indaco', hex: '#4F46E5' },
  { name: 'Viola', hex: '#7C3AED' },
  { name: 'Porpora', hex: '#9333EA' },
  { name: 'Magenta', hex: '#C026D3' },
];

function cssColorToHex(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const match = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (!match) return '';
  const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`.toUpperCase();
}

export interface ComposeInitialState {
  mode: 'new' | 'reply' | 'replyAll' | 'forward' | 'draft';
  draftId?: string;
  fromEmail?: string;
  fromName?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  quotedHtml?: string;
  initialBodyHtml?: string;
  preserveBodyHtml?: boolean;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  initialBodyText?: string;
  initialAttachments?: OutgoingAttachment[];
  initialFollowUpDays?: number;
  requestReadReceipt?: boolean;
  collabDraftId?: string;
  initialLiveBlockIds?: string[];
}

interface ComposeModalProps {
  open: boolean;
  initial: ComposeInitialState | null;
  token: string;
  userEmail?: string;
  userName?: string;
  senderOptions?: SenderOption[];
  signature: string;
  signaturePlacement?: SignaturePlacement;
  contacts: WorkspaceContact[];
  inline?: boolean;
  onPopOut?: (current: ComposeInitialState) => void;
  minimized?: boolean;
  dockIndex?: number;
  openOrderIndex?: number;
  zIndex?: number;
  onMinimizeChange?: (minimized: boolean) => void;
  onFocus?: () => void;
  onClose: () => void;
  onSent: () => void;
  onDraftChanged?: () => void;
  onScheduled?: () => void;
  onFollowUpChanged?: () => void;
  onQueueSend?: (data: {
    payload: ComposePayload;
    followUpDays?: number;
    activeDraftId?: string;
    collabDraftId?: string;
    liveBlockIds?: string[];
    sessionInitial: ComposeInitialState;
  }) => void;
  onAuthExpired: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
  isMobile?: boolean;
}

const DEFAULT_WIDTH = 720;
const DEFAULT_HEIGHT = 600;
const MIN_WIDTH = 420;
const MIN_HEIGHT = 380;
const DOCK_WIDTH = 264;
const DOCK_GAP = 10;

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  initial,
  token,
  userEmail,
  userName = '',
  senderOptions,
  signature,
  signaturePlacement,
  contacts,
  inline = false,
  onPopOut,
  minimized,
  dockIndex = 0,
  openOrderIndex = 0,
  zIndex = 40,
  onMinimizeChange,
  onFocus,
  onClose,
  onSent,
  onDraftChanged,
  onScheduled,
  onFollowUpChanged,
  onQueueSend,
  onAuthExpired,
  onNotify,
  isMobile = false,
}) => {
  const [fromEmail, setFromEmail] = useState('');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [bodyVersion, setBodyVersion] = useState(0);

  // Co-authoring & live interactive email blocks state
  const [collabDraftId, setCollabDraftId] = useState<string | null>(null);
  const [collabDraft, setCollabDraft] = useState<ZenoCollabDraft | null>(null);
  const [collabCursors, setCollabCursors] = useState<ZenoCollabCursor[]>([]);
  const [collabComments, setCollabComments] = useState<ZenoCollabComment[]>([]);
  const [collabPanelOpen, setCollabPanelOpen] = useState(false);
  const [collabCreating, setCollabCreating] = useState(false);
  const [collabReviewBusy, setCollabReviewBusy] = useState(false);
  const [collabSyncState, setCollabSyncState] = useState<'idle' | 'saving' | 'synced' | 'error'>('idle');
  const [collabNowMs, setCollabNowMs] = useState(() => Date.now());
  const [liveBlockIds, setLiveBlockIds] = useState<string[]>([]);
  const [liveBlocksCache, setLiveBlocksCache] = useState<Record<string, ZenoLiveBlock>>({});
  const [liveBlockBuilderOpen, setLiveBlockBuilderOpen] = useState(false);
  const [liveBlocksExpanded, setLiveBlocksExpanded] = useState(true);

  const collabSessionIdRef = useRef<string>(generateCollabSessionId());
  const collabRevisionRef = useRef<number>(0);
  const collabHydratedRef = useRef<boolean>(false);
  const collabApplyingRemoteRef = useRef<boolean>(false);
  const collabLastSyncedKeyRef = useRef<string>('');
  const collabSaveTimerRef = useRef<number | null>(null);
  const collabLastCursorAtRef = useRef<number>(0);
  const collabLastCursorSigRef = useRef<string>('');
  const collabIsNonOwnerRef = useRef<boolean>(false);

  const currentUserUid = auth.currentUser?.uid || '';
  const effectiveUserName = userName || auth.currentUser?.displayName || (userEmail ? userEmail.split('@')[0] : 'Utente');
  const isCollabOwner = !collabDraft || !currentUserUid || collabDraft.ownerUid === currentUserUid;
  const isCollabReadOnly = Boolean(collabDraft && collabDraft.status === 'sent');
  collabIsNonOwnerRef.current = Boolean(collabDraft && currentUserUid && collabDraft.ownerUid !== currentUserUid);

  const userOrgDomain = useMemo(() => {
    if (!userEmail) return null;
    const parts = userEmail.split('@');
    const dom = parts.length > 1 ? parts[1].toLowerCase().trim() : null;
    return dom && !isPublicMailDomain(dom) ? dom : null;
  }, [userEmail]);

  const externalRecipients = useMemo(() => {
    if (!userOrgDomain) return [];
    const senderInWorkspaceGroup = isInternalWorkspaceDomain(userOrgDomain);
    const extractMails = (raw: string): string[] => {
      if (!raw) return [];
      const matches =
        raw.match(/<([^>]+)>|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g) || [];
      return matches
        .map((m) => m.replace(/[<>]/g, '').trim().toLowerCase())
        .filter((e) => e.includes('@'));
    };
    const all = [...extractMails(to), ...extractMails(cc), ...extractMails(bcc)];
    const unique = Array.from(new Set(all));
    return unique.filter((email) => {
      const parts = email.split('@');
      if (parts.length < 2) return false;
      const recipientDomain = parts[1].toLowerCase().trim();
      if (senderInWorkspaceGroup) {
        return !isInternalWorkspaceDomain(recipientDomain);
      }
      return recipientDomain !== userOrgDomain;
    });
  }, [to, cc, bcc, userOrgDomain]);

  const [isExpanded, setIsExpanded] = useState(false);
  const [internalMinimized, setInternalMinimized] = useState(false);
  const isMinimized = minimized !== undefined ? minimized : internalMinimized;
  const setMinimizedState = useCallback(
    (next: boolean) => {
      if (onMinimizeChange) {
        onMinimizeChange(next);
      } else {
        setInternalMinimized(next);
      }
    },
    [onMinimizeChange]
  );

  const [windowPos, setWindowPos] = useState<{ x: number; y: number } | null>(null);
  const [windowSize, setWindowSize] = useState<{ w: number; h: number }>({
    w: DEFAULT_WIDTH,
    h: DEFAULT_HEIGHT,
  });
  const [isDraggingWindow, setIsDraggingWindow] = useState(false);
  const [dragOverType, setDragOverType] = useState<'none' | 'files' | 'drive'>('none');
  const [dragHoverZone, setDragHoverZone] = useState<'primary' | 'secondary'>('primary');

  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);
  const [draftStatus, setDraftStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>(
    'idle'
  );
  const [submitting, setSubmitting] = useState(false);

  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [attachingDriveId, setAttachingDriveId] = useState<string | null>(null);

  const [geminiOpen, setGeminiOpen] = useState(false);
  const [geminiPrompt, setGeminiPrompt] = useState('');
  const [geminiTone, setGeminiTone] = useState<'Formale' | 'Cordiale' | 'Sintetico'>('Formale');
  const [geminiGenerating, setGeminiGenerating] = useState(false);
  const [geminiPreview, setGeminiPreview] = useState('');

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('08:30');
  const [scheduling, setScheduling] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [emojiPopoverPos, setEmojiPopoverPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [followUpEnabled, setFollowUpEnabled] = useState(false);
  const [followUpDays, setFollowUpDays] = useState<number>(3);
  const [requestReadReceipt, setRequestReadReceipt] = useState(false);
  const [externalPipWindow, setExternalPipWindow] = useState<Window | null>(null);
  const [textColorPickerOpen, setTextColorPickerOpen] = useState(false);
  const [textColorPopoverPos, setTextColorPopoverPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const [customTextColor, setCustomTextColor] = useState('#0F6CBD');
  const [activeFormats, setActiveFormats] = useState<{
    bold: boolean;
    italic: boolean;
    underline: boolean;
    ul: boolean;
    ol: boolean;
    fontFamily: string;
    fontSize: string;
    textColor: string;
  }>({
    bold: false,
    italic: false,
    underline: false,
    ul: false,
    ol: false,
    fontFamily: '',
    fontSize: '14px',
    textColor: '',
  });
  const [missingAttachmentWarning, setMissingAttachmentWarning] = useState<{
    phrase: string;
    pendingAction: 'send' | 'schedule';
  } | null>(null);

  const mainContentRef = useRef<HTMLDivElement>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const selectedImageRef = useRef<HTMLImageElement | null>(null);
  const [selectedImageBox, setSelectedImageBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    displayWidth: number;
  } | null>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);
  const textColorBtnRef = useRef<HTMLButtonElement>(null);
  const textColorPopoverRef = useRef<HTMLDivElement>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const emojiPopoverRef = useRef<HTMLDivElement>(null);
  const savedEditorRangeRef = useRef<Range | null>(null);
  const lastFocusedFieldRef = useRef<'subject' | 'editor'>('editor');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inlineImageInputRef = useRef<HTMLInputElement>(null);
  const dragFilesCounterRef = useRef(0);
  const openOrderIndexRef = useRef(openOrderIndex);
  openOrderIndexRef.current = openOrderIndex;

  // Refs for serialized auto-save & latest field values
  const activeDraftIdRef = useRef<string | undefined>(undefined);
  const initialSnapshotRef = useRef<string>('');
  const lastSavedSnapshotRef = useRef<string>('');
  const draftSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const autoSaveTimerRef = useRef<number | null>(null);
  const closedOrSentRef = useRef(false);
  const mountedRef = useRef(true);
  const externalPipRef = useRef<Window | null>(null);
  externalPipRef.current = externalPipWindow;

  const effectiveSenderOptions = useMemo<SenderOption[]>(() => {
    if (senderOptions && senderOptions.length > 0) return senderOptions;
    const primary = (userEmail || '').trim().toLowerCase();
    if (!primary || !primary.includes('@')) return [];
    return [
      {
        email: primary,
        displayName: (userName || '').trim(),
        source: 'primary',
        isPrimary: true,
        isVerified: true,
      },
    ];
  }, [senderOptions, userEmail, userName]);

  const selectedSenderOption = useMemo<SenderOption | null>(() => {
    if (fromEmail) {
      const matched = findMatchingSenderOption(fromEmail, effectiveSenderOptions);
      if (matched) return matched;
    }
    return resolvePrimarySenderOption(effectiveSenderOptions, userEmail, userName);
  }, [fromEmail, effectiveSenderOptions, userEmail, userName]);

  const latestRef = useRef({
    fromEmail: '',
    fromName: '',
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    attachments: [] as OutgoingAttachment[],
    initial: null as ComposeInitialState | null,
    token: '',
    requestReadReceipt: false,
    userEmail: '',
  });
  latestRef.current = {
    fromEmail: selectedSenderOption?.email || fromEmail || userEmail || '',
    fromName: selectedSenderOption?.displayName || '',
    to,
    cc,
    bcc,
    subject,
    attachments,
    initial,
    token,
    requestReadReceipt,
    userEmail: userEmail || '',
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (externalPipRef.current && !externalPipRef.current.closed) {
        try {
          externalPipRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    if (attachments.length > 0 && missingAttachmentWarning) {
      setMissingAttachmentWarning(null);
    }
  }, [attachments.length, missingAttachmentWarning]);

  const updateEmojiPopoverPosition = useCallback(() => {
    const container = mainContentRef.current;
    const btn = emojiBtnRef.current;
    if (!container || !btn) return;
    const cRect = container.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const width = Math.min(288, Math.max(220, cRect.width - 16));
    const idealLeft = bRect.right - cRect.left - width;
    const left = Math.max(8, Math.min(idealLeft, Math.max(8, cRect.width - width - 8)));
    const top = Math.max(8, bRect.bottom - cRect.top + 6);
    const maxHeight = Math.max(160, cRect.height - top - 10);
    setEmojiPopoverPos({ top, left, width, maxHeight });
  }, []);

  const updateTextColorPopoverPosition = useCallback(() => {
    const container = mainContentRef.current;
    const btn = textColorBtnRef.current;
    if (!container || !btn) return;
    const cRect = container.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const width = Math.min(256, Math.max(216, cRect.width - 16));
    const idealLeft = bRect.left - cRect.left;
    const left = Math.max(8, Math.min(idealLeft, Math.max(8, cRect.width - width - 8)));
    const top = Math.max(8, bRect.bottom - cRect.top + 6);
    setTextColorPopoverPos({ top, left, width });
  }, []);

  useEffect(() => {
    if (isMinimized && emojiPickerOpen) {
      setEmojiPickerOpen(false);
    }
    if (isMinimized && textColorPickerOpen) {
      setTextColorPickerOpen(false);
    }
  }, [isMinimized, emojiPickerOpen, textColorPickerOpen]);

  useEffect(() => {
    if (!textColorPickerOpen) return;
    updateTextColorPopoverPosition();
    const ownerDoc = mainContentRef.current?.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const inPopover = textColorPopoverRef.current?.contains(target);
      const inButton = textColorBtnRef.current?.contains(target);
      if (!inPopover && !inButton) {
        setTextColorPickerOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTextColorPickerOpen(false);
      }
    };
    ownerWin.addEventListener('resize', updateTextColorPopoverPosition);
    ownerDoc.addEventListener('mousedown', handleOutsideClick);
    ownerDoc.addEventListener('keydown', handleKeyDown);
    return () => {
      ownerWin.removeEventListener('resize', updateTextColorPopoverPosition);
      ownerDoc.removeEventListener('mousedown', handleOutsideClick);
      ownerDoc.removeEventListener('keydown', handleKeyDown);
    };
  }, [textColorPickerOpen, windowSize.w, windowSize.h, isExpanded, externalPipWindow, updateTextColorPopoverPosition]);

  useEffect(() => {
    if (!emojiPickerOpen) return;
    updateEmojiPopoverPosition();
    const ownerDoc = mainContentRef.current?.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const inPopover = emojiPopoverRef.current?.contains(target);
      const inButton = emojiBtnRef.current?.contains(target);
      if (!inPopover && !inButton) {
        setEmojiPickerOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEmojiPickerOpen(false);
      }
    };
    ownerWin.addEventListener('resize', updateEmojiPopoverPosition);
    ownerDoc.addEventListener('mousedown', handleOutsideClick);
    ownerDoc.addEventListener('keydown', handleKeyDown);
    return () => {
      ownerWin.removeEventListener('resize', updateEmojiPopoverPosition);
      ownerDoc.removeEventListener('mousedown', handleOutsideClick);
      ownerDoc.removeEventListener('keydown', handleKeyDown);
    };
  }, [emojiPickerOpen, windowSize.w, windowSize.h, isExpanded, externalPipWindow, updateEmojiPopoverPosition]);

  const syncActiveFormats = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const doc = editor.ownerDocument;
    const win = doc.defaultView || window;
    const sel = win.getSelection();
    let detectedFont = '';
    let detectedSize = '14px';
    let detectedColor = '';

    if (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const node = sel.anchorNode;
      const el = node
        ? node.nodeType === Node.ELEMENT_NODE
          ? (node as HTMLElement)
          : node.parentElement
        : null;
      if (el && editor.contains(el)) {
        const computed = win.getComputedStyle(el);
        const cf = (el.style.fontFamily || computed.fontFamily || '').toLowerCase();
        const matchFont = COMPOSE_FONT_OPTIONS.find((opt) => {
          if (!opt.value) return false;
          const primary = opt.label.toLowerCase();
          return cf.includes(primary);
        });
        if (matchFont) detectedFont = matchFont.value;
        const sizeNum = parseFloat(el.style.fontSize || computed.fontSize || '14');
        if (Number.isFinite(sizeNum)) {
          const closest = COMPOSE_FONT_SIZES.reduce((best, cur) =>
            Math.abs(parseFloat(cur) - sizeNum) < Math.abs(parseFloat(best) - sizeNum) ? cur : best
          );
          detectedSize = closest;
        }
        // Walk up to editor root for an explicitly applied inline text color
        let colorWalk: HTMLElement | null = el;
        while (colorWalk && colorWalk !== editor) {
          const explicitColor =
            colorWalk.style.color ||
            (colorWalk.tagName === 'FONT' ? colorWalk.getAttribute('color') : '');
          if (explicitColor && explicitColor !== 'inherit' && explicitColor !== 'initial') {
            detectedColor = cssColorToHex(explicitColor);
            break;
          }
          colorWalk = colorWalk.parentElement;
        }
      }
    }

    try {
      setActiveFormats({
        bold: doc.queryCommandState('bold'),
        italic: doc.queryCommandState('italic'),
        underline: doc.queryCommandState('underline'),
        ul: doc.queryCommandState('insertUnorderedList'),
        ol: doc.queryCommandState('insertOrderedList'),
        fontFamily: detectedFont,
        fontSize: detectedSize,
        textColor: detectedColor,
      });
      if (detectedColor) {
        setCustomTextColor(detectedColor);
      }
    } catch {
      // ignore in case command state query is unsupported
    }
  }, []);

  const saveEditorSelection = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const doc = editor.ownerDocument;
    const sel = doc.defaultView?.getSelection() || window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) {
      savedEditorRangeRef.current = range.cloneRange();
      syncActiveFormats();
    }
  }, [syncActiveFormats]);

  const handleInsertEmojiIntoEmail = useCallback((emoji: string) => {
    if (lastFocusedFieldRef.current === 'subject' && subjectInputRef.current) {
      const input = subjectInputRef.current;
      const start =
        typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
      const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
      const nextValue = `${input.value.slice(0, start)}${emoji}${input.value.slice(end)}`;
      setSubject(nextValue);
      window.requestAnimationFrame(() => {
        if (subjectInputRef.current) {
          subjectInputRef.current.focus();
          const pos = start + emoji.length;
          subjectInputRef.current.setSelectionRange(pos, pos);
        }
      });
      return;
    }

    const editor = editorRef.current;
    if (!editor) return;
    const doc = editor.ownerDocument;
    const win = doc.defaultView || window;
    editor.focus();

    const sel = win.getSelection();
    let targetRange: Range | null = null;
    if (
      savedEditorRangeRef.current &&
      editor.contains(savedEditorRangeRef.current.commonAncestorContainer)
    ) {
      targetRange = savedEditorRangeRef.current.cloneRange();
    } else if (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      targetRange = sel.getRangeAt(0).cloneRange();
    } else {
      targetRange = doc.createRange();
      const anchor =
        editor.querySelector('[data-zeno-sig="1"]') ||
        editor.querySelector('[data-zeno-quote="1"]');
      if (anchor && anchor.parentNode === editor) {
        targetRange.setStartBefore(anchor);
        targetRange.collapse(true);
      } else {
        targetRange.selectNodeContents(editor);
        targetRange.collapse(false);
      }
    }

    targetRange.deleteContents();
    const textNode = doc.createTextNode(emoji);
    targetRange.insertNode(textNode);

    const afterRange = doc.createRange();
    afterRange.setStartAfter(textNode);
    afterRange.collapse(true);
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(afterRange);
    }
    savedEditorRangeRef.current = afterRange.cloneRange();
    setBodyVersion((v) => v + 1);
  }, []);

  const clampWindowRect = useCallback(
    (x: number, y: number, w: number, h: number) => {
      if (typeof window === 'undefined') return { x, y, w, h };
      const maxW = Math.max(MIN_WIDTH, window.innerWidth - 24);
      const maxH = Math.max(MIN_HEIGHT, window.innerHeight - 24);
      const clampedW = Math.min(w, maxW);
      const clampedH = Math.min(h, maxH);
      const clampedX = Math.max(8, Math.min(x, Math.max(8, window.innerWidth - clampedW - 8)));
      const clampedY = Math.max(8, Math.min(y, Math.max(8, window.innerHeight - 52)));
      return { x: clampedX, y: clampedY, w: clampedW, h: clampedH };
    },
    []
  );

  // Keep window inside viewport on browser resize
  useEffect(() => {
    const onResize = () => {
      setWindowPos((prev) => {
        if (!prev) return prev;
        const clamped = clampWindowRect(prev.x, prev.y, windowSize.w, windowSize.h);
        return { x: clamped.x, y: clamped.y };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampWindowRect, windowSize.w, windowSize.h]);

  const textToSafeParagraphsHtml = (raw: string): string => {
    const escapeHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const blocks = raw
      .trim()
      .split(/\n{2,}/)
      .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
      .join('');
    return blocks || '<p><br></p>';
  };

  const getUserTypedBodyPresent = (): boolean => {
    const el = editorRef.current;
    if (!el) return false;
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-zeno-sig="1"], [data-zeno-quote="1"]').forEach((n) => n.remove());
    const text = (clone.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (text.length > 0) return true;
    return Boolean(clone.querySelector('img, table, ul, ol'));
  };

  const computeSnapshot = (
    curTo: string,
    curCc: string,
    curBcc: string,
    curSubject: string,
    curHtml: string,
    curAttachments: OutgoingAttachment[],
    curFromEmail?: string
  ): string => {
    return JSON.stringify({
      from: (curFromEmail || '').trim().toLowerCase(),
      to: curTo.trim(),
      cc: curCc.trim(),
      bcc: curBcc.trim(),
      subject: curSubject.trim(),
      html: curHtml,
      atts: curAttachments.map((a) => `${a.filename}:${a.base64Content.length}`),
    });
  };

  // Initialize Compose fields when opened or switching target compose initial
  useEffect(() => {
    if (!open || !initial) return;
    closedOrSentRef.current = false;
    dragFilesCounterRef.current = 0;
    selectedImageRef.current = null;
    setSelectedImageBox(null);
    setDragOverType('none');
    setActiveDraftId(initial.draftId);
    activeDraftIdRef.current = initial.draftId;
    setFromEmail((initial.fromEmail || userEmail || '').trim().toLowerCase());
    setTo(initial.to || '');
    setCc(initial.cc || '');
    setBcc(initial.bcc || '');
    setShowCcBcc(Boolean(initial.cc || initial.bcc));
    setSubject(initial.subject || '');
    setAttachments(initial.initialAttachments || []);
    setDrivePickerOpen(false);
    setGeminiOpen(false);
    setScheduleOpen(false);
    setEmojiPickerOpen(false);
    setMissingAttachmentWarning(null);
    setFollowUpEnabled(Boolean(initial.initialFollowUpDays));
    setFollowUpDays(initial.initialFollowUpDays || 3);
    setRequestReadReceipt(Boolean(initial.requestReadReceipt));
    setDraftStatus(initial.draftId ? 'saved' : 'idle');
    setCollabDraftId(initial.collabDraftId || null);
    setCollabDraft(null);
    setCollabCursors([]);
    setCollabComments([]);
    setCollabPanelOpen(Boolean(initial.collabDraftId));
    setCollabSyncState('idle');
    collabHydratedRef.current = false;
    collabRevisionRef.current = 0;
    collabLastSyncedKeyRef.current = '';
    setLiveBlockIds(initial.initialLiveBlockIds ? [...initial.initialLiveBlockIds].slice(0, 8) : []);
    setLiveBlocksExpanded(true);

    // Position bottom-right on first open if not placed yet (cascaded slightly for multi-draft sessions)
    setWindowPos((prev) => {
      if (prev) {
        const clamped = clampWindowRect(prev.x, prev.y, windowSize.w, windowSize.h);
        return { x: clamped.x, y: clamped.y };
      }
      if (typeof window === 'undefined') return { x: 24, y: 80 };
      const initW = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - 32));
      const initH = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, window.innerHeight - 64));
      const offset = (openOrderIndexRef.current % 5) * 28;
      return {
        x: Math.max(12, window.innerWidth - initW - 20 - offset),
        y: Math.max(12, window.innerHeight - initH - 16 - offset),
      };
    });

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setScheduleDate(
      `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
        tomorrow.getDate()
      ).padStart(2, '0')}`
    );
    setScheduleTime('08:30');
    setGeminiPrompt('');
    setGeminiPreview('');

    let renderedHtml = '<p><br></p>';
    if (
      (initial.mode === 'draft' || initial.preserveBodyHtml) &&
      initial.initialBodyHtml !== undefined
    ) {
      const sanitizedDraftHtml = initial.initialBodyHtml
        ? sanitizeEmailHtmlWithImages(initial.initialBodyHtml)
        : initial.initialBodyText
        ? textToSafeParagraphsHtml(initial.initialBodyText)
        : '<p><br></p>';
      renderedHtml = sanitizedDraftHtml || '<p><br></p>';
    } else {
      const bodyHtml = initial.initialBodyText
        ? textToSafeParagraphsHtml(initial.initialBodyText)
        : '<p><br></p>';

      const sigHtml = (() => {
        if (!shouldIncludeSignature(signaturePlacement, initial.mode)) return '';
        if (!signature || !signature.trim()) return '';
        const hasHtmlTags = /<[a-z][\s\S]*>/i.test(signature);
        const rawSig = hasHtmlTags
          ? DOMPurify.sanitize(signature, {
              ALLOWED_TAGS: [
                'a',
                'b',
                'strong',
                'i',
                'em',
                'u',
                'br',
                'p',
                'div',
                'span',
                'img',
                'ul',
                'ol',
                'li',
              ],
              ALLOWED_ATTR: ['href', 'target', 'rel', 'src', 'alt', 'width', 'height', 'style'],
              ALLOW_DATA_ATTR: false,
              ALLOWED_URI_REGEXP:
                /^(?:(?:https?|mailto|tel):|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i,
            })
          : signature
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/\n/g, '<br>');
        return `<br><br><div data-zeno-sig="1" style="color:#475569;font-size:13px;border-top:1px solid #e2e8f0;padding-top:8px;">${rawSig}</div>`;
      })();

      const sanitizedQuote = initial.quotedHtml
        ? sanitizeEmailHtmlWithImages(initial.quotedHtml)
        : '';
      const quoteBlock = sanitizedQuote
        ? `<br><br><div data-zeno-quote="1">${sanitizedQuote}</div>`
        : '';

      renderedHtml = `${bodyHtml}${sigHtml}${quoteBlock}`;
    }

    if (editorRef.current) {
      editorRef.current.innerHTML = renderedHtml;
    }

    const snap = computeSnapshot(
      initial.to || '',
      initial.cc || '',
      initial.bcc || '',
      initial.subject || '',
      editorRef.current?.innerHTML || renderedHtml,
      initial.initialAttachments || [],
      initial.fromEmail || userEmail || ''
    );
    initialSnapshotRef.current = snap;
    lastSavedSnapshotRef.current = snap;
    setBodyVersion(0);
  }, [open, initial, signature, signaturePlacement, userEmail, clampWindowRect, windowSize.w, windowSize.h]);

  // Expire idle remote collaborator cursors periodically while a shared draft is open
  useEffect(() => {
    if (!open || !collabDraftId) return;
    const timer = window.setInterval(() => setCollabNowMs(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, [open, collabDraftId]);

  // Subscribe to collaborative draft document, live cursors, and margin comments
  useEffect(() => {
    if (!open || !collabDraftId) return;
    const activeId = collabDraftId;
    const actor = effectiveUserName;
    const unsubDraft = subscribeCollabDraft(
      activeId,
      (remote) => {
        if (!remote) {
          setCollabDraft(null);
          return;
        }
        setCollabDraft(remote);
        const isFirstHydration = !collabHydratedRef.current;
        const isFromOtherSession =
          remote.lastEditorSessionId !== collabSessionIdRef.current;
        if (isFirstHydration || (isFromOtherSession && remote.revision >= collabRevisionRef.current)) {
          collabHydratedRef.current = true;
          collabRevisionRef.current = remote.revision;
          const safeRemoteHtml = DOMPurify.sanitize(remote.bodyHtml || '<p><br></p>', {
            ALLOW_DATA_ATTR: true,
            ALLOWED_URI_REGEXP:
              /^(?:(?:https?|mailto|tel):|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i,
          });
          collabLastSyncedKeyRef.current = JSON.stringify([
            remote.to,
            remote.cc,
            remote.bcc,
            remote.subject,
            safeRemoteHtml,
            remote.liveBlockIds,
          ]);
          collabApplyingRemoteRef.current = true;
          setTo(remote.to);
          setCc(remote.cc);
          setBcc(remote.bcc);
          if (remote.cc || remote.bcc) setShowCcBcc(true);
          setSubject(remote.subject);
          setLiveBlockIds(remote.liveBlockIds);
          if (editorRef.current && editorRef.current.innerHTML !== safeRemoteHtml) {
            const editorEl = editorRef.current;
            const hasFocus = editorEl.ownerDocument.activeElement === editorEl;
            const savedOffsets = hasFocus ? getEditorCharOffsets(editorEl) : null;
            editorEl.innerHTML = safeRemoteHtml || '<p><br></p>';
            if (hasFocus && savedOffsets) {
              restoreEditorCharOffsets(editorEl, savedOffsets.start, savedOffsets.end);
            }
            setBodyVersion((v) => v + 1);
          }
          queueMicrotask(() => {
            collabApplyingRemoteRef.current = false;
          });
        } else if (remote.revision > collabRevisionRef.current) {
          collabRevisionRef.current = remote.revision;
        }
      },
      (msg) => {
        onNotify(msg, 'error');
      }
    );
    const unsubCursors = subscribeCollabCursors(activeId, setCollabCursors);
    const unsubComments = subscribeCollabComments(activeId, setCollabComments);
    return () => {
      unsubDraft();
      unsubCursors();
      unsubComments();
      void clearCollabCursor(activeId, actor);
    };
  }, [open, collabDraftId, effectiveUserName, onNotify]);

  // Debounced sync of collaborative draft edits (minimum 1050ms debounce, skip no-ops)
  useEffect(() => {
    if (!open || !collabDraftId || !collabDraft || collabDraft.status !== 'draft') return;
    if (!collabHydratedRef.current || collabApplyingRemoteRef.current) return;
    const htmlBody = (editorRef.current?.innerHTML || '').replace(/\u200B/g, '');
    const key = JSON.stringify([to, cc, bcc, subject, htmlBody, liveBlockIds]);
    if (key === collabLastSyncedKeyRef.current) return;

    if (collabSaveTimerRef.current) {
      window.clearTimeout(collabSaveTimerRef.current);
    }
    setCollabSyncState('saving');
    collabSaveTimerRef.current = window.setTimeout(() => {
      collabSaveTimerRef.current = null;
      if (closedOrSentRef.current) return;
      const latestHtml = (editorRef.current?.innerHTML || '').replace(/\u200B/g, '');
      const latestKey = JSON.stringify([to, cc, bcc, subject, latestHtml, liveBlockIds]);
      if (latestKey === collabLastSyncedKeyRef.current) {
        setCollabSyncState('synced');
        return;
      }
      void updateCollabDraftContent({
        draftId: collabDraftId,
        to,
        cc,
        bcc,
        subject,
        bodyHtml: latestHtml,
        liveBlockIds,
        gmailDraftId: isCollabOwner ? activeDraftIdRef.current || '' : collabDraft.gmailDraftId,
        currentRevision: collabRevisionRef.current || collabDraft.revision,
        editorName: effectiveUserName,
        sessionId: collabSessionIdRef.current,
      })
        .then((nextRev) => {
          collabRevisionRef.current = nextRev;
          collabLastSyncedKeyRef.current = latestKey;
          setCollabSyncState('synced');
        })
        .catch(() => {
          setCollabSyncState('error');
        });
    }, COLLAB_DRAFT_SAVE_DEBOUNCE_MS);

    return () => {
      if (collabSaveTimerRef.current) {
        window.clearTimeout(collabSaveTimerRef.current);
        collabSaveTimerRef.current = null;
      }
    };
  }, [open, collabDraftId, collabDraft, to, cc, bcc, subject, bodyVersion, liveBlockIds, isCollabOwner, effectiveUserName]);

  const broadcastCollabCursor = useCallback(
    (field: CollabFieldName, force = false) => {
      if (!collabDraftId || !collabDraft || collabDraft.status !== 'draft') return;
      const now = Date.now();
      let charOffset = 0;
      let selectionEnd = 0;
      let caretX = 0;
      let caretY = 0;
      if (field === 'editor' && editorRef.current) {
        const offsets = getEditorCharOffsets(editorRef.current);
        if (offsets) {
          charOffset = offsets.start;
          selectionEnd = offsets.end;
          const coords = measureCharOffsetCoords(editorRef.current, offsets.start);
          if (coords) {
            caretX = coords.x;
            caretY = coords.y;
          }
        }
      }
      const sig = `${field}:${charOffset}:${selectionEnd}`;
      if (!force && sig === collabLastCursorSigRef.current) return;
      if (!force && now - collabLastCursorAtRef.current < COLLAB_CURSOR_THROTTLE_MS) return;
      collabLastCursorAtRef.current = now;
      collabLastCursorSigRef.current = sig;
      void upsertCollabCursor({
        draftId: collabDraftId,
        name: effectiveUserName,
        field,
        charOffset,
        selectionEnd,
        caretX,
        caretY,
        active: field !== 'idle',
      });
    },
    [collabDraftId, collabDraft, effectiveUserName]
  );

  const remoteActiveCursors = useMemo(() => {
    const myNorm = normalizeEmailKey(userEmail || '');
    return collabCursors.filter((c) => {
      if (!c.active) return false;
      if (c.ownerUid && currentUserUid && c.ownerUid === currentUserUid) return false;
      if (myNorm && normalizeEmailKey(c.email) === myNorm) return false;
      if (c.updatedAtMs && collabNowMs - c.updatedAtMs > COLLAB_CURSOR_IDLE_MS) return false;
      return true;
    });
  }, [collabCursors, userEmail, currentUserUid, collabNowMs]);

  const remoteEditorMarkers = useMemo(() => {
    void bodyVersion;
    const editorEl = editorRef.current;
    return remoteActiveCursors
      .filter((c) => c.field === 'editor')
      .map((c) => {
        const measured = editorEl ? measureCharOffsetCoords(editorEl, c.charOffset) : null;
        return {
          cursor: c,
          x: measured ? measured.x : Math.max(12, c.caretX),
          y: measured ? measured.y : Math.max(12, c.caretY),
          height: measured ? measured.height : 18,
        };
      });
  }, [remoteActiveCursors, bodyVersion]);

  const renderFieldPresenceBadges = (field: 'to' | 'cc' | 'bcc' | 'subject') => {
    const matches = remoteActiveCursors.filter((c) => c.field === field);
    if (matches.length === 0) return null;
    return (
      <div className="flex items-center gap-1 shrink-0">
        {matches.slice(0, 3).map((c) => (
          <span
            key={c.emailHash}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
            style={{ backgroundColor: c.color }}
            title={`${c.name} sta modificando questo campo`}
          >
            {c.name.split(' ')[0]}
          </span>
        ))}
      </div>
    );
  };

  const handleStartCollabSharing = useCallback(
    async (initialCollaborator?: { email: string; name?: string }) => {
      setCollabCreating(true);
      try {
        const htmlBody = (editorRef.current?.innerHTML || '').replace(/\u200B/g, '');
        const created = await createCollabDraft({
          ownerName: effectiveUserName,
          to,
          cc,
          bcc,
          subject,
          bodyHtml: htmlBody,
          liveBlockIds,
          gmailDraftId: activeDraftIdRef.current || '',
          sessionId: collabSessionIdRef.current,
          initialCollaborators: initialCollaborator ? [initialCollaborator] : [],
        });
        collabHydratedRef.current = true;
        collabRevisionRef.current = created.revision;
        collabLastSyncedKeyRef.current = JSON.stringify([
          created.to,
          created.cc,
          created.bcc,
          created.subject,
          created.bodyHtml,
          created.liveBlockIds,
        ]);
        setCollabDraft(created);
        setCollabDraftId(created.id);
        setCollabSyncState('synced');
        onNotify(
          initialCollaborator
            ? `Bozza condivisa con ${initialCollaborator.name || initialCollaborator.email}.`
            : 'Co-authoring attivato: la bozza è ora in "Bozze condivise".',
          'success'
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile attivare la bozza condivisa.',
          'error'
        );
        throw err;
      } finally {
        setCollabCreating(false);
      }
    },
    [effectiveUserName, to, cc, bcc, subject, liveBlockIds, onNotify]
  );

  const handleCaptureSelectionQuote = useCallback((): string => {
    const editorEl = editorRef.current;
    if (!editorEl) return '';
    const sel = editorEl.ownerDocument.getSelection();
    if (!sel || sel.rangeCount === 0) return '';
    const range = sel.getRangeAt(0);
    if (!editorEl.contains(range.commonAncestorContainer)) return '';
    return sel.toString().trim();
  }, []);

  const handleToggleCollabReadyQuick = useCallback(async () => {
    if (!collabDraft || collabDraft.status !== 'draft' || collabReviewBusy) return;
    setCollabReviewBusy(true);
    try {
      const next = collabDraft.reviewStatus === 'ready' ? 'editing' : 'ready';
      await setCollabDraftReviewStatus(collabDraft.id, next, effectiveUserName);
      onNotify(
        next === 'ready'
          ? 'Bozza segnata pronta per l’invio.'
          : 'Bozza riaperta in modifica.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore stato bozza.', 'error');
    } finally {
      setCollabReviewBusy(false);
    }
  }, [collabDraft, collabReviewBusy, effectiveUserName, onNotify]);

  const handleCreatedLiveBlock = useCallback((block: ZenoLiveBlock) => {
    setLiveBlocksCache((prev) => ({ ...prev, [block.id]: block }));
    setLiveBlockIds((prev) => (prev.includes(block.id) ? prev : [...prev, block.id].slice(0, 8)));
    setLiveBlocksExpanded(true);
  }, []);

  const handleRemoveLiveBlock = useCallback((blockId: string) => {
    setLiveBlockIds((prev) => prev.filter((id) => id !== blockId));
  }, []);

  const preparePayloadWithLiveBlocks = useCallback(
    async (basePayload: ComposePayload): Promise<ComposePayload> => {
      if (liveBlockIds.length === 0) return basePayload;
      const recipientEmails = extractEmailsFromHeaderList(
        basePayload.to,
        basePayload.cc,
        basePayload.bcc,
        ...(collabDraft ? [collabDraft.ownerEmail, ...collabDraft.collaborators.map((c) => c.email)] : [])
      );
      const chunks: string[] = [];
      for (const id of liveBlockIds) {
        if (basePayload.htmlBody.includes(`[zeno-live:${id}]`)) {
          await grantLiveBlockParticipants(id, recipientEmails).catch(() => {});
          continue;
        }
        const granted = await grantLiveBlockParticipants(id, recipientEmails).catch(() => null);
        const block = granted || liveBlocksCache[id] || (await getLiveBlockById(id).catch(() => null));
        if (block) {
          chunks.push(buildLiveBlockEmailFallbackHtml(block));
        }
      }
      if (chunks.length === 0) return basePayload;
      return {
        ...basePayload,
        htmlBody: `${basePayload.htmlBody}${chunks.join('')}`,
      };
    },
    [liveBlockIds, collabDraft, liveBlocksCache]
  );

  const unresolvedCollabComments = useMemo(
    () => collabComments.filter((c) => !c.resolved).length,
    [collabComments]
  );

  const buildCurrentPayload = useCallback((): ComposePayload => {
    const cur = latestRef.current;
    const rawHtml = (editorRef.current?.innerHTML || '').replace(/\u200B/g, '');
    const selectedFrom = (cur.fromEmail || '').trim().toLowerCase();
    const primaryUser = (cur.userEmail || '').trim().toLowerCase();
    const useExplicitFrom = Boolean(selectedFrom && selectedFrom !== primaryUser);
    const receiptAddr = (useExplicitFrom ? selectedFrom : primaryUser) || undefined;
    return {
      ...(useExplicitFrom
        ? {
            from: selectedFrom,
            fromName: cur.fromName || undefined,
          }
        : {}),
      to: cur.to.trim().replace(/,\s*$/, ''),
      cc: cur.cc.trim().replace(/,\s*$/, ''),
      bcc: cur.bcc.trim().replace(/,\s*$/, ''),
      subject: cur.subject.trim() || '(Nessun oggetto)',
      htmlBody: rawHtml,
      threadId: cur.initial?.threadId,
      inReplyTo: cur.initial?.inReplyTo,
      references: cur.initial?.references,
      attachments: cur.attachments,
      dispositionNotificationTo: cur.requestReadReceipt ? receiptAddr : undefined,
    };
  }, []);

  const hasMeaningfulUserContent = useCallback((): boolean => {
    const cur = latestRef.current;
    if (cur.to.trim() || cur.cc.trim() || cur.bcc.trim() || cur.subject.trim()) return true;
    if (cur.attachments.length > 0) return true;
    return getUserTypedBodyPresent();
  }, []);

  const performAutoSave = useCallback(
    (notifyOnSave = false): Promise<boolean> => {
      const task = draftSaveChainRef.current.then(async () => {
        if (closedOrSentRef.current) return false;
        const cur = latestRef.current;
        if (!cur.initial || !cur.token) return false;
        if (collabIsNonOwnerRef.current) return false;

        const htmlBody = editorRef.current?.innerHTML || '';
        const snap = computeSnapshot(
          cur.to,
          cur.cc,
          cur.bcc,
          cur.subject,
          htmlBody,
          cur.attachments,
          cur.fromEmail
        );
        if (snap === lastSavedSnapshotRef.current) return false;
        if (!activeDraftIdRef.current && !hasMeaningfulUserContent()) return false;

        if (mountedRef.current) setDraftStatus('saving');
        const payload = buildCurrentPayload();

        try {
          if (activeDraftIdRef.current) {
            const updated = await updateDraft(cur.token, activeDraftIdRef.current, payload);
            activeDraftIdRef.current = updated.id || activeDraftIdRef.current;
          } else {
            const saved = await saveDraft(cur.token, payload);
            activeDraftIdRef.current = saved.id;
          }
          lastSavedSnapshotRef.current = snap;
          if (mountedRef.current) {
            setActiveDraftId(activeDraftIdRef.current);
            setDraftStatus('saved');
          }
          onDraftChanged?.();
          if (notifyOnSave) {
            onNotify('Bozza salvata in Gmail.', 'success');
          }
          return true;
        } catch (err) {
          if (err instanceof WorkspaceAuthError) {
            onAuthExpired();
          } else if (mountedRef.current) {
            setDraftStatus('error');
          }
          return false;
        }
      });

      draftSaveChainRef.current = task.then(
        () => undefined,
        () => undefined
      );
      return task;
    },
    [buildCurrentPayload, hasMeaningfulUserContent, onAuthExpired, onDraftChanged, onNotify]
  );

  // Debounced automatic draft save whenever user edits any field, body, or attachments
  useEffect(() => {
    if (!open || !initial || closedOrSentRef.current) return;
    const htmlBody = editorRef.current?.innerHTML || '';
    const effectiveFrom = selectedSenderOption?.email || fromEmail || userEmail || '';
    const snap = computeSnapshot(to, cc, bcc, subject, htmlBody, attachments, effectiveFrom);
    if (snap === lastSavedSnapshotRef.current) return;
    if (!activeDraftIdRef.current && !hasMeaningfulUserContent()) return;

    setDraftStatus((prev) => (prev === 'saving' ? prev : 'dirty'));
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      void performAutoSave(false);
    }, 1600);

    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    open,
    initial,
    fromEmail,
    selectedSenderOption?.email,
    userEmail,
    to,
    cc,
    bcc,
    subject,
    attachments,
    bodyVersion,
    hasMeaningfulUserContent,
    performAutoSave,
  ]);

  const [sketchModalState, setSketchModalState] = useState<{
    open: boolean;
    mode: 'new' | 'annotate';
    images: SketchImageOption[];
    initialImageId: string | null;
  }>({
    open: false,
    mode: 'new',
    images: [],
    initialImageId: null,
  });

  if (!open || !initial) return null;

  const restoreOrCreateEditorRange = (): {
    editor: HTMLDivElement;
    doc: Document;
    sel: Selection;
    range: Range;
  } | null => {
    const editor = editorRef.current;
    if (!editor) return null;
    const doc = editor.ownerDocument;
    const win = doc.defaultView || window;
    editor.focus();
    const sel = win.getSelection();
    if (!sel) return null;

    if (sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const currentRange = sel.getRangeAt(0);
      savedEditorRangeRef.current = currentRange.cloneRange();
      return { editor, doc, sel, range: currentRange };
    }

    if (
      savedEditorRangeRef.current &&
      editor.contains(savedEditorRangeRef.current.commonAncestorContainer)
    ) {
      const restored = savedEditorRangeRef.current.cloneRange();
      sel.removeAllRanges();
      sel.addRange(restored);
      return { editor, doc, sel, range: restored };
    }

    const fallback = doc.createRange();
    const anchor =
      editor.querySelector('[data-zeno-sig="1"]') ||
      editor.querySelector('[data-zeno-quote="1"]');
    if (anchor && anchor.parentNode === editor && editor.firstChild && editor.firstChild !== anchor) {
      fallback.selectNodeContents(editor.firstChild);
      fallback.collapse(false);
    } else if (editor.firstChild) {
      fallback.setStart(editor.firstChild, 0);
      fallback.collapse(true);
    } else {
      fallback.selectNodeContents(editor);
      fallback.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(fallback);
    savedEditorRangeRef.current = fallback.cloneRange();
    return { editor, doc, sel, range: fallback };
  };

  const execFormat = (cmd: string, value?: string) => {
    const ctx = restoreOrCreateEditorRange();
    if (!ctx) return;

    let executed = false;
    try {
      executed = ctx.doc.execCommand(cmd, false, value);
    } catch {
      executed = false;
    }

    if (cmd === 'insertUnorderedList' || cmd === 'insertOrderedList') {
      const targetTag = cmd === 'insertUnorderedList' ? 'UL' : 'OL';
      let isInList = false;
      let node: Node | null = ctx.sel.anchorNode;
      while (node && node !== ctx.editor) {
        if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === targetTag) {
          isInList = true;
          break;
        }
        node = node.parentNode;
      }

      if (!isInList) {
        const listEl = ctx.doc.createElement(targetTag.toLowerCase());
        const liEl = ctx.doc.createElement('li');
        if (!ctx.range.collapsed) {
          liEl.appendChild(ctx.range.extractContents());
        } else {
          liEl.appendChild(ctx.doc.createElement('br'));
        }
        listEl.appendChild(liEl);
        ctx.range.insertNode(listEl);

        const nextRange = ctx.doc.createRange();
        nextRange.selectNodeContents(liEl);
        nextRange.collapse(liEl.firstChild?.nodeName === 'BR');
        ctx.sel.removeAllRanges();
        ctx.sel.addRange(nextRange);
      } else if (!executed) {
        // already in list
      }
    }

    if (ctx.sel.rangeCount > 0) {
      savedEditorRangeRef.current = ctx.sel.getRangeAt(0).cloneRange();
    }
    syncActiveFormats();
    setBodyVersion((v) => v + 1);
  };

  const applyFontFamily = (fontValue: string) => {
    const ctx = restoreOrCreateEditorRange();
    if (!ctx) return;

    if (ctx.range.collapsed) {
      const span = ctx.doc.createElement('span');
      span.style.fontFamily = fontValue || 'inherit';
      const zwsp = ctx.doc.createTextNode('\u200B');
      span.appendChild(zwsp);
      ctx.range.insertNode(span);
      const nextRange = ctx.doc.createRange();
      nextRange.setStart(zwsp, 1);
      nextRange.collapse(true);
      ctx.sel.removeAllRanges();
      ctx.sel.addRange(nextRange);
      savedEditorRangeRef.current = nextRange.cloneRange();
    } else {
      ctx.doc.execCommand('styleWithCSS', false, 'false');
      ctx.doc.execCommand('fontName', false, '__ZENO_FONT__');
      ctx.editor.querySelectorAll('font[face="__ZENO_FONT__"]').forEach((fontEl) => {
        const span = ctx.doc.createElement('span');
        if (fontValue) {
          span.style.fontFamily = fontValue;
        }
        while (fontEl.firstChild) {
          span.appendChild(fontEl.firstChild);
        }
        fontEl.replaceWith(span);
      });
      ctx.editor.querySelectorAll<HTMLElement>('[style*="__ZENO_FONT__"]').forEach((styledEl) => {
        styledEl.style.fontFamily = fontValue || '';
      });
      if (ctx.sel.rangeCount > 0) {
        savedEditorRangeRef.current = ctx.sel.getRangeAt(0).cloneRange();
      }
    }
    setActiveFormats((prev) => ({ ...prev, fontFamily: fontValue }));
    setBodyVersion((v) => v + 1);
  };

  const applyFontSize = (sizePx: string) => {
    const ctx = restoreOrCreateEditorRange();
    if (!ctx) return;

    if (ctx.range.collapsed) {
      const span = ctx.doc.createElement('span');
      span.style.fontSize = sizePx;
      const zwsp = ctx.doc.createTextNode('\u200B');
      span.appendChild(zwsp);
      ctx.range.insertNode(span);
      const nextRange = ctx.doc.createRange();
      nextRange.setStart(zwsp, 1);
      nextRange.collapse(true);
      ctx.sel.removeAllRanges();
      ctx.sel.addRange(nextRange);
      savedEditorRangeRef.current = nextRange.cloneRange();
    } else {
      ctx.doc.execCommand('styleWithCSS', false, 'false');
      ctx.doc.execCommand('fontSize', false, '7');
      ctx.editor.querySelectorAll('font[size="7"]').forEach((fontEl) => {
        const span = ctx.doc.createElement('span');
        span.style.fontSize = sizePx;
        while (fontEl.firstChild) {
          span.appendChild(fontEl.firstChild);
        }
        fontEl.replaceWith(span);
      });
      if (ctx.sel.rangeCount > 0) {
        savedEditorRangeRef.current = ctx.sel.getRangeAt(0).cloneRange();
      }
    }
    setActiveFormats((prev) => ({ ...prev, fontSize: sizePx }));
    setBodyVersion((v) => v + 1);
  };

  const applyTextColor = (colorHex: string, closePopover = true) => {
    const normalized = colorHex ? cssColorToHex(colorHex) || colorHex : '';
    const ctx = restoreOrCreateEditorRange();
    if (!ctx) return;

    if (ctx.range.collapsed) {
      if (normalized) {
        const span = ctx.doc.createElement('span');
        span.style.color = normalized;
        const zwsp = ctx.doc.createTextNode('\u200B');
        span.appendChild(zwsp);
        ctx.range.insertNode(span);
        const nextRange = ctx.doc.createRange();
        nextRange.setStart(zwsp, 1);
        nextRange.collapse(true);
        ctx.sel.removeAllRanges();
        ctx.sel.addRange(nextRange);
        savedEditorRangeRef.current = nextRange.cloneRange();
      } else {
        // Exit any enclosing colored inline element cleanly for subsequent typing
        let topColored: HTMLElement | null = null;
        let walk: Node | null = ctx.range.startContainer;
        while (walk && walk !== ctx.editor) {
          if (walk.nodeType === Node.ELEMENT_NODE) {
            const el = walk as HTMLElement;
            const hasColor = Boolean(
              el.style.color || (el.tagName === 'FONT' && el.getAttribute('color'))
            );
            if (hasColor && (el.tagName === 'SPAN' || el.tagName === 'FONT')) {
              topColored = el;
            }
          }
          walk = walk.parentNode;
        }
        const zwsp = ctx.doc.createTextNode('\u200B');
        if (topColored && topColored.parentNode) {
          const afterRange = ctx.doc.createRange();
          afterRange.setStart(ctx.range.endContainer, ctx.range.endOffset);
          afterRange.setEndAfter(topColored);
          const trailing = afterRange.extractContents();
          topColored.parentNode.insertBefore(zwsp, topColored.nextSibling);
          if (trailing.textContent && trailing.textContent.replace(/\u200B/g, '').length > 0) {
            topColored.parentNode.insertBefore(trailing, zwsp.nextSibling);
          }
          if (!topColored.textContent || topColored.textContent === '\u200B') {
            topColored.remove();
          }
        } else {
          ctx.range.insertNode(zwsp);
        }
        const nextRange = ctx.doc.createRange();
        nextRange.setStart(zwsp, 1);
        nextRange.collapse(true);
        ctx.sel.removeAllRanges();
        ctx.sel.addRange(nextRange);
        savedEditorRangeRef.current = nextRange.cloneRange();
      }
    } else {
      const sentinelHex = '#010203';
      ctx.doc.execCommand('styleWithCSS', false, 'false');
      ctx.doc.execCommand('foreColor', false, sentinelHex);
      const touched: HTMLElement[] = [];

      ctx.editor.querySelectorAll('font[color]').forEach((fontEl) => {
        const attrHex = cssColorToHex(fontEl.getAttribute('color'));
        if (attrHex !== sentinelHex) return;
        if (normalized) {
          const span = ctx.doc.createElement('span');
          span.style.color = normalized;
          while (fontEl.firstChild) {
            span.appendChild(fontEl.firstChild);
          }
          span.querySelectorAll<HTMLElement>('[style*="color"]').forEach((child) => {
            child.style.color = '';
          });
          span.querySelectorAll('font[color]').forEach((child) => {
            child.removeAttribute('color');
          });
          fontEl.replaceWith(span);
          touched.push(span);
        } else {
          const span = ctx.doc.createElement('span');
          while (fontEl.firstChild) {
            span.appendChild(fontEl.firstChild);
          }
          span.querySelectorAll<HTMLElement>('[style*="color"]').forEach((child) => {
            child.style.color = '';
          });
          span.querySelectorAll('font[color]').forEach((child) => {
            child.removeAttribute('color');
          });
          fontEl.replaceWith(span);
          touched.push(span);
        }
      });

      ctx.editor.querySelectorAll<HTMLElement>('[style*="color"]').forEach((styledEl) => {
        if (cssColorToHex(styledEl.style.color) === sentinelHex) {
          styledEl.style.color = normalized;
          touched.push(styledEl);
        }
      });

      if (touched.length > 0) {
        const nextRange = ctx.doc.createRange();
        nextRange.setStartBefore(touched[0]);
        nextRange.setEndAfter(touched[touched.length - 1]);
        ctx.sel.removeAllRanges();
        ctx.sel.addRange(nextRange);
        savedEditorRangeRef.current = nextRange.cloneRange();
      } else if (ctx.sel.rangeCount > 0) {
        savedEditorRangeRef.current = ctx.sel.getRangeAt(0).cloneRange();
      }
    }

    if (normalized) {
      setCustomTextColor(normalized);
    }
    setActiveFormats((prev) => ({ ...prev, textColor: normalized }));
    setBodyVersion((v) => v + 1);
    if (closePopover) {
      setTextColorPickerOpen(false);
    }
  };

  const clearSelectedImage = useCallback(() => {
    selectedImageRef.current = null;
    setSelectedImageBox(null);
  }, []);

  const syncSelectedImageOverlay = useCallback(() => {
    const img = selectedImageRef.current;
    const wrap = editorWrapRef.current;
    const editor = editorRef.current;
    if (!img || !wrap || !editor || !img.isConnected || !editor.contains(img)) {
      selectedImageRef.current = null;
      setSelectedImageBox(null);
      return;
    }
    const imgRect = img.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return;
    setSelectedImageBox({
      left: imgRect.left - wrapRect.left,
      top: imgRect.top - wrapRect.top,
      width: imgRect.width,
      height: imgRect.height,
      displayWidth: Math.round(imgRect.width),
    });
  }, []);

  const selectEditorImage = useCallback(
    (img: HTMLImageElement) => {
      if (isCollabReadOnly) return;
      if (img.closest('[data-zeno-quote="1"]')) return;
      selectedImageRef.current = img;
      syncSelectedImageOverlay();
      if (!img.complete) {
        img.addEventListener(
          'load',
          () => {
            if (mountedRef.current && selectedImageRef.current === img) {
              syncSelectedImageOverlay();
            }
          },
          { once: true }
        );
      }
    },
    [isCollabReadOnly, syncSelectedImageOverlay]
  );

  const applySelectedImageWidth = useCallback(
    (widthPx: number | null, triggerSave = true) => {
      const img = selectedImageRef.current;
      const editor = editorRef.current;
      if (!img || !editor || !img.isConnected || !editor.contains(img)) return;
      const maxEditorWidth = Math.max(120, editor.clientWidth || 560);
      if (widthPx === null) {
        img.removeAttribute('width');
        img.style.width = '';
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
      } else {
        const clamped = Math.max(48, Math.min(maxEditorWidth, Math.round(widthPx)));
        img.setAttribute('width', String(clamped));
        img.style.width = `${clamped}px`;
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
      }
      syncSelectedImageOverlay();
      if (triggerSave) {
        setBodyVersion((v) => v + 1);
      }
    },
    [syncSelectedImageOverlay]
  );

  const applySelectedImagePercent = useCallback(
    (ratio: number | null) => {
      if (ratio === null) {
        applySelectedImageWidth(null, true);
        return;
      }
      const editor = editorRef.current;
      const editorWidth = Math.max(120, editor?.clientWidth || 560);
      applySelectedImageWidth(Math.round(editorWidth * ratio), true);
    },
    [applySelectedImageWidth]
  );

  const removeSelectedImage = useCallback(() => {
    const img = selectedImageRef.current;
    if (img && img.isConnected) {
      img.remove();
      setBodyVersion((v) => v + 1);
    }
    clearSelectedImage();
    editorRef.current?.focus({ preventScroll: true });
  }, [clearSelectedImage]);

  const handleImageResizeMouseDown = useCallback(
    (e: React.MouseEvent, corner: 'nw' | 'ne' | 'sw' | 'se') => {
      e.preventDefault();
      e.stopPropagation();
      const img = selectedImageRef.current;
      const editor = editorRef.current;
      if (!img || !editor || isCollabReadOnly) return;

      const ownerWin = editor.ownerDocument.defaultView || window;
      const startX = e.clientX;
      const startWidth = img.getBoundingClientRect().width;
      const maxEditorWidth = Math.max(120, editor.clientWidth || 560);
      const isLeft = corner === 'nw' || corner === 'sw';
      let latestWidth = Math.round(startWidth);

      const onMove = (ev: MouseEvent) => {
        const delta = isLeft ? startX - ev.clientX : ev.clientX - startX;
        latestWidth = Math.max(48, Math.min(maxEditorWidth, Math.round(startWidth + delta)));
        applySelectedImageWidth(latestWidth, false);
      };

      const onUp = () => {
        ownerWin.removeEventListener('mousemove', onMove);
        ownerWin.removeEventListener('mouseup', onUp);
        applySelectedImageWidth(latestWidth, true);
      };

      ownerWin.addEventListener('mousemove', onMove);
      ownerWin.addEventListener('mouseup', onUp);
    },
    [applySelectedImageWidth, isCollabReadOnly]
  );

  useEffect(() => {
    if (!selectedImageBox) return;
    const doc = editorRef.current?.ownerDocument || document;
    const win = doc.defaultView || window;

    const handleDocMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-zeno-img-overlay="1"]')) return;
      if (target instanceof HTMLImageElement && editorRef.current?.contains(target)) return;
      clearSelectedImage();
    };
    const handleWinResize = () => syncSelectedImageOverlay();

    doc.addEventListener('mousedown', handleDocMouseDown);
    win.addEventListener('resize', handleWinResize);
    return () => {
      doc.removeEventListener('mousedown', handleDocMouseDown);
      win.removeEventListener('resize', handleWinResize);
    };
  }, [selectedImageBox, clearSelectedImage, syncSelectedImageOverlay]);

  useEffect(() => {
    if (selectedImageRef.current) {
      syncSelectedImageOverlay();
    }
  }, [bodyVersion, windowSize.w, windowSize.h, isExpanded, collabPanelOpen, syncSelectedImageOverlay]);

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (selectedImageRef.current) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        clearSelectedImage();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        removeSelectedImage();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
        clearSelectedImage();
      }
    }
    const hasMod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (!hasMod || e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (key === 'b') {
      e.preventDefault();
      e.stopPropagation();
      execFormat('bold');
    } else if (key === 'i') {
      e.preventDefault();
      e.stopPropagation();
      execFormat('italic');
    } else if (key === 'u') {
      e.preventDefault();
      e.stopPropagation();
      execFormat('underline');
    }
  };

  const handleInsertLink = () => {
    const ownerWin = editorRef.current?.ownerDocument.defaultView || window;
    const url = ownerWin.prompt('Inserisci URL di destinazione (es. https://...):');
    if (url && /^https?:\/\//i.test(url)) {
      execFormat('createLink', url);
    }
  };

  const INLINE_IMAGE_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/gif',
    'image/webp',
  ]);

  const isInlineSupportedImage = (file: File) =>
    INLINE_IMAGE_TYPES.has((file.type || '').toLowerCase()) ||
    /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');

  const insertInlineImageFile = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      onNotify(`L'immagine "${file.name}" supera i 10 MB.`, 'error');
      return;
    }
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
    if (!dataUrl.startsWith('data:image/') || !editorRef.current) return;

    const doc = editorRef.current.ownerDocument;
    const win = doc.defaultView || window;
    const img = doc.createElement('img');
    img.src = dataUrl;
    img.alt = file.name || 'Immagine';
    img.style.maxWidth = '100%';
    img.style.height = 'auto';
    img.style.borderRadius = '6px';
    img.style.margin = '8px 0';
    img.style.display = 'block';

    const sel = win.getSelection();
    if (
      sel &&
      sel.rangeCount > 0 &&
      editorRef.current.contains(sel.getRangeAt(0).commonAncestorContainer)
    ) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      range.setStartAfter(img);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      const anchor =
        editorRef.current.querySelector('[data-zeno-sig="1"]') ||
        editorRef.current.querySelector('[data-zeno-quote="1"]');
      if (anchor && anchor.parentNode === editorRef.current) {
        editorRef.current.insertBefore(img, anchor);
      } else {
        editorRef.current.appendChild(img);
      }
    }
    setBodyVersion((v) => v + 1);
    win.requestAnimationFrame(() => selectEditorImage(img));
  };

  const attachFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const loaded: OutgoingAttachment[] = [];
    for (const file of files) {
      if (file.size > 12 * 1024 * 1024) {
        onNotify(`Il file "${file.name}" supera il limite di 12 MB.`, 'error');
        continue;
      }
      const base64Content = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.readAsDataURL(file);
      });
      loaded.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Content,
      });
    }
    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded]);
      onNotify(
        loaded.length === 1
          ? `Allegato "${loaded[0].filename}" aggiunto.`
          : `${loaded.length} allegati aggiunti.`,
        'success'
      );
    }
  };

  const insertDriveLinkHtml = (df: { name: string; webViewLink?: string }) => {
    if (!editorRef.current) return;
    const url = df.webViewLink || '';
    if (!url) {
      onNotify('Questo file Drive non ha un link condivisibile.', 'error');
      return;
    }
    const p = document.createElement('p');
    p.textContent = 'File Google Drive: ';
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = df.name;
    p.appendChild(a);

    const anchor =
      editorRef.current.querySelector('[data-zeno-sig="1"]') ||
      editorRef.current.querySelector('[data-zeno-quote="1"]');
    if (anchor && anchor.parentNode === editorRef.current) {
      editorRef.current.insertBefore(p, anchor);
    } else {
      editorRef.current.appendChild(p);
    }
    setBodyVersion((v) => v + 1);
    onNotify(`Collegamento Drive a "${df.name}" inserito nell'email.`, 'success');
  };

  const attachDraggedDriveFile = async (df: ZenoDraggedDriveFile, asLinkOnly = false) => {
    if (asLinkOnly) {
      insertDriveLinkHtml(df);
      return;
    }
    setAttachingDriveId(df.id);
    try {
      const { blob, filename, mimeType } = await downloadDriveFileAsBlob(token, df as DriveFile);
      if (blob.size > 12 * 1024 * 1024) {
        onNotify('File > 12 MB: inserisco collegamento Google Drive nel testo.', 'error');
        insertDriveLinkHtml(df);
      } else {
        const base64Content = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const s = String(reader.result || '');
            const idx = s.indexOf(',');
            resolve(idx >= 0 ? s.slice(idx + 1) : s);
          };
          reader.readAsDataURL(blob);
        });
        setAttachments((prev) => [...prev, { filename, mimeType, base64Content }]);
        onNotify(`"${filename}" allegato da Google Drive.`, 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify('Impossibile allegare file da Drive.', 'error');
    } finally {
      setAttachingDriveId(null);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    await attachFiles(files);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleInlineImagesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      if (isInlineSupportedImage(file)) {
        await insertInlineImageFile(file);
      }
    }
    if (inlineImageInputRef.current) inlineImageInputRef.current.value = '';
  };

  const handleEditorPaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItems = items.filter((it) => it.type.startsWith('image/'));
    if (imageItems.length === 0) return;
    e.preventDefault();
    for (const it of imageItems) {
      const file = it.getAsFile();
      if (file) {
        await insertInlineImageFile(file);
      }
    }
    onNotify(
      imageItems.length === 1
        ? 'Immagine incollata nel corpo email.'
        : `${imageItems.length} immagini incollate nel corpo email.`,
      'success'
    );
  };

  const handleGeminiDraft = async (customInstruction?: string, overrideTone?: string) => {
    const instruction = (customInstruction ?? geminiPrompt).trim();
    const currentText = (editorRef.current?.innerText || '').trim();
    if (!instruction && !currentText) {
      onNotify('Descrivi cosa vuoi scrivere con Gemini o inserisci una bozza.', 'error');
      return;
    }

    setGeminiGenerating(true);
    try {
      const contextPieces = [
        subject ? `Oggetto: ${subject}` : '',
        to ? `Destinatario: ${to}` : '',
        currentText ? `Testo / contesto presente nell'email:\n${currentText.slice(0, 6000)}` : '',
      ].filter(Boolean);

      const generated = await askGeminiAssist(token, {
        task: currentText && !instruction ? 'rewrite_email' : 'draft_email',
        prompt:
          instruction ||
          'Rielabora e migliora la bozza rendendola chiara, naturale e professionale.',
        tone: overrideTone || geminiTone,
        context: contextPieces.join('\n\n'),
      });
      setGeminiPreview(generated.trim());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore generazione con Gemini.';
      if (msg.toLowerCase().includes('scaduta') || msg.toLowerCase().includes('401')) {
        onAuthExpired();
      } else {
        onNotify(msg, 'error');
      }
    } finally {
      setGeminiGenerating(false);
    }
  };

  const insertGeminiIntoEditor = () => {
    if (!geminiPreview || !editorRef.current) return;
    const safeBlocks = textToSafeParagraphsHtml(geminiPreview);
    const sigEl = editorRef.current.querySelector('[data-zeno-sig="1"]');
    const quoteEl = editorRef.current.querySelector('[data-zeno-quote="1"]');
    const preservedTail = [
      sigEl ? `<br><br>${sigEl.outerHTML}` : '',
      quoteEl ? `<br><br>${quoteEl.outerHTML}` : '',
    ]
      .filter(Boolean)
      .join('');
    editorRef.current.innerHTML = `${safeBlocks}${preservedTail}`;
    setGeminiPreview('');
    setGeminiOpen(false);
    setBodyVersion((v) => v + 1);
  };

  const extractUserWrittenText = useCallback((): string => {
    const editor = editorRef.current;
    if (!editor) return '';
    const clone = editor.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-zeno-quote="1"], [data-zeno-sig="1"]').forEach((el) => el.remove());
    return (clone.innerText || clone.textContent || '').trim();
  }, []);

  const cleanupTempSketchIds = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.querySelectorAll('img[data-zeno-sketch-id]').forEach((img) => {
      img.removeAttribute('data-zeno-sketch-id');
    });
  };

  const openSketchModal = (explicitImg?: HTMLImageElement | null) => {
    if (isCollabReadOnly) return;
    const editor = editorRef.current;
    if (!editor) return;
    saveEditorSelection();
    cleanupTempSketchIds();

    const collected: SketchImageOption[] = [];
    const seenImgs = new Set<HTMLImageElement>();
    const pushImg = (img: HTMLImageElement) => {
      if (seenImgs.has(img)) return;
      const src = (img.getAttribute('src') || img.src || '').trim();
      if (!src) return;
      seenImgs.add(img);
      const id = `sk-${collected.length + 1}`;
      img.setAttribute('data-zeno-sketch-id', id);
      collected.push({
        id,
        src,
        alt: (img.alt || '').trim() || `Immagine ${collected.length + 1}`,
        width: img.naturalWidth || img.width || undefined,
        height: img.naturalHeight || img.height || undefined,
      });
    };

    if (explicitImg && editor.contains(explicitImg)) {
      pushImg(explicitImg);
    }

    editor.querySelectorAll('img').forEach((node) => {
      if (node.closest('[data-zeno-sig="1"], [data-zeno-quote="1"]')) return;
      pushImg(node);
    });

    const explicitId =
      explicitImg && explicitImg.getAttribute('data-zeno-sketch-id')
        ? explicitImg.getAttribute('data-zeno-sketch-id')
        : null;

    setSketchModalState({
      open: true,
      mode: explicitId ? 'annotate' : 'new',
      images: collected,
      initialImageId: explicitId || collected[0]?.id || null,
    });
  };

  const handleCloseSketchModal = () => {
    cleanupTempSketchIds();
    setSketchModalState((prev) => ({ ...prev, open: false }));
  };

  const handleInsertSketch = (result: EmailSketchInsertResult) => {
    const editor = editorRef.current;
    if (!editor || !result.dataUrl.startsWith('data:image/')) {
      cleanupTempSketchIds();
      return;
    }
    const doc = editor.ownerDocument;
    const win = doc.defaultView || window;

    if (result.replaceImageId) {
      const existing = editor.querySelector(
        `img[data-zeno-sketch-id="${result.replaceImageId}"]`
      ) as HTMLImageElement | null;
      if (existing) {
        existing.src = result.dataUrl;
        existing.alt = result.alt || 'Immagine annotata';
        existing.style.maxWidth = '100%';
        existing.style.height = 'auto';
        existing.style.display = 'block';
        cleanupTempSketchIds();
        setBodyVersion((v) => v + 1);
        win.requestAnimationFrame(() => selectEditorImage(existing));
        return;
      }
    }

    cleanupTempSketchIds();
    const img = doc.createElement('img');
    img.src = result.dataUrl;
    img.alt = result.alt || 'Bozzetto';
    img.setAttribute('style', 'max-width:100%;height:auto;display:block;');

    const ctx = restoreOrCreateEditorRange();
    if (ctx) {
      ctx.range.deleteContents();
      ctx.range.insertNode(img);
      ctx.range.setStartAfter(img);
      ctx.range.collapse(true);
      ctx.sel.removeAllRanges();
      ctx.sel.addRange(ctx.range);
    } else {
      const anchor =
        editor.querySelector('[data-zeno-sig="1"]') ||
        editor.querySelector('[data-zeno-quote="1"]');
      if (anchor && anchor.parentNode === editor) {
        editor.insertBefore(img, anchor);
      } else {
        editor.appendChild(img);
      }
    }
    setBodyVersion((v) => v + 1);
    win.requestAnimationFrame(() => selectEditorImage(img));
  };

  const handleSendNow = async (skipAttachmentCheck = false) => {
    if (!to.trim() || submitting) return;
    if (collabDraft && !isCollabOwner) {
      onNotify(
        `Solo ${collabDraft.ownerName} può inviare questa bozza condivisa. Usa "Segna pronta" per confermare la revisione.`,
        'error'
      );
      return;
    }
    if (isCollabReadOnly) {
      onNotify('Questa bozza condivisa è già stata inviata.', 'error');
      return;
    }

    if (!skipAttachmentCheck) {
      const check = detectForgottenAttachment(
        subject,
        extractUserWrittenText(),
        attachments.length
      );
      if (check.detected) {
        setMissingAttachmentWarning({
          phrase: check.matchedPhrase,
          pendingAction: 'send',
        });
        return;
      }
    }
    setMissingAttachmentWarning(null);

    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const rawPayload = buildCurrentPayload();

    if (onQueueSend) {
      setSubmitting(true);
      try {
        await draftSaveChainRef.current;
        const payload = await preparePayloadWithLiveBlocks(rawPayload);
        if (collabDraftId) {
          void clearCollabCursor(collabDraftId, effectiveUserName);
        }
        closedOrSentRef.current = true;
        onQueueSend({
          payload,
          followUpDays: followUpEnabled ? followUpDays : undefined,
          activeDraftId: activeDraftIdRef.current,
          collabDraftId: collabDraftId || undefined,
          liveBlockIds: liveBlockIds.length > 0 ? [...liveBlockIds] : undefined,
          sessionInitial: {
            ...initial,
            mode: 'draft',
            fromEmail: selectedSenderOption?.email || rawPayload.from || initial.fromEmail,
            fromName: selectedSenderOption?.displayName || rawPayload.fromName || initial.fromName,
            to: rawPayload.to,
            cc: rawPayload.cc,
            bcc: rawPayload.bcc,
            subject: rawPayload.subject,
            initialBodyHtml: rawPayload.htmlBody,
            initialAttachments: rawPayload.attachments,
            draftId: activeDraftIdRef.current,
            collabDraftId: collabDraftId || undefined,
            initialLiveBlockIds: liveBlockIds.length > 0 ? [...liveBlockIds] : undefined,
            initialFollowUpDays: followUpEnabled ? followUpDays : undefined,
            requestReadReceipt,
          },
        });
        onClose();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      // Wait for any in-flight auto-save before sending so draftId is up-to-date
      await draftSaveChainRef.current;
      const payload = await preparePayloadWithLiveBlocks(rawPayload);
      const sentRes = await sendEmail(token, payload);
      closedOrSentRef.current = true;
      if (collabDraftId) {
        await markCollabDraftSent(collabDraftId, sentRes?.threadId || '', liveBlockIds).catch(
          () => {}
        );
      }
      const draftToDelete = activeDraftIdRef.current;
      if (draftToDelete) {
        await deleteDraft(token, draftToDelete).catch(() => {});
        onDraftChanged?.();
      }
      if (followUpEnabled && sentRes?.threadId) {
        const preset =
          getFollowUpPresets().find((p) => p.days === followUpDays) ||
          getFollowUpPresets()[2];
        const remindAt = preset
          ? preset.remindAt
          : Date.now() + followUpDays * 24 * 60 * 60 * 1000;
        const snippetText = extractUserWrittenText().replace(/\s+/g, ' ').slice(0, 140);
        saveFollowUp(userEmail || 'default', {
          id: `fup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userEmail: (userEmail || 'default').trim().toLowerCase(),
          threadId: sentRes.threadId,
          sentMessageId: sentRes.id,
          to: payload.to,
          subject: payload.subject || '(senza oggetto)',
          snippet: snippetText,
          sentAt: Date.now(),
          remindAt,
          status: 'waiting',
          createdAt: Date.now(),
        });
        onFollowUpChanged?.();
        onNotify(
          `Email inviata · Follow-up attivo (promemoria tra ${followUpDays} ${
            followUpDays === 1 ? 'giorno' : 'giorni'
          }).`,
          'success'
        );
      } else {
        onNotify('Email inviata tramite Google Workspace.', 'success');
      }
      onSent();
      onClose();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Invio non riuscito.', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDraftNow = async () => {
    if (submitting) return;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setSubmitting(true);
    try {
      const payload = buildCurrentPayload();
      const htmlBody = editorRef.current?.innerHTML || '';
      const snap = computeSnapshot(
        to,
        cc,
        bcc,
        subject,
        htmlBody,
        attachments,
        selectedSenderOption?.email || fromEmail || userEmail || ''
      );
      await draftSaveChainRef.current;
      if (activeDraftIdRef.current) {
        const updated = await updateDraft(token, activeDraftIdRef.current, payload);
        activeDraftIdRef.current = updated.id || activeDraftIdRef.current;
      } else {
        const saved = await saveDraft(token, payload);
        activeDraftIdRef.current = saved.id;
      }
      lastSavedSnapshotRef.current = snap;
      setActiveDraftId(activeDraftIdRef.current);
      setDraftStatus('saved');
      onNotify('Bozza salvata su Gmail.', 'success');
      onDraftChanged?.();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Salvataggio bozza non riuscito.', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    closedOrSentRef.current = true;
    const draftToRemove = activeDraftIdRef.current;
    onClose();
    if (draftToRemove) {
      try {
        await deleteDraft(token, draftToRemove);
        onDraftChanged?.();
        onNotify('Bozza eliminata.', 'success');
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
      }
    }
  };

  const handleCloseWithAutoDraft = async () => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const htmlBody = editorRef.current?.innerHTML || '';
    const currentSnap = computeSnapshot(
      to,
      cc,
      bcc,
      subject,
      htmlBody,
      attachments,
      selectedSenderOption?.email || fromEmail || userEmail || ''
    );
    const shouldSave =
      currentSnap !== lastSavedSnapshotRef.current &&
      (Boolean(activeDraftIdRef.current) || hasMeaningfulUserContent());

    if (collabSaveTimerRef.current) {
      window.clearTimeout(collabSaveTimerRef.current);
      collabSaveTimerRef.current = null;
    }
    if (collabDraftId && collabDraft && collabDraft.status === 'draft') {
      const latestHtml = (editorRef.current?.innerHTML || '').replace(/\u200B/g, '');
      const latestKey = JSON.stringify([to, cc, bcc, subject, latestHtml, liveBlockIds]);
      if (latestKey !== collabLastSyncedKeyRef.current) {
        await updateCollabDraftContent({
          draftId: collabDraftId,
          to,
          cc,
          bcc,
          subject,
          bodyHtml: latestHtml,
          liveBlockIds,
          gmailDraftId: isCollabOwner ? activeDraftIdRef.current || '' : collabDraft.gmailDraftId,
          currentRevision: collabRevisionRef.current || collabDraft.revision,
          editorName: effectiveUserName,
          sessionId: collabSessionIdRef.current,
        }).catch(() => {});
      }
      void clearCollabCursor(collabDraftId, effectiveUserName);
    }
    if (shouldSave && isCollabOwner) {
      await performAutoSave(true);
    }
    closedOrSentRef.current = true;
    onClose();
  };

  const applySchedulePreset = (daysAhead: number, hour: number, minute: number) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    d.setHours(hour, minute, 0, 0);
    setScheduleDate(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`
    );
    setScheduleTime(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
  };

  const getNextMondayDays = () => {
    const day = new Date().getDay();
    return day === 1 ? 7 : (8 - day) % 7 || 7;
  };

  const handleScheduleSend = async (skipAttachmentCheck = false) => {
    if (!to.trim()) {
      onNotify('Inserisci almeno un destinatario.', 'error');
      return;
    }
    if (!scheduleDate || !scheduleTime) {
      onNotify('Seleziona data e ora di invio.', 'error');
      return;
    }
    const targetDate = new Date(`${scheduleDate}T${scheduleTime}:00`);
    const targetMs = targetDate.getTime();
    if (!Number.isFinite(targetMs) || targetMs <= Date.now() + 30_000) {
      onNotify('Scegli data e ora future (almeno tra 1 minuto).', 'error');
      return;
    }

    if (!skipAttachmentCheck) {
      const check = detectForgottenAttachment(
        subject,
        extractUserWrittenText(),
        attachments.length
      );
      if (check.detected) {
        setMissingAttachmentWarning({
          phrase: check.matchedPhrase,
          pendingAction: 'schedule',
        });
        return;
      }
    }
    setMissingAttachmentWarning(null);

    const payload = buildCurrentPayload();
    setScheduling(true);
    try {
      await draftSaveChainRef.current;
      const saved = activeDraftIdRef.current
        ? await updateDraft(token, activeDraftIdRef.current, payload)
        : await saveDraft(token, payload);
      addScheduledSend(userEmail || 'default', {
        id: `sched-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userEmail: (userEmail || 'default').toLowerCase(),
        draftId: saved.id || activeDraftIdRef.current || '',
        to: payload.to,
        subject: payload.subject,
        scheduledAt: targetMs,
        createdAt: Date.now(),
        payload,
      });
      closedOrSentRef.current = true;
      const formatted = targetDate.toLocaleString('it-IT', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      onNotify(`Email programmata per il ${formatted}.`, 'success');
      setScheduleOpen(false);
      onScheduled?.();
      onDraftChanged?.();
      onSent();
      onClose();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Programmazione non riuscita.', 'error');
      }
    } finally {
      setScheduling(false);
    }
  };

  // Draggable Header Mouse Handler
  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (inline || inExternalWindow || isMobile || isExpanded || isMinimized) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const basePos = windowPos || {
      x: Math.max(12, window.innerWidth - windowSize.w - 20),
      y: Math.max(12, window.innerHeight - windowSize.h - 16),
    };
    setIsDraggingWindow(true);

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const clamped = clampWindowRect(
        basePos.x + dx,
        basePos.y + dy,
        windowSize.w,
        windowSize.h
      );
      setWindowPos({ x: clamped.x, y: clamped.y });
    };

    const onUp = () => {
      setIsDraggingWindow(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Corner Resize Mouse Handler (bottom-right)
  const handleResizeMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = windowSize.w;
    const startH = windowSize.h;

    const onMove = (ev: MouseEvent) => {
      const nextW = Math.max(
        MIN_WIDTH,
        Math.min(window.innerWidth - 24, startW + (ev.clientX - startX))
      );
      const nextH = Math.max(
        MIN_HEIGHT,
        Math.min(window.innerHeight - 24, startH + (ev.clientY - startY))
      );
      setWindowSize({ w: nextW, h: nextH });
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const resetWindowPosition = () => {
    setIsExpanded(false);
    setMinimizedState(false);
    const w = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - 32));
    const h = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, window.innerHeight - 64));
    setWindowSize({ w, h });
    setWindowPos({
      x: Math.max(12, window.innerWidth - w - 20),
      y: Math.max(12, window.innerHeight - h - 16),
    });
  };

  const modalTitle =
    initial.mode === 'draft' || activeDraftId
      ? 'Bozza messaggio'
      : initial.mode === 'reply'
      ? 'Rispondi'
      : initial.mode === 'replyAll'
      ? 'Rispondi a tutti'
      : initial.mode === 'forward'
      ? 'Inoltra messaggio'
      : 'Nuovo messaggio';

  const dockRightPx = 16 + dockIndex * (DOCK_WIDTH + DOCK_GAP);

  const inExternalWindow = Boolean(externalPipWindow && !externalPipWindow.closed);

  const handleToggleExternalWindow = async () => {
    if (externalPipWindow && !externalPipWindow.closed) {
      externalPipWindow.close();
      setExternalPipWindow(null);
      return;
    }
    const win = await openExternalMonitorWindow({
      title: `${modalTitle}${subject.trim() ? ` · ${subject.trim()}` : ''} — Zeno Mail`,
      width: Math.max(760, windowSize.w),
      height: Math.max(640, windowSize.h),
      onError: (msg) => onNotify(msg, 'error'),
    });
    if (win) {
      setIsExpanded(false);
      setMinimizedState(false);
      setExternalPipWindow(win);
    }
  };

  const handlePopOutToWindow = () => {
    if (!onPopOut || !initial) return;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (collabSaveTimerRef.current) {
      window.clearTimeout(collabSaveTimerRef.current);
      collabSaveTimerRef.current = null;
    }
    closedOrSentRef.current = true;
    const currentHtml = editorRef.current?.innerHTML ?? '';
    onPopOut({
      ...initial,
      fromEmail: selectedSenderOption?.email || fromEmail || initial.fromEmail,
      fromName: selectedSenderOption?.displayName || initial.fromName,
      to,
      cc: cc.trim() || undefined,
      bcc: bcc.trim() || undefined,
      subject,
      initialBodyHtml: currentHtml,
      preserveBodyHtml: true,
      initialAttachments: attachments.length > 0 ? [...attachments] : undefined,
      draftId: activeDraftIdRef.current || initial.draftId,
      initialFollowUpDays: followUpEnabled ? followUpDays : undefined,
      requestReadReceipt,
      collabDraftId: collabDraftId || initial.collabDraftId || undefined,
      initialLiveBlockIds: liveBlockIds.length > 0 ? [...liveBlockIds] : undefined,
    });
  };

  const effectiveMinimized = inline ? false : isMinimized;
  const effectiveExpanded = inline ? false : isExpanded;

  const windowInlineStyle: React.CSSProperties | undefined = inline
    ? undefined
    : inExternalWindow
    ? {
        width: '100%',
        height: '100%',
      }
    : isMobile
    ? isMinimized
      ? {
          bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))',
          left: 12,
          right: 12,
          zIndex: zIndex + 5,
        }
      : {
          top: 0,
          left: 0,
          width: '100vw',
          height: '100dvh',
          zIndex: zIndex + 15,
        }
    : isExpanded
    ? {
        top: 16,
        left: 16,
        width: 'calc(100vw - 32px)',
        height: 'calc(100vh - 32px)',
        zIndex: zIndex + 10,
      }
    : isMinimized
    ? {
        bottom: 0,
        right: dockRightPx,
        width: `min(${DOCK_WIDTH}px, calc(100vw - 24px))`,
        zIndex,
      }
    : windowPos
    ? (() => {
        const desiredW = windowSize.w + (collabPanelOpen ? 320 : 0);
        const maxW = typeof window !== 'undefined' ? window.innerWidth - 16 : desiredW;
        const clampedW = Math.min(desiredW, maxW);
        const clampedLeft =
          typeof window !== 'undefined'
            ? Math.max(8, Math.min(windowPos.x, window.innerWidth - clampedW - 8))
            : windowPos.x;
        return {
          left: clampedLeft,
          top: windowPos.y,
          width: clampedW,
          height: Math.min(
            windowSize.h,
            typeof window !== 'undefined' ? window.innerHeight - 16 : windowSize.h
          ),
          zIndex,
        };
      })()
    : {
        right: 20,
        bottom: 16,
        width: Math.min(
          windowSize.w + (collabPanelOpen ? 320 : 0),
          typeof window !== 'undefined' ? window.innerWidth - 16 : windowSize.w
        ),
        height: Math.min(
          windowSize.h,
          typeof window !== 'undefined' ? window.innerHeight - 16 : windowSize.h
        ),
        zIndex,
      };

  const handleDroppedFilesWithZone = async (dropped: File[], zone: 'primary' | 'secondary') => {
    if (dropped.length === 0) return;
    if (isMinimized) setMinimizedState(false);

    if (zone === 'primary') {
      const inlineImages: File[] = [];
      const normalFiles: File[] = [];
      for (const f of dropped) {
        if (isInlineSupportedImage(f)) inlineImages.push(f);
        else normalFiles.push(f);
      }
      for (const imgFile of inlineImages) {
        await insertInlineImageFile(imgFile);
      }
      if (inlineImages.length > 0) {
        onNotify(
          inlineImages.length === 1
            ? `Immagine "${inlineImages[0].name}" inserita nel corpo email.`
            : `${inlineImages.length} immagini inserite nel corpo email.`,
          'success'
        );
      }
      if (normalFiles.length > 0) {
        await attachFiles(normalFiles);
      }
    } else {
      await attachFiles(dropped);
    }
  };

  const composerShell = (
      <div
        style={windowInlineStyle}
        onMouseDown={() => onFocus?.()}
      onDragEnter={(e) => {
        const types = e.dataTransfer?.types;
        if (types?.includes(ZENO_DRIVE_MIME)) {
          e.preventDefault();
          dragFilesCounterRef.current += 1;
          setDragOverType('drive');
        } else if (types?.includes('Files')) {
          e.preventDefault();
          dragFilesCounterRef.current += 1;
          setDragOverType('files');
        }
      }}
      onDragOver={(e) => {
        const types = e.dataTransfer?.types;
        if (types?.includes(ZENO_DRIVE_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (dragOverType !== 'drive') setDragOverType('drive');
        } else if (types?.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (dragOverType !== 'files') setDragOverType('files');
        }
      }}
      onDragLeave={(e) => {
        const types = e.dataTransfer?.types;
        if (types?.includes('Files') || types?.includes(ZENO_DRIVE_MIME)) {
          dragFilesCounterRef.current = Math.max(0, dragFilesCounterRef.current - 1);
          if (dragFilesCounterRef.current === 0) {
            setDragOverType('none');
          }
        }
      }}
      onDrop={async (e) => {
        const driveFile = parseDraggedDriveFile(e.dataTransfer);
        if (driveFile) {
          e.preventDefault();
          dragFilesCounterRef.current = 0;
          const zone = dragHoverZone;
          setDragOverType('none');
          if (effectiveMinimized) setMinimizedState(false);
          await attachDraggedDriveFile(driveFile, zone === 'secondary');
          return;
        }
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          dragFilesCounterRef.current = 0;
          const zone = dragHoverZone;
          setDragOverType('none');
          const dropped = Array.from(e.dataTransfer.files || []);
          await handleDroppedFilesWithZone(dropped, zone);
        }
      }}
      className={`${
        inline
          ? 'relative flex min-h-[420px] max-h-[820px] w-full flex-col overflow-hidden rounded-xl border border-[#0F6CBD]/35 bg-white shadow-sm dark:border-[#479EF5]/40 dark:bg-slate-900'
          : inExternalWindow
          ? 'relative flex h-full w-full flex-col overflow-hidden bg-white dark:bg-slate-900'
          : `fixed flex flex-col overflow-hidden border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 ${
              isMobile
                ? effectiveMinimized
                  ? 'rounded-xl'
                  : 'pt-safe pb-safe rounded-none border-0'
                : effectiveMinimized
                ? 'rounded-t-xl border-b-0'
                : 'rounded-xl'
            }`
      } ${!inline && isDraggingWindow ? 'ring-2 ring-[#0F6CBD]/50 select-none' : ''} ${
        effectiveMinimized && dragOverType !== 'none'
          ? 'ring-2 ring-[#0F6CBD] dark:ring-[#479EF5]'
          : ''
      }`}
    >
      {/* Drag-and-drop overlay when window is open (2 explicit drop zones: inline/attach or attach/link) */}
      {!isMinimized && dragOverType !== 'none' && (
        <div className="absolute inset-0 z-50 flex flex-col gap-3 rounded-xl bg-white/90 p-5 backdrop-blur-xs dark:bg-slate-950/90">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (dragHoverZone !== 'primary') setDragHoverZone('primary');
            }}
            className={`flex flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              dragHoverZone === 'primary'
                ? 'border-[#0F6CBD] bg-sky-50/95 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/70 dark:text-[#479EF5]'
                : 'border-slate-300 bg-slate-50/70 text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300'
            }`}
          >
            {dragOverType === 'drive' ? (
              <>
                <HardDrive className="h-7 w-7" />
                <p className="mt-2 font-display text-sm font-bold">
                  Allega file Google Drive all’email
                </p>
                <p className="mt-1 text-xs opacity-80">
                  Scarica e allega direttamente (o esporta in PDF se Google Doc/Sheet)
                </p>
              </>
            ) : (
              <>
                <ImagePlus className="h-7 w-7" />
                <p className="mt-2 font-display text-sm font-bold">
                  Inserisci immagine nel testo (o allega altri file)
                </p>
                <p className="mt-1 text-xs opacity-80">
                  Immagini e screenshot PNG/JPG/WebP vengono inseriti inline nel corpo
                </p>
              </>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (dragHoverZone !== 'secondary') setDragHoverZone('secondary');
            }}
            className={`flex h-24 shrink-0 items-center justify-center gap-2.5 rounded-xl border-2 border-dashed px-4 text-center transition-colors ${
              dragHoverZone === 'secondary'
                ? 'border-[#0F6CBD] bg-sky-50/95 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/70 dark:text-[#479EF5]'
                : 'border-slate-300 bg-slate-50/70 text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300'
            }`}
          >
            {dragOverType === 'drive' ? (
              <>
                <Link2 className="h-5 w-5" />
                <span className="font-display text-xs font-bold">
                  Oppure rilascia qui per inserire il link Google Drive nel testo
                </span>
              </>
            ) : (
              <>
                <Paperclip className="h-5 w-5" />
                <span className="font-display text-xs font-bold">
                  Oppure rilascia qui per allegare qualsiasi immagine/file come allegato
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Header Bar (Draggable in pop-up mode, embedded in inline mode) */}
      <div
        onMouseDown={handleHeaderMouseDown}
        onDoubleClick={() => {
          if (inline) return;
          if (effectiveMinimized) setMinimizedState(false);
          else setIsExpanded((v) => !v);
        }}
        title={
          inline
            ? 'Editor completo inline — usa «Apri in pop-up» per spostarlo in una finestra mobile'
            : effectiveMinimized
            ? 'Clicca per riaprire questa bozza (puoi anche trascinarci file o documenti Drive!)'
            : 'Trascina per spostare liberamente e leggere/cercare le altre email'
        }
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-[#0F6CBD] px-3 py-2 text-white dark:border-slate-800 ${
          inline
            ? 'select-none'
            : !effectiveExpanded && !effectiveMinimized
            ? 'cursor-move select-none'
            : 'cursor-pointer select-none'
        }`}
      >
        <div
          onClick={() => {
            if (!inline && effectiveMinimized) {
              setMinimizedState(false);
              onFocus?.();
            }
          }}
          className="flex min-w-0 flex-1 items-center gap-2"
        >
          {!inline && !isMobile && !effectiveExpanded && !effectiveMinimized && (
            <GripHorizontal className="h-4 w-4 shrink-0 text-white/75" />
          )}
          <div className="min-w-0 flex-1">
            <span className="block truncate font-display text-xs font-semibold sm:text-sm">
              {effectiveMinimized
                ? subject.trim() || modalTitle
                : modalTitle}
            </span>
            {effectiveMinimized && to.trim() && (
              <span className="block truncate text-[10px] text-white/80">
                A: {to.trim()}
              </span>
            )}
          </div>
          {!effectiveMinimized && (
            <span className="hidden items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[10px] font-medium text-white/95 sm:inline-flex">
              {draftStatus === 'saving' ? (
                <>
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  Salvataggio bozza...
                </>
              ) : draftStatus === 'saved' ? (
                <>
                  <Check className="h-2.5 w-2.5" />
                  Salvata in Bozze
                </>
              ) : draftStatus === 'dirty' ? (
                'Modifiche in corso...'
              ) : draftStatus === 'error' ? (
                'Salvataggio bozza in attesa'
              ) : inline ? (
                'Editor inline · Salvataggio automatico'
              ) : (
                'Finestra mobile · Salvataggio automatico'
              )}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {inline && onPopOut && (
            <button
              type="button"
              onClick={handlePopOutToWindow}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/30 bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/25"
              title="Sposta testo, destinatari, allegati e bozza corrente nella finestra pop-up"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Apri in pop-up</span>
            </button>
          )}
          {!inline && !isMobile && (
            <button
              type="button"
              onClick={() => void handleToggleExternalWindow()}
              className={`rounded p-1.5 transition-colors ${
                inExternalWindow
                  ? 'bg-white/25 text-white'
                  : 'text-white/85 hover:bg-white/15 hover:text-white'
              }`}
              title={
                inExternalWindow
                  ? 'Riporta la finestra dentro Zeno Mail'
                  : 'Apri in finestra esterna spostabile su altro monitor'
              }
            >
              <MonitorUp className="h-3.5 w-3.5" />
            </button>
          )}
          {!inline && !inExternalWindow && !isMobile && !effectiveExpanded && !effectiveMinimized && windowPos && (
            <button
              type="button"
              onClick={resetWindowPosition}
              className="rounded p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
              title="Ripristina posizione e dimensioni predefinite"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          {!inline && !inExternalWindow && (
            <button
              type="button"
              onClick={() => {
                if (effectiveMinimized) {
                  setMinimizedState(false);
                  onFocus?.();
                } else {
                  setIsExpanded(false);
                  setMinimizedState(true);
                }
              }}
              className="rounded p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
              title={effectiveMinimized ? 'Ripristina finestra' : 'Riduci al dock in basso'}
            >
              <Minus className="h-4 w-4" />
            </button>
          )}
          {!inline && !inExternalWindow && !isMobile && !effectiveMinimized && (
            <button
              type="button"
              onClick={() => {
                setMinimizedState(false);
                setIsExpanded((v) => !v);
              }}
              className="rounded p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
              title={effectiveExpanded ? 'Torna a finestra mobile' : 'Espandi a schermo intero'}
            >
              {effectiveExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCloseWithAutoDraft()}
            className="rounded p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
            title="Chiudi (salva automaticamente in Bozze se iniziata)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Content (hidden visually while keeping DOM/editor state intact when minimized!) */}
      <div
        ref={mainContentRef}
        className={effectiveMinimized ? 'hidden' : 'relative flex min-h-0 flex-1 flex-col overflow-hidden'}
      >
        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-1.5">
            {collabDraft && !isCollabOwner ? (
              <button
                type="button"
                disabled={isCollabReadOnly || collabReviewBusy}
                onClick={() => void handleToggleCollabReadyQuick()}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                  collabDraft.reviewStatus === 'ready'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-orange-600 hover:bg-orange-700'
                }`}
              >
                {collabReviewBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {collabDraft.reviewStatus === 'ready' ? 'Pronta ✓' : 'Segna pronta'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!to.trim() || submitting || isCollabReadOnly}
                onClick={() => void handleSendNow()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {isCollabReadOnly ? 'Inviata' : 'Invia'}
              </button>
            )}
            <button
              type="button"
              disabled={!to.trim()}
              onClick={() => setScheduleOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                scheduleOpen
                  ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Programma invio a data e ora"
            >
              <Clock className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Programma</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSaveDraftNow()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Salva subito in Bozze (si salva già in automatico)"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Salva bozza</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Allega file (oppure trascina i file direttamente nella finestra)"
            >
              <Paperclip className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Allega</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const next = !drivePickerOpen;
                setDrivePickerOpen(next);
                if (next && driveFiles.length === 0) {
                  setLoadingDrive(true);
                  try {
                    const res = await listDriveFiles(token, '', 'all');
                    setDriveFiles(
                      res.files.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder')
                    );
                  } catch (err) {
                    if (err instanceof WorkspaceAuthError) onAuthExpired();
                    else onNotify('Impossibile leggere Google Drive.', 'error');
                  } finally {
                    setLoadingDrive(false);
                  }
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Allega da Google Drive"
            >
              <HardDrive className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="hidden lg:inline">Da Drive</span>
            </button>
            <button
              type="button"
              onClick={() => setGeminiOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                geminiOpen
                  ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Aiutami a scrivere con Gemini"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="hidden md:inline">Gemini</span>
            </button>
            <button
              type="button"
              onClick={() => setFollowUpEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                followUpEnabled
                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-500/70 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Monitora risposta: avvisa se il destinatario non risponde entro i giorni scelti"
            >
              <Hourglass
                className={`h-3.5 w-3.5 ${
                  followUpEnabled ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-300'
                }`}
              />
              <span className="hidden sm:inline">
                {followUpEnabled ? `Follow-up (${followUpDays}g)` : 'Follow-up'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setRequestReadReceipt((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                requestReadReceipt
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Richiedi conferma di lettura (Disposition-Notification-To) al destinatario"
            >
              <MailCheck
                className={`h-3.5 w-3.5 ${
                  requestReadReceipt ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-300'
                }`}
              />
              <span className="hidden md:inline">
                {requestReadReceipt ? 'Notifica lettura: Sì' : 'Notifica lettura'}
              </span>
            </button>
            <button
              type="button"
              disabled={isCollabReadOnly || liveBlockIds.length >= 8}
              onClick={() => setLiveBlockBuilderOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                liveBlockIds.length > 0
                  ? 'border-orange-500 bg-orange-50 text-orange-800 dark:border-orange-500/70 dark:bg-orange-950/50 dark:text-orange-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Inserisci un blocco vivo sincronizzato (mini-sondaggio, checklist/approvazione Google Tasks o tabella Google Fogli)"
            >
              <LayoutGrid
                className={`h-3.5 w-3.5 ${
                  liveBlockIds.length > 0
                    ? 'text-orange-600 dark:text-orange-400'
                    : 'text-slate-500 dark:text-slate-300'
                }`}
              />
              <span className="hidden sm:inline">Blocco vivo</span>
              {liveBlockIds.length > 0 && (
                <span className="ml-0.5 rounded bg-orange-600 px-1 text-[10px] font-bold text-white tabular-nums">
                  {liveBlockIds.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCollabPanelOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                collabPanelOpen || collabDraft
                  ? 'border-orange-500 bg-orange-50 text-orange-800 dark:border-orange-500/70 dark:bg-orange-950/50 dark:text-orange-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Scrivi questa bozza in tempo reale con colleghi del tuo dominio Workspace (cursori live e commenti a margine)"
            >
              <Users
                className={`h-3.5 w-3.5 ${
                  collabPanelOpen || collabDraft
                    ? 'text-orange-600 dark:text-orange-400'
                    : 'text-slate-500 dark:text-slate-300'
                }`}
              />
              <span className="hidden sm:inline">Co-author</span>
              {collabDraft && (collabDraft.collaborators.length > 0 || unresolvedCollabComments > 0) && (
                <span className="ml-0.5 rounded bg-orange-600 px-1 text-[10px] font-bold text-white tabular-nums">
                  {collabDraft.collaborators.length + 1}
                  {unresolvedCollabComments > 0 ? ` · ${unresolvedCollabComments}` : ''}
                </span>
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFilesSelected}
            />
            <input
              ref={inlineImageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleInlineImagesSelected}
            />
          </div>

          {/* Rich formatting (Font Family, Font Size, Bold/Italic/Underline, Lists, Link, Emoji) + Discard */}
          <div className="flex flex-wrap items-center gap-1">
            <select
              aria-label="Tipologia carattere"
              title="Seleziona il tipo di carattere"
              value={activeFormats.fontFamily}
              onMouseDown={() => saveEditorSelection()}
              onChange={(e) => applyFontFamily(e.target.value)}
              className="h-7 max-w-[138px] rounded border border-slate-200 bg-white px-1.5 text-[11px] font-medium text-slate-700 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {COMPOSE_FONT_OPTIONS.map((opt) => (
                <option
                  key={opt.label}
                  value={opt.value}
                  style={opt.value ? { fontFamily: opt.value } : undefined}
                >
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Dimensione carattere"
              title="Seleziona la dimensione del carattere"
              value={activeFormats.fontSize}
              onMouseDown={() => saveEditorSelection()}
              onChange={(e) => applyFontSize(e.target.value)}
              className="h-7 rounded border border-slate-200 bg-white px-1 text-[11px] font-medium text-slate-700 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {COMPOSE_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => inlineImageInputRef.current?.click()}
              className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Inserisci immagine o screenshot nel corpo dell'email"
            >
              <ImagePlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={isCollabReadOnly}
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => openSketchModal()}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Disegna un bozzetto inline o annota un'immagine"
            >
              <PenTool className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Disegno</span>
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => execFormat('bold')}
              className={`rounded p-1.5 transition-colors ${
                activeFormats.bold
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Grassetto (Ctrl+B / ⌘B)"
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => execFormat('italic')}
              className={`rounded p-1.5 transition-colors ${
                activeFormats.italic
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Corsivo (Ctrl+I / ⌘I)"
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => execFormat('underline')}
              className={`rounded p-1.5 transition-colors ${
                activeFormats.underline
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Sottolineato (Ctrl+U / ⌘U)"
            >
              <Underline className="h-3.5 w-3.5" />
            </button>
            <button
              ref={textColorBtnRef}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => {
                setEmojiPickerOpen(false);
                if (!textColorPickerOpen) {
                  updateTextColorPopoverPosition();
                  setTextColorPickerOpen(true);
                } else {
                  setTextColorPickerOpen(false);
                }
              }}
              className={`flex h-7 w-7 flex-col items-center justify-center rounded transition-colors ${
                textColorPickerOpen
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
              title="Colore testo"
              aria-label="Colore testo"
            >
              <span className="text-[12px] font-bold leading-none">A</span>
              <span
                className="mt-0.5 h-[3px] w-3.5 rounded-xs border border-slate-300/70 dark:border-slate-600/70"
                style={{ backgroundColor: activeFormats.textColor || '#0F172A' }}
              />
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => execFormat('insertUnorderedList')}
              className={`rounded p-1.5 transition-colors ${
                activeFormats.ul
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Elenco puntato"
            >
              <List className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => execFormat('insertOrderedList')}
              className={`rounded p-1.5 transition-colors ${
                activeFormats.ol
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Elenco numerato"
            >
              <ListOrdered className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={handleInsertLink}
              className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Inserisci collegamento"
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
            <button
              ref={emojiBtnRef}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                saveEditorSelection();
              }}
              onClick={() => {
                setTextColorPickerOpen(false);
                if (!emojiPickerOpen) {
                  updateEmojiPopoverPosition();
                  setEmojiPickerOpen(true);
                } else {
                  setEmojiPickerOpen(false);
                }
              }}
              className={`rounded p-1.5 transition-colors ${
                emojiPickerOpen
                  ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Inserisci emoji"
            >
              <Smile className="h-3.5 w-3.5" />
            </button>
            <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              onClick={() => void handleDiscardDraft()}
              className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
              title="Scarta bozza e chiudi"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Clamped Text Color Picker Popover */}
        {textColorPickerOpen && textColorPopoverPos && (
          <div
            ref={textColorPopoverRef}
            style={{
              top: textColorPopoverPos.top,
              left: textColorPopoverPos.left,
              width: textColorPopoverPos.width,
            }}
            className="absolute z-40 rounded-xl border border-slate-200 bg-white p-3 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Colore testo
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextColor('')}
                className="text-[11px] font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
              >
                Predefinito
              </button>
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              {COMPOSE_TEXT_COLORS.map((c) => {
                const isSelected = activeFormats.textColor === c.hex.toUpperCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyTextColor(c.hex)}
                    title={c.name}
                    aria-label={`Colore testo ${c.name}`}
                    style={{ backgroundColor: c.hex }}
                    className={`flex h-6 w-6 items-center justify-center rounded-md border transition-transform hover:scale-110 ${
                      isSelected
                        ? 'border-slate-900 ring-2 ring-[#0F6CBD] dark:border-white'
                        : 'border-black/15 dark:border-white/20'
                    }`}
                  >
                    {isSelected && <Check className="h-3 w-3 text-white drop-shadow-xs" />}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
              <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="color"
                  value={customTextColor}
                  onMouseDown={() => saveEditorSelection()}
                  onInput={(e) => setCustomTextColor((e.target as HTMLInputElement).value.toUpperCase())}
                  onChange={(e) => applyTextColor(e.target.value)}
                  className="h-6 w-7 cursor-pointer rounded border border-slate-200 bg-transparent p-0 dark:border-slate-700"
                  aria-label="Scegli colore personalizzato"
                />
                <span>Personalizzato</span>
              </label>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextColor(customTextColor)}
                className="rounded-md bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
              >
                Applica
              </button>
            </div>
          </div>
        )}

        {/* Clamped Emoji Picker Popover (always stays inside Compose popup bounds) */}
        {emojiPickerOpen && emojiPopoverPos && (
          <div
            ref={emojiPopoverRef}
            style={{
              top: emojiPopoverPos.top,
              left: emojiPopoverPos.left,
              width: emojiPopoverPos.width,
              maxHeight: emojiPopoverPos.maxHeight,
            }}
            className="zeno-scroll absolute z-40 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Inserisci emoji
              </span>
              <button
                type="button"
                onClick={() => setEmojiPickerOpen(false)}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title="Chiudi"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <EmojiPickerPanel
              onSelectEmoji={handleInsertEmojiIntoEmail}
              maxHeightClass="max-h-52"
            />
          </div>
        )}

        {scheduleOpen && (
          <div className="border-b border-slate-200 bg-sky-50/70 px-4 py-3 dark:border-slate-800 dark:bg-sky-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                <Clock className="h-3.5 w-3.5" />
                Programma invio email
              </div>
              <button
                type="button"
                onClick={() => setScheduleOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                Chiudi
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {new Date().getHours() < 14 && (
                <button
                  type="button"
                  onClick={() => applySchedulePreset(0, 14, 30)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Oggi 14:30
                </button>
              )}
              <button
                type="button"
                onClick={() => applySchedulePreset(1, 8, 30)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Domani 08:30
              </button>
              <button
                type="button"
                onClick={() => applySchedulePreset(getNextMondayDays(), 8, 30)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Lunedì 08:30
              </button>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              <button
                  type="button"
                  disabled={scheduling}
                  onClick={() => void handleScheduleSend()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  {scheduling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Programma invio
                </button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Il messaggio viene salvato in Bozze Gmail e inviato automaticamente all’ora scelta.
            </p>
          </div>
        )}

        {/* Follow-up Reminder Bar */}
        {followUpEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/80 px-4 py-2 dark:border-amber-900/60 dark:bg-amber-950/30">
            <div className="flex flex-wrap items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
              <Hourglass className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="font-semibold">Avvisami se non risponde entro:</span>
              <div className="flex flex-wrap items-center gap-1">
                {getFollowUpPresets().map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setFollowUpDays(preset.days)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                      followUpDays === preset.days
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-amber-200 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFollowUpEnabled(false)}
              className="text-[11px] font-medium text-amber-800 hover:underline dark:text-amber-300"
            >
              Disattiva
            </button>
          </div>
        )}

        {/* Read Receipt Confirmation Strip */}
        {requestReadReceipt && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/80 px-4 py-1.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <MailCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              Richiesta conferma di lettura attiva (verrà inviata a {userEmail || 'questo account'}).
            </span>
            <button
              type="button"
              onClick={() => setRequestReadReceipt(false)}
              className="text-[11px] font-medium text-emerald-800 hover:underline dark:text-emerald-300"
            >
              Disattiva
            </button>
          </div>
        )}

        {/* Forgotten Attachment Guard Banner */}
        {missingAttachmentWarning && (
          <div
            role="alert"
            className="border-b border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/60"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Hai menzionato «{missingAttachmentWarning.phrase}», ma non risultano file allegati.
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                  Vuoi allegare un documento prima di procedere?
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMissingAttachmentWarning(null);
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    Allega file
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setMissingAttachmentWarning(null);
                      setDrivePickerOpen(true);
                      if (driveFiles.length === 0) {
                        setLoadingDrive(true);
                        try {
                          const res = await listDriveFiles(token, '', 'all');
                          setDriveFiles(
                            res.files.filter(
                              (f) => f.mimeType !== 'application/vnd.google-apps.folder'
                            )
                          );
                        } catch (err) {
                          if (err instanceof WorkspaceAuthError) onAuthExpired();
                          else onNotify('Impossibile leggere Google Drive.', 'error');
                        } finally {
                          setLoadingDrive(false);
                        }
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <HardDrive className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Allega da Drive
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const action = missingAttachmentWarning.pendingAction;
                      setMissingAttachmentWarning(null);
                      if (action === 'schedule') {
                        void handleScheduleSend(true);
                      } else {
                        void handleSendNow(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950"
                  >
                    {missingAttachmentWarning.pendingAction === 'schedule'
                      ? 'Programma comunque'
                      : 'Invia comunque'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMissingAttachmentWarning(null);
                      editorRef.current?.focus();
                    }}
                    className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Torna a scrivere
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {drivePickerOpen && (
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Seleziona un file recente da Google Drive da allegare
              </span>
              <button
                type="button"
                onClick={() => setDrivePickerOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                Chiudi
              </button>
            </div>
            {loadingDrive ? (
              <p className="mt-2 text-xs text-slate-500">Caricamento file Drive...</p>
            ) : driveFiles.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">Nessun file trovato su Drive.</p>
            ) : (
              <div className="mt-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                {driveFiles.slice(0, 18).map((df) => (
                  <button
                    key={df.id}
                    type="button"
                    disabled={attachingDriveId === df.id}
                    onClick={async () => {
                      setAttachingDriveId(df.id);
                      try {
                        const { blob, filename, mimeType } = await downloadDriveFileAsBlob(
                          token,
                          df
                        );
                        if (blob.size > 12 * 1024 * 1024) {
                          onNotify(
                            'File > 12 MB: inserisco collegamento Google Drive nel testo.',
                            'error'
                          );
                          if (editorRef.current && df.webViewLink) {
                            const linkP = document.createElement('p');
                            linkP.textContent = 'File Google Drive: ';
                            const a = document.createElement('a');
                            a.href = df.webViewLink;
                            a.target = '_blank';
                            a.rel = 'noopener noreferrer';
                            a.textContent = df.name;
                            linkP.appendChild(a);
                            editorRef.current.appendChild(linkP);
                            setBodyVersion((v) => v + 1);
                          }
                        } else {
                          const base64Content = await new Promise<string>((resolve) => {
                            const reader = new FileReader();
                            reader.onload = () => {
                              const s = String(reader.result || '');
                              const idx = s.indexOf(',');
                              resolve(idx >= 0 ? s.slice(idx + 1) : s);
                            };
                            reader.readAsDataURL(blob);
                          });
                          setAttachments((prev) => [
                            ...prev,
                            { filename, mimeType, base64Content },
                          ]);
                        }
                        setDrivePickerOpen(false);
                      } catch (err) {
                        if (err instanceof WorkspaceAuthError) onAuthExpired();
                        else onNotify('Impossibile allegare file da Drive.', 'error');
                      } finally {
                        setAttachingDriveId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <HardDrive className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                    <span className="max-w-[170px] truncate">{df.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Body row: Compose canvas + optional Co-authoring side drawer */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {collabDraft && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-orange-200 bg-orange-50/75 px-4 py-1.5 text-[11px] text-orange-900 dark:border-orange-900/50 dark:bg-orange-950/35 dark:text-orange-200">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="h-3.5 w-3.5 shrink-0 text-orange-600" />
                  <span className="truncate font-medium">
                    {isCollabOwner
                      ? `Bozza condivisa con ${collabDraft.collaborators.length} ${
                          collabDraft.collaborators.length === 1 ? 'collega' : 'colleghi'
                        }`
                      : `Bozza condivisa da ${collabDraft.ownerName}`}
                    {collabDraft.reviewStatus === 'ready' && collabDraft.status === 'draft'
                      ? ' · Pronta per l’invio'
                      : ''}
                    {isCollabReadOnly ? ' · Inviata (sola lettura)' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[10px] text-orange-700 dark:text-orange-300">
                  {collabSyncState === 'saving' && <span>Sincronizzazione…</span>}
                  {collabSyncState === 'synced' && <span>Sincronizzata</span>}
                  {collabSyncState === 'error' && (
                    <span className="text-red-600 dark:text-red-400">Errore sync</span>
                  )}
                  {remoteActiveCursors.length > 0 && (
                    <span className="font-semibold">
                      {remoteActiveCursors.map((c) => c.name.split(' ')[0]).join(', ')} online
                    </span>
                  )}
                </div>
              </div>
            )}

        {/* Recipient Headers */}
        <div className="divide-y divide-slate-200 border-b border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-800">
          {effectiveSenderOptions.length > 1 && (
            <div className="flex flex-col gap-1 px-4 py-2">
              <div className="flex items-center gap-3">
                <label
                  htmlFor={`zeno-compose-from-${initial.draftId || initial.threadId || 'new'}`}
                  className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400"
                >
                  Da
                </label>
                <select
                  id={`zeno-compose-from-${initial.draftId || initial.threadId || 'new'}`}
                  disabled={isCollabReadOnly}
                  value={selectedSenderOption?.email || ''}
                  onChange={(e) => setFromEmail(e.target.value)}
                  aria-label="Seleziona mittente Da"
                  className="min-w-0 flex-1 rounded-md border border-slate-200 bg-transparent px-2 py-1 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {effectiveSenderOptions.map((opt) => (
                    <option key={opt.email} value={opt.email}>
                      {formatSenderOptionLabel(opt)}
                    </option>
                  ))}
                </select>
              </div>
              {selectedSenderOption && !selectedSenderOption.isVerified && (
                <p className="pl-[60px] text-[11px] text-amber-700 dark:text-amber-300">
                  Indirizzo non verificato come alias sendAs su questo account: Gmail potrebbe inviare con il mittente principale.
                </p>
              )}
            </div>
          )}
          <div className="flex items-center gap-3 px-4 py-2">
            <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
              A
            </span>
            <EmailContactInput
              multiple
              disabled={isCollabReadOnly}
              formatSelected="name-email"
              appendTrailingComma
              openOnFocus={false}
              value={to}
              onChange={setTo}
              onFocus={() => broadcastCollabCursor('to', true)}
              contacts={contacts}
              ariaLabel="Destinatari A"
              placeholder="destinatario@azienda.it (separati da virgola)"
              className="flex-1"
              inputClassName="bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
            />
            {renderFieldPresenceBadges('to')}
            {!showCcBcc && (
              <button
                type="button"
                onClick={() => setShowCcBcc(true)}
                className="shrink-0 text-xs font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
              >
                Cc / Ccn
              </button>
            )}
          </div>

          {showCcBcc && (
            <>
              <div className="flex items-center gap-3 px-4 py-2">
                <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Cc
                </span>
                <EmailContactInput
                  multiple
                  disabled={isCollabReadOnly}
                  formatSelected="name-email"
                  appendTrailingComma
                  openOnFocus={false}
                  value={cc}
                  onChange={setCc}
                  onFocus={() => broadcastCollabCursor('cc', true)}
                  contacts={contacts}
                  ariaLabel="Destinatari Cc"
                  placeholder="Copia conoscenza"
                  className="flex-1"
                  inputClassName="bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                />
                {renderFieldPresenceBadges('cc')}
              </div>
              <div className="flex items-center gap-3 px-4 py-2">
                <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Ccn
                </span>
                <EmailContactInput
                  multiple
                  disabled={isCollabReadOnly}
                  formatSelected="name-email"
                  appendTrailingComma
                  openOnFocus={false}
                  value={bcc}
                  onChange={setBcc}
                  onFocus={() => broadcastCollabCursor('bcc', true)}
                  contacts={contacts}
                  ariaLabel="Destinatari Ccn"
                  placeholder="Copia conoscenza nascosta"
                  className="flex-1"
                  inputClassName="bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                />
                {renderFieldPresenceBadges('bcc')}
              </div>
            </>
          )}

          <div className="flex items-center gap-3 px-4 py-2">
            <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Oggetto
            </span>
            <input
              ref={subjectInputRef}
              type="text"
              disabled={isCollabReadOnly}
              value={subject}
              onFocus={() => {
                lastFocusedFieldRef.current = 'subject';
                broadcastCollabCursor('subject', true);
              }}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Aggiungi un oggetto"
              className="w-full bg-transparent text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
            />
            {renderFieldPresenceBadges('subject')}
          </div>

          {/* External Recipient Warning (enterprise safety badge) */}
          {externalRecipients.length > 0 && (
            <div className="flex items-center gap-2 bg-amber-50/90 px-4 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                <span className="font-semibold">Destinatario esterno:</span>
                <span className="truncate opacity-90">
                  {externalRecipients.length === 1
                    ? externalRecipients[0]
                    : `${externalRecipients.length} destinatari esterni (${externalRecipients.slice(0, 3).join(', ')}${
                        externalRecipients.length > 3 ? '...' : ''
                      })`}
                </span>
              </div>
              <span className="shrink-0 text-[10px] text-amber-700/80 dark:text-amber-400/80">
                Verifica prima di inviare dati riservati
              </span>
            </div>
          )}
        </div>

        {/* Attachments Preview */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60">
            {attachments.map((att, idx) => (
              <div
                key={`${att.filename}-${idx}`}
                className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Paperclip className="h-3 w-3 text-slate-400" />
                <span className="max-w-[180px] truncate">{att.filename}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-red-600"
                  title="Rimuovi allegato"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Gemini Aiutami a scrivere inline bar */}
        {geminiOpen && (
          <div className="border-b border-sky-200 bg-sky-50/70 px-4 py-3 dark:border-sky-900/60 dark:bg-sky-950/30">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Aiutami a scrivere con Gemini
              </span>
              <div className="flex items-center gap-1.5">
                {(['Formale', 'Cordiale', 'Sintetico'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setGeminiTone(t)}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      geminiTone === t
                        ? 'border-[#0F6CBD] bg-[#0F6CBD] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {t}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setGeminiOpen(false)}
                  className="ml-1 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  title="Chiudi Gemini"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={geminiPrompt}
                onChange={(e) => setGeminiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleGeminiDraft();
                  }
                }}
                placeholder="Es. Conferma l'appuntamento di giovedì alle 10:30 e chiedi i documenti..."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={geminiGenerating}
                onClick={() => handleGeminiDraft()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {geminiGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Genera
              </button>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              {[
                {
                  label: 'Rielabora bozza',
                  instruction: 'Migliora chiarezza, grammatica e stile professionale della bozza attuale.',
                },
                {
                  label: 'Sollecito cortese',
                  instruction: 'Scrivi un sollecito cortese ma chiaro per avere un riscontro sulla richiesta precedente.',
                },
                {
                  label: 'Traduci in inglese',
                  instruction: 'Traduci il testo attuale dell’email in inglese aziendale naturale.',
                },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={geminiGenerating}
                  onClick={() => {
                    setGeminiPrompt(chip.instruction);
                    handleGeminiDraft(chip.instruction);
                  }}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-[#0F6CBD] hover:text-[#0F6CBD] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {geminiPreview && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                  {geminiPreview}
                </div>
                <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={geminiGenerating}
                    onClick={() => handleGeminiDraft()}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Rigenera
                  </button>
                  <button
                    type="button"
                    onClick={insertGeminiIntoEditor}
                    className="rounded-lg bg-[#0F6CBD] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    Inserisci nell’email
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Attached live interactive email blocks strip */}
        {liveBlockIds.length > 0 && (
          <div className="border-b border-orange-200/80 bg-orange-50/40 px-4 py-2 dark:border-orange-900/40 dark:bg-orange-950/15">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setLiveBlocksExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-orange-800 dark:text-orange-300"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>
                  {liveBlockIds.length}{' '}
                  {liveBlockIds.length === 1
                    ? 'blocco vivo allegato'
                    : 'blocchi vivi allegati'}
                </span>
                <span className="font-normal text-orange-600/80 dark:text-orange-400">
                  ({liveBlocksExpanded ? 'nascondi' : 'mostra'})
                </span>
              </button>
              {!isCollabReadOnly && liveBlockIds.length < 8 && (
                <button
                  type="button"
                  onClick={() => setLiveBlockBuilderOpen(true)}
                  className="text-[11px] font-semibold text-orange-600 hover:underline dark:text-orange-400"
                >
                  + Aggiungi blocco
                </button>
              )}
            </div>
            {liveBlocksExpanded && (
              <div className="mt-2 max-h-48 space-y-2 overflow-y-auto pr-0.5">
                {liveBlockIds.map((bid) => (
                  <LiveEmailBlockCard
                    key={bid}
                    blockId={bid}
                    googleToken={token}
                    userEmail={userEmail || ''}
                    userName={effectiveUserName}
                    compact
                    onRemove={!isCollabReadOnly ? handleRemoveLiveBlock : undefined}
                    onNotify={(msg, type) => onNotify(msg, type === 'error' ? 'error' : 'success')}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Editor Area */}
        <div className="zeno-scroll relative flex-1 overflow-y-auto bg-white p-5 dark:bg-slate-900">
          <div ref={editorWrapRef} className="relative">
            <div
              ref={editorRef}
              contentEditable={!isCollabReadOnly}
              onFocus={() => {
                lastFocusedFieldRef.current = 'editor';
                broadcastCollabCursor('editor', true);
              }}
              onMouseDown={(e) => {
                const target = e.target as HTMLElement | null;
                if (
                  target instanceof HTMLImageElement &&
                  !isCollabReadOnly &&
                  !target.closest('[data-zeno-quote="1"]')
                ) {
                  e.preventDefault();
                  editorRef.current?.focus({ preventScroll: true });
                  selectEditorImage(target);
                  return;
                }
                if (selectedImageRef.current) {
                  clearSelectedImage();
                }
              }}
              onKeyDown={handleEditorKeyDown}
              onKeyUp={() => {
                saveEditorSelection();
                broadcastCollabCursor('editor');
              }}
              onMouseUp={() => {
                saveEditorSelection();
                broadcastCollabCursor('editor');
              }}
              onBlur={() => {
                saveEditorSelection();
                broadcastCollabCursor('idle');
              }}
              onInput={() => {
                saveEditorSelection();
                if (selectedImageRef.current) {
                  clearSelectedImage();
                }
                setBodyVersion((v) => v + 1);
                broadcastCollabCursor('editor');
              }}
              onPaste={handleEditorPaste}
              className="zeno-compose-editor min-h-[240px] text-sm leading-relaxed text-slate-900 focus:outline-none dark:text-slate-100 [&_img]:cursor-pointer"
            />
            {selectedImageBox && !isCollabReadOnly && (
              <div
                data-zeno-img-overlay="1"
                className="pointer-events-none absolute z-30 rounded border-2 border-[#0F6CBD] shadow-[0_0_0_1px_rgba(255,255,255,0.85)]"
                style={{
                  left: `${selectedImageBox.left}px`,
                  top: `${selectedImageBox.top}px`,
                  width: `${selectedImageBox.width}px`,
                  height: `${selectedImageBox.height}px`,
                }}
              >
                <div
                  data-zeno-img-overlay="1"
                  onMouseDown={(e) => e.preventDefault()}
                  className={`pointer-events-auto absolute left-0 flex flex-nowrap items-center gap-0.5 rounded-md border border-slate-200 bg-white/95 px-1.5 py-1 text-[11px] font-medium text-slate-700 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-800/95 dark:text-slate-200 ${
                    selectedImageBox.top < 44 ? 'top-2 left-2' : '-top-10'
                  }`}
                >
                  <span className="mr-1 whitespace-nowrap font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    {selectedImageBox.displayWidth} px
                  </span>
                  {[
                    { label: '25%', ratio: 0.25 },
                    { label: '50%', ratio: 0.5 },
                    { label: '75%', ratio: 0.75 },
                    { label: 'Orig.', ratio: null },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        applySelectedImagePercent(preset.ratio);
                      }}
                      className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-blue-50 hover:text-[#0F6CBD] dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
                    >
                      {preset.label}
                    </button>
                  ))}
                  <div className="mx-0.5 h-3.5 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openSketchModal(selectedImageRef.current);
                    }}
                    title="Annota immagine"
                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-blue-50 hover:text-[#0F6CBD] dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-[#479EF5]"
                  >
                    <PenTool className="h-3 w-3" />
                    <span>Annota</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeSelectedImage();
                    }}
                    title="Rimuovi immagine"
                    className="rounded p-1 text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Four corner resize handles */}
                <div
                  onMouseDown={(e) => handleImageResizeMouseDown(e, 'nw')}
                  title="Trascina per ridimensionare"
                  className="pointer-events-auto absolute -top-1.5 -left-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-white bg-[#0F6CBD] shadow"
                />
                <div
                  onMouseDown={(e) => handleImageResizeMouseDown(e, 'ne')}
                  title="Trascina per ridimensionare"
                  className="pointer-events-auto absolute -top-1.5 -right-1.5 h-3 w-3 cursor-nesw-resize rounded-sm border border-white bg-[#0F6CBD] shadow"
                />
                <div
                  onMouseDown={(e) => handleImageResizeMouseDown(e, 'sw')}
                  title="Trascina per ridimensionare"
                  className="pointer-events-auto absolute -bottom-1.5 -left-1.5 h-3 w-3 cursor-nesw-resize rounded-sm border border-white bg-[#0F6CBD] shadow"
                />
                <div
                  onMouseDown={(e) => handleImageResizeMouseDown(e, 'se')}
                  title="Trascina per ridimensionare"
                  className="pointer-events-auto absolute -right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-white bg-[#0F6CBD] shadow"
                />
              </div>
            )}
            {/* Real-time collaborator caret flags */}
            {remoteEditorMarkers.map(({ cursor, x, y, height }) => (
              <div
                key={cursor.emailHash}
                className="pointer-events-none absolute top-0 left-0 z-20 transition-transform duration-150"
                style={{ transform: `translate(${x}px, ${y}px)` }}
              >
                <div
                  className="w-[2px] rounded-full"
                  style={{ height: `${height}px`, backgroundColor: cursor.color }}
                />
                <div
                  className="absolute -top-4 left-0 whitespace-nowrap rounded px-1.5 py-[1px] text-[9px] font-bold text-white shadow-sm"
                  style={{ backgroundColor: cursor.color }}
                >
                  {cursor.name.split(' ')[0]}
                </div>
              </div>
            ))}
          </div>
          {attachments.length === 0 && (
            <p className="pointer-events-none mt-4 text-[11px] text-slate-400">
              Suggerimento: puoi incollare screenshot (Ctrl/Cmd+V), trascinare immagini nel testo (clicca per ridimensionarle), allegare file, trascinarli da Drive o inserire blocchi vivi.
            </p>
          )}
        </div>
          </div>

          {collabPanelOpen && (
            <CollabDraftPanel
              draft={collabDraft}
              cursors={collabCursors}
              comments={collabComments}
              contacts={contacts}
              currentUserUid={currentUserUid}
              currentUserEmail={userEmail || ''}
              currentUserName={effectiveUserName}
              creating={collabCreating}
              nowMs={collabNowMs}
              onStartSharing={handleStartCollabSharing}
              onCaptureSelectionQuote={handleCaptureSelectionQuote}
              onClose={() => setCollabPanelOpen(false)}
              onNotify={(msg, type) => onNotify(msg, type === 'error' ? 'error' : 'success')}
            />
          )}
        </div>

        {/* Bottom-right resize handle */}
        {!inline && !inExternalWindow && !isMobile && !effectiveExpanded && (
          <div
            onMouseDown={handleResizeMouseDown}
            title="Trascina per ridimensionare la finestra"
            className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize"
            style={{
              background:
                'linear-gradient(135deg, transparent 50%, rgba(148,163,184,0.55) 50%, rgba(148,163,184,0.55) 65%, transparent 65%, transparent 78%, rgba(148,163,184,0.75) 78%)',
            }}
          />
        )}
      </div>
      <LiveBlockBuilderModal
        open={liveBlockBuilderOpen}
        onClose={() => setLiveBlockBuilderOpen(false)}
        onCreated={handleCreatedLiveBlock}
        token={token}
        userName={effectiveUserName}
        userEmail={userEmail || ''}
        recipientHeaders={{ to, cc, bcc }}
        extraAllowedEmails={
          collabDraft ? [collabDraft.ownerEmail, ...collabDraft.collaborators.map((c) => c.email)] : []
        }
        onNotify={(msg, type) => onNotify(msg, type === 'error' ? 'error' : 'success')}
      />
      <EmailSketchModal
        open={sketchModalState.open}
        mode={sketchModalState.mode}
        images={sketchModalState.images}
        initialImageId={sketchModalState.initialImageId}
        onClose={handleCloseSketchModal}
        onInsert={handleInsertSketch}
        onNotify={(msg, type) => onNotify(msg, type === 'error' ? 'error' : 'success')}
      />
    </div>
  );

  if (inline) return composerShell;

  return (
    <ExternalMonitorPortal
      pipWindow={externalPipWindow}
      title={`${modalTitle}${subject.trim() ? ` · ${subject.trim()}` : ''} — Zeno Mail`}
      onClosed={() => setExternalPipWindow(null)}
    >
      {composerShell}
    </ExternalMonitorPortal>
  );
};
