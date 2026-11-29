# 工程地图与变更所有权

服务器源码快照为 `a76059d`。在其上验证的架构优化已纳入 `release/1.1.0`。运行 `node tools/architecture/check.mjs --graph` 可生成 JSON，列出三套产品源码中的每个 TS/TSX 模块，以及静态运行时、纯类型、字面量动态 import、相对模块 URL 依赖。混合导入记作运行时依赖。检查按声明扫描，非字面量、运行时事件、网络、CSS、数据库及工具脚本需结合下表阅读。执行 `npm run architecture:check` 会拒绝静态运行时环、跨工作区私有路径依赖及已治理领域模块反向依赖 HTTP 注册文件。

| 变更对象 | 权威来源与消费者 | 独立验收入口 |
| --- | --- | --- |
| 项目、需求、页面、工单及生命周期 | server/modules 下对应业务目录拥有写操作。SQLite 保存可编辑数据。工作台通过 HTTP、Agent 通过 MCP 提交操作 | server/tests 领域及跨项目隔离测试 |
| 状态和字典 | shared/statuses 提供内置键与映射，project-config 保存项目自定义覆盖。工作台与评审页面读取合成结果 | custom-statuses、cascade 测试 |
| 发布、预览、交付 | review 组装快照与清单，草稿由 drafts 管理，Worker 通过消息传入发布操作。正式访问绑定已激活快照，实时预览另有入口 | 快照历史、发布、回滚与 Worker 测试 |
| 身份与权限 | auth 管理工作台会话，project-config 管理成员，review 管理访客。请求上下文和 SQLite 授权共同决定项目范围，浏览器缓存按访问者隔离 | route-policy-coverage、登录及评审测试 |
| DB 和文件 | db/connection 拥有事务与提交后操作。schema、migrations 和 v1-extensions 处理历史结构，备份包含库及配套文件 | 历史数据库升级、恢复演练 |
| API 与错误 | Fastify 注册 HTTP 端点，shared 中沉淀共用契约。web/lib/api/client 拥有普通 JSON 请求及错误映射。文件、流和条件请求有独立响应语义 | HTTP 注入、错误与 ETag 测试 |
| 浏览器状态 | workbench-router 和评审 URL 状态拥有导航，编辑器拥有未保存输入。评审缓存依赖项目、身份、版本与 ETag；localStorage 另存视图偏好 | 前进后退、草稿保护、权限变化、304 |
| UI 与设计 | 通用控件、反馈和布局由 web/components 管理，shared 的令牌供生成的原型等复用。页面拥有局部交互状态与展示策略 | 浏览器工作流及 PR 视觉报告 |
| 配置 | config/env 解析进程变量和根 .env。CLI、服务启动及嵌入式工厂有不同默认值。PERSIM 与旧变量名受已有部署契约约束 | 配置优先级和启动检查 |
| 工单执行规则 | knowledge/product-methods 拥有内置方法正文，shared/task-rules 解析阶段，knowledge/task-rules 按项目和阶段读取启用规则及覆盖项，prompts/work-order-brief 与 MCP 共用它。团队边界归项目先问清单，系统验收由 work-orders 和 drafts 执行 | task-rules 服务端测试、flows 浏览器测试 |
| 工单交付范围 | shared/work-order-deliverables 提议交付物类型，work-orders/work-order-pipeline 持有确认范围和当前报告。work-order-commands 管理提交、验收与回执，网页和 MCP 共用提交约束。prompts/brief-versions 固定接单时的简报，提交回执保存交付方声明的版本 | standalone-work-order、research-delivery |
| 跨模型回放 | knowledge/method-replays 冻结工单输入和验收条件，prompts/brief-rule-sections 拥有简报中的可替换规则与检查，运行与人工评分随样例版本归档 | method-replays 服务端和浏览器测试 |
| 需求上线回看 | requirements/outcome-routes 持有每条需求的预期、观察日期、证据和决定。总览从已有版本绑定读取复盘摘要，迁移包按需求重映射回看记录。projects/time-zone 提供观察日历；outcome-follow-ups 关联回看版本与常规工单 | requirement-outcome 服务端和浏览器测试 |
| 自定义规则审查 | knowledge/rule-analysis 对照内置规则和受影响范围内的现行规则。knowledge/rule-review 保存草稿、分析和确认记录，负责将通过审查的正文写入规则库或项目覆盖。rule-case-evidence 核验真实工单的引文并沿用项目权限；工作台和 REST 共用同一条发布路径 | rule-analysis、rule-review 和 flows 中的规则审查用例 |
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
