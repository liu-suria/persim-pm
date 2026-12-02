import { CommandError } from '../../utils/command.js';
import { recordDecisionProgress } from './decision-progress.js';
import { assertNoPendingDecision, pendingDecisionTaskIds } from './owner-decisions.js';
import type { DatabaseSync } from 'node:sqlite';
import {
  STEP_OUTCOMES,
  type AgentPreference,
  type DelegationChoices,
  type StepAgentStats,
  type StepAttempt,
  type StepDelegation,
  type StepOutcome,
  type WorkOrderExecutionView,
  type WorkOrderStepInstruction,
} from '@persim/shared';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { workOrderRequirementIds, workOrderInScope, type AgentContentScope } from '../auth/content-scope.js';
import { declaredBrief } from './brief/brief-versions.js';
import { describePipelineProgress, type WorkOrderBaselineTask, ensureWorkOrderPipeline, foreignWorkOrderReferences, type WorkOrderPipeline, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { isFinalWorkOrderStatus, REVIEWABLE_WORK_ORDER_STATUSES } from '../work-order-model/status-machine.js';

export interface ExecutionActor {
  key: string;
  actor: string;
  source: string;
  human: boolean;
}
type AttemptRow = {
  id: string;
  work_order_id: string;
  task_id: string;
  work_type: string;
  state: StepAttempt['state'];
  identity_key: string;
  agent: string;
  record: string;
  visibility: string;
};
type Command = Record<string, unknown>;
const workType = (pipeline: WorkOrderPipeline, task: string) => [pipeline.lane, pipeline.deliveryKind, task].join('/');
function value(v: unknown, max: number, required = false) {
  if (v != null && typeof v !== 'string') throw new CommandError('请填写文字', 400);
  const text = typeof v === 'string' ? v.trim() : '';
  if (text.length > max || (required && !text)) throw new CommandError('必填内容缺失或超出长度限制', 400);
  return text;
}
export function effectiveDelegation(db: DatabaseSync, id: string, task: string) {
  const rows = db.prepare(`SELECT task_id,agent,assigned_at AS assignedAt FROM work_order_delegations
    WHERE work_order_id=? AND task_id IN (?, '')`).all(id, task) as Array<{
    task_id: string; agent: string; assignedAt: string | null;
  }>;
  const override = rows.find(row => row.task_id === task && task !== '');
  if (override?.agent) return { agent: override.agent, assignedAt: override.assignedAt };
  const standard = rows.find(row => row.task_id === '');
  if (!standard?.agent) return undefined;
  // Clearing an override starts a new assignment to the default Agent.
  const assignedAt = [standard.assignedAt, override?.assignedAt].filter((at): at is string => !!at).sort().at(-1);
  return { agent: standard.agent, assignedAt: assignedAt ?? null };
}
function assignment(db: DatabaseSync, id: string, task: string) {
  return effectiveDelegation(db, id, task)?.agent ?? '';
}
function unavailable(db: DatabaseSync, project: string, type: string, name: string) {
  return Boolean(db
      .prepare(
        "SELECT 1 FROM step_agent_preferences WHERE project_id=? AND work_type=? AND agent=? AND preference='blocked'",
      )
      .get(project, type, name));
}
function requireAvailable(db: DatabaseSync, project: string, type: string, name: string) {
  if (unavailable(db,project,type,name))
    throw new CommandError('该 Agent 已设为此类工作的「不再委派」，可先恢复选择');
}
function setAssignment(db: DatabaseSync, id: string, task: string, name: string) {
  const stored = db.prepare('SELECT agent FROM work_order_delegations WHERE work_order_id=? AND task_id=?').get(id, task);
  if ((!stored && !name) || stored?.agent === name) return;
  const previous = effectiveDelegation(db, id, task);
  const nextName = name || (task ? assignment(db, id, '') : '');
  const assignedAt = previous?.agent === nextName ? previous.assignedAt : nowIso();
  db.prepare(`INSERT INTO work_order_delegations(work_order_id, task_id, agent, assigned_at) VALUES (?,?,?,?)
    ON CONFLICT(work_order_id,task_id) DO UPDATE SET agent=excluded.agent, assigned_at=excluded.assigned_at`)
    .run(id, task, name, assignedAt);
}
export function initialDelegation(
  db: DatabaseSync,
  id: string,
  project: string,
  pipe: WorkOrderPipeline,
  input?: StepDelegation,
) {
  if (input === undefined) return;
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    (input.steps && (typeof input.steps !== 'object' || Array.isArray(input.steps)))
  )
    throw new CommandError('无效的委派设置', 400);
  const standard = value(input.defaultAgent, 100);
  for (const key of Object.keys(input.steps ?? {}))
    if (!pipe.tasks.some((t) => t.id === key)) throw new CommandError('未知的委派步骤', 400);
  for (const task of pipe.tasks) {
    const name = value(input.steps?.[task.id], 100);
    requireAvailable(db, project, workType(pipe, task.id), name || standard);
    setAssignment(db, id, task.id, name);
  }
  setAssignment(db, id, '', standard);
}
function visible(row: AttemptRow, access: AgentContentScope) {
  const v = JSON.parse(row.visibility) as { requirements: string[]; prd: boolean; wide?: boolean };
  return (
    !(v.prd && access.canViewPrd === false) &&
    (!access.allowedRequirementIds ||
      (!v.wide && v.requirements.length > 0 && v.requirements.every((id) => access.allowedRequirementIds!.has(id))))
  );
}
function visibility(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope, versionId?: string, prior?: string) {
  const requirements = workOrderRequirementIds(db, wo);
  const ids = new Set(requirements ?? []);
  let wide = requirements === null;
  if (versionId) {
    const archived = db
      .prepare('SELECT requirement_ids FROM work_order_brief_versions WHERE id=? AND work_order_id=?')
      .get(versionId, wo.id);
    const refs = JSON.parse(String(archived?.requirement_ids || '[]')) as string[];
    wide ||= !refs.length;
    for (const id of refs) ids.add(id);
  }
  const previous = prior ? (JSON.parse(prior) as { requirements: string[]; prd: boolean; wide?: boolean }) : undefined;
  for (const id of previous?.requirements ?? []) ids.add(id);
  return JSON.stringify({
    requirements: [...ids],
    wide: wide || previous?.wide,
    prd: previous?.prd || access.canViewPrd !== false,
  });
}
function latestVersion(db: DatabaseSync, id: string) {
  return db
    .prepare('SELECT id,number FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1')
    .get(id) as { id: string; number: number } | undefined;
}
export interface ExecutionViewer {
  key: string;
  agent: string;
  explicitAgent: boolean;
}
export function executions(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope, viewer?: ExecutionViewer): WorkOrderExecutionView {
  const pipe = ensureWorkOrderPipeline(db, wo);
  const rows = db
    .prepare('SELECT * FROM work_order_step_attempts WHERE work_order_id=? ORDER BY ordinal DESC')
    .all(wo.id) as unknown as AttemptRow[];
  const latest = latestVersion(db, wo.id);
  const readableVersions = new Map<string,boolean>();
  function canReadVersion(id: string) {
    if (!readableVersions.has(id)) {
      try { declaredBrief(db,wo.id,id,access); readableVersions.set(id,true); }
      catch (err) {
        if (!(err instanceof CommandError && err.statusCode === 403)) throw err;
        readableVersions.set(id,false);
      }
    }
    return readableVersions.get(id)!;
  }
  const version = latest && canReadVersion(latest.id) ? latest : null;
  const openForProgress = !isFinalWorkOrderStatus(wo.status) && !REVIEWABLE_WORK_ORDER_STATUSES.has(wo.status);
  const waiting = new Set(openForProgress ? pendingDecisionTaskIds(db, wo.id) : []);
  const ownTasks = new Set<string>();
  const assignments = new Map<string, string>(pipe.tasks.map(task => [task.id, assignment(db, wo.id, task.id)]));
  const credentialNames = new Set(viewer ? rows.filter(row => row.identity_key === viewer.key && visible(row, access) &&
    (row.state === 'active' || assignments.get(row.task_id) === row.agent)).map(row => row.agent) : []);
  const labelMatches = viewer && (credentialNames.has(viewer.agent) || [...assignments.values()].includes(viewer.agent));
  const chosenName = viewer?.explicitAgent || labelMatches ? viewer?.agent :
    credentialNames.size === 1 ? [...credentialNames][0] : undefined;
  const needsName = !!viewer && !chosenName && credentialNames.size > 1;
  const tasks = pipe.tasks.map(task => {
    const history = rows.filter(row => row.task_id === task.id);
    const attempts: StepAttempt[] = history.filter(row => visible(row, access)).map(row => JSON.parse(row.record));
    const assignedAgent = assignments.get(task.id) ?? '';
    const hidden = history[0] && !visible(history[0], access);
    const last = hidden ? undefined : attempts[0];
    const nextAgent = assignedAgent || last?.agent || '';
    const basis = (last?.state === 'handed_off' && last.version?.id) || latest?.id;
    const holdsClaim = !!last && (!viewer || (history[0].identity_key === viewer.key &&
      (!chosenName || chosenName === last.agent)));
    const matchesAssignment = !viewer || chosenName === nextAgent;
    const instruction = waiting.has(task.id)
      ? {text:'这一步正在等答复。请在原对话或工作台回答同一个问题；接力时按 questionId 读取最新决定。'}
      : needsName && openForProgress && task.status !== 'completed' && !hidden
        ? {text: '此连接供多个 Agent 使用。请在 get_work_order_relay 的 agent 参数中填写本次受派名称，再读取执行指令。'}
      : nextStep(wo, pipe, task, nextAgent, last, attempts[0]?.id, history.length > 0,
          Boolean(hidden && history[0].state !== 'evaluated'), holdsClaim, basis, () => {
            if (basis && !canReadVersion(basis)) return '请负责人确认当前可见范围内的接单简报后继续。';
            if (!nextAgent) return '请在工作台为本步指定实际接手的 Agent。';
            if (unavailable(db,wo.project_id,workType(pipe,task.id),nextAgent)) return '该 Agent 已停派此类步骤，请负责人重新委派或恢复偏好。';
            if (!matchesAssignment) return '此步待 ' + JSON.stringify(nextAgent) + ' 认领。若你确实受派以此名称工作，用 get_work_order_relay 的 agent 参数明确本次接手名称。';
            return '';
          });
    if (viewer && !needsName && openForProgress && !waiting.has(task.id) && task.status !== 'completed' &&
        ((holdsClaim && last?.state === 'active') || instruction.command?.tool === 'execute_work_order_step')) {
      ownTasks.add(task.id);
    }
    return {id:task.id as string, name:task.name, assignedAgent, attempts, instruction, retired:false};
  });
  for (const row of rows) {
    if (pipe.tasks.some(task => task.id === row.task_id) || !visible(row, access)) continue;
    const attempt: StepAttempt = JSON.parse(row.record);
    let task = tasks.find(t => t.id === row.task_id);
    if (!task) {
      task = {id:row.task_id, name:attempt.taskName, assignedAgent:'', attempts:[], instruction:{text:'此步骤已撤下，可查看历史记录。'}, retired:true};
      tasks.push(task);
    }
    task.attempts.push(attempt);
  }
  const progress = describePipelineProgress(pipe,wo.status);
  const current = tasks.find(task => task.id === progress.currentTask?.id);
  const next = viewer && current && !ownTasks.has(current.id)
    ? tasks.find(task => ownTasks.has(task.id)) ?? current
    : current;
  return { defaultAgent: assignment(db, wo.id, ''), currentVersion: version, tasks,
    nextTaskId: next?.id ?? null, nextInstruction: next?.instruction ?? {text: progress.nextActionLabel} };
}

function nextStep(wo: WorkOrderRow, pipe: WorkOrderPipeline, task: WorkOrderBaselineTask, agent: string,
  last: StepAttempt | undefined, previousAttemptId:string | undefined, hasHistory: boolean, restricted: boolean, holdsClaim: boolean,
  briefVersionId: string | undefined, claimBlock:()=>string): WorkOrderStepInstruction {
  if (isFinalWorkOrderStatus(wo.status)) return {text:'工单已结束，可查看交付记录。'};
  if (REVIEWABLE_WORK_ORDER_STATUSES.has(wo.status)) return {text:'工单已提交，等待负责人验收。'};
  if (restricted) return {text:'此步骤由有权读取交接材料的执行人继续处理。'};
  if (task.status === 'completed') return {text:'此步骤已完成。'};
  if (task.phase === 'delivery' && !pipe.scopeConfirmed) return {text:'等待负责人确认交付范围后开始此步骤。'};
  const args = {workOrderId:wo.id, taskId:task.id};
  if (last?.state === 'active' && !holdsClaim) {
    return {text: JSON.stringify(last.agent) + ' 已认领此步骤。请等待交接，或继续本单中派给你的其他步骤。'};
  }
  if (last?.state === 'active') return {text:JSON.stringify(last.agent)+' 已认领 '+JSON.stringify(task.name)+'。持本次认领凭据的执行人继续工作，写入产物时携带 attemptId='+last.id+'。换人前请用 execute_work_order_step 的 handoff 动作登记已做、待做及证据。'};
  if (last?.state === 'delivered') return {text:'本步已交付，等待负责人按原条件判定。'};
  if (agent || hasHistory) {
    const reason = claimBlock();
    if (reason) return {text:reason};
    return {text:'本步派给 '+JSON.stringify(agent)+'。核对接手名称及材料后认领；离线执行由负责人在工作台登记。', command:{
      tool:'execute_work_order_step', args:{...args, action:'claim', agent,
        ...(previousAttemptId ? {previousAttemptId} : {}), ...(briefVersionId ? {briefVersionId} : {})}}};
  }
  return task.status === 'working'
    ? {text:'完成 '+JSON.stringify(task.name)+' 并核验交付后记录完成。', command:{tool:'advance_work_order_task',args:{...args,action:'complete_task'}}}
    : {text:'开始 '+JSON.stringify(task.name)+'。',command:{tool:'advance_work_order_task',args:{...args,action:'start_task'}}};

}
// A hidden current attempt cannot be replaced by an older visible attempt in the coordinator.
export function currentStepActivity(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope) {
  const heads = db.prepare(`SELECT a.* FROM work_order_step_attempts a WHERE a.work_order_id=? AND
    a.ordinal=(SELECT MAX(b.ordinal) FROM work_order_step_attempts b WHERE b.work_order_id=a.work_order_id AND b.task_id=a.task_id)`)
    .all(wo.id) as unknown as AttemptRow[];
  const byTask = new Map(heads.map(row => [row.task_id,row]));
  return ensureWorkOrderPipeline(db,wo).tasks.flatMap(step => {
    const head = byTask.get(step.id);
    if (step.status === 'completed' || (head && !visible(head,access))) return [];
    const attempt: StepAttempt | undefined = head && JSON.parse(head.record);
    const delegation = effectiveDelegation(db, wo.id, step.id);
    return [{step, attempt, assignedAgent: delegation?.agent ?? '', assignedAt: delegation?.assignedAt ?? null}];
  });
}

export function liveAttempts(db: DatabaseSync, id: string) {
  return db
    .prepare("SELECT * FROM work_order_step_attempts WHERE work_order_id=? AND state IN ('active','delivered')")
    .all(id) as unknown as AttemptRow[];
}
export function ensureStepsClosed(db: DatabaseSync, id: string, taskIds?: string[]) {
  if (liveAttempts(db, id).some((r) => !taskIds || taskIds.includes(r.task_id)))
    throw new CommandError('请先交接或完成人工判定，再变更正在执行的步骤');
}
function persist(db: DatabaseSync, record: StepAttempt, visibility: string) {
  db.prepare('UPDATE work_order_step_attempts SET state=?, record=?, visibility=? WHERE id=?').run(
    record.state,
    JSON.stringify(record),
    visibility,
    record.id,
  );
}
export function stepCommand(
  db: DatabaseSync,
  wo: WorkOrderRow,
  args: Command,
  actor: ExecutionActor,
  access: AgentContentScope,
) {
  const pipe = ensureWorkOrderPipeline(db, wo);
  const task = pipe.tasks.find((t) => t.id === args.taskId);
  if (!task) throw new CommandError('找不到工单步骤', 400);
  if (['claim','deliver','evaluate'].includes(String(args.action))) assertNoPendingDecision(db,wo.id,[task.id]);
  const type = workType(pipe, task.id);
  const action = args.action;
  const ts = nowIso();
  const previous = db
    .prepare('SELECT * FROM work_order_step_attempts WHERE work_order_id=? AND task_id=? ORDER BY ordinal DESC LIMIT 1')
    .get(wo.id, task.id) as unknown as AttemptRow | undefined;
  const last = previous ? (JSON.parse(previous.record) as StepAttempt) : undefined;
  const owned = previous?.identity_key === actor.key;
  const needsHuman = action === 'assign' || action === 'prefer' || action === 'evaluate';
  if (needsHuman && !actor.human) throw new CommandError('需要负责人在工作台确认', 403);
  const name = value(args.agent, 100);
  if (action === 'prefer') {
    if (!name || !['normal', 'preferred', 'blocked'].includes(String(args.preference)))
      throw new CommandError('选择无效', 400);
    db.prepare(
      'INSERT INTO step_agent_preferences VALUES (?,?,?,?) ON CONFLICT(project_id,work_type,agent) DO UPDATE SET preference=excluded.preference',
    ).run(wo.project_id, type, name, String(args.preference));
    return;
  }
  if (action !== 'evaluate' && (isFinalWorkOrderStatus(wo.status) || REVIEWABLE_WORK_ORDER_STATUSES.has(wo.status)))
    throw new CommandError('请先重开或退回工单，再变更步骤');
  const priorVisible = !previous || visible(previous, access);
  const independentRestart = last?.state === 'evaluated' && (action === 'claim' || action === 'assign');
  if (!priorVisible && !independentRestart) throw new CommandError('此步骤已有超出当前授权的执行记录', 403);
  if (action === 'assign') {
    ensureStepsClosed(db, wo.id, [task.id]);
    requireAvailable(db, wo.project_id, type, name || assignment(db, wo.id, ''));
    setAssignment(db, wo.id, task.id, name);
    return;
  }
  if (action === 'claim') {
    if (task.phase === 'delivery' && !pipe.scopeConfirmed) throw new CommandError('请先确认交付范围');
    if (last?.state === 'active' || last?.state === 'delivered')
      throw new CommandError('该步骤已有执行，请刷新后查看或接手');
    const visibleHead = priorVisible
      ? last
      : executions(db, wo, access).tasks.find((t) => t.id === task.id)?.attempts[0];
    if ((args.previousAttemptId ?? null) !== (visibleHead?.id ?? null))
      throw new CommandError('交接记录已变化，请刷新');
    const expected = assignment(db, wo.id, task.id);
    const agent = name || expected;
    if (!agent || (expected && expected !== agent))
      throw new CommandError('请使用已委派的 Agent 名称，或先由负责人调整委派');
    requireAvailable(db, wo.project_id, type, agent);
    const version =
      declaredBrief(
        db,
        wo.id,
        args.briefVersionId ??
          (last?.state === 'handed_off' ? last.version?.id : undefined) ??
          latestVersion(db, wo.id)?.id,
        access,
      ) ?? null;
    const basis =
      version &&
      JSON.parse(
        String(
          db
            .prepare('SELECT basis FROM work_order_brief_versions WHERE id=? AND work_order_id=?')
            .get(version.id, wo.id)?.basis,
        ),
      );
    const criteria = [...new Set<string>([task.deliverable, ...(basis?.['验收条件'] ?? pipe.scope.acceptance ?? [])])];
    const run: StepAttempt = {
      id: createId('attempt'),
      ordinal: (last?.ordinal ?? 0) + 1,
      taskId: task.id,
      taskName: task.name,
      agent,
      model: value(args.model, 100),
      actor: actor.actor,
      credential: actor.source.startsWith('mcp:') ? sha256(actor.key).slice(0, 16) : undefined,
      source: actor.source,
      state: 'active',
      version,
      criteria,
      assignedAt: effectiveDelegation(db,wo.id,task.id)?.assignedAt ?? null,
      startedAt: ts,
      summary: '',
      evidence: '',
      handedTo: '',
      predecessorId: priorVisible ? (last?.id ?? null) : null,
      outcome: null,
      condition: '',
      reasoning: '',
      reviewedBy: '',
      recordedBy: '',
      finishedAt: '',
    };
    db.prepare('INSERT INTO work_order_step_attempts VALUES (?,?,?,?,?,?,?,?,?,?)').run(
      run.id,
      wo.id,
      task.id,
      type,
      run.ordinal,
      run.state,
      agent,
      actor.key,
      visibility(db, wo, access, version?.id, last?.state === 'handed_off' ? previous?.visibility : undefined),
      JSON.stringify(run),
    );
    task.status = 'working';
  } else {
    if (!previous || !last || args.attemptId !== last.id) throw new CommandError('执行已变化，请刷新后选择当前尝试');
    if (action === 'evaluate') {
      if (last.state !== 'delivered') throw new CommandError('只能判定已提交的执行');
      const outcome = value(args.outcome, 32) as StepOutcome;
      if (!Object.hasOwn(STEP_OUTCOMES, outcome) || !last.criteria.includes(String(args.condition)))
        throw new CommandError('请选择本次执行依据中的具体条件及判定', 400);
      last.state = 'evaluated';
      last.outcome = outcome;
      last.condition = String(args.condition);
      last.reasoning = value(args.reasoning, 4000, true);
      last.reviewedBy = actor.actor;
      task.status = outcome === 'pass' ? 'completed' : 'pending';
    } else {
      if (last.state !== 'active' || (!owned && !actor.human))
        throw new CommandError('请由当前执行人提交，或由负责人记录交接', 409);
      last.summary = value(args.summary, 12000, true);
      last.evidence = value(args.evidence, 12000, true);
      last.recordedBy = actor.actor;
      if (action === 'handoff') {
        if (!name || name === last.agent) throw new CommandError('请选择其他接手 Agent', 400);
        requireAvailable(db, wo.project_id, type, name);
        last.handedTo = name;
        last.state = 'handed_off';
        setAssignment(db, wo.id, task.id, name);
        task.status = 'pending';
      } else if (action === 'deliver') {
        last.state = 'delivered';
        task.status = 'working';
      } else throw new CommandError('未知的执行操作', 400);
    }
    last.finishedAt = ts;
    persist(db, last, visibility(db, wo, access, last.version?.id, previous.visibility));
    if(action==='deliver') recordDecisionProgress(db,wo,access,{at:ts,taskId:task.id,kind:'delivery',actor:actor.actor,source:actor.source,
      attemptId:last.id,evidence:last.evidence});
  }
  task.updatedAt = ts;
  const status = ['open', 'rework'].includes(wo.status) ? 'in_progress' : wo.status;
  db.prepare('UPDATE work_orders SET pipeline_json=?,updated_at=?,status=? WHERE id=?').run(
    JSON.stringify(pipe),
    ts,
    status,
    wo.id,
  );
}

export function delegationChoices(
  db: DatabaseSync,
  project: string,
  pipe: WorkOrderPipeline,
  access: AgentContentScope,
): DelegationChoices {
  const orders = db
    .prepare('SELECT * FROM work_orders WHERE project_id=? ORDER BY updated_at DESC,id')
    .all(project) as unknown as WorkOrderRow[];
  const foreign = foreignWorkOrderReferences(db, project, orders);
  const eligible = new Map(
    orders.filter((o) => !foreign.has(o.id) && workOrderInScope(db, access, o)).map((o) => [o.id, o]),
  );
  const recent = new Set<string>();
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString();
  const attempts = db
    .prepare(
      `SELECT a.* FROM work_order_step_attempts a JOIN work_orders w ON w.id=a.work_order_id
    WHERE w.project_id=? ORDER BY w.updated_at DESC,a.work_order_id,a.task_id,a.ordinal`,
    )
    .all(project) as unknown as AttemptRow[];
  const rows = attempts.filter((r) => eligible.has(r.work_order_id));
  for (const row of db
    .prepare(
      `SELECT d.agent,d.work_order_id FROM work_order_delegations d JOIN work_orders w ON w.id=d.work_order_id
    WHERE w.project_id=? AND d.agent!='' ORDER BY w.updated_at DESC`,
    )
    .all(project))
    if (eligible.has(String(row.work_order_id))) recent.add(String(row.agent));
  const tasks = pipe.tasks.map((task) => {
    const type = workType(pipe, task.id);
    const byAgent = new Map<string, StepAgentStats>();
    function entry(name: string) {
      let stats = byAgent.get(name);
      if (!stats) {
        stats = {
          agent: name,
          preference: 'normal',
          firstPassed: 0,
          firstDecided: 0,
          counts: { pass: 0, omission: 0, missing_input: 0, scope_change: 0 },
          samples: [],
        };
        byAgent.set(name, stats);
      }
      return stats;
    }
    const decided = new Set<string>();
    for (const row of rows.filter((r) => r.work_type === type)) {
      const run: StepAttempt = JSON.parse(row.record);
      const key = JSON.stringify([row.work_order_id, row.task_id, run.agent]);
      const accountable = run.outcome === 'pass' || run.outcome === 'omission';
      const first = accountable && !decided.has(key);
      if (accountable) decided.add(key);
      if (!visible(row, access)) continue;
      const stat = entry(run.agent);
      recent.add(run.agent);
      if (!run.outcome || run.finishedAt < cutoff) continue;
      stat.counts[run.outcome]++;
      if (first) {
        stat.firstDecided++;
        if (run.outcome === 'pass') stat.firstPassed++;
      }
      stat.samples.push({
        orderId: row.work_order_id,
        title: eligible.get(row.work_order_id)!.title,
        attemptId: run.id,
        outcome: run.outcome,
        condition: run.condition,
        reasoning: run.reasoning,
      });
    }
    for (const pref of db
      .prepare('SELECT agent,preference FROM step_agent_preferences WHERE project_id=? AND work_type=?')
      .all(project, type)) {
      const name = String(pref.agent);
      if (!access.allowedRequirementIds || byAgent.has(name) || recent.has(name))
        entry(name).preference = pref.preference as AgentPreference;
    }
    return {
      id: task.id,
      name: task.name,
      agents: [...byAgent.values()].sort(
        (a, b) =>
          Number(b.preference === 'preferred') - Number(a.preference === 'preferred') || a.agent.localeCompare(b.agent),
      ),
    };
  });
  return { tasks, recent: [...recent].slice(0, 30) };
}

/** Legacy writers can continue until a step is delegated. Claimed MCP writes require the exact active attempt and authenticated credential. */
export function checkExecutionWrite(
  db: DatabaseSync,
  wo: WorkOrderRow,
  tool: string,
  args: Command,
  identity: ExecutionActor,
) {
  const pipe = ensureWorkOrderPipeline(db, wo);
  const taskId = tool === 'advance_work_order_task' ? String(args.taskId ?? '') : artifactTask(pipe, tool);
  assertNoPendingDecision(db,wo.id,[taskId]);
  const active = liveAttempts(db, wo.id).find((a) => a.task_id === taskId);
  if (
    !active &&
    !assignment(db, wo.id, taskId) &&
    !args.attemptId &&
    !db.prepare('SELECT 1 FROM work_order_step_attempts WHERE work_order_id=? AND task_id=? LIMIT 1').get(wo.id, taskId)
  )
    return;
  if (tool === 'advance_work_order_task')
    throw new CommandError('此步骤已委派，请用 execute_work_order_step 认领、交付或交接');
  if (!active || active.state !== 'active' || active.identity_key !== identity.key || active.id !== args.attemptId)
    throw new CommandError('此步骤需要当前执行人的有效 attemptId');
}

export function ensureReadyForSubmission(db: DatabaseSync, wo: WorkOrderRow) {
  assertNoPendingDecision(db,wo.id);
  ensureStepsClosed(db, wo.id);
  const pipe = ensureWorkOrderPipeline(db, wo);
  for (const task of pipe.tasks.filter((t) => t.phase === 'delivery')) {
    const row = db
      .prepare(
        'SELECT record FROM work_order_step_attempts WHERE work_order_id=? AND task_id=? ORDER BY ordinal DESC LIMIT 1',
      )
      .get(wo.id, task.id);
    if (
      (row || assignment(db, wo.id, task.id)) &&
      (!row || (JSON.parse(String(row.record)) as StepAttempt).outcome !== 'pass')
    )
      throw new CommandError('已委派的交付步骤须有负责人通过的执行记录 · ' + task.name);
  }
}

export function activeTargetRequiresAttempt(db: DatabaseSync, tool: string, args: Command) {
  const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
  const reqId = pageId
    ? String(db.prepare('SELECT requirement_id FROM pages WHERE id=?').get(pageId)?.requirement_id || '')
    : value(args.requirementId, 256);
  if (!reqId) return false;
  const targets = db
    .prepare(
      `SELECT w.*,a.task_id FROM work_orders w JOIN (
      SELECT work_order_id,task_id FROM work_order_step_attempts WHERE state IN ('active','delivered')
      UNION SELECT source_order_id,task_id FROM work_order_decisions WHERE blocking=1 AND answered_at=''
    ) a ON a.work_order_id=w.id WHERE (w.requirement_id=? OR w.page_id=? OR EXISTS
      (SELECT 1 FROM json_each(w.pipeline_json,'$.outputs') o WHERE json_extract(o.value,'$.id') IN (?,?)))`,
    )
    .all(reqId, pageId, reqId, pageId) as unknown as Array<WorkOrderRow & { task_id: string }>;
  return targets.some((wo) => {
    const pipe = ensureWorkOrderPipeline(db, wo);
    return (
      wo.task_id === artifactTask(pipe, tool) &&
      (!pageId || !wo.page_id || wo.page_id === pageId || pipe.outputs.some((o) => o.id === pageId))
    );
  });
}

function artifactTask(pipe: WorkOrderPipeline, tool: string) {
  if (pipe.lane === 'quick_fix') return 'apply_fix';
  if (pipe.lane === 'project_tidy') return 'tidy_calibrate';
  return ['save_prd_draft', 'create_or_update_requirement'].includes(tool) ? 'prd' : 'prototype';
}

export function recordStepWrite(
  db: DatabaseSync,
  wo: WorkOrderRow,
  attemptId: string,
  tool: string,
  resultText: string,
  args: Command,
  access: AgentContentScope,
) {
  const row = db
    .prepare("SELECT * FROM work_order_step_attempts WHERE work_order_id=? AND id=? AND state='active'")
    .get(wo.id, attemptId) as unknown as AttemptRow | undefined;
  if (!row || args.preview === true) return;
  const result = JSON.parse(resultText);
  const run = JSON.parse(row.record) as StepAttempt;
  const artifact = String(
    result.flow?.id ||
      result.page?.id ||
      result.requirement?.id ||
      result.requirementId ||
      result.pageId ||
      args.pageId ||
      args.requirementId ||
      '',
  );
  const revision = String(result.revision || result.contentHash || result.ruleRevision || '');
  const writes = run.writes ?? [];
  const fresh=!revision || !writes.some((w) => w.tool===tool && w.artifact===artifact && w.revision===revision);
  const at=nowIso();
  if (fresh) writes.push({tool,artifact,revision,at});
  run.writes = writes;
  persist(db, run, visibility(db, wo, access, run.version?.id, row.visibility));
  if (fresh) recordDecisionProgress(db,wo,access,{at,taskId:run.taskId,kind:'write',actor:run.actor,source:run.source,attemptId:run.id,
    evidence:[tool,artifact,revision].filter(Boolean).join(' · ')});
}
