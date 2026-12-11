import type { DatabaseSync } from 'node:sqlite';
import { errorText } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { CommandError, refuse } from '../../utils/command.js';
import { createId, nowIso, slugify } from '../../utils/ids.js';
import { parseJsonOr } from '../../utils/json.js';
import { outbound } from '../../utils/outbound.js';
import { clampInt, PROJECT_NOT_FOUND, resolveActiveProject } from '../../utils/primitives.js';
import {
  activeGithubProxyUrl,
  buildGithubRawUrl,
  cleanStringArray,
  cleanText,
  DEFAULT_SOURCE_ID,
  mapReferenceListItem,
  mapSkillRow,
  mapSourceRow,
  MAX_DETAIL_BYTES,
  MAX_INDEX_BYTES,
  SAFE_BRANCH_RE,
  SAFE_REPO_SEGMENT_RE,
  validateOptionalHttpUrl,
  validateSafeRelativePath,
  type CuratedDesignSkill,
  type DesignReferenceCategoryCount,
  type DesignReferenceDetail,
  type DesignReferenceListItem,
  type DesignReferenceSource,
  type ReferenceRow,
  type SkillRow,
  type SourceRow
} from './helpers.js';

export function ensureDefaultDesignReferenceSource(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM design_reference_sources').get() as { cnt: number };
  if (Number(row?.cnt ?? 0) > 0) return;
  const now = nowIso();
  db.prepare(
    `INSERT OR IGNORE INTO design_reference_sources (
       id, name, repo_owner, repo_name, branch, index_path, skills_path,
       enabled, item_count, skill_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`
  ).run(
    DEFAULT_SOURCE_ID,
    'Awesome Design for Agents (SpaceDesign)',
    'SpaceZephyr',
    'awesome-design-for-agents',
    'main',
    'data/index.json',
    'data/skills.json',
    now,
    now
  );
}

export function listDesignReferenceSources(db: DatabaseSync): DesignReferenceSource[] {
  ensureDefaultDesignReferenceSource(db);
  const rows = db
    .prepare('SELECT * FROM design_reference_sources ORDER BY created_at ASC, id ASC')
    .all() as unknown as SourceRow[];
  return rows.map(mapSourceRow);
}

export function createDesignReferenceSource(
  db: DatabaseSync,
  input: {
    name?: unknown;
    repoOwner?: unknown;
    repoName?: unknown;
    branch?: unknown;
    indexPath?: unknown;
    skillsPath?: unknown;
  }
): DesignReferenceSource {
  const repoOwner = cleanText(input.repoOwner, 100);
  const repoName = cleanText(input.repoName, 100);
  const branch = cleanText(input.branch, 100) || 'main';
  if (!SAFE_REPO_SEGMENT_RE.test(repoOwner)) {
    refuse('仓库所有者格式无效，仅支持字母、数字、点、下划线和短横线', 400);
  }
  if (!SAFE_REPO_SEGMENT_RE.test(repoName)) {
    refuse('仓库名称格式无效，仅支持字母、数字、点、下划线和短横线', 400);
  }
  if (!SAFE_BRANCH_RE.test(branch) || branch.includes('..') || branch.startsWith('/') || branch.endsWith('/')) {
    refuse('分支名称格式无效', 400);
  }

  const indexPath = validateSafeRelativePath(
    typeof input.indexPath === 'string' && input.indexPath.trim() ? input.indexPath : 'data/index.json',
    '索引文件路径'
  );
  const skillsPath = validateSafeRelativePath(
    typeof input.skillsPath === 'string' ? input.skillsPath : 'data/skills.json',
    '技能目录文件路径',
    true
  );
  const name = cleanText(input.name, 120) || `${repoOwner}/${repoName}`;

  const existing = db
    .prepare('SELECT id FROM design_reference_sources WHERE repo_owner = ? AND repo_name = ? AND branch = ?')
    .get(repoOwner, repoName, branch) as { id: string } | undefined;
  if (existing) refuse('该仓库分支数据源已存在', 409);

  const id = createId('dsrc');
  const now = nowIso();
  db.prepare(
    `INSERT INTO design_reference_sources (
       id, name, repo_owner, repo_name, branch, index_path, skills_path,
       enabled, item_count, skill_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`
  ).run(id, name, repoOwner, repoName, branch, indexPath, skillsPath, now, now);

  const created = db.prepare('SELECT * FROM design_reference_sources WHERE id = ?').get(id) as unknown as SourceRow;
  return mapSourceRow(created);
}

export function deleteDesignReferenceSource(db: DatabaseSync, id: string): { deleted: true; id: string } {
  const row = db.prepare('SELECT id FROM design_reference_sources WHERE id = ?').get(id) as { id: string } | undefined;
  if (!row) refuse('设计参考数据源不存在', 404);
  db.prepare('DELETE FROM design_reference_sources WHERE id = ?').run(id);
  return { deleted: true, id };
}

interface RawReferenceEntry {
  id?: unknown;
  title?: unknown;
  category?: unknown;
  categoryZh?: unknown;
  categorySlug?: unknown;
  creator?: unknown;
  sourceUrl?: unknown;
  cardUrl?: unknown;
  poster?: unknown;
  video?: unknown;
  file?: unknown;
  tags?: unknown;
  tagsZh?: unknown;
  summary?: unknown;
}

interface RawSkillEntry {
  id?: unknown;
  name?: unknown;
  category?: unknown;
  categoryZh?: unknown;
  author?: unknown;
  repo?: unknown;
  url?: unknown;
  summary?: unknown;
}

export async function syncDesignReferenceSource(
  db: DatabaseSync,
  sourceId: string
): Promise<{ source: DesignReferenceSource; syncedReferences: number; syncedSkills: number }> {
  ensureDefaultDesignReferenceSource(db);
  const source = db.prepare('SELECT * FROM design_reference_sources WHERE id = ?').get(sourceId) as unknown as
    | SourceRow
    | undefined;
  if (!source) refuse('设计参考数据源不存在', 404);

  const proxyUrl = activeGithubProxyUrl(db);
  const indexUrl = buildGithubRawUrl(source.repo_owner, source.repo_name, source.branch, source.index_path);

  try {
    const indexRes = await outbound.fetch(
      indexUrl,
      { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) },
      { httpsOnly: true, maxResponseBytes: MAX_INDEX_BYTES, proxyUrl }
    );
    if (!indexRes.ok) throw new CommandError(`拉取参考索引失败（HTTP ${indexRes.status}）`, 502);
    const indexParsed = parseJsonOr<{ items?: unknown } | null>(await indexRes.text(), null);
    if (!indexParsed || typeof indexParsed !== 'object' || !Array.isArray(indexParsed.items)) {
      throw new CommandError('参考索引 JSON 格式无效，缺少 items 数组', 502);
    }

    const normalizedRefs = (indexParsed.items as RawReferenceEntry[])
      .map((item) => {
        const externalId = cleanText(item?.id, 120);
        const title = cleanText(item?.title, 200);
        if (!externalId || !title) return null;
        const category = cleanText(item?.category, 80);
        const categoryZh = cleanText(item?.categoryZh, 80);
        const categorySlug = cleanText(item?.categorySlug, 80) || slugify(category || categoryZh || 'general', 'cat');
        return {
          externalId,
          title,
          category,
          categoryZh,
          categorySlug,
          creator: cleanText(item?.creator, 120),
          sourceUrl: cleanText(item?.sourceUrl, 1000),
          cardUrl: cleanText(item?.cardUrl, 1000),
          posterUrl: cleanText(item?.poster, 1000),
          videoUrl: cleanText(item?.video, 1000),
          filePath: cleanText(item?.file, 300).replace(/^\/+/, ''),
          tags: cleanStringArray(item?.tags),
          tagsZh: cleanStringArray(item?.tagsZh),
          summary: cleanText(item?.summary, 1000)
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    let normalizedSkills: Array<{
      externalId: string;
      name: string;
      category: string;
      categoryZh: string;
      author: string;
      repo: string;
      url: string;
      summary: string;
    }> = [];
    let skillsFetched = false;

    if (source.skills_path && source.skills_path.trim()) {
      const skillsUrl = buildGithubRawUrl(source.repo_owner, source.repo_name, source.branch, source.skills_path);
      try {
        const skillsRes = await outbound.fetch(
          skillsUrl,
          { method: 'GET', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) },
          { httpsOnly: true, maxResponseBytes: MAX_INDEX_BYTES, proxyUrl }
        );
        if (skillsRes.ok) {
          const skillsParsed = parseJsonOr<{ items?: unknown } | null>(await skillsRes.text(), null);
          if (skillsParsed && typeof skillsParsed === 'object' && Array.isArray(skillsParsed.items)) {
            skillsFetched = true;
            normalizedSkills = (skillsParsed.items as RawSkillEntry[])
              .map((s) => {
                const externalId = cleanText(s?.id, 120);
                const name = cleanText(s?.name, 160);
                if (!externalId || !name) return null;
                return {
                  externalId,
                  name,
                  category: cleanText(s?.category, 80),
                  categoryZh: cleanText(s?.categoryZh, 80),
                  author: cleanText(s?.author, 120),
                  repo: cleanText(s?.repo, 200),
                  url: cleanText(s?.url, 1000),
                  summary: cleanText(s?.summary, 1000)
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);
          }
        } else if (skillsRes.status === 404) {
          skillsFetched = true;
        }
      } catch {
        // Best-effort skills fetch
      }
    }

    const now = nowIso();
    const updatedSource = runTransaction(db, () => {
      const existingRows = db
        .prepare('SELECT id, external_id FROM design_references WHERE source_id = ?')
        .all(sourceId) as Array<{ id: string; external_id: string }>;
      const existingByExt = new Map(existingRows.map((r) => [r.external_id, r.id]));
      const seenExtIds = new Set<string>();

      const insertRef = db.prepare(
        `INSERT INTO design_references (
           id, source_id, external_id, title, category, category_zh, category_slug,
           creator, source_url, card_url, poster_url, video_url, file_path,
           tags_json, tags_zh_json, summary, detail_markdown, detail_fetched_at, is_custom, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, 0, ?)`
      );
      const updateRef = db.prepare(
        `UPDATE design_references
           SET title = ?, category = ?, category_zh = ?, category_slug = ?,
               creator = ?, source_url = ?, card_url = ?, poster_url = ?, video_url = ?,
               file_path = ?, tags_json = ?, tags_zh_json = ?, summary = ?, updated_at = ?
         WHERE id = ?`
      );

      for (const item of normalizedRefs) {
        if (seenExtIds.has(item.externalId)) continue;
        seenExtIds.add(item.externalId);
        const prevId = existingByExt.get(item.externalId);
        if (prevId) {
          updateRef.run(
            item.title, item.category, item.categoryZh, item.categorySlug,
            item.creator, item.sourceUrl, item.cardUrl, item.posterUrl, item.videoUrl,
            item.filePath, JSON.stringify(item.tags), JSON.stringify(item.tagsZh),
            item.summary, now, prevId
          );
        } else {
          insertRef.run(
            createId('dref'), sourceId, item.externalId, item.title, item.category, item.categoryZh,
            item.categorySlug, item.creator, item.sourceUrl, item.cardUrl, item.posterUrl,
            item.videoUrl, item.filePath, JSON.stringify(item.tags), JSON.stringify(item.tagsZh),
            item.summary, now
          );
        }
      }

      for (const prev of existingRows) {
        if (!seenExtIds.has(prev.external_id)) {
          db.prepare('DELETE FROM design_references WHERE id = ? AND is_custom = 0').run(prev.id);
        }
      }

      let finalSkillCount = Number(source.skill_count ?? 0);
      if (skillsFetched) {
        db.prepare('DELETE FROM design_curated_skills WHERE source_id = ?').run(sourceId);
        const insertSkill = db.prepare(
          `INSERT INTO design_curated_skills (
             id, source_id, external_id, name, category, category_zh, author, repo, url, summary, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const seenSkillExt = new Set<string>();
        for (const sk of normalizedSkills) {
          if (seenSkillExt.has(sk.externalId)) continue;
          seenSkillExt.add(sk.externalId);
          insertSkill.run(
            createId('dsk'), sourceId, sk.externalId, sk.name, sk.category, sk.categoryZh,
            sk.author, sk.repo, sk.url, sk.summary, now
          );
        }
        finalSkillCount = seenSkillExt.size;
      }

      db.prepare(
        `UPDATE design_reference_sources
           SET item_count = ?, skill_count = ?, last_synced_at = ?, last_error = NULL, updated_at = ?
         WHERE id = ?`
      ).run(seenExtIds.size, finalSkillCount, now, now, sourceId);

      return db.prepare('SELECT * FROM design_reference_sources WHERE id = ?').get(sourceId) as unknown as SourceRow;
    });

    return {
      source: mapSourceRow(updatedSource),
      syncedReferences: updatedSource.item_count,
      syncedSkills: updatedSource.skill_count
    };
  } catch (err) {
    const msg = errorText(err, '同步设计参考源失败');
    db.prepare('UPDATE design_reference_sources SET last_error = ?, updated_at = ? WHERE id = ?').run(
      msg.slice(0, 500), nowIso(), sourceId
    );
    if (err instanceof CommandError) throw err;
    throw new CommandError(`同步设计参考源失败：${msg}`, 502);
  }
}

export function searchDesignReferences(
  db: DatabaseSync,
  options: {
    query?: string;
    category?: string;
    sourceId?: string;
    projectId?: string;
    pinnedOnly?: boolean;
    limit?: number;
    offset?: number;
  } = {}
): {
  items: DesignReferenceListItem[];
  total: number;
  categories: DesignReferenceCategoryCount[];
} {
  ensureDefaultDesignReferenceSource(db);

  const query = cleanText(options.query, 200);
  const category = cleanText(options.category, 80);
  const sourceId = cleanText(options.sourceId, 80);
  const rawProjectId = cleanText(options.projectId, 120);
  const resolvedProject = rawProjectId ? resolveActiveProject(db, rawProjectId) : null;
  const projectId = resolvedProject?.id ?? (rawProjectId || null);
  const pinnedOnly = Boolean(options.pinnedOnly && projectId);
  const limit = clampInt(options.limit, 1, 100, 24);
  const offset = clampInt(options.offset, 0, 10_000, 0);

  const baseClauses: string[] = [];
  const baseParams: Array<string | number> = [];

  if (sourceId) {
    baseClauses.push('r.source_id = ?');
    baseParams.push(sourceId);
  }
  if (pinnedOnly && projectId) {
    baseClauses.push('EXISTS (SELECT 1 FROM project_design_references p WHERE p.project_id = ? AND p.reference_id = r.id)');
    baseParams.push(projectId);
  }
  if (query) {
    const like = `%${query.toLowerCase()}%`;
    baseClauses.push(
      '(LOWER(r.title) LIKE ? OR LOWER(r.summary) LIKE ? OR LOWER(r.creator) LIKE ? OR LOWER(r.category) LIKE ? OR LOWER(r.category_zh) LIKE ? OR LOWER(r.tags_json) LIKE ? OR LOWER(r.tags_zh_json) LIKE ?)'
    );
    baseParams.push(like, like, like, like, like, like, like);
  }

  const baseWhere = baseClauses.length ? `WHERE ${baseClauses.join(' AND ')}` : '';
  const catRows = db
    .prepare(
      `SELECT r.category_slug AS slug,
              MAX(CASE WHEN r.category_zh != '' THEN r.category_zh ELSE r.category END) AS label,
              COUNT(*) AS count
         FROM design_references r
         ${baseWhere}
        GROUP BY r.category_slug
        ORDER BY count DESC, slug ASC`
    )
    .all(...baseParams) as Array<{ slug: string; label: string; count: number }>;

  const categories: DesignReferenceCategoryCount[] = catRows
    .filter((c) => Boolean(c.slug))
    .map((c) => ({ slug: c.slug, label: c.label || c.slug, count: Number(c.count ?? 0) }));

  const clauses = [...baseClauses];
  const params = [...baseParams];
  if (category) {
    clauses.push('(r.category_slug = ? OR r.category = ? OR r.category_zh = ?)');
    params.push(category, category, category);
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM design_references r ${whereSql}`)
    .get(...params) as { cnt: number };
  const total = Number(totalRow?.cnt ?? 0);

  const selectSql = projectId
    ? `SELECT r.id, r.source_id, r.external_id, r.title, r.category, r.category_zh, r.category_slug,
              r.creator, r.source_url, r.card_url, r.poster_url, r.video_url, r.file_path,
              r.tags_json, r.tags_zh_json, r.summary,
              CASE WHEN r.detail_markdown != '' THEN '1' ELSE '' END AS detail_markdown,
              r.detail_fetched_at, r.is_custom, r.updated_at,
              CASE WHEN p.reference_id IS NOT NULL THEN 1 ELSE 0 END AS pinned,
              COALESCE(p.note, '') AS pin_note
         FROM design_references r
         LEFT JOIN project_design_references p
           ON p.reference_id = r.id AND p.project_id = ?
         ${whereSql}
        ORDER BY pinned DESC, r.is_custom DESC, r.updated_at DESC, r.title ASC
        LIMIT ? OFFSET ?`
    : `SELECT r.id, r.source_id, r.external_id, r.title, r.category, r.category_zh, r.category_slug,
              r.creator, r.source_url, r.card_url, r.poster_url, r.video_url, r.file_path,
              r.tags_json, r.tags_zh_json, r.summary,
              CASE WHEN r.detail_markdown != '' THEN '1' ELSE '' END AS detail_markdown,
              r.detail_fetched_at, r.is_custom, r.updated_at,
              0 AS pinned, '' AS pin_note
         FROM design_references r
         ${whereSql}
        ORDER BY r.is_custom DESC, r.updated_at DESC, r.title ASC
        LIMIT ? OFFSET ?`;

  const queryParams = projectId ? [projectId, ...params, limit, offset] : [...params, limit, offset];
  const rows = db.prepare(selectSql).all(...queryParams) as unknown as ReferenceRow[];

  return { items: rows.map(mapReferenceListItem), total, categories };
}

export async function getDesignReferenceDetail(db: DatabaseSync, id: string): Promise<DesignReferenceDetail> {
  const row = db.prepare('SELECT * FROM design_references WHERE id = ?').get(id) as unknown as ReferenceRow | undefined;
  if (!row) refuse('设计参考不存在', 404);

  let detailMarkdown = row.detail_markdown ?? '';
  let detailFetchedAt = row.detail_fetched_at ?? null;

  if (!detailMarkdown && row.file_path && row.source_id) {
    const source = db
      .prepare('SELECT * FROM design_reference_sources WHERE id = ?')
      .get(row.source_id) as unknown as SourceRow | undefined;
    if (source) {
      const detailUrl = buildGithubRawUrl(source.repo_owner, source.repo_name, source.branch, row.file_path);
      const proxyUrl = activeGithubProxyUrl(db);
      try {
        const res = await outbound.fetch(
          detailUrl,
          { method: 'GET', headers: { Accept: 'text/markdown, text/plain' }, signal: AbortSignal.timeout(15_000) },
          { httpsOnly: true, maxResponseBytes: MAX_DETAIL_BYTES, proxyUrl }
        );
        if (res.ok) {
          detailMarkdown = await res.text();
          detailFetchedAt = nowIso();
          db.prepare(
            'UPDATE design_references SET detail_markdown = ?, detail_fetched_at = ?, updated_at = ? WHERE id = ?'
          ).run(detailMarkdown, detailFetchedAt, detailFetchedAt, row.id);
        }
      } catch {
        // Keep metadata available even if remote Markdown fetch fails
      }
    }
  }

  return {
    ...mapReferenceListItem({ ...row, detail_markdown: detailMarkdown, detail_fetched_at: detailFetchedAt }),
    detailMarkdown
  };
}

export function createCustomDesignReference(
  db: DatabaseSync,
  input: {
    title?: unknown;
    category?: unknown;
    categoryZh?: unknown;
    categorySlug?: unknown;
    creator?: unknown;
    sourceUrl?: unknown;
    cardUrl?: unknown;
    posterUrl?: unknown;
    videoUrl?: unknown;
    tags?: unknown;
    tagsZh?: unknown;
    summary?: unknown;
    detailMarkdown?: unknown;
  }
): DesignReferenceDetail {
  const title = cleanText(input.title, 200);
  if (!title) refuse('设计参考标题不能为空', 400);

  const category = cleanText(input.category, 80) || 'Custom';
  const categoryZh = cleanText(input.categoryZh, 80) || '自定义';
  const categorySlug = cleanText(input.categorySlug, 80) || slugify(category, 'custom');
  const creator = cleanText(input.creator, 120);
  const sourceUrl = validateOptionalHttpUrl(input.sourceUrl, '来源链接');
  const cardUrl = validateOptionalHttpUrl(input.cardUrl, '卡片链接');
  const posterUrl = validateOptionalHttpUrl(input.posterUrl, '封面图链接');
  const videoUrl = validateOptionalHttpUrl(input.videoUrl, '视频链接');
  const tags = cleanStringArray(input.tags);
  const tagsZh = cleanStringArray(input.tagsZh);
  const summary = cleanText(input.summary, 1000);
  const detailMarkdown = typeof input.detailMarkdown === 'string' ? input.detailMarkdown.slice(0, MAX_DETAIL_BYTES) : '';

  const id = createId('dref');
  const now = nowIso();
  const detailFetchedAt = detailMarkdown.trim() ? now : null;

  db.prepare(
    `INSERT INTO design_references (
       id, source_id, external_id, title, category, category_zh, category_slug,
       creator, source_url, card_url, poster_url, video_url, file_path,
       tags_json, tags_zh_json, summary, detail_markdown, detail_fetched_at, is_custom, updated_at
     ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id, id, title, category, categoryZh, categorySlug, creator, sourceUrl, cardUrl, posterUrl, videoUrl,
    JSON.stringify(tags), JSON.stringify(tagsZh), summary, detailMarkdown, detailFetchedAt, now
  );

  const row = db.prepare('SELECT * FROM design_references WHERE id = ?').get(id) as unknown as ReferenceRow;
  return { ...mapReferenceListItem(row), detailMarkdown: row.detail_markdown };
}

export function deleteDesignReference(db: DatabaseSync, id: string): { deleted: true; id: string } {
  const row = db
    .prepare('SELECT id, source_id FROM design_references WHERE id = ?')
    .get(id) as { id: string; source_id: string | null } | undefined;
  if (!row) refuse('设计参考不存在', 404);

  runTransaction(db, () => {
    db.prepare('DELETE FROM design_references WHERE id = ?').run(id);
    if (row.source_id) {
      const cnt = db
        .prepare('SELECT COUNT(*) AS cnt FROM design_references WHERE source_id = ?')
        .get(row.source_id) as { cnt: number };
      db.prepare('UPDATE design_reference_sources SET item_count = ?, updated_at = ? WHERE id = ?').run(
        Number(cnt?.cnt ?? 0), nowIso(), row.source_id
      );
    }
  });
  return { deleted: true, id };
}

export function listCuratedDesignSkills(
  db: DatabaseSync,
  options: { query?: string; category?: string; sourceId?: string } = {}
): {
  items: CuratedDesignSkill[];
  total: number;
  categories: DesignReferenceCategoryCount[];
} {
  ensureDefaultDesignReferenceSource(db);

  const query = cleanText(options.query, 200);
  const category = cleanText(options.category, 80);
  const sourceId = cleanText(options.sourceId, 80);

  const baseClauses: string[] = [];
  const baseParams: string[] = [];

  if (sourceId) {
    baseClauses.push('source_id = ?');
    baseParams.push(sourceId);
  }
  if (query) {
    const like = `%${query.toLowerCase()}%`;
    baseClauses.push(
      '(LOWER(name) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(author) LIKE ? OR LOWER(repo) LIKE ? OR LOWER(category) LIKE ? OR LOWER(category_zh) LIKE ?)'
    );
    baseParams.push(like, like, like, like, like, like);
  }

  const baseWhere = baseClauses.length ? `WHERE ${baseClauses.join(' AND ')}` : '';
  const catRows = db
    .prepare(
      `SELECT category AS slug,
              MAX(CASE WHEN category_zh != '' THEN category_zh ELSE category END) AS label,
              COUNT(*) AS count
         FROM design_curated_skills
         ${baseWhere}
        GROUP BY category
        ORDER BY count DESC, category ASC`
    )
    .all(...baseParams) as Array<{ slug: string; label: string; count: number }>;

  const categories: DesignReferenceCategoryCount[] = catRows
    .filter((c) => Boolean(c.slug))
    .map((c) => ({ slug: c.slug, label: c.label || c.slug, count: Number(c.count ?? 0) }));

  const clauses = [...baseClauses];
  const params = [...baseParams];
  if (category) {
    clauses.push('(category = ? OR category_zh = ?)');
    params.push(category, category);
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db
    .prepare(`SELECT * FROM design_curated_skills ${whereSql} ORDER BY category ASC, name ASC`)
    .all(...params) as unknown as SkillRow[];

  return { items: rows.map(mapSkillRow), total: rows.length, categories };
}

export function toggleProjectDesignReference(
  db: DatabaseSync,
  projectId: string,
  referenceId: string,
  pinned: boolean,
  note?: string
): { ok: true; projectId: string; referenceId: string; pinned: boolean; note: string } {
  const project = resolveActiveProject(db, projectId);
  if (!project) refuse(PROJECT_NOT_FOUND, 404);

  const ref = db.prepare('SELECT id FROM design_references WHERE id = ?').get(referenceId) as { id: string } | undefined;
  if (!ref) refuse('设计参考不存在', 404);

  const cleanNote = cleanText(note, 500);
  if (pinned) {
    db.prepare(
      `INSERT INTO project_design_references (project_id, reference_id, note, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(project_id, reference_id) DO UPDATE SET note = excluded.note`
    ).run(project.id, referenceId, cleanNote, nowIso());
  } else {
    db.prepare('DELETE FROM project_design_references WHERE project_id = ? AND reference_id = ?').run(
      project.id,
      referenceId
    );
  }

  return { ok: true, projectId: project.id, referenceId, pinned, note: pinned ? cleanNote : '' };
}
