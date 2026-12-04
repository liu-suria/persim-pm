# 1.2.32 之后的全库扫描（2026-12-04）

基于 `v1.2.32`（872dc16）。方法与工具见 [README](README.md) 的“核对重复实现”。

## 机器可查的结果
- 重复函数体：743 个生产文件、5866 个函数体，候选组 0。
- 领域循环依赖：`tools/architecture/domain-cycles.mjs` 无新增（与基线一致）。
- 超过 900 行的文件：0。
- 超过 600 行的文件有 69 个，超过 800 行的有 25 个。行数上限 900 已经挡住了继续膨胀，但大量文件贴着上限，说明拆分只是做到“不超线”，没有按职责拆成深模块。

## 下一轮候选（按领域，与 `NEXT_SESSION_PROMPT.md` 那一批不重叠的排在前面）
1. 工单领域：`work-orders/routes.ts`（854）、`brief/work-order-brief.ts`（861）、`attachments-and-polish.ts`（822），前端 `CreateWorkOrderModal.tsx`（896）、`WorkOrderDetailView.tsx`（845）。先画出工单状态、附件、简报三块的数据所有权，再按职责切分。附件部分与“回收站竞态”修复相邻，要等那一批合入后再做。
2. 项目设置页：`StatusConfigTab.tsx`（862）、`DevAccessTab.tsx`（832）、`StyleKitTab.tsx`（813）、`EndpointsTab.tsx`（839，产品端形态改动后再做）。检查这几个标签页是否各自实现了表单状态、保存与冲突提示，是否可以共用一套设置表单模型。
3. 原型舞台：`FlowCanvas2D.tsx`（886）、`FlowStoryboardCanvas.tsx`（857）、`usePrototypeStageModel.ts`（854）。两种画布的视口、选择、缩放逻辑是否各写一份。
4. 评审站：`ReviewSidebar.tsx`（876）、`ProjectHomeView.tsx`（869）、`PrdReader.tsx`（850）、`useReviewSiteModel.ts`（834）。批注来源过滤（受限成员不看未发布草稿）落地后再动。
5. 其他：`lifecycle/routes.ts`（829）、`page-graph/graph-queries.ts`（826）、`ui-library/starter-kit.ts`（827）、`project-config/dictionaries.ts`（804）、`WorkbenchApp.tsx`（829）、`DevCollabPage.tsx`（856）、`PageGraphPage.tsx`（804）、`RequirementFormModal.tsx`（809）。`migrations/steps-2026-11a.ts`（862）是历史迁移，只增不改，不拆。

## 并行约束
- 端到端测试固定占用 4300/5300 端口，开跑前会结束占用这两个端口的进程。两个会话同时跑端到端测试会互相杀掉对方的测试服务，所以治理批次按顺序排，不与修复批次同时进入验证阶段。
