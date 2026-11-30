import type { DatabaseSync } from 'node:sqlite';
import { extractUiScene } from '@persim/shared';
import { getPublishedSnapshot } from './service.js';

/**
 * v2.15: what AI agents see about a project's UI template libraries. Libraries are read from
 * the latest *published* snapshot only; an endpoint without one falls back to the generic
 * `.ui-*` kit guide (callers keep sending SHARED_UI_KIT_GUIDE).
 */

export const UI_LIBRARY_AGENT_RULES = [
  '#### 项目界面模板库（本端已发布时优先于通用 .ui-* 组件）',
  '1. 先调 `get_ui_library`（projectId + endpoint）看本端目录，给每个页面选一个场景页，再带上 `codes`（场景页和控件编号）调一次取它们的 HTML。',
  '2. 页面结构照抄场景页标杆：`<body data-ui-scene="场景编号">`，场景要求的每个 `data-ui-block` 区块都要有。',
  '3. 控件照抄片段，保留最外层 `data-ui="控件编号"`；只改 `data-ui-slot` 标出的位置、文案和数据，不改结构和类名。',
  '4. 不自己写新类名、不写 `<style>` 改控件；颜色、圆角、阴影只能用 `var(--ui-*)`，不写死颜色、不写渐变。样式由平台按端配色自动注入。',
  '5. Logo、端名、项目名写 `data-slot="endpoint.logo|endpoint.name|project.name"` 的占位，平台会自动填。',
  '6. 库里没有合适的控件时，不要自己发明：放一个 `<div data-ui="missing" data-ui-purpose="这个控件要做什么"></div>` 占位，并调用 `report_missing_ui_component` 上报（写清用途和建议做法）。',
  '7. 保存页面后看返回的检查结果，`UI_LIB_*` 开头的提示按说明改掉再提交。'
].join('\n');

export interface EndpointLibrarySummary {
  endpointId: string;
  endpointCode: string;
  endpointName: string;
  version: number;
  scenes: Array<{ code: string; name: string }>;
  components: Array<{ code: string; name: string; category: string }>;
  rules: string[];
}

/** Endpoints a work order touches: its requirement's endpoint, its pages' endpoints and its own page. */
export function workOrderEndpointIds(db: DatabaseSync, wo: { requirement_id?: string | null; page_id?: string | null }): Set<string> {
  const rows = db
    .prepare(
      `SELECT endpoint_id FROM requirements WHERE id = ?
       UNION SELECT endpoint_id FROM pages WHERE requirement_id = ? AND deleted_at IS NULL
       UNION SELECT endpoint_id FROM pages WHERE id = ?`
    )
    .all(wo.requirement_id ?? '', wo.requirement_id ?? '', wo.page_id ?? '') as Array<{ endpoint_id: string | null }>;
  return new Set(rows.map(r => r.endpoint_id).filter((v): v is string => Boolean(v)));
}

export function projectUiLibraries(db: DatabaseSync, projectId: string, onlyEndpoints?: Set<string>): EndpointLibrarySummary[] {
  const eps = db
    .prepare(`SELECT id, code, name FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`)
    .all(projectId) as Array<{ id: string; code: string; name: string }>;
  const out: EndpointLibrarySummary[] = [];
  for (const ep of eps) {
    if (onlyEndpoints && !onlyEndpoints.has(ep.id)) continue;
    const snap = getPublishedSnapshot(db, ep.id);
    if (!snap) continue;
    out.push({
      endpointId: ep.id,
      endpointCode: ep.code,
      endpointName: ep.name,
      version: snap.version,
      scenes: snap.doc.scenes.map(s => ({ code: s.code, name: s.name })),
      components: snap.doc.components.map(c => ({ code: c.code, name: c.name, category: c.category })),
      rules: snap.doc.rules ?? []
    });
  }
  return out;
}

/** Markdown block for prompts: rules once + a one-line catalog per endpoint. */
export function buildUiLibraryPromptBlock(libs: EndpointLibrarySummary[]): string {
  if (libs.length === 0) return '';
  const lines = [UI_LIBRARY_AGENT_RULES, '', '各端已发布的界面库：'];
  for (const lib of libs) {
    lines.push(
      `- **[${lib.endpointCode}] ${lib.endpointName}** 界面库 v${lib.version}：场景页 ${lib.scenes.map(s => `\`${s.code}\`${s.name}`).join('、') || '无'}；控件 ${lib.components.map(c => `\`${c.code}\``).join('、') || '无'}`
    );
    if (lib.rules.length) lines.push(...lib.rules.slice(0, 12).map(r => `  - 库规则：${r}`));
  }
  return lines.join('\n');
}

function safeJsonArray(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface PageLibraryUsage {
  pageId: string;
  code: string;
  title: string;
  endpointId: string | null;
  libraryVersion: number;
  latestVersion: number;
  scene: string;
  components: string[];
  missingCount: number;
}

/** "用到的控件 + 库版本" for each page, read from what was recorded at its last save. */
export function pageLibraryUsage(db: DatabaseSync, pageIds: string[]): PageLibraryUsage[] {
  if (!pageIds.length) return [];
  // One bound parameter for any list size. Stream each draft once, then reorder the small projections below.
  const rows = db.prepare(
    `SELECT p.id, p.code, p.title, p.endpoint_id, p.ui_library_version, p.ui_components_json,
            (SELECT content FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = p.id AND d.slot = 'current') AS html
       FROM pages p WHERE p.id IN (SELECT value FROM json_each(?))`
  ).iterate(JSON.stringify(pageIds)) as unknown as Iterable<{
    id: string; code: string; title: string; endpoint_id: string | null;
    ui_library_version: number; ui_components_json: string; html: string | null;
  }>;
  const versions = new Map<string, number>();
  const usageByPage = new Map<string, PageLibraryUsage>();
  for (const row of rows) {
    if (row.endpoint_id && !versions.has(row.endpoint_id)) {
      versions.set(row.endpoint_id, getPublishedSnapshot(db, row.endpoint_id)?.version ?? 0);
    }
    const codes = safeJsonArray(row.ui_components_json);
    const html = row.html ?? '';
    usageByPage.set(row.id, {
      pageId: row.id,
      code: row.code,
      title: row.title,
      endpointId: row.endpoint_id,
      libraryVersion: Number(row.ui_library_version ?? 0),
      latestVersion: row.endpoint_id ? versions.get(row.endpoint_id) ?? 0 : 0,
      scene: extractUiScene(html),
      components: codes.filter(c => c !== 'missing'),
      missingCount: (html.match(/\bdata-ui\s*=\s*["']missing["']/gi) ?? []).length
    });
  }
  return pageIds.flatMap(id => {
    const usage = usageByPage.get(id);
    return usage ? [usage] : [];
  });
}

export function formatPageLibraryUsage(usage: PageLibraryUsage[]): string[] {
  return usage
    .filter(u => u.latestVersion > 0)
    .map(u => {
      const ver = u.libraryVersion
        ? `界面库 v${u.libraryVersion}${u.libraryVersion < u.latestVersion ? `（最新 v${u.latestVersion}，可按新版更新）` : ''}`
        : `界面库 v${u.latestVersion}（还没按库生成）`;
      const parts = [ver];
      if (u.scene) parts.push(`场景 \`${u.scene}\``);
      parts.push(u.components.length ? `控件 ${u.components.map(c => `\`${c}\``).join('、')}` : '未用库内控件');
      if (u.missingCount) parts.push(`待补控件占位 ${u.missingCount} 处`);
      return `- \`${u.code}\` ${u.title}：${parts.join(' · ')}`;
    });
}
