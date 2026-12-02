# 工程地图与变更所有权

本图以 `main@a54a3fb`（v1.2.9）为本轮基线。产品有四个源码入口：浏览器、Fastify 服务、灾备演练 CLI、共享包。用 `node tools/architecture/check.mjs --graph` 导出逐文件依赖图。每条边记录起点、终点与种类：同步运行时、类型、字面量动态导入或模块 URL。CI 用同步边检查初始化环，用生产入口检查模块可达性；纯类型文件也可以从类型引用到达。路由策略另有 445 条已注册方法/路径快照，含框架端点。`domainGraph` 列出服务端领域、聚合边的引用次数和目录级强连通分量（当前为零，分层见 ADR-019）；同目录内的不同文件可能分别提供、消费服务。动态网络、数据库、文件、Worker 消息和样式的依赖见下表。

```mermaid
flowchart LR
  UI["工作台 / 评审 SPA"] -->|HTTP 与 ETag| API["Fastify 领域路由"]
  AG["产品与研发 Agent"] -->|MCP / REST| GW["MCP / 研发网关"]
  API --> DOMAIN["领域命令与按身份投影"]
  GW --> DOMAIN
  DOMAIN --> DB["SQLite WAL"]
  DOMAIN --> AS["草稿文件 / 不可变页面包"]
  DOMAIN -->|事务内排队| Q["任务 / Webhook Outbox"]
  Q -->|租约、提交后执行| EXT["Worker / 外部服务"]
  DR["灾备演练 CLI"] --> BACK["数据库与附件恢复点"]
  BACK --> DB
  API -.-> SH["shared 契约与纯规则"]
  UI -.-> SH
  DOMAIN -.-> SH
```

| 变更对象 | 权威来源与消费者 | 独立验收入口 |
| --- | --- | --- |
| 项目、需求、页面、工单及生命周期 | server/modules 下对应业务目录拥有写操作。SQLite 保存可编辑数据。工作台通过 HTTP、Agent 通过 MCP 提交操作 | server/tests 领域及跨项目隔离测试 |
| 状态和字典 | shared/statuses 提供内置键与映射，project-config 保存项目自定义覆盖。工作台与评审页面读取合成结果 | custom-statuses、cascade 测试 |
| 发布、预览、交付 | review 组装快照与清单，草稿由 drafts 管理，Worker 通过消息传入发布操作。正式访问绑定已激活快照，实时预览另有入口 | 快照历史、发布、回滚与 Worker 测试 |
| 身份与权限 | auth 管理工作台账号、会话与项目范围，不依赖任何业务目录；isolation 安装请求鉴权钩子并消费会话与路由策略；project-config 管理成员账号与角色；review-access 校验评审站成员与访客会话、解析评审身份与研发令牌并提供快照只读存储；review 提供登录、改密、退出路由与 Cookie 钩子（`review/member-session-routes`、`session-lifecycle`）。项目引用一律经 `utils/primitives` 的 `resolveActiveProject`/`resolveAnyProject` 解析。请求上下文和 SQLite 授权共同决定项目范围，浏览器缓存按访问者隔离 | route-policy-coverage、登录及评审测试 |
| DB 和文件 | db/connection 拥有事务与提交后操作。schema、migrations 和 v1-extensions 处理历史结构，备份包含库及配套文件 | 历史数据库升级、恢复演练 |
| API 与错误 | Fastify 注册 HTTP 端点，shared 中沉淀共用契约。web/lib/api/client 拥有普通 JSON 请求及错误映射。文件、流和条件请求有独立响应语义 | HTTP 注入、错误与 ETag 测试 |
| 浏览器状态 | workbench-router 和评审 URL 状态拥有导航，编辑器拥有未保存输入。评审缓存依赖项目、身份、版本与 ETag；localStorage 另存视图偏好 | 前进后退、草稿保护、权限变化、304 |
| 页面关系网与菜单导出 | page-graph 生成项目草稿与发布快照的图及菜单。节点、边、巡检、菜单和响应在 shared/page-graph 定义，数据库行留在服务端。工作台的 usePageGraphView 管理当前请求、筛选条件和已显示版本。整项目导出使用该视图的快照 ID；手动连线编辑器持有当前节点的输入 | page-graph-view、graph-health、发布版本导出契约 |
| UI 与设计 | 通用控件、反馈和布局由 web/components 管理，shared 的令牌供生成的原型等复用。页面拥有局部交互状态与展示策略 | 浏览器工作流及 PR 视觉报告 |
| 配置 | config/env 解析进程变量和根 .env。CLI、服务启动及嵌入式工厂有不同默认值。PERSIM 与旧变量名受已有部署契约约束 | 配置优先级和启动检查 |
| 工单执行规则 | knowledge/product-methods 拥有内置方法正文，shared/task-rules 解析阶段，knowledge/task-rules 按项目和阶段读取启用规则及覆盖项，prompts/work-order-brief 与 MCP 共用它。团队边界归项目先问清单，系统验收由 work-orders 和 drafts 执行 | task-rules 服务端测试、flows 浏览器测试 |
| 工单交付范围 | shared/work-order-deliverables 提议交付物类型，work-orders/work-order-pipeline 持有确认范围和当前报告。work-order-commands 管理提交、验收与回执，网页和 MCP 共用提交约束。prompts/brief-versions 固定接单时的简报，提交回执保存交付方声明的版本 | standalone-work-order、research-delivery |
| 跨模型回放 | knowledge/method-replays 冻结工单输入和验收条件，prompts/brief-rule-sections 拥有简报中的可替换规则与检查，运行与人工评分随样例版本归档 | method-replays 服务端和浏览器测试 |
| 需求上线回看 | requirements/outcome-routes 持有每条需求的预期、观察日期、证据和决定。总览从已有版本绑定读取复盘摘要，迁移包按需求重映射回看记录。projects/time-zone 提供观察日历；outcome-follow-ups 关联回看版本与常规工单 | requirement-outcome 服务端和浏览器测试 |
| 自定义规则审查 | knowledge/rule-analysis 对照内置规则和受影响范围内的现行规则。knowledge/rule-review 保存草稿、分析和确认记录，负责将通过审查的正文写入规则库或项目覆盖。rule-case-evidence 核验真实工单的引文并沿用项目权限；工作台和 REST 共用同一条发布路径。规则确认响应提供已生效的记录；项目覆盖编辑器按项目与规则等候未完成的写入，再读取当前覆盖状态。未保存的覆盖正文归当前规则页会话所有，按规则和项目隔离 | rule-analysis、rule-review 和 flows 中的规则审查用例 |
| 步骤委派、执行和偏好 | work-orders/step-executions 管理委派、逐次认领、交接、归因与项目偏好。REST、MCP 及受委派的草稿写入经过同一命令和授权检查，shared/work-order-executions 定义契约 | step-executions、work-order-step-executions |
| 交付与决策证据 | work-orders/replay-receipts 保存提交和验收时点的历史依据，knowledge/method-replays 用回执生成案例。lifecycle/research-decisions 关联已验收研究与需求。dev-collab/content-scope 解析证据对应的需求 | work-order-receipt-replays、research-decisions |
| 实际上线批次 | versions/rollouts 拥有时间、覆盖范围、需求快照和凭据。版本登记与工单验收分别写入各自的事实。requirements/outcome-routes 保存观察轮次，todos 读取到期事项 | version-rollouts、research-decision-release、outcome-rounds |
| 项目资料与经确认的知识 | materials/library 管版本、出处、可见性与引用，materials/analysis 调用已授权的模型。搜索、MCP、工单签发及取件均按同一读取规则投影；shared/project-materials 定义前后端契约 | project-materials、materials-handoff、浏览器 project-materials.spec |
| 原话与来源 | intake 维护原文、来源、显式办理意图及受众，简报读取相关证据。历史目标及签发后的附录由同一来源记录投影 | project-intake |
| 澄清和执行指令 | work-orders/owner-decisions 拥有问题、提议、答复和跨工单引用。step-executions 根据实际委派、可见版本和步骤状态生成可执行指令。首页、工单、MCP 读取同一业务事实 | owner-decisions、live-step-instruction、collaboration-activity |
| 逐项验收与量化观察 | work-orders/criterion-review 按回执和原简报记录逐项依据与判断。requirements/outcome-measurements 将真实发布批次和观察样本固定到对应修订 | criterion-review、需求观察与批次测试 |
| 异步与可观测性 | jobs、review Worker、notifications 分别持有任务进度、队列与通知投递。审计持久化，运行日志缓冲与请求 ID 提供诊断 | 队列失败、审计、可见性与重试 |
| 本地工具与 CI | npm workspaces 按 shared、server、web 构建。Docker 使用编译产物。Playwright 登录与冒烟使用各自的端口和数据库。tools 包含发行、MCP 与 QA 工具 | npm ci、typecheck、test、build、Playwright |

改一个概念时先找拥有状态或规则的模块，再定位所有入口。涉及数据库事务、Cookie、Worker 消息、外部 JSON 或历史文件名时，先固定输入输出及失败路径。并行修改按领域认领，涉及公共契约的变更在任务池中标注上下游；单批负责迁移全部消费者。

协作进度由步骤委派、认领、答复及后续证据产生。work-orders/decision-progress 保存首条可核对进展，collaboration-timings 读取耗时与来源，handoff-changes 按同一接手链比较已签发材料。work-order-commands 的 acceptancePreview 为各验收入口提供本次定稿的体检及审查版本。

## 后端模块认领索引

下表覆盖 `apps/server/src/modules/` 的 36 个业务目录。路由的装配顺序看 `registry.ts`，表中分组用于确定写入所有者与验证边界。

| 目录 | 写入所有者、读取投影与跨域约束 |
| --- | --- |
| `auth`, `review-access`, `isolation`, `domain-provisioning`, `ops`, `favicon` | 工作台账号/会话与登录、评审站成员与访客身份及快照只读存储（review-access）、按主机和路由选择身份、正式站域名绑定、运维交换码及站点图标。域名绑定同时涉及代理配置与数据库，失败路径有回滚测试。 |
| `projects`, `project-config`, `endpoints`, `lifecycle` | 项目及其归档状态、成员、状态字典、端与调研决策。便携包通过项目边界导入导出。被归档项目的写保护同时覆盖扁平与嵌套路由。 |
| `intake`, `materials`, `knowledge`, `rule-evaluation`, `skills`, `prompts` | 原始诉求 → 有版本和来源的资料 → 经确认的知识与规则；简报由 work-orders/brief 签发，prompts 只管提示词模板，跨模型回放在 rule-evaluation。skills 提供来源导入和就绪度，规则生效权在 knowledge。 |
| `requirements`, `drafts`, `flows`, `page-graph`, `versions`, `manuals` | 需求、验收用例、工作稿、流程、导航关系、版本/上线批次、使用手册。drafts 区分可编辑槽、确认决策、冻结附件、历史投影；work-orders 与 review 消费已确认事实。 |
| `work-orders`, `work-order-model`, `annotations`, `todos`, `search` | 协作单拥有阶段、委派、答复、交件、签收、简报（work-orders/brief）与批注转工单；工单行模型、流水线读模型、读权限和状态机在 work-order-model；批注拥有选择与聚类；待办和搜索聚合已有领域状态并应用可见性。HTTP 与 MCP 共用工单行投影。work-order-model/order-access 拥有按 ID 读取、请求身份与可见交付物检查；work-order-commands 拥有写入和验收。项目范围和 MCP 入口各自保留检查顺序。 |
| `review`, `dev-collab`, `mcp` | 正式评审持有发布和访客授权；研发交接从发布版本按令牌可见性生成，REST、MCP 和同步脚本消费同一投影。HTML 规格包下载另有历史快照与下载授权契约。 |
| `templates`, `ui-library`, `workbench-standards`, `ai-governance`, `builtin-ai` | 模板和组件库拥有草稿/发布版本；工作台规范与 AI 检查拥有实际规则；模型配置、预算选择、出站尝试及用量记录由服务端运行。用户资料随调用上下文传入。 |
| `system`, `notifications`, `jobs`, `observability` | 运维配置、审计、备份恢复与外部 webhook；业务通知分发、异步任务进度、请求和运行日志。持久待投递记录与租约位于 SQLite，环形运行日志仅用于诊断。 |

## 争议边界与技术选择

| 同一动作的不同视图 | 同步改动位置与保留的差异 |
| --- | --- |
| React 中的临时状态、路由状态、服务端事实 | `web/lib/workbench-router` 与评审 URL 管导航；编辑组件拥有未保存输入；普通 JSON 请求由 `web/lib/api/client` 处理。二进制下载、ETag 304 和流的响应语义独立。 |
| 运行环境、项目配置、系统设置 | `config/env.ts` 按来源和历史别名解析启动参数；`project-config` 管项目覆盖；`utils/system-settings.ts` 管 SQLite 设置。运维动态读取的值保留调用时刻。 |
| JSON、文本模型响应与 webhook 投递 | 模型重试共用总截止时间；响应解析保留业务差异。Webhook 需持久化、租约与退避，两者失败策略在各自所有者内实现。用量记录、审计和排障日志分别有计费、追踪和运维用途。 |
| 页面包、整机灾备与滚动恢复点 | `drafts/milestone-packages` 持有里程碑不可变文件；`db/recovery-archive` 与 `restore-switch` 处理整机包和恢复切换；`db/rolling-backup-layout` 定义恢复点目录、命名及成对附件。 |
| 构建、检查和发布 | 根 npm workspaces 按 shared → server/web 编译；Node 24、SQLite、Fastify；浏览器使用 React/Vite/Tailwind；GitHub CI 顺序执行 release:check、架构、类型、全工作区测试、构建，另跑 Playwright。生产发布器与演练 CLI 保留各自环境入口。 |


## 核对重复实现

`node tools/architecture/check.mjs --duplicates` 列出跨文件相同函数体的文件、行号与符号。扫描三个工作区的生产 TS/TSX，包括嵌套回调。当前参数取至少五行、一百六十个源字符的块体，按去掉位置、排版及类型注解后的 AST 匹配。报告用于定位候选；是否合并还要核对闭包所用数据、权限、失败处理与接口。

本轮从七组候选追踪真实调用方。需求置顶和编码自然降序归 shared，桌面/移动项目选择器共用筛选，批注抽屉与 PRD 阅读器共用排序，评审页共用页面分组与状态菜单。剩余一组位于首页和需求详情的里程碑时间比较。首页取各实体最新条目，详情展示需求全部历史；复用两次日期减法无法封装任一项投影。另经领域审查合并了语法形状不同的实际重复，包括模型传输、工单行 SQL、定稿基准及备份布局。
