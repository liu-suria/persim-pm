import { scheduleBackgroundJob } from '../../utils/background-job.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { enqueueOutboundWebhookEvent } from './webhooks-and-updates.js';
import { getJsonSystemSetting, setJsonSystemSetting } from '../../utils/system-settings.js';
import { runTransaction } from '../../db/connection.js';
import { clampInt } from '../../utils/primitives.js';

export interface ProjectHealthDigestConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  staleDays: number;
  dispatchWebhooks: boolean;
  lastRunAt: string | null;
}

const SETTING_KEY = 'project_health_digest_config';

export function readDigestConfig(db: DatabaseSync): ProjectHealthDigestConfig {
  const parsed = getJsonSystemSetting<Partial<ProjectHealthDigestConfig>>(db, SETTING_KEY, {});
  return {
    enabled: Boolean(parsed.enabled),
    frequency: parsed.frequency === 'weekly' ? 'weekly' : 'daily',
    staleDays: clampInt(parsed.staleDays, 1, 90, 7),
    dispatchWebhooks: parsed.dispatchWebhooks !== false,
    lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null
  };
}

export function writeDigestConfig(db: DatabaseSync, config: ProjectHealthDigestConfig): void {
  setJsonSystemSetting(db, SETTING_KEY, config);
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
      .prepare(`SELECT COUNT(*) AS n FROM requirements r
                JOIN projects p ON p.id = r.project_id
                WHERE p.deleted_at IS NULL AND r.deleted_at IS NULL AND r.confirmed_at >= ?`)
      .get(sevenDaysAgo) as { n: number }
  ).n;
  const staleRows = db
    .prepare(
      `SELECT w.id, w.title, w.status, w.updated_at, p.name AS project_name, COUNT(*) OVER () AS total
       FROM work_orders w
       JOIN projects p ON p.id = w.project_id
       WHERE p.deleted_at IS NULL
         AND w.status IN ('open', 'in_progress', 'submitted', 'awaiting_review', 'rework')
         AND w.updated_at <= ?
       ORDER BY w.updated_at ASC
       LIMIT 20`
    )
    .all(staleCutoff) as Array<{ id: string; title: string; status: string; updated_at: string; project_name: string; total: number }>;
  const staleWorkOrdersCount = staleRows[0]?.total ?? 0;
  const staleWorkOrders = staleRows.map(({ total, ...row }) => row);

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
    `- 超 ${staleDays} 天未更新工单：**${staleWorkOrdersCount}** 条`,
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
      staleWorkOrdersCount,
      aiCalls30d,
      aiTokens30d
    },
    staleWorkOrders,
    markdown: lines.join('\n')
  };
}

export function runHealthDigest(db: DatabaseSync, manual?: { dispatchWebhooks?: boolean; staleDays?: number }) {
  return runTransaction(db, () => {
    const config = readDigestConfig(db);
    const interval = (config.frequency === 'weekly' ? 7 : 1) * 86_400_000;
    if (!manual && (!config.enabled || (config.lastRunAt && Date.now() < Date.parse(config.lastRunAt) + interval))) return null;

    const digest = buildProjectHealthDigest(db, clampInt(manual?.staleDays, 1, 90, config.staleDays));
    const queued = (manual?.dispatchWebhooks ?? config.dispatchWebhooks)
      ? enqueueOutboundWebhookEvent(db, 'digest.project_health', {
          generatedAt: digest.generatedAt, metrics: digest.metrics, markdown: digest.markdown
        })
      : 0;
    writeDigestConfig(db, { ...config, lastRunAt: digest.generatedAt });
    return { ...digest, webhookDispatched: queued > 0 };
  });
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
    return runHealthDigest(app.db, request.body ?? {});
  });

  // Checked every minute; runHealthDigest itself decides whether a digest is due.
  app.addHook('onReady', async () => {
    try { runHealthDigest(app.db); }
    catch (err) { app.log.error({ err }, 'health digest failed'); }
  });
  scheduleBackgroundJob(app, 'health digest', 60_000, () => runHealthDigest(app.db));
}
