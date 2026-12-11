import { scheduleBackgroundJob } from '../../utils/background-job.js';
import { afterCommit } from '../../db/connection.js';
import { createHmac } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { outbound, readSystemProxyConfig } from '../../utils/outbound.js';
import { decryptSecretValue, encryptSecretValue } from '../../utils/secret-box.js';
import { workbenchVersion } from '../../version.js';
import { envSetting, isTestRuntime } from '../../config/env.js';
import { parseJsonArray, parseJsonOr } from '../../utils/primitives.js';
import { errorText } from '@persim/shared';

const WEBHOOK_EVENT_TYPES = [
  '*',
  'release.published',
  'requirement.confirmed',
  'work_order.accepted',
  'backup.completed',
  'backup.failed',
  'digest.project_health',
  'ai.budget_warning',
  'system.webhook_test',
] as const;

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex')}`;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

interface OutboundWebhookRow {
  id: string;
  name: string;
  url: string;
  secret_enc: string;
  events_json: string;
  use_proxy: number;
  enabled: number;
  last_status: number | null;
  last_error: string;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

async function sendWebhook(
  db: DatabaseSync,
  row: OutboundWebhookRow,
  event: string,
  payload: Record<string, unknown>,
  deliveryIdOverride?: string
): Promise<{ ok: boolean; statusCode: number | null; latencyMs: number; message: string }> {
  const start = Date.now();
  const ts = nowIso();
  const bodyObj = { event, timestamp: ts, version: workbenchVersion, data: payload };
  const rawBody = JSON.stringify(bodyObj);
  const deliveryId = deliveryIdOverride || createId('whd');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': `persim-pm-webhook/${workbenchVersion}`,
    'X-Persim-Event': event,
    'X-Persim-Delivery-Id': deliveryId,
    'X-Persim-Timestamp': ts,
  };
  if (row.secret_enc) {
    let secret: string;
    try {
      secret = decryptSecretValue(row.secret_enc);
    } catch {
      const msg = 'Webhook 签名密钥无法解密，请检查 PERSIM_MASTER_KEY 配置，已中止无签名投递';
      return { ok: false, statusCode: null, latencyMs: Date.now() - start, message: msg };
    }
    if (secret) {
      headers['X-Persim-Signature'] = signWebhookPayload(secret, ts, rawBody);
    }
  }
  const sysProxy = row.use_proxy === 1 ? readSystemProxyConfig(db).proxyUrl : '';
  if (row.use_proxy === 1 && !sysProxy) {
    const msg = '该 Webhook 勾选了系统代理，但尚未配置系统代理地址';
    return { ok: false, statusCode: null, latencyMs: Date.now() - start, message: msg };
  }

  try {
    const res = await outbound.fetch(
      row.url,
      {
        method: 'POST',
        headers,
        body: rawBody,
        signal: AbortSignal.timeout(8000),
      },
      { proxyUrl: sysProxy || undefined, maxResponseBytes: 64 * 1024 }
    );
    const latencyMs = Date.now() - start;
    return {
      ok: res.ok,
      statusCode: res.status,
      latencyMs,
      message: res.ok ? `投递成功（HTTP ${res.status}）` : `目标返回 HTTP ${res.status}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg = errorText(err, '投递失败');
    return { ok: false, statusCode: null, latencyMs, message: msg };
  }
}

async function deliverSingleWebhook(db: DatabaseSync, row: OutboundWebhookRow, event: string,
  payload: Record<string,unknown>, deliveryIdOverride?: string) {
  const result = await sendWebhook(db,row,event,payload,deliveryIdOverride);
  if (!deliveryIdOverride) recordWebhookResult(db,row,result);
  return result;
}

function recordWebhookResult(db: DatabaseSync,row:OutboundWebhookRow,result:Awaited<ReturnType<typeof sendWebhook>>) {
  db.prepare('UPDATE outbound_webhooks SET last_status=?,last_error=?,last_triggered_at=? WHERE id=? AND updated_at=?')
    .run(result.statusCode,result.ok ? '' : result.message.slice(0,240),nowIso(),row.id,row.updated_at);
}

const RETRY_BACKOFF_SECONDS = [30, 120, 600, 1800, 3600];
const pendingWebhookFlushes = new Set<Promise<unknown>>();

export async function drainPendingWebhookFlushes(timeoutMs = 3000): Promise<void> {
  if (pendingWebhookFlushes.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled([...pendingWebhookFlushes]),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function processPendingWebhookDeliveries(db: DatabaseSync, limit = 10, onlyId: string | null = null): Promise<number> {
  if (!db.isOpen) return 0;
  const now = nowIso();
  db.prepare(`UPDATE outbound_webhook_deliveries SET status='failed',lease_token=NULL,next_retry_at=NULL,
    updated_at=?,last_error='投递进程中断且已达重试上限，请核对接收端结果'
    WHERE status='pending' AND lease_token IS NOT NULL AND next_retry_at<=? AND attempts>=max_attempts`).run(now,now);
  const pending = db
    .prepare(
      `SELECT d.id, d.webhook_id, d.event, d.payload_json, d.attempts, d.max_attempts,
              w.name, w.url, w.secret_enc, w.events_json, w.use_proxy, w.enabled,
              w.last_status, w.last_error, w.last_triggered_at, w.created_at, w.updated_at
       FROM outbound_webhook_deliveries d
       JOIN outbound_webhooks w ON w.id = d.webhook_id
       WHERE (? IS NULL OR d.id=?) AND d.status = 'pending' AND w.enabled = 1 AND (d.next_retry_at IS NULL OR d.next_retry_at <= ?)
       ORDER BY d.created_at ASC
       LIMIT ?`
    )
    .all(onlyId, onlyId, now, limit) as Array<{
    id: string;
    webhook_id: string;
    event: string;
    payload_json: string;
    attempts: number;
    max_attempts: number;
    name: string;
    url: string;
    secret_enc: string;
    events_json: string;
    use_proxy: number;
    enabled: number;
    last_status: number | null;
    last_error: string;
    last_triggered_at: string | null;
    created_at: string;
    updated_at: string;
  }>;

  if (pending.length === 0) return 0;

  // Atomically lease rows before network I/O so concurrent workers cannot double-deliver.
  const leaseToken = createId('lease');
  const leaseUntil = new Date(Date.now() + 60_000).toISOString();
  const claimStmt = db.prepare(
    `UPDATE outbound_webhook_deliveries
     SET next_retry_at = ?, updated_at = ?, lease_token = ?, attempts=attempts+1
     WHERE id = ? AND status = 'pending' AND attempts=? AND (next_retry_at IS NULL OR next_retry_at <= ?)
       AND EXISTS (SELECT 1 FROM outbound_webhooks w WHERE w.id=webhook_id AND w.enabled=1 AND w.updated_at=?)`
  );
  const claimed = pending.filter((item) => claimStmt.run(leaseUntil, now, leaseToken, item.id, item.attempts, now, item.updated_at).changes === 1);
  if (claimed.length === 0) return 0;

  await Promise.allSettled(
    claimed.map(async (item) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(item.payload_json) as Record<string, unknown>;
      } catch {
        payload = {};
      }
      const row: OutboundWebhookRow = {
        id: item.webhook_id,
        name: item.name,
        url: item.url,
        secret_enc: item.secret_enc,
        events_json: item.events_json,
        use_proxy: item.use_proxy,
        enabled: item.enabled,
        last_status: item.last_status,
        last_error: item.last_error,
        last_triggered_at: item.last_triggered_at,
        created_at: item.created_at,
        updated_at: item.updated_at,
      };
      const nextAttempt = item.attempts + 1;
      const res = await deliverSingleWebhook(db, row, item.event, payload, item.id);
      if (!db.isOpen) return;
      const ts = nowIso();
      const status = res.ok ? 'delivered' : nextAttempt >= item.max_attempts ? 'failed' : 'pending';
      const delaySec = RETRY_BACKOFF_SECONDS[Math.min(nextAttempt - 1, RETRY_BACKOFF_SECONDS.length - 1)]!;
      const retryAt = status === 'pending' ? new Date(Date.now() + delaySec * 1000).toISOString() : null;
      const settled = db.prepare(`UPDATE outbound_webhook_deliveries SET status=?, last_status_code=?, last_error=?,
        next_retry_at=?, delivered_at=?, updated_at=?, lease_token=NULL
        WHERE id=? AND status='pending' AND lease_token=?`)
        .run(status,res.statusCode,res.ok ? '' : res.message.slice(0,240),retryAt,res.ok ? ts : null,ts,item.id,leaseToken);
      if (settled.changes) recordWebhookResult(db,row,res);
    })
  );

  return claimed.length;
}

export function enqueueOutboundWebhookEvent(
  db: DatabaseSync,
  event: string,
  payload: Record<string, unknown>
): number {
  const rows = db.prepare('SELECT * FROM outbound_webhooks WHERE enabled = 1').all() as unknown as OutboundWebhookRow[];
  const matched = rows.filter((row) => {
    const events = parseJsonArray<string>(row.events_json);
    return events.includes('*') || events.includes(event);
  });
  if (matched.length === 0) return 0;

  const ts = nowIso();
  const payloadJson = JSON.stringify(payload);
  const insertStmt = db.prepare(
    `INSERT INTO outbound_webhook_deliveries
     (id, webhook_id, event, payload_json, status, attempts, max_attempts, next_retry_at, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', 0, 5, ?, '', ?, ?)`
  );
  for (const row of matched) {
    insertStmt.run(createId('whd'), row.id, event, payloadJson, ts, ts, ts);
  }
  return matched.length;
}

export function queueTransactionalWebhook(db: DatabaseSync, event: string, payload: Record<string,unknown>) {
  const count = enqueueOutboundWebhookEvent(db,event,payload);
  if (count) {
    afterCommit(db, () => {
      if (!db.isOpen) return;
      const flush = processPendingWebhookDeliveries(db, count).catch(() => {});
      pendingWebhookFlushes.add(flush);
      void flush.finally(() => {
        pendingWebhookFlushes.delete(flush);
      });
    });
  }
}

export async function dispatchOutboundWebhookEvent(db: DatabaseSync, event: string, payload: Record<string, unknown>): Promise<void> {
  const count = enqueueOutboundWebhookEvent(db, event, payload);
  if (count) await processPendingWebhookDeliveries(db, count + 5);
}

let updateCache: {
  checkedAt: number;
  result: {
    currentVersion: string;
    latestVersion: string | null;
    hasUpdate: boolean;
    releaseUrl: string | null;
    publishedAt: string | null;
    checkedAt: string;
    error?: string;
  };
} | null = null;

export async function registerWebhooksAndUpdateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/webhooks', async () => {
    const rows = app.db
      .prepare('SELECT * FROM outbound_webhooks ORDER BY created_at DESC')
      .all() as unknown as OutboundWebhookRow[];
    return {
      eventTypes: WEBHOOK_EVENT_TYPES,
      webhooks: rows.map((r) => ({
        id: r.id,
        name: r.name,
        url: r.url,
        hasSecret: Boolean(r.secret_enc),
        events: parseJsonOr<string[]>(r.events_json, ['*']),
        useProxy: r.use_proxy === 1,
        enabled: r.enabled === 1,
        lastStatus: r.last_status,
        lastError: r.last_error,
        lastTriggeredAt: r.last_triggered_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    };
  });

  app.post<{
    Body: {
      id?: string;
      name?: string;
      url?: string;
      secret?: string;
      events?: string[];
      useProxy?: boolean;
      enabled?: boolean;
    };
  }>('/api/system/webhooks', async (request, reply) => {
    const body = request.body ?? {};
    const name = String(body.name ?? '').trim().slice(0, 80);
    const url = String(body.url ?? '').trim();
    if (!name) return reply.code(400).send({ error: '请填写 Webhook 名称' });
    if (!/^https?:\/\/[^/\s]+/i.test(url)) return reply.code(400).send({ error: '请填写有效的 http:// 或 https:// Webhook URL' });
    const events = Array.isArray(body.events) && body.events.length > 0
      ? body.events.map((e) => String(e).trim()).filter(Boolean).slice(0, 20)
      : ['*'];
    const useProxy = body.useProxy === true ? 1 : 0;
    const enabled = body.enabled === false ? 0 : 1;
    const now = nowIso();
    const actor = workbenchActor(request, undefined, 'admin');

    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : createId('whk');
    const existing = app.db.prepare('SELECT * FROM outbound_webhooks WHERE id = ?').get(id) as OutboundWebhookRow | undefined;

    let secretEnc = existing?.secret_enc ?? '';
    if (typeof body.secret === 'string') {
      const trimmedSecret = body.secret.trim();
      if (trimmedSecret && trimmedSecret !== '****') {
        secretEnc = encryptSecretValue(trimmedSecret);
      } else if (trimmedSecret === '') {
        secretEnc = '';
      }
    }

    if (existing) {
      const nextEventsJson = JSON.stringify(events);
      const targetChanged = existing.url !== url || existing.events_json !== nextEventsJson;
      app.db
        .prepare(
          `UPDATE outbound_webhooks
           SET name = ?, url = ?, secret_enc = ?, events_json = ?, use_proxy = ?, enabled = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(name, url, secretEnc, nextEventsJson, useProxy, enabled, now, id);
      if (targetChanged) {
        app.db
          .prepare(
            `UPDATE outbound_webhook_deliveries
             SET status = 'failed', lease_token=NULL, last_error = 'Webhook 目标或订阅事件已变更，已取消旧队列', next_retry_at = NULL, updated_at = ?
             WHERE webhook_id = ? AND status = 'pending'`
          )
          .run(now, id);
      }
    } else {
      app.db
        .prepare(
          `INSERT INTO outbound_webhooks (id, name, url, secret_enc, events_json, use_proxy, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, name, url, secretEnc, JSON.stringify(events), useProxy, enabled, now, now);
    }

    logAudit(app.db, {
      actor,
      action: 'system.webhook_saved',
      entityType: 'outbound_webhook',
      entityId: id,
      payload: { name, events, enabled: enabled === 1 },
    });

    return reply.code(existing ? 200 : 201).send({ ok: true, id });
  });

  app.delete<{ Params: { id: string } }>('/api/system/webhooks/:id', async (request, reply) => {
    const id = request.params.id.trim();
    const info = app.db.prepare('DELETE FROM outbound_webhooks WHERE id = ?').run(id);
    if (!info.changes) return reply.code(404).send({ error: '未找到对应的 Webhook' });
    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.webhook_deleted',
      entityType: 'outbound_webhook',
      entityId: id,
      payload: {},
    });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/system/webhooks/:id/test', async (request, reply) => {
    const row = app.db.prepare('SELECT * FROM outbound_webhooks WHERE id = ?').get(request.params.id.trim()) as
      | OutboundWebhookRow
      | undefined;
    if (!row) return reply.code(404).send({ error: '未找到对应的 Webhook' });
    return deliverSingleWebhook(app.db, row, 'system.webhook_test', {
      message: 'Persim PM Webhook 连通性测试',
      webhookId: row.id,
      webhookName: row.name,
    });
  });

  app.get<{ Querystring: { force?: string } }>('/api/system/update-check', async (request) => {
    const force = request.query.force === '1';
    if (!force && updateCache && Date.now() - updateCache.checkedAt < 15 * 60 * 1000) {
      return updateCache.result;
    }

    const repo = envSetting('releaseRepo') ?? 'liu-suria/persim-pm';
    if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
      return {
        currentVersion: workbenchVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: null,
        publishedAt: null,
        checkedAt: nowIso(),
        error: '无效的 Release 仓库配置',
      };
    }

    const proxyCfg = readSystemProxyConfig(app.db);
    const activeProxy = proxyCfg.proxyForGithub && proxyCfg.proxyUrl ? proxyCfg.proxyUrl : undefined;
    const checkedAt = nowIso();
    try {
      const res = await outbound.fetch(
        `https://api.github.com/repos/${repo}/releases/latest`,
        {
          method: 'GET',
          headers: {
            'User-Agent': `persim-pm/${workbenchVersion}`,
            Accept: 'application/vnd.github+json',
          },
          signal: AbortSignal.timeout(8000),
        },
        { httpsOnly: true, proxyUrl: activeProxy, maxResponseBytes: 256 * 1024 }
      );
      if (!res.ok) {
        return {
          currentVersion: workbenchVersion,
          latestVersion: null,
          hasUpdate: false,
          releaseUrl: `https://github.com/${repo}/releases`,
          publishedAt: null,
          checkedAt,
          error: `GitHub API 返回 HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { tag_name?: string; html_url?: string; published_at?: string };
      const latestVersion = String(data.tag_name ?? '').replace(/^v/i, '') || null;
      const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, workbenchVersion) > 0);
      const result = {
        currentVersion: workbenchVersion,
        latestVersion,
        hasUpdate,
        releaseUrl: typeof data.html_url === 'string' ? data.html_url : `https://github.com/${repo}/releases`,
        publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
        checkedAt,
      };
      updateCache = { checkedAt: Date.now(), result };
      return result;
    } catch (err) {
      return {
        currentVersion: workbenchVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: `https://github.com/${repo}/releases`,
        publishedAt: null,
        checkedAt,
        error: errorText(err, '检查更新失败'),
      };
    }
  });

  app.get<{ Querystring: { limit?: string } }>('/api/system/webhooks/deliveries', async (request) => {
    const limit = Math.max(1, Math.min(100, Number(request.query.limit ?? 40) || 40));
    const rows = app.db
      .prepare(
        `SELECT d.id, d.webhook_id, w.name AS webhook_name, w.url AS webhook_url, d.event,
                d.status, d.attempts, d.max_attempts, d.next_retry_at, d.last_status_code,
                (w.enabled=1 AND d.status!='delivered' AND d.last_error!='Webhook 目标或订阅事件已变更，已取消旧队列'
                AND (d.lease_token IS NULL OR d.next_retry_at<=?)) AS can_retry,
                d.last_error, d.created_at, d.updated_at, d.delivered_at
         FROM outbound_webhook_deliveries d
         LEFT JOIN outbound_webhooks w ON w.id = d.webhook_id
         ORDER BY d.created_at DESC
         LIMIT ?`
      )
      .all(nowIso(),limit) as Array<{
      can_retry: number;
      id: string;
      webhook_id: string;
      webhook_name: string | null;
      webhook_url: string | null;
      event: string;
      status: string;
      attempts: number;
      max_attempts: number;
      next_retry_at: string | null;
      last_status_code: number | null;
      last_error: string;
      created_at: string;
      updated_at: string;
      delivered_at: string | null;
    }>;
    return {
      deliveries: rows.map((r) => ({
        id: r.id,
        webhookId: r.webhook_id,
        webhookName: r.webhook_name ?? '(已删除)',
        webhookUrl: r.webhook_url ?? '',
        event: r.event,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
        canRetry: Boolean(r.can_retry),
        nextRetryAt: r.next_retry_at,
        lastStatusCode: r.last_status_code,
        lastError: r.last_error,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deliveredAt: r.delivered_at,
      })),
    };
  });

  app.post<{ Params: { id: string } }>('/api/system/webhooks/deliveries/:id/retry', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM outbound_webhook_deliveries WHERE id = ?')
      .get(request.params.id);
    if (!existing) return reply.code(404).send({ error: '投递记录不存在' });
    const now = nowIso();
    const ready = app.db.prepare(`UPDATE outbound_webhook_deliveries
      SET status='pending', next_retry_at=?, updated_at=?, lease_token=NULL
      WHERE id=? AND status!='delivered' AND last_error!='Webhook 目标或订阅事件已变更，已取消旧队列'
        AND (lease_token IS NULL OR next_retry_at<=?)
        AND EXISTS (SELECT 1 FROM outbound_webhooks WHERE id=webhook_id AND enabled=1)`)
      .run(now,now,request.params.id,now);
    if (!ready.changes) return reply.code(409).send({error:'投递正在执行、已完成或已取消，请刷新记录'});
    await processPendingWebhookDeliveries(app.db,1,request.params.id);
    const updated = app.db
      .prepare('SELECT status, attempts, last_status_code, last_error, delivered_at FROM outbound_webhook_deliveries WHERE id = ?')
      .get(request.params.id) as
      | { status: string; attempts: number; last_status_code: number | null; last_error: string; delivered_at: string | null }
      | undefined;
    return { ok: true, delivery: updated };
  });

  // Periodic background retry processor for pending webhook outbox deliveries
  if (!isTestRuntime()) {
    scheduleBackgroundJob(app, 'webhook delivery retry', 60_000, () => processPendingWebhookDeliveries(app.db, 10));
  }
}
