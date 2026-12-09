import type { FastifyRequest } from 'fastify';
import { envSetting } from '../config/env.js';

/**
 * Proxy trust for X-Forwarded-* headers.
 *
 * PERSIM_TRUST_PROXY:
 *   unset            → loopback + private networks (typical nginx / docker / k8s sidecar)
 *   "1" | "true"     → trust every hop (legacy v2.7.3 behaviour; only behind a proxy that
 *                       always overwrites X-Forwarded-Host)
 *   "0" | "false"    → never trust forwarded headers
 *   "10.0.0.0/8,..." → explicit address / CIDR list (proxy-addr syntax)
 */
export function resolveTrustProxySetting(raw = envSetting('trustProxy')): boolean | string {
  const v = String(raw ?? '').trim();
  if (!v) return 'loopback,linklocal,uniquelocal';
  if (v === '1' || v.toLowerCase() === 'true') return true;
  if (v === '0' || v.toLowerCase() === 'false') return false;
  return v;
}

/**
 * Host as Fastify resolved it: X-Forwarded-Host is honoured only when the immediate peer is a
 * trusted proxy. Never read `request.headers['x-forwarded-host']` directly for isolation or
 * origin decisions — a client could spoof it to escape the review-site guard.
 */
export function requestHost(request: FastifyRequest): string {
  const host = (request as { host?: string }).host ?? request.headers.host ?? '';
  return String(host).split(',')[0]?.trim() ?? '';
}

export function requestProto(request: FastifyRequest): 'http' | 'https' {
  return request.protocol === 'https' ? 'https' : 'http';
}

export function requestOrigin(request: FastifyRequest, fallbackHost = '127.0.0.1'): string {
  return `${requestProto(request)}://${requestHost(request) || fallbackHost}`;
}

/** Whether the request reached us over HTTPS; decides the Secure flag of every session cookie.
 * request.protocol honours X-Forwarded-Proto only from trusted proxies (PERSIM_TRUST_PROXY). */
export function isSecureRequest(request: Pick<FastifyRequest, 'protocol'>): boolean {
  return request.protocol === 'https';
}

export function normalizeHostname(raw: string | string[] | undefined | null): string | null {
  if (!raw) return null;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(first ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  if (!trimmed) return null;

  try {
    const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`http://${trimmed}`);
    return parsed.hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    const bare = trimmed.replace(/^https?:\/\//i, '').split('/')[0]?.split(':')[0]?.trim();
    return bare?.replace(/\.$/, '') || null;
  }
}
