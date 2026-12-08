import { assertLegacyPageWritable } from '../prototype-v2/legacy-write-guard.js';
import { relocatePageCopy } from './relocate-page.js';
import { isPageStaticAsset, writePageStaticAsset } from '../../utils/project-assets.js';
import { readRootFile } from '../../utils/safe-file.js';
import { registerManualCleanup } from '../../db/manual-cleanup.js';
import { randomUUID } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { sha256 } from '../../utils/ids.js';

import { pageResourceValidator } from './page-resources.js';
import { CommandError } from '../../utils/command.js';

interface PackageInput {
  actor?: string;
  pageId: string;
  projectId: string;
  entryFile?: string;
  html?: string;
  entries?: unknown;
  assets?: unknown;
  mirrorIndex?: boolean;
  restorePrevious?: boolean;
  previousEntryFile?: string;
  cloneFromPageId?: string;
}

export type StagePageFiles = (input: PackageInput) => string;

/**
 * Written by the saver next to an index.html it copied from the main document: the hash of that
 * copy. An index.html whose bytes match the marker is the saver's mirror; anything else (a screen
 * someone uploaded, or a mirror edited by hand) is left alone.
 */
const INDEX_MIRROR_MARKER = '.suria-index-mirror';

function checkedName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new CommandError('页面包文件名为空', 400);
  const file = value.trim().replace(/^\.\//, '');
  if (/[\\\0?#]/.test(file) || file.split('/').some((p) => !p || p === '.' || p === '..')) {
    throw new CommandError('无效的页面包文件路径：' + file, 400);
  }
  if (file === INDEX_MIRROR_MARKER) throw new CommandError('保留文件名：' + file, 400);
  return file;
}

// Unchanged large assets share an inode with the old directory until cleanup.
// Every staged edit unlinks the staged inode before writing new bytes.
function cloneFiles(source: string, target: string, independent = false) {
  for (const file of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, file.name);
    const to = join(target, file.name);
    if (file.isDirectory()) {
      mkdirSync(to, { mode: 0o700 });
      cloneFiles(from, to, independent);
    } else if (file.isFile()) {
      if (independent) {
        // Keep the retained previous slot immutable even if an external migration edits a live inode.
        copyFileSync(from, to, constants.COPYFILE_FICLONE);
        continue;
      }
      try {
        linkSync(from, to);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (!['EPERM', 'EACCES', 'EMLINK', 'EXDEV', 'EOPNOTSUPP'].includes(code ?? '')) throw error;
        copyFileSync(from, to);
      }
    } else {
      throw new CommandError('页面包中存在无法保存的非常规文件：' + file.name, 409);
    }
  }
}

function checkedManifest(raw: unknown) {
  if (!Array.isArray(raw)) throw new CommandError('entries 应为分屏清单数组', 400);
  const names = new Set<string>();
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new CommandError('分屏清单项格式错误', 400);
    const file = checkedName(item.file ?? `screen-${index + 1}.html`);
    if (file === 'entries.json' || names.has(file)) throw new CommandError('分屏文件名冲突：' + file, 400);
    names.add(file);
    const code = String(item.code ?? '').trim() || 'S' + (index + 1);
    const title = String(item.title ?? '').trim() || code;
    return { code, title, file, html: item.html as unknown };
  });
}

function populate(stage: string, input: PackageInput, projectRoot: string, slug: string) {
  let changed = false;
  const entry = checkedName(input.entryFile || 'index.html');
  if (entry === 'entries.json') throw new CommandError('主入口不能覆盖分屏清单', 400);
  const writes = new Map<string, string>();
  const binaryAssets = new Map<string, Buffer>();
  const put = (file: string, text: unknown) => {
    if (typeof text !== 'string') throw new CommandError('页面包文件内容必须是字符串：' + file, 400);
    if (writes.has(file) && writes.get(file) !== text)
      throw new CommandError('同一文件收到不同内容：' + file, 400);
    writes.set(file, text);
  };
  if (input.html !== undefined) put(entry, input.html);
  const manifestPath = join(stage, 'entries.json');
  let previousManifest: unknown;
  if (existsSync(manifestPath)) {
    try {
      previousManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      if (input.entries === undefined) throw new CommandError('已有 entries.json 无法读取，请重新提交分屏清单', 409);
    }
  }
  const manifest = input.entries === undefined ? previousManifest : input.entries;
  const entries = manifest === undefined ? [] : checkedManifest(manifest);
  for (const item of entries) if (item.html !== undefined) put(item.file, item.html);
  if (input.assets !== undefined) {
    if (!input.assets || typeof input.assets !== 'object' || Array.isArray(input.assets))
      throw new CommandError('assets 应为文件名到内容的映射', 400);
    const assetNames = new Set<string>();
    for (const [key, value] of Object.entries(input.assets)) {
      const file = checkedName(key);
      if (assetNames.has(file)) throw new CommandError('重复的页面资源路径：' + file, 400);
      assetNames.add(file);
      if (file === 'entries.json') throw new CommandError('请通过 entries 字段保存分屏清单', 400);
      if (typeof value === 'string') {
        put(file, value);
      } else {
        if (!isPageStaticAsset(file) || file === entry || entries.some(item => item.file === file) ||
            !value || typeof value !== 'object' || !('encoding' in value) || value.encoding !== 'base64' ||
            !('data' in value) || typeof value.data !== 'string') {
          throw new CommandError('静态资源必须为文本或显式的 base64 文件：' + file, 400);
        }
        const bytes = Buffer.from(value.data, 'base64');
        if (bytes.toString('base64') !== value.data) throw new CommandError('静态资源 base64 编码无效：' + file, 400);
        binaryAssets.set(file, bytes);
      }
    }
  }
  // A newly listed index without its own bytes still represents the main document.
  // Remember that on disk so later saves and confirmed-only readers agree on its identity.
  const previousIndex = Array.isArray(previousManifest)
    ? previousManifest.find(item => item?.file === 'index.html')
    : undefined;
  const indexListed = entries.some(item => item.file === 'index.html');
  // Identity of an index.html that is not (yet) a listed screen: the saver's own mirror if the marker
  // it wrote records exactly these bytes. Pages saved before the marker existed fall back to
  // "equals the main document as it was before this save" (the saver always kept them identical).
  const indexPath = join(stage, 'index.html');
  const markerPath = join(stage, INDEX_MIRROR_MARKER);
  const mainPath = join(stage, entry);
  const readIfFile = (p: string) => (existsSync(p) && lstatSync(p).isFile() ? readFileSync(p, 'utf8') : undefined);
  const mainBefore = readIfFile(mainPath);
  const indexBefore = readIfFile(indexPath);
  const markerBefore = readIfFile(markerPath)?.trim();
  const indexIsMirror = indexBefore === undefined ||
    (markerBefore !== undefined ? markerBefore === sha256(indexBefore) : indexBefore === mainBefore);
  const userWroteIndex = writes.has('index.html');
  // Listing an existing index.html for the first time needs positive evidence that it is the mirror
  // (the saver's marker); an unmarked file from before v2.18 is kept as its own screen.
  const markedMirror = indexBefore === undefined || (markerBefore !== undefined && markerBefore === sha256(indexBefore));
  const listedMirror = entry !== 'index.html' && indexListed && !userWroteIndex &&
    (previousIndex ? previousIndex.mirrorsMain === true : markedMirror);
  let mirrored = false;
  if (listedMirror) {
    const main = writes.get(entry);
    if (main !== undefined) {
      put('index.html', main);
      mirrored = true;
    } else if (!previousIndex?.mirrorsMain || !existsSync(indexPath)) {
      if (mainBefore === undefined) throw new CommandError('页面包缺少入口文件：' + entry, 400);
      put('index.html', mainBefore);
      mirrored = true;
    }
  } else if (input.mirrorIndex && entry !== 'index.html' && !indexListed && !userWroteIndex && writes.has(entry) && indexIsMirror) {
    put('index.html', writes.get(entry));
    mirrored = true;
  }
  if (input.entries !== undefined || (previousIndex?.mirrorsMain === true && !listedMirror)) {
    put(
      'entries.json',
      JSON.stringify(
        entries.map(({ code, title, file }) => ({
          code, title, file, ...(file === 'index.html' && listedMirror ? { mirrorsMain: true } : {})
        })),
        null,
        2
      )
    );
  }
  for (const [file, content] of [...writes, ...binaryAssets]) {
    const path = join(stage, file);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path)) {
      if (!lstatSync(path).isFile()) throw new CommandError('文件名与目录冲突：' + file, 400);
      if (readFileSync(path).equals(Buffer.from(content))) {
        // Unchanged aliases can predate the cache or come from a restored page package.
        if (isPageStaticAsset(file)) writePageStaticAsset(projectRoot, path, content, true);
        continue;
      }
      rmSync(path);
    }
    changed = true;
    if (isPageStaticAsset(file)) writePageStaticAsset(projectRoot, path, content);
    else writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
  }
  // The stage shares files with the live folder through hard links: replace the marker (unlink, then
  // create) like every other file, never write into it in place, so a failed save leaves the live
  // folder untouched.
  const writeMarker = (value: string) => {
    if (markerBefore === value) return;
    changed = true;
    if (existsSync(markerPath)) rmSync(markerPath);
    writeFileSync(markerPath, value, { flag: 'wx', mode: 0o600 });
  };
  if (mirrored) {
    writeMarker(sha256(writes.get('index.html')!));
  } else if (userWroteIndex) {
    // An explicitly provided index.html is its own screen from now on (not "unknown/legacy").
    writeMarker('user');
  }
  const prefix = 'pages/' + input.pageId + '/';
  const check = pageResourceValidator(slug, input.pageId, (path) => {
    if(input.cloneFromPageId && path.startsWith('pages/'+input.cloneFromPageId+'/'))
      throw new CommandError('页面仍引用来源版本，请改用可迁移的页面资源地址：'+path, 409);
    return path.startsWith(prefix) ? readRootFile(stage, path.slice(prefix.length)) : readRootFile(projectRoot, path);
  }, input.cloneFromPageId ? {onDynamic:()=>{
    throw new CommandError('页面含有无法核对的动态资源地址，请改用明确的资源路径后升级', 409);
  }} : undefined);
  for (const file of new Set([entry, ...entries.map((e) => e.file)])) {
    const target = join(stage, file);
    if (!existsSync(target) || !lstatSync(target).isFile())
      throw new CommandError('页面包缺少入口文件：' + file, 400);
    const html = readFileSync(target, 'utf8');
    if (file !== entry && !html.trim()) throw new CommandError('分屏文件内容为空：' + file, 400);
    check(file, html);
  }
  return { html: writes.get(entry) ?? readFileSync(join(stage, entry), 'utf8'), changed };
}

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

function undo(assetsRoot: string, journal: string, swaps: Swap[]) {
  for (let i = swaps.length - 1; i >= 0; i--) {
    const { relativePath, hadPrevious } = swaps[i];
    if (!/^[a-zA-Z0-9_-]+\/pages\/[a-zA-Z0-9_-]+$/.test(relativePath))
      throw new Error('Invalid page journal path');
    const live = join(assetsRoot, relativePath);
    const prior = join(journal, 'prior-' + i);
    if (existsSync(prior)) {
      rmSync(live, { recursive: true, force: true });
      renameSync(prior, live);
    } else if (!hadPrevious && !existsSync(join(journal, 'next-' + i))) {
      rmSync(live, { recursive: true, force: true });
    }
  }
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

// Prepare complete bundles under the SQLite writer lock. Only after SQL and
// validation succeed do we swap directories. The commit receipt lets startup
// distinguish a crash before COMMIT from a crash during backup cleanup.
export function withPageFileTransaction<T>(
  db: DatabaseSync,
  assetsRoot: string,
  operation: (stage: StagePageFiles) => T
): T {
  const id = randomUUID();
  const root = journalRoot(db, assetsRoot);
  const journal = join(root, id);
  const swaps: Swap[] = [];
  const changedProjects = new Set<string>();
  const packageChanges: Array<{ pageId: string; previousEntry: string; rotate: boolean; obsolete?: string }> = [];
  const newGenerations: string[] = [];
  const history = join(root, 'previous');
  let installed = false;
  let result: T;
  function stageAndInstall() {
    const value = operation((input) => {
      const row = db
        .prepare(
          `SELECT p.id,p.entry_file,j.slug FROM pages p JOIN projects j ON j.id=p.project_id
          WHERE p.id=? AND p.project_id=? AND p.deleted_at IS NULL`
        )
        .get(input.pageId, input.projectId);
      if (!row) throw new CommandError('页面不属于指定项目', 404);
      const slug = String(row.slug),
        pageId = String(row.id);
      if (![slug, pageId].every((s) => /^[a-zA-Z0-9_-]+$/.test(s))) throw new CommandError('无效页面目录', 400);
      assertLegacyPageWritable(db, pageId, input.actor);
      const relativePath = slug + '/pages/' + pageId;
      const live = join(assetsRoot, relativePath);
      const next = join(journal, 'next-' + swaps.length);
      mkdirSync(assetsRoot, { recursive: true, mode: 0o700 });
      for (const parent of [assetsRoot, join(assetsRoot, slug), dirname(live), dirname(root), root, history]) {
        if (existsSync(parent) && !lstatSync(parent).isDirectory()) {
          throw new CommandError('页面目录不能重定向到其他位置', 409);
        }
        mkdirSync(parent, { recursive: true, mode: 0o700 });
      }
      mkdirSync(journal, { recursive: true, mode: 0o700 });
      mkdirSync(next, { mode: 0o700 });
      const hadPrevious = existsSync(live);
      if (hadPrevious && !lstatSync(live).isDirectory()) throw new CommandError('页面资源目录不可写入', 409);
      const previousEntry = checkedName(input.previousEntryFile || String(row.entry_file || 'index.html'));
      const prior = db
        .prepare('SELECT generation,entry_file,content_hash FROM page_previous_packages WHERE page_id=?')
        .get(pageId) as { generation: string; entry_file: string; content_hash: string } | undefined;
      if (prior && !/^[0-9a-f-]{36}-[0-9]+$/.test(prior.generation)) throw new CommandError('历史页面包目录无效', 409);
      let entryFile = input.entryFile ?? String(row.entry_file);
      let base = hadPrevious ? live : undefined;
      if (input.restorePrevious && prior) {
        base = join(history, prior.generation);
        let priorHash = prior.content_hash;
        if (!priorHash) {
          const archived = readRootFile(base, checkedName(prior.entry_file));
          if (archived) priorHash = sha256(archived.toString('utf8'));
        }
        if (input.html === undefined || sha256(input.html) !== priorHash) {
          throw new CommandError('上一稿的文件包与草稿版本不一致，请检查历史记录', 409);
        }
        if (!lstatSync(base, {throwIfNoEntry:false})?.isDirectory()) throw new CommandError('上一稿的文件包缺失，未执行恢复', 409);
        entryFile = prior.entry_file;
        db.prepare('UPDATE pages SET entry_file=? WHERE id=? AND project_id=?').run(
          entryFile,
          pageId,
          input.projectId
        );
      } else if (input.restorePrevious && base && existsSync(join(base, 'entries.json'))) {
        // Old records never preserved their previous sub-screens. Do not silently serve today's bundle as the old one.
        const currentEntries = checkedManifest(JSON.parse(readFileSync(join(base, 'entries.json'), 'utf8')));
        if (currentEntries.some((e) => e.file !== entryFile))
          throw new CommandError('此旧草稿未保存上一版分屏包，无法完整恢复', 409);
      }
      if (input.cloneFromPageId) {
        const sourceId = input.cloneFromPageId;
        if (hadPrevious || !/^[\w-]+$/.test(sourceId) ||
            !db.prepare('SELECT 1 FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL').get(sourceId,input.projectId))
          throw new CommandError('只可将本项目的有效页面包复制到新页面', 409);
        const source = join(assetsRoot,slug,'pages',sourceId);
        const sourceStat = lstatSync(source,{throwIfNoEntry:false});
        if (sourceStat) {
          if (!sourceStat.isDirectory()) throw new CommandError('源页面包目录无效', 409);
          cloneFiles(source,next,true);
        }
        input = {...input,html:relocatePageCopy(next,slug,sourceId,pageId,input.html)};
      }
      if (base) cloneFiles(base, next);
      const { html, changed } = populate(next, { ...input, entryFile }, join(assetsRoot, slug), slug);
      changedProjects.add(input.projectId);
      const rotate = changed || input.restorePrevious === true || entryFile !== previousEntry;
      // The main HTML can be identical across two distinct packages (e.g. only CSS changed).
      // In that case the normal draft saver leaves the SQL previous slot untouched.
      if (rotate && hadPrevious && !input.restorePrevious) {
        const oldMain = readRootFile(live, previousEntry);
        if (oldMain?.equals(Buffer.from(html))) {
          db.prepare(`INSERT INTO working_drafts(id,project_id,entity_type,entity_id,slot,content,content_hash,note,updated_by,updated_at)
            SELECT ?,p.project_id,'page_html',p.id,'previous',?,?,
              COALESCE(d.note,'从页面文件加载'),COALESCE(d.updated_by,'system'),COALESCE(d.updated_at,p.updated_at)
            FROM pages p LEFT JOIN working_drafts d ON d.entity_type='page_html' AND d.entity_id=p.id AND d.slot='current'
            WHERE p.id=? AND (d.id IS NULL OR d.content_hash=? OR (d.content_hash='' AND d.content=?))
            ON CONFLICT(entity_type,entity_id,slot) DO UPDATE SET content=excluded.content,content_hash=excluded.content_hash,
              note=excluded.note,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
            .run(randomUUID(), html, sha256(html), pageId, sha256(html), html);
        }
      }
      packageChanges.push({ pageId, previousEntry, rotate, obsolete: rotate ? prior?.generation : undefined });
      swaps.push({ relativePath, hadPrevious });
      return html;
    });
    if (swaps.length) {
      for (const [i, change] of packageChanges.entries()) {
        if (!change.rotate) continue;
        const prev = db
          .prepare(
            "SELECT content,content_hash FROM working_drafts WHERE entity_type='page_html' AND entity_id=? AND slot='previous'"
          )
          .get(change.pageId) as { content: string; content_hash: string } | undefined;
        if (!prev) {
          db.prepare('DELETE FROM page_previous_packages WHERE page_id=?').run(change.pageId);
          continue;
        }
        const generation = id + '-' + i;
        const dir = join(history, generation);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        newGenerations.push(dir);
        if (swaps[i].hadPrevious) cloneFiles(join(assetsRoot, swaps[i].relativePath), dir, true);
        const previousHash = prev.content_hash || sha256(prev.content);
        const priorMain = join(dir, change.previousEntry);
        if (!existsSync(priorMain) || sha256(readFileSync(priorMain, 'utf8')) !== previousHash) {
          mkdirSync(dirname(priorMain), { recursive: true, mode: 0o700 });
          if (existsSync(priorMain)) rmSync(priorMain);
          writeFileSync(priorMain, prev.content, { flag: 'wx', mode: 0o600 });
        }
        db.prepare(
          `INSERT INTO page_previous_packages(page_id,generation,entry_file,content_hash) VALUES(?,?,?,?)
          ON CONFLICT(page_id) DO UPDATE SET generation=excluded.generation,entry_file=excluded.entry_file,content_hash=excluded.content_hash`
        ).run(change.pageId, generation, change.previousEntry, previousHash);
      }
      writeFileSync(join(journal, 'swaps.tmp'), JSON.stringify(swaps), { mode: 0o600 });
      renameSync(join(journal, 'swaps.tmp'), join(journal, 'swaps.json'));
      installed = true;
      for (const [i, swap] of swaps.entries()) {
        const live = join(assetsRoot, swap.relativePath);
        if (swap.hadPrevious) renameSync(live, join(journal, 'prior-' + i));
        renameSync(join(journal, 'next-' + i), live);
      }
      // A screen-list-only edit can change live review data without changing the main draft.
      const bump = db.prepare('UPDATE projects SET review_rev=review_rev+1 WHERE id=?');
      for (const projectId of changedProjects) bump.run(projectId);
      db.prepare('INSERT INTO page_file_commits(id) VALUES(?)').run(id);
    }
    return value;
  }
  try {
    result = runTransaction(db, stageAndInstall, () => {
      if (installed) undo(assetsRoot, journal, swaps);
      for (const dir of newGenerations) rmSync(dir, { recursive: true, force: true });
      rmSync(journal, { recursive: true, force: true });
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (
      code &&
      ['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EIO', 'EXDEV', 'ENOTDIR', 'EISDIR', 'EEXIST'].includes(code)
    ) {
      throw new CommandError('页面包写入失败（' + code + '），原草稿和文件已保留', 500);
    }
    throw error;
  }
  if (swaps.length) {
    try {
      // Keep the receipt until all old files and the recovery log are gone.
      runTransaction(db, () => {
        rmSync(journal, { recursive: true, force: true });
        db.prepare('DELETE FROM page_file_commits WHERE id=?').run(id);
        for (const change of packageChanges) {
          if (change.obsolete) rmSync(join(history, change.obsolete), { recursive: true, force: true });
        }
      });
    } catch (error) {
      process.emitWarning('已提交页面包，剩余文件待人工清理：' + String(error));
    }
  }
  return result;
}
