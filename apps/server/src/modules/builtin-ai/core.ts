import { untrustedMaterial, untrustedPolicy } from '../../utils/untrusted-material.js';
import type { BuiltinLlmConfig } from './model-config.js';
import { executeCompletion, withModelFallback } from './completion-request.js';
import { decodeJsonAnswer, decodeTextAnswer } from './completion-response.js';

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
  return withModelFallback(llm, opts.timeoutMs, (model, timeoutMs, fallback) =>
    executeCompletion(model, timeoutMs, fallback, 'json', () => ({
      model: model.model,
      temperature: opts.temperature ?? model.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 8192,
      messages: [
        { role: 'system', content: [opts.systemPrompt, untrustedPolicy].join('\n') },
        { role: 'user', content: untrustedMaterial(opts.userPrompt) },
      ],
    }), json => decodeJsonAnswer(json, model, opts.userPrompt, opts.requireStop))
  );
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

export async function callBuiltinLlmText(
  llm: BuiltinLlmConfig,
  opts: TextCallOptions
): Promise<
  | { ok: true; text: string; finishReason: string | null; model: string; reportedModel?: string; integrationId?: string }
  | { ok: false; status: number; error: string; model?: string }
> {
  return withModelFallback(llm, opts.timeoutMs, (model, timeoutMs, fallback) =>
    executeCompletion(model, timeoutMs, fallback, 'text', () => {
      const system = 'frozen' in opts ? opts.frozen.system : [opts.systemPrompt, untrustedPolicy].join('\n');
      const user = 'frozen' in opts ? opts.frozen.user : typeof opts.userContent === 'string'
        ? untrustedMaterial(opts.userContent)
        : opts.userContent.map(part => part.type === 'text' ? { ...part, text: untrustedMaterial(part.text) } : part);
      return {
        model: model.model,
        temperature: opts.temperature ?? model.temperature ?? 0.35,
        max_tokens: opts.maxTokens ?? 4096,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      };
    }, json => decodeTextAnswer(json, model, 'frozen' in opts ? opts.frozen.user : opts.userContent, 'frozen' in opts, opts.rejectTruncated))
  );
}
