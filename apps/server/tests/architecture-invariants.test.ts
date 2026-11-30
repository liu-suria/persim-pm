import test from 'node:test';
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
const LEGACY_OVER_900_LOC = new Set([
  'apps/server/src/db/migrations.ts',
  'apps/server/src/db/schema.ts',
  'apps/server/src/modules/annotations/routes.ts',
  'apps/server/src/modules/builtin-ai/core.ts',
  'apps/server/src/modules/dev-collab/dev-gateway-service.ts',
  'apps/server/src/modules/dev-collab/routes.ts',
  'apps/server/src/modules/drafts/service.ts',
  'apps/server/src/modules/mcp/handlers/work-order-handlers.ts',
  'apps/server/src/modules/prompts/work-order-brief.ts',
  'apps/server/src/modules/skills/catalog-index.ts',
  'apps/server/src/modules/skills/routes.ts',
  'apps/server/src/modules/system/routes.ts',
  'apps/server/src/modules/ui-library/service.ts',
  'apps/server/src/modules/work-orders/attachments-and-polish.ts',
  'apps/server/src/modules/work-orders/routes.ts',
  'apps/web/src/App.tsx',
  'apps/web/src/lib/api-types.ts',
  'apps/web/src/lib/api.ts',
  'apps/web/src/lib/api/work-orders-collab.ts',
  'apps/web/src/pages/DevCollabPage.tsx',
  'apps/web/src/pages/PageGraphPage.tsx',
  'apps/web/src/pages/SkillsLibraryPage.tsx',
  'apps/web/src/pages/project-settings/DictionariesTab.tsx',
  'apps/web/src/pages/project-settings/SpecsTab.tsx',
  'apps/web/src/pages/project-settings/StatusConfigTab.tsx',
  'apps/web/src/pages/requirements-workspace/EditPageModal.tsx',
  'apps/web/src/pages/requirements-workspace/RequirementFormModal.tsx',
  'apps/web/src/pages/requirements-workspace/WorkspaceModals.tsx',
  'apps/web/src/pages/work-orders/CreateWorkOrderModal.tsx',
  'apps/web/src/pages/work-orders/WorkOrderDetailView.tsx',
  'apps/web/src/review-site/AnnotationDrawer.tsx',
  'apps/web/src/review-site/HistoryVersionCompareModal.tsx',
  'apps/web/src/review-site/MobilePageSpecPanel.tsx',
  'apps/web/src/review-site/PrdReader.tsx',
  'apps/web/src/review-site/ReviewSidebar.tsx',
  'packages/shared/src/api-envelopes.ts'
]);

/**
 * Shrinking legacy allowlist of files executing raw SQL against `system_settings`.
 * All new code MUST use `apps/server/src/utils/system-settings.ts`.
 */
const LEGACY_RAW_SYSTEM_SETTINGS_SQL = new Set([
  'apps/server/src/utils/system-settings.ts',
  'apps/server/src/modules/isolation/host-guard.ts',
  'apps/server/src/modules/notifications/push-channels.ts',
  'apps/server/src/modules/prompts/work-order-brief.ts',
  'apps/server/src/modules/system/offsite-backup.ts',
  'apps/server/src/modules/system/routes.ts',
  'apps/server/src/utils/outbound.ts'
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
    if (LEGACY_RAW_SYSTEM_SETTINGS_SQL.has(rel)) continue;
    const src = readFileSync(file, 'utf8');
    if (/(?:FROM|INTO)\s+system_settings\b/i.test(src)) {
      violations.push(rel);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Direct system_settings SQL outside utils/system-settings.ts:\n${violations.join('\n')}`
  );
});
