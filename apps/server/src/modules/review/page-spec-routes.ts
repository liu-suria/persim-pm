import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { normalizeChangeItemAnchor, type PageChangeItem } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { recordPageSpecRevision } from '../../db/page-storage-index.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { resolveActiveProject, safeJsonParse } from '../../utils/primitives.js';
import { resolveReviewActor } from '../review-access/review-actor.js';

interface EditRequest {
  Params: { id: string; pageId: string };
  Body: { specMd?: string; baseSpecMd?: string; changeItems?: unknown; baseItems?: unknown };
}

class SpecEditError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function changeItems(input: unknown): PageChangeItem[] {
  if (!Array.isArray(input) || input.length > 50) {
    throw new SpecEditError(400, 'changeItems 必须是不超过 50 条的数组');
  }
  return input.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !('text' in item) ||
        typeof item.text !== 'string' || !item.text.trim() || ('tag' in item && typeof item.tag !== 'string')) {
      throw new SpecEditError(400, '每条要点都需要非空的文字（text），标签（tag）须为文字');
    }
    const tag = 'tag' in item && typeof item.tag === 'string' ? item.tag.trim() : '';
    const text = item.text.trim();
    if (tag.length > 20 || text.length > 500) throw new SpecEditError(400, '要点文字最多 500 字，标签最多 20 字');
    const anchor = normalizeChangeItemAnchor('anchor' in item ? item.anchor : undefined);
    if (anchor) return { tag: tag || '变更', text, anchor };
    return { tag: tag || '变更', text };
  });
}

// Both legacy PATCH endpoints share the same authorization, validation and transaction.
// A combined edit supplies both base values. Conflicts never disclose unpublished text.
export function registerPageSpecRoutes(app: FastifyInstance) {
  function save(request: FastifyRequest<EditRequest>, reply: FastifyReply, editSpec: boolean) {
    try {
      return runTransaction(app.db, () => {
        const project = resolveActiveProject(app.db, request.params.id);
        if (!project) throw new SpecEditError(404, 'Project not found');
        if (request.workbenchProjectScope && !request.workbenchProjectScope.has(project.id)) {
          throw new SpecEditError(403, '当前账号无权访问该项目');
        }
        const actor = resolveReviewActor(app.db, request, project.id);
        if (!actor.workbenchSession && !(actor.memberSession && actor.rolePermissions.canEditSpec)) {
          throw new SpecEditError(403, editSpec ? '仅项目管理员或产品经理可在评审站编辑页面说明' : '仅项目管理员或产品经理可在评审站编辑改版要点');
        }
        const page = app.db.prepare(`SELECT id, code, title, requirement_id, spec_md, change_items_json
          FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL`).get(request.params.pageId, project.id) as {
          id: string; code: string; title: string; requirement_id: string; spec_md: string | null; change_items_json: string | null;
        } | undefined;
        if (!page) throw new SpecEditError(404, 'Page not found');
        if (actor.allowedRequirementIds && !actor.allowedRequirementIds.has(page.requirement_id)) {
          throw new SpecEditError(403, '当前账号无权操作该需求范围');
        }

        const body = request.body ?? {};
        const editItems = !editSpec || body.changeItems !== undefined || body.baseItems !== undefined;
        if (editSpec && editItems && typeof body.specMd !== 'string') {
          throw new SpecEditError(400, '保存完整规格时必须提供页面说明，可用空字符串明确清空');
        }
        const items = editItems ? changeItems(body.changeItems) : undefined;
        if (editItems && (body.baseItems === undefined || (editSpec && body.baseSpecMd === undefined))) {
          throw new SpecEditError(428, '请刷新页面后再保存');
        }
        if (editSpec && body.baseSpecMd !== undefined && body.baseSpecMd !== (page.spec_md ?? '')) {
          throw new SpecEditError(409, '页面说明已在别处更新，请重新打开规格后再修改');
        }
        if (editItems) {
          const base = typeof body.baseItems === 'string' ? safeJsonParse(body.baseItems, null) : body.baseItems;
          if (!isDeepStrictEqual(base, safeJsonParse(page.change_items_json, []))) {
            throw new SpecEditError(409, '改版要点已在别处更新，请刷新后再修改');
          }
        }
        const specMd = editSpec ? String(body.specMd ?? '').trim() : undefined;
        const nextItemsJson = items ? JSON.stringify(items) : undefined;
        recordPageSpecRevision(app.db, {
          projectId: project.id,
          pageId: page.id,
          previousSpecMd: page.spec_md ?? '',
          previousChangeItemsJson: page.change_items_json ?? '[]',
          nextSpecMd: specMd,
          nextChangeItemsJson: nextItemsJson,
          actor: actor.actor || 'admin',
          note: editSpec ? '评审站编辑页面规格' : '评审站编辑改版要点',
        });
        const ts = nowIso();
        app.db.prepare(`UPDATE pages SET spec_md=COALESCE(?, spec_md),
          change_items_json=COALESCE(?, change_items_json), updated_at=? WHERE id=?`)
          .run(specMd ?? null, nextItemsJson ?? null, ts, page.id);
        app.db.prepare('UPDATE projects SET updated_at=? WHERE id=?').run(ts, project.id);
        const audit = { projectId: project.id, actor: actor.actor || 'admin', entityType: 'page', entityId: page.id };
        const identity = { code: page.code, title: page.title };
        if (specMd !== undefined) logAudit(app.db, { ...audit, action: 'page.spec_updated', payload: { ...identity, length: specMd.length } });
        if (items) logAudit(app.db, { ...audit, action: 'page.change_items_updated', payload: { ...identity, count: items.length } });
        return { ok: true, id: page.id, updatedAt: ts, ...(editSpec ? { specMd } : {}), ...(items ? { changeItems: items } : {}) };
      });
    } catch (err) {
      if (err instanceof SpecEditError) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  }
  app.patch<EditRequest>('/api/projects/:id/review-pages/:pageId/spec', (request, reply) => save(request, reply, true));
  app.patch<EditRequest>('/api/projects/:id/review-pages/:pageId/change-items', (request, reply) => save(request, reply, false));
}
