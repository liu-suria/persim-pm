import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso, sha256 } from '../../utils/ids.js';
import { isIP } from 'node:net';
import { canPairDevice } from './handlers/shared.js';
import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { rejectNonWorkbenchHost, workbenchOrigin } from '../isolation/host-guard.js';
import { buildWorkbenchMcpConnectorScript } from './connector-template.js';
import { errorText } from '@persim/shared';

const CODE_LIFETIME_MS = 300_000; // 5 minutes
const POLL_INTERVAL_SECONDS = 5;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_SHAPE = /^[A-HJ-NP-Z2-9]{8}$/;
const DEVICE_CODE_SHAPE = /^([A-HJ-NP-Z2-9]{8})\.([A-Za-z0-9_-]{43})$/;
export const DEVICE_KEY_SHAPE = /^spk_[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/;

const START_LIMIT_PER_WINDOW = 6;
const LOOKUP_LIMIT_PER_WINDOW = 8;

interface PairingRequestRow {
  pair_id: string;
  slot: number;
  user_code: string;
  proof_hash: string;
  ip_summary: string | null;
  client_name: string;
  expires_at: string;
  created_at: string;
}

interface PairingDecisionRow {
  pair_id: string;
  decision: 'approve' | 'deny';
  owner_id: string;
  decided_at: string;
}

interface DeviceCredentialRow {
  key_id: string;
  owner_id: string;
  source: 'device';
  name: string;
  token_hash: string;
  display_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ResolvedDeviceCredential {
  keyId: string;
  ownerId: string;
  name: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: string;
  };
  projectScope: Set<string> | null;
}

function currentSlot(nowMs = Date.now()): number {
  return Math.floor(nowMs / CODE_LIFETIME_MS);
}

function normalizeUserCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase().replace(/[-\s]/g, '') : '';
}

function isJsonContentType(request: FastifyRequest): boolean {
  const ct = String(request.headers['content-type'] ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();
  return ct === 'application/json';
}

function safeHashEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = errorText(err);
  return /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(msg);
}

function consumeRateLimit(
  db: DatabaseSync,
  slot: number,
  operation: string,
  subjectKey: string,
  maxCount: number
): boolean {
  const bucketKey = `${slot}:${operation}:${sha256(subjectKey).slice(0, 24)}`;
  const expiresAt = new Date((slot + 2) * CODE_LIFETIME_MS).toISOString();
  const res = db
    .prepare(
      `INSERT INTO device_pairing_rate_limits (bucket_key, count, expires_at)
       VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET count = count + 1 WHERE count < ?`
    )
    .run(bucketKey, expiresAt, maxCount);
  return Number(res.changes ?? 0) > 0;
}

function pruneExpiredPairingData(db: DatabaseSync, nowMs = Date.now()): void {
  const cutoffSlot = currentSlot(nowMs) - 1;
  const nowStr = new Date(nowMs).toISOString();
  db.prepare('DELETE FROM device_pairing_requests WHERE slot < ?').run(cutoffSlot);
  db.prepare('DELETE FROM device_pairing_rate_limits WHERE expires_at <= ?').run(nowStr);
}

function lookupActivePairing(
  db: DatabaseSync,
  normalizedCode: string,
  nowMs = Date.now()
): PairingRequestRow | null {
  if (!CODE_SHAPE.test(normalizedCode)) return null;
  const slotNow = currentSlot(nowMs);
  const slot = [slotNow, slotNow - 1].find(n => CODE_ALPHABET[n % 32] === normalizedCode[0]);
  if (slot === undefined) return null;
  const row = db
    .prepare('SELECT * FROM device_pairing_requests WHERE slot = ? AND user_code = ?')
    .get(slot, normalizedCode) as unknown as PairingRequestRow | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= nowMs) return null;
  return row;
}

function networkSummary(ip: string): string | null {
  const address = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIP(address) === 4) return address.split('.').slice(0, 3).join('.') + '.0/24';
  if (isIP(address) !== 6) return null;
  // URL normalizes embedded IPv4 and hex groups. Expand :: before taking the first 48 bits.
  const hex = new URL('http://[' + address.split('%')[0] + ']').hostname.slice(1, -1);
  const [head, tail] = hex.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 3).join(':') + '::/48';
}

export function resolveDeviceCredential(
  db: DatabaseSync,
  rawToken: string,
  options: { touch?: boolean } = { touch: true }
): ResolvedDeviceCredential | null {
  if (!DEVICE_KEY_SHAPE.test(rawToken)) return null;
  const tokenHash = sha256(rawToken);
  const row = db
    .prepare(
      `SELECT c.key_id, c.owner_id, c.name, u.id AS user_id, u.username, u.display_name, u.role
       FROM device_credentials c
       JOIN users u ON u.id = c.owner_id
       WHERE c.token_hash = ? AND c.revoked_at IS NULL AND u.disabled_at IS NULL`
    )
    .get(tokenHash) as
    | {
        key_id: string;
        owner_id: string;
        name: string;
        user_id: string;
        username: string;
        display_name: string;
        role: string;
      }
    | undefined;
  if (!row) return null;

  if (options.touch !== false) db.prepare('UPDATE device_credentials SET last_used_at = ? WHERE key_id = ?').run(
    nowIso(),
    row.key_id
  );

  const user = {
    id: row.user_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role
  };
  return {
    keyId: row.key_id,
    ownerId: row.owner_id,
    name: row.name,
    user,
    projectScope: getWorkbenchProjectScope(db, user)
  };
}

function sendNoStore(reply: FastifyReply, statusCode: number, payload: unknown) {
  return reply.code(statusCode).header('Cache-Control', 'no-store').send(payload);
}

interface ReviewInput {
  action?: unknown;
  user_code?: unknown;
  pairId?: unknown;
  reviewToken?: unknown;
}

function authorizeDevice(db: DatabaseSync, request: FastifyRequest, body: ReviewInput) {
  const session = resolveSessionUser(db, request.cookies?.[SESSION_COOKIE_NAME]);
  if (!session) return { status: 401, payload: { error: 'Authentication required' } };
  const { user, sid } = session;
  if (!canPairDevice(user.role)) {
    return { status: 403, payload: { error: 'pairing_role_required', message: '仅工作台管理员或产品经理可以配对设备。' } };
  }
  const { action } = body;
  if (action !== 'inspect' && action !== 'approve' && action !== 'deny') {
    return { status: 400, payload: { error: 'invalid_action' } };
  }
  const now = Date.now();
  if (!consumeRateLimit(db, currentSlot(now), 'lookup', user.id, LOOKUP_LIMIT_PER_WINDOW)) {
    return { status: 429, payload: { error: 'slow_down' } };
  }
  const pair = lookupActivePairing(db, normalizeUserCode(body.user_code), now);
  if (!pair) return { status: 404, payload: { error: 'invalid_or_expired_code' } };
  const retry = { status: 409, payload: { error: 'lookup_again', message: '请重新核对设备、账号和项目范围。' } };
  if (action !== 'inspect' && (body.pairId !== pair.pair_id || typeof body.reviewToken !== 'string')) return retry;
  if (db.prepare('SELECT 1 FROM device_pairing_decisions WHERE pair_id=?').get(pair.pair_id)) {
    return { status: 409, payload: { error: 'already_decided' } };
  }

  const scope = getWorkbenchProjectScope(db, user);
  const projects = scope ? db.prepare(`SELECT id, name, slug FROM projects WHERE deleted_at IS NULL
    AND id IN (SELECT value FROM json_each(?)) ORDER BY name, id`).all(JSON.stringify([...scope])) : [];
  const scopeHash = sha256(JSON.stringify([user.role, scope ? [...scope].sort() : null, projects.map(p => p.id).sort()]));
  if (action === 'inspect') {
    const reviewToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Math.min(now + 120_000, Date.parse(pair.expires_at))).toISOString();
    db.prepare(`INSERT INTO device_pairing_reviews(token_hash,pair_id,user_id,session_id,scope_hash,expires_at)
      VALUES(?,?,?,?,?,?)`).run(sha256(reviewToken), pair.pair_id, user.id, sid, scopeHash, expiresAt);
    return { status: 200, payload: {
      pairId: pair.pair_id, reviewToken, clientName: pair.client_name, expiresAt: pair.expires_at,
      requestedAt: pair.created_at, ipSummary: pair.ip_summary,
      username: user.username, displayName: user.displayName, role: user.role,
      scopeMode: scope === null ? 'all' : 'selected', projects
    } };
  }

  // Presentation spends the review, including when a different session or a changed scope presents it.
  const review = db.prepare(`DELETE FROM device_pairing_reviews WHERE token_hash=?
    RETURNING pair_id, user_id, session_id, scope_hash, expires_at`).get(sha256(String(body.reviewToken)));
  if (!review || review.pair_id !== pair.pair_id || review.user_id !== user.id || review.session_id !== sid
    || review.scope_hash !== scopeHash || String(review.expires_at) <= new Date(now).toISOString()) {
    return retry;
  }
  db.prepare('INSERT INTO device_pairing_decisions(pair_id, decision, owner_id, decided_at) VALUES(?,?,?,?)')
    .run(pair.pair_id, action, user.id, nowIso());
  db.prepare('DELETE FROM device_pairing_reviews WHERE pair_id=?').run(pair.pair_id);
  logAudit(db, {
    actor: user.username, action: action === 'approve' ? 'device_pairing.approved' : 'device_pairing.denied',
    entityType: 'device_pairing', entityId: pair.pair_id, payload: { clientName: pair.client_name }
  });
  return { status: 200, payload: { status: action === 'approve' ? 'approved' : 'denied' } };
}

export async function registerDevicePairingRoutes(app: FastifyInstance): Promise<void> {
  // 1. Local connector starts a device pairing session (unauthenticated, IP rate-limited)
  app.post<{ Body: { clientName?: unknown } }>('/api/device/start', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    if (!isJsonContentType(request)) {
      return sendNoStore(reply, 415, { error: 'expected_json' });
    }

    const userCount = app.db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    if (Number(userCount.c) === 0) {
      return sendNoStore(reply, 409, { error: 'setup_required' });
    }

    const body = (request.body && typeof request.body === 'object' ? request.body : {}) as {
      clientName?: unknown;
    };
    const rawName = body.clientName;
    if (
      typeof rawName !== 'string' ||
      !rawName.trim() ||
      rawName.length > 64 ||
      /[\x00-\x1f\x7f]/u.test(rawName)
    ) {
      return sendNoStore(reply, 400, { error: 'invalid_client_name' });
    }

    const nowMs = Date.now();
    const slot = currentSlot(nowMs);
    if (!consumeRateLimit(app.db, slot, 'start', request.ip || 'unknown', START_LIMIT_PER_WINDOW)) {
      return sendNoStore(reply, 429, { error: 'slow_down' });
    }

    const randBytes = randomBytes(7);
    const code =
      CODE_ALPHABET[slot % 32] +
      Array.from(randBytes, b => CODE_ALPHABET[b % 32]).join('');
    const proof = randomBytes(32).toString('base64url');
    const pairId = randomBytes(8).toString('hex');
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + CODE_LIFETIME_MS).toISOString();

    try {
      app.db
        .prepare(
          `INSERT INTO device_pairing_requests (pair_id, slot, user_code, proof_hash, client_name, expires_at, created_at, ip_summary)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(pairId, slot, code, sha256(proof), rawName.trim(), expiresAt, createdAt, networkSummary(request.ip));
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return sendNoStore(reply, 409, { error: 'try_again' });
      }
      throw err;
    }

    try {
      pruneExpiredPairingData(app.db, nowMs);
    } catch {
      // non-fatal background cleanup
    }

    const origin = workbenchOrigin(app.db, request);
    return sendNoStore(reply, 201, {
      user_code: `${code.slice(0, 4)}-${code.slice(4)}`,
      device_code: `${code}.${proof}`,
      verification_uri: `${origin}/?connect=device`,
      expires_in: CODE_LIFETIME_MS / 1000,
      interval: POLL_INTERVAL_SECONDS
    });
  });

  // 2. Signed-in workbench user inspects and approves or denies the pairing request
  app.post<{ Body: ReviewInput }>('/api/device/authorize', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    if (!isJsonContentType(request)) return sendNoStore(reply, 415, { error: 'expected_json' });
    const outcome = runTransaction(app.db, () => authorizeDevice(app.db, request, request.body ?? {}));
    return sendNoStore(reply, outcome.status, outcome.payload);
  });

  // 3. Local connector polls and atomically redeems device_code for a one-time Bearer key
  app.post<{ Body: { device_code?: unknown } }>('/api/device/exchange', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    if (!isJsonContentType(request)) {
      return sendNoStore(reply, 415, { error: 'expected_json' });
    }

    const body = (request.body && typeof request.body === 'object' ? request.body : {}) as {
      device_code?: unknown;
    };
    const match =
      typeof body.device_code === 'string' ? DEVICE_CODE_SHAPE.exec(body.device_code) : null;
    if (!match) {
      return sendNoStore(reply, 400, { error: 'invalid_or_expired_device' });
    }

    const nowMs = Date.now();
    const pair = lookupActivePairing(app.db, match[1], nowMs);
    if (!pair || !safeHashEqual(sha256(match[2]), pair.proof_hash)) {
      return sendNoStore(reply, 400, { error: 'invalid_or_expired_device' });
    }

    const outcome = runTransaction(app.db, () => {
      if (app.db.prepare('SELECT 1 FROM device_credentials WHERE key_id=?').get(pair.pair_id)) {
        return { statusCode: 409, payload: { error: 'already_redeemed' } };
      }
      const now = Date.now();
      const poll = app.db.prepare(`UPDATE device_pairing_requests SET next_poll_at=?
        WHERE pair_id=? AND next_poll_at<=? AND expires_at>?`)
        .run(now + POLL_INTERVAL_SECONDS * 1000, pair.pair_id, now, new Date(now).toISOString());
      if (Date.parse(pair.expires_at) <= now) return { statusCode: 400, payload: { error: 'expired_token' } };
      if (!poll.changes) return { statusCode: 429, payload: { error: 'slow_down' } };
      const decision = app.db.prepare('SELECT * FROM device_pairing_decisions WHERE pair_id=?')
        .get(pair.pair_id) as unknown as PairingDecisionRow | undefined;
      if (!decision) return { statusCode: 400, payload: { error: 'authorization_pending' } };
      if (decision.decision !== 'approve') return { statusCode: 403, payload: { error: 'access_denied' } };
      const liveUser = app.db
        .prepare('SELECT id, username, role FROM users WHERE id = ? AND disabled_at IS NULL')
        .get(decision.owner_id) as { id: string; username: string; role: string } | undefined;
      if (!liveUser || !canPairDevice(liveUser.role)) {
        return { statusCode: 403, payload: { error: 'access_denied' } };
      }

      const rawToken = `spk_${pair.pair_id}.${randomBytes(32).toString('base64url')}`;
      const displayPrefix = rawToken.slice(0, 12);
      const tokenHash = sha256(rawToken);
      const ts = nowIso();

      try {
        app.db
          .prepare(
            `INSERT INTO device_credentials (key_id, owner_id, source, name, token_hash, display_prefix, created_at, issued_auth_off)
             VALUES (?, ?, 'device', ?, ?, ?, ?, ?)`
          )
          .run(pair.pair_id, liveUser.id, pair.client_name, tokenHash, displayPrefix, ts, app.authRequired ? 0 : 1);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return { statusCode: 409, payload: { error: 'already_redeemed' } };
        }
        throw err;
      }

      logAudit(app.db, {
        actor: liveUser.username,
        action: 'device_credential.issued',
        entityType: 'device_credential',
        entityId: pair.pair_id,
        payload: { name: pair.client_name, displayPrefix }
      });

      return {
        statusCode: 200,
        payload: {
          access_token: rawToken,
          token_type: 'Bearer',
          username: liveUser.username,
          key_id: pair.pair_id
        }
      };
    });

    return sendNoStore(reply, outcome.statusCode, outcome.payload);
  });

  // 4. List current workbench user's paired devices
  app.get('/api/device/credentials', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    const user = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user;
    if (!user) {
      return sendNoStore(reply, 401, { error: 'Authentication required' });
    }

    const rows = app.db
      .prepare(
        `SELECT key_id, owner_id, source, name, display_prefix, created_at, last_used_at, revoked_at
         FROM device_credentials
         WHERE owner_id = ?
         ORDER BY (revoked_at IS NOT NULL) ASC, created_at DESC`
      )
      .all(user.id) as unknown as Array<Omit<DeviceCredentialRow, 'token_hash'>>;

    return sendNoStore(reply, 200, {
      credentials: rows.map(r => ({
        keyId: r.key_id,
        name: r.name,
        displayPrefix: r.display_prefix,
        source: r.source,
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
        revokedAt: r.revoked_at
      }))
    });
  });

  // 5. Disconnect (revoke) a single paired device owned by the current user
  app.post<{ Params: { keyId: string } }>(
    '/api/device/credentials/:keyId/revoke',
    async (request, reply) => {
      if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
      const user = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user;
      if (!user) {
        return sendNoStore(reply, 401, { error: 'Authentication required' });
      }

      const existing = app.db
        .prepare('SELECT key_id, name, revoked_at FROM device_credentials WHERE key_id = ? AND owner_id = ?')
        .get(request.params.keyId, user.id) as
        | { key_id: string; name: string; revoked_at: string | null }
        | undefined;
      if (!existing) {
        return sendNoStore(reply, 404, { error: 'Device credential not found' });
      }

      const revokedAt = existing.revoked_at ?? nowIso();
      if (!existing.revoked_at) {
        app.db
          .prepare('UPDATE device_credentials SET revoked_at = ? WHERE key_id = ? AND owner_id = ?')
          .run(revokedAt, existing.key_id, user.id);
        logAudit(app.db, {
          actor: user.username,
          action: 'device_credential.revoked',
          entityType: 'device_credential',
          entityId: existing.key_id,
          payload: { name: existing.name }
        });
      }

      return sendNoStore(reply, 200, {
        ok: true,
        keyId: existing.key_id,
        revokedAt
      });
    }
  );

  // 6. Downloadable standalone local stdio connector script (`shishi-mcp.mjs`)
  app.get('/api/workbench/mcp-connector.mjs', async (request, reply) => {
    if (rejectNonWorkbenchHost(app.db, request, reply)) return reply;
    const origin = workbenchOrigin(app.db, request);
    const script = buildWorkbenchMcpConnectorScript(origin);
    return reply
      .header('Content-Type', 'application/javascript; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="shishi-mcp.mjs"')
      .header('Cache-Control', 'no-store')
      .send(script);
  });
}
