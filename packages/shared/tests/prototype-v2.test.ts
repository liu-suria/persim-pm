import assert from 'node:assert/strict';
import test from 'node:test';
import { ENDPOINT_KINDS } from '../src/endpoint-kinds.js';
import {
  ATOMIC_RULE_BY_ID,
  ATOMIC_RULE_IDS,
  ATOMIC_RULES,
  VIEW_KEY_RE,
  assertShellProfile,
  defaultShellProfile,
  familyKey,
  isAllowedAssetPath,
  isNavParseError,
  isValidViewKey,
  parseNavAttr,
  resolveNav,
  ruleSeverityAtStage,
  rulesForStage,
  shellContentSize,
  shellCssVars,
  type FlowCatalog,
  type FrozenNavIndex,
  type PageCatalog,
} from '../src/prototype-v2/index.js';

test('contract helpers validate view keys and v2 asset paths', () => {
  assert.equal(isValidViewKey('default'), true);
  assert.equal(isValidViewKey('pwd-err'), true);
  assert.equal(isValidViewKey('s2'), true);
  assert.equal(VIEW_KEY_RE.test('State-2'), false);
  assert.equal(isValidViewKey('2nd-view'), false);
  assert.equal(isValidViewKey(''), false);
  assert.equal(isValidViewKey('a'.repeat(41)), false);

  assert.equal(isAllowedAssetPath('assets/logo.png'), true);
  assert.equal(isAllowedAssetPath('assets/icons/home.SVG'), true);
  assert.equal(isAllowedAssetPath('assets/theme.css'), false);
  assert.equal(isAllowedAssetPath('assets/../secret.png'), false);
  assert.equal(isAllowedAssetPath('screen-1.html'), false);
});

test('familyKey matches flow-links precedence and lowercases', () => {
  assert.equal(familyKey({ canonical_key: 'C-041', base_code: 'C-040', code: 'C-041-v5' }), 'c-041');
  assert.equal(familyKey({ canonical_key: '', base_code: 'M-019', code: 'M-019-v10' }), 'm-019');
  assert.equal(familyKey({ canonical_key: '   ', base_code: null, code: 'OP-001-v1' }), 'op-001-v1');
  assert.equal(familyKey({ code: '  H5-001  ' }), 'h5-001');
});

test('parseNavAttr handles page, view, back, external, params, and error cases', () => {
  const p1 = parseNavAttr('page:C-041');
  assert.equal(isNavParseError(p1), false);
  assert.deepEqual(p1, { kind: 'page', pageKey: 'c-041', params: {} });

  const p2 = parseNavAttr('page:C-002', {
    'data-nav-view': 'detail',
    'data-nav-param-order-no': 'NO123',
    'data-nav-param-source': 'card',
  });
  assert.deepEqual(p2, {
    kind: 'page',
    pageKey: 'c-002',
    view: 'detail',
    params: { orderNo: 'NO123', source: 'card' },
  });

  const v1 = parseNavAttr('view:list?dialog=confirm-delete');
  assert.deepEqual(v1, { kind: 'view', view: 'list', params: { dialog: 'confirm-delete' } });

  assert.deepEqual(parseNavAttr('back'), { kind: 'back' });
  assert.deepEqual(parseNavAttr('https://example.com/help'), {
    kind: 'external',
    href: 'https://example.com/help',
  });
  assert.deepEqual(parseNavAttr('external:https://example.com/docs'), {
    kind: 'external',
    href: 'https://example.com/docs',
  });

  const errEmpty = parseNavAttr('   ');
  assert.equal(isNavParseError(errEmpty) && errEmpty.code, 'EMPTY');

  const errVersioned = parseNavAttr('page:C-041-v5');
  assert.equal(isNavParseError(errVersioned) && errVersioned.code, 'VERSIONED_PAGE_KEY');

  const errBadView = parseNavAttr('view:State_1');
  assert.equal(isNavParseError(errBadView) && errBadView.code, 'INVALID_VIEW_KEY');

  const errBadPageView = parseNavAttr('page:c-002', { 'data-nav-view': '123-bad' });
  assert.equal(isNavParseError(errBadPageView) && errBadPageView.code, 'INVALID_VIEW_KEY');

  const errBadExt = parseNavAttr('external:javascript:alert(1)');
  assert.equal(isNavParseError(errBadExt) && errBadExt.code, 'INVALID_EXTERNAL_URL');

  const errScheme = parseNavAttr('screen-1.html');
  assert.equal(isNavParseError(errScheme) && errScheme.code, 'INVALID_SCHEME');
});

test('resolveNav in snapshot mode uses frozen navIndex exclusively without fallback', () => {
  const navIndex: FrozenNavIndex = {
    'pg-src': {
      'btn-detail': { pageId: 'pg-target', viewKey: 'detail' },
      'btn-dialogs': { pageId: 'pg-target', viewKey: 'dialogs', reviewOnly: true },
      'btn-blocked': { pageId: 'pg-secret', viewKey: null, forbidden: true },
    },
  };

  assert.deepEqual(
    resolveNav(
      { kind: 'page', pageKey: 'c-002', params: { orderNo: '1' } },
      { mode: 'snapshot', sourcePageId: 'pg-src', anchor: 'btn-detail', navIndex },
    ),
    { ok: true, pageId: 'pg-target', viewKey: 'detail', params: { orderNo: '1' }, via: 'snapshot:nav_index' },
  );

  assert.deepEqual(
    resolveNav(
      { kind: 'page', pageKey: 'c-002', params: {} },
      { mode: 'snapshot', sourcePageId: 'pg-src', anchor: 'missing-anchor', navIndex },
    ),
    { ok: false, reason: 'not_found' },
  );

  assert.deepEqual(
    resolveNav(
      { kind: 'page', pageKey: 'c-002', params: {} },
      { mode: 'snapshot', sourcePageId: 'pg-src', anchor: 'btn-dialogs', navIndex },
    ),
    { ok: false, reason: 'review_only' },
  );

  assert.deepEqual(
    resolveNav(
      { kind: 'page', pageKey: 'c-002', params: {} },
      { mode: 'snapshot', sourcePageId: 'pg-src', anchor: 'btn-blocked', navIndex },
    ),
    { ok: false, reason: 'forbidden' },
  );
});

test('resolveNav in draft mode follows 4-step precedence, ambiguity, review_only, not_found, forbidden', () => {
  const catalog: PageCatalog = {
    requirementPageRefIds: ['pg-ref-1'],
    pages: [
      { pageId: 'pg-src', familyKey: 'c-001', requirementId: 'req-1', versionNumber: 1, confirmed: true, views: [
        { key: 'list', isDefault: true },
        { key: 'dialogs', reviewOnly: true },
      ] },
      { pageId: 'pg-same-req', familyKey: 'c-041', requirementId: 'req-1', versionNumber: 1, confirmed: false, defaultView: 'default' },
      { pageId: 'pg-other-req', familyKey: 'c-041', requirementId: 'req-2', versionNumber: 5, confirmed: true, defaultView: 'default' },
      { pageId: 'pg-ref-1', familyKey: 'c-050', requirementId: 'req-2', versionNumber: 2, confirmed: false, defaultView: 'main' },
      { pageId: 'pg-ref-unreferenced', familyKey: 'c-050', requirementId: 'req-3', versionNumber: 9, confirmed: true, defaultView: 'main' },
      { pageId: 'pg-conf-v2', familyKey: 'c-060', requirementId: 'req-2', versionNumber: 2, confirmed: true, defaultView: 'home' },
      { pageId: 'pg-conf-v3-unconfirmed', familyKey: 'c-060', requirementId: 'req-3', versionNumber: 3, confirmed: false, defaultView: 'home' },
      { pageId: 'pg-unconf-v1', familyKey: 'c-070', requirementId: 'req-2', versionNumber: 1, confirmed: false },
      { pageId: 'pg-unconf-v4', familyKey: 'c-070', requirementId: 'req-3', versionNumber: 4, confirmed: false },
      { pageId: 'pg-tie-a', familyKey: 'c-080', requirementId: 'req-2', versionNumber: 3, confirmed: true },
      { pageId: 'pg-tie-b', familyKey: 'c-080', requirementId: 'req-3', versionNumber: 3, confirmed: true },
      { pageId: 'pg-amb-req-a', familyKey: 'c-081', requirementId: 'req-1', versionNumber: 1, confirmed: false },
      { pageId: 'pg-amb-req-b', familyKey: 'c-081', requirementId: 'req-1', versionNumber: 2, confirmed: true },
      { pageId: 'pg-forbidden', familyKey: 'c-090', requirementId: 'req-1', versionNumber: 1, confirmed: true, forbidden: true },
    ],
  };

  const ctx = { mode: 'draft' as const, sourcePageId: 'pg-src', requirementId: 'req-1', catalog };

  // Step 1: same requirement
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-041', params: {} }, ctx), {
    ok: true, pageId: 'pg-same-req', viewKey: 'default', params: {}, via: 'draft:same_requirement',
  });
  // Step 1 ambiguity
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-081', params: {} }, ctx), {
    ok: false, reason: 'ambiguous', candidates: ['pg-amb-req-a', 'pg-amb-req-b'],
  });
  // Step 2: requirement_page_refs
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-050', params: {} }, ctx), {
    ok: true, pageId: 'pg-ref-1', viewKey: 'main', params: {}, via: 'draft:requirement_page_ref',
  });
  // Step 3: highest confirmed version
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-060', params: {} }, ctx), {
    ok: true, pageId: 'pg-conf-v2', viewKey: 'home', params: {}, via: 'draft:highest_confirmed',
  });
  // Step 3 ambiguity
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-080', params: {} }, ctx), {
    ok: false, reason: 'ambiguous', candidates: ['pg-tie-a', 'pg-tie-b'],
  });
  // Step 4: highest version overall
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-070', params: {} }, ctx), {
    ok: true, pageId: 'pg-unconf-v4', viewKey: null, params: {}, via: 'draft:highest_version',
  });
  // not_found
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-999', params: {} }, ctx), {
    ok: false, reason: 'not_found',
  });
  // forbidden target & forbidden ref kinds
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-090', params: {} }, ctx), {
    ok: false, reason: 'forbidden',
  });
  assert.deepEqual(resolveNav({ kind: 'external', href: 'https://example.com' }, ctx), {
    ok: false, reason: 'forbidden',
  });
  assert.deepEqual(resolveNav({ kind: 'back' }, ctx), {
    ok: false, reason: 'forbidden',
  });
  // same-page view & review_only
  assert.deepEqual(resolveNav({ kind: 'view', view: 'list', params: {} }, ctx), {
    ok: true, pageId: 'pg-src', viewKey: 'list', params: {}, via: 'draft:same_page_view',
  });
  assert.deepEqual(resolveNav({ kind: 'view', view: 'dialogs', params: {} }, ctx), {
    ok: false, reason: 'review_only',
  });
  assert.deepEqual(resolveNav({ kind: 'view', view: 'nonexistent', params: {} }, ctx), {
    ok: false, reason: 'not_found',
  });
});

test('resolveNav in flow mode checks outgoing edges, unique flow node, ambiguity, and draft fallback', () => {
  const flowCatalog: FlowCatalog = {
    requirementId: 'req-1',
    nodes: [
      { nodeId: 'n-start', pageId: 'pg-start', familyKey: 'c-001', viewKey: 'default' },
      { nodeId: 'n-next', pageId: 'pg-next-v2', familyKey: 'c-002', viewKey: 'detail' },
      { nodeId: 'n-unique', pageId: 'pg-unique', familyKey: 'c-003', viewKey: 'list' },
      { nodeId: 'n-dup-1', pageId: 'pg-dup-a', familyKey: 'c-004' },
      { nodeId: 'n-dup-2', pageId: 'pg-dup-b', familyKey: 'c-004' },
      { nodeId: 'n-amb-edge-1', pageId: 'pg-edge-a', familyKey: 'c-005' },
      { nodeId: 'n-amb-edge-2', pageId: 'pg-edge-b', familyKey: 'c-005' },
      { nodeId: 'n-ro', pageId: 'pg-ro', familyKey: 'c-006', reviewOnly: true },
    ],
    edges: [
      { fromNodeId: 'n-start', toNodeId: 'n-next' },
      { fromNodeId: 'n-start', toNodeId: 'n-amb-edge-1' },
      { fromNodeId: 'n-start', toNodeId: 'n-amb-edge-2' },
      { fromNodeId: 'n-start', toNodeId: 'n-ro' },
    ],
    draftCatalog: {
      pages: [
        { pageId: 'pg-outside', familyKey: 'c-099', requirementId: 'req-1', versionNumber: 1, confirmed: true, defaultView: 'home' },
      ],
    },
  };

  const ctx = {
    mode: 'flow' as const,
    sourcePageId: 'pg-start',
    flowId: 'flow-1',
    nodeId: 'n-start',
    catalog: flowCatalog,
  };

  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-002', params: {} }, ctx), {
    ok: true, pageId: 'pg-next-v2', viewKey: 'detail', params: {}, via: 'flow:outgoing_edge',
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-005', params: {} }, ctx), {
    ok: false, reason: 'ambiguous', candidates: ['pg-edge-a', 'pg-edge-b'],
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-003', params: {} }, ctx), {
    ok: true, pageId: 'pg-unique', viewKey: 'list', params: {}, via: 'flow:unique_node',
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-004', params: {} }, ctx), {
    ok: false, reason: 'ambiguous', candidates: ['pg-dup-a', 'pg-dup-b'],
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-006', params: {} }, ctx), {
    ok: false, reason: 'review_only',
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-099', params: {} }, ctx), {
    ok: true, pageId: 'pg-outside', viewKey: 'home', params: {}, via: 'flow:fallback_draft:same_requirement',
  });
  assert.deepEqual(resolveNav({ kind: 'page', pageKey: 'c-missing', params: {} }, ctx), {
    ok: false, reason: 'not_found',
  });
});

test('defaultShellProfile and assertShellProfile enforce miniprogram-only capsule invariant', () => {
  for (const kind of ENDPOINT_KINDS) {
    const profile = defaultShellProfile(kind);
    assert.doesNotThrow(() => assertShellProfile(kind, profile));
    assert.equal(profile.capsule, kind === 'miniprogram', `capsule for ${kind}`);
  }

  const mp = defaultShellProfile('miniprogram');
  assert.deepEqual(shellContentSize(mp), { width: 390, height: 844 - 46 - 22 });
  assert.equal(shellCssVars(mp)['--persim-capsule-inset'], '87px');
  assert.equal(shellCssVars(mp)['--persim-capsule-height'], '30px');

  for (const nonMp of ['mobile', 'h5', 'desktop', 'tablet', 'dashboard'] as const) {
    const bad = { ...defaultShellProfile(nonMp), capsule: true };
    assert.throws(() => assertShellProfile(nonMp, bad), /capsule is only allowed on miniprogram/);
  }

  assert.throws(
    () => assertShellProfile('mobile', { ...defaultShellProfile('mobile'), safeTop: 500, safeBottom: 400 }),
    /safe areas/,
  );
  assert.throws(
    () => assertShellProfile('desktop', { ...defaultShellProfile('desktop'), width: 0 }),
    /width must be a positive number/,
  );
});

test('ATOMIC_RULES defines all 21 rules with expected stage severities and metadata', () => {
  assert.equal(ATOMIC_RULES.length, 21);
  assert.equal(ATOMIC_RULE_IDS.length, 21);
  assert.equal(ATOMIC_RULE_BY_ID.size, 21);

  for (const id of ATOMIC_RULE_IDS) {
    const rule = ATOMIC_RULE_BY_ID.get(id);
    assert.ok(rule, `missing rule ${id}`);
    assert.ok(rule.message.length > 0);
    assert.ok(rule.fixHint.length > 0);
    assert.ok(rule.stages.length > 0);
  }

  const navResolvable = ATOMIC_RULE_BY_ID.get('P2_NAV_RESOLVABLE')!;
  assert.equal(ruleSeverityAtStage(navResolvable, 'save'), 'warn');
  assert.equal(ruleSeverityAtStage(navResolvable, 'confirm'), 'error');
  assert.equal(ruleSeverityAtStage(navResolvable, 'publish'), 'error');

  const assetClosure = ATOMIC_RULE_BY_ID.get('P2_ASSET_CLOSURE')!;
  assert.deepEqual(assetClosure.stages, ['confirm', 'publish']);

  const parentAccess = ATOMIC_RULE_BY_ID.get('P2_NO_PARENT_ACCESS')!;
  assert.equal(ruleSeverityAtStage(parentAccess, 'save'), 'warn');

  const capsuleInset = ATOMIC_RULE_BY_ID.get('P2_CAPSULE_INSET')!;
  assert.deepEqual(capsuleInset.endpointKinds, ['miniprogram']);

  const noImportant = ATOMIC_RULE_BY_ID.get('P2_NO_IMPORTANT')!;
  assert.equal(noImportant.appliesToSharedAssets, true);

  const mobileSingleView = ATOMIC_RULE_BY_ID.get('P2_MOBILE_SINGLE_VIEW')!;
  assert.equal(ruleSeverityAtStage(mobileSingleView, 'save'), 'warn');
  assert.deepEqual(mobileSingleView.endpointKinds, ['mobile', 'miniprogram', 'h5']);

  assert.equal(rulesForStage('save').length, 20);
  assert.equal(rulesForStage('confirm').length, 21);
  assert.equal(rulesForStage('publish').length, 21);
});
