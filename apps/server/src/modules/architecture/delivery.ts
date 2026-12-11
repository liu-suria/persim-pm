import type { DatabaseSync } from 'node:sqlite';
import type {
  StrategyDeliveryKpiGroup,
  StrategyDeliveryRequirementItem,
  StrategyDeliveryResponse,
  StrategyDeliveryRetroStatus,
  StrategyDeliveryVersionInfo,
} from '@persim/shared';
import { clampInt, parseJsonArray } from '../../utils/primitives.js';

export interface ReadStrategyDeliveryOptions {
  kpiId?: string;
  cursor?: string;
  limit?: number;
  canViewContracts?: boolean;
  confirmedOnly?: boolean;
}

interface RawKpiResultEntry {
  kpiId?: string;
  kpi_id?: string;
  name?: string;
  kpiName?: string;
  met?: boolean;
  achieved?: boolean;
  status?: string;
  actual?: string | number;
  actualValue?: string | number;
  value?: string | number;
}

interface RawFollowUpItem {
  key?: string;
  title?: string;
  promotedRequirementId?: string;
  promotedRuleId?: string;
}

function deriveRetroStatusForKpi(
  retroRow: { kpi_results_json: string } | undefined,
  kpiId: string | null,
  kpiName: string
): { status: StrategyDeliveryRetroStatus; reportedValue?: string } {
  if (!retroRow) return { status: 'no_retrospective' };
  const results = parseJsonArray<RawKpiResultEntry>(retroRow.kpi_results_json);
  if (!kpiId || results.length === 0) return { status: 'kpi_unreported' };

  const match = results.find(
    (entry) =>
      (entry.kpiId && entry.kpiId === kpiId) ||
      (entry.kpi_id && entry.kpi_id === kpiId) ||
      (kpiName && (entry.kpiName === kpiName || entry.name === kpiName))
  );
  if (!match) return { status: 'kpi_unreported' };

  const rawVal = match.actualValue ?? match.actual ?? match.value;
  const reportedValue = rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '' ? String(rawVal) : undefined;
  if (match.met === true || match.achieved === true || match.status === 'met' || match.status === 'achieved') {
    return { status: 'kpi_met', reportedValue };
  }
  if (match.met === false || match.achieved === false || match.status === 'missed' || match.status === 'not_met') {
    return { status: 'kpi_missed', reportedValue };
  }
  return { status: 'kpi_unreported', reportedValue };
}

export function readStrategyDelivery(
  db: DatabaseSync,
  projectId: string,
  opts: ReadStrategyDeliveryOptions = {}
): StrategyDeliveryResponse {
  const canViewContracts = opts.canViewContracts !== false;
  const confirmedOnly = Boolean(opts.confirmedOnly);

  const kpis = db
    .prepare(
      `SELECT id, name, metric_unit, baseline_value, target_value, current_value, status
       FROM project_kpis
       WHERE project_id = ?
       ORDER BY created_at ASC, id ASC`
    )
    .all(projectId) as Array<{
    id: string;
    name: string;
    metric_unit: string;
    baseline_value: string;
    target_value: string;
    current_value: string;
    status: string;
  }>;
  const kpiById = new Map(kpis.map((k) => [k.id, k]));

  // One row per active requirement before summing appetite_days!
  const requirements = db
    .prepare(
      `SELECT id, code, title, status, priority, appetite_days, primary_kpi_id
       FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL
         ${confirmedOnly ? 'AND confirmed_version > 0' : ''}
       ORDER BY code ASC, id ASC`
    )
    .all(projectId) as Array<{
    id: string;
    code: string;
    title: string;
    status: string;
    priority: string;
    appetite_days: number | null;
    primary_kpi_id: string | null;
  }>;

  // Separately aggregate owned pages, referenced pages, contracts, and versions
  const ownedPagesMap = new Map<string, Array<{ id: string; code: string; title: string; endpointId: string | null }>>();
  for (const p of db
    .prepare(
      `SELECT id, code, title, requirement_id, endpoint_id
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
         ${confirmedOnly ? 'AND confirmed_version > 0' : ''}
       ORDER BY code ASC, id ASC`
    )
    .all(projectId) as Array<{ id: string; code: string; title: string; requirement_id: string; endpoint_id: string | null }>) {
    const arr = ownedPagesMap.get(p.requirement_id) ?? [];
    arr.push({ id: p.id, code: p.code, title: p.title, endpointId: p.endpoint_id ?? null });
    ownedPagesMap.set(p.requirement_id, arr);
  }

  const refPagesMap = new Map<string, Array<{ id: string; code: string; title: string; role: string }>>();
  for (const r of db
    .prepare(
      `SELECT rpr.requirement_id, rpr.role, p.id, p.code, p.title
       FROM requirement_page_refs rpr
       INNER JOIN pages p ON p.id = rpr.page_id AND p.deleted_at IS NULL
       WHERE rpr.project_id = ?
         ${confirmedOnly ? 'AND p.confirmed_version > 0' : ''}
       ORDER BY rpr.sort_order ASC, p.code ASC`
    )
    .all(projectId) as Array<{ requirement_id: string; role: string; id: string; code: string; title: string }>) {
    const arr = refPagesMap.get(r.requirement_id) ?? [];
    arr.push({ id: r.id, code: r.code, title: r.title, role: r.role });
    refPagesMap.set(r.requirement_id, arr);
  }

  const reqContractsMap = new Map<string, Array<{ id: string; title: string; version: string; status: string }>>();
  const unallocatedContracts: Array<{ id: string; title: string; version: string; status: string }> = [];
  if (canViewContracts) {
    for (const c of db
      .prepare(
        `SELECT id, requirement_id, title, version, status
         FROM api_contracts
         WHERE project_id = ?
           ${confirmedOnly ? "AND status = 'published'" : ''}
         ORDER BY updated_at DESC, id ASC`
      )
      .all(projectId) as Array<{ id: string; requirement_id: string | null; title: string; version: string; status: string }>) {
      const item = { id: c.id, title: c.title, version: c.version, status: c.status };
      if (c.requirement_id) {
        const arr = reqContractsMap.get(c.requirement_id) ?? [];
        arr.push(item);
        reqContractsMap.set(c.requirement_id, arr);
      } else {
        unallocatedContracts.push(item);
      }
    }
  }

  const retroByVersionId = new Map<
    string,
    { kpi_results_json: string; follow_up_items_json: string; updated_at: string }
  >();
  for (const row of db
    .prepare(
      `SELECT version_id, kpi_results_json, follow_up_items_json, updated_at
       FROM version_retrospectives
       WHERE project_id = ?`
    )
    .all(projectId) as Array<{
    version_id: string;
    kpi_results_json: string;
    follow_up_items_json: string;
    updated_at: string;
  }>) {
    retroByVersionId.set(row.version_id, row);
  }

  const versionsByReqId = new Map<
    string,
    Array<{ id: string; code: string; title: string; status: string }>
  >();
  for (const row of db
    .prepare(
      `SELECT pvr.requirement_id, pv.id, pv.code, pv.title, pv.status
       FROM project_version_requirements pvr
       INNER JOIN project_versions pv ON pv.id = pvr.version_id
       WHERE pv.project_id = ?
       ORDER BY pv.sort_order DESC, pv.created_at DESC, pv.id ASC`
    )
    .all(projectId) as Array<{ requirement_id: string; id: string; code: string; title: string; status: string }>) {
    const arr = versionsByReqId.get(row.requirement_id) ?? [];
    arr.push({ id: row.id, code: row.code, title: row.title, status: row.status });
    versionsByReqId.set(row.requirement_id, arr);
  }

  const buildReqItem = (
    req: (typeof requirements)[number],
    kpiId: string | null,
    kpiName: string
  ): StrategyDeliveryRequirementItem => {
    const linkedVersions = versionsByReqId.get(req.id) ?? [];
    const versions: StrategyDeliveryVersionInfo[] = linkedVersions.map((v) => {
      const retro = retroByVersionId.get(v.id);
      const { status: retroStatus, reportedValue } = deriveRetroStatusForKpi(retro, kpiId, kpiName);
      const followUps = retro ? parseJsonArray<RawFollowUpItem>(retro.follow_up_items_json) : [];
      return {
        versionId: v.id,
        versionCode: v.code,
        versionTitle: v.title,
        versionStatus: v.status,
        retroStatus,
        retroUpdatedAt: retro?.updated_at ?? null,
        kpiReportedValue: reportedValue,
        promotedFollowUps: followUps
          .filter((f) => Boolean(f.promotedRequirementId || f.promotedRuleId))
          .map((f) => ({
            key: String(f.key ?? ''),
            title: String(f.title ?? ''),
            promotedRequirementId: f.promotedRequirementId,
            promotedRuleId: f.promotedRuleId,
          })),
      };
    });

    return {
      requirementId: req.id,
      code: req.code,
      title: req.title,
      status: req.status,
      priority: req.priority,
      appetiteDays: req.appetite_days === null || req.appetite_days === undefined ? null : Number(req.appetite_days),
      ownedPages: ownedPagesMap.get(req.id) ?? [],
      referencedPages: refPagesMap.get(req.id) ?? [],
      contracts: reqContractsMap.get(req.id) ?? [],
      versions,
    };
  };

  // Group requirements by canonical same-project KPI (invalid/cross-project KPI falls into unassigned)
  const reqsByKpi = new Map<string | null, Array<(typeof requirements)[number]>>();
  for (const k of kpis) reqsByKpi.set(k.id, []);
  reqsByKpi.set(null, []);

  let totalAppetiteDays = 0;
  let missingAppetiteCount = 0;
  let unassignedRequirementCount = 0;

  for (const req of requirements) {
    const validKpiId = req.primary_kpi_id && kpiById.has(req.primary_kpi_id) ? req.primary_kpi_id : null;
    reqsByKpi.get(validKpiId)!.push(req);
    if (validKpiId === null) unassignedRequirementCount++;
    if (req.appetite_days !== null && req.appetite_days !== undefined && Number(req.appetite_days) > 0) {
      totalAppetiteDays += Number(req.appetite_days);
    } else {
      missingAppetiteCount++;
    }
  }

  const allGroups: StrategyDeliveryKpiGroup[] = [];
  for (const k of kpis) {
    const groupReqs = reqsByKpi.get(k.id) ?? [];
    let groupAppetite = 0;
    let groupMissing = 0;
    for (const r of groupReqs) {
      if (r.appetite_days !== null && r.appetite_days !== undefined && Number(r.appetite_days) > 0) {
        groupAppetite += Number(r.appetite_days);
      } else {
        groupMissing++;
      }
    }
    allGroups.push({
      kpiId: k.id,
      kpiName: k.name,
      metricUnit: k.metric_unit,
      baselineValue: k.baseline_value,
      targetValue: k.target_value,
      currentValue: k.current_value,
      status: k.status,
      requirementCount: groupReqs.length,
      totalAppetiteDays: groupAppetite,
      missingAppetiteCount: groupMissing,
      requirements: groupReqs.map((r) => buildReqItem(r, k.id, k.name)),
    });
  }

  const unassignedReqs = reqsByKpi.get(null) ?? [];
  if (unassignedReqs.length > 0 || opts.kpiId === 'unassigned') {
    let groupAppetite = 0;
    let groupMissing = 0;
    for (const r of unassignedReqs) {
      if (r.appetite_days !== null && r.appetite_days !== undefined && Number(r.appetite_days) > 0) {
        groupAppetite += Number(r.appetite_days);
      } else {
        groupMissing++;
      }
    }
    allGroups.push({
      kpiId: null,
      kpiName: '未关联 KPI',
      metricUnit: '',
      baselineValue: '',
      targetValue: '',
      currentValue: '',
      status: 'unassigned',
      requirementCount: unassignedReqs.length,
      totalAppetiteDays: groupAppetite,
      missingAppetiteCount: groupMissing,
      requirements: unassignedReqs.map((r) => buildReqItem(r, null, '')),
    });
  }

  let filteredGroups = allGroups;
  if (opts.kpiId) {
    filteredGroups =
      opts.kpiId === 'unassigned'
        ? allGroups.filter((g) => g.kpiId === null)
        : allGroups.filter((g) => g.kpiId === opts.kpiId);
  }

  const pageSize = clampInt(opts.limit, 1, 50, 20);
  const offset = opts.cursor ? Math.max(0, clampInt(opts.cursor, 0, 100000, 0)) : 0;
  const pagedGroups = filteredGroups.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < filteredGroups.length ? String(offset + pageSize) : null;

  return {
    projectId,
    totals: {
      kpiCount: kpis.length,
      requirementCount: requirements.length,
      unassignedRequirementCount,
      totalAppetiteDays,
      missingAppetiteCount,
    },
    groups: pagedGroups,
    unallocatedContracts,
    nextCursor,
  };
}
