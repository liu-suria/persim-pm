import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { readSystemProxyConfig } from '../../utils/outbound.js';
import { runTransaction } from '../../db/connection.js';
import { snapshotRuleVersion } from '../knowledge/knowledge-service.js';
import { CURATED_SKILLS_CATALOG, type CuratedSkillEntry } from './catalog-index.js';
import {
  GithubRateLimitError,
  MAX_REPO_SCAN_SKILLS,
  MAX_SKILL_MD_BYTES,
  fetchGithubSkillMarkdown,
  resolveAllowedGithubRawUrls,
  runWithGlobalGithubConcurrency,
  scanGithubRepoSkills,
} from './github-importer.js';
import { MAX_ZIP_UPLOAD_BYTES, extractSkillFilesFromZip } from './zip-importer.js';

export { resolveAllowedGithubRawUrls };

const MAX_ZIP_BASE64_LENGTH = Math.ceil((MAX_ZIP_UPLOAD_BYTES * 4) / 3) + 4;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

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

function extractOwnerRepoFromRawUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length >= 2) return `${segs[0]}/${segs[1]}`;
  } catch {
    // ignore
  }
  return 'github-repo';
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

function activeGithubProxyUrl(db: DatabaseSync): string | undefined {
  const cfg = readSystemProxyConfig(db);
  return cfg.proxyForGithub && cfg.proxyUrl ? cfg.proxyUrl : undefined;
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
    const remoteInstallableCount = CURATED_SKILLS_CATALOG.filter(
      (i) => !i.bundledBody && resolveAllowedGithubRawUrls(i.sourceUrl).length > 0
    ).length;

    return {
      bundledCount,
      remoteInstallableCount,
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
      return reply.code(400).send({ error: '该技能为生态索引条目，请通过远程拉取或 SKILL.md 导入方式安装' });
    }
    const actor = workbenchActor(request);
    const result = runTransaction(app.db, () => {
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
        reason: 'install_builtin_skill',
      });
      logAudit(app.db, {
        projectId: null,
        actor,
        action: 'skills.install_builtin',
        entityType: 'knowledge_rule',
        entityId: res.ruleId,
        payload: { slug: entry.slug },
      });
      return res;
    });
    return { ok: true, ...result };
  });

  app.post('/api/skills/install-all-builtin', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权修改全局技能库' });
    }
    const actor = workbenchActor(request);
    const bundled = CURATED_SKILLS_CATALOG.filter((i) => i.bundledBody && i.body);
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
        payload: { count: out.length, ruleIds: out.map((x) => x.ruleId) },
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
      return reply.code(400).send({ error: '该条目的来源地址不是受支持的精确 GitHub 技能路径，请使用整库扫描或离线 ZIP 导入' });
    }
    let fetched: { markdown: string; fetchedUrl: string };
    try {
      fetched = await fetchGithubSkillMarkdown(candidates, undefined, activeGithubProxyUrl(app.db));
    } catch (err) {
      return reply.code(502).send({
        error: `在线拉取失败（${err instanceof Error ? err.message : '网络错误'}），可改用离线 ZIP 批量导入`,
      });
    }
    const parsed = parseSkillMarkdown(fetched.markdown, entry.slug);
    const actor = workbenchActor(request);
    const result = runTransaction(app.db, () => {
      const res = upsertSkillRuleInTx(app.db, {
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
        entityId: res.ruleId,
        payload: { slug: entry.slug, fetchedUrl: fetched.fetchedUrl },
      });
      return res;
    });
    return { ok: true, ...result, fetchedUrl: fetched.fetchedUrl };
  });

  app.post<{ Body: { slugs?: string[]; installAllRemote?: boolean; preserveExisting?: boolean } }>(
    '/api/skills/batch-install-remote',
    async (request, reply) => {
      if (request.workbenchProjectScope) {
        return reply.code(403).send({ error: '项目受限账号无权修改全局技能库' });
      }
      const preserveExisting = request.body?.preserveExisting !== false;
      const installAllRemote = request.body?.installAllRemote === true;
      const requestedSlugs = Array.isArray(request.body?.slugs)
        ? [...new Set(request.body.slugs.map((s) => String(s).trim()).filter(Boolean))]
        : [];

      const targets: CuratedSkillEntry[] = installAllRemote
        ? CURATED_SKILLS_CATALOG.filter((item) => item.bundledBody || resolveAllowedGithubRawUrls(item.sourceUrl).length > 0)
        : requestedSlugs
            .map((slug) => CURATED_SKILLS_CATALOG.find((i) => i.slug === slug))
            .filter((i): i is CuratedSkillEntry => Boolean(i));

      if (targets.length === 0) {
        return reply.code(400).send({ error: '未选中任何可安装的技能条目' });
      }
      if (targets.length > 250) {
        return reply.code(400).send({ error: '单次批量安装最多支持 250 套技能' });
      }

      const installedRows = app.db.prepare('SELECT slug FROM skill_metadata').all() as Array<{ slug: string }>;
      const installedSet = new Set(installedRows.map((r) => r.slug));

      const skipped: Array<{ slug: string; title: string; reason: string }> = [];
      const failed: Array<{ slug: string; title: string; error: string }> = [];
      const toFetch: CuratedSkillEntry[] = [];
      const bundledToInstall: CuratedSkillEntry[] = [];

      for (const entry of targets) {
        if (preserveExisting && installedSet.has(entry.slug)) {
          skipped.push({ slug: entry.slug, title: entry.title, reason: '已安装（保留当前配置）' });
          continue;
        }
        if (entry.bundledBody && entry.body) {
          bundledToInstall.push(entry);
          continue;
        }
        const candidates = resolveAllowedGithubRawUrls(entry.sourceUrl);
        if (candidates.length === 0) {
          failed.push({ slug: entry.slug, title: entry.title, error: '源地址缺少精确文件路径' });
          continue;
        }
        toFetch.push(entry);
      }

      const reqAbort = new AbortController();
      let clientDisconnected = false;
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          clientDisconnected = true;
          reqAbort.abort();
        }
      };
      reply.raw.once('close', onClose);

      const githubProxy = activeGithubProxyUrl(app.db);
      let batchExec: Awaited<ReturnType<typeof runWithGlobalGithubConcurrency<
        (typeof toFetch)[number],
        | { ok: true; entry: (typeof toFetch)[number]; fetched: Awaited<ReturnType<typeof fetchGithubSkillMarkdown>>; parsed: ReturnType<typeof parseSkillMarkdown> }
        | { ok: false; entry: (typeof toFetch)[number]; error: string }
      >>>;
      try {
        batchExec = await runWithGlobalGithubConcurrency(toFetch, 45000, reqAbort.signal, async (entry, signal) => {
          try {
            const candidates = resolveAllowedGithubRawUrls(entry.sourceUrl);
            const fetched = await fetchGithubSkillMarkdown(candidates, signal, githubProxy);
            const parsed = parseSkillMarkdown(fetched.markdown, entry.slug);
            return { ok: true as const, entry, fetched, parsed };
          } catch (err) {
            if (err instanceof GithubRateLimitError) {
              reqAbort.abort();
            }
            return {
              ok: false as const,
              entry,
              error: err instanceof Error ? err.message : '拉取失败',
            };
          }
        });
      } finally {
        reply.raw.off('close', onClose);
      }

      if (clientDisconnected || reply.raw.destroyed) {
        return reply.code(499).send({ error: '客户端已断开连接，批量安装已中止' });
      }

      const actor = workbenchActor(request);
      const installed: Array<{ ruleId: string; slug: string; title: string }> = [];

      runTransaction(app.db, () => {
        for (const entry of bundledToInstall) {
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
            reason: 'batch_install_builtin',
            preserveCustomIfInstalled: preserveExisting,
          });
          installed.push({ ruleId: res.ruleId, slug: res.slug, title: res.title });
        }

        for (let i = 0; i < toFetch.length; i++) {
          const entry = toFetch[i]!;
          const item = batchExec.results[i];
          if (!item) {
            failed.push({ slug: entry.slug, title: entry.title, error: batchExec.abortedReason || '批量任务已中止' });
            continue;
          }
          if (!item.ok) {
            failed.push({ slug: entry.slug, title: entry.title, error: item.error });
            continue;
          }
          const res = upsertSkillRuleInTx(app.db, {
            slug: item.entry.slug,
            title: item.entry.title || item.parsed.title,
            content: item.parsed.body,
            sourceRepo: item.entry.sourceRepo,
            sourceUrl: item.fetched.fetchedUrl,
            license: item.parsed.license !== 'Unknown' ? item.parsed.license : item.entry.license,
            triggerStage: item.entry.stage,
            tags: item.entry.tags,
            author: actor,
            reason: 'batch_install_remote',
            preserveCustomIfInstalled: preserveExisting,
          });
          installed.push({ ruleId: res.ruleId, slug: res.slug, title: res.title });
        }

        logAudit(app.db, {
          projectId: null,
          actor,
          action: 'skills.batch_install_remote',
          entityType: 'knowledge_rule',
          entityId: 'remote-batch',
          payload: {
            requested: targets.length,
            installedCount: installed.length,
            skippedCount: skipped.length,
            failedCount: failed.length,
            ruleIds: installed.map((x) => x.ruleId),
          },
        });
      });

      return {
        ok: true,
        installedCount: installed.length,
        skippedCount: skipped.length,
        failedCount: failed.length,
        installed,
        skipped,
        failed,
      };
    }
  );

  app.post<{ Body: { url?: string } }>('/api/skills/scan-repo', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权导入全局技能' });
    }
    const url = typeof request.body?.url === 'string' ? request.body.url.trim() : '';
    if (!url) return reply.code(400).send({ error: '请输入 GitHub 仓库地址' });
    let scanResult: Awaited<ReturnType<typeof scanGithubRepoSkills>>;
    try {
      scanResult = await scanGithubRepoSkills(url, activeGithubProxyUrl(app.db));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '扫描仓库失败';
      const status = msg.includes('仅支持') ? 400 : 502;
      return reply.code(status).send({ error: msg });
    }
    const installedRows = app.db.prepare('SELECT slug FROM skill_metadata').all() as Array<{ slug: string }>;
    const installedSet = new Set(installedRows.map((r) => r.slug));

    return {
      ok: true,
      repoFullName: scanResult.repoFullName,
      branch: scanResult.branch,
      license: scanResult.license,
      totalDiscovered: scanResult.totalDiscovered,
      truncated: scanResult.truncated,
      skills: scanResult.skills.map((s) => ({
        ...s,
        alreadyInstalled: installedSet.has(s.slug),
      })),
    };
  });

  app.post<{
    Body: {
      license?: string;
      overwrite?: boolean;
      items?: Array<{ rawUrl?: string; slug?: string }>;
    };
  }>('/api/skills/import-repo-batch', async (request, reply) => {
    if (request.workbenchProjectScope) {
      return reply.code(403).send({ error: '项目受限账号无权导入全局技能' });
    }
    const rawItems = Array.isArray(request.body?.items) ? request.body.items : [];
    if (rawItems.length === 0) {
      return reply.code(400).send({ error: '请至少选择一个要导入的技能文件' });
    }
    if (rawItems.length > MAX_REPO_SCAN_SKILLS) {
      return reply.code(400).send({ error: `单次整库导入最多支持 ${MAX_REPO_SCAN_SKILLS} 套技能` });
    }

    const overwrite = request.body?.overwrite === true;
    const defaultLicense = String(request.body?.license || 'See source repo').trim().slice(0, 40);

    const validated = rawItems.map((item) => {
      const url = typeof item?.rawUrl === 'string' ? item.rawUrl.trim() : '';
      const candidates = resolveAllowedGithubRawUrls(url);
      return {
        rawUrl: url,
        fallbackSlug: typeof item?.slug === 'string' ? item.slug.trim() : undefined,
        candidates,
      };
    });

    const invalid = validated.find((v) => v.candidates.length === 0);
    if (invalid) {
      return reply.code(400).send({ error: '包含不受支持的非 GitHub 文件链接，已拒绝批量导入' });
    }

    const reqAbort = new AbortController();
    let clientDisconnected = false;
    const onClose = () => {
      if (!reply.raw.writableEnded) {
        clientDisconnected = true;
        reqAbort.abort();
      }
    };
    reply.raw.once('close', onClose);

    const githubProxy = activeGithubProxyUrl(app.db);
    let batchExec: Awaited<ReturnType<typeof runWithGlobalGithubConcurrency<
      (typeof validated)[number],
      | { ok: true; res: Awaited<ReturnType<typeof fetchGithubSkillMarkdown>>; parsed: ReturnType<typeof parseSkillMarkdown> }
      | { ok: false; slug: string; error: string }
    >>>;
    try {
      batchExec = await runWithGlobalGithubConcurrency(validated, 45000, reqAbort.signal, async (item, signal) => {
        try {
          const res = await fetchGithubSkillMarkdown(item.candidates, signal, githubProxy);
          const parsed = parseSkillMarkdown(res.markdown, item.fallbackSlug);
          return { ok: true as const, res, parsed };
        } catch (err) {
          if (err instanceof GithubRateLimitError) {
            reqAbort.abort();
          }
          return {
            ok: false as const,
            slug: item.fallbackSlug || item.rawUrl,
            error: err instanceof Error ? err.message : '拉取失败',
          };
        }
      });
    } finally {
      reply.raw.off('close', onClose);
    }

    if (clientDisconnected || reply.raw.destroyed) {
      return reply.code(499).send({ error: '客户端已断开连接，批量导入已中止' });
    }

    const actor = workbenchActor(request);
    const installed: Array<{ ruleId: string; slug: string; title: string }> = [];
    const skipped: Array<{ slug: string; title: string; reason: string }> = [];
    const failed: Array<{ slug: string; error: string }> = [];

    runTransaction(app.db, () => {
      const installedRows = app.db.prepare('SELECT slug FROM skill_metadata').all() as Array<{ slug: string }>;
      const installedSet = new Set(installedRows.map((r) => r.slug));

      for (let i = 0; i < validated.length; i++) {
        const reqItem = validated[i]!;
        const item = batchExec.results[i];
        if (!item) {
          failed.push({ slug: reqItem.fallbackSlug || reqItem.rawUrl, error: batchExec.abortedReason || '批量任务已中止' });
          continue;
        }
        if (!item.ok) {
          failed.push({ slug: item.slug, error: item.error });
          continue;
        }
        if (!overwrite && installedSet.has(item.parsed.slug)) {
          skipped.push({ slug: item.parsed.slug, title: item.parsed.title, reason: '已存在（未勾选覆盖）' });
          continue;
        }
        // Derive provenance from the actual fetched URL rather than trusting client-supplied repoFullName
        const actualRepo = extractOwnerRepoFromRawUrl(item.res.fetchedUrl);
        const upserted = upsertSkillRuleInTx(app.db, {
          slug: item.parsed.slug,
          title: item.parsed.title,
          content: item.parsed.body,
          sourceRepo: actualRepo,
          sourceUrl: item.res.fetchedUrl,
          license: item.parsed.license !== 'Unknown' ? item.parsed.license : defaultLicense,
          triggerStage: item.parsed.stage,
          tags: item.parsed.tags,
          author: actor,
          reason: 'import_repo_batch',
        });
        installedSet.add(upserted.slug);
        installed.push({ ruleId: upserted.ruleId, slug: upserted.slug, title: upserted.title });
      }

      logAudit(app.db, {
        projectId: null,
        actor,
        action: 'skills.import_repo_batch',
        entityType: 'knowledge_rule',
        entityId: 'repo-batch',
        payload: {
          installedCount: installed.length,
          skippedCount: skipped.length,
          failedCount: failed.length,
          ruleIds: installed.map((x) => x.ruleId),
        },
      });
    });

    return {
      ok: true,
      installedCount: installed.length,
      skippedCount: skipped.length,
      failedCount: failed.length,
      installed,
      skipped,
      failed,
    };
  });

  app.post<{ Body: { filename?: string; zipBase64?: string; overwrite?: boolean } }>(
    '/api/skills/import-zip',
    { bodyLimit: 16 * 1024 * 1024 },
    async (request, reply) => {
      if (request.workbenchProjectScope) {
        return reply.code(403).send({ error: '项目受限账号无权导入全局技能' });
      }
      const rawBase64 = typeof request.body?.zipBase64 === 'string' ? request.body.zipBase64.trim() : '';
      if (!rawBase64) {
        return reply.code(400).send({ error: '请上传有效的 ZIP 压缩包' });
      }
      const cleanedBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      if (
        cleanedBase64.length === 0 ||
        cleanedBase64.length > MAX_ZIP_BASE64_LENGTH ||
        cleanedBase64.length % 4 !== 0 ||
        !STRICT_BASE64_RE.test(cleanedBase64)
      ) {
        return reply.code(400).send({ error: 'ZIP Base64 格式无效或体积超过 10 MB 上限' });
      }

      const zipBuffer = Buffer.from(cleanedBase64, 'base64');
      if (zipBuffer.length === 0 || zipBuffer.length > MAX_ZIP_UPLOAD_BYTES) {
        return reply.code(400).send({ error: 'ZIP 文件内容为空或超过 10 MB 上限' });
      }

      let extracted: Awaited<ReturnType<typeof extractSkillFilesFromZip>>;
      try {
        extracted = await extractSkillFilesFromZip(zipBuffer);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '解析 ZIP 失败' });
      }

      if (extracted.files.length === 0) {
        return reply.code(400).send({ error: 'ZIP 中未发现可导入的 SKILL.md 或 Markdown 技能文件' });
      }

      const overwrite = request.body?.overwrite === true;
      const filename = String(request.body?.filename || 'skills-bundle.zip').trim().slice(0, 120);
      const actor = workbenchActor(request);

      const installed: Array<{ ruleId: string; slug: string; title: string }> = [];
      const skipped: Array<{ slug: string; title: string; reason: string }> = extracted.skippedEntries.map((s) => ({
        slug: s.path,
        title: s.path,
        reason: s.reason,
      }));
      const failed: Array<{ path: string; error: string }> = [];

      runTransaction(app.db, () => {
        const installedRows = app.db.prepare('SELECT slug FROM skill_metadata').all() as Array<{ slug: string }>;
        const installedSet = new Set(installedRows.map((r) => r.slug));

        for (const file of extracted.files) {
          app.db.exec('SAVEPOINT zip_skill_item');
          try {
            const parsed = parseSkillMarkdown(file.markdown, file.fallbackSlug);
            if (!overwrite && installedSet.has(parsed.slug)) {
              app.db.exec('RELEASE SAVEPOINT zip_skill_item');
              skipped.push({ slug: parsed.slug, title: parsed.title, reason: '已存在（未勾选覆盖）' });
              continue;
            }
            // Record true ZIP provenance and preserve imported title/license without catalog spoofing
            const upserted = upsertSkillRuleInTx(app.db, {
              slug: parsed.slug,
              title: parsed.title,
              content: parsed.body,
              sourceRepo: `zip:${filename}`,
              sourceUrl: `zip://${filename}/${file.entryPath}`,
              license: parsed.license || 'Unknown',
              triggerStage: parsed.stage || 'general',
              tags: parsed.tags,
              author: actor,
              reason: 'import_skill_zip',
            });
            app.db.exec('RELEASE SAVEPOINT zip_skill_item');
            installedSet.add(upserted.slug);
            installed.push({ ruleId: upserted.ruleId, slug: upserted.slug, title: upserted.title });
          } catch (err) {
            app.db.exec('ROLLBACK TO SAVEPOINT zip_skill_item');
            app.db.exec('RELEASE SAVEPOINT zip_skill_item');
            failed.push({ path: file.entryPath, error: err instanceof Error ? err.message : '导入失败' });
          }
        }

        logAudit(app.db, {
          projectId: null,
          actor,
          action: 'skills.import_zip',
          entityType: 'knowledge_rule',
          entityId: 'zip-batch',
          payload: {
            filename,
            totalFound: extracted.files.length,
            installedCount: installed.length,
            skippedCount: skipped.length,
            failedCount: failed.length,
            ruleIds: installed.map((x) => x.ruleId),
          },
        });
      });

      return reply.code(201).send({
        ok: true,
        totalFound: extracted.files.length,
        installedCount: installed.length,
        skippedCount: skipped.length,
        failedCount: failed.length,
        installed,
        skipped,
        failed,
      });
    }
  );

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
      fetched = await fetchGithubSkillMarkdown(candidates, undefined, activeGithubProxyUrl(app.db));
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
    const result = runTransaction(app.db, () => {
      const res = upsertSkillRuleInTx(app.db, {
        slug: parsed.slug,
        title: parsed.title,
        content: parsed.body,
        sourceRepo: extractOwnerRepoFromRawUrl(fetched.fetchedUrl),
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
        entityId: res.ruleId,
        payload: { slug: parsed.slug, fetchedUrl: fetched.fetchedUrl },
      });
      return res;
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
      const result = runTransaction(app.db, () => {
        const res = upsertSkillRuleInTx(app.db, {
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
          entityId: res.ruleId,
          payload: { slug: parsed.slug, title: parsed.title },
        });
        return res;
      });
      return reply.code(201).send({ ok: true, ...result, parsed: { stage: parsed.stage, license: parsed.license, tags: parsed.tags } });
    }
  );
}
