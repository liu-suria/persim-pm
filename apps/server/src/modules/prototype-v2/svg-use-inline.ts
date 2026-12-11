import { parseFragment, serializeOuter } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { sha256 } from '../../utils/ids.js';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const isElement = (node: Node): node is Element => 'tagName' in node && Array.isArray((node as Element).attrs);
const children = (node: Node): Node[] => ('childNodes' in node && Array.isArray(node.childNodes) ? (node.childNodes as Node[]) : []);
/** An <svg> element to parse fragments in, so they are SVG content and not HTML. */
const svgContext = (): Element => elements(parseFragment('<svg></svg>')).find(el => el.tagName === 'svg')!;
const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value;

/** Every element of a parsed tree, depth first. */
function elements(node: Node, out: Element[] = []): Element[] {
  for (const child of children(node)) {
    if (isElement(child)) {
      out.push(child);
      elements(child, out);
      if (child.tagName === 'template' && 'content' in child) elements((child as DefaultTreeAdapterTypes.Template).content, out);
    }
  }
  return out;
}

/** `#id` references inside an element: href/xlink:href="#id" and url(#id) in any attribute or text. */
function localRefs(el: Element): string[] {
  const refs: string[] = [];
  const scan = (text: string) => {
    for (const m of text.matchAll(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g)) refs.push(m[1]!);
  };
  for (const node of [el, ...elements(el)]) {
    for (const a of node.attrs) {
      if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#')) refs.push(a.value.slice(1));
      scan(a.value);
    }
    for (const child of children(node)) if (child.nodeName === '#text') scan((child as DefaultTreeAdapterTypes.TextNode).value);
  }
  return refs;
}

/** Elements that run or embed content of their own; never copied into the document. */
const ACTIVE = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'handler',
  'animate',
  'set',
  'animatemotion',
  'animatetransform',
]);
const isActiveTag = (tagName: string): boolean => ACTIVE.has(tagName.toLowerCase());
const URL_ATTR = /^(?:href|xlink:href|src)$/i;
const SAFE_URL_RE = /^(?:#|https?:|data:image\/(?:png|jpeg|jpg|webp|gif);)/i;

/** Drops what must never run when a file's markup joins the document: scripts and inline event handlers. */
function inert(el: Element): void {
  const strip = (node: Element) => {
    node.attrs = node.attrs.filter(a => {
      if (/^on/i.test(a.name)) return false;
      const compact = a.value.replace(/[\u0000-\u0020]+/g, '');
      if (URL_ATTR.test(a.name)) return SAFE_URL_RE.test(compact);
      return !/^javascript:/i.test(compact);
    });
    node.childNodes = node.childNodes.filter(c => !(isElement(c) && isActiveTag(c.tagName)));
  };
  strip(el);
  for (const node of elements(el)) strip(node);
}

/**
 * `<use href="./assets/x.svg#id">` cannot point at a data: URL (browsers refuse external data: resources in
 * <use>), so when package assets are inlined such a reference is resolved inside the document instead: the
 * element `id` of the package SVG (usually a <symbol>), with every element it references by `#id` in the same
 * file (gradients, nested symbols), is copied once into a hidden sprite at the start of <body>, and the <use>
 * points at `#id`. The copy is made inert: no active element (script, foreignObject, embedded content) as target,
 * dependency or descendant, no on* handler or javascript: URL. Every id the copy carries that the document or
 * another file's copy already uses is renamed (`id--<file hash>`), with the references inside the copy. A file or
 * id that does not resolve leaves the reference to the general asset rewrite.
 */
export function inlineSvgUseReferences(html: string, readSvg: (file: string) => string | undefined): string {
  const taken = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]!));
  const parsed = new Map<string, Element[] | null>();
  const placed = new Map<string, string>(); // `${file}#${id}` -> id in the document
  const sprite: string[] = [];

  const fileElements = (file: string) => {
    if (!parsed.has(file)) {
      const text = readSvg(file);
      parsed.set(file, text === undefined ? null : elements(parseFragment(text.replace(/<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, ''))));
    }
    return parsed.get(file)!;
  };

  /** Places `id` of `file` (and what it references) in the sprite; returns its id in the document. */
  const place = (file: string, id: string): string | undefined => {
    const all = fileElements(file);
    if (!all) return undefined;
    const byId = new Map(all.filter(el => attr(el, 'id')).map(el => [attr(el, 'id')!, el]));
    if (!byId.has(id)) return undefined;
    const key = file + '#' + id;
    if (placed.has(key)) return placed.get(key);
    // The closure of `#id` references within this file, the requested element first. An active element
    // (script, foreignObject, embedded content) is never copied, as the target or as anything it references.
    if (isActiveTag(byId.get(id)!.tagName)) return undefined;
    const closure: string[] = [];
    const visit = (ref: string) => {
      if (closure.includes(ref) || !byId.has(ref) || isActiveTag(byId.get(ref)!.tagName)) return;
      closure.push(ref);
      for (const next of localRefs(byId.get(ref)!)) visit(next);
    };
    visit(id);
    // Nested members of the closure are copied with their ancestor, not again on their own.
    const roots = closure.filter(ref => !closure.some(other => other !== ref && elements(byId.get(other)!).includes(byId.get(ref)!)));
    const suffix = '--' + sha256(file).slice(0, 8);
    // An id nothing in the document or another copy uses yet: the id itself, else `id--<file hash>[-n]`.
    const reserved = new Set<string>();
    const freeId = (own: string) => {
      let next = own;
      for (let n = 1; taken.has(next) || reserved.has(next); n++) next = own + suffix + (n > 1 ? '-' + n : '');
      reserved.add(next);
      return next;
    };
    // Every id the copies carry (referenced or not) that the document or another copy already uses is renamed,
    // so a copy never takes over a page element's id; references inside the copies follow the new names.
    const rename = new Map<string, string>();
    const copies: Element[] = [];
    for (const ref of roots) {
      if (placed.has(file + '#' + ref)) continue;
      // Re-parsed inside an <svg> context so SVG names (linearGradient, viewBox) keep their case.
      const copy = parseFragment(svgContext(), serializeOuter(byId.get(ref)!), {}).childNodes.find(isElement)!;
      inert(copy);
      copies.push(copy);
      for (const node of [copy, ...elements(copy)]) {
        const own = attr(node, 'id');
        if (own === undefined || rename.has(own)) continue;
        rename.set(own, placed.get(file + '#' + own) ?? freeId(own));
      }
    }
    for (const ref of closure) if (!rename.has(ref)) rename.set(ref, placed.get(file + '#' + ref)!);
    const renameIdSelectors = (css: string) =>
      css.replace(/#(-?[A-Za-z_][\w-]*)/g, (m, r: string, at: number) => {
        // Not inside url(#...) (renamed above) and only an id the copy renamed.
        const before = css.slice(Math.max(0, at - 5), at);
        return rename.has(r) && rename.get(r) !== r && !/url\(\s*["']?$/.test(before) ? '#' + rename.get(r) : m;
      });
    const renameUrls = (text: string) =>
      text.replace(/url\(\s*(["']?)#([^"')\s]+)\1\s*\)/g, (m, q: string, r: string) => (rename.has(r) ? `url(${q}#${rename.get(r)}${q})` : m));
    for (const copy of copies) {
      for (const node of [copy, ...elements(copy)]) {
        for (const a of node.attrs) {
          if (a.name === 'id' && rename.has(a.value)) a.value = rename.get(a.value)!;
          else if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#') && rename.has(a.value.slice(1))) {
            a.value = '#' + rename.get(a.value.slice(1))!;
          } else a.value = renameUrls(a.value);
        }
        for (const child of node.childNodes) {
          if (child.nodeName !== '#text') continue;
          const text = child as DefaultTreeAdapterTypes.TextNode;
          text.value = renameUrls(text.value);
          // A copied <style> also selects by id (`#total{...}`): it follows the rename, so it never styles the
          // page's own element of that id.
          if (node.tagName === 'style') text.value = renameIdSelectors(text.value);
        }
      }
      sprite.push(serializeOuter(copy));
    }
    for (const [own, next] of rename) {
      placed.set(file + '#' + own, next);
      taken.add(next);
    }
    return placed.get(key);
  };

  const out = html.replace(/<use\b[^>]*>/gi, tag =>
    tag.replace(
      /((?:xlink:)?href\s*=\s*)(["'])\.\/assets\/([^"'#?]+)(?:\?[^"'#]*)?#([^"']+)\2/i,
      (match, prefix: string, quote: string, file: string, id: string) => {
        const placedId = place(file, id);
        return placedId === undefined ? match : `${prefix}${quote}#${placedId}${quote}`;
      }
    )
  );
  if (!sprite.length) return html;
  const holder =
    '<svg xmlns="http://www.w3.org/2000/svg" data-persim-sprite aria-hidden="true" focusable="false" ' +
    'style="position:absolute;width:0;height:0;overflow:hidden">' + sprite.join('') + '</svg>';
  const body = /<body\b[^>]*>/i.exec(out);
  return body ? out.slice(0, body.index + body[0].length) + holder + out.slice(body.index + body[0].length) : holder + out;
}
