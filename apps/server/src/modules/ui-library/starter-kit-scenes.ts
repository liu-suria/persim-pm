/** Built-in starter scene definitions for admin and app UI libraries. */
import { desktopAdminAssetTags, type UiLibrarySceneDoc } from '@persim/shared';

export const ADMIN_SCENES: UiLibrarySceneDoc[] = [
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

export const APP_SCENES: UiLibrarySceneDoc[] = [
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
