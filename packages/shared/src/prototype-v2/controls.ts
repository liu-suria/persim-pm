export type AtomicControlCategory = 'navigation' | 'action' | 'form' | 'display';

export const ATOMIC_CONTROL_IDS = [
  'navbar',
  'tabs',
  'search-bar',
  'button',
  'switch',
  'badge',
  'card',
  'chips',
  'foot-bar',
  'tabbar',
  'filter-bar',
  'data-table',
  'kpi-grid',
  'pagination',
  'page-header',
  'detail-kv-card',
  'form-section-footer',
  'modal-specimen',
] as const;

export type AtomicControlId = (typeof ATOMIC_CONTROL_IDS)[number];

export interface AtomicControlSpec {
  id: AtomicControlId;
  name: string;
  category: AtomicControlCategory;
  scope: 'mobile' | 'desktop' | 'all';
  summary: string;
  variants: readonly string[];
  slots: readonly string[];
  rules: readonly string[];
  htmlSnippet: string;
  css: string;
}

export const ATOMIC_CONTROLS: readonly AtomicControlSpec[] = [
  {
    id: 'navbar',
    name: '顶部导航栏',
    category: 'navigation',
    scope: 'mobile',
    summary: '44~48px 单行顶栏，标题严格水平居中 16px/600，自动避让小程序微信胶囊。',
    variants: ['default', 'with-back', 'with-action'],
    slots: ['back', 'title', 'action'],
    rules: [
      '固定单行高度 44~48px，严禁将搜索框塞入导航栏',
      '标题严格水平居中，统一 16px / font-weight: 600，最多 8 字',
      '小程序端自动预留 --persim-capsule-inset，APP/H5 严禁渲染微信胶囊',
    ],
    htmlSnippet: `<header data-ctrl="navbar">
  <button type="button" data-slot="back" data-nav="back" aria-label="返回">‹</button>
  <h1 data-slot="title">页面标题</h1>
  <span data-slot="action"></span>
</header>`,
    css: `[data-ctrl="navbar"] {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  height: 44px;
  padding: 0 calc(12px + var(--persim-capsule-inset, 0px)) 0 12px;
  background: var(--ui-header-bg, var(--ui-card-bg, #ffffff));
  border-bottom: 1px solid var(--ui-border, #eef0f3);
  flex: none;
}
[data-ctrl="navbar"] > [data-slot="back"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-text, #1f2430);
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}
[data-ctrl="navbar"] > [data-slot="title"] {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  margin: 0;
  max-width: calc(100% - 140px);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--ui-text, #1f2430);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}`,
  },
  {
    id: 'tabs',
    name: '下划线标签栏',
    category: 'navigation',
    scope: 'all',
    summary: '全端唯一标准 Tab 形态：白底通栏 + 透明背景 + 2.5px 品牌色圆角下划线。',
    variants: ['equal', 'scrollable'],
    slots: ['item'],
    rules: [
      '严禁同端混用实心色块胶囊 Tab 与下划线 Tab',
      '激活态严格使用端主色 var(--ui-primary) 与 600 字重',
      '横向滚动时自动隐藏滚动条，保持 44px 标准触控高度',
    ],
    htmlSnippet: `<nav data-ctrl="tabs" role="tablist">
  <button type="button" data-slot="item" class="is-active" aria-selected="true">全部</button>
  <button type="button" data-slot="item">待处理</button>
  <button type="button" data-slot="item">已完成</button>
</nav>`,
    css: `[data-ctrl="tabs"] {
  display: flex;
  align-items: stretch;
  gap: 0;
  width: 100%;
  height: 44px;
  min-height: 44px;
  padding: 0 8px;
  background: var(--ui-card-bg, #ffffff);
  border-bottom: 1px solid var(--ui-border, #eef0f3);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  flex: none;
}
[data-ctrl="tabs"] > [data-slot="item"] {
  position: relative;
  flex: 1 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  padding: 0 12px;
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ui-text-secondary, #64748b);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
[data-ctrl="tabs"] > [data-slot="item"]:is(.is-active, .active, .on, .selected, [aria-selected="true"]) {
  background: transparent;
  color: var(--ui-primary, #c8161d);
  font-weight: 600;
}
[data-ctrl="tabs"] > [data-slot="item"]:is(.is-active, .active, .on, .selected, [aria-selected="true"])::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
  width: 24px;
  height: 2.5px;
  border-radius: 999px;
  background: var(--ui-primary, #c8161d);
}`,
  },
  {
    id: 'search-bar',
    name: '独立搜索栏',
    category: 'form',
    scope: 'mobile',
    summary: '独立置于导航栏下方，36px 圆角输入框，绝不与微信胶囊冲突。',
    variants: ['default', 'with-action'],
    slots: ['input', 'action'],
    rules: [
      '必须独立放在 navbar 下方，禁止塞进导航栏右侧',
      '统一 36px 高度与浅灰底，聚焦时显示端主色边框',
    ],
    htmlSnippet: `<div data-ctrl="search-bar">
  <input data-slot="input" type="search" placeholder="搜索服务、商品或订单" />
  <button type="button" data-slot="action">搜索</button>
</div>`,
    css: `[data-ctrl="search-bar"] {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: var(--ui-card-bg, #ffffff);
  flex: none;
}
[data-ctrl="search-bar"] > [data-slot="input"] {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: 999px;
  background: var(--ui-bg, #f5f6f8);
  color: var(--ui-text, #1f2430);
  font-size: 13px;
  outline: none;
}
[data-ctrl="search-bar"] > [data-slot="input"]:focus {
  border-color: var(--ui-primary, #c8161d);
  background: var(--ui-card-bg, #ffffff);
}
[data-ctrl="search-bar"] > [data-slot="action"] {
  height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-primary, #c8161d);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}`,
  },
  {
    id: 'button',
    name: '标准按钮',
    category: 'action',
    scope: 'all',
    summary: '统一圆角、留白与 5 种语义变体，彻底杜绝直角贴边与原生灰按钮。',
    variants: ['primary', 'secondary', 'outline', 'ghost', 'danger'],
    slots: ['label'],
    rules: [
      '主按钮统一 10~12px 圆角与端主色 var(--ui-primary)，禁止直角贴边',
      '严禁出现未样式化的浏览器原生灰底 button',
      '提交/支付态点击后切入 loading 置灰态防连点',
    ],
    htmlSnippet: `<button type="button" data-ctrl="button" data-variant="primary">立即确认</button>`,
    css: `[data-ctrl="button"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 16px;
  border-radius: var(--ui-radius, 10px);
  border: 1px solid var(--ui-border, #e2e8f0);
  background: var(--ui-card-bg, #ffffff);
  color: var(--ui-text, #1f2430);
  font-size: 14px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}
[data-ctrl="button"][data-size="sm"] {
  min-height: 32px;
  padding: 0 12px;
  font-size: 12px;
  border-radius: 8px;
}
[data-ctrl="button"][data-block="true"] {
  width: 100%;
  min-height: 44px;
}
[data-ctrl="button"][data-variant="primary"] {
  background: var(--ui-primary, #c8161d);
  border-color: var(--ui-primary, #c8161d);
  color: var(--ui-on-primary, #ffffff);
}
[data-ctrl="button"][data-variant="secondary"] {
  background: var(--ui-primary-soft, #fff5f5);
  border-color: transparent;
  color: var(--ui-primary, #c8161d);
}
[data-ctrl="button"][data-variant="outline"] {
  background: var(--ui-card-bg, #ffffff);
  border-color: var(--ui-primary, #c8161d);
  color: var(--ui-primary, #c8161d);
}
[data-ctrl="button"][data-variant="danger"] {
  background: var(--ui-danger-soft, #fef2f2);
  border-color: var(--ui-danger, #dc2626);
  color: var(--ui-danger, #dc2626);
}
[data-ctrl="button"][data-variant="ghost"] {
  background: transparent;
  border-color: transparent;
  color: var(--ui-text-secondary, #64748b);
}`,
  },
  {
    id: 'switch',
    name: '开关控件',
    category: 'form',
    scope: 'all',
    summary: '内置白色圆形滑块（::after）与端主色开启轨，样式清理不会丢失滑块。',
    variants: ['default', 'pill-status'],
    slots: ['label', 'input'],
    rules: [
      '必须保留 ::after 白色圆形滑块与选中态 translateX(14px) 位移',
      '开启态轨道严格绑定 var(--ui-primary)，关闭态使用中性灰 #cbd5e1',
    ],
    htmlSnippet: `<label data-ctrl="switch" data-variant="pill-status">
  <span data-slot="label">接单中</span>
  <input data-slot="input" type="checkbox" checked />
</label>`,
    css: `[data-ctrl="switch"] {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text, #1f2430);
  cursor: pointer;
  user-select: none;
}
[data-ctrl="switch"][data-variant="pill-status"] {
  padding: 5px 10px 5px 12px;
  border-radius: 999px;
  background: var(--ui-primary-soft, #fff5f5);
  color: var(--ui-primary, #c8161d);
}
[data-ctrl="switch"] > input[type="checkbox"] {
  position: relative;
  appearance: none;
  -webkit-appearance: none;
  width: 34px;
  height: 20px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: #cbd5e1;
  cursor: pointer;
  flex: none;
  transition: background-color 0.18s ease;
}
[data-ctrl="switch"] > input[type="checkbox"]:checked {
  background: var(--ui-primary, #c8161d);
}
[data-ctrl="switch"] > input[type="checkbox"]::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
  transition: transform 0.18s ease;
}
[data-ctrl="switch"] > input[type="checkbox"]:checked::after {
  transform: translateX(14px);
}`,
  },
  {
    id: 'badge',
    name: '业务状态徽章',
    category: 'display',
    scope: 'all',
    summary: '统一胶囊状态标签（可购买 / 当前不支持 / 待服务 / 已完成），绑定语义色 Token。',
    variants: ['primary', 'success', 'warning', 'danger', 'neutral'],
    slots: ['label'],
    rules: [
      '重构页面时严禁丢失原有业务状态徽章与资格标签',
      '成功/可购买用 success，警告/待处理用 warning，不支持/驳回用 danger',
    ],
    htmlSnippet: `<span data-ctrl="badge" data-variant="success">可购买</span>`,
    css: `[data-ctrl="badge"] {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  background: var(--ui-fill, #f1f5f9);
  color: var(--ui-text-secondary, #475569);
}
[data-ctrl="badge"][data-variant="primary"] {
  background: var(--ui-primary-soft, #fff5f5);
  color: var(--ui-primary, #c8161d);
}
[data-ctrl="badge"][data-variant="success"] {
  background: var(--ui-success-soft, #ecfdf5);
  color: var(--ui-success, #16a34a);
}
[data-ctrl="badge"][data-variant="warning"] {
  background: var(--ui-warning-soft, #fff7ed);
  color: var(--ui-warning, #d97706);
}
[data-ctrl="badge"][data-variant="danger"] {
  background: var(--ui-danger-soft, #fef2f2);
  color: var(--ui-danger, #dc2626);
}`,
  },
  {
    id: 'card',
    name: '信息卡片与键值行',
    category: 'display',
    scope: 'all',
    summary: '12px 圆角白底卡片 + 左标签右数值对齐行，适用于收银台、订单与地址列表。',
    variants: ['default', 'kv-list'],
    slots: ['header', 'row', 'label', 'value'],
    rules: [
      '统一 12px 圆角、14~16px 内边距与浅分割线',
      '金额字段强制使用 tabular-nums 对齐与端主色强调',
    ],
    htmlSnippet: `<section data-ctrl="card">
  <div data-slot="row"><span data-slot="label">订单金额</span><strong data-slot="value">¥144.00</strong></div>
  <div data-slot="row"><span data-slot="label">应付金额</span><strong data-slot="value" data-accent="brand">¥144.00</strong></div>
</section>`,
    css: `[data-ctrl="card"] {
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #eef0f3);
  border-radius: var(--ui-radius, 12px);
  padding: 14px 16px;
}
[data-ctrl="card"] > [data-slot="row"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--ui-border, #f1f5f9);
  font-size: 14px;
}
[data-ctrl="card"] > [data-slot="row"]:first-child { padding-top: 2px; }
[data-ctrl="card"] > [data-slot="row"]:last-child { padding-bottom: 2px; border-bottom: 0; }
[data-ctrl="card"] [data-slot="label"] { color: var(--ui-text-secondary, #64748b); }
[data-ctrl="card"] [data-slot="value"] { color: var(--ui-text, #1f2430); font-weight: 600; font-variant-numeric: tabular-nums; }
[data-ctrl="card"] [data-slot="value"][data-accent="brand"] { color: var(--ui-primary, #c8161d); }`,
  },
  {
    id: 'chips',
    name: '选项标签组',
    category: 'form',
    scope: 'all',
    summary: '用于原因选择、时间段与筛选条件，选中态统一端主色描边 + 浅底。',
    variants: ['single', 'multi'],
    slots: ['item'],
    rules: [
      '自动换行流式布局，保持 8px 间距与 8px 圆角',
      '选中态统一使用端主色边框与 --ui-primary-soft 浅底',
    ],
    htmlSnippet: `<div data-ctrl="chips">
  <button type="button" data-slot="item" class="is-active">暂时不需要</button>
  <button type="button" data-slot="item">时间不合适</button>
  <button type="button" data-slot="item">其他原因</button>
</div>`,
    css: `[data-ctrl="chips"] {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[data-ctrl="chips"] > [data-slot="item"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--ui-border, #e2e8f0);
  background: var(--ui-bg, #f8fafc);
  color: var(--ui-text, #334155);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
[data-ctrl="chips"] > [data-slot="item"]:is(.is-active, .active, .selected, .on) {
  border-color: var(--ui-primary, #c8161d);
  background: var(--ui-primary-soft, #fff5f5);
  color: var(--ui-primary, #c8161d);
  font-weight: 600;
}`,
  },
  {
    id: 'foot-bar',
    name: '底部悬浮操作栏',
    category: 'action',
    scope: 'mobile',
    summary: '适配 iOS 底部安全区，支持单主按钮或「左侧合计金额 + 右侧主操作」对称布局。',
    variants: ['single-cta', 'price-cta'],
    slots: ['summary', 'cta'],
    rules: [
      '必须保留左右 14~16px 呼吸留白，严禁主按钮贴边',
      '适配 safe-area-inset-bottom，与底部 Home 条保持清晰间距',
    ],
    htmlSnippet: `<footer data-ctrl="foot-bar">
  <div data-slot="summary">合计 <strong data-accent="brand">¥30.00</strong></div>
  <button type="button" data-ctrl="button" data-variant="primary">提交订单</button>
</footer>`,
    css: `[data-ctrl="foot-bar"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
  background: var(--ui-card-bg, #ffffff);
  border-top: 1px solid var(--ui-border, #eef0f3);
  flex: none;
}
[data-ctrl="foot-bar"] > [data-slot="summary"] {
  font-size: 14px;
  color: var(--ui-text, #1f2430);
  font-variant-numeric: tabular-nums;
}
[data-ctrl="foot-bar"] > [data-slot="summary"] strong {
  color: var(--ui-primary, #c8161d);
  font-size: 17px;
  font-weight: 700;
}`,
  },
  {
    id: 'tabbar',
    name: '底部导航栏',
    category: 'navigation',
    scope: 'mobile',
    summary: '同端固定底部 Tab 栏，统一矢量图标与激活色，禁止各页手写导致图标/激活态错乱。',
    variants: ['3-tab', '4-tab'],
    slots: ['item'],
    rules: [
      '同端所有一级页共用同一套底部菜单顺序与图标风格',
      '当前页必须精确高亮对应 tab，激活色严格跟随 var(--ui-primary)',
    ],
    htmlSnippet: `<nav data-ctrl="tabbar">
  <button type="button" data-slot="item" class="is-active" aria-current="page" data-nav="page:<home-page-key>"><span>首页</span></button>
  <button type="button" data-slot="item" data-nav="page:<orders-page-key>"><span>订单</span></button>
  <button type="button" data-slot="item" data-nav="page:<profile-page-key>"><span>我的</span></button>
</nav>`,
    css: `[data-ctrl="tabbar"] {
  display: flex;
  align-items: center;
  justify-content: space-around;
  min-height: 54px;
  padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  background: var(--ui-card-bg, #ffffff);
  border-top: 1px solid var(--ui-border, #eef0f3);
  flex: none;
}
[data-ctrl="tabbar"] > [data-slot="item"] {
  flex: 1;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--ui-text-secondary, #64748b);
  font-size: 11px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
}
[data-ctrl="tabbar"] > [data-slot="item"]:is(.is-active, .active, .on, [aria-current="page"]) {
  color: var(--ui-primary, #c8161d);
  font-weight: 600;
}`,
  },
  {
    id: 'filter-bar',
    name: '后台筛选栏（9 类标准定宽控件 + 原地展开）',
    category: 'form',
    scope: 'desktop',
    summary: '管理后台标准筛选栏：内置 9 类标准筛选控件固化宽度（data-filter-type），首行放高频条件 + 查询/重置，超 4 项原地折叠至更多条件。',
    variants: ['default', 'expandable'],
    slots: ['row', 'more', 'field', 'actions'],
    rules: [
      '所有筛选控件统一高度 36px，严禁出现整行竖排撑满；直接声明 data-filter-type 复用标准宽度，仅替换文案即可：select-sm(140px) / date(160px) / select(180px) / input-code(200px) / number-range(220px) / input-keyword(240px) / cascader(240px) / select-multi(240px) / date-range(280px)',
      '查询按钮采用暖炭石 #44403C，重置采用线框次按钮，操作组紧跟最后一个可见条件之后，与主创建按钮（端主色 #B45309）区分权重',
      '超过 4 个条件时收起至 data-slot="more"（无边框「更多条件 ▾ / 收起条件 ▴」切换），禁止折成多行挤压表格首屏',
    ],
    htmlSnippet: `<section data-ctrl="filter-bar">
  <div data-slot="row">
    <label data-slot="field" data-filter-type="input-code"><span>订单号</span><input class="ui-input" placeholder="请输入订单号" /></label>
    <label data-slot="field" data-filter-type="input-keyword"><span>商品 / 关键词</span><input class="ui-input" placeholder="请输入商品名称或关键词" /></label>
    <label data-slot="field" data-filter-type="select"><span>业务类型</span><select class="ui-select"><option>全部</option><option>维修服务</option><option>服务商品</option></select></label>
    <label data-slot="field" data-filter-type="select-sm"><span>状态</span><select class="ui-select"><option>全部</option><option>启用</option><option>停用</option></select></label>
    <label data-slot="field" data-filter-type="date-range"><span>下单时间</span><div class="ui-range"><input type="date" /><span>~</span><input type="date" /></div></label>
    <div data-slot="actions">
      <button type="button" data-ctrl="button" data-variant="query" data-size="sm">查询</button>
      <button type="button" data-ctrl="button" data-size="sm">重置</button>
    </div>
  </div>
</section>`,
    css: `[data-ctrl="filter-bar"] {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e7e5e4);
  border-radius: var(--ui-radius, 8px);
}
[data-ctrl="filter-bar"] > [data-slot="row"],
[data-ctrl="filter-bar"] > [data-slot="more"] {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 16px;
}
[data-ctrl="filter-bar"] > [data-slot="more"] {
  padding-top: 10px;
  border-top: 1px dashed var(--ui-border, #e7e5e4);
}
[data-ctrl="filter-bar"] [data-slot="field"] {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 0 0 auto;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-secondary, #78716c);
}
[data-ctrl="filter-bar"] [data-slot="field"] :is(input, select) {
  width: 100%;
  height: 36px;
  box-sizing: border-box;
}
[data-ctrl="filter-bar"] [data-filter-type="select-sm"] { width: 140px; }
[data-ctrl="filter-bar"] [data-filter-type="date"] { width: 160px; }
[data-ctrl="filter-bar"] [data-filter-type="select"] { width: 180px; }
[data-ctrl="filter-bar"] [data-filter-type="input-code"] { width: 200px; }
[data-ctrl="filter-bar"] [data-filter-type="number-range"] { width: 220px; }
[data-ctrl="filter-bar"] [data-filter-type="input-keyword"],
[data-ctrl="filter-bar"] [data-filter-type="cascader"],
[data-ctrl="filter-bar"] [data-filter-type="select-multi"] { width: 240px; }
[data-ctrl="filter-bar"] [data-filter-type="date-range"] { width: 280px; }
[data-ctrl="filter-bar"] .ui-range {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
[data-ctrl="filter-bar"] [data-slot="actions"] {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  white-space: nowrap;
}`,
  },
  {
    id: 'data-table',
    name: '后台标准数据表',
    category: 'display',
    scope: 'desktop',
    summary: '白底圆角表格容器，支持浅灰表头、行悬停高亮、金额 tabular-nums 与语义徽章。',
    variants: ['default', 'compact'],
    slots: ['table'],
    rules: [
      '编号列使用等宽字体，金额/数量列右对齐并开启 tabular-nums 与 nowrap',
      '操作列内容统一左对齐（各行首操作纵向齐平）且强制紧凑定宽（width: 168px; min-width: 168px; white-space: nowrap），宽表吸顶右固定，禁止吸收多余表宽；不可操作态统一用置灰按钮 + ⓘ Tooltip，严禁塞长段解释文案',
    ],
    htmlSnippet: `<div data-ctrl="data-table">
  <table data-slot="table">
    <thead><tr><th>订单编号</th><th>服务项</th><th>金额</th><th>状态</th><th>操作</th></tr></thead>
    <tbody><tr><td>ORD-20261201</td><td>空调深度清洗</td><td>¥189.00</td><td><span data-ctrl="badge" data-variant="success">已完成</span></td><td><button type="button" data-ctrl="button" data-variant="ghost" data-size="sm">详情</button></td></tr></tbody>
  </table>
</div>`,
    css: `[data-ctrl="data-table"] {
  width: 100%;
  overflow-x: auto;
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: var(--ui-radius, 8px);
}
[data-ctrl="data-table"] > table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
[data-ctrl="data-table"] th {
  padding: var(--ui-cell-pad, 10px 12px);
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-text-secondary, #64748b);
  background: var(--ui-fill, #f8fafc);
  border-bottom: 1px solid var(--ui-border, #e5e7eb);
  white-space: nowrap;
}
[data-ctrl="data-table"] td {
  padding: var(--ui-cell-pad, 10px 12px);
  color: var(--ui-text, #1f2430);
  border-bottom: 1px solid var(--ui-border, #f1f5f9);
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
}
[data-ctrl="data-table"] tbody tr:last-child td { border-bottom: 0; }
[data-ctrl="data-table"] tbody tr:hover { background: var(--ui-primary-soft, #f8fafc); }`,
  },
  {
    id: 'kpi-grid',
    name: '后台指标卡网格',
    category: 'display',
    scope: 'desktop',
    summary: '自适应多列核心指标卡，统一标签、大号等宽数字与辅助趋势说明。',
    variants: ['3-col', '4-col'],
    slots: ['item', 'label', 'value', 'meta'],
    rules: [
      '同排指标卡保持等高与一致的字阶（标签 12px、数值 22px/700）',
      '重点异常/待办指标可使用 data-accent="brand" 强调',
    ],
    htmlSnippet: `<section data-ctrl="kpi-grid">
  <div data-slot="item"><span data-slot="label">今日订单</span><strong data-slot="value">128</strong><small data-slot="meta">较昨日 +12%</small></div>
  <div data-slot="item"><span data-slot="label">待派单</span><strong data-slot="value" data-accent="brand">9</strong><small data-slot="meta">需 30 分钟内处理</small></div>
</section>`,
    css: `[data-ctrl="kpi-grid"] {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}
[data-ctrl="kpi-grid"] > [data-slot="item"] {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: var(--ui-radius, 8px);
}
[data-ctrl="kpi-grid"] [data-slot="label"] { font-size: 12px; color: var(--ui-text-secondary, #64748b); }
[data-ctrl="kpi-grid"] [data-slot="value"] { font-size: 22px; font-weight: 700; color: var(--ui-text, #1f2430); font-variant-numeric: tabular-nums; }
[data-ctrl="kpi-grid"] [data-slot="value"][data-accent="brand"] { color: var(--ui-primary, #c8161d); }
[data-ctrl="kpi-grid"] [data-slot="meta"] { font-size: 11px; color: var(--ui-text-secondary, #94a3b8); }`,
  },
  {
    id: 'pagination',
    name: '后台分页栏',
    category: 'navigation',
    scope: 'desktop',
    summary: '表格底部标准分页栏：左侧总数统计，右侧页码按钮与当前页高亮。',
    variants: ['default'],
    slots: ['total', 'pages'],
    rules: [
      '当前页码高亮严格跟随 var(--ui-primary)',
      '与上方 data-table 保持 12px 间距与左右对齐',
    ],
    htmlSnippet: `<nav data-ctrl="pagination" aria-label="分页">
  <span data-slot="total">共 128 条记录</span>
  <div data-slot="pages"><button type="button">上一页</button><button type="button" class="is-active">1</button><button type="button">2</button><button type="button">下一页</button></div>
</nav>`,
    css: `[data-ctrl="pagination"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 12px;
  font-size: 12px;
  color: var(--ui-text-secondary, #64748b);
}
[data-ctrl="pagination"] > [data-slot="pages"] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
[data-ctrl="pagination"] > [data-slot="pages"] > button {
  min-width: 28px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ui-border, #e5e7eb);
  background: var(--ui-card-bg, #ffffff);
  color: var(--ui-text, #334155);
  font-size: 12px;
  cursor: pointer;
}
[data-ctrl="pagination"] > [data-slot="pages"] > button.is-active {
  background: var(--ui-primary, #c8161d);
  border-color: var(--ui-primary, #c8161d);
  color: var(--ui-on-primary, #ffffff);
  font-weight: 600;
}`,
  },
  {
    id: 'page-header',
    name: '后台页头与返回栏',
    category: 'navigation',
    scope: 'desktop',
    summary: '管理后台统一页头：详情/新增/编辑页左上角固定 ← 返回列表，右侧放单一主操作或操作组。',
    variants: ['list', 'subpage'],
    slots: ['back', 'title', 'status', 'actions'],
    rules: [
      '详情/新增/编辑页返回入口统一在左上角 ← 返回列表，严禁一页左上角一页右上角',
      '列表页右侧最多放 1 个实心主按钮，其余次级操作用白底线框按钮',
      '严禁在页头暴露内部原型编号（如 ADM-088-*）或仅供查看说明文案',
    ],
    htmlSnippet: `<header data-ctrl="page-header" data-variant="subpage">
  <div>
    <a data-slot="back" href="?entry=list">← 返回列表</a>
    <h1 data-slot="title">服务商详情 <span data-ctrl="badge" data-variant="success">合作中</span></h1>
  </div>
  <div data-slot="actions">
    <button type="button" data-ctrl="button" data-size="sm">编辑</button>
    <button type="button" data-ctrl="button" data-variant="primary" data-size="sm">提交审核</button>
  </div>
</header>`,
    css: `[data-ctrl="page-header"] {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
[data-ctrl="page-header"] [data-slot="back"] {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ui-primary, #ea6a00);
  text-decoration: none;
}
[data-ctrl="page-header"] [data-slot="title"] {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 20px;
  font-weight: 600;
  color: var(--ui-text, #1f2937);
}
[data-ctrl="page-header"] [data-slot="actions"] {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}`,
  },
  {
    id: 'detail-kv-card',
    name: '后台详情分组信息卡',
    category: 'display',
    scope: 'desktop',
    summary: '3~4 列等宽只读键值网格，用于订单详情、主体档案与结算明细，日期/金额严禁折行。',
    variants: ['3-col', '4-col'],
    slots: ['title', 'grid', 'item', 'label', 'value'],
    rules: [
      '固定 3~4 列整齐对齐，时间与金额字段开启 tabular-nums 与 keep-all 防折行',
      '字段顺序严格遵循业务需求与清洗前原始字段，严禁编造或删减核心字段',
    ],
    htmlSnippet: `<section data-ctrl="detail-kv-card">
  <h2 data-slot="title">基本信息</h2>
  <dl data-slot="grid">
    <div data-slot="item"><dt data-slot="label">订单编号</dt><dd data-slot="value">ORD20261201001</dd></div>
    <div data-slot="item"><dt data-slot="label">应付金额</dt><dd data-slot="value">¥220.00</dd></div>
    <div data-slot="item"><dt data-slot="label">创建时间</dt><dd data-slot="value">2026-12-01 10:30</dd></div>
  </dl>
</section>`,
    css: `[data-ctrl="detail-kv-card"] {
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: var(--ui-radius, 8px);
  padding: 18px 20px;
  margin-bottom: 16px;
}
[data-ctrl="detail-kv-card"] > [data-slot="title"] {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-text, #1f2937);
}
[data-ctrl="detail-kv-card"] > [data-slot="grid"] {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px 20px;
  margin: 0;
}
[data-ctrl="detail-kv-card"] [data-slot="label"] {
  font-size: 12px;
  color: var(--ui-text-secondary, #64748b);
  margin-bottom: 4px;
}
[data-ctrl="detail-kv-card"] [data-slot="value"] {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-text, #1f2937);
  font-variant-numeric: tabular-nums;
  word-break: keep-all;
}`,
  },
  {
    id: 'form-section-footer',
    name: '后台分组表单与吸底提交栏',
    category: 'form',
    scope: 'desktop',
    summary: '多字段全宽 3 列 / 少字段居中 960px 表单卡，底部吸底栏统一右对齐「取消在左、主提交在右」。',
    variants: ['wide', 'centered'],
    slots: ['section', 'footer'],
    rules: [
      '少于 6 个字段的表单使用 data-variant="centered"（max-width: 960px 居中），消除右侧大块留白',
      '底部操作栏强制实底白背景 + 顶阴影，右对齐且严格遵循「取消在左、主提交在右」',
      '必填项统一在标签右侧标注红色星号 *，严禁换行错位',
    ],
    htmlSnippet: `<form data-ctrl="form-section-footer" data-variant="centered">
  <section data-slot="section">
    <h3>基本配置</h3>
    <label>规则名称 *<input type="text" placeholder="请输入规则名称" /></label>
  </section>
  <footer data-slot="footer">
    <a data-ctrl="button" href="?entry=list">取消</a>
    <button type="submit" data-ctrl="button" data-variant="primary">保存并生效</button>
  </footer>
</form>`,
    css: `[data-ctrl="form-section-footer"][data-variant="centered"] {
  max-width: 960px;
  margin: 0 auto;
}
[data-ctrl="form-section-footer"] > [data-slot="section"] {
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: var(--ui-radius, 8px);
  padding: 20px 24px;
  margin-bottom: 16px;
}
[data-ctrl="form-section-footer"] > [data-slot="footer"] {
  position: sticky;
  bottom: 0;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 14px 24px;
  background: #ffffff;
  border-top: 1px solid var(--ui-border, #e5e7eb);
  box-shadow: 0 -2px 10px rgba(15, 23, 42, 0.06);
}`,
  },
  {
    id: 'modal-specimen',
    name: '后台标准业务弹窗容器',
    category: 'display',
    scope: 'desktop',
    summary: '统一弹窗头/体/底结构，弹窗汇总页采用 2 列 align-items:start 网格，高危确认用红底白字。',
    variants: ['default', 'danger'],
    slots: ['header', 'body', 'footer'],
    rules: [
      '弹窗底部统一右对齐「取消在左、确认/主操作在右」',
      '高危删除/停用/驳回确认按钮统一使用实心红底白字 #DC2626，确保高对比度',
      '弹窗汇总页严禁出现「仅供查看 / 不保存数据 / 便于开发核对」等原型元文案',
    ],
    htmlSnippet: `<section data-ctrl="modal-specimen">
  <header data-slot="header"><h3>确认停用</h3></header>
  <div data-slot="body"><p>停用后该配置将不再向客户端展示，确认继续吗？</p></div>
  <footer data-slot="footer">
    <button type="button" data-ctrl="button" data-size="sm">取消</button>
    <button type="button" data-ctrl="button" data-variant="danger" data-size="sm">确认停用</button>
  </footer>
</section>`,
    css: `[data-ctrl="modal-specimen"] {
  background: #ffffff;
  border: 1px solid var(--ui-border, #e5e7eb);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.1);
  overflow: hidden;
}
[data-ctrl="modal-specimen"] > [data-slot="header"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--ui-border, #f1f5f9);
}
[data-ctrl="modal-specimen"] > [data-slot="body"] {
  padding: 18px 20px;
  font-size: 14px;
  color: var(--ui-text, #1f2937);
}
[data-ctrl="modal-specimen"] > [data-slot="footer"] {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 20px;
  background: #f8fafc;
  border-top: 1px solid var(--ui-border, #f1f5f9);
}`,
  },
];

export const ATOMIC_CONTROL_BY_ID: ReadonlyMap<AtomicControlId, AtomicControlSpec> = new Map(
  ATOMIC_CONTROLS.map((ctrl) => [ctrl.id, ctrl])
);

export function isAtomicControlId(value: string): value is AtomicControlId {
  return ATOMIC_CONTROL_BY_ID.has(value as AtomicControlId);
}

/** Compiles all canonical atomic control CSS rules (safe to inject inside @layer persim.tokens). */
export function compileAtomicControlsCss(): string {
  return `/* Persim Canonical Endpoint Atomic Controls (data-ctrl) */\n${ATOMIC_CONTROLS.map((c) => c.css).join('\n\n')}`;
}
