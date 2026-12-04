import { resolveActiveProject } from '../../utils/primitives.js';
import { type DictionariesResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import type { ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import { logAudit } from '../../utils/crypto.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export async function registerDictionaryRoutes(app: FastifyInstance): Promise<void> {
  // ── 6. Project Flexible Dictionaries (Priorities, Roles, Categories, Snippets, etc.) ──

  app.get<{ Params: { id: string } }>('/api/projects/:id/dictionaries', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    return {
      dictionaries: loadProjectDictionaries(app.db, project.id),
      defaults: DEFAULT_PROJECT_DICTIONARIES
    } satisfies Required<DictionariesResponse>;
  });

  app.put<{
    Params: { id: string };
    Body: Partial<ProjectDictionaries> & { dictionaries?: Partial<ProjectDictionaries> };
  }>('/api/projects/:id/dictionaries', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const body = request.body ?? {};
    const source =
      body.dictionaries && typeof body.dictionaries === 'object' ? body.dictionaries : body;
    const dictionaries = saveProjectDictionaries(app.db, project.id, source);

    logAudit(app.db, {
      projectId: project.id,
      action: 'dictionaries.update',
      entityType: 'project',
      entityId: project.id
    });

    return { dictionaries } satisfies DictionariesResponse;
  });
}
