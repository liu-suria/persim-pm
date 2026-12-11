import type { PriorityDictItem, RequirementStatus, StatusItemConfig } from '@persim/shared';
import { api } from '../../../lib/api';
import type { ProjectKpiItem } from '../../../lib/api/lifecycle';
import type { RequirementWithStrategy } from '../../../lib/api/requirements-pages';
import type { RequirementFieldKey } from '../requirement-ai-merge';
import {
  definitionToFields,
  fieldsToDefinition,
  parseRequirementDefinition,
  serializeRequirementDefinition,
} from '../requirementDefinition';

export type RequirementFieldSnapshot = Record<RequirementFieldKey, string>;

export interface RequirementInitialSnapshot {
  fields: RequirementFieldSnapshot;
  status: string;
  priority: string;
  docMode: 'prd' | 'quick_spec';
  pinned: boolean;
  endpointIds: string[];
  appetiteDays: number | null;
  primaryKpiId: string | null;
  updatedAt: string;
  jtbdJson: string | null;
}

interface RequirementMetaSnapshot {
  status: string;
  priority: string;
  docMode: 'prd' | 'quick_spec';
  pinned: boolean;
  endpointIds: string[];
  appetiteDaysInput: string;
  primaryKpiId: string;
}

export function isRequirementFormDirty(params: {
  aiIdea: string;
  live: RequirementFieldSnapshot;
  meta: RequirementMetaSnapshot;
  initAll: RequirementInitialSnapshot | null;
  statusTouched: boolean;
  defaultEndpointId?: string | null;
  openWorkOrderAfterCreate: boolean;
}): boolean {
  const { aiIdea, live, meta, initAll, statusTouched, defaultEndpointId, openWorkOrderAfterCreate } = params;
  const init = initAll?.fields;
  return (
    aiIdea.trim() !== '' ||
    (Object.keys(live) as RequirementFieldKey[]).some(k => live[k].trim() !== (init ? init[k].trim() : '')) ||
    (initAll
      ? meta.status !== initAll.status ||
        meta.priority !== initAll.priority ||
        meta.docMode !== initAll.docMode ||
        meta.pinned !== initAll.pinned ||
        meta.endpointIds.join('|') !== initAll.endpointIds.join('|') ||
        meta.appetiteDaysInput.trim() !== (initAll.appetiteDays !== null ? String(initAll.appetiteDays) : '') ||
        (meta.primaryKpiId || null) !== initAll.primaryKpiId
      : statusTouched ||
        meta.priority !== 'p1' ||
        meta.docMode !== 'prd' ||
        meta.pinned ||
        meta.endpointIds.join('|') !== (defaultEndpointId || '') ||
        meta.appetiteDaysInput.trim() !== '' ||
        meta.primaryKpiId !== '' ||
        openWorkOrderAfterCreate)
  );
}

export function parseAppetiteDaysInput(raw: string): { value: number | null; error: string | null } {
  if (raw.trim() === '') return { value: null, error: null };
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < 1) {
    return { value: null, error: '投入胃口须为正整数（至少 1 个工作日）' };
  }
  return { value: n, error: null };
}

function serializeRequirementFields(
  fields: RequirementFieldSnapshot,
  baseJtbdJson: string | null | undefined
): string | null {
  return serializeRequirementDefinition(
    fieldsToDefinition({
      background: fields.background,
      goal: fields.goal,
      targetUsersText: fields.targetUsersText,
      metricsText: fields.metricsText,
      inScope: fields.inScope,
      outOfScope: fields.outOfScope,
      acceptanceText: fields.acceptanceText,
    }),
    baseJtbdJson
  );
}

export function buildRequirementUpdatePatch(params: {
  fields: RequirementFieldSnapshot;
  status: RequirementStatus;
  priority: string;
  docMode: 'prd' | 'quick_spec';
  pinned: boolean;
  endpointIds: string[];
  appetiteDays: number | null;
  primaryKpiId: string | null;
  init: RequirementInitialSnapshot | null;
  fallbackJtbdJson?: string | null;
}): Parameters<typeof api.updateRequirement>[1] {
  const { fields, status, priority, docMode, pinned, endpointIds, appetiteDays, primaryKpiId, init, fallbackJtbdJson } = params;
  const jtbdJson = serializeRequirementFields(fields, init ? init.jtbdJson : fallbackJtbdJson);

  const patch: Parameters<typeof api.updateRequirement>[1] = {};
  if (!init || fields.title.trim() !== init.fields.title.trim()) patch.title = fields.title.trim();
  if (!init || fields.summary.trim() !== init.fields.summary.trim()) patch.summary = fields.summary.trim();
  if (!init || status !== init.status) patch.reviewStatus = status;
  if (!init || priority !== init.priority) patch.priority = priority;
  if (!init || docMode !== init.docMode) patch.docMode = docMode;
  if (!init || pinned !== init.pinned) patch.pinned = pinned;
  if (!init || endpointIds.join('|') !== init.endpointIds.join('|')) {
    patch.endpointId = endpointIds[0] ?? null;
    patch.endpointIds = endpointIds;
  }
  if (!init || appetiteDays !== init.appetiteDays) patch.appetiteDays = appetiteDays;
  if (!init || primaryKpiId !== init.primaryKpiId) patch.primaryKpiId = primaryKpiId;
  const defKeys: RequirementFieldKey[] = ['background', 'goal', 'targetUsersText', 'metricsText', 'inScope', 'outOfScope', 'acceptanceText'];
  if (!init || defKeys.some(k => fields[k].trim() !== init.fields[k].trim())) patch.jtbdJson = jtbdJson;
  return patch;
}

export function buildRequirementCreatePayload(params: {
  fields: RequirementFieldSnapshot;
  status: RequirementStatus;
  statusTouched: boolean;
  priority: string;
  docMode: 'prd' | 'quick_spec';
  pinned: boolean;
  endpointIds: string[];
  appetiteDays: number | null;
  primaryKpiId: string | null;
}): Parameters<typeof api.createRequirement>[1] {
  const { fields, status, statusTouched, priority, docMode, pinned, endpointIds, appetiteDays, primaryKpiId } = params;
  return {
    title: fields.title.trim(),
    ...(statusTouched ? { reviewStatus: status } : {}),
    priority,
    docMode,
    summary: fields.summary.trim(),
    jtbdJson: serializeRequirementFields(fields, null),
    pinned,
    endpointId: endpointIds[0] ?? null,
    endpointIds,
    appetiteDays,
    primaryKpiId,
  };
}

export function extractInitialRequirementSnapshot(req: RequirementWithStrategy): RequirementInitialSnapshot {
  const def = parseRequirementDefinition(req.jtbdJson);
  const fields = definitionToFields(def, req.title, req.summary || '');
  const endpointIds = req.endpointIds?.length ? req.endpointIds : req.endpointId ? [req.endpointId] : [];
  const appetiteDays = typeof req.appetiteDays === 'number' && Number.isFinite(req.appetiteDays) ? req.appetiteDays : null;
  const primaryKpiId = req.primaryKpiId ?? null;
  return {
    fields,
    status: (req.reviewStatus || req.status) as string,
    priority: req.priority || 'p1',
    docMode: req.docMode === 'quick_spec' ? 'quick_spec' : 'prd',
    pinned: Boolean(req.pinned),
    endpointIds,
    appetiteDays,
    primaryKpiId,
    updatedAt: req.updatedAt,
    jtbdJson: req.jtbdJson ?? null,
  };
}

export function loadRequirementProjectConfigs(params: {
  projectId: string;
  isEdit: boolean;
  isCurrent: () => boolean;
  isStatusTouched: () => boolean;
  onStatuses: (list: StatusItemConfig[] | null) => void;
  onDefaultStatus: (status: RequirementStatus) => void;
  onPriorities: (list: PriorityDictItem[] | null) => void;
  onKpis: (list: ProjectKpiItem[]) => void;
}) {
  const { projectId, isEdit, isCurrent, isStatusTouched, onStatuses, onDefaultStatus, onPriorities, onKpis } = params;
  api.getProjectStatusConfigs(projectId).then(res => {
    if (!isCurrent()) return;
    const list = res.statusConfigs.requirement ?? null;
    onStatuses(list);
    const enabled = list?.filter(s => s.enabled !== false) ?? [];
    const firstEnabled = (enabled.find(s => (s as { isDefault?: boolean }).isDefault) ?? enabled[0])?.key;
    if (!isEdit && firstEnabled && !isStatusTouched()) onDefaultStatus(firstEnabled as RequirementStatus);
  }).catch(() => {});
  api.getProjectDictionaries(projectId).then(res => {
    if (isCurrent()) onPriorities(res.dictionaries.priorities ?? null);
  }).catch(() => {});
  api.getProjectCharter(projectId).then(res => {
    if (isCurrent()) onKpis(res.kpis ?? []);
  }).catch(() => {});
}
