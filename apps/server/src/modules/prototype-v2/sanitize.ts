import { sha256 } from '../../utils/ids.js';
import {
  getAttr,
  hasAttr,
  isElement,
  parseHtmlDoc,
  removeAttr,
  removeNode,
  serializeHtmlDoc,
  setAttr,
  textContent,
  walkHtml,
  type HtmlDocument,
  type HtmlElement,
} from './ast-helpers.js';

export interface SanitizeResult {
  html: string;
  doc: HtmlDocument;
  actions: string[];
}

const LEGACY_CHROME_CLASS_RE =
  /\b(?:device-status|status-bar|statusbar|phone-status|home-indicator|home-bar|dynamic-island|iphone-notch|preview-stage)\b/i;
const VERSIONED_SUFFIX_RE = /-v\d+$/i;
const IDREF_ATTRS = ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls'] as const;

/** Deterministic sanitization applied before the save gate (§7). */
export function sanitizeAtomicHtml(
  rawHtml: string,
  publishedCssByHash?: ReadonlyMap<string, string>
): SanitizeResult {
  const doc = parseHtmlDoc(rawHtml);
  const actions: string[] = [];

  walkHtml(doc, (node, parent) => {
    if (!isElement(node)) return;
    const tag = node.tagName.toLowerCase();

    if (tag === 'meta' && (getAttr(node, 'name') ?? '').toLowerCase() === 'viewport') {
      removeNode(node, parent);
      actions.push('stripped_viewport_meta');
      return false;
    }

    if (hasAttr(node, 'data-suria-mobile-clean')) {
      if (tag === 'style' || tag === 'script') {
        removeNode(node, parent);
        actions.push(`stripped_${tag}_suria_mobile_clean`);
        return false;
      }
      removeAttr(node, 'data-suria-mobile-clean');
      actions.push('stripped_attr_suria_mobile_clean');
    }

    if (tag === 'script' && hasAttr(node, 'data-suria-mobile-chrome')) {
      removeNode(node, parent);
      actions.push('stripped_legacy_chrome_script');
      return false;
    }

    const legacyCode = getAttr(node, 'data-page-code');
    if (legacyCode !== undefined) {
      const cleaned = legacyCode.trim().replace(VERSIONED_SUFFIX_RE, '').toLowerCase();
      removeAttr(node, 'data-page-code');
      if (cleaned && !hasAttr(node, 'data-nav')) {
        setAttr(node, 'data-nav', `page:${cleaned}`);
      }
      actions.push(`normalized_data_page_code:${legacyCode}`);
    }

    if (tag === 'style' && publishedCssByHash && publishedCssByHash.size > 0 && parent) {
      const css = textContent(node);
      const logicalPath = publishedCssByHash.get(sha256(css));
      if (logicalPath) {
        const linkEl: HtmlElement = {
          nodeName: 'link',
          tagName: 'link',
          attrs: [
            { name: 'rel', value: 'stylesheet' },
            { name: 'href', value: `persim:shared/${logicalPath}` },
          ],
          namespaceURI: node.namespaceURI,
          childNodes: [],
          parentNode: parent,
        };
        const idx = parent.childNodes.indexOf(node);
        if (idx >= 0) parent.childNodes.splice(idx, 1, linkEl);
        actions.push(`replaced_inline_css_with_shared:${logicalPath}`);
        return false;
      }
    }
  });

  return { html: serializeHtmlDoc(doc), doc, actions };
}

/** Structural heuristic for simulated device chrome (status bar, phone bezel, home bar). */
export function isStatusbarLike(el: HtmlElement, parent: HtmlElement | null): boolean {
  const cls = getAttr(el, 'class') ?? '';
  const id = getAttr(el, 'id') ?? '';
  if (LEGACY_CHROME_CLASS_RE.test(cls) || LEGACY_CHROME_CLASS_RE.test(id)) return true;
  if (/\bstatus\b/i.test(cls) && parent && /\b(?:phone|device)\b/i.test(getAttr(parent, 'class') ?? '')) return true;
  const txt = textContent(el).trim();
  return txt.length <= 40 && /\b9:41\b/.test(txt) && /(?:5G|4G|Wi-?Fi|100%|LTE)/i.test(txt);
}

/** Checks duplicate IDs and dangling IDREFs within a single view or document scope. */
export function checkIdsInSubtree(
  root: HtmlElement | HtmlDocument,
  scopeLabel: string,
  onIssue: (msg: string) => void
): void {
  const ids = new Map<string, number>();
  const refs: Array<{ attr: string; id: string }> = [];
  walkHtml(root, (node) => {
    if (!isElement(node)) return;
    if (node.tagName === 'template') return false;
    const id = getAttr(node, 'id')?.trim();
    if (id) {
      const count = (ids.get(id) ?? 0) + 1;
      ids.set(id, count);
      if (count === 2) onIssue(`Duplicate id="${id}" in ${scopeLabel}`);
    }
    for (const attr of IDREF_ATTRS) {
      const val = getAttr(node, attr)?.trim();
      if (!val) continue;
      for (const token of val.split(/\s+/)) {
        if (token) refs.push({ attr, id: token });
      }
    }
    const href = getAttr(node, 'href')?.trim();
    if (href && href.startsWith('#') && href.length > 1) {
      refs.push({ attr: 'href', id: href.slice(1) });
    }
  });
  for (const r of refs) {
    if (!ids.has(r.id)) onIssue(`Dangling IDREF ${r.attr}="${r.id}" in ${scopeLabel}`);
  }
}
