import {
  ArrowRight,
  GitBranch,
  Layers,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { EndpointItem, ProjectSummary, RequirementItem } from '@persim/shared';

interface ProjectFlowBindingSummary {
  requirementFlowId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  nodeCount: number;
  updatedAt: string;
}

interface ProjectFlowBlueprint {
  id: string;
  projectId: string;
  endpointId: string | null;
  endpointName: string;
  code: string;
  title: string;
  description: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  bindings: ProjectFlowBindingSummary[];
}

interface ProjectFlowsPageProps {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenRequirement: (reqId: string) => void;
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

export function ProjectFlowsPage({
  project,
  onNotify,
  onOpenRequirement,
}: ProjectFlowsPageProps) {
  const [flows, setFlows] = useState<ProjectFlowBlueprint[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [endpointFilter, setEndpointFilter] = useState<string>('all');

  // Create form
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [endpointId, setEndpointId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Edit inline state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Quick bind requirement selector per flow
  const [bindTargetReq, setBindTargetReq] = useState<Record<string, string>>({});
  const [bindingId, setBindingId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pfRes, epRes, reqRes] = await Promise.all([
        jsonReq<{ projectFlows: ProjectFlowBlueprint[] }>(
          `/api/projects/${encodeURIComponent(project.id)}/project-flows`
        ),
        jsonReq<{ endpoints?: EndpointItem[] } | EndpointItem[]>(
          `/api/projects/${encodeURIComponent(project.id)}/endpoints`
        ),
        jsonReq<{ requirements?: RequirementItem[] } | RequirementItem[]>(
          `/api/projects/${encodeURIComponent(project.id)}/requirements`
        ),
      ]);
      const eps = Array.isArray(epRes) ? epRes : epRes.endpoints ?? [];
      const reqs = Array.isArray(reqRes) ? reqRes : reqRes.requirements ?? [];
      setFlows(pfRes.projectFlows ?? []);
      setEndpoints(eps);
      setRequirements(reqs);
      setEndpointId(prev => prev || eps[0]?.id || '');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreate = async () => {
    if (!title.trim()) return;
    setSubmitting(true);
    try {
      await jsonReq(`/api/projects/${encodeURIComponent(project.id)}/project-flows`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          code: code.trim() || undefined,
          description: description.trim(),
          endpointId: endpointId || null,
        }),
      });
      setTitle('');
      setCode('');
      setDescription('');
      onNotify('已创建项目主流程', 'success');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (pfId: string) => {
    if (!editTitle.trim()) return;
    setSubmitting(true);
    try {
      await jsonReq(
        `/api/projects/${encodeURIComponent(project.id)}/project-flows/${encodeURIComponent(pfId)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            title: editTitle.trim(),
            code: editCode.trim(),
            description: editDesc.trim(),
          }),
        }
      );
      setEditingId(null);
      onNotify('主流程已更新', 'success');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (pf: ProjectFlowBlueprint) => {
    if (
      !confirm(
        `确定删除项目主流程「${pf.title}」？（已绑定到需求的流程画板和页面资产会被保留，仅解除主流程归属）`
      )
    ) {
      return;
    }
    try {
      await jsonReq(
        `/api/projects/${encodeURIComponent(project.id)}/project-flows/${encodeURIComponent(pf.id)}`,
        { method: 'DELETE' }
      );
      onNotify('已删除项目主流程', 'info');
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleBindToRequirement = async (pfId: string) => {
    const reqId = bindTargetReq[pfId];
    if (!reqId) return;
    setBindingId(pfId);
    try {
      const res = await jsonReq<{ inheritedCount?: number }>(
        `/api/projects/${encodeURIComponent(project.id)}/requirements/${encodeURIComponent(reqId)}/flows/bind`,
        {
          method: 'POST',
          body: JSON.stringify({ projectFlowId: pfId, inheritLatest: true }),
        }
      );
      const msg =
        res.inheritedCount && res.inheritedCount > 0
          ? `已绑定到需求，并自动继承最新 ${res.inheritedCount} 个存量复用步骤`
          : '已绑定到目标需求，可前往该需求的「主流程画板」编排页面';
      onNotify(msg, 'success');
      setBindTargetReq(prev => ({ ...prev, [pfId]: '' }));
      await loadAll();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBindingId(null);
    }
  };

  const visibleFlows =
    endpointFilter === 'all'
      ? flows
      : flows.filter(f => (f.endpointId ?? '') === endpointFilter);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="h-5 w-5 text-brand" />
            <h1 className="text-lg font-bold text-stone-900">项目主流程库</h1>
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-600">
              {flows.length} 条主流程
            </span>
          </div>
          <p className="mt-1 text-xs text-stone-500">
            在这里沉淀项目级核心业务主流程（如报修下单、上门履约、评价、开票、售后），各需求可直接绑定并自动继承存量页面，跨需求演进一目了然。
          </p>
        </div>
      </div>

      {/* Create Form */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
        <div className="mb-2.5 text-xs font-bold text-stone-700">新建项目主流程</div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <select
            value={endpointId}
            onChange={e => setEndpointId(e.target.value)}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-700 sm:col-span-2"
          >
            <option value="">不限产品端</option>
            {endpoints.map(ep => (
              <option key={ep.id} value={ep.id}>
                {ep.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={code}
            onChange={e => setCode(e.target.value)}
            placeholder="编号（留空自动生成如 F-C-01）"
            className="rounded-lg border border-stone-200 px-2.5 py-2 text-xs sm:col-span-2"
          />
          <input
            type="text"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="主流程名称，如：家庭维修 · 报修下单"
            className="rounded-lg border border-stone-200 px-2.5 py-2 text-xs sm:col-span-3"
          />
          <input
            type="text"
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="业务闭环说明（可选）"
            className="rounded-lg border border-stone-200 px-2.5 py-2 text-xs sm:col-span-3"
          />
          <button
            type="button"
            disabled={!title.trim() || submitting}
            onClick={() => void handleCreate()}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40 sm:col-span-2"
          >
            <Plus className="h-3.5 w-3.5" />
            创建主流程
          </button>
        </div>
      </div>

      {/* Endpoint Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setEndpointFilter('all')}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            endpointFilter === 'all'
              ? 'bg-stone-900 text-white'
              : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50'
          }`}
        >
          全部端 ({flows.length})
        </button>
        {endpoints.map(ep => {
          const cnt = flows.filter(f => f.endpointId === ep.id).length;
          return (
            <button
              key={ep.id}
              type="button"
              onClick={() => setEndpointFilter(ep.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                endpointFilter === ep.id
                  ? 'bg-stone-900 text-white'
                  : 'bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-50'
              }`}
            >
              {ep.name} ({cnt})
            </button>
          );
        })}
      </div>

      {/* Flow List */}
      {loading ? (
        <div className="flex items-center justify-center py-16 text-xs text-stone-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-brand" />
          正在加载项目主流程...
        </div>
      ) : visibleFlows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/70 py-16 text-center">
          <Layers className="mx-auto mb-2 h-8 w-8 text-stone-300" />
          <p className="text-xs font-semibold text-stone-600">暂无项目主流程</p>
          <p className="mt-1 text-[11px] text-stone-400">
            先在上方创建项目的核心业务主流程，再绑定到具体需求的页面版本上。
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleFlows.map(pf => {
            const isEditing = editingId === pf.id;
            const boundReqIds = new Set(pf.bindings.map(b => b.requirementId));
            const availableReqs = requirements.filter(r => !boundReqIds.has(r.id));

            return (
              <div
                key={pf.id}
                className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs transition hover:border-stone-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {isEditing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editCode}
                        onChange={e => setEditCode(e.target.value)}
                        className="w-28 rounded-lg border border-stone-300 px-2 py-1 font-mono text-xs font-semibold"
                      />
                      <input
                        type="text"
                        value={editTitle}
                        onChange={e => setEditTitle(e.target.value)}
                        className="min-w-[200px] flex-1 rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-bold"
                      />
                      <input
                        type="text"
                        value={editDesc}
                        onChange={e => setEditDesc(e.target.value)}
                        placeholder="流程说明"
                        className="min-w-[200px] flex-1 rounded-lg border border-stone-300 px-2.5 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(pf.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Save className="h-3 w-3" />
                        保存
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {pf.code && (
                          <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {pf.code}
                          </span>
                        )}
                        <h3 className="text-sm font-bold text-stone-900">{pf.title}</h3>
                        {pf.endpointName && (
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">
                            {pf.endpointName}
                          </span>
                        )}
                      </div>
                      {pf.description && (
                        <p className="mt-1 text-xs text-stone-500">{pf.description}</p>
                      )}
                    </div>
                  )}

                  {!isEditing && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(pf.id);
                          setEditCode(pf.code);
                          setEditTitle(pf.title);
                          setEditDesc(pf.description);
                        }}
                        className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                        title="编辑主流程"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(pf)}
                        className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                        title="删除主流程"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Bound Requirements Evolution Timeline + Quick Bind */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-[11px] font-semibold text-stone-400">需求演进链：</span>
                    {pf.bindings.length === 0 ? (
                      <span className="text-[11px] text-stone-400">暂未绑定到任何需求</span>
                    ) : (
                      pf.bindings.map((b, i) => (
                        <span key={b.requirementFlowId} className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenRequirement(b.requirementId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                            title={`前往 ${b.requirementCode} ${b.requirementTitle} 编排此流程`}
                          >
                            <span>{b.requirementCode}</span>
                            <span className="text-sky-600/80">({b.nodeCount}屏)</span>
                          </button>
                          {i < pf.bindings.length - 1 && (
                            <ArrowRight className="h-3 w-3 text-stone-300" />
                          )}
                        </span>
                      ))
                    )}
                  </div>

                  {availableReqs.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={bindTargetReq[pf.id] ?? ''}
                        onChange={e =>
                          setBindTargetReq(prev => ({ ...prev, [pf.id]: e.target.value }))
                        }
                        className="max-w-[200px] rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] text-stone-700"
                      >
                        <option value="">绑定到需求...</option>
                        {availableReqs.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.code} · {r.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bindTargetReq[pf.id] || bindingId === pf.id}
                        onClick={() => void handleBindToRequirement(pf.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                      >
                        <Link2 className="h-3 w-3" />
                        {bindingId === pf.id ? '绑定中...' : '绑定'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
