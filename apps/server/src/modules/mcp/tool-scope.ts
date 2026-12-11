import { ARCHIVED_MESSAGE, projectArchived, projectInTrash } from '../../utils/project-archive.js';
import type { ProductMcpActor } from './handlers/shared.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { canAcceptWorkOrder, canPairDevice, toolResult } from './handlers/shared.js';
import { extractBearerToken } from '../review-access/dev-auth.js';
import { resolveDevToken } from '../review-access/token-access.js';
import { loadWorkOrder, loadAnnotation } from '../work-order-model/work-order-pipeline.js';
import { isAnnotationWithinActorScope } from '../review-access/target-scope.js';
import { pageInScope, workOrderInScope } from '../auth/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import { PROJECT_NOT_FOUND, resolveAnyProject } from '../../utils/primitives.js';
import { isProductEditor } from '@persim/shared';

/**
 * v2.7.14: one project-boundary check for every Product MCP tool call.
 *
 * Before this, each handler had to remember to compare its target with the caller's project and
 * the work-order handlers never did, so a product token issued for project A could read, advance,
 * submit and resolve annotations on project B. The dispatcher now resolves every entity a call
 * references to its project and rejects the call when any of them falls outside the caller's
 * scope. Unknown ids are skipped so the handler itself still answers "not found".
 */

/** Argument key → table whose `project_id` owns that id. */
const REF_TABLES: Array<{ key: string; table: string }> = [
  { key: 'workOrderId', table: 'work_orders' },
  { key: 'requirementId', table: 'requirements' },
  { key: 'sourceRequirementId', table: 'requirements' },
  { key: 'pageId', table: 'pages' },
  { key: 'sourcePageId', table: 'pages' },
  { key: 'annotationId', table: 'annotations' },
  { key: 'endpointId', table: 'endpoints' },
  { key: 'issueId', table: 'dev_issues' },
  { key: 'kpiId', table: 'project_kpis' }
];

const DRAFT_TABLES: Record<string, string> = {
  requirement_prd: 'requirements',
  page_html: 'pages'
};

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function ownerOf(db: DatabaseSync, table: string, id: string): string | null {
  const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(id) as
    | { project_id: string }
    | undefined;
  return row?.project_id ?? null;
}

/** Every project the arguments of a tool call point at (ids and slugs resolved). */
export function projectIdsReferencedByToolArgs(db: DatabaseSync, args: Record<string, unknown>): string[] {
  const out = new Set<string>();

  const projectRef = str(args.projectId);
  if (projectRef) {
    const row = resolveAnyProject(db, projectRef);
    if (row) out.add(row.id);
  }

  for (const { key, table } of REF_TABLES) {
    const id = str(args[key]);
    if (!id) continue;
    const owner = ownerOf(db, table, id);
    if (owner) out.add(owner);
  }

  const draftTable = DRAFT_TABLES[str(args.entityType)];
  const draftId = str(args.entityId);
  if (draftTable && draftId) {
    const owner = ownerOf(db, draftTable, draftId);
    if (owner) out.add(owner);
  }

  if (Array.isArray(args.pages)) {
    for (const item of args.pages) {
      if (!item || typeof item !== 'object') continue;
      const id = str((item as Record<string, unknown>).pageId);
      if (!id) continue;
      const owner = ownerOf(db, 'pages', id);
      if (owner) out.add(owner);
    }
  }

  return [...out];
}

/**
 * Returns an error message when the call touches a project outside `scope`, otherwise null.
 * `scope` null/undefined means the caller may reach every project.
 */
export function toolScopeViolation(
  db: DatabaseSync,
  args: Record<string, unknown>,
  scope: ReadonlySet<string> | null | undefined
): string | null {
  if (!scope) return null;
  const outside = projectIdsReferencedByToolArgs(db, args).filter(id => !scope.has(id));
  return outside.length > 0 ? 'Forbidden: the requested resource belongs to a project outside this token scope' : null;
}

/** Held tokens use the current role. Unowned product tokens require a recorded editor at issuance. */
export function canMutateUiConfig(actor: ProductMcpActor): boolean {
  if (actor.source === 'session') {
    return Boolean(actor.workbenchRole && isProductEditor(actor.workbenchRole));
  }
  if (actor.allowedRequirementIds) return false;
  if (actor.workbenchRole) return isProductEditor(actor.workbenchRole);
  if (actor.memberRole) return false;
  return actor.tokenTrack === 'product' && isProductEditor(actor.issuerRole ?? '');
}

type ProductPermission = 'read' | 'product' | 'design' | 'ui' | 'accept';
export const PRODUCT_TOOL_PERMISSIONS: Readonly<Record<string, ProductPermission>> = {
  get_working_draft: 'read',
  get_work_order_relay: 'read',
  list_work_orders: 'read',
  get_work_order_brief: 'read',
  list_page_flow_rules: 'read',
  list_requirement_flows: 'read',
  save_requirement_flow: 'product',
  extract_page_copy_bundle: 'read',
  get_project_specs: 'read',
  get_project_context_pack: 'read',
  get_project_architecture: 'read',
  check_architecture_impact: 'read',
  propose_architecture_adr: 'product',
  list_dev_issues: 'read',
  reply_dev_issue: 'product',
  upsert_acceptance_criteria: 'product',
  list_tracking_events: 'read',
  upsert_tracking_event: 'product',
  search_project_knowledge: 'read',
  get_workbench_skill: 'read',
  get_project_evidence: 'read',
  search_design_references: 'read',
  get_design_reference: 'read',
  get_endpoint_design_md: 'read',
  get_ui_library: 'read',
  get_proposal_invitation: 'product',
  submit_proposal: 'product',
  record_work_order_conversation: 'product',
  confirm_work_order_scope: 'product',
  advance_work_order_task: 'product',
  execute_work_order_step: 'product',
  create_or_update_requirement: 'product',
  link_requirement_context_pages: 'product',
  resolve_work_order_annotation: 'product',
  save_prd_draft: 'product',
  submit_work_order: 'product',
  create_or_update_page: 'design',
  delete_page: 'design',
  save_page_draft: 'design',
  upsert_page_flow_rules: 'design',
  report_missing_ui_component: 'design',
  update_endpoint_theme: 'ui',
  import_or_update_ui_library: 'ui',
  publish_ui_library: 'ui',
  accept_work_order: 'accept'
};

export const UI_CONFIG_WRITE_TOOLS = new Set(Object.keys(PRODUCT_TOOL_PERMISSIONS).filter(name => PRODUCT_TOOL_PERMISSIONS[name] === 'ui'));

const INTERNAL_MEMBER_ROLES: ReadonlySet<string> = new Set([
  'admin',
  'pm',
  'designer',
  'fullstack',
  'frontend',
  'backend',
  'qa'
]);

const INTERNAL_ARCHITECTURE_TOOLS: ReadonlySet<string> = new Set([
  'get_project_architecture',
  'check_architecture_impact',
  'propose_architecture_adr'
]);

/**
 * Shared internal-architecture permission predicate:
 * Allow ONLY full-project workbench users/devices or dev tokens when NOT on a review host,
 * NOT scoped to specific requirements/versions (including empty allowed set), and canViewPrd !== false.
 */
export function canAccessInternalArchitecture(
  actor: {
    canViewPrd?: boolean;
    allowedRequirementIds?: ReadonlySet<string> | null;
    memberRole?: string;
    workbenchRole?: string;
    memberPermissions?: { normalizedRole?: string };
  },
  isReviewHost = false
): boolean {
  if (isReviewHost) return false;
  if (actor.canViewPrd === false) return false;
  if (actor.allowedRequirementIds != null) return false;
  const role = actor.memberRole ?? actor.memberPermissions?.normalizedRole;
  if (role && !actor.workbenchRole && !INTERNAL_MEMBER_ROLES.has(role)) return false;
  return true;
}

/** Discovery and execution share the credential policy. Target checks run with parsed arguments. */
export function productToolDenial(actor: ProductMcpActor, name: string): string | null {
  if (!Object.hasOwn(PRODUCT_TOOL_PERMISSIONS, name)) return 'Unknown tool: ' + name;
  const permission = PRODUCT_TOOL_PERMISSIONS[name];
  if (permission === 'accept') return canAcceptWorkOrder(actor) ? null : '验收需要工作台管理员或产品经理权限';
  if (name === 'get_working_draft' && actor.memberRole && !actor.workbenchRole && !INTERNAL_MEMBER_ROLES.has(actor.memberRole)) {
    return '当前评审角色仅可查看已定稿内容，无权读取未定稿草稿';
  }
  if (
    name === 'get_project_context_pack' &&
    (actor.canViewPrd === false ||
      Boolean(actor.allowedRequirementIds) ||
      (actor.memberRole && !actor.workbenchRole && !INTERNAL_MEMBER_ROLES.has(actor.memberRole)))
  ) {
    return '当前身份无权读取项目战略上下文包';
  }
  if (INTERNAL_ARCHITECTURE_TOOLS.has(name) && !canAccessInternalArchitecture(actor)) {
    return '当前身份无权读取项目架构与影响分析';
  }
  if ((name === 'list_dev_issues' || name === 'reply_dev_issue') && !canAccessInternalArchitecture(actor)) {
    return '当前身份无权访问研发协作问题';
  }
  if (permission === 'read') return null;
  if (permission === 'ui' && !canMutateUiConfig(actor)) return '仅管理员、产品经理、设计师，或由这些角色签发的项目令牌有权限修改端主题和界面库';
  if (actor.memberRole) return '评审站成员令牌没有产品写入权限';
  if (actor.source === 'dev_token' && !actor.workbenchRole) return null;
  if (canPairDevice(actor.workbenchRole)) return null;
  if (actor.workbenchRole === 'designer' && (permission === 'design' || permission === 'ui')) return null;
  return '当前工作台角色没有该工具的写入权限';
}

type DevPermission = 'read' | 'contracts' | 'status' | 'issues';
export const DEV_TOOL_PERMISSIONS: Readonly<Record<string, DevPermission>> = {
  get_dev_handoff: 'read',
  get_requirement_spec: 'read',
  get_endpoint_design_md: 'read',
  get_project_context_pack: 'read',
  get_project_architecture: 'read',
  check_architecture_impact: 'read',
  publish_contract: 'contracts',
  ack_contract: 'contracts',
  list_dev_issues: 'issues',
  report_dev_issue: 'issues',
  update_dev_issue: 'issues',
  update_dev_status: 'status',
  update_dev_progress: 'status',
  update_tracking_event_status: 'status'
};

type DevCapabilities = {
  canViewContracts?: boolean;
  canViewDevIssues?: boolean;
  canViewPrd?: boolean;
  allowedRequirementIds?: ReadonlySet<string> | null;
  memberPermissions?: { canChangeStatus: boolean; normalizedRole?: string };
};

export function devToolAllowed(name: string, token: DevCapabilities, isReviewHost = false) {
  if (INTERNAL_ARCHITECTURE_TOOLS.has(name)) {
    return canAccessInternalArchitecture(token, isReviewHost);
  }
  if (name === 'get_project_context_pack') {
    if (token.canViewPrd === false || token.allowedRequirementIds) return false;
    if (token.memberPermissions?.normalizedRole && !INTERNAL_MEMBER_ROLES.has(token.memberPermissions.normalizedRole)) {
      return false;
    }
    return true;
  }
  switch (DEV_TOOL_PERMISSIONS[name]) {
    case 'read': return true;
    case 'contracts': return token.canViewContracts !== false;
    case 'issues': return token.canViewDevIssues !== false;
    case 'status': return token.memberPermissions?.canChangeStatus !== false;
    default: return false;
  }
}

export function registerDevMcpToolPolicy(app: FastifyInstance) {
  const discoveries = new WeakMap<FastifyRequest, { token: DevCapabilities; isReviewHost: boolean }>();
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.url !== '/dev-mcp' || request.method !== 'POST') return;
    const body = request.body as { jsonrpc?: string; method?: string; id?: unknown; params?: { name?: string } } | null;
    if (!body || body.jsonrpc !== '2.0' || (body.method !== 'tools/list' && body.method !== 'tools/call')) return;
    const raw = extractBearerToken(request);
    const token = raw && resolveDevToken(app.db, raw);
    // The gateway owns authentication errors and host pinning.
    if (!token || (request.reviewSiteProjectId && request.reviewSiteProjectId !== token.projectId)) return;
    const isReviewHost = Boolean(request.reviewSiteProjectId);
    if (body.method === 'tools/list') discoveries.set(request, { token, isReviewHost });
    else if (body.params?.name && Object.hasOwn(DEV_TOOL_PERMISSIONS, body.params.name) && !devToolAllowed(body.params.name, token, isReviewHost)) {
      return reply.send({ jsonrpc: '2.0', id: body.id ?? null, result: toolResult({ error: '当前研发令牌无权使用此工具' }, true) });
    }
    else if (body.method === 'tools/call' && projectInTrash(app.db, token.projectId))
      return reply.send({ jsonrpc: '2.0', id: body.id ?? null, result: toolResult({ error: PROJECT_NOT_FOUND }, true) });
    else if (body.method==='tools/call' && body.params?.name && Object.hasOwn(DEV_TOOL_PERMISSIONS,body.params.name) &&
      DEV_TOOL_PERMISSIONS[body.params.name]!=='read' && projectArchived(app.db,token.projectId))
      return reply.send({jsonrpc:'2.0',id:body.id??null,result:toolResult({error:ARCHIVED_MESSAGE},true)});
  });
  app.addHook('preSerialization', async (request, _reply, payload) => {
    const entry = discoveries.get(request);
    if (!entry) return payload;
    const rpc = payload as { result?: { tools?: Array<{ name: string }> } };
    return rpc?.result?.tools ? { ...rpc, result: { ...rpc.result, tools: rpc.result.tools.filter(t => devToolAllowed(t.name, entry.token, entry.isReviewHost)) } } : payload;
  });
}

/** Check direct references before a tool can mutate state. Code aliases and nested flow
 * references are additionally checked inside their handlers after canonical resolution. */
export function productContentViolation(db: DatabaseSync, name: string, args: Record<string, unknown>, actor: ProductMcpActor) {
  const denied = 'Forbidden: target outside the issuing account permissions';
  if (actor.canViewPrd === false && (name === 'save_prd_draft' || name === 'create_or_update_requirement' || name === 'upsert_acceptance_criteria' || name === 'get_project_context_pack' || name === 'list_dev_issues' || name === 'reply_dev_issue' || INTERNAL_ARCHITECTURE_TOOLS.has(name))) return denied;
  if ((name === 'get_project_context_pack' || name === 'list_dev_issues' || name === 'reply_dev_issue' || INTERNAL_ARCHITECTURE_TOOLS.has(name)) && actor.allowedRequirementIds != null) return denied;
  const allowed = actor.allowedRequirementIds;
  for (const key of ['entityId','entityType','requirementId','sourceRequirementId','pageId','sourcePageId','workOrderId','annotationId','projectId','endpoint','endpointId','issueId','kpiId']) {
    if (args[key] != null && typeof args[key] !== 'string') return key + ' must be a string';
  }
  if (!allowed) return null;
  const ref = (key: string) => String(args[key] ?? '').trim();
  const req = ref('requirementId');
  if (req && name !== 'link_requirement_context_pages' && !allowed.has(req)) return denied;
  if (ref('sourceRequirementId') && !allowed.has(ref('sourceRequirementId'))) return denied;
  for (const key of ['pageId', 'sourcePageId']) {
    if (ref(key) && !pageInScope(db, actor, ref(key))) return denied;
  }
  let woId = ref('workOrderId');
  if (ref('annotationId')) {
    const ann = loadAnnotation(db, ref('annotationId'));
    if (!ann || (actor.tokenProjectId && ann.project_id !== actor.tokenProjectId) || !isAnnotationWithinActorScope(db, ann.project_id, ann,
      { allowedRequirementIds: new Set(allowed), publishedPageIds: null })) return denied;
    woId ||= ann.work_order_id ?? '';
  }
  const wo = woId ? loadWorkOrder(db, woId) : undefined;
  if (woId && (!wo || (actor.tokenProjectId && wo.project_id !== actor.tokenProjectId) || !workOrderInScope(db, actor, wo))) return denied;
  if (name === 'create_or_update_requirement' && !req && !wo?.requirement_id) return denied;
  return null;
}
