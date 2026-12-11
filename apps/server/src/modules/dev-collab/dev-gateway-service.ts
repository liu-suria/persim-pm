import { requirementInProject } from '../../utils/primitives.js';
import { runTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { pageInScope } from '../auth/content-scope.js';
import { canAccessIssue } from '../review-access/target-scope.js';
import { ensureDevIssueCategory } from '../project-config/dictionaries.js';
import { applyReviewStatusChange, memberStatusDenial } from '../requirements/status-service.js';
import { isValidDevIssueCategory, isValidDevIssueStatus } from '../project-config/dictionaries.js';
import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { isValidProjectStatus } from '../project-config/status-config.js';
import { evaluateContractAlignmentAndDiff, mapContractRow, mapDevIssueRow, parseOpenApiSpec, serializeContractSummaryPayload, savePublishedContractAck, VALID_CONTRACT_STATUSES, type ContractRow, type DevIssueRow, loadDevIssue } from './contract-service.js';
import type { AuthenticatedDevToken } from '../review-access/dev-auth.js';

export function publishProjectContract(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: {
    requirementId?: string | null;
    title?: string;
    format?: 'json' | 'yaml';
    specText?: string;
    version?: string;
    status?: 'draft' | 'published' | 'deprecated';
  }
): { ok: true; contract: ReturnType<typeof mapContractRow> } | { ok: false; statusCode: number; error: string } {
  const title = String(body.title ?? '').trim();
  const specText = String(body.specText ?? '');
  if (!title) {
    return { ok: false, statusCode: 400, error: '请填写接口契约标题' };
  }
  if (!specText.trim()) {
    return { ok: false, statusCode: 400, error: '请填写接口契约正文（specText）' };
  }

  const requirementId =
    typeof body.requirementId === 'string' && body.requirementId.trim()
      ? body.requirementId.trim()
      : null;
  if (token.canViewContracts === false || (token.allowedRequirementIds && (!requirementId || !token.allowedRequirementIds.has(requirementId)))) {
    return { ok: false, statusCode: 403, error: '该接口契约超出当前令牌的授权范围' };
  }
  if (requirementId) {
    const reqExists = requirementInProject(db, token.projectId, requirementId);
    if (!reqExists) {
      return { ok: false, statusCode: 404, error: '该项目中不存在此需求' };
    }
  }

  const format: 'json' | 'yaml' =
    body.format === 'yaml' || body.format === 'json'
      ? body.format
      : specText.trim().startsWith('{')
        ? 'json'
        : 'yaml';

  const parsed = parseOpenApiSpec(specText, format);
  if (!parsed.ok) {
    return { ok: false, statusCode: 400, error: parsed.error };
  }

  const version = String(body.version ?? '1.0.0').trim() || '1.0.0';
  const status: 'draft' | 'published' | 'deprecated' =
    body.status && VALID_CONTRACT_STATUSES.includes(body.status) ? body.status : 'published';
  const id = createId('ctr');
  const ts = nowIso();
  const prevRow = db
    .prepare(
      `SELECT * FROM api_contracts
       WHERE project_id = ? AND (title = ? OR (? IS NOT NULL AND requirement_id = ?))
         AND (? IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY updated_at DESC, id DESC LIMIT 1`
    )
    .get(token.projectId, title, requirementId, requirementId, token.allowedRequirementIds ? 1 : null, JSON.stringify([...(token.allowedRequirementIds ?? [])])) as unknown as ContractRow | undefined;
  const previousOperations = prevRow ? mapContractRow(prevRow).pathsSummary : undefined;
  const { alignment, diff } = evaluateContractAlignmentAndDiff(
    db,
    token.projectId,
    specText,
    format,
    parsed.pathsSummary,
    previousOperations
  );
  const pathsSummaryJson = serializeContractSummaryPayload(
    parsed.pathsSummary,
    alignment,
    diff,
    []
  );

  db.prepare(
    `INSERT INTO api_contracts (
       id, project_id, requirement_id, title, version, format, status,
       spec_text, endpoint_count, paths_summary_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    token.projectId,
    requirementId,
    title,
    version,
    format,
    status,
    specText,
    parsed.endpointCount,
    pathsSummaryJson,
    ts,
    ts
  );

  logAudit(db, {
    projectId: token.projectId,
    actor: `dev:${token.track}:${token.label}`,
    action: 'dev_gateway.contract_published',
    entityType: 'api_contract',
    entityId: id,
    payload: {
      title,
      version,
      format,
      status,
      endpointCount: parsed.endpointCount,
      alignmentStatus: alignment.status,
      breakingCount: diff.breaking.length
    }
  });

  const row = db.prepare('SELECT * FROM api_contracts WHERE id = ?').get(id) as unknown as ContractRow;
  return { ok: true, contract: mapContractRow(row) };
}

export function ackProjectContract(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  contractId: string,
  expectedVersion: unknown,
  specHash: unknown,
  note?: string
): { ok: true; contract: ReturnType<typeof mapContractRow> } | { ok: false; statusCode: number; error: string } {
  const existing = db
    .prepare('SELECT * FROM api_contracts WHERE id = ? AND project_id = ?')
    .get(contractId, token.projectId) as unknown as ContractRow | undefined;
  if (!existing) {
    return { ok: false, statusCode: 404, error: '该项目中不存在此接口契约' };
  }

  if (token.canViewContracts === false || (token.allowedRequirementIds && existing.requirement_id && !token.allowedRequirementIds.has(existing.requirement_id))) {
    return { ok: false, statusCode: 403, error: '该接口契约超出当前令牌的授权范围' };
  }
  const mapped = mapContractRow(existing);
  const actor = `dev:${token.track}:${token.label}`;
  const ackedAt = nowIso();
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : undefined;
  const filteredAcks = mapped.acks.filter(
    a => !(a.actor === actor && a.version === existing.version)
  );
  const nextAcks = [
    {
      track: token.track,
      actor,
      version: existing.version,
      specHash: mapped.specHash,
      createdAt: ackedAt,
      ...(cleanNote ? { note: cleanNote } : {})
    },
    ...filteredAcks
  ].slice(0, 50);

  const payloadJson = serializeContractSummaryPayload(
    mapped.pathsSummary,
    mapped.alignment,
    mapped.diff,
    [...nextAcks, ...mapped.staleAcks]
  );
  const saved = savePublishedContractAck(db, existing, expectedVersion, specHash, payloadJson, ackedAt);
  if (!saved.ok) return saved;

  logAudit(db, {
    projectId: token.projectId,
    actor,
    action: 'dev_gateway.contract_acked',
    entityType: 'api_contract',
    entityId: existing.id,
    payload: { version: existing.version, note: cleanNote }
  });

  return saved;
}

export function listProjectDevIssues(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  filters: { status?: string; requirementId?: string; contractId?: string; toTrack?: string }
) {
  const clauses = ['project_id = ?'];
  if (token.canViewDevIssues === false) return [];
  const params: string[] = [token.projectId];
  if (filters.status) {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters.requirementId) {
    clauses.push('requirement_id = ?');
    params.push(filters.requirementId);
  }
  if (filters.contractId) {
    clauses.push('contract_id = ?');
    params.push(filters.contractId);
  }
  if (filters.toTrack) {
    clauses.push('to_track = ?');
    params.push(filters.toTrack);
  }

  const limitSql = token.allowedRequirementIds ? '' : ' LIMIT 1000';
  const rows = db
    .prepare(`SELECT * FROM dev_issues WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC${limitSql}`)
    .all(...params) as unknown as DevIssueRow[];
  return rows
    .filter(issue => canAccessIssue(db, token.projectId,
      { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null }, issue))
    .slice(0, 1000)
    .map(mapDevIssueRow);
}

export function createProjectDevIssue(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: {
    requirementId?: string | null;
    contractId?: string | null;
    pageId?: string | null;
    toTrack?: string;
    category?: string;
    title?: string;
    description?: string;
  }
): { ok: true; issue: ReturnType<typeof mapDevIssueRow>; notificationCreated: boolean } | { ok: false; statusCode: number; error: string } {
  const title = String(body.title ?? '').trim();
  if (!title) {
    return { ok: false, statusCode: 400, error: '请填写问题标题' };
  }

  if (token.canViewDevIssues === false || !canAccessIssue(db, token.projectId,
    { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null },
    { requirement_id: body.requirementId ?? null, page_id: body.pageId ?? null, contract_id: body.contractId ?? null, work_order_id: null })) {
    return { ok: false, statusCode: 403, error: '该研发问题超出当前令牌的授权范围' };
  }
  return runTransaction(db, () => {
    const id = createId('iss');
    const ts = nowIso();
    const fromTrack = token.track;
    const toTrack = String(body.toTrack ?? 'product').trim() || 'product';
    const category = ensureDevIssueCategory(db, token.projectId, String(body.category ?? 'clarification'));
    const description = String(body.description ?? '').trim();

    db.prepare(
      `INSERT INTO dev_issues (
         id, project_id, requirement_id, contract_id, page_id, work_order_id,
         from_track, to_track, category, title, description, reply, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, '', 'open', ?, ?)`
    ).run(
      id,
      token.projectId,
      body.requirementId ?? null,
      body.contractId ?? null,
      body.pageId ?? null,
      fromTrack,
      toTrack,
      category,
      title,
      description,
      ts,
      ts
    );

    logAudit(db, {
      projectId: token.projectId,
      actor: `dev:${token.track}:${token.label}`,
      action: 'dev_gateway.issue_created',
      entityType: 'dev_issue',
      entityId: id,
      payload: { fromTrack, toTrack, category, title }
    });
    const notification = dispatchRoutedNotification(db, { projectId: token.projectId, eventKey: 'dev_issue_created',
      notificationType: 'dev_issue.created', title: '新研发协同问题：' + title,
      body: description || `${fromTrack} → ${toTrack} (${category})`, targetTab: 'dev-collab', targetId: id,
      entityType: body.requirementId ? 'requirement' : body.pageId ? 'page' : '', entityId: body.requirementId || body.pageId || null
    });

    const row = loadDevIssue(db, id)!;
    return { ok: true as const, issue: mapDevIssueRow(row), notificationCreated: Boolean(notification) };
  });
}

export function updateProjectDevIssue(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  issueId: string,
  body: {
    status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
    reply?: string;
    toTrack?: string;
    category?: string;
  }
): { ok: true; issue: ReturnType<typeof mapDevIssueRow> } | { ok: false; statusCode: number; error: string } {
  const existing = db
    .prepare('SELECT * FROM dev_issues WHERE id = ? AND project_id = ?')
    .get(issueId, token.projectId) as unknown as DevIssueRow | undefined;
  if (!existing) {
    return { ok: false, statusCode: 404, error: '研发问题不存在' };
  }

  if (token.canViewDevIssues === false || !canAccessIssue(db, token.projectId,
    { allowedRequirementIds: token.allowedRequirementIds ?? null, publishedPageIds: null }, existing)) {
    return { ok: false, statusCode: 403, error: '该研发问题超出当前令牌的授权范围' };
  }
  const updates: string[] = [];
  const params: string[] = [];

  if (body.status !== undefined) {
    const nextStatus = String(body.status).trim();
    if (!isValidDevIssueStatus(db, token.projectId, nextStatus)) {
      return { ok: false, statusCode: 400, error: `研发问题状态无效：${body.status}` };
    }
    updates.push('status = ?');
    params.push(nextStatus.slice(0, 32));
  }
  if (typeof body.reply === 'string') {
    updates.push('reply = ?');
    params.push(body.reply.trim());
  }
  if (typeof body.toTrack === 'string' && body.toTrack.trim()) {
    updates.push('to_track = ?');
    params.push(body.toTrack.trim());
  }
  if (typeof body.category === 'string' && body.category.trim()) {
    updates.push('category = ?');
    const category = body.category.trim();
    if (category !== existing.category && !isValidDevIssueCategory(db, token.projectId, category)) {
      return { ok: false, statusCode: 400, error: '请选择项目启用的问题分类' };
    }
    params.push(category);
  }

  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowIso(), existing.id);
    db.prepare(`UPDATE dev_issues SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    logAudit(db, {
      projectId: token.projectId,
      actor: `dev:${token.track}:${token.label}`,
      action: 'dev_gateway.issue_updated',
      entityType: 'dev_issue',
      entityId: existing.id,
      payload: { status: body.status, category: body.category, toTrack: body.toTrack, replyChanged: body.reply !== undefined }
    });
  }

  const row = loadDevIssue(db, existing.id)!;
  return { ok: true, issue: mapDevIssueRow(row) };
}

/**
 * Dev and QA agents may change a status only with the responsible person's explicit approval:
 * they show the person the change first and pass the person's reply verbatim as ownerConfirmation.
 * The status kernel decides, inside its transaction, whether the call changes anything.
 */
const MAX_OWNER_CONFIRMATION = 4000;

function confirmationText(ownerConfirmation: unknown): string | { error: string } {
  const text = typeof ownerConfirmation === 'string' ? ownerConfirmation.trim() : '';
  return text.length > MAX_OWNER_CONFIRMATION
    ? { error: `ownerConfirmation 过长（上限 ${MAX_OWNER_CONFIRMATION} 字），请完整转录负责人答复的关键部分后重试` }
    : text;
}

/** Runs a dev-gateway status change; refusals from the kernel come back as an error result. */
function devStatusChange(db: DatabaseSync, input: Parameters<typeof applyReviewStatusChange>[1]) {
  try {
    return { ok: true as const, result: applyReviewStatusChange(db, input) };
  } catch (error) {
    if (error instanceof CommandError) return { ok: false as const, statusCode: error.statusCode, error: error.message };
    throw error;
  }
}

export function updateEntityDevStatus(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: { kind?: string; id?: string; status?: string; ownerConfirmation?: string }
): { ok: true; kind: string; id: string; code: string; reviewStatus: string } | { ok: false; statusCode: number; error: string } {
  const kind = body.kind === 'page' ? 'page' : body.kind === 'requirement' ? 'requirement' : '';
  const targetQuery = String(body.id ?? '').trim();
  const status = String(body.status ?? '').trim();

  if (!kind) {
    return { ok: false, statusCode: 400, error: 'kind 只能是 "requirement" 或 "page"' };
  }
  if (!targetQuery) {
    return { ok: false, statusCode: 400, error: '请提供 id（ID 或编码）' };
  }
  if (!isValidProjectStatus(db, token.projectId, kind, status)) {
    return { ok: false, statusCode: 400, error: `研发状态无效：${status}` };
  }

  const denial = memberStatusDenial(db, token.projectId, kind, status, token.memberPermissions);
  if (denial) return { ok: false, statusCode: 403, error: denial };

  const table = kind === 'requirement' ? 'requirements' : 'pages';
  const existing = db
    .prepare(
      `SELECT id, code, title, review_status FROM ${table}
       WHERE project_id = ? AND deleted_at IS NULL AND (id = ? OR LOWER(code) = LOWER(?))
       LIMIT 1`
    )
    .get(token.projectId, targetQuery, targetQuery) as
    | { id: string; code: string; title: string; review_status: string }
    | undefined;

  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: `${kind === 'requirement' ? 'Requirement' : 'Page'} not found: ${targetQuery}`
    };
  }

  if (token.allowedRequirementIds && (kind === 'page' ? !pageInScope(db, token, existing.id) : !token.allowedRequirementIds.has(existing.id))) {
    return { ok: false, statusCode: 403, error: '目标超出当前令牌的授权范围' };
  }
  const ownerConfirmation = confirmationText(body.ownerConfirmation);
  if (typeof ownerConfirmation !== 'string') return { ok: false, statusCode: 400, error: ownerConfirmation.error };
  const applied = devStatusChange(db, {
    projectId: token.projectId,
    kind,
    target: existing,
    status,
    actor: `dev:${token.track}:${token.label}`,
    actorLabel: `研发协作 (${token.label})`,
    origin: 'dev_gateway',
    ownerConfirmation
  });
  if (!applied.ok) return applied;

  return {
    ok: true,
    kind,
    id: existing.id,
    code: existing.code,
    reviewStatus: status
  };
}

export interface DevProgressReportBody {
  entityType?: string;
  entityId?: string;
  code?: string;
  status?: string;
  note?: string;
  branch?: string;
  previewUrl?: string;
  ownerConfirmation?: string;
}

export type DevProgressReportResult =
  | {
      ok: true;
      entityType: 'requirement' | 'page';
      entityId: string;
      code: string;
      title: string;
      previousStatus: string;
      status: string;
      note: string;
      updatedAt: string;
    }
  | { ok: false; statusCode: number; error: string };

export function reportEntityDevProgress(
  db: DatabaseSync,
  token: AuthenticatedDevToken,
  body: DevProgressReportBody
): DevProgressReportResult {
  const entityType =
    body.entityType === 'page'
      ? 'page'
      : body.entityType === 'requirement'
        ? 'requirement'
        : '';
  const entityIdQuery = typeof body.entityId === 'string' ? body.entityId.trim() : '';
  const codeQuery = typeof body.code === 'string' ? body.code.trim() : '';
  const status = typeof body.status === 'string' ? body.status.trim() : '';

  if (!entityType) {
    return { ok: false, statusCode: 400, error: 'entityType 只能是 "requirement" 或 "page"' };
  }
  if (!entityIdQuery && !codeQuery) {
    return { ok: false, statusCode: 400, error: '请提供 entityId 或编码' };
  }
  if (!status) {
    return { ok: false, statusCode: 400, error: '请提供 status' };
  }
  if (!isValidProjectStatus(db, token.projectId, entityType, status)) {
    return { ok: false, statusCode: 400, error: `研发状态无效：${status}` };
  }

  const denial = memberStatusDenial(db, token.projectId, entityType, status, token.memberPermissions);
  if (denial) return { ok: false, statusCode: 403, error: denial };

  const table = entityType === 'requirement' ? 'requirements' : 'pages';
  let existing:
    | { id: string; code: string; title: string; review_status: string | null }
    | undefined;

  if (entityIdQuery) {
    existing = db
      .prepare(
        `SELECT id, code, title, review_status FROM ${table}
         WHERE project_id = ? AND deleted_at IS NULL AND id = ?
         LIMIT 1`
      )
      .get(token.projectId, entityIdQuery) as
      | { id: string; code: string; title: string; review_status: string | null }
      | undefined;
  }

  if (!existing && codeQuery) {
    existing = db
      .prepare(
        `SELECT id, code, title, review_status FROM ${table}
         WHERE project_id = ? AND deleted_at IS NULL AND LOWER(TRIM(code)) = LOWER(?)
         LIMIT 1`
      )
      .get(token.projectId, codeQuery) as
      | { id: string; code: string; title: string; review_status: string | null }
      | undefined;
  }

  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: `${entityType === 'requirement' ? 'Requirement' : 'Page'} not found: ${entityIdQuery || codeQuery}`
    };
  }

  if (token.allowedRequirementIds && (entityType === 'page' ? !pageInScope(db, token, existing.id) : !token.allowedRequirementIds.has(existing.id))) {
    return { ok: false, statusCode: 403, error: '目标超出当前令牌的授权范围' };
  }
  const ownerConfirmation = confirmationText(body.ownerConfirmation);
  if (typeof ownerConfirmation !== 'string') return { ok: false, statusCode: 400, error: ownerConfirmation.error };
  const rawNote = typeof body.note === 'string' ? body.note.trim() : '';
  const branch = typeof body.branch === 'string' ? body.branch.trim() : '';
  const previewUrl = typeof body.previewUrl === 'string' ? body.previewUrl.trim() : '';
  const noteParts: string[] = [];
  if (rawNote) noteParts.push(rawNote);
  if (branch) noteParts.push(`分支：${branch}`);
  if (previewUrl) noteParts.push(`预览：${previewUrl}`);
  const combinedNote = noteParts.join(' | ');

  const previousStatus = (existing.review_status || 'ready').trim();
  const tokenName = token.label?.trim() || 'dev-mcp';
  const actor = `dev:${token.track}:${tokenName}`;

  const applied = devStatusChange(db, {
    projectId: token.projectId,
    kind: entityType,
    target: existing,
    status,
    note: combinedNote || undefined,
    actor,
    actorLabel: `研发协作 (${tokenName})`,
    origin: 'dev_gateway',
    ownerConfirmation
  });
  if (!applied.ok) return applied;
  const changeResult = applied.result;

  logAudit(db, {
    projectId: token.projectId,
    actor,
    action: 'dev_gateway.progress_reported',
    entityType,
    entityId: existing.id,
    payload: {
      kind: entityType,
      code: existing.code,
      title: existing.title,
      from: previousStatus,
      to: status,
      previousStatus,
      reviewStatus: status,
      changed: changeResult.changed,
      ...(combinedNote ? { note: combinedNote } : {}),
      ...(branch ? { branch } : {}),
      ...(previewUrl ? { previewUrl } : {})
    }
  });

  const refreshed = db
    .prepare(`SELECT updated_at FROM ${table} WHERE id = ? AND project_id = ?`)
    .get(existing.id, token.projectId) as { updated_at: string } | undefined;
  const updatedAt = refreshed?.updated_at ?? nowIso();

  return {
    ok: true,
    entityType,
    entityId: existing.id,
    code: existing.code,
    title: existing.title,
    previousStatus,
    status,
    note: combinedNote,
    updatedAt
  };
}
