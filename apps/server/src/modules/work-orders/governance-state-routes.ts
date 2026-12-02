import { CommandError, commandTransaction } from '../../utils/command.js';
import type { FastifyInstance } from 'fastify';
import type { HumanDeliveryCard, ModelPersonaDialect, RiskFlagKey, WorkOrderGovernanceStateResponse } from '@persim/shared';
import { workbenchActor } from '../../utils/actor.js';
import { createId, nowIso } from '../../utils/ids.js';
import { recommendModelPersona } from '../ai-governance/model-dialects.js';
import { activeProjectRiskFlags, listProjectRiskFlags, projectRiskFlagMeta, sanitizeProjectRiskFlags } from '../ai-governance/risk-flags.js';
import { computeWorkOrderSiblingChecklist, updateWorkOrderSiblingChecks } from '../ai-governance/sibling-impact.js';
import { readOrder, readRequestedOrder } from '../work-order-model/order-access.js';
import { assertSiblingCheckAccess, submitOrder } from './work-order-commands.js';
import { ensureWorkOrderPipeline } from '../work-order-model/work-order-pipeline.js';

/**
 * A work order's governance state: model persona, risk flags, sibling-impact checklist, rework
 * circuit breaker, style probe and human delivery card. It changes the order, so it lives with the
 * order; the path keeps its /api/ai-governance prefix.
 */
export function registerWorkOrderGovernanceStateRoutes(app: FastifyInstance): void {
  app.get<{ Params: { id: string } }>(
    '/api/ai-governance/work-orders/:id/state',
    async (request, reply) => {
      const wo = app.db
        .prepare(
          `SELECT id, project_id, requirement_id, page_id, title, goal, workflow_type, status,
                  model_persona, risk_flags_json, rework_count, circuit_breaker_resolution,
                  style_probe_mode, selected_style_entry, human_delivery_json
           FROM work_orders WHERE id = ?`
        )
        .get(request.params.id) as
        | {
            id: string;
            project_id: string;
            requirement_id: string | null;
            page_id: string | null;
            title: string;
            goal: string;
            workflow_type: string;
            status: string;
            model_persona?: string;
            risk_flags_json?: string;
            rework_count?: number;
            circuit_breaker_resolution?: string;
            style_probe_mode?: number;
            selected_style_entry?: string;
            human_delivery_json?: string;
          }
        | undefined;
      if (!wo) return reply.code(404).send({ error: 'Work order not found' });

      let reqRiskFlags: RiskFlagKey[] = [];
      let pageCount = wo.page_id ? 1 : 0;
      if (wo.requirement_id) {
        const req = app.db
          .prepare('SELECT risk_flags_json FROM requirements WHERE id = ?')
          .get(wo.requirement_id) as { risk_flags_json?: string } | undefined;
        reqRiskFlags = activeProjectRiskFlags(app.db, wo.project_id, req?.risk_flags_json);
        const cnt = app.db
          .prepare('SELECT COUNT(*) AS c FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
          .get(wo.requirement_id) as { c: number };
        pageCount = Number(cnt?.c ?? 0);
      }

      const woFlags = activeProjectRiskFlags(app.db, wo.project_id, wo.risk_flags_json);
      const effectiveRiskFlags = Array.from(new Set([...reqRiskFlags, ...woFlags]));
      const styleProbeMode = Boolean(wo.style_probe_mode);
      const recommendation = recommendModelPersona({
        workflowType: wo.workflow_type,
        title: wo.title,
        goal: wo.goal,
        riskFlags: effectiveRiskFlags,
        pageCount,
        styleProbeMode,
        riskMeta: projectRiskFlagMeta(app.db, wo.project_id)
      });

      let humanDeliveryCard: HumanDeliveryCard | null = null;
      if (wo.human_delivery_json) {
        try {
          humanDeliveryCard = JSON.parse(wo.human_delivery_json) as HumanDeliveryCard;
        } catch {
          humanDeliveryCard = null;
        }
      }

      const siblingChecklist = computeWorkOrderSiblingChecklist(app.db, wo.id);

      return {
        workOrderId: wo.id,
        modelPersona: (wo.model_persona || 'auto') as ModelPersonaDialect,
        recommendation,
        riskFlags: effectiveRiskFlags,
        riskFlagOptions: listProjectRiskFlags(app.db, wo.project_id),
        reworkCount: Number(wo.rework_count ?? 0),
        circuitBreakerTriggered:
          Number(wo.rework_count ?? 0) >= 2 &&
          wo.status !== 'accepted' &&
          wo.status !== 'closed' &&
          !wo.circuit_breaker_resolution,
        circuitBreakerResolution: wo.circuit_breaker_resolution || '',
        styleProbeMode,
        selectedStyleEntry: wo.selected_style_entry || '',
        humanDeliveryCard,
        siblingChecklist
      } satisfies WorkOrderGovernanceStateResponse;
    }
  );

  app.patch<{
    Params: { id: string };
    Body: {
      modelPersona?: ModelPersonaDialect;
      riskFlags?: RiskFlagKey[];
      styleProbeMode?: boolean;
      selectedStyleEntry?: string;
      circuitBreakerAction?: 'force_pass_with_todo' | 'final_locked_rework' | 'switch_persona';
      circuitBreakerNote?: string;
      siblingUpdates?: Array<{
        id: string;
        status: 'pending' | 'checked' | 'not_applicable';
        note?: string;
      }>;
    };
  }>('/api/ai-governance/work-orders/:id/state', async (request, reply) => commandTransaction(app.db, reply, () => {
    const { order: wo, access } = readRequestedOrder(app.db, request, request.params.id);
    assertSiblingCheckAccess(app.db, wo.id, access, request.body?.siblingUpdates);
    const body = request.body ?? {};
    if (body.circuitBreakerAction === 'force_pass_with_todo' && wo.status === 'awaiting_review') {
      const resolution = app.db.prepare('SELECT circuit_breaker_resolution FROM work_orders WHERE id=?').get(wo.id);
      const note = body.circuitBreakerNote?.trim() ?? '';
      if (resolution?.circuit_breaker_resolution !== `force_pass_with_todo${note ? ':' + note : ''}`)
        throw new CommandError('协作单已提交验收，不能重复熔断放行');
      submitOrder(app.db, wo, { summary: note }, workbenchActor(request), 'pm', access);
      return { ok: true };
    }
    const now = nowIso();
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (body.modelPersona && ['auto', 'claude', 'codex', 'gemini'].includes(body.modelPersona)) {
      updates.push('model_persona = ?');
      params.push(body.modelPersona);
    }

    if (Array.isArray(body.riskFlags)) {
      const cleaned = sanitizeProjectRiskFlags(app.db, wo.project_id, body.riskFlags);
      updates.push('risk_flags_json = ?');
      params.push(JSON.stringify(cleaned));
      if (wo.requirement_id && ensureWorkOrderPipeline(app.db, wo).deliveryKind === 'product') {
        app.db
          .prepare('UPDATE requirements SET risk_flags_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(cleaned), now, wo.requirement_id);
      }
    }

    if (typeof body.styleProbeMode === 'boolean') {
      updates.push('style_probe_mode = ?');
      params.push(body.styleProbeMode ? 1 : 0);
    }

    if (typeof body.selectedStyleEntry === 'string') {
      updates.push('selected_style_entry = ?');
      params.push(body.selectedStyleEntry.trim());
      if (body.selectedStyleEntry.trim()) {
        app.db
          .prepare(
            `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
             VALUES (?, ?, '产品负责人', 'pm', ?, ?)`
          )
          .run(
            createId('woc'),
            wo.id,
            `🎨 【锁定主视觉小样方向】已拍板采用风格方案 \`${body.selectedStyleEntry.trim()}\`，请沿用此视觉风格铺开后续页面。`,
            now
          );
      }
    }

    if (body.circuitBreakerAction) {
      const note = body.circuitBreakerNote?.trim() || '';
      updates.push('circuit_breaker_resolution = ?');
      params.push(`${body.circuitBreakerAction}${note ? `:${note}` : ''}`);

      if (body.circuitBreakerAction === 'force_pass_with_todo') {
        // The PM's call ends the rework loop: an order still in 返工中 is moved back to 执行中 first,
        // so the single submit rule (only in-progress work is submitted) still holds.
        let current = wo;
        if (wo.status === 'rework') {
          app.db.prepare("UPDATE work_orders SET status = 'in_progress', updated_at = ? WHERE id = ? AND status = 'rework'").run(now, wo.id);
          current = readOrder(app.db, wo.id);
        }
        submitOrder(app.db, current, { summary: note }, workbenchActor(request), 'pm', access);
        // Spawn a lightweight P2 quick_fix follow-up work order & mark current work order awaiting_review
        const srcRefs = app.db
          .prepare('SELECT page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ?')
          .get(wo.id) as {
            page_id?: string | null;
            linked_requirement_ids_json?: string | null;
            linked_page_ids_json?: string | null;
            pipeline_json?: string | null;
          } | undefined;
        const inheritedReqIds = new Set<string>();
        const inheritedPageIds = new Set<string>();
        if (wo.requirement_id) inheritedReqIds.add(wo.requirement_id);
        if (srcRefs?.page_id) inheritedPageIds.add(srcRefs.page_id);
        try {
          for (const id of JSON.parse(srcRefs?.linked_requirement_ids_json || '[]') as unknown[]) {
            if (typeof id === 'string' && id) inheritedReqIds.add(id);
          }
          for (const id of JSON.parse(srcRefs?.linked_page_ids_json || '[]') as unknown[]) {
            if (typeof id === 'string' && id) inheritedPageIds.add(id);
          }
          const pipe = JSON.parse(srcRefs?.pipeline_json || '{}') as {
            outputs?: Array<{ type?: string; id?: string }>;
            acceptanceReceipt?: Array<{ entityType?: string; entityId?: string }>;
          };
          for (const o of pipe.outputs ?? []) {
            if (!o?.id) continue;
            if (o.type === 'page' || o.type === 'page_html') inheritedPageIds.add(o.id);
            else if (['requirement', 'prd', 'requirement_prd'].includes(String(o.type))) inheritedReqIds.add(o.id);
          }
          for (const r of pipe.acceptanceReceipt ?? []) {
            if (!r?.entityId) continue;
            if (r.entityType === 'page' || r.entityType === 'page_html') inheritedPageIds.add(r.entityId);
            else if (['requirement', 'prd', 'requirement_prd'].includes(String(r.entityType))) inheritedReqIds.add(r.entityId);
          }
        } catch {
          // ignore malformed legacy json
        }
        app.db
          .prepare(
            `INSERT INTO work_orders (
               id, project_id, requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json,
               title, goal, workflow_type, brief, description, status, priority, assignee, created_by,
               pipeline_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'quick_fix', '', ?, 'open', 'p2', 'ai', 'pm', '{}', ?, ?)`
          )
          .run(
            createId('wo'),
            wo.project_id,
            wo.requirement_id,
            srcRefs?.page_id ?? null,
            JSON.stringify([...inheritedReqIds]),
            JSON.stringify([...inheritedPageIds]),
            `[熔断放行后续微调] ${wo.title}`,
            note || '承接 2 轮熔断放行时剥离的非阻断细节优化',
            note || '承接 2 轮熔断放行时剥离的非阻断细节优化',
            now,
            now
          );
      }

      app.db
        .prepare(
          `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
           VALUES (?, ?, '产品负责人', 'pm', ?, ?)`
        )
        .run(
          createId('woc'),
          wo.id,
          `⚡ 【2 轮返工熔断拍板】处理决定：${
            body.circuitBreakerAction === 'force_pass_with_todo'
              ? '准予带建议放行（次要微瑕已自动转入待办池）'
              : body.circuitBreakerAction === 'final_locked_rework'
                ? '锁定唯一明确改法，再执行最后一轮收敛'
                : '切换执行模型档位重新承接'
          }${note ? ` —— 说明：${note}` : ''}`,
          now
        );
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(now, wo.id);
      app.db.prepare(`UPDATE work_orders SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    if (Array.isArray(body.siblingUpdates) && body.siblingUpdates.length > 0) {
      updateWorkOrderSiblingChecks(app.db, wo.id, body.siblingUpdates);
    }

    return { ok: true };
  }));
}
