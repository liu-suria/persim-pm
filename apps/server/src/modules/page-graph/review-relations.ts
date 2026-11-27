import type { DatabaseSync } from 'node:sqlite';
import { snapshotRows } from '../review/snapshot-rows.js';
import { type Snapshot } from '../review/snapshot-content.js';
import { SELECT_FLOW_RULES_SQL, type FlowRuleRow } from './flow-rules.js';
import type { PageLinkDbRow } from './page-graph-types.js';

/*
 * Releases frozen since v2.13.1 carry their own rules / links / notifications. Older releases have none
 * frozen: they keep showing the live relations (still filtered by the release's visible pages), exactly as
 * before the upgrade, so clients do not lose content until the project publishes its next release.
 */
export function reviewFlowRows(db: DatabaseSync, projectId: string, snapshot?: Snapshot): FlowRuleRow[] {
  const frozen = snapshot?.manifest.catalog?.flowRules;
  if (frozen) return frozen;
  if (snapshot) {
    // The rule is live, but its owner and related page metadata belong to the released catalog.
    const pages = new Map(snapshotRows(snapshot, 'pages').map(page => [page.id, page]));
    const rows = db.prepare('SELECT * FROM page_flow_rules WHERE project_id=? ORDER BY sort_order, created_at, id')
      .all(projectId) as unknown as FlowRuleRow[];
    return rows.map(row => {
      const source = pages.get(row.source_page_id), target = pages.get(row.target_page_id);
      return { ...row, source_page_code: source ? String(source.code) : null, source_page_title: source ? String(source.title) : null,
        target_page_code: target ? String(target.code) : null, target_page_title: target ? String(target.title) : null };
    });
  }
  return db.prepare(`${SELECT_FLOW_RULES_SQL} WHERE r.project_id=? ORDER BY r.sort_order, r.created_at, r.id`)
    .all(projectId) as unknown as FlowRuleRow[];
}

export function visibleFlowRules(rows: FlowRuleRow[], pages: ReadonlySet<string>, scope: Set<string> | null) {
  return rows.filter(rule =>
    (!scope || !rule.requirement_id || scope.has(rule.requirement_id)) &&
    [rule.page_id, rule.source_page_id, rule.target_page_id].every(id => !id || pages.has(id)));
}

export function reviewLinkRows(db: DatabaseSync, projectId: string, snapshot?: Snapshot): PageLinkDbRow[] {
  const frozen = snapshot?.manifest.catalog?.pageLinks;
  if (frozen) return frozen;
  return db.prepare(`SELECT id, project_id, rule_id, source_page_id, target_page_id, target_canonical_key,
    target_code, trigger_label, link_type, source AS origin, params_note, requirement_id, created_at, updated_at
    FROM page_links WHERE project_id=?
      ${snapshot ? '' : `AND NOT EXISTS (SELECT 1 FROM pages d WHERE d.deleted_at IS NOT NULL
        AND d.id IN (page_links.source_page_id, page_links.target_page_id))`}
    ORDER BY created_at, id`).all(projectId) as unknown as PageLinkDbRow[];
}

export function visiblePageLink(link: PageLinkDbRow, pages: ReadonlySet<string>, scope: Set<string> | null, rules: ReadonlySet<string>) {
  if (!pages.has(link.source_page_id) || (link.rule_id && !rules.has(link.rule_id))) return false;
  if (scope && link.requirement_id && !scope.has(link.requirement_id)) return false;
  // A restricted reader cannot establish visibility for an unresolved target code.
  return link.target_page_id ? pages.has(link.target_page_id) : !scope;
}

export function reviewNotificationRows(db: DatabaseSync, projectId: string, snapshot?: Snapshot, pageId?: string) {
  const frozen = snapshot?.manifest.catalog?.pageNotifications;
  if (frozen) return pageId ? frozen.filter(n => n.page_id === pageId) : frozen;
  return db.prepare(`SELECT * FROM page_notifications WHERE project_id=? ${pageId ? 'AND page_id=?' : ''}
    ORDER BY sort_order, created_at, id`).all(projectId, ...(pageId ? [pageId] : [])) as Record<string, unknown>[];
}

export function visibleNotifications(rows: Record<string, unknown>[], pages: ReadonlyMap<string, { code?: unknown; title?: unknown }>) {
  return rows.filter(n => pages.has(String(n.page_id))).map(n => {
    const target = n.target_page_id ? pages.get(String(n.target_page_id)) : undefined;
    return {
      id: String(n.id), projectId: String(n.project_id), pageId: String(n.page_id),
      triggerEvent: String(n.trigger_event ?? ''), channel: String(n.channel ?? 'in_app'),
      title: String(n.title ?? ''), bodyTemplate: String(n.body_template ?? ''),
      targetPageId: target ? String(n.target_page_id) : null,
      targetPageCode: target ? String(target.code) : undefined,
      targetPageTitle: target ? String(target.title) : undefined,
      sortOrder: Number(n.sort_order ?? 0), createdAt: String(n.created_at ?? ''), updatedAt: String(n.updated_at ?? '')
    };
  });
}
