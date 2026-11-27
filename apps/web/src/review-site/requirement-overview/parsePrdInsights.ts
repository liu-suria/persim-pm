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
    .replace(/^\s*(?:[-*+]|(?:\d+)[.、)])\s*/, '')
    .replace(/^\s*\[[ xX]\]\s*/, '')
    .trim();
}

export function parsePrdInsights(rawMarkdown: string | null | undefined, summaryFallback?: string | null): ParsedPrdInsights {
  const md = stripFrontmatter(rawMarkdown || '');
  const sections: Array<{ heading: string; body: string; level: number }> = [];
  const tocHeadings: Array<{ level: number; text: string }> = [];

  const lines = md.split(/\r?\n/);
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
    for (const raw of block.split(/\r?\n/)) {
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
    for (const raw of bgGoalSec.split(/\r?\n/)) {
      const t = raw.trim();
      if (!t) continue;
      if (/核心任务|业务目标|衡量指标|目标[:：]|期望/i.test(t)) {
        goalLines.push(cleanBulletLine(t));
      } else {
        bgLines.push(cleanBulletLine(t));
      }
    }
    background = bgLines.slice(0, 4).join('\n');
    goal = goalLines.slice(0, 4).join('\n');
  }

  if (!background && summaryFallback?.trim()) {
    background = summaryFallback.trim();
  }
  if (!background && sections[0]?.body) {
    background = sections[0].body
      .split(/\r?\n/)
      .filter(l => l.trim() && !l.trim().startsWith('|'))
      .slice(0, 4)
      .join('\n');
  }
  if (!goal) {
    const explicitGoal = findSectionBody(/目标|指标|收益/i);
    goal = explicitGoal
      ? explicitGoal
          .split(/\r?\n/)
          .filter(l => l.trim() && !l.trim().startsWith('|'))
          .slice(0, 3)
          .map(cleanBulletLine)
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
    for (const raw of roleSec.split(/\r?\n/)) {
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
            name: cells[0].replace(/\*\*/g, ''),
            responsibility: cells[cells.length - 1].replace(/\*\*/g, ''),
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
    for (const raw of ruleSec.split(/\r?\n/)) {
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
            title: cleaned.slice(0, colonIdx).replace(/\*\*/g, '').trim(),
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
