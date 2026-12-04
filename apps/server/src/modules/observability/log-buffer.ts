import { nowIso } from '../../utils/ids.js';
export type SystemLogLevel = 'info' | 'warn' | 'error';

export interface SystemLogEntry {
  id: number;
  ts: string;
  level: SystemLogLevel;
  reqId?: string;
  method?: string;
  route?: string;
  statusCode?: number;
  latencyMs?: number;
  message: string;
}

const MAX_LOG_ENTRIES = 300;
const AUTH_SCHEME_RE = /(Bearer|Basic|Digest)\s+[A-Za-z0-9._~+/=-]+/gi;
const COOKIE_LINE_RE = /((?:set-)?cookie\s*[:=]\s*)[^\r\n]+/gi;
const JSON_SECRET_RE = /("(?:api_?key|secret|token|password|authorization|cookie|private_?key|access_?key)"\s*:\s*")[^"]*(")/gi;
const KV_SECRET_RE = /((?:authorization|cookie|password|secret|token|api_?key|access_?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;

export function redactLogText(input: string): string {
  return input
    .replace(AUTH_SCHEME_RE, '$1 [REDACTED]')
    .replace(COOKIE_LINE_RE, '$1[REDACTED]')
    .replace(JSON_SECRET_RE, '$1[REDACTED]$2')
    .replace(KV_SECRET_RE, '$1[REDACTED]')
    .slice(0, 500);
}

class SystemLogRingBuffer {
  private entries: SystemLogEntry[] = [];
  private seq = 0;

  push(entry: Omit<SystemLogEntry, 'id' | 'ts'> & { ts?: string }): void {
    const item: SystemLogEntry = {
      id: ++this.seq,
      ts: entry.ts ?? nowIso(),
      level: entry.level,
      reqId: entry.reqId,
      method: entry.method,
      route: entry.route,
      statusCode: entry.statusCode,
      latencyMs: entry.latencyMs,
      message: redactLogText(entry.message),
    };
    this.entries.push(item);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.shift();
    }
  }

  query(opts?: { level?: string; q?: string; limit?: number }): SystemLogEntry[] {
    const level = (opts?.level ?? 'all').toLowerCase();
    const q = (opts?.q ?? '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(200, opts?.limit ?? 100));
    const out: SystemLogEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
      const e = this.entries[i]!;
      if (level !== 'all' && e.level !== level) continue;
      if (q) {
        const hay = `${e.message} ${e.route ?? ''} ${e.reqId ?? ''} ${e.method ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push(e);
    }
    return out;
  }

  clear(): void {
    this.entries = [];
  }
}

export const systemLogBuffer = new SystemLogRingBuffer();
