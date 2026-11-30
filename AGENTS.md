# AGENTS.md — Multi-Agent Engineering Contract

This repository is engineered for **high-throughput, parallel multi-Agent development**. Follow these rules before editing any file.

## 1. Parallel Ownership Boundaries

To avoid merge conflicts when multiple Agents work simultaneously:
- **Never add route registrations directly to `apps/server/src/app.ts`**. Register them inside the appropriate domain section of [`apps/server/src/modules/registry.ts`](apps/server/src/modules/registry.ts).
- **Prefer adding a new cohesive route/service file** (< 400 LOC) inside the target domain folder (`apps/server/src/modules/<domain>/`) rather than appending to an existing > 600 LOC file.
- Preserve the acyclic runtime-import graph. Import shared contracts through `@persim/shared`. Follow the [domain ownership map](docs/architecture/README.md) when changing a workflow.
- Match project rules through the knowledge domain’s existing rule selector. Autopilot, briefs and handoffs share its result.
- **Keep `packages/shared` framework-free** (zero Node/DOM/Fastify/React imports).

## 2. Mandatory Primitives

- Read/write `system_settings` ONLY via `apps/server/src/utils/system-settings.ts`.
- Resolve projects, parse JSON safely, clamp integers, and export CSV via `apps/server/src/utils/primitives.ts`.
- Perform external HTTP requests ONLY via `outbound.fetch` (`apps/server/src/utils/outbound.ts`).
- Inspect request paths in hooks/guards ONLY via `routedPath(request)` (`apps/server/src/modules/isolation/route-policy.ts`).
- Typed SQLite `run(...params)` arrays MUST be `Array<string | number | null>` (not `unknown[]`).

## 3. Adding a New API Route Checklist

1. Implement the route in `apps/server/src/modules/<domain>/<feature>-routes.ts`.
2. Register it in `apps/server/src/modules/registry.ts`.
3. Ensure it matches the right policy in `apps/server/src/modules/isolation/route-policy.ts`.
4. Update the route-policy snapshot:
   ```bash
   UPDATE_ROUTE_POLICY_SNAPSHOT=1 npx --workspace=@persim/server tsx --test tests/v2713-route-policy-coverage.test.ts
   ```
5. Add an integration test in `apps/server/tests/` covering happy path, auth/ownership check, and edge cases.

## 4. Pre-Commit Verification Gate

Before committing, always pass:
```bash
npm run architecture:check && npm run typecheck && npm run build && npm --workspace=@persim/server test
```
All architecture invariant tests (`tests/architecture-invariants.test.ts`, `tests/v2161-routed-path-policy.test.ts`, `tests/v2713-route-policy-coverage.test.ts`) must remain 100% green.
