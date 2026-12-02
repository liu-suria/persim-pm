import type { DatabaseSync } from 'node:sqlite';
import type { GovernanceVocabulary, RiskFlagKey, RiskFlagVocabItem } from '@persim/shared';
import { peekProjectDictionaries } from '../project-config/dictionaries.js';
import type { RiskFlagMetaMap } from '@persim/shared';
import { parseRiskFlagsJson } from './model-dialects.js';

/**
 * v2.7.11: high-risk flags come from the project's `riskFlags` dictionary, so a project can
 * rename, recolour, disable or add flags, edit their deep-audit checklist and pick which model
 * tier a ticked flag routes to. Built-in defaults live in `DEFAULT_PROJECT_DICTIONARIES`.
 */
export function listProjectRiskFlags(db: DatabaseSync, projectId: string): RiskFlagVocabItem[] {
  return (peekProjectDictionaries(db, projectId).riskFlags ?? [])
    .filter(it => it.enabled !== false)
    .map(it => ({
      key: it.key,
      label: it.label,
      deepChecks: Array.isArray(it.deepChecks) ? [...it.deepChecks] : [],
      preferredPersona: it.preferredPersona ?? null
    }));
}

export function projectRiskFlagMeta(db: DatabaseSync, projectId: string): RiskFlagMetaMap {
  const out: RiskFlagMetaMap = {};
  for (const it of listProjectRiskFlags(db, projectId)) {
    out[it.key] = {
      label: it.label,
      badge: it.label,
      deepChecks: it.deepChecks,
      preferredPersona: it.preferredPersona
    };
  }
  return out;
}

/** Keeps only flags the project has enabled (write path). */
export function sanitizeProjectRiskFlags(db: DatabaseSync, projectId: string, input: unknown): RiskFlagKey[] {
  if (!Array.isArray(input)) return [];
  const allowed = listProjectRiskFlags(db, projectId).map(f => f.key);
  return parseRiskFlagsJson(JSON.stringify(input), allowed);
}

/**
 * Keeps flags the project dictionary still defines, enabled or not (copying a project). A flag
 * disabled at copy time stays on the requirement, so re-enabling it restores it like in the source.
 */
export function sanitizeDefinedRiskFlags(db: DatabaseSync, projectId: string, input: unknown): RiskFlagKey[] {
  if (!Array.isArray(input)) return [];
  const defined = (peekProjectDictionaries(db, projectId).riskFlags ?? []).map(f => f.key);
  return parseRiskFlagsJson(JSON.stringify(input), defined);
}

/** Stored flags filtered to the ones still enabled in the project dictionary (read path). */
export function activeProjectRiskFlags(db: DatabaseSync, projectId: string, raw?: string | null): RiskFlagKey[] {
  const allowed = new Set(listProjectRiskFlags(db, projectId).map(f => f.key));
  return parseRiskFlagsJson(raw).filter(k => allowed.has(k));
}

export const MODEL_PERSONA_VOCAB: GovernanceVocabulary['modelPersonas'] = [
  { key: 'auto', label: '自动推荐', bestFor: '按任务类型、高风险标签与页面数量自动选择' },
  { key: 'claude', label: 'Claude 审美与统筹主控档', bestFor: '高保真原型、主视觉、端到端拆解' },
  { key: 'gemini', label: 'Gemini 军师顾问档', bestFor: '头脑风暴、独立对照方案、界面微文案润色' },
  { key: 'codex', label: 'GPT / Codex 严谨铁军档', bestFor: '接口契约、状态机、计费与权限、上线前审查' }
];

export function buildGovernanceVocabulary(db: DatabaseSync, projectId: string): GovernanceVocabulary {
  return {
    riskFlags: listProjectRiskFlags(db, projectId),
    modelPersonas: MODEL_PERSONA_VOCAB,
    siblingCheckStatuses: [
      { key: 'pending', label: '待核对' },
      { key: 'checked', label: '已同步修改' },
      { key: 'not_applicable', label: '无需改动（附一句原因）' }
    ],
    circuitBreakerActions: [
      { key: 'force_pass_with_todo', label: '带建议通过，次要问题转待办' },
      { key: 'final_locked_rework', label: '给出明确改法，再修最后一轮' },
      { key: 'switch_persona', label: '换模型档位重新派发' }
    ]
  };
}
