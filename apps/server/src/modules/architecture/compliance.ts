import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AdrScopeConstraint,
  ArchitectureComplianceResult,
  ArchitectureFinding,
  ProjectActorCapability,
  ProjectAdr,
  ProjectDomainEntity,
} from '@persim/shared';
import { readProjectArtifacts } from './artifact-reader.js';
import { listActorCapabilities, listDomainEntities, listProjectAdrs } from './registry.js';
import { DATA_SCOPE_RANK, escapeRegex } from './validation.js';

export interface ComplianceTextArtifact {
  sourceKind: string;
  sourceId: string;
  sourceTitle?: string;
  text: string;
  endpointIds?: string[];
  isNormative?: boolean;
}

export interface EvaluateComplianceTargets {
  canViewContracts?: boolean;
  confirmedOnly?: boolean;
  requirementIds?: string[];
  pageIds?: string[];
  contractIds?: string[];
  workOrderIds?: string[];
  extraArtifacts?: ComplianceTextArtifact[];
  includeStrategyGaps?: boolean;
  skipDbArtifacts?: boolean;
}

const NORMATIVE_LINE_RE =
  /(?:idPrefix|id_prefix|pattern|example|format|schema|^\s*["']?id["']?\s*[:=])/i;
const HISTORICAL_COMPAT_RE =
  /(?:存量|历史|老单|老号|旧编号|旧号|废弃|原样保留|兼容|legacy|deprecated|historical)/i;
const STATE_TRANSITION_RE =
  /\b([A-Za-z][A-Za-z0-9_-]*)\.state\s*:\s*([A-Za-z0-9_-]+)\s*(?:->|→)\s*([A-Za-z0-9_-]+)/g;
const STATE_ASSIGN_RE =
  /\b([A-Za-z][A-Za-z0-9_-]*)\.state\s*(?:=|==|===)\s*['"]?([A-Za-z0-9_-]+)['"]?/g;
const FIELD_ASSIGN_RE =
  /\b([A-Za-z][A-Za-z0-9_-]*)\.([A-Za-z][A-Za-z0-9_-]*)\s*(?:=|==|===)\s*['"]?([A-Za-z0-9._-]+)['"]?/g;
const ADR_ADOPT_RE =
  /\b(?:adopt|adopts|adopting|follow|follows|use|uses|apply|applies|采纳|遵循)\s+(ADR[-_A-Za-z0-9.]+)\b/gi;
const ACTOR_VERBOSE_RE =
  /\bactor\s*:\s*([A-Za-z][A-Za-z0-9_-]*)\s+action\s*:\s*([A-Za-z][A-Za-z0-9_-]*)(?:\s+scope\s*:\s*([A-Za-z][A-Za-z0-9_-]*))?/gi;
const ACTOR_COMPACT_RE =
  /\b([A-Za-z][A-Za-z0-9_-]*):([A-Za-z][A-Za-z0-9_-]*)(?::(own|team|project|global))?\b/g;

function computePolicyDigest(
  entities: ProjectDomainEntity[],
  adrs: ProjectAdr[],
  capabilities: ProjectActorCapability[]
): string {
  const payload = JSON.stringify({
    entities: entities.map((e) => ({
      k: e.entityKey,
      r: e.revision,
      p: e.idPrefix,
      d: e.deprecatedPrefixes,
      s: e.stateMachine,
    })),
    adrs: adrs.map((a) => ({ id: a.id, r: a.revision, st: a.status, sb: a.supersededBy, sc: a.affectedScope })),
    capabilities: capabilities.map((c) => ({
      ep: c.endpointId,
      ak: c.actorKey,
      r: c.revision,
      act: c.allowedActions,
      ds: c.dataScope,
      res: c.restrictions,
    })),
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

function satisfiesConstraint(observed: string, c: AdrScopeConstraint): boolean {
  const vals = Array.isArray(c.value) ? c.value : [c.value];
  if (c.op === 'eq') return observed === vals[0];
  if (c.op === 'neq') return observed !== vals[0];
  if (c.op === 'in') return vals.includes(observed);
  if (c.op === 'not_in') return !vals.includes(observed);
  return true;
}

function resolveEntity(entities: ProjectDomainEntity[], rawName: string): ProjectDomainEntity | undefined {
  const lower = rawName.toLowerCase();
  return entities.find((e) => e.entityKey.toLowerCase() === lower || e.name.toLowerCase() === lower);
}

function checkTextArtifact(
  artifact: ComplianceTextArtifact,
  entities: ProjectDomainEntity[],
  adrs: ProjectAdr[],
  capabilities: ProjectActorCapability[],
  addFinding: (f: ArchitectureFinding) => void
): void {
  const text = artifact.text;
  if (!text || !text.trim()) return;
  const lines = text.split('\n');

  // 1. Deprecated ID prefixes
  for (const entity of entities) {
    for (const depPrefix of entity.deprecatedPrefixes) {
      const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegex(depPrefix)}[A-Za-z0-9_-]+\\b`, 'g');
      for (const line of lines) {
        for (const m of line.matchAll(re)) {
          const token = m[0];
          const normative =
            Boolean(artifact.isNormative) ||
            (NORMATIVE_LINE_RE.test(line) && !HISTORICAL_COMPAT_RE.test(line));
          addFinding({
            code: 'deprecated_id_prefix',
            severity: normative ? 'error' : 'warning',
            sourceKind: artifact.sourceKind,
            sourceId: artifact.sourceId,
            sourceTitle: artifact.sourceTitle,
            expected: `${entity.entityKey} 规范 ID 前缀 ${entity.idPrefix}（示例 ${entity.idExample}）`,
            observed: token,
            remediation: `请将废弃标识 ${token} 替换为规范格式（示例 ${entity.idExample}）`,
          });
        }
      }
    }
  }

  // 2. State transitions & state assertions
  for (const m of text.matchAll(STATE_TRANSITION_RE)) {
    const [, entityName, from, to] = m;
    const entity = resolveEntity(entities, entityName);
    if (!entity) continue;
    const { states, transitions } = entity.stateMachine;
    if (states.length === 0) {
      addFinding({
        code: 'undocumented_state',
        severity: 'warning',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: `${entity.entityKey} 已声明状态机`,
        observed: `${entityName}.state: ${from} -> ${to}`,
        remediation: `请在架构注册表中为 ${entity.entityKey} 补充状态机定义`,
      });
      continue;
    }
    if (!states.includes(from) || !states.includes(to)) {
      addFinding({
        code: 'undocumented_state',
        severity: 'error',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: `${entity.entityKey} 允许状态: ${states.join(', ')}`,
        observed: `${entityName}.state: ${from} -> ${to}`,
        remediation: `仅允许使用已注册状态（${states.join(', ')}），或先在架构注册表中更新状态机`,
      });
    } else if (!transitions.some((t) => t.from === from && t.to === to)) {
      const allowedFrom = transitions.filter((t) => t.from === from).map((t) => t.to);
      addFinding({
        code: 'illegal_state_transition',
        severity: 'error',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected:
          allowedFrom.length > 0
            ? `${entity.entityKey}.${from} 允许流转至: ${allowedFrom.join(', ')}`
            : `${entity.entityKey}.${from} 为终态，不允许继续流转`,
        observed: `${entityName}.state: ${from} -> ${to}`,
        remediation: `修正状态流转或更新 ${entity.entityKey} 状态机定义`,
      });
    }
  }

  for (const m of text.matchAll(STATE_ASSIGN_RE)) {
    const [, entityName, stateVal] = m;
    const entity = resolveEntity(entities, entityName);
    if (!entity) continue;
    if (entity.stateMachine.states.length === 0) {
      addFinding({
        code: 'undocumented_state',
        severity: 'warning',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: `${entity.entityKey} 已声明状态机`,
        observed: `${entityName}.state = ${stateVal}`,
        remediation: `请在架构注册表中为 ${entity.entityKey} 补充状态机定义`,
      });
    } else if (!entity.stateMachine.states.includes(stateVal)) {
      addFinding({
        code: 'undocumented_state',
        severity: 'error',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: `${entity.entityKey} 允许状态: ${entity.stateMachine.states.join(', ')}`,
        observed: `${entityName}.state = ${stateVal}`,
        remediation: `请使用已注册状态或先在架构注册表中添加状态 ${stateVal}`,
      });
    }
  }

  // 3. ADR adoption & accepted ADR constraints
  const adrById = new Map(adrs.map((a) => [a.id.toLowerCase(), a]));
  for (const m of text.matchAll(ADR_ADOPT_RE)) {
    const refId = m[1];
    const adr = adrById.get(refId.toLowerCase());
    if (!adr) continue;
    if (adr.status === 'superseded') {
      addFinding({
        code: 'superseded_adr_adopted',
        severity: 'error',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: adr.supersededBy ? `采纳已生效的替代决策 ${adr.supersededBy}` : '采纳已生效 (accepted) 的 ADR',
        observed: m[0],
        remediation: adr.supersededBy
          ? `${adr.id} 已被 ${adr.supersededBy} 替代，请改为遵循 ${adr.supersededBy}`
          : `${adr.id} 已废弃，请改用最新已采纳的 ADR`,
      });
    } else if (adr.status === 'proposed') {
      addFinding({
        code: 'superseded_adr_adopted',
        severity: 'error',
        sourceKind: artifact.sourceKind,
        sourceId: artifact.sourceId,
        sourceTitle: artifact.sourceTitle,
        expected: '仅采纳已生效 (accepted) 的 ADR',
        observed: m[0],
        remediation: `${adr.id} 仍处于 proposed 状态，请先在架构注册表中采纳后再引用`,
      });
    }
  }

  const acceptedConstraints: Array<{ adr: ProjectAdr; constraint: AdrScopeConstraint }> = [];
  for (const adr of adrs) {
    if (adr.status !== 'accepted' || !adr.affectedScope.constraints?.length) continue;
    for (const c of adr.affectedScope.constraints) {
      acceptedConstraints.push({ adr, constraint: c });
    }
  }
  if (acceptedConstraints.length > 0) {
    for (const m of text.matchAll(FIELD_ASSIGN_RE)) {
      const [, objName, fieldName, val] = m;
      if (fieldName === 'state') continue;
      for (const { adr, constraint } of acceptedConstraints) {
        if (constraint.field.toLowerCase() !== fieldName.toLowerCase()) continue;
        if (constraint.entityKey && constraint.entityKey.toLowerCase() !== objName.toLowerCase()) continue;
        if (!satisfiesConstraint(val, constraint)) {
          addFinding({
            code: 'adr_contradiction',
            severity: 'error',
            sourceKind: artifact.sourceKind,
            sourceId: artifact.sourceId,
            sourceTitle: artifact.sourceTitle,
            expected: `${adr.id}: ${constraint.field} ${constraint.op} ${JSON.stringify(constraint.value)}`,
            observed: `${objName}.${fieldName} = ${val}`,
            remediation: `请对齐已生效决策 ${adr.id}（${adr.title}）`,
          });
        }
      }
    }
  }

  // 4. Actor/capability assertions
  if (capabilities.length > 0) {
    const scopedCaps = artifact.endpointIds?.length
      ? capabilities.filter((c) => artifact.endpointIds!.includes(c.endpointId))
      : capabilities;
    const capByActor = new Map<string, ProjectActorCapability[]>();
    for (const c of scopedCaps) {
      const arr = capByActor.get(c.actorKey.toLowerCase()) ?? [];
      arr.push(c);
      capByActor.set(c.actorKey.toLowerCase(), arr);
    }

    const actorTuples: Array<{ actorKey: string; action: string; scope?: string; raw: string }> = [];
    for (const m of text.matchAll(ACTOR_VERBOSE_RE)) {
      actorTuples.push({ actorKey: m[1], action: m[2], scope: m[3], raw: m[0] });
    }
    for (const m of text.matchAll(ACTOR_COMPACT_RE)) {
      if (capByActor.has(m[1].toLowerCase())) {
        actorTuples.push({ actorKey: m[1], action: m[2], scope: m[3], raw: m[0] });
      }
    }

    for (const tuple of actorTuples) {
      const matchedCaps = capByActor.get(tuple.actorKey.toLowerCase()) ?? [];
      for (const cap of matchedCaps) {
        const forbiddenByRestriction = cap.restrictions.some(
          (r) => typeof r !== 'string' && r.kind === 'forbid_action' && r.value.toLowerCase() === tuple.action.toLowerCase()
        );
        const allowed = cap.allowedActions.some((a) => a.toLowerCase() === tuple.action.toLowerCase());
        if (forbiddenByRestriction || !allowed) {
          addFinding({
            code: 'actor_forbidden_action',
            severity: 'error',
            sourceKind: artifact.sourceKind,
            sourceId: artifact.sourceId,
            sourceTitle: artifact.sourceTitle,
            expected: `${cap.actorKey}@${cap.endpointId} 允许操作: ${cap.allowedActions.join(', ') || '(无)'}`,
            observed: tuple.raw,
            remediation: `移除未授权操作 ${tuple.action}，或在角色能力矩阵中显式授权`,
          });
        }
        if (tuple.scope) {
          let maxScope = cap.dataScope;
          for (const r of cap.restrictions) {
            if (typeof r !== 'string' && r.kind === 'max_scope') {
              const rRank = DATA_SCOPE_RANK[r.value.toLowerCase()];
              const cRank = DATA_SCOPE_RANK[maxScope.toLowerCase()];
              if (rRank !== undefined && (cRank === undefined || rRank < cRank)) {
                maxScope = r.value;
              }
            }
          }
          const reqRank = DATA_SCOPE_RANK[tuple.scope.toLowerCase()];
          const maxRank = DATA_SCOPE_RANK[maxScope.toLowerCase()];
          if (reqRank !== undefined && maxRank !== undefined && reqRank > maxRank) {
            addFinding({
              code: 'actor_scope_exceeded',
              severity: 'error',
              sourceKind: artifact.sourceKind,
              sourceId: artifact.sourceId,
              sourceTitle: artifact.sourceTitle,
              expected: `${cap.actorKey}@${cap.endpointId} 最大数据范围: ${maxScope}`,
              observed: tuple.raw,
              remediation: `将数据范围收敛至 ${maxScope} 以内，或更新角色能力矩阵`,
            });
          }
        }
      }
    }
  }
}

export function evaluateArchitectureCompliance(
  db: DatabaseSync,
  projectId: string,
  targets: EvaluateComplianceTargets = {}
): ArchitectureComplianceResult {
  const entities = listDomainEntities(db, projectId);
  const adrs = listProjectAdrs(db, projectId);
  const capabilities = listActorCapabilities(db, projectId);
  const policyDigest = computePolicyDigest(entities, adrs, capabilities);

  const findings: ArchitectureFinding[] = [];
  const seen = new Set<string>();
  const addFinding = (f: ArchitectureFinding) => {
    const key = `${f.sourceKind}|${f.sourceId}|${f.code}|${f.observed}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };

  if (!targets.skipDbArtifacts) {
    const hasScopedIds = Boolean(
      targets.requirementIds || targets.pageIds || targets.contractIds || targets.workOrderIds
    );
    const snap = readProjectArtifacts(db, projectId, {
      canViewContracts: targets.canViewContracts,
      confirmedOnly: targets.confirmedOnly,
      requirementIds: targets.requirementIds ?? (hasScopedIds ? [] : undefined),
      pageIds: targets.pageIds ?? (hasScopedIds ? [] : undefined),
      contractIds: targets.contractIds ?? (hasScopedIds ? [] : undefined),
      workOrderIds: targets.workOrderIds ?? (hasScopedIds ? [] : undefined),
    });

    const trackedReqIds = new Set<string>();
    const trackedKpiIds = new Set<string>();
    if (targets.includeStrategyGaps !== false && snap.requirements.some((r) => Boolean(r.primaryKpiId))) {
      const trackingRows = db
        .prepare('SELECT requirement_id, kpi_id FROM project_tracking_events WHERE project_id = ?')
        .all(projectId) as Array<{ requirement_id: string | null; kpi_id: string | null }>;
      for (const row of trackingRows) {
        if (row.requirement_id) trackedReqIds.add(row.requirement_id);
        if (row.kpi_id) trackedKpiIds.add(row.kpi_id);
      }
    }

    for (const req of snap.requirements) {
      checkTextArtifact(
        {
          sourceKind: 'requirement',
          sourceId: req.id,
          sourceTitle: `${req.code} ${req.title}`,
          text: [req.summary, req.prdContent, req.acceptanceText].filter(Boolean).join('\n'),
          endpointIds: req.endpointIds,
        },
        entities,
        adrs,
        capabilities,
        addFinding
      );

      if (targets.includeStrategyGaps !== false && req.priority === 'p0') {
        const missing: string[] = [];
        if (!req.primaryKpiId) missing.push('primaryKpiId');
        if (req.appetiteDays === null) missing.push('appetiteDays');
        if (missing.length > 0) {
          addFinding({
            code: 'strategy_gap',
            severity: 'warning',
            sourceKind: 'requirement',
            sourceId: req.id,
            sourceTitle: `${req.code} ${req.title}`,
            expected: 'P0 需求应绑定主 KPI (primaryKpiId) 与投入预算 (appetiteDays)',
            observed: `缺失: ${missing.join(', ')}`,
            remediation: '请在需求详情面板补充关联 KPI 与预算天数',
          });
        }
      }

      if (
        targets.includeStrategyGaps !== false &&
        req.primaryKpiId &&
        !trackedReqIds.has(req.id) &&
        !trackedKpiIds.has(req.primaryKpiId)
      ) {
        addFinding({
          code: 'strategy_gap',
          severity: 'warning',
          sourceKind: 'requirement',
          sourceId: req.id,
          sourceTitle: `${req.code} ${req.title}`,
          expected: '已绑定主 KPI 的需求应至少定义一条埋点事件',
          observed: `KPI (${req.primaryKpiId}) 暂无关联埋点事件`,
          remediation: '请在项目埋点方案中为该需求或对应 KPI 定义至少一条 tracking event',
        });
      }
    }

    for (const page of snap.pages) {
      checkTextArtifact(
        {
          sourceKind: 'page',
          sourceId: page.id,
          sourceTitle: `${page.code} ${page.title}`,
          text: [page.specMd, page.htmlContent].filter(Boolean).join('\n'),
          endpointIds: page.endpointId ? [page.endpointId] : [],
        },
        entities,
        adrs,
        capabilities,
        addFinding
      );
    }

    for (const contract of snap.contracts) {
      checkTextArtifact(
        {
          sourceKind: 'contract',
          sourceId: contract.id,
          sourceTitle: `${contract.title} (${contract.version})`,
          text: contract.specText,
          isNormative: true,
        },
        entities,
        adrs,
        capabilities,
        addFinding
      );
    }

    for (const wo of snap.workOrders) {
      const woEndpoints = new Set<string>();
      for (const req of snap.requirements) {
        if (req.id === wo.requirementId || wo.linkedRequirementIds.includes(req.id)) {
          for (const ep of req.endpointIds) woEndpoints.add(ep);
        }
      }
      for (const p of snap.pages) {
        if ((p.id === wo.pageId || wo.linkedPageIds.includes(p.id)) && p.endpointId) {
          woEndpoints.add(p.endpointId);
        }
      }
      checkTextArtifact(
        {
          sourceKind: 'workOrder',
          sourceId: wo.id,
          sourceTitle: wo.title,
          text: [wo.goal, wo.description, wo.brief].filter(Boolean).join('\n'),
          endpointIds: [...woEndpoints],
        },
        entities,
        adrs,
        capabilities,
        addFinding
      );
    }
  }

  for (const extra of targets.extraArtifacts ?? []) {
    checkTextArtifact(extra, entities, adrs, capabilities, addFinding);
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.length - errorCount;
  return { findings, errorCount, warningCount, policyDigest };
}
