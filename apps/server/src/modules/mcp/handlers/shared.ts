import { isFinalWorkOrderStatus } from '../../work-orders/status-machine.js';
import { safeParseJson } from '../../../utils/json.js';
import type { DatabaseSync } from 'node:sqlite';
import type { StagePageFiles } from '../../drafts/page-files.js';

import type { AgentContentScope } from '../../dev-collab/content-scope.js';

export interface ProductMcpActor extends AgentContentScope {
  agentLabel?: string;
  actor: string;
  source: 'dev_token' | 'session' | 'device';
  tokenProjectId?: string;
  tokenTrack?: 'product' | 'fullstack';
  workbenchRole?: string;
  memberRole?: string;
  issuerRole?: string | null;
  tokenId?: string;
  credentialId?: string;
  /**
   * v2.7.14: projects this caller may reach (null = every project). A product token is pinned to
   * its project; a session / OAuth caller inherits the workbench account's per-project access.
   */
  projectScope?: ReadonlySet<string> | null;
}

export function executionActor(auth: ProductMcpActor) {
  return { key: auth.source + ':' + (auth.credentialId || auth.tokenId || auth.actor),
    actor: auth.actor, source: 'mcp:' + auth.source, human: false };
}

export function executionViewer(auth: ProductMcpActor, selected?: unknown) {
  const name = typeof selected === 'string' ? selected.trim() : '';
  return { key: executionActor(auth).key, agent: name || auth.agentLabel || auth.actor, explicitAgent: !!name };
}

export function workOrderEditError(db: DatabaseSync, id: string, target?: { projectId: string; requirementId: string }) {
  if (!id) return null;
  const order = db.prepare('SELECT status, project_id, requirement_id FROM work_orders WHERE id=?').get(id);
  if (!order) return 'Work order not found';
  if (isFinalWorkOrderStatus(String(order.status))) return '工单已结束，请先重开再修改';
  if (target && (target.projectId !== order.project_id || order.requirement_id && target.requirementId !== order.requirement_id)) {
    return '目标不属于工单的项目或需求';
  }
  return null;
}

export function canPairDevice(role: string | undefined): boolean {
  return role === 'admin' || role === 'pm';
}

export function canAcceptWorkOrder(actor: ProductMcpActor): boolean {
  return actor.source === 'session' || (actor.source === 'device' && canPairDevice(actor.workbenchRole));
}

export interface ProductToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: true;
}

export interface ProductToolContext {
  db: DatabaseSync;
  auth: ProductMcpActor;
  assetsRootDir: string;
  stageFiles?: StagePageFiles;
  origin?: string;
}

export { safeParseJson } from '../../../utils/json.js';

// Translate policy denials at the MCP result boundary, before serializing tool output.
const scopeMessages = new Map([
  ['Forbidden: the requested resource belongs to a project outside this token scope', '请求的资源超出当前令牌的项目授权范围'],
  ['Forbidden: target outside the issuing account permissions', '目标超出令牌签发账号的授权范围'],
]);

export function toolResult(data: unknown, isError = false): ProductToolResult {
  if (isError && data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
    const message = scopeMessages.get(data.error);
    if (message) data = { ...data, error: message };
  }
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {})
  };
}
