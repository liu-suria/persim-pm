import { parse, serialize } from 'parse5';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import type { EndpointKind } from '../../packages/shared/src/endpoint-kinds.js';
import type { StatusbarTone } from '../../packages/shared/src/prototype-v2/contract.js';
import type { MigrationIssue } from './types.js';

interface P5Attr {
  name: string;
  value: string;
}

export interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: P5Attr[];
  childNodes?: P5Node[];
  parentNode?: P5Node;
  value?: string;
  content?: P5Node;
}

const CHROME_EXACT_CLASSES = new Set([
  'statusbar',
  'status-bar',
  'ios-status-bar',
  'phone-status',
  'device-status',
  'mini-app-statusbar',
  'device-notch',
  'device-home-bar',
  'home-indicator',
  'page-toolbar',
]);

const CHROME_WRAPPER_CLASSES = new Set([
  'phone',
  'screen-phone',
  'device',
  'preview-stage',
  'mini-app-shell',
  'phone-frame',
  'device-frame',
  'device-screen',
]);

const LEGACY_SHELL_SCRIPTS = [
  'mini-app-shell.js',
  'suria-mobile-clean',
  'screen-clean-',
  'mobile-review',
  'page-toolbar',
  'page-flow-nav.js',
];

const CHROME_CSS_CLASSES = new Set([
  ...CHROME_EXACT_CLASSES,
  ...CHROME_WRAPPER_CLASSES,
  'platform-review-toolbar',
]);

export function getAttr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value;
}

export function setAttr(node: P5Node, name: string, value: string): void {
  if (!node.attrs) node.attrs = [];
  const existing = node.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (existing) existing.value = value;
  else node.attrs.push({ name, value });
}

export function removeAttr(node: P5Node, name: string): void {
  if (!node.attrs) return;
  node.attrs = node.attrs.filter((a) => a.name.toLowerCase() !== name.toLowerCase());
}

export function getClassList(node: P5Node): string[] {
  const cls = getAttr(node, 'class') ?? '';
  return cls.trim().split(/\s+/).filter(Boolean);
}

export function getTextContent(node: P5Node): string {
  if (node.nodeName === '#text') return node.value ?? '';
  let out = '';
  for (const ch of node.childNodes ?? []) out += getTextContent(ch);
  return out;
}

function isStatusbarLikeStatusNode(node: P5Node, parentClasses: string[]): 'high' | 'low' | 'no' {
  const text = getTextContent(node).trim();
  const hasTime = /\b(?:9:41|1[0-2]:[0-5]\d|0?[1-9]:[0-5]\d|2[0-3]:[0-5]\d)\b/.test(text);
  const hasSignalOrBattery = /5G|4G|Wi-?Fi|100%|🔋|📶|signal|battery|statusbar/i.test(text + ' ' + serialize(node as never));
  const inPhone = parentClasses.some((c) => CHROME_WRAPPER_CLASSES.has(c));
  if (inPhone && (hasTime || hasSignalOrBattery || text.length <= 24)) return 'high';
  if (hasTime && hasSignalOrBattery && text.length <= 40) return 'high';
  if (inPhone && text.length === 0) return 'high';
  if (hasTime && text.length <= 20) return 'low';
  return 'no';
}

function isCapsuleChromeNode(node: P5Node, endpointKind: EndpointKind): 'high' | 'low' | 'no' {
  if (endpointKind === 'miniprogram') return 'no';
  const text = getTextContent(node).trim();
  // Real WeChat capsule typically has no text or only dots/circle icons (••• / ○)
  const cleanText = text.replace(/[•·●○◎◯\s|丨/\\-]/g, '');
  if (cleanText.length === 0) return 'high';
  // If it contains Chinese/English business text, it's probably a business pill button
  if (cleanText.length <= 4 && /更多|关闭/.test(cleanText)) return 'low';
  return 'no';
}

export interface StripHtmlResult {
  html: string;
  removedNodes: number;
  unwrappedNodes: number;
  statusbarTone: StatusbarTone;
  issues: MigrationIssue[];
}

export function stripChromeFromHtml(
  rawHtml: string,
  endpointKind: EndpointKind,
  fileLabel = 'index.html',
): StripHtmlResult {
  const doc = parse(rawHtml) as unknown as P5Node;
  let removedNodes = 0;
  let unwrappedNodes = 0;
  let statusbarTone: StatusbarTone = 'dark';
  const issues: MigrationIssue[] = [];

  function shouldRemove(node: P5Node, parentClasses: string[]): boolean {
    if (!node.tagName) return false;
    const tag = node.tagName.toLowerCase();
    const id = (getAttr(node, 'id') ?? '').toLowerCase();
    const classes = getClassList(node);

    // <meta name="viewport"> is injected by platform (§4.1)
    if (tag === 'meta' && (getAttr(node, 'name') ?? '').toLowerCase() === 'viewport') {
      return true;
    }

    // <style data-suria-mobile-clean>
    if (tag === 'style' && getAttr(node, 'data-suria-mobile-clean') !== undefined) {
      return true;
    }

    // Legacy shell/clean scripts
    if (tag === 'script') {
      const src = (getAttr(node, 'src') ?? '').toLowerCase();
      if (src && LEGACY_SHELL_SCRIPTS.some((s) => src.includes(s))) return true;
      if (getAttr(node, 'data-suria-mobile-clean') !== undefined) return true;
      if (!src) {
        const body = getTextContent(node);
        if (/data-suria-mobile-clean|platform-review-toolbar|mini-app-statusbar/.test(body) && body.length < 4000) {
          return true;
        }
      }
    }

    // Never remove document root containers (html/head/body); only strip legacy toolbar attrs from body
    if (tag === 'html' || tag === 'head' || tag === 'body') {
      if (tag === 'body') {
        for (const attr of ['data-toolbar-code', 'data-toolbar-area', 'data-toolbar-module', 'data-toolbar-page', 'data-toolbar-tabs', 'data-page-flow-nav']) {
          removeAttr(node, attr);
        }
      }
      return false;
    }

    // Explicit platform review toolbar
    if (id === 'platform-review-toolbar') {
      return true;
    }

    // Explicit chrome classes
    if (classes.some((c) => CHROME_EXACT_CLASSES.has(c))) {
      // Detect light statusbar tone before removal
      if (classes.some((c) => /light|white|dark-bg/i.test(c))) statusbarTone = 'light';
      const style = getAttr(node, 'style') ?? '';
      if (/color\s*:\s*(#fff|#ffffff|white)/i.test(style)) statusbarTone = 'light';
      return true;
    }

    // Structural .phone > .status or .status heuristic
    if (classes.includes('status')) {
      const verdict = isStatusbarLikeStatusNode(node, parentClasses);
      if (verdict === 'high') return true;
      if (verdict === 'low') {
        issues.push({
          code: 'LOW_CONFIDENCE_CHROME',
          severity: 'warn',
          message: `Ambiguous .status element retained in ${fileLabel}`,
          file: fileLabel,
        });
      }
    }

    // Non-miniprogram .capsule
    if (classes.includes('capsule')) {
      const verdict = isCapsuleChromeNode(node, endpointKind);
      if (verdict === 'high') return true;
      if (verdict === 'low') {
        issues.push({
          code: 'LOW_CONFIDENCE_CHROME',
          severity: 'warn',
          message: `Ambiguous .capsule element retained in ${fileLabel}`,
          file: fileLabel,
        });
      }
    }

    return false;
  }

  function isWrapper(node: P5Node): boolean {
    if (!node.tagName) return false;
    const tag = node.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body' || tag === 'head') return false;
    const classes = getClassList(node);
    return classes.some((c) => CHROME_WRAPPER_CLASSES.has(c));
  }

  function walk(parent: P5Node, parentClasses: string[]): void {
    if (!parent.childNodes || parent.childNodes.length === 0) return;
    const nextChildren: P5Node[] = [];
    for (const child of parent.childNodes) {
      if (shouldRemove(child, parentClasses)) {
        removedNodes++;
        continue;
      }
      const childClasses = getClassList(child);
      if (isWrapper(child)) {
        // First recursively process children inside the wrapper (passing wrapper's classes so .phone > .status is caught)
        walk(child, childClasses);
        unwrappedNodes++;
        for (const grand of child.childNodes ?? []) {
          grand.parentNode = parent;
          nextChildren.push(grand);
        }
        continue;
      }
      walk(child, childClasses);
      nextChildren.push(child);
    }
    parent.childNodes = nextChildren;
  }

  walk(doc, []);
  return {
    html: serialize(doc as never),
    removedNodes,
    unwrappedNodes,
    statusbarTone,
    issues,
  };
}

export interface StripCssResult {
  css: string;
  removedRules: number;
  strippedImportant: number;
}

function selectorTargetsOnlyChrome(selector: string, endpointKind: EndpointKind): boolean {
  let hasChrome = false;
  let hasNonChrome = false;
  try {
    selectorParser((root) => {
      root.walk((node) => {
        if (node.type === 'class') {
          if (CHROME_CSS_CLASSES.has(node.value) || (endpointKind !== 'miniprogram' && node.value === 'capsule')) {
            hasChrome = true;
          } else {
            hasNonChrome = true;
          }
        } else if (node.type === 'id') {
          if (node.value === 'platform-review-toolbar') {
            hasChrome = true;
          } else {
            hasNonChrome = true;
          }
        }
      });
    }).processSync(selector);
  } catch {
    return false;
  }
  return hasChrome && !hasNonChrome;
}

const ROOT_TOKEN_OVERRIDE_RE = /^--(?:ui-|brand|primary|accent|warning|danger|success|bg|surface|text|border|radius|shadow)/i;

export function stripChromeCss(
  rawCss: string,
  endpointKind: EndpointKind,
  options: { stripRootTokenOverrides?: boolean } = {},
): StripCssResult {
  let removedRules = 0;
  let strippedImportant = 0;

  let root: postcss.Root;
  try {
    root = postcss.parse(rawCss);
  } catch {
    // Fallback: regex strip !important if CSS has syntax error
    const cleaned = rawCss.replace(/\s*!important\b/gi, () => {
      strippedImportant++;
      return '';
    });
    return { css: cleaned, removedRules: 0, strippedImportant };
  }

  root.walkRules((rule) => {
    // Strip arms-race prefixes like html body.page-toolbar-host[...]
    if (rule.selector.includes('page-toolbar-host')) {
      rule.selector = rule.selector
        .replace(/html\s+body\.page-toolbar-host(?:\[[^\]]*\])?\s*/g, '')
        .replace(/body\.page-toolbar-host(?:\[[^\]]*\])?\s*/g, '')
        .trim();
      if (!rule.selector) {
        rule.remove();
        removedRules++;
        return;
      }
    }

    const parts = rule.selectors.filter((sel) => !selectorTargetsOnlyChrome(sel, endpointKind));
    if (parts.length === 0) {
      rule.remove();
      removedRules++;
      return;
    }
    if (parts.length !== rule.selectors.length) {
      rule.selector = parts.join(', ');
    }

    const isRootSelector = /^(?::root|html|body)$/i.test(rule.selector.trim());

    rule.walkDecls((decl) => {
      if (decl.important) {
        decl.important = false;
        strippedImportant++;
      }
      // D6: fixed light mode — remove color-scheme: light dark
      if (decl.prop.toLowerCase() === 'color-scheme' && /dark/i.test(decl.value)) {
        decl.remove();
        return;
      }
      // P2_NO_ROOT_TOKEN_OVERRIDE
      if (options.stripRootTokenOverrides && isRootSelector && ROOT_TOKEN_OVERRIDE_RE.test(decl.prop)) {
        decl.remove();
      }
    });

    if (rule.nodes.length === 0) {
      rule.remove();
      removedRules++;
    }
  });

  // Remove empty @media blocks left behind
  root.walkAtRules((atRule) => {
    if ((atRule.name === 'media' || atRule.name === 'supports') && (!atRule.nodes || atRule.nodes.length === 0)) {
      atRule.remove();
    }
  });

  return {
    css: root.toString(),
    removedRules,
    strippedImportant,
  };
}

export function scopeCssToView(rawCss: string, viewKey: string): string {
  if (!rawCss.trim()) return '';
  let root: postcss.Root;
  try {
    root = postcss.parse(rawCss);
  } catch {
    return rawCss;
  }

  const prefix = `:where([data-active-view="${viewKey}"])`;
  root.walkRules((rule) => {
    // Skip keyframes rules
    const parent = rule.parent;
    if (parent && parent.type === 'atrule' && /keyframes$/i.test((parent as postcss.AtRule).name)) {
      return;
    }
    rule.selectors = rule.selectors.map((sel) => {
      const trimmed = sel.trim();
      if (!trimmed || trimmed.startsWith(':where([data-active-view=')) return trimmed;
      if (/^(?::root|html|body)$/i.test(trimmed)) return prefix;
      if (/^(?:html|body)\s+/i.test(trimmed)) {
        return `${prefix} ${trimmed.replace(/^(?:html|body)\s+/i, '')}`;
      }
      return `${prefix} ${trimmed}`;
    });
  });

  return root.toString();
}
