import type { DatabaseSync } from 'node:sqlite';

export type ShellVariant = 'sidebar_top' | 'tabbar_top' | 'minimal_top' | 'none';

export interface ShellContract {
  variant: ShellVariant;
  fixedRegions: string[];
  contentSlot: string;
  version: number;
  notes: string;
}

export interface GoldenPageSummary {
  id: string;
  pageId: string;
  code: string;
  title: string;
  requirementId: string;
  confirmedVersion: number;
  note: string;
  pinnedBy: string;
  createdAt: string;
}

export const VALID_VARIANTS = new Set<ShellVariant>(['sidebar_top', 'tabbar_top', 'minimal_top', 'none']);

const DEFAULT_SHELL_BY_KIND = new Map<string, ShellContract>([
  ['web_admin', { variant: 'sidebar_top', fixedRegions: ['aside', 'header'], contentSlot: 'main', version: 1, notes: '管理后台标准左侧导航 + 顶部栏 + 主内容区' }],
  ['desktop', { variant: 'sidebar_top', fixedRegions: ['aside', 'header'], contentSlot: 'main', version: 1, notes: '桌面端左侧导航 + 顶部栏' }],
  ['miniprogram', { variant: 'tabbar_top', fixedRegions: ['header', 'nav'], contentSlot: 'main', version: 1, notes: '小程序顶部导航栏 + 底部 TabBar' }],
  ['mobile', { variant: 'tabbar_top', fixedRegions: ['header', 'nav'], contentSlot: 'main', version: 1, notes: '移动端顶部导航 + 底部标签栏' }],
  ['h5', { variant: 'minimal_top', fixedRegions: ['header'], contentSlot: 'main', version: 1, notes: 'H5 精简顶栏 + 内容区' }],
]);

export function defaultShellContract(endpointKind: string): ShellContract {
  const found = DEFAULT_SHELL_BY_KIND.get(endpointKind);
  if (found) return { ...found, fixedRegions: [...found.fixedRegions] };
  return {
    variant: 'minimal_top',
    fixedRegions: ['header'],
    contentSlot: 'main',
    version: 1,
    notes: '',
  };
}

export function parseShellContract(raw: string | null | undefined, endpointKind: string): ShellContract {
  if (!raw) return defaultShellContract(endpointKind);
  try {
    const parsed = JSON.parse(raw) as Partial<ShellContract>;
    const variant: ShellVariant =
      parsed.variant && VALID_VARIANTS.has(parsed.variant) ? parsed.variant : defaultShellContract(endpointKind).variant;
    const fixedRegions = Array.isArray(parsed.fixedRegions)
      ? parsed.fixedRegions.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 8)
      : defaultShellContract(endpointKind).fixedRegions;
    const contentSlot = typeof parsed.contentSlot === 'string' && parsed.contentSlot.trim()
      ? parsed.contentSlot.trim().slice(0, 64)
      : 'main';
    const version = Number.isInteger(parsed.version) && (parsed.version ?? 0) > 0 ? (parsed.version as number) : 1;
    const notes = typeof parsed.notes === 'string' ? parsed.notes.slice(0, 500) : '';
    return { variant, fixedRegions, contentSlot, version, notes };
  } catch {
    return defaultShellContract(endpointKind);
  }
}

export function getEndpointConsistencySummary(db: DatabaseSync, projectId: string, endpointId: string) {
  const ep = db
    .prepare('SELECT id, code, name, kind FROM endpoints WHERE id = ? AND project_id = ?')
    .get(endpointId, projectId) as { id: string; code: string; name: string; kind: string } | undefined;
  if (!ep) return null;

  const lib = db
    .prepare('SELECT id, shell_contract_json FROM ui_libraries WHERE endpoint_id = ?')
    .get(endpointId) as { id: string; shell_contract_json: string | null } | undefined;
  const shellContract = parseShellContract(lib?.shell_contract_json, ep.kind);

  const goldenRows = db
    .prepare(
      `SELECT g.id, g.page_id, g.note, g.pinned_by, g.created_at,
              p.code, p.title, p.requirement_id, p.confirmed_version
       FROM endpoint_golden_pages g
       JOIN pages p ON p.id = g.page_id AND p.deleted_at IS NULL AND p.project_id = g.project_id AND p.endpoint_id = g.endpoint_id
       WHERE g.project_id = ? AND g.endpoint_id = ?
       ORDER BY g.created_at ASC`
    )
    .all(projectId, endpointId) as Array<{
    id: string;
    page_id: string;
    note: string;
    pinned_by: string;
    created_at: string;
    code: string;
    title: string;
    requirement_id: string;
    confirmed_version: number;
  }>;

  const goldenPages: GoldenPageSummary[] = goldenRows.map((r) => ({
    id: r.id,
    pageId: r.page_id,
    code: r.code,
    title: r.title,
    requirementId: r.requirement_id,
    confirmedVersion: Number(r.confirmed_version ?? 0),
    note: r.note,
    pinnedBy: r.pinned_by,
    createdAt: r.created_at,
  }));

  return { endpoint: ep, shellContract, goldenPages };
}
