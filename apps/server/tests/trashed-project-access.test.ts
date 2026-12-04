import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

// A project in the trash is closed to reads and writes until it is restored; only restore,
// purge, the trash view of projects and review sign-out still accept it.
test('a trashed project is refused by project routes and available again after restore', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true, logger: false });
  try {
    const project = app.db.prepare('SELECT id, slug FROM projects WHERE deleted_at IS NULL LIMIT 1').get() as { id: string; slug: string };
    const reads = [
      `/api/projects/${project.id}/annotations`,
      `/api/projects/${project.id}/versions`,
      `/api/projects/${project.id}/review-dev-issues`,
      `/api/projects/${project.slug}/review-data`,
      // These checked only that the project row existed and kept answering from the trash.
      `/api/projects/${project.id}/work-orders`,
      `/api/projects/${project.id}/guest-links`,
      `/api/projects/${project.id}/requirements`,
      `/api/projects/${project.id}/dev-issues`,
      `/api/projects/${project.id}/endpoints`
    ];
    for (const url of reads) assert.equal((await app.inject({ url })).statusCode, 200, url);

    assert.equal((await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}` })).statusCode, 200);
    for (const url of reads) assert.equal((await app.inject({ url })).statusCode, 404, url);
    const write = await app.inject({
      method: 'POST',
      url: `/api/projects/${project.id}/annotations`,
      payload: { targetType: 'project', targetId: project.id, content: '回收站中的项目不应接收评论' }
    });
    assert.equal(write.statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: `/api/projects/${project.id}/review-logout` })).statusCode, 200);

    assert.equal((await app.inject({ method: 'POST', url: `/api/projects/${project.id}/restore` })).statusCode, 200);
    for (const url of reads) assert.equal((await app.inject({ url })).statusCode, 200, url);
  } finally {
    await app.close();
  }
});
