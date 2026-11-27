import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readRootFile } from '../utils/safe-file.js';

const roots = ['assets','assets-private'] as const;
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

function signingKey(dir: string) {
  const secret = (process.env.PERSIM_SECRET ?? process.env.SESSION_SECRET ?? process.env.SURIA_V2_SECRET)?.trim();
  if (secret && secret.length >= 16) return secret;
  return (
    readRootFile(dir, '.persim-secret')?.toString().trim() ||
    readRootFile(dir, '.suria-v2-secret')?.toString().trim()
  );
}

/** Record the recovery inventory in the disposable backup. The signing secret stays in separate custody. */
export function captureRecoveryFiles(db: DatabaseSync, dataDir: string, companion: string) {
  db.exec(`CREATE TABLE IF NOT EXISTS suria_recovery_files(root TEXT, path TEXT, hash TEXT, PRIMARY KEY(root,path));
    CREATE TABLE IF NOT EXISTS suria_recovery_meta(key TEXT PRIMARY KEY, value TEXT);
    DELETE FROM suria_recovery_files; DELETE FROM suria_recovery_meta;`);
  const add = db.prepare('INSERT INTO suria_recovery_files VALUES(?,?,?)');
  for (const root of roots) {
    const from = join(dataDir,root);
    if (!lstatSync(from,{throwIfNoEntry:false})) continue;
    if (!lstatSync(from).isDirectory()) throw new Error('Invalid recovery source: ' + root);
    function walk(dir: string) {
      for (const e of readdirSync(join(from,dir),{withFileTypes:true})) {
        const path = join(dir,e.name);
        if (e.isDirectory()) { walk(path); continue; }
        const bytes = readRootFile(from,path);
        if (!bytes) throw new Error('Recovery file missing: ' + path);
        const target = join(companion,root,path);
        mkdirSync(dirname(target),{recursive:true,mode:0o700});
        writeFileSync(target,bytes,{flag:'wx',mode:0o600});
        add.run(root,path,digest(bytes));
      }
    }
    walk('');
  }
  const secret = signingKey(dataDir);
  if (secret) db.prepare("INSERT INTO suria_recovery_meta VALUES('signing_key_sha256',?)").run(digest(secret));
}

export function verifyRecoveryFiles(db: DatabaseSync, companion: string, keyDir?: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='suria_recovery_meta'").get()) {
    if (Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n) ||
        db.prepare('SELECT 1 FROM pages UNION ALL SELECT 1 FROM work_order_attachments LIMIT 1').get())
      throw new Error('旧数据库副本缺少页面包、附件与签名密钥核对清单');
    return;
  }
  const key = db.prepare("SELECT value FROM suria_recovery_meta WHERE key='signing_key_sha256'").get();
  if (key) {
    const secret = signingKey(keyDir ?? dirname(companion));
    if (!secret || digest(secret) !== key.value) throw new Error('需要单独恢复原签名密钥 SURIA_V2_SECRET 或 .suria-v2-secret');
  } else if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw new Error('缺少签名密钥核对记录');
  verifyCopiedInventory(db,companion);
  for (const row of db.prepare('SELECT a.storage_path, a.size_bytes, j.slug FROM work_order_attachments a JOIN projects j ON j.id=a.project_id').iterate()) {
    const path = String(row.storage_path);
    if (!path.startsWith(String(row.slug) + '/work-order-attachments/')) throw new Error('附件目录不匹配');
    const bytes = readRootFile(companion,'assets-private/' + path) ?? readRootFile(companion,'assets/' + path);
    if (!bytes || bytes.length !== row.size_bytes) throw new Error('附件回读失败：' + path);
  }
  for (const row of db.prepare('SELECT p.id,p.entry_file,j.slug FROM pages p JOIN projects j ON j.id=p.project_id').iterate()) {
    const dir = String(row.slug) + '/pages/' + row.id + '/';
    const hasFiles = db.prepare("SELECT 1 FROM suria_recovery_files WHERE root='assets' AND substr(path,1,?)=? LIMIT 1").get(dir.length,dir);
    if (!hasFiles) {
      // A database-only draft needs no sidecar. A previously recorded disk package does.
      const latest = db.prepare(`SELECT CASE WHEN json_valid(summary_json) THEN json_extract(summary_json,'$.packageFiles') END AS files
        FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1`).get(row.id);
      if (latest?.files && JSON.parse(String(latest.files)).some((file: string) => file.startsWith('pages/' + row.id + '/')))
        throw new Error('页面包目录缺失：' + row.id);
      continue;
    }
    const read = (file: string) => readRootFile(companion,'assets/' + dir + file);
    if (!read(String(row.entry_file || 'index.html'))) throw new Error('页面入口缺失：' + row.id);
    const manifest = read('entries.json');
    if (manifest) for (const screen of JSON.parse(manifest.toString())) {
      if (!read(screen.file)) throw new Error('分屏文件缺失：' + row.id);
    }
  }
}

export function verifyCopiedInventory(db: DatabaseSync, companion: string) {
  for (const item of db.prepare('SELECT root,path,hash FROM suria_recovery_files').iterate()) {
    if (!roots.some(root => root === item.root)) throw new Error('无效恢复清单');
    const bytes = readRootFile(companion, String(item.root) + '/' + item.path);
    if (!bytes || digest(bytes) !== item.hash) throw new Error('恢复文件缺失或校验失败：' + item.path);
  }
}
