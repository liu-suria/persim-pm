/** Tracking Plan REST routes (strictly internal workbench-only). */
import type { FastifyInstance } from 'fastify';
import type { TrackingEventProperty, TrackingEventStatus } from '@persim/shared';
import { workbenchActor } from '../../utils/actor.js';
import { CommandError } from '../../utils/command.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import {
  deleteTrackingEvent,
  listTrackingEvents,
  updateTrackingEventStatus,
  upsertTrackingEvent,
} from './tracking-service.js';

export async function registerTrackingRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string };
    Querystring: {
      requirementId?: string;
      endpointId?: string;
      kpiId?: string;
      status?: TrackingEventStatus;
    };
  }>('/api/projects/:id/tracking-events', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    try {
      const events = listTrackingEvents(app.db, project.id, {
        requirementId: request.query?.requirementId || undefined,
        endpointId: request.query?.endpointId || undefined,
        kpiId: request.query?.kpiId || undefined,
        status: request.query?.status || undefined,
      });
      return { events };
    } catch (err) {
      if (err instanceof CommandError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string | null;
      endpointId?: string | null;
      kpiId?: string | null;
      eventKey?: string;
      eventName?: string;
      triggerAction?: string;
      properties?: TrackingEventProperty[];
      status?: TrackingEventStatus;
      owner?: string;
    };
  }>('/api/projects/:id/tracking-events', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    try {
      const { event } = upsertTrackingEvent(
        app.db,
        project.id,
        request.body ?? {},
        workbenchActor(request)
      );
      return reply.code(201).send({ event });
    } catch (err) {
      if (err instanceof CommandError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.patch<{
    Params: { id: string; eventId: string };
    Body: {
      requirementId?: string | null;
      endpointId?: string | null;
      kpiId?: string | null;
      eventKey?: string;
      eventName?: string;
      triggerAction?: string;
      properties?: TrackingEventProperty[];
      status?: TrackingEventStatus;
      owner?: string;
    };
  }>('/api/projects/:id/tracking-events/:eventId', async (request, reply) => {
    if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const body = request.body ?? {};
    const actor = workbenchActor(request);
    const hasNonStatusField =
      body.requirementId !== undefined ||
      body.endpointId !== undefined ||
      body.kpiId !== undefined ||
      body.eventKey !== undefined ||
      body.eventName !== undefined ||
      body.triggerAction !== undefined ||
      body.properties !== undefined ||
      body.owner !== undefined;

    try {
      if (!hasNonStatusField && body.status !== undefined) {
        const event = updateTrackingEventStatus(
          app.db,
          project.id,
          request.params.eventId,
          body.status,
          actor
        );
        return { event };
      }
      const { event } = upsertTrackingEvent(
        app.db,
        project.id,
        { ...body, id: request.params.eventId },
        actor
      );
      return { event };
    } catch (err) {
      if (err instanceof CommandError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.delete<{ Params: { id: string; eventId: string } }>(
    '/api/projects/:id/tracking-events/:eventId',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      const deleted = deleteTrackingEvent(app.db, project.id, request.params.eventId);
      if (!deleted) return reply.code(404).send({ error: '埋点事件不存在' });
      return { ok: true };
    }
  );
}
