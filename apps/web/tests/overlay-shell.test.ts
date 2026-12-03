import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// A dialog's shell (the .ui-overlay wrapper, its scrim and stacking layer) is components/ui/Overlay.
// Hand-built shells drifted into three scrim tints, five z-index layers and panels that sat under
// their own scrim. The files below still build drawers, sheets, the confirm host or review-site
// branded dialogs by hand; the list may only shrink, and a file that no longer needs it must leave.
const PENDING = new Set([
  'components/PageSpecEditorDrawer.tsx',
  'components/ui/feedback.tsx',
  'layouts/MobileShell.tsx',
  'review-site/AgentGuideModal.tsx',
  'review-site/AnnotationDrawer.tsx',
  'review-site/ContractsModal.tsx',
  'review-site/DevCollabDrawer.tsx',
  'review-site/HistoryVersionCompareModal.tsx',
  'review-site/MobilePageSpecPanel.tsx',
  'review-site/PrdReader.tsx',
  'review-site/ReviewLogsModal.tsx',
  'review-site/ReviewNotificationsDrawer.tsx',
  'review-site/ReviewPasswordModal.tsx',
  'review-site/SpecialSpecsModal.tsx',
  'review-site/SyncPagesStatusModal.tsx',
  'review-site/app/ReviewNavPanels.tsx',
  'review-site/hero-variants/HeroVariantCompareView.tsx',
  'review-site/prototype-stage/FlowVersionCompareModal.tsx',
]);

it('dialog shells come from components/ui/Overlay', () => {
  const root = join(import.meta.dirname, '../src');
  const building = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.tsx')) continue;
      const rel = path.slice(root.length + 1);
      if (rel !== 'components/ui/Overlay.tsx' && /ui-overlay/.test(readFileSync(path, 'utf8'))) building.add(rel);
    }
  };
  walk(root);
  assert.deepEqual([...building].filter(f => !PENDING.has(f)).sort(), [], 'use <Overlay> instead of a hand-built .ui-overlay');
  assert.deepEqual([...PENDING].filter(f => !building.has(f)).sort(), [], 'remove migrated files from PENDING');
});
