# Persim PM Architecture Convergence Progress

> Branch: `refactor/arch-convergence-v130` (isolated worktree from `main` `a434d8a`, v1.2.9)

## Quantitative Scorecard

| Metric | Baseline (`main` `a434d8a`) | Current (`refactor/arch-convergence-v130`) | Delta |
| --- | ---: | ---: | ---: |
| Circular Import SCCs (`packages/shared`) | 0 | **0** | — |
| Circular Import SCCs (`apps/web`) | 1 | **0** | **-1 (100% cleared)** |
| Circular Import SCCs (`apps/server`) | 4 (14 files involved) | **0** | **-4 (100% cleared)** |
| `LEGACY_OVER_900_LOC` Allowlist Files | 27 | **20** | **-7 files (-26%)** |
| Enforceable Architecture Ratchets | 3 | **5** | **+2 CI gates** |
| Full Server Test Suite | 726 / 726 | **728 / 728** | **100% pass (0 regressions)** |

## Completed Batches

### Wave 1
- **Batch 1 (`263d0ea`)** — Canonical `NOTIFICATION_CHANNEL_LABELS` in `@persim/shared`; deleted 850 LOC retired `FlowRulesSection.tsx` UI; unified `MobilePageSpecPanel.tsx` (1,158 → 470 LOC) onto `PageSpecEditorDrawer`; removed from `LEGACY_OVER_900_LOC` (27 → 26).
- **Batch 2 (`a905df8`)** — Eliminated all 5 circular import SCCs (1 Web, 4 Server) via Interface Segregation and leaf type sinking with zero wrapper files.
- **Batch 3 (`56f7d98`)** — Deleted dead 245-line duplicate `PageLineageModal` from `EditPageModal.tsx`, split out `CreatePageModal.tsx` (1,161 → 383 LOC), extracted pure `page-entry-alignment.ts` from `HistoryVersionCompareModal.tsx` (959 → 733 LOC, -17.7 kB on `ReviewSiteApp`), extracted `spec-field-presets.tsx` from `SpecsTab.tsx` (931 → 780 LOC); `LEGACY_OVER_900_LOC` 26 → 23.
- **Batch 4 (`5d8011f`)** — Added CI-enforced Tarjan SCC zero-circular-import ratchet + single-source notification channel label ratchet in `apps/server/tests/architecture-invariants.test.ts`; established `docs/architecture/{progress,decisions,backlog}.md`.

### Wave 2
- **Batch 5 (`64cabee`)** — Decomposed 3 more oversized UI files:
  - `AnnotationDrawer.tsx` (1,016 → 835 LOC): extracted pure `annotation-utils.ts` (migrated `useReviewSiteModel.ts` & `PrdReader.tsx`) + `AnnotationComposerForm.tsx`.
  - `DictionariesTab.tsx` (921 → 709 LOC): extracted `DictionaryListEditors.tsx`.
  - `StatusConfigTab.tsx` (1,259 → 879 LOC): extracted pure `status-config-presets.ts` + `StatusItemFineTuningDrawer.tsx`.
  - Removed all 3 from `LEGACY_OVER_900_LOC` (23 → 20).
- **Batch 6 (`862f47d`)** — Server canonical primitives consolidation:
  - Added canonical `parseJsonArray` & `parseJsonStringArray` in `apps/server/src/utils/json.ts` (re-exported from `utils/primitives.ts`).
  - Removed duplicate array parsers in `lifecycle/routes.ts`, `manuals/routes.ts`, and `work-orders/work-order-pipeline.ts`.
  - Migrated identical active project lookups in `lifecycle/routes.ts`, `endpoints/consistency-routes.ts`, and `favicon/routes.ts` to `resolveActiveProject`.
