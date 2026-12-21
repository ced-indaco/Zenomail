import React, { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bell,
  BellOff,
  Bold,
  CalendarOff,
  Check,
  Clock,
  EyeOff,
  Image as ImageIcon,
  Italic,
  Laptop,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Mail,
  MessagesSquare,
  Palette,
  PanelBottom,
  PanelRight,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Type,
  Underline,
  Upload,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import {
  getVacationSettings,
  GmailVacationSettings,
  updateVacationSettings,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  CustomNotificationSound,
  getCustomNotificationSound,
  getDesktopNotificationsEnabled,
  getInAppAlertsEnabled,
  getNotificationPermission,
  isEmbeddedIframe,
  playNotificationChime,
  previewNotificationSound,
  requestDesktopNotificationPermission,
  sendDesktopNotification,
  setCustomNotificationSound,
  setDesktopNotificationsEnabled,
  setInAppAlertsEnabled,
  setStoredNotificationSounds,
} from '../lib/notifications';
import {
  NOTIFICATION_SOUND_PRESETS,
  NotificationSoundId,
  readAudioFileAsPlayableDataUrl,
} from '../lib/notificationSounds';
import {
  BackgroundFitMode,
  BackgroundOverlayTone,
  clampBgBlurPx,
  clampBgOpacityPct,
  clampBgOverlayPct,
  CustomBackgroundConfig,
  CustomThemeColors,
  getThemeById,
  sanitizeBackgroundImageUrl,
  sanitizeSolidHexColor,
  ZENO_BG_PRESETS,
  ZENO_DYNAMIC_BG_PRESETS,
  ZENO_FONTS,
  ZENO_SOLID_BG_SWATCHES,
  ZENO_THEMES,
} from '../lib/themes';
import {
  DEFAULT_PANE_WIDTHS,
  DEFAULT_SIGNATURE_PLACEMENT,
  PaneWidths,
  UserPreferences,
} from '../lib/userPreferences';

export type { ReadingPaneLayout, ConversationOrder } from '../lib/userPreferences';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  userEmail: string;
  token?: string;
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onAuthExpired?: () => void;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
  onVacationUpdated?: (
    settings: GmailVacationSettings,
    absenceType: 'ferie' | 'malattia' | 'other'
  ) => void;
  focusSection?: 'general' | 'ooo';
}

async function compressSignatureImage(file: File, maxWidth = 420): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lettura immagine fallita.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Formato immagine non supportato.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        // Preserve transparency with PNG for smaller logos, otherwise JPEG
        const isPngOrWebp = file.type === 'image/png' || file.type === 'image/webp';
        const out = isPngOrWebp
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', 0.88);
        resolve(out);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

interface CompressedBgResult {
  dataUrl: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  isLowRes: boolean;
}

async function compressBackgroundImage(file: File): Promise<CompressedBgResult> {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Immagine troppo pesante (massimo 15 MB).');
  }
  return new Promise<CompressedBgResult>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lettura immagine sfondo fallita.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Formato immagine non supportato.'));
      img.onload = () => {
        const originalWidth = img.naturalWidth || img.width;
        const originalHeight = img.naturalHeight || img.height;
        const isLowRes = originalWidth < 960 || Math.max(originalWidth, originalHeight) < 1000;

        const renderAt = (maxSide: number, quality: number) => {
          const maxDim = Math.max(originalWidth, originalHeight);
          const scale = maxDim > maxSide ? maxSide / maxDim : 1;
          const w = Math.max(1, Math.round(originalWidth * scale));
          const h = Math.max(1, Math.round(originalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return { dataUrl, width: originalWidth, height: originalHeight };
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          const webp = canvas.toDataURL('image/webp', quality);
          const out = webp.startsWith('data:image/webp')
            ? webp
            : canvas.toDataURL('image/jpeg', quality);
          return { dataUrl: out, width: w, height: h };
        };

        // Keep crisp resolution (~1920–2560px) while staying safely within localStorage quota
        const MAX_DATA_URL_LEN = 1_350_000;
        const attempts: [number, number][] = [
          [2560, 0.86],
          [1920, 0.86],
          [1920, 0.78],
          [1600, 0.76],
          [1280, 0.72],
        ];
        let best = renderAt(attempts[0][0], attempts[0][1]);
        for (let i = 1; i < attempts.length && best.dataUrl.length > MAX_DATA_URL_LEN; i++) {
          best = renderAt(attempts[i][0], attempts[i][1]);
        }
        resolve({
          dataUrl: best.dataUrl,
          width: best.width,
          height: best.height,
          originalWidth,
          originalHeight,
          isLowRes,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function sanitizeSignatureHtml(raw: string): string {
  if (!raw || !raw.trim()) return '';
  const hasHtmlTags = /<[a-z][\s\S]*>/i.test(raw);
  if (!hasHtmlTags) {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/\n/g, '<br>');
  }
  return DOMPurify.sanitize(raw, {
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
  });
}

function epochMsToDateInput(msStr?: string): string {
  if (!msStr) return '';
  const n = Number(msStr);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dateInputToEpochMs(dateStr: string, endOfDay: boolean): string | undefined {
  if (!dateStr) return undefined;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [y, m, d] = parts;
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  return String(dt.getTime());
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  userEmail,
  token,
  preferences,
  onUpdatePreferences,
  onAuthExpired,
  onNotify,
  onVacationUpdated,
  focusSection = 'general',
}) => {
  const [savedNotice, setSavedNotice] = useState(false);
  const [imageUrlPromptOpen, setImageUrlPromptOpen] = useState(false);
  const [imageUrlDraft, setImageUrlDraft] = useState('');
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(
    () =>
      (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
      getInAppAlertsEnabled()
  );
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const [oooLoading, setOooLoading] = useState(false);
  const [oooSaving, setOooSaving] = useState(false);
  const [oooError, setOooError] = useState<string | null>(null);
  const [oooEnabled, setOooEnabled] = useState(false);
  const [oooAbsenceType, setOooAbsenceType] = useState<'ferie' | 'malattia' | 'other'>(
    preferences.oooAbsenceType || 'ferie'
  );
  const [oooStartDate, setOooStartDate] = useState('');
  const [oooEndDate, setOooEndDate] = useState('');
  const [oooSubject, setOooSubject] = useState('Fuori ufficio — Risposta automatica');
  const [oooBodyText, setOooBodyText] = useState(
    'Gentile mittente,\nal momento sono assente dall’ufficio e avrò accesso limitato alla posta elettronica.\nRisponderò appena possibile al mio rientro.\n\nCordiali saluti'
  );
  const [oooRestrictContacts, setOooRestrictContacts] = useState(false);
  const [oooRestrictDomain, setOooRestrictDomain] = useState(false);

  const sigEditorRef = useRef<HTMLDivElement>(null);
  const sigImageInputRef = useRef<HTMLInputElement>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const customSoundInputRef = useRef<HTMLInputElement>(null);
  const oooSectionRef = useRef<HTMLDivElement>(null);
  const [bgUrlDraft, setBgUrlDraft] = useState('');
  const [bgUploading, setBgUploading] = useState(false);
  const [soundTargetTab, setSoundTargetTab] = useState<'mail' | 'chat'>('mail');
  const [customMailSound, setCustomMailSound] = useState<CustomNotificationSound | null>(() =>
    getCustomNotificationSound('mail')
  );
  const [customChatSound, setCustomChatSound] = useState<CustomNotificationSound | null>(() =>
    getCustomNotificationSound('chat')
  );
  const [customSoundError, setCustomSoundError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNotifPerm(getNotificationPermission());
      setNotifEnabled(
        (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
          getInAppAlertsEnabled()
      );
      setCustomMailSound(getCustomNotificationSound('mail'));
      setCustomChatSound(getCustomNotificationSound('chat'));
      setCustomSoundError(null);
      setImageUrlPromptOpen(false);
      setImageUrlDraft('');
      setBgUrlDraft(preferences.customBackground?.imageUrl || '');
      setOooAbsenceType(preferences.oooAbsenceType || 'ferie');
      if (sigEditorRef.current) {
        sigEditorRef.current.innerHTML = sanitizeSignatureHtml(preferences.signature);
      }

      if (token) {
        setOooLoading(true);
        setOooError(null);
        void getVacationSettings(token)
          .then((res) => {
            setOooEnabled(Boolean(res.enableAutoReply));
            setOooStartDate(epochMsToDateInput(res.startTime));
            setOooEndDate(epochMsToDateInput(res.endTime));
            if (res.responseSubject) setOooSubject(res.responseSubject);
            const rawBody =
              res.responseBodyPlainText ||
              (res.responseBodyHtml
                ? res.responseBodyHtml
                    .replace(/<br\s*\/?>/gi, '\n')
                    .replace(/<\/p>/gi, '\n')
                    .replace(/<[^>]+>/g, '')
                : '');
            if (rawBody.trim()) setOooBodyText(rawBody.trim());
            setOooRestrictContacts(Boolean(res.restrictToContacts));
            setOooRestrictDomain(Boolean(res.restrictToDomain));
          })
          .catch((err) => {
            if (err instanceof WorkspaceAuthError) {
              onAuthExpired?.();
            } else {
              const msg =
                err instanceof Error ? err.message : 'Impossibile leggere il risponditore Gmail.';
              setOooError(
                msg.toLowerCase().includes('insufficient') || msg.includes('403')
                  ? 'Permesso impostazioni Gmail non ancora concesso: esci e riaccedi con Google per abilitarlo.'
                  : msg
              );
            }
          })
          .finally(() => setOooLoading(false));
      }

      if (focusSection === 'ooo') {
        window.setTimeout(() => {
          oooSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 120);
      }
    }
  }, [open, preferences.signature, preferences.oooAbsenceType, token, focusSection, onAuthExpired]);

  if (!open) return null;

  const activeTheme = getThemeById(preferences.themeId);

  const handleSaveSignature = () => {
    const html = sanitizeSignatureHtml(sigEditorRef.current?.innerHTML || '');
    onUpdatePreferences({ signature: html });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleSaveVacationResponder = async () => {
    if (!token || oooSaving) return;
    if (oooStartDate && oooEndDate && oooEndDate < oooStartDate) {
      setOooError('La data di fine assenza deve essere successiva o uguale alla data di inizio.');
      return;
    }

    setOooSaving(true);
    setOooError(null);
    try {
      const plain = oooBodyText.trim();
      const html = plain
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');

      const payload: GmailVacationSettings = {
        enableAutoReply: oooEnabled,
        responseSubject: oooSubject.trim() || 'Fuori ufficio',
        responseBodyPlainText: plain,
        responseBodyHtml: html,
        restrictToContacts: oooRestrictContacts,
        restrictToDomain: oooRestrictDomain,
        startTime: dateInputToEpochMs(oooStartDate, false),
        endTime: dateInputToEpochMs(oooEndDate, true),
      };

      const saved = await updateVacationSettings(token, payload);
      onUpdatePreferences({ oooAbsenceType });
      onVacationUpdated?.(saved, oooAbsenceType);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
      onNotify?.(
        oooEnabled
          ? 'Risponditore automatico salvato e attivo su Gmail.'
          : 'Risponditore automatico disattivato su Gmail.',
        'success'
      );
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired?.();
      } else {
        const msg =
          err instanceof Error ? err.message : 'Impossibile salvare il risponditore automatico.';
        const friendly =
          msg.toLowerCase().includes('insufficient') || msg.includes('403')
            ? 'Permesso Gmail mancante: esci e riaccedi con Google per abilitare il risponditore.'
            : msg;
        setOooError(friendly);
        onNotify?.(friendly, 'error');
      }
    } finally {
      setOooSaving(false);
    }
  };

  const handleSelectAbsenceType = (nextType: 'ferie' | 'malattia' | 'other') => {
    setOooAbsenceType(nextType);
    if (
      !oooSubject.trim() ||
      oooSubject.startsWith('Fuori ufficio') ||
      oooSubject.startsWith('In ferie') ||
      oooSubject.startsWith('Assenza per malattia')
    ) {
      setOooSubject(
        nextType === 'malattia'
          ? 'Assenza per malattia — Risposta automatica'
          : nextType === 'ferie'
          ? 'Fuori ufficio (Ferie) — Risposta automatica'
          : 'Fuori ufficio — Risposta automatica'
      );
    }
  };

  const execSigFormat = (cmd: string, value?: string) => {
    sigEditorRef.current?.focus();
    document.execCommand(cmd, false, value);
  };

  const handleSigEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const hasMod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (!hasMod || e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (key === 'b') {
      e.preventDefault();
      e.stopPropagation();
      execSigFormat('bold');
    } else if (key === 'i') {
      e.preventDefault();
      e.stopPropagation();
      execSigFormat('italic');
    } else if (key === 'u') {
      e.preventDefault();
      e.stopPropagation();
      execSigFormat('underline');
    }
  };

  const insertImageIntoSignature = (src: string, alt = 'Logo firma') => {
    if (!sigEditorRef.current) return;
    sigEditorRef.current.focus();
    const img = document.createElement('img');
    img.src = src;
    img.alt = alt;
    img.style.maxWidth = '240px';
    img.style.height = 'auto';
    img.style.display = 'inline-block';
    img.style.marginTop = '6px';

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && sigEditorRef.current.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      range.setStartAfter(img);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      sigEditorRef.current.appendChild(img);
    }
  };

  const resizeSignatureImages = (widthPx: number) => {
    if (!sigEditorRef.current) return;
    const imgs = sigEditorRef.current.querySelectorAll('img');
    imgs.forEach((img) => {
      img.style.maxWidth = `${widthPx}px`;
      img.style.height = 'auto';
    });
  };

  const clearSignatureImages = () => {
    if (!sigEditorRef.current) return;
    sigEditorRef.current.querySelectorAll('img').forEach((img) => img.remove());
  };

  const updateCustomColor = (key: keyof CustomThemeColors, val: string) => {
    onUpdatePreferences({
      customColors: {
        ...preferences.customColors,
        [key]: val,
      },
    });
  };

  const updateCustomBackground = (patch: Partial<CustomBackgroundConfig>) => {
    const current = preferences.customBackground || {
      mode: 'none' as const,
      fitMode: 'cover' as const,
      overlayTone: 'none' as const,
      overlayPct: 0,
      motionEnabled: true,
      motionSpeed: 'slow' as const,
      opacityPct: 86,
      blurPx: 0,
    };
    onUpdatePreferences({
      customBackground: {
        ...current,
        ...patch,
      },
    });
  };

  const handleUploadBackgroundImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotify?.('Seleziona un file immagine valido (JPG, PNG, WebP).', 'error');
      return;
    }
    setBgUploading(true);
    try {
      const result = await compressBackgroundImage(file);
      updateCustomBackground({
        mode: 'image',
        imageDataUrl: result.dataUrl,
        imageUrl: undefined,
        imageWidth: result.originalWidth,
        imageHeight: result.originalHeight,
        presetId: undefined,
        dynamicPresetId: undefined,
        fitMode: result.isLowRes ? 'center' : preferences.customBackground?.fitMode || 'cover',
        blurPx: 0,
      });
      setBgUrlDraft('');
      onNotify?.(
        result.isLowRes
          ? `Sfondo applicato (${result.originalWidth}×${result.originalHeight} px). Risoluzione ridotta: impostato su "Centrato".`
          : 'Sfondo personalizzato applicato.',
        'success'
      );
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Impossibile caricare l’immagine di sfondo.',
        'error'
      );
    } finally {
      setBgUploading(false);
    }
  };

  const handleApplyBackgroundUrl = () => {
    const safe = sanitizeBackgroundImageUrl(bgUrlDraft);
    if (!safe || !safe.startsWith('https://')) {
      onNotify?.('Inserisci un indirizzo immagine valido che inizi con https://', 'error');
      return;
    }
    updateCustomBackground({
      mode: 'image',
      imageUrl: safe,
      imageDataUrl: undefined,
      imageWidth: undefined,
      imageHeight: undefined,
      presetId: undefined,
      dynamicPresetId: undefined,
      blurPx: 0,
    });
    onNotify?.('Sfondo da link applicato.', 'success');
  };

  const updatePaneWidth = (patch: Partial<PaneWidths>) => {
    onUpdatePreferences({
      paneWidths: {
        ...preferences.paneWidths,
        ...patch,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Impostazioni Outlook & Workspace
            </h2>
            {userEmail && (
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <UserCheck className="h-3.5 w-3.5" />
                Profilo personale salvato su questo PC e Google Drive per: {userEmail}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="zeno-scroll max-h-[78vh] space-y-6 overflow-y-auto p-6">
          {/* Temi */}
          <div>
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
              <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Tema interfaccia
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli la combinazione cromatica chiara o scura più confortevole per lavorare.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {ZENO_THEMES.map((theme) => {
                const active = preferences.themeId === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onUpdatePreferences({ themeId: theme.id })}
                    className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-11 shrink-0 overflow-hidden ${
                        theme.tactileBrutal
                          ? 'rounded-[2px] border-[1.5px]'
                          : 'rounded border border-slate-300/80 dark:border-slate-600'
                      }`}
                      style={{
                        backgroundColor: theme.swatchBg,
                        ...(theme.tactileBrutal
                          ? {
                              borderColor: theme.isDark ? '#71717A' : theme.border,
                              boxShadow: theme.isDark
                                ? '2px 2px 0 #000000'
                                : `2px 2px 0 ${theme.border}`,
                            }
                          : {}),
                      }}
                    >
                      <div
                        className="h-full w-3"
                        style={{ backgroundColor: theme.swatchRail }}
                      />
                      <div className="flex flex-1 flex-col gap-1 p-1">
                        <div
                          className={`h-1.5 w-full ${theme.tactileBrutal ? 'rounded-[1px]' : 'rounded-sm'}`}
                          style={{ backgroundColor: theme.swatchAccent }}
                        />
                        <div
                          className={`h-1 w-4/5 opacity-35 ${theme.tactileBrutal ? 'rounded-[1px]' : 'rounded-sm'}`}
                          style={{
                            backgroundColor: theme.isDark ? '#E2E8F0' : '#334155',
                          }}
                        />
                        <div
                          className={`h-1 w-3/5 opacity-25 ${theme.tactileBrutal ? 'rounded-[1px]' : 'rounded-sm'}`}
                          style={{
                            backgroundColor: theme.isDark ? '#E2E8F0' : '#334155',
                          }}
                        />
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {theme.name}
                        </span>
                        {active && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        {theme.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Personalizzazione Colori & Linee di separazione */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Colori personalizzati (sfondi e linee di separazione)
                </span>
              </div>
              <button
                type="button"
                onClick={() => onUpdatePreferences({ customColors: {} })}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <RotateCcw className="h-3 w-3" />
                Ripristina tema
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {(
                [
                  { key: 'canvas', label: 'Sfondo app', fallback: activeTheme.canvas },
                  { key: 'surface', label: 'Sfondo riquadri', fallback: activeTheme.surface },
                  { key: 'rail', label: 'Barre laterali', fallback: activeTheme.rail },
                  { key: 'border', label: 'Linee separazione', fallback: activeTheme.border },
                  { key: 'accent', label: 'Colore accento', fallback: activeTheme.accent },
                ] as const
              ).map((item) => {
                const value = preferences.customColors[item.key] || item.fallback;
                return (
                  <label
                    key={item.key}
                    className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {item.label}
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={value}
                        onChange={(e) => updateCustomColor(item.key, e.target.value)}
                        className="h-7 w-9 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                      />
                      <span className="font-mono text-[11px] uppercase text-slate-500">
                        {value}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Sfondo personalizzato */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Sfondo di Zeno Mail
                </span>
              </div>
              {preferences.customBackground?.mode !== 'none' && (
                <button
                  type="button"
                  onClick={() => {
                    updateCustomBackground({
                      mode: 'none',
                      presetId: undefined,
                      dynamicPresetId: undefined,
                      imageDataUrl: undefined,
                      imageUrl: undefined,
                      imageWidth: undefined,
                      imageHeight: undefined,
                    });
                    setBgUrlDraft('');
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  Nessuno (predefinito)
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli tinta unita, tema statico o dinamico leggero, oppure carica un’immagine mantenendo sempre la piena leggibilità della posta.
            </p>

            {/* Quick mode switch */}
            <div className="mt-3 flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'none', label: 'Nessuno' },
                  { id: 'solid', label: 'Tinta unita' },
                  { id: 'preset', label: 'Statici' },
                  { id: 'dynamic', label: 'Dinamici' },
                  { id: 'image', label: 'Immagine' },
                ] as const
              ).map((opt) => {
                const active = (preferences.customBackground?.mode || 'none') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      if (opt.id === 'none') {
                        updateCustomBackground({ mode: 'none' });
                      } else if (opt.id === 'solid') {
                        updateCustomBackground({
                          mode: 'solid',
                          solidColor: sanitizeSolidHexColor(
                            preferences.customBackground?.solidColor,
                            '#e4edf5'
                          ),
                        });
                      } else if (opt.id === 'preset') {
                        updateCustomBackground({
                          mode: 'preset',
                          presetId:
                            preferences.customBackground?.presetId || ZENO_BG_PRESETS[0].id,
                        });
                      } else if (opt.id === 'dynamic') {
                        updateCustomBackground({
                          mode: 'dynamic',
                          dynamicPresetId:
                            preferences.customBackground?.dynamicPresetId ||
                            ZENO_DYNAMIC_BG_PRESETS[0].id,
                          motionEnabled: preferences.customBackground?.motionEnabled !== false,
                        });
                      } else {
                        updateCustomBackground({
                          mode: 'image',
                          blurPx: 0,
                        });
                      }
                    }}
                    className={`flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Solid color mode */}
            {preferences.customBackground?.mode === 'solid' && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-2">
                  {ZENO_SOLID_BG_SWATCHES.map((swatch) => {
                    const active =
                      sanitizeSolidHexColor(preferences.customBackground?.solidColor, '') ===
                      swatch.hex;
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        title={swatch.name}
                        onClick={() =>
                          updateCustomBackground({ mode: 'solid', solidColor: swatch.hex })
                        }
                        className={`flex h-7 w-7 items-center justify-center rounded-md border transition-transform hover:scale-105 ${
                          active
                            ? 'border-[#0F6CBD] ring-2 ring-[#0F6CBD]/30 dark:border-[#479EF5]'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                        style={{ backgroundColor: swatch.hex }}
                      >
                        {active && (
                          <Check className="h-3.5 w-3.5 text-[#0F6CBD] drop-shadow-xs dark:text-white" />
                        )}
                      </button>
                    );
                  })}
                  <label className="ml-auto inline-flex items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <span>Colore</span>
                    <input
                      type="color"
                      value={sanitizeSolidHexColor(
                        preferences.customBackground?.solidColor,
                        '#e4edf5'
                      )}
                      onChange={(e) =>
                        updateCustomBackground({ mode: 'solid', solidColor: e.target.value })
                      }
                      className="h-7 w-9 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-600"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Static Preset gallery */}
            {preferences.customBackground?.mode === 'preset' && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {ZENO_BG_PRESETS.map((preset) => {
                  const active = preferences.customBackground?.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        updateCustomBackground({
                          mode: 'preset',
                          presetId: preset.id,
                        })
                      }
                      className={`flex flex-col items-start gap-1.5 rounded-lg border p-2 text-left transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div
                        className="relative h-10 w-full overflow-hidden rounded border border-slate-300/70 dark:border-slate-600"
                        style={{
                          backgroundImage: preset.cssBackground,
                          backgroundSize: preset.cssSize || 'cover',
                          backgroundRepeat: preset.cssRepeat || 'no-repeat',
                        }}
                      >
                        {active && (
                          <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#0F6CBD] text-white shadow-xs">
                            <Check className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="w-full truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                        {preset.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Dynamic CSS Presets */}
            {preferences.customBackground?.mode === 'dynamic' && (
              <div className="mt-3 space-y-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {ZENO_DYNAMIC_BG_PRESETS.map((preset) => {
                    const active = preferences.customBackground?.dynamicPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          updateCustomBackground({
                            mode: 'dynamic',
                            dynamicPresetId: preset.id,
                          })
                        }
                        className={`flex flex-col items-start gap-1.5 rounded-lg border p-2 text-left transition-colors ${
                          active
                            ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/40'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div
                          className="relative h-11 w-full overflow-hidden rounded border border-slate-300/70 dark:border-slate-600"
                          style={{ backgroundImage: preset.previewCss }}
                        >
                          {active && (
                            <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#0F6CBD] text-white shadow-xs">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>
                        <span className="w-full truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                          {preset.name}
                        </span>
                        <span className="line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">
                          {preset.description}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={preferences.customBackground?.motionEnabled !== false}
                      onChange={(e) =>
                        updateCustomBackground({ motionEnabled: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                    />
                    <span>Animazione attiva</span>
                  </label>

                  <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                    {(
                      [
                        { id: 'slow', label: 'Lenta' },
                        { id: 'normal', label: 'Normale' },
                      ] as const
                    ).map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => updateCustomBackground({ motionSpeed: sp.id })}
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                          (preferences.customBackground?.motionSpeed || 'slow') === sp.id
                            ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                            : 'text-slate-500 dark:text-slate-300'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Animazioni CSS leggere: si mettono in pausa automaticamente se il dispositivo ha attivo <em>prefers-reduced-motion</em>.
                </p>
              </div>
            )}

            {/* Custom Image Upload or HTTPS URL */}
            {preferences.customBackground?.mode === 'image' && (
              <div className="mt-3 flex flex-col gap-2.5 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={bgFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadBackgroundImage(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={bgUploading}
                    onClick={() => bgFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {bgUploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    )}
                    Carica immagine da PC/Telefono
                  </button>

                  <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
                    <input
                      type="url"
                      value={bgUrlDraft}
                      onChange={(e) => setBgUrlDraft(e.target.value)}
                      placeholder="Oppure incolla link immagine https://..."
                      className="h-8 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleApplyBackgroundUrl}
                      disabled={!bgUrlDraft.trim()}
                      className="h-8 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-3 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45"
                    >
                      Applica
                    </button>
                  </div>
                </div>

                {(preferences.customBackground.imageDataUrl ||
                  preferences.customBackground.imageUrl) && (
                  <>
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-950">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img
                          src={
                            preferences.customBackground.imageDataUrl ||
                            preferences.customBackground.imageUrl
                          }
                          alt="Anteprima sfondo personalizzato"
                          referrerPolicy="no-referrer"
                          className="h-10 w-16 shrink-0 rounded border border-slate-300 object-cover dark:border-slate-600"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                            Immagine personalizzata attiva
                            {preferences.customBackground.imageWidth &&
                              preferences.customBackground.imageHeight && (
                                <span className="ml-1.5 font-mono text-[10px] font-normal text-slate-500 tabular-nums">
                                  ({preferences.customBackground.imageWidth}×
                                  {preferences.customBackground.imageHeight} px)
                                </span>
                              )}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {preferences.customBackground.imageDataUrl
                              ? 'Ottimizzata senza sfocatura forzata'
                              : preferences.customBackground.imageUrl}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          updateCustomBackground({
                            mode: 'none',
                            imageDataUrl: undefined,
                            imageUrl: undefined,
                            imageWidth: undefined,
                            imageHeight: undefined,
                          });
                          setBgUrlDraft('');
                        }}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        title="Rimuovi immagine di sfondo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Low-resolution warning */}
                    {preferences.customBackground.imageWidth &&
                      preferences.customBackground.imageHeight &&
                      (preferences.customBackground.imageWidth < 960 ||
                        Math.max(
                          preferences.customBackground.imageWidth,
                          preferences.customBackground.imageHeight
                        ) < 1000) && (
                        <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                          Immagine di piccole dimensioni ({preferences.customBackground.imageWidth}×
                          {preferences.customBackground.imageHeight} px): su schermi grandi potrebbe
                          risultare sfocata. Consigliata la modalità <strong>Centrato</strong> o una
                          risoluzione ≥ 1280 px.
                        </p>
                      )}

                    {/* Fit Mode selector */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        Adattamento immagine
                      </span>
                      <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                        {(
                          [
                            { id: 'cover', label: 'Adatta (Cover)' },
                            { id: 'contain', label: 'Contieni (Fit)' },
                            { id: 'center', label: 'Centrato' },
                            { id: 'repeat', label: 'Mosaico' },
                          ] as { id: BackgroundFitMode; label: string }[]
                        ).map((fm) => {
                          const active = (preferences.customBackground?.fitMode || 'cover') === fm.id;
                          return (
                            <button
                              key={fm.id}
                              type="button"
                              onClick={() => updateCustomBackground({ fitMode: fm.id })}
                              className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                                active
                                  ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {fm.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Overlay / Scrim, Surface Opacity & Optional Blur */}
            {preferences.customBackground?.mode !== 'none' && (
              <div className="mt-3 space-y-2.5">
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      Velo / Overlay sfondo (contrasto)
                    </span>
                    <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                      {(
                        [
                          { id: 'none', label: 'Nessuno' },
                          { id: 'dark', label: 'Scuro' },
                          { id: 'light', label: 'Chiaro' },
                        ] as { id: BackgroundOverlayTone; label: string }[]
                      ).map((tone) => {
                        const active =
                          (preferences.customBackground?.overlayTone || 'none') === tone.id;
                        return (
                          <button
                            key={tone.id}
                            type="button"
                            onClick={() =>
                              updateCustomBackground({
                                overlayTone: tone.id,
                                overlayPct:
                                  tone.id === 'none'
                                    ? 0
                                    : clampBgOverlayPct(preferences.customBackground?.overlayPct) ||
                                      22,
                              })
                            }
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                              active
                                ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                                : 'text-slate-500 dark:text-slate-300'
                            }`}
                          >
                            {tone.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {(preferences.customBackground?.overlayTone || 'none') !== 'none' && (
                    <div className="mt-2">
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                        <span>Intensità velo</span>
                        <span className="font-mono tabular-nums">
                          {clampBgOverlayPct(preferences.customBackground?.overlayPct)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={70}
                        value={clampBgOverlayPct(preferences.customBackground?.overlayPct)}
                        onChange={(e) =>
                          updateCustomBackground({ overlayPct: Number(e.target.value) })
                        }
                        className="mt-1 w-full accent-[#0F6CBD]"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                      <span>Copertura pannelli (leggibilità)</span>
                      <span className="font-mono tabular-nums">
                        {clampBgOpacityPct(preferences.customBackground?.opacityPct)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={45}
                      max={96}
                      value={clampBgOpacityPct(preferences.customBackground?.opacityPct)}
                      onChange={(e) =>
                        updateCustomBackground({ opacityPct: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full accent-[#0F6CBD]"
                    />
                  </label>

                  <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                      <span>Sfocatura opzionale</span>
                      <span className="font-mono tabular-nums">
                        {clampBgBlurPx(preferences.customBackground?.blurPx)} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={24}
                      value={clampBgBlurPx(preferences.customBackground?.blurPx)}
                      onChange={(e) =>
                        updateCustomBackground({ blurPx: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full accent-[#0F6CBD]"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Larghezza dei riquadri */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Larghezze e proporzioni dei riquadri
                </span>
              </div>
              <button
                type="button"
                onClick={() => onUpdatePreferences({ paneWidths: { ...DEFAULT_PANE_WIDTHS } })}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <RotateCcw className="h-3 w-3" />
                Predefiniti
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Puoi regolare le dimensioni qui sotto oppure trascinando direttamente i bordi tra i riquadri in Mail e Chat.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                  <span>Barra moduli sinistra</span>
                  <span className="font-mono">{preferences.paneWidths.navWidthPx} px</span>
                </div>
                <input
                  type="range"
                  min={92}
                  max={200}
                  value={preferences.paneWidths.navWidthPx}
                  onChange={(e) => updatePaneWidth({ navWidthPx: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[#0F6CBD]"
                />
              </label>

              <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                  <span>Cartelle & Gruppi Mail</span>
                  <span className="font-mono">{preferences.paneWidths.mailFoldersWidthPx} px</span>
                </div>
                <input
                  type="range"
                  min={170}
                  max={340}
                  value={preferences.paneWidths.mailFoldersWidthPx}
                  onChange={(e) =>
                    updatePaneWidth({ mailFoldersWidthPx: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-[#0F6CBD]"
                />
              </label>

              <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                  <span>Elenco messaggi Mail</span>
                  <span className="font-mono">{preferences.paneWidths.mailListWidthPx} px</span>
                </div>
                <input
                  type="range"
                  min={280}
                  max={580}
                  value={preferences.paneWidths.mailListWidthPx}
                  onChange={(e) => updatePaneWidth({ mailListWidthPx: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[#0F6CBD]"
                />
              </label>

              <label className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                  <span>Barra conversazioni Chat</span>
                  <span className="font-mono">{preferences.paneWidths.chatSidebarWidthPx} px</span>
                </div>
                <input
                  type="range"
                  min={220}
                  max={440}
                  value={preferences.paneWidths.chatSidebarWidthPx}
                  onChange={(e) =>
                    updatePaneWidth({ chatSidebarWidthPx: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-[#0F6CBD]"
                />
              </label>
            </div>
          </div>

          {/* Lettura automatica e Modalità Mail */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Segna email letta dopo selezione
                </label>
              </div>
              <select
                value={preferences.autoMarkReadDelaySec}
                onChange={(e) =>
                  onUpdatePreferences({ autoMarkReadDelaySec: Number(e.target.value) })
                }
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value={5}>Dopo 5 secondi (predefinito)</option>
                <option value={3}>Dopo 3 secondi</option>
                <option value={10}>Dopo 10 secondi</option>
                <option value={0}>Immediatamente (0 secondi)</option>
                <option value={-1}>Solo manualmente</option>
              </select>
            </div>

            <div>
              <div className="flex items-center gap-2">
                <LayoutGrid className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Visualizzazione Mail predefinita
                </label>
              </div>
              <select
                value={preferences.mailViewMode}
                onChange={(e) =>
                  onUpdatePreferences({
                    mailViewMode: e.target.value === 'gmail' ? 'gmail' : 'classic',
                  })
                }
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="classic">Classica (Cartelle stile Outlook)</option>
                <option value="gmail">Gmail (Principale, Promozioni, Social, Aggiornamenti, Forum)</option>
              </select>
            </div>
          </div>

          {/* Logout automatico / Durata sessione (30 - 150 min) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Logout automatico (durata sessione inattività)
                </span>
              </div>
              <span className="rounded-md bg-white px-2.5 py-0.5 font-mono text-xs font-semibold text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]">
                {preferences.sessionTimeoutMinutes} min
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli dopo quanti minuti di inattività disconnettere automaticamente Zeno (tra 30 e 150 minuti). Oltre i 60 minuti Google può richiedere un semplice click di rinnovo del token senza chiudere le tue email o bozze aperte.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[30, 45, 60, 90, 120, 150].map((mins) => {
                const active = preferences.sessionTimeoutMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => onUpdatePreferences({ sessionTimeoutMinutes: mins })}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    {mins} min{mins === 60 ? ' (predefinito)' : ''}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex items-center gap-3">
              <span className="font-mono text-[11px] text-slate-500">30m</span>
              <input
                type="range"
                min={30}
                max={150}
                step={5}
                value={preferences.sessionTimeoutMinutes}
                onChange={(e) =>
                  onUpdatePreferences({ sessionTimeoutMinutes: Number(e.target.value) })
                }
                aria-label="Logout automatico in minuti"
                className="flex-1 accent-[#0F6CBD]"
              />
              <span className="font-mono text-[11px] text-slate-500">150m</span>
            </div>
          </div>

          {/* Font interfaccia e Dimensione testo */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Type className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Dimensione testo nell’interfaccia (leggibilità)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]">
                    {preferences.uiFontSizePct}% ({Math.round((16 * preferences.uiFontSizePct) / 100)} px)
                  </span>
                  {preferences.uiFontSizePct !== 100 && (
                    <button
                      type="button"
                      onClick={() => onUpdatePreferences({ uiFontSizePct: 100 })}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Predefinita (100%)
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Ingrandisce o riduce testi, elenchi email, menu e corpo dei messaggi in tutta Zeno in tempo reale.
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                {[
                  { label: 'Piccolo (90%)', pct: 90 },
                  { label: 'Normale (100%)', pct: 100 },
                  { label: 'Grande (115%)', pct: 115 },
                  { label: 'Molto grande (130%)', pct: 130 },
                  { label: 'Extra (145%)', pct: 145 },
                ].map((preset) => {
                  const active = preferences.uiFontSizePct === preset.pct;
                  return (
                    <button
                      key={preset.pct}
                      type="button"
                      onClick={() => onUpdatePreferences({ uiFontSizePct: preset.pct })}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      uiFontSizePct: Math.max(85, preferences.uiFontSizePct - 5),
                    })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  title="Riduci dimensione testo"
                >
                  A-
                </button>
                <input
                  type="range"
                  min={85}
                  max={150}
                  step={5}
                  value={preferences.uiFontSizePct}
                  onChange={(e) =>
                    onUpdatePreferences({ uiFontSizePct: Number(e.target.value) })
                  }
                  aria-label="Dimensione testo interfaccia in percentuale"
                  className="flex-1 accent-[#0F6CBD]"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      uiFontSizePct: Math.min(150, preferences.uiFontSizePct + 5),
                    })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  title="Ingrandisci dimensione testo"
                >
                  A+
                </button>
              </div>

              <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Anteprima dal vivo
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                  Mario Rossi — Conferma appuntamento di domani alle 10:30
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  Ciao! Ti confermo i dettagli della riunione e allego il riepilogo aggiornato.
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2">
                <Type className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Carattere tipografico (Font)
                </label>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Scegli il font preferito per l’intera interfaccia (es. Atkinson Hyperlegible per massima leggibilità) o mantieni quello del tema.
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ZENO_FONTS.map((font) => {
                  const active = preferences.fontId === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      onClick={() => onUpdatePreferences({ fontId: font.id })}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-sky-50/70 font-semibold text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/40 dark:text-[#479EF5]'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span
                        className="truncate"
                        style={font.cssFamily ? { fontFamily: font.cssFamily } : undefined}
                      >
                        {font.name}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Raggruppamento messaggi (Conversazioni vs Senza conversazioni) */}
          <div>
            <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
              Visualizzazione elenco email
            </label>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli se raggruppare i messaggi con lo stesso oggetto in conversazioni oppure mostrare ogni email singolarmente.
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onUpdatePreferences({ mailConversationView: true })}
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  preferences.mailConversationView !== false
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <MessagesSquare className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Conversazioni (raggruppate)</p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    Le risposte sullo stesso oggetto sono raggruppate insieme.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onUpdatePreferences({ mailConversationView: false })}
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  preferences.mailConversationView === false
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Mail className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Senza conversazioni (messaggi singoli)</p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    Ogni email ricevuta o inviata appare come voce separata.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Ordine messaggi nelle conversazioni */}
          <div>
            <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ordine dei messaggi nelle conversazioni
            </label>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onUpdatePreferences({ conversationOrder: 'oldest-first' })}
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  preferences.conversationOrder === 'oldest-first'
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <ArrowDownToLine className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Ultimo messaggio in fondo</p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    Ordine cronologico classico (dal primo all’ultimo).
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onUpdatePreferences({ conversationOrder: 'newest-first' })}
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  preferences.conversationOrder === 'newest-first'
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <ArrowUpToLine className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-xs font-semibold">Ultimo messaggio in cima</p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    La risposta più recente appare subito in alto.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Riquadro di lettura */}
          <div>
            <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
              Posizione riquadro di lettura
            </label>
            <div className="mt-2.5 grid grid-cols-3 gap-2.5">
              {[
                { id: 'right' as const, label: 'A destra', icon: PanelRight },
                { id: 'bottom' as const, label: 'In basso', icon: PanelBottom },
                { id: 'hidden' as const, label: 'Nascosto', icon: EyeOff },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = preferences.readingPaneLayout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdatePreferences({ readingPaneLayout: opt.id })}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Firma email con supporto immagini & formattazione */}
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Firma email aziendale (con testo formattato e immagini)
              </label>
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" /> Salvata
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Puoi inserire il logo aziendale dal PC o tramite link URL, oltre a testo formattato.
            </p>

            <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
              <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => execSigFormat('bold')}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Grassetto (Ctrl+B / ⌘B)"
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execSigFormat('italic')}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Corsivo (Ctrl+I / ⌘I)"
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execSigFormat('underline')}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Sottolineato (Ctrl+U / ⌘U)"
                >
                  <Underline className="h-3.5 w-3.5" />
                </button>
                <label
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Colore testo"
                >
                  <span className="text-[11px] font-bold leading-none">A</span>
                  <input
                    type="color"
                    defaultValue="#0F172A"
                    onChange={(e) => {
                      document.execCommand('styleWithCSS', false, 'true');
                      execSigFormat('foreColor', e.target.value);
                    }}
                    className="h-4 w-4 cursor-pointer rounded border border-slate-300 bg-transparent p-0 dark:border-slate-600"
                    aria-label="Colore testo firma"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => execSigFormat('insertUnorderedList')}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Elenco"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const url = window.prompt('Inserisci URL sito o collegamento (https://...):');
                    if (url && /^https?:\/\//i.test(url)) execSigFormat('createLink', url);
                  }}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Inserisci link"
                >
                  <Link2 className="h-3.5 w-3.5" />
                </button>

                <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />

                <button
                  type="button"
                  onClick={() => sigImageInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                >
                  <ImageIcon className="h-3 w-3" />
                  Inserisci immagine
                </button>
                <input
                  ref={sigImageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      try {
                        const dataUrl = await compressSignatureImage(file);
                        insertImageIntoSignature(dataUrl, file.name);
                      } catch {
                        // ignore
                      }
                    }
                    if (sigImageInputRef.current) sigImageInputRef.current.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => setImageUrlPromptOpen((v) => !v)}
                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Da URL
                </button>

                <div className="ml-auto flex items-center gap-1">
                  <span className="hidden text-[10px] text-slate-400 sm:inline">Dim. logo:</span>
                  {[
                    { label: 'S', px: 130 },
                    { label: 'M', px: 220 },
                    { label: 'L', px: 340 },
                  ].map((sz) => (
                    <button
                      key={sz.label}
                      type="button"
                      onClick={() => resizeSignatureImages(sz.px)}
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      title={`Ridimensiona immagini firma a ${sz.px}px`}
                    >
                      {sz.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={clearSignatureImages}
                    className="rounded p-1 text-slate-400 hover:text-red-600"
                    title="Rimuovi tutte le immagini dalla firma"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {imageUrlPromptOpen && (
                <div className="flex items-center gap-2 border-b border-slate-200 bg-sky-50/60 px-3 py-2 dark:border-slate-700 dark:bg-sky-950/30">
                  <input
                    type="url"
                    value={imageUrlDraft}
                    onChange={(e) => setImageUrlDraft(e.target.value)}
                    placeholder="https://dominio.it/logo.png"
                    className="flex-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (/^https?:\/\//i.test(imageUrlDraft.trim())) {
                        insertImageIntoSignature(imageUrlDraft.trim());
                        setImageUrlDraft('');
                        setImageUrlPromptOpen(false);
                      }
                    }}
                    className="rounded bg-[#0F6CBD] px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    Aggiungi
                  </button>
                </div>
              )}

              <div
                ref={sigEditorRef}
                contentEditable
                onKeyDown={handleSigEditorKeyDown}
                data-email-paper="1"
                className="zeno-scroll min-h-[120px] max-h-[240px] overflow-y-auto bg-white p-3 text-sm text-slate-900 focus:outline-none"
              />
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-700 dark:bg-slate-900/60">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Inserisci automaticamente la firma in:
              </p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5">
                {(
                  [
                    {
                      key: 'newEmails' as const,
                      label: 'Email nuove',
                      hint: 'Composizione di un nuovo messaggio',
                    },
                    {
                      key: 'replies' as const,
                      label: 'Risposte / Rispondi a tutti',
                      hint: 'Include risposte inline (MailView e People View)',
                    },
                    {
                      key: 'forwards' as const,
                      label: 'Email inoltrate',
                      hint: 'Include inoltri inline e compositore completo',
                    },
                  ] as const
                ).map((item) => {
                  const placement = preferences.signaturePlacement ?? DEFAULT_SIGNATURE_PLACEMENT;
                  const checked = placement[item.key] !== false;
                  return (
                    <label
                      key={item.key}
                      className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200"
                      title={item.hint}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onUpdatePreferences({
                            signaturePlacement: {
                              ...DEFAULT_SIGNATURE_PLACEMENT,
                              ...placement,
                              [item.key]: e.target.checked,
                            },
                          })
                        }
                        className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                      />
                      <span>{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={handleSaveSignature}
                className="rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                Salva firma
              </button>
            </div>
          </div>

          {/* Notifiche desktop Windows/macOS & Badge */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                {notifEnabled ? (
                  <Bell className="mt-0.5 h-5 w-5 text-[#0F6CBD] dark:text-[#479EF5]" />
                ) : (
                  <BellOff className="mt-0.5 h-5 w-5 text-slate-400" />
                )}
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Notifiche desktop (Windows/macOS) & Badge contatore
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    {notifPerm === 'granted' && notifEnabled
                      ? 'Attive: ricevi avvisi nativi di Windows/macOS per Mail e Chat, suono in-app e contatore sull’icona.'
                      : isEmbeddedIframe()
                      ? 'Nel riquadro di anteprima i browser bloccano i popup OS di sistema (funzionano su zenomail.it o come App Desktop). Puoi comunque attivare avvisi in-app, suono e badge.'
                      : notifPerm === 'denied'
                      ? 'I popup OS risultano bloccati nelle impostazioni del browser per questo indirizzo; puoi comunque attivare avvisi in-app, suono e badge.'
                      : 'Abilita gli avvisi nativi per nuove email e nuovi messaggi Chat, suono discreto e badge.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {notifEnabled ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        playNotificationChime('mail');
                        sendDesktopNotification(
                          'Zeno — Notifica di prova',
                          'Gli avvisi di Zeno (Mail & Chat) sono attivi su questo computer.'
                        );
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Invia prova
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDesktopNotificationsEnabled(false);
                        setInAppAlertsEnabled(false);
                        setNotifEnabled(false);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Disattiva
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      const perm = await requestDesktopNotificationPermission();
                      setNotifPerm(perm);
                      setInAppAlertsEnabled(true);
                      setNotifEnabled(true);
                      playNotificationChime('mail');
                      if (perm === 'granted') {
                        setDesktopNotificationsEnabled(true);
                        sendDesktopNotification(
                          'Zeno — Notifiche attivate',
                          'Riceverai un avviso all’arrivo di nuovi messaggi Mail e Chat.'
                        );
                      }
                    }}
                    className="rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    Attiva avvisi
                  </button>
                )}
              </div>
            </div>

            {/* Selettore Suoni Notifiche (Email & Chat) */}
            <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Volume2 className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Suoneria notifiche (clicca per ascoltare e selezionare)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Suoni reali in formato .mp3 (diversi per Email e Google Chat) oppure carica un tuo .mp3 / .m4r da Zedge o Pixabay.
                    </p>
                  </div>
                </div>

                <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomSoundError(null);
                      setSoundTargetTab('mail');
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      soundTargetTab === 'mail'
                        ? 'bg-[#0F6CBD] text-white'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    Email & generali
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomSoundError(null);
                      setSoundTargetTab('chat');
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      soundTargetTab === 'chat'
                        ? 'bg-[#0F6CBD] text-white'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    Google Chat
                  </button>
                </div>
              </div>

              {soundTargetTab === 'chat' && (
                <div className="mt-2.5 flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                  <span className="text-xs text-slate-700 dark:text-slate-200">
                    Suono dedicato per nuova chat / nuovo messaggio Chat
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextChat: NotificationSoundId | 'same' =
                        preferences.chatNotificationSoundId === 'same'
                          ? preferences.notificationSoundId
                          : 'same';
                      setStoredNotificationSounds(preferences.notificationSoundId, nextChat);
                      onUpdatePreferences({ chatNotificationSoundId: nextChat });
                      previewNotificationSound(
                        nextChat === 'same' ? preferences.notificationSoundId : nextChat,
                        nextChat === 'same' ? 'mail' : 'chat'
                      );
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      preferences.chatNotificationSoundId === 'same'
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {preferences.chatNotificationSoundId === 'same'
                      ? 'Uguale alle Email (clicca per personalizzare)'
                      : 'Ripristina uguale alle Email'}
                  </button>
                </div>
              )}

              {/* Custom .mp3 / .m4r file uploader */}
              {(() => {
                const activeCustom = soundTargetTab === 'chat' ? customChatSound : customMailSound;
                const activeSelectedId =
                  soundTargetTab === 'chat'
                    ? preferences.chatNotificationSoundId === 'same'
                      ? preferences.notificationSoundId
                      : preferences.chatNotificationSoundId
                    : preferences.notificationSoundId;
                const isCustomActive = Boolean(activeCustom) && activeSelectedId === 'custom-file';

                return (
                  <div
                    className={`mt-2.5 rounded-lg border px-3 py-2 ${
                      isCustomActive
                        ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/30'
                        : 'border-dashed border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
                    }`}
                  >
                    <input
                      ref={customSoundInputRef}
                      type="file"
                      accept=".mp3,.m4r,.m4a,.wav,.ogg,audio/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setCustomSoundError(null);
                        try {
                          const parsed = await readAudioFileAsPlayableDataUrl(file);
                          setCustomNotificationSound(soundTargetTab, parsed);
                          if (soundTargetTab === 'chat') {
                            setCustomChatSound(parsed);
                            setStoredNotificationSounds(
                              preferences.notificationSoundId,
                              'custom-file'
                            );
                            onUpdatePreferences({ chatNotificationSoundId: 'custom-file' });
                          } else {
                            setCustomMailSound(parsed);
                            setStoredNotificationSounds(
                              'custom-file',
                              preferences.chatNotificationSoundId || 'same'
                            );
                            onUpdatePreferences({ notificationSoundId: 'custom-file' });
                          }
                          previewNotificationSound('custom-file', soundTargetTab);
                          onNotify?.(`Suoneria "${parsed.name}" attivata.`, 'success');
                        } catch (err) {
                          const msg =
                            err instanceof Error
                              ? err.message
                              : 'Impossibile caricare il file audio.';
                          setCustomSoundError(msg);
                        }
                      }}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {activeCustom
                            ? `File personalizzato (${soundTargetTab === 'chat' ? 'Chat' : 'Email'}): ${activeCustom.name}`
                            : `Carica un tuo file .mp3 o .m4r (${soundTargetTab === 'chat' ? 'Chat' : 'Email'})`}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          Supporta .mp3, .m4r, .m4a, .wav, .ogg (max 2,5 MB) da Zedge, Pixabay o dal PC.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {activeCustom && (
                          <>
                            <button
                              type="button"
                              onClick={() => previewNotificationSound('custom-file', soundTargetTab)}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-[#0F6CBD] hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                              title="Ascolta suoneria personalizzata"
                              aria-label="Ascolta suoneria personalizzata"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                            {!isCustomActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  previewNotificationSound('custom-file', soundTargetTab);
                                  if (soundTargetTab === 'chat') {
                                    setStoredNotificationSounds(
                                      preferences.notificationSoundId,
                                      'custom-file'
                                    );
                                    onUpdatePreferences({ chatNotificationSoundId: 'custom-file' });
                                  } else {
                                    setStoredNotificationSounds(
                                      'custom-file',
                                      preferences.chatNotificationSoundId || 'same'
                                    );
                                    onUpdatePreferences({ notificationSoundId: 'custom-file' });
                                  }
                                }}
                                className="rounded-md border border-[#0F6CBD]/40 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-[#479EF5]/40 dark:bg-slate-800 dark:text-[#479EF5]"
                              >
                                Usa
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setCustomNotificationSound(soundTargetTab, null);
                                if (soundTargetTab === 'chat') {
                                  setCustomChatSound(null);
                                  if (preferences.chatNotificationSoundId === 'custom-file') {
                                    onUpdatePreferences({ chatNotificationSoundId: 'same' });
                                  }
                                } else {
                                  setCustomMailSound(null);
                                  if (preferences.notificationSoundId === 'custom-file') {
                                    onUpdatePreferences({ notificationSoundId: 'zeno-chime' });
                                  }
                                }
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800"
                              title="Rimuovi file personalizzato"
                              aria-label="Rimuovi file personalizzato"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => customSoundInputRef.current?.click()}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <Upload className="h-3 w-3" />
                          {activeCustom ? 'Cambia file' : 'Carica .mp3 / .m4r'}
                        </button>
                      </div>
                    </div>
                    {customSoundError && (
                      <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                        {customSoundError}
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="zeno-scroll mt-2.5 grid max-h-60 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                {NOTIFICATION_SOUND_PRESETS.map((preset) => {
                  const selectedId =
                    soundTargetTab === 'chat'
                      ? preferences.chatNotificationSoundId === 'same'
                        ? preferences.notificationSoundId
                        : preferences.chatNotificationSoundId
                      : preferences.notificationSoundId;
                  const active = selectedId === preset.id;
                  return (
                    <div
                      key={preset.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        active
                          ? 'border-[#0F6CBD] bg-sky-50/80 dark:border-[#479EF5] dark:bg-sky-950/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          previewNotificationSound(preset.id, soundTargetTab);
                          if (soundTargetTab === 'chat') {
                            setStoredNotificationSounds(
                              preferences.notificationSoundId,
                              preset.id
                            );
                            onUpdatePreferences({ chatNotificationSoundId: preset.id });
                          } else {
                            setStoredNotificationSounds(
                              preset.id,
                              preferences.chatNotificationSoundId || 'same'
                            );
                            onUpdatePreferences({ notificationSoundId: preset.id });
                          }
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {preset.name}
                          </span>
                          {active && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                          )}
                        </div>
                        <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                          {preset.source} · {preset.description}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          previewNotificationSound(preset.id, soundTargetTab);
                        }}
                        title={`Ascolta anteprima: ${preset.name}`}
                        aria-label={`Ascolta ${preset.name}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-[#0F6CBD] hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5] dark:hover:bg-slate-700"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Risponditore automatico assenze, ferie e malattia */}
          <div
            ref={oooSectionRef}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CalendarOff className="mt-0.5 h-5 w-5 text-[#0F6CBD] dark:text-[#479EF5]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Risponditore automatico (Assenze, Ferie e Malattia)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Programma la risposta automatica su Gmail per i periodi di assenza. Quando attiva,
                    il tuo stato in Zeno Mail passa automaticamente a{' '}
                    <strong>Ferie</strong> o <strong>Malattia</strong>.
                  </p>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={oooEnabled}
                  disabled={oooLoading || !token}
                  onChange={(e) => setOooEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                />
                <span>{oooEnabled ? 'Attivo' : 'Disattivato'}</span>
              </label>
            </div>

            {oooLoading ? (
              <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                Caricamento impostazioni risponditore Gmail...
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {oooError && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                    {oooError}
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Motivo assenza (stato automatico Zeno)
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'ferie' as const, label: 'Ferie' },
                      { id: 'malattia' as const, label: 'Malattia' },
                      { id: 'other' as const, label: 'Altro (come Ferie)' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectAbsenceType(opt.id)}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                          oooAbsenceType === opt.id
                            ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Primo giorno di assenza
                    </label>
                    <input
                      type="date"
                      value={oooStartDate}
                      onChange={(e) => setOooStartDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Ultimo giorno (opzionale)
                      </label>
                      {oooEndDate && (
                        <button
                          type="button"
                          onClick={() => setOooEndDate('')}
                          className="text-[11px] font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                        >
                          Rimuovi fine
                        </button>
                      )}
                    </div>
                    <input
                      type="date"
                      value={oooEndDate}
                      min={oooStartDate || undefined}
                      onChange={(e) => setOooEndDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Oggetto risposta automatica
                  </label>
                  <input
                    type="text"
                    value={oooSubject}
                    onChange={(e) => setOooSubject(e.target.value)}
                    placeholder="Es. Fuori ufficio fino al..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Messaggio inviato automaticamente
                  </label>
                  <textarea
                    rows={4}
                    value={oooBodyText}
                    onChange={(e) => setOooBodyText(e.target.value)}
                    placeholder="Scrivi il messaggio automatico per chi ti scrive..."
                    className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs leading-relaxed text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={oooRestrictContacts}
                        onChange={(e) => setOooRestrictContacts(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                      />
                      Solo ai miei contatti
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={oooRestrictDomain}
                        onChange={(e) => setOooRestrictDomain(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                      />
                      Solo al mio dominio aziendale
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={!token || oooSaving}
                    onClick={() => void handleSaveVacationResponder()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {oooSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Salva risponditore
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* App Desktop PWA */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <Laptop className="mt-0.5 h-5 w-5 text-[#0F6CBD] dark:text-[#479EF5]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Applicazione Desktop (PWA)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    {isInstalled
                      ? 'Zeno è già in esecuzione come applicazione desktop installata.'
                      : isInstallable
                      ? 'Pronta per l’installazione su Windows, macOS o Linux con icona sul desktop.'
                      : 'In Chrome o Edge puoi installarla dal menu del browser ("Installa Zeno...") per aprirla come finestra autonoma.'}
                  </p>
                </div>
              </div>
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={install}
                  className="shrink-0 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                >
                  Installa ora
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
