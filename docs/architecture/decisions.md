# Architecture Decision Records (ADRs)

## ADR-001: Zero Circular Import Dependencies as a CI-Enforced Invariant
- **Context**: 5 circular import SCCs (1 Web, 4 Server involving 14 files) accumulated when lower-level utilities (`target-scope.ts`, `visibility.ts`, `snapshot-rows.ts`, `brief-rule-sections.ts`, `lint-guards.ts`, `BrandTab.tsx`) imported TypeScript interfaces back from higher-level orchestrators/routes.
- **Decision**: Apply Interface Segregation (define narrow structural contracts like `IssueScopeTarget`, `AnnotationScopeTarget`, `BriefRuleSelection` in the consumer) and sink shared domain types (`Snapshot`, `Manifest`, `TriSiteBrandPageProps`, `DraftLintIssue`) to leaf/shared modules. Enforce **0 SCCs** via Tarjan's algorithm in `apps/server/tests/architecture-invariants.test.ts`.
- **Consequence**: Module dependency graph is a strict DAG across `packages/shared`, `apps/web`, and `apps/server`, enabling safe parallel Agent edits and predictable tree-shaking.

## ADR-002: Single Canonical Editor for Page Spec & Flow Rules
- **Context**: `MobilePageSpecPanel.tsx` (1,158 LOC) maintained 3 parallel inline editors alongside `PageSpecEditorDrawer.tsx`, while `FlowRulesSection.tsx` kept 850 LOC of retired UI.
- **Decision**: Converge all page spec/rule/notification editing onto `PageSpecEditorDrawer.tsx` and canonical `NOTIFICATION_CHANNEL_LABELS` in `@persim/shared`. Delete retired UI immediately instead of keeping parallel implementations.
- **Consequence**: -1,233 net LOC in Batch 1; edits to page spec schema or notification channels now require a single logical change.

## ADR-003: Pure Domain Algorithms Must Not Live Inside Modal/Drawer UI Components
- **Context**: `QuickJumpPalette.tsx`, `usePrototypeStageModel.ts`, and `MobileStoryboardView.tsx` imported `normalizePageEntries` from `HistoryVersionCompareModal.tsx` (959 LOC), coupling non-modal views to modal code and inflating the initial `ReviewSiteApp` chunk.
- **Decision**: Extract pure data/alignment helpers into framework-free `.ts` modules (e.g., `page-entry-alignment.ts`) and migrate callers directly to the canonical module.
- **Consequence**: Clear UI vs. pure-logic boundary and immediate bundle size win (-17.7 kB on `ReviewSiteApp`).
