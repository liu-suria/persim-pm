import { randomUUID } from 'node:crypto';
import { pageInScope } from '../../auth/content-scope.js';
import { activeReviewSnapshot, snapshotRows } from '../../review-access/snapshot-store.js';
import { createRequirement, updateRequirement, saveRequirementToolOutput, type RequirementPatchTarget, type ProductCommandOptions } from '../../requirements/requirement-commands.js';
import { createPage, updatePage, savePageToolOutput, type PagePatchTarget } from '../../requirements/page-commands.js';
import { logAudit } from '../../../utils/crypto.js';
import { nowIso } from '../../../utils/ids.js';
import { lintPrdMarkdownDraft } from '../../drafts/lint.js';
import {
  externalDraftPrecondition,
  isDraftEntityType,
  readEditableDraft,
  resolveEntityProjectId,
  saveWorkingDraft
} from '../../drafts/service.js';
import { recordWorkOrderOutput, type WorkOrderRow, loadWorkOrder } from '../../work-order-model/work-order-pipeline.js';
import { workOrderEditError, toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';
import { resolveActiveProject } from '../../../utils/primitives.js';
import { ATOMIC_ALLOWED_ASSET_EXTS, isAllowedAssetPath, pageEndpointKind, type PrototypeMode } from '@persim/shared';
import { readHead, type PageHeadRow } from '../../prototype-v2/heads.js';
import { prepareAtomicPage } from '../../prototype-v2/prepare.js';
import { commitAtomicPage } from '../../prototype-v2/commit.js';
import { ensureDesktopAdminKitForPage } from '../../prototype-v2/desktop-admin-kit.js';
import { readPackage, readPackageFile } from '../../prototype-v2/package-store.js';
import { runTransaction } from '../../../db/connection.js';
import { recordPageSpecRevision } from '../../../db/page-storage-index.js';
import { CommandError } from '../../../utils/command.js';

export function handleGetWorkingDraft(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth, assetsRootDir } = ctx;
  const type = String(args.entityType ?? '');
  const id = String(args.entityId ?? '');
  if (!id || !isDraftEntityType(type)) {
    return toolResult({ error: '草稿目标无效' }, true);
  }
  const projectId = resolveEntityProjectId(db, type, id);
  if (!projectId || (auth.tokenProjectId && projectId !== auth.tokenProjectId)) {
    return toolResult({ error: '该项目中不存在此草稿' }, true);
  }
  const allowed = auth.allowedRequirementIds;
  if (type === 'requirement_prd' ? (auth.canViewPrd === false || (allowed && !allowed.has(id))) : !pageInScope(db, auth, id)) {
    return toolResult({ error: '草稿超出令牌签发账号的授权范围' }, true);
  }
  const head = type === 'page_html' ? readHead(db, id) : null;
  // A v2 page's current draft is its head package; save_page_draft takes this revision back as expectedRevision.
  if (head) return toolResult(atomicWorkingDraft(db, id, head));
  return toolResult(readEditableDraft(db, type, id, assetsRootDir));
}

/** The head package's index.html, asset list and spec, tagged with the head revision they belong to. */
function atomicWorkingDraft(db: ProductToolContext['db'], pageId: string, head: PageHeadRow) {
  const pkg = readPackage(db, head.draft_package_id);
  const index = readPackageFile(db, head.draft_package_id, 'index.html');
  const assets = (db.prepare("SELECT path, mime_type FROM page_package_files WHERE package_id = ? AND path <> 'index.html' ORDER BY path")
    .all(head.draft_package_id) as Array<{ path: string; mime_type: string }>).map(row => ({ path: row.path, mime: row.mime_type }));
  const page = db.prepare('SELECT spec_md FROM pages WHERE id = ?').get(pageId) as { spec_md?: string } | undefined;
  return {
    format: 'v2',
    entityType: 'page_html',
    entityId: pageId,
    revision: atomicRevisionToken(head.revision),
    atomicRevision: head.revision,
    current: {
      content: index ? new TextDecoder().decode(index.bytes) : '',
      contentHash: pkg?.package_hash ?? '',
      packageId: head.draft_package_id,
      note: '',
      updatedBy: head.updated_by,
      updatedAt: head.updated_at,
    },
    previous: null,
    assets,
    specMd: page?.spec_md ?? '',
    hint: 'assets 未在保存时重传会沿用当前文件；传 null 删除某个资源。',
  };
}

type AssetValue = Uint8Array | null;

/** Asset types whose bytes cannot be text: a plain string for them is base64, as clients have always sent it. */
const BINARY_ASSET_RE = /\.(?:png|jpe?g|webp|gif|woff2|mp4)$/i;

/**
 * Asset values: a plain string is base64 for images, fonts and video and utf-8 text for svg/json;
 * a data: URL is decoded; `{ encoding: 'base64' | 'utf8', data }` is explicit; null removes the file.
 * Anything that does not decode cleanly is refused, never stored as-is.
 */
function decodeAssetValue(path: string, value: unknown): AssetValue {
  if (value === null) return null;
  if (typeof value === 'string') {
    const dataUrl = /^data:[^,]*?(;base64)?,(.*)$/is.exec(value);
    if (dataUrl) return dataUrl[1] ? strictBase64(path, dataUrl[2]!) : percentDecoded(path, dataUrl[2]!);
    return BINARY_ASSET_RE.test(path) ? strictBase64(path, value) : new TextEncoder().encode(value);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { encoding, data } = value as { encoding?: unknown; data?: unknown };
    if (typeof data === 'string' && encoding === 'base64') return strictBase64(path, data);
    if (typeof data === 'string' && (encoding === 'utf8' || encoding === 'utf-8' || encoding === undefined)) return new TextEncoder().encode(data);
  }
  throw new CommandError(`资源 ${path} 格式无效：请传文本字符串、data: URL、{"encoding":"base64","data":"…"}，或 null 删除`, 400, 'INVALID_ASSET');
}

/** Percent-encoded data: URL payload, byte for byte: %XX escapes are raw bytes (so binary like %89PNG
 * survives) and the text between them is utf-8 (whole runs, so emoji and other surrogate pairs stay intact).
 * Written into one buffer sized by the input, so a large asset costs its own size, not an object per byte. */
function percentDecoded(path: string, payload: string): Uint8Array {
  const out = Buffer.allocUnsafe(Buffer.byteLength(payload, 'utf8'));
  let length = 0;
  let from = 0;
  while (from < payload.length) {
    const escape = payload.indexOf('%', from);
    const textEnd = escape === -1 ? payload.length : escape;
    if (textEnd > from) length += out.write(payload.slice(from, textEnd), length, 'utf8');
    if (escape === -1) break;
    const hex = payload.slice(escape + 1, escape + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new CommandError(`资源 ${path} 的 data: URL 编码无效`, 400, 'INVALID_ASSET');
    out[length++] = parseInt(hex, 16);
    from = escape + 3;
  }
  return new Uint8Array(out.buffer, out.byteOffset, length);
}

function strictBase64(path: string, data: string): Uint8Array {
  const compact = data.replace(/\s+/g, '');
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new CommandError(`资源 ${path} 不是有效的 base64`, 400, 'INVALID_ASSET');
  }
  return new Uint8Array(Buffer.from(compact, 'base64'));
}

/** The page's current assets with the submitted ones applied: unsent files carry over, null removes. */
function mergedAssets(db: ProductToolContext['db'], head: PageHeadRow | null, submitted: unknown): Record<string, Uint8Array> {
  const assets: Record<string, Uint8Array> = {};
  if (head) {
    const rows = db.prepare("SELECT path FROM page_package_files WHERE package_id = ? AND path <> 'index.html'")
      .all(head.draft_package_id) as Array<{ path: string }>;
    for (const { path } of rows) {
      const file = readPackageFile(db, head.draft_package_id, path);
      if (file) assets[path] = file.bytes;
    }
  }
  if (submitted === undefined || submitted === null) return assets;
  if (typeof submitted !== 'object' || Array.isArray(submitted)) {
    throw new CommandError('assets 须是「路径 → 内容」对象', 400, 'INVALID_ASSET');
  }
  for (const [path, value] of Object.entries(submitted as Record<string, unknown>)) {
    if (path === 'index.html') throw new CommandError('index.html 请放在 content 中提交', 400, 'INVALID_ASSET');
    if (value !== null && !isAllowedAssetPath(path)) {
      throw new CommandError(
        `资源路径 ${path} 不可用：v2 页面资源须放在 assets/ 下，扩展名限 ${ATOMIC_ALLOWED_ASSET_EXTS.join('/')}；样式请用 persim:shared/* 或 <style data-page>。`,
        400,
        'INVALID_ASSET'
      );
    }
    const bytes = decodeAssetValue(path, value);
    if (bytes === null) delete assets[path];
    else assets[path] = bytes;
  }
  return assets;
}

const ATOMIC_REVISION_PREFIX = 'v2:';

function atomicRevisionToken(revision: number): string {
  return ATOMIC_REVISION_PREFIX + revision;
}

/** Accepts the get_working_draft token ("v2:<n>") or a bare integer; undefined when absent, null when malformed. */
function parseAtomicRevision(value: unknown): number | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const raw = value.trim().startsWith(ATOMIC_REVISION_PREFIX) ? value.trim().slice(ATOMIC_REVISION_PREFIX.length) : value.trim();
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

export function handleCreateOrUpdateRequirement(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth, assetsRootDir } = ctx;
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  let requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';
  let projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';

  const editError = workOrderEditError(db, workOrderId);
  if (editError) return toolResult({ error: editError }, true);
  let wo: WorkOrderRow | undefined;
  if (workOrderId) {
    wo = loadWorkOrder(db, workOrderId);
    if (!wo) {
      return toolResult({ error: `工单不存在：${workOrderId}` }, true);
    }
    if (!projectId) projectId = wo.project_id;
    if (requirementId && wo.requirement_id && requirementId !== wo.requirement_id) {
      return toolResult({ error: '工单与目标需求不一致' }, true);
    }
    if (!requirementId && wo.requirement_id) requirementId = wo.requirement_id;
  }

  if (projectId) {
    const proj = resolveActiveProject(db, projectId);
    if (proj) projectId = proj.id;
  }

  const owner = requirementId ? resolveEntityProjectId(db, 'requirement_prd', requirementId) : projectId;
  if (wo && owner && wo.project_id !== owner) return toolResult({ error: '需求与工单项目不一致' }, true);
  if (args.endpointIds !== undefined || args.endpointId) {
    if (args.endpointIds !== undefined && !Array.isArray(args.endpointIds)) return toolResult({ error: 'endpointIds must be an array' }, true);
    const ids = [...(Array.isArray(args.endpointIds) ? args.endpointIds : []), ...(args.endpointId ? [args.endpointId] : [])];
    if (ids.some(id => typeof id !== 'string' || (id.trim() && !db.prepare('SELECT 1 FROM endpoints WHERE id=? AND project_id=?').get(id.trim(), owner ?? '')))) {
      return toolResult({ error: '端不存在或不属于本需求的项目' }, true);
    }
  }
  const options: ProductCommandOptions = { source: 'mcp', timestamp: nowIso(), actor: auth.actor, assetsRootDir, workOrder: wo };
  let createdNew = false;

  // Status is human-only; the requirement commands ignore status for source 'mcp'.

  if (requirementId) {
    const existingReq = db
      .prepare('SELECT * FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as unknown as RequirementPatchTarget | undefined;
    if (!existingReq) {
      return toolResult({ error: `需求不存在：${requirementId}` }, true);
    }
    updateRequirement(db, existingReq, args, options);
  } else {
    if (!projectId) {
      return toolResult({ error: 'projectId or workOrderId is required to create a requirement' }, true);
    }
    requirementId = createRequirement(db, projectId, args, options);
    createdNew = true;
  }

  const output = saveRequirementToolOutput(db, requirementId, args, options);
  return toolResult({ ok: true, createdNew, ...output });

}

const PAGE_HTML_KEYS = ['htmlContent', 'html', 'content', 'entries', 'assets', 'entryFile'] as const;

export function handleCreateOrUpdatePage(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  // Status is human-only; the page commands ignore review status for source 'mcp'.
  const { db, auth, assetsRootDir } = ctx;
  // Pure v2: page HTML goes only through save_page_draft, which runs the atomic gate.
  const htmlKey = PAGE_HTML_KEYS.find(key => args[key] !== undefined);
  if (htmlKey) {
    return toolResult({
      ok: false,
      code: 'USE_SAVE_PAGE_DRAFT',
      error: `create_or_update_page 只管页面信息，不接收 ${htmlKey}；原型 HTML 请用 save_page_draft 提交单文件 index.html。`,
    }, true);
  }
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  let pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
  let requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';

  const editError = workOrderEditError(db, workOrderId);
  if (editError) return toolResult({ error: editError }, true);
  let wo: WorkOrderRow | undefined;
  if (workOrderId) {
    wo = loadWorkOrder(db, workOrderId);
    if (!wo) {
      return toolResult({ error: `工单不存在：${workOrderId}` }, true);
    }
    if (requirementId && wo.requirement_id && requirementId !== wo.requirement_id) {
      return toolResult({ error: '工单与目标需求不一致' }, true);
    }
    if (!requirementId && wo.requirement_id) {
      requirementId = wo.requirement_id;
    }
    if (!pageId && wo.page_id && !args.code) {
      pageId = wo.page_id;
    }
  }

  const options: ProductCommandOptions = { source: 'mcp', timestamp: nowIso(), actor: auth.actor, assetsRootDir, workOrder: wo };
  let createdNew = false;

  if (!pageId && requirementId && typeof args.code === 'string' && args.code.trim()) {
    const matched = db
      .prepare('SELECT id FROM pages WHERE requirement_id = ? AND code = ?')
      .get(requirementId, args.code.trim()) as { id: string } | undefined;
    if (matched) {
      pageId = matched.id;
    }
  }

  if (pageId) {
    const existingPage = db
      .prepare('SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(pageId) as unknown as PagePatchTarget | undefined;
    if (!existingPage) {
      return toolResult({ error: `页面不存在：${pageId}` }, true);
    }
    if (requirementId && requirementId !== existingPage.requirement_id) {
      return toolResult({ error: '页面属于其他需求，请在目标需求下新建独立页面' }, true);
    }
    updatePage(db, existingPage, args, options);
  } else {
    if (!requirementId) {
      return toolResult(
        {
          error:
            'requirementId is required to create a new page (call create_or_update_requirement first if the work order has no linked requirement)'
        },
        true
      );
    }
    const reqRow = db
      .prepare('SELECT id, project_id, endpoint_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as
      | { id: string; project_id: string; endpoint_id: string | null }
      | undefined;
    if (!reqRow) {
      return toolResult({ error: `需求不存在：${requirementId}` }, true);
    }
    pageId = createPage(db, reqRow, args, options);
    createdNew = true;
  }

  const { pageRow } = savePageToolOutput(db, pageId, args, options);
  const sourcePageId = pageRow.source_page_id && pageInScope(db, auth, pageRow.source_page_id) ? pageRow.source_page_id : null;
  const resolvedSpecMd = pageRow.spec_md || '';
  const resolvedChangeRole: 'new' | 'modified' | 'context' =
    pageRow.change_role === 'modified' || pageRow.change_role === 'context'
      ? pageRow.change_role
      : 'new';
  const resolvedChangeNote = pageRow.change_note || '';

  return toolResult({
    ok: true,
    createdNew,
    specMd: resolvedSpecMd,
    changeRole: resolvedChangeRole,
    changeNote: resolvedChangeNote,
    page: {
      ...pageRow,
      source_page_id: sourcePageId,
      isReusable: Boolean(pageRow.is_reusable),
      menuPath: pageRow.menu_path || '',
      canonicalKey: pageRow.canonical_key || '',
      sourcePageId,
      specMd: resolvedSpecMd,
      changeRole: resolvedChangeRole,
      changeNote: resolvedChangeNote
    },
  });
}

export function handleSavePrdDraft(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth, assetsRootDir } = ctx;
  const requirementId = String(args.requirementId ?? '').trim();
  const content =
    typeof args.content === 'string'
      ? args.content
      : typeof args.markdown === 'string'
        ? args.markdown
        : '';
  const note = typeof args.note === 'string' ? args.note : '';
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  if (!requirementId || !content.trim()) {
    return toolResult({ error: 'requirementId and content are required' }, true);
  }
  const projectId = resolveEntityProjectId(db, 'requirement_prd', requirementId);
  if (!projectId) {
    return toolResult({ error: `需求不存在：${requirementId}` }, true);
  }

  const editError = workOrderEditError(db, workOrderId, { projectId, requirementId });
  if (editError) return toolResult({ error: editError }, true);

  const saved = saveWorkingDraft(db, {
    ...externalDraftPrecondition(args.expectedRevision, assetsRootDir),
    projectId,
    entityType: 'requirement_prd',
    entityId: requirementId,
    content,
    note,
    updatedBy: auth.actor
  });

  if (workOrderId) {
    const reqRow = db
      .prepare('SELECT code, title FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { code?: string; title?: string } | undefined;
    recordWorkOrderOutput(db, workOrderId, {
      type: 'prd',
      id: requirementId,
      code: reqRow?.code,
      title: reqRow?.title ? `${reqRow.title} (PRD)` : 'PRD',
      updatedAt: nowIso()
    });
  }

  logAudit(db, {
    projectId,
    actor: auth.actor,
    action: 'mcp.save_prd_draft',
    entityType: 'requirement_prd',
    entityId: requirementId,
    payload: { note, score: saved.grade?.score ?? null }
  });

  const lint = lintPrdMarkdownDraft(content, {
    db,
    projectId,
    entityId: requirementId
  });

  return toolResult({
    ok: true,
    requirementId,
    hasCurrent: Boolean(saved.draft.current),
    hasPrevious: Boolean(saved.draft.previous),
    revision: saved.draft.revision,
    contentHash: saved.draft.current?.contentHash ?? null,
    prdScore: saved.grade?.score ?? null,
    lint
  });
}

/**
 * save_page_draft keeps its writes only when it succeeds: a refused save (gate, stale revision, bad
 * asset) leaves nothing behind, including a kit it seeded on the way.
 */
export function handleSavePageDraft(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  const { db } = ctx;
  if (!db.isTransaction) {
    try {
      return runTransaction(db, () => {
        const result = savePageDraft(ctx, args);
        if (result.isError) throw new RefusedSave(result);
        return result;
      });
    } catch (error) {
      if (error instanceof RefusedSave) return error.result;
      throw error;
    }
  }
  db.exec('SAVEPOINT save_page_draft');
  let result: ProductToolResult;
  try {
    result = savePageDraft(ctx, args);
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT save_page_draft');
    db.exec('RELEASE SAVEPOINT save_page_draft');
    throw error;
  }
  if (result.isError) db.exec('ROLLBACK TO SAVEPOINT save_page_draft');
  db.exec('RELEASE SAVEPOINT save_page_draft');
  return result;
}

class RefusedSave extends Error {
  constructor(readonly result: ProductToolResult) {
    super('save_page_draft refused');
  }
}

function savePageDraft(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const pageId = String(args.pageId ?? '').trim();
  const content =
    typeof args.content === 'string'
      ? args.content
      : typeof args.html === 'string'
        ? args.html
        : '';
  const note = typeof args.note === 'string' ? args.note : '';
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  if (!pageId) return toolResult({ error: 'pageId is required' }, true);
  // A v2 page is one whole index.html: a save without it would replace the page with a blank one.
  if (!content.trim() && args.entries === undefined) {
    return toolResult(
      {
        ok: false,
        code: 'CONTENT_REQUIRED',
        error: '请在 content 中提交完整的 index.html。只改资源时，先用 get_working_draft 取回当前正文，连同资源一起提交。',
      },
      true
    );
  }
  const projectId = resolveEntityProjectId(db, 'page_html', pageId);
  if (!projectId) {
    return toolResult({ error: `页面不存在：${pageId}` }, true);
  }

  const editError = workOrderEditError(db, workOrderId);
  if (editError) return toolResult({ error: editError }, true);

  if (workOrderId) {
    const scope = db
      .prepare(
        `SELECT 1 FROM work_orders w JOIN pages p ON p.id = ?
         WHERE w.id = ? AND w.project_id = p.project_id AND (w.requirement_id IS NULL OR w.requirement_id = p.requirement_id)`
      )
      .get(pageId, workOrderId);
    if (!scope) {
      return toolResult({ error: '页面不属于工单所在项目或需求' }, true);
    }
  }

  const pageRow = db
    .prepare(
      `SELECT pg.code, pg.title, pg.entry_file, e.kind AS endpoint_kind, p.prototype_mode
       FROM pages pg
       LEFT JOIN endpoints e ON e.id = pg.endpoint_id
       JOIN projects p ON p.id = pg.project_id
       WHERE pg.id = ?`
    )
    .get(pageId) as
    | { code?: string; title?: string; entry_file?: string; endpoint_kind?: string | null; prototype_mode?: PrototypeMode }
    | undefined;

  // Pure v2 (audit decision B): MCP writes only atomic pages as one index.html with <template data-view>.
  if (args.entries !== undefined) {
    return toolResult(
      {
        ok: false,
        code: 'ATOMIC_ENTRY_REQUIRED',
        error: 'v2 原子页面禁止提交 entries 多文件映射，请在单一 index.html 中使用 <template data-view> 多状态结构。',
      },
      true
    );
  }
  const existingV2Head = readHead(db, pageId);
  if (!existingV2Head && pageRow?.prototype_mode !== 'atomic') {
    return toolResult(
      {
        ok: false,
        code: 'LEGACY_PAGE_READ_ONLY',
        error: '旧版多文件原型页面只读：请先在工作台把项目切换为 v2 原子原型，再提交单文件 index.html。',
      },
      true
    );
  }
  let rawAssets: Record<string, Uint8Array>;
  try {
    rawAssets = mergedAssets(db, existingV2Head, args.assets);
  } catch (error) {
    if (error instanceof CommandError) return toolResult({ ok: false, code: error.code, error: error.message }, true);
    throw error;
  }
  const kind = pageEndpointKind(pageRow?.endpoint_kind);
  // A PC admin page can only reference the kit once the project has it, whatever endpoint it came from.
  // Rolled back with the rest of the save if the save is refused (see handleSavePageDraft).
  ensureDesktopAdminKitForPage(db, projectId, kind, auth.actor);
  const prepared = prepareAtomicPage(db, {
    projectId,
    pageId,
    html: content,
    assets: rawAssets,
    endpointKind: kind,
    visibleRequirementIds: ctx.auth.allowedRequirementIds ?? null,
  });
  if (!prepared.ok) {
    return toolResult(
      {
        ok: false,
        code: 'ATOMIC_GATE_REJECTED',
        error: prepared.report.errors[0]?.message || '原子页面门禁校验未通过，写入已拒绝',
        report: prepared.report,
        sanitizationActions: prepared.sanitizationActions,
      },
      true
    );
  }
  // Optimistic lock: once the page has a v2 head, a save must name the revision it was based on,
  // so an agent can never silently overwrite someone else's newer draft.
  const expectedRev = parseAtomicRevision(args.expectedRevision);
  if (expectedRev === null) {
    return toolResult({ ok: false, code: 'INVALID_REVISION', error: 'expectedRevision 无效：请传 get_working_draft 返回的 revision' }, true);
  }
  if (existingV2Head && expectedRev === undefined) {
    return toolResult(
      {
        ok: false,
        code: 'EXPECTED_REVISION_REQUIRED',
        error: '该页面已有草稿：请先调用 get_working_draft 读取最新稿，再把返回的 revision 作为 expectedRevision 传入。',
        currentRevision: atomicRevisionToken(existingV2Head.revision),
      },
      true
    );
  }
  const specMd = typeof args.specMd === 'string' ? args.specMd.trim() : undefined;
  // A first save has no head revision to stand on, so a spec someone else wrote meanwhile is protected by
  // its text: replacing a different, non-empty spec needs baseSpecMd naming the spec the agent started from.
  if (!existingV2Head && specMd !== undefined) {
    // Compared as stored: leading indentation is Markdown (code blocks), so a trimmed resend is a change.
    const currentSpec = (db.prepare('SELECT spec_md FROM pages WHERE id = ?').get(pageId) as { spec_md?: string | null } | undefined)?.spec_md ?? '';
    const baseSpec = typeof args.baseSpecMd === 'string' ? args.baseSpecMd : undefined;
    if (currentSpec.trim() && currentSpec !== specMd && baseSpec !== currentSpec) {
      return toolResult(
        {
          ok: false,
          status: 409,
          code: 'SPEC_CHANGED',
          error: '页面说明已被改动：请先合并下方 currentSpecMd，再把它作为 baseSpecMd 连同新的 specMd 一起提交。',
          currentSpecMd: currentSpec,
        },
        true
      );
    }
  }
  const commit = () => {
    const result = commitAtomicPage(db, prepared, {
      projectId,
      pageId,
      expectedRevision: expectedRev,
      actor: auth.actor,
      origin: 'mcp',
      originRef: workOrderId || undefined,
    });
    if (specMd === undefined) return result;
    const current = db.prepare('SELECT spec_md, change_items_json FROM pages WHERE id = ?').get(pageId) as
      { spec_md?: string | null; change_items_json?: string | null } | undefined;
    const currentSpec = current?.spec_md ?? '';
    if (currentSpec === specMd) return result;
    // The base revision was checked by the commit above; the spec write moves the head (trg_pages_spec_bumps_head),
    // so the next save on the old revision conflicts even when the package itself was unchanged.
    recordPageSpecRevision(db, { projectId, pageId, previousSpecMd: currentSpec, previousChangeItemsJson: current?.change_items_json ?? '[]', nextSpecMd: specMd, actor: auth.actor, note: 'save_page_draft' });
    db.prepare('UPDATE pages SET spec_md = ?, updated_at = ? WHERE id = ?').run(specMd, nowIso(), pageId);
    return { ...result, revision: readHead(db, pageId)?.revision ?? result.revision };
  };
  let committed: ReturnType<typeof commit>;
  try {
    committed = db.isTransaction ? commit() : runTransaction(db, commit);
  } catch (error) {
    if (error instanceof CommandError && error.statusCode === 409) {
      return toolResult({ ok: false, status: 409, code: error.code, error: error.message, currentRevision: atomicRevisionToken(readHead(db, pageId)?.revision ?? 0) }, true);
    }
    throw error;
  }
  if (workOrderId) {
    recordWorkOrderOutput(db, workOrderId, {
      type: 'page',
      id: pageId,
      code: pageRow?.code,
      title: pageRow?.title,
      updatedAt: nowIso(),
    });
  }
  logAudit(db, {
    projectId,
    actor: auth.actor,
    action: 'mcp.save_page_draft_v2',
    entityType: 'page_html',
    entityId: pageId,
    payload: { note, packageId: committed.packageId, unchanged: committed.unchanged },
  });
  return toolResult({
    ok: true,
    format: 'v2',
    pageId,
    packageId: committed.packageId,
    revision: atomicRevisionToken(committed.revision),
    atomicRevision: committed.revision,
    packageHash: committed.packageHash,
    unchanged: committed.unchanged,
    sanitizationActions: prepared.sanitizationActions,
    warnings: prepared.report.warnings,
  });
}

/**
 * Moves a page to the trash for an agent. Like a status change, it needs the owner's own words, and it
 * only takes pages nothing depends on: never confirmed, not in the live review release, not on a flow
 * board, not linked to or targeted by another page, with no downstream versions. The rest is done by
 * people in the workbench.
 */
export function handleDeletePage(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
  const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
  const ownerConfirmation = typeof args.ownerConfirmation === 'string' ? args.ownerConfirmation.trim() : '';
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  if (!pageId) return toolResult({ ok: false, error: '缺少 pageId' }, true);
  if (!ownerConfirmation) {
    return toolResult(
      { ok: false, code: 'OWNER_CONFIRMATION_REQUIRED', error: '删除页面需要负责人明确同意：先向负责人说明要删除的页面和原因，把负责人的原话放进 ownerConfirmation 再提交。' },
      true
    );
  }
  if (!reason) return toolResult({ ok: false, error: '请填写删除原因（reason）' }, true);
  const editError = workOrderEditError(ctx.db, workOrderId);
  if (editError) return toolResult({ ok: false, error: editError }, true);

  const page = ctx.db
    .prepare('SELECT id, project_id, requirement_id, code, title, deleted_at, confirmed_version FROM pages WHERE id = ?')
    .get(pageId) as
    | { id: string; project_id: string; requirement_id: string; code: string; title: string; deleted_at: string | null; confirmed_version: number | null }
    | undefined;
  if (!page || page.deleted_at) return toolResult({ ok: false, error: '页面不存在或已删除' }, true);
  if (!pageInScope(ctx.db, ctx.auth, page.id)) {
    return toolResult({ ok: false, error: '当前凭据无权删除该页面' }, true);
  }
  if (workOrderId) {
    const scope = ctx.db
      .prepare('SELECT 1 FROM work_orders WHERE id = ? AND project_id = ? AND (requirement_id IS NULL OR requirement_id = ?)')
      .get(workOrderId, page.project_id, page.requirement_id);
    if (!scope) return toolResult({ ok: false, error: '页面不属于工单所在项目或需求' }, true);
  }
  const refuse = (code: string, error: string) => toolResult({ ok: false, code, error }, true);
  const ts = nowIso();
  const batch = randomUUID();
  // Checked inside the write transaction, so a confirmation or a new reference committed by another
  // connection between the checks and the update cannot slip through.
  let refusal: ProductToolResult | null = null;
  runTransaction(ctx.db, () => {
    refusal = deletePageRefusal(ctx, page, refuse);
    if (refusal) return;
    ctx.db.prepare('UPDATE pages SET deleted_at = ?, deletion_batch = ? WHERE id = ? AND deleted_at IS NULL').run(ts, batch, page.id);
    ctx.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, page.project_id);
    logAudit(ctx.db, {
      projectId: page.project_id,
      actor: ctx.auth.actor,
      action: 'mcp.delete_page',
      entityType: 'page',
      entityId: page.id,
      payload: { code: page.code, title: page.title, requirementId: page.requirement_id, reason, ownerConfirmation, workOrderId: workOrderId || undefined, deletedAt: ts }
    });
  });
  if (refusal) return refusal;

  return toolResult({
    ok: true,
    trashed: true,
    pageId: page.id,
    code: page.code,
    title: page.title,
    deletedAt: ts
  });
}

/** Why an agent may not trash this page, read on the rows as they are inside the delete transaction. */
function deletePageRefusal(
  ctx: ProductToolContext,
  page: { id: string; project_id: string },
  refuse: (code: string, error: string) => ProductToolResult
): ProductToolResult | null {
  const db = ctx.db;
  const codes = (rows: unknown[]) => (rows as Array<{ code: string }>).map(row => row.code).join('、');
  const fresh = db.prepare('SELECT deleted_at, confirmed_version FROM pages WHERE id = ?').get(page.id) as
    | { deleted_at: string | null; confirmed_version: number | null } | undefined;
  if (!fresh || fresh.deleted_at) return toolResult({ ok: false, error: '页面不存在或已删除' }, true);
  if (Number(fresh.confirmed_version ?? 0) > 0) {
    return refuse('PAGE_CONFIRMED', '页面已定稿，Agent 不能删除；请负责人在工作台处理。');
  }
  const release = activeReviewSnapshot(db, page.project_id);
  if (release && snapshotRows(release, 'pages').some(row => row.id === page.id)) {
    return refuse('PAGE_IN_ACTIVE_RELEASE', '页面在当前评审版本中，Agent 不能删除；请负责人在工作台处理。');
  }
  const boardRefs = db.prepare(
    `SELECT DISTINCT f.title
     FROM requirement_flow_nodes n
     JOIN requirement_flows f ON f.id = n.flow_id
     JOIN requirements r ON r.id = f.requirement_id
     WHERE n.page_id = ? AND r.deleted_at IS NULL`
  ).all(page.id) as Array<{ title: string }>;
  if (boardRefs.length > 0) {
    return refuse('PAGE_REFERENCED_IN_FLOW', `页面仍挂载在流程画板中（${boardRefs.map(b => b.title).join('、')}），请先从画板移除后再删除。`);
  }
  const childRefs = db.prepare('SELECT code FROM pages WHERE source_page_id = ? AND deleted_at IS NULL').all(page.id);
  if (childRefs.length > 0) {
    return refuse('PAGE_HAS_DOWNSTREAM_VERSIONS', `页面被下游版本引用（${codes(childRefs)}），不能直接删除。`);
  }
  const linkedFrom = db.prepare(
    `SELECT DISTINCT p.code FROM pages p
     WHERE p.deleted_at IS NULL AND p.id <> ? AND p.id IN (
       SELECT source_page_id FROM page_links WHERE target_page_id = ?
       UNION SELECT page_id FROM page_flow_rules WHERE target_page_id = ?
       UNION SELECT page_id FROM page_notifications WHERE target_page_id = ?)`
  ).all(page.id, page.id, page.id, page.id);
  if (linkedFrom.length > 0) {
    return refuse('PAGE_LINKED', `其他页面仍跳转到该页面（${codes(linkedFrom)}），请先改掉这些跳转再删除。`);
  }
  // atomic_v2 navigation (data-nav="page:<key>"): the review stage matches the key against a page's code
  // with or without its -vN suffix, the server against its family key. Any live page whose current draft
  // still names one of this page's keys blocks the delete, even when a sibling version remains.
  const own = db.prepare('SELECT code, base_code, canonical_key FROM pages WHERE id = ?').get(page.id) as
    { code: string; base_code: string | null; canonical_key: string | null };
  const code = own.code.trim().toLowerCase();
  const keys = [...new Set([code, code.replace(/-v\d+$/, ''), own.base_code, own.canonical_key]
    .map(key => String(key ?? '').trim().toLowerCase()).filter(Boolean))];
  const navFrom = db.prepare(
    `SELECT DISTINCT p.code
     FROM page_nav_refs r
     JOIN page_heads h ON h.draft_package_id = r.package_id
     JOIN pages p ON p.id = h.page_id
     WHERE r.project_id = ? AND r.kind = 'page' AND p.deleted_at IS NULL AND p.id <> ?
       AND r.target_page_key IN (${keys.map(() => '?').join(', ')})`
  ).all(page.project_id, page.id, ...keys);
  if (navFrom.length > 0) {
    return refuse('PAGE_LINKED', `其他页面的原型仍跳转到该页面（${codes(navFrom)}），请先改掉这些跳转再删除。`);
  }
  const reqRefs = db.prepare(
    `SELECT DISTINCT r.code FROM requirement_page_refs ref JOIN requirements r ON r.id = ref.requirement_id
     WHERE ref.page_id = ? AND r.deleted_at IS NULL`
  ).all(page.id);
  if (reqRefs.length > 0) {
    return refuse('PAGE_REFERENCED_BY_REQUIREMENT', `页面被其他需求引用（${codes(reqRefs)}），请先解除引用再删除。`);
  }
  return null;
}
