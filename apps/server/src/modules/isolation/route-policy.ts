import { CONFIG_ADMINS, CONTRACT_EDITORS, PRODUCT_EDITORS, WORKBENCH_ROLES, type WorkbenchUserRole } from '@persim/shared';

/**
 * Single source of truth for "who may call which route from where".
 *
 * Both the Formal Review Site host-isolation guard and the workbench auth hook read this
 * table, so a new review-site endpoint can no longer be allowed by one and forgotten by the
 * other (the v2.7.3 spec-PATCH 401 bug).
 *
 * - `review`: reachable on a Formal Review Site host. `'project'` additionally requires the
 *   project captured by the pattern (group 1 = id or slug, or a page id for `projectFrom:
 *   'page'`) to be the host's project; `'any'` skips that check (the route enforces it).
 * - `auth`: principal accepted when PERSIM_AUTH=1 (workbench sessions are considered only on the workbench host).
 *     public          – no session needed (route may do its own token auth)
 *     guestOrMember   – valid guest link cookie or enabled project member cookie
 *     member          – enabled project member cookie
 *     memberOrDevToken– member cookie or a project dev token (Bearer / ?token=)
 *     workbench       – workbench session only (default for unlisted /api routes)
 * - `workbenchRoles`: when set, a workbench session must also hold one of these roles.
 */
export type RoutePrincipal = 'public' | 'guestOrMember' | 'member' | 'memberOrDevToken' | 'workbench';

export interface RoutePolicy {
  id: string;
  /** Upper-case HTTP methods; `'*'` = any. GET implies HEAD. */
  methods: readonly string[] | '*';
  pattern: RegExp;
  review: false | 'any' | 'project';
  projectFrom?: 'param' | 'page';
  auth: RoutePrincipal;
  workbenchRoles?: readonly WorkbenchUserRole[];
}

const ANY = '*' as const;
const P = '([^/]+)';
const proj = (suffix: string) => new RegExp(`^/api/projects/${P}/${suffix}$`);

export const ROUTE_POLICIES: readonly RoutePolicy[] = [
  // ── Infrastructure / self-authenticating endpoints ──────────────────────────
  { id: 'health', methods: ANY, pattern: /^\/api\/health$/, review: 'any', auth: 'public' },
  { id: 'favicon', methods: ANY, pattern: /^\/api\/favicon$/, review: 'any', auth: 'public' },
  { id: 'site-context', methods: ['GET'], pattern: /^\/api\/site-context$/, review: 'any', auth: 'public' },
  { id: 'domain-challenge', methods: ['GET'], pattern: /^\/api\/domain-challenge$/, review: 'any', auth: 'public' },
  { id: 'skill-workbench', methods: ANY, pattern: /^\/api\/skills\/shishi-workbench\/SKILL\.md$/, review: false, auth: 'public' },
  { id: 'workbench-mcp-connector', methods: ['GET'], pattern: /^\/api\/workbench\/mcp-connector\.mjs$/, review: false, auth: 'public' },
  { id: 'device-pairing-public', methods: ['POST'], pattern: /^\/api\/device\/(?:start|exchange)$/, review: false, auth: 'public' },
  { id: 'device-pairing-workbench', methods: ['GET', 'POST'], pattern: /^\/api\/device\/(?:authorize|credentials(?:\/[^/]+\/revoke)?)$/, review: false, auth: 'workbench' },
  { id: 'workbench-auth', methods: ANY, pattern: /^\/api\/auth(?:\/.*)?$/, review: false, auth: 'public' },
  { id: 'ops-entry', methods: ANY, pattern: /^\/api\/ops\/(?:issue-session|diagnose|enter)$/, review: false, auth: 'public' },
  { id: 'dev-api', methods: ANY, pattern: /^\/api\/dev(?:\/.*)?$/, review: 'any', auth: 'public' },
  { id: 'product-mcp', methods: ANY, pattern: /^\/mcp(?:\/.*)?$/, review: false, auth: 'public' },
  { id: 'dev-mcp', methods: ANY, pattern: /^\/dev-mcp$/, review: 'any', auth: 'public' },

  // ── Review site session lifecycle ───────────────────────────────────────────
  { id: 'review-login', methods: ANY, pattern: proj('review-login'), review: 'project', projectFrom: 'param', auth: 'public' },
  { id: 'review-logout', methods: ANY, pattern: proj('review-logout'), review: 'project', projectFrom: 'param', auth: 'public' },
  { id: 'review-password', methods: ['POST'], pattern: proj('review-password'), review: 'project', projectFrom: 'param', auth: 'member' },

  // ── Review content (guest links may read) ───────────────────────────────────
  { id: 'review-data', methods: ['GET'], pattern: proj('review-data'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'review-content', methods: ['GET'], pattern: proj('review-(?:pages|requirements)/[^/]+/.+'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'shared-assets-read', methods: ['GET'], pattern: proj('shared/[^/]+/.+'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'endpoint-theme', methods: ['GET'], pattern: proj('endpoints/[^/]+/theme\\.css'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'endpoint-design-md', methods: ['GET'], pattern: proj('endpoints/[^/]+/design\\.md'), review: 'project', projectFrom: 'param', auth: 'memberOrDevToken' },
  { id: 'annotations', methods: ['GET', 'POST'], pattern: proj('annotations'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'annotation-comments-read', methods: ['GET'], pattern: proj('annotations/[^/]+/comments'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'annotation-comments-write', methods: ['POST'], pattern: proj('annotations/[^/]+/comments'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'dev-issues-read', methods: ['GET'], pattern: proj('review-dev-issues'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },

  // ── Review actions (project members only) ───────────────────────────────────
  { id: 'review-spec-patch', methods: ['PATCH'], pattern: proj('review-pages/[^/]+/spec'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'review-change-items-patch', methods: ['PATCH'], pattern: proj('review-pages/[^/]+/change-items'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'review-status', methods: ['POST', 'PATCH'], pattern: proj('review-status'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'annotation-item', methods: ['PATCH', 'DELETE'], pattern: proj('annotations/[^/]+'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'review-notifications', methods: ['GET'], pattern: proj('review-notifications'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'review-notifications-read-all', methods: ['POST'], pattern: proj('review-notifications/read-all'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'review-notification-read', methods: ['POST'], pattern: proj('review-notifications/[^/]+/read'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'verdict-processing', methods: ['POST'], pattern: proj('verdicts/[^/]+/(?:handle|to-work-order)'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'finalization-preview', methods: ['GET'], pattern: /^\/api\/requirements\/[^/]+\/confirm-all\/preview$/, review: false, auth: 'workbench' },
  { id: 'verdicts', methods: ['GET', 'POST'], pattern: proj('verdicts'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'dev-issues-create', methods: ['POST'], pattern: proj('review-dev-issues'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'dev-issue-item', methods: ['PATCH'], pattern: proj('review-dev-issues/[^/]+'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'dev-prompt', methods: ['GET', 'POST'], pattern: proj('review-dev-prompt'), review: 'project', projectFrom: 'param', auth: 'member' },
  // Like sign-out, revoking one's own tokens checks the caller's credential in the handler, so it also
  // works while the project is in the trash (ADR-020).
  { id: 'dev-token-revoke', methods: ['POST'], pattern: proj('review-dev-token/revoke'), review: 'project', projectFrom: 'param', auth: 'public' },
  { id: 'agent-guide', methods: ['GET'], pattern: proj('review-agent-guide'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'agent-token-rotate', methods: ['POST'], pattern: proj('review-agent-token/rotate'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'push-channel', methods: ['GET', 'PUT'], pattern: proj('review-push-channel'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'push-channel-test', methods: ['POST'], pattern: proj('review-push-channel/test'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'workbench-contract-create', methods: ['POST'], pattern: proj('contracts'), review: false, auth: 'workbench', workbenchRoles: CONTRACT_EDITORS },
  { id: 'workbench-contract-edit', methods: ['PATCH', 'DELETE'], pattern: /^\/api\/contracts\/[^/]+$/, review: false, auth: 'workbench', workbenchRoles: CONTRACT_EDITORS },
  { id: 'contract-ack', methods: ['POST'], pattern: proj('review-contracts/[^/]+/ack'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'page-graph', methods: ['GET'], pattern: proj('page-graph'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'flow-rules-read', methods: ['GET'], pattern: proj('flow-rules'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'requirement-flows-read', methods: ['GET'], pattern: proj('flows'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'project-flows-read', methods: ['GET'], pattern: proj('project-flows'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'project-flows-write', methods: ['POST', 'PUT', 'DELETE'], pattern: proj('project-flows(?:/[^/]+)?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'requirement-flows-workbench-read', methods: ['GET'], pattern: proj('requirements/[^/]+/flows'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'requirement-flows-workbench-write', methods: ['POST', 'PUT', 'DELETE'], pattern: proj('requirements/[^/]+/flows(?:/(?:clone|bind|[^/]+(?:/nodes/[^/]+/upgrade)?))?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'requirement-flow-canvas-write', methods: ['PUT'], pattern: proj('requirement-flows/[^/]+/canvas'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'flow-rules-create', methods: ['POST'], pattern: proj('flow-rules'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'flow-rules-edit', methods: ['PATCH', 'DELETE'], pattern: proj('flow-rules/[^/]+'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'page-notifications-read', methods: ['GET'], pattern: proj('pages/[^/]+/notifications'), review: 'project', projectFrom: 'param', auth: 'guestOrMember' },
  { id: 'page-notifications-write', methods: ['POST', 'DELETE'], pattern: proj('pages/[^/]+/notifications(?:/[^/]+)?'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'menu-blueprint', methods: ['GET'], pattern: proj('menu-blueprint'), review: 'project', projectFrom: 'param', auth: 'member' },
  { id: 'page-lineage', methods: ['GET'], pattern: /^\/api\/pages\/([^/]+)\/lineage$/, review: 'project', projectFrom: 'page', auth: 'member' },
  { id: 'proto-sync', methods: ['GET'], pattern: proj('proto-sync\\.mjs'), review: 'project', projectFrom: 'param', auth: 'memberOrDevToken' },

  // Shared templates contain no project ownership column.
  { id: 'global-template-write', methods: ['POST', 'PATCH', 'PUT', 'DELETE'], pattern: /^\/api\/(?:prompts|prototype-templates)(?:\/[^/]+)?$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'share-management', methods: ANY, pattern: proj('guest-links'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-intake-capture', methods: ['POST'], pattern: proj('intake'), review: false, auth: 'workbench', projectFrom:'param', workbenchRoles: WORKBENCH_ROLES },
  { id: 'workbench-collaboration', methods: ['POST', 'PATCH', 'DELETE'], pattern: /^\/api\/(?:annotations(?:\/(?!to-work-order$)[^/]+(?:\/comments)?)?|work-orders\/[^/]+\/comments|notifications\/(?:read-all|[^/]+\/read))$/, review: false, auth: 'workbench', workbenchRoles: WORKBENCH_ROLES },
  { id: 'dev-collaboration', methods: ['POST', 'PATCH'], pattern: /^\/api\/(?:projects\/[^/]+\/dev-issues|dev-issues\/[^/]+|contracts\/[^/]+\/ack)$/, review: false, auth: 'workbench', workbenchRoles: CONTRACT_EDITORS },
  { id: 'designer-draft', methods: ['PUT'], pattern: /^\/api\/drafts\/page_html\/[^/]+$/, review: false, auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  // ── Operations (admin only) ─────────────────────────────────────────────────
  { id: 'metrics', methods: ['GET'], pattern: /^\/api\/metrics$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },
  // System-wide data / operations: never for project-scoped or non-admin workbench users.
  { id: 'audit-logs', methods: ANY, pattern: /^\/api\/audit-logs$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },
  { id: 'system-ops', methods: ANY, pattern: /^\/api\/system\/(?:backup|database-backup|full-backup-download|database-restore|db-maintenance|db-health|diagnostics|proxy-test|ai-usage|ai-budget|audit-logs|digest-config|digest\/run|storage(?:\/cleanup-orphans)?|logs|sessions(?:\/(?:revoke-all|[^/]+))?|webhooks(?:\/(?:deliveries(?:\/[^/]+\/retry)?|[^/]+(?:\/test)?))?|update-check|offsite-backup(?:\/(?:test|run))?|manual-cleanup(?:\/[^/]+\/resolve)?)$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },
  { id: 'system-settings-write', methods: ['PATCH', 'PUT', 'POST'], pattern: /^\/api\/system\/settings$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },
  { id: 'integrations', methods: ANY, pattern: /^\/api\/integrations(?:\/.*)?$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },

  { id: 'global-knowledge-write', methods: ['POST'], pattern: /^\/api\/(?:lessons\/[^/]+\/adopt|knowledge\/(?:rules\/)?reset-builtins|knowledge\/rules\/[^/]+\/reset)$/, review: false, auth: 'workbench' },
  { id: 'rule-case-evidence', methods: ['GET'], pattern: proj('rule-case-evidence/[^/]+'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'method-replay-read', methods: ['GET'], pattern: proj('method-replays(?:/[^/]+)?'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'method-replay-write', methods: ['POST', 'PUT'], pattern: proj('method-replays(?:/[^/]+/(?:run|refresh-rules|runs(?:/[^/]+/assessment)?))?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'task-rule-preview', methods: ['GET'], pattern: proj('(?:task-rules|rule-overrides)'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'task-rule-override', methods: ['PUT', 'POST'], pattern: proj('rule-overrides/[^/]+(?:/(?:analyze|confirm))?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'knowledge-rule-write', methods: ['POST', 'PATCH', 'DELETE'], pattern: /^\/api\/(?:knowledge\/rules|knowledge-rules)(?:\/(?!purge-disabled$)[^/]+(?:\/(?:rollback|analyze|confirm))?)?$/, review: false, auth: 'workbench' },
  { id: 'design-references-read', methods: ['GET'], pattern: /^\/api\/design-references(?:\/(?:sources|curated-skills|[^/]+))?$/, review: false, auth: 'workbench' },
  { id: 'design-references-write', methods: ['POST', 'DELETE'], pattern: /^\/api\/design-references(?:\/(?:sources(?:\/[^/]+(?:\/sync)?)?|[^/]+))?$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-design-references-write', methods: ['POST'], pattern: proj('design-references/[^/]+'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'command-search', methods: ['GET'], pattern: /^\/api\/system\/command-search$/, review: false, auth: 'workbench' },
  { id: 'annotation-cluster', methods: ['POST'], pattern: proj('annotations/(?:summarize-and-cluster|batch-to-work-order)'), review: 'project', projectFrom: 'param', auth: 'member', workbenchRoles: CONFIG_ADMINS },
  { id: 'requirement-document-import', methods: ['POST'], pattern: proj('requirements/import-document'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-archive-readonly', methods: ['POST'], pattern: proj('archive-readonly'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-autopilot-readiness', methods: ['GET'], pattern: proj('autopilot-readiness'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'requirement-qa-cases-read', methods: ['GET'], pattern: proj('requirements/[^/]+/qa-cases'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'requirement-qa-cases-write', methods: ['POST', 'PATCH', 'DELETE'], pattern: proj('requirements/[^/]+/(?:qa-cases(?:/[^/]+)?|generate-qa-cases)'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'requirement-polish-definition', methods: ['POST'], pattern: proj('requirements/polish-definition'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'builtin-ai-project-tools', methods: ['POST'], pattern: proj('(?:polish-summary|endpoints/polish-profile|pages/[^/]+/polish-spec|release-logs/polish|specs/extract-candidates)'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'work-order-decision-read', methods:['GET'],pattern:/^\/api\/work-orders\/[^/]+\/decisions$/,review:false,auth:'workbench' },
  { id: 'work-order-proposals', methods:['GET','POST'], pattern:/^\/api\/work-orders\/[^/]+\/proposals$/, review:false, auth:'workbench', workbenchRoles:CONFIG_ADMINS },
  { id: 'work-order-decision-write', methods:['POST'],pattern:/^\/api\/work-orders\/[^/]+\/decisions$/,review:false,auth:'workbench',workbenchRoles:CONFIG_ADMINS },
  { id: 'work-order-execution-read', methods: ['GET'], pattern: /^\/api\/work-orders\/[^/]+\/executions$/, review: false, auth:'workbench' },
  { id: 'work-order-execution-write', methods: ['POST'], pattern: /^\/api\/work-orders\/[^/]+\/executions$/, review: false, auth:'workbench', workbenchRoles:CONFIG_ADMINS },
  { id: 'work-order-delegation-choices', methods: ['GET'], pattern: proj('work-order-delegation'), review:false,auth:'workbench',projectFrom:'param' },
  { id: 'work-order-project-pages', methods: ['GET'], pattern: proj('pages'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'work-order-return-reopen', methods: ['POST'], pattern: /^\/api\/work-orders\/[^/]+\/(?:reopen|rework-with-annotations)$/, review: false, auth: 'workbench' },
  // These workbench collections can name the target project in parsed query/body references.
  { id: 'workbench-project-collections', methods: ANY, pattern: /^\/api\/(?:projects\/trash|annotations(?:\/to-work-order)?|drafts\/[^/]+\/[^/]+(?:\/[^/]+)?|milestones|todos|notifications(?:\/read-all|\/[^/]+\/read)?)$/, review: false, auth: 'workbench' },

  // ── Workbench account management (admin only) ───────────────────────────────
  { id: 'workbench-users', methods: ANY, pattern: /^\/api\/workbench-users(?:\/.*)?$/, review: false, auth: 'workbench', workbenchRoles: ['admin'] },
  { id: 'workbench-standards-read', methods: ['GET'], pattern: /^\/api\/workbench\/standards$/, review: false, auth: 'workbench' },
  { id: 'workbench-standards-write', methods: ['PUT', 'POST'], pattern: /^\/api\/workbench\/standards(?:\/.*)?$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-effective-standards', methods: ['GET'], pattern: proj('effective-standards'), review: 'project', projectFrom: 'param', auth: 'member' },

  // ── Workbench configuration that only admins / PMs may change ───────────────
  { id: 'dev-token-create', methods: ['POST'], pattern: proj('dev-tokens'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'status-configs-write', methods: ['PUT', 'PATCH', 'POST', 'DELETE'], pattern: proj('status-configs(?:/.*)?'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'dictionaries-write', methods: ['PUT', 'PATCH', 'POST', 'DELETE'], pattern: proj('dictionaries(?:/.*)?'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  // Endpoint theme: same editors as the UI library (MCP already enforces this for update_endpoint_theme).
  { id: 'endpoint-style-kit-write', methods: ['PUT', 'PATCH', 'POST', 'DELETE'], pattern: proj('endpoints/[^/]+/style-kit'), review: false, auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  // ADR-025: a deleted endpoint's UI library, kept 90 days; admins and PMs list and download it.
  { id: 'ui-library-archives-read', methods: ['GET'], pattern: proj('ui-library-archives(?:/[^/]+)?'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'ui-library-write', methods: ['PUT', 'PATCH', 'POST', 'DELETE'], pattern: proj('endpoints/[^/]+/ui-library(?:/.*)?'), review: false, auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'members-write', methods: ['PUT', 'PATCH', 'POST', 'DELETE'], pattern: proj('members(?:/.*)?'), review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-spec-edit', methods: ['PATCH', 'PUT'], pattern: proj('specs/[^/]+'), review: false, auth: 'workbench' },
  { id: 'release-notify', methods: ['POST'], pattern: proj('release-notify'), review: false, auth: 'workbench' },
  { id: 'project-delete', methods: ['DELETE'], pattern: /^\/api\/projects\/([^/]+)(?:\/purge)?$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  // v2.7.14: permanently purging a trashed requirement / page (soft delete + restore stay open to the workbench).
  { id: 'trash-purge', methods: ['DELETE'], pattern: /^\/api\/(?:requirements|pages)\/[^/]+\/purge$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },

  // ── v2.7.11 AI governance (workbench only; project scope enforced in auth/project-scope.ts) ──
  { id: 'project-lint-guard-write', methods: ['POST', 'PATCH', 'DELETE'], pattern: /^\/api\/ai-governance\/lint-guards(?:\/[^/]+(?:\/scan-baseline)?)?$/, review: false, auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'ai-governance-policy-write', methods: ['PUT'], pattern: /^\/api\/ai-governance\/projects\/([^/]+)\/policy$/, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'ai-governance-humanize-copy', methods: ['POST'], pattern: /^\/api\/ai-governance\/pages\/[^/]+\/humanize-copy$/, review: false, auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'ai-governance', methods: ANY, pattern: /^\/api\/ai-governance(?:\/.*)?$/, review: false, auth: 'workbench' },
  { id: 'project-architecture-read', methods: ['GET'], pattern: proj('architecture(?:/(?:impact|delivery|compliance))?'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'project-architecture-write', methods: ['PUT', 'POST', 'DELETE'], pattern: proj('architecture/(?:entities/[^/]+|adrs/[^/]+(?:/accept)?|capabilities/[^/]+/[^/]+)'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'project-tracking-events-read', methods: ['GET'], pattern: proj('tracking-events'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'project-tracking-events-write', methods: ['POST', 'PATCH', 'DELETE'], pattern: proj('tracking-events(?:/[^/]+)?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'project-insights-read', methods: ['GET'], pattern: proj('insights'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'project-insights-write', methods: ['POST', 'PATCH', 'DELETE'], pattern: proj('insights(?:/[^/]+)?'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: PRODUCT_EDITORS },
  { id: 'version-launch-readiness-read', methods: ['GET'], pattern: proj('versions/[^/]+/launch-readiness'), review: false, projectFrom: 'param', auth: 'workbench' },
  { id: 'version-launch-readiness-write', methods: ['PUT'], pattern: proj('versions/[^/]+/launch-readiness'), review: false, projectFrom: 'param', auth: 'workbench', workbenchRoles: CONFIG_ADMINS },
  { id: 'workbench-write', methods: ['POST', 'PUT', 'PATCH', 'DELETE'], pattern: /^\/api\//, review: false, auth: 'workbench', workbenchRoles: CONFIG_ADMINS }
];

function methodAllowed(policy: RoutePolicy, method: string): boolean {
  if (policy.methods === ANY) return true;
  const m = method.toUpperCase();
  return policy.methods.includes(m) || (m === 'HEAD' && policy.methods.includes('GET'));
}

const MUTATIONS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const COLLABORATION_POLICIES = new Set(['annotations', 'annotation-item', 'annotation-comments-write',
  'review-notifications-read-all', 'review-notification-read', 'verdicts', 'push-channel', 'push-channel-test',
  'review-password', 'page-notifications-write']);
const DEV_POLICIES = new Set(['dev-issues-create', 'dev-issue-item', 'contract-ack']);
const PRODUCT_POLICIES = new Set(['flow-rules-create', 'flow-rules-edit', 'review-change-items-patch']);

function writePolicy(policy: RoutePolicy, method: string): RoutePolicy {
  if (!MUTATIONS.includes(method) || policy.auth === 'public' || policy.workbenchRoles) return policy;
  const roles = COLLABORATION_POLICIES.has(policy.id) ? WORKBENCH_ROLES :
    DEV_POLICIES.has(policy.id) ? CONTRACT_EDITORS : PRODUCT_POLICIES.has(policy.id) ? PRODUCT_EDITORS : CONFIG_ADMINS;
  return { ...policy, workbenchRoles: roles };
}

export interface RoutePolicyMatch {
  policy: RoutePolicy;
  /** Captured project id/slug (projectFrom 'param') or page id (projectFrom 'page'). */
  ref: string | null;
}

/** First policy whose method + path match. */
export function matchRoutePolicy(method: string, pathOnly: string): RoutePolicyMatch | null {
  for (const policy of ROUTE_POLICIES) {
    if (!methodAllowed(policy, method)) continue;
    const m = policy.pattern.exec(pathOnly);
    if (m) return { policy: writePolicy(policy, method.toUpperCase()), ref: policy.projectFrom ? safeDecode(m[1]) : null };
  }
  return null;
}

function safeDecode(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The parts of a Fastify request `routedPath` reads (kept structural so this module stays framework-free). */
export interface RoutedRequest {
  url: string;
  routeOptions?: { url?: string };
  params?: unknown;
}

/**
 * The path every guard must decide on: the route Fastify actually dispatched to, rebuilt from
 * its pattern and resolved params. Fastify decodes percent-escapes before
 * matching, so the raw URL (`/%61pi/projects`, `/api/projects/x/%6Dembers`)
 * can name a protected handler while looking like a different path. Param values are
 * re-encoded so a decoded `/` inside a param cannot add a segment; `matchRoutePolicy`
 * decodes captured refs again.
 *
 * Unmatched requests (404 / not-found handler) fall back to the raw path: nothing behind
 * them dispatches to a protected handler.
 */
export function routedPath(request: RoutedRequest): string {
  const pattern = request.routeOptions?.url;
  if (!pattern) return request.url.split('?')[0] ?? request.url;
  const params = (request.params ?? {}) as Record<string, unknown>;
  const value = (name: string) => String(params[name] ?? '');
  return pattern
    .split('/')
    .map(seg => {
      if (seg === '*') return value('*').split('/').map(encodeURIComponent).join('/');
      return seg.replace(/:([A-Za-z0-9_]+)/g, (_m, name: string) => encodeURIComponent(value(name)));
    })
    .join('/');
}

/** True when the path belongs to a guarded namespace (API, MCP). */
export function isGuardedPath(pathOnly: string): boolean {
  return /^\/(?:api|mcp|dev-mcp)(?:\/|$)/.test(pathOnly);
}
