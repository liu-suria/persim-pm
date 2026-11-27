/** Skills library: prompt-role catalogue, category badges and the sample PRD used by the playground. */
import { api } from '../../lib/api';

export const SAMPLE_PRD = `# 扫码售后报修单

## 1. 背景与目标（JTBD）
当门店客户遇到设备故障时，希望通过扫码 30 秒提交报修并实时看到师傅进度，将人工客服咨询量下降 30%。

## 2. 核心业务流程
1. 客户扫码自动带出门店与设备编号
2. 上传故障照片并提交报修单
3. 师傅端抢单/接单并上门拍照验收

## 3. 角色与权限矩阵
- 客户：仅可查看和提交本人报修单，无权限查看其他门店数据
- 师傅：可接单与上传完工照片

## 4. 关键状态与异常边界
- 空态：无报修记录时展示空态引导卡片
- 加载态：提交按钮进入 loading 禁用态防止重复点击
- 报错态：网络超时或接口失败提示重试
- 并发与幂等：工单提交携带防重令牌，避免多人同时接单冲突，描述超长拦截

## 5. 共享字段与口径约定
- 报修单号固定 14 位，维修费用字段单位统一为「分」

## 6. 不在范围（首期不做）
- 首期不做在线支付分账与历史 Excel 迁移

## 7. 验收标准
- 端到端 3 步流程可走通，异常态与权限边界全部通过测试`;

export const CATEGORY_LABELS: Record<string, { label: string; cls: string }> = {
  rule: { label: '执行规则', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  skill: { label: '产品技能', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  template: { label: '标准模板', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

export interface PromptRoleMeta {
  id: string;
  label: string;
  aliases: string[];
  cls: string;
}

export const PROMPT_ROLES: PromptRoleMeta[] = [
  {
    id: 'product',
    label: '产品规划 / 策略',
    aliases: ['product', 'planning', 'product_planning', 'product-planning', 'plan', 'pm_planning', '产品规划'],
    cls: 'bg-brand-soft text-brand-ink border-brand-border',
  },
  {
    id: 'prd',
    label: 'PRD 编写',
    aliases: ['prd', 'prd_writing', 'prd-writing', 'prd_writer', 'prd_author', 'PRD 编写'],
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    id: 'prototype',
    label: '原型生成',
    aliases: ['prototype', 'prototype_generation', 'prototype-generation', 'proto', 'ui_prototype', '原型生成'],
    cls: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  {
    id: 'rework',
    label: '返工精修',
    aliases: ['rework', 'rework_refinement', 'rework-refinement', 'polish', 'refine', '返工精修'],
    cls: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  {
    id: 'frontend',
    label: '前端开发',
    aliases: ['frontend', 'frontend_dev', 'frontend-dev', 'fe', '前端开发'],
    cls: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  {
    id: 'backend',
    label: '后端接口',
    aliases: ['backend', 'backend_api', 'backend-api', 'be', 'api', '后端接口'],
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    id: 'qa',
    label: '测试 QA',
    aliases: ['qa', 'test', 'testing', '测试', '测试 QA'],
    cls: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',
  },
  {
    id: 'research',
    label: '调研分析',
    aliases: ['research', 'research_analysis', 'research-analysis', 'analysis', '调研分析'],
    cls: 'bg-violet-50 text-violet-700 border-violet-200',
  },
];

export function resolvePromptRole(rawRole: string): PromptRoleMeta {
  const normalized = (rawRole || '').trim().toLowerCase();
  const matched = PROMPT_ROLES.find(
    (r) => r.id === normalized || r.aliases.some((alias) => alias.toLowerCase() === normalized)
  );
  if (matched) return matched;
  return {
    id: normalized || 'other',
    label: rawRole || '通用提示词',
    aliases: [],
    cls: 'bg-stone-100 text-stone-700 border-stone-200',
  };
}

export function categoryBadge(cat: string) {
  return CATEGORY_LABELS[cat] ?? { label: cat || '通用规则', cls: 'bg-stone-100 text-stone-700 border-stone-200' };
}

export function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
