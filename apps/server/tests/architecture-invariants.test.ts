import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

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
const LEGACY_OVER_900_LOC = new Set([
  'apps/server/src/db/migrations.ts',
  'apps/server/src/db/schema.ts',
  'apps/server/src/modules/builtin-ai/core.ts',
  'apps/server/src/modules/dev-collab/dev-gateway-service.ts',
  'apps/server/src/modules/drafts/service.ts',
  'apps/server/src/modules/mcp/handlers/work-order-handlers.ts',
  'apps/web/src/lib/api-types.ts',
  'apps/web/src/pages/DevCollabPage.tsx',
  'apps/web/src/pages/PageGraphPage.tsx',
  'apps/web/src/pages/SkillsLibraryPage.tsx',
  'apps/web/src/pages/requirements-workspace/RequirementFormModal.tsx',
  'apps/web/src/pages/work-orders/CreateWorkOrderModal.tsx',
  'apps/web/src/pages/work-orders/WorkOrderDetailView.tsx',
  'apps/web/src/review-site/PrdReader.tsx',
  'apps/web/src/review-site/ReviewSidebar.tsx'
]);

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

function findImportCycles(rootDir: string): string[][] {
  const files = walkTsFiles(rootDir).filter(f => !f.endsWith('.d.ts'));
  const fileSet = new Set(files);
  const adj = new Map<string, string[]>();
  const importRe = /(?:import|export)\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"]/g;

  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const edges = new Set<string>();
    importRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(src))) {
      const base = resolve(dirname(file), m[1].replace(/\.js$/, ''));
      const candidates = [
        `${base}.ts`,
        `${base}.tsx`,
        join(base, 'index.ts'),
        join(base, 'index.tsx'),
        base
      ];
      const hit = candidates.find(c => fileSet.has(c));
      if (hit && hit !== file) edges.add(hit);
    }
    adj.set(file, [...edges]);
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(relative(REPO_ROOT, w).replace(/\\/g, '/'));
      } while (w !== v);
      if (comp.length > 1) sccs.push(comp.sort());
    }
  }

  for (const file of files) {
    if (!indices.has(file)) strongConnect(file);
  }
  return sccs;
}

test('architecture ratchet: zero circular import dependencies across shared, web, and server', () => {
  const roots = [
    join(REPO_ROOT, 'packages/shared/src'),
    join(REPO_ROOT, 'apps/web/src'),
    join(REPO_ROOT, 'apps/server/src')
  ];
  const cycles = roots.flatMap(findImportCycles);
  assert.deepEqual(
    cycles,
    [],
    `Circular import dependencies detected:\n${cycles.map(c => `  - ${c.join(' <-> ')}`).join('\n')}`
  );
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

const KNOWN_ORPHAN_ALLOWLIST = new Set([
  'apps/web/src/review-site/FlowRulesSection.tsx',
  'apps/server/src/cli/restore-drill.ts'
]);

test('architecture ratchet: no unreferenced orphan source files in web or server', () => {
  const checkRoot = (rootRel: string, entryRe: RegExp) => {
    const absRoot = join(REPO_ROOT, rootRel);
    const files = walkTsFiles(absRoot).filter(f => !f.endsWith('.d.ts'));
    const fileSet = new Set(files);
    const imported = new Set<string>();
    const scanSources = [...files, ...walkTsFiles(join(REPO_ROOT, 'apps/server/tests'))];
    const re = /(?:import|export)\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    for (const f of scanSources) {
      const src = readFileSync(f, 'utf8');
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const spec = m[1] || m[2];
        const base = resolve(dirname(f), spec.replace(/\.js$/, ''));
        for (const cand of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx'), base]) {
          if (fileSet.has(cand)) imported.add(cand);
        }
      }
    }
    return files
      .filter(f => !imported.has(f) && !entryRe.test(relative(absRoot, f).replace(/\\/g, '/')))
      .map(f => relative(REPO_ROOT, f).replace(/\\/g, '/'))
      .filter(rel => !KNOWN_ORPHAN_ALLOWLIST.has(rel));
  };

  const orphans = [
    ...checkRoot('apps/web/src', /^(main|vite-env|App)\./),
    ...checkRoot('apps/server/src', /^(index|cli|mcp-stdio)\./)
  ];
  assert.deepEqual(
    orphans,
    [],
    `Unreferenced orphan source files detected — wire them up or delete dead code:\n${orphans.join('\n')}`
  );
});
