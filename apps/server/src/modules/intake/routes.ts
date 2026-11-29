import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import {
  addSource, recover,
  bind,
  candidates,
  context,
  intake,
  publicRow,
  visible,
  type IntakeRow,
  type TargetKind,
} from './service.js';

export function registerIntake(app: FastifyInstance) {
  const db = app.db,
    path = '/api/projects/:id/intake';
  type Route = {
    Params: { id: string; entry: string };
    Querystring: { entry?: string; target?: string; kind?: string; q?: string };
    Body: { recoveryRevision?:number; source?: string; quote?: string; kind: TargetKind; target: string };
  };
  app.get<Route>(path, (request) => {
    const ctx = context(db, request, request.params.id);
    const { kind, target } = request.query;
    const rows = db
      .prepare(
        'SELECT * FROM project_intake WHERE project_id=? AND (? IS NULL OR (kind=? AND target=?)) ORDER BY created_at DESC,id',
      )
      .all(ctx.project, target ?? null, kind ?? null, target ?? null) as unknown as IntakeRow[];
    const requirementChoices =
      ctx.manage && !target
        ? db
            .prepare('SELECT id,title FROM requirements WHERE project_id=? AND deleted_at IS NULL ORDER BY title')
            .all(ctx.project)
            .filter((r) => !ctx.allowedRequirementIds || ctx.allowedRequirementIds.has(String(r.id)))
        : [];
    return {
      items: rows
        .filter(
          (r) =>
            (target || ctx.manage || ctx.owner === r.owner || request.query.entry === r.id) && visible(db, r, ctx),
        )
        .map(r=>publicRow(db,ctx,r)),
      canManage: ctx.manage,
      requirementChoices,
      needsRequirement: !!ctx.allowedRequirementIds,
    };
  });
  app.post<Route>(path, (request) =>
    runTransaction(db, () =>
      addSource(db, context(db, request, request.params.id), request.body?.source, request.body?.quote),
    ),
  );
  app.get<Route>(path + '/:entry/matches', (request) => {
    const ctx = context(db, request, request.params.id),
      row = intake(db, request.params.entry, ctx);
    return {
      items: candidates(
        db,
        ctx,
        row,
        String(request.query.q ?? '')
          .trim()
          .slice(0, 150),
      ),
    };
  });
  app.post<Route>(path + '/:entry/recover',(req)=>runTransaction(db,()=>recover(db,context(db,req,req.params.id),req.params.entry,req.body?.kind,req.body?.target)));
  app.post<Route>(path + '/:entry/attach', (request) =>
    runTransaction(db, () =>
      bind(
        db,
        context(db, request, request.params.id),
        request.params.entry,
        request.body?.kind,
        request.body?.target,
        'attach',request.body?.recoveryRevision,
      ),
    ),
  );
}
