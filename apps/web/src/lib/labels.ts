/**
 * v2.14.4 one place for the Chinese names people see for stored enum codes (E02 / B05).
 * Unknown or custom codes fall back to the code itself, so new values still render.
 */
export const ENDPOINT_KIND_LABELS: Record<string, string> = {
  mobile: '移动端 App',
  miniprogram: '小程序',
  h5: 'H5 移动网页',
  desktop: '桌面 Web 后台',
  tablet: '平板/大屏',
};

export function endpointKindLabel(kind: string | null | undefined): string {
  if (!kind) return '';
  return ENDPOINT_KIND_LABELS[kind] ?? kind;
}

/** Prompt template roles (same names as the 产品方法库 role catalog). */
export const PROMPT_ROLE_LABELS: Record<string, string> = {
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
