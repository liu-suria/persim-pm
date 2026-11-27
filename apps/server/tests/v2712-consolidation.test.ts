import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './fixtures/authenticated-setup.js';
import { validateSafeLintRegex } from '../src/modules/ai-governance/lint-guards.js';
import { parseJsonOr, safeParseJson } from '../src/utils/json.js';

const PWD = 'Suria-Test-2026';
const cookieOf = (raw: string | string[] | undefined) => String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];

describe('v2.7.12 consolidation', () => {
  it('rejects catastrophic regex shapes but keeps everyday PM rules', () => {
    for (const bad of ['(a+)+$', '(a|aa)+$', '(\\w|\\d)+$', '(x+x+)+y', '(a)\\1']) {
      assert.equal(validateSafeLintRegex(bad).ok, false, bad);
    }
    for (const good of ['点击此处', '请(先|务必)登录', '\\d{3,}元', '(确定|取消)按钮', '温馨提示[:：]']) {
      assert.equal(validateSafeLintRegex(good).ok, true, good);
    }
  });

  it('limits global lint guards to admins / PMs; project guards stay open', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: PWD } });
      const admin = { cookie: cookieOf(setup.headers['set-cookie']) };
      await app.inject({ method: 'POST', url: '/api/workbench-users', headers: admin, payload: { username: 'designer1', role: 'designer', password: PWD } });
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'designer1', password: PWD } });
      const designer = { cookie: cookieOf(login.headers['set-cookie']) };
      const pid = (await app.inject({ method: 'POST', url: '/api/projects', headers: admin, payload: { name: 'g', slug: 'g1' } })).json().id;

      const guard = { title: '禁止说明书腔', pattern: '通过本页面您可以', fixHint: '直接说结果' };
      const globalByDesigner = await app.inject({ method: 'POST', url: '/api/ai-governance/lint-guards', headers: designer, payload: { ...guard, scope: 'global' } });
      assert.equal(globalByDesigner.statusCode, 403, globalByDesigner.body);
      const projectByDesigner = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards',
        headers: designer,
        payload: { ...guard, scope: 'project', projectId: pid }
      });
      assert.ok([200, 201].includes(projectByDesigner.statusCode), projectByDesigner.body);
      const globalByAdmin = await app.inject({ method: 'POST', url: '/api/ai-governance/lint-guards', headers: admin, payload: { ...guard, scope: 'global' } });
      assert.ok([200, 201].includes(globalByAdmin.statusCode), globalByAdmin.body);
    } finally {
      await app.close();
    }
  });

  it('shares one JSON helper', () => {
    assert.deepEqual(safeParseJson('{"a":1}'), { a: 1 });
    assert.equal(safeParseJson('not json'), 'not json');
    assert.deepEqual(parseJsonOr<string[]>('x', []), []);
    assert.deepEqual(parseJsonOr<number[]>('[1]', []), [1]);
  });
});
