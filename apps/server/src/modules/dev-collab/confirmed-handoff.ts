import type { DatabaseSync } from 'node:sqlite';
import type { AuthenticatedDevToken } from '../review-access/dev-auth.js';
import { readHandoffRelease } from './handoff-release.js';
import { listProjectSpecs } from '../../db/project-specs.js';
import { workbenchStandardsForAgents } from '../workbench-standards/standards.js';
import { parseJsonObject, safeParseJson } from '../../utils/json.js';
import { getOpenDevIssueStatuses, listEnabledDictionaryKeys } from '../project-config/dictionaries.js';
import { listEnabledProjectStatuses } from '../project-config/status-config.js';
import { buildGovernanceVocabulary } from '../ai-governance/risk-flags.js';
import { loadProjectEndpointStyleKits } from '../templates/endpoint-style-kits.js';
import { searchDesignReferences } from '../design-references/service.js';
import { readAcceptanceItems } from '../requirements/acceptance-items.js';
import { listTrackingEvents } from '../lifecycle/tracking-service.js';
import {mapContractRow,mapDevIssueRow,type ContractRow,type DevIssueRow} from './contract-service.js';

/**
 * Strictly confirmed-only handoff payload for a single project.
 * NEVER reads from `working_drafts` — zero draft leakage.
 */
export function buildConfirmedDevHandoff(db: DatabaseSync, projectId: string, token?: AuthenticatedDevToken, requirementFilter = '') {
  const project = db
    .prepare(
      `SELECT id, slug, name, company, summary, brand_color, public_domain, updated_at
       FROM projects WHERE id = ?`
    )
    .get(projectId) as
    | {
        id: string;
        slug: string;
        name: string;
        company: string;
        summary: string;
        brand_color: string;
        public_domain: string | null;
        updated_at: string;
      }
    | undefined;

  if (!project) {
    return null;
  }

  const { snapshot, scope, snapshotFields, confirmedRequirements, requirementFlows } =
    readHandoffRelease(db, projectId, token, requirementFilter);
  const { allowed, scopeJson } = scope;
  const endpoints = (snapshot?.manifest.catalog ? snapshot.manifest.catalog.endpoints.filter(ep => ep.status === 'active') : db
    .prepare(
      `SELECT id, code, name, kind, tech_stack, status
       FROM endpoints
       WHERE project_id = ? AND status = 'active'
       ORDER BY created_at ASC, id ASC`
    )
    .all(projectId)) as Array<{
    id: string;
    code: string;
    name: string;
    kind: string;
    tech_stack: string;
    status: string;
  }>;

  const specRows = listProjectSpecs(db, projectId).filter(scope.seesSpec);

  const contractRows = !scope.canReadContracts ? [] : db
    .prepare(
      `SELECT * FROM api_contracts
       WHERE project_id = ? AND status = 'published' AND (? IS NULL OR requirement_id IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId, scopeJson, scopeJson) as unknown as ContractRow[];

  const openStatuses = getOpenDevIssueStatuses(db, projectId);
  const issueRows = !scope.canReadIssues ? [] : db
    .prepare(
      `SELECT * FROM dev_issues
       WHERE project_id = ? AND status IN (${openStatuses.map(() => '?').join(', ')})
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId, ...openStatuses) as unknown as DevIssueRow[];

  const fieldRegistry = specRows
    .filter(s => s.kind === 'field_constraint')
    .map(s => {
      const obj = parseJsonObject(s.value_json);
      return {
        id: s.id,
        key: s.key,
        label: s.label,
        ...obj,
        updatedAt: s.updated_at
      };
    });

  const specialSpecs = specRows
    .filter(s => s.kind === 'special_spec')
    .map(s => {
      const obj = parseJsonObject(s.value_json);
      return {
        id: s.id,
        key: s.key,
        label: s.label,
        category: typeof obj.category === 'string' ? obj.category : 'general',
        markdown: typeof obj.markdown === 'string' ? obj.markdown : '',
        enabled: obj.enabled !== false,
        updatedAt: s.updated_at
      };
    })
    .filter(s => s.enabled && s.markdown.trim().length > 0);

  // v2.7.6: the keys this project accepts, so agents stop guessing status / category values.
  const vocabulary = {
    requirementStatuses: listEnabledProjectStatuses(db, projectId, 'requirement'),
    pageStatuses: listEnabledProjectStatuses(db, projectId, 'page'),
    devIssueStatuses: listEnabledDictionaryKeys(db, projectId, 'devIssueStatuses'),
    devIssueCategories: listEnabledDictionaryKeys(db, projectId, 'devIssueCategories'),
    pageChangeRoles: listEnabledDictionaryKeys(db, projectId, 'pageChangeRoles'),
    priorities: listEnabledDictionaryKeys(db, projectId, 'priorities'),
    // v2.7.11 governance vocabulary: risk-flag keys, model tiers, checklist and breaker actions.
    ...buildGovernanceVocabulary(db, projectId)
  };

  const pinnedDesignRefs = searchDesignReferences(db, { projectId, pinnedOnly: true, limit: 10 }).items.map(item => ({
    id: item.id,
    title: item.title,
    categoryZh: item.categoryZh || item.category || '',
    summary: item.summary || ''
  }));

  return {
    vocabulary,
    project: {
      id: project.id,
      slug: project.slug,
      name: project.name,
      company: project.company,
      summary: project.summary,
      brandColor: project.brand_color,
      publicDomain: project.public_domain,
      updatedAt: project.updated_at
    },
    endpoints: endpoints.map(ep => ({
      id: ep.id,
      code: ep.code,
      name: ep.name,
      kind: ep.kind,
      ...(ep.tech_stack?.trim() ? { techStack: ep.tech_stack.trim() } : {}),
      status: ep.status
    })),
    endpointStyleKits: loadProjectEndpointStyleKits(db, projectId).map(k => ({
      endpointId: k.endpoint.id,
      endpointCode: k.endpoint.code,
      endpointName: k.endpoint.name,
      presetKey: k.styleKit.presetKey,
      tokens: k.styleKit.tokens,
      componentNotes: k.styleKit.componentNotes,
      mcpGuide: k.mcpGuide,
      designMdUrl: `/api/projects/${projectId}/endpoints/${k.endpoint.id}/design.md`
    })),
    ...(pinnedDesignRefs.length > 0 ? { pinnedDesignRefs } : {}),
    workbenchStandards: workbenchStandardsForAgents(db, { externalDev: true }),
    specs: specRows.map(s => ({
      id: s.id,
      kind: s.kind,
      key: s.key,
      label: s.label,
      value: safeParseJson(s.value_json),
      updatedAt: s.updated_at
    })),
    fieldRegistry,
    specialSpecs,
    ...snapshotFields,
    confirmedRequirements: confirmedRequirements.map(req => ({
      ...req,
      acceptanceCriteria: readAcceptanceItems(db, projectId, req.id),
      trackingEvents: listTrackingEvents(db, projectId, { requirementId: req.id })
    })),
    requirementFlows,
    publishedContracts: contractRows
      .filter(c => !allowed || !c.requirement_id || allowed.has(c.requirement_id)).map(mapContractRow),
    openIssues: issueRows
      .filter(scope.seesIssue).map(mapDevIssueRow)
  };
}
