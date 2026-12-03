import type { DatabaseSync } from 'node:sqlite';
import { resolveActiveProject } from './primitives.js';

export const ARCHIVED_MESSAGE = '项目已只读归档。请负责人解除归档后再修改。';
export function projectArchived(db: DatabaseSync, id: string) {
  return resolveActiveProject(db, id)?.status === 'archived';
}

/** A project in the trash answers as missing everywhere except its own lifecycle (ADR-020). */
export function projectInTrash(db: DatabaseSync, id: string) {
  return Boolean(db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NOT NULL').get(id));
}
