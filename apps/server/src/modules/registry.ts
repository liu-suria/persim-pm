import type { FastifyInstance } from 'fastify';
import { retireAuthOffCredentials } from './project-config/dev-token-routes.js';
import { registerAccountRoutes, registerSessionLifecycle } from './auth/routes.js';
import { registerReviewSessionLifecycle } from './review/session-lifecycle.js';
import { registerReviewMemberSessionRoutes } from './review/member-session-routes.js';
import { registerRequestAuthorization } from './isolation/request-authorization.js';
import { registerSessionManagementRoutes } from './auth/sessions-routes.js';
import { registerWorkbenchUserRoutes } from './auth/users-routes.js';
import { registerWorkbenchStandardsRoutes } from './workbench-standards/routes.js';
import { registerSystemRoutes } from './system/routes.js';
import { registerSiteContextRoutes } from './review/site-context-routes.js';
import { registerWebhooksAndUpdateRoutes } from './system/webhooks-and-updates.js';
import { registerDigestRoutes } from './system/digest-routes.js';
import { registerAuditAndBudgetRoutes } from './system/audit-and-budget-routes.js';
import { registerProjectArchive } from './projects/archive-guard.js';
import { registerReviewViewerGuard } from './review/review-viewer.js';
import { registerNotificationRoutes } from './notifications/routes.js';
import { registerOpsRoutes } from './ops/routes.js';
import { registerFaviconRoutes } from './favicon/routes.js';
import { registerAsyncJobRoutes } from './jobs/service.js';
import { registerIntake } from './intake/routes.js';
import { registerCriterionRoutes } from './work-orders/criterion-routes.js';
import { registerResearchDecisionRoutes } from './lifecycle/research-decisions.js';
import { registerProjectRoutes } from './projects/routes.js';
import { registerPortableProjectRoutes } from './projects/portable-bundle.js';
import {
  type DomainProvisioningDeps,
  registerDomainProvisioningRoutes
} from './domain-provisioning/routes.js';
import { registerProjectConfigRoutes } from './project-config/routes.js';
import { renameStatusNotificationRule } from './notifications/rules.js';
import { registerEndpointConsistencyRoutes } from './endpoints/consistency-routes.js';
import { registerLifecycleRoutes } from './lifecycle/routes.js';
import { registerArchitectureRoutes } from './architecture/routes.js';
import { registerRequirementRoutes } from './requirements/routes.js';
import { registerQaCasesRoutes } from './requirements/qa-cases-routes.js';
import { registerDocImportRoutes } from './requirements/doc-import-routes.js';
import { registerPageGraphRoutes } from './page-graph/routes.js';
import { registerFlowRoutes } from './flows/routes.js';
import { registerDraftRoutes } from './drafts/routes.js';
import { registerSearchRoutes } from './search/routes.js';
import { registerCommandSearchRoutes } from './search/command-search.js';
import { registerTodoRoutes } from './todos/routes.js';
import { registerVersionRoutes } from './versions/routes.js';
import { registerManualRoutes } from './manuals/routes.js';
import { registerMaterialsRoutes } from './materials/routes.js';
import { registerMethodReplayRoutes } from './rule-evaluation/method-replays.js';
import { registerKnowledgeRoutes } from './knowledge/routes.js';
import { registerPromptRoutes } from './prompts/routes.js';
import { registerWorkOrderBriefRoutes } from './work-orders/brief/brief-routes.js';
import { registerPrototypeTemplateRoutes } from './templates/routes.js';
import { registerUiLibraryRoutes } from './ui-library/routes.js';
import { registerUiLibraryArchiveRoutes } from './ui-library/archive-routes.js';
import { registerSkillImportRoutes } from './skills/routes.js';
import { registerDesignReferenceRoutes } from './design-references/routes.js';
import { registerAutopilotRoutes } from './skills/autopilot.js';
import { registerWorkOrderRoutes } from './work-orders/routes.js';
import { registerAnnotationRoutes } from './annotations/routes.js';
import { registerAnnotationClusterRoutes } from './annotations/cluster-routes.js';
import { registerAnnotationConversionRoutes } from './work-orders/annotation-conversion.js';
import { registerReviewRoutes } from './review/routes.js';
import { registerPrototypeV2Routes } from './prototype-v2/routes.js';
import { registerDevCollabRoutes } from './dev-collab/routes.js';
import { registerDevGatewayRoutes } from './dev-collab/dev-gateway.js';
import { registerAiGovernanceRoutes } from './ai-governance/routes.js';
import { registerPageCopyRoutes } from './drafts/page-copy-routes.js';
import { registerWorkOrderGovernanceStateRoutes } from './work-orders/governance-state-routes.js';
import { registerBuiltinAiRoutes } from './builtin-ai/routes.js';
import { registerMcpRoutes } from './mcp/routes.js';
import { registerProductMcpServer } from './mcp/server.js';
import { registerDevicePairingRoutes } from './mcp/device-pairing.js';

export interface DomainRegistryDeps {
  dbPath: string;
  requireAuth: boolean;
  domainProvisioningDeps?: Partial<DomainProvisioningDeps>;
}

/**
 * Registers all core workbench & review-site domain routes.
 * Grouped into explicit Bounded Contexts so parallel Agents can add routes cleanly
 * without touching `app.ts`.
 */
export async function registerCoreDomainModules(
  app: FastifyInstance,
  deps: DomainRegistryDeps
): Promise<void> {
  const { dbPath, requireAuth, domainProvisioningDeps } = deps;

  // 1. Platform Domain (Auth, System Ops, Governance, Webhooks, Jobs)
  registerSessionLifecycle(app);
  registerReviewSessionLifecycle(app);
  if (requireAuth) registerRequestAuthorization(app);
  await registerAccountRoutes(app, { requireAuth });
  if (requireAuth) retireAuthOffCredentials(app.db);
  await registerWorkbenchUserRoutes(app);
  await registerWorkbenchStandardsRoutes(app);
  await registerSystemRoutes(app, { dbPath });
  registerSiteContextRoutes(app);
  await registerSessionManagementRoutes(app);
  await registerWebhooksAndUpdateRoutes(app);
  await registerDigestRoutes(app);
  registerProjectArchive(app);
  registerReviewViewerGuard(app);
  await registerAuditAndBudgetRoutes(app);
  await registerNotificationRoutes(app);
  await registerOpsRoutes(app, { dbPath });
  await registerFaviconRoutes(app);
  registerAsyncJobRoutes(app);

  // 2. Project Core Domain (Projects, Portable Bundles, Config, Domains, Lifecycle)
  registerIntake(app);
  await registerProjectRoutes(app);
  await registerPortableProjectRoutes(app);
  await registerDomainProvisioningRoutes(app, { provisionDeps: domainProvisioningDeps });
  await registerProjectConfigRoutes(app, { onStatusKeyRenamed: renameStatusNotificationRule });
  registerReviewMemberSessionRoutes(app);
  await registerEndpointConsistencyRoutes(app);
  registerResearchDecisionRoutes(app);
  registerCriterionRoutes(app);
  await registerLifecycleRoutes(app);
  await registerArchitectureRoutes(app);

  // Project knowledge, source materials, effective product rules and prototype templates
  await registerKnowledgeRoutes(app);
  registerMethodReplayRoutes(app);
  registerMaterialsRoutes(app);
  await registerPromptRoutes(app);
  registerWorkOrderBriefRoutes(app);
  await registerPrototypeTemplateRoutes(app);
  await registerUiLibraryRoutes(app);
  await registerUiLibraryArchiveRoutes(app);
  await registerSkillImportRoutes(app);
  await registerDesignReferenceRoutes(app);
  await registerAutopilotRoutes(app);

  // 4. Requirements & Docs Domain (Requirements, Doc Import, Page Graph, Drafts, Versions, Manuals, Search, Todos)
  await registerRequirementRoutes(app, { dbPath });
  await registerDocImportRoutes(app);
  await registerPageGraphRoutes(app, requireAuth);
  await registerFlowRoutes(app);
  await registerDraftRoutes(app, { dbPath });
  await registerSearchRoutes(app);
  await registerTodoRoutes(app);
  await registerVersionRoutes(app);
  await registerManualRoutes(app);

  // 5. Review & Collaboration Domain (Work Orders, Annotations, Review Site)
  await registerWorkOrderRoutes(app, { dbPath });
  await registerAiGovernanceRoutes(app, { dbPath });
  registerPageCopyRoutes(app);
  registerWorkOrderGovernanceStateRoutes(app);
  await registerAnnotationRoutes(app);
  await registerAnnotationClusterRoutes(app, requireAuth);
  registerAnnotationConversionRoutes(app, { requireAuth });
  await registerReviewRoutes(app, { dbPath, requireAuth });
  registerPrototypeV2Routes(app, { requireAuth });
}

/**
 * Registers post-asset integration domains (Dev Gateway, Built-in AI, QA Cases, Cmd+K, MCP).
 */
export async function registerIntegrationDomainModules(
  app: FastifyInstance,
  deps: DomainRegistryDeps
): Promise<void> {
  const { dbPath } = deps;

  // 5b. Dev Collaboration & Gateway
  await registerDevCollabRoutes(app);
  await registerDevGatewayRoutes(app);

  // 6. AI, QA, Command Palette & MCP Domain
  await registerBuiltinAiRoutes(app);
  await registerQaCasesRoutes(app);
  await registerCommandSearchRoutes(app);
  await registerMcpRoutes(app);
  await registerProductMcpServer(app, { dbPath });
  await registerDevicePairingRoutes(app);
}
