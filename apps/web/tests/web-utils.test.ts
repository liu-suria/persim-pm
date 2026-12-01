import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrdScoreMeta } from '../src/lib/prd-score.js';
import { formatAttachmentSize, formatDateMinute, formatMonthDayTime, formatShortTimestamp } from '../src/lib/format.js';
import { endpointKindLabel, promptRoleLabel } from '../src/lib/labels.js';

test('getPrdScoreMeta: classifies null, high, medium, and low scores', () => {
  assert.equal(getPrdScoreMeta(null).label, '待质检');
  assert.equal(getPrdScoreMeta(undefined).label, '待质检');
  assert.equal(getPrdScoreMeta(90).label, '优秀');
  assert.equal(getPrdScoreMeta(85).label, '优秀');
  assert.equal(getPrdScoreMeta(60).label, '良好');
  assert.equal(getPrdScoreMeta(59).label, '待完善');
});

test('format utilities: format byte sizes and handle empty/invalid timestamps gracefully', () => {
  assert.equal(formatAttachmentSize(512), '512B');
  assert.equal(formatAttachmentSize(2048), '2.0KB');
  assert.equal(formatAttachmentSize(2 * 1024 * 1024), '2.0MB');
  assert.equal(formatMonthDayTime(''), '');
  assert.equal(formatMonthDayTime('not-a-date'), 'not-a-date');
  assert.equal(formatShortTimestamp(null), '—');
});

test('label mappers: translate known codes and fall back to custom codes', () => {
  assert.equal(endpointKindLabel('mobile'), '移动端 App');
  assert.equal(endpointKindLabel('custom-tv'), 'custom-tv');
  assert.equal(endpointKindLabel(''), '');
  assert.equal(promptRoleLabel('prd'), 'PRD 编写');
  assert.equal(promptRoleLabel('custom-role'), 'custom-role');
  assert.equal(promptRoleLabel(null), '');
});

test('timestamp formatters agree on missing and invalid input', () => {
  assert.equal(formatShortTimestamp(null), '—');
  assert.equal(formatShortTimestamp('not-a-date'), 'not-a-date');
  assert.equal(formatShortTimestamp('2026-12-02T06:07:00Z'), formatMonthDayTime('2026-12-02T06:07:00Z'));
  assert.equal(formatDateMinute('not-a-date'), 'not-a-date');
  const local = new Date(2026, 11, 2, 9, 5);
  assert.equal(formatDateMinute(local.toISOString()), '2026-12-02 09:05');
});
