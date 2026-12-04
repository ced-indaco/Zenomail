import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Building2,
  FileSpreadsheet,
  Loader2,
  Mail,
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
import { createContact, deleteContact, WorkspaceContact } from '../lib/workspaceApis';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { ConfirmDialog } from './ConfirmDialog';
import { ContactEditModal, ContactEditTarget } from './ContactEditModal';

interface ContactsViewProps {
  token: string;
  contacts: WorkspaceContact[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onComposeTo: (email: string, name?: string) => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  token,
  contacts,
  loading,
  onRefresh,
  onComposeTo,
  onAuthExpired,
  onNotify,
}) => {
  const [tab, setTab] = useState<'all' | 'personal' | 'directory'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<WorkspaceContact | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [editTarget, setEditTarget] = useState<ContactEditTarget | null>(null);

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
  const [confirmBulkImport, setConfirmBulkImport] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
    imported: number;
  } | null>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const [pendingAction, setPendingAction] = useState<
    { type: 'create' } | { type: 'delete'; contact: WorkspaceContact } | null
  >(null);
  const [mutating, setMutating] = useState(false);

  const existingEmailSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of contacts) {
      if (c.email) s.add(c.email.trim().toLowerCase());
    }
    return s;
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (tab !== 'all' && c.source !== tab) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.organization || '').toLowerCase().includes(q)
      );
    });
  }, [contacts, tab, search]);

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
    setConfirmBulkImport(false);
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

  const handleConfirm = async () => {
    if (!pendingAction) return;
    setMutating(true);
    try {
      if (pendingAction.type === 'create') {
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
      } else {
        await deleteContact(token, pendingAction.contact.resourceName);
        onNotify('Contatto eliminato da Google Contacts.', 'success');
        setSelected(null);
      }
      setPendingAction(null);
      await onRefresh();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setPendingAction(null);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Operazione contatti non riuscita.', 'error');
        setPendingAction(null);
      }
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowNew(true)}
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

      {/* Content Split */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="zeno-scroll w-full overflow-y-auto border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:w-96">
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
                      {c.photoUrl ? (
                        <img
                          src={c.photoUrl}
                          alt={c.name}
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F6CBD]/10 text-xs font-bold text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                          {initials || '?'}
                        </div>
                      )}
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
        <div className="hidden flex-1 overflow-y-auto p-8 md:block">
          {selected ? (
            <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-4">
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
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {selected.name}
                    </h2>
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
                {selected.email && (
                  <div className="flex items-center gap-3">
                    <Mail className="h-4 w-4 text-slate-400" />
                    <span className="text-slate-800 dark:text-slate-200">{selected.email}</span>
                  </div>
                )}
                {selected.phone && (
                  <div className="flex items-center gap-3">
                    <Phone className="h-4 w-4 text-slate-400" />
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {selected.phone}
                    </span>
                  </div>
                )}
                {selected.organization && (
                  <div className="flex items-center gap-3">
                    <Building2 className="h-4 w-4 text-slate-400" />
                    <span className="text-slate-800 dark:text-slate-200">
                      {selected.organization}
                    </span>
                  </div>
                )}
              </div>

              {selected.source === 'personal' && (
                <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setPendingAction({ type: 'delete', contact: selected })}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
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

      {/* Bulk Contact Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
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
                  onClick={() => setConfirmBulkImport(true)}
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
                disabled={!givenName.trim() && !email.trim()}
                onClick={() => setPendingAction({ type: 'create' })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Salva contatto
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmBulkImport}
        title={`Importare ${selectedImportIds.length} contatti in Google Contacts?`}
        description="I contatti selezionati verranno aggiunti alla tua rubrica personale Google Contacts."
        details={[`Contatti selezionati: ${selectedImportIds.length}`]}
        confirmLabel="Importa contatti"
        onConfirm={handleRunBulkImport}
        onCancel={() => setConfirmBulkImport(false)}
      />

      <ConfirmDialog
        open={pendingAction !== null}
        variant={pendingAction?.type === 'delete' ? 'danger' : 'primary'}
        title={
          pendingAction?.type === 'delete'
            ? 'Eliminare il contatto?'
            : 'Salvare il nuovo contatto?'
        }
        description={
          pendingAction?.type === 'delete'
            ? 'Il contatto verrà rimosso definitivamente dalla tua rubrica Google.'
            : 'Il contatto verrà aggiunto alla tua rubrica Google Contacts.'
        }
        details={
          pendingAction?.type === 'delete'
            ? [pendingAction.contact.name, pendingAction.contact.email].filter(Boolean)
            : [`${givenName} ${familyName}`.trim(), email].filter(Boolean)
        }
        confirmLabel={pendingAction?.type === 'delete' ? 'Elimina' : 'Salva'}
        loading={mutating}
        onConfirm={handleConfirm}
        onCancel={() => setPendingAction(null)}
      />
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
    </div>
  );
};
