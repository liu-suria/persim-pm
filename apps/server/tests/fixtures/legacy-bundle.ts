import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { readEditableDraft } from '../../src/modules/drafts/service.js';

export interface LegacyBundleInput {
  content?: string;
  entries?: Array<{ code?: string; title?: string; file: string; html?: string }>;
  assets?: Record<string, string | { encoding: 'base64'; data: string }>;
  entryFile?: string;
}

/**
 * For fixtures about old legacy pages that used to "save" page HTML through `PUT /api/drafts/page_html/:id`
 * (now refused): the content is seeded as old data instead. Returns undefined for any other request.
 */
export function legacyPagePut(db: DatabaseSync, assetsRoot: string, method: string, url: string, payload?: Record<string, unknown>) {
  const match = method === 'PUT' ? /^\/api\/drafts\/page_html\/([^/?]+)$/.exec(url) : null;
  if (!match) return undefined;
  const pageId = decodeURIComponent(match[1]!);
  const projectId = String(db.prepare('SELECT project_id FROM pages WHERE id = ?').get(pageId)?.project_id);
  return writeLegacyBundle(db, assetsRoot, { projectId, pageId }, { content: String(payload?.content ?? '') }).draft;
}

const sha256 =(value: string) => createHash('sha256').update(value).digest('hex');

/**
 * Nothing writes legacy page content any more (prototypes are atomic v2 only), but older projects may still
 * hold it: a page_html working draft row and a page folder on disk. Readers keep that content readable as
 * migration input (copies, upgrades, freezes), so tests of those readers seed it here directly, the way an
 * older version left it on disk and in SQLite. Returns the editable draft the readers now see.
 */
export function writeLegacyBundle(
  db: DatabaseSync,
  assetsRoot: string,
  target: { projectId: string; pageId: string },
  input: LegacyBundleInput
) {
  const slug = String(db.prepare('SELECT slug FROM projects WHERE id = ?').get(target.projectId)?.slug);
  const entryFile =
    input.entryFile ?? String(db.prepare('SELECT entry_file FROM pages WHERE id = ?').get(target.pageId)?.entry_file ?? 'index.html');
  const folder = join(assetsRoot, slug, 'pages', target.pageId);
  const write = (file: string, bytes: string | Buffer) => {
    const path = join(folder, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  };
  mkdirSync(folder, { recursive: true });
  if (input.content !== undefined) {
    write(entryFile, input.content);
    const ownIndex = input.entries?.some((e) => e.file === 'index.html') || (input.assets && 'index.html' in input.assets);
    if (entryFile !== 'index.html' && !ownIndex) {
      // Older savers mirrored a renamed main document as index.html and marked the copy.
      write('index.html', input.content);
      write('.suria-index-mirror', sha256(input.content));
    }
  }
  if (input.entries) {
    input.entries.forEach((e, i) => {
      if (e.html !== undefined) write(e.file, e.html);
      e.code ??= 'S' + (i + 1);
    });
    write(
      'entries.json',
      JSON.stringify(input.entries.map(({ code, title, file }) => ({ code, title: title ?? code, file })), null, 2)
    );
  }
  for (const [file, value] of Object.entries(input.assets ?? {})) {
    write(file, typeof value === 'string' ? value : Buffer.from(value.data, 'base64'));
  }
  if (input.content !== undefined) {
    const now = new Date().toISOString();
    const current = db
      .prepare("SELECT content, content_hash, note, updated_by, updated_at FROM working_drafts WHERE entity_type='page_html' AND entity_id=? AND slot='current'")
      .get(target.pageId) as { content: string; content_hash: string; note: string; updated_by: string; updated_at: string } | undefined;
    const upsert = db.prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES (?, ?, 'page_html', ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id, slot) DO UPDATE SET id = excluded.id, content = excluded.content,
         content_hash = excluded.content_hash, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    );
    if (current && current.content !== input.content) {
      upsert.run(randomUUID(), target.projectId, target.pageId, 'previous', current.content, current.content_hash || sha256(current.content),
        current.note, current.updated_by, current.updated_at);
    }
    upsert.run(randomUUID(), target.projectId, target.pageId, 'current', input.content, sha256(input.content), '', 'fixture', now);
  }
  return { draft: readEditableDraft(db, 'page_html', target.pageId, assetsRoot) };
}
