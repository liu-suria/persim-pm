/** Resolve entry spotlight caption, DOM-lookup keywords, and fallback coordinates (`nodeLabel` starts with `入口：`). */
export function resolveEntryHighlight(nodeLabel?: string | null): {
  caption: string;
  keywords: string[];
  style: { top: string; left: string; width: string; height: string };
} | null {
  const raw = (nodeLabel ?? '').trim();
  if (!raw.startsWith('入口：') && !raw.startsWith('入口:')) return null;
  const caption = raw.replace(/^入口[:：]\s*/, '') || '流程入口';
  const parts = caption.split(/[·・\-\s/]+/).map(s => s.trim()).filter(Boolean);
  const tail = parts[parts.length - 1] || caption;
  const keywords = Array.from(new Set([tail, caption, ...parts]));
  return { caption, keywords, style: { top: '16%', left: '6%', width: '88%', height: '14%' } };
}
