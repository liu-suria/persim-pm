import { registerProjectArchive } from '../projects/archive-guard.js';
import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { setJsonSystemSetting } from '../../utils/system-settings.js';

import { BUDGET_SETTING_KEY, computeMonthlyAiSpend, queueBudgetWarning, readAiBudgetConfig, validPricing, type AiBudgetConfig } from './ai-budget.js';
export { computeMonthlyAiSpend, readAiBudgetConfig, type AiBudgetConfig, type AiModelPricing } from './ai-budget.js';

export async function registerAuditArchiveAndBudgetRoutes(app: FastifyInstance): Promise<void> {
  registerProjectArchive(app);

  app.get('/api/system/ai-budget', async () => {
    const config = readAiBudgetConfig(app.db);
    const spend = computeMonthlyAiSpend(app.db, config);
    return { config, spend };
  });

  app.put<{ Body: Partial<AiBudgetConfig> }>('/api/system/ai-budget', async (request, reply) => {
    if (request.body?.pricingPer1MTokens !== undefined && !validPricing(request.body.pricingPer1MTokens)) {
      return reply.code(400).send({ error: '每个模型的输入与输出单价必须为非负有限数字' });
    }
    const cur = readAiBudgetConfig(app.db);
    const next: AiBudgetConfig = {
      monthlyBudgetUsd:
        request.body?.monthlyBudgetUsd !== undefined
          ? Math.max(0, Number(request.body.monthlyBudgetUsd) || 0)
          : cur.monthlyBudgetUsd,
      warnThresholdPct:
        request.body?.warnThresholdPct !== undefined
          ? Math.max(10, Math.min(100, Number(request.body.warnThresholdPct) || 80))
          : cur.warnThresholdPct,
      autoDegradeModelId:
        request.body?.autoDegradeModelId !== undefined
          ? String(request.body.autoDegradeModelId).trim()
          : cur.autoDegradeModelId,
      pricingPer1MTokens:
        request.body?.pricingPer1MTokens && typeof request.body.pricingPer1MTokens === 'object'
          ? request.body.pricingPer1MTokens
          : cur.pricingPer1MTokens
    };
    setJsonSystemSetting(app.db, BUDGET_SETTING_KEY, next);
    logAudit(app.db, {
      projectId: null,
      actor: workbenchActor(request),
      action: 'system.ai_budget_updated',
      entityType: 'system',
      entityId: BUDGET_SETTING_KEY,
      payload: { monthlyBudgetUsd: next.monthlyBudgetUsd, warnThresholdPct: next.warnThresholdPct }
    });
    return { config: next, spend: queueBudgetWarning(app.db, next) };
  });
}
