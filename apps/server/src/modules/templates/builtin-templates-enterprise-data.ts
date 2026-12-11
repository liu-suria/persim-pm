/** Built-in SaaS and finance prototype template payloads. */
import { DESKTOP_ADMIN_HEAD_TAGS, type BuiltinTemplateDefinition } from './builtin-templates-data.js';

export const ENTERPRISE_BUILTIN_TEMPLATES: BuiltinTemplateDefinition[] = [
  {
    id: 'tpl_saas_workspace',
    slug: 'saas-b2b-workspace',
    name: '企业 SaaS / B2B 协作与审批工作台模板',
    industry: 'saas',
    endpointKind: 'desktop',
    description:
      '适用于 CRM、OA 审批、工单协同、项目管理等 B2B SaaS 场景：Atomic v2 指标卡、筛选栏、状态 Tab、精密审批表（`.cell-actions` 操作组）与分页栏。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F8FAFC',
      cardBg: '#FFFFFF',
      border: '#E2E8F0',
      textPrimary: '#0F172A',
      textSecondary: '#64748B',
      controlHeight: '34px',
      radius: '8px',
      tableDensity: 'normal',
      shadowStyle: 'subtle'
    },
    sopRules: [
      '1. 组件复用：通过 `persim:shared/desktop/*` 加载后台套件，复用 `data-ctrl="page-header"` / `kpi-grid` / `filter-bar` / `tabs` / `data-table` / `badge` / `pagination`。',
      '2. 表格操作列：操作按钮统一包裹在 `<div class="cell-actions">` 内，严禁在 `<td>` 上直接声明 `display:flex`。',
      '3. 权限与操作层级：查询按钮用 `data-variant="query"`，主创建用 `data-variant="primary"`，驳回/停用等高危操作用 `data-variant="danger"` 并配二次确认；预置多状态真实样本行与空态占位模板。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
${DESKTOP_ADMIN_HEAD_TAGS}
  <style data-page>
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--ui-bg, #f8fafc); color: var(--ui-text, #0f172a); }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .table-card { background: var(--ui-card-bg, #ffffff); border: 1px solid var(--ui-border, #e7e5e4); border-radius: var(--ui-radius, 8px); overflow: hidden; }
    .table-card [data-ctrl="data-table"] { border: 0; border-radius: 0; }
    .table-footer { padding: 0 16px 12px; }
    .col-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--ui-primary, #b45309); font-weight: 600; white-space: nowrap; }
    .col-actions { width: 168px; min-width: 168px; white-space: nowrap; }
    .cell-actions { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    [data-ctrl="filter-bar"] [data-slot="more"][hidden] { display: none; }
    .empty-state { padding: 36px 16px; text-align: center; color: var(--ui-text-secondary, #78716c); font-size: 13px; }
  </style>
</head>
<body class="ui-page">
  <main class="shell-main">
    <header data-ctrl="page-header" data-variant="list">
      <div>
        <h1 data-slot="title">{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</h1>
      </div>
      <div data-slot="actions">
        <button type="button" data-ctrl="button" data-size="sm">视图切换</button>
        <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">+ 发起审批</button>
      </div>
    </header>
    <section data-ctrl="kpi-grid" data-variant="4-col">
      <div data-slot="item"><span data-slot="label">待我审批</span><strong data-slot="value" data-accent="brand">6</strong><small data-slot="meta">2 条即将超时</small></div>
      <div data-slot="item"><span data-slot="label">启用流程</span><strong data-slot="value">18</strong><small data-slot="meta">覆盖 5 个业务部门</small></div>
      <div data-slot="item"><span data-slot="label">本月已办结</span><strong data-slot="value">142</strong><small data-slot="meta">平均耗时 3.4 小时</small></div>
      <div data-slot="item"><span data-slot="label">已驳回 / 停用</span><strong data-slot="value">5</strong><small data-slot="meta">待申请人补充材料</small></div>
    </section>
    <form data-ctrl="filter-bar" data-variant="expandable" onsubmit="return false;">
      <div data-slot="row">
        <label data-slot="field" data-filter-type="input-keyword">
          <span>审批单号 / 事项关键词</span>
          <input class="ui-input" placeholder="请输入单号、申请人或标题" />
        </label>
        <label data-slot="field" data-filter-type="select-sm">
          <span>审批状态</span>
          <select class="ui-select"><option>全部</option><option>待审核</option><option>启用</option><option>停用</option></select>
        </label>
        <label data-slot="field" data-filter-type="select">
          <span>流程类型</span>
          <select class="ui-select"><option>全部流程</option><option>采购申请</option><option>合同用印</option><option>权限开通</option></select>
        </label>
        <div data-slot="actions">
          <button type="button" data-ctrl="button" data-variant="query" data-size="sm">查询</button>
          <button type="reset" data-ctrl="button" data-size="sm">重置</button>
          <button type="button" data-ctrl="button" data-variant="ghost" data-size="sm" onclick="var p=document.getElementById('saasMoreFilters');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
        </div>
      </div>
      <div id="saasMoreFilters" data-slot="more" hidden>
        <label data-slot="field" data-filter-type="select">
          <span>所属部门</span>
          <select class="ui-select"><option>全部部门</option><option>产品研发部</option><option>市场运营部</option><option>财务法务部</option></select>
        </label>
        <label data-slot="field" data-filter-type="date">
          <span>提交日期</span>
          <input class="ui-input" type="date" aria-label="提交日期" />
        </label>
      </div>
    </form>
    <section class="table-card">
      <nav data-ctrl="tabs" role="tablist">
        <button type="button" data-slot="item" class="is-active" aria-selected="true">待我审批 (6)</button>
        <button type="button" data-slot="item">我发起的 (14)</button>
        <button type="button" data-slot="item">抄送我的 (22)</button>
      </nav>
      <div data-ctrl="data-table">
        <table data-slot="table">
          <thead>
            <tr>
              <th>审批单号</th>
              <th>事项标题</th>
              <th>发起人</th>
              <th>状态</th>
              <th>提交时间</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="col-code">APR-20261201-08</td>
              <td>Q4 云资源扩容采购申请</td>
              <td>陈明 · 产品研发部</td>
              <td><span data-ctrl="badge" data-variant="warning">待审核</span></td>
              <td>2026-12-01 10:15</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="primary" data-size="sm">同意</button><button type="button" data-ctrl="button" data-variant="danger" data-size="sm">驳回</button></div></td>
            </tr>
            <tr>
              <td class="col-code">APR-20261130-21</td>
              <td>华东大区年度框架协议用印</td>
              <td>林薇 · 市场运营部</td>
              <td><span data-ctrl="badge" data-variant="success">启用</span></td>
              <td>2026-11-30 16:40</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">查看</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">归档</button></div></td>
            </tr>
            <tr>
              <td class="col-code">APR-20261129-14</td>
              <td>测试环境公网白名单临时规则</td>
              <td>周磊 · 基础架构组</td>
              <td><span data-ctrl="badge" data-variant="neutral">停用</span></td>
              <td>2026-11-29 11:05</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">重新发起</button></div></td>
            </tr>
            <!-- 空态占位模板（筛选无结果时替换 tbody）：<tr><td colspan="6"><div class="empty-state">当前条件下暂无审批单据，点击「重置」查看全部流程。</div></td></tr> -->
          </tbody>
        </table>
      </div>
      <div class="table-footer">
        <nav data-ctrl="pagination" aria-label="分页">
          <span data-slot="total">共 42 条记录 · 第 1 / 5 页</span>
          <div data-slot="pages">
            <button type="button" disabled>上一页</button>
            <button type="button" class="is-active">1</button>
            <button type="button">2</button>
            <button type="button">3</button>
            <button type="button">下一页</button>
          </div>
        </nav>
      </div>
    </section>
  </main>
</body>
</html>`
  },
  {
    id: 'tpl_finance_admin',
    slug: 'finance-settlement-admin',
    name: '金融财务 / 对账与分账结算台模板',
    industry: 'finance',
    endpointKind: 'desktop',
    description:
      '适用于资金流水、服务商对账单、分佣结算、提现审核等财务场景：Atomic v2 4 栏资金指标卡、筛选栏、等宽数字对账表与分页栏。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F5F7FA',
      cardBg: '#FFFFFF',
      border: '#DCE3EC',
      textPrimary: '#111827',
      textSecondary: '#6B7280',
      controlHeight: '34px',
      radius: '6px',
      tableDensity: 'compact',
      shadowStyle: 'subtle'
    },
    sopRules: [
      '1. 组件复用：通过 `persim:shared/desktop/*` 引入后台套件，复用 `data-ctrl="page-header"` / `kpi-grid` / `filter-bar` / `data-table` / `badge` / `pagination`。',
      '2. 金额与字段铁律：所有金额列右对齐并开启 `tabular-nums`（千分位逗号、两位小数），分摊明细之和必须等于总额，操作列按钮统一包裹在 `.cell-actions` 内。',
      '3. 审核留痕：预置待审核 / 已打款 / 对账异常等多状态样本行、分页栏与空态占位模板。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
${DESKTOP_ADMIN_HEAD_TAGS}
  <style data-page>
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--ui-bg, #f5f7fa); color: var(--ui-text, #111827); }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .table-card { background: var(--ui-card-bg, #ffffff); border: 1px solid var(--ui-border, #e7e5e4); border-radius: var(--ui-radius, 8px); overflow: hidden; }
    .table-card [data-ctrl="data-table"] { border: 0; border-radius: 0; }
    .table-footer { padding: 0 16px 12px; }
    .col-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .col-num-strong { text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; white-space: nowrap; }
    .col-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
    .col-actions { width: 168px; min-width: 168px; white-space: nowrap; }
    .cell-actions { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    [data-ctrl="filter-bar"] [data-slot="more"][hidden] { display: none; }
    .empty-state { padding: 36px 16px; text-align: center; color: var(--ui-text-secondary, #78716c); font-size: 13px; }
  </style>
</head>
<body class="ui-page">
  <main class="shell-main">
    <header data-ctrl="page-header" data-variant="list">
      <div>
        <h1 data-slot="title">{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</h1>
      </div>
      <div data-slot="actions">
        <button type="button" data-ctrl="button" data-size="sm">导出对账单</button>
        <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">发起批量结算</button>
      </div>
    </header>
    <section data-ctrl="kpi-grid" data-variant="4-col">
      <div data-slot="item"><span data-slot="label">本期实收总额</span><strong data-slot="value">¥482,650.00</strong><small data-slot="meta">共 1,284 笔交易</small></div>
      <div data-slot="item"><span data-slot="label">平台分佣</span><strong data-slot="value">¥48,265.00</strong><small data-slot="meta">综合费率 10.0%</small></div>
      <div data-slot="item"><span data-slot="label">待结算金额</span><strong data-slot="value">¥126,400.00</strong><small data-slot="meta">涉及 14 家服务商</small></div>
      <div data-slot="item"><span data-slot="label">差错待核销</span><strong data-slot="value" data-accent="brand">¥1,280.00</strong><small data-slot="meta">2 笔通道差异待复核</small></div>
    </section>
    <form data-ctrl="filter-bar" data-variant="expandable" onsubmit="return false;">
      <div data-slot="row">
        <label data-slot="field" data-filter-type="input-keyword">
          <span>结算单号 / 商户名称</span>
          <input class="ui-input" placeholder="输入结算单号、商户或凭证号" />
        </label>
        <label data-slot="field" data-filter-type="select-sm">
          <span>结算状态</span>
          <select class="ui-select"><option>全部</option><option>待审核</option><option>已打款</option><option>对账异常</option></select>
        </label>
        <label data-slot="field" data-filter-type="date">
          <span>结算账期</span>
          <input class="ui-input" type="month" aria-label="结算账期" />
        </label>
        <div data-slot="actions">
          <button type="button" data-ctrl="button" data-variant="query" data-size="sm">查询</button>
          <button type="reset" data-ctrl="button" data-size="sm">重置</button>
          <button type="button" data-ctrl="button" data-variant="ghost" data-size="sm" onclick="var p=document.getElementById('finMoreFilters');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
        </div>
      </div>
      <div id="finMoreFilters" data-slot="more" hidden>
        <label data-slot="field" data-filter-type="select">
          <span>打款渠道</span>
          <select class="ui-select"><option>全部渠道</option><option>对公银行</option><option>微信商户号</option><option>支付宝企业户</option></select>
        </label>
      </div>
    </form>
    <section class="table-card">
      <div data-ctrl="data-table">
        <table data-slot="table">
          <thead>
            <tr>
              <th>结算单号</th>
              <th>结算主体</th>
              <th class="col-num">应收总额</th>
              <th class="col-num">扣除佣金</th>
              <th class="col-num">实际结算</th>
              <th>状态</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="col-code">STL-202612-0042</td>
              <td>华东快修服务商</td>
              <td class="col-num">¥50,000.00</td>
              <td class="col-num">-¥5,000.00</td>
              <td class="col-num-strong">¥45,000.00</td>
              <td><span data-ctrl="badge" data-variant="warning">待审核</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="primary" data-size="sm">核验打款</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">明细</button></div></td>
            </tr>
            <tr>
              <td class="col-code">STL-202612-0041</td>
              <td>安心家政直营中心</td>
              <td class="col-num">¥82,400.00</td>
              <td class="col-num">-¥8,240.00</td>
              <td class="col-num-strong">¥74,160.00</td>
              <td><span data-ctrl="badge" data-variant="success">已打款</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">电子回单</button></div></td>
            </tr>
            <tr>
              <td class="col-code">STL-202612-0039</td>
              <td>城南维保合作网点</td>
              <td class="col-num">¥14,200.00</td>
              <td class="col-num">-¥1,420.00</td>
              <td class="col-num-strong">¥12,780.00</td>
              <td><span data-ctrl="badge" data-variant="danger">对账异常</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="danger" data-size="sm">差错核销</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">明细</button></div></td>
            </tr>
            <!-- 空态占位模板（筛选无结果时替换 tbody）：<tr><td colspan="7"><div class="empty-state">当前账期暂无结算单记录，请切换账期或重置筛选条件。</div></td></tr> -->
          </tbody>
        </table>
      </div>
      <div class="table-footer">
        <nav data-ctrl="pagination" aria-label="分页">
          <span data-slot="total">共 68 条记录 · 第 1 / 7 页</span>
          <div data-slot="pages">
            <button type="button" disabled>上一页</button>
            <button type="button" class="is-active">1</button>
            <button type="button">2</button>
            <button type="button">3</button>
            <button type="button">下一页</button>
          </div>
        </nav>
      </div>
    </section>
  </main>
</body>
</html>`
  }
];
