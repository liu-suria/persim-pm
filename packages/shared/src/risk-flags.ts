import type { BuiltinRiskFlagKey } from './types.js';

export interface RiskFlagMetaEntry {
  label: string;
  badge: string;
  deepChecks: string[];
  preferredPersona?: 'claude' | 'codex' | 'gemini' | null;
}

/** Risk flag key → display + deep-audit meta. Project dictionaries produce the same shape. */
export type RiskFlagMetaMap = Record<string, RiskFlagMetaEntry>;

/** Built-in defaults (seed for the project `riskFlags` dictionary). */
export const RISK_FLAG_META: Record<BuiltinRiskFlagKey, RiskFlagMetaEntry> = {
  financial: {
    label: '资损与计费计算',
    badge: '💰 资损计费',
    deepChecks: [
      '金额单位（元/分）、小数位精度与舍入规则（四舍五入 vs 只舍不入）必须显式写死并举例验算',
      '优惠叠加、退款逆向退回、并发重复提交幂等令牌（Idempotency）必须逐一覆盖',
      '账单明细汇总公式必须保证「分项之和 === 总额」，严禁前端浮点直算'
    ]
  },
  auth_permission: {
    label: '权限与数据隔离',
    badge: '🔐 权限隔离',
    deepChecks: [
      '明确各角色及租户/门店/个人的数据可见范围，接口层必须校验归属权防止越权直连（IDOR）',
      '无权限操作态（隐藏按钮 vs 置灰提示原因）与登录态失效跳回逻辑必须完整定义'
    ]
  },
  external_notify: {
    label: '对外通知与触达',
    badge: '📢 对外触达',
    deepChecks: [
      '明确短信/企微/订阅消息的触发时机、接收人范围、免打扰时段与同事件防骚扰频控',
      '群发或全量推送动作必须具备二次确认弹窗（含预计触达人数预览）与撤回/熔断机制'
    ]
  },
  destructive_state: {
    label: '不可逆状态/数据变更',
    badge: '⚠️ 不可逆变更',
    deepChecks: [
      '删除、作废、解绑、批量状态扭转必须说明前置拦截条件（如存在未完结订单禁止注销）',
      '必须提供高危二次确认文案及审计操作留痕说明'
    ]
  }
};
