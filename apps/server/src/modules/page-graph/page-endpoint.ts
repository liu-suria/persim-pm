import { arePagesCrossEndpoint } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';

interface EndpointPage {
  code: string;
  endpoint_id: string | null;
}

export function crossEndpoint(a: EndpointPage, b: EndpointPage): boolean {
  return arePagesCrossEndpoint(a.code, a.endpoint_id, b.code, b.endpoint_id);
}

export function pageEndpointChangeError(
  db: DatabaseSync, projectId: string, pageId: string, before: EndpointPage, after: EndpointPage
): string | undefined {
  if (before.code === after.code && before.endpoint_id === after.endpoint_id) return;
  if (after.endpoint_id && !db.prepare('SELECT 1 FROM endpoints WHERE id = ? AND project_id = ?').get(after.endpoint_id, projectId)) {
    return '目标端不属于当前项目';
  }
  return pageEndpointConflict(db, projectId, pageId, after, before.code);
}

export function pageEndpointConflict(
  db: DatabaseSync, projectId: string, pageId: string, page: EndpointPage, previousCode = page.code
): string | undefined {
  const edges = db.prepare(`
    WITH edges(src, dst, code) AS (
      SELECT source_page_id, target_page_id, target_code FROM page_links WHERE project_id = ?
      UNION ALL SELECT page_id, target_page_id, '' FROM page_flow_rules WHERE project_id = ? AND target_page_id IS NOT NULL
      UNION ALL SELECT source_page_id, page_id, '' FROM page_flow_rules WHERE project_id = ? AND source_page_id IS NOT NULL
      UNION ALL SELECT page_id, target_page_id, '' FROM page_notifications WHERE project_id = ? AND target_page_id IS NOT NULL
    )
    SELECT e.src, e.dst, COALESCE(p.code, e.code) AS code, p.endpoint_id
    FROM edges e LEFT JOIN pages p ON p.id = CASE WHEN e.src = ? THEN e.dst ELSE e.src END
      AND p.project_id = ? AND p.deleted_at IS NULL
    WHERE (e.src = ? OR e.dst = ? OR (e.dst IS NULL AND LOWER(e.code) = LOWER(?)))
      AND e.src IS NOT e.dst AND (p.id IS NOT NULL OR e.dst IS NULL)
  `).all(projectId, projectId, projectId, projectId, pageId, projectId, pageId, pageId, previousCode) as unknown as
    Array<EndpointPage & { src: string; dst: string | null }>;
  const conflict = edges.find(edge => crossEndpoint(page, edge));
  if (conflict) return `修改后与页面 ${conflict.code} 的${conflict.src === pageId ? '出边' : '入边'}将跨端，请先调整关联关系`;
}
