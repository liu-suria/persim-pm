# Persim PM Architecture Guide

> Living engineering blueprint for **Persim PM** (`persim-pm`). Designed for human maintainers and parallel AI coding Agents.

## 1. Monorepo Layout

| Workspace | Package | Responsibility |
| --- | --- | --- |
| `packages/shared` | `@persim/shared` | Framework-free DTO types, UI library contracts, text diff (`computeLineDiff`), endpoint slot helpers. |
| `apps/server` | `@persim/server` | Single-process Fastify + `node:sqlite` (WAL) API server, MCP servers (`/mcp`, `/dev-mcp`), Formal Review Site host isolation, background workers. |
| `apps/web` | `@persim/web` | React 19 + Vite + Tailwind workbench SPA and Formal Review Site SPA. |

## 2. Server Bounded Contexts (6 Domains)

Fastify composes cross-domain route registrations in the [domain registry](apps/server/src/modules/registry.ts). A domain may register its own subroutes. Changes to a workflow belong to its domain so they can proceed independently of `app.ts`.

1. **`platform`** — Auth & sessions (`auth/`), users, workbench standards, system settings/backup/diagnostics (`system/`), digest, readonly archive & audit logs, AI budget, outbound webhooks, notifications, ops, favicon, async jobs.
2. **`project-core`** — Projects (`projects/`), portable bundles & template skeletons, project config & status dictionaries (`project-config/`), domain provisioning, lifecycle, endpoint consistency.
3. **`requirements-and-docs`** — Requirements & QA cases (`requirements/`), external document import, working drafts & page files (`drafts/`), page graph (`page-graph/`), versions, manuals, search & `Cmd+K` command palette, todos.
4. **`templates-and-skills`** — Prompts & work-order briefs (`prompts/`), industry prototype templates (`templates/`), per-endpoint UI libraries & starter kits (`ui-library/`), stage-matched product rules (`knowledge/`, `packages/shared/src/task-rules.ts`), source import and readiness scoring (`skills/`).
5. **`review-and-collab`** — Work orders (`work-orders/`), annotations & clustering (`annotations/`), formal review site (`review/`), developer collaboration & gateway (`dev-collab/`).
6. **`ai-and-mcp`** — Built-in LLM client (`builtin-ai/`), AI governance & lint guards (`ai-governance/`), MCP product/dev servers & device pairing (`mcp/`).

## 3. Shared Server Primitives (Use — Never Re-Implement)

- **System Settings**: [`apps/server/src/utils/system-settings.ts`](apps/server/src/utils/system-settings.ts) — `getJsonSystemSetting`, `setJsonSystemSetting`, `getRawSystemSetting`, `setRawSystemSetting`, `readAllSystemSettings`. Never write ad-hoc SQL against `system_settings`.
- **Common Primitives**: [`apps/server/src/utils/primitives.ts`](apps/server/src/utils/primitives.ts) — `resolveActiveProject`, `resolveAnyProject`, `safeJsonParse`, `clampInt`, `csvEscapeCell`, `buildCsvDocument`.
- **Transactions**: `runTransaction(db, () => ...)` in `apps/server/src/db/connection.ts`.
- **Audit Logging**: `logAudit(db, ...)` in `apps/server/src/utils/crypto.ts`.
- **Outbound HTTP**: `outbound.fetch(...)` in `apps/server/src/utils/outbound.ts` (SSRF-safe + proxy-aware).

## 4. Non-Negotiable Security & Engineering Invariants

1. **Canonical Path Decisions**: Any hook/guard inspecting a request path MUST call `routedPath(request)` from `modules/isolation/route-policy.ts`, NEVER raw `request.url`. Enforced by `tests/v2161-routed-path-policy.test.ts`.
2. **Route Policy Coverage**: Every new Fastify route MUST match a policy in `modules/isolation/route-policy.ts` and be pinned in `tests/fixtures/route-policy-snapshot.json` via:
   ```bash
   UPDATE_ROUTE_POLICY_SNAPSHOT=1 npx --workspace=@persim/server tsx --test tests/v2713-route-policy-coverage.test.ts
   ```
3. **Project Scope & Ownership**: Whenever a project-scoped route accepts a child ID (e.g., `endpointId`, `pageId`, `annotationIds`), always verify `WHERE id = ? AND project_id = ?`.
4. **Archive Immutability**: Archived projects (`status = 'archived'`) are strictly read-only across both `/api/projects/:id/...` and flat entity routes.
5. **Architecture Ratchet**: Enforced by `tests/architecture-invariants.test.ts` — no new files > 900 LOC and no new raw `system_settings` SQL outside `utils/system-settings.ts`.

## 5. Domain ownership on the mainline

The knowledge domain resolves effective rules for a project and stage. Work-order briefs, readiness scoring and the rule editor read that same selection. Source imports create drafts for analysis and human approval. Project materials live in `materials/`; intake, outcomes, execution handoffs and proposal rounds use the existing project and work-order ownership contracts.

Synchronous runtime imports must be acyclic. Shared contracts cross workspaces through `@persim/shared`. The architecture CLI and invariant tests use one AST graph. TypeScript imports erased by the transform count as type edges. Production reachability includes lazy imports and worker module URLs. Run `node tools/architecture/check.mjs --graph` to inspect file edges and the server domain projection. Run it with `--duplicates` for cross-file matching function bodies to review. The detailed ownership map and decision history are in [docs/architecture](docs/architecture/README.md).

## 6. Standard Verification Pipeline

```bash
npm run architecture:check
npm run typecheck
npm run build
npm --workspace=@persim/server test
```
