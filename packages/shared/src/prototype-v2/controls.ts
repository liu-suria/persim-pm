import { DESKTOP_ATOMIC_CONTROLS } from './controls-desktop.js';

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
  box-sizing: border-box;
  min-height: calc(44px + var(--persim-safe-top, 0px));
  height: calc(44px + var(--persim-safe-top, 0px));
  padding: var(--persim-safe-top, 0px) calc(12px + var(--persim-capsule-inset, 0px)) 0 12px;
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
  top: calc(var(--persim-safe-top, 0px) + 22px);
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
  transition: color 160ms var(--ease-out, ease);
}
[data-ctrl="tabs"] > [data-slot="item"]::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 24px;
  height: 2.5px;
  border-radius: 999px;
  background: var(--ui-primary, #c8161d);
  transform: translateX(-50%) scaleX(0);
  opacity: 0;
  transition: transform var(--spring-snap-duration, 229ms) var(--spring-snap, ease-out), opacity 140ms var(--ease-exit, ease-in);
}
[data-ctrl="tabs"] > [data-slot="item"]:is(.is-active, .active, .on, .selected, [aria-selected="true"]) {
  background: transparent;
  color: var(--ui-primary, #c8161d);
  font-weight: 600;
}
[data-ctrl="tabs"] > [data-slot="item"]:is(.is-active, .active, .on, .selected, [aria-selected="true"])::after {
  transform: translateX(-50%) scaleX(1);
  opacity: 1;
  transition: transform var(--spring-snap-duration, 229ms) var(--spring-snap, ease-out), opacity 160ms var(--ease-out, ease-out);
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
    summary: '统一圆角、留白与 7 种语义变体，彻底杜绝直角贴边与原生灰按钮。',
    variants: ['primary', 'query', 'secondary', 'outline', 'ghost', 'danger', 'danger-solid'],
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
  transition: scale 90ms var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1)), background-color 160ms var(--ease-out, ease), border-color 160ms var(--ease-out, ease), color 160ms var(--ease-out, ease);
}
[data-ctrl="button"]:not(:disabled):active {
  scale: 0.97;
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
[data-ctrl="button"][data-variant="query"] {
  background: var(--ui-query-bg, #44403c);
  border: 1px solid var(--ui-query-bg, #44403c);
  color: #ffffff;
}
[data-ctrl="button"][data-variant="query"]:hover {
  background: var(--ui-query-bg-hover, #292524);
  border-color: var(--ui-query-bg-hover, #292524);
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
[data-ctrl="button"][data-variant="danger-solid"] {
  background: var(--ui-danger, #dc2626);
  border-color: var(--ui-danger, #dc2626);
  color: #ffffff;
}
[data-ctrl="button"][data-variant="danger-solid"]:hover {
  background: var(--ui-danger-hover, #b91c1c);
  border-color: var(--ui-danger-hover, #b91c1c);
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
  transition: background-color var(--spring-snap-duration, 229ms) var(--ease-out, ease);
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
  box-shadow: 0 1px 3px rgba(28, 25, 23, 0.2);
  transition: transform var(--spring-snap-duration, 229ms) var(--spring-snap, ease-out);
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
[data-ctrl="card"] [data-slot="value"] { color: var(--ui-text, #1f2430); font-weight: 600; line-height: var(--lh-tight, 1.2); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
[data-ctrl="card"] [data-slot="value"][data-accent="brand"] { color: var(--ui-primary, #c8161d); }
[data-ctrl="card"] :is([data-slot="desc"], [data-slot="description"], [data-slot="subtitle"], [data-slot="notice"]) { color: var(--ui-text-secondary, #64748b); font-size: 13px; line-height: var(--lh-body, 1.6); }`,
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
  padding: 10px 16px calc(10px + var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
  padding: 6px 8px calc(6px + var(--persim-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
  ...DESKTOP_ATOMIC_CONTROLS,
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
