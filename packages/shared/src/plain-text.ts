const OPEN = String.raw`(^|[\s（(：:，,；;。、"'“‘\[【])`;
const CLOSE = String.raw`(?=$|[\s）)：:，,；;。、"'”’\]】…!?！？])`;

/**
 * One-line preview of text that may start with PRD Markdown (requirement summaries, work-order
 * titles and goals). Deliberately minimal: it removes only the marks seen leaking into lists —
 * a heading hash at the start of a line, "##"+ headings joined into a line, **bold** that stands as
 * its own word (spaces or punctuation on both sides), code-fence lines that hold nothing but the
 * fence, and table separator rows of two or more cells — and collapses whitespace the way the
 * browser renders it anyway. Everything else is shown as written ("按 # 键", "基数**指数**系数",
 * "138****1234", "a<b", "- ¥200", "A || B", a literal "|---|", links, "<br>", "#cc1f1f").
 * Display only; the stored text is never changed, and non-empty input never becomes empty.
 * Every pattern is bounded and linear.
 */
export function plainTextPreview(raw: string | null | undefined): string {
  if (!raw) return '';
  const source = String(raw);
  let text = source;
  text = text.replace(/^[ \t]*```[\w+-]{0,20}[ \t]*$/gm, ' ');                           // fence-only lines
  text = text.replace(/\|(?:[ \t]{0,3}:?-{3,}:?[ \t]{0,3}\|){2,}/g, ' ');                 // table separator rows (2+ cells)
  text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+(?=\S)/gm, '');                              // line-start headings
  text = text.replace(/(^|[\s：:，,；;。、（(])#{2,6}[ \t]+(?=[^\s\d#])/g, '$1');             // "## 背景" joined into a line
  text = text.replace(new RegExp(`${OPEN}\\*\\*(?=[^\\s*])([^*\\n]{1,200}?[^\\s*])\\*\\*${CLOSE}`, 'g'), '$1$2'); // **bold** as a word
  text = text.replace(/\s+/g, ' ').trim();
  return text || source.replace(/\s+/g, ' ').trim();
}

/** Lower-cased visible text of the first non-empty field, for matching what a list displays. */
export function visibleSearchText(...fields: Array<string | null | undefined>): string {
  const first = fields.find(f => typeof f === 'string' && f.trim());
  return plainTextPreview(first).toLowerCase();
}

/** Text placed in HTML or SVG markup, in element content or a quoted attribute. */
export function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
