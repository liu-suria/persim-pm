import { Fragment, type ReactNode } from 'react';
import { MermaidBlock } from './MermaidBlock';

interface MarkdownRendererProps {
  content: string;
  brandColor?: string;
  fontSize?: 'sm' | 'md' | 'lg';
}

const FONT_SIZE_ROOT_CLASS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'text-[13px]',
  md: 'text-[14.5px]',
  lg: 'text-[17px]',
};

function isSafeHref(href: string): boolean {
  const trimmed = href.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('#')
  );
}

export function renderInline(text: string, keyPrefix = 'inline'): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: `code`, [label](url), **bold**, *italic*
  const tokenRegex = /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[0.86em] text-[#44403C]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-ink">
          {renderInline(token.slice(2, -2), key)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-[#44403C]">
          {renderInline(token.slice(1, -1), key)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        if (isSafeHref(href)) {
          nodes.push(
            <a
              key={key}
              href={href}
              target={href.startsWith('#') ? undefined : '_blank'}
              rel={href.startsWith('#') ? undefined : 'noopener noreferrer'}
              className="underline decoration-[#D6CBC0] underline-offset-2 hover:text-ink"
            >
              {label}
            </a>
          );
        } else {
          nodes.push(label);
        }
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

export function MarkdownRenderer({
  content,
  brandColor = '#059669',
  fontSize = 'md',
}: MarkdownRendererProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Blank line
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (lang.toLowerCase() === 'mermaid') {
        blocks.push(<MermaidBlock key={`mmd-${i}`} chart={codeLines.join('\n')} />);
        continue;
      }
      blocks.push(
        <div
          key={`code-${i}`}
          className="my-4 overflow-hidden rounded-xl border border-line bg-ink"
        >
          {lang && (
            <div className="border-b border-white/10 px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-stone-400">
              {lang}
            </div>
          )}
          <pre className="overflow-x-auto p-4 font-mono text-[0.9em] leading-relaxed text-stone-100">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-6 border-line" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const key = `h-${i}`;
      if (level === 1) {
        blocks.push(
          <h1
            key={key}
            className="mb-4 mt-6 border-b border-[#EFE8DF] pb-2.5 text-[1.65em] font-bold tracking-tight text-ink first:mt-0"
          >
            {renderInline(text, key)}
          </h1>
        );
      } else if (level === 2) {
        blocks.push(
          <h2
            key={key}
            className="mb-3 mt-7 flex items-center gap-2 text-[1.25em] font-bold tracking-tight text-ink"
          >
            <span
              className="inline-block h-4 w-1 rounded-full"
              style={{ backgroundColor: brandColor }}
            />
            <span>{renderInline(text, key)}</span>
          </h2>
        );
      } else if (level === 3) {
        blocks.push(
          <h3 key={key} className="mb-2 mt-5 text-[1.06em] font-semibold text-ink">
            {renderInline(text, key)}
          </h3>
        );
      } else {
        const Heading = level === 4 ? 'h4' : level === 5 ? 'h5' : 'h6';
        blocks.push(
          <Heading key={key} className="mb-1.5 mt-4 text-[0.96em] font-semibold text-[#44403C]">
            {renderInline(text, key)}
          </Heading>
        );
      }
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      const start = i;
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${start}`}
          className="my-4 rounded-r-xl border-l-4 bg-canvas px-4 py-3 text-[0.95em] leading-relaxed text-ink-secondary"
          style={{ borderLeftColor: brandColor }}
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx} className={idx > 0 ? 'mt-1.5' : ''}>
              {renderInline(ql, `bq-${start}-${idx}`)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Markdown Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      const headers = parseTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${start}`}
          className="my-4 overflow-x-auto rounded-xl border border-line"
        >
          <table className="w-full border-collapse text-left text-[0.95em]">
            <thead>
              <tr className="border-b border-line bg-canvas">
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    className="px-3.5 py-2.5 text-[0.86em] font-semibold text-[#44403C]"
                  >
                    {renderInline(h, `th-${start}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1EAE0] bg-white">
              {rows.map((row, ri) => (
                <tr key={ri} className="hover:bg-[#FCFBF9]">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3.5 py-2.5 text-[#44403C]">
                      {renderInline(row[ci] ?? '', `td-${start}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list (including task checkboxes)
    if (/^[-*+]\s+/.test(trimmed)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${start}`} className="my-3 space-y-1.5 pl-5 text-[1em] leading-relaxed text-[#44403C]">
          {items.map((item, idx) => {
            const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(item);
            if (taskMatch) {
              const checked = taskMatch[1].toLowerCase() === 'x';
              return (
                <li key={idx} className="flex list-none -ml-5 items-start gap-2">
                  <span
                    className={`mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                      checked
                        ? 'border-transparent text-white'
                        : 'border-[#D6CBC0] bg-white text-transparent'
                    }`}
                    style={checked ? { backgroundColor: 'var(--review-solid, #ab4429)' } : undefined}
                  >
                    ✓
                  </span>
                  <span className={checked ? 'text-ink-muted line-through' : ''}>
                    {renderInline(taskMatch[2], `ul-${start}-${idx}`)}
                  </span>
                </li>
              );
            }
            return (
              <li key={idx} className="list-disc marker:text-[#A8A29E]">
                {renderInline(item, `ul-${start}-${idx}`)}
              </li>
            );
          })}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${start}`}
          className="my-3 list-decimal space-y-1.5 pl-5 text-[1em] leading-relaxed text-[#44403C] marker:font-medium marker:text-ink-muted"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ol-${start}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const start = i;
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${start}`} className="my-3 text-[1em] leading-[1.8] text-[#44403C]">
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl, `p-${start}-${idx}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return <div className={`review-markdown ${FONT_SIZE_ROOT_CLASS[fontSize]}`}>{blocks}</div>;
}
