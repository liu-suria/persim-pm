import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// A dialog's, drawer's or sheet's shell (the .ui-overlay wrapper, its scrim and stacking layer) is
// components/ui/Overlay. Hand-built shells had drifted into eight scrim tints, six z-index layers and
// panels that sat under their own scrim. Four files keep their own .ui-overlay because they are not
// that shell: the confirm host is a self-managed alertdialog above every layer; the hero-variant
// comparison is a full-screen page with no scrim; the PRD comment panel and the review-site nav are
// in-page columns on desktop that become drawers only on small screens.
const OWN_SHELL = new Map([
  ['components/ui/feedback.tsx', 'confirm host (alertdialog, z-2000)'],
  ['review-site/hero-variants/HeroVariantCompareView.tsx', 'full-screen page, no scrim'],
  ['review-site/PrdReader.tsx', 'in-page column on desktop'],
  ['review-site/app/ReviewNavPanels.tsx', 'in-page column on desktop'],
]);

it('overlay shells come from components/ui/Overlay', () => {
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
  assert.deepEqual([...building].filter(f => !OWN_SHELL.has(f)).sort(), [], 'use <Overlay> instead of a hand-built .ui-overlay');
  assert.deepEqual([...OWN_SHELL.keys()].filter(f => !building.has(f)).sort(), [], 'remove files that no longer build a shell from OWN_SHELL');
});
