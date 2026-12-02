import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  MailPlus,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';

interface GeminiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

interface GeminiPanelProps {
  token: string;
  activeModuleLabel: string;
  mailContext: { subject: string; summaryText: string } | null;
  onClose: () => void;
  onUseAsEmail: (text: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const QUICK_PROMPTS = [
  {
    label: 'Email aziendale',
    prompt:
      'Scrivi una comunicazione aziendale chiara e professionale per informare il team su un aggiornamento operativo e chiedere conferma di lettura.',
  },
  {
    label: 'Ordine del giorno',
    prompt:
      'Prepara una scaletta sintetica per una riunione operativa di 30 minuti (obiettivi, punti chiave, azioni finali).',
  },
  {
    label: 'Traduci in inglese',
    prompt:
      'Traduci in inglese professionale e naturale il seguente testo mantenendo il tono aziendale:',
  },
  {
    label: 'Risposta email aperta',
    prompt:
      'Prepara una bozza di risposta cortese, chiara e professionale basata sulla conversazione email attualmente aperta.',
  },
];

export const GeminiPanel: React.FC<GeminiPanelProps> = ({
  activeModuleLabel,
  mailContext,
  onClose,
  onUseAsEmail,
  onNotify,
}) => {
  const [messages, setMessages] = useState<GeminiMessage[]>([]);
  const [input, setInput] = useState('');
  const [includeMailContext, setIncludeMailContext] = useState(true);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const userMsg: GeminiMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const historySnapshot = messages
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Utente' : 'Gemini'}: ${m.text}`)
      .join('\n\n');

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const contextParts: string[] = [`Sezione attiva in Zeno: ${activeModuleLabel}`];
      if (mailContext && includeMailContext) {
        contextParts.push(
          `Conversazione email aperta:\nOggetto: ${mailContext.subject}\n${mailContext.summaryText}`
        );
      }
      if (historySnapshot) {
        contextParts.push(`Cronologia recente chat:\n${historySnapshot}`);
      }

      const fullPrompt = `${contextParts.join('\n\n')}\n\nRichiesta utente:\n${trimmed}`;

      const response = await fetch('/api/gemini', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: fullPrompt,
          systemInstruction:
            "Sei Gemini, l'assistente AI integrato in Zeno Mail. Rispondi in italiano (salvo diversa richiesta) in modo chiaro, professionale e direttamente utilizzabile.",
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.error || `Errore del server (${response.status}) durante la chiamata a Gemini.`
        );
      }

      const reply: string = data.text || '';

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: reply || 'Nessuna risposta generata.',
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante la richiesta a Gemini.';
      onNotify(msg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Impossibile completare la richiesta: ${msg}`,
        },
      ]);
    } finally {
      setLoading(false);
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

  return (
    <aside
      aria-label="Assistente Gemini"
      className="flex h-full w-80 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:w-96"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Gemini in Zeno
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Assistente Google Workspace
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              title="Nuova conversazione"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="Chiudi pannello Gemini"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Active Context Banner */}
      {mailContext && (
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          <label className="flex cursor-pointer items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={includeMailContext}
              onChange={(e) => setIncludeMailContext(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded accent-[#0F6CBD]"
            />
            <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-white">Email aperta: </span>
              <span className="truncate block">{mailContext.subject}</span>
            </span>
          </label>
        </div>
      )}

      {/* Messages / Empty State */}
      <div className="zeno-scroll flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Come posso aiutarti oggi?
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Puoi chiedere a Gemini di riassumere email, preparare bozze professionali, tradurre
                testi o strutturare ordini del giorno per le riunioni.
              </p>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Suggerimenti rapidi
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {QUICK_PROMPTS.map((item) => {
                  const disabledByContext =
                    item.label === 'Risposta email aperta' && !mailContext;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      disabled={disabledByContext}
                      onClick={() => {
                        if (item.label === 'Traduci in inglese') {
                          setInput(item.prompt + ' ');
                        } else {
                          sendPrompt(item.prompt);
                        }
                      }}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-[#479EF5]"
                    >
                      <span>{item.label}</span>
                      <Sparkles className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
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
              <div className="whitespace-pre-wrap">{m.text}</div>
              {m.role === 'assistant' && !m.text.startsWith('Impossibile completare') && (
                <div className="mt-2.5 flex items-center gap-2 border-t border-slate-200/80 pt-2 dark:border-slate-800">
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
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
            <span>Gemini sta elaborando...</span>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="border-t border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendPrompt(input);
              }
            }}
            placeholder="Chiedi qualcosa a Gemini..."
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
