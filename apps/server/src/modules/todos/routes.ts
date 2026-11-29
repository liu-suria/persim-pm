import { decisionsForOrder } from '../work-orders/owner-decisions.js';
import { resolveReviewActor } from '../review/auth.js';
import { localDate } from '../projects/time-zone.js';
import { nowIso } from '../../utils/ids.js';
import { projectScopeSql } from '../auth/project-scope.js';
import { getOpenDevIssueStatuses } from '../project-config/dictionaries.js';
import type { FastifyInstance } from 'fastify';

import type { TodoItem, TodoItemKind, TodosApiResponse } from '@persim/shared';

const TRACK_LABELS: Record<string, string> = { product: '产品', design: '设计', frontend: '前端', backend: '后端', qa: '测试' };
const ISSUE_CATEGORY_LABELS: Record<string, string> = {
  clarification: '口径澄清',
  api_gap: '接口缺口',
  ux_change: '交互调整',
  bug: '联调 Bug',
  blocker: '阻塞',
};

export type { TodoItem, TodoItemKind };

interface WorkOrderTodoRow {
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  goal: string;
  status: string;
  priority: string;
  pipeline_json: string;
  created_at: string;
}

interface AnnotationTodoRow {
  total: number;
  id: string;
  project_id: string;
  project_name: string;
  page_id: string | null;
  requirement_id: string | null;
  work_order_id: string | null;
  page_title: string | null;
  entry_name: string;
  category: string;
  content: string;
  author_name: string;
  created_at: string;
}

interface DevIssueTodoRow {
  total: number;
  id: string;
  project_id: string;
  project_name: string;
  title: string;
  description: string;
  from_track: string;
  to_track: string;
  category: string;
  status: string;
  created_at: string;
}

const PRIORITY_RANK: Record<string, number> = {
  p0: 0,
  p1: 1,
  p2: 2
};

function isScopeConfirmed(pipelineJson: string): boolean {
  if (!pipelineJson) return false;
  try {
    const parsed = JSON.parse(pipelineJson) as { scopeConfirmed?: unknown };
    return parsed?.scopeConfirmed === true;
  } catch {
    return false;
  }
}

export async function registerTodoRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Querystring: { projectId?: string };
  }>('/api/todos', async request => {
    const projectId = request.query.projectId?.trim() || undefined;
    const scope = projectScopeSql(request.workbenchProjectScope, 'p.id');
    const projectFilterSql = ` AND ${scope.sql}${projectId ? ' AND p.id = ?' : ''}`;
    const projectParams = projectId ? [...scope.params, projectId] : scope.params;

    // 1. Work orders awaiting review / submitted
    const reviewWoRows = app.db
      .prepare(
        `SELECT wo.id, wo.project_id, p.name AS project_name, wo.title, wo.goal, wo.status, wo.priority, wo.pipeline_json, wo.created_at
         FROM work_orders wo
         JOIN projects p ON p.id = wo.project_id
         WHERE p.deleted_at IS NULL
           AND wo.status IN ('awaiting_review', 'submitted')${projectFilterSql}
         ORDER BY wo.updated_at DESC, wo.id DESC`
      )
      .all(...projectParams) as unknown as WorkOrderTodoRow[];

    const workOrderReviewItems: TodoItem[] = reviewWoRows.map(row => ({
      id: row.id,
      kind: 'work_order_review',
      projectId: row.project_id,
      projectName: row.project_name,
      title: row.title,
      subtitle:
        row.goal?.trim() ||
        (row.status === 'submitted' ? '已提交交付物，待验收确认' : '工单待审核验收'),
      targetTab: 'work-orders',
      targetId: row.id,
      priority: row.priority || 'p1',
      createdAt: row.created_at
    }));

    // 2. Work orders open / in_progress with unconfirmed scope
    const scopeWoRows = app.db
      .prepare(
        `SELECT wo.id, wo.project_id, p.name AS project_name, wo.title, wo.goal, wo.status, wo.priority, wo.pipeline_json, wo.created_at
         FROM work_orders wo
         JOIN projects p ON p.id = wo.project_id
         WHERE p.deleted_at IS NULL
           AND wo.status IN ('open', 'in_progress')${projectFilterSql}
         ORDER BY wo.updated_at DESC, wo.id DESC`
      )
      .all(...projectParams) as unknown as WorkOrderTodoRow[];

    const workOrderScopeItems: TodoItem[] = scopeWoRows
      .filter(row => !isScopeConfirmed(row.pipeline_json))
      .map(row => ({
        id: row.id,
        kind: 'work_order_scope',
        projectId: row.project_id,
        projectName: row.project_name,
        title: row.title,
        subtitle: row.goal?.trim() || '需求范围待确认并授权进入交付阶段',
        targetTab: 'work-orders',
        targetId: row.id,
        priority: row.priority || 'p1',
        createdAt: row.created_at
      }));

    // 3. Open review annotations (latest 30)
    const annotationRows = app.db
      .prepare(
        `SELECT a.id, a.project_id, p.name AS project_name, a.page_id, r.id AS requirement_id, COUNT(*) OVER () AS total, a.work_order_id, pg.title AS page_title, a.entry_name, a.category, a.content, a.author_name, a.created_at
         FROM annotations a
         JOIN projects p ON p.id = a.project_id
         LEFT JOIN pages pg ON pg.id = a.page_id AND pg.project_id=p.id
         LEFT JOIN requirements r ON r.project_id=p.id AND r.deleted_at IS NULL AND r.id=COALESCE(pg.requirement_id,
           a.requirement_id, CASE WHEN a.target_type='requirement' THEN
             CASE WHEN a.anchor_text LIKE 'requirement:%' THEN substr(a.anchor_text,13) ELSE a.anchor_text END END)
         WHERE p.deleted_at IS NULL AND (a.page_id IS NULL OR (pg.id IS NOT NULL AND pg.deleted_at IS NULL))
           AND ((a.page_id IS NULL AND a.requirement_id IS NULL AND a.target_type!='requirement') OR r.id IS NOT NULL)
           AND a.status = 'open'${projectFilterSql}
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT 30`
      )
      .all(...projectParams) as unknown as AnnotationTodoRow[];

    const openAnnotationItems: TodoItem[] = annotationRows.map(row => {
      const content = String(row.content ?? '').trim();
      const title = content.length > 80 ? `${content.slice(0, 80)}…` : content || '未命名评审批注';
      const subtitle = [row.author_name, row.page_title || row.entry_name || row.category]
        .filter(Boolean)
        .join(' · ');
      return {
        id: row.id,
        kind: 'open_annotation',
        projectId: row.project_id,
        projectName: row.project_name,
        title,
        subtitle: subtitle || '待处理评审批注',
        targetTab: 'review',
        targetId: row.id,
        requirementId: row.requirement_id ?? null,
        pageId: row.page_id ?? null,
        workOrderId: row.work_order_id ?? null,
        priority: row.category === 'blocker' || row.category === 'bug' ? 'p0' : 'p1',
        createdAt: row.created_at
      };
    });

    // 4. Unresolved dev issues (latest 30)
    const projects = app.db.prepare(`SELECT p.id FROM projects p WHERE p.deleted_at IS NULL${projectFilterSql}`).all(...projectParams);
    const statuses = projects.map(p => [p.id, getOpenDevIssueStatuses(app.db, String(p.id))]);
    const devIssueRows = app.db.prepare(
      `SELECT d.id, d.project_id, p.name AS project_name, d.title, d.description, d.from_track, d.to_track,
              d.category, d.status, d.created_at, COUNT(*) OVER () AS total
       FROM json_each(?) allowed JOIN projects p ON p.id=json_extract(allowed.value,'$[0]')
       JOIN dev_issues d ON d.project_id=p.id
       WHERE d.status IN (SELECT value FROM json_each(allowed.value,'$[1]'))
       ORDER BY d.created_at DESC, d.id DESC LIMIT 30`
    ).all(JSON.stringify(statuses)) as unknown as DevIssueTodoRow[];

    const openDevIssueItems: TodoItem[] = devIssueRows.map(row => ({
      id: row.id,
      kind: 'open_dev_issue',
      projectId: row.project_id,
      projectName: row.project_name,
      title: row.title,
      // People read this line: Chinese labels, not stored enum codes (unknown/custom codes pass through).
      subtitle: [
        `${TRACK_LABELS[row.from_track] ?? row.from_track} → ${TRACK_LABELS[row.to_track] ?? row.to_track}`,
        ISSUE_CATEGORY_LABELS[row.category] ?? row.category,
      ]
        .filter(Boolean)
        .join(' · '),
      targetTab: 'dev-collab',
      targetId: row.id,
      priority: row.category === 'blocker' || row.category === 'bug' ? 'p0' : 'p1',
      createdAt: row.created_at
    }));

    const observationItems: TodoItem[] = [];
    if (!request.workbenchRole || ['admin', 'pm'].includes(request.workbenchRole)) {
      const now = nowIso();
      const dates = new Map<string,string>();
      const scopes = new Map<string, Set<string> | null>();
      const rows = app.db.prepare(`SELECT r.id,r.title,r.priority,p.id AS project,p.name,o.*
        FROM requirement_outcomes o JOIN requirements r ON r.id=o.requirement_id JOIN projects p ON p.id=r.project_id
        WHERE p.deleted_at IS NULL AND r.deleted_at IS NULL AND o.decision IS NULL${projectFilterSql}`).all(...projectParams);
      for (const row of rows) {
        const project = String(row.project), requirement = String(row.id), zone = String(row.time_zone);
        const today = dates.get(zone) ?? localDate(zone, now);
        dates.set(zone, today);
        if (String(row.observe_on) > today) continue;
        if (!scopes.has(project)) scopes.set(project, resolveReviewActor(app.db, request, project).allowedRequirementIds);
        const allowed = scopes.get(project);
        if (allowed && !allowed.has(requirement)) continue;
        observationItems.push({ id: 'outcome:' + requirement + ':' + row.round, kind: 'outcome_review',
          projectId: project, projectName: String(row.name), title: String(row.title),
          subtitle: `第 ${row.round} 轮 · ${row.observe_on}（${zone}） · ${row.expectation}`,
          targetTab: 'requirements', targetId: requirement, requirementId: requirement,
          priority: String(row.priority), createdAt: String(row.updated_at) });
      }
    }
    const ownerItems:TodoItem[]=[];
    if (!request.workbenchRole || ['admin','pm'].includes(request.workbenchRole)) {
      const pending=app.db.prepare(`SELECT DISTINCT w.id,w.project_id,p.name,w.priority FROM work_orders w
        JOIN work_order_decisions d ON d.source_order_id=w.id JOIN projects p ON p.id=w.project_id
        WHERE p.deleted_at IS NULL AND d.answered_at='' AND w.status IN ('open','in_progress','rework')${projectFilterSql}`).all(...projectParams);
      for (const source of pending) {
        const actor=resolveReviewActor(app.db,request,String(source.project_id));
        for (const d of decisionsForOrder(app.db,String(source.id),{allowedRequirementIds:actor.allowedRequirementIds,canViewPrd:actor.memberPermissions?.canViewPrd})) {
          if(d.answeredAt || d.sourceOrderId!==source.id) continue;
          ownerItems.push({id:d.id,kind:'owner_decision',projectId:String(source.project_id),projectName:String(source.name),
            title:d.question,subtitle:d.sourceTitle+' · '+(d.blocking?'该步等答复':'待澄清'),targetTab:'work-orders',targetId:d.sourceOrderId,
            workOrderId:d.sourceOrderId,priority:String(source.priority),createdAt:d.askedAt});
        }
      }
    }
    const items: TodoItem[] = [
      ...ownerItems,
      ...observationItems,
      ...workOrderReviewItems,
      ...workOrderScopeItems,
      ...openAnnotationItems,
      ...openDevIssueItems
    ].sort((a, b) => {
      const rankDiff = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
      if (rankDiff !== 0) return rankDiff;
      return b.createdAt.localeCompare(a.createdAt);
    });

    const openAnnotations = annotationRows[0]?.total ?? 0;
    const openDevIssues = devIssueRows[0]?.total ?? 0;
    return {
      summary: {
        outcomeReviews: observationItems.length,
        ownerDecisions:ownerItems.length,
        total: ownerItems.length + observationItems.length + workOrderReviewItems.length + workOrderScopeItems.length + openAnnotations + openDevIssues,
        workOrderReview: workOrderReviewItems.length,
        workOrderScope: workOrderScopeItems.length,
        openAnnotations,
        openDevIssues
      },
      items
    } satisfies TodosApiResponse;
  });
}
