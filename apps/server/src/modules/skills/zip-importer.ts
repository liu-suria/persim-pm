import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflateRawAsync = promisify(inflateRaw);

export const MAX_ZIP_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_ZIP_ENTRIES = 2000;
export const MAX_ZIP_SKILL_FILES = 300;
export const MAX_ZIP_SINGLE_SKILL_BYTES = 128 * 1024; // 128 KiB
export const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 16 * 1024 * 1024; // 16 MiB

const BOILERPLATE_MD_NAMES = new Set([
  'readme.md',
  'license.md',
  'changelog.md',
  'contributing.md',
  'code_of_conduct.md',
  'security.md',
  'agents.md',
  'claude.md',
]);

export interface ExtractedZipSkillFile {
  entryPath: string;
  fallbackSlug: string;
  markdown: string;
}

export interface SkippedZipEntry {
  path: string;
  reason: string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) return i;
    }
  }
  return -1;
}

function sanitizeZipEntryPath(raw: string): string | null {
  if (!raw || raw.includes('\0')) return null;
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (part === '.' || part === '..') return null;
  }
  const lowerParts = parts.map((p) => p.toLowerCase());
  if (
    lowerParts.includes('__macosx') ||
    lowerParts.includes('.git') ||
    lowerParts.includes('node_modules')
  ) {
    return null;
  }
  return parts.join('/');
}

function deriveFallbackSlug(entryPath: string): string {
  const parts = entryPath.split('/');
  const fileName = parts[parts.length - 1] ?? '';
  if (fileName.toLowerCase() === 'skill.md' && parts.length >= 2) {
    return parts[parts.length - 2] ?? 'skill';
  }
  return fileName.replace(/\.(md|mdc)$/i, '') || 'skill';
}

export async function extractSkillFilesFromZip(zipBuffer: Buffer): Promise<{
  files: ExtractedZipSkillFile[];
  skippedEntries: SkippedZipEntry[];
}> {
  if (zipBuffer.length > MAX_ZIP_UPLOAD_BYTES) {
    throw new Error('ZIP 文件体积超过 10 MB 上限');
  }
  if (zipBuffer.length < 22) {
    throw new Error('无效的 ZIP 压缩包');
  }

  const eocdOffset = findEocdOffset(zipBuffer);
  if (eocdOffset < 0) {
    throw new Error('无法解析 ZIP 目录结构（仅支持标准 ZIP 格式）');
  }

  const diskNumber = zipBuffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = zipBuffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = zipBuffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('不支持多分卷 ZIP 压缩包');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('暂不支持 ZIP64 格式压缩包');
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP 内文件数量超过上限（最多 ${MAX_ZIP_ENTRIES} 项）`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('ZIP 中央目录偏移量异常');
  }

  interface CandidateEntry {
    rawName: string;
    entryPath: string;
    dirPrefix: string;
    isSkillMd: boolean;
    method: number;
    crc32: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
  }

  const candidates: CandidateEntry[] = [];
  const skippedEntries: SkippedZipEntry[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdEnd) {
      throw new Error('ZIP 中央目录记录截断');
    }
    if (zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP 中央目录签名无效');
    }

    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const crc32 = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const externalAttr = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    const nextCursor = nameEnd + extraLen + commentLen;
    if (nextCursor > cdEnd) {
      throw new Error('ZIP 中央目录可变字段越界');
    }
    cursor = nextCursor;

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error('暂不支持 ZIP64 条目');
    }

    const rawName = zipBuffer.subarray(nameStart, nameEnd).toString('utf8');
    const safePath = sanitizeZipEntryPath(rawName);
    if (!safePath) continue;

    const lowerBase = safePath.split('/').pop()?.toLowerCase() ?? '';
    const isMd = lowerBase.endsWith('.md') || lowerBase.endsWith('.mdc');
    if (!isMd || BOILERPLATE_MD_NAMES.has(lowerBase)) continue;

    const isEncrypted = (flags & 0x1) !== 0;
    const unixMode = (externalAttr >>> 16) & 0o170000;
    const isSymlink = unixMode === 0o120000;
    if (isEncrypted) {
      skippedEntries.push({ path: safePath, reason: '已跳过加密条目' });
      continue;
    }
    if (isSymlink) {
      skippedEntries.push({ path: safePath, reason: '已跳过符号链接' });
      continue;
    }
    if (method !== 0 && method !== 8) {
      skippedEntries.push({ path: safePath, reason: `不支持的压缩方式(${method})` });
      continue;
    }
    if (uncompressedSize > MAX_ZIP_SINGLE_SKILL_BYTES) {
      skippedEntries.push({ path: safePath, reason: '单文件超过 128 KB 上限' });
      continue;
    }

    const slashIdx = safePath.lastIndexOf('/');
    const dirPrefix = slashIdx >= 0 ? safePath.slice(0, slashIdx + 1) : '';
    candidates.push({
      rawName,
      entryPath: safePath,
      dirPrefix,
      isSkillMd: lowerBase === 'skill.md',
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  // Treat any directory containing SKILL.md as a skill package boundary:
  // exclude supporting Markdown files inside that package subtree while preserving nested SKILL.md packages.
  const skillMdDirs: string[] = [];
  for (const c of candidates) {
    if (c.isSkillMd) skillMdDirs.push(c.dirPrefix);
  }
  const isInsideSkillPackage = (dirPrefix: string): boolean => {
    for (const pkgDir of skillMdDirs) {
      if (pkgDir === '' || dirPrefix === pkgDir || dirPrefix.startsWith(pkgDir)) return true;
    }
    return false;
  };
  const selected =
    skillMdDirs.length > 0
      ? candidates.filter((c) => c.isSkillMd || !isInsideSkillPackage(c.dirPrefix))
      : candidates;

  if (selected.length > MAX_ZIP_SKILL_FILES) {
    throw new Error(`单次 ZIP 最多导入 ${MAX_ZIP_SKILL_FILES} 套技能，当前匹配到 ${selected.length} 个文件`);
  }

  // Reconcile local headers & reject overlapping ranges (prevents overlapping-record ZIP bombs)
  const verifiedRecords: Array<{
    item: CandidateEntry;
    recordStart: number;
    dataStart: number;
    dataEnd: number;
  }> = [];

  for (const item of selected) {
    const lh = item.localHeaderOffset;
    if (lh + 30 > cdOffset || zipBuffer.readUInt32LE(lh) !== 0x04034b50) {
      skippedEntries.push({ path: item.entryPath, reason: '本地文件头无效或越界' });
      continue;
    }
    const lhMethod = zipBuffer.readUInt16LE(lh + 8);
    const lhNameLen = zipBuffer.readUInt16LE(lh + 26);
    const lhExtraLen = zipBuffer.readUInt16LE(lh + 28);
    const lhNameStart = lh + 30;
    const lhNameEnd = lhNameStart + lhNameLen;
    const dataStart = lhNameEnd + lhExtraLen;
    const dataEnd = dataStart + item.compressedSize;

    if (dataEnd > cdOffset) {
      skippedEntries.push({ path: item.entryPath, reason: '压缩数据区间越界' });
      continue;
    }
    const lhRawName = zipBuffer.subarray(lhNameStart, lhNameEnd).toString('utf8');
    if (lhMethod !== item.method || lhRawName !== item.rawName) {
      skippedEntries.push({ path: item.entryPath, reason: '本地头与中央目录元数据不一致' });
      continue;
    }
    verifiedRecords.push({ item, recordStart: lh, dataStart, dataEnd });
  }

  verifiedRecords.sort((a, b) => a.recordStart - b.recordStart);
  for (let i = 1; i < verifiedRecords.length; i++) {
    if (verifiedRecords[i]!.recordStart < verifiedRecords[i - 1]!.dataEnd) {
      throw new Error('检测到 ZIP 重叠记录结构，已拒绝解析');
    }
  }

  let remainingBudget = MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES;
  const files: ExtractedZipSkillFile[] = [];

  for (const rec of verifiedRecords) {
    const { item, dataStart, dataEnd } = rec;
    const minDeclaredWork = Math.max(item.uncompressedSize, item.compressedSize);
    if (minDeclaredWork > remainingBudget) {
      throw new Error('ZIP 解压总工作量超过 16 MB 上限，已拒绝导入');
    }

    const perFileCap = Math.min(item.uncompressedSize + 1, MAX_ZIP_SINGLE_SKILL_BYTES + 1, remainingBudget + 1);
    const compressed = zipBuffer.subarray(dataStart, dataEnd);
    let contentBuf: Buffer;
    try {
      contentBuf =
        item.method === 0
          ? compressed
          : await inflateRawAsync(compressed, { maxOutputLength: perFileCap });
    } catch {
      // Charge worst-case cap consumed by the failed inflate attempt
      remainingBudget = Math.max(0, remainingBudget - Math.max(minDeclaredWork, perFileCap));
      skippedEntries.push({ path: item.entryPath, reason: '解压失败或体积超限' });
      continue;
    }
    remainingBudget = Math.max(0, remainingBudget - Math.max(contentBuf.length, item.compressedSize));

    if (contentBuf.length > MAX_ZIP_SINGLE_SKILL_BYTES) {
      skippedEntries.push({ path: item.entryPath, reason: '解压后超过 128 KB 上限' });
      continue;
    }
    if (contentBuf.length !== item.uncompressedSize) {
      skippedEntries.push({ path: item.entryPath, reason: '解压长度与目录声明不符' });
      continue;
    }
    if (computeCrc32(contentBuf) !== item.crc32) {
      skippedEntries.push({ path: item.entryPath, reason: 'CRC-32 校验失败' });
      continue;
    }

    const markdown = contentBuf.toString('utf8').trim();
    if (!markdown) {
      skippedEntries.push({ path: item.entryPath, reason: '文件内容为空' });
      continue;
    }

    files.push({
      entryPath: item.entryPath,
      fallbackSlug: deriveFallbackSlug(item.entryPath),
      markdown,
    });
  }

  return { files, skippedEntries };
}
