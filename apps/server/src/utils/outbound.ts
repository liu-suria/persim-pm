import { getRawSystemSetting } from './system-settings.js';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net, { BlockList, isIP } from 'node:net';
import tls from 'node:tls';
import type { DatabaseSync } from 'node:sqlite';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { safeDecryptSecretValue } from './secret-box.js';
import { envSetting } from '../config/env.js';

const reserved = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) reserved.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  reserved.addSubnet(ip, bits, 'ipv6');

const SUPPORTED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks5:']);

export interface DestinationPolicy {
  addresses?: string[];
  model?: boolean;
  httpsOnly?: boolean;
  /** Optional admin-configured HTTP/HTTPS/SOCKS5 proxy URL. */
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
    throw new Error('代理地址格式无效，请使用 http://、https:// 或 socks5://host:port');
  }
  if (!SUPPORTED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    throw new Error('仅支持 http://、https:// 或 socks5:// 协议的代理地址');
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
  const rawStored = (getRawSystemSetting(db, 'proxyUrl') ?? '').trim();
  const proxyUrl = safeDecryptSecretValue(rawStored).trim();
  const rawGithub = (getRawSystemSetting(db, 'proxyForGithub') ?? '').trim().toLowerCase();
  const proxyForGithub = rawGithub === 'true' || rawGithub === '1';
  return { proxyUrl, proxyForGithub };
}

function isReservedIp(ip: string): boolean {
  const family = isIP(ip);
  if (!family) return true;
  return family === 4 ? reserved.check(ip, 'ipv4') : !/^[23]/i.test(ip) || reserved.check(ip, 'ipv6');
}

/**
 * Plain-HTTP model origins an operator explicitly authorized, mapped to their pinned IP
 * (SURIA_V2_MODEL_TARGETS = {"http://host:port": "10.0.0.5"}). Throws on malformed JSON.
 */
export function modelTargetMap(): Record<string, unknown> | undefined {
  const raw = envSetting('modelTargets');
  return raw ? JSON.parse(raw) : undefined;
}

export async function outboundTarget(raw: string, policy: DestinationPolicy = {}) {
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || (policy.httpsOnly && url.protocol !== 'https:') || url.username || url.password)
    throw new Error('无效出站地址或协议');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let modelAddress: string | undefined;
  const targets = policy.model ? modelTargetMap() : undefined;
  if (targets) {
    if (Object.hasOwn(targets, url.origin)) {
      const value = targets[url.origin];
      if (typeof value !== 'string' || !isIP(value) || (isIP(host) && value !== host)) throw new Error('无效的模型地址映射');
      modelAddress = value;
    }
  }
  if (policy.model && !modelAddress && url.protocol !== 'https:') {
    throw new Error('AI 模型出站请求必须使用 HTTPS 协议（本地 HTTP 服务请通过 SURIA_V2_MODEL_TARGETS 显式授权）');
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

function encodeIpv4Bytes(ip: string): Buffer {
  return Buffer.from(ip.split('.').map((n) => Number(n)));
}

function encodeIpv6Bytes(ip: string): Buffer {
  const parts = ip.split('::');
  const left = parts[0] ? parts[0].split(':').filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  const full = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  const buf = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    buf.writeUInt16BE(parseInt(full[i] || '0', 16), i * 2);
  }
  return buf;
}

const MAX_SOCKS5_HANDSHAKE_BYTES = 1024;

class SocketByteReader {
  private buf: Buffer = Buffer.alloc(0);
  private totalRead = 0;
  private pending: {
    count: number;
    resolve: (b: Buffer) => void;
    reject: (e: Error) => void;
  } | null = null;
  private closedError: Error | null = null;
  private onData: (chunk: Buffer) => void;
  private onError: (err: Error) => void;
  private onClose: () => void;

  constructor(private socket: net.Socket) {
    this.onData = (chunk: Buffer) => {
      this.totalRead += chunk.length;
      if (this.totalRead > MAX_SOCKS5_HANDSHAKE_BYTES) {
        const err = new Error('SOCKS5 握手响应超出安全字节上限');
        this.closedError = err;
        this.socket.destroy(err);
        this.failPending(err);
        return;
      }
      this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
      this.flush();
    };
    this.onError = (err: Error) => {
      this.closedError = err;
      this.failPending(err);
    };
    this.onClose = () => {
      const err = new Error('SOCKS5 代理连接意外关闭');
      this.closedError = err;
      this.failPending(err);
    };
    this.socket.on('data', this.onData);
    this.socket.once('error', this.onError);
    this.socket.once('close', this.onClose);
  }

  private flush() {
    if (this.pending && this.buf.length >= this.pending.count) {
      const { count, resolve } = this.pending;
      this.pending = null;
      const out = this.buf.subarray(0, count);
      this.buf = this.buf.subarray(count);
      resolve(out);
    }
  }

  private failPending(err: Error) {
    if (this.pending) {
      const { reject } = this.pending;
      this.pending = null;
      reject(err);
    }
  }

  readExact(count: number, signal: AbortSignal): Promise<Buffer> {
    if (this.buf.length >= count) {
      const out = this.buf.subarray(0, count);
      this.buf = this.buf.subarray(count);
      return Promise.resolve(out);
    }
    if (this.closedError) return Promise.reject(this.closedError);
    if (signal.aborted) return Promise.reject(new Error('SOCKS5 代理连接已取消或超时'));

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending = null;
        this.socket.destroy();
        reject(new Error('SOCKS5 代理连接已取消或超时'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pending = {
        count,
        resolve: (b) => {
          signal.removeEventListener('abort', onAbort);
          resolve(b);
        },
        reject: (e) => {
          signal.removeEventListener('abort', onAbort);
          reject(e);
        },
      };
    });
  }

  detach() {
    this.socket.removeListener('data', this.onData);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('close', this.onClose);
    if (this.buf.length > 0) {
      const leftover = this.buf;
      this.buf = Buffer.alloc(0);
      this.socket.pause();
      this.socket.unshift(leftover);
    }
  }
}

async function openSocks5Socket(
  proxy: URL,
  validatedAddress: string,
  targetPort: number,
  signal: AbortSignal
): Promise<net.Socket> {
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, '');
  const proxyPort = proxy.port ? Number(proxy.port) : 1080;
  const socket = net.connect({ host: proxyHost, port: proxyPort });
  let reader: SocketByteReader | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        socket.destroy();
        reject(new Error('SOCKS5 代理连接超时或已取消'));
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      socket.once('connect', () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
      socket.once('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
    });

    reader = new SocketByteReader(socket);

    const hasAuth = Boolean(proxy.username || proxy.password);
    socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
    const methodReply = await reader.readExact(2, signal);
    if (methodReply[0] !== 0x05) throw new Error('无效的 SOCKS5 协议响应');
    const chosenMethod = methodReply[1];
    if (chosenMethod === 0xff) throw new Error('SOCKS5 代理拒绝了认证方式');

    if (chosenMethod === 0x02) {
      const userBuf = Buffer.from(decodeURIComponent(proxy.username), 'utf8');
      const passBuf = Buffer.from(decodeURIComponent(proxy.password), 'utf8');
      if (userBuf.length > 255 || passBuf.length > 255) {
        throw new Error('SOCKS5 用户名或密码超过 255 字节上限');
      }
      socket.write(Buffer.concat([Buffer.from([0x01, userBuf.length]), userBuf, Buffer.from([passBuf.length]), passBuf]));
      const authReply = await reader.readExact(2, signal);
      if (authReply[1] !== 0x00) throw new Error('SOCKS5 代理用户名或密码认证失败');
    } else if (chosenMethod !== 0x00) {
      throw new Error(`不支持的 SOCKS5 认证方式(${chosenMethod})`);
    }

    const family = isIP(validatedAddress);
    const addrPayload =
      family === 4
        ? Buffer.concat([Buffer.from([0x01]), encodeIpv4Bytes(validatedAddress)])
        : Buffer.concat([Buffer.from([0x04]), encodeIpv6Bytes(validatedAddress)]);
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPayload, portBuf]));

    const head = await reader.readExact(4, signal);
    if (head[0] !== 0x05 || head[1] !== 0x00) {
      throw new Error(`SOCKS5 建立隧道失败（错误码 0x${(head[1] ?? 0).toString(16)}）`);
    }
    const atyp = head[3];
    if (atyp === 0x01) {
      await reader.readExact(6, signal);
    } else if (atyp === 0x04) {
      await reader.readExact(18, signal);
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1, signal);
      await reader.readExact((lenBuf[0] ?? 0) + 2, signal);
    } else {
      throw new Error('SOCKS5 响应地址类型无效');
    }
    reader.detach();
    return socket;
  } catch (err) {
    reader?.detach();
    if (!socket.destroyed) socket.destroy();
    throw err;
  }
}

async function upgradeSocketToTls(
  rawSocket: net.Socket,
  targetHost: string,
  signal: AbortSignal
): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const tlsSocket = tls.connect({
      socket: rawSocket,
      host: targetHost,
      servername: isIP(targetHost) ? undefined : targetHost,
      rejectUnauthorized: true,
    });
    const onAbort = () => {
      if (settled) return;
      settled = true;
      tlsSocket.destroy();
      reject(new Error('代理 TLS 握手已取消或超时'));
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    tlsSocket.once('secureConnect', () => {
      signal.removeEventListener('abort', onAbort);
      if (settled || signal.aborted) {
        tlsSocket.destroy();
        if (!settled) {
          settled = true;
          reject(new Error('代理 TLS 握手已取消或超时'));
        }
        return;
      }
      settled = true;
      resolve(tlsSocket);
    });
    tlsSocket.once('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      tlsSocket.destroy();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

async function openConnectTunnel(
  proxy: URL,
  connectAddress: string,
  targetHost: string,
  targetPort: number,
  signal: AbortSignal
): Promise<tls.TLSSocket> {
  const authority = connectAddress.includes(':') ? `[${connectAddress}]:${targetPort}` : `${connectAddress}:${targetPort}`;
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, '');
  const proxyPort = proxy.port ? Number(proxy.port) : proxy.protocol === 'https:' ? 443 : 80;
  const headers: Record<string, string> = { Host: authority };
  const auth = proxyAuthHeader(proxy);
  if (auth) headers['Proxy-Authorization'] = auth;

  const rawSocket = await new Promise<net.Socket>((resolve, reject) => {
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
      if (settled) {
        socket.destroy();
        return;
      }
      settled = true;
      resolve(socket);
    });
    connectReq.on('response', (res) => {
      res.resume();
      fail(new Error(`代理拒绝建立隧道（HTTP ${res.statusCode ?? 0}）`));
    });
    connectReq.on('error', fail);
    connectReq.end();
  });

  return upgradeSocketToTls(rawSocket, targetHost, signal);
}

async function sendHttpOverTunnelSocket(
  tunnelSocket: net.Socket | tls.TLSSocket,
  url: URL,
  headers: Headers,
  init: RequestInit,
  signal: AbortSignal,
  maxBytes: number
): Promise<Response> {
  const targetHost = url.hostname.replace(/^\[|\]$/g, '');
  const targetPort = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;

  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
      if (!tunnelSocket.destroyed) tunnelSocket.destroy();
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

    const tunnelAgent = new http.Agent({ keepAlive: false });
    tunnelAgent.createConnection = () => tunnelSocket;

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
  const headers = new Headers(init.headers);
  headers.set('Host', url.host);

  const targetHost = url.hostname.replace(/^\[|\]$/g, '');
  const targetPort = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;

  if (proxy.protocol === 'socks5:' || proxy.protocol === 'socks5h:') {
    const rawSocket = await openSocks5Socket(proxy, validatedAddress, targetPort, signal);
    const tunnelSocket =
      url.protocol === 'https:' ? await upgradeSocketToTls(rawSocket, targetHost, signal) : rawSocket;
    return sendHttpOverTunnelSocket(tunnelSocket, url, headers, init, signal, maxBytes);
  }

  if (url.protocol === 'https:') {
    const tlsSocket = await openConnectTunnel(proxy, validatedAddress, targetHost, targetPort, signal);
    return sendHttpOverTunnelSocket(tlsSocket, url, headers, init, signal, maxBytes);
  }

  // Plain HTTP target via HTTP/HTTPS proxy — bind request URL host to validatedAddress while preserving Host header
  const proxyHost = proxy.hostname.replace(/^\[|\]$/g, '');
  const proxyPort = proxy.port ? Number(proxy.port) : proxy.protocol === 'https:' ? 443 : 80;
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

  const { url, address } = await outboundTarget(raw, policy);

  const proxyUrl = policy.proxyUrl?.trim();
  if (proxyUrl) {
    return requestViaProxy(url, address, proxyUrl, init, signal, maxBytes);
  }

  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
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
