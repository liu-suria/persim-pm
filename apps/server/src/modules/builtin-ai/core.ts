import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { outbound, readSystemProxyConfig } from '../../utils/outbound.js';
import { safeDecryptSecretValue } from '../../utils/secret-box.js';
import { untrustedMaterial, untrustedPolicy } from '../prompts/untrusted.js';

import { computeMonthlyAiSpend, queueBudgetWarning, readAiBudgetConfig } from '../system/ai-budget.js';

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

export interface LlmChoiceMessage {
  content?: string | Array<{ type?: string; text?: string }>;
  reasoning_content?: string;
}

export interface LlmCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: LlmChoiceMessage;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

function recordAiUsage(
  db: DatabaseSync | undefined,
  entry: {
    projectId?: string;
    integrationId?: string;
    model: string;
    action: string;
    status: 'ok' | 'error' | 'fallback_ok';
    usage?: LlmCompletionResponse['usage'];
    latencyMs: number;
    errorMessage?: string;
  }
) {
  if (!db) return;
  try {
    const promptTokens = Number(entry.usage?.prompt_tokens ?? 0) || 0;
    const completionTokens = Number(entry.usage?.completion_tokens ?? 0) || 0;
    const totalTokens = Number(entry.usage?.total_tokens ?? promptTokens + completionTokens) || 0;
    db.prepare(
      `INSERT INTO ai_usage_logs
         (id, project_id, integration_id, model, action, status, prompt_tokens, completion_tokens, total_tokens, latency_ms, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      createId('aiu'),
      entry.projectId ?? null,
      entry.integrationId ?? null,
      entry.model.slice(0, 120),
      entry.action.slice(0, 60),
      entry.status,
      promptTokens,
      completionTokens,
      totalTokens,
      Math.max(0, Math.round(entry.latencyMs)),
      (entry.errorMessage ?? '').slice(0, 300),
      nowIso()
    );
    if (totalTokens > 0) queueBudgetWarning(db);
  } catch {
    // Non-fatal: never break AI responses if usage logging fails
  }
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

function resolveBudgetAtDispatch(llm: BuiltinLlmConfig) {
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

export function stripThinkTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    // A leading reasoning block in another tag style.
    .replace(/^\s*<(thinking|analysis|reasoning)>[\s\S]*?<\/\1>/i, '')
    .trim();
}

/**
 * Some providers send only the closing </think> tag: everything before the first one is reasoning.
 * The material sent to the model decides whether that reading is safe — when the prompt itself
 * contains the literal tag (a PRD quoting it, say), the reply is kept exactly as written.
 */
export function stripOrphanThinkPrefix(raw: string, promptText: string): string {
  if (/<think>/i.test(raw) || promptText.includes('</think>')) return raw;
  const at = raw.search(/<\/think>/i);
  return at < 0 ? raw : raw.slice(at + '</think>'.length).trim();
}

function promptTextOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(p => (p && typeof p === 'object' && 'text' in p ? String((p as { text?: unknown }).text ?? '') : '')).join('\n');
  return '';
}

export function stripOuterMarkdownFence(text: string): string {
  const trimmed = stripThinkTags(text);
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  return match ? match[1].trim() : trimmed;
}

export function stripThinkAndJsonFence(raw: string): string {
  return stripThinkTags(raw)
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?```$/i, '')
    .trim();
}

export function extractLlmMessageContent(json: LlmCompletionResponse): string {
  const msg = json.choices?.[0]?.message;
  const msgContent = msg?.content;
  if (typeof msgContent === 'string' && msgContent.trim()) return msgContent.trim();
  if (Array.isArray(msgContent)) {
    // Only answer text: reasoning/thinking parts never enter business content.
    const joined = msgContent.filter(p => !p.type || p.type === 'text' || p.type === 'output_text')
      .map(p => p.text || '').join('').trim();
    if (joined) return joined;
  }
  return '';
}

function repairCommonJsonIssues(text: string): string {
  // Single quote-aware pass: escape literal control chars inside strings AND strip trailing commas only outside strings
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
      } else if (ch === ',') {
        // Look ahead past whitespace: if next non-whitespace token is `}` or `]`, drop this trailing comma
        let j = i + 1;
        while (j < text.length && /\s/.test(text[j]!)) j++;
        if (j < text.length && (text[j] === '}' || text[j] === ']')) {
          continue;
        }
        out += ch;
      } else {
        out += ch;
      }
    }
  }
  return out;
}

function parseJsonObjectLoose(candidate: string): Record<string, unknown> | null {
  for (const attempt of [candidate, repairCommonJsonIssues(candidate)]) {
    try {
      const parsed = JSON.parse(attempt);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next attempt
    }
  }
  return null;
}

const MAX_JSON_REPAIR_CHARS = 512_000;
const MAX_JSON_CANDIDATES = 8;

export function tryParseJsonObjectFromText(raw: string): Record<string, unknown> | null {
  if (!raw || raw.length > MAX_JSON_REPAIR_CHARS) return null;
  const cleaned = stripThinkAndJsonFence(raw);
  if (!cleaned || cleaned.length > MAX_JSON_REPAIR_CHARS) return null;

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    const direct = parseJsonObjectLoose(cleaned);
    if (direct) return direct;
  }

  // Single linear O(N) quote-aware pass collecting balanced top-level `{ ... }` spans
  let depth = 0;
  let inString = false;
  let escaped = false;
  let spanStart = -1;
  let candidatesTried = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) spanStart = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && spanStart >= 0) {
          candidatesTried++;
          const parsed = parseJsonObjectLoose(cleaned.slice(spanStart, i + 1));
          if (parsed) return parsed;
          spanStart = -1;
          if (candidatesTried >= MAX_JSON_CANDIDATES) break;
        }
      }
    }
  }
  return null;
}

export function extractJsonObjectFromLlmResponse(json: LlmCompletionResponse, promptText = ''): {
  parsed: Record<string, unknown> | null;
  hadAnyOutput: boolean;
  finishReason: string | null;
  rawContent: string;
} {
  const choice = json.choices?.[0];
  const finishReason = choice?.finish_reason ?? null;
  const msg = choice?.message;
  const contentStr =
    typeof msg?.content === 'string'
      ? msg.content.trim()
      : Array.isArray(msg?.content)
        ? msg.content.filter(p => !p.type || p.type === 'text' || p.type === 'output_text').map(p => p.text || '').join('').trim()
        : '';
  // reasoning_content is the model's scratch work, never its answer: a reply with only reasoning has
  // no usable output (it would put unfinished drafts into definitions or member notifications).
  const candidates = [stripThinkTags(stripOrphanThinkPrefix(contentStr, promptText))].filter(Boolean);
  for (const candidate of candidates) {
    const parsed = tryParseJsonObjectFromText(candidate);
    if (parsed) {
      return { parsed, hadAnyOutput: true, finishReason, rawContent: candidate };
    }
  }
  return {
    parsed: null,
    hadAnyOutput: candidates.length > 0,
    finishReason,
    rawContent: candidates[0] || '',
  };
}

export function formatLlmHttpError(status: number, _bodySnippet = ''): string {
  if (status === 401 || status === 403) {
    return `内置 AI 鉴权失败（HTTP ${status}），请检查 API Key 与模型权限`;
  }
  if (status === 429) {
    return `内置 AI 请求过于频繁或额度不足（HTTP 429），请稍后重试`;
  }
  return `内置 AI 服务调用失败（HTTP ${status}），请稍后重试或检查模型配置`;
}

export function formatLlmCatchError(err: unknown, fallbackLabel = '调用内置 AI 失败'): string {
  if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
    return '内置 AI 响应超时（超过 90 秒），请精简内容或切换响应更快的模型后重试';
  }
  return `${fallbackLabel}，请检查模型配置或网络状态后重试`;
}

async function executeSingleLlmJson(
  llm: BuiltinLlmConfig,
  opts: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    requireStop?: boolean;
  },
  isFallbackAttempt: boolean
): Promise<
  | { ok: true; parsed: Record<string, unknown>; finishReason: string | null; model: string; integrationId?: string }
  | {
      ok: false;
      status: number;
      error: string;
      retryable?: boolean;
      finishReason?: string | null;
      outputLength?: number;
      parseCategory?: string;
      model?: string;
    }
> {
  if (llm.useProxy && !llm.proxyUrl) {
    return {
      ok: false,
      status: 400,
      error: '当前启用的 AI 模型已勾选使用系统代理，但系统尚未配置代理地址，请前往「系统配置 → 网络代理配置」设置后再试',
    };
  }
  const start = Date.now();
  const endpointUrl = `${llm.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 90000);

  const requestPayloadBase = {
    model: llm.model,
    temperature: opts.temperature ?? llm.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 8192,
    messages: [
      { role: 'system', content: [opts.systemPrompt, untrustedPolicy].join('\n') },
      { role: 'user', content: untrustedMaterial(opts.userPrompt) },
    ],
  };

  const doFetch = (withJsonMode: boolean) =>
    outbound.fetch(
      endpointUrl,
      {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llm.apiKey}`,
        },
        body: JSON.stringify(
          withJsonMode
            ? { ...requestPayloadBase, response_format: { type: 'json_object' } }
            : requestPayloadBase
        ),
      },
      { model: true, proxyUrl: llm.proxyUrl }
    );

  try {
    let res = await doFetch(true);
    if (res.status === 400 || res.status === 422) {
      await res.body?.cancel();
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json_mode_retry',
        status: 'error',
        latencyMs: Date.now() - start,
        errorMessage: `HTTP ${res.status}`,
      });
      res = await doFetch(false);
    }
    if (!res.ok) {
      await res.body?.cancel();
      const errText = formatLlmHttpError(res.status);
      const retryable = res.status === 429 || res.status >= 500;
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        latencyMs: Date.now() - start,
        errorMessage: `HTTP ${res.status}`,
      });
      return { ok: false, status: 502, error: errText, retryable, model: llm.model };
    }
    let json: LlmCompletionResponse;
    try {
      json = (await res.json()) as LlmCompletionResponse;
    } catch {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        latencyMs: Date.now() - start,
        errorMessage: 'non-json response',
      });
      return { ok: false, status: 502, error: '内置 AI 上游返回非 JSON 响应，请检查接口地址与模型配置', model: llm.model };
    }
    const finishReason = json.choices?.[0]?.finish_reason ?? null;
    if (finishReason === 'length') {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'finish_reason=length',
      });
      return {
        ok: false,
        status: 502,
        finishReason,
        model: llm.model,
        error: '内置 AI 返回内容过长被截断（finish_reason=length），请精简补充内容或切换更大输出模型后重试',
      };
    }
    if (finishReason !== 'stop' && (finishReason !== null || opts.requireStop)) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: `finish_reason=${finishReason ?? 'null'}`,
      });
      return {
        ok: false,
        status: 502,
        finishReason,
        model: llm.model,
        error: `内置 AI 未完整结束答复（finish_reason=${finishReason ?? '未返回'}），请重试`,
      };
    }
    const extracted = extractJsonObjectFromLlmResponse(json, opts.userPrompt);
    if (!extracted.hadAnyOutput) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'empty_output',
      });
      return { ok: false, status: 502, model: llm.model, error: '内置 AI 返回内容为空，请检查模型配置后重试' };
    }
    if (!extracted.parsed) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_json',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'invalid_json_output',
      });
      const reasonTag = extracted.finishReason ? `（finish_reason=${extracted.finishReason}）` : '';
      return {
        ok: false,
        status: 502,
        finishReason: extracted.finishReason,
        outputLength: extracted.rawContent.length,
        parseCategory: 'invalid_json',
        model: llm.model,
        error: `内置 AI 返回格式不是有效的 JSON${reasonTag}，请重试`,
      };
    }
    recordAiUsage(llm.db, {
      projectId: llm.projectId,
      integrationId: llm.integrationId,
      model: llm.model,
      action: 'builtin_llm_json',
      status: isFallbackAttempt ? 'fallback_ok' : 'ok',
      usage: json.usage,
      latencyMs: Date.now() - start,
    });
    return {
      ok: true,
      parsed: extracted.parsed,
      finishReason: extracted.finishReason,
      model: llm.model,
      integrationId: llm.integrationId,
    };
  } catch (err) {
    const errText = formatLlmCatchError(err);
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message));
    const isLocalValidation =
      err instanceof Error &&
      /禁止连接|无效出站|代理地址|HTTPS|Invalid character in header|ERR_INVALID_CHAR/i.test(err.message);
    recordAiUsage(llm.db, {
      projectId: llm.projectId,
      integrationId: llm.integrationId,
      model: llm.model,
      action: 'builtin_llm_json',
      status: 'error',
      latencyMs: Date.now() - start,
      errorMessage: isAbort ? 'timeout' : isLocalValidation ? 'invalid_config' : 'transport_error',
    });
    return { ok: false, status: 502, error: errText, retryable: !isLocalValidation, model: llm.model };
  } finally {
    clearTimeout(timer);
  }
}

export async function callBuiltinLlmJson(
  llm: BuiltinLlmConfig,
  opts: {
    systemPrompt: string;
    userPrompt: string;
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    /** The answer replaces a whole saved text, so the reply must say it ended normally. */
    requireStop?: boolean;
  }
): Promise<
  | { ok: true; parsed: Record<string, unknown>; finishReason: string | null; model: string; integrationId?: string }
  | {
      ok: false;
      status: number;
      error: string;
      finishReason?: string | null;
      outputLength?: number;
      parseCategory?: string;
      model?: string;
    }
> {
  const selected = resolveBudgetAtDispatch(llm);
  if (!selected) return { ok: false, status: 503, error: '本月 AI 预算已用尽，此项目没有可用的预算降级模型' };
  llm = selected;
  const overallBudgetMs = Math.max(5_000, opts.timeoutMs ?? 90_000);
  const deadline = Date.now() + overallBudgetMs;
  const first = await executeSingleLlmJson(llm, { ...opts, timeoutMs: overallBudgetMs }, false);
  if (first.ok || !first.retryable || !llm.fallbackConfigs?.length) return first;
  let last = first;
  for (const fb of llm.fallbackConfigs) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 2_000) break;
    const candidate = resolveBudgetAtDispatch(fb);
    if (!candidate) break;
    const attempt = await executeSingleLlmJson(candidate, { ...opts, timeoutMs: remainingMs }, true);
    if (attempt.ok) return attempt;
    last = attempt;
    if (!attempt.retryable || candidate !== fb) break;
  }
  return last;
}

type TextUserContent = string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
export interface FrozenTextInput { system: string; user: string }

export function freezeBuiltinTextInput(system: string, user: string): FrozenTextInput {
  return { system: [system, untrustedPolicy].join('\n'), user: untrustedMaterial(user) };
}

type TextCallOptions = ({ systemPrompt: string; userContent: TextUserContent } | { frozen: FrozenTextInput }) & {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  rejectTruncated?: boolean;
};

async function executeSingleLlmText(
  llm: BuiltinLlmConfig,
  opts: TextCallOptions,
  isFallbackAttempt: boolean
): Promise<
  | { ok: true; text: string; finishReason: string | null; model: string; reportedModel?: string; integrationId?: string }
  | { ok: false; status: number; error: string; retryable?: boolean; model?: string }
> {
  if (llm.useProxy && !llm.proxyUrl) {
    return {
      ok: false,
      status: 400,
      error: '当前启用的 AI 模型已勾选使用系统代理，但系统尚未配置代理地址，请前往「系统配置 → 网络代理配置」设置后再试',
    };
  }
  const start = Date.now();
  const endpointUrl = `${llm.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 90000);

  try {
    const system = 'frozen' in opts ? opts.frozen.system : [opts.systemPrompt, untrustedPolicy].join('\n');
    const user = 'frozen' in opts ? opts.frozen.user : typeof opts.userContent === 'string'
      ? untrustedMaterial(opts.userContent)
      : opts.userContent.map(part => part.type === 'text' ? { type: 'text' as const, text: untrustedMaterial(part.text) } : part);
    const res = await outbound.fetch(
      endpointUrl,
      {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llm.apiKey}`,
        },
        body: JSON.stringify({
          model: llm.model,
          temperature: opts.temperature ?? llm.temperature ?? 0.35,
          max_tokens: opts.maxTokens ?? 4096,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      },
      { model: true, proxyUrl: llm.proxyUrl }
    );
    if (!res.ok) {
      await res.body?.cancel();
      const retryable = res.status === 429 || res.status >= 500;
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        latencyMs: Date.now() - start,
        errorMessage: `HTTP ${res.status}`,
      });
      return { ok: false, status: 502, error: formatLlmHttpError(res.status), retryable, model: llm.model };
    }
    let json: LlmCompletionResponse;
    try {
      json = (await res.json()) as LlmCompletionResponse;
    } catch {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        latencyMs: Date.now() - start,
        errorMessage: 'non-json response',
      });
      return { ok: false, status: 502, error: '内置 AI 上游返回非 JSON 响应，请检查接口地址与模型配置', model: llm.model };
    }
    const finishReason = json.choices?.[0]?.finish_reason ?? null;
    if (finishReason === 'length') {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'finish_reason=length',
      });
      return {
        ok: false,
        status: 502,
        model: llm.model,
        error: '内置 AI 输出达到长度上限被截断（finish_reason=length），为避免覆盖为残缺正文已拦截，请分段润色或切换更大输出模型',
      };
    }
    if (finishReason !== 'stop' && (finishReason !== null || opts.rejectTruncated)) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: `finish_reason=${finishReason ?? 'null'}`,
      });
      return {
        ok: false,
        status: 502,
        model: llm.model,
        error: `内置 AI 未完整结束答复（finish_reason=${finishReason ?? '未返回'}），请缩短单次处理的内容后重试`,
      };
    }
    const raw = stripOrphanThinkPrefix(extractLlmMessageContent(json), promptTextOf('frozen' in opts ? opts.frozen.user : opts.userContent));
    if (/^\s*<\/?(?:thinking|analysis|reasoning)(?=[\s>])/i.test(stripThinkTags(raw))) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'thinking_tag_leak',
      });
      return { ok: false, status: 502, model: llm.model, error: '内置 AI 答复含思考过程标记，请重试' };
    }
    const content = 'frozen' in opts ? stripThinkTags(raw) : stripOuterMarkdownFence(raw);
    if (!content) {
      recordAiUsage(llm.db, {
        projectId: llm.projectId,
        integrationId: llm.integrationId,
        model: llm.model,
        action: 'builtin_llm_text',
        status: 'error',
        usage: json.usage,
        latencyMs: Date.now() - start,
        errorMessage: 'empty_output',
      });
      return { ok: false, status: 502, model: llm.model, error: '内置 AI 返回内容为空，请检查模型配置后重试' };
    }
    recordAiUsage(llm.db, {
      projectId: llm.projectId,
      integrationId: llm.integrationId,
      model: llm.model,
      action: 'builtin_llm_text',
      status: isFallbackAttempt ? 'fallback_ok' : 'ok',
      usage: json.usage,
      latencyMs: Date.now() - start,
    });
    return { ok: true, text: content, finishReason, model: llm.model, reportedModel: typeof json.model === 'string' ? json.model.trim() || undefined : undefined, integrationId: llm.integrationId };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message));
    const isLocalValidation =
      err instanceof Error &&
      /禁止连接|无效出站|代理地址|HTTPS|Invalid character in header|ERR_INVALID_CHAR/i.test(err.message);
    recordAiUsage(llm.db, {
      projectId: llm.projectId,
      integrationId: llm.integrationId,
      model: llm.model,
      action: 'builtin_llm_text',
      status: 'error',
      latencyMs: Date.now() - start,
      errorMessage: isAbort ? 'timeout' : isLocalValidation ? 'invalid_config' : 'transport_error',
    });
    return { ok: false, status: 502, error: formatLlmCatchError(err), retryable: !isLocalValidation, model: llm.model };
  } finally {
    clearTimeout(timer);
  }
}

export async function callBuiltinLlmText(
  llm: BuiltinLlmConfig,
  opts: TextCallOptions
): Promise<
  | { ok: true; text: string; finishReason: string | null; model: string; reportedModel?: string; integrationId?: string }
  | { ok: false; status: number; error: string; model?: string }
> {
  const selected = resolveBudgetAtDispatch(llm);
  if (!selected) return { ok: false, status: 503, error: '本月 AI 预算已用尽，此项目没有可用的预算降级模型' };
  llm = selected;
  const overallBudgetMs = Math.max(5_000, opts.timeoutMs ?? 90_000);
  const deadline = Date.now() + overallBudgetMs;
  const first = await executeSingleLlmText(llm, { ...opts, timeoutMs: overallBudgetMs }, false);
  if (first.ok || !first.retryable || !llm.fallbackConfigs?.length) return first;
  let last = first;
  for (const fb of llm.fallbackConfigs) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 2_000) break;
    const candidate = resolveBudgetAtDispatch(fb);
    if (!candidate) break;
    const attempt = await executeSingleLlmText(candidate, { ...opts, timeoutMs: remainingMs }, true);
    if (attempt.ok) return attempt;
    last = attempt;
    if (!attempt.retryable || candidate !== fb) break;
  }
  return last;
}

// ── Field Normalizers & Sanitisers ────────────────────────────────────────────

const PLACEHOLDER_RE = /^(?:无|暂无|无明确|暂无明确|无特殊|n\/a|none|null|-+|—+)$/i;
// Important: `\.(?!\d)` avoids stripping decimals like `99.9%`!
const LEADING_PREFIX_RE =
  /^\s*(?:[-*•·▪▫◦]|(?:\[\s*)?(?:AC|ac|指标|条款|规则)?\s*\d+(?:\.(?!\d)|[\])】、:：])|[(（]\s*\d+\s*[)）]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/;

// Protect thousands-separator commas inside numbers (e.g. 1,000 or 10,000.5) before splitting on commas.
function splitSafeTokens(text: string): string[] {
  const withoutLeading = text.replace(LEADING_PREFIX_RE, '');
  const protectedThousands = withoutLeading.replace(/(\d),(?=\d{3}(?!\d))/g, '$1\uE000');
  return protectedThousands
    .split(/(?:\r?\n|;|；|,|，|、|\||(?:\s+\/\s+))+/)
    .map(part => part.replace(/\uE000/g, ','));
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function objectItemToString(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const name = obj.name ?? obj.metric ?? obj.label ?? obj.role ?? obj.title ?? obj.item;
    const target = obj.target ?? obj.value ?? obj.goal ?? obj.threshold ?? obj.criteria ?? obj.description;
    if (typeof name === 'string' && typeof target === 'string' && name.trim() && target.trim()) {
      return `${name.trim()} ${target.trim()}`;
    }
    const single = [name, target, obj.text, obj.content].find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    if (single) return single.trim();
  }
  return '';
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function normalizePlainParagraph(val: unknown): string {
  if (typeof val === 'string') {
    const cleaned = stripMarkdownNoise(val).trim();
    return PLACEHOLDER_RE.test(cleaned) ? '' : cleaned;
  }
  if (Array.isArray(val)) {
    return val
      .map(v => stripMarkdownNoise(objectItemToString(v)))
      .filter(s => s && !PLACEHOLDER_RE.test(s))
      .join('\n');
  }
  return '';
}

/**
 * Normalizes metrics into crisp, comma-safe short items so joining with `，` and
 * re-splitting by comma on save never breaks an item in half.
 */
export function normalizeMetricsList(val: unknown, maxCount = 6): string[] {
  const rawChunks: string[] = [];
  const pushText = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    const parts = splitSafeTokens(cleaned);
    for (const part of parts) {
      const item = part
        .replace(LEADING_PREFIX_RE, '')
        .replace(/[。.;；,，、]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawChunks.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushText(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushText(val);
  }
  return dedupeStrings(rawChunks).slice(0, maxCount);
}

/**
 * Normalizes target user roles into concise role names (2~16 chars, no long parenthetical bios).
 */
export function normalizeTargetUsersList(val: unknown, maxCount = 8): string[] {
  const rawChunks: string[] = [];
  const pushText = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    const parts = splitSafeTokens(cleaned);
    for (const part of parts) {
      let item = part
        .replace(LEADING_PREFIX_RE, '')
        .replace(/[。.;；,，、]+$/g, '')
        .trim();
      // Trim overly long parenthetical explanations after role name, e.g. "财务运营（负责每月1日生成对账单...）"
      const parenMatch = item.match(/^([^（(]{2,16})\s*[（(]([^）)]{10,})[）)]$/);
      if (parenMatch) {
        item = parenMatch[1].trim();
      }
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawChunks.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushText(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushText(val);
  }
  return dedupeStrings(rawChunks).slice(0, maxCount);
}

/**
 * Normalizes multi-item scope/feature fields into clean `1. xxx\n2. yyy` numbered lines.
 */
export function normalizeNumberedLines(val: unknown, maxCount = 10): string {
  const rawItems: string[] = [];
  const pushLine = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    // First split by newline; if single long line has inline "1. ... 2. ..." or "；", split cleanly
    const lines = cleaned.includes('\n')
      ? cleaned.split(/\r?\n/)
      : cleaned.split(/(?:[;；]+|(?=\s+\d+[.、)]\s+))/);
    for (const line of lines) {
      const item = line
        .replace(LEADING_PREFIX_RE, '')
        .replace(/[;；]+$/g, '')
        .trim();
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawItems.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushLine(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushLine(val);
  }

  const deduped = dedupeStrings(rawItems).slice(0, maxCount);
  if (deduped.length === 0) return '';
  return deduped.map((item, idx) => `${idx + 1}. ${item}`).join('\n');
}

export function normalizeAcceptanceList(val: unknown, maxCount = 10): string[] {
  const rawItems: string[] = [];
  const pushLine = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    for (const line of cleaned.split(/\r?\n/)) {
      const item = line.replace(LEADING_PREFIX_RE, '').trim();
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawItems.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushLine(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushLine(val);
  }
  return dedupeStrings(rawItems).slice(0, maxCount);
}

// ── Context Helpers ───────────────────────────────────────────────────────────

/**
 * Extracts PRD sections intelligently when PRD exceeds budget, prioritising
 * background, goals, metrics, scope/non-goals, roles, flows, and acceptance criteria.
 */
export function extractPrioritizedPrdContext(prdSource: string, maxChars: number): string {
  const trimmed = prdSource.trim();
  if (!trimmed || trimmed.length <= maxChars) return trimmed;

  const sectionRegex = /^(#{1,3}\s+.+)$/gm;
  const matches = [...trimmed.matchAll(sectionRegex)];
  if (matches.length <= 1) {
    return trimmed.slice(0, maxChars);
  }

  interface Section {
    heading: string;
    body: string;
    order: number;
    priority: number;
  }
  const sections: Section[] = [];
  const firstIdx = matches[0].index ?? 0;
  if (firstIdx > 0) {
    const intro = trimmed.slice(0, firstIdx).trim();
    if (intro) {
      sections.push({ heading: '', body: intro, order: -1, priority: 3 });
    }
  }

  const highPriorityRe = /背景|目标|价值|指标|角色|用户|范围|本期|不做|排除|non-?goal|scope|验收|acceptance|ac\b|核心流程|功能清单|页面/i;
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? trimmed.length) : trimmed.length;
    const block = trimmed.slice(start, end).trim();
    const heading = matches[i][1];
    const priority = highPriorityRe.test(heading) ? 3 : i < 3 ? 2 : 1;
    sections.push({ heading, body: block, order: i, priority });
  }

  // Guarantee every high-priority section gets a fair slice before allocating remaining budget
  const highSections = sections.filter(s => s.priority === 3);
  const restSections = sections.filter(s => s.priority < 3).sort((a, b) => b.priority - a.priority || a.order - b.order);
  const pickedMap = new Map<number, Section>();
  let used = 0;

  if (highSections.length > 0) {
    const guaranteedCap = Math.max(240, Math.floor((maxChars - highSections.length * 4) / highSections.length));
    for (const sec of highSections) {
      const remaining = maxChars - used;
      if (remaining < 100) break;
      const limit = Math.min(guaranteedCap, remaining);
      const chunk = sec.body.length > limit ? `${sec.body.slice(0, Math.max(40, limit - 2))}……` : sec.body;
      pickedMap.set(sec.order, { ...sec, body: chunk });
      used += chunk.length + 2;
    }
  }

  const restCap = Math.max(400, Math.floor(maxChars * 0.25));
  for (const sec of restSections) {
    const remaining = maxChars - used;
    if (remaining < 140) break;
    const limit = Math.min(restCap, remaining);
    const chunk = sec.body.length > limit ? `${sec.body.slice(0, Math.max(40, limit - 2))}……` : sec.body;
    pickedMap.set(sec.order, { ...sec, body: chunk });
    used += chunk.length + 2;
  }

  return [...pickedMap.values()]
    .sort((a, b) => a.order - b.order)
    .map(s => s.body)
    .join('\n\n')
    .slice(0, maxChars);
}

/**
 * Extracts lightweight UI structure from prototype HTML (headings, buttons, labels, table headers, placeholders)
 * for built-in AI page specification generation without bloating tokens with CSS/SVG/scripts.
 */
export function extractHtmlPageSummary(html: string, maxChars = 3600): string {
  if (!html || !html.trim()) return '';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const collect = (re: RegExp, limit: number): string[] => {
    const out: string[] = [];
    for (const m of cleaned.matchAll(re)) {
      const txt = (m[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (txt && txt.length <= 80 && !out.includes(txt)) {
        out.push(txt);
        if (out.length >= limit) break;
      }
    }
    return out;
  };

  const titles = collect(/<(?:title|h[1-4])[^>]*>([\s\S]*?)<\/(?:title|h[1-4])>/gi, 20);
  const buttons = collect(/<button[^>]*>([\s\S]*?)<\/button>/gi, 24);
  const tableHeaders = collect(/<th[^>]*>([\s\S]*?)<\/th>/gi, 24);
  const labels = collect(/<label[^>]*>([\s\S]*?)<\/label>/gi, 24);
  const placeholders = collect(/placeholder=["']([^"']{2,60})["']/gi, 20);

  const visibleText = cleaned
    .replace(/<[^>]+>/g, '\n')
    .split(/\r?\n/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 2 && s.length <= 120)
    .slice(0, 80)
    .join(' / ');

  const parts: string[] = [];
  if (titles.length) parts.push(`页面标题与区块：${titles.join('、')}`);
  if (buttons.length) parts.push(`主要操作按钮：${buttons.join('、')}`);
  if (tableHeaders.length) parts.push(`表格列头：${tableHeaders.join('、')}`);
  if (labels.length) parts.push(`表单/字段标签：${labels.join('、')}`);
  if (placeholders.length) parts.push(`输入占位提示：${placeholders.join('、')}`);
  if (visibleText) parts.push(`页面可见文本摘录：${visibleText}`);

  return parts.join('\n').slice(0, maxChars);
}

export function parseEndpointTargetUsersJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(v => String(v ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw.split(/[\n,，、;；]+/).map(s => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function formatEndpointProfileBrief(ep: {
  code_prefix?: string;
  code?: string;
  name: string;
  kind: string;
  description?: string;
  target_users_json?: string;
  supported_features?: string;
  navigation_notes?: string;
}): string {
  const head = `${ep.code_prefix || ep.code || '-'}:${ep.name}(${ep.kind})`;
  const extras: string[] = [];
  const desc = String(ep.description ?? '').trim();
  if (desc) extras.push(`定位:${desc.slice(0, 90)}`);
  const users = parseEndpointTargetUsersJson(ep.target_users_json);
  if (users.length > 0) extras.push(`角色:${users.slice(0, 5).join('、')}`);
  const features = String(ep.supported_features ?? '').replace(/\s+/g, ' ').trim();
  if (features) extras.push(`已有功能:${features.slice(0, 140)}`);
  const nav = String(ep.navigation_notes ?? '').replace(/\s+/g, ' ').trim();
  if (nav) extras.push(`导航:${nav.slice(0, 90)}`);
  return extras.length > 0 ? `${head}［${extras.join('；')}］` : head;
}
