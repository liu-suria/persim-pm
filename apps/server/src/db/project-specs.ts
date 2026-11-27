import type { DatabaseSync } from 'node:sqlite';
import type { ProjectSpecRow } from '../modules/project-config/config-shared.js';

// Only these kinds may cross the generic specs, handoff, or AI context boundary.
export const PUBLIC_SPEC_KINDS = [
  'glossary', 'field_constraint', 'constraint', 'common_field', 'persona', 'reference_material',
  'special_spec', 'repository', 'api_doc', 'release_log', 'endpoint_theme', 'style_kit',
  'endpoint_tech_stack', 'project_dictionary', 'dictionary', 'dictionaries', 'status_config',
  'notification_rules', 'ask_first_policy', 'model_dialect'
] as const;
export const PUBLIC_SPEC_KIND_SQL = PUBLIC_SPEC_KINDS.map(kind => `'${kind}'`).join(', ');

export function listProjectSpecs(
  db: DatabaseSync, projectId: string,
  options: { kind?: string; excludeEndpointTheme?: boolean; newestFirst?: boolean } = {}
): ProjectSpecRow[] {
  const { kind, excludeEndpointTheme, newestFirst } = options;
  return db.prepare(`
    SELECT * FROM (
      SELECT id, project_id, kind, key, label, value_json, updated_at FROM project_standard_overrides
      UNION ALL
      SELECT id, project_id, 'release_log', log_key, label, value_json, updated_at FROM project_release_logs
      UNION ALL
      SELECT id, project_id, 'api_doc', doc_key, label, value_json, updated_at FROM project_api_docs
    ) WHERE project_id = ? AND kind IN (${PUBLIC_SPEC_KIND_SQL}) ${kind ? 'AND kind = ?' : ''}
      ${excludeEndpointTheme ? "AND kind != 'endpoint_theme'" : ''}
    ORDER BY ${newestFirst ? 'updated_at DESC, id DESC' : 'kind ASC, key ASC'}
  `).all(projectId, ...(kind ? [kind] : [])) as unknown as ProjectSpecRow[];
}

export function specKindToDimension(kind: string): string {
  switch (kind) {
    case 'glossary':
    case 'field_constraint':
    case 'common_field':
    case 'dictionaries':
    case 'project_dictionary':
      return 'language_fields';
    case 'special_spec':
    case 'persona':
    case 'status_config':
    case 'notification_rules':
    case 'member_push_channel':
      return 'interaction_rules';
    case 'style_kit':
    case 'endpoint_theme':
    case 'endpoint_tech_stack':
      return 'visual_components';
    case 'ask_first_policy':
    case 'model_dialect':
      return 'workflow_ai';
    default:
      return 'language_fields';
  }
}
