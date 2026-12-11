import type { KnownEndpointKind } from '../endpoint-kinds.js';

export const ATOMIC_RULES_VERSION = '2.1.0';

export type RuleSeverity = 'error' | 'warn';
export type GateStage = 'save' | 'confirm' | 'publish';

export const ATOMIC_RULE_IDS = [
  'P2_SINGLE_HTML',
  'P2_NO_DEVICE_CHROME',
  'P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM',
  'P2_NO_LOCAL_CSS_COPY',
  'P2_SHARED_REF_EXISTS',
  'P2_NO_ABS_PROJECT_PATH',
  'P2_NO_FILE_NAV',
  'P2_NO_META_REFRESH',
  'P2_NO_VERSIONED_CODE',
  'P2_NO_IMPORTANT',
  'P2_NO_ROOT_TOKEN_OVERRIDE',
  'P2_VIEW_CONTRACT',
  'P2_CAPSULE_INSET',
  'P2_SIZE',
  'P2_NAV_RESOLVABLE',
  'P2_ASSET_CLOSURE',
  'P2_NO_PARENT_ACCESS',
  'P2_NO_LEGACY_WRAPPER',
  'P2_CTRL_CONTRACT',
  'P2_NO_EMPTY_MEDIA',
  'P2_MOBILE_SINGLE_VIEW',
] as const;

export type AtomicRuleId = (typeof ATOMIC_RULE_IDS)[number];

export interface AtomicRuleSpec {
  id: AtomicRuleId;
  severity: RuleSeverity;
  /** Optional per-stage severity override (e.g. P2_NAV_RESOLVABLE is warn at save, error at confirm/publish). */
  stageSeverity?: Readonly<Partial<Record<GateStage, RuleSeverity>>>;
  stages: readonly GateStage[];
  message: string;
  fixHint: string;
  /** Whether deterministic sanitization can auto-fix unambiguous cases at save time. */
  autoFixable?: boolean;
  /** When set, rule only applies to the listed endpoint kinds. */
  endpointKinds?: readonly KnownEndpointKind[];
  /** When true, rule is also enforced when publishing shared assets. */
  appliesToSharedAssets?: boolean;
}

export interface GateIssue {
  ruleId: AtomicRuleId;
  severity: RuleSeverity;
  stage: GateStage;
  message: string;
  fixHint: string;
  location?: string;
}

export interface GateReport {
  ok: boolean;
  stage: GateStage;
  rulesVersion: string;
  errors: GateIssue[];
  warnings: GateIssue[];
}

/**
 * Single source of truth for the 21 atomic prototype v2 gate rules (§7).
 * Consumed by server gates, MCP tool docs, and workbench standards.
 */
export const ATOMIC_RULES: readonly AtomicRuleSpec[] = [
  {
    id: 'P2_SINGLE_HTML',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'Atomic v2 page package must contain exactly one HTML document (index.html) with no multi-file entries, HTML srcdoc, or encoded HTML in scripts.',
    fixHint: 'Consolidate all views into a single index.html using static, template, scenario, or isolated mount mode.',
  },
  {
    id: 'P2_NO_DEVICE_CHROME',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    autoFixable: true,
    message: 'Page HTML must not draw device chrome (status bar, phone bezel, or home indicator); the platform renders the device shell outside the iframe.',
    fixHint: 'Remove simulated status bar / device frame / home bar elements and lift business content to the body root.',
  },
  {
    id: 'P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'WeChat-style capsule controls are forbidden on non-miniprogram endpoints.',
    fixHint: 'Remove the capsule markup or switch the endpoint kind to miniprogram.',
  },
  {
    id: 'P2_NO_LOCAL_CSS_COPY',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    autoFixable: true,
    message: 'Atomic v2 packages must not contain local .css files or inline copies of published shared CSS assets.',
    fixHint: 'Reference shared styles via <link rel="stylesheet" href="persim:shared/<endpoint>/<name>.css"> and keep page-private CSS inside a single <style data-page>.',
  },
  {
    id: 'P2_SHARED_REF_EXISTS',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'Every persim:shared/* reference must point to an active, published shared asset in the same project.',
    fixHint: 'Publish the target shared asset first or fix the persim:shared/<endpoint>/<name> logical path.',
  },
  {
    id: 'P2_NO_ABS_PROJECT_PATH',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    autoFixable: true,
    message: 'Absolute /project-assets/ paths, cross-page directory references, and ?v= cache-busting query strings are forbidden.',
    fixHint: 'Replace with persim:shared/<endpoint>/<name> for shared assets or ./assets/<file> for page-private assets.',
  },
  {
    id: 'P2_NO_FILE_NAV',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    autoFixable: true,
    message: 'File-based or legacy navigation (href="*.html", ?entry= query views, location.href / location.assign / location.replace jumps, or inline handlers doing so) is forbidden.',
    fixHint: 'Use data-nav="view:<view-key>", data-nav="page:<family-key>", data-nav="back" or window.persim.nav(...) instead.',
  },
  {
    id: 'P2_NO_META_REFRESH',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: '<meta http-equiv="refresh"> redirect stubs are forbidden in atomic v2 pages.',
    fixHint: 'Remove the meta refresh tag and put the target content directly in index.html.',
  },
  {
    id: 'P2_NO_VERSIONED_CODE',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    autoFixable: true,
    message: 'Navigation targets must use the versionless page family key and must not include a -vN version suffix.',
    fixHint: 'Replace versioned codes like C-041-v5 with data-nav="page:c-041".',
  },
  {
    id: 'P2_NO_IMPORTANT',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    appliesToSharedAssets: true,
    message: '!important declarations are forbidden in both page styles and shared CSS assets because they invert CSS cascade layers.',
    fixHint: 'Remove !important and adjust specificity (or wrap base selectors in :where()) instead.',
  },
  {
    id: 'P2_NO_ROOT_TOKEN_OVERRIDE',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'Page styles must not override endpoint theme tokens (--ui-*, --brand, --primary) on :root, html, or body.',
    fixHint: 'Define page-local --page-* custom properties on the business root container instead.',
  },
  {
    id: 'P2_VIEW_CONTRACT',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'Views must use valid unique keys ([a-z][a-z0-9-]{0,39}), have exactly one non-review-only default view, use a consistent mount mode, have no duplicate IDs or dangling IDREFs, and provide JSON for scenario views.',
    fixHint: 'Fix view keys, ensure a single default view, avoid mixing mount modes, deduplicate IDs within each view, and supply scenario JSON.',
  },
  {
    id: 'P2_CAPSULE_INSET',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    endpointKinds: ['miniprogram'],
    message: 'Miniprogram page headers must reserve space for the platform capsule using --persim-capsule-inset.',
    fixHint: 'Apply padding-right: var(--persim-capsule-inset) (or margin-right) to the top navigation bar.',
  },
  {
    id: 'P2_SIZE',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    message: 'Page package exceeds size limits (index.html <= 512 KB, single asset <= 2 MB, total package <= 8 MB).',
    fixHint: 'Compress media assets, move shared CSS/JS to shared_assets, or trim unused markup.',
  },
  {
    id: 'P2_NAV_RESOLVABLE',
    severity: 'error',
    stageSeverity: { save: 'warn', confirm: 'error', publish: 'error' },
    stages: ['save', 'confirm', 'publish'],
    message: 'Navigation target could not be resolved (missing family, ambiguous target, or points to a review_only view).',
    fixHint: 'Create the target page, disambiguate via requirement/flow binding, or target an interactive view.',
  },
  {
    id: 'P2_ASSET_CLOSURE',
    severity: 'error',
    stages: ['confirm', 'publish'],
    message: 'All transitive asset references (CSS url()/@import/image-set()/@font-face and static JS asset strings) must resolve cleanly.',
    fixHint: 'Bundle missing local files under ./assets/* or publish missing persim:shared/* dependencies.',
  },
  {
    id: 'P2_NO_PARENT_ACCESS',
    severity: 'warn',
    stages: ['save', 'confirm', 'publish'],
    message: 'Direct access to window.parent or window.top is discouraged; use the persim runtime bridge instead.',
    fixHint: 'Replace parent/top access with persim.nav(), persim.toast(), or persim.state.',
  },
  {
    id: 'P2_NO_LEGACY_WRAPPER',
    severity: 'error',
    stages: ['save', 'confirm', 'publish'],
    appliesToSharedAssets: true,
    message: 'Legacy review wrapper classes/attributes/vars (data-review-mobile, suria-viewport-root, page-toolbar-host, --mobile-preview-width) are forbidden in atomic v2 pages.',
    fixHint: 'Remove legacy review wrapper hooks and render business content directly inside the clean atomic v2 root.',
  },
  {
    id: 'P2_CTRL_CONTRACT',
    severity: 'warn',
    stages: ['save', 'confirm', 'publish'],
    message: 'Unknown data-ctrl control name; use a canonical atomic control ID from the endpoint control library.',
    fixHint: 'Use one of the 18 canonical atomic controls — 10 general/mobile (navbar, tabs, search-bar, button, switch, badge, card, chips, foot-bar, tabbar) or 8 desktop admin (filter-bar, data-table, kpi-grid, pagination, page-header, detail-kv-card, form-section-footer, modal-specimen).',
  },
  {
    id: 'P2_NO_EMPTY_MEDIA',
    severity: 'warn',
    stages: ['save', 'confirm', 'publish'],
    message: 'Empty .cover/.thumb media container detected without <img>, <svg>, text, or inline background-image.',
    fixHint: 'Insert a real image, crisp SVG icon, or background-image so no blank placeholder box renders.',
  },
  {
    id: 'P2_MOBILE_SINGLE_VIEW',
    severity: 'warn',
    stages: ['save', 'confirm', 'publish'],
    endpointKinds: ['mobile', 'miniprogram', 'h5'],
    message: 'Mobile/Miniprogram/H5 pages should be single-view screens; multiple <template data-view> screens are hidden from the flow canvas.',
    fixHint: 'Split each reviewable mobile screen into its own independent page and connect them on the requirement flow board.',
  },
];

export const ATOMIC_RULE_BY_ID: ReadonlyMap<AtomicRuleId, AtomicRuleSpec> = new Map(
  ATOMIC_RULES.map((rule) => [rule.id, rule]),
);

/** Returns the effective severity of a rule at a specific gate stage. */
export function ruleSeverityAtStage(rule: AtomicRuleSpec, stage: GateStage): RuleSeverity {
  return rule.stageSeverity?.[stage] ?? rule.severity;
}

/** Returns all rules active at the given gate stage. */
export function rulesForStage(stage: GateStage): AtomicRuleSpec[] {
  return ATOMIC_RULES.filter((rule) => rule.stages.includes(stage));
}
