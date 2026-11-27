import type { DatabaseSync } from 'node:sqlite';
import type { SiblingImpactItem } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';

interface SavedSiblingCheck {
  id: string;
  status: 'pending' | 'checked' | 'not_applicable';
  note?: string;
}

function parseSavedChecks(raw?: string | null): Map<string, SavedSiblingCheck> {
  const map = new Map<string, SavedSiblingCheck>();
  if (!raw) return map;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return map;
    for (const item of arr) {
      if (item && typeof item.id === 'string') {
        map.set(item.id, {
          id: item.id,
          status:
            item.status === 'checked' || item.status === 'not_applicable' ? item.status : 'pending',
          note: typeof item.note === 'string' ? item.note : undefined
        });
      }
    }
  } catch {
    // ignore
  }
  return map;
}

/**
 * Module 5: Graph-Powered Sibling Impact Checklist
 * Automatically discovers upstream entry pages, downstream target pages,
 * cross-endpoint counterpart pages, and multi-screen/state items so AI never fixes A while forgetting B.
 */
export function computeWorkOrderSiblingChecklist(
  db: DatabaseSync,
  workOrderId: string
): SiblingImpactItem[] {
  const wo = db
    .prepare(
      `SELECT id, project_id, requirement_id, page_id, sibling_checks_json
       FROM work_orders WHERE id = ?`
    )
    .get(workOrderId) as
    | {
        id: string;
        project_id: string;
        requirement_id: string | null;
        page_id: string | null;
        sibling_checks_json?: string | null;
      }
    | undefined;
  if (!wo) return [];

  const savedMap = parseSavedChecks(wo.sibling_checks_json);

  const targetPages = (
    wo.requirement_id
      ? db
          .prepare(
            `SELECT p.id, p.code, p.title, p.endpoint_id, p.menu_path, p.entry_file, e.name AS endpoint_name
             FROM pages p
             LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
             WHERE p.requirement_id = ? AND p.deleted_at IS NULL AND COALESCE(p.review_status, 'ready') != 'deprecated'
             ORDER BY p.sort_order ASC`
          )
          .all(wo.requirement_id)
      : wo.page_id
        ? db
            .prepare(
              `SELECT p.id, p.code, p.title, p.endpoint_id, p.menu_path, p.entry_file, e.name AS endpoint_name
               FROM pages p
               LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
               WHERE p.id = ? AND p.deleted_at IS NULL`
            )
            .all(wo.page_id)
        : []
  ) as Array<{
    id: string;
    code: string;
    title: string;
    endpoint_id: string | null;
    menu_path: string | null;
    entry_file: string;
    endpoint_name: string | null;
  }>;

  if (targetPages.length === 0) return [];

  const targetIds = new Set(targetPages.map(p => p.id));
  const items: SiblingImpactItem[] = [];
  const pushItem = (raw: Omit<SiblingImpactItem, 'status' | 'note'>) => {
    if (items.some(i => i.id === raw.id)) return;
    const saved = savedMap.get(raw.id);
    items.push({
      ...raw,
      status: saved?.status ?? 'pending',
      note: saved?.note
    });
  };

  const placeholders = targetPages.map(() => '?').join(',');

  // 1. Upstream callers jumping INTO any target page
  const upstreamRows = db
    .prepare(
      `SELECT l.source_page_id, l.trigger_label, p.code, p.title, e.name AS endpoint_name
       FROM page_links l
       JOIN pages p ON p.id = l.source_page_id AND p.project_id = l.project_id AND p.deleted_at IS NULL
       LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
       WHERE l.project_id = ? AND l.target_page_id IN (${placeholders})`
    )
    .all(wo.project_id, ...Array.from(targetIds)) as Array<{
    source_page_id: string;
    trigger_label: string;
    code: string;
    title: string;
    endpoint_name: string | null;
  }>;

  for (const up of upstreamRows) {
    if (targetIds.has(up.source_page_id)) continue;
    pushItem({
      id: `upstream:${up.source_page_id}`,
      category: 'upstream',
      pageId: up.source_page_id,
      pageCode: up.code,
      endpointName: up.endpoint_name ?? undefined,
      label: `上游入口页：${up.code} ${up.title}`,
      detail: `通过「${up.trigger_label || '跳转'}」进入本期页面，请核对入口跳转传参、按钮显隐与前置条件是否同步更新。`
    });
  }

  // 1b. Upstream callers from structured page_flow_rules (v2.8.0+)
  const flowUpstreamRows = db
    .prepare(
      `SELECT COALESCE(r.source_page_id, r.page_id) AS source_page_id,
              r.trigger_label, r.condition_expr, p.code, p.title, e.name AS endpoint_name
       FROM page_flow_rules r
       JOIN pages p ON p.id = COALESCE(r.source_page_id, r.page_id) AND p.project_id = r.project_id AND p.deleted_at IS NULL
       LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
       WHERE r.project_id = ? AND r.source_type = 'page'
         AND (
           r.target_page_id IN (${placeholders})
           OR (r.page_id IN (${placeholders}) AND r.source_page_id IS NOT NULL)
         )`
    )
    .all(wo.project_id, ...Array.from(targetIds), ...Array.from(targetIds)) as Array<{
    source_page_id: string;
    trigger_label: string;
    condition_expr: string;
    code: string;
    title: string;
    endpoint_name: string | null;
  }>;

  for (const up of flowUpstreamRows) {
    if (targetIds.has(up.source_page_id)) continue;
    const condSuffix = up.condition_expr ? `（条件：${up.condition_expr}）` : '';
    pushItem({
      id: `upstream:${up.source_page_id}`,
      category: 'upstream',
      pageId: up.source_page_id,
      pageCode: up.code,
      endpointName: up.endpoint_name ?? undefined,
      label: `上游入口页：${up.code} ${up.title}`,
      detail: `通过流转规则「${up.trigger_label || '跳转'}」${condSuffix}进入本期页面，请核对入口跳转传参、按钮显隐与前置条件是否同步更新。`
    });
  }

  // 2. Downstream callees jumped TO from any target page
  const downstreamRows = db
    .prepare(
      `SELECT l.target_page_id, l.trigger_label, p.code, p.title, e.name AS endpoint_name
       FROM page_links l
       JOIN pages p ON p.id = l.target_page_id AND p.project_id = l.project_id AND p.deleted_at IS NULL
       LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
       WHERE l.project_id = ? AND l.source_page_id IN (${placeholders}) AND l.target_page_id IS NOT NULL`
    )
    .all(wo.project_id, ...Array.from(targetIds)) as Array<{
    target_page_id: string;
    trigger_label: string;
    code: string;
    title: string;
    endpoint_name: string | null;
  }>;

  for (const down of downstreamRows) {
    if (targetIds.has(down.target_page_id)) continue;
    pushItem({
      id: `downstream:${down.target_page_id}`,
      category: 'downstream',
      pageId: down.target_page_id,
      pageCode: down.code,
      endpointName: down.endpoint_name ?? undefined,
      label: `下游承接页：${down.code} ${down.title}`,
      detail: `本期页面通过「${down.trigger_label || '跳转'}」流转至此页，请核对新增字段/状态在下游详情或结果页是否一致展示。`
    });
  }

  // 2b. Downstream callees from structured page_flow_rules (v2.8.0+)
  const flowDownstreamRows = db
    .prepare(
      `SELECT r.target_page_id, r.trigger_label, r.condition_expr, p.code, p.title, e.name AS endpoint_name
       FROM page_flow_rules r
       JOIN pages p ON p.id = r.target_page_id AND p.project_id = r.project_id AND p.deleted_at IS NULL
       LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
       WHERE r.project_id = ? AND r.source_type = 'page'
         AND (r.source_page_id IN (${placeholders}) OR r.page_id IN (${placeholders}))
         AND r.target_page_id IS NOT NULL`
    )
    .all(wo.project_id, ...Array.from(targetIds), ...Array.from(targetIds)) as Array<{
    target_page_id: string;
    trigger_label: string;
    condition_expr: string;
    code: string;
    title: string;
    endpoint_name: string | null;
  }>;

  for (const down of flowDownstreamRows) {
    if (targetIds.has(down.target_page_id)) continue;
    const condSuffix = down.condition_expr ? `（条件：${down.condition_expr}）` : '';
    pushItem({
      id: `downstream:${down.target_page_id}`,
      category: 'downstream',
      pageId: down.target_page_id,
      pageCode: down.code,
      endpointName: down.endpoint_name ?? undefined,
      label: `下游承接页：${down.code} ${down.title}`,
      detail: `本期页面通过流转规则「${down.trigger_label || '跳转'}」${condSuffix}流转至此页，请核对新增字段/状态在下游详情或结果页是否一致展示。`
    });
  }

  // 3. Cross-endpoint counterparts (pages in other endpoints matching core 2~4 char domain nouns)
  const usedEndpointIds = new Set(targetPages.map(p => p.endpoint_id).filter(Boolean));
  const coreKeywords = Array.from(
    new Set(
      targetPages
        .flatMap(p => {
          const stripped = p.title
            .replace(/(?:列表|详情|管理|页面|弹窗|申请|审核|记录|处理|设置|配置|页|端|首页|中心|确认|提交)/g, '')
            .trim();
          const out = [stripped];
          if (stripped.length > 2) out.push(stripped.slice(0, 2));
          return out;
        })
        .filter(w => w.length >= 2 && w.length <= 6)
    )
  ).slice(0, 4);

  for (const kw of coreKeywords) {
    const counterparts = db
      .prepare(
        `SELECT p.id, p.code, p.title, p.endpoint_id, e.name AS endpoint_name
         FROM pages p
         LEFT JOIN endpoints e ON e.id = p.endpoint_id AND e.project_id = p.project_id
         WHERE p.project_id = ? AND p.deleted_at IS NULL AND p.title LIKE ? AND COALESCE(p.review_status, 'ready') != 'deprecated'
           AND p.endpoint_id IS NOT NULL AND p.endpoint_id NOT IN (SELECT value FROM json_each(?))
           AND p.id NOT IN (SELECT value FROM json_each(?))
         ORDER BY p.code, p.id LIMIT 7`
      )
      .all(wo.project_id, `%${kw}%`, JSON.stringify([...usedEndpointIds]), JSON.stringify([...targetIds])) as Array<{
      id: string;
      code: string;
      title: string;
      endpoint_id: string | null;
      endpoint_name: string | null;
    }>;

    for (const cp of counterparts.slice(0, 6)) {
      if (targetIds.has(cp.id)) continue;
      if (cp.endpoint_id && usedEndpointIds.has(cp.endpoint_id)) continue;
      pushItem({
        id: `cross_end:${cp.id}`,
        category: 'cross_end',
        pageId: cp.id,
        pageCode: cp.code,
        endpointName: cp.endpoint_name ?? undefined,
        label: `跨端业务对称页：${cp.code} ${cp.title}${cp.endpoint_name ? `（${cp.endpoint_name}）` : ''}`,
        detail: `${counterparts.length > 6 ? '仅列前 6 个候选。' : ''}涉及同领域关键词「${kw}」，请核对本端新增/修改的字段或状态枚举是否需在另一端管理/展示页同步。`
      });
    }
  }

  // 4. Universal completeness & stale-claim sweep (Khazix's "改全与旧说法排查")
  pushItem({
    id: 'state_and_stale_claims',
    category: 'sub_screen_state',
    label: '全状态闭环与过期口径清理（防漏改必查）',
    detail:
      '核对所有多子屏（screen-N）、空状态、报错态及右侧 specMd 校验文案是否同步改全；全文排查是否残留旧数量、旧状态名或“暂无/仅支持”等已被本次改动推翻的旧表述。'
  });

  return items;
}

export function updateWorkOrderSiblingChecks(
  db: DatabaseSync,
  workOrderId: string,
  updates: Array<{ id: string; status: 'pending' | 'checked' | 'not_applicable'; note?: string }>
): SiblingImpactItem[] {
  const current = computeWorkOrderSiblingChecklist(db, workOrderId);
  const updateMap = new Map(updates.map(u => [u.id, u]));
  const merged = current.map(item => {
    const patch = updateMap.get(item.id);
    if (!patch) return item;
    return {
      ...item,
      status: patch.status,
      note: patch.note !== undefined ? patch.note : item.note
    };
  });

  db.prepare(`UPDATE work_orders SET sibling_checks_json = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify(
      merged.map(m => ({
        id: m.id,
        status: m.status,
        ...(m.note ? { note: m.note } : {})
      }))
    ),
    nowIso(),
    workOrderId
  );

  return merged;
}

export function formatSiblingChecklistMarkdown(items: SiblingImpactItem[]): string {
  if (items.length === 0) return '';
  const lines = [
    `## 防漏改连带核查清单（基于全站血缘图谱自动生成 · 共 ${items.length} 项）`,
    `> 核对下列候选与本单的实际关系。仅在本次授权范围内修改；其他需求、公共字典和跨端候选如需变更，请单列待确认项：`
  ];
  for (const item of items) {
    const mark = item.status === 'checked' ? '[x]' : item.status === 'not_applicable' ? '[-]' : '[ ]';
    lines.push(`- ${mark} **${item.label}** — ${item.detail}${item.note ? `（核查备注：${item.note}）` : ''}`);
  }
  return lines.join('\n');
}
