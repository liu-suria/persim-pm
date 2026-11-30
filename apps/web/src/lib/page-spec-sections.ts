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

export interface ParsedPageSpec {
  copyItems: CopyNoteItem[];
  diffItems: DiffNoteItem[];
  notifItems: NotifNoteItem[];
  logicMd: string;
}

export function stripDuplicateLogicHeading(md: string): string {
  return md
    .replace(/^#{1,3}\s*(交互逻辑与页面说明|交互逻辑与规则|页面字段与交互规则|页面说明|交互说明)\s*\r?\n+/, '')
    .trim();
}

export function parseSpecSections(specMd: string): ParsedPageSpec {
  const raw = String(specMd ?? '').trim();
  if (!raw) return { copyItems: [], diffItems: [], notifItems: [], logicMd: '' };

  const lines = raw.split(/\r?\n/);
  const copyLines: string[] = [];
  const diffLines: string[] = [];
  const notifLines: string[] = [];
  const logicLines: string[] = [];
  let section: 'logic' | 'copy' | 'diff' | 'notif' = 'logic';

  for (const line of lines) {
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const h = headingMatch[1].trim();
      if (/本次改动|改版要点|变更说明|改动说明|版本变更/i.test(h)) {
        section = 'diff';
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
        copyText: colonMatch[2].replace(/\*\*/g, '').trim(),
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

  return {
    copyItems,
    diffItems,
    notifItems,
    logicMd: logicLines.join('\n').trim(),
  };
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
}): string {
  const blocks: string[] = [];

  const validDiffs = (input.diffItems ?? []).filter(d => d.text.trim());
  if (validDiffs.length > 0) {
    blocks.push(
      ['## 本次改动', ...validDiffs.map(d => `- **[${d.tag.trim() || '变更'}]**：${d.text.trim()}`)].join('\n')
    );
  }

  const validCopies = input.copyItems.filter(c => c.copyText.trim());
  if (validCopies.length > 0) {
    blocks.push(
      [
        '## 校验与文案',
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

  const cleanLogic = stripDuplicateLogicHeading(input.logicMd ?? '');
  if (cleanLogic) {
    const startsWithHeading = /^#{1,3}\s+/.test(cleanLogic);
    blocks.push(startsWithHeading ? cleanLogic : `## 交互逻辑与页面说明\n${cleanLogic}`);
  }

  return blocks.join('\n\n').trim();
}
