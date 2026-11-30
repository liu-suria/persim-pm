import { getRawSystemSetting, setRawSystemSetting } from '../utils/system-settings.js';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const roots = ['assets', 'assets-private'] as const;
const receiptKey = 'persim.restore.generation';

function sync(path: string) {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncTree(path: string) {
  const st = lstatSync(path);
  if (st.isDirectory()) for (const name of readdirSync(path)) syncTree(join(path, name));
  else if (!st.isFile()) throw new Error('恢复资源目录含有不支持的文件');
  sync(path);
}

function discard(journal: string) {
  // Once detached, an interruption during cleanup cannot replay a partial journal.
  const done = journal + '.done-' + randomUUID();
  renameSync(journal, done);
  sync(dirname(journal));
  rmSync(done, { recursive: true, force: true });
}

/** Called inside the destination SQLite write transaction, before COMMIT. */
export function switchRestoreResources(db: DatabaseSync, dbPath: string, files: string) {
  const root = dirname(resolve(dbPath));
  const journal = resolve(dbPath) + '.restore';
  if (existsSync(journal)) throw new Error('检测到待处理的恢复记录，请重启完成恢复');
  const stage = mkdtempSync(journal + '-');
  const generation = randomUUID();
  try {
    const originals = roots.filter((name) => existsSync(join(root, name)));
    writeFileSync(join(stage, 'state.json'), JSON.stringify({ generation, originals }), { mode: 0o600 });
    for (const name of roots) {
      const source = join(files, name),
        incoming = join(stage, 'new-' + name);
      if (existsSync(source)) cpSync(source, incoming, { recursive: true });
      else mkdirSync(incoming, { mode: 0o700 });
    }
    syncTree(stage);
    renameSync(stage, journal);
    sync(root);
    for (const name of roots) {
      const live = join(root, name);
      if (originals.includes(name)) renameSync(live, join(journal, 'old-' + name));
      sync(journal);
      sync(root);
      renameSync(join(journal, 'new-' + name), live);
      sync(root);
    }
    setRawSystemSetting(db, receiptKey, generation);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** SQLite's durable generation decides which side of an interrupted directory switch survives. */
export function reconcileRestoreResources(db: DatabaseSync, dbPath: string) {
  const journal = resolve(dbPath) + '.restore';
  if (!existsSync(journal)) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (existsSync(journal)) {
      const { generation, originals } = JSON.parse(readFileSync(join(journal, 'state.json'), 'utf8')) as {
        generation: string;
        originals: string[];
      };
      const saved = getRawSystemSetting(db, receiptKey);
      if (saved !== generation) {
        for (const name of roots) {
          const live = join(dirname(journal), name),
            old = join(journal, 'old-' + name);
          if (existsSync(old)) {
            rmSync(live, { recursive: true, force: true });
            renameSync(old, live);
          } else if (!originals.includes(name)) rmSync(live, { recursive: true, force: true });
        }
      }
      sync(dirname(journal));
      discard(journal);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
