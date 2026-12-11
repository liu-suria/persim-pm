import { requestHost } from '../../utils/request-origin.js';
import { isWorkbenchHost } from '../isolation/host-guard.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { mayIssueMemberToken } from '../project-config/permissions.js';
import { canAccessIssue, canAccessReviewTarget, resolveReviewTargetActor } from '../review-access/target-scope.js';
import { ensureDevIssueCategory } from '../project-config/dictionaries.js';
import { listEnabledProjectStatuses } from '../project-config/status-config.js';
import { isValidDevIssueStatus } from '../project-config/dictionaries.js';
import { mintDevToken } from '../project-config/dev-token-mint.js';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { type ContractRow, type DevIssueRow, mapContractRow, mapDevIssueRow, serializeContractSummaryPayload, savePublishedContractAck, loadDevIssue } from '../dev-collab/contract-service.js';
import { createNotification, dispatchRoutedNotification } from '../notifications/delivery.js';
import { tokenOwner, resolveActorDevTrack, resolveReviewActor, resolveReviewPublicOrigin } from '../review-access/review-actor.js';
import { buildReviewDevPrompt, buildRoleAgentGuide } from './prompt-builder.js';
import { acceptsReviewViewer, reviewViewerKey, reviewViewerKeyFor } from './review-viewer.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import { memberForOwnRevocation } from '../review-access/review-credentials.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { PROJECT_NOT_FOUND, resolveActiveProject, resolveAnyProject } from '../../utils/primitives.js';

export function registerReviewDevCollabRoutes(app: FastifyInstance): void {
  function activeRequirementTokens(projectId: string, owner: string): number {
    const row = app.db.prepare(`SELECT count(*) AS count FROM dev_tokens WHERE project_id = ?
      AND review_owner = ? AND review_token_kind = 'requirement' AND revoked_at IS NULL`).get(projectId, owner);
    return Number(row?.count ?? 0);
  }

  /** Statuses this actor may set, labelled from the project config (page scope wins). */
  const guideStatusesFor = (
    projectId: string,
    actorInfo: ReturnType<typeof resolveReviewActor>
  ): Array<{ key: string; label: string }> => {
    if (actorInfo.workbenchSession) return [];
    const enabled = [
      ...listEnabledProjectStatuses(app.db, projectId, 'page'),
      ...listEnabledProjectStatuses(app.db, projectId, 'requirement')
    ];
    const byKey = new Map<string, string>();
    for (const st of enabled) if (!byKey.has(st.key)) byKey.set(st.key, st.label);
    return actorInfo.rolePermissions.allowedReviewStatuses
      .filter(key => byKey.has(key))
      .map(key => ({ key, label: byKey.get(key) as string }));
  };

  // 6c. Formal Review Site Dev Issues (list / create / update)
  app.get<{
    Params: { id: string };
    Querystring: { requirementId?: string; status?: string };
  }>('/api/projects/:id/review-dev-issues', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const projectId = project.id;
    const actorInfo = resolveReviewTargetActor(app.db, request, projectId);
    if (!actorInfo.isMemberOrWorkbench || !actorInfo.rolePermissions.canViewDevIssues) {
      return { issues: [] };
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [projectId];
    if (request.query.requirementId) {
      clauses.push('requirement_id = ?');
      params.push(request.query.requirementId);
    }
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }

    const limitSql = actorInfo.allowedRequirementIds ? '' : ' LIMIT 1000';
    const rows = app.db
      .prepare(`SELECT * FROM dev_issues WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC${limitSql}`)
      .all(...params) as unknown as DevIssueRow[];

    const scopedRows = actorInfo.allowedRequirementIds
      ? rows.filter(r => canAccessIssue(app.db, projectId, actorInfo, r)).slice(0, 1000)
      : rows;

    return { issues: scopedRows.map(mapDevIssueRow) };
  });

  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      description?: string;
      category?: string;
      requirementId?: string | null;
      pageId?: string | null;
      fromTrack?: string;
      toTrack?: string;
    };
  }>('/api/projects/:id/review-dev-issues', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const projectId = project.id;

    const actorInfo = resolveReviewTargetActor(app.db, request, projectId);
    if (!actorInfo.isMemberOrWorkbench || !actorInfo.rolePermissions.canViewDevIssues) {
      return reply
        .code(403)
        .send({ error: '请先以项目成员或工作台账号登录' });
    }

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    if (!title) {
      return reply.code(400).send({ error: '请填写问题标题' });
    }

    if (!canAccessReviewTarget(app.db, projectId, actorInfo, body.requirementId, body.pageId)) {
      return reply.code(403).send({ error: '该研发问题的目标超出当前账号的授权范围' });
    }
    const id = createId('iss');
    const ts = nowIso();
    const fromTrack = String(body.fromTrack ?? 'frontend').trim() || 'frontend';
    const toTrack = String(body.toTrack ?? 'product').trim() || 'product';
    const category = ensureDevIssueCategory(app.db, projectId, String(body.category ?? 'clarification'));
    const description = String(body.description ?? '').trim();

    app.db
      .prepare(
        `INSERT INTO dev_issues (
           id, project_id, requirement_id, contract_id, page_id, work_order_id,
           from_track, to_track, category, title, description, reply, status, created_at, updated_at
         ) VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, '', 'open', ?, ?)`
      )
      .run(
        id,
        projectId,
        body.requirementId ?? null,
        body.pageId ?? null,
        fromTrack,
        toTrack,
        category,
        title,
        description,
        ts,
        ts
      );

    logAudit(app.db, {
      projectId,
      actor: actorInfo.actor,
      action: 'dev_issue.created',
      entityType: 'dev_issue',
      entityId: id,
      payload: { fromTrack, toTrack, category, title, source: 'review-site' }
    });

    dispatchRoutedNotification(app.db, {
      projectId,
      eventKey: 'dev_issue_created',
      notificationType: 'dev_issue.created',
      title: `新研发协同问题：${title}`,
      body: description || `${fromTrack} → ${toTrack} (${category})`,
      targetTab: 'dev-collab',
      targetId: id,
      entityType: body.requirementId ? 'requirement' : body.pageId ? 'page' : '',
      entityId: body.requirementId || body.pageId || null,
      actor: actorInfo.notificationActor
    });

    const row = loadDevIssue(app.db, id)!;
    return reply.code(201).send({ issue: mapDevIssueRow(row) });
  });

  app.patch<{
    Params: { id: string; issueId: string };
    Body: {
      status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
      reply?: string;
    };
  }>('/api/projects/:id/review-dev-issues/:issueId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const projectId = project.id;

    const actorInfo = resolveReviewTargetActor(app.db, request, projectId);
    if (!actorInfo.isMemberOrWorkbench || !actorInfo.rolePermissions.canViewDevIssues) {
      return reply
        .code(403)
        .send({ error: '请先以项目成员或工作台账号登录' });
    }

    const existing = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ? AND project_id = ?')
      .get(request.params.issueId, projectId) as unknown as DevIssueRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '研发问题不存在' });
    }

    if (!canAccessIssue(app.db, projectId, actorInfo, existing)) {
      return reply.code(403).send({ error: '该研发问题的目标超出当前账号的授权范围' });
    }
    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      const nextStatus = String(body.status).trim();
      if (!isValidDevIssueStatus(app.db, projectId, nextStatus)) {
        return reply.code(400).send({ error: `研发问题状态无效：${body.status}` });
      }
      updates.push('status = ?');
      params.push(nextStatus.slice(0, 32));
    }

    const trimmedReply = typeof body.reply === 'string' ? body.reply.trim() : undefined;
    if (trimmedReply !== undefined) {
      updates.push('reply = ?');
      params.push(trimmedReply);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE dev_issues SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      if (trimmedReply && trimmedReply !== existing.reply) {
        createNotification(app.db, {
          projectId,
          type: 'dev_issue.replied',
          title: `研发协同问题已回复：${existing.title}`,
          body: trimmedReply,
          targetTab: 'dev-collab',
          targetId: existing.id
        });
      }

      logAudit(app.db, {
        projectId,
        actor: actorInfo.actor,
        action: 'dev_issue.updated',
        entityType: 'dev_issue',
        entityId: existing.id,
        payload: {
          status: body.status,
          hasReply: Boolean(trimmedReply),
          source: 'review-site'
        }
      });
    }

    const row = loadDevIssue(app.db, existing.id)!;
    return { issue: mapDevIssueRow(row) };
  });

  app.post<{
    Params: { id: string; contractId: string };
    Body: { role?: string; note?: string; specHash?: string; expectedVersion?: string };
  }>('/api/projects/:id/review-contracts/:contractId/ack', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const projectId = project.id;

    const actorInfo = resolveReviewTargetActor(app.db, request, projectId);
    if (!actorInfo.isMemberOrWorkbench || !actorInfo.rolePermissions.canViewContracts) {
      return reply
        .code(403)
        .send({ error: '请先以项目成员或工作台账号登录' });
    }

    const existing = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ? AND project_id = ?')
      .get(request.params.contractId, projectId) as unknown as ContractRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '接口契约不存在' });
    }

    if (!canAccessReviewTarget(app.db, projectId, actorInfo, existing.requirement_id)) {
      return reply.code(403).send({ error: '该接口契约超出当前账号的授权范围' });
    }
    const mapped = mapContractRow(existing);
    const body = request.body ?? {};
    const actor = actorInfo.actor || 'member';
    const role = String(body.role ?? actorInfo.memberSession?.role ?? 'dev').trim() || 'dev';
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : undefined;
    const ackedAt = nowIso();

    const filteredAcks = mapped.acks.filter(
      a => !(a.actor === actor && a.version === existing.version)
    );
    const nextAcks = [
      {
        track: role,
        actor,
        version: existing.version,
        specHash: mapped.specHash,
        createdAt: ackedAt,
        ...(note ? { note } : {})
      },
      ...filteredAcks
    ].slice(0, 50);

    const payloadJson = serializeContractSummaryPayload(
      mapped.pathsSummary,
      mapped.alignment,
      mapped.diff,
      [...nextAcks, ...mapped.staleAcks]
    );
    const saved = savePublishedContractAck(app.db, existing, body.expectedVersion, body.specHash, payloadJson, ackedAt);
    if (!saved.ok) return reply.code(saved.statusCode).send({ error: saved.error });

    logAudit(app.db, {
      projectId,
      actor,
      action: 'api_contract.acked',
      entityType: 'api_contract',
      entityId: existing.id,
      payload: { role, version: existing.version, note, source: 'review-site' }
    });

    return { contract: saved.contract };
  });

  // 6d. Requirement Dev Prompt Generation & Personal Dev Token Management
  app.get<{
    Params: { id: string };
    Querystring: { requirementId?: string };
  }>('/api/projects/:id/review-dev-prompt', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const actorInfo = resolveReviewActor(app.db, request, project.id);
    const owner = tokenOwner(actorInfo);
    if (!owner || !actorInfo.rolePermissions.canUseDevPrompt) {
      return {
        enabled: false,
        canPrompt: false,
        promptMode: null,
        siteReady: true,
        published: false,
        track: 'fullstack',
        activeTokenCount: 0
      };
    }

    const reqId = (request.query?.requirementId ?? '').trim();
    let published = true;
    if (reqId) {
      const active = activeReviewSnapshot(app.db, project.id);
      const reqRow = (active?.manifest.confirmedOnly ? snapshotRows(active, 'requirements').find(r =>
        [r.id, r.code].some(value => String(value).toLowerCase() === reqId.toLowerCase())) : app.db
        .prepare(
          'SELECT id, confirmed_version, review_status FROM requirements WHERE project_id = ? AND deleted_at IS NULL AND (id = ? OR LOWER(code) = LOWER(?))'
        )
        .get(project.id, reqId, reqId)) as
        | { id: string; confirmed_version: number; review_status: string }
        | undefined;
      if (actorInfo.allowedRequirementIds && (!reqRow || !actorInfo.allowedRequirementIds.has(reqRow.id))) {
        return reply.code(403).send({ error: '当前账号无权访问该需求' });
      }
      published = Boolean(reqRow && Number(reqRow.confirmed_version ?? 0) > 0);
    }


    const defaultRoleTrack = actorInfo.rolePermissions.defaultTrack;
    const track =
      defaultRoleTrack === 'frontend' || defaultRoleTrack === 'backend' || defaultRoleTrack === 'fullstack'
        ? defaultRoleTrack
        : resolveActorDevTrack(app.db, project.id, actorInfo);

    return {
      enabled: true,
      canPrompt: true,
      promptMode: actorInfo.rolePermissions.promptMode,
      siteReady: true,
      published,
      track,
      activeTokenCount: activeRequirementTokens(project.id, owner)
    };
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string;
      track?: 'frontend' | 'backend' | 'fullstack';
    };
  }>('/api/projects/:id/review-dev-prompt', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const actorInfo = resolveReviewActor(app.db, request, project.id);
    const owner = tokenOwner(actorInfo);
    if (!owner || !actorInfo.rolePermissions.canUseDevPrompt) {
      return reply
        .code(403)
        .send({ error: '当前角色无权生成开发/测试提示词' });
    }

    if (actorInfo.memberSession && !mayIssueMemberToken(app.db, project.id, actorInfo.rolePermissions.normalizedRole, 'requirement')) {
      return reply.code(403).send({ error: '当前角色无权签发需求令牌' });
    }
    const reqQuery = String(request.body?.requirementId ?? '').trim();
    if (!reqQuery) {
      return reply.code(400).send({ error: '请提供 requirementId' });
    }

    const active = activeReviewSnapshot(app.db, project.id);
    const snapshot = active?.manifest.confirmedOnly ? active : undefined;
    const reqRow = (snapshot ? snapshotRows(snapshot, 'requirements').find(r =>
      [r.id, r.code].some(value => String(value).toLowerCase() === reqQuery.toLowerCase())) : app.db
      .prepare(
        `SELECT id, code, title, summary, priority, review_status, confirmed_version
         FROM requirements
         WHERE project_id = ? AND deleted_at IS NULL AND (id = ? OR LOWER(code) = LOWER(?))`
      )
      .get(project.id, reqQuery, reqQuery)) as
      | {
          id: string;
          code: string;
          title: string;
          summary: string;
          priority: string;
          review_status: string;
          confirmed_version: number;
        }
      | undefined;

    if (!reqRow) {
      return reply.code(404).send({ error: '需求不存在' });
    }
    if (actorInfo.allowedRequirementIds && !actorInfo.allowedRequirementIds.has(reqRow.id)) {
      return reply.code(403).send({ error: '当前账号无权访问该需求' });
    }

    const isQaPrompt = actorInfo.rolePermissions.promptMode === 'qa';
    const requestedTrack = request.body?.track;
    const defaultRoleTrack = actorInfo.rolePermissions.defaultTrack;
    if (requestedTrack !== undefined && !['frontend', 'backend', 'fullstack'].includes(requestedTrack)) {
      return reply.code(400).send({ error: '无效的令牌 track' });
    }
    if (requestedTrack && ['frontend', 'backend'].includes(defaultRoleTrack) && requestedTrack !== defaultRoleTrack) {
      return reply.code(403).send({ error: '请求的 track 超出成员授权' });
    }
    const track: 'frontend' | 'backend' | 'fullstack' =
      requestedTrack === 'frontend' || requestedTrack === 'backend' || requestedTrack === 'fullstack'
        ? requestedTrack
        : defaultRoleTrack === 'frontend' || defaultRoleTrack === 'backend' || defaultRoleTrack === 'fullstack'
          ? defaultRoleTrack
          : resolveActorDevTrack(app.db, project.id, actorInfo);

    // Labels are for display. Rotate by stable owner and requirement in one transaction.
    const tokenLabel = `review:${actorInfo.actor}:${reqRow.code}`;
    const ts = nowIso();
    const { id: tokenId, rawToken, tokenHash, tokenPrefix } = mintDevToken();

    runTransaction(app.db, () => {
      app.db
        .prepare(
          `UPDATE dev_tokens SET revoked_at = ?
           WHERE project_id = ? AND review_owner = ? AND review_token_kind = 'requirement' AND review_requirement_id = ? AND revoked_at IS NULL`
        )
        .run(ts, project.id, owner, reqRow.id);
      app.db
        .prepare(
          `INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at, review_owner, review_token_kind, review_requirement_id, issued_auth_off)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requirement', ?, ?)`
        )
        .run(tokenId, project.id, tokenLabel, track, tokenHash, tokenPrefix, ts, owner, reqRow.id, app.authRequired ? 0 : 1);

      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor,
        action: 'review_dev_prompt.issued',
        entityType: 'dev_token',
        entityId: tokenId,
        payload: { reviewOwner: owner, requirementId: reqRow.id, requirementCode: reqRow.code, track, tokenPrefix }
      });
    });

    const pages = (snapshot ? snapshotRows(snapshot, 'pages', reqRow.id).map(page => {
      const endpoint = snapshot.manifest.catalog?.endpoints.find(ep => ep.id === page.endpoint_id);
      return {...page, endpoint_name:endpoint?.name ?? null, endpoint_code:endpoint?.code ?? null};
    }) : app.db
      .prepare(
        `SELECT pg.id, pg.code, pg.title, pg.review_status, ep.name AS endpoint_name, ep.code AS endpoint_code
         FROM pages pg
         LEFT JOIN endpoints ep ON ep.id = pg.endpoint_id
         WHERE pg.project_id = ? AND pg.requirement_id = ? AND pg.deleted_at IS NULL
         ORDER BY pg.sort_order ASC, pg.code ASC`
      )
      .all(project.id, reqRow.id)) as Array<{
      id: string;
      code: string;
      title: string;
      review_status: string;
      endpoint_name: string | null;
      endpoint_code: string | null;
    }>;

    const contracts = !actorInfo.rolePermissions.canViewContracts ? [] : app.db
      .prepare(
        `SELECT id, title, version, status, endpoint_count
         FROM api_contracts
         WHERE project_id = ? AND status = 'published' AND (requirement_id IS NULL OR requirement_id = ?)
         ORDER BY updated_at DESC, id DESC`
      )
      .all(project.id, reqRow.id) as Array<{
      id: string;
      title: string;
      version: string;
      status: string;
      endpoint_count: number;
    }>;

    // The same contracts that point at an external document (including ones converted from old API doc links).
    const apiDocItems = !actorInfo.rolePermissions.canViewContracts ? [] : (app.db
      .prepare(
        `SELECT title AS type, json_extract(spec_text, '$.externalDocs.url') AS url
         FROM api_contracts
         WHERE project_id = ? AND status = 'published' AND (requirement_id IS NULL OR requirement_id = ?)
           AND json_valid(spec_text) AND json_type(spec_text, '$.externalDocs.url') = 'text'
           AND trim(json_extract(spec_text, '$.externalDocs.url')) != ''
         ORDER BY created_at ASC, id ASC`
      )
      .all(project.id, reqRow.id) as Array<{ type: string; url: string }>);

    const origin = resolveReviewPublicOrigin(request, project.public_domain);
    const prompt = buildReviewDevPrompt({
      projectName: project.name,
      origin,
      reqRow,
      pages,
      contracts,
      apiDocItems,
      track,
      isQaPrompt
    });

    reply.header('Cache-Control', 'no-store');
    return {
      rawToken,
      prompt,
      track,
      tokenPrefix,
      activeTokenCount: activeRequirementTokens(project.id, owner)
    };
  });

  app.post<{
    Params: { id: string };
    Body: { requirementId?: string; reason?: string };
  }>('/api/projects/:id/review-dev-token/revoke', async (request, reply) => {
    // Revocation also runs for a project in the trash, or the tokens return with a restore (ADR-020).
    // The route is public so it reaches here in that state; the caller's identity is checked below.
    const project = resolveAnyProject(app.db, request.params.id);
    const actorInfo = project ? resolveReviewActor(app.db, request, project.id) : null;
    const scoped = actorInfo?.workbenchSession ?? null;
    const scope = scoped ? getWorkbenchProjectScope(app.db, scoped.user) : null;
    const workbench = project && (!scope || scope.has(project.id)) ? scoped : null;
    const expected = request.headers['x-expected-viewer'];
    // One answer for every caller without a usable identity, so the response does not reveal
    // whether the project exists.
    const refuse = () => reply.code(403).send({ error: '请先以项目成员或工作台账号登录' });
    if (!project || !actorInfo) return refuse();

    let owner: string | null;
    if (!expected) {
      // A page loaded before 1.2.31 sends no viewer. It gets exactly 1.2.30's answer: the sessions as
      // filtered, no trash, and a workbench account outside its project scope is refused.
      if (project.deleted_at || (scoped && !workbench)) return refuse();
      owner = tokenOwner(actorInfo);
      if (!owner) return refuse();
    } else {
      // A session hook filters a signed member cookie on a read-only or trashed project. Revalidate
      // that cookie for self-revocation only, never on the workbench host, which ignores member cookies
      // (owner decision 2026-12-04). A former review host still revokes, as in 1.2.30.
      const member = actorInfo.memberSession ?? (!(app.authRequired && isWorkbenchHost(app.db, requestHost(request))) && (project.deleted_at || project.status !== 'active')
        ? memberForOwnRevocation(app.db, app.parseCookie(request.headers.cookie ?? '')[MEMBER_COOKIE_NAME], project.id)
        : null);
      owner = tokenOwner({ memberSession: member, workbenchSession: workbench });
      if (!owner) return refuse();
      const authorizedActor = { ...actorInfo, workbenchSession: workbench };
      const viewer = reviewViewerKeyFor(app.db, request, project.id, authorizedActor);
      // A page opened before archival carries the viewer that included this member.
      // Only allow this compatibility match for pure members (no active workbench session)
      // so a pre-upgrade dual-cookie tab with the old combined viewer key gets 409 VIEWER_CHANGED.
      const previousViewer = !actorInfo.workbenchSession && member && !actorInfo.memberSession ? reviewViewerKey({
        projectId: project.id, memberId: member.memberId, workbenchUserId: null
      }) : undefined;
      if (!acceptsReviewViewer(request, reply, viewer, previousViewer)) return reply;
      // Revoke the tokens of the identity the page shows, the ones its count used. A page reopened
      // after archival shows the identity without the filtered member.
      if (previousViewer && expected === viewer && viewer !== previousViewer) {
        owner = tokenOwner({ memberSession: null, workbenchSession: workbench });
        if (!owner) return refuse();
      }
    }
    const signer = owner.startsWith('member:') ? actorInfo.memberSession?.username
      ?? memberForOwnRevocation(app.db, app.parseCookie(request.headers.cookie ?? '')[MEMBER_COOKIE_NAME], project.id)?.username
      : undefined;

    const ts = nowIso();
    const revoked = Number(app.db.prepare(`UPDATE dev_tokens SET revoked_at = ?
      WHERE project_id = ? AND review_owner = ? AND review_token_kind = 'requirement' AND revoked_at IS NULL`)
      .run(ts, project.id, owner).changes);

    if (revoked > 0) {
      logAudit(app.db, {
        projectId: project.id,
        actor: signer ?? actorInfo.actor,
        action: 'review_dev_token.revoked_mine',
        entityType: 'dev_token',
        entityId: project.id,
        payload: {
          revokedCount: revoked,
          requirementId: request.body?.requirementId ?? null,
          reason: request.body?.reason ?? '需求页撤销'
        }
      });
    }

    return {
      ok: true,
      revoked,
      activeTokenCount: activeRequirementTokens(project.id, owner)
    };
  });

  // 6e. Role-tailored Agent Onboarding Guide + 1-Click Personal Token Rotation
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/review-agent-guide',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      const owner = tokenOwner(actorInfo);
      if (!owner) {
        return reply.code(401).send({ error: '请先登录项目成员账号查看 Agent 接入指南' });
      }

      const role = actorInfo.workbenchSession
        ? 'admin'
        : actorInfo.rolePermissions.normalizedRole || 'customer';
      const origin = resolveReviewPublicOrigin(request, project.public_domain);

      const activeToken = app.db
        .prepare(
          `SELECT id, token_prefix, track, created_at, last_used_at
           FROM dev_tokens
           WHERE project_id = ? AND review_owner = ? AND review_token_kind = 'personal' AND revoked_at IS NULL
           ORDER BY created_at DESC, id DESC LIMIT 1`
        )
        .get(project.id, owner) as
        | {
            id: string;
            token_prefix: string;
            track: string;
            created_at: string;
            last_used_at: string | null;
          }
        | undefined;

      const guide = buildRoleAgentGuide({
        role,
        projectName: project.name,
        projectSlug: project.slug,
        origin,
        allowedStatuses: guideStatusesFor(project.id, actorInfo)
      });

      return {
        guide,
        tokenState: {
          hasActiveToken: Boolean(activeToken),
          tokenPrefix: activeToken?.token_prefix ?? null,
          track: activeToken?.track ?? null,
          createdAt: activeToken?.created_at ?? null,
          lastUsedAt: activeToken?.last_used_at ?? null
        }
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/review-agent-token/rotate',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      const owner = tokenOwner(actorInfo);
      if (!owner) {
        return reply.code(401).send({ error: '请先登录项目成员账号' });
      }

      const role = actorInfo.workbenchSession
        ? 'admin'
        : actorInfo.rolePermissions.normalizedRole || 'customer';
      if (actorInfo.memberSession && !mayIssueMemberToken(app.db, project.id, actorInfo.rolePermissions.normalizedRole, 'personal')) {
        return reply.code(403).send({ error: '客户/业务方账号不支持签发开发接入令牌' });
      }

      const defaultTrack = actorInfo.rolePermissions.defaultTrack;
      const track: 'frontend' | 'backend' | 'fullstack' =
        defaultTrack === 'frontend' || defaultTrack === 'backend' || defaultTrack === 'fullstack'
          ? defaultTrack
          : 'fullstack';

      const personalLabel = `review:personal:${actorInfo.actor}`;
      const ts = nowIso();

      app.db
        .prepare(
          `UPDATE dev_tokens SET revoked_at = ?
           WHERE project_id = ? AND review_owner = ? AND review_token_kind = 'personal' AND revoked_at IS NULL`
        )
        .run(ts, project.id, owner);

      const { id: tokenId, rawToken, tokenHash, tokenPrefix } = mintDevToken();

      app.db
        .prepare(
          `INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at, review_owner, review_token_kind, issued_auth_off)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'personal', ?)`
        )
        .run(tokenId, project.id, personalLabel, track, tokenHash, tokenPrefix, ts, owner, app.authRequired ? 0 : 1);

      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor,
        action: 'review_agent_token.rotated',
        entityType: 'dev_token',
        entityId: tokenId,
        payload: { reviewOwner: owner, role, track, tokenPrefix }
      });

      const origin = resolveReviewPublicOrigin(request, project.public_domain);
      const guide = buildRoleAgentGuide({
        role,
        projectName: project.name,
        projectSlug: project.slug,
        origin,
        allowedStatuses: guideStatusesFor(project.id, actorInfo)
      });

      reply.header('Cache-Control', 'no-store');
      return {
        ok: true,
        rawToken,
        tokenPrefix,
        track,
        createdAt: ts,
        guide
      };
    }
  );
}
