import { materialNumbers } from '@persim/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { context, intake } from '../intake/service.js';
import { startAnalysis } from './analysis.js';
import { csvRows, field } from './fragments.js';
import {
  addVersion,
  createSource,
  detail,
  findings,
  knowledgePage,
  pinIds,
  policy,
  requireSource,
  saveCandidate,
  sources,
  targetAccess
} from './library.js';
import { refuse } from '../../utils/command.js';

type Route = {
  Params: { id: string; source: string; version: string; finding: string };
  Querystring: { q?: string; source?: string; version?: string; type?: string; target?: string; offset?: string; cursor?: string };
  Body: Record<string, unknown>;
};
export function registerMaterialsRoutes(app: FastifyInstance) {
  const db = app.db,
    base = '/api/projects/:id/materials';
  const pending = new Set<Promise<void>>();
  app.addHook('onClose', async () => {
    await Promise.allSettled([...pending]);
  });
  function reader(req: FastifyRequest<Route>) {
    const ctx = context(db, req, req.params.id);
    return { ...ctx, manager: ctx.all };
  }
  function editDetail(req: FastifyRequest<Route>) {
    const who = reader(req);
    requireSource(db, who, req.params.source, true);
    return detail(db, who, req.params.source, req.params.version);
  }
  app.get<Route>(base, (req) => {
    const who = reader(req);
    const requirements =
      who.canViewPrd === false
        ? []
        : db
            .prepare(
              `SELECT id,title FROM requirements WHERE project_id=? AND deleted_at IS NULL
      AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY title,id`
            )
            .all(
              who.project,
              who.allowedRequirementIds ? 1 : null,
              JSON.stringify([...(who.allowedRequirementIds ?? [])])
            );
    return {
      sources: sources(db, who),
      requirements,
      scoped: who.allowedRequirementIds !== null,
      canConfirm: who.manager
    };
  });
  app.get<Route>(base + '/knowledge', (req) => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) refuse('分页位置无效', 400);
    const filters = { query: field(req.query.q, 200, '搜索词', false), source: req.query.source };
    if (req.query.cursor !== undefined) {
      if (offset) refuse('分页标记和偏移量不能同时使用', 400);
      return knowledgePage(db, reader(req), filters, req.query.cursor);
    }
    return { items: findings(db, reader(req), { ...filters, offset }) };
  });
  app.get<Route>(base + '/:source', (req) => detail(db, reader(req), req.params.source, req.query.version));
  app.post<Route>(base, { bodyLimit: 2 * 1024 * 1024 }, (req) =>
    runTransaction(db, () => {
      const who = reader(req),
        input = { ...req.body };
      if (input.intakeId) {
        const feedback = intake(db, input.intakeId, who);
        if (feedback.owner !== who.owner) refuse('仅提交者可归档自己的原话', 403);
        input.raw = feedback.quote;
        input.kind = 'feedback';
        input.origin = feedback.source;
        input.format = 'text';
        if (
          feedback.target &&
          input.visibility !== 'private' &&
          (feedback.kind !== 'requirement' ||
            input.requirementId !== feedback.target ||
            input.visibility !== 'requirement')
        )
          refuse('共享反馈须保留原需求范围，或先按私有资料归档', 403);
      }
      return { id: createSource(db, who, input) };
    })
  );
  app.post<Route>(base + '/:source/versions', { bodyLimit: 2 * 1024 * 1024 }, (req) =>
    runTransaction(db, () => {
      const source = requireSource(db, reader(req), req.params.source, true);
      if (source.intakeId) refuse('反馈原话为存档记录，请另行收录补充材料', 409);
      return { id: addVersion(db, source.id, req.body, req.body.base) };
    })
  );
  app.patch<Route>(base + '/:source/policy', (req) =>
    runTransaction(db, () => {
      const who = reader(req),
        source = requireSource(db, who, req.params.source, true),
        rights = policy(db, who, req.body);
      if (source.intakeId && rights.visibility !== 'private') {
        const feedback = intake(db, source.intakeId, who);
        if (
          feedback.target &&
          (feedback.kind !== 'requirement' ||
            rights.visibility !== 'requirement' ||
            rights.requirementId !== feedback.target)
        )
          refuse('共享范围须符合原反馈授权', 403);
      }
      if (req.body.revision !== source.revision) refuse('资料权限已经更新，请刷新', 409);
      db.prepare(
        'UPDATE material_sources SET visibility=?,requirement_id=?,allow_ai=?,allow_agent=?,revision=revision+1 WHERE id=?'
      ).run(rights.visibility, rights.requirementId, Number(rights.allowAi), Number(rights.allowAgent), source.id);
      db.prepare(
        `UPDATE material_versions SET analysis='failed',message='授权变更，分析已停止',analysis_token=NULL
      WHERE source_id=? AND analysis='running'`
      ).run(source.id);
      logAudit(db, {
        projectId: who.project,
        actor: workbenchActor(req),
        action: 'material.permissions',
        entityType: 'material',
        entityId: source.id,
        payload: { ...rights }
      });
      return { ok: true };
    })
  );
  app.post<Route>(base + '/:source/versions/:version/analyze', (req, reply) => {
    const material = editDetail(req);
    startAnalysis(app, reader(req), material, (p) => {
      pending.add(p);
      void p.finally(() => pending.delete(p));
    });
    return reply.code(202).send({ id: material.version.id });
  });
  app.post<Route>(base + '/:source/versions/:version/candidates', (req) =>
    runTransaction(db, () => {
      const m = editDetail(req);
      saveCandidate(db, m.version.id, req.body, 'human', m.fragments);
      return { ok: true };
    })
  );
  app.post<Route>(base + '/:source/versions/:version/ratio', (req) =>
    runTransaction(db, () => {
      const m = editDetail(req);
      if (m.version.format !== 'csv') refuse('请选择 CSV 版本', 400);
      const [columns, ...rows] = csvRows(m.raw);
      const n = columns.indexOf(field(req.body.events, 200, '分子列')),
        d = columns.indexOf(field(req.body.total, 200, '分母列'));
      const rowIndex = Number(req.body.record) - 2,
        row = rows[rowIndex];
      if (n < 0 || d < 0 || n === d || !row || !/^\d+$/.test(row[n]) || !/^\d+$/.test(row[d]))
        refuse('请选择有效记录与两列非负整数', 400);
      const events = Number(row[n]),
        total = Number(row[d]);
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(events) || total <= 0 || events > total)
        refuse('请核对分母和事件数', 400);
      const fragment = m.fragments[rowIndex + 1];
      saveCandidate(
        db,
        m.version.id,
        {
          statement: `${columns[n]} / ${columns[d]} = ${events} / ${total} = ${Number(((100 * events) / total).toFixed(2))}%`,
          scope: req.body.scope,
          locator: fragment.locator,
          quote: fragment.text
        },
        'calculation',
        m.fragments
      );
      return { ok: true };
    })
  );
  app.post<Route>(base + '/:source/versions/:version/review/:finding', (req) =>
    runTransaction(db, () => {
      const who = reader(req),
        m = detail(db, who, req.params.source, req.params.version);
      if (!who.manager) refuse('需要项目负责人确认', 403);
      const status =
        req.body.action === 'confirm' ? 'confirmed' : req.body.action === 'reject' ? 'rejected' : refuse('审阅动作无效', 400);
      const item = m.findings.find((f) => f.id === req.params.finding);
      if (!item) refuse('找不到候选', 404);
      if (item.status === status) return { ok: true };
      if (status === 'confirmed' && item.kind === 'operations' && item.method === 'ai') {
        const claimed = materialNumbers(item.statement + '\n' + item.scope);
        const quoted = new Set(materialNumbers(item.quote));
        if (claimed.some((n) => !quoted.has(n)))
          refuse('引文中找不到候选里的数值。请用 CSV 计算比例，或按原文重新整理候选', 422);
        if (claimed.length && req.body.checkedNumbers !== true) refuse('请对照原始行列复核数值和统计口径', 422);
      }
      if (item.status !== 'draft') refuse('候选已处理，请刷新', 409);
      if (m.version.number !== m.source.latest && status === 'confirmed') refuse('请核对最新资料版本', 409);
      if (status === 'confirmed' && item.kind === 'strategy') {
        const classification = req.body.classification;
        if (classification === 'action') {
          db.prepare(
            `INSERT INTO material_meeting_items(finding_id,is_action) VALUES (?,1)
            ON CONFLICT(finding_id) DO UPDATE SET is_action=1`
          ).run(item.id);
        } else {
          if (classification !== 'proposal' && classification !== 'decision')
            refuse('请选择讨论提议、已拍板决定或待办', 422);
          const maker = classification === 'decision' ? field(req.body.decisionMaker, 120, '决策人') : null;
          const day = classification === 'decision' ? field(req.body.effectiveOn, 10, '生效日期') : null;
          if (
            day &&
            (!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
              !Number.isFinite(Date.parse(day)) ||
              new Date(day).toISOString().slice(0, 10) !== day)
          )
            refuse('生效日期无效', 400);
          db.prepare('INSERT INTO material_strategy_reviews VALUES (?,?,?,?)').run(item.id, classification, maker, day);
        }
      }
      if (req.body.supersedes) {
        if (status !== 'confirmed' || typeof req.body.supersedes !== 'string') refuse('替代条目无效', 400);
        const prior = db
          .prepare(
            `UPDATE material_findings SET status='superseded' WHERE id=? AND status='confirmed'
        AND version_id IN (SELECT id FROM material_versions WHERE source_id=?)`
          )
          .run(req.body.supersedes, m.source.id);
        if (!prior.changes) refuse('被替代的知识已更新或不属于本资料', 409);
      }
      db.prepare('UPDATE material_findings SET status=?,reviewed_by=?,reviewed_at=? WHERE id=?').run(
        status,
        workbenchActor(req),
        nowIso(),
        item.id
      );
      logAudit(db, {
        projectId: who.project,
        actor: workbenchActor(req),
        action: 'material.' + status,
        entityType: 'material_finding',
        entityId: item.id,
        payload: { source: m.source.id, version: m.version.id, supersedes: req.body.supersedes ?? null }
      });
      return { ok: true };
    })
  );
  app.get<Route>(base + '/references', (req) => {
    const who = reader(req),
      target = targetAccess(db, who, req.query.type, req.query.target);
    return { items: findings(db, who, { pins: pinIds(db, target) }), canManage: who.manager };
  });
  app.post<Route>(base + '/references', (req) =>
    runTransaction(db, () => {
      const who = reader(req),
        target = targetAccess(db, who, req.body.type, req.body.target);
      if (!who.manager) refuse('需要项目负责人维护引用', 403);
      const id = field(req.body.findingId, 120, '知识编号');
      const [item] = findings(db, who, { id });
      if (!item) refuse('找不到可引用的知识', 404);
      const column = target.type === 'requirement' ? 'requirement_id' : 'order_id';
      if (req.body.remove === true)
        db.prepare('DELETE FROM material_pins WHERE finding_id=? AND ' + column + '=?').run(id, target.id);
      else {
        if (item.status !== 'confirmed') refuse('该知识已被替代', 409);
        db.prepare('INSERT OR IGNORE INTO material_pins(finding_id,' + column + ') VALUES (?,?)').run(id, target.id);
      }
      return { ok: true };
    })
  );
}
