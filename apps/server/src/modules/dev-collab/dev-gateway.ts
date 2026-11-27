import { listEnabledDictionaryKeys } from '../project-config/dictionaries.js';
import { listEnabledProjectStatuses } from '../project-config/status-config.js';
import { ensureDevIssueCategory } from '../project-config/dictionaries.js';
import { applyReviewStatusChange } from '../project-config/status-service.js';
import { getOpenDevIssueStatuses, isValidDevIssueStatus } from '../project-config/dictionaries.js';
import { workbenchVersion } from '../../version.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import {
  getProjectStatusLabel,
  isValidProjectStatus,
  REQUIREMENT_LIFECYCLE_MAP
} from '../project-config/status-config.js';
import { loadProjectEndpointStyleKits } from '../templates/endpoint-style-kits.js';
import {
  evaluateContractAlignmentAndDiff,
  mapContractRow,
  mapDevIssueRow,
  parseOpenApiSpec,
  serializeContractSummaryPayload,
  VALID_CONTRACT_STATUSES,
  VALID_ISSUE_STATUSES,
  type ContractRow,
  type DevIssueRow
} from './routes.js';
import {
  type AuthenticatedDevToken,
  DEV_MCP_TOOLS,
  type DevAuthResult,
  type JsonRpcRequest,
  VALID_DEV_STATUSES,
  ackProjectContract,
  authenticateDevToken,
  buildConfirmedDevHandoff,
  createProjectDevIssue,
  extractBearerToken,
  listProjectDevIssues,
  mcpToolResult,
  publishProjectContract,
  reportEntityDevProgress,
  safeParseJson,
  updateEntityDevStatus,
  updateProjectDevIssue,
} from './dev-gateway-service.js';

export * from './dev-gateway-service.js';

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
      if (!handoff) return reply.code(404).send({ error: 'Project not found' });
      return handoff;
    }
  );

  app.post<{ Body: { kind?: string; id?: string; status?: string } }>(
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

      let result;
      switch (toolName) {
        case 'get_dev_handoff': {
          const filter = typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId.trim() : '';
          const handoff = buildConfirmedDevHandoff(app.db, auth.token.projectId, auth.token, filter);
          result = handoff ? mcpToolResult(handoff) : mcpToolResult({ error: 'Project not found' }, true);
          break;
        }
        case 'get_requirement_spec': {
          const reqFilter =
            typeof toolArgs.requirementId === 'string' ? toolArgs.requirementId.trim() : '';
          if (!reqFilter) {
            result = mcpToolResult({ error: 'requirementId is required' }, true);
          } else {
            const handoff = buildConfirmedDevHandoff(app.db, auth.token.projectId, auth.token, reqFilter);
            if (!handoff) {
              result = mcpToolResult({ error: 'Project not found' }, true);
            } else {
              const filtered = handoff;
              if (filtered.confirmedRequirements.length === 0) {
                result = mcpToolResult(
                  { error: `Confirmed requirement not found: ${reqFilter}` },
                  true
                );
              } else {
                result = mcpToolResult({
                  snapshot: filtered.snapshot,
                  project: filtered.project,
                  requirement: filtered.confirmedRequirements[0],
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
        case 'update_dev_status': {
          const updated = updateEntityDevStatus(app.db, auth.token, {
            kind: typeof toolArgs.kind === 'string' ? toolArgs.kind : undefined,
            id: typeof toolArgs.id === 'string' ? toolArgs.id : undefined,
            status: typeof toolArgs.status === 'string' ? toolArgs.status : undefined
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
            previewUrl: typeof toolArgs.previewUrl === 'string' ? toolArgs.previewUrl : undefined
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
          result = published.ok
            ? mcpToolResult({ contract: published.contract })
            : mcpToolResult({ error: published.error }, true);
          break;
        }
        case 'ack_contract': {
          const contractId = typeof toolArgs.contractId === 'string' ? toolArgs.contractId.trim() : '';
          if (!contractId) {
            result = mcpToolResult({ error: 'contractId is required' }, true);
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
            result = mcpToolResult({ error: 'issueId is required' }, true);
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
