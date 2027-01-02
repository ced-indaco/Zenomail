import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  Mail,
  Phone,
  Plus,
  Save,
  Search,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  createContact,
  getContactEmails,
  getContactPhones,
  normalizeContactEmailList,
  normalizeContactPhoneList,
  updateContact,
  WorkspaceContact,
} from '../lib/workspaceApis';
import type { ContactDiffField } from '../lib/contactDetection';

export interface ContactEditTarget {
  contact?: WorkspaceContact | null;
  name?: string;
  email?: string;
  initialAdditionalEmail?: string;
  suggestedName?: string;
  suggestedGivenName?: string;
  suggestedFamilyName?: string;
  suggestedOrganization?: string;
  diffs?: ContactDiffField[];
}

interface ContactEditModalProps {
  open: boolean;
  token: string;
  target: ContactEditTarget | null;
  onClose: () => void;
  onSaved: (saved: WorkspaceContact, mode: 'created' | 'updated') => Promise<void> | void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function splitNameParts(rawName: string, email: string): { givenName: string; familyName: string } {
  const cleaned = rawName.trim().replace(/^["']+|["']+$/g, '');
  if (!cleaned || cleaned.toLowerCase() === email.trim().toLowerCase()) {
    return { givenName: '', familyName: '' };
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { givenName: parts[0] || '', familyName: '' };
  }
  return {
    givenName: parts[0],
    familyName: parts.slice(1).join(' '),
  };
}

function promoteIndexToFirst(items: string[], idx: number): string[] {
  if (idx <= 0 || idx >= items.length) return items;
  const copy = [...items];
  const [chosen] = copy.splice(idx, 1);
  copy.unshift(chosen);
  return copy;
}

export const ContactEditModal: React.FC<ContactEditModalProps> = ({
  open,
  token,
  target,
  onClose,
  onSaved,
  onAuthExpired,
  onNotify,
}) => {
  const [givenName, setGivenName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [emails, setEmails] = useState<string[]>(['']);
  const [phones, setPhones] = useState<string[]>(['']);
  const [organization, setOrganization] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const existingPersonal =
    target?.contact && target.contact.source === 'personal' ? target.contact : null;
  const fromDirectory =
    target?.contact && target.contact.source === 'directory' ? target.contact : null;

  useEffect(() => {
    if (!open || !target) return;
    const c = target.contact;
    const targetEmail = (c?.email || target.email || '').trim();
    const targetName = (c?.name || target.name || '').trim();
    const split = splitNameParts(targetName, targetEmail);
    const diffs = target.diffs || [];
    const hasDiff = (field: ContactDiffField['field']) => diffs.some((d) => d.field === field);

    const baseGiven = c?.givenName ?? split.givenName;
    const baseFamily = c?.familyName ?? split.familyName;
    const baseOrg = c?.organization || '';

    if (c) {
      let nextGiven = baseGiven;
      let nextFamily = baseFamily;
      if (hasDiff('name')) {
        if (target.suggestedGivenName !== undefined) nextGiven = target.suggestedGivenName;
        if (target.suggestedFamilyName !== undefined) nextFamily = target.suggestedFamilyName;
      } else {
        if (hasDiff('givenName') && target.suggestedGivenName !== undefined) {
          nextGiven = target.suggestedGivenName;
        }
        if (hasDiff('familyName') && target.suggestedFamilyName !== undefined) {
          nextFamily = target.suggestedFamilyName;
        }
      }
      const nextOrg =
        hasDiff('organization') && target.suggestedOrganization !== undefined
          ? target.suggestedOrganization
          : baseOrg;
      setGivenName(nextGiven);
      setFamilyName(nextFamily);
      setOrganization(nextOrg);
    } else {
      const sugSplit = splitNameParts(target.suggestedName || targetName, targetEmail);
      setGivenName(target.suggestedGivenName ?? sugSplit.givenName);
      setFamilyName(target.suggestedFamilyName ?? sugSplit.familyName);
      setOrganization(target.suggestedOrganization || '');
    }

    const baseEmails = c ? getContactEmails(c) : targetEmail ? [targetEmail] : [];
    const extraEmail = (target.initialAdditionalEmail || '').trim();
    const mergedEmails = normalizeContactEmailList(
      extraEmail ? [...baseEmails, extraEmail] : baseEmails,
      null
    );
    setEmails(mergedEmails.length > 0 ? mergedEmails : ['']);

    const basePhones = c ? getContactPhones(c) : [];
    setPhones(basePhones.length > 0 ? basePhones : ['']);

    setJobTitle(c?.jobTitle || '');
    setSaving(false);
  }, [open, target]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const handleResetToCurrent = () => {
    if (!target?.contact) return;
    const c = target.contact;
    const targetEmail = (c.email || target.email || '').trim();
    const split = splitNameParts(c.name || '', targetEmail);
    setGivenName(c.givenName ?? split.givenName);
    setFamilyName(c.familyName ?? split.familyName);
    setOrganization(c.organization || '');
  };

  if (!open || !target) return null;

  const finalEmailsPreview = normalizeContactEmailList(emails, null);
  const canSubmit =
    !saving && (Boolean(givenName.trim()) || Boolean(familyName.trim()) || finalEmailsPreview.length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalEmails = normalizeContactEmailList(emails, null);
    const finalPhones = normalizeContactPhoneList(phones, null);
    if (!givenName.trim() && !familyName.trim() && finalEmails.length === 0) return;

    setSaving(true);
    try {
      const payload = {
        givenName: givenName.trim(),
        familyName: familyName.trim(),
        email: finalEmails[0] || '',
        emails: finalEmails,
        phone: finalPhones[0] || '',
        phones: finalPhones,
        organization: organization.trim(),
        jobTitle: jobTitle.trim(),
      };

      if (existingPersonal) {
        const updated = await updateContact(
          token,
          existingPersonal.resourceName,
          payload,
          existingPersonal.etag
        );
        onNotify('Contatto aggiornato in Google Contacts.', 'success');
        await onSaved(updated, 'updated');
      } else {
        const created = await createContact(token, payload);
        onNotify('Contatto salvato nei tuoi Contatti personali.', 'success');
        await onSaved(created, 'created');
      }
      onClose();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onClose();
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile salvare il contatto.',
          'error'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="zeno-scroll max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {existingPersonal ? (
              <UserCheck className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <UserPlus className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
            )}
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {existingPersonal ? 'Modifica contatto' : 'Salva e modifica contatto'}
              </h3>
              {fromDirectory && (
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Contatto dalla Directory aziendale: verrà salvata una scheda personale modificabile.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Chiudi"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-sm">
          {target.contact && target.diffs && target.diffs.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">Differenze rilevate dall'email</span>
                <button
                  type="button"
                  onClick={handleResetToCurrent}
                  className="shrink-0 font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  Usa valori attuali
                </button>
              </div>
              <ul className="mt-1 space-y-0.5">
                {target.diffs.map((d) => (
                  <li key={`${d.field}-${d.label}`} className="truncate">
                    <span className="font-medium">{d.label}:</span>{' '}
                    <span className="line-through opacity-75">{d.currentValue || '—'}</span>{' '}
                    <span aria-hidden="true">→</span>{' '}
                    <span className="font-semibold">{d.suggestedValue}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Nome
              </label>
              <input
                type="text"
                value={givenName}
                onChange={(e) => setGivenName(e.target.value)}
                placeholder="Es. Mario"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Cognome
              </label>
              <input
                type="text"
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="Es. Rossi"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Multiple Emails */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <Mail className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Indirizzi email
              </label>
              <button
                type="button"
                onClick={() => setEmails((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
              >
                <Plus className="h-3 w-3" />
                Aggiungi email
              </button>
            </div>
            <div className="space-y-1.5">
              {emails.map((val, idx) => {
                const isPrimary = idx === 0;
                return (
                  <div key={`email-row-${idx}`} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEmails((prev) => promoteIndexToFirst(prev, idx))}
                      title={
                        isPrimary
                          ? 'Indirizzo email primario'
                          : 'Imposta come indirizzo email primario'
                      }
                      aria-label={
                        isPrimary
                          ? 'Indirizzo email primario'
                          : 'Imposta come indirizzo email primario'
                      }
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        isPrimary
                          ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/40 dark:bg-sky-950/50 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:text-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-500 dark:hover:text-amber-400'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isPrimary ? 'fill-current' : ''}`} />
                    </button>
                    <div className="relative min-w-0 flex-1">
                      <input
                        type="email"
                        value={val}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setEmails((prev) => prev.map((it, i) => (i === idx ? nextVal : it)));
                        }}
                        placeholder={isPrimary ? 'email.primaria@azienda.it' : 'altra.email@azienda.it'}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      {isPrimary && emails.length > 1 && (
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]">
                          Primario
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEmails((prev) =>
                          prev.length <= 1 ? [''] : prev.filter((_, i) => i !== idx)
                        )
                      }
                      title={emails.length <= 1 ? 'Svuota indirizzo email' : 'Rimuovi indirizzo email'}
                      aria-label={emails.length <= 1 ? 'Svuota indirizzo email' : 'Rimuovi indirizzo email'}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Multiple Phones */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <Phone className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Telefoni
              </label>
              <button
                type="button"
                onClick={() => setPhones((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
              >
                <Plus className="h-3 w-3" />
                Aggiungi telefono
              </button>
            </div>
            <div className="space-y-1.5">
              {phones.map((val, idx) => {
                const isPrimary = idx === 0;
                return (
                  <div key={`phone-row-${idx}`} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPhones((prev) => promoteIndexToFirst(prev, idx))}
                      title={
                        isPrimary ? 'Numero di telefono primario' : 'Imposta come telefono primario'
                      }
                      aria-label={
                        isPrimary ? 'Numero di telefono primario' : 'Imposta come telefono primario'
                      }
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        isPrimary
                          ? 'border-[#0F6CBD]/40 bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5]/40 dark:bg-sky-950/50 dark:text-[#479EF5]'
                          : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:text-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-500 dark:hover:text-amber-400'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isPrimary ? 'fill-current' : ''}`} />
                    </button>
                    <div className="relative min-w-0 flex-1">
                      <input
                        type="tel"
                        value={val}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setPhones((prev) => prev.map((it, i) => (i === idx ? nextVal : it)));
                        }}
                        placeholder={isPrimary ? '+39 ... (primario)' : '+39 ...'}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      {isPrimary && phones.length > 1 && (
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]">
                          Primario
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPhones((prev) =>
                          prev.length <= 1 ? [''] : prev.filter((_, i) => i !== idx)
                        )
                      }
                      title={phones.length <= 1 ? 'Svuota telefono' : 'Rimuovi telefono'}
                      aria-label={phones.length <= 1 ? 'Svuota telefono' : 'Rimuovi telefono'}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Azienda
              </label>
              <input
                type="text"
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="Azienda"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Ruolo
              </label>
              <input
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Ruolo"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {existingPersonal ? 'Salva modifiche' : 'Salva contatto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface UnknownContactActionModalProps {
  open: boolean;
  token: string;
  email: string;
  displayName?: string;
  contacts: WorkspaceContact[];
  onClose: () => void;
  onCreateNew: () => void;
  onSaved: (saved: WorkspaceContact, mode: 'created' | 'updated') => Promise<void> | void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const UnknownContactActionModal: React.FC<UnknownContactActionModalProps> = ({
  open,
  token,
  email,
  displayName,
  contacts,
  onClose,
  onCreateNew,
  onSaved,
  onAuthExpired,
  onNotify,
}) => {
  const [step, setStep] = useState<'choice' | 'pick'>('choice');
  const [search, setSearch] = useState('');
  const [selectedContact, setSelectedContact] = useState<WorkspaceContact | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep('choice');
    setSearch('');
    setSelectedContact(null);
    setSaving(false);
  }, [open, email]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        if (step === 'pick') {
          setStep('choice');
          setSelectedContact(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, step, onClose]);

  const uniqueContacts = useMemo(() => {
    const seen = new Set<string>();
    const out: WorkspaceContact[] = [];
    for (const c of contacts) {
      const key = c.resourceName || `${c.source}:${(c.email || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out.sort((a, b) => {
      if (a.source !== b.source) return a.source === 'personal' ? -1 : 1;
      return (a.name || a.email).localeCompare(b.name || b.email, 'it');
    });
  }, [contacts]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return uniqueContacts;
    return uniqueContacts.filter((c) => {
      const emails = getContactEmails(c);
      return (
        (c.name || '').toLowerCase().includes(q) ||
        (c.organization || '').toLowerCase().includes(q) ||
        emails.some((e) => e.toLowerCase().includes(q))
      );
    });
  }, [uniqueContacts, search]);

  if (!open || !email) return null;

  const cleanTargetEmail = email.trim();
  const targetEmailLower = cleanTargetEmail.toLowerCase();

  const selectedAlreadyHasEmail = selectedContact
    ? getContactEmails(selectedContact).some((e) => e.toLowerCase() === targetEmailLower)
    : false;

  const handleConfirmAttach = async () => {
    if (!selectedContact || selectedAlreadyHasEmail || saving) return;
    setSaving(true);
    try {
      const existingEmails = getContactEmails(selectedContact);
      const existingPhones = getContactPhones(selectedContact);
      const mergedEmails = normalizeContactEmailList([...existingEmails, cleanTargetEmail], null);
      const split = splitNameParts(selectedContact.name || '', selectedContact.email || '');
      const payload = {
        givenName: selectedContact.givenName ?? split.givenName,
        familyName: selectedContact.familyName ?? split.familyName,
        email: mergedEmails[0] || '',
        emails: mergedEmails,
        phone: existingPhones[0] || '',
        phones: existingPhones,
        organization: selectedContact.organization || '',
        jobTitle: selectedContact.jobTitle || '',
      };

      if (selectedContact.source === 'personal') {
        const updated = await updateContact(
          token,
          selectedContact.resourceName,
          payload,
          selectedContact.etag
        );
        onNotify(
          `Indirizzo ${cleanTargetEmail} aggiunto a "${updated.name || selectedContact.name}".`,
          'success'
        );
        await onSaved(updated, 'updated');
      } else {
        const created = await createContact(token, payload);
        onNotify(
          `Scheda personale creata per "${created.name || selectedContact.name}" con ${cleanTargetEmail}.`,
          'success'
        );
        await onSaved(created, 'created');
      }
      onClose();
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onClose();
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error
            ? err.message
            : "Impossibile aggiungere l'indirizzo al contatto selezionato.",
          'error'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              {step === 'choice' ? 'Gestisci indirizzo non salvato' : 'Aggiungi a contatto esistente'}
            </h3>
            <p className="mt-0.5 truncate font-mono text-[11px] text-[#0F6CBD] dark:text-[#479EF5]">
              {displayName && displayName.toLowerCase() !== targetEmailLower
                ? `${displayName} · ${cleanTargetEmail}`
                : cleanTargetEmail}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Chiudi"
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 'choice' ? (
          <div className="mt-4 space-y-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateNew();
              }}
              className="flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-left transition-colors hover:border-[#0F6CBD]/60 hover:bg-sky-50/70 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-[#479EF5]/60 dark:hover:bg-sky-950/35"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
                <UserPlus className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Salva come nuovo contatto
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Apre il modulo precompilato con indirizzo email e nome rilevato.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStep('pick')}
              className="flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-left transition-colors hover:border-[#0F6CBD]/60 hover:bg-sky-50/70 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-[#479EF5]/60 dark:hover:bg-sky-950/35"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200/80 text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                <Users className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Aggiungi a contatto esistente
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Associa questo indirizzo come email aggiuntiva a una scheda già salvata.
                </p>
              </div>
            </button>
          </div>
        ) : (
          <div className="mt-3.5 flex min-h-0 flex-1 flex-col">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca per nome, email o azienda..."
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="zeno-scroll mt-2.5 max-h-[260px] flex-1 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/50 p-1.5 dark:border-slate-800 dark:bg-slate-950/40">
              {filteredContacts.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Nessun contatto trovato.
                </p>
              ) : (
                filteredContacts.map((c) => {
                  const allEmails = getContactEmails(c);
                  const alreadyLinked = allEmails.some((e) => e.toLowerCase() === targetEmailLower);
                  const isSel = selectedContact?.resourceName === c.resourceName;
                  return (
                    <button
                      key={`${c.source}:${c.resourceName}`}
                      type="button"
                      disabled={alreadyLinked}
                      onClick={() => setSelectedContact(c)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        isSel
                          ? 'border-[#0F6CBD] bg-sky-50 text-slate-900 dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-white'
                          : 'border-transparent hover:bg-white dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {c.name || c.email}
                          </span>
                          <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {c.source === 'personal' ? 'Personale' : 'Directory'}
                          </span>
                        </div>
                        <p className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {allEmails.slice(0, 2).join(', ')}
                          {allEmails.length > 2 ? ` +${allEmails.length - 2}` : ''}
                        </p>
                      </div>
                      {alreadyLinked ? (
                        <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Già presente
                        </span>
                      ) : isSel ? (
                        <Check className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>

            {selectedContact?.source === 'directory' && (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[10px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
                Contatto dalla Directory aziendale: verrà salvata una scheda personale con l&apos;email aggiunta.
              </p>
            )}

            <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setStep('choice');
                  setSelectedContact(null);
                }}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Indietro
              </button>
              <button
                type="button"
                disabled={!selectedContact || selectedAlreadyHasEmail || saving}
                onClick={() => void handleConfirmAttach()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Aggiungi email
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
