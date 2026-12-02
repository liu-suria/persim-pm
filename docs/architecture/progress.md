# Persim PM Architecture Convergence Progress

> Baseline: `main` `a434d8a` (v1.2.9) → Waves 1–3 merged cleanly into `main`.

## Waves 1–3 · Historical scorecard

| Metric | Baseline (`a434d8a`) | Wave 3 | Delta |
| --- | ---: | ---: | ---: |
| Circular Import SCCs (`shared` / `web` / `server`) | `0 / 1 / 4` | **`0 / 0 / 0`** | **100% cleared + CI-locked** |
| `LEGACY_OVER_900_LOC` Allowlist Files | 27 | **15** | **-12 files (-44%)** |
| Enforceable Architecture Ratchets | 3 | **6** | **+3 CI gates** |
| Full Server Test Suite | 726 / 726 | **729 / 729** | **100% pass (0 regressions)** |

## Completed Batches

### Wave 1 (Batches 1–4)
- **Batch 1 (`263d0ea`)** — Canonical `NOTIFICATION_CHANNEL_LABELS` in `@persim/shared`; deleted 850 LOC retired `FlowRulesSection.tsx` UI; unified `MobilePageSpecPanel.tsx` (1,158 → 470 LOC) onto `PageSpecEditorDrawer`; `LEGACY_OVER_900_LOC` 27 → 26.
- **Batch 2 (`a905df8`)** — Eliminated all 5 circular import SCCs (1 Web, 4 Server) via Interface Segregation & leaf type sinking with zero wrapper files.
- **Batch 3 (`56f7d98`)** — Deleted dead 245-line duplicate `PageLineageModal` from `EditPageModal.tsx`, split out `CreatePageModal.tsx` (1,161 → 383 LOC), extracted pure `page-entry-alignment.ts` from `HistoryVersionCompareModal.tsx` (959 → 733 LOC, -17.7 kB on `ReviewSiteApp`), extracted `spec-field-presets.tsx` from `SpecsTab.tsx` (931 → 780 LOC); `LEGACY_OVER_900_LOC` 26 → 23.
- **Batch 4 (`5d8011f`)** — Added Tarjan SCC zero-circular-import ratchet + single-source notification channel label ratchet; established `docs/architecture/{progress,decisions,backlog}.md`.

### Wave 2 (Batches 5–7)
- **Batch 5 (`64cabee`)** — Decomposed `AnnotationDrawer.tsx` (1,016 → 835 LOC, extracted `annotation-utils.ts` & `AnnotationComposerForm.tsx`), `DictionariesTab.tsx` (921 → 709 LOC, extracted `DictionaryListEditors.tsx`), and `StatusConfigTab.tsx` (1,259 → 879 LOC, extracted `status-config-presets.ts` & `StatusItemFineTuningDrawer.tsx`); `LEGACY_OVER_900_LOC` 23 → 20.
- **Batch 6 (`862f47d`)** — Added canonical `parseJsonArray` & `parseJsonStringArray` in `utils/json.ts` / `utils/primitives.ts`; migrated duplicate array parsers & active project lookups across `lifecycle`, `manuals`, `work-orders`, `endpoints`, and `favicon`.
- **Batch 7 (`0dbf5cf`)** — Updated Wave 2 docs and verified 728/728 tests before merging to `main`.

### Wave 3 (Batches 8–10)
- **Batch 8 (`f3e2c47`)** — Split `WorkbenchApp.tsx` (862 LOC) from `App.tsx` (988 → 136 LOC) and separated `lib/api/review-collab.ts` (563 LOC) from `lib/api/work-orders-collab.ts` (1,051 → 502 LOC); `LEGACY_OVER_900_LOC` 20 → 18.
- **Batch 9 (`21e7145`)** — Server domain-service vs HTTP-route separation across 3 core modules:
  - `dev-collab/routes.ts` (1,094 → 649 LOC) → extracted `dev-collab/contract-service.ts` (481 LOC).
  - `annotations/routes.ts` (1,048 → 730 LOC) → extracted `annotations/service.ts` (348 LOC).
  - `work-orders/attachments-and-polish.ts` (1,097 → 843 LOC) → extracted `work-orders/attachment-routes.ts` (285 LOC).
  - `LEGACY_OVER_900_LOC` 18 → 15 (-44% from baseline).
- **Batch 10 (Current)** — Added Ratchet #6 (**zero unreferenced orphan source files** across `apps/web/src` and `apps/server/src`), refreshed governance docs, and verified full 729/729 test suite before merging to `main`.

## Wave 4 · 最新 main 上的领域治理

起点为 `a54a3fb`，2026-11-30 20:04:15（UTC+8），版本 1.2.9。独立基线工作树通过架构、类型、构建及工作区测试（shared 4、web 3、server 729）。原 CLI 报告 602 个源码模块、零环。以下按可独立回溯的提交列出。

- 滚动备份。恢复点命名、目录和配套附件由 rolling-backup-layout 定义。启动、轮转、异地复制、恢复、演练、运维统计已迁移；验证同秒序号、保留数、异地失败重试及恢复后的文件。
- 草稿与确认。预览、工单验收、批量确认使用同一版本判定；历史与冻结包分离。对无哈希的旧数据覆盖两槽回退、复用响应、预检、事务失败与重复确认。删除原服务内重复历史恢复和全量候选加载。
- 研发交接。REST、MCP 与下载脚本读取同一已发布内容和授权投影；规格包保留历史快照下载权限。回归按字段比较 HTTP 与 MCP 的完整 JSON，覆盖受限需求、未确认内容和已发布版本。
- 内置模型。JSON 与文本共用传输、预算重查、主备剩余时间及用量记录。验证 400/422 格式协商、非 JSON、429、已收到响应头后读正文超时，以及主备尝试的日志归属。
- 组件库缓存。以事务内可见的快照校验解析缓存。验证同 ID、同版本、同业务哈希的不同数据库、事务回滚及同一连接恢复后均读取正确模板。
- 工单 MCP。交接与写操作分离，六处重复行投影归一，消费批注服务的调用方直接引用领域模块。页面用库摘要按一次批量查询读取，保留重复 ID 的顺序、未发布端和缺失页语义；正文逐行投影。
- 工单讨论。普通评论、负责人答复、离线签字由会话组件持有。Chrome 回归在同一事件循环提交两次，并切换工单等待旧请求返回，验证单次写入、忙碌标志及新草稿保留。
- 评审旧入口。删除仅被测试引用的流程规则入口、无消费回调和血缘查询。原测试改走正式 REST。画板请求正文失败时显示错误，重试成功后才能进入编辑。
- 评审原型链接。合并预览、比较、悬停和手册入口的 URL 构建，保留入口文件、来源、访客查询及移动视口语义。契约测试覆盖参数编码与组合。
- 页面规格。共享编辑抽屉将 Markdown、改版要点和审计一次提交；保留两个历史 PATCH，补齐需求范围、锚点及并发基线。验证 409/428、校验失败、事务回滚、读失败重试、在途编辑和冻结版本。
- 架构门禁。CLI 与架构测试共用 AST 依赖图，移除第二套正则扫描和孤儿白名单。离线 CLI 作为正式入口，Worker/懒加载参与可达性；夹具覆盖断开的互引组、类型擦除、自环和反向依赖注册模块。
- 模板样式。端级样式拥有 CSS 约束和共享错误；组件库复用同一校验。验证字节上限、受保护色变量、REST issues 与 MCP 反馈。
- 领域边界。七处跨域引用 HTTP 注册文件已迁移，注册顺序和 445 条路由策略快照保持一致。依赖图新增领域视图，并阻止运行时反向注册依赖与模板到组件库的反向引用。
- 评审导航。浏览器复现流程标题缺失标题语义、当前端无画板时误展示另一端。修复标题及画板所属端选择，保留通用画板和复制编号按钮。
- 需求置顶和编码排序。列表 API、评审投影、工作区筛选及侧边栏都使用 shared 的同一比较器；保留自然数排序、大小写语义和稳定并列。
- 评审状态菜单和列表投影。侧栏、版本和需求视图统一菜单权限、坐标与页面状态默认值。合并同义批注与历史投影，并保留业务排序差异。
- 重复清单。从三个工作区的生产函数体生成可复查的 AST 候选，逐组核对语义；重复报告独立于 CI 通过条件。

### 验证结果

两列均用本轮最终检查器扫描对应源码，可以直接比较。声明文件不计入生产模块；旧版 CLI 的 602 包含声明文件。

| 指标 | `a54a3fb` | 治理分支 |
| --- | ---: | ---: |
| 生产模块 | 601 | 624 |
| 从真实入口不可达的模块 | 1 | 0 |
| 文件级同步运行时环 | 0 | 0 |
| 跨业务目录引用另一目录 HTTP 注册文件的运行时边 | 10 | 0 |
| 服务端业务目录间的运行时依赖方向数 | 188 | 186 |
| 目录级强连通分量（各组目录数） | 2 组（21、2） | 1 组（21） |
| 超过 900 行的历史豁免 | 15 | 11 |
| 满足报告阈值的跨文件相同函数体候选组 | 7 | 1 |

按 Git numstat，仅统计三个工作区 `src/`，相对基线增加 3,997 行、移除 4,725 行，净减 728 行。对应工作区测试与浏览器用例净增 537 行。

最终文件图包含 3,305 条去重的模块依赖（2,488 运行时、775 类型、41 懒加载、1 个模块 URL）。`domainGraph` 列出的目录分组不等同于模块初始化环；剩余分组的具体依赖方向及复查时机见[优化任务池](backlog.md)。工单讨论抽出后详情页仍有 967 行，继续受原豁免约束。

在同一冻结源码树 `574945ee`（实现提交 `5b1fb89`）上验证，运行环境为 Node 24.22.3 与系统 Chromium，数据库及附件使用临时目录。

| 验证入口 | 结果 |
| --- | --- |
| `npm run release:check`、`architecture:check`、`typecheck`、`build` | 均通过，四个包的版本一致，均为 1.2.9 |
| `npm test` | shared 5/5，web 4/4，server 746/746，含架构契约、路由路径和 445 条策略快照 |
| 实际编译产物 `node apps/server/dist/index.js` | Chromium 7/7，通过真实生产入口验证规格编辑、会话及流程画板 |
| 仓内 Playwright 配置，系统 Chromium | 冒烟 177/177（三个独立数据库分片 78、40、59），开启登录的流程 5/5 |

浏览器用例中的懒加载故障模拟和 `/@fs` 测试夹具依赖 Vite 开发服务器，完整套件使用该入口。编译产物另走单端口 Fastify 静态托管。对原主线复现的跨端画板错误，最终候选在这两个入口均通过同一原始断言。复审还定位并修正了空哈希旧草稿、正文超时诊断、过期提交响应及模板缓存对应的回归风险。

## Wave 5 · 已合入主线后的增量治理

新基线为 `main@cf4f3ba`。上一轮 18 个提交已快进至 GitHub main。

- **工单读取权限**。所有源码与测试调用方已迁移，移除命令模块的读函数与错误类转发。五处连续的按 ID 查询、会话解析及交付物范围检查归入 `readRequestedOrder`。命令模块的生产直接消费者从 19 个降至 8 个。知识回放在同步运行时依赖图中的可达文件从 147 降至 131，规则举证从 147 降至 98，需求跟进从 142 降至 85。三者均已脱离工单变更命令。基线五个文件 8 项行为测试通过，独立复审六个文件 14 项通过。

- **规则审查与项目覆盖**。普通规则直接采用确认接口返回的生效版本。项目覆盖的编辑器重开时等同一项目、同一规则的未决写入完成后再读。重新取数失败时可以单独重试，已确认的结果仍有明确反馈。举证工单以操作者的最新选择为准。受限 PM 的新增入口要求选择授权且可写的项目，只读成员可以查阅覆盖状态。复审覆盖组件卸载后的读写次序和服务端草稿凭据。真实 Chromium 验证了规则全流程及五项开启身份验证的场景。

- **页面关系网**。读图、筛选和下载按项目及实际展示的版本关联。失败可以重试，失去授权后清除缓存的图；已发布版本变动时要求重新核对。菜单沿用整项目导出。手动连线由节点编辑器持有，迟到的写入回执保留新输入。草稿写入结束也不会取消正在进行的发布快照下载。设计、评审及归档项目均验证可读、可导出；连线和克隆遵循已有角色及归档策略。定向 Chromium 12/12，图谱及导出服务端契约 19/19。

- **项目规则未保存的正文**。先用 Chromium 复现切换项目后丢失文字。规则页现在按项目和规则保留本次会话内的编辑，重新展开时区分本地输入、服务端草稿与生效版本。工作台的离开确认可以取消；保存失败后可继续编辑或重试。切换身份后重新建立页面会话。

本轮四个提交分别在冻结源码树上运行架构检查、类型检查、构建及完整工作区测试。最终验证覆盖 627 个生产模块、0 个运行时环、0 个不可达模块。shared 5 项、web 4 项、server 747 项全部通过。隔离数据库的 Chromium 冒烟 190 项、开启登录的工作流 5 项全部通过。

## Wave 6 · 从已合流的工单、图谱与规则修复继续

基线为 GitHub `main@e60be1d`。上轮四个提交均已快进合入。

- 页面创建、克隆、画板升级与重新确认使用同一个编号分配器。里程碑事务负责更新实际页面编号，复用相同正文会沿用旧编号。旧数据、后项失败回滚及原预览重试纳入测试。消除 `drafts → requirements` 和 `flows → requirements`，架构检查防止草稿持久化反向加载需求业务流程。

- 请求鉴权由 isolation 组合会话、项目范围和凭据，auth 提供身份原语。Fastify 仍在原作用域依序安装会话、鉴权及账号路由。移除 auth 对 isolation 的运行时反向边。新增带前缀后注册插件的回归，原策略快照继续验证同一组公开路由。

- 图谱节点、边、健康检查、菜单树、版本及筛选目录由 `shared/page-graph` 定义。Fastify 返回值与工作台消费同一类型，保留旧快照的可选字段。连线种类从同一常量推导，数据库行继续仅在服务端使用。删除服务端仅转发的 service 模块，扫描链接、生成菜单和查询图谱的调用方直接使用对应实现。迁移前 13 项图谱及导出契约通过。

- 提示词批量清理沿用服务端一次有条件的 SQLite 删除。列表沿用服务端内置模板身份，清理操作不会包含内置模板。删除回执或后续列表读取失败后，工作台单独重读并保留正在编辑的模板。旧服务缺少批量接口时提示升级，逐项 DELETE 无法保证删除时模板仍处于停用状态，已移除该降级路径。

- 领域环有了独立于文件环的 CI 检查。机器核对 128 个现存的成环方向，新增或退役的方向都逐条报告。复审用两个独立环、单向桥、类型引用和动态加载验证判定。

- 工单详情的验收对照卡拥有原始需求、系统附录、范围及关联项的只读展示。证据录入与提交仍由原编辑器持有。详情由 967 行降为 827 行，删除超过 900 行的豁免。浏览器用例核对冻结的验收条件、折叠附录、逐项退回、单笔与批量例外。

- 新建和编辑需求共用一次在途提交。提交期间锁定字段，失败后保留输入供重试。切换项目或需求后，旧请求和旧的放弃确认都不能关闭新表单。Chromium 先复现首个请求未完成时再次提交会新建第二条需求，随后验证成功、失败重试、编辑和取消。

- 项目设置拥有研发令牌的签发回执与撤销视图。明文仅保存在本次签发的回执中，按项目、令牌 ID 和当前账号核对后展示。切换项目、账号或失去授权后，旧回执不能恢复明文。窗口失焦时隐藏，重新获焦及复制前核实当前身份与凭据状态。同源标签页接收状态变更。旧版服务使用现有 auth/me 确认当前账号。本地无登录模式保留原语义。实际网关验证撤销前后的访问结果，开启身份验证的用例另验证新旧服务的同项目账号切换。

### 从 317beff 开始的全链路体验升级

审查覆盖五个中央入口、十一个项目入口、评审与分享以及两套 Agent 工具。修复集中在证据引用、设置读写、评审交接、工单与发布的确认回执、手机导航，以及全局搜索与通知的失败恢复。浏览器故障用例检查重开、重试、撤权和同一笔提交的持久化结果。每条业务路径与验证入口见[全链路体验走查](experience-audit.md)。

## 全流程体验验收 · 2026-11-30

从 `e3eb8e8` 的正式入口创建隔离测试项目，沿同一条访谈、调查工单、需求、试点版本和回看后续工单验证状态传递。在同项目用两个实际 GPT 会话独立竞稿，经产品 MCP 回传、负责人签发后撤销访问。系统其余模块通过独立角色、项目和灾备实例复核。阶段简报、研发交接、知识引用、执行 QA、移动导航、健康巡检和个人推送按业务边界修复。[场景、结果与外部条件](workbench-journey.md)

用编译后的服务两次重开有业务数据的项目，验证线索历史和试点观察关联的迁移可重放。集成回归还会模拟迁移在建列后中断、所有旧校验值缺失，核对业务记录和外键完整性。

## 1.2.10 发版 · 2026-12-02

以 `main@af35566` 为基线。1.2.9 之后合入的性能改动带来三处回归，发版前修复：

- 新增的页面全文搜索使用 FTS5 虚拟表，数据库恢复逐表复制时写入其影子表被 SQLite 拒绝，网页一键恢复、整机恢复与组件库快照恢复均返回 500。恢复改为只复制普通表，并在同一事务内重建搜索索引；新增恢复后搜索结果与页面一致的回归测试。
- 评审页面资源与实时原型资源改为最长一小时的浏览器缓存后，撤销授权或编辑草稿后仍会读到旧内容。恢复为每次使用前按 ETag 向服务端确认，未变化时返回 304；已发布快照保留长缓存。
- 页面规格修订和项目搜索三个新接口补入路由策略快照，核对均要求工作台身份与项目范围，恢复修订限管理员和产品经理。

验证：release:check、architecture:check、typecheck、build 与全工作区测试通过（shared 5、web 4、server 765）。

## Wave 7 · 1.2.10 之后的规范归一

基线为 `main@68e24ad`（1.2.10）。每批独立提交，并在独立工作区的冻结源码上跑架构检查、类型检查、构建与全工作区测试。

| 批次 | 归一内容 | 删除或收口 | 防回归 |
| --- | --- | --- | --- |
| 进程内缓存 | 六处模块级缓存改用 `BoundedCache` | 六段手写淘汰循环；修正原型文件缓存的重复扣减 | 拒绝新的模块级缓存 Map |
| 环境配置 | 名称与别名表 `ENV_ALIASES`，启动检查并入 `config/` | 签名密钥的三种读取顺序、两处模型白名单解析、两处端口校验、两段注册层从未触发的环境回退 | `process.env` 只在 `src/config` |
| 业务表列举 | `listTables` 只返回普通表，五处调用方复用 | 五段 `sqlite_master` 查询 | 单元测试固定虚拟表与影子表不被列出 |
| 浏览器 JSON 请求 | 42 处手写请求迁到 `requestJson`、`review-api`、`page-notifications` | 各处的解析与错误提取、一个无人使用的再导出 | `fetch` 只出现在客户端及十个登记的文件 |
| 时间格式 | 两种重复实现的时间格式由 `lib/format.ts` 提供 | 两段手拼日期；修正无效日期显示为 Invalid Date | 单元测试 |
| 评审站回归 | 浮层首次打开后保持挂载；独立 PRD 阅读页不使用未经服务端确认的缓存，校验失败时撤下缓存 | — | Chromium 用例 C04、批注抽屉回复保留 |
| 项目引用解析 | 60 处 `id = ? OR slug = ?` 改用 `resolveActiveProject`/`resolveAnyProject`，逐处保留原有回收站过滤 | 60 段手写查询及其类型断言；三处响应显式列出原字段，契约不扩大 | 拒绝新的手写项目引用查询 |
| 评审站身份归属 | 成员与访客凭据、Cookie 钩子、登录/改密/退出移入 review | auth 退出目录级循环，成环方向 128 → 111 | 领域环基线同步删减 17 条 |
| 授权范围与提示词安全 | 令牌内容范围 `content-scope` 与工作台项目范围同归 auth；不可信资料标记移入 `utils/untrusted-material.ts` | 成环方向 111 → 102 | 领域环基线同步删减 9 条 |
| 出站请求 | 补上 AGENTS 要求的检查 | 逐项登记例外：本机 Caddy 管理接口、三份脚本正文、无代理时的 GitHub 导入（本机代理虚拟 IP 会被出站通道判为保留地址） | 拒绝新的服务端直接 `fetch` |
| 浮层行为 | 三个自绘弹窗接入 `ui-overlay`，获得 Esc 关闭、焦点归还和未保存输入提示 | — | 拒绝无 `ui-overlay` 的全屏遮罩 |

前三批验证：shared 5、web 4、server 778 项通过，0 个运行时环、0 个不可达模块。

Chromium 全量 242 项在 main 上有 4 项失败：两项成员账号用例未随 4 位成员密码更新，另两项来自浮层拆包与评审数据缓存的回归，本轮一并修复。请求迁移曾使批注读取失败的提示丢失操作名称，已由同一组用例发现并修复。

## Wave 8 · 时间格式统一与领域分层（2026-12-02）

- 时间显示：约七十处、八种格式收敛为 `lib/format.ts` 的四条规则（时间点、日期、精确到秒、相对时间），纯日期按本地日历解析；架构测试拒绝 `Date#toLocale*String` 和私有格式化函数。
- 领域分层：按 ADR-019 分六批拆分，目录级循环方向 102 → 82 → 66 → 17 → 9 → 0。新增 `review-access`、`work-order-model`、`rule-evaluation`、`work-orders/brief`；`auth` 增加角色组；页面文案、规格润色、工单治理状态、站点上下文、批注转工单等路由迁到所写数据的拥有者，路径与策略不变。
- 修正：内存数据库下 ai-governance 自算的素材根目录指向仓库工作树，已改用 `resolveAssetsRootDir` 并加检查。
- 外部审查：两轮 Codex 审查发现并修复 7 个问题（请求封装把登录页当成功、预取数据跨账号、虚拟表外部库被当成空库、备份间隔空值语义、`LIKE 'sqlite_%'` 通配、纯日期时区、HTML 以外的非 JSON 响应）。

## 1.2.11 发版 · 2026-12-02

包含 Wave 7、Wave 8 的全部治理，以及 1.2.10 中两个评审站问题的修复（评论抽屉关闭后丢失未发送的回复；授权刷新失败时仍打开缓存的 PRD）。发布前验证：architecture:check、typecheck、build、全工作区测试（shared 5、web 6、server 787）与 Chromium 242 项全部通过；三轮外部代码审查的挡上线问题均已修复。

## 流程版本化合入与加固 · 2026-12-02

合入 `feat/flow-versioning`（流程版本、版本对比弹窗、Bento 规格面板、提示词升级），无冲突。随后经两轮外部审查修复：版本号改按需求编号排序并在排序、回收站往返中保持不变；继承最新的未删除版本；“查看新版画面”只作用于最新版本，画板与单屏导航共用同一判断；对比弹窗按版本链排序、复用页显示真实归属需求；可视化编辑保存不再丢失字段约束与异常边界，“非必填”不再显示为必填，表格中的竖线与换行续写往返不丢；评审读者只看到可见版本数；内置提示词与规范升级以原文和未人工保存为条件。决策记于 ADR-021，版本号持久化列入任务池。

## 1.2.12 发版 · 2026-12-02

包含流程版本化（流程版本、版本对比弹窗、Bento 规格面板、提示词升级）及其两轮审查加固、回收站项目拒绝读写（ADR-020）、工单状态与评审状态名称收敛到 shared。发布前验证：architecture:check、typecheck、build、全工作区测试（shared 5、web 9、server 795）通过。

## 主流程版本号持久化与升级结构对齐 · 2026-12-02

- 版本号存入 `requirement_flows.version_no`，由插入触发器一次分配，历史数据按需求编号回填，显示结果与此前一致；补绑旧需求、彻底删除旧版本不再导致后续版本改号，项目迁移包保留编号（ADR-021 已更新，任务池中对应条目关闭）。
- 修复新装库与升级库的结构差异：`project_flows.review_status` 只存在于新装库，升级步骤补齐。新增架构测试逐表比对新装结构与升级路径，任何列只在新装库出现都会失败。
- 重复实现：全库唯一的一组重复函数体（里程碑“最近确认优先”排序，三处）收敛为 `lib/milestones.ts`。重复函数体扫描此前只在样例上测试，现对 server、web、shared 全部源码执行，任何五行以上的相同函数体都会让 CI 失败。
- 复核 `api-types.ts`：与 shared 同名或同义的声明逐一用类型检查对照，剩余的是经 `api-normalizers.ts` 归一后的视图类型（字段名与可选性均不同于线协议），属于不同概念，不合并。
- 项目迁移包修复：流程节点的跨流程跳转目标（1.2.10 新增列）和需求流程的评审状态此前不会随复制带走，复制后跳转退化为普通步骤。现已随包导出导入，旧包缺字段时按默认值处理；测试逐列核对三张流程表，新增列必须随包复制或登记不复制的理由。
- 同类问题一并修复：页面的改动角色、改动说明与改版要点（`change_role`/`change_note`/`change_items_json`/`legacy_code`）和需求的风险标记此前也不随复制带走。列覆盖检查扩展到需求与页面，确认状态、PRD 评分、UI 组件库绑定等不复制的列逐项登记理由。
- 外部审查后加固：存量回填与插入触发器在同一事务内完成；迁移包版本号限定在 1–1,000,000 且同主流程唯一，旧包无版本号时按需求编号排序编号；页面改版要点导入改用与规格编辑相同的校验（`validatePageChangeItems` 收敛到 shared，编辑接口与导入共用）；需求风险标记导入改用 `sanitizeProjectRiskFlags`。
- 合入 `fix/preview-login-and-external-proxy-domain`：内部预览未登录时进入工作台登录页并在登录后回到原地址；域名绑定在未挂载 Caddy 文件时可使用宿主机已就绪的反向代理，仍须通过 HTTPS 与评审站隔离校验（该站必须返回本项目）才保存绑定；`PERSIM_*` 域名配置主别名。补充外部代理成功、不可达与指向其他实例三种场景的测试。
- 域名绑定挑战码（负责人确认 2026-12-02）：每次绑定生成一次性随机码，仅保存在当前进程的待定绑定中，由 `GET /api/domain-challenge` 只在该待定域名下返回。保存绑定前必须经该域名读回同一随机码，因此即使另一台从同一备份恢复的实例也在提供该域名，绑定也会失败。适用于自动写 Caddy 与宿主机外部代理两种模式。

## 1.2.13 发版 · 2026-12-02

主流程版本号持久化（ADR-021）、新装库与升级库结构对齐及其防回归测试、项目复制保留流程跳转/评审状态/页面改动信息/风险标记、全库重复函数体门禁；合入内部预览未登录跳转登录、宿主机外部代理绑定域名与 `PERSIM_*` 域名配置别名，并为域名绑定增加一次性挑战码校验。

## 1.2.13 之后 · 评审站登录入口

- 站点上下文新增 `hostPinned`，由服务端说明当前是否在项目自有域名上。内部预览的工作台登录只在工作台域名出现；正式评审域名上的 `/preview/...` 不再显示工作台登录页。
- 内部预览带 `guest=1` 但访客会话已失效时，服务端返回“访客链接已失效”，前端直接提示，不再进入工作台登录后停在“正在进入”。
- 页面图谱：筛选（健康状态与搜索）、上下游邻接（含按规范键指向的链接）和按产品端分列的规则移入 `pages/page-graph/graph-model.ts`，有独立单测；页面只负责状态与渲染。
- 研发协同页：先补浏览器用例（联调问题按状态与角色筛选、回复、解决、重开、刷新后保留），再把联调问题拆为 `dev-collab/useDevIssues.ts`（加载、字典、筛选与回复/解决/转工单命令）和 `DevIssuesPanel.tsx`（标签页与新建弹窗）。页面从 1248 行降到 862 行，移出超大文件豁免名单。
- 方法库页：先补提示词模板库浏览器用例（新建、搜索、角色筛选、编辑保存升版、还原、刷新保留），再拆为 `skills/usePromptLibrary.ts`（列表、筛选、编辑态与未保存保护、增删改命令，留在页面中以便切换分区不丢编辑）、`PromptLibraryView` 与 `CreatePromptDialog`。页面从 1371 行降到 612 行，移出超大文件豁免名单（剩余 7 个）。
- 需求表单：需求定义与表单字段之间的映射（含列表分隔符）原在表单中手写五处，收敛为 `requirementDefinition.ts` 的 `definitionToFields` / `fieldsToDefinition`，并有单测；存量的逗号字符串与手动输入使用同一拆分规则（“1,000”不再被拆开）。九个文本字段随后合并为一份字段记录：载入、重置、AI 建议与撤销都按字段键操作，删除逐字段的 setter 表（1399 → 1318 行）。表单仍超过 900 行，AI 助手区的拆分留待改动时进行。
