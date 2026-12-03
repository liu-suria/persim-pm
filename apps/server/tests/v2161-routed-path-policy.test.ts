import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { routedPath } from '../src/modules/isolation/route-policy.js';

/**
 * v2.16.1: the auth hook, the review-site host guard and the cross-origin check decide on the
 * route Fastify dispatched to, not on the raw URL. Fastify decodes percent-escapes before
 * matching, so `/%61pi/projects` used to run the handler with no session at all and
 * `/api/projects/x/%6Dembers` skipped the role-restricted `members-write` entry.
 */
const password = 'Only-for-local-tests-2161';
const reviewHost = 'review.alpha-v2161.example.com';

/** Equivalent spellings Fastify routes to the same handler (it decodes percent-escapes before matching). */
function spellings(path: string): string[] {
  const out = new Set([path, path.replace(/^\/api\//, '/%61pi/')]);
  const encodedLast = path.replace(/\/([a-z])([^/]*)$/, (_m, c: string, rest: string) => `/%${c.charCodeAt(0).toString(16)}${rest}`);
  out.add(encodedLast);
  return [...out];
}

function cookieFrom(setCookie: string | string[] | undefined, name: string): string {
  const hit = [setCookie].flat().find(c => c?.startsWith(`${name}=`));
  assert.ok(hit, `expected Set-Cookie ${name}`);
  return hit.split(';')[0]!;
}

describe('v2.16.1 guards decide on the routed path', () => {
  let app: FastifyInstance, dir: string;
  let admin: string, dev: string, scoped: string, guest: string;
  let projectA: string, projectB: string, endpointA: string;

  const send = (method: HTTPMethods, url: string, opts: { cookie?: string; host?: string; origin?: string; payload?: unknown } = {}) =>
    app.inject({
      method,
      url,
      payload: opts.payload as Record<string, unknown> | undefined,
      headers: {
        host: opts.host ?? 'localhost',
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        ...(opts.origin ? { origin: opts.origin } : {})
      }
    });

  async function login(url: string, username: string) {
    const res = await send('POST', url, { payload: { username, password } });
    assert.ok(res.statusCode < 300, res.body);
    return cookieFrom(res.headers['set-cookie'], 'suria_v2_session');
  }

  /** Every spelling of `path` must get `expected` (a status, or the canonical spelling's status). */
  async function sameDecision(
    method: HTTPMethods,
    path: string,
    expected: number | 'canonical',
    opts: Parameters<typeof send>[2] = {}
  ) {
    const want = expected === 'canonical' ? (await send(method, path, opts)).statusCode : expected;
    for (const url of spellings(path)) {
      const res = await send(method, url, opts);
      assert.equal(res.statusCode, want, `${method} ${url} → ${res.statusCode} ${res.body.slice(0, 120)}`);
    }
    return want;
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-routed-path-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false, logger: false });
    app.register(async plugin => {
      plugin.get('/context', async request => ({
        username: request.workbenchUser?.username,
        role: request.workbenchRole,
        projects: [...(request.workbenchProjectScope ?? [])]
      }));
    }, { prefix: '/api/test-plugin' });
    admin = await login('/api/auth/setup', 'admin');
    const mk = async (name: string, slug: string, publicDomain?: string) => {
      const res = await send('POST', '/api/projects', { cookie: admin, payload: { name, slug, ...(publicDomain ? { publicDomain } : {}) } });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().id as string;
    };
    projectA = await mk('Alpha', 'alpha-2161', `https://${reviewHost}`);
    projectB = await mk('Beta', 'beta-2161');
    const ep = await send('POST', `/api/projects/${projectA}/endpoints`, { cookie: admin, payload: { code: 'ADM', name: '后台', kind: 'desktop' } });
    assert.ok(ep.statusCode < 300, ep.body);
    endpointA = ep.json().id;

    for (const user of [
      { username: 'dev2161', role: 'dev' },
      { username: 'scoped2161', role: 'pm', projectIds: [projectA] }
    ]) {
      const res = await send('POST', '/api/workbench-users', { cookie: admin, payload: { ...user, password } });
      assert.ok(res.statusCode < 300, res.body);
    }
    dev = await login('/api/auth/login', 'dev2161');
    scoped = await login('/api/auth/login', 'scoped2161');

    const link = await send('POST', `/api/projects/${projectA}/guest-links`, { cookie: admin, payload: { scopeType: 'project', label: '评审' } });
    assert.equal(link.statusCode, 201, link.body);
    const entry = await send('GET', link.json().sharePath, { host: reviewHost });
    guest = cookieFrom(entry.headers['set-cookie'], 'suria_v2_guest');
  });
  after(async () => {
    await app.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it('provides the authenticated project context to a subsequently registered prefixed plugin', async () => {
    const route = '/api/test-plugin/context';
    const response = await send('GET', route, { cookie: scoped });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { username: 'scoped2161', role: 'pm', projects: [projectA] });
    const anonymous = await send('GET', route);
    assert.equal(anonymous.statusCode, 401);
    assert.deepEqual(anonymous.json(), { error: '请先登录' });
  });

  it('anonymous requests cannot reach workbench handlers through an encoded /api prefix', async () => {
    await sameDecision('GET', '/api/projects', 401);
    await sameDecision('GET', '/api/audit-logs', 401);
    await sameDecision('GET', '/api/workbench-users', 401);
    await sameDecision('POST', `/api/projects/${projectA}/members`, 401, { payload: { username: 'x', password: 'y', role: 'dev' } });
  });

  it('checks the device credentials route across URL spellings with and without a session', async () => {
    for (const url of spellings('/api/device/credentials')) {
      assert.equal((await send('GET', url)).statusCode, 401, url);
      const res = await send('GET', url, { cookie: admin });
      assert.equal(res.statusCode, 200, url);
      assert.ok(Array.isArray(res.json().credentials));
    }
    for (const url of ['/api/DEVICE/credentials', '/api/device//credentials', '/api/device/credentials/']) {
      const anonymous = await send('GET', url);
      assert.ok([401, 404].includes(anonymous.statusCode), url);
      const member = await send('GET', url, { cookie: admin });
      assert.equal(member.statusCode, 404, url);
    }
  });

  it('a restricted workbench role is refused on every spelling of a role-restricted route', async () => {
    await sameDecision('POST', `/api/projects/${projectA}/members`, 403, { cookie: dev, payload: {} });
    await sameDecision('POST', `/api/projects/${projectA}/endpoints/${endpointA}/ui-library`, 403, { cookie: dev, payload: {} });
    await sameDecision('PUT', `/api/projects/${projectA}/status-configs`, 403, { cookie: dev, payload: {} });
    await sameDecision('GET', '/api/audit-logs', 403, { cookie: dev });
    // Unrestricted reads stay open to the same account.
    await sameDecision('GET', `/api/projects/${projectA}/endpoints/${endpointA}/ui-library`, 200, { cookie: dev });
  });

  it('a project-scoped account cannot reach another project by re-spelling its URL', async () => {
    const denied = await sameDecision('GET', `/api/projects/${projectB}/requirements`, 'canonical', { cookie: scoped });
    assert.ok(denied === 403 || denied === 404, `expected scope refusal, got ${denied}`);
    await sameDecision('GET', `/api/projects/${projectA}/requirements`, 200, { cookie: scoped });
  });

  it('a guest link only reaches guest-readable routes', async () => {
    await sameDecision('GET', `/api/projects/${projectA}/members`, 401, { cookie: guest });
    await sameDecision('POST', `/api/projects/${projectA}/verdicts`, 401, { cookie: guest, payload: {} });
    // Off the review host a guest cookie is no identity at all; on it, the guest reads review data.
    await sameDecision('GET', `/api/projects/${projectA}/review-data`, 401, { cookie: guest });
    await sameDecision('GET', `/api/projects/${projectA}/review-data`, 200, { cookie: guest, host: reviewHost });
  });

  it('the review host hides non-review routes and other projects on every spelling', async () => {
    const opts = { host: reviewHost, cookie: guest };
    await sameDecision('GET', '/api/projects', 404, opts);
    await sameDecision('GET', `/api/projects/${projectA}/members`, 404, opts);
    await sameDecision('GET', `/api/projects/${projectB}/review-data`, 404, opts);
    await sameDecision('GET', `/api/projects/${projectA}/review-data`, 200, opts);
  });

  it('cross-origin cookie requests are refused on every spelling of the workbench API', async () => {
    await sameDecision('POST', '/api/projects', 403, { cookie: admin, origin: 'https://evil.example', payload: { name: 'x', slug: 'x-2161' } });
  });

  it('project assets refuse non-canonical file paths that would dodge the page-scope check', async () => {
    for (const rel of ['%2E/pages/pg_x/index.html', 'pages//pg_x/index.html', 'pages/%2E/pg_x/index.html']) {
      const res = await send('GET', `/project-assets/alpha-2161/${rel}`, { host: reviewHost, cookie: guest });
      assert.ok(res.statusCode === 400 || res.statusCode === 404, `${rel} → ${res.statusCode} ${res.body}`);
    }
    // Case variants of the reserved directories are refused outright (case-insensitive volumes).
    for (const rel of ['Pages/pg_x/index.html', 'PAGES/pg_x/index.html', '__REVIEW/snap/pages/pg_x/index.html']) {
      const res = await send('GET', `/project-assets/alpha-2161/${rel}`, { host: reviewHost, cookie: guest });
      assert.equal(res.statusCode, 400, `${rel} → ${res.statusCode} ${res.body}`);
    }
  });

  it('routedPath rebuilds the matched pattern and keeps encoded slashes inside a param', () => {
    assert.equal(
      routedPath({ url: '/%61pi/projects/a%2Fb/%6Dembers?x=1', routeOptions: { url: '/api/projects/:id/members' }, params: { id: 'a/b' } }),
      '/api/projects/a%2Fb/members'
    );
    assert.equal(
      routedPath({ url: '/project-assets/s/x/y.png', routeOptions: { url: '/project-assets/:projectSlug/*' }, params: { projectSlug: 's', '*': 'x/y.png' } }),
      '/project-assets/s/x/y.png'
    );
    assert.equal(routedPath({ url: '/nope?q=1' }), '/nope');
  });

  it('no guard in src reads the raw request URL for a path decision', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(src);
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(src, file);
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/\b(?:request|req)\.(?:raw\.)?url\b/.test(line)) return;
        const statement = line.trim();
        const context = lines.slice(Math.max(0, i - 8), i).join('\n');
        if (rel === 'modules/isolation/route-policy.ts' &&
          /export function routedPath\([^\n]+\n\s*const pattern = request\.routeOptions\?\.url;$/.test(context) &&
          statement === "if (!pattern) return request.url.split('?')[0] ?? request.url;") return;
        if (rel === 'modules/isolation/request-authorization.ts' && /function readDevToken/.test(context) && (
          statement === "const qIdx = request.url.indexOf('?');" ||
          statement === "return (new URLSearchParams(request.url.slice(qIdx + 1)).get('token') ?? '').trim();"
        )) return;
        if (rel === 'app.ts' && /setNotFoundHandler/.test(context) && statement === "const path = request.url.split('?')[0];") return;
        // Logging only: the URL is redacted for the log line and never decides access.
        if (rel === 'app.ts' && /logRequestUrl\((?:req\.raw\.url \?\? ''(?:, req\.routeOptions\?\.url)?|request\.url)\)/.test(statement)) return;
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    assert.deepEqual(offenders, [], 'decide on routedPath(request), not request.url');
  });
});
