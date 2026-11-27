import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { resolveRuntimeConfig } from '../src/config/env.js';
import { verifyPersimDatabaseBeforeWrite } from '../src/db/v1-extensions.js';
import { releaseLogInScope } from '../src/modules/dev-collab/content-scope.js';
import { createAsyncJob, markJobRunning, resetStaleJobsOnStartup } from '../src/modules/jobs/service.js';
import { nowIso } from '../src/utils/ids.js';

describe('Persim PM v1.0.0 — foundation, explicit scope & 4-path Worker async publish', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'persim-v100-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects placeholder secrets and defaults to loopback + auth ON + demo OFF', () => {
    assert.throws(
      () => resolveRuntimeConfig({ PERSIM_SECRET: 'change-me-to-a-long-random-secret' }),
      /占位签名密钥/
    );
    const cfg = resolveRuntimeConfig({ NODE_ENV: 'development' });
    assert.equal(cfg.host, '127.0.0.1');
    assert.equal(cfg.port, 4200);
    assert.equal(cfg.requireAuth, true);
    assert.equal(cfg.seedDemo, false);
  });

  it('refuses foreign or newer-schema SQLite files without modifying a single byte', () => {
    const foreignDbPath = join(dir, 'foreign.db');
    const foreign = new DatabaseSync(foreignDbPath);
    foreign.exec("CREATE TABLE unrelated_items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO unrelated_items VALUES (1, 'x');");
    foreign.close();
    const beforeHash = createHash('sha256').update(readFileSync(foreignDbPath)).digest('hex');

    assert.throws(() => verifyPersimDatabaseBeforeWrite(foreignDbPath), /非 Persim PM 数据库/);
    const afterHash = createHash('sha256').update(readFileSync(foreignDbPath)).digest('hex');
    assert.equal(afterHash, beforeHash);

    const newerDbPath = join(dir, 'newer.db');
    const newer = new DatabaseSync(newerDbPath);
    newer.exec(`
      CREATE TABLE persim_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO persim_meta VALUES ('product', 'persim-pm', '2026-01-01T00:00:00Z');
      INSERT INTO persim_meta VALUES ('schema_version', '999', '2026-01-01T00:00:00Z');
    `);
    newer.close();
    assert.throws(() => verifyPersimDatabaseBeforeWrite(newerDbPath), /高于当前程序支持版本/);
  });

  it('enforces explicit visibilityScope in releaseLogInScope', () => {
    assert.equal(
      releaseLogInScope({ visibilityScope: 'project_all' }, false, () => true, () => true),
      false
    );
    assert.equal(
      releaseLogInScope({ visibilityScope: 'project_all' }, true, () => true, () => true),
      true
    );
    assert.equal(
      releaseLogInScope({ visibilityScope: 'version_scoped', snapshotId: 'snap_1' }, false, () => true, () => true),
      false
    );
    // Reject version_scoped with empty references for non-project-wide readers
    assert.equal(
      releaseLogInScope({ visibilityScope: 'version_scoped', snapshotId: 'snap_1', versionId: 'ver_1' }, false, () => false, () => false),
      false
    );
    assert.equal(
      releaseLogInScope(
        { visibilityScope: 'version_scoped', snapshotId: 'snap_1', versionId: 'ver_1', requirementIds: ['r1'] },
        false,
        id => id === 'r1',
        () => true
      ),
      true
    );
  });

  it('handles domain transfer (B unbinds -> A binds -> restart), rejects fractional job limit, and blocks terminal job overwrite', async () => {
    const dbPath = join(dir, 'domain-transfer.db');
    const app1 = await createApp({ dbPath, requireAuth: false, seedDemo: false });
    const projA = (await app1.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'pa', name: 'A' } })).json().id as string;
    const projB = (await app1.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'pb', name: 'B', publicDomain: 'https://transfer.example.com' } })).json().id as string;
    // B unbinds, A takes over
    assert.equal((await app1.inject({ method: 'PATCH', url: `/api/projects/${projB}`, payload: { publicDomain: '' } })).statusCode, 200);
    assert.equal((await app1.inject({ method: 'PATCH', url: `/api/projects/${projA}`, payload: { publicDomain: 'https://transfer.example.com' } })).statusCode, 200);

    // Fractional limit returns 400
    assert.equal((await app1.inject({ method: 'GET', url: `/api/projects/${projA}/jobs?limit=2.5` })).statusCode, 400);

    // Terminal job cannot be overwritten to succeeded
    const job = createAsyncJob(app1.db, { projectId: projA, kind: 'snapshot_publish', stageLabel: 'x' });
    markJobRunning(app1.db, job.id, 30, 'run');
    resetStaleJobsOnStartup(app1.db);
    const { markJobSucceeded } = await import('../src/modules/jobs/service.js');
    assert.equal(markJobSucceeded(app1.db, job.id, { ok: true }), false);
    await app1.close();

    // Restart must succeed without UNIQUE constraint failure on normalized_hostname
    const app2 = await createApp({ dbPath, requireAuth: false, seedDemo: false });
    await app2.close();
  });

  it('resets stale running jobs on startup and runs 297-page / 23-req async Worker publish without blocking reads', async () => {
    const dbPath = join(dir, 'perf.db');
    const app = await createApp({ dbPath, requireAuth: false, seedDemo: false });
    try {
      // Create project with 23 requirements and 297 confirmed pages (matching production scale)
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { slug: 'scale-bench', name: 'Scale Benchmark' },
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id as string;

      // Test stale job recovery
      const stale = createAsyncJob(app.db, { projectId, kind: 'snapshot_publish', stageLabel: 'stuck' });
      markJobRunning(app.db, stale.id, 40, 'working');
      const cleaned = resetStaleJobsOnStartup(app.db);
      assert.equal(cleaned, 1);
      const staleRow = app.db.prepare('SELECT status, error_code FROM async_jobs WHERE id=?').get(stale.id) as {
        status: string;
        error_code: string;
      };
      assert.equal(staleRow.status, 'failed');
      assert.equal(staleRow.error_code, 'server_restarted');

      // Bulk-seed 23 confirmed requirements & 297 confirmed pages directly for realistic scale test
      const now = nowIso();
      const insertReq = app.db.prepare(
        `INSERT INTO requirements (id, project_id, code, title, summary, status, priority, confirmed_version, confirmed_at, review_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 'confirmed', 'p1', 1, ?, 'ready', ?, ?)`
      );
      const insertPage = app.db.prepare(
        `INSERT INTO pages (id, project_id, requirement_id, code, title, entry_file, sort_order, confirmed_version, confirmed_at, review_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'index.html', ?, 1, ?, 'ready', ?, ?)`
      );
      const insertMs = app.db.prepare(
        `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, note, content, content_hash, confirmed_by, confirmed_at, summary_json)
         VALUES (?, ?, ?, ?, 1, 'v1', '', ?, ?, 'pm', ?, ?)`
      );
      const insertPkg = app.db.prepare(
        `INSERT INTO milestone_page_packages (milestone_id, entry_file) VALUES (?, 'index.html')`
      );

      app.db.exec('BEGIN IMMEDIATE');
      const reqIds: string[] = [];
      for (let r = 1; r <= 23; r++) {
        const rid = `req_s_${r}`;
        reqIds.push(rid);
        const prd = `# Requirement ${r}\n\nDetailed specification content for requirement ${r}.`;
        const h = createHash('sha256').update(prd).digest('hex');
        insertReq.run(rid, projectId, `REQ-${String(r).padStart(3, '0')}`, `需求 ${r}`, now, now, now);
        insertMs.run(`ms_req_${r}`, projectId, 'requirement_prd', rid, prd, h, now, '{}');
      }
      for (let p = 1; p <= 297; p++) {
        const pid = `pg_s_${p}`;
        const rid = reqIds[(p - 1) % reqIds.length]!;
        const html = `<!doctype html><html><head><title>Page ${p}</title></head><body><main><h1>Page ${p}</h1><p>${'content '.repeat(80)}</p></main></body></html>`;
        const h = createHash('sha256').update(html).digest('hex');
        const pkgHash = createHash('sha256').update(JSON.stringify(['index.html', []])).digest('hex');
        insertPage.run(pid, projectId, rid, `P-${String(p).padStart(3, '0')}`, `页面 ${p}`, p, now, now, now);
        insertMs.run(`ms_pg_${p}`, projectId, 'page_html', pid, html, h, now, JSON.stringify({ packageHash: pkgHash }));
        insertPkg.run(`ms_pg_${p}`);
      }
      app.db.exec('COMMIT');

      // 1) Preflight via Worker
      const preRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/snapshots/preflight` });
      assert.equal(preRes.statusCode, 200);
      assert.deepEqual(preRes.json().unconfirmed, []);

      // 2) Trigger async publish (202 + jobId)
      const pubRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/snapshots?async=1`,
        payload: { versionLabel: 'R1', activate: true },
      });
      assert.equal(pubRes.statusCode, 202);
      const jobId = pubRes.json().job.id as string;
      assert.ok(jobId);

      // Concurrent duplicate submit reuses active job
      const dupRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/snapshots?async=1`,
        payload: { versionLabel: 'R1', activate: true },
      });
      assert.equal(dupRes.statusCode, 202);
      assert.equal(dupRes.json().job.id, jobId);

      // 3) Measure read latency while Worker is actively packaging 297 pages
      const latencies: number[] = [];
      let finalJob: { status: string; result?: { snapshot?: { pageCount?: number; requirementCount?: number; status?: string } }; errorText?: string } | null = null;
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const t0 = performance.now();
        const [healthRes, listRes, jobRes] = await Promise.all([
          app.inject({ method: 'GET', url: '/api/health' }),
          app.inject({ method: 'GET', url: '/api/projects' }),
          app.inject({ method: 'GET', url: `/api/projects/${projectId}/jobs/${jobId}` }),
        ]);
        latencies.push(performance.now() - t0);
        assert.equal(healthRes.statusCode, 200);
        assert.equal(listRes.statusCode, 200);
        assert.equal(jobRes.statusCode, 200);
        finalJob = jobRes.json().job;
        if (finalJob?.status === 'succeeded' || finalJob?.status === 'failed') break;
        await new Promise(r => setTimeout(r, 25));
      }

      assert.equal(finalJob?.status, 'succeeded', finalJob?.errorText || 'job did not succeed');
      assert.equal(finalJob?.result?.snapshot?.requirementCount, 23);
      assert.equal(finalJob?.result?.snapshot?.pageCount, 297);
      assert.equal(finalJob?.result?.snapshot?.status, 'active');

      latencies.sort((a, b) => a - b);
      const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;
      assert.ok(p95 < 200, `Expected read P95 < 200ms during 297-page publish, got ${p95.toFixed(1)}ms`);

      // 4) Changelog suggestions via Worker
      const sugRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/snapshots/changelog-suggestions` });
      assert.equal(sugRes.statusCode, 200);
      assert.ok(typeof sugRes.json().suggestedTitle === 'string');
    } finally {
      await app.close();
    }
  });
});
