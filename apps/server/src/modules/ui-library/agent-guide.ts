import type { DatabaseSync } from 'node:sqlite';
import { extractUiScene } from '@persim/shared';
import { getPublishedSnapshot } from './service.js';
import { parseJsonArray } from '../../utils/primitives.js';

/**
 * v2.15: what AI agents see about a project's UI template libraries. Libraries are read from
 * the latest *published* snapshot only; an endpoint without one falls back to the generic
 * `.ui-*` kit guide (callers keep sending SHARED_UI_KIT_GUIDE).
 */

export const UI_LIBRARY_AGENT_RULES = [
  '#### 端级控件库与配色固化（优先复用原子控件，不再死套整页模板）',
  '1. **端级配色锁定**：页面严禁写死主品牌色或覆盖 `:root` Token；所有主色、浅底、文字与圆角统一使用平台按端自动注入的 `var(--ui-*)` / `var(--p-*)` 变量。',
  '2. **优先使用标准原子控件（`data-ctrl`）**：顶栏 `navbar`、下划线标签 `tabs`、独立搜索栏 `search-bar`、按钮 `button`、开关 `switch`、状态徽章 `badge`、卡片 `card`、选项标签 `chips`、底部操作栏 `foot-bar`、底栏 `tabbar` 均已由端样式库固化样式，严禁同端混用实心 Tab、直角主按钮或丢失开关滑块。',
  '3. **项目自定义控件库（`get_ui_library`）**：本端已发布自定义控件库时，先调 `get_ui_library`（projectId + endpoint）查本端目录，按需传入 `codes` 取 HTML 片段；自定义控件保留 `data-ui="控件编号"` 并仅修改 `data-ui-slot` 内容；若本端已发布 `scenes`，仍需按校验要求声明 `<body data-ui-scene="场景编号">` 并在对应 `data-ui-block` 中组合 `data-ctrl` / `data-ui` 控件。',
  '4. 不写 `!important`、不手写假手机壳/假状态栏/跨端胶囊；Logo、端名、项目名使用 `data-slot="endpoint.logo|endpoint.name|project.name"`。',
  '5. 业务重构/改版严禁丢失原有业务字段、状态徽章（如可购买/当前不支持/订单状态）与多视图；库里没有的控件先用 `data-ui="missing"` 占位，再调用 `report_missing_ui_component` 上报。',
  '6. 保存页面后查看 Gate 检查结果，`P2_*` / `UI_LIB_*` 提示按说明修完再提交。'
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
  return parseJsonArray(raw).filter((x): x is string => typeof x === 'string');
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
            COALESCE((SELECT CAST(b.bytes AS TEXT) FROM page_heads h JOIN page_package_files f ON f.package_id = h.draft_package_id AND f.path = 'index.html'
                        JOIN content_blobs b ON b.hash = f.blob_hash WHERE h.page_id = p.id),
                       (SELECT content FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = p.id AND d.slot = 'current')) AS html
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
