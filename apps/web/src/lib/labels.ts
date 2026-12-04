import { isEndpointKind, isWorkbenchRole, type KnownEndpointKind, type WorkbenchUserRole } from '@persim/shared';
/**
 * v2.14.4 one place for the Chinese names people see for stored enum codes (E02 / B05).
 * Unknown or custom codes fall back to the code itself, so new values still render.
 */
const ENDPOINT_KIND_LABELS: Record<KnownEndpointKind, string> = {
  mobile: '移动端 App',
  miniprogram: '小程序',
  h5: 'H5 移动网页',
  desktop: '桌面 Web 后台',
  tablet: '平板端',
  car_hmi: '车机横屏',
  pos: 'POS 收银屏',
  dashboard: '大屏看板',
  iot_screen: '智能硬件屏',
};

/** Development tracks of dev tokens and review dev prompts. */
const DEV_TRACK_LABELS: Record<string, string> = {
  frontend: '前端',
  backend: '后端',
  fullstack: '全栈',
  product: '产品',
};

export function devTrackLabel(track: string | null | undefined): string {
  if (!track) return DEV_TRACK_LABELS.fullstack!;
  return DEV_TRACK_LABELS[track] ?? track;
}

export function endpointKindLabel(kind: string | null | undefined): string {
  if (!kind) return '';
  return isEndpointKind(kind) ? ENDPOINT_KIND_LABELS[kind] : kind;
}

/** Prompt template roles (same names as the 产品方法库 role catalog). */
const PROMPT_ROLE_LABELS: Record<string, string> = {
  product: '产品规划 / 策略',
  prd: 'PRD 编写',
  prototype: '原型生成',
  rework: '返工精修',
  frontend: '前端开发',
  backend: '后端接口',
  qa: '测试 QA',
};

export function promptRoleLabel(role: string | null | undefined): string {
  if (!role) return '';
  return PROMPT_ROLE_LABELS[role] ?? role;
}

/**
 * Two role vocabularies, each named once. Workbench accounts (who operates the workbench) and
 * project members (who reviews on the review site) are different lists that share a few codes.
 */
const WORKBENCH_ROLE_LABELS: Record<WorkbenchUserRole, string> = {
  admin: '管理员',
  pm: '产品经理',
  designer: '设计师',
  dev: '研发',
  reviewer: '评审员',
};

export function workbenchRoleLabel(role: string | null | undefined): string {
  if (!role) return '';
  return isWorkbenchRole(role) ? WORKBENCH_ROLE_LABELS[role] : role;
}

/** Built-in project member roles; a project's custom roles carry their own labels. */
const MEMBER_ROLE_LABELS: Record<string, string> = {
  admin: '项目管理员',
  pm: '产品经理',
  designer: 'UI/UX 设计师',
  fullstack: '全栈研发',
  frontend: '前端研发',
  backend: '后端研发',
  qa: '测试工程师',
  customer: '客户 / 业务方',
  dev: '全栈研发',
};

export function memberRoleLabel(role: string | null | undefined): string {
  if (!role) return '';
  return MEMBER_ROLE_LABELS[role.toLowerCase()] ?? role;
}
