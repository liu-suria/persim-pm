import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import type { DatabaseSync } from 'node:sqlite';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { BlockList, isIP } from 'node:net';

const reserved = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) reserved.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  reserved.addSubnet(ip, bits, 'ipv6');

export interface DestinationPolicy {
  addresses?: string[];
  model?: boolean;
  httpsOnly?: boolean;
  /** Optional admin-configured HTTP/HTTPS proxy URL (e.g. http://host:port or http://user:pass@host:port). */
  proxyUrl?: string | null;
  /** Optional max response bytes (defaults to 16 MiB). */
  maxResponseBytes?: number;
}

export function validateProxyUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/[\r\n\0\s]/.test(trimmed)) {
    throw new Error('代理地址不能包含空白或控制字符');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('代理地址格式无效，请使用 http://host:port 或 https://host:port');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议的代理地址');
  }
  if (!parsed.hostname) {
    throw new Error('代理地址缺少主机名');
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    throw new Error('代理地址不应包含路径、查询参数或片段');
  }
  return parsed.toString().replace(/\/$/, '');
}

/**
 * Mask ALL userinfo (both username and password) so username-only tokens are never leaked.
 */
export function maskProxyUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      parsed.username = '****';
      parsed.password = parsed.password ? '****' : '';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return trimmed;
  }
}

/**
 * Strip all credentials completely for safe audit logging (never retains username or password).
 */
export function sanitizeProxyUrlForAudit(raw: string): { origin: string; hasAuth: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { origin: '', hasAuth: false };
  try {
    const parsed = new URL(trimmed);
    const hasAuth = Boolean(parsed.username || parsed.password);
    parsed.username = '';
    parsed.password = '';
    return { origin: parsed.toString().replace(/\/$/, ''), hasAuth };
  } catch {
    return { origin: '', hasAuth: false };
  }
}

export function readSystemProxyConfig(db: DatabaseSync): { proxyUrl: string; proxyForGithub: boolean } {
  const rows = db
    .prepare("SELECT key, value FROM system_settings WHERE key IN ('proxyUrl', 'proxyForGithub')")
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const proxyUrl = (map.get('proxyUrl') ?? '').trim();
  const rawGithub = (map.get('proxyForGithub') ?? '').trim().toLowerCase();
  const proxyForGithub = rawGithub === 'true' || rawGithub === '1';
  return { proxyUrl, proxyForGithub };
}

function isReservedIp(ip: string): boolean {
  const family = isIP(ip);
  if (!family) return true;
  return family === 4 ? reserved.check(ip, 'ipv4') : !/^[23]/i.test(ip) || reserved.check(ip, 'ipv6');
}

export async function outboundTarget(raw: string, policy: DestinationPolicy = {}) {
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || (policy.httpsOnly && url.protocol !== 'https:') || url.username || url.password)
    throw new Error('无效出站地址或协议');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Operations may pin a private model origin to a specific IP. No other caller reads this setting.
  let modelAddress: string | undefined;
  if (policy.model && process.env.SURIA_V2_MODEL_TARGETS) {
    const targets = JSON.parse(process.env.SURIA_V2_MODEL_TARGETS);
    if (Object.hasOwn(targets, url.origin)) {
      const value = targets[url.origin];
      if (typeof value !== 'string' || !isIP(value) || (isIP(host) && value !== host)) throw new Error('无效的模型地址映射');
      modelAddress = value;
    }
  }
  const addresses = modelAddress
    ? [modelAddress]
    : isIP(host)
      ? [host]
      : policy.addresses ?? (await lookup(host, { all: true })).map((r) => r.address);
  if (
    !addresses.length ||
    addresses.some((ip) => {
      if (ip === modelAddress) return false;
      return isReservedIp(ip);
    })
  ) {
    throw new Error('禁止连接内网、回环或保留地址');
  }
  return { url, address: addresses[0]! };
}

function proxyAuthHeader(proxy: URL): string | undefined {
  if (!proxy.username && !proxy.password) return undefined;
  const user = decodeURIComponent(proxy.username);
  const pass = decodeURIComponent(proxy.password);
  return `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
}

async function readIncomingResponse(
  res: http.IncomingMessage,
  method: string | undefined,
  maxBytes: number
): Promise<Response> {
  const status = res.statusCode ?? 500;
  if ([301, 302, 303, 307, 308].includes(status)) throw new Error('出站请求不允许重定向');
  const responseHeaders = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  const noBody = method === 'HEAD' || [204, 205, 304].includes(status);
  const encoding = noBody ? '' : res.headers['content-encoding'];
  const decoder =
    encoding === 'gzip'
      ? createGunzip()
      : encoding === 'br'
        ? createBrotliDecompress()
        : encoding === 'deflate'
          ? createInflate()
          : undefined;
  if (decoder) res.on('error', (err) => decoder.destroy(err));
  const stream = decoder ? res.pipe(decoder) : res;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('出站响应超过大小限制');
    chunks.push(chunk);
  }
  return new Response(noBody ? null : Buffer.concat(chunks), {
    status,
    statusText: res.statusMessage,
    headers: responseHeaders,
  });
}

async function openConnectTunnel(
  proxy: URL,
  connectAddress: string,
  targetHost: string,
  targetPort: number,
  signal: AbortSignal
): Promise<tls.TLSSocket> {
  // Bind CONNECT authority to the validated/pinned destination IP so the proxy cannot resolve a private IP
  const authority = connectAddress.includes(':') ? `[${connectAddress}]:${targetPort}` : `${connectAddress}:${targetPort}`;
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, '');
  const proxyPort = proxy.port ? Number(proxy.port) : proxy.protocol === 'https:' ? 443 : 80;
  const headers: Record<string, string> = { Host: authority };
  const auth = proxyAuthHeader(proxy);
  if (auth) headers['Proxy-Authorization'] = auth;

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const connectReq =
      proxy.protocol === 'https:'
        ? https.request({
            host: proxyHost,
            port: proxyPort,
            servername: isIP(proxyHost) ? undefined : proxyHost,
            method: 'CONNECT',
            path: authority,
            headers,
            agent: false,
            signal,
          })
        : http.request({
            host: proxyHost,
            port: proxyPort,
            method: 'CONNECT',
            path: authority,
            headers,
            agent: false,
            signal,
          });

    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        fail(new Error(`代理隧道建立失败（HTTP ${res.statusCode ?? 0}）`));
        return;
      }
      // Verify inner TLS against the original targetHost (with host set for IP-literal certs, omitting IP SNI)
      const tlsSocket = tls.connect({
        socket,
        host: targetHost,
        servername: isIP(targetHost) ? undefined : targetHost,
        rejectUnauthorized: true,
      });
      const onAbort = () => {
        tlsSocket.destroy(new Error('代理请求已取消或超时'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      tlsSocket.once('secureConnect', () => {
        signal.removeEventListener('abort', onAbort);
        if (settled || signal.aborted) {
          tlsSocket.destroy();
          fail(new Error('代理请求已取消或超时'));
          return;
        }
        settled = true;
        resolve(tlsSocket);
      });
      tlsSocket.once('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        tlsSocket.destroy();
        fail(err);
      });
    });

    connectReq.on('response', (res) => {
      res.resume();
      fail(new Error(`代理拒绝建立隧道（HTTP ${res.statusCode ?? 0}）`));
    });
    connectReq.on('error', fail);
    connectReq.end();
  });
}

async function requestViaProxy(
  url: URL,
  validatedAddress: string,
  proxyRaw: string,
  init: RequestInit,
  signal: AbortSignal,
  maxBytes: number
): Promise<Response> {
  const validProxy = validateProxyUrl(proxyRaw);
  const proxy = new URL(validProxy);
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, '');
  const proxyPort = proxy.port ? Number(proxy.port) : proxy.protocol === 'https:' ? 443 : 80;
  const headers = new Headers(init.headers);
  headers.set('Host', url.host);

  if (url.protocol === 'https:') {
    const targetHost = url.hostname.replace(/^\[|\]$/g, '');
    const targetPort = url.port ? Number(url.port) : 443;
    const tlsSocket = await openConnectTunnel(proxy, validatedAddress, targetHost, targetPort, signal);

    return new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        if (!tlsSocket.destroyed) tlsSocket.destroy();
      };
      const onAbort = () => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error('代理请求已取消或超时'));
      };
      if (signal.aborted) {
        cleanup();
        reject(new Error('代理请求已取消或超时'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });

      // Use http.request with a dedicated one-shot Agent whose createConnection returns the established
      // TLS tunnel socket — works identically on Node 22 & Node 24 without opening a second direct socket.
      const tunnelAgent = new http.Agent({ keepAlive: false });
      tunnelAgent.createConnection = () => tlsSocket;

      const req = http.request(
        {
          host: targetHost,
          port: targetPort,
          method: init.method,
          path: `${url.pathname}${url.search}`,
          headers: Object.fromEntries(headers),
          agent: tunnelAgent,
          signal,
        },
        (res) => {
          readIncomingResponse(res, init.method, maxBytes).then(
            (response) => {
              finished = true;
              cleanup();
              resolve(response);
            },
            (err) => {
              finished = true;
              res.destroy();
              cleanup();
              reject(err);
            }
          );
        }
      );
      req.on('upgrade', (_response, socket) => {
        finished = true;
        socket.destroy();
        cleanup();
        reject(new Error('出站请求不支持协议升级'));
      });
      req.on('error', (err) => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(err);
      });
      req.end(init.body ?? undefined);
    });
  }

  // Plain HTTP target via HTTP/HTTPS proxy — bind request URL host to validatedAddress while preserving Host header
  const boundUrl = new URL(url.href);
  boundUrl.hostname = validatedAddress.includes(':') ? `[${validatedAddress}]` : validatedAddress;
  const auth = proxyAuthHeader(proxy);
  if (auth) headers.set('Proxy-Authorization', auth);

  return new Promise((resolve, reject) => {
    const req =
      proxy.protocol === 'https:'
        ? https.request(
            {
              host: proxyHost,
              port: proxyPort,
              servername: isIP(proxyHost) ? undefined : proxyHost,
              method: init.method,
              path: boundUrl.href,
              headers: Object.fromEntries(headers),
              agent: false,
              signal,
            },
            (res) => {
              readIncomingResponse(res, init.method, maxBytes).then(resolve, (err) => {
                res.destroy();
                reject(err);
              });
            }
          )
        : http.request(
            {
              host: proxyHost,
              port: proxyPort,
              method: init.method,
              path: boundUrl.href,
              headers: Object.fromEntries(headers),
              agent: false,
              signal,
            },
            (res) => {
              readIncomingResponse(res, init.method, maxBytes).then(resolve, (err) => {
                res.destroy();
                reject(err);
              });
            }
          );
    req.on('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('出站请求不支持协议升级'));
    });
    req.on('error', reject);
    req.end(init.body ?? undefined);
  });
}

async function request(raw: string, init: RequestInit = {}, policy: DestinationPolicy = {}): Promise<Response> {
  const signal = init.signal ?? AbortSignal.timeout(30_000);
  signal.throwIfAborted();
  const maxBytes = policy.maxResponseBytes ?? 16 * 1024 * 1024;

  // Always resolve & validate destination (enforces reserved IP blocklist & SURIA_V2_MODEL_TARGETS)
  const { url, address } = await outboundTarget(raw, policy);

  const proxyUrl = policy.proxyUrl?.trim();
  if (proxyUrl) {
    return requestViaProxy(url, address, proxyUrl, init, signal, maxBytes);
  }

  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    // The URL supplies Host, SNI and certificate identity. The socket only receives this validated IP.
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const headers = new Headers(init.headers);
    headers.set('Host', url.host);
    const options: https.RequestOptions = {
      method: init.method,
      headers: Object.fromEntries(headers),
      agent: false,
      family: isIP(address),
      servername: isIP(hostname) ? undefined : hostname,
      lookup: (_host, _opts, done) => done(null, address, isIP(address)),
      signal,
    };
    const req = client.request(url, options, (res) => {
      readIncomingResponse(res, init.method, maxBytes).then(resolve, (error) => {
        res.destroy();
        reject(error);
      });
    });
    req.on('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('出站请求不支持协议升级'));
    });
    req.on('error', reject);
    req.end(init.body ?? undefined);
  });
}

export const outbound = { fetch: request };
