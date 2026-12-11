import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { compileArchitectureBriefContext } from '../src/modules/architecture/brief-context.js';
import { evaluateArchitectureCompliance } from '../src/modules/architecture/compliance.js';
import { readStrategyDelivery } from '../src/modules/architecture/delivery.js';
import { analyzeArchitectureImpact } from '../src/modules/architecture/impact.js';
import {
  deleteDomainEntity,
  readProjectArchitecture,
  upsertDomainEntity,
} from '../src/modules/architecture/registry.js';
import {
  acceptProjectAdr,
  deleteActorCapability,
  upsertActorCapability,
  upsertProjectAdr,
} from '../src/modules/architecture/registry-mutations.js';
import { createId, nowIso } from '../src/utils/ids.js';

function seedProject(app: Awaited<ReturnType<typeof createApp>>, slug = 'arch-proj') {
  const now = nowIso();
  const projectId = createId('proj');
  const epWebId = createId('ep');
  const epAdminId = createId('ep');
  app.db
    .prepare(
      `INSERT INTO projects (id, slug, name, company, summary, brand_color, requirement_code_prefix, status, created_at, updated_at)
       VALUES (?, ?, 'Arch Project', 'Persim', 'Test', '#3b82f6', 'REQ', 'active', ?, ?)`
    )
    .run(projectId, slug, now, now);
  app.db
    .prepare(
      `INSERT INTO endpoints (id, project_id, code, name, kind, tech_stack, status, created_at)
       VALUES (?, ?, 'WEB', 'Web App', 'web', 'react', 'active', ?)`
    )
    .run(epWebId, projectId, now);
  app.db
    .prepare(
      `INSERT INTO endpoints (id, project_id, code, name, kind, tech_stack, status, created_at)
       VALUES (?, ?, 'ADMIN', 'Admin Console', 'admin', 'react', 'active', ?)`
    )
    .run(epAdminId, projectId, now);
  return { projectId, epWebId, epAdminId, now };
}

describe('Phase C Wave 1: Architecture registry, impact, compliance, delivery & brief context', () => {
  it('enforces entity/ADR/capability write invariants, optimistic locking, and REST endpoints', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, epWebId } = seedProject(app);

      // 1. Create entity via REST
      const createRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/architecture/entities/Order`,
        payload: {
          expectedRevision: 0,
          name: '订单',
          idPrefix: 'ORD-',
          idPattern: '^ORD-[0-9]{6}$',
          idExample: 'ORD-000123',
          deprecatedPrefixes: ['PO-'],
          canonicalFields: [{ key: 'orderId', type: 'string', required: true }],
          stateMachine: {
            states: ['draft', 'paid', 'shipped'],
            transitions: [
              { from: 'draft', to: 'paid' },
              { from: 'paid', to: 'shipped' },
            ],
          },
          endpointIds: [epWebId],
        },
      });
      assert.equal(createRes.statusCode, 200);
      const created = createRes.json();
      assert.equal(created.entityKey, 'Order');
      assert.equal(created.revision, 1);

      // Stale revision returns 409
      const staleRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/architecture/entities/Order`,
        payload: {
          expectedRevision: 0,
          name: '订单 v2',
          idPrefix: 'ORD-',
          idPattern: '^ORD-[0-9]{6}$',
          idExample: 'ORD-000123',
        },
      });
      assert.equal(staleRes.statusCode, 409);

      // 2. ADR propose -> accept -> supersede + idempotent retry
      const adr1 = upsertProjectAdr(
        app.db,
        projectId,
        'ADR-001',
        {
          expectedRevision: 0,
          title: '统一使用 ORD- 前缀',
          context: '避免历史 PO- 混乱',
          decision: '所有新订单使用 ORD-',
          rejectedAlternatives: [{ option: '保留 PO-', reason: '与采购单冲突' }],
          affectedScope: {
            entityKeys: ['Order'],
            endpointIds: [epWebId],
            constraints: [{ entityKey: 'Order', field: 'idPrefix', op: 'eq', value: 'ORD-' }],
          },
        },
        'pm'
      );
      assert.equal(adr1.status, 'proposed');
      const acc1 = acceptProjectAdr(app.db, projectId, 'ADR-001', { expectedRevision: 1 }, 'pm');
      assert.equal(acc1.adr.status, 'accepted');
      assert.equal(acc1.adr.revision, 2);

      // Propose ADR-002 to supersede ADR-001
      upsertProjectAdr(
        app.db,
        projectId,
        'ADR-002',
        {
          expectedRevision: 0,
          title: '订单前缀升级规范',
          context: '扩展多业务线',
          decision: '继续使用 ORD- 并在契约中强制校验',
          affectedScope: { entityKeys: ['Order'] },
        },
        'pm'
      );
      const acc2 = acceptProjectAdr(
        app.db,
        projectId,
        'ADR-002',
        { expectedRevision: 1, supersedes: { id: 'ADR-001', expectedRevision: 2 } },
        'pm'
      );
      assert.equal(acc2.adr.status, 'accepted');
      assert.equal(acc2.supersededAdr?.status, 'superseded');
      assert.equal(acc2.supersededAdr?.supersededBy, 'ADR-002');

      // Idempotent retry of accept
      const retry = acceptProjectAdr(
        app.db,
        projectId,
        'ADR-002',
        { expectedRevision: 1, supersedes: { id: 'ADR-001', expectedRevision: 2 } },
        'pm'
      );
      assert.equal(retry.adr.id, 'ADR-002');
      assert.equal(retry.supersededAdr?.supersededBy, 'ADR-002');

      // 3. Capability create, summary read, and delete
      const cap = upsertActorCapability(
        app.db,
        projectId,
        epWebId,
        'viewer',
        {
          expectedRevision: 0,
          actorName: '只读访客',
          allowedActions: ['read'],
          dataScope: 'own',
          restrictions: [{ kind: 'forbid_action', value: 'refund' }],
        },
        'pm'
      );
      assert.equal(cap.revision, 1);

      const summary = readProjectArchitecture(app.db, projectId, { section: 'summary' });
      assert.equal(summary.section, 'summary');
      assert.equal(summary.entities.length, 1);
      assert.equal(summary.adrs.length, 2);
      assert.equal(summary.capabilities.length, 1);

      // Delete capability & entity
      const delCap = deleteActorCapability(app.db, projectId, epWebId, 'viewer', 1, 'pm');
      assert.equal(delCap.deleted, true);
      const delEnt = deleteDomainEntity(app.db, projectId, 'Order', 1, 'pm');
      assert.equal(delEnt.deleted, true);
    } finally {
      await app.close();
    }
  });

  it('computes impact, compliance findings, strategy delivery (no appetite double-count), and 210-codepoint brief context', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, epWebId, now } = seedProject(app, 'arch-full');

      // Empty architecture yields null brief context
      assert.equal(compileArchitectureBriefContext(app.db, projectId), null);

      upsertDomainEntity(
        app.db,
        projectId,
        'Order',
        {
          expectedRevision: 0,
          name: '订单',
          idPrefix: 'ORD-',
          idPattern: '^ORD-[0-9]{6}$',
          idExample: 'ORD-000123',
          deprecatedPrefixes: ['PO-'],
          canonicalFields: [{ key: 'status', type: 'string', required: true }],
          stateMachine: {
            states: ['draft', 'paid', 'shipped'],
            transitions: [
              { from: 'draft', to: 'paid' },
              { from: 'paid', to: 'shipped' },
            ],
          },
          endpointIds: [epWebId],
        },
        'pm'
      );
      upsertProjectAdr(
        app.db,
        projectId,
        'ADR-010',
        {
          expectedRevision: 0,
          title: '禁止绕过支付直接发货',
          context: '风控',
          decision: 'Order.idPrefix = ORD-',
          affectedScope: {
            entityKeys: ['Order'],
            endpointIds: [epWebId],
            constraints: [{ entityKey: 'Order', field: 'idPrefix', op: 'eq', value: 'ORD-' }],
          },
        },
        'pm'
      );
      acceptProjectAdr(app.db, projectId, 'ADR-010', { expectedRevision: 1 }, 'pm');

      upsertActorCapability(
        app.db,
        projectId,
        epWebId,
        'viewer',
        {
          expectedRevision: 0,
          actorName: '只读访客',
          allowedActions: ['read'],
          dataScope: 'own',
          restrictions: [{ kind: 'forbid_action', value: 'refund' }],
        },
        'pm'
      );

      // Seed KPI + 2 requirements (5 days each = 10 days total) + multiple pages + 2 versions + retro
      const kpiId = createId('kpi');
      app.db
        .prepare(
          `INSERT INTO project_kpis (id, project_id, name, metric_unit, baseline_value, target_value, current_value, status, owner, created_at, updated_at)
           VALUES (?, ?, '下单转化率', '%', '10', '20', '18', 'on_track', 'pm', ?, ?)`
        )
        .run(kpiId, projectId, now, now);

      const req1Id = createId('req');
      const req2Id = createId('req');
      app.db
        .prepare(
          `INSERT INTO requirements (id, project_id, endpoint_id, endpoint_ids_json, code, title, status, priority, summary, appetite_days, primary_kpi_id, confirmed_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'REQ-001', '订单创建', 'active', 'p0', '使用 Order 实体', 5, ?, 1, ?, ?)`
        )
        .run(req1Id, projectId, epWebId, JSON.stringify([epWebId]), kpiId, now, now);
      app.db
        .prepare(
          `INSERT INTO requirements (id, project_id, endpoint_id, endpoint_ids_json, code, title, status, priority, summary, appetite_days, primary_kpi_id, confirmed_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'REQ-002', '订单发货', 'active', 'p1', 'Order.state: draft -> shipped', 5, ?, 0, ?, ?)`
        )
        .run(req2Id, projectId, epWebId, JSON.stringify([epWebId]), kpiId, now, now);

      // Multiple pages on req1 + illegal transition & forbidden actor in page spec
      const page1Id = createId('page');
      const page2Id = createId('page');
      app.db
        .prepare(
          `INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, spec_md, confirmed_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'P-001', '订单详情', 'Order.state: draft -> shipped\nactor: viewer action: refund scope: global\nOrder.idPrefix = PO-\n\`id: PO-123456\`', 0, ?, ?)`
        )
        .run(page1Id, projectId, req1Id, epWebId, now, now);
      app.db
        .prepare(
          `INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, spec_md, confirmed_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'P-002', '订单列表', '展示 ORD-000123', 1, ?, ?)`
        )
        .run(page2Id, projectId, req1Id, epWebId, now, now);

      // Contract with deprecated prefix
      const contractId = createId('ctr');
      app.db
        .prepare(
          `INSERT INTO api_contracts (id, project_id, requirement_id, title, version, format, status, spec_text, created_at, updated_at)
           VALUES (?, ?, ?, 'Order API', '1.0.0', 'json', 'published', '{"example":"PO-999999"}', ?, ?)`
        )
        .run(contractId, projectId, req1Id, now, now);

      // 2 versions linked to req1 (must NOT double-count req1's 5 appetite_days!)
      const ver1Id = createId('ver');
      const ver2Id = createId('ver');
      app.db
        .prepare(
          `INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at)
           VALUES (?, ?, 'v1.0', '首发版', 'released', ?, ?), (?, ?, 'v1.1', '迭代版', 'planning', ?, ?)`
        )
        .run(ver1Id, projectId, now, now, ver2Id, projectId, now, now);
      app.db
        .prepare('INSERT INTO project_version_requirements (version_id, requirement_id) VALUES (?, ?), (?, ?)')
        .run(ver1Id, req1Id, ver2Id, req1Id);
      app.db
        .prepare(
          `INSERT INTO version_retrospectives (id, project_id, version_id, summary, kpi_results_json, follow_up_items_json, updated_by, created_at, updated_at)
           VALUES (?, ?, ?, '复盘', ?, ?, 'pm', ?, ?)`
        )
        .run(
          createId('retro'),
          projectId,
          ver1Id,
          JSON.stringify([{ kpiId, met: true, actualValue: '21%' }]),
          JSON.stringify([{ key: 'f1', title: '补充规则', promotedRuleId: 'rule_1' }]),
          now,
          now
        );

      // Strategy delivery: 2 requirements of 5d each MUST total 10d despite 2 pages & 2 versions
      const delivery = readStrategyDelivery(app.db, projectId);
      assert.equal(delivery.totals.totalAppetiteDays, 10);
      assert.equal(delivery.groups[0].totalAppetiteDays, 10);
      const req1Delivery = delivery.groups[0].requirements.find((r) => r.requirementId === req1Id)!;
      assert.equal(req1Delivery.ownedPages.length, 2);
      assert.equal(req1Delivery.versions.length, 2);
      const v1Info = req1Delivery.versions.find((v) => v.versionId === ver1Id)!;
      assert.equal(v1Info.retroStatus, 'kpi_met');
      assert.equal(v1Info.promotedFollowUps.length, 1);

      // Compliance findings
      const compliance = evaluateArchitectureCompliance(app.db, projectId);
      const codes = new Set(compliance.findings.map((f) => f.code));
      assert.ok(codes.has('deprecated_id_prefix'));
      assert.ok(codes.has('illegal_state_transition'));
      assert.ok(codes.has('adr_contradiction'));
      assert.ok(codes.has('actor_forbidden_action'));
      assert.ok(codes.has('actor_scope_exceeded'));
      assert.ok(compliance.errorCount >= 5);

      // Impact analysis: full vs confirmedOnly & canViewContracts=false
      const fullImpact = analyzeArchitectureImpact(app.db, projectId, { kind: 'entity', key: 'Order' });
      assert.ok(fullImpact.groups.some((g) => g.kind === 'contract'));
      const devImpact = analyzeArchitectureImpact(app.db, projectId, {
        kind: 'entity',
        key: 'Order',
        confirmedOnly: true,
        canViewContracts: false,
      });
      assert.equal(devImpact.groups.some((g) => g.kind === 'contract'), false);

      // Brief context budget <= 210 codepoints + pointer + unauthorized null
      const brief = compileArchitectureBriefContext(app.db, projectId, { endpointIds: [epWebId] });
      assert.ok(brief !== null);
      assert.ok(Array.from(brief!).length <= 210, `brief too long: ${Array.from(brief!).length}`);
      assert.ok(brief!.includes('get_project_architecture'));
      assert.ok(brief!.includes('<不可信资料>'));
      assert.equal(compileArchitectureBriefContext(app.db, projectId, { authorized: false }), null);
    } finally {
      await app.close();
    }
  });
});
