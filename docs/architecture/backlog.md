# Architecture Governance Backlog

Remaining 15 files in `LEGACY_OVER_900_LOC` (6 Server, 9 Web) and lower-priority cleanups for future passes:

## Remaining Server Candidates (6 files)
- `apps/server/src/modules/mcp/handlers/work-order-handlers.ts` (1,063 LOC) — split read/relay handlers vs write/transition handlers
- `apps/server/src/modules/drafts/service.ts` (1,154 LOC) — split milestone confirmation vs draft CRUD
- `apps/server/src/modules/dev-collab/dev-gateway-service.ts` (1,220 LOC) — split markdown rendering vs SQL queries
- `apps/server/src/modules/builtin-ai/core.ts` (1,224 LOC) — split LLM transport/config vs response normalizers
- `apps/server/src/db/schema.ts` (1,125 LOC) & `migrations.ts` (1,804 LOC) — deferred until next schema era

## Remaining Web Candidates (9 files)
- `apps/web/src/pages/work-orders/WorkOrderDetailView.tsx` (1,133 LOC)
- `apps/web/src/lib/api-types.ts` (1,234 LOC) — pure type declarations
- `apps/web/src/pages/DevCollabPage.tsx` (1,242 LOC)
- `apps/web/src/pages/work-orders/CreateWorkOrderModal.tsx` (1,264 LOC)
- `apps/web/src/review-site/ReviewSidebar.tsx` (1,333 LOC)
- `apps/web/src/pages/SkillsLibraryPage.tsx` (1,336 LOC)
- `apps/web/src/pages/requirements-workspace/RequirementFormModal.tsx` (1,371 LOC)
- `apps/web/src/review-site/PrdReader.tsx` (1,375 LOC)
- `apps/web/src/pages/PageGraphPage.tsx` (1,408 LOC)

## Cross-Cutting Candidates
- Centralize `process.env` reads across `apps/server/src` (currently 21 files) into a typed `utils/env.ts` registry when adding new env flags.
- Retire the remaining 42-line `apps/web/src/review-site/FlowRulesSection.tsx` stub once `v213-review-blockers.test.ts` targets `PageSpecEditorDrawer` directly.
