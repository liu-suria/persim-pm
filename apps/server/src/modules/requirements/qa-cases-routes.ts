import type { FastifyInstance, FastifyRequest } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { loadActiveLlmConfig } from '../builtin-ai/model-config.js';
import { normalizePlainParagraph } from '../builtin-ai/requirement-fields.js';

import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { readAcceptanceItems } from './acceptance-items.js';
import { getDraftPair } from '../drafts/service.js';
import { ARCHIVED_MESSAGE } from '../../utils/project-archive.js';

const VALID_CATEGORIES = new Set(['functional', 'boundary', 'exception', 'permission']);
const VALID_PRIORITIES = new Set(['p0', 'p1', 'p2']);
const VALID_STATUSES = new Set(['pending', 'passed', 'failed', 'blocked']);

interface QaCaseRow {
  id: string;
  project_id: string;
  requirement_id: string;
  category: string;
  title: string;
  precondition: string;
  steps: string;
  expected_result: string;
  priority: string;
  status: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

function mapQaCase(row: QaCaseRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    category: row.category,
    title: row.title,
    precondition: row.precondition,
    steps: row.steps,
    expectedResult: row.expected_result,
    priority: row.priority,
    status: row.status,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function synthesizeDeterministicQaCases(
  reqTitle: string,
  prdText: string,
  acItems: string[]
): Array<{
  category: 'functional' | 'boundary' | 'exception' | 'permission';
  title: string;
  precondition: string;
  steps: string;
  expectedResult: string;
  priority: 'p0' | 'p1' | 'p2';
}> {
  const cases: Array<{
    category: 'functional' | 'boundary' | 'exception' | 'permission';
    title: string;
    precondition: string;
    steps: string;
    expectedResult: string;
    priority: 'p0' | 'p1' | 'p2';
  }> = [];

  for (const ac of acItems.slice(0, 6)) {
    const clean = ac.replace(/^[\d.\s、\-*•]+/, '').trim();
    if (!clean) continue;
    cases.push({
      category: 'functional',
      title: clean.slice(0, 80),
      precondition: `已进入「${reqTitle}」对应业务页面且账号具备操作权限`,
      steps: `按验收条款执行主流程操作：${clean}`,
      expectedResult: '界面反馈与服务端持久化结果符合验收标准，无控制台报错',
      priority: 'p0',
    });
  }

  if (cases.length === 0) {
    cases.push({
      category: 'functional',
      title: `${reqTitle} 核心主流程正常流转`,
      precondition: '已登录有权限的工作台或客户端账号',
      steps: '按 PRD 主流程填写必填字段并提交保存，刷新页面重新读取',
      expectedResult: '数据保存成功且刷新后状态与内容保持一致',
      priority: 'p0',
    });
  }

  cases.push(
    {
      category: 'boundary',
      title: `${reqTitle} 必填项留空与超长输入校验`,
      precondition: '处于新建或编辑表单页面',
      steps: '1. 留空所有必填字段点击提交；2. 输入超长字符或特殊符号点击提交',
      expectedResult: '前端拦截并给出清晰字段级提示，服务端同样校验拒绝非法入库',
      priority: 'p1',
    },
    {
      category: 'exception',
      title: `${reqTitle} 网络超时/并发提交防重`,
      precondition: '模拟弱网或连续快速点击提交按钮',
      steps: '连续两次点击提交，或在服务端返回 409/500 时观察页面表现',
      expectedResult: '按钮防重禁用避免重复写入，失败时保留用户已输入草稿并展示可重试提示',
      priority: 'p1',
    },
    {
      category: 'permission',
      title: `${reqTitle} 越权与只读角色访问控制`,
      precondition: '使用未授权角色或只读成员账号访问对应接口与页面',
      steps: '尝试访问页面或直接调用写接口执行修改/删除操作',
      expectedResult: '只读角色隐藏/禁用写入口，直接调用写接口返回 403 且数据未被篡改',
      priority: 'p0',
    }
  );

  if (/导出|导入|上传|下载/.test(prdText)) {
    cases.push({
      category: 'boundary',
      title: `${reqTitle} 文件格式与体积上限校验`,
      precondition: '准备非法后缀文件与超出上限的大文件',
      steps: '依次尝试上传非法格式及超限文件',
      expectedResult: '系统拒绝处理并明确提示允许的文件类型与大小上限',
      priority: 'p1',
    });
  }

  return cases;
}

export async function registerQaCasesRoutes(app: FastifyInstance): Promise<void> {
  function assertLive(request: FastifyRequest<{ Params: { id: string; reqId: string } }>) {
    const { id, reqId } = request.params;
    assertWorkbenchProjectAccess(request.workbenchProjectScope, id);
    const project = app.db.prepare(`SELECT p.status FROM requirements r JOIN projects p ON p.id=r.project_id
      WHERE r.id=? AND r.project_id=? AND r.deleted_at IS NULL AND p.deleted_at IS NULL`).get(reqId,id);
    if (!project) throw Object.assign(new Error('需求不存在'), { statusCode:404 });
    if (project.status === 'archived' && request.method !== 'GET' && request.method !== 'HEAD')
      throw Object.assign(new Error(ARCHIVED_MESSAGE), { statusCode:423 });
  }
  const guard = { preHandler: async (request: FastifyRequest<{ Params: {id: string; reqId: string} }>) => assertLive(request) };
  app.get<{ Params: { id: string; reqId: string } }>(
    '/api/projects/:id/requirements/:reqId/qa-cases', guard,
    async (request, reply) => {
      const rows = app.db
        .prepare(
          `SELECT * FROM requirement_qa_cases
           WHERE project_id = ? AND requirement_id = ?
           ORDER BY CASE priority WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 ELSE 2 END, created_at ASC`
        )
        .all(request.params.id, request.params.reqId) as unknown as QaCaseRow[];

      const summary = {
        total: rows.length,
        passed: rows.filter((r) => r.status === 'passed').length,
        failed: rows.filter((r) => r.status === 'failed').length,
        blocked: rows.filter((r) => r.status === 'blocked').length,
        pending: rows.filter((r) => r.status === 'pending').length,
      };
      return { cases: rows.map(mapQaCase), summary };
    }
  );

  app.post<{
    Params: { id: string; reqId: string };
    Body: {
      category?: string;
      title?: string;
      precondition?: string;
      steps?: string;
      expectedResult?: string;
      priority?: string;
    };
  }>('/api/projects/:id/requirements/:reqId/qa-cases', guard, async (request, reply) => {
    const title = String(request.body?.title ?? '').trim().slice(0, 160);
    if (!title) return reply.code(400).send({ error: '测试用例标题不能为空' });

    const category = VALID_CATEGORIES.has(String(request.body?.category ?? ''))
      ? String(request.body?.category)
      : 'functional';
    const priority = VALID_PRIORITIES.has(String(request.body?.priority ?? ''))
      ? String(request.body?.priority)
      : 'p1';
    const ts = nowIso();
    const id = createId('qa');
    const actor = workbenchActor(request);

    app.db
      .prepare(
        `INSERT INTO requirement_qa_cases
         (id, project_id, requirement_id, category, title, precondition, steps, expected_result, priority, status, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
      )
      .run(
        id,
        request.params.id,
        request.params.reqId,
        category,
        title,
        String(request.body?.precondition ?? '').trim().slice(0, 500),
        String(request.body?.steps ?? '').trim().slice(0, 1500),
        String(request.body?.expectedResult ?? '').trim().slice(0, 1000),
        priority,
        actor,
        ts,
        ts
      );

    const created = app.db.prepare('SELECT * FROM requirement_qa_cases WHERE id = ?').get(id) as unknown as QaCaseRow;
    return reply.code(201).send({ qaCase: mapQaCase(created) });
  });

  app.patch<{
    Params: { id: string; reqId: string; caseId: string };
    Body: {
      category?: string;
      title?: string;
      precondition?: string;
      steps?: string;
      expectedResult?: string;
      priority?: string;
      status?: string;
    };
  }>('/api/projects/:id/requirements/:reqId/qa-cases/:caseId', guard, async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM requirement_qa_cases WHERE id = ? AND project_id = ? AND requirement_id = ?')
      .get(request.params.caseId, request.params.id, request.params.reqId) as unknown as QaCaseRow | undefined;
    if (!existing) return reply.code(404).send({ error: 'QA case not found' });

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | number | null> = [];

    if (body.category !== undefined && VALID_CATEGORIES.has(body.category)) {
      updates.push('category = ?');
      params.push(body.category);
    }
    if (body.title !== undefined && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim().slice(0, 160));
    }
    if (body.precondition !== undefined) {
      updates.push('precondition = ?');
      params.push(String(body.precondition).trim().slice(0, 500));
    }
    if (body.steps !== undefined) {
      updates.push('steps = ?');
      params.push(String(body.steps).trim().slice(0, 1500));
    }
    if (body.expectedResult !== undefined) {
      updates.push('expected_result = ?');
      params.push(String(body.expectedResult).trim().slice(0, 1000));
    }
    if (body.priority !== undefined && VALID_PRIORITIES.has(body.priority)) {
      updates.push('priority = ?');
      params.push(body.priority);
    }
    if (body.status !== undefined && VALID_STATUSES.has(body.status)) {
      updates.push('status = ?');
      params.push(body.status);
    }

    if (updates.length > 0) {
      updates.push('updated_by = ?', 'updated_at = ?');
      params.push(workbenchActor(request), nowIso(), existing.id);
      app.db.prepare(`UPDATE requirement_qa_cases SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    const updated = app.db
      .prepare('SELECT * FROM requirement_qa_cases WHERE id = ?')
      .get(existing.id) as unknown as QaCaseRow;
    return { qaCase: mapQaCase(updated) };
  });

  app.delete<{ Params: { id: string; reqId: string; caseId: string } }>(
    '/api/projects/:id/requirements/:reqId/qa-cases/:caseId', guard,
    async (request, reply) => {
      const res = app.db
        .prepare('DELETE FROM requirement_qa_cases WHERE id = ? AND project_id = ? AND requirement_id = ?')
        .run(request.params.caseId, request.params.id, request.params.reqId);
      if (!res.changes) return reply.code(404).send({ error: 'QA case not found' });
      return { ok: true };
    }
  );

  app.post<{ Params: { id: string; reqId: string }; Body: { replace?: boolean } }>(
    '/api/projects/:id/requirements/:reqId/generate-qa-cases', guard,
    async (request, reply) => {
      const reqRow = app.db
        .prepare('SELECT id, code, title, summary, jtbd_json FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
        .get(request.params.reqId, request.params.id) as
        | { id: string; code: string; title: string; summary: string; jtbd_json: string | null }
        | undefined;
      if (!reqRow) return reply.code(404).send({ error: 'Requirement not found' });

      const prdText = getDraftPair(app.db, 'requirement_prd', reqRow.id).current?.content.trim() ?? '';
      const criteria = readAcceptanceItems(app.db, request.params.id, reqRow.id);
      let acItems = criteria.map(item => [item.title, item.givenText, item.whenText, item.thenText].filter(Boolean).join(' · '));
      if (!acItems.length && reqRow.jtbd_json) {
        try {
          const parsed = JSON.parse(reqRow.jtbd_json) as { acceptance?: string[] };
          if (Array.isArray(parsed?.acceptance)) acItems = parsed.acceptance.filter(item => typeof item === 'string');
        } catch { /* Earlier free-form JTBD drafts may not contain JSON. */ }
      }

      const pages = app.db
        .prepare('SELECT code, title, spec_md FROM pages WHERE requirement_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC LIMIT 12')
        .all(reqRow.id) as Array<{ code: string; title: string; spec_md: string }>;

      let generated: Array<{
        category: 'functional' | 'boundary' | 'exception' | 'permission';
        title: string;
        precondition: string;
        steps: string;
        expectedResult: string;
        priority: 'p0' | 'p1' | 'p2';
      }> = [];
      let source: 'ai' | 'rule_based' = 'rule_based';
      let modelUsed = '';

      const llm = loadActiveLlmConfig(app, request.params.id);
      if (llm) {
        const pageSummary = pages.map((p) => `- ${p.code} ${p.title}: ${(p.spec_md || '').slice(0, 180)}`).join('\n');
        const llmRes = await callBuiltinLlmJson(llm, {
          systemPrompt:
            '你是资深 QA 架构师。请根据需求 PRD、验收标准和页面列表，生成 6~12 条高质量可执行测试用例。' +
            '返回严格 JSON：{"cases":[{"category":"functional|boundary|exception|permission","priority":"p0|p1|p2","title":"...","precondition":"...","steps":"...","expectedResult":"..."}]}。' +
            '必须覆盖正向主流程、边界值、异常/并发和权限越权四类场景，表述具体可验证。',
          userPrompt: [
            `【需求】${reqRow.code} ${reqRow.title}`,
            reqRow.summary ? `【摘要】${reqRow.summary}` : '',
            acItems.length ? `【验收标准】\n${acItems.join('\n')}` : '',
            pageSummary ? `【关联页面】\n${pageSummary}` : '',
            prdText ? `【PRD 正文】\n${prdText.slice(0, 6000)}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          maxTokens: 4096,
          temperature: 0.25,
        });
        if (llmRes.ok && Array.isArray(llmRes.parsed.cases)) {
          source = 'ai';
          modelUsed = llmRes.model;
          for (const raw of llmRes.parsed.cases.slice(0, 20)) {
            if (!raw || typeof raw !== 'object') continue;
            const obj = raw as Record<string, unknown>;
            const title = normalizePlainParagraph(obj.title).slice(0, 160);
            if (!title) continue;
            const cat = String(obj.category ?? 'functional').toLowerCase();
            const prio = String(obj.priority ?? 'p1').toLowerCase();
            generated.push({
              category: (VALID_CATEGORIES.has(cat) ? cat : 'functional') as 'functional' | 'boundary' | 'exception' | 'permission',
              priority: (VALID_PRIORITIES.has(prio) ? prio : 'p1') as 'p0' | 'p1' | 'p2',
              title,
              precondition: normalizePlainParagraph(obj.precondition).slice(0, 500),
              steps: normalizePlainParagraph(obj.steps).slice(0, 1500),
              expectedResult: normalizePlainParagraph(obj.expectedResult).slice(0, 1000),
            });
          }
        }
      }

      if (generated.length === 0) {
        source = 'rule_based';
        generated = synthesizeDeterministicQaCases(reqRow.title, prdText, acItems);
      }

      const actor = workbenchActor(request);
      const ts = nowIso();
      const inserted = runTransaction(app.db, () => {
        assertLive(request);
        if (request.body?.replace === true) {
          app.db
            .prepare('DELETE FROM requirement_qa_cases WHERE project_id = ? AND requirement_id = ?')
            .run(request.params.id, reqRow.id);
        }
        const stmt = app.db.prepare(
          `INSERT INTO requirement_qa_cases
           (id, project_id, requirement_id, category, title, precondition, steps, expected_result, priority, status, updated_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        );
        const existingCase = app.db.prepare('SELECT 1 FROM requirement_qa_cases WHERE project_id=? AND requirement_id=? AND category=? AND title=?');
        const ids: string[] = [];
        for (const c of generated) {
          if (existingCase.get(request.params.id, reqRow.id, c.category, c.title)) continue;
          const id = createId('qa');
          ids.push(id);
          stmt.run(
            id,
            request.params.id,
            reqRow.id,
            c.category,
            c.title,
            c.precondition,
            c.steps,
            c.expectedResult,
            c.priority,
            actor,
            ts,
            ts
          );
        }
        logAudit(app.db, {
          projectId: request.params.id,
          actor,
          action: 'requirement.qa_cases_generated',
          entityType: 'requirement',
          entityId: reqRow.id,
          payload: { count: ids.length, source, model: modelUsed || undefined },
        });
        return ids;
      });

      const rows = app.db
        .prepare(
          `SELECT * FROM requirement_qa_cases
           WHERE project_id = ? AND requirement_id = ?
           ORDER BY CASE priority WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 ELSE 2 END, created_at ASC`
        )
        .all(request.params.id, reqRow.id) as unknown as QaCaseRow[];

      return {
        ok: true,
        source,
        model: modelUsed || undefined,
        generatedCount: inserted.length,
        cases: rows.map(mapQaCase),
      };
    }
  );
}
