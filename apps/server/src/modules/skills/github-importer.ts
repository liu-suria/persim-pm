import path from 'node:path';
import { outbound } from '../../utils/outbound.js';
import { envSetting } from '../../config/env.js';

export const MAX_SKILL_MD_BYTES = 128 * 1024;
export const MAX_REPO_SCAN_SKILLS = 150;
const MAX_GITHUB_API_BYTES = 4 * 1024 * 1024;
const ALLOWED_GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);

const BOILERPLATE_NAMES = new Set([
  'readme.md',
  'license.md',
  'changelog.md',
  'contributing.md',
  'code_of_conduct.md',
  'security.md',
]);

// Global semaphore shared across all GitHub fetch routes to bound socket/memory usage
const GLOBAL_GITHUB_CONCURRENCY = 6;
let activeGithubFetches = 0;
const waitQueue: Array<() => void> = [];

async function acquireGithubSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('请求已取消或超时');
  if (activeGithubFetches < GLOBAL_GITHUB_CONCURRENCY) {
    activeGithubFetches++;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      const idx = waitQueue.indexOf(onGrant);
      if (idx >= 0) waitQueue.splice(idx, 1);
      reject(new Error('请求已取消或超时'));
    };
    const onGrant = () => {
      signal?.removeEventListener('abort', onAbort);
      activeGithubFetches++;
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    waitQueue.push(onGrant);
  });
}

function releaseGithubSlot(): void {
  activeGithubFetches = Math.max(0, activeGithubFetches - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export async function runWithGlobalGithubConcurrency<T, R>(
  items: T[],
  batchDeadlineMs: number,
  externalSignal: AbortSignal | undefined,
  worker: (item: T, signal: AbortSignal) => Promise<R>
): Promise<{ results: Array<R | null>; abortedReason?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('批量拉取总时长超时')), batchDeadlineMs);
  const onExternalAbort = () => controller.abort(new Error('客户端已断开连接'));
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const results: Array<R | null> = new Array(items.length).fill(null);
  let idx = 0;
  let abortedReason: string | undefined;

  const runnerCount = Math.min(GLOBAL_GITHUB_CONCURRENCY, items.length);
  const runners = Array.from({ length: runnerCount }, async () => {
    while (!controller.signal.aborted) {
      const current = idx++;
      if (current >= items.length) break;
      try {
        await acquireGithubSlot(controller.signal);
      } catch (err) {
        abortedReason = err instanceof Error ? err.message : '批量任务已中止';
        break;
      }
      try {
        if (controller.signal.aborted) break;
        const res = await worker(items[current]!, controller.signal);
        results[current] = res;
      } finally {
        releaseGithubSlot();
      }
    }
  });

  try {
    await Promise.all(runners);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  if (!abortedReason && controller.signal.aborted) {
    abortedReason = controller.signal.reason instanceof Error ? controller.signal.reason.message : '批量任务已中止';
  }
  return { results, abortedReason };
}

function encodePathSegments(filePath: string): string {
  return filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Convert a verified GitHub file or skill-directory URL into candidate raw.githubusercontent.com URLs.
 * Rejects non-HTTPS, non-GitHub hosts, dot-segments, and generic repo-root URLs (no README fallback).
 */
export function resolveAllowedGithubRawUrls(rawUrl: string): string[] {
  const trimmed = rawUrl.trim();
  if (!trimmed || /%2f|%5c|\\/i.test(trimmed)) return [];
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return [];
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return [];
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_GITHUB_HOSTS.has(host)) return [];

  const rawSegs = parsed.pathname.split('/').filter(Boolean);
  if (rawSegs.some((s) => s === '.' || s === '..')) return [];

  if (host === 'raw.githubusercontent.com') {
    if (rawSegs.length < 4) return [];
    return [`https://raw.githubusercontent.com/${rawSegs.join('/')}`];
  }

  // github.com/<owner>/<repo>/(blob|tree)/<ref>/<path...>
  if (rawSegs.length < 5) return [];
  const [owner, repo, mode, ref, ...rest] = rawSegs;
  const cleanRepo = repo!.replace(/\.git$/i, '');
  if (!ref || rest.length === 0) return [];
  const subPath = rest.join('/');
  if (mode === 'blob') {
    return [`https://raw.githubusercontent.com/${owner}/${cleanRepo}/${ref}/${subPath}`];
  }
  if (mode === 'tree') {
    return [`https://raw.githubusercontent.com/${owner}/${cleanRepo}/${ref}/${subPath}/SKILL.md`];
  }
  return [];
}

/**
 * Parse a GitHub repository URL (`https://github.com/owner/repo` or `/tree/<ref>[/<subpath>]`).
 * Strictly rejects unsupported shapes such as `/blob/...`, `/issues`, `/pull`, etc.
 */
export function parseGithubRepoUrl(rawUrl: string): {
  owner: string;
  repo: string;
  ref?: string;
  subPathPrefix?: string;
} | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || /%2f|%5c|\\/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (parsed.hostname.toLowerCase() !== 'github.com') return null;

  const segs = parsed.pathname.split('/').filter(Boolean);
  if (segs.length < 2 || segs.some((s) => s === '.' || s === '..')) return null;

  const owner = segs[0]!;
  const repo = segs[1]!.replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) return null;

  if (segs.length === 2) {
    return { owner, repo };
  }
  if (segs.length >= 4 && segs[2] === 'tree') {
    let ref: string;
    let decodedSubPath: string | undefined;
    try {
      ref = decodeURIComponent(segs[3]!);
      decodedSubPath = segs.length > 4 ? segs.slice(4).map((s) => decodeURIComponent(s)).join('/') : undefined;
    } catch {
      return null;
    }
    return { owner, repo, ref, subPathPrefix: decodedSubPath };
  }
  return null;
}

async function readResponseWithByteLimit(res: Response, maxBytes: number, errorMessage: string): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(errorMessage);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

function buildPublicApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'persim-pm-skill-installer/1.0',
    Accept: 'application/vnd.github+json',
  };
  // Only use an explicitly dedicated PERSIM_GITHUB_TOKEN (never ambient developer GITHUB_TOKEN),
  // and still enforce repoMeta.private !== true before scanning any tree.
  const token = envSetting('githubToken') ?? '';
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export class GithubRateLimitError extends Error {
  constructor(message = 'GitHub 触发速率限制，已暂停后续拉取') {
    super(message);
    this.name = 'GithubRateLimitError';
  }
}

export async function fetchGithubSkillMarkdown(
  candidateUrls: string[],
  externalSignal?: AbortSignal,
  proxyUrl?: string
): Promise<{ markdown: string; fetchedUrl: string }> {
  const deadline = Date.now() + 10000;
  let lastError = '无法从 GitHub 拉取该技能文件';
  for (const url of candidateUrls) {
    if (externalSignal?.aborted) {
      throw new Error('拉取已取消或超时');
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError = '拉取超时（10s）';
      break;
    }
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com') {
      continue;
    }
    try {
      const timeoutSignal = AbortSignal.timeout(remaining);
      const combinedSignal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal;
      // Always fetch raw.githubusercontent.com anonymously so private repos can never be read
      const res = proxyUrl
        ? await outbound.fetch(
            url,
            {
              method: 'GET',
              signal: combinedSignal,
              headers: { 'User-Agent': 'persim-pm-skill-installer/1.0', Accept: 'text/plain' },
            },
            { httpsOnly: true, proxyUrl, maxResponseBytes: MAX_SKILL_MD_BYTES }
          )
        : await fetch(url, {
            method: 'GET',
            redirect: 'manual',
            signal: combinedSignal,
            headers: { 'User-Agent': 'persim-pm-skill-installer/1.0', Accept: 'text/plain' },
          });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        lastError = '源地址发生跨站重定向，已拒绝拉取';
        continue;
      }
      if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
        await res.body?.cancel().catch(() => {});
        throw new GithubRateLimitError();
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        lastError = `GitHub 返回状态码 ${res.status}`;
        continue;
      }
      const cl = Number(res.headers.get('content-length') ?? 0);
      if (Number.isFinite(cl) && cl > MAX_SKILL_MD_BYTES) {
        await res.body?.cancel().catch(() => {});
        throw new Error('远程 SKILL.md 体积超过 128 KB 上限');
      }
      const text = await readResponseWithByteLimit(res, MAX_SKILL_MD_BYTES, '远程 SKILL.md 体积超过 128 KB 上限');
      if (!text.trim()) {
        lastError = '远程文件内容为空';
        continue;
      }
      return { markdown: text, fetchedUrl: url };
    } catch (err) {
      if (err instanceof GithubRateLimitError) throw err;
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError);
}

export interface DiscoveredRepoSkill {
  path: string;
  slug: string;
  rawUrl: string;
  htmlUrl: string;
}

export async function scanGithubRepoSkills(repoUrl: string, proxyUrl?: string): Promise<{
  repoFullName: string;
  branch: string;
  license: string;
  totalDiscovered: number;
  truncated: boolean;
  skills: DiscoveredRepoSkill[];
}> {
  const parsed = parseGithubRepoUrl(repoUrl);
  if (!parsed) {
    throw new Error('仅支持标准的 https://github.com/<owner>/<repo> 或 /tree/<branch>/<dir> 仓库地址');
  }
  const { owner, repo } = parsed;
  const deadline = Date.now() + 12000;

  async function fetchApiJson(apiPath: string): Promise<any> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('扫描 GitHub 仓库超时');
    const url = `https://api.github.com${apiPath}`;
    const res = proxyUrl
      ? await outbound.fetch(
          url,
          {
            method: 'GET',
            signal: AbortSignal.timeout(remaining),
            headers: buildPublicApiHeaders(),
          },
          { httpsOnly: true, proxyUrl, maxResponseBytes: MAX_GITHUB_API_BYTES }
        )
      : await fetch(url, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(remaining),
          headers: buildPublicApiHeaders(),
        });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new Error('GitHub API 发生重定向，已拒绝');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 403 || res.status === 429) {
        throw new Error('GitHub API 触发速率限制，请稍后重试或改用离线 ZIP 导入');
      }
      throw new Error(`GitHub API 返回状态码 ${res.status}`);
    }
    const text = await readResponseWithByteLimit(res, MAX_GITHUB_API_BYTES, 'GitHub 仓库文件树响应超过上限');
    return JSON.parse(text);
  }

  const repoMeta = await fetchApiJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  if (repoMeta?.private === true) {
    throw new Error('仅支持扫描公开的 GitHub 仓库，私有仓库请使用本地 ZIP 离线导入');
  }

  const branch = parsed.ref || String(repoMeta?.default_branch || 'main');
  const rawSpdx = repoMeta?.license?.spdx_id;
  const license = typeof rawSpdx === 'string' && rawSpdx && rawSpdx !== 'NOASSERTION' ? rawSpdx : 'See source repo';

  const treeData = await fetchApiJson(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );
  const treeEntries: Array<{ path?: string; type?: string }> = Array.isArray(treeData?.tree) ? treeData.tree : [];

  const prefix = parsed.subPathPrefix ? `${parsed.subPathPrefix.replace(/\/+$/, '')}/` : '';
  const mdFiles = treeEntries
    .filter((n) => n.type === 'blob' && typeof n.path === 'string' && /\.(md|mdc)$/i.test(n.path))
    .map((n) => n.path!)
    .filter((p) => (!prefix || p.startsWith(prefix)) && !BOILERPLATE_NAMES.has(path.posix.basename(p).toLowerCase()));

  const skillMds = mdFiles.filter((p) => /(^|\/)skill\.md$/i.test(p));
  const pool = skillMds.length > 0 ? skillMds : mdFiles;
  const truncated = Boolean(treeData?.truncated) || pool.length > MAX_REPO_SCAN_SKILLS;
  const chosen = pool.slice(0, MAX_REPO_SCAN_SKILLS);

  const encodedOwner = encodeURIComponent(owner);
  const encodedRepo = encodeURIComponent(repo);
  const encodedBranch = encodePathSegments(branch);

  const skills: DiscoveredRepoSkill[] = chosen.map((filePath) => {
    const base = path.posix.basename(filePath);
    const slugSource =
      base.toLowerCase() === 'skill.md'
        ? path.posix.basename(path.posix.dirname(filePath)) || repo
        : base.replace(/\.(md|mdc)$/i, '');
    const slug =
      slugSource
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64) || 'skill';
    const encodedPath = encodePathSegments(filePath);
    return {
      path: filePath,
      slug,
      rawUrl: `https://raw.githubusercontent.com/${encodedOwner}/${encodedRepo}/${encodedBranch}/${encodedPath}`,
      htmlUrl: `https://github.com/${encodedOwner}/${encodedRepo}/blob/${encodedBranch}/${encodedPath}`,
    };
  });

  return {
    repoFullName: `${owner}/${repo}`,
    branch,
    license,
    totalDiscovered: pool.length,
    truncated,
    skills,
  };
}
