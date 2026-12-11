import { workbenchVersion } from '../../version.js';
import type { FastifyInstance } from 'fastify';
import { ackProjectContract, createProjectDevIssue, listProjectDevIssues, publishProjectContract, reportEntityDevProgress, updateEntityDevStatus, updateProjectDevIssue } from './dev-gateway-service.js';
import { authenticateDevToken } from '../review-access/dev-auth.js';
import { DEV_MCP_TOOLS, type JsonRpcRequest, mcpToolResult } from './dev-mcp-protocol.js';
import { buildConfirmedDevHandoff } from './confirmed-handoff.js';
import { compileProjectEndpointDesignMd } from '../templates/endpoint-style-kits.js';
import { handleGetProjectContextPack } from '../lifecycle/context-pack.js';
import { updateTrackingEventStatus } from '../lifecycle/tracking-service.js';
import { evaluateArchitectureCompliance } from '../architecture/compliance.js';
import { readProjectArchitecture } from '../architecture/registry.js';
import { readStrategyDelivery } from '../architecture/delivery.js';
import { analyzeArchitectureImpact } from '../architecture/impact.js';
import { canAccessInternalArchitecture } from '../mcp/tool-scope.js';
import { CommandError } from '../../utils/command.js';
import type { ArchitectureImpactKind, ArchitectureSection, TrackingEventStatus } from '@persim/shared';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';

export async function registerDevGatewayRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { requirementId?: string; requirement?: string } }>(
    '/api/dev/handoff',
    async (request, reply) => {
      const auth = authenticateDevToken(app.db, request);
      if (!auth.ok) {
        return reply.code(auth.statusCode).send({ error: auth.error });
      }

      const filter = (request.query?.requirementId ?? request.query?.requirement ?? '').trim();
      const handoff = buildConfirmedDevHandoff(app.db, auth.token.projectId, auth.token, filter);
      if (!handoff) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      return handoff;
    }
  );

  app.post<{ Body: { kind?: string; id?: string; status?: string; ownerConfirmation?: string } }>(
    '/api/dev/status',
    async (request, reply) => {
      const auth = authenticateDevToken(app.db, request);
      if (!auth.ok) {
        return reply.code(auth.statusCode).send({ error: auth.error });
      }
      const res = updateEntityDevStatus(app.db, auth.token, request.body ?? {});
      if (!res.ok) {
        return reply.code(res.statusCode).send({ error: res.error });
      }
      return res;
    }
  );

  app.post<{
    Body: {
      entityType?: 'requirement' | 'page';
      entityId?: string;
      code?: string;
      status?: string;
      note?: string;
      branch?: string;
      previewUrl?: string;
      ownerConfirmation?: string;
    };
  }>('/api/dev/progress', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }
    const res = reportEntityDevProgress(app.db, auth.token, request.body ?? {});
    if (!res.ok) {
      return reply.code(res.statusCode).send({ error: res.error });
    }
    return res;
  });

  app.post<{
    Body: {
      requirementId?: string | null;
      title?: string;
      format?: 'json' | 'yaml';
      specText?: string;
      version?: string;
      status?: 'draft' | 'published' | 'deprecated';
    };
  }>('/api/dev/contracts', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }

    const result = publishProjectContract(app.db, auth.token, request.body ?? {});
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return reply.code(201).send({ contract: result.contract });
  });

  app.post<{
    Params: { contractId: string };
    Body: { specHash?: string; expectedVersion?: string; note?: string };
  }>('/api/dev/contracts/:contractId/ack', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }

    const result = ackProjectContract(app.db, auth.token, request.params.contractId, request.body?.expectedVersion, request.body?.specHash, request.body?.note);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return { contract: result.contract };
  });

  app.get<{
    Querystring: { status?: string; requirementId?: string; contractId?: string; toTrack?: string };
  }>('/api/dev/issues', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }

    const issues = listProjectDevIssues(app.db, auth.token, request.query ?? {});
    return { issues };
  });

  app.post<{
    Body: {
      requirementId?: string | null;
      contractId?: string | null;
      pageId?: string | null;
      toTrack?: string;
      category?: string;
      title?: string;
      description?: string;
    };
  }>('/api/dev/issues', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }

    const result = createProjectDevIssue(app.db, auth.token, request.body ?? {});
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return reply.code(201).send({ issue: result.issue, notificationCreated: result.notificationCreated });
  });

  app.patch<{
    Params: { issueId: string };
    Body: {
      status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
      reply?: string;
      toTrack?: string;
      category?: string;
    };
  }>('/api/dev/issues/:issueId', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }

    const result = updateProjectDevIssue(app.db, auth.token, request.params.issueId, request.body ?? {});
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return { issue: result.issue };
  });

  // Streamable HTTP GET probe: advertise OAuth 2.1 discovery when unauthenticated, 405 when authenticated
  app.get('/dev-mcp', async (request, reply) => {
    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({ error: auth.error });
    }
    return reply.code(405).header('Allow', 'POST').send({ error: 'Use POST for JSON-RPC Streamable HTTP requests' });
  });

  app.post<{ Body: JsonRpcRequest }>('/dev-mcp', async (request, reply) => {
    const body = (request.body && typeof request.body === 'object' ? request.body : {}) as JsonRpcRequest;
    const id = body.id ?? null;

    const auth = authenticateDevToken(app.db, request);
    if (!auth.ok) {
      return reply.code(auth.statusCode).send({
        jsonrpc: '2.0',
        id,
        error: {
          code: auth.statusCode === 403 ? -32003 : -32001,
          message: auth.error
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
            name: 'project-dev-mcp',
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
          tools: DEV_MCP_TOOLS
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

      const tool = DEV_MCP_TOOLS.find(tool => tool.name === toolName);
      const unknown = tool && Object.keys(toolArgs).find(key => !Object.hasOwn(tool.inputSchema.properties, key));
      if (unknown !== undefined) return { jsonrpc: '2.0', id, result: mcpToolResult({ error: `未知参数：${unknown} (${toolName})` }, true) };

      let result;
      switch (toolName) {
        case 'get_dev_handoff': {
          const filter = typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId.trim() : '';
          const handoff = buildConfirmedDevHandoff(app.db, auth.token.projectId, auth.token, filter);
          result = handoff ? mcpToolResult(handoff) : mcpToolResult({ error: PROJECT_NOT_FOUND }, true);
          break;
        }
        case 'get_requirement_spec': {
          const reqFilter =
            typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId.trim() : '';
          if (!reqFilter) {
            result = mcpToolResult({ error: '请提供 requirementId' }, true);
          } else {
            const handoff = buildConfirmedDevHandoff(app.db, auth.token.projectId, auth.token, reqFilter);
            if (!handoff) {
              result = mcpToolResult({ error: PROJECT_NOT_FOUND }, true);
            } else {
              const filtered = handoff;
              if (filtered.confirmedRequirements.length === 0) {
                result = mcpToolResult(
                  { error: `未找到已确认的需求：${reqFilter}` },
                  true
                );
              } else {
                result = mcpToolResult({
                  snapshot: filtered.snapshot,
                  sharedFiles: filtered.sharedFiles,
                  requirementFlows: filtered.requirementFlows,
                  project: filtered.project,
                  requirement: filtered.confirmedRequirements[0],
                  acceptanceCriteria: filtered.confirmedRequirements[0].acceptanceCriteria,
                  trackingEvents: filtered.confirmedRequirements[0].trackingEvents,
                  endpoints: filtered.endpoints,
                  vocabulary: filtered.vocabulary,
                  endpointStyleKits: filtered.endpointStyleKits,
                  specs: filtered.specs,
                  fieldRegistry: filtered.fieldRegistry,
                  publishedContracts: filtered.publishedContracts,
                  openIssues: filtered.openIssues
                });
              }
            }
          }
          break;
        }
        case 'get_endpoint_design_md': {
          const endpointId =
            typeof toolArgs.endpointId === 'string' ? toolArgs.endpointId.trim() : '';
          if (!endpointId) {
            result = mcpToolResult({ error: '请提供 endpointId' }, true);
          } else {
            const compiled = compileProjectEndpointDesignMd(app.db, auth.token.projectId, endpointId);
            if (!compiled) {
              result = mcpToolResult(
                { error: '无法生成端 DESIGN.md（产品端不存在或不属于当前项目）' },
                true
              );
            } else {
              result = mcpToolResult({
                projectId: compiled.projectId,
                projectName: compiled.projectName,
                endpointId: compiled.endpoint.id,
                endpointCode: compiled.endpoint.code,
                endpointName: compiled.endpoint.name,
                endpointKind: compiled.endpoint.kind,
                presetKey: compiled.presetKey,
                presetName: compiled.presetName ?? null,
                pinnedReferenceCount: compiled.pinnedCount,
                designMd: compiled.markdown
              });
            }
          }
          break;
        }
        case 'get_project_context_pack': {
          if (auth.token.canViewPrd === false || auth.token.allowedRequirementIds) {
            result = mcpToolResult({ error: '当前研发令牌无权读取项目战略上下文包' }, true);
          } else {
            const project = resolveActiveProject(app.db, auth.token.projectId);
            result = project
              ? mcpToolResult(handleGetProjectContextPack(app.db, project.id))
              : mcpToolResult({ error: PROJECT_NOT_FOUND }, true);
          }
          break;
        }
        case 'get_project_architecture':
        case 'check_architecture_impact': {
          if (!canAccessInternalArchitecture(auth.token, Boolean(request.reviewSiteProjectId))) {
            result = mcpToolResult({ error: '当前研发令牌无权使用此工具' }, true);
            break;
          }
          const project = resolveActiveProject(app.db, auth.token.projectId);
          if (!project) {
            result = mcpToolResult({ error: PROJECT_NOT_FOUND }, true);
            break;
          }
          const strArg = (k: string) => (typeof toolArgs[k] === 'string' && toolArgs[k].trim() ? toolArgs[k].trim() : undefined);
          const numArg = (k: string) => (typeof toolArgs[k] === 'number' && Number.isFinite(toolArgs[k]) ? toolArgs[k] : undefined);
          try {
            if (toolName === 'get_project_architecture') {
              const sec = strArg('section') ?? 'summary';
              if (sec === 'delivery') {
                result = mcpToolResult(readStrategyDelivery(app.db, project.id, {
                  kpiId: strArg('key'),
                  cursor: strArg('cursor'),
                  limit: numArg('limit'),
                  canViewContracts: auth.token.canViewContracts !== false,
                  confirmedOnly: true,
                }));
              } else if (!['summary', 'entities', 'adrs', 'capabilities'].includes(sec)) {
                result = mcpToolResult({ error: `无效的 section 参数: ${sec}` }, true);
              } else {
                result = mcpToolResult(readProjectArchitecture(app.db, project.id, {
                  section: sec as ArchitectureSection,
                  key: strArg('key'),
                  endpointId: strArg('endpointId'),
                  requirementId: strArg('requirementId'),
                  status: strArg('status'),
                  cursor: strArg('cursor'),
                  limit: numArg('limit'),
                }));
              }
            } else {
              result = mcpToolResult(analyzeArchitectureImpact(app.db, project.id, {
                kind: strArg('kind') as ArchitectureImpactKind,
                key: strArg('key') ?? '',
                endpointId: strArg('endpointId'),
                member: strArg('member'),
                cursor: strArg('cursor'),
                limit: numArg('limit'),
                canViewContracts: auth.token.canViewContracts !== false,
                confirmedOnly: true,
              }));
            }
          } catch (err) {
            if (err instanceof CommandError) result = mcpToolResult({ error: err.message, code: err.code }, true);
            else throw err;
          }
          break;
        }
        case 'update_dev_status': {
          const updated = updateEntityDevStatus(app.db, auth.token, {
            kind: typeof toolArgs.kind === 'string' ? toolArgs.kind : undefined,
            id: typeof toolArgs.id === 'string' ? toolArgs.id : undefined,
            status: typeof toolArgs.status === 'string' ? toolArgs.status : undefined,
            ownerConfirmation: typeof toolArgs.ownerConfirmation === 'string' ? toolArgs.ownerConfirmation : undefined
          });
          result = updated.ok
            ? mcpToolResult(updated)
            : mcpToolResult({ error: updated.error }, true);
          break;
        }
        case 'update_dev_progress': {
          const reported = reportEntityDevProgress(app.db, auth.token, {
            entityType: typeof toolArgs.entityType === 'string' ? toolArgs.entityType : undefined,
            entityId: typeof toolArgs.entityId === 'string' ? toolArgs.entityId : undefined,
            code: typeof toolArgs.code === 'string' ? toolArgs.code : undefined,
            status: typeof toolArgs.status === 'string' ? toolArgs.status : undefined,
            note: typeof toolArgs.note === 'string' ? toolArgs.note : undefined,
            branch: typeof toolArgs.branch === 'string' ? toolArgs.branch : undefined,
            previewUrl: typeof toolArgs.previewUrl === 'string' ? toolArgs.previewUrl : undefined,
            ownerConfirmation: typeof toolArgs.ownerConfirmation === 'string' ? toolArgs.ownerConfirmation : undefined
          });
          result = reported.ok
            ? mcpToolResult(reported)
            : mcpToolResult({ error: reported.error }, true);
          break;
        }
        case 'publish_contract': {
          const published = publishProjectContract(app.db, auth.token, {
            title: typeof toolArgs.title === 'string' ? toolArgs.title : undefined,
            specText: typeof toolArgs.specText === 'string' ? toolArgs.specText : undefined,
            format:
              toolArgs.format === 'json' || toolArgs.format === 'yaml'
                ? toolArgs.format
                : undefined,
            version: typeof toolArgs.version === 'string' ? toolArgs.version : undefined,
            requirementId:
              typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId : null
          });
          if (published.ok) {
            const compliance = evaluateArchitectureCompliance(app.db, auth.token.projectId, {
              extraArtifacts: [
                {
                  sourceKind: 'contract',
                  sourceId: published.contract.id,
                  sourceTitle: published.contract.title,
                  text: typeof toolArgs.specText === 'string' ? toolArgs.specText : '',
                  isNormative: true,
                },
              ],
              skipDbArtifacts: true,
              includeStrategyGaps: false,
            });
            result = mcpToolResult({
              contract: published.contract,
              architectureFindings: compliance.findings,
              architectureErrorCount: compliance.errorCount,
            });
          } else {
            result = mcpToolResult({ error: published.error }, true);
          }
          break;
        }
        case 'ack_contract': {
          const contractId = typeof toolArgs.contractId === 'string' ? toolArgs.contractId.trim() : '';
          if (!contractId) {
            result = mcpToolResult({ error: '请提供 contractId' }, true);
          } else {
            const acked = ackProjectContract(
              app.db,
              auth.token,
              contractId,
              toolArgs.expectedVersion,
              toolArgs.specHash,
              typeof toolArgs.note === 'string' ? toolArgs.note : undefined
            );
            result = acked.ok
              ? mcpToolResult({ contract: acked.contract })
              : mcpToolResult({ error: acked.error }, true);
          }
          break;
        }
        case 'list_dev_issues': {
          const issues = listProjectDevIssues(app.db, auth.token, {
            requirementId: typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId : undefined,
            contractId: typeof toolArgs.contractId === 'string' ? toolArgs.contractId : undefined,
            status: typeof toolArgs.status === 'string' ? toolArgs.status : undefined,
            toTrack: typeof toolArgs.toTrack === 'string' ? toolArgs.toTrack : undefined
          });
          result = mcpToolResult({ issues });
          break;
        }
        case 'report_dev_issue': {
          const created = createProjectDevIssue(app.db, auth.token, {
            title: typeof toolArgs.title === 'string' ? toolArgs.title : undefined,
            description:
              typeof toolArgs.description === 'string' ? toolArgs.description : undefined,
            toTrack: typeof toolArgs.toTrack === 'string' ? toolArgs.toTrack : undefined,
            category: typeof toolArgs.category === 'string' ? toolArgs.category : undefined,
            requirementId:
              typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId : null,
            contractId: typeof toolArgs.contractId === 'string' ? toolArgs.contractId : null,
            pageId: typeof toolArgs.pageId === 'string' ? toolArgs.pageId : null
          });
          result = created.ok
            ? mcpToolResult({ issue: created.issue, notificationCreated: created.notificationCreated })
            : mcpToolResult({ error: created.error }, true);
          break;
        }
        case 'update_dev_issue': {
          const issueId = typeof toolArgs.issueId === 'string' ? toolArgs.issueId.trim() : '';
          if (!issueId) {
            result = mcpToolResult({ error: '请提供 issueId' }, true);
          } else {
            const updated = updateProjectDevIssue(app.db, auth.token, issueId, {
              status:
                typeof toolArgs.status === 'string'
                  ? (toolArgs.status as 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed')
                  : undefined,
              reply: typeof toolArgs.reply === 'string' ? toolArgs.reply : undefined,
              toTrack: typeof toolArgs.toTrack === 'string' ? toolArgs.toTrack : undefined,
              category: typeof toolArgs.category === 'string' ? toolArgs.category : undefined
            });
            result = updated.ok
              ? mcpToolResult({ issue: updated.issue })
              : mcpToolResult({ error: updated.error }, true);
          }
          break;
        }
        case 'update_tracking_event_status': {
          const eventId = typeof toolArgs.eventId === 'string' ? toolArgs.eventId.trim() : '';
          const status = typeof toolArgs.status === 'string' ? toolArgs.status.trim() : '';
          if (!eventId || !status) {
            result = mcpToolResult({ error: '请提供 eventId 和 status' }, true);
            break;
          }
          if (auth.token.allowedRequirementIds) {
            const row = app.db
              .prepare('SELECT requirement_id FROM project_tracking_events WHERE id = ? AND project_id = ?')
              .get(eventId, auth.token.projectId) as { requirement_id: string | null } | undefined;
            if (row && (!row.requirement_id || !auth.token.allowedRequirementIds.has(row.requirement_id))) {
              result = mcpToolResult({ error: '该埋点事件超出当前研发令牌的授权范围' }, true);
              break;
            }
          }
          try {
            const event = updateTrackingEventStatus(
              app.db,
              auth.token.projectId,
              eventId,
              status as TrackingEventStatus,
              `dev:${auth.token.track}:${auth.token.label}`
            );
            result = mcpToolResult({ ok: true, event });
          } catch (err) {
            if (err instanceof CommandError) {
              result = mcpToolResult({ error: err.message, status: err.statusCode }, true);
            } else {
              throw err;
            }
          }
          break;
        }
        default:
          result = mcpToolResult({ error: `Unknown tool: ${toolName}` }, true);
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
