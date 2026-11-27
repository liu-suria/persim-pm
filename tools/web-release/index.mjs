import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const mime = {
  '.js': /^(?:application|text)\/javascript$/,
  '.mjs': /^(?:application|text)\/javascript$/,
  '.css': /^text\/css$/,
  '.html': /^text\/html$/,
  '.svg': /^image\/svg\+xml$/,
  '.json': /^application\/json$/,
  '.png': /^image\/png$/,
  '.jpg': /^image\/jpeg$/,
  '.jpeg': /^image\/jpeg$/,
  '.webp': /^image\/webp$/,
  '.woff2': /^font\/woff2$/,
  '.woff': /^font\/woff$/
};

function within(root, file) {
  const path = resolve(root, file);
  const rel = relative(root, path);
  if (
    !rel ||
    rel === '..' ||
    rel.startsWith('..' + sep) ||
    file.split('/').some((part) => !part || part.startsWith('.'))
  ) {
    throw new Error('Invalid release path: ' + file);
  }
  return path;
}

async function inventory(root, folder = '') {
  const result = {};
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = folder ? folder + '/' + entry.name : entry.name;
    if (entry.isDirectory()) Object.assign(result, await inventory(root, file));
    else if (entry.isFile()) result[file] = digest(await readFile(join(root, file)));
    else throw new Error('Unsupported release file: ' + file);
  }
  return result;
}

function checkEntry(html, files) {
  const modules = Array.from(
    html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi),
    (match) => match[1]
  );
  const styles = Array.from(html.matchAll(/<link\b[^>]*>/gi), (match) => match[0])
    .filter((tag) => /\brel=["'](?:stylesheet|modulepreload)["']/i.test(tag))
    .map((tag) => /\bhref=["']([^"']+)["']/i.exec(tag)?.[1]);
  if (!modules.length) throw new Error('Entry has no bundled script');
  const references = [...modules, ...styles].map((ref) => {
    if (!ref || /^(?:[a-z]+:|\/\/)/i.test(ref)) throw new Error('Unexpected entry asset: ' + ref);
    const path = new URL(ref, 'https://release.invalid/').pathname.slice(1);
    if (!Object.hasOwn(files, path)) throw new Error('Entry asset missing: ' + path);
    return path;
  });
  return references;
}

async function validateBuild(build, files, html) {
  const refs = checkEntry(html, files);
  const manifest = JSON.parse(await readFile(join(build, '.vite/manifest.json'), 'utf8'));
  const entry = manifest['index.html'];
  if (!entry?.isEntry || !refs.includes(entry.file)) throw new Error('Vite manifest and index.html disagree');
  for (const record of Object.values(manifest)) {
    for (const asset of [record.file, ...(record.css ?? []), ...(record.assets ?? [])]) {
      if (!Object.hasOwn(files, asset)) throw new Error('Vite manifest asset missing: ' + asset);
    }
    for (const key of [...(record.imports ?? []), ...(record.dynamicImports ?? [])]) {
      if (!Object.hasOwn(manifest, key)) throw new Error('Vite manifest import missing: ' + key);
    }
  }
}

async function verifyHttp(origin, path, hash) {
  const url = new URL(
    path === 'index.html' ? '/' : '/' + path.split('/').map(encodeURIComponent).join('/'),
    origin
  );
  const res = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const bytes = Buffer.from(await res.arrayBuffer());
  if (path === 'index.html') {
    const cache = res.headers.get('cache-control') ?? '';
    if (/immutable/i.test(cache) || !/no-store|no-cache|(?:^|,)\s*max-age=0(?:\s*,|$)/i.test(cache)) {
      throw new Error('Active HTML entry is cacheable: ' + cache);
    }
  }
  const expectedType = mime[extname(path).toLowerCase()];
  if (res.status !== 200 || (expectedType && !expectedType.test(type)) || digest(bytes) !== hash) {
    throw new Error(`HTTP validation failed for ${path} (status ${res.status}, type ${type})`);
  }
  if (
    /\.(?:m?js|css)$/i.test(path) &&
    /^\s*(?:<!doctype\s+html|<html\b)/i.test(bytes.toString('utf8', 0, 160))
  ) {
    throw new Error('Asset contains an HTML document: ' + path);
  }
}

async function atomicWrite(target, content, mode = 0o644) {
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx', mode });
    await chmod(temp, mode);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

async function record(history, entry, files) {
  const id = digest(entry);
  const folder = join(history, id);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await atomicWrite(join(folder, 'index.html'), entry, 0o600);
  // On rollback/re-publish, keep the earliest inventory (before obsolete chunks accumulated).
  try {
    await writeFile(join(folder, 'files.json'), JSON.stringify(files), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  return id;
}

async function stage(build, live, path, hash) {
  const target = within(live, path);
  const created = await mkdir(dirname(target), { recursive: true, mode: 0o755 });
  if ((await realpath(dirname(target))) !== dirname(target))
    throw new Error('Unexpected asset directory: ' + path);
  if (created) {
    for (let dir = dirname(target); ; dir = dirname(dir)) {
      await chmod(dir, 0o755);
      if (dir === created) break;
    }
  }
  try {
    if (!(await lstat(target)).isFile() || digest(await readFile(target)) !== hash) {
      throw new Error('Existing asset has different content: ' + path);
    }
    return;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const bytes = await readFile(within(build, path));
  if (digest(bytes) !== hash) throw new Error('Build changed while staging: ' + path);
  // Publish a complete inode without replacing an asset another release may reference.
  const temp = join(dirname(target), '.stage-' + randomUUID());
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o644 });
    await chmod(temp, 0o644);
    await link(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function webRelease({ action, liveDir, buildDir, origin, to }) {
  if (!liveDir || !origin || !['publish', 'rollback'].includes(action))
    throw new Error('Invalid release arguments');
  if (!['https:', 'http:'].includes(new URL(origin).protocol)) throw new Error('Expected HTTP(S) origin');
  const live = await realpath(liveDir);
  const history = join(dirname(live), '.' + basename(live) + '-releases');
  await mkdir(history, { recursive: true, mode: 0o700 });
  // The OS releases this writer lock even if a previous publisher was terminated.
  const lock = new DatabaseSync(join(history, 'publish-lock.sqlite'));
  try {
    lock.exec('PRAGMA busy_timeout=2000; BEGIN IMMEDIATE');
    const index = join(live, 'index.html');
    const previous = await readFile(index).catch((err) => {
      if (action === 'rollback' && err.code === 'ENOENT') return null;
      throw err;
    });
    const previousId = previous ? digest(previous) : null;
    if (action === 'publish') await verifyHttp(origin, 'index.html', previousId);
    let entry, files, build;
    if (action === 'publish') {
      build = await realpath(buildDir);
      if (build === live || build.startsWith(live + sep) || live.startsWith(build + sep)) {
        throw new Error('Build and live directories must be separate');
      }
      entry = await readFile(join(build, 'index.html'));
      files = await inventory(build);
      if (files['index.html'] !== digest(entry)) throw new Error('Build entry changed during validation');
      delete files['index.html'];
      await validateBuild(build, files, entry.toString());
    } else {
      if (!/^[a-f\d]{64}$/.test(to ?? '')) throw new Error('Expected a full rollback release ID');
      entry = await readFile(join(history, to, 'index.html'));
      files = JSON.parse(await readFile(join(history, to, 'files.json'), 'utf8'));
      if (digest(entry) !== to) throw new Error('Rollback entry digest mismatch');
      checkEntry(entry.toString(), files);
    }

    if (action === 'publish') {
      const baseline = await inventory(live);
      delete baseline['index.html'];
      checkEntry(previous.toString(), baseline);
      await record(history, previous, baseline);
    }
    for (const [path, hash] of Object.entries(files)) {
      within(live, path);
      if (action === 'publish') await stage(build, live, path, hash);
      await verifyHttp(origin, path, hash);
    }
    const releaseId = await record(history, entry, files);
    const activeId = await readFile(index)
      .then(digest)
      .catch((err) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
    if (activeId !== previousId) throw new Error('Active entry changed while publishing');
    await atomicWrite(index, entry);
    try {
      await verifyHttp(origin, 'index.html', releaseId);
    } catch (err) {
      if (previous && digest(await readFile(index)) === releaseId) {
        await atomicWrite(index, previous);
        await verifyHttp(origin, 'index.html', previousId);
      }
      throw err;
    }
    return { releaseId, previousId, checkedAssets: Object.keys(files).length };
  } finally {
    lock.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [action, ...args] = process.argv.slice(2);
  const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (action === '--help' || !action) {
    console.log(
      'publish --build <dist> --live <served-dist> --origin <site>\nrollback --to <release-id> --live <served-dist> --origin <site>'
    );
  } else {
    try {
      console.log(
        JSON.stringify(
          await webRelease({
            action,
            liveDir: value('--live'),
            buildDir: value('--build'),
            origin: value('--origin'),
            to: value('--to')
          })
        )
      );
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
}
