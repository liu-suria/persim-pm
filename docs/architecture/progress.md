# Persim PM Architecture Convergence Progress

> Baseline: `main` `a434d8a` (v1.2.9) → Waves 1–3 merged cleanly into `main`.

## Quantitative Scorecard

| Metric | Baseline (`a434d8a`) | Current (Wave 3) | Delta |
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
