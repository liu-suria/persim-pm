/**
 * Workbench account roles and the role groups that route policies, domain checks and the UI share.
 * Project member roles (review site) are a different list but reuse the names admin and pm, so the
 * manager checks below apply to both. Comparisons are exact: normalize case before asking.
 */
export const WORKBENCH_ROLES = ['admin', 'pm', 'designer', 'dev', 'reviewer'] as const;
export type WorkbenchUserRole = (typeof WORKBENCH_ROLES)[number];

/** Project managers: change configuration, triage review comments, decide on work orders. */
export const CONFIG_ADMINS: readonly WorkbenchUserRole[] = ['admin', 'pm'];
/** May edit the product itself: flows, page drafts, QA cases, endpoint branding, UI libraries. */
export const PRODUCT_EDITORS: readonly WorkbenchUserRole[] = ['admin', 'pm', 'designer'];
/** Development collaboration: may read and edit contracts and see dev issues. */
export const CONTRACT_EDITORS: readonly WorkbenchUserRole[] = ['admin', 'pm', 'dev'];

const has = (group: readonly string[], role: string | null | undefined) => typeof role === 'string' && group.includes(role);

export function isConfigAdmin(role: string | null | undefined): boolean {
  return has(CONFIG_ADMINS, role);
}

export function isProductEditor(role: string | null | undefined): boolean {
  return has(PRODUCT_EDITORS, role);
}

export function isContractEditor(role: string | null | undefined): boolean {
  return has(CONTRACT_EDITORS, role);
}

export function isWorkbenchRole(role: unknown): role is WorkbenchUserRole {
  return typeof role === 'string' && has(WORKBENCH_ROLES, role);
}
