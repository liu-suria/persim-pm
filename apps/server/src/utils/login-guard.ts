import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { verifyPasswordAsync } from './crypto.js';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

export interface LoginThrottle {
  isThrottled(key: string, now?: number): boolean;
  recordFailure(key: string, now?: number): void;
  clear(key: string): void;
}

/**
 * Fixed-window failure counter keyed by client IP + account.
 *
 * v2.7.6: when a database is passed the counters live in SQLite (`login_failures`), so every
 * process behind a load balancer shares them and restarts do not reset an attack window.
 * The caller must run `initSchema(db)` before passing `db`; otherwise construction throws
 * immediately. Without a database it falls back to an in-memory map (unit tests, tooling).
 */
export function createLoginThrottle(
  db?: DatabaseSync | null,
  maxFailures = LOGIN_MAX_FAILURES,
  windowMs = LOGIN_WINDOW_MS
): LoginThrottle {
  if (db) {
    const hasTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'login_failures'")
      .get();
    if (!hasTable) {
      throw new Error(
        'createLoginThrottle requires an initialized database (missing table "login_failures"); call initSchema(db) before createLoginThrottle(db).'
      );
    }
    const getStmt = db.prepare('SELECT count, first_at FROM login_failures WHERE key = ?');
    const delStmt = db.prepare('DELETE FROM login_failures WHERE key = ?');
    const upsertStmt = db.prepare(
      `INSERT INTO login_failures (key, count, first_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN ? - login_failures.first_at > ? THEN 1 ELSE login_failures.count + 1 END,
         first_at = CASE WHEN ? - login_failures.first_at > ? THEN excluded.first_at ELSE login_failures.first_at END`
    );
    const sweepStmt = db.prepare('DELETE FROM login_failures WHERE first_at < ?');
    return {
      isThrottled(key, now = Date.now()) {
        const row = getStmt.get(key) as { count: number; first_at: number } | undefined;
        if (!row) return false;
        if (now - row.first_at > windowMs) {
          delStmt.run(key);
          return false;
        }
        return row.count >= maxFailures;
      },
      recordFailure(key, now = Date.now()) {
        upsertStmt.run(key, now, now, windowMs, now, windowMs);
        if (Math.random() < 0.02) sweepStmt.run(now - windowMs);
      },
      clear(key) {
        delStmt.run(key);
      }
    };
  }

  const failures = new Map<string, { count: number; first: number }>();
  return {
    isThrottled(key, now = Date.now()) {
      const entry = failures.get(key);
      if (!entry) return false;
      if (now - entry.first > windowMs) {
        failures.delete(key);
        return false;
      }
      return entry.count >= maxFailures;
    },
    recordFailure(key, now = Date.now()) {
      const entry = failures.get(key);
      if (!entry || now - entry.first > windowMs) {
        if (failures.size > 10_000) failures.clear();
        failures.set(key, { count: 1, first: now });
      } else {
        entry.count += 1;
      }
    },
    clear(key) {
      failures.delete(key);
    }
  };
}

function loginThrottleKey(request: FastifyRequest, account: string): string {
  return `${request.ip}|${account.toLowerCase()}`;
}

/** Keep the established pair counter, plus independent account and origin budgets. */
export function createCredentialThrottle(db: DatabaseSync) {
  const accounts = createLoginThrottle(db);
  const ips = createLoginThrottle(db, 64);
  const pending = new Map<string, number>();
  return (request: FastifyRequest, account: string) => {
    const ip = 'ip:' + request.ip;
    const key = 'account:' + account.toLowerCase();
    const pair = loginThrottleKey(request, account);
    return {
      limited: accounts.isThrottled(key) || accounts.isThrottled(pair) || ips.isThrottled(ip) ||
        (pending.get(key) ?? 0) >= LOGIN_MAX_FAILURES,
      async verify(password: string, hash: string | undefined | null) {
        pending.set(key, (pending.get(key) ?? 0) + 1);
        try { return await verifyPasswordAsync(password, hash); }
        finally {
          const left = (pending.get(key) ?? 1) - 1;
          if (left) pending.set(key, left);
          else pending.delete(key);
        }
      },
      failed() { accounts.recordFailure(key); accounts.recordFailure(pair); ips.recordFailure(ip); },
      success() { accounts.clear(pair); accounts.clear(key); }
    };
  };
}
