import type { DatabaseSync } from 'node:sqlite';
import { untrustedMaterial } from '../../utils/untrusted-material.js';
import { listActorCapabilities, listDomainEntities, listProjectAdrs } from './registry.js';

export interface CompileArchitectureBriefOptions {
  endpointIds?: string[];
  requirementIds?: string[];
  authorized?: boolean;
}

const MAX_CODEPOINTS = 210;
const HEADING = '架构约束：';
const POINTER = '详情调用 get_project_architecture';

function cpLength(text: string): number {
  return Array.from(text).length;
}

function cleanSnippet(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/**
 * Compiles a compact architecture constraint block (<= 210 Unicode codepoints after escaping,
 * including heading, `untrustedMaterial` wrapper, and trusted `get_project_architecture` pointer).
 * Returns `null` when unauthorized or when the project has no entities, accepted ADRs, or capabilities.
 */
export function compileArchitectureBriefContext(
  db: DatabaseSync,
  projectId: string,
  opts: CompileArchitectureBriefOptions = {}
): string | null {
  if (opts.authorized === false) return null;

  const targetEndpoints = new Set((opts.endpointIds ?? []).filter(Boolean));
  const targetReqs = new Set((opts.requirementIds ?? []).filter(Boolean));

  const entities = listDomainEntities(db, projectId);
  const acceptedAdrs = listProjectAdrs(db, projectId, { status: 'accepted' });
  const capabilities = listActorCapabilities(db, projectId);

  if (entities.length === 0 && acceptedAdrs.length === 0 && capabilities.length === 0) {
    return null;
  }

  const rankedEntities = [...entities].sort((a, b) => {
    const aHit = a.endpointIds.some((ep) => targetEndpoints.has(ep)) ? 0 : 1;
    const bHit = b.endpointIds.some((ep) => targetEndpoints.has(ep)) ? 0 : 1;
    return aHit !== bHit ? aHit - bHit : a.entityKey.localeCompare(b.entityKey);
  });

  const rankedAdrs = [...acceptedAdrs].sort((a, b) => {
    const aRank = a.affectedScope.requirementIds?.some((r) => targetReqs.has(r))
      ? 0
      : a.affectedScope.endpointIds?.some((ep) => targetEndpoints.has(ep))
        ? 1
        : 2;
    const bRank = b.affectedScope.requirementIds?.some((r) => targetReqs.has(r))
      ? 0
      : b.affectedScope.endpointIds?.some((ep) => targetEndpoints.has(ep))
        ? 1
        : 2;
    return aRank !== bRank ? aRank - bRank : a.id.localeCompare(b.id);
  });

  const rankedCaps = [...capabilities].sort((a, b) => {
    const aHit = targetEndpoints.has(a.endpointId) ? 0 : 1;
    const bHit = targetEndpoints.has(b.endpointId) ? 0 : 1;
    if (aHit !== bHit) return aHit - bHit;
    return a.endpointId !== b.endpointId
      ? a.endpointId.localeCompare(b.endpointId)
      : a.actorKey.localeCompare(b.actorKey);
  });

  const facts: string[] = [];
  if (rankedEntities.length > 0) {
    const e = rankedEntities[0];
    const dep = e.deprecatedPrefixes.length > 0 ? `,禁用:${e.deprecatedPrefixes[0]}` : '';
    const st = e.stateMachine.states.length > 0 ? `,状态:${e.stateMachine.states.slice(0, 3).join('/')}` : '';
    facts.push(`实体:${cleanSnippet(e.entityKey, 16)}(${cleanSnippet(e.idPrefix, 10)}${dep}${st})`);
  }
  if (rankedAdrs.length > 0) {
    const a = rankedAdrs[0];
    facts.push(`ADR:${cleanSnippet(a.id, 14)}(${cleanSnippet(a.title, 22)})`);
  }
  if (rankedCaps.length > 0) {
    const c = rankedCaps[0];
    const acts = c.allowedActions.length > 0 ? c.allowedActions.slice(0, 2).join('/') : '只读';
    facts.push(`权限:${cleanSnippet(c.actorKey, 14)}(${cleanSnippet(acts, 16)},${cleanSnippet(c.dataScope, 10)})`);
  }

  const assemble = (rawBody: string): string =>
    `${HEADING}\n${untrustedMaterial(rawBody)}\n${POINTER}`;

  const body = facts.join('；');
  const output = assemble(body);
  if (cpLength(output) <= MAX_CODEPOINTS) {
    return output;
  }

  // Binary-trim raw body until escaped output fits strictly within MAX_CODEPOINTS
  const chars = Array.from(body);
  let lo = 1;
  let hi = chars.length;
  let best = '';
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = `${chars.slice(0, mid).join('')}…`;
    const assembled = assemble(candidate);
    if (cpLength(assembled) <= MAX_CODEPOINTS) {
      best = assembled;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best) return best;

  const emptyOut = assemble('');
  return cpLength(emptyOut) <= MAX_CODEPOINTS ? emptyOut : cleanSnippet(emptyOut, MAX_CODEPOINTS);
}
