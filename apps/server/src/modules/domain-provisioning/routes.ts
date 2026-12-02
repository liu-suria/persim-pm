import { outbound } from '../../utils/outbound.js';
import { execFile } from 'node:child_process';
import type { DomainUnbindResponse } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { normalizeHostname, pendingDomainChallenge, setPendingReviewDomain, isWorkbenchHost } from '../isolation/host-guard.js';
import { requestHost } from '../../utils/request-origin.js';
import { resolveSystemSettings } from '../system/site-settings.js';
import { workbenchActor } from '../../utils/actor.js';
import { envSetting, parsePort } from '../../config/env.js';
import { resolveActiveProject } from '../../utils/primitives.js';

const execFileAsync = promisify(execFile);

const FQDN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const DEFAULT_JOB_TTL_MS = 30 * 60 * 1000;
const DEFAULT_TLS_MAX_ATTEMPTS = 20;
const DEFAULT_TLS_POLL_INTERVAL_MS = 2000;
const DEFAULT_HTTPS_TIMEOUT_MS = 5000;

export interface ProvisionStep {
  id: 'dns' | 'caddy' | 'tls' | 'verify';
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

export interface ProvisionJob {
  jobId: string;
  projectId: string;
  domain: string; // normalized bare hostname e.g. 'demo.example.com'
  publicUrl: string; // 'https://demo.example.com'
  status: 'running' | 'succeeded' | 'failed';
  steps: ProvisionStep[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface HttpsGetResponse {
  statusCode: number;
  body: string;
}

export interface DomainProvisioningConfig {
  serverIp?: string;
  caddySitesFile?: string;
  caddyMainConfig?: string;
  caddyAdminUrl?: string;
  upstream?: string;
  tlsMaxAttempts?: number;
  tlsPollIntervalMs?: number;
  httpsTimeoutMs?: number;
  jobTtlMs?: number;
}

export interface DomainProvisioningDeps {
  getConfig: () => DomainProvisioningConfig;
  resolveDns: (domain: string) => Promise<string[]>;
  caddyAdapt: (mainConfig: string) => Promise<string>;
  caddyLoad: (adminUrl: string, adaptedJson: string) => Promise<void>;
  httpsGet: (url: string, timeoutMs: number, addresses?: string[]) => Promise<HttpsGetResponse>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface RegisterDomainProvisioningOptions {
  provisionDeps?: Partial<DomainProvisioningDeps>;
}

interface TrackedJob {
  job: ProvisionJob;
  createdAtMs: number;
}

interface ProjectLookupRow {
  id: string;
  slug: string;
  name: string;
  public_domain: string | null;
}

export function normalizeDomainInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^https?:\/\//i, '');
  value = value.split(/[/?#]/)[0] ?? '';
  const atIdx = value.lastIndexOf('@');
  if (atIdx !== -1) {
    value = value.slice(atIdx + 1);
  }
  if (!value.startsWith('[')) {
    const colonIdx = value.indexOf(':');
    if (colonIdx !== -1) {
      value = value.slice(0, colonIdx);
    }
  }
  return value.trim();
}

export function validateDomain(
  domain: string,
  workbenchHost: string | null
): { ok: true } | { ok: false; error: string } {
  if (!domain) {
    return { ok: false, error: '请输入要绑定的域名' };
  }
  if (domain === 'localhost' || domain.endsWith('.localhost')) {
    return { ok: false, error: '不能使用 localhost 作为正式评审站域名' };
  }
  if (isIP(domain) !== 0 || /^\d+(?:\.\d+)+$/.test(domain)) {
    return { ok: false, error: '不能使用 IP 地址，请输入合法的域名（如 review.example.com）' };
  }
  if (!FQDN_REGEX.test(domain) || domain.length > 253) {
    return {
      ok: false,
      error: `域名格式不合法：${domain}，请输入完整域名（如 review.example.com）`
    };
  }
  if (workbenchHost && domain === workbenchHost) {
    return {
      ok: false,
      error: `不能将工作台域名（${workbenchHost}）绑定为正式评审站域名`
    };
  }
  return { ok: true };
}

export function renderCaddySitesFile(domains: string[], upstream: string): string {
  const uniqueSorted = Array.from(new Set(domains.filter(Boolean))).sort();
  const header = '# Managed automatically by Suria PM v2. Do not edit manually.\n';
  if (uniqueSorted.length === 0) {
    return header;
  }
  const blocks = uniqueSorted.map(
    (d) => `${d} {\n    encode zstd gzip\n    reverse_proxy ${upstream}\n}`
  );
  return `${header}\n${blocks.join('\n\n')}\n`;
}

function resolveDefaultUpstream(explicit?: string | null): string {
  const override = explicit == null ? envSetting('upstream') : explicit.trim();
  if (override) return override;
  return `127.0.0.1:${parsePort(envSetting('port'))}`;
}

function defaultGetConfig(): DomainProvisioningConfig {
  return {
    serverIp: envSetting('serverIp') ?? '',
    caddySitesFile: envSetting('caddySitesFile') ?? '',
    caddyMainConfig: envSetting('caddyMainConfig') ?? '/etc/caddy/Caddyfile',
    caddyAdminUrl: (envSetting('caddyAdminUrl') ?? 'http://127.0.0.1:2019').replace(/\/+$/, ''),
    upstream: resolveDefaultUpstream(),
    tlsMaxAttempts: DEFAULT_TLS_MAX_ATTEMPTS,
    tlsPollIntervalMs: DEFAULT_TLS_POLL_INTERVAL_MS,
    httpsTimeoutMs: DEFAULT_HTTPS_TIMEOUT_MS,
    jobTtlMs: DEFAULT_JOB_TTL_MS
  };
}

async function defaultResolveDns(domain: string): Promise<string[]> {
  try {
    const v4 = await dns.resolve4(domain);
    if (v4.length > 0) {
      return v4;
    }
  } catch {
    // Fallback to IPv6
  }
  try {
    const v6 = await dns.resolve6(domain);
    return v6;
  } catch {
    return [];
  }
}

async function defaultCaddyAdapt(mainConfig: string): Promise<string> {
  const { stdout } = await execFileAsync('caddy', ['adapt', '--config', mainConfig], {
    maxBuffer: 10 * 1024 * 1024
  });
  return stdout;
}

async function defaultCaddyLoad(adminUrl: string, adaptedJson: string): Promise<void> {
  const baseOrigin = adminUrl.replace(/\/+$/, '');
  const endpoint = `${baseOrigin}/load`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseOrigin
    },
    body: adaptedJson
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Caddy /load 返回 HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }
}

async function defaultHttpsGet(url: string, timeoutMs: number, addresses?: string[]): Promise<HttpsGetResponse> {
  const res = await outbound.fetch(url, { signal: AbortSignal.timeout(timeoutMs) }, { addresses, httpsOnly: true });
  return { statusCode: res.status, body: await res.text() };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createDefaultDeps(overrides?: Partial<DomainProvisioningDeps>): DomainProvisioningDeps {
  return {
    getConfig: overrides?.getConfig ?? defaultGetConfig,
    resolveDns: overrides?.resolveDns ?? defaultResolveDns,
    caddyAdapt: overrides?.caddyAdapt ?? defaultCaddyAdapt,
    caddyLoad: overrides?.caddyLoad ?? defaultCaddyLoad,
    httpsGet: overrides?.httpsGet ?? defaultHttpsGet,
    sleep: overrides?.sleep ?? defaultSleep,
    now: overrides?.now ?? (() => Date.now())
  };
}

function listExistingProjectDomains(db: DatabaseSync, excludeProjectId?: string): string[] {
  const rows = (
    excludeProjectId
      ? db
          .prepare(
            `SELECT public_domain FROM projects
             WHERE id != ? AND deleted_at IS NULL AND status = 'active' AND public_domain IS NOT NULL AND TRIM(public_domain) != ''`
          )
          .all(excludeProjectId)
      : db
          .prepare(
            `SELECT public_domain FROM projects
             WHERE deleted_at IS NULL AND status = 'active' AND public_domain IS NOT NULL AND TRIM(public_domain) != ''`
          )
          .all()
  ) as Array<{ public_domain: string }>;

  const domains: string[] = [];
  for (const row of rows) {
    const host = normalizeHostname(row.public_domain);
    if (host) {
      domains.push(host);
    }
  }
  return domains;
}

function cloneJob(job: ProvisionJob): ProvisionJob {
  return {
    ...job,
    steps: job.steps.map(step => ({ ...step }))
  };
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export async function registerDomainProvisioningRoutes(
  app: FastifyInstance,
  options: RegisterDomainProvisioningOptions = {}
): Promise<void> {
  const deps = createDefaultDeps(options.provisionDeps);
  const jobs = new Map<string, TrackedJob>();
  let appClosed = false;
  let pendingProxyChange: Promise<unknown> = Promise.resolve();
  function serializeProxyChange<T>(change: () => Promise<T>): Promise<T> {
    const next = pendingProxyChange.then(change);
    pendingProxyChange = next.catch(() => { });
    return next;
  }

  app.addHook('onClose', async () => {
    appClosed = true;
    await pendingProxyChange;
  });

  function pruneExpiredJobs(): void {
    const ttl = deps.getConfig().jobTtlMs ?? DEFAULT_JOB_TTL_MS;
    const cutoff = deps.now() - ttl;
    for (const [id, entry] of jobs.entries()) {
      if (entry.createdAtMs < cutoff) {
        jobs.delete(id);
      }
    }
  }

  function getStep(job: ProvisionJob, id: ProvisionStep['id']): ProvisionStep {
    const found = job.steps.find(s => s.id === id);
    if (!found) {
      throw new Error(`Missing step: ${id}`);
    }
    return found;
  }

  function failJob(job: ProvisionJob, stepId: ProvisionStep['id'], message: string): void {
    const step = getStep(job, stepId);
    step.status = 'error';
    step.detail = message;
    job.status = 'failed';
    job.error = message;
    job.finishedAt = nowIso();
  }

  async function runProvisionPipeline(job: ProvisionJob): Promise<void> {
    const cfg = deps.getConfig();
    const serverIp = (cfg.serverIp ?? '').trim();
    const caddySitesFile = (cfg.caddySitesFile ?? '').trim();
    const caddyMainConfig = (cfg.caddyMainConfig ?? '').trim() || '/etc/caddy/Caddyfile';
    const caddyAdminUrl = (cfg.caddyAdminUrl ?? '').trim() || 'http://127.0.0.1:2019';
    const upstream = resolveDefaultUpstream(cfg.upstream);
    const tlsMaxAttempts = cfg.tlsMaxAttempts ?? DEFAULT_TLS_MAX_ATTEMPTS;
    const tlsPollIntervalMs = cfg.tlsPollIntervalMs ?? DEFAULT_TLS_POLL_INTERVAL_MS;
    const httpsTimeoutMs = cfg.httpsTimeoutMs ?? DEFAULT_HTTPS_TIMEOUT_MS;

    // ------------------------------------------------------------------
    // Step 1: DNS Verification
    // ------------------------------------------------------------------
    const dnsStep = getStep(job, 'dns');
    dnsStep.status = 'running';
    dnsStep.detail = `正在校验域名 ${job.domain} 的 DNS 解析记录...`;

    let resolvedIps: string[] = [];
    try {
      resolvedIps = await deps.resolveDns(job.domain);
    } catch {
      resolvedIps = [];
    }

    if (serverIp) {
      if (!resolvedIps.includes(serverIp)) {
        const msg = `域名 ${job.domain} 当前解析为 ${resolvedIps.join(', ') || '无记录'}，请添加 A 记录指向 ${serverIp} 后重试`;
        failJob(job, 'dns', msg);
        return;
      }
    } else if (resolvedIps.length === 0) {
      const msg = `域名 ${job.domain} 当前解析为 无记录，请配置 DNS 解析后重试`;
      failJob(job, 'dns', msg);
      return;
    }

    dnsStep.status = 'done';
    dnsStep.detail = `DNS 解析验证通过（${resolvedIps.join(', ')}）`;

    if (appClosed) return;

    // ------------------------------------------------------------------
    // Step 2: Write Caddy Reverse Proxy Config & Hot Reload (or verify external proxy)
    // ------------------------------------------------------------------
    const caddyStep = getStep(job, 'caddy');
    caddyStep.status = 'running';
    caddyStep.detail = caddySitesFile
      ? '正在写入 Caddy 反向代理配置并热加载...'
      : '未配置容器内 Caddy 文件路径，正在检测外部反向代理是否已就绪...';

    const stillAvailable = () => !isWorkbenchHost(app.db, job.domain) && app.db.prepare("SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL AND status='active'").get(job.projectId) &&
      !app.db.prepare('SELECT public_domain FROM projects WHERE id!=? AND deleted_at IS NULL AND public_domain IS NOT NULL').all(job.projectId)
        .some(row => normalizeHostname(String(row.public_domain)) === job.domain);
    if (!stillAvailable()) {
      failJob(job, 'caddy', '目标项目已停用或域名已被占用');
      return;
    }
    const challenge = randomBytes(24).toString('base64url');
    setPendingReviewDomain(app.db, { host: job.domain, projectId: job.projectId, challenge });

    let rollbackCaddy = async (_reloadAfterRestore: boolean): Promise<void> => {};

    if (!caddySitesFile) {
      let externalProxyReady = false;
      let probeErr = '外部反向代理不可达';
      try {
        const res = await deps.httpsGet(`https://${job.domain}/api/health`, httpsTimeoutMs, serverIp ? [serverIp] : resolvedIps);
        if (res.statusCode === 200) {
          externalProxyReady = true;
        } else {
          probeErr = `HTTPS 探测返回 HTTP ${res.statusCode}`;
        }
      } catch (err) {
        probeErr = formatError(err);
      }

      if (!externalProxyReady) {
        failJob(
          job,
          'caddy',
          `未配置 PERSIM_CADDY_SITES_FILE / SURIA_V2_CADDY_SITES_FILE 环境变量，且外部反向代理尚未就绪（${probeErr}），无法自动写入 Caddy 反向代理配置`
        );
        return;
      }

      caddyStep.status = 'done';
      caddyStep.detail = `检测到外部反向代理已就绪（${job.domain}），跳过自动写入 Caddy 配置`;
    } else {
      const hadPreviousFile = existsSync(caddySitesFile);
      let previousFileContent: string;
      try {
        previousFileContent = hadPreviousFile ? readFileSync(caddySitesFile, 'utf8') : '';
      } catch (error) {
        failJob(job, 'caddy', '无法读取现有 Caddy 配置：' + formatError(error));
        return;
      }

      rollbackCaddy = async (reloadAfterRestore: boolean): Promise<void> => {
        try {
          if (hadPreviousFile) {
            mkdirSync(dirname(caddySitesFile), { recursive: true });
            writeFileSync(caddySitesFile, previousFileContent, 'utf8');
          } else if (existsSync(caddySitesFile)) {
            rmSync(caddySitesFile, { force: true });
          }
          if (reloadAfterRestore) {
            const adapted = await deps.caddyAdapt(caddyMainConfig);
            await deps.caddyLoad(caddyAdminUrl, adapted);
          }
        } catch (error) {
          throw new Error('Caddy 回滚未完成：' + formatError(error));
        }
      };

      let loadAttempted = false;
      try {
        const existingDomains = listExistingProjectDomains(app.db, job.projectId);
        const rendered = renderCaddySitesFile([...existingDomains, job.domain], upstream);

        mkdirSync(dirname(caddySitesFile), { recursive: true });
        writeFileSync(caddySitesFile, rendered, 'utf8');

        const adaptedJson = await deps.caddyAdapt(caddyMainConfig);
        loadAttempted = true;
        await deps.caddyLoad(caddyAdminUrl, adaptedJson);
      } catch (err) {
        let reason = formatError(err);
        try { await rollbackCaddy(loadAttempted); }
        catch (rollbackError) { reason += '；' + formatError(rollbackError); }
        failJob(job, 'caddy', 'Caddy 配置写入或热加载失败：' + reason);
        return;
      }

      caddyStep.status = 'done';
      caddyStep.detail = `已写入 ${job.domain} 反向代理配置并完成 Caddy 热加载`;
    }

    if (appClosed) { await rollbackCaddy(true); return; }

    // ------------------------------------------------------------------
    // Step 3: Automatic TLS Issuance & HTTPS Health Verification
    // ------------------------------------------------------------------
    const tlsStep = getStep(job, 'tls');
    tlsStep.status = 'running';

    let tlsVerified = false;
    let lastTlsError = '未知错误';

    for (let attempt = 1; attempt <= tlsMaxAttempts; attempt += 1) {
      if (appClosed) { await rollbackCaddy(true); return; }
      tlsStep.detail = `正在等待 Let's Encrypt 签发证书并校验 HTTPS（第 ${attempt}/${tlsMaxAttempts} 次探测）...`;

      try {
        const res = await deps.httpsGet(`https://${job.domain}/api/health`, httpsTimeoutMs, serverIp ? [serverIp] : resolvedIps);
        if (res.statusCode === 200) {
          tlsVerified = true;
          break;
        }
        lastTlsError = `HTTP 状态码 ${res.statusCode}`;
      } catch (err) {
        lastTlsError = formatError(err);
      }

      if (attempt < tlsMaxAttempts) {
        await deps.sleep(tlsPollIntervalMs);
      }
    }

    if (!tlsVerified) {
      await rollbackCaddy(true);
      failJob(job, 'tls', `HTTPS 证书签发或验证超时失败：${lastTlsError}`);
      return;
    }

    tlsStep.status = 'done';
    tlsStep.detail = 'HTTPS 证书已自动签发并验证通过';

    if (appClosed) { await rollbackCaddy(true); return; }

    // ------------------------------------------------------------------
    // Step 4: Verify Formal Review Site Isolation & Persist Binding
    // ------------------------------------------------------------------
    const verifyStep = getStep(job, 'verify');
    verifyStep.status = 'running';
    verifyStep.detail = '正在校验正式评审站隔离状态并保存域名绑定...';

    const currentRow = app.db
      .prepare('SELECT public_domain FROM projects WHERE id = ?')
      .get(job.projectId) as { public_domain: string | null } | undefined;
    if (!currentRow || !stillAvailable()) {
      await rollbackCaddy(true);
      failJob(job, 'verify', '目标项目不存在或已被删除');
      return;
    }

    const previousDomain = currentRow.public_domain;
    const publicUrl = `https://${job.domain}`;

    try {
      // The domain must reach this instance: only it knows the challenge issued for this job.
      const challengeRes = await deps.httpsGet(`https://${job.domain}/api/domain-challenge`, httpsTimeoutMs, serverIp ? [serverIp] : resolvedIps);
      let echoed: unknown;
      try { echoed = challengeRes.statusCode === 200 ? (JSON.parse(challengeRes.body) as { challenge?: unknown }).challenge : undefined; }
      catch { echoed = undefined; }
      if (echoed !== challenge) {
        throw new Error(`域名未指向本实例：/api/domain-challenge 返回 HTTP ${challengeRes.statusCode}，挑战码不匹配`);
      }

      const ctxRes = await deps.httpsGet(`https://${job.domain}/api/site-context`, httpsTimeoutMs, serverIp ? [serverIp] : resolvedIps);
      if (ctxRes.statusCode !== 200) {
        throw new Error(`/api/site-context 返回 HTTP ${ctxRes.statusCode}（期望 200）`);
      }

      let ctxBody: { mode?: string; project?: { id?: string } } | null = null;
      try {
        ctxBody = JSON.parse(ctxRes.body) as { mode?: string; project?: { id?: string } };
      } catch {
        throw new Error('/api/site-context 返回内容不是合法 JSON');
      }

      if (ctxBody?.mode !== 'formal-review' || ctxBody?.project?.id !== job.projectId) {
        throw new Error(
          `/api/site-context 隔离上下文不匹配（mode=${String(ctxBody?.mode)}, projectId=${String(ctxBody?.project?.id)}）`
        );
      }

      const projectsRes = await deps.httpsGet(`https://${job.domain}/api/projects`, httpsTimeoutMs, serverIp ? [serverIp] : resolvedIps);
      if (projectsRes.statusCode !== 404) {
        throw new Error(
          `工作台隔离校验失败：访问 /api/projects 返回 HTTP ${projectsRes.statusCode}（期望 404）`
        );
      }

      runTransaction(app.db, () => {
        if (!stillAvailable() || !app.db.prepare('UPDATE projects SET public_domain=?,updated_at=? WHERE id=? AND public_domain IS ?')
          .run(publicUrl, nowIso(), job.projectId, previousDomain).changes) throw new Error('验证期间项目或域名绑定已更改');
        logAudit(app.db, {
          projectId: job.projectId,
          actor: 'admin',
          action: 'project.domain_provisioned',
          entityType: 'project',
          entityId: job.projectId,
          payload: {
            domain: job.domain,
            publicUrl,
            previousDomain
          }
        });
      });

      verifyStep.status = 'done';
      verifyStep.detail = '正式评审站隔离校验通过，域名绑定已保存';
      job.status = 'succeeded';
      job.finishedAt = nowIso();
    } catch (err) {
      await rollbackCaddy(true);
      failJob(job, 'verify', `正式评审站隔离校验失败：${formatError(err)}`);
    }
  }

  // --------------------------------------------------------------------
  // POST /api/projects/:id/domain/provision
  // --------------------------------------------------------------------
  // Answered only on the host whose binding is being verified; anywhere else it does not exist.
  app.get('/api/domain-challenge', async (request, reply) => {
    const challenge = pendingDomainChallenge(app.db, requestHost(request));
    reply.header('Cache-Control', 'no-store');
    if (!challenge) return reply.code(404).send({ error: 'Not Found' });
    return { challenge };
  });

  app.post<{
    Params: { id: string };
    Body: { domain?: string };
  }>('/api/projects/:id/domain/provision', async (request, reply) => {
    pruneExpiredJobs();

    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const domain = normalizeDomainInput(request.body?.domain);
    const settings = resolveSystemSettings(app.db, request);
    const workbenchHost = normalizeHostname(settings.workbenchUrl);

    const validation = validateDomain(domain, workbenchHost);
    if (!validation.ok) {
      return reply.code(400).send({ error: validation.error });
    }

    // Conflict check: reject 409 if another project already owns this public_domain
    const otherRows = app.db
      .prepare(
        `SELECT id, name, public_domain FROM projects
         WHERE deleted_at IS NULL AND id != ? AND public_domain IS NOT NULL AND TRIM(public_domain) != ''`
      )
      .all(project.id) as Array<{ id: string; name: string; public_domain: string }>;

    for (const row of otherRows) {
      const existingHost = normalizeHostname(row.public_domain);
      if (existingHost && existingHost === domain) {
        return reply.code(409).send({
          error: `域名 ${domain} 已被项目「${row.name}」绑定，请先解绑或使用其他域名`
        });
      }
    }

    const jobId = `dom_${randomBytes(6).toString('hex')}`;
    const job: ProvisionJob = {
      jobId,
      projectId: project.id,
      domain,
      publicUrl: `https://${domain}`,
      status: 'running',
      steps: [
        { id: 'dns', label: '校验 DNS 解析', status: 'pending' },
        { id: 'caddy', label: '写入反向代理配置并热加载 Caddy', status: 'pending' },
        { id: 'tls', label: '签发并验证 HTTPS 证书', status: 'pending' },
        { id: 'verify', label: '校验正式评审站隔离并保存绑定', status: 'pending' }
      ],
      startedAt: nowIso()
    };

    jobs.set(jobId, { job, createdAtMs: deps.now() });

    const initialSnapshot = cloneJob(job);

    // Kick off async 4-step pipeline immediately
    void serializeProxyChange(async () => {
      try { await runProvisionPipeline(job); }
      finally { setPendingReviewDomain(app.db); }
    }).catch(err => {
      if (job.status === 'running') {
        job.status = 'failed';
        job.error = formatError(err);
        job.finishedAt = nowIso();
      }
    });

    return reply.code(202).send(initialSnapshot);
  });

  // --------------------------------------------------------------------
  // GET /api/projects/:id/domain/provision/:jobId
  // --------------------------------------------------------------------
  app.get<{
    Params: { id: string; jobId: string };
  }>('/api/projects/:id/domain/provision/:jobId', async (request, reply) => {
    pruneExpiredJobs();

    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const entry = jobs.get(request.params.jobId);
    if (!entry || entry.job.projectId !== project.id) {
      return reply.code(404).send({ error: 'Provisioning job not found' });
    }

    return cloneJob(entry.job);
  });

  // --------------------------------------------------------------------
  // DELETE /api/projects/:id/domain
  // --------------------------------------------------------------------
  app.delete<{
    Params: { id: string };
  }>('/api/projects/:id/domain', async (request, reply) => serializeProxyChange(async () => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const previousDomain = project.public_domain;

    const cfg = deps.getConfig();
    const sitesFile = cfg.caddySitesFile?.trim();
    if (sitesFile) {
      const previous = existsSync(sitesFile) ? readFileSync(sitesFile, 'utf8') : null;
      const configFile = cfg.caddyMainConfig?.trim() || '/etc/caddy/Caddyfile';
      const adminUrl = cfg.caddyAdminUrl?.trim() || 'http://127.0.0.1:2019';
      const reload = async () => deps.caddyLoad(adminUrl, await deps.caddyAdapt(configFile));
      let loadAttempted = false;
      try {
        const upstream = resolveDefaultUpstream(cfg.upstream);
        const remainingDomains = listExistingProjectDomains(app.db, project.id);
        mkdirSync(dirname(sitesFile), { recursive: true });
        writeFileSync(sitesFile, renderCaddySitesFile(remainingDomains, upstream), 'utf8');
        const adapted = await deps.caddyAdapt(configFile);
        loadAttempted = true;
        await deps.caddyLoad(adminUrl, adapted);
        if (!app.db.prepare('SELECT 1 FROM projects WHERE id=? AND public_domain IS ?').get(project.id, previousDomain)) {
          throw new Error('代理重载期间项目绑定已更改');
        }
      } catch (err) {
        let reason = formatError(err);
        try {
          if (previous === null) rmSync(sitesFile, { force: true });
          else writeFileSync(sitesFile, previous, 'utf8');
          if (loadAttempted) await reload();
        } catch (rollbackError) {
          reason += '；代理回滚未完成：' + formatError(rollbackError);
        }
        return reply.code(502).send({ error: '移除域名代理失败：' + reason });
      }
    }
    app.db.prepare('UPDATE projects SET public_domain=NULL,updated_at=? WHERE id=?').run(nowIso(), project.id);

    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'project.domain_unbound',
      entityType: 'project',
      entityId: project.id,
      payload: { previousDomain }
    });

    return { ok: true, projectId: project.id } satisfies DomainUnbindResponse;
  }));
}
