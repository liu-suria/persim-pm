import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { getJsonSystemSetting, setJsonSystemSetting } from '../../utils/system-settings.js';
import { clampInt } from '../../utils/primitives.js';
import { enqueueOutboundWebhookEvent } from './webhooks-and-updates.js';

export interface AiModelPricing {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

export interface AiBudgetConfig {
  monthlyBudgetUsd: number;
  warnThresholdPct: number;
  autoDegradeModelId: string;
  pricingPer1MTokens: Record<string, AiModelPricing>;
}

export const BUDGET_SETTING_KEY = 'ai_cost_budget_config';

const DEFAULT_BUDGET_CONFIG: AiBudgetConfig = {
  monthlyBudgetUsd: 50,
  warnThresholdPct: 80,
  autoDegradeModelId: '',
  pricingPer1MTokens: {
    default: { inputUsdPer1M: 0.5, outputUsdPer1M: 1.5 }
  }
};

export function validPricing(value: unknown): value is Record<string, AiModelPricing> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(price => price && typeof price === 'object' &&
    Number.isFinite(price.inputUsdPer1M) && price.inputUsdPer1M >= 0 &&
    Number.isFinite(price.outputUsdPer1M) && price.outputUsdPer1M >= 0);
}

export function readAiBudgetConfig(db: DatabaseSync): AiBudgetConfig {
  const parsed = getJsonSystemSetting<Partial<AiBudgetConfig>>(db, BUDGET_SETTING_KEY, {});
  return {
    monthlyBudgetUsd: Math.max(0, Number(parsed.monthlyBudgetUsd ?? 50)),
    warnThresholdPct: clampInt(parsed.warnThresholdPct, 10, 100, 80),
    autoDegradeModelId: typeof parsed.autoDegradeModelId === 'string' ? parsed.autoDegradeModelId.trim() : '',
    pricingPer1MTokens:
      validPricing(parsed.pricingPer1MTokens)
        ? parsed.pricingPer1MTokens
        : DEFAULT_BUDGET_CONFIG.pricingPer1MTokens
  };
}

export function computeMonthlyAiSpend(db: DatabaseSync, config: AiBudgetConfig) {
  const now = new Date();
  const monthStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01T00:00:00.000Z`;
  let rows: Array<{ model: string; calls: number; prompt_tokens: number; completion_tokens: number }> = [];
  try {
    rows = db
      .prepare(
        `SELECT model, COUNT(*) AS calls,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens
         FROM ai_usage_logs
         WHERE created_at >= ? AND created_at < ?
         GROUP BY model
         ORDER BY prompt_tokens + completion_tokens DESC`
      )
      .all(monthStart, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()) as typeof rows;
  } catch {
    rows = [];
  }

  const fallbackPricing = config.pricingPer1MTokens.default ?? { inputUsdPer1M: 0.5, outputUsdPer1M: 1.5 };
  let totalUsd = 0;
  const byModel = rows.map(r => {
    const p = Object.hasOwn(config.pricingPer1MTokens, r.model) ? config.pricingPer1MTokens[r.model]! : fallbackPricing;
    const costUsd = (r.prompt_tokens / 1_000_000) * p.inputUsdPer1M + (r.completion_tokens / 1_000_000) * p.outputUsdPer1M;
    totalUsd += costUsd;
    return {
      model: r.model,
      calls: r.calls,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      estimatedUsd: Number(costUsd.toFixed(4))
    };
  });

  const roundedTotal = Number(totalUsd.toFixed(4));
  const usedPct = config.monthlyBudgetUsd > 0 ? Number(((roundedTotal / config.monthlyBudgetUsd) * 100).toFixed(1)) : 0;
  const status: 'ok' | 'warning' | 'exceeded' =
    config.monthlyBudgetUsd > 0 && totalUsd >= config.monthlyBudgetUsd
      ? 'exceeded'
      : config.monthlyBudgetUsd > 0 && totalUsd * 100 >= config.monthlyBudgetUsd * config.warnThresholdPct
        ? 'warning'
        : 'ok';

  return {
    monthStart,
    estimatedMonthlyUsd: roundedTotal,
    usedPct,
    status,
    shouldDegrade: status === 'exceeded' && Boolean(config.autoDegradeModelId),
    byModel
  };
}

export function queueBudgetWarning(db: DatabaseSync, config = readAiBudgetConfig(db)) {
  return runTransaction(db, () => {
    const spend = computeMonthlyAiSpend(db, config);
    const setting = 'ai_budget_warned_month';
    if (spend.status !== 'ok' && getJsonSystemSetting(db, setting, '') !== spend.monthStart) {
      const count = enqueueOutboundWebhookEvent(db, 'ai.budget_warning', {
        monthStart: spend.monthStart, estimatedMonthlyUsd: spend.estimatedMonthlyUsd,
        monthlyBudgetUsd: config.monthlyBudgetUsd, usedPct: spend.usedPct, warnThresholdPct: config.warnThresholdPct
      });
      if (count) setJsonSystemSetting(db, setting, spend.monthStart);
    }
    return spend;
  });
}
