import { PUBLIC_SPEC_KIND_SQL } from '../../db/project-specs.js';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';

export type WorkbenchStandardDimension =
  | 'language_fields'
  | 'interaction_rules'
  | 'visual_components'
  | 'workflow_ai';

export interface WorkbenchStandardRow {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: number;
  updated_by: string;
  updated_at: string;
}

export interface WorkbenchStandardItem {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export const DEFAULT_WORKBENCH_STANDARDS: Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
}> = [
  {
    dimension: 'language_fields',
    title: '业务语言与字段规范',
    summary: '全项目通用的字段格式、脱敏规则、金额精度与通用枚举口径。',
    markdown: `## 通用字段格式与脱敏
- **手机号**：11 位中国大陆手机号（首位 \`1\`，第二位 \`3-9\`）；展示脱敏为 \`188****7989\`。
- **金额精度**：后端统一按「分」存储，前端展示统一保留两位小数（如 \`¥30.00\`）；除法计算默认只舍不入，特殊业务在单页说明。
- **日期与时间**：列表展示 \`YYYY-MM-DD HH:mm\`，当年内消息可简写为 \`MM-DD HH:mm\`；跨天倒计时统一以服务端时间为准。
- **编号规则**：页面编号遵循 \`端前缀-三位序号-版本号\`（如 \`C-001-v2\`），需求编号遵循项目前缀（如 \`GM-023\`）。

## 通用空态与占位
- 数值为空或暂无数据时，非金额字段展示 \`-\`，金额字段明确展示 \`¥0.00\` 或 \`暂无报价\`。`,
  },
  {
    dimension: 'interaction_rules',
    title: '交互与通用规则',
    summary: '所有端共用的 Toast 提示、防连点、二次确认弹窗、异常兜底与通知规范。',
    markdown: `## 反馈提示与防抖
- **轻提示（Toast）**：默认展示 **3 秒**自动消失，文案简明直接（不超过 18 字），不阻断用户操作。
- **防重复提交**：所有提交/支付/保存按钮点击后立即进入 \`loading\` 置灰态，接口返回前禁止重复触发。
- **下单防回退重复提交**：提交订单进入收银台/支付确认页时统一采用路由栈替换（\`redirectTo\`），返回跳过确认页。

## 弹窗与异常兜底
- **高危操作二次确认**：删除、取消订单、退出登录必须弹出确认弹窗，主操作与取消按钮语义明确。
- **网络异常兜底**：接口超时或断网时留在本页，提示「网络开小差了，请稍后重试」并保留已填表单内容。
- **关联通知规范**：重要业务节点（下单成功、支付完成、状态变更）触发站内消息/模板消息时，必须明确**触发时机、渠道、正文模板与点击跳转目标页**。`,
  },
  {
    dimension: 'visual_components',
    title: '视觉与样式组件规范',
    summary: '移动端与管理端通用的布局、安全区、状态色语义与组件复用规范。',
    markdown: `## 色彩与状态语义
- **主品牌色**：由各项目品牌配置注入，用于主按钮、当前选中态与重点金额强调。
- **语义状态色**：成功/已确认用绿色、待处理/警告用琥珀橙、失败/驳回/删除用玫红、已关闭/置灰用中性灰。

## 移动端与弹窗布局
- **安全区适配**：底部悬浮操作栏必须适配 iOS 底部安全区（\`safe-area-inset-bottom\`）。
- **弹窗与抽屉**：信息选择类（地区、时间、优惠券、SKU）优先使用底部半屏抽屉；强确认类使用居中模态弹窗。
- **字数与折行**：导航标题最多 8 字，列表标题最多 2 行超出省略（\`line-clamp-2\`）。`,
  },
  {
    dimension: 'workflow_ai',
    title: '流程与 AI 守卫约束',
    summary: '页面跳转红线、版本改版标注要求及 AI 生成 PRD/原型的硬性守卫。',
    markdown: `## 页面跳转红线
- **严格同端跳转**：跳转关系（\`page_flow_rules\`）与页面图谱（\`page_links\`）**仅允许同端页面之间互联**，禁止跨端直接跳页（跨端数据流转请在接口契约或 PRD 说明）。
- **复用页原路返回**：地址管理、选择城市、选择时间等被多入口复用的子页，选完后必须配置 \`return_to_source\` 原路返回并回传参数。

## 版本改版与 AI 生成要求
- **改版必写变更要点**：迭代版本（如 \`v2\`）必须在页面说明顶部写清 \`## 本次改动\`（标注新增/文案/逻辑变更），避免研发对照旧版找不同。
- **条件分支结构化**：复杂按钮交互统一按「触发动作 → 场景条件 → 执行结果/具体文案」表达，不写空泛的“操作成功/校验失败”模板废话。`,
  },
];

export const VALID_STANDARD_DIMENSIONS = new Set<WorkbenchStandardDimension>([
  'language_fields',
  'interaction_rules',
  'visual_components',
  'workflow_ai',
]);

export function ensureWorkbenchStandardsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workbench_standards (
      dimension TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      markdown TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`INSERT OR IGNORE INTO runtime_revisions(key, rev) VALUES ('workbench_standards', 0)`);
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_rev_workbench_standards_${event} AFTER ${event} ON workbench_standards
      BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'workbench_standards'; END`);
  }

  const existingCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM workbench_standards').get() as { cnt: number }
  ).cnt;
  if (existingCount === 0) {
    const ts = nowIso();
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO workbench_standards (dimension, title, summary, markdown, enabled, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 1, 'system', ?)
    `);
    for (const item of DEFAULT_WORKBENCH_STANDARDS) {
      stmt.run(item.dimension, item.title, item.summary, item.markdown, ts);
    }
  }
}

export function listWorkbenchStandards(db: DatabaseSync): WorkbenchStandardItem[] {
  const order: Record<string, number> = {
    language_fields: 0,
    interaction_rules: 1,
    visual_components: 2,
    workflow_ai: 3,
  };
  const rows = db
    .prepare('SELECT * FROM workbench_standards')
    .all() as unknown as WorkbenchStandardRow[];
  rows.sort((a, b) => (order[a.dimension] ?? 99) - (order[b.dimension] ?? 99));
  return rows.map(r => ({
    dimension: r.dimension,
    title: r.title,
    summary: r.summary,
    markdown: r.markdown,
    enabled: Boolean(r.enabled),
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  }));
}

/**
 * v2.13.4: the workbench-wide standards an AI agent must follow, in the shape handed to agents
 * (work-order relay, get_project_specs, dev handoff). Disabled dimensions are left out; project-level
 * specs (glossary, dictionaries, special specs…) stay in `specs` and refine these defaults.
 */
export function workbenchStandardsForAgents(db: DatabaseSync, opts: { externalDev?: boolean } = {}): Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  markdown: string;
  updatedAt: string;
}> {
  try {
    return listWorkbenchStandards(db)
      .filter(s => s.enabled && s.markdown.trim())
      // External dev agents (dev handoff tokens) don't get the internal AI work-order process standard.
      .filter(s => !(opts.externalDev && s.dimension === 'workflow_ai'))
      .map(s => ({ dimension: s.dimension, title: s.title, markdown: s.markdown, updatedAt: s.updatedAt }));
  } catch {
    return [];
  }
}

export async function registerWorkbenchStandardsRoutes(app: FastifyInstance): Promise<void> {
  ensureWorkbenchStandardsTable(app.db);

  // GET /api/workbench/standards
  app.get('/api/workbench/standards', async () => {
    return { standards: listWorkbenchStandards(app.db) };
  });

  type StandardUpdate = Partial<Pick<WorkbenchStandardItem, 'title' | 'summary' | 'markdown' | 'enabled'>> & {
    expectedUpdatedAt?: string;
  };

  function saveStandard(dim: WorkbenchStandardDimension, body: StandardUpdate, actor: string, reset = false) {
    return runTransaction(app.db, () => {
      const row = app.db.prepare('SELECT * FROM workbench_standards WHERE dimension = ?')
        .get(dim) as WorkbenchStandardRow | undefined;
      if (!row) throw Object.assign(new Error('Standard dimension not found'), { statusCode: 404 });
      if (body.expectedUpdatedAt == null || body.expectedUpdatedAt === '') {
        throw Object.assign(new Error('缺少规范更新时间，请刷新页面后再保存'), { statusCode: 428 });
      }
      if (body.expectedUpdatedAt !== row.updated_at) {
        throw Object.assign(new Error('该规范已被他人修改，请刷新后重试'), { statusCode: 409 });
      }
      const title = body.title === undefined ? row.title : String(body.title).trim() || row.title;
      const summary = body.summary === undefined ? row.summary : String(body.summary).trim();
      const markdown = body.markdown === undefined ? row.markdown : String(body.markdown);
      const enabled = body.enabled === undefined ? Boolean(row.enabled) : Boolean(body.enabled);
      // Each successful writer needs a fresh token, even within the same clock millisecond.
      const ts = new Date(Math.max(Date.now(), (Date.parse(row.updated_at) || 0) + 1)).toISOString();
      app.db.prepare(`UPDATE workbench_standards SET title=?, summary=?, markdown=?, enabled=?, updated_by=?, updated_at=?
        WHERE dimension=?`).run(title, summary, markdown, Number(enabled), actor, ts, dim);
      if (!reset) logAudit(app.db, {
        projectId: null, actor, action: 'workbench_standard.updated', entityType: 'workbench_standard',
        entityId: dim, payload: { title, enabled, length: markdown.length }
      });
      return { ok: true, standard: { dimension: dim, title, summary, markdown, enabled, updatedBy: actor, updatedAt: ts } };
    });
  }

  app.put<{ Params: { dimension: string }; Body: StandardUpdate }>(
    '/api/workbench/standards/:dimension', async (request, reply) => {
      const dim = request.params.dimension as WorkbenchStandardDimension;
      if (!VALID_STANDARD_DIMENSIONS.has(dim)) return reply.code(400).send({ error: 'Invalid standard dimension' });
      return saveStandard(dim, request.body ?? {}, workbenchActor(request));
    }
  );

  app.post<{ Params: { dimension: string }; Body: { expectedUpdatedAt?: string } }>(
    '/api/workbench/standards/:dimension/reset', async (request, reply) => {
      const def = DEFAULT_WORKBENCH_STANDARDS.find(d => d.dimension === request.params.dimension);
      if (!def) return reply.code(404).send({ error: 'Standard dimension not found' });
      return saveStandard(def.dimension, { ...def, enabled: true, expectedUpdatedAt: request.body?.expectedUpdatedAt },
        workbenchActor(request), true);
    }
  );

  // GET /api/projects/:id/effective-standards
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/effective-standards',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id, slug, name FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as
        | { id: string; slug: string; name: string }
        | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const standards = listWorkbenchStandards(app.db);
      const specCounts = app.db
        .prepare(
          `SELECT dimension, COUNT(*) AS cnt FROM project_standard_overrides s
           WHERE project_id=? AND kind IN (${PUBLIC_SPEC_KIND_SQL})
             AND (kind!='endpoint_theme' OR EXISTS (SELECT 1 FROM endpoints e WHERE e.project_id=s.project_id AND e.id=s.key))
           GROUP BY dimension`
        )
        .all(project.id);
      const counts = new Map(specCounts.map(row => [String(row.dimension), Number(row.cnt)]));

      return {
        project,
        standards: standards.map(s => ({
          ...s,
          projectOverrideCount: counts.get(s.dimension) ?? 0,
          projectOverrideSummary: `项目覆盖 ${counts.get(s.dimension) ?? 0} 项`,
        })),
      };
    }
  );
}
