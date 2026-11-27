import type { SiteMode } from './types.js';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * 三站独立 Favicon SVG 生成器：
 * - workbench: 暖柿红中枢几何标（工作台）
 * - internal-preview: 琥珀橙带「预」角标（内部/本地评审预览站）
 * - formal-review: 翡翠绿或项目品牌色正式发布标（对外正式评审站；若项目配置了自定义 Logo 则优先直接返回 Logo）
 */
export function buildSiteFaviconSvg(
  mode: SiteMode,
  options: { brandColor?: string; monogram?: string } = {}
): string {
  const safeMono = escapeXml(([...(options.monogram || '柿')][0] || '柿').toUpperCase());
  const customColor = /^#[0-9a-fA-F]{6}$/.test(options.brandColor || '') ? options.brandColor! : '';

  if (mode === 'workbench') {
    const bg = customColor || '#D95D39';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="${bg}"/>
  <rect x="13" y="14" width="16" height="16" rx="4" fill="#FFFFFF"/>
  <rect x="35" y="14" width="16" height="16" rx="4" fill="#FFFFFF" fill-opacity="0.72"/>
  <rect x="13" y="36" width="16" height="14" rx="4" fill="#FFFFFF" fill-opacity="0.72"/>
  <rect x="35" y="36" width="16" height="14" rx="4" fill="#FFFFFF"/>
</svg>`;
  }

  if (mode === 'internal-preview') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#D97706"/>
  <path d="M14 32c4.5-8.5 11-13 18-13s13.5 4.5 18 13c-4.5 8.5-11 13-18 13s-13.5-4.5-18-13Z" fill="none" stroke="#FFFFFF" stroke-width="4.5" stroke-linejoin="round"/>
  <circle cx="32" cy="32" r="6" fill="#FFFFFF"/>
  <rect x="36" y="4" width="24" height="20" rx="6" fill="#111827"/>
  <text x="48" y="18" text-anchor="middle" font-size="12" font-weight="700" font-family="system-ui,sans-serif" fill="#FDE68A">预</text>
</svg>`;
  }

  // formal-review
  const bg = customColor || '#059669';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="${bg}"/>
  <text x="32" y="41" text-anchor="middle" font-size="28" font-weight="700" font-family="system-ui,sans-serif" fill="#FFFFFF">${safeMono}</text>
  <circle cx="52" cy="12" r="8" fill="#FFFFFF"/>
  <path d="M48.5 12.2 51 14.7 55.8 9.8" fill="none" stroke="${bg}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

export function siteTitlePrefix(mode: SiteMode): string {
  if (mode === 'workbench') return '[工作台] ';
  if (mode === 'internal-preview') return '[内部预览] ';
  return '';
}
