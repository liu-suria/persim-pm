# Persim PM Architecture Convergence Progress

> Branch: `refactor/arch-convergence-v130` (isolated worktree from `main` `a434d8a`, v1.2.9)

## Quantitative Scorecard

| Metric | Baseline (`main` `a434d8a`) | Current (`refactor/arch-convergence-v130`) | Delta |
| --- | ---: | ---: | ---: |
| Circular Import SCCs (`packages/shared`) | 0 | **0** | — |
| Circular Import SCCs (`apps/web`) | 1 | **0** | **-1 (100% cleared)** |
| Circular Import SCCs (`apps/server`) | 4 (14 files involved) | **0** | **-4 (100% cleared)** |
| `LEGACY_OVER_900_LOC` Allowlist Files | 27 | **23** | **-4 files** |
| Enforceable Architecture Ratchets | 3 | **5** | **+2 CI gates** |
| Net Lines Deleted (Batches 1–3) | — | **-1,409 net LOC** | Dead UI & duplicate modals removed |

## Completed Batches

### Batch 1 (`263d0ea`) — Canonical Spec Editor, Dead UI Deletion & Shared Notification Channel Labels
- Consolidated `NOTIFICATION_CHANNEL_LABELS` & `getNotificationChannelLabel` into `packages/shared/src/flow-rules.ts`.
- Deleted 850 lines of retired dead UI in `apps/web/src/review-site/FlowRulesSection.tsx` (preserving only the tested `deleteReviewFlowRule` helper).
- Deleted 3 duplicated inline editors in `apps/web/src/review-site/MobilePageSpecPanel.tsx` (~1,158 → ~470 LOC) and unified all edit paths onto `PageSpecEditorDrawer`.
- Removed `MobilePageSpecPanel.tsx` from `LEGACY_OVER_900_LOC` (27 → 26).
- Net diff: **-1,233 LOC**.

### Batch 2 (`a905df8`) — Zero Circular Import Dependencies Monorepo-Wide
- Eliminated all 5 remaining circular import SCCs (1 Web, 4 Server) via Interface Segregation and leaf type sinking with zero wrapper files:
  - Web: `TriSiteBrandPage.tsx <-> BrandTab.tsx` → moved `TriSiteBrandPageProps` into `BrandTab.tsx` and re-exported.
  - Server lint: `lint-guards.ts <-> drafts/lint.ts` → imported `DraftLintIssue` directly from `@persim/shared`.
  - Server prompts: `brief-rule-sections.ts <-> work-order-brief.ts` → defined narrow `BriefRuleSelection` in `brief-rule-sections.ts`.
  - Server review: `snapshot-content.ts <-> snapshot-rows.ts <-> review-relations.ts` → sunk `Snapshot`/`Manifest`/`FrozenCatalog` types into `snapshot-rows.ts`.
  - Server scope/notifications: 7-file SCC (`visibility.ts`/`target-scope.ts` -> `dev-collab/routes.ts`/`work-order-pipeline.ts`) → defined narrow structural interfaces `IssueScopeTarget` & `AnnotationScopeTarget` in `target-scope.ts`.

### Batch 3 (`56f7d98`) — Decompose High-Cohesion Oversized UI Modules & Delete Stale Duplicate Modal
- Deleted dead 245-line duplicate `PageLineageModal` copy from `apps/web/src/pages/requirements-workspace/EditPageModal.tsx` (canonical implementation already lives in `PageLineageModal.tsx`).
- Split `CreatePageModal` out of `EditPageModal.tsx` (1,161 → 383 LOC + `CreatePageModal.tsx` 536 LOC).
- Extracted pure 243-LOC `apps/web/src/review-site/page-entry-alignment.ts` from `HistoryVersionCompareModal.tsx` (959 → 733 LOC) and migrated all 3 non-modal callers (`QuickJumpPalette`, `usePrototypeStageModel`, `MobileStoryboardView`), reducing `ReviewSiteApp` bundle chunk by ~17.7 kB.
- Extracted `apps/web/src/pages/project-settings/spec-field-presets.tsx` from `SpecsTab.tsx` (931 → 780 LOC).
- Removed 3 files from `LEGACY_OVER_900_LOC` (26 → 23).

### Batch 4 (Current) — Enforceable Architecture Ratchets, Living Governance Docs & Full Verification
- Added Tarjan SCC **zero circular import** ratchet across `packages/shared/src`, `apps/web/src`, and `apps/server/src` in `apps/server/tests/architecture-invariants.test.ts`.
- Added **single source of truth** ratchet forbidding duplicate `NOTIFICATION_CHANNEL_LABELS` in `apps/web/src`.
- Established `docs/architecture/{progress,decisions,backlog}.md`.
- Verified full `npm run typecheck && npm run build` and full `@persim/server` test suite (728+ tests, 100% pass).
