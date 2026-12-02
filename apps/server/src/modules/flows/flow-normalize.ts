import type { FlowEdgeType, FlowLayoutDirection, FlowNodeKind, FlowNodeRole } from '@persim/shared';

/** Stored flow values read back with safe defaults; shared by reading and writing flows. */
export const VALID_EDGE_TYPES = new Set<FlowEdgeType>(['main', 'branch', 'merge', 'loop_back']);

export function normalizeNodeKind(value: unknown): FlowNodeKind {
  if (value === 'entry' || value === 'decision') return value;
  return 'page';
}

export function normalizeLayoutDirection(value: unknown): FlowLayoutDirection {
  return value === 'vertical' ? 'vertical' : 'horizontal';
}

export function normalizeEdgeType(value: unknown): FlowEdgeType {
  if (typeof value === 'string' && VALID_EDGE_TYPES.has(value as FlowEdgeType)) {
    return value as FlowEdgeType;
  }
  return 'main';
}


export function normalizeNodeRole(value: unknown): FlowNodeRole {
  if (value === 'new' || value === 'modified' || value === 'reused') return value;
  return 'reused';
}

