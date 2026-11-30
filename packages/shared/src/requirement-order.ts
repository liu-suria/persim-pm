type RequirementListEntry = { pinned?: boolean; code?: unknown };

const requirementCodes = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Pinned requirements appear first, then larger codes. Equal codes keep the caller's original order. */
export function compareRequirementListOrder(a: RequirementListEntry, b: RequirementListEntry): number {
  const pinOrder = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
  return pinOrder || requirementCodes.compare(String(b.code || ''), String(a.code || ''));
}
