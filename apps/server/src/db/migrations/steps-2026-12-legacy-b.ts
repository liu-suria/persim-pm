import { normalizeHex } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../connection.js';
import { normalizeHostname } from '../../utils/request-origin.js';
import { createId } from '../../utils/ids.js';
import { isPlainObject, parseJsonObject, parseJsonOr } from '../../utils/primitives.js';
import { evaluateContractAlignmentAndDiff, serializeContractSummaryPayload } from '../../modules/dev-collab/contract-service.js';
import { hasColumn, type SchemaMigrationStep } from './helpers.js';

// Pre-v2.15 formulas — only used to tell whether a legacy stored hover/soft was hand-picked.
function legacyDarken(hex: string, ratio = 0.14): string {
  const c = [1, 3, 5].map(i => Math.max(0, Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - ratio))));
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}
function legacyTint(hex: string, ratio = 0.9): string {
  const c = [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - ratio) + 255 * ratio)));
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Pre-v2.15 kits stored every token flat. Keep what the user evidently chose (hover/soft that
 * differ from the old formula, the explicit secondary text colour) and let the rest derive;
 * the old `navBg` painted the top bar, so it becomes `headerBg` too.
 */
function convertFlatTokens(raw: Record<string, unknown>): { values: Record<string, unknown>; manualKeys: string[] } {
  const values: Record<string, unknown> = { ...raw };
  const manualKeys: string[] = [];
  const primary = normalizeHex(raw.primary);
  if (primary) {
    const hover = normalizeHex(raw.primaryHover);
    if (hover && hover !== legacyDarken(primary)) manualKeys.push('primaryHover');
    const soft = normalizeHex(raw.primarySoft);
    if (soft && soft !== legacyTint(primary)) manualKeys.push('primarySoft');
  }
  if (normalizeHex(raw.textSecondary)) manualKeys.push('textSecondary');
  if (!values.headerBg && values.navBg) values.headerBg = values.navBg;
  if (normalizeHex(raw.navBg)) manualKeys.push('navBg');
  return { values, manualKeys };
}

function migrateStyleKits(db: DatabaseSync) {
  const rows = db.prepare("SELECT id, value_json FROM project_standard_overrides WHERE kind='endpoint_theme'").all();
  const update = db.prepare('UPDATE project_standard_overrides SET value_json=? WHERE id=?');
  for (const row of rows) {
    const stored = parseJsonOr<unknown>(String(row.value_json), null);
    const kit = isPlainObject(stored) ? stored : { originalValue: row.value_json };
    if (kit.tokenVersion === 2) continue;
    const raw = kit.tokens && typeof kit.tokens === 'object' ? kit.tokens as Record<string, unknown> : {};
    const { values, manualKeys } = convertFlatTokens(raw);
    update.run(JSON.stringify({ ...kit, tokens: values, manualKeys, tokenVersion: 2 }), row.id);
  }
}

const trimmed = (value: unknown) => typeof value === 'string' ? value.trim() : '';

// Compare ordinary OpenAPI YAML link declarations only when their URL is unambiguous.
// A spec using aliases, flow collections or multiple documents keeps its own contract.
function yamlDocLink(source: string): { url: string; description: string } | null {
  const lines = source.trim().replace(/^---[ \t]*\r?\n/, '').split(/\r?\n/);
  if (lines.some(line => /^(?:---|\.\.\.)(?:\s|$)|^<<:/.test(line))) return null;
  const start = lines.findIndex(line => /^externalDocs:[ \t]*(?:#.*)?$/.test(line));
  if (start < 0 || lines.filter(line => /^externalDocs:/.test(line)).length !== 1) return null;
  const fields = new Map<string, string>();
  let indent: number | undefined;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) break;
    const match = /^( +)(url|description):[ \t]+(.+?)\s*$/.exec(line);
    if (!match || (indent !== undefined && match[1]!.length !== indent) || fields.has(match[2]!)) return null;
    indent = match[1]!.length;
    const scalar = match[3]!;
    let value: unknown;
    if (scalar.startsWith('"')) value = parseJsonOr<unknown>(scalar, null);
    else if (/^'(?:[^']|'')*'$/.test(scalar)) value = scalar.slice(1, -1).replace(/''/g, "'");
    else if (!/^[&*!|>[{]|\s#/.test(scalar)) value = scalar;
    if (typeof value !== 'string') return null;
    fields.set(match[2]!, value.trim());
  }
  const url = fields.get('url');
  return url ? { url, description: fields.get('description') ?? '' } : null;
}

function migrateApiDocs(db: DatabaseSync) {
  const docs = db.prepare('SELECT project_id, doc_key, label, value_json, updated_at FROM project_api_docs ORDER BY project_id, updated_at, id').all() as Array<{
    project_id: string; doc_key: string; label: string; value_json: string; updated_at: string;
  }>;
  const existing = db.prepare('SELECT title, format, spec_text FROM api_contracts WHERE project_id=?');
  const insert = db.prepare(`INSERT INTO api_contracts
    (id,project_id,title,version,format,status,spec_text,endpoint_count,paths_summary_json,created_at,updated_at)
    VALUES (?,?,?,'1.0.0','json','published',?,0,?,?,?)`);
  let currentProject: string | undefined;
  const titles = new Set<string>();
  const keys = new Set<string>();
  const identity = (value: string, url: string, note: string) => JSON.stringify([value.trim().toLowerCase(), url, note]);
  for (const doc of docs) {
    const projectId = doc.project_id;
    if (projectId !== currentProject) {
      currentProject = projectId;
      titles.clear();
      keys.clear();
      for (const contract of existing.all(projectId)) {
        const spec = parseJsonObject(contract.spec_text);
        const yamlLink = contract.format === 'yaml' && !Object.keys(spec).length ? yamlDocLink(String(contract.spec_text)) : null;
        if (!Object.keys(spec).length && !yamlLink) continue;
        const externalDocs = yamlLink ?? (isPlainObject(spec.externalDocs) ? spec.externalDocs : {});
        const info = isPlainObject(spec.info) ? spec.info : {};
        const url = trimmed(externalDocs.url);
        const key = spec['x-legacy-doc-key'];
        const title = String(contract.title);
        for (const note of ['', trimmed(info.description), trimmed(externalDocs.description)]) {
          titles.add(identity(title, url, note));
          if (typeof key === 'string') keys.add(identity(key, url, note));
        }
      }
    }
    const value = parseJsonObject(doc.value_json);
    const title = trimmed(value.type) || trimmed(doc.label) || trimmed(doc.doc_key);
    const url = trimmed(value.url);
    const note = typeof value.note === 'string' ? value.note.trim() : trimmed(value.description);
    const key = doc.doc_key;
    if (titles.has(identity(title, url, note)) || keys.has(identity(key, url, note))) continue;
    const spec = JSON.stringify({
      openapi: '3.0.3',
      info: { title, version: '1.0.0', description: note || (url ? `从旧版接口文档导入：${url}` : '从旧版接口文档导入') },
      ...(url ? { externalDocs: { description: note || title, url } } : {}),
      'x-legacy-doc-key': key,
      paths: {},
    }, null, 2);
    const { alignment, diff } = evaluateContractAlignmentAndDiff(db, projectId, spec, 'json', []);
    insert.run(createId('ctr'), projectId, title, spec, serializeContractSummaryPayload([], alignment, diff), doc.updated_at, doc.updated_at);
    for (const description of ['', note]) {
      titles.add(identity(title, url, description));
      keys.add(identity(key, url, description));
    }
  }
}

export const STEPS_2026_12_LEGACY_B: SchemaMigrationStep[] = [
  {
    // These feature columns shipped after the minimum supported ledger without a migration receipt.
    version: '2026_12_legacy_b_operational_columns',
    apply: db => runTransaction(db, () => {
      function addColumnIfMissing(table: string, column: string, definition: string) {
        if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
      addColumnIfMissing('async_jobs', 'payload_hash', "TEXT NOT NULL DEFAULT ''");
      addColumnIfMissing('projects', 'normalized_hostname', 'TEXT');
      addColumnIfMissing('project_members', 'session_version', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing('method_replay_runs', 'temperature', 'REAL');
      addColumnIfMissing('knowledge_rules', 'task_stage', 'TEXT');
      addColumnIfMissing('work_orders', 'task_stage', 'TEXT');
      addColumnIfMissing('ui_libraries', 'shell_contract_json', 'TEXT');
      addColumnIfMissing('ui_library_versions', 'shell_contract_json', 'TEXT');
      addColumnIfMissing('outbound_webhook_deliveries', 'lease_token', 'TEXT');
      addColumnIfMissing('project_release_logs', 'visibility_scope', "TEXT NOT NULL DEFAULT 'project_all'");
      addColumnIfMissing('project_release_logs', 'snapshot_id', 'TEXT');
      addColumnIfMissing('project_release_logs', 'version_id', 'TEXT');
      // Older writers changed public_domain without updating its derived index key.
      // Clear stale keys first so a legitimate transfer between two rows is order-independent.
      const changed = db.prepare('SELECT id,public_domain,normalized_hostname FROM projects').all()
        .map(row => ({ id: row.id, previous: row.normalized_hostname, host: normalizeHostname(trimmed(row.public_domain)) }))
        .filter(row => row.previous !== row.host);
      const setHost = db.prepare('UPDATE projects SET normalized_hostname=? WHERE id=?');
      for (const row of changed) setHost.run(null, row.id);
      for (const row of changed) setHost.run(row.host, row.id);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_normalized_hostname_active ON projects(normalized_hostname)
        WHERE deleted_at IS NULL AND normalized_hostname IS NOT NULL AND normalized_hostname != ''`);
    }),
  },
  {
    version: '2026_12_legacy_b_endpoint_tokens_v2',
    apply: db => runTransaction(db, () => migrateStyleKits(db)),
  },
  {
    version: '2026_12_legacy_b_api_contracts',
    apply: db => runTransaction(db, () => {
      migrateApiDocs(db);
      for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
        db.exec(`DROP TRIGGER IF EXISTS review_revision_project_api_docs_${event}`);
      }
    }),
  },
  {
    version: '2026_12_legacy_b_atomic_projects',
    apply: db => runTransaction(db, () => {
      const mode = db.prepare("SELECT dflt_value FROM pragma_table_info('projects') WHERE name='prototype_mode'").get();
      if (mode?.dflt_value === "'atomic'") {
        db.exec("UPDATE projects SET prototype_mode='atomic' WHERE prototype_mode IS NOT 'atomic'");
      } else {
        db.exec(`ALTER TABLE projects DROP COLUMN prototype_mode;
          ALTER TABLE projects ADD COLUMN prototype_mode TEXT NOT NULL DEFAULT 'atomic' CHECK (prototype_mode IN ('legacy','shadow','atomic'))`);
      }
    }),
  },
];
