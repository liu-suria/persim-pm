import { specInScope } from '../auth/content-scope.js';
import { reviewFlowRows, reviewLinkRows, reviewNotificationRows, visibleFlowRules, visibleNotifications, visiblePageLink } from '../page-graph/review-relations.js';
import { compareRequirementListOrder } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { type ContractRow, mapContractRow } from '../dev-collab/contract-service.js';
import { mapFlowRuleRow } from '../page-graph/flow-rules.js';
import { readReviewStoryboard } from '../flows/storyboard.js';
import { visibleReviewPages } from '../isolation/visible-pages.js';
import { listWorkbenchStandards } from '../workbench-standards/standards.js';
import { loadProjectDictionaries } from '../project-config/dictionaries.js';
import { loadProjectStatusConfigs } from '../project-config/status-config.js';
import { listProjectVersionsWithBindings } from '../versions/version-query.js';
import type { GuestSessionPayload } from '../review-access/guest-session.js';
import type { EnrichedMemberPermissions, resolveReviewActor } from '../review-access/review-actor.js';
import { loadPageEntries } from '../../utils/page-entries.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { type Snapshot } from './snapshot-content.js';
import { liveRequirementPageRefs, snapshotDocument } from '../review-access/snapshot-store.js';
import { parseJsonArray } from '../../utils/primitives.js';
import { parseJsonObject } from '../../utils/json.js';

export interface AssembleReviewDataParams {
  app: FastifyInstance;
  assetsRootDir: string;
  project: Record<string, unknown>;
  projectId: string;
  lite: boolean;
  snapshot: Snapshot | undefined;
  actorInfo: ReturnType<typeof resolveReviewActor>;
  guestSession: GuestSessionPayload | null;
  hidePrd: boolean;
  canViewStatusLogs: boolean;
  canViewContracts: boolean;
  /** v2.7.14: false for customers / guests — never fall back to unconfirmed working drafts. */
  allowDrafts: boolean;
}

export function assembleReviewDataPayload(params: AssembleReviewDataParams) {
  const {
    app,
    assetsRootDir,
    project,
    projectId,
    lite,
    snapshot,
    actorInfo,
    guestSession,
    hidePrd,
    canViewStatusLogs,
    canViewContracts,
    allowDrafts
  } = params;

  const catalog = snapshot?.manifest.catalog;
  const { memberPermissions, canChangeStatus, allowedRequirementIds } = actorInfo;
  const rawCatalogVersions = catalog?.versions;
  const allVersions = rawCatalogVersions
    ? (() => {
        const liveVersionRows = app.db
          .prepare(
            `SELECT id, status, planned_date, launched_date, updated_at
             FROM project_versions
             WHERE project_id = ?`
          )
          .all(projectId) as Array<{
          id: string;
          status: string;
          planned_date: string | null;
          launched_date: string | null;
          updated_at: string;
        }>;
        const liveVersionById = new Map(liveVersionRows.map(v => [String(v.id), v]));
        return rawCatalogVersions.map(v => {
          const live = liveVersionById.get(String(v.id));
          if (!live) return v;
          return {
            ...v,
            status: live.status,
            plannedDate: live.planned_date,
            launchedDate: live.launched_date,
            updatedAt: live.updated_at
          };
        });
      })()
    : listProjectVersionsWithBindings(app.db, projectId);

  const visibility = memberPermissions ?? guestSession;
  const versionKeys = visibility?.scopeType === 'version' ? new Set(visibility.scopeIds) : null;
  const scopedVersionIds = versionKeys
    ? new Set(allVersions.filter(v => versionKeys.has(v.id) || versionKeys.has(v.code)).map(v => v.id))
    : null;
  const scopedRequirementIds = allowedRequirementIds;

  const versions = scopedVersionIds
    ? allVersions.filter(v => scopedVersionIds.has(v.id))
    : scopedRequirementIds
      ? allVersions
          .map(v => ({
            ...v,
            requirementIds: v.requirementIds.filter(rid => scopedRequirementIds.has(rid))
          }))
          .filter(v => v.requirementIds.length > 0)
      : allVersions;

  const endpoints =
    catalog?.endpoints ??
    (app.db
      .prepare('SELECT * FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
      .all(projectId) as Array<Record<string, unknown>>);

  const allReqs = snapshot
    ? snapshotRows(snapshot, 'requirements')
    : (app.db
        .prepare('SELECT * FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC')
        .all(projectId) as Array<Record<string, unknown>>);
  const rawReqs = scopedRequirementIds
    ? allReqs.filter(r => scopedRequirementIds.has(String(r.id)))
    : allReqs;

  const rawPages = visibleReviewPages(app.db, projectId, snapshot, scopedRequirementIds);

  const rawMilestones = lite
    ? (app.db
        .prepare(
          `SELECT id, project_id, entity_type, entity_id, version, label, note, content_hash, confirmed_by, confirmed_at
           FROM milestones WHERE project_id = ? ORDER BY confirmed_at DESC, version DESC`
        )
        .all(projectId) as Array<Record<string, unknown>>)
    : (app.db
        .prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY confirmed_at DESC, version DESC')
        .all(projectId) as Array<Record<string, unknown>>);

  const latestMilestoneByEntity = new Map<string, Record<string, unknown>>();
  for (const ms of rawMilestones) {
    const key = `${ms.entity_type}:${ms.entity_id}`;
    if (!latestMilestoneByEntity.has(key)) {
      latestMilestoneByEntity.set(key, ms);
    }
  }

  const draftRows = !allowDrafts
    ? []
    : lite
    ? (app.db
        .prepare(
          `SELECT entity_type, entity_id, '' AS content, updated_at FROM working_drafts WHERE project_id = ? AND slot = 'current'`
        )
        .all(projectId) as Array<{ entity_type: string; entity_id: string; content: string; updated_at: string }>)
    : (app.db
        .prepare(
          `SELECT entity_type, entity_id, content, updated_at FROM working_drafts WHERE project_id = ? AND slot = 'current'`
        )
        .all(projectId) as Array<{ entity_type: string; entity_id: string; content: string; updated_at: string }>);
  const currentDraftByEntity = new Map<string, { content: string; updatedAt: string }>();
  for (const d of draftRows) {
    currentDraftByEntity.set(`${d.entity_type}:${d.entity_id}`, {
      content: d.content,
      updatedAt: d.updated_at
    });
  }
  if (allowDrafts) {
    const v2HeadRows = lite
      ? (app.db
          .prepare(`SELECT page_id, updated_at, NULL AS bytes FROM page_heads WHERE project_id = ?`)
          .all(projectId) as Array<{ page_id: string; updated_at: string; bytes: Uint8Array | null }>)
      : (app.db
          .prepare(
            `SELECT h.page_id, h.updated_at, b.bytes
             FROM page_heads h
             LEFT JOIN page_package_files f ON f.package_id = h.draft_package_id AND f.path = 'index.html'
             LEFT JOIN content_blobs b ON b.hash = f.blob_hash
             WHERE h.project_id = ?`
          )
          .all(projectId) as Array<{ page_id: string; updated_at: string; bytes: Uint8Array | null }>);
    const decoder = new TextDecoder();
    for (const h of v2HeadRows) {
      currentDraftByEntity.set(`page_html:${h.page_id}`, {
        content: h.bytes ? decoder.decode(h.bytes) : '',
        updatedAt: h.updated_at,
      });
    }
  }

  const liveStatuses = snapshot
    ? new Map(
        app.db
          .prepare(
            `SELECT 'requirement:' || id AS key, review_status, status FROM requirements WHERE project_id = ? AND deleted_at IS NULL
             UNION ALL
             SELECT 'page:' || id, review_status, NULL AS status FROM pages WHERE project_id = ? AND deleted_at IS NULL`
          )
          .all(projectId, projectId)
          .map(row => [String(row.key), row])
      )
    : undefined;

  const requirements = rawReqs.map(r => {
    const key = `requirement_prd:${r.id}`;
    const ms = latestMilestoneByEntity.get(key);
    const draft = currentDraftByEntity.get(key);
    const rawPrdScore = r.prd_score !== undefined ? r.prd_score : r.prdScore;
    return {
      id: r.id,
      projectId: r.project_id ?? projectId,
      endpointId: r.endpoint_id ?? r.endpointId ?? null,
      code: r.code,
      title: r.title,
      status: liveStatuses?.get('requirement:' + r.id)?.status ?? r.status ?? 'confirmed',
      reviewStatus: String(liveStatuses?.get('requirement:' + r.id)?.review_status ?? r.review_status ?? r.reviewStatus ?? 'ready'),
      priority: r.priority ?? 'p1',
      docMode: r.doc_mode === 'quick_spec' || r.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
      summary: r.summary ?? '',
      confirmedVersion: Number(r.confirmed_version ?? r.confirmedVersion ?? 0),
      confirmedAt: r.confirmed_at !== undefined ? r.confirmed_at : (r.confirmedAt ?? null),
      prdScore: rawPrdScore === null || rawPrdScore === undefined ? null : Number(rawPrdScore),
      pinned: Boolean(r.pinned),
      previewMarkdown: snapshot
        ? lite || hidePrd
          ? null
          : snapshotDocument(app.db, projectId, snapshot, 'requirements', String(r.id))
        : lite
          ? null
          : hidePrd
            ? null
            : ms
              ? String(ms.content)
              : draft
                ? draft.content
                : '',
      previewSource: snapshot ? 'snapshot' : ms ? 'milestone' : draft ? 'draft' : 'empty',
      updatedAt: r.updated_at ?? r.updatedAt ?? ''
    };
  }).sort(compareRequirementListOrder);

  const pages = rawPages.map(pg => {
    const key = `page_html:${pg.id}`;
    const ms = latestMilestoneByEntity.get(key);
    const draft = currentDraftByEntity.get(key);
    const rawRole = pg.change_role ?? pg.changeRole;
    return {
      id: pg.id,
      projectId: pg.project_id ?? projectId,
      requirementId: pg.requirement_id ?? pg.requirementId ?? '',
      endpointId: pg.endpoint_id !== undefined ? pg.endpoint_id : (pg.endpointId ?? null),
      code: pg.code,
      baseCode: String(pg.base_code ?? pg.baseCode ?? '').trim(),
      versionNum: Number(pg.version_num ?? pg.versionNum ?? 1),
      legacyCode: String(pg.legacy_code ?? pg.legacyCode ?? '').trim(),
      changeRole: typeof rawRole === 'string' && rawRole.trim() ? rawRole.trim() : 'new',
      changeNote: String(pg.change_note ?? pg.changeNote ?? '').trim(),
      changeItems: (() => {
        if (Array.isArray(pg.changeItems)) return pg.changeItems;
        return parseJsonArray(String(pg.change_items_json ?? '[]'));
      })(),
      specMd: String(pg.spec_md ?? pg.specMd ?? '').trim(),
      isReusable: Boolean(pg.is_reusable ?? pg.isReusable),
      title: pg.title,
      entryFile: pg.entry_file ?? pg.entryFile ?? 'index.html',
      menuPath: String(pg.menu_path ?? pg.menuPath ?? '').trim(),
      canonicalKey: String(pg.canonical_key ?? pg.canonicalKey ?? '').trim(),
      sourcePageId: (pg.source_page_id ?? pg.sourcePageId)
        ? String(pg.source_page_id ?? pg.sourcePageId)
        : null,
      // entries.json lives with the live (unconfirmed) page files: readers who may not see drafts
      // only get it once the page has a confirmed version.
      entries: snapshot
        ? (Array.isArray(pg.entries) ? pg.entries : [])
        : allowDrafts || ms
          ? loadPageEntries(assetsRootDir, String(project.slug), String(pg.id))
          : [],
      sortOrder: Number(pg.sort_order ?? pg.sortOrder ?? 0),
      reviewStatus: String(liveStatuses?.get('page:' + pg.id)?.review_status ?? pg.review_status ?? pg.reviewStatus ?? 'ready'),
      confirmedVersion: Number(pg.confirmed_version ?? pg.confirmedVersion ?? 0),
      confirmedAt: pg.confirmed_at !== undefined ? pg.confirmed_at : (pg.confirmedAt ?? null),
      previewHtml: lite
        ? ''
        : snapshot
          ? snapshotDocument(app.db, projectId, snapshot, 'pages', String(pg.id))
          : ms
            ? String(ms.content)
            : draft
              ? draft.content
              : '',
      previewSource: snapshot ? 'snapshot' : ms ? 'milestone' : draft ? 'draft' : 'empty',
      updatedAt: pg.updated_at ?? pg.updatedAt ?? ''
    };
  });

  const menuPathsByEndpointMap = new Map<string, Set<string>>();
  for (const pg of pages) {
    if (!pg.menuPath) continue;
    const epKey = pg.endpointId ? String(pg.endpointId) : '__default__';
    let set = menuPathsByEndpointMap.get(epKey);
    if (!set) {
      set = new Set<string>();
      menuPathsByEndpointMap.set(epKey, set);
    }
    set.add(pg.menuPath);
  }
  const menuPathsByEndpoint: Record<string, string[]> = {};
  for (const [epKey, set] of menuPathsByEndpointMap.entries()) {
    menuPathsByEndpoint[epKey] = Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }

  const visibleMilestoneVersions = new Map<string, number>([
    ...rawReqs.map(r => [`requirement_prd:${r.id}`, Number(r.confirmed_version ?? 0)] as const),
    ...rawPages.map(p => [`page_html:${p.id}`, Number(p.confirmed_version ?? 0)] as const)
  ]);
  const visibleMilestones = rawMilestones.filter(ms => {
    if (ms.entity_type === 'review_snapshot') {
      return !scopedRequirementIds && (!snapshot || String(ms.confirmed_at) <= snapshot.manifest.capturedAt);
    }
    const limit = visibleMilestoneVersions.get(ms.entity_type + ':' + ms.entity_id);
    return limit !== undefined && (!snapshot || Number(ms.version) <= limit);
  });
  const milestones = visibleMilestones.map(ms => ({
    id: ms.id,
    projectId: ms.project_id,
    entityType: ms.entity_type,
    entityId: ms.entity_id,
    version: Number(ms.version),
    label: ms.label,
    note: ms.note,
    contentHash: ms.content_hash,
    confirmedBy: ms.confirmed_by,
    confirmedAt: ms.confirmed_at
  }));

  const rawContracts = app.db
    .prepare(
      `SELECT * FROM api_contracts
       WHERE project_id = ? AND status = 'published'
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId) as unknown as ContractRow[];

  const contracts = rawContracts.map(c => {
    const mapped = mapContractRow(c);
    return {
      id: mapped.id,
      requirementId: mapped.requirementId,
      title: mapped.title,
      version: mapped.version,
      format: mapped.format,
      endpointCount: mapped.endpointCount,
      specText: mapped.specText,
      specHash: mapped.specHash,
      pathsSummary: mapped.pathsSummary,
      alignment: mapped.alignment,
      diff: mapped.diff,
      acks: mapped.acks,
      staleAcks: mapped.staleAcks,
      status: mapped.status,
      updatedAt: mapped.updatedAt
    };
  });

  const rawApiDocs = app.db
    .prepare(
      `SELECT id, doc_key AS key, label, value_json, updated_at
       FROM project_api_docs
       WHERE project_id = ?
       ORDER BY updated_at ASC, id ASC`
    )
    .all(projectId) as Array<{
    id: string;
    key: string;
    label: string;
    value_json: string;
    updated_at: string;
  }>;

  const apiDocs = rawApiDocs
    .map(row => {
      const parsed = parseJsonObject(row.value_json);
      const type = String(parsed.type ?? row.label ?? row.key ?? '').trim();
      const url = String(parsed.url ?? '').trim();
      const endpointId =
        typeof parsed.endpointId === 'string' && parsed.endpointId.trim()
          ? parsed.endpointId.trim()
          : null;
      const note =
        typeof parsed.note === 'string' && parsed.note.trim() ? parsed.note.trim() : '';
      if (!url) return null;
      return {
        id: row.id,
        key: row.key,
        type: type || '接口文档',
        url,
        endpointId,
        note,
        updatedAt: row.updated_at
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const rawReleaseLogs = app.db
    .prepare(
      `SELECT id, log_key AS key, label, value_json, updated_at
       FROM project_release_logs
       WHERE project_id = ?
       ORDER BY updated_at DESC, id DESC`
    )
    .all(projectId) as Array<{
    id: string;
    key: string;
    label: string;
    value_json: string;
    updated_at: string;
  }>;

  const updateRecords = rawReleaseLogs
    .filter(row => specInScope(app.db, { allowedRequirementIds: scopedRequirementIds, canViewPrd: !hidePrd }, { ...row, kind: 'release_log' }))
    .map(row => {
      const parsed = parseJsonObject(row.value_json);
      const title = String(parsed.title ?? row.label ?? '').trim();
      if (!title) return null;
      const content = String(parsed.content ?? parsed.summary ?? '').trim();
      const publishedAt = String(parsed.publishedAt ?? row.updated_at ?? '').trim();
      const requirementIds = Array.isArray(parsed.requirementIds)
        ? parsed.requirementIds.map(String)
        : [];
      const pageIds = Array.isArray(parsed.pageIds) ? parsed.pageIds.map(String) : [];
      return {
        id: row.key || row.id,
        title,
        content,
        publishedAt,
        requirementIds,
        pageIds
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));

  const rawStatusAudits = app.db
    .prepare(
      `SELECT id, actor, action, entity_type, entity_id, payload_json, created_at
       FROM audit_logs
       WHERE project_id = ? AND action IN ('review.status_changed', 'dev_gateway.status_updated')
       ORDER BY created_at DESC, id DESC
       LIMIT 500`
    )
    .all(projectId) as Array<{
    id: string;
    actor: string;
    action: string;
    entity_type: string;
    entity_id: string;
    payload_json: string;
    created_at: string;
  }>;

  const reqByIdMap = new Map(requirements.map(r => [String(r.id), r]));
  const pageByIdMap = new Map(pages.map(pg => [String(pg.id), pg]));
  const verByIdMap = new Map(versions.map(v => [String(v.id), v]));

  const statusHistory = rawStatusAudits
    .map(row => {
      const payload = parseJsonObject(row.payload_json);
      const kind =
        row.entity_type === 'page'
          ? 'page'
          : row.entity_type === 'version'
            ? 'version'
            : 'requirement';
      const beforeStatus = String(
        payload.from ?? payload.previousStatus ?? payload.beforeStatus ?? 'organizing'
      );
      const afterStatus = String(
        payload.to ?? payload.reviewStatus ?? payload.afterStatus ?? 'ready'
      );

      let entityCode = String(payload.code ?? '');
      let entityTitle = String(payload.title ?? '');
      let requirementId: string | null = null;
      let requirementCode = '';
      let requirementTitle = '';

      if (kind === 'page') {
        const pg = pageByIdMap.get(row.entity_id);
        if (pg) {
          entityCode = String(pg.code ?? '');
          entityTitle = String(pg.title ?? '');
          requirementId = String(pg.requirementId ?? '');
          const parentReq = reqByIdMap.get(requirementId);
          if (parentReq) {
            requirementCode = String(parentReq.code ?? '');
            requirementTitle = String(parentReq.title ?? '');
          }
        }
      } else if (kind === 'requirement') {
        const req = reqByIdMap.get(row.entity_id);
        if (req) {
          entityCode = String(req.code ?? '');
          entityTitle = String(req.title ?? '');
          requirementId = String(req.id);
          requirementCode = entityCode;
          requirementTitle = entityTitle;
        }
      } else if (kind === 'version') {
        const ver = verByIdMap.get(row.entity_id);
        if (ver) {
          entityCode = String(ver.code ?? '');
          entityTitle = String(ver.title ?? '');
        }
      }

      const note =
        typeof payload.note === 'string' && payload.note.trim() ? payload.note.trim() : undefined;

      return {
        id: row.id,
        kind,
        entityId: row.entity_id,
        entityCode,
        entityTitle,
        requirementId,
        requirementCode,
        requirementTitle,
        beforeStatus,
        afterStatus,
        actor: row.actor,
        origin: String(
          payload.origin ?? (row.action === 'dev_gateway.status_updated' ? 'dev-mcp' : 'review')
        ),
        ...(note ? { note } : {}),
        createdAt: row.created_at
      };
    })
    .filter(item => {
      const before = String(item.beforeStatus ?? '').trim().toLowerCase();
      const after = String(item.afterStatus ?? '').trim().toLowerCase();
      return Boolean(after) && before !== after;
    });

  const filteredContracts = !canViewContracts
    ? []
    : scopedRequirementIds
      ? contracts.filter(c => !c.requirementId || scopedRequirementIds.has(c.requirementId))
      : contracts;
  const filteredApiDocs = canViewContracts ? apiDocs : [];
  const filteredStatusHistory = !canViewStatusLogs
    ? []
    : scopedRequirementIds
      ? statusHistory.filter(
          s =>
            (s.requirementId && scopedRequirementIds.has(s.requirementId)) ||
            (s.kind === 'requirement' && scopedRequirementIds.has(s.entityId))
        )
      : statusHistory;

  const activeSnapshot = snapshot
    ? {
        id: snapshot.id,
        versionLabel: snapshot.versionLabel,
        // v2.13.3: the release note is written for the whole project and may name pages outside a
        // requirement-scoped reader's access, so scoped readers don't get it.
        note: allowedRequirementIds || hidePrd ? '' : snapshot.note,
        activatedAt: snapshot.activatedAt,
        requirementCount: snapshot.manifest.requirements.length,
        pageCount: snapshot.manifest.pages.length
      }
    : null;

  const rawPageRefs = snapshot ? catalog?.requirementPageRefs ?? [] : liveRequirementPageRefs(app.db, projectId);
  const visiblePageIds = new Set(pages.map(p => String(p.id)));
  const requirementPageRefs = rawPageRefs
    .filter(
      r =>
        (!scopedRequirementIds || scopedRequirementIds.has(r.requirement_id)) &&
        visiblePageIds.has(r.page_id)
    )
    .map(r => ({
      id: r.id,
      projectId: r.project_id,
      requirementId: r.requirement_id,
      pageId: r.page_id,
      role: r.role === 'reference' ? 'reference' : 'context',
      note: String(r.note ?? ''),
      sortOrder: Number(r.sort_order ?? 0),
      createdAt: r.created_at
    }));

  const flowRules = visibleFlowRules(reviewFlowRows(app.db, projectId, snapshot), visiblePageIds, scopedRequirementIds)
    .map(mapFlowRuleRow);
  const visibleRuleIds = new Set(flowRules.map(rule => rule.id));
  const pageLinks = reviewLinkRows(app.db, projectId, snapshot)
    .filter(link => visiblePageLink(link, visiblePageIds, scopedRequirementIds, visibleRuleIds))
    .map(l => ({
      id: l.id,
      sourcePageId: l.source_page_id,
      targetPageId: l.target_page_id,
      targetCanonicalKey: l.target_canonical_key,
      targetCode: l.target_code,
      triggerLabel: l.trigger_label,
      linkType: l.link_type,
      origin: l.origin,
      paramsNote: l.params_note,
      requirementId: l.requirement_id ?? null
    }));

  const pageNotifications = visibleNotifications(reviewNotificationRows(app.db, projectId, snapshot), pageByIdMap);

  const rawSpecialSpecs = app.db
    .prepare(
      `SELECT id, key, label, value_json, updated_at
       FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'special_spec'
       ORDER BY key ASC`
    )
    .all(projectId) as Array<{
    id: string;
    key: string;
    label: string;
    value_json: string;
    updated_at: string;
  }>;
  const workbenchGlobalSpecs = listWorkbenchStandards(app.db)
    .filter(s => s.enabled && s.markdown.trim().length > 0)
    .map(s => ({
      id: `wb_std_${s.dimension}`,
      key: `wb_${s.dimension}`,
      label: `[工作台通用] ${s.title}`,
      category: s.dimension,
      markdown: s.markdown,
      updatedAt: s.updatedAt,
    }));

  const projectSpecialSpecs = rawSpecialSpecs
    .map(s => {
      // A value that is not JSON is the markdown itself (older rows); a JSON non-object holds no spec.
      let parsed: { markdown?: string; enabled?: boolean; category?: string };
      try {
        JSON.parse(s.value_json);
        parsed = parseJsonObject(s.value_json);
      } catch {
        parsed = { markdown: s.value_json, enabled: true };
      }
      if (parsed.enabled === false) return null;
      return {
        id: s.id,
        key: s.key,
        label: `[本项目] ${s.label}`,
        category: parsed.category || s.key,
        markdown: String(parsed.markdown ?? ''),
        updatedAt: s.updated_at
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null && x.markdown.trim().length > 0);

  const specialSpecs = [...workbenchGlobalSpecs, ...projectSpecialSpecs];

  return {
    project: {
      id: project.id,
      slug: project.slug,
      name: project.name,
      company: project.company,
      summary: project.summary,
      brandColor: project.brand_color,
      // In lite=1 mode, skip large inline data-URI logos already delivered by /api/site-context.
      logoUrl:
        lite && typeof project.logo_url === 'string' && project.logo_url.startsWith('data:') && project.logo_url.length > 2048
          ? null
          : project.logo_url,
      publicDomain: project.public_domain,
      status: project.status,
      updatedAt: project.updated_at
    },
    endpoints: endpoints.map(ep => ({
      id: ep.id,
      projectId: ep.project_id,
      code: ep.code,
      name: ep.name,
      kind: ep.kind,
      codePrefix: String(ep.code_prefix ?? ''),
      viewportWidth: Number(ep.viewport_width ?? 0),
      viewportHeight: Number(ep.viewport_height ?? 0),
      deviceFrame:
        ep.device_frame === 'phone' || ep.device_frame === 'tablet' || ep.device_frame === 'none'
          ? ep.device_frame
          : 'auto',
      logoUrl: ep.logo_url,
      brandColor: ep.brand_color,
      techStack: ep.tech_stack,
      status: ep.status
    })),
    versions,
    requirements,
    pages,
    requirementPageRefs,
    pageLinks,
    flowRules,
    ...readReviewStoryboard(app.db, projectId, snapshot, scopedRequirementIds, visiblePageIds),
    pageNotifications,
    specialSpecs,
    menuPathsByEndpoint,
    milestones,
    contracts: filteredContracts,
    apiDocs: filteredApiDocs,
    updateRecords,
    statusHistory: filteredStatusHistory,
    canChangeStatus,
    guestSession: guestSession as GuestSessionPayload | null,
    memberPermissions: memberPermissions as EnrichedMemberPermissions | null,
    activeSnapshot,
    statusConfigs: loadProjectStatusConfigs(app.db, projectId),
    dictionaries: loadProjectDictionaries(app.db, projectId)
  };
}
