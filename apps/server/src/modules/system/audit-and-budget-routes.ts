import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { routedPath } from '../isolation/route-policy.js';

export interface AiModelPricing {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

export interface AiBudgetConfig {
  monthlyBudgetUsd: number;
  warnThresholdPct: number;
  autoDegradeModelId: string;
  pricingPer1MTokens: Record<string, AiModelPricing>;
}

const BUDGET_SETTING_KEY = 'ai_cost_budget_config';

const DEFAULT_BUDGET_CONFIG: AiBudgetConfig = {
  monthlyBudgetUsd: 50,
  warnThresholdPct: 80,
  autoDegradeModelId: '',
  pricingPer1MTokens: {
    default: { inputUsdPer1M: 0.5, outputUsdPer1M: 1.5 }
  }
};

export function readAiBudgetConfig(db: DatabaseSync): AiBudgetConfig {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(BUDGET_SETTING_KEY) as
    | { value: string }
    | undefined;
  if (!row) return { ...DEFAULT_BUDGET_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<AiBudgetConfig>;
    return {
      monthlyBudgetUsd: Math.max(0, Number(parsed.monthlyBudgetUsd ?? 50)),
      warnThresholdPct: Math.max(10, Math.min(100, Number(parsed.warnThresholdPct ?? 80))),
      autoDegradeModelId: typeof parsed.autoDegradeModelId === 'string' ? parsed.autoDegradeModelId.trim() : '',
      pricingPer1MTokens:
        parsed.pricingPer1MTokens && typeof parsed.pricingPer1MTokens === 'object'
          ? parsed.pricingPer1MTokens
          : DEFAULT_BUDGET_CONFIG.pricingPer1MTokens
    };
  } catch {
    return { ...DEFAULT_BUDGET_CONFIG };
  }
}

export function computeMonthlyAiSpend(db: DatabaseSync, config: AiBudgetConfig) {
  const now = new Date();
  const monthStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01T00:00:00.000Z`;
  let rows: Array<{ model: string; calls: number; prompt_tokens: number; completion_tokens: number }> = [];
  try {
    rows = db
      .prepare(
        `SELECT model, COUNT(*) AS calls,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens
         FROM ai_usage_logs
         WHERE created_at >= ?
         GROUP BY model
         ORDER BY prompt_tokens + completion_tokens DESC`
      )
      .all(monthStart) as typeof rows;
  } catch {
    rows = [];
  }

  const fallbackPricing = config.pricingPer1MTokens.default ?? { inputUsdPer1M: 0.5, outputUsdPer1M: 1.5 };
  let totalUsd = 0;
  const byModel = rows.map(r => {
    const p = config.pricingPer1MTokens[r.model] ?? fallbackPricing;
    const costUsd = (r.prompt_tokens / 1_000_000) * p.inputUsdPer1M + (r.completion_tokens / 1_000_000) * p.outputUsdPer1M;
    totalUsd += costUsd;
    return {
      model: r.model,
      calls: r.calls,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      estimatedUsd: Number(costUsd.toFixed(4))
    };
  });

  const roundedTotal = Number(totalUsd.toFixed(4));
  const usedPct = config.monthlyBudgetUsd > 0 ? Number(((roundedTotal / config.monthlyBudgetUsd) * 100).toFixed(1)) : 0;
  const status: 'ok' | 'warning' | 'exceeded' =
    config.monthlyBudgetUsd > 0 && roundedTotal >= config.monthlyBudgetUsd
      ? 'exceeded'
      : config.monthlyBudgetUsd > 0 && usedPct >= config.warnThresholdPct
        ? 'warning'
        : 'ok';

  return {
    monthStart,
    estimatedMonthlyUsd: roundedTotal,
    usedPct,
    status,
    shouldDegrade: status === 'exceeded' && Boolean(config.autoDegradeModelId),
    byModel
  };
}

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PROJECT_ROUTE_RE = /^\/api\/projects\/([^/]+)(?:\/(.*))?$/;
const FLAT_ENTITY_ROUTE_RE = /^\/api\/(requirements|pages|work-orders|annotations)\/([^/]+)(?:\/.*)?$/;
const DRAFT_ROUTE_RE = /^\/api\/drafts\/([^/]+)\/([^/]+)(?:\/.*)?$/;

function resolveFlatEntityProjectId(db: DatabaseSync, pathOnly: string): string | null {
  const m = FLAT_ENTITY_ROUTE_RE.exec(pathOnly);
  if (m) {
    const resource = m[1]!;
    const entityId = decodeURIComponent(m[2]!);
    const table =
      resource === 'requirements'
        ? 'requirements'
        : resource === 'pages'
          ? 'pages'
          : resource === 'work-orders'
            ? 'work_orders'
            : 'annotations';
    const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(entityId) as { project_id: string } | undefined;
    return row?.project_id ?? null;
  }
  const dm = DRAFT_ROUTE_RE.exec(pathOnly);
  if (dm) {
    const entityType = decodeURIComponent(dm[1]!);
    const entityId = decodeURIComponent(dm[2]!);
    const table = entityType.startsWith('page') ? 'pages' : 'requirements';
    const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(entityId) as { project_id: string } | undefined;
    return row?.project_id ?? null;
  }
  return null;
}

export async function registerAuditArchiveAndBudgetRoutes(app: FastifyInstance): Promise<void> {
  // Readonly archive write-guard: rejects mutations against archived projects (project-nested & flat entity routes).
  app.addHook('preHandler', async (request, reply) => {
    if (!MUTATION_METHODS.has(request.method.toUpperCase())) return;
    const pathOnly = routedPath(request);
    let projectRef: string | null = null;
    const m = PROJECT_ROUTE_RE.exec(pathOnly);
    if (m) {
      const rest = m[2] ?? '';
      if (rest === 'archive-readonly') return;
      projectRef = decodeURIComponent(m[1]!);
    } else {
      projectRef = resolveFlatEntityProjectId(app.db, pathOnly);
    }
    if (!projectRef) return;
    const row = app.db
      .prepare('SELECT status FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
      .get(projectRef, projectRef) as { status: string } | undefined;
    if (row?.status === 'archived') {
      return reply.code(423).send({ error: '该项目已处于只读归档状态，禁止写入修改；如需继续编辑请先解除归档。' });
    }
  });

  app.post<{ Params: { id: string }; Body: { archived?: boolean } }>(
    '/api/projects/:id/archive-readonly',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id, name, status FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as { id: string; name: string; status: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const nextStatus = request.body?.archived === false ? 'active' : 'archived';
      const ts = nowIso();
      app.db.prepare('UPDATE projects SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, ts, project.id);
      logAudit(app.db, {
        projectId: project.id,
        actor: workbenchActor(request),
        action: nextStatus === 'archived' ? 'project.archived_readonly' : 'project.unarchived',
        entityType: 'project',
        entityId: project.id,
        payload: { previousStatus: project.status, status: nextStatus }
      });

      return { id: project.id, status: nextStatus, archived: nextStatus === 'archived' };
    }
  );

  app.get<{
    Querystring: {
      actor?: string;
      projectId?: string;
      action?: string;
      from?: string;
      to?: string;
      limit?: string;
      format?: string;
    };
  }>('/api/system/audit-logs', async (request, reply) => {
    const q = request.query ?? {};
    const conditions: string[] = [];
    const params: Array<string | number | null> = [];
    if (q.actor?.trim()) {
      conditions.push('actor LIKE ?');
      params.push(`%${q.actor.trim()}%`);
    }
    if (q.projectId?.trim()) {
      conditions.push('project_id = ?');
      params.push(q.projectId.trim());
    }
    if (q.action?.trim()) {
      conditions.push('action LIKE ?');
      params.push(`%${q.action.trim()}%`);
    }
    if (q.from?.trim()) {
      conditions.push('created_at >= ?');
      params.push(q.from.trim());
    }
    if (q.to?.trim()) {
      conditions.push('created_at <= ?');
      params.push(q.to.trim());
    }
    const limit = Math.max(1, Math.min(500, Number(q.limit) || 100));
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = app.db
      .prepare(
        `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
         FROM audit_logs
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params, limit) as Array<{
      id: string;
      project_id: string | null;
      actor: string;
      action: string;
      entity_type: string;
      entity_id: string;
      payload_json: string;
      created_at: string;
    }>;

    if (q.format === 'csv') {
      const header = ['created_at', 'actor', 'project_id', 'action', 'entity_type', 'entity_id', 'payload_json'].join(',');
      const body = rows.map(r =>
        [r.created_at, r.actor, r.project_id ?? '', r.action, r.entity_type, r.entity_id, r.payload_json].map(csvCell).join(',')
      );
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="persim-audit-logs.csv"');
      return `${header}\n${body.join('\n')}`;
    }

    return { items: rows, count: rows.length };
  });

  app.get('/api/system/ai-budget', async () => {
    const config = readAiBudgetConfig(app.db);
    const spend = computeMonthlyAiSpend(app.db, config);
    return { config, spend };
  });

  app.put<{ Body: Partial<AiBudgetConfig> }>('/api/system/ai-budget', async (request) => {
    const cur = readAiBudgetConfig(app.db);
    const next: AiBudgetConfig = {
      monthlyBudgetUsd:
        request.body?.monthlyBudgetUsd !== undefined
          ? Math.max(0, Number(request.body.monthlyBudgetUsd) || 0)
          : cur.monthlyBudgetUsd,
      warnThresholdPct:
        request.body?.warnThresholdPct !== undefined
          ? Math.max(10, Math.min(100, Number(request.body.warnThresholdPct) || 80))
          : cur.warnThresholdPct,
      autoDegradeModelId:
        request.body?.autoDegradeModelId !== undefined
          ? String(request.body.autoDegradeModelId).trim()
          : cur.autoDegradeModelId,
      pricingPer1MTokens:
        request.body?.pricingPer1MTokens && typeof request.body.pricingPer1MTokens === 'object'
          ? request.body.pricingPer1MTokens
          : cur.pricingPer1MTokens
    };
    app.db
      .prepare(
        `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(BUDGET_SETTING_KEY, JSON.stringify(next), nowIso());
    logAudit(app.db, {
      projectId: null,
      actor: workbenchActor(request),
      action: 'system.ai_budget_updated',
      entityType: 'system',
      entityId: BUDGET_SETTING_KEY,
      payload: { monthlyBudgetUsd: next.monthlyBudgetUsd, warnThresholdPct: next.warnThresholdPct }
    });
    return { config: next, spend: computeMonthlyAiSpend(app.db, next) };
  });
}
