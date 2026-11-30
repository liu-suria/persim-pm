# 架构优化任务池

以 `main@a54a3fb` 为基线。已交付批次的迁移、复审和验证记在 [进度记录](progress.md)。新任务写清真实调用入口、风险与验收场景，防止只拆文件就结项。

| 待治理范围 | 下一次触发条件与闭环验收 |
| --- | --- |
| `apps/web/src/pages/PageGraphPage.tsx` | 草稿与发布图切换涉及版本、导出和交互布局。下一次改动这条链时，用请求乱序、拒绝下载与切换失败的浏览器测试锁定可见数据，只提取有独立生命周期的逻辑。 |
| `SkillsLibraryPage.tsx`、`DevCollabPage.tsx` | 规则草稿/审批与导入、开发令牌和研发交接各有真实写入链。按用户操作拆分，优先复核同一项目切换后在途请求是否仍可更新当前界面。 |
| `RequirementFormModal.tsx`、`CreateWorkOrderModal.tsx` | 两个表单分别管理需求与工单的本地输入。涉及默认值或持久化调整时分别验证新建、既有数据、取消及切换项目。 |
| `ReviewSidebar.tsx`、`PrdReader.tsx` | 选中内容、定位及批注受访客授权和发布版本约束；拆分前先固定桌面/移动端导航、选区与批注回跳。 |
| `WorkOrderDetailView.tsx` | 讨论、答复和离线回执已各由一个会话组件承接；后续从验收或证据的具体变更切入，保留普通评论与命令表单的提交语义。 |
| `apps/web/src/lib/api-types.ts` | 逐项对照实际响应生产者和 shared DTO。只有线协议、可选性及空值语义一致的声明才迁移。 |
| `apps/server/src/db/schema.ts`、`migrations.ts` | 新建库与已发布数据库升级各有独立契约。历史迁移校验和、旧数据集及恢复演练是变更前置证据。本轮保留原历史。 |
| 环境配置和日志 | 启动别名和优先级归 `config/env.ts`；动态读取的维护参数及其解析由维护流程持有。新增同义配置时先核对读取时机。Webhook 投递、模型用量与审计分别保留原生命周期。 |

当前超过 900 行的文件清单以 `apps/server/tests/architecture-invariants.test.ts` 的 `LEGACY_OVER_900_LOC` 为准。CI 同时拒绝新增超限文件和已经缩小却仍保留的豁免。任何需要更改冻结数据保留期、公开 API、历史迁移序列或正式评审身份范围的方案，先在此记录所需产品决定，再独立推进其他任务。

## 目录级耦合的后续验证

`--graph` 的 `domainGraph` 汇总从每个领域到其他领域的文件引用数。文件级同步初始化环为零。仍有 21 个目录通过不同文件间接互引：修改一个契约时，应沿具体边寻找调用方。该项仍开放，本轮对已拆出的反向路径设立单独门禁。

| 优先检查的交互 | 业务约束与完成条件 |
| --- | --- |
| `knowledge/method-replays`、`knowledge/rule-case-evidence` 读取工单，工单又需 `knowledge/task-rules` | 后续规则变更时核对只读工单投影是否必须依赖命令模块，保留范围过滤、历史回放与冻结版本。 |
| `requirements` 写草稿，`drafts/milestones` 使用 `requirements/page-code` | 页面编码随再确认变化。只有历史编码、复用和批量回滚有同一份契约时才移动该所有权。 |
| `auth` 使用隔离站路由策略，`isolation` 使用会话与项目范围 | 身份解析与主机分流随请求运行，不同身份的 Cookie、代理路径、令牌撤销与冻结版本须先由既有测试覆盖。 |

构建观察：同一工具链下评审入口 JS 的 gzip 体积由 47.15 kB 变为 46.88 kB，主入口由 49.94 kB 变为 50.11 kB。Vite 仍报告大于 500 kB 的分块，例如 Mermaid 的 ELK 布局块约 1,501 kB（gzip 467 kB）。Mermaid 在实际渲染图表时动态加载。进一步拆包前用包含图表的真实页面衡量首次渲染与重复打开成本。
