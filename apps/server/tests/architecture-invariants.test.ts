import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { findDuplicateBodies } from '../../../tools/architecture/duplicate-bodies.mjs';
import { domainCycleViolations } from '../../../tools/architecture/domain-cycles.mjs';
import { analyzeModules } from '../../../tools/architecture/graph.mjs';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkTsFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Shrinking legacy allowlist of files > 900 LOC.
 * New files MUST stay <= 900 LOC; as legacy files are decomposed, remove them from this set.
 */
const LEGACY_OVER_900_LOC = new Set<string>([]);

test('architecture invariants: Agent docs, domain registry & shared primitives exist', () => {
  for (const rel of [
    'ARCHITECTURE.md',
    'AGENTS.md',
    'apps/server/src/modules/registry.ts',
    'apps/server/src/utils/system-settings.ts',
    'apps/server/src/utils/primitives.ts'
  ]) {
    assert.ok(existsSync(join(REPO_ROOT, rel)), `Missing required architecture file: ${rel}`);
  }
  const appSource = readFileSync(join(REPO_ROOT, 'apps/server/src/app.ts'), 'utf8');
  assert.ok(appSource.includes('registerCoreDomainModules'), 'app.ts must delegate to registerCoreDomainModules');
  assert.ok(appSource.includes('registerIntegrationDomainModules'), 'app.ts must delegate to registerIntegrationDomainModules');
});

test('architecture ratchet: no new source files exceed 900 LOC', () => {
  const roots = [
    join(REPO_ROOT, 'apps/server/src'),
    join(REPO_ROOT, 'apps/web/src'),
    join(REPO_ROOT, 'packages/shared/src')
  ];
  const violations: string[] = [];
  for (const root of roots) {
    for (const file of walkTsFiles(root)) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      const lines = readFileSync(file, 'utf8').split('\n').length;
      if (lines > 900 && !LEGACY_OVER_900_LOC.has(rel)) {
        violations.push(`${rel} (${lines} lines)`);
      }
    }
  }
  for (const rel of LEGACY_OVER_900_LOC) {
    const file = join(REPO_ROOT, rel);
    assert.ok(existsSync(file) && readFileSync(file, 'utf8').split('\n').length > 900, `Remove obsolete LOC exemption: ${rel}`);
  }
  assert.deepEqual(
    violations,
    [],
    `New files > 900 LOC detected — decompose into smaller cohesive modules:\n${violations.join('\n')}`
  );
});

test('architecture ratchet: server table and trigger definitions belong in src/db', () => {
  const root = join(REPO_ROOT, 'apps/server/src');
  const violations: string[] = [];
  for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const rel = path.replace(/\\/g, '/');
    const file = join(root, path);
    if (rel.startsWith('db/') || !statSync(file).isFile()) continue;
    let source = readFileSync(file, 'utf8');
    if (rel === 'modules/system/recovery-routes.ts') {
      source = source.replace('CREATE TABLE IF NOT EXISTS suria_redacted_export(format_version INTEGER);', '');
    }
    if (/\bCREATE\s+(?:(?:TEMP(?:ORARY)?|VIRTUAL)\s+)?TABLE\b/i.test(source)) violations.push(rel);
    // Persistent triggers too: a database opened with initSchema alone must enforce the same rules.
    // TEMP triggers depend on per-connection SQL functions and stay with the code that registers them.
    if (/\bCREATE\s+TRIGGER\b/i.test(source)) violations.push(`${rel} (trigger)`);
  }
  assert.deepEqual(violations, []);
});

test('architecture ratchet: no new direct system_settings SQL outside utils/system-settings.ts', () => {
  const files = walkTsFiles(join(REPO_ROOT, 'apps/server/src'));
  const violations: string[] = [];
  for (const file of files) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/server/src/utils/system-settings.ts') continue;
    const src = readFileSync(file, 'utf8');
    if (/\b(?:FROM|INTO|UPDATE)\s+(?:(?:main|temp)\.)?["`\[]?system_settings\b/i.test(src)) {
      violations.push(rel);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Direct system_settings SQL outside utils/system-settings.ts:\n${violations.join('\n')}`
  );
});

test('architecture ratchet: module-level server caches use utils/bounded-cache.ts', () => {
  // Hand-written Map caches each re-implemented recency and byte accounting (one double-counted
  // the evicted size of a stale entry). Process-wide caches must be bounded by the one primitive.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const src = readFileSync(file, 'utf8');
    for (const match of src.matchAll(/^(?:export\s+)?(?:const|let)\s+(\w*cache\w*)\s*(?::[^=\n]+)?=\s*new\s+Map\b/gim)) {
      violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/') + ' ' + match[1]);
    }
  }
  assert.deepEqual(violations, [], `Use BoundedCache for module-level caches:\n${violations.join('\n')}`);
});

test('architecture ratchet: server configuration is read through config/env.ts', () => {
  // Each module used to read its own alias of a setting (three precedence orders for the signing
  // secret). ENV_ALIASES is now the one table; only src/config may touch process.env.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel.startsWith('apps/server/src/config/')) continue;
    // Source text of the standalone sync script handed to developers; it runs on their machine.
    if (rel === 'apps/server/src/modules/review/proto-sync-script.ts') continue;
    if (/\bprocess\.env\b/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Read settings with envSetting() from config/env.ts:\n${violations.join('\n')}`);
});

test('architecture ratchet: prototype asset roots come from utils/assets-root.ts', () => {
  // ai-governance once derived its own root, which for in-memory databases pointed into the
  // repository's data/assets instead of the per-process temp folder.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/server/src/utils/assets-root.ts') continue;
    if (/['"]data['"],\s*['"]assets['"]|\),\s*['"]assets['"]\)/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use resolveAssetsRootDir:\n${violations.join('\n')}`);
});

test('architecture ratchet: shared web layers do not import pages or the review site', () => {
  // components, lib, hooks and layouts sit below the workbench pages and the review site; a shared
  // component that imported a page constant or panel made the two depend on each other.
  const violations: string[] = [];
  for (const layer of ['components', 'lib', 'hooks', 'layouts']) {
    for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src', layer))) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/from '((?:\.\.\/)+)(pages|review-site)\//g)) {
        violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/') + ' -> ' + m[2]);
      }
    }
  }
  assert.deepEqual(violations, [], `Move the shared piece down or the importer up:\n${violations.join('\n')}`);
});

test('architecture ratchet: built-in review statuses and their aliases are defined once in @persim/shared', () => {
  // The server defaults and the review site each kept the thirteen built-in statuses and the
  // thirty legacy aliases; they had to be edited in lockstep.
  const violations: string[] = [];
  for (const root of ['apps/web/src', 'apps/server/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, root))) {
      const src = readFileSync(file, 'utf8');
      if (/label: '梳理中'|ready_for_qa: 'queued'/.test(src)) violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(violations, [], `Use BUILTIN_*_STATUS_ITEMS / REVIEW_STATUS_ALIASES:\n${violations.join('\n')}`);
});

test('architecture ratchet: work-order status names come from @persim/shared', () => {
  const violations: string[] = [];
  for (const root of ['apps/web/src', 'apps/server/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, root))) {
      if (readFileSync(file, 'utf8').includes("'AI 执行中'")) violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(violations, [], `Use workOrderStatusLabel / WORK_ORDER_STATUS_LABELS:\n${violations.join('\n')}`);
});

// A private time or size formatter: a function, or a variable holding one, named format*/fmt*
// ...Date/Time/Timestamp/Bytes/Size, at any indentation. A variable holding a result is fine.
const PRIVATE_FORMATTER = /\b(?:function\s+((?:format|fmt)\w*(?:Date|Time|Timestamp|Bytes|Size)\w*)\s*[(<]|(?:const|let|var)\s+((?:format|fmt)\w*(?:Date|Time|Timestamp|Bytes|Size)\w*)\s*(?::(?:[^=\n]|=>)+)?=\s*(?:async\s+)?(?:function\b|\([^)\n]*\)\s*(?::[^=\n]+)?=>|\w+\s*=>))/g;
// Byte-size arithmetic: a parenthesised division by 1024 whose result is rounded for display.
// (Regex checks, since TypeScript 7 has no JS API: a formatter named inside a string literal also counts.)
const INLINE_BYTE_SIZE = /\/\s*\(?\s*1024\b[^;\n,]*\)\s*\.toFixed\(/;

test('architecture ratchet: the size and time formatter checks match what they should', () => {
  const formatters = (src: string) => [...src.matchAll(PRIVATE_FORMATTER)].map(m => m[1] ?? m[2]);
  assert.deepEqual(formatters('  const fmtBytes = (n: number) => n + " B";'), ['fmtBytes']);
  assert.deepEqual(formatters('function formatSize(n) {'), ['formatSize']);
  assert.deepEqual(formatters('    const formatDate = function (d) {'), ['formatDate']);
  assert.deepEqual(formatters('export const fmtTime = async (t: number): Promise<string> => x;'), ['fmtTime']);
  assert.deepEqual(formatters('const formattedSize = formatBytes(file.size);'), []);
  assert.deepEqual(formatters('const formatTimeLabel = formatTimestamp(at);'), []);
  assert.deepEqual(formatters("const fmtBytes: (n: number) => string = n => n + ' B';"), ['fmtBytes']);
  assert.deepEqual(formatters('const fmtDate: Formatter = (d) => d;'), ['fmtDate']);
  assert.equal(INLINE_BYTE_SIZE.test("const label = (bytes/1024).toFixed(1) + ' KB';"), true);
  assert.equal(INLINE_BYTE_SIZE.test('`${(n / (1024 * 1024)).toFixed(1)} MB`'), true);
  assert.equal(INLINE_BYTE_SIZE.test('const scale = width / 1024;\nconst label = latency.toFixed(1);'), false);
  assert.equal(INLINE_BYTE_SIZE.test('if (file.size > 512 * 1024) throw new Error("x");'), false);
  assert.equal(INLINE_BYTE_SIZE.test("(bytes / 1024)\n    .toFixed(1) + ' KB'"), true);
  assert.equal(INLINE_BYTE_SIZE.test('[width / 1024, latency.toFixed(1)]'), false);
});

test('architecture ratchet: times and sizes are displayed through lib/format.ts', () => {
  // About seventy displays used eight different formats. lib/format.ts owns the four time rules
  // (timestamp, date, precise time, relative time) and the byte-size rule, after three size
  // formatters disagreed on units and spacing; numbers may still use toLocaleString.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/web/src/lib/format.ts') continue;
    const src = readFileSync(file, 'utf8');
    if (/new Date\([^)]*\)\.toLocale|\.toLocale(Date|Time)String\(/.test(src)) violations.push(rel + ': Date#toLocale*String');
    for (const m of src.matchAll(PRIVATE_FORMATTER)) violations.push(rel + ': private formatter ' + (m[1] ?? m[2]));
    if (INLINE_BYTE_SIZE.test(src)) violations.push(rel + ': inline byte-size arithmetic');
  }
  assert.deepEqual(violations, [], `Use formatTimestamp, formatDate, formatPreciseTime, formatRelativeTime or formatBytes:\n${violations.join('\n')}`);
});

// A hand-written workbench role group: an array of exactly admin, pm and optional later workbench
// roles, a role compared against admin and then pm, or the full role union typed out again.
const HAND_WRITTEN_ROLE_GROUP = /\[\s*'(?:admin|pm)'\s*,\s*'(?:admin|pm)'\s*(?:,\s*'(?:designer|dev|reviewer)'\s*)*\]\.(?:includes|some)\(|new Set\(\[\s*'(?:admin|pm)'\s*,\s*'(?:admin|pm)'\s*(?:,\s*'(?:designer|dev|reviewer)'\s*)*\]|readonly \w+\[\] = \[\s*'(?:admin|pm)'\s*,\s*'(?:admin|pm)'\s*(?:,\s*'(?:designer|dev|reviewer)'\s*)*\]|[!=]== '(admin|pm)' (?:\|\||&&) [\w.?]+ [!=]== '(?!\1)(?:admin|pm)'|'admin' \| 'pm' \| 'designer'/;

test('architecture ratchet: role groups come from @persim/shared roles', () => {
  // The manager check (admin or pm) was written by hand in fourteen places across server and
  // web, the full role list in four, next to a CONFIG_ADMINS constant few of them used.
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("if (!['admin', 'pm'].includes(user.role))"), true);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("return role === 'admin' || role === 'pm';"), true);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("const x = new Set(['admin', 'pm', 'designer']);"), true);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("if (role && role !== 'admin' && role !== 'pm') deny();"), true);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("['pm','admin'].includes(request.workbenchRole)"), true);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("if (user.role !== 'admin' && !(projectId && user.role === 'pm'))"), false);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("if (existing.role === 'admin' && body.role !== 'admin' && last)"), false);
  // Default notification recipients are member-role data, not a check.
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("    accepting: ['pm', 'admin'],"), false);
  // Member roles are another list; SQL CHECK constraints are the schema itself.
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("['admin', 'pm', 'designer', 'fullstack', 'qa'].includes(r)"), false);
  assert.equal(HAND_WRITTEN_ROLE_GROUP.test("CHECK (role IN ('admin', 'pm', 'designer', 'dev', 'reviewer'))"), false);
  const violations: string[] = [];
  for (const root of ['apps/server/src', 'apps/web/src', 'packages/shared/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, root))) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      if (rel === 'packages/shared/src/roles.ts') continue;
      if (HAND_WRITTEN_ROLE_GROUP.test(readFileSync(file, 'utf8'))) violations.push(rel);
    }
  }
  assert.deepEqual(violations, [], `Use isConfigAdmin, isProductEditor, CONFIG_ADMINS, WORKBENCH_ROLES… from @persim/shared:\n${violations.join('\n')}`);
});

test('architecture ratchet: role names people see come from lib/labels.ts', () => {
  // Member role names were written in three places and workbench role names in three more,
  // disagreeing (设计 / 设计师, 评审 / 评审员, 研发工程师 / 全栈研发).
  const ROLE_NAME = /'(?:项目管理员|UI\/UX 设计师|全栈研发|前端研发|后端研发|测试工程师|客户 \/ 业务方|设计师|评审员|产品经理)'/;
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/web/src/lib/labels.ts') continue;
    if (ROLE_NAME.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use workbenchRoleLabel / memberRoleLabel:\n${violations.join('\n')}`);
});

test('architecture ratchet: browser files are read through lib/files.ts', () => {
  // Five hand-written FileReader copies disagreed on read errors (two ignored them).
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/web/src/lib/files.ts') continue;
    if (/\bnew FileReader\(/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use readFileAsDataUrl / readFileAsBase64:\n${violations.join('\n')}`);
});

test('architecture ratchet: clipboard writes and file saves go through their helpers', () => {
  // Twenty direct clipboard calls skipped the fallback copy; several downloads revoked their
  // object URL right after the click, which some browsers turn into a failed download.
  const owners: Record<string, RegExp> = {
    'apps/web/src/lib/clipboard.ts': /navigator\.clipboard/,
    'apps/web/src/lib/download.ts': /URL\.createObjectURL\(/,
    // Opens the generated spec pack in a tab for printing; nothing is downloaded.
    'apps/web/src/pages/review-delivery/SpecPackTab.tsx': /URL\.createObjectURL\(/,
  };
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');
    for (const [label, pattern] of [['navigator.clipboard', /navigator\.clipboard/], ['URL.createObjectURL', /URL\.createObjectURL\(/]] as const) {
      if (pattern.test(src) && !(owners[rel] && owners[rel].source === pattern.source)) violations.push(`${rel}: ${label}`);
    }
  }
  assert.deepEqual(violations, [], `Use copyText / copyRichText (lib/clipboard.ts) and saveBlob / saveTextFile (lib/download.ts):\n${violations.join('\n')}`);
});

test('architecture ratchet: browser storage goes through lib/storage.ts', () => {
  // Seven copies each guarded blocked storage on their own (remembered choices, page hints).
  // The review-data cache owns its keys and its eviction, so it reads storage itself.
  const owners = new Set(['apps/web/src/lib/storage.ts', 'apps/web/src/review-site/reviewCache.ts']);
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    // Access only (`localStorage.getItem`, `window.sessionStorage[...]`); area names in messages are fine.
    if (!owners.has(rel) && /\b(?:localStorage|sessionStorage)\s*[.[]/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use useStoredChoice / readStored / writeStored / passHint / takeHint:\n${violations.join('\n')}`);
});

test('architecture ratchet: server JSON with a fallback is parsed through utils/json.ts', () => {
  // A try/JSON.parse/catch that only returns a fallback is what parseJsonOr (parseJsonOr) and
  // parseJsonArray do; twelve copies of it were removed. Parsing that rejects bad input stays local.
  const shape = /try\s*\{\s*(?:return|const \w+(?::[^=]+)? =|\w+ =)\s*JSON\.parse\([^;]{1,80}\)(?: as [^;]+)?;\s*(?:return [^;]+;\s*)?\}\s*catch\s*(?:\([^)]*\))?\s*\{\s*(?:return [^;]{1,60};|\/\*[^*]*\*\/|\/\/[^\n]*)?\s*\}/;
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/server/src/utils/json.ts') continue;
    if (shape.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use parseJsonOr / parseJsonArray from utils/primitives.ts:\n${violations.join('\n')}`);
});

test('architecture ratchet: server code logs through the app logger', () => {
  // Request-time code logs with request.log / app.log so lines carry the request and level.
  // console is for the process entry point, CLI tools and script templates shipped to clients.
  const allowed = new Set([
    'apps/server/src/index.ts',
    'apps/server/src/modules/mcp/connector-template.ts',
    'apps/server/src/modules/review/proto-sync-script.ts',
    'apps/server/src/modules/prototype-v2/runtime-script.ts', // L4 runtime shipped into prototype iframes
  ]);
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (allowed.has(rel) || rel.startsWith('apps/server/src/cli/')) continue;
    if (/\bconsole\.(?:log|info|warn|error|debug)\(/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use request.log / app.log:\n${violations.join('\n')}`);
});

test('architecture ratchet: brief confirmations use useFlash', () => {
  // Seventeen "copied" ticks each cleared themselves with their own timer (1.5–2 s, some clearing a
  // newer tick). useFlash owns the duration and only clears the value it showed.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (/setTimeout\(\(\) => \{?\s*set(?:Copied|Flash)\w*\(/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use useFlash (hooks/useFlash.ts):\n${violations.join('\n')}`);
});

test('architecture ratchet: failure messages come from errorText', () => {
  // Some 345 copies of `err instanceof Error ? err.message : '…'` (workbench, review site and server,
  // plus a server-only formatError) became errorText from @persim/shared.
  const violations: string[] = [];
  for (const file of [...walkTsFiles(join(REPO_ROOT, 'apps/web/src')), ...walkTsFiles(join(REPO_ROOT, 'apps/server/src'))]) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (/\b(\w+) instanceof Error \? \1\.message\b/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use errorText from @persim/shared:\n${violations.join('\n')}`);
});

test('architecture ratchet: a missing project is reported with PROJECT_NOT_FOUND', () => {
  // About two hundred spots said "Project not found", "项目不存在" or "项目不存在或已在回收站中" for the
  // same condition; the workbench showed them as they came. One wording now lives in primitives.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/server/src/utils/primitives.ts') continue;
    const src = readFileSync(file, 'utf8').replace("'/* Project not found */'", '');
    if (/Project not found|['"`]项目不存在(?:或已在回收站中)?['"`:：]/.test(src)) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use PROJECT_NOT_FOUND from utils/primitives.ts:\n${violations.join('\n')}`);
});

test('architecture ratchet: HTTP error messages shown to people are Chinese', () => {
  // About 270 English messages ("Requirement not found", "Authentication required") reached the Chinese
  // workbench verbatim. Kept in English on purpose: the opaque 404 that must look like an unknown route,
  // JSON-RPC protocol replies and the ops channel. MCP tool handlers (read by agents) are not checked.
  const KEEP = new Set([
    'Not Found', 'Not found',
    'Invalid JSON-RPC 2.0 request', 'Tool name is required', 'Use POST for JSON-RPC Streamable HTTP requests',
    'Invalid X-Suria-Ops-Secret', 'Missing X-Suria-Ops-Secret header', 'Ops API not configured', 'Invalid, expired or consumed ops code'
  ]);
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel.startsWith('apps/server/src/modules/mcp/handlers/')) continue;
    const src = readFileSync(file, 'utf8');
    // Sentences ("Page not found") and field checks ("projectId is required", "siteName must be a string").
    const pattern = /(?:\b(?:error|message):\s*|(?:new [A-Z]\w*Error|\brefuse)\((?:\d+,\s*)?)(['`])((?:[A-Z][a-z]|[a-z][^'`\s]*\s)[^'`]*)\1/g;
    for (const m of src.matchAll(pattern)) {
      if (/^new (?:Range|Type)?Error\(/.test(m[0])) continue; // programmer errors, never sent to people
      const text = m[2];
      if (KEEP.has(text) || /[一-鿿]/.test(text)) continue;
      if (/^(?:Unknown tool|Method not found|HTTP \$\{)/.test(text)) continue;
      violations.push(`${rel}: ${text}`);
    }
  }
  assert.deepEqual(violations, [], `Write these messages in Chinese:\n${violations.join('\n')}`);
});

test('architecture ratchet: a request is refused with CommandError', () => {
  // 73 hand-built `Object.assign(new Error(m), { statusCode })` and six local `fail` helpers (with opposite
  // argument orders and different default statuses) ran beside CommandError. MCP tools only report a
  // CommandError as a tool error, and the Chinese-message check could not see the hand-built ones.
  // The snapshot publisher still attaches its own fields (unconfirmed items, active job id) to errors that
  // cross the worker boundary; those three files keep that shape until the worker protocol moves to details.
  const SNAPSHOT_PROTOCOL = new Set([
    'apps/server/src/modules/review/snapshots-routes.ts',
    'apps/server/src/modules/review/snapshot-worker-task.ts',
    'apps/server/src/modules/review/publish-requests.ts',
  ]);
  // UiLibraryError carries the validation issue list both REST and MCP return; the snapshot worker errors are
  // matched by type across the worker boundary. All are listed in the task pool to move onto CommandError details.
  const STATUS_ERROR_EXCEPTIONS = new Set(['CommandError', 'SnapshotWorkerError', 'RetiredPageDependency']);
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    const src = readFileSync(file, 'utf8');
    if (/Object\.assign\(new Error\([\s\S]{0,200}?\{\s*statusCode\b/.test(src) && !SNAPSHOT_PROTOCOL.has(rel)) violations.push(`${rel}: hand-built status error`);
    if (/\bfunction (?:fail|reviewError|httpError)\(/.test(src)) violations.push(`${rel}: local refusal helper`);
    // DraftError, FlowError, RequirementCommandError, SpecEditError and StatusConfigValidationError were the
    // same idea with different argument orders and default statuses. Subclasses of CommandError are fine.
    for (const m of src.matchAll(/class (\w+) extends Error \{[\s\S]{0,240}?\b(?:statusCode|status)\b/g)) {
      if (!STATUS_ERROR_EXCEPTIONS.has(m[1])) violations.push(`${rel}: ${m[1]} carries its own status`);
    }
  }
  assert.deepEqual(violations, [], `Use CommandError or refuse() from utils/command.ts:\n${violations.join('\n')}`);
});

test('architecture ratchet: markup text is escaped by the shared escapeHtml', () => {
  // Seven hand-written copies (server, workbench, shared) disagreed on quotes. Kept apart on purpose: text
  // fenced for a model prompt (quotes stay readable), copy replacement that escapes text and attribute
  // slots differently, and the prototype frame whose attribute bytes are part of frozen page fingerprints.
  const ALLOWED = new Set([
    'packages/shared/src/plain-text.ts',
    'packages/shared/src/prototype-frame.ts',
    'apps/server/src/modules/drafts/page-copy.ts',
    'apps/server/src/utils/untrusted-material.ts',
  ]);
  const violations: string[] = [];
  for (const dir of ['apps/server/src', 'apps/web/src', 'packages/shared/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, dir))) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      if (!ALLOWED.has(rel) && /(['"`])&lt;\1/.test(readFileSync(file, 'utf8'))) violations.push(rel);
    }
  }
  assert.deepEqual(violations, [], `Use escapeHtml from @persim/shared:\n${violations.join('\n')}`);
});

test('architecture ratchet: exports have a caller in another file', () => {
  // A cleanup found about 140 exports no other file used: dead helpers, a hint channel replaced by route
  // targets, unused shared constants and aliases, and file-internal values exported by habit. An export is
  // a promise to other modules; keep only real ones.
  const roots = ['apps/web/src', 'packages/shared/src', 'apps/server/src', 'apps/web/tests', 'apps/server/tests', 'packages/shared/tests', 'e2e', 'tools']
    .map(dir => join(REPO_ROOT, dir));
  const scripts = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String)
    .filter(f => f.endsWith('.mjs') && !f.includes('node_modules')).map(f => join(dir, f)) : [];
  const files = [...roots.flatMap(dir => walkTsFiles(dir)), ...scripts(join(REPO_ROOT, 'tools'))];
  const words = new Map<string, Set<string>>();
  // Comments and plain strings do not count as a use; template literals stay (they hold code in \${}).
  const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
  for (const file of files) words.set(file, new Set(code(readFileSync(file, 'utf8')).match(/[A-Za-z_$][\w$]*/g) ?? []));
  const violations: string[] = [];
  for (const file of files) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (!/^(apps\/web\/src|packages\/shared\/src|apps\/server\/src)\//.test(rel)) continue;
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/^export (?:async )?(function|const|interface|type|class) ([A-Za-z_$][\w$]*)/gm)) {
      const name = m[2];
      const isType = m[1] === 'interface' || m[1] === 'type' || m[1] === 'class';
      if (files.some(other => other !== file && words.get(other)!.has(name))) continue;
      // Shared exports may be part of other exported signatures, so one used inside its own file stays.
      // Server types may appear in other exported signatures (declarations are emitted), like shared exports.
      if ((rel.startsWith('packages/shared/') || (rel.startsWith('apps/server/') && isType)) && (code(src).match(new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`, 'g')) ?? []).length > 1) continue;
      violations.push(`${rel}: ${name}`);
    }
  }
  assert.deepEqual(violations, [], `Delete these exports, or drop "export" if the file uses them itself:\n${violations.join('\n')}`);
});

test('architecture ratchet: every lint suppression says why', () => {
  // An effect that leaves a dependency out on purpose is a rule the next editor must keep; without the
  // reason it reads like a mistake and gets "fixed" into a loop or a stale read.
  const violations: string[] = [];
  for (const dir of ['apps/server/src', 'apps/web/src', 'packages/shared/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, dir))) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/eslint-disable/.test(line) && !/eslint-disable(?:-next-line|-line)?\s+[\w/@-]+(?:,\s*[\w/@-]+)*\s+--\s+\S/.test(line)) {
          violations.push(`${relative(REPO_ROOT, file).replace(/\\/g, '/')}:${i + 1}`);
        }
      });
    }
  }
  assert.deepEqual(violations, [], `Name the rule and add "-- reason" to these suppressions:\n${violations.join('\n')}`);
});

test('architecture ratchet: full-screen scrims use the shared ui-overlay behaviour', () => {
  // overlay-behavior.ts gives every `.ui-overlay` Esc-to-close, focus return and the unsaved-input
  // guard. A hand-made `fixed inset-0` scrim silently opts out of all three.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    if (!file.endsWith('.tsx')) continue;
    const src = readFileSync(file, 'utf8');
    // A scrim inside a ui-overlay wrapper is that overlay's first child; a file with a scrim and no
    // ui-overlay at all has built its own dialog.
    const scrim = [...src.matchAll(/className="([^"]*\bfixed inset-0\b[^"]*)"/g)].find(m => /\bbg-/.test(m[1]));
    if (scrim && !/\bui-overlay\b/.test(src)) violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/') + ': ' + scrim[1]);
  }
  assert.deepEqual(violations, [], `Add ui-overlay (and a scrim click handler) to these overlays:\n${violations.join('\n')}`);
});

// A call to the global fetch, bare or through window/globalThis/self, with or without a space.
const RAW_FETCH_CALL = /(?:^|[^\w.])(?:(?:window|globalThis|self)\s*\.\s*)?fetch\s*\(/m;

test('architecture ratchet: the raw fetch check matches what it should', () => {
  for (const call of ['await fetch(url)', 'window.fetch(url)', 'globalThis.fetch(url)', 'fetch (url)', 'x=fetch(u)']) {
    assert.ok(RAW_FETCH_CALL.test(call), call);
  }
  for (const other of ['outbound.fetch(url)', 'prefetch(url)', 'api.fetchAnnotations()', 'this.fetch(url)']) {
    assert.ok(!RAW_FETCH_CALL.test(other), other);
  }
});

test('architecture ratchet: server HTTP requests go through outbound.fetch', () => {
  // outbound.fetch pins DNS, refuses private/reserved destinations, caps response size and
  // applies the configured proxy. Each remaining raw fetch has a reason that outbound cannot serve.
  const RAW_FETCH_ALLOWED = new Set([
    'apps/server/src/utils/outbound.ts', // the transport itself
    'apps/server/src/modules/domain-provisioning/routes.ts', // Caddy admin API on the same host (loopback)
    // Public GitHub without a proxy: local proxies in fake-IP mode resolve github hosts into
    // 198.18.0.0/15, which outbound rightly treats as reserved. Hosts are fixed to GitHub, HTTPS only,
    // redirects refused; with a proxy configured it uses outbound.fetch.
    'apps/server/src/modules/skills/github-importer.ts',
    'apps/server/src/modules/review/guest-html.ts', // browser script text
    'apps/server/src/modules/review/proto-sync-script.ts', // developer CLI script text
    'apps/server/src/modules/mcp/connector-template.ts' // connector script text
  ]);
  const violations = [...RAW_FETCH_ALLOWED].filter(rel => !existsSync(join(REPO_ROOT, rel))).map(rel => rel + ' (missing: remove its exemption)');
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (RAW_FETCH_ALLOWED.has(rel)) continue;
    if (RAW_FETCH_CALL.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use outbound.fetch from utils/outbound.ts:\n${violations.join('\n')}`);
});

test('architecture ratchet: only listed routes accept a project in the trash (ADR-020)', () => {
  const ACCEPTS_TRASHED = new Set([
    'apps/server/src/utils/primitives.ts',
    'apps/server/src/modules/projects/routes.ts', // delete, restore and purge a project
    'apps/server/src/modules/review/member-session-routes.ts', // review sign-out always revokes
    'apps/server/src/modules/project-config/dev-token-routes.ts', // dev token revocation always runs
    'apps/server/src/modules/review/dev-collab-routes.ts', // review dev token revocation always runs
    'apps/server/src/modules/auth/project-scope.ts', // authorization mapping must find the project
    'apps/server/src/modules/isolation/request-authorization.ts', // authorization mapping
    'apps/server/src/modules/mcp/tool-scope.ts' // authorization mapping
  ]);
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (!ACCEPTS_TRASHED.has(rel) && /\bresolveAnyProject\(/.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use resolveActiveProject, or record why a trashed project is accepted:\n${violations.join('\n')}`);
});

test('architecture ratchet: project references resolve through utils/primitives', () => {
  // Sixty routes and tools each wrote their own `id = ? OR slug = ?` query with their own column
  // list and trash filter. resolveActiveProject / resolveAnyProject are the two allowed meanings.
  const violations: string[] = [];
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/server/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (rel === 'apps/server/src/utils/primitives.ts') continue;
    if (/FROM\s+projects\b[^;`'"]*\bid\s*=\s*\?\s+OR\s+slug\s*=\s*\?/i.test(readFileSync(file, 'utf8'))) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use resolveActiveProject or resolveAnyProject:\n${violations.join('\n')}`);
});

test('architecture ratchet: browser JSON requests go through lib/api/client requestJson', () => {
  // Hand-rolled fetch + res.json() + error extraction lost the server's request ID on 5xx and the
  // status needed for auth decisions. Only responses with their own semantics may call fetch.
  const OWN_RESPONSE_SEMANTICS = new Set([
    'apps/web/src/lib/api/client.ts', // the transport itself: requestJson and requestFile (downloads)
    'apps/web/src/lib/api/requirements-pages.ts', // menu blueprint text export
    'apps/web/src/components/IsolatedPrototypeFrame.tsx', // prototype HTML bootstrap
    'apps/web/src/review-site/prototype-stage/useInnerPhoneShell.ts', // prototype shell probe
    'apps/web/src/review-site/app/pageRenderPrefetch.ts', // low-priority HTML warm-up
    'apps/web/src/review-site/app/reviewDataPrefetch.ts', // review data with ETag/304
    'apps/web/src/review-site/app/useReviewSiteModel.ts' // review data with ETag/304
  ]);
  const violations = [...OWN_RESPONSE_SEMANTICS].filter(rel => !existsSync(join(REPO_ROOT, rel))).map(rel => rel + ' (missing: remove its exemption)');
  for (const file of walkTsFiles(join(REPO_ROOT, 'apps/web/src'))) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    const raw = RAW_FETCH_CALL.test(readFileSync(file, 'utf8'));
    if (OWN_RESPONSE_SEMANTICS.has(rel)) {
      if (!raw) violations.push(rel + ' (no longer calls fetch: remove its exemption)');
    } else if (raw) violations.push(rel);
  }
  assert.deepEqual(violations, [], `Use requestJson or requestFile (or a lib/api / review-api function):\n${violations.join('\n')}`);
});

test('architecture ratchet: notification channel labels have single source of truth in @persim/shared', () => {
  const webFiles = walkTsFiles(join(REPO_ROOT, 'apps/web/src'));
  const violations: string[] = [];
  for (const file of webFiles) {
    const src = readFileSync(file, 'utf8');
    if (/\b(?:const|export\s+const)\s+NOTIFICATION_CHANNEL_LABELS\b/.test(src)) {
      violations.push(relative(REPO_ROOT, file).replace(/\\/g, '/'));
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Duplicate NOTIFICATION_CHANNEL_LABELS found in apps/web/src — import from @persim/shared:\n${violations.join('\n')}`
  );
});

test('production imports obey runtime cycle, entry reachability and boundary rules', () => {
  execFileSync(process.execPath, ['tools/architecture/check.mjs'], { cwd: REPO_ROOT, stdio: 'pipe' });
});

test('only eager value imports initialize synchronously, and disconnected components stay unreachable', () => {
  const files = new Map(Object.entries({
    'entry.ts': "export interface EntryOptions {} import './eager'; export type { T } from './types'; import type { Props } from './unused-view'; void import(Math.random() > 0.5 ? `./lazy` : './alternative'); new URL('./worker.js', import.meta.url);",
    'eager.ts': "export type Extra = import('./types').T; import { EntryOptions } from './entry'; export type Input = EntryOptions;",
    'types.ts': "export interface T {}",
    'unused-view.ts': "export interface Props {} export const view = () => 1;",
    'lazy.ts': "import './entry'; export const loaded = true;",
    'alternative.ts': "export const flag = true;",
    'worker.ts': "export const activated = true;",
    'dead.ts': "import './partner'; export const value = 1;",
    'partner.ts': "export * from './dead';",
    'self.ts': "import './self';",
  }));
  const graph = analyzeModules(files, ['entry.ts']);
  assert.deepEqual(graph.violations, []);
  assert.deepEqual(graph.orphans, ['dead.ts', 'partner.ts', 'self.ts', 'unused-view.ts']);
  assert.deepEqual(graph.cyclicEdges, ['dead.ts -> partner.ts', 'partner.ts -> dead.ts', 'self.ts -> self.ts']);
  assert.ok(graph.edges.some((e: {from:string; to:string; kind:string}) => e.from === 'eager.ts' && e.to === 'types.ts' && e.kind === 'type'));
});

test('briefs and MCP relay may use HTTP route types without depending on registration code', () => {
  const modules = 'apps/server/src/modules/';
  const brief = modules + 'prompts/work-order-brief.ts';
  const relay = modules + 'mcp/handlers/work-order-relay.ts';
  const registration = modules + 'annotations/routes.ts';
  const result = analyzeModules(new Map([
    [brief, "export type { Input } from '../annotations/routes.js'"],
    [relay, "export { register } from '../../annotations/routes.js'"],
    [registration, 'export interface Input {} export function register() {}'],
  ]), [brief, relay]);
  assert.deepEqual(result.violations, ['Domain module depends on HTTP registration: ' + relay + ' -> ' + registration]);
});

test('shared DTOs cannot depend on browser UI, the server framework or Node built-ins', () => {
  const file = 'packages/shared/src/contract.ts';
  const source = [
    "import type { ReactNode } from 'react';",
    "import type { FastifyRequest } from 'fastify';",
    "export { readFileSync } from 'node:fs';",
    "export { join } from 'path';",
    "export type { ZodType } from 'zod';",
    "export type BadContract = { body: ReactNode; request: FastifyRequest };",
  ].join('\n');
  const graph = analyzeModules(new Map([[file, source]]), [file]);
  assert.deepEqual(graph.violations, ['react', 'fastify', 'node:fs', 'path'].map(
    name => `Shared contract depends on a runtime-specific module: ${file} -> ${name}`));
});

test('directory projection counts runtime file pairs and domains register their own routes', () => {
  const prefix = 'apps/server/src/modules/';
  const files = new Map(Object.entries({
    'registry.ts': "import './a/routes'; import './b/extra-routes'",
    'a/routes.ts': "import './own-routes'; import '../b/extra-routes'; void import('../b/extra-routes'); export type { T } from '../c/routes'",
    'a/own-routes.ts': "void import('../b/extra-routes')",
    'b/extra-routes.ts': "import '../a/service'",
    'a/service.ts': "export const value = true",
    'c/routes.ts': 'export interface T {}',
  }).map(([path, source]) => [prefix + path, source]));
  const result = analyzeModules(files, [prefix + 'registry.ts']);
  const bad = (from: string) => 'Cross-domain HTTP registration dependency: ' + prefix + from + ' -> ' + prefix + 'b/extra-routes.ts';
  assert.deepEqual([...new Set(result.violations)].sort(), [bad('a/own-routes.ts'), bad('a/routes.ts')]);
  assert.deepEqual(result.domainGraph, {
    domains: ['a', 'b', 'c'],
    edges: [{ from: 'a', to: 'b', references: 2 }, { from: 'b', to: 'a', references: 1 }],
    cycles: [['a', 'b']],
  });
  assert.deepEqual(result.cycles, []);
});

test('template primitives are independent of their consuming UI library', () => {
  const modules = 'apps/server/src/modules/';
  const template = modules + 'templates/template-validation.ts';
  const library = modules + 'ui-library/document.ts';
  const files = new Map([
    [template, "export type { Document } from '../ui-library/document'; export function validate() {}"],
    [library, "import '../templates/template-validation'; export interface Document {}"],
  ]);
  assert.deepEqual(analyzeModules(files, [library]).violations, []);
  files.set(template, "void import('../ui-library/document')");
  assert.deepEqual(analyzeModules(files, [library]).violations,
    ['Template primitives depend on the UI library consumer: ' + template + ' -> ' + library]);
});

test('imports and re-exports sharing a specifier retain distinct erased and emitted edges', () => {
  const files = new Map([
    ['entry.ts', [
      "import type { T } from './dep';",
      "import { value, type U, Alias } from './dep';",
      "export type { V } from './dep';",
      "export { type W, exported } from './dep';",
      "export type Used = [T, U, Alias]; export const used = value;",
      "import { Annotated } from './annotation'; export type Only = Annotated;",
      "import /* { comment only } */ './side'; import './side';",
      "import {} from './empty'; export {} from './empty';",
    ].join('\n')],
    ['dep.ts', 'export interface T {} export interface U {} export interface V {} export interface W {} export class Alias {} export const value=1, exported=2;'],
    ['annotation.ts', 'export class Annotated {}'],
    ['side.ts', 'void 0;'],
    ['empty.ts', 'export const empty = 1;'],
  ]);
  const result = analyzeModules(files, ['entry.ts']);
  assert.deepEqual(result.edges.map((e: {to:string;kind:string}) => [e.to,e.kind]).sort(), [
    ['annotation.ts','type'], ['dep.ts','runtime'], ['dep.ts','type'], ['empty.ts','type'], ['side.ts','runtime'],
  ]);
});

test('duplicate inventory reports matching blocks across distinct files and preserves literal differences', () => {
  const body = `{
    const visible = list.filter(item => item.visible);
    const sorted = visible.sort((left, right) => left.title.localeCompare(right.title));
    const titles = sorted.map(item => item.title);
    return titles.join(' / ');
  }`;
  const sources = new Map([
    ['orders.ts', 'function labels(list) ' + body],
    ['pages.ts', '// review projection\nexport function format(list: Item[]) ' + body],
    ['codes.ts', 'function labels(list) ' + body.replace(' / ', ', ')],
  ]);
  const report = findDuplicateBodies(sources);
  assert.equal(report.files, 3);
  assert.equal(report.functionBodies, 3);
  assert.deepEqual(report.groups.map(group => group.map(({ file, line }) => [file, line])),
    [[['orders.ts', 1], ['pages.ts', 2]]]);
});

test('no two functions in the product share an identical body of five lines or more', () => {
  const sources = new Map<string, string>();
  for (const dir of ['apps/server/src', 'apps/web/src', 'packages/shared/src']) {
    for (const file of walkTsFiles(join(REPO_ROOT, dir))) {
      if (/\.test\.tsx?$/.test(file)) continue;
      sources.set(relative(REPO_ROOT, file), readFileSync(file, 'utf8'));
    }
  }
  const { groups } = findDuplicateBodies(sources);
  // A shared rule belongs in one helper; copy it once and this lists both sites.
  assert.deepEqual(groups.map(group => group.map(({ file, line }) => `${file}:${line}`)), []);
});

test('order readers cannot acquire mutation commands through a transitive import', () => {
  const root = 'apps/server/src/modules/';
  const reader = root + 'rule-evaluation/method-replays.ts';
  const access = root + 'work-order-model/order-access.ts';
  const commands = root + 'work-orders/work-order-commands.ts';
  const files = new Map([
    [reader, "export { read } from '../work-order-model/order-access.js';"],
    [access, "import type { Order } from '../work-orders/work-order-commands.js'; export function read(): Order { return {}; }"],
    [commands, 'export interface Order {} export function mutate() {}'],
  ]);
  assert.deepEqual(analyzeModules(files, [reader, commands]).violations, []);
  files.set(access, "export { mutate as read } from '../work-orders/work-order-commands.js';");
  assert.deepEqual(analyzeModules(files, [reader, commands]).violations,
    [access, reader].map(file => `Work-order reader loads mutation commands: ${file} -> ${commands}`));
});

test('draft persistence can consume requirement types without loading requirement workflows', () => {
  const drafts = 'apps/server/src/modules/drafts/example.ts';
  const requirement = 'apps/server/src/modules/requirements/example.ts';
  const check = (source: string) => analyzeModules(new Map([
    [drafts, source], [requirement, 'export const workflow = 1; export interface Input {}']
  ]), [drafts]).violations;
  assert.deepEqual(check("import type { Input } from '../requirements/example.js'; export type Draft = Input;"), []);
  assert.deepEqual(check("export { workflow } from '../requirements/example.js';"), [
    `Draft persistence depends on requirement workflows: ${drafts} -> ${requirement}`
  ]);
});

test('domain ratchet allows acyclic growth and requires review for new or retired cyclic directions', () => {
  const edge = (from: string, to: string) => ({ from, to });
  const graph = {
    cycles: [['a', 'b', 'c'], ['x', 'y']],
    edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a'), edge('x', 'y'), edge('y', 'x'), edge('c', 'x'), edge('y', 'z')]
  };
  const baseline = { a: ['b'], b: ['c'], c: ['a'], x: ['y'], y: ['x'] };
  assert.deepEqual(domainCycleViolations(graph, baseline), []);
  assert.deepEqual(domainCycleViolations({ ...graph, edges: [...graph.edges, edge('b', 'a')] }, baseline),
    ['New cyclic domain dependency: b -> a']);
  const split = { cycles: [['x', 'y']], edges: graph.edges.filter(e => e.from !== 'c' || e.to !== 'a') };
  assert.deepEqual(domainCycleViolations(split, baseline), [
    'Remove retired domain cycle allowance: a -> b', 'Remove retired domain cycle allowance: b -> c',
    'Remove retired domain cycle allowance: c -> a'
  ]);
});

test('runtime dev-token queries never select owners by label', () => {
  const violations = walkTsFiles(join(REPO_ROOT, 'apps/server/src/modules')).filter(file => {
    // Check predicates, allowing label in projections and INSERT values.
    const sql = readFileSync(file, 'utf8');
    return /\b(?:FROM|UPDATE|JOIN)\s+dev_tokens\b[^`;)]*?\bWHERE\b[^`;)]*?\blabel\s*(?:=|LIKE\b|GLOB\b|IN\s*\()/i.test(sql);
  });
  assert.deepEqual(violations.map(file => relative(REPO_ROOT, file)), []);
});

test('initSchema alone installs the domain triggers', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { initSchema } = await import('../src/db/schema.js');
  const db = new DatabaseSync(':memory:');
  initSchema(db);
  initSchema(db);
  const names = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all() as Array<{ name: string }>).map(r => r.name));
  for (const name of ['cleanup_milestone_asset', 'remember_project_restore', 'rotate_member_session', 'retain_snapshot_publish_job',
    'trg_rev_workbench_standards_INSERT', 'trg_rev_workbench_standards_UPDATE', 'trg_rev_workbench_standards_DELETE']) {
    assert.ok(names.has(name), name);
  }
  db.close();
});

test('no dependency directory or link is tracked', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n');
  assert.deepEqual(tracked.filter(f => /(^|\/)node_modules(\/|$)/.test(f)), []);
});
