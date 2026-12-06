import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Folder,
  Globe,
  Loader2,
  Lock,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceAuthError } from '../lib/gmailApi';
import {
  createDrivePermission,
  deleteDrivePermission,
  DriveEditScopeError,
  DrivePermission,
  listDrivePermissions,
  updateDrivePermissionRole,
  WorkspaceContact,
} from '../lib/workspaceApis';

export interface DriveShareModalProps {
  open: boolean;
  onClose: () => void;
  fileId: string;
  fileName: string;
  directUrl: string;
  isFolder?: boolean;
  token: string;
  contacts?: WorkspaceContact[];
  accentVariant?: 'blue' | 'emerald';
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const DriveShareModal: React.FC<DriveShareModalProps> = ({
  open,
  onClose,
  fileId,
  fileName,
  directUrl,
  isFolder = false,
  token,
  contacts = [],
  accentVariant = 'blue',
  onAuthExpired,
  onNotify,
}) => {
  const [permissions, setPermissions] = useState<DrivePermission[]>([]);
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareEmail, setShareEmail] = useState('');
  const [shareRole, setShareRole] = useState<'writer' | 'commenter' | 'reader'>('writer');
  const [shareNotify, setShareNotify] = useState(true);
  const [savingShare, setSavingShare] = useState(false);
  const [updatingPermId, setUpdatingPermId] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  const isEmerald = accentVariant === 'emerald';
  const itemLabel = isFolder ? 'la cartella' : 'il file';

  const loadPermissions = useCallback(async () => {
    if (!fileId) return;
    setLoadingPermissions(true);
    setShareError(null);
    try {
      const list = await listDrivePermissions(token, fileId);
      setPermissions(list);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else if (err instanceof DriveEditScopeError) {
        setShareError(err.message);
        setPermissions([]);
      } else {
        setShareError(
          err instanceof Error ? err.message : 'Impossibile caricare le condivisioni.'
        );
      }
    } finally {
      setLoadingPermissions(false);
    }
  }, [fileId, token, onAuthExpired]);

  useEffect(() => {
    if (!open) return;
    setShareEmail('');
    setShareError(null);
    setLinkCopied(false);
    if (isFolder && shareRole === 'commenter') {
      setShareRole('writer');
    }
    void loadPermissions();
  }, [open, fileId, isFolder, loadPermissions]);

  const handleAddCollaborator = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!fileId || savingShare) return;
    const cleanEmail = shareEmail.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      onNotify(`Inserisci un indirizzo email valido per condividere ${itemLabel}.`, 'error');
      return;
    }
    const effectiveRole = isFolder && shareRole === 'commenter' ? 'writer' : shareRole;
    setSavingShare(true);
    setShareError(null);
    try {
      const created = await createDrivePermission(token, fileId, {
        type: 'user',
        role: effectiveRole,
        emailAddress: cleanEmail,
        sendNotificationEmail: shareNotify,
      });
      setPermissions((prev) => [...prev, created]);
      setShareEmail('');
      onNotify(`${isFolder ? 'Cartella' : 'Elemento'} condiviso con ${cleanEmail}.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        const msg = err instanceof Error ? err.message : 'Condivisione non riuscita.';
        setShareError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      setSavingShare(false);
    }
  };

  const handleChangePermRole = async (
    permId: string,
    role: 'writer' | 'commenter' | 'reader'
  ) => {
    if (!fileId || updatingPermId) return;
    const effectiveRole = isFolder && role === 'commenter' ? 'writer' : role;
    setUpdatingPermId(permId);
    try {
      const updated = await updateDrivePermissionRole(token, fileId, permId, effectiveRole);
      setPermissions((prev) => prev.map((p) => (p.id === permId ? updated : p)));
      onNotify('Ruolo di accesso aggiornato.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Errore aggiornamento ruolo.', 'error');
    } finally {
      setUpdatingPermId(null);
    }
  };

  const handleRemovePermission = async (permId: string) => {
    if (!fileId || updatingPermId) return;
    setUpdatingPermId(permId);
    try {
      await deleteDrivePermission(token, fileId, permId);
      setPermissions((prev) => prev.filter((p) => p.id !== permId));
      onNotify('Accesso rimosso.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Impossibile rimuovere l’accesso.', 'error');
    } finally {
      setUpdatingPermId(null);
    }
  };

  const anyonePerm = useMemo(
    () => permissions.find((p) => p.type === 'anyone') || null,
    [permissions]
  );

  const handleToggleAnyoneAccess = async (nextMode: 'off' | 'reader' | 'commenter' | 'writer') => {
    if (!fileId || updatingPermId) return;
    const effectiveMode =
      isFolder && nextMode === 'commenter' ? 'reader' : nextMode;
    setUpdatingPermId('anyone');
    setShareError(null);
    try {
      if (effectiveMode === 'off') {
        if (anyonePerm) {
          await deleteDrivePermission(token, fileId, anyonePerm.id);
          setPermissions((prev) => prev.filter((p) => p.id !== anyonePerm.id));
          onNotify('Accesso pubblico tramite link disattivato.', 'success');
        }
      } else if (anyonePerm) {
        const updated = await updateDrivePermissionRole(
          token,
          fileId,
          anyonePerm.id,
          effectiveMode
        );
        setPermissions((prev) => prev.map((p) => (p.id === anyonePerm.id ? updated : p)));
        onNotify('Permesso del link aggiornato.', 'success');
      } else {
        const created = await createDrivePermission(token, fileId, {
          type: 'anyone',
          role: effectiveMode,
        });
        setPermissions((prev) => [...prev, created]);
        onNotify('Accesso tramite link attivato.', 'success');
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else {
        const msg =
          err instanceof Error ? err.message : 'Impossibile aggiornare l’accesso tramite link.';
        setShareError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      setUpdatingPermId(null);
    }
  };

  const suggestedShareContacts = useMemo(() => {
    const q = shareEmail.trim().toLowerCase();
    const existingEmails = new Set(
      permissions.map((p) => (p.emailAddress || '').toLowerCase()).filter(Boolean)
    );
    return contacts
      .filter((c) => {
        const em = (c.email || '').trim().toLowerCase();
        if (!em || existingEmails.has(em)) return false;
        if (!q) return true;
        return em.includes(q) || c.name.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [contacts, permissions, shareEmail]);

  if (!open) return null;

  const fallbackShareUrl = directUrl.includes('?')
    ? `${directUrl}&usp=sharing`
    : `${directUrl}?usp=sharing`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            {isFolder && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
                <Folder className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="truncate font-display text-base font-bold text-slate-900 dark:text-white">
                Condividi “{fileName}”
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Gestisci collaboratori, ruoli e accesso tramite link di Google Drive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            aria-label="Chiudi finestra condivisione"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="zeno-scroll flex-1 space-y-5 overflow-y-auto p-5">
          {/* Add Collaborator Form */}
          <form onSubmit={(e) => void handleAddCollaborator(e)} className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Aggiungi persone o gruppi
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                value={shareEmail}
                onChange={(e) => setShareEmail(e.target.value)}
                placeholder="collega@azienda.it"
                className={`min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 ${
                  isEmerald ? 'focus:border-emerald-600' : 'focus:border-[#0F6CBD]'
                }`}
              />
              <select
                value={isFolder && shareRole === 'commenter' ? 'writer' : shareRole}
                onChange={(e) =>
                  setShareRole(e.target.value as 'writer' | 'commenter' | 'reader')
                }
                className={`rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 ${
                  isEmerald ? 'focus:border-emerald-600' : 'focus:border-[#0F6CBD]'
                }`}
              >
                <option value="writer">Editor</option>
                {!isFolder && <option value="commenter">Commentatore</option>}
                <option value="reader">Visualizzatore</option>
              </select>
              <button
                type="submit"
                disabled={savingShare || !shareEmail.trim()}
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  isEmerald
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-[#0F6CBD] hover:bg-[#0c5aa0]'
                }`}
              >
                {savingShare ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
                Condividi
              </button>
            </div>

            {shareEmail.trim().length > 0 && suggestedShareContacts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestedShareContacts.map((c) => (
                  <button
                    key={c.resourceName + c.email}
                    type="button"
                    onClick={() => setShareEmail(c.email)}
                    className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 ${
                      isEmerald
                        ? 'hover:border-emerald-400 hover:bg-emerald-50'
                        : 'hover:border-[#0F6CBD] hover:bg-sky-50'
                    }`}
                  >
                    {c.name !== c.email ? `${c.name} (${c.email})` : c.email}
                  </button>
                ))}
              </div>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={shareNotify}
                onChange={(e) => setShareNotify(e.target.checked)}
                className={`h-3.5 w-3.5 rounded ${
                  isEmerald ? 'accent-emerald-600' : 'accent-[#0F6CBD]'
                }`}
              />
              Invia email di notifica ai nuovi collaboratori
            </label>
          </form>

          {shareError && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              <p>{shareError}</p>
              <a
                href={fallbackShareUrl}
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-1.5 font-semibold hover:underline ${
                  isEmerald
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-[#0F6CBD] dark:text-[#479EF5]'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Gestisci condivisione direttamente su Google Drive
              </a>
            </div>
          )}

          {/* People with access */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <Users className="h-3.5 w-3.5" />
                Persone con accesso ({permissions.filter((p) => p.type !== 'anyone').length})
              </h3>
              <button
                type="button"
                onClick={() => void loadPermissions()}
                className={`text-[11px] font-medium hover:underline ${
                  isEmerald
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-[#0F6CBD] dark:text-[#479EF5]'
                }`}
              >
                Aggiorna
              </button>
            </div>

            {loadingPermissions ? (
              <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                <Loader2
                  className={`h-4 w-4 animate-spin ${
                    isEmerald ? 'text-emerald-600' : 'text-[#0F6CBD]'
                  }`}
                />
                Caricamento autorizzazioni...
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {permissions
                  .filter((p) => p.type !== 'anyone')
                  .map((perm) => {
                    const isOwner = perm.role === 'owner' || perm.role === 'organizer';
                    const label =
                      perm.displayName || perm.emailAddress || perm.type || 'Utente';
                    return (
                      <div
                        key={perm.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                            {label}
                          </p>
                          {perm.emailAddress && perm.emailAddress !== label && (
                            <p className="truncate text-[11px] text-slate-500">
                              {perm.emailAddress}
                            </p>
                          )}
                        </div>
                        {isOwner ? (
                          <span className="shrink-0 rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            Proprietario
                          </span>
                        ) : (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <select
                              disabled={updatingPermId === perm.id}
                              value={
                                perm.role === 'writer' ||
                                (!isFolder && perm.role === 'commenter') ||
                                perm.role === 'reader'
                                  ? perm.role
                                  : 'reader'
                              }
                              onChange={(e) =>
                                void handleChangePermRole(
                                  perm.id,
                                  e.target.value as 'writer' | 'commenter' | 'reader'
                                )
                              }
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <option value="writer">Editor</option>
                              {!isFolder && <option value="commenter">Commentatore</option>}
                              <option value="reader">Visualizzatore</option>
                            </select>
                            <button
                              type="button"
                              disabled={updatingPermId === perm.id}
                              onClick={() => void handleRemovePermission(perm.id)}
                              title="Rimuovi accesso"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                {permissions.filter((p) => p.type !== 'anyone').length === 0 && (
                  <p className="px-3 py-3 text-xs text-slate-500">
                    Solo il proprietario ha accesso o permessi non elencabili con lo scope attuale.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Link Access Section */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {anyonePerm ? (
                  <Globe
                    className={`h-4 w-4 ${
                      isEmerald ? 'text-emerald-600' : 'text-[#0F6CBD] dark:text-[#479EF5]'
                    }`}
                  />
                ) : (
                  <Lock className="h-4 w-4 text-slate-500" />
                )}
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Accesso tramite link
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {anyonePerm
                      ? `Chiunque abbia il link può accedere a ${itemLabel}`
                      : 'Con accesso limitato solo alle persone aggiunte sopra'}
                  </p>
                </div>
              </div>
              <select
                disabled={updatingPermId === 'anyone'}
                value={
                  anyonePerm
                    ? anyonePerm.role === 'writer' ||
                      (!isFolder && anyonePerm.role === 'commenter') ||
                      anyonePerm.role === 'reader'
                      ? anyonePerm.role
                      : 'reader'
                    : 'off'
                }
                onChange={(e) =>
                  void handleToggleAnyoneAccess(
                    e.target.value as 'off' | 'reader' | 'commenter' | 'writer'
                  )
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="off">Con limitazioni</option>
                <option value="reader">Chiunque abbia il link (Visualizzatore)</option>
                {!isFolder && (
                  <option value="commenter">Chiunque abbia il link (Commentatore)</option>
                )}
                <option value="writer">Chiunque abbia il link (Editor)</option>
              </select>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(directUrl);
                    setLinkCopied(true);
                    window.setTimeout(() => setLinkCopied(false), 1800);
                    onNotify(`Link di ${itemLabel} copiato negli appunti.`, 'success');
                  } catch {
                    onNotify('Copia non riuscita.', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-[#479EF5]"
              >
                {linkCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Link copiato
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copia link
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-[#0F6CBD] dark:hover:bg-[#0c5aa0]"
              >
                Fine
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
