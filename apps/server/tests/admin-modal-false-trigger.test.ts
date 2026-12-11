import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MODAL_JS = readFileSync(new URL('../assets/desktop-admin/admin-modal.js', import.meta.url), 'utf8');

test('admin-modal.js guards against false confirmation modals on tree items, copy buttons, dialogs view, and arbitrary labels', () => {
  // 1. Must ignore detached elements after page re-renders (e.g. .rc-tree / .op11-tree category switchers)
  assert.match(MODAL_JS, /if\s*\(!btn\.isConnected\b/, 'must skip fallback modal when clicked button was detached by re-render');

  // 2. Must check non-modal containers synchronously BEFORE setTimeout, including tree & dialogs gallery specimens
  assert.match(MODAL_JS, /NON_MODAL_CONTAINER_SEL/, 'must define shared non-modal container selector');
  assert.match(MODAL_JS, /\.persim-dialog-spec-card/, 'must ignore clicks inside dialog specimen cards');
  assert.match(MODAL_JS, /activeView\(\)\s*===\s*"dialogs"/, 'must ignore clicks while viewing dialogs gallery');

  // 3. Must ignore copy / utility buttons and custom page toasts
  assert.match(MODAL_JS, /data-copy/, 'must ignore data-copy buttons');
  assert.match(MODAL_JS, /复制/, 'must exclude copy labels from fallback modal');
  assert.match(MODAL_JS, /function hasVisibleToast\(\)/, 'must detect custom page toasts in addition to #persimToast');

  // 4. Must NOT unconditionally synthesize "{ANY_TEXT}确认" for arbitrary non-action text
  assert.match(MODAL_JS, /CONFIRM_ACTION_RE\.test\(clean\)/, 'must gate generic confirmation modal behind explicit action verb allowlist');
});
