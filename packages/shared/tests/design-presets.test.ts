import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STYLE_PRESETS,
  UI_TOKEN_SPECS,
  compileEndpointDesignMd,
  contrastRatio,
  getStylePresetById,
  normalizeTokenValue,
  resolveUiTokens
} from '../src/index.js';

const EXPECTED_PRESET_IDS = [
  'warm-stone-saas',
  'linear-precision',
  'mercury-fintech',
  'retail-brand-red',
  'consumer-coral',
  'fresh-commerce-green',
  'vercel-monochrome',
  'apple-hig-airy',
  'editorial-amber',
  'enterprise-cobalt',
  'obsidian-dark-ops',
  'medical-calm-teal'
];

const BASE_KEYS = UI_TOKEN_SPECS.filter(s => s.base).map(s => s.key);

test('STYLE_PRESETS: contains exactly 12 distinct curated presets with valid base tokens', () => {
  assert.equal(STYLE_PRESETS.length, 12);

  const ids = STYLE_PRESETS.map(p => p.id);
  assert.equal(new Set(ids).size, 12, 'preset IDs must be unique');
  assert.deepEqual(ids, EXPECTED_PRESET_IDS);

  for (const preset of STYLE_PRESETS) {
    assert.equal(getStylePresetById(preset.id), preset);
    for (const key of BASE_KEYS) {
      const value = preset.baseTokens[key];
      assert.ok(value, `preset "${preset.id}" is missing base token "${key}"`);
      assert.notEqual(
        normalizeTokenValue(key, value),
        null,
        `preset "${preset.id}" has invalid value "${value}" for token "${key}"`
      );
    }
  }
});

test('STYLE_PRESETS: all 12 presets achieve WCAG AA (>= 4.5:1) across all 4 required contrast pairs', () => {
  const pairs: Array<[string, string]> = [
    ['onPrimary', 'primary'],
    ['textPrimary', 'cardBg'],
    ['textSecondary', 'cardBg'],
    ['navText', 'navBg']
  ];

  for (const preset of STYLE_PRESETS) {
    // Check both with explicit preset navBg (manualKeys: ['navBg']) and default derived resolution
    const resolvedWithNav = resolveUiTokens('web', {
      values: preset.baseTokens,
      manualKeys: ['navBg']
    });
    const resolvedDefault = resolveUiTokens('web', {
      values: preset.baseTokens
    });

    for (const [label, resolved] of [
      ['preset navBg', resolvedWithNav],
      ['default derived', resolvedDefault]
    ] as const) {
      for (const [fgKey, bgKey] of pairs) {
        const fg = resolved.tokens[fgKey]!;
        const bg = resolved.tokens[bgKey]!;
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 4.5,
          `preset "${preset.id}" (${label}) failed WCAG AA for ${fgKey} (${fg}) vs ${bgKey} (${bg}): ${ratio.toFixed(2)}:1`
        );
      }
    }
  }
});

test('compileEndpointDesignMd: outputs deterministic DESIGN.md with all required sections and pinned references', () => {
  const preset = getStylePresetById('warm-stone-saas')!;
  const resolved = resolveUiTokens('web', {
    values: preset.baseTokens,
    manualKeys: ['navBg']
  });

  const md = compileEndpointDesignMd({
    projectName: 'Persim Workbench',
    endpointName: 'Web Admin',
    endpointKind: 'web',
    resolved,
    presetName: preset.name,
    pinnedReferences: [
      {
        id: 'ref-linear-table',
        title: 'Linear Issue List',
        categoryZh: '列表与表格',
        summary: '高密度单行列表与快捷状态切换'
      },
      {
        id: 'ref-stripe-kpi',
        title: 'Stripe Revenue Overview'
      }
    ],
    extraNotes: 'All currency amounts must display 2 decimal places.'
  });

  // Deterministic check
  const mdAgain = compileEndpointDesignMd({
    projectName: 'Persim Workbench',
    endpointName: 'Web Admin',
    endpointKind: 'web',
    resolved,
    presetName: preset.name,
    pinnedReferences: [
      {
        id: 'ref-linear-table',
        title: 'Linear Issue List',
        categoryZh: '列表与表格',
        summary: '高密度单行列表与快捷状态切换'
      },
      {
        id: 'ref-stripe-kpi',
        title: 'Stripe Revenue Overview'
      }
    ],
    extraNotes: 'All currency amounts must display 2 decimal places.'
  });
  assert.equal(md, mdAgain);

  // Required sections & tokens
  assert.match(md, /# DESIGN\.md — Persim Workbench \/ Web Admin/);
  assert.match(md, /暖石极简 SaaS/);
  assert.match(md, /## 2\. Color Roles & CSS Variables/);
  assert.match(md, /`--ui-primary`/);
  assert.match(md, /`#b84a14`/);
  assert.match(md, /## 3\. Typography, Line-Height & Tabular-Nums/);
  assert.match(md, /1\.2/);
  assert.match(md, /1\.35/);
  assert.match(md, /1\.6/);
  assert.match(md, /text-wrap: balance/);
  assert.match(md, /text-wrap: pretty/);
  assert.match(md, /tabular-nums/);
  assert.match(md, /## 4\. Spacing, Radius, Control Height, Density & Elevation/);
  assert.match(md, /## 5\. Motion Physics/);
  assert.match(md, /--spring-snap/);
  assert.match(md, /--spring-glide/);
  assert.match(md, /--spring-flow/);
  assert.match(md, /prefers-reduced-motion/);
  assert.match(md, /## 6\. Do & Don't Guardrails for AI Coding Agents/);
  assert.match(md, /## 7\. Pinned Design References/);
  assert.match(md, /Linear Issue List/);
  assert.match(md, /ref-linear-table/);
  assert.match(md, /高密度单行列表与快捷状态切换/);
  assert.match(md, /Stripe Revenue Overview/);
  assert.match(md, /All currency amounts must display 2 decimal places\./);

  // Without pinned references, section 7 should be omitted
  const mdNoRefs = compileEndpointDesignMd({
    projectName: 'Persim Workbench',
    endpointName: 'Web Admin',
    endpointKind: 'web',
    resolved
  });
  assert.doesNotMatch(mdNoRefs, /Pinned Design References/);
});
