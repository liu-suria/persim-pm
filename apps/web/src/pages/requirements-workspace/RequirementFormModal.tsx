import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  errorText,
  type EndpointItem,
  type PriorityDictItem,
  type RequirementItem,
  type RequirementStatus,
  type StatusItemConfig,
} from '@persim/shared';
import { api } from '../../lib/api';
import type { ProjectKpiItem } from '../../lib/api/lifecycle';
import type { RequirementWithStrategy } from '../../lib/api/requirements-pages';
import { confirmMessage } from '../../components/ui/feedback';
import { Overlay } from '../../components/ui/Overlay';
import { EMPTY_REQUIREMENT_DEFINITION, definitionToFields, parseRequirementDefinition } from './requirementDefinition';
import { useRequirementAiCopilot } from './useRequirementAiCopilot';
import { RequirementAiPanel } from './RequirementAiPanel';
import { RequirementBasicsCard } from './RequirementBasicsCard';
import type { RequirementAiMode, RequirementFieldKey } from './requirement-ai-merge';
import { RequirementAiFieldBadge, RequirementFormFooter, RequirementFormHeader } from './form/RequirementFormHeader';
import { RequirementStrategyFields } from './form/RequirementStrategyFields';
import { RequirementScopeAcceptanceFields } from './form/RequirementScopeAcceptanceFields';
import {
  buildRequirementCreatePayload,
  buildRequirementUpdatePatch,
  extractInitialRequirementSnapshot,
  isRequirementFormDirty,
  loadRequirementProjectConfigs,
  parseAppetiteDaysInput,
  type RequirementFieldSnapshot,
  type RequirementInitialSnapshot,
} from './form/requirementFormSubmission';

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  idea: { label: '想法', cls: 'bg-violet-50 text-violet-700' },
  draft: { label: '草稿', cls: 'bg-stone-100 text-stone-700' },
  in_review: { label: '评审中', cls: 'bg-amber-50 text-amber-700' },
  confirmed: { label: '已定稿', cls: 'bg-emerald-50 text-emerald-700' },
  in_dev: { label: '研发中', cls: 'bg-sky-50 text-sky-700' },
  shipped: { label: '已上线', cls: 'bg-brand-soft text-brand-ink' },
  archived: { label: '已归档', cls: 'bg-stone-100 text-stone-400' },
};

const EMPTY_FIELDS: RequirementFieldSnapshot = definitionToFields(EMPTY_REQUIREMENT_DEFINITION, '', '');

interface RequirementFormModalProps {
  open: boolean;
  mode?: 'create' | 'edit';
  projectId?: string;
  requirement?: RequirementWithStrategy | null;
  defaultEndpointId?: string | null;
  endpoints: EndpointItem[];
  hasPrdContent?: boolean;
  prdBadgeText?: string;
  pageCount?: number;
  autoTriggerAiMode?: RequirementAiMode | null;
  onAutoTriggerConsumed?: () => void;
  onClose: () => void;
  onSaved: (saved: RequirementItem, opts?: { openWorkOrder?: boolean }) => void;
}

export function RequirementFormModal({
  open,
  mode,
  projectId,
  requirement,
  defaultEndpointId,
  endpoints,
  hasPrdContent = false,
  prdBadgeText,
  pageCount = 0,
  autoTriggerAiMode = null,
  onAutoTriggerConsumed,
  onClose,
  onSaved,
}: RequirementFormModalProps) {
  const effectiveMode: 'create' | 'edit' = mode ?? (requirement ? 'edit' : 'create');
  const resolvedProjectId = projectId || requirement?.projectId || '';
  const isEdit = effectiveMode === 'edit' && Boolean(requirement);

  const [fields, setFields] = useState<RequirementFieldSnapshot>(EMPTY_FIELDS);
  const setField = useCallback((key: RequirementFieldKey, value: string) => {
    setFields(prev => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);
  const { title, summary, background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText } = fields;
  const [status, setStatus] = useState<RequirementStatus>('draft');
  const [priority, setPriority] = useState<string>('p1');
  const [docMode, setDocMode] = useState<'prd' | 'quick_spec'>('prd');
  const [pinned, setPinned] = useState(false);
  const [endpointIds, setEndpointIds] = useState<string[]>([]);
  const [appetiteDaysInput, setAppetiteDaysInput] = useState('');
  const [primaryKpiId, setPrimaryKpiId] = useState('');
  const [openWorkOrderAfterCreate, setOpenWorkOrderAfterCreate] = useState(false);

  const [customStatuses, setCustomStatuses] = useState<StatusItemConfig[] | null>(null);
  const [customPriorities, setCustomPriorities] = useState<PriorityDictItem[] | null>(null);
  const [projectKpis, setProjectKpis] = useState<ProjectKpiItem[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [freshCopy, setFreshCopy] = useState<RequirementWithStrategy | null>(null);

  const autoTriggeredRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const sessionRef = useRef(0);
  const savingSession = useRef<number | null>(null);
  const saveAttempt = useRef(0);
  const initialRef = useRef<RequirementInitialSnapshot | null>(null);
  const statusTouchedRef = useRef(false);
  const liveRef = useRef<RequirementFieldSnapshot>(fields);
  liveRef.current = fields;
  const metaRef = useRef({ status: status as string, priority, docMode, pinned, endpointIds, appetiteDaysInput, primaryKpiId });
  metaRef.current = { status, priority, docMode, pinned, endpointIds, appetiteDaysInput, primaryKpiId };

  const ai = useRequirementAiCopilot({
    projectId: resolvedProjectId,
    requirementId: isEdit ? requirement?.id : undefined,
    fields,
    liveRef,
    setField,
    docMode,
    endpointIds,
    sessionRef,
  });

  useEffect(() => {
    savingSession.current = null;
    setBusy(false);
    if (!open) {
      setFreshCopy(null);
      autoTriggeredRef.current = false;
      sessionRef.current += 1;
      return;
    }
    const session = ++sessionRef.current;
    statusTouchedRef.current = false;

    const req = freshCopy && freshCopy.id === requirement?.id ? freshCopy : requirement;
    if (isEdit && req) {
      const snap = extractInitialRequirementSnapshot(req);
      setFields(snap.fields);
      setStatus(snap.status as RequirementStatus);
      setPriority(snap.priority);
      setDocMode(snap.docMode);
      setPinned(snap.pinned);
      setEndpointIds(snap.endpointIds);
      setAppetiteDaysInput(snap.appetiteDays !== null ? String(snap.appetiteDays) : '');
      setPrimaryKpiId(snap.primaryKpiId ?? '');
      initialRef.current = snap;
    } else {
      initialRef.current = null;
      setFields(EMPTY_FIELDS);
      setStatus('draft');
      setPriority('p1');
      setDocMode('prd');
      setPinned(false);
      setEndpointIds(defaultEndpointId ? [defaultEndpointId] : []);
      setAppetiteDaysInput('');
      setPrimaryKpiId('');
      setOpenWorkOrderAfterCreate(false);
    }

    setError(null);
    setConflict(false);
    ai.reset();
    setCustomStatuses(null);
    setCustomPriorities(null);
    setProjectKpis([]);

    if (resolvedProjectId) {
      loadRequirementProjectConfigs({
        projectId: resolvedProjectId,
        isEdit,
        isCurrent: () => session === sessionRef.current,
        isStatusTouched: () => statusTouchedRef.current,
        onStatuses: setCustomStatuses,
        onDefaultStatus: setStatus,
        onPriorities: setCustomPriorities,
        onKpis: setProjectKpis,
      });
    }
    return () => { sessionRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init per requirement id, not per refreshed object
  }, [open, isEdit, requirement?.id, freshCopy?.updatedAt, defaultEndpointId, resolvedProjectId]);

  const filledCount = useMemo(
    () => [summary, background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText].filter(v => v.trim().length > 0).length,
    [summary, background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText]
  );

  useEffect(() => {
    if (!open || !autoTriggerAiMode || autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    const def = requirement ? parseRequirementDefinition(requirement.jtbdJson) : null;
    const epIds = requirement
      ? (requirement.endpointIds?.length ? requirement.endpointIds : requirement.endpointId ? [requirement.endpointId] : [])
      : (defaultEndpointId ? [defaultEndpointId] : []);
    void ai.run(autoTriggerAiMode, {
      idea: '',
      requirementId: requirement?.id,
      docMode: requirement?.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
      endpointIds: epIds,
      ...definitionToFields(def ?? EMPTY_REQUIREMENT_DEFINITION, requirement?.title ?? '', requirement?.summary ?? ''),
    });
    onAutoTriggerConsumed?.();
  }, [open, autoTriggerAiMode, requirement, defaultEndpointId, ai.run, onAutoTriggerConsumed]);

  const requestClose = useCallback(async () => {
    if (savingSession.current !== null) return;
    const session = sessionRef.current;
    const attempt = saveAttempt.current;
    const dirty = isRequirementFormDirty({
      aiIdea: ai.idea,
      live: liveRef.current,
      meta: metaRef.current,
      initAll: initialRef.current,
      statusTouched: statusTouchedRef.current,
      defaultEndpointId,
      openWorkOrderAfterCreate,
    });
    if (dirty && !(await confirmMessage('放弃未保存的需求修改？关闭后无法恢复当前输入。', {
      confirmLabel: '放弃修改',
      danger: true,
    }))) return;
    if (session === sessionRef.current && attempt === saveAttempt.current) onClose();
  }, [ai.idea, defaultEndpointId, openWorkOrderAfterCreate, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="alertdialog"]') || e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) formRef.current?.requestSubmit();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        if (busy) return;
        void requestClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, busy, requestClose]);

  if (!open) return null;

  const renderFieldBadge = (key: RequirementFieldKey) => (
    <RequirementAiFieldBadge changed={ai.changed} fieldKey={key} onUndo={ai.undoField} />
  );

  const fieldCls = (key: RequirementFieldKey, base: string) =>
    ai.changed.has(key)
      ? `${base} border-indigo-400 bg-violet-50/60 ring-2 ring-indigo-200/70`
      : `${base} border-stone-200 bg-white`;

  const handleReloadConflict = async () => {
    if (!requirement) return;
    const session = sessionRef.current;
    const targetId = requirement.id;
    const stillHere = () => session === sessionRef.current;
    try {
      const list = await api.listRequirements(resolvedProjectId);
      if (!stillHere()) return;
      const latest = list.find(r => r.id === targetId);
      if (latest) setFreshCopy(latest);
      else setError('这条需求已不存在，请关闭弹窗');
    } catch (e) {
      if (!stillHere()) return;
      setError(errorText(e, '载入最新内容失败'));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingSession.current !== null) return;
    if (!title.trim()) {
      setError('需求标题不能为空');
      return;
    }
    const appetite = parseAppetiteDaysInput(appetiteDaysInput);
    if (appetite.error) {
      setError(appetite.error);
      return;
    }
    const normalizedKpiId = primaryKpiId.trim() || null;
    const session = sessionRef.current;
    savingSession.current = session;
    saveAttempt.current += 1;
    ai.stop();
    setBusy(true);
    setError(null);
    try {
      if (isEdit && requirement) {
        const patch = buildRequirementUpdatePatch({
          fields: liveRef.current,
          status,
          priority,
          docMode,
          pinned,
          endpointIds,
          appetiteDays: appetite.value,
          primaryKpiId: normalizedKpiId,
          init: initialRef.current,
          fallbackJtbdJson: requirement.jtbdJson,
        });
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        const updated = await api.updateRequirement(requirement.id, {
          ...patch,
          expectedUpdatedAt: initialRef.current?.updatedAt ?? requirement.updatedAt,
        });
        if (session !== sessionRef.current) return;
        onSaved(updated);
        onClose();
      } else {
        if (!resolvedProjectId) throw new Error('缺少项目 ID，无法创建需求');
        const created = await api.createRequirement(resolvedProjectId, buildRequirementCreatePayload({
          fields: liveRef.current,
          status,
          statusTouched: statusTouchedRef.current,
          priority,
          docMode,
          pinned,
          endpointIds,
          appetiteDays: appetite.value,
          primaryKpiId: normalizedKpiId,
        }));
        if (session !== sessionRef.current) return;
        onSaved(created, { openWorkOrder: openWorkOrderAfterCreate });
        onClose();
      }
    } catch (err) {
      if (session !== sessionRef.current) return;
      setError(errorText(err, isEdit ? '更新需求失败' : '创建需求失败'));
      setConflict(isEdit && (err as { status?: number })?.status === 409);
    } finally {
      if (savingSession.current === session && sessionRef.current === session) {
        savingSession.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <Overlay guardsOwnInput onDismiss={requestClose}>
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="relative w-full max-w-5xl rounded-2xl border border-line bg-white shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        <fieldset disabled={busy} className="contents">
          <RequirementFormHeader
            isEdit={isEdit}
            requirementCode={requirement?.code}
            hasPrdContent={hasPrdContent}
            prdBadgeText={prdBadgeText}
            filledCount={filledCount}
            busy={busy}
            onClose={requestClose}
          />

          <div className="min-h-0 flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-line/80 bg-canvas/80 p-4 space-y-4 lg:overflow-y-auto">
              <RequirementAiPanel ai={ai} isEdit={isEdit} pageCount={pageCount} hasPrdContent={hasPrdContent} prdBadgeText={prdBadgeText} />
              <RequirementBasicsCard
                docMode={docMode}
                onDocMode={setDocMode}
                status={status}
                onStatus={next => { statusTouchedRef.current = true; setStatus(next); }}
                customStatuses={customStatuses}
                priority={priority}
                onPriority={setPriority}
                customPriorities={customPriorities}
                endpoints={endpoints}
                endpointIds={endpointIds}
                onToggleEndpoint={id => setEndpointIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))}
                pinned={pinned}
                onPinned={setPinned}
              />
            </div>

            <div className="lg:col-span-8 p-5 space-y-4 bg-white lg:overflow-y-auto">
              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 space-y-1.5">
                  <div>{error}</div>
                  {conflict && requirement && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReloadConflict()}
                      className="font-semibold underline underline-offset-2 hover:text-rose-900"
                    >
                      载入对方保存的最新内容（会丢掉你这次没保存的修改）
                    </button>
                  )}
                </div>
              )}

              <RequirementStrategyFields
                isEdit={isEdit}
                title={title}
                summary={summary}
                background={background}
                goal={goal}
                targetUsersText={targetUsersText}
                metricsText={metricsText}
                appetiteDaysInput={appetiteDaysInput}
                primaryKpiId={primaryKpiId}
                projectKpis={projectKpis}
                onFieldChange={setField}
                onAppetiteDaysChange={setAppetiteDaysInput}
                onPrimaryKpiChange={setPrimaryKpiId}
                renderFieldBadge={renderFieldBadge}
                fieldCls={fieldCls}
              />

              <RequirementScopeAcceptanceFields
                inScope={inScope}
                outOfScope={outOfScope}
                acceptanceText={acceptanceText}
                onFieldChange={setField}
                renderFieldBadge={renderFieldBadge}
                fieldCls={fieldCls}
              />
            </div>
          </div>

          <RequirementFormFooter
            isEdit={isEdit}
            busy={busy}
            openWorkOrderAfterCreate={openWorkOrderAfterCreate}
            onToggleOpenWorkOrder={setOpenWorkOrderAfterCreate}
            onClose={requestClose}
          />
        </fieldset>
      </form>
    </Overlay>
  );
}
