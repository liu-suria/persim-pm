import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { resolveAssetsRootDir } from '../src/utils/assets-root.js';
import { runTransaction } from '../src/db/connection.js';
import { confirmMilestoneInTx } from '../src/modules/drafts/milestones.js';
import { saveWorkingDraft } from '../src/modules/drafts/service.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

describe('migration health, refreeze-changed, legacy api doc import, and version draft warning', () => {
  async function withApp(
    fn: (
      app: FastifyInstance,
      root: string,
      ok: (m: HTTPMethods, u: string, p?: Record<string, unknown>) => Promise<any>
    ) => Promise<void>
  ) {
    const root = mkdtempSync(join(tmpdir(), 'persim-health-refreeze-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    const ok = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => {
      const res = await app.inject({ method, url, payload });
      assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
      return res.json();
    };
    try {
      await fn(app, root, ok);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  }

  const confirm = (
    app: FastifyInstance,
    projectId: string,
    entityType: 'page_html' | 'requirement_prd',
    entityId: string,
    content: string
  ) => {
    const assetsRootDir = resolveAssetsRootDir(app.db.location());
    if (entityType === 'page_html') saveAtomicPage(app.db, entityId, content);
    else saveWorkingDraft(app.db, { projectId, entityType, entityId, content });
    runTransaction(app.db, () =>
      confirmMilestoneInTx(app.db, { projectId, entityType, entityId, assetsRootDir }, { skipAutoReleaseLog: true })
    );
  };

  it('exposes detail on package-changed pages and refreezes draft_changed items via refreeze-changed', () =>
    withApp(async (app, _root, ok) => {
      const project = await ok('POST', '/api/projects', { name: 'Refreeze Demo', slug: 'refreeze-demo' });
      const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '核心需求' });
      const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '首页' });

      confirm(app, project.id, 'requirement_prd', req.id, '# PRD v1');
      confirm(app, project.id, 'page_html', page.id, '<main>v1</main>');
      saveAtomicPage(app.db, page.id, '<main>v1</main>', { assets: { 'assets/data.json': Buffer.from('{"v":2}') } });

      // Also update PRD draft so we verify both page and requirement refreeze
      saveWorkingDraft(app.db, {
        projectId: project.id,
        entityType: 'requirement_prd',
        entityId: req.id,
        content: '# PRD v2\n\n更新正文',
      });

      const preflightBefore = await ok('GET', `/api/projects/${project.id}/snapshots/preflight`);
      const pageItem = preflightBefore.unconfirmed.find((i: any) => i.type === 'page' && i.id === page.id);
      assert.ok(pageItem, 'package-modified page should be in preflight unconfirmed');
      assert.equal(pageItem.reason, 'draft_changed');
      const refreeze = await ok('POST', `/api/projects/${project.id}/review-snapshots/refreeze-changed`);
      assert.equal(refreeze.ok, true);
      assert.equal(refreeze.refrozenCount, 2);
      assert.equal(refreeze.remainingUnconfirmed.length, 0);
      const head = app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(page.id);
      const latest = app.db.prepare("SELECT package_id FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1").get(page.id);
      assert.ok(head);
      assert.equal(latest?.package_id, head.draft_package_id);

      // Re-running refreeze-changed is a no-op
      const refreezeAgain = await ok('POST', `/api/projects/${project.id}/review-snapshots/refreeze-changed`);
      assert.equal(refreezeAgain.ok, true);
      assert.equal(refreezeAgain.refrozenCount, 0);
      assert.equal(refreezeAgain.remainingUnconfirmed.length, 0);
    }));

  it('returns exact project completeness counts on GET /api/projects/:id', () =>
    withApp(async (app, _root, ok) => {
      const project = await ok('POST', '/api/projects', { name: 'Health Demo', slug: 'health-demo' });
      const ep1 = await ok('POST', `/api/projects/${project.id}/endpoints`, {
        name: 'App 端',
        kind: 'mobile',
        techStack: 'React Native',
      });
      await ok('POST', `/api/projects/${project.id}/endpoints`, {
        name: 'Web 端',
        kind: 'desktop',
        techStack: '',
      });
      const req1 = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求一' });
      await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求二' });
      await ok('POST', `/api/projects/${project.id}/versions`, {
        code: 'V1.0',
        title: '首发',
        requirementIds: [req1.id],
      });

      const detail = await ok('GET', `/api/projects/${project.id}`);
      assert.ok(detail.completeness, 'completeness object should be present');
      assert.equal(detail.completeness.endpointsConfigured, 1);
      assert.equal(detail.completeness.endpointsTotal, 2);
      assert.equal(detail.completeness.requirementsVersioned, 1);
      assert.equal(detail.completeness.requirementsTotal, 2);
      assert.equal(detail.completeness.projectRulesCount, 0);
      assert.equal(detail.completeness.goldenPagesCount, 0);
      assert.equal(detail.completeness.hasPublishedSnapshot, false);
      assert.equal(detail.completeness.apiContractsCount, 0);
      assert.ok(ep1.id);
    }));

  it('warns on draft requirements when publishing a version and supports syncDraftRequirements', () =>
    withApp(async (app, _root, ok) => {
      const project = await ok('POST', '/api/projects', { name: 'Version Warn', slug: 'version-warn' });
      const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '草稿需求', status: 'draft' });
      const createdVer = await ok('POST', `/api/projects/${project.id}/versions`, {
        code: 'V1.0.0',
        title: '初版',
        status: 'planning',
        requirementIds: [req.id],
      });
      const versionId = createdVer.version.id;

      // Publish without syncing -> returns draftRequirementCodes
      const published = await ok('PATCH', `/api/projects/${project.id}/versions/${versionId}`, {
        status: 'published',
      });
      assert.deepEqual(published.draftRequirementCodes, [req.code]);

      // Publish with syncDraftRequirements -> promotes linked draft requirements to shipped
      const synced = await ok('PATCH', `/api/projects/${project.id}/versions/${versionId}`, {
        status: 'published',
        syncDraftRequirements: true,
      });
      assert.equal(synced.draftRequirementCodes, undefined);

      const reqRow = app.db.prepare('SELECT status FROM requirements WHERE id = ?').get(req.id) as { status: string };
      assert.equal(reqRow.status, 'shipped');
    }));
});
