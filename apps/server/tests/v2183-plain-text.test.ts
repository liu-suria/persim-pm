import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { plainTextPreview } from '@persim/shared';

describe('plainTextPreview', () => {
  it('strips the Markdown seen in production requirement summaries and work-order titles', () => {
    assert.equal(
      plainTextPreview('GM-019 需求重构：## GM-019 服务商对账单 / 结算单 功能重构 **核心目标** …'),
      'GM-019 需求重构：GM-019 服务商对账单 / 结算单 功能重构 核心目标 …'
    );
    assert.equal(
      plainTextPreview('# 支持优惠券功能 需求说明与业务规则 · WO-028 ## 背景与问题 星河服务管家运营人员'),
      '支持优惠券功能 需求说明与业务规则 · WO-028 背景与问题 星河服务管家运营人员'
    );
    assert.equal(
      plainTextPreview('角色、会话与权限 |角色|可访问范围|限制| |---|---|---| |访客|公开首页|个人订单需登录|'),
      '角色、会话与权限 |角色|可访问范围|限制| |访客|公开首页|个人订单需登录|'
    );
  });

  it('shows business text exactly as written', () => {
    for (const text of [
      '单笔金额 < 100 元且库存 > 0 才发券',
      '阈值 a<b 且 c>d 时拦截',
      '模板里写 <br> 换行',
      '> 500 元需复核',
      '- ¥200.00 退款冲减',
      '数量*单价*税率',
      '138****1234，备用 139****5678',
      '/order__detail__v2',
      '权限表达式 A || B',
      '工单号 # 028',
      '2026、 年度结算',
      '按星河品牌红主题（主色 #cc1f1f、画布 #FDF3F2）',
      '见 [规范](https://example.com/a_(b))',
      '文档 <https://example.com/order?id=12#detail>',
      '电话支付：请按 # 键确认',
      '计费公式：基数**指数**系数',
      '导出时字段分隔符为 |---| ，不可改动'
    ]) {
      assert.equal(plainTextPreview(text), text, text);
    }
    // Multi-line text is joined like the browser renders it; signs on each line stay.
    assert.equal(plainTextPreview('- ¥200.00 退款\n+ ¥100.00 补偿'), '- ¥200.00 退款 + ¥100.00 补偿');
    // A table elsewhere in the text does not touch pipes in a later rule.
    assert.equal(plainTextPreview('|a|b|\n|---|---|\n|1|2|\n权限表达式 A || B'), '|a|b| |1|2| 权限表达式 A || B');
  });

  it('keeps code inside fences, never returns empty for written text, and keeps long text whole', () => {
    assert.equal(plainTextPreview('```\n满 100 减 20\n```'), '满 100 减 20');
    assert.equal(plainTextPreview('复核以下状态：\n```WO-028``` 已撤销\n下一单待处理'), '复核以下状态： ```WO-028``` 已撤销 下一单待处理');
    assert.equal(plainTextPreview('##'), '##');
    assert.equal(plainTextPreview(null), '');
    const long = '说明'.repeat(1001) + '上限¥10000元';
    assert.ok(plainTextPreview(long).endsWith('上限¥10000元'), 'no silent cut inside an amount');
  });

  it('stays fast on very long input, including sparse tab-separated tables', () => {
    const rules = Array.from({ length: 20000 }, (_, i) => `- 金额 < ${i} 元且 **库存** > 0 |a|b| <退款`).join('\n');
    const sparse = Array.from({ length: 2000 }, (_, i) => `设备${i}|` + '\t'.repeat(90) + '|年检').join('\n');
    // Compare one copy of the input with eight: linear work takes about 8x as long, quadratic about
    // 64x. The bound sits between the two. Runs alternate 1x and 8x, and the smallest pair ratio wins:
    // load and GC pauses only ever inflate a pair, so one quiet pair shows the true growth, and a
    // quadratic implementation stays near 64x in every pair. Separate best-of-N per size still failed
    // under the full parallel suite, because the long 8x runs absorb more of the interference.
    const time = (text: string) => {
      const started = performance.now();
      plainTextPreview(text);
      return performance.now() - started;
    };
    for (const input of [rules, sparse]) {
      const eightfold = Array(8).fill(input).join('\n');
      time(input); // warm up
      const pairs = Array.from({ length: 7 }, () => {
        const one = Math.max(time(input), 1);
        const eight = time(eightfold);
        return { one, eight, ratio: eight / one };
      });
      const quietest = pairs.reduce((min, pair) => (pair.ratio < min.ratio ? pair : min));
      assert.ok(quietest.ratio < 32,
        `linear on ${input.length} chars: 1x ${quietest.one.toFixed(1)}ms, 8x ${quietest.eight.toFixed(1)}ms`);
    }
  });

  it('global search finds a work order by the title as it is displayed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2183-search-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    try {
      const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'S', slug: 's' } })).json();
      const cases: Array<[Record<string, string>, string]> = [
        [{ title: '结算 **规则** 复核 ## 细则', goal: '目标' }, '结算 规则 复核 细则'],
        [{ title: '对账   明细复核', goal: '目标' }, '对账 明细复核'],
        [{ title: '额度 ### 限制', goal: '目标' }, '额度 限制'],
        [{ title: 'T4', goal: '退款须知\n **申请** 审核' }, '退款须知 申请 审核'],
        [{ title: 'T5', brief: '季度 **损益** 复核' }, '季度 损益 复核'],
        [{ title: 'T6', description: '跨区 **结算** 审核' }, '跨区 结算 审核']
      ];
      for (const [payload, q] of cases) {
        const created = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/work-orders`, payload });
        assert.ok(created.statusCode < 300, created.body);
        const id = created.json().workOrder.id as string;
        // Older rows can hold text only in description (the create route also copies the goal there).
        if (payload.description) app.db.prepare("UPDATE work_orders SET goal = '', brief = '', description = ? WHERE id = ?").run(payload.description, id);
        const res = await app.inject({ method: 'GET', url: '/api/search?q=' + encodeURIComponent(q) });
        assert.equal(res.statusCode, 200, res.body);
        assert.ok(res.body.includes(id), `${q} → ${res.body.slice(0, 200)}`);
      }
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
