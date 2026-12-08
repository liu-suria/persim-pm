import type { FlowNodeView, RequirementFlowView, FlowNodeRole } from '@persim/shared';
import { indexById } from '../../lib/collections';
import { createRequestId } from '../../lib/request-id';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, CornerDownRight, ExternalLink, GitBranch, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import { ApiError } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';
import { confirmMessage } from '../../components/ui/feedback';
import { FlowConflict, useFlowDraft } from './editor';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import { errorText } from '@persim/shared';
import { useMountedRef } from '../../hooks/useMountedRef';

export interface ProjectPageOption {
  id: string;
  code: string;
  title: string;
  endpointId: string | null;
  requirementId: string;
  versionNum?: number;
}

interface DraftBranch {
  id?: string;
  pageId: string;
  nodeRole: FlowNodeRole;
  triggerLabel: string;
  targetFlowId?: string | null;
}

interface DraftNode {
  id?: string;
  pageId: string;
  nodeRole: FlowNodeRole;
  triggerLabel: string;
  targetFlowId?: string | null;
  branches: DraftBranch[];
}

function toDraftNodes(nodes: FlowNodeView[]): DraftNode[] {
  return nodes
    .filter((n): n is FlowNodeView & { pageId: string } => Boolean(n.pageId))
    .map((n) => ({
      id: n.id,
      pageId: n.pageId,
      nodeRole: n.nodeRole,
      triggerLabel: n.triggerLabel,
      targetFlowId: n.targetFlowId ?? null,
      branches: n.branches
        .filter((b): b is FlowNodeView & { pageId: string } => Boolean(b.pageId))
        .map((b) => ({
          id: b.id,
          pageId: b.pageId,
          nodeRole: b.nodeRole,
          triggerLabel: b.triggerLabel,
          targetFlowId: b.targetFlowId ?? null,
        })),
    }));
}

/** Which steps and branches the form holds, in order; new ones count as changes. Labels are not structure. */
function routeShape(nodes: DraftNode[]): string {
  return nodes.map((n) => (n.id ?? 'new') + '(' + n.branches.map((b) => b.id ?? 'new').join(',') + ')').join('>');
}

export function RequirementFlowEditor({
  flow,
  allFlows = [],
  pages,
  base,
  readonly,
  onUpdated,
  reload,
  notify,
  onRefreshPages,
  onEditPageSpec,
  previewUrl,
  onDirty,
}: {
  flow: RequirementFlowView;
  allFlows?: RequirementFlowView[];
  pages: ProjectPageOption[];
  base: string;
  readonly: boolean;
  onUpdated: (flow: RequirementFlowView) => void;
  reload: () => Promise<void>;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onRefreshPages?: () => void;
  onEditPageSpec?: (pageId: string) => void;
  previewUrl?: string;
  onDirty: (dirty: boolean) => void;
}) {
  const draft = useFlowDraft(flow.id, flow.updatedAt, {
    title: flow.title,
    description: flow.description,
    nodes: toDraftNodes(flow.nodes),
  });
  useEffect(() => {
    onDirty(draft.dirty);
    return () => onDirty(false);
  }, [draft.dirty, onDirty]);
  const { title: draftTitle, description: draftDesc, nodes: draftNodes } = draft.fields;
  const setDraftNodes = (nodes: DraftNode[]) => draft.change({ nodes });
  const mounted = useMountedRef();
  const [saving, setSaving] = useState(false);
  const [upgradingNodeId, setUpgradingNodeId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const attempts = useRef(new Map<string, { source: string; id: string }>());
  const url = base + '/' + encodeURIComponent(flow.id);
  const filteredPages = flow.endpointId
    ? pages.filter((p) => !p.endpointId || p.endpointId === flow.endpointId)
    : pages;
  const pageById = indexById(pages);
  async function handleSaveFlow() {
    if (readonly || saving || !draft.dirty || draft.stale) return;
    // A hand-drawn route (stored edges; derived ones are "virt:") keeps its connections when steps move.
    const drawnRoute = (flow.edges ?? []).some((e) => !e.id.startsWith('virt:'));
    if (
      drawnRoute &&
      routeShape(draftNodes) !== routeShape(toDraftNodes(flow.nodes)) &&
      !(await confirmMessage(
        '这个流程的路线是在画布上手动连的。\n调整、新增或删除步骤后，原有连线不会按新顺序重排：新增的步骤会自动接到上一步，删除的步骤会带走它的连线。\n保存后请到画布核对路线。',
        { confirmLabel: '保存，稍后核对' }
      ))
    )
      return;
    setSaving(true);
    setError('');
    try {
      const res = await requestJson<{ flow: RequirementFlowView }>(url, {
        method: 'PUT',
        body: JSON.stringify({ ...draft.patch, expectedUpdatedAt: draft.expectedUpdatedAt }),
      });
      if (!mounted.current) return;
      onUpdated(res.flow);
      draft.reset();
      notify('主流程编排已保存', 'success');
    } catch (err) {
      setError(errorText(err, '保存失败，已保留修改'));
      if (err instanceof ApiError && err.status === 409) await reload();
    } finally {
      setSaving(false);
    }
  }
  async function handleUpgradeNode(nodeId: string, source: string) {
    if (readonly || draft.dirty || upgradingNodeId) return;
    let attempt = attempts.current.get(nodeId);
    if (!attempt || attempt.source !== source) {
      attempt = {
        source,
        id: createRequestId(),
      };
      attempts.current.set(nodeId, attempt);
    }
    setUpgradingNodeId(nodeId);
    setError('');
    try {
      const res = await requestJson<{ code: string; versionNum: number }>(
        url + '/nodes/' + encodeURIComponent(nodeId) + '/upgrade',
        { method: 'POST', body: JSON.stringify({ expectedSourcePageId: source, requestId: attempt.id }) },
      );
      if (!mounted.current) return;
      await reload();
      if (!mounted.current) return;
      onRefreshPages?.();
      notify('已生成新版本 ' + res.code + ' 并更新当前节点', 'success');
    } catch (err) {
      setError(errorText(err, '升级失败，可重试'));
      if (err instanceof ApiError && err.status === 409) await reload();
    } finally {
      setUpgradingNodeId(null);
    }
  }
  if (readonly)
    return (
      <section
        aria-label="流程详情"
        className="space-y-2 rounded-xl border border-line bg-white p-4 lg:col-span-9"
      >
        <h3 className="font-semibold">{flow.title}</h3>
        {flow.description && <p>{flow.description}</p>}
        <ol className="list-inside list-decimal space-y-2">
          {flow.nodes.map((node) => (
            <li key={node.id}>
              {node.page ? `${node.page.code} · ${node.page.title} · ${CHANGE_ROLE_META[node.nodeRole].label}` : (node.nodeLabel || node.nodeKind || '节点')}
              {node.triggerLabel && ' · ' + node.triggerLabel}
              <ul className="ml-4 list-inside list-disc">
                {node.branches.map((branch) => (
                  <li key={branch.id}>
                    {branch.triggerLabel} · {branch.page ? branch.page.title : (branch.nodeLabel || branch.nodeKind || '分支')}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {!flow.nodes.length && <p className="text-xs text-stone-500">尚未添加步骤。</p>}
      </section>
    );
  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4 lg:col-span-9" aria-label="流程编排">
      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}
      {draft.stale && (
        <FlowConflict
          onRebase={() => {
            draft.rebase();
            setError('');
          }}
          onReset={() => {
            draft.reset();
            setError('');
          }}
        >
          最新标题：{flow.title}，说明：{flow.description || '无'}。最新步骤：
          {flow.nodes.map((n) => n.page?.title || n.nodeLabel || '节点').join(' → ') || '无'}。
          {draft.patch.nodes && '继续编辑会保留你编排的步骤及分支。'}
        </FlowConflict>
      )}
      <fieldset disabled={saving || !!upgradingNodeId} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="流程标题"
            placeholder="流程标题"
            className="min-w-0 flex-1 rounded-lg border border-line p-2 text-sm"
            value={draftTitle}
            onChange={(e) => draft.change({ title: e.target.value })}
          />
          <input
            aria-label="流程说明"
            placeholder="流程说明（可选）"
            className="min-w-0 flex-1 rounded-lg border border-line p-2 text-sm"
            value={draftDesc}
            onChange={(e) => draft.change({ description: e.target.value })}
          />
          <Button
            icon={Save}
            disabled={!draftTitle.trim() || !draft.dirty || draft.stale}
            loading={saving}
            onClick={() => void handleSaveFlow()}
          >
            保存编排
          </Button>
          {previewUrl && (
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-brand/50 hover:bg-brand-soft/40 hover:text-brand-ink"
              title="在新标签页直接打开评审站的本条流程画板"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>评审站预览</span>
            </a>
          )}
        </div>
        {/* Main Nodes List */}
        <div className="space-y-2.5">
          {draftNodes.map((node, idx) => {
            const pg = pageById.get(node.pageId);
            const roleMeta = CHANGE_ROLE_META[node.nodeRole];

            return (
              <div
                key={node.id ?? `draft-${idx}`}
                className="rounded-xl border border-stone-200 bg-stone-50/70 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-stone-900 text-[10px] font-bold text-white">
                    {idx + 1}
                  </span>
                  <select
                    aria-label={'步骤 ' + (idx + 1) + ' 的页面'}
                    value={node.pageId}
                    onChange={(e) => {
                      const next = [...draftNodes];
                      next[idx] = { ...next[idx], pageId: e.target.value };
                      setDraftNodes(next);
                    }}
                    className="min-w-[200px] flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-medium text-stone-800"
                  >
                    {!filteredPages.some((page) => page.id === node.pageId) && (
                      <option value={node.pageId} disabled>
                        原页面已不可选 · {pg?.title || node.pageId}
                      </option>
                    )}
                    {filteredPages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.title}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={'步骤 ' + (idx + 1) + ' 的变更类型'}
                    value={node.nodeRole}
                    onChange={(e) => {
                      const next = [...draftNodes];
                      next[idx] = { ...next[idx], nodeRole: e.target.value as FlowNodeRole };
                      setDraftNodes(next);
                    }}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${roleMeta.badgeClass}`}
                  >
                    <option value="new">本次新增</option>
                    <option value="modified">本次改版</option>
                    <option value="reused">存量复用</option>
                  </select>

                  <input
                    type="text"
                    aria-label="进入动作"
                    value={node.triggerLabel}
                    onChange={(e) => {
                      const next = [...draftNodes];
                      next[idx] = { ...next[idx], triggerLabel: e.target.value };
                      setDraftNodes(next);
                    }}
                    placeholder="进入动作（如：点击下单）"
                    className="w-36 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px]"
                  />

                  {onEditPageSpec && node.pageId && (
                    <button
                      type="button"
                      onClick={() => onEditPageSpec(node.pageId)}
                      title="编辑本屏改版要点、校验文案、交互说明与通知"
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:border-brand/50 hover:bg-brand-soft/40 hover:text-brand-ink cursor-pointer"
                    >
                      <BookOpen className="h-3 w-3 text-emerald-600" />
                      <span>规格文案</span>
                    </button>
                  )}

                  {node.id && (
                    <button
                      type="button"
                      disabled={draft.dirty || !!upgradingNodeId}
                      onClick={() => void handleUpgradeNode(node.id!, node.pageId)}
                      title="基于当前页面生成新版本 v(N+1) 并自动切换此节点，旧版本保留在版本链中"
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      {upgradingNodeId === node.id ? '派生中...' : '生成新版本并切换'}
                    </button>
                  )}

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label="上移步骤"
                      disabled={idx === 0}
                      onClick={() => {
                        const next = [...draftNodes];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        setDraftNodes(next);
                      }}
                      className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="下移步骤"
                      disabled={idx === draftNodes.length - 1}
                      onClick={() => {
                        const next = [...draftNodes];
                        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                        setDraftNodes(next);
                      }}
                      className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="移除步骤"
                      onClick={() => setDraftNodes(draftNodes.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Column-Anchored Branches & Cross-Flow Jumps */}
                <div className="mt-2 ml-6 space-y-1.5 border-l-2 border-indigo-200 pl-3">
                  {node.branches.map((br, bIdx) => {
                    const isFlowJump = Boolean(br.targetFlowId);
                    const otherFlows = allFlows.filter(
                      (f) => f.id !== flow.id && (!flow.endpointId || !f.endpointId || f.endpointId === flow.endpointId)
                    );
                    return (
                      <div key={br.id ?? `br-${bIdx}`} className="flex flex-wrap items-center gap-2">
                        {isFlowJump ? (
                          <CornerDownRight className="h-3 w-3 text-violet-600" />
                        ) : (
                          <GitBranch className="h-3 w-3 text-indigo-500" />
                        )}
                        <input
                          type="text"
                          aria-label={isFlowJump ? '跳转触发条件' : '分支触发条件'}
                          value={br.triggerLabel}
                          onChange={(e) => {
                            const next = [...draftNodes];
                            const branches = [...next[idx].branches];
                            branches[bIdx] = { ...branches[bIdx], triggerLabel: e.target.value };
                            next[idx] = { ...next[idx], branches };
                            setDraftNodes(next);
                          }}
                          placeholder={isFlowJump ? '跳转条件（如：师傅到达 / 派单）' : '分支条件（如：拒绝报价）'}
                          className={`w-36 rounded border bg-white px-2 py-0.5 text-[11px] ${
                            isFlowJump ? 'border-violet-200' : 'border-indigo-200'
                          }`}
                        />
                        {isFlowJump ? (
                          <select
                            aria-label={'步骤 ' + (idx + 1) + ' 跳转流程 ' + (bIdx + 1)}
                            value={br.targetFlowId ?? ''}
                            onChange={(e) => {
                              const next = [...draftNodes];
                              const branches = [...next[idx].branches];
                              branches[bIdx] = { ...branches[bIdx], targetFlowId: e.target.value };
                              next[idx] = { ...next[idx], branches };
                              setDraftNodes(next);
                            }}
                            className="min-w-[200px] flex-1 rounded border border-violet-200 bg-violet-50/40 px-2 py-0.5 text-[11px] font-semibold text-violet-900"
                          >
                            {otherFlows.map((tf) => (
                              <option key={tf.id} value={tf.id}>
                                {tf.endpointName ? `[${tf.endpointName}] ` : ''}
                                {tf.projectFlowCode ? `${tf.projectFlowCode} · ` : ''}
                                {tf.title}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <>
                            <select
                              aria-label={'步骤 ' + (idx + 1) + ' 分支 ' + (bIdx + 1) + ' 的页面'}
                              value={br.pageId}
                              onChange={(e) => {
                                const next = [...draftNodes];
                                const branches = [...next[idx].branches];
                                branches[bIdx] = { ...branches[bIdx], pageId: e.target.value };
                                next[idx] = { ...next[idx], branches };
                                setDraftNodes(next);
                              }}
                              className="min-w-[180px] flex-1 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px]"
                            >
                              {!filteredPages.some((page) => page.id === br.pageId) && (
                                <option value={br.pageId} disabled>
                                  原页面已不可选 · {pageById.get(br.pageId)?.title || br.pageId}
                                </option>
                              )}
                              {filteredPages.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.code} · {p.title}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label="分支变更类型"
                              value={br.nodeRole}
                              onChange={(e) => {
                                const next = [...draftNodes];
                                const branches = [...next[idx].branches];
                                branches[bIdx] = {
                                  ...branches[bIdx],
                                  nodeRole: e.target.value as FlowNodeRole,
                                };
                                next[idx] = { ...next[idx], branches };
                                setDraftNodes(next);
                              }}
                              className="rounded border border-stone-200 bg-white px-1.5 py-0.5 text-[10.5px]"
                            >
                              <option value="new">新增</option>
                              <option value="modified">改版</option>
                              <option value="reused">复用</option>
                            </select>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...draftNodes];
                            next[idx] = {
                              ...next[idx],
                              branches: next[idx].branches.filter((_, i) => i !== bIdx),
                            };
                            setDraftNodes(next);
                          }}
                          className="rounded p-0.5 text-stone-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    {filteredPages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...draftNodes];
                          next[idx] = {
                            ...next[idx],
                            branches: [
                              ...next[idx].branches,
                              {
                                pageId: pg?.id ?? filteredPages[0].id,
                                nodeRole: 'reused',
                                triggerLabel: '异常分支',
                              },
                            ],
                          };
                          setDraftNodes(next);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                      >
                        <Plus className="h-3 w-3" />
                        添加正下方分支
                      </button>
                    )}
                    {allFlows.some((f) => f.id !== flow.id && (!flow.endpointId || !f.endpointId || f.endpointId === flow.endpointId)) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = allFlows.find(
                            (f) => f.id !== flow.id && (!flow.endpointId || !f.endpointId || f.endpointId === flow.endpointId)
                          );
                          if (!target) return;
                          const next = [...draftNodes];
                          next[idx] = {
                            ...next[idx],
                            branches: [
                              ...next[idx].branches,
                              {
                                pageId: node.pageId,
                                nodeRole: 'reused',
                                triggerLabel: '跳转流程',
                                targetFlowId: target.id,
                              },
                            ],
                          };
                          setDraftNodes(next);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-600 hover:text-violet-800"
                      >
                        <CornerDownRight className="h-3 w-3" />
                        添加跳转流程
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {filteredPages.length > 0 && (
          <button
            type="button"
            onClick={() =>
              setDraftNodes([
                ...draftNodes,
                {
                  pageId: filteredPages[0].id,
                  nodeRole: 'reused',
                  triggerLabel: '',
                  branches: [],
                },
              ])
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-stone-300 px-3 py-2 text-xs font-semibold text-stone-600 hover:border-stone-400 hover:bg-stone-50"
          >
            <Plus className="h-3.5 w-3.5" />
            添加主流程步骤（从项目页面库选择）
          </button>
        )}
      </fieldset>
    </section>
  );
}
