# Architecture Decision Records (ADRs)

## ADR-001: Zero Circular Import Dependencies as a CI-Enforced Invariant
- **Context**: 5 circular import SCCs (1 Web, 4 Server involving 14 files) accumulated when lower-level utilities (`target-scope.ts`, `visibility.ts`, `snapshot-rows.ts`, `brief-rule-sections.ts`, `lint-guards.ts`, `BrandTab.tsx`) imported TypeScript interfaces back from higher-level orchestrators/routes.
- **Decision**: Apply Interface Segregation (define narrow structural contracts like `IssueScopeTarget`, `AnnotationScopeTarget`, `BriefRuleSelection` in the consumer) and sink shared domain types (`Snapshot`, `Manifest`, `TriSiteBrandPageProps`, `DraftLintIssue`) to leaf/shared modules. Enforce **0 cyclic SCCs** via the shared AST graph in `tools/architecture/graph.mjs`, exercised by the CLI and server architecture tests.
- **Consequence**: The synchronous runtime module graph is a DAG across `packages/shared`, `apps/web`, and `apps/server`, enabling safe parallel Agent edits and predictable tree-shaking.

## ADR-002: Single Canonical Editor for Page Spec & Flow Rules
- **Context**: `MobilePageSpecPanel.tsx` (1,158 LOC) maintained 3 parallel inline editors alongside `PageSpecEditorDrawer.tsx`, while `FlowRulesSection.tsx` kept 850 LOC of retired UI.
- **Decision**: Converge all page spec/rule/notification editing onto `PageSpecEditorDrawer.tsx` and canonical `NOTIFICATION_CHANNEL_LABELS` in `@persim/shared`. Delete retired UI immediately instead of keeping parallel implementations.
- **Consequence**: -1,233 net LOC in Batch 1; edits to page spec schema or notification channels now require a single logical change.

## ADR-003: Pure Domain Algorithms Must Not Live Inside Modal/Drawer UI Components
- **Context**: `QuickJumpPalette.tsx`, `usePrototypeStageModel.ts`, and `MobileStoryboardView.tsx` imported `normalizePageEntries` from `HistoryVersionCompareModal.tsx` (959 LOC), coupling non-modal views to modal code and inflating the initial `ReviewSiteApp` chunk.
- **Decision**: Extract pure data/alignment helpers into framework-free `.ts` modules (e.g., `page-entry-alignment.ts`) and migrate callers directly to the canonical module.
- **Consequence**: Clear UI vs. pure-logic boundary and immediate bundle size win (-17.7 kB on `ReviewSiteApp`).

## ADR-004 · 生产入口决定模块是否在用

CLI 和测试共用 `tools/architecture/graph.mjs`。使用 TypeScript 擦除后的 JavaScript 区分运行时导入与纯类型依赖。同步初始化图检测强连通分量（含自环）；可达性从浏览器、服务、演练 CLI、共享包出发，识别字面量懒加载及 Worker URL。测试夹具覆盖相互引用但整体未接入的一组文件。新增运行入口时，同步登记入口并验证其真实启动方式。shared 同时分发给浏览器与服务端，禁止其直接依赖 React、Fastify 或 Node 内建模块（包括这些模块的类型）。

## ADR-005 · 草稿、里程碑与正式交接各有所有者

编辑槽持有当前/上一版和乐观锁。里程碑预览和写入共享决策函数，写入者持有事务，页面包在发布时冻结。历史缺失哈希仅从相应正文推算。研发 REST 和 MCP 读取同一份按授权过滤的已发布交接；HTML 规格包沿用其下载授权、历史版本和快照选择。删除任一决策所有者都会把版本或权限判定分散到调用方。

## ADR-006 · 分开传输协议、业务解析和持久化投递

模型 JSON 与文本请求通过同一执行器处理出站、JSON 格式协商、主备总时限、预算和用量，调用方分别解析所需结果。诊断区分响应体读取超时与无效 JSON；两者影响回退策略。Webhook 的跨重启投递由独立的 SQLite Outbox 与租约处理。

## ADR-007 · 快照缓存与 SQLite 中可见的内容一致

同一库 ID 与版本可出现在不同库中，整机恢复也可以替换同一连接看到的内容。UI 模板读取按连接复用最近一次解析，命中需当前可见的序列化内容一致。工单的页面用库摘要按页批量读取，只保留小投影以恢复输入顺序。排序大量 HTML 会让 SQLite 建立临时排序树。

## ADR-008 · 跨域调用服务接口，跨域注册由应用装配

跨领域引入 HTTP 注册文件的七条边包含两种职责。项目/收件和生命周期/验收实际注册顺序由 `modules/registry.ts` 保持。调用密码管理、端一致性、研发契约映射的其他业务模块直接引用其拥有者。模板域拥有端样式约束，组件库沿单一方向消费。CI 禁止重新引入这些反向依赖；同一领域的路由仍可组织自己的子路由。

## ADR-009 · 工单读取权限独立于状态变更

知识回放和真实案例举证需要按项目、需求与交付物过滤同一张工单。原先几个读取函数位于提交和验收模块，读取证据会同时加载写入、定稿及通知代码。通过 `work-orders/order-access` 提供统一行读取、请求访问范围及校验，普通扁平路由可一次取得已授权的行和访问范围。带项目标识的路由、竞稿负责人、MCP 令牌和列表分别保留自己的 404/403 顺序、过滤方式。验收另查 PRD 权限。AST 检查沿运行时依赖验证知识回放、规则举证、需求跟进及读取模块不会间接加载工单命令。

## ADR-010 · 页面关系网的下载和写入绑定各自的视图

读图失败后，仍可显示最近一次有权访问的图及其实际筛选条件。拒绝访问或项目变更后清除旧图。已发布菜单按浏览者看到的快照 ID 导出，版本变动后重新读取并由用户再次发起。手动连线写入项目草稿，仅在草稿视图中需要刷新。切到发布版后，已发起的草稿写入可以完成，发布快照下载独立完成。节点编辑器只在本次提交的输入仍相同时清理表单。

## ADR-011 · 页面编号分配与持久化归属

创建、克隆和画板升级在各自事务内为产品端分配页面编码。重新确认的版本推进由里程碑事务写入，失败随批次一起回滚。编号解析和查询复用 `utils/page-code.ts`，需求路由和草稿模块可以独立使用。历史数据没有 base_code 时沿用旧解析条件。

## ADR-012 · 按成环的领域依赖方向治理历史耦合

文件级同步初始化环继续全部禁止。领域目录则汇总不同文件的运行时调用，现有大型互依组中包含必要的业务读取。architecture:check 将位于同一个强连通分量内的实际方向与 `tools/architecture/domain-cycle-baseline.json` 比对。增加一个方向、让原来的单向边加入闭环，或合并原本独立的互依组时，新增成环方向均须复核。拆掉一个环时同步移除失效许可。新单向依赖可以正常增加；纯类型依赖不参与这项检查。批准新增方向前，应在架构决策中解释调用方、失败路径以及其他方案。

## ADR-013 · 一次性研发凭据与可列表元数据分开保存

同一项目内可以有多个同名令牌，成员可以合法读取其他人签发的元数据。列表与撤销共用后台持有的元数据契约。签发仅返回一次明文，工作台以项目、令牌 ID 和签发账户限制该回执的使用。列表核对使用公开的查看者 ID，旧版服务通过原身份接口读取当前账号。凭据不会写入浏览器持久存储或跨标签消息。跨设备撤销立即影响服务端，前台重新获焦或复制时刷新状态。

## ADR-014 · 写入回执绑定原操作，读取结果绑定当前权限

项目、工单和日志各自在所属事务中写入创建回执。浏览器沿用同一个请求标识核对未知结果。回执的所有者、有效载荷、业务对象与访问范围由领域确认；读不到回包时不把「结果未知」解释为需要再建一份。发布和成员送达各自确认，通知目标属于私有投递数据。权限检查先于重放。搜索和通知在收到明确的拒绝时清理已不能访问的数据，成功读取的空结果同样有业务含义。

## ADR-015 · 工单阶段、研发交接和知识检索各用同一份业务事实

完整简报与 MCP 接力先解析当前工单的规则阶段，再按阶段、显式专业分工和返工状态选择提示模板。系统将内置规则原文作为分析参考，用项目当前生效的正文判定重复。研发领取单个需求时复用已发布交接包的范围过滤，同时返回流程和原型依赖文件。

资料库与需求、协作单的引用选择器共用已确认知识检索。新界面以确认时间与稳定 ID 定位下一页，每次读取重新计算可见范围。旧客户端仍可按偏移量读取原顺序。来源被替换或其他协作者确认新知识时，正在浏览后续页的人仍能找到已有结论。

## ADR-016 · 可变内容按 ETag 重新验证，派生索引在恢复后重建

实时草稿、共享模块与评审页面资源可以在同一地址下被编辑或撤销授权。浏览器每次使用前都向服务端确认，未变化时返回 304，服务端在确认时重新执行授权。已发布快照内容固定，允许长缓存。页面全文搜索 `pages_fts` 由 `pages` 派生，恢复数据库时不复制虚拟表及其影子表，而是在同一事务内按恢复后的页面重建。

## ADR-017 · 进程内缓存、环境配置与浏览器 JSON 请求各有唯一实现

服务端六处模块级缓存原先各自维护最近使用顺序、淘汰和字节计数，其中一处在替换过期条目时重复扣减体积。`utils/bounded-cache.ts` 统一提供条目上限、总量上限、单项上限和按来源版本失效；架构测试拒绝新的模块级 `*cache* = new Map`。

环境变量的名称与历史别名只登记在 `config/env.ts` 的 `ENV_ALIASES`，按优先级读取，空值跳过。服务入口先由 `resolveRuntimeConfig` 解析并把结果写回各名称，因此生产行为不变；跳过该入口的脚本和测试若同时设置新旧两个名称且取值不同，以新名称为准。只有 `src/config` 可以访问 `process.env`；发给研发本地运行的同步脚本正文是唯一例外，它在研发自己的机器上读取令牌。

浏览器的普通 JSON 请求统一经 `requestJson`，由它附带凭据、解析响应并在 5xx 时带上请求编号。被多个视图共用的评审站接口集中在 `review-site/review-api.ts`，单处使用的接口在原地调用 `requestJson`，不再额外包一层转发。文件下载、原型 HTML 预取与探测、带 ETag 的评审数据保留各自的响应语义，在架构测试中逐项登记。

业务表的列举只有 `db/connection.listTables` 一处，只返回普通表；搜索索引等虚拟表及其影子表属于派生数据，恢复与演练都不复制、不要求。

## ADR-018 · auth 只拥有工作台身份，评审站身份归 review-access

工作台账号、会话和项目范围被二十个领域使用。评审站成员与访客的凭据校验、Cookie 钩子和登录/退出原先分散在 auth 与 project-config，使 auth 反向依赖 review 与 project-config，所有指向 auth 的方向都进入目录级循环。评审站身份的校验与快照读取现由 review-access 拥有，登录、改密、退出路由与 Cookie 钩子在 review（见 ADR-019）；钩子紧跟工作台会话生命周期安装，保持执行顺序，接口路径与路由策略不变。auth 因此只被依赖、不依赖业务目录。

项目引用（ID 或短名）只通过 `resolveActiveProject`（排除回收站）与 `resolveAnyProject` 解析，返回完整的行类型。响应需要项目信息时显式列出字段，避免解析结果的列变化扩大对外契约。

## ADR-019 · 服务端领域分层，目录之间不允许循环依赖

目录级循环曾有 20 个领域、102 个方向。成因是几个目录同时承担底层读取与上层编排：review 既有被十余个领域调用的身份与快照读取，又有聚合流程、图谱、需求、版本的评审站接口；work-orders 的行模型与读权限被资料、原话、需求、知识库回读；project-config 的状态服务实际写需求与页面；prompts 承载了工单简报。

按“只向下依赖”拆分：
- 底层：`auth`（工作台身份、项目与内容范围、角色组）、`project-config`（字典、状态定义、成员与角色权限、端配置）、`system`、`builtin-ai`（模型传输与配置）、`prompts`（模板库），以及 `utils` 与 `@persim/shared`。
- 访问与读模型：`review-access`（成员与访客会话、评审身份、目标范围、研发令牌、快照只读存储）、`work-order-model`（工单行、流水线读模型、读权限、状态机）、`isolation`、`notifications`。
- 业务实体：`requirements`（含评审状态写服务）、`drafts`（含页面文案）、`flows`、`page-graph`、`versions`、`knowledge`、`intake`、`materials`、`annotations`、`ai-governance`。
- 编排与入口：`work-orders`（命令、简报、批注转工单、治理状态）、`review`（评审站接口、发布流水线、原型运行时、站点上下文）、`dev-collab`、`projects`、`rule-evaluation`、`mcp` 等。

跨层需要反向通知时使用注册表注入的回调（状态改名同步通知规则），在同一事务内执行。`tools/architecture/domain-cycle-baseline.json` 为空，CI 拒绝任何新的目录级循环；新增依赖时按上面的层次选择方向，确需向上调用时先在此登记理由。

## ADR-020 · 回收站中的项目拒绝读写

负责人于 2026-12-02 确认：项目进入回收站后，项目级接口（批注、通知、研发协作、评审内容与数据、导出、版本、模板、域名、项目内回收站视图、MCP 工单与里程碑工具、成员登录等）一律按不存在处理（404），恢复后重新可用。例外：项目的删除、恢复与彻底删除；评审站退出（吊销凭据必须始终可执行）；路由路径、请求鉴权与 MCP 工具范围这三处授权映射，它们必须仍能找到项目，才能执行该项目的权限检查而不是跳过。新接口默认使用 `resolveActiveProject`，需要接受回收站项目时在此登记理由。

## ADR-021 · 主流程版本号一次分配、永不改号

同一主流程下各需求流程的版本号保存在 `requirement_flows.version_no`，由 `db/flow-version-numbers.ts` 统一维护：需求流程加入主流程时由数据库触发器分配“该主流程已用最大号 + 1”，此后不再变化，路由、MCP 与项目迁移包等所有写入路径都无需各自编号。升级前已有的流程按需求编号自然排序一次性回填，与升级前显示的版本号一致。调整排序、移入或恢复回收站、补绑编号更小的需求、彻底删除旧版本都不会改动其他版本的号（彻底删除会留下空号）。项目迁移包携带版本号，复制出的项目保持原编号。`flows/service.ts` 的 `flowVersionIndex` 只读取存储的编号；继承步骤时取最新的未删除版本（`latestFlowVersionId`）。评审读者只看到自己可打开的版本数。内置提示词与工作台规范仅在仍为出厂原文且未经人工保存时随版本升级，写回以读取到的原文为条件，避免覆盖并发修改。

## ADR-022 · 建库语句按领域、升级步骤按时段分文件；已记录的步骤不再执行

新建库的建表语句按领域放在 `db/schema/`（账号与项目、需求与页面、工单、评审、知识与组件库），`initSchema` 依次执行；拆分前后新建库的全部表、索引与触发器（386 个对象）逐一相同。

升级器只执行本库没有记录的步骤，成功后再记录；已有记录的步骤不论校验和是否相同都跳过，也不改写已有记录，没有重放开关。原先校验和不同就重放：同一源码在不同构建或加载方式下校验和可能不同，而若干历史步骤重放会改写数据（例如删除以候选快照 ID 为键另行发布的日志、把收窄的读者范围改回全项目）。曾考虑直接修改这些步骤，但服务回滚到旧版时，旧升级器会因校验和不同重放旧的破坏性 SQL，因此已上线步骤一律不改，要改变效果就追加新步骤。

在此基础上，升级步骤原样按上线时段放在 `db/migrations/`（共用的表结构探测与步骤类型在 `helpers.ts`），`runSchemaMigrations` 按原顺序拼接。拆分前后步骤正文逐字相同、顺序相同，以生产编译产物计算的校验和也逐一相同；就算其他加载方式下校验和不同，新旧升级器（1.2.24 起）都按“有无记录”跳过，回滚到 1.2.23 时比对的也是从未被改写的原记录。新增表写进对应领域文件；新增升级步骤追加到最新时段文件末尾，数据补齐类步骤以“数据是否已补齐”判断，可重复执行。

## ADR-023 · 开启登录时，访客链接只在项目自己的评审站域名生效

负责人于 2026-12-03 确认。评审站域名上，`host-guard` 删除工作台会话；对称地，其他域名上删除访客凭据。因此一次请求只有一种身份：评审站域名上是成员或访客，工作台域名上是工作台账号或无身份。在工作台域名打开分享链接，会跳到项目的评审站域名；项目未绑定域名时提示先绑定。免登录模式（本地单人使用，人人都是本地管理员）保持原行为。

此前的做法是让访客页面的每个请求带 `?guest=1`，服务端据此忽略工作台会话。三轮复审中原型 iframe、侧栏预取、评审数据预取、旧缓存等路径接连漏传，说明这类按请求标记的方案无法穷尽，已整体删除。新增依赖访客身份的接口不需要做任何额外处理。

## ADR-024 · 评审会话模块统一持有查看者和未发送内容，服务端拒绝写给旧查看者的评论

**背景。** 评审站的刷新批连续三轮审查查出的阻断问题，几乎都出在四处状态的交接上：`useReviewSiteModel`（评审数据、缓存、刷新代次）、`useReviewAnnotations`（评论列表和写入许可）、`tab-drafts`（未发送的草稿）、`AnnotationDrawer` / `ReviewMemberOverlays` / `PrdCommentComposer`（打点、发送和回执处理）。每处各自判断"现在是谁在看""这个回执还作不作数"。最根本的漏洞在服务端：评审 Cookie 由所有标签页共用，另一个标签页换人登录后，这个页面发出的评论会以新登录者的身份入库，前端再怎么判断也拦不住已发出的请求。

**决定（负责人 2026-12-03 确认方向）。**
- 服务端：`review/review-viewer.ts` 是查看者身份的唯一来源。评审数据和评审评论的每个应答都带 `X-Review-Viewer`（按项目派生的不透明键，覆盖成员、工作台账号和访客链接三种身份）。评论的新建、修改、删除和回复带 `X-Expected-Viewer`，与当前 Cookie 对应的查看者不一致时返回 409 `VIEWER_CHANGED`，不入库。不带这个头的请求（工作台调用、旧页面）仍只按路由本身的授权判断。
- 前端：`review-site/review-session.ts` 持有当前查看者和未发送内容（取代 `tab-drafts.ts`）。`review-api` 的所有评论写入都经 `writeAsReviewViewer` 发出并带上查看者；收到 `VIEWER_CHANGED` 时通知评审页重新读取会话：绑定新查看者、清掉旧查看者的草稿、先确认数据再读评论。发送失败的草稿原样保留。
- 未发送内容只放内存，不写本地存储。

**第二方案对照（Gemini）。**
- 两份一致：会话状态集中到一处；查看者以服务端应答为准；换人时让在途回执全部作废；草稿不落盘。
- 采纳 Gemini 的服务端校验（`X-Expected-Viewer` 加 409）：这是唯一能拦住"请求已发出、Cookie 已换人"的做法，前端判断做不到。
- 未采纳 BroadcastChannel 跨标签页通知：每个应答都带查看者，写入又有服务端兜底，多一条通知通道只是重复。
- 未采纳写入幂等键：现有重复提交由按钮状态和回执处理；幂等键要改表结构，收益不抵成本。

**防回归。** `apps/web/tests/review-session.test.ts`：四种评论写入都必须带查看者，`VIEWER_CHANGED` 必须通知重读；除 `review-api` 外，任何前端文件都不能直接调用项目评论接口。服务端 `review-viewer-header.test.ts` 覆盖新建、回复、改状态三种写入被拒、被拒后不入库、读取也带查看者、不带头的请求照常处理。

**审查补充（Codex 第一轮，五项均已修正）。**
- 查看者键多算了访客链接：成员在另一标签页打开访客链接，评论路由仍按成员授权，键却变了，原页提交被拒、草稿被清。现在键按评论路由的实际授权身份计算（`reviewViewerKeyFor`），有成员或工作台身份时不计访客链接。
- 首次打开页面时页面还没绑定查看者，另一标签页先登录 B，页面直接绑定 B，评论会以 A 的署名、B 的权限入库。现在 `/api/site-context` 返回同一个查看者键，页面一开始就绑定到它；评审数据若答给别人，按换人处理并重读身份。
- "合并转为工单"没走会话模块，不带查看者。现在聚类读取和转工单都移进 `review-api`，转工单带查看者；约束收紧为评审站内除 `review-api` 外任何字符串字面量都不能含评论路径片段，旧写法会被拦下。
- 评论列表的读取不核对查看者，可能把别人范围内的评论显示在旧页面。现在列表和聚类读取都核对应答的查看者，不一致时不显示，并重读会话。
- PRD 新评论的正文只在阅读器组件状态里，409 触发重读时随阅读器卸载丢失。现在它和抽屉草稿一样存放在会话模块里。

**审查补充（Codex 第二轮）。** 第一轮五项中，访客误判、转工单漏头、列表串人已确认修好；另两项补全：
- 评审数据答给了别人时，不再沿用这份应答：重读身份后重新读取评审数据（最多两次），避免 Cookie 在这期间又切回原账号时，把别人的数据显示并缓存在原账号名下。
- PRD 新评论的段落定位和分类与正文一起存放在会话里，阅读器重挂载后重试，提交的仍是原来的分类和位置。
- 工作台预览同时持有工作台账号与成员 Cookie 时的署名优先级不一致，是既有问题，记入 backlog 待定。

**审查补充（Codex 第三轮，负责人批准加审）。** 两项时序问题均改为结构性处理：
- 评审数据只认"身份接口刚确认的查看者"，不再认会话里当时绑定的查看者（后者可能已被别的应答改写）。身份接口的刷新返回它确认的查看者；不一致的应答连同缓存和评论丢弃，会话只绑定到确认过的查看者，再按它重读。
- PRD 新评论的正文、段落定位和分类作为一组回执：三项都未改动过才一起清除（`clearDraftsIfUnchanged`）。段落定位直接读会话存储，不再各组件各存一份。

**身份优先级（负责人 2026-12-04 决定）。** 工作台域名上，浏览器同时持有工作台账号和同项目成员 Cookie 时，记录谁做的操作（转工单创建人、审计操作者）以工作台账号为准，与页面显示一致；此前记成成员。权限不放宽：成员 Cookie 仍收窄这种组合会话能看和能改的范围（已有 20 多项测试固定这条安全规则，第一版实现直接丢弃成员身份，被这些测试拦下后改为只改署名）。项目自己的评审站域名会丢弃工作台会话，仍以成员为准。`review-identity-priority.test.ts` 固定署名顺序。

**第二步（部分完成）。** 评论抽屉的新评论也改为"一组回执"：正文、分类和打点位置都存放在会话里，发送成功后三项都未改动才一起清除，再请画布清掉仍是同一颗的图钉；抽屉不再自留"最新状态"副本做比对。至此评审站所有新评论与回复的草稿和回执都由 `review-session` 判定。评论列表本身仍在 `useReviewAnnotations`，它已按查看者核对读取结果，暂不搬迁。

## ADR-025 · 删除产品端时，服务端在同一事务里归档其界面库，保留 90 天

**背景。** 原先删除带界面库的产品端前，浏览器要先下载一份备份。这有两个问题：用户在保存对话框点取消，删除照样执行；导出备份之后、确认删除之前别人新写入的记录，会被删掉，备份里也没有。

**决定（负责人 2026-12-03 确认）。**
- 判断"有没有界面库"、二次确认、归档和删除，全部在同一个写事务里完成。删除时，把级联删除会删掉的四张表（`ui_libraries`、`ui_library_items`、`ui_library_versions`、`ui_library_gaps`）的原始行原样写进 `ui_library_archives`（格式 `persim-ui-library-archive`），gzip 压缩并记 sha256。不复用"全部版本"导出：导出会丢掉发布说明、发布人、契约等字段，而且要解析快照，解析失败的版本会被静默丢弃。
- 归档前先在 SQL 里统计原始字节数，超过 32 MB 拒绝删除（413），产品端原样保留，避免在 2 GB 内存的服务器上一次载入过大内容。
- 前端用 `withUiLibrary=archive` 确认删除。没有归档能力的旧服务端不认这个参数，不会出现"新页面配旧服务端、删了却没归档"。旧参数 `1` 在新服务端上照样归档。
- 归档保留 90 天。不设定时任务：每次写入或读取归档时，顺带清掉已过期的。过期后不再列出，也不能下载。
- 归档不引用产品端，产品端删了它还在；项目被彻底删除时随项目一起删。
- 只有管理员和产品经理能查看和下载（路由策略 `ui-library-archives-read`），每次下载写审计日志 `ui_library_archive.downloaded`。暂不做一键恢复。
- 浏览器端删除前不再下载备份；确认框说明会由服务器归档，归档在产品端设置页列出。

**审查补充（Codex 第一轮）。** 上面三条是审查后改的：预判在事务外、导出格式丢字段、快照解析失败、新页面配旧服务端、大库占内存。

**审查补充（Codex 第二轮）。** 第一轮的五项中四项确认修好，另查出两项，均已修正：
- 历史数据含非法 UTF-8 字节时，归档会把它替换成替换字符，删除后无法还原。现在按存储的原始字节读取：合法 UTF-8 存为字符串（保留字节序标记），否则存为 `{"$text_base64": …}`；二进制、超出双精度的整数、非有限小数同样用单键对象保存，可逐字节还原。
- 大量短记录能通过 32 MB 预检，但整批读入和序列化会占用数百 MB 堆内存。现在逐行读取、每 1 MB 压缩成一个 gzip 段（多段拼接，读取时整体解压），内存不再随行数增长。实测 10 万条（原始 32.5 MB）在 64 MB 堆上限下完成，堆增量约 6 MB。
- 413 提示不再引导去"导出全部版本"（那条导出会丢字段），改为请管理员处理。

**审查补充（Codex 第三轮，负责人批准加审）。** 第二轮两项确认修好（字节保真、堆占用），另查出两项，均已修正：
- 历史产品端的编码若以二进制存储，删除成功但归档下载报 500。现在列表和文件名用的展示字段一律按文本读取，文件名为空时退回归档 ID；归档正文仍保存原始值。
- 32 MB 以内但有几十万条短记录时，归档在请求线程上连续执行数秒，会卡住同一进程的其他请求并超过健康检查超时。按实测每行约 16 微秒，加上 2 万行上限：超过则拒绝删除（413），产品端原样保留。真实界面库一般只有几百行。
- 建议项（未改）：`published_version` 超出 JS 安全整数时删除前预查返回 500，产品端保留、无数据损失。

**第二方案对照（Gemini）。**
- 两份一致：同一事务内归档、不设级联外键、下载要审计、按项目隔离。Gemini 也提了大库的内存风险，现在用大小上限处理。
- 未采纳"定时任务分批清理"：本系统写入量小，读写时顺带清理更简单，也不会漏，因为过期数据不会被读到。
- 未采纳"清理和拒绝下载都记审计"：拒绝由路由策略统一处理；过期清理是保留规则本身，不是用户行为。
- 未采纳"延迟清理图片资产"：已核实界面库内容都以文本存在数据库里，没有外部文件。
