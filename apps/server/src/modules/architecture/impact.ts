import { refuse } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ArchitectureFinding,
  ArchitectureImpactGroup,
  ArchitectureImpactHit,
  ArchitectureImpactKind,
  ArchitectureImpactResponse,
} from '@persim/shared';
import { clampInt } from '../../utils/primitives.js';
import { readProjectArtifacts } from './artifact-reader.js';
import { evaluateArchitectureCompliance } from './compliance.js';
import { listActorCapabilities, listDomainEntities, listProjectAdrs } from './registry.js';
import { escapeRegex } from './validation.js';

export interface AnalyzeImpactOptions {
  kind: ArchitectureImpactKind;
  key: string;
  endpointId?: string;
  member?: string;
  cursor?: string;
  limit?: number;
  canViewContracts?: boolean;
  confirmedOnly?: boolean;
}

const VALID_KINDS = new Set<ArchitectureImpactKind>([
  'entity',
  'adr',
  'capability',
  'endpoint',
  'kpi',
  'requirement',
  'page',
  'contract',
  'rule',
  'workOrder',
]);

function findLineLocator(text: string, re: RegExp): string | null {
  if (!text) return null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return `line:${i + 1}`;
  }
  return null;
}

function buildTokenRegex(tokens: string[]): RegExp | null {
  const cleaned = [...new Set(tokens.map((t) => t.trim()).filter(Boolean))];
  if (cleaned.length === 0) return null;
  const parts = cleaned.map((t) =>
    /[-_]$/.test(t)
      ? `(?<![A-Za-z0-9_])${escapeRegex(t)}[A-Za-z0-9_-]*`
      : `(?<![A-Za-z0-9_])${escapeRegex(t)}(?![A-Za-z0-9_])`
  );
  return new RegExp(`(?:${parts.join('|')})`, 'i');
}

export function analyzeArchitectureImpact(
  db: DatabaseSync,
  projectId: string,
  opts: AnalyzeImpactOptions
): ArchitectureImpactResponse {
  if (!VALID_KINDS.has(opts.kind)) {
    refuse(`不支持的影响分析类型: ${String(opts.kind)}`, 400, 'invalid_kind');
  }
  const key = String(opts.key ?? '').trim();
  if (!key) {
    refuse('影响分析必须提供 key', 400, 'invalid_key');
  }
  if (opts.kind === 'capability' && !opts.endpointId?.trim()) {
    refuse('分析 capability 影响时必须提供 endpointId', 400, 'missing_endpoint_id');
  }

  const confirmedOnly = Boolean(opts.confirmedOnly);
  const canViewContracts = opts.canViewContracts !== false;
  const member = opts.member?.trim() || undefined;

  const entities = listDomainEntities(db, projectId);
  const adrs = listProjectAdrs(db, projectId);
  const capabilities = listActorCapabilities(db, projectId);
  const artifacts = readProjectArtifacts(db, projectId, { canViewContracts, confirmedOnly });

  const hits: ArchitectureImpactHit[] = [];
  const seenHits = new Set<string>();
  const addHit = (hit: ArchitectureImpactHit) => {
    const k = `${hit.kind}|${hit.id}|${hit.field}|${hit.locator}|${hit.matchReason}`;
    if (seenHits.has(k)) return;
    seenHits.add(k);
    hits.push(hit);
  };

  let subjectTitle: string | undefined;
  const searchTokens: string[] = [];
  const relatedEndpointIds = new Set<string>();
  const relatedReqIds = new Set<string>();

  if (opts.kind === 'entity') {
    const entity = entities.find((e) => e.entityKey === key);
    if (!entity) refuse(`领域实体 ${key} 不存在`, 404, 'not_found');
    subjectTitle = entity.name;
    for (const ep of entity.endpointIds) relatedEndpointIds.add(ep);
    if (member) {
      searchTokens.push(member, `${entity.entityKey}.${member}`, `${entity.name}.${member}`);
    } else {
      searchTokens.push(entity.entityKey, entity.name, entity.idPrefix, ...entity.deprecatedPrefixes);
    }
    for (const adr of adrs) {
      if (adr.affectedScope.entityKeys?.includes(entity.entityKey)) {
        addHit({
          kind: 'adr',
          id: adr.id,
          title: adr.title,
          field: 'affectedScope.entityKeys',
          locator: 'structural',
          matchReason: `ADR 作用域包含实体 ${entity.entityKey}`,
        });
      }
    }
  } else if (opts.kind === 'adr') {
    const adr = adrs.find((a) => a.id === key);
    if (!adr) refuse(`ADR ${key} 不存在`, 404, 'not_found');
    subjectTitle = adr.title;
    searchTokens.push(adr.id);
    if (member) searchTokens.push(member);
    for (const ep of adr.affectedScope.endpointIds ?? []) relatedEndpointIds.add(ep);
    for (const rId of adr.affectedScope.requirementIds ?? []) relatedReqIds.add(rId);
    for (const other of adrs) {
      if (other.supersededBy === adr.id) {
        addHit({
          kind: 'adr',
          id: other.id,
          title: other.title,
          field: 'supersededBy',
          locator: 'structural',
          matchReason: `被 ${adr.id} 替代的历史决策`,
        });
      }
      if (adr.supersededBy && other.id === adr.supersededBy) {
        addHit({
          kind: 'adr',
          id: other.id,
          title: other.title,
          field: 'successor',
          locator: 'structural',
          matchReason: `替代 ${adr.id} 的后继决策`,
        });
      }
    }
  } else if (opts.kind === 'capability') {
    const epId = opts.endpointId!.trim();
    const cap = capabilities.find((c) => c.endpointId === epId && c.actorKey === key);
    if (!cap) refuse(`角色能力 ${key}@${epId} 不存在`, 404, 'not_found');
    subjectTitle = `${cap.actorName} (${cap.actorKey})`;
    relatedEndpointIds.add(epId);
    if (member) {
      searchTokens.push(`${cap.actorKey}:${member}`, member);
    } else {
      searchTokens.push(cap.actorKey, cap.actorName, ...cap.allowedActions.map((a) => `${cap.actorKey}:${a}`));
    }
  } else if (opts.kind === 'endpoint') {
    const ep = db
      .prepare('SELECT id, name FROM endpoints WHERE project_id = ? AND id = ?')
      .get(projectId, key) as { id: string; name: string } | undefined;
    if (!ep) refuse(`端 ${key} 不存在`, 404, 'not_found');
    subjectTitle = ep.name;
    relatedEndpointIds.add(ep.id);
    for (const e of entities) {
      if (e.endpointIds.includes(ep.id)) {
        addHit({
          kind: 'entity',
          id: e.entityKey,
          title: e.name,
          field: 'endpointIds',
          locator: 'structural',
          matchReason: `实体绑定端 ${ep.id}`,
        });
      }
    }
    for (const c of capabilities) {
      if (c.endpointId === ep.id) {
        addHit({
          kind: 'capability',
          id: `${c.endpointId}:${c.actorKey}`,
          title: c.actorName,
          field: 'endpointId',
          locator: 'structural',
          matchReason: `角色能力绑定端 ${ep.id}`,
        });
      }
    }
  } else if (opts.kind === 'kpi') {
    const kpi = db
      .prepare('SELECT id, name FROM project_kpis WHERE project_id = ? AND id = ?')
      .get(projectId, key) as { id: string; name: string } | undefined;
    if (!kpi) refuse(`KPI ${key} 不存在`, 404, 'not_found');
    subjectTitle = kpi.name;
    for (const req of artifacts.requirements) {
      if (req.primaryKpiId === kpi.id) {
        relatedReqIds.add(req.id);
        addHit({
          kind: 'requirement',
          id: req.id,
          code: req.code,
          title: req.title,
          field: 'primaryKpiId',
          locator: 'structural',
          matchReason: `需求主 KPI 绑定 ${kpi.name}`,
        });
      }
    }
  } else if (opts.kind === 'requirement') {
    const req = artifacts.requirements.find((r) => r.id === key);
    if (!req) refuse(`需求 ${key} 不存在`, 404, 'not_found');
    subjectTitle = `${req.code} ${req.title}`;
    relatedReqIds.add(req.id);
    for (const ep of req.endpointIds) relatedEndpointIds.add(ep);
  } else if (opts.kind === 'page') {
    const page = artifacts.pages.find((p) => p.id === key);
    if (!page) refuse(`页面 ${key} 不存在`, 404, 'not_found');
    subjectTitle = `${page.code} ${page.title}`;
    relatedReqIds.add(page.requirementId);
    if (page.endpointId) relatedEndpointIds.add(page.endpointId);
  } else if (opts.kind === 'contract') {
    const contract = artifacts.contracts.find((c) => c.id === key);
    if (!contract) refuse(`契约 ${key} 不存在`, 404, 'not_found');
    subjectTitle = contract.title;
    if (contract.requirementId) relatedReqIds.add(contract.requirementId);
  } else if (opts.kind === 'rule') {
    const rule = artifacts.rules.find((r) => r.id === key);
    if (!rule) refuse(`规则 ${key} 不存在`, 404, 'not_found');
    subjectTitle = rule.title;
    searchTokens.push(rule.title);
  } else if (opts.kind === 'workOrder') {
    const wo = artifacts.workOrders.find((w) => w.id === key);
    if (!wo) refuse(`工单 ${key} 不存在`, 404, 'not_found');
    subjectTitle = wo.title;
    if (wo.requirementId) relatedReqIds.add(wo.requirementId);
    for (const rId of wo.linkedRequirementIds) relatedReqIds.add(rId);
  }

  const tokenRe = buildTokenRegex(searchTokens);

  // Structural & content scanning across artifacts
  const scanText = (
    kind: string,
    id: string,
    fields: Array<[string, string, string]>,
    extra?: { code?: string; title?: string }
  ) => {
    if (!tokenRe) return;
    for (const [field, text, reason] of fields) {
      const loc = findLineLocator(text, tokenRe);
      if (loc) addHit({ kind, id, ...extra, field, locator: loc, matchReason: reason });
    }
  };

  for (const req of artifacts.requirements) {
    if (opts.kind === 'requirement' && req.id === key) continue;
    if (relatedReqIds.has(req.id)) {
      addHit({ kind: 'requirement', id: req.id, code: req.code, title: req.title, field: 'requirementId', locator: 'structural', matchReason: '直接关联需求' });
    } else if (req.endpointIds.some((ep) => relatedEndpointIds.has(ep))) {
      addHit({ kind: 'requirement', id: req.id, code: req.code, title: req.title, field: 'endpointIds', locator: 'structural', matchReason: '共享目标端' });
    }
    scanText('requirement', req.id, [
      ['prd', req.prdContent, 'PRD 内容命中标识'],
      ['summary', req.summary, '需求摘要命中标识'],
      ['acceptanceItems', req.acceptanceText, '验收标准命中标识'],
    ], { code: req.code, title: req.title });
  }

  for (const page of artifacts.pages) {
    if (opts.kind === 'page' && page.id === key) continue;
    if (relatedReqIds.has(page.requirementId)) {
      addHit({ kind: 'page', id: page.id, code: page.code, title: page.title, field: 'requirementId', locator: 'structural', matchReason: '归属关联需求' });
    } else if (page.endpointId && relatedEndpointIds.has(page.endpointId)) {
      addHit({ kind: 'page', id: page.id, code: page.code, title: page.title, field: 'endpointId', locator: 'structural', matchReason: '共享目标端' });
    }
    for (const ref of artifacts.pageRefs) {
      if (ref.pageId === page.id && relatedReqIds.has(ref.requirementId)) {
        addHit({ kind: 'page', id: page.id, code: page.code, title: page.title, field: 'requirementPageRefs', locator: 'structural', matchReason: `作为 ${ref.role} 页面被需求引用` });
      }
    }
    scanText('page', page.id, [
      ['specMd', page.specMd, '页面规格说明命中标识'],
      ['pageHtml', page.htmlContent, '页面原型内容命中标识'],
    ], { code: page.code, title: page.title });
  }

  for (const contract of artifacts.contracts) {
    if (opts.kind === 'contract' && contract.id === key) continue;
    if (contract.requirementId && relatedReqIds.has(contract.requirementId)) {
      addHit({ kind: 'contract', id: contract.id, title: contract.title, field: 'requirementId', locator: 'structural', matchReason: '绑定关联需求' });
    }
    scanText('contract', contract.id, [['specText', contract.specText, 'OpenAPI 契约命中标识']], { title: contract.title });
  }

  for (const rule of artifacts.rules) {
    if (opts.kind === 'rule' && rule.id === key) continue;
    scanText('rule', rule.id, [['content', rule.content, '生效项目规则命中标识']], { title: rule.title });
  }

  for (const wo of artifacts.workOrders) {
    if (opts.kind === 'workOrder' && wo.id === key) continue;
    const touchesReq =
      (wo.requirementId && relatedReqIds.has(wo.requirementId)) ||
      wo.linkedRequirementIds.some((id) => relatedReqIds.has(id));
    if (touchesReq) {
      addHit({ kind: 'workOrder', id: wo.id, title: wo.title, field: 'linkedRequirementIds', locator: 'structural', matchReason: '关联目标需求' });
    }
    scanText('workOrder', wo.id, [['goal/brief', [wo.goal, wo.description, wo.brief].join('\n'), '工单内容命中标识']], { title: wo.title });
  }

  // Evaluate compliance findings for the target
  let findings: ArchitectureFinding[] = [];
  if (opts.kind === 'requirement') {
    findings = evaluateArchitectureCompliance(db, projectId, {
      canViewContracts,
      confirmedOnly,
      requirementIds: [key],
    }).findings;
  } else if (opts.kind === 'page') {
    findings = evaluateArchitectureCompliance(db, projectId, {
      canViewContracts,
      confirmedOnly,
      pageIds: [key],
      includeStrategyGaps: false,
    }).findings;
  } else if (opts.kind === 'contract') {
    findings = evaluateArchitectureCompliance(db, projectId, {
      canViewContracts,
      confirmedOnly,
      contractIds: [key],
      includeStrategyGaps: false,
    }).findings;
  } else if (opts.kind === 'workOrder') {
    findings = evaluateArchitectureCompliance(db, projectId, {
      canViewContracts,
      confirmedOnly,
      workOrderIds: [key],
      includeStrategyGaps: false,
    }).findings;
  } else {
    const allEval = evaluateArchitectureCompliance(db, projectId, {
      canViewContracts,
      confirmedOnly,
      includeStrategyGaps: opts.kind === 'kpi',
    });
    findings = allEval.findings.filter((f) => {
      if (opts.kind === 'entity') {
        return (
          f.code === 'deprecated_id_prefix' ||
          f.code === 'undocumented_state' ||
          f.code === 'illegal_state_transition'
        );
      }
      if (opts.kind === 'adr') {
        return f.code === 'adr_contradiction' || f.code === 'superseded_adr_adopted';
      }
      if (opts.kind === 'capability') {
        return f.code === 'actor_forbidden_action' || f.code === 'actor_scope_exceeded';
      }
      if (opts.kind === 'kpi') {
        return f.code === 'strategy_gap' && relatedReqIds.has(f.sourceId);
      }
      return true;
    });
  }

  // Stable sort + paginate flat hits, then group
  hits.sort((a, b) =>
    a.kind !== b.kind
      ? a.kind.localeCompare(b.kind)
      : a.id !== b.id
        ? a.id.localeCompare(b.id)
        : a.field.localeCompare(b.field)
  );
  const pageSize = clampInt(opts.limit, 1, 50, 20);
  const offset = opts.cursor ? Math.max(0, clampInt(opts.cursor, 0, 100000, 0)) : 0;
  const pageHits = hits.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < hits.length ? String(offset + pageSize) : null;

  const groupMap = new Map<string, ArchitectureImpactHit[]>();
  for (const h of pageHits) {
    const arr = groupMap.get(h.kind) ?? [];
    arr.push(h);
    groupMap.set(h.kind, arr);
  }
  const groups: ArchitectureImpactGroup[] = [...groupMap.entries()].map(([kind, list]) => ({
    kind,
    count: list.length,
    hits: list,
  }));

  return {
    projectId,
    subject: {
      kind: opts.kind,
      key,
      endpointId: opts.endpointId,
      member,
      title: subjectTitle,
    },
    groups,
    findings,
    nextCursor,
  };
}
