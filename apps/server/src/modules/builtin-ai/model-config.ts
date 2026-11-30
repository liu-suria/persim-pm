import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { readSystemProxyConfig } from '../../utils/outbound.js';
import { safeDecryptSecretValue } from '../../utils/secret-box.js';
import { computeMonthlyAiSpend, readAiBudgetConfig } from '../system/ai-budget.js';

export interface BuiltinLlmConfig {
  integrationId?: string;
  projectId?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
  systemPrompt?: string;
  useProxy?: boolean;
  proxyUrl?: string;
  isFallback?: boolean;
  fallbackConfigs?: BuiltinLlmConfig[];
  db?: DatabaseSync;
}

function configuredModels(db: DatabaseSync, projectId: string | null): BuiltinLlmConfig[] {
  const rows = db
    .prepare(
      `SELECT id, config_json, project_id
       FROM integrations
       WHERE provider = 'llm' AND enabled = 1 AND (project_id = ? OR project_id IS NULL)
       ORDER BY CASE WHEN project_id = ? THEN 0 ELSE 1 END, updated_at DESC`
    )
    .all(projectId, projectId) as Array<{ id: string; config_json: string; project_id: string | null }>;

  const sysProxy = readSystemProxyConfig(db).proxyUrl;
  const parsedList: BuiltinLlmConfig[] = [];

  for (const row of rows) {
    try {
      const cfg = JSON.parse(safeDecryptSecretValue(row.config_json || '{}') || '{}') as Record<string, unknown>;
      const baseUrl = String(cfg.baseUrl ?? '').trim();
      const apiKey = String(cfg.apiKey ?? '').trim();
      const model = String(cfg.model ?? '').trim();
      if (baseUrl && apiKey && model) {
        const temp = Number(cfg.temperature);
        const useProxy = cfg.useProxy === true;
        parsedList.push({
          integrationId: row.id,
          projectId: projectId ?? undefined,
          baseUrl,
          apiKey,
          model,
          temperature: Number.isFinite(temp) ? Math.min(1.5, Math.max(0, temp)) : 0.35,
          systemPrompt: typeof cfg.systemPrompt === 'string' ? cfg.systemPrompt.trim() : undefined,
          useProxy,
          proxyUrl: useProxy ? sysProxy || undefined : undefined,
          isFallback: cfg.isFallback === true,
          db,
        });
      }
    } catch {
      // skip malformed
    }
  }
  return parsedList;
}

function budgetTargetId(db: DatabaseSync): string {
  const budget = readAiBudgetConfig(db);
  return budget.autoDegradeModelId && computeMonthlyAiSpend(db, budget).shouldDegrade ? budget.autoDegradeModelId : '';
}

function budgetModel(models: BuiltinLlmConfig[], id: string) {
  return models.find(c => c.integrationId === id) ?? models.find(c => c.model === id);
}

export function listActiveLlmConfigs(app: FastifyInstance, projectId: string | null): BuiltinLlmConfig[] {
  const models = configuredModels(app.db, projectId);
  const targetId = budgetTargetId(app.db);
  if (!targetId) return models;
  const target = budgetModel(models, targetId);
  return target ? [target] : [];
}

export function resolveBudgetAtDispatch(llm: BuiltinLlmConfig) {
  if (!llm.db || !llm.integrationId) return llm;
  const targetId = budgetTargetId(llm.db);
  if (!targetId) return llm;
  return budgetModel(configuredModels(llm.db, llm.projectId ?? null), targetId);
}

export function loadActiveLlmConfig(app: FastifyInstance, projectId: string | null): BuiltinLlmConfig | null {
  const parsedList = listActiveLlmConfigs(app, projectId);
  if (parsedList.length === 0) return null;

  // Primary models first; only explicitly marked fallback models enter fallbackConfigs
  const primaries = parsedList.filter((c) => !c.isFallback);
  const explicitFallbacks = parsedList.filter((c) => c.isFallback);
  const primary = primaries[0] ?? explicitFallbacks[0]!;
  const fallbacks = explicitFallbacks.filter((c) => c !== primary);
  return {
    ...primary,
    fallbackConfigs: fallbacks,
  };
}

export const MISSING_LLM_ERROR = {
  error: '尚未配置内置 AI 模型。请先前往「系统与站点设置 → AI 模型与通知渠道」添加并启用一个 AI 模型 (LLM)。',
  needsConfig: true,
};
