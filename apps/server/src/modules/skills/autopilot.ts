import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { TASK_RULE_SCENES, type TaskRuleScene } from '@persim/shared';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { readProjectRules } from '../knowledge/task-rules.js';

function pillar(key: string, title: string, detail: string, score: number) {
  return { key, title, detail, score, maxScore: 25, status: score === 25 ? 'ready' : score > 0 ? 'partial' : 'missing' };
}

export function computeProjectAutopilotReadiness(db: DatabaseSync, projectId: string) {
  const endpoints = db.prepare(`SELECT count(*) AS total, count(CASE WHEN l.published_version > 0 THEN 1 END) AS published
    FROM endpoints e LEFT JOIN ui_libraries l ON l.endpoint_id=e.id WHERE e.project_id=? AND e.status='active'`).get(projectId)!;
  const active = Number(endpoints.total), published = Number(endpoints.published);
  const gaps = Number(db.prepare(`SELECT count(*) AS n FROM ui_library_gaps g
    JOIN endpoints e ON e.id=g.endpoint_id WHERE e.project_id=? AND e.status='active' AND g.status='open'`).get(projectId)!.n);
  const rules = readProjectRules(db, projectId, { allScenes: true });
  const stages = Object.keys(TASK_RULE_SCENES) as TaskRuleScene[];
  const matchedRulesByStage = Object.fromEntries(stages.map(scene => [scene,
    rules.filter(r => !r.task_stage || r.task_stage === scene).map(r => ({
      id: r.id, title: r.title, scene: r.task_stage, scope: r.scope, overridden: Boolean(r.overridden), summary: r.content
    }))
  ]));
  const covered = new Set(rules.map(r => r.task_stage).filter(Boolean)).size;
  const hasCharter = Boolean(db.prepare('SELECT 1 FROM project_charters WHERE project_id=? AND length(trim(vision))>0').get(projectId));
  const hasWebhook = Boolean(db.prepare('SELECT 1 FROM outbound_webhooks WHERE enabled=1 LIMIT 1').get());
  const wal = db.prepare('PRAGMA journal_mode').get()?.journal_mode === 'wal';
  const pillars = [
    pillar('ui_libraries', '端界面模板库发布', active ? `已发布 ${published}/${active} 个产品端界面库` : '尚未配置产品端', active ? Math.round(25*published/active) : 0),
    pillar('stage_rules', '产品阶段规则', `${covered}/${stages.length} 个阶段有专用规则，通用规则适用于所有阶段`, Math.round(25*covered/stages.length)),
    pillar('quality_guards', '规则与控件缺口', `生效规则 ${rules.length} 条，待补控件 ${gaps} 处`, (active ? 10 : 0) + (rules.length ? 10 : 0) + (active && !gaps ? 5 : 0)),
    pillar('ops_loop', '项目宪章与运行配置', [wal ? 'WAL 已启用' : 'WAL 未启用', hasCharter ? '已配置宪章' : '未填宪章', hasWebhook ? '工作台已配置 Webhook' : '工作台未启用 Webhook'].join(' · '),
      (wal ? 10 : 0) + (hasCharter ? 8 : 0) + (hasWebhook ? 7 : 0))
  ];
  const nextActions = [];
  if (active > published) nextActions.push({id:'publish-ui-library', title:'发布产品端界面库', targetTab:'ui-library', reason:`还有 ${active-published} 个产品端没有已发布界面库。`});
  if (gaps) nextActions.push({id:'resolve-ui-gaps', title:'核对缺失控件', targetTab:'ui-library', reason:'将缺失控件补入草稿，核对并发布后供原型复用。'});
  if (covered < stages.length) nextActions.push({id:'review-stage-rules', title:'核对阶段规则', targetTab:'skills', reason:'在产品方法库审查并确认适用规则。'});
  if (!hasWebhook) nextActions.push({id:'configure-webhook', title:'配置事件通知', targetTab:'system', reason:'管理员可在系统设置中配置出站 Webhook。'});
  const score = pillars.reduce((sum, p) => sum + p.score, 0);
  return {projectId, score, level: score >= 80 ? 'autopilot' : score >= 45 ? 'assisted' : 'manual', pillars, matchedRulesByStage, nextActions};
}

export async function registerAutopilotRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/api/projects/:id/autopilot-readiness', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({error:PROJECT_NOT_FOUND});
    assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
    return computeProjectAutopilotReadiness(app.db, project.id);
  });
}
