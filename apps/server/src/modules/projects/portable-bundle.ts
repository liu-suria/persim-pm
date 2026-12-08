import { exportFlows, importFlows, type PortableFlows } from './portable-flows.js';
import { countSharedMaterialSources } from '../materials/library.js';
import { exportRounds, importRounds, validRoundMetadata, type RoundMetadata } from '../requirements/outcome-portable.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { canonicalTimeZone, DEFAULT_PROJECT_TIME_ZONE, localDate } from '../../utils/time-zone.js';
import { validImportedOutcome } from '../requirements/outcome-validation.js';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { workbenchActor } from '../../utils/actor.js';
import { ensureDesktopAdminKitForEndpoint } from '../prototype-v2/desktop-admin-kit.js';
import { countDroppedPageHistory, exportLegacyOnlyPageContents, exportPageContents, importPageContents, importSharedAssets, type PortablePageContent, type PortableSharedAsset } from './portable-pages.js';
import { formatMiB, PORTABLE_BUNDLE_MAX_BYTES, PORTABLE_IMPORT_BODY_LIMIT } from './portable-limits.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { loadProjectStatusConfigs } from '../project-config/status-config.js';
import { projectDictionaryOverrides, writeProjectDictionaries } from '../project-config/dictionaries.js';
import type { ProjectDictionaries, ProjectStatusConfigs, RequirementOutcome } from '@persim/shared';
import { importedEndpointKind, validatePageChangeItems } from '@persim/shared';
import { sanitizeDefinedRiskFlags } from '../ai-governance/risk-flags.js';
import { parseJsonOr, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { CommandError } from '../../utils/command.js';

/**
 * v2 carries each page's current v2 head (`pageContents`) and the shared assets those heads reference
 * (`sharedAssets`); page history is not carried (see portable-pages.ts). v1 bundles (legacy page drafts only)
 * still import: a page's current legacy draft is converted into its first v2 head. The id was bumped rather
 * than extended so an older server refuses a v2 bundle instead of importing its pages without content.
 */
const PORTABLE_BUNDLE_FORMAT = 'persim-project-bundle/v2';
const IMPORTABLE_BUNDLE_FORMATS: readonly string[] = ['persim-project-bundle/v1', PORTABLE_BUNDLE_FORMAT];

interface PortableProjectBundle extends PortableFlows {
  format: string;
  bundleMode?: 'full' | 'template';
  exportedAt: string;
  project: Record<string, unknown>;
  endpoints: Array<Record<string, unknown>>;
  requirements: Array<Record<string, unknown>>;
  outcomes?: Array<Record<string, unknown> & RoundMetadata>;
  pages: Array<Record<string, unknown>>;
  /** Requirement drafts, plus the current legacy draft of a page that has no v2 head. */
  workingDrafts: Array<Record<string, unknown>>;
  pageContents?: PortablePageContent[];
  sharedAssets?: PortableSharedAsset[];
  versions: Array<Record<string, unknown>>;
  versionRequirements: Array<{ version_id: string; requirement_id: string }>;
  charter: Record<string, unknown> | null;
  kpis: Array<Record<string, unknown>>;
  competitors: Array<Record<string, unknown>>;
  statusConfigs?: Partial<ProjectStatusConfigs>;
  /** Dictionaries the source project customised (risk flags, page roles, priorities…); defaults are not carried. */
  dictionaries?: Partial<ProjectDictionaries>;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `imported-${Date.now().toString(36)}`
  );
}

export async function registerPortableProjectRoutes(app: FastifyInstance, options: { assetsRootDir: string }): Promise<void> {
  app.get<{ Params: { id: string }; Querystring: { mode?: string } }>('/api/projects/:id/export/portable', async (request, reply) => {
    const projectId = request.params.id;
    const actor = resolveReviewActor(app.db, request, projectId);
    if (actor.allowedRequirementIds || actor.memberPermissions?.canViewPrd === false || actor.memberPermissions?.canDownloadPrd === false) {
      return reply.code(403).send({ error: '完整项目导出需要全项目需求和文档下载权限' });
    }
    const isTemplateMode = request.query?.mode === 'template';
    const project = app.db
      .prepare('SELECT id, slug, name, company, summary, brand_color, time_zone, status FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(projectId) as Record<string, unknown> | undefined;
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const endpoints = app.db
      .prepare(
        `SELECT id, code, name, kind, brand_color, tech_stack, status, template_id, code_prefix,
                viewport_width, viewport_height, device_frame, description, target_users_json,
                supported_features, navigation_notes
         FROM endpoints WHERE project_id = ?`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    const requirements = app.db
      .prepare('SELECT id, endpoint_id, endpoint_ids_json, code, title, summary, status, review_status, priority, doc_mode, jtbd_json, pinned, risk_flags_json FROM requirements WHERE project_id = ? AND deleted_at IS NULL')
      .all(projectId) as Array<Record<string, unknown>>;
    const liveReqIds = new Set(requirements.map((r) => String(r.id)));

    const pages = app.db
      .prepare('SELECT id, requirement_id, endpoint_id, code, title, review_status, menu_path, spec_md, entry_file, version_num, sort_order, is_reusable, base_code, canonical_key, source_page_id, legacy_code, change_role, change_note, change_items_json FROM pages WHERE project_id = ? AND deleted_at IS NULL')
      .all(projectId) as Array<Record<string, unknown>>;
    const livePageIds = new Set(pages.filter((p) => liveReqIds.has(String(p.requirement_id))).map((p) => String(p.id)));
    const livePages = pages.filter((p) => livePageIds.has(String(p.id)));

    // A page's content is its v2 head. Legacy page HTML travels only for a page without a head (its current
    // draft is still its content); on a v2 page it is stale pre-migration data. History slots are not exported.
    const { pageContents: headContents, sharedAssets, headPageIds } = exportPageContents(app.db, projectId, livePageIds);
    const allDrafts = app.db
      .prepare('SELECT id, entity_type, entity_id, slot, content, content_hash FROM working_drafts WHERE project_id = ?')
      .all(projectId) as Array<Record<string, unknown>>;
    const workingDrafts = allDrafts.filter((d) => {
      const et = String(d.entity_type ?? '');
      const eid = String(d.entity_id ?? '');
      return et.startsWith('page')
        ? livePageIds.has(eid) && !headPageIds.has(eid) && String(d.slot ?? 'current') === 'current'
        : liveReqIds.has(eid);
    });
    // A headless page with no current draft may still hold content in its page folder or latest milestone.
    const draftedPageIds = new Set(
      workingDrafts.filter((d) => String(d.entity_type ?? '').startsWith('page') && String(d.content ?? '').trim()).map((d) => String(d.entity_id))
    );
    let legacyContents: PortablePageContent[] = [];
    if (!isTemplateMode) {
      try {
        legacyContents = exportLegacyOnlyPageContents(
          app.db,
          options.assetsRootDir,
          livePages
            .filter((p) => !headPageIds.has(String(p.id)) && !draftedPageIds.has(String(p.id)))
            .map((p) => ({ id: String(p.id), code: String(p.code ?? ''), title: String(p.title ?? '') }))
        );
      } catch (error) {
        if (error instanceof CommandError) return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        throw error;
      }
    }
    const pageContents = [...headContents, ...legacyContents];

    const versions = app.db
      .prepare('SELECT id, code, title, status, notes, sort_order FROM project_versions WHERE project_id = ?')
      .all(projectId) as Array<Record<string, unknown>>;

    const versionIds = new Set(versions.map((v) => String(v.id)));
    const versionRequirements =
      versionIds.size > 0
        ? (app.db
            .prepare(
              `SELECT pvr.version_id, pvr.requirement_id
               FROM project_version_requirements pvr
               JOIN project_versions pv ON pv.id = pvr.version_id
               WHERE pv.project_id = ?`
            )
            .all(projectId) as Array<{ version_id: string; requirement_id: string }>)
        : [];

    const charter =
      (app.db
        .prepare('SELECT vision, problem_statement, target_users, non_goals, success_summary FROM project_charters WHERE project_id = ?')
        .get(projectId) as Record<string, unknown> | undefined) ?? null;

    const kpis = app.db
      .prepare('SELECT name, metric_unit, baseline_value, target_value, current_value, status, owner FROM project_kpis WHERE project_id = ?')
      .all(projectId) as Array<Record<string, unknown>>;

    const competitors = app.db
      .prepare('SELECT name, url, strengths, weaknesses, differentiation FROM project_competitors WHERE project_id = ?')
      .all(projectId) as Array<Record<string, unknown>>;

    const statusConfigs = loadProjectStatusConfigs(app.db, projectId);
    const dictionaries = projectDictionaryOverrides(app.db, projectId);

    const flows = exportFlows(app.db, projectId, liveReqIds, livePageIds);
    const bindingCount = flows.requirementFlows.filter(f => f.project_flow_id != null).length;
    const branchCount = flows.flowNodes.filter(n => n.parent_node_id != null).length;
    const bundle: PortableProjectBundle = {
      ...(isTemplateMode ? { projectFlows: [], requirementFlows: [], flowNodes: [], flowEdges: [] } : flows),
      format: PORTABLE_BUNDLE_FORMAT,
      bundleMode: isTemplateMode ? 'template' : 'full',
      exportedAt: nowIso(),
      project,
      endpoints,
      requirements: isTemplateMode ? [] : requirements,
      outcomes: isTemplateMode ? [] : app.db.prepare(`SELECT o.requirement_id AS requirementId,o.expectation,o.observe_on AS observeOn,o.time_zone AS timeZone,o.actual,
        o.evidence_url AS evidenceUrl,o.decision FROM requirement_outcomes o JOIN requirements r ON r.id=o.requirement_id
        WHERE r.project_id=? AND r.deleted_at IS NULL`).all(projectId).map(row => ({ ...row, ...exportRounds(app.db, projectId, String(row.requirementId)) })),
      pages: isTemplateMode ? [] : livePages,
      workingDrafts: isTemplateMode ? [] : workingDrafts,
      pageContents: isTemplateMode ? [] : pageContents,
      sharedAssets: isTemplateMode ? [] : sharedAssets,
      versions: isTemplateMode ? [] : versions,
      versionRequirements: isTemplateMode ? [] : versionRequirements.filter(link => liveReqIds.has(link.requirement_id)),
      charter,
      kpis: isTemplateMode ? [] : kpis,
      competitors: isTemplateMode ? [] : competitors,
      statusConfigs,
      dictionaries,
    };

    const safeFile = `${sanitizeSlug(String(project.slug || 'project'))}${isTemplateMode ? '-template' : ''}.persim.json`;
    // Count the serialized collection, not every database row matching a broad resource type.
    const included = [
      ['项目档案', 1], ['产品端', endpoints.length], ['需求', bundle.requirements.length], ['原型页面元数据', bundle.pages.length],
      ['工作正文草稿', bundle.workingDrafts.length],
      ['页面原型正文（v2）', bundle.pageContents!.length], ['页面引用的共享资源', bundle.sharedAssets!.length], ['上线版本', bundle.versions.length], ['版本与需求关联', bundle.versionRequirements.length],
      ['项目流程蓝图', bundle.projectFlows!.length], ['需求画板', bundle.requirementFlows!.length], ['流程节点（含分支）', bundle.flowNodes!.length],
      ['其中分支节点', isTemplateMode ? 0 : branchCount], ['画板与蓝图绑定', isTemplateMode ? 0 : bindingCount],
      ['需求回看', bundle.outcomes?.length ?? 0],
      ['历史回看轮次', (bundle.outcomes ?? []).reduce((n,o)=>n+(o.history?.length ?? 0),0)],
      ['回看量化记录', (bundle.outcomes ?? []).reduce((n,o)=>n+(o.measurements?.length ?? 0),0)],
      ['回看后续单来源引用', (bundle.outcomes ?? []).reduce((n,o)=>n+(o.sources?.length ?? 0),0)],
      ['项目章程', Number(Boolean(charter))], ['项目指标', bundle.kpis.length],
      ['竞品记录', bundle.competitors.length], ['状态配置项', Object.values(statusConfigs).reduce((n, list) => n + list.length, 0)],
      ['项目字典', Object.keys(dictionaries).length],
    ].map(([label,count]) => ({label,count}));
    const excluded = [
      ...(isTemplateMode ? [
        {label:'需求', count:requirements.length}, {label:'页面', count:livePages.length},
        {label:'项目流程蓝图',count:flows.projectFlows.length}, {label:'需求画板',count:flows.requirementFlows.length}, {label:'流程节点（含分支）',count:flows.flowNodes.length},
        {label:'其中分支节点',count:branchCount}, {label:'画板与蓝图绑定',count:bindingCount},
        {label:'工作草稿', count:workingDrafts.length}, {label:'页面原型正文（v2）', count:pageContents.length}, {label:'上线版本', count:versions.length},
        {label:'项目指标', count:kpis.length}, {label:'竞品记录', count:competitors.length},
        {label:'需求回看',count:Number(app.db.prepare('SELECT count(*) n FROM requirement_outcomes o JOIN requirements r ON r.id=o.requirement_id WHERE r.project_id=? AND r.deleted_at IS NULL').get(projectId)!.n)},
      ] : []),
      {label:'协作工单（回看中保存的来源引用除外）', count:Number(app.db.prepare('SELECT COUNT(*) AS n FROM work_orders WHERE project_id=?').get(projectId)!.n)},
      {label:'正式评审快照', count:Number(app.db.prepare('SELECT COUNT(*) AS n FROM review_snapshots WHERE project_id=?').get(projectId)!.n)},
      {label:'共享资料来源（含会议资料）',count:countSharedMaterialSources(app.db,projectId)},
      {label:'工单附件', count:Number(app.db.prepare('SELECT COUNT(*) AS n FROM work_order_attachments WHERE project_id=? AND work_order_id IS NOT NULL').get(projectId)!.n)},
      {label:'页面原型历史版本（导入后从第 1 版开始）', count:isTemplateMode ? 0 : countDroppedPageHistory(app.db, headPageIds)},
      ...['原型资源文件和规格包','私人资料、反馈原话及未绑定附件','成员账号、访问凭据','操作审计、评审批注和执行历史'].map(label => ({label,count:null})),
    ];
    // Never hand out a file the import route would refuse: both sides share one limit.
    const body = JSON.stringify({ ...bundle, manifest: { included, excluded } });
    const size = Buffer.byteLength(body, 'utf8');
    if (size > PORTABLE_BUNDLE_MAX_BYTES) {
      return reply.code(413).send({
        error:
          `项目便携包约 ${formatMiB(size)}，超过导入上限 ${formatMiB(PORTABLE_BUNDLE_MAX_BYTES)}（导入请求上限 ${formatMiB(PORTABLE_IMPORT_BODY_LIMIT)}），` +
          '导出后将无法导入，导出已取消。请先压缩或删除较大的页面图片等资源后再导出。',
        code: 'PORTABLE_BUNDLE_TOO_LARGE',
        sizeBytes: size,
        limitBytes: PORTABLE_BUNDLE_MAX_BYTES,
      });
    }
    reply.header('Content-Disposition', `attachment; filename="${safeFile}"`);
    return reply.type('application/json; charset=utf-8').send(body);
  });

  app.post<{ Body: { bundle?: PortableProjectBundle; newSlug?: string; newName?: string } }>(
    '/api/projects/import-portable',
    { bodyLimit: PORTABLE_IMPORT_BODY_LIMIT },
    async (request, reply) => {
      if (request.workbenchProjectScope) {
        return reply.code(403).send({ error: '项目受限账号无权导入新项目' });
      }
      const bundle = request.body?.bundle;
      if (!bundle || !IMPORTABLE_BUNDLE_FORMATS.includes(bundle.format) || !bundle.project || typeof bundle.project !== 'object') {
        return reply.code(400).send({ error: '无效的 Persim 项目迁移包格式（需要 persim-project-bundle/v1 或 v2）' });
      }

      const now = nowIso();
      const projectZone = bundle.project.time_zone === undefined ? DEFAULT_PROJECT_TIME_ZONE : canonicalTimeZone(bundle.project.time_zone);
      if (!projectZone) return reply.code(400).send({ error: '迁移包中的项目时区无效' });
      const zoneOf = (o: Record<string, unknown>) => o.timeZone === undefined ? DEFAULT_PROJECT_TIME_ZONE : canonicalTimeZone(o.timeZone);

      const localDates = new Map<string, string>();
      const outcomes = bundle.outcomes ?? [];
      const requirementIds = new Set((Array.isArray(bundle.requirements) ? bundle.requirements : []).map(r => r.id));
      type ImportedOutcome = RoundMetadata & Record<string, unknown> & Omit<RequirementOutcome, 'revision'> & { requirementId: string };
      if (!Array.isArray(outcomes) || !outcomes.every((o): o is ImportedOutcome => {
        if (!o || typeof o.requirementId !== 'string' || !requirementIds.has(o.requirementId)) return false;
        const zone = zoneOf(o);
        if (!zone) return false;
        const today = localDates.get(zone) ?? localDate(zone, now);
        localDates.set(zone, today);
        return validRoundMetadata(o, now, o.requirementId, Boolean(o.decision)) && validImportedOutcome(o, today);
      }) || new Set(outcomes.map(o => o.requirementId)).size !== outcomes.length) {
        return reply.code(400).send({ error: '迁移包中的需求回看记录无效' });
      }
      // Old IDs must identify exactly one local object before flow references can be remapped.
      if (bundle.projectFlows?.length || bundle.requirementFlows?.length || bundle.flowNodes?.length) {
        for (const entries of [bundle.requirements, bundle.pages, bundle.endpoints]) {
          if (!Array.isArray(entries) || entries.some(r => !r || typeof r.id !== 'string' || !r.id.trim())
              || new Set(entries.map(r => r.id)).size !== entries.length) {
            return reply.code(400).send({error:'迁移包的流程关联对象标识缺失或重复'});
          }
        }
      }
      const actor = workbenchActor(request);
      const baseSlug = sanitizeSlug(request.body?.newSlug || String(bundle.project.slug || 'imported-project'));
      const baseName = String(request.body?.newName || bundle.project.name || baseSlug).trim().slice(0, 120) || baseSlug;

      const result = runTransaction(app.db, () => {
        const dbLoc = app.db.location();
        const assetsRoot = dbLoc && dbLoc !== ':memory:' ? resolveAssetsRootDir(dbLoc) : null;
        const privateRoot = assetsRoot ? join(dirname(assetsRoot), 'assets-private') : null;
        const isSlugReserved = (candidate: string): boolean => {
          if (app.db.prepare('SELECT id FROM projects WHERE slug = ?').get(candidate)) return true;
          if (assetsRoot && existsSync(join(assetsRoot, candidate))) return true;
          if (privateRoot && existsSync(join(privateRoot, candidate))) return true;
          try {
            if (
              app.db
                .prepare("SELECT 1 FROM manual_cleanup_items WHERE disposition IS NULL AND (relative_path = ? OR relative_path LIKE ?)")
                .get(candidate, `${candidate}/%`)
            ) {
              return true;
            }
          } catch {
            // ignore if table absent
          }
          return false;
        };

        let finalSlug = baseSlug;
        let suffix = 1;
        while (isSlugReserved(finalSlug)) {
          finalSlug = `${baseSlug.slice(0, 40)}-${++suffix}`;
        }

        const newProjectId = createId('proj');
        app.db
          .prepare(
            // Same prototype mode as a newly created project: pure v2, so new pages can receive first content.
            `INSERT INTO projects (id, slug, name, company, summary, brand_color, time_zone, status, prototype_mode, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'atomic', ?, ?)`
          )
          .run(
            newProjectId,
            finalSlug,
            baseName,
            String(bundle.project.company ?? ''),
            String(bundle.project.summary ?? ''),
            String(bundle.project.brand_color ?? '#ea580c'),
            projectZone,
            now,
            now
          );

        // Preserve custom project status definitions (labels, defaults, role rules) when present in bundle
        if (bundle.statusConfigs && typeof bundle.statusConfigs === 'object') {
          for (const scope of ['version', 'requirement', 'page'] as const) {
            const items = bundle.statusConfigs[scope];
            if (Array.isArray(items) && items.length > 0) {
              app.db
                .prepare(
                  `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
                   VALUES (?, ?, 'status_config', 'status_config', ?, ?, ?, ?)
                   ON CONFLICT(project_id, kind, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
                )
                .run(createId('pso'), newProjectId, scope, scope, JSON.stringify(items), now);
            }
          }
        }

        // Custom dictionaries go in before requirements and pages, whose risk flags and change roles are checked against them.
        if (bundle.dictionaries && typeof bundle.dictionaries === 'object' && !Array.isArray(bundle.dictionaries)) {
          writeProjectDictionaries(app.db, newProjectId, bundle.dictionaries);
        }

        // Shared assets the bundle's page heads reference, published before any endpoint seeds a kit or page commits.
        const sharedAssetsCount = importSharedAssets(app.db, newProjectId, bundle.sharedAssets, actor);

        const epMap = new Map<string, string>();
        for (const ep of Array.isArray(bundle.endpoints) ? bundle.endpoints : []) {
          const newEpId = createId('ep');
          epMap.set(String(ep.id ?? ''), newEpId);
          app.db
            .prepare(
              `INSERT INTO endpoints (
                 id, project_id, code, name, kind, brand_color, tech_stack, status,
                 template_id, code_prefix, viewport_width, viewport_height, device_frame,
                 description, target_users_json, supported_features, navigation_notes, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newEpId,
              newProjectId,
              String(ep.code ?? 'EP-1'),
              String(ep.name ?? '默认端'),
              importedEndpointKind(ep.kind),
              String(ep.brand_color ?? '#4F46E5'),
              String(ep.tech_stack ?? ''),
              ep.status === 'archived' ? 'archived' : 'active',
              ep.template_id ? String(ep.template_id) : null,
              String(ep.code_prefix ?? ''),
              Number(ep.viewport_width ?? 0) || 0,
              Number(ep.viewport_height ?? 0) || 0,
              String(ep.device_frame ?? 'auto'),
              String(ep.description ?? ''),
              typeof ep.target_users_json === 'string' ? ep.target_users_json : '[]',
              String(ep.supported_features ?? ''),
              String(ep.navigation_notes ?? ''),
              now
            );
          ensureDesktopAdminKitForEndpoint(app.db, newProjectId, importedEndpointKind(ep.kind), actor);
        }

        const reqMap = new Map<string, string>();
        for (const r of Array.isArray(bundle.requirements) ? bundle.requirements : []) {
          const newReqId = createId('req');
          reqMap.set(String(r.id ?? ''), newReqId);
          const mappedEpId = r.endpoint_id ? epMap.get(String(r.endpoint_id)) ?? null : null;
          let rawEpIds: string[] = [];
          if (typeof r.endpoint_ids_json === 'string' && r.endpoint_ids_json.trim()) {
            try {
              const parsed = JSON.parse(r.endpoint_ids_json);
              if (Array.isArray(parsed)) rawEpIds = parsed.map(String);
            } catch {
              rawEpIds = [];
            }
          }
          const mappedEpIds = Array.from(
            new Set(
              [...rawEpIds.map((oldId) => epMap.get(oldId)).filter((x): x is string => Boolean(x)), ...(mappedEpId ? [mappedEpId] : [])]
            )
          );
          app.db
            .prepare(
              `INSERT INTO requirements (id, project_id, endpoint_id, endpoint_ids_json, code, title, summary, status, review_status, priority, doc_mode, jtbd_json, pinned, risk_flags_json, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newReqId,
              newProjectId,
              mappedEpId ?? mappedEpIds[0] ?? null,
              JSON.stringify(mappedEpIds),
              String(r.code ?? 'REQ-1'),
              String(r.title ?? '未命名需求'),
              String(r.summary ?? ''),
              String(r.status ?? 'draft'),
              String(r.review_status || 'ready'),
              String(r.priority ?? 'p1'),
              String(r.doc_mode ?? 'prd'),
              typeof r.jtbd_json === 'string' ? r.jtbd_json : null,
              r.pinned ? 1 : 0,
              // Same rule as editing: only flags the new project knows survive.
              JSON.stringify(sanitizeDefinedRiskFlags(app.db, newProjectId, parseJsonOr(typeof r.risk_flags_json === 'string' ? r.risk_flags_json : null, []))),
              now,
              now
            );
        }

        for (const outcome of outcomes) {
          const mapped = reqMap.get(String(outcome.requirementId))!;
          app.db.prepare(`INSERT INTO requirement_outcomes(requirement_id,revision,expectation,observe_on,
            actual,evidence_url,decision,time_zone,updated_at,updated_by,round) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(mapped,outcome.revision ?? 1,
            outcome.expectation, outcome.observeOn, outcome.actual, outcome.evidenceUrl, outcome.decision, zoneOf(outcome), outcome.recordedAt ?? now, outcome.recordedBy ?? actor,outcome.round ?? 1);
          importRounds(app.db,mapped,outcome,reqMap);
        }

        const pageMap = new Map<string, string>();
        const pendingSourceLinks: Array<{ newPageId: string; oldSourceId: string }> = [];
        for (const p of Array.isArray(bundle.pages) ? bundle.pages : []) {
          const mappedReqId = reqMap.get(String(p.requirement_id ?? ''));
          if (!mappedReqId) continue;
          const newPageId = createId('pg');
          pageMap.set(String(p.id ?? ''), newPageId);
          const mappedEpId = p.endpoint_id ? epMap.get(String(p.endpoint_id)) ?? null : null;
          const versionNum = Number.isInteger(Number(p.version_num)) && Number(p.version_num) >= 1 ? Number(p.version_num) : 1;
          const sortOrder = Number.isFinite(Number(p.sort_order)) ? Number(p.sort_order) : 0;
          const isReusable = p.is_reusable ? 1 : 0;
          const canonicalKey = typeof p.canonical_key === 'string' ? p.canonical_key : '';
          const oldPrefix = typeof p.endpoint_id === 'string' ? p.endpoint_id.toLowerCase() + '::' : '';
          const mappedKey = oldPrefix && mappedEpId && canonicalKey.startsWith(oldPrefix)
            ? mappedEpId.toLowerCase() + '::' + canonicalKey.slice(oldPrefix.length) : canonicalKey;
          const baseCode = typeof p.base_code === 'string' ? p.base_code : '';
          if (typeof p.source_page_id === 'string' && p.source_page_id.trim()) {
            pendingSourceLinks.push({ newPageId, oldSourceId: p.source_page_id.trim() });
          }
          app.db
            .prepare(
              `INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, review_status, menu_path, spec_md, entry_file, version_num, sort_order, is_reusable, base_code, canonical_key, legacy_code, change_role, change_note, change_items_json, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newPageId,
              newProjectId,
              mappedReqId,
              mappedEpId,
              String(p.code ?? 'PG-1'),
              String(p.title ?? '未命名页面'),
              String(p.review_status || 'ready'),
              String(p.menu_path ?? ''),
              String(p.spec_md ?? ''),
              String(p.entry_file ?? 'index.html'),
              versionNum,
              sortOrder,
              isReusable,
              baseCode,
              mappedKey,
              typeof p.legacy_code === 'string' ? p.legacy_code : '',
              typeof p.change_role === 'string' && p.change_role.trim() ? p.change_role : 'new',
              typeof p.change_note === 'string' ? p.change_note : '',
              changeItemsText(p.change_items_json),
              now,
              now
            );
        }
        // Second pass: remap `source_page_id` after all new page IDs exist (handles any ordering)
        for (const link of pendingSourceLinks) {
          const mappedSourceId = pageMap.get(link.oldSourceId);
          if (mappedSourceId) {
            app.db.prepare('UPDATE pages SET source_page_id = ? WHERE id = ?').run(mappedSourceId, link.newPageId);
          }
        }

        const flowCounts = importFlows(app.db, bundle, newProjectId, epMap, reqMap, pageMap);

        const drafts = Array.isArray(bundle.workingDrafts) ? bundle.workingDrafts : [];
        // Page content is atomic v2 only (never a legacy write): the bundle's page heads, or for an older bundle
        // a page's current legacy draft, become each page's first head. History slots are dropped.
        const pageContentsCount = importPageContents(app.db, {
          projectId: newProjectId, pageMap, actor, pageContents: bundle.pageContents,
          legacyPageDrafts: drafts.filter((d) => String(d.entity_type ?? '').startsWith('page')),
        });
        let draftsCount = pageContentsCount;
        for (const d of drafts) {
          const entityType = String(d.entity_type ?? '');
          if (entityType.startsWith('page')) continue;
          const mappedEntityId = reqMap.get(String(d.entity_id ?? ''));
          if (!mappedEntityId) continue;
          const content = String(d.content ?? '');
          app.db
            .prepare(
              `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              createId('dr'),
              newProjectId,
              entityType,
              mappedEntityId,
              String(d.slot ?? 'current'),
              content,
              sha256(content),
              now
            );
          draftsCount++;
        }

        const verMap = new Map<string, string>();
        for (const v of Array.isArray(bundle.versions) ? bundle.versions : []) {
          const newVerId = createId('ver');
          verMap.set(String(v.id ?? ''), newVerId);
          app.db
            .prepare(
              `INSERT INTO project_versions (id, project_id, code, title, status, notes, sort_order, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newVerId,
              newProjectId,
              String(v.code ?? 'v1.0'),
              String(v.title ?? '导入版本'),
              String(v.status ?? 'planning'),
              String(v.notes ?? ''),
              Number(v.sort_order ?? 0),
              now,
              now
            );
        }
        for (const link of Array.isArray(bundle.versionRequirements) ? bundle.versionRequirements : []) {
          const mv = verMap.get(String(link.version_id));
          const mr = reqMap.get(String(link.requirement_id));
          if (mv && mr) {
            app.db
              .prepare('INSERT OR IGNORE INTO project_version_requirements (version_id, requirement_id) VALUES (?, ?)')
              .run(mv, mr);
          }
        }

        if (bundle.charter && typeof bundle.charter === 'object') {
          app.db
            .prepare(
              `INSERT INTO project_charters (project_id, vision, problem_statement, target_users, non_goals, success_summary, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              newProjectId,
              String(bundle.charter.vision ?? ''),
              String(bundle.charter.problem_statement ?? ''),
              String(bundle.charter.target_users ?? ''),
              String(bundle.charter.non_goals ?? ''),
              String(bundle.charter.success_summary ?? ''),
              actor,
              now
            );
        }

        let kpisCount = 0;
        for (const k of Array.isArray(bundle.kpis) ? bundle.kpis : []) {
          app.db
            .prepare(
              `INSERT INTO project_kpis (id, project_id, name, metric_unit, baseline_value, target_value, current_value, status, owner, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              createId('kpi'),
              newProjectId,
              String(k.name ?? 'KPI').slice(0, 120),
              String(k.metric_unit ?? ''),
              String(k.baseline_value ?? ''),
              String(k.target_value ?? ''),
              String(k.current_value ?? ''),
              ['on_track', 'at_risk', 'achieved', 'paused'].includes(String(k.status)) ? String(k.status) : 'on_track',
              String(k.owner ?? ''),
              now,
              now
            );
          kpisCount++;
        }

        let competitorsCount = 0;
        for (const c of Array.isArray(bundle.competitors) ? bundle.competitors : []) {
          app.db
            .prepare(
              `INSERT INTO project_competitors (id, project_id, name, url, strengths, weaknesses, differentiation, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              createId('cmp'),
              newProjectId,
              String(c.name ?? '竞品').slice(0, 120),
              String(c.url ?? ''),
              String(c.strengths ?? ''),
              String(c.weaknesses ?? ''),
              String(c.differentiation ?? ''),
              now,
              now
            );
          competitorsCount++;
        }

        logAudit(app.db, {
          projectId: newProjectId,
          actor,
          action: 'project.import_portable',
          entityType: 'project',
          entityId: newProjectId,
          payload: {
            slug: finalSlug,
            endpoints: epMap.size,
            requirements: reqMap.size,
            pages: pageMap.size,
            drafts: draftsCount,
            pageContents: pageContentsCount,
            sharedAssets: sharedAssetsCount,
            kpis: kpisCount,
            competitors: competitorsCount,
          },
        });

        return {
          projectId: newProjectId,
          slug: finalSlug,
          name: baseName,
          counts: {
            ...flowCounts,
            endpoints: epMap.size,
            requirements: reqMap.size,
            pages: pageMap.size,
            drafts: draftsCount,
            pageContents: pageContentsCount,
            sharedAssets: sharedAssetsCount,
            versions: verMap.size,
            kpis: kpisCount,
            competitors: competitorsCount,
          },
        };
      });

      return reply.code(201).send({ ok: true, ...result });
    }
  );
}

/** Change items from a bundle pass the same validation as a spec edit; older bundles have none. */
function changeItemsText(value: unknown): string {
  if (value == null) return '[]';
  let parsed: unknown;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : undefined;
  } catch {
    parsed = undefined;
  }
  const result = validatePageChangeItems(parsed);
  if ('error' in result) throw new CommandError('迁移包中的页面改版要点无效：' + result.error, 400);
  return JSON.stringify(result.items);
}
