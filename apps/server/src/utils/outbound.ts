import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { BlockList, isIP } from 'node:net';

const reserved = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8], ['169.254.0.0',16],
  ['172.16.0.0',12], ['192.0.0.0',24], ['192.0.2.0',24], ['192.88.99.0',24], ['192.168.0.0',16],
  ['198.18.0.0',15], ['198.51.100.0',24], ['203.0.113.0',24], ['224.0.0.0',4], ['240.0.0.0',4]
] as const) reserved.addSubnet(ip, bits, 'ipv4');
for (const [ip,bits] of [['2001::',23], ['2001:db8::',32], ['2002::',16], ['3fff::',20]] as const)
  reserved.addSubnet(ip,bits,'ipv6');

interface DestinationPolicy {
  addresses?: string[];
  model?: boolean;
  httpsOnly?: boolean;
}

export async function outboundTarget(raw: string, policy: DestinationPolicy = {}) {
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || (policy.httpsOnly && url.protocol !== 'https:') || url.username || url.password)
    throw new Error('无效出站地址或协议');
  const host = url.hostname.replace(/^\[|\]$/g,'');
  // Operations may pin a private model origin to a specific IP. No other caller reads this setting.
  let modelAddress: string | undefined;
  if (policy.model && process.env.SURIA_V2_MODEL_TARGETS) {
    const targets = JSON.parse(process.env.SURIA_V2_MODEL_TARGETS);
    if (Object.hasOwn(targets,url.origin)) {
      const value = targets[url.origin];
      if (typeof value !== 'string' || !isIP(value) || (isIP(host) && value !== host)) throw new Error('无效的模型地址映射');
      modelAddress = value;
    }
  }
  const addresses = modelAddress ? [modelAddress] : isIP(host) ? [host] :
    policy.addresses ?? (await lookup(host,{all:true})).map(r => r.address);
  if (!addresses.length || addresses.some(ip => {
    const family = isIP(ip);
    if (!family) return true;
    if (ip === modelAddress) return false;
    return family === 4 ? reserved.check(ip,'ipv4') : !/^[23]/i.test(ip) || reserved.check(ip,'ipv6');
  })) throw new Error('禁止连接内网、回环或保留地址');
  return { url, address: addresses[0] };
}

async function request(raw: string, init: RequestInit = {}, policy: DestinationPolicy = {}): Promise<Response> {
  const { url, address } = await outboundTarget(raw, policy);
  const signal = init.signal ?? AbortSignal.timeout(30_000);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    // The URL supplies Host, SNI and certificate identity. The socket only receives this validated IP.
    const hostname = url.hostname.replace(/^\[|\]$/g,'');
    const headers = new Headers(init.headers);
    headers.set('Host', url.host);
    const options: https.RequestOptions = {
      method: init.method,
      headers: Object.fromEntries(headers),
      agent: false,
      family: isIP(address),
      servername: isIP(hostname) ? undefined : hostname,
      lookup: (_host, _opts, done) => done(null, address, isIP(address)),
      signal
    };
    const req = client.request(url, options, res => {
      async function readResponse() {
        const status = res.statusCode ?? 500;
        if ([301, 302, 303, 307, 308].includes(status)) throw new Error('出站请求不允许重定向');
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value !== undefined) responseHeaders.set(key, String(value));
        }
        const noBody = init.method === 'HEAD' || [204, 205, 304].includes(status);
        const encoding = noBody ? '' : res.headers['content-encoding'];
        const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() :
          encoding === 'deflate' ? createInflate() : undefined;
        if (decoder) res.on('error', err => decoder.destroy(err));
        const stream = decoder ? res.pipe(decoder) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > 16 * 1024 * 1024) throw new Error('出站响应超过大小限制');
          chunks.push(chunk);
        }
        return new Response(noBody ? null : Buffer.concat(chunks), {
          status, statusText: res.statusMessage, headers: responseHeaders
        });
      }
      readResponse().then(resolve, error => { res.destroy(); reject(error); });
    });
    req.on('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('出站请求不支持协议升级'));
    });
    req.on('error',reject);
    req.end(init.body ?? undefined);
  });
}

export const outbound = { fetch: request };
