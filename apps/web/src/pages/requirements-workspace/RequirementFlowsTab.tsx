import type { ProjectFlowView as ProjectBlueprint } from '@persim/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { EndpointItem, ProjectSummary } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { ApiError } from '../../lib/api-types';
import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { useUnsavedChanges, useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../components/ui/feedback';
import { Button } from '../../components/ui/Button';
import { ReadError } from '../../components/ui/ReadError';
import { PageSpecEditorDrawer, type PageSpecTarget } from '../../components/PageSpecEditorDrawer';
import { api } from '../../lib/api';
import type { ReviewRequirementFlow } from '../../review-site/types';
import { useFlowResources } from '../flows/editor';
import { RequirementFlowEditor, type ProjectPageOption } from '../flows/RequirementFlowEditor';

export function RequirementFlowsTab({
  project,
  requirementId,
  endpoints,
  onNotify,
  onRefreshPages,
  initialFlowId,
  onSelectFlow,
}: {
  project: ProjectSummary;
  requirementId: string;
  endpoints: EndpointItem[];
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onRefreshPages?: () => void;
  initialFlowId?: string;
  onSelectFlow?: (id: string) => void;
}) {
  const { library } = useConfigAccess();
  const archived = useProjectReadonly();
  const readonly = !library || archived || project.status === 'archived';
  const base = '/api/projects/' + encodeURIComponent(project.id);
  const reqBase = base + '/requirements/' + encodeURIComponent(requirementId) + '/flows';
  const read = useCallback(
    async (signal: AbortSignal) => {
      const opts = { signal };
      const [result, catalog, blueprints, pages] = await Promise.all([
        requestJson<{ flows: ReviewRequirementFlow[] }>(reqBase, opts),
        readonly ? { flows: [] } : requestJson<{ flows: ReviewRequirementFlow[] }>(base + '/flows', opts),
        readonly
          ? { projectFlows: [] }
          : requestJson<{ projectFlows: ProjectBlueprint[] }>(base + '/project-flows', opts),
        readonly ? { pages: [] } : requestJson<{ pages: ProjectPageOption[] }>(base + '/pages', opts),
      ]);
      return {
        flows: result.flows,
        catalog: catalog.flows.filter((f) => f.requirementId !== requirementId),
        blueprints: blueprints.projectFlows,
        pages: pages.pages,
      };
    },
    [base, reqBase, requirementId, readonly],
  );
  const { data, setData, load, error } = useFlowResources(read);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [selected, setSelected] = useState(initialFlowId ?? '');
  const [name, setName] = useState('');
  const [endpoint, setEndpoint] = useState(endpoints.length === 1 ? endpoints[0].id : '');
  const [blueprint, setBlueprint] = useState('');
  const [source, setSource] = useState('');
  const [specTarget, setSpecTarget] = useState<PageSpecTarget | null>(null);
  const specRequest = useRef<AbortController | null>(null);
  useEffect(() => () => specRequest.current?.abort(), []);

  const openPageSpec = async (pageId: string) => {
    specRequest.current?.abort();
    const controller = new AbortController();
    specRequest.current = controller;
    setActionError('');
    try {
      const owner = data?.pages.find(p => p.id === pageId)?.requirementId ?? requirementId;
      const pages = await api.listPages(owner, controller.signal);
      const page = pages.find(p => p.id === pageId);
      if (!page) throw new Error('页面已移除或当前无权读取。');
      if (!controller.signal.aborted) setSpecTarget(page);
    } catch (error) {
      if (!controller.signal.aborted) {
        setActionError(error instanceof Error ? error.message : '页面规格读取失败，请重试');
      }
    }
  };
  const [editorDirty, setEditorDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  useUnsavedChangesGuard('create-board-' + requirementId, !!name.trim(), '待新建流程');
  const flows = data?.flows ?? [];
  const active =
    flows.find((f) => f.id === selected) ?? (!initialFlowId || selected !== initialFlowId ? flows[0] : undefined);

  async function select(id: string) {
    if (id !== active?.id && !(await confirmLeaveIfDirty('切换画板'))) return;
    setSelected(id);
    onSelectFlow?.(id);
  }
  async function create(kind: 'create' | 'bind' | 'clone') {
    if (busy || readonly) return;
    if (
      editorDirty &&
      !(await confirmMessage('打开新画板将放弃当前画板的未保存修改。', { confirmLabel: '放弃修改并打开' }))
    )
      return;
    setBusy(true);
    setActionError('');
    try {
      const path = kind === 'create' ? '' : '/' + kind;
      const input =
        kind === 'create'
          ? { title: name.trim(), endpointId: endpoint || null, nodes: [] }
          : kind === 'bind'
            ? { projectFlowId: blueprint, inheritLatest: true }
            : { sourceFlowId: source };
      const { flow } = await requestJson<{ flow: ReviewRequirementFlow }>(reqBase + path, {
        method: 'POST',
        body: JSON.stringify(input),
      });
      if (!mounted.current) return;
      if (kind === 'create') setName('');
      else if (kind === 'bind') setBlueprint('');
      else setSource('');
      setSelected(flow.id);
      setData((prev) => (prev ? { ...prev, flows: [...prev.flows.filter((f) => f.id !== flow.id), flow] } : prev));
      onNotify(
        kind === 'bind' ? '已绑定项目主流程' : kind === 'clone' ? '已继承历史流程' : '已新建主流程',
        'success',
      );
      await load();
      // The saved board now owns the shareable URL. Keep an unfinished creation form in place.
      if (mounted.current && (kind === 'create' || !name.trim())) onSelectFlow?.(flow.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '操作失败，可重试');
    } finally {
      setBusy(false);
    }
  }
  async function remove(flow: ReviewRequirementFlow) {
    if (
      readonly ||
      busy ||
      !(await confirmMessage('删除画板「' + flow.title + '」？已有页面会保留。', {
        confirmLabel: '删除画板',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setActionError('');
    try {
      await requestJson(reqBase + '/' + encodeURIComponent(flow.id), {
        method: 'DELETE',
        body: JSON.stringify({ expectedUpdatedAt: flow.updatedAt }),
      });
      if (active?.id === flow.id) {
        setSelected('');
        onSelectFlow?.('');
      }
      await load();
      onNotify('画板已删除', 'success');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '删除失败');
      if (err instanceof ApiError && err.status === 409) await load();
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <ReadError message={error} retry={() => void load()} />
    ) : (
      <p role="status">正在加载流程画板…</p>
    );
  const available = data.blueprints.filter((bp) => !flows.some((f) => f.projectFlowId === bp.id));
  return (
    <div className="space-y-3">
      {error && <ReadError message={error} retry={() => void load()} />}
      {actionError && (
        <p role="alert" className="text-sm text-rose-700">
          {actionError}
        </p>
      )}
      {!readonly && (
        <fieldset
          disabled={busy}
          className="flex flex-wrap gap-3 rounded-xl border border-line bg-white p-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="rounded border border-line p-2"
              aria-label="新建主流程名称"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="新建主流程名称"
            />
            <select
              aria-label="新画板产品端"
              className="rounded border border-line p-2"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
            >
              <option value="">不限产品端</option>
              {endpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.name}
                </option>
              ))}
            </select>
            <Button icon={Plus} disabled={!name.trim()} onClick={() => void create('create')}>
              新建主流程
            </Button>
          </div>
          {available.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                aria-label="待绑定项目主流程"
                value={blueprint}
                onChange={(e) => setBlueprint(e.target.value)}
                className="max-w-48 rounded border border-line p-2"
              >
                <option value="">选择项目主流程</option>
                {available.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} {b.title} · {b.endpointName || '不限端'}
                  </option>
                ))}
              </select>
              <Button disabled={!blueprint} onClick={() => void create('bind')}>
                绑定主流程
              </Button>
            </div>
          )}
          {data.catalog.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                aria-label="历史需求流程"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="max-w-48 rounded border border-line p-2"
              >
                <option value="">选择历史需求流程</option>
                {data.catalog.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.requirementCode} · {f.title} · {f.endpointName || '不限端'}
                  </option>
                ))}
              </select>
              <Button disabled={!source} onClick={() => void create('clone')}>
                继承流程
              </Button>
            </div>
          )}
        </fieldset>
      )}
      {!active && (
        <p role="status">
          {selected && selected === initialFlowId ? '所选画板已删除或不可见。' : '当前需求暂无流程画板。'}
        </p>
      )}
      {!!flows.length && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <nav aria-label="需求画板" className="space-y-1 lg:col-span-3">
            {flows.map((flow) => (
              <div className="flex items-center gap-1 rounded-lg border border-line bg-white p-1" key={flow.id}>
                <button
                  className="min-w-0 flex-1 rounded-md px-2 py-1 text-left text-xs aria-current:bg-brand-soft"
                  aria-current={flow.id === active?.id ? 'true' : undefined}
                  onClick={() => void select(flow.id)}
                >
                  <strong>{flow.title}</strong>
                  <span className="block text-stone-500">
                    {flow.endpointName || '不限端'} · {flow.nodes.length} 个主步骤
                  </span>
                </button>
                {!readonly && (
                  <Button
                    disabled={busy}
                    icon={Trash2}
                    iconOnly
                    aria-label={'删除画板 ' + flow.title}
                    onClick={() => void remove(flow)}
                  />
                )}
              </div>
            ))}
          </nav>
          {active && (
            <RequirementFlowEditor
              key={active.id}
              base={reqBase}
              flow={active}
              allFlows={data.flows}
              pages={data.pages}
              readonly={readonly}
              notify={onNotify}
              onDirty={setEditorDirty}
              onUpdated={(flow) =>
                setData((prev) =>
                  prev ? { ...prev, flows: prev.flows.map((f) => (f.id === flow.id ? flow : f)) } : prev,
                )
              }
              reload={load}
              onRefreshPages={onRefreshPages}
              onEditPageSpec={!readonly ? (pid) => void openPageSpec(pid) : undefined}
              previewUrl={
                active.nodes[0]?.pageId
                  ? `/preview/${encodeURIComponent(project.slug)}?req=${encodeURIComponent(requirementId)}&page=${encodeURIComponent(active.nodes[0].pageId)}&flow=${encodeURIComponent(active.id)}`
                  : undefined
              }
            />
          )}
        </div>
      )}
      <PageSpecEditorDrawer
        open={Boolean(specTarget)}
        projectId={project.id}
        page={specTarget}
        allPages={data?.pages ?? []}
        enableAiPolish
        onClose={() => setSpecTarget(null)}
        onSaved={() => {
          onRefreshPages?.();
        }}
      />
    </div>
  );
}
