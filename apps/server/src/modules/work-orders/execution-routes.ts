import { collaborationTimings } from './collaboration-timings.js';
import { registerCollaborationActivity } from './collaboration-activity.js';
import type { FastifyInstance } from 'fastify';
import { proposeWorkOrderDelivery } from '@persim/shared';
import { workbenchActor } from '../../utils/actor.js';
import { buildDefaultPipeline, selectDeliveryKind } from './work-order-pipeline.js';
import { assertOrderAccess, orderAccess, readOrder, commandTransaction } from './work-order-commands.js';
import { delegationChoices, executions, stepCommand } from './step-executions.js';

export function registerExecutionRoutes(app: FastifyInstance) {
  registerCollaborationActivity(app);
  app.get<{ Params: { id: string }; Querystring: { goal?: string; workflowType?: string; deliveryKind?: string } }>(
    '/api/projects/:id/work-order-delegation',
    async (request) => {
      const access = orderAccess(app.db, request, request.params.id);
      const pipe = buildDefaultPipeline('open', request.query.workflowType);
      selectDeliveryKind(
        pipe,
        request.query.deliveryKind ?? proposeWorkOrderDelivery(request.query.goal ?? '', request.query.workflowType),
      );
      return delegationChoices(app.db, request.params.id, pipe, access);
    },
  );
  app.get<{ Params: { id: string }; Querystring:{view?:string} }>('/api/work-orders/:id/executions', async (request) => {
    const wo = readOrder(app.db, request.params.id);
    const access = orderAccess(app.db, request, wo.project_id);
    assertOrderAccess(app.db, wo, access);
    if(request.query.view==='timing') return collaborationTimings(app.db,wo,access,!request.workbenchRole || ['pm','admin'].includes(request.workbenchRole));
    return executions(app.db, wo, access);
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/work-orders/:id/executions',
    async (request, reply) =>
      commandTransaction(app.db, reply, () => {
        const wo = readOrder(app.db, request.params.id);
        const access = orderAccess(app.db, request, wo.project_id);
        assertOrderAccess(app.db, wo, access);
        const actor = workbenchActor(request);
        stepCommand(
          app.db,
          wo,
          request.body ?? {},
          { actor, key: 'manual:' + (request.workbenchUser?.id || actor), source: 'manual', human: true },
          access,
        );
        return executions(app.db, readOrder(app.db, wo.id), access);
      }),
  );
}
