import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import { errorText } from '@persim/shared';
import { api } from '../../lib/api';
import { useElapsedSeconds } from '../../hooks/useElapsedSeconds';
import { definitionToFields, fieldsToDefinition } from './requirementDefinition';
import { mergeAiProposal, type RequirementAiMode, type RequirementFieldKey } from './requirement-ai-merge';

type FieldSnapshot = Record<RequirementFieldKey, string>;

export type AiRunOverrides = Partial<FieldSnapshot> & {
  /** The idea to send instead of the typed one (an automatic run on a freshly opened form sends none). */
  idea?: string;
  requirementId?: string;
  docMode?: 'prd' | 'quick_spec';
  endpointIds?: string[];
};

/**
 * The requirement form's built-in AI: runs a mode against the current fields, merges the proposal
 * without overwriting what the person typed meanwhile (`mergeAiProposal`), remembers what each field
 * held before so single fields or the whole run can be undone, and drops replies from a closed or
 * switched form (`sessionRef`) or a superseded run.
 */
export function useRequirementAiCopilot(opts: {
  projectId: string;
  requirementId?: string;
  fields: FieldSnapshot;
  liveRef: MutableRefObject<FieldSnapshot>;
  setField: (key: RequirementFieldKey, value: string) => void;
  docMode: 'prd' | 'quick_spec';
  endpointIds: string[];
  sessionRef: MutableRefObject<number>;
}) {
  const { projectId, requirementId, fields, liveRef, setField, docMode, endpointIds, sessionRef } = opts;
  const [idea, setIdea] = useState('');
  const [includeSpecs, setIncludeSpecs] = useState(true);
  const [includeRules, setIncludeRules] = useState(true);
  const [includePages, setIncludePages] = useState(true);
  const [loading, setLoading] = useState(false);
  const elapsedSec = useElapsedSeconds(loading);
  const [activeMode, setActiveMode] = useState<RequirementAiMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [changed, setChanged] = useState<Set<RequirementFieldKey>>(new Set());
  const [snapshot, setSnapshot] = useState<FieldSnapshot | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  const seqRef = useRef(0);
  // Per field: what it held before AI first touched it, and what AI last wrote.
  const appliedRef = useRef<Map<RequirementFieldKey, { before: string; applied: string }>>(new Map());

  /** Back to a fresh form: forgets the run, its undo history and any reply still in flight. */
  const reset = useCallback(() => {
    seqRef.current += 1;
    appliedRef.current = new Map();
    setIdea('');
    setError(null);
    setModel(null);
    setChanged(new Set());
    setSnapshot(null);
    setQuestions([]);
    setLoading(false);
    setActiveMode(null);
  }, []);

  /** Saving: a reply that arrives afterwards is ignored. */
  const stop = useCallback(() => {
    seqRef.current += 1;
    setLoading(false);
    setActiveMode(null);
  }, []);

  const run = useCallback(async (runMode: RequirementAiMode, overrides?: AiRunOverrides) => {
    if (!projectId) return;
    const cur: FieldSnapshot = { ...fields };
    for (const key of Object.keys(cur) as RequirementFieldKey[]) {
      const value = overrides?.[key];
      if (value !== undefined) cur[key] = value;
    }
    const reqId = overrides?.requirementId ?? requirementId;
    const runIdea = (overrides?.idea ?? idea).trim();
    const definitionKeys: RequirementFieldKey[] = ['summary', 'background', 'goal', 'targetUsersText', 'metricsText', 'inScope', 'outOfScope', 'acceptanceText'];
    if (runMode === 'fill_empty' && definitionKeys.every(key => cur[key].trim())) {
      setError('当前 8 项结构化定义均已填写，如需整体优化请点击「全面梳理润色」或清空目标字段后再补全');
      return;
    }
    if (runMode !== 'from_prd' && !runIdea && !reqId &&
      !(['title', 'summary', 'background', 'goal', 'inScope'] as RequirementFieldKey[]).some(key => cur[key].trim())) {
      setError('请先输入需求标题或几句想法，再点击内置 AI 完善');
      return;
    }

    const session = sessionRef.current;
    const seq = ++seqRef.current;
    const stale = () => session !== sessionRef.current || seq !== seqRef.current;
    setLoading(true);
    setActiveMode(runMode);
    setError(null);
    try {
      const res = await api.polishRequirementDefinition(projectId, {
        mode: runMode,
        requirementId: reqId,
        idea: runIdea || undefined,
        title: cur.title.trim(),
        summary: cur.summary.trim(),
        docMode: overrides?.docMode ?? docMode,
        endpointIds: overrides?.endpointIds ?? endpointIds,
        currentDefinition: fieldsToDefinition(cur),
        includeSpecs,
        includeRules,
        includePages,
      });
      // The form was closed, switched to another requirement, saved, or a newer run started.
      if (stale()) return;
      const nextDef = res.definition;
      // Empty suggestions leave the field as it is.
      const proposed: Partial<FieldSnapshot> = Object.fromEntries(
        Object.entries(definitionToFields(nextDef, nextDef.suggestedTitle || '', nextDef.summary || ''))
          .map(([key, value]) => [key, value || undefined]),
      );
      setSnapshot(prev => prev ?? { ...cur });
      const merged = mergeAiProposal(runMode, cur, liveRef.current, proposed, appliedRef.current);
      appliedRef.current = merged.applied;
      for (const key of merged.changed) setField(key, merged.updates[key]!);
      setChanged(prev => new Set([...prev, ...merged.changed]));
      setModel(res.model || '内置 AI');
      setQuestions(Array.isArray(res.missingQuestions) ? res.missingQuestions : []);
    } catch (err) {
      if (stale()) return;
      setError(errorText(err, '调用内置 AI 失败，请稍后重试'));
    } finally {
      if (!stale()) {
        setLoading(false);
        setActiveMode(null);
      }
    }
  }, [projectId, requirementId, fields, liveRef, setField, docMode, endpointIds, sessionRef, idea, includeSpecs, includeRules, includePages]);

  // Restore a field only if it still holds what AI wrote; later manual edits are kept.
  const revertField = (key: RequirementFieldKey) => {
    const entry = appliedRef.current.get(key);
    appliedRef.current.delete(key);
    if (entry && liveRef.current[key] === entry.applied) setField(key, entry.before);
  };

  const undoField = (key: RequirementFieldKey) => {
    revertField(key);
    const next = new Set(changed);
    next.delete(key);
    setChanged(next);
    if (next.size === 0) {
      setModel(null);
      setQuestions([]);
    }
  };

  const undoAll = () => {
    for (const key of [...appliedRef.current.keys()]) revertField(key);
    setSnapshot(null);
    setChanged(new Set());
    setModel(null);
    setQuestions([]);
  };

  return {
    idea, setIdea, includeSpecs, setIncludeSpecs, includeRules, setIncludeRules, includePages, setIncludePages,
    loading, elapsedSec, activeMode, error, model, changed, snapshot, questions,
    run, undoField, undoAll, reset, stop,
  };
}

export type RequirementAiCopilot = ReturnType<typeof useRequirementAiCopilot>;
