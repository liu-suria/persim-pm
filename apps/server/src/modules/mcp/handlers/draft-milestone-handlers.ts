import { pageInScope } from '../../auth/content-scope.js';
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
import type { EndpointKind, PrototypeMode } from '@persim/shared';
import { readHead } from '../../prototype-v2/heads.js';
import { prepareAtomicPage } from '../../prototype-v2/prepare.js';
import { commitAtomicPage } from '../../prototype-v2/commit.js';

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
  const draft = readEditableDraft(db, type, id, assetsRootDir);
  const head = type === 'page_html' ? readHead(db, id) : null;
  // A v2 page is guarded by its page head; save_page_draft takes this revision back as expectedRevision.
  return toolResult(head ? { ...draft, revision: atomicRevisionToken(head.revision), atomicRevision: head.revision } : draft);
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

export function handleSavePageDraft(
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
  const hasBundle = args.entries !== undefined || args.assets !== undefined;
  const note = typeof args.note === 'string' ? args.note : '';
  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  if (!pageId || (!content.trim() && !hasBundle)) {
    return toolResult({ error: 'pageId and content (or assets) are required' }, true);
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
  const rawAssets: Record<string, Uint8Array> = {};
  if (args.assets && typeof args.assets === 'object' && !Array.isArray(args.assets)) {
    for (const [k, v] of Object.entries(args.assets as Record<string, unknown>)) {
      if (typeof v === 'string') {
        rawAssets[k] = Buffer.from(v, v.startsWith('data:') ? 'utf8' : 'base64');
      }
    }
  }
  const kind = (pageRow?.endpoint_kind || 'mobile') as EndpointKind;
  const prepared = prepareAtomicPage(db, {
    projectId,
    pageId,
    html: content,
    assets: rawAssets,
    endpointKind: kind,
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
  const committed = commitAtomicPage(db, prepared, {
    projectId,
    pageId,
    expectedRevision: expectedRev,
    actor: auth.actor,
    origin: 'mcp',
    originRef: workOrderId || undefined,
  });
  if (typeof args.specMd === 'string') {
    db.prepare('UPDATE pages SET spec_md = ?, updated_at = ? WHERE id = ?').run(
      args.specMd.trim(),
      nowIso(),
      pageId
    );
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
