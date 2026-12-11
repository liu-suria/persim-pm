import type {
  ActorRestriction,
  AdrAffectedScope,
  AdrRejectedAlternative,
  AdrScopeConstraint,
  DomainEntityField,
  DomainStateMachine,
} from '@persim/shared';
import { isPlainObject } from '../../utils/primitives.js';
import { refuse } from '../../utils/command.js';

export const DATA_SCOPE_RANK: Record<string, number> = {
  own: 1,
  team: 2,
  project: 3,
  global: 4,
};

const KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const ADR_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PREFIX_RE = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)[+*{]/;

export function normalizeKey(raw: string, label: string, pattern = KEY_RE): string {
  const value = String(raw ?? '').trim();
  if (!pattern.test(value)) {
    refuse(`${label} 格式无效，仅允许字母开头及字母/数字/下划线/连字符`, 400, 'invalid_key');
  }
  return value;
}

export function normalizeAdrId(raw: string): string {
  return normalizeKey(raw, 'ADR ID', ADR_ID_RE);
}

export function normalizeExpectedRevision(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    refuse('缺少 expectedRevision（新建请传 0，更新请传当前 revision）', 400, 'missing_expected_revision');
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    refuse('expectedRevision 必须为非负整数', 400, 'invalid_expected_revision');
  }
  return n;
}

function validateAnchoredIdPattern(patternRaw: string): RegExp {
  const pattern = String(patternRaw ?? '').trim();
  if (!pattern || pattern.length > 120) {
    refuse('idPattern 不能为空且长度不得超过 120', 400, 'invalid_id_pattern');
  }
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) {
    refuse('idPattern 必须为锚定正则（以 ^ 开头且以 $ 结尾）', 400, 'invalid_id_pattern');
  }
  if (NESTED_QUANTIFIER_RE.test(pattern)) {
    refuse('idPattern 不允许包含嵌套量词', 400, 'invalid_id_pattern');
  }
  try {
    return new RegExp(pattern);
  } catch {
    refuse('idPattern 正则语法无效', 400, 'invalid_id_pattern');
  }
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface NormalizedEntityInput {
  name: string;
  idPrefix: string;
  idPattern: string;
  idExample: string;
  deprecatedPrefixes: string[];
  canonicalFields: DomainEntityField[];
  stateMachine: DomainStateMachine;
  endpointIds: string[];
  expectedRevision: number;
}

export function validateEntityInput(raw: unknown): NormalizedEntityInput {
  if (!isPlainObject(raw)) {
    refuse('请求体必须为 JSON 对象', 400, 'invalid_body');
  }
  const expectedRevision = normalizeExpectedRevision(raw.expectedRevision);
  const name = String(raw.name ?? '').trim().slice(0, 120);
  if (!name) refuse('实体名称 name 不能为空', 400, 'invalid_entity');

  const idPrefix = String(raw.idPrefix ?? '').trim();
  if (!PREFIX_RE.test(idPrefix)) {
    refuse('idPrefix 格式无效（例如 ORD- 或 USR_）', 400, 'invalid_entity');
  }
  const idPattern = String(raw.idPattern ?? '').trim();
  const re = validateAnchoredIdPattern(idPattern);

  const idExample = String(raw.idExample ?? '').trim().slice(0, 120);
  if (!idExample || !idExample.startsWith(idPrefix) || !re.test(idExample)) {
    refuse('idExample 必须以 idPrefix 开头且匹配 idPattern', 400, 'invalid_entity');
  }

  const rawDep = raw.deprecatedPrefixes ?? [];
  if (!Array.isArray(rawDep)) {
    refuse('deprecatedPrefixes 必须为字符串数组', 400, 'invalid_entity');
  }
  const deprecatedPrefixes: string[] = [];
  const seenDep = new Set<string>();
  for (const item of rawDep) {
    const p = String(item ?? '').trim();
    if (!p) continue;
    if (!PREFIX_RE.test(p)) {
      refuse(`废弃前缀格式无效: ${p}`, 400, 'invalid_entity');
    }
    if (p.toLowerCase() === idPrefix.toLowerCase()) {
      refuse(`废弃前缀不能与当前 idPrefix (${idPrefix}) 相同`, 400, 'prefix_conflict');
    }
    if (!seenDep.has(p.toLowerCase())) {
      seenDep.add(p.toLowerCase());
      deprecatedPrefixes.push(p);
    }
  }

  const rawFields = raw.canonicalFields ?? [];
  if (!Array.isArray(rawFields)) {
    refuse('canonicalFields 必须为数组', 400, 'invalid_entity');
  }
  const canonicalFields: DomainEntityField[] = [];
  const seenField = new Set<string>();
  for (const f of rawFields) {
    if (!isPlainObject(f)) refuse('canonicalFields 项必须为对象', 400, 'invalid_entity');
    const key = String(f.key ?? '').trim().slice(0, 64);
    const type = String(f.type ?? '').trim().slice(0, 64);
    if (!key || !type) refuse('字段必须包含 key 与 type', 400, 'invalid_entity');
    if (seenField.has(key)) refuse(`重复字段 key: ${key}`, 400, 'invalid_entity');
    seenField.add(key);
    const field: DomainEntityField = {
      key,
      type,
      required: Boolean(f.required),
    };
    if (typeof f.label === 'string' && f.label.trim()) field.label = f.label.trim().slice(0, 80);
    if (Array.isArray(f.enumValues)) {
      const vals = f.enumValues.map((v) => String(v ?? '').trim()).filter(Boolean);
      if (vals.length > 0) field.enumValues = [...new Set(vals)];
    }
    if (typeof f.note === 'string' && f.note.trim()) field.note = f.note.trim().slice(0, 240);
    canonicalFields.push(field);
  }

  const rawSm = raw.stateMachine ?? { states: [], transitions: [] };
  if (!isPlainObject(rawSm)) {
    refuse('stateMachine 必须为对象', 400, 'invalid_entity');
  }
  const rawStates = rawSm.states ?? [];
  const rawTransitions = rawSm.transitions ?? [];
  if (!Array.isArray(rawStates) || !Array.isArray(rawTransitions)) {
    refuse('stateMachine.states 与 transitions 必须为数组', 400, 'invalid_entity');
  }
  const states: string[] = [];
  const stateSet = new Set<string>();
  for (const s of rawStates) {
    const val = String(s ?? '').trim().slice(0, 64);
    if (!val) continue;
    if (stateSet.has(val)) refuse(`状态机存在重复状态: ${val}`, 400, 'invalid_entity');
    stateSet.add(val);
    states.push(val);
  }
  const transitions: DomainStateMachine['transitions'] = [];
  const edgeSet = new Set<string>();
  for (const t of rawTransitions) {
    if (!isPlainObject(t)) refuse('状态流转项必须为对象', 400, 'invalid_entity');
    const from = String(t.from ?? '').trim();
    const to = String(t.to ?? '').trim();
    if (!stateSet.has(from) || !stateSet.has(to)) {
      refuse(`状态流转 ${from} -> ${to} 引用了未声明的状态`, 400, 'invalid_entity');
    }
    const edgeKey = `${from}->${to}`;
    if (edgeSet.has(edgeKey)) continue;
    edgeSet.add(edgeKey);
    const edge: DomainStateMachine['transitions'][number] = { from, to };
    if (typeof t.label === 'string' && t.label.trim()) edge.label = t.label.trim().slice(0, 80);
    transitions.push(edge);
  }

  const rawEndpoints = raw.endpointIds ?? [];
  if (!Array.isArray(rawEndpoints)) {
    refuse('endpointIds 必须为字符串数组', 400, 'invalid_entity');
  }
  const endpointIds = [...new Set(rawEndpoints.map((e) => String(e ?? '').trim()).filter(Boolean))];

  return {
    name,
    idPrefix,
    idPattern,
    idExample,
    deprecatedPrefixes,
    canonicalFields,
    stateMachine: { states, transitions },
    endpointIds,
    expectedRevision,
  };
}

export interface NormalizedAdrInput {
  title: string;
  context: string;
  decision: string;
  rejectedAlternatives: AdrRejectedAlternative[];
  affectedScope: AdrAffectedScope;
  expectedRevision: number;
}

const VALID_OPS = new Set(['eq', 'neq', 'in', 'not_in']);

export function validateAdrInput(raw: unknown): NormalizedAdrInput {
  if (!isPlainObject(raw)) refuse('请求体必须为 JSON 对象', 400, 'invalid_body');
  const expectedRevision = normalizeExpectedRevision(raw.expectedRevision);
  const title = String(raw.title ?? '').trim().slice(0, 160);
  const context = String(raw.context ?? '').trim().slice(0, 4000);
  const decision = String(raw.decision ?? '').trim().slice(0, 4000);
  if (!title || !context || !decision) {
    refuse('ADR 必须提供 title、context 和 decision', 400, 'invalid_adr');
  }

  const rawAlts = raw.rejectedAlternatives ?? [];
  if (!Array.isArray(rawAlts)) {
    refuse('rejectedAlternatives 必须为数组', 400, 'invalid_adr');
  }
  const rejectedAlternatives: AdrRejectedAlternative[] = [];
  for (const a of rawAlts) {
    if (!isPlainObject(a)) refuse('rejectedAlternatives 项必须为对象', 400, 'invalid_adr');
    const option = String(a.option ?? '').trim().slice(0, 200);
    const reason = String(a.reason ?? '').trim().slice(0, 600);
    if (!option || !reason) refuse('被拒方案必须包含 option 和 reason', 400, 'invalid_adr');
    rejectedAlternatives.push({ option, reason });
  }

  const rawScope = raw.affectedScope ?? {};
  if (!isPlainObject(rawScope)) {
    refuse('affectedScope 必须为对象', 400, 'invalid_adr');
  }
  const affectedScope: AdrAffectedScope = {};
  if (Array.isArray(rawScope.entityKeys)) {
    affectedScope.entityKeys = [...new Set(rawScope.entityKeys.map((x) => String(x ?? '').trim()).filter(Boolean))];
  }
  if (Array.isArray(rawScope.endpointIds)) {
    affectedScope.endpointIds = [...new Set(rawScope.endpointIds.map((x) => String(x ?? '').trim()).filter(Boolean))];
  }
  if (Array.isArray(rawScope.requirementIds)) {
    affectedScope.requirementIds = [...new Set(rawScope.requirementIds.map((x) => String(x ?? '').trim()).filter(Boolean))];
  }
  if (Array.isArray(rawScope.constraints)) {
    const constraints: AdrScopeConstraint[] = [];
    for (const c of rawScope.constraints) {
      if (!isPlainObject(c)) refuse('constraints 项必须为对象', 400, 'invalid_adr');
      const field = String(c.field ?? '').trim().slice(0, 64);
      const op = String(c.op ?? '').trim();
      if (!field || !VALID_OPS.has(op)) {
        refuse('约束必须包含有效 field 与 op (eq|neq|in|not_in)', 400, 'invalid_adr');
      }
      const value = Array.isArray(c.value)
        ? c.value.map((v) => String(v ?? '').trim()).filter(Boolean)
        : String(c.value ?? '').trim();
      if ((Array.isArray(value) && value.length === 0) || (!Array.isArray(value) && !value)) {
        refuse('约束 value 不能为空', 400, 'invalid_adr');
      }
      const item: AdrScopeConstraint = {
        field,
        op: op as AdrScopeConstraint['op'],
        value,
      };
      if (typeof c.entityKey === 'string' && c.entityKey.trim()) {
        item.entityKey = c.entityKey.trim();
      }
      constraints.push(item);
    }
    if (constraints.length > 0) affectedScope.constraints = constraints;
  }

  return { title, context, decision, rejectedAlternatives, affectedScope, expectedRevision };
}

export interface NormalizedCapabilityInput {
  actorName: string;
  allowedActions: string[];
  dataScope: string;
  restrictions: ActorRestriction[];
  expectedRevision: number;
}

export function validateCapabilityInput(raw: unknown): NormalizedCapabilityInput {
  if (!isPlainObject(raw)) refuse('请求体必须为 JSON 对象', 400, 'invalid_body');
  const expectedRevision = normalizeExpectedRevision(raw.expectedRevision);
  const actorName = String(raw.actorName ?? '').trim().slice(0, 120);
  if (!actorName) refuse('actorName 不能为空', 400, 'invalid_capability');

  const rawActions = raw.allowedActions ?? [];
  if (!Array.isArray(rawActions)) {
    refuse('allowedActions 必须为字符串数组', 400, 'invalid_capability');
  }
  const allowedActions = [...new Set(rawActions.map((a) => String(a ?? '').trim().slice(0, 64)).filter(Boolean))];

  const dataScope = String(raw.dataScope ?? '').trim().slice(0, 40);
  if (!dataScope) refuse('dataScope 不能为空', 400, 'invalid_capability');

  const rawRestrictions = raw.restrictions ?? [];
  if (!Array.isArray(rawRestrictions)) {
    refuse('restrictions 必须为数组', 400, 'invalid_capability');
  }
  const restrictions: ActorRestriction[] = [];
  for (const r of rawRestrictions) {
    if (typeof r === 'string') {
      const s = r.trim().slice(0, 240);
      if (s) restrictions.push(s);
    } else if (isPlainObject(r)) {
      const kind = String(r.kind ?? '').trim();
      const value = String(r.value ?? '').trim().slice(0, 120);
      if (!['forbid_action', 'max_scope', 'note'].includes(kind) || !value) {
        refuse('结构化限制项必须包含有效 kind 与 value', 400, 'invalid_capability');
      }
      const item: { kind: 'forbid_action' | 'max_scope' | 'note'; value: string; note?: string } = {
        kind: kind as 'forbid_action' | 'max_scope' | 'note',
        value,
      };
      if (typeof r.note === 'string' && r.note.trim()) item.note = r.note.trim().slice(0, 240);
      restrictions.push(item);
    } else {
      refuse('restrictions 项格式无效', 400, 'invalid_capability');
    }
  }

  return { actorName, allowedActions, dataScope, restrictions, expectedRevision };
}
