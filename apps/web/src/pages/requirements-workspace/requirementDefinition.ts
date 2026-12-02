export interface RequirementDefinition {
  background: string;
  goal: string;
  metrics: string[];
  targetUsers: string[];
  inScope: string;
  outOfScope: string;
  acceptance: string[];
}

export const EMPTY_REQUIREMENT_DEFINITION: RequirementDefinition = {
  background: '',
  goal: '',
  metrics: [],
  targetUsers: [],
  inScope: '',
  outOfScope: '',
  acceptance: [],
};

/** List fields typed as text: split on line breaks, commas, 、 and semicolons; keeps 1,000 whole. */
export function splitTokens(text: string): string[] {
  return text
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1\uE000')
    .split(/[\n,，、;；]+/)
    .map(s => s.replace(/\uE000/g, ',').trim())
    .filter(Boolean);
}

/** Acceptance criteria typed as text: one per line, list markers removed. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(s => s.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, '').trim())
    .filter(Boolean);
}

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  return typeof value === 'string' ? splitTokens(value) : [];
}

function toLineList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  return typeof value === 'string' ? splitLines(value) : [];
}

/** The requirement form's text fields. */
export type RequirementFormFields = {
  title: string;
  summary: string;
  background: string;
  goal: string;
  targetUsersText: string;
  metricsText: string;
  inScope: string;
  outOfScope: string;
  acceptanceText: string;
};

/** The one mapping from a stored definition to the form's text fields (and its list separators). */
export function definitionToFields(def: RequirementDefinition, title: string, summary: string): RequirementFormFields {
  return {
    title,
    summary,
    background: def.background,
    goal: def.goal,
    targetUsersText: def.targetUsers.join('、'),
    metricsText: def.metrics.join('，'),
    inScope: def.inScope,
    outOfScope: def.outOfScope,
    acceptanceText: def.acceptance.join('\n'),
  };
}

/** The one mapping back from the form's text fields to a definition. */
export function fieldsToDefinition(fields: Omit<RequirementFormFields, 'title' | 'summary'>): RequirementDefinition {
  return {
    background: fields.background.trim(),
    goal: fields.goal.trim(),
    targetUsers: splitTokens(fields.targetUsersText),
    metrics: splitTokens(fields.metricsText),
    inScope: fields.inScope.trim(),
    outOfScope: fields.outOfScope.trim(),
    acceptance: splitLines(fields.acceptanceText),
  };
}

export function parseRequirementDefinition(
  jtbdJson: string | null | undefined
): RequirementDefinition {
  if (!jtbdJson || !jtbdJson.trim()) return { ...EMPTY_REQUIREMENT_DEFINITION };
  try {
    const raw = JSON.parse(jtbdJson);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ...EMPTY_REQUIREMENT_DEFINITION };
    }
    const obj = raw as Record<string, unknown>;
    return {
      background: typeof obj.background === 'string' ? obj.background.trim() : '',
      goal: typeof obj.goal === 'string' ? obj.goal.trim() : '',
      metrics: toStringList(obj.metrics),
      targetUsers: toStringList(obj.targetUsers),
      inScope: typeof obj.inScope === 'string' ? obj.inScope.trim() : '',
      outOfScope: typeof obj.outOfScope === 'string' ? obj.outOfScope.trim() : '',
      acceptance: toLineList(obj.acceptance),
    };
  } catch {
    return { ...EMPTY_REQUIREMENT_DEFINITION };
  }
}

export function hasRequirementDefinition(def: RequirementDefinition): boolean {
  return Boolean(
    def.background ||
      def.goal ||
      def.metrics.length > 0 ||
      def.targetUsers.length > 0 ||
      def.inScope ||
      def.outOfScope ||
      def.acceptance.length > 0
  );
}

export function serializeRequirementDefinition(
  def: RequirementDefinition,
  prevJtbdJson?: string | null
): string | null {
  let base: Record<string, unknown> = {};
  if (prevJtbdJson && prevJtbdJson.trim()) {
    try {
      const parsed = JSON.parse(prevJtbdJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      base = {};
    }
  }

  const next: Record<string, unknown> = { ...base };
  const setOrDelete = (key: string, val: string | string[]) => {
    if (Array.isArray(val)) {
      if (val.length > 0) next[key] = val;
      else delete next[key];
    } else if (val.trim()) {
      next[key] = val.trim();
    } else {
      delete next[key];
    }
  };

  setOrDelete('background', def.background);
  setOrDelete('goal', def.goal);
  setOrDelete('metrics', def.metrics);
  setOrDelete('targetUsers', def.targetUsers);
  setOrDelete('inScope', def.inScope);
  setOrDelete('outOfScope', def.outOfScope);
  setOrDelete('acceptance', def.acceptance);

  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}
