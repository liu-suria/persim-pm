import { workbenchVersion } from '../../version.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getJournalMode, runTransaction } from '../../db/connection.js';
import { logAudit, signToken } from '../../utils/crypto.js';
import { createId, sha256 } from '../../utils/ids.js';
import { SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { isSecureRequest } from '../../utils/request-origin.js';
import { workbenchActor } from '../../utils/actor.js';
import { envSetting } from '../../config/env.js';

const OPS_ENTER_TTL_MS = 2 * 60 * 1000;

const DIAGNOSE_TABLES = [
  'users',
  'sessions',
  'projects',
  'endpoints',
  'requirements',
  'pages',
  'working_drafts',
  'milestones',
  'work_orders',
  'annotations',
  'guest_links',
  'api_contracts',
  'dev_issues',
  'knowledge_rules'
] as const;

type DiagnoseTableName = (typeof DIAGNOSE_TABLES)[number];

function verifyOpsSecret(request: FastifyRequest, reply: FastifyReply): boolean {
  const configured = envSetting('opsSecret') ?? '';
  if (configured.length < 16) {
    reply.code(503).send({ error: 'Ops API not configured' });
    return false;
  }

  const rawHeader = request.headers['x-suria-ops-secret'];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!provided || typeof provided !== 'string') {
    reply.code(401).send({ error: 'Missing X-Suria-Ops-Secret header' });
    return false;
  }

  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(configured, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    reply.code(403).send({ error: 'Invalid X-Suria-Ops-Secret' });
    return false;
  }

  return true;
}

export async function registerOpsRoutes(
  app: FastifyInstance,
  options: { dbPath?: string } = {}
): Promise<void> {
  app.db.exec(`CREATE TABLE IF NOT EXISTS ops_exchange_codes (
    digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    valid_until INTEGER NOT NULL, session_until INTEGER NOT NULL)`);

  app.post<{
    Body: { ttlMinutes?: number; reason?: string };
  }>('/api/ops/issue-session', async (request, reply) => {
    if (!verifyOpsSecret(request, reply)) {
      return reply;
    }

    const body = request.body ?? {};
    const rawTtl = body.ttlMinutes === undefined ? 15 : Number(body.ttlMinutes);
    const ttlMinutes = Number.isFinite(rawTtl)
      ? Math.min(30, Math.max(1, Math.round(rawTtl)))
      : 15;
    const reason = String(body.reason ?? 'ops-diagnostic').trim().slice(0, 200) || 'ops-diagnostic';

    const adminUser = app.db
      .prepare(
        `SELECT id, username, display_name, role
         FROM users
         WHERE role = 'admin' AND disabled_at IS NULL
         ORDER BY created_at ASC, id ASC
         LIMIT 1`
      )
      .get() as { id: string; username: string; display_name: string; role: string } | undefined;

    if (!adminUser) {
      return reply.code(400).send({ error: 'No enabled administrator is available' });
    }

    const now = Date.now();
    const enterToken = randomBytes(32).toString('base64url');
    const sessionExp = now + ttlMinutes * 60000;
    const expiresAt = new Date(sessionExp).toISOString();
    app.db.prepare('DELETE FROM ops_exchange_codes WHERE valid_until <= ?').run(now);
    app.db.prepare('INSERT INTO ops_exchange_codes VALUES (?,?,?,?)')
      .run(sha256(enterToken), adminUser.id, Math.min(sessionExp, now + OPS_ENTER_TTL_MS), sessionExp);

    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'ops'),
      action: 'ops.issue_session',
      entityType: 'ops_exchange',
      entityId: adminUser.id,
      payload: {
        userId: adminUser.id,
        username: adminUser.username,
        reason,
        ttlMinutes,
        expiresAt
      }
    });

    reply.header('Cache-Control', 'no-store');
    return {
      ok: true,
      expiresAt,
      enterUrl: `/api/ops/enter?token=${encodeURIComponent(enterToken)}`
    };
  });

  app.get<{
    Querystring: { token?: string };
  }>('/api/ops/enter', async (request, reply) => {
    const rawToken = typeof request.query?.token === 'string' ? request.query.token : '';
    if (request.method !== 'GET') return reply.code(405).header('Allow', 'GET').send();
    const now = Date.now();
    const session = runTransaction(app.db, () => {
      const grant = app.db.prepare(`DELETE FROM ops_exchange_codes WHERE digest=? AND valid_until>?
        AND user_id IN (SELECT id FROM users WHERE role='admin' AND disabled_at IS NULL)
        RETURNING user_id,session_until`).get(sha256(rawToken), now);
      if (!grant) return null;
      const sid = createId('ses');
      const uid = String(grant.user_id);
      const exp = Number(grant.session_until);
      app.db.prepare('INSERT INTO sessions(id,user_id,created_at,expires_at) VALUES(?,?,?,?)')
        .run(sid, uid, new Date(now).toISOString(), new Date(exp).toISOString());
      return { sid, uid, exp };
    });
    if (!session) return reply.code(401).send({ error: 'Invalid, expired or consumed ops code' });

    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const maxAgeSec = Math.ceil((session.exp - now) / 1000);
    reply.setCookie(SESSION_COOKIE_NAME, signToken(session), {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: isSecureRequest(request),
      maxAge: maxAgeSec
    });

    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'ops'),
      action: 'ops.enter',
      entityType: 'session',
      entityId: session.sid,
      payload: {
        userId: session.uid
      }
    });

    return reply.redirect('/');
  });

  app.get('/api/ops/diagnose', async (request, reply) => {
    if (!verifyOpsSecret(request, reply)) {
      return reply;
    }

    const wal = getJournalMode(app.db) === 'wal';
    let dbSizeBytes = 0;
    if (options.dbPath && options.dbPath !== ':memory:' && existsSync(options.dbPath)) {
      try {
        dbSizeBytes = statSync(options.dbPath).size;
      } catch {
        dbSizeBytes = 0;
      }
    }

    const tables = {} as Record<DiagnoseTableName, number>;
    for (const table of DIAGNOSE_TABLES) {
      const row = app.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
      tables[table] = Number(row?.c ?? 0);
    }

    const projectRows = app.db
      .prepare(
        `SELECT p.id, p.slug, p.name, p.company, p.status, p.brand_color, p.updated_at,
                (SELECT COUNT(*) FROM requirements r WHERE r.project_id = p.id AND r.deleted_at IS NULL) AS requirement_count,
                (SELECT COUNT(*) FROM pages pg WHERE pg.project_id = p.id AND pg.deleted_at IS NULL) AS page_count
         FROM projects p
         ORDER BY p.updated_at DESC, p.id DESC
         LIMIT 50`
      )
      .all() as Array<{
      id: string;
      slug: string;
      name: string;
      company: string;
      status: string;
      brand_color: string;
      updated_at: string;
      requirement_count: number;
      page_count: number;
    }>;

    const projects = projectRows.map(p => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      company: p.company,
      status: p.status,
      brandColor: p.brand_color,
      requirementCount: Number(p.requirement_count ?? 0),
      pageCount: Number(p.page_count ?? 0),
      updatedAt: p.updated_at
    }));

    const auditRows = app.db
      .prepare(
        `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
         FROM audit_logs
         ORDER BY created_at DESC, id DESC
         LIMIT 20`
      )
      .all() as Array<{
      id: string;
      project_id: string | null;
      actor: string;
      action: string;
      entity_type: string;
      entity_id: string;
      payload_json: string;
      created_at: string;
    }>;

    const recentAudits = auditRows.map(a => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(a.payload_json || '{}') as Record<string, unknown>;
      } catch {
        payload = {};
      }
      return {
        id: a.id,
        projectId: a.project_id,
        actor: a.actor,
        action: a.action,
        entityType: a.entity_type,
        entityId: a.entity_id,
        payload,
        createdAt: a.created_at
      };
    });

    return {
      ok: true,
      version: workbenchVersion,
      wal,
      dbSizeBytes,
      tables,
      projects,
      recentAudits
    };
  });
}
