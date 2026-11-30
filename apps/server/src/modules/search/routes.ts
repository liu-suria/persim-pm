import type { FastifyInstance } from 'fastify';
import { plainTextPreview } from '@persim/shared';
import { searchWorkbench, type SearchQuery } from './query.js';

export async function registerSearchRoutes(app: FastifyInstance): Promise<void> {
  // Same preview the web lists show, so search can match the visible text.
  app.db.function('suria_plain_preview', { deterministic: true }, (value: unknown) =>
    value == null ? null : plainTextPreview(String(value)),
  );
  app.get<{ Querystring: SearchQuery }>('/api/search', (request) =>
    searchWorkbench(app.db, request, request.query),
  );
}
