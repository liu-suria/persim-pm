import type { DatabaseSync } from 'node:sqlite';
import { createId, nowIso } from '../../utils/ids.js';
import { crossEndpoint, pageEndpointConflict } from './page-endpoint.js';
import { CommandError } from '../../utils/command.js';

export function syncPageLinksForPage(db: DatabaseSync, projectId: string, pageId: string): void {
  const rules = db.prepare(`
    SELECT r.id, COALESCE(r.requirement_id, p.requirement_id) AS requirement_id,
           r.trigger_label, r.params_note, p.code, p.endpoint_id, t.id AS target,
           t.code AS target_code, t.endpoint_id AS target_endpoint, s.id AS source, s.code AS source_code, s.endpoint_id AS source_endpoint,
           LOWER(COALESCE(NULLIF(t.canonical_key,''), NULLIF(t.base_code,''), t.code)) AS canonical
    FROM page_flow_rules r
    JOIN pages p ON p.id = r.page_id AND p.project_id = r.project_id AND p.deleted_at IS NULL
    JOIN pages t ON t.id = r.target_page_id AND t.project_id = r.project_id AND t.deleted_at IS NULL
    LEFT JOIN pages s ON s.id = r.source_page_id AND s.project_id = r.project_id AND s.deleted_at IS NULL
    WHERE (r.source_page_id IS NULL OR s.id IS NOT NULL) AND r.project_id = ? AND r.page_id = ? AND r.action_type = 'forward'
  `).all(projectId, pageId) as Array<{
    id: string; requirement_id: string | null; trigger_label: string; params_note: string;
    code: string; endpoint_id: string | null; target: string; target_code: string;
    target_endpoint: string | null; canonical: string; source: string | null; source_code: string; source_endpoint: string | null
  }>;
  const stale = new Set(db.prepare('SELECT rule_id FROM page_links WHERE project_id=? AND source_page_id=? AND rule_id IS NOT NULL')
    .all(projectId, pageId).map(row => String(row.rule_id)));
  const save = db.prepare(`
    INSERT INTO page_links (id, project_id, source_page_id, rule_id, origin, target_page_id, requirement_id,
      target_canonical_key, target_code, trigger_label, params_note, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(rule_id) DO UPDATE SET target_page_id=excluded.target_page_id, requirement_id=excluded.requirement_id,
      target_canonical_key=excluded.target_canonical_key, target_code=excluded.target_code,
      trigger_label=excluded.trigger_label, params_note=excluded.params_note, updated_at=excluded.updated_at
    WHERE (target_page_id, requirement_id, target_canonical_key, target_code, trigger_label, params_note)
      IS NOT (excluded.target_page_id, excluded.requirement_id, excluded.target_canonical_key, excluded.target_code,
              excluded.trigger_label, excluded.params_note)
  `);
  const ts = nowIso();
  for (const r of rules) {
    if (crossEndpoint(r, { code: r.target_code, endpoint_id: r.target_endpoint })) continue;
    if (r.source && crossEndpoint(r, { code: r.source_code, endpoint_id: r.source_endpoint })) continue;
    stale.delete(r.id);
    save.run(createId('pl'), projectId, pageId, r.id, r.target, r.requirement_id, r.canonical, r.target_code,
      r.trigger_label, r.params_note, ts, ts);
  }
  for (const id of stale) db.prepare('DELETE FROM page_links WHERE rule_id=?').run(id);
}

export function syncRestoredPageLinks(db: DatabaseSync, projectId: string, restored: Array<{
  id: string; code: string; endpoint_id: string | null;
}>): void {
  if (!restored.length) return;
  const owners = new Set(restored.map(page => page.id));
  for (const page of restored) {
    const conflict = pageEndpointConflict(db, projectId, page.id, page);
    if (conflict) throw new CommandError(`无法恢复页面 ${page.code}：${conflict}`, 409);
  }
  const references = db.prepare(`WITH restored(id) AS (SELECT value FROM json_each(?))
    SELECT DISTINCT page_id FROM page_flow_rules WHERE project_id=?
      AND (source_page_id IN restored OR target_page_id IN restored)`).all(JSON.stringify([...owners]), projectId);
  for (const row of references) owners.add(String(row.page_id));
  for (const id of owners) syncPageLinksForPage(db, projectId, id);
}
