import type { DatabaseSync } from 'node:sqlite';
import { MAX_FLOW_VERSION_NO } from '../../db/flow-version-numbers.js';
import { createId } from '../../utils/ids.js';
import { CommandError } from '../../utils/command.js';
import { VIEW_KEY_RE } from '@persim/shared';

type Row = Record<string, unknown>;
export interface PortableFlows {
  projectFlows?: Row[];
  requirementFlows?: Row[];
  flowNodes?: Row[];
  flowEdges?: Row[];
}

const NODE_KINDS = new Set(['page', 'entry', 'decision']);
const EDGE_TYPES = new Set(['main', 'branch', 'merge', 'loop_back']);

export function exportFlows(
  db: DatabaseSync,
  projectId: string,
  liveReqs: Set<string>,
  livePages: Set<string>,
) {
  const projectFlows = db
    .prepare(
      'SELECT id, endpoint_id, code, title, description, status, sort_order, created_at, updated_at FROM project_flows WHERE project_id=? ORDER BY sort_order, created_at, id',
    )
    .all(projectId);
  const requirementFlows = db
    .prepare(
      'SELECT id, requirement_id, project_flow_id, endpoint_id, title, description, review_status, layout_direction, sort_order, version_no, created_at, updated_at FROM requirement_flows WHERE project_id=? ORDER BY sort_order, created_at, id',
    )
    .all(projectId)
    .filter((r) => liveReqs.has(String(r.requirement_id)));
  const liveFlows = new Set(requirementFlows.map((r) => r.id));
  const nodes = db
    .prepare(
      'SELECT n.id, n.flow_id, n.page_id, n.parent_node_id, n.node_kind, n.node_label, n.node_role, n.trigger_label, n.target_flow_id, n.lane_id, n.lane_label, n.pos_x, n.pos_y, n.is_terminal, n.view_key, n.sort_order, n.created_at, n.updated_at FROM requirement_flow_nodes n JOIN requirement_flows f ON f.id=n.flow_id WHERE f.project_id=? ORDER BY n.sort_order, n.created_at, n.id',
    )
    .all(projectId)
    // Entry and decision nodes carry no page; page nodes travel only with their page.
    .filter((n) => liveFlows.has(n.flow_id) && (n.page_id === null || livePages.has(String(n.page_id))));
  const roots = new Set(nodes.filter((n) => n.parent_node_id === null).map((n) => n.id));
  const flowNodes = nodes.filter((n) => n.parent_node_id === null || roots.has(n.parent_node_id));
  const kept = new Set(flowNodes.map((n) => n.id));
  const flowEdges = db
    .prepare(
      'SELECT e.id, e.flow_id, e.source_node_id, e.target_node_id, e.edge_type, e.condition_label, e.trigger_label, e.sort_order, e.created_at, e.updated_at FROM requirement_flow_edges e JOIN requirement_flows f ON f.id=e.flow_id WHERE f.project_id=? ORDER BY e.sort_order, e.created_at, e.id',
    )
    .all(projectId)
    .filter((e) => liveFlows.has(e.flow_id) && kept.has(e.source_node_id) && kept.has(e.target_node_id));
  return { projectFlows, requirementFlows, flowNodes, flowEdges };
}

function invalid(): never {
  throw new CommandError('迁移包中的流程、页面引用或分支关系无效', 400);
}

function rows(value: unknown): Row[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) invalid();
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string') invalid();
  return value;
}

function optionalText(value: unknown): string | null {
  return value == null ? null : text(value);
}

function optionalNumber(value: unknown): number | null {
  return value == null ? null : order(value);
}

function viewKey(value: unknown): string {
  if (value == null || value === '') return '';
  const key = text(value);
  if (!VIEW_KEY_RE.test(key)) invalid();
  return key;
}

function order(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid();
  return value;
}

function mapIds(records: Row[], prefix: string) {
  const map = new Map<string, string>();
  for (const row of records) {
    const id = text(row.id);
    if (!id.trim() || map.has(id)) invalid();
    map.set(id, createId(prefix));
  }
  return map;
}

/**
 * Version numbers for the bound flows of a bundle. Numbers the bundle carries are kept (unique per
 * main flow, within MAX_FLOW_VERSION_NO); flows from older bundles without them are numbered after
 * those in requirement-code order, the rule versions were shown in before numbers were stored.
 */
function assignVersionNumbers(flows: Row[], requirements: Row[]): Map<string, number> {
  const codeOf = new Map(requirements.map((r) => [String(r.id), typeof r.code === 'string' ? r.code : '']));
  const byMainFlow = new Map<string, Row[]>();
  for (const r of flows) {
    if (r.project_flow_id == null) continue;
    const list = byMainFlow.get(text(r.project_flow_id)) ?? [];
    list.push(r);
    byMainFlow.set(text(r.project_flow_id), list);
  }
  const out = new Map<string, number>();
  for (const list of byMainFlow.values()) {
    const taken = new Set<number>();
    const unnumbered: Row[] = [];
    for (const r of list) {
      if (r.version_no == null) { unnumbered.push(r); continue; }
      const n = r.version_no;
      if (!Number.isSafeInteger(n) || Number(n) < 1 || Number(n) > MAX_FLOW_VERSION_NO || taken.has(Number(n))) invalid();
      taken.add(Number(n));
      out.set(text(r.id), Number(n));
    }
    unnumbered.sort((a, b) =>
      (codeOf.get(String(a.requirement_id)) ?? '').localeCompare(codeOf.get(String(b.requirement_id)) ?? '', 'en', { numeric: true }) ||
      String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
    let next = Math.max(0, ...taken);
    for (const r of unnumbered) {
      if (++next > MAX_FLOW_VERSION_NO) invalid();
      out.set(text(r.id), next);
    }
  }
  return out;
}

function mapped(map: Map<string, string>, key: unknown): string {
  return map.get(text(key)) ?? invalid();
}

export function importFlows(
  db: DatabaseSync,
  bundle: PortableFlows & { bundleMode?: string },
  projectId: string,
  endpoints: Map<string, string>,
  requirements: Map<string, string>,
  pages: Map<string, string>,
) {
  const projects = rows(bundle.projectFlows);
  const flows = rows(bundle.requirementFlows);
  const nodes = rows(bundle.flowNodes);
  if (bundle.bundleMode === 'template' && (projects.length || flows.length || nodes.length || rows(bundle.flowEdges).length)) invalid();
  const blueprints = mapIds(projects, 'pf');
  const boards = mapIds(flows, 'flow');
  const steps = mapIds(nodes, 'fn');
  const insertProject = db.prepare(
    'INSERT INTO project_flows(id,project_id,endpoint_id,code,title,description,status,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  );
  for (const r of projects) {
    insertProject.run(
      mapped(blueprints, r.id),
      projectId,
      r.endpoint_id == null ? null : mapped(endpoints, r.endpoint_id),
      text(r.code),
      text(r.title),
      text(r.description),
      // Older bundles carry no status; an archived blueprint stays archived in the copy.
      r.status === 'archived' ? 'archived' : 'active',
      order(r.sort_order),
      text(r.created_at),
      text(r.updated_at),
    );
  }
  const insertFlow = db.prepare(
    'INSERT INTO requirement_flows(id,project_id,requirement_id,project_flow_id,endpoint_id,title,description,review_status,layout_direction,sort_order,version_no,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  const bindings = new Set<string>();
  const versions = assignVersionNumbers(flows, rows((bundle as { requirements?: unknown }).requirements ?? []));
  for (const r of flows) {
    const req = mapped(requirements, r.requirement_id);
    const bp = r.project_flow_id == null ? null : mapped(blueprints, r.project_flow_id);
    if (bp) {
      const key = JSON.stringify([req, bp]);
      if (bindings.has(key)) invalid();
      bindings.add(key);
    }
    insertFlow.run(
      mapped(boards, r.id),
      projectId,
      req,
      bp,
      r.endpoint_id == null ? null : mapped(endpoints, r.endpoint_id),
      text(r.title),
      text(r.description),
      r.review_status == null ? 'ready' : text(r.review_status) || 'ready',
      r.layout_direction === 'vertical' ? 'vertical' : 'horizontal',
      order(r.sort_order),
      // Copies keep their version numbers; bundles without them are numbered on insert.
      bp ? versions.get(text(r.id)) ?? null : null,
      text(r.created_at),
      text(r.updated_at),
    );
  }
  const roots = nodes.filter((r) => r.parent_node_id === null);
  const parents = new Map(roots.map((r) => [r.id, r.flow_id]));
  const insertNode = db.prepare(
    'INSERT INTO requirement_flow_nodes(id,flow_id,page_id,parent_node_id,node_kind,node_label,node_role,trigger_label,target_flow_id,lane_id,lane_label,pos_x,pos_y,is_terminal,view_key,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  for (const r of [...roots, ...nodes.filter((r) => r.parent_node_id !== null)]) {
    if (r.parent_node_id !== null && parents.get(r.parent_node_id) !== r.flow_id) invalid();
    const role = text(r.node_role);
    if (!['new', 'modified', 'reused'].includes(role)) invalid();
    // Bundles from before Flow Canvas 2.0 hold page nodes only.
    const kind = r.node_kind == null ? 'page' : text(r.node_kind);
    if (!NODE_KINDS.has(kind)) invalid();
    insertNode.run(
      mapped(steps, r.id),
      mapped(boards, r.flow_id),
      kind === 'page' || r.page_id != null ? mapped(pages, r.page_id) : null,
      r.parent_node_id === null ? null : mapped(steps, r.parent_node_id),
      kind,
      r.node_label == null ? '' : text(r.node_label),
      role,
      text(r.trigger_label),
      // A jump to a flow left out of the bundle (its requirement is in the trash) becomes a plain step.
      r.target_flow_id == null ? null : boards.get(text(r.target_flow_id)) ?? null,
      optionalText(r.lane_id),
      optionalText(r.lane_label),
      optionalNumber(r.pos_x),
      optionalNumber(r.pos_y),
      r.is_terminal ? 1 : 0,
      // The v2 view a step points at; bundles from before v1.3 have none.
      viewKey(r.view_key),
      order(r.sort_order),
      text(r.created_at),
      text(r.updated_at),
    );
  }
  const edges = rows(bundle.flowEdges);
  const insertEdge = db.prepare(
    'INSERT INTO requirement_flow_edges(id,flow_id,source_node_id,target_node_id,edge_type,condition_label,trigger_label,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  );
  for (const e of edges) {
    const type = e.edge_type == null ? 'main' : text(e.edge_type);
    if (!EDGE_TYPES.has(type)) invalid();
    insertEdge.run(
      createId('fe'),
      mapped(boards, e.flow_id),
      mapped(steps, e.source_node_id),
      mapped(steps, e.target_node_id),
      type,
      e.condition_label == null ? '' : text(e.condition_label),
      e.trigger_label == null ? '' : text(e.trigger_label),
      order(e.sort_order),
      text(e.created_at),
      text(e.updated_at),
    );
  }
  return {
    projectFlows: projects.length,
    requirementFlows: flows.length,
    flowNodes: nodes.length,
    flowBindings: bindings.size,
    flowBranches: nodes.length - roots.length,
    flowEdges: edges.length,
  };
}
