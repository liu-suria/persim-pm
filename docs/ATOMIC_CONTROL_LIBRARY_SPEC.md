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
