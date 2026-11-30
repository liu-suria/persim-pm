import type { DatabaseSync } from 'node:sqlite';
import { resolveActiveProject } from '../../utils/primitives.js';

export const ARCHIVED_MESSAGE = '项目已只读归档。请负责人解除归档后再修改。';
export function projectArchived(db: DatabaseSync, id: string) {
  return resolveActiveProject(db, id)?.status === 'archived';
}
