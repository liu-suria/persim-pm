import {
  ArrowDown,
  ArrowUp,
  Copy,
  GitBranch,
  Layers,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { EndpointItem, ProjectSummary } from '@persim/shared';
import type { ReviewFlowNode, ReviewRequirementFlow } from '../../review-site/types';
import { CHANGE_ROLE_META, type PageChangeRole } from '../../review-site/prototype-stage/AppInteractiveFlowBar';

interface ProjectPageOption {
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
  nodeRole: PageChangeRole;
  triggerLabel: string;
}

interface DraftNode {
  id?: string;
  pageId: string;
  nodeRole: PageChangeRole;
  triggerLabel: string;
  branches: DraftBranch[];
}

interface RequirementFlowsTabProps {
  project: ProjectSummary;
  requirementId: string;
  endpoints: EndpointItem[];
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onRefreshPages?: () => void;
}

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function toDraftNodes(nodes: ReviewFlowNode[]): DraftNode[] {
  return nodes.map(n => ({
    id: n.id,
    pageId: n.pageId,
    nodeRole: n.nodeRole,
    triggerLabel: n.triggerLabel,
    branches: n.branches.map(b => ({
      id: b.id,
      pageId: b.pageId,
      nodeRole: b.nodeRole,
      triggerLabel: b.triggerLabel,
    })),
  }));
}

export function RequirementFlowsTab({
  project,
  requirementId,
  endpoints,
  onNotify,
  onRefreshPages,
}: RequirementFlowsTabProps) {
  const [flows, setFlows] = useState<ReviewRequirementFlow[]>([]);
  const [projectBlueprints, setProjectBlueprints] = useState<
    Array<{ id: string; code: string; title: string; endpointName: string }>
  >([]);
  const [allProjectFlows, setAllProjectFlows] = useState<ReviewRequirementFlow[]>([]);
  const [projectPages, setProjectPages] = useState<ProjectPageOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFlowId, setSelectedFlowId] = useState<string>('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftEndpointId, setDraftEndpointId] = useState<string>('');
  const [draftNodes, setDraftNodes] = useState<DraftNode[]>([]);
  const [saving, setSaving] = useState(false);
  const [upgradingNodeId, setUpgradingNodeId] = useState<string | null>(null);

  // Create / Bind / Clone quick state
  const [newFlowTitle, setNewFlowTitle] = useState('');
  const [newFlowEndpointId, setNewFlowEndpointId] = useState<string>(endpoints[0]?.id ?? '');
  const [bindProjectFlowId, setBindProjectFlowId] = useState<string>('');
  const [cloneSourceFlowId, setCloneSourceFlowId] = useState<string>('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [reqFlowsRes, projFlowsRes, blueprintsRes, pagesRes] = await Promise.all([
        jsonReq<{ flows: ReviewRequirementFlow[] }>(
          `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows`
        ),
        jsonReq<{ flows: ReviewRequirementFlow[] }>(
          `/api/projects/${encodeURIComponent(project.id)}/flows`
        ),
        jsonReq<{ projectFlows: Array<{ id: string; code: string; title: string; endpointName: string }> }>(
          `/api/projects/${encodeURIComponent(project.id)}/project-flows`
        ).catch(() => ({ projectFlows: [] })),
        jsonReq<{ pages?: ProjectPageOption[] } | ProjectPageOption[]>(
          `/api/projects/${encodeURIComponent(project.id)}/pages`
        ).catch(() => []),
      ]);
      setFlows(reqFlowsRes.flows ?? []);
      setProjectBlueprints(blueprintsRes.projectFlows ?? []);
      setAllProjectFlows(
        (projFlowsRes.flows ?? []).filter(f => f.requirementId !== requirementId)
      );
      const rawPages = Array.isArray(pagesRes) ? pagesRes : pagesRes.pages ?? [];
      setProjectPages(rawPages);

      const first = (reqFlowsRes.flows ?? [])[0];
      setSelectedFlowId(prev => {
        const keep = (reqFlowsRes.flows ?? []).find(f => f.id === prev);
        return keep ? keep.id : first?.id ?? '';
      });
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, requirementId, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeFlow = flows.find(f => f.id === selectedFlowId) ?? null;

  useEffect(() => {
    if (!activeFlow) {
      setDraftTitle('');
      setDraftDesc('');
      setDraftEndpointId('');
      setDraftNodes([]);
      return;
    }
    setDraftTitle(activeFlow.title);
    setDraftDesc(activeFlow.description);
    setDraftEndpointId(activeFlow.endpointId ?? '');
    setDraftNodes(toDraftNodes(activeFlow.nodes));
  }, [activeFlow]);

  const pageById = new Map(projectPages.map(p => [p.id, p]));

  const handleCreateFlow = async () => {
    const title = newFlowTitle.trim();
    if (!title) return;
    setSaving(true);
    try {
      const res = await jsonReq<{ flow: ReviewRequirementFlow }>(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows`,
        {
          method: 'POST',
          body: JSON.stringify({
            title,
            endpointId: newFlowEndpointId || null,
            nodes: [],
          }),
        }
      );
      setNewFlowTitle('');
      onNotify(`已新建主流程「${title}」`, 'success');
      await loadAll();
      if (res.flow?.id) setSelectedFlowId(res.flow.id);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBindBlueprint = async () => {
    if (!bindProjectFlowId) return;
    setSaving(true);
    try {
      const res = await jsonReq<{ flow: ReviewRequirementFlow; inheritedCount?: number }>(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows/bind`,
        {
          method: 'POST',
          body: JSON.stringify({ projectFlowId: bindProjectFlowId, inheritLatest: true }),
        }
      );
      setBindProjectFlowId('');
      onNotify(
        res.inheritedCount && res.inheritedCount > 0
          ? `已绑定项目主流程，并自动继承最新 ${res.inheritedCount} 个复用步骤`
          : '已绑定项目主流程，请在下方添加或编排页面步骤',
        'success'
      );
      await loadAll();
      if (res.flow?.id) setSelectedFlowId(res.flow.id);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCloneFlow = async () => {
    if (!cloneSourceFlowId) return;
    setSaving(true);
    try {
      const res = await jsonReq<{ flow: ReviewRequirementFlow }>(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows/clone`,
        {
          method: 'POST',
          body: JSON.stringify({ sourceFlowId: cloneSourceFlowId }),
        }
      );
      setCloneSourceFlowId('');
      onNotify('已继承历史流程（所有节点默认标记为「存量复用」）', 'success');
      await loadAll();
      if (res.flow?.id) setSelectedFlowId(res.flow.id);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFlow = async () => {
    if (!activeFlow) return;
    setSaving(true);
    try {
      await jsonReq(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows/${encodeURIComponent(activeFlow.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            title: draftTitle.trim(),
            description: draftDesc.trim(),
            endpointId: draftEndpointId || null,
            nodes: draftNodes.map((n, idx) => ({
              id: n.id,
              pageId: n.pageId,
              nodeRole: n.nodeRole,
              triggerLabel: n.triggerLabel,
              sortOrder: idx,
              branches: n.branches.map((b, bIdx) => ({
                id: b.id,
                pageId: b.pageId,
                nodeRole: b.nodeRole,
                triggerLabel: b.triggerLabel,
                sortOrder: bIdx,
              })),
            })),
          }),
        }
      );
      onNotify('主流程编排已保存', 'success');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFlow = async (flowId: string) => {
    if (!confirm('确定删除该主流程画板？（仅删除编排关系，不会删除项目页面资产）')) return;
    try {
      await jsonReq(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows/${encodeURIComponent(flowId)}`,
        { method: 'DELETE' }
      );
      onNotify('主流程已删除', 'info');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpgradeNode = async (nodeId: string) => {
    if (!activeFlow) return;
    setUpgradingNodeId(nodeId);
    try {
      const res = await jsonReq<{ code: string; versionNum: number }>(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(requirementId)}/flows/${encodeURIComponent(activeFlow.id)}/nodes/${encodeURIComponent(nodeId)}/upgrade`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      onNotify(`已生成新版本 ${res.code}（v${res.versionNum}）并自动切换到当前画板节点`, 'success');
      await loadAll();
      onRefreshPages?.();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setUpgradingNodeId(null);
    }
  };

  const filteredPages = draftEndpointId
    ? projectPages.filter(p => !p.endpointId || p.endpointId === draftEndpointId)
    : projectPages;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 text-xs text-stone-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-brand" />
        正在加载主流程画板...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action Bar: Create or Clone Flow */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newFlowTitle}
            onChange={e => setNewFlowTitle(e.target.value)}
            placeholder="新建主流程名称，如：报修下单主流程"
            className="w-56 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs outline-none focus:border-brand"
          />
          <select
            value={newFlowEndpointId}
            onChange={e => setNewFlowEndpointId(e.target.value)}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700"
          >
            <option value="">不限端</option>
            {endpoints.map(ep => (
              <option key={ep.id} value={ep.id}>
                {ep.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!newFlowTitle.trim() || saving}
            onClick={() => void handleCreateFlow()}
            className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            新建主流程
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {projectBlueprints.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={bindProjectFlowId}
                onChange={e => setBindProjectFlowId(e.target.value)}
                className="max-w-[230px] rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-medium text-indigo-900"
              >
                <option value="">绑定项目主流程库...</option>
                {projectBlueprints
                  .filter(bp => !flows.some(f => f.projectFlowId === bp.id))
                  .map(bp => (
                    <option key={bp.id} value={bp.id}>
                      {bp.code ? `[${bp.code}] ` : ''}{bp.title}
                      {bp.endpointName ? ` (${bp.endpointName})` : ''}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!bindProjectFlowId || saving}
                onClick={() => void handleBindBlueprint()}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                绑定主流程
              </button>
            </div>
          )}

          {allProjectFlows.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={cloneSourceFlowId}
                onChange={e => setCloneSourceFlowId(e.target.value)}
                className="max-w-[200px] rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-700"
              >
                <option value="">克隆历史需求流程...</option>
                {allProjectFlows.map(f => (
                  <option key={f.id} value={f.id}>
                    [{f.requirementCode}] {f.title} ({f.nodes.length}步)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!cloneSourceFlowId || saving}
                onClick={() => void handleCloneFlow()}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" />
                克隆
              </button>
            </div>
          )}
        </div>
      </div>

      {flows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 py-14 text-center">
          <Layers className="mx-auto mb-2 h-8 w-8 text-stone-300" />
          <p className="text-xs font-semibold text-stone-600">当前需求还没有配置移动端主流程画板</p>
          <p className="mt-1 text-[11px] text-stone-400">
            你可以在上方新建主流程，或直接从历史需求一键继承并仅对改动页升级版本。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Flow List */}
          <div className="space-y-1.5 lg:col-span-3">
            {flows.map((f, i) => {
              const active = f.id === selectedFlowId;
              return (
                <div
                  key={f.id}
                  onClick={() => setSelectedFlowId(f.id)}
                  className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                    active
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold">
                      流程 {i + 1} · {f.title}
                    </span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        void handleDeleteFlow(f.id);
                      }}
                      className={`rounded p-1 ${
                        active ? 'text-stone-400 hover:text-rose-300' : 'text-stone-400 hover:text-rose-600'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className={`mt-1 text-[11px] ${active ? 'text-stone-300' : 'text-stone-400'}`}>
                    {f.endpointName || '全部端'} · {f.nodes.length} 个主步骤
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Flow Node Editor */}
          {activeFlow && (
            <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 lg:col-span-9">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={e => setDraftTitle(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-bold text-stone-900"
                    placeholder="流程标题"
                  />
                  <input
                    type="text"
                    value={draftDesc}
                    onChange={e => setDraftDesc(e.target.value)}
                    className="min-w-[200px] flex-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs text-stone-600"
                    placeholder="流程说明（可选）"
                  />
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveFlow()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? '保存中...' : '保存编排'}
                </button>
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
                          value={node.pageId}
                          onChange={e => {
                            const next = [...draftNodes];
                            next[idx] = { ...next[idx], pageId: e.target.value };
                            setDraftNodes(next);
                          }}
                          className="min-w-[200px] flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-medium text-stone-800"
                        >
                          {filteredPages.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.code} · {p.title}
                            </option>
                          ))}
                        </select>

                        <select
                          value={node.nodeRole}
                          onChange={e => {
                            const next = [...draftNodes];
                            next[idx] = { ...next[idx], nodeRole: e.target.value as PageChangeRole };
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
                          value={node.triggerLabel}
                          onChange={e => {
                            const next = [...draftNodes];
                            next[idx] = { ...next[idx], triggerLabel: e.target.value };
                            setDraftNodes(next);
                          }}
                          placeholder="进入动作（如：点击下单）"
                          className="w-36 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px]"
                        />

                        {node.id && (
                          <button
                            type="button"
                            disabled={upgradingNodeId === node.id}
                            onClick={() => void handleUpgradeNode(node.id!)}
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
                            onClick={() => setDraftNodes(draftNodes.filter((_, i) => i !== idx))}
                            className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Column-Anchored Branches */}
                      <div className="mt-2 ml-6 space-y-1.5 border-l-2 border-indigo-200 pl-3">
                        {node.branches.map((br, bIdx) => (
                          <div key={br.id ?? `br-${bIdx}`} className="flex flex-wrap items-center gap-2">
                            <GitBranch className="h-3 w-3 text-indigo-500" />
                            <input
                              type="text"
                              value={br.triggerLabel}
                              onChange={e => {
                                const next = [...draftNodes];
                                const branches = [...next[idx].branches];
                                branches[bIdx] = { ...branches[bIdx], triggerLabel: e.target.value };
                                next[idx] = { ...next[idx], branches };
                                setDraftNodes(next);
                              }}
                              placeholder="分支条件（如：拒绝报价）"
                              className="w-32 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px]"
                            />
                            <select
                              value={br.pageId}
                              onChange={e => {
                                const next = [...draftNodes];
                                const branches = [...next[idx].branches];
                                branches[bIdx] = { ...branches[bIdx], pageId: e.target.value };
                                next[idx] = { ...next[idx], branches };
                                setDraftNodes(next);
                              }}
                              className="min-w-[180px] flex-1 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px]"
                            >
                              {filteredPages.map(p => (
                                <option key={p.id} value={p.id}>
                                  {p.code} · {p.title}
                                </option>
                              ))}
                            </select>
                            <select
                              value={br.nodeRole}
                              onChange={e => {
                                const next = [...draftNodes];
                                const branches = [...next[idx].branches];
                                branches[bIdx] = {
                                  ...branches[bIdx],
                                  nodeRole: e.target.value as PageChangeRole,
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
                        ))}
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
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredPages.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setDraftNodes(prev => [
                      ...prev,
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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
