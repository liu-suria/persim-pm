export interface CuratedSkillEntry {
  slug: string;
  name: string;
  title: string;
  stage: 'discovery' | 'prd' | 'prototype' | 'review' | 'delivery' | 'engineering';
  summary: string;
  license: string;
  sourceRepo: string;
  sourceUrl: string;
  tags: string[];
  bundledBody: boolean;
  /** Present only for MIT-licensed bundled L1 skills that ship with Persim PM. */
  body?: string;
}

export const CURATED_SKILLS_CATALOG: CuratedSkillEntry[] = [
  {
    slug: 'pm-critic',
    name: 'pm-critic',
    title: 'PRD 批判性评审官（PM Critic）',
    stage: 'prd',
    summary: '以严苛评审视角检查 PRD 的目标清晰度、异常流、状态机、权限边界与验收标准，输出可落地修改清单。',
    license: 'MIT',
    sourceRepo: 'persim-pm/builtin',
    sourceUrl: 'https://github.com/persim-pm/persim-pm',
    tags: ['prd', 'review', 'quality', 'acceptance'],
    bundledBody: true,
    body: `---
name: pm-critic
description: 批判性评审 PRD 质量、异常路径、权限矩阵与可验收标准
stage: prd
license: MIT
---

# PRD 批判性评审官（PM Critic）

## 目标
在进入原型绘制和研发排期前，系统性暴露 PRD 中的逻辑漏洞、隐含假设、边界缺失与不可测描述。

## 审查维度（逐项打分并给出修改建议）
1. **业务目标与非目标**：是否明确解决了谁的什么问题？是否写清本期不做什么（Out of Scope）？
2. **角色与权限矩阵**：是否列出每个角色的可见范围与可操作动作？受限角色（访客/受限成员）访问越界如何兜底？
3. **状态机与流转**：核心实体的每个状态是否定义了合法迁移路径、前置条件与终态？
4. **异常流与空态**：网络失败、并发冲突、空列表、超长文本、重复提交、权限变更如何处理？
5. **可验收标准（AC）**：每条核心需求是否至少具备 2 条可验证的 Given-When-Then 验收用例？

## 输出格式
- **P0 阻塞项**（必须补齐才可定稿）
- **P1 建议补齐**（影响研发理解或边界体验）
- **可直接粘贴回 PRD 的补丁段落**`,
  },
  {
    slug: 'impeccable-audit',
    name: 'impeccable-audit',
    title: 'Impeccable 界面与动效质量审计',
    stage: 'prototype',
    summary: '检查原型页面的视觉层级、留白节奏、端壳一致性、无障碍对比度与动效克制程度，消灭 AI 模板味。',
    license: 'MIT',
    sourceRepo: 'persim-pm/builtin',
    sourceUrl: 'https://github.com/persim-pm/persim-pm',
    tags: ['ui', 'design', 'prototype', 'a11y', 'motion'],
    bundledBody: true,
    body: `---
name: impeccable-audit
description: 审计原型页面的视觉层级、端壳一致性、对比度与交互反馈
stage: prototype
license: MIT
---

# Impeccable 界面与动效质量审计

## 审查清单
1. **端壳与结构一致**：页面是否遵循当前产品端的 AppShell 契约（固定侧栏/顶栏/底栏与主内容槽位）？
2. **信息密度与留白**：一屏内是否存在超过 3 个同等强度的主按钮？卡片嵌套是否超过 2 层？
3. **可读性与对比度**：正文与背景对比度 >= 4.5:1，数字列使用 \`tabular-nums\`，禁用无意义的模糊百分比。
4. **高频操作与破坏性防呆**：常用动作一键直达；删除/覆盖/归档等破坏性操作必须有二次确认与明确后果说明。
5. **交互态完备**：是否包含默认态、空态、加载态、错误态与表单校验提示？`,
  },
  {
    slug: 'deliver-release-notes',
    name: 'deliver-release-notes',
    title: '版本发布说明与操作手册编排',
    stage: 'delivery',
    summary: '将已定稿的需求与页面变更转化为面向客户、运营或研发的清晰发布说明与分步图文指引。',
    license: 'MIT',
    sourceRepo: 'persim-pm/builtin',
    sourceUrl: 'https://github.com/persim-pm/persim-pm',
    tags: ['release', 'manual', 'changelog', 'delivery'],
    bundledBody: true,
    body: `---
name: deliver-release-notes
description: 生成面向客户与业务方的版本更新日志与分步操作手册
stage: delivery
license: MIT
---

# 版本发布说明与操作手册编排

## 编写原则
1. **先说价值再说操作**：每个新功能先用一句话说明“解决了什么问题、谁会受益”。
2. **步骤具体可照做**：用 ① ② ③ 标出关键入口、按钮文案和预期结果，避免内部研发术语。
3. **配图红框对齐**：截图红框仅标注本步骤真正需要点击的 1~3 个核心区域。
4. **影响与回滚说明**：涉及历史数据迁移或权限变化的改动，单独用醒目提示块说明。`,
  },
  // Curated open-source ecosystem index entries (metadata-only searchable catalog; user imports SKILL.md on demand)
  {
    slug: 'discovery-interview-synthesis',
    name: 'discovery-interview-synthesis',
    title: '用户访谈洞察与 JTBD 提炼',
    stage: 'discovery',
    summary: '从原始用户访谈记录中提炼 Jobs-to-be-Done、痛点频次矩阵与机会点优先级。',
    license: 'Apache-2.0',
    sourceRepo: 'ecosystem/pm-skills',
    sourceUrl: 'https://github.com/persim-pm/persim-pm#skills-ecosystem',
    tags: ['discovery', 'jtbd', 'research'],
    bundledBody: false,
  },
  {
    slug: 'rice-prioritization',
    name: 'rice-prioritization',
    title: 'RICE / ICE 需求池优先级评估',
    stage: 'discovery',
    summary: '结合覆盖面、影响力、信心度与投入人日对 Backlog 需求进行量化排序并输出取舍理由。',
    license: 'MIT',
    sourceRepo: 'ecosystem/pm-skills',
    sourceUrl: 'https://github.com/persim-pm/persim-pm#skills-ecosystem',
    tags: ['backlog', 'prioritization', 'roadmap'],
    bundledBody: false,
  },
  {
    slug: 'openapi-contract-align',
    name: 'openapi-contract-align',
    title: 'PRD 字段与 OpenAPI 契约对齐',
    stage: 'engineering',
    summary: '核对 PRD 数据字段、枚举值与后端接口契约，提前暴露字段缺失、命名漂移与分页边界问题。',
    license: 'MIT',
    sourceRepo: 'ecosystem/dev-skills',
    sourceUrl: 'https://github.com/persim-pm/persim-pm#skills-ecosystem',
    tags: ['openapi', 'contract', 'engineering'],
    bundledBody: false,
  },
  {
    slug: 'qa-acceptance-generator',
    name: 'qa-acceptance-generator',
    title: 'Given-When-Then 验收用例生成',
    stage: 'review',
    summary: '基于定稿 PRD 与原型状态机自动拆解主路径、边界值、权限越界与异常恢复测试用例。',
    license: 'MIT',
    sourceRepo: 'ecosystem/qa-skills',
    sourceUrl: 'https://github.com/persim-pm/persim-pm#skills-ecosystem',
    tags: ['qa', 'acceptance', 'testing'],
    bundledBody: false,
  },
  {
    slug: 'post-release-retro',
    name: 'post-release-retro',
    title: '版本上线复盘与 KPI 归因',
    stage: 'delivery',
    summary: '对照版本发布前设定的北极星 KPI 与线上反馈，结构化输出达成结论、根因分析与下期 Backlog 行动项。',
    license: 'MIT',
    sourceRepo: 'ecosystem/pm-skills',
    sourceUrl: 'https://github.com/persim-pm/persim-pm#skills-ecosystem',
    tags: ['retrospective', 'kpi', 'analytics'],
    bundledBody: false,
  },
];
