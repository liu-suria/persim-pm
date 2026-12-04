import type { FastifyInstance } from 'fastify';
import type { UiLibraryArchivesResponse } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor } from '../../utils/actor.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { listLibraryArchives, readLibraryArchive } from './library-archive.js';

/** ADR-025: admins and PMs list and download the UI libraries of deleted endpoints (route policy). */
export async function registerUiLibraryArchiveRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/projects/:id/ui-library-archives', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    return { archives: listLibraryArchives(app.db, project.id) } satisfies UiLibraryArchivesResponse;
  });

  app.get<{ Params: { id: string; archiveId: string } }>('/api/projects/:id/ui-library-archives/:archiveId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const archive = readLibraryArchive(app.db, project.id, request.params.archiveId);
    if (!archive) return reply.code(404).send({ error: '归档不存在或已过保留期' });
    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request),
      action: 'ui_library_archive.downloaded',
      entityType: 'ui_library_archive',
      entityId: archive.summary.id,
      payload: { endpointCode: archive.summary.endpointCode }
    });
    const code = String(archive.summary.endpointCode ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^_+$/, '');
    const filename = `ui-library-${code || archive.summary.id}-archive.json`;
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    return reply.type('application/json; charset=utf-8').send(archive.payload);
  });
}
