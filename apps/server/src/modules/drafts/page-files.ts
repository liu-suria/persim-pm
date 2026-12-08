import { registerManualCleanup } from '../../db/manual-cleanup.js';
import { existsSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { sha256 } from '../../utils/ids.js';

/*
 * Legacy page folders (assets/<slug>/pages/<pageId>/) are no longer written: prototypes are atomic v2
 * only. What stays is crash recovery for page-file journals an older version may have left behind, and
 * the cleanup registration of retained previous packages when a project or page is deleted.
 */

interface Swap {
  relativePath: string;
  hadPrevious: boolean;
}

function journalRoot(db: DatabaseSync, assetsRoot: string) {
  const database = (db.prepare('PRAGMA database_list').all() as Array<{ name: string; file: string }>).find(
    (x) => x.name === 'main'
  );
  return join(assetsRoot, '.suria-page-transactions', sha256(database?.file || ':memory:').slice(0, 20));
}

export function recordPreviousPackages(db: DatabaseSync, assetsRoot: string, projectId: string, pageId?: string) {
  const generations = db.prepare(`SELECT k.page_id,k.generation FROM page_previous_packages k
    JOIN pages p ON p.id=k.page_id WHERE p.project_id=? AND (? IS NULL OR p.id=?)`).all(projectId,pageId ?? null,pageId ?? null);
  for (const row of generations) {
    const path = relative(assetsRoot, join(journalRoot(db, assetsRoot), 'previous', String(row.generation)));
    registerManualCleanup(db, 'previous_package', 'assets', path, String(row.generation), '页面已删除，上一版页面包待人工核对');
  }
}

export function recoverPageFileWrites(db: DatabaseSync, assetsRoot: string) {
  const root = journalRoot(db, assetsRoot);
  if (!existsSync(root)) return;
  runTransaction(db, () => {
    const register = (kind: string, path: string, source: string, reason: string) =>
      registerManualCleanup(db, kind, 'assets', relative(assetsRoot, path), source, reason);
    for (const dir of readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^[0-9a-f-]{36}$/.test(dir.name)) continue;
      const folder = join(root, dir.name);
      if (db.prepare("SELECT 1 FROM manual_cleanup_items WHERE kind='page_journal' AND relative_path=?")
        .get(relative(assetsRoot,folder))) continue;
      const file = join(folder, 'swaps.json');
      const committed = db.prepare('SELECT id FROM page_file_commits WHERE id=?').get(dir.name);
      if (!committed && existsSync(file)) {
        const swaps: Swap[] = JSON.parse(readFileSync(file,'utf8'));
        for (const [i, swap] of Array.from(swaps.entries()).reverse()) {
          if (!/^[\w-]+\/pages\/[\w-]+$/.test(swap.relativePath)) throw new Error('Invalid page journal path');
          const live = join(assetsRoot, swap.relativePath), prior = join(folder, 'prior-' + i);
          const displaced = join(folder, 'uncommitted-' + i);
          if (existsSync(prior) || (!swap.hadPrevious && !existsSync(join(folder, 'next-' + i)))) {
            if (existsSync(live) && existsSync(displaced) && existsSync(prior)) {
              throw new Error('页面事务恢复路径已有其他内容，已保留现场：' + swap.relativePath);
            }
            if (existsSync(live) && !existsSync(displaced)) renameSync(live, displaced);
            if (existsSync(prior)) renameSync(prior, live);
          }
        }
      }
      register('page_journal', folder, dir.name, '页面写入事务已核对，保留事务目录供人工处理');
    }
    const history = join(root, 'previous');
    if (!existsSync(history)) return;
    const keep = db.prepare('SELECT 1 FROM page_previous_packages WHERE generation=?');
    let items;
    try { items = readdirSync(history, { withFileTypes: true }); }
    catch (error) {
      register('previous_package', history, 'unreadable', '历史页面包目录无法枚举，需人工核对：' + String(error));
      return;
    }
    for (const dir of items) {
      if (dir.isDirectory() && !keep.get(dir.name)) register('previous_package', join(history, dir.name), dir.name, '未绑定的历史页面包');
    }
  });
}
