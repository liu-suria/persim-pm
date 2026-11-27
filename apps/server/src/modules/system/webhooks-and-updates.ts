import { createHmac } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { outbound, readSystemProxyConfig } from '../../utils/outbound.js';
import { decryptSecretValue, encryptSecretValue } from '../../utils/secret-box.js';
import { workbenchVersion } from '../../version.js';

export const WEBHOOK_EVENT_TYPES = [
  '*',
  'release.published',
  'requirement.confirmed',
  'work_order.accepted',
  'backup.completed',
  'backup.failed',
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

export async function deliverSingleWebhook(
  db: DatabaseSync,
  row: OutboundWebhookRow,
  event: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; statusCode: number | null; latencyMs: number; message: string }> {
  const start = Date.now();
  const ts = nowIso();
  const bodyObj = { event, timestamp: ts, version: workbenchVersion, data: payload };
  const rawBody = JSON.stringify(bodyObj);
  const deliveryId = createId('whd');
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
      db.prepare('UPDATE outbound_webhooks SET last_status = NULL, last_error = ?, last_triggered_at = ? WHERE id = ?').run(msg, ts, row.id);
      return { ok: false, statusCode: null, latencyMs: Date.now() - start, message: msg };
    }
    if (secret) {
      headers['X-Persim-Signature'] = signWebhookPayload(secret, ts, rawBody);
    }
  }
  const sysProxy = row.use_proxy === 1 ? readSystemProxyConfig(db).proxyUrl : '';
  if (row.use_proxy === 1 && !sysProxy) {
    const msg = '该 Webhook 勾选了系统代理，但尚未配置系统代理地址';
    db.prepare('UPDATE outbound_webhooks SET last_status = NULL, last_error = ?, last_triggered_at = ? WHERE id = ?').run(msg, ts, row.id);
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
    db.prepare('UPDATE outbound_webhooks SET last_status = ?, last_error = ?, last_triggered_at = ? WHERE id = ?').run(
      res.status,
      res.ok ? '' : `HTTP ${res.status}`,
      ts,
      row.id
    );
    return {
      ok: res.ok,
      statusCode: res.status,
      latencyMs,
      message: res.ok ? `投递成功（HTTP ${res.status}）` : `目标返回 HTTP ${res.status}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg = err instanceof Error ? err.message : '投递失败';
    db.prepare('UPDATE outbound_webhooks SET last_status = NULL, last_error = ?, last_triggered_at = ? WHERE id = ?').run(
      msg.slice(0, 240),
      ts,
      row.id
    );
    return { ok: false, statusCode: null, latencyMs, message: msg };
  }
}

export async function dispatchOutboundWebhookEvent(
  db: DatabaseSync,
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  const rows = db.prepare('SELECT * FROM outbound_webhooks WHERE enabled = 1').all() as unknown as OutboundWebhookRow[];
  const matched = rows.filter((row) => {
    try {
      const events = JSON.parse(row.events_json) as string[];
      return Array.isArray(events) && (events.includes('*') || events.includes(event));
    } catch {
      return false;
    }
  });
  if (matched.length === 0) return;
  await Promise.allSettled(matched.map((row) => deliverSingleWebhook(db, row, event, payload)));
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
        events: (() => {
          try {
            return JSON.parse(r.events_json) as string[];
          } catch {
            return ['*'];
          }
        })(),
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
      app.db
        .prepare(
          `UPDATE outbound_webhooks
           SET name = ?, url = ?, secret_enc = ?, events_json = ?, use_proxy = ?, enabled = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(name, url, secretEnc, JSON.stringify(events), useProxy, enabled, now, id);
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

    const repo = (process.env.PERSIM_RELEASE_REPO || 'liu-suria/persim-pm').trim();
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
        error: err instanceof Error ? err.message : '检查更新失败',
      };
    }
  });
}
