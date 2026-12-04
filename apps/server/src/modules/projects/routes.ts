import { type EndpointKind } from '@persim/shared';
import { canonicalTimeZone, DEFAULT_PROJECT_TIME_ZONE } from '../../utils/time-zone.js';
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runTransaction } from '../../db/connection.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { reserveProjectDirectories } from '../../utils/project-assets.js';
import { recordPreviousPackages } from '../drafts/page-files.js';
import { collectUnreferencedData, recordPurgedDirectory } from '../requirements/purge-assets.js';
import { mapEndpointRow, type EndpointRow } from '../project-config/endpoint-mapper.js';
import type { EndpointCreateResponse, EndpointsListResponse, ProjectDeleteResponse, ProjectResponse, ProjectRestoreResponse, ProjectsListResponse } from '@persim/shared';
import { getOpenDevIssueStatuses } from '../project-config/dictionaries.js';
import { projectScopeSql } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, ProjectSummary } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { isWorkbenchHost, normalizeHostname } from '../isolation/host-guard.js';
import { resolveAnyProject, parseJsonOr, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { CommandError, commandTransaction } from '../../utils/command.js';

/** Another live project already serving this review domain (compared after host normalisation). */
function reviewDomainOwner(db: FastifyInstance['db'], domain: string, exceptProjectId: string | null) {
  const wanted = normalizeHostname(domain);
  if (!wanted) return null;
  const rows = db
    .prepare("SELECT id, name, public_domain FROM projects WHERE deleted_at IS NULL AND public_domain IS NOT NULL AND TRIM(public_domain) != ''")
    .all() as Array<{ id: string; name: string; public_domain: string }>;
  return rows.find(r => r.id !== exceptProjectId && normalizeHostname(r.public_domain) === wanted) ?? null;
}

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brand_color: string;
  logo_url: string | null;
  public_domain: string | null;
  time_zone: string;
  requirement_code_prefix?: string;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  requirement_count: number;
  page_count: number;
  open_work_order_count: number;
  issue_status_counts: string | null;
}



function countOpenIssues(raw: string | null, openStatuses: string[]): number {
  const counts = parseJsonOr<Record<string, number> | null>(raw, null) ?? {};
  return openStatuses.reduce((sum, key) => sum + Number(counts[key] ?? 0), 0);
}

function mapProjectRow(
  row: ProjectRow,
  openIssueStatuses: string[]
): ProjectSummary & { deletedAt: string | null } {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    company: row.company,
    summary: row.summary,
    brandColor: row.brand_color,
    logoUrl: row.logo_url,
    publicDomain: row.public_domain,
    timeZone: row.time_zone,
    requirementCodePrefix: String(row.requirement_code_prefix ?? ''),
    status: row.status,
    requirementCount: Number(row.requirement_count ?? 0),
    pageCount: Number(row.page_count ?? 0),
    openWorkOrderCount: Number(row.open_work_order_count ?? 0),
    // "Open" follows the project's devIssueStatuses dictionary (isOpen), not a fixed list.
    openIssueCount: countOpenIssues(row.issue_status_counts, openIssueStatuses),
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null
  };
}


const PROJECT_SUMMARY_SELECT = `
  SELECT
    p.id, p.slug, p.name, p.company, p.summary, p.brand_color, p.logo_url,
    p.public_domain, p.time_zone, p.requirement_code_prefix, p.status, p.created_at, p.updated_at, p.deleted_at,
    (SELECT COUNT(*) FROM requirements r WHERE r.project_id = p.id AND r.deleted_at IS NULL) AS requirement_count,
    (SELECT COUNT(DISTINCT COALESCE(pg.endpoint_id, '') || '::' || LOWER(TRIM(COALESCE(NULLIF(pg.code, ''), pg.title, pg.id)))) FROM pages pg WHERE pg.project_id = p.id AND pg.deleted_at IS NULL) AS page_count,
    (SELECT COUNT(*) FROM work_orders wo WHERE wo.project_id = p.id AND wo.status IN ('open', 'in_progress', 'rework')) AS open_work_order_count,
    (SELECT json_group_object(status, c) FROM (SELECT di.status, COUNT(*) AS c FROM dev_issues di WHERE di.project_id = p.id GROUP BY di.status)) AS issue_status_counts
  FROM projects p
`;

function purgeProject(
  app: FastifyInstance,
  existing: { id: string; slug: string; name: string },
  auditAction: 'project.deleted' | 'project.purged' = 'project.purged',
  actor: string,
  expectedDeletedAt: string | undefined,
  sessionId: string | null
): void {
  app.db.exec('BEGIN');
  try {
    const current = app.db.prepare('SELECT deleted_at FROM projects WHERE id=?').get(existing.id);
    const observed = expectedDeletedAt ?? app.db.prepare(
      'SELECT deleted_at FROM project_trash_views WHERE session_id=? AND project_id=?'
    ).get(sessionId, existing.id)?.deleted_at;
    if (!current?.deleted_at || current.deleted_at !== observed) {
      throw new CommandError('回收状态已变更，请刷新回收站', 409);
    }
    // A legacy client has no batch identifier. Only a first trash cycle is unambiguous.
    if (expectedDeletedAt === undefined && app.db.prepare(
      "SELECT 1 FROM project_trash_history WHERE project_id=?"
    ).get(existing.id)) throw new CommandError('请提供回收站中的 deletedAt 确认本次删除', 409);
    recordPreviousPackages(app.db, resolveAssetsRootDir(app.db.location()), existing.id);
    recordPurgedDirectory(app.db, existing.id, existing.slug);
    // Capture even noncanonical attachment paths before the project cascades remove their owners.
    app.db.prepare(`INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'purged_attachment',root,storage_path,id,'所属项目已彻底删除，附件文件待人工核对'
      FROM work_order_attachments CROSS JOIN (SELECT 'assets' AS root UNION ALL SELECT 'assets-private') WHERE project_id=?`).run(existing.id);
    app.db
      .prepare(
        'DELETE FROM work_order_comments WHERE work_order_id IN (SELECT id FROM work_orders WHERE project_id = ?)'
      )
      .run(existing.id);

    const projectTables = [
      'requirement_flows', // Cascades board nodes before their referenced pages.
      'notifications',
      'dev_tokens',
      'project_members',
      'integrations',
      'knowledge_rules',
      'pm_skill_runs',
      'dev_issues',
      'api_contracts',
      'guest_links',
      'annotations',
      'work_orders',
      'assets',
      'milestones',
      'working_drafts',
      'page_notifications',
      'page_flow_rules',
      'page_links',
      'pages',
      'requirements',
      'project_standard_overrides',
      'project_release_logs',
      'project_api_docs',
      'endpoints'
    ];
    for (const table of projectTables) {
      app.db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(existing.id);
    }

    app.db.prepare('DELETE FROM projects WHERE id = ?').run(existing.id);

    logAudit(app.db, {
      projectId: null,
      actor,
      action: auditAction,
      entityType: 'project',
      entityId: existing.id,
      payload: { slug: existing.slug, name: existing.name }
    });

    collectUnreferencedData(app.db);
    app.db.exec('COMMIT');
  } catch (err) {
    app.db.exec('ROLLBACK');
    throw err;
  }
}

export async function registerProjectRoutes(app: FastifyInstance): Promise<void> {
  // Match the router's URL parsing exactly. Connection-local triggers protect every writer
  // on the production connection without requiring a custom SQL function in backup tools.
  app.db.function('suria_domain_host', { deterministic: true }, raw => normalizeHostname(raw == null ? null : String(raw)));
  const conflict = `SELECT RAISE(ABORT,'review domain already assigned') WHERE EXISTS (
    SELECT 1 FROM projects p WHERE p.id != NEW.id AND p.deleted_at IS NULL
      AND suria_domain_host(p.public_domain) = suria_domain_host(NEW.public_domain))`;
  app.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS unique_live_domain_insert BEFORE INSERT ON main.projects
    WHEN NEW.deleted_at IS NULL AND NEW.public_domain IS NOT NULL BEGIN ${conflict}; END;
    CREATE TEMP TRIGGER IF NOT EXISTS unique_live_domain_update BEFORE UPDATE OF public_domain,deleted_at ON main.projects
    WHEN NEW.deleted_at IS NULL AND NEW.public_domain IS NOT NULL AND
      (OLD.deleted_at IS NOT NULL OR suria_domain_host(NEW.public_domain) IS NOT suria_domain_host(OLD.public_domain))
    BEGIN ${conflict}; END;`);

  // Keep the last observed deletion across restores and audit-log retention sweeps.
  app.db.exec(`CREATE TABLE IF NOT EXISTS project_trash_history (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, last_deleted_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_trash_views (
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      deleted_at TEXT NOT NULL, PRIMARY KEY(session_id,project_id));
    INSERT OR IGNORE INTO project_trash_history(project_id,last_deleted_at)
      SELECT p.id,MAX(a.created_at) FROM projects p JOIN audit_logs a ON p.id=a.entity_id
      WHERE a.action='project.restored' GROUP BY p.id;
    CREATE TRIGGER IF NOT EXISTS remember_project_restore AFTER UPDATE OF deleted_at ON projects
      WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL BEGIN
        INSERT INTO project_trash_history VALUES (NEW.id,OLD.deleted_at)
          ON CONFLICT(project_id) DO UPDATE SET last_deleted_at=excluded.last_deleted_at;
      END;`);
  const sessionId = (request: FastifyRequest) => resolveSessionUser(app.db, request.cookies[SESSION_COOKIE_NAME])?.sid ?? null;
  const recordView = app.db.prepare('INSERT OR IGNORE INTO project_trash_views(session_id,project_id,deleted_at) VALUES(?,?,?)');
  const mapRow = (row: ProjectRow) => mapProjectRow(row, getOpenDevIssueStatuses(app.db, row.id));
  app.get<{ Querystring: { includeDeleted?: string } }>('/api/projects', async request => {
    const includeDeleted =
      request.query.includeDeleted === '1' || request.query.includeDeleted === 'true';
    const scope = projectScopeSql(request.workbenchProjectScope, 'p.id');
    const whereClause = includeDeleted ? scope.sql : `p.deleted_at IS NULL AND ${scope.sql}`;
    const rows = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE ${whereClause} ORDER BY p.updated_at DESC, p.id DESC`)
      .all(...scope.params) as unknown as ProjectRow[];
    return { projects: rows.map(mapRow) } satisfies ProjectsListResponse;
  });

  app.get('/api/projects/trash', async request => {
    const scope = projectScopeSql(request.workbenchProjectScope, 'p.id');
    const rows = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.deleted_at IS NOT NULL AND ${scope.sql} ORDER BY p.deleted_at DESC`)
      .all(...scope.params) as unknown as ProjectRow[];
    const sid = sessionId(request);
    if (sid && request.method === 'GET') {
      for (const row of rows) recordView.run(sid, row.id, row.deleted_at);
    }
    return { projects: rows.map(mapRow) } satisfies ProjectsListResponse;
  });

  app.post<{
    Body: {
      name?: string;
      requestId?: string;
      slug?: string;
      company?: string;
      summary?: string;
      brandColor?: string;
      logoUrl?: string | null;
      publicDomain?: string | null;
      timeZone?: string;
      requirementCodePrefix?: string;
    };
  }>('/api/projects', async (request, reply) => {
    const body = request.body ?? {};
    const name = String(body.name ?? '').trim();
    if (!name) {
      return reply.code(400).send({ error: '请填写项目名称' });
    }

    const timeZone = body.timeZone === undefined ? DEFAULT_PROJECT_TIME_ZONE : canonicalTimeZone(body.timeZone);
    if (!timeZone) return reply.code(400).send({ error: '请输入有效的 IANA 时区名称' });
    const key = body.requestId;
    if (key !== undefined && (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key))) {
      return reply.code(400).send({ error: '项目创建标识无效' });
    }
    const actor = request.workbenchUser?.id ?? 'local';
    const fingerprint = key && sha256(JSON.stringify([name, body.slug, body.company, body.summary, body.brandColor,
      body.logoUrl, body.publicDomain, timeZone, body.requirementCodePrefix]));
    let id = createId('prj');
    let replayed = false;
    const baseSlug = body.slug ? slugify(body.slug) : slugify(name);
    const ts = nowIso();
    const reqCodePrefix = String(body.requirementCodePrefix ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 16);

    let rollbackDirectories: (() => void) | undefined;
    try {
      runTransaction(app.db, () => {
        if (key) {
          const prior = app.db.prepare(`SELECT r.intent_hash, r.project_id, p.deleted_at FROM project_create_requests r
            LEFT JOIN projects p ON p.id=r.project_id WHERE r.actor_id=? AND r.request_id=?`).get(actor, key);
          if (prior) {
            if (!prior.project_id || prior.deleted_at) throw new CommandError('此次创建的项目已经移除，请查看项目列表', 410);
            if (prior.intent_hash !== fingerprint) throw new CommandError('此次提交已创建项目，请在项目列表中查看', 409);
            id = String(prior.project_id);
            replayed = true;
            return;
          }
        }
        if (typeof body.publicDomain === 'string' && body.publicDomain.trim()) {
          const host = body.publicDomain.trim();
          if (isWorkbenchHost(app.db, host)) throw new CommandError('评审站域名不能使用工作台自己的域名', 400);
          const domainOwner = reviewDomainOwner(app.db, host, null);
          if (domainOwner) throw new CommandError(`域名已被项目「${domainOwner.name}」使用，请换一个域名`, 409);
        }
        const reserved = app.db.prepare(`SELECT 1 FROM projects WHERE slug=?
          UNION ALL SELECT 1 FROM manual_cleanup_items
          WHERE disposition IS NULL AND (relative_path=? OR relative_path LIKE ?) LIMIT 1`);
        const assetsRoot = resolveAssetsRootDir(app.db.location());
        const privateRoot = join(dirname(assetsRoot), 'assets-private');
        let slug = baseSlug;
        while (true) {
          if (!reserved.get(slug, slug, slug + '/%') && !lstatSync(join(privateRoot, slug), { throwIfNoEntry: false })) {
            rollbackDirectories = reserveProjectDirectories(assetsRoot, slug);
            if (rollbackDirectories) break;
          }
          slug = baseSlug + '-' + createId('slug').slice(-4);
        }

        app.db
          .prepare(
            `INSERT INTO projects (id, slug, name, company, summary, brand_color, logo_url, public_domain, requirement_code_prefix, time_zone, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
          )
          .run(
            id,
            slug,
            name,
            String(body.company ?? '').trim(),
            String(body.summary ?? '').trim(),
            body.brandColor && /^#[0-9a-fA-F]{6}$/.test(body.brandColor) ? body.brandColor : '#4F46E5',
            body.logoUrl ?? null,
            body.publicDomain ?? null,
            reqCodePrefix,
            timeZone,
            ts,
            ts
          );
        if (key && fingerprint) {
          app.db.prepare('INSERT INTO project_create_requests (actor_id,request_id,intent_hash,project_id) VALUES (?,?,?,?)')
            .run(actor, key, fingerprint, id);
        }
      });
    } catch (error) {
      rollbackDirectories?.();
      throw error;
    }

    const row = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.id = ?`)
      .get(id) as unknown as ProjectRow;
    return reply.code(replayed ? 200 : 201).send(mapRow(row) satisfies ProjectResponse);
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const row = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE (p.id = ? OR p.slug = ?) AND p.deleted_at IS NULL`)
      .get(request.params.id, request.params.id) as unknown as ProjectRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const endpoints = app.db
      .prepare(
        `SELECT * FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC`
      )
      .all(row.id) as unknown as EndpointRow[];

    const activeEndpoints = endpoints.filter(ep => ep.status !== 'archived');
    const endpointsConfigured = activeEndpoints.filter(ep =>
      Boolean(
        String(ep.tech_stack ?? '').trim() ||
        String(ep.description ?? '').trim() ||
        String(ep.supported_features ?? '').trim() ||
        String(ep.navigation_notes ?? '').trim()
      )
    ).length;

    const reqTotalRow = app.db
      .prepare('SELECT COUNT(*) AS cnt FROM requirements WHERE project_id = ? AND deleted_at IS NULL')
      .get(row.id) as { cnt: number };
    const reqVersionedRow = app.db
      .prepare(
        `SELECT COUNT(DISTINCT r.id) AS cnt
         FROM requirements r
         INNER JOIN project_version_requirements pvr ON pvr.requirement_id = r.id
         WHERE r.project_id = ? AND r.deleted_at IS NULL`
      )
      .get(row.id) as { cnt: number };
    const rulesRow = app.db
      .prepare("SELECT COUNT(*) AS cnt FROM knowledge_rules WHERE project_id = ? AND scope = 'project' AND enabled = 1")
      .get(row.id) as { cnt: number };
    const goldenRow = app.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM endpoint_golden_pages g
         INNER JOIN pages p ON p.id = g.page_id AND p.deleted_at IS NULL
         WHERE g.project_id = ?`
      )
      .get(row.id) as { cnt: number };
    const activeSnapshot = app.db
      .prepare("SELECT 1 FROM review_snapshots WHERE project_id = ? AND status = 'active' LIMIT 1")
      .get(row.id);
    const contractsRow = app.db
      .prepare('SELECT COUNT(*) AS cnt FROM api_contracts WHERE project_id = ?')
      .get(row.id) as { cnt: number };

    return {
      ...mapRow(row),
      endpoints: endpoints.map(mapEndpointRow),
      completeness: {
        endpointsConfigured,
        endpointsTotal: activeEndpoints.length,
        requirementsVersioned: Number(reqVersionedRow?.cnt ?? 0),
        requirementsTotal: Number(reqTotalRow?.cnt ?? 0),
        projectRulesCount: Number(rulesRow?.cnt ?? 0),
        goldenPagesCount: Number(goldenRow?.cnt ?? 0),
        hasPublishedSnapshot: Boolean(activeSnapshot),
        apiContractsCount: Number(contractsRow?.cnt ?? 0),
      },
    };
  });

  app.patch<{
    Params: { id: string };
    Body: {
      name?: string;
      company?: string;
      summary?: string;
      brandColor?: string;
      logoUrl?: string | null;
      publicDomain?: string | null;
      timeZone?: string;
      requirementCodePrefix?: string;
      status?: 'active' | 'archived';
    };
  }>('/api/projects/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | null> = [];

    if (typeof body.name === 'string' && body.name.trim()) {
      updates.push('name = ?');
      params.push(body.name.trim());
    }
    if (typeof body.company === 'string') {
      updates.push('company = ?');
      params.push(body.company.trim());
    }
    if (typeof body.summary === 'string') {
      updates.push('summary = ?');
      params.push(body.summary.trim());
    }
    if (typeof body.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.brandColor)) {
      updates.push('brand_color = ?');
      params.push(body.brandColor);
    }
    if (body.logoUrl !== undefined) {
      updates.push('logo_url = ?');
      params.push(body.logoUrl);
    }
    if (body.publicDomain !== undefined) {
      const normalizedPublicDomain =
        typeof body.publicDomain === 'string' ? body.publicDomain.trim() : '';
      if (normalizedPublicDomain && isWorkbenchHost(app.db, normalizedPublicDomain)) {
        return reply.code(400).send({ error: '评审站域名不能使用工作台自己的域名' });
      }
      const owner = normalizedPublicDomain ? reviewDomainOwner(app.db, normalizedPublicDomain, existing.id) : null;
      if (owner) return reply.code(409).send({ error: `域名已被项目「${owner.name}」使用，请换一个域名` });
      updates.push('public_domain = ?');
      params.push(normalizedPublicDomain ? normalizedPublicDomain : null);
    }
    if (body.timeZone !== undefined) {
      const timeZone = canonicalTimeZone(body.timeZone);
      if (!timeZone) return reply.code(400).send({ error: '请输入有效的 IANA 时区名称' });
      updates.push('time_zone = ?');
      params.push(timeZone);
    }
    if (typeof body.requirementCodePrefix === 'string') {
      const normalizedPrefix = body.requirementCodePrefix
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '')
        .slice(0, 16);
      updates.push('requirement_code_prefix = ?');
      params.push(normalizedPrefix);
    }
    if (body.status === 'active' || body.status === 'archived') {
      updates.push('status = ?');
      params.push(body.status);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso());
      params.push(request.params.id);
      app.db
        .prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
    }

    const row = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.id = ?`)
      .get(request.params.id) as unknown as ProjectRow;
    return mapRow(row) satisfies ProjectResponse;
  });

  app.delete<{
    Params: { id: string };
    Querystring: { purge?: string; permanent?: string; deletedAt?: string };
  }>('/api/projects/:id', async (request, reply) => {
    const existing = resolveAnyProject(app.db, request.params.id);
    if (!existing) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const isPermanent =
      request.query.purge === '1' ||
      request.query.purge === 'true' ||
      request.query.permanent === '1' ||
      request.query.permanent === 'true';

    if (isPermanent) {
      purgeProject(app, existing, 'project.purged', workbenchActor(request, undefined, 'admin'), request.query.deletedAt, sessionId(request));
      return { ok: true, deleted: true, purged: true, id: existing.id } satisfies ProjectDeleteResponse;
    }

    const lastBatch = app.db.prepare('SELECT last_deleted_at FROM project_trash_history WHERE project_id=?').get(existing.id);
    const lastMillis = Date.parse(String(lastBatch?.last_deleted_at));
    const ts = new Date(Math.max(Date.now(), Number.isFinite(lastMillis) ? lastMillis + 1 : 0)).toISOString();
    const moved = app.db.prepare('UPDATE projects SET deleted_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL')
      .run(ts, ts, existing.id);
    if (!moved.changes) return { deleted: true, id: existing.id } satisfies ProjectDeleteResponse;
    const sid = sessionId(request);
    if (sid) recordView.run(sid, existing.id, ts);

    logAudit(app.db, {
      projectId: existing.id,
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'project.deleted',
      entityType: 'project',
      entityId: existing.id,
      payload: { slug: existing.slug, name: existing.name, trashed: true, deletedAt: ts }
    });

    return { deleted: true, id: existing.id } satisfies ProjectDeleteResponse;
  });

  // A trashed project's review domain may have been bound by another project meanwhile. The project
  // itself is closed to edits while in the trash (ADR-020), so restore refuses with REVIEW_DOMAIN_TAKEN
  // and the confirmed retry releases the binding in the same transaction. The retry names the domain
  // and trash batch the user confirmed: if either changed since, it is refused rather than restoring
  // something other than what the dialog promised, and when it succeeds the project has no domain.
  app.post<{ Params: { id: string }; Body: { releaseDomain?: unknown; deletedAt?: string } }>('/api/projects/:id/restore', async (request, reply) => {
    const existing = resolveAnyProject(app.db, request.params.id);
    if (!existing) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    // An unconfirmed `releaseDomain: true` would restore whatever the state is now; ask for a refresh.
    if (request.body?.releaseDomain !== undefined && typeof request.body.releaseDomain !== 'string') {
      return reply.code(409).send({ error: '项目的回收状态或评审域名已变更，请刷新后重试', code: 'RESTORE_STATE_CHANGED' });
    }
    const release = typeof request.body?.releaseDomain === 'string' ? request.body.releaseDomain : undefined;

    const refused = commandTransaction(app.db, reply, () => {
      if (release !== undefined && (release !== existing.public_domain || request.body?.deletedAt !== existing.deleted_at)) {
        throw new CommandError('项目的回收状态或评审域名已变更，请刷新后重试', 409, 'RESTORE_STATE_CHANGED');
      }
      const domainTaken = Boolean(existing.public_domain && (isWorkbenchHost(app.db, existing.public_domain) ||
        reviewDomainOwner(app.db, existing.public_domain, existing.id)));
      if (domainTaken && release === undefined) {
        throw new CommandError('原评审域名已被其他项目使用', 409, 'REVIEW_DOMAIN_TAKEN', { domain: existing.public_domain, deletedAt: existing.deleted_at });
      }
      const releasing = release !== undefined;
      const restored = app.db.prepare(`UPDATE projects SET deleted_at=NULL,updated_at=?${releasing ? ',public_domain=NULL' : ''} WHERE id=? AND deleted_at=?`)
        .run(nowIso(), existing.id, existing.deleted_at);
      if (!restored.changes) throw new CommandError('项目回收状态已变更', 409);
      logAudit(app.db, {
        projectId: existing.id,
        actor: workbenchActor(request, undefined, 'admin'),
        action: 'project.restored',
        entityType: 'project',
        entityId: existing.id,
        payload: { slug: existing.slug, name: existing.name, ...(releasing ? { releasedDomain: existing.public_domain } : {}) }
      });
      return true;
    });
    if (refused !== true) return refused;

    const row = app.db
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.id = ?`)
      .get(existing.id) as unknown as ProjectRow;
    return { ok: true, project: mapRow(row) } satisfies ProjectRestoreResponse;
  });

  app.delete<{ Params: { id: string }; Querystring: { deletedAt?: string } }>('/api/projects/:id/purge', async (request, reply) => {
    const existing = resolveAnyProject(app.db, request.params.id);
    if (!existing) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    purgeProject(app, existing, 'project.purged', workbenchActor(request, undefined, 'admin'), request.query.deletedAt, sessionId(request));
    return { ok: true, purged: true, id: existing.id } satisfies ProjectDeleteResponse;
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id/endpoints', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const rows = app.db
      .prepare('SELECT * FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
      .all(project.id) as unknown as Array<EndpointRow & { template_id?: string | null }>;
    return {
      endpoints: rows.map(r => ({
        ...mapEndpointRow(r),
        templateId: r.template_id ?? null
      }))
    } satisfies EndpointsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      code?: string;
      name?: string;
      kind?: EndpointKind;
      codePrefix?: string;
      viewportWidth?: number;
      viewportHeight?: number;
      deviceFrame?: EndpointDeviceFrame;
      logoUrl?: string | null;
      brandColor?: string;
      techStack?: string;
      templateId?: string | null;
      description?: string;
      targetUsers?: string[];
      supportedFeatures?: string;
      navigationNotes?: string;
      presetMenuPaths?: string[];
    };
  }>('/api/projects/:id/endpoints', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, brand_color FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string; brand_color: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const name = String(body.name ?? '').trim();
    if (!name) {
      return reply.code(400).send({ error: '请填写产品端名称' });
    }

    const id = createId('ep');
    const code = (body.code && body.code.trim()) || slugify(name, 'ep');
    const kind: EndpointKind =
      typeof body.kind === 'string' && body.kind.trim()
        ? body.kind.trim().toLowerCase().slice(0, 40)
        : 'mobile';
    const viewportWidth =
      typeof body.viewportWidth === 'number' && Number.isFinite(body.viewportWidth)
        ? Math.max(0, Math.min(7680, Math.round(body.viewportWidth)))
        : 0;
    const viewportHeight =
      typeof body.viewportHeight === 'number' && Number.isFinite(body.viewportHeight)
        ? Math.max(0, Math.min(4320, Math.round(body.viewportHeight)))
        : 0;
    const deviceFrame: EndpointDeviceFrame =
      body.deviceFrame === 'phone' ||
      body.deviceFrame === 'tablet' ||
      body.deviceFrame === 'none'
        ? body.deviceFrame
        : 'auto';
    const codePrefix = String(body.codePrefix ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const templateId =
      typeof body.templateId === 'string' && body.templateId.trim()
        ? body.templateId.trim()
        : null;
    const description = String(body.description ?? '').trim();
    const targetUsersJson = JSON.stringify(
      Array.isArray(body.targetUsers)
        ? body.targetUsers.map(v => String(v ?? '').trim()).filter(Boolean)
        : []
    );
    const supportedFeatures = String(body.supportedFeatures ?? '').trim();
    const navigationNotes = String(body.navigationNotes ?? '').trim();
    const menuPathsJson = JSON.stringify(
      Array.isArray(body.presetMenuPaths)
        ? Array.from(new Set(body.presetMenuPaths.map(v => String(v ?? '').trim()).filter(Boolean))).slice(0, 120)
        : []
    );
    const ts = nowIso();

    app.db
      .prepare(
        `INSERT INTO endpoints (
           id, project_id, code, name, kind, code_prefix, viewport_width, viewport_height, device_frame,
           logo_url, brand_color, tech_stack, template_id,
           description, target_users_json, supported_features, navigation_notes, menu_paths_json,
           status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(
        id,
        project.id,
        code,
        name,
        kind,
        codePrefix,
        viewportWidth,
        viewportHeight,
        deviceFrame,
        body.logoUrl ?? null,
        body.brandColor && /^#[0-9a-fA-F]{6}$/.test(body.brandColor)
          ? body.brandColor
          : project.brand_color,
        String(body.techStack ?? '').trim(),
        templateId,
        description,
        targetUsersJson,
        supportedFeatures,
        navigationNotes,
        menuPathsJson,
        ts
      );

    const row = app.db
      .prepare('SELECT * FROM endpoints WHERE id = ?')
      .get(id) as unknown as EndpointRow & { template_id?: string | null };
    return reply.code(201).send({
      ...mapEndpointRow(row),
      templateId: row.template_id ?? null
    } satisfies EndpointCreateResponse);
  });
}
