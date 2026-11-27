import type { FastifyInstance } from 'fastify';
import { rejectNonWorkbenchHost, workbenchOrigin } from '../isolation/host-guard.js';
import { buildWorkbenchSkillMarkdown } from './knowledge-service.js';

export async function registerSkillDocRoutes(app: FastifyInstance): Promise<void> {
  // ── 5. Downloadable Workbench Agent SKILL.md ────────────────────────────────

  app.get('/api/skills/shishi-workbench/SKILL.md', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    const origin = workbenchOrigin(app.db, request);
    const markdown = buildWorkbenchSkillMarkdown(origin);

    return reply
      .header('Content-Type', 'text/markdown; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="SKILL.md"')
      .send(markdown);
  });
}
