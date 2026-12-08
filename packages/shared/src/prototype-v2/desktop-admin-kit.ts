/**
 * The PC admin (ProTable v3.1) shared asset kit: the one list the starter template, the workbench
 * standards, the work-order brief and the project seeder all read. Stylesheets load before scripts,
 * each group in dependency order.
 */
export const PROTABLE_CONTRACT_VERSION = 'v3.1';

export const DESKTOP_ADMIN_SHARED_ASSETS = [
  { logicalPath: 'desktop/admin-tokens.css', kind: 'css', title: 'PC 管理后台 · 设计令牌' },
  { logicalPath: 'desktop/admin-layout.css', kind: 'css', title: 'PC 管理后台 · 布局与筛选控件' },
  { logicalPath: 'desktop/admin-components.css', kind: 'css', title: 'PC 管理后台 · 按钮、弹窗与选择器' },
  { logicalPath: 'desktop/admin-core.js', kind: 'js', title: 'PC 管理后台 · 运行时核心' },
  { logicalPath: 'desktop/admin-picker.js', kind: 'js', title: 'PC 管理后台 · 双栏选择器' },
  { logicalPath: 'desktop/admin-table.js', kind: 'js', title: 'PC 管理后台 · ProTable 筛选与表格' },
  { logicalPath: 'desktop/admin-modal.js', kind: 'js', title: 'PC 管理后台 · 三段式弹窗' },
] as const;

/** The `<head>` tags a PC admin page uses to load the kit. */
export function desktopAdminAssetTags(): string {
  return DESKTOP_ADMIN_SHARED_ASSETS.map(asset =>
    asset.kind === 'css'
      ? `<link rel="stylesheet" href="persim:shared/${asset.logicalPath}" />`
      : `<script src="persim:shared/${asset.logicalPath}" defer></script>`
  ).join('\n');
}

/** The kit's file names as one inline list, e.g. for standards and briefs. */
export function desktopAdminAssetList(): string {
  return DESKTOP_ADMIN_SHARED_ASSETS.map(asset => '`' + asset.logicalPath + '`').join('、');
}
