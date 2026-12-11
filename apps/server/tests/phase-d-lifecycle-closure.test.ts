import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { evaluateArchitectureCompliance } from '../src/modules/architecture/compliance.js';
import {
  createCustomerInsight,
  deleteCustomerInsight,
  listCustomerInsights,
  updateCustomerInsight,
} from '../src/modules/lifecycle/insights-routes.js';
import {
  getVersionLaunchReadiness,
  upsertVersionLaunchReadiness,
} from '../src/modules/lifecycle/launch-readiness-routes.js';

describe('Phase D Wave 1: Tracking Events, VOC Insights & Launch Readiness', () => {
  let app: FastifyInstance;
  let projectId: string;
  let endpointId: string;
  let requirementId: string;
  let kpiId: string;
  let versionId: string;

  before(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false });
    await app.ready();

    const pRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Phase D Test Project', description: 'Closure tests' },
    });
    assert.equal(pRes.statusCode, 201);
    const pBody = pRes.json() as { id: string; endpoints?: Array<{ id: string }> };
    projectId = pBody.id;

    const epRow = app.db
      .prepare('SELECT id FROM endpoints WHERE project_id = ? LIMIT 1')
      .get(projectId) as { id: string } | undefined;
    if (epRow) {
      endpointId = epRow.id;
    } else {
      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        payload: { name: 'Web', kind: 'desktop' },
      });
      assert.equal(epRes.statusCode, 201);
      endpointId = (epRes.json() as { id: string }).id;
    }

    const kpiRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/kpis`,
      payload: { name: 'Checkout Conversion', targetValue: '35%' },
    });
    assert.equal(kpiRes.statusCode, 201);
    kpiId = (kpiRes.json() as { id: string }).id;

    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: {
        title: 'One-click Checkout',
        summary: 'Allow returning users to checkout in one click',
        priority: 'p0',
      },
    });
    assert.equal(reqRes.statusCode, 201);
    requirementId = (reqRes.json() as { id: string }).id;
    app.db
      .prepare('UPDATE requirements SET primary_kpi_id = ?, appetite_days = 5 WHERE id = ?')
      .run(kpiId, requirementId);

    const verRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions`,
      payload: { code: 'V1.0.0', title: 'Initial release' },
    });
    assert.equal(verRes.statusCode, 201);
    const verBody = verRes.json() as { id?: string; version?: { id: string } };
    versionId = verBody.version?.id ?? verBody.id ?? '';
    assert.ok(versionId);
  });

  after(async () => {
    await app.close();
  });

  it('Tracking Events CRUD, duplicate event_key rejection, and KPI-tracking advisory warning', async () => {
    // Before any tracking event exists, compliance emits a non-blocking advisory warning for the KPI-linked requirement
    const beforeComp = evaluateArchitectureCompliance(app.db, projectId, {
      requirementIds: [requirementId],
    });
    assert.equal(beforeComp.errorCount, 0);
    const trackingGap = beforeComp.findings.find(
      (f) => f.code === 'strategy_gap' && f.sourceId === requirementId && f.observed.includes(kpiId)
    );
    assert.ok(trackingGap, 'expected advisory strategy_gap warning for KPI-linked requirement without tracking event');
    assert.equal(trackingGap.severity, 'warning');

    // Create tracking event
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/tracking-events`,
      payload: {
        requirementId,
        endpointId,
        kpiId,
        eventKey: 'checkout_one_click_submit',
        eventName: '一键下单提交',
        triggerAction: '用户点击一键下单按钮',
        properties: [
          { name: 'order_amount', type: 'number', required: true, description: '订单金额（分）' },
          { name: 'payment_method', type: 'enum', required: true },
        ],
        owner: 'pm-alice',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = (createRes.json() as { event: { id: string; eventKey: string; status: string; properties: unknown[] } }).event;
    assert.equal(created.eventKey, 'checkout_one_click_submit');
    assert.equal(created.status, 'planned');
    assert.equal(created.properties.length, 2);

    // Duplicate event_key returns 409
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/tracking-events`,
      payload: {
        eventKey: 'checkout_one_click_submit',
        eventName: '重复事件',
      },
    });
    assert.equal(dupRes.statusCode, 409);

    // Invalid property type returns 400
    const badPropRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/tracking-events`,
      payload: {
        eventKey: 'checkout_bad_prop',
        eventName: '非法属性',
        properties: [{ name: 'x', type: 'invalid_type', required: true }],
      },
    });
    assert.equal(badPropRes.statusCode, 400);

    // Once tracking event exists, the KPI-tracking advisory warning disappears
    const afterComp = evaluateArchitectureCompliance(app.db, projectId, {
      requirementIds: [requirementId],
    });
    assert.equal(afterComp.errorCount, 0);
    assert.equal(
      afterComp.findings.some((f) => f.code === 'strategy_gap' && f.observed.includes(kpiId)),
      false
    );

    // List with filters
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/tracking-events?requirementId=${requirementId}&status=planned`,
    });
    assert.equal(listRes.statusCode, 200);
    const listed = (listRes.json() as { events: Array<{ id: string }> }).events;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, created.id);

    // Status-only PATCH
    const patchStatusRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/tracking-events/${created.id}`,
      payload: { status: 'verified' },
    });
    assert.equal(patchStatusRes.statusCode, 200);
    assert.equal((patchStatusRes.json() as { event: { status: string } }).event.status, 'verified');

    // Field update PATCH
    const patchFieldRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/tracking-events/${created.id}`,
      payload: { eventName: '一键下单提交（已校验）', owner: 'qa-bob' },
    });
    assert.equal(patchFieldRes.statusCode, 200);
    const patched = (patchFieldRes.json() as { event: { eventName: string; owner: string; status: string } }).event;
    assert.equal(patched.eventName, '一键下单提交（已校验）');
    assert.equal(patched.owner, 'qa-bob');
    assert.equal(patched.status, 'verified');

    // Delete
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/tracking-events/${created.id}`,
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal((delRes.json() as { ok: boolean }).ok, true);

    const afterDelList = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/tracking-events`,
    });
    assert.equal((afterDelList.json() as { events: unknown[] }).events.length, 0);
  });

  it('Customer Insights CRUD and filtering by sourceChannel and linkedRequirementId', async () => {
    const badRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/insights`,
      payload: { sourceChannel: 'interview', verbatimQuote: '   ' },
    });
    assert.equal(badRes.statusCode, 400);

    const ins1Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/insights`,
      payload: {
        sourceChannel: 'support',
        actorRole: 'Returning Buyer',
        verbatimQuote: 'Every time I reorder I have to re-enter my address.',
        painSummary: 'Repeat checkout friction',
        linkedRequirementId: requirementId,
      },
    });
    assert.equal(ins1Res.statusCode, 201);
    const ins1 = (ins1Res.json() as { insight: { id: string; sourceChannel: string; linkedRequirementId: string } }).insight;
    assert.equal(ins1.sourceChannel, 'support');
    assert.equal(ins1.linkedRequirementId, requirementId);

    const ins2Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/insights`,
      payload: {
        sourceChannel: 'store',
        actorRole: 'Mobile User',
        verbatimQuote: 'Checkout button is hard to reach on large phones.',
        painSummary: 'Mobile ergonomics',
      },
    });
    assert.equal(ins2Res.statusCode, 201);
    const ins2 = (ins2Res.json() as { insight: { id: string } }).insight;

    // Filter by sourceChannel
    const supportOnly = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/insights?sourceChannel=support`,
    });
    assert.equal(supportOnly.statusCode, 200);
    const supportList = (supportOnly.json() as { insights: Array<{ id: string }> }).insights;
    assert.equal(supportList.length, 1);
    assert.equal(supportList[0].id, ins1.id);

    // Filter by linkedRequirementId
    const linkedOnly = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/insights?linkedRequirementId=${requirementId}`,
    });
    assert.equal(linkedOnly.statusCode, 200);
    const linkedList = (linkedOnly.json() as { insights: Array<{ id: string }> }).insights;
    assert.equal(linkedList.length, 1);
    assert.equal(linkedList[0].id, ins1.id);

    // Update insight
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/insights/${ins2.id}`,
      payload: { linkedRequirementId: requirementId, painSummary: 'Thumb-zone CTA placement' },
    });
    assert.equal(patchRes.statusCode, 200);
    const updated = (patchRes.json() as { insight: { linkedRequirementId: string; painSummary: string } }).insight;
    assert.equal(updated.linkedRequirementId, requirementId);
    assert.equal(updated.painSummary, 'Thumb-zone CTA placement');

    // Delete insight
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/insights/${ins2.id}`,
    });
    assert.equal(delRes.statusCode, 200);
  });

  it('Version Launch Readiness GET default, PUT persistence, and checks JSON validation', async () => {
    const defaultRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/versions/${versionId}/launch-readiness`,
    });
    assert.equal(defaultRes.statusCode, 200);
    const def = (defaultRes.json() as {
      launchReadiness: {
        versionId: string;
        updatedAt: string | null;
        checks: Record<string, boolean>;
      };
    }).launchReadiness;
    assert.equal(def.versionId, versionId);
    assert.equal(def.updatedAt, null);
    assert.deepEqual(def.checks, {
      rolloutReady: false,
      rollbackReady: false,
      dataCompatReady: false,
      trackingVerified: false,
      gtmSynced: false,
    });

    // Invalid checks value returns 400
    const badChecksRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${versionId}/launch-readiness`,
      payload: {
        checks: { rolloutReady: 'yes' },
      },
    });
    assert.equal(badChecksRes.statusCode, 400);

    // Unknown check key returns 400
    const unknownKeyRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${versionId}/launch-readiness`,
      payload: {
        checks: { bogusFlag: true },
      },
    });
    assert.equal(unknownKeyRes.statusCode, 400);

    // Persist launch readiness
    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${versionId}/launch-readiness`,
      payload: {
        rolloutStrategy: '10% canary -> 50% -> 100% over 48h',
        rollbackPlan: 'Disable feature flag one_click_checkout immediately',
        dataCompatNotes: 'Additive columns only; backward compatible with v0.9',
        checks: {
          rolloutReady: true,
          rollbackReady: true,
          dataCompatReady: true,
        },
      },
    });
    assert.equal(putRes.statusCode, 200);
    const saved = (putRes.json() as {
      launchReadiness: {
        rolloutStrategy: string;
        updatedAt: string | null;
        checks: Record<string, boolean>;
      };
    }).launchReadiness;
    assert.equal(saved.rolloutStrategy, '10% canary -> 50% -> 100% over 48h');
    assert.ok(saved.updatedAt);
    assert.deepEqual(saved.checks, {
      rolloutReady: true,
      rollbackReady: true,
      dataCompatReady: true,
      trackingVerified: false,
      gtmSynced: false,
    });

    // Partial update merges existing checks and preserves text fields
    const mergeRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${versionId}/launch-readiness`,
      payload: {
        checks: { trackingVerified: true, gtmSynced: true },
      },
    });
    assert.equal(mergeRes.statusCode, 200);
    const merged = (mergeRes.json() as {
      launchReadiness: { rolloutStrategy: string; checks: Record<string, boolean> };
    }).launchReadiness;
    assert.equal(merged.rolloutStrategy, '10% canary -> 50% -> 100% over 48h');
    assert.deepEqual(merged.checks, {
      rolloutReady: true,
      rollbackReady: true,
      dataCompatReady: true,
      trackingVerified: true,
      gtmSynced: true,
    });

    // Direct service-function sanity checks (for MCP / internal callers)
    const directRead = getVersionLaunchReadiness(app.db, projectId, versionId);
    assert.equal(directRead.checks.gtmSynced, true);
    const directWrite = upsertVersionLaunchReadiness(
      app.db,
      projectId,
      versionId,
      { checks: { gtmSynced: false } },
      'service-test'
    );
    assert.equal(directWrite.checks.gtmSynced, false);

    const svcIns = createCustomerInsight(
      app.db,
      projectId,
      { sourceChannel: 'analytics', verbatimQuote: 'Drop-off at step 2', painSummary: 'Step 2 friction' },
      'service-test'
    );
    assert.equal(listCustomerInsights(app.db, projectId, { sourceChannel: 'analytics' }).length, 1);
    const svcUpdated = updateCustomerInsight(
      app.db,
      projectId,
      svcIns.id,
      { painSummary: 'Step 2 form too long' },
      'service-test'
    );
    assert.equal(svcUpdated.painSummary, 'Step 2 form too long');
    assert.equal(deleteCustomerInsight(app.db, projectId, svcIns.id), true);
  });
});
