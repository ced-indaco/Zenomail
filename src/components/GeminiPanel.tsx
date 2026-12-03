import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Mail,
  MailPlus,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  askZenoMailbox,
  transcribeVoiceWithGemini,
  ZenoChatTurn,
  ZenoMailSource,
} from '../lib/geminiClient';

interface GeminiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: ZenoMailSource[];
  viaVoice?: boolean;
}

interface GeminiPanelProps {
  token: string;
  userName?: string;
  activeModuleLabel: string;
  mailContext: { subject: string; summaryText: string } | null;
  onClose: () => void;
  onUseAsEmail: (text: string) => void;
  onOpenEmailThread?: (threadId: string) => void;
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
    reader.onerror = () => reject(new Error('Errore lettura audio registrato.'));
    reader.readAsDataURL(blob);
  });
}

const QUICK_PROMPTS = [
  {
    label: 'Orario del mio prossimo volo',
    prompt: 'Ciao Zeno, controlla le mie email e dimmi a che ora parte il mio prossimo volo e tutti i dettagli!',
    requiresOpenMail: false,
  },
  {
    label: 'Dettagli prenotazioni hotel o treni',
    prompt: 'Hai visto qualche email con prenotazioni di hotel, alberghi o treni? Dimmi date e codici.',
    requiresOpenMail: false,
  },
  {
    label: 'Ultime fatture o preventivi ricevuti',
    prompt: 'Quali fatture, ricevute o preventivi importanti ho ricevuto di recente nelle email?',
    requiresOpenMail: false,
  },
  {
    label: 'Riassumi l’email aperta ora',
    prompt: 'Mi fai un riassunto veloce e chiaro dell’email che ho aperto qui davanti?',
    requiresOpenMail: true,
  },
];

export const GeminiPanel: React.FC<GeminiPanelProps> = ({
  token,
  userName,
  mailContext,
  onClose,
  onUseAsEmail,
  onOpenEmailThread,
  onAuthExpired,
  onNotify,
}) => {
  const [messages, setMessages] = useState<GeminiMessage[]>([]);
  const [sessionSources, setSessionSources] = useState<ZenoMailSource[]>([]);
  const [input, setInput] = useState('');
  const [includeMailContext, setIncludeMailContext] = useState(true);
  const [loading, setLoading] = useState(false);
  const [phaseLabel, setPhaseLabel] = useState('Cerco nelle tue email...');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [listeningMode, setListeningMode] = useState<
    'idle' | 'speech' | 'recording' | 'transcribing'
  >('idle');
  const [liveTranscript, setLiveTranscript] = useState('');

  const listEndRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<GeminiMessage[]>(messages);
  const sessionSourcesRef = useRef<ZenoMailSource[]>(sessionSources);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const transcriptAccumRef = useRef('');

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    sessionSourcesRef.current = sessionSources;
  }, [sessionSources]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, liveTranscript]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  const speakText = useCallback(
    (text: string, msgId: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const cleaned = cleanTextForSpeech(text);
      if (!cleaned) return;

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.lang = 'it-IT';
      utterance.rate = 1.03;

      const voices = window.speechSynthesis.getVoices();
      const italianVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith('it') && /google|alice|federica|luca|elsa/i.test(v.name)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('it'));
      if (italianVoice) {
        utterance.voice = italianVoice;
      }

      setSpeakingMsgId(msgId);
      utterance.onend = () => {
        setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      };
      utterance.onerror = () => {
        setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
      };
      window.speechSynthesis.speak(utterance);
    },
    []
  );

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

  const sendPrompt = useCallback(
    async (promptText: string, opts?: { viaVoice?: boolean }) => {
      const trimmed = promptText.trim();
      if (!trimmed || loading) return;

      stopSpeaking();

      const userMsg: GeminiMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed,
        viaVoice: opts?.viaVoice,
      };

      const historySnapshot: ZenoChatTurn[] = messagesRef.current
        .filter((m) => !m.text.startsWith('Ops, '))
        .slice(-10)
        .map((m) => ({
          role: m.role,
          text: m.text,
        }));

      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setLiveTranscript('');
      setLoading(true);
      setPhaseLabel('Analizzo la tua domanda...');

      try {
        const result = await askZenoMailbox(token, {
          userQuestion: trimmed,
          history: historySnapshot,
          sessionSources: sessionSourcesRef.current,
          openMailContext: mailContext,
          includeOpenMailContext: includeMailContext,
          userName,
          onPhaseChange: (phase) => setPhaseLabel(phase),
        });

        setSessionSources(result.updatedSessionSources);
        const replyId = `a-${Date.now()}`;
        const replyText = result.replyText || 'Eccomi! Dimmi pure altro se ti serve.';

        setMessages((prev) => [
          ...prev,
          {
            id: replyId,
            role: 'assistant',
            text: replyText,
            sources: result.citedSources,
          },
        ]);

        if (autoSpeakReplies && (opts?.viaVoice || true)) {
          // Speak aloud only when autoSpeak is enabled AND user asked via voice (or explicitly toggled)
          if (opts?.viaVoice) {
            speakText(replyText, replyId);
          }
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Errore durante la richiesta a Zeno.';
        onNotify(msg, 'error');
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: `Ops, non sono riuscito a completare la richiesta: ${msg}`,
          },
        ]);
      } finally {
        setLoading(false);
      }
    },
    [
      loading,
      stopSpeaking,
      token,
      mailContext,
      includeMailContext,
      userName,
      autoSpeakReplies,
      speakText,
      onAuthExpired,
      onNotify,
    ]
  );

  const sendPromptRef = useRef(sendPrompt);
  useEffect(() => {
    sendPromptRef.current = sendPrompt;
  }, [sendPrompt]);

  const stopRecordingFallback = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const startMediaRecorderFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify('Il microfono non è supportato su questo browser.', 'error');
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
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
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
            onNotify('Non ho sentito parole chiare, riprova pure.', 'error');
          }
        } catch (err) {
          setListeningMode('idle');
          onNotify(
            err instanceof Error ? err.message : 'Trascrizione vocale non riuscita.',
            'error'
          );
        }
      };

      recorder.start();
      setListeningMode('recording');
    } catch {
      setListeningMode('idle');
      onNotify(
        'Consenti l’accesso al microfono nel browser per parlare con Zeno.',
        'error'
      );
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
      stopRecordingFallback();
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
          if (event.results[i].isFinal) {
            finalText += part + ' ';
          } else {
            interimText += part;
          }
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
          onNotify(
            'Permesso microfono negato. Abilitalo nelle impostazioni del browser per parlare con Zeno.',
            'error'
          );
          return;
        }
        if (errCode === 'no-speech' || errCode === 'aborted') {
          setListeningMode('idle');
          setLiveTranscript('');
          return;
        }
        // Fallback to MediaRecorder + Gemini audio transcription if Web Speech fails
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

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onNotify('Copia negli appunti non riuscita.', 'error');
    }
  };

  const handleResetConversation = () => {
    stopSpeaking();
    setMessages([]);
    setSessionSources([]);
  };

  const firstName = userName ? userName.trim().split(/\s+/)[0] : '';

  return (
    <aside
      aria-label="Chiedi a Zeno"
      className="flex h-full w-80 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:w-96"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F6CBD] to-sky-500 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Chiedi a Zeno
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Parla o scrivi alle tue email
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (autoSpeakReplies) stopSpeaking();
              setAutoSpeakReplies((v) => !v);
            }}
            className={`rounded-lg p-1.5 transition-colors ${
              autoSpeakReplies
                ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800'
            }`}
            title={
              autoSpeakReplies
                ? 'Risposta vocale automatica attiva quando usi il microfono'
                : 'Risposta vocale automatica disattivata'
            }
          >
            {autoSpeakReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleResetConversation}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Nuova conversazione"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="Chiudi Chiedi a Zeno"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Active Email & Conversational Memory Banner */}
      {(mailContext || sessionSources.length > 0) && (
        <div className="space-y-1.5 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          {mailContext && (
            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={includeMailContext}
                onChange={(e) => setIncludeMailContext(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-[#0F6CBD]"
              />
              <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-white">
                  Email aperta:{' '}
                </span>
                <span className="block truncate">{mailContext.subject}</span>
              </span>
            </label>
          )}
          {sessionSources.length > 0 && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Contesto attivo su <strong>{sessionSources.length}</strong>{' '}
              {sessionSources.length === 1 ? 'conversazione email' : 'conversazioni email'} · puoi fare
              domande di seguito!
            </p>
          )}
        </div>
      )}

      {/* Messages / Empty State */}
      <div className="zeno-scroll flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-3.5 dark:border-sky-900/60 dark:bg-sky-950/30">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {firstName ? `Ciao ${firstName}!` : 'Ciao!'} Chiedimi pure tutto sulle tue email
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Scrivimi o premi il <strong>microfono</strong> per parlare: cerco tra le tue
                email reali (voli, prenotazioni, fatture, appuntamenti) e ricordo il filo del
                discorso se vuoi farmi domande successive.
              </p>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Prova a chiedermi
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {QUICK_PROMPTS.map((item) => {
                  const disabledByContext = item.requiresOpenMail && !mailContext;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      disabled={disabledByContext}
                      onClick={() => void sendPrompt(item.prompt)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-[#479EF5]"
                    >
                      <span>{item.label}</span>
                      <Sparkles className="h-3 w-3 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'ml-6 bg-[#0F6CBD] text-white'
                  : 'mr-2 border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-200'
              }`}
            >
              {m.role === 'user' && m.viaVoice && (
                <div className="mb-1 inline-flex items-center gap-1 text-[10px] font-semibold text-sky-100">
                  <Mic className="h-2.5 w-2.5" />
                  Dettato a voce
                </div>
              )}
              <div className="whitespace-pre-wrap">{m.text}</div>

              {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                <div className="mt-2.5 space-y-1 border-t border-slate-200/70 pt-2 dark:border-slate-800">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Email consultate
                  </p>
                  <div className="flex flex-col gap-1">
                    {m.sources.map((src) => (
                      <button
                        key={src.threadId}
                        type="button"
                        onClick={() => onOpenEmailThread?.(src.threadId)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-[#479EF5]"
                        title="Apri questa email in Zeno Mail"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Mail className="h-3 w-3 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                            {src.subject}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {src.dateLabel.split(',')[0]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {m.role === 'assistant' && !m.text.startsWith('Ops, ') && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      if (speakingMsgId === m.id) stopSpeaking();
                      else speakText(m.text, m.id);
                    }}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                      speakingMsgId === m.id
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {speakingMsgId === m.id ? (
                      <>
                        <Square className="h-2.5 w-2.5 fill-current" />
                        Ferma
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3 w-3" />
                        Ascolta
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(m.id, m.text)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {copiedId === m.id ? (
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
                  <button
                    type="button"
                    onClick={() => onUseAsEmail(m.text)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
                  >
                    <MailPlus className="h-3 w-3" />
                    Usa come email
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>{phaseLabel}</span>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Live Voice Banner */}
      {listeningMode !== 'idle' && (
        <div className="border-t border-sky-200 bg-sky-50 px-3.5 py-2 text-xs dark:border-sky-900/60 dark:bg-sky-950/40">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              {listeningMode === 'speech'
                ? 'Ti ascolto... parla pure'
                : listeningMode === 'recording'
                ? 'Registrazione vocale... premi il microfono per inviare'
                : 'Trascrivo la tua voce...'}
            </span>
          </div>
          {liveTranscript && (
            <p className="mt-1 italic text-slate-700 dark:text-slate-200">
              “{liveTranscript}”
            </p>
          )}
        </div>
      )}

      {/* Prompt Input + Mic */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(input);
        }}
        className="border-t border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-end gap-2">
          <button
            type="button"
            disabled={loading || listeningMode === 'transcribing'}
            onClick={handleToggleVoiceInput}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-40 ${
              listeningMode === 'speech' || listeningMode === 'recording'
                ? 'animate-pulse border-red-500 bg-red-600 text-white hover:bg-red-700'
                : 'border-slate-200 bg-white text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-[#479EF5]'
            }`}
            title={
              listeningMode === 'speech' || listeningMode === 'recording'
                ? 'Ferma e invia domanda vocale'
                : 'Parla con Zeno usando il microfono'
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
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
            placeholder="Scrivi o parla con le tue email..."
            className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />

          <button
            type="submit"
            disabled={!input.trim() || loading}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD] text-white transition-colors hover:bg-[#0c5aa0] disabled:opacity-40"
            title="Invia richiesta"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
};
