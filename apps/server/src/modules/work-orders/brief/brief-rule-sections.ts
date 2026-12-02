import type { DatabaseSync } from 'node:sqlite';
import type { TaskRuleScene } from '@persim/shared';
import { projectGuardHints } from '../../knowledge/task-rules.js';

export interface BriefRuleSelection {
  totalEnabledCount: number;
  guardNotes: string[];
  offlineRules: Array<{ id: string; title: string; content: string }>;
}

export type BriefSection = string | { slot: 'guards' | 'rules' };
export interface BriefLayout {
  prefix?: string;
  sections: BriefSection[];
  stage: TaskRuleScene;
  standalone: boolean;
}

// Slots originate from the assembler, so headings or markers in user prose remain literal.
export function renderBriefLayout(db: DatabaseSync, project: string, layout: BriefLayout, selected: BriefRuleSelection) {
  const guards = projectGuardHints(db, project);
  const guardText = guards.length ? ['## 保存与验收检查', ...guards.map(g =>
    `- [${g.code}] ${g.title}（${g.targetType} / ${g.endpointKind} / ${g.severity}） ${g.fixHint}`)].join('\n') : '';
  const rules = selected.offlineRules.map(rule => `- **${rule.title}** (${rule.id})\n${rule.content}`);
  const ruleText = selected.totalEnabledCount ? [
    ...layout.standalone ? [] : ['## 3. Active Knowledge Rules · 本工单适用规则'], ...rules,
    ...selected.guardNotes.map(title => '- ' + title),
  ].join(layout.standalone ? '\n\n' : '\n') : '';
  return (layout.prefix ?? '') + layout.sections.map(section => typeof section === 'string' ? section : section.slot === 'guards' ? guardText : ruleText)
    .filter(Boolean).join(layout.standalone ? '\n\n' : '\n\n---\n\n');
}
