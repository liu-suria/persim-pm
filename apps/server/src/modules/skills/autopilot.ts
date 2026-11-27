import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';

export type AutopilotStage = 'prd' | 'prototype' | 'review' | 'architecture' | 'general';

export interface AutopilotSkillMatch {
  id: string;
  slug: string;
  title: string;
  category: string;
  triggerStage: AutopilotStage;
  sourceRepo: string;
  tags: string[];
  summary: string;
}

export interface AutopilotPillar {
  key: 'ui_libraries' | 'skills_coverage' | 'quality_guards' | 'ops_loop';
  title: string;
  score: number;
  maxScore: number;
  status: 'ready' | 'partial' | 'missing';
  detail: string;
}

export interface ProjectAutopilotReadiness {
  projectId: string;
  score: number;
  level: 'manual' | 'assisted' | 'autopilot';
  pillars: AutopilotPillar[];
  matchedSkillsByStage: Record<'prd' | 'prototype' | 'review' | 'architecture', AutopilotSkillMatch[]>;
  nextActions: Array<{ id: string; title: string; targetTab?: string; reason: string }>;
}

const VALID_STAGES: ReadonlySet<string> = new Set(['prd', 'prototype', 'review', 'architecture', 'general']);

function parseTags(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function summarizeContent(content: string): string {
  const firstLine = content
    .split('\n')
    .map(l => l.replace(/^#+\s*/, '').trim())
    .find(l => l.length > 0);
  if (!firstLine) return '';
  return firstLine.length > 96 ? `${firstLine.slice(0, 95)}…` : firstLine;
}

function inferStage(metaStage: string | null, category: string, title: string): AutopilotStage {
  if (metaStage && VALID_STAGES.has(metaStage)) return metaStage as AutopilotStage;
  const hay = `${category} ${title}`.toLowerCase();
  if (/prd|需求|spec|backlog|story|product/.test(hay)) return 'prd';
  if (/proto|原型|ui|ux|design|界面|前端|组件|html|css|layout/.test(hay)) return 'prototype';
  if (/review|评审|qa|测试|验收|audit|lint|checklist/.test(hay)) return 'review';
  if (/arch|架构|api|db|schema|开发|后端|dev|deploy/.test(hay)) return 'architecture';
  return 'general';
}

export function resolveAutopilotSkillsForContext(
  db: DatabaseSync,
  options: {
    projectId?: string | null;
    stage: AutopilotStage;
    endpointKind?: string | null;
    limit?: number;
  }
): AutopilotSkillMatch[] {
  const limit = Math.max(1, Math.min(20, options.limit ?? 8));
  const projectId = options.projectId ?? '';
  let rows: Array<{
    id: string;
    title: string;
    category: string;
    content: string;
    slug: string | null;
    source_repo: string | null;
    trigger_stage: string | null;
    tags_json: string | null;
  }> = [];

  try {
    rows = db
      .prepare(
        `SELECT r.id, r.title, r.category, r.content,
                m.slug, m.source_repo, m.trigger_stage, m.tags_json
         FROM knowledge_rules r
         LEFT JOIN skill_metadata m ON m.rule_id = r.id
         WHERE r.enabled = 1
           AND (r.scope = 'global' OR r.project_id = ?)
         ORDER BY m.rule_id IS NOT NULL DESC, r.updated_at DESC
         LIMIT 120`
      )
      .all(projectId) as typeof rows;
  } catch {
    return [];
  }

  const isMobile =
    options.endpointKind === 'mobile' ||
    options.endpointKind === 'miniprogram' ||
    options.endpointKind === 'h5';

  const scored: Array<{ score: number; item: AutopilotSkillMatch }> = [];
  for (const row of rows) {
    const stage = inferStage(row.trigger_stage, row.category, row.title);
    let score = 0;
    if (stage === options.stage) score += 10;
    else if (stage === 'general') score += 4;
    else continue;

    const tags = parseTags(row.tags_json);
    const hay = `${row.title} ${row.category} ${tags.join(' ')}`.toLowerCase();
    if (row.slug) score += 3;
    if (options.endpointKind) {
      if (isMobile && /mobile|app|mini|小程序|移动|h5/.test(hay)) score += 3;
      if (!isMobile && /admin|desktop|saas|后台|web|dashboard|table/.test(hay)) score += 3;
    }

    scored.push({
      score,
      item: {
        id: row.id,
        slug: row.slug || row.id,
        title: row.title,
        category: row.category,
        triggerStage: stage,
        sourceRepo: row.source_repo || 'workspace',
        tags,
        summary: summarizeContent(row.content)
      }
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(s => s.item);
}

export function buildAutopilotSkillsPromptBlock(
  db: DatabaseSync,
  options: { projectId: string; stage: AutopilotStage; endpointKind?: string | null; limit?: number }
): string {
  const skills = resolveAutopilotSkillsForContext(db, options);
  if (skills.length === 0) return '';
  const lines = [
    `本阶段（${options.stage}）自动协同的已启用 Skills（共 ${skills.length} 项，执行时须主动遵循）：`
  ];
  for (const s of skills) {
    lines.push(`- **${s.title}** (\`${s.slug}\` · ${s.sourceRepo})${s.summary ? `：${s.summary}` : ''}`);
  }
  return lines.join('\n');
}

export function computeProjectAutopilotReadiness(db: DatabaseSync, projectId: string): ProjectAutopilotReadiness {
  const activeEndpoints = db
    .prepare(`SELECT id, name, kind FROM endpoints WHERE project_id = ? AND status = 'active'`)
    .all(projectId) as Array<{ id: string; name: string; kind: string }>;

  let publishedLibCount = 0;
  let openGapCount = 0;
  for (const ep of activeEndpoints) {
    const lib = db
      .prepare(`SELECT published_version FROM ui_libraries WHERE endpoint_id = ?`)
      .get(ep.id) as { published_version: number } | undefined;
    if (lib && lib.published_version >= 1) publishedLibCount++;
    const gap = db
      .prepare(`SELECT COUNT(*) AS n FROM ui_library_gaps WHERE endpoint_id = ? AND status = 'open'`)
      .get(ep.id) as { n: number } | undefined;
    openGapCount += gap?.n ?? 0;
  }

  const uiLibRatio = activeEndpoints.length > 0 ? publishedLibCount / activeEndpoints.length : 0;
  const uiLibScore = Math.round(uiLibRatio * 25);

  const stages: Array<'prd' | 'prototype' | 'review' | 'architecture'> = ['prd', 'prototype', 'review', 'architecture'];
  const matchedSkillsByStage: ProjectAutopilotReadiness['matchedSkillsByStage'] = {
    prd: [],
    prototype: [],
    review: [],
    architecture: []
  };
  let coveredStages = 0;
  for (const st of stages) {
    const list = resolveAutopilotSkillsForContext(db, { projectId, stage: st, limit: 6 });
    matchedSkillsByStage[st] = list;
    if (list.length > 0) coveredStages++;
  }
  const skillsScore = Math.round((coveredStages / stages.length) * 25);

  let enabledRulesCount = 0;
  try {
    enabledRulesCount = (
      db
        .prepare(`SELECT COUNT(*) AS n FROM knowledge_rules WHERE enabled = 1 AND (scope = 'global' OR project_id = ?)`)
        .get(projectId) as { n: number }
    ).n;
  } catch {
    enabledRulesCount = 0;
  }
  let guardScore = 0;
  if (activeEndpoints.length > 0) guardScore += 10;
  if (enabledRulesCount > 0) guardScore += 10;
  if (openGapCount === 0) guardScore += 5;

  let webhookCount = 0;
  try {
    webhookCount = (
      db.prepare(`SELECT COUNT(*) AS n FROM outbound_webhooks WHERE enabled = 1`).get() as { n: number }
    ).n;
  } catch {
    webhookCount = 0;
  }
  let hasCharter = false;
  try {
    hasCharter = Boolean(db.prepare(`SELECT 1 FROM project_charters WHERE project_id = ? AND LENGTH(TRIM(vision)) > 0`).get(projectId));
  } catch {
    hasCharter = false;
  }
  let opsScore = 10; // Built-in SQLite WAL + Recovery Archive always ready
  if (hasCharter) opsScore += 8;
  if (webhookCount > 0) opsScore += 7;

  const pillars: AutopilotPillar[] = [
    {
      key: 'ui_libraries',
      title: '端界面模板库发布',
      score: uiLibScore,
      maxScore: 25,
      status: uiLibScore >= 25 ? 'ready' : uiLibScore > 0 ? 'partial' : 'missing',
      detail: activeEndpoints.length === 0
        ? '尚未配置产品端'
        : `已发布 ${publishedLibCount}/${activeEndpoints.length} 个产品端界面库`
    },
    {
      key: 'skills_coverage',
      title: '全链路 Skills 自动协同',
      score: skillsScore,
      maxScore: 25,
      status: skillsScore >= 25 ? 'ready' : skillsScore > 0 ? 'partial' : 'missing',
      detail: `已覆盖 ${coveredStages}/4 个研发阶段（PRD/原型/评审/架构）`
    },
    {
      key: 'quality_guards',
      title: '质量门禁与零缺口闭环',
      score: guardScore,
      maxScore: 25,
      status: guardScore >= 25 ? 'ready' : guardScore >= 15 ? 'partial' : 'missing',
      detail: `启用规则 ${enabledRulesCount} 条 · 待补控件缺口 ${openGapCount} 处`
    },
    {
      key: 'ops_loop',
      title: '项目宪章与事件闭环',
      score: opsScore,
      maxScore: 25,
      status: opsScore >= 25 ? 'ready' : opsScore >= 18 ? 'partial' : 'missing',
      detail: `${hasCharter ? '已配置宪章' : '未填宪章'} · 已启用 Webhook ${webhookCount} 个`
    }
  ];

  const nextActions: ProjectAutopilotReadiness['nextActions'] = [];
  if (activeEndpoints.length > 0 && publishedLibCount < activeEndpoints.length) {
    nextActions.push({
      id: 'publish-ui-library',
      title: `还有 ${activeEndpoints.length - publishedLibCount} 个产品端未发布界面库`,
      targetTab: 'ui-library',
      reason: '发布后 AI 生成原型会自动复用标准控件，免去人工核对样式。'
    });
  }
  if (openGapCount > 0) {
    nextActions.push({
      id: 'resolve-ui-gaps',
      title: `有 ${openGapCount} 处待补控件缺口`,
      targetTab: 'ui-library',
      reason: '在界面库点击「一键补全标准控件」或补齐缺口后发布，即可消除原型占位。'
    });
  }
  if (coveredStages < 4) {
    nextActions.push({
      id: 'enable-stage-skills',
      title: '导入并启用更多阶段 Skills',
      targetTab: 'skills',
      reason: '在「知识与 Skills 库」启用覆盖 PRD/原型/评审/架构的 Skills，系统将按阶段自动注入给 AI。'
    });
  }
  if (webhookCount === 0) {
    nextActions.push({
      id: 'configure-webhook',
      title: '配置出站 Webhook / 飞书通知',
      targetTab: 'system',
      reason: '工单完成、评审批注或构建状态变动时自动推送，无需人工盯盘。'
    });
  }

  const score = Math.min(100, uiLibScore + skillsScore + guardScore + opsScore);
  const level: ProjectAutopilotReadiness['level'] =
    score >= 80 ? 'autopilot' : score >= 45 ? 'assisted' : 'manual';

  return {
    projectId,
    score,
    level,
    pillars,
    matchedSkillsByStage,
    nextActions
  };
}

export async function registerAutopilotRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/projects/:id/autopilot-readiness', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return computeProjectAutopilotReadiness(app.db, project.id);
  });
}
