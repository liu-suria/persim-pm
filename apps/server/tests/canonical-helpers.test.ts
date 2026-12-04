import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// Each shared helper has one home. A local copy, a renamed alias or a forwarding wrapper elsewhere
// brings back the drift removed here: a same-named safeParseJson that meant parseJsonOr, three names
// for one JSON parser, project lookups that each returned a different subset of the row.
const HOMES: Record<string, string> = {
  resolveProject: '',
  resolveActiveProject: 'apps/server/src/utils/primitives.ts',
  isPlainObject: 'apps/server/src/utils/primitives.ts',
  hasColumn: 'apps/server/src/db/migrations/helpers.ts',
  safeParseJson: 'apps/server/src/utils/json.ts',
  parseJsonOr: 'apps/server/src/utils/json.ts',
  parseJsonObject: 'apps/server/src/utils/json.ts',
  parseJsonArray: 'apps/server/src/utils/json.ts',
  parseJsonStringArray: 'apps/server/src/utils/json.ts',
  safeJsonParse: '',
};

// "Parse JSON, keep it only if it is a plain object, else {}" is parseJsonObject. These files still check
// the object shape by hand for a different reason: they also accept a bare string, tell a decrypt failure
// apart from bad JSON, or skip the row when parsing fails.
const OBJECT_SHAPE_EXCEPTIONS = new Set([
  'utils/json.ts',
  'utils/primitives.ts', // isPlainObject, the type guard for values that are already parsed
  'modules/ui-library/library-store.ts', // parseJson picks array or object by the fallback's shape
  'modules/work-orders/attachments-and-polish.ts',
  'modules/work-orders/brief/work-order-brief.ts',
  'modules/builtin-ai/completion-response.ts',
  'modules/drafts/routes.ts',
  'modules/search/query.ts',
  'modules/knowledge/knowledge-service.ts',
]);
it('server code parses JSON objects with parseJsonObject', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const shape = /typeof (\w+) === 'object' && !Array\.isArray\(\1\)/;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      const text = readFileSync(path, 'utf8');
      if (!OBJECT_SHAPE_EXCEPTIONS.has(rel) && /JSON\.parse|safeParseJson|parseJsonOr/.test(text) && shape.test(text)) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// The other half of the same drift: parse into an object-typed variable with no shape check at all.
// A stored `null` (or an array) then reaches property reads, and one such row failed a whole review
// payload. Read such values with parseJsonObject. These pass the parsed value on unchanged (an outbound
// webhook body, the ops audit list), so normalising it to {} would change what they send.
const UNCHECKED_PARSE_EXCEPTIONS = new Set([
  'modules/system/webhooks-and-updates.ts',
  'modules/ops/routes.ts',
]);
it('server code does not assign an unchecked JSON.parse result to an object-typed variable', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const unchecked = /(?:let|const) (\w+): (?:Record<string, unknown>|\{[^=]{0,160}\}) = \{\};\s*try \{\s*\1 = JSON\.parse\(/;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      if (!UNCHECKED_PARSE_EXCEPTIONS.has(rel) && unchecked.test(readFileSync(path, 'utf8'))) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

it('shared server helpers are defined, aliased and re-exported only in their home', () => {
  const repo = join(import.meta.dirname, '../../..');
  const offenders: string[] = [];
  const names = Object.keys(HOMES).join('|');
  const definition = new RegExp(`(?:function|const|let)\\s+(${names})\\b|\\bas\\s+(${names})\\b|=\\s*(parseJsonOr|safeParseJson)\\s*;`, 'g');
  const forwarding = /export\s*\{[^}]*\}\s*from\s*'[^']*utils\/json\.js'/;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(repo.length + 1);
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(definition)) {
        const helper = m[1] ?? m[2] ?? m[3];
        if (HOMES[helper] !== rel) offenders.push(`${rel}: ${m[0]}`);
      }
      if (rel !== 'apps/server/src/utils/primitives.ts' && forwarding.test(text)) offenders.push(`${rel}: re-exports utils/json`);
    }
  };
  walk(join(repo, 'apps/server/src'));
  assert.deepEqual(offenders, []);
});

// A module that re-exports another module's names gives callers two import paths for one thing;
// renames then miss one of them and the domain graph shows an edge that does not exist. The only
// facades are primitives.ts, which AGENTS.md names as the entry for JSON parsing, and the UI library's
// service.ts, the one public surface other domains use for that domain's split store/publication files.
const FACADES = new Set(['utils/primitives.ts', 'modules/ui-library/service.ts']);
it('server modules do not forward exports from other modules', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const forward = /^export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+'[^']+'/gm;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      if (FACADES.has(rel)) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(forward)) offenders.push(`${rel}: ${m[0]}`);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// Content digests are compared across modules (snapshot manifests, page assets, recovery and archive
// files), so a one-shot hex SHA-256 goes through utils/ids.ts sha256. Streaming hashes that feed
// several chunks stay with createHash; proto-sync-script.ts is source text shipped to a client.
it('one-shot hex SHA-256 digests use utils/ids sha256', () => {
  const root = join(import.meta.dirname, '../src');
  const allowed = new Set(['utils/ids.ts', 'modules/review/proto-sync-script.ts']);
  const oneShot = /createHash\('sha256'\)\s*\.update\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.digest\('hex'\)/g;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (!name.endsWith('.ts') || allowed.has(rel)) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(oneShot)) offenders.push(`${rel}: ${m[0]}`);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// A row read by id comes from its loader next to the row type; callers no longer repeat the query
// and the type assertion (19 work-order, 9 annotation and 8 dev-issue copies before). Lists and project-scoped lookups are other queries.
it('work orders, annotations and dev issues are read by id through their loaders', () => {
  const root = join(import.meta.dirname, '../src');
  const homes: Record<string, string> = {
    work_orders: 'modules/work-order-model/work-order-pipeline.ts', // loadWorkOrder
    annotations: 'modules/work-order-model/work-order-pipeline.ts', // loadAnnotation
    dev_issues: 'modules/dev-collab/contract-service.ts', // loadDevIssue
  };
  const byId = /SELECT \* FROM (work_orders|annotations|dev_issues) WHERE id\s*=\s*\?['`]/g;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (!name.endsWith('.ts')) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(byId)) if (homes[m[1]!] !== rel) offenders.push(`${rel}: ${m[1]}`);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// "This live requirement belongs to this project" is utils/primitives requirementInProject(db, projectId, requirementId):
// 18 copies wrote the two ids in either order. review/content-routes.ts keeps its query because it
// needs a row that the snapshot branch also supplies.
it('requirement membership checks use requirementInProject', () => {
  const root = join(import.meta.dirname, '../src');
  const allowed = new Set(['utils/primitives.ts', 'modules/review/content-routes.ts']);
  const check = /SELECT (?:id|1) FROM requirements WHERE (?:id\s*=\s*\? AND project_id\s*=\s*\?|project_id\s*=\s*\? AND id\s*=\s*\?) AND deleted_at IS NULL['`]/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (name.endsWith('.ts') && !allowed.has(rel) && check.test(readFileSync(path, 'utf8'))) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

it('parseJsonObject keeps only plain objects', async () => {
  const { parseJsonObject } = await import('../src/utils/json.js');
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  for (const raw of [null, undefined, '', '  ', 'not json', '[1]', '"text"', '3', 'null', 42]) {
    assert.deepEqual(parseJsonObject(raw), {}, String(raw));
  }
});

// "Now" as an ISO string is nowIso (utils/ids.ts), so tests and clocks have one place to hook.
// proto-sync-script.ts is the source text of a script that runs on the developer's machine.
it('server code takes the current ISO time from nowIso', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (!name.endsWith('.ts') || rel === 'utils/ids.ts' || rel === 'modules/review/proto-sync-script.ts') continue;
      if (/new Date\(\)\.toISOString\(\)/.test(readFileSync(path, 'utf8'))) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

// Developer tokens have one format, hash and display prefix: mintDevToken.
it('developer tokens are minted only by mintDevToken', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (name.endsWith('.ts') && rel !== 'modules/project-config/dev-token-mint.ts' && readFileSync(path, 'utf8').includes('suria_dev_')) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

it('mintDevToken stores the hash and the 18-character display prefix', async () => {
  const { mintDevToken } = await import('../src/modules/project-config/dev-token-mint.js');
  const { sha256 } = await import('../src/utils/ids.js');
  const a = mintDevToken(), b = mintDevToken();
  assert.match(a.rawToken, /^suria_dev_[0-9a-f]{48}$/);
  assert.equal(a.tokenHash, sha256(a.rawToken));
  assert.equal(a.tokenPrefix, a.rawToken.slice(0, 18));
  assert.match(a.id, /^dtk_/);
  assert.notEqual(a.rawToken, b.rawToken);
});

it('parseJsonStringArray refuses an item that cannot become text instead of dropping the whole list', async () => {
  const { parseJsonStringArray } = await import('../src/utils/json.js');
  assert.throws(() => parseJsonStringArray('["req_other",{"toString":0}]'), TypeError);
  assert.deepEqual(parseJsonStringArray('[" a ","a","b"]'), ['a', 'b']);
});

it('one bad stored row does not break the endpoint or template lists', async () => {
  const { mapEndpointRow } = await import('../src/modules/project-config/endpoint-mapper.js');
  const { createApp } = await import('../src/app.js');
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const endpoint = (menu: string) => mapEndpointRow({ id: 'e', project_id: 'p', name: 'n', kind: 'mobile', menu_paths_json: menu } as never);
    assert.deepEqual(endpoint('[{"toString":0}]').presetMenuPaths, []);
    assert.deepEqual(endpoint('[" /a ","/a"]').presetMenuPaths, ['/a']);
    const insert = app.db.prepare(`INSERT INTO prototype_templates(id,slug,name,design_tokens_json,updated_at) VALUES (?,?,?,?,?)`);
    insert.run('t_bad', 't-bad', 'bad', '{"color":{"toString":0}}', 't');
    insert.run('t_arr', 't-arr', 'arr', '[]', 't');
    insert.run('t_ok', 't-ok', 'ok', '{"color":"#000"}', 't');
    const res = await app.inject({ method: 'GET', url: '/api/prototype-templates' });
    assert.equal(res.statusCode, 200);
    const byId = Object.fromEntries((res.json().templates as Array<{ id: string; designTokens: unknown }>).map(t => [t.id, t.designTokens]));
    assert.deepEqual(byId.t_bad, {});
    assert.deepEqual(byId.t_arr, {});
    assert.deepEqual(byId.t_ok, { color: '#000' });
    const { handleGetPrototypeTemplate } = await import('../src/modules/mcp/handlers/context-refs-handler.js');
    const mcpRes = handleGetPrototypeTemplate({ db: app.db } as never, { templateId: 't_arr' });
    assert.deepEqual(JSON.parse(mcpRes.content[0]!.text).template.designTokens, {});
  } finally { await app.close(); }
});

// Who is looking at a review page (workbench account or project member) is decided by resolveReviewActor.
// A file that reads both credentials is deciding it again, as /api/site-context once did, and drifted:
// the page showed permissions the server did not enforce. Only these may read both, each for its own
// reason; anything else asks resolveReviewActor.
const BOTH_IDENTITY_READERS = new Set([
  'modules/review-access/review-actor.ts', // the one resolver
  'modules/isolation/request-authorization.ts', // the route gate: may this request reach the handler at all
  'modules/favicon/routes.ts', // serves a project's icon to anyone signed in to it, either way
]);
it('only resolveReviewActor decides between a workbench session and a member credential', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      const text = readFileSync(path, 'utf8');
      if (/\bresolveSessionUser\(/.test(text) && /\b(verifyMemberCookie|activeMemberSession)\(/.test(text) && !BOTH_IDENTITY_READERS.has(rel)) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
