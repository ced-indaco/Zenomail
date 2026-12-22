import React, { useEffect, useState } from 'react';
import { Loader2, Save, UserCheck, UserPlus, X } from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import { createContact, updateContact, WorkspaceContact } from '../lib/workspaceApis';
import type { ContactDiffField } from '../lib/contactDetection';

export interface ContactEditTarget {
  contact?: WorkspaceContact | null;
  name?: string;
  email?: string;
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
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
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

    setEmail(targetEmail);
    setPhone(c?.phone || '');
    setJobTitle(c?.jobTitle || '');
    setSaving(false);
  }, [open, target]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!givenName.trim() && !familyName.trim() && !email.trim()) return;
    setSaving(true);
    try {
      const payload = {
        givenName: givenName.trim(),
        familyName: familyName.trim(),
        email: email.trim(),
        phone: phone.trim(),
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {existingPersonal ? (
              <UserCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            ) : (
              <UserPlus className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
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
            className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-sm">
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

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Indirizzo email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nome@azienda.it"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Telefono
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+39 ..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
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
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={saving || (!givenName.trim() && !familyName.trim() && !email.trim())}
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
