import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { parseSync } from 'rolldown/utils';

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

// Unchecked JSON.parse property reads:
// 1) Direct non-optional property/element reads on JSON.parse(...) (e.g. JSON.parse(raw).title).
// 2) Object-typed variables assigned from JSON.parse(...) that read a property without a null/object guard.
// Pass-through variables that never read a property (like webhook/ops payloads) need no exemption at all;
// existing internal-data direct reads are narrowed to exact call sites (never whole-file exemptions).
const DIRECT_JSON_PARSE_ACCESS_CALL_SITES = new Set([
  "db/recovery-files.ts:JSON.parse(String(latest.files)).some",
  "modules/domain-provisioning/routes.ts:(JSON.parse(challengeRes.body) as { challenge?: unknown }).challenge",
  "modules/lifecycle/research-decisions.ts:JSON.parse(order.submission_json || '{}').receipt",
  "modules/requirements/outcome-measurements.ts:(JSON.parse(String(r.targets)) as { id: string }[]).map",
  "modules/rule-evaluation/method-replays.ts:JSON.parse(row.criteria).length",
  "modules/work-orders/brief/brief-versions.ts:JSON.parse(gunzipSync(row.variants!).toString('utf8'))[variantKey(!!options.access.allowedRequirementIds, options.access.canViewPrd !== false)]",
  "modules/work-orders/brief/brief-versions.ts:(JSON.parse(row.basis) as Contract)['资料内容']",
  "modules/work-orders/brief/brief-versions.ts:(JSON.parse(row.basis) as Contract)['验收条件']",
  "modules/work-orders/brief/brief-versions.ts:JSON.parse(gunzipSync(row.variants!).toString('utf8'))[variantKey(restricted, prd)]",
  "modules/work-orders/brief/brief-versions.ts:JSON.parse(wo.submission_json || '{}').receipt",
  "modules/work-orders/criterion-review.ts:JSON.parse(row.source_hash)[source]",
  "modules/work-orders/criterion-review.ts:JSON.parse(wo.submission_json || '{}').receipt",
  "modules/work-orders/criterion-review.ts:(JSON.parse(row.items) as CriterionReviewItem[]).some",
  "modules/work-orders/replay-receipts.ts:JSON.parse(wo.submission_json || '{}').receipt",
  "modules/work-orders/step-executions.ts:(JSON.parse(String(row.record)) as StepAttempt).outcome",
  "version.ts:JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version",
]);

function findUncheckedJsonPropertyReads(filename: string, text: string): string[] {
  if (!text.includes('JSON.parse')) return [];
  const ast = parseSync(filename, text).program as unknown as Record<string, unknown>;
  const unwrap = (n: any): any => {
    while (n && (n.type === 'TSAsExpression' || n.type === 'TSTypeAssertion' || n.type === 'TSNonNullExpression' || n.type === 'ParenthesizedExpression')) {
      n = n.expression;
    }
    return n;
  };
  const isJsonParse = (n: any): boolean => {
    const u = unwrap(n);
    return u?.type === 'CallExpression' &&
      u.callee?.type === 'MemberExpression' &&
      u.callee.object?.type === 'Identifier' && u.callee.object.name === 'JSON' &&
      u.callee.property?.type === 'Identifier' && u.callee.property.name === 'parse';
  };
  const hasGuard = (scopeText: string, name: string): boolean => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [
      new RegExp(`typeof\\s+${esc}\\s*[!=]==\\s*['"]object['"]`),
      new RegExp(`isPlainObject\\(\\s*${esc}\\s*\\)`),
      new RegExp(`Array\\.isArray\\(\\s*${esc}\\s*\\)`),
      new RegExp(`if\\s*\\(\\s*!${esc}\\b`),
      new RegExp(`if\\s*\\(\\s*${esc}\\s*&&`),
      new RegExp(`${esc}\\s*&&\\s*typeof\\s+${esc}`),
      new RegExp(`${esc}\\s*[!=]==?\\s*null`),
    ].some(re => re.test(scopeText));
  };
  const walkAst = (node: any, fn: (n: any, parents: any[]) => void, parents: any[] = []) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.type === 'string') fn(node, parents);
    const next = typeof node.type === 'string' ? [...parents, node] : parents;
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'type') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) walkAst(item, fn, next);
      } else if (val && typeof val === 'object') {
        walkAst(val, fn, next);
      }
    }
  };

  const hits: string[] = [];
  walkAst(ast, (node, parents) => {
    // 1. Direct non-optional property/element access on JSON.parse(...)
    if (node.type === 'MemberExpression' && !node.optional && isJsonParse(node.object)) {
      hits.push(text.slice(node.start, node.end));
    }
    // 2. Object-typed variable assigned from JSON.parse(...) and later read via non-optional property access without guard
    if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left?.type === 'Identifier' && isJsonParse(node.right)) {
      const varName = node.left.name as string;
      const fnScope = [...parents].reverse().find(p =>
        p.type === 'FunctionDeclaration' || p.type === 'FunctionExpression' || p.type === 'ArrowFunctionExpression' || p.type === 'Program'
      ) ?? ast;
      const scopeText = text.slice(fnScope.start, fnScope.end);
      const declRe = new RegExp(`(?:let|const)\\s+${varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*(?:Record<string,\\s*unknown>|\\{[^=]{0,160}\\})\\s*=\\s*\\{\\}`);
      if (declRe.test(scopeText) && !hasGuard(scopeText, varName)) {
        let reported = false;
        walkAst(fnScope, (n) => {
          if (reported) return;
          if (n.type === 'MemberExpression' && !n.optional && unwrap(n.object)?.type === 'Identifier' && unwrap(n.object).name === varName) {
            hits.push(text.slice(n.start, n.end));
            reported = true;
          }
        });
      }
    }
  });
  return hits;
}

it('unchecked JSON.parse property-access check catches direct and unguarded reads while allowing checked or pass-through code', () => {
  assert.deepEqual(findUncheckedJsonPropertyReads('a.ts', 'const t = JSON.parse(raw).title;'), ['JSON.parse(raw).title']);
  assert.deepEqual(findUncheckedJsonPropertyReads('a.ts', 'const t = (JSON.parse(raw) as { title: string }).title;'), ['(JSON.parse(raw) as { title: string }).title']);
  assert.deepEqual(findUncheckedJsonPropertyReads('a.ts', 'const t = JSON.parse(raw)?.title;'), []);
  assert.deepEqual(
    findUncheckedJsonPropertyReads('a.ts', 'function f(raw: string) { let x: Record<string, unknown> = {}; try { x = JSON.parse(raw); } catch {} return x.title; }'),
    ['x.title']
  );
  assert.deepEqual(
    findUncheckedJsonPropertyReads('a.ts', 'function f(raw: string) { let x: Record<string, unknown> = {}; try { x = JSON.parse(raw); } catch {} if (x && typeof x === "object") return x.title; }'),
    []
  );
  assert.deepEqual(
    findUncheckedJsonPropertyReads('a.ts', 'function f(raw: string) { let payload: Record<string, unknown> = {}; try { payload = JSON.parse(raw); } catch {} return { payload }; }'),
    []
  );
});

it('server code does not read unchecked properties off JSON.parse results', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      for (const expr of findUncheckedJsonPropertyReads(path, readFileSync(path, 'utf8'))) {
        const key = `${rel}:${expr}`;
        if (!DIRECT_JSON_PARSE_ACCESS_CALL_SITES.has(key)) offenders.push(key);
      }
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
