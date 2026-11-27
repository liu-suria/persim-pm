import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { dispatchOutboundWebhookEvent } from './webhooks-and-updates.js';

export interface ProjectHealthDigestConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  staleDays: number;
  dispatchWebhooks: boolean;
  lastRunAt: string | null;
}

const SETTING_KEY = 'project_health_digest_config';

const DEFAULT_CONFIG: ProjectHealthDigestConfig = {
  enabled: false,
  frequency: 'daily',
  staleDays: 7,
  dispatchWebhooks: true,
  lastRunAt: null
};

export function readDigestConfig(db: DatabaseSync): ProjectHealthDigestConfig {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(SETTING_KEY) as
    | { value: string }
    | undefined;
  if (!row) return { ...DEFAULT_CONFIG };
  try {
    const parsed = JSON.parse(row.value) as Partial<ProjectHealthDigestConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      frequency: parsed.frequency === 'weekly' ? 'weekly' : 'daily',
      staleDays: Math.max(1, Math.min(90, Number(parsed.staleDays) || 7)),
      dispatchWebhooks: parsed.dispatchWebhooks !== false,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeDigestConfig(db: DatabaseSync, config: ProjectHealthDigestConfig): void {
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(SETTING_KEY, JSON.stringify(config), nowIso());
}

export function buildProjectHealthDigest(db: DatabaseSync, staleDays: number) {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400 * 1000).toISOString();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400 * 1000).toISOString();
  const staleCutoff = new Date(now.getTime() - staleDays * 86400 * 1000).toISOString();

  const activeProjects = (
    db.prepare(`SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND status = 'active'`).get() as { n: number }
  ).n;
  const recentConfirmedReqs = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM requirements WHERE deleted_at IS NULL AND confirmed_at >= ?`)
      .get(sevenDaysAgo) as { n: number }
  ).n;
  const staleWorkOrders = db
    .prepare(
      `SELECT w.id, w.title, w.status, w.updated_at, p.name AS project_name
       FROM work_orders w
       JOIN projects p ON p.id = w.project_id
       WHERE p.deleted_at IS NULL
         AND w.status IN ('open', 'in_progress', 'awaiting_review', 'rework')
         AND w.updated_at <= ?
       ORDER BY w.updated_at ASC
       LIMIT 20`
    )
    .all(staleCutoff) as Array<{ id: string; title: string; status: string; updated_at: string; project_name: string }>;

  const openAnnotations = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM annotations a
         JOIN projects p ON p.id = a.project_id
         WHERE p.deleted_at IS NULL AND a.status = 'open'`
      )
      .get() as { n: number }
  ).n;

  let aiCalls30d = 0;
  let aiTokens30d = 0;
  try {
    const aiRow = db
      .prepare(`SELECT COUNT(*) AS calls, COALESCE(SUM(total_tokens), 0) AS tokens FROM ai_usage_logs WHERE created_at >= ?`)
      .get(thirtyDaysAgo) as { calls: number; tokens: number };
    aiCalls30d = aiRow.calls;
    aiTokens30d = aiRow.tokens;
  } catch {
    // Table optional in legacy DBs
  }

  const generatedAt = nowIso();
  const lines = [
    `# Persim PM 项目健康巡检日报（${generatedAt.slice(0, 10)}）`,
    `- 活跃项目数：**${activeProjects}**`,
    `- 近 7 天定稿需求：**${recentConfirmedReqs}** 条`,
    `- 待处理评审批注：**${openAnnotations}** 条`,
    `- 超 ${staleDays} 天未更新工单：**${staleWorkOrders.length}** 条`,
    `- 近 30 天 AI 调用：**${aiCalls30d}** 次（共 **${aiTokens30d.toLocaleString()}** tokens）`
  ];
  if (staleWorkOrders.length > 0) {
    lines.push('', '## 滞留工单清单');
    for (const wo of staleWorkOrders.slice(0, 10)) {
      lines.push(`- [${wo.project_name}] ${wo.title}（${wo.status} · 更新于 ${wo.updated_at.slice(0, 10)}）`);
    }
  }

  return {
    generatedAt,
    metrics: {
      activeProjects,
      recentConfirmedReqs,
      openAnnotations,
      staleWorkOrdersCount: staleWorkOrders.length,
      aiCalls30d,
      aiTokens30d
    },
    staleWorkOrders,
    markdown: lines.join('\n')
  };
}

export async function registerDigestRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/digest-config', async () => {
    return readDigestConfig(app.db);
  });

  app.put<{ Body: Partial<ProjectHealthDigestConfig> }>('/api/system/digest-config', async (request) => {
    const cur = readDigestConfig(app.db);
    const next: ProjectHealthDigestConfig = {
      enabled: request.body?.enabled !== undefined ? Boolean(request.body.enabled) : cur.enabled,
      frequency: request.body?.frequency === 'weekly' ? 'weekly' : request.body?.frequency === 'daily' ? 'daily' : cur.frequency,
      staleDays:
        request.body?.staleDays !== undefined
          ? Math.max(1, Math.min(90, Number(request.body.staleDays) || 7))
          : cur.staleDays,
      dispatchWebhooks:
        request.body?.dispatchWebhooks !== undefined ? Boolean(request.body.dispatchWebhooks) : cur.dispatchWebhooks,
      lastRunAt: cur.lastRunAt
    };
    writeDigestConfig(app.db, next);
    logAudit(app.db, {
      projectId: null,
      actor: workbenchActor(request),
      action: 'system.digest_config_updated',
      entityType: 'system',
      entityId: SETTING_KEY,
      payload: next as unknown as Record<string, unknown>
    });
    return next;
  });

  app.post<{ Body?: { dispatchWebhooks?: boolean; staleDays?: number } }>('/api/system/digest/run', async (request) => {
    const cfg = readDigestConfig(app.db);
    const staleDays = Math.max(1, Math.min(90, Number(request.body?.staleDays) || cfg.staleDays));
    const digest = buildProjectHealthDigest(app.db, staleDays);
    const shouldDispatch = request.body?.dispatchWebhooks ?? cfg.dispatchWebhooks;

    if (shouldDispatch) {
      await dispatchOutboundWebhookEvent(app.db, 'digest.project_health', {
        generatedAt: digest.generatedAt,
        metrics: digest.metrics,
        markdown: digest.markdown
      });
    }

    writeDigestConfig(app.db, { ...cfg, lastRunAt: digest.generatedAt });
    return { ...digest, webhookDispatched: shouldDispatch };
  });
}
