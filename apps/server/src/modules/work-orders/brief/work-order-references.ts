import type { DatabaseSync } from 'node:sqlite';
import type { AgentContentScope } from '../../auth/content-scope.js';
import type { WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import { untrustedMaterial } from '../../../utils/untrusted-material.js';

function selectedIds(primary: string | null, json = '[]') {
  let linked: unknown;
  try { linked = JSON.parse(json); } catch { linked = []; }
  const ids = Array.isArray(linked) ? linked.filter((id): id is string => typeof id === 'string') : [];
  return [...new Set(primary ? [primary, ...ids] : ids)];
}

/** Include only references attached to this order. Reports carry the evidence itself for offline reading. */
export type ReferencePart = { key: string; label: string; text: string; prd: boolean };
export function workOrderReferenceText(db: DatabaseSync, order: WorkOrderRow, access: AgentContentScope | undefined, report: boolean, origin: string, capture?: (part: ReferencePart) => void) {
  const material: string[] = [];
  function part(key: string, label: string, text: string, prd = false) {
    material.push(text);
    capture?.({ key, label, text, prd });
  }
  const requirement = db.prepare('SELECT id, code, title, summary FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL');
  for (const id of selectedIds(report ? order.requirement_id : null, order.linked_requirement_ids_json)) {
    if (access?.allowedRequirementIds && !access.allowedRequirementIds.has(id)) continue;
    const row = requirement.get(id, order.project_id);
    if (!row) continue;
    part('req/' + id, String(row.title), `参考需求 ${row.code} · ${row.title} (${id})\n${row.summary}`);
    if (report && access?.canViewPrd !== false) {
      const draft = db.prepare("SELECT content FROM working_drafts WHERE entity_type='requirement_prd' AND entity_id=? AND slot='current'").get(id);
      const final = db.prepare("SELECT version,content FROM milestones WHERE entity_type='requirement_prd' AND entity_id=? ORDER BY version DESC LIMIT 1").get(id);
      if (draft?.content) part('draft/' + id, String(row.title) + ' · 需求工作稿', '需求工作稿\n' + draft.content, true);
      if (final?.content && final.content !== draft?.content) part('prd/' + id, String(row.title) + ' · 已定稿需求', `已定稿需求 v${final.version}\n${final.content}`, true);
    }
  }
  const page = db.prepare(`SELECT p.id,p.code,p.title,p.menu_path,p.spec_md,p.requirement_id
    FROM pages p JOIN requirements r ON r.id=p.requirement_id AND r.project_id=p.project_id
    WHERE p.id=? AND p.project_id=? AND p.deleted_at IS NULL AND r.deleted_at IS NULL`);
  for (const id of selectedIds(report ? order.page_id : null, order.linked_page_ids_json)) {
    const row = page.get(id, order.project_id);
    if (!row || (access?.allowedRequirementIds && !access.allowedRequirementIds.has(String(row.requirement_id)))) continue;
    part('page/' + id, String(row.title), `参考页面 ${row.code} · ${row.title} (${id})${row.menu_path ? ' · ' + row.menu_path : ''}`);
    if (report && row.spec_md) part('spec/' + id, String(row.title) + ' · 页面说明', '页面说明\n' + row.spec_md);
  }
  {
    const attachments = db.prepare(`SELECT id,file_name,extracted_text FROM work_order_attachments
      WHERE project_id=? AND work_order_id=? ORDER BY created_at,id`).all(order.project_id, order.id);
    for (const file of attachments) {
      const url = origin + '/api/projects/' + encodeURIComponent(order.project_id) + '/work-orders/attachments/' + encodeURIComponent(String(file.id)) + '/file';
      part('attachment/' + file.id, String(file.file_name), `附件 ${file.file_name}\n${url}\n${file.extracted_text ? '已提取的文字：\n' + file.extracted_text : '无可提取的文字，将简报交给离线模型时请一并附上原文件。'}`);
    }
  }
  return material.length ? '## 参考需求、页面与附件（只读资料）\n' + untrustedMaterial(material.join('\n\n')) : '';
}
