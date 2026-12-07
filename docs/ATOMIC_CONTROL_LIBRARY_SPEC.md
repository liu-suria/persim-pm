# Persim 端级原子控件与配色固化规范（v2.1）

> **适用范围**：Persim 工作台所有项目、所有业务端（小程序 `miniprogram` / 移动端 `mobile` / 活动页 `h5` / 管理后台 `desktop`），以及所有通过 Product MCP 承接协作单的 AI Agent 与设计师。  
> **规则版本**：`ATOMIC_RULES_VERSION = 2.1.0`（与 [controls.ts](file:///Users/ss/Projects/persim-pm/packages/shared/src/prototype-v2/controls.ts)、[rules.ts](file:///Users/ss/Projects/persim-pm/packages/shared/src/prototype-v2/rules.ts)、[gate.ts](file:///Users/ss/Projects/persim-pm/apps/server/src/modules/prototype-v2/gate.ts) 单一真相源严格同步）。

---

## 1. 核心架构原则（为什么废除整页模板、全面转向端级控件库）

1. **端级配色唯一源（Endpoint Palette Lock）**：
   - 每个产品端在「产品端与视觉 → 视觉风格套件」锁定主色、语义色、圆角与字阶。
   - 平台渲染层（`prototype-v2/render.ts`）通过 `@layer persim.tokens` 自动向该端所有页面注入 `--ui-*` 与 `--p-*` 变量以及 10 类原子控件 CSS。
   - 页面 `<style>` **严禁**在 `:root` / `html` / `body` 上覆盖 `--ui-*`、`--p-*`、`--brand`、`--primary`（由 `P2_NO_ROOT_TOKEN_OVERRIDE` 硬拦截），也**严禁**写死与当前端主色冲突的历史版本色值（例如红版残留橙色链接）。
2. **同端控件同形（Control Uniformity）**：
   - 自由编排业务页面结构，但所有高频交互控件必须使用端级原子控件（`data-ctrl="..."` + `data-slot="..."`），杜绝同一套 App 内不同页面出现实心 Tab / 下划线 Tab 混用、顶栏字号忽大忽小、直角贴边按钮或原生灰按钮。
3. **外壳与内容彻底解耦（DeviceShell Contract）**：
   - 移动端（小程序 / APP / H5）页面**严禁**自绘假手机框、假状态栏（`9:41` / 灵动岛 / 电量）、底部 Home 条、假微信胶囊，也**严禁**残留旧壳层包装（`data-review-mobile`、`suria-viewport-root`、`page-toolbar-host`、`--mobile-preview-width`）。
   - 微信胶囊（`••• | ◎`）**仅在 `miniprogram` 端**由平台 `DeviceShell` 自动渲染；`mobile`（APP）与 `h5` 端绝不渲染小程序胶囊。
4. **重构与改版业务保真红线（Zero Field Loss）**：
   - 对存量页面做样式重构、代码解耦或视觉升级时，**严禁丢失原有业务字段、状态徽章（如 `可购买 / 当前不支持 / 未使用 / 待服务 / 已完成`）、价格金额、表单项与多视图**。
   - 多视图页 `<template data-view="...">` 必须与 `page_packages.default_view` 及 `page_views` 严格一致，防止空屏。

---

## 2. 端级锁定 Token 清单（自动注入，禁止页面覆盖）

| 用途 | 平台标准变量 (`--ui-*`) | 移动端语义别名 (`--p-*`) | 说明 |
|---|---|---|---|
| 主品牌色 | `var(--ui-primary)` | `var(--p-brand)` | 主按钮、Tab 激活下划线、开关开启轨、重点金额 |
| 主色浅底 | `var(--ui-primary-soft)` | `var(--p-brand-soft)` | 次强调按钮、选中芯片底、状态胶囊底 |
| 主色反白字 | `var(--ui-on-primary)` | `var(--p-brand-ink)` | 主按钮文字（自动保障对比度） |
| 页面画布底 | `var(--ui-bg)` | `var(--p-canvas)` | 浅灰页面背景 |
| 卡片表面底 | `var(--ui-card-bg)` | `var(--p-surface)` | 卡片、列表项、底栏白底 |
| 顶栏背景 | `var(--ui-header-bg)` | — | 顶部导航栏背景 |
| 主/次文字 | `var(--ui-text)` / `var(--ui-text-secondary)` | `var(--p-ink)` / `var(--p-sub)` | 正文与辅助信息 |
| 分割线/边框 | `var(--ui-border)` | `var(--p-line)` | 1px 细分割线 |
| 语义状态色 | `--ui-success` / `--ui-warning` / `--ui-danger` / `--ui-info` | — | 成功/可购买、待处理、失败/不支持、信息 |
| 小程序胶囊避让 | `var(--persim-capsule-inset)` | — | 仅小程序端自动注入，由 `data-ctrl="navbar"` 自动消费 |

---

## 3. 10 类标准原子控件契约（`data-ctrl`）

> 所有控件样式均由平台按端自动编译注入，**零 `!important`**，直接复制以下结构即可获得同端完全一致的视觉与交互效果。

| 控件 ID | 名称 | 必需插槽 (`data-slot`) | 变体 (`data-variant`) | 固化红线（来自实战返工总结） |
|---|---|---|---|---|
| `navbar` | 顶部导航栏 | `back` / `title` / `action` | `default` / `with-back` / `with-action` | 单行 `44~48px`；标题严格水平居中 `16px / 600`（严禁 `19~20px` 或左偏）；自动消费 `--persim-capsule-inset`；严禁塞入搜索框 |
| `tabs` | 下划线标签栏 | `item` | `equal` / `scrollable` | **全端唯一 Tab 形态**：白底通栏 + 透明背景 + `2.5px` 品牌色圆角下划线；严禁同端混用实心色块 Tab |
| `search-bar` | 独立搜索栏 | `input` / `action` | `default` / `with-action` | 独立置于 `navbar` 下方，严禁与小程序胶囊重叠 |
| `button` | 标准按钮 | `label` | `primary` / `secondary` / `outline` / `ghost` / `danger` | 统一圆角（`10~12px`）与左右留白；严禁直角贴边主按钮与原生浏览器灰按钮 |
| `switch` | 开关控件 | `label` / `input` | `default` / `pill-status` | 强制保留 `::after` 白色圆形滑块与 `translateX(14px)` 选中位移，样式裁剪严禁误删伪元素 |
| `badge` | 业务状态徽章 | `label` | `primary` / `success` / `warning` / `danger` / `neutral` | 业务状态/可购买资格标签严禁改版丢失，严禁与顶栏 `.status` 同名 |
| `card` | 信息卡片与键值行 | `header` / `row` / `label` / `value` | `default` / `kv-list` | `12px` 圆角；左右两端对齐；金额使用 `tabular-nums` 与 `data-accent="brand"` |
| `chips` | 选项标签组 | `item` | `single` / `multi` | 选中态统一端主色边框 + `--ui-primary-soft` 浅底 |
| `foot-bar` | 底部悬浮操作栏 | `summary` / `cta` | `single-cta` / `price-cta` | 适配 `safe-area-inset-bottom`，左右保留 `14~16px` 呼吸留白 |
| `tabbar` | 底部导航栏 | `item`（使用 `<button type="button">` 保障键盘可达） | `3-tab` / `4-tab` | 同端固定菜单顺序与矢量图标风格；当前页精确高亮对应项；`data-nav` 必须指向同端真实页码 |

### 3.1 桌面管理后台 8 类标准原子控件（`scope: desktop`）

| 控件 ID | 名称 | 必需插槽 (`data-slot`) | 固化红线（来自 44 页 / 129 视图清洗实战） |
|---|---|---|---|
| `filter-bar` | 后台筛选栏（9 类定宽控件） | `row` / `more` / `field` / `actions` | 统一高 `36px`，严禁整行竖排撑满；内置 9 类 `data-filter-type` 定宽控件：`select-sm(140px)` / `date(160px)` / `select(180px)` / `input-code(200px)` / `number-range(220px)` / `input-keyword(240px)` / `cascader(240px)` / `select-multi(240px)` / `date-range(280px)`；超 4 项收起至 `more` |
| `data-table` | 后台标准数据表 | `table` | 宽表外层 `overflow-x: auto`；右侧固定 `操作` 列实底白背景 + 左阴影防压字，**列内操作统一左对齐（各行首操作纵向齐平）+ 紧凑定宽（`width: 168px; min-width: 168px; white-space: nowrap`）不吸收多余表宽**；严禁操作列塞长段解释文案（不可操作态统一用置灰按钮 + `ⓘ` Tooltip）；金额与日期开启 `tabular-nums` + `nowrap` |
| `kpi-grid` | 后台指标卡网格 | `item` / `label` / `value` / `meta` | 自适应等宽网格，5 卡场景使用 5 列防孤卡；统一 `12px` 标签 + `22px/700` 等宽数值 |
| `pagination` | 后台分页栏 | `total` / `pages` | 左总数右页码，当前页码高亮严格跟随 `var(--ui-primary)` |
| `page-header` | 后台页头与返回栏 | `back` / `title` / `status` / `actions` | 详情/新增/编辑页统一左上角 `← 返回列表`；严禁暴露 `ADM-*` 内部原型编号 |
| `detail-kv-card` | 后台详情分组信息卡 | `title` / `grid` / `item` / `label` / `value` | 3~4 列对齐只读信息卡；日期与金额 `word-break: keep-all` 防折行 |
| `form-section-footer` | 后台分组表单与吸底提交栏 | `section` / `footer` | 少字段居中 `max-width: 960px`；底部吸底栏纯白实底不透字，严格右对齐「取消在左、主提交在右」 |
| `modal-specimen` | 后台标准业务弹窗容器 | `header` / `body` / `footer` | 弹窗汇总页采用 2 列 `align-items: start` 网格；高危确认统一红底白字 `#DC2626`；零原型元文案 |

### 3.2 管理后台业务与交互硬规范（全链路闭环）
1. **端级配色锁定**：运营平台 `admin` 与服务商后台 `partner` 统一锁定**方案 B 焦糖琥珀棕 `#B45309`**（悬浮 `#92400E`、柔底 `#FFFBEB`、浅框 `#FCD34D`）；所有页面唯一引用 `persim:shared/desktop/admin-ui-v2.css` 与 `persim:shared/desktop/admin-ui-v2.js`，严禁再挂历史哈希主题 CSS 或在 `<style data-page>` 覆盖主/危按钮颜色。
2. **列表去冗余大标题 + 子页紧凑页头**：列表页（`list`）不重复绘制顶部大号 `<h1>`，直接进入「筛选区卡片 → 数据表卡片」，释放首屏高度；子页（`detail` / `create` / `edit`）固定左上角 `← 返回列表` + 子页标题 + 状态徽标。
3. **按钮同色系权重矩阵（克制高级，查询与新增分离，严禁彩虹多色打架）**：
   - **主创建/提交（`+ 新增 / 新建 / 保存 / 提交 / 派单 / 确认`）**：实心端主色 `#B45309` 白字（悬浮 `#92400E`），全页唯一视觉主锚点；
   - **筛选查询（`查询 / 搜索 / 筛选`）**：暖炭石色 `#44403C` 白字（悬浮 `#292524`），与焦糖琥珀棕主创建按钮明确区隔主次；且「查询 / 重置」紧贴筛选区最后一个控件右侧，严禁远隔大片空白；
   - **数据工具（`导出 / 统计 / 试算 / 下载 / 批量 / 更多条件`）**：浅琥珀柔底描边（`#FFFBEB` 底 + `#FCD34D` 框 + `#92400E` 字），同色系降权重；
   - **常规次级（`重置 / 取消 / 关闭 / 编辑类目 / 保存草稿`）**：纯白底 + `#D6D3D1` 暖灰框 + `#44403C` 深灰字，绝不混入突兀的冷蓝色块或纯黑块；
   - **正向/资金入账（`收款 / 启用 / 通过 / 上架`）**：页内次级绿字描边或柔和绿 `#15803D`；
   - **高危/资金扣减（`删除 / 申请退款 / 驳回 / 停用`）**：页内次级用白底浅红框红字（`#FCA5A5` / `#DC2626`），弹窗最终确认用实心红 `#DC2626` 白字；
   - **表格行内文字操作**：`详情 / 编辑 / 查看` 统一深琥珀 `#92400E`、`停用 / 下架` 中性灰 `#64748B`、`启用 / 上架 / 收款` 柔和绿 `#15803D`、`删除 / 申请退款 / 驳回` 警示红 `#DC2626`。
4. **标准 5 类视图骨架、ProTable 收纳、双栏类目维修项选择器与「交互与字段规范」**：
   - `list`（筛选卡片→表格卡片，`+ 新增` 按钮直接收纳进表格工具栏右侧或分栏左侧标题栏，严禁在筛选栏上方单独浮空占行；表格操作列所有 `<a>` / `<button>` 统一中轴像素对齐且宽表固定右侧）；
   - `detail`（左上返回+状态横幅+像素对齐 `.rc-detail-meta`+KV 详情卡+子表）；
   - `create` / `edit`（左上返回+分组表单卡+右下吸底「取消+主提交」；凡涉及数百项规模的「维修类目 / 维修项」多选，**严禁**平铺复选框撑爆页面，统一采用固定高双栏检索树选择器：顶部实时检索 + 左类目树计数 + 右固定高可滚动网格 + 底部已选标签条）；
   - `dialogs`（业务弹窗汇总采用顶部对齐 2 列卡片：左 1:1 弹窗实体，右资深产品经理级「交互与字段规范」卡，全量覆盖所有表单项/复选框组/区域选择器/复合时段/只读详情字段与按钮规则，禁止任何「仅供查看 / 不保存数据 / 原型演示」说明文案，且严禁存在列表页无入口的孤立子视图）。
5. **共享缓存资产 + 零补丁红线**：所有桌面后台统一复用可缓存的 `persim:shared/desktop/admin-ui-v2.css` 与 `persim:shared/desktop/admin-ui-v2.js`（零 `data-persim-*` 单页临时补丁标签、一处更新全站生效）；每个列表页的示例数据必须覆盖全部核心筛选条件与状态枚举，并保证输入、筛选、查询、重置、弹窗 100% 可实时交互。
6. **跨视图路由契约**：页内跳转统一使用 `?entry=<view_key>&id=...`（禁止硬编码 `detail.html` / `list.html` 等相对路径）；多视图共享 JS 严禁使用 `location.pathname.endsWith(...)`，必须读取 `?entry=` 或监听 `persim:view-change`。

### 3.3 桌面管理后台标准字段、函数与命名规范（Desktop Naming & API Contract）

1. **统一标准运行时 API（`window.PersimAdmin`，由 `desktop/admin-ui-v2.js` 唯一提供）**：
   - `PersimAdmin.version`：当前规范版本（`2.0.0`）
   - `PersimAdmin.navigate(entry, params)`：统一同源跨视图跳转（自动基于当前页面路径生成 `?entry=<view_key>&...`，兼容 `<base>` 标签）
   - `PersimAdmin.syncBodyView()`：读取 URL `?entry=` 并同步至 `document.body.dataset.view`（作为首个共享 JS 加载，先于业务脚本执行）
   - `PersimAdmin.filterTable(formEl)`：统一列表筛选与重置执行器
   - `PersimAdmin.refreshSemantics()`：触发按钮语义归一化与弹窗屏旁标注对齐
   - `PersimAdmin.openModal(selector)` / `PersimAdmin.closeModal(selector)`：统一业务弹窗开关控制
   - `PersimAdmin.formatCurrency(value)`：统一金额格式化（`¥1,234.56` / `-¥12.00`）
   - `PersimAdmin.maskPhone(phone)`：统一手机号脱敏（`138 **** 8000`）
2. **标准业务字段命名（与移动端 / 后端单一字典对齐）**：
   - **主键与单号**：`id`、`orderNo`（订单号）、`serviceOrderNo`（服务单号）、`settlementNo`（结算单号）、`flowNo`（资金流水号）、`providerCode`（服务商编码）、`categoryCode`（类目编码）、`itemCode`（维修项编码）
   - **状态枚举**：`status`（`enabled` / `disabled` / `pending` / `processing` / `completed` / `cancelled` / `rejected`）、`auditStatus`、`payStatus`、`settleStatus`
   - **金额与排序**：`amountFen`（存储分）/ `amount`（展示元，保留 2 位小数）、`serviceFee`、`platformFee`、`netAmount`、`refundAmount`、`sortOrder`
   - **人员与时间**：`contactName`、`contactPhone`、`operatorName`、`createdAt`、`updatedAt`、`scheduledAt`、`completedAt`
3. **标准视图键（`view_key`）与命名顺序**：
   - 统一采用小写语义短键：`list`（列表）→ `detail`（详情）→ `create`（新增）→ `edit`（编辑）→ `config`（配置/子模块）→ `dialogs`（弹窗汇总）；严禁在 `view_key` 中拼装页面编号或旧模块前缀。
4. **标准语义 CSS 类名与零补丁约束**：
   - 按钮语义类：`.btn-primary`（新增/保存/提交）、`.btn-query`（查询/搜索）、`.btn-secondary` / `.btn-default`（重置/取消）、`.btn-positive`（收款/启用）、`.btn-danger`（删除/驳回/退款）
   - 结构容器类：`.filter-card`、`.table-card`、`.table-toolbar`、`.detail-kv-card`、`.modal-mask`、`.dialog-specimen-card`
   - 业务脚本标记：页内业务脚本统一使用 `<script data-page-app>`，严禁出现任何 `data-persim-*` 临时补丁 `<style>` / `<script>` 标签。

---

## 4. 协作单与 MCP 端到端调用链路

```mermaid
flowchart LR
  WO["1. 领取协作单\nget_work_order_relay / get_work_order_brief"] -->|"自动带回 workbenchStandards +\nendpointStyleKits + uiKitGuide + atomicControls"| DESIGN["2. 按端配色与控件库制作\nget_ui_library (按需取项目自定义控件)\nupdate_endpoint_theme (调端配色)"]
  DESIGN -->|"页面使用 data-ctrl + var(--ui-*)\n+ data-nav='page:xxx'"| SAVE["3. 保存页面\ncreate_or_update_page / save_page_draft"]
  SAVE -->|"自动触发 Atomic v2 Gate (20 条规则)\nP2_NO_IMPORTANT / P2_NO_LEGACY_WRAPPER /\nP2_NO_ROOT_TOKEN_OVERRIDE / P2_CAPSULE_INSET /\nP2_CTRL_CONTRACT / P2_NO_EMPTY_MEDIA"| VERIFY["4. 零报错自检与提交\nresolve_work_order_annotation -> submit_work_order"]
```

### 4.1 协作单 AI 执行清单（每次交付必跑）
1. **拉取上下文**：调用 `get_work_order_relay`（或 `get_project_specs`），直接读取：
   - `projectSpecs.workbenchStandards`（工作台级通用规范）
   - `projectSpecs.endpointStyleKits`（目标端锁定配色与 Token）
   - `atomicControls`（10 类标准原子控件契约与标准 HTML 片段）
   - `uiLibraries`（如本端已发布自定义控件库，再按需调用 `get_ui_library(codes=[...])`）
2. **编写与改版页面**：
   - 直接输出纯业务 HTML，不写假手机壳、不写 `!important`、不覆盖 `:root` 端 Token；
   - 顶栏、Tab、搜索栏、按钮、开关、底栏优先使用 `data-ctrl` 原子控件；
   - 改版存量页时逐项核对原页业务字段、徽章、金额与多视图，100% 保留不丢字段；
   - 跳转统一使用无版本号语义链接 `data-nav="page:<family-key>"` / `data-nav="view:<view-key>"`，且严格同端互联。
3. **保存与门禁自检**：
   - 调用 `save_page_draft` / `create_or_update_page` 后，检查返回报告中的所有 `P2_*` 与 `UI_LIB_*` 提示并清零；
   - 严禁残留「原型申请已保存」「测试专用」等脏文案或空白 `.cover`/`.thumb` 占位框。
4. **提交验收**：逐条核销批注（`resolve_work_order_annotation`），完成任务项后调用 `submit_work_order`。
