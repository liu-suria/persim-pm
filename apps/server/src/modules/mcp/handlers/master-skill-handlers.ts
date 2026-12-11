import type { DatabaseSync } from 'node:sqlite';
import { clampInt, PROJECT_NOT_FOUND, resolveActiveProject } from '../../../utils/primitives.js';
import { parseSkillFrontmatter } from '../../knowledge/master-skills.js';
import { toolResult, type ProductToolResult } from './shared.js';

interface SkillRuleRow {
  id: string;
  project_id: string | null;
  scope: string;
  title: string;
  content: string;
  task_stage: string | null;
  updated_at: string;
}

function loadVisibleSkillRows(db: DatabaseSync, resolvedProjectId: string | null): SkillRuleRow[] {
  if (resolvedProjectId) {
    return db
      .prepare(
        `SELECT id, project_id, scope, title, content, task_stage, updated_at
         FROM knowledge_rules
         WHERE category = 'skill'
           AND enabled = 1
           AND ((scope = 'global' AND project_id IS NULL) OR project_id = ?)
         ORDER BY (project_id IS NOT NULL) DESC, updated_at DESC, id ASC`
      )
      .all(resolvedProjectId) as unknown as SkillRuleRow[];
  }
  return db
    .prepare(
      `SELECT id, project_id, scope, title, content, task_stage, updated_at
       FROM knowledge_rules
       WHERE category = 'skill'
         AND enabled = 1
         AND scope = 'global'
         AND project_id IS NULL
       ORDER BY updated_at DESC, id ASC`
    )
    .all() as unknown as SkillRuleRow[];
}

function resolveOptionalProjectId(
  db: DatabaseSync,
  rawProjectId: unknown
): { ok: true; projectId: string | null } | { ok: false; error: ProductToolResult } {
  if (rawProjectId === undefined || rawProjectId === null || rawProjectId === '') {
    return { ok: true, projectId: null };
  }
  if (typeof rawProjectId !== 'string') {
    return { ok: false, error: toolResult({ error: 'projectId 必须为字符串' }, true) };
  }
  const trimmed = rawProjectId.trim();
  if (!trimmed) return { ok: true, projectId: null };
  const project = resolveActiveProject(db, trimmed);
  if (!project) {
    return { ok: false, error: toolResult({ error: PROJECT_NOT_FOUND }, true) };
  }
  return { ok: true, projectId: project.id };
}

function deriveSlug(row: SkillRuleRow, frontmatterName?: string): string {
  if (frontmatterName) return frontmatterName;
  return row.id.startsWith('skill_') ? row.id.slice('skill_'.length) : row.id;
}

function scoreSkillMatch(
  tokens: string[],
  fullQuery: string,
  fields: { slug: string; title: string; description: string; deliverable: string; tags: string; content: string }
): number {
  if (!fullQuery) return 1;
  const haystack = `${fields.slug}\n${fields.title}\n${fields.description}\n${fields.deliverable}\n${fields.tags}\n${fields.content}`.toLowerCase();
  const fullMatched = haystack.includes(fullQuery);
  const allTokensMatched = tokens.length > 0 && tokens.every(tok => haystack.includes(tok));
  if (!fullMatched && !allTokensMatched) return 0;

  let score = fullMatched ? 10 : 5;
  const slugLower = fields.slug.toLowerCase();
  const titleLower = fields.title.toLowerCase();
  const metaLower = `${fields.description} ${fields.deliverable} ${fields.tags}`.toLowerCase();

  if (slugLower === fullQuery || titleLower === fullQuery) score += 50;
  else if (slugLower.includes(fullQuery) || titleLower.includes(fullQuery)) score += 30;
  else if (metaLower.includes(fullQuery)) score += 15;

  for (const tok of tokens) {
    if (titleLower.includes(tok) || slugLower.includes(tok)) score += 8;
    else if (metaLower.includes(tok)) score += 4;
  }
  return score;
}

export function handleSearchWorkbenchSkills(
  db: DatabaseSync,
  args: Record<string, unknown>
): ProductToolResult {
  const resolved = resolveOptionalProjectId(db, args.projectId);
  if (!resolved.ok) return resolved.error;

  const taskStage = typeof args.taskStage === 'string' ? args.taskStage.trim().toLowerCase() : '';
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length > 200) {
    return toolResult({ error: '搜索条件过长' }, true);
  }
  const limit = clampInt(args.limit, 1, 3, 3);

  const queryLower = query.toLowerCase();
  const tokens = queryLower ? queryLower.split(/\s+/).filter(Boolean) : [];

  const rows = loadVisibleSkillRows(db, resolved.projectId);
  const scored: Array<{
    score: number;
    isProject: boolean;
    card: {
      id: string;
      slug: string;
      title: string;
      taskStage: string | null;
      description: string;
      deliverable: string;
    };
  }> = [];

  for (const row of rows) {
    const fm = parseSkillFrontmatter(row.content);
    const stage = (row.task_stage ?? fm.stage ?? null)?.toLowerCase() ?? null;
    if (taskStage && stage !== taskStage) continue;

    const slug = deriveSlug(row, fm.name);
    const description = fm.description ?? '';
    const deliverable = fm.deliverable ?? '';
    const score = scoreSkillMatch(tokens, queryLower, {
      slug,
      title: row.title,
      description,
      deliverable,
      tags: fm.tags.join(' '),
      content: row.content
    });
    if (score <= 0) continue;

    scored.push({
      score,
      isProject: row.project_id !== null,
      card: {
        id: row.id,
        slug,
        title: row.title,
        taskStage: stage,
        description,
        deliverable
      }
    });
  }

  scored.sort((a, b) => b.score - a.score || Number(b.isProject) - Number(a.isProject) || a.card.id.localeCompare(b.card.id));

  return toolResult({
    kind: 'skill',
    total: scored.length,
    items: scored.slice(0, limit).map(entry => entry.card),
    hint: '按需调用 get_workbench_skill(idOrSlug) 读取完整 6 节操作手册（适用条件、输入、步骤、交付物、完成判据、引用）。'
  });
}

export function handleGetWorkbenchSkill(
  db: DatabaseSync,
  args: Record<string, unknown>
): ProductToolResult {
  const idOrSlug = typeof args.idOrSlug === 'string' ? args.idOrSlug.trim() : '';
  if (!idOrSlug) {
    return toolResult({ error: 'idOrSlug is required' }, true);
  }
  const resolved = resolveOptionalProjectId(db, args.projectId);
  if (!resolved.ok) return resolved.error;

  const targetLower = idOrSlug.toLowerCase();
  const prefixedTarget = targetLower.startsWith('skill_') ? targetLower : `skill_${targetLower}`;
  const bareTarget = targetLower.startsWith('skill_') ? targetLower.slice('skill_'.length) : targetLower;

  const rows = loadVisibleSkillRows(db, resolved.projectId);
  for (const row of rows) {
    const fm = parseSkillFrontmatter(row.content);
    const slug = deriveSlug(row, fm.name);
    const rowIdLower = row.id.toLowerCase();
    const slugLower = slug.toLowerCase();

    if (
      rowIdLower === targetLower ||
      rowIdLower === prefixedTarget ||
      slugLower === targetLower ||
      slugLower === bareTarget
    ) {
      return toolResult({
        id: row.id,
        slug,
        title: row.title,
        taskStage: row.task_stage ?? fm.stage ?? null,
        content: row.content
      });
    }
  }

  return toolResult({ error: `找不到已启用的工作台技能：${idOrSlug}` }, true);
}
