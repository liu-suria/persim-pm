import { MAX_RECOVERY_DIRECTORIES, recoveryDirectories } from './recovery-directories.js';
import { masterKeyFingerprint } from '../utils/secret-box.js';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAX_ARCHIVE_FILES = 4000;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

export interface RecoveryArchiveManifest {
  format: 'persim-recovery-archive/v1';
  createdAt: string;
  masterKeyFingerprint?: string;
  directories?: string[];
  files: Array<{ path: string; size: number; sha256: string }>;
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  buf.write(str.slice(-(length - 1)), offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function createTarHeader(entryPath: string, size: number): Buffer {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(entryPath, 'utf8');
  if (nameBytes.length <= 100) {
    nameBytes.copy(header, 0);
  } else {
    // Split into USTAR prefix (155) + name (100)
    const slash = entryPath.lastIndexOf('/');
    const prefix = slash > 0 ? entryPath.slice(0, slash) : '';
    const base = slash > 0 ? entryPath.slice(slash + 1) : entryPath;
    if (Buffer.byteLength(prefix) > 155 || Buffer.byteLength(base) > 100) {
      throw new Error(`归档文件路径过长: ${entryPath}`);
    }
    Buffer.from(base, 'utf8').copy(header, 0);
    Buffer.from(prefix, 'utf8').copy(header, 345);
  }
  writeOctal(header, 100, 8, 0o600);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));
  header.fill(0x20, 148, 156); // checksum field spaces
  header[156] = 0x30; // '0' regular file
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i]!;
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function encodeTar(entries: Array<{ path: string; data: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  for (const e of entries) {
    chunks.push(createTarHeader(e.path, e.data.length));
    chunks.push(e.data);
    const rem = e.data.length % 512;
    if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
  }
  chunks.push(Buffer.alloc(1024, 0)); // two 512-byte EOF blocks
  return Buffer.concat(chunks);
}

function normalizeSafeEntryPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const norm = posix.normalize(cleaned);
  if (!norm || norm === '.' || norm.startsWith('../') || norm.includes('/../') || norm.includes('\0')) {
    throw new Error(`归档包含非法路径: ${raw}`);
  }
  return norm;
}

function collectFilesRecursive(
  rootDir: string,
  archivePrefix: string,
  out: Array<{ path: string; data: Buffer }>,
  directories: string[]
): void {
  if (!existsSync(rootDir)) return;
  const walk = (dir: string, rel: string) => {
    if (directories.length >= MAX_RECOVERY_DIRECTORIES) throw new Error('灾备目录数量超过上限');
    directories.push(rel ? archivePrefix + '/' + rel : archivePrefix);
    const ents = readdirSync(dir, { withFileTypes: true });
    for (const ent of ents) {
      if (ent.isSymbolicLink()) continue;
      const full = join(dir, ent.name);
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full, nextRel);
      } else if (st.isFile()) {
        if (out.length >= MAX_ARCHIVE_FILES - 1) throw new Error('灾备归档文件数量超过上限');
        out.push({ path: `${archivePrefix}/${nextRel}`, data: readFileSync(full) });
      }
    }
  };
  walk(rootDir, '');
}

/**
 * Builds a single verified `.tar.gz` full-machine disaster recovery bundle containing:
 * - `database.sqlite`
 * - `assets/**`
 * - `assets-private/**`
 * - `manifest.json` (SHA-256 inventory of every file)
 */
export function buildFullRecoveryArchive(opts: {
  sqliteBuffer: Buffer;
  assetsDir?: string;
  privateAssetsDir?: string;
}): { archiveBuffer: Buffer; manifest: RecoveryArchiveManifest } {
  const entries: Array<{ path: string; data: Buffer }> = [{ path: 'database.sqlite', data: opts.sqliteBuffer }];
  const directories: string[] = [];
  if (opts.assetsDir) collectFilesRecursive(opts.assetsDir, 'assets', entries, directories);
  if (opts.privateAssetsDir) collectFilesRecursive(opts.privateAssetsDir, 'assets-private', entries, directories);

  const fingerprint = masterKeyFingerprint();
  const manifest: RecoveryArchiveManifest = {
    ...(fingerprint ? { masterKeyFingerprint: fingerprint } : {}),
    format: 'persim-recovery-archive/v1',
    createdAt: new Date().toISOString(),
    directories: [...recoveryDirectories(directories)],
    files: entries.map((e) => ({
      path: e.path,
      size: e.data.length,
      sha256: createHash('sha256').update(e.data).digest('hex')
    }))
  };
  entries.push({ path: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });
  const tarBuf = encodeTar(entries);
  if (tarBuf.length > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
    throw new Error('灾备归档解压体积超过 128 MiB 上限，请先清理无用静态附件');
  }
  const archiveBuffer = gzipSync(tarBuf, { level: 6 });
  return { archiveBuffer, manifest };
}

export function isGzipBuffer(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

/**
 * Extracts and SHA-256 verifies a `.tar.gz` full recovery archive into a staging directory.
 */
export function extractAndVerifyRecoveryArchive(
  gzBuffer: Buffer,
  stagingDir: string
): { sqlitePath: string; manifest: RecoveryArchiveManifest; fileCount: number } {
  const tarBuf = gunzipSync(gzBuffer, { maxOutputLength: MAX_ARCHIVE_UNCOMPRESSED_BYTES });
  const files = new Map<string, Buffer>();
  let offset = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const typeFlag = header[156];
    const sizeOctal = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = Number.parseInt(sizeOctal || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('归档文件头大小无效');

    offset += 512;
    const dataEnd = offset + size;
    if (dataEnd > tarBuf.length) throw new Error('归档文件截断或损坏');

    if (typeFlag === 0 || typeFlag === 0x30) {
      if (files.size >= MAX_ARCHIVE_FILES) throw new Error('归档包含过多文件');
      const safePath = normalizeSafeEntryPath(fullName);
      if (files.has(safePath)) throw new Error('归档内含重复文件');
      files.set(safePath, Buffer.from(tarBuf.subarray(offset, dataEnd)));
    }
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;
  }

  const manifestBuf = files.get('manifest.json');
  if (!manifestBuf) throw new Error('归档缺少 manifest.json 校验清单');
  const manifest = JSON.parse(manifestBuf.toString('utf8')) as RecoveryArchiveManifest;
  if (manifest.format !== 'persim-recovery-archive/v1' || !Array.isArray(manifest.files)) {
    throw new Error('不支持的灾备归档格式');
  }

  if (manifest.masterKeyFingerprint !== undefined && manifest.masterKeyFingerprint !== masterKeyFingerprint()) {
    throw new Error('灾备清单主密钥指纹不匹配，请配置原 PERSIM_MASTER_KEY');
  }
  // Verify every listed file's size and SHA-256 hash before writing anything to stagingDir
  const declared = new Set<string>();
  for (const item of manifest.files) {
    const safePath = normalizeSafeEntryPath(item.path);
    if (declared.has(safePath) || !/^(database\.sqlite$|assets(?:-private)?\/)/.test(safePath))
      throw new Error('灾备清单包含重复或未知文件');
    declared.add(safePath);
    const content = files.get(safePath);
    if (!content) throw new Error(`灾备归档缺少清单声明的文件: ${safePath}`);
    if (content.length !== item.size) throw new Error(`灾备归档文件长度不匹配: ${safePath}`);
    const digest = createHash('sha256').update(content).digest('hex');
    if (digest !== item.sha256) throw new Error(`灾备归档文件哈希校验失败: ${safePath}`);
  }

  if (files.size !== declared.size + 1) throw new Error('灾备归档包含清单以外的文件');
  if (!declared.has('database.sqlite')) throw new Error('灾备归档缺少 database.sqlite');

  if (manifest.directories !== undefined && !Array.isArray(manifest.directories)) throw new Error('灾备目录清单无效');
  const dirs = recoveryDirectories(manifest.directories ?? []);
  if (manifest.directories !== undefined) {
    for (const path of declared) {
      if (dirs.has(path) || (path !== 'database.sqlite' && !dirs.has(posix.dirname(path))))
        throw new Error('灾备文件与目录清单不一致');
    }
  }
  const resolvedStage = resolve(stagingDir);
  mkdirSync(resolvedStage, { recursive: true });
  for (const dir of dirs) mkdirSync(join(resolvedStage, dir), { recursive: true, mode: 0o700 });
  for (const item of manifest.files) {
    const safePath = normalizeSafeEntryPath(item.path);
    const dest = resolve(resolvedStage, safePath);
    if (!dest.startsWith(`${resolvedStage}/`)) throw new Error(`归档路径越界: ${safePath}`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, files.get(safePath)!, { mode: 0o600 });
  }

  return {
    sqlitePath: resolve(resolvedStage, 'database.sqlite'),
    manifest,
    fileCount: manifest.files.length
  };
}
