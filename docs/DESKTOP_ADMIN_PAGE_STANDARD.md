# PC 管理后台原型页面开发规范与标准工作流（ProTable v3.1）

> 本文档为 `persim-pm` 平台 PC 管理后台（运营平台 `OP-*` / 服务商后台 `SP-*`）的**唯一权威页面生成规范与验收工作流**。所有新建与改版页面必须从源码层面严格遵守，**严禁在运行期用补丁脚本修补页面结构或样式**。

---

## 一、目录与 7 模块共享资产架构（强制引用，严禁私建哈希旧样式）

每个桌面管理后台页面仅引用以下 7 个解耦共享模块（按加载顺序）。模块源文件统一维护在仓库 `apps/server/assets/desktop-admin/`，清单以 `@persim/shared` 的 `DESKTOP_ADMIN_SHARED_ASSETS` 为唯一来源；v2 项目新建 PC 管理后台端时自动发布到项目共享资源：

### 1.1 样式模块（3 个，全部位于 `@layer project.shared`）
1. `persim:shared/desktop/admin-tokens.css`：设计 Token（方案 B 焦糖琥珀棕 `#B45309`、暖炭石 `#44403C`、语义状态色、圆角、间距）。
2. `persim:shared/desktop/admin-layout.css`：全宽画布、9 类定宽筛选控件库、全局表单控件 `1px #D6D3D1` 边框基线、标准数据表与左对齐 `168px` 吸顶操作列。
3. `persim:shared/desktop/admin-components.css`：按钮权重分层、4 色语义操作链接、内容自适应三段式弹窗壳层、`dialog::backdrop`、双栏 303 项选择器。

### 1.2 脚本模块（4 个，全部 `defer`）
1. `persim:shared/desktop/admin-core.js`：`PersimAdmin.syncBodyView()`（随 `persim:view-enter` 同步）、`PersimAdmin.activeView()`、`PersimAdmin.navigate(viewKey)`（内部调用 `window.persim.nav('view:<viewKey>')`）、金额/手机号格式化、`showToast()`。
2. `persim:shared/desktop/admin-picker.js`：`PersimAdmin.mountRepairPicker(el, opts)`（显式挂载双栏检索选择器，零 `MutationObserver`）。
3. `persim:shared/desktop/admin-table.js`：统一查询/重置过滤、`toggleMoreFilters()`（无边框「更多条件 ▾ / 收起条件 ▴」）。
4. `persim:shared/desktop/admin-modal.js`：唯一三段式弹窗引擎 `PersimAdmin.renderModalShell({ title, body, footer, size })`。

> **红线禁令**：严禁引入任何历史哈希 CSS/JS、严禁使用 `data-persim-*` 单页补丁标签、严禁使用 `!important`、严禁 JS 动态注入 `<style>`、严禁在页面中保留「原型演示 / 静态演示 / 暂未实现」等非生产文案。

---

## 二、标准视图命名与路由参数契约

### 2.1 多视图键名与固定顺序（`<template data-view>`）
仅允许使用语义短键，严禁拼接页面编号或旧模块前缀，并严格按以下顺序排列（默认首开列表）：
1. `list`（列表页，默认视图）
2. `detail`（详情页）
3. `create`（新增页）
4. `edit`（编辑页）
5. `config` / `workspace`（配置或工作台子视图，按需）
6. `dialogs`（弹窗汇总与交互规范页）

### 2.2 跨视图与跨页跳转规范（纯 v2 唯一导航协议）
- **同页跨视图跳转**：`<a data-nav="view:detail">` / `<button type="button" data-nav="view:edit">`；JS 中统一调用 `window.persim.nav('view:detail')` 或 `PersimAdmin.navigate('detail')`。
- **跨页跳转**：`data-nav="page:<page_key>"`；返回上一页：`data-nav="back"`。
- **严禁**：`?entry=...` 查询串视图、`*.html` 链接、`location.href` 直接跳页、旧版 v1 `postMessage`；原型门禁会拒绝保存。
- **样例主键**：详情等视图里展示的主键使用明确实体编号（`orderNo`、`spuCode`、`skuCode`、`providerId`、`packageCode`），写在样例数据中，不经由 URL 传参。

---

## 三、9 类企业后台筛选控件定宽矩阵（直接复用，仅替换文案）

筛选容器统一声明 `<form class="persim-protable-filter" data-ctrl="filter-bar">`，所有控件统一高度 `36px`、`1px solid #D6D3D1` 边框、`8px` 圆角；**所有按钮必须显式声明 `type="button"`**（杜绝触发 CSP `form-action 'none'` 拦截）。

| `data-filter-type` | 控件类型 | 固化宽度 | 典型场景 |
|---|---|---|---|
| `select-sm` | 短枚举下拉单选 | `140px` | 状态、是否、开关、方向 |
| `date` | 单日期 / 月份 | `160px` | 账单月份、生效日期 |
| `select` | 常规下拉单选 | `180px` | 业务类型、渠道、服务商、类目 |
| `input-code` | 编号 / 单号 / 手机 | `200px` | 订单号、流水号、SKU/SPU 编码、手机号 |
| `number-range` | 金额 / 数值区间 | `220px` | 订单金额、结算价范围 |
| `input-keyword` | 关键词 / 名称搜索 | `240px` | 商品名称、服务商名称、客户姓名 |
| `cascader` | 级联选择 | `240px` | 省/市/区、类目/维修项 |
| `select-multi` | 多选标签下拉 | `240px` | 多状态、多技能标签 |
| `date-range` | 日期 / 时间区间 | `280px` | 下单时间、交易时间区间 |

- 首行最多展示 3~4 个高频条件，超出部分统一加 `.persim-extra-field` + `hidden` 属性，由紧随「查询 / 重置」右侧的无边框 `.sem-btn-more`（「更多条件 ▾ / 收起条件 ▴」）原地展开/收起。

---

## 四、数据表、操作列与按钮权重规范

### 4.1 按钮同色系权重矩阵（方案 B）
- **主创建 / 提交**（`.sem-btn-create`）：实心焦糖琥珀棕 `#B45309` 白字（主新增按钮收纳进表格工具栏右侧 `.persim-tb-bar > .persim-tb-right`，严禁孤立浮空占行）；
- **筛选查询**（`.sem-btn-query`）：暖炭石 `#44403C` 白字；
- **常规次级 / 重置 / 取消**（`.sem-btn-neutral`）：白底 `#D6D3D1` 框 `#44403C` 字；
- **数据工具**（`.sem-btn-tool`）：柔琥珀底 `#FFFBEB` + `#FCD34D` 框 + `#92400E` 字。

### 4.2 表格「操作」列硬规范
- **左对齐 + 紧凑定宽**：`text-align: left; width: 168px; min-width: 168px; white-space: nowrap;`，各行首操作（「详情 / 编辑」）纵向齐平，宽表右侧 `position: sticky; right: 0` 实底白背景吸顶；
- **单行不折行 + 4 色语义（源码直接声明，不靠脚本补色）**：
  - `.sem-link-primary`（`#B45309`）：详情、编辑、装修、预览、配置、派单、审核、设置佣金、调整分成
  - `.sem-link-success`（`#15803D`）：启用、上架、上线、恢复、通过、确认
  - `.sem-link-neutral`（`#57534E`）：停用、下架、下线、关闭、停止发放
  - `.sem-link-danger`（`#DC2626`）：删除、移出、驳回、申请退款、撤销
  - `.sem-link-disabled`（`#A8A29E` + `title` Tooltip + `ⓘ`）：不可操作态原因提示，**严禁在操作列塞入长段解释文案**。

---

## 五、统一内容自适应三段式弹窗规范

所有业务弹窗统一调用 `PersimAdmin.renderModalShell({ title, body, footer, size })`，外壳与内容宽度完全解耦：
- **三段固定结构**：顶部固定标题栏（`.persim-modal-hd`）+ 中间独立滚动内容区（`.persim-modal-bd`，`overflow-y: auto`）+ 底部永久吸底操作栏（`.persim-modal-ft`，普通表单右下对齐「取消 / 保存」，双栏选择器 `.pk-foot` 左右两端对齐）；
- **内容自适应宽度**：`width: fit-content; min-width: min(var(--modal-min-w), 92vw); max-width: min(var(--modal-max-w), 92vw)`，提供 3 组弹性上下界（确认 `sm: 420~520px`、表单 `md: 540~760px`、双栏选择器/表格 `lg: 760~1040px`），禁止写死单一僵硬像素宽度；
- **表单控件完整性**：弹窗内所有 `input / select / textarea` 统一继承 `1px solid #D6D3D1` 边框与 `14px` 纵向间距；涉及数百项类目/维修项多选时统一挂载 `PersimAdmin.mountRepairPicker`。

---

## 六、页面生成与上线前必过 5 步标准工作流

1. **源码生成**：严格按本文档第 1~5 节模板生成语义化 HTML/CSS/JS，禁止复制旧哈希样式或相对 `.html` 跳转。
2. **静态洁净门禁**：检查 `data-persim-* = 0`、`!important = 0`、历史红 `#cc1f1f/#c8161d = 0`、遗留 `.html` 跳转 `= 0`、非生产演示文案 `= 0`。
3. **全量交互 E2E 门禁**：真实驱动浏览器测试每一页的「查询 / 重置 / 更多条件」、**点击表格操作列每一个 `<button>` 与 `<a>`**、点击打开并关闭每一个业务弹窗，断言 `0 pageerror`、`0 console.error`、`0` 个 4xx/5xx 资源错误。
4. **全量控件样式门禁**：断言所有筛选控件命中 9 类定宽误差 `≤ 4px`、所有表单控件 `borderWidth >= 1px`、操作列左对齐且单行不折行。
5. **全景与弹窗截图目视核验**：生成列表全景图与全部弹窗实拍图，逐张目视确认零视觉瑕疵后方可交付上线。
