import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import type {
  DomainProvisioningConfig,
  DomainProvisioningDeps,
  HttpsGetResponse,
  ProvisionJob
} from '../src/modules/domain-provisioning/routes.js';

async function waitForJobCompletion(
  app: FastifyInstance,
  projectId: string,
  jobId: string,
  timeoutMs = 3000
): Promise<ProvisionJob> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/domain/provision/${jobId}`
    });
    assert.equal(res.statusCode, 200);
    const job = res.json() as ProvisionJob;
    if (job.status !== 'running') {
      return job;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for provisioning job ${jobId}`);
}

describe('Suria PM v2.0.5 Automatic Formal Review Domain Provisioning Pipeline', () => {
  let tempDir: string;
  let caddySitesFile: string;
  let app: FastifyInstance;
  let projectAId: string;
  let projectBId: string;

  // Mutable mock controls per test
  let mockNowMs = 1_700_000_000_000;
  let mockConfig: DomainProvisioningConfig;
  let mockResolveDns: (domain: string) => Promise<string[]>;
  let mockCaddyAdapt: (mainConfig: string) => Promise<string>;
  let mockCaddyLoad: (adminUrl: string, adaptedJson: string) => Promise<void>;
  let mockHttpsGet: (url: string, timeoutMs: number) => Promise<HttpsGetResponse>;
  let mockChallenge: ((url: string) => Promise<HttpsGetResponse>) | undefined;
  async function realChallenge(url: string): Promise<HttpsGetResponse> {
    const res = await app.inject({ url: '/api/domain-challenge', headers: { host: new URL(url).host } });
    return { statusCode: res.statusCode, body: res.body };
  }

  let adaptCalls: string[] = [];
  let loadCalls: Array<{ adminUrl: string; body: string }> = [];

  function resetMocks(): void {
    mockChallenge = undefined;
    adaptCalls = [];
    loadCalls = [];
    mockConfig = {
      serverIp: '203.0.113.10',
      caddySitesFile,
      caddyMainConfig: '/etc/caddy/Caddyfile',
      caddyAdminUrl: 'http://127.0.0.1:2019',
      upstream: '127.0.0.1:4200',
      tlsMaxAttempts: 3,
      tlsPollIntervalMs: 1,
      httpsTimeoutMs: 1000,
      jobTtlMs: 30 * 60 * 1000
    };
    mockResolveDns = async () => ['203.0.113.10'];
    mockCaddyAdapt = async mainConfig => {
      adaptCalls.push(mainConfig);
      return JSON.stringify({ apps: { http: { servers: {} } } });
    };
    mockCaddyLoad = async (adminUrl, adaptedJson) => {
      loadCalls.push({ adminUrl, body: adaptedJson });
    };
    mockHttpsGet = async url => {
      if (url.endsWith('/api/health')) {
        return { statusCode: 200, body: JSON.stringify({ ok: true }) };
      }
      if (url.endsWith('/api/site-context')) {
        return {
          statusCode: 200,
          body: JSON.stringify({
            mode: 'formal-review',
            project: { id: projectAId }
          })
        };
      }
      if (url.endsWith('/api/projects')) {
        return { statusCode: 404, body: JSON.stringify({ error: 'Not Found' }) };
      }
      return { statusCode: 404, body: '' };
    };
  }

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v205-domain-test-'));
    const dbPath = join(tempDir, 'suria-domain.db');
    caddySitesFile = join(tempDir, 'suria-v2-review-sites.caddy');
    resetMocks();

    const deps: Partial<DomainProvisioningDeps> = {
      getConfig: () => mockConfig,
      resolveDns: domain => mockResolveDns(domain),
      caddyAdapt: mainConfig => mockCaddyAdapt(mainConfig),
      caddyLoad: (adminUrl, adaptedJson) => mockCaddyLoad(adminUrl, adaptedJson),
      // A correctly proxied domain reaches this app, so the challenge is answered by the real route
      // unless a test replaces it (another instance answering for the domain).
      httpsGet: (url, timeoutMs) => url.endsWith('/api/domain-challenge')
        ? (mockChallenge ?? realChallenge)(url)
        : mockHttpsGet(url, timeoutMs),
      sleep: async () => {},
      now: () => mockNowMs
    };

    app = await createApp({
      dbPath,
      seedDemo: false,
      logger: false,
      domainProvisioningDeps: deps
    });

    // Configure workbenchUrl so we can verify workbench host rejection
    const settingsRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: { workbenchUrl: 'https://pm.example.com' }
    });
    assert.equal(settingsRes.statusCode, 200);

    const projARes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Acme Retail', company: 'Acme' }
    });
    assert.equal(projARes.statusCode, 201);
    projectAId = projARes.json().id;

    const projBRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'Other Project',
        company: 'OtherCo',
        publicDomain: 'https://other.example.com'
      }
    });
    assert.equal(projBRes.statusCode, 201);
    projectBId = projBRes.json().id;
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('1. Validates hostname format, rejects localhost/IP/workbenchUrl, and enforces 409 conflict', async () => {
    resetMocks();

    const badInputs = [
      '',
      'localhost',
      'http://localhost:4200/',
      '127.0.0.1',
      '203.0.113.10:8080',
      'not_a_domain.cn',
      '-invalid.example.com',
      'https://pm.example.com/dashboard' // matches configured workbenchUrl host
    ];

    for (const domain of badInputs) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/domain/provision`,
        payload: { domain }
      });
      assert.equal(res.statusCode, 400, `Expected 400 for domain="${domain}", got ${res.statusCode}`);
    }

    // Conflict with project B's existing public_domain
    const conflictRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'https://OTHER.example.com:443/some/path' }
    });
    assert.equal(conflictRes.statusCode, 409);

    // Unknown job returns 404
    const missingJobRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/domain/provision/dom_nonexistent`
    });
    assert.equal(missingJobRes.statusCode, 404);
  });

  it('2. Succeeds through all 4 steps, normalizes hostname, writes Caddyfile, persists public_domain & audit log', async () => {
    resetMocks();

    // Simulate TLS succeeding on 2nd probe (1st probe fails while ACME is issuing)
    let healthAttempts = 0;
    mockHttpsGet = async url => {
      if (url === 'https://demo.example.com/api/health') {
        healthAttempts += 1;
        if (healthAttempts === 1) {
          throw new Error('TLS handshake pending');
        }
        return { statusCode: 200, body: JSON.stringify({ ok: true }) };
      }
      if (url === 'https://demo.example.com/api/site-context') {
        // Probe the pending binding through the actual host guard before the database switches.
        const row = app.db
          .prepare('SELECT public_domain FROM projects WHERE id = ?')
          .get(projectAId) as { public_domain: string | null };
        assert.equal(row.public_domain, null);
        const probe = await app.inject({ url: '/api/site-context', headers: { host: 'demo.example.com' } });
        return { statusCode: probe.statusCode, body: probe.body };
      }
      if (url === 'https://demo.example.com/api/projects') {
        return { statusCode: 404, body: JSON.stringify({ error: 'Not Found' }) };
      }
      return { statusCode: 404, body: '' };
    };

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: '  HTTPS://Demo.Example.COM:8443/review/index  ' }
    });
    assert.equal(startRes.statusCode, 202);
    const initialJob = startRes.json() as ProvisionJob;
    assert.ok(initialJob.jobId.startsWith('dom_'));
    assert.equal(initialJob.projectId, projectAId);
    assert.equal(initialJob.domain, 'demo.example.com');
    assert.equal(initialJob.publicUrl, 'https://demo.example.com');
    assert.equal(initialJob.steps.length, 4);

    // Mismatched projectId cannot read another project's job
    const wrongProjRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectBId}/domain/provision/${initialJob.jobId}`
    });
    assert.equal(wrongProjRes.statusCode, 404);

    const finalJob = await waitForJobCompletion(app, projectAId, initialJob.jobId);
    assert.equal(finalJob.status, 'succeeded');
    assert.ok(finalJob.finishedAt);
    assert.deepEqual(
      finalJob.steps.map(s => [s.id, s.status]),
      [
        ['dns', 'done'],
        ['caddy', 'done'],
        ['tls', 'done'],
        ['verify', 'done']
      ]
    );
    assert.equal(healthAttempts, 2);
    assert.equal(adaptCalls.length, 1);
    assert.equal(loadCalls.length, 1);
    assert.equal(loadCalls[0]?.adminUrl, 'http://127.0.0.1:2019');

    // Caddy sites file contains both existing project B domain and new project A domain
    const caddyContent = readFileSync(caddySitesFile, 'utf8');
    assert.ok(caddyContent.includes('# Managed automatically by Suria PM v2.'));
    assert.ok(caddyContent.includes('demo.example.com {\n    encode zstd gzip\n    reverse_proxy 127.0.0.1:4200\n}'));
    assert.ok(caddyContent.includes('other.example.com {\n    encode zstd gzip\n    reverse_proxy 127.0.0.1:4200\n}'));

    // DB persisted public_domain
    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, 'https://demo.example.com');

    // Audit log recorded
    const auditRow = app.db
      .prepare(
        `SELECT action, payload_json FROM audit_logs WHERE project_id = ? AND action = 'project.domain_provisioned' ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectAId) as { action: string; payload_json: string } | undefined;
    assert.ok(auditRow);
    assert.equal(JSON.parse(auditRow.payload_json).domain, 'demo.example.com');
  });

  it('3. Fails Step 1 (DNS mismatch) with exact actionable message without touching Caddy or DB', async () => {
    resetMocks();
    const beforeCaddy = readFileSync(caddySitesFile, 'utf8');
    mockResolveDns = async () => ['1.2.3.4'];

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'mismatch.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const finalJob = await waitForJobCompletion(app, projectAId, startRes.json().jobId);

    assert.equal(finalJob.status, 'failed');
    assert.equal(finalJob.steps[0]?.status, 'error');
    assert.equal(finalJob.steps[1]?.status, 'pending');
    assert.equal(
      finalJob.error,
      '域名 mismatch.example.com 当前解析为 1.2.3.4，请添加 A 记录指向 203.0.113.10 后重试'
    );
    assert.equal(adaptCalls.length, 0);
    assert.equal(loadCalls.length, 0);
    assert.equal(readFileSync(caddySitesFile, 'utf8'), beforeCaddy);

    // Existing DB binding unchanged
    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, 'https://demo.example.com');
  });

  it('4. Rolls back Caddyfile on Step 2 (Caddy reload failure) without changing DB', async () => {
    resetMocks();
    const beforeCaddy = readFileSync(caddySitesFile, 'utf8');
    mockCaddyLoad = async () => {
      throw new Error('Caddy admin API refused connection');
    };

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'caddy-fail.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const finalJob = await waitForJobCompletion(app, projectAId, startRes.json().jobId);

    assert.equal(finalJob.status, 'failed');
    assert.equal(finalJob.steps[0]?.status, 'done');
    assert.equal(finalJob.steps[1]?.status, 'error');
    assert.equal(finalJob.steps[2]?.status, 'pending');
    assert.equal(readFileSync(caddySitesFile, 'utf8'), beforeCaddy);

    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, 'https://demo.example.com');
  });

  it('5. Rolls back Caddyfile + reloads Caddy on Step 3 (TLS failure) without changing DB', async () => {
    resetMocks();
    const beforeCaddy = readFileSync(caddySitesFile, 'utf8');
    mockHttpsGet = async () => {
      throw new Error('ERR_TLS_CERT_ALTNAME_INVALID');
    };

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'tls-fail.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const finalJob = await waitForJobCompletion(app, projectAId, startRes.json().jobId);

    assert.equal(finalJob.status, 'failed');
    assert.equal(finalJob.steps[0]?.status, 'done');
    assert.equal(finalJob.steps[1]?.status, 'done');
    assert.equal(finalJob.steps[2]?.status, 'error');
    assert.equal(finalJob.steps[3]?.status, 'pending');
    assert.ok(finalJob.error?.includes('ERR_TLS_CERT_ALTNAME_INVALID'));

    // Caddyfile restored & Caddy reloaded (1 for apply + 1 for rollback)
    assert.equal(readFileSync(caddySitesFile, 'utf8'), beforeCaddy);
    assert.equal(adaptCalls.length, 2);
    assert.equal(loadCalls.length, 2);

    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, 'https://demo.example.com');
  });

  it('6. Reverts DB binding & rolls back Caddy on Step 4 (isolation verify failure)', async () => {
    resetMocks();
    const beforeCaddy = readFileSync(caddySitesFile, 'utf8');

    // Simulate isolation leak: /api/projects returns 200 instead of 404
    mockHttpsGet = async url => {
      if (url.endsWith('/api/health')) {
        return { statusCode: 200, body: JSON.stringify({ ok: true }) };
      }
      if (url.endsWith('/api/site-context')) {
        return {
          statusCode: 200,
          body: JSON.stringify({ mode: 'formal-review', project: { id: projectAId } })
        };
      }
      if (url.endsWith('/api/projects')) {
        return { statusCode: 200, body: JSON.stringify({ projects: [] }) };
      }
      return { statusCode: 404, body: '' };
    };

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'verify-fail.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const finalJob = await waitForJobCompletion(app, projectAId, startRes.json().jobId);

    assert.equal(finalJob.status, 'failed');
    assert.equal(finalJob.steps[0]?.status, 'done');
    assert.equal(finalJob.steps[1]?.status, 'done');
    assert.equal(finalJob.steps[2]?.status, 'done');
    assert.equal(finalJob.steps[3]?.status, 'error');

    // DB reverted to previous binding & Caddyfile rolled back + reloaded
    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, 'https://demo.example.com');
    assert.equal(readFileSync(caddySitesFile, 'utf8'), beforeCaddy);
    assert.equal(adaptCalls.length, 2);
    assert.equal(loadCalls.length, 2);
  });

  it('7. Host-guard blocks /api/projects/:id/domain/* on formal review domains with 404', async () => {
    const postRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      headers: { host: 'demo.example.com' },
      payload: { domain: 'hack.example.com' }
    });
    assert.equal(postRes.statusCode, 404);

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/domain/provision/dom_123456`,
      headers: { host: 'demo.example.com' }
    });
    assert.equal(getRes.statusCode, 404);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectAId}/domain`,
      headers: { host: 'demo.example.com' }
    });
    assert.equal(delRes.statusCode, 404);
  });

  it('A14 serializes pending proxy changes through verification and rollback', async () => {
    resetMocks();
    let unlock!: () => void;
    const gate = new Promise<void>(resolve => { unlock = resolve; });
    let reached!: () => void;
    const started = new Promise<void>(resolve => { reached = resolve; });
    const normalProbe = mockHttpsGet;
    mockHttpsGet = async (url, timeout) => {
      if (url.includes('pending.example.com')) {
        reached();
        await gate;
        return { statusCode: 503, body: '' };
      }
      return normalProbe(url, timeout);
    };
    const pending = await app.inject({ method: 'POST', url: '/api/projects/' + projectAId + '/domain/provision', payload: { domain: 'pending.example.com' } });
    await started;
    let unbound = false;
    const removal = app.inject({ method: 'DELETE', url: '/api/projects/' + projectBId + '/domain' }).then(result => { unbound = true; return result; });
    try {
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(unbound, false);
    } finally {
      unlock();
      await waitForJobCompletion(app, projectAId, pending.json().jobId);
      const removed = await removal;
      assert.equal(removed.statusCode, 200);
      assert.ok(!readFileSync(caddySitesFile, 'utf8').includes('other.example.com'));
      assert.equal(app.db.prepare('SELECT public_domain FROM projects WHERE id=?').get(projectBId)?.public_domain, null);
      await app.inject({ method: 'PATCH', url: '/api/projects/' + projectBId, payload: { publicDomain: 'https://other.example.com' } });
    }
  });

  it('A13 keeps the previous binding and file when unbind reload fails', async () => {
    resetMocks();
    const before = readFileSync(caddySitesFile, 'utf8');
    let attempts = 0;
    mockCaddyLoad = async () => {
      if (++attempts === 1) throw new Error('proxy unavailable');
    };
    const result = await app.inject({ method: 'DELETE', url: '/api/projects/' + projectAId + '/domain' });
    assert.equal(result.statusCode, 502);
    assert.equal(attempts, 2);
    assert.equal(readFileSync(caddySitesFile, 'utf8'), before);
    assert.equal(app.db.prepare('SELECT public_domain FROM projects WHERE id=?').get(projectAId)?.public_domain, 'https://demo.example.com');
  });

  it('8. DELETE /api/projects/:id/domain unbinds domain, regenerates Caddyfile, reloads Caddy, and logs audit', async () => {
    resetMocks();

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectAId}/domain`
    });
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.json(), { ok: true, projectId: projectAId });

    // DB cleared
    const projRes = await app.inject({ method: 'GET', url: `/api/projects/${projectAId}` });
    assert.equal(projRes.json().publicDomain, null);

    // Caddyfile regenerated without demo.example.com, keeping other.example.com
    const caddyContent = readFileSync(caddySitesFile, 'utf8');
    assert.ok(!caddyContent.includes('demo.example.com'));
    assert.ok(caddyContent.includes('other.example.com {\n    encode zstd gzip\n    reverse_proxy 127.0.0.1:4200\n}'));
    assert.equal(adaptCalls.length, 1);
    assert.equal(loadCalls.length, 1);

    // Audit log recorded
    const auditRow = app.db
      .prepare(
        `SELECT action, payload_json FROM audit_logs WHERE project_id = ? AND action = 'project.domain_unbound' ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectAId) as { action: string; payload_json: string } | undefined;
    assert.ok(auditRow);
    assert.equal(JSON.parse(auditRow.payload_json).previousDomain, 'https://demo.example.com');
  });

  it('9. PATCH /api/projects/:id clears publicDomain to null when empty string is passed & jobs prune after 30m', async () => {
    resetMocks();
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectBId}`,
      payload: { publicDomain: '' }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().publicDomain, null);

    // Start a job, then advance virtual clock past 30 min TTL and confirm it is pruned
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'ttl-check.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const jobId = startRes.json().jobId as string;
    await waitForJobCompletion(app, projectAId, jobId);

    mockNowMs += 31 * 60 * 1000;
    const prunedRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/domain/provision/${jobId}`
    });
    assert.equal(prunedRes.statusCode, 404);
  });

  it('10. Rollback removes newly created Caddyfile when none existed before', async () => {
    resetMocks();
    if (existsSync(caddySitesFile)) {
      rmSync(caddySitesFile, { force: true });
    }
    mockCaddyAdapt = async () => {
      throw new Error('syntax error in Caddyfile');
    };

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/domain/provision`,
      payload: { domain: 'fresh-rollback.example.com' }
    });
    assert.equal(startRes.statusCode, 202);
    const finalJob = await waitForJobCompletion(app, projectAId, startRes.json().jobId);
    assert.equal(finalJob.status, 'failed');
    assert.equal(finalJob.steps[1]?.status, 'error');
    assert.equal(existsSync(caddySitesFile), false);

    // Restore empty file for cleanliness
    writeFileSync(caddySitesFile, '# Managed automatically by Suria PM v2.\n', 'utf8');
  });

  it('11. binds through a reverse proxy outside the container when no Caddy file is configured', async () => {
    resetMocks();
    const created = await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'proxied-' + Date.now(), name: 'Proxied' } });
    const projectId = (created.json() as { id: string }).id;
    mockConfig = { ...mockConfig, caddySitesFile: '' };
    const before = readFileSync(caddySitesFile, 'utf8');
    mockHttpsGet = async url => {
      if (url === 'https://proxied.example.com/api/health') return { statusCode: 200, body: '{"ok":true}' };
      if (url === 'https://proxied.example.com/api/site-context') {
        const probe = await app.inject({ url: '/api/site-context', headers: { host: 'proxied.example.com' } });
        return { statusCode: probe.statusCode, body: probe.body };
      }
      if (url === 'https://proxied.example.com/api/projects') return { statusCode: 404, body: '{}' };
      return { statusCode: 404, body: '' };
    };
    const start = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/domain/provision`, payload: { domain: 'proxied.example.com' } });
    assert.equal(start.statusCode, 202);
    const job = await waitForJobCompletion(app, projectId, (start.json() as ProvisionJob).jobId);
    assert.equal(job.status, 'succeeded', job.error);
    assert.equal(adaptCalls.length + loadCalls.length, 0, 'the external proxy is not touched');
    assert.equal(readFileSync(caddySitesFile, 'utf8'), before);
    assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().publicDomain, 'https://proxied.example.com');
  });

  it('12. without a Caddy file an unreachable or foreign proxy fails and binds nothing', async () => {
    resetMocks();
    const created = await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'unproxied-' + Date.now(), name: 'Unproxied' } });
    const projectId = (created.json() as { id: string }).id;
    mockConfig = { ...mockConfig, caddySitesFile: '' };
    for (const [domain, respond] of [
      ['down.example.com', async () => { throw new Error('connect ECONNREFUSED'); }],
      // Healthy, but serving another instance: the isolation check must refuse it.
      ['foreign.example.com', async (url: string) => url.endsWith('/api/site-context')
        ? { statusCode: 200, body: JSON.stringify({ mode: 'formal-review', project: { id: 'someone-else' } }) }
        : { statusCode: url.endsWith('/api/projects') ? 404 : 200, body: '{}' }],
    ] as const) {
      mockHttpsGet = respond as typeof mockHttpsGet;
      const start = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/domain/provision`, payload: { domain } });
      const job = await waitForJobCompletion(app, projectId, (start.json() as ProvisionJob).jobId);
      assert.equal(job.status, 'failed', domain);
      assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().publicDomain ?? null, null, domain);
      const pending = await app.inject({ url: '/api/site-context', headers: { host: domain } });
      assert.notEqual(pending.json()?.project?.id, projectId, 'no pending binding is left behind for ' + domain);
    }
  });

  it('13. a copy of this instance answering for the domain cannot complete the binding', async () => {
    resetMocks();
    const created = await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'cloned-' + Date.now(), name: 'Cloned' } });
    const projectId = (created.json() as { id: string }).id;
    mockConfig = { ...mockConfig, caddySitesFile: '' };
    mockHttpsGet = async url => {
      if (url.endsWith('/api/health')) return { statusCode: 200, body: '{}' };
      // Everything an identical copy would also answer correctly.
      if (url.endsWith('/api/site-context')) return { statusCode: 200, body: JSON.stringify({ mode: 'formal-review', project: { id: projectId } }) };
      if (url.endsWith('/api/projects')) return { statusCode: 404, body: '{}' };
      return { statusCode: 404, body: '' };
    };
    mockChallenge = async () => ({ statusCode: 200, body: JSON.stringify({ challenge: 'issued-by-another-instance' }) });
    const start = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/domain/provision`, payload: { domain: 'cloned.example.com' } });
    const job = await waitForJobCompletion(app, projectId, (start.json() as ProvisionJob).jobId);
    assert.equal(job.status, 'failed');
    assert.match(job.error ?? '', /挑战码/);
    assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().publicDomain ?? null, null);
    // Outside a pending verification the challenge does not exist on any host.
    assert.equal((await app.inject({ url: '/api/domain-challenge', headers: { host: 'cloned.example.com' } })).statusCode, 404);
  });
});
