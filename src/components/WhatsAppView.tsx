import React, { useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  Info,
  MessageCircle,
  Phone,
  QrCode,
  Search,
  Send,
  User,
} from 'lucide-react';
import { WorkspaceContact } from '../lib/workspaceApis';
import { ConfirmDialog } from './ConfirmDialog';

interface WhatsAppViewProps {
  contacts: WorkspaceContact[];
  initialDraft?: { phone?: string; name?: string; text?: string } | null;
  onClearInitialDraft?: () => void;
}

const QUICK_TEMPLATES = [
  {
    label: 'Conferma ricezione email',
    text: 'Buongiorno, le confermo la ricezione della sua email. La aggiorno a breve.',
  },
  {
    label: 'Richiamo a breve',
    text: 'Buongiorno, sono momentaneamente impegnato in riunione. La richiamo appena possibile.',
  },
  {
    label: 'Documenti inviati via mail',
    text: 'Buongiorno, le ho appena inviato i documenti richiesti via email. Mi faccia sapere se li ha ricevuti correttamente.',
  },
];

function normalizePhoneForWhatsApp(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  if (digits.startsWith('00')) return digits.slice(2);
  // Default Italian international prefix if starts with 3 (mobile) and 9-10 digits
  if (digits.startsWith('3') && digits.length >= 9 && digits.length <= 10) {
    return `39${digits}`;
  }
  return digits;
}

export const WhatsAppView: React.FC<WhatsAppViewProps> = ({
  contacts,
  initialDraft,
  onClearInitialDraft,
}) => {
  const contactsWithPhone = useMemo(
    () => contacts.filter((c) => Boolean(c.phone && c.phone.trim())),
    [contacts]
  );

  const [myNumber, setMyNumber] = useState<string>(() => {
    try {
      return localStorage.getItem('zeno_my_whatsapp_number') || '';
    } catch {
      return '';
    }
  });
  const [savedMyNumber, setSavedMyNumber] = useState(false);

  const [search, setSearch] = useState('');
  const [selectedContact, setSelectedContact] = useState<WorkspaceContact | null>(null);
  const [phoneInput, setPhoneInput] = useState(initialDraft?.phone || '');
  const [messageText, setMessageText] = useState(initialDraft?.text || '');
  const [confirmOpen, setConfirmOpen] = useState(false);

  React.useEffect(() => {
    if (initialDraft) {
      if (initialDraft.phone) setPhoneInput(initialDraft.phone);
      if (initialDraft.text) setMessageText(initialDraft.text);
      onClearInitialDraft?.();
    }
  }, [initialDraft, onClearInitialDraft]);

  const handleSaveMyNumber = () => {
    try {
      localStorage.setItem('zeno_my_whatsapp_number', myNumber.trim());
    } catch {
      // ignore
    }
    setSavedMyNumber(true);
    setTimeout(() => setSavedMyNumber(false), 2000);
  };

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contactsWithPhone;
    return contactsWithPhone.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.organization || '').toLowerCase().includes(q)
    );
  }, [contactsWithPhone, search]);

  const targetPhone = normalizePhoneForWhatsApp(phoneInput || selectedContact?.phone || '');
  const waUrl = targetPhone
    ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(messageText.trim())}`
    : '';

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            WhatsApp Business & Desktop Bridge
          </span>
        </div>
        <a
          href="https://web.whatsapp.com"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
        >
          <QrCode className="h-3.5 w-3.5" />
          Apri WhatsApp Web (QR)
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Contacts with phone numbers */}
        <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:flex">
          <div className="border-b border-slate-200 p-3 dark:border-slate-800">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca contatto o numero..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {filteredContacts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Nessun contatto Google con numero di telefono salvato. Inserisci un numero manualmente a destra.
              </div>
            ) : (
              filteredContacts.map((c) => {
                const active = selectedContact?.resourceName === c.resourceName;
                return (
                  <button
                    key={`${c.source}-${c.resourceName}-${c.phone}`}
                    type="button"
                    onClick={() => {
                      setSelectedContact(c);
                      setPhoneInput(c.phone || '');
                    }}
                    className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                      active
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {c.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {c.name}
                      </p>
                      <p className="truncate font-mono text-[11px] text-slate-500 tabular-nums">
                        {c.phone}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Composer + Account pairing explanation */}
        <div className="zeno-scroll flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-2xl space-y-5">
            {/* Pairing & Technical Notice */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <QrCode className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Collegamento account WhatsApp & scansione QR
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Per policy di sicurezza di Meta, WhatsApp Web blocca l’apertura diretta dentro
                    pagine esterne e la scansione QR multi-dispositivo richiede un server backend
                    dedicato (es. gateway Node.js/Docker su VPS o WhatsApp Cloud API). In modalità
                    web/PWA statica puoi impostare qui il tuo numero aziendale e avviare la sessione
                    QR ufficiale in una finestra dedicata oppure inviare messaggi precompilati ai
                    contatti Workspace.
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      type="tel"
                      value={myNumber}
                      onChange={(e) => setMyNumber(e.target.value)}
                      placeholder="Il tuo numero WhatsApp aziendale (es. +39 ...)"
                      className="min-w-[230px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleSaveMyNumber}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {savedMyNumber ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Salvato
                        </>
                      ) : (
                        'Salva numero'
                      )}
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Per ricevere e rispondere alle chat direttamente dentro Zeno è necessario
                      attivare un gateway WhatsApp dedicato lato server.
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Message Composer */}
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <MessageCircle className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Invia messaggio WhatsApp da Zeno
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Seleziona un contatto dalla rubrica Google o digita un numero internazionale
                    per aprire subito la chat in WhatsApp Desktop o WhatsApp Web.
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-4">
                {selectedContact && (
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <User className="h-3.5 w-3.5 text-slate-400" />
                    <span>
                      Destinatario: <strong>{selectedContact.name}</strong>
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Numero destinatario (con prefisso, es. +39 333 1234567)
                  </label>
                  <div className="relative mt-1.5">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="+39 333 1234567"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Testo del messaggio
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => setMessageText(tpl.text)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Scrivi qui il messaggio WhatsApp o un riepilogo da inviare al cliente..."
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    disabled={!targetPhone || !messageText.trim()}
                    onClick={() => setConfirmOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Apri in WhatsApp
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Aprire conversazione su WhatsApp?"
        description="Verrà aperta una nuova scheda con WhatsApp Desktop/Web precompilata con il messaggio."
        details={[
          `Numero: +${targetPhone}`,
          `Messaggio: ${messageText.slice(0, 120)}${messageText.length > 120 ? '...' : ''}`,
        ]}
        confirmLabel="Apri WhatsApp"
        onConfirm={() => {
          setConfirmOpen(false);
          if (waUrl) {
            const a = document.createElement('a');
            a.href = waUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            document.body.appendChild(a);
            a.click();
            a.remove();
          }
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
};
