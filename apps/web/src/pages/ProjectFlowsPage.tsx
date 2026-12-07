import type { ProjectFlowView } from '@persim/shared';
import { useCallback, useState } from 'react';
import { GitBranch, Pencil, Trash2 } from 'lucide-react';
import type { EndpointItem, ProjectSummary, RequirementItem } from '@persim/shared';
import { requestJson } from '../lib/api/client';
import { ApiError } from '../lib/api-types';
import { Button } from '../components/ui/Button';
import { ReadError } from '../components/ui/ReadError';
import { confirmMessage } from '../components/ui/feedback';
import { useUnsavedChangesGuard } from '../components/UnsavedChangesProvider';
import { useConfigAccess, useProjectReadonly } from '../components/workbench-access';
import { useFlowDraft, FlowConflict, useFlowResources } from './flows/editor';
import { errorText } from '@persim/shared';

type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void;
const control = 'min-w-0 max-w-full rounded-lg border border-line bg-white px-2 py-1.5 text-sm';
function EndpointOptions({ endpoints }: { endpoints: EndpointItem[] }) {
  return (
    <>
      <option value="">不限产品端</option>
      {endpoints.map((ep) => (
        <option value={ep.id} key={ep.id}>
          {ep.name}
        </option>
      ))}
    </>
  );
}
export function ProjectFlowsPage({
  project,
  onNotify,
  onOpenRequirement,
}: {
  project: ProjectSummary;
  onNotify: Notify;
  onOpenRequirement: (requirementId: string, boardId: string) => void;
}) {
  const base = '/api/projects/' + encodeURIComponent(project.id);
  const readonly = useProjectReadonly();
  const { library } = useConfigAccess();
  const editable = library && !readonly && project.status !== 'archived';
  const read = useCallback(
    async (signal: AbortSignal) => {
      const [flows, endpoints, requirements] = await Promise.all([
        requestJson<{ projectFlows: ProjectFlowView[] }>(base + '/project-flows', { signal }),
        requestJson<{ endpoints: EndpointItem[] }>(base + '/endpoints', { signal }),
        editable
          ? requestJson<{ requirements: RequirementItem[] }>(base + '/requirements', { signal })
          : { requirements: [] },
      ]);
      return {
        flows: flows.projectFlows,
        endpoints: endpoints.endpoints,
        requirements: requirements.requirements,
      };
    },
    [base, editable],
  );
  const { data, setData, error, load } = useFlowResources(read);
  const [filter, setFilter] = useState('all');
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [description, setDesc] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useUnsavedChangesGuard(
    'new-blueprint-' + project.id,
    editable && !!(title || code || description),
    '待新建主流程',
  );
  async function create() {
    if (!editable || busy || !title.trim()) return;
    setBusy(true);
    setMessage('');
    try {
      const { projectFlow } = await requestJson<{ projectFlow: ProjectFlowView }>(base + '/project-flows', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          code: code.trim() || undefined,
          description: description.trim(),
          endpointId: endpoint || null,
        }),
      });
      setData((prev) => (prev ? { ...prev, flows: [...prev.flows, projectFlow] } : prev));
      setTitle('');
      setCode('');
      setDesc('');
      setFilter('all');
      onNotify('已创建项目主流程', 'success');
    } catch (err) {
      setMessage(errorText(err, '创建失败，可重试'));
    } finally {
      setBusy(false);
    }
  }
  const visible = data?.flows.filter((f) => filter === 'all' || (f.endpointId ?? '') === filter);
  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <h1 className="flex items-center gap-2 text-lg font-bold">
        <GitBranch aria-hidden="true" className="h-5 w-5" />
        项目主流程库
      </h1>
      {error && <ReadError message={error} retry={() => void load()} />}
      {!data ? (
        !error && <p role="status">正在加载项目主流程…</p>
      ) : (
        <>
          {editable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <fieldset
                disabled={busy}
                className="flex flex-wrap gap-2 rounded-xl border border-line bg-white p-3"
              >
                <legend className="text-xs font-bold">新建项目主流程</legend>
                <input
                  aria-label="新建主流程名称"
                  className={control}
                  placeholder="主流程名称"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
                <input
                  aria-label="新建主流程编号"
                  className={control}
                  placeholder="编号（留空自动生成）"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <input
                  aria-label="新建主流程说明"
                  className={control}
                  placeholder="说明（可选）"
                  value={description}
                  onChange={(e) => setDesc(e.target.value)}
                />
                <select
                  aria-label="新建主流程产品端"
                  className={control}
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                >
                  <EndpointOptions endpoints={data.endpoints} />
                </select>
                <Button type="submit" variant="primary" disabled={!title.trim() || busy} loading={busy}>
                  创建主流程
                </Button>
                {message && <p role="alert">{message}</p>}
              </fieldset>
            </form>
          )}
          <label className="block text-xs">
            按产品端筛选{' '}
            <select
              aria-label="按产品端筛选主流程"
              className={control}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">全部产品端</option>
              <EndpointOptions endpoints={data.endpoints} />
            </select>
          </label>
          {!visible?.length && <p className="text-sm text-stone-500">当前范围暂无项目主流程。</p>}
          {data.flows.map((flow) => (
            <div key={flow.id} hidden={!visible?.includes(flow)}>
              <BlueprintCard
                flow={flow}
                endpoints={data.endpoints}
                requirements={data.requirements}
                base={base}
                editable={editable}
                notify={onNotify}
                onOpen={onOpenRequirement}
                load={load}
                onUpdated={(updated) =>
                  setData((prev) =>
                    prev ? { ...prev, flows: prev.flows.map((f) => (f.id === updated.id ? updated : f)) } : prev,
                  )
                }
              />
            </div>
          ))}
        </>
      )}
    </main>
  );
}
function BlueprintCard({
  flow,
  endpoints,
  requirements,
  base,
  editable,
  notify,
  onOpen,
  load,
  onUpdated,
}: {
  flow: ProjectFlowView;
  endpoints: EndpointItem[];
  requirements: RequirementItem[];
  base: string;
  editable: boolean;
  notify: Notify;
  onOpen: (req: string, id: string) => void;
  load: () => Promise<void>;
  onUpdated: (updated: ProjectFlowView) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draft = useFlowDraft(flow.id, flow.updatedAt, {
    title: flow.title,
    code: flow.code,
    description: flow.description,
    endpointId: flow.endpointId,
  });
  const available = requirements.filter((req) => !flow.bindings.some((b) => b.requirementId === req.id));
  async function act(action: 'save' | 'delete' | 'bind' | 'toggleArchive') {
    if (busy || !editable) return;
    if (
      action === 'delete' &&
      !(await confirmMessage('删除项目主流程「' + flow.title + '」？已绑定的需求画板和页面会保留。', {
        confirmLabel: '删除主流程',
        danger: true,
      }))
    )
      return;
    const nextStatus = flow.status === 'archived' ? 'active' : 'archived';
    if (
      action === 'toggleArchive' &&
      nextStatus === 'archived' &&
      !(await confirmMessage('归档主流程「' + flow.title + '」？归档后将从「按页面」最新基线隐藏，历史需求中的流程画板仍完整保留。', {
        confirmLabel: '归档主流程',
      }))
    )
      return;
    setBusy(true);
    setError('');
    const url = base + '/project-flows/' + encodeURIComponent(flow.id);
    try {
      if (action === 'save') {
        const { projectFlow } = await requestJson<{ projectFlow: ProjectFlowView }>(url, {
          method: 'PUT',
          body: JSON.stringify({ ...draft.patch, expectedUpdatedAt: draft.expectedUpdatedAt }),
        });
        onUpdated(projectFlow);
        draft.reset();
        setEditing(false);
        notify('主流程已更新', 'success');
      } else if (action === 'toggleArchive') {
        const { projectFlow } = await requestJson<{ projectFlow: ProjectFlowView }>(url, {
          method: 'PUT',
          body: JSON.stringify({ status: nextStatus, expectedUpdatedAt: flow.updatedAt }),
        });
        onUpdated(projectFlow);
        notify(nextStatus === 'archived' ? '主流程已归档（已从最新基线隐藏）' : '主流程已恢复为现行状态', 'success');
      } else if (action === 'delete') {
        await requestJson(url, { method: 'DELETE', body: JSON.stringify({ expectedUpdatedAt: flow.updatedAt }) });
        await load();
        notify('项目主流程已删除', 'info');
      } else {
        await requestJson(base + '/requirements/' + encodeURIComponent(target) + '/flows/bind', {
          method: 'POST',
          body: JSON.stringify({ projectFlowId: flow.id, inheritLatest: true }),
        });
        setTarget('');
        await load();
        notify('已绑定到需求', 'success');
      }
    } catch (err) {
      setError(errorText(err, '操作失败，可重试'));
      if (err instanceof ApiError && err.status === 409) await load();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label={'项目主流程 ' + flow.title}
      className={`space-y-3 rounded-xl border border-line p-4 ${flow.status === 'archived' ? 'bg-stone-50 opacity-75' : 'bg-white'}`}
    >
      {editable && editing ? (
        <>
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
              最新内容：{flow.code} · {flow.title} · {flow.description || '无说明'} ·{' '}
              {flow.endpointName || '不限端'}
            </FlowConflict>
          )}
          <fieldset className="flex flex-wrap gap-2" disabled={busy}>
            <input
              className={control}
              aria-label="主流程名称"
              value={draft.fields.title}
              onChange={(e) => draft.change({ title: e.target.value })}
            />
            <input
              className={control}
              aria-label="主流程编号"
              value={draft.fields.code}
              onChange={(e) => draft.change({ code: e.target.value })}
            />
            <input
              className={control}
              aria-label="主流程说明"
              value={draft.fields.description}
              onChange={(e) => draft.change({ description: e.target.value })}
            />
            <select
              className={control}
              aria-label="主流程所属产品端"
              value={draft.fields.endpointId || ''}
              onChange={(e) => draft.change({ endpointId: e.target.value || null })}
            >
              <EndpointOptions endpoints={endpoints} />
            </select>
            <Button
              disabled={!draft.dirty || draft.stale || !draft.fields.title.trim()}
              onClick={() => void act('save')}
            >
              保存
            </Button>
            <Button
              onClick={async () => {
                if (draft.dirty && !(await confirmMessage('放弃本次主流程修改？', { confirmLabel: '放弃修改' })))
                  return;
                draft.reset();
                setEditing(false);
                setError('');
              }}
            >
              取消编辑
            </Button>
          </fieldset>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">
            {flow.code} · {flow.title}
          </h2>
          {flow.status === 'archived' && (
            <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[11px] font-medium text-stone-600">
              已归档（最新基线隐藏）
            </span>
          )}
          <small>{flow.endpointName || '不限产品端'}</small>
          {editable && (
            <>
              <Button size="xs" icon={Pencil} disabled={busy} onClick={() => setEditing(true)}>
                编辑主流程
              </Button>
              <Button size="xs" disabled={busy} onClick={() => void act('toggleArchive')}>
                {flow.status === 'archived' ? '恢复现行' : '归档'}
              </Button>
              <Button size="xs" icon={Trash2} disabled={busy} onClick={() => void act('delete')}>
                删除主流程
              </Button>
            </>
          )}
        </div>
      )}
      {flow.description && !editing && <p className="text-sm text-stone-600">{flow.description}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {flow.bindings.length ? (
          flow.bindings.map((b) => (
            <Button
              key={b.requirementFlowId}
              size="xs"
              onClick={() => onOpen(b.requirementId, b.requirementFlowId)}
            >
              {b.requirementCode} · {b.requirementTitle}（{b.nodeCount} 步）
            </Button>
          ))
        ) : (
          <span>尚未绑定需求</span>
        )}
        {editable && !editing && available.length > 0 && (
          <>
            <select
              className={control}
              aria-label="绑定到需求"
              value={target}
              disabled={busy}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">选择目标需求</option>
              {available.map((req) => (
                <option key={req.id} value={req.id}>
                  {req.code} · {req.title}
                </option>
              ))}
            </select>
            <Button disabled={!target || busy} onClick={() => void act('bind')}>
              绑定
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
