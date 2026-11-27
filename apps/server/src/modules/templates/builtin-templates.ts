/** Built-in prototype templates seeded into every workbench (data only). */
import type { TemplateEndpointKind } from '@persim/shared';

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
      '适用于家政、维修、安装等 O2O 平台运营与服务商后台：顶部 `.ui-filter-bar` 筛选栏、核心 KPI 指标条、等宽数字精密表格与右侧滑出详情抽屉。',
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
      '1. 视口与布局：严格按 >=1280px 桌面全宽后台设计，复用 `.ui-page` / `.ui-topbar` / `.ui-kpi-grid` / `.ui-filter-bar` / `.ui-tabs` / `.ui-table-wrap` > `.ui-table` 组合。',
      '2. 筛选栏组件：遵循全局规则 `ADMIN_FILTER_INLINE_MORE_CONDITIONS`，使用 `.ui-filter-bar` > `.ui-filter-row` + 可折叠 `.ui-filter-more` 原地展开低频条件。',
      '3. 字段渲染：严格按项目 Field Registry 的 `displayStyle`（`link_primary` / `monospace` / `right_tabular` 配合 `.ui-num`，`badge` 配合 `.ui-badge-*`，`masked` 脱敏展示）填充 6~10 条覆盖全业务状态的真实数据。',
      '4. 跨页联动：单号、师傅、服务商、客户名称支持点击打开右侧详情抽屉，跨页跳转按钮带 `data-page-code` 属性。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .ui-filter-more[hidden] { display: none; }
  </style>
</head>
<body class="ui-page">
  <header class="ui-topbar">
    <strong>{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</strong>
    <div style="display:flex;gap:8px;">
      <button class="ui-btn" type="button">导出列表</button>
      <button class="ui-btn ui-btn-primary" type="button">+ 新建业务单</button>
    </div>
  </header>
  <main class="shell-main">
    <section class="ui-kpi-grid">
      <div class="ui-kpi-item"><div class="ui-kpi-label">待派单</div><div class="ui-kpi-value ui-num">18</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">履约中</div><div class="ui-kpi-value ui-num">42</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">今日完工</div><div class="ui-kpi-value ui-num">96</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">异常待处理</div><div class="ui-kpi-value ui-num">3</div></div>
    </section>
    <form class="ui-filter-bar" onsubmit="return false;">
      <div class="ui-filter-row">
        <input class="ui-input" placeholder="单号 / 客户手机号 / 服务地址" />
        <select class="ui-select"><option>全部状态</option><option>待派单</option><option>履约中</option><option>已完成</option></select>
        <select class="ui-select"><option>全部服务类目</option><option>家电清洗</option><option>管道维修</option></select>
        <button class="ui-btn ui-btn-primary" type="button">查询</button>
        <button class="ui-btn" type="reset">重置</button>
        <button class="ui-btn ui-btn-ghost" type="button" onclick="var p=document.getElementById('moreFiltersPanel');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
      </div>
      <div id="moreFiltersPanel" class="ui-filter-more" hidden>
        <select class="ui-select"><option>所属服务商</option></select>
        <input class="ui-input" type="date" aria-label="预约开始日期" />
      </div>
    </form>
    <section class="ui-card" style="padding:0;overflow:hidden;">
      <div class="ui-tabs" style="padding:0 16px;">
        <button class="ui-tab active" type="button">全部 (159)</button>
        <button class="ui-tab" type="button">待派单 (18)</button>
        <button class="ui-tab" type="button">履约中 (42)</button>
        <button class="ui-tab" type="button">异常单 (3)</button>
      </div>
      <div class="ui-table-wrap" style="border:0;border-radius:0;">
        <table class="ui-table">
          <thead><tr><th>工单编号</th><th>服务项目</th><th>客户信息</th><th>状态</th><th style="text-align:right;">订单金额</th><th>预约时间</th><th>操作</th></tr></thead>
          <tbody>
            <tr>
              <td><a href="javascript:void(0)" class="ui-num" style="color:var(--ui-primary);text-decoration:none;">ORD-20261123-001</a></td>
              <td>空调深度清洗 ×2</td>
              <td>张女士 · <span class="ui-num">138****4521</span></td>
              <td><span class="ui-badge ui-badge-warning">待派单</span></td>
              <td class="ui-num" style="text-align:right;">¥298.00</td>
              <td class="ui-num">2026-11-23 14:00</td>
              <td><button class="ui-btn ui-btn-sm ui-btn-secondary" type="button">指派师傅</button></td>
            </tr>
          </tbody>
        </table>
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
      '适用于 390×844 移动端小程序（客户下单、师傅接单履约、服务进度追踪）：直接输出页面内容（由平台外壳提供手机画框），支持多屏 screen-*.html、状态卡片流与底部安全区操作栏。',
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
      '1. 视口与外壳 SOP：按 390×844 移动端视口直接输出页面主体，严禁自建 `.phone` 等手机边框外壳（平台预览器自动渲染设备画框）；多屏流程拆分为 `index.html` + `screen-1.html` / `screen-2.html`（通过 `entries` 写入）。',
      '2. 微信胶囊与安全区：顶部预留状态栏 + 导航栏（右侧避让胶囊区），底部预留安全区操作栏或 TabBar。',
      '3. 组件与字段映射：复用 `.ui-page` / `.ui-card` / `.ui-badge-*` / `.ui-btn-primary` / `.ui-num`，严格按 Field Registry `displayStyle` 映射服务名称、上门时间、脱敏手机号、金额与状态标签。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; }
    .mini-nav { background: var(--ui-primary); color: #fff; padding: 48px 16px 14px; font-weight: 700; font-size: 16px; display: flex; align-items: center; justify-content: space-between; }
    .mini-body { flex: 1; padding: 12px; display: grid; gap: 10px; align-content: start; }
    .mini-footer { position: sticky; bottom: 0; background: var(--ui-card-bg); border-top: 1px solid var(--ui-border); padding: 10px 16px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; gap: 10px; }
    .mini-footer .ui-btn { flex: 1; border-radius: 999px; height: 42px; }
  </style>
</head>
<body class="ui-page">
  <header class="mini-nav">
    <span>{{PAGE_TITLE}}</span>
    <span class="ui-badge" style="background:rgba(255,255,255,.2);color:#fff;">履约中</span>
  </header>
  <main class="mini-body">
    <section class="ui-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong>空调深度清洗 ×2</strong>
        <span class="ui-badge ui-badge-primary">待上门</span>
      </div>
      <div style="color:var(--ui-text-secondary);font-size:12px;display:grid;gap:4px;">
        <div>预约时间：<span class="ui-num">2026-11-23 14:00-16:00</span></div>
        <div>服务地址：杭州市西湖区文三路 259 号 3 幢 602</div>
        <div>实付金额：<strong class="ui-num" style="color:var(--ui-text);">¥298.00</strong></div>
      </div>
    </section>
  </main>
  <footer class="mini-footer">
    <button class="ui-btn" type="button">联系客服</button>
    <button class="ui-btn ui-btn-primary" type="button">确认到达</button>
  </footer>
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
      '适用于电商商品 SPU/SKU 管理、营销优惠券配置、订单履约与售后退款中台：顶部状态 Tab 计数、商品图文单元格、价格库存等宽列与批量操作条。',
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
      '1. 组件复用：使用 `.ui-filter-bar`（遵循 `ADMIN_FILTER_INLINE_MORE_CONDITIONS`）、`.ui-tabs`、`.ui-table-wrap` > `.ui-table`、`.ui-badge-*` 与 `.ui-pagination`。',
      '2. 字段展示：首列采用图文摘要（使用内联 `<svg>` 或真实图片，禁止纯文字占位框）；金额与库存严格遵循 Field Registry `right_tabular`（`.ui-num` 右对齐），SKU/单号使用 `link_primary` 或 `monospace`。',
      '3. 营销表单规范：满减门槛、面额、发放总量、每人限领与有效期类型清晰分组，并提供实时效果预览。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .ui-filter-more[hidden] { display: none; }
    .sku-cell { display: flex; align-items: center; gap: 10px; }
    .sku-thumb { width: 40px; height: 40px; border-radius: var(--ui-radius); background: var(--ui-primary-soft); display: grid; place-items: center; flex-shrink: 0; }
  </style>
</head>
<body class="ui-page">
  <header class="ui-topbar">
    <strong>{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</strong>
    <div style="display:flex;gap:8px;">
      <button class="ui-btn" type="button">批量上架</button>
      <button class="ui-btn ui-btn-primary" type="button">+ 发布商品</button>
    </div>
  </header>
  <main class="shell-main">
    <form class="ui-filter-bar" onsubmit="return false;">
      <div class="ui-filter-row">
        <input class="ui-input" placeholder="商品名称 / SPU / SKU 编码" />
        <select class="ui-select"><option>全部类目</option><option>居家日用</option><option>数码配件</option></select>
        <select class="ui-select"><option>销售状态</option><option>在售中</option><option>已售罄</option><option>仓库中</option></select>
        <button class="ui-btn ui-btn-primary" type="button">查询</button>
        <button class="ui-btn" type="reset">重置</button>
        <button class="ui-btn ui-btn-ghost" type="button" onclick="var p=document.getElementById('ecomMore');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
      </div>
      <div id="ecomMore" class="ui-filter-more" hidden>
        <input class="ui-input" placeholder="最低价（元）" style="width:120px;" />
        <input class="ui-input" placeholder="最高价（元）" style="width:120px;" />
      </div>
    </form>
    <section class="ui-card" style="padding:0;overflow:hidden;">
      <div class="ui-tabs" style="padding:0 16px;">
        <button class="ui-tab active" type="button">在售中 (128)</button>
        <button class="ui-tab" type="button">库存预警 (9)</button>
        <button class="ui-tab" type="button">仓库中 (34)</button>
      </div>
      <div class="ui-table-wrap" style="border:0;border-radius:0;">
        <table class="ui-table">
          <thead><tr><th>商品信息</th><th>SPU 编码</th><th style="text-align:right;">销售价</th><th style="text-align:right;">可售库存</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr>
              <td>
                <div class="sku-cell">
                  <div class="sku-thumb"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--ui-primary)" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18"/></svg></div>
                  <div><div style="font-weight:600;">无线静音机械键盘</div><div style="font-size:12px;color:var(--ui-text-secondary);">规格：87 键 / 奶白轴</div></div>
                </div>
              </td>
              <td class="ui-num">SPU-884201</td>
              <td class="ui-num" style="text-align:right;">¥329.00</td>
              <td class="ui-num" style="text-align:right;">246</td>
              <td><span class="ui-badge ui-badge-success">在售中</span></td>
              <td><button class="ui-btn ui-btn-sm" type="button">编辑</button></td>
            </tr>
          </tbody>
        </table>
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
      '适用于 C 端商品列表、详情、购物车、领券下单与售后申请：高转化价格排版、优惠券半屏弹层、SKU 规格选择器与底部结算栏。',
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
      '1. 视口与外壳 SOP：直接输出 390×844 移动端内容，严禁内嵌 `.phone` 边框；多屏交互使用 `entries` 拆分独立子屏。',
      '2. 价格与优惠视觉：现价使用 `.ui-num` 突出展示、划线原价弱化、券后价使用 `.ui-badge-primary` 高亮。',
      '3. 弹层交互：SKU 选择与优惠券选择使用底部半屏 Sheet 弹层（带遮罩与明确确认按钮），复用 `.ui-card` / `.ui-btn-primary`。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; }
    .shop-nav { background: var(--ui-card-bg); border-bottom: 1px solid var(--ui-border); padding: 48px 16px 12px; font-weight: 700; font-size: 16px; }
    .shop-body { flex: 1; padding: 12px; display: grid; gap: 10px; align-content: start; }
    .price-now { font-size: 22px; font-weight: 700; color: var(--ui-danger); }
    .price-orig { font-size: 12px; color: var(--ui-text-secondary); text-decoration: line-through; margin-left: 6px; }
    .shop-bar { position: sticky; bottom: 0; background: var(--ui-card-bg); border-top: 1px solid var(--ui-border); padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px)); display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  </style>
</head>
<body class="ui-page">
  <header class="shop-nav">{{PAGE_TITLE}}</header>
  <main class="shop-body">
    <section class="ui-card">
      <div style="display:flex;align-items:baseline;justify-content:space-between;">
        <div><span class="price-now ui-num">¥279.00</span><span class="price-orig ui-num">¥329.00</span></div>
        <span class="ui-badge ui-badge-primary">券后立减 ¥50</span>
      </div>
      <h1 style="font-size:15px;margin:8px 0 4px;">无线静音机械键盘 · 87 键三模热插拔</h1>
      <div style="font-size:12px;color:var(--ui-text-secondary);">已选：奶白轴 / 霜雪白 · 现货 48 小时内发货</div>
    </section>
    <section class="ui-card" style="display:flex;justify-content:space-between;align-items:center;">
      <span style="font-weight:600;">优惠券</span>
      <span style="color:var(--ui-primary);font-size:12px;">满 299 减 50 · 可领 ›</span>
    </section>
  </main>
  <footer class="shop-bar">
    <button class="ui-btn ui-btn-secondary" type="button" style="flex:1;border-radius:999px;">加入购物车</button>
    <button class="ui-btn ui-btn-primary" type="button" style="flex:1;border-radius:999px;">立即购买</button>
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
      '适用于 CRM、OA 审批、工单协同、项目管理等 B2B SaaS 场景：清爽高信息密度布局、列表/看板切换、侧滑审批详情抽屉与操作时间轴。',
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
      '1. 组件复用：使用 `.ui-topbar` / `.ui-filter-bar`（遵循 `ADMIN_FILTER_INLINE_MORE_CONDITIONS`）/ `.ui-tabs` / `.ui-table-wrap` > `.ui-table` / `.ui-badge-*`。',
      '2. 审批与协作流：详情抽屉左侧展示结构化业务表单，右侧展示审批节点进度与操作时间轴。',
      '3. 权限与操作层级：主操作用 `.ui-btn-primary`，次级操作用 `.ui-btn`，危险操作用 `.ui-btn-danger` 并配二次确认；字段格式遵循 Field Registry `displayStyle`。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .ui-filter-more[hidden] { display: none; }
  </style>
</head>
<body class="ui-page">
  <header class="ui-topbar">
    <strong>{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</strong>
    <div style="display:flex;gap:8px;">
      <button class="ui-btn" type="button">视图切换</button>
      <button class="ui-btn ui-btn-primary" type="button">+ 发起审批</button>
    </div>
  </header>
  <main class="shell-main">
    <form class="ui-filter-bar" onsubmit="return false;">
      <div class="ui-filter-row">
        <input class="ui-input" placeholder="审批编号 / 申请人 / 标题关键词" />
        <select class="ui-select"><option>全部节点</option><option>待我审批</option><option>已通过</option><option>已驳回</option></select>
        <select class="ui-select"><option>全部流程类型</option><option>采购申请</option><option>合同用印</option></select>
        <button class="ui-btn ui-btn-primary" type="button">筛选</button>
        <button class="ui-btn" type="reset">重置</button>
        <button class="ui-btn ui-btn-ghost" type="button" onclick="var p=document.getElementById('saasMore');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
      </div>
      <div id="saasMore" class="ui-filter-more" hidden>
        <select class="ui-select"><option>所属部门</option><option>产品研发部</option><option>市场运营部</option></select>
      </div>
    </form>
    <section class="ui-card" style="padding:0;overflow:hidden;">
      <div class="ui-tabs" style="padding:0 16px;">
        <button class="ui-tab active" type="button">待我审批 (6)</button>
        <button class="ui-tab" type="button">我发起的 (14)</button>
        <button class="ui-tab" type="button">抄送我的 (22)</button>
      </div>
      <div class="ui-table-wrap" style="border:0;border-radius:0;">
        <table class="ui-table">
          <thead><tr><th>审批单号</th><th>事项标题</th><th>发起人</th><th>当前节点</th><th>提交时间</th><th>操作</th></tr></thead>
          <tbody>
            <tr>
              <td><a href="javascript:void(0)" class="ui-num" style="color:var(--ui-primary);text-decoration:none;">APR-20261123-08</a></td>
              <td>Q4 云资源扩容采购申请</td>
              <td>陈明 · 研发部</td>
              <td><span class="ui-badge ui-badge-warning">部门负责人审批</span></td>
              <td class="ui-num">2026-11-23 10:15</td>
              <td style="display:flex;gap:6px;"><button class="ui-btn ui-btn-sm ui-btn-primary" type="button">同意</button><button class="ui-btn ui-btn-sm ui-btn-danger" type="button">驳回</button></td>
            </tr>
          </tbody>
        </table>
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
      '适用于资金流水、服务商对账单、分佣结算、提现审核等财务场景：顶部 4 栏资金汇总卡（收入/支出/待结算/异常）、等宽数字对账表、分摊明细核验与导出。',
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
      '1. 组件复用：使用 `.ui-kpi-grid` 呈现 4 栏资金汇总，使用 `.ui-filter-bar`（遵循 `ADMIN_FILTER_INLINE_MORE_CONDITIONS`）与 `.ui-table-wrap` > `.ui-table` 呈现对账明细。',
      '2. 金额与字段铁律：所有金额字段遵循 Field Registry `right_tabular`（`.ui-num` 右对齐、千分位逗号、两位小数），正负号与 `.ui-badge-*` 语义一致，分摊明细之和必须等于总额。',
      '3. 审核留痕：打款、结算与驳回操作必须展示凭证号（`monospace`）、审核人、审核时间与驳回原因。'
    ].join('\n'),
    skeletonHtml: `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    .shell-main { max-width: 1440px; margin: 16px auto; padding: 0 20px 32px; display: grid; gap: 14px; }
    .ui-filter-more[hidden] { display: none; }
  </style>
</head>
<body class="ui-page">
  <header class="ui-topbar">
    <strong>{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</strong>
    <div style="display:flex;gap:8px;">
      <button class="ui-btn" type="button">导出对账单</button>
      <button class="ui-btn ui-btn-primary" type="button">发起批量结算</button>
    </div>
  </header>
  <main class="shell-main">
    <section class="ui-kpi-grid">
      <div class="ui-kpi-item"><div class="ui-kpi-label">本期实收总额</div><div class="ui-kpi-value ui-num">¥482,650.00</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">平台分佣</div><div class="ui-kpi-value ui-num">¥48,265.00</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">待结算金额</div><div class="ui-kpi-value ui-num">¥126,400.00</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">差错待核销</div><div class="ui-kpi-value ui-num" style="color:var(--ui-danger);">¥1,280.00</div></div>
    </section>
    <form class="ui-filter-bar" onsubmit="return false;">
      <div class="ui-filter-row">
        <input class="ui-input" placeholder="结算单号 / 商户名称 / 凭证号" />
        <select class="ui-select"><option>全部结算状态</option><option>待审核</option><option>已打款</option><option>对账异常</option></select>
        <input class="ui-input" type="month" aria-label="结算账期" />
        <button class="ui-btn ui-btn-primary" type="button">查询</button>
        <button class="ui-btn" type="reset">重置</button>
        <button class="ui-btn ui-btn-ghost" type="button" onclick="var p=document.getElementById('finMore');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
      </div>
      <div id="finMore" class="ui-filter-more" hidden>
        <select class="ui-select"><option>打款渠道</option><option>对公银行</option><option>微信商户号</option></select>
      </div>
    </form>
    <section class="ui-table-wrap">
      <table class="ui-table">
        <thead><tr><th>结算单号</th><th>结算主体</th><th style="text-align:right;">应收总额</th><th style="text-align:right;">扣除佣金</th><th style="text-align:right;">实际结算</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          <tr>
            <td class="ui-num">STL-202611-0042</td>
            <td>华东快修服务商</td>
            <td class="ui-num" style="text-align:right;">¥50,000.00</td>
            <td class="ui-num" style="text-align:right;">-¥5,000.00</td>
            <td class="ui-num" style="text-align:right;font-weight:700;">¥45,000.00</td>
            <td><span class="ui-badge ui-badge-warning">待审核</span></td>
            <td><button class="ui-btn ui-btn-sm ui-btn-primary" type="button">核验打款</button></td>
          </tr>
        </tbody>
      </table>
    </section>
  </main>
</body>
</html>`
  }
];
