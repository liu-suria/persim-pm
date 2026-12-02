import { commandTransaction } from '../../utils/command.js';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { briefCriteria } from './brief/brief-versions.js';
import { acceptanceWithBrief, assertAcceptanceAccess, returnOrder } from './work-order-commands.js';
import { orderAccess, readOrder, readRequestedOrder } from '../work-order-model/order-access.js';
import { criterionSources, readCriterionReview, reviewCriteria } from './criterion-review.js';

export function registerCriterionRoutes(app: FastifyInstance) {
  const path = '/api/work-orders/:id/criterion-review';
  app.get<{ Params: { id: string }; Querystring: { briefVersionId?: string; receiptId?: string } }>(path, (req) => {
    const { order: wo, access } = readRequestedOrder(app.db, req, req.params.id);
    const review = readCriterionReview(app.db, wo, access, req.query.receiptId);
    return {
      review,
      sources: req.query.briefVersionId
        ? Object.entries(criterionSources(app.db, wo, access)).map(([id, v]) => ({ id, label: v.label }))
        : [],
      criteria: req.query.briefVersionId ? briefCriteria(app.db, wo.id, req.query.briefVersionId, access) : [],
      deliveryRevision:
        review && !req.query.receiptId && wo.status === 'awaiting_review'
          ? acceptanceWithBrief(app.db, wo, access).revision
          : null
    };
  });
  app.post<{
    Params: { id: string };
    Body: { receiptId?: string; revision?: string; deliveryRevision?: string; items?: unknown };
  }>(path, (req, reply) =>
    commandTransaction(app.db, reply, () => {
      const wo = readOrder(app.db, req.params.id);
      const access = orderAccess(app.db, req, wo.project_id);
      assertAcceptanceAccess(app.db, wo, access);
      const actor = workbenchActor(req);
      const result = reviewCriteria(
        app.db,
        wo,
        access,
        actor,
        req.body ?? {},
        wo.status === 'awaiting_review' ? acceptanceWithBrief(app.db, wo, access).revision : ''
      );
      if (result.gaps.length)
        returnOrder(
          app.db,
          wo,
          actor,
          '逐项验收已退回，请查看本次回执中的具体缺口',
          access,
          false,
          result.gaps.join('\n')
        );
      return { ok: true };
    })
  );
}
