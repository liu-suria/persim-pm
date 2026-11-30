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


interface ModelIdentity { model: string; integrationId?: string }

function rejected(model: string, usageError: string, error: string, details: {
  finishReason?: string | null; outputLength?: number; parseCategory?: string
} = {}) {
  return { usageError, result: { ok: false as const, model, status: 502, error, ...details } };
}

export function decodeJsonAnswer(json: LlmCompletionResponse, model: ModelIdentity, prompt: string, requireStop = false) {
  const finishReason = json.choices?.[0]?.finish_reason ?? null;
  if (finishReason === 'length') {
    return rejected(model.model, 'finish_reason=length',
      '内置 AI 返回内容过长被截断（finish_reason=length），请精简补充内容或切换更大输出模型后重试', {finishReason});
  }
  if (finishReason !== 'stop' && (finishReason !== null || requireStop)) {
    return rejected(model.model, `finish_reason=${finishReason ?? 'null'}`,
      `内置 AI 未完整结束答复（finish_reason=${finishReason ?? '未返回'}），请重试`, {finishReason});
  }
  const extracted = extractJsonObjectFromLlmResponse(json, prompt);
  if (!extracted.hadAnyOutput) return rejected(model.model, 'empty_output', '内置 AI 返回内容为空，请检查模型配置后重试');
  if (!extracted.parsed) {
    const reason = extracted.finishReason ? `（finish_reason=${extracted.finishReason}）` : '';
    return rejected(model.model, 'invalid_json_output', `内置 AI 返回格式不是有效的 JSON${reason}，请重试`,
      {finishReason: extracted.finishReason, outputLength: extracted.rawContent.length, parseCategory: 'invalid_json'});
  }
  return { result: { ok: true as const, parsed: extracted.parsed, finishReason: extracted.finishReason, model: model.model, integrationId: model.integrationId } };
}

export function decodeTextAnswer(json: LlmCompletionResponse, model: ModelIdentity, prompt: unknown, frozen: boolean, requireStop = false) {
  const finishReason = json.choices?.[0]?.finish_reason ?? null;
  if (finishReason === 'length') {
    return rejected(model.model, 'finish_reason=length',
      '内置 AI 输出达到长度上限被截断（finish_reason=length），为避免覆盖为残缺正文已拦截，请分段润色或切换更大输出模型');
  }
  if (finishReason !== 'stop' && (finishReason !== null || requireStop)) {
    return rejected(model.model, `finish_reason=${finishReason ?? 'null'}`,
      `内置 AI 未完整结束答复（finish_reason=${finishReason ?? '未返回'}），请缩短单次处理的内容后重试`);
  }
  const raw = stripOrphanThinkPrefix(extractLlmMessageContent(json), promptTextOf(prompt));
  if (/^\s*<\/?(?:thinking|analysis|reasoning)(?=[\s>])/i.test(stripThinkTags(raw))) {
    return rejected(model.model, 'thinking_tag_leak', '内置 AI 答复含思考过程标记，请重试');
  }
  const text = frozen ? stripThinkTags(raw) : stripOuterMarkdownFence(raw);
  if (!text) return rejected(model.model, 'empty_output', '内置 AI 返回内容为空，请检查模型配置后重试');
  return {result: {ok: true as const, text, finishReason, model: model.model,
    reportedModel: typeof json.model === 'string' ? json.model.trim() || undefined : undefined, integrationId: model.integrationId}};
}
