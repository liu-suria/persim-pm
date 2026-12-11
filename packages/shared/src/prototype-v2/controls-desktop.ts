import type { AtomicControlSpec } from './controls.js';

/** PC admin (ProTable v3.1) atomic controls; spread into ATOMIC_CONTROLS after the shared/mobile set. */
export const DESKTOP_ATOMIC_CONTROLS: readonly AtomicControlSpec[] = [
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
  flex-direction: row;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 14px;
  padding: 14px 16px;
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e7e5e4);
  border-radius: var(--ui-radius, 8px);
}
[data-ctrl="filter-bar"]:has(> [data-slot="row"], > [data-slot="more"]) {
  flex-direction: column;
  align-items: stretch;
  flex-wrap: nowrap;
  gap: 10px;
}
[data-ctrl="filter-bar"] > [data-slot="row"],
[data-ctrl="filter-bar"] > [data-slot="more"] {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 16px;
}
@keyframes persim-filter-more-in {
  from {
    opacity: 0;
    translate: 0 -6px;
  }
  to {
    opacity: 1;
    translate: 0 0;
  }
}
[data-ctrl="filter-bar"] > [data-slot="more"] {
  padding-top: 10px;
  border-top: 1px dashed var(--ui-border, #e7e5e4);
  animation: persim-filter-more-in var(--spring-glide-duration, 320ms) var(--spring-glide, ease-out);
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
  border: 1px solid var(--ui-border, #e7e5e4);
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
  color: var(--ui-text-secondary, #78716c);
  background: var(--ui-fill, #fafaf9);
  border-bottom: 1px solid var(--ui-border, #e7e5e4);
  white-space: nowrap;
}
[data-ctrl="data-table"] td {
  padding: var(--ui-cell-pad, 10px 12px);
  color: var(--ui-text, #1f2430);
  border-bottom: 1px solid var(--ui-border, #e7e5e4);
  vertical-align: middle;
  font-variant-numeric: tabular-nums;
}
[data-ctrl="data-table"] tbody tr {
  transition: background-color 140ms var(--ease-out, ease);
}
[data-ctrl="data-table"] tbody tr:last-child td { border-bottom: 0; }
[data-ctrl="data-table"] tbody tr:hover { background: var(--ui-primary-soft, var(--ui-fill, #fafaf9)); }`,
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
  border: 1px solid var(--ui-border, #e7e5e4);
  border-radius: var(--ui-radius, 8px);
}
[data-ctrl="kpi-grid"] [data-slot="label"] { font-size: 12px; color: var(--ui-text-secondary, #78716c); }
[data-ctrl="kpi-grid"] [data-slot="value"] { font-size: 22px; font-weight: 700; line-height: var(--lh-tight, 1.2); letter-spacing: -0.02em; color: var(--ui-text, #1f2430); font-variant-numeric: tabular-nums; }
[data-ctrl="kpi-grid"] [data-slot="value"]:has(> :is(small, span, .unit)) { display: inline-flex; align-items: baseline; gap: 4px; }
[data-ctrl="kpi-grid"] [data-slot="value"][data-accent="brand"] { color: var(--ui-primary, #b45309); }
[data-ctrl="kpi-grid"] [data-slot="meta"] { font-size: 11px; line-height: 1.55; color: var(--ui-text-secondary, #78716c); }`,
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
  color: var(--ui-text-secondary, #78716c);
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
  border: 1px solid var(--ui-border, #e7e5e4);
  background: var(--ui-card-bg, #ffffff);
  color: var(--ui-text, #334155);
  font-size: 12px;
  cursor: pointer;
}
[data-ctrl="pagination"] > [data-slot="pages"] > button.is-active {
  background: var(--ui-primary, #b45309);
  border-color: var(--ui-primary, #b45309);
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
    <a data-slot="back" data-nav="view:list">← 返回列表</a>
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
  color: var(--ui-primary, #b45309);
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
  border: 1px solid var(--ui-border, #e7e5e4);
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
  color: var(--ui-text-secondary, #78716c);
  margin-bottom: 4px;
}
[data-ctrl="detail-kv-card"] [data-slot="value"] {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.55;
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
    <a data-ctrl="button" data-nav="view:list">取消</a>
    <button type="submit" data-ctrl="button" data-variant="primary">保存并生效</button>
  </footer>
</form>`,
    css: `[data-ctrl="form-section-footer"][data-variant="centered"] {
  max-width: 960px;
  margin: 0 auto;
}
[data-ctrl="form-section-footer"] > [data-slot="section"] {
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e7e5e4);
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
  background: var(--ui-card-bg, #ffffff);
  border-top: 1px solid var(--ui-border, #e7e5e4);
  box-shadow: var(--ui-shadow-pop, 0 -2px 10px rgba(28, 25, 23, 0.08));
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
      '高危删除/停用/驳回确认按钮统一使用 data-variant="danger-solid" 实心红底白字（var(--ui-danger) / #DC2626），确保高对比度',
      '弹窗汇总页严禁出现「仅供查看 / 不保存数据 / 便于开发核对」等原型元文案',
    ],
    htmlSnippet: `<section data-ctrl="modal-specimen">
  <header data-slot="header"><h3>确认停用</h3></header>
  <div data-slot="body"><p>停用后该配置将不再向客户端展示，确认继续吗？</p></div>
  <footer data-slot="footer">
    <button type="button" data-ctrl="button" data-size="sm">取消</button>
    <button type="button" data-ctrl="button" data-variant="danger-solid" data-size="sm">确认停用</button>
  </footer>
</section>`,
    css: `[data-ctrl="modal-specimen"] {
  background: var(--ui-card-bg, #ffffff);
  border: 1px solid var(--ui-border, #e7e5e4);
  border-radius: 10px;
  box-shadow: var(--ui-shadow-pop, 0 10px 28px rgba(28, 25, 23, 0.12));
  overflow: hidden;
}
[data-ctrl="modal-specimen"] > [data-slot="header"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--ui-border, #e7e5e4);
}
[data-ctrl="modal-specimen"] > [data-slot="body"] {
  padding: 18px 20px;
  font-size: 14px;
  line-height: var(--lh-body, 1.6);
  color: var(--ui-text, #1f2937);
}
[data-ctrl="modal-specimen"] > [data-slot="footer"] {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 20px;
  background: var(--ui-fill, #fafaf9);
  border-top: 1px solid var(--ui-border, #e7e5e4);
}`,
  },
];
