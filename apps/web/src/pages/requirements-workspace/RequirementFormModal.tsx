import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import type {
  EndpointItem,
  PriorityDictItem,
  RequirementItem,
  RequirementStatus,
  StatusItemConfig,
} from '@persim/shared';
import { api } from '../../lib/api';
import type { ProjectKpiItem } from '../../lib/api/lifecycle';
import type { RequirementWithStrategy } from '../../lib/api/requirements-pages';
import { Button } from '../../components/ui/Button';
import {
  EMPTY_REQUIREMENT_DEFINITION,
  definitionToFields,
  fieldsToDefinition,
  parseRequirementDefinition,
  serializeRequirementDefinition,
  splitTokens,
} from './requirementDefinition';
import { useRequirementAiCopilot } from './useRequirementAiCopilot';
import { RequirementAiPanel } from './RequirementAiPanel';
import { RequirementBasicsCard } from './RequirementBasicsCard';
import type { RequirementAiMode, RequirementFieldKey } from './requirement-ai-merge';
import { errorText } from '@persim/shared';
import { Overlay } from '../../components/ui/Overlay';

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  idea: { label: '想法', cls: 'bg-violet-50 text-violet-700' },
  draft: { label: '草稿', cls: 'bg-stone-100 text-stone-700' },
  in_review: { label: '评审中', cls: 'bg-amber-50 text-amber-700' },
  confirmed: { label: '已定稿', cls: 'bg-emerald-50 text-emerald-700' },
  in_dev: { label: '研发中', cls: 'bg-sky-50 text-sky-700' },
  shipped: { label: '已上线', cls: 'bg-brand-soft text-brand-ink' },
  archived: { label: '已归档', cls: 'bg-stone-100 text-stone-400' },
};


type EditableFieldKey = RequirementFieldKey;

type FieldSnapshot = Record<EditableFieldKey, string>;

const EMPTY_FIELDS: FieldSnapshot = definitionToFields(EMPTY_REQUIREMENT_DEFINITION, '', '');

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

  // Form fields
  // The nine text fields live in one record so loading, resetting, AI suggestions and undo treat them alike.
  const [fields, setFields] = useState<FieldSnapshot>(EMPTY_FIELDS);
  const setField = useCallback((key: EditableFieldKey, value: string) => {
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

  // Project config
  const [customStatuses, setCustomStatuses] = useState<StatusItemConfig[] | null>(null);
  const [customPriorities, setCustomPriorities] = useState<PriorityDictItem[] | null>(null);
  const [projectKpis, setProjectKpis] = useState<ProjectKpiItem[]>([]);

  // Save state
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a 409 the person can load the colleague's newer copy (dropping their own unsaved edits).
  const [conflict, setConflict] = useState(false);
  const [freshCopy, setFreshCopy] = useState<RequirementWithStrategy | null>(null);

  // Built-in AI copilot state

  const autoTriggeredRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Bumped whenever the modal (re)opens for a requirement; an AI reply from an earlier session is dropped.
  const sessionRef = useRef(0);
  const savingSession = useRef<number | null>(null);
  const saveAttempt = useRef(0);
  // Values the editor loaded, so a save only sends what the user actually changed.
  const initialRef = useRef<{
    fields: FieldSnapshot;
    status: string;
    priority: string;
    docMode: 'prd' | 'quick_spec';
    pinned: boolean;
    endpointIds: string[];
    appetiteDays: number | null;
    primaryKpiId: string | null;
    /** updatedAt of the copy the form was filled from — the save's concurrency check uses this. */
    updatedAt: string;
    /** Raw jtbd_json of that same copy: the base the edited definition is merged into. */
    jtbdJson: string | null;
  } | null>(null);
  const statusTouchedRef = useRef(false);
  const liveFields = fields;
  const liveRef = useRef<FieldSnapshot>(liveFields);
  liveRef.current = liveFields;
  const metaRef = useRef({ status: status as string, priority, docMode, pinned, endpointIds, appetiteDaysInput, primaryKpiId });
  metaRef.current = { status, priority, docMode, pinned, endpointIds, appetiteDaysInput, primaryKpiId };
  const ai = useRequirementAiCopilot({
    projectId: resolvedProjectId, requirementId: isEdit ? requirement?.id : undefined, fields, liveRef, setField,
    docMode, endpointIds, sessionRef,
  });


  // Reset form when opened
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
      const def = parseRequirementDefinition(req.jtbdJson);
      setFields(definitionToFields(def, req.title, req.summary || ''));
      setStatus((req.reviewStatus || req.status) as RequirementStatus);
      setPriority(req.priority || 'p1');
      setDocMode(req.docMode === 'quick_spec' ? 'quick_spec' : 'prd');
      setPinned(Boolean(req.pinned));
      const loadedEndpointIds =
        req.endpointIds && req.endpointIds.length > 0
          ? req.endpointIds
          : req.endpointId
            ? [req.endpointId]
            : [];
      setEndpointIds(loadedEndpointIds);
      const loadedAppetite = typeof req.appetiteDays === 'number' && Number.isFinite(req.appetiteDays) ? req.appetiteDays : null;
      const loadedKpiId = req.primaryKpiId ?? null;
      setAppetiteDaysInput(loadedAppetite !== null ? String(loadedAppetite) : '');
      setPrimaryKpiId(loadedKpiId ?? '');
      initialRef.current = {
        fields: definitionToFields(def, req.title, req.summary || ''),
        status: (req.reviewStatus || req.status) as string,
        priority: req.priority || 'p1',
        docMode: req.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
        pinned: Boolean(req.pinned),
        endpointIds: loadedEndpointIds,
        appetiteDays: loadedAppetite,
        primaryKpiId: loadedKpiId,
        updatedAt: req.updatedAt,
        jtbdJson: req.jtbdJson ?? null,
      };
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
      api
        .getProjectStatusConfigs(resolvedProjectId)
        .then(res => {
          if (session !== sessionRef.current) return;
          const list = res.statusConfigs.requirement ?? null;
          setCustomStatuses(list);
          // New requirements start in the project's own default status (a project may disable `draft`).
          const enabled = list?.filter(s => s.enabled !== false) ?? [];
          // Same pick as the server: the configured default, else the first enabled status.
          const firstEnabled = (enabled.find(s => (s as { isDefault?: boolean }).isDefault) ?? enabled[0])?.key;
          if (!isEdit && firstEnabled && !statusTouchedRef.current) setStatus(firstEnabled as RequirementStatus);
        })
        .catch(() => {});
      api
        .getProjectDictionaries(resolvedProjectId)
        .then(res => { if (session === sessionRef.current) setCustomPriorities(res.dictionaries.priorities ?? null); })
        .catch(() => {});
      api
        .getProjectCharter(resolvedProjectId)
        .then(res => { if (session === sessionRef.current) setProjectKpis(res.kpis ?? []); })
        .catch(() => {});
    }
    return () => { sessionRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init per requirement id, not per refreshed object
  }, [open, isEdit, requirement?.id, freshCopy?.updatedAt, defaultEndpointId, resolvedProjectId]);

  const filledCount = useMemo(() => {
    const checks = [
      summary,
      background,
      goal,
      targetUsersText,
      metricsText,
      inScope,
      outOfScope,
      acceptanceText,
    ];
    return checks.filter(v => v.trim().length > 0).length;
  }, [summary, background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText]);

  // Auto-trigger AI when launched from Overview empty-state "内置 AI 一键补全"
  useEffect(() => {
    if (!open || !autoTriggerAiMode || autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    const def = requirement ? parseRequirementDefinition(requirement.jtbdJson) : null;
    const epIds = requirement
      ? requirement.endpointIds && requirement.endpointIds.length > 0
        ? requirement.endpointIds
        : requirement.endpointId
          ? [requirement.endpointId]
          : []
      : defaultEndpointId
        ? [defaultEndpointId]
        : [];
    // The form was just (re)opened: the idea box is being cleared in this same render, so never send what it held.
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
    const initAll = initialRef.current;
    const init = initAll?.fields;
    const live = liveRef.current;
    const meta = metaRef.current;
    const dirty = ai.idea.trim() !== '' ||
      (Object.keys(live) as EditableFieldKey[]).some(k => live[k].trim() !== (init ? init[k].trim() : '')) ||
      (initAll
        ? meta.status !== initAll.status ||
          meta.priority !== initAll.priority ||
          meta.docMode !== initAll.docMode ||
          meta.pinned !== initAll.pinned ||
          meta.endpointIds.join('|') !== initAll.endpointIds.join('|') ||
          meta.appetiteDaysInput.trim() !== (initAll.appetiteDays !== null ? String(initAll.appetiteDays) : '') ||
          (meta.primaryKpiId || null) !== initAll.primaryKpiId
        : statusTouchedRef.current || meta.priority !== 'p1' || meta.docMode !== 'prd' || meta.pinned ||
          meta.endpointIds.join('|') !== (defaultEndpointId || '') || meta.appetiteDaysInput.trim() !== '' ||
          meta.primaryKpiId !== '' || openWorkOrderAfterCreate);
    if (dirty && !await confirmMessage('放弃未保存的需求修改？关闭后无法恢复当前输入。', {
      confirmLabel: '放弃修改', danger: true,
    })) return;
    if (session === sessionRef.current && attempt === saveAttempt.current) onClose();
  }, [ai.idea, defaultEndpointId, openWorkOrderAfterCreate, onClose]);

  // While open, ⌘/Ctrl+S saves this form (not the PRD behind it) and Esc closes it. Capture phase on
  // window runs before the workspace's own shortcut listener, and stopPropagation keeps it from firing.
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


  const renderFieldBadge = (key: EditableFieldKey) => {
    if (!ai.changed.has(key)) return null;
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded-full bg-indigo-100 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
          ✨ AI 已补全
        </span>
        <button
          type="button"
          onClick={() => ai.undoField(key)}
          className="text-[10.5px] text-stone-400 hover:text-stone-700 underline underline-offset-2 cursor-pointer"
        >
          撤销
        </button>
      </span>
    );
  };

  const fieldCls = (key: EditableFieldKey, base: string) =>
    ai.changed.has(key)
      ? `${base} border-indigo-400 bg-violet-50/60 ring-2 ring-indigo-200/70`
      : `${base} border-stone-200 bg-white`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingSession.current !== null) return;
    if (!title.trim()) {
      setError('需求标题不能为空');
      return;
    }
    let parsedAppetiteDays: number | null = null;
    if (appetiteDaysInput.trim() !== '') {
      const n = Number(appetiteDaysInput.trim());
      if (!Number.isInteger(n) || n < 1) {
        setError('投入胃口须为正整数（至少 1 个工作日）');
        return;
      }
      parsedAppetiteDays = n;
    }
    const normalizedKpiId = primaryKpiId.trim() || null;
    const session = sessionRef.current;
    savingSession.current = session;
    saveAttempt.current += 1;
    ai.stop();
    setBusy(true);
    setError(null);
    try {
      const jtbdJson = serializeRequirementDefinition(
        fieldsToDefinition({ background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText }),
        // Merge into the copy the form was loaded from (it may be a newer copy loaded after a 409).
        isEdit ? (initialRef.current ? initialRef.current.jtbdJson : requirement?.jtbdJson) : null
      );

      if (isEdit && requirement) {
        // Send only what changed: an unchanged field is never rewritten (no reformatted jtbd_json,
        // no stale value over a colleague's newer save), and expectedUpdatedAt turns a concurrent
        // save into a 409 instead of a silent overwrite. The status picker is the review status;
        // the lifecycle status is not touched here.
        const init = initialRef.current;
        const patch: Parameters<typeof api.updateRequirement>[1] = {};
        if (!init || title.trim() !== init.fields.title.trim()) patch.title = title.trim();
        if (!init || summary.trim() !== init.fields.summary.trim()) patch.summary = summary.trim();
        if (!init || status !== init.status) patch.reviewStatus = status;
        if (!init || priority !== init.priority) patch.priority = priority;
        if (!init || docMode !== init.docMode) patch.docMode = docMode;
        if (!init || pinned !== init.pinned) patch.pinned = pinned;
        if (!init || endpointIds.join('|') !== init.endpointIds.join('|')) {
          patch.endpointId = endpointIds[0] ?? null;
          patch.endpointIds = endpointIds;
        }
        if (!init || parsedAppetiteDays !== init.appetiteDays) patch.appetiteDays = parsedAppetiteDays;
        if (!init || normalizedKpiId !== init.primaryKpiId) patch.primaryKpiId = normalizedKpiId;
        const defKeys: EditableFieldKey[] = ['background', 'goal', 'targetUsersText', 'metricsText', 'inScope', 'outOfScope', 'acceptanceText'];
        if (!init || defKeys.some(k => liveRef.current[k].trim() !== init.fields[k].trim())) patch.jtbdJson = jtbdJson;
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        // The timestamp of the copy the user is editing, not of a newer object the parent may have
        // loaded since: otherwise a colleague's save in between would be overwritten silently.
        const updated = await api.updateRequirement(requirement.id, {
          ...patch,
          expectedUpdatedAt: init?.updatedAt ?? requirement.updatedAt,
        });
        if (session !== sessionRef.current) return;
        onSaved(updated);
        onClose();
      } else {
        if (!resolvedProjectId) {
          throw new Error('缺少项目 ID，无法创建需求');
        }
        const created = await api.createRequirement(resolvedProjectId, {
          title: title.trim(),
          // Untouched picker → let the server use the project's default status.
          ...(statusTouchedRef.current ? { reviewStatus: status } : {}),
          priority,
          docMode,
          summary: summary.trim(),
          jtbdJson,
          pinned,
          endpointId: endpointIds[0] ?? null,
          endpointIds,
          appetiteDays: parsedAppetiteDays,
          primaryKpiId: normalizedKpiId,
        });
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

  const pct = Math.round((filledCount / 8) * 100);
  const allFilled = filledCount === 8;

  return (
    <Overlay guardsOwnInput onDismiss={requestClose}>
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="relative w-full max-w-5xl rounded-2xl border border-line bg-white shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        <fieldset disabled={busy} className="contents">
        {/* Top Brand-to-AI Gradient Accent Strip */}
        <div className="h-1 w-full shrink-0 bg-gradient-to-r from-[#d95d39] via-amber-500 to-indigo-500" />

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-line/80 bg-gradient-to-r from-[#fffaf7] via-white to-indigo-50/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#d95d39] to-[#c24b29] text-white flex items-center justify-center shadow-xs shrink-0">
              {isEdit ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-stone-900">
                  {isEdit ? '编辑需求定义' : '新建需求'}
                </h3>
                {isEdit && requirement && (
                  <span className="rounded-md border border-brand-border bg-brand-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-ink">
                    {requirement.code}
                  </span>
                )}
                {isEdit && hasPrdContent && (
                  <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                    {prdBadgeText || '已有 PRD 文档'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-500 truncate mt-0.5">
                {isEdit
                  ? '完善结构化定义，或调用内置 AI 补全空白、去 AI 味润色及从 PRD 反推'
                  : '输入标题或几句想法，可直接调用内置 AI 结合项目规范生成完整需求定义'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block rounded-xl border border-line bg-canvas px-3 py-1.5">
              <div className="flex items-center justify-between gap-3 text-[11px]">
                <span className="text-stone-500 font-medium">定义完整度</span>
                <span
                  className={`font-mono font-bold ${allFilled ? 'text-emerald-600' : 'text-brand-ink'}`}
                >
                  {filledCount}/8
                </span>
              </div>
              <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-stone-200/80">
                <div
                  className={`h-full rounded-full ui-meter ${
                    allFilled
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                      : 'bg-gradient-to-r from-[#d95d39] to-amber-500'
                  }`}
                  style={{ transform: `scaleX(${pct / 100})` }}
                />
              </div>
            </div>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              aria-label="关闭"
              disabled={busy}
              onClick={requestClose}
            />
          </div>
        </div>

        {/* Dual-Column Scrollable Body */}
        <div className="min-h-0 flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
          {/* LEFT RAIL: Built-in AI Copilot + Compact Basic Attributes (4 cols) */}
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-line/80 bg-canvas/80 p-4 space-y-4 lg:overflow-y-auto">
            <RequirementAiPanel ai={ai} isEdit={isEdit} pageCount={pageCount} hasPrdContent={hasPrdContent} prdBadgeText={prdBadgeText} />

            <RequirementBasicsCard
              docMode={docMode} onDocMode={setDocMode}
              status={status} onStatus={next => { statusTouchedRef.current = true; setStatus(next); }} customStatuses={customStatuses}
              priority={priority} onPriority={setPriority} customPriorities={customPriorities}
              endpoints={endpoints} endpointIds={endpointIds}
              onToggleEndpoint={id => setEndpointIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))}
              pinned={pinned} onPinned={setPinned}
            />
          </div>

          {/* RIGHT CANVAS: Structured Requirement Definition (8 cols) */}
          <div className="lg:col-span-8 p-5 space-y-4 bg-white lg:overflow-y-auto">
            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 space-y-1.5">
                <div>{error}</div>
                {conflict && requirement && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      // A reply that arrives after this modal was closed or switched to another
                      // requirement must not touch the form that is open now.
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
                    }}
                    className="font-semibold underline underline-offset-2 hover:text-rose-900"
                  >
                    载入对方保存的最新内容（会丢掉你这次没保存的修改）
                  </button>
                )}
              </div>
            )}

            {/* Title & One-Line Summary */}
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-stone-800">
                    需求标题 <span className="text-brand">*</span>
                  </label>
                  {renderFieldBadge('title')}
                </div>
                <input
                  type="text"
                  autoFocus={!isEdit}
                  value={title}
                  onChange={e => setField('title', e.target.value)}
                  placeholder="输入清晰、具体的需求名称，例如：服务商月度自动对账与线上确认"
                  className={fieldCls(
                    'title',
                    'w-full rounded-xl border px-3.5 py-2.5 text-sm font-bold text-stone-900 focus:border-brand focus:outline-none'
                  )}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-stone-500">
                    一句话简介（用于列表卡片与分享摘要）
                  </label>
                  {renderFieldBadge('summary')}
                </div>
                <input
                  type="text"
                  value={summary}
                  onChange={e => setField('summary', e.target.value)}
                  placeholder="简要概括核心用户价值与业务范围..."
                  className={fieldCls(
                    'summary',
                    'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
                  )}
                />
              </div>
            </div>

            {/* Card 1: Why & What (Warm Persimmon Soft Accent) */}
            <div className="rounded-2xl border border-brand-border bg-gradient-to-b from-[#fffaf7] via-white to-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-brand-ink flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-lg bg-brand text-white text-[11px] font-bold flex items-center justify-center">
                    1
                  </span>
                  <span>背景与目标</span>
                </div>
                <span className="text-[11px] text-stone-400">对齐业务动因与成功标准</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-stone-700">业务背景（为什么要做）</label>
                    {renderFieldBadge('background')}
                  </div>
                  <textarea
                    rows={3}
                    value={background}
                    onChange={e => setField('background', e.target.value)}
                    placeholder="描述当前痛点、业务触发场景或现状瓶颈..."
                    className={fieldCls(
                      'background',
                      'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
                    )}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-stone-700">核心目标（做成什么样）</label>
                    {renderFieldBadge('goal')}
                  </div>
                  <textarea
                    rows={3}
                    value={goal}
                    onChange={e => setField('goal', e.target.value)}
                    placeholder="明确本期要达成的业务流程或核心成果..."
                    className={fieldCls(
                      'goal',
                      'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
                    )}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="req-appetite-days-input" className="block text-xs font-semibold text-stone-700 mb-1">
                    投入胃口（最多工作日）
                  </label>
                  <input
                    id="req-appetite-days-input"
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    value={appetiteDaysInput}
                    onChange={e => setAppetiteDaysInput(e.target.value)}
                    placeholder="如 5（正整数，留空表示不限）"
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="req-primary-kpi-select" className="block text-xs font-semibold text-stone-700 mb-1">
                    关联主 KPI
                  </label>
                  <select
                    id="req-primary-kpi-select"
                    value={primaryKpiId}
                    onChange={e => setPrimaryKpiId(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  >
                    <option value="">不关联主 KPI</option>
                    {projectKpis.map(k => (
                      <option key={k.id} value={k.id}>
                        {k.name}{k.targetValue ? `（目标：${k.targetValue}）` : ''}
                      </option>
                    ))}
                    {primaryKpiId && !projectKpis.some(k => k.id === primaryKpiId) && (
                      <option value={primaryKpiId}>已关联 KPI ({primaryKpiId})</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-stone-700">目标用户 / 涉及角色（顿号或逗号分隔）</label>
                    {renderFieldBadge('targetUsersText')}
                  </div>
                  <input
                    type="text"
                    value={targetUsersText}
                    onChange={e => setField('targetUsersText', e.target.value)}
                    placeholder="如：平台财务运营、服务商管理员"
                    className={fieldCls(
                      'targetUsersText',
                      'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
                    )}
                  />
                  {splitTokens(targetUsersText).length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {splitTokens(targetUsersText).map((role, idx, arr) => (
                        <span
                          key={`${role}-${idx}`}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10.5px] font-medium text-stone-700"
                        >
                          <span>{role}</span>
                          <button
                            type="button"
                            aria-label={`移除角色 ${role}`}
                            onClick={() => setField('targetUsersText', arr.filter((_, i) => i !== idx).join('、'))}
                            className="text-stone-400 hover:text-rose-600 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-stone-700">核心衡量指标（逗号分隔，每条简短量化）</label>
                    {renderFieldBadge('metricsText')}
                  </div>
                  <input
                    type="text"
                    value={metricsText}
                    onChange={e => setField('metricsText', e.target.value)}
                    placeholder="如：对账耗时 ≤ 1 天，线上确认率 ≥ 95%"
                    className={fieldCls(
                      'metricsText',
                      'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
                    )}
                  />
                  {splitTokens(metricsText).length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {splitTokens(metricsText).map((metric, idx, arr) => (
                        <span
                          key={`${metric}-${idx}`}
                          className="inline-flex items-center gap-1 rounded-md border border-brand-border bg-brand-soft/60 px-1.5 py-0.5 text-[10.5px] font-medium text-brand-ink"
                        >
                          <span>{metric}</span>
                          <button
                            type="button"
                            aria-label={`移除指标 ${metric}`}
                            onClick={() => setField('metricsText', arr.filter((_, i) => i !== idx).join('，'))}
                            className="text-brand-ink/60 hover:text-rose-600 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Card 2: Scope Guard (Emerald vs Rose-Tinted Contrast) */}
            <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center">
                    2
                  </span>
                  <span>范围边界</span>
                </div>
                <span className="text-[11px] text-stone-400">先划清不做项，再定本期交付</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/65 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-emerald-800">✓ 本期要做</label>
                    {renderFieldBadge('inScope')}
                  </div>
                  <textarea
                    rows={3}
                    value={inScope}
                    onChange={e => setField('inScope', e.target.value)}
                    placeholder={'1. 本期包含的核心功能与页面\n2. ...'}
                    className={fieldCls(
                      'inScope',
                      'w-full rounded-lg border px-2.5 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
                    )}
                  />
                </div>
                <div className="rounded-xl border border-rose-200/75 bg-rose-50/45 p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-rose-800">✕ 暂不做</label>
                    {renderFieldBadge('outOfScope')}
                  </div>
                  <textarea
                    rows={3}
                    value={outOfScope}
                    onChange={e => setField('outOfScope', e.target.value)}
                    placeholder={'1. 本期明确排除的相邻能力\n2. ...'}
                    className={fieldCls(
                      'outOfScope',
                      'w-full rounded-lg border px-2.5 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
                    )}
                  />
                </div>
              </div>
            </div>

            {/* Card 3: Acceptance Criteria (Warm Amber Soft Accent) */}
            <div className="rounded-2xl border border-amber-200 bg-gradient-to-b from-amber-50/70 via-white to-white p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-lg bg-amber-500 text-white text-[11px] font-bold flex items-center justify-center">
                    3
                  </span>
                  <span>核心验收标准（每行一条）</span>
                </div>
                {renderFieldBadge('acceptanceText')}
              </div>
              <textarea
                rows={4}
                value={acceptanceText}
                onChange={e => setField('acceptanceText', e.target.value)}
                placeholder={'1. 运营可按账期生成对账单并支持人工调账\n2. 服务商后台可逐笔核对并提交确认或申诉'}
                className={fieldCls(
                  'acceptanceText',
                  'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed font-mono focus:border-brand focus:outline-none'
                )}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-stone-600">
            {!isEdit ? (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium">
                <input
                  type="checkbox"
                  checked={openWorkOrderAfterCreate}
                  onChange={e => setOpenWorkOrderAfterCreate(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#d95d39]"
                />
                <span>创建后立即发起协作工单</span>
              </label>
            ) : (
              <span className="text-stone-500">保存后将同步更新需求概览页与 AI 协作上下文</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" disabled={busy} onClick={requestClose}>
              取消
            </Button>
            <Button variant="primary" loading={busy} type="submit" disabled={busy}>
              <span>{isEdit ? '保存修改' : '创建需求'}</span>
            </Button>
          </div>
        </div>
        </fieldset>
      </form>
    </Overlay>
  );
}

