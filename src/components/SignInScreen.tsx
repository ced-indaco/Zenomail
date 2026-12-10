import React from 'react';
import { Calendar, CheckSquare, Mail, MonitorDown, Users, X } from 'lucide-react';
import { SavedWorkspaceAccount } from '../lib/workspaceAuth';
import { PWAInstallButton } from './PWAComponents';

interface SignInScreenProps {
  onSignIn: () => void;
  onSignInWithHint?: (email?: string) => void;
  onRemoveSavedAccount?: (email: string) => void;
  savedAccounts?: SavedWorkspaceAccount[];
  isLoggingIn: boolean;
  errorMessage?: string | null;
  lastUserEmail?: string;
}

export const SignInScreen: React.FC<SignInScreenProps> = ({
  onSignIn,
  onSignInWithHint,
  onRemoveSavedAccount,
  savedAccounts = [],
  isLoggingIn,
  errorMessage,
  lastUserEmail,
}) => {
  const handleSelectAccount = (email: string) => {
    if (onSignInWithHint) {
      onSignInWithHint(email);
    } else {
      onSignIn();
    }
  };

  return (
    <div className="flex h-dvh-screen flex-col overflow-y-auto overflow-x-hidden bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      <header className="flex items-center justify-between gap-8 border-b border-slate-200 bg-white px-6 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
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
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-12">
        <div className="grid w-full grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <div>
              <p className="text-xs font-semibold tracking-wide text-[#0F6CBD] dark:text-[#479EF5]">
                ZENO · GOOGLE WORKSPACE DESKTOP CLIENT
              </p>
              <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-slate-900 [text-wrap:balance] dark:text-white">
                La familiarità di Outlook, collegata nativamente a Google Workspace.
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Progettato per i team aziendali che migrano a Google Workspace Business Starter senza
                cambiare abitudini operative: posta, calendario, Drive, Chat, Meet, rubrica, attività,
                lettore archivi Outlook (.PST) e ponte WhatsApp in un’unica app installabile su PC.
              </p>

              <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex items-start gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Posta & Lettore .PST
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Layout Outlook sincronizzato con Gmail e apertura locale degli archivi storici .PST.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Calendar, Meet & Chat
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Agenda settimanale, stanze Google Meet istantanee e spazi di Google Chat aziendali.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <Users className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Drive, Rubrica & WhatsApp
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      File Drive in composizione, directory aziendale e invio rapido verso WhatsApp.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                  <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Attività & Installazione PC
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Trasforma le email in Google Tasks e installa Zeno su Windows/macOS come PWA.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div>
              <img
                src="/assets/aistudio/KS_df37eb08.png"
                alt="Gruppo KS"
                className="h-14 w-14 rounded-xl object-contain"
              />
              <h2 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">
                Accedi con la tua email aziendale - Gruppo KS
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Collega il tuo account aziendale per sincronizzare posta, calendario, rubrica e attività
                direttamente nel browser o nella finestra desktop dedicata.
              </p>

              {errorMessage && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  {errorMessage}
                </div>
              )}

              {savedAccounts.length > 0 ? (
                <div className="mt-5 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Accesso rapido account salvati
                  </p>
                  <div className="space-y-1.5">
                    {savedAccounts.map((acc) => (
                      <div
                        key={acc.email}
                        className="group flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2 transition-colors hover:border-[#0F6CBD]/50 hover:bg-sky-50/60 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-[#479EF5]/50 dark:hover:bg-sky-950/30"
                      >
                        <button
                          type="button"
                          disabled={isLoggingIn}
                          onClick={() => handleSelectAccount(acc.email)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          {acc.photoUrl ? (
                            <img
                              src={acc.photoUrl}
                              alt={acc.displayName}
                              className="h-8 w-8 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD]/15 text-xs font-bold text-[#0F6CBD] dark:bg-[#479EF5]/20 dark:text-[#479EF5]">
                              {(acc.displayName || acc.email).charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {acc.displayName}
                            </span>
                            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {acc.email}
                            </span>
                          </span>
                        </button>
                        {onRemoveSavedAccount && (
                          <button
                            type="button"
                            disabled={isLoggingIn}
                            onClick={() => onRemoveSavedAccount(acc.email)}
                            title="Rimuovi da questo dispositivo"
                            aria-label={`Rimuovi ${acc.email}`}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                lastUserEmail && (
                  <div className="mt-4 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-[#0F6CBD] dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-[#479EF5]">
                    Ultimo accesso salvato: <strong>{lastUserEmail}</strong> — le tue personalizzazioni
                    (temi, colori, firma, larghezze e vista posta) verranno ripristinate automaticamente.
                  </div>
                )
              )}

              <div className="mt-5">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isLoggingIn}
                  className="gsi-material-button w-full"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span>
                      {isLoggingIn
                        ? 'Connessione in corso...'
                        : savedAccounts.length > 0
                        ? 'Accedi con un altro account Google'
                        : 'Sign in with Google'}
                    </span>
                  </div>
                </button>
              </div>
            </div>

            <div className="mt-8 border-t border-slate-200 pt-5 dark:border-slate-800">
              <div className="flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                <MonitorDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  Suggerimento per l’installazione su PC: in Chrome o Edge puoi anche usare l’icona
                  <strong> Installa</strong> nella barra degli indirizzi per avere Zeno Mail sul desktop.
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
