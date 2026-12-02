/** Workbench account roles and the role groups that route policies and domain checks share. */
export type WorkbenchRole = 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';

/** May create and edit development contracts. */
export const CONTRACT_EDITORS: readonly WorkbenchRole[] = ['admin', 'pm', 'dev'];
/** May change project configuration. */
export const CONFIG_ADMINS: readonly WorkbenchRole[] = ['admin', 'pm'];
