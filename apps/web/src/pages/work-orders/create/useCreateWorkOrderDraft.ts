import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  errorText,
  proposeWorkOrderDelivery,
  type PageItem,
  type RequirementItem,
  type StepDelegation,
} from '@persim/shared';
import { api, ApiError, type WorkOrderItem } from '../../../lib/api';
import { copyText } from '../../../lib/clipboard';
import { formatBytes } from '../../../lib/format';
import { createRequestId } from '../../../lib/request-id';
import { useElapsedSeconds } from '../../../hooks/useElapsedSeconds';
import { useUnsavedChangesGuard } from '../../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../../components/ui/feedback';
import { deriveWorkOrderTitle } from '../constants';
import { useDraftAttachments } from '../useDraftAttachments';
import {
  referenceSelection,
  submittedReferenceRequirementIds,
  type CollabScene,
  type ReferenceSelection,
} from '../work-order-references';
import { TIDY_SCOPE_OPTIONS, type ExistingModifyMode } from './CreateWorkOrderTargetSection';

interface UseCreateWorkOrderDraftOptions {
  open: boolean;
  projectId: string;
  requirements: RequirementItem[];
  pages: PageItem[];
  defaultRequirementId?: string;
  defaultPageId?: string;
  onClose: () => void;
  onCreated: (order: WorkOrderItem) => void;
}

export function useCreateWorkOrderDraft({
  open,
  projectId,
  requirements,
  pages,
  defaultRequirementId,
  defaultPageId,
  onClose,
  onCreated,
}: UseCreateWorkOrderDraftOptions) {
  const submitting = useRef(false);
  const [requestId] = useState(createRequestId);
  const [previouslyCreated, setPreviouslyCreated] = useState<string | null>(null);
  const polishRequest = useRef(0);
  const polishedGoal = useRef('');
  const startingTarget = useRef('');
  const [step, setStep] = useState<1 | 2>(1);
  const [scene, setScene] = useState<CollabScene>(defaultRequirementId ? 'existing' : 'new');
  const [existingMode, setExistingMode] = useState<ExistingModifyMode>('refactor');
  const [tidyScopes, setTidyScopes] = useState<string[]>(['brand', 'inventory', 'flow']);

  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      polishRequest.current++;
    };
  }, []);

  const [polishing, setPolishing] = useState(false);
  const polishElapsedSec = useElapsedSeconds(polishing);
  const [polishedModel, setPolishedModel] = useState<string | null>(null);
  const [originalGoalBeforePolish, setOriginalGoalBeforePolish] = useState<string | null>(null);
  const [polishError, setPolishError] = useState<string | null>(null);

  const [targetReqId, setTargetReqId] = useState(defaultRequirementId ?? '');
  const [newReqTitle, setNewReqTitle] = useState('');
  const [selectedEndpointIds, setSelectedEndpointIds] = useState<string[]>([]);

  const [refs, setRefs] = useState<ReferenceSelection>(() => referenceSelection());
  const { requirementIds: linkedRequirementIds, pageIds: linkedPageIds } = refs;

  const [delegation, setDelegation] = useState<StepDelegation>({});
  const [goal, setGoal] = useState('');
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('');
  const [priorityOptions, setPriorityOptions] = useState<Array<{ key: string; label: string }>>([]);

  useEffect(() => {
    let current = true;
    void api.getProjectDictionaries(projectId).then(({ dictionaries }) => {
      if (current) setPriorityOptions(dictionaries.priorities.filter(item => item.enabled !== false));
    }).catch(() => { /* The server applies the project default when no override is selected. */ });
    return () => { current = false; };
  }, [projectId]);

  const workflowType = scene === 'new'
    ? 'product'
    : scene === 'existing'
      ? (existingMode === 'quick_fix' ? 'quick_fix' : 'iteration')
      : 'project_tidy';
  const deliveryKind = proposeWorkOrderDelivery(goal.trim() || title.trim(), workflowType);
  useEffect(() => {
    setDelegation(previous => ({ defaultAgent: previous.defaultAgent }));
  }, [workflowType, deliveryKind]);
  const createRequirement = scene === 'new' && deliveryKind === 'product';

  const [createdOrder, setCreatedOrder] = useState<WorkOrderItem | null>(null);
  const [relayPrompt, setRelayPrompt] = useState('');
  const [copied, setCopied] = useState(false);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [briefAttempt, setBriefAttempt] = useState(0);

  useEffect(() => {
    if (!createdOrder) return;
    let current = true;
    setLoadingBrief(true);
    setError(null);
    void api.getWorkOrderBrief(createdOrder.id).then(result => {
      if (current) setRelayPrompt(result.relayPrompt || result.brief);
    }).catch(() => {
      if (current) setError('工单已创建，简报暂时无法读取。可重试或进入工单详情。');
    }).finally(() => {
      if (current) setLoadingBrief(false);
    });
    return () => { current = false; };
  }, [createdOrder, briefAttempt]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = useDraftAttachments({ projectId, submitting, mounted, setError });
  const { attachments, filesBusy } = files;

  useEffect(() => {
    if (open) {
      startingTarget.current = defaultRequirementId ?? requirements[0]?.id ?? '';
      setStep(1);
      setDelegation({});
      setError(null);
      setCreatedOrder(null);
      setRelayPrompt('');
      setCopied(false);
      if (defaultRequirementId) {
        setScene('existing');
        setExistingMode('refactor');
        setTargetReqId(defaultRequirementId);
        setRefs(referenceSelection(defaultPageId ? [defaultPageId] : []));
      } else {
        setScene('new');
        setExistingMode('refactor');
        setTargetReqId(requirements[0]?.id ?? '');
        setRefs(referenceSelection());
      }
      setTidyScopes(['brand', 'inventory', 'flow']);
      files.reset();
      setPolishedModel(null);
      setOriginalGoalBeforePolish(null);
      setPolishError(null);
      setSelectedEndpointIds([]);
      setNewReqTitle('');
      setGoal('');
      setTitle('');
      setPriority('');
    }
  }, [open, defaultRequirementId, defaultPageId]);

  const targetReqPages = useMemo(
    () => (targetReqId ? pages.filter(p => p.requirementId === targetReqId) : []),
    [pages, targetReqId]
  );

  const dirty = open && step === 1 && Boolean(
    goal || title || newReqTitle || filesBusy || attachments.length ||
    selectedEndpointIds.length || linkedRequirementIds.length || priority !== '' || delegation.defaultAgent ||
    Object.values(delegation.steps ?? {}).some(Boolean) || scene !== (defaultRequirementId ? 'existing' : 'new') ||
    existingMode !== 'refactor' || targetReqId !== startingTarget.current ||
    linkedPageIds.join(',') !== (defaultRequirementId ? defaultPageId ?? '' : '') ||
    [...tidyScopes].sort().join(',') !== 'brand,flow,inventory'
  );
  useUnsavedChangesGuard('create-work-order', dirty, '新建协作工单');

  const close = async () => {
    if (submitting.current || files.isBusy()) return;
    if (dirty && !(await confirmMessage('放弃这张工单的草稿？\n已填写的目标、范围和附件选择会被清除。', {
      confirmLabel: '放弃草稿',
      cancelLabel: '继续填写',
      danger: true,
    }))) return;
    if (!mounted.current || submitting.current || files.isBusy()) return;
    polishRequest.current++;
    setPolishing(false);
    onClose();
  };

  const toggleEndpoint = (epId: string) => {
    setSelectedEndpointIds(prev => (prev.includes(epId) ? prev.filter(id => id !== epId) : [...prev, epId]));
  };

  const toggleTidyScope = (id: string) => {
    setTidyScopes(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handlePolishWithBuiltinAi = async () => {
    if (submitting.current || files.isBusy() || polishing) return;
    const currentAttachments = files.current();
    const rawGoal = goal.trim();
    if (!rawGoal && !(scene === 'project_tidy' && tidyScopes.length > 0)) {
      setPolishError('请先输入几句想法（或勾选项目整理项），再点击「内置 AI 完善」');
      return;
    }
    const request = ++polishRequest.current;
    setPolishing(true);
    setPolishError(null);
    setError(null);
    try {
      const effectiveScene: 'new' | 'refactor' | 'quick_fix' | 'project_tidy' =
        scene === 'existing' ? existingMode : scene;
      const scopeLabels = TIDY_SCOPE_OPTIONS.filter(o => tidyScopes.includes(o.id)).map(o => o.label);
      const res = await api.polishWorkOrderPrompt(projectId, {
        scene: effectiveScene,
        goal: rawGoal,
        requirementId: scene === 'existing' ? targetReqId || undefined : undefined,
        newReqTitle: scene === 'new' ? newReqTitle.trim() || undefined : undefined,
        endpointIds: selectedEndpointIds,
        tidyScopes: scene === 'project_tidy' ? scopeLabels : undefined,
        attachmentIds: currentAttachments.map(a => a.id),
      });
      if (request !== polishRequest.current) return;
      if (!res.polishedGoal || !res.polishedGoal.trim()) {
        throw new Error('内置 AI 返回内容为空，请重试');
      }
      setOriginalGoalBeforePolish(goal);
      polishedGoal.current = res.polishedGoal;
      setGoal(res.polishedGoal);
      setPolishedModel(res.model);
    } catch (err) {
      if (request !== polishRequest.current) return;
      setPolishError(errorText(err, '调用内置 AI 完善失败，请稍后重试'));
    } finally {
      if (request === polishRequest.current) setPolishing(false);
    }
  };

  const editGoal = (next: string) => {
    polishRequest.current++;
    setPolishing(false);
    setGoal(next);
  };

  const handleUndoPolish = async () => {
    if (originalGoalBeforePolish !== null) {
      if (goal !== polishedGoal.current && !(await confirmMessage('还原为 AI 完善前的原话？\n完善后手动修改的内容将被替换。', {
        confirmLabel: '还原原话',
        cancelLabel: '保留修改',
        danger: true,
      }))) return;
      polishRequest.current++;
      setPolishing(false);
      setGoal(originalGoalBeforePolish);
      setOriginalGoalBeforePolish(null);
      setPolishedModel(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current || files.isBusy() || polishing) return;
    const currentAttachments = files.current();
    const rawGoal = goal.trim();
    if (!rawGoal && !(scene === 'project_tidy' && tidyScopes.length > 0) && !title.trim() && !(createRequirement && newReqTitle.trim())) {
      setError('请先用一句话描述你的想法或要修改的内容');
      return;
    }
    if (scene === 'existing' && !targetReqId) {
      setError('请先选择要修改的目标需求（极速修补也必须归属到已有需求）');
      return;
    }

    const selectedReq = requirements.find(r => r.id === targetReqId);
    const derivedReqTitle =
      (createRequirement && newReqTitle.trim()) ||
      (rawGoal.split(/[。；;！!？?\n]/)[0]?.trim().slice(0, 48) || title.trim().slice(0, 48));
    const tidyScopeLabels = TIDY_SCOPE_OPTIONS.filter(o => tidyScopes.includes(o.id)).map(o => o.label);
    const computedTitle =
      title.trim() ||
      (scene === 'new'
        ? (createRequirement ? `新需求：${derivedReqTitle}` : derivedReqTitle).slice(0, 56)
        : scene === 'existing' && selectedReq
          ? `${selectedReq.code} ${existingMode === 'quick_fix' ? '极速修补' : '需求重构'}：${deriveWorkOrderTitle(rawGoal, '') || selectedReq.title}`.slice(0, 56)
          : `项目整理：${tidyScopeLabels.slice(0, 2).join('与') || deriveWorkOrderTitle(rawGoal, '项目资料与关联梳理')}`.slice(0, 56));
    const requirementMode: 'new' | 'existing' | 'none' =
      createRequirement ? 'new' : scene === 'existing' ? 'existing' : 'none';
    const attachmentBlock = currentAttachments.length > 0
      ? [
          '',
          `【已上传参考资料（共 ${currentAttachments.length} 份）】`,
          ...currentAttachments.map(
            (a, i) =>
              `${i + 1}. ${a.fileName} (${a.isImage ? '参考图片' : '参考文档'}, ${formatBytes(a.sizeBytes)})${
                a.extractedText ? `\n   摘要：${a.extractedText.slice(0, 240).replace(/\s+/g, ' ')}…` : ''
              }`
          ),
        ]
      : [];
    const assembledGoal = [
      rawGoal || (scene === 'project_tidy' ? `执行项目整理：${tidyScopeLabels.join('、')}` : computedTitle),
      ...attachmentBlock,
      ...(scene === 'project_tidy' && tidyScopeLabels.length ? ['【整理范围】', tidyScopeLabels.join('、')] : []),
    ].join('\n');
    const targetOwnSelectedPages =
      scene === 'existing'
        ? linkedPageIds.filter(pid => targetReqPages.some(p => p.id === pid))
        : [];

    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createWorkOrder(projectId, {
        requestId,
        title: computedTitle,
        goal: assembledGoal,
        delegation,
        brief: assembledGoal,
        description: assembledGoal,
        workflowType,
        priority: priority || undefined,
        requirementMode,
        requirementId: scene === 'existing' ? targetReqId : null,
        pageId: targetOwnSelectedPages.length === 1 ? targetOwnSelectedPages[0] : null,
        linkedRequirementIds: submittedReferenceRequirementIds(refs, { scene, targetReqId }),
        linkedPageIds,
        attachmentIds: currentAttachments.map(a => a.id),
        newRequirement: createRequirement
          ? {
              title: derivedReqTitle,
              endpointId: selectedEndpointIds[0] ?? null,
              endpointIds: selectedEndpointIds,
              priority: priority || undefined,
              summary: rawGoal || derivedReqTitle,
            }
          : null,
      });

      if (!mounted.current) return;
      setCreatedOrder(created);
      setLoadingBrief(true);
      setStep(2);
      onCreated(created);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && typeof err.data?.createdOrderId === 'string') {
        setPreviouslyCreated(err.data.createdOrderId);
      }
      setError(errorText(err, '创建协作工单失败'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const handleCopyRelay = async () => {
    if (!createdOrder) return;
    setBusy(true);
    setCopied(false);
    setError('');
    try {
      const fresh = await api.getWorkOrderBrief(createdOrder.id);
      const text = fresh.relayPrompt || fresh.brief;
      if (!mounted.current) return;
      setRelayPrompt(text);
      try {
        if (!(await copyText(text))) throw new Error('复制失败');
        if (mounted.current) setCopied(true);
      } catch {
        if (mounted.current) setError('浏览器未允许复制。请选中下方简报手动复制。');
      }
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) setRelayPrompt('');
      setError(errorText(err, '暂时无法读取最新简报，请重试'));
    } finally {
      setBusy(false);
    }
  };

  return {
    step,
    scene,
    setScene,
    existingMode,
    setExistingMode,
    tidyScopes,
    toggleTidyScope,
    polishing,
    polishElapsedSec,
    polishedModel,
    polishError,
    targetReqId,
    setTargetReqId,
    targetReqPages,
    newReqTitle,
    setNewReqTitle,
    selectedEndpointIds,
    toggleEndpoint,
    refs,
    setRefs,
    delegation,
    setDelegation,
    goal,
    editGoal,
    title,
    setTitle,
    priority,
    setPriority,
    priorityOptions,
    workflowType,
    deliveryKind,
    createRequirement,
    createdOrder,
    relayPrompt,
    copied,
    loadingBrief,
    retryBrief: () => setBriefAttempt(n => n + 1),
    busy,
    error,
    previouslyCreated,
    files,
    filesBusy,
    close,
    handlePolishWithBuiltinAi,
    handleUndoPolish,
    handleSubmit,
    handleCopyRelay,
  };
}
