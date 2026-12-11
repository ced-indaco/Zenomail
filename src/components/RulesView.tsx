import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Edit3,
  Filter,
  Folder,
  FolderPlus,
  Forward,
  Inbox,
  Loader2,
  MailCheck,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  createGmailFilter,
  createLabel,
  deleteGmailFilter,
  deleteLabel,
  getTagDisplayName,
  GmailFilter,
  GmailFilterAction,
  GmailFilterCriteria,
  GmailLabel,
  hydrateUserLabelsCounts,
  listGmailFilters,
  listLabels,
  updateLabel,
  WorkspaceAuthError,
  ZENO_TAG_LABEL_PREFIX,
  ZENO_TAG_PALETTE,
} from '../lib/gmailApi';
import type { WorkspaceContact } from '../lib/workspaceApis';
import { EmailContactInput } from './EmailContactInput';

interface RulesViewProps {
  token: string;
  contacts?: WorkspaceContact[];
  searchQuery?: string;
  refreshTrigger?: number;
  onSearchInMail: (query: string) => void;
  onLabelsChanged: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type RulesTab = 'rules' | 'labels';

interface RuleFormState {
  editingFilterId: string | null;
  from: string;
  to: string;
  subject: string;
  query: string;
  negatedQuery: string;
  hasAttachment: boolean;
  labelId: string;
  newLabelName: string;
  newLabelKind: 'tag' | 'folder';
  skipInbox: boolean;
  markRead: boolean;
  star: boolean;
  important: boolean;
  neverSpam: boolean;
  moveToTrash: boolean;
  forward: string;
}

const EMPTY_RULE_FORM: RuleFormState = {
  editingFilterId: null,
  from: '',
  to: '',
  subject: '',
  query: '',
  negatedQuery: '',
  hasAttachment: false,
  labelId: '',
  newLabelName: '',
  newLabelKind: 'folder',
  skipInbox: true,
  markRead: false,
  star: false,
  important: false,
  neverSpam: false,
  moveToTrash: false,
  forward: '',
};

interface LabelModalState {
  mode: 'create' | 'edit';
  kind: 'tag' | 'folder';
  labelId?: string;
  name: string;
  colorIdx: number; // -1 = none (for folders)
}

type DeleteConfirmState =
  | { kind: 'rule'; filter: GmailFilter }
  | { kind: 'label'; label: GmailLabel; labelKind: 'tag' | 'folder' };

function buildMailQueryFromCriteria(c: GmailFilterCriteria): string {
  const parts: string[] = [];
  if (c.from?.trim()) parts.push(`from:(${c.from.trim()})`);
  if (c.to?.trim()) parts.push(`to:(${c.to.trim()})`);
  if (c.subject?.trim()) parts.push(`subject:(${c.subject.trim()})`);
  if (c.query?.trim()) parts.push(c.query.trim());
  if (c.negatedQuery?.trim()) parts.push(`-(${c.negatedQuery.trim()})`);
  if (c.hasAttachment) parts.push('has:attachment');
  return parts.join(' ').trim();
}

export const RulesView: React.FC<RulesViewProps> = ({
  token,
  contacts = [],
  searchQuery = '',
  refreshTrigger = 0,
  onSearchInMail,
  onLabelsChanged,
  onAuthExpired,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<RulesTab>('rules');
  const [localSearch, setLocalSearch] = useState(searchQuery);

  const [filters, setFilters] = useState<GmailFilter[]>([]);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [loading, setLoading] = useState(true);
  const [rulesError, setRulesError] = useState<string | null>(null);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState<RuleFormState>(EMPTY_RULE_FORM);
  const [savingRule, setSavingRule] = useState(false);

  const [labelModal, setLabelModal] = useState<LabelModalState | null>(null);
  const [savingLabel, setSavingLabel] = useState(false);

  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  const loadAll = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setRulesError(null);
      try {
        const [rawLabels, fetchedFilters] = await Promise.all([
          listLabels(token, false, forceRefresh),
          listGmailFilters(token).catch((err) => {
            if (err instanceof WorkspaceAuthError) throw err;
            setRulesError(
              err instanceof Error ? err.message : 'Impossibile caricare le regole Gmail.'
            );
            return [] as GmailFilter[];
          }),
        ]);
        setLabels(rawLabels);
        setFilters(fetchedFilters);

        // Hydrate exact message/unread counts for user tags & categories in background
        void hydrateUserLabelsCounts(token, rawLabels)
          .then((hydrated) => setLabels(hydrated))
          .catch(() => {});
      } catch (err) {
        if (err instanceof WorkspaceAuthError) onAuthExpired();
        else onNotify('Impossibile caricare regole ed etichette Gmail.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [token, onAuthExpired, onNotify]
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll, refreshTrigger]);

  const labelById = useMemo(() => {
    const map = new Map<string, GmailLabel>();
    for (const l of labels) map.set(l.id, l);
    return map;
  }, [labels]);

  const userTags = useMemo(
    () =>
      labels
        .filter((l) => l.type === 'user' && l.name.startsWith(ZENO_TAG_LABEL_PREFIX))
        .sort((a, b) => getTagDisplayName(a.name).localeCompare(getTagDisplayName(b.name))),
    [labels]
  );

  const userFolders = useMemo(
    () =>
      labels
        .filter((l) => l.type === 'user' && !l.name.startsWith(ZENO_TAG_LABEL_PREFIX))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [labels]
  );

  const qLower = localSearch.trim().toLowerCase();

  const filteredRules = useMemo(() => {
    if (!qLower) return filters;
    return filters.filter((flt) => {
      const crit = [
        flt.criteria.from,
        flt.criteria.to,
        flt.criteria.subject,
        flt.criteria.query,
        flt.criteria.negatedQuery,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const actLabels = [
        ...(flt.action.addLabelIds || []),
        ...(flt.action.removeLabelIds || []),
      ]
        .map((id) => getTagDisplayName(labelById.get(id)?.name || id))
        .join(' ')
        .toLowerCase();
      return crit.includes(qLower) || actLabels.includes(qLower);
    });
  }, [filters, qLower, labelById]);

  const filteredTags = useMemo(() => {
    if (!qLower) return userTags;
    return userTags.filter((l) => getTagDisplayName(l.name).toLowerCase().includes(qLower));
  }, [userTags, qLower]);

  const filteredFolders = useMemo(() => {
    if (!qLower) return userFolders;
    return userFolders.filter((l) => l.name.toLowerCase().includes(qLower));
  }, [userFolders, qLower]);

  const openCreateRuleModal = (prefill?: Partial<RuleFormState>) => {
    setRuleForm({ ...EMPTY_RULE_FORM, ...(prefill || {}) });
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (flt: GmailFilter) => {
    const addIds = flt.action.addLabelIds || [];
    const remIds = flt.action.removeLabelIds || [];
    const systemIds = new Set(['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT', 'TRASH', 'SPAM']);
    const customLabelId = addIds.find((id) => !systemIds.has(id)) || '';
    setRuleForm({
      editingFilterId: flt.id,
      from: flt.criteria.from || '',
      to: flt.criteria.to || '',
      subject: flt.criteria.subject || '',
      query: flt.criteria.query || '',
      negatedQuery: flt.criteria.negatedQuery || '',
      hasAttachment: Boolean(flt.criteria.hasAttachment),
      labelId: customLabelId,
      newLabelName: '',
      newLabelKind: 'folder',
      skipInbox: remIds.includes('INBOX'),
      markRead: remIds.includes('UNREAD'),
      star: addIds.includes('STARRED'),
      important: addIds.includes('IMPORTANT'),
      neverSpam: remIds.includes('SPAM'),
      moveToTrash: addIds.includes('TRASH'),
      forward: flt.action.forward || '',
    });
    setRuleModalOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRule) return;

    const criteria: GmailFilterCriteria = {};
    if (ruleForm.from.trim()) criteria.from = ruleForm.from.trim();
    if (ruleForm.to.trim()) criteria.to = ruleForm.to.trim();
    if (ruleForm.subject.trim()) criteria.subject = ruleForm.subject.trim();
    if (ruleForm.query.trim()) criteria.query = ruleForm.query.trim();
    if (ruleForm.negatedQuery.trim()) criteria.negatedQuery = ruleForm.negatedQuery.trim();
    if (ruleForm.hasAttachment) criteria.hasAttachment = true;

    if (
      !criteria.from &&
      !criteria.to &&
      !criteria.subject &&
      !criteria.query &&
      !criteria.negatedQuery &&
      !criteria.hasAttachment
    ) {
      onNotify('Inserisci almeno un criterio (es. Da, Oggetto o Parole chiave).', 'error');
      return;
    }

    const creatingNewLabel = Boolean(ruleForm.newLabelName.trim());
    if (
      !ruleForm.moveToTrash &&
      !ruleForm.labelId &&
      !creatingNewLabel &&
      !ruleForm.skipInbox &&
      !ruleForm.markRead &&
      !ruleForm.star &&
      !ruleForm.important &&
      !ruleForm.neverSpam &&
      !ruleForm.forward.trim()
    ) {
      onNotify('Seleziona almeno un’azione da eseguire.', 'error');
      return;
    }

    setSavingRule(true);
    try {
      let resolvedLabelId = ruleForm.labelId;
      if (!ruleForm.moveToTrash && creatingNewLabel) {
        const cleanNew = ruleForm.newLabelName
          .trim()
          .replace(/^Tag\//i, '')
          .trim();
        const fullName =
          ruleForm.newLabelKind === 'tag' ? `${ZENO_TAG_LABEL_PREFIX}${cleanNew}` : cleanNew;
        const pal = ZENO_TAG_PALETTE[0];
        const createdLbl = await createLabel(
          token,
          fullName,
          ruleForm.newLabelKind === 'tag'
            ? { backgroundColor: pal.bg, textColor: pal.text }
            : undefined
        );
        resolvedLabelId = createdLbl.id;
        onLabelsChanged();
      }

      const addLabelIds: string[] = [];
      const removeLabelIds: string[] = [];
      if (ruleForm.moveToTrash) {
        addLabelIds.push('TRASH');
        removeLabelIds.push('INBOX');
      } else {
        if (resolvedLabelId) addLabelIds.push(resolvedLabelId);
        if (ruleForm.star) addLabelIds.push('STARRED');
        if (ruleForm.important) addLabelIds.push('IMPORTANT');
        if (ruleForm.skipInbox) removeLabelIds.push('INBOX');
        if (ruleForm.markRead) removeLabelIds.push('UNREAD');
        if (ruleForm.neverSpam) removeLabelIds.push('SPAM');
      }

      const action: GmailFilterAction = {
        addLabelIds,
        removeLabelIds,
        ...(ruleForm.forward.trim() ? { forward: ruleForm.forward.trim() } : {}),
      };

      const created = await createGmailFilter(token, { criteria, action });

      if (ruleForm.editingFilterId) {
        await deleteGmailFilter(token, ruleForm.editingFilterId).catch(() => {});
        onNotify('Regola Gmail aggiornata.', 'success');
      } else {
        onNotify('Nuova regola Gmail attivata.', 'success');
      }

      setRuleModalOpen(false);
      setRuleForm(EMPTY_RULE_FORM);
      await loadAll(true);
      if (created && creatingNewLabel) {
        onLabelsChanged();
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Errore nel salvataggio della regola.', 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const openCreateLabelModal = (kind: 'tag' | 'folder') => {
    setLabelModal({
      mode: 'create',
      kind,
      name: '',
      colorIdx: kind === 'tag' ? userTags.length % ZENO_TAG_PALETTE.length : -1,
    });
  };

  const openEditLabelModal = (lbl: GmailLabel, kind: 'tag' | 'folder') => {
    const bg = lbl.color?.backgroundColor?.toLowerCase() || '';
    const foundIdx = bg
      ? ZENO_TAG_PALETTE.findIndex((p) => p.bg.toLowerCase() === bg)
      : -1;
    setLabelModal({
      mode: 'edit',
      kind,
      labelId: lbl.id,
      name: kind === 'tag' ? getTagDisplayName(lbl.name) : lbl.name,
      colorIdx: foundIdx >= 0 ? foundIdx : kind === 'tag' ? 0 : -1,
    });
  };

  const handleSaveLabelModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labelModal || savingLabel) return;
    const clean =
      labelModal.kind === 'tag'
        ? labelModal.name.trim().replace(/^Tag\//i, '').trim()
        : labelModal.name.trim();
    if (!clean) {
      onNotify('Inserisci un nome valido.', 'error');
      return;
    }

    const fullName =
      labelModal.kind === 'tag' ? `${ZENO_TAG_LABEL_PREFIX}${clean}` : clean;
    const pal =
      labelModal.colorIdx >= 0
        ? ZENO_TAG_PALETTE[labelModal.colorIdx % ZENO_TAG_PALETTE.length]
        : null;
    const colorPayload = pal
      ? { backgroundColor: pal.bg, textColor: pal.text }
      : undefined;

    setSavingLabel(true);
    try {
      if (labelModal.mode === 'create') {
        await createLabel(token, fullName, colorPayload);
        onNotify(
          labelModal.kind === 'tag'
            ? `Tag "${clean}" creato.`
            : `Categoria "${clean}" creata.`,
          'success'
        );
      } else if (labelModal.labelId) {
        await updateLabel(token, labelModal.labelId, {
          name: fullName,
          ...(colorPayload ? { color: colorPayload } : {}),
        });
        onNotify(
          labelModal.kind === 'tag'
            ? `Tag "${clean}" aggiornato.`
            : `Categoria "${clean}" aggiornata.`,
          'success'
        );
      }
      setLabelModal(null);
      onLabelsChanged();
      await loadAll(true);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
    } finally {
      setSavingLabel(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm || deletingBusy) return;
    setDeletingBusy(true);
    try {
      if (deleteConfirm.kind === 'rule') {
        await deleteGmailFilter(token, deleteConfirm.filter.id);
        setFilters((prev) => prev.filter((f) => f.id !== deleteConfirm.filter.id));
        onNotify('Regola Gmail eliminata.', 'success');
      } else {
        const displayName =
          deleteConfirm.labelKind === 'tag'
            ? getTagDisplayName(deleteConfirm.label.name)
            : deleteConfirm.label.name;
        await deleteLabel(token, deleteConfirm.label.id);
        setLabels((prev) => prev.filter((l) => l.id !== deleteConfirm.label.id));
        onLabelsChanged();
        onNotify(
          deleteConfirm.labelKind === 'tag'
            ? `Tag "${displayName}" eliminato.`
            : `Categoria "${displayName}" eliminata.`,
          'success'
        );
      }
      setDeleteConfirm(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) onAuthExpired();
      else onNotify(err instanceof Error ? err.message : 'Eliminazione non riuscita.', 'error');
    } finally {
      setDeletingBusy(false);
    }
  };

  const renderLabelBadge = (labelId: string) => {
    if (labelId === 'TRASH') {
      return (
        <span
          key={labelId}
          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
        >
          <Trash2 className="h-3 w-3" />
          Sposta nel Cestino
        </span>
      );
    }
    if (labelId === 'STARRED') {
      return (
        <span
          key={labelId}
          className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
        >
          <Star className="h-3 w-3" />
          Aggiungi Stella
        </span>
      );
    }
    if (labelId === 'IMPORTANT') {
      return (
        <span
          key={labelId}
          className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
        >
          Importante
        </span>
      );
    }
    const lbl = labelById.get(labelId);
    const isTag = lbl?.name.startsWith(ZENO_TAG_LABEL_PREFIX);
    const display = lbl ? getTagDisplayName(lbl.name) : labelId;
    const bg = lbl?.color?.backgroundColor;
    const fg = lbl?.color?.textColor || '#ffffff';

    if (bg) {
      return (
        <span
          key={labelId}
          style={{ backgroundColor: bg, color: fg }}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold shadow-2xs"
        >
          {isTag ? <Tag className="h-3 w-3" /> : <Folder className="h-3 w-3" />}
          {display}
        </span>
      );
    }

    return (
      <span
        key={labelId}
        className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F6CBD] dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-[#479EF5]"
      >
        {isTag ? <Tag className="h-3 w-3" /> : <Folder className="h-3 w-3" />}
        {display}
      </span>
    );
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Regole Gmail, Tag &amp; Categorie
            </span>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('rules')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                activeTab === 'rules'
                  ? 'bg-white text-[#0F6CBD] shadow-2xs dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>Regole automatiche</span>
              <span className="font-mono text-[11px] opacity-75">({filters.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('labels')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                activeTab === 'labels'
                  ? 'bg-white text-[#0F6CBD] shadow-2xs dark:bg-slate-900 dark:text-[#479EF5]'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Tag className="h-3.5 w-3.5" />
              <span>Tag &amp; Categorie</span>
              <span className="font-mono text-[11px] opacity-75">
                ({userTags.length + userFolders.length})
              </span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder={
                activeTab === 'rules'
                  ? 'Filtra per mittente, oggetto o etichetta...'
                  : 'Cerca tag o categoria...'
              }
              className="h-8 w-52 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 sm:w-64"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {activeTab === 'rules' ? (
            <button
              type="button"
              onClick={() => openCreateRuleModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <Plus className="h-3.5 w-3.5" />
              Nuova regola
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openCreateLabelModal('tag')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
              >
                <Tag className="h-3.5 w-3.5" />
                Nuovo tag
              </button>
              <button
                type="button"
                onClick={() => openCreateLabelModal('folder')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FolderPlus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                Nuova categoria
              </button>
            </>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="zeno-scroll flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-6xl space-y-5">
          {activeTab === 'rules' ? (
            <>
              {/* Quick 1-click rule presets */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Modelli rapidi per automatizzare la Posta
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Le regole vengono salvate direttamente su Gmail e si applicano a tutte le nuove email in ingresso.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openCreateRuleModal({
                          newLabelName: 'Newsletter',
                          newLabelKind: 'tag',
                          skipInbox: true,
                          markRead: false,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Archive className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Smista Newsletter
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openCreateRuleModal({
                          query: 'fattura OR ricevuta OR invoice',
                          hasAttachment: true,
                          newLabelName: 'Fatture',
                          newLabelKind: 'folder',
                          skipInbox: false,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Raccogli Fatture
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openCreateRuleModal({
                          skipInbox: false,
                          star: true,
                          important: true,
                          neverSpam: true,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#0F6CBD] hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                      Priorità Cliente VIP
                    </button>
                  </div>
                </div>
              </div>

              {rulesError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{rulesError}</span>
                </div>
              )}

              {loading && filters.length === 0 ? (
                <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F6CBD]" />
                  Caricamento regole Gmail...
                </div>
              ) : filteredRules.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
                  <Filter className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                  <p className="mt-3 font-display text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {qLower
                      ? 'Nessuna regola corrisponde alla ricerca'
                      : 'Nessuna regola Gmail attiva'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Crea la tua prima regola automatica per smistare mittenti, newsletter o fatture senza muovere un dito.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreateRuleModal()}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Crea prima regola
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredRules.map((flt) => {
                    const criteriaChips: { label: string; value: string }[] = [];
                    if (flt.criteria.from) criteriaChips.push({ label: 'Da', value: flt.criteria.from });
                    if (flt.criteria.to) criteriaChips.push({ label: 'A', value: flt.criteria.to });
                    if (flt.criteria.subject)
                      criteriaChips.push({ label: 'Oggetto', value: flt.criteria.subject });
                    if (flt.criteria.query)
                      criteriaChips.push({ label: 'Contiene', value: flt.criteria.query });
                    if (flt.criteria.negatedQuery)
                      criteriaChips.push({ label: 'Esclude', value: flt.criteria.negatedQuery });

                    const mailQuery = buildMailQueryFromCriteria(flt.criteria);
                    const addIds = flt.action.addLabelIds || [];
                    const remIds = flt.action.removeLabelIds || [];

                    return (
                      <div
                        key={flt.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1 space-y-2">
                          {/* Criteria row */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              SE:
                            </span>
                            {criteriaChips.map((chip, idx) => (
                              <span
                                key={`${chip.label}-${idx}`}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                              >
                                <span className="font-semibold text-slate-500 dark:text-slate-400">
                                  {chip.label}:
                                </span>
                                <span className="font-mono text-[11px]">{chip.value}</span>
                              </span>
                            ))}
                            {flt.criteria.hasAttachment && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <Paperclip className="h-3 w-3" />
                                Con allegati
                              </span>
                            )}
                          </div>

                          {/* Actions row */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F6CBD] dark:text-[#479EF5]">
                              ALLORA:
                            </span>
                            {addIds.map((id) => renderLabelBadge(id))}
                            {remIds.includes('INBOX') && !addIds.includes('TRASH') && (
                              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <Inbox className="h-3 w-3 text-slate-400" />
                                Salta Posta in arrivo
                              </span>
                            )}
                            {remIds.includes('UNREAD') && (
                              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <MailCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                Segna già letta
                              </span>
                            )}
                            {remIds.includes('SPAM') && (
                              <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                                <ShieldCheck className="h-3 w-3" />
                                Mai in Spam
                              </span>
                            )}
                            {flt.action.forward && (
                              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                <Forward className="h-3 w-3" />
                                Inoltra a {flt.action.forward}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {mailQuery && (
                            <button
                              type="button"
                              onClick={() => onSearchInMail(mailQuery)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              title="Cerca le email corrispondenti nella Posta"
                            >
                              <Search className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                              Vedi email
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditRuleModal(flt)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            title="Modifica questa regola"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Modifica
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm({ kind: 'rule', filter: flt })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                            title="Elimina questa regola"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* TAB 2: Tag & Categorie / Cartelle Gmail */
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Tag colorati */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <Tag className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                    <div>
                      <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        Tag colorati ({filteredTags.length})
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Etichette rapide con colore visibili su ogni email e filtrabili in Posta in arrivo.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateLabelModal('tag')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0F6CBD] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nuovo tag
                  </button>
                </div>

                {filteredTags.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    {qLower
                      ? 'Nessun tag corrisponde alla ricerca.'
                      : 'Nessun tag colorato creato finora.'}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    {filteredTags.map((lbl) => {
                      const bg = lbl.color?.backgroundColor || '#4986e7';
                      const fg = lbl.color?.textColor || '#ffffff';
                      const display = getTagDisplayName(lbl.name);
                      const unread = lbl.messagesUnread ?? lbl.threadsUnread ?? 0;
                      const total = lbl.messagesTotal ?? lbl.threadsTotal;

                      return (
                        <div
                          key={lbl.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              style={{ backgroundColor: bg, color: fg }}
                              className="inline-flex items-center gap-1 rounded px-2.5 py-0.5 text-xs font-semibold shadow-2xs"
                            >
                              <Tag className="h-3 w-3" />
                              <span className="truncate">{display}</span>
                            </span>
                            {total !== undefined && (
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                {total} msg{unread > 0 ? ` · ${unread} da leggere` : ''}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onSearchInMail(`label:"${lbl.name}"`)}
                              className="rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Apri le email con questo tag"
                            >
                              Vedi email
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('rules');
                                openCreateRuleModal({
                                  labelId: lbl.id,
                                  skipInbox: false,
                                });
                              }}
                              className="rounded-md px-2 py-1 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
                              title="Crea una regola automatica che applica questo tag"
                            >
                              + Regola
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditLabelModal(lbl, 'tag')}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                              title="Rinomina o cambia colore"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteConfirm({ kind: 'label', label: lbl, labelKind: 'tag' })
                              }
                              className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              title="Elimina tag"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Categorie & Cartelle Gmail */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <Folder className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                    <div>
                      <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        Categorie &amp; Cartelle ({filteredFolders.length})
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Cartelle personalizzate (supporta sottocartelle con «/», es. Clienti/2026).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateLabelModal('folder')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Nuova
                  </button>
                </div>

                {filteredFolders.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    {qLower
                      ? 'Nessuna categoria o cartella corrisponde alla ricerca.'
                      : 'Nessuna cartella personalizzata creata finora.'}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    {filteredFolders.map((lbl) => {
                      const dot = lbl.color?.backgroundColor;
                      const unread = lbl.messagesUnread ?? lbl.threadsUnread ?? 0;
                      const total = lbl.messagesTotal ?? lbl.threadsTotal;

                      return (
                        <div
                          key={lbl.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {dot ? (
                              <span
                                className="h-3 w-3 shrink-0 rounded-full"
                                style={{ backgroundColor: dot }}
                              />
                            ) : (
                              <Folder className="h-4 w-4 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {lbl.name}
                            </span>
                            {total !== undefined && (
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                {total} msg{unread > 0 ? ` · ${unread} da leggere` : ''}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onSearchInMail(`label:"${lbl.name}"`)}
                              className="rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Apri le email in questa categoria"
                            >
                              Vedi email
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('rules');
                                openCreateRuleModal({
                                  labelId: lbl.id,
                                  skipInbox: true,
                                });
                              }}
                              className="rounded-md px-2 py-1 text-[11px] font-medium text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-sky-950/40"
                              title="Crea una regola automatica verso questa categoria"
                            >
                              + Regola
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditLabelModal(lbl, 'folder')}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                              title="Rinomina o imposta colore"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteConfirm({
                                  kind: 'label',
                                  label: lbl,
                                  labelKind: 'folder',
                                })
                              }
                              className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              title="Elimina categoria"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Gmail Rule Modal */}
      {ruleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingRule) setRuleModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSaveRule(e)}
            className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {ruleForm.editingFilterId ? 'Modifica regola Gmail' : 'Nuova regola automatica Gmail'}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingRule}
                onClick={() => setRuleModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll max-h-[75vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
              {/* Step 1: Criteria */}
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  1. Condizioni di ingresso (SE l’email corrisponde a)
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      Da (mittente o @dominio)
                    </label>
                    <EmailContactInput
                      value={ruleForm.from}
                      onChange={(next) => setRuleForm((p) => ({ ...p, from: next }))}
                      contacts={contacts}
                      showDomainOption
                      placeholder="es. billing@fornitore.it o @amazon.it"
                      inputClassName="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      A (destinatario / alias)
                    </label>
                    <EmailContactInput
                      value={ruleForm.to}
                      onChange={(next) => setRuleForm((p) => ({ ...p, to: next }))}
                      contacts={contacts}
                      showDomainOption
                      placeholder="es. amministrazione@azienda.it"
                      inputClassName="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    Oggetto contiene
                  </label>
                  <input
                    type="text"
                    value={ruleForm.subject}
                    onChange={(e) => setRuleForm((p) => ({ ...p, subject: e.target.value }))}
                    placeholder="es. Fattura mensile, Ordine confermato"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      Contiene le parole
                    </label>
                    <input
                      type="text"
                      value={ruleForm.query}
                      onChange={(e) => setRuleForm((p) => ({ ...p, query: e.target.value }))}
                      placeholder="es. ricevuta OR pagamento"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                      Non contiene
                    </label>
                    <input
                      type="text"
                      value={ruleForm.negatedQuery}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, negatedQuery: e.target.value }))
                      }
                      placeholder="es. bozza, test"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={ruleForm.hasAttachment}
                    onChange={(e) =>
                      setRuleForm((p) => ({ ...p, hasAttachment: e.target.checked }))
                    }
                    className="accent-[#0F6CBD]"
                  />
                  <span>Solo se contiene allegati</span>
                </label>
              </div>

              {/* Step 2: Actions */}
              <div className="space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  2. Azioni automatiche (ALLORA esegui)
                </p>

                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <label className="block font-semibold text-slate-700 dark:text-slate-200">
                    Applica Tag o Categoria / Cartella
                  </label>
                  <select
                    disabled={ruleForm.moveToTrash || Boolean(ruleForm.newLabelName.trim())}
                    value={ruleForm.labelId}
                    onChange={(e) => setRuleForm((p) => ({ ...p, labelId: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="">— Nessun tag o categoria —</option>
                    {userTags.length > 0 && (
                      <optgroup label="Tag colorati">
                        {userTags.map((lbl) => (
                          <option key={lbl.id} value={lbl.id}>
                            Tag: {getTagDisplayName(lbl.name)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {userFolders.length > 0 && (
                      <optgroup label="Categorie / Cartelle">
                        {userFolders.map((lbl) => (
                          <option key={lbl.id} value={lbl.id}>
                            {lbl.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      disabled={ruleForm.moveToTrash}
                      value={ruleForm.newLabelName}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, newLabelName: e.target.value }))
                      }
                      placeholder="Oppure crea nuovo al volo..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <select
                      disabled={ruleForm.moveToTrash}
                      value={ruleForm.newLabelKind}
                      onChange={(e) =>
                        setRuleForm((p) => ({
                          ...p,
                          newLabelKind: e.target.value === 'tag' ? 'tag' : 'folder',
                        }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <option value="folder">Categoria</option>
                      <option value="tag">Tag colorato</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-1.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleForm.moveToTrash}
                      checked={ruleForm.skipInbox || ruleForm.moveToTrash}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, skipInbox: e.target.checked }))
                      }
                      className="accent-[#0F6CBD]"
                    />
                    <span>Salta Posta in arrivo (Archivia)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleForm.moveToTrash}
                      checked={ruleForm.markRead}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, markRead: e.target.checked }))
                      }
                      className="accent-[#0F6CBD]"
                    />
                    <span>Segna come già letta</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleForm.moveToTrash}
                      checked={ruleForm.star}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, star: e.target.checked }))
                      }
                      className="accent-[#0F6CBD]"
                    />
                    <span>Aggiungi ai Speciali (Stella)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleForm.moveToTrash}
                      checked={ruleForm.important}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, important: e.target.checked }))
                      }
                      className="accent-[#0F6CBD]"
                    />
                    <span>Segna come Importante</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50">
                    <input
                      type="checkbox"
                      disabled={ruleForm.moveToTrash}
                      checked={ruleForm.neverSpam}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, neverSpam: e.target.checked }))
                      }
                      className="accent-[#0F6CBD]"
                    />
                    <span>Non inviare mai in Spam</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-rose-700 hover:bg-rose-50/70 dark:text-rose-300 dark:hover:bg-rose-950/30">
                    <input
                      type="checkbox"
                      checked={ruleForm.moveToTrash}
                      onChange={(e) =>
                        setRuleForm((p) => ({ ...p, moveToTrash: e.target.checked }))
                      }
                      className="accent-rose-600"
                    />
                    <span className="font-medium">Sposta sempre nel Cestino</span>
                  </label>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-200">
                    Inoltra a indirizzo verificato (opzionale)
                  </label>
                  <EmailContactInput
                    type="email"
                    disabled={ruleForm.moveToTrash}
                    value={ruleForm.forward}
                    onChange={(next) => setRuleForm((p) => ({ ...p, forward: next }))}
                    contacts={contacts}
                    placeholder="es. contabilita@azienda.it"
                    inputClassName="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                disabled={savingRule}
                onClick={() => setRuleModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={savingRule}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {savingRule ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {ruleForm.editingFilterId ? 'Salva modifiche regola' : 'Attiva regola Gmail'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Tag or Category Modal */}
      {labelModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingLabel) setLabelModal(null);
          }}
        >
          <form
            onSubmit={(e) => void handleSaveLabelModal(e)}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {labelModal.kind === 'tag' ? (
                  <Tag className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                ) : (
                  <Folder className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                )}
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {labelModal.mode === 'create'
                    ? labelModal.kind === 'tag'
                      ? 'Nuovo Tag colorato'
                      : 'Nuova Categoria / Cartella'
                    : labelModal.kind === 'tag'
                    ? 'Modifica Tag'
                    : 'Modifica Categoria / Cartella'}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingLabel}
                onClick={() => setLabelModal(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-200">
                  Nome {labelModal.kind === 'tag' ? 'del tag' : 'della categoria / cartella'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={labelModal.name}
                  onChange={(e) =>
                    setLabelModal((p) => (p ? { ...p, name: e.target.value } : p))
                  }
                  placeholder={
                    labelModal.kind === 'tag'
                      ? 'es. Urgente, Da Approvare, VIP'
                      : 'es. Fatture, Clienti/2026'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-2 block font-semibold text-slate-700 dark:text-slate-200">
                  Colore {labelModal.kind === 'folder' ? '(opzionale)' : ''}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {labelModal.kind === 'folder' && (
                    <button
                      type="button"
                      onClick={() =>
                        setLabelModal((p) => (p ? { ...p, colorIdx: -1 } : p))
                      }
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        labelModal.colorIdx === -1
                          ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/40 dark:text-[#479EF5]'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Predefinito
                    </button>
                  )}
                  {ZENO_TAG_PALETTE.map((pal, idx) => (
                    <button
                      key={pal.bg}
                      type="button"
                      onClick={() =>
                        setLabelModal((p) => (p ? { ...p, colorIdx: idx } : p))
                      }
                      className={`flex h-7 w-7 items-center justify-center rounded-full border-2 transition-transform ${
                        labelModal.colorIdx === idx
                          ? 'scale-110 border-slate-900 dark:border-white'
                          : 'border-transparent hover:scale-105'
                      }`}
                      style={{ backgroundColor: pal.bg, color: pal.text }}
                      title={pal.name}
                    >
                      {labelModal.colorIdx === idx && <Check className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={savingLabel}
                onClick={() => setLabelModal(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={savingLabel || !labelModal.name.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                {savingLabel ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {labelModal.mode === 'create' ? 'Crea' : 'Salva modifiche'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Explicit Delete Confirmation Modal */}
      {deleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingBusy) setDeleteConfirm(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {deleteConfirm.kind === 'rule'
                    ? 'Eliminare questa regola Gmail?'
                    : deleteConfirm.labelKind === 'tag'
                    ? `Eliminare il tag "${getTagDisplayName(deleteConfirm.label.name)}"?`
                    : `Eliminare la categoria "${deleteConfirm.label.name}"?`}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {deleteConfirm.kind === 'rule'
                    ? 'Le future email non verranno più smistate automaticamente da questa regola. Le email già ricevute non verranno toccate.'
                    : 'Verrà rimossa solo l’etichetta da Gmail: tutte le email rimarranno al sicuro nel tuo account.'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeleteConfirm(null)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Conferma eliminazione
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
