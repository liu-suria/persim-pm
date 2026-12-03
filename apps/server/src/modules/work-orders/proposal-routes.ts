import { CommandError, commandTransaction } from '../../utils/command.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ProposalSignChange } from '@persim/shared';
import { workbenchActor } from '../../utils/actor.js';
import { requestOrigin } from '../../utils/request-origin.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { assertOrderAccess, orderAccess, readOrder } from '../work-order-model/order-access.js';
import {
  addProposalInvite,
  clarifyProposalRound,
  closeProposalRound,
  openProposalRound,
  previewProposalInvite,
  proposalWorkspace,
  rotateProposalInvite,
  submitProposal,
  type ProposalContext,
} from './proposal-rounds.js';
import { analyzeProposals, getProposalReview, saveProposalReview, signProposalReview } from './proposal-review.js';
import { isConfigAdmin } from '@persim/shared';

const path = '/api/work-orders/:id/proposals';
type Params = { id: string };
type Body = Record<string, unknown> & ProposalSignChange & { roundId: string };

function ownerContext(app: FastifyInstance, request: FastifyRequest, orderId: string): ProposalContext {
  const db = app.db;
  const wo = readOrder(db, orderId);
  const access = orderAccess(db, request, wo.project_id);
  if (app.authRequired) {
    const user = resolveSessionUser(db, request.cookies[SESSION_COOKIE_NAME])?.user;
    if (!user || !isConfigAdmin(user.role)) throw new CommandError('仅负责人可处理需求竞稿', 403);
    access.projectScope = getWorkbenchProjectScope(db, user) ?? undefined;
  }
  assertOrderAccess(db, wo, access);
  return { db, wo, access, actor: workbenchActor(request), origin: requestOrigin(request) };
}

export function registerProposalRoutes(app: FastifyInstance) {
  app.get<{ Params: Params; Querystring: { roundId?: string } }>(path, async (request) => {
    const ctx = ownerContext(app, request, request.params.id);
    return request.query.roundId === undefined ? proposalWorkspace(ctx) : getProposalReview(ctx, request.query.roundId);
  });
  app.post<{ Params: Params; Body: Body }>(path, async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object') throw new CommandError('请提供竞稿操作', 400);
    const context = () => ownerContext(app, request, request.params.id);
    if (body.workOrderId !== undefined && body.workOrderId !== request.params.id)
      throw new CommandError('回执工单不匹配', 400);
    if (body.action === 'compare') {
      try {
        return await analyzeProposals(app, context(), body.roundId, body, context);
      } catch (error) {
        if (error instanceof CommandError) return reply.code(error.statusCode).send({ error: error.message });
        throw error;
      }
    }
    return commandTransaction(app.db, reply, () => {
      const ctx = context();
      switch (body.action) {
        case 'open':
          return openProposalRound(ctx, body);
        case 'add_invite':
          return addProposalInvite(ctx, body);
        case 'renew_invite':
          return rotateProposalInvite(ctx, body);
        case 'preview_invite':
          return previewProposalInvite(ctx, body);
        case 'submit':
          return submitProposal(ctx, body);
        case 'close':
          return { id: closeProposalRound(ctx, body).id };
        case 'clarify':
          return clarifyProposalRound(ctx, body);
        case 'review':
          return saveProposalReview(ctx, body.roundId, body);
        case 'sign':
          return signProposalReview(ctx, body.roundId, body, requestOrigin(request));
        default:
          throw new CommandError('未知竞稿操作', 400);
      }
    });
  });
}
