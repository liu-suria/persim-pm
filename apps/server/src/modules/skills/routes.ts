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

function upsertSkillRule(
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
  }
) {
  return runTransaction(db, () => {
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
  });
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
