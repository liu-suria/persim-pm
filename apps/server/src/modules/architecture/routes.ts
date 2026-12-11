import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ArchitectureImpactKind, ArchitectureSection } from '@persim/shared';
import { CommandError, refuse } from '../../utils/command.js';
import { workbenchActor } from '../../utils/actor.js';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import { compileArchitectureBriefContext } from './brief-context.js';
import { evaluateArchitectureCompliance } from './compliance.js';
import { readStrategyDelivery } from './delivery.js';
import { analyzeArchitectureImpact } from './impact.js';
import {
  deleteDomainEntity,
  readProjectArchitecture,
  upsertDomainEntity,
} from './registry.js';
import {
  acceptProjectAdr,
  deleteActorCapability,
  upsertActorCapability,
  upsertProjectAdr,
} from './registry-mutations.js';

function handleArchitectureError(reply: FastifyReply, err: unknown) {
  if (err instanceof CommandError) {
    return reply.code(err.statusCode).send({
      error: err.message,
      code: err.code,
      ...(err.details ?? {}),
    });
  }
  throw err;
}

function resolveWorkbenchProject(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, idParam: string) {
  if (request.reviewSiteProjectId) {
    reply.code(404).send({ error: 'Not Found' });
    return null;
  }
  const project = resolveActiveProject(app.db, idParam);
  if (!project) {
    reply.code(404).send({ error: PROJECT_NOT_FOUND });
    return null;
  }
  return project;
}

function parseOptionalRevision(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    refuse('expectedRevision 必须为非负整数', 400, 'invalid_expected_revision');
  }
  return n;
}

export async function registerArchitectureRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/projects/:id/architecture
  app.get<{
    Params: { id: string };
    Querystring: {
      section?: string;
      key?: string;
      endpointId?: string;
      requirementId?: string;
      status?: string;
      cursor?: string;
      limit?: string;
    };
  }>('/api/projects/:id/architecture', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const q = request.query ?? {};
      if (q.section === 'brief') {
        return {
          projectId: project.id,
          section: 'brief',
          briefContext: compileArchitectureBriefContext(app.db, project.id, {
            endpointIds: q.endpointId ? [q.endpointId] : undefined,
            requirementIds: q.requirementId ? [q.requirementId] : undefined,
          }),
        };
      }
      const section = (q.section || 'summary') as ArchitectureSection;
      if (!['summary', 'entities', 'adrs', 'capabilities'].includes(section)) {
        return reply.code(400).send({ error: '无效的 section 参数' });
      }
      return readProjectArchitecture(app.db, project.id, {
        section,
        key: q.key || undefined,
        endpointId: q.endpointId || undefined,
        requirementId: q.requirementId || undefined,
        status: q.status || undefined,
        cursor: q.cursor || undefined,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // PUT /api/projects/:id/architecture/entities/:entityKey
  app.put<{
    Params: { id: string; entityKey: string };
    Body: unknown;
  }>('/api/projects/:id/architecture/entities/:entityKey', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      return upsertDomainEntity(app.db, project.id, request.params.entityKey, request.body, workbenchActor(request));
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // DELETE /api/projects/:id/architecture/entities/:entityKey
  app.delete<{
    Params: { id: string; entityKey: string };
    Querystring: { expectedRevision?: string };
  }>('/api/projects/:id/architecture/entities/:entityKey', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const expectedRevision = parseOptionalRevision(request.query?.expectedRevision);
      return deleteDomainEntity(app.db, project.id, request.params.entityKey, expectedRevision, workbenchActor(request));
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // PUT /api/projects/:id/architecture/adrs/:adrId
  app.put<{
    Params: { id: string; adrId: string };
    Body: unknown;
  }>('/api/projects/:id/architecture/adrs/:adrId', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      return upsertProjectAdr(app.db, project.id, request.params.adrId, request.body, workbenchActor(request));
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // POST /api/projects/:id/architecture/adrs/:adrId/accept
  app.post<{
    Params: { id: string; adrId: string };
    Body: unknown;
  }>('/api/projects/:id/architecture/adrs/:adrId/accept', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      return acceptProjectAdr(app.db, project.id, request.params.adrId, request.body, workbenchActor(request));
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // PUT /api/projects/:id/architecture/capabilities/:endpointId/:actorKey
  app.put<{
    Params: { id: string; endpointId: string; actorKey: string };
    Body: unknown;
  }>('/api/projects/:id/architecture/capabilities/:endpointId/:actorKey', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      return upsertActorCapability(
        app.db,
        project.id,
        request.params.endpointId,
        request.params.actorKey,
        request.body,
        workbenchActor(request)
      );
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // DELETE /api/projects/:id/architecture/capabilities/:endpointId/:actorKey
  app.delete<{
    Params: { id: string; endpointId: string; actorKey: string };
    Querystring: { expectedRevision?: string };
  }>('/api/projects/:id/architecture/capabilities/:endpointId/:actorKey', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const expectedRevision = parseOptionalRevision(request.query?.expectedRevision);
      return deleteActorCapability(
        app.db,
        project.id,
        request.params.endpointId,
        request.params.actorKey,
        expectedRevision,
        workbenchActor(request)
      );
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // GET /api/projects/:id/architecture/impact
  app.get<{
    Params: { id: string };
    Querystring: {
      kind?: string;
      key?: string;
      endpointId?: string;
      member?: string;
      cursor?: string;
      limit?: string;
    };
  }>('/api/projects/:id/architecture/impact', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const q = request.query ?? {};
      return analyzeArchitectureImpact(app.db, project.id, {
        kind: (q.kind || '') as ArchitectureImpactKind,
        key: q.key || '',
        endpointId: q.endpointId || undefined,
        member: q.member || undefined,
        cursor: q.cursor || undefined,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // GET /api/projects/:id/architecture/delivery
  app.get<{
    Params: { id: string };
    Querystring: { kpiId?: string; cursor?: string; limit?: string };
  }>('/api/projects/:id/architecture/delivery', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const q = request.query ?? {};
      return readStrategyDelivery(app.db, project.id, {
        kpiId: q.kpiId || undefined,
        cursor: q.cursor || undefined,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });

  // GET /api/projects/:id/architecture/compliance
  app.get<{
    Params: { id: string };
    Querystring: { requirementId?: string; pageId?: string; contractId?: string; workOrderId?: string };
  }>('/api/projects/:id/architecture/compliance', async (request, reply) => {
    const project = resolveWorkbenchProject(app, request, reply, request.params.id);
    if (!project) return;
    try {
      const q = request.query ?? {};
      return evaluateArchitectureCompliance(app.db, project.id, {
        requirementIds: q.requirementId ? [q.requirementId] : undefined,
        pageIds: q.pageId ? [q.pageId] : undefined,
        contractIds: q.contractId ? [q.contractId] : undefined,
        workOrderIds: q.workOrderId ? [q.workOrderId] : undefined,
      });
    } catch (err) {
      return handleArchitectureError(reply, err);
    }
  });
}
