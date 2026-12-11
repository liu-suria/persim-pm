import type { FastifyInstance, FastifyReply } from 'fastify';
import { CommandError } from '../../utils/command.js';
import {
  createCustomDesignReference,
  createDesignReferenceSource,
  deleteDesignReference,
  deleteDesignReferenceSource,
  getDesignReferenceDetail,
  listCuratedDesignSkills,
  listDesignReferenceSources,
  searchDesignReferences,
  syncDesignReferenceSource,
  toggleProjectDesignReference
} from './service.js';

function handleRouteError(reply: FastifyReply, err: unknown) {
  if (err instanceof CommandError) {
    return reply.code(err.statusCode).send({ error: err.message, code: err.code, ...err.details });
  }
  throw err;
}

export async function registerDesignReferenceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/design-references/sources', async () => {
    const sources = listDesignReferenceSources(app.db);
    return { sources };
  });

  app.post<{
    Body: {
      name?: string;
      repoOwner?: string;
      repoName?: string;
      branch?: string;
      indexPath?: string;
      skillsPath?: string;
    };
  }>('/api/design-references/sources', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权修改全局设计参考源' });
    }
    try {
      const source = createDesignReferenceSource(app.db, request.body ?? {});
      return reply.code(201).send({ source });
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.post<{ Params: { id: string } }>('/api/design-references/sources/:id/sync', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权同步全局设计参考源' });
    }
    try {
      const result = await syncDesignReferenceSource(app.db, request.params.id);
      return { ok: true, ...result };
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/api/design-references/sources/:id', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权删除全局设计参考源' });
    }
    try {
      return deleteDesignReferenceSource(app.db, request.params.id);
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.get<{
    Querystring: {
      query?: string;
      category?: string;
      sourceId?: string;
      projectId?: string;
      pinnedOnly?: string;
      limit?: string;
      offset?: string;
    };
  }>('/api/design-references', async (request) => {
    const q = request.query ?? {};
    return searchDesignReferences(app.db, {
      query: q.query,
      category: q.category,
      sourceId: q.sourceId,
      projectId: q.projectId,
      pinnedOnly: q.pinnedOnly === '1' || q.pinnedOnly === 'true',
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined
    });
  });

  app.post<{
    Body: {
      title?: string;
      category?: string;
      categoryZh?: string;
      categorySlug?: string;
      creator?: string;
      sourceUrl?: string;
      cardUrl?: string;
      posterUrl?: string;
      videoUrl?: string;
      tags?: string[];
      tagsZh?: string[];
      summary?: string;
      detailMarkdown?: string;
    };
  }>('/api/design-references', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权新增全局设计参考' });
    }
    try {
      const reference = createCustomDesignReference(app.db, request.body ?? {});
      return reply.code(201).send({ reference });
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.get<{
    Querystring: { query?: string; category?: string; sourceId?: string };
  }>('/api/design-references/curated-skills', async (request) => {
    const q = request.query ?? {};
    return listCuratedDesignSkills(app.db, {
      query: q.query,
      category: q.category,
      sourceId: q.sourceId
    });
  });

  app.get<{ Params: { id: string } }>('/api/design-references/:id', async (request, reply) => {
    try {
      const reference = await getDesignReferenceDetail(app.db, request.params.id);
      return { reference };
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>('/api/design-references/:id', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权删除全局设计参考' });
    }
    try {
      return deleteDesignReference(app.db, request.params.id);
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });

  app.post<{
    Params: { id: string; refId: string };
    Body: { pinned?: boolean; note?: string };
  }>('/api/projects/:id/design-references/:refId', async (request, reply) => {
    try {
      const pinned = request.body?.pinned !== false;
      const note = typeof request.body?.note === 'string' ? request.body.note : undefined;
      return toggleProjectDesignReference(app.db, request.params.id, request.params.refId, pinned, note);
    } catch (err) {
      return handleRouteError(reply, err);
    }
  });
}
