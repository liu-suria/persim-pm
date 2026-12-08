import { errorText } from '@persim/shared';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';
import { parse as parseHtml, serialize as serializeHtml } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';

export type HtmlNode = DefaultTreeAdapterTypes.Node;
export type HtmlElement = DefaultTreeAdapterTypes.Element;
export type HtmlDocument = DefaultTreeAdapterTypes.Document;
export type HtmlChildNode = DefaultTreeAdapterTypes.ChildNode;
export type HtmlParentNode = DefaultTreeAdapterTypes.ParentNode;

export function isElement(node: HtmlNode): node is HtmlElement {
  return 'tagName' in node && typeof (node as HtmlElement).tagName === 'string';
}

function isParentNode(node: HtmlNode): node is HtmlParentNode {
  return 'childNodes' in node && Array.isArray((node as HtmlParentNode).childNodes);
}

export function parseHtmlDoc(html: string): HtmlDocument {
  return parseHtml(html, { sourceCodeLocationInfo: true });
}

export function serializeHtmlDoc(doc: HtmlDocument): string {
  return serializeHtml(doc);
}

export function walkHtml(
  node: HtmlNode,
  visitor: (node: HtmlNode, parent: HtmlParentNode | null) => boolean | void,
  parent: HtmlParentNode | null = null
): void {
  const descend = visitor(node, parent);
  if (descend === false) return;
  if (isElement(node) && node.tagName === 'template' && 'content' in node) {
    const tplContent = (node as DefaultTreeAdapterTypes.Template).content;
    if (tplContent) walkHtml(tplContent, visitor, tplContent);
  }
  if (isParentNode(node)) {
    for (const child of [...node.childNodes]) {
      walkHtml(child, visitor, node);
    }
  }
}

export function getAttr(el: HtmlElement, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
}

export function hasAttr(el: HtmlElement, name: string): boolean {
  const lower = name.toLowerCase();
  return el.attrs.some((a) => a.name.toLowerCase() === lower);
}

export function setAttr(el: HtmlElement, name: string, value: string): void {
  const lower = name.toLowerCase();
  const existing = el.attrs.find((a) => a.name.toLowerCase() === lower);
  if (existing) existing.value = value;
  else el.attrs.push({ name: lower, value });
}

export function removeAttr(el: HtmlElement, name: string): void {
  const lower = name.toLowerCase();
  el.attrs = el.attrs.filter((a) => a.name.toLowerCase() !== lower);
}

export function removeNode(node: HtmlChildNode, parent: HtmlParentNode | null): void {
  if (!parent) return;
  const idx = parent.childNodes.indexOf(node);
  if (idx >= 0) parent.childNodes.splice(idx, 1);
}

export function attrsRecord(el: HtmlElement): Record<string, string> {
  const rec: Record<string, string> = {};
  for (const attr of el.attrs) rec[attr.name] = attr.value;
  return rec;
}

export function textContent(node: HtmlNode): string {
  let out = '';
  walkHtml(node, (n) => {
    if (n.nodeName === '#text' && 'value' in n) {
      out += (n as DefaultTreeAdapterTypes.TextNode).value;
    }
  });
  return out;
}

export function elementLocation(el: HtmlElement): string {
  const line = el.sourceCodeLocation?.startLine;
  return line ? `<${el.tagName}> line ${line}` : `<${el.tagName}>`;
}

export interface CssInspection {
  importantDecls: Array<{ prop: string; line?: number }>;
  rootTokenOverrides: Array<{ selector: string; prop: string; line?: number }>;
  usesCapsuleInset: boolean;
  assetRefs: Array<{ kind: 'url' | 'import' | 'image-set' | 'font-face'; ref: string; line?: number }>;
  parseError?: string;
}

const ROOT_TOKEN_PROP_RE = /^--(ui-|p-|brand(?:-|$)|primary(?:-|$))/i;
const URL_FUNC_RE = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi;
const IMAGE_SET_STR_RE = /image-set\(([^)]+)\)/gi;
const QUOTED_STR_RE = /"([^"]+)"|'([^']+)'/g;

function selectorTargetsRoot(selector: string): boolean {
  let targets = false;
  try {
    selectorParser((root) => {
      root.each((sel) => {
        const nodes = sel.nodes.filter((n) => n.type !== 'comment');
        if (nodes.length === 0) return;
        // Look at the rightmost compound selector (subject of the rule)
        let subjectStart = nodes.length - 1;
        while (subjectStart > 0 && nodes[subjectStart - 1]!.type !== 'combinator') {
          subjectStart -= 1;
        }
        const subject = nodes.slice(subjectStart);
        for (const n of subject) {
          if (n.type === 'pseudo' && n.value.toLowerCase() === ':root') targets = true;
          if (n.type === 'tag' && /^(html|body)$/i.test(n.value)) targets = true;
        }
      });
    }).processSync(selector);
  } catch {
    if (/(^|[\s,])(:root|html|body)(?=[\s,{.#\[:]|\s*$)/i.test(selector)) targets = true;
  }
  return targets;
}

function extractCssUrls(
  value: string,
  kind: 'url' | 'image-set' | 'font-face',
  line: number | undefined,
  out: CssInspection['assetRefs']
): void {
  URL_FUNC_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_FUNC_RE.exec(value)) !== null) {
    const ref = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (ref && !ref.startsWith('data:') && !ref.startsWith('#')) {
      out.push({ kind, ref, line });
    }
  }
  if (kind !== 'font-face') {
    IMAGE_SET_STR_RE.lastIndex = 0;
    let im: RegExpExecArray | null;
    while ((im = IMAGE_SET_STR_RE.exec(value)) !== null) {
      const body = im[1] ?? '';
      QUOTED_STR_RE.lastIndex = 0;
      let qm: RegExpExecArray | null;
      while ((qm = QUOTED_STR_RE.exec(body)) !== null) {
        const ref = (qm[1] ?? qm[2] ?? '').trim();
        if (ref && !ref.startsWith('data:') && !ref.startsWith('#')) {
          out.push({ kind: 'image-set', ref, line });
        }
      }
    }
  }
}

/** Parses CSS with PostCSS and extracts `!important`, root token overrides, capsule inset usage, and asset refs. */
export function inspectCss(cssText: string): CssInspection {
  const result: CssInspection = {
    importantDecls: [],
    rootTokenOverrides: [],
    usesCapsuleInset: cssText.includes('--persim-capsule-inset'),
    assetRefs: [],
  };
  if (!cssText.trim()) return result;

  let root: postcss.Root;
  try {
    root = postcss.parse(cssText);
  } catch (err) {
    result.parseError = errorText(err);
    return result;
  }

  root.walkAtRules('import', (atRule) => {
    const line = atRule.source?.start?.line;
    const raw = atRule.params.trim();
    URL_FUNC_RE.lastIndex = 0;
    const urlMatch = URL_FUNC_RE.exec(raw);
    if (urlMatch) {
      const ref = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '').trim();
      if (ref) result.assetRefs.push({ kind: 'import', ref, line });
      return;
    }
    const q = /^["']([^"']+)["']/.exec(raw);
    if (q?.[1]) result.assetRefs.push({ kind: 'import', ref: q[1].trim(), line });
  });

  root.walkDecls((decl) => {
    const line = decl.source?.start?.line;
    if (decl.important) {
      result.importantDecls.push({ prop: decl.prop, line });
    }
    if (decl.value.includes('--persim-capsule-inset')) {
      result.usesCapsuleInset = true;
    }
    const parent = decl.parent;
    if (parent && parent.type === 'rule' && ROOT_TOKEN_PROP_RE.test(decl.prop)) {
      if (selectorTargetsRoot(parent.selector)) {
        result.rootTokenOverrides.push({ selector: parent.selector, prop: decl.prop, line });
      }
    }
    const inFontFace = parent && parent.type === 'atrule' && parent.name.toLowerCase() === 'font-face';
    extractCssUrls(decl.value, inFontFace ? 'font-face' : 'url', line, result.assetRefs);
  });

  return result;
}

export interface JsInspection {
  fileNavRefs: Array<{ value: string; line?: number }>;
  absProjectPaths: Array<{ value: string; line?: number }>;
  assetStrings: Array<{ value: string; line?: number }>;
  parentAccess: Array<{ expr: string; line?: number }>;
  encodedHtml: Array<{ detail: string; line?: number }>;
  parseError?: string;
}

const HTML_FILE_STR_RE = /(?:^|\/)[^/\s?#]+\.html?(?:[?#].*)?$/i;
const ASSET_STR_RE = /^(?:\.\/)?assets\/[^\s"'`]+$/i;
const SHARED_STR_RE = /^persim:shared\/[^\s"'`]+$/i;
const ABS_PROJECT_RE =
  /(?:^\/project-assets\/|[?&]v=[^&#\s]+|\.\.\/[^/\s]+\/|^(?:[a-z][a-z0-9+.-]*:)?\/\/(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)|__prototype-assets\/)/i;

function stringValueOfNode(node: acorn.Node | null | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal' && typeof (node as acorn.Literal).value === 'string') {
    return (node as acorn.Literal).value as string;
  }
  if (node.type === 'TemplateLiteral') {
    const tpl = node as acorn.TemplateLiteral;
    if (tpl.quasis.length === 1) return tpl.quasis[0]?.value.cooked ?? tpl.quasis[0]?.value.raw ?? null;
  }
  return null;
}

function memberChain(node: acorn.Node): string[] {
  if (node.type === 'Identifier') return [(node as acorn.Identifier).name];
  if (node.type === 'MemberExpression') {
    const m = node as acorn.MemberExpression;
    const left = memberChain(m.object);
    if (!m.computed && m.property.type === 'Identifier') {
      return [...left, (m.property as acorn.Identifier).name];
    }
    if (m.computed && m.property.type === 'Literal' && typeof (m.property as acorn.Literal).value === 'string') {
      return [...left, String((m.property as acorn.Literal).value)];
    }
    return left;
  }
  return [];
}

/** Parses inline JS with Acorn and inspects navigation, asset strings, encoded HTML, and parent/top access. */
export function inspectJs(code: string): JsInspection {
  const result: JsInspection = {
    fileNavRefs: [],
    absProjectPaths: [],
    assetStrings: [],
    parentAccess: [],
    encodedHtml: [],
  };
  if (!code.trim()) return result;

  let ast: acorn.Program;
  try {
    ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  } catch {
    try {
      ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
    } catch (err) {
      result.parseError = errorText(err);
      return result;
    }
  }

  walk.simple(ast, {
    Literal(node) {
      const val = stringValueOfNode(node);
      if (!val) return;
      const line = node.loc?.start.line;
      if (ABS_PROJECT_RE.test(val)) result.absProjectPaths.push({ value: val, line });
      if (ASSET_STR_RE.test(val) || SHARED_STR_RE.test(val)) {
        result.assetStrings.push({ value: val, line });
      }
      if (/^data:text\/html/i.test(val) || /<!doctype\s+html/i.test(val)) {
        result.encodedHtml.push({ detail: val.slice(0, 60), line });
      }
    },
    AssignmentExpression(node) {
      const assign = node as acorn.AssignmentExpression;
      const chain = memberChain(assign.left);
      const last = chain[chain.length - 1];
      const prev = chain[chain.length - 2];
      const val = stringValueOfNode(assign.right);
      const line = assign.loc?.start.line;
      if (val && ((prev === 'location' && (last === 'href' || last === 'pathname')) || last === 'location')) {
        if (HTML_FILE_STR_RE.test(val.trim())) {
          result.fileNavRefs.push({ value: val, line });
        }
      }
      if (last === 'srcdoc') {
        result.encodedHtml.push({ detail: 'srcdoc assignment', line });
      }
    },
    CallExpression(node) {
      const call = node as acorn.CallExpression;
      const chain = memberChain(call.callee);
      const joined = chain.join('.');
      const line = call.loc?.start.line;
      if (/(?:^|\.)location\.(assign|replace)$/.test(joined) || /(?:^|\.)window\.open$/.test(joined) || joined === 'open') {
        const arg0 = stringValueOfNode(call.arguments[0]);
        if (arg0 && HTML_FILE_STR_RE.test(arg0.trim())) {
          result.fileNavRefs.push({ value: arg0, line });
        }
      }
      if (joined === 'document.write' || joined === 'document.writeln') {
        const arg0 = stringValueOfNode(call.arguments[0]);
        if (arg0 && /<(?:!doctype|html|head|body)\b/i.test(arg0)) {
          result.encodedHtml.push({ detail: `${joined}(...)`, line });
        }
      }
    },
    MemberExpression(node) {
      const chain = memberChain(node);
      if (chain.length < 2) return;
      const line = node.loc?.start.line;
      const [first, second] = chain;
      if (
        ((first === 'window' || first === 'self' || first === 'globalThis') &&
          (second === 'parent' || second === 'top')) ||
        first === 'parent' ||
        first === 'top'
      ) {
        result.parentAccess.push({ expr: chain.slice(0, 3).join('.'), line });
      }
    },
  });

  return result;
}
