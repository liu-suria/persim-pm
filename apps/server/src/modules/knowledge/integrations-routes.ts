import { outbound, readSystemProxyConfig } from '../../utils/outbound.js';
import type { FastifyInstance } from 'fastify';
import type { IntegrationResponse, IntegrationTestResponse, IntegrationsListResponse, OkResponse } from '@persim/shared';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { encryptSecretValue } from '../../utils/secret-box.js';
import {
  type AuditLogRow,
  BUILTIN_KNOWLEDGE_RULES,
  type IntegrationRow,
  type KnowledgeCategory,
  type KnowledgeRuleRow,
  type KnowledgeScope,
  type LessonStatus,
  type RuleVersionRow,
  SECRET_KEY_PATTERN,
  VALID_CATEGORIES,
  VALID_LESSON_STATUSES,
  VALID_SCOPES,
  type WorkOrderLessonRow,
  buildWorkbenchSkillMarkdown,
  ensureBaselineRuleVersion,
  mapAuditRow,
  mapIntegrationRow,
  mapLessonRow,
  mapRuleRow,
  mapRuleVersionRow,
  maskSecretString,
  maskSecretsDeep,
  pickConfigString,
  preserveMaskedSecrets,
  safeParseObject,
  snapshotRuleVersion,
  tryParseEncryptedObject,
} from './knowledge-service.js';

export async function registerIntegrationRoutes(app: FastifyInstance): Promise<void> {
  // ── 2. Integrations (with secret masking) ───────────────────────────────────

  app.get<{ Querystring: { projectId?: string } }>('/api/integrations', async request => {
    const projectId = request.query?.projectId?.trim();
    const rows = projectId
      ? (app.db
          .prepare(
            `SELECT id, project_id, provider, name, config_json, enabled, updated_at
             FROM integrations
             WHERE project_id = ?
             ORDER BY updated_at DESC, id DESC`
          )
          .all(projectId) as unknown as IntegrationRow[])
      : (app.db
          .prepare(
            `SELECT id, project_id, provider, name, config_json, enabled, updated_at
             FROM integrations
             ORDER BY updated_at DESC, id DESC`
          )
          .all() as unknown as IntegrationRow[]);

    return { integrations: rows.map(mapIntegrationRow) } satisfies IntegrationsListResponse;
  });

  app.post<{
    Body: {
      id?: string;
      kind?: string;
      provider?: string;
      name?: string;
      config?: Record<string, unknown>;
      enabled?: boolean;
      projectId?: string | null;
    };
  }>('/api/integrations', async (request, reply) => {
    const body = request.body ?? {};
    const kind = String(body.kind ?? body.provider ?? '').trim();
    const name = String(body.name ?? '').trim();
    if (!kind) {
      return reply.code(400).send({ error: 'Integration kind is required' });
    }
    if (!name) {
      return reply.code(400).send({ error: 'Integration name is required' });
    }

    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;
    if (projectId) {
      const proj = app.db
        .prepare('SELECT id FROM projects WHERE id = ?')
        .get(projectId) as { id: string } | undefined;
      if (!proj) {
        return reply.code(404).send({ error: 'Project not found' });
      }
    }

    const hasIncomingConfig = body.config !== undefined;
    const incomingConfig =
      body.config && typeof body.config === 'object' && !Array.isArray(body.config)
        ? body.config
        : {};
    const enabled = body.enabled === undefined ? 1 : body.enabled ? 1 : 0;
    const ts = nowIso();

    if (hasIncomingConfig && (kind.toLowerCase() === 'llm' || kind.toLowerCase() === 'ai')) {
      const candidateBaseUrl = pickConfigString(incomingConfig, 'baseUrl', 'base_url', 'endpoint', 'url');
      if (candidateBaseUrl) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(candidateBaseUrl);
        } catch {
          return reply.code(400).send({ error: '模型接口 Base URL 格式无效' });
        }
        if (parsedUrl.protocol === 'http:') {
          let isTrustedLocalTarget = false;
          if (process.env.SURIA_V2_MODEL_TARGETS) {
            try {
              const targets = JSON.parse(process.env.SURIA_V2_MODEL_TARGETS);
              isTrustedLocalTarget = Boolean(targets && Object.hasOwn(targets, parsedUrl.origin));
            } catch {
              isTrustedLocalTarget = false;
            }
          }
          if (!isTrustedLocalTarget) {
            return reply.code(400).send({
              error: 'AI 模型接口必须使用 HTTPS 协议，禁止明文传输 API Key 与项目内容（本地模型请通过 SURIA_V2_MODEL_TARGETS 显式授权）',
            });
          }
        } else if (parsedUrl.protocol !== 'https:') {
          return reply.code(400).send({ error: 'AI 模型接口仅支持 HTTPS 协议' });
        }
      }
    }

    let existing: IntegrationRow | undefined;
    if (typeof body.id === 'string' && body.id.trim()) {
      existing = app.db
        .prepare('SELECT * FROM integrations WHERE id = ?')
        .get(body.id.trim()) as unknown as IntegrationRow | undefined;
    }
    if (!existing) {
      existing = projectId
        ? (app.db
            .prepare('SELECT * FROM integrations WHERE provider = ? AND name = ? AND project_id = ?')
            .get(kind, name, projectId) as unknown as IntegrationRow | undefined)
        : (app.db
            .prepare('SELECT * FROM integrations WHERE provider = ? AND name = ? AND project_id IS NULL')
            .get(kind, name) as unknown as IntegrationRow | undefined);
    }

    let id: string;
    if (existing) {
      id = existing.id;
      if (!hasIncomingConfig) {
        // Toggle-only update: never touch or re-encrypt config_json so key-mismatched ciphertext stays intact
        app.db
          .prepare('UPDATE integrations SET enabled = ?, updated_at = ? WHERE id = ?')
          .run(enabled, ts, id);
      } else {
        const parsedExisting = tryParseEncryptedObject(existing.config_json);
        if (!parsedExisting.ok && parsedExisting.decryptFailed) {
          return reply.code(409).send({
            error: '该集成的加密配置无法使用当前 PERSIM_MASTER_KEY 解密，已中止覆盖以保护原密文，请检查主密钥配置或删除后重建',
          });
        }
        const existingConfig = parsedExisting.ok ? parsedExisting.value : {};
        const mergedConfig = preserveMaskedSecrets(incomingConfig, existingConfig);
        app.db
          .prepare(
            `UPDATE integrations
             SET provider = ?, name = ?, config_json = ?, enabled = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(kind, name, encryptSecretValue(JSON.stringify(mergedConfig)), enabled, ts, id);
      }

      logAudit(app.db, {
        projectId,
        action: 'integration.upsert',
        entityType: 'integration',
        entityId: id,
        payload: { kind, name, updated: true, toggleOnly: !hasIncomingConfig }
      });
    } else {
      id = createId('int');
      app.db
        .prepare(
          `INSERT INTO integrations (id, project_id, provider, name, config_json, enabled, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, projectId, kind, name, encryptSecretValue(JSON.stringify(incomingConfig)), enabled, ts);

      logAudit(app.db, {
        projectId,
        action: 'integration.upsert',
        entityType: 'integration',
        entityId: id,
        payload: { kind, name, updated: false }
      });
    }

    const row = app.db
      .prepare('SELECT * FROM integrations WHERE id = ?')
      .get(id) as unknown as IntegrationRow;
    return reply.code(201).send({ integration: mapIntegrationRow(row) } satisfies IntegrationResponse);
  });

  app.delete<{ Params: { id: string } }>('/api/integrations/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, provider, name FROM integrations WHERE id = ?')
      .get(request.params.id) as
      | { id: string; project_id: string | null; provider: string; name: string }
      | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Integration not found' });
    }

    app.db.prepare('DELETE FROM integrations WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      action: 'integration.delete',
      entityType: 'integration',
      entityId: existing.id,
      payload: { kind: existing.provider, name: existing.name }
    });
    return { ok: true } satisfies OkResponse;
  });

  app.post<{ Params: { id: string } }>('/api/integrations/:id/test', async (request, reply) => {
    const row = app.db
      .prepare('SELECT * FROM integrations WHERE id = ?')
      .get(request.params.id) as unknown as IntegrationRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Integration not found' });
    }

    const start = Date.now();
    const cfg = safeParseObject(row.config_json);
    const providerLower = row.provider.trim().toLowerCase();
    const cfgProviderLower = pickConfigString(cfg, 'provider', 'kind').toLowerCase();
    const webhookUrl = pickConfigString(cfg, 'webhookUrl', 'webhook_url', 'url', 'endpoint');
    const baseUrl = pickConfigString(cfg, 'baseUrl', 'base_url', 'endpoint', 'url');
    const apiKey = pickConfigString(cfg, 'apiKey', 'api_key', 'token');
    const deviceKey = pickConfigString(cfg, 'deviceKey', 'device_key');

    const isFeishu =
      providerLower === 'feishu' ||
      cfgProviderLower === 'feishu' ||
      /feishu|larksuite/i.test(webhookUrl);
    const isBark =
      !isFeishu &&
      (providerLower === 'bark' ||
        cfgProviderLower === 'bark' ||
        /api\.day\.app|\/push(\/|$|\?)/i.test(webhookUrl));
    const isLlm =
      !isFeishu &&
      !isBark &&
      (providerLower === 'llm' ||
        providerLower === 'ai' ||
        cfgProviderLower === 'llm' ||
        cfgProviderLower === 'ai' ||
        (Boolean(baseUrl) && Boolean(apiKey)));

    try {
      let res: Response;
      let label: string;

      if (isFeishu) {
        if (!webhookUrl) {
          return {
            ok: false,
            statusCode: null,
            latencyMs: Date.now() - start,
            message: '未配置飞书 Webhook 地址'
          } satisfies IntegrationTestResponse;
        }
        label = '飞书通知';
        res = await outbound.fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msg_type: 'text',
            content: { text: '【柿柿 AI 产品工作台】飞书通知连通性测试成功 ✅' }
          }),
          signal: AbortSignal.timeout(8000)
        });
        const latencyMs = Date.now() - start;
        let detail = '';
        let bizOk = res.ok;
        try {
          const data = (await res.json()) as Record<string, unknown>;
          const code = data.code ?? data.StatusCode;
          if (typeof code === 'number' && code !== 0) {
            bizOk = false;
            detail = String(data.msg ?? data.StatusMessage ?? `code=${code}`);
          }
        } catch {
          // non-JSON response body is acceptable if HTTP status is ok
        }
        return {
          ok: bizOk,
          statusCode: res.status,
          latencyMs,
          message: bizOk
            ? `${label}连通性测试成功（HTTP ${res.status}）`
            : `${label}返回异常（HTTP ${res.status}${detail ? `: ${detail}` : ''}）`
        } satisfies IntegrationTestResponse;
      } else if (isBark) {
        if (!webhookUrl) {
          return {
            ok: false,
            statusCode: null,
            latencyMs: Date.now() - start,
            message: '未配置 Bark 推送地址'
          } satisfies IntegrationTestResponse;
        }
        label = 'Bark 通知';
        const payload: Record<string, string> = {
          title: '柿柿 AI 产品工作台',
          body: 'Bark 通知连通性测试成功'
        };
        if (deviceKey) {
          payload.device_key = deviceKey;
        }
        res = await outbound.fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000)
        });
      } else if (isLlm) {
        if (!baseUrl) {
          return {
            ok: false,
            statusCode: null,
            latencyMs: Date.now() - start,
            message: '未配置模型服务 Base URL'
          } satisfies IntegrationTestResponse;
        }
        label = 'AI 模型服务';
        const cleanedBase = baseUrl.replace(/\/+$/, '');
        const modelsUrl = cleanedBase.endsWith('/models') ? cleanedBase : `${cleanedBase}/models`;
        const isAnthropic =
          /anthropic/i.test(providerLower) ||
          /anthropic/i.test(cfgProviderLower) ||
          /anthropic\.com/i.test(baseUrl);
        const headers: Record<string, string> = {};
        if (apiKey) {
          if (isAnthropic) {
            headers['x-api-key'] = apiKey;
            headers['anthropic-version'] = '2023-06-01';
          } else {
            headers.Authorization = `Bearer ${apiKey}`;
          }
        }
        const useProxy = cfg.useProxy === true;
        const sysProxyUrl = useProxy ? readSystemProxyConfig(app.db).proxyUrl : '';
        if (useProxy && !sysProxyUrl) {
          return {
            ok: false,
            statusCode: null,
            latencyMs: Date.now() - start,
            message: '该模型已勾选通过系统代理访问，请先在「系统设置 → 网络代理配置」填写代理地址'
          } satisfies IntegrationTestResponse;
        }
        res = await outbound.fetch(modelsUrl, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(8000)
        }, { model: true, proxyUrl: sysProxyUrl || undefined });
      } else {
        const targetUrl = pickConfigString(
          cfg,
          'endpoint',
          'webhookUrl',
          'webhook_url',
          'url',
          'baseUrl',
          'base_url'
        );
        if (!targetUrl) {
          return {
            ok: false,
            statusCode: null,
            latencyMs: Date.now() - start,
            message: '未配置有效的 Endpoint / URL'
          } satisfies IntegrationTestResponse;
        }
        label = '服务连通性';
        res = await outbound.fetch(targetUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(8000)
        });
        if (res.status === 405) {
          res = await outbound.fetch(targetUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(8000)
          });
        }
      }

      const latencyMs = Date.now() - start;
      return {
        ok: res.ok,
        statusCode: res.status,
        latencyMs,
        message: res.ok
          ? `${label}连通性测试成功（HTTP ${res.status}）`
          : `${label}返回 HTTP ${res.status}`
      } satisfies IntegrationTestResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        statusCode: null,
        latencyMs: Date.now() - start,
        message: message || '连接失败'
      } satisfies IntegrationTestResponse;
    }
  });
}
