import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { snapshotRuleVersion } from '../knowledge/knowledge-service.js';
import { CURATED_SKILLS_CATALOG, type CuratedSkillEntry } from './catalog-index.js';

const MAX_SKILL_MD_BYTES = 128 * 1024;
const ALLOWED_GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);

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

async function readResponseWithByteLimit(res: Response, maxBytes: number): Promise<string> {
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
          throw new Error('远程 SKILL.md 体积超过 128 KB 上限');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function fetchGithubSkillMarkdown(candidateUrls: string[]): Promise<{ markdown: string; fetchedUrl: string }> {
  const deadline = Date.now() + 10000;
  let lastError = '无法从 GitHub 拉取该技能文件';
  for (const url of candidateUrls) {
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
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(remaining),
        headers: { 'User-Agent': 'persim-pm-skill-installer/1.0' },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        lastError = '源地址发生跨站重定向，已拒绝拉取';
        continue;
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
      const text = await readResponseWithByteLimit(res, MAX_SKILL_MD_BYTES);
      if (!text.trim()) {
        lastError = '远程文件内容为空';
        continue;
      }
      return { markdown: text, fetchedUrl: url };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError);
}

interface ParsedSkillMarkdown {
  slug: string;
  title: string;
  description: string;
  stage: string;
  license: string;
  tags: string[];
  body: string;
}

function normalizeSlug(raw: string, fallbackContent: string): string {
  const cleaned = raw
    .slice(0, 200)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (cleaned) return cleaned;
  const hash = createHash('sha256').update(fallbackContent).digest('hex').slice(0, 12);
  return `skill-${hash}`;
}

export function parseSkillMarkdown(markdown: string, fallbackSlug?: string): ParsedSkillMarkdown {
  const trimmed = markdown.trim();
  const frontmatter: Record<string, string> = {};
  let body = trimmed;

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(trimmed);
  if (fmMatch) {
    const rawFm = fmMatch[1] ?? '';
    body = (fmMatch[2] ?? '').trim();
    for (const line of rawFm.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim().toLowerCase();
      const val = line.slice(colon + 1).trim().replace(/^["']|["']$/g, '');
      if (key) frontmatter[key] = val;
    }
  }

  const h1Match = /^#\s+(.+)$/m.exec(body);
  const nameFromFm = frontmatter.name || frontmatter.slug || '';
  const slug = normalizeSlug(nameFromFm || fallbackSlug || h1Match?.[1] || '', trimmed);
  const title = (frontmatter.title || h1Match?.[1] || nameFromFm || slug).trim().slice(0, 120);
  const description = (frontmatter.description || '').trim().slice(0, 300);
  const stage = (frontmatter.stage || 'general').trim().slice(0, 40);
  const license = (frontmatter.license || 'Unknown').trim().slice(0, 40);
  const tags = (frontmatter.tags || '')
    .replace(/^\[|\]$/g, '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);

  return { slug, title, description, stage, license, tags, body: trimmed };
}

function upsertSkillRuleInTx(
  db: DatabaseSync,
  params: {
    slug: string;
    title: string;
    content: string;
    sourceRepo: string;
    sourceUrl: string;
    license: string;
    triggerStage: string;
    tags: string[];
    author: string;
    reason: string;
    preserveCustomIfInstalled?: boolean;
  }
) {
  const now = nowIso();
  const existingMeta = db
    .prepare('SELECT rule_id FROM skill_metadata WHERE slug = ?')
    .get(params.slug) as { rule_id: string } | undefined;

  let ruleId: string;
  if (existingMeta) {
    ruleId = existingMeta.rule_id;
    const prevRule = db
      .prepare('SELECT id, title, content, category, scope, project_id FROM knowledge_rules WHERE id = ?')
      .get(ruleId) as
      | { id: string; title: string; content: string; category: string; scope: string; project_id: string | null }
      | undefined;
    if (prevRule) {
      if (prevRule.scope !== 'global' || prevRule.project_id !== null) {
        throw new Error('目标规则非全局作用域，拒绝覆盖');
      }
      if (params.preserveCustomIfInstalled) {
        // Only ensure it is enabled without overwriting user-customized content
        db.prepare('UPDATE knowledge_rules SET enabled = 1, updated_at = ? WHERE id = ?').run(now, ruleId);
        return { ruleId, slug: params.slug, title: prevRule.title, updatedAt: now };
      }
      const unchanged = prevRule.title === params.title && prevRule.content === params.content && prevRule.category === 'skill';
      db.prepare("UPDATE knowledge_rules SET title = ?, content = ?, category = 'skill', enabled = 1, updated_at = ? WHERE id = ?").run(
        params.title,
        params.content,
        now,
        ruleId
      );
      if (!unchanged) {
        snapshotRuleVersion(
          db,
          { id: ruleId, title: params.title, content: params.content, category: 'skill' },
          params.reason,
          params.author
        );
      }
    } else {
      db.prepare(
        `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at)
         VALUES (?, NULL, 'global', 'skill', ?, ?, 1, ?)`
      ).run(ruleId, params.title, params.content, now);
    }
  } else {
    ruleId = createId('rule');
    db.prepare(
      `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at)
       VALUES (?, NULL, 'global', 'skill', ?, ?, 1, ?)`
    ).run(ruleId, params.title, params.content, now);
    snapshotRuleVersion(
      db,
      { id: ruleId, title: params.title, content: params.content, category: 'skill' },
      params.reason,
      params.author
    );
  }

  db.prepare(
    `INSERT INTO skill_metadata (rule_id, slug, source_repo, source_url, license, trigger_stage, tags_json, author, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(rule_id) DO UPDATE SET
       slug = excluded.slug,
       source_repo = excluded.source_repo,
       source_url = excluded.source_url,
       license = excluded.license,
       trigger_stage = excluded.trigger_stage,
       tags_json = excluded.tags_json,
       author = excluded.author,
       updated_at = excluded.updated_at`
  ).run(
    ruleId,
    params.slug,
    params.sourceRepo,
    params.sourceUrl,
    params.license,
    params.triggerStage,
    JSON.stringify(params.tags),
    params.author,
    now
  );

  return { ruleId, slug: params.slug, title: params.title, updatedAt: now };
}

function upsertSkillRule(
  db: DatabaseSync,
  params: Parameters<typeof upsertSkillRuleInTx>[1]
) {
  return runTransaction(db, () => upsertSkillRuleInTx(db, params));
}

export async function registerSkillsCatalogRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q?: string; stage?: string } }>('/api/skills/catalog', async (request) => {
    const q = (request.query.q ?? '').trim().toLowerCase();
    const stage = (request.query.stage ?? '').trim().toLowerCase();

    const installedRows = app.db
      .prepare(
        `SELECT m.slug, m.rule_id, r.enabled
         FROM skill_metadata m
         JOIN knowledge_rules r ON r.id = m.rule_id`
      )
      .all() as Array<{ slug: string; rule_id: string; enabled: number }>;
    const installedBySlug = new Map(installedRows.map((r) => [r.slug, { ruleId: r.rule_id, enabled: Boolean(r.enabled) }]));

    const filtered = CURATED_SKILLS_CATALOG.filter((item) => {
      if (stage && stage !== 'all' && item.stage !== stage) return false;
      if (!q) return true;
      const hay = `${item.slug} ${item.title} ${item.summary} ${item.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    const bundledCount = CURATED_SKILLS_CATALOG.filter((i) => i.bundledBody).length;
    return {
      bundledCount,
      catalogCount: CURATED_SKILLS_CATALOG.length,
      items: filtered.map((item) => {
        const inst = installedBySlug.get(item.slug);
        return {
          slug: item.slug,
          name: item.name,
          title: item.title,
          stage: item.stage,
          summary: item.summary,
          license: item.license,
          sourceRepo: item.sourceRepo,
          sourceUrl: item.sourceUrl,
          tags: item.tags,
          bundledBody: item.bundledBody,
          canRemoteInstall: !item.bundledBody && resolveAllowedGithubRawUrls(item.sourceUrl).length > 0,
          installed: Boolean(inst),
          enabled: Boolean(inst?.enabled),
          ruleId: inst?.ruleId ?? null,
        };
      }),
    };
  });

  app.post<{ Params: { slug: string } }>('/api/skills/:slug/install-builtin', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权修改全局技能库' });
    }
    const entry: CuratedSkillEntry | undefined = CURATED_SKILLS_CATALOG.find(
      (i) => i.slug === request.params.slug
    );
    if (!entry) return reply.code(404).send({ error: '未找到对应的技能条目' });
    if (!entry.bundledBody || !entry.body) {
      return reply.code(400).send({ error: '该技能为生态索引条目，请通过 SKILL.md 导入方式安装' });
    }
    const actor = workbenchActor(request);
    const result = upsertSkillRule(app.db, {
      slug: entry.slug,
      title: entry.title,
      content: entry.body,
      sourceRepo: entry.sourceRepo,
      sourceUrl: entry.sourceUrl,
      license: entry.license,
      triggerStage: entry.stage,
      tags: entry.tags,
      author: actor,
      reason: 'install_builtin_skill',
    });
    logAudit(app.db, {
      projectId: null,
      actor,
      action: 'skills.install_builtin',
      entityType: 'knowledge_rule',
      entityId: result.ruleId,
      payload: { slug: entry.slug },
    });
    return { ok: true, ...result };
  });

  app.post('/api/skills/install-all-builtin', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权修改全局技能库' });
    }
    const actor = workbenchActor(request);
    const bundled = CURATED_SKILLS_CATALOG.filter((i) => i.bundledBody && i.body);
    // Single atomic transaction for all bundled skills + batch audit log; preserves customized bodies.
    const installed = runTransaction(app.db, () => {
      const out: Array<{ ruleId: string; slug: string; title: string }> = [];
      for (const entry of bundled) {
        const res = upsertSkillRuleInTx(app.db, {
          slug: entry.slug,
          title: entry.title,
          content: entry.body!,
          sourceRepo: entry.sourceRepo,
          sourceUrl: entry.sourceUrl,
          license: entry.license,
          triggerStage: entry.stage,
          tags: entry.tags,
          author: actor,
          reason: 'install_all_builtin_skills',
          preserveCustomIfInstalled: true,
        });
        out.push({ ruleId: res.ruleId, slug: res.slug, title: res.title });
      }
      logAudit(app.db, {
        projectId: null,
        actor,
        action: 'skills.install_all_builtin',
        entityType: 'knowledge_rule',
        entityId: 'builtin-batch',
        payload: { count: out.length },
      });
      return out;
    });
    return { ok: true, count: installed.length, installed };
  });

  app.post<{ Params: { slug: string } }>('/api/skills/:slug/install-remote', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权修改全局技能库' });
    }
    const entry = CURATED_SKILLS_CATALOG.find((i) => i.slug === request.params.slug);
    if (!entry) return reply.code(404).send({ error: '未找到对应的技能条目' });
    const candidates = resolveAllowedGithubRawUrls(entry.sourceUrl);
    if (candidates.length === 0) {
      return reply.code(400).send({ error: '该条目的来源地址不是受支持的 GitHub 链接，请使用手动 SKILL.md 导入' });
    }
    let fetched: { markdown: string; fetchedUrl: string };
    try {
      fetched = await fetchGithubSkillMarkdown(candidates);
    } catch (err) {
      return reply.code(502).send({
        error: `在线拉取失败（${err instanceof Error ? err.message : '网络错误'}），请点击「导入 SKILL.md」手动粘贴`,
      });
    }
    const parsed = parseSkillMarkdown(fetched.markdown, entry.slug);
    const actor = workbenchActor(request);
    const result = upsertSkillRule(app.db, {
      slug: entry.slug,
      title: entry.title || parsed.title,
      content: parsed.body,
      sourceRepo: entry.sourceRepo,
      sourceUrl: fetched.fetchedUrl,
      license: parsed.license !== 'Unknown' ? parsed.license : entry.license,
      triggerStage: entry.stage,
      tags: entry.tags,
      author: actor,
      reason: 'install_remote_skill',
    });
    logAudit(app.db, {
      projectId: null,
      actor,
      action: 'skills.install_remote',
      entityType: 'knowledge_rule',
      entityId: result.ruleId,
      payload: { slug: entry.slug, fetchedUrl: fetched.fetchedUrl },
    });
    return { ok: true, ...result, fetchedUrl: fetched.fetchedUrl };
  });

  app.post<{ Body: { url?: string; slug?: string; overwrite?: boolean } }>('/api/skills/import-url', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权导入全局技能' });
    }
    const rawUrl = typeof request.body?.url === 'string' ? request.body.url.trim() : '';
    const candidates = resolveAllowedGithubRawUrls(rawUrl);
    if (candidates.length === 0) {
      return reply.code(400).send({ error: '仅支持精确的 https://github.com/.../blob|tree/... 或 https://raw.githubusercontent.com/... 技能文件链接' });
    }
    let fetched: { markdown: string; fetchedUrl: string };
    try {
      fetched = await fetchGithubSkillMarkdown(candidates);
    } catch (err) {
      return reply.code(502).send({ error: `拉取失败：${err instanceof Error ? err.message : '网络错误'}` });
    }
    const rawSlug = typeof request.body?.slug === 'string' ? request.body.slug : undefined;
    const parsed = parseSkillMarkdown(fetched.markdown, rawSlug);
    const existing = app.db
      .prepare('SELECT rule_id FROM skill_metadata WHERE slug = ?')
      .get(parsed.slug) as { rule_id: string } | undefined;
    if (existing && request.body?.overwrite !== true) {
      return reply.code(409).send({ error: `技能「${parsed.slug}」已存在，请先确认覆盖或修改技能标识` });
    }
    const actor = workbenchActor(request);
    const result = upsertSkillRule(app.db, {
      slug: parsed.slug,
      title: parsed.title,
      content: parsed.body,
      sourceRepo: 'github-url',
      sourceUrl: fetched.fetchedUrl,
      license: parsed.license,
      triggerStage: parsed.stage,
      tags: parsed.tags,
      author: actor,
      reason: 'import_skill_url',
    });
    logAudit(app.db, {
      projectId: null,
      actor,
      action: 'skills.import_url',
      entityType: 'knowledge_rule',
      entityId: result.ruleId,
      payload: { slug: parsed.slug, fetchedUrl: fetched.fetchedUrl },
    });
    return reply.code(201).send({ ok: true, ...result, fetchedUrl: fetched.fetchedUrl });
  });

  app.post<{ Body: { markdown?: string; slug?: string; sourceUrl?: string } }>(
    '/api/skills/import-markdown',
    async (request, reply) => {
      if (request.workbenchProjectScope) {
        return reply.code(403).send({ error: '项目受限账号无权导入全局技能' });
      }
      const markdown = typeof request.body?.markdown === 'string' ? request.body.markdown : '';
      if (!markdown.trim()) return reply.code(400).send({ error: '请提供 SKILL.md 正文内容' });
      if (Buffer.byteLength(markdown, 'utf8') > MAX_SKILL_MD_BYTES) {
        return reply.code(400).send({ error: 'SKILL.md 内容不能超过 128 KB' });
      }
      const rawSlug = typeof request.body?.slug === 'string' ? request.body.slug : undefined;
      const parsed = parseSkillMarkdown(markdown, rawSlug);
      const actor = workbenchActor(request);
      const result = upsertSkillRule(app.db, {
        slug: parsed.slug,
        title: parsed.title,
        content: parsed.body,
        sourceRepo: 'imported-markdown',
        sourceUrl: String(request.body?.sourceUrl ?? '').trim().slice(0, 300),
        license: parsed.license,
        triggerStage: parsed.stage,
        tags: parsed.tags,
        author: actor,
        reason: 'import_skill_markdown',
      });
      logAudit(app.db, {
        projectId: null,
        actor,
        action: 'skills.import_markdown',
        entityType: 'knowledge_rule',
        entityId: result.ruleId,
        payload: { slug: parsed.slug, title: parsed.title },
      });
      return reply.code(201).send({ ok: true, ...result, parsed: { stage: parsed.stage, license: parsed.license, tags: parsed.tags } });
    }
  );
}
