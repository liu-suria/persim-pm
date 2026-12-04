import { parseJsonOr } from '../../utils/json.js';
import { resolveActiveProject } from '../../utils/primitives.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
/** Formal review verdicts and the requirement ↔ prototype consistency check. */
import { readReviewAsset } from '../../utils/assets-root.js';
import type { ReviewVerdictCreateResponse, ReviewVerdictsListResponse } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { RequirementConsistencyResponse } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import {
  lintPageHtmlDraft,
  lintPrdMarkdownDraft,
  type DraftLintIssue,
  type DraftLintResult
} from '../drafts/lint.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { type Manifest } from './snapshot-content.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { canAccessReviewTarget, resolveReviewTargetActor } from '../review-access/target-scope.js';
import { type VerdictRow } from './snapshot-manifest.js';
import { workbenchActor } from '../../utils/actor.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

function mapVerdictRow(row: VerdictRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    snapshotId: row.snapshot_id,
    targetType: row.target_type,
    targetId: row.target_id,
    verdict: row.verdict,
    note: row.note,
    reviewerId: row.reviewer_id,
    legacyIdentity: row.reviewer_id === null,
    ...(row.reviewer_id === null ? { identityLabel: '身份待核对' as const } : {}),
    handlingStatus: row.handling_status,
    workOrderId: row.work_order_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    createdAt: row.created_at
  };
}

function enrichVerdictRows(db: DatabaseSync, projectId: string, rows: VerdictRow[]) {
  const reqIds = Array.from(
    new Set(
      rows
        .filter(r => !r.snapshot_id && r.target_type === 'requirement' && r.target_id)
        .map(r => r.target_id as string)
    )
  );
  const pageIds = Array.from(
    new Set(
      rows
        .filter(r => !r.snapshot_id && r.target_type === 'page' && r.target_id)
        .map(r => r.target_id as string)
    )
  );

  const reqMap = new Map<string, { id: string; code: string; title: string }>();
  if (reqIds.length > 0) {
    const placeholders = reqIds.map(() => '?').join(', ');
    const reqRows = db
      .prepare(`SELECT id, code, title FROM requirements WHERE project_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`)
      .all(projectId, ...reqIds) as Array<{ id: string; code: string; title: string }>;
    for (const r of reqRows) {
      reqMap.set(r.id, r);
    }
  }

  const pageMap = new Map<string, { id: string; code: string; title: string; requirement_id: string }>();
  if (pageIds.length > 0) {
    const placeholders = pageIds.map(() => '?').join(', ');
    const pageRows = db
      .prepare(
        `SELECT id, code, title, requirement_id FROM pages WHERE project_id = ? AND deleted_at IS NULL AND id IN (${placeholders})`
      )
      .all(projectId, ...pageIds) as Array<{
      id: string;
      code: string;
      title: string;
      requirement_id: string;
    }>;
    for (const pg of pageRows) {
      pageMap.set(pg.id, pg);
    }
  }

  const requested = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.snapshot_id || !row.target_id || row.target_type === 'project') continue;
    const keys = requested.get(row.snapshot_id) ?? new Set<string>();
    keys.add(row.target_type + ':' + row.target_id);
    requested.set(row.snapshot_id, keys);
  }
  const active = requested.size ? activeReviewSnapshot(db, projectId) : undefined;
  const snapshots = new Map<string, Map<string, { code: string; title: string; requirementId: string }>>();
  for (const [id, keys] of requested) {
    let manifest = active?.id === id ? active.manifest : undefined;
    if (!manifest) {
      const row = db.prepare('SELECT manifest_json FROM review_snapshots WHERE project_id=? AND id=?').get(projectId, id);
      if (row) manifest = parseJsonOr<Manifest | undefined>(String(row.manifest_json), undefined);
    }
    if (!manifest) continue;
    const targets = new Map<string, { code: string; title: string; requirementId: string }>();
    for (const kind of ['requirement', 'page'] as const) {
      for (const item of snapshotRows({ manifest }, kind === 'page' ? 'pages' : 'requirements')) {
        const key = kind + ':' + item.id;
        if (keys.has(key)) targets.set(key, { code: String(item.code), title: String(item.title),
          requirementId: String(kind === 'page' ? item.requirement_id : item.id) });
      }
    }
    snapshots.set(id, targets);
  }
  return rows.map(row => {
    if (row.snapshot_id) {
      const target = snapshots.get(row.snapshot_id)?.get(row.target_type + ':' + row.target_id);
      return { ...mapVerdictRow(row), targetCode: target?.code ?? null, targetTitle: target?.title ?? null,
        requirementId: target?.requirementId ?? null };
    }
    let targetCode: string | null = null;
    let targetTitle: string | null = null;
    let requirementId: string | null = null;

    if (row.target_type === 'requirement' && row.target_id) {
      const req = reqMap.get(row.target_id);
      if (req) {
        targetCode = req.code;
        targetTitle = req.title;
        requirementId = req.id;
      }
    } else if (row.target_type === 'page' && row.target_id) {
      const pg = pageMap.get(row.target_id);
      if (pg) {
        targetCode = pg.code;
        targetTitle = pg.title;
        requirementId = pg.requirement_id;
      }
    }

    return {
      ...mapVerdictRow(row),
      targetCode,
      targetTitle,
      requirementId
    };
  });
}

function visibleVerdicts(db: DatabaseSync, projectId: string, rows: VerdictRow[], scope: ReturnType<typeof resolveReviewTargetActor>) {
  const allowed = scope.allowedRequirementIds;
  const enriched = enrichVerdictRows(db, projectId, rows);
  const visible = allowed ? enriched.filter(v =>
    (v.targetType === 'project' && (!v.targetId || v.targetId === projectId)) ||
    (v.requirementId !== null && allowed.has(v.requirementId) &&
      (v.targetType !== 'page' || !scope.publishedPageIds || scope.publishedPageIds.has(v.targetId!)))
  ) : enriched;
  const verdicts = scope.memberPermissions?.canViewPrd === false
    ? visible.map(v => v.targetType === 'requirement' ? { ...v, note: '' } : v) : visible;
  const approved = verdicts.filter(v => v.verdict === 'approved').length;
  const changesRequested = verdicts.filter(v => v.verdict === 'changes_requested').length;
  return { verdicts, summary: { approved, changesRequested } };
}

function decodeHtmlText(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUiTerm(raw: string): string | null {
  const cleaned = decodeHtmlText(raw)
    .replace(/^[*•·\-–—:：\s]+/, '')
    .replace(/[:：\s]+$/, '')
    .trim();
  if (!cleaned) return null;
  if (cleaned.length < 2 || cleaned.length > 40) return null;
  // Skip pure numbers / symbols / punctuation
  if (/^[\d\s.,:%+\-–—/\\()[\]{}|<>!@#$^&*=~`'"]+$/.test(cleaned)) return null;
  return cleaned;
}

function extractUiTermsFromHtml(html: string): string[] {
  const terms = new Set<string>();
  const add = (raw: string | undefined) => {
    if (!raw) return;
    const norm = normalizeUiTerm(raw);
    if (norm) terms.add(norm);
  };

  // 1. Table headers <th>...</th>
  const thRe = /<th\b[^>]*>([\s\S]*?)<\/th>/gi;
  let match: RegExpExecArray | null;
  while ((match = thRe.exec(html)) !== null) {
    add(match[1]);
  }

  // 2. Button labels <button>...</button>
  const btnRe = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
  while ((match = btnRe.exec(html)) !== null) {
    add(match[1]);
  }

  // 3. Filter / form labels <label>...</label>
  const labelRe = /<label\b[^>]*>([\s\S]*?)<\/label>/gi;
  while ((match = labelRe.exec(html)) !== null) {
    add(match[1]);
  }

  // 4. Filter inputs & selects (placeholder / aria-label)
  const attrRe = /<(?:input|select)\b[^>]*\b(?:placeholder|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  while ((match = attrRe.exec(html)) !== null) {
    add(match[1] ?? match[2]);
  }

  return Array.from(terms);
}

function reviewerId(actor: ReturnType<typeof resolveReviewTargetActor>) {
  if (actor.workbenchSession) return 'user:' + actor.workbenchSession.user.id;
  return actor.memberSession ? 'member:' + actor.memberSession.memberId : null;
}

export function registerVerdictAndConsistencyRoutes(app: FastifyInstance, assetsRootDir: string): void {
  // 6. List formal review verdicts
  app.get<{
    Params: { id: string };
    Querystring: { history?: string; mine?: string; snapshotId?: string; targetType?: string; targetId?: string };
  }>('/api/projects/:id/verdicts', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    const conditions = ['project_id = ?'];
    const params: string[] = [project.id];

    if (request.query?.snapshotId) {
      conditions.push('snapshot_id = ?');
      params.push(request.query.snapshotId);
    }
    if (request.query?.targetType) {
      conditions.push('target_type = ?');
      params.push(request.query.targetType);
    }
    if (request.query?.targetId) {
      conditions.push('target_id = ?');
      params.push(request.query.targetId);
    }

    const actor = resolveReviewTargetActor(app.db, request, project.id);
    if (request.query.mine === '1' || request.query.mine === 'true') {
      conditions.push('reviewer_id = ?');
      params.push(reviewerId(actor) ?? '');
    }
    const select = (table: 'review_verdicts' | 'current_review_verdicts') => app.db.prepare(
      `SELECT * FROM ${table} WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, id DESC`
    ).all(...params) as unknown as VerdictRow[];
    const current = visibleVerdicts(app.db, project.id, select('current_review_verdicts'), actor);
    if (request.query.history === '1' || request.query.history === 'true') {
      current.verdicts = visibleVerdicts(app.db, project.id, select('review_verdicts'), actor).verdicts;
    }
    return current satisfies ReviewVerdictsListResponse;
  });

  // 7. Submit a formal review verdict
  app.post<{
    Params: { id: string };
    Body: {
      verdict?: string;
      note?: string;
      targetType?: string;
      targetId?: string | null;
      snapshotId?: string | null;
      authorName?: string;
      authorRole?: string;
    };
  }>('/api/projects/:id/verdicts', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const verdict = body.verdict;
    if (verdict !== 'approved' && verdict !== 'changes_requested') {
      return reply.code(400).send({ error: '评审结论无效：只能是 "approved" 或 "changes_requested"' });
    }

    return runTransaction(app.db, () => {
      assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
      const actorInfo = resolveReviewTargetActor(app.db, request, project.id);
      if (!actorInfo.isMemberOrWorkbench) {
        return reply.code(403).send({ error: '请先登录后再提交正式评审结论' });
      }

      const note = String(body.note ?? '').trim();
      const targetType = String(body.targetType ?? 'project').trim() || 'project';
      const targetId = typeof body.targetId === 'string' && body.targetId.trim() ? body.targetId.trim() : null;

      if (!['project', 'requirement', 'page'].includes(targetType) ||
          (targetType === 'project' ? targetId && targetId !== project.id : !targetId)) {
        return reply.code(400).send({ error: '评审结论的对象无效' });
      }
      const snapshot = activeReviewSnapshot(app.db, project.id);
      const snapshotId = snapshot?.id ?? null;
      if (body.snapshotId !== (snapshotId ?? 'none'))
        return reply.code(409).send({ error: '当前评审快照已变化，请刷新后表态' });
      if (targetType !== 'project') {
        const frozen = snapshot && snapshotRows(snapshot, targetType === 'page' ? 'pages' : 'requirements')
          .find(row => row.id === targetId);
        const allowed = snapshot ? frozen && (!actorInfo.allowedRequirementIds ||
          actorInfo.allowedRequirementIds.has(String(targetType === 'page' ? frozen.requirement_id : frozen.id))) :
          canAccessReviewTarget(app.db, project.id, actorInfo,
            targetType === 'requirement' ? targetId : null, targetType === 'page' ? targetId : null);
        if (!allowed) return reply.code(403).send({ error: '评审结论的目标超出当前账号的授权范围' });
      }

      const authorName = actorInfo.workbenchSession?.user.displayName || actorInfo.workbenchSession?.user.username ||
        actorInfo.memberSession?.displayName || actorInfo.memberSession?.username || actorInfo.actor;
      const authorRole = actorInfo.workbenchSession?.user.role || actorInfo.memberSession?.role || 'pm';

      const stableId = reviewerId(actorInfo)!;
      const target = targetType === 'project' ? project.id : targetId;
      const prior = app.db.prepare(`SELECT * FROM current_review_verdicts WHERE project_id=? AND reviewer_id=?
        AND target_type=? AND target_id IS ?`).get(project.id, stableId, targetType, target) as unknown as VerdictRow | undefined;
      const duplicate = prior?.verdict === verdict && prior.note === note;
      const id = duplicate ? prior.id : createId('vrd');
      if (!duplicate) {
        app.db.prepare(`INSERT INTO review_verdicts (id, project_id, snapshot_id, target_type, target_id, verdict, note,
          author_name, author_role, reviewer_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(id, project.id, snapshotId, targetType, target, verdict, note, authorName, authorRole, stableId, nowIso());
        logAudit(app.db, { projectId: project.id, actor: authorName, action: 'review_verdict.submitted',
          entityType: targetType, entityId: target!, payload: { verdict, snapshotId, authorRole } });
      }
      const rows = app.db.prepare('SELECT * FROM current_review_verdicts WHERE project_id=? ORDER BY created_at DESC, id DESC')
        .all(project.id) as unknown as VerdictRow[];
      const visible = visibleVerdicts(app.db, project.id, rows, actorInfo);
      return reply.code(duplicate ? 200 : 201).send({
        verdict: visible.verdicts.find(v => v.id === id)!, ...visible
      } satisfies ReviewVerdictCreateResponse);
    });
  });

  for (const action of ['handle', 'to-work-order'] as const) {
    app.post<{ Params: { id: string; verdictId: string } }>(`/api/projects/:id/verdicts/:verdictId/${action}`, async (request, reply) =>
      runTransaction(app.db, () => {
        const project = resolveActiveProject(app.db, request.params.id);
        if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
        assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
        const scope = resolveReviewTargetActor(app.db, request, project.id);
        const row = app.db.prepare('SELECT * FROM current_review_verdicts WHERE id=? AND project_id=?')
          .get(request.params.verdictId, project.id) as unknown as VerdictRow | undefined;
        if (!row) return reply.code(404).send({ error: '当前结论不存在' });
        const [item] = visibleVerdicts(app.db, project.id, [row], scope).verdicts;
        if (!item) return reply.code(403).send({ error: '表态目标不在授权范围内' });
        if (row.handling_status === 'converted' || (action === 'handle' && row.handling_status === 'handled')) return { verdict: item };
        const actor = workbenchActor(request, undefined);
        let workOrderId: string | null = null;
        if (action === 'to-work-order') {
          const pageId = row.target_type === 'page' ? row.target_id : null;
          if (row.target_type !== 'project' && (!item.requirementId ||
              !canAccessReviewTarget(app.db, project.id, scope, item.requirementId, pageId) ||
              (pageId && !app.db.prepare('SELECT 1 FROM pages WHERE id=? AND requirement_id=? AND project_id=? AND deleted_at IS NULL')
                .get(pageId, item.requirementId, project.id))))
            return reply.code(409).send({ error: '表态目标已移除' });
          workOrderId = createId('wo');
          const title = '评审反馈 · ' + (item.targetTitle || project.name);
          const summary = row.verdict === 'changes_requested' ? '评审要求修改' : '评审已通过';
          // Requirement feedback can quote the document. Keep its original text in the
          // access-controlled brief, not in the goal used in lists, handoffs and notices.
          const goal = row.target_type === 'requirement' ? summary : row.note || summary;
          const brief = row.note || goal;
          const ts = nowIso();
          app.db.prepare(`INSERT INTO work_orders (id, project_id, requirement_id, page_id, title, goal, brief,
            description, status, priority, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 'p1', ?, ?, ?)`)
            .run(workOrderId, project.id, item.requirementId, pageId, title, goal, brief, goal, actor, ts, ts);
        }
        const handlingStatus = workOrderId ? 'converted' : 'handled';
        app.db.prepare('UPDATE review_verdicts SET handling_status=?, work_order_id=? WHERE id=?').run(handlingStatus, workOrderId, row.id);
        logAudit(app.db, { projectId: project.id, actor, action: 'review_verdict.' + handlingStatus,
          entityType: 'review_verdict', entityId: row.id, payload: { workOrderId } });
        return { verdict: { ...item, handlingStatus, workOrderId } };
      })
    );
  }

  // 8. PRD-Prototype bidirectional consistency check
  app.get<{ Params: { id: string } }>('/api/requirements/:id/consistency-check', async (request, reply) => {
    const reqRow = app.db
      .prepare(
        `SELECT r.id, r.project_id, r.code, r.title, p.slug AS project_slug
           FROM requirements r
           LEFT JOIN projects p ON p.id = r.project_id
           WHERE r.id = ? AND r.deleted_at IS NULL`
      )
      .get(request.params.id) as
      | { id: string; project_id: string; code: string; title: string; project_slug?: string | null }
      | undefined;
    if (!reqRow) {
      return reply.code(404).send({ error: '需求不存在' });
    }

    const prdDraft = app.db
      .prepare(
        `SELECT content FROM working_drafts
           WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
      )
      .get(reqRow.id) as { content: string } | undefined;

    const prdMilestone = app.db
      .prepare(
        `SELECT content FROM milestones
           WHERE entity_type = 'requirement_prd' AND entity_id = ?
           ORDER BY version DESC LIMIT 1`
      )
      .get(reqRow.id) as { content: string } | undefined;

    const prdMarkdown =
      (prdDraft?.content && prdDraft.content.trim().length > 0 ? prdDraft.content : prdMilestone?.content) ??
      '';
    const prdLower = prdMarkdown.toLowerCase();
    const prdLint = lintPrdMarkdownDraft(prdMarkdown, {
      db: app.db,
      projectId: reqRow.project_id,
      entityId: reqRow.id
    });

    const pageRows = app.db
      .prepare(
        `SELECT p.id, p.code, p.title, e.kind AS endpoint_kind
           FROM pages p
           LEFT JOIN endpoints e ON e.id = p.endpoint_id
           WHERE p.requirement_id = ? AND p.deleted_at IS NULL
           ORDER BY p.sort_order ASC, p.created_at ASC`
      )
      .all(reqRow.id) as Array<{
      id: string;
      code: string;
      title: string;
      endpoint_kind: string | null;
    }>;

    const pageDraftMap = new Map<string, string>();
    const pageMilestoneMap = new Map<string, string>();
    if (pageRows.length > 0) {
      const pageIds = pageRows.map((pg) => pg.id);
      const placeholders = pageIds.map(() => '?').join(', ');

      const draftRows = app.db
        .prepare(
          `SELECT entity_id, content FROM working_drafts
             WHERE entity_type = 'page_html' AND slot = 'current' AND entity_id IN (${placeholders})`
        )
        .all(...pageIds) as Array<{ entity_id: string; content: string }>;
      for (const d of draftRows) {
        pageDraftMap.set(d.entity_id, d.content);
      }

      const msRows = app.db
        .prepare(
          `SELECT entity_id, content FROM milestones
             WHERE entity_type = 'page_html' AND entity_id IN (${placeholders})
             ORDER BY version DESC`
        )
        .all(...pageIds) as Array<{ entity_id: string; content: string }>;
      for (const ms of msRows) {
        if (!pageMilestoneMap.has(ms.entity_id)) {
          pageMilestoneMap.set(ms.entity_id, ms.content);
        }
      }
    }

    const allTerms = new Set<string>();
    const pageLints: Array<{
      pageId: string;
      code: string;
      title: string;
      extractedTerms: string[];
      lint: DraftLintResult;
    }> = [];

    const safeSlug = String(reqRow.project_slug ?? '');

    for (const pg of pageRows) {
      const draftContent = pageDraftMap.get(pg.id);
      const milestoneContent = pageMilestoneMap.get(pg.id);
      const primaryHtml =
        (draftContent && draftContent.trim().length > 0 ? draftContent : milestoneContent) ?? '';

      // Aggregate multi-screen HTML entries from disk entries.json when present
      const screenDocs: Array<{ label: string; html: string }> = [];
      if (safeSlug) {
        const read = (file: string) => readReviewAsset(app.db, assetsRootDir, safeSlug, 'pages/' + pg.id + '/' + file, pg.id);
        try {
          const manifest = read('entries.json');
          const parsed = manifest && JSON.parse(manifest.toString('utf8'));
          if (Array.isArray(parsed) && parsed.length > 0) {
            const seenFiles = new Set<string>();
            for (const item of parsed) {
              const file =
                item && typeof item === 'object' && typeof item.file === 'string'
                  ? item.file.trim().replace(/^\/+/, '')
                  : '';
              if (!file || file.includes('..') || seenFiles.has(file)) continue;
              seenFiles.add(file);
              const subHtml = read(file)?.toString('utf8');
              if (subHtml) {
                if (subHtml.trim()) {
                  const label =
                    typeof item.code === 'string' && item.code.trim()
                      ? `${item.code.trim()} (${file})`
                      : file;
                  screenDocs.push({ label, html: subHtml });
                }
              }
            }
          }
        } catch {
          // Fall back to primaryHtml if entries.json is unreadable
        }
      }

      let extractedTerms: string[];
      let lint: DraftLintResult;

      if (screenDocs.length > 0) {
        const pageTerms = new Set<string>();
        const aggregatedIssues: DraftLintIssue[] = [];
        for (const doc of screenDocs) {
          for (const t of extractUiTermsFromHtml(doc.html)) {
            pageTerms.add(t);
          }
          const subLint = lintPageHtmlDraft(doc.html, {
            endpointKind: pg.endpoint_kind ?? undefined,
            db: app.db,
            projectId: reqRow.project_id,
            entityId: pg.id
          });
          for (const issue of subLint.issues) {
            aggregatedIssues.push(
              screenDocs.length > 1
                ? { ...issue, message: `[${doc.label}] ${issue.message}` }
                : issue
            );
          }
        }
        extractedTerms = Array.from(pageTerms);
        const errorCount = aggregatedIssues.filter((i) => i.severity === 'error').length;
        const warningCount = aggregatedIssues.filter((i) => i.severity === 'warning').length;
        lint = {
          passed: errorCount === 0,
          errorCount,
          warningCount,
          issues: aggregatedIssues
        };
      } else {
        extractedTerms = extractUiTermsFromHtml(primaryHtml);
        lint = lintPageHtmlDraft(primaryHtml, {
          endpointKind: pg.endpoint_kind ?? undefined,
          db: app.db,
          projectId: reqRow.project_id,
          entityId: pg.id
        });
      }

      for (const t of extractedTerms) {
        allTerms.add(t);
      }

      pageLints.push({
        pageId: pg.id,
        code: pg.code,
        title: pg.title,
        extractedTerms,
        lint
      });
    }

    const matchedTerms: string[] = [];
    const missingInPrd: string[] = [];
    for (const term of allTerms) {
      if (prdLower.includes(term.toLowerCase())) {
        matchedTerms.push(term);
      } else {
        missingInPrd.push(term);
      }
    }

    return {
      requirementId: reqRow.id,
      requirementCode: reqRow.code,
      requirementTitle: reqRow.title,
      pageCount: pageRows.length,
      matchedTerms,
      missingInPrd,
      prdLint,
      pageLints
    } satisfies RequirementConsistencyResponse;
  });
}
