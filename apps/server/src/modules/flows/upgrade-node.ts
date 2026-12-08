import type { DatabaseSync } from 'node:sqlite';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  nextBoardRevision
} from './board-writes.js';
import { createId, sha256 } from '../../utils/ids.js';
import { logAudit } from '../../utils/crypto.js';
import { normalizeCanonicalKey } from '../page-graph/link-scan.js';
import { allocateNextVersionNum, formatVersionedCode, parseBaseCodeAndVersion } from '../../utils/page-code.js';
import { withPageFileTransaction } from '../drafts/page-files.js';
import { saveWorkingDraft } from '../drafts/service.js';
import { CommandError } from '../../utils/command.js';
import { cloneAtomicPage } from '../prototype-v2/clone-page.js';

export interface UpgradeInput {
  expectedSourcePageId?: string;
  expectedUpdatedAt?: string;
  requestId?: string;
  title?: string;
  changeNote?: string;
}

export function upgradeFlowNode(
  db: DatabaseSync,
  assetsRoot: string,
  project: { id: string; slug: string },
  req: { id: string },
  flowId: string,
  nodeId: string,
  input: UpgradeInput,
  actor: string,
  allowed: Set<string> | null
) {
  const { expectedSourcePageId, requestId } = input;
  if (
    typeof expectedSourcePageId !== 'string' ||
    !expectedSourcePageId.trim() ||
    typeof requestId !== 'string' ||
    !requestId.trim() ||
    requestId.length > 150
  )
    throw new CommandError('请提供来源页面与本次升级请求标识', 400);
  if (allowed && !allowed.has(req.id)) throw new CommandError('需求不在授权范围内', 403);
  const requestedTitle = String(input.title ?? '').trim(),
    changeNote = String(input.changeNote ?? '').trim();
  const hash = sha256(
    JSON.stringify([
      req.id,
      flowId,
      nodeId,
      expectedSourcePageId,
      input.expectedUpdatedAt ?? null,
      requestedTitle,
      changeNote
    ])
  );
  return withPageFileTransaction(db, assetsRoot, (stage) => {
    if (
      !db
        .prepare(
          `SELECT 1 FROM requirement_flows f JOIN requirements r ON r.id=f.requirement_id JOIN projects p ON p.id=f.project_id
      WHERE f.id=? AND r.id=? AND p.id=? AND r.deleted_at IS NULL AND p.deleted_at IS NULL`
        )
        .get(flowId, req.id, project.id)
    )
      throw new CommandError('流程画板不存在', 404);
    const receipt = db
      .prepare('SELECT * FROM flow_node_upgrade_requests WHERE project_id=? AND request_id=?')
      .get(project.id, requestId);
    if (receipt) {
      if (receipt.input_hash !== hash) throw new CommandError('升级请求标识已用于其他输入', 409);
      if (allowed && !allowed.has(String(receipt.source_requirement_id)))
        throw new CommandError('来源页面不在授权范围内', 403);
      if (
        !db
          .prepare('SELECT 1 FROM pages WHERE id=? AND requirement_id=? AND deleted_at IS NULL')
          .get(receipt.page_id, req.id)
      )
        throw new CommandError('此前生成的版本已删除，请重新核对流程', 409);
      return {
        created: false,
        pageId: String(receipt.page_id),
        code: String(receipt.code),
        versionNum: Number(receipt.version_num)
      };
    }
    const node = db
      .prepare(
        `SELECT n.id, n.flow_id, n.page_id,f.updated_at AS boardRevision
         FROM requirement_flow_nodes n
         JOIN requirement_flows f ON f.id = n.flow_id
         WHERE n.id = ? AND f.id = ? AND f.project_id = ? AND f.requirement_id = ?`
      )
      .get(nodeId, flowId, project.id, req.id) as
      { id: string; flow_id: string; page_id: string | null; boardRevision: string } | undefined;
    if (!node) throw new CommandError('流程节点不存在', 404);
    if (!node.page_id) throw new CommandError('入口或判断节点不支持页面版本升级', 400);

    if (node.page_id !== expectedSourcePageId) throw new CommandError('节点已切换到其他页面版本，请刷新后重试', 409);
    const sourcePage = db
      .prepare(
        `SELECT id, project_id, requirement_id, endpoint_id, code, base_code, version_num,
                legacy_code, spec_md, title, entry_file, sort_order, is_reusable, menu_path, canonical_key
         FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
      )
      .get(node.page_id, project.id) as
      | {
          id: string;
          project_id: string;
          requirement_id: string;
          endpoint_id: string | null;
          code: string;
          base_code: string | null;
          version_num: number | null;
          legacy_code: string | null;
          spec_md: string | null;
          title: string;
          entry_file: string;
          sort_order: number;
          is_reusable: number;
          menu_path: string;
          canonical_key: string;
        }
      | undefined;
    if (!sourcePage) throw new CommandError('来源页面不存在', 404);

    if (allowed && !allowed.has(sourcePage.requirement_id)) throw new CommandError('来源页面不在授权范围内', 403);
    const ts = nextBoardRevision(node.boardRevision, input.expectedUpdatedAt);
    const newPageId = createId('pg');
    const sourceParsed = parseBaseCodeAndVersion(sourcePage.code);
    const baseCode =
      (sourcePage.base_code ?? '').trim().toUpperCase() ||
      (sourceParsed.versionNum !== null ? sourceParsed.baseCode : sourcePage.code.trim().toUpperCase());
    const nextVersionNum = allocateNextVersionNum(db, project.id, sourcePage.endpoint_id, baseCode);
    const nextCode = formatVersionedCode(baseCode, nextVersionNum);
    const canonicalKey =
      (sourcePage.canonical_key ?? '').trim() ||
      normalizeCanonicalKey(baseCode || sourcePage.code, sourcePage.title, sourcePage.endpoint_id);
    const title = requestedTitle || sourcePage.title;

    if (!sourcePage.canonical_key?.trim()) {
      db.prepare('UPDATE pages SET canonical_key = ? WHERE id = ?').run(canonicalKey, sourcePage.id);
    }

    db.prepare(
      `INSERT INTO pages (
             id, project_id, requirement_id, endpoint_id, code, base_code, version_num, legacy_code,
             title, entry_file, spec_md, sort_order, is_reusable, menu_path, canonical_key,
             source_page_id, change_role, change_note, review_status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'modified', ?, 'ready', ?, ?)`
    ).run(
      newPageId,
      project.id,
      req.id,
      sourcePage.endpoint_id,
      nextCode,
      baseCode,
      nextVersionNum,
      sourcePage.legacy_code ?? '',
      title,
      sourcePage.entry_file || 'index.html',
      sourcePage.spec_md ?? '',
      sourcePage.sort_order,
      sourcePage.is_reusable ?? 1,
      sourcePage.menu_path ?? '',
      canonicalKey,
      sourcePage.id,
      changeNote,
      ts,
      ts
    );

    // Switch the flow node to point to the newly created v(N+1) page
    db.prepare(
      `UPDATE requirement_flow_nodes
           SET page_id = ?, node_role = 'modified', updated_at = ?
           WHERE id = ?`
    ).run(newPageId, ts, node.id);

    db.prepare('UPDATE requirement_flows SET updated_at = ? WHERE id = ?').run(ts, node.flow_id);

    logAudit(db, {
      projectId: project.id,
      actor,
      action: 'requirement_flow.node_upgraded',
      entityType: 'requirement_flow_node',
      entityId: node.id,
      payload: {
        flowId: node.flow_id,
        requirementId: req.id,
        sourcePageId: sourcePage.id,
        newPageId,
        nextCode,
        nextVersionNum
      }
    });

    // A v2 source is copied from its current package (index.html + assets) into the new page's own head;
    // its leftover legacy draft and folder are stale and are not carried over.
    const atomic = cloneAtomicPage(db, { projectId: project.id, sourcePageId: sourcePage.id, newPageId, actor });
    if (!atomic) {
      if (![project.slug, sourcePage.id].every((id) => /^[\w-]+$/.test(id)))
        throw new CommandError('来源页面目录无效', 409);
      const folder = join(assetsRoot, project.slug, 'pages', sourcePage.id);
      const hasPackage = !!lstatSync(folder, { throwIfNoEntry: false });
      const draft = db
        .prepare("SELECT content FROM working_drafts WHERE entity_type='page_html' AND entity_id=? AND slot='current'")
        .get(sourcePage.id);
      const latest = db
        .prepare(
          "SELECT content,summary_json FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1"
        )
        .get(sourcePage.id);
      if (
        !hasPackage &&
        latest &&
        db
          .prepare(
            "SELECT 1 FROM json_each(CASE WHEN json_valid(?) THEN json_extract(?, '$.packageFiles') END) WHERE instr(value,?)=1 LIMIT 1"
          )
          .get(latest.summary_json, latest.summary_json, 'pages/' + sourcePage.id + '/')
      )
        throw new CommandError('来源页面的文件包缺失，请修复后再升级', 409);
      const content = draft ? String(draft.content) : !hasPackage && latest ? String(latest.content) : undefined;
      if (hasPackage || content !== undefined) {
        const html = stage({
          pageId: newPageId,
          projectId: project.id,
          entryFile: sourcePage.entry_file || 'index.html',
          cloneFromPageId: sourcePage.id,
          html: content,
          mirrorIndex: true
        });
        saveWorkingDraft(db, {
          projectId: project.id,
          entityType: 'page_html',
          entityId: newPageId,
          content: html,
          note: changeNote,
          updatedBy: actor
        });
      }
    }
    db.prepare('INSERT INTO flow_node_upgrade_requests VALUES(?,?,?,?,?,?,?)').run(
      project.id,
      requestId,
      hash,
      sourcePage.requirement_id,
      newPageId,
      nextCode,
      nextVersionNum
    );
    return { created: true, pageId: newPageId, code: nextCode, versionNum: nextVersionNum };
  });
}
