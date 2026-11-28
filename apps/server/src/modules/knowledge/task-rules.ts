import type { DatabaseSync } from 'node:sqlite';
import type { TaskRuleScene, TaskRulePreview } from '@persim/shared';
import { isBuiltinKnowledgeRule } from './knowledge-service.js';

interface EffectiveRule {
  id: string;
  title: string;
  scope: 'project' | 'global';
  category: string;
  content: string;
  rule_scene: TaskRuleScene | null;
  overridden: number;
  version: number;
  enforced_guard_code: string | null;
  target_type: string;
  endpoint_kind: string;
  severity: string;
  baseline_exempt_json: string;
}

/** Resolve project visibility and local overrides once for previews, exports and Agent reads. */
export function readProjectRules(db: DatabaseSync, project: string, options: {
  scene?: TaskRuleScene | null;
  ruleId?: string;
} = {}): EffectiveRule[] {
  const where = ['r.enabled = 1', 'COALESCE(o.enabled, 1) = 1',
    "(r.project_id = $project OR (r.project_id IS NULL AND r.scope = 'global'))"];
  const params: Record<string, string | null> = { $project: project };
  if (options.ruleId !== undefined) {
    where.push('r.id = $id');
    params.$id = options.ruleId;
  } else {
    where.push("(r.category <> 'skill' OR NOT EXISTS (SELECT 1 FROM skill_metadata m WHERE m.rule_id = r.id))");
    where.push('(r.rule_scene IS NULL OR r.rule_scene = $scene)');
    params.$scene = options.scene ?? null;
  }
  return db.prepare(`SELECT r.id, r.title, r.category, r.scope, r.rule_scene,
    COALESCE(o.content, r.content) AS content, o.rule_id IS NOT NULL AS overridden,
    COALESCE((SELECT MAX(v.version) FROM rule_versions v WHERE v.rule_id=r.id), 1) AS version,
    g.code AS enforced_guard_code, g.target_type, g.endpoint_kind, g.severity, g.baseline_exempt_json
    FROM knowledge_rules r
    LEFT JOIN project_rule_overrides o ON o.rule_id = r.id AND o.project_id = $project
    LEFT JOIN custom_lint_guards g ON g.id = r.enforced_by_guard_id AND g.enabled = 1
      AND o.content IS NULL AND (g.scope = 'global' OR g.project_id = $project)
    WHERE ${where.join(' AND ')}
    ORDER BY (r.scope = 'project') DESC, (r.rule_scene IS NOT NULL) DESC, r.updated_at DESC, r.id`)
    .all(params) as unknown as EffectiveRule[];
}

export function coveredByGuard(rule: EffectiveRule): boolean {
  return Boolean(rule.enforced_guard_code && rule.severity === 'error' &&
    rule.endpoint_kind === 'all' && rule.baseline_exempt_json === '[]');
}

export function previewTaskRules(db: DatabaseSync, project: string, scene: TaskRuleScene | null): TaskRulePreview {
  return { rules: readProjectRules(db, project, { scene }).map(r => ({
    id: r.id, title: r.title, content: r.content, scope: r.scope, scene: r.rule_scene,
    builtin: isBuiltinKnowledgeRule(r.id), overridden: Boolean(r.overridden),
  })) };
}

/** Installed methods stay discoverable without loading their Markdown into every work order. */
export function findInstalledSkills(db: DatabaseSync, project: string, query: string) {
  return db.prepare(`SELECT r.id, r.title, m.slug, m.trigger_stage AS stage FROM skill_metadata m
    JOIN knowledge_rules r ON r.id = m.rule_id
    WHERE r.enabled = 1 AND r.category = 'skill'
      AND (r.project_id = ? OR (r.project_id IS NULL AND r.scope = 'global'))
      AND (instr(lower(m.slug),lower(?)) > 0 OR instr(lower(r.title),lower(?)) > 0)
    ORDER BY m.slug LIMIT 30`).all(project, query, query);
}

export function projectGuardHints(db: DatabaseSync, projectId: string) {
  return db.prepare(`SELECT code, title, target_type AS targetType, endpoint_kind AS endpointKind,
    severity, fix_hint AS fixHint FROM custom_lint_guards
    WHERE enabled = 1 AND (scope = 'global' OR project_id = ?)
    ORDER BY code, id`).all(projectId) as Array<{
      code: string; title: string; targetType: string; endpointKind: string; severity: string; fixHint: string;
    }>;
}
