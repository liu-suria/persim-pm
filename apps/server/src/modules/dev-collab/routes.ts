import { issuePriority } from './issue-priority.js';
import { runTransaction } from '../../db/connection.js';
import { ensureDevIssueCategory } from '../project-config/dictionaries.js';
import type { ContractResponse, ContractsListResponse, DevIssueResponse, DevIssueToWorkOrderResponse, DevIssuesListResponse, OkIdResponse } from '@persim/shared';
import { isValidDevIssueStatus } from '../project-config/dictionaries.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { CONTRACT_EDITORS } from '../isolation/route-policy.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { createNotification } from '../notifications/delivery.js';
import { mapWorkOrderRow, type WorkOrderRow } from '../work-orders/work-order-pipeline.js';
import { workbenchActor } from '../../utils/actor.js';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);
export const VALID_CONTRACT_STATUSES = ['draft', 'published', 'deprecated'] as const;
export const VALID_ISSUE_STATUSES = ['open', 'triaged', 'in_progress', 'resolved', 'closed'] as const;

export interface PathSummaryItem {
  method: string;
  path: string;
  summary?: string;
}

export interface ContractAlignmentResult {
  status: 'aligned' | 'warning' | 'mismatch';
  checkedCount: number;
  matchedFields: string[];
  missingFields: Array<{ key: string; label: string }>;
  conflicts: Array<{ key: string; label: string; expectedType: string; actualType: string }>;
}

export interface ContractDiffResult {
  added: PathSummaryItem[];
  removed: PathSummaryItem[];
  breaking: Array<{ kind: 'endpoint_removed' | 'type_conflict'; message: string }>;
}

export interface ContractAckItem {
  specHash?: string;
  track: string;
  actor: string;
  version: string;
  note?: string;
  createdAt: string;
}

export interface ContractRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  title: string;
  version: string;
  format: 'json' | 'yaml';
  status: 'draft' | 'published' | 'deprecated';
  spec_text: string;
  endpoint_count: number;
  paths_summary_json: string;
  created_at: string;
  updated_at: string;
}

export interface DevIssueRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  contract_id: string | null;
  page_id: string | null;
  work_order_id: string | null;
  from_track: string;
  to_track: string;
  category: string;
  title: string;
  description: string;
  reply: string;
  status: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
  created_at: string;
  updated_at: string;
}

export function parseOpenApiSpec(
  specText: string,
  format: 'json' | 'yaml'
): { ok: true; endpointCount: number; pathsSummary: PathSummaryItem[] } | { ok: false; error: string } {
  const trimmed = specText.trim();
  if (!trimmed) {
    return { ok: false, error: 'specText is required' };
  }

  if (format === 'json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON OpenAPI spec: ${err instanceof Error ? err.message : 'parse error'}`
      };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'OpenAPI JSON must be an object' };
    }
    const obj = parsed as Record<string, unknown>;
    if (!obj.openapi && !obj.swagger && !obj.paths) {
      return { ok: false, error: 'OpenAPI JSON must contain "openapi", "swagger", or "paths"' };
    }

    const pathsSummary: PathSummaryItem[] = [];
    if (obj.paths && typeof obj.paths === 'object' && !Array.isArray(obj.paths)) {
      for (const [pathKey, methodsObj] of Object.entries(obj.paths as Record<string, unknown>)) {
        if (!methodsObj || typeof methodsObj !== 'object' || Array.isArray(methodsObj)) continue;
        for (const [methodKey, opObj] of Object.entries(methodsObj as Record<string, unknown>)) {
          const lower = methodKey.toLowerCase();
          if (!HTTP_METHODS.has(lower)) continue;
          const summary =
            opObj && typeof opObj === 'object' && typeof (opObj as Record<string, unknown>).summary === 'string'
              ? String((opObj as Record<string, unknown>).summary)
              : undefined;
          pathsSummary.push({
            method: lower.toUpperCase(),
            path: pathKey,
            ...(summary ? { summary } : {})
          });
        }
      }
    }

    return { ok: true, endpointCount: pathsSummary.length, pathsSummary };
  }

  // Lightweight YAML OpenAPI validation & extraction
  const hasHeader = /^\s*(openapi|swagger|paths)\s*:/m.test(trimmed);
  if (!hasHeader) {
    return { ok: false, error: 'Invalid YAML OpenAPI spec: missing openapi, swagger, or paths key' };
  }

  const lines = trimmed.split(/\r?\n/);
  const pathsSummary: PathSummaryItem[] = [];
  let inPaths = false;
  let pathsIndent = -1;
  let currentPath: string | null = null;
  let currentPathIndent = -1;
  let currentItem: PathSummaryItem | null = null;
  let currentMethodIndent = -1;

  for (const rawLine of lines) {
    const commentStripped = rawLine.replace(/\s+#.*$/, '');
    if (!commentStripped.trim()) continue;
    const indent = commentStripped.length - commentStripped.trimStart().length;
    const content = commentStripped.trim();

    if (!inPaths) {
      if (/^paths\s*:/.test(content)) {
        inPaths = true;
        pathsIndent = indent;
      }
      continue;
    }

    // Left the paths block
    if (indent <= pathsIndent && !content.startsWith('-')) {
      inPaths = false;
      currentPath = null;
      currentItem = null;
      continue;
    }

    // Path key like `/api/orders:` or `"/api/orders":`
    const pathMatch = content.match(/^["']?(\/[^"':\s]*)["']?\s*:/);
    if (pathMatch && (currentPathIndent === -1 || indent <= currentPathIndent)) {
      currentPath = pathMatch[1];
      currentPathIndent = indent;
      currentItem = null;
      currentMethodIndent = -1;
      continue;
    }

    // Method key under currentPath
    if (currentPath && indent > currentPathIndent) {
      const methodMatch = content.match(/^([a-zA-Z]+)\s*:/);
      if (methodMatch && HTTP_METHODS.has(methodMatch[1].toLowerCase()) && (currentMethodIndent === -1 || indent <= currentMethodIndent)) {
        currentItem = {
          method: methodMatch[1].toUpperCase(),
          path: currentPath
        };
        currentMethodIndent = indent;
        pathsSummary.push(currentItem);
        continue;
      }

      if (currentItem && indent > currentMethodIndent) {
        const sumMatch = content.match(/^summary\s*:\s*["']?(.+?)["']?$/);
        if (sumMatch && sumMatch[1]) {
          currentItem.summary = sumMatch[1].trim();
        }
      }
    }
  }

  return { ok: true, endpointCount: pathsSummary.length, pathsSummary };
}

export function mapContractRow(row: ContractRow) {
  let pathsSummary: PathSummaryItem[] = [];
  let alignment: ContractAlignmentResult | undefined;
  let diff: ContractDiffResult | undefined;
  let acks: ContractAckItem[] = [];
  try {
    const parsed = JSON.parse(row.paths_summary_json);
    if (Array.isArray(parsed)) {
      pathsSummary = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as {
        operations?: PathSummaryItem[];
        alignment?: ContractAlignmentResult;
        diff?: ContractDiffResult;
        acks?: ContractAckItem[];
      };
      if (Array.isArray(obj.operations)) pathsSummary = obj.operations;
      if (obj.alignment) alignment = obj.alignment;
      if (obj.diff) diff = obj.diff;
      if (Array.isArray(obj.acks)) acks = obj.acks;
    }
  } catch {
    pathsSummary = [];
  }
  const specHash = sha256(row.spec_text);
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    title: row.title,
    version: row.version,
    format: row.format,
    status: row.status,
    specHash,
    specText: row.status === 'draft' ? '' : row.spec_text,
    endpointCount: Number(row.endpoint_count ?? pathsSummary.length),
    pathsSummary,
    alignment: alignment ?? {
      status: 'aligned' as const,
      checkedCount: 0,
      matchedFields: [],
      missingFields: [],
      conflicts: []
    },
    diff: diff ?? { added: [], removed: [], breaking: [] },
    acks: acks.filter(ack => ack?.specHash === specHash),
    staleAcks: acks.filter(ack => ack && ack.specHash !== specHash),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normFieldKey(k: string): string {
  return String(k || '')
    .toLowerCase()
    .replace(/[_-]/g, '');
}

function extractSpecFields(specText: string, format: 'json' | 'yaml'): Map<string, string> {
  const fields = new Map<string, string>();
  if (format === 'json') {
    try {
      const root = JSON.parse(specText);
      const visit = (node: unknown, depth = 0) => {
        if (!node || typeof node !== 'object' || depth > 12) return;
        if (Array.isArray(node)) {
          for (const item of node) visit(item, depth + 1);
          return;
        }
        const obj = node as Record<string, unknown>;
        if (obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)) {
          for (const [propName, propVal] of Object.entries(obj.properties as Record<string, unknown>)) {
            const pObj = propVal && typeof propVal === 'object' ? (propVal as Record<string, unknown>) : {};
            const pType = typeof pObj.type === 'string' ? pObj.type.toLowerCase() : 'any';
            fields.set(normFieldKey(propName), pType);
            visit(propVal, depth + 1);
          }
        }
        if (Array.isArray(obj.parameters)) {
          for (const param of obj.parameters) {
            if (param && typeof param === 'object') {
              const p = param as Record<string, unknown>;
              if (typeof p.name === 'string') {
                const schemaObj = p.schema && typeof p.schema === 'object' ? (p.schema as Record<string, unknown>) : {};
                const pType =
                  typeof schemaObj.type === 'string'
                    ? schemaObj.type.toLowerCase()
                    : typeof p.type === 'string'
                      ? p.type.toLowerCase()
                      : 'any';
                fields.set(normFieldKey(p.name), pType);
              }
            }
          }
        }
        for (const val of Object.values(obj)) {
          visit(val, depth + 1);
        }
      };
      visit(root);
    } catch {
      // ignore
    }
  } else {
    // Lightweight YAML property & parameter scanner
    const propRegex = /^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = propRegex.exec(specText)) !== null) {
      if (m[1]) fields.set(normFieldKey(m[1]), 'any');
    }
  }
  return fields;
}

export function evaluateContractAlignmentAndDiff(
  db: DatabaseSync,
  projectId: string,
  specText: string,
  format: 'json' | 'yaml',
  nextOperations: PathSummaryItem[],
  previousOperations?: PathSummaryItem[]
): { alignment: ContractAlignmentResult; diff: ContractDiffResult } {
  const constraintRows = db
    .prepare(
      `SELECT key, label, value_json
       FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'field_constraint'`
    )
    .all(projectId) as Array<{ key: string; label: string; value_json: string }>;

  const specFields = extractSpecFields(specText, format);
  const specLower = specText.toLowerCase();

  const matchedFields: string[] = [];
  const missingFields: Array<{ key: string; label: string }> = [];
  const conflicts: Array<{ key: string; label: string; expectedType: string; actualType: string }> = [];

  for (const row of constraintRows) {
    let valObj: Record<string, unknown> = {};
    try {
      const p = JSON.parse(row.value_json);
      if (p && typeof p === 'object' && !Array.isArray(p)) valObj = p as Record<string, unknown>;
    } catch {
      // ignore
    }
    const fieldName = String(valObj.field ?? valObj.key ?? row.key ?? '').trim();
    if (!fieldName) continue;
    const norm = normFieldKey(fieldName);
    const expectedType = String(valObj.type ?? '').trim().toLowerCase();

    const actualType = specFields.get(norm);
    const mentionedInRaw = actualType !== undefined || specLower.includes(fieldName.toLowerCase());

    if (mentionedInRaw) {
      matchedFields.push(fieldName);
      if (
        expectedType &&
        actualType &&
        actualType !== 'any' &&
        expectedType !== actualType &&
        !(expectedType === 'number' && actualType === 'integer') &&
        !(expectedType === 'integer' && actualType === 'number')
      ) {
        conflicts.push({
          key: fieldName,
          label: row.label || fieldName,
          expectedType,
          actualType
        });
      }
    } else {
      missingFields.push({ key: fieldName, label: row.label || fieldName });
    }
  }

  let status: 'aligned' | 'warning' | 'mismatch' = 'aligned';
  if (conflicts.length > 0) {
    status = 'mismatch';
  } else if (constraintRows.length > 0 && matchedFields.length === 0 && missingFields.length > 0) {
    status = 'warning';
  }

  const alignment: ContractAlignmentResult = {
    status,
    checkedCount: constraintRows.length,
    matchedFields,
    missingFields: missingFields.slice(0, 10),
    conflicts
  };

  const added: PathSummaryItem[] = [];
  const removed: PathSummaryItem[] = [];
  const breaking: ContractDiffResult['breaking'] = [];

  if (previousOperations && previousOperations.length > 0) {
    const prevSet = new Map(
      previousOperations.map(op => [`${op.method.toUpperCase()} ${op.path}`, op])
    );
    const nextSet = new Map(
      nextOperations.map(op => [`${op.method.toUpperCase()} ${op.path}`, op])
    );

    for (const [k, op] of nextSet.entries()) {
      if (!prevSet.has(k)) added.push(op);
    }
    for (const [k, op] of prevSet.entries()) {
      if (!nextSet.has(k)) {
        removed.push(op);
        breaking.push({
          kind: 'endpoint_removed',
          message: `移除了已发布接口 ${op.method.toUpperCase()} ${op.path}`
        });
      }
    }
  }

  for (const c of conflicts) {
    breaking.push({
      kind: 'type_conflict',
      message: `共享字段 ${c.key}（${c.label}）类型冲突：项目约束为 ${c.expectedType}，契约为 ${c.actualType}`
    });
  }

  return {
    alignment,
    diff: { added, removed, breaking }
  };
}

/** Compare the version shown by the client at the write itself. RETURNING captures only the published row. */
export function savePublishedContractAck(
  db: DatabaseSync, existing: ContractRow, expectedVersion: unknown, specHash: unknown, summary: string, ts: string
) {
  if (typeof expectedVersion !== 'string' || !expectedVersion.trim()) {
    return { ok: false as const, statusCode: 400, error: 'expectedVersion is required' };
  }
  if (typeof specHash !== 'string' || !specHash) return { ok: false as const, statusCode: 400, error: 'specHash is required' };
  if (existing.status !== 'published' || existing.version !== expectedVersion || sha256(existing.spec_text) !== specHash) {
    return { ok: false as const, statusCode: 409, error: 'Contract changed or is not published. Refresh before acknowledging.' };
  }
  const row = db.prepare(`UPDATE api_contracts SET paths_summary_json=?, updated_at=?
    WHERE id=? AND project_id=? AND requirement_id IS ? AND status='published' AND version=?
      AND spec_text=? AND paths_summary_json=? RETURNING *`)
    .get(summary, ts, existing.id, existing.project_id, existing.requirement_id, expectedVersion,
      existing.spec_text, existing.paths_summary_json) as unknown as ContractRow | undefined;
  if (!row) return { ok: false as const, statusCode: 409, error: 'Contract changed or is not published. Refresh before acknowledging.' };
  return { ok: true as const, contract: mapContractRow(row) };
}

export function serializeContractSummaryPayload(
  operations: PathSummaryItem[],
  alignment?: ContractAlignmentResult,
  diff?: ContractDiffResult,
  acks?: ContractAckItem[]
): string {
  return JSON.stringify({
    operations,
    ...(alignment ? { alignment } : {}),
    ...(diff ? { diff } : {}),
    ...(acks && acks.length > 0 ? { acks } : {})
  });
}

export function mapDevIssueRow(row: DevIssueRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    contractId: row.contract_id,
    pageId: row.page_id,
    workOrderId: row.work_order_id,
    fromTrack: row.from_track,
    toTrack: row.to_track,
    category: row.category,
    title: row.title,
    description: row.description,
    reply: row.reply,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function managementContract(row: ContractRow, role?: string) {
  const contract = mapContractRow(row);
  if (role === undefined || CONTRACT_EDITORS.some(editor => editor === role)) contract.specText = row.spec_text;
  return contract;
}

export async function registerDevCollabRoutes(app: FastifyInstance): Promise<void> {
  // Contracts
  app.get<{
    Params: { id: string };
    Querystring: { status?: string; requirementId?: string };
  }>('/api/projects/:id/contracts', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }
    if (request.query.requirementId) {
      clauses.push('requirement_id = ?');
      params.push(request.query.requirementId);
    }

    const rows = app.db
      .prepare(`SELECT * FROM api_contracts WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
      .all(...params) as unknown as ContractRow[];

    return { contracts: rows.map(row => managementContract(row, request.workbenchRole)) } satisfies ContractsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string | null;
      title?: string;
      format?: 'json' | 'yaml';
      specText?: string;
      version?: string;
      status?: 'draft' | 'published' | 'deprecated';
    };
  }>('/api/projects/:id/contracts', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    const specText = String(body.specText ?? '');
    if (!title) {
      return reply.code(400).send({ error: 'Contract title is required' });
    }
    if (!specText.trim()) {
      return reply.code(400).send({ error: 'Contract specText is required' });
    }

    const format: 'json' | 'yaml' =
      body.format === 'yaml' || body.format === 'json'
        ? body.format
        : specText.trim().startsWith('{')
          ? 'json'
          : 'yaml';

    const parsed = parseOpenApiSpec(specText, format);
    if (!parsed.ok) {
      return reply.code(400).send({ error: parsed.error });
    }

    const version = String(body.version ?? '1.0.0').trim() || '1.0.0';
    const status: 'draft' | 'published' | 'deprecated' =
      body.status && VALID_CONTRACT_STATUSES.includes(body.status) ? body.status : 'published';
    const id = createId('ctr');
    const ts = nowIso();

    const prevRow = app.db
      .prepare(
        `SELECT * FROM api_contracts
         WHERE project_id = ? AND LOWER(title) = LOWER(?)
         ORDER BY updated_at DESC, id DESC LIMIT 1`
      )
      .get(project.id, title) as unknown as ContractRow | undefined;
    const prevOps = prevRow ? mapContractRow(prevRow).pathsSummary : undefined;

    const { alignment, diff } = evaluateContractAlignmentAndDiff(
      app.db,
      project.id,
      specText,
      format,
      parsed.pathsSummary,
      prevOps
    );

    const summaryPayload = serializeContractSummaryPayload(parsed.pathsSummary, alignment, diff, []);

    app.db
      .prepare(
        `INSERT INTO api_contracts (
           id, project_id, requirement_id, title, version, format, status,
           spec_text, endpoint_count, paths_summary_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        body.requirementId ?? null,
        title,
        version,
        format,
        status,
        specText,
        parsed.endpointCount,
        summaryPayload,
        ts,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request, undefined, 'dev'),
      action: 'api_contract.created',
      entityType: 'api_contract',
      entityId: id,
      payload: { title, version, format, status, endpointCount: parsed.endpointCount }
    });

    const row = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(id) as unknown as ContractRow;
    return reply.code(201).send({ contract: managementContract(row, request.workbenchRole) } satisfies ContractResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      version?: string;
      format?: 'json' | 'yaml';
      specText?: string;
      status?: 'draft' | 'published' | 'deprecated' | 'active';
    };
  }>('/api/contracts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(request.params.id) as unknown as ContractRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    if (typeof body.version === 'string' && body.version.trim()) {
      updates.push('version = ?');
      params.push(body.version.trim());
    }
    if (body.status !== undefined) {
      const normalizedStatus = body.status === 'active' ? 'published' : body.status;
      if (!VALID_CONTRACT_STATUSES.includes(normalizedStatus as 'draft' | 'published' | 'deprecated')) {
        return reply.code(400).send({ error: `Invalid contract status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(normalizedStatus);
    }

    const formatChanged = body.format === 'json' || body.format === 'yaml';
    const specChanged = typeof body.specText === 'string';
    if (formatChanged || specChanged) {
      const nextFormat: 'json' | 'yaml' = formatChanged ? body.format! : existing.format;
      const nextSpecText = specChanged ? body.specText! : existing.spec_text;
      const parsed = parseOpenApiSpec(nextSpecText, nextFormat);
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error });
      }
      const prevMapped = mapContractRow(existing);
      const { alignment, diff } = evaluateContractAlignmentAndDiff(
        app.db,
        existing.project_id,
        nextSpecText,
        nextFormat,
        parsed.pathsSummary,
        prevMapped.pathsSummary
      );
      const summaryPayload = serializeContractSummaryPayload(
        parsed.pathsSummary,
        alignment,
        diff,
        [...prevMapped.acks, ...prevMapped.staleAcks]
      );
      updates.push('format = ?', 'spec_text = ?', 'endpoint_count = ?', 'paths_summary_json = ?');
      params.push(nextFormat, nextSpecText, parsed.endpointCount, summaryPayload);
    }

    if (updates.length > 0) {
      const ts = nowIso();
      updates.push('updated_at = ?');
      params.push(ts, existing.id);
      // Preserve acknowledgments committed after this edit read the previous summary.
      const checkSummary = formatChanged || specChanged;
      if (checkSummary) params.push(existing.paths_summary_json, existing.spec_text);
      const changed = app.db.prepare(`UPDATE api_contracts SET ${updates.join(', ')} WHERE id = ?
        ${checkSummary ? 'AND paths_summary_json=? AND spec_text=?' : ''}`).run(...params);
      if (!changed.changes) return reply.code(409).send({ error: 'Contract changed. Refresh before editing.' });

      logAudit(app.db, {
        projectId: existing.project_id,
        actor: workbenchActor(request, undefined, 'dev'),
        action: 'api_contract.updated',
        entityType: 'api_contract',
        entityId: existing.id,
        payload: { title: body.title, version: body.version, status: body.status }
      });
    }

    const row = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(existing.id) as unknown as ContractRow;
    return { contract: managementContract(row, request.workbenchRole) } satisfies ContractResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { track?: string; actor?: string; note?: string; specHash?: string; expectedVersion?: string } | undefined;
  }>('/api/contracts/:id/ack', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(request.params.id) as unknown as ContractRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    const body = request.body ?? {};
    const track = String(body.track ?? 'frontend').trim() || 'frontend';
    const actor = workbenchActor(request, body.actor, '前端研发');
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const ts = nowIso();

    const mapped = mapContractRow(existing);
    const nextAcks = [
      ...mapped.staleAcks,
      ...mapped.acks.filter(a => !(a.track === track && a.version === existing.version)),
      {
        track,
        actor,
        version: existing.version,
        specHash: mapped.specHash,
        ...(note ? { note } : {}),
        createdAt: ts
      }
    ];

    const summaryPayload = serializeContractSummaryPayload(
      mapped.pathsSummary,
      mapped.alignment,
      mapped.diff,
      nextAcks
    );

    const saved = savePublishedContractAck(app.db, existing, body.expectedVersion, body.specHash, summaryPayload, ts);
    if (!saved.ok) return reply.code(saved.statusCode).send({ error: saved.error });

    logAudit(app.db, {
      projectId: existing.project_id,
      actor,
      action: 'api_contract.acked',
      entityType: 'api_contract',
      entityId: existing.id,
      payload: { track, version: existing.version, note }
    });

    return { contract: saved.contract } satisfies ContractResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/contracts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title FROM api_contracts WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string; title: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    app.db.prepare('DELETE FROM api_contracts WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      actor: workbenchActor(request, undefined, 'dev'),
      action: 'api_contract.deleted',
      entityType: 'api_contract',
      entityId: existing.id,
      payload: { title: existing.title }
    });

    return { ok: true, id: existing.id } satisfies OkIdResponse;
  });

  // Dev Issues
  app.get<{
    Params: { id: string };
    Querystring: { status?: string; requirementId?: string; contractId?: string; toTrack?: string };
  }>('/api/projects/:id/dev-issues', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }
    if (request.query.requirementId) {
      clauses.push('requirement_id = ?');
      params.push(request.query.requirementId);
    }
    if (request.query.contractId) {
      clauses.push('contract_id = ?');
      params.push(request.query.contractId);
    }
    if (request.query.toTrack) {
      clauses.push('to_track = ?');
      params.push(request.query.toTrack);
    }

    const rows = app.db
      .prepare(`SELECT * FROM dev_issues WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
      .all(...params) as unknown as DevIssueRow[];

    return { issues: rows.map(mapDevIssueRow) } satisfies DevIssuesListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string | null;
      contractId?: string | null;
      pageId?: string | null;
      fromTrack?: string;
      toTrack?: string;
      category?: string;
      title?: string;
      description?: string;
      body?: string;
    };
  }>('/api/projects/:id/dev-issues', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    if (!title) {
      return reply.code(400).send({ error: 'Issue title is required' });
    }

    const id = createId('iss');
    const ts = nowIso();
    const fromTrack = String(body.fromTrack ?? 'frontend').trim() || 'frontend';
    const toTrack = String(body.toTrack ?? 'product').trim() || 'product';
    const category = ensureDevIssueCategory(app.db, project.id, String(body.category ?? 'clarification'));
    const description = String(body.description ?? body.body ?? '').trim();

    app.db
      .prepare(
        `INSERT INTO dev_issues (
           id, project_id, requirement_id, contract_id, page_id, work_order_id,
           from_track, to_track, category, title, description, reply, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, '', 'open', ?, ?)`
      )
      .run(
        id,
        project.id,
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

    logAudit(app.db, {
      projectId: project.id,
      actor: fromTrack,
      action: 'dev_issue.created',
      entityType: 'dev_issue',
      entityId: id,
      payload: { fromTrack, toTrack, category, title }
    });

    createNotification(app.db, {
      projectId: project.id,
      type: 'dev_issue.created',
      title: `新研发协同问题：${title}`,
      body: description || `${fromTrack} → ${toTrack} (${category})`,
      targetTab: 'dev-collab',
      targetId: id
    });

    const row = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(id) as unknown as DevIssueRow;
    return reply.code(201).send({ issue: mapDevIssueRow(row) } satisfies DevIssueResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
      reply?: string;
      toTrack?: string;
      category?: string;
    };
  }>('/api/dev-issues/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title, reply FROM dev_issues WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string; title: string; reply: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Dev issue not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      const nextStatus = String(body.status).trim();
      if (!isValidDevIssueStatus(app.db, existing.project_id, nextStatus)) {
        return reply.code(400).send({ error: `Invalid dev issue status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(nextStatus.slice(0, 32));
    }
    const trimmedReply = typeof body.reply === 'string' ? body.reply.trim() : undefined;
    if (trimmedReply !== undefined) {
      updates.push('reply = ?');
      params.push(trimmedReply);
    }
    if (typeof body.toTrack === 'string' && body.toTrack.trim()) {
      updates.push('to_track = ?');
      params.push(body.toTrack.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE dev_issues SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      if (trimmedReply && trimmedReply !== existing.reply) {
        createNotification(app.db, {
          projectId: existing.project_id,
          type: 'dev_issue.replied',
          title: `研发协同问题已回复：${existing.title}`,
          body: trimmedReply,
          targetTab: 'dev-collab',
          targetId: existing.id
        });
      }
    }

    const row = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(existing.id) as unknown as DevIssueRow;
    return { issue: mapDevIssueRow(row) } satisfies DevIssueResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { title?: string; workflowType?: string } | undefined;
  }>('/api/dev-issues/:id/to-work-order', async (request, reply) => runTransaction(app.db, () => {
    const issue = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(request.params.id) as unknown as DevIssueRow | undefined;
    if (!issue) {
      return reply.code(404).send({ error: 'Dev issue not found' });
    }

    // Idempotent if already linked to an existing work order
    if (issue.work_order_id) {
      const existingWo = app.db
        .prepare(
          `SELECT wo.*,
            (SELECT COUNT(*) FROM annotations a WHERE a.work_order_id = wo.id AND a.status = 'open') AS open_annotation_count
           FROM work_orders wo WHERE wo.id = ?`
        )
        .get(issue.work_order_id) as unknown as WorkOrderRow | undefined;
      if (existingWo) {
        return reply.code(200).send({
          workOrder: mapWorkOrderRow(existingWo),
          issue: mapDevIssueRow(issue),
          created: false
        } satisfies DevIssueToWorkOrderResponse);
      }
    }

    const body = request.body ?? {};
    const woId = createId('wo');
    const ts = nowIso();
    const title = String(body.title ?? '').trim() || `[研发协同] ${issue.title}`;
    const goal = `解决 ${issue.from_track} → ${issue.to_track} 的 ${issue.category} 问题：${issue.title}`;
    const workflowType = String(body.workflowType ?? 'dev_collab').trim() || 'dev_collab';
    const briefLines = [
      `### 来源研发协同问题（${issue.id}）`,
      `- 协作路径：\`${issue.from_track}\` → \`${issue.to_track}\``,
      `- 问题分类：\`${issue.category}\``,
      issue.contract_id ? `- 关联契约：\`${issue.contract_id}\`` : '',
      issue.requirement_id ? `- 关联需求：\`${issue.requirement_id}\`` : '',
      '',
      `#### 问题描述`,
      issue.description || '（无详细描述）',
      issue.reply ? `\n#### 已有回复\n${issue.reply}` : ''
    ].filter(Boolean);

    const contractReqId = issue.contract_id
      ? ((app.db
          .prepare('SELECT requirement_id FROM api_contracts WHERE id = ? AND project_id = ?')
          .get(issue.contract_id, issue.project_id) as { requirement_id?: string | null } | undefined)?.requirement_id ?? null)
      : null;
    // Keep primary requirement_id strictly as issue.requirement_id so contract-only issues do not turn
    // an unrelated contract requirement into a PRD acceptance target; record contractReqId in linked scope.
    const linkedReqIds = [...new Set([issue.requirement_id, contractReqId].filter((id): id is string => Boolean(id)))];

    app.db
      .prepare(
        `INSERT INTO work_orders (
           id, project_id, requirement_id, page_id, linked_requirement_ids_json, title, goal, workflow_type,
           brief, description, status, priority, assignee, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 'ai', ?, ?, ?)`
      )
      .run(
        woId,
        issue.project_id,
        issue.requirement_id,
        issue.page_id,
        JSON.stringify(linkedReqIds),
        title,
        goal,
        workflowType,
        briefLines.join('\n'),
        goal,
        issuePriority(issue.category),
        issue.from_track,
        ts,
        ts
      );

    app.db
      .prepare(
        `UPDATE dev_issues
         SET work_order_id = ?, status = CASE WHEN status = 'open' THEN 'triaged' ELSE status END, updated_at = ?
         WHERE id = ?`
      )
      .run(woId, ts, issue.id);

    logAudit(app.db, {
      projectId: issue.project_id,
      actor: issue.from_track,
      action: 'dev_issue.to_work_order',
      entityType: 'work_order',
      entityId: woId,
      payload: { issueId: issue.id, title }
    });

    const woRow = app.db
      .prepare(
        `SELECT wo.*,
          (SELECT COUNT(*) FROM annotations a WHERE a.work_order_id = wo.id AND a.status = 'open') AS open_annotation_count
         FROM work_orders wo WHERE wo.id = ?`
      )
      .get(woId) as unknown as WorkOrderRow;
    const updatedIssue = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(issue.id) as unknown as DevIssueRow;

    reply.code(201);
    return {
      workOrder: mapWorkOrderRow(woRow),
      issue: mapDevIssueRow(updatedIssue),
      created: true
    } satisfies DevIssueToWorkOrderResponse;
  }));
}
