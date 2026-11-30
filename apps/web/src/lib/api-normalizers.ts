import { isTaskRuleScene } from '@persim/shared';
import {
  safeParseJsonObject,
  type AnnotationItem,
  type ApiContractItem,
  type AuditLogItem,
  type ContractAckItem,
  type ContractAlignmentResult,
  type ContractDiffResult,
  type ContractPathSummary,
  type GuestLinkItem,
  type IntegrationItem,
  type KnowledgeRuleItem,
  type ProjectSpecItem,
  type PromptTemplateItem,
} from "./api-types";

export function normalizeSpecItem(raw: Record<string, unknown>): ProjectSpecItem {
  const valueJson =
    typeof raw.valueJson === 'string'
      ? raw.valueJson
      : typeof raw.value_json === 'string'
        ? raw.value_json
        : JSON.stringify(raw.value ?? {});
  const value = safeParseJsonObject(raw.value ?? valueJson);
  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    kind: String(raw.kind ?? ''),
    key: String(raw.key ?? ''),
    label: String(raw.label ?? raw.key ?? ''),
    ...(raw.noticePending === true ? { noticePending: true } : {}),
    valueJson,
    value,
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeRuleItem(raw: Record<string, unknown>): KnowledgeRuleItem {
  return {
    id: String(raw.id ?? ''),
    projectId: raw.projectId != null ? String(raw.projectId) : raw.project_id != null ? String(raw.project_id) : null,
    scene: isTaskRuleScene(raw.scene) ? raw.scene : null,
    builtin: raw.builtin === true,
    review: raw.review as KnowledgeRuleItem['review'],
    enforcedGuardCode: typeof raw.enforcedGuardCode === 'string' ? raw.enforcedGuardCode : null,
    scope: raw.scope === 'project' ? 'project' : 'global',
    category: String(raw.category ?? 'rule'),
    title: String(raw.title ?? ''),
    content: String(raw.content ?? ''),
    enabled: Boolean(raw.enabled),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeIntegrationItem(raw: Record<string, unknown>): IntegrationItem {
  const config = safeParseJsonObject(raw.config ?? raw.configJson ?? raw.config_json);
  return {
    id: String(raw.id ?? ''),
    projectId: raw.projectId != null ? String(raw.projectId) : raw.project_id != null ? String(raw.project_id) : null,
    provider: String(raw.provider ?? ''),
    name: String(raw.name ?? ''),
    config,
    configJson: typeof raw.configJson === 'string' ? raw.configJson : JSON.stringify(config),
    enabled: Boolean(raw.enabled ?? true),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeAuditItem(raw: Record<string, unknown>): AuditLogItem {
  return {
    id: String(raw.id ?? ''),
    projectId: raw.projectId != null ? String(raw.projectId) : raw.project_id != null ? String(raw.project_id) : null,
    actor: String(raw.actor ?? 'system'),
    action: String(raw.action ?? ''),
    entityType: String(raw.entityType ?? raw.entity_type ?? ''),
    entityId: String(raw.entityId ?? raw.entity_id ?? ''),
    payload: safeParseJsonObject(raw.payload ?? raw.payloadJson ?? raw.payload_json),
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizePromptRole(role?: string): string {
  const normalized = (role ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'planning' || normalized === 'product_planning' || normalized === 'product-planning') {
    return 'product';
  }
  return normalized;
}

export function normalizePromptTemplate(raw: Record<string, unknown>): PromptTemplateItem {
  let variables: string[] = [];
  const rawVars = raw.variables ?? raw.variablesJson ?? raw.variables_json;
  if (Array.isArray(rawVars)) {
    variables = rawVars.map((v) => String(v));
  } else if (typeof rawVars === 'string' && rawVars.trim()) {
    try {
      const parsed = JSON.parse(rawVars);
      if (Array.isArray(parsed)) {
        variables = parsed.map((v) => String(v));
      }
    } catch {
      variables = rawVars
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    }
  }
  const parsedVersion = Number(raw.version ?? 1);
  const slug = String(raw.slug ?? raw.code ?? '');
  const title = String(raw.title ?? raw.name ?? '');
  const enabledVal =
    raw.enabled !== undefined
      ? Boolean(raw.enabled)
      : raw.isActive !== undefined
        ? Boolean(raw.isActive)
        : true;
  return {
    id: String(raw.id ?? ''),
    slug,
    code: slug,
    title,
    name: title,
    role: normalizePromptRole(String(raw.role ?? raw.category ?? 'prd')),
    description: String(raw.description ?? raw.summary ?? ''),
    content: String(raw.content ?? raw.template ?? raw.body ?? ''),
    variables,
    version: Number.isFinite(parsedVersion) && parsedVersion > 0 ? parsedVersion : 1,
    enabled: enabledVal,
    isActive: enabledVal,
    isBuiltin: Boolean(raw.isBuiltin ?? raw.is_builtin ?? false),
    projectId: raw.projectId != null ? String(raw.projectId) : raw.project_id != null ? String(raw.project_id) : null,
    scope: raw.scope === 'project' ? 'project' : 'global',
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeAnnotation(raw: Record<string, unknown>): AnnotationItem {
  const content = String(raw.content ?? raw.body ?? '');
  const authorName = String(raw.authorName ?? raw.author_name ?? raw.author ?? 'reviewer');
  const cssSelector = String(raw.cssSelector ?? raw.css_selector ?? raw.domSelector ?? raw.selector ?? '');
  const xPct = raw.xPct !== undefined ? Number(raw.xPct) : raw.x_pct !== undefined ? Number(raw.x_pct) : undefined;
  const yPct = raw.yPct !== undefined ? Number(raw.yPct) : raw.y_pct !== undefined ? Number(raw.y_pct) : undefined;
  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    pageId: String(raw.pageId ?? raw.page_id ?? ''),
    workOrderId:
      raw.workOrderId != null
        ? String(raw.workOrderId)
        : raw.work_order_id != null
          ? String(raw.work_order_id)
          : null,
    targetType: raw.targetType != null ? String(raw.targetType) : raw.target_type != null ? String(raw.target_type) : undefined,
    targetId: raw.targetId != null ? String(raw.targetId) : null,
    category: raw.category != null ? String(raw.category) : undefined,
    content,
    body: content,
    cssSelector: cssSelector || undefined,
    domSelector: cssSelector || undefined,
    selector: cssSelector || undefined,
    elementTag: raw.elementTag != null ? String(raw.elementTag) : raw.element_tag != null ? String(raw.element_tag) : undefined,
    anchorText: raw.anchorText != null ? String(raw.anchorText) : raw.anchor_text != null ? String(raw.anchor_text) : undefined,
    viewport: raw.viewport != null ? String(raw.viewport) : undefined,
    viewportWidth: raw.viewportWidth != null ? Number(raw.viewportWidth) : undefined,
    xPct,
    yPct,
    xRatio: xPct !== undefined ? Number((xPct / 100).toFixed(4)) : undefined,
    yRatio: yPct !== undefined ? Number((yPct / 100).toFixed(4)) : undefined,
    stateTag: raw.stateTag != null ? String(raw.stateTag) : undefined,
    status: raw.status === 'resolved' ? 'resolved' : 'open',
    authorName,
    author: authorName,
    authorRole: raw.authorRole != null ? String(raw.authorRole) : raw.author_role != null ? String(raw.author_role) : undefined,
    comments: Array.isArray(raw.comments)
      ? (raw.comments as Array<Record<string, unknown>>).map((c) => ({
          id: String(c.id ?? ''),
          annotationId: String(c.annotationId ?? c.annotation_id ?? ''),
          projectId: String(c.projectId ?? c.project_id ?? ''),
          authorName: String(c.authorName ?? c.author_name ?? '成员'),
          authorRole: c.authorRole != null ? String(c.authorRole) : undefined,
          content: String(c.content ?? ''),
          createdAt: String(c.createdAt ?? c.created_at ?? ''),
        }))
      : [],
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeContractFormat(rawFormat?: string, specText?: string): 'json' | 'yaml' {
  const lower = (rawFormat ?? '').trim().toLowerCase();
  if (lower.includes('json')) return 'json';
  if (lower.includes('yaml') || lower.includes('yml')) return 'yaml';
  if ((specText ?? '').trim().startsWith('{')) return 'json';
  return 'yaml';
}

export function normalizeContract(raw: Record<string, unknown>): ApiContractItem {
  const title = String(raw.title ?? raw.name ?? '');
  const specText = String(raw.specText ?? raw.spec_text ?? raw.specContent ?? '');
  const format = normalizeContractFormat(String(raw.format ?? raw.specFormat ?? ''), specText);
  const rawPathsSummary = Array.isArray(raw.pathsSummary) ? raw.pathsSummary : [];
  const pathsSummary: ContractPathSummary[] = rawPathsSummary
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      method: String(item.method ?? 'GET'),
      path: String(item.path ?? '/'),
      ...(item.summary ? { summary: String(item.summary) } : {}),
    }));
  const paths =
    Array.isArray(raw.paths)
      ? raw.paths.map(String)
      : pathsSummary.map((p) => `${p.method} ${p.path}`);
  const statusRaw = String(raw.status ?? 'published');
  const status: 'draft' | 'published' | 'deprecated' =
    statusRaw === 'draft' || statusRaw === 'deprecated' ? statusRaw : 'published';
  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    requirementId:
      raw.requirementId != null
        ? String(raw.requirementId)
        : raw.requirement_id != null
          ? String(raw.requirement_id)
          : null,
    title,
    name: title,
    version: String(raw.version ?? '1.0.0'),
    status,
    format,
    specFormat: format,
    specText,
    specContent: specText,
    specHash: String(raw.specHash ?? ''),
    endpointCount: Number(raw.endpointCount ?? raw.endpoint_count ?? pathsSummary.length) || 0,
    pathsSummary,
    paths,
    alignment:
      raw.alignment && typeof raw.alignment === 'object'
        ? (raw.alignment as ContractAlignmentResult)
        : undefined,
    diff:
      raw.diff && typeof raw.diff === 'object' ? (raw.diff as ContractDiffResult) : undefined,
    acks: Array.isArray(raw.acks) ? (raw.acks as ContractAckItem[]) : [],
    createdAt: raw.createdAt != null ? String(raw.createdAt) : raw.created_at != null ? String(raw.created_at) : undefined,
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
  };
}

export function normalizeGuestLink(
  raw: Record<string, unknown>,
  extras?: { token?: string; sharePath?: string }
): GuestLinkItem {
  const token = extras?.token ?? String(raw.token ?? '');
  const sharePath = extras?.sharePath ?? String(raw.sharePath ?? (token ? `/guest/${token}` : ''));
  const rawWatermark = raw.watermark;
  const watermarkText =
    typeof rawWatermark === 'string'
      ? rawWatermark
      : typeof raw.watermarkText === 'string'
        ? raw.watermarkText
        : '';
  const watermark: boolean | string =
    typeof rawWatermark === 'string' ? rawWatermark : Boolean(rawWatermark);
  const scopeRaw = String(raw.scope ?? 'formal-review');
  const scope: 'internal-preview' | 'formal-review' =
    scopeRaw === 'internal-preview' ? 'internal-preview' : 'formal-review';
  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    token,
    label: raw.label != null ? String(raw.label) : undefined,
    scope,
    scopeType: raw.scopeType != null ? String(raw.scopeType) : raw.scope_type != null ? String(raw.scope_type) : undefined,
    scopeIds: Array.isArray(raw.scopeIds) ? raw.scopeIds.map(String) : undefined,
    sharePath,
    watermark,
    watermarkText: watermarkText || undefined,
    allowPrdDownload: raw.allowPrdDownload !== undefined ? Boolean(raw.allowPrdDownload) : undefined,
    hasPasscode: Boolean(raw.hasPasscode ?? raw.has_passcode ?? false),
    accessCount: Number(raw.accessCount ?? raw.access_count ?? 0) || 0,
    expiresAt: raw.expiresAt != null ? String(raw.expiresAt) : raw.expires_at != null ? String(raw.expires_at) : null,
    revokedAt: raw.revokedAt != null ? String(raw.revokedAt) : raw.revoked_at != null ? String(raw.revoked_at) : null,
    createdBy: String(raw.createdBy ?? raw.created_by ?? 'pm'),
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}


type ScopeMode = 'selected' | 'all';
type ScopeResponse = { projectIds: string[]; projectScopeMode?: ScopeMode };

export function workbenchScopeEditor(user: ScopeResponse) {
  const explicit = user.projectScopeMode === 'selected' || user.projectScopeMode === 'all';
  const mode = user.projectScopeMode ?? (user.projectIds.length ? 'selected' : 'all');
  function patch(next: ScopeMode, ids: string[]) {
    if (!explicit && next === 'selected' && !ids.length) return null;
    return { ...(explicit ? { projectScopeMode: next } : {}), projectIds: next === 'all' ? [] : ids };
  }
  return { mode, explicit, patch };
}
