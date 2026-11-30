/**
 * Extracts PRD sections intelligently when PRD exceeds budget, prioritising
 * background, goals, metrics, scope/non-goals, roles, flows, and acceptance criteria.
 */
export function extractPrioritizedPrdContext(prdSource: string, maxChars: number): string {
  const trimmed = prdSource.trim();
  if (!trimmed || trimmed.length <= maxChars) return trimmed;

  const sectionRegex = /^(#{1,3}\s+.+)$/gm;
  const matches = [...trimmed.matchAll(sectionRegex)];
  if (matches.length <= 1) {
    return trimmed.slice(0, maxChars);
  }

  interface Section {
    heading: string;
    body: string;
    order: number;
    priority: number;
  }
  const sections: Section[] = [];
  const firstIdx = matches[0].index ?? 0;
  if (firstIdx > 0) {
    const intro = trimmed.slice(0, firstIdx).trim();
    if (intro) {
      sections.push({ heading: '', body: intro, order: -1, priority: 3 });
    }
  }

  const highPriorityRe = /背景|目标|价值|指标|角色|用户|范围|本期|不做|排除|non-?goal|scope|验收|acceptance|ac\b|核心流程|功能清单|页面/i;
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? trimmed.length) : trimmed.length;
    const block = trimmed.slice(start, end).trim();
    const heading = matches[i][1];
    const priority = highPriorityRe.test(heading) ? 3 : i < 3 ? 2 : 1;
    sections.push({ heading, body: block, order: i, priority });
  }

  // Guarantee every high-priority section gets a fair slice before allocating remaining budget
  const highSections = sections.filter(s => s.priority === 3);
  const restSections = sections.filter(s => s.priority < 3).sort((a, b) => b.priority - a.priority || a.order - b.order);
  const pickedMap = new Map<number, Section>();
  let used = 0;

  if (highSections.length > 0) {
    const guaranteedCap = Math.max(240, Math.floor((maxChars - highSections.length * 4) / highSections.length));
    for (const sec of highSections) {
      const remaining = maxChars - used;
      if (remaining < 100) break;
      const limit = Math.min(guaranteedCap, remaining);
      const chunk = sec.body.length > limit ? `${sec.body.slice(0, Math.max(40, limit - 2))}……` : sec.body;
      pickedMap.set(sec.order, { ...sec, body: chunk });
      used += chunk.length + 2;
    }
  }

  const restCap = Math.max(400, Math.floor(maxChars * 0.25));
  for (const sec of restSections) {
    const remaining = maxChars - used;
    if (remaining < 140) break;
    const limit = Math.min(restCap, remaining);
    const chunk = sec.body.length > limit ? `${sec.body.slice(0, Math.max(40, limit - 2))}……` : sec.body;
    pickedMap.set(sec.order, { ...sec, body: chunk });
    used += chunk.length + 2;
  }

  return [...pickedMap.values()]
    .sort((a, b) => a.order - b.order)
    .map(s => s.body)
    .join('\n\n')
    .slice(0, maxChars);
}

/**
 * Extracts lightweight UI structure from prototype HTML (headings, buttons, labels, table headers, placeholders)
 * for built-in AI page specification generation without bloating tokens with CSS/SVG/scripts.
 */
export function extractHtmlPageSummary(html: string, maxChars = 3600): string {
  if (!html || !html.trim()) return '';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const collect = (re: RegExp, limit: number): string[] => {
    const out: string[] = [];
    for (const m of cleaned.matchAll(re)) {
      const txt = (m[1] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (txt && txt.length <= 80 && !out.includes(txt)) {
        out.push(txt);
        if (out.length >= limit) break;
      }
    }
    return out;
  };

  const titles = collect(/<(?:title|h[1-4])[^>]*>([\s\S]*?)<\/(?:title|h[1-4])>/gi, 20);
  const buttons = collect(/<button[^>]*>([\s\S]*?)<\/button>/gi, 24);
  const tableHeaders = collect(/<th[^>]*>([\s\S]*?)<\/th>/gi, 24);
  const labels = collect(/<label[^>]*>([\s\S]*?)<\/label>/gi, 24);
  const placeholders = collect(/placeholder=["']([^"']{2,60})["']/gi, 20);

  const visibleText = cleaned
    .replace(/<[^>]+>/g, '\n')
    .split(/\r?\n/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 2 && s.length <= 120)
    .slice(0, 80)
    .join(' / ');

  const parts: string[] = [];
  if (titles.length) parts.push(`页面标题与区块：${titles.join('、')}`);
  if (buttons.length) parts.push(`主要操作按钮：${buttons.join('、')}`);
  if (tableHeaders.length) parts.push(`表格列头：${tableHeaders.join('、')}`);
  if (labels.length) parts.push(`表单/字段标签：${labels.join('、')}`);
  if (placeholders.length) parts.push(`输入占位提示：${placeholders.join('、')}`);
  if (visibleText) parts.push(`页面可见文本摘录：${visibleText}`);

  return parts.join('\n').slice(0, maxChars);
}

export function parseEndpointTargetUsersJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(v => String(v ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw.split(/[\n,，、;；]+/).map(s => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function formatEndpointProfileBrief(ep: {
  code_prefix?: string;
  code?: string;
  name: string;
  kind: string;
  description?: string;
  target_users_json?: string;
  supported_features?: string;
  navigation_notes?: string;
}): string {
  const head = `${ep.code_prefix || ep.code || '-'}:${ep.name}(${ep.kind})`;
  const extras: string[] = [];
  const desc = String(ep.description ?? '').trim();
  if (desc) extras.push(`定位:${desc.slice(0, 90)}`);
  const users = parseEndpointTargetUsersJson(ep.target_users_json);
  if (users.length > 0) extras.push(`角色:${users.slice(0, 5).join('、')}`);
  const features = String(ep.supported_features ?? '').replace(/\s+/g, ' ').trim();
  if (features) extras.push(`已有功能:${features.slice(0, 140)}`);
  const nav = String(ep.navigation_notes ?? '').replace(/\s+/g, ' ').trim();
  if (nav) extras.push(`导航:${nav.slice(0, 90)}`);
  return extras.length > 0 ? `${head}［${extras.join('；')}］` : head;
}
