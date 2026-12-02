import { runTransaction } from '../../db/connection.js';
import type { StagePageFiles } from '../drafts/page-files.js';
import { lintPageHtmlDraft } from '../drafts/lint.js';
import { recordWorkOrderOutput } from '../work-order-model/work-order-pipeline.js';
import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from '../../utils/crypto.js';
import { createId, nextSequentialCode, nowIso } from '../../utils/ids.js';
import { recordPageSpecRevision } from '../../db/page-storage-index.js';
import { externalDraftPrecondition, readEditableDraft, saveWorkingDraft } from '../drafts/service.js';
import { pageEndpointChangeError } from '../page-graph/page-endpoint.js';
import { normalizeCanonicalKey, syncAutoPageLinksForPage } from '../page-graph/link-scan.js';
import { isValidPageChangeRole } from '../project-config/dictionaries.js';
import { getDefaultProjectStatus, isValidProjectStatus } from '../project-config/status-config.js';
import { allocateNextBaseCode, formatVersionedCode, parseBaseCodeAndVersion } from '../../utils/page-code.js';
import { RequirementCommandError, type ProductCommandOptions } from './requirement-commands.js';

interface PageParent {
  id: string;
  project_id: string;
  endpoint_id: string | null;
}

export interface PagePatchTarget extends PageParent {
  requirement_id: string;
  code: string;
  title: string;
  review_status: string;
  entry_file: string;
}

interface PageInput {
  title?: string;
  code?: string;
  endpointId?: string | null;
  entryFile?: string;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  isReusable?: boolean;
  changeRole?: string;
  changeNote?: string;
  specMd?: string;
  legacyCode?: string;
  initialHtml?: string;
  sortOrder?: number;
  baseCode?: string;
  reviewStatus?: string;
}

type Options =
  | { source: 'rest-project' | 'rest-flat'; actor: string }
  | ProductCommandOptions;

function trimmed(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function checkRole(db: DatabaseSync, projectId: string, role: string) {
  const candidate = role.slice(0, 32);
  if (!isValidPageChangeRole(db, projectId, candidate)) {
    throw new RequirementCommandError(`无效的页面变更角色：${candidate}`);
  }
  return candidate;
}

export function createPage(db: DatabaseSync, req: PageParent, body: PageInput, options: Options): string {
  if (!db.isTransaction) return runTransaction(db, () => createPage(db, req, body, options));
  const mcp = options.source === 'mcp';
  const title = String(body.title ?? '').trim();
  if (!title) throw new RequirementCommandError(mcp
    ? 'title is required when creating a new page' : 'Page title is required');

  // An empty string means "no endpoint" (it used to reach the foreign key and fail with a 500).
  const endpointId = mcp ? trimmed(body.endpointId) || req.endpoint_id
    : body.endpointId === undefined ? req.endpoint_id : (typeof body.endpointId === 'string' ? body.endpointId.trim() : body.endpointId) || null;
  // v2.17: an unknown / other-project endpoint used to surface as a 500 (foreign key failure).
  if (endpointId && !db.prepare('SELECT 1 FROM endpoints WHERE id = ? AND project_id = ?').get(endpointId, req.project_id)) {
    throw new RequirementCommandError(mcp
      ? `endpointId "${endpointId}" does not exist in this project (端不存在或不属于当前项目)`
      : '端不存在或不属于当前项目，请重新选择端');
  }
  let code = mcp ? trimmed(body.code) : (body.code && body.code.trim()) || '';
  let baseCode = '';
  let versionNum = 1;
  if (mcp) {
    code ||= nextSequentialCode(db, 'pages', req.project_id, 'PG');
  } else if (code) {
    const parsed = parseBaseCodeAndVersion(code);
    if (parsed.versionNum !== null) {
      baseCode = parsed.baseCode;
      versionNum = parsed.versionNum;
    }
  } else {
    baseCode = allocateNextBaseCode(db, req.project_id, endpointId);
    code = formatVersionedCode(baseCode, versionNum);
  }

  if (db.prepare('SELECT 1 FROM pages WHERE project_id=? AND requirement_id=? AND code=?').get(req.project_id, req.id, code)) {
    throw new RequirementCommandError(`需求 ${req.id} 内的页面编号 ${code} 已存在`, 409);
  }

  // Omitted columns keep their SQLite defaults on each of the three creation paths.
  const fields: Record<string, string | number | null> = {
    project_id: req.project_id, requirement_id: req.id, endpoint_id: endpointId, code, title,
    menu_path: trimmed(body.menuPath),
    canonical_key: trimmed(body.canonicalKey) || (mcp ? '' : normalizeCanonicalKey(baseCode || code, title, endpointId)),
    source_page_id: trimmed(body.sourcePageId) || null
  };
  if (!mcp) {
    fields.base_code = baseCode;
    fields.version_num = versionNum;
  }
  if (options.source !== 'rest-project') {
    fields.is_reusable = (mcp ? body.isReusable === true : body.isReusable) ? 1 : 0;
    fields.change_role = checkRole(db, req.project_id, trimmed(body.changeRole) || 'new');
    fields.change_note = trimmed(body.changeNote);
    fields.spec_md = trimmed(body.specMd);
  }
  if (options.source === 'rest-flat') fields.legacy_code = trimmed(body.legacyCode);

  const id = createId('pg');
  const ts = mcp ? options.timestamp : nowIso();
  fields.id = id;
  fields.entry_file = mcp ? trimmed(body.entryFile) || 'index.html'
    : (body.entryFile && body.entryFile.trim()) || `${code.toLowerCase()}.html`;
  fields.review_status = getDefaultProjectStatus(db, req.project_id, 'page');
  fields.confirmed_version = 0;
  fields.confirmed_at = null;
  fields.created_at = ts;
  fields.updated_at = ts;
  const columns = Object.keys(fields);
  db.prepare(`INSERT INTO pages (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(fields));

  if (!mcp && typeof body.initialHtml === 'string' && body.initialHtml.trim()) {
    saveWorkingDraft(db, {
      projectId: req.project_id, entityType: 'page_html', entityId: id, content: body.initialHtml,
      note: '初始原型页面', updatedBy: options.actor
    });
    syncAutoPageLinksForPage(db, req.project_id, id, body.initialHtml);
  }
  return id;
}

// REST and the product tool each hold their existing transaction around the read, write and response.
export function updatePage(db: DatabaseSync, existing: PagePatchTarget, body: PageInput, options: Options) {
  const mcp = options.source === 'mcp';
  const endpointId = mcp
    ? (typeof body.endpointId === 'string' ? body.endpointId.trim() || null : undefined)
    : body.endpointId;
  const code = mcp ? trimmed(body.code) : body.code?.trim();
  const endpointError = pageEndpointChangeError(db, existing.project_id, existing.id, existing, {
    endpoint_id: endpointId === undefined ? existing.endpoint_id : endpointId, code: code || existing.code
  });
  if (endpointError) throw new RequirementCommandError(endpointError);

  const fields: Record<string, string | number | null> = {};
  if (!mcp && body.reviewStatus !== undefined) {
    const status = String(body.reviewStatus).trim();
    if (!isValidProjectStatus(db, existing.project_id, 'page', status)) {
      throw new RequirementCommandError(`无效的页面评审状态：${status}`);
    }
    if (status !== existing.review_status) fields.review_status = status;
  }
  if (trimmed(body.title)) fields.title = trimmed(body.title);
  if (code) {
    if (!mcp && db.prepare('SELECT id FROM pages WHERE project_id = ? AND requirement_id = ? AND code = ? AND id != ?')
      .get(existing.project_id, existing.requirement_id, code, existing.id)) {
      throw new RequirementCommandError(`Page code "${code}" already exists in this requirement`, 409);
    }
    fields.code = code;
  }
  if (endpointId !== undefined) fields.endpoint_id = endpointId;
  const entryFile = trimmed(body.entryFile);
  if (!mcp && entryFile) fields.entry_file = entryFile;
  if (!mcp && typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)) fields.sort_order = Math.round(body.sortOrder);
  if (typeof body.isReusable === 'boolean') fields.is_reusable = body.isReusable ? 1 : 0;
  if (typeof body.menuPath === 'string') fields.menu_path = body.menuPath.trim();
  if (typeof body.canonicalKey === 'string') fields.canonical_key = body.canonicalKey.trim();
  if (mcp ? typeof body.sourcePageId === 'string' : body.sourcePageId !== undefined) {
    fields.source_page_id = trimmed(body.sourcePageId) || null;
  }
  if (trimmed(body.changeRole)) fields.change_role = checkRole(db, existing.project_id, trimmed(body.changeRole));
  if (typeof body.changeNote === 'string') fields.change_note = body.changeNote.trim();
  if (typeof body.specMd === 'string') fields.spec_md = body.specMd.trim();
  if (!mcp && typeof body.legacyCode === 'string') fields.legacy_code = body.legacyCode.trim();
  if (!mcp && typeof body.baseCode === 'string') fields.base_code = body.baseCode.trim().toUpperCase();

  if (Object.keys(fields).length) {
    if (fields.spec_md !== undefined) {
      const prevSpecRow = db
        .prepare('SELECT spec_md, change_items_json FROM pages WHERE id = ?')
        .get(existing.id) as { spec_md?: string | null; change_items_json?: string | null } | undefined;
      if (prevSpecRow) {
        recordPageSpecRevision(db, {
          projectId: existing.project_id,
          pageId: existing.id,
          previousSpecMd: prevSpecRow.spec_md ?? '',
          previousChangeItemsJson: prevSpecRow.change_items_json ?? '[]',
          nextSpecMd: String(fields.spec_md),
          actor: mcp ? options.actor : options.actor || 'workbench',
          note: mcp ? 'MCP 更新页面规格' : '工作台更新页面规格',
        });
      }
    }
    const ts = mcp ? options.timestamp : nowIso();
    fields.updated_at = ts;
    const assignments = Object.keys(fields).map(column => `${column} = ?`).join(', ');
    db.prepare(`UPDATE pages SET ${assignments} WHERE id = ?`).run(...Object.values(fields), existing.id);
    if (!mcp) {
      db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, existing.project_id);
      if (fields.review_status) {
        const previousStatus = existing.review_status || 'ready';
        logAudit(db, {
          projectId: existing.project_id, actor: options.actor, action: 'review.status_changed', entityType: 'page',
          entityId: existing.id,
          payload: {
            kind: 'page', code: code || existing.code, title: body.title?.trim() || existing.title,
            from: previousStatus, to: fields.review_status, previousStatus, reviewStatus: fields.review_status, origin: 'workbench'
          }
        });
      }
    }
  }
  // Product-tool entry file changes take effect only after the new bundle and draft have been saved.
  return mcp && entryFile && entryFile !== existing.entry_file ? entryFile : undefined;
}

export function savePageToolOutput(
  db: DatabaseSync, pageId: string, args: Record<string, unknown>,
  options: ProductCommandOptions & { stageFiles?: StagePageFiles; previousEntryFile?: string; nextEntryFile?: string }
) {
  const { actor, assetsRootDir, stageFiles, workOrder: wo, timestamp: ts, previousEntryFile, nextEntryFile } = options;
  const pageRow = db
    .prepare(
      `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file, is_reusable,
              menu_path, canonical_key, source_page_id, spec_md, change_role, change_note
       FROM pages WHERE id = ? AND deleted_at IS NULL`
    )
    .get(pageId) as {
    id: string;
    project_id: string;
    requirement_id: string;
    endpoint_id: string | null;
    code: string;
    title: string;
    entry_file: string;
    is_reusable: number;
    menu_path: string;
    canonical_key: string;
    source_page_id: string | null;
    spec_md: string;
    change_role: string;
    change_note: string;
  };

  const htmlContent =
    typeof args.htmlContent === 'string'
      ? args.htmlContent
      : typeof args.html === 'string'
        ? args.html
        : typeof args.content === 'string'
          ? args.content
          : '';
  let revision: string | null = null;
  let contentHash: string | null = null;
  let lint = null;
  let htmlSaved = false;
  const hasBundle = args.entries !== undefined || args.assets !== undefined;
  if (htmlContent.trim() || hasBundle || nextEntryFile) {
    const entryFile = nextEntryFile ?? pageRow.entry_file;
    const entriesArr = Array.isArray(args.entries) ? args.entries : [];
    const declaredDefault = entriesArr.some(
      e =>
        e &&
        typeof e === 'object' &&
        (e as { file?: unknown }).file === entryFile &&
        typeof (e as { html?: unknown }).html === 'string'
    );
    const suppliedAsset =
      args.assets !== null &&
      typeof args.assets === 'object' &&
      !Array.isArray(args.assets) &&
      Object.hasOwn(args.assets, entryFile);
    const hasNewMain = declaredDefault || suppliedAsset || nextEntryFile;
    const firstEntryHtml = entriesArr.find(
      (e): e is { html: string } =>
        Boolean(e) &&
        typeof e === 'object' &&
        typeof (e as { html?: unknown }).html === 'string' &&
        String((e as { html: string }).html).trim().length > 0
    )?.html;
    const html = htmlContent.trim()
      ? htmlContent
      : hasNewMain
        ? undefined
        : readEditableDraft(db, 'page_html', pageId, assetsRootDir).current?.content || firstEntryHtml;
    const draftContent = stageFiles!({
      projectId: pageRow.project_id,
      pageId,
      entryFile,
      html,
      entries: args.entries,
      assets: args.assets,
      mirrorIndex: true,
      previousEntryFile
    });
    const saved = saveWorkingDraft(db, {
      ...externalDraftPrecondition(args.expectedRevision, assetsRootDir),
      projectId: pageRow.project_id,
      entityType: 'page_html',
      entityId: pageRow.id,
      content: draftContent,
      note: typeof args.note === 'string' ? args.note : 'MCP 保存原型页草稿',
      updatedBy: actor
    });
    if (nextEntryFile) {
      db.prepare('UPDATE pages SET entry_file = ?, updated_at = ? WHERE id = ?').run(
        nextEntryFile,
        ts,
        pageId
      );
      pageRow.entry_file = nextEntryFile;
    }
    htmlSaved = true;
    revision = saved.draft.revision;
    contentHash = saved.draft.current?.contentHash ?? null;
    const epRow = pageRow.endpoint_id
      ? (db.prepare('SELECT kind FROM endpoints WHERE id = ?').get(pageRow.endpoint_id) as
          | { kind?: string }
          | undefined)
      : undefined;
    lint = lintPageHtmlDraft(draftContent, {
      endpointKind: epRow?.kind,
      db,
      projectId: pageRow.project_id,
      entityId: pageRow.id
    });
    try {
      syncAutoPageLinksForPage(db, pageRow.project_id, pageRow.id, draftContent);
    } catch {
      // non-fatal
    }
  }
  if (wo) {
    if (!wo.page_id) {
      db.prepare('UPDATE work_orders SET page_id = ?, updated_at = ? WHERE id = ?').run(
        pageRow.id,
        ts,
        wo.id
      );
    }
    recordWorkOrderOutput(db, wo.id, {
      type: 'page',
      id: pageRow.id,
      code: pageRow.code,
      title: pageRow.title,
      updatedAt: ts
    });
  }
  return { pageRow, htmlSaved, revision, contentHash, lint };
}
