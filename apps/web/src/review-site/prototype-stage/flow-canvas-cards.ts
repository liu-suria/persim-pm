import type { RequirementFlowEdge } from '@persim/shared';
import type { ResolvedFlowJump } from './flow-links';
import type { FlowchartNodeLayout } from './flow-dag-layout';

/** The page card drawn last (by row, then column); the flow's trailing next-flow jumps hang off it. */
export function findFinalPageNodeId(nodes: FlowchartNodeLayout[]): string | null {
  const last = nodes
    .filter(n => n.kind === 'page')
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .pop();
  return last?.node.id ?? null;
}

/** Explicit cross-flow jumps shown on a page card, one per target flow. */
export function collectCardJumps(
  nodeJumps: ResolvedFlowJump[] | undefined,
  trailingNextFlows: ResolvedFlowJump[] | undefined,
  isFinalPage: boolean,
): ResolvedFlowJump[] {
  return [...(nodeJumps ?? []), ...(isFinalPage ? (trailingNextFlows ?? []) : [])]
    .filter(j => j.source === 'explicit')
    .filter((j, idx, arr) => arr.findIndex(x => x.targetFlow.id === j.targetFlow.id) === idx);
}

/** Words to look for inside the screen to find the button a jump starts from. */
export function portalTargetKeywords(triggerLabel: string): string[] {
  const raw = (triggerLabel || '').replace(/[›>→]/g, '').trim();
  const parts = raw
    .split(/[·・\-\s/]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2);
  return [...new Set([raw, ...parts].filter(Boolean))];
}

/** Pin position inside a screen as percentages, kept 2% clear of the edges; null for a zero-sized box. */
export function pinPercentInRect(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { xPct: number; yPct: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const xPct = Math.min(98, Math.max(2, ((clientX - rect.left) / rect.width) * 100));
  const yPct = Math.min(98, Math.max(2, ((clientY - rect.top) / rect.height) * 100));
  return { xPct, yPct };
}

/** Text of the pill on an edge: its condition and trigger, or the merge / loop-back default. */
export function edgeLabelText(edge: Pick<RequirementFlowEdge, 'conditionLabel' | 'triggerLabel' | 'edgeType'>): string {
  const rawText = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
  if (rawText) return rawText;
  if (edge.edgeType === 'merge') return '合流';
  if (edge.edgeType === 'loop_back') return '返回';
  return '';
}
