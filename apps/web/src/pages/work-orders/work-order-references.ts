/**
 * Which requirements and pages a new work order links as read-only references, and which reference
 * requirements are expanded in the picker. Pure: the dialog keeps one selection value and replaces it.
 *
 * A requirement is linked as a reference whenever one of its pages is, except the requirement the order
 * modifies ("existing" scene): its pages narrow the change instead.
 */
export type CollabScene = 'new' | 'existing' | 'project_tidy';

export interface ReferenceSelection {
  requirementIds: string[];
  pageIds: string[];
  expandedIds: string[];
}

export interface ReferenceContext {
  pages: ReadonlyArray<{ id: string; requirementId?: string | null }>;
  scene: CollabScene;
  targetReqId: string;
}

export function referenceSelection(pageIds: string[] = []): ReferenceSelection {
  return { requirementIds: [], pageIds, expandedIds: [] };
}

const pagesOf = (ctx: ReferenceContext, reqId: string) => ctx.pages.filter(p => p.requirementId === reqId);
const isReference = (ctx: ReferenceContext, reqId: string) => !(ctx.scene === 'existing' && reqId === ctx.targetReqId);
const withRequirement = (ids: string[], reqId: string) => (ids.includes(reqId) ? ids : [...ids, reqId]);

export function toggleReferenceRequirement(sel: ReferenceSelection, ctx: ReferenceContext, reqId: string): ReferenceSelection {
  if (sel.requirementIds.includes(reqId)) {
    const dropped = new Set(pagesOf(ctx, reqId).map(p => p.id));
    return { ...sel, requirementIds: sel.requirementIds.filter(id => id !== reqId), pageIds: sel.pageIds.filter(id => !dropped.has(id)) };
  }
  return { ...sel, requirementIds: [...sel.requirementIds, reqId], expandedIds: withRequirement(sel.expandedIds, reqId) };
}

export function toggleReferencePage(sel: ReferenceSelection, ctx: ReferenceContext, pageId: string, ownerReqId?: string): ReferenceSelection {
  if (sel.pageIds.includes(pageId)) return { ...sel, pageIds: sel.pageIds.filter(id => id !== pageId) };
  const requirementIds = ownerReqId && isReference(ctx, ownerReqId) ? withRequirement(sel.requirementIds, ownerReqId) : sel.requirementIds;
  return { ...sel, requirementIds, pageIds: [...sel.pageIds, pageId] };
}

export function allReferencePagesSelected(sel: ReferenceSelection, ctx: ReferenceContext, reqId: string): boolean {
  return pagesOf(ctx, reqId).every(p => sel.pageIds.includes(p.id));
}

export function toggleAllReferencePages(sel: ReferenceSelection, ctx: ReferenceContext, reqId: string): ReferenceSelection {
  const reqPages = pagesOf(ctx, reqId);
  if (reqPages.length === 0) return sel;
  if (allReferencePagesSelected(sel, ctx, reqId)) {
    const dropped = new Set(reqPages.map(p => p.id));
    return { ...sel, pageIds: sel.pageIds.filter(id => !dropped.has(id)) };
  }
  return {
    ...sel,
    pageIds: Array.from(new Set([...sel.pageIds, ...reqPages.map(p => p.id)])),
    requirementIds: isReference(ctx, reqId) ? withRequirement(sel.requirementIds, reqId) : sel.requirementIds,
  };
}

export function toggleReferenceExpanded(sel: ReferenceSelection, reqId: string): ReferenceSelection {
  const expandedIds = sel.expandedIds.includes(reqId) ? sel.expandedIds.filter(id => id !== reqId) : [...sel.expandedIds, reqId];
  return { ...sel, expandedIds };
}

/**
 * Switching the modified requirement from `from` to `to`: pages picked from `from` are dropped, and
 * `to` stops being a reference (its picked pages now narrow the change instead).
 */
export function retargetReferences(sel: ReferenceSelection, ctx: Pick<ReferenceContext, 'pages'>, from: string, to: string): ReferenceSelection {
  return {
    ...sel,
    requirementIds: sel.requirementIds.filter(id => id !== to),
    pageIds: sel.pageIds.filter(pid => {
      const page = ctx.pages.find(p => p.id === pid);
      return Boolean(page) && page!.requirementId !== from;
    }),
  };
}

/** The reference requirements a work order is submitted with: never the requirement it modifies. */
export function submittedReferenceRequirementIds(sel: ReferenceSelection, ctx: Pick<ReferenceContext, 'scene' | 'targetReqId'>): string[] {
  return ctx.scene === 'existing' ? sel.requirementIds.filter(id => id !== ctx.targetReqId) : sel.requirementIds;
}
