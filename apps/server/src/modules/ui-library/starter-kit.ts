import type { UiLibraryComponentDoc, UiLibrarySceneDoc } from '@persim/shared';

/**
 * Built-in starter components and scenes. They only use the platform `.ui-*` kit and `--ui-*`
 * variables, so they pass the deviation checks and theme with the endpoint style kit.
 * A project copies them once ("从起步包创建") and owns them afterwards.
 */

export type StarterFamily = 'admin' | 'app';

export function starterFamilyForKind(kind: string): StarterFamily {
  return kind === 'mobile' || kind === 'miniprogram' || kind === 'h5' ? 'app' : 'admin';
}

function comp(c: Partial<UiLibraryComponentDoc> & Pick<UiLibraryComponentDoc, 'code' | 'name' | 'category' | 'purpose' | 'html'>): UiLibraryComponentDoc {
  return { css: '', slots: [], states: {}, devNotes: '', ...c };
}

const ADMIN_COMPONENTS: UiLibraryComponentDoc[] = [
  comp({
    code: 'admin.page-header',
    name: '页头',
    category: '布局',
    purpose: '页面标题 + 右侧主操作按钮，每个页面顶部只放一个',
    html: `<header class="ui-topbar" data-ui="admin.page-header">
  <strong data-ui-slot="title">订单管理</strong>
  <div style="display:flex;gap:var(--ui-sp-2);" data-ui-slot="actions">
    <button class="ui-btn" type="button">导出</button>
    <button class="ui-btn ui-btn-primary" type="button">+ 新建订单</button>
  </div>
</header>`,
    slots: [
      { name: 'title', description: '页面标题' },
      { name: 'actions', description: '右侧按钮，主操作最多一个 ui-btn-primary' }
    ],
    devNotes: '对应页面级 PageHeader；主操作按钮放最右侧'
  }),
  comp({
    code: 'admin.filter-bar',
    name: '筛选栏',
    category: '筛选',
    purpose: '列表页顶部筛选；常用条件一行，低频条件收进"更多条件"原地展开',
    html: `<form class="ui-filter-bar" data-ui="admin.filter-bar" onsubmit="return false;">
  <div class="ui-filter-row" data-ui-slot="fields">
    <input class="ui-input" placeholder="单号 / 手机号" />
    <select class="ui-select"><option>全部状态</option><option>待处理</option><option>已完成</option></select>
    <button class="ui-btn ui-btn-primary" type="button">查询</button>
    <button class="ui-btn" type="reset">重置</button>
    <button class="ui-btn ui-btn-ghost" type="button" onclick="var p=this.closest('form').querySelector('.ui-filter-more');p.hidden=!p.hidden;this.textContent=p.hidden?'更多条件 ▾':'收起条件 ▴'">更多条件 ▾</button>
  </div>
  <div class="ui-filter-more" data-ui-slot="more" hidden>
    <input class="ui-input" type="date" aria-label="开始日期" />
  </div>
</form>`,
    css: '.ui-filter-more[hidden] { display: none; }',
    slots: [
      { name: 'fields', description: '常用条件（最多 4 个）+ 查询/重置/更多条件按钮，按钮顺序固定' },
      { name: 'more', description: '低频条件，默认收起' }
    ],
    states: {
      disabled: `<form class="ui-filter-bar" data-ui="admin.filter-bar"><div class="ui-filter-row"><input class="ui-input" placeholder="单号 / 手机号" disabled /><button class="ui-btn ui-btn-primary" type="button" disabled>查询</button></div></form>`
    },
    devNotes: '对应 FilterBar；查询条件同步到 URL'
  }),
  comp({
    code: 'admin.data-table',
    name: '数据表格',
    category: '列表',
    purpose: '列表数据展示；编号/金额/时间用等宽数字，金额右对齐，状态用状态徽章',
    html: `<div class="ui-table-wrap" data-ui="admin.data-table">
  <table class="ui-table">
    <thead><tr><th>编号</th><th>名称</th><th>状态</th><th style="text-align:right;">金额</th><th>操作</th></tr></thead>
    <tbody data-ui-slot="rows">
      <tr><td class="ui-num">ORD-0001</td><td>空调清洗</td><td><span class="ui-badge ui-badge-warning">待处理</span></td><td class="ui-num" style="text-align:right;">¥298.00</td><td><button class="ui-btn ui-btn-sm ui-btn-ghost" type="button">查看</button></td></tr>
    </tbody>
  </table>
</div>`,
    slots: [{ name: 'rows', description: '6~10 行覆盖各状态的真实数据' }],
    states: {
      empty: `<div class="ui-table-wrap" data-ui="admin.data-table"><table class="ui-table"><thead><tr><th>编号</th><th>名称</th><th>状态</th></tr></thead></table><div style="padding:var(--ui-sp-6);text-align:center;color:var(--ui-text-secondary);">暂无数据</div></div>`,
      loading: `<div class="ui-table-wrap" data-ui="admin.data-table"><div style="padding:var(--ui-sp-6);text-align:center;color:var(--ui-text-secondary);">加载中…</div></div>`,
      error: `<div class="ui-table-wrap" data-ui="admin.data-table"><div style="padding:var(--ui-sp-6);text-align:center;color:var(--ui-danger);">加载失败 <button class="ui-btn ui-btn-sm" type="button">重试</button></div></div>`
    },
    devNotes: '对应 DataTable；操作列最多 3 个按钮，其余收进"更多"'
  }),
  comp({
    code: 'admin.pagination',
    name: '分页',
    category: '列表',
    purpose: '表格底部分页，左侧总数，右侧翻页',
    html: `<div class="ui-pagination" data-ui="admin.pagination">
  <span>共 <span class="ui-num" data-ui-slot="total">159</span> 条</span>
  <div style="display:flex;gap:var(--ui-sp-1);"><button class="ui-btn ui-btn-sm" type="button">上一页</button><button class="ui-btn ui-btn-sm ui-btn-secondary" type="button">1</button><button class="ui-btn ui-btn-sm" type="button">2</button><button class="ui-btn ui-btn-sm" type="button">下一页</button></div>
</div>`,
    slots: [{ name: 'total', description: '总条数' }]
  }),
  comp({
    code: 'admin.status-badge',
    name: '状态徽章',
    category: '展示',
    purpose: '业务状态标签；颜色只用 primary/success/warning/danger/neutral 五种语义',
    html: `<span class="ui-badge ui-badge-success" data-ui="admin.status-badge">已完成</span>`,
    devNotes: '状态→颜色映射以项目状态字典为准'
  }),
  comp({
    code: 'admin.tabs',
    name: '标签页',
    category: '导航',
    purpose: '同一列表按状态分组切换，标签后带数量',
    html: `<div class="ui-tabs" data-ui="admin.tabs" data-ui-slot="tabs">
  <button class="ui-tab active" type="button">全部 (159)</button>
  <button class="ui-tab" type="button">待处理 (18)</button>
  <button class="ui-tab" type="button">已完成 (141)</button>
</div>`,
    slots: [{ name: 'tabs', description: '3~6 个标签' }]
  }),
  comp({
    code: 'admin.kpi-row',
    name: '指标卡行',
    category: '展示',
    purpose: '页面顶部 3~5 个核心指标',
    html: `<section class="ui-kpi-grid" data-ui="admin.kpi-row" data-ui-slot="items">
  <div class="ui-kpi-item"><div class="ui-kpi-label">待处理</div><div class="ui-kpi-value ui-num">18</div></div>
  <div class="ui-kpi-item"><div class="ui-kpi-label">今日完成</div><div class="ui-kpi-value ui-num">96</div></div>
  <div class="ui-kpi-item"><div class="ui-kpi-label">异常</div><div class="ui-kpi-value ui-num">3</div></div>
</section>`,
    slots: [{ name: 'items', description: '3~5 个指标' }]
  }),
  comp({
    code: 'admin.form-item',
    name: '表单项',
    category: '表单',
    purpose: '标签在上、输入框在下的表单项；必填加星号，错误提示在下方',
    html: `<label data-ui="admin.form-item" style="display:grid;gap:var(--ui-sp-1);font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);">
  <span data-ui-slot="label">客户姓名 <span style="color:var(--ui-danger);">*</span></span>
  <input class="ui-input" data-ui-slot="control" placeholder="请输入" />
</label>`,
    slots: [
      { name: 'label', description: '字段名，必填带红星' },
      { name: 'control', description: 'ui-input / ui-select / ui-textarea' }
    ],
    states: {
      disabled: `<label data-ui="admin.form-item" style="display:grid;gap:var(--ui-sp-1);font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);"><span>客户姓名</span><input class="ui-input" value="张三" disabled /></label>`,
      error: `<label data-ui="admin.form-item" style="display:grid;gap:var(--ui-sp-1);font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);"><span>手机号 <span style="color:var(--ui-danger);">*</span></span><input class="ui-input" value="1380000" style="border-color:var(--ui-danger);" /><span style="color:var(--ui-danger);font-size:var(--ui-fs-xs);">手机号格式不对</span></label>`
    }
  }),
  comp({
    code: 'admin.empty',
    name: '空状态',
    category: '反馈',
    purpose: '没有数据时的占位：一句状态 + 一个主操作',
    html: `<div class="ui-card" data-ui="admin.empty" style="text-align:center;padding:var(--ui-sp-6);color:var(--ui-text-secondary);">
  <div data-ui-slot="text">暂无待处理订单</div>
  <button class="ui-btn ui-btn-primary" type="button" style="margin-top:var(--ui-sp-3);" data-ui-slot="action">+ 新建订单</button>
</div>`,
    slots: [
      { name: 'text', description: '一句话状态，不写操作指引' },
      { name: 'action', description: '可选的主操作' }
    ]
  })
];

const ADMIN_SCENES: UiLibrarySceneDoc[] = [
  {
    code: 'admin.list',
    name: '列表页',
    category: '列表',
    purpose: '页头 + 筛选栏 + 状态标签 + 数据表格 + 分页，管理后台最常见页面',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>订单管理</title>
<style>* { box-sizing: border-box; } body { margin: 0; } .ui-filter-more[hidden] { display: none; }</style></head>
<body class="ui-page" data-ui-scene="admin.list">
  <header class="ui-topbar" data-ui="admin.page-header" data-ui-block="header">
    <strong>订单管理</strong>
    <div style="display:flex;gap:var(--ui-sp-2);"><button class="ui-btn" type="button">导出</button><button class="ui-btn ui-btn-primary" type="button">+ 新建订单</button></div>
  </header>
  <main style="max-width:1440px;margin:0 auto;padding:var(--ui-sp-4) var(--ui-sp-6);display:grid;gap:var(--ui-sp-3);">
    <form class="ui-filter-bar" data-ui="admin.filter-bar" data-ui-block="filter" onsubmit="return false;">
      <div class="ui-filter-row">
        <input class="ui-input" placeholder="单号 / 手机号" />
        <select class="ui-select"><option>全部状态</option></select>
        <button class="ui-btn ui-btn-primary" type="button">查询</button>
        <button class="ui-btn" type="reset">重置</button>
      </div>
    </form>
    <section class="ui-card" style="padding:0;overflow:hidden;" data-ui-block="table">
      <div class="ui-tabs" data-ui="admin.tabs" style="padding:0 var(--ui-sp-4);"><button class="ui-tab active" type="button">全部 (159)</button><button class="ui-tab" type="button">待处理 (18)</button></div>
      <div class="ui-table-wrap" data-ui="admin.data-table" style="border:0;border-radius:0;">
        <table class="ui-table">
          <thead><tr><th>编号</th><th>服务项目</th><th>状态</th><th style="text-align:right;">金额</th><th>操作</th></tr></thead>
          <tbody><tr><td class="ui-num">ORD-0001</td><td>空调清洗</td><td><span class="ui-badge ui-badge-warning" data-ui="admin.status-badge">待处理</span></td><td class="ui-num" style="text-align:right;">¥298.00</td><td><button class="ui-btn ui-btn-sm ui-btn-ghost" type="button">查看</button></td></tr></tbody>
        </table>
      </div>
      <div class="ui-pagination" data-ui="admin.pagination" style="padding:var(--ui-sp-3) var(--ui-sp-4);"><span>共 <span class="ui-num">159</span> 条</span><div style="display:flex;gap:var(--ui-sp-1);"><button class="ui-btn ui-btn-sm" type="button">上一页</button><button class="ui-btn ui-btn-sm" type="button">下一页</button></div></div>
    </section>
  </main>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'header', name: '页头' },
      { block: 'filter', name: '筛选区' },
      { block: 'table', name: '列表区' }
    ],
    allowedComponents: [],
    devNotes: '对应列表页布局；筛选条件、分页同步到 URL'
  },
  {
    code: 'admin.form',
    name: '表单页',
    category: '表单',
    purpose: '新建/编辑类页面：页头 + 分组表单卡片 + 底部固定操作栏',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>新建订单</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="admin.form">
  <header class="ui-topbar" data-ui="admin.page-header" data-ui-block="header"><strong>新建订单</strong><div></div></header>
  <main style="max-width:960px;margin:0 auto;padding:var(--ui-sp-4) var(--ui-sp-6);display:grid;gap:var(--ui-sp-3);">
    <section class="ui-card" data-ui-block="form" style="display:grid;grid-template-columns:1fr 1fr;gap:var(--ui-sp-3);">
      <label data-ui="admin.form-item" style="display:grid;gap:var(--ui-sp-1);font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);"><span>客户姓名 <span style="color:var(--ui-danger);">*</span></span><input class="ui-input" placeholder="请输入" /></label>
      <label data-ui="admin.form-item" style="display:grid;gap:var(--ui-sp-1);font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);"><span>手机号 <span style="color:var(--ui-danger);">*</span></span><input class="ui-input" placeholder="请输入" /></label>
    </section>
  </main>
  <footer data-ui-block="actions" style="position:sticky;bottom:0;background:var(--ui-card-bg);border-top:1px solid var(--ui-border);padding:var(--ui-sp-3) var(--ui-sp-6);display:flex;justify-content:flex-end;gap:var(--ui-sp-2);">
    <button class="ui-btn" type="button">取消</button><button class="ui-btn ui-btn-primary" type="button">保存</button>
  </footer>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'header', name: '页头' },
      { block: 'form', name: '表单区' },
      { block: 'actions', name: '底部操作栏' }
    ],
    allowedComponents: [],
    devNotes: '保存按钮在右，取消在左；离开未保存要确认'
  }
];

const APP_COMPONENTS: UiLibraryComponentDoc[] = [
  comp({
    code: 'app.nav-bar',
    name: '顶部导航栏',
    category: '导航',
    purpose: '返回 + 标题；小程序右侧给胶囊按钮留位',
    html: `<header class="ui-topbar" data-ui="app.nav-bar" style="padding:0 var(--ui-sp-4);">
  <button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button>
  <strong data-ui-slot="title">订单详情</strong>
  <span style="width:88px;"></span>
</header>`,
    slots: [{ name: 'title', description: '页面标题，不超过 8 个字' }]
  }),
  comp({
    code: 'app.card',
    name: '信息卡片',
    category: '展示',
    purpose: '列表/详情里的一块信息，标题 + 状态 + 内容',
    html: `<article class="ui-card" data-ui="app.card" style="display:grid;gap:var(--ui-sp-2);">
  <div style="display:flex;justify-content:space-between;align-items:center;"><strong data-ui-slot="title">空调深度清洗</strong><span class="ui-badge ui-badge-warning" data-ui-slot="status">待上门</span></div>
  <div data-ui-slot="body" style="color:var(--ui-text-secondary);font-size:var(--ui-fs-sm);">预约 11-28 14:00 · 朝阳区望京</div>
</article>`,
    slots: [
      { name: 'title', description: '卡片标题' },
      { name: 'status', description: '状态徽章（可选）' },
      { name: 'body', description: '2~3 行关键信息' }
    ],
    states: {
      loading: `<article class="ui-card" data-ui="app.card" style="color:var(--ui-text-secondary);">加载中…</article>`
    }
  }),
  comp({
    code: 'app.bottom-bar',
    name: '底部操作栏',
    category: '操作',
    purpose: '页面主操作固定在底部，含安全区留白',
    html: `<footer data-ui="app.bottom-bar" style="position:sticky;bottom:0;background:var(--ui-card-bg);border-top:1px solid var(--ui-border);padding:var(--ui-sp-2) var(--ui-sp-4) calc(var(--ui-sp-2) + env(safe-area-inset-bottom));display:flex;gap:var(--ui-sp-2);">
  <button class="ui-btn" type="button" style="flex:1;" data-ui-slot="secondary">联系客服</button>
  <button class="ui-btn ui-btn-primary" type="button" style="flex:2;" data-ui-slot="primary">立即预约</button>
</footer>`,
    slots: [
      { name: 'primary', description: '主操作' },
      { name: 'secondary', description: '次操作（可选）' }
    ],
    states: {
      disabled: `<footer data-ui="app.bottom-bar" style="padding:var(--ui-sp-2) var(--ui-sp-4);display:flex;"><button class="ui-btn ui-btn-primary" type="button" style="flex:1;" disabled>立即预约</button></footer>`
    }
  }),
  comp({
    code: 'app.tabs',
    name: '分段标签',
    category: '导航',
    purpose: '同一列表按状态切换',
    html: `<div class="ui-tabs" data-ui="app.tabs" style="background:var(--ui-card-bg);padding:0 var(--ui-sp-3);"><button class="ui-tab active" type="button">全部</button><button class="ui-tab" type="button">待上门</button><button class="ui-tab" type="button">已完成</button></div>`
  }),
  comp({
    code: 'app.form-cell',
    name: '表单单元格',
    category: '表单',
    purpose: '左标签右输入的表单行',
    html: `<label data-ui="app.form-cell" style="display:flex;align-items:center;gap:var(--ui-sp-3);padding:var(--ui-sp-3) var(--ui-sp-4);background:var(--ui-card-bg);border-bottom:1px solid var(--ui-border);">
  <span data-ui-slot="label" style="width:72px;color:var(--ui-text);">联系人</span>
  <input class="ui-input" data-ui-slot="control" placeholder="请输入" style="flex:1;border:0;" />
</label>`,
    slots: [
      { name: 'label', description: '字段名' },
      { name: 'control', description: '输入控件' }
    ]
  }),
  comp({
    code: 'app.empty',
    name: '空状态',
    category: '反馈',
    purpose: '没有数据时：一句状态 + 一个主操作',
    html: `<div data-ui="app.empty" style="text-align:center;padding:var(--ui-sp-6) var(--ui-sp-4);color:var(--ui-text-secondary);">
  <div data-ui-slot="text">还没有订单</div>
  <button class="ui-btn ui-btn-primary" type="button" style="margin-top:var(--ui-sp-3);" data-ui-slot="action">去预约</button>
</div>`,
    slots: [
      { name: 'text', description: '一句话状态' },
      { name: 'action', description: '可选的主操作' }
    ]
  })
];

const APP_SCENES: UiLibrarySceneDoc[] = [
  {
    code: 'app.list',
    name: '列表页',
    category: '列表',
    purpose: '导航栏 + 分段标签 + 卡片流',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>我的订单</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="app.list">
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button><strong>我的订单</strong><span style="width:88px;"></span></header>
  <div class="ui-tabs" data-ui="app.tabs" style="background:var(--ui-card-bg);padding:0 var(--ui-sp-3);"><button class="ui-tab active" type="button">全部</button><button class="ui-tab" type="button">待上门</button></div>
  <main data-ui-block="list" style="padding:var(--ui-sp-3);display:grid;gap:var(--ui-sp-3);">
    <article class="ui-card" data-ui="app.card" style="display:grid;gap:var(--ui-sp-2);"><div style="display:flex;justify-content:space-between;align-items:center;"><strong>空调深度清洗</strong><span class="ui-badge ui-badge-warning">待上门</span></div><div style="color:var(--ui-text-secondary);font-size:var(--ui-fs-sm);">预约 11-28 14:00 · 朝阳区望京</div></article>
  </main>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'nav', name: '导航栏' },
      { block: 'list', name: '列表区' }
    ],
    allowedComponents: [],
    devNotes: '下拉刷新、上拉加载'
  },
  {
    code: 'app.detail',
    name: '详情页',
    category: '详情',
    purpose: '导航栏 + 信息卡片若干 + 底部操作栏',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>订单详情</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="app.detail">
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button><strong>订单详情</strong><span style="width:88px;"></span></header>
  <main data-ui-block="content" style="padding:var(--ui-sp-3);display:grid;gap:var(--ui-sp-3);">
    <article class="ui-card" data-ui="app.card" style="display:grid;gap:var(--ui-sp-2);"><div style="display:flex;justify-content:space-between;align-items:center;"><strong>空调深度清洗</strong><span class="ui-badge ui-badge-warning">待上门</span></div><div style="color:var(--ui-text-secondary);font-size:var(--ui-fs-sm);">预约 11-28 14:00</div></article>
  </main>
  <footer data-ui="app.bottom-bar" data-ui-block="actions" style="position:sticky;bottom:0;background:var(--ui-card-bg);border-top:1px solid var(--ui-border);padding:var(--ui-sp-2) var(--ui-sp-4);display:flex;gap:var(--ui-sp-2);"><button class="ui-btn" type="button" style="flex:1;">联系客服</button><button class="ui-btn ui-btn-primary" type="button" style="flex:2;">确认完成</button></footer>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'nav', name: '导航栏' },
      { block: 'content', name: '内容区' },
      { block: 'actions', name: '底部操作栏' }
    ],
    allowedComponents: [],
    devNotes: ''
  }
];

export function starterItems(family: StarterFamily): { components: UiLibraryComponentDoc[]; scenes: UiLibrarySceneDoc[] } {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return family === 'app'
    ? { components: clone(APP_COMPONENTS), scenes: clone(APP_SCENES) }
    : { components: clone(ADMIN_COMPONENTS), scenes: clone(ADMIN_SCENES) };
}
