# 界面模板库导入导出格式（formatVersion 1）

每个项目的每个端有一份界面模板库：**设计变量**（端配色，见下文"端配色契约"）+ **控件** + **场景页**。
库在工作台「项目配置 → 界面模板库」里管理，可以整库导入 / 导出为一个 JSON 文件。本文件描述这个 JSON 的格式，它是稳定接口：不兼容的改动会提升 `formatVersion`，工作台只接收它认识的版本。

## 1. 可用于预检的完整示例

```json
{
  "format": "suria-ui-library",
  "formatVersion": 1,
  "endpointKind": "desktop",
  "name": "运营后台界面库",
  "tokens": { "primary": "#2b3990", "radius": "4px", "fontSizes": { "md": "14px" }, "spacing": { "4": "16px" } },
  "baseCss": ".gm-shell { display: flex; }",
  "components": [{"code":"admin.filter-bar","name":"筛选栏","html":"<form data-ui=\"admin.filter-bar\"><button>筛选</button></form>"}],
  "scenes": [{"code":"admin.list","name":"列表页","html":"<main data-ui-scene=\"admin.list\"><section data-ui-block=\"filter\"><form data-ui=\"admin.filter-bar\"><button>筛选</button></form></section></main>","requiredBlocks":[{"block":"filter","name":"筛选区"}],"allowedComponents":["admin.filter-bar"]}],
  "version": 3,
  "exportedAt": "2026-11-26T10:00:00.000Z"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `format` | 是 | 固定 `"suria-ui-library"` |
| `formatVersion` | 是 | 固定 `1` |
| `endpointKind` | 否 | `desktop` / `mobile` / `miniprogram` / `h5` / `tablet`；与目标端不一致时只提醒不拦截 |
| `name` | 否 | 库名称 |
| `tokens` | 否 | 端配色（见第 4 节）。导入时**默认不生效**，勾选「用文件里的颜色更新本端配色」才写入端配置 |
| `baseCss` | 否 | 库级公共样式，注入所有原型页 |
| `baseJs` | 否 | 库运行脚本（图标、浮层 / 页签 / 选择等交互），按普通 `<script>` 注入所有原型页（不能用 import / export）；≤ 100KB。脚本里不得出现外部地址、`fetch` 等联网调用。它和原型页自己的脚本运行在同一个隔离沙箱里，读不到工作台和登录信息 |
| `rules` | 否 | 库规则（字符串数组，≤ 50 条），AI 生成时必须遵守 |
| `glossary` | 否 | 业务用语（JSON 对象，≤ 20KB），随目录一起给 AI |
| `components` | 否 | 控件数组 |
| `scenes` | 否 | 场景页数组 |
| `version` / `exportedAt` | 否 | 仅导出时带上，导入时忽略。平台版本号只由「发布」产生 |

## 2. 控件 `components[]`

```json
{
  "code": "admin.filter-bar",
  "name": "筛选栏",
  "category": "筛选",
  "purpose": "列表页顶部筛选；常用条件一行，低频条件收进更多条件",
  "html": "<form class=\"ui-filter-bar\" data-ui=\"admin.filter-bar\"><div data-ui-slot=\"fields\">…</div></form>",
  "css": ".gm-filter-tip { color: var(--ui-text-tertiary); }",
  "slots": [{ "name": "fields", "description": "常用条件，最多 4 个" }],
  "states": { "disabled": "…", "empty": "…", "error": "…", "loading": "…" },
  "devNotes": "对应前端 FilterBar 组件"
}
```

- `code`：库内唯一，小写字母开头、点分，如 `admin.filter-bar`、`app.order-card`。`missing` 是保留字。
- `html`：元素须含 `data-ui="<code>"`。AI 可替换的位置用 `data-ui-slot="<name>"` 标出，并在 `slots` 里声明。
- `states`：可选的 `disabled` / `empty` / `error` / `loading` 四种状态示例，每个是完整的一段 HTML；默认状态就是 `html`。
- `css`：该控件专属样式，随库注入原型页。

## 3. 场景页 `scenes[]`

```json
{
  "code": "admin.list",
  "name": "列表页",
  "category": "列表",
  "purpose": "页头 + 筛选栏 + 状态标签 + 数据表格 + 分页",
  "html": "<!doctype html><html><head>…</head><body class=\"ui-page\" data-ui-scene=\"admin.list\"><header data-ui-block=\"header\">…</header><form data-ui-block=\"filter\">筛选</form></body></html>",
  "css": "",
  "requiredBlocks": [{ "block": "header", "name": "页头" }, { "block": "filter", "name": "筛选区" }],
  "allowedComponents": ["admin.page-header", "admin.filter-bar"],
  "devNotes": ""
}
```

- 标杆页必须声明 `data-ui-scene="<code>"`（建议写在 `<body>` 上；`data-scene` 作为别名同样有效）。
- `requiredBlocks`：按这个场景做的页面必须有的区块，页面上用 `data-ui-block="<block>"` 标出；标杆页自己必须包含全部必有区块。
- `allowedComponents`：这个场景允许使用的控件编号，空数组表示库里的控件都能用；引用的编号必须在库里。

## 4. 端配色契约

库里出现的每一种颜色都必须来自端配色变量，端配色在「项目配置 → 项目规范 → 端样式」里可改，改完立刻作用到库预览和所有原型页。

- 基础色（★，用户设定）：`primary`、`navBg`（不设时 = 主色加深）、`headerBg`、`bg`、`cardBg`、`border`、`textPrimary`、`success`、`warning`、`danger`、`info`。
- 其余为派生色，按固定公式由基础色计算，也可在端配置里单独改（"已手改"，可"恢复自动"）。
- 文字色自动保证对比度：主色上文字、主文字、次文字、侧栏文字、侧栏选中文字 ≥ 4.5:1；辅助文字、侧栏分组标题 ≥ 3:1；禁用文字不检查。

| 变量 | tokens 键 | 类型 |
|---|---|---|
| `--ui-primary` / `--ui-primary-hover` / `--ui-primary-active` / `--ui-primary-soft` / `--ui-on-primary` | `primary` / `primaryHover` / `primaryActive` / `primarySoft` / `onPrimary` | 品牌 |
| `--ui-nav-bg` / `--ui-nav-text` / `--ui-nav-text-muted` / `--ui-nav-active` / `--ui-nav-on-active` / `--ui-header-bg` | `navBg` / `navText` / `navTextMuted` / `navActive` / `navOnActive` / `headerBg` | 导航 |
| `--ui-bg` / `--ui-card-bg` / `--ui-fill` / `--ui-border` / `--ui-border-strong` | `bg` / `cardBg` / `fill` / `border` / `borderStrong` | 中性 |
| `--ui-text` / `--ui-text-secondary` / `--ui-text-tertiary` / `--ui-text-disabled` | `textPrimary` / `textSecondary` / `textTertiary` / `textDisabled` | 文字 |
| `--ui-{success,warning,danger,info}` 及 `-soft` / `-line`，`--ui-danger-hover` | `success` / `successSoft` / `successLine` … `dangerHover` | 语义 |
| `--ui-mask` / `--ui-mask-light` / `--ui-shadow-pop` | `mask` / `maskLight` / `shadowPop` | 遮罩与阴影（rgba / 阴影写法） |
| `--ui-radius` / `--ui-radius-sm` / `--ui-control-h` / `--ui-control-h-sm` | `radius` / `radiusSm` / `controlHeight` / `controlHeightSm` | 尺寸（px/rem/em） |
| `--ui-ease-standard|spring|exit`、`--ui-dur-instant|fast|base|slow` | — | 动效（平台固定提供，与工作台同一套曲线与时长） |
| — | `tableDensity`（`compact`/`normal`/`comfortable`）→ `--ui-cell-pad`；`shadowStyle`（`none`/`subtle`/`elevated`）→ `--ui-shadow` | 规格 |
| `--ui-font` / `--ui-mono` | `fontFamily` / `fontMono` | 字体 |
| `--ui-fs-xs|sm|md|lg|xl|xxl` | `fontSizes.{xs…xxl}` | 字号阶梯 |
| `--ui-sp-1` … `--ui-sp-6` | `spacing.{1…6}` | 间距阶梯 |

导入 `tokens` 时，基础色直接采用；其中出现的派生色会被当作"已手改"。

## 5. 校验规则（导入、保存、发布时执行）

会拦截导入的错误：

- `format` / `formatVersion` 不认识；JSON 不是对象。
- 编号格式不对、编号重复、控件缺 `data-ui="<code>"`、场景页缺 `data-ui-scene="<code>"`、必有区块在标杆页里找不到、可用控件编号不在库里。
- **写死的颜色**：HTML（`style` 属性、`<style>`、`fill` / `stroke` / `color` 等属性）和 CSS 里，`var(--ui-*)` 以外的 `#hex`、`rgb()`、`hsl()`、颜色名。`currentColor`、`transparent`、`inherit` 允许。
- 引用了第 4 节以外的 `--ui-*` 变量，或在库样式里重新定义 `--ui-*` 变量。
- 安全：`<iframe>` / `<object>` / `<embed>`、外链脚本、外链样式表、`javascript:` 链接（`javascript:void(0)` 允许）；样式里出现 `<style>`、`@import`、外部 `url()`。
- 体积：单段 HTML ≤ 200KB、单段样式 ≤ 100KB、整个文件 ≤ 5MB、条目总数 ≤ 300。

只提醒不拦截：`endpointKind` 与目标端不一致、未识别的 tokens 键或状态名、`slots` 声明了但 HTML 里没有对应的 `data-ui-slot`、`data-ui` 不在最外层。

`baseCss` 里的 `:root { --ui-*: … }` 只当默认值（动效变量、`--ui-shadow`、`--ui-cell-pad` 由平台提供，直接忽略）：入库时会被移除，库不能覆盖端配色；勾选「用文件里的颜色更新本端配色」时，其中的**基础色**会写入端配置。

## 6. 端身份插槽

以下元素在原型渲染和库预览时由平台自动填充，库里写占位内容即可：

- `data-slot="endpoint.logo"`：端 Logo 图片；没有 Logo 时填主色方块 + 端名首字。
- `data-slot="endpoint.name"`：端名称。
- `data-slot="project.name"`：项目名称。

注意与 `data-ui-slot`（AI 可替换的位置）区分。

## 7. 导入与发布流程

1. 选择文件 → 平台先做预检，列出新增 / 修改 / 删除 / 不变的条目和所有问题。
2. 选择合并方式：**按编号合并**（默认，同编号覆盖、新编号新增、文件里没有的保留）或**整库替换**（文件里没有的删除）。
3. 确认后写入**草稿**。导入从不自动发布。正式导入必须带上预检返回的 `draftToken`；预检之后草稿若被别人改过，导入会被拒绝，需要重新预检。
4. 在管理页检查后点「发布」，生成新的版本号（v1、v2…，只增不减）。发布后 AI 生成原型和协作单才会使用新版本。
5. 任一已发布版本都可以导出，或「恢复到草稿」后重新发布。

## 7.1 库包（文件夹）导入

设计侧也可以直接维护一个库文件夹，在导入窗口选「选择库文件夹」，平台读取 `library.json` 清单并按选定的端转换成上面的标准格式，然后照常预检、导入草稿。一个库包可以服务多个端。

```json
{
  "project": "星河服务管家",
  "endpoints": { "ops": { "name": "运营平台", "css": "assets/admin.css" }, "user": { "name": "用户端", "css": "assets/mobile.css" } },
  "shared": { "motion": "assets/motion.css", "runtime": "assets/ui.js", "icons": "assets/icons.js" },
  "rules": ["每屏一个主按钮"],
  "glossary": { "称呼": { "师傅": "上门服务人员" } },
  "controls": [{ "id": "admin.button", "name": "按钮", "endpoint": "desktop", "usage": "主次按钮", "aliases": [], "source": "admin/controls.html#admin.button" }],
  "scenes": [{ "id": "admin.list", "title": "订单列表", "endpoint": "ops", "businessLine": "通用", "file": "admin/list.html", "controls": ["admin.button"], "missingControls": [] }]
}
```

转换规则：

- 端的 `css` 决定控件家族：含 `mobile` 为移动端控件，否则为后台控件；只导入该家族的控件（`controls[].endpoint` 为 `desktop` / `mobile`）和该端的场景（`scenes[].endpoint` 等于端的键）。
- 公共样式 = 端的 `css` + `shared.motion`；运行脚本 = `shared.icons` + `shared.runtime`。
- 控件示例：`source` 指向 HTML 时取 `data-ui="<id>"` 的元素；若是 `.doc-spec` 文档块，取 `.doc-spec-body` 的内容作为片段、`.doc-state` 说明转成注释、`.doc-rules` 作为开发对照、所在 `.doc-group` 作为分类。`source` 指向 CSS 或找不到时，到同家族的场景页里找第一个 `data-ui="<id>"` 的元素。
- 场景页 HTML 里指向库包内的 `<link>` / `<script src>` 会去掉（平台统一注入）。场景用到但清单没登记的控件，会从场景页提取并提醒补登记；`*.missing` 控件不导入（平台自带占位）。
- 场景的 `missingControls` 导入后进入「待补控件」。
- 每个场景、控件的编号在一个端内必须唯一（场景与控件之间也不能重名）。

接口：`POST …/ui-library/import-package`，`{ manifest, files: { 路径: 文本 }, packageEndpoint, mode, dryRun, applyTokens, draftToken }`，请求体 ≤ 8MB。

## 8. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/projects/:id/ui-libraries` | 各端库概况 |
| GET | `/api/projects/:id/endpoints/:epId/ui-library` | 库详情（草稿条目、版本、待补控件、预览样式） |
| POST | `…/ui-library` | 从起步包创建（`{ templateId? }`） |
| POST | `…/ui-library/import` | `{ document, mode: "merge"|"replace", dryRun: true }` 预检；再 `{ …, dryRun: false, draftToken }` 正式导入；`applyTokens: true` 才写端配色 |
| GET | `…/ui-library/export?version=draft|latest|N` | 导出 |
| POST | `…/ui-library/publish` | `{ note, expectedDraftToken }`：`expectedDraftToken` 取自库详情里的 `draftToken`（即你看过的那份草稿）；草稿此后被改过会返回 409，缺少时返回 400 |
| POST | `…/ui-library/versions/:version/restore` | 恢复到草稿（只改草稿，不发布） |
| PATCH | `…/ui-library` | 改库名、公共样式 |
| POST | `…/ui-library/items` | 新建 / 修改条目（`{ kind, item, previousCode? }`；新建时编号已存在会被拒绝） |
| GET | `/api/projects/:id/pages/:pageId/ui-library-status` | 页面生成时用的库版本、最新版本、已补齐的待补控件 |

删除带界面库的端会被拦下（409，`code: "HAS_UI_LIBRARY"`），确认后加 `?withUiLibrary=1` 才会连同界面库和全部历史版本一起删除。

删除端之前，工作台会先下载一份完整备份（草稿、全部已发布版本和待补记录，`GET …/ui-library/export?version=all`），拿到备份才删除。

## 9. AI 如何使用界面库

只读**最新已发布版本**；端没有已发布的库时，AI 仍按通用 `.ui-*` 组件规范生成。

工作台里的实时预览始终套用最新发布版的样式和运行脚本；评审站发布的快照冻结发布当时的版本，之后库再升级也不影响已发布的快照。

- MCP 工具 `get_ui_library`（`projectId`、`endpoint`）：不带 `codes` 返回目录与生成规则；带 `codes`（≤ 20 个编号）返回场景页 / 控件的 HTML。
- MCP 工具 `report_missing_ui_component`（`projectId`、`endpoint`、`purpose`，可选 `suggestedCode`、`suggestion`、`pageId`、`workOrderId`）：库里缺的控件写入「待补控件」，同端同编号的上报会合并。页面里用 `<div data-ui="missing" data-ui-purpose="用途"></div>` 占位。
- 协作单与工单上下文会附上各端库版本、目录，以及每页「用到的控件 + 生成时的库版本」。
- 发布新版本时，编号与待补项相同的控件会把待补项标为已补齐；生成时用旧版本的页面在工作台显示「可按界面库 vN 更新」。页面**不会被自动修改**，已确认或开发中的需求通过变更处理。

保存页面时的偏离检查（只提醒，不拦保存）：

| 代码 | 含义 |
|---|---|
| `UI_LIB_NO_SCENE` / `UI_LIB_UNKNOWN_SCENE` | 没声明场景页 / 场景页不在库里 |
| `UI_LIB_SCENE_BLOCK_MISSING` | 缺少场景要求的 `data-ui-block` |
| `UI_LIB_UNKNOWN_COMPONENT` / `UI_LIB_COMPONENT_NOT_ALLOWED` | `data-ui` 不在库里 / 不在场景可用控件里 |
| `UI_LIB_FOREIGN_CLASS` | 用了库外类名 |
| `UI_LIB_PRIVATE_STYLE` | 私写颜色、圆角、阴影或渐变（`<svg>`、`<canvas>` 内不检查） |
| `UI_LIB_KIT_OVERRIDE` | 页面里改写 `.ui-*` 类或 `--ui-*` 变量，或用了不存在的变量 |
| `UI_LIB_MISSING_PLACEHOLDER` | 页面里有待补控件占位（并提示是否已上报） |
