import type { DatabaseSync } from 'node:sqlite';
import { untrustedMaterial } from '../../utils/untrusted-material.js';

export interface ProjectCharterPack {
  projectId: string;
  vision: string;
  problemStatement: string;
  targetUsers: string;
  nonGoals: string;
  successSummary: string;
  businessObjectives: string;
  businessValue: string;
  marketOpportunity: string;
  valueProposition: string;
  risksAssumptions: string;
  updatedBy: string;
  updatedAt: string | null;
}

export interface ProjectKpiPackItem {
  id: string;
  name: string;
  metricUnit: string;
  baselineValue: string;
  targetValue: string;
  currentValue: string;
  status: string;
  owner: string;
  updatedAt: string;
}

export interface ProjectCompetitorPackItem {
  id: string;
  name: string;
  url: string;
  strengths: string;
  weaknesses: string;
  differentiation: string;
  updatedAt: string;
}

export interface ProjectCustomerInsightPackItem {
  id: string;
  sourceChannel: string;
  actorRole: string;
  verbatimQuote: string;
  painSummary: string;
  linkedBacklogId: string | null;
  linkedRequirementId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectContextPack {
  projectId: string;
  charter: ProjectCharterPack;
  kpis: ProjectKpiPackItem[];
  competitors: ProjectCompetitorPackItem[];
  recentInsights: ProjectCustomerInsightPackItem[];
}

function truncateCodepoints(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  if (max <= 1) return chars.slice(0, max).join('');
  return `${chars.slice(0, max - 1).join('')}…`;
}

function compactField(raw: string, maxCodepoints: number): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return normalized ? truncateCodepoints(normalized, maxCodepoints) : '';
}

export function readProjectContextPack(db: DatabaseSync, projectId: string): ProjectContextPack {
  const charterRow = db
    .prepare('SELECT * FROM project_charters WHERE project_id = ?')
    .get(projectId) as
    | {
        project_id: string;
        vision: string;
        problem_statement: string;
        target_users: string;
        non_goals: string;
        success_summary: string;
        business_objectives: string;
        business_value: string;
        market_opportunity: string;
        value_proposition: string;
        risks_assumptions: string;
        updated_by: string;
        updated_at: string;
      }
    | undefined;

  const kpis = db
    .prepare('SELECT * FROM project_kpis WHERE project_id = ? ORDER BY created_at ASC, id ASC')
    .all(projectId) as Array<{
    id: string;
    name: string;
    metric_unit: string;
    baseline_value: string;
    target_value: string;
    current_value: string;
    status: string;
    owner: string;
    updated_at: string;
  }>;

  const competitors = db
    .prepare('SELECT * FROM project_competitors WHERE project_id = ? ORDER BY created_at ASC, id ASC')
    .all(projectId) as Array<{
    id: string;
    name: string;
    url: string;
    strengths: string;
    weaknesses: string;
    differentiation: string;
    updated_at: string;
  }>;

  const recentInsights = db
    .prepare(
      `SELECT * FROM project_customer_insights
       WHERE project_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 5`
    )
    .all(projectId) as Array<{
    id: string;
    source_channel: string;
    actor_role: string;
    verbatim_quote: string;
    pain_summary: string;
    linked_backlog_id: string | null;
    linked_requirement_id: string | null;
    created_by: string;
    created_at: string;
    updated_at: string;
  }>;

  return {
    projectId,
    charter: charterRow
      ? {
          projectId: charterRow.project_id,
          vision: charterRow.vision ?? '',
          problemStatement: charterRow.problem_statement ?? '',
          targetUsers: charterRow.target_users ?? '',
          nonGoals: charterRow.non_goals ?? '',
          successSummary: charterRow.success_summary ?? '',
          businessObjectives: charterRow.business_objectives ?? '',
          businessValue: charterRow.business_value ?? '',
          marketOpportunity: charterRow.market_opportunity ?? '',
          valueProposition: charterRow.value_proposition ?? '',
          risksAssumptions: charterRow.risks_assumptions ?? '',
          updatedBy: charterRow.updated_by ?? '',
          updatedAt: charterRow.updated_at ?? null,
        }
      : {
          projectId,
          vision: '',
          problemStatement: '',
          targetUsers: '',
          nonGoals: '',
          successSummary: '',
          businessObjectives: '',
          businessValue: '',
          marketOpportunity: '',
          valueProposition: '',
          risksAssumptions: '',
          updatedBy: '',
          updatedAt: null,
        },
    kpis: kpis.map((k) => ({
      id: k.id,
      name: k.name,
      metricUnit: k.metric_unit,
      baselineValue: k.baseline_value,
      targetValue: k.target_value,
      currentValue: k.current_value,
      status: k.status,
      owner: k.owner,
      updatedAt: k.updated_at,
    })),
    competitors: competitors.map((c) => ({
      id: c.id,
      name: c.name,
      url: c.url,
      strengths: c.strengths,
      weaknesses: c.weaknesses,
      differentiation: c.differentiation,
      updatedAt: c.updated_at,
    })),
    recentInsights: recentInsights.map((ins) => ({
      id: ins.id,
      sourceChannel: ins.source_channel,
      actorRole: ins.actor_role,
      verbatimQuote: ins.verbatim_quote,
      painSummary: ins.pain_summary,
      linkedBacklogId: ins.linked_backlog_id,
      linkedRequirementId: ins.linked_requirement_id,
      createdBy: ins.created_by,
      createdAt: ins.created_at,
      updatedAt: ins.updated_at,
    })),
  };
}

export function handleGetProjectContextPack(db: DatabaseSync, projectId: string): ProjectContextPack {
  return readProjectContextPack(db, projectId);
}

/**
 * Deterministically compiles a compact Strategic Context summary (<= 360 codepoints, wrapped in
 * `untrustedMaterial`) for work-order briefs and MCP relays.
 * Returns `null` when all 10 charter text fields are empty so existing projects stay byte-identical.
 */
export function compileProjectContextPack(
  db: DatabaseSync,
  projectId: string,
  requirementId?: string
): string | null {
  const pack = readProjectContextPack(db, projectId);
  const { charter, kpis, competitors } = pack;

  const allCharterFields = [
    charter.vision,
    charter.problemStatement,
    charter.targetUsers,
    charter.nonGoals,
    charter.successSummary,
    charter.businessObjectives,
    charter.businessValue,
    charter.marketOpportunity,
    charter.valueProposition,
    charter.risksAssumptions,
  ];
  if (allCharterFields.every((field) => !field.trim())) {
    return null;
  }

  let primaryKpiId: string | null = null;
  let reqGoal = '';
  let appetiteDays: number | null = null;
  if (requirementId) {
    const req = db
      .prepare(
        `SELECT title, summary, appetite_days, primary_kpi_id
         FROM requirements
         WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
      )
      .get(requirementId, projectId) as
      | { title: string; summary: string; appetite_days: number | null; primary_kpi_id: string | null }
      | undefined;
    if (req) {
      primaryKpiId = req.primary_kpi_id ?? null;
      appetiteDays = req.appetite_days === null || req.appetite_days === undefined ? null : Number(req.appetite_days);
      reqGoal = compactField(req.summary || req.title, 32);
    }
  }

  const parts: string[] = [];

  const vision = compactField(charter.vision, 36);
  if (vision) parts.push(`愿景:${vision}`);
  const targetUsers = compactField(charter.targetUsers, 24);
  if (targetUsers) parts.push(`用户:${targetUsers}`);
  const nonGoals = compactField(charter.nonGoals, 24);
  if (nonGoals) parts.push(`非目标:${nonGoals}`);

  const brdSource =
    charter.businessObjectives.trim() ||
    charter.valueProposition.trim() ||
    charter.businessValue.trim() ||
    charter.marketOpportunity.trim() ||
    charter.risksAssumptions.trim() ||
    charter.problemStatement.trim() ||
    charter.successSummary.trim();
  const brdHighlight = compactField(brdSource, 38);
  if (brdHighlight) parts.push(`商业/市场:${brdHighlight}`);

  if (appetiteDays !== null && appetiteDays > 0) {
    parts.push(`预算:${appetiteDays}d`);
  }
  if (reqGoal) {
    parts.push(`目标:${reqGoal}`);
  }

  const activeKpis = kpis
    .filter((k) => k.status === 'at_risk' || k.status === 'on_track')
    .sort((a, b) => {
      const aPrimary = a.id === primaryKpiId ? 0 : 1;
      const bPrimary = b.id === primaryKpiId ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      const aRisk = a.status === 'at_risk' ? 0 : 1;
      const bRisk = b.status === 'at_risk' ? 0 : 1;
      return aRisk - bRisk;
    })
    .slice(0, 2);

  if (activeKpis.length > 0) {
    const kpiSummary = activeKpis
      .map((k) => {
        const name = compactField(k.name, 16);
        const cur = compactField(k.currentValue || k.baselineValue || '-', 8);
        const tgt = compactField(k.targetValue || '-', 8);
        const unit = compactField(k.metricUnit, 6);
        return `${name}(${cur}→${tgt}${unit},${k.status})`;
      })
      .join('; ');
    parts.push(`KPI:${kpiSummary}`);
  }

  const topComp = competitors.find((c) => c.differentiation.trim()) ?? competitors[0];
  if (topComp) {
    const compName = compactField(topComp.name, 16);
    const diff = compactField(topComp.differentiation || topComp.weaknesses || topComp.strengths, 28);
    parts.push(`竞品:${compName}${diff ? `(${diff})` : ''}`);
  }

  let inner = parts.join(' | ');
  let wrapped = untrustedMaterial(inner);
  let limit = 340;
  while (Array.from(wrapped).length > 360 && limit > 20) {
    inner = truncateCodepoints(inner, limit);
    wrapped = untrustedMaterial(inner);
    limit -= 16;
  }
  return wrapped;
}
