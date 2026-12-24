import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Info,
  Mail,
  Sparkles,
} from 'lucide-react';

export interface GeminiIaMailContext {
  subject: string;
  summaryText: string;
}

interface GeminiIaHubViewProps {
  userEmail: string;
  mailContext: GeminiIaMailContext | null;
  onOpenZenoTools: () => void;
  onOpenMail: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

const GEMINI_EXTERNAL_URL = 'https://gemini.google.com';

export const GeminiIaHubView: React.FC<GeminiIaHubViewProps> = ({
  userEmail,
  mailContext,
  onOpenZenoTools,
  onOpenMail,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const hasContext = Boolean(
    mailContext && (mailContext.subject?.trim() || mailContext.summaryText?.trim())
  );

  const formattedContext = hasContext
    ? [
        mailContext?.subject?.trim() ? `Oggetto: ${mailContext.subject.trim()}` : '',
        mailContext?.summaryText?.trim() || '',
      ]
        .filter(Boolean)
        .join('\n\n')
    : '';

  const handleCopyContext = async () => {
    if (!formattedContext) return;
    try {
      await navigator.clipboard.writeText(formattedContext);
      setCopied(true);
      onNotify('Contesto email copiato negli appunti.', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = formattedContext;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) {
          setCopied(true);
          onNotify('Contesto email copiato negli appunti.', 'success');
          window.setTimeout(() => setCopied(false), 2000);
        } else {
          onNotify('Impossibile copiare automaticamente negli appunti.', 'error');
        }
      } catch {
        onNotify('Impossibile copiare automaticamente negli appunti.', 'error');
      }
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD] text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold text-slate-900 dark:text-white">
              Gemini IA
            </h1>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              Accesso diretto a gemini.google.com in una nuova scheda
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenZenoTools}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <Sparkles className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
          <span>Vai a Zeno tools</span>
        </button>
      </div>

      {/* Main Content */}
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-5 sm:p-8">
        {/* Launcher Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
            Google Gemini Web
          </p>
          <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
            Apri Gemini nel browser
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Avvia l’interfaccia ufficiale di Gemini in una scheda separata per conversazioni
            complete, brainstorming e lavoro su documenti al di fuori della vista posta.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <a
              href={GEMINI_EXTERNAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F6CBD] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#0c5ca3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F6CBD] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <span>Apri Gemini</span>
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>
        </section>

        {/* Multi-account Workspace Note */}
        <section className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-sm text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
          <div className="min-w-0 space-y-1 text-xs leading-relaxed">
            <p className="font-semibold">Nota multi-account Google Workspace</p>
            <p className="text-sky-900/90 dark:text-sky-200/90">
              In Zeno Mail sei connesso con{' '}
              <span className="font-semibold break-all">
                {userEmail || 'il tuo account corrente'}
              </span>
              . Quando si apre{' '}
              <span className="font-mono">gemini.google.com</span>, il browser utilizzerà
              la sessione Google attiva in quel momento: se gestisci più account Workspace o
              personali, verifica dal selettore profilo in alto a destra di Gemini che sia
              selezionato l’account desiderato.
            </p>
          </div>
        </section>

        {/* Optional Quick Copy Email Context */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Copia rapida contesto email (opzionale)
              </h3>
            </div>
            {hasContext ? (
              <button
                type="button"
                onClick={() => void handleCopyContext()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-300">Copiato</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copia contesto</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenMail}
                className="text-xs font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
              >
                Apri Mail
              </button>
            )}
          </div>

          {hasContext && mailContext ? (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-950/60">
              {mailContext.subject?.trim() && (
                <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {mailContext.subject.trim()}
                </p>
              )}
              {mailContext.summaryText?.trim() && (
                <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">
                  {mailContext.summaryText.trim()}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Nessuna email o conversazione selezionata al momento. Seleziona un’email in
              Mail per poterne copiare rapidamente oggetto e contenuto prima di aprire Gemini.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
