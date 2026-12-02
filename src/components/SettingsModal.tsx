import React, { useEffect, useState } from 'react';
import {
  AlignLeft,
  ArrowDownToLine,
  ArrowUpToLine,
  Bell,
  BellOff,
  Check,
  EyeOff,
  Laptop,
  Palette,
  PanelBottom,
  PanelRight,
  Type,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  getDesktopNotificationsEnabled,
  getInAppAlertsEnabled,
  getNotificationPermission,
  isEmbeddedIframe,
  playNotificationChime,
  requestDesktopNotificationPermission,
  sendDesktopNotification,
  setDesktopNotificationsEnabled,
  setInAppAlertsEnabled,
} from '../lib/notifications';
import { FontId, ThemeId, ZENO_FONTS, ZENO_THEMES } from '../lib/themes';

export type ReadingPaneLayout = 'right' | 'bottom' | 'hidden';
export type ConversationOrder = 'oldest-first' | 'newest-first';
export type FontScaleId = 'sm' | 'md' | 'lg' | 'xl';
export type PreviewLinesCount = 1 | 2 | 3 | 4;

export const FONT_SCALE_OPTIONS: { id: FontScaleId; label: string; percent: number }[] = [
  { id: 'sm', label: 'Piccolo', percent: 90 },
  { id: 'md', label: 'Normale', percent: 100 },
  { id: 'lg', label: 'Grande', percent: 112 },
  { id: 'xl', label: 'Molto grande', percent: 125 },
];

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  signature: string;
  onSaveSignature: (sig: string) => void;
  readingPaneLayout: ReadingPaneLayout;
  onChangeReadingPaneLayout: (layout: ReadingPaneLayout) => void;
  conversationOrder: ConversationOrder;
  onChangeConversationOrder: (order: ConversationOrder) => void;
  previewLines: PreviewLinesCount;
  onChangePreviewLines: (lines: PreviewLinesCount) => void;
  themeId: ThemeId;
  onChangeTheme: (id: ThemeId) => void;
  fontId: FontId;
  onChangeFont: (id: FontId) => void;
  fontScale: FontScaleId;
  onChangeFontScale: (scale: FontScaleId) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  signature,
  onSaveSignature,
  readingPaneLayout,
  onChangeReadingPaneLayout,
  conversationOrder,
  onChangeConversationOrder,
  previewLines,
  onChangePreviewLines,
  themeId,
  onChangeTheme,
  fontId,
  onChangeFont,
  fontScale,
  onChangeFontScale,
}) => {
  const [draftSig, setDraftSig] = useState(signature);
  const [savedNotice, setSavedNotice] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(
    () =>
      (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
      getInAppAlertsEnabled()
  );
  const { isInstallable, isInstalled, install } = usePWAInstall();

  useEffect(() => {
    if (open) {
      setDraftSig(signature);
      setNotifPerm(getNotificationPermission());
      setNotifEnabled(
        (getNotificationPermission() === 'granted' && getDesktopNotificationsEnabled()) ||
          getInAppAlertsEnabled()
      );
    }
  }, [open, signature]);

  if (!open) return null;

  const handleSave = () => {
    onSaveSignature(draftSig);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative z-10 w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Impostazioni Outlook & Workspace
          </h2>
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
                const active = themeId === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onChangeTheme(theme.id)}
                    className={`relative z-10 pointer-events-auto flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50/70 dark:border-[#479EF5] dark:bg-sky-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div
                      className="flex h-9 w-11 shrink-0 overflow-hidden rounded border border-slate-300/80 dark:border-slate-600"
                      style={{ backgroundColor: theme.swatchBg }}
                    >
                      <div
                        className="h-full w-3"
                        style={{ backgroundColor: theme.swatchRail }}
                      />
                      <div className="flex flex-1 flex-col gap-1 p-1">
                        <div
                          className="h-1.5 w-full rounded-sm"
                          style={{ backgroundColor: theme.swatchAccent }}
                        />
                        <div
                          className="h-1 w-4/5 rounded-sm opacity-35"
                          style={{
                            backgroundColor: theme.isDark ? '#E2E8F0' : '#334155',
                          }}
                        />
                        <div
                          className="h-1 w-3/5 rounded-sm opacity-25"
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

          {/* Font interfaccia & Dimensione testo */}
          <div>
            <div className="flex items-center gap-2">
              <Type className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
              <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Carattere tipografico e grandezza testo
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli il font preferito e regola la dimensione dei caratteri per tutta l’applicazione.
            </p>

            {/* Selettore dimensione font */}
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {FONT_SCALE_OPTIONS.map((opt) => {
                const active = fontScale === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeFontScale(opt.id)}
                    className={`relative z-10 pointer-events-auto flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50/70 font-semibold text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/40 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{opt.label}</p>
                      <p className="font-mono text-[10px] opacity-75">{opt.percent}%</p>
                    </div>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {ZENO_FONTS.map((font) => {
                const active = fontId === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => onChangeFont(font.id)}
                    className={`relative z-10 pointer-events-auto flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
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

          {/* Righe di anteprima messaggi nella lista */}
          <div>
            <div className="flex items-center gap-2">
              <AlignLeft className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
              <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Righe di anteprima nell’elenco messaggi
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Scegli quante righe di testo visualizzare sotto l’oggetto nella lista delle email.
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([1, 2, 3, 4] as PreviewLinesCount[]).map((count) => {
                const active = previewLines === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => onChangePreviewLines(count)}
                    className={`relative z-10 pointer-events-auto flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{count === 1 ? '1 riga' : `${count} righe`}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ordine messaggi nelle conversazioni */}
          <div>
            <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ordine dei messaggi nelle conversazioni
            </label>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Decidi se visualizzare l’ultimo messaggio arrivato in cima o in fondo alla conversazione.
            </p>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onChangeConversationOrder('oldest-first')}
                className={`relative z-10 pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  conversationOrder === 'oldest-first'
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
                onClick={() => onChangeConversationOrder('newest-first')}
                className={`relative z-10 pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  conversationOrder === 'newest-first'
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
                const active = readingPaneLayout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeReadingPaneLayout(opt.id)}
                    className={`relative z-10 pointer-events-auto flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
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

          {/* Firma email */}
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Firma email aziendale
              </label>
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" /> Salvata
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Viene aggiunta automaticamente ai nuovi messaggi e alle risposte.
            </p>
            <textarea
              rows={4}
              value={draftSig}
              onChange={(e) => setDraftSig(e.target.value)}
              placeholder="Es. Cordiali saluti,&#10;Mario Rossi — Indaco Servizi"
              className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={handleSave}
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
                      ? 'Attive: ricevi avvisi nativi di Windows/macOS, suono in-app e contatore sull’icona.'
                      : isEmbeddedIframe()
                      ? 'Nel riquadro di anteprima i browser bloccano i popup OS di sistema (funzionano su zenomail.it o come App Desktop). Puoi comunque attivare avvisi in-app, suono e badge.'
                      : notifPerm === 'denied'
                      ? 'I popup OS risultano bloccati nelle impostazioni del browser per questo indirizzo; puoi comunque attivare avvisi in-app, suono e badge.'
                      : 'Abilita gli avvisi nativi per nuove email, suono discreto e il numero di non letti sull’icona.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {notifEnabled ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        playNotificationChime();
                        sendDesktopNotification(
                          'Zeno — Notifica di prova',
                          'Gli avvisi di Zeno sono attivi su questo computer.'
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
                      playNotificationChime();
                      if (perm === 'granted') {
                        setDesktopNotificationsEnabled(true);
                        sendDesktopNotification(
                          'Zeno — Notifiche attivate',
                          'Riceverai un avviso all’arrivo di nuovi messaggi di posta.'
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
