import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// One name, one import path. A component file that re-exports a neighbour's names, or a local alias
// for a shared type (ReviewFlowNode for FlowNodeView), gives callers two spellings of one thing and
// hides which module owns it. The API client (lib/api.ts with lib/api-types/) is the one facade.
const FACADES = new Set(['lib/api.ts', 'lib/api-types/index.ts']);

function sources(root: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (/\.tsx?$/.test(name)) out.push([path.slice(root.length + 1), readFileSync(path, 'utf8')]);
    }
  };
  walk(root);
  return out;
}

const root = join(import.meta.dirname, '../src');

it('web modules do not forward exports from other modules', () => {
  const forward = /^export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+'[^']+'/gm;
  const offenders = sources(root)
    .filter(([rel]) => !FACADES.has(rel))
    .flatMap(([rel, text]) => [...text.matchAll(forward)].map(m => `${rel}: ${m[0]}`));
  assert.deepEqual(offenders, []);
});

it('shared names are imported under their own name', () => {
  const offenders: string[] = [];
  for (const dir of [root, join(import.meta.dirname, '../../server/src')]) {
    for (const [rel, text] of sources(dir)) {
      for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'@persim\/shared'/g)) {
        for (const a of m[1].matchAll(/(\w+)\s+as\s+(\w+)/g)) offenders.push(`${rel}: ${a[0]}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

// The review-data address (lite, formal or live) is built by lib/review-links reviewDataUrl; the
// prefetch, the review site's own read and the delivery page must ask the same URL so the server's
// viewer check and ETag cache see one resource.
it('only review-links builds the review-data address', () => {
  const offenders = sources(root)
    .filter(([rel, text]) => rel !== 'lib/review-links.ts' && /['"`][^'"`\n]*review-data\?/.test(text))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
});

// Closing a popover on an outside press (and Esc) is hooks/useDismiss. The overlay behaviour and the
// motion layer listen globally on purpose; StatusMenu and FlowPortalCards are viewport-positioned
// popovers that also close on scroll and resize.
it('outside-press dismissal goes through useDismiss', () => {
  const allowed = new Set([
    'hooks/useDismiss.ts', 'overlay-behavior.ts', 'motion.ts',
    'review-site/StatusMenu.tsx', 'review-site/prototype-stage/FlowPortalCards.tsx',
  ]);
  const offenders = sources(root)
    .filter(([rel, text]) => !allowed.has(rel) && /addEventListener\('(?:mousedown|pointerdown)'/.test(text))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
});

// Esc closes the topmost Overlay through overlay-behavior, which respects busy and unsaved-input
// guards and steps aside for an open dropdown. A second hand-written Esc listener over the same
// dialogs closed them anyway in those cases (work orders, requirements workspace). Other views use
// hooks/useEscapeKey; the files below own their Esc for the reason given.
it('Esc handling goes through Overlay or useEscapeKey', () => {
  const allowed = new Set([
    'overlay-behavior.ts', 'hooks/useEscapeKey.ts', 'hooks/useDismiss.ts',
    'components/ui/feedback.tsx', // the confirm host, above every overlay
    'components/ProjectPickerDialog.tsx', // restores focus to its opener
    'components/CommandPalette.tsx', // closes without the unsaved-query question
    'pages/requirements-workspace/RequirementFormModal.tsx', // Esc goes through its own guarded close
    'review-site/PrdReader.tsx', // in-page column on desktop: blurs fields, leaves pin mode
    'review-site/StatusMenu.tsx', // positioned menu
    'review-site/prototype-stage/usePrototypeStageModel.ts', // spec drawer and flow view are not overlays
  ]);
  const offenders = sources(root)
    .filter(([rel, text]) => !allowed.has(rel) && /addEventListener\('keydown'/.test(text) && /'Escape'/.test(text))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
});

// Development tracks are named once (lib/labels devTrackLabel); project settings and the review site
// each kept their own copy, and the review site's lacked "product".
it('development track names come from lib/labels', () => {
  const offenders = sources(root)
    .filter(([rel, text]) => rel !== 'lib/labels.ts' && /\bfullstack:\s*(?:\{\s*label:\s*)?'全栈/.test(text))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
});

// Endpoint kinds are the shared ENDPOINT_KINDS and their names come from endpointKindLabel. Pickers and
// badges used to carry their own lists and names, which disagreed (three names for desktop) and showed
// any unknown kind as a mobile App.
it('endpoint kind names and option lists come from lib/labels and ENDPOINT_KINDS', () => {
  const offenders = sources(root)
    .filter(([rel, text]) => rel !== 'lib/labels.ts' &&
      (/\bh5:\s*(?:\{\s*label:\s*)?'H5/.test(text) || /value="(?:miniprogram|h5|car_hmi|iot_screen)"/.test(text)))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
});
