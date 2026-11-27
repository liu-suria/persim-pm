import { buildSiteFaviconSvg, siteTitlePrefix, type SiteMode } from '@persim/shared';

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function inferFaviconType(href: string): string | null {
  const lower = href.trim().toLowerCase();
  if (lower.startsWith('data:image/svg+xml') || lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.startsWith('data:image/png') || lower.endsWith('.png')) return 'image/png';
  if (lower.startsWith('data:image/jpeg') || lower.startsWith('data:image/jpg') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.startsWith('data:image/webp') || lower.endsWith('.webp')) return 'image/webp';
  if (lower.startsWith('data:image/x-icon') || lower.endsWith('.ico')) return 'image/x-icon';
  return null;
}

/** v2.15 the one place that points the browser-tab icon at a URL (workbench and review site). */
export function setFavicon(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  const mime = inferFaviconType(href);
  if (mime) link.type = mime;
  else link.removeAttribute('type');
  link.href = href;
}

export function applySiteBrowserChrome(
  mode: SiteMode,
  options: {
    brandColor?: string;
    monogram?: string;
    logoUrl?: string | null;
    pageTitle?: string;
  } = {}
): void {
  if (typeof document === 'undefined') return;

  if (mode === 'formal-review' && options.logoUrl) {
    setFavicon(options.logoUrl.trim());
  } else {
    setFavicon(svgToDataUrl(buildSiteFaviconSvg(mode, { brandColor: options.brandColor, monogram: options.monogram })));
  }

  const baseTitle = options.pageTitle || '柿柿 AI · 产品工作台';
  document.title = `${siteTitlePrefix(mode)}${baseTitle}`;
}
