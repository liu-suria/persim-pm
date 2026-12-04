import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrdScoreMeta } from '../src/lib/prd-score.js';
import { formatBytes, formatDate, formatPreciseTime, formatRelativeTime, formatTimestamp } from '../src/lib/format.js';
import { endpointKindLabel, memberRoleLabel, promptRoleLabel, workbenchRoleLabel } from '../src/lib/labels.js';

test('getPrdScoreMeta: classifies null, high, medium, and low scores', () => {
  assert.equal(getPrdScoreMeta(null).label, '待质检');
  assert.equal(getPrdScoreMeta(undefined).label, '待质检');
  assert.equal(getPrdScoreMeta(90).label, '优秀');
  assert.equal(getPrdScoreMeta(85).label, '优秀');
  assert.equal(getPrdScoreMeta(60).label, '良好');
  assert.equal(getPrdScoreMeta(59).label, '待完善');
});

test('format utilities: format byte sizes and handle empty/invalid timestamps gracefully', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB');
  assert.equal(formatBytes(1.25 * 1024 * 1024 * 1024), '1.25 GB');
  for (const missing of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) assert.equal(formatBytes(missing), '0 B');
});

test('label mappers: translate known codes and fall back to custom codes', () => {
  assert.equal(endpointKindLabel('mobile'), '移动端 App');
  assert.equal(endpointKindLabel('custom-tv'), 'custom-tv');
  assert.equal(endpointKindLabel(''), '');
  assert.equal(promptRoleLabel('prd'), 'PRD 编写');
  assert.equal(promptRoleLabel('custom-role'), 'custom-role');
  assert.equal(promptRoleLabel(null), '');
});

test('every time display follows the four shared rules', () => {
  const now = new Date(2026, 11, 2, 12, 0, 0);
  const sameYear = new Date(2026, 11, 2, 9, 5, 7);
  const lastYear = new Date(2025, 0, 3, 18, 30, 0);
  assert.equal(formatTimestamp(sameYear, '', now), '12-02 09:05');
  assert.equal(formatTimestamp(lastYear.toISOString(), '', now), '2025-01-03 18:30');
  assert.equal(formatDate(sameYear), '2026-12-02');
  assert.equal(formatPreciseTime(sameYear), '2026-12-02 09:05:07');
  assert.equal(formatRelativeTime(new Date(now.getTime() - 20_000), '', now), '刚刚');
  assert.equal(formatRelativeTime(new Date(now.getTime() - 5 * 60_000), '', now), '5 分钟前');
  assert.equal(formatRelativeTime(new Date(now.getTime() - 3 * 3_600_000), '', now), '3 小时前');
  assert.equal(formatRelativeTime(new Date(now.getTime() - 3 * 86_400_000), '', now), '3 天前');
  assert.equal(formatRelativeTime(lastYear, '', now), '2025-01-03 18:30');
  assert.equal(formatDate('2026-01-01'), '2026-01-01');
  assert.equal(formatDate('2026-02-30'), '2026-02-30');
  for (const format of [formatTimestamp, formatDate, formatPreciseTime, formatRelativeTime]) {
    assert.equal(format(null), '');
    assert.equal(format(undefined, '—'), '—');
    assert.equal(format('not-a-date'), 'not-a-date');
  }
});

test('requestJson rejects an HTML page answered with status 200', async () => {
  const { requestJson } = await import('../src/lib/api/client.js');
  const { ApiError } = await import('../src/lib/api-types/index.js');
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  try {
    await assert.rejects(requestJson('/api/projects/p/annotations', { method: 'POST', body: '{}' }), (err: unknown) => err instanceof ApiError);
    globalThis.fetch = async () => new Response('Please sign in', { status: 200, headers: { 'content-type': 'text/plain' } });
    await assert.rejects(requestJson('/api/x'), (err: unknown) => err instanceof ApiError);
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await requestJson('/api/x', { method: 'DELETE' }), null);
    globalThis.fetch = async () => Response.json({ annotation: { id: 'a' } });
    assert.deepEqual(await requestJson('/api/x'), { annotation: { id: 'a' } });
  } finally {
    globalThis.fetch = original;
  }
});

test('page specs keep field constraints and edge states through a visual save', async () => {
  const { composeSpecMarkdown, parseSpecSections } = await import('../src/lib/page-spec-sections.js');
  const md = [
    '## 字段约束与输入规则',
    '- **手机号** | 必填 | 11 位数字',
    '- **备注** | 非必填 | 不超过 200 字',
    '- **门牌号**：选填，最多 20 字',
    '## 状态与异常边界',
    '- **空态**：展示「暂无订单」与新建入口',
    '- 超出服务范围 | 提示更换地址',
    '## 校验提示与文案',
    '- **手机号格式错误**：请输入 11 位手机号',
  ].join('\n');
  const parsed = parseSpecSections(md);
  assert.deepEqual(parsed.fieldItems.map(f => [f.field, f.required]), [['手机号', 'required'], ['备注', 'optional'], ['门牌号', 'optional']]);
  assert.equal(parsed.edgeItems.length, 2);
  const saved = composeSpecMarkdown({ copyItems: parsed.copyItems, logicMd: parsed.logicMd, diffItems: parsed.diffItems,
    notifItems: parsed.notifItems, fieldItems: parsed.fieldItems, edgeItems: parsed.edgeItems });
  const again = parseSpecSections(saved);
  assert.deepEqual(again.fieldItems.map(f => [f.field, f.required, f.rule]), parsed.fieldItems.map(f => [f.field, f.required, f.rule]));
  assert.deepEqual(again.edgeItems.map(e => [e.scene, e.behavior]), parsed.edgeItems.map(e => [e.scene, e.behavior]));
  assert.equal(composeSpecMarkdown({ copyItems: again.copyItems, logicMd: again.logicMd, diffItems: again.diffItems,
    notifItems: again.notifItems, fieldItems: again.fieldItems, edgeItems: again.edgeItems }), saved);
});

test('role labels: workbench accounts and project members each have one vocabulary', () => {
  assert.equal(workbenchRoleLabel('designer'), '设计师');
  assert.equal(workbenchRoleLabel('reviewer'), '评审员');
  assert.equal(memberRoleLabel('designer'), 'UI/UX 设计师');
  assert.equal(memberRoleLabel('DEV'), '全栈研发');
  assert.equal(memberRoleLabel('custom_role'), 'custom_role');
  assert.equal(workbenchRoleLabel('custom_role'), 'custom_role');
  assert.equal(memberRoleLabel(null), '');
});


// One place turns a project's public domain into a link (lib/review-links.ts reviewSiteOrigin).
test('no web source but review-links builds an https origin from a domain by hand', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(name) || path.endsWith(join('lib', 'review-links.ts'))) continue;
      if (readFileSync(path, 'utf8').includes('`https://${')) offenders.push(path);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

test('reviewSiteOrigin keeps a scheme, adds https, drops trailing slashes and empty domains', async () => {
  const { reviewSiteOrigin } = await import('../src/lib/review-links');
  assert.equal(reviewSiteOrigin(' review.example.com/ '), 'https://review.example.com');
  assert.equal(reviewSiteOrigin('http://local.test//'), 'http://local.test');
  assert.equal(reviewSiteOrigin('  '), null);
  assert.equal(reviewSiteOrigin(null), null);
});
