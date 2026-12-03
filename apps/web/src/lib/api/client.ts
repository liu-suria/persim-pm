import { ApiError } from '../api-types';

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null;
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  let isJson = true;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
      isJson = false;
    }
  }
  // A sign-in proxy or captive portal can answer with a page and status 200. Only a JSON body
  // (or an empty one) is the API's answer; anything else must not be treated as success, for
  // example by clearing a draft that was never saved.
  if (res.ok && !isJson) {
    throw new ApiError('请求被登录页或代理拦截，未到达服务器，请刷新页面后重试', res.status);
  }
  if (!res.ok) {
    const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined;
    throw new ApiError(apiErrorMessage(res.status, data, res.headers), res.status, obj);
  }
  return data as T;
}

/**
 * A file the API serves (an export, a backup, a delivery pack): the response once it succeeded, for
 * the caller to read as text or a blob with its headers. A refusal throws the same ApiError, with the
 * same message, as requestJson.
 */
export async function requestFile(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const obj = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
    throw new ApiError(apiErrorMessage(res.status, body, res.headers), res.status, obj);
  }
  return res;
}

/**
 * The text to show for a refused API call. Routes answer `{ error: '中文说明' }`; the shared error handler
 * and Fastify itself answer `{ statusCode, error: 'Precondition Required', message: '中文说明' }`, where
 * `error` is only the status name, so the sentence in `message` wins. Server errors carry the request id.
 */
export function apiErrorMessage(status: number, body: unknown, headers?: Headers): string {
  const obj = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
  const rawError = obj && typeof obj.error === 'string' ? obj.error.trim() : '';
  const rawMessage = obj && typeof obj.message === 'string' ? obj.message.trim() : '';
  // Only the shared handler's shape (numeric `statusCode`, `error` a status name such as "Conflict" or
  // "I'm a Teapot") gives way to `message`; a sentence a route put in `error` always stays.
  const statusNameOnly = typeof obj?.statusCode === 'number' && /^[A-Za-z][A-Za-z' -]*$/.test(rawError);
  let msg = (statusNameOnly && rawMessage) ? rawMessage : (rawError || rawMessage || `请求失败 (${status})`);
  if (status >= 500) {
    const reqId = (obj && typeof obj.requestId === 'string' && obj.requestId.trim()) || headers?.get('x-request-id')?.trim() || '';
    if (reqId && !msg.includes(reqId)) msg = `${msg}（Request ID: ${reqId}）`;
  }
  return msg;
}
