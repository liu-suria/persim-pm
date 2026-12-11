import type { FastifyInstance, FastifyRequest } from 'fastify';
import { routedPath } from '../modules/isolation/route-policy.js';
import { envSwitch } from '../config/env.js';

export interface RateLimitRule {
  id: string;
  methods: Set<string>;
  pattern: RegExp;
  limit: number;
  windowMs: number;
}

const DEFAULT_RATE_LIMIT_RULES: RateLimitRule[] = [
  {
    id: 'guest-verify',
    methods: new Set(['POST']),
    pattern: /^\/guest\/[^/]+\/verify$/,
    limit: 20,
    windowMs: 60_000,
  },
  {
    id: 'ai-generation',
    methods: new Set(['POST']),
    pattern: /^\/api\/.*(?:\/polish(?:-[a-z-]+)?$|\/humanize-[a-z-]+$|\/extract-candidates$|\/manuals\/generate$)/,
    limit: 30,
    windowMs: 60_000,
  },
  {
    id: 'skills-batch',
    methods: new Set(['POST']),
    pattern: /^\/api\/skills\/(?:scan-repo|import-repo-batch|import-zip)$/,
    limit: 15,
    windowMs: 60_000,
  },
  {
    id: 'system-network-ops',
    methods: new Set(['POST']),
    pattern: /^\/api\/system\/(?:proxy-test|offsite-backup\/(?:test|run)|database-restore)$/,
    limit: 15,
    windowMs: 60_000,
  },
  {
    id: 'auth-2fa-enable',
    methods: new Set(['POST']),
    pattern: /^\/api\/auth\/2fa\/enable$/,
    limit: 10,
    windowMs: 60_000,
  },
  {
    id: 'ops-endpoints',
    methods: new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    pattern: /^\/api\/ops\//,
    limit: 30,
    windowMs: 60_000,
  },
];

const MAX_BUCKETS = 5000;

export function createSlidingWindowLimiter(rules: RateLimitRule[] = DEFAULT_RATE_LIMIT_RULES) {
  const buckets = new Map<string, number[]>();

  function evictIfFull(now: number) {
    if (buckets.size < MAX_BUCKETS) return;
    // Bounded O(1)-amortized eviction: check oldest entries first, then hard-cap
    let inspected = 0;
    for (const [k, hits] of buckets.entries()) {
      inspected++;
      const fresh = hits.filter((ts) => now - ts < 120_000);
      if (fresh.length === 0 || buckets.size >= MAX_BUCKETS) {
        buckets.delete(k);
      }
      if (buckets.size < MAX_BUCKETS && inspected >= 32) break;
      if (inspected >= 128) break;
    }
    while (buckets.size >= MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  function check(method: string, routePath: string, clientKey: string, now = Date.now()): {
    allowed: boolean;
    retryAfterSec?: number;
    ruleId?: string;
  } {
    const matched = rules.find((r) => r.methods.has(method.toUpperCase()) && r.pattern.test(routePath));
    if (!matched) return { allowed: true };

    const key = `${matched.id}:${clientKey}`;
    const existing = buckets.get(key);
    if (!existing) {
      evictIfFull(now);
    }
    const recent = (existing ?? []).filter((ts) => now - ts < matched.windowMs);

    if (recent.length >= matched.limit) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + matched.windowMs - now) / 1000));
      buckets.set(key, recent);
      return { allowed: false, retryAfterSec, ruleId: matched.id };
    }

    recent.push(now);
    // Refresh insertion order for FIFO/LRU-like eviction
    buckets.delete(key);
    buckets.set(key, recent);
    return { allowed: true, ruleId: matched.id };
  }

  return { check, clear: () => buckets.clear() };
}

export function registerRateLimiting(app: FastifyInstance, rules?: RateLimitRule[]): void {
  const limiter = createSlidingWindowLimiter(rules);

  app.addHook('preHandler', async (request: FastifyRequest, reply) => {
    if (envSwitch('disableRateLimit')) return;
    const canonicalPath = routedPath(request);
    if (!canonicalPath) return;
    const actorKey = request.workbenchUser?.id ? `u:${request.workbenchUser.id}` : `ip:${request.ip || 'unknown'}`;
    const res = limiter.check(request.method, canonicalPath, actorKey);
    if (!res.allowed) {
      reply.header('Retry-After', String(res.retryAfterSec ?? 60));
      return reply.code(429).send({
        error: `请求过于频繁，请在 ${res.retryAfterSec ?? 60} 秒后重试`,
        code: 'RATE_LIMITED',
        retryAfterSec: res.retryAfterSec ?? 60,
      });
    }
  });
}
