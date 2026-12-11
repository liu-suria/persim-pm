import type { DatabaseSync } from 'node:sqlite';
import { nowIso, sha256 } from '../../utils/ids.js';
import { desktopAdminAssetList, PROTABLE_CONTRACT_VERSION } from '@persim/shared';

export type WorkbenchStandardDimension =
  | 'language_fields'
  | 'interaction_rules'
  | 'visual_components'
  | 'workflow_ai';

export interface WorkbenchStandardRow {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: number;
  updated_by: string;
  updated_at: string;
}

export interface WorkbenchStandardItem {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export const DEFAULT_WORKBENCH_STANDARDS: Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
}> = [
  {
    dimension: 'language_fields',
    title: '业务语言与字段规范',
    summary: '全项目通用的字段格式、脱敏规则、金额精度与通用枚举口径。',
    markdown: `## 通用字段格式与脱敏
- **手机号**：11 位中国大陆手机号（首位 \`1\`，第二位 \`3-9\`）；展示脱敏为 \`188****7989\`；调起纯数字键盘。
- **短信验证码**：6 位纯数字，点击获取后 60 秒倒计时防连点，单手机号 1 分钟限发 1 次、24 小时限发 10 次。
- **常见文本字数约束**：联系人/昵称 \`2~20\` 字、详细地址 \`5~100\` 字、订单/完工备注 \`0~200\` 字、故障/售后/评价描述 \`0~300\` 字（必填类最低 \`10\` 字）、搜索关键词 \`1~30\` 字；超出自动截断并提示字数。
- **图片上传约束**：默认支持 JPG/PNG，单张 \`≤ 5MB\`，单次最多 \`6\` 张（反馈类 \`4\` 张），单张失败支持原地重试。
- **金额精度**：后端统一按「分」存储，前端展示统一保留两位小数（如 \`¥30.00\`）；除法计算默认只舍不入，特殊业务在单页说明。
- **日期与时间**：列表展示 \`YYYY-MM-DD HH:mm\`，当年内消息可简写为 \`MM-DD HH:mm\`；跨天倒计时统一以服务端时间为准。
- **编号规则**：页面编号遵循 \`端前缀-三位序号-版本号\`（如 \`C-001-v2\`），主流程编号遵循 \`F-端前缀-两位序号-版本号\`（如 \`F-C-01-v2\`），需求编号遵循项目前缀（如 \`GM-023\`）。

## 通用空态与占位
- 数值为空或暂无数据时，非金额字段展示 \`-\`，金额字段明确展示 \`¥0.00\` 或 \`暂无报价\`。

## PC 管理后台标准字段与函数命名
- **标准业务字段**：主键与单号统一 \`id\` / \`orderNo\` / \`serviceOrderNo\` / \`settlementNo\` / \`flowNo\` / \`providerCode\` / \`categoryCode\` / \`itemCode\`；状态枚举统一 \`status\`（\`enabled/disabled/pending/processing/completed/cancelled/rejected\`）/ \`auditStatus\` / \`payStatus\` / \`settleStatus\`；金额与排序统一 \`amountFen\` / \`amount\` / \`serviceFee\` / \`platformFee\` / \`netAmount\` / \`refundAmount\` / \`sortOrder\`；人员与时间统一 \`contactName\` / \`contactPhone\` / \`operatorName\` / \`createdAt\` / \`updatedAt\`。
- **全端统一业务编号规范（12 类）**：订单号 \`ORD + YYYYMMDD + 6位流水\`（17位）、履约工单 \`WO + YYYYMMDD + 5位\`（15位）、服务包 \`PKG + YYYYMMDD + 4位\`（15位）、券模板 \`CP + YYYYMMDD + 4位\`（14位）/ 核销码 \`CPN + 8位\`（11位）、商品 \`SPU\`（15位）/ \`SKU\`（17位）、对账单 \`DZ\`（14位）、结算单 \`JS\`（14位）、提现单 \`WD\`（14位）、师傅 \`TC\` / 推手 \`TP\` / 服务商 \`SP\`（8位）；**严禁使用已淘汰的 \`GM2026...\`、\`WX2026...\`、\`SPU-xxxx\`、\`SKU-xx\` 等历史旧格式**。
- **统一运行时与 7 模块解耦资产（\`window.PersimAdmin\`）**：所有 PC 管理后台统一引用 \`persim:shared/\` 下的 ${desktopAdminAssetList()}（ProTable ${PROTABLE_CONTRACT_VERSION}，已淘汰旧单体 \`admin-ui-v2.js\`），严禁各页重复手写或注入 \`data-persim-*\` 临时补丁脚本。`,
  },
  {
    dimension: 'interaction_rules',
    title: '交互与通用规则',
    summary: '所有端共用的 Toast 提示、防连点、二次确认弹窗、异常兜底与通知规范。',
    markdown: `## 反馈提示与防抖
- **轻提示（Toast）**：默认展示 **3 秒**自动消失，文案简明直接（不超过 18 字），不阻断用户操作。**严禁在原型默认画面中硬编码遮挡表单的静态 Toast/报错浮层**，所有提示文案统一沉淀至页面规格的 \`## 校验提示与文案\`。
- **防重复提交**：所有提交/支付/保存按钮点击后立即进入 \`loading\` 置灰态，接口返回前禁止重复触发。
- **下单防回退重复提交**：提交订单进入收银台/支付确认页时统一采用路由栈替换（\`redirectTo\`），返回跳过确认页。

## 4 节标准页面规格（\`specMd\`）
- 每个页面需在 \`specMd\` 中按需提供以下 4 节结构化规则（无对应项可省略，严禁套话）：\`## 字段约束与输入规则\`（\`字段名 | 必填/选填/规则 | 长度格式边界\`）、\`## 业务与交互规则\`（计算公式、联动与流转）、\`## 校验提示与文案\`（\`触发场景：精确文案\`）、\`## 状态与异常边界\`（空态、超区、过期、防连点、降级态）。

## 弹窗与异常兜底
- **高危操作二次确认**：删除、取消订单、退出登录必须弹出确认弹窗，主操作与取消按钮语义明确。
- **网络异常兜底**：接口超时或断网时留在本页，提示「网络开小差了，请稍后重试」并保留已填表单内容。
- **关联通知规范**：重要业务节点（下单成功、支付完成、状态变更）触发站内消息/模板消息时，必须明确**触发时机、渠道、正文模板与点击跳转目标页**。
- **UI 文案与内部规则严格隔离**：内部业务规则、覆盖绑定策略、历史快照保护、风控条件等**只写进 PRD 与页面 \`specMd\`**，严禁作为说明横幅或提示条塞进移动端/C 端界面；凡尚未敲定的周期/阈值（如结算周期），界面一律用中性表述，参数收口至 PRD「系统可配置参数表」。`,
  },
  {
    dimension: 'visual_components',
    title: '视觉与样式组件规范',
    summary: '移动端与管理端通用的布局、安全区、状态色语义与组件复用规范。',
    markdown: `## 色彩与状态语义
- **端级主品牌色固化**：由各端主题配置（\`endpoint_theme\`）唯一注入，用于主按钮、Tab 激活态、开关开启态与重点金额强调；同端同版本严禁新旧品牌色混用（如红版残留橙色链接或历史硬编码色值）。
- **语义状态色**：成功/可购买/已确认用绿色、待处理/警告用琥珀橙、失败/不支持/驳回/删除用玫红、已关闭/置灰用中性灰。

## 移动端顶栏、控件与布局规范（同端同形）
- **真机外壳契约**：移动端（APP / 小程序 / H5）原型页面**禁止**手写外层假手机框（如 \`.preview-stage\`、\`.device\`、\`.device-status\`、\`.phone\`、\`.screen-phone\`）、\`● ● ●\` 文本状态栏或旧壳层包装（\`data-review-mobile\`、\`suria-viewport-root\`、\`page-toolbar-host\`、\`--mobile-preview-width\`）；顶部 iOS 灵动岛状态栏、底部 Home 指示条由平台 \`DeviceShell\` 统一注入，微信胶囊（\`•●• | ◉\`）**仅在小程序端自动注入**，APP 与 H5 严禁渲染小程序胶囊。
- **顶栏单行居中对齐**：移动端导航栏固定单行高度（\`44~48px\`），页面标题严格水平居中且统一字号 \`16px / font-weight: 600\`（最多 8 字，严禁 \`19~20px\` 超大标题或左偏）；返回键、居中标题、小程序胶囊保持同一水平中轴；搜索栏必须独立置于导航栏下方，严禁塞入导航栏或与微信胶囊碰撞。
- **Tab 控件全局统一**：同端可切换 Tab 统一采用「白底通栏 + 透明背景 + 底部 \`2.5px\` 品牌色圆角下划线 + 选中态品牌色 600 字重」，严禁同端混用实心色块胶囊 Tab 与下划线 Tab。
- **按钮与开关规范**：主操作按钮统一圆角（\`10~12px\`）并保持左右 \`14~16px\` 留白，严禁直角贴边按钮及未样式化的浏览器原生灰按钮；开关控件（\`.switch\`）必须保留完整滑块伪元素（\`::after\` 白色圆形滑块与选中位移），样式清理严禁误删伪元素规则。
- **样式解耦与禁令**：严禁使用 \`!important\` 强行覆盖样式；严禁出现空白 \`.cover\` / \`.thumb\` 占位框或裂图（必须使用真实素材或清晰矢量图标）。
- **PC 管理后台多子视图编号与顺序规范**：多子视图页面的 \`<template data-view>\` **仅使用语义短键**（\`list\`、\`detail\`、\`create\`、\`edit\`、\`config\`、\`dialogs\`，禁止重复拼接页面编号或旧模块前缀），并严格按 **列表（\`list\`）→ 详情（\`detail\`）→ 新增（\`create\`）→ 编辑（\`edit\`）→ 配置/其他（\`config\`）→ 弹窗汇总（\`dialogs\`）** 排序，默认首开列表页。
- **PC 管理后台列表页精确 DOM/Class 契约与双视图硬红线（ProTable ${PROTABLE_CONTRACT_VERSION}）**：
  1. **必须双视图**：所有含弹窗的管理后台列表页**必须**声明 \`<div data-view-outlet="" data-active-view="list"></div>\` + \`<template data-view="list" data-title="列表">\` + \`<template data-view="dialogs" data-title="弹窗汇总" data-review-only="true">\`，并在 \`page_views\` 中注册 \`list\` 与 \`dialogs\`（\`mount_mode='template'\`），**严禁**退化为单视图 \`default\` 或在 \`list\` 视图内手写隐藏 \`<div class="ui-modal" hidden>\`（统一由 \`admin-modal.js\` 从 \`dialogs\` 视图拉取弹窗）。
  2. **精确类名契约（禁止混用旧 \`ui-filter-bar\` / \`ui-card\` / \`ui-pagehead\`）**：列表页**严禁保留顶部 \`<h1>\` 大标题与冗余面包屑**；筛选区必须使用 \`<form class="filter persim-protable-filter" data-ctrl="filter-bar">\` + \`<label class="field persim-filter-field" data-filter-type="input-keyword|select|select-sm|date|date-range"><span>标签</span><input/select></label>\`（Label 在输入框上方）+ \`<div class="persim-filter-actions">\`（\`sem-btn-query\` 查询 + \`sem-btn-neutral\` 重置）；列表工具栏使用 \`<div class="list-toolbar">\`（左 \`.list-count\` 共 X 条，右 \`.list-actions\`：\`sem-btn-tool\` 辅助按钮 + \`sem-btn-create\` 主按钮）；表格使用 \`<div class="table-scroll"><table>\`，状态使用圆点 \`<span class="status active|pending|failed|used">\`，右侧操作列使用 \`<td class="actions-col"><div class="row-actions"><button class="link sem-link-primary">\`（强制不透明底色，常态 \`#FFFFFF\` / 悬停 \`#FAF8F5\`、表头 \`#FAFAF9\`），底部必须附 \`<div class="pagination">\` 分页栏；弹窗汇总使用 \`.persim-dialog-spec-stack\`（左 1:1 \`<section class="modal dialog-card">\` + 右 \`.persim-dialog-spec-aside\` 交互与字段规范）。
  3. **单页单职责（克制页内 Tab）**：不同业务对象优先拆分为独立列表页，不硬塞无关联的多业务 Tab；同构主体（如推手/门店/渠道）合并为一张表并用筛选器切换。
- **PC 管理后台布局、筛选控件库、弹窗结构、按钮分层与模块化红线**：列表页筛选区采用 ProTable 4 列等宽网格或原子控件库 \`filter-bar\` **9 类标准定宽筛选控件**（统一高度 \`36px\`，严禁整行竖排撑满：短枚举下拉 \`select-sm: 140px\`、单日期 \`date: 160px\`、常规下拉 \`select: 180px\`、单号/编码 \`input-code: 200px\`、金额/数值区间 \`number-range: 220px\`、关键词/级联/多选 \`input-keyword / cascader / select-multi: 240px\`、日期区间 \`date-range: 280px\`；超 4 项自动折叠至无边框「更多条件 ▾ / 收起条件 ▴」，操作组紧跟最后一个可见条件之后）；表格「操作」列内容统一左对齐（确保各行首操作纵向齐平）/宽表吸顶右固定，**强制紧凑定宽（\`width: 168px; min-width: 168px; white-space: nowrap\`），禁止吸收表格剩余空白造成各页宽窄不一**，所有 \`<a>\` 与 \`<button>\` 严格同字号同基线且按语义着色，**严禁在操作列内塞入长段解释文案，不可操作态统一采用置灰禁用按钮 + \`ⓘ\` 悬浮 Tooltip 提示原因**；金额与日期单元格 \`white-space: nowrap; font-variant-numeric: tabular-nums\` 严禁断字换行；「查询」（暖炭石 \`#44403C\`）与「+ 新增 / 保存 / 提交」（端主色如 \`#B45309\`）明确区分色彩权重；**所有 PC 管理后台弹窗必须采用三段式固定结构（顶部标题栏固定 + 中间表单区 \`overflow-y: auto\` 独立滚动 + 底部操作栏 \`取消 / 保存\` 始终吸底固定可见，常规宽 \`min(640px, 92vw)\`、确认宽 \`min(460px, 92vw)\`，严禁按钮随长表单滚出视口）**；涉及数百项规模的维修类目/维修项多选统一采用显式挂载双栏检索选择器（\`PersimAdmin.mountRepairPicker\`）；弹窗汇总（\`dialogs\`）采用全宽自适应 2 列展示（左 1:1 弹窗实体 + 右「交互与字段规范」卡）；共享样式与脚本按职责模块化拆分为 ${desktopAdminAssetList()}，严禁残留任何 \`data-persim-*\` 单页临时补丁标签。
- **安全区适配**：底部悬浮操作栏必须适配 iOS 底部安全区（\`safe-area-inset-bottom\`）。
- **弹窗与抽屉**：信息选择类（地区、时间、优惠券、SKU）优先使用底部半屏抽屉；强确认类使用居中模态弹窗。
- **字数与折行**：列表标题最多 2 行超出省略（\`line-clamp-2\`）。
- **设计参考与端视觉宪法（按需调用）**：制作 C 端/H5 新交互可按需调用 \`search_design_references\` / \`get_design_reference\` 参考布局与动效节奏（严禁照搬外部裸色）；读取本端完整视觉规范可调用 \`get_endpoint_design_md(endpointId)\`。`,
  },
  {
    dimension: 'workflow_ai',
    title: '流程与 AI 守卫约束',
    summary: '页面跳转红线、版本改版标注要求及 AI 生成 PRD/原型的硬性守卫。',
    markdown: `## 页面跳转红线（纯 Atomic Prototype v2 唯一协议）
- **唯一声明式导航协议**：全端（小程序 / APP / H5 / 管理后台）所有页内与跨页跳转**唯一允许使用 \`data-nav="view:<view_key>"\`、\`data-nav="page:<page_key>"\`、\`data-nav="back"\` 或 \`window.persim.nav(...)\`**；**严禁编写 \`?entry=...\`、\`*.html\` 外链、\`location.href\` 直接跳页或旧版 v1 \`postMessage\`**。
- **严格同端跳转**：流程画板（\`requirement_flows\`，通过 \`list_requirement_flows\` / \`save_requirement_flow\` 维护）与页面图谱（\`page_links\`）**仅允许同端页面之间互联**，禁止跨端直接跳页（跨端数据流转请在接口契约或 PRD 说明）。
- **复用页原路返回**：地址管理、选择城市、选择时间等被多入口复用的子页，选完后必须配置 \`return_to_source\` 原路返回并回传参数。

## 存量复用与双端组织红线
- **移动端（App / 小程序 / H5）一屏一独立页 + 流程串联**：移动端全部以**独立单视图页面**为基本单位，**所有需要评审的业务屏（含表单页、绑定页、独立 Tab 页）必须拆成独立页面并在流程画板（\`requirement_flows\`）平铺串联**，严禁把独立业务屏藏在页内多视图里导致流程画板不可见；复用存量页时直接放进流程节点标 \`reused\`，严禁额外堆进 \`requirement_page_refs\` 造成侧边栏出现冗余「仅串联·无需开发」虚线列表。
- **管理后台（Desktop Admin）页内多视图 + 免流程连线**：后台列表页用顶部子视图（\`list / detail / dialogs\`）承载详情与弹窗汇总，无需维护流程连线。
- **存量页面复用优先（禁止重复造页）**：迭代已有业务能力时，优先复用存量页面（直接挂载到流程标 \`reused\`，或在已有页面基础上对齐 \`canonical_key\` 与 \`version_num\` 升级为 \`modified\`）；单个页面在同需求的流程集合中**只出现 1 次**，严禁跨流程重复摆放同一页面。
- **1~12 屏黄金宽度**：移动端主流程按业务生命周期排序，单条流程控制在 1~12 屏内；超过 15 屏的重履约链路必须按自然阶段拆分为独立流程（并与 C/M 双端镜像对齐）。
- **全流程版本继承与主流程编号绑定**：迭代已有主流程（\`v2 / v3\`）时完整继承上一版本的页面拓扑，未改动屏标 \`reused\`、改版屏标 \`modified\`、新增屏标 \`new\`；调用 \`save_requirement_flow\` 时必须传入 \`projectFlowId\` 或 \`projectFlowCode\`（如 \`F-M-01\`）绑定项目主流程（或沿用原主流程标题自动关联），确保流程卡片左上角正常展示流程编号与版本号，而非重复显示标题。

## 版本改版与 AI 生成要求
- **重构与改版业务保真红线**：对存量页面做样式重构或代码清洗时，**严禁丢失原有业务字段、状态徽章（如 \`可购买 / 当前不支持 / 订单状态\`）、金额明细、表单项与多视图**；多视图页的 \`<template data-view="...">\` 必须与 \`default_view\` 及 \`page_views\` 严格一致，防止空屏。
- **改版要点去重与真实性**：迭代版本（如 \`v2\`）在 \`changeNote\` 写清 1 句话核心改动（不要与 \`specMd\` 重复）；已上线迭代页严禁沿用旧版「占位页/功能筹备中」过期描述，原型 HTML 严禁残留「测试专用」「原型申请已保存」等测试脏文案。
- **严禁 Agent 修改需求或页面状态**：需求 \`status\` 与页面 \`review_status\` 仅允许人工在工作台或评审站按角色权限维护，Agent 不得擅自流转或覆写状态（MCP 服务端已强制屏蔽所有状态写入）。
- **交付前零抽样自检闭环（防返工铁律）**：严禁抽样审查或只查列表不查子页！保存或改版页面后必须逐页真实点击验证**列表页 + 全部子页（详情/新增/编辑/弹窗汇总）+ 全部交互按钮（查询/重置/更多条件/每个弹窗/每个 \`data-nav\` 跳转）**并目视核查截图（零水平溢出、零裂图/空白占位、零控制台报错）；**发现任意 1 页同类缺陷必须全端扫描一次性重构根治，严禁「说一页改一页」或打补丁留双套兼容**。
- **需求开工前置对齐（先基线与模型，后画界面）**：迭代已有模块前，先盘清前序需求页面并确认「原样复用 / 增量改版（保留原字段清单） / 必须新建」三态范围；画第一张原型前，先锁定核心领域对象正交属性、真实行业状态机（禁用错位术语如上门服务误写“核销”）、角色登录入口矩阵与边界 5 问（覆盖/生命周期/驳回冻结/风控/可配置参数）。
- **原型即上线真实效果与业务保真**：原型 UI 严禁出现「本次原型暂无操作记录」「原型申请已提交」「测试专用」「点击模拟扫码」等元文案/模拟假交互及无业务意义的「刷新」装饰按钮；重构前须留存基线并确保原有业务字段、枚举项、真实图片/Logo 100% 不丢失；列表单格最多 2 行信息（超出拆列，1 对多明细放详情子页），静态样例数据须覆盖全部筛选状态枚举，表单/模糊搜索/多图上传/更多条件均须真实可交互。
- **交付前六维闭环自检**：每次删页/改口径及定稿前，强制自检（1）\`data-nav\` 零死链（响应 \`P2_NAV_RESOLVABLE\` 告警）、（2）全端零旧术语/未定周期/UI 规则泄漏、（3）移动端零流程外散页与零多视图残留（响应 \`P2_MOBILE_SINGLE_VIEW\`）、（4）双端排版与折行对齐、（5）PRD 与当前页面/流程 100% 同步且零报错、（6）需求 \`endpointIds\` 覆盖全部涉及端。
- **条件分支结构化**：复杂按钮交互统一按「触发动作 → 场景条件 → 执行结果/具体文案」表达，不写空泛的“操作成功/校验失败/上下游跳转见左右流转卡片”模板废话。`,
  },
];

export const VALID_STANDARD_DIMENSIONS = new Set<WorkbenchStandardDimension>([
  'language_fields',
  'interaction_rules',
  'visual_components',
  'workflow_ai',
]);

export function initializeWorkbenchStandards(db: DatabaseSync): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM workbench_standards').get() as { cnt: number }
  ).cnt;
  if (existingCount === 0) {
    const ts = nowIso();
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO workbench_standards (dimension, title, summary, markdown, enabled, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 1, 'system', ?)
    `);
    for (const item of DEFAULT_WORKBENCH_STANDARDS) {
      stmt.run(item.dimension, item.title, item.summary, item.markdown, ts);
    }
  }
  upgradeShippedStandards(db);
}

/**
 * sha256 of every markdown text a release shipped for each dimension. A row still holding one of
 * them was never edited, so it follows the current default; an edited row is left alone. Add the
 * outgoing hash here whenever a default's markdown changes.
 */
export const SHIPPED_STANDARD_HASHES: Record<string, readonly string[]> = {
  language_fields: [
    '0cd6bacaeca47bf131d2b2f1db19cc3bd3c437d64b3c9424f65d2dc8c31021c6',
    '0888d75691f8732f5da23b3bc66e3e53eaebef820cfea0a9826c6eeff400242f',
    'ce2b2ac90da6a77a84f6b2a53356a29ad8a1785495eab9d11aaf6fd1c299e9ba'
  ],
  interaction_rules: [
    '9d63432d4bdaf83643a0d5768a66215423613732ca606a63c3fa9d32ebace628',
    'cfb5581b3f3c3ef9982ef991419844949547615a1d983da979fea8ff0095e316',
    '799418854fbf3ae00320e88d2e868077f754a5fda645d59bcfaa8e8efff00e5b'
  ],
  visual_components: [
    'f1da8365040689427d34349f57380b6fac8e03aae10bb3b23d67289fea753a9f',
    '06bb676629284fd2b59d60a5df82844db1d1597d7affae4c002254e65c499f1a',
    '92e4c4f2f4a272c6cf8dd46ae8d35bb76a51faffce3e78d23ee169f52833a7a0',
    '987308f378fc9a7c13864b2ec97a20e666e9ac4d3907646ec561b55caf911f49',
    'cc4250b0be9e2b4ca427beb6533466f4e256da12ce89116f17e8bd0b8d9c2f14',
    '66ce8013347dd06b6018f124385d4f98af27b2b655114d370457ce5774daba84',
    // Written to production on 2026-12-07 by an interim atomic-v2 release (still names entries.json).
    '1b743295dd83ec39109012e60d9728b19d3df138ea2cf5b8eb5ac039dd503e72',
    'd87d5b88650a90ba85246ce685a01b935ae3ec578da5236a0518af6c2d3981cc'
  ],
  workflow_ai: [
    '583f072b0ae75b3ee415ff4e2a2392f0c9aedc19a0f157dea9c2e47f3a90361e',
    '8fa018733ee546fa231cc3aedf12eaeadcc581ad26894e10ab9abdc9dfccf7fe',
    '670f0f01fe81e1a7fb05fae02ccb5a96623ff42d14c71872423c0b87b333f511',
    '59c3e62f6dc0179dead03cc89452f2d66ec4933376891be9e7fb880c0082f34a',
    '8828e9f1ec06e44cd0241bc6cbf9b4b3aae43a724be3e0b81ce72221e79fdfcc',
    'aac5e6b824a080a4f3f3f2bf5be890c30cdf41f1c55b5c9f4788b889783b7e85'
  ]
};

export function upgradeShippedStandards(db: DatabaseSync, shippedHashes: Record<string, readonly string[]> = SHIPPED_STANDARD_HASHES): void {
  const ts = nowIso();
  for (const item of DEFAULT_WORKBENCH_STANDARDS) {
    const row = db.prepare('SELECT markdown, updated_by FROM workbench_standards WHERE dimension = ?').get(item.dimension) as { markdown: string; updated_by: string } | undefined;
    // Any save through the settings page records its author, so a row last written by someone
    // else (even a title-only edit) keeps its wording.
    if (!row || row.updated_by !== 'system' || row.markdown === item.markdown) continue;
    if (!(shippedHashes[item.dimension] ?? []).includes(sha256(row.markdown))) continue;
    // Conditional on the text read above, so a concurrent edit is never overwritten.
    db.prepare(`UPDATE workbench_standards SET title = ?, summary = ?, markdown = ?, updated_by = 'system', updated_at = ?
      WHERE dimension = ? AND markdown = ? AND updated_by = 'system'`).run(item.title, item.summary, item.markdown, ts, item.dimension, row.markdown);
  }
}

export function listWorkbenchStandards(db: DatabaseSync): WorkbenchStandardItem[] {
  const order: Record<string, number> = {
    language_fields: 0,
    interaction_rules: 1,
    visual_components: 2,
    workflow_ai: 3,
  };
  const rows = db
    .prepare('SELECT * FROM workbench_standards')
    .all() as unknown as WorkbenchStandardRow[];
  rows.sort((a, b) => (order[a.dimension] ?? 99) - (order[b.dimension] ?? 99));
  return rows.map(r => ({
    dimension: r.dimension,
    title: r.title,
    summary: r.summary,
    markdown: r.markdown,
    enabled: Boolean(r.enabled),
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  }));
}

/**
 * v2.13.4: the workbench-wide standards an AI agent must follow, in the shape handed to agents
 * (work-order relay, get_project_specs, dev handoff). Disabled dimensions are left out; project-level
 * specs (glossary, dictionaries, special specs…) stay in `specs` and refine these defaults.
 */
export function workbenchStandardsForAgents(db: DatabaseSync, opts: { externalDev?: boolean } = {}): Array<{
  dimension: WorkbenchStandardDimension;
  title: string;
  markdown: string;
  updatedAt: string;
}> {
  try {
    return listWorkbenchStandards(db)
      .filter(s => s.enabled && s.markdown.trim())
      // External dev agents (dev handoff tokens) don't get the internal AI work-order process standard.
      .filter(s => !(opts.externalDev && s.dimension === 'workflow_ai'))
      .map(s => ({ dimension: s.dimension, title: s.title, markdown: s.markdown, updatedAt: s.updatedAt }));
  } catch {
    return [];
  }
}
