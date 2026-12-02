import type { FastifyInstance } from 'fastify';
import type { ModelPersonaDialect, WorkOrderBriefResponse } from '@persim/shared';
import { requestHost, requestOrigin } from '../../../utils/request-origin.js';
import { handoffChanges } from '../handoff-changes.js';
import { readRequestedOrder } from '../../work-order-model/order-access.js';
import { executions } from '../step-executions.js';
import { readBrief } from './brief-versions.js';

/** A work order's issued brief (full text and the light relay), with the current step instruction. */
export function registerWorkOrderBriefRoutes(app: FastifyInstance): void {
  app.get<{
    Params: { id: string };
    Querystring: { dialect?: ModelPersonaDialect; briefVersionId?: string; taskId?: string };
  }>('/api/work-orders/:id/brief', async (request, reply) => {
    const reqOrigin = requestHost(request) ? requestOrigin(request) : undefined;

    const { order, access } = readRequestedOrder(app.db, request, request.params.id);
    const assembled = readBrief(app.db, request.params.id, {
      access,
      origin: reqOrigin,
      dialect: request.query?.dialect
    }, request.query?.briefVersionId);
    if (!assembled) {
      return reply.code(404).send({ error: 'Work order not found' });
    }
    const { briefVersionId, taskId } = request.query;
    if (briefVersionId && !taskId) return assembled satisfies WorkOrderBriefResponse;
    const view = executions(app.db, order, access);
    const instruction = taskId ? view.tasks.find(task => task.id === taskId)?.instruction : view.nextInstruction;
    if (!instruction) return reply.code(404).send({error:'此步骤不可查看'});
    const selected = taskId && view.tasks.find(t => t.id === taskId);
    const supplement = selected && handoffChanges(app.db, order, access, selected, view.currentVersion);
    const text = supplement ? {
      fullBrief: assembled.fullBrief + '\n\n' + supplement,
      relayPrompt: assembled.relayPrompt + '\n\n' + supplement,
      brief: assembled.brief + '\n\n' + supplement
    } : {};
    return { ...assembled, ...text, executionInstruction:instruction } satisfies WorkOrderBriefResponse;
  });
}
