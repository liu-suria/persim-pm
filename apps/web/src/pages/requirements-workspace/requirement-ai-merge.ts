import type { RequirementFormFields } from './requirementDefinition';

export type RequirementFieldKey = keyof RequirementFormFields;
export type RequirementAiMode = 'fill_empty' | 'polish_all' | 'from_prd';
/** Per field: what it held before AI first changed it, and what AI last wrote there. */
export type AiAppliedFields = ReadonlyMap<RequirementFieldKey, { before: string; applied: string }>;

const FIELD_ORDER: RequirementFieldKey[] = [
  'title', 'summary', 'background', 'goal', 'targetUsersText', 'metricsText', 'inScope', 'outOfScope', 'acceptanceText',
];

/**
 * How an AI proposal lands in the requirement form:
 * - a field the user changed while AI was running keeps the user's text;
 * - "fill empty" leaves filled fields alone, and the title is only rewritten by "polish all";
 * - blank proposals and proposals equal to the current text change nothing;
 * - each changed field remembers its value from before AI first touched it, unless the user edited
 *   it after an earlier run, in which case that edit becomes the value to return to.
 */
export function mergeAiProposal(
  mode: RequirementAiMode,
  sent: RequirementFormFields,
  live: RequirementFormFields,
  proposed: Partial<RequirementFormFields>,
  applied: AiAppliedFields,
): { updates: Partial<RequirementFormFields>; changed: RequirementFieldKey[]; applied: Map<RequirementFieldKey, { before: string; applied: string }> } {
  const nextApplied = new Map(applied);
  const updates: Partial<RequirementFormFields> = {};
  const changed: RequirementFieldKey[] = [];
  for (const key of FIELD_ORDER) {
    const value = proposed[key]?.trim();
    if (!value) continue;
    if (live[key] !== sent[key]) continue;
    const protect = key === 'title' ? mode !== 'polish_all' : mode === 'fill_empty';
    if (protect && live[key].trim()) continue;
    if (value === live[key].trim()) continue;
    const previous = applied.get(key);
    nextApplied.set(key, { before: previous && live[key] === previous.applied ? previous.before : live[key], applied: value });
    updates[key] = value;
    changed.push(key);
  }
  return { updates, changed, applied: nextApplied };
}
