import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Loader2, Sparkles, Workflow, X } from 'lucide-react';
import type { ThreadSummary } from '../lib/gmailApi';
import { createTask, listTaskLists } from '../lib/workspaceApis';
import {
  addBusinessDaysAtNine,
  analyzeEmailLifecycleWithGemini,
  classifyEmailForLifecycle,
  createOrReplaceEmailLifecycle,
  LIFECYCLE_COLOR_STYLES,
  LIFECYCLE_PRIORITY_META,
  type LifecyclePriority,
  type ZenoLifecycleTemplate,
} from '../lib/lifecycleService';
import { LifecycleIcon } from './LifecycleIcon';

interface LifecycleStartModalProps {
  open: boolean;
  thread: ThreadSummary | null;
  token: string;
  userEmail: string;
  templates: ZenoLifecycleTemplate[];
  onClose: () => void;
  onCreated: (caseId: string, alreadyExisted: boolean, taskCreated: boolean) => void;
  onOpenTemplateStudio?: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function toDateInputValue(ms: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseDateInputAtNine(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 0;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
}

export const LifecycleStartModal: React.FC<LifecycleStartModalProps> = ({
  open,
  thread,
  token,
  userEmail,
  templates,
  onClose,
  onCreated,
  onOpenTemplateStudio,
  onNotify,
}) => {
  const initialClassification = useMemo(() => {
    if (!thread) return null;
    const last = thread.lastMessage;
    return classifyEmailForLifecycle(
      {
        subject: last.subject || '',
        snippet: thread.snippet || last.snippet || '',
        bodyText: last.textBody || '',
        attachmentNames: (last.attachments || []).map((a) => a.filename),
        counterpartyName: last.fromName || last.fromEmail || '',
      },
      templates
    );
  }, [thread, templates]);

  const [templateId, setTemplateId] = useState<string>('offerta');
  const [stageIndex, setStageIndex] = useState<number>(0);
  const [priority, setPriority] = useState<LifecyclePriority>('normale');
  const [projectRef, setProjectRef] = useState<string>('');
  const [estimatedValue, setEstimatedValue] = useState<string>('');
  const [suggestedAction, setSuggestedAction] = useState<string>('');
  const [dueDateStr, setDueDateStr] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [outcome, setOutcome] = useState<string>('');
  const [createGoogleTask, setCreateGoogleTask] = useState<boolean>(false);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [aiApplied, setAiApplied] = useState<boolean>(false);

  useEffect(() => {
    if (!open || !thread || !initialClassification) return;
    setTemplateId(initialClassification.template.id);
    setStageIndex(initialClassification.suggestedStageIndex);
    setPriority(initialClassification.suggestedPriority);
    setProjectRef(initialClassification.detectedRef);
    setEstimatedValue(initialClassification.detectedValue);
    setSuggestedAction(initialClassification.suggestedAction);
    setDueDateStr(toDateInputValue(initialClassification.suggestedDueAtMs));
    setNotes('');
    setOutcome(initialClassification.template.outcomeOptions[0] || 'Conclusa');
    setCreateGoogleTask(initialClassification.confidence !== 'bassa');
    setAiApplied(false);
    setAnalyzing(false);
    setSaving(false);
  }, [open, thread?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === templateId) || templates[0],
    [templates, templateId]
  );

  if (!open || !thread || !selectedTemplate) return null;

  const clampedStageIdx = Math.max(0, Math.min(selectedTemplate.stages.length - 1, stageIndex));
  const currentStage = selectedTemplate.stages[clampedStageIdx];

  const handleSelectTemplate = (tpl: ZenoLifecycleTemplate) => {
    setTemplateId(tpl.id);
    const nextIdx = tpl.stages.length > 1 && !tpl.stages[1].isTerminal && stageIndex > 0 ? 1 : 0;
    setStageIndex(nextIdx);
    setOutcome(tpl.outcomeOptions[0] || 'Conclusa');
    setDueDateStr(toDateInputValue(addBusinessDaysAtNine(tpl.defaultFollowUpDays || 3)));
    const cleanSubj = (thread.lastMessage.subject || '')
      .replace(/^(?:\s*(?:re|fwd|fw|r|i)\s*:\s*)+/gi, '')
      .trim();
    const cp = thread.lastMessage.fromName || '';
    setSuggestedAction(
      cp && cleanSubj
        ? `${tpl.defaultTaskPrefix || 'Gestire'} per ${cp} — ${cleanSubj}`.slice(0, 240)
        : `${tpl.defaultTaskPrefix || 'Gestire'}: ${cleanSubj}`.slice(0, 240)
    );
  };

  const handleAnalyzeWithGemini = async () => {
    if (analyzing || !token) return;
    setAnalyzing(true);
    try {
      const result = await analyzeEmailLifecycleWithGemini(token, thread, templates);
      const matched = templates.find((t) => t.id === result.templateId);
      if (matched) {
        setTemplateId(matched.id);
        setOutcome(matched.outcomeOptions[0] || 'Conclusa');
        if (matched.stages[1] && !matched.stages[1].isTerminal) {
          setStageIndex(1);
        }
      }
      if (result.suggestedAction) setSuggestedAction(result.suggestedAction);
      if (result.projectRef) setProjectRef(result.projectRef);
      if (result.estimatedValue) setEstimatedValue(result.estimatedValue);
      setPriority(result.priority);
      setDueDateStr(toDateInputValue(addBusinessDaysAtNine(result.followUpDays)));
      if (result.summaryNote) {
        setNotes((prev) => (prev.trim() ? prev : result.summaryNote));
      }
      setAiApplied(true);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Analisi automatica non disponibile in questo momento.',
        'error'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      let linkedTaskId = '';
      let linkedTaskTitle = '';
      const taskTitle = (suggestedAction || thread.lastMessage.subject || 'Attività da email')
        .trim()
        .slice(0, 200);
      const dueAtMs = parseDateInputAtNine(dueDateStr);

      if (createGoogleTask && taskTitle && token) {
        try {
          const lists = await listTaskLists(token);
          const listId = lists[0]?.id || '@default';
          const noteLines = [
            `Ciclo Zeno: ${selectedTemplate.name} (${currentStage.label})`,
            `Da: ${thread.lastMessage.fromName} <${thread.lastMessage.fromEmail}>`,
            projectRef.trim() ? `Rif.: ${projectRef.trim()}` : '',
            estimatedValue.trim() ? `Valore: ${estimatedValue.trim()}` : '',
            notes.trim() ? `\n${notes.trim()}` : '',
          ].filter(Boolean);
          const created = await createTask(token, listId, {
            title: taskTitle,
            notes: noteLines.join('\n'),
            ...(dueDateStr ? { due: dueDateStr } : {}),
          });
          linkedTaskId = created.id || '';
          linkedTaskTitle = created.title || taskTitle;
        } catch {
          onNotify(
            'Ciclo avviato, ma non è stato possibile creare l’attività su Google Tasks.',
            'error'
          );
        }
      }

      const res = await createOrReplaceEmailLifecycle({
        gmailThreadId: thread.id,
        subject: thread.lastMessage.subject || '(senza oggetto)',
        snippet: thread.snippet || thread.lastMessage.snippet || '',
        messages: thread.messages,
        lastMessage: thread.lastMessage,
        template: selectedTemplate,
        stageIndex: clampedStageIdx,
        priority,
        projectRef,
        estimatedValue,
        suggestedAction,
        notes,
        dueAtMs,
        linkedTaskId,
        linkedTaskTitle,
        outcome: currentStage.isTerminal ? outcome : '',
        selfEmail: userEmail,
      });

      onCreated(res.caseId, res.alreadyExisted, Boolean(linkedTaskId));
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile avviare il ciclo di vita.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lc-start-title"
      className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Workflow className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <h2
                id="lc-start-title"
                className="font-display text-base font-bold text-slate-900 dark:text-white"
              >
                Avvia Email Lifecycle
              </h2>
            </div>
            <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-300">
              {thread.lastMessage.subject || '(senza oggetto)'}
              <span className="text-slate-400"> · {thread.lastMessage.fromName || thread.lastMessage.fromEmail}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAnalyzeWithGemini()}
              disabled={analyzing || saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 disabled:opacity-60 dark:border-sky-800 dark:bg-sky-950/50 dark:text-[#479EF5]"
              title="Suggerisci ciclo, attività, codice e importo analizzando il contenuto"
            >
              {analyzing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {analyzing ? 'Analizzo...' : 'Analizza email'}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Chiudi"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Form body */}
        <form onSubmit={handleSubmit} className="zeno-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {(aiApplied || (initialClassification && initialClassification.matchedKeywords.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
              <span>
                {aiApplied
                  ? 'Proposta aggiornata in base al contenuto completo del messaggio.'
                  : `Riconoscimento automatico (${initialClassification?.confidence}): parole rilevate “${initialClassification?.matchedKeywords.join(', ')}”.`}
              </span>
            </div>
          )}

          {/* Template selector */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Tipo di ciclo
              </label>
              {onOpenTemplateStudio && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTemplateStudio();
                  }}
                  className="text-xs font-medium text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                >
                  Personalizza o crea nuovo
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {templates.map((tpl) => {
                const active = tpl.id === selectedTemplate.id;
                const style = LIFECYCLE_COLOR_STYLES[tpl.accentColor];
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl)}
                    className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                      active
                        ? 'border-[#0F6CBD] bg-sky-50/80 ring-1 ring-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/40 dark:ring-[#479EF5]'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${style.softBg} ${style.softText}`}>
                        <LifecycleIcon iconKey={tpl.iconKey} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {tpl.name}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {tpl.stages.length} fasi · follow-up {tpl.defaultFollowUpDays}g
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Initial stage picker */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Fase iniziale
            </label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {selectedTemplate.stages.map((st, idx) => {
                const isSelected = idx === clampedStageIdx;
                const stStyle = LIFECYCLE_COLOR_STYLES[st.color];
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStageIndex(idx)}
                    className={`w-full text-left flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      isSelected
                        ? `${stStyle.softBg} ${stStyle.softBorder} ${stStyle.softText} font-semibold`
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className={`h-2 w-2 shrink-0 rounded-full ${stStyle.dot}`} />
                    <span className="truncate">
                      {idx + 1}. {st.label}
                    </span>
                  </button>
                );
              })}
            </div>
            {currentStage.description && (
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                {currentStage.description}
                {currentStage.monitorsReply && !currentStage.isTerminal
                  ? ' · Il monitoraggio risposta verrà attivato automaticamente.'
                  : ''}
              </p>
            )}
          </div>

          {currentStage.isTerminal && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Esito chiusura
              </label>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {selectedTemplate.outcomeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Proposed activity & Google Tasks creation */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50">
            <label
              htmlFor="lc-start-action"
              className="mb-1 block text-xs font-semibold text-slate-800 dark:text-slate-100"
            >
              Attività proposta
            </label>
            <input
              id="lc-start-action"
              type="text"
              maxLength={240}
              value={suggestedAction}
              onChange={(e) => setSuggestedAction(e.target.value)}
              placeholder="Es. Preparare offerta per il cliente"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={createGoogleTask}
                onChange={(e) => setCreateGoogleTask(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
              />
              <CheckSquare className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span>Crea subito questa attività anche in Google Tasks</span>
            </label>
          </div>

          {/* Metadata grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="lc-start-ref"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Progetto / Codice preventivo / Rif.
              </label>
              <input
                id="lc-start-ref"
                type="text"
                maxLength={120}
                value={projectRef}
                onChange={(e) => setProjectRef(e.target.value)}
                placeholder="Es. PRV-2026-042 o Commessa Alpha"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="lc-start-val"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Valore stimato (opzionale)
              </label>
              <input
                id="lc-start-val"
                type="text"
                maxLength={40}
                value={estimatedValue}
                onChange={(e) => setEstimatedValue(e.target.value)}
                placeholder="Es. € 8.500"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="lc-start-priority"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Priorità
              </label>
              <select
                id="lc-start-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as LifecyclePriority)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {(['bassa', 'normale', 'alta', 'urgente'] as LifecyclePriority[]).map((p) => (
                  <option key={p} value={p}>
                    {LIFECYCLE_PRIORITY_META[p].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="lc-start-due"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Scadenza / Controllo risposta
              </label>
              <input
                id="lc-start-due"
                type="date"
                value={dueDateStr}
                onChange={(e) => setDueDateStr(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="lc-start-notes"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Note operative (opzionale)
            </label>
            <textarea
              id="lc-start-notes"
              rows={2}
              maxLength={4000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Dettagli utili, vincoli del cliente, condizioni richieste..."
              className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </form>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Annulla
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Workflow className="h-3.5 w-3.5" />}
            {saving ? 'Salvataggio...' : 'Avvia ciclo'}
          </button>
        </div>
      </div>
    </div>
  );
};
