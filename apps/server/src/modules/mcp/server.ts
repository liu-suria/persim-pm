import { CommandError } from '../../utils/command.js';
import { ARCHIVED_MESSAGE, projectArchived, projectInTrash } from '../../utils/project-archive.js';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import { handleGetProjectContextPack } from '../lifecycle/context-pack.js';
import { readProjectArchitecture } from '../architecture/registry.js';
import { upsertProjectAdr } from '../architecture/registry-mutations.js';
import { readStrategyDelivery } from '../architecture/delivery.js';
import { analyzeArchitectureImpact } from '../architecture/impact.js';
import type { ArchitectureImpactKind, ArchitectureSection } from '@persim/shared';
import { findings } from '../materials/library.js';
import { handleProposalTool } from './handlers/proposal-handlers.js';
import { executionActor, executionViewer } from './handlers/shared.js';
import { activeTargetRequiresAttempt, checkExecutionWrite, executions, recordStepWrite, stepCommand } from '../work-orders/step-executions.js';
import { requestOrigin } from '../../utils/request-origin.js';

import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { resolveDevToken } from '../review-access/token-access.js';
import { resolveDeviceCredential } from './device-pairing.js';
import { withAuditCredential } from '../../utils/crypto.js';
import { nowIso, sha256 } from '../../utils/ids.js';
import { workbenchVersion } from '../../version.js';
import { activeReviewProject } from '../review-access/review-credentials.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { ensureWorkOrderPipeline, loadWorkOrder } from '../work-order-model/work-order-pipeline.js';

import { resolveReviewActor } from '../review-access/review-actor.js';

import { handleExtractPageCopyBundle } from './handlers/ai-governance-handlers.js';
import {
  handleGetProjectSpecs,
  handleLinkRequirementContextPages
} from './handlers/context-refs-handler.js';
import {
  handleCreateOrUpdatePage,
  pageMetadataArgumentError,
  handleCreateOrUpdateRequirement,
  handleDeletePage,
  handleGetWorkingDraft,
  handleSavePageDraft,
  handleSavePrdDraft
} from './handlers/draft-milestone-handlers.js';
import {
  handleListPageFlowRules,
  handleUpsertPageFlowRules
} from './handlers/flow-rules-handlers.js';
import {
  handleListRequirementFlows,
  handleSaveRequirementFlow
} from './handlers/requirement-flows-handlers.js';
import {
  toolResult,
  type ProductMcpActor,
  type ProductToolContext,
  type ProductToolResult
} from './handlers/shared.js';
import {
  handleAdvanceWorkOrderTask,
  handleConfirmWorkOrderScope,
  handleGetWorkOrderBrief,
  handleListWorkOrders,
  handleRecordWorkOrderConversation,
  handleResolveWorkOrderAnnotation,
  handleSubmitWorkOrder,
  handleAcceptWorkOrder
} from './handlers/work-order-handlers.js';
import { handleGetWorkOrderRelay } from './handlers/work-order-relay.js';
import { ACCEPT_WORK_ORDER_TOOL, PRODUCT_TOOLS } from './tools.js';
import { handleUpdateEndpointTheme } from './handlers/endpoint-theme-handler.js';
import {
  handleGetUiLibrary,
  handleImportOrUpdateUiLibrary,
  handlePublishUiLibrary,
  handleReportMissingUiComponent
} from './handlers/ui-library-handlers.js';
import {
  handleGetDesignReference,
  handleGetEndpointDesignMd,
  handleSearchDesignReferences
} from './handlers/design-reference-handlers.js';
import {
  handleGetWorkbenchSkill,
  handleSearchWorkbenchSkills
} from './handlers/master-skill-handlers.js';
import {
  handleListDevIssues,
  handleReplyDevIssue,
  handleUpsertAcceptanceCriteria,
  handleListTrackingEvents,
  handleUpsertTrackingEvent
} from './handlers/phase-d-handlers.js';
import { seedMasterSkills } from '../knowledge/master-skills.js';
import { registerDevMcpToolPolicy, PRODUCT_TOOL_PERMISSIONS, projectIdsReferencedByToolArgs, productToolDenial, productContentViolation, toolScopeViolation, UI_CONFIG_WRITE_TOOLS } from './tool-scope.js';

export type { ProductMcpActor, ProductToolContext, ProductToolResult };

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

// Differs from review-access/dev-auth on purpose: a personal key (spk_) is accepted only in the
// Authorization header here, never from x-dev-token or ?token=, where it could leak into logs.
function extractMcpBearerToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (auth && typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const headerToken = request.headers['x-dev-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim().startsWith('spk_') ? null : headerToken.trim();
  }
  const query = request.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.trim()) {
    return query.token.trim().startsWith('spk_') ? null : query.token.trim();
  }
  return null;
}

/**
 * `touch` records the credential as used. A call authenticates up to three times (before the body,
 * in the handler, again inside a write transaction to catch a revocation in between); only the
 * first one, in onRequest, writes the timestamp.
 */
function authenticateProductMcp(
  db: DatabaseSync,
  request: FastifyRequest,
  options: { touch?: boolean } = {}
): ProductMcpActor | null {
  const bearer = extractMcpBearerToken(request);
  if (bearer) {
    if (bearer.startsWith('spk_')) {
      const device = resolveDeviceCredential(db, bearer, { touch: options.touch === true });
      if (!device) return null;
      return {
        agentLabel: device.name, actor: `mcp:device:${device.user.username}:${device.name}`,
        source: 'device', credentialId: device.keyId,
        workbenchRole: device.user.role,
        projectScope: device.projectScope
      };
    }

    const row = resolveDevToken(db, bearer);
    if (!row || !activeReviewProject(db, row.projectId) || !['product', 'fullstack'].includes(row.track)) {
      return null;
    }

    if (options.touch) db.prepare('UPDATE dev_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id);
    return {
      agentLabel: row.label, actor: `mcp:${row.track}:${row.label}`,
      source: 'dev_token',
      tokenProjectId: row.projectId,
      tokenTrack: row.track as 'product' | 'fullstack',
      workbenchRole: row.userRole,
      memberRole: row.memberPermissions?.normalizedRole,
      issuerRole: row.issuerRole,
      tokenId: row.id,
      allowedRequirementIds: row.allowedRequirementIds, canViewPrd: row.canViewPrd, canViewContracts: row.canViewContracts,
      projectScope: new Set([row.projectId])
    };
  }

  const session = resolveSessionUser(db, request.cookies?.[SESSION_COOKIE_NAME]);
  if (session) {
    return {
      agentLabel: session.user.username, actor: `mcp:session:${session.user.username}`,
      source: 'session', credentialId: sha256(session.sid),
      workbenchRole: session.user.role,
      projectScope: getWorkbenchProjectScope(db, session.user)
    };
  }

  return null;
}

export function executeProductTool(
  db: DatabaseSync,
  name: string,
  args: Record<string, unknown>,
  auth: ProductMcpActor,
  origin?: string
): ProductToolResult {
  const ctx: ProductToolContext = {
    db,
    auth,
    origin
  };

  if (typeof args.workOrderId === 'string') args = { ...args, workOrderId: args.workOrderId.trim() };
  const violation = productToolDenial(auth, name) ?? toolScopeViolation(db, args, auth.projectScope) ?? productContentViolation(db, name, args, auth);
  if (violation) {
    return toolResult({ error: violation }, true);
  }

  const tool = [...PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL].find(tool => tool.name === name);
  if (tool) {
    const unknown = Object.keys(args).find(key => !Object.hasOwn(tool.inputSchema.properties, key));
    if (name === 'create_or_update_page') {
      const error = pageMetadataArgumentError(args);
      if (error) return error;
    }
    if (name === 'save_page_draft' && args.entries !== undefined) {
      return toolResult({
        error: 'ATOMIC_ENTRY_REQUIRED: v2 原子页面禁止提交 entries 多文件映射；请通过 content 提交单一 index.html（PC 后台可在单一 index.html 中使用 <template data-view> 多视图，移动端遵循一页一屏原则）。'
      }, true);
    }
    if (unknown !== undefined) return toolResult({ error: `未知参数：${unknown} (${name})` }, true);
  }

  const referenced = projectIdsReferencedByToolArgs(db, args);
  // The same lifecycle as the HTTP guard: a trashed project answers as missing (ADR-020).
  if (referenced.some(id => projectInTrash(db, id))) return toolResult({ error: PROJECT_NOT_FOUND }, true);
  if (PRODUCT_TOOL_PERMISSIONS[name] !== 'read' && referenced.some(id => projectArchived(db, id)))
    return toolResult({error:ARCHIVED_MESSAGE},true);

  if (typeof args.workOrderId === 'string' && ['create_or_update_requirement', 'create_or_update_page', 'save_prd_draft',
    'save_page_draft', 'link_requirement_context_pages', 'upsert_page_flow_rules', 'save_requirement_flow', 'delete_page'].includes(name)) {
    const order = loadWorkOrder(db, args.workOrderId);
    if (order && ensureWorkOrderPipeline(db, order).deliveryKind !== 'product') return toolResult({ error: '此工单交付独立报告，关联页面与需求仅供查阅' }, true);
  }
  const executionTools = ['advance_work_order_task','create_or_update_requirement','create_or_update_page','save_prd_draft','save_page_draft','link_requirement_context_pages','upsert_page_flow_rules','save_requirement_flow'];
  if (typeof args.workOrderId === 'string' && (executionTools.includes(name) || name === 'execute_work_order_step')) {
    const wo = loadWorkOrder(db, args.workOrderId);
    if (!wo) return toolResult({error:'找不到工单'},true);
    try {
      if (name==='execute_work_order_step') {
        stepCommand(db,wo,args,executionActor(auth),auth);
        return toolResult(executions(db, wo, auth, executionViewer(auth, args.action === 'claim' ? args.agent : undefined)));
      }
      checkExecutionWrite(db,wo,name,args,executionActor(auth));
    } catch (error) {
      if (error instanceof CommandError) return toolResult({error:error.message,status:error.statusCode},true);
      throw error;
    }
  }
  if (executionTools.includes(name) && name!=='advance_work_order_task' &&
      ((!args.workOrderId && args.attemptId) || (!args.attemptId && activeTargetRequiresAttempt(db,name,args)))) {
    return toolResult({error:'此交付对象已有执行，请携带 workOrderId 和当前 attemptId'},true);
  }
  const result = dispatchProductTool(ctx,name,args);
  if (!result.isError && name !== 'save_requirement_flow' && executionTools.includes(name) && typeof args.attemptId==='string' && typeof args.workOrderId==='string') {
    const wo=loadWorkOrder(db, args.workOrderId)!;
    recordStepWrite(db,wo,args.attemptId,name,result.content[0].text,args,auth);
  }
  return result;
}

function dispatchProductTool(ctx:ProductToolContext, name:string, args:Record<string,unknown>):ProductToolResult {
  switch (name) {
    case 'search_project_knowledge':
    case 'get_project_evidence': {
      if (name === 'search_project_knowledge' && args.kind !== undefined && args.kind !== 'evidence' && args.kind !== 'skill') {
        return toolResult({ error: '无效的 kind 参数，仅支持 evidence 或 skill' }, true);
      }
      if (name === 'search_project_knowledge' && args.kind === 'skill') {
        return handleSearchWorkbenchSkills(ctx.db, args);
      }
      const project = typeof args.projectId === 'string' && ctx.db.prepare('SELECT id FROM projects WHERE id=? AND deleted_at IS NULL').get(args.projectId);
      if (!project || (ctx.auth.projectScope && !ctx.auth.projectScope.has(String(project.id))))
        return toolResult({error:'找不到有权访问的项目'},true);
      const reader={...ctx.auth,project:String(project.id),external:true};
      if (name==='get_project_evidence') {
        if (typeof args.findingId!=='string' || !args.findingId) return toolResult({error:'需要知识编号'},true);
        const [item]=findings(ctx.db,reader,{id:args.findingId});
        return item ? toolResult(item) : toolResult({error:'找不到可读取的依据'},true);
      }
      const offset=args.offset ?? 0;
      if (typeof offset!=='number' || !Number.isSafeInteger(offset) || offset<0 ||
        (args.query!==undefined && (typeof args.query!=='string' || args.query.length>200))) return toolResult({error:'搜索条件无效'},true);
      return toolResult({items:findings(ctx.db,reader,{query:String(args.query ?? ''),offset})});
    }
    case 'get_workbench_skill':
      return handleGetWorkbenchSkill(ctx.db, args);
    case 'get_working_draft':
      return handleGetWorkingDraft(ctx, args);
    case 'get_work_order_relay':
      return handleGetWorkOrderRelay(ctx, args);
    case 'get_proposal_invitation':
    case 'submit_proposal':
      return handleProposalTool(ctx,name,args);
    case 'record_work_order_conversation':
      if (args.shareWithRound !== false &&
          (args.proposalRoundId !== undefined || args.inviteToken !== undefined || args.shareWithRound !== undefined)) {
        return handleProposalTool(ctx,name,args);
      }
      return handleRecordWorkOrderConversation(ctx, args);
    case 'confirm_work_order_scope':
      return handleConfirmWorkOrderScope(ctx, args);
    case 'advance_work_order_task':
      return handleAdvanceWorkOrderTask(ctx, args);
    case 'create_or_update_requirement':
      return handleCreateOrUpdateRequirement(ctx, args);
    case 'create_or_update_page':
      return handleCreateOrUpdatePage(ctx, args);
    case 'delete_page':
      return handleDeletePage(ctx, args);
    case 'link_requirement_context_pages':
      return handleLinkRequirementContextPages(ctx, args);
    case 'resolve_work_order_annotation':
      return handleResolveWorkOrderAnnotation(ctx, args);
    case 'list_work_orders':
      return handleListWorkOrders(ctx, args);
    case 'get_work_order_brief':
      return handleGetWorkOrderBrief(ctx, args);
    case 'save_prd_draft':
      return handleSavePrdDraft(ctx, args);
    case 'save_page_draft':
      return handleSavePageDraft(ctx, args);
    case 'accept_work_order':
      return handleAcceptWorkOrder(ctx, args);
    case 'submit_work_order':
      return handleSubmitWorkOrder(ctx, args);
    case 'list_page_flow_rules':
      return handleListPageFlowRules(ctx, args);
    case 'upsert_page_flow_rules':
      return handleUpsertPageFlowRules(ctx, args);
    case 'list_requirement_flows':
      return handleListRequirementFlows(ctx, args);
    case 'save_requirement_flow':
      return handleSaveRequirementFlow(ctx, args);
    case 'extract_page_copy_bundle':
      return handleExtractPageCopyBundle(ctx, args);
    case 'get_project_specs':
      return handleGetProjectSpecs(ctx, args);
    case 'get_project_context_pack': {
      const ref = typeof args.projectId === 'string' && args.projectId.trim()
        ? args.projectId.trim()
        : (ctx.auth.tokenProjectId ?? '');
      if (!ref) return toolResult({ error: '请提供 projectId' }, true);
      const project = resolveActiveProject(ctx.db, ref);
      if (!project) return toolResult({ error: PROJECT_NOT_FOUND }, true);
      if (ctx.auth.projectScope && !ctx.auth.projectScope.has(project.id)) {
        return toolResult({ error: '请求的资源超出当前令牌的项目授权范围' }, true);
      }
      return toolResult(handleGetProjectContextPack(ctx.db, project.id));
    }
    case 'get_project_architecture':
    case 'check_architecture_impact':
    case 'propose_architecture_adr': {
      const pinnedId = ctx.auth.tokenProjectId ?? (ctx.auth.projectScope?.size === 1 ? [...ctx.auth.projectScope][0] : '');
      const ref = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : pinnedId;
      if (!ref) return toolResult({ error: '请提供 projectId' }, true);
      const project = resolveActiveProject(ctx.db, ref);
      if (!project) return toolResult({ error: PROJECT_NOT_FOUND }, true);
      if (ctx.auth.projectScope && !ctx.auth.projectScope.has(project.id)) {
        return toolResult({ error: '请求的资源超出当前令牌的项目授权范围' }, true);
      }
      const strArg = (k: string) => (typeof args[k] === 'string' && args[k].trim() ? args[k].trim() : undefined);
      const numArg = (k: string) => (typeof args[k] === 'number' && Number.isFinite(args[k]) ? args[k] : undefined);
      try {
        if (name === 'propose_architecture_adr') {
          if (projectArchived(ctx.db, project.id)) {
            return toolResult({ error: ARCHIVED_MESSAGE }, true);
          }
          const adrId = strArg('adrId');
          if (!adrId) return toolResult({ error: '请提供 adrId' }, true);
          const adr = upsertProjectAdr(
            ctx.db,
            project.id,
            adrId,
            {
              title: args.title,
              context: args.context,
              decision: args.decision,
              rejectedAlternatives: args.rejectedAlternatives,
              affectedScope: args.affectedScope,
              expectedRevision: args.expectedRevision ?? 0,
            },
            ctx.auth.actor
          );
          return toolResult({
            adr,
            message: 'ADR 提案已保存为 proposed 草稿，等待项目负责人在工作台人工采纳。',
          });
        }
        if (name === 'get_project_architecture') {
          const sec = strArg('section') ?? 'summary';
          if (sec === 'delivery') {
            return toolResult(readStrategyDelivery(ctx.db, project.id, {
              kpiId: strArg('key'),
              cursor: strArg('cursor'),
              limit: numArg('limit'),
              canViewContracts: ctx.auth.canViewContracts !== false,
            }));
          }
          if (!['summary', 'entities', 'adrs', 'capabilities'].includes(sec)) {
            return toolResult({ error: `无效的 section 参数: ${sec}` }, true);
          }
          return toolResult(readProjectArchitecture(ctx.db, project.id, {
            section: sec as ArchitectureSection,
            key: strArg('key'),
            endpointId: strArg('endpointId'),
            requirementId: strArg('requirementId'),
            status: strArg('status'),
            cursor: strArg('cursor'),
            limit: numArg('limit'),
          }));
        }
        return toolResult(analyzeArchitectureImpact(ctx.db, project.id, {
          kind: strArg('kind') as ArchitectureImpactKind,
          key: strArg('key') ?? '',
          endpointId: strArg('endpointId'),
          member: strArg('member'),
          cursor: strArg('cursor'),
          limit: numArg('limit'),
          canViewContracts: ctx.auth.canViewContracts !== false,
        }));
      } catch (err) {
        if (err instanceof CommandError) return toolResult({ error: err.message, code: err.code, ...err.details }, true);
        throw err;
      }
    }
    case 'update_endpoint_theme':
      return handleUpdateEndpointTheme(ctx, args);
    case 'list_dev_issues':
      return handleListDevIssues(ctx, args);
    case 'reply_dev_issue':
      return handleReplyDevIssue(ctx, args);
    case 'upsert_acceptance_criteria':
      return handleUpsertAcceptanceCriteria(ctx, args);
    case 'list_tracking_events':
      return handleListTrackingEvents(ctx, args);
    case 'upsert_tracking_event':
      return handleUpsertTrackingEvent(ctx, args);
    case 'get_ui_library':
      return handleGetUiLibrary(ctx, args);
    case 'report_missing_ui_component':
      return handleReportMissingUiComponent(ctx, args);
    case 'import_or_update_ui_library':
      return handleImportOrUpdateUiLibrary(ctx, args);
    case 'publish_ui_library':
      return handlePublishUiLibrary(ctx, args);
    case 'search_design_references':
      return handleSearchDesignReferences(ctx.db, args);
    case 'get_endpoint_design_md':
      return handleGetEndpointDesignMd(ctx.db, args);
    case 'get_design_reference':
      return toolResult({ error: '读取设计参考详情需要通过异步 MCP 请求执行' }, true);
    default:
      return toolResult({ error: `Unknown tool: ${name}` }, true);
  }
}

export async function registerProductMcpServer(
  app: FastifyInstance,
  options: { dbPath?: string } = {}
): Promise<void> {
  registerDevMcpToolPolicy(app);
  runTransaction(app.db, () => seedMasterSkills(app.db));

  // Streamable HTTP GET probe: 401 when unauthenticated, 405 when authenticated
  app.get('/mcp', async (request, reply) => {
    if (request.reviewSiteProjectId) {
      return reply.code(404).send({ error: 'Not Found' });
    }
    const auth = authenticateProductMcp(app.db, request);
    if (!auth) {
      return reply.code(401).send({ error: '未授权：需要有效的 Bearer 产品令牌或登录会话' });
    }
    return reply.code(405).header('Allow', 'POST').send({ error: 'Use POST for JSON-RPC Streamable HTTP requests' });
  });

  // Allow JSON escaping and the RPC envelope around 8 MiB of package file text. Credentials are
  // checked in onRequest, before the body is read, so only an authenticated caller can make the
  // server receive and parse a request that large.
  app.post<{ Body: JsonRpcRequest }>('/mcp', {
    bodyLimit: 8 * 1024 * 1024 * 6 + 64 * 1024,
    onRequest: async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      if (!authenticateProductMcp(app.db, request, { touch: true })) {
        return reply.code(401).send({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: '未授权：需要有效的 Bearer 产品令牌或登录会话' }
        });
      }
    }
  }, async (request, reply) => {
    if (request.reviewSiteProjectId) {
      return reply.code(404).send({ error: 'Not Found' });
    }

    const body = (request.body && typeof request.body === 'object' ? request.body : {}) as JsonRpcRequest;
    const id = body.id ?? null;

    const auth = authenticateProductMcp(app.db, request);
    if (!auth) {
      return reply.code(401).send({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32001,
          message: '未授权：需要有效的 Bearer 产品令牌或登录会话'
        }
      });
    }

    if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return reply.code(400).send({
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' }
      });
    }

    if (body.method === 'notifications/initialized') {
      return reply.code(202).send();
    }

    if (body.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (body.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: { listChanged: false }
          },
          serverInfo: {
            name: 'suria-pm-product-mcp',
            version: workbenchVersion
          }
        }
      };
    }

    if (body.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: [...PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL].filter(tool => !productToolDenial(auth, tool.name))
        }
      };
    }

    if (body.method === 'tools/call') {
      const params = body.params ?? {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (!toolName) {
        return reply.code(400).send({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Tool name is required' }
        });
      }

      const call = () => {
        // A writer can wait on another connection. Re-read the actual issuer after acquiring its lock.
        const current = app.db.isTransaction ? authenticateProductMcp(app.db, request) : auth;
        if (!current) throw new CommandError('签发人已失去访问权限', 403);
        // Only cookie-authenticated sessions inherit review-member restrictions from cookies.
        // A device's project scope comes from its credential owner on this request.
        if (current.source === 'session' && typeof toolArgs.workOrderId === 'string') {
          const order = app.db.prepare('SELECT project_id FROM work_orders WHERE id=?').get(toolArgs.workOrderId.trim());
          if (order) {
            const reader = resolveReviewActor(app.db, request, String(order.project_id));
            current.allowedRequirementIds = reader.allowedRequirementIds;
            current.canViewPrd = reader.memberPermissions?.canViewPrd;
          }
        }
        if (current.source === 'session' && ['search_project_knowledge','get_project_evidence','get_project_context_pack','get_project_architecture','check_architecture_impact','propose_architecture_adr','list_dev_issues','reply_dev_issue','list_tracking_events','upsert_tracking_event'].includes(toolName) && typeof toolArgs.projectId === 'string') {
          const resolvedProj = resolveActiveProject(app.db, toolArgs.projectId)?.id ?? toolArgs.projectId;
          const reader = resolveReviewActor(app.db, request, resolvedProj);
          current.allowedRequirementIds = reader.allowedRequirementIds;
          current.canViewPrd = reader.memberPermissions?.canViewPrd;
          current.canViewContracts = reader.memberPermissions?.canViewContracts;
        }
        const execute = () => executeProductTool(app.db, toolName, toolArgs, current, requestOrigin(request));
        if (!UI_CONFIG_WRITE_TOOLS.has(toolName)) return execute();
        if (current.tokenId) return withAuditCredential(current.tokenId, execute);
        const bearer = extractMcpBearerToken(request);
        if (!bearer) return execute();
        const device = app.db.prepare('SELECT key_id FROM device_credentials WHERE token_hash = ?').get(sha256(bearer));
        return device ? withAuditCredential(String(device.key_id), execute) : execute();
      };
      let result: ProductToolResult;
      try {
        if (toolName === 'get_design_reference') {
          const violation =
            productToolDenial(auth, toolName) ??
            toolScopeViolation(app.db, toolArgs, auth.projectScope) ??
            productContentViolation(app.db, toolName, toolArgs, auth);
          if (violation) {
            result = toolResult({ error: violation }, true);
          } else {
            const tool = PRODUCT_TOOLS.find(t => t.name === toolName);
            const unknown = tool ? Object.keys(toolArgs).find(key => !Object.hasOwn(tool.inputSchema.properties, key)) : undefined;
            if (unknown !== undefined) {
              result = toolResult({ error: `未知参数：${unknown} (${toolName})` }, true);
            } else {
              result = await handleGetDesignReference(app.db, toolArgs);
            }
          }
        } else if (
          // Page tools write atomic v2 heads only (never a legacy page folder), in one transaction.
          toolName === 'create_or_update_page' || toolName === 'save_page_draft' ||
          toolName === 'delete_page' ||
          toolName === 'accept_work_order' || toolName === 'submit_work_order' ||
          toolName === 'resolve_work_order_annotation' ||
          toolName === 'get_proposal_invitation' || toolName === 'submit_proposal' ||
          toolName === 'confirm_work_order_scope' ||
          toolName === 'advance_work_order_task' || toolName === 'execute_work_order_step' ||
          toolName === 'record_work_order_conversation' ||
          toolName === 'create_or_update_requirement' ||
          toolName === 'save_prd_draft' ||
          toolName === 'link_requirement_context_pages' ||
          toolName === 'upsert_page_flow_rules' ||
          toolName === 'save_requirement_flow' ||
          toolName === 'update_endpoint_theme' ||
          toolName === 'report_missing_ui_component' ||
          toolName === 'import_or_update_ui_library' ||
          toolName === 'publish_ui_library' ||
          toolName === 'propose_architecture_adr' ||
          toolName === 'reply_dev_issue' ||
          toolName === 'upsert_acceptance_criteria' ||
          toolName === 'upsert_tracking_event'
        ) {
          result = runTransaction(app.db, () => call());
        } else {
          result = call();
        }
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        result = toolResult({ status: error.statusCode, error: error.message, ...error.details }, true);
      }
      return {
        jsonrpc: '2.0',
        id,
        result
      };
    }

    return reply.code(404).send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${body.method}` }
    });
  });
}
