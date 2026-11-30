# Architecture Governance Backlog

Remaining items prioritized for future autonomous refactoring passes (each must pass the Deletion Test and ship with caller migration + tests):

## Ready for Future Passes
1. **Remaining `LEGACY_OVER_900_LOC` UI Files (11 Web / 9 Server)**
   - Next cleanest Web candidates: `App.tsx` (988 LOC), `WorkOrderDetailView.tsx` (1,133 LOC), `DevCollabPage.tsx` (1,242 LOC), `CreateWorkOrderModal.tsx` (1,264 LOC), `ReviewSidebar.tsx` (1,333 LOC), `RequirementFormModal.tsx` (1,371 LOC), `PrdReader.tsx` (1,375 LOC), `PageGraphPage.tsx` (1,408 LOC).
   - Next cleanest Server candidates: `modules/annotations/routes.ts` (1,048 LOC), `modules/mcp/handlers/work-order-handlers.ts` (1,063 LOC), `modules/dev-collab/routes.ts` (1,094 LOC), `modules/work-orders/attachments-and-polish.ts` (1,097 LOC).
2. **Remaining `FROM projects WHERE` Query Audit**
   - Several routes (`builtin-ai/routes.ts`, `attachments-and-polish.ts`, `projects/routes.ts`) select extra columns (`company`, `summary`, `brand_color`, `public_domain`). Only consolidate if a richer `resolveActiveProjectDetails` genuinely reduces complexity without hiding SQL intent.
3. **Retire `FlowRulesSection.tsx` Compatibility Stub**
   - Once `v213-review-blockers.test.ts` is updated to test the current `PageSpecEditorDrawer` delete path directly, delete the remaining 42-line `FlowRulesSection.tsx` file completely.

## Needs Product / Breaking-Change Decision (Deferred)
- **Split `apps/server/src/db/migrations.ts` (1,804 LOC) & `schema.ts` (1,125 LOC)**: Touch only when adding new schema versions to keep git blame clean.
- **`apps/web/src/lib/api-types.ts` (1,234 LOC)**: Pure type definitions; split by domain only when shared contracts move to `@persim/shared`.
