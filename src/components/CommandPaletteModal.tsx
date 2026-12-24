import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarCheck,
  CalendarOff,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderArchive,
  FolderKanban,
  FolderOpen,
  Globe,
  HardDrive,
  Headset,
  Hourglass,
  Mail,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Palette,
  PenSquare,
  Search,
  Settings,
  Sparkles,
  StickyNote,
  Users,
  Video,
  X,
  Loader2,
  CornerDownLeft,
} from 'lucide-react';
import { listThreads, ThreadSummary, WorkspaceAuthError } from '../lib/gmailApi';
import {
  DriveFile,
  listDriveFiles,
  listEvents,
  WorkspaceContact,
  WorkspaceEvent,
} from '../lib/workspaceApis';
import { FollowUpItem } from '../lib/followUpService';
import { ThemeId, ZENO_THEMES } from '../lib/themes';

export type PaletteModuleId =
  | 'mail'
  | 'calendar'
  | 'contacts'
  | 'groups'
  | 'tasks'
  | 'drive'
  | 'sheets'
  | 'docs'
  | 'notes'
  | 'chat'
  | 'meet'
  | 'rules'
  | 'threads'
  | 'lifecycle'
  | 'portal'
  | 'support'
  | 'gemini'
  | 'gemini-ia'
  | 'pst'
  | 'whatsapp';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  contacts: WorkspaceContact[];
  followUps: FollowUpItem[];
  currentThemeId: ThemeId;
  myDayOpen: boolean;
  onNavigateModule: (mod: PaletteModuleId) => void;
  onOpenCompose: (to?: string, name?: string) => void;
  onOpenNewCalendarEvent: () => void;
  onOpenNewTask: () => void;
  onOpenDriveFile: (file: DriveFile) => void;
  onOpenThreadInMail: (threadId: string) => void;
  onOpenFollowUpsFolder: () => void;
  onSearchInMail: (query: string) => void;
  onToggleMyDay: () => void;
  onToggleGeminiPanel: () => void;
  onOpenSettings: (section?: 'general' | 'ooo') => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onAuthExpired: () => void;
}

interface PaletteItem {
  id: string;
  section: 'Azioni' | 'Moduli' | 'In attesa' | 'Contatti' | 'Email' | 'Calendar' | 'Drive' | 'Temi';
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  token,
  contacts,
  followUps,
  currentThemeId,
  myDayOpen,
  onNavigateModule,
  onOpenCompose,
  onOpenNewCalendarEvent,
  onOpenNewTask,
  onOpenDriveFile,
  onOpenThreadInMail,
  onOpenFollowUpsFolder,
  onSearchInMail,
  onToggleMyDay,
  onToggleGeminiPanel,
  onOpenSettings,
  onSelectTheme,
  onAuthExpired,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [emailResults, setEmailResults] = useState<ThreadSummary[]>([]);
  const [eventResults, setEventResults] = useState<WorkspaceEvent[]>([]);
  const [driveResults, setDriveResults] = useState<DriveFile[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      setEmailResults([]);
      setEventResults([]);
      setDriveResults([]);
      setSearchingRemote(false);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // Debounced live cross-workspace search (Gmail, Calendar, Drive)
  useEffect(() => {
    if (!open || !token) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setEmailResults([]);
      setEventResults([]);
      setDriveResults([]);
      setSearchingRemote(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearchingRemote(true);

    const timer = window.setTimeout(async () => {
      try {
        const now = new Date();
        const minDate = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
        const maxDate = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();
        const lower = trimmed.toLowerCase();

        const [mailRes, driveRes, calRes] = await Promise.allSettled([
          listThreads(token, { q: trimmed, maxResults: 5 }),
          listDriveFiles(token, trimmed, 'all'),
          listEvents(token, 'primary', minDate, maxDate),
        ]);

        if (searchSeqRef.current !== seq) return;

        for (const res of [mailRes, driveRes, calRes]) {
          if (res.status === 'rejected' && res.reason instanceof WorkspaceAuthError) {
            onAuthExpired();
            return;
          }
        }

        if (mailRes.status === 'fulfilled') {
          setEmailResults(mailRes.value.threads.slice(0, 5));
        } else {
          setEmailResults([]);
        }

        if (driveRes.status === 'fulfilled') {
          setDriveResults(driveRes.value.files.slice(0, 4));
        } else {
          setDriveResults([]);
        }

        if (calRes.status === 'fulfilled') {
          const matchedEvents = calRes.value
            .filter(
              (ev) =>
                (ev.summary || '').toLowerCase().includes(lower) ||
                (ev.location || '').toLowerCase().includes(lower) ||
                (ev.description || '').toLowerCase().includes(lower)
            )
            .slice(0, 4);
          setEventResults(matchedEvents);
        } else {
          setEventResults([]);
        }
      } finally {
        if (searchSeqRef.current === seq) {
          setSearchingRemote(false);
        }
      }
    }, 260);

    return () => window.clearTimeout(timer);
  }, [open, token, query, onAuthExpired]);

  const pendingFollowUpsCount = useMemo(
    () => followUps.filter((f) => f.status === 'waiting' || f.status === 'due').length,
    [followUps]
  );
  const dueFollowUpsCount = useMemo(
    () => followUps.filter((f) => f.status === 'due').length,
    [followUps]
  );

  const staticActions = useMemo<PaletteItem[]>(() => {
    const run = (fn: () => void) => () => {
      onClose();
      fn();
    };

    const actions: PaletteItem[] = [
      {
        id: 'act-new-mail',
        section: 'Azioni',
        title: 'Nuova email',
        subtitle: 'Apri finestra di composizione',
        keywords: 'scrivi composizione nuova mail messaggio',
        icon: <PenSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onOpenCompose()),
      },
      {
        id: 'act-followups',
        section: 'Azioni',
        title: 'In attesa di risposta (Follow-up)',
        subtitle:
          dueFollowUpsCount > 0
            ? `${dueFollowUpsCount} scaduti · ${pendingFollowUpsCount} monitorati`
            : pendingFollowUpsCount > 0
            ? `${pendingFollowUpsCount} email in attesa di risposta`
            : 'Monitora risposte alle email inviate',
        keywords: 'follow-up attesa risposta sollecito promemoria',
        icon: <Hourglass className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
        onSelect: run(() => onOpenFollowUpsFolder()),
      },
      {
        id: 'act-new-event',
        section: 'Azioni',
        title: 'Nuovo evento Calendar',
        subtitle: 'Pianifica riunione o appuntamento',
        keywords: 'calendario appuntamento riunione meet evento',
        icon: <Calendar className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onOpenNewCalendarEvent()),
      },
      {
        id: 'act-new-task',
        section: 'Azioni',
        title: 'Crea attività (Google Tasks)',
        subtitle: 'Aggiungi una nuova attività o promemoria da fare',
        keywords: 'crea nuova attivita task todo cose da fare scadenza',
        icon: <CheckSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onOpenNewTask()),
      },
      {
        id: 'act-myday',
        section: 'Azioni',
        title: myDayOpen ? 'Nascondi "La mia giornata"' : 'Mostra "La mia giornata"',
        subtitle: 'Pannello laterale con impegni e attività di oggi',
        keywords: 'myday giornata oggi agenda pannello',
        icon: <CalendarCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onToggleMyDay()),
      },
      {
        id: 'act-gemini',
        section: 'Azioni',
        title: 'Chiedi a Gemini (Assistente rapido)',
        subtitle: 'Apri pannello AI per posta e calendario',
        keywords: 'ai gemini assistente riassunto scrivi',
        icon: <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onToggleGeminiPanel()),
      },
      {
        id: 'act-ooo',
        section: 'Azioni',
        title: 'Imposta Ferie / Malattia (Fuori Ufficio)',
        subtitle: 'Configura risponditore automatico Gmail',
        keywords: 'ferie malattia assenza out of office ooo risponditore',
        icon: <CalendarOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
        onSelect: run(() => onOpenSettings('ooo')),
      },
      {
        id: 'act-threads',
        section: 'Azioni',
        title: 'Apri Discussioni (Commenti interni)',
        subtitle: 'Discuti privatamente email dei clienti con il team',
        keywords: 'discussioni threads condivisione commenti interni team privati clienti',
        icon: <MessagesSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onNavigateModule('threads')),
      },
      {
        id: 'act-support-ticket',
        section: 'Azioni',
        title: 'Assistenza / Apri ticket IT',
        subtitle: 'Invia richiesta o allegati a helpdesk@gruppoks.it',
        keywords: 'assistenza ticket helpdesk supporto guasto problema it',
        icon: <Headset className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onNavigateModule('support')),
      },
      {
        id: 'act-settings',
        section: 'Azioni',
        title: 'Impostazioni & Firma email',
        subtitle: 'Preferenze, firma HTML, pannelli e timeout',
        keywords: 'impostazioni firma preferenze opzioni',
        icon: <Settings className="h-4 w-4 text-slate-500 dark:text-slate-300" />,
        onSelect: run(() => onOpenSettings('general')),
      },
    ];

    const modules: {
      id: PaletteModuleId;
      title: string;
      subtitle: string;
      keywords: string;
      icon: React.ReactNode;
    }[] = [
      {
        id: 'mail',
        title: 'Vai a Posta',
        subtitle: 'Posta in arrivo, cartelle e ricerche',
        keywords: 'posta email gmail inbox',
        icon: <Mail className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'calendar',
        title: 'Vai a Calendar',
        subtitle: 'Agenda giornaliera, settimanale e mensile',
        keywords: 'calendar calendario agenda',
        icon: <Calendar className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'contacts',
        title: 'Vai a Contatti',
        subtitle: 'Rubrica personale e directory aziendale',
        keywords: 'contatti rubrica persone',
        icon: <Users className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'groups',
        title: 'Vai a Gruppi',
        subtitle: 'Mailing list e gruppi aziendali',
        keywords: 'gruppi mailing list',
        icon: <Users className="h-4 w-4 text-slate-500 dark:text-slate-300" />,
      },
      {
        id: 'tasks',
        title: 'Vai ad Attività (Google Tasks)',
        subtitle: 'Liste attività e scadenze',
        keywords: 'attivita tasks todo cose da fare',
        icon: <CheckSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'drive',
        title: 'Vai a Google Drive',
        subtitle: 'File, cartelle e condivisioni',
        keywords: 'drive file documenti cartelle',
        icon: <HardDrive className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'sheets',
        title: 'Vai a Google Fogli',
        subtitle: 'Fogli di calcolo e Mail Merge',
        keywords: 'fogli sheets excel tabelle',
        icon: <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
      },
      {
        id: 'docs',
        title: 'Vai a Google Documenti',
        subtitle: 'Documenti e testi condivisi',
        keywords: 'documenti docs word',
        icon: <FileText className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'notes',
        title: 'Vai a Note condivise',
        subtitle: 'Appunti veloci del team',
        keywords: 'note appunti bloc notes',
        icon: <StickyNote className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
      },
      {
        id: 'threads',
        title: 'Vai a Discussioni',
        subtitle: 'Condivisione email e commenti interni del team',
        keywords: 'discussioni threads condivisione commenti interni team clienti discussione',
        icon: <MessagesSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'lifecycle',
        title: 'Vai a Progetti',
        subtitle: 'Progetti multi-email, documenti Drive ed Email Lifecycle',
        keywords: 'progetti commesse lifecycle pratiche offerte stato aperto chiuso',
        icon: <FolderKanban className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'chat',
        title: 'Vai a Google Chat',
        subtitle: 'Spazi e messaggi diretti aziendali',
        keywords: 'chat messaggi spazi team',
        icon: <MessageSquare className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'meet',
        title: 'Vai a Google Meet',
        subtitle: 'Stanze video e link riunione',
        keywords: 'meet videochiamata call riunione',
        icon: <Video className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'rules',
        title: 'Vai a Regole automatiche',
        subtitle: 'Filtri Gmail automatici in ingresso',
        keywords: 'regole filtri automazione',
        icon: <Filter className="h-4 w-4 text-slate-500 dark:text-slate-300" />,
      },
      {
        id: 'portal',
        title: 'Vai a Portale (ced.gruppoks.it)',
        subtitle: 'Pagine aziendali, applicazioni AppSheet e strumenti',
        keywords: 'portale ced gruppoks appsheet intranet applicazioni azienda',
        icon: <Globe className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'support',
        title: 'Vai ad Assistenza (Ticket)',
        subtitle: 'Apri e gestisci ticket per helpdesk@gruppoks.it',
        keywords: 'assistenza ticket helpdesk supporto it guasto',
        icon: <Headset className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'gemini',
        title: 'Vai a Zeno tools',
        subtitle: 'Strumenti AI sulle email e analisi Workspace',
        keywords: 'zeno tools gemini ai workspace chat',
        icon: <Sparkles className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'gemini-ia',
        title: 'Vai a Gemini IA',
        subtitle: 'Apri gemini.google.com in una nuova scheda',
        keywords: 'gemini ia launcher esterno google ai',
        icon: <ExternalLink className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      },
      {
        id: 'pst',
        title: 'Vai ad Archivio .PST',
        subtitle: 'Lettore locale archivi storici Outlook .PST',
        keywords: 'pst outlook archivio vecchio locale',
        icon: <FolderArchive className="h-4 w-4 text-slate-500 dark:text-slate-300" />,
      },
      {
        id: 'whatsapp',
        title: 'Vai a WhatsApp',
        subtitle: 'Ponte invio messaggi WhatsApp',
        keywords: 'whatsapp wa messaggi telefono',
        icon: <MessageCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
      },
    ];

    const moduleItems: PaletteItem[] = modules.map((m) => ({
      id: `mod-${m.id}`,
      section: 'Moduli',
      title: m.title,
      subtitle: m.subtitle,
      keywords: `apri vai ${m.keywords}`,
      icon: m.icon,
      onSelect: run(() => onNavigateModule(m.id)),
    }));

    const themeItems: PaletteItem[] = ZENO_THEMES.map((t) => ({
      id: `theme-${t.id}`,
      section: 'Temi',
      title: `Tema: ${t.name}`,
      subtitle: t.id === currentThemeId ? 'Attivo ora' : 'Applica tema grafico',
      keywords: `tema colori stile aspetto ${t.name} ${t.isDark ? 'dark scuro' : 'light chiaro'}`,
      icon: (
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-slate-300 dark:border-slate-600"
          style={{ backgroundColor: t.accent }}
        />
      ),
      onSelect: run(() => onSelectTheme(t.id)),
    }));

    return [...actions, ...moduleItems, ...themeItems];
  }, [
    currentThemeId,
    dueFollowUpsCount,
    myDayOpen,
    onClose,
    onNavigateModule,
    onOpenCompose,
    onOpenFollowUpsFolder,
    onOpenNewCalendarEvent,
    onOpenNewTask,
    onOpenSettings,
    onSelectTheme,
    onToggleGeminiPanel,
    onToggleMyDay,
    pendingFollowUpsCount,
  ]);

  const allVisibleItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const run = (fn: () => void) => () => {
      onClose();
      fn();
    };

    if (!q) {
      // Empty query: show top actions + active follow-ups (if any) + primary modules
      const dueFollowUpRows: PaletteItem[] = followUps
        .filter((f) => f.status === 'due' || f.status === 'waiting')
        .slice(0, 3)
        .map((f) => ({
          id: `fup-quick-${f.id}`,
          section: 'In attesa',
          title: f.subject,
          subtitle: `${f.status === 'due' ? 'Scaduto' : 'In attesa'} · A: ${f.to}`,
          icon: (
            <Hourglass
              className={`h-4 w-4 ${
                f.status === 'due'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            />
          ),
          onSelect: run(() => onOpenThreadInMail(f.threadId)),
        }));

      const quickActions = staticActions.filter((a) => a.section === 'Azioni');
      const topModules = staticActions.filter((a) => a.section === 'Moduli').slice(0, 6);
      return [...quickActions, ...dueFollowUpRows, ...topModules];
    }

    const terms = q.split(/\s+/).filter(Boolean);
    const matchesText = (haystack: string) => terms.every((term) => haystack.includes(term));

    const matchedStatic = staticActions.filter((item) => {
      // Only show themes when user mentions tema/theme/dark/chiaro/color or matches theme name directly
      const hay = `${item.title} ${item.subtitle || ''} ${item.keywords || ''}`.toLowerCase();
      return matchesText(hay);
    });

    const matchedFollowUps: PaletteItem[] = followUps
      .filter((f) => matchesText(`${f.subject} ${f.to} follow-up attesa`.toLowerCase()))
      .slice(0, 4)
      .map((f) => ({
        id: `fup-${f.id}`,
        section: 'In attesa',
        title: f.subject,
        subtitle: `${f.status === 'due' ? 'Scaduto' : f.status === 'replied' ? 'Risposta ricevuta' : 'In attesa'} · ${f.to}`,
        icon: <Hourglass className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
        onSelect: run(() => onOpenThreadInMail(f.threadId)),
      }));

    const contactPhraseMatch = q.match(
      /^(?:nuova\s+(?:email|mail)|scrivi|invia(?:\s+(?:email|mail))?|email|mail)\s+(?:a|per)\s*(.*)$/i
    );
    const contactTerms = contactPhraseMatch
      ? contactPhraseMatch[1].trim().split(/\s+/).filter(Boolean)
      : terms;

    const matchedContacts: PaletteItem[] = contacts
      .filter((c) => {
        if (!c.email) return false;
        const hay = `${c.name || ''} ${c.email} ${c.organization || ''}`.toLowerCase();
        if (contactPhraseMatch && contactTerms.length === 0) return true;
        return contactTerms.every((term) => hay.includes(term));
      })
      .slice(0, 5)
      .map((c) => ({
        id: `contact-${c.email}`,
        section: 'Contatti',
        title: c.name ? `Scrivi a ${c.name}` : `Scrivi a ${c.email}`,
        subtitle: c.organization ? `${c.email} · ${c.organization}` : c.email,
        icon: <Users className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onOpenCompose(c.email, c.name)),
      }));

    const matchedEmails: PaletteItem[] = emailResults.map((t) => ({
      id: `mail-${t.id}`,
      section: 'Email',
      title: t.lastMessage.subject || '(senza oggetto)',
      subtitle: `${t.lastMessage.fromName || t.lastMessage.fromEmail} · ${new Date(
        t.lastMessage.internalDate
      ).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })}`,
      icon: <Mail className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
      onSelect: run(() => onOpenThreadInMail(t.id)),
    }));

    const matchedEvents: PaletteItem[] = eventResults.map((ev) => {
      const startIso = ev.start?.dateTime || ev.start?.date || '';
      const when = startIso
        ? new Date(startIso).toLocaleString('it-IT', {
            day: '2-digit',
            month: 'short',
            ...(ev.start?.dateTime ? { hour: '2-digit', minute: '2-digit' } : {}),
          })
        : '';
      return {
        id: `ev-${ev.id}`,
        section: 'Calendar',
        title: ev.summary || '(Evento senza titolo)',
        subtitle: [when, ev.location].filter(Boolean).join(' · '),
        icon: <Calendar className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
        onSelect: run(() => onNavigateModule('calendar')),
      };
    });

    const matchedDrive: PaletteItem[] = driveResults.map((df) => ({
      id: `drv-${df.id}`,
      section: 'Drive',
      title: df.name,
      subtitle: 'Apri in Zeno Drive',
      icon: <FolderOpen className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
      onSelect: run(() => onOpenDriveFile(df)),
    }));

    const searchInMailFallback: PaletteItem[] =
      query.trim().length >= 2
        ? [
            {
              id: 'search-mail-query',
              section: 'Azioni',
              title: `Cerca "${query.trim()}" in tutta la Posta`,
              subtitle: 'Filtra i messaggi Gmail con questa query',
              icon: <Search className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />,
              onSelect: run(() => onSearchInMail(query.trim())),
            },
          ]
        : [];

    // Prioritize Actions/Modules/Contacts/Emails/Calendar/Drive/FollowUps/Themes
    const nonThemeStatic = matchedStatic.filter((s) => s.section !== 'Temi');
    const themeStatic = matchedStatic.filter((s) => s.section === 'Temi').slice(0, 4);

    return [
      ...nonThemeStatic,
      ...matchedContacts,
      ...matchedEmails,
      ...matchedEvents,
      ...matchedDrive,
      ...matchedFollowUps,
      ...themeStatic,
      ...searchInMailFallback,
    ];
  }, [
    contacts,
    driveResults,
    emailResults,
    eventResults,
    followUps,
    onClose,
    onNavigateModule,
    onOpenCompose,
    onOpenDriveFile,
    onOpenThreadInMail,
    onSearchInMail,
    query,
    staticActions,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = itemRefs.current.get(activeIndex);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (allVisibleItems.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % allVisibleItems.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + allVisibleItems.length) % allVisibleItems.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = allVisibleItems[activeIndex];
        if (item) item.onSelect();
      }
    },
    [activeIndex, allVisibleItems, onClose]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 px-3 pt-[10vh] backdrop-blur-xs sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette Zeno"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        onKeyDown={handleKeyDown}
        className="flex max-h-[76vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {/* Search Header */}
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          {searchingRemote ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca azioni, email, contatti, Calendar, Drive o temi..."
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Pulisci testo"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="hidden rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 hover:bg-slate-100 sm:inline-block dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            Esc
          </button>
        </div>

        {/* Results List */}
        <div className="zeno-scroll min-h-0 flex-1 overflow-y-auto py-2">
          {allVisibleItems.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <Palette className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-700" />
              <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Nessun risultato trovato per “{query}”
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Prova a scrivere un’azione, un contatto, un oggetto email o il nome di un modulo.
              </p>
            </div>
          ) : (
            (() => {
              let lastSection: string | null = null;
              return allVisibleItems.map((item, idx) => {
                const showSectionHeader = item.section !== lastSection;
                lastSection = item.section;
                const active = idx === activeIndex;
                return (
                  <React.Fragment key={item.id}>
                    {showSectionHeader && (
                      <div className="px-4 pb-1 pt-2.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                        {item.section}
                      </div>
                    )}
                    <button
                      ref={(el) => {
                        if (el) itemRefs.current.set(idx, el);
                        else itemRefs.current.delete(idx);
                      }}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onSelect}
                      className={`mx-2 flex w-[calc(100%-1rem)] items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                        active
                          ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                          : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{item.title}</p>
                          {item.subtitle && (
                            <p
                              className={`truncate text-[11px] ${
                                active
                                  ? 'text-[#0F6CBD]/80 dark:text-[#479EF5]/80'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {item.subtitle}
                            </p>
                          )}
                        </div>
                      </div>
                      {active && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      )}
                    </button>
                  </React.Fragment>
                );
              });
            })()
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-400">
          <span>Comandi rapidi, email, contatti, Calendar e Drive</span>
          <span className="hidden font-mono tabular-nums sm:inline">
            ↑↓ Naviga · ↵ Esegui · Esc Chiudi
          </span>
        </div>
      </div>
    </div>
  );
};
