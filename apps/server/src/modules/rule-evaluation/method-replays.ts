import { receiptBrief } from '../work-orders/brief/brief-versions.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ReplayAssessment, ReplayAssessmentItem, ReplayRun, ReplaySample, ReplaySampleSummary } from '@persim/shared';
import { renderBriefLayout, type BriefLayout } from '../work-orders/brief/brief-rule-sections.js';
import { assembleWorkOrderBrief, selectContextKnowledgeRules } from '../work-orders/brief/work-order-brief.js';
import { untrustedMaterial } from '../../utils/untrusted-material.js';
import { callBuiltinLlmText, freezeBuiltinTextInput, type FrozenTextInput } from '../builtin-ai/core.js';
import { listActiveLlmConfigs } from '../builtin-ai/model-config.js';
import { assertOrderAccess, orderAccess, readOrder } from '../work-order-model/order-access.js';
import { requestOrigin } from '../../utils/request-origin.js';
import { workbenchActor } from '../../utils/actor.js';
import { createId, nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { errorText } from '@persim/shared';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

const instructions = '根据冻结的工单资料完成一次离线交付。按验收条件输出实际成果。仅使用给出的信息，不访问实时工单、执行工具或更改项目。';
const summaryFields = 'id,family_id AS familyId,version,work_order_id AS workOrderId,title,created_at AS createdAt,created_by AS createdBy';
const replayTimeoutMs = 90_000;
const replayTemperature = 0;
const runFields = 'id,model,source,status,created_at AS createdAt,created_by AS createdBy,delivery,error,temperature';

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
function readText(value: unknown, limit: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) fail(400, '请填写有效的' + label);
  return value.trim();
}
type Params = { id: string; sampleId: string; runId: string };
type Body = Record<string, unknown>;
type Route = { Params: Params; Body: Body };

export function registerMethodReplayRoutes(app: FastifyInstance) {
  const db = app.db;
  db.exec(`CREATE TABLE IF NOT EXISTS method_replay_samples (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    work_order_id TEXT NOT NULL,title TEXT NOT NULL,brief TEXT NOT NULL,criteria TEXT NOT NULL,
    instructions TEXT NOT NULL, user_input TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL,
    family_id TEXT NOT NULL, version INTEGER NOT NULL,layout TEXT NOT NULL, messages TEXT NOT NULL, UNIQUE(family_id,version));
    CREATE INDEX IF NOT EXISTS idx_method_replay_project ON method_replay_samples(project_id,created_at);
    CREATE TABLE IF NOT EXISTS method_replay_runs (
    id TEXT PRIMARY KEY,sample_id TEXT NOT NULL REFERENCES method_replay_samples(id) ON DELETE CASCADE,
    request_id TEXT,source TEXT NOT NULL,model TEXT NOT NULL,status TEXT NOT NULL, delivery TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',created_by TEXT NOT NULL,created_at TEXT NOT NULL, UNIQUE(sample_id,request_id));
    CREATE TABLE IF NOT EXISTS method_replay_origins (
    sample_id TEXT PRIMARY KEY REFERENCES method_replay_samples(id) ON DELETE CASCADE,receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS method_replay_assessments (
    id INTEGER PRIMARY KEY,run_id TEXT NOT NULL REFERENCES method_replay_runs(id) ON DELETE CASCADE,
    reviewer TEXT NOT NULL,reviewed_at TEXT NOT NULL,items TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_method_replay_assessments ON method_replay_assessments(run_id,id);`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('method_replay_runs') WHERE name='temperature'").get()) {
    db.exec('ALTER TABLE method_replay_runs ADD COLUMN temperature REAL');
  }
  function expireStalledRuns() {
    const cutoff = new Date(Date.now() - replayTimeoutMs).toISOString();
    db.prepare(`UPDATE method_replay_runs SET status='failed',error='运行超时或服务中断，未收到完整交付'
      WHERE status='pending' AND source='configured' AND created_at<=?`).run(cutoff);
  }
  expireStalledRuns();
  const insertSample = db.prepare(`INSERT INTO method_replay_samples
    (id,project_id,work_order_id,title,brief,criteria,instructions,user_input,created_by,created_at,family_id,version,layout,messages)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const base = '/api/projects/:id/method-replays';

  function requireFullAccess(req: FastifyRequest<Route>) {
    const id = req.params.id;
    if (!db.prepare('SELECT id FROM projects WHERE id=? AND deleted_at IS NULL').get(id)) fail(404, PROJECT_NOT_FOUND);
    const access = orderAccess(db, req, id);
    if (access.allowedRequirementIds !== null || access.canViewPrd === false) {
      fail(403, '冻结的完整简报需要项目范围和文档读取权限');
    }
    return access;
  }
  function sample(req: FastifyRequest<Route>) {
    requireFullAccess(req);
    const params = req.params;
    return db.prepare(`SELECT ${summaryFields}, brief,criteria,instructions,user_input AS userInput,layout,messages
      FROM method_replay_samples WHERE project_id=? AND id=?`).get(params.id, params.sampleId) as unknown as
      (ReplaySampleSummary & { brief: string; criteria: string; instructions: string; userInput: string; layout: string; messages: string }) | undefined ?? fail(404, '项目中没有该样例');
  }

  app.get<Route>(base, req => {
    requireFullAccess(req);
    return { canManage: !req.workbenchRole || req.workbenchRole === 'admin' || req.workbenchRole === 'pm', samples: db.prepare(`SELECT ${summaryFields} FROM method_replay_samples WHERE project_id=? ORDER BY created_at DESC,id`).all(req.params.id),
      models: listActiveLlmConfigs(app, req.params.id).map(({ integrationId, model }) => ({ integrationId, model })) };
  });
  function receiptRows(project: string, orderId: string) {
    return db.prepare(`SELECT e.id,e.kind,e.actor,e.at,e.note,e.sample_id AS sampleId,s.id AS submissionId,
      s.version_id AS versionId,s.version_number AS versionNumber,length(s.delivery)>0 AS hasDelivery
      FROM work_order_replay_receipts e JOIN work_orders w ON w.id=e.work_order_id
      LEFT JOIN work_order_replay_receipts s ON s.id=e.submission_id AND s.work_order_id=w.id AND s.kind='submit'
      WHERE w.project_id=? AND w.id=? ORDER BY e.rowid DESC`).all(project,orderId);
  }
  app.get<Route & {Querystring:{workOrderId:string}}>(base + '/receipts', req => {
    const access = requireFullAccess(req);
    const wo = readOrder(db,readText(req.query.workOrderId,200,'工单 ID'));
    if (wo.project_id !== req.params.id) fail(404,'项目中没有该工单');
    assertOrderAccess(db,wo,access);
    return { receipts: receiptRows(req.params.id,wo.id), canManage: !req.workbenchRole || ['admin','pm'].includes(req.workbenchRole) };
  });
  function fromReceipt(req: FastifyRequest<Route>, receiptId: string) {
    const access = requireFullAccess(req);
    const orderId = readText(req.body.workOrderId,200,'工单 ID');
    const wo = readOrder(db,orderId);
    if (wo.project_id !== req.params.id) fail(404,'项目中没有该工单');
    assertOrderAccess(db,wo,access);
    const event = receiptRows(req.params.id,orderId).find(r => r.id === receiptId) ?? fail(404,'工单中没有该回执');
    if (event.sampleId) return String(event.sampleId);
    if (!event.versionId || !event.hasDelivery) fail(409,'缺少提交时声明的简报版本或交付正文，可从当前工单另建样例');
    const source = db.prepare('SELECT * FROM work_order_replay_receipts WHERE id=? AND work_order_id=?').get(event.submissionId,orderId)!;
    const {brief,criteria,layout,title} = receiptBrief(db,orderId,String(event.versionId),!!source.restricted,!!source.prd);
    if (!criteria.length) fail(409,'该简报版本没有已确认的验收条件，可从当前工单另建样例');
    const id = createId('sample');
    insertSample.run(id,req.params.id,orderId,title,brief,JSON.stringify(criteria),instructions,brief,workbenchActor(req),nowIso(),id,1,
      JSON.stringify(layout ?? null),JSON.stringify(freezeBuiltinTextInput(instructions,brief)));
    db.prepare("INSERT INTO method_replay_runs(id,sample_id,source,model,status,delivery,created_by,created_at) VALUES(?,?,'receipt','原工单提交','complete',?,?,?)")
      .run(createId('run'),id,source.delivery,source.actor,source.at);
    const {id:eventId,kind,actor,note,at,submissionId,versionNumber,versionId} = event;
    const decision = db.prepare('SELECT decision_criteria,delivery FROM work_order_replay_receipts WHERE id=?').get(eventId)!;
    const decisionCriteria = decision.decision_criteria ? JSON.parse(String(decision.decision_criteria)) : undefined;
    if (kind !== 'submit' && decision.delivery) {
      db.prepare("INSERT INTO method_replay_runs(id,sample_id,source,model,status,delivery,created_by,created_at) VALUES(?,?,'receipt',?,'complete',?,?,?)")
        .run(createId('run'),id,kind === 'accept' ? '验收时目标正文' : '退回时目标正文',decision.delivery,actor,at);
    }
    db.prepare('INSERT INTO method_replay_origins(sample_id,receipt) VALUES(?,?)')
      .run(id,JSON.stringify({id:eventId,kind,actor,note,at,submissionId,versionNumber,versionId,decisionCriteria}));
    db.prepare('UPDATE work_order_replay_receipts SET sample_id=? WHERE id=?').run(id,event.id);
    return id;
  }
  app.post<Route>(base, (req, reply) => {
    if (req.body?.receiptId !== undefined) {
      const id = runTransaction(db, () => fromReceipt(req,readText(req.body.receiptId,200,'回执 ID')));
      return reply.code(201).send({ id });
    }
    const { workOrderId, criteria } = req.body ?? {};
    if (!Array.isArray(criteria) || !criteria.length || criteria.length > 30) fail(400, '请提供 1 至 30 项已确认的验收条件');
    const checks = criteria.map(value => readText(value, 2000, '验收条件'));
    if (new Set(checks).size !== checks.length) fail(400, '验收条件重复');
    const orderId = readText(workOrderId, 200, '工单 ID');
    const access = requireFullAccess(req);
    const id = runTransaction(db, () => {
      const order = db.prepare(`SELECT w.title FROM work_orders w WHERE w.project_id=? AND w.id=?
        AND (w.requirement_id IS NULL OR EXISTS (SELECT 1 FROM requirements r WHERE r.id=w.requirement_id AND r.project_id=w.project_id))
        AND (w.page_id IS NULL OR EXISTS (SELECT 1 FROM pages p WHERE p.id=w.page_id AND p.project_id=w.project_id))`)
        .get(req.params.id, orderId);
      if (!order) fail(404, '项目中没有该工单');
      assertOrderAccess(db, readOrder(db, orderId), access);
      let layout: BriefLayout | undefined;
      const brief = assembleWorkOrderBrief(db, orderId, { origin: requestOrigin(req), access, captureLayout: parts => { layout = parts; } })!.fullBrief;
      if (!layout) fail(500, '未能记录工单规则区段');
      const userInput = brief + '\n\n## 负责人确认的验收条件\n' + checks.map((item, i) => (i + 1) + '. ' + item).join('\n');
      const id = createId('sample');
      insertSample.run(
        id, req.params.id, orderId, order.title, brief, JSON.stringify(checks), instructions, userInput, workbenchActor(req), nowIso(), id, 1, JSON.stringify(layout), JSON.stringify(freezeBuiltinTextInput(instructions,userInput)));
      return id;
    });
    return reply.code(201).send({ id });
  });
  app.post<Route>(base + '/:sampleId/refresh-rules', (req, reply) => {
    const id = runTransaction(db, () => {
      const row = sample(req);
      const layout: BriefLayout | null = JSON.parse(row.layout);
      if (!layout) fail(409,'历史简报没有保存规则区段，可复制原输入回放，或从当前工单另建样例');
      const selected = selectContextKnowledgeRules(db, { projectId: req.params.id, scene: layout.stage });
      const brief = renderBriefLayout(db, req.params.id, layout, selected);
      if (brief === row.brief) fail(409, '该阶段的规则与检查没有变化');
      const userInput = brief + row.userInput.slice(row.brief.length);
      const frozen: FrozenTextInput = JSON.parse(row.messages);
      if (untrustedMaterial(row.userInput) !== frozen.user) fail(409, '输入编码已变化，请单独冻结新样例');
      const existing = db.prepare('SELECT id FROM method_replay_samples WHERE project_id=? AND family_id=? AND brief=?')
        .get(req.params.id,row.familyId,brief);
      if (existing) return String(existing.id);
      const version = Number(db.prepare('SELECT MAX(version) AS v FROM method_replay_samples WHERE family_id=?').get(row.familyId)!.v) + 1;
      const nextId = createId('sample');
      insertSample.run(
        nextId, req.params.id, row.workOrderId, row.title, brief, row.criteria, row.instructions, userInput,
        workbenchActor(req), nowIso(), row.familyId, version, row.layout, JSON.stringify({ system: frozen.system, user: untrustedMaterial(userInput) }));
      return nextId;
    });
    return reply.code(201).send({ id });
  });
  function readRuns(sampleId: string) {
    const runs = db.prepare(`SELECT ${runFields} FROM method_replay_runs WHERE sample_id=? ORDER BY created_at DESC,id`).all(sampleId) as unknown as ReplayRun[];
    const reviews = db.prepare(`SELECT a.run_id AS runId,a.reviewer,a.reviewed_at AS reviewedAt,a.items
      FROM method_replay_assessments a JOIN method_replay_runs r ON a.run_id=r.id WHERE r.sample_id=? ORDER BY a.id DESC`).all(sampleId);
    const grouped = new Map<string, ReplayAssessment[]>();
    for (const item of reviews) {
      const key = String(item.runId);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push({ reviewer: String(item.reviewer), reviewedAt: String(item.reviewedAt), items: JSON.parse(String(item.items)) });
    }
    return runs.map(run => ({ ...run, assessments: grouped.get(run.id) ?? [] }));
  }
  app.get<Route>(base + '/:sampleId', req => {
    const { criteria, instructions: _system, userInput: _input, layout: _layout, messages, ...row } = sample(req);
    expireStalledRuns();
    const siblings = db.prepare('SELECT id,version FROM method_replay_samples WHERE family_id=? AND project_id=? AND id<>? ORDER BY version DESC')
      .all(row.familyId,req.params.id,row.id);
    const frozen: FrozenTextInput = JSON.parse(messages);
    const origin = db.prepare('SELECT receipt FROM method_replay_origins WHERE sample_id=?').get(row.familyId);
    const receipt: ReplaySample['receipt'] = origin ? JSON.parse(String(origin.receipt)) : undefined;
    const result: ReplaySample = { ...row, receipt, input: [frozen.system, frozen.user].join('\n'),
      criteria: JSON.parse(criteria), runs: readRuns(row.id), comparisons: siblings.map(s => ({ version: Number(s.version), runs: readRuns(String(s.id)) })) };
    return { sample: result };
  });
  app.post<Route>(base + '/:sampleId/runs', (req, reply) => {
    const row = sample(req);
    const model = readText(req.body?.model, 300, '外部模型标识');
    const delivery = req.body?.delivery;
    if (typeof delivery !== 'string' || !delivery.trim() || delivery.length > 500000) fail(400, '请填写有效的模型交付');
    const id = createId('run');
    db.prepare(`INSERT INTO method_replay_runs(id,sample_id,source,model,status,delivery,created_by,created_at)
      VALUES(?,?,'external',?,'complete',?,?,?)`).run(id,row.id,model,delivery,workbenchActor(req),nowIso());
    return reply.code(201).send({ id });
  });
  app.post<Route>(base + '/:sampleId/run', async (req, reply) => {
    const row = sample(req);
    expireStalledRuns();
    const requestId = readText(req.body?.requestId, 150, '运行请求标识');
    const id = createId('run');
    const model = listActiveLlmConfigs(app, req.params.id).find(m => m.integrationId === req.body?.integrationId);
    if (!model) fail(400, '此项目没有所选的可用模型');
    const inserted = db.prepare(`INSERT INTO method_replay_runs(id,sample_id,request_id,source,model,status,created_by,created_at,temperature)
      VALUES(?,?,?,'configured',?,'pending',?,?,?) ON CONFLICT(sample_id,request_id) DO NOTHING`)
      .run(id,row.id,requestId,model.model,workbenchActor(req),nowIso(),replayTemperature);
    if (!inserted.changes) return { id: db.prepare('SELECT id FROM method_replay_runs WHERE sample_id=? AND request_id=?').get(row.id,requestId)!.id };
    try {
      const result = await callBuiltinLlmText(model, { frozen: JSON.parse(row.messages), temperature: replayTemperature, timeoutMs: replayTimeoutMs, rejectTruncated: true });
      if (!result.ok) throw new Error(result.error);
      db.prepare("UPDATE method_replay_runs SET status='complete',model=?,delivery=? WHERE id=? AND status='pending'").run(result.reportedModel ?? result.model,result.text,id);
    } catch (err) {
      db.prepare("UPDATE method_replay_runs SET status='failed',error=? WHERE id=? AND status='pending'").run(errorText(err, '模型运行失败'),id);
    }
    return reply.code(201).send({ id });
  });
  app.put<Route>(base + '/:sampleId/runs/:runId/assessment', req => {
    const row = sample(req);
    const run = db.prepare('SELECT status FROM method_replay_runs WHERE id=? AND sample_id=?').get(req.params.runId,row.id);
    if (!run) fail(404, '样例中没有该次交付');
    if (run.status !== 'complete') fail(409, '只有完成的交付可以评估');
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length !== JSON.parse(row.criteria).length) fail(400, '请逐项完成评估');
    const checked: ReplayAssessmentItem[] = items.map(item => {
      if (!item || !['pass', 'revise'].includes(item.verdict)) fail(400, '请选择通过或需修正');
      return { verdict: item.verdict, reason: readText(item.reason, 2000, '判断依据') };
    });
    db.prepare('INSERT INTO method_replay_assessments(run_id,reviewer,reviewed_at,items) VALUES(?,?,?,?)')
      .run(req.params.runId,workbenchActor(req),nowIso(),JSON.stringify(checked));
    return { ok: true };
  });
}
