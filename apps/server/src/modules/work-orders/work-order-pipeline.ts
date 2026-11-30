import { WORK_ORDER_DELIVERY_LABELS, type WorkOrderDeliveryKind, type WorkOrderDeliveryReport } from '@persim/shared';
import { availableActions } from './status-machine.js';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso, sha256 } from '../../utils/ids.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { previewMilestone } from '../drafts/service.js';
import type { AcceptanceReceiptItem, HumanDeliveryCard, ModelPersonaDialect } from '@persim/shared';
import { parseRiskFlagsJson } from '../ai-governance/model-dialects.js';

export class CommandError extends Error {
  constructor(message: string, readonly statusCode = 409, readonly code?: string, readonly details?: Record<string,unknown>) { super(message); }
}

export type WorkOrderStatus =
  | 'open'
  | 'in_progress'
  | 'submitted'
  | 'awaiting_review'
  | 'rework'
  | 'accepted'
  | 'resolved'
  | 'closed';

export const VALID_WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  'open',
  'in_progress',
  'submitted',
  'awaiting_review',
  'rework',
  'accepted',
  'resolved',
  'closed'
];

export type WorkOrderLane =
  | 'product'
  | 'iteration'
  | 'research'
  | 'refine'
  | 'quick_fix'
  | 'project_tidy';
export type WorkOrderPhase = 'discovery' | 'delivery' | 'review';
export type WorkOrderTaskStatus = 'pending' | 'working' | 'completed';
export type WorkOrderTaskId =
  | 'clarify'
  | 'requirements'
  | 'business'
  | 'prototype'
  | 'prd'
  | 'verify'
  | 'apply_fix'
  | 'self_check'
  | 'tidy_audit'
  | 'tidy_calibrate'
  | 'tidy_report';

export interface WorkOrderBaselineTask {
  id: WorkOrderTaskId | string;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
  status: WorkOrderTaskStatus;
  summary?: string;
  evidence?: string;
  updatedAt?: string;
}

export interface WorkOrderScope {
  deliveryKind?: WorkOrderDeliveryKind;
  understanding?: string;
  goal?: string;
  inScope?: string;
  outOfScope?: string;
  deliverables?: string[];
  acceptance?: string[];
  openQuestions?: string[];
}

export interface WorkOrderOutputItem {
  type: 'requirement' | 'prd' | 'page' | 'requirement_flow';
  requirementId?: string;
  id: string;
  code?: string;
  title?: string;
  updatedAt: string;
}

export interface WorkOrderPipeline {
  deliveryKind: WorkOrderDeliveryKind;
  deliveryReport?: WorkOrderDeliveryReport;
  pageBaseline?: { requirementId: string; pages: Array<{ pageId: string; label: string; lastConfirmedVersion: number }> };
  acceptanceReceipt?: AcceptanceReceiptItem[];
  lane: WorkOrderLane;
  phase: WorkOrderPhase;
  scopeConfirmed: boolean;
  deliveryAuthorized: boolean;
  scope: WorkOrderScope;
  tasks: WorkOrderBaselineTask[];
  outputs: WorkOrderOutputItem[];
}

export const DEFAULT_BASELINE_TASK_DEFS: Array<{
  id: WorkOrderTaskId;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
}> = [
  {
    id: 'clarify',
    name: '目标与范围澄清',
    phase: 'discovery',
    deliverable: '已确认目标、业务边界、交付物与验收标准'
  },
  {
    id: 'requirements',
    name: '需求梳理与页面矩阵',
    phase: 'discovery',
    deliverable: '需求清单、关联页面矩阵、优先级与未决问题'
  },
  {
    id: 'business',
    name: '业务方案、字段与状态规则',
    phase: 'discovery',
    deliverable: '角色、流程、字段约束、状态流转与异常规则'
  },
  {
    id: 'prototype',
    name: '原型页面设计与交互实现',
    phase: 'delivery',
    deliverable: '高保真可交互原型页、全状态真实演示数据与跨页联动'
  },
  {
    id: 'prd',
    name: '需求级唯一 PRD 同步编写',
    phase: 'delivery',
    deliverable: '与原型页面 1:1 对应的需求级唯一 PRD 文档'
  },
  {
    id: 'verify',
    name: '跨端一致性与交付自检',
    phase: 'delivery',
    deliverable: '跨端一致性核对、4D 画布打点清零与交付自检证据'
  }
];

export const QUICK_FIX_TASK_DEFS: Array<{
  id: WorkOrderTaskId;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
}> = [
  {
    id: 'apply_fix',
    name: '应用改动与样式/文案修补',
    phase: 'delivery',
    deliverable: '完成目标页面/文案/样式的快速修补并同步草稿'
  },
  {
    id: 'self_check',
    name: '自检提交验收',
    phase: 'delivery',
    deliverable: '核对修补效果无回归并提交负责人快速验收'
  }
];

export const PROJECT_TIDY_TASK_DEFS: Array<{
  id: WorkOrderTaskId;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
}> = [
  {
    id: 'tidy_audit',
    name: '盘点现状与冲突',
    phase: 'discovery',
    deliverable: '梳理品牌定位、现行页面目录与重复状态清单'
  },
  {
    id: 'tidy_calibrate',
    name: '校准资料与流转关系',
    phase: 'delivery',
    deliverable: '更新项目简介、合并冗余页面并补齐页面流转泳道与外部入口'
  },
  {
    id: 'tidy_report',
    name: '输出项目整理核查报告',
    phase: 'delivery',
    deliverable: '汇总变更清单、复用页面地图与跳转关系核查结果'
  }
];

function deliveryDefinitions(kind: WorkOrderDeliveryKind, lane: WorkOrderLane) {
  if (lane === 'quick_fix') return QUICK_FIX_TASK_DEFS;
  if (lane === 'project_tidy') return PROJECT_TIDY_TASK_DEFS;
  if (kind === 'product') return DEFAULT_BASELINE_TASK_DEFS;
  return [
    { id: 'clarify', name: '确认交付范围', phase: 'discovery' as const, deliverable: '目标、交付物和验收标准' },
    { id: 'report', name: WORK_ORDER_DELIVERY_LABELS[kind], phase: 'delivery' as const,
      deliverable: kind === 'research' ? '证据、反例或局限、继续／暂缓／停止的判断' : '交付正文和可核对的证据' },
  ];
}

export function selectDeliveryKind(pipeline: WorkOrderPipeline, kind: unknown) {
  if (kind === undefined || kind === pipeline.deliveryKind) return;
  if (typeof kind !== 'string' || !Object.hasOwn(WORK_ORDER_DELIVERY_LABELS, kind)) throw new CommandError('未知交付物类型', 400);
  if (pipeline.scopeConfirmed || pipeline.lane === 'quick_fix' || pipeline.lane === 'project_tidy') throw new CommandError('当前工单已锁定交付范围');
  pipeline.deliveryKind = kind as WorkOrderDeliveryKind;
  pipeline.tasks = deliveryDefinitions(pipeline.deliveryKind, pipeline.lane).map(def => ({ ...def, status: 'pending' }));
}

export function standaloneGuidance(pipeline: WorkOrderPipeline) {
  return `与负责人确认${WORK_ORDER_DELIVERY_LABELS[pipeline.deliveryKind]}的范围和验收标准。关联需求和页面仅供查阅。在 submit_work_order 的 deliveryReport 中填写 content 正文、evidence 证据${pipeline.deliveryKind === 'research' ? '、counterEvidence 反例或证据局限，以及 decision（continue、pause 或 stop）；暂缓时可用 reopenCondition 记录何种证据值得重开' : ''}，提交后由负责人核对本次报告。`;
}

export function normalizeWorkOrderLane(workflowType?: string | null): WorkOrderLane {
  const wf = String(workflowType ?? '').trim().toLowerCase();
  if (wf === 'quick_fix' || wf === 'quickfix' || wf === 'hotfix') return 'quick_fix';
  if (wf === 'project_tidy' || wf === 'project-tidy' || wf === 'tidy') return 'project_tidy';
  if (wf === 'iteration' || wf === 'rework') return 'iteration';
  if (wf === 'research') return 'research';
  if (wf === 'refine' || wf === 'review' || wf === 'materials') return 'refine';
  return 'product';
}

export function buildDefaultPipeline(
  status: WorkOrderStatus,
  workflowType?: string | null,
  rawJson?: string | null
): WorkOrderPipeline {
  const lane = normalizeWorkOrderLane(workflowType);
  if (rawJson && typeof rawJson === 'string' && rawJson.trim() && rawJson.trim() !== '{}') {
    try {
      const parsed = JSON.parse(rawJson) as Partial<WorkOrderPipeline>;
      if (parsed && Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
        const effectiveLane: WorkOrderLane =
          parsed.lane &&
          ['product', 'iteration', 'research', 'refine', 'quick_fix', 'project_tidy'].includes(
            parsed.lane
          )
            ? parsed.lane
            : lane;
        const deliveryKind = parsed.deliveryKind && Object.hasOwn(WORK_ORDER_DELIVERY_LABELS, parsed.deliveryKind) ? parsed.deliveryKind : 'product';
        const activeDefs = deliveryDefinitions(deliveryKind, effectiveLane);
        const tasks: WorkOrderBaselineTask[] = activeDefs.map(def => {
          const match = parsed.tasks?.find(t => t.id === def.id);
          const taskStatus: WorkOrderTaskStatus =
            match?.status === 'completed' || match?.status === 'working' || match?.status === 'pending'
              ? match.status
              : 'pending';
          return {
            id: def.id,
            name: match?.name || def.name,
            phase: def.phase,
            deliverable: match?.deliverable || def.deliverable,
            status: taskStatus,
            ...(match?.summary ? { summary: match.summary } : {}),
            ...(match?.evidence ? { evidence: match.evidence } : {}),
            ...(match?.updatedAt ? { updatedAt: match.updatedAt } : {})
          };
        });
        const allDone = tasks.every(t => t.status === 'completed');
        const scopeConfirmed = Boolean(effectiveLane === 'quick_fix' || parsed.scopeConfirmed);
        const deliveryAuthorized = Boolean(
          effectiveLane === 'quick_fix' || parsed.deliveryAuthorized || scopeConfirmed
        );
        let phase: WorkOrderPhase =
          parsed.phase === 'discovery' || parsed.phase === 'delivery' || parsed.phase === 'review'
            ? parsed.phase
            : allDone
              ? 'review'
              : scopeConfirmed
                ? 'delivery'
                : 'discovery';
        if (effectiveLane === 'quick_fix' && phase === 'discovery') {
          phase = 'delivery';
        }
        if (['submitted', 'awaiting_review', 'accepted', 'resolved', 'closed'].includes(status)) {
          phase = 'review';
        }
        return {
          deliveryKind,
          ...(parsed.deliveryReport ? { deliveryReport: parsed.deliveryReport } : {}),
          pageBaseline: parsed.pageBaseline,
          lane: effectiveLane,
          phase,
          scopeConfirmed,
          deliveryAuthorized,
          scope: parsed.scope && typeof parsed.scope === 'object' ? parsed.scope : {},
          tasks,
          ...(Array.isArray(parsed.acceptanceReceipt) ? { acceptanceReceipt: parsed.acceptanceReceipt } : {}),
          outputs: Array.isArray(parsed.outputs) ? parsed.outputs : []
        };
      }
    } catch {
      // Fallback to inferred default below
    }
  }

  const isCompletedStatus = ['submitted', 'awaiting_review', 'accepted', 'resolved', 'closed'].includes(
    status
  );
  const isRework = status === 'rework';
  const isInProgress = status === 'in_progress';
  const isQuickFix = lane === 'quick_fix';

  if (isQuickFix) {
    const phase: WorkOrderPhase = isCompletedStatus ? 'review' : 'delivery';
    const tasks: WorkOrderBaselineTask[] = QUICK_FIX_TASK_DEFS.map(def => {
      let taskStatus: WorkOrderTaskStatus = 'pending';
      if (isCompletedStatus) {
        taskStatus = 'completed';
      } else if ((isRework || isInProgress) && def.id === 'apply_fix') {
        taskStatus = 'working';
      }
      return {
        id: def.id,
        name: def.name,
        phase: def.phase,
        deliverable: def.deliverable,
        status: taskStatus
      };
    });
    return {
      deliveryKind: 'product',
      lane: 'quick_fix',
      phase,
      scopeConfirmed: true,
      deliveryAuthorized: true,
      scope: {},
      tasks,
      outputs: []
    };
  }

  let phase: WorkOrderPhase = 'discovery';
  let scopeConfirmed = false;
  let deliveryAuthorized = false;

  if (isCompletedStatus) {
    phase = 'review';
    scopeConfirmed = true;
    deliveryAuthorized = true;
  } else if (isRework) {
    phase = 'delivery';
    scopeConfirmed = true;
    deliveryAuthorized = true;
  } else if (isInProgress) {
    phase = 'discovery';
  }

  const isProjectTidy = lane === 'project_tidy';
  const defaultDefs = isProjectTidy ? PROJECT_TIDY_TASK_DEFS : DEFAULT_BASELINE_TASK_DEFS;
  const firstDiscoveryId = isProjectTidy ? 'tidy_audit' : 'clarify';
  const firstDeliveryId = isProjectTidy ? 'tidy_calibrate' : 'prototype';

  const tasks: WorkOrderBaselineTask[] = defaultDefs.map(def => {
    let taskStatus: WorkOrderTaskStatus = 'pending';
    if (isCompletedStatus) {
      taskStatus = 'completed';
    } else if (isRework) {
      if (def.phase === 'discovery') {
        taskStatus = 'completed';
      } else if (def.id === firstDeliveryId) {
        taskStatus = 'working';
      } else {
        taskStatus = 'pending';
      }
    } else if (isInProgress) {
      if (def.id === firstDiscoveryId) {
        taskStatus = 'working';
      }
    }
    return {
      id: def.id,
      name: def.name,
      phase: def.phase,
      deliverable: def.deliverable,
      status: taskStatus
    };
  });

  return {
    deliveryKind: 'product',
    lane,
    phase,
    scopeConfirmed,
    deliveryAuthorized,
    scope: {},
    tasks,
    outputs: []
  };
}

export function syncPipelinePhase(
  pipeline: WorkOrderPipeline,
  status: WorkOrderStatus
): WorkOrderPipeline {
  const discoveryTasks = pipeline.tasks.filter(t => t.phase === 'discovery');
  const discoveryDone =
    pipeline.lane === 'quick_fix' ||
    (discoveryTasks.length > 0 && discoveryTasks.every(t => t.status === 'completed'));
  const allDone = pipeline.tasks.length > 0 && pipeline.tasks.every(t => t.status === 'completed');

  if (['accepted', 'resolved', 'closed', 'submitted', 'awaiting_review'].includes(status)) {
    pipeline.scopeConfirmed = true;
    pipeline.deliveryAuthorized = true;
    pipeline.phase = 'review';
    if (['accepted', 'resolved'].includes(status)) {
      pipeline.tasks = pipeline.tasks.map(t => ({ ...t, status: 'completed' }));
    }
    return pipeline;
  }

  if (status === 'rework') {
    pipeline.scopeConfirmed = true;
    pipeline.deliveryAuthorized = true;
    pipeline.phase = 'delivery';
    return pipeline;
  }

  const isAuthorized = Boolean(pipeline.scopeConfirmed || pipeline.deliveryAuthorized);
  if (allDone && isAuthorized) {
    pipeline.scopeConfirmed = true;
    pipeline.deliveryAuthorized = true;
    pipeline.phase = 'review';
  } else if (isAuthorized) {
    pipeline.scopeConfirmed = true;
    pipeline.deliveryAuthorized = true;
    pipeline.phase = 'delivery';
  } else {
    pipeline.phase = 'discovery';
  }

  return pipeline;
}

export function describePipelineProgress(
  pipeline: WorkOrderPipeline,
  status: WorkOrderStatus
): {
  currentPhaseId: WorkOrderPhase;
  currentPhaseLabel: string;
  currentTask: WorkOrderBaselineTask | null;
  currentTaskName: string;
  nextActionLabel: string;
  doneCount: number;
  totalCount: number;
} {
  const doneCount = pipeline.tasks.filter(t => t.status === 'completed').length;
  const totalCount = pipeline.tasks.length;
  const workingTask = pipeline.tasks.find(t => t.status === 'working') ?? null;
  const pendingTask = pipeline.tasks.find(t => t.status === 'pending') ?? null;
  const currentTask = workingTask ?? pendingTask;

  const phaseLabels: Record<WorkOrderPhase, string> = {
    discovery: '① 明确目标',
    delivery: '② 制作完善',
    review: '③ 确认交付'
  };

  let nextActionLabel = '推进当前基线任务';
  if (status === 'accepted' || status === 'resolved' || status === 'closed') {
    nextActionLabel = '已验收归档';
  } else if (status === 'awaiting_review' || status === 'submitted') {
    nextActionLabel = '待负责人核验原型与唯一 PRD 并点击「验收通过」';
  } else if (status === 'rework') {
    nextActionLabel = '按 4D 画布打点批注与返工意见修订原型页并同步 PRD';
  } else if (pipeline.phase === 'discovery' && !pipeline.scopeConfirmed) {
    nextActionLabel = '与负责人澄清目标范围、页面矩阵与业务规则，确认范围后进入制作';
  } else if (pipeline.phase === 'delivery') {
    nextActionLabel = currentTask
      ? `执行「${currentTask.name}」并同步草稿到工作台`
      : '完成原型与唯一 PRD 制作后提交验收';
  } else {
    nextActionLabel = '全部基线任务已完成，调用 submit_work_order 提交负责人验收';
  }

  return {
    currentPhaseId: pipeline.phase,
    currentPhaseLabel: phaseLabels[pipeline.phase] ?? '① 明确目标',
    currentTask,
    currentTaskName: currentTask ? currentTask.name : '全部基线任务已完成',
    nextActionLabel,
    doneCount,
    totalCount
  };
}

export interface WorkOrderRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  page_id: string | null;
  title: string;
  goal: string;
  workflow_type: string;
  task_stage?: import('@persim/shared').TaskRuleScene | null;
  brief: string;
  description: string;
  status: WorkOrderStatus;
  priority: 'p0' | 'p1' | 'p2';
  assignee: string;
  created_by: string;
  pipeline_json?: string;
  linked_requirement_ids_json?: string;
  linked_page_ids_json?: string;
  model_persona?: string;
  risk_flags_json?: string;
  rework_count?: number;
  circuit_breaker_resolution?: string;
  style_probe_mode?: number;
  selected_style_entry?: string;
  submission_json?: string | null;
  human_delivery_json?: string;
  sibling_checks_json?: string;
  created_at: string;
  updated_at: string;
  open_annotation_count?: number;
}

export function scopePageBaseline(db: DatabaseSync, projectId: string, requirementId: string) {
  const pages = db.prepare(`SELECT id AS pageId, code AS label, confirmed_version AS lastConfirmedVersion
    FROM pages WHERE project_id=? AND requirement_id=? AND deleted_at IS NULL ORDER BY id`)
    .all(projectId, requirementId) as Array<{ pageId: string; label: string; lastConfirmedVersion: number }>;
  return { requirementId, pages };
}

export function ensureWorkOrderPipeline(
  db: DatabaseSync,
  row: WorkOrderRow
): WorkOrderPipeline {
  const built = syncPipelinePhase(
    buildDefaultPipeline(row.status, row.workflow_type, row.pipeline_json),
    row.status
  );
  // Capture before the scope decision is persisted (both the REST and product command use this helper).
  if (built.deliveryKind === 'product' && row.requirement_id && (!built.scopeConfirmed || built.pageBaseline?.requirementId !== row.requirement_id)) {
    built.pageBaseline = scopePageBaseline(db, row.project_id, row.requirement_id);
  }
  const serialized = JSON.stringify(built);
  if (!row.pipeline_json || row.pipeline_json === '{}' || row.pipeline_json.trim() === '') {
    try {
      db.prepare('UPDATE work_orders SET pipeline_json = ? WHERE id = ?').run(serialized, row.id);
      row.pipeline_json = serialized;
    } catch {
      // ignore if read-only or column missing
    }
  }
  return built;
}

export function assertOutputProject(db: DatabaseSync, projectId: string, output: WorkOrderOutputItem) {
  if (output?.type === 'requirement_flow') {
    if (db.prepare(`SELECT 1 FROM requirement_flows f JOIN requirements r ON r.id=f.requirement_id AND r.project_id=f.project_id
      WHERE f.project_id=? AND f.id=? AND r.deleted_at IS NULL`).get(projectId, output.id)) return;
    throw new CommandError('画板不存在或不属于本项目', 400);
  }
  const table = output?.type === 'page' ? 'pages' : ['prd', 'requirement'].includes(output?.type) ? 'requirements' : null;
  if (!table || typeof output.id !== 'string' ||
      !db.prepare(`SELECT 1 FROM ${table} WHERE project_id=? AND id=? AND deleted_at IS NULL`).get(projectId, output.id)) {
    throw new CommandError('工单产出不存在或不属于本项目', 400);
  }
}

export function recordWorkOrderOutput(
  db: DatabaseSync,
  workOrderId: string,
  output: WorkOrderOutputItem
): void {
  const row = db
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(workOrderId) as unknown as WorkOrderRow | undefined;
  if (!row) throw new CommandError('工单不存在', 404);
  assertOutputProject(db, row.project_id, output);
  const pipeline = ensureWorkOrderPipeline(db, row);
  if (pipeline.deliveryKind !== 'product') throw new CommandError('此工单的交付物是报告，关联需求和页面仅供查阅');
  const existingIdx = pipeline.outputs.findIndex(
    o => o.type === output.type && o.id === output.id
  );
  if (existingIdx >= 0) {
    pipeline.outputs[existingIdx] = { ...pipeline.outputs[existingIdx], ...output };
  } else {
    pipeline.outputs.push(output);
  }
  db.prepare('UPDATE work_orders SET pipeline_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(pipeline),
    nowIso(),
    row.id
  );
}

export interface AnnotationAnchorRow {
  requirement_id?: string | null;
  id: string;
  project_id: string;
  page_id: string | null;
  work_order_id: string | null;
  milestone_id: string | null;
  target_type: string;
  category: string;
  x_pct: number;
  y_pct: number;
  css_selector: string;
  element_tag: string;
  entry_name: string;
  viewport: string;
  anchor_text: string;
  content: string;
  status: 'open' | 'resolved' | 'dismissed';
  author_name: string;
  author_role: string;
  created_at: string;
  updated_at: string;
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.map(x => String(x ?? '').trim()).filter(Boolean)));
  } catch {
    return [];
  }
}

/** Check a whole list at once. Keep historical receipts for purged entities, but never return a
 * stored title or reference when its surviving target belongs to another project. */
export function foreignWorkOrderReferences(db: DatabaseSync, projectId: string, rows: WorkOrderRow[]): Set<string> {
  const refs: Array<[string, string, string]> = [];
  for (const row of rows) {
    const requirements = parseJsonStringArray(row.linked_requirement_ids_json);
    const pages = parseJsonStringArray(row.linked_page_ids_json);
    if (row.requirement_id) requirements.push(row.requirement_id);
    if (row.page_id) pages.push(row.page_id);
    const pipeline = buildDefaultPipeline(row.status, row.workflow_type, row.pipeline_json);
    for (const output of pipeline.outputs) (output?.type === 'page' ? pages : requirements).push(output?.id);
    for (const item of pipeline.acceptanceReceipt ?? []) {
      (item?.entityType === 'page_html' ? pages : requirements).push(item?.entityId);
    }
    for (const id of requirements) refs.push([row.id, 'requirement', id]);
    for (const id of pages) refs.push([row.id, 'page', id]);
  }
  if (!refs.length) return new Set();
  const mismatches = db.prepare(`WITH refs AS (
      SELECT value->>0 AS wo, value->>1 AS kind, value->>2 AS target FROM json_each(?)
    )
    SELECT wo FROM refs JOIN pages p ON kind='page' AND p.id=target WHERE p.project_id!=?
    UNION SELECT wo FROM refs JOIN requirements r ON kind='requirement' AND r.id=target WHERE r.project_id!=?`)
    .all(JSON.stringify(refs), projectId, projectId);
  return new Set(mismatches.map(row => String(row.wo)));
}

export function mapWorkOrderRow(row: WorkOrderRow) {
  const pipeline = syncPipelinePhase(
    buildDefaultPipeline(row.status, row.workflow_type, row.pipeline_json),
    row.status
  );
  delete pipeline.pageBaseline;
  const progress = describePipelineProgress(pipeline, row.status);
  let humanDeliveryCard: HumanDeliveryCard | null = null;
  if (row.human_delivery_json) {
    try {
      humanDeliveryCard = JSON.parse(row.human_delivery_json) as HumanDeliveryCard;
    } catch {
      humanDeliveryCard = null;
    }
  }
  const reworkCount = Number(row.rework_count ?? 0);
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    pageId: row.page_id,
    linkedRequirementIds: parseJsonStringArray(row.linked_requirement_ids_json),
    linkedPageIds: parseJsonStringArray(row.linked_page_ids_json),
    title: row.title,
    goal: row.goal,
    workflowType: row.workflow_type,
    ruleScene: row.task_stage ?? null,
    brief: row.brief,
    description: row.description,
    status: row.status,
    ...availableActions(row.status, pipeline),
    priority: row.priority,
    assignee: row.assignee,
    createdBy: row.created_by,
    modelPersona: (row.model_persona || 'auto') as ModelPersonaDialect,
    riskFlags: parseRiskFlagsJson(row.risk_flags_json),
    reworkCount,
    circuitBreakerTriggered:
      reworkCount >= 2 &&
      row.status !== 'accepted' &&
      row.status !== 'closed' &&
      !row.circuit_breaker_resolution,
    circuitBreakerResolution: row.circuit_breaker_resolution || '',
    styleProbeMode: Boolean(row.style_probe_mode),
    selectedStyleEntry: row.selected_style_entry || '',
    humanDeliveryCard,
    pipeline,
    progress,
    openAnnotationCount: Number(row.open_annotation_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// Archived briefs may contain verbatim PRD anchors from an earlier conversion or return.
export function mapOrderForReader(row: WorkOrderRow, access: { canViewPrd?: boolean }) {
  const item = mapWorkOrderRow(row);
  return access.canViewPrd === false ? { ...item, brief: '' } : item;
}

export function formatAnnotationsChecklist(
  annotations: AnnotationAnchorRow[],
  options: { heading: string; note?: string; timestamp: string }
): string {
  const lines: string[] = [];
  lines.push(`### ${options.heading}（${options.timestamp}）`);
  if (options.note && options.note.trim()) {
    lines.push(`> 补充说明：${options.note.trim()}`);
  }
  if (annotations.length === 0) {
    lines.push('- （当前无未解决的关联批注，请按上方说明处理）');
  } else {
    annotations.forEach((ann, idx) => {
      const coords = `(${Number(ann.x_pct).toFixed(1)}%, ${Number(ann.y_pct).toFixed(1)}%)`;
      const metaParts = [
        `分类: ${ann.category || 'general'}`,
        `CSS 选择器: ${ann.css_selector || '-'}`,
        `标签: ${ann.element_tag || '-'}`,
        `锚点文本: ${ann.anchor_text || '-'}`,
        `视口: ${ann.viewport || '-'}`,
        `坐标: ${coords}`
      ];
      if (ann.entry_name) {
        metaParts.push(`入口: ${ann.entry_name}`);
      }
      lines.push(`${idx + 1}. [ ] **[${ann.category || 'general'}]** ${ann.content}`);
      lines.push(`   - 4D 锚点元数据：${metaParts.join(' | ')}`);
      lines.push(`   - 提出人：${ann.author_name}（${ann.author_role}） | 批注 ID：\`${ann.id}\``);
    });
  }
  return lines.join('\n');
}

export const WORK_ORDER_SELECT = `
  SELECT
    wo.id, wo.project_id, wo.requirement_id, wo.page_id,
    wo.linked_requirement_ids_json, wo.linked_page_ids_json,
    wo.title, wo.goal,
    wo.workflow_type, wo.task_stage, wo.brief, wo.description, wo.status, wo.priority,
    wo.submission_json, wo.assignee, wo.created_by, wo.pipeline_json, wo.created_at, wo.updated_at,
    wo.model_persona, wo.risk_flags_json, wo.rework_count, wo.circuit_breaker_resolution,
    wo.style_probe_mode, wo.selected_style_entry, wo.human_delivery_json,
    (SELECT COUNT(*) FROM annotations a WHERE a.work_order_id = wo.id AND a.status = 'open') AS open_annotation_count
  FROM work_orders wo
`;

/**
 * v2.7.14: open annotations on an order block acceptance unless the PM explicitly accepts with
 * open issues. Returns the blocking error, or null.
 */
export function openAnnotationsBlockingAccept(
  db: DatabaseSync,
  wo: Pick<WorkOrderRow, 'id' | 'title'>,
  acceptWithOpenAnnotations: boolean | undefined
): string | null {
  if (acceptWithOpenAnnotations === true) return null;
  const rows = db
    .prepare("SELECT category, COUNT(*) AS c FROM annotations WHERE work_order_id = ? AND status = 'open' GROUP BY category")
    .all(wo.id) as Array<{ category: string | null; c: number }>;
  const total = rows.reduce((sum, r) => sum + Number(r.c), 0);
  if (total === 0) return null;
  const bugs = rows.filter(r => r.category === 'bug').reduce((sum, r) => sum + Number(r.c), 0);
  return `「${wo.title}」还有 ${total} 条未处理批注${bugs ? `（其中 Bug ${bugs} 条）` : ''}，请先处理或选择「带遗留验收」`;
}

export function acceptanceScope(db: DatabaseSync, wo: WorkOrderRow) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  if (pipeline.deliveryKind !== 'product') return {
    targets: [], deliveryKind: pipeline.deliveryKind, deliveryReport: pipeline.deliveryReport,
    goal: wo.goal, scope: pipeline.scope,
    revision: sha256(JSON.stringify([wo.id, wo.title, wo.goal, pipeline.scope, wo.requirement_id, wo.page_id,
      wo.linked_requirement_ids_json, wo.linked_page_ids_json, pipeline.deliveryKind, pipeline.deliveryReport, wo.submission_json])),
  };
  const pages = new Set<string>(wo.page_id ? [wo.page_id] : []);
  const prds = new Set<string>();
  for (const output of pipeline.outputs) {
    if (output.type === 'page') pages.add(output.id);
    else if (output.type === 'requirement' || output.type === 'prd') prds.add(output.id);
  }
  // A requirement attached to a page order supplies context. An order targeting
  // only a requirement can deliver that PRD, never all of its children's drafts.
  if (!pages.size && !prds.size && wo.requirement_id) prds.add(wo.requirement_id);
  const targets = [];
  for (const type of ['requirement_prd', 'page_html'] as const) {
    const table = type === 'page_html' ? 'pages' : 'requirements';
    const lookup = db.prepare(`SELECT e.id, e.code, e.title, e.confirmed_version AS version,
        ${type === 'page_html' ? 'e.requirement_id' : 'e.id'} AS requirementId FROM ${table} e WHERE e.project_id=? AND e.id=? AND e.deleted_at IS NULL`);
    for (const id of type === 'page_html' ? pages : prds) {
      const item = lookup.get(wo.project_id, id) as
        | {
            id: string;
            code: string;
            title: string;
            version: number;
            requirementId: string;
          }
        | undefined;
      if (!item || (wo.requirement_id && item.requirementId !== wo.requirement_id))
        throw Object.assign(new Error('工单交付对象已变更，请重新核对范围'), { statusCode: 409 });
      targets.push({
        type, ...item,
        ...previewMilestone(db, type, id, item.version, resolveAssetsRootDir(db.location())),
        whenUnconfirmed: { action: 'keep' as const, resultVersion: item.version, actionLabel: '保持版本' }
      });
    }
  }
  return { targets, revision: sha256(JSON.stringify(targets)) };
}
