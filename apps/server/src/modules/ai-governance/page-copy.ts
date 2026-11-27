import { sha256 } from '../../utils/ids.js';

export function copyRevision(html: string, spec: string) {
  return sha256(JSON.stringify([html, spec]));
}

type CopySlot = { start: number; end: number; text: string; group: 'headings' | 'buttons' | 'placeholders' | 'longHelperSentences' };

function copySlots(html: string): CopySlot[] {
  const slots: CopySlot[] = [];
  const stack: string[] = [];
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[\w!:-]+(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;
  const raw = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'template', 'noscript', 'svg', 'math']);
  function add(text: string, offset: number, group: CopySlot['group']) {
    const value = text.trim();
    if (!value) return;
    const start = offset + text.indexOf(value);
    slots.push({ text: value, start, end: start + value.length, group });
  }
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(html))) {
    const [s] = token;
    const tag = /^<(\/?)([\w:-]+)/.exec(s);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (tag[1]) {
        const at = stack.lastIndexOf(name);
        if (at >= 0) stack.length = at;
      } else {
        const attrs = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        for (const attr of s.slice(tag[0].length).matchAll(attrs)) {
          if (attr[1].toLowerCase() !== 'placeholder' || attr[2] === undefined && attr[3] === undefined) continue;
          add(attr[2] ?? attr[3], token.index + tag[0].length + attr.index + attr[0].indexOf(attr[2] !== undefined ? '"' : "'") + 1, 'placeholders');
        }
        if (raw.has(name)) {
          if ((name === 'svg' || name === 'math') && s.endsWith('/>')) continue;
          // Raw-text contents may themselves contain apparent tags. Resume only at the real end tag.
          const close = new RegExp('</' + name + '\\s*>', 'ig');
          close.lastIndex = token.index + s.length;
          const end = close.exec(html);
          if (!end) break;
          tokens.lastIndex = close.lastIndex;
          continue;
        }
        if (!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)) stack.push(name);
      }
    } else if (!s.startsWith('<')) {
      const group = stack.includes('button') ? 'buttons' : stack.some(name => /^h[1-6]$/.test(name)) ? 'headings' : 'longHelperSentences';
      add(s, token.index, group);
    }
  }
  return slots;
}

export function extractCopyTexts(html: string) {
  const texts = { headings: new Set<string>(), buttons: new Set<string>(), placeholders: new Set<string>(), longHelperSentences: new Set<string>() };
  const limits = { headings: 15, buttons: 20, placeholders: 15, longHelperSentences: 18 };
  for (const slot of copySlots(html)) {
    if (slot.group === 'longHelperSentences' && (slot.text.length < 18 || slot.text.length > 90)) continue;
    if (texts[slot.group].size < limits[slot.group]) texts[slot.group].add(slot.text);
  }
  return { headings: [...texts.headings], buttons: [...texts.buttons], placeholders: [...texts.placeholders], longHelperSentences: [...texts.longHelperSentences] };
}

export function replacePageCopy(html: string, replacements: Array<{ from: string; to: string }>) {
  const pairs = new Map(replacements.filter(p => p.from.trim()).map(p => [p.from.trim(), p.to.trim()]));
  const parts: string[] = [];
  let cursor = 0;
  const changes: Array<{ start: number; end: number; from: string; to: string }> = [];
  for (const slot of copySlots(html)) {
    const to = pairs.get(slot.text);
    if (to === undefined || to === slot.text) continue;
    const encoded = to.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    parts.push(html.slice(cursor, slot.start), slot.group === 'placeholders' ? encoded.replaceAll('"', '&quot;').replaceAll("'", '&#39;') : encoded);
    cursor = slot.end;
    changes.push({ start: slot.start, end: slot.end, from: slot.text, to });
  }
  return { html: parts.join('') + html.slice(cursor), count: changes.length, changes };
}
