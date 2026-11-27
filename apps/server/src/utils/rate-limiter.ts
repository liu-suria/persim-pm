import type { FastifyInstance, FastifyRequest } from 'fastify';

export interface RateLimitRule {
  id: string;
  methods: Set<string>;
  pattern: RegExp;
  limit: number;
  windowMs: number;
}

export const DEFAULT_RATE_LIMIT_RULES: RateLimitRule[] = [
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
    pattern: /^\/api\/.*(?:polish-|humanize-|extract-candidates|manuals\/generate)/,
    limit: 30,
    windowMs: 60_000,
  },
  {
    id: 'skills-batch',
    methods: new Set(['POST']),
    pattern: /^\/api\/skills\/(?:batch-install-remote|scan-repo|import-repo-batch|import-zip)$/,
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
];

const MAX_BUCKETS = 5000;

export function createSlidingWindowLimiter(rules: RateLimitRule[] = DEFAULT_RATE_LIMIT_RULES) {
  const buckets = new Map<string, number[]>();

  function pruneExpired(now: number) {
    if (buckets.size <= MAX_BUCKETS) return;
    for (const [k, hits] of buckets.entries()) {
      const fresh = hits.filter((ts) => now - ts < 120_000);
      if (fresh.length === 0) buckets.delete(k);
      else buckets.set(k, fresh);
      if (buckets.size <= MAX_BUCKETS * 0.8) break;
    }
  }

  function check(method: string, path: string, clientKey: string, now = Date.now()): {
    allowed: boolean;
    retryAfterSec?: number;
    ruleId?: string;
  } {
    const matched = rules.find((r) => r.methods.has(method.toUpperCase()) && r.pattern.test(path));
    if (!matched) return { allowed: true };

    pruneExpired(now);
    const key = `${matched.id}:${clientKey}`;
    const existing = buckets.get(key) ?? [];
    const recent = existing.filter((ts) => now - ts < matched.windowMs);

    if (recent.length >= matched.limit) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + matched.windowMs - now) / 1000));
      buckets.set(key, recent);
      return { allowed: false, retryAfterSec, ruleId: matched.id };
    }

    recent.push(now);
    buckets.set(key, recent);
    return { allowed: true, ruleId: matched.id };
  }

  return { check, clear: () => buckets.clear() };
}

export function registerRateLimiting(app: FastifyInstance, rules?: RateLimitRule[]): void {
  const limiter = createSlidingWindowLimiter(rules);

  app.addHook('preHandler', async (request: FastifyRequest, reply) => {
    if (process.env.PERSIM_DISABLE_RATE_LIMIT === '1') return;
    const path = request.url.split('?')[0] ?? request.url;
    const actorKey = request.workbenchUser?.id ? `u:${request.workbenchUser.id}` : `ip:${request.ip || 'unknown'}`;
    const res = limiter.check(request.method, path, actorKey);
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
