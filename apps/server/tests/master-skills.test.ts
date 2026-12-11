import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';
import {
  MASTER_SKILLS,
  parseSkillFrontmatter,
  type MasterSkillStage
} from '../src/modules/knowledge/master-skills.js';

const REQUIRED_SECTIONS = [
  '## 适用条件',
  '## 输入',
  '## 步骤',
  '## 交付物',
  '## 完成判据',
  '## 引用'
] as const;

const EXPECTED_STAGE_COUNTS: Record<MasterSkillStage, number> = {
  discovery: 3,
  prd: 3,
  prototype: 3,
  engineering: 2,
  review: 2,
  release: 2
};

describe('master skills catalog & MCP retrieval', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let projectAId: string;
  let projectBId: string;

  async function mcpCall(method: string, params?: Record<string, unknown>) {
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { cookie: adminCookie },
      payload: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  }

  before(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
    const ts = '2026-01-01T00:00:00.000Z';
    app.db
      .prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)')
      .run('u_admin', 'admin', 'Admin', 'admin', hashPassword('Fixture-Only-2026!'), ts);
    adminCookie = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'u_admin');

    const projA = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: { name: 'Alpha', slug: 'alpha-skills' }
    });
    assert.equal(projA.statusCode, 201, projA.body);
    projectAId = projA.json().id;

    const projB = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: { name: 'Beta', slug: 'beta-skills' }
    });
    assert.equal(projB.statusCode, 201, projB.body);
    projectBId = projB.json().id;
  });

  after(async () => {
    await app.close();
  });

  it('defines 15 unique canonical master skills covering all 6 stages with strict 6-section format and length bounds', () => {
    assert.equal(MASTER_SKILLS.length, 15);

    const ids = new Set<string>();
    const slugs = new Set<string>();
    const deliverables = new Set<string>();
    const stageCounts: Record<string, number> = {};

    for (const skill of MASTER_SKILLS) {
      assert.equal(skill.id, `skill_${skill.slug}`);
      assert.ok(!ids.has(skill.id), `duplicate id: ${skill.id}`);
      assert.ok(!slugs.has(skill.slug), `duplicate slug: ${skill.slug}`);
      assert.ok(!deliverables.has(skill.deliverable), `duplicate deliverable: ${skill.deliverable}`);
      ids.add(skill.id);
      slugs.add(skill.slug);
      deliverables.add(skill.deliverable);

      stageCounts[skill.taskStage] = (stageCounts[skill.taskStage] ?? 0) + 1;

      assert.ok(
        skill.content.length <= 1000,
        `${skill.slug} total content too long: ${skill.content.length} chars (max 1000)`
      );

      const body = skill.content.replace(/^---[\s\S]*?---\s*/, '');
      assert.ok(
        body.length >= 450 && body.length <= 800,
        `${skill.slug} body length ${body.length} outside 450-800`
      );

      for (const section of REQUIRED_SECTIONS) {
        assert.ok(skill.content.includes(section), `${skill.slug} missing section ${section}`);
      }

      const fm = parseSkillFrontmatter(skill.content);
      assert.equal(fm.name, skill.slug);
      assert.equal(fm.title, skill.title);
      assert.equal(fm.stage, skill.taskStage);
      assert.equal(fm.description, skill.description);
      assert.equal(fm.deliverable, skill.deliverable);
      assert.ok(fm.tags.length >= 3, `${skill.slug} should have tags`);
    }

    assert.deepEqual(stageCounts, EXPECTED_STAGE_COUNTS);
  });

  it('searches compact skill cards (max 3) and retrieves full playbook over /mcp JSON-RPC', async () => {
    const listed = await mcpCall('tools/list');
    const toolNames = (listed.result.tools as Array<{ name: string }>).map(t => t.name);
    assert.ok(toolNames.includes('search_project_knowledge'));
    assert.ok(toolNames.includes('get_workbench_skill'));

    const searchRes = await mcpCall('tools/call', {
      name: 'search_project_knowledge',
      arguments: { kind: 'skill', taskStage: 'prd', query: '决策表' }
    });
    assert.ok(!searchRes.result.isError, searchRes.result.content[0].text);
    const searchPayload = JSON.parse(searchRes.result.content[0].text);
    assert.equal(searchPayload.kind, 'skill');
    assert.ok(searchPayload.items.length >= 1 && searchPayload.items.length <= 3);
    assert.equal(searchPayload.items[0].id, 'skill_policy-decision-table');
    assert.equal(searchPayload.items[0].slug, 'policy-decision-table');
    assert.equal(searchPayload.items[0].taskStage, 'prd');
    assert.equal(searchPayload.items[0].content, undefined);
    assert.match(searchPayload.hint, /get_workbench_skill/);

    // Broad search without query caps at 3 cards while reporting total
    const broadRes = await mcpCall('tools/call', {
      name: 'search_project_knowledge',
      arguments: { kind: 'skill' }
    });
    const broadPayload = JSON.parse(broadRes.result.content[0].text);
    assert.equal(broadPayload.total, 15);
    assert.equal(broadPayload.items.length, 3);

    // Fetch full playbook by slug and by full ID
    for (const idOrSlug of ['policy-decision-table', 'skill_policy-decision-table']) {
      const getRes = await mcpCall('tools/call', {
        name: 'get_workbench_skill',
        arguments: { idOrSlug }
      });
      assert.ok(!getRes.result.isError, getRes.result.content[0].text);
      const getPayload = JSON.parse(getRes.result.content[0].text);
      assert.equal(getPayload.id, 'skill_policy-decision-table');
      assert.equal(getPayload.slug, 'policy-decision-table');
      assert.equal(getPayload.taskStage, 'prd');
      for (const section of REQUIRED_SECTIONS) {
        assert.ok(getPayload.content.includes(section));
      }
    }
  });

  it('respects enabled flag, project visibility, and preserves default evidence search behavior', async () => {
    const ts = '2026-01-01T00:00:00.000Z';
    app.db
      .prepare(
        `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at, task_stage)
         VALUES ('skill_alpha_custom', ?, 'project', 'skill', 'Alpha 专属对账法',
                 '---\nname: alpha-custom\nstage: engineering\ndescription: Alpha 项目专属对账手册\ndeliverable: Alpha 对账单\ntags: [alpha]\n---\n\n## 适用条件\n仅限 Alpha。',
                 1, ?, 'engineering')`
      )
      .run(projectAId, ts);

    // Visible with projectAId
    const hitA = await mcpCall('tools/call', {
      name: 'get_workbench_skill',
      arguments: { idOrSlug: 'alpha-custom', projectId: projectAId }
    });
    assert.ok(!hitA.result.isError, hitA.result.content[0].text);
    assert.equal(JSON.parse(hitA.result.content[0].text).id, 'skill_alpha_custom');

    // Hidden from projectBId
    const missB = await mcpCall('tools/call', {
      name: 'get_workbench_skill',
      arguments: { idOrSlug: 'alpha-custom', projectId: projectBId }
    });
    assert.equal(missB.result.isError, true);

    // Disabled global skill is hidden
    app.db.prepare("UPDATE knowledge_rules SET enabled = 0 WHERE id = 'skill_failure-minimization'").run();
    const disabledGet = await mcpCall('tools/call', {
      name: 'get_workbench_skill',
      arguments: { idOrSlug: 'failure-minimization' }
    });
    assert.equal(disabledGet.result.isError, true);
    app.db.prepare("UPDATE knowledge_rules SET enabled = 1 WHERE id = 'skill_failure-minimization'").run();

    // Default evidence mode remains unchanged
    const evidenceRes = await mcpCall('tools/call', {
      name: 'search_project_knowledge',
      arguments: { projectId: projectAId, query: '' }
    });
    assert.ok(!evidenceRes.result.isError, evidenceRes.result.content[0].text);
    assert.ok(Array.isArray(JSON.parse(evidenceRes.result.content[0].text).items));
  });
});
