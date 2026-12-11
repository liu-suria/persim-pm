import { assertWorkbenchProjectAccess, liveProjectSql, projectScopeSql } from '../auth/project-scope.js';
import type { FastifyInstance } from 'fastify';
import type { AnnotationCommentCreateResponse, AnnotationDeleteResponse, AnnotationResponse, AnnotationsListResponse } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { annotationRequirementId, annotationVisibleTo, isRestrictedScope, resolveReviewTargetActor, isAnnotationWithinActorScope } from '../review-access/target-scope.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { type AnnotationAnchorRow, loadAnnotation } from '../work-order-model/work-order-pipeline.js';
import { workbenchActor } from '../../utils/actor.js';
import { VALID_ANNOTATION_STATUSES, loadAnnotationCommentsMap, mapAnnotationCommentRow, mapAnnotationRow, mapAnnotationRowsWithComments, visibleAnnotation, type AnnotationCommentRow } from './service.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export async function registerAnnotationRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Querystring: {
      projectId?: string;
      workOrderId?: string;
      requirementId?: string;
      milestoneId?: string;
      pageId?: string;
      targetType?: string;
      targetId?: string;
      includeUnassigned?: string;
      status?: string;
    };
  }>('/api/annotations', async request => {
    const clauses: string[] = [];
    const params: string[] = [];

    const scope = projectScopeSql(request.workbenchProjectScope, 'project_id');
    clauses.push(scope.sql, liveProjectSql('project_id'));
    params.push(...scope.params);
    if (request.query.projectId) {
      clauses.push('project_id = ?');
      params.push(request.query.projectId);
    }
    const pageId =
      request.query.pageId?.trim() ||
      (request.query.targetType === 'page' ? request.query.targetId?.trim() : undefined);
    const workOrderId = request.query.workOrderId?.trim();
    const requirementId = request.query.requirementId?.trim();
    const includeUnassigned =
      request.query.includeUnassigned === '1' || request.query.includeUnassigned === 'true';

    if (includeUnassigned && (workOrderId || requirementId || pageId)) {
      // Closed-loop query: return annotations bound to this work order, its page, OR its requirement/pages
      const orParts: string[] = [];
      if (workOrderId) {
        orParts.push('work_order_id = ?');
        params.push(workOrderId);
      }
      if (pageId) {
        orParts.push('page_id = ?');
        params.push(pageId);
      }
      if (requirementId) {
        orParts.push('page_id IN (SELECT id FROM pages WHERE requirement_id = ?)');
        params.push(requirementId);
        orParts.push("(target_type = 'requirement' AND (COALESCE(requirement_id, anchor_text) = ? OR (requirement_id IS NULL AND anchor_text = ?)))");
        params.push(requirementId, `requirement:${requirementId}`);
      }
      if (orParts.length > 0) {
        clauses.push(`(${orParts.join(' OR ')})`);
      }
    } else {
      if (pageId) {
        clauses.push('page_id = ?');
        params.push(pageId);
      }
      if (workOrderId) {
        clauses.push('work_order_id = ?');
        params.push(workOrderId);
      }
      if (requirementId) {
        clauses.push(
          "(page_id IN (SELECT id FROM pages WHERE requirement_id = ?) OR (target_type = 'requirement' AND (COALESCE(requirement_id, anchor_text) = ? OR (requirement_id IS NULL AND anchor_text = ?))))"
        );
        params.push(requirementId, requirementId, `requirement:${requirementId}`);
      }
    }
    if (request.query.milestoneId) {
      clauses.push('milestone_id = ?');
      params.push(request.query.milestoneId);
    }
    if (request.query.targetType) {
      clauses.push('target_type = ?');
      params.push(request.query.targetType);
      if (request.query.targetType === 'requirement' && request.query.targetId?.trim()) {
        clauses.push("COALESCE(requirement_id, CASE WHEN anchor_text LIKE 'requirement:%' THEN substr(anchor_text, 13) ELSE anchor_text END) = ?");
        params.push(request.query.targetId.trim());
      }
    } else if (request.query.targetId?.trim()) {
      clauses.push('(page_id = ? OR anchor_text = ?)');
      params.push(request.query.targetId.trim(), request.query.targetId.trim());
    }
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }

    // v2.7.14: annotations on trashed pages stay hidden until the page is restored.
    clauses.push('(page_id IS NULL OR page_id NOT IN (SELECT id FROM pages WHERE deleted_at IS NOT NULL))');
    const where = `WHERE ${clauses.join(' AND ')}`;
    const rows = app.db
      .prepare(`SELECT * FROM annotations ${where} ORDER BY created_at ASC, id ASC LIMIT 1000`)
      .all(...params) as unknown as AnnotationAnchorRow[];

    const actors = new Map([...new Set(rows.map(row=>row.project_id))].map(projectId=>
      [projectId, resolveReviewTargetActor(app.db,request,projectId)] as const));
    const visible = rows.filter(row=>{
      const actor = actors.get(row.project_id)!;
      return annotationVisibleTo(app.db,row.project_id,row,actor);
    });
    return { annotations: mapAnnotationRowsWithComments(app.db, visible, projectId=>actors.get(projectId)?.memberPermissions?.canViewPrd !== false) } satisfies AnnotationsListResponse;
  });

  app.post<{
    Body: {
      projectId?: string;
      workOrderId?: string | null;
      milestoneId?: string | null;
      pageId?: string | null;
      targetType?: string;
      category?: string;
      xPct?: number;
      yPct?: number;
      cssSelector?: string;
      elementTag?: string;
      entryName?: string;
      viewport?: string;
      anchorText?: string;
      content?: string;
      authorName?: string;
      authorRole?: string;
      reviewSource?: string;
      snapshotId?: string | null;
    };
  }>('/api/annotations', async (request, reply) => {
    const body = request.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const content = String(body.content ?? '').trim();

    if (!projectId) {
      return reply.code(400).send({ error: '请提供 projectId' });
    }
    if (!content) {
      return reply.code(400).send({ error: '请填写批注内容' });
    }

    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(projectId) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    if (!isAnnotationWithinActorScope(app.db, project.id, {
      page_id: body.pageId ?? null, target_type: body.targetType ?? 'prototype',
      anchor_text: body.anchorText ?? '', work_order_id: body.workOrderId ?? null, milestone_id: body.milestoneId ?? null
    }, { allowedRequirementIds: null, publishedPageIds: null })) {
      return reply.code(400).send({ error: '批注目标不属于该项目' });
    }
    const id = createId('ann');
    const ts = nowIso();
    const xPct = typeof body.xPct === 'number' && Number.isFinite(body.xPct) ? body.xPct : 0;
    const yPct = typeof body.yPct === 'number' && Number.isFinite(body.yPct) ? body.yPct : 0;

    const reviewSource = body.reviewSource === 'live' || body.reviewSource === 'snapshot' ? body.reviewSource : '';
    const snapshotId = reviewSource === 'snapshot' && typeof body.snapshotId === 'string' && body.snapshotId.trim()
      ? body.snapshotId.trim()
      : null;

    app.db
      .prepare(
        `INSERT INTO annotations (
           id, project_id, page_id, work_order_id, milestone_id, target_type, category,
           x_pct, y_pct, css_selector, element_tag, entry_name, viewport, anchor_text,
           content, status, author_name, author_role, review_source, snapshot_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        body.pageId ?? null,
        body.workOrderId ?? null,
        body.milestoneId ?? null,
        String(body.targetType ?? 'prototype').trim() || 'prototype',
        String(body.category ?? 'general').trim() || 'general',
        xPct,
        yPct,
        String(body.cssSelector ?? '').trim(),
        String(body.elementTag ?? '').trim(),
        String(body.entryName ?? '').trim(),
        String(body.viewport ?? 'desktop').trim() || 'desktop',
        String(body.anchorText ?? '').trim(),
        content,
        workbenchActor(request, body.authorName, 'reviewer'),
        request.workbenchUser?.role ?? (String(body.authorRole ?? 'pm').trim() || 'pm'),
        reviewSource,
        snapshotId,
        ts,
        ts
      );

    const row = loadAnnotation(app.db, id)!;
    return reply.code(201).send({ annotation: mapAnnotationRow(row) } satisfies AnnotationResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      status?: 'open' | 'resolved' | 'dismissed';
      content?: string;
      category?: string;
    };
  }>('/api/annotations/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM annotations WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      if (!VALID_ANNOTATION_STATUSES.includes(body.status)) {
        return reply.code(400).send({ error: `批注状态无效：${body.status}` });
      }
      updates.push('status = ?');
      params.push(body.status);
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE annotations SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
    }

    const row = loadAnnotation(app.db, existing.id)!;
    const commentsMap = loadAnnotationCommentsMap(app.db, [row.id]);
    return { annotation: mapAnnotationRow(row, commentsMap.get(row.id) ?? []) } satisfies AnnotationResponse;
  });

  app.delete<{
    Params: { id: string };
  }>('/api/annotations/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id FROM annotations WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }
    app.db.prepare('DELETE FROM annotations WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      actor: workbenchActor(request),
      action: 'annotation.deleted',
      entityType: 'annotation',
      entityId: existing.id,
      payload: {}
    });
    return { deleted: true, id: existing.id } satisfies AnnotationDeleteResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { content?: string; authorName?: string; authorRole?: string };
  }>('/api/annotations/:id/comments', async (request, reply) => {
    const existing = loadAnnotation(app.db, request.params.id);
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }
    const content = String(request.body?.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: '请填写评论内容' });
    }
    const id = createId('annc');
    const ts = nowIso();
    const authorName = workbenchActor(request, request.body?.authorName);
    const authorRole = request.workbenchUser?.role ?? (String(request.body?.authorRole ?? 'pm').trim() || 'pm');

    app.db
      .prepare(
        `INSERT INTO annotation_comments (id, annotation_id, project_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, existing.id, existing.project_id, authorName, authorRole, content, ts);
    app.db.prepare('UPDATE annotations SET updated_at = ? WHERE id = ?').run(ts, existing.id);

    const commentRow = app.db
      .prepare('SELECT * FROM annotation_comments WHERE id = ?')
      .get(id) as unknown as AnnotationCommentRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    const updatedRow = loadAnnotation(app.db, existing.id)!;

    return reply.code(201).send({
      comment: mapAnnotationCommentRow(commentRow),
      annotation: mapAnnotationRow(updatedRow, commentsMap.get(existing.id) ?? [])
    } satisfies AnnotationCommentCreateResponse);
  });


  // Project-scoped annotation routes (also accessible on formal review hosts for the matched project)
  app.get<{
    Params: { id: string };
    Querystring: {
      workOrderId?: string;
      milestoneId?: string;
      pageId?: string;
      targetType?: string;
      targetId?: string;
      includeUnassigned?: string;
      status?: string;
    };
  }>('/api/projects/:id/annotations', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];

    const pageId =
      request.query.pageId?.trim() ||
      (request.query.targetType === 'page' ? request.query.targetId?.trim() : undefined);
    const workOrderId = request.query.workOrderId?.trim();
    const includeUnassigned =
      request.query.includeUnassigned === '1' || request.query.includeUnassigned === 'true';

    if (pageId) {
      clauses.push('page_id = ?');
      params.push(pageId);
    }
    if (workOrderId) {
      if (pageId && includeUnassigned) {
        clauses.push('(work_order_id = ? OR work_order_id IS NULL)');
        params.push(workOrderId);
      } else {
        clauses.push('work_order_id = ?');
        params.push(workOrderId);
      }
    }
    if (request.query.milestoneId) {
      clauses.push('milestone_id = ?');
      params.push(request.query.milestoneId);
    }
    if (request.query.targetType) {
      clauses.push('target_type = ?');
      params.push(request.query.targetType);
    } else if (request.query.targetId?.trim()) {
      clauses.push('(page_id = ? OR anchor_text = ?)');
      params.push(request.query.targetId.trim(), request.query.targetId.trim());
    }
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }

    clauses.push('(page_id IS NULL OR page_id NOT IN (SELECT id FROM pages WHERE deleted_at IS NOT NULL))'); // v2.7.14: hide annotations on trashed pages
    const rows = app.db
      .prepare(`SELECT * FROM annotations WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC, id ASC`)
      .all(...params) as unknown as AnnotationAnchorRow[];

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    const reqFilter = request.query.targetType === 'requirement' ? request.query.targetId?.trim() : undefined;
    const filtered = rows.filter(row =>
      (!reqFilter || annotationRequirementId(app.db, project.id, row) === reqFilter) &&
      annotationVisibleTo(app.db, project.id, row, actorInfo));
    return { annotations: mapAnnotationRowsWithComments(app.db, filtered, !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      workOrderId?: string | null;
      milestoneId?: string | null;
      pageId?: string | null;
      targetType?: string;
      targetId?: string | null;
      category?: string;
      xPct?: number;
      yPct?: number;
      cssSelector?: string;
      elementTag?: string;
      entryName?: string;
      viewport?: string;
      anchorText?: string;
      content?: string;
      authorName?: string;
      authorRole?: string;
      reviewSource?: string;
      snapshotId?: string | null;
    };
  }>('/api/projects/:id/annotations', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const content = String(body.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: '请填写批注内容' });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    const id = createId('ann');
    const ts = nowIso();
    const xPct = typeof body.xPct === 'number' && Number.isFinite(body.xPct) ? body.xPct : 0;
    const yPct = typeof body.yPct === 'number' && Number.isFinite(body.yPct) ? body.yPct : 0;
    const targetType = String(body.targetType ?? 'prototype').trim() || 'prototype';
    const rawTargetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const rawPageId = typeof body.pageId === 'string' ? body.pageId.trim() : '';
    const rawAnchorText = String(body.anchorText ?? '').trim();

    const resolvedPageId =
      rawPageId || (targetType === 'page' && rawTargetId ? rawTargetId : null);
    const resolvedAnchorText =
      rawAnchorText || (targetType === 'requirement' && rawTargetId ? rawTargetId : '');
    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    const requirementId = targetType === 'requirement' ? rawTargetId || resolvedAnchorText.replace(/^requirement:/, '') : null;
    if ((targetType === 'page' && (!resolvedPageId || (rawTargetId && rawTargetId !== resolvedPageId))) ||
        !isAnnotationWithinActorScope(app.db, project.id, {
          target_type: targetType, page_id: resolvedPageId, requirement_id: requirementId,
          anchor_text: resolvedAnchorText, work_order_id: body.workOrderId ?? null, milestone_id: body.milestoneId ?? null
        }, actorInfo)) {
      return reply.code(403).send({ error: '批注目标超出可见范围' });
    }
    const isGuestCaller = actorInfo.isGuest;
    const authorName = String(body.authorName ?? (isGuestCaller ? '评审访客' : 'reviewer')).trim() || (isGuestCaller ? '评审访客' : 'reviewer');
    const authorRole = isGuestCaller ? 'guest' : (String(body.authorRole ?? 'customer').trim() || 'customer');
    const activeSnapshot = activeReviewSnapshot(app.db, project.id);
    const rawSource = typeof body.reviewSource === 'string' ? body.reviewSource.trim() : '';
    const requestedSnapshotId = typeof body.snapshotId === 'string' && body.snapshotId.trim() ? body.snapshotId.trim() : null;
    let reviewSource = '';
    let snapshotId: string | null = null;
    if (isRestrictedScope(actorInfo)) {
      const validRequestedSnapshot = requestedSnapshotId
        ? Boolean(app.db.prepare('SELECT 1 FROM review_snapshots WHERE id = ? AND project_id = ?').get(requestedSnapshotId, project.id))
        : false;
      reviewSource = validRequestedSnapshot || activeSnapshot ? 'snapshot' : '';
      snapshotId = validRequestedSnapshot ? requestedSnapshotId : (activeSnapshot?.id ?? null);
    } else if (rawSource === 'live') {
      reviewSource = 'live';
    } else if (rawSource === 'snapshot') {
      reviewSource = 'snapshot';
      snapshotId = requestedSnapshotId || activeSnapshot?.id || null;
    } else {
      let isPreviewPath = false;
      let isExplicitFormalReview = false;
      const rawReferer = typeof request.headers.referer === 'string' ? request.headers.referer : '';
      if (rawReferer) {
        try {
          const url = new URL(rawReferer);
          isPreviewPath = url.pathname === '/preview' || url.pathname.startsWith('/preview/');
          isExplicitFormalReview = url.searchParams.get('mode') === 'formal-review';
        } catch {
          // Ignore malformed Referer headers.
        }
      }
      if (!request.reviewSiteProjectId && isPreviewPath) {
        reviewSource = 'live';
        snapshotId = null;
      } else if (!request.reviewSiteProjectId && !isExplicitFormalReview && actorInfo.workbenchSession && activeSnapshot) {
        reviewSource = 'live';
        snapshotId = null;
      } else {
        reviewSource = activeSnapshot ? 'snapshot' : '';
        snapshotId = activeSnapshot?.id ?? null;
      }
    }

    app.db
      .prepare(
        `INSERT INTO annotations (
           id, project_id, requirement_id, page_id, work_order_id, milestone_id, target_type, category,
           x_pct, y_pct, css_selector, element_tag, entry_name, viewport, anchor_text,
           content, status, author_name, author_role, review_source, snapshot_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        requirementId,
        resolvedPageId,
        body.workOrderId ?? null,
        body.milestoneId ?? null,
        targetType,
        String(body.category ?? 'general').trim() || 'general',
        xPct,
        yPct,
        String(body.cssSelector ?? '').trim(),
        String(body.elementTag ?? '').trim(),
        String(body.entryName ?? '').trim(),
        String(body.viewport ?? 'desktop').trim() || 'desktop',
        resolvedAnchorText,
        content,
        authorName,
        authorRole,
        reviewSource,
        snapshotId,
        ts,
        ts
      );

    try {
      dispatchRoutedNotification(app.db, {
        projectId: project.id,
        eventKey: 'review_annotation',
        annotationId: id,
        title: `收到新的批注（${actorInfo.notificationActor.displayName ?? authorName}）`,
        body: content.slice(0, 140),
        targetTab: 'work-orders',
        targetId: resolvedPageId || rawTargetId || null,
        entityType: resolvedPageId ? 'page' : targetType === 'requirement' ? 'requirement' : 'annotation',
        entityId: resolvedPageId || (targetType === 'requirement' ? requirementId : id),
        actor: actorInfo.notificationActor
      });
    } catch {
      // Best-effort notification: never break annotation creation
    }

    const row = loadAnnotation(app.db, id)!;
    return reply.code(201).send({ annotation: visibleAnnotation(app.db, row, [], !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationResponse);
  });

  // Project-scoped PATCH / DELETE / COMMENTS for Formal Review Site & Workbench
  app.patch<{
    Params: { id: string; annId: string };
    Body: {
      status?: 'open' | 'resolved' | 'dismissed';
      content?: string;
      category?: string;
    };
  }>('/api/projects/:id/annotations/:annId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (actorInfo.isGuest) {
      return reply.code(401).send({ error: '访客只能评论和回复，不能修改批注' });
    }
    if (!annotationVisibleTo(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权修改权限范围外的批注' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      if (!VALID_ANNOTATION_STATUSES.includes(body.status)) {
        return reply.code(400).send({ error: `批注状态无效：${body.status}` });
      }
      updates.push('status = ?');
      params.push(body.status);
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE annotations SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor,
        action: 'annotation.updated',
        entityType: 'annotation',
        entityId: existing.id,
        payload: { status: body.status, contentChanged: typeof body.content === 'string' }
      });
    }

    const updated = loadAnnotation(app.db, existing.id)!;
    const commentsMap = loadAnnotationCommentsMap(app.db, [updated.id]);
    return { annotation: visibleAnnotation(app.db, updated, commentsMap.get(updated.id) ?? [], !!actorInfo.memberPermissions?.canViewPrd) } satisfies AnnotationResponse;
  });

  app.delete<{
    Params: { id: string; annId: string };
  }>('/api/projects/:id/annotations/:annId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (actorInfo.isGuest) {
      return reply.code(401).send({ error: '访客只能评论和回复，不能删除批注' });
    }
    if (!annotationVisibleTo(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权删除权限范围外的批注' });
    }

    app.db.prepare('DELETE FROM annotations WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: project.id,
      actor: actorInfo.actor,
      action: 'annotation.deleted',
      entityType: 'annotation',
      entityId: existing.id,
      payload: { contentPreview: existing.content.slice(0, 80) }
    });
    return { deleted: true, id: existing.id } satisfies AnnotationDeleteResponse;
  });

  app.get<{
    Params: { id: string; annId: string };
  }>('/api/projects/:id/annotations/:annId/comments', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }
    const actor = resolveReviewTargetActor(app.db, request, project.id);
    if (!annotationVisibleTo(app.db, project.id, existing, actor)) {
      return reply.code(403).send({ error: '无权查看权限范围外的批注' });
    }
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    return { comments: commentsMap.get(existing.id) ?? [] };
  });

  app.post<{
    Params: { id: string; annId: string };
    Body: { content?: string; authorName?: string; authorRole?: string };
  }>('/api/projects/:id/annotations/:annId/comments', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const existing = app.db
      .prepare('SELECT * FROM annotations WHERE id = ? AND project_id = ?')
      .get(request.params.annId, project.id) as unknown as AnnotationAnchorRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '批注不存在' });
    }

    const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
    if (!annotationVisibleTo(app.db, project.id, existing, actorInfo)) {
      return reply.code(403).send({ error: '无权评论权限范围外的批注' });
    }

    const content = String(request.body?.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: '评论内容不能为空' });
    }

    const id = createId('annc');
    const ts = nowIso();
    const isGuestCaller = actorInfo.isGuest;
    const authorName = String(request.body?.authorName ?? (isGuestCaller ? '评审访客' : actorInfo.actor)).trim() || (isGuestCaller ? '评审访客' : actorInfo.actor);
    const authorRole = isGuestCaller ? 'guest' : (String(request.body?.authorRole ?? 'member').trim() || 'member');

    app.db
      .prepare(
        `INSERT INTO annotation_comments (id, annotation_id, project_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, existing.id, project.id, authorName, authorRole, content, ts);
    app.db.prepare('UPDATE annotations SET updated_at = ? WHERE id = ?').run(ts, existing.id);

    const reqId = existing.target_type === 'requirement' ? annotationRequirementId(app.db, project.id, existing) : null;
    try {
      dispatchRoutedNotification(app.db, {
        projectId: project.id,
        eventKey: 'review_annotation_comment',
        annotationId: existing.id,
        title: `批注有新回复（${actorInfo.notificationActor.displayName ?? authorName}）`,
        body: content.slice(0, 140),
        targetTab: 'work-orders',
        targetId: existing.page_id || existing.id,
        entityType: existing.page_id ? 'page' : reqId ? 'requirement' : 'annotation',
        entityId: existing.page_id || reqId || existing.id,
        actor: actorInfo.notificationActor
      });
    } catch {
      // best effort
    }

    const commentRow = app.db
      .prepare('SELECT * FROM annotation_comments WHERE id = ?')
      .get(id) as unknown as AnnotationCommentRow;
    const commentsMap = loadAnnotationCommentsMap(app.db, [existing.id]);
    const updatedRow = loadAnnotation(app.db, existing.id)!;

    return reply.code(201).send({
      comment: mapAnnotationCommentRow(commentRow),
      annotation: visibleAnnotation(app.db, updatedRow, commentsMap.get(existing.id) ?? [], !!actorInfo.memberPermissions?.canViewPrd)
    } satisfies AnnotationCommentCreateResponse);
  });
}
