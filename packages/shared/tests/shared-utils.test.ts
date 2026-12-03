import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRequirementListOrder, computeLineDiff, csvEscapeCell, plainTextPreview, visibleSearchText, WORKBENCH_ROLES, isConfigAdmin, isContractEditor, isProductEditor, isWorkbenchRole } from '../src/index.js';

test('computeLineDiff: detects additions, removals, unchanged lines, and line numbers', () => {
  const diff = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
  assert.equal(diff.truncated, false);
  assert.equal(diff.approximate, false);
  assert.equal(diff.unchanged, 2);
  assert.equal(diff.removed, 1);
  assert.equal(diff.added, 2);
  assert.deepEqual(
    diff.lines.map((l) => [l.type, l.text, l.oldLineNo, l.newLineNo]),
    [
      ['equal', 'a', 1, 1],
      ['remove', 'b', 2, null],
      ['add', 'b2', null, 2],
      ['equal', 'c', 3, 3],
      ['add', 'd', null, 4],
    ]
  );
});

test('computeLineDiff: marks truncated when line count exceeds maxLines', () => {
  const big = Array.from({ length: 12 }, (_, i) => `line-${i}`).join('\n');
  const diff = computeLineDiff(big, big + '\nextra', 10);
  assert.equal(diff.truncated, true);
  assert.equal(diff.lines.length, 10);
});

test('plainTextPreview & visibleSearchText: strips markdown noise while preserving meaningful symbols', () => {
  assert.equal(plainTextPreview('## 背景\n**核心目标**：提升转化率'), '背景 核心目标：提升转化率');
  assert.equal(plainTextPreview('138****1234 | 按 # 键'), '138****1234 | 按 # 键');
  assert.equal(plainTextPreview('```ts\nconst x = 1;\n```'), 'const x = 1;');
  assert.equal(plainTextPreview('   '), '');
  assert.equal(visibleSearchText('', null, '## **登录页** 优化'), '登录页 优化');
});

test('csvEscapeCell: neutralizes spreadsheet formula injection and escapes quotes', () => {
  assert.equal(csvEscapeCell('plain'), '"plain"');
  assert.equal(csvEscapeCell('a"b'), '"a""b"');
  assert.equal(csvEscapeCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
  assert.equal(csvEscapeCell('+cmd'), '"\'+cmd"');
  assert.equal(csvEscapeCell('-1+2'), '"\'-1+2"');
  assert.equal(csvEscapeCell('@evil'), '"\'@evil"');
  assert.equal(csvEscapeCell(null), '""');
});

test('requirement lists put pins first and sort codes naturally with stable case-insensitive ties', () => {
  const rows = [
    { id: 'first tie', code: 'r02' },
    { id: 'pin two', code: 'R2', pinned: true },
    { id: 'missing', code: null },
    { id: 'ten', code: 'R10' },
    { id: 'second tie', code: 'R2', pinned: false },
    { id: 'pin ten', code: 'r10', pinned: true },
  ];
  assert.equal(compareRequirementListOrder(rows[0], rows[4]), 0);
  assert.equal(compareRequirementListOrder({ code: 2 }, { code: '2' }), 0);
  assert.deepEqual(rows.sort(compareRequirementListOrder).map(r => r.id),
    ['pin ten', 'pin two', 'ten', 'first tie', 'second tie', 'missing']);
});

test('roles: manager, product and contract groups answer exactly for known roles', () => {
  assert.deepEqual(WORKBENCH_ROLES.filter(isConfigAdmin), ['admin', 'pm']);
  assert.deepEqual(WORKBENCH_ROLES.filter(isProductEditor), ['admin', 'pm', 'designer']);
  assert.deepEqual(WORKBENCH_ROLES.filter(isContractEditor), ['admin', 'pm', 'dev']);
  for (const role of [null, undefined, '', 'PM', 'Admin', 'customer', 'owner']) {
    assert.equal(isConfigAdmin(role), false, String(role));
    assert.equal(isWorkbenchRole(role), false, String(role));
  }
  assert.equal(isWorkbenchRole('reviewer'), true);
});
