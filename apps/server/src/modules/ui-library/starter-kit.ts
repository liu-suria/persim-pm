import { desktopAdminAssetTags, type UiLibraryComponentDoc, type UiLibraryFamily, type UiLibrarySceneDoc } from '@persim/shared';

/**
 * Built-in starter components and scenes. They only use the platform `.ui-*` kit and `--ui-*`
 * variables, so they pass the deviation checks and theme with the endpoint style kit.
 * A project copies them once ("从起步包创建") and owns them afterwards.
 */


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
    purpose: 'PC 后台列表页顶部 ProTable v3.1 筛选栏；常用条件一行，深色查询按钮，低频条件收进"更多条件"原地展开',
    html: `<form class="filter persim-protable-filter" data-ui="admin.filter-bar" data-ctrl="filter-bar" onsubmit="return false;">
  <div data-ui-slot="fields" style="display:contents;">
    <label class="field keyword persim-filter-field" data-filter-type="input-keyword"><span>单号 / 手机号</span><input type="text" name="query" placeholder="输入单号或手机号" /></label>
    <label class="field persim-filter-field" data-filter-type="select-sm"><span>状态</span><select name="state"><option value="">全部状态</option><option value="pending">待处理</option><option value="done">已完成</option></select></label>
  </div>
  <div class="persim-filter-actions">
    <button type="submit" class="primary sem-btn-query" data-ctrl="button" data-variant="query">查询</button>
    <button type="reset" class="secondary sem-btn-neutral" data-action="reset">重置</button>
    <button type="button" class="secondary sem-btn-neutral" data-action="toggle-more" aria-expanded="false">更多条件 ▾</button>
  </div>
  <div class="persim-filter-more" data-ui-slot="more" hidden>
    <label class="field persim-filter-field" data-filter-type="date"><span>开始日期</span><input type="date" name="startDate" /></label>
  </div>
</form>`,
    css: '.persim-filter-more[hidden] { display: none; }',
    slots: [
      { name: 'fields', description: '常用条件（最多 4 个）+ 深色查询/重置/更多条件按钮，按钮顺序固定' },
      { name: 'more', description: '低频条件，默认收起，由脚本事件接管展开收起' }
    ],
    states: {
      disabled: `<form class="filter persim-protable-filter" data-ui="admin.filter-bar" data-ctrl="filter-bar"><label class="field keyword persim-filter-field"><span>单号 / 手机号</span><input type="text" placeholder="输入单号或手机号" disabled /></label><div class="persim-filter-actions"><button type="submit" class="primary sem-btn-query" data-ctrl="button" data-variant="query" disabled>查询</button></div></form>`
    },
    devNotes: '遵循 ProTable v3.1 契约（persim-protable-filter + 深色查询按钮）；严禁内联 onclick，查询条件同步到 URL'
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
    name: '详情/抽屉子标签',
    category: '导航',
    purpose: '仅用于详情页（detail）或侧滑抽屉（drawer）内的信息分块子标签；严禁用于列表页状态切换（ProTable 列表页统一用筛选栏状态下拉）',
    html: `<div class="ui-tabs" data-ui="admin.tabs" data-ui-slot="tabs">
  <button class="ui-tab active" type="button">基础信息</button>
  <button class="ui-tab" type="button">关联明细 (3)</button>
  <button class="ui-tab" type="button">操作日志</button>
</div>`,
    slots: [{ name: 'tabs', description: '详情/抽屉内 2~5 个信息分块子标签' }],
    devNotes: '仅限 detail 详情页或 drawer 抽屉内部使用；PC 后台列表页严禁使用标签页切换状态，统一通过 persim-protable-filter 状态下拉筛选'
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
  }),
  comp({
    code: 'admin.modal',
    name: '弹窗对话框',
    category: '反馈',
    purpose: '二次确认、轻量审批或短表单弹窗；取消在左、确认在右',
    html: `<section class="ui-card" data-ui="admin.modal" style="max-width:480px;display:grid;gap:var(--ui-sp-3);">
  <header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--ui-border);padding-bottom:var(--ui-sp-2);">
    <strong data-ui-slot="title">确认审核通过</strong>
    <button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="关闭">×</button>
  </header>
  <div data-ui-slot="body" style="font-size:var(--ui-fs-sm);color:var(--ui-text-secondary);">通过后将自动通知客户并进入履约流程，是否继续？</div>
  <footer style="display:flex;justify-content:flex-end;gap:var(--ui-sp-2);" data-ui-slot="footer">
    <button class="ui-btn" type="button">取消</button>
    <button class="ui-btn ui-btn-primary" type="button">确认通过</button>
  </footer>
</section>`,
    slots: [
      { name: 'title', description: '弹窗标题' },
      { name: 'body', description: '正文提示或短表单' },
      { name: 'footer', description: '底部操作按钮' }
    ],
    devNotes: '对应 Modal；高危操作主按钮改用 ui-btn-danger'
  }),
  comp({
    code: 'admin.drawer',
    name: '侧滑抽屉',
    category: '反馈',
    purpose: '列表不跳转页面时在右侧滑出详情或编辑面板',
    html: `<aside class="ui-card" data-ui="admin.drawer" style="max-width:520px;display:grid;gap:var(--ui-sp-3);border-left:1px solid var(--ui-border);">
  <header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--ui-border);padding-bottom:var(--ui-sp-2);">
    <strong data-ui-slot="title">订单详情 · ORD-0001</strong>
    <button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="关闭">×</button>
  </header>
  <div data-ui-slot="content" style="display:grid;gap:var(--ui-sp-2);font-size:var(--ui-fs-sm);">
    <div>客户：张三 · 138****8000</div>
    <div style="color:var(--ui-text-secondary);">服务地址：朝阳区望京 SOHO T1</div>
  </div>
  <footer style="display:flex;justify-content:flex-end;gap:var(--ui-sp-2);border-top:1px solid var(--ui-border);padding-top:var(--ui-sp-2);" data-ui-slot="actions">
    <button class="ui-btn" type="button">关闭</button>
    <button class="ui-btn ui-btn-primary" type="button">立即派单</button>
  </footer>
</aside>`,
    slots: [
      { name: 'title', description: '抽屉标题' },
      { name: 'content', description: '详情信息或编辑表单' },
      { name: 'actions', description: '底部固定操作区' }
    ],
    devNotes: '对应 Drawer；宽度默认 480px~640px'
  }),
  comp({
    code: 'admin.alert-banner',
    name: '提示横幅',
    category: '反馈',
    purpose: '页面顶部的业务公告、风险预警或异常提示条',
    html: `<div class="ui-card" data-ui="admin.alert-banner" style="display:flex;align-items:center;justify-content:space-between;gap:var(--ui-sp-3);padding:var(--ui-sp-2) var(--ui-sp-4);border-left:3px solid var(--ui-warning);">
  <div data-ui-slot="message" style="font-size:var(--ui-fs-sm);">当前有 3 笔订单即将超时，请优先派单处理。</div>
  <button class="ui-btn ui-btn-sm" type="button" data-ui-slot="action">立即查看</button>
</div>`,
    slots: [
      { name: 'message', description: '一句话提示文案' },
      { name: 'action', description: '快捷处理入口（可选）' }
    ],
    devNotes: '对应 Alert；按信息/警告/危险切换左边框语义色'
  }),
  comp({
    code: 'admin.descriptions',
    name: '详情信息网格',
    category: '展示',
    purpose: '详情页按 2~3 列整齐展示字段标签与只读值',
    html: `<section class="ui-card" data-ui="admin.descriptions" style="display:grid;gap:var(--ui-sp-3);">
  <strong data-ui-slot="title">基础信息</strong>
  <dl data-ui-slot="items" style="margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--ui-sp-3);font-size:var(--ui-fs-sm);">
    <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">订单编号</dt><dd class="ui-num" style="margin:var(--ui-sp-1) 0 0;">ORD-20261127</dd></div>
    <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">客户姓名</dt><dd style="margin:var(--ui-sp-1) 0 0;">张三</dd></div>
    <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">实付金额</dt><dd class="ui-num" style="margin:var(--ui-sp-1) 0 0;">¥298.00</dd></div>
  </dl>
</section>`,
    slots: [
      { name: 'title', description: '分组标题' },
      { name: 'items', description: '键值对列表（每行 2~4 列）' }
    ],
    devNotes: '对应 Descriptions；空值统一显示 "-"'
  }),
  comp({
    code: 'admin.steps-timeline',
    name: '流程步骤条',
    category: '展示',
    purpose: '订单履约、审批流或向导步骤进度展示',
    html: `<ol class="ui-card" data-ui="admin.steps-timeline" data-ui-slot="steps" style="list-style:none;margin:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--ui-sp-3);font-size:var(--ui-fs-sm);">
  <li><span class="ui-badge ui-badge-success">1 已下单</span><div style="margin-top:var(--ui-sp-1);color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">11-27 10:00</div></li>
  <li><span class="ui-badge ui-badge-success">2 已派单</span><div style="margin-top:var(--ui-sp-1);color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">11-27 10:15</div></li>
  <li><span class="ui-badge ui-badge-warning">3 服务中</span><div style="margin-top:var(--ui-sp-1);color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">进行中</div></li>
  <li><span class="ui-badge">4 待验收</span><div style="margin-top:var(--ui-sp-1);color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">—</div></li>
</ol>`,
    slots: [{ name: 'steps', description: '3~6 个阶段节点' }],
    devNotes: '对应 Steps；已完成/进行中/未开始用状态徽章区分'
  }),
  comp({
    code: 'admin.upload-dropzone',
    name: '文件上传区',
    category: '表单',
    purpose: '表单内拖拽或点击上传资质文件、图片与附件',
    html: `<div class="ui-card" data-ui="admin.upload-dropzone" style="border-style:dashed;text-align:center;padding:var(--ui-sp-5);display:grid;gap:var(--ui-sp-2);justify-items:center;">
  <div data-ui-slot="title" style="font-size:var(--ui-fs-sm);font-weight:600;">点击或拖拽文件到此区域上传</div>
  <div data-ui-slot="hint" style="font-size:var(--ui-fs-xs);color:var(--ui-text-secondary);">支持 PNG / JPG / PDF，单文件不超过 10MB</div>
  <button class="ui-btn ui-btn-sm" type="button">选择文件</button>
</div>`,
    slots: [
      { name: 'title', description: '上传引导文案' },
      { name: 'hint', description: '格式与大小限制说明' }
    ],
    devNotes: '对应 Upload Dragger；需展示上传进度与删除入口'
  }),
  comp({
    code: 'admin.batch-action-bar',
    name: '批量操作条',
    category: '列表',
    purpose: '勾选多条表格记录后出现的批量处理工具栏',
    html: `<div class="ui-card" data-ui="admin.batch-action-bar" style="display:flex;align-items:center;justify-content:space-between;gap:var(--ui-sp-3);padding:var(--ui-sp-2) var(--ui-sp-4);">
  <span style="font-size:var(--ui-fs-sm);">已选择 <strong class="ui-num" data-ui-slot="count">5</strong> 项</span>
  <div style="display:flex;gap:var(--ui-sp-2);" data-ui-slot="actions">
    <button class="ui-btn ui-btn-sm" type="button">批量导出</button>
    <button class="ui-btn ui-btn-sm ui-btn-primary" type="button">批量派单</button>
  </div>
</div>`,
    slots: [
      { name: 'count', description: '已选条目数' },
      { name: 'actions', description: '批量操作按钮组' }
    ],
    devNotes: '选中数 > 0 时浮现，支持清空选择'
  }),
  comp({
    code: 'admin.category-tree',
    name: '分类树导航',
    category: '导航',
    purpose: '左树右表布局中的组织架构、类目或目录树',
    html: `<nav class="ui-card" data-ui="admin.category-tree" style="display:grid;gap:var(--ui-sp-2);font-size:var(--ui-fs-sm);">
  <strong data-ui-slot="title">服务类目</strong>
  <ul data-ui-slot="nodes" style="list-style:none;margin:0;padding:0;display:grid;gap:var(--ui-sp-1);">
    <li><button class="ui-btn ui-btn-secondary ui-btn-sm" type="button" style="width:100%;justify-content:flex-start;">全部类目 (159)</button></li>
    <li><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" style="width:100%;justify-content:flex-start;">家电清洗 (86)</button></li>
    <li><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" style="width:100%;justify-content:flex-start;">深度保洁 (73)</button></li>
  </ul>
</nav>`,
    slots: [
      { name: 'title', description: '树标题' },
      { name: 'nodes', description: '树节点列表' }
    ],
    devNotes: '对应 Tree；支持搜索过滤与节点计数'
  }),
  comp({
    code: 'admin.chart-card',
    name: '图表统计卡',
    category: '展示',
    purpose: '看板与报表页中的趋势图/分布图容器，含时间切换',
    html: `<section class="ui-card" data-ui="admin.chart-card" style="display:grid;gap:var(--ui-sp-3);">
  <header style="display:flex;justify-content:space-between;align-items:center;">
    <strong data-ui-slot="title">近 7 日订单趋势</strong>
    <div style="display:flex;gap:var(--ui-sp-1);" data-ui-slot="range">
      <button class="ui-btn ui-btn-sm ui-btn-secondary" type="button">7 天</button>
      <button class="ui-btn ui-btn-sm" type="button">30 天</button>
    </div>
  </header>
  <div data-ui-slot="canvas" style="height:180px;display:grid;grid-template-columns:repeat(7,1fr);align-items:end;gap:var(--ui-sp-2);padding-top:var(--ui-sp-3);border-top:1px solid var(--ui-border);">
    <div style="height:45%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:60%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:52%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:78%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:65%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:90%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
    <div style="height:82%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
  </div>
</section>`,
    slots: [
      { name: 'title', description: '图表标题' },
      { name: 'range', description: '时间维度切换' },
      { name: 'canvas', description: '图表占位区' }
    ],
    devNotes: '对应 ECharts / ChartCard；原型用语义色柱/条示意'
  })
];

const ADMIN_SCENES: UiLibrarySceneDoc[] = [
  {
    code: 'admin.list',
    name: '列表页',
    category: '列表',
    purpose: '标准 PC 管理后台列表页（独立 ProTable 筛选卡 + 列表卡 + 工具栏 + 圆点状态 + 固定操作列 + 分页 + 弹窗汇总双视图）',
    html: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>列表管理</title>
<meta name="persim:statusbar" content="dark" />
${desktopAdminAssetTags()}
</head>
<body data-ui-scene="admin.list">
<div data-view-outlet="" data-active-view="list"></div>
<template data-view="list" data-title="列表">
  <main id="app" aria-label="列表管理">
    <section class="panel" data-ui-block="filter">
      <form class="filter persim-protable-filter" id="filter" data-ctrl="filter-bar" onsubmit="return false;">
        <label class="field keyword persim-filter-field" data-filter-type="input-keyword">
          <span>名称或编号</span>
          <input type="text" name="query" placeholder="输入名称或编号" />
        </label>
        <label class="field persim-filter-field" data-filter-type="select">
          <span>类型</span>
          <select name="type"><option value="">全部类型</option><option value="a">类型 A</option></select>
        </label>
        <label class="field persim-filter-field" data-filter-type="select-sm">
          <span>状态</span>
          <select name="state"><option value="">全部状态</option><option value="active">已生效</option><option value="disabled">已停用</option></select>
        </label>
        <div class="persim-filter-actions">
          <button type="submit" class="primary sem-btn-query">查询</button>
          <button type="button" class="secondary sem-btn-neutral" data-action="reset">重置</button>
        </div>
      </form>
      <div class="list-toolbar" data-ui-block="table">
        <span class="list-count">共 2 条记录</span>
        <div class="list-actions">
          <button class="secondary sem-btn-tool" type="button">辅助配置</button>
          <button class="primary sem-btn-create" type="button">新增记录</button>
        </div>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">名称</th>
              <th scope="col">编号</th>
              <th scope="col">状态</th>
              <th scope="col" class="actions-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>示例记录一</strong></td>
              <td>REC202612080001</td>
              <td><span class="status active">已生效</span></td>
              <td class="actions-col"><div class="row-actions"><button class="link sem-link-primary" type="button">详情</button><button class="link sem-link-primary" type="button">编辑</button><button class="link danger-link sem-link-danger" type="button">停用</button></div></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <span>每页 10 条</span>
        <button class="secondary sem-btn-neutral" type="button" disabled>上一页</button>
        <span>第 1 / 1 页</span>
        <button class="secondary sem-btn-neutral" type="button" disabled>下一页</button>
      </div>
    </section>
  </main>
</template>
<template data-view="dialogs" data-title="弹窗汇总" data-review-only="true">
  <main id="app" class="persim-dialog-spec-stack">
    <div class="persim-dialog-spec-card">
      <div class="persim-dialog-spec-hd"><span>1. 新增记录弹窗</span><span>点击「新增记录」触发</span></div>
      <div class="persim-dialog-spec-row">
        <div class="persim-dialog-spec-left">
          <section class="modal dialog-card">
            <header><h2>新增记录</h2></header>
            <div class="dialog-content">
              <label class="field"><span>名称 *</span><input type="text" placeholder="请输入名称" /></label>
            </div>
            <footer class="footer-actions">
              <button class="secondary sem-btn-neutral" type="button">取消</button>
              <button class="primary sem-btn-create" type="button">保存</button>
            </footer>
          </section>
        </div>
        <aside class="persim-dialog-spec-aside">
          <h4>交互与字段规范</h4>
          <ul>
            <li>名称必填，1–30 字，保存后刷新列表。</li>
          </ul>
        </aside>
      </div>
    </div>
  </main>
</template>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'filter', name: '独立筛选区' },
      { block: 'table', name: '工具栏 + 表格 + 分页' }
    ],
    allowedComponents: [],
    devNotes: '严格使用 persim-protable-filter / list-toolbar / table-scroll / status / actions-col / pagination 与 list+dialogs 双视图；禁止在 list 视图内重复放置隐藏弹窗 DOM'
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
  },
  {
    code: 'admin.detail',
    name: '详情页',
    category: '详情',
    purpose: '页头 + 流程步骤条 + 详情信息网格 + 关联明细表，适用于订单/审批/客户详情',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>订单详情</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="admin.detail">
  <header class="ui-topbar" data-ui="admin.page-header" data-ui-block="header">
    <strong>订单详情 · ORD-0001</strong>
    <div style="display:flex;gap:var(--ui-sp-2);"><button class="ui-btn" type="button">返回列表</button><button class="ui-btn ui-btn-primary" type="button">确认完成</button></div>
  </header>
  <main style="max-width:1280px;margin:0 auto;padding:var(--ui-sp-4) var(--ui-sp-6);display:grid;gap:var(--ui-sp-3);">
    <ol class="ui-card" data-ui="admin.steps-timeline" data-ui-block="steps" style="list-style:none;margin:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--ui-sp-3);font-size:var(--ui-fs-sm);">
      <li><span class="ui-badge ui-badge-success">1 已下单</span></li>
      <li><span class="ui-badge ui-badge-success">2 已派单</span></li>
      <li><span class="ui-badge ui-badge-warning">3 服务中</span></li>
      <li><span class="ui-badge">4 待验收</span></li>
    </ol>
    <section class="ui-card" data-ui="admin.descriptions" data-ui-block="info" style="display:grid;gap:var(--ui-sp-3);">
      <strong>基础信息</strong>
      <dl style="margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--ui-sp-3);font-size:var(--ui-fs-sm);">
        <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">客户姓名</dt><dd style="margin:var(--ui-sp-1) 0 0;">张三</dd></div>
        <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">服务项目</dt><dd style="margin:var(--ui-sp-1) 0 0;">空调清洗</dd></div>
        <div><dt style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">实付金额</dt><dd class="ui-num" style="margin:var(--ui-sp-1) 0 0;">¥298.00</dd></div>
      </dl>
    </section>
  </main>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'header', name: '页头' },
      { block: 'steps', name: '流程进度' },
      { block: 'info', name: '基础信息' }
    ],
    allowedComponents: [],
    devNotes: '只读详情页；关键流转动作放页头右侧'
  },
  {
    code: 'admin.dashboard',
    name: '数据看板页',
    category: '看板',
    purpose: '页头 + 预警条 + 核心指标行 + 趋势图 + 待办列表，适用于首页工作台与经营报表',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>运营工作台</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="admin.dashboard">
  <header class="ui-topbar" data-ui="admin.page-header" data-ui-block="header">
    <strong>运营工作台</strong>
    <div style="display:flex;gap:var(--ui-sp-2);"><button class="ui-btn" type="button">导出日报</button><button class="ui-btn ui-btn-primary" type="button">+ 新建工单</button></div>
  </header>
  <main style="max-width:1440px;margin:0 auto;padding:var(--ui-sp-4) var(--ui-sp-6);display:grid;gap:var(--ui-sp-3);">
    <div class="ui-card" data-ui="admin.alert-banner" style="display:flex;align-items:center;justify-content:space-between;padding:var(--ui-sp-2) var(--ui-sp-4);border-left:3px solid var(--ui-warning);">
      <span style="font-size:var(--ui-fs-sm);">今日有 3 笔订单即将超时，请优先处理。</span>
      <button class="ui-btn ui-btn-sm" type="button">立即处理</button>
    </div>
    <section class="ui-kpi-grid" data-ui="admin.kpi-row" data-ui-block="kpi">
      <div class="ui-kpi-item"><div class="ui-kpi-label">今日订单</div><div class="ui-kpi-value ui-num">128</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">待派单</div><div class="ui-kpi-value ui-num">14</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">今日营收</div><div class="ui-kpi-value ui-num">¥38,420</div></div>
      <div class="ui-kpi-item"><div class="ui-kpi-label">满意度</div><div class="ui-kpi-value ui-num">98.6%</div></div>
    </section>
    <section class="ui-card" data-ui="admin.chart-card" data-ui-block="chart" style="display:grid;gap:var(--ui-sp-3);">
      <strong>近 7 日订单趋势</strong>
      <div style="height:160px;display:grid;grid-template-columns:repeat(7,1fr);align-items:end;gap:var(--ui-sp-2);">
        <div style="height:50%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:65%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:58%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:80%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:72%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:92%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
        <div style="height:86%;background:var(--ui-primary);border-radius:var(--ui-radius-sm);"></div>
      </div>
    </section>
  </main>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'header', name: '页头' },
      { block: 'kpi', name: '指标区' },
      { block: 'chart', name: '图表区' }
    ],
    allowedComponents: [],
    devNotes: '看板首页布局；KPI 保持 3~5 个'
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
  <span style="width:var(--persim-capsule-inset, 88px);"></span>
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
  }),
  comp({
    code: 'app.search-bar',
    name: '顶部搜索栏',
    category: '筛选',
    purpose: '移动端首页或列表顶部的关键词搜索入口',
    html: `<form data-ui="app.search-bar" onsubmit="return false;" style="display:flex;gap:var(--ui-sp-2);padding:var(--ui-sp-2) var(--ui-sp-3);background:var(--ui-card-bg);">
  <input class="ui-input" data-ui-slot="input" placeholder="搜索服务项目 / 门店" style="flex:1;" />
  <button class="ui-btn ui-btn-sm ui-btn-primary" type="button">搜索</button>
</form>`,
    slots: [{ name: 'input', description: '搜索输入框占位提示' }],
    devNotes: '支持清除按钮与历史搜索词'
  }),
  comp({
    code: 'app.grid-menu',
    name: '金刚区宫格',
    category: '导航',
    purpose: '首页 4 列高频业务入口宫格',
    html: `<section class="ui-card" data-ui="app.grid-menu" data-ui-slot="items" style="display:grid;grid-template-columns:repeat(4,1fr);gap:var(--ui-sp-2);text-align:center;font-size:var(--ui-fs-xs);">
  <button class="ui-btn ui-btn-ghost" type="button" style="flex-direction:column;padding:var(--ui-sp-2);">空调清洗</button>
  <button class="ui-btn ui-btn-ghost" type="button" style="flex-direction:column;padding:var(--ui-sp-2);">深度保洁</button>
  <button class="ui-btn ui-btn-ghost" type="button" style="flex-direction:column;padding:var(--ui-sp-2);">家电维修</button>
  <button class="ui-btn ui-btn-ghost" type="button" style="flex-direction:column;padding:var(--ui-sp-2);">全部服务</button>
</section>`,
    slots: [{ name: 'items', description: '4 或 8 个核心业务入口' }]
  }),
  comp({
    code: 'app.notice-banner',
    name: '通告横幅',
    category: '反馈',
    purpose: '活动通知、服务公告或状态提醒横幅',
    html: `<div class="ui-card" data-ui="app.notice-banner" style="display:flex;align-items:center;justify-content:space-between;gap:var(--ui-sp-2);padding:var(--ui-sp-2) var(--ui-sp-3);font-size:var(--ui-fs-xs);">
  <span data-ui-slot="text">新客首单立减 ¥30，预约当日上门</span>
  <span class="ui-badge ui-badge-primary">去领取</span>
</div>`,
    slots: [{ name: 'text', description: '单行通知文案' }]
  }),
  comp({
    code: 'app.action-sheet',
    name: '底部操作面板',
    category: '反馈',
    purpose: '移动端半屏选择列表或操作菜单',
    html: `<section class="ui-card" data-ui="app.action-sheet" style="display:grid;gap:var(--ui-sp-2);">
  <strong data-ui-slot="title" style="text-align:center;font-size:var(--ui-fs-sm);">选择取消原因</strong>
  <div data-ui-slot="options" style="display:grid;gap:var(--ui-sp-1);">
    <button class="ui-btn" type="button">计划有变，暂不需要</button>
    <button class="ui-btn" type="button">预约时间填错了</button>
  </div>
  <button class="ui-btn ui-btn-ghost" type="button">取消</button>
</section>`,
    slots: [
      { name: 'title', description: '面板标题' },
      { name: 'options', description: '操作选项列表' }
    ]
  }),
  comp({
    code: 'app.stepper',
    name: '数量步进器',
    category: '表单',
    purpose: '商品或服务数量加减选择器',
    html: `<div data-ui="app.stepper" style="display:inline-flex;align-items:center;gap:var(--ui-sp-2);">
  <button class="ui-btn ui-btn-sm" type="button" aria-label="减少">-</button>
  <span class="ui-num" data-ui-slot="value" style="min-width:24px;text-align:center;">1</span>
  <button class="ui-btn ui-btn-sm" type="button" aria-label="增加">+</button>
</div>`,
    slots: [{ name: 'value', description: '当前数量' }]
  }),
  comp({
    code: 'app.image-picker',
    name: '图片上传九宫格',
    category: '表单',
    purpose: '移动端拍照/相册选图（报修、评价、验收凭证）',
    html: `<section class="ui-card" data-ui="app.image-picker" style="display:grid;gap:var(--ui-sp-2);">
  <span data-ui-slot="label" style="font-size:var(--ui-fs-sm);font-weight:600;">上传现场照片（最多 6 张）</span>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:var(--ui-sp-2);">
    <button class="ui-btn" type="button" style="height:72px;border-style:dashed;">+ 添加图片</button>
  </div>
</section>`,
    slots: [{ name: 'label', description: '标题与数量限制' }]
  }),
  comp({
    code: 'app.pill-filter',
    name: '胶囊筛选条',
    category: '筛选',
    purpose: '横向可滚动的分类或条件标签筛选',
    html: `<div data-ui="app.pill-filter" data-ui-slot="pills" style="display:flex;gap:var(--ui-sp-2);overflow-x:auto;padding:var(--ui-sp-2) var(--ui-sp-3);">
  <button class="ui-btn ui-btn-sm ui-btn-primary" type="button">综合推荐</button>
  <button class="ui-btn ui-btn-sm" type="button">距离最近</button>
  <button class="ui-btn ui-btn-sm" type="button">好评优先</button>
</div>`,
    slots: [{ name: 'pills', description: '3~6 个筛选胶囊' }]
  }),
  comp({
    code: 'app.timeline',
    name: '进度时间轴',
    category: '展示',
    purpose: '订单状态、服务履约或物流轨迹纵向时间线',
    html: `<ol class="ui-card" data-ui="app.timeline" data-ui-slot="nodes" style="list-style:none;margin:0;display:grid;gap:var(--ui-sp-3);font-size:var(--ui-fs-sm);">
  <li style="display:flex;justify-content:space-between;"><span>师傅已出发，预计 20 分钟到达</span><span class="ui-num" style="color:var(--ui-text-secondary);font-size:var(--ui-fs-xs);">13:40</span></li>
  <li style="display:flex;justify-content:space-between;color:var(--ui-text-secondary);"><span>订单已派发给王师傅</span><span class="ui-num" style="font-size:var(--ui-fs-xs);">13:15</span></li>
</ol>`,
    slots: [{ name: 'nodes', description: '按时间倒序的节点列表' }]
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
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button><strong>我的订单</strong><span style="width:var(--persim-capsule-inset, 88px);"></span></header>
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
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button><strong>订单详情</strong><span style="width:var(--persim-capsule-inset, 88px);"></span></header>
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
  },
  {
    code: 'app.home',
    name: '首页工作台',
    category: '首页',
    purpose: '导航栏 + 搜索栏 + 通知条 + 金刚区宫格 + 推荐卡片流',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>首页</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="app.home">
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><strong>首页</strong><span style="width:var(--persim-capsule-inset, 88px);"></span></header>
  <form data-ui="app.search-bar" data-ui-block="search" onsubmit="return false;" style="display:flex;gap:var(--ui-sp-2);padding:var(--ui-sp-2) var(--ui-sp-3);background:var(--ui-card-bg);">
    <input class="ui-input" placeholder="搜索服务项目" style="flex:1;" />
    <button class="ui-btn ui-btn-sm ui-btn-primary" type="button">搜索</button>
  </form>
  <main data-ui-block="feed" style="padding:var(--ui-sp-3);display:grid;gap:var(--ui-sp-3);">
    <div class="ui-card" data-ui="app.notice-banner" style="display:flex;justify-content:space-between;align-items:center;padding:var(--ui-sp-2) var(--ui-sp-3);font-size:var(--ui-fs-xs);">
      <span>新客首单立减 ¥30</span><span class="ui-badge ui-badge-primary">领券</span>
    </div>
    <section class="ui-card" data-ui="app.grid-menu" style="display:grid;grid-template-columns:repeat(4,1fr);gap:var(--ui-sp-2);text-align:center;font-size:var(--ui-fs-xs);">
      <button class="ui-btn ui-btn-ghost" type="button">清洗</button>
      <button class="ui-btn ui-btn-ghost" type="button">保洁</button>
      <button class="ui-btn ui-btn-ghost" type="button">维修</button>
      <button class="ui-btn ui-btn-ghost" type="button">更多</button>
    </section>
    <article class="ui-card" data-ui="app.card" style="display:grid;gap:var(--ui-sp-2);">
      <div style="display:flex;justify-content:space-between;align-items:center;"><strong>热门 · 空调深度清洗</strong><span class="ui-badge ui-badge-success">当日可约</span></div>
      <div style="color:var(--ui-text-secondary);font-size:var(--ui-fs-sm);">高温蒸汽杀菌 · ¥128 起</div>
    </article>
  </main>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'nav', name: '导航栏' },
      { block: 'search', name: '搜索区' },
      { block: 'feed', name: '内容流' }
    ],
    allowedComponents: [],
    devNotes: '小程序/App 首页标杆'
  },
  {
    code: 'app.form',
    name: '表单提交页',
    category: '表单',
    purpose: '导航栏 + 表单单元格组 + 图片上传 + 底部提交栏',
    html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>立即预约</title>
<style>* { box-sizing: border-box; } body { margin: 0; }</style></head>
<body class="ui-page" data-ui-scene="app.form">
  <header class="ui-topbar" data-ui="app.nav-bar" data-ui-block="nav" style="padding:0 var(--ui-sp-4);"><button class="ui-btn ui-btn-ghost ui-btn-sm" type="button" aria-label="返回">‹</button><strong>立即预约</strong><span style="width:var(--persim-capsule-inset, 88px);"></span></header>
  <main data-ui-block="form" style="padding:var(--ui-sp-3);display:grid;gap:var(--ui-sp-3);">
    <section class="ui-card" style="padding:0;overflow:hidden;">
      <label data-ui="app.form-cell" style="display:flex;align-items:center;gap:var(--ui-sp-3);padding:var(--ui-sp-3) var(--ui-sp-4);border-bottom:1px solid var(--ui-border);"><span style="width:72px;">联系人</span><input class="ui-input" placeholder="请输入姓名" style="flex:1;border:0;" /></label>
      <label data-ui="app.form-cell" style="display:flex;align-items:center;gap:var(--ui-sp-3);padding:var(--ui-sp-3) var(--ui-sp-4);"><span style="width:72px;">手机号</span><input class="ui-input" placeholder="请输入手机号" style="flex:1;border:0;" /></label>
    </section>
    <section class="ui-card" data-ui="app.image-picker" style="display:grid;gap:var(--ui-sp-2);">
      <span style="font-size:var(--ui-fs-sm);font-weight:600;">现场照片（选填）</span>
      <button class="ui-btn" type="button" style="height:72px;border-style:dashed;">+ 添加图片</button>
    </section>
  </main>
  <footer data-ui="app.bottom-bar" data-ui-block="actions" style="position:sticky;bottom:0;background:var(--ui-card-bg);border-top:1px solid var(--ui-border);padding:var(--ui-sp-2) var(--ui-sp-4);display:flex;"><button class="ui-btn ui-btn-primary" type="button" style="flex:1;">提交预约</button></footer>
</body>
</html>`,
    css: '',
    requiredBlocks: [
      { block: 'nav', name: '导航栏' },
      { block: 'form', name: '表单区' },
      { block: 'actions', name: '底部提交栏' }
    ],
    allowedComponents: [],
    devNotes: '移动端新建/预约/提交类页面标杆'
  }
];

export function starterItems(family: UiLibraryFamily): { components: UiLibraryComponentDoc[]; scenes: UiLibrarySceneDoc[] } {
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return family === 'app'
    ? { components: clone(APP_COMPONENTS), scenes: clone(APP_SCENES) }
    : { components: clone(ADMIN_COMPONENTS), scenes: clone(ADMIN_SCENES) };
}
