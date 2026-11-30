// PRD markdown → overview insights (background, flow, scope, roles, rules, acceptance, open items).

export interface ParsedPrdInsights {
  background: string;
  goal: string;
  flowSteps: string[];
  scopeItems: string[];
  roles: Array<{ name: string; responsibility: string }>;
  rules: Array<{ title: string; content: string }>;
  acceptance: string[];
  pending: string[];
  tocHeadings: Array<{ level: number; text: string }>;
}

export function stripFrontmatter(md: string): string {
  return (md || '').replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').trim();
}

export function cleanBulletLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]|(?:\d+)[.、)])\s+/, '')
    .replace(/^\s*\[[ xX]\](?:\s+|$)/, '')
    .trim();
}

// Keep fenced examples intact when extracting a few lines of context for the overview.
export function excerptLines(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('```')) {
      result.push(lines[i]);
      continue;
    }
    const start = i;
    // Skip over the entire example so its headings never become overview sections.
    i++;
    while (i < lines.length && !lines[i].trim().startsWith('```')) i++;
    if (i < lines.length && i - start - 1 <= 6) {
      const example = lines.slice(start, i + 1).join('\n');
      if (example.length <= 600) result.push(example);
    }
  }
  return result;
}

export function parsePrdInsights(rawMarkdown: string | null | undefined, summaryFallback?: string | null): ParsedPrdInsights {
  const md = stripFrontmatter(rawMarkdown || '');
  const sections: Array<{ heading: string; body: string; level: number }> = [];
  const tocHeadings: Array<{ level: number; text: string }> = [];

  const lines = excerptLines(md);
  let currentHeading = '';
  let currentLevel = 2;
  let currentLines: string[] = [];

  const flush = () => {
    if (currentHeading || currentLines.length > 0) {
      sections.push({
        heading: currentHeading,
        level: currentLevel,
        body: currentLines.join('\n').trim(),
      });
    }
  };

  for (const line of lines) {
    const hMatch = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (hMatch) {
      flush();
      currentLevel = hMatch[1].length;
      currentHeading = hMatch[2].replace(/`/g, '').trim();
      currentLines = [];
      if (currentLevel === 2 || currentLevel === 3) {
        tocHeadings.push({ level: currentLevel, text: currentHeading });
      }
    } else {
      currentLines.push(line);
    }
  }
  flush();

  const findSectionBody = (pattern: RegExp): string => {
    const matched = sections.filter(s => pattern.test(s.heading));
    return matched
      .map(s => s.body)
      .filter(Boolean)
      .join('\n\n')
      .trim();
  };

  const extractListItems = (block: string, maxItems = 10): string[] => {
    if (!block) return [];
    const items: string[] = [];
    for (const raw of excerptLines(block)) {
      const t = raw.trim();
      if (!t || t.startsWith('|') || t.startsWith('#') || t.startsWith('```')) continue;
      if (/^(?:[-*+]|(?:\d+)[.、)])\s+/.test(t)) {
        const cleaned = cleanBulletLine(t);
        if (cleaned) items.push(cleaned);
      }
      if (items.length >= maxItems) break;
    }
    return items;
  };

  // 1. Background & Goal
  const bgGoalSec = findSectionBody(/背景|目标|概述|定位|价值|JTBD/i);
  let background = '';
  let goal = '';

  if (bgGoalSec) {
    const bgLines: string[] = [];
    const goalLines: string[] = [];
    let previous: string[] = bgLines;
    for (const raw of excerptLines(bgGoalSec)) {
      const t = raw.trim();
      if (!t) {
        if (previous.length) previous[previous.length - 1] += '\n';
        continue;
      }
      if (!t.startsWith('```') && /核心任务|业务目标|衡量指标|目标[:：]|期望/i.test(t)) {
        previous = goalLines;
      } else {
        previous = bgLines;
      }
      previous.push(raw);
    }
    background = bgLines.slice(0, 4).join('\n');
    goal = goalLines.slice(0, 4).join('\n');
  }

  if (!background && summaryFallback?.trim()) {
    background = summaryFallback.trim();
  }
  if (!background && sections[0]?.body) {
    background = excerptLines(sections[0].body)
      .filter(l => l.trim() && !l.trim().startsWith('|'))
      .slice(0, 4)
      .join('\n');
  }
  if (!goal) {
    const explicitGoal = findSectionBody(/目标|指标|收益/i);
    goal = explicitGoal
      ? excerptLines(explicitGoal)
          .filter(l => l.trim() && !l.trim().startsWith('|'))
          .slice(0, 3)
          .join('\n')
      : summaryFallback?.trim() || background;
  }

  // 2. Main Business Flow
  const flowSec = findSectionBody(/流程|链路|路径|步骤|流转/i);
  const flowSteps = extractListItems(flowSec, 8);

  // 3. Scope & Boundaries
  const scopeSec = findSectionBody(/范围|边界|不做|非目标|本期/i);
  const scopeItems = extractListItems(scopeSec, 8);

  // 4. Roles
  const roleSec = findSectionBody(/角色|权限|用户|参与方/i);
  const roles: Array<{ name: string; responsibility: string }> = [];
  if (roleSec) {
    for (const raw of excerptLines(roleSec)) {
      const t = raw.trim();
      if (!t || /^\|[\s:-]+\|/.test(t)) continue;
      if (t.startsWith('|')) {
        const cells = t
          .split('|')
          .map(c => c.trim())
          .filter(Boolean);
        if (
          cells.length >= 2 &&
          !/^(角色|用户|名称|权限)$/.test(cells[0])
        ) {
          roles.push({
            name: cells[0],
            responsibility: cells[cells.length - 1],
          });
        }
      } else if (/^(?:[-*+]|\d+[.、)])\s*\*\*([^*]+)\*\*[:：—-]?\s*(.+)/.test(t)) {
        const m = t.match(/^(?:[-*+]|\d+[.、)])\s*\*\*([^*]+)\*\*[:：—-]?\s*(.+)/);
        if (m) {
          roles.push({ name: m[1].trim(), responsibility: m[2].trim() });
        }
      }
      if (roles.length >= 5) break;
    }
  }

  // 5. Rules & States
  const ruleSec = findSectionBody(/规则|状态|异常|校验|字段|口径|约束/i);
  const rules: Array<{ title: string; content: string }> = [];
  if (ruleSec) {
    for (const raw of excerptLines(ruleSec)) {
      const t = raw.trim();
      if (!t) continue;
      const boldMatch = t.match(/^(?:[-*+]|\d+[.、)])\s*\*\*([^*]+)\*\*[:：—-]?\s*(.+)/);
      if (boldMatch) {
        rules.push({
          title: boldMatch[1].trim(),
          content: boldMatch[2].trim(),
        });
      } else if (/^(?:[-*+]|\d+[.、)])\s+/.test(t)) {
        const cleaned = cleanBulletLine(t);
        const colonIdx = cleaned.search(/[:：]/);
        if (colonIdx > 0 && colonIdx < 24) {
          rules.push({
            title: cleaned.slice(0, colonIdx).trim(),
            content: cleaned.slice(colonIdx + 1).trim(),
          });
        } else if (cleaned) {
          rules.push({
            title: `规则 ${rules.length + 1}`,
            content: cleaned,
          });
        }
      }
      if (rules.length >= 10) break;
    }
  }

  // 6. Acceptance Criteria
  const accSec = findSectionBody(/验收|测试|用例|核对|标准/i);
  const acceptance = extractListItems(accSec, 10);

  // 7. Pending / Open Questions
  const pendingSec = findSectionBody(/待明确|未决|待确认|风险|遗留/i);
  const pending = extractListItems(pendingSec, 6);

  return {
    background,
    goal,
    flowSteps,
    scopeItems,
    roles,
    rules,
    acceptance,
    pending,
    tocHeadings,
  };
}
