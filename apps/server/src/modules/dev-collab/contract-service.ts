import type { DatabaseSync } from 'node:sqlite';
import { CONTRACT_EDITORS } from '../auth/workbench-roles.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { errorText } from '@persim/shared';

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
        error: `Invalid JSON OpenAPI spec: ${errorText(err, 'parse error')}`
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

export function managementContract(row: ContractRow, role?: string) {
  const contract = mapContractRow(row);
  if (role === undefined || CONTRACT_EDITORS.some(editor => editor === role)) contract.specText = row.spec_text;
  return contract;
}
