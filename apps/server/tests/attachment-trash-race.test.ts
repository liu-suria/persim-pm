import assert from 'node:assert/strict';
import { it } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

it('discards attachment upload and writes nothing to disk if the project is trashed while text extraction is in flight', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'att-trash-race-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'persim.db');
  const app = await createApp({ dbPath, requireAuth: false });
  t.after(() => app.close());

  const project = (await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: '竞态测试', slug: 'race-proj' }
  })).json();
  const projectId = project.id as string;

  // Upload a .docx file so extractDocumentText yields to an async dynamic import before disk write.
  const uploadPromise = app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/work-orders/attachments`,
    payload: {
      fileName: 'spec.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataBase64: Buffer.from('not-a-real-docx-payload').toString('base64')
    }
  });

  // Immediately trash the project on the next microtask while extraction is awaiting.
  const deleteRes = await app.inject({
    method: 'DELETE',
    url: `/api/projects/${projectId}`
  });
  assert.equal(deleteRes.statusCode, 200);

  const uploadRes = await uploadPromise;
  assert.equal(uploadRes.statusCode, 404);
  assert.equal(
    Number(app.db.prepare('SELECT count(*) AS n FROM work_order_attachments WHERE project_id = ?').get(projectId)!.n),
    0,
    'no attachment row should be inserted'
  );
  const privateDir = join(dir, 'assets-private', 'race-proj', 'work-order-attachments');
  assert.equal(existsSync(privateDir), false, 'no attachment file or directory should be written to disk');
});
