import { CommandError } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { workOrderInScope, workOrderRequirementIds, type AgentContentScope } from '../auth/content-scope.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { ensureWorkOrderPipeline, foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { isConfigAdmin } from '@persim/shared';

export type TargetKind = 'requirement' | 'work_order';
export type IntakeRow = {
  id: string;
  project_id: string;
  owner: string;
  create_intent:string|null;
  source: string;
  quote: string;
  created_at: string;
  kind: TargetKind | null;
  target: string | null;
  audience: string | null;
  action: string | null;
};
export interface Candidate {
  id: string;
  kind: TargetKind | 'source';
  title: string;
  category: string;
  score: number;
}
export function context(db: DatabaseSync, request: FastifyRequest, project: string) {
  assertWorkbenchProjectAccess(request.workbenchProjectScope, project);
  if (!db.prepare('SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL').get(project))
    throw new CommandError(PROJECT_NOT_FOUND, 404);
  const actor = resolveReviewActor(db, request, project);
  const user = request.workbenchUser;
  const owner = JSON.stringify([user?.id ?? 'local', actor.memberSession?.memberId ?? null]);
  const manage = !user || isConfigAdmin(user.role);
  return {
    project,
    owner,
    manage,
    all: manage && !actor.memberSession && !actor.allowedRequirementIds,
    allowedRequirementIds: actor.allowedRequirementIds,
    canViewPrd: actor.memberPermissions?.canViewPrd,
  };
}
type Context = ReturnType<typeof context>;
function scopeMatches(row: IntakeRow, allowed?: ReadonlySet<string> | null) {
  if (!allowed) return true;
  const ids = row.audience ? (JSON.parse(row.audience) as string[]) : [];
  return ids.length > 0 && ids.every((id) => allowed.has(id));
}
function order(db: DatabaseSync, p: string, id: string) {
  return db.prepare('SELECT * FROM work_orders WHERE project_id=? AND id=?').get(p, id) as unknown as
    WorkOrderRow | undefined;
}
function canSeeOrder(db: DatabaseSync, p: string, wo: WorkOrderRow | undefined, access: AgentContentScope) {
  return wo && !foreignWorkOrderReferences(db, p, [wo]).size && workOrderInScope(db, access, wo);
}
function targetDeleted(db:DatabaseSync,row:IntakeRow) {
  if (!row.kind || !row.target) return false;
  const table=row.kind==='requirement' ? 'requirements' : 'work_orders';
  return !db.prepare('SELECT 1 FROM '+table+' WHERE project_id=? AND id=?'+(row.kind==='requirement'?' AND deleted_at IS NULL':''))
    .get(row.project_id,row.target);
}
export function visible(db: DatabaseSync, row: IntakeRow, ctx: Context) {
  if (!row.kind || !row.target) {
    if (row.owner===ctx.owner || ctx.all) return true;
    const last=db.prepare('SELECT audience FROM project_intake_recoveries WHERE entry_id=? ORDER BY rowid DESC LIMIT 1').get(row.id);
    return !!last && ctx.manage && scopeMatches({...row,audience:String(last.audience)},ctx.allowedRequirementIds);
  }
  if (targetDeleted(db,row)) return row.owner===ctx.owner || (ctx.manage && scopeMatches(row,ctx.allowedRequirementIds));
  if (!scopeMatches(row, ctx.allowedRequirementIds)) return false;
  if (row.kind === 'requirement')
    return (
      (!ctx.allowedRequirementIds || ctx.allowedRequirementIds.has(row.target)) &&
      !!db
        .prepare('SELECT 1 FROM requirements WHERE project_id=? AND id=? AND deleted_at IS NULL')
        .get(ctx.project, row.target)
    );
  return !!canSeeOrder(db, ctx.project, order(db, ctx.project, row.target), ctx);
}
export function intake(db: DatabaseSync, id: unknown, ctx: Context) {
  const row =
    typeof id === 'string' &&
    (db.prepare('SELECT * FROM project_intake WHERE project_id=? AND id=?').get(ctx.project, id) as unknown as
      IntakeRow | undefined);
  if (!row || !visible(db, row, ctx)) throw new CommandError('找不到可见原话', 404);
  return row;
}
function recoveryRevision(db:DatabaseSync,id:string) {
  return Number(db.prepare('SELECT MAX(rowid) AS revision FROM project_intake_recoveries WHERE entry_id=?').get(id)?.revision ?? 0);
}
export function checkRecovery(db:DatabaseSync,id:string,revision:unknown) {
  if ((revision ?? 0)!==recoveryRevision(db,id)) throw new CommandError('原话办理状态已变化，请重新打开后处理',409);
}
export function publicRow(db:DatabaseSync,ctx:Context,row: IntakeRow) {
  const deleted=targetDeleted(db,row);
  const history=db.prepare('SELECT kind,target,audience,previous_action AS action,restored_at AS restoredAt FROM project_intake_recoveries WHERE entry_id=? ORDER BY rowid DESC')
    .all(row.id).filter(r=>scopeMatches({...row,audience:String(r.audience)},ctx.allowedRequirementIds))
    .map(({audience:_,...rest})=>rest);
  return {
    canArchive: row.owner===ctx.owner, id: row.id, recoveryRevision:recoveryRevision(db,row.id),
    source: row.source,
    quote: row.quote,
    createdAt: row.created_at,
    kind: row.kind,
    target: !deleted || scopeMatches(row,ctx.allowedRequirementIds) ? row.target : null,
    targetDeleted:deleted, canRecover:deleted && ctx.manage && scopeMatches(row,ctx.allowedRequirementIds), history,
    action: row.action,
  };
}
export function addSource(db: DatabaseSync, ctx: Context, source: unknown, quote: unknown) {
  if (
    typeof source !== 'string' ||
    !source.trim() ||
    source.trim().length > 350 ||
    typeof quote !== 'string' ||
    !quote.trim() ||
    quote.trim().length > 5000
  )
    throw new CommandError('请填写来源（350字内）和原话（5000字内）', 400);
  const id = createId('voice');
  db.prepare(
    `INSERT INTO project_intake(id,project_id,owner,source,quote,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(project_id,owner,source,quote) DO NOTHING`,
  ).run(id, ctx.project, ctx.owner, source.trim(), quote.trim(), nowIso());
  const saved = db
    .prepare('SELECT id FROM project_intake WHERE project_id=? AND owner=? AND source=? AND quote=?')
    .get(ctx.project, ctx.owner, source.trim(), quote.trim())!;
  return publicRow(db,ctx,intake(db, saved.id, ctx));
}
export function bind(
  db: DatabaseSync,
  ctx: Context,
  id: unknown,
  kind: TargetKind,
  target: string,
  action: 'attach' | 'investigate',
  revision?:unknown,
) {
  const row = intake(db, id, ctx);
  checkRecovery(db,row.id,revision);
  if (!ctx.manage) throw new CommandError('处理原话需要项目管理权限', 403);
  if (row.kind) {
    if (row.kind === kind && row.target === target && row.action === action) return publicRow(db,ctx,row);
    throw new CommandError('这条原话已处理，请刷新核对', 409);
  }
  let audience: string[] | null;
  if (kind === 'requirement') {
    if (
      (ctx.allowedRequirementIds && !ctx.allowedRequirementIds.has(target)) ||
      !db
        .prepare('SELECT 1 FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL')
        .get(target, ctx.project)
    )
      throw new CommandError('找不到可见需求', 404);
    audience = [target];
  } else if (kind === 'work_order') {
    const wo = order(db, ctx.project, target);
    if (!wo || !canSeeOrder(db, ctx.project, wo, ctx)) throw new CommandError('找不到可见工单', 404);
    audience = workOrderRequirementIds(db, wo);
  } else throw new CommandError('请选择需求或工单', 400);
  db.prepare('UPDATE project_intake SET kind=?,target=?,audience=?,action=? WHERE id=?').run(
    kind,
    target,
    JSON.stringify(audience ?? []),
    action,
    row.id,
  );
  return publicRow(db,ctx,intake(db, row.id, ctx));
}
export function recover(db:DatabaseSync,ctx:Context,id:string,kind:unknown,target:unknown) {
  const row=intake(db,id,ctx);
  if (!ctx.manage) throw new CommandError('需要项目管理权限',403);
  if (!row.kind && db.prepare('SELECT 1 FROM project_intake_recoveries WHERE entry_id=? AND kind=? AND target=?').get(id,String(kind),String(target))) return publicRow(db,ctx,row);
  if (!scopeMatches(row,ctx.allowedRequirementIds)) throw new CommandError('原目标不在授权范围内',403);
  if (!targetDeleted(db,row) || row.kind!==kind || row.target!==target) throw new CommandError('原话目标已变化，请刷新核对',409);
  db.prepare('INSERT INTO project_intake_recoveries VALUES(?,?,?,?,?,?,?)').run(row.id,row.kind,row.target,row.audience ?? '[]',row.action,ctx.owner,nowIso());
  db.prepare('UPDATE project_intake SET kind=NULL,target=NULL,audience=NULL,action=NULL,create_intent=NULL WHERE id=?').run(id);
  return publicRow(db,ctx,intake(db,id,ctx));
}
export function agentSources(
  db: DatabaseSync,
  wo: Pick<WorkOrderRow, 'id' | 'project_id'>,
  access?: AgentContentScope,
) {
  return (
    db
      .prepare(
        "SELECT * FROM project_intake WHERE project_id=? AND kind='work_order' AND target=? ORDER BY created_at,id",
      )
      .all(wo.project_id, wo.id) as unknown as IntakeRow[]
  ).filter((r) => scopeMatches(r, access?.allowedRequirementIds));
}

function tokens(text: string) {
  const normalized = text.toLowerCase().normalize('NFKC');
  const words = normalized.match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? [];
  const set = new Set<string>();
  for (const word of words) {
    if (!/\p{Script=Han}/u.test(word)) set.add(word);
    else for (let i = 0; i < word.length - 1; i++) set.add(word.slice(i, i + 2));
  }
  return set;
}
export function candidates(db: DatabaseSync, ctx: Context, row: IntakeRow, query: string) {
  const terms = tokens(query || row.quote),
    all: Candidate[] = [];
  function add(id: string, kind: Candidate['kind'], category: string, title: string, body: string) {
    const corpus = tokens(title + ' ' + body),
      score = [...terms].filter((term) => corpus.has(term)).length;
    if (score || (query && (title + ' ' + body).toLowerCase().includes(query.toLowerCase())))
      all.push({ id, kind, title, category, score });
  }
  for (const r of db
    .prepare('SELECT id,title,summary FROM requirements WHERE project_id=? AND deleted_at IS NULL')
    .all(ctx.project))
    if (!ctx.allowedRequirementIds || ctx.allowedRequirementIds.has(String(r.id)))
      add(String(r.id), 'requirement', '需求', String(r.title), String(r.summary ?? ''));
  const orders = db
    .prepare('SELECT * FROM work_orders WHERE project_id=?')
    .all(ctx.project) as unknown as WorkOrderRow[];
  const foreign = foreignWorkOrderReferences(db, ctx.project, orders);
  for (const wo of orders) {
    if (foreign.has(wo.id) || !workOrderInScope(db, ctx, wo)) continue;
    const pipe = ensureWorkOrderPipeline(db, wo),
      research = pipe.deliveryKind === 'research';
    if (!research && ['accepted', 'closed', 'resolved'].includes(wo.status)) continue;
    add(
      wo.id,
      'work_order',
      research ? '研究' : '进行中工单',
      wo.title,
      wo.goal + ' ' + (research && ctx.canViewPrd !== false ? (pipe.deliveryReport?.content ?? '') : ''),
    );
  }
  for (const other of db
    .prepare('SELECT * FROM project_intake WHERE project_id=? AND id!=? AND source!=?')
    .all(ctx.project, row.id, row.source) as unknown as IntakeRow[])
    if ((ctx.manage || ctx.owner === other.owner) && visible(db, other, ctx))
      add(other.id, 'source', '独立来源', other.source, other.quote);
  return all.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}
