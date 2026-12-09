import type { DatabaseSync } from 'node:sqlite';
import { createId, nowIso } from '../../utils/ids.js';
import { queueBudgetWarning } from '../system/ai-budget.js';
import { outbound } from '../../utils/outbound.js';
import { resolveBudgetAtDispatch, type BuiltinLlmConfig } from './model-config.js';
import type { LlmCompletionResponse } from './completion-response.js';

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
  const count = (value: unknown) => (value == null ? null : Number(value) || 0);
  const reportedPrompt = count(entry.usage?.prompt_tokens);
  const reportedCompletion = count(entry.usage?.completion_tokens);
  const totalTokens = count(entry.usage?.total_tokens) ?? (reportedPrompt ?? 0) + (reportedCompletion ?? 0);
  // A side the provider left out is the total minus the side it reported; with neither side reported the
  // whole total is charged at the output rate.
  const promptTokens = reportedPrompt ?? (reportedCompletion === null ? 0 : Math.max(0, totalTokens - reportedCompletion));
  const completionTokens = reportedCompletion ?? Math.max(0, totalTokens - promptTokens);
  try {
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
  } catch {
    // Non-fatal: never break AI responses if usage logging fails.
    return;
  }
  if (totalTokens > 0) {
    try { queueBudgetWarning(db); }
    catch { process.emitWarning('AI 预算不可用，本次用量已记录，预算预警未完成'); }
  }
}

function formatLlmHttpError(status: number): string {
  if (status === 401 || status === 403) {
    return `内置 AI 鉴权失败（HTTP ${status}），请检查 API Key 与模型权限`;
  }
  if (status === 429) {
    return `内置 AI 请求过于频繁或额度不足（HTTP 429），请稍后重试`;
  }
  return `内置 AI 服务调用失败（HTTP ${status}），请稍后重试或检查模型配置`;
}

function isTimeout(error: unknown, signal: AbortSignal) {
  return signal.aborted || (error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError' || /abort|timed?\s*out|timeout/i.test(error.message)));
}

function timeoutMessage(timeoutMs: number) {
  return `内置 AI 响应超时（本次请求时限 ${timeoutMs / 1000} 秒），请精简内容或切换响应更快的模型后重试`;
}

interface Failure { ok: false; status: number; error: string; retryable?: boolean; model?: string }
type Usage = LlmCompletionResponse['usage'];
type Accepted = { ok: true };
type Attempt<T> = (model: BuiltinLlmConfig, timeoutMs: number, fallback: boolean) => Promise<T | Failure>;

export async function withModelFallback<T extends Accepted | Failure>(model: BuiltinLlmConfig, timeoutMs: number | undefined, attempt: Attempt<T>): Promise<T | Failure> {
  const selected = resolveBudgetAtDispatch(model);
  if (!selected) return { ok: false, status: 503, error: '本月 AI 预算已用尽，此项目没有可用的预算降级模型' };
  const budget = Math.max(5_000, timeoutMs ?? 90_000);
  const deadline = Date.now() + budget;
  let result = await attempt(selected, budget, false);
  if (result.ok || !result.retryable) return result;
  for (const fallback of selected.fallbackConfigs ?? []) {
    const remaining = deadline - Date.now();
    if (remaining < 2_000) break;
    const next = resolveBudgetAtDispatch(fallback);
    if (!next) break;
    result = await attempt(next, remaining, true);
    if (result.ok || !result.retryable || next !== fallback) break;
  }
  return result;
}

export async function executeCompletion<T extends {result: Accepted | Failure; usageError?: string}>(
  llm: BuiltinLlmConfig, timeoutMs: number, fallback: boolean, kind: 'json' | 'text', buildPayload: () => object,
  decode: (response: LlmCompletionResponse) => T
): Promise<T['result'] | Failure> {
  if (llm.useProxy && !llm.proxyUrl) return { ok: false, status: 400, error: '当前启用的 AI 模型已勾选使用系统代理，但系统尚未配置代理地址，请前往「系统配置 → 网络代理配置」设置后再试' };
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const action = 'builtin_llm_' + kind;
  function log(status: 'ok' | 'fallback_ok' | 'error', errorMessage?: string, usage?: Usage, operation = action) {
    recordAiUsage(llm.db, { projectId: llm.projectId, integrationId: llm.integrationId, model: llm.model,
      action: operation, status, errorMessage, usage, latencyMs: Date.now() - start });
  }
  function send(payload: object, jsonMode: boolean) {
    return outbound.fetch(llm.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + llm.apiKey },
      body: JSON.stringify(jsonMode ? { ...payload, response_format: {type: 'json_object'} } : payload),
    }, {model: true, proxyUrl: llm.proxyUrl});
  }
  try {
    const payload = buildPayload();
    let res = await send(payload, kind === 'json');
    if (kind === 'json' && (res.status === 400 || res.status === 422)) {
      await res.body?.cancel();
      log('error', 'HTTP ' + res.status, undefined, 'builtin_llm_json_mode_retry');
      res = await send(payload, false);
    }
    if (!res.ok) {
      await res.body?.cancel();
      log('error', 'HTTP ' + res.status);
      return { ok: false, status: 502, error: formatLlmHttpError(res.status), retryable: res.status === 429 || res.status >= 500, model: llm.model };
    }
    let json: LlmCompletionResponse;
    try { json = await res.json() as LlmCompletionResponse; }
    catch (error) {
      if (!(error instanceof SyntaxError) && isTimeout(error, controller.signal)) {
        log('error', 'response_body_timeout');
        return { ok: false, status: 502, error: timeoutMessage(timeoutMs), retryable: true, model: llm.model };
      }
      log('error', 'non-json response');
      return { ok: false, status: 502, error: '内置 AI 上游返回非 JSON 响应，请检查接口地址与模型配置', model: llm.model };
    }
    const { result, usageError } = decode(json);
    log(result.ok ? (fallback ? 'fallback_ok' : 'ok') : 'error', usageError, json.usage);
    return result;
  } catch (err) {
    const timedOut = isTimeout(err, controller.signal);
    const isLocalValidation = err instanceof Error && /禁止连接|无效出站|代理地址|HTTPS|Invalid character in header|ERR_INVALID_CHAR/i.test(err.message);
    log('error', timedOut ? 'timeout' : isLocalValidation ? 'invalid_config' : 'transport_error');
    return { ok: false, status: 502, error: timedOut ? timeoutMessage(timeoutMs) : '调用内置 AI 失败，请检查模型配置或网络状态后重试', retryable: !isLocalValidation, model: llm.model };
  } finally { clearTimeout(timer); }
}
