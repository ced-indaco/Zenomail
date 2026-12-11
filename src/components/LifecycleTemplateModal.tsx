import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteLifecycleTemplateDoc,
  LIFECYCLE_COLOR_STYLES,
  LIFECYCLE_COLORS,
  sanitizeStageId,
  saveLifecycleTemplate,
  type LifecycleColorKey,
  type LifecycleIconKey,
  type LifecycleStageDef,
  type ZenoLifecycleTemplate,
} from '../lib/lifecycleService';
import { LIFECYCLE_ICON_OPTIONS, LifecycleIcon } from './LifecycleIcon';

interface LifecycleTemplateModalProps {
  open: boolean;
  templates: ZenoLifecycleTemplate[];
  initialTemplateId?: string;
  onClose: () => void;
  onSaved: (templateId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface EditableDraft {
  id?: string;
  firestoreDocId?: string;
  isBuiltIn: boolean;
  isCustomized?: boolean;
  name: string;
  description: string;
  iconKey: LifecycleIconKey;
  accentColor: LifecycleColorKey;
  keywordsText: string;
  defaultTaskPrefix: string;
  defaultFollowUpDays: number;
  outcomesText: string;
  stages: LifecycleStageDef[];
}

function templateToDraft(tpl: ZenoLifecycleTemplate): EditableDraft {
  return {
    id: tpl.id,
    firestoreDocId: tpl.firestoreDocId,
    isBuiltIn: tpl.isBuiltIn,
    isCustomized: tpl.isCustomized,
    name: tpl.name,
    description: tpl.description,
    iconKey: tpl.iconKey,
    accentColor: tpl.accentColor,
    keywordsText: tpl.keywords.join(', '),
    defaultTaskPrefix: tpl.defaultTaskPrefix,
    defaultFollowUpDays: tpl.defaultFollowUpDays,
    outcomesText: tpl.outcomeOptions.join(', '),
    stages: tpl.stages.map((s) => ({ ...s })),
  };
}

function createBlankDraft(): EditableDraft {
  return {
    isBuiltIn: false,
    name: 'Nuovo processo',
    description: '',
    iconKey: 'layers',
    accentColor: 'blue',
    keywordsText: '',
    defaultTaskPrefix: 'Gestire richiesta',
    defaultFollowUpDays: 3,
    outcomesText: 'Completata, Annullata',
    stages: [
      {
        id: 'nuova',
        label: 'Nuova',
        description: 'Comunicazione ricevuta.',
        color: 'slate',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'in_lavorazione',
        label: 'In lavorazione',
        description: 'Presa in carico.',
        color: 'blue',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      },
      {
        id: 'in_attesa',
        label: 'In attesa',
        description: 'In attesa di risposta esterna.',
        color: 'violet',
        monitorsReply: true,
        autoOnOutbound: true,
        isTerminal: false,
      },
      {
        id: 'conclusa',
        label: 'Conclusa',
        description: 'Iter terminato.',
        color: 'emerald',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: true,
      },
    ],
  };
}

export const LifecycleTemplateModal: React.FC<LifecycleTemplateModalProps> = ({
  open,
  templates,
  initialTemplateId,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [draft, setDraft] = useState<EditableDraft>(createBlankDraft);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const found =
      (initialTemplateId && templates.find((t) => t.id === initialTemplateId)) || templates[0];
    if (found) {
      setSelectedKey(found.id);
      setDraft(templateToDraft(found));
    } else {
      setSelectedKey('__new__');
      setDraft(createBlankDraft());
    }
  }, [open, initialTemplateId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !deleting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, deleting, onClose]);

  if (!open) return null;

  const updateStage = (idx: number, patch: Partial<LifecycleStageDef>) => {
    setDraft((prev) => ({
      ...prev,
      stages: prev.stages.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const moveStage = (idx: number, delta: -1 | 1) => {
    setDraft((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.stages.length) return prev;
      const copy = [...prev.stages];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return { ...prev, stages: copy };
    });
  };

  const addStage = () => {
    setDraft((prev) => {
      if (prev.stages.length >= 10) return prev;
      const insertAt = Math.max(1, prev.stages.length - 1);
      const next: LifecycleStageDef = {
        id: sanitizeStageId(`fase_${prev.stages.length + 1}`, prev.stages.length),
        label: `Fase ${insertAt + 1}`,
        description: '',
        color: 'indigo',
        monitorsReply: false,
        autoOnOutbound: false,
        isTerminal: false,
      };
      const copy = [...prev.stages];
      copy.splice(insertAt, 0, next);
      return { ...prev, stages: copy };
    });
  };

  const removeStage = (idx: number) => {
    setDraft((prev) => {
      if (prev.stages.length <= 2) return prev;
      return { ...prev, stages: prev.stages.filter((_, i) => i !== idx) };
    });
  };

  const handleSave = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      onNotify('Inserisci un nome per il ciclo di vita.', 'error');
      return;
    }
    setSaving(true);
    try {
      const keywords = draft.keywordsText
        .split(/[,;\n]/)
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 25);
      const outcomeOptions = draft.outcomesText
        .split(/[,;\n]/)
        .map((o) => o.trim())
        .filter(Boolean)
        .slice(0, 8);
      const savedId = await saveLifecycleTemplate({
        id: draft.id,
        firestoreDocId: draft.firestoreDocId,
        isBuiltIn: draft.isBuiltIn,
        name: draft.name,
        description: draft.description,
        iconKey: draft.iconKey,
        accentColor: draft.accentColor,
        keywords,
        defaultTaskPrefix: draft.defaultTaskPrefix,
        defaultFollowUpDays: draft.defaultFollowUpDays,
        outcomeOptions,
        stages: draft.stages,
      });
      onNotify(`Ciclo “${draft.name.trim()}” salvato.`, 'success');
      onSaved(savedId);
      setSelectedKey(savedId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Errore salvataggio ciclo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrReset = async () => {
    if (!draft.firestoreDocId || deleting) return;
    setDeleting(true);
    try {
      await deleteLifecycleTemplateDoc(draft.firestoreDocId);
      onNotify(
        draft.isBuiltIn
          ? `Ciclo “${draft.name}” ripristinato ai valori predefiniti.`
          : `Ciclo “${draft.name}” eliminato.`,
        'success'
      );
      const fallback = templates.find((t) => t.id !== draft.id) || templates[0];
      if (draft.isBuiltIn) {
        onClose();
      } else if (fallback) {
        setSelectedKey(fallback.id);
        setDraft(templateToDraft(fallback));
      } else {
        setSelectedKey('__new__');
        setDraft(createBlankDraft());
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Operazione non riuscita.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lc-studio-title"
      className="fixed inset-0 z-[145] flex items-center justify-center bg-slate-950/50 p-2 backdrop-blur-[2px] sm:p-5"
      onClick={() => {
        if (!saving && !deleting) onClose();
      }}
    >
      <div
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2
              id="lc-studio-title"
              className="font-display text-base font-bold text-slate-900 dark:text-white"
            >
              Personalizza cicli di vita
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Adatta le fasi predefinite o crea nuovi flussi per contratti, sinistri, acquisti o onboarding.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Template list sidebar */}
          <div className="zeno-scroll flex shrink-0 flex-col gap-1 border-b border-slate-200 bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-slate-950 md:w-60 md:overflow-y-auto md:border-b-0 md:border-r">
            <button
              type="button"
              onClick={() => {
                setSelectedKey('__new__');
                setDraft(createBlankDraft());
              }}
              className="mb-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
            >
              <Plus className="h-3.5 w-3.5" />
              Nuovo ciclo
            </button>
            <div className="flex gap-1.5 overflow-x-auto md:flex-col md:overflow-visible">
              {templates.map((tpl) => {
                const active = selectedKey === tpl.id;
                const st = LIFECYCLE_COLOR_STYLES[tpl.accentColor];
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setSelectedKey(tpl.id);
                      setDraft(templateToDraft(tpl));
                    }}
                    className={`w-full text-left flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors md:shrink ${
                      active
                        ? 'bg-white font-semibold text-[#0F6CBD] shadow-xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#479EF5] dark:ring-slate-700'
                        : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-900'
                    }`}
                  >
                    <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${st.softBg} ${st.softText}`}>
                      <LifecycleIcon iconKey={tpl.iconKey} className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{tpl.name}</span>
                    {tpl.isCustomized && (
                      <span className="text-[10px] font-normal text-slate-400">mod.</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editor workspace */}
          <div className="zeno-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Nome del ciclo
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={draft.name}
                  onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Icona
                  </label>
                  <select
                    value={draft.iconKey}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, iconKey: e.target.value as LifecycleIconKey }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {LIFECYCLE_ICON_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Colore
                  </label>
                  <select
                    value={draft.accentColor}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, accentColor: e.target.value as LifecycleColorKey }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {LIFECYCLE_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {LIFECYCLE_COLOR_STYLES[c].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Descrizione breve
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={draft.description}
                  onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Quando utilizzare questo ciclo di vita..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Prefisso attività proposta
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={draft.defaultTaskPrefix}
                  onChange={(e) => setDraft((p) => ({ ...p, defaultTaskPrefix: e.target.value }))}
                  placeholder="Es. Preparare offerta"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Giorni attesa risposta predefiniti
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={draft.defaultFollowUpDays}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      defaultFollowUpDays: Math.max(1, Math.min(60, Number(e.target.value) || 3)),
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Parole chiave per il riconoscimento automatico (separate da virgola)
                </label>
                <input
                  type="text"
                  value={draft.keywordsText}
                  onChange={(e) => setDraft((p) => ({ ...p, keywordsText: e.target.value }))}
                  placeholder="preventivo, offerta, quotazione, listino"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Esiti di chiusura disponibili (separati da virgola)
                </label>
                <input
                  type="text"
                  value={draft.outcomesText}
                  onChange={(e) => setDraft((p) => ({ ...p, outcomesText: e.target.value }))}
                  placeholder="Accettata, Rifiutata, Chiusa senza esito"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            {/* Ordered Stages Builder */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Fasi del ciclo ({draft.stages.length}/10)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Configura l’ordine delle fasi e quali attivano l’avanzamento all’invio o il monitoraggio risposte.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addStage}
                  disabled={draft.stages.length >= 10}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Aggiungi fase
                </button>
              </div>

              <div className="space-y-2">
                {draft.stages.map((st, idx) => {
                  const style = LIFECYCLE_COLOR_STYLES[st.color];
                  return (
                    <div
                      key={`${st.id}-${idx}`}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold text-slate-500">
                          {idx + 1}
                        </span>
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
                        <input
                          type="text"
                          maxLength={40}
                          value={st.label}
                          onChange={(e) => updateStage(idx, { label: e.target.value })}
                          placeholder="Nome fase"
                          className="min-w-[140px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        <select
                          value={st.color}
                          onChange={(e) =>
                            updateStage(idx, { color: e.target.value as LifecycleColorKey })
                          }
                          aria-label="Colore fase"
                          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          {LIFECYCLE_COLORS.map((c) => (
                            <option key={c} value={c}>
                              {LIFECYCLE_COLOR_STYLES[c].label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => moveStage(idx, -1)}
                            disabled={idx === 0}
                            title="Sposta su"
                            className="rounded p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-700"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStage(idx, 1)}
                            disabled={idx === draft.stages.length - 1}
                            title="Sposta giù"
                            className="rounded p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-700"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeStage(idx)}
                            disabled={draft.stages.length <= 2}
                            title="Rimuovi fase"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        maxLength={140}
                        value={st.description}
                        onChange={(e) => updateStage(idx, { description: e.target.value })}
                        placeholder="Descrizione fase (opzionale)"
                        className="mt-2 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      />
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={st.autoOnOutbound}
                            disabled={st.isTerminal}
                            onChange={(e) => updateStage(idx, { autoOnOutbound: e.target.checked })}
                            className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                          />
                          Avanza qui quando rispondi
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={st.monitorsReply}
                            disabled={st.isTerminal}
                            onChange={(e) => updateStage(idx, { monitorsReply: e.target.checked })}
                            className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                          />
                          Monitora risposta cliente
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={st.isTerminal}
                            onChange={(e) =>
                              updateStage(idx, {
                                isTerminal: e.target.checked,
                                ...(e.target.checked
                                  ? { monitorsReply: false, autoOnOutbound: false }
                                  : {}),
                              })
                            }
                            className="h-3.5 w-3.5 rounded accent-emerald-600"
                          />
                          Fase conclusiva
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div>
            {draft.firestoreDocId && (
              <button
                type="button"
                onClick={() => void handleDeleteOrReset()}
                disabled={deleting || saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : draft.isBuiltIn ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {draft.isBuiltIn ? 'Ripristina predefinito' : 'Elimina ciclo'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving || deleting}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Chiudi
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || deleting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {saving ? 'Salvataggio...' : 'Salva ciclo'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
