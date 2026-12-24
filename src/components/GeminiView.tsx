import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Database,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Filter,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mail,
  MailPlus,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Play,
  Plus,
  Search,
  Send,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  askGeminiStudioGeneral,
  askZenoMailbox,
  GeminiStudioAttachment,
  GeminiStudioModel,
  transcribeVoiceWithGemini,
  ZENO_MODULE_LABELS,
  ZenoChatTurn,
  ZenoMailSource,
  ZenoProposedAction,
  ZenoSourceKind,
  ZenoWorkspaceModuleId,
  ZenoWorkspaceSource,
} from '../lib/geminiClient';
import {
  createEvent,
  createGoogleDocWithContent,
  createTask,
  DriveFile,
  listDriveFiles,
  listTaskLists,
  loadZenoNotesFromDrive,
  readDriveFileInApp,
  saveZenoNotesToDrive,
  WorkspaceContact,
  ZenoNote,
} from '../lib/workspaceApis';
import { ComposeInitialState } from './ComposeModal';

interface StudioMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  attachmentNames?: string[];
  sources?: ZenoMailSource[];
  workspaceSources?: ZenoWorkspaceSource[];
  consultedModules?: ZenoWorkspaceModuleId[];
  proposedAction?: ZenoProposedAction | null;
  actionStatus?: 'pending' | 'running' | 'done' | 'dismissed';
  viaVoice?: boolean;
}

interface StudioConversation {
  id: string;
  title: string;
  updatedAt: number;
  workspaceMode: boolean;
  model: GeminiStudioModel;
  messages: StudioMessage[];
  sessionSources: ZenoMailSource[];
}

interface GeminiViewProps {
  token: string;
  userName: string;
  userEmail: string;
  contacts: WorkspaceContact[];
  onOpenCompose: (initial: ComposeInitialState) => void;
  onOpenEmailThread: (threadId: string) => void;
  onNavigateModule: (mod: ZenoWorkspaceModuleId) => void;
  onWorkspaceMutated: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^#+\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/\s+/g, ' ')
    .trim();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Errore lettura file.'));
    reader.readAsDataURL(blob);
  });
}

function stripHtmlSimple(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderSourceIcon(kind: ZenoSourceKind) {
  const cls = 'h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]';
  switch (kind) {
    case 'mail':
      return <Mail className={cls} />;
    case 'calendar':
      return <Calendar className={cls} />;
    case 'tasks':
      return <CheckSquare className={cls} />;
    case 'contacts':
    case 'groups':
      return <Users className={cls} />;
    case 'drive':
      return <HardDrive className={cls} />;
    case 'sheets':
      return <FileSpreadsheet className={cls} />;
    case 'docs':
      return <FileText className={cls} />;
    case 'notes':
      return <StickyNote className={cls} />;
    case 'chat':
      return <MessageSquare className={cls} />;
    case 'rules':
      return <Filter className={cls} />;
    case 'gemini':
      return <Sparkles className={cls} />;
  }
}

interface PromptTemplate {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
  workspaceMode: boolean;
  submitImmediately: boolean;
  openDrivePicker?: boolean;
}

const STUDIO_TEMPLATES: PromptTemplate[] = [
  {
    id: 'briefing',
    title: 'Briefing esecutivo di oggi',
    subtitle: 'Impegni Calendar, attività in scadenza ed email prioritarie',
    prompt:
      'Fammi il briefing completo di oggi: prossimi impegni su Calendar, attività Tasks in scadenza ed email importanti da gestire.',
    workspaceMode: true,
    submitImmediately: true,
  },
  {
    id: 'email-draft',
    title: 'Scrivi un’email professionale',
    subtitle: 'Bozza pronta da inviare con oggetto e tono aziendale',
    prompt:
      'Scrivi una email professionale e cortese per [destinatario] con oggetto riguardante [argomento]: ',
    workspaceMode: false,
    submitImmediately: false,
  },
  {
    id: 'agenda-meeting',
    title: 'Ordine del giorno riunione',
    subtitle: 'Struttura chiara con obiettivi, tempi e punti decisionali',
    prompt:
      'Preparami un ordine del giorno strutturato per una riunione aziendale di 45 minuti su: ',
    workspaceMode: false,
    submitImmediately: false,
  },
  {
    id: 'drive-analyze',
    title: 'Analizza documento da Drive',
    subtitle: 'Allega un Google Doc, Foglio o file e chiedi sintesi o revisione',
    prompt:
      'Analizza il documento allegato, riassumi i punti chiave ed evidenzia eventuali azioni o criticità.',
    workspaceMode: true,
    submitImmediately: false,
    openDrivePicker: true,
  },
  {
    id: 'translate',
    title: 'Traduzione aziendale multilingua',
    subtitle: 'Traduci comunicazioni in inglese, tedesco, francese o spagnolo',
    prompt:
      'Traduci in inglese aziendale naturale e professionale il seguente testo mantenendo invariato il significato:\n\n',
    workspaceMode: false,
    submitImmediately: false,
  },
  {
    id: 'sheets-formula',
    title: 'Formula Google Fogli',
    subtitle: 'Crea formule CERCA.VERT, SOMMA.PIÙ.SE, QUERY o filtri',
    prompt:
      'Scrivimi la formula esatta per Google Fogli (con spiegazione breve) per ottenere questo risultato: ',
    workspaceMode: false,
    submitImmediately: false,
  },
];

function getStorageKey(userEmail: string): string {
  const safe = (userEmail || 'default').trim().toLowerCase() || 'default';
  return `zeno_gemini_studio_conversations_v1_${safe}`;
}

function createEmptyConversation(): StudioConversation {
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'Nuova conversazione',
    updatedAt: Date.now(),
    workspaceMode: true,
    model: 'gemini-4-hydrogen',
    messages: [],
    sessionSources: [],
  };
}

export const GeminiView: React.FC<GeminiViewProps> = ({
  token,
  userName,
  userEmail,
  contacts,
  onOpenCompose,
  onOpenEmailThread,
  onNavigateModule,
  onWorkspaceMutated,
  onAuthExpired,
  onNotify,
}) => {
  const storageKey = useMemo(() => getStorageKey(userEmail), [userEmail]);

  const [conversations, setConversations] = useState<StudioConversation[]>(() => {
    try {
      const raw = localStorage.getItem(getStorageKey(userEmail));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as StudioConversation[];
        }
      }
    } catch {
      // ignore
    }
    return [createEmptyConversation()];
  });

  const [activeConvId, setActiveConvId] = useState<string>(() => conversations[0]?.id || '');

  // Reload if signed-in email changes
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setConversations(parsed as StudioConversation[]);
          setActiveConvId(parsed[0].id);
          return;
        }
      }
    } catch {
      // ignore
    }
    const fresh = createEmptyConversation();
    setConversations([fresh]);
    setActiveConvId(fresh.id);
  }, [storageKey]);

  // Persist conversations cleanly
  useEffect(() => {
    try {
      const trimmed = conversations
        .slice(0, 20)
        .map((c) => ({
          ...c,
          messages: c.messages.slice(-40),
          sessionSources: c.sessionSources.slice(0, 8),
        }));
      localStorage.setItem(storageKey, JSON.stringify(trimmed));
    } catch {
      // ignore storage quota errors
    }
  }, [conversations, storageKey]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || conversations[0],
    [conversations, activeConvId]
  );

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<GeminiStudioAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [phaseLabel, setPhaseLabel] = useState('Zeno tools sta elaborando...');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingDocMsgId, setSavingDocMsgId] = useState<string | null>(null);
  const [savingNoteMsgId, setSavingNoteMsgId] = useState<string | null>(null);

  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [attachingDriveId, setAttachingDriveId] = useState<string | null>(null);

  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [listeningMode, setListeningMode] = useState<
    'idle' | 'speech' | 'recording' | 'transcribing'
  >('idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  const listScrollRef = useRef<HTMLDivElement>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const drivePopoverRef = useRef<HTMLDivElement>(null);
  const activeConvRef = useRef<StudioConversation>(activeConv);
  activeConvRef.current = activeConv;

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const transcriptAccumRef = useRef('');

  useEffect(() => {
    const el = listScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [activeConv?.messages.length, loading, liveTranscript]);

  useEffect(() => {
    if (!drivePickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (drivePopoverRef.current && !drivePopoverRef.current.contains(e.target as Node)) {
        setDrivePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [drivePickerOpen]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  const speakText = useCallback((text: string, msgId: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const cleaned = cleanTextForSpeech(text);
    if (!cleaned) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = 'it-IT';
    utterance.rate = 1.03;
    const voices = window.speechSynthesis.getVoices();
    const itVoice =
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith('it') &&
          /google|alice|federica|luca|elsa/i.test(v.name)
      ) || voices.find((v) => v.lang.toLowerCase().startsWith('it'));
    if (itVoice) utterance.voice = itVoice;

    setSpeakingMsgId(msgId);
    utterance.onend = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
    utterance.onerror = () => setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
    window.speechSynthesis.speak(utterance);
  }, []);

  useEffect(() => {
    return () => {
      stopSpeaking();
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [stopSpeaking]);

  const updateActiveConversation = useCallback(
    (updater: (conv: StudioConversation) => StudioConversation) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvRef.current.id ? updater(c) : c))
      );
    },
    []
  );

  const handleNewConversation = () => {
    stopSpeaking();
    const emptyExisting = conversations.find((c) => c.messages.length === 0);
    if (emptyExisting) {
      setActiveConvId(emptyExisting.id);
    } else {
      const fresh = createEmptyConversation();
      setConversations((prev) => [fresh, ...prev].slice(0, 20));
      setActiveConvId(fresh.id);
    }
    setAttachments([]);
    setInput('');
    textareaRef.current?.focus();
  };

  const handleDeleteConversation = (convId: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== convId);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation();
        setActiveConvId(fresh.id);
        return [fresh];
      }
      if (activeConvId === convId) {
        setActiveConvId(remaining[0].id);
      }
      return remaining;
    });
  };

  const loadDrivePickerFiles = useCallback(
    async (query = '') => {
      setLoadingDrive(true);
      try {
        const res = await listDriveFiles(token, query, 'all');
        setDriveFiles(
          res.files.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder')
        );
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile leggere i file da Google Drive.', 'error');
      } finally {
        setLoadingDrive(false);
      }
    },
    [token, onAuthExpired, onNotify]
  );

  const handleAttachDriveFile = async (file: DriveFile) => {
    setAttachingDriveId(file.id);
    try {
      const content = await readDriveFileInApp(token, file);
      if (content.textContent) {
        const cleanText =
          content.kind === 'html' ? stripHtmlSimple(content.textContent) : content.textContent;
        setAttachments((prev) => [
          ...prev.slice(0, 3),
          {
            id: `drv-${file.id}-${Date.now()}`,
            name: file.name,
            mimeType: file.mimeType,
            textContent: cleanText.slice(0, 12000),
            source: 'drive',
          },
        ]);
        setDrivePickerOpen(false);
        onNotify(`"${file.name}" allegato al contesto Zeno tools.`, 'success');
      } else if (content.kind === 'image' && content.blob) {
        const b64 = await blobToBase64(content.blob);
        setAttachments((prev) => [
          ...prev.slice(0, 3),
          {
            id: `drv-${file.id}-${Date.now()}`,
            name: file.name,
            mimeType: file.mimeType || 'image/png',
            base64Data: b64,
            source: 'drive',
          },
        ]);
        setDrivePickerOpen(false);
        onNotify(`Immagine "${file.name}" allegata a Zeno tools.`, 'success');
      } else {
        onNotify(
          `"${file.name}" è un file binario non testuale. Puoi comunque chiedere a Zeno tools informazioni su questo file per nome in modalità Workspace.`,
          'error'
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Lettura file Drive non riuscita.', 'error');
    } finally {
      setAttachingDriveId(null);
    }
  };

  const handleLocalFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).slice(0, 4);
    for (const file of arr) {
      if (file.size > 6 * 1024 * 1024) {
        onNotify(`"${file.name}" supera il limite di 6 MB per l'analisi rapida.`, 'error');
        continue;
      }
      if (file.type.startsWith('image/')) {
        const b64 = await blobToBase64(file);
        setAttachments((prev) => [
          ...prev.slice(0, 3),
          {
            id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type,
            base64Data: b64,
            sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
            source: 'local',
          },
        ]);
      } else if (
        file.type.startsWith('text/') ||
        file.type === 'application/json' ||
        /\.(txt|md|csv|json|log|xml|html|htm|ts|tsx|js|py|sql)$/i.test(file.name)
      ) {
        const rawText = await file.text();
        const textContent = /\.(html|htm)$/i.test(file.name)
          ? stripHtmlSimple(rawText)
          : rawText;
        setAttachments((prev) => [
          ...prev.slice(0, 3),
          {
            id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            textContent: textContent.slice(0, 12000),
            sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
            source: 'local',
          },
        ]);
      } else {
        onNotify(
          `Formato "${file.name}" non supportato direttamente: allega immagini (PNG/JPG/WebP) oppure file testuali, CSV, HTML o documenti da Drive.`,
          'error'
        );
      }
    }
  };

  const sendPrompt = useCallback(
    async (
      promptText: string,
      opts?: { viaVoice?: boolean; forceWorkspaceMode?: boolean }
    ) => {
      const trimmed = promptText.trim();
      if (!trimmed || loading) return;

      stopSpeaking();
      const conv = activeConvRef.current;
      const useWorkspace =
        opts?.forceWorkspaceMode !== undefined ? opts.forceWorkspaceMode : conv.workspaceMode;
      const attachedNow = [...attachments];

      const userMsg: StudioMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed,
        createdAt: Date.now(),
        attachmentNames: attachedNow.map((a) => a.name),
        viaVoice: opts?.viaVoice,
      };

      const historySnapshot: ZenoChatTurn[] = conv.messages
        .filter((m) => !m.text.startsWith('Ops, '))
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text }));

      const nextTitle =
        conv.messages.length === 0
          ? trimmed.slice(0, 48) + (trimmed.length > 48 ? '…' : '')
          : conv.title;

      updateActiveConversation((c) => ({
        ...c,
        title: nextTitle,
        updatedAt: Date.now(),
        workspaceMode: useWorkspace,
        messages: [...c.messages, userMsg],
      }));

      setInput('');
      setAttachments([]);
      setLiveTranscript('');
      setLoading(true);
      setPhaseLabel(
        useWorkspace
          ? 'Analizzo e consulto Zeno Workspace...'
          : 'Zeno tools sta preparando la risposta...'
      );

      try {
        if (useWorkspace) {
          const result = await askZenoMailbox(token, {
            userQuestion: trimmed,
            history: historySnapshot,
            sessionSources: conv.sessionSources,
            openMailContext: null,
            includeOpenMailContext: false,
            userName,
            userEmail,
            activeModuleLabel: 'Zeno tools',
            contacts,
            model: conv.model,
            attachments: attachedNow,
            onPhaseChange: (p) => setPhaseLabel(p),
          });

          const replyId = `a-${Date.now()}`;
          const replyText = result.replyText || 'Ecco fatto! Dimmi se vuoi approfondire.';
          const assistantMsg: StudioMessage = {
            id: replyId,
            role: 'assistant',
            text: replyText,
            createdAt: Date.now(),
            sources: result.citedSources,
            workspaceSources: result.workspaceSources,
            consultedModules: result.consultedModules,
            proposedAction: result.proposedAction,
            actionStatus: result.proposedAction ? 'pending' : undefined,
          };

          updateActiveConversation((c) => ({
            ...c,
            updatedAt: Date.now(),
            sessionSources: result.updatedSessionSources,
            messages: [...c.messages, assistantMsg],
          }));

          if (autoSpeakReplies && opts?.viaVoice) {
            speakText(replyText, replyId);
          }
        } else {
          const result = await askGeminiStudioGeneral({
            userQuestion: trimmed,
            history: historySnapshot,
            model: conv.model,
            attachments: attachedNow,
            userName,
          });

          const replyId = `a-${Date.now()}`;
          const replyText = result.replyText || 'Eccomi! Dimmi pure altro se ti serve.';
          const assistantMsg: StudioMessage = {
            id: replyId,
            role: 'assistant',
            text: replyText,
            createdAt: Date.now(),
          };

          updateActiveConversation((c) => ({
            ...c,
            updatedAt: Date.now(),
            messages: [...c.messages, assistantMsg],
          }));

          if (autoSpeakReplies && opts?.viaVoice) {
            speakText(replyText, replyId);
          }
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          return;
        }
        const msg = err instanceof Error ? err.message : 'Errore richiesta Zeno tools.';
        onNotify(msg, 'error');
        updateActiveConversation((c) => ({
          ...c,
          messages: [
            ...c.messages,
            {
              id: `e-${Date.now()}`,
              role: 'assistant',
              text: `Ops, non sono riuscito a completare la richiesta: ${msg}`,
              createdAt: Date.now(),
            },
          ],
        }));
      } finally {
        setLoading(false);
      }
    },
    [
      loading,
      stopSpeaking,
      attachments,
      updateActiveConversation,
      token,
      userName,
      userEmail,
      contacts,
      autoSpeakReplies,
      speakText,
      onAuthExpired,
      onNotify,
    ]
  );

  const sendPromptRef = useRef(sendPrompt);
  sendPromptRef.current = sendPrompt;

  const handleExecuteProposedAction = async (msgId: string, action: ZenoProposedAction) => {
    updateActiveConversation((c) => ({
      ...c,
      messages: c.messages.map((m) =>
        m.id === msgId ? { ...m, actionStatus: 'running' } : m
      ),
    }));

    try {
      if (action.type === 'create_event') {
        await createEvent(token, 'primary', {
          summary: action.summary,
          startDateTime: action.startDateTime,
          endDateTime: action.endDateTime,
          location: action.location,
          attendees: action.attendees,
          description: action.description,
          addMeetLink: action.addMeetLink,
        });
        onNotify('Evento creato su Google Calendar.', 'success');
        onWorkspaceMutated();
      } else if (action.type === 'create_task') {
        const lists = await listTaskLists(token);
        await createTask(token, lists[0]?.id || '@default', {
          title: action.title,
          due: action.due,
          notes: action.notes,
        });
        onNotify('Attività creata su Google Tasks.', 'success');
        onWorkspaceMutated();
      } else if (action.type === 'compose_email') {
        onOpenCompose({
          mode: 'new',
          to: action.to,
          subject: action.subject,
          initialBodyText: action.bodyText,
        });
      }

      updateActiveConversation((c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === msgId ? { ...m, actionStatus: 'done' } : m
        ),
      }));
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        return;
      }
      onNotify(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
      updateActiveConversation((c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === msgId ? { ...m, actionStatus: 'pending' } : m
        ),
      }));
    }
  };

  const handleDismissProposedAction = (msgId: string) => {
    updateActiveConversation((c) => ({
      ...c,
      messages: c.messages.map((m) =>
        m.id === msgId ? { ...m, actionStatus: 'dismissed' } : m
      ),
    }));
  };

  const handleSaveAsGoogleDoc = async (msgId: string, text: string) => {
    if (savingDocMsgId) return;
    setSavingDocMsgId(msgId);
    try {
      const firstLine =
        text
          .split('\n')
          .map((l) => l.replace(/^#+\s*/, '').replace(/\*/g, '').trim())
          .find(Boolean) || 'Documento Zeno tools';
      const title = `Zeno tools - ${firstLine.slice(0, 48)}`;
      await createGoogleDocWithContent(token, title, text);
      onWorkspaceMutated();
      onNotify(`Creato Google Doc "${title}" in Docs.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile creare Google Doc.', 'error');
    } finally {
      setSavingDocMsgId(null);
    }
  };

  const handleSaveAsNote = async (msgId: string, text: string) => {
    if (savingNoteMsgId) return;
    setSavingNoteMsgId(msgId);
    try {
      const { fileId, notes } = await loadZenoNotesFromDrive(token);
      const firstLine =
        text
          .split('\n')
          .map((l) => l.replace(/^#+\s*/, '').replace(/\*/g, '').trim())
          .find(Boolean) || 'Appunto Zeno tools';
      const newNote: ZenoNote = {
        id: `note-${Date.now()}`,
        title: firstLine.slice(0, 60),
        content: text,
        color: 'sky',
        pinned: false,
        updatedAt: Date.now(),
      };
      await saveZenoNotesToDrive(token, [newNote, ...notes], fileId);
      onWorkspaceMutated();
      onNotify('Risposta salvata in Zeno Note.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile salvare la nota.', 'error');
    } finally {
      setSavingNoteMsgId(null);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onNotify('Copia negli appunti non riuscita.', 'error');
    }
  };

  const startMediaRecorderFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('Microfono non supportato su questo browser.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        audioChunksRef.current = [];
        if (blob.size < 300) {
          setListeningMode('idle');
          return;
        }
        setListeningMode('transcribing');
        try {
          const b64 = await blobToBase64(blob);
          const transcript = (
            await transcribeVoiceWithGemini(b64, blob.type || 'audio/webm')
          ).trim();
          setListeningMode('idle');
          if (transcript) {
            void sendPromptRef.current(transcript, { viaVoice: true });
          } else {
            onNotify('Nessuna frase riconosciuta, riprova.', 'error');
          }
        } catch (err) {
          setListeningMode('idle');
          onNotify(err instanceof Error ? err.message : 'Trascrizione vocale fallita.', 'error');
        }
      };

      recorder.start();
      setListeningMode('recording');
    } catch {
      setListeningMode('idle');
      onNotify('Consenti l’accesso al microfono nel browser per parlare con Zeno tools.', 'error');
    }
  };

  const handleToggleVoiceInput = () => {
    if (loading || listeningMode === 'transcribing') return;
    stopSpeaking();

    if (listeningMode === 'speech') {
      try {
        recognitionRef.current?.stop();
      } catch {
        setListeningMode('idle');
      }
      return;
    }
    if (listeningMode === 'recording') {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      void startMediaRecorderFallback();
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'it-IT';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      transcriptAccumRef.current = '';
      setLiveTranscript('');

      rec.onresult = (event) => {
        let finalText = '';
        let interimText = '';
        for (let i = 0; i < event.results.length; i++) {
          const part = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalText += part + ' ';
          else interimText += part;
        }
        const combined = `${finalText}${interimText}`.trim();
        transcriptAccumRef.current = combined;
        setLiveTranscript(combined);
      };

      rec.onerror = (ev) => {
        const errCode = ev.error || '';
        recognitionRef.current = null;
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setListeningMode('idle');
          setLiveTranscript('');
          onNotify('Permesso microfono negato nel browser.', 'error');
          return;
        }
        if (errCode === 'no-speech' || errCode === 'aborted') {
          setListeningMode('idle');
          setLiveTranscript('');
          return;
        }
        setListeningMode('idle');
        setLiveTranscript('');
        void startMediaRecorderFallback();
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setListeningMode('idle');
        const spoken = transcriptAccumRef.current.trim();
        transcriptAccumRef.current = '';
        setLiveTranscript('');
        if (spoken) {
          void sendPromptRef.current(spoken, { viaVoice: true });
        }
      };

      recognitionRef.current = rec;
      rec.start();
      setListeningMode('speech');
    } catch {
      void startMediaRecorderFallback();
    }
  };

  const applyTemplate = (tpl: PromptTemplate) => {
    updateActiveConversation((c) => ({ ...c, workspaceMode: tpl.workspaceMode }));
    if (tpl.openDrivePicker) {
      setInput(tpl.prompt);
      setDrivePickerOpen(true);
      if (driveFiles.length === 0) void loadDrivePickerFiles('');
      return;
    }
    if (tpl.submitImmediately) {
      void sendPrompt(tpl.prompt, { forceWorkspaceMode: tpl.workspaceMode });
    } else {
      setInput(tpl.prompt);
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const firstName = userName ? userName.trim().split(/\s+/)[0] : '';

  return (
    <div className="flex h-full min-h-0 bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Left Sidebar: Conversations & Business Starter Templates */}
      <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:flex">
        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <button
            type="button"
            onClick={handleNewConversation}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Nuova chat Zeno tools
          </button>
        </div>

        <div className="zeno-scroll flex-1 space-y-5 overflow-y-auto p-4">
          {/* Prompt Templates */}
          <div>
            <p className="mb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Strumenti Workspace
            </p>
            <div className="space-y-1.5">
              {STUDIO_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/40 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-[#479EF5]"
                >
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {tpl.title}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {tpl.subtitle}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* Saved Conversations */}
          <div>
            <p className="mb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Conversazioni recenti
            </p>
            <div className="space-y-1">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-colors ${
                      isActive
                        ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/40'
                        : 'border-transparent hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        stopSpeaking();
                        setActiveConvId(conv.id);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p
                        className={`truncate text-xs font-medium ${
                          isActive
                            ? 'text-[#0F6CBD] dark:text-[#479EF5]'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-slate-400 tabular-nums">
                        {conv.messages.length} mess. ·{' '}
                        {new Date(conv.updatedAt).toLocaleDateString('it-IT', {
                          day: '2-digit',
                          month: 'short',
                        })}
                      </p>
                    </button>
                    {conversations.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteConversation(conv.id)}
                        className="rounded p-1 text-slate-400 opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100 dark:hover:text-red-400"
                        title="Elimina conversazione"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Studio Area */}
      <div
        className="relative flex min-w-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            if (!isDragOver) setIsDragOver(true);
          }
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          setIsDragOver(false);
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            void handleLocalFiles(e.dataTransfer.files);
          }
        }}
      >
        {isDragOver && (
          <div className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#0F6CBD] bg-sky-50/90 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-slate-900/90 dark:text-[#479EF5]">
            <Paperclip className="h-7 w-7" />
            <p className="mt-2 font-display text-sm font-bold">
              Rilascia immagini o file testuali per analizzarli con Zeno tools
            </p>
          </div>
        )}

        {/* Top Studio Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD] text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
                Zeno tools
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                Assistente AI Business Starter · {userEmail || 'Workspace'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Mobile New Chat */}
            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 md:hidden whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Nuova
            </button>

            {/* Workspace Data Connection Toggle */}
            <button
              type="button"
              onClick={() =>
                updateActiveConversation((c) => ({
                  ...c,
                  workspaceMode: !c.workspaceMode,
                }))
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeConv.workspaceMode
                  ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
              title={
                activeConv.workspaceMode
                  ? 'Attivo: Zeno tools può leggere Posta, Calendar, Drive, Docs, Fogli, Attività, Contatti e Chat'
                  : 'Disattivato: chat AI generale veloce senza consultare i dati Workspace'
              }
            >
              <Database className="h-3.5 w-3.5" />
              <span>{activeConv.workspaceMode ? 'Dati Workspace: ON' : 'Chat libera'}</span>
            </button>

            {/* Model Switcher (Free/Included Business Starter tier models) */}
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() =>
                  updateActiveConversation((c) => ({ ...c, model: 'gemini-4-hydrogen' }))
                }
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeConv.model === 'gemini-4-hydrogen'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
                title="Modello principale completo ed equilibrato"
              >
                <Sparkles className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
                Gemini 4 Flash
              </button>
              <button
                type="button"
                onClick={() =>
                  updateActiveConversation((c) => ({ ...c, model: 'gemini-3.1-flash-lite' }))
                }
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeConv.model === 'gemini-3.1-flash-lite'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                }`}
                title="Modello ultra rapido per bozze e risposte immediate"
              >
                <Zap className="h-3 w-3 text-amber-500" />
                Flash Lite
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (autoSpeakReplies) stopSpeaking();
                setAutoSpeakReplies((v) => !v);
              }}
              className={`rounded-lg border p-1.5 transition-colors ${
                autoSpeakReplies
                  ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
              title={
                autoSpeakReplies
                  ? 'Lettura vocale automatica attiva per risposte da microfono'
                  : 'Attiva lettura vocale automatica per risposte da microfono'
              }
            >
              {autoSpeakReplies ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Message Stream / Welcome View */}
        <div ref={listScrollRef} className="zeno-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-4xl space-y-5">
            {activeConv.messages.length === 0 ? (
              <div className="space-y-6 py-4">
                <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                  <p className="text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                    Google Workspace Business Starter
                  </p>
                  <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">
                    {firstName ? `Ciao ${firstName}, cosa prepariamo oggi?` : 'Cosa prepariamo oggi?'}
                  </h1>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    Qui hai tutto lo spazio di Zeno tools integrato nel tuo ambiente di lavoro: analizza
                    email, agenda Calendar, documenti Drive, Docs e Fogli, allega immagini o file e
                    trasforma ogni risposta in una mail, una nota o un nuovo Google Doc.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {STUDIO_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl)}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/30 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-[#479EF5]"
                    >
                      <div>
                        <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          {tpl.title}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {tpl.subtitle}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between text-[11px] font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                        <span>{tpl.workspaceMode ? 'Usa dati Workspace' : 'Studio AI rapido'}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeConv.messages.map((m) => {
                const cardsToDisplay: ZenoWorkspaceSource[] =
                  m.workspaceSources && m.workspaceSources.length > 0
                    ? m.workspaceSources
                    : (m.sources || []).map((s) => ({
                        id: `mail-${s.threadId}`,
                        kind: 'mail' as const,
                        title: s.subject,
                        subtitle: `${s.from} · ${s.dateLabel.split(',')[0]}`,
                        threadId: s.threadId,
                      }));

                return (
                  <div
                    key={m.id}
                    className={`rounded-xl px-5 py-4 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'ml-auto max-w-2xl bg-[#0F6CBD] text-white'
                        : 'border border-slate-200 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    {m.role === 'user' && m.viaVoice && (
                      <div className="mb-1 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-100">
                        <Mic className="h-3 w-3" />
                        Dettato a voce
                      </div>
                    )}

                    {m.role === 'user' && m.attachmentNames && m.attachmentNames.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5 text-[11px] text-sky-100">
                        {m.attachmentNames.map((name, idx) => (
                          <span
                            key={`${name}-${idx}`}
                            className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 font-medium"
                          >
                            <Paperclip className="h-3 w-3" />
                            {name}
                          </span>
                        ))}
                      </div>
                    )}

                    {m.role === 'assistant' &&
                      m.consultedModules &&
                      m.consultedModules.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-medium">Consultato:</span>
                          {m.consultedModules.map((mod) => (
                            <button
                              key={mod}
                              type="button"
                              onClick={() => onNavigateModule(mod)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-[#0F6CBD] hover:text-[#0F6CBD] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              {renderSourceIcon(mod)}
                              <span>{ZENO_MODULE_LABELS[mod]}</span>
                            </button>
                          ))}
                        </div>
                      )}

                    <div className="whitespace-pre-wrap">{m.text}</div>

                    {/* Action Confirmation Card */}
                    {m.role === 'assistant' &&
                      m.proposedAction &&
                      m.actionStatus !== 'dismissed' && (
                        <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/80 p-3 dark:border-sky-900/60 dark:bg-sky-950/40">
                          <div className="flex items-start gap-2.5">
                            {m.proposedAction.type === 'create_event' ? (
                              <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                            ) : m.proposedAction.type === 'create_task' ? (
                              <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                            ) : (
                              <MailPlus className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-900 dark:text-white">
                                {m.proposedAction.label}
                              </p>
                              {m.proposedAction.type === 'create_event' && (
                                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                  {new Date(m.proposedAction.startDateTime).toLocaleString(
                                    'it-IT',
                                    {
                                      day: '2-digit',
                                      month: 'short',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    }
                                  )}
                                  {m.proposedAction.location ? ` · ${m.proposedAction.location}` : ''}
                                  {m.proposedAction.addMeetLink ? ' · Con Google Meet' : ''}
                                </p>
                              )}
                              {m.proposedAction.type === 'create_task' && (
                                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                  {m.proposedAction.due
                                    ? `Scadenza: ${m.proposedAction.due}`
                                    : 'Senza scadenza fissata'}
                                  {m.proposedAction.notes ? ` · ${m.proposedAction.notes}` : ''}
                                </p>
                              )}
                              {m.proposedAction.type === 'compose_email' && (
                                <p className="mt-0.5 truncate text-xs text-slate-600 dark:text-slate-300">
                                  {m.proposedAction.to ? `A: ${m.proposedAction.to} · ` : ''}
                                  {m.proposedAction.subject || '(Senza oggetto)'}
                                </p>
                              )}
                            </div>
                          </div>

                          {m.actionStatus === 'done' ? (
                            <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-4 w-4" />
                              Eseguito in Workspace
                            </div>
                          ) : (
                            <div className="mt-2.5 flex items-center gap-2">
                              <button
                                type="button"
                                disabled={m.actionStatus === 'running'}
                                onClick={() =>
                                  void handleExecuteProposedAction(m.id, m.proposedAction!)
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                              >
                                {m.actionStatus === 'running' ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                Conferma ed esegui
                              </button>
                              <button
                                type="button"
                                disabled={m.actionStatus === 'running'}
                                onClick={() => handleDismissProposedAction(m.id)}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              >
                                Ignora
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Workspace Sources Grid */}
                    {m.role === 'assistant' && cardsToDisplay.length > 0 && (
                      <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <p className="mb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Fonti collegate
                        </p>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {cardsToDisplay.map((src) => (
                            <button
                              key={src.id}
                              type="button"
                              onClick={() => {
                                if (src.kind === 'mail' && src.threadId) {
                                  onOpenEmailThread(src.threadId);
                                } else {
                                  onNavigateModule(src.kind);
                                }
                              }}
                              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-left text-xs transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-[#479EF5]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                {renderSourceIcon(src.kind)}
                                <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {src.title}
                                </span>
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-slate-400">
                                <span className="max-w-[90px] truncate">{src.subtitle}</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Export & Workspace Action Bar */}
                    {m.role === 'assistant' && !m.text.startsWith('Ops, ') && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => {
                            if (speakingMsgId === m.id) stopSpeaking();
                            else speakText(m.text, m.id);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                            speakingMsgId === m.id
                              ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {speakingMsgId === m.id ? (
                            <>
                              <Square className="h-3 w-3 fill-current" />
                              Ferma
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3.5 w-3.5" />
                              Ascolta
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy(m.id, m.text)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap"
                        >
                          {copiedId === m.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              Copiato
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copia
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCompose({
                              mode: 'new',
                              to: '',
                              subject: '',
                              initialBodyText: m.text,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5] whitespace-nowrap"
                        >
                          <MailPlus className="h-3.5 w-3.5" />
                          Invia come email
                        </button>
                        <button
                          type="button"
                          disabled={savingDocMsgId === m.id}
                          onClick={() => void handleSaveAsGoogleDoc(m.id, m.text)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                        >
                          {savingDocMsgId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FilePlus2 className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                          )}
                          Salva in Docs
                        </button>
                        <button
                          type="button"
                          disabled={savingNoteMsgId === m.id}
                          onClick={() => void handleSaveAsNote(m.id, m.text)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                        >
                          {savingNoteMsgId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <StickyNote className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          )}
                          Salva in Note
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {loading && (
              <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
                <span>{phaseLabel}</span>
              </div>
            )}

            <div ref={listEndRef} />
          </div>
        </div>

        {/* Live Voice Banner */}
        {listeningMode !== 'idle' && (
          <div className="border-t border-sky-200 bg-sky-50 px-5 py-2 text-xs dark:border-sky-900/60 dark:bg-sky-950/40">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                <Mic className="h-3.5 w-3.5" />
                {listeningMode === 'speech'
                  ? 'Ti ascolto... parla pure'
                  : listeningMode === 'recording'
                  ? 'Registrazione vocale... premi il microfono per inviare'
                  : 'Trascrivo la tua voce...'}
              </span>
              {liveTranscript && (
                <span className="truncate italic text-slate-700 dark:text-slate-200">
                  “{liveTranscript}”
                </span>
              )}
            </div>
          </div>
        )}

        {/* Composer Area */}
        <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:px-8">
          <div className="relative mx-auto max-w-4xl">
            {/* Drive Context Picker Popover */}
            {drivePickerOpen && (
              <div
                ref={drivePopoverRef}
                className="absolute bottom-full left-0 z-30 mb-2 w-96 max-w-[92vw] rounded-xl border border-slate-200 bg-white p-3 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <HardDrive className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Allega da Google Drive, Docs o Fogli
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrivePickerOpen(false)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mb-2 flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={driveQuery}
                      onChange={(e) => setDriveQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void loadDrivePickerFiles(driveQuery);
                        }
                      }}
                      placeholder="Cerca file per nome..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDrivePickerFiles(driveQuery)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Cerca
                  </button>
                </div>

                <div className="zeno-scroll max-h-56 space-y-1 overflow-y-auto">
                  {loadingDrive ? (
                    <div className="flex items-center justify-center py-6 text-xs text-slate-400">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Caricamento Drive...
                    </div>
                  ) : driveFiles.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      Nessun file trovato su Google Drive.
                    </p>
                  ) : (
                    driveFiles.slice(0, 20).map((df) => (
                      <button
                        key={df.id}
                        type="button"
                        disabled={attachingDriveId === df.id}
                        onClick={() => void handleAttachDriveFile(df)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {df.mimeType === 'application/vnd.google-apps.spreadsheet' ? (
                            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          ) : df.mimeType === 'application/vnd.google-apps.document' ? (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD]" />
                          ) : (
                            <HardDrive className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                            {df.name}
                          </span>
                        </span>
                        {attachingDriveId === df.id && (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F6CBD]" />
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Pending Attachments Strip */}
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {att.mimeType.startsWith('image/') ? (
                      <ImageIcon className="h-3.5 w-3.5 text-[#0F6CBD]" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-[#0F6CBD]" />
                    )}
                    <span className="max-w-[180px] truncate font-medium">{att.name}</span>
                    {att.sizeLabel && (
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {att.sizeLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                      }
                      className="rounded p-0.5 text-slate-400 hover:text-red-600"
                      title="Rimuovi allegato"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendPrompt(input);
              }}
              className="flex items-end gap-2"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,text/*,.csv,.json,.md,.html,.htm,.log"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleLocalFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                title="Allega immagine o file di testo/CSV dal computer"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !drivePickerOpen;
                  setDrivePickerOpen(next);
                  if (next && driveFiles.length === 0) void loadDrivePickerFiles('');
                }}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  drivePickerOpen
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-white text-[#0F6CBD] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]'
                }`}
                title="Allega un documento Google Docs, Foglio o file da Drive"
              >
                <HardDrive className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={loading || listeningMode === 'transcribing'}
                onClick={handleToggleVoiceInput}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-40 ${
                  listeningMode === 'speech' || listeningMode === 'recording'
                    ? 'animate-pulse border-red-500 bg-red-600 text-white hover:bg-red-700'
                    : 'border-slate-200 bg-white text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]'
                }`}
                title={
                  listeningMode === 'speech' || listeningMode === 'recording'
                    ? 'Ferma e invia domanda vocale'
                    : 'Detta richiesta a voce'
                }
              >
                {listeningMode === 'speech' || listeningMode === 'recording' ? (
                  <MicOff className="h-4 w-4" />
                ) : listeningMode === 'transcribing' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <textarea
                ref={textareaRef}
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendPrompt(input);
                  }
                }}
                placeholder={
                  activeConv.workspaceMode
                    ? 'Chiedi a Zeno tools su email, calendario, documenti Drive, attività o allega un file...'
                    : 'Chiedi a Zeno tools di scrivere, tradurre, riassumere o generare formule...'
                }
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />

              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0] disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Invia</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
