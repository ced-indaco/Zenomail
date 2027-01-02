import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Building2,
  ChevronRight,
  FileSpreadsheet,
  Inbox,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  extractContactsFromSavedPstArchives,
  ImportableContact,
  parseCsvContacts,
  parseVcfContacts,
} from '../lib/contactImporter';
import {
  createContact,
  deleteContact,
  getContactEmails,
  getContactPhones,
  WorkspaceContact,
} from '../lib/workspaceApis';
import { listThreads, ThreadSummary, WorkspaceAuthError } from '../lib/gmailApi';
import { normalizeEmailKey, PRESENCE_META, ZenoPresenceStatus } from '../lib/presenceService';
import { normalizeCanonicalEmail, normalizeRawEmail } from '../lib/contactDetection';
import { ContactEditModal, ContactEditTarget } from './ContactEditModal';
import {
  ContactContextSections,
  ContactThreadModal,
  ContactThreadModalTarget,
} from './ContactContextSections';
import { UserAvatar } from './UserAvatar';

interface ContactsViewProps {
  token: string;
  userEmail?: string;
  isMobile?: boolean;
  contacts: WorkspaceContact[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onComposeTo: (email: string, name?: string) => void;
  onStartChat?: (email: string, name?: string) => void;
  onOpenThreadInMail?: (threadId: string) => void;
  onSearchInMail?: (query: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  presenceByEmail?: Record<string, ZenoPresenceStatus>;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  token,
  userEmail = '',
  isMobile = false,
  contacts,
  loading,
  onRefresh,
  onComposeTo,
  onStartChat,
  onOpenThreadInMail,
  onSearchInMail,
  onAuthExpired,
  onNotify,
  presenceByEmail,
}) => {
  const [tab, setTab] = useState<'all' | 'personal' | 'directory'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<WorkspaceContact | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [editTarget, setEditTarget] = useState<ContactEditTarget | null>(null);

  // Recent exchanged emails with selected contact
  const [recentThreads, setRecentThreads] = useState<ThreadSummary[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);

  const [givenName, setGivenName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [jobTitle, setJobTitle] = useState('');

  // Bulk import state
  const [importOpen, setImportOpen] = useState(false);
  const [importCandidates, setImportCandidates] = useState<ImportableContact[]>([]);
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);
  const [skippedDuplicateCount, setSkippedDuplicateCount] = useState(0);
  const [scanningSource, setScanningSource] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
    imported: number;
  } | null>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const [mutating, setMutating] = useState(false);

  const selectedEmail = (selected?.email || '').trim();
  const selectedAllEmails = getContactEmails(selected);
  const selectedAllEmailsKey = selectedAllEmails.map((e) => e.toLowerCase()).join('|');

  const fetchRecentContactThreads = useCallback(
    async (contactEmails: string | string[], signal?: AbortSignal) => {
      const list = (Array.isArray(contactEmails) ? contactEmails : [contactEmails])
        .map((e) => e.trim())
        .filter(Boolean);
      const unique = Array.from(new Set(list.map((e) => e.toLowerCase()))).slice(0, 6);
      if (unique.length === 0) {
        setRecentThreads([]);
        setThreadsError(null);
        return;
      }
      const queryExpr = unique.map((e) => `from:${e} OR to:${e}`).join(' OR ');
      setLoadingThreads(true);
      setThreadsError(null);
      try {
        const res = await listThreads(token, {
          q: `(${queryExpr})`,
          maxResults: 8,
          signal,
        });
        if (!signal?.aborted) {
          setRecentThreads(res.threads);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof WorkspaceAuthError) {
          onAuthExpired();
        } else if (!signal?.aborted) {
          setThreadsError(
            err instanceof Error
              ? err.message
              : 'Impossibile caricare le ultime email scambiate.'
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingThreads(false);
        }
      }
    },
    [token, onAuthExpired]
  );

  useEffect(() => {
    const queryEmails = selectedAllEmailsKey ? selectedAllEmailsKey.split('|') : [];
    if (queryEmails.length === 0) {
      setRecentThreads([]);
      setThreadsError(null);
      setLoadingThreads(false);
      return;
    }
    const controller = new AbortController();
    void fetchRecentContactThreads(queryEmails, controller.signal);
    return () => {
      controller.abort();
    };
  }, [selectedAllEmailsKey, fetchRecentContactThreads]);

  const existingEmailSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of contacts) {
      for (const e of getContactEmails(c)) {
        if (e) s.add(e.trim().toLowerCase());
      }
    }
    return s;
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (tab !== 'all' && c.source !== tab) return false;
      if (!q) return true;
      const allEmails = getContactEmails(c);
      const allPhones = getContactPhones(c);
      return (
        c.name.toLowerCase().includes(q) ||
        allEmails.some((e) => e.toLowerCase().includes(q)) ||
        allPhones.some((p) => p.toLowerCase().includes(q)) ||
        (c.organization || '').toLowerCase().includes(q)
      );
    });
  }, [contacts, tab, search]);

  const [threadModalTarget, setThreadModalTarget] = useState<ContactThreadModalTarget | null>(null);

  useEffect(() => {
    const PENDING_KEY = 'zeno_pending_contact_selection';
    const applyPendingSelection = () => {
      let raw: string | null = null;
      try {
        raw = sessionStorage.getItem(PENDING_KEY);
      } catch {
        return;
      }
      if (!raw) return;

      let payload: {
        email?: string;
        resourceName?: string;
        name?: string;
        nonce?: number;
      } | null = null;
      try {
        payload = JSON.parse(raw);
      } catch {
        try {
          sessionStorage.removeItem(PENDING_KEY);
        } catch {
          // ignore
        }
        return;
      }

      const nonce = typeof payload?.nonce === 'number' ? payload.nonce : 0;
      if (!nonce || Date.now() - nonce > 15_000) {
        try {
          sessionStorage.removeItem(PENDING_KEY);
        } catch {
          // ignore
        }
        return;
      }

      const targetRes = (payload?.resourceName || '').trim();
      const targetEmailExact = normalizeRawEmail(payload?.email);
      const targetEmailCanon = normalizeCanonicalEmail(payload?.email);

      let match: WorkspaceContact | undefined;
      if (targetRes) {
        match = contacts.find((c) => c.resourceName === targetRes);
      }
      if (!match && (targetEmailExact || targetEmailCanon)) {
        match = contacts.find((c) =>
          getContactEmails(c).some((rawEmail) => {
            const exact = normalizeRawEmail(rawEmail);
            const canon = normalizeCanonicalEmail(rawEmail);
            return Boolean(
              (targetEmailExact && exact === targetEmailExact) ||
                (targetEmailCanon && canon === targetEmailCanon)
            );
          })
        );
      }

      if (match) {
        setSelected(match);
        try {
          sessionStorage.removeItem(PENDING_KEY);
        } catch {
          // ignore
        }
      }
    };

    applyPendingSelection();
    window.addEventListener('zeno-preselect-contact', applyPendingSelection);
    return () => {
      window.removeEventListener('zeno-preselect-contact', applyPendingSelection);
    };
  }, [contacts]);

  const applyImportCandidates = (raw: ImportableContact[]) => {
    const seen = new Set<string>();
    const uniqueNew: ImportableContact[] = [];
    let skipped = 0;

    for (const item of raw) {
      const emailKey = item.email.trim().toLowerCase();
      if (emailKey) {
        if (existingEmailSet.has(emailKey) || seen.has(emailKey)) {
          skipped++;
          continue;
        }
        seen.add(emailKey);
      }
      uniqueNew.push(item);
    }

    setImportCandidates(uniqueNew);
    setSelectedImportIds(uniqueNew.map((c) => c.id));
    setSkippedDuplicateCount(skipped);
  };

  const handleImportFile = async (file: File) => {
    setScanningSource(true);
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith('.vcf')
        ? parseVcfContacts(text)
        : parseCsvContacts(text);
      if (parsed.length === 0) {
        onNotify('Nessun contatto valido riconosciuto nel file selezionato.', 'error');
      }
      applyImportCandidates(parsed);
    } catch {
      onNotify('Impossibile leggere il file selezionato.', 'error');
    } finally {
      setScanningSource(false);
    }
  };

  const handleScanLocalPst = async () => {
    setScanningSource(true);
    try {
      const extracted = await extractContactsFromSavedPstArchives();
      if (extracted.length === 0) {
        onNotify(
          'Nessun archivio .PST salvato localmente o nessun indirizzo email trovato.',
          'error'
        );
      }
      applyImportCandidates(extracted);
    } catch {
      onNotify('Errore durante la scansione degli archivi .PST.', 'error');
    } finally {
      setScanningSource(false);
    }
  };

  const handleRunBulkImport = async () => {
    if (mutating) return;
    const chosen = importCandidates.filter((c) => selectedImportIds.includes(c.id));
    if (chosen.length === 0) return;

    setMutating(true);
    setBulkProgress({ done: 0, total: chosen.length, imported: 0 });
    let imported = 0;

    try {
      for (let i = 0; i < chosen.length; i++) {
        const c = chosen[i];
        try {
          await createContact(token, {
            givenName: c.givenName || c.email.split('@')[0],
            familyName: c.familyName,
            email: c.email,
            phone: c.phone,
            organization: c.organization,
            jobTitle: c.jobTitle,
          });
          imported++;
        } catch (err) {
          if (err instanceof WorkspaceAuthError) throw err;
        }
        setBulkProgress({ done: i + 1, total: chosen.length, imported });
      }
      onNotify(`${imported} contatti importati in Google Contacts.`, 'success');
      await onRefresh();
      setImportOpen(false);
      setImportCandidates([]);
      setSelectedImportIds([]);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setImportOpen(false);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Importazione contatti non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
      setBulkProgress(null);
    }
  };

  const handleCreateContactNow = async () => {
    if (mutating || (!givenName.trim() && !email.trim())) return;
    setMutating(true);
    try {
      await createContact(token, {
        givenName: givenName.trim(),
        familyName: familyName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        organization: organization.trim(),
        jobTitle: jobTitle.trim(),
      });
      onNotify('Contatto aggiunto a Google Contacts.', 'success');
      setShowNew(false);
      setGivenName('');
      setFamilyName('');
      setEmail('');
      setPhone('');
      setOrganization('');
      setJobTitle('');
      await onRefresh();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione contatti non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteContactNow = async (contact: WorkspaceContact) => {
    if (mutating) return;
    setMutating(true);
    try {
      await deleteContact(token, contact.resourceName);
      onNotify('Contatto eliminato da Google Contacts.', 'success');
      setSelected(null);
      await onRefresh();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione contatti non riuscita.', 'error');
      }
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Toolbar */}
      {isMobile ? (
        !selected && (
          <div className="shrink-0 space-y-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditTarget({ email: '', name: '' })}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 text-xs font-semibold text-white"
                >
                  <UserPlus className="h-4 w-4" />
                  Nuovo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportOpen(true);
                    setImportCandidates([]);
                    setSelectedImportIds([]);
                    setSkippedDuplicateCount(0);
                    setBulkProgress(null);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-[#0F6CBD] dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importa
                </button>
              </div>
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                aria-label="Aggiorna contatti"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca nome, email o azienda..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {[
                { id: 'all' as const, label: 'Tutti' },
                { id: 'personal' as const, label: 'Personali' },
                { id: 'directory' as const, label: 'Azienda' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`h-8 rounded-md text-xs font-semibold transition-colors ${
                    tab === item.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setEditTarget({ email: '', name: '' })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <UserPlus className="h-4 w-4" />
              Nuovo contatto
            </button>

            <button
              type="button"
              onClick={() => {
                setImportOpen(true);
                setImportCandidates([]);
                setSelectedImportIds([]);
                setSkippedDuplicateCount(0);
                setBulkProgress(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
            >
              <Upload className="h-3.5 w-3.5" />
              Importa contatti
            </button>

            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {[
                { id: 'all' as const, label: 'Tutti' },
                { id: 'personal' as const, label: 'Personali' },
                { id: 'directory' as const, label: 'Directory Workspace' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    tab === item.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca nome, email o azienda..."
                className="w-60 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Aggiorna
            </button>
          </div>
        </div>
      )}

      {/* Content Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`zeno-scroll overflow-y-auto bg-white dark:bg-slate-900 ${
            isMobile
              ? selected
                ? 'hidden'
                : 'w-full flex-1'
              : 'w-full border-r border-slate-200 dark:border-slate-800 md:w-96'
          }`}
        >
          {loading && filtered.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <Users className="h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
                Nessun contatto trovato
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Prova a cambiare filtro oppure aggiungi o importa contatti aziendali.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((c) => {
                const isSelected = selected?.resourceName === c.resourceName && selected?.email === c.email;
                const initials = c.name
                  .split(' ')
                  .slice(0, 2)
                  .map((p) => p[0])
                  .join('')
                  .toUpperCase();
                return (
                  <div
                    key={`${c.source}-${c.resourceName}-${c.email}`}
                    className={`group flex w-full items-center gap-2 pr-2 transition-colors ${
                      isSelected
                        ? 'bg-sky-50/90 dark:bg-sky-950/50'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(c)}
                      className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                    >
                      <UserAvatar
                        name={c.name}
                        email={c.email}
                        photoUrl={c.photoUrl}
                        contacts={contacts}
                        presenceStatus={
                          c.email && presenceByEmail
                            ? presenceByEmail[normalizeEmailKey(c.email)]
                            : undefined
                        }
                        size="lg"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {c.name}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {c.email || c.phone || c.organization || 'Nessun recapito'}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {c.source === 'directory' ? 'Azienda' : 'Personale'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(c);
                        setEditTarget({ contact: c });
                      }}
                      title={
                        c.source === 'personal'
                          ? 'Modifica contatto'
                          : 'Modifica / salva nei personali'
                      }
                      className="shrink-0 rounded-lg p-1.5 text-slate-400 opacity-70 hover:bg-white hover:text-[#0F6CBD] group-hover:opacity-100 dark:hover:bg-slate-800 dark:hover:text-[#479EF5]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Contact Detail Inspector */}
        <div
          className={
            isMobile
              ? selected
                ? 'flex min-w-0 flex-1 flex-col overflow-hidden'
                : 'hidden'
              : 'hidden flex-1 overflow-y-auto p-8 md:block'
          }
        >
          {isMobile && selected && (
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-4 w-4" />
                Tutti i contatti
              </button>
              <span className="text-[11px] font-medium text-slate-400">
                {selected.source === 'directory' ? 'Azienda' : 'Personale'}
              </span>
            </div>
          )}
          <div className={isMobile ? 'zeno-scroll flex-1 overflow-y-auto p-3 pb-6' : ''}>
          {selected ? (
            <div
              className={`mx-auto max-w-xl rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
                isMobile ? 'p-4' : 'p-6'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  {selected.photoUrl ? (
                    <img
                      src={selected.photoUrl}
                      alt={selected.name}
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#0F6CBD]/10 text-lg font-bold text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                      {selected.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                        {selected.name}
                      </h2>
                      {selected.email && presenceByEmail?.[normalizeEmailKey(selected.email)] && (() => {
                        const meta =
                          PRESENCE_META[presenceByEmail[normalizeEmailKey(selected.email)]];
                        return (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: meta.bgColor,
                              color: meta.textColor,
                              borderColor: meta.borderColor,
                            }}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: meta.dotColor }}
                            />
                            {meta.label}
                          </span>
                        );
                      })()}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {[selected.jobTitle, selected.organization].filter(Boolean).join(' · ') ||
                        (selected.source === 'directory' ? 'Directory Workspace' : 'Contatto personale')}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditTarget({ contact: selected })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    {selected.source === 'personal' ? 'Modifica' : 'Modifica / Copia'}
                  </button>
                  {selected.email &&
                    onStartChat &&
                    (!userEmail ||
                      normalizeEmailKey(selected.email) !== normalizeEmailKey(userEmail)) &&
                    presenceByEmail?.[normalizeEmailKey(selected.email)] === 'online' && (
                      <button
                        type="button"
                        onClick={() => onStartChat(selected.email, selected.name)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 whitespace-nowrap shrink-0 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                        title={`Avvia chat su Google Chat con ${selected.name || selected.email}`}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Avvia chat
                      </button>
                    )}
                  {selected.email && (
                    <button
                      type="button"
                      onClick={() => onComposeTo(selected.email, selected.name)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Invia email
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-6 space-y-3 border-t border-slate-200 pt-5 text-sm dark:border-slate-800">
                {getContactEmails(selected).length > 0 && (
                  <div className="space-y-2">
                    {getContactEmails(selected).map((addr, idx, arr) => (
                      <div key={`sel-email-${addr.toLowerCase()}`} className="flex flex-wrap items-center gap-2.5">
                        <Mail className="h-4 w-4 shrink-0 text-slate-400" />
                        <span className="break-all text-slate-800 dark:text-slate-200">{addr}</span>
                        {idx === 0 && arr.length > 1 && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                            Primario
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {getContactPhones(selected).length > 0 && (
                  <div className="space-y-2">
                    {getContactPhones(selected).map((num, idx, arr) => (
                      <div key={`sel-phone-${num}`} className="flex flex-wrap items-center gap-2.5">
                        <Phone className="h-4 w-4 shrink-0 text-slate-400" />
                        <span className="font-mono text-slate-800 dark:text-slate-200">{num}</span>
                        {idx === 0 && arr.length > 1 && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
                            Primario
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {selected.organization && (
                  <div className="flex items-center gap-3">
                    <Building2 className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="text-slate-800 dark:text-slate-200">
                      {selected.organization}
                    </span>
                  </div>
                )}
              </div>

              {/* Recent Exchanged Emails */}
              {selected.email && (
                <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Inbox className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        Ultime email scambiate
                      </h3>
                      {!loadingThreads && recentThreads.length > 0 && (
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                          {recentThreads.length}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={loadingThreads}
                        onClick={() => void fetchRecentContactThreads(selected.email)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        title="Aggiorna email scambiate"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${loadingThreads ? 'animate-spin' : ''}`}
                        />
                        Aggiorna
                      </button>
                      {onSearchInMail && (
                        <button
                          type="button"
                          onClick={() => {
                            const expr = selectedAllEmails
                              .slice(0, 6)
                              .map((e) => `from:${e.trim()} OR to:${e.trim()}`)
                              .join(' OR ');
                            if (expr) onSearchInMail(`(${expr})`);
                          }}
                          className="text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                        >
                          Vedi tutte in Posta
                        </button>
                      )}
                    </div>
                  </div>

                  {loadingThreads ? (
                    <div className="space-y-2">
                      {Array.from({ length: 3 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                        />
                      ))}
                    </div>
                  ) : threadsError ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                      <p>{threadsError}</p>
                      <button
                        type="button"
                        onClick={() => void fetchRecentContactThreads(selectedAllEmails)}
                        className="mt-1.5 font-semibold underline"
                      >
                        Riprova
                      </button>
                    </div>
                  ) : recentThreads.length === 0 ? (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      Nessuno scambio email recente trovato con questo contatto.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-slate-50/40 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
                      {recentThreads.map((t) => {
                        const last = t.lastMessage;
                        const contactEmailSet = new Set(
                          selectedAllEmails.map((e) => e.trim().toLowerCase())
                        );
                        const isFromContact = contactEmailSet.has(
                          (last.fromEmail || '').trim().toLowerCase()
                        );
                        const dateLabel = last.internalDate
                          ? new Date(last.internalDate).toLocaleDateString('it-IT', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })
                          : '';
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setThreadModalTarget({
                                threadId: t.id,
                                fallbackSubject: last.subject || '',
                              });
                            }}
                            className="flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-white dark:hover:bg-slate-800/70"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                {t.isUnread && (
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full bg-[#0F6CBD] dark:bg-[#479EF5]"
                                    title="Non letto"
                                  />
                                )}
                                <p
                                  className={`truncate text-xs ${
                                    t.isUnread
                                      ? 'font-bold text-slate-900 dark:text-white'
                                      : 'font-semibold text-slate-800 dark:text-slate-100'
                                  }`}
                                >
                                  {last.subject || '(Senza oggetto)'}
                                </p>
                                {t.messageCount > 1 && (
                                  <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                                    {t.messageCount}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-medium text-slate-600 dark:text-slate-300">
                                  {isFromContact ? 'Ricevuta' : 'Inviata'}
                                </span>
                                {(last.snippet || t.snippet) &&
                                  ` · ${last.snippet || t.snippet}`}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1 pt-0.5 text-[11px] text-slate-400">
                              <span className="font-mono tabular-nums">{dateLabel}</span>
                              <ChevronRight className="h-3.5 w-3.5" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <ContactContextSections
                contact={selected}
                allContacts={contacts}
                recentThreads={recentThreads}
                token={token}
                userEmail={userEmail}
                onOpenThreadInMail={onOpenThreadInMail}
                onOpenThreadModal={setThreadModalTarget}
                onAuthExpired={onAuthExpired}
              />

              {selected.source === 'personal' && (
                <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void handleDeleteContactNow(selected)}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Elimina contatto
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center text-slate-400">
              <Users className="h-12 w-12 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
                Seleziona un contatto per visualizzare la scheda completa
              </p>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* Bulk Contact Import Modal */}
      {importOpen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 ${
            isMobile ? 'p-0' : 'p-4'
          }`}
        >
          <div
            className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 ${
              isMobile
                ? 'h-dvh-screen pt-safe pb-safe rounded-none border-0'
                : 'max-h-[90vh] max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Importazione massiva contatti in Google Contacts
                </h3>
              </div>
              <button
                type="button"
                disabled={mutating}
                onClick={() => setImportOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={scanningSource || mutating}
                  onClick={() => importFileInputRef.current?.click()}
                  className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-[#479EF5]"
                >
                  <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Carica file .CSV o .VCF (vCard)
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Supporta esportazioni da Outlook, Excel, Thunderbird o rubrica macOS/iCloud.
                    </p>
                  </div>
                </button>
                <input
                  ref={importFileInputRef}
                  type="file"
                  accept=".csv,.vcf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportFile(f);
                    if (importFileInputRef.current) importFileInputRef.current.value = '';
                  }}
                />

                <button
                  type="button"
                  disabled={scanningSource || mutating}
                  onClick={handleScanLocalPst}
                  className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:border-[#0F6CBD] hover:bg-sky-50/50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-[#479EF5]"
                >
                  <Archive className="mt-0.5 h-5 w-5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Estrai da archivi .PST locali
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Raccoglie mittenti e destinatari dagli archivi .PST già caricati in Zeno.
                    </p>
                  </div>
                </button>
              </div>

              {scanningSource && (
                <div className="flex items-center justify-center gap-2 py-6 text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-[#0F6CBD]" />
                  Analisi contatti in corso...
                </div>
              )}

              {!scanningSource && importCandidates.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {importCandidates.length} nuovi contatti pronti (
                      {skippedDuplicateCount > 0
                        ? `${skippedDuplicateCount} già presenti saltati`
                        : 'nessun duplicato'}
                      )
                    </span>
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => {
                        if (selectedImportIds.length === importCandidates.length) {
                          setSelectedImportIds([]);
                        } else {
                          setSelectedImportIds(importCandidates.map((c) => c.id));
                        }
                      }}
                      className="font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      {selectedImportIds.length === importCandidates.length
                        ? 'Deseleziona tutti'
                        : 'Seleziona tutti'}
                    </button>
                  </div>

                  <div className="zeno-scroll max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="w-8 px-3 py-2" />
                          <th className="px-3 py-2">Nome</th>
                          <th className="px-3 py-2">Email</th>
                          <th className="px-3 py-2">Azienda / Telefono</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {importCandidates.map((c) => {
                          const checked = selectedImportIds.includes(c.id);
                          return (
                            <tr
                              key={c.id}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                            >
                              <td className="px-3 py-2">
                                <input
                                  type="checkbox"
                                  disabled={mutating}
                                  checked={checked}
                                  onChange={(e) => {
                                    setSelectedImportIds((prev) =>
                                      e.target.checked
                                        ? [...prev, c.id]
                                        : prev.filter((id) => id !== c.id)
                                    );
                                  }}
                                  className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                                />
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                                {[c.givenName, c.familyName].filter(Boolean).join(' ') || '—'}
                              </td>
                              <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                                {c.email || '—'}
                              </td>
                              <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                                {[c.organization, c.phone].filter(Boolean).join(' · ') || '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {bulkProgress && (
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900/60 dark:bg-sky-950/30">
                  <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                      Importazione in Google Contacts: {bulkProgress.done} / {bulkProgress.total}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      {bulkProgress.imported} salvati
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-[#0F6CBD] transition-all"
                      style={{
                        width: `${Math.round(
                          (bulkProgress.done / Math.max(1, bulkProgress.total)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedImportIds.length} contatti selezionati
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => setImportOpen(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
                >
                  Chiudi
                </button>
                <button
                  type="button"
                  disabled={mutating || selectedImportIds.length === 0}
                  onClick={() => void handleRunBulkImport()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Importa selezionati
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Contact Modal */}
      {showNew && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Nuovo contatto Google
              </h3>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={givenName}
                  onChange={(e) => setGivenName(e.target.value)}
                  placeholder="Nome"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={familyName}
                  onChange={(e) => setFamilyName(e.target.value)}
                  placeholder="Cognome"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email aziendale"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Telefono"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="Azienda"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Ruolo"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={mutating || (!givenName.trim() && !email.trim())}
                onClick={() => void handleCreateContactNow()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Salva contatto
              </button>
            </div>
          </div>
        </div>
      )}

      <ContactEditModal
        open={editTarget !== null}
        token={token}
        target={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={async (saved) => {
          setSelected(saved);
          await onRefresh();
        }}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />

      <ContactThreadModal
        target={threadModalTarget}
        initialThread={
          threadModalTarget
            ? recentThreads.find(
                (t) =>
                  t.id.trim().toLowerCase() ===
                  threadModalTarget.threadId.trim().toLowerCase()
              ) || null
            : null
        }
        token={token}
        userEmail={userEmail}
        onClose={() => setThreadModalTarget(null)}
        onOpenInMail={onOpenThreadInMail}
        onAuthExpired={onAuthExpired}
        onNotify={onNotify}
      />
    </div>
  );
};
