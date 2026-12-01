import { useConfigAccess } from '../../components/workbench-access';

import { navigateChoices } from '../../components/ui/choice-navigation';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Download, FileUp, History, LayoutTemplate, Loader2, Plus, Rocket, Sparkles, Undo2, Zap } from 'lucide-react';

import type {
  ProjectSummary,
  UiLibraryDetailResponse,
  UiLibraryEndpointSummary,
  UiLibraryGapRecord,
  UiLibraryIssue,
  UiLibraryItemKind,
  UiLibraryItemRecord
} from '@persim/shared';
import { api, type PrototypeTemplateItem } from '../../lib/api';

import { uiLibraryIssues } from '../../lib/api/ui-library';

import { Button } from '../../components/ui/Button';

import { Card } from '../../components/ui/Card';

import { confirmMessage, promptAction } from '../../components/ui/feedback';

import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';

import { ENDPOINT_KIND_META } from './shared';

import { ItemEditor, draftFromItem, draftToPayload, newDraft, type ItemDraft } from './ui-library/ItemEditor';

import { ImportDialog } from './ui-library/ImportDialog';
import { formatTimestamp } from '../../lib/format';


interface UiLibraryTabProps {
  project: ProjectSummary;
  initialEndpointId?: string;
  onEndpointChange?: (endpointId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type Selection = { type: 'item'; code: string } | { type: 'new'; kind: UiLibraryItemKind } | { type: 'gaps' } | null;

const isMobileKind = (kind: string) => kind === 'mobile' || kind === 'miniprogram' || kind === 'h5';
const familyPrefix = (kind: string) => (isMobileKind(kind) ? 'app' : 'admin');

export function UiLibraryTab({ project, initialEndpointId, onEndpointChange, onNotify }: UiLibraryTabProps) {
  const { library: canEdit } = useConfigAccess();
  const [summaries, setSummaries] = useState<UiLibraryEndpointSummary[] | null>(null);
  const [epId, setEpId] = useState(initialEndpointId ?? '');
  const activeEndpointId = useRef(epId);
  activeEndpointId.current = epId;
  const [detail, setDetail] = useState<UiLibraryDetailResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [draft, setDraft] = useState<ItemDraft | null>(null);
  const [baseline, setBaseline] = useState('');
  const [issues, setIssues] = useState<UiLibraryIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [templates, setTemplates] = useState<PrototypeTemplateItem[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [autopilot, setAutopilot] = useState<Awaited<ReturnType<typeof api.getProjectAutopilotReadiness>> | null>(null);

  const activeProject = useRef(project.id);
  activeProject.current = project.id;
  const readinessGeneration = useRef(0);
  const loadAutopilot = useCallback(async () => {
    if (activeProject.current !== project.id) return;
    try {
      const seq = ++readinessGeneration.current;
      const result = await api.getProjectAutopilotReadiness(project.id);
      if (seq === readinessGeneration.current) setAutopilot(result);
    } catch {
      // Non-critical readiness banner
    }
  }, [project.id]);

  useEffect(() => {
    setAutopilot(null);
    void loadAutopilot();
    return () => { readinessGeneration.current++; };
  }, [loadAutopilot]);

  const loadSummaries = useCallback(async () => {
    try {
      const res = await api.listUiLibraries(project.id);
      setSummaries(res.endpoints);
      setEpId(cur => {
        if (cur && res.endpoints.some(e => e.endpoint.id === cur)) return cur;
        if (initialEndpointId && res.endpoints.some(e => e.endpoint.id === initialEndpointId)) return initialEndpointId;
        return res.endpoints[0]?.endpoint.id ?? '';
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '加载界面库失败');
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  const applyDetail = useCallback((next: UiLibraryDetailResponse) => {
    if (next.endpoint.id !== activeEndpointId.current) return;
    setDetail(next);
    setSummaries(prev =>
      prev?.map(s =>
        s.endpoint.id === next.endpoint.id
          ? {
              ...s,
              library: next.library,
              componentCount: next.items.filter(i => i.kind === 'component').length,
              sceneCount: next.items.filter(i => i.kind === 'scene').length,
              openGapCount: next.gaps.filter(g => g.status === 'open').length
            }
          : s
      ) ?? prev
    );
  }, []);

  useEffect(() => {
    if (!epId) return;
    let cancelled = false;
    setLoadError('');
    setDetail(null);
    setLoading(true);
    setSelection(null);
    setDraft(null);
    api
      .getUiLibrary(project.id, epId)
      .then(res => {
        if (!cancelled) applyDetail(res);
      })
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : '加载界面库失败'); })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [epId, project.id, retry, applyDetail]);

  const endpoint = detail?.endpoint.id === epId ? detail.endpoint : undefined;
  const library = detail?.library ?? null;
  const items = detail?.items ?? [];
  const scenes = items.filter(i => i.kind === 'scene');
  const components = items.filter(i => i.kind === 'component');
  const openGaps = (detail?.gaps ?? []).filter(g => g.status === 'open');
  const identity = useMemo(
    () => (detail ? { endpointName: detail.endpoint.name, projectName: detail.projectName, logoUrl: detail.endpoint.logoUrl } : null),
    [detail]
  );
  const grouped = useMemo(() => {
    const map = new Map<string, UiLibraryItemRecord[]>();
    for (const c of components) {
      const key = c.category || '未分类';
      const group = map.get(key);
      if (group) group.push(c);
      else map.set(key, [c]);
    }
    return [...map.entries()];
  }, [components]);

  useEffect(() => {
    if (!endpoint || library) return;
    let current = true;
    api
      .listPrototypeTemplates()
      .then(list => {
        if (!current) return;
        const mobile = isMobileKind(endpoint.kind);
        setTemplates(list.filter(t => isMobileKind(t.endpointKind) === mobile));
      })
      .catch(() => { if (current) setTemplates([]); });
    return () => { current = false; };
  }, [endpoint, library]);

  const dirty = Boolean(draft && JSON.stringify(draft) !== baseline);
  useUnsavedChangesGuard(`ui-library:${project.id}`, dirty, '界面模板库');

  const confirmLeave = async () =>
    !dirty ||
    (await confirmMessage('当前条目的修改还没保存，离开会丢失。', {
      confirmLabel: '放弃修改',
      cancelLabel: '留下继续编辑',
      danger: true
    }));

  const open = async (next: Selection, seed?: Partial<ItemDraft>) => {
    if (!(await confirmLeave())) return;
    setIssues([]);
    setSelection(next);
    let d: ItemDraft | null = null;
    if (next?.type === 'item') {
      const item = items.find(i => i.code === next.code);
      d = item ? draftFromItem(item) : null;
    } else if (next?.type === 'new' && endpoint) {
      d = newDraft(next.kind, familyPrefix(endpoint.kind), seed);
    }
    setDraft(d);
    setBaseline(d ? JSON.stringify(d) : '');
  };

  const switchEndpoint = async (id: string) => {
    if (busy || saving || id === epId || !(await confirmLeave())) return;
    setDraft(null);
    setDetail(null);
    setTemplates([]);
    setTemplateId('');
    setShowImport(false);
    setShowHistory(false);
    setEpId(id);
    onEndpointChange?.(id);
  };

  const create = async () => {
    if (!endpoint) return;
    setBusy(true);
    try {
      const res = await api.createUiLibrary(project.id, endpoint.id, { templateId: templateId || null });
      applyDetail(res);
      onNotify(res.warnings?.length ? `已创建草稿；${res.warnings.join('；')}` : '已创建界面库草稿', res.warnings?.length ? 'info' : 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!endpoint || !draft) return;
    setSaving(true);
    setIssues([]);
    try {
      const res = await api.saveUiLibraryItem(project.id, endpoint.id, {
        kind: draft.kind,
        item: draftToPayload(draft),
        previousCode: draft.previousCode,
        fromGapId: draft.previousCode ? undefined : draft.fromGapId
      });
      const fresh = await api.getUiLibrary(project.id, endpoint.id);
      applyDetail(fresh);
      if (activeEndpointId.current !== endpoint.id) return;
      const d = draftFromItem(res.item);
      setDraft(d);
      setBaseline(JSON.stringify(d));
      setSelection({ type: 'item', code: res.item.code });
      setIssues(res.warnings);
      onNotify('已保存草稿', 'success');
    } catch (err) {
      const list = uiLibraryIssues(err);
      setIssues(list.length ? list : [{ path: '', message: err instanceof Error ? err.message : '保存失败' }]);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!endpoint || !draft?.previousCode) return;
    if (!(await confirmMessage(`从草稿删除「${draft.name || draft.code}」？已发布的版本不受影响。`, { confirmLabel: '删除', danger: true }))) return;
    try {
      await api.deleteUiLibraryItem(project.id, endpoint.id, draft.previousCode);
      applyDetail(await api.getUiLibrary(project.id, endpoint.id));
      if (activeEndpointId.current !== endpoint.id) return;
      setDraft(null);
      setSelection(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const publish = async () => {
    if (!endpoint || !library) return;
    if (dirty && !(await confirmLeave())) return;
    // The draft the person is looking at; the server refuses if it changed meanwhile.
    const reviewedDraftToken = detail?.draftToken ?? '';
    const note = await promptAction({
      title: `发布 v${library.publishedVersion + 1}`,
      body: `发布后，新生成的原型和协作工单改用 v${library.publishedVersion + 1}；已有页面不会被自动改动。更新说明：`,
      placeholder: '例如：补齐地址选择器，筛选栏按钮顺序调整',
      confirmLabel: '发布'
    });
    if (note === null) return;
    setBusy(true);
    try {
      const res = await api.publishUiLibrary(project.id, endpoint.id, note, reviewedDraftToken);
      applyDetail(res.detail);
      setDraft(null);
      setSelection(null);
      void loadAutopilot();
      onNotify(`已发布 v${res.version}${res.resolvedGaps ? `，补齐 ${res.resolvedGaps} 个待补控件` : ''}`, 'success');
    } catch (err) {
      const list = uiLibraryIssues(err);
      onNotify(list.length ? `${err instanceof Error ? err.message : '发布失败'}：${list[0]!.message}` : err instanceof Error ? err.message : '发布失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const syncStarter = async () => {
    if (!endpoint || !library) return;
    setBusy(true);
    try {
      const res = await api.syncUiLibraryStarter(project.id, endpoint.id);
      applyDetail(res.detail);
      void loadAutopilot();
      if (res.totalAdded === 0) {
        onNotify('标准业务控件与场景页已全部齐备，无需补全', 'info');
      } else {
        onNotify(
          `已补全 ${res.addedComponents.length} 个标准控件、${res.addedScenes.length} 个场景页（不覆盖已有修改），请发布生效`,
          'success'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '补全标准控件失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const restore = async (version: number) => {
    if (!endpoint) return;
    if (!(await confirmMessage(`用 v${version} 的内容覆盖当前草稿？设计变量不变，发布后才生效。`, { confirmLabel: '覆盖草稿', danger: true }))) return;
    try {
      applyDetail(await api.restoreUiLibraryVersion(project.id, endpoint.id, version));
      if (activeEndpointId.current !== endpoint.id) return;
      setDraft(null);
      setSelection(null);
      onNotify(`草稿已换成 v${version} 的内容`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复失败', 'error');
    }
  };

  const setGap = async (gap: UiLibraryGapRecord, status: 'open' | 'dismissed') => {
    if (!endpoint) return;
    try {
      await api.setUiLibraryGapStatus(project.id, endpoint.id, gap.id, status);
      applyDetail(await api.getUiLibrary(project.id, endpoint.id));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const retryPanel = <div role="alert" className="p-4 text-xs">{loadError} <Button onClick={() => {
    setLoadError('');
    if (!summaries) void loadSummaries();
    else setRetry(n => n + 1);
  }}>重试</Button></div>;
  if (!summaries && loadError) return retryPanel;
  if (!summaries) {
    return <div className="py-16 text-center text-xs text-stone-400">正在加载…</div>;
  }
  if (summaries.length === 0) {
    return (
      <Card title="界面模板库">
        <p className="text-xs text-stone-500">先在「产品端配置」里添加端，每个产品端各有一份界面库。</p>
      </Card>
    );
  }

  const status = library
    ? library.publishedVersion > 0
      ? `v${library.publishedVersion} 生效中${library.draftDirty ? ' · 有未发布的改动' : ''}`
      : '未发布，AI 暂不使用'
    : '';

  return (
    <div className="space-y-4">
      {autopilot?.projectId === project.id && (
        <div className="rounded-2xl border border-brand-border/80 bg-brand-soft/40 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <Zap className="w-4 h-4 text-brand shrink-0" />
              <span className="font-semibold text-stone-900">AI 自运转协同就绪度：{autopilot.score}%</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                autopilot.level === 'autopilot'
                  ? 'bg-emerald-100 text-emerald-800'
                  : autopilot.level === 'assisted'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-stone-100 text-stone-600'
              }`}>
                {autopilot.level === 'autopilot' ? '自运转就绪' : autopilot.level === 'assisted' ? '半自动协同' : '待配置'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px] text-stone-600">
              {autopilot.pillars.map(p => (
                <span key={p.key} className="px-2 py-0.5 rounded-md bg-white/90 border border-line/70">
                  {p.title} {p.score}/{p.maxScore}
                </span>
              ))}
            </div>
          </div>
          {autopilot.matchedRulesByStage.prototype.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-600">
              <span className="text-stone-500">原型阶段生效规则</span>
              {autopilot.matchedRulesByStage.prototype.slice(0, 6).map(s => (
                <span key={s.id} className="px-2 py-0.5 rounded-full bg-white border border-brand-border/60 text-brand-ink text-[10px]" title={s.summary}>
                  {s.title}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {!canEdit && <p className="text-xs text-stone-500">仅管理员、产品经理或设计可修改界面库。</p>}
      <div className="flex flex-wrap gap-2" onKeyDown={navigateChoices} role="tablist" aria-label="选择产品端">
        {summaries.map(s => (
          <button
            key={s.endpoint.id}
            type="button"
            role="tab" tabIndex={s.endpoint.id === epId ? 0 : -1}
            aria-selected={s.endpoint.id === epId}
            onClick={() => void switchEndpoint(s.endpoint.id)}
            className={`h-9 px-3 rounded-xl border text-xs flex items-center gap-2 ${
              s.endpoint.id === epId ? 'bg-white border-brand-border text-stone-900 shadow-2xs' : 'bg-canvas border-line text-stone-600 hover:bg-white'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.endpoint.brandColor }} />
            <span className="font-medium">{s.endpoint.name}</span>
            <span className="text-stone-400">
              {s.library ? (s.library.publishedVersion ? `v${s.library.publishedVersion}` : '草稿') : '未建库'}
            </span>
            {s.openGapCount > 0 && <span className="rounded-full bg-amber-100 text-amber-800 px-1.5 text-[10px]">待补 {s.openGapCount}</span>}
          </button>
        ))}
      </div>

      {loadError ? retryPanel : loading || !endpoint ? (
        <div className="py-16 flex justify-center text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
      ) : !library ? (
        <Card
          title={`${endpoint.name} · 还没有界面库`}
          description="本端复用的控件和标杆页，AI 生成原型时统一照着用。"
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">
              <span className="block text-[11px] text-stone-500 mb-1">起步包</span>
              <select disabled={!canEdit} className="h-8 rounded-lg border border-line bg-white px-2 text-xs" value={templateId} onChange={e => setTemplateId(e.target.value)}>
                <option value="">通用基础包（{isMobileKind(endpoint.kind) ? '移动端' : '管理后台'}）</option>
                {templates.map(t => (
                  <option key={t.id} value={t.id}>
                    通用基础包 + {t.name}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={!canEdit} variant="primary" icon={LayoutTemplate} loading={busy} onClick={() => void create()}>
              创建界面库
            </Button>
            <Button disabled={!canEdit} icon={FileUp} onClick={() => setShowImport(true)}>
              导入
            </Button>
          </div>
          <p className="mt-3 text-[11px] text-stone-400">
            含 {isMobileKind(endpoint.kind)
              ? '14 个标准控件（导航栏、搜索栏、金刚区、卡片、步进器、图片上传、时间轴、底部栏等）、4 个场景页（首页、列表、详情、表单）'
              : '18 个标准控件（页头、筛选栏、数据表格、弹窗、抽屉、步骤条、详情网格、文件上传、批量操作、图表卡等）、4 个场景页（列表、表单、详情、看板）'}
          </p>
        </Card>
      ) : (
        <>
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-3 px-5 py-3.5">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-stone-900">{library.name}</h2>
                <p className={`text-[11px] ${library.publishedVersion && !library.draftDirty ? 'text-stone-500' : 'text-amber-700'}`}>{status}</p>
              </div>
              <Button disabled={!canEdit || busy} icon={Sparkles} onClick={() => void syncStarter()} title="把最新标准业务控件/场景页中本库缺少的项一键补入草稿，不覆盖已有修改">
                一键补全标准控件
              </Button>
              <Button disabled={!canEdit} icon={FileUp} onClick={() => setShowImport(true)}>
                导入
              </Button>
              <a
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-line bg-white text-xs text-stone-700 hover:bg-canvas"
                href={api.uiLibraryExportUrl(project.id, endpoint.id, library.draftDirty || !library.publishedVersion ? 'draft' : 'latest')}
                download
              >
                <Download className="w-3.5 h-3.5" />
                导出{library.draftDirty || !library.publishedVersion ? '草稿' : ` v${library.publishedVersion}`}
              </a>
              {detail!.versions.length > 0 && (
                <Button icon={History} variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>
                  历史版本
                </Button>
              )}
              <Button
                variant="primary"
                icon={Rocket}
                loading={busy}
                disabled={!canEdit || busy || (!library.draftDirty && library.publishedVersion > 0)}
                onClick={() => void publish()}
              >
                发布 v{library.publishedVersion + 1}
              </Button>
            </div>
            {showHistory && (
              <ul className="border-t border-line/70 divide-y divide-line/60 text-xs">
                {detail!.versions.map(v => (
                  <li key={v.version} className="flex items-center gap-3 px-5 py-2">
                    <span className="font-mono font-semibold text-stone-800 w-10">v{v.version}</span>
                    <span className="flex-1 min-w-0 truncate text-stone-600">{v.note || '（没写说明）'}</span>
                    <span className="text-stone-400">
                      {v.itemCount} 项 · {v.publishedBy} · {formatTimestamp(v.publishedAt, '—')}
                    </span>
                    <a className="text-stone-500 hover:text-stone-900" href={api.uiLibraryExportUrl(project.id, endpoint.id, v.version)} download>
                      导出
                    </a>
                    <Button disabled={!canEdit} size="xs" variant="ghost" icon={Undo2} onClick={() => void restore(v.version)}>
                      恢复到草稿
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
            <nav className="space-y-4 text-xs" aria-label="界面库目录">
              <CatalogGroup canEdit={canEdit}
                title={`场景页 ${scenes.length}`}
                onAdd={() => void open({ type: 'new', kind: 'scene' })}
                addLabel="新建场景页"
              >
                {scenes.map(s => (
                  <CatalogItem key={s.code} item={s} active={selection?.type === 'item' && selection.code === s.code} onClick={() => void open({ type: 'item', code: s.code })} />
                ))}
              </CatalogGroup>
              <CatalogGroup canEdit={canEdit}
                title={`控件 ${components.length}`}
                onAdd={() => void open({ type: 'new', kind: 'component' })}
                addLabel="新建控件"
              >
                {grouped.map(([category, list]) => (
                  <div key={category}>
                    <div className="px-2 pt-1.5 pb-0.5 text-[10px] text-stone-400">{category}</div>
                    {list.map(c => (
                      <CatalogItem key={c.code} item={c} active={selection?.type === 'item' && selection.code === c.code} onClick={() => void open({ type: 'item', code: c.code })} />
                    ))}
                  </div>
                ))}
              </CatalogGroup>
              <button
                type="button"
                onClick={() => void open({ type: 'gaps' })}
                className={`w-full flex items-center justify-between rounded-lg px-2 py-1.5 ${selection?.type === 'gaps' ? 'bg-brand-soft text-brand-ink' : 'hover:bg-canvas text-stone-700'}`}
              >
                <span className="font-semibold">待补控件</span>
                <span className={`rounded-full px-1.5 text-[10px] ${openGaps.length ? 'bg-amber-100 text-amber-800' : 'bg-stone-100 text-stone-500'}`}>{openGaps.length}</span>
              </button>
            </nav>

            <Card padded>
              {selection?.type === 'gaps' ? (
                <fieldset disabled={!canEdit}><GapList gaps={detail!.gaps} onFill={g => void open({ type: 'new', kind: 'component' }, { code: g.suggestedCode || `${familyPrefix(endpoint.kind)}.`, purpose: g.purpose, devNotes: g.suggestion, fromGapId: g.id })} onSet={setGap} /></fieldset>
              ) : draft ? (
                <ItemEditor readOnly={!canEdit}
                  draft={draft}
                  onChange={setDraft}
                  componentCodes={components.map(c => ({ code: c.code, name: c.name }))}
                  previewCss={detail!.previewCss}
                  previewJs={detail!.previewJs}
                  identity={identity!}
                  isMobile={isMobileKind(endpoint.kind)}
                  saving={saving}
                  issues={issues}
                  dirty={dirty || !draft.previousCode}
                  onSave={() => void save()}
                  onDelete={draft.previousCode ? () => void remove() : undefined}
                />
              ) : (
                <div className="py-14 text-center text-xs text-stone-400">从左侧选一个场景页或控件查看和编辑</div>
              )}
            </Card>
          </div>
        </>
      )}

      {showImport && endpoint && (
        <ImportDialog
          projectId={project.id}
          endpoint={endpoint}
          hasLibrary={Boolean(library)}
          onClose={() => setShowImport(false)}
          onImported={(next, report) => {
            setShowImport(false);
            applyDetail(next);
            setDraft(null);
            setSelection(null);
            onNotify(`已导入草稿：新增 ${report.added.length}，修改 ${report.updated.length}，删除 ${report.removed.length}`, 'success');
          }}
        />
      )}
    </div>
  );
}

function CatalogGroup({ canEdit, title, onAdd, addLabel, children }: { canEdit: boolean; title: string; onAdd: () => void; addLabel: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between px-2 pb-1">
        <span className="font-semibold text-stone-800">{title}</span>
        <Button size="xs" variant="ghost" icon={Plus} iconOnly disabled={!canEdit} aria-label={addLabel} title={addLabel} onClick={onAdd} />
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function CatalogItem({ item, active, onClick }: { item: UiLibraryItemRecord; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={`w-full text-left rounded-lg px-2 py-1.5 ${active ? 'bg-brand-soft text-brand-ink' : 'hover:bg-canvas text-stone-700'}`}
    >
      <span className="block truncate">{item.name}</span>
      <span className="block truncate font-mono text-[10px] text-stone-400">{item.code}</span>
    </button>
  );
}

function GapList({
  gaps,
  onFill,
  onSet
}: {
  gaps: UiLibraryGapRecord[];
  onFill: (gap: UiLibraryGapRecord) => void;
  onSet: (gap: UiLibraryGapRecord, status: 'open' | 'dismissed') => void;
}) {
  if (gaps.length === 0) {
    return <div className="py-14 text-center text-xs text-stone-400">AI 生成原型时缺的控件会出现在这里</div>;
  }
  const label = { open: '待补', resolved: '已补齐', dismissed: '已忽略' } as const;
  return (
    <ul className="space-y-3 text-xs">
      {gaps.map(g => (
        <li key={g.id} className={`rounded-xl border px-4 py-3 ${g.status === 'open' ? 'border-amber-200 bg-amber-50/40' : 'border-line bg-white opacity-75'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-stone-900">{g.purpose}</span>
            {g.suggestedCode && <span className="font-mono text-[11px] text-stone-500">{g.suggestedCode}</span>}
            <span className="rounded-full bg-white border border-line px-1.5 text-[10px] text-stone-500">
              {label[g.status]}
              {g.status === 'resolved' && g.resolvedVersion ? ` · v${g.resolvedVersion}` : ''}
            </span>
            {g.reportCount > 1 && <span className="text-[11px] text-stone-400">{g.reportCount} 次上报</span>}
          </div>
          {g.suggestion && <p className="mt-1 text-stone-600">建议做法：{g.suggestion}</p>}
          {g.sourcePages.length > 0 && (
            <p className="mt-1 text-stone-500">出处：{g.sourcePages.map(p => `${p.code} ${p.title}`).join('、')}</p>
          )}
          <div className="mt-2 flex gap-2">
            {g.status === 'open' && (
              <>
                <Button size="xs" variant="primary" icon={Plus} onClick={() => onFill(g)}>
                  补成控件
                </Button>
                <Button size="xs" variant="ghost" onClick={() => onSet(g, 'dismissed')}>
                  忽略
                </Button>
              </>
            )}
            {g.status === 'dismissed' && (
              <Button size="xs" variant="ghost" onClick={() => onSet(g, 'open')}>
                恢复
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
