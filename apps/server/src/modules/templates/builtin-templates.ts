/** Built-in prototype templates seeded into every workbench (data only). */
import { desktopAdminAssetTags, type TemplateEndpointKind } from '@persim/shared';

const DESKTOP_ADMIN_HEAD_TAGS = desktopAdminAssetTags()
  .split('\n')
  .map((line) => `  ${line}`)
  .join('\n');

export const BUILTIN_TEMPLATES: Array<{
  id: string;
  slug: string;
  name: string;
  industry: string;
  endpointKind: TemplateEndpointKind;
  description: string;
  designTokens: Record<string, string>;
  sopRules: string;
  skeletonHtml: string;
}> = [
  {
    id: 'tpl_o2o_admin',
    slug: 'o2o-home-service-admin',
    name: '到家服务 / O2O 运营后台标准模板',
    industry: 'o2o',
    endpointKind: 'desktop',
    description:
      '适用于家政、维修、安装等 O2O 平台运营与服务商后台：Atomic v2 标准页头、`data-ctrl="kpi-grid"` 指标条、`data-ctrl="filter-bar"` 筛选栏与 `data-ctrl="data-table"` 精密表格。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F4F6F9',
      cardBg: '#FFFFFF',
      border: '#E5E7EB',
      textPrimary: '#1F2937',
      textSecondary: '#6B7280',
      controlHeight: '34px',
      radius: '6px',
      tableDensity: 'compact',
      shadowStyle: 'subtle'
    },
    sopRules: [
      '1. 视口与资产：按 >=1280px 桌面全宽后台设计，通过 `persim:shared/desktop/*` 挂载共享 ProTable 套件，复用 `data-ctrl="page-header"` / `kpi-grid` / `filter-bar` / `tabs` / `data-table` / `pagination`。',
      '2. 筛选栏组件：遵循全局规则 `ADMIN_FILTER_INLINE_MORE_CONDITIONS`，查询按钮使用 `data-ctrl="button" data-variant="query"`，低频条件收纳于 `data-slot="more"` 原地展开。',
      '3. 表格与字段：金额/时间统一 `tabular-nums`，操作列按钮统一包裹在 `.cell-actions` 内（严禁在 `<td>` 上直接写 `display:flex`），预置覆盖多业务状态的真实样本行、分页栏与空态占位模板。',
      '4. 跨页联动：单号、师傅、服务商支持 `data-nav` 路由或详情抽屉联动，严禁出现 `href="*.html"` 文件跳转或 `!important`。'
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
    body { margin: 0; background: var(--ui-bg, #f4f6f9); color: var(--ui-text, #1f2937); }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .table-card { background: var(--ui-card-bg, #ffffff); border: 1px solid var(--ui-border, #e7e5e4); border-radius: var(--ui-radius, 8px); overflow: hidden; }
    .table-card [data-ctrl="data-table"] { border: 0; border-radius: 0; }
    .table-footer { padding: 0 16px 12px; }
    .col-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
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
        <button type="button" data-ctrl="button" data-size="sm">导出列表</button>
        <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">+ 新建工单</button>
      </div>
    </header>
    <section data-ctrl="kpi-grid" data-variant="4-col">
      <div data-slot="item"><span data-slot="label">待派单</span><strong data-slot="value" data-accent="brand">18</strong><small data-slot="meta">需 30 分钟内指派</small></div>
      <div data-slot="item"><span data-slot="label">履约中</span><strong data-slot="value">42</strong><small data-slot="meta">准点到达率 96.4%</small></div>
      <div data-slot="item"><span data-slot="label">今日完工</span><strong data-slot="value">96</strong><small data-slot="meta">较昨日 +12%</small></div>
      <div data-slot="item"><span data-slot="label">异常待处理</span><strong data-slot="value">3</strong><small data-slot="meta">超时 / 改约工单</small></div>
    </section>
    <form data-ctrl="filter-bar" data-variant="expandable" onsubmit="return false;">
      <div data-slot="row">
        <label data-slot="field" data-filter-type="input-code">
          <span>工单编号</span>
          <input class="ui-input" placeholder="请输入工单号" />
        </label>
        <label data-slot="field" data-filter-type="input-keyword">
          <span>客户 / 服务地址</span>
          <input class="ui-input" placeholder="手机号或地址关键词" />
        </label>
        <label data-slot="field" data-filter-type="select-sm">
          <span>工单状态</span>
          <select class="ui-select"><option>全部</option><option>待派单</option><option>履约中</option><option>已完成</option><option>异常待处理</option></select>
        </label>
        <label data-slot="field" data-filter-type="select">
          <span>服务类目</span>
          <select class="ui-select"><option>全部类目</option><option>家电清洗</option><option>管道维修</option><option>灯具安装</option></select>
        </label>
        <div data-slot="actions">
          <button type="button" data-ctrl="button" data-variant="query" data-size="sm">查询</button>
          <button type="reset" data-ctrl="button" data-size="sm">重置</button>
          <button type="button" data-ctrl="button" data-variant="ghost" data-size="sm" onclick="var p=document.getElementById('o2oMoreFilters');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
        </div>
      </div>
      <div id="o2oMoreFilters" data-slot="more" hidden>
        <label data-slot="field" data-filter-type="select">
          <span>所属服务商</span>
          <select class="ui-select"><option>全部服务商</option><option>华东快修直营</option><option>安心到家合作社</option></select>
        </label>
        <label data-slot="field" data-filter-type="date">
          <span>预约日期</span>
          <input class="ui-input" type="date" aria-label="预约日期" />
        </label>
      </div>
    </form>
    <section class="table-card">
      <nav data-ctrl="tabs" role="tablist">
        <button type="button" data-slot="item" class="is-active" aria-selected="true">全部 (159)</button>
        <button type="button" data-slot="item">待派单 (18)</button>
        <button type="button" data-slot="item">履约中 (42)</button>
        <button type="button" data-slot="item">已完成 (96)</button>
        <button type="button" data-slot="item">异常单 (3)</button>
      </nav>
      <div data-ctrl="data-table">
        <table data-slot="table">
          <thead>
            <tr>
              <th>工单编号</th>
              <th>服务项目</th>
              <th>客户信息</th>
              <th>状态</th>
              <th class="col-num">订单金额</th>
              <th>预约时间</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="col-code">ORD-20261201-001</td>
              <td>空调深度清洗 ×2</td>
              <td>张女士 · 138****4521</td>
              <td><span data-ctrl="badge" data-variant="warning">待派单</span></td>
              <td class="col-num">¥298.00</td>
              <td>2026-12-01 14:00</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="secondary" data-size="sm">指派师傅</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">详情</button></div></td>
            </tr>
            <tr>
              <td class="col-code">ORD-20261201-002</td>
              <td>厨房下水管疏通维修</td>
              <td>李先生 · 139****8810</td>
              <td><span data-ctrl="badge" data-variant="primary">履约中</span></td>
              <td class="col-num">¥180.00</td>
              <td>2026-12-01 15:30</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">轨迹</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">详情</button></div></td>
            </tr>
            <tr>
              <td class="col-code">ORD-20261201-003</td>
              <td>全屋深度保洁（3 小时）</td>
              <td>王女士 · 136****2094</td>
              <td><span data-ctrl="badge" data-variant="success">已完成</span></td>
              <td class="col-num">¥239.00</td>
              <td>2026-12-01 09:30</td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">查看回单</button></div></td>
            </tr>
            <!-- 空态占位模板（筛选无结果时替换 tbody）：<tr><td colspan="7"><div class="empty-state">暂无符合条件的工单记录，请调整筛选条件或重置后重试。</div></td></tr> -->
          </tbody>
        </table>
      </div>
      <div class="table-footer">
        <nav data-ctrl="pagination" aria-label="分页">
          <span data-slot="total">共 159 条记录 · 第 1 / 16 页</span>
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
    id: 'tpl_o2o_mini',
    slug: 'o2o-home-service-mini',
    name: '到家服务 / 客户与师傅端小程序标准模板',
    industry: 'o2o',
    endpointKind: 'miniprogram',
    description:
      '适用于 390×844 移动端小程序（客户下单、师傅接单履约、服务进度追踪）：Atomic v2 `data-ctrl="navbar"` 胶囊避让、状态标签卡流与 `data-ctrl="tabbar"` 底部安全区导航。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F5F6F8',
      cardBg: '#FFFFFF',
      border: '#ECEEF2',
      textPrimary: '#18181B',
      textSecondary: '#71717A',
      controlHeight: '38px',
      radius: '12px',
      tableDensity: 'comfortable',
      shadowStyle: 'elevated'
    },
    sopRules: [
      '1. 视口与外壳 SOP：按 390×844 移动端视口直接输出页面主体，严禁自建 `.phone` 等手机边框外壳或模拟状态栏（平台预览器自动渲染设备画框）。',
      '2. 微信胶囊与安全区：顶部使用 `data-ctrl="navbar"` 并显式预留 `var(--persim-safe-top, 0px)` 与 `var(--persim-capsule-inset, 87px)`，底部使用 `data-ctrl="tabbar"` 或 `data-ctrl="foot-bar"` 适配 `var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px))`。',
      '3. 组件与字段映射：复用 `data-ctrl="tabs"` / `card` / `badge` / `button`，严格按 Field Registry 映射服务名称、上门时间、脱敏手机号、金额与状态标签。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style data-page>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: var(--ui-bg, #f5f6f8); color: var(--ui-text, #18181b); }
    [data-ctrl="navbar"] { padding-top: var(--persim-safe-top, 0px); padding-right: calc(12px + var(--persim-capsule-inset, 87px)); height: calc(44px + var(--persim-safe-top, 0px)); }
    .mini-body { flex: 1; padding: 12px; display: grid; gap: 10px; align-content: start; }
    .order-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .order-title { margin: 0; font-size: 15px; font-weight: 600; color: var(--ui-text, #18181b); }
    .order-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ui-border, #eceef2); }
    .order-actions { display: inline-flex; align-items: center; gap: 8px; }
    [data-ctrl="tabbar"] { position: sticky; bottom: 0; padding-bottom: calc(6px + var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px))); }
  </style>
</head>
<body class="ui-page">
  <header data-ctrl="navbar">
    <button type="button" data-slot="back" data-nav="back" aria-label="返回">‹</button>
    <h1 data-slot="title">{{PAGE_TITLE}}</h1>
    <span data-slot="action"></span>
  </header>
  <nav data-ctrl="tabs" role="tablist">
    <button type="button" data-slot="item" class="is-active" aria-selected="true">全部</button>
    <button type="button" data-slot="item">待上门</button>
    <button type="button" data-slot="item">服务中</button>
    <button type="button" data-slot="item">已完成</button>
  </nav>
  <main class="mini-body">
    <section data-ctrl="card">
      <div class="order-head">
        <h2 class="order-title">空调深度清洗 ×2</h2>
        <span data-ctrl="badge" data-variant="warning">待上门</span>
      </div>
      <div data-slot="row"><span data-slot="label">预约时间</span><span data-slot="value">2026-12-01 14:00-16:00</span></div>
      <div data-slot="row"><span data-slot="label">服务地址</span><span data-slot="value">西湖区文三路 259 号 3 幢 602</span></div>
      <div class="order-foot">
        <strong data-slot="value" data-accent="brand">¥298.00</strong>
        <div class="order-actions">
          <button type="button" data-ctrl="button" data-size="sm">联系客服</button>
          <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">确认到达</button>
        </div>
      </div>
    </section>
    <section data-ctrl="card">
      <div class="order-head">
        <h2 class="order-title">厨房下水管疏通维修</h2>
        <span data-ctrl="badge" data-variant="success">已完成</span>
      </div>
      <div data-slot="row"><span data-slot="label">完工时间</span><span data-slot="value">2026-11-30 17:20</span></div>
      <div data-slot="row"><span data-slot="label">实付金额</span><strong data-slot="value">¥180.00</strong></div>
    </section>
  </main>
  <nav data-ctrl="tabbar" aria-label="底部导航">
    <button type="button" data-slot="item"><span>首页</span></button>
    <button type="button" data-slot="item" class="is-active" aria-current="page"><span>订单</span></button>
    <button type="button" data-slot="item"><span>我的</span></button>
  </nav>
</body>
</html>`
  },
  {
    id: 'tpl_ecommerce_admin',
    slug: 'ecommerce-retail-admin',
    name: '电商零售 / 商品与订单中台模板',
    industry: 'ecommerce',
    endpointKind: 'desktop',
    description:
      '适用于电商商品 SPU/SKU 管理、营销优惠券配置、订单履约与售后退款中台：Atomic v2 指标条、筛选栏、状态 Tab 计数、图文表格与分页栏。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F7F8FA',
      cardBg: '#FFFFFF',
      border: '#E5E6EB',
      textPrimary: '#1D2129',
      textSecondary: '#4E5969',
      controlHeight: '34px',
      radius: '8px',
      tableDensity: 'compact',
      shadowStyle: 'subtle'
    },
    sopRules: [
      '1. 组件复用：通过 `persim:shared/desktop/*` 引入后台套件，复用 `data-ctrl="page-header"` / `kpi-grid` / `filter-bar` / `tabs` / `data-table` / `badge` / `pagination`。',
      '2. 字段展示：首列采用图文摘要（使用内联 `<svg>` 或真实图片，禁止空占位框）；金额与库存右对齐并启用 `tabular-nums`，操作列按钮统一包裹在 `.cell-actions` 内。',
      '3. 营销与商品状态：覆盖在售中 / 库存预警 / 仓库中（已下架）等多状态样本行，并提供分页栏与空态占位模板。'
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
    body { margin: 0; background: var(--ui-bg, #f7f8fa); color: var(--ui-text, #1d2129); }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .table-card { background: var(--ui-card-bg, #ffffff); border: 1px solid var(--ui-border, #e7e5e4); border-radius: var(--ui-radius, 8px); overflow: hidden; }
    .table-card [data-ctrl="data-table"] { border: 0; border-radius: 0; }
    .table-footer { padding: 0 16px 12px; }
    .sku-cell { display: flex; align-items: center; gap: 10px; }
    .sku-thumb { width: 40px; height: 40px; border-radius: var(--ui-radius, 8px); background: var(--ui-primary-soft, #fff7ed); display: grid; place-items: center; flex-shrink: 0; }
    .sku-title { font-weight: 600; color: var(--ui-text, #1d2129); }
    .sku-spec { font-size: 12px; color: var(--ui-text-secondary, #78716c); }
    .col-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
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
        <button type="button" data-ctrl="button" data-size="sm">批量上架</button>
        <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">+ 发布商品</button>
      </div>
    </header>
    <section data-ctrl="kpi-grid" data-variant="4-col">
      <div data-slot="item"><span data-slot="label">在售商品</span><strong data-slot="value">128</strong><small data-slot="meta">动销率 84.2%</small></div>
      <div data-slot="item"><span data-slot="label">库存预警</span><strong data-slot="value" data-accent="brand">9</strong><small data-slot="meta">可售库存 &lt; 20 件</small></div>
      <div data-slot="item"><span data-slot="label">仓库中</span><strong data-slot="value">34</strong><small data-slot="meta">待审核 / 已下架</small></div>
      <div data-slot="item"><span data-slot="label">今日 GMV</span><strong data-slot="value">¥86,420</strong><small data-slot="meta">较昨日 +15.8%</small></div>
    </section>
    <form data-ctrl="filter-bar" data-variant="expandable" onsubmit="return false;">
      <div data-slot="row">
        <label data-slot="field" data-filter-type="input-keyword">
          <span>商品名称 / SPU</span>
          <input class="ui-input" placeholder="输入商品标题或 SPU 编码" />
        </label>
        <label data-slot="field" data-filter-type="select">
          <span>商品类目</span>
          <select class="ui-select"><option>全部类目</option><option>数码配件</option><option>居家日用</option><option>个人护理</option></select>
        </label>
        <label data-slot="field" data-filter-type="select-sm">
          <span>销售状态</span>
          <select class="ui-select"><option>全部</option><option>在售中</option><option>库存预警</option><option>已下架</option></select>
        </label>
        <div data-slot="actions">
          <button type="button" data-ctrl="button" data-variant="query" data-size="sm">查询</button>
          <button type="reset" data-ctrl="button" data-size="sm">重置</button>
          <button type="button" data-ctrl="button" data-variant="ghost" data-size="sm" onclick="var p=document.getElementById('ecomMoreFilters');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
        </div>
      </div>
      <div id="ecomMoreFilters" data-slot="more" hidden>
        <label data-slot="field" data-filter-type="number-range">
          <span>价格区间（元）</span>
          <div class="ui-range"><input class="ui-input" placeholder="最低价" /><span>~</span><input class="ui-input" placeholder="最高价" /></div>
        </label>
      </div>
    </form>
    <section class="table-card">
      <nav data-ctrl="tabs" role="tablist">
        <button type="button" data-slot="item" class="is-active" aria-selected="true">全部 (171)</button>
        <button type="button" data-slot="item">在售中 (128)</button>
        <button type="button" data-slot="item">库存预警 (9)</button>
        <button type="button" data-slot="item">仓库中 (34)</button>
      </nav>
      <div data-ctrl="data-table">
        <table data-slot="table">
          <thead>
            <tr>
              <th>商品信息</th>
              <th>SPU 编码</th>
              <th class="col-num">销售价</th>
              <th class="col-num">可售库存</th>
              <th>状态</th>
              <th class="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div class="sku-cell">
                  <div class="sku-thumb"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ui-primary, #b45309)" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18"/></svg></div>
                  <div><div class="sku-title">无线静音机械键盘</div><div class="sku-spec">规格：87 键 / 奶白轴</div></div>
                </div>
              </td>
              <td class="col-code">SPU-884201</td>
              <td class="col-num">¥329.00</td>
              <td class="col-num">246</td>
              <td><span data-ctrl="badge" data-variant="success">在售中</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">编辑</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">下架</button></div></td>
            </tr>
            <tr>
              <td>
                <div class="sku-cell">
                  <div class="sku-thumb"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ui-primary, #b45309)" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg></div>
                  <div><div class="sku-title">氮化镓 65W 三口快充头</div><div class="sku-spec">规格：折叠插脚 / 曜石黑</div></div>
                </div>
              </td>
              <td class="col-code">SPU-884215</td>
              <td class="col-num">¥129.00</td>
              <td class="col-num">12</td>
              <td><span data-ctrl="badge" data-variant="warning">库存预警</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-variant="secondary" data-size="sm">补货</button><button type="button" data-ctrl="button" data-size="sm">编辑</button></div></td>
            </tr>
            <tr>
              <td>
                <div class="sku-cell">
                  <div class="sku-thumb"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ui-primary, #b45309)" stroke-width="2"><path d="M4 7h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/></svg></div>
                  <div><div class="sku-title">轻音桌面循环扇（2025 款）</div><div class="sku-spec">规格：米白色 / USB-C</div></div>
                </div>
              </td>
              <td class="col-code">SPU-883904</td>
              <td class="col-num">¥199.00</td>
              <td class="col-num">0</td>
              <td><span data-ctrl="badge" data-variant="neutral">已下架</span></td>
              <td class="col-actions"><div class="cell-actions"><button type="button" data-ctrl="button" data-size="sm">上架</button><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">编辑</button></div></td>
            </tr>
            <!-- 空态占位模板（筛选无结果时替换 tbody）：<tr><td colspan="6"><div class="empty-state">暂无匹配的商品数据，可点击右上角「+ 发布商品」新建 SPU。</div></td></tr> -->
          </tbody>
        </table>
      </div>
      <div class="table-footer">
        <nav data-ctrl="pagination" aria-label="分页">
          <span data-slot="total">共 171 条记录 · 第 1 / 18 页</span>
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
    id: 'tpl_ecommerce_mini',
    slug: 'ecommerce-retail-mini',
    name: '电商零售 / C 端商城小程序模板',
    industry: 'ecommerce',
    endpointKind: 'miniprogram',
    description:
      '适用于 C 端商品列表、详情、购物车、领券下单与售后申请：Atomic v2 `data-ctrl="navbar"` 胶囊避让、高转化价格卡片、规格选项组与 `data-ctrl="foot-bar"` 底部安全区结算栏。',
    designTokens: {
      primary: '{{BRAND_COLOR}}',
      bg: '#F6F6F6',
      cardBg: '#FFFFFF',
      border: '#ECEEF2',
      textPrimary: '#18181B',
      textSecondary: '#71717A',
      controlHeight: '38px',
      radius: '12px',
      tableDensity: 'comfortable',
      shadowStyle: 'elevated'
    },
    sopRules: [
      '1. 视口与外壳 SOP：直接输出 390×844 移动端内容，严禁内嵌 `.phone` 边框；顶部 `data-ctrl="navbar"` 显式预留 `var(--persim-safe-top, 0px)` 与 `var(--persim-capsule-inset, 87px)`。',
      '2. 价格与优惠视觉：现价启用 `tabular-nums` 突出展示、划线原价弱化、券后立减使用 `data-ctrl="badge" data-variant="primary"` 高亮。',
      '3. 底部结算栏：使用 `data-ctrl="foot-bar"` 适配 `var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px))`，主按钮与次按钮统一复用 `data-ctrl="button"`。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style data-page>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: var(--ui-bg, #f6f6f6); color: var(--ui-text, #18181b); }
    [data-ctrl="navbar"] { padding-top: var(--persim-safe-top, 0px); padding-right: calc(12px + var(--persim-capsule-inset, 87px)); height: calc(44px + var(--persim-safe-top, 0px)); }
    .shop-body { flex: 1; padding: 12px; display: grid; gap: 10px; align-content: start; }
    .price-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .price-now { font-size: 22px; font-weight: 700; color: var(--ui-danger, #dc2626); font-variant-numeric: tabular-nums; }
    .price-orig { font-size: 12px; color: var(--ui-text-secondary, #71717a); text-decoration: line-through; margin-left: 6px; font-variant-numeric: tabular-nums; }
    .goods-title { font-size: 15px; font-weight: 600; margin: 8px 0 4px; color: var(--ui-text, #18181b); }
    .goods-sub { font-size: 12px; color: var(--ui-text-secondary, #71717a); }
    .spec-label { font-size: 13px; font-weight: 600; margin: 0 0 8px; color: var(--ui-text, #18181b); }
    .foot-actions { display: flex; align-items: center; gap: 8px; }
    [data-ctrl="foot-bar"] { position: sticky; bottom: 0; padding-bottom: calc(10px + var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px))); }
  </style>
</head>
<body class="ui-page">
  <header data-ctrl="navbar">
    <button type="button" data-slot="back" data-nav="back" aria-label="返回">‹</button>
    <h1 data-slot="title">{{PAGE_TITLE}}</h1>
    <span data-slot="action"></span>
  </header>
  <main class="shop-body">
    <section data-ctrl="card">
      <div class="price-row">
        <div><span class="price-now">¥279.00</span><span class="price-orig">¥329.00</span></div>
        <span data-ctrl="badge" data-variant="primary">券后立减 ¥50</span>
      </div>
      <h2 class="goods-title">无线静音机械键盘 · 87 键三模热插拔</h2>
      <div class="goods-sub">现货 48 小时内发货 · 7 天无理由退换</div>
    </section>
    <section data-ctrl="card">
      <div class="spec-label">选择轴体与配色</div>
      <div data-ctrl="chips">
        <button type="button" data-slot="item" class="is-active">奶白轴 · 霜雪白</button>
        <button type="button" data-slot="item">静音红轴 · 曜石黑</button>
        <button type="button" data-slot="item">茶轴 · 复古灰</button>
      </div>
    </section>
    <section data-ctrl="card">
      <div data-slot="row"><span data-slot="label">店铺优惠券</span><span data-slot="value" data-accent="brand">满 299 减 50 · 可领 ›</span></div>
      <div data-slot="row"><span data-slot="label">配送服务</span><span data-slot="value">顺丰包邮 · 预计明日达</span></div>
    </section>
  </main>
  <footer data-ctrl="foot-bar">
    <div data-slot="summary">合计 <strong data-accent="brand">¥279.00</strong></div>
    <div class="foot-actions">
      <button type="button" data-ctrl="button" data-variant="secondary" data-size="sm">加入购物车</button>
      <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">立即购买</button>
    </div>
  </footer>
</body>
</html>`
  },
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
