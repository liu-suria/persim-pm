import { snapshotRows } from '../review/snapshot-rows.js';
import { activeReviewSnapshot, snapshotDocument, snapshotFile } from '../review/snapshot-content.js';
import { readReviewStoryboard } from '../review/storyboard.js';
import type { ReleaseMilestone } from '../review/confirmed-release.js';
import { runTransaction } from '../../db/connection.js';
import { pageInScope, specInScope } from './content-scope.js';
import { canAccessIssue } from '../review/target-scope.js';
import { resolveDevToken } from './token-access.js';
import { listProjectSpecs } from '../../db/project-specs.js';
import { workbenchStandardsForAgents } from '../workbench-standards/standards.js';
import { safeParseJson } from '../../utils/json.js';
import { listEnabledDictionaryKeys } from '../project-config/dictionaries.js';
import { listEnabledProjectStatuses } from '../project-config/status-config.js';
import { ensureDevIssueCategory } from '../project-config/dictionaries.js';
import type { RolePermissionSet } from '../project-config/permissions.js';
import { applyReviewStatusChange, memberStatusDenial } from '../project-config/status-service.js';
import { getOpenDevIssueStatuses, isValidDevIssueCategory, isValidDevIssueStatus } from '../project-config/dictionaries.js';
import { workbenchVersion } from '../../version.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { activeProjectRiskFlags, buildGovernanceVocabulary, projectRiskFlagMeta } from '../ai-governance/risk-flags.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import {
  getProjectStatusLabel,
  isValidProjectStatus,
  REQUIREMENT_LIFECYCLE_MAP
} from '../project-config/status-config.js';
import { loadProjectEndpointStyleKits } from '../templates/endpoint-style-kits.js';
import {
  evaluateContractAlignmentAndDiff,
  mapContractRow,
  mapDevIssueRow,
  parseOpenApiSpec,
  serializeContractSummaryPayload,
  savePublishedContractAck,
  VALID_CONTRACT_STATUSES,
  VALID_ISSUE_STATUSES,
  type ContractRow,
  type DevIssueRow
} from './routes.js';

export interface AuthenticatedDevToken {
  id: string;
  projectId: string;
  label: string;
  track: 'frontend' | 'backend' | 'fullstack' | 'product';
  tokenPrefix: string;
  memberPermissions?: RolePermissionSet;
  allowedRequirementIds?: Set<string> | null;
  canViewPrd?: boolean;
  canViewContracts?: boolean;
  canViewDevIssues?: boolean;
}

export type DevAuthResult =
  | { ok: true; token: AuthenticatedDevToken }
  | { ok: false; statusCode: 401 | 403; error: string };

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export const DEV_MCP_TOOLS = [
  {
    name: 'get_dev_handoff',
    description:
      'Fetch PRDs and complete page packages from the active confirmed release, or confirmed milestones before release, project specs, endpoints, published API contracts, and open dev issues for this project. Pass optional requirementId (requirement ID or code like GM-008) to filter for a single requirement.',
    inputSchema: {
      type: 'object',
      properties: {
        requirementId: {
          type: 'string',
          description: 'Optional requirement ID or code (e.g. GM-008) to filter the handoff payload'
        }
      }
    }
  },
  {
    name: 'get_requirement_spec',
    description:
      'Fetch PRD markdown and prototype pages from the active confirmed release (confirmed milestones before release), published OpenAPI contracts, and open dev issues for a specific requirement (by ID or code like GM-008).',
    inputSchema: {
      type: 'object',
      properties: {
        requirementId: {
          type: 'string',
          description: 'Requirement ID or code (e.g. GM-008)'
        }
      },
      required: ['requirementId']
    }
  },
  {
    name: 'update_dev_status',
    description:
      'Update the development/QA review status of a requirement or prototype page (e.g. ready, in_progress, queued, testing, defect, retest, regression, done).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['requirement', 'page'],
          description: 'Target entity kind: requirement or page'
        },
        id: {
          type: 'string',
          description: 'Requirement/Page ID or code (e.g. GM-008 or OP-SETTLE-LIST)'
        },
        status: {
          type: 'string',
          description:
            'New status key. Use a key from the handoff `vocabulary.pageStatuses` / `vocabulary.requirementStatuses` (project-configured; disabled or role-restricted keys are rejected).'
        }
      },
      required: ['kind', 'id', 'status']
    }
  },
  {
    name: 'update_dev_progress',
    description:
      'Report R&D development/testing progress by updating a requirement or page status (e.g. in_progress, done) with optional note, git branch, or previewUrl. Strictly updates status only; never modifies PRD or prototype content.',
    inputSchema: {
      type: 'object',
      properties: {
        entityType: {
          type: 'string',
          enum: ['requirement', 'page'],
          description: 'Target entity type: requirement or page'
        },
        entityId: {
          type: 'string',
          description: 'Target requirement or page ID (optional if code is provided)'
        },
        code: {
          type: 'string',
          description: 'Target requirement or page code, e.g. GM-008 or OP-SETTLE-LIST (optional if entityId is provided)'
        },
        status: {
          type: 'string',
          description: 'New status key from handoff vocabulary (e.g. in_progress, testing, done)'
        },
        note: {
          type: 'string',
          description: 'Optional progress note'
        },
        branch: {
          type: 'string',
          description: 'Optional git branch name'
        },
        previewUrl: {
          type: 'string',
          description: 'Optional preview or staging URL'
        }
      },
      required: ['entityType', 'status']
    }
  },
  {
    name: 'publish_contract',
    description: 'Publish an OpenAPI JSON or YAML contract for this project (auto-checks alignment against project field constraints and computes semantic diff).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Contract title' },
        specText: { type: 'string', description: 'OpenAPI JSON or YAML document' },
        format: { type: 'string', enum: ['json', 'yaml'], description: 'Optional format override' },
        version: { type: 'string', description: 'Semantic version (default 1.0.0)' },
        requirementId: { type: 'string', description: 'Optional linked requirement ID' }
      },
      required: ['title', 'specText']
    }
  },
  {
    name: 'ack_contract',
    description: 'Acknowledge that frontend/QA has consumed a published OpenAPI contract version.',
    inputSchema: {
      type: 'object',
      properties: {
        contractId: { type: 'string', description: 'API contract ID' },
        specHash: { type: 'string', description: 'Fingerprint returned with the viewed contract' },
        expectedVersion: { type: 'string', description: 'Published version seen by the client' },
        note: { type: 'string', description: 'Optional consumption note' }
      },
      required: ['contractId', 'expectedVersion', 'specHash']
    }
  },
  {
    name: 'list_dev_issues',
    description: 'List developer collaboration issues for this project.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter' },
        requirementId: { type: 'string' },
        contractId: { type: 'string' },
        toTrack: { type: 'string', description: 'Optional target track filter (product, frontend, backend, fullstack)' }
      }
    }
  },
  {
    name: 'report_dev_issue',
    description: 'Report a new collaboration issue for this project (fromTrack is derived automatically from your token).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Issue title' },
        description: { type: 'string', description: 'Detailed description' },
        toTrack: { type: 'string', description: 'Target track (default: product)' },
        category: { type: 'string', description: 'Use vocabulary.devIssueCategories. A new category on creation is registered in the project dictionary. Default: clarification.' },
        requirementId: { type: 'string' },
        contractId: { type: 'string' },
        pageId: { type: 'string' }
      },
      required: ['title']
    }
  },
  {
    name: 'update_dev_issue',
    description: 'Update status or add a reply to an existing dev issue in this project.',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string', description: 'Dev issue ID' },
        status: {
          type: 'string',
          description:
            'Dev issue status key; allowed keys are listed in the handoff `vocabulary.devIssueStatuses` (built-in: open / triaged / in_progress / resolved / closed). Invalid keys are rejected.'
        },
        reply: { type: 'string', description: 'Reply message' },
        toTrack: { type: 'string' },
        category: { type: 'string' }
      },
      required: ['issueId']
    }
  }
] as const;

export function extractBearerToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (auth && typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const headerToken = request.headers['x-dev-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const query = request.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.trim()) {
    return query.token.trim();
  }
  return null;
}

export function authenticateDevToken(db: DatabaseSync, request: FastifyRequest): DevAuthResult {
  const rawToken = extractBearerToken(request);
  if (!rawToken) {
    return { ok: false, statusCode: 401, error: 'Authorization: Bearer <dev_token> is required' };
  }

  const row = resolveDevToken(db, rawToken);
  if (!row) {
    return { ok: false, statusCode: 401, error: 'Invalid or revoked dev token' };
  }

  // Hard Project Pinning on Formal Review Site Host
  if (request.reviewSiteProjectId && row.projectId !== request.reviewSiteProjectId) {
    return {
      ok: false,
      statusCode: 403,
      error: '当前研发令牌无权访问此项目域名'
    };
  }

  db.prepare('UPDATE dev_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id);

  return {
    ok: true,
    token: row
  };
}

export { safeParseJson } from '../../utils/json.js';

/**
 * Strictly confirmed-only handoff payload for a single project.
 * NEVER reads from `working_drafts` — zero draft leakage.
 */
export function buildConfirmedDevHandoff(db: DatabaseSync, projectId: string, token?: AuthenticatedDevToken, requirementFilter = '') {
  const riskMeta = projectRiskFlagMeta(db, projectId);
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

  const snapshot = activeReviewSnapshot(db, projectId);
  const frozenPackages = snapshot?.manifest.confirmedOnly === true;
  const frozenReqs = snapshot && snapshotRows(snapshot, 'requirements');
  const frozenPages = snapshot && snapshotRows(snapshot, 'pages');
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

  let allowed = token?.allowedRequirementIds;
  if (requirementFilter) {
    const selected = frozenReqs ? frozenReqs.find(r => [r.id,r.code].some(key => String(key).toLowerCase() === requirementFilter.toLowerCase())) :
      db.prepare(`SELECT id FROM requirements WHERE project_id=? AND deleted_at IS NULL
      AND (id=? COLLATE NOCASE OR code=? COLLATE NOCASE)`).get(projectId, requirementFilter, requirementFilter);
    const standaloneOwner = frozenPages?.find(p => p.requirement_id === requirementFilter)?.requirement_id;
    const id = String(selected?.id ?? standaloneOwner ?? '');
    allowed = new Set(id && (!allowed || allowed.has(id)) ? [id] : []);
  }
  const scopeJson = allowed ? JSON.stringify([...allowed]) : null;
  const specRows = listProjectSpecs(db, projectId).filter(s => !token || specInScope(db, token, s));

  // Strictly confirmed requirements (confirmed_version > 0) + latest confirmed PRD milestone ONLY
  const reqRows = (frozenReqs ?? db
    .prepare(
      `SELECT id, endpoint_id, code, title, status, priority, doc_mode, risk_flags_json, summary, confirmed_version, confirmed_at
       FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL AND (confirmed_version > 0 OR doc_mode = 'quick_spec')
         AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))
       ORDER BY code ASC`
    )
    .all(projectId, scopeJson, scopeJson)) as Array<{
    id: string;
    endpoint_id: string | null;
    code: string;
    title: string;
    status: string;
    priority: string;
    doc_mode: string;
    risk_flags_json?: string;
    summary: string;
    confirmed_version: number;
    confirmed_at: string | null;
  }>;

  // Strictly confirmed pages (confirmed_version > 0) + latest confirmed page HTML milestone ONLY
  const pageRows = (frozenPages?.filter(p => !allowed || allowed.has(String(p.requirement_id))) ?? db
    .prepare(
      `SELECT id, requirement_id, endpoint_id, code, legacy_code, change_role, change_note, spec_md, title, entry_file, menu_path, canonical_key, source_page_id, confirmed_version, confirmed_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL AND confirmed_version > 0 AND (? IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY code ASC`
    )
    .all(projectId, scopeJson, scopeJson)) as Array<{
    id: string;
    requirement_id: string;
    entries?: unknown;
    packagePaths?: string[];
    endpoint_id: string | null;
    code: string;
    legacy_code: string;
    change_role: string;
    change_note: string;
    spec_md: string;
    title: string;
    entry_file: string;
    menu_path: string;
    canonical_key: string;
    source_page_id: string | null;
    confirmed_version: number;
    confirmed_at: string | null;
  }>;

  function milestones(type: 'page_html' | 'requirement_prd', rows: Array<{ id: string; confirmed_version: number }>) {
    if (snapshot && frozenPackages) {
      const kind = type === 'page_html' ? 'pages' : 'requirements';
      const source = kind === 'pages' ? frozenPages! : frozenReqs!;
      return new Map(source.filter(r => !allowed || allowed.has(String(kind === 'pages' ? r.requirement_id : r.id))).map(r => {
        const meta = r.releaseMilestone as ReleaseMilestone;
        const content = kind === 'requirements' && token?.canViewPrd === false ? '' :
          snapshotDocument(db, projectId, snapshot, kind, String(r.id));
        return [String(r.id), {...meta, content}];
      }));
    }
    // Legacy snapshots predate package capture. Stay on the versions in their manifest
    // and read their confirmed milestones, even if a newer version exists in the workbench.
    const versions = JSON.stringify(rows.filter(row => row.confirmed_version > 0).map(row => [row.id, row.confirmed_version]));
    const selected = db.prepare(`SELECT m.entity_id, m.id, m.version, m.label, m.note,
      CASE WHEN ? THEN m.content ELSE '' END AS content, m.content_hash, m.confirmed_by, m.confirmed_at
      FROM json_each(?) j JOIN milestones m ON m.entity_id=json_extract(j.value,'$[0]')
        AND m.version=json_extract(j.value,'$[1]') AND m.project_id=? AND m.entity_type=?`)
      .all(Number(type === 'page_html' || token?.canViewPrd !== false), versions, projectId, type) as Array<{
        entity_id: string; id: string; version: number; label: string; note: string;
        content: string; content_hash: string; confirmed_by: string; confirmed_at: string;
      }>;
    return new Map(selected.map(row => [row.entity_id, row]));
  }
  const prdMilestones = milestones('requirement_prd', reqRows);
  const pageMilestones = milestones('page_html', pageRows);
  const confirmedPagesByReq = new Map<string, Array<Record<string, unknown>>>();
  const visiblePageIds = new Set(pageRows.map(p => p.id));
  for (const pg of pageRows) {
    const ms = pageMilestones.get(pg.id);
    if (!ms) continue;
    const list = confirmedPagesByReq.get(pg.requirement_id) ?? [];
    list.push({
      id: pg.id,
      requirementId: pg.requirement_id,
      code: pg.code,
      ...(pg.legacy_code ? { legacyCode: pg.legacy_code } : {}),
      title: pg.title,
      endpointId: pg.endpoint_id,
      entryFile: pg.entry_file,
      menuPath: pg.menu_path || '',
      canonicalKey: pg.canonical_key || '',
      sourcePageId: pg.source_page_id && (!token || pageInScope(db, token, pg.source_page_id)) ? pg.source_page_id : null,
      changeRole: pg.change_role || 'new',
      currentMetadata: {
        source: snapshot ? 'snapshot' : 'current_page', code: pg.code, title: pg.title, menuPath: pg.menu_path || '',
        changeNote: pg.change_note || '', specMd: pg.spec_md || ''
      },
      ...(snapshot && frozenPackages ? {entries: pg.entries, files: (pg.packagePaths ?? []).filter(path => {
        const owner = /^pages\/([^/]+)\//.exec(path)?.[1];
        return !owner || !allowed || visiblePageIds.has(owner);
      }).map(path => ({path, base64:snapshotFile(db, snapshot.id, 'assets/' + path)!.toString('base64')}))} : {}),
      confirmedVersion: Number(ms.version),
      confirmedAt: ms.confirmed_at,
      milestone: {
        id: ms.id,
        version: Number(ms.version),
        label: ms.label,
        note: ms.note,
        contentHash: ms.content_hash,
        confirmedBy: ms.confirmed_by,
        confirmedAt: ms.confirmed_at,
        html: ms.content
      }
    });
    confirmedPagesByReq.set(pg.requirement_id, list);
  }

  const confirmedRequirements = reqRows.filter(r => !allowed || allowed.has(r.id))
    .map(r => {
      const ms = prdMilestones.get(r.id);
      if (!ms && !(r.doc_mode === 'quick_spec' && confirmedPagesByReq.has(r.id))) return null;
      const riskFlags = activeProjectRiskFlags(db, projectId, r.risk_flags_json);
      const deepAuditChecks = riskFlags.flatMap(f => riskMeta[f]?.deepChecks ?? []);
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        priority: r.priority,
        docMode: r.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
        riskFlags,
        ...(deepAuditChecks.length > 0 ? { deepAuditChecks } : {}),
        endpointId: r.endpoint_id,
        summary: r.summary,
        confirmedVersion: ms?.version ?? 0,
        confirmedAt: ms?.confirmed_at ?? null,
        prdApplicable: r.doc_mode !== 'quick_spec' || Boolean(ms),
        milestone: ms ? {
          id: ms.id,
          version: Number(ms.version),
          label: ms.label,
          note: ms.note,
          contentHash: ms.content_hash,
          confirmedBy: ms.confirmed_by,
          confirmedAt: ms.confirmed_at,
          prdMarkdown: token?.canViewPrd === false ? '' : ms.content
        } : null,
        pages: confirmedPagesByReq.get(r.id) ?? []
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const contractRows = db
    .prepare(
      `SELECT * FROM api_contracts
       WHERE project_id = ? AND status = 'published' AND (? IS NULL OR requirement_id IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId, scopeJson, scopeJson) as unknown as ContractRow[];

  const openStatuses = getOpenDevIssueStatuses(db, projectId);
  const issueRows = db
    .prepare(
      `SELECT * FROM dev_issues
       WHERE project_id = ? AND status IN (${openStatuses.map(() => '?').join(', ')})
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId, ...openStatuses) as unknown as DevIssueRow[];

  const fieldRegistry = specRows
    .filter(s => s.kind === 'field_constraint')
    .map(s => {
      const parsed = safeParseJson(s.value_json);
      const obj =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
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
      const parsed = safeParseJson(s.value_json);
      const obj =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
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
      mcpGuide: k.mcpGuide
    })),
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
    ...(snapshot ? {snapshot: {id:snapshot.id, versionLabel:snapshot.versionLabel},
      // Project-level scripts, styles and data shared by every page: sent once, not inside each page.
      ...(frozenPackages && pageRows.length ? {sharedFiles: (snapshot.manifest.sharedPaths ?? []).map(path =>
        ({path, base64:snapshotFile(db, snapshot.id, 'assets/' + path)!.toString('base64')}))} : {}),
      standalonePages: [...confirmedPagesByReq].filter(([id]) => !reqRows.some(r => r.id === id)).flatMap(([,pages]) => pages)} : {}),
    confirmedRequirements,
    requirementFlows: (() => {
      const reqIdSet = new Set(confirmedRequirements.map(r => r.id));
      const board = readReviewStoryboard(db, projectId, snapshot, allowed ?? null);
      return board.requirementFlows.filter(f => !requirementFilter.trim() || reqIdSet.has(f.requirementId));
    })(),
    publishedContracts: token?.canViewContracts === false ? [] : contractRows
      .filter(c => !allowed || !c.requirement_id || allowed.has(c.requirement_id)).map(mapContractRow),
    openIssues: token?.canViewDevIssues === false ? [] : issueRows
      .filter(issue => !allowed || canAccessIssue(db, projectId, { allowedRequirementIds: allowed, publishedPageIds: null }, issue)).map(mapDevIssueRow)
  };
}

export function publishProjectContract(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: {
    requirementId?: string | null;
    title?: string;
    format?: 'json' | 'yaml';
    specText?: string;
    version?: string;
    status?: 'draft' | 'published' | 'deprecated';
  }
): { ok: true; contract: ReturnType<typeof mapContractRow> } | { ok: false; statusCode: number; error: string } {
  const title = String(body.title ?? '').trim();
  const specText = String(body.specText ?? '');
  if (!title) {
    return { ok: false, statusCode: 400, error: 'Contract title is required' };
  }
  if (!specText.trim()) {
    return { ok: false, statusCode: 400, error: 'Contract specText is required' };
  }

  const requirementId =
    typeof body.requirementId === 'string' && body.requirementId.trim()
      ? body.requirementId.trim()
      : null;
  if (token.canViewContracts === false || (token.allowedRequirementIds && (!requirementId || !token.allowedRequirementIds.has(requirementId)))) {
    return { ok: false, statusCode: 403, error: '该接口契约超出当前令牌的授权范围' };
  }
  if (requirementId) {
    const reqExists = db
      .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(requirementId, token.projectId) as { id: string } | undefined;
    if (!reqExists) {
      return { ok: false, statusCode: 404, error: 'Requirement not found in this project' };
    }
  }

  const format: 'json' | 'yaml' =
    body.format === 'yaml' || body.format === 'json'
      ? body.format
      : specText.trim().startsWith('{')
        ? 'json'
        : 'yaml';

  const parsed = parseOpenApiSpec(specText, format);
  if (!parsed.ok) {
    return { ok: false, statusCode: 400, error: parsed.error };
  }

  const version = String(body.version ?? '1.0.0').trim() || '1.0.0';
  const status: 'draft' | 'published' | 'deprecated' =
    body.status && VALID_CONTRACT_STATUSES.includes(body.status) ? body.status : 'published';
  const id = createId('ctr');
  const ts = nowIso();
  const prevRow = db
    .prepare(
      `SELECT * FROM api_contracts
       WHERE project_id = ? AND (title = ? OR (? IS NOT NULL AND requirement_id = ?))
         AND (? IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY updated_at DESC, id DESC LIMIT 1`
    )
    .get(token.projectId, title, requirementId, requirementId, token.allowedRequirementIds ? 1 : null, JSON.stringify([...(token.allowedRequirementIds ?? [])])) as unknown as ContractRow | undefined;
  const previousOperations = prevRow ? mapContractRow(prevRow).pathsSummary : undefined;
  const { alignment, diff } = evaluateContractAlignmentAndDiff(
    db,
    token.projectId,
    specText,
    format,
    parsed.pathsSummary,
    previousOperations
  );
  const pathsSummaryJson = serializeContractSummaryPayload(
    parsed.pathsSummary,
    alignment,
    diff,
    []
  );

  db.prepare(
    `INSERT INTO api_contracts (
       id, project_id, requirement_id, title, version, format, status,
       spec_text, endpoint_count, paths_summary_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    token.projectId,
    requirementId,
    title,
    version,
    format,
    status,
    specText,
    parsed.endpointCount,
    pathsSummaryJson,
    ts,
    ts
  );

  logAudit(db, {
    projectId: token.projectId,
    actor: `dev:${token.track}:${token.label}`,
    action: 'dev_gateway.contract_published',
    entityType: 'api_contract',
    entityId: id,
    payload: {
      title,
      version,
      format,
      status,
      endpointCount: parsed.endpointCount,
      alignmentStatus: alignment.status,
      breakingCount: diff.breaking.length
    }
  });

  const row = db.prepare('SELECT * FROM api_contracts WHERE id = ?').get(id) as unknown as ContractRow;
  return { ok: true, contract: mapContractRow(row) };
}

export function ackProjectContract(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  contractId: string,
  expectedVersion: unknown,
  specHash: unknown,
  note?: string
): { ok: true; contract: ReturnType<typeof mapContractRow> } | { ok: false; statusCode: number; error: string } {
  const existing = db
    .prepare('SELECT * FROM api_contracts WHERE id = ? AND project_id = ?')
    .get(contractId, token.projectId) as unknown as ContractRow | undefined;
  if (!existing) {
    return { ok: false, statusCode: 404, error: 'API contract not found in this project' };
  }

  if (token.canViewContracts === false || (token.allowedRequirementIds && existing.requirement_id && !token.allowedRequirementIds.has(existing.requirement_id))) {
    return { ok: false, statusCode: 403, error: '该接口契约超出当前令牌的授权范围' };
  }
  const mapped = mapContractRow(existing);
  const actor = `dev:${token.track}:${token.label}`;
  const ackedAt = nowIso();
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : undefined;
  const filteredAcks = mapped.acks.filter(
    a => !(a.actor === actor && a.version === existing.version)
  );
  const nextAcks = [
    {
      track: token.track,
      actor,
      version: existing.version,
      specHash: mapped.specHash,
      createdAt: ackedAt,
      ...(cleanNote ? { note: cleanNote } : {})
    },
    ...filteredAcks
  ].slice(0, 50);

  const payloadJson = serializeContractSummaryPayload(
    mapped.pathsSummary,
    mapped.alignment,
    mapped.diff,
    [...nextAcks, ...mapped.staleAcks]
  );
  const saved = savePublishedContractAck(db, existing, expectedVersion, specHash, payloadJson, ackedAt);
  if (!saved.ok) return saved;

  logAudit(db, {
    projectId: token.projectId,
    actor,
    action: 'dev_gateway.contract_acked',
    entityType: 'api_contract',
    entityId: existing.id,
    payload: { version: existing.version, note: cleanNote }
  });

  return saved;
}

export function listProjectDevIssues(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  filters: { status?: string; requirementId?: string; contractId?: string; toTrack?: string }
) {
  const clauses = ['project_id = ?'];
  if (token.canViewDevIssues === false) return [];
  const params: string[] = [token.projectId];
  if (filters.status) {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters.requirementId) {
    clauses.push('requirement_id = ?');
    params.push(filters.requirementId);
  }
  if (filters.contractId) {
    clauses.push('contract_id = ?');
    params.push(filters.contractId);
  }
  if (filters.toTrack) {
    clauses.push('to_track = ?');
    params.push(filters.toTrack);
  }

  const rows = db
    .prepare(`SELECT * FROM dev_issues WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
    .all(...params) as unknown as DevIssueRow[];
  return rows.filter(issue => canAccessIssue(db, token.projectId,
    { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null }, issue)).map(mapDevIssueRow);
}

export function createProjectDevIssue(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: {
    requirementId?: string | null;
    contractId?: string | null;
    pageId?: string | null;
    toTrack?: string;
    category?: string;
    title?: string;
    description?: string;
  }
): { ok: true; issue: ReturnType<typeof mapDevIssueRow>; notificationCreated: boolean } | { ok: false; statusCode: number; error: string } {
  const title = String(body.title ?? '').trim();
  if (!title) {
    return { ok: false, statusCode: 400, error: 'Issue title is required' };
  }

  if (token.canViewDevIssues === false || !canAccessIssue(db, token.projectId,
    { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null },
    { requirement_id: body.requirementId ?? null, page_id: body.pageId ?? null, contract_id: body.contractId ?? null, work_order_id: null })) {
    return { ok: false, statusCode: 403, error: '该研发问题超出当前令牌的授权范围' };
  }
  return runTransaction(db, () => {
    const id = createId('iss');
    const ts = nowIso();
    const fromTrack = token.track;
    const toTrack = String(body.toTrack ?? 'product').trim() || 'product';
    const category = ensureDevIssueCategory(db, token.projectId, String(body.category ?? 'clarification'));
    const description = String(body.description ?? '').trim();

    db.prepare(
      `INSERT INTO dev_issues (
         id, project_id, requirement_id, contract_id, page_id, work_order_id,
         from_track, to_track, category, title, description, reply, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, '', 'open', ?, ?)`
    ).run(
      id,
      token.projectId,
      body.requirementId ?? null,
      body.contractId ?? null,
      body.pageId ?? null,
      fromTrack,
      toTrack,
      category,
      title,
      description,
      ts,
      ts
    );

    logAudit(db, {
      projectId: token.projectId,
      actor: `dev:${token.track}:${token.label}`,
      action: 'dev_gateway.issue_created',
      entityType: 'dev_issue',
      entityId: id,
      payload: { fromTrack, toTrack, category, title }
    });
    const notification = dispatchRoutedNotification(db, { projectId: token.projectId, eventKey: 'dev_issue_created',
      notificationType: 'dev_issue.created', title: '新研发协同问题：' + title,
      body: description || `${fromTrack} → ${toTrack} (${category})`, targetTab: 'dev-collab', targetId: id,
      entityType: body.requirementId ? 'requirement' : body.pageId ? 'page' : '', entityId: body.requirementId || body.pageId || null
    });

    const row = db.prepare('SELECT * FROM dev_issues WHERE id = ?').get(id) as unknown as DevIssueRow;
    return { ok: true as const, issue: mapDevIssueRow(row), notificationCreated: Boolean(notification) };
  });
}

export function updateProjectDevIssue(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  issueId: string,
  body: {
    status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
    reply?: string;
    toTrack?: string;
    category?: string;
  }
): { ok: true; issue: ReturnType<typeof mapDevIssueRow> } | { ok: false; statusCode: number; error: string } {
  const existing = db
    .prepare('SELECT * FROM dev_issues WHERE id = ? AND project_id = ?')
    .get(issueId, token.projectId) as unknown as DevIssueRow | undefined;
  if (!existing) {
    return { ok: false, statusCode: 404, error: 'Dev issue not found' };
  }

  if (token.canViewDevIssues === false || !canAccessIssue(db, token.projectId,
    { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null }, existing)) {
    return { ok: false, statusCode: 403, error: '该研发问题超出当前令牌的授权范围' };
  }
  const updates: string[] = [];
  const params: string[] = [];

  if (body.status !== undefined) {
    const nextStatus = String(body.status).trim();
    if (!isValidDevIssueStatus(db, token.projectId, nextStatus)) {
      return { ok: false, statusCode: 400, error: `Invalid dev issue status: ${body.status}` };
    }
    updates.push('status = ?');
    params.push(nextStatus.slice(0, 32));
  }
  if (typeof body.reply === 'string') {
    updates.push('reply = ?');
    params.push(body.reply.trim());
  }
  if (typeof body.toTrack === 'string' && body.toTrack.trim()) {
    updates.push('to_track = ?');
    params.push(body.toTrack.trim());
  }
  if (typeof body.category === 'string' && body.category.trim()) {
    updates.push('category = ?');
    const category = body.category.trim();
    if (category !== existing.category && !isValidDevIssueCategory(db, token.projectId, category)) {
      return { ok: false, statusCode: 400, error: '请选择项目启用的问题分类' };
    }
    params.push(category);
  }

  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowIso(), existing.id);
    db.prepare(`UPDATE dev_issues SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    logAudit(db, {
      projectId: token.projectId,
      actor: `dev:${token.track}:${token.label}`,
      action: 'dev_gateway.issue_updated',
      entityType: 'dev_issue',
      entityId: existing.id,
      payload: { status: body.status, category: body.category, toTrack: body.toTrack, replyChanged: body.reply !== undefined }
    });
  }

  const row = db.prepare('SELECT * FROM dev_issues WHERE id = ?').get(existing.id) as unknown as DevIssueRow;
  return { ok: true, issue: mapDevIssueRow(row) };
}

export const VALID_DEV_STATUSES = [
  'draft',
  'organizing',
  'designing',
  'ready',
  'in_progress',
  'queued',
  'testing',
  'defect',
  'retest',
  'regression',
  'accepting',
  'done',
  'deprecated'
] as const;

export function updateEntityDevStatus(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: { kind?: string; id?: string; status?: string }
): { ok: true; kind: string; id: string; code: string; reviewStatus: string } | { ok: false; statusCode: number; error: string } {
  const kind = body.kind === 'page' ? 'page' : body.kind === 'requirement' ? 'requirement' : '';
  const targetQuery = String(body.id ?? '').trim();
  const status = String(body.status ?? '').trim();

  if (!kind) {
    return { ok: false, statusCode: 400, error: 'kind must be "requirement" or "page"' };
  }
  if (!targetQuery) {
    return { ok: false, statusCode: 400, error: 'id (ID or code) is required' };
  }
  if (!isValidProjectStatus(db, token.projectId, kind, status)) {
    return { ok: false, statusCode: 400, error: `Invalid dev status: ${status}` };
  }

  const denial = memberStatusDenial(db, token.projectId, kind, status, token.memberPermissions);
  if (denial) return { ok: false, statusCode: 403, error: denial };

  const table = kind === 'requirement' ? 'requirements' : 'pages';
  const existing = db
    .prepare(
      `SELECT id, code, title, review_status FROM ${table}
       WHERE project_id = ? AND deleted_at IS NULL AND (id = ? OR LOWER(code) = LOWER(?))
       LIMIT 1`
    )
    .get(token.projectId, targetQuery, targetQuery) as
    | { id: string; code: string; title: string; review_status: string }
    | undefined;

  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: `${kind === 'requirement' ? 'Requirement' : 'Page'} not found: ${targetQuery}`
    };
  }

  if (token.allowedRequirementIds && (kind === 'page' ? !pageInScope(db, token, existing.id) : !token.allowedRequirementIds.has(existing.id))) {
    return { ok: false, statusCode: 403, error: '目标超出当前令牌的授权范围' };
  }
  applyReviewStatusChange(db, {
    projectId: token.projectId,
    kind,
    target: existing,
    status,
    actor: `dev:${token.track}:${token.label}`,
    actorLabel: `研发协作 (${token.label})`,
    origin: 'dev_gateway'
  });

  return {
    ok: true,
    kind,
    id: existing.id,
    code: existing.code,
    reviewStatus: status
  };
}

export interface DevProgressReportBody {
  entityType?: string;
  entityId?: string;
  code?: string;
  status?: string;
  note?: string;
  branch?: string;
  previewUrl?: string;
}

export type DevProgressReportResult =
  | {
      ok: true;
      entityType: 'requirement' | 'page';
      entityId: string;
      code: string;
      title: string;
      previousStatus: string;
      status: string;
      note: string;
      updatedAt: string;
    }
  | { ok: false; statusCode: number; error: string };

export function reportEntityDevProgress(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: DevProgressReportBody
): DevProgressReportResult {
  const entityType =
    body.entityType === 'page'
      ? 'page'
      : body.entityType === 'requirement'
        ? 'requirement'
        : '';
  const entityIdQuery = typeof body.entityId === 'string' ? body.entityId.trim() : '';
  const codeQuery = typeof body.code === 'string' ? body.code.trim() : '';
  const status = typeof body.status === 'string' ? body.status.trim() : '';

  if (!entityType) {
    return { ok: false, statusCode: 400, error: 'entityType must be "requirement" or "page"' };
  }
  if (!entityIdQuery && !codeQuery) {
    return { ok: false, statusCode: 400, error: 'entityId or code is required' };
  }
  if (!status) {
    return { ok: false, statusCode: 400, error: 'status is required' };
  }
  if (!isValidProjectStatus(db, token.projectId, entityType, status)) {
    return { ok: false, statusCode: 400, error: `Invalid dev status: ${status}` };
  }

  const denial = memberStatusDenial(db, token.projectId, entityType, status, token.memberPermissions);
  if (denial) return { ok: false, statusCode: 403, error: denial };

  const table = entityType === 'requirement' ? 'requirements' : 'pages';
  let existing:
    | { id: string; code: string; title: string; review_status: string | null }
    | undefined;

  if (entityIdQuery) {
    existing = db
      .prepare(
        `SELECT id, code, title, review_status FROM ${table}
         WHERE project_id = ? AND deleted_at IS NULL AND id = ?
         LIMIT 1`
      )
      .get(token.projectId, entityIdQuery) as
      | { id: string; code: string; title: string; review_status: string | null }
      | undefined;
  }

  if (!existing && codeQuery) {
    existing = db
      .prepare(
        `SELECT id, code, title, review_status FROM ${table}
         WHERE project_id = ? AND deleted_at IS NULL AND LOWER(TRIM(code)) = LOWER(?)
         LIMIT 1`
      )
      .get(token.projectId, codeQuery) as
      | { id: string; code: string; title: string; review_status: string | null }
      | undefined;
  }

  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: `${entityType === 'requirement' ? 'Requirement' : 'Page'} not found: ${entityIdQuery || codeQuery}`
    };
  }

  if (token.allowedRequirementIds && (entityType === 'page' ? !pageInScope(db, token, existing.id) : !token.allowedRequirementIds.has(existing.id))) {
    return { ok: false, statusCode: 403, error: '目标超出当前令牌的授权范围' };
  }
  const rawNote = typeof body.note === 'string' ? body.note.trim() : '';
  const branch = typeof body.branch === 'string' ? body.branch.trim() : '';
  const previewUrl = typeof body.previewUrl === 'string' ? body.previewUrl.trim() : '';
  const noteParts: string[] = [];
  if (rawNote) noteParts.push(rawNote);
  if (branch) noteParts.push(`分支：${branch}`);
  if (previewUrl) noteParts.push(`预览：${previewUrl}`);
  const combinedNote = noteParts.join(' | ');

  const previousStatus = (existing.review_status || 'ready').trim();
  const tokenName = token.label?.trim() || 'dev-mcp';
  const actor = `dev:${token.track}:${tokenName}`;

  const changeResult = applyReviewStatusChange(db, {
    projectId: token.projectId,
    kind: entityType,
    target: existing,
    status,
    note: combinedNote || undefined,
    actor,
    actorLabel: `研发协作 (${tokenName})`,
    origin: 'dev_gateway'
  });

  logAudit(db, {
    projectId: token.projectId,
    actor,
    action: 'dev_gateway.progress_reported',
    entityType,
    entityId: existing.id,
    payload: {
      kind: entityType,
      code: existing.code,
      title: existing.title,
      from: previousStatus,
      to: status,
      previousStatus,
      reviewStatus: status,
      changed: changeResult.changed,
      ...(combinedNote ? { note: combinedNote } : {}),
      ...(branch ? { branch } : {}),
      ...(previewUrl ? { previewUrl } : {})
    }
  });

  const refreshed = db
    .prepare(`SELECT updated_at FROM ${table} WHERE id = ? AND project_id = ?`)
    .get(existing.id, token.projectId) as { updated_at: string } | undefined;
  const updatedAt = refreshed?.updated_at ?? nowIso();

  return {
    ok: true,
    entityType,
    entityId: existing.id,
    code: existing.code,
    title: existing.title,
    previousStatus,
    status,
    note: combinedNote,
    updatedAt
  };
}

export function mcpToolResult(data: unknown, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {})
  };
}
