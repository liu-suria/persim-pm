import type { ProjectStatusConfigs } from '@persim/shared';
import { BUILTIN_REVIEW_STATUS_KEYS, BUILTIN_VERSION_STATUS_KEYS } from '@persim/shared';

export type StatusScope = 'version' | 'requirement' | 'page';
export type StatusUsage = Record<StatusScope, Array<{ key: string; count: number; configured: boolean; enabled: boolean }>>;

export const SCOPE_META: Array<{
  id: StatusScope;
  label: string;
  desc: string;
}> = [
  {
    id: 'version',
    label: '版本状态',
    desc: '用于上线版本规划与评审站「按版本」交付状态胶囊（如：规划中、开发中、灰度验证中、已发布）。',
  },
  {
    id: 'requirement',
    label: '需求状态',
    desc: '用于需求级评审与研发测试流转状态胶囊及首页/版本进度分布条。',
  },
  {
    id: 'page',
    label: '页面状态',
    desc: '用于原型页面的独立状态流转（支持精简为 5 态或新增「UI走查中」等专属状态，也可一键复用需求状态）。',
  },
];

export const QUICK_MARKS = [
  '○',
  '◌',
  '◈',
  '◇',
  '↻',
  '⧖',
  '▶',
  '✕',
  '↶',
  '↺',
  '◎',
  '✓',
  '⊘',
  '★',
  '▲',
];

export interface ColorPalettePreset {
  id: string;
  name: string;
  swatch: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  barColor: string;
  darkTextColor: string;
  isFilled: boolean;
  isStrikethrough?: boolean;
}

export const PRESET_PALETTES: ColorPalettePreset[] = [
  {
    id: 'slate',
    name: '灰',
    swatch: '#64748b',
    bgColor: '#edf1f4',
    textColor: '#52606b',
    borderColor: '#cbd4dc',
    barColor: '#cbd5e1',
    darkTextColor: '#c3ced8',
    isFilled: false,
  },
  {
    id: 'violet',
    name: '紫',
    swatch: '#7c3aed',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    barColor: '#7c3aed',
    darkTextColor: '#d5b7fa',
    isFilled: false,
  },
  {
    id: 'fuchsia',
    name: '洋红',
    swatch: '#c026d3',
    bgColor: '#fae8ff',
    textColor: '#86198f',
    borderColor: '#e879f9',
    barColor: '#c026d3',
    darkTextColor: '#f0abfc',
    isFilled: false,
  },
  {
    id: 'cyan',
    name: '青',
    swatch: '#0891b2',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    barColor: '#0891b2',
    darkTextColor: '#90dfec',
    isFilled: false,
  },
  {
    id: 'blue-solid',
    name: '深蓝实心',
    swatch: '#245bd6',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    barColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
  },
  {
    id: 'amber',
    name: '琥珀',
    swatch: '#eab308',
    bgColor: '#fff3bf',
    textColor: '#6b5200',
    borderColor: '#e0c24a',
    barColor: '#eab308',
    darkTextColor: '#f3dc7a',
    isFilled: false,
  },
  {
    id: 'indigo-solid',
    name: '靛蓝实心',
    swatch: '#4338ca',
    bgColor: '#4338ca',
    textColor: '#ffffff',
    borderColor: '#4338ca',
    barColor: '#4338ca',
    darkTextColor: '#b4b0ff',
    isFilled: true,
  },
  {
    id: 'red',
    name: '红',
    swatch: '#dc2626',
    bgColor: '#fde8e8',
    textColor: '#a12626',
    borderColor: '#d06666',
    barColor: '#dc2626',
    darkTextColor: '#ffb4b4',
    isFilled: false,
  },
  {
    id: 'orange',
    name: '橙',
    swatch: '#ea580c',
    bgColor: '#ffe2cc',
    textColor: '#9a3f00',
    borderColor: '#f0a766',
    barColor: '#ea580c',
    darkTextColor: '#ffbf8c',
    isFilled: false,
  },
  {
    id: 'rose-solid',
    name: '玫红实心',
    swatch: '#be185d',
    bgColor: '#be185d',
    textColor: '#ffffff',
    borderColor: '#be185d',
    barColor: '#be185d',
    darkTextColor: '#ff9fc9',
    isFilled: true,
  },
  {
    id: 'emerald',
    name: '翠绿',
    swatch: '#16a34a',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    barColor: '#16a34a',
    darkTextColor: '#a3e0b5',
    isFilled: false,
  },
  {
    id: 'deprecated',
    name: '斜线废弃',
    swatch: '#94a3b8',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    barColor: '#94a3b8',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
  },
];

export const BUILTIN_KEYS: Record<StatusScope, Set<string>> = {
  version: new Set<string>(BUILTIN_VERSION_STATUS_KEYS),
  requirement: new Set<string>(BUILTIN_REVIEW_STATUS_KEYS),
  page: new Set<string>(BUILTIN_REVIEW_STATUS_KEYS),
};

export function cloneConfigs(cfg: ProjectStatusConfigs): ProjectStatusConfigs {
  return {
    version: cfg.version.map(it => ({ ...it })),
    requirement: cfg.requirement.map(it => ({ ...it })),
    page: cfg.page.map(it => ({ ...it })),
  };
}
