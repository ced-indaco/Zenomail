import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Bold,
  Clock,
  HardDrive,
  Italic,
  Link2,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Save,
  Send,
  Sparkles,
  Trash2,
  Underline,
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
import { askGeminiAssist } from '../lib/geminiClient';
import {
  downloadDriveFileAsBlob,
  DriveFile,
  listDriveFiles,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { ConfirmDialog } from './ConfirmDialog';
import { UserAvatar } from './UserAvatar';

export interface ComposeInitialState {
  mode: 'new' | 'reply' | 'replyAll' | 'forward' | 'draft';
  draftId?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  quotedHtml?: string;
  initialBodyHtml?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  initialBodyText?: string;
  initialAttachments?: OutgoingAttachment[];
}

interface ComposeModalProps {
  open: boolean;
  initial: ComposeInitialState | null;
  token: string;
  userEmail?: string;
  signature: string;
  contacts: WorkspaceContact[];
  onClose: () => void;
  onSent: () => void;
  onScheduled?: () => void;
  onAuthExpired: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  initial,
  token,
  userEmail,
  signature,
  contacts,
  onClose,
  onSent,
  onScheduled,
  onAuthExpired,
  onNotify,
}) => {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [activeField, setActiveField] = useState<'to' | 'cc' | 'bcc' | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);
  const [confirmAction, setConfirmAction] = useState<'send' | 'draft' | null>(null);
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

  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (!open || !initial) return;
    setActiveDraftId(initial.draftId);
    setTo(initial.to || '');
    setCc(initial.cc || '');
    setBcc(initial.bcc || '');
    setShowCcBcc(Boolean(initial.cc || initial.bcc));
    setSubject(initial.subject || '');
    setAttachments(initial.initialAttachments || []);
    setDrivePickerOpen(false);
    setGeminiOpen(false);
    setScheduleOpen(false);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setScheduleDate(
      `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
        tomorrow.getDate()
      ).padStart(2, '0')}`
    );
    setScheduleTime('08:30');
    setGeminiPrompt('');
    setGeminiPreview('');

    if (initial.mode === 'draft' && initial.initialBodyHtml !== undefined) {
      const sanitizedDraftHtml = initial.initialBodyHtml
        ? sanitizeEmailHtmlWithImages(initial.initialBodyHtml)
        : initial.initialBodyText
        ? textToSafeParagraphsHtml(initial.initialBodyText)
        : '<p><br></p>';
      if (editorRef.current) {
        editorRef.current.innerHTML = sanitizedDraftHtml || '<p><br></p>';
      }
      return;
    }

    const bodyHtml = initial.initialBodyText
      ? textToSafeParagraphsHtml(initial.initialBodyText)
      : '<p><br></p>';

    const sigHtml = (() => {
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
    const quoteBlock = sanitizedQuote ? `<br><br><div data-zeno-quote="1">${sanitizedQuote}</div>` : '';

    if (editorRef.current) {
      editorRef.current.innerHTML = `${bodyHtml}${sigHtml}${quoteBlock}`;
    }
  }, [open, initial, signature]);

  const activeQuery = useMemo(() => {
    const raw = activeField === 'to' ? to : activeField === 'cc' ? cc : activeField === 'bcc' ? bcc : '';
    const parts = raw.split(',');
    return (parts[parts.length - 1] || '').trim().toLowerCase();
  }, [activeField, to, cc, bcc]);

  const suggestions = useMemo(() => {
    if (!activeField || activeQuery.length < 1) return [];
    return contacts
      .filter(
        (c) =>
          c.email &&
          (c.name.toLowerCase().includes(activeQuery) || c.email.toLowerCase().includes(activeQuery))
      )
      .slice(0, 6);
  }, [activeField, activeQuery, contacts]);

  if (!open || !initial) return null;

  const applySuggestion = (contact: WorkspaceContact) => {
    const setter = activeField === 'to' ? setTo : activeField === 'cc' ? setCc : setBcc;
    const current = activeField === 'to' ? to : activeField === 'cc' ? cc : bcc;
    const parts = current.split(',');
    parts[parts.length - 1] = ` ${contact.name ? `${contact.name} <${contact.email}>` : contact.email}`;
    const updated = parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join(', ') + ', ';
    setter(updated);
    setActiveField(null);
  };

  const execFormat = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
  };

  const handleInsertLink = () => {
    const url = window.prompt('Inserisci URL di destinazione (es. https://...):');
    if (url && /^https?:\/\//i.test(url)) {
      execFormat('createLink', url);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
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
    setAttachments((prev) => [...prev, ...loaded]);
    if (fileInputRef.current) fileInputRef.current.value = '';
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
    const preservedTail = [sigEl ? `<br><br>${sigEl.outerHTML}` : '', quoteEl ? `<br><br>${quoteEl.outerHTML}` : '']
      .filter(Boolean)
      .join('');
    editorRef.current.innerHTML = `${safeBlocks}${preservedTail}`;
    setGeminiPreview('');
    setGeminiOpen(false);
  };

  const handleConfirmedSubmit = async () => {
    if (!confirmAction) return;
    const htmlBody = editorRef.current?.innerHTML || '';
    const payload: ComposePayload = {
      to: to.trim().replace(/,\s*$/, ''),
      cc: cc.trim().replace(/,\s*$/, ''),
      bcc: bcc.trim().replace(/,\s*$/, ''),
      subject: subject.trim() || '(Nessun oggetto)',
      htmlBody,
      threadId: initial.threadId,
      inReplyTo: initial.inReplyTo,
      references: initial.references,
      attachments,
    };

    setSubmitting(true);
    try {
      if (confirmAction === 'send') {
        await sendEmail(token, payload);
        if (activeDraftId) {
          await deleteDraft(token, activeDraftId).catch(() => {
            // ignore if draft was already removed
          });
        }
        onNotify('Email inviata tramite Google Workspace.', 'success');
        setConfirmAction(null);
        onSent();
        onClose();
      } else {
        if (activeDraftId) {
          const updated = await updateDraft(token, activeDraftId, payload);
          setActiveDraftId(updated.id || activeDraftId);
          onNotify('Bozza aggiornata su Gmail.', 'success');
        } else {
          const saved = await saveDraft(token, payload);
          setActiveDraftId(saved.id);
          onNotify('Bozza salvata su Gmail.', 'success');
        }
        setConfirmAction(null);
        onSent();
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setConfirmAction(null);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
        setConfirmAction(null);
      }
    } finally {
      setSubmitting(false);
    }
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

  const handleScheduleSend = async () => {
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

    const htmlBody = editorRef.current?.innerHTML || '';
    const payload: ComposePayload = {
      to: to.trim().replace(/,\s*$/, ''),
      cc: cc.trim().replace(/,\s*$/, ''),
      bcc: bcc.trim().replace(/,\s*$/, ''),
      subject: subject.trim() || '(Nessun oggetto)',
      htmlBody,
      threadId: initial.threadId,
      inReplyTo: initial.inReplyTo,
      references: initial.references,
      attachments,
    };

    setScheduling(true);
    try {
      const saved = activeDraftId
        ? await updateDraft(token, activeDraftId, payload)
        : await saveDraft(token, payload);
      addScheduledSend(userEmail || 'default', {
        id: `sched-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userEmail: (userEmail || 'default').toLowerCase(),
        draftId: saved.id || activeDraftId || '',
        to: payload.to,
        subject: payload.subject,
        scheduledAt: targetMs,
        createdAt: Date.now(),
        payload,
      });
      const formatted = targetDate.toLocaleString('it-IT', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      onNotify(`Email programmata per il ${formatted}.`, 'success');
      setScheduleOpen(false);
      onScheduled?.();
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

  const modalTitle =
    initial.mode === 'draft' || activeDraftId
      ? 'Modifica bozza'
      : initial.mode === 'reply'
      ? 'Rispondi'
      : initial.mode === 'replyAll'
      ? 'Rispondi a tutti'
      : initial.mode === 'forward'
      ? 'Inoltra messaggio'
      : 'Nuovo messaggio';

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-end justify-end bg-slate-950/30 sm:p-4">
        <div
          className={`flex flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl transition-all dark:border-slate-800 dark:bg-slate-900 ${
            isExpanded
              ? 'h-full w-full rounded-xl'
              : 'h-[85vh] w-full rounded-t-xl sm:h-[640px] sm:max-w-3xl sm:rounded-xl'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 bg-[#0F6CBD] px-4 py-2.5 text-white dark:border-slate-800">
            <span className="font-display text-sm font-semibold">{modalTitle}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                className="rounded p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
                title={isExpanded ? 'Riduci' : 'Espandi'}
              >
                {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1.5 text-white/85 hover:bg-white/15 hover:text-white"
                title="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!to.trim()}
                onClick={() => setConfirmAction('send')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0c5aa0] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Invia
              </button>
              <button
                type="button"
                disabled={!to.trim()}
                onClick={() => setScheduleOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  scheduleOpen
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
                title="Programma invio a data e ora"
              >
                <Clock className="h-3.5 w-3.5" />
                Programma
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction('draft')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Save className="h-3.5 w-3.5" />
                Salva bozza
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Paperclip className="h-3.5 w-3.5" />
                Allega file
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
                      setDriveFiles(res.files.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder'));
                    } catch (err) {
                      if (err instanceof WorkspaceAuthError) onAuthExpired();
                      else onNotify('Impossibile leggere Google Drive.', 'error');
                    } finally {
                      setLoadingDrive(false);
                    }
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <HardDrive className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Da Drive
              </button>
              <button
                type="button"
                onClick={() => setGeminiOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  geminiOpen
                    ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Scrivi con Gemini
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleFilesSelected}
              />
            </div>

            {/* Rich formatting */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => execFormat('bold')}
                className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Grassetto"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execFormat('italic')}
                className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Corsivo"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execFormat('underline')}
                className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Sottolineato"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => execFormat('insertUnorderedList')}
                className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Elenco puntato"
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleInsertLink}
                className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Inserisci collegamento"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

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
                    onClick={handleScheduleSend}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                  >
                    {scheduling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Conferma programma
                  </button>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                Il messaggio viene salvato in Bozze Gmail e inviato automaticamente all’ora scelta tenendo Zeno aperto (o al primo riavvio successivo).
              </p>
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

          {/* Recipient Headers */}
          <div className="relative divide-y divide-slate-200 border-b border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-800">
            <div className="flex items-center gap-3 px-4 py-2">
              <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                A
              </span>
              <input
                type="text"
                value={to}
                onFocus={() => setActiveField('to')}
                onChange={(e) => setTo(e.target.value)}
                placeholder="destinatario@azienda.it (separati da virgola)"
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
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
                  <input
                    type="text"
                    value={cc}
                    onFocus={() => setActiveField('cc')}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="Copia conoscenza"
                    className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                  />
                </div>
                <div className="flex items-center gap-3 px-4 py-2">
                  <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Ccn
                  </span>
                  <input
                    type="text"
                    value={bcc}
                    onFocus={() => setActiveField('bcc')}
                    onChange={(e) => setBcc(e.target.value)}
                    placeholder="Copia conoscenza nascosta"
                    className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                  />
                </div>
              </>
            )}

            <div className="flex items-center gap-3 px-4 py-2">
              <span className="w-12 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Oggetto
              </span>
              <input
                type="text"
                value={subject}
                onFocus={() => setActiveField(null)}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Aggiungi un oggetto"
                className="w-full bg-transparent text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
            </div>

            {/* Contacts & Directory Autocomplete Dropdown */}
            {suggestions.length > 0 && (
              <div className="absolute left-16 right-4 top-10 z-20 rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800">
                {suggestions.map((c) => (
                  <button
                    key={`${c.source}-${c.resourceName}-${c.email}`}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(c);
                    }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-sky-50 dark:hover:bg-slate-700"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar
                        name={c.name}
                        email={c.email}
                        photoUrl={c.photoUrl}
                        contacts={contacts}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {c.name}
                        </p>
                        <p className="truncate text-slate-500 dark:text-slate-400">{c.email}</p>
                      </div>
                    </div>
                    <span className="ml-3 shrink-0 text-[11px] text-slate-400">
                      {c.source === 'directory' ? 'Directory aziendale' : 'Contatti'}
                    </span>
                  </button>
                ))}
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

          {/* Editor Area */}
          <div className="zeno-scroll flex-1 overflow-y-auto bg-white p-5 dark:bg-slate-900">
            <div
              ref={editorRef}
              contentEditable
              onFocus={() => setActiveField(null)}
              className="min-h-[260px] text-sm leading-relaxed text-slate-900 focus:outline-none dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmAction !== null}
        title={confirmAction === 'send' ? 'Conferma invio email' : 'Salva bozza in Gmail'}
        description={
          confirmAction === 'send'
            ? 'Stai per inviare questa email tramite il tuo account Google Workspace.'
            : 'Vuoi salvare questo messaggio nelle Bozze del tuo account Gmail?'
        }
        details={[
          `A: ${to || '(nessuno)'}`,
          ...(cc ? [`Cc: ${cc}`] : []),
          `Oggetto: ${subject || '(Nessun oggetto)'}`,
          ...(attachments.length > 0 ? [`Allegati: ${attachments.length} file`] : []),
        ]}
        confirmLabel={confirmAction === 'send' ? 'Invia ora' : 'Salva bozza'}
        loading={submitting}
        onConfirm={handleConfirmedSubmit}
        onCancel={() => setConfirmAction(null)}
      />
    </>
  );
};
