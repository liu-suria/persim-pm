import { builtinReviewStatusLabel } from '@persim/shared';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  FileText,
  Lightbulb,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Wand2,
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
import { Button } from '../../components/ui/Button';
import {
  parseRequirementDefinition,
  serializeRequirementDefinition,
} from './requirementDefinition';

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  idea: { label: '想法', cls: 'bg-violet-50 text-violet-700' },
  draft: { label: '草稿', cls: 'bg-stone-100 text-stone-700' },
  in_review: { label: '评审中', cls: 'bg-amber-50 text-amber-700' },
  confirmed: { label: '已定稿', cls: 'bg-emerald-50 text-emerald-700' },
  in_dev: { label: '研发中', cls: 'bg-sky-50 text-sky-700' },
  shipped: { label: '已上线', cls: 'bg-brand-soft text-brand-ink' },
  archived: { label: '已归档', cls: 'bg-stone-100 text-stone-400' },
};

export type RequirementAiMode = 'fill_empty' | 'polish_all' | 'from_prd';

type EditableFieldKey =
  | 'title'
  | 'summary'
  | 'background'
  | 'goal'
  | 'targetUsersText'
  | 'metricsText'
  | 'inScope'
  | 'outOfScope'
  | 'acceptanceText';

type FieldSnapshot = Record<EditableFieldKey, string>;

export interface RequirementFormModalProps {
  open: boolean;
  mode?: 'create' | 'edit';
  projectId?: string;
  requirement?: RequirementItem | null;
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

function splitTokens(text: string): string[] {
  return text
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1\uE000')
    .split(/[\n,，、;；]+/)
    .map(s => s.replace(/\uE000/g, ',').trim())
    .filter(Boolean);
}

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(s => s.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, '').trim())
    .filter(Boolean);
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
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<RequirementStatus>('draft');
  const [priority, setPriority] = useState<string>('p1');
  const [docMode, setDocMode] = useState<'prd' | 'quick_spec'>('prd');
  const [summary, setSummary] = useState('');
  const [background, setBackground] = useState('');
  const [goal, setGoal] = useState('');
  const [metricsText, setMetricsText] = useState('');
  const [targetUsersText, setTargetUsersText] = useState('');
  const [inScope, setInScope] = useState('');
  const [outOfScope, setOutOfScope] = useState('');
  const [acceptanceText, setAcceptanceText] = useState('');
  const [pinned, setPinned] = useState(false);
  const [endpointIds, setEndpointIds] = useState<string[]>([]);
  const [openWorkOrderAfterCreate, setOpenWorkOrderAfterCreate] = useState(false);

  // Project config
  const [customStatuses, setCustomStatuses] = useState<StatusItemConfig[] | null>(null);
  const [customPriorities, setCustomPriorities] = useState<PriorityDictItem[] | null>(null);

  // Save state
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a 409 the person can load the colleague's newer copy (dropping their own unsaved edits).
  const [conflict, setConflict] = useState(false);
  const [freshCopy, setFreshCopy] = useState<RequirementItem | null>(null);

  // Built-in AI copilot state
  const [aiIdea, setAiIdea] = useState('');
  const [includeSpecs, setIncludeSpecs] = useState(true);
  const [includeRules, setIncludeRules] = useState(true);
  const [includePages, setIncludePages] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiActiveMode, setAiActiveMode] = useState<RequirementAiMode | null>(null);
  const [aiElapsedSec, setAiElapsedSec] = useState(0);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiChangedFields, setAiChangedFields] = useState<Set<EditableFieldKey>>(new Set());
  const [aiSnapshot, setAiSnapshot] = useState<FieldSnapshot | null>(null);
  const [aiQuestions, setAiQuestions] = useState<string[]>([]);

  const autoTriggeredRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Bumped whenever the modal (re)opens for a requirement; an AI reply from an earlier session is dropped.
  const sessionRef = useRef(0);
  const aiSeqRef = useRef(0);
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
    /** updatedAt of the copy the form was filled from — the save's concurrency check uses this. */
    updatedAt: string;
    /** Raw jtbd_json of that same copy: the base the edited definition is merged into. */
    jtbdJson: string | null;
  } | null>(null);
  const statusTouchedRef = useRef(false);
  // Per field: what it held before AI first touched it, and what AI last wrote.
  const aiAppliedRef = useRef<Map<EditableFieldKey, { before: string; applied: string }>>(new Map());
  const liveFields: FieldSnapshot = {
    title, summary, background, goal, targetUsersText, metricsText, inScope, outOfScope, acceptanceText,
  };
  const liveRef = useRef<FieldSnapshot>(liveFields);
  liveRef.current = liveFields;
  const metaRef = useRef({ status: status as string, priority, docMode, pinned, endpointIds });
  metaRef.current = { status, priority, docMode, pinned, endpointIds };

  // Elapsed timer during AI call
  useEffect(() => {
    if (!aiLoading) {
      setAiElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setAiElapsedSec(Math.max(1, Math.floor((Date.now() - start) / 1000)));
    }, 500);
    return () => window.clearInterval(id);
  }, [aiLoading]);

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
    aiAppliedRef.current = new Map();

    const req = freshCopy && freshCopy.id === requirement?.id ? freshCopy : requirement;
    if (isEdit && req) {
      const def = parseRequirementDefinition(req.jtbdJson);
      setTitle(req.title);
      setStatus((req.reviewStatus || req.status) as RequirementStatus);
      setPriority(req.priority || 'p1');
      setDocMode(req.docMode === 'quick_spec' ? 'quick_spec' : 'prd');
      setSummary(req.summary || '');
      setBackground(def.background);
      setGoal(def.goal);
      setMetricsText(def.metrics.join('，'));
      setTargetUsersText(def.targetUsers.join('、'));
      setInScope(def.inScope);
      setOutOfScope(def.outOfScope);
      setAcceptanceText(def.acceptance.join('\n'));
      setPinned(Boolean(req.pinned));
      const loadedEndpointIds =
        req.endpointIds && req.endpointIds.length > 0
          ? req.endpointIds
          : req.endpointId
            ? [req.endpointId]
            : [];
      setEndpointIds(loadedEndpointIds);
      initialRef.current = {
        fields: {
          title: req.title,
          summary: req.summary || '',
          background: def.background,
          goal: def.goal,
          targetUsersText: def.targetUsers.join('、'),
          metricsText: def.metrics.join('，'),
          inScope: def.inScope,
          outOfScope: def.outOfScope,
          acceptanceText: def.acceptance.join('\n'),
        },
        status: (req.reviewStatus || req.status) as string,
        priority: req.priority || 'p1',
        docMode: req.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
        pinned: Boolean(req.pinned),
        endpointIds: loadedEndpointIds,
        updatedAt: req.updatedAt,
        jtbdJson: req.jtbdJson ?? null,
      };
    } else {
      initialRef.current = null;
      setTitle('');
      setStatus('draft');
      setPriority('p1');
      setDocMode('prd');
      setSummary('');
      setBackground('');
      setGoal('');
      setMetricsText('');
      setTargetUsersText('');
      setInScope('');
      setOutOfScope('');
      setAcceptanceText('');
      setPinned(false);
      setEndpointIds(defaultEndpointId ? [defaultEndpointId] : []);
      setOpenWorkOrderAfterCreate(false);
    }

    setError(null);
    setConflict(false);
    setAiIdea('');
    setAiError(null);
    setAiModel(null);
    setAiChangedFields(new Set());
    setAiSnapshot(null);
    setAiQuestions([]);
    setAiLoading(false);
    setAiActiveMode(null);

    setCustomStatuses(null);
    setCustomPriorities(null);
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

  const runBuiltinAi = useCallback(
    async (
      runMode: RequirementAiMode,
      overrideFields?: Partial<FieldSnapshot> & { requirementId?: string; docMode?: 'prd' | 'quick_spec'; endpointIds?: string[] }
    ) => {
      if (!resolvedProjectId) return;

      const cur: FieldSnapshot = {
        title: overrideFields?.title ?? title,
        summary: overrideFields?.summary ?? summary,
        background: overrideFields?.background ?? background,
        goal: overrideFields?.goal ?? goal,
        targetUsersText: overrideFields?.targetUsersText ?? targetUsersText,
        metricsText: overrideFields?.metricsText ?? metricsText,
        inScope: overrideFields?.inScope ?? inScope,
        outOfScope: overrideFields?.outOfScope ?? outOfScope,
        acceptanceText: overrideFields?.acceptanceText ?? acceptanceText,
      };
      const reqId = overrideFields?.requirementId ?? (isEdit ? requirement?.id : undefined);

      if (
        runMode === 'fill_empty' &&
        cur.summary.trim() &&
        cur.background.trim() &&
        cur.goal.trim() &&
        cur.targetUsersText.trim() &&
        cur.metricsText.trim() &&
        cur.inScope.trim() &&
        cur.outOfScope.trim() &&
        cur.acceptanceText.trim()
      ) {
        setAiError('当前 8 项结构化定义均已填写，如需整体优化请点击「全面梳理润色」或清空目标字段后再补全');
        return;
      }

      if (
        runMode !== 'from_prd' &&
        !aiIdea.trim() &&
        !cur.title.trim() &&
        !cur.summary.trim() &&
        !cur.background.trim() &&
        !cur.goal.trim() &&
        !cur.inScope.trim() &&
        !reqId
      ) {
        setAiError('请先输入需求标题或几句想法，再点击内置 AI 完善');
        return;
      }

      const session = sessionRef.current;
      const seq = ++aiSeqRef.current;
      const stale = () => session !== sessionRef.current || seq !== aiSeqRef.current;
      setAiLoading(true);
      setAiActiveMode(runMode);
      setAiError(null);

      try {
        const res = await api.polishRequirementDefinition(resolvedProjectId, {
          mode: runMode,
          requirementId: reqId,
          idea: aiIdea.trim() || undefined,
          title: cur.title.trim(),
          summary: cur.summary.trim(),
          docMode: overrideFields?.docMode ?? docMode,
          endpointIds: overrideFields?.endpointIds ?? endpointIds,
          currentDefinition: {
            background: cur.background.trim(),
            goal: cur.goal.trim(),
            targetUsers: splitTokens(cur.targetUsersText),
            metrics: splitTokens(cur.metricsText),
            inScope: cur.inScope.trim(),
            outOfScope: cur.outOfScope.trim(),
            acceptance: splitLines(cur.acceptanceText),
          },
          includeSpecs,
          includeRules,
          includePages,
        });
        // The modal was closed, switched to another requirement, or a newer AI run started.
        if (stale()) return;

        const nextDef = res.definition;
        const proposed: Partial<FieldSnapshot> = {
          title: nextDef.suggestedTitle || undefined,
          summary: nextDef.summary || undefined,
          background: nextDef.background || undefined,
          goal: nextDef.goal || undefined,
          targetUsersText: nextDef.targetUsers.length > 0 ? nextDef.targetUsers.join('、') : undefined,
          metricsText: nextDef.metrics.length > 0 ? nextDef.metrics.join('，') : undefined,
          inScope: nextDef.inScope || undefined,
          outOfScope: nextDef.outOfScope || undefined,
          acceptanceText: nextDef.acceptance.length > 0 ? nextDef.acceptance.join('\n') : undefined,
        };

        setAiSnapshot(prev => prev ?? { ...cur });

        const changed = new Set<EditableFieldKey>(aiChangedFields);
        const live = liveRef.current;
        const applyField = (
          key: EditableFieldKey,
          setter: (v: string) => void,
          protectExisting: boolean
        ) => {
          const val = proposed[key];
          if (!val || !val.trim()) return;
          // The user typed into this field while AI was thinking: their input wins.
          if (live[key] !== cur[key]) return;
          if (protectExisting && live[key].trim().length > 0) return;
          if (val.trim() !== live[key].trim()) {
            const prev = aiAppliedRef.current.get(key);
            // If the user edited the field after an earlier AI run, that edit is the new baseline.
            const before = prev && live[key] === prev.applied ? prev.before : live[key];
            aiAppliedRef.current.set(key, { before, applied: val.trim() });
            setter(val.trim());
            changed.add(key);
          }
        };

        const protect = runMode === 'fill_empty';
        // Never overwrite a user's existing title in fill_empty or from_prd
        applyField('title', setTitle, runMode !== 'polish_all');
        applyField('summary', setSummary, protect);
        applyField('background', setBackground, protect);
        applyField('goal', setGoal, protect);
        applyField('targetUsersText', setTargetUsersText, protect);
        applyField('metricsText', setMetricsText, protect);
        applyField('inScope', setInScope, protect);
        applyField('outOfScope', setOutOfScope, protect);
        applyField('acceptanceText', setAcceptanceText, protect);

        setAiChangedFields(changed);
        setAiModel(res.model || '内置 AI');
        setAiQuestions(Array.isArray(res.missingQuestions) ? res.missingQuestions : []);
      } catch (err) {
        if (stale()) return;
        setAiError(err instanceof Error ? err.message : '调用内置 AI 失败，请稍后重试');
      } finally {
        if (!stale()) {
          setAiLoading(false);
          setAiActiveMode(null);
        }
      }
    },
    [
      resolvedProjectId,
      isEdit,
      requirement?.id,
      aiIdea,
      title,
      summary,
      background,
      goal,
      targetUsersText,
      metricsText,
      inScope,
      outOfScope,
      acceptanceText,
      docMode,
      endpointIds,
      includeSpecs,
      includeRules,
      includePages,
      aiChangedFields,
    ]
  );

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
    void runBuiltinAi(autoTriggerAiMode, {
      requirementId: requirement?.id,
      docMode: requirement?.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
      endpointIds: epIds,
      title: requirement?.title ?? '',
      summary: requirement?.summary ?? '',
      background: def?.background ?? '',
      goal: def?.goal ?? '',
      targetUsersText: def ? def.targetUsers.join('、') : '',
      metricsText: def ? def.metrics.join('，') : '',
      inScope: def?.inScope ?? '',
      outOfScope: def?.outOfScope ?? '',
      acceptanceText: def ? def.acceptance.join('\n') : '',
    });
    onAutoTriggerConsumed?.();
  }, [open, autoTriggerAiMode, requirement, defaultEndpointId, runBuiltinAi, onAutoTriggerConsumed]);

  const requestClose = useCallback(async () => {
    if (savingSession.current !== null) return;
    const session = sessionRef.current;
    const attempt = saveAttempt.current;
    const initAll = initialRef.current;
    const init = initAll?.fields;
    const live = liveRef.current;
    const meta = metaRef.current;
    const dirty = aiIdea.trim() !== '' ||
      (Object.keys(live) as EditableFieldKey[]).some(k => live[k].trim() !== (init ? init[k].trim() : '')) ||
      (initAll
        ? meta.status !== initAll.status ||
          meta.priority !== initAll.priority ||
          meta.docMode !== initAll.docMode ||
          meta.pinned !== initAll.pinned ||
          meta.endpointIds.join('|') !== initAll.endpointIds.join('|')
        : statusTouchedRef.current || meta.priority !== 'p1' || meta.docMode !== 'prd' || meta.pinned ||
          meta.endpointIds.join('|') !== (defaultEndpointId || '') || openWorkOrderAfterCreate);
    if (dirty && !await confirmMessage('放弃未保存的需求修改？关闭后无法恢复当前输入。', {
      confirmLabel: '放弃修改', danger: true,
    })) return;
    if (session === sessionRef.current && attempt === saveAttempt.current) onClose();
  }, [aiIdea, defaultEndpointId, openWorkOrderAfterCreate, onClose]);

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

  const fieldSetters: Record<EditableFieldKey, (v: string) => void> = {
    title: setTitle,
    summary: setSummary,
    background: setBackground,
    goal: setGoal,
    targetUsersText: setTargetUsersText,
    metricsText: setMetricsText,
    inScope: setInScope,
    outOfScope: setOutOfScope,
    acceptanceText: setAcceptanceText,
  };
  // Restore a field only if it still holds what AI wrote; later manual edits are kept.
  const revertAiField = (key: EditableFieldKey) => {
    const entry = aiAppliedRef.current.get(key);
    aiAppliedRef.current.delete(key);
    if (entry && liveRef.current[key] === entry.applied) fieldSetters[key](entry.before);
  };

  const undoSingleField = (key: EditableFieldKey) => {
    revertAiField(key);
    setAiChangedFields(prev => {
      const next = new Set(prev);
      next.delete(key);
      if (next.size === 0) {
        setAiModel(null);
        setAiQuestions([]);
      }
      return next;
    });
  };

  const undoAllAi = () => {
    for (const key of [...aiAppliedRef.current.keys()]) revertAiField(key);
    setAiSnapshot(null);
    setAiChangedFields(new Set());
    setAiModel(null);
    setAiQuestions([]);
  };

  const renderFieldBadge = (key: EditableFieldKey) => {
    if (!aiChangedFields.has(key)) return null;
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded-full bg-indigo-100 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
          ✨ AI 已补全
        </span>
        <button
          type="button"
          onClick={() => undoSingleField(key)}
          className="text-[10.5px] text-stone-400 hover:text-stone-700 underline underline-offset-2 cursor-pointer"
        >
          撤销
        </button>
      </span>
    );
  };

  const fieldCls = (key: EditableFieldKey, base: string) =>
    aiChangedFields.has(key)
      ? `${base} border-indigo-400 bg-violet-50/60 ring-2 ring-indigo-200/70`
      : `${base} border-stone-200 bg-white`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingSession.current !== null) return;
    if (!title.trim()) {
      setError('需求标题不能为空');
      return;
    }
    const session = sessionRef.current;
    savingSession.current = session;
    saveAttempt.current += 1;
    aiSeqRef.current += 1;
    setAiLoading(false);
    setAiActiveMode(null);
    setBusy(true);
    setError(null);
    try {
      const jtbdJson = serializeRequirementDefinition(
        {
          background: background.trim(),
          goal: goal.trim(),
          metrics: splitTokens(metricsText),
          targetUsers: splitTokens(targetUsersText),
          inScope: inScope.trim(),
          outOfScope: outOfScope.trim(),
          acceptance: splitLines(acceptanceText),
        },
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
        });
        if (session !== sessionRef.current) return;
        onSaved(created, { openWorkOrder: openWorkOrderAfterCreate });
        onClose();
      }
    } catch (err) {
      if (session !== sessionRef.current) return;
      setError(err instanceof Error ? err.message : isEdit ? '更新需求失败' : '创建需求失败');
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
    <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-stone-900/45 backdrop-blur-[1px]" onClick={requestClose} />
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
            {/* Built-in AI Copilot Card */}
            <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/90 via-violet-50/70 to-white p-3.5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-2xs">
                    <Sparkles className="w-3 h-3" />
                  </span>
                  <span className="text-xs font-bold text-indigo-950">内置 AI 完善需求定义</span>
                </div>
                <span className="rounded-full border border-indigo-200 bg-white/90 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-600">
                  {aiModel || '工作台内置 LLM'}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-indigo-900/80 mb-1">
                  补充想法 / 改动意图（可选，越具体越准）
                </label>
                <textarea
                  rows={3}
                  value={aiIdea}
                  onChange={e => setAiIdea(e.target.value)}
                  placeholder={
                    isEdit
                      ? '例如：把缺失的范围边界和验收标准补全，顺便去掉背景和目标里的套话...'
                      : '例如：帮运营把每月的服务商对账改成线上自动出账，服务商在后台核对确认或提异议...'
                  }
                  className="w-full rounded-xl border border-indigo-200 bg-white/95 px-2.5 py-2 text-xs text-stone-800 leading-relaxed resize-none focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200/70"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-indigo-900/75">自动挂载项目上下文</div>
                <div className="flex flex-wrap gap-1.5">
                  <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeSpecs}
                      onChange={e => setIncludeSpecs(e.target.checked)}
                      className="accent-indigo-600"
                    />
                    <span>项目规范 & 多端</span>
                  </label>
                  <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeRules}
                      onChange={e => setIncludeRules(e.target.checked)}
                      className="accent-indigo-600"
                    />
                    <span>知识库规则</span>
                  </label>
                  <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includePages}
                      onChange={e => setIncludePages(e.target.checked)}
                      className="accent-indigo-600"
                    />
                    <span>{isEdit && pageCount > 0 ? `关联页面 (${pageCount}页)` : '已有需求/页面'}</span>
                  </label>
                </div>
              </div>

              <div className="space-y-1.5 pt-0.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void runBuiltinAi('fill_empty')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 px-2.5 py-2 text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer"
                    title="只填充尚未填写的空字段，绝不覆盖人工已写内容"
                  >
                    {aiLoading && aiActiveMode === 'fill_empty' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>仅补全空白</span>
                  </button>
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void runBuiltinAi('polish_all')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 hover:border-indigo-400 px-2.5 py-2 text-xs font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
                    title="保留核心意图，整体去 AI 味润色并补全边界与验收标准"
                  >
                    {aiLoading && aiActiveMode === 'polish_all' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    <span>全面梳理润色</span>
                  </button>
                </div>

                {isEdit && hasPrdContent && (
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void runBuiltinAi('from_prd')}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-gradient-to-r from-violet-50 to-indigo-50 hover:border-indigo-400 px-2.5 py-2 text-xs font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
                    title="直接读取当前需求的 PRD 正文与关联页面，忠实提炼结构化定义"
                  >
                    {aiLoading && aiActiveMode === 'from_prd' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {prdBadgeText
                        ? `从「${prdBadgeText}」反推定义`
                        : '从当前 PRD 正文反推定义'}
                    </span>
                  </button>
                )}
              </div>

              {aiLoading && (
                <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-[11px] text-indigo-800">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
                  <span className="ui-num">
                    内置 AI 正在结合项目资料梳理定义…{aiElapsedSec > 0 ? ` ${aiElapsedSec}s` : ''}
                  </span>
                </div>
              )}

              {aiError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 leading-relaxed">
                  {aiError}
                </div>
              )}

              {aiModel && !aiLoading && (
                <div className="rounded-xl border border-emerald-200 bg-white overflow-hidden text-[11px]">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <span className="font-semibold text-emerald-700">
                      {aiChangedFields.size > 0
                        ? `✓ AI 已更新 ${aiChangedFields.size} 项（可逐项撤销）`
                        : '✓ 所有字段均已填写，未覆盖已有内容'}
                    </span>
                    {aiSnapshot && aiChangedFields.size > 0 && (
                      <button
                        type="button"
                        onClick={undoAllAi}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-800 underline underline-offset-2 shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>全部还原</span>
                      </button>
                    )}
                  </div>
                  {aiQuestions.length > 0 && (
                    <div className="border-t border-amber-100 bg-amber-50/75 px-2.5 py-2 space-y-1">
                      <div className="flex items-center gap-1 font-bold text-amber-800">
                        <Lightbulb className="w-3 h-3 shrink-0 text-amber-600" />
                        <span>AI 建议人工确认的业务点：</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-amber-900/85 leading-relaxed">
                        {aiQuestions.map((q, idx) => (
                          <li key={idx}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact Basic Attributes Card */}
            <div className="rounded-2xl border border-line bg-white p-3.5 space-y-3">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-3.5 rounded-full bg-stone-400" />
                <span className="text-xs font-bold text-stone-800">基础属性</span>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-stone-500 mb-1.5">文档模式</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['prd', '标准 PRD', '完整文档与评审'],
                      ['quick_spec', '轻量变更单', '精炼改动与验收'],
                    ] as const
                  ).map(([val, label, hint]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDocMode(val)}
                      className={`rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${
                        docMode === val
                          ? 'border-brand bg-brand-soft text-brand-ink'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      <div className="text-xs font-bold">{label}</div>
                      <div className="text-[10px] opacity-80 mt-0.5">{hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-stone-500 mb-1">需求状态</label>
                  <select
                    value={status}
                    onChange={e => {
                      statusTouchedRef.current = true;
                      setStatus(e.target.value as RequirementStatus);
                    }}
                    className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  >
                    {(
                      customStatuses?.filter(s => s.enabled !== false) ?? [
                        { key: 'draft', label: builtinReviewStatusLabel('draft') },
                        { key: 'organizing', label: builtinReviewStatusLabel('organizing') },
                        { key: 'designing', label: builtinReviewStatusLabel('designing') },
                        { key: 'ready', label: '可开发' },
                        { key: 'in_progress', label: builtinReviewStatusLabel('in_progress') },
                        { key: 'done', label: builtinReviewStatusLabel('done') },
                      ]
                    ).map(item => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-stone-500 mb-1">优先级</label>
                  <select
                    value={priority}
                    onChange={e => setPriority(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  >
                    {(
                      customPriorities?.filter(p => p.enabled !== false) ?? [
                        { key: 'p0', label: 'P0 · 阻塞/紧急' },
                        { key: 'p1', label: 'P1 · 核心迭代' },
                        { key: 'p2', label: 'P2 · 优化体验' },
                      ]
                    ).map(p => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {endpoints.length > 0 && (
                <div>
                  <label className="block text-[11px] font-medium text-stone-500 mb-1.5">
                    所属产品端（可多选）
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {endpoints.map(ep => {
                      const checked = endpointIds.includes(ep.id);
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() =>
                            setEndpointIds(prev =>
                              prev.includes(ep.id) ? prev.filter(id => id !== ep.id) : [...prev, ep.id]
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer ${
                            checked
                              ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                              : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                          }`}
                        >
                          <span>{checked ? '✓' : '+'}</span>
                          <span>{ep.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex items-center justify-between gap-2 pt-2.5 border-t border-stone-100 cursor-pointer select-none">
                <div>
                  <div className="text-xs font-medium text-stone-800">置顶该需求</div>
                  <div className="text-[10.5px] text-stone-400">置顶后优先排在列表最前面</div>
                </div>
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={e => setPinned(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-300 accent-[#d95d39]"
                />
              </label>
            </div>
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
                        setError(e instanceof Error ? e.message : '载入最新内容失败');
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
                  onChange={e => setTitle(e.target.value)}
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
                  onChange={e => setSummary(e.target.value)}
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
                    onChange={e => setBackground(e.target.value)}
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
                    onChange={e => setGoal(e.target.value)}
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
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-stone-700">目标用户 / 涉及角色（顿号或逗号分隔）</label>
                    {renderFieldBadge('targetUsersText')}
                  </div>
                  <input
                    type="text"
                    value={targetUsersText}
                    onChange={e => setTargetUsersText(e.target.value)}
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
                            onClick={() => setTargetUsersText(arr.filter((_, i) => i !== idx).join('、'))}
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
                    onChange={e => setMetricsText(e.target.value)}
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
                            onClick={() => setMetricsText(arr.filter((_, i) => i !== idx).join('，'))}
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
                    onChange={e => setInScope(e.target.value)}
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
                    onChange={e => setOutOfScope(e.target.value)}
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
                onChange={e => setAcceptanceText(e.target.value)}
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
    </div>
  );
}

export const EditRequirementModal = RequirementFormModal;
