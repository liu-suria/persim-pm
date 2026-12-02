export interface CopyNoteItem {
  trigger: string;
  copyText: string;
  raw?: string;
}

export interface DiffNoteItem {
  tag: string;
  text: string;
}

export interface NotifNoteItem {
  channel: string;
  trigger: string;
  content: string;
}

export interface FieldConstraintItem {
  field: string;
  required: 'required' | 'optional' | 'rule';
  rule: string;
  raw?: string;
}

export interface EdgeStateItem {
  scene: string;
  behavior: string;
  raw?: string;
}

export interface ParsedPageSpec {
  copyItems: CopyNoteItem[];
  diffItems: DiffNoteItem[];
  notifItems: NotifNoteItem[];
  fieldItems: FieldConstraintItem[];
  edgeItems: EdgeStateItem[];
  logicMd: string;
}

/** The standard logic heading `md` starts with, if any (what `stripDuplicateLogicHeading` removes). */
export function logicHeadingOf(md: string): string | undefined {
  return /^#{1,3}\s*(?:交互逻辑与页面说明|交互逻辑与规则|业务与交互规则|页面字段与交互规则|页面说明|交互说明)\s*(?=\r?\n|$)/.exec(md.trim())?.[0];
}

export function stripDuplicateLogicHeading(md: string): string {
  return md
    .replace(/^#{1,3}\s*(交互逻辑与页面说明|交互逻辑与规则|业务与交互规则|页面字段与交互规则|页面说明|交互说明)\s*\r?\n+/, '')
    .trim();
}

/** 选填 wins over 必填 because 非必填 contains 必填; `leading` only reads a label at the start. */
function fieldRequirement(text: string, leading: boolean): FieldConstraintItem['required'] {
  const optional = leading ? /^\[?(?:非必填|选填|可选)\]?/ : /非必填|选填|可选/;
  const required = leading ? /^\[?(?:必填|必选)\]?/ : /必填|必选/;
  return optional.test(text) ? 'optional' : required.test(text) ? 'required' : 'rule';
}

export function parseSpecSections(specMd: string): ParsedPageSpec {
  const raw = String(specMd ?? '').trim();
  if (!raw) return { copyItems: [], diffItems: [], notifItems: [], fieldItems: [], edgeItems: [], logicMd: '' };

  const lines = raw.split(/\r?\n/);
  const copyLines: string[] = [];
  const diffLines: string[] = [];
  const notifLines: string[] = [];
  const fieldLines: string[] = [];
  const edgeLines: string[] = [];
  const logicLines: string[] = [];
  let section: 'logic' | 'copy' | 'diff' | 'notif' | 'field' | 'edge' = 'logic';

  for (const line of lines) {
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const h = headingMatch[1].trim();
      if (/本次改动|改版要点|变更说明|改动说明|版本变更/i.test(h)) {
        section = 'diff';
        continue;
      } else if (/字段约束|字段规则|输入规则|表单约束|输入约束/i.test(h)) {
        section = 'field';
        continue;
      } else if (/状态与异常|异常边界|边界与异常|异常场景|页面状态/i.test(h)) {
        section = 'edge';
        continue;
      } else if (/通知|消息推送|站内信|短信|模板消息|订阅消息/i.test(h)) {
        section = 'notif';
        continue;
      } else if (/校验|文案|提示|Toast|浮层|报错/i.test(h)) {
        section = 'copy';
        continue;
      } else {
        section = 'logic';
        logicLines.push(line);
        continue;
      }
    }
    if (section === 'copy') {
      if (line.trim()) copyLines.push(line.trim());
    } else if (section === 'diff') {
      if (line.trim()) diffLines.push(line.trim());
    } else if (section === 'notif') {
      if (line.trim()) notifLines.push(line.trim());
    } else if (section === 'field') {
      if (line.trim()) fieldLines.push(line.trimEnd());
    } else if (section === 'edge') {
      if (line.trim()) edgeLines.push(line.trimEnd());
    } else {
      logicLines.push(line);
    }
  }

  const copyItems: CopyNoteItem[] = [];
  for (const l of copyLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').trim();
    if (!cleaned) continue;
    const quoteMatch = /^(.+?)[：:]\s*[「“"](.+?)[」”"]\s*(.*)$/.exec(cleaned);
    if (quoteMatch) {
      copyItems.push({
        trigger: quoteMatch[1].replace(/\*\*/g, '').trim(),
        copyText: quoteMatch[2].trim(),
        raw: cleaned,
      });
      continue;
    }
    const colonMatch = /^(.+?)[：:]\s*(.+)$/.exec(cleaned);
    if (colonMatch) {
      copyItems.push({
        trigger: colonMatch[1].replace(/\*\*/g, '').trim(),
        copyText: colonMatch[2].replace(/\*\*/g, '').replace(/^`+|`+$/g, '').trim(),
        raw: cleaned,
      });
      continue;
    }
    copyItems.push({ trigger: '提示文案', copyText: cleaned.replace(/\*\*/g, ''), raw: cleaned });
  }

  const diffItems: DiffNoteItem[] = [];
  for (const l of diffLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
    if (!cleaned) continue;
    const tagMatch = /^\[([^\]]+)\]\s*[：:]?\s*(.+)$/.exec(cleaned);
    if (tagMatch) {
      diffItems.push({ tag: tagMatch[1].trim(), text: tagMatch[2].trim() });
    } else {
      diffItems.push({ tag: '变更', text: cleaned });
    }
  }

  const notifItems: NotifNoteItem[] = [];
  for (const l of notifLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
    if (!cleaned) continue;
    const m = /^\[([^\]]+)\]\s*([^：:]+)[：:]\s*(.+)$/.exec(cleaned);
    if (m) {
      notifItems.push({ channel: m[1].trim(), trigger: m[2].trim(), content: m[3].trim() });
    } else {
      const c = /^([^：:]+)[：:]\s*(.+)$/.exec(cleaned);
      if (c) notifItems.push({ channel: '消息通知', trigger: c[1].trim(), content: c[2].trim() });
      else notifItems.push({ channel: '消息通知', trigger: '触发通知', content: cleaned });
    }
  }

  const fieldItems: FieldConstraintItem[] = [];
  for (const l of fieldLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').trim();
    if (!cleaned || /^\|?\s*-+\s*\|/.test(cleaned)) continue;
    // Only the first two separators split columns, so a rule such as a regex `A|B` stays intact.
    const pipeParts = splitColumns(cleaned, 3);
    if (pipeParts.length >= 3) {
      fieldItems.push({
        field: pipeParts[0].replace(/\*\*/g, '').trim(),
        required: fieldRequirement(pipeParts[1].replace(/\*\*/g, ''), false),
        rule: pipeParts[2],
        raw: cleaned,
      });
      continue;
    }
    const colonMatch = /^(.+?)[：:]\s*(.+)$/.exec(cleaned.replace(/\*\*/g, ''));
    if (colonMatch && !(fieldItems.length > 0 && isWrappedLine(l))) {
      const field = colonMatch[1].trim();
      const body = colonMatch[2].trim();
      const required = fieldRequirement(body, true);
      const rule = body.replace(/^\[?(?:必填|必选|选填|可选|非必填)\]?[，,、\s：:]*/, '').trim() || body;
      fieldItems.push({ field, required, rule, raw: cleaned });
      continue;
    }
    // A wrapped line continues the item above it instead of being dropped.
    const prev = fieldItems.at(-1);
    if (prev && !isListItem(l)) prev.rule = `${prev.rule} ${cleaned}`;
    else fieldItems.push({ field: '说明', required: 'rule', rule: cleaned.replace(/\*\*/g, ''), raw: cleaned });
  }

  const edgeItems: EdgeStateItem[] = [];
  for (const l of edgeLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
    if (!cleaned) continue;
    const prev = edgeItems.at(-1);
    if (prev && (isWrappedLine(l) || (!isListItem(l) && !/[|｜：:]/.test(cleaned)))) {
      prev.behavior = `${prev.behavior} ${cleaned}`;
      continue;
    }
    // `场景：表现` wins when its colon comes before any pipe, so a pipe inside the behaviour stays.
    const colonAt = cleaned.search(/[：:]/);
    const pipeAt = cleaned.search(/[|｜]/);
    const pipeParts = colonAt >= 0 && (pipeAt < 0 || colonAt < pipeAt) ? [] : splitColumns(cleaned, 2);
    if (pipeParts.length >= 2) {
      edgeItems.push({ scene: pipeParts[0], behavior: pipeParts[1], raw: cleaned });
      continue;
    }
    const colonMatch = /^(.+?)[：:]\s*(.+)$/.exec(cleaned);
    if (colonMatch) {
      edgeItems.push({ scene: colonMatch[1].trim(), behavior: colonMatch[2].trim(), raw: cleaned });
    } else {
      edgeItems.push({ scene: '边界处理', behavior: cleaned, raw: cleaned });
    }
  }

  return {
    copyItems,
    diffItems,
    notifItems,
    fieldItems,
    edgeItems,
    logicMd: logicLines.join('\n').trim(),
  };
}

function isListItem(line: string): boolean {
  return /^\s*(?:[-*•]|\d+[.)])\s+/.test(line);
}

/** An indented line that is not itself a list item wraps the item above it. */
function isWrappedLine(line: string): boolean {
  return /^\s+/.test(line) && !isListItem(line);
}

/** Split a table-ish row into at most `max` columns; the last column keeps any further pipes. */
function splitColumns(row: string, max: number): string[] {
  const body = row.replace(/^[|｜]\s*/, '').replace(/\s*[|｜]\s*$/, '');
  const parts: string[] = [];
  let rest = body;
  while (parts.length < max - 1) {
    const m = /\s*[|｜]\s*/.exec(rest);
    if (!m) break;
    parts.push(rest.slice(0, m.index).trim());
    rest = rest.slice(m.index + m[0].length);
  }
  parts.push(rest.trim());
  return parts.filter(Boolean).length === parts.length ? parts : parts.filter(Boolean);
}

/**
 * Losslessly compose structured spec sections back into standard Markdown
 * that `parseSpecSections` parses 1:1 on both Review Site and Workbench.
 */
export function composeSpecMarkdown(input: {
  copyItems: Array<{ trigger: string; copyText: string }>;
  logicMd: string;
  diffItems?: DiffNoteItem[];
  notifItems?: NotifNoteItem[];
  fieldItems?: FieldConstraintItem[];
  edgeItems?: EdgeStateItem[];
  /** The logic heading the spec was written with, when `logicMd` has already lost it. */
  logicHeading?: string;
}): string {
  const blocks: string[] = [];

  const validDiffs = (input.diffItems ?? []).filter(d => d.text.trim());
  if (validDiffs.length > 0) {
    blocks.push(
      ['## 本次改版要点', ...validDiffs.map(d => `- **[${d.tag.trim() || '变更'}]**：${d.text.trim()}`)].join('\n')
    );
  }

  const validFields = (input.fieldItems ?? []).filter(f => f.field.trim() && f.rule.trim());
  if (validFields.length > 0) {
    blocks.push(
      [
        '## 字段约束与输入规则',
        ...validFields.map(f => {
          const reqLabel = f.required === 'required' ? '必填' : f.required === 'optional' ? '选填' : '规则';
          return `- **${f.field.trim()}** | ${reqLabel} | ${f.rule.trim()}`;
        }),
      ].join('\n')
    );
  }

  const validEdges = (input.edgeItems ?? []).filter(e => e.behavior.trim());
  if (validEdges.length > 0) {
    blocks.push(
      ['## 状态与异常边界', ...validEdges.map(e => `- **${e.scene.trim() || '边界处理'}**：${e.behavior.trim()}`)].join('\n')
    );
  }

  const validCopies = input.copyItems.filter(c => c.copyText.trim());
  if (validCopies.length > 0) {
    blocks.push(
      [
        '## 校验提示与文案',
        ...validCopies.map(c => `- **${c.trigger.trim() || '提示文案'}**：${c.copyText.trim()}`),
      ].join('\n')
    );
  }

  const validNotifs = (input.notifItems ?? []).filter(n => n.content.trim());
  if (validNotifs.length > 0) {
    blocks.push(
      [
        '## 关联通知',
        ...validNotifs.map(
          n => `- **[${n.channel.trim() || '消息通知'}] ${n.trigger.trim() || '触发通知'}**：${n.content.trim()}`
        ),
      ].join('\n')
    );
  }

  const logicMd = (input.logicMd ?? '').trim();
  const cleanLogic = stripDuplicateLogicHeading(logicMd);
  if (cleanLogic) {
    // Keep the author's own logic heading; only a heading-less body gets the default one.
    const heading = logicHeadingOf(logicMd) ?? input.logicHeading ?? '## 业务与交互规则';
    const startsWithHeading = /^#{1,3}\s+/.test(cleanLogic);
    blocks.push(startsWithHeading ? cleanLogic : `${heading}\n${cleanLogic}`);
  }

  return blocks.join('\n\n').trim();
}
