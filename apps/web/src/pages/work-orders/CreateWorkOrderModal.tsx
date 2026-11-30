import { CreateDelegation } from './StepDelegation';
import type { StepDelegation } from '@persim/shared';
import { formatAttachmentSize } from '../../lib/format';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../components/ui/feedback';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquareCode,
  Paperclip,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { WorkOrderRulePreview } from './WorkOrderRulePreview';
import { deliveryRuleScene, proposeWorkOrderDelivery, resolveTaskRuleScene, WORK_ORDER_DELIVERY_LABELS } from '@persim/shared';
import type { EndpointItem, PageItem, RequirementItem } from '@persim/shared';
import { api, ApiError, type WorkOrderAttachmentItem, type WorkOrderItem } from '../../lib/api';
import { deriveWorkOrderTitle } from './constants';

export interface CreateWorkOrderModalProps {
  open: boolean;
  projectId: string;
  requirements: RequirementItem[];
  endpoints: EndpointItem[];
  pages: PageItem[];
  defaultRequirementId?: string;
  defaultPageId?: string;
  onClose: () => void;
  onCreated: (order: WorkOrderItem) => void;
}

type CollabScene = 'new' | 'existing' | 'project_tidy';
type ExistingModifyMode = 'refactor' | 'quick_fix';

const TIDY_SCOPE_OPTIONS: Array<{ id: string; label: string; desc: string }> = [
  { id: 'brand', label: '品牌定位与项目简介校准', desc: '更新项目简介、业务边界、各产品端定位与视觉规范' },
  { id: 'inventory', label: '现行功能与页面盘点', desc: '梳理各产品端已实现页面、合并重复状态、校准菜单目录' },
  { id: 'flow', label: '流转泳道与关键跳转梳理', desc: '校准外部入口、条件分支、返回来源页与跨端联动' },
  { id: 'glossary', label: '业务术语与公共规则沉淀', desc: '提炼高频业务词、通用弹窗与校验规则写入项目知识库' },
];

const EXAMPLE_IDEAS = [
  '做一个扫码点餐与后厨分单提醒，减少高峰期漏单',
  '给优惠券功能增加「订单退款自动退回未过期券」和「指定门店可用」限制',
  '做一个企业采购申请与预算超支预警审批台',
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function CreateWorkOrderModal(props: CreateWorkOrderModalProps) {
  if (!props.open) return null;
  const key = JSON.stringify([props.projectId, props.defaultRequirementId, props.defaultPageId]);
  return <WorkOrderDraft key={key} {...props} />;
}

function WorkOrderDraft({
  open,
  projectId,
  requirements,
  endpoints,
  pages,
  defaultRequirementId,
  defaultPageId,
  onClose,
  onCreated,
}: CreateWorkOrderModalProps) {
  const submitting = useRef(false);
  const [requestId] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''));
  const [previouslyCreated, setPreviouslyCreated] = useState<string | null>(null);
  const polishRequest = useRef(0);
  const polishedGoal = useRef('');
  const startingTarget = useRef('');
  const [step, setStep] = useState<1 | 2>(1);
  const [scene, setScene] = useState<CollabScene>(defaultRequirementId ? 'existing' : 'new');
  const [existingMode, setExistingMode] = useState<ExistingModifyMode>('refactor');
  const [tidyScopes, setTidyScopes] = useState<string[]>(['brand', 'inventory', 'flow']);

  // Reference attachments (persisted on server)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<WorkOrderAttachmentItem[]>([]);
  const attachmentList = useRef<WorkOrderAttachmentItem[]>([]);
  const pendingFiles = useRef(0);
  const removing = useRef(new Set<string>());
  const [fileOperations, setFileOperations] = useState(0);
  const filesBusy = fileOperations > 0;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; polishRequest.current++; };
  }, []);

  function beginFileOperation() {
    if (!pendingFiles.current) setError(null);
    setFileOperations(++pendingFiles.current);
  }
  function finishFileOperation() {
    pendingFiles.current--;
    if (mounted.current) setFileOperations(pendingFiles.current);
  }
  function updateAttachments(next: WorkOrderAttachmentItem[]) {
    attachmentList.current = next;
    setAttachments(next);
  }

  // Built-in AI prompt polisher state
  const [polishing, setPolishing] = useState(false);
  const [polishedModel, setPolishedModel] = useState<string | null>(null);
  const [originalGoalBeforePolish, setOriginalGoalBeforePolish] = useState<string | null>(null);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [polishElapsedSec, setPolishElapsedSec] = useState(0);

  useEffect(() => {
    if (!polishing) {
      setPolishElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setPolishElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [polishing]);

  // Target requirement (single: either new or existing)
  const [targetReqId, setTargetReqId] = useState(defaultRequirementId ?? '');
  const [newReqTitle, setNewReqTitle] = useState('');
  const [selectedEndpointIds, setSelectedEndpointIds] = useState<string[]>([]);

  // Reference context (multi-select requirements + multi-select pages, read-only for Agent reference)
  const [refSectionOpen, setRefSectionOpen] = useState(false);
  const [refSearch, setRefSearch] = useState('');
  const [linkedRequirementIds, setLinkedRequirementIds] = useState<string[]>([]);
  const [linkedPageIds, setLinkedPageIds] = useState<string[]>([]);
  const [expandedRefReqIds, setExpandedRefReqIds] = useState<string[]>([]);

  // Goal, discipline, title, priority
  const [delegation,setDelegation]=useState<StepDelegation>({});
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

  const workflowType = scene === 'new' ? 'product' : scene === 'existing'
    ? (existingMode === 'quick_fix' ? 'quick_fix' : 'iteration') : 'project_tidy';
  const deliveryKind = proposeWorkOrderDelivery(goal.trim() || title.trim(), workflowType);
  useEffect(()=>{setDelegation(previous=>({defaultAgent:previous.defaultAgent}));},[workflowType,deliveryKind]);
  const createRequirement = scene === 'new' && deliveryKind === 'product';

  // Step 2: created work order & relay prompt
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
      if (current) setRelayPrompt(result.fullBrief || result.relayPrompt || result.brief);
    }).catch(() => {
      if (current) setError('工单已创建，简报暂时无法读取。可重试或进入工单详情。');
    }).finally(() => {
      if (current) setLoadingBrief(false);
    });
    return () => { current = false; };
  }, [createdOrder, briefAttempt]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        if (defaultPageId) {
          setLinkedPageIds([defaultPageId]);
        } else {
          setLinkedPageIds([]);
        }
      } else {
        setScene('new');
        setExistingMode('refactor');
        setTargetReqId(requirements[0]?.id ?? '');
        setLinkedPageIds([]);
      }
      setTidyScopes(['brand', 'inventory', 'flow']);
      setAttachments([]);
      setPolishedModel(null);
      setOriginalGoalBeforePolish(null);
      setPolishError(null);
      setLinkedRequirementIds([]);
      setExpandedRefReqIds([]);
      setSelectedEndpointIds([]);
      setNewReqTitle('');
      setGoal('');
      setTitle('');
      setPriority('');
      setRefSectionOpen(false);
      setRefSearch('');
    }
  }, [open, defaultRequirementId, defaultPageId]);

  const targetReqPages = useMemo(
    () => (targetReqId ? pages.filter((p) => p.requirementId === targetReqId) : []),
    [pages, targetReqId]
  );

  const filteredRefRequirements = useMemo(() => {
    const q = refSearch.trim().toLowerCase();
    return requirements.filter((r) => {
      if (scene === 'existing' && r.id === targetReqId) return false;
      if (!q) return true;
      return r.code.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
    });
  }, [requirements, refSearch, scene, targetReqId]);

  const dirty = open && step === 1 && Boolean(goal || title || newReqTitle || filesBusy || attachments.length ||
    selectedEndpointIds.length || linkedRequirementIds.length || priority !== '' || delegation.defaultAgent ||
    Object.values(delegation.steps ?? {}).some(Boolean) || scene !== (defaultRequirementId ? 'existing' : 'new') ||
    existingMode !== 'refactor' || targetReqId !== startingTarget.current ||
    linkedPageIds.join(',') !== (defaultRequirementId ? defaultPageId ?? '' : '') ||
    [...tidyScopes].sort().join(',') !== 'brand,flow,inventory');
  useUnsavedChangesGuard('create-work-order', dirty, '新建协作工单');
  const close = async () => {
    if (submitting.current || pendingFiles.current) return;
    if (dirty && !(await confirmMessage('放弃这张工单的草稿？\n已填写的目标、范围和附件选择会被清除。', {
      confirmLabel: '放弃草稿', cancelLabel: '继续填写', danger: true
    }))) return;
    if (!mounted.current || submitting.current || pendingFiles.current) return;
    polishRequest.current++;
    setPolishing(false);
    onClose();
  };
  if (!open) return null;

  const toggleEndpoint = (epId: string) => {
    setSelectedEndpointIds((prev) =>
      prev.includes(epId) ? prev.filter((id) => id !== epId) : [...prev, epId]
    );
  };


  const toggleRefRequirement = (reqId: string) => {
    setLinkedRequirementIds((prev) => {
      const exists = prev.includes(reqId);
      if (exists) {
        const reqPageIds = new Set(pages.filter((p) => p.requirementId === reqId).map((p) => p.id));
        setLinkedPageIds((pPrev) => pPrev.filter((pid) => !reqPageIds.has(pid)));
        return prev.filter((id) => id !== reqId);
      }
      setExpandedRefReqIds((ePrev) => (ePrev.includes(reqId) ? ePrev : [...ePrev, reqId]));
      return [...prev, reqId];
    });
  };

  const toggleRefPage = (pageId: string, ownerReqId?: string) => {
    setLinkedPageIds((prev) => {
      const exists = prev.includes(pageId);
      if (exists) return prev.filter((id) => id !== pageId);
      if (ownerReqId && scene !== 'existing' && !linkedRequirementIds.includes(ownerReqId)) {
        setLinkedRequirementIds((rPrev) => [...rPrev, ownerReqId]);
      }
      if (ownerReqId && scene === 'existing' && ownerReqId !== targetReqId && !linkedRequirementIds.includes(ownerReqId)) {
        setLinkedRequirementIds((rPrev) => [...rPrev, ownerReqId]);
      }
      return [...prev, pageId];
    });
  };

  const toggleAllPagesOfReq = (reqId: string) => {
    const reqPages = pages.filter((p) => p.requirementId === reqId);
    if (reqPages.length === 0) return;
    const allSelected = reqPages.every((p) => linkedPageIds.includes(p.id));
    if (allSelected) {
      const removeSet = new Set(reqPages.map((p) => p.id));
      setLinkedPageIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      const addIds = reqPages.map((p) => p.id);
      setLinkedPageIds((prev) => Array.from(new Set([...prev, ...addIds])));
      if ((scene !== 'existing' || reqId !== targetReqId) && !linkedRequirementIds.includes(reqId)) {
        setLinkedRequirementIds((prev) => [...prev, reqId]);
      }
    }
  };

  const toggleTidyScope = (id: string) => {
    setTidyScopes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length || submitting.current || !mounted.current) return;
    beginFileOperation();
    // v2.14.x: each file stands on its own — a success shows up at once, a failure is named and the rest go on.
    const failed: string[] = [];
    try {
      for (const file of arr) {
        if (!mounted.current) return;
        if (file.size > 8 * 1024 * 1024) {
          failed.push(`「${file.name}」超过 8 MB`);
          continue;
        }
        try {
          const dataBase64 = await fileToBase64(file);
          if (!mounted.current) return;
          const att = await api.uploadWorkOrderAttachment(projectId, {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            dataBase64,
          });
          if (mounted.current) updateAttachments([...attachmentList.current, att]);
        } catch (err) {
          failed.push(`「${file.name}」${err instanceof Error ? `：${err.message}` : '上传失败'}`);
        }
      }
      if (mounted.current && failed.length > 0) {
        const message = `${failed.length} 个附件没有传上去：${failed.join('；')}。可重新选择这些文件再试。`;
        setError(previous => [previous, message].filter(Boolean).join('\n'));
      }
    } finally { finishFileOperation(); }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleUploadFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handlePasteInTextarea = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void handleUploadFiles(pastedFiles);
    }
  };

  const handleRemoveAttachment = async (attId: string) => {
    if (submitting.current || removing.current.has(attId) || !mounted.current) return;
    removing.current.add(attId);
    beginFileOperation();
    try {
      if (!(await confirmMessage('删除附件？此文件将从本次工单中移除，需要时须重新上传。', { confirmLabel: '删除附件', danger: true })) || !mounted.current) return;
      try {
        await api.deleteWorkOrderAttachment(projectId, attId);
      } catch (error) {
        // A lost response may leave a successfully deleted attachment in the draft.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      if (mounted.current) updateAttachments(attachmentList.current.filter(a => a.id !== attId));
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '删除附件失败，请重试');
    } finally {
      removing.current.delete(attId);
      finishFileOperation();
    }
  };

  const handlePolishWithBuiltinAi = async () => {
    if (submitting.current || pendingFiles.current || polishing) return;
    const attachments = attachmentList.current;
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
      const scopeLabels = TIDY_SCOPE_OPTIONS.filter((o) => tidyScopes.includes(o.id)).map((o) => o.label);
      const res = await api.polishWorkOrderPrompt(projectId, {
        scene: effectiveScene,
        goal: rawGoal,
        requirementId: scene === 'existing' ? targetReqId || undefined : undefined,
        newReqTitle: scene === 'new' ? newReqTitle.trim() || undefined : undefined,
        endpointIds: selectedEndpointIds,
        tidyScopes: scene === 'project_tidy' ? scopeLabels : undefined,
        attachmentIds: attachments.map((a) => a.id),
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
      setPolishError(err instanceof Error ? err.message : '调用内置 AI 完善失败，请稍后重试');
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
        confirmLabel: '还原原话', cancelLabel: '保留修改', danger: true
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
    if (submitting.current || pendingFiles.current || polishing) return;
    const attachments = attachmentList.current;
    const rawGoal = goal.trim();
    if (!rawGoal && !(scene === 'project_tidy' && tidyScopes.length > 0) && !title.trim() && !(createRequirement && newReqTitle.trim())) {
      setError('请先用一句话描述你的想法或要修改的内容');
      return;
    }
    if (scene === 'existing' && !targetReqId) {
      setError('请先选择要修改的目标需求（极速修补也必须归属到已有需求）');
      return;
    }

    const selectedReq = requirements.find((r) => r.id === targetReqId);
    const derivedReqTitle =
      (createRequirement && newReqTitle.trim()) ||
      (rawGoal.split(/[。；;！!？?\n]/)[0]?.trim().slice(0, 48) || title.trim().slice(0, 48));

    const tidyScopeLabels = TIDY_SCOPE_OPTIONS.filter((o) => tidyScopes.includes(o.id)).map((o) => o.label);

    const computedTitle =
      title.trim() ||
      (scene === 'new'
        ? (createRequirement ? `新需求：${derivedReqTitle}` : derivedReqTitle).slice(0, 56)
        : scene === 'existing' && selectedReq
          ? `${selectedReq.code} ${existingMode === 'quick_fix' ? '极速修补' : '需求重构'}：${deriveWorkOrderTitle(rawGoal, '') || selectedReq.title}`.slice(0, 56)
          : `项目整理：${tidyScopeLabels.slice(0, 2).join('与') || deriveWorkOrderTitle(rawGoal, '项目资料与关联梳理')}`.slice(0, 56));

    const requirementMode: 'new' | 'existing' | 'none' =
      createRequirement ? 'new' : scene === 'existing' ? 'existing' : 'none';

    const attachmentBlock =
      attachments.length > 0
        ? [
            '',
            `【已上传参考资料（共 ${attachments.length} 份）】`,
            ...attachments.map(
              (a, i) =>
                `${i + 1}. ${a.fileName} (${a.isImage ? '参考图片' : '参考文档'}, ${formatAttachmentSize(a.sizeBytes)})${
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

    // Primary pageId only if user selected target requirement's own page in existing mode
    const targetOwnSelectedPages =
      scene === 'existing'
        ? linkedPageIds.filter((pid) => targetReqPages.some((p) => p.id === pid))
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
        linkedRequirementIds,
        linkedPageIds,
        attachmentIds: attachments.map((a) => a.id),
        newRequirement:
          createRequirement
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
      setError(err instanceof Error ? err.message : '创建协作工单失败');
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
      const text = fresh.fullBrief || fresh.relayPrompt || fresh.brief;
      if (!mounted.current) return;
      setRelayPrompt(text);
      try {
        await navigator.clipboard.writeText(text);
        if (mounted.current) setCopied(true);
      } catch {
        if (mounted.current) setError('浏览器未允许复制。请选中下方简报手动复制。');
      }
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setRelayPrompt('');
      setError(error instanceof Error ? error.message : '暂时无法读取最新简报，请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div className="absolute inset-0 bg-stone-900/50" onClick={() => void close()} />
      <div role="dialog" aria-modal="true" aria-label={step === 1 ? '新建协作工单' : '工单已创建'} className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between bg-canvas">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-brand text-white flex items-center justify-center shrink-0">
              <MessageSquareCode className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                {step === 1 ? '新建协作工单' : '协作工单已创建 · 复制接力指令交给 Agent'}
              </h2>
              <p className="text-[11px] text-stone-500 mt-0.5">
                {step === 1
                  ? '写下希望解决的问题和预期结果，系统会匹配项目规则。'
                  : '简报包含当前任务、交付物和验收依据。'}
              </p>
            </div>
          </div>
          <button aria-label="关闭" title="关闭"
            type="button" disabled={busy || filesBusy}
            onClick={() => void close()}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="h-1 bg-stone-100">
          <div
            className="h-full bg-brand ui-meter"
            style={{ transform: step === 1 ? 'scaleX(0.5)' : 'scaleX(1)' }}
          />
        </div>

        {step === 1 ? (
          <form onSubmit={handleSubmit} aria-busy={busy} className="flex-1 flex flex-col min-h-0">
            {error && (
                <div role="alert" className="ui-rise mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {error}
                  {previouslyCreated && <a className="ml-2 underline" target="_blank" rel="noreferrer"
                    href={'/?' + new URLSearchParams({project:projectId, tab:'work-orders', wo:previouslyCreated})}>查看已创建的工单</a>}
                </div>
              )}
            <div className="min-h-0 flex-1 overflow-y-auto"><fieldset disabled={busy} className="min-w-0 p-5 space-y-4">

              <label className="flex items-center gap-2 text-xs font-semibold text-stone-800">
                工单归属
                <select value={scene} onChange={event => setScene(event.target.value as CollabScene)}
                  className="rounded-lg border border-line bg-white px-2 py-1.5">
                  <option value="new">{createRequirement || scene !== 'new' ? '新需求' : '独立工单'}</option>
                  <option value="existing">已有需求</option>
                  <option value="project_tidy">项目资料整理</option>
                </select>
              </label>

              {/* 2. Target Requirement Details */}
              {createRequirement && (
                <div className="rounded-xl border border-stone-200 bg-canvas/60 p-3.5 space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-800 mb-1">
                      新需求名称（可选，留空则按想法首句自动提炼，编号自动沿用项目前缀）
                    </label>
                    <input
                      type="text"
                      value={newReqTitle}
                      onChange={(e) => setNewReqTitle(e.target.value)}
                      placeholder="例如：服务商月度结算对账与异常申诉"
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                    />
                  </div>

                  {endpoints.length > 0 && (
                    <div>
                      <label className="block text-xs font-semibold text-stone-800 mb-1.5">
                        所属产品端（可多选，不选则由 Agent 自动判断）
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {endpoints.map((ep) => {
                          const checked = selectedEndpointIds.includes(ep.id);
                          return (
                            <button
                              key={ep.id}
                              type="button"
                              onClick={() => toggleEndpoint(ep.id)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                                checked
                                  ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                              }`}
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                                  checked
                                    ? 'bg-brand border-brand text-white'
                                    : 'border-stone-300 bg-white'
                                }`}
                              >
                                {checked && <Check className="w-2.5 h-2.5" />}
                              </span>
                              <span>{ep.name}</span>
                              <span className="text-[10px] opacity-60 font-mono">{ep.code}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {scene === 'existing' && (
                <div className="rounded-xl border border-stone-200 bg-canvas/60 p-3.5 space-y-3">
                  {/* Existing Requirement Modify Sub-Mode */}
                  <div>
                    <label className="block text-xs font-semibold text-stone-800 mb-1.5">
                      修改方式
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setExistingMode('refactor')}
                        className={`text-left rounded-xl border px-3 py-2 transition ${
                          existingMode === 'refactor'
                            ? 'border-brand bg-brand-soft text-brand-ink'
                            : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                        }`}
                      >
                        <div className="text-xs font-bold">需求重构 / 方向变更</div>
                        <div className="text-[11px] opacity-80 mt-0.5">调整交互方案、扩展核心流程，完整更新 PRD 与原型</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExistingMode('quick_fix')}
                        className={`text-left rounded-xl border px-3 py-2 transition ${
                          existingMode === 'quick_fix'
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                            : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                        }`}
                      >
                        <div className="text-xs font-bold">⚡ 极速修补</div>
                        <div className="text-[11px] opacity-80 mt-0.5">针对局部文案、样式或小逻辑快速修补，跳过追问 2 步直出</div>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-stone-800 mb-1">
                      选择要修改的目标需求 *（必须归属到已有需求）
                    </label>
                    {requirements.length === 0 ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        当前项目暂无已有需求，请切换为「新建需求」。
                      </div>
                    ) : (
                      <select
                        value={targetReqId}
                        onChange={(e) => {
                          setTargetReqId(e.target.value);
                          setLinkedPageIds((prev) =>
                            prev.filter((pid) => {
                              const pg = pages.find((p) => p.id === pid);
                              return pg && pg.requirementId !== targetReqId;
                            })
                          );
                        }}
                        className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                      >
                        <option value="">请选择要修改的需求...</option>
                        {requirements.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.code} · {r.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {targetReqId && targetReqPages.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-stone-700">
                          勾选本次重点修改的页面（可选，不选则覆盖该需求全部页面）
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleAllPagesOfReq(targetReqId)}
                          className="text-[11px] font-medium text-brand hover:underline"
                        >
                          {targetReqPages.every((p) => linkedPageIds.includes(p.id))
                            ? '取消全选'
                            : '全选本需求页面'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-stone-200/80 bg-white">
                        {targetReqPages.map((pg) => {
                          const checked = linkedPageIds.includes(pg.id);
                          return (
                            <button
                              key={pg.id}
                              type="button"
                              onClick={() => toggleRefPage(pg.id, targetReqId)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                                checked
                                  ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                                  : 'border-stone-200 bg-stone-50/70 text-stone-600 hover:bg-stone-100'
                              }`}
                            >
                              <span className="font-mono text-[10px]">{pg.code}</span>
                              <span className="truncate max-w-[160px]">{pg.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {scene === 'project_tidy' && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold text-teal-900">
                    选择本次「项目整理师」要梳理的项目资料（可多选）
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TIDY_SCOPE_OPTIONS.map((opt) => {
                      const checked = tidyScopes.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => toggleTidyScope(opt.id)}
                          className={`text-left rounded-xl border p-2.5 transition ${
                            checked
                              ? 'border-teal-500 bg-white ring-1 ring-teal-400'
                              : 'border-stone-200 bg-white/70 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 text-xs font-bold text-stone-800">
                            <span>{opt.label}</span>
                            {checked && <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />}
                          </div>
                          <div className="text-[11px] text-stone-500 mt-0.5 leading-snug">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Idea / Modification Description + Built-in AI Polisher */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-stone-800">
                    2.{' '}
                    {scene === 'existing'
                      ? existingMode === 'quick_fix'
                        ? '描述要极速修补的具体改动点 *'
                        : '描述需求重构方向或扩展点 *'
                      : scene === 'project_tidy'
                        ? '补充本次项目整理的重点说明（可选）'
                        : '用几句话说出你的想法（支持直接粘贴截图）*'}
                  </label>
                  <button
                    type="button"
                    disabled={polishing || filesBusy}
                    onClick={() => void handlePolishWithBuiltinAi()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-400 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                    title="调用工作台配置的内置 AI，结合当前项目基础资料与上传附件帮你扩写完善提示词"
                  >
                    {polishing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    <span className="ui-num">
                      {polishing
                        ? `内置 AI 完善中…${polishElapsedSec > 0 ? ` ${polishElapsedSec}s` : ''}`
                        : '✨ 内置 AI 完善'}
                    </span>
                  </button>
                </div>

                {polishError && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 leading-relaxed">
                    {polishError}
                  </div>
                )}

                {polishedModel && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-[11px] text-emerald-800">
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                      <span>已由内置 AI（{polishedModel}）结合项目资料完善，可继续手动微调</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleUndoPolish}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-950 underline underline-offset-2 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>还原原话</span>
                    </button>
                  </div>
                )}

                <textarea
                  rows={polishedModel ? 10 : 5}
                  autoFocus
                  value={goal}
                  onChange={(e) => editGoal(e.target.value)}
                  onPaste={handlePasteInTextarea}
                  placeholder={
                    scene === 'existing'
                      ? '例如：在订单列表页增加「异常退款」筛选条件，并在详情抽屉补充退款凭证查看入口...'
                      : scene === 'project_tidy'
                        ? '例如：把最近的品牌定位更新下，顺便检查 C 端下单到支付的跳转关系有没有漏掉外部入口...'
                        : '例如：我想做一个客户扫码提交售后工单的页面，师傅手机接单拍照完工，老板能看到进度...（可直接 ⌘V 粘贴截图）'
                  }
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-brand focus:bg-white focus:outline-none transition ${
                    polishedModel
                      ? 'border-emerald-300 bg-white ring-1 ring-emerald-200/70'
                      : 'border-line bg-canvas/70'
                  }`}
                />

                {/* Reference Images & Documents Upload Zone */}
                <div onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
                  onDrop={e => {
                    if (!e.dataTransfer.files.length) return;
                    e.preventDefault();
                    void handleUploadFiles(e.dataTransfer.files);
                  }} className="rounded-xl border border-dashed border-stone-300 bg-stone-50/60 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-stone-700">
                      <Paperclip className="w-3.5 h-3.5 text-brand" />
                      <span>参考图片与文档（可选 · 自动解析并随工单持久化留存）</span>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/*,.md,.txt,.json,.csv,.html,.xml,.pdf,.doc,.docx"
                      onChange={handleFileInputChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={filesBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-brand/50 hover:text-stone-950 disabled:opacity-50 cursor-pointer"
                    >
                      {filesBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      <span>{filesBusy ? '正在处理附件…' : '上传图片 / 文件'}</span>
                    </button>
                  </div>

                  {attachments.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {attachments.map((att) => (
                        <div
                          key={att.id}
                          className="group flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] shadow-2xs"
                        >
                          {att.isImage ? (
                            <img
                              src={att.url}
                              alt={att.fileName}
                              className="h-7 w-7 rounded object-cover border border-stone-100"
                            />
                          ) : (
                            <span className="flex h-7 w-7 items-center justify-center rounded bg-amber-50 text-amber-700">
                              <FileText className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <div className="min-w-0 max-w-[160px]">
                            <div className="truncate font-medium text-stone-800" title={att.fileName}>
                              {att.fileName}
                            </div>
                            <div className="text-[10px] text-stone-400">
                              {formatAttachmentSize(att.sizeBytes)}
                              {att.extractedText ? ' · 已解析文本' : att.isImage ? ' · 图片' : ''}
                            </div>
                          </div>
                          <button aria-label="移除附件"
                            type="button" disabled={removing.current.has(att.id)}
                            onClick={() => void handleRemoveAttachment(att.id)}
                            className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            title="移除附件"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[11px] text-stone-400">
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>支持拖入或上传竞品截图、手绘草图、Markdown/TXT/PDF 需求素材（≤ 8MB），也可在上方输入框直接粘贴截图</span>
                    </div>
                  )}
                </div>

                {scene === 'new' && (
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLE_IDEAS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => editGoal(sample)}
                        className="text-left text-[11px] rounded-lg border border-line bg-white hover:border-brand-border hover:bg-brand-soft/60 px-2.5 py-1 text-stone-600 transition"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. Reference Requirements & Pages (Multi-select Read-Only Context) */}
              {requirements.length > 0 && (
                <div className="rounded-xl border border-stone-200 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setRefSectionOpen((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left bg-canvas/60 hover:bg-canvas transition"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <BookOpen className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span className="text-xs font-semibold text-stone-800">
                        3. 关联参考需求与参考页面（可选 · 帮 Agent 对齐已有实现，不修改参考需求）
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {(linkedRequirementIds.length > 0 || linkedPageIds.length > 0) && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink">
                          {linkedRequirementIds.length} 需求 · {linkedPageIds.length} 页面
                        </span>
                      )}
                      {refSectionOpen ? (
                        <ChevronDown className="w-4 h-4 text-stone-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-stone-400" />
                      )}
                    </div>
                  </button>

                  {refSectionOpen && (
                    <div className="p-3 border-t border-stone-100 space-y-2.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={refSearch}
                          onChange={(e) => setRefSearch(e.target.value)}
                          placeholder="搜索要参考的需求编号或标题..."
                          className="w-full rounded-lg border border-stone-200 bg-canvas/50 pl-8 pr-3 py-1.5 text-xs focus:bg-white focus:border-brand focus:outline-none"
                        />
                      </div>

                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                        {filteredRefRequirements.length === 0 ? (
                          <div className="py-4 text-center text-[11px] text-stone-400">
                            没有匹配的可参考需求
                          </div>
                        ) : (
                          filteredRefRequirements.map((req) => {
                            const reqChecked = linkedRequirementIds.includes(req.id);
                            const reqPages = pages.filter((p) => p.requirementId === req.id);
                            const expanded = expandedRefReqIds.includes(req.id);
                            const selectedPageCount = reqPages.filter((p) =>
                              linkedPageIds.includes(p.id)
                            ).length;

                            return (
                              <div
                                key={req.id}
                                className={`rounded-xl border transition ${
                                  reqChecked
                                    ? 'border-brand-border bg-brand-soft/35'
                                    : 'border-stone-200/80 bg-white'
                                }`}
                              >
                                <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={reqChecked}
                                      onChange={() => toggleRefRequirement(req.id)}
                                      className="rounded border-stone-300 text-brand focus:ring-brand"
                                    />
                                    <span className="font-mono text-[10px] font-semibold text-stone-500 shrink-0">
                                      {req.code}
                                    </span>
                                    <span className="text-xs font-medium text-stone-800 truncate">
                                      {req.title}
                                    </span>
                                  </label>

                                  {reqPages.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedRefReqIds((prev) =>
                                          prev.includes(req.id)
                                            ? prev.filter((id) => id !== req.id)
                                            : [...prev, req.id]
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-[10px] font-medium text-stone-500 hover:text-brand px-1.5 py-0.5 rounded bg-stone-100/80 shrink-0"
                                    >
                                      <Layers className="w-3 h-3" />
                                      <span>
                                        {selectedPageCount > 0
                                          ? `已选 ${selectedPageCount}/${reqPages.length} 页`
                                          : `${reqPages.length} 页`}
                                      </span>
                                      {expanded ? (
                                        <ChevronDown className="w-3 h-3" />
                                      ) : (
                                        <ChevronRight className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>

                                {expanded && reqPages.length > 0 && (
                                  <div className="px-3 pb-2.5 pt-1 border-t border-stone-100 space-y-1.5">
                                    <div className="flex items-center justify-between">
                                      <span className="text-[10px] text-stone-400">
                                        勾选需要参考的具体页面：
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => toggleAllPagesOfReq(req.id)}
                                        className="text-[10px] font-medium text-brand hover:underline"
                                      >
                                        {selectedPageCount === reqPages.length ? '取消全选' : '全选'}
                                      </button>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {reqPages.map((pg) => {
                                        const pgChecked = linkedPageIds.includes(pg.id);
                                        return (
                                          <button
                                            key={pg.id}
                                            type="button"
                                            onClick={() => toggleRefPage(pg.id, req.id)}
                                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] transition ${
                                              pgChecked
                                                ? 'border-brand bg-brand text-white font-medium'
                                                : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                                            }`}
                                          >
                                            <span className="font-mono text-[10px] opacity-85">
                                              {pg.code}
                                            </span>
                                            <span className="truncate max-w-[140px]">{pg.title}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5 rounded-xl border border-line p-3">
                {goal.trim() && <p className="text-xs">预计交付物 · <strong>{WORK_ORDER_DELIVERY_LABELS[deliveryKind]}</strong></p>}
                <WorkOrderRulePreview projectId={projectId}
                  scene={deliveryRuleScene(deliveryKind) ?? resolveTaskRuleScene(workflowType, null, null, goal || title)} />
              </div>
              <CreateDelegation projectId={projectId} workflow={workflowType} kind={deliveryKind} value={delegation} update={setDelegation}/>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    协作工单标题（留空自动按第一句生成）
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：服务商结算对账需求梳理与原型制作"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">优先级</label>
                  <select
                    value={priority}
                    aria-label="优先级"
                    onChange={(e) => setPriority(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    <option value="">使用项目默认优先级</option>
                    {priorityOptions.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                  </select>
                </div>
              </div>
            </fieldset></div>

            <div className="shrink-0 px-5 py-3.5 border-t border-stone-100 bg-canvas/80 flex items-center justify-between gap-2">
              <span className="text-[11px] text-stone-500">
                创建后可复制完整简报
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button" disabled={busy || filesBusy}
                  onClick={() => void close()}
                  className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={busy || filesBusy || polishing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold shadow-xs"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{busy ? '正在创建工单…' : '创建协作工单并生成接力指令'}</span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="ui-fade flex-1 flex flex-col min-h-0">
            <div className="flex-1 p-5 space-y-4 overflow-y-auto">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs text-emerald-900">
                  <div className="font-bold">
                    协作工单「{createdOrder?.title}」已创建成功！
                  </div>
                  <p className="text-emerald-800 leading-relaxed">
                    复制工单简报即可交给任意模型。已接入工作台的 Agent 可读取最新进度并在授权范围内保存交付物。
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700">
                    <Terminal className="w-3.5 h-3.5 text-brand" />
                    <span>工单简报（可直接复制）</span>
                  </span>
                  <button
                    type="button"
                    disabled={!createdOrder || busy || loadingBrief || !relayPrompt}
                    onClick={() => void handleCopyRelay()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-soft hover:bg-brand-soft-hover text-brand-ink px-3 py-1.5 text-xs font-semibold transition"
                  >
                    {copied ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? '已复制接力指令' : '一键复制给 Agent'}</span>
                  </button>
                </div>
                {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
                {loadingBrief && <p role="status" className="text-xs text-stone-600">正在读取工单简报…</p>}
                {!loadingBrief && !relayPrompt && <button type="button" onClick={() => setBriefAttempt(n => n + 1)}
                  className="text-xs font-semibold text-brand">重新读取简报</button>}
                <textarea
                  aria-label="工单简报正文"
                  readOnly
                  rows={10}
                  value={relayPrompt}
                  className="w-full rounded-xl border border-line bg-canvas p-3 font-mono text-[11px] leading-relaxed text-stone-800 focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/80 flex justify-end">
              <div>
                <button
                  type="button" disabled={busy || filesBusy}
                  onClick={() => void close()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand hover:bg-brand-hover text-white px-4 py-2 text-xs font-semibold shadow-xs transition"
                >
                  <span>进入协作工单详情</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
