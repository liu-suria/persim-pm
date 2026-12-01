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
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  // A sign-in proxy or captive portal answers with an HTML page and status 200; that is not the
  // API's answer, so the caller must not treat it as success (for example clearing a draft).
  if (res.ok && /\btext\/html\b/i.test(res.headers.get('content-type') ?? '')) {
    throw new ApiError('请求被登录页或代理拦截，未到达服务器，请刷新页面后重试', res.status);
  }
  if (!res.ok) {
    const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined;
    const rawError = obj && typeof obj.error === 'string' ? obj.error.trim() : '';
    const rawMessage = obj && typeof obj.message === 'string' ? obj.message.trim() : '';
    const isGenericHttpError = /^(Bad Request|Unauthorized|Forbidden|Not Found|Conflict|Internal Server Error)$/i.test(rawError);
    let msg = (isGenericHttpError && rawMessage) ? rawMessage : (rawError || rawMessage || `请求失败 (${res.status})`);
    if (res.status >= 500) {
      const reqId =
        (obj && typeof obj.requestId === 'string' && obj.requestId.trim()) ||
        res.headers.get('x-request-id')?.trim() ||
        '';
      if (reqId && !msg.includes(reqId)) {
        msg = `${msg}（Request ID: ${reqId}）`;
      }
    }
    throw new ApiError(msg, res.status, obj);
  }
  return data as T;
}
