# 全链路体验走查

从 `main@317beff` 的实际入口开始，逐段追踪用户提交了什么、谁收到、从哪里继续、刷新后能否找到结果。范围包括中央工作台的 5 个一级入口、项目的 11 个一级入口、正式评审、客户分享，以及产品和研发两个 MCP 服务。

| 从哪里开始 | 用户如何知道工作已完成 | 可复跑的场景（位于 e2e） |
| --- | --- | --- |
| 登录、首次设置、切换项目 | 登录后只看已授权项目；重开深链接可回到授权对象；权限变化后清理受限搜索与通知结果 | auth/auth、action-deep-links、workbench-entry-recovery |
| 首页待办、全局搜索、站内通知 | 待办定位到具体对象；草稿拦截导航时保留未读。搜索区分未命中和服务故障，键盘可重试；桌面和手机共用通知状态 | todo-priority、action-deep-links、workbench-entry-recovery |
| 全部项目、工作区切换 | 只有可创建的用户能看到入口。项目落库后丢回包可找回同一项目。只读归档可查看和恢复；永久删除后旧创建请求不能复活项目 | workbench-entry-recovery、readonly-archive；服务端 v124-create-project |
| 项目总览、客户反馈与战略原话 | 从反馈补充需求或发起调查，关联项能回到准确原话。证据暂时读不到时保留原位重试 | project-intake、intake-evidence-recovery、research-decision-release |
| 项目资料、知识库与会议纪要 | 原件有版本；确认后的结论才能引用，需求凭引用回到来源。检索或引用读取失败可单独恢复；纪要可转跟进单 | project-materials、material-reference-recovery、meeting-followup |
| 通用规范、规则和提示词 | 规则从草稿经分析与人工确认后用于阶段匹配；回放记录执行结果；规范撤销失败可重试；批量删除后可重读核对 | skills-override-draft、method-replays、skills-prompt-purge、workbench-standards-undo |
| 产品端、视觉约定和 UI 库 | 可查看各端的壳与基准页。主题读取失败可恢复；保存的组件约定能够在相应端的交接内容中读出；组件库预览与发布均有消费端 | style-kit-recovery、ui-library、hero-variants |
| 需求、外部文档、PRD 与原型 | 文档拆解后按所选项提交；新建、编辑、草稿、里程碑和视觉对比各有明确对象；切换目标或提交失败保留当前输入 | requirement-document-import、requirement-submit-session、prototype-comparison、workbench-draft-actions |
| 需求流程和页面关系网 | 流程板从所属需求进入，工单留下的流程可回到该板。图谱按版本筛选，可导出或在草稿补线，晚到响应不会修改另一张图 | flows、flow-boards、page-graph-view |
| 协作工单、竞稿及简报 | 按项目优先级创建，拿到回执后直达该单。刷新保留位置；丢回包重试仍取原工单及其派生需求。不同方案可比较并选定，简报记录版本 | work-order-create-recovery、proposal-workspace、work-order-brief-version |
| Agent 委派、提问、执行与验收 | 人可在原问题上下文作答，Agent 从同一步继续；交付附证据，负责人按条件验收或退回。复盘可从原工单保存、重读和重试 | collaboration-activity、owner-decisions、work-order-step-executions、criterion-review、work-order-lesson-recovery |
| 正式评审的首页、需求、原型与 PRD | 阅读绑定当前可见的快照与范围。段落批注可回原文；回复、状态和聚类转单可看到结果，已关联项可找回原单。迟到回执只更新发起操作的上下文 | review-site、review-feedback-journey、review-annotation-clusters、review-page-spec-editor |
| 工程协同、接口契约、联调问题 | 研发令牌读取交付、发布或确认契约、报告问题。研发能回复，PM 能将问题转工单。浏览器和 MCP 可读到同一已确认结果 | project-dev-tokens、release-collaboration-recovery、handoff-audit |
| 版本、正式快照、客户分享与交付包 | 计划版本、当前正式版本和历史包可分别定位；新草稿不改变已发布交接内容。客户链接验证范围、期限及撤销 | snapshot-publication-recovery、requirement-delivery、auth/auth；服务端正式交接和客户访问用例 |
| 更新日志、通知与用户手册 | 发布日志和通知分别记录结果，刷新可重试未发通知；指定成员读取失败可单独恢复。手册可生成、修改、保存、重开和下载 | release-collaboration-recovery、workbench-ux |
| 发布、投放、量化回看与下一轮 | 需求可查看发布事实、样本与指标来源，按时区计算观察窗口。到期可生成待办、转跟进工单并开始下一轮 | rollout-observation、outcome-measurements、outcome-rounds、project-observation-zone |
| 项目设置、评审成员与研发凭据 | 按版本或需求授权时各自重读选项，保留已填成员资料；可核对实际授予范围。令牌签发、交接和撤销分别验证 | member-scope-options、project-dev-tokens、readonly-archive |
| 系统账号、品牌与站点 | 账号创建、变更、停用和启用采用写回执；回执丢失时只重读。先取到私有设置才开放编辑，保存站点配置保留未提交的代理输入 | settings-account-receipts、auth/auth |
| 系统治理与运维 | 预算、巡检配置、审计、Webhook 重投、备份恢复和清理记录各有可查询结果；数据与附件切换、定时任务、权限和凭据在服务端核对 | governance-ops、webhook-outbox-feedback、manual-cleanup-pagination；服务端治理和恢复用例 |

## 接口与访问身份

基线上开启鉴权的临时 Fastify 实例实际注册了 444 个 HTTP 方法与路径组合，计数扣除了自动 HEAD 和 OPTIONS。路由、角色与快照由 [注册中心](../../apps/server/src/modules/registry.ts) 和 [策略快照](../../apps/server/tests/fixtures/route-policy-snapshot.json) 维护。

产品 MCP 的 32 个工具按读取、产品、设计、UI、验收五类能力发现。研发 MCP 的 9 个工具按读取、契约、问题、进展四类能力发现。两套网关均须在执行时校验项目和当前授权。登录、内部预览、正式站成员和客户链接分别检查。历史变更表态保留其读取契约，继续遵守已退役的待办决策。[产品工具权限](../../apps/server/src/modules/mcp/tool-scope.ts) · [研发协议](../../apps/server/src/modules/dev-collab/dev-mcp-protocol.ts)

## 验证与边界

浏览器回归使用隔离 SQLite、真实应用与 Chromium。故障用例分别模拟服务拒绝请求、写入已提交但回包中断、迟到响应、读取暂时不可用及撤权。恢复后从列表、原件、工单、交付物、成员授权或 MCP 重读结果。桌面及窄屏分别走查，高频操作包含键盘输入和取消。

PRD 阅读器使用同一份 600 段文档进行前后测量。在 React 开发严格模式中，连续输入 10 个批注字符原会触发 20 次全文解析，复用未变的正文渲染结果后为 0 次。深链接等待目录恢复到当前账号可见的目标再开放评论；失效目标提供可退出的提示。

对外模型推理、真实第三方 Webhook 收件人、客户自有域名及生产数据的灾备切换依赖部署现场。本轮以契约、隔离环境和受控故障验证这些边界。独立复审专门核对了空搜索覆盖撤权、发布回包丢失、退休优先级重放、指定受众以及提交后清空新输入等情况。
