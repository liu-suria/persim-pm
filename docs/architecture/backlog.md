# Architecture Governance Backlog

Items prioritized for future autonomous refactoring passes (each must pass the Deletion Test and ship with caller migration + tests):

## High Value / Ready for Next Pass
1. **Decompose `AnnotationDrawer.tsx` (1,016 LOC)**
   - Extract `annotation-utils.ts` (`parsePinFromAnchor`, `normalizeReviewAnnotation`, `matchesSelection`) and migrate `useReviewSiteModel.ts` + `PrdReader.tsx` off importing from the drawer UI component.
   - Extract `AnnotationComposerForm` sub-component to bring `AnnotationDrawer.tsx` well below 800 LOC and remove from `LEGACY_OVER_900_LOC`.
2. **Decompose `DictionariesTab.tsx` (921 LOC) & `StatusConfigTab.tsx` (1,259 LOC)**
   - Extract static color palettes / section definitions and individual config card editors where cohesive.
3. **Server `resolveProject` Lookup Audit**
   - 26 server files query `FROM projects WHERE (id = ? OR slug = ?)` with subtly different filters (some exclude `deleted_at IS NOT NULL`, some exclude `archived`, some allow archived read-only).
   - Standardize onto `apps/server/src/utils/primitives.ts` helpers (`resolveActiveProject`, `resolveReadableProject`) after verifying exact 404/403 contracts per route.
4. **Server JSON Parsing Helpers Consolidation**
   - ~9 server modules define local `parseJsonStringArray` / `safeParseJson` helpers; converge identical ones into `apps/server/src/utils/primitives.ts` without changing malformed-JSON fallback semantics.
5. **Retire `FlowRulesSection.tsx` Compatibility Stub**
   - Once `v213-review-blockers.test.ts` is updated to test the current `PageSpecEditorDrawer` delete path directly, delete the remaining 42-line `FlowRulesSection.tsx` file completely.

## Needs Product / Breaking-Change Decision (Deferred)
- **Split `apps/server/src/db/migrations.ts` (1,804 LOC) & `schema.ts` (1,125 LOC)**: Low runtime risk if split by version era (`migrations/v1.ts`, `migrations/v2.ts`), but touch only when adding new schema versions to keep git blame clean.
- **`apps/web/src/lib/api-types.ts` (1,234 LOC)**: Pure type definitions; consider splitting by domain (`api-types/review.ts`, `api-types/work-orders.ts`) only if shared contracts move to `@persim/shared`.
