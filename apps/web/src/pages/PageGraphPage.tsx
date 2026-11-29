import { brandBadgeStyle } from '../lib/brand';
import { confirmMessage } from '../components/ui/feedback';
import { CountBadge, PageContainer, PageHeader } from '../components/ui/PageLayout';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FolderTree,
  GitBranch,
  GitFork,
  Link2,
  Loader2,
  Monitor,
  Network,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Tablet,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { EndpointItem, ProjectSummary, RequirementItem } from '@persim/shared';
import {
  api,
  ApiError,
  type PageGraphEdge,
  type PageGraphNode,
  type PageGraphResponse,
  type PageLinkType,
} from '../lib/api';
import { Button } from '../components/ui/Button';
import { SegmentedToggle } from '../components/ui/SegmentedToggle';
import { copyText } from '../lib/clipboard';
import { saveTextFile } from '../lib/download';
import { PageFlowDiagram } from './page-graph/PageFlowDiagram';

interface PageGraphPageProps {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onNavigateRequirement: (requirementId: string, pageId?: string) => void;
}

type HealthFilter = 'all' | 'orphan' | 'dead_end' | 'unfiled' | 'broken';
/** v2.15: the 「跨端流转与检查」 tab became the diagram view of this page. */
type GraphLayout = 'directory' | 'diagram';
type GraphSource = 'live' | 'published';

const LAYOUT_STORAGE_KEY = 'suria.pageGraph.layout';

function readStoredLayout(): GraphLayout {
  try {
    return window.localStorage.getItem(LAYOUT_STORAGE_KEY) === 'diagram' ? 'diagram' : 'directory';
  } catch {
    return 'directory';
  }
}

const LINK_TYPE_META: Record<PageLinkType, { label: string; cls: string }> = {
  same_end: { label: '页面跳转', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  // Legacy rows only: new cross-endpoint links are no longer accepted.
  cross_end: { label: '跨端流转', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  modal_sub: { label: '弹窗/子页', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
};

const ORIGIN_LABEL: Record<string, string> = {
  manual: '手动补线',
  auto_scan: '自动扫描',
  ai_declared: 'AI 标注',
};

function EndpointKindIcon({ kind }: { kind: string }) {
  if (kind === 'desktop') return <Monitor className="w-3.5 h-3.5" />;
  if (kind === 'tablet') return <Tablet className="w-3.5 h-3.5" />;
  return <Smartphone className="w-3.5 h-3.5" />;
}

export function PageGraphPage({
  project,
  onNotify,
  onNavigateRequirement,
}: PageGraphPageProps) {
  const [graph, setGraph] = useState<PageGraphResponse | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [endpointFilter, setEndpointFilter] = useState<string>('');
  const [requirementFilter, setRequirementFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [brokenBannerOpen, setBrokenBannerOpen] = useState(false);

  // Selection
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // View: directory cards or link diagram; working drafts or the published version.
  const [layout, setLayout] = useState<GraphLayout>(readStoredLayout);
  const [source, setSource] = useState<GraphSource>('live');
  const changeLayout = (next: GraphLayout) => {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // remembering the view is a convenience only
    }
  };

  // Manual link form state
  const [addingLink, setAddingLink] = useState(false);
  const [linkTargetPageId, setLinkTargetPageId] = useState('');
  const [linkTargetCode, setLinkTargetCode] = useState('');
  const [linkTriggerLabel, setLinkTriggerLabel] = useState('');
  const [linkType, setLinkType] = useState<PageLinkType>('same_end');
  const [linkParamsNote, setLinkParamsNote] = useState('');
  const [submittingLink, setSubmittingLink] = useState(false);
  const [deletingLinkId, setDeletingLinkId] = useState<string | null>(null);

  // Clone / revision modal state
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [cloneTargetReqId, setCloneTargetReqId] = useState('');
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneMenuPath, setCloneMenuPath] = useState('');
  const [cloning, setCloning] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [eps, reqs] = await Promise.all([
        api.listEndpoints(project.id).catch(() => []),
        api.listRequirements(project.id).catch(() => []),
      ]);
      setEndpoints(eps);
      setRequirements(reqs);
    } catch {
      // non-fatal
    }
  }, [project.id]);

  // Only the newest request may update the page: a slow draft reply must not land on top of the published view.
  const graphRequestRef = useRef(0);
  const shownViewRef = useRef<'live' | 'published'>('live');
  const loadGraph = useCallback(async () => {
    const requestId = ++graphRequestRef.current;
    setLoading(true);
    try {
      const res = await api.getPageGraph(project.id, {
        endpointId: endpointFilter || undefined,
        requirementId: requirementFilter || undefined,
        published: source === 'published',
      });
      if (requestId !== graphRequestRef.current) return;
      shownViewRef.current = res.view ?? 'live';
      setGraph(res);
      // The published version was withdrawn meanwhile: fall back to drafts instead of showing them under the wrong label.
      if (source === 'published' && res.view !== 'published') setSource('live');
      setSelectedNodeId((prev) =>
        prev && res.nodes.some((n) => n.id === prev) ? prev : null
      );
    } catch (err) {
      if (requestId !== graphRequestRef.current) return;
      // A failed switch goes back to the version still on screen, so the switch, the data and the exports agree.
      if (source !== shownViewRef.current) setSource(shownViewRef.current);
      onNotify(err instanceof Error ? err.message : '加载页面关系网失败', 'error');
    } finally {
      if (requestId === graphRequestRef.current) setLoading(false);
    }
  }, [project.id, endpointFilter, requirementFilter, source, onNotify]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);
  // A write that finishes after the user switched version or filters must refresh what is on screen now,
  // not the version it started from.
  const loadGraphRef = useRef(loadGraph);
  loadGraphRef.current = loadGraph;

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  const health = graph?.health ?? {
    totalNodes: 0,
    totalEdges: 0,
    orphanCount: 0,
    deadEndCount: 0,
    brokenCount: 0,
    orphanPageIds: [],
    deadEndPageIds: [],
    brokenLinks: [],
  };
  const unfiledCount = health.unfiledCount ?? 0;

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // v2.17: the endpoint / requirement filters and the endpoint columns follow the version on screen
  // (the published one lists its frozen endpoints and requirements). The draft lists stay for writes.
  const shownEndpoints: Array<{ id: string; name: string; kind?: string; brandColor?: string }> =
    graph?.versionEndpoints ?? endpoints;
  const shownRequirements: Array<{ id: string; code: string; title: string }> =
    graph?.versionRequirements ?? requirements;
  // A filter picked in one version that does not exist in the other is dropped instead of silently matching nothing.
  useEffect(() => {
    if (!graph?.versionEndpoints || !endpointFilter) return;
    if (!graph.versionEndpoints.some((ep) => ep.id === endpointFilter)) setEndpointFilter('');
  }, [graph, endpointFilter]);
  useEffect(() => {
    if (!graph?.versionRequirements || !requirementFilter) return;
    if (!graph.versionRequirements.some((req) => req.id === requirementFilter)) setRequirementFilter('');
  }, [graph, requirementFilter]);

  const brokenSourceIds = useMemo(
    () => new Set(health.brokenLinks.map((b) => b.sourcePageId)),
    [health.brokenLinks]
  );

  // Filtered nodes
  const visibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((node) => {
      if (healthFilter === 'orphan' && !node.isOrphan) return false;
      if (healthFilter === 'dead_end' && !node.isDeadEnd) return false;
      if (healthFilter === 'unfiled' && !node.isUnfiled) return false;
      if (healthFilter === 'broken' && !brokenSourceIds.has(node.id)) return false;
      if (!q) return true;
      return (
        node.code.toLowerCase().includes(q) ||
        node.title.toLowerCase().includes(q) ||
        node.menuPath.toLowerCase().includes(q) ||
        node.requirementCode.toLowerCase().includes(q) ||
        node.endpointName.toLowerCase().includes(q)
      );
    });
  }, [nodes, searchQuery, healthFilter, brokenSourceIds]);

  // Editing is allowed only while drafts are both requested and on screen: the moment 「已发布」 is picked
  // (before its data arrives), and until drafts are back after switching away, every write entry is locked.
  const readOnly = source === 'published' || graph?.view !== 'live';
  const publishedLabel = graph?.publishedVersionLabel ?? null;
  // Drafts can only be offered when the server actually serves them (it does not without workbench sign-in).
  const canSwitchSource = Boolean(publishedLabel);

  const selectedNode: PageGraphNode | null = selectedNodeId
    ? nodeById.get(selectedNodeId) ?? null
    : null;

  // Upstream & downstream edges for selected node
  const selectedUpstreamEdges = useMemo<PageGraphEdge[]>(() => {
    if (!selectedNode) return [];
    return edges.filter(
      (e) =>
        e.sourcePageId !== selectedNode.id &&
        (e.targetPageId === selectedNode.id ||
          (!e.targetPageId &&
            e.targetCanonicalKey &&
            e.targetCanonicalKey === selectedNode.canonicalKey))
    );
  }, [edges, selectedNode]);

  const selectedDownstreamEdges = useMemo<PageGraphEdge[]>(() => {
    if (!selectedNode) return [];
    return edges.filter((e) => e.sourcePageId === selectedNode.id);
  }, [edges, selectedNode]);

  const upstreamNodeIds = useMemo(
    () => new Set(selectedUpstreamEdges.map((e) => e.sourcePageId)),
    [selectedUpstreamEdges]
  );

  const downstreamNodeIds = useMemo(
    () =>
      new Set(
        selectedDownstreamEdges
          .map((e) => e.targetPageId)
          .filter((id): id is string => Boolean(id))
      ),
    [selectedDownstreamEdges]
  );

  // Group visible nodes into columns by endpoint, then by menuPath directory
  const endpointColumns = useMemo(() => {
    const epOrder = new Map<string, number>();
    shownEndpoints.forEach((ep, idx) => epOrder.set(ep.id, idx));

    const colMap = new Map<
      string,
      {
        key: string;
        endpointId: string | null;
        endpointName: string;
        endpointKind: string;
        brandColor: string;
        groups: Map<string, PageGraphNode[]>;
        totalCount: number;
      }
    >();

    for (const node of visibleNodes) {
      const key = node.endpointId ?? '__unassigned__';
      let col = colMap.get(key);
      if (!col) {
        const epMeta = node.endpointId
          ? shownEndpoints.find((e) => e.id === node.endpointId)
          : undefined;
        col = {
          key,
          endpointId: node.endpointId,
          endpointName: epMeta?.name || node.endpointName || '未分配产品端',
          endpointKind: epMeta?.kind || node.endpointKind || 'desktop',
          brandColor: epMeta?.brandColor || '#D95D39',
          groups: new Map(),
          totalCount: 0,
        };
        colMap.set(key, col);
      }
      const dirKey = (node.menuPath || '').trim() || '未分组页面';
      const arr = col.groups.get(dirKey) ?? [];
      arr.push(node);
      col.groups.set(dirKey, arr);
      col.totalCount += 1;
    }

    return Array.from(colMap.values())
      .sort((a, b) => {
        if (a.endpointId === null) return 1;
        if (b.endpointId === null) return -1;
        return (epOrder.get(a.endpointId) ?? 999) - (epOrder.get(b.endpointId) ?? 999);
      })
      .map((col) => ({
        ...col,
        sortedGroups: Array.from(col.groups.entries()).sort(([a], [b]) => {
          if (a === '未分组页面') return 1;
          if (b === '未分组页面') return -1;
          return a.localeCompare(b, 'zh-CN');
        }),
      }));
  }, [visibleNodes, shownEndpoints]);

  const handleSelectNode = (node: PageGraphNode) => {
    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
    setAddingLink(false);
  };

  const handleCopyAnchor = async (code: string) => {
    // The review site follows data-page-code on any element; a bare #page= link is left to the prototype itself.
    const anchor = `data-page-code="${code}"`;
    if (await copyText(anchor)) onNotify(`已复制 ${anchor}`, 'success');
    else onNotify(`复制失败，跳转标识是 ${anchor}，可手动输入`, 'error');
  };

  const handleTargetPageChange = (targetId: string) => {
    setLinkTargetPageId(targetId);
  };

  const handleCreateLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedNode || submittingLink || readOnly) return;
    if (!linkTargetPageId && !linkTargetCode.trim()) {
      onNotify('请选择目标页面或填写目标页面编号', 'error');
      return;
    }
    if (!linkTriggerLabel.trim()) {
      onNotify('请填写触发操作说明（如：点击查看详情）', 'error');
      return;
    }
    setSubmittingLink(true);
    try {
      await api.createPageLink(project.id, {
        sourcePageId: selectedNode.id,
        ...(linkTargetPageId ? { targetPageId: linkTargetPageId } : {}),
        ...(!linkTargetPageId && linkTargetCode.trim()
          ? { targetCode: linkTargetCode.trim() }
          : {}),
        triggerLabel: linkTriggerLabel.trim(),
        linkType,
        paramsNote: linkParamsNote.trim() || undefined,
      });
      setLinkTargetPageId('');
      setLinkTargetCode('');
      setLinkTriggerLabel('');
      setLinkParamsNote('');
      setAddingLink(false);
      onNotify('已添加页面跳转关系', 'success');
      await loadGraphRef.current();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '添加连线失败', 'error');
    } finally {
      setSubmittingLink(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    if (deletingLinkId || readOnly) return;
    if (!(await confirmMessage('删除这条手动连线？页面将不再通过此连线关联。', { confirmLabel: '删除', danger: true }))) return;
    setDeletingLinkId(linkId);
    try {
      await api.deletePageLink(linkId);
      onNotify('已删除手动连线', 'info');
      await loadGraphRef.current();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除连线失败', 'error');
    } finally {
      setDeletingLinkId(null);
    }
  };

  const openCloneModal = () => {
    if (!selectedNode || readOnly) return;
    const defaultReq =
      requirements.find((r) => r.id !== selectedNode.requirementId)?.id ??
      requirements[0]?.id ??
      selectedNode.requirementId;
    setCloneTargetReqId(defaultReq);
    setCloneTitle(selectedNode.title);
    setCloneMenuPath(selectedNode.menuPath || '');
    setCloneModalOpen(true);
  };

  const handleClonePage = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedNode || !cloneTargetReqId || cloning || readOnly) return;
    setCloning(true);
    try {
      const cloned = await api.clonePage(cloneTargetReqId, {
        sourcePageId: selectedNode.id,
        title: cloneTitle.trim() || undefined,
        menuPath: cloneMenuPath.trim(),
        endpointId: selectedNode.endpointId ?? undefined,
      });
      setCloneModalOpen(false);
      onNotify(`已创建改版页 ${cloned.code}（基于「${selectedNode.title}」）`, 'success');
      onNavigateRequirement(cloneTargetReqId, cloned.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建改版页失败', 'error');
    } finally {
      setCloning(false);
    }
  };

  const showingPublished = graph?.view === 'published';
  // Exports describe exactly the version on screen: blocked while loading, and when the version asked for
  // is not the one shown (e.g. switching to 「已发布」 failed). A published export also names its version,
  // so a newer publish in the meantime is refused instead of silently exported.
  const shownSnapshotId = showingPublished ? graph.publishedVersionId ?? null : null;
  const exportBlocked = loading || !graph || (source === 'published' && !showingPublished) ||
    (showingPublished && !shownSnapshotId);
  const shownVersion = showingPublished ? publishedLabel : null;
  // v2.17: the export is fetched first and saved only when it succeeds. A refused export (the published
  // version was withdrawn or replaced meanwhile) shows its reason here and reloads the graph, instead of
  // the browser downloading the error text as a file.
  const [exporting, setExporting] = useState<'markdown' | 'json' | null>(null);
  const exportMenu = async (format: 'markdown' | 'json') => {
    if (exportBlocked || exporting) return;
    setExporting(format);
    try {
      const text = await api.fetchMenuBlueprint(project.id, format, shownSnapshotId);
      const base = `${project.slug || project.id}-menu-blueprint`;
      saveTextFile(
        text,
        format === 'markdown' ? `${base}.md` : `${base}.json`,
        format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8'
      );
      onNotify(shownVersion ? `已导出 ${shownVersion} 发布版菜单路由` : '已导出草稿版菜单路由', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // The page reloads the graph itself, so the server's "please refresh" advice is replaced.
        onNotify(
          /撤回/.test(err.message)
            ? '已发布版本已撤回，这次没有导出。正在重新载入页面关系网，请确认后再导出'
            : '已发布版本有更新，这次没有导出。正在载入新版本，请确认后再导出',
          'error'
        );
        void loadGraphRef.current();
      } else {
        onNotify(err instanceof Error ? err.message : '导出菜单路由失败', 'error');
      }
    } finally {
      setExporting(null);
    }
  };

  return (
    <PageContainer width="wide">
      <PageHeader
        icon={Network}
        title="页面关系网"
        badge={
          <>
            <CountBadge>{health.totalNodes} 页面 · {health.totalEdges} 连线</CountBadge>
            {graph?.view === 'published' && publishedLabel && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                已发布 {publishedLabel} · 只读
              </span>
            )}
          </>
        }
        description="按产品端看所有页面和它们之间的跳转，检查孤岛页、死胡同和断链；可切换目录或连线图，点页面看上下游、手动补线或发起改版。"
        actions={<>
            <Button onClick={() => void loadGraph()} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </Button>
            <div className="inline-flex items-center rounded-xl border border-line bg-canvas p-0.5 text-xs">
              <button
                type="button"
                onClick={() => void exportMenu('markdown')}
                disabled={exportBlocked || exporting !== null}
                className="disabled:pointer-events-none disabled:opacity-50 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold text-stone-700 hover:bg-white hover:text-brand-ink transition"
                title="导出 Markdown 格式菜单路由蓝图"
              >
                <Download className={`w-3.5 h-3.5 text-brand ${exporting === 'markdown' ? 'animate-pulse' : ''}`} />
                <span>导出菜单路由 MD</span>
              </button>
              <span className="text-stone-300">|</span>
              <button
                type="button"
                onClick={() => void exportMenu('json')}
                disabled={exportBlocked || exporting !== null}
                className="disabled:pointer-events-none disabled:opacity-50 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium text-stone-600 hover:bg-white hover:text-stone-900 transition"
                title="导出 JSON 格式菜单路由蓝图"
              >
                <span>JSON</span>
              </button>
            </div>
</>}
      />

      <div className="rounded-2xl border border-line bg-white px-4 py-3">
        {/* Filters + Health Pills */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedToggle<GraphLayout>
              ariaLabel="页面关系网视图"
              value={layout}
              onChange={changeLayout}
              options={[
                { id: 'directory', label: '目录', icon: FolderTree, title: '按产品端和菜单目录排列页面卡片' },
                { id: 'diagram', label: '连线图', icon: GitFork, title: '画出页面之间的跳转连线' },
              ]}
            />
            {canSwitchSource && (
              <SegmentedToggle<GraphSource>
                ariaLabel="查看草稿或已发布版本"
                value={source}
                onChange={(next) => {
                  setSource(next);
                  setAddingLink(false);
                  if (!cloning) setCloneModalOpen(false);
                }}
                options={[
                  { id: 'live', label: '草稿', title: '正在编辑的最新内容' },
                  { id: 'published', label: `已发布 ${publishedLabel}`, title: '评审站上正在展示的正式版本（只读）' },
                ]}
              />
            )}
            <select
                aria-label="按产品端筛选"
              value={endpointFilter}
              onChange={(e) => setEndpointFilter(e.target.value)}
              className="rounded-xl border border-line bg-canvas/60 px-2.5 py-1.5 text-xs text-stone-700 focus:border-brand focus:bg-white focus:outline-none"
            >
              <option value="">全部产品端</option>
              {shownEndpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.name}
                </option>
              ))}
            </select>

            <select
                aria-label="按需求筛选"
              value={requirementFilter}
              onChange={(e) => setRequirementFilter(e.target.value)}
              className="rounded-xl border border-line bg-canvas/60 px-2.5 py-1.5 text-xs text-stone-700 max-w-[220px] focus:border-brand focus:bg-white focus:outline-none"
            >
              <option value="">全部需求</option>
              {shownRequirements.map((req) => (
                <option key={req.id} value={req.id}>
                  {req.code} · {req.title}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索页面名、编号或菜单路径..."
                className="w-56 rounded-xl border border-line bg-canvas/60 pl-8 pr-3 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 focus:border-brand focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <HealthPill
              active={healthFilter === 'all'}
              label={`全部页面 (${health.totalNodes})`}
              onClick={() => setHealthFilter('all')}
            />
            <HealthPill
              active={healthFilter === 'orphan'}
              label={`孤岛页 (${health.orphanCount})`}
              tone={health.orphanCount > 0 ? 'amber' : 'neutral'}
              onClick={() => setHealthFilter(healthFilter === 'orphan' ? 'all' : 'orphan')}
            />
            <HealthPill
              active={healthFilter === 'dead_end'}
              label={`死胡同 (${health.deadEndCount})`}
              tone={health.deadEndCount > 0 ? 'amber' : 'neutral'}
              onClick={() => setHealthFilter(healthFilter === 'dead_end' ? 'all' : 'dead_end')}
            />
            <HealthPill
              active={healthFilter === 'unfiled'}
              label={`未归档 (${unfiledCount})`}
              tone={unfiledCount > 0 ? 'amber' : 'neutral'}
              onClick={() => setHealthFilter(healthFilter === 'unfiled' ? 'all' : 'unfiled')}
            />
            <HealthPill
              active={healthFilter === 'broken'}
              label={`断链 (${health.brokenCount})`}
              tone={health.brokenCount > 0 ? 'rose' : 'neutral'}
              onClick={() => {
                const next = healthFilter === 'broken' ? 'all' : 'broken';
                setHealthFilter(next);
                if (next === 'broken' && health.brokenCount > 0) {
                  setBrokenBannerOpen(true);
                }
              }}
            />
          </div>
        </div>
      </div>

      {/* Collapsible Broken Links Banner */}
      {health.brokenCount > 0 && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setBrokenBannerOpen((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-rose-100/50 transition"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-800">
              <Unlink className="w-4 h-4 text-rose-600 shrink-0" />
              <span>检测到 {health.brokenCount} 条断链（指向不存在或已删除的目标页面）</span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
              <span>{brokenBannerOpen ? '收起清单' : '展开断链清单'}</span>
              {brokenBannerOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </span>
          </button>
          {brokenBannerOpen && (
            <div className="px-4 pb-3 pt-1 border-t border-rose-200/70 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {health.brokenLinks.map((bl) => {
                const srcNode = nodeById.get(bl.sourcePageId);
                return (
                  <button
                    key={bl.edgeId}
                    type="button"
                    onClick={() => {
                      if (srcNode) setSelectedNodeId(srcNode.id);
                    }}
                    className="text-left rounded-xl border border-rose-200/80 bg-white px-3 py-2 hover:border-rose-400 transition space-y-0.5"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                      <span className="font-mono text-brand">{bl.sourceCode || '未知页'}</span>
                      <ArrowRight className="w-3 h-3 text-rose-500 shrink-0" />
                      <span className="font-mono text-rose-700">{bl.targetCode || '缺失目标'}</span>
                    </div>
                    <div className="text-[11px] text-stone-500 truncate">
                      {srcNode?.title || ''}
                      {bl.triggerLabel ? ` · 触发：${bl.triggerLabel}` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Selected Node Quick Flow Strip */}
      {selectedNode && (
        <div className="rounded-2xl border border-brand-border bg-brand-soft/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold">
              <ArrowDownLeft className="w-3 h-3" />
              上游入口 {selectedUpstreamEdges.length}
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-stone-400" />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-ink text-white px-2.5 py-0.5 text-[11px] font-semibold">
              <span className="font-mono">{selectedNode.code}</span>
              <span>{selectedNode.title}</span>
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-stone-400" />
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">
              <ArrowUpRight className="w-3 h-3" />
              下游去向 {selectedDownstreamEdges.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedNodeId(null)}
            className="text-[11px] font-medium text-stone-500 hover:text-stone-800"
          >
            清除高亮
          </button>
        </div>
      )}

      {/* Main Layout (Plan A): Full-Width Canvas when idle, 8:4 Inspector Drawer when a node is selected */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Multi-Endpoint Visual Topology */}
        <div className={selectedNode ? 'xl:col-span-8' : 'xl:col-span-12'}>
          {loading ? (
            <div className="rounded-2xl border border-line bg-white py-20 text-center text-xs text-stone-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在整理页面关系…</span>
            </div>
          ) : endpointColumns.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white py-16 text-center space-y-2">
              <Network className="w-8 h-8 text-stone-300 mx-auto" />
              <div className="text-xs font-semibold text-stone-700">
                {nodes.length === 0 ? '当前项目暂无原型页面' : '没有符合当前筛选条件的页面'}
              </div>
              <p className="text-[11px] text-stone-400">
                {nodes.length === 0
                  ? '在「需求与原型」创建页面并设置菜单路径后，系统将自动解析页面跳转关系。'
                  : '尝试切换产品端、需求筛选或清空搜索关键词。'}
              </p>
            </div>
          ) : layout === 'diagram' ? (
            <PageFlowDiagram
              columns={endpointColumns.map((col) => ({
                key: col.key,
                endpointName: col.endpointName,
                nodes: col.sortedGroups.flatMap(([, groupNodes]) => groupNodes),
              }))}
              edges={edges}
              selectedNodeId={selectedNodeId}
              onSelectNode={handleSelectNode}
            />
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-2 items-start">
              {endpointColumns.map((col) => (
                <div
                  key={col.key}
                  className="min-w-[290px] flex-1 rounded-2xl border border-line bg-white overflow-hidden shadow-2xs"
                >
                  {/* Column Header */}
                  <div className="px-3.5 py-3 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-6 h-6 rounded-lg shrink-0 flex items-center justify-center"
                        style={brandBadgeStyle(col.brandColor)}
                      >
                        <EndpointKindIcon kind={col.endpointKind} />
                      </span>
                      <span className="text-xs font-bold text-stone-900 truncate">
                        {col.endpointName}
                      </span>
                    </div>
                    <span className="rounded-full bg-white border border-line px-2 py-0.5 text-[10px] font-semibold text-stone-600 shrink-0">
                      {col.totalCount} 页
                    </span>
                  </div>

                  {/* Menu Path Groups */}
                  <div className="p-3 space-y-3.5 max-h-[68vh] overflow-y-auto">
                    {col.sortedGroups.map(([dirPath, groupNodes]) => (
                      <div key={dirPath} className="space-y-2">
                        <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-stone-500">
                          <FolderTree className="w-3.5 h-3.5 text-brand/80 shrink-0" />
                          <span className="truncate">{dirPath}</span>
                          <span className="text-[10px] font-normal text-stone-400">
                            ({groupNodes.length})
                          </span>
                        </div>

                        <div className="space-y-2">
                          {groupNodes.map((node) => {
                            const isSelected = selectedNodeId === node.id;
                            const isUpstream = Boolean(selectedNodeId && upstreamNodeIds.has(node.id));
                            const isDownstream = Boolean(
                              selectedNodeId && downstreamNodeIds.has(node.id)
                            );
                            const isDimmed =
                              Boolean(selectedNodeId) && !isSelected && !isUpstream && !isDownstream;
                            const hasBroken = brokenSourceIds.has(node.id);

                            return (
                              <button
                                key={node.id}
                                type="button"
                                onClick={() => handleSelectNode(node)}
                                className={`w-full text-left rounded-xl border p-3 transition relative ${
                                  isSelected
                                    ? 'border-brand bg-brand-soft ring-2 ring-brand/25 shadow-xs'
                                    : isUpstream
                                      ? 'border-emerald-400 bg-emerald-50/50 ring-2 ring-emerald-300/60'
                                      : isDownstream
                                        ? 'border-amber-400 bg-amber-50/50 ring-2 ring-amber-300/60'
                                        : 'border-line bg-white hover:border-brand/60 hover:bg-canvas/60'
                                } ${isDimmed ? 'opacity-55 hover:opacity-100' : ''}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono text-[10px] font-semibold text-brand-ink bg-brand-soft border border-brand-border/80 px-1.5 py-0.2 rounded">
                                        {node.code}
                                      </span>
                                      {isUpstream && (
                                        <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800">
                                          上游入口
                                        </span>
                                      )}
                                      {isDownstream && (
                                        <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800">
                                          下游去向
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs font-semibold text-stone-900 mt-1 leading-snug">
                                      {node.title}
                                    </div>
                                  </div>
                                  {node.confirmedVersion > 0 && (
                                    <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                                      v{node.confirmedVersion}
                                    </span>
                                  )}
                                </div>

                                <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-stone-500">
                                  <span className="truncate font-mono">{node.requirementCode}</span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 tabular-nums"
                                      title="入口数（多少页面跳到这里）/ 去向数（从这里能跳到多少页面）"
                                    >
                                      入 {node.inDegree} · 出 {node.outDegree}
                                    </span>
                                    {hasBroken && (
                                      <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold">
                                        断链
                                      </span>
                                    )}
                                    {node.isOrphan && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                        孤岛页
                                      </span>
                                    )}
                                    {node.isUnfiled && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                        未归档
                                      </span>
                                    )}
                                    {node.isDeadEnd && !node.isOrphan && (
                                      <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                                        死胡同
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Slide-in Node Inspector Panel (shown only when a node is selected) */}
        {selectedNode && (
        <div className="xl:col-span-4 xl:sticky xl:top-[68px] ui-fade">
          <div className="rounded-2xl border border-line bg-white overflow-hidden shadow-xs">
              {/* Inspector Header */}
              <div className="p-4 border-b border-line/80 bg-canvas/80 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[11px] font-bold text-brand-ink bg-brand-soft border border-brand-border px-1.5 py-0.5 rounded">
                        {selectedNode.code}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-line text-stone-600">
                        {selectedNode.endpointName}
                      </span>
                      {selectedNode.code && (
                        <button
                          type="button"
                          onClick={() => void handleCopyAnchor(selectedNode.code)}
                          title="复制后加到原型里的按钮或链接标签上，点击即跳到此页"
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2 py-0.5 text-[11px] text-stone-600 hover:border-brand-border hover:text-brand-ink transition-colors"
                        >
                          <Copy className="w-3 h-3" />
                          <span>复制跳转标识</span>
                        </button>
                      )}
                    </div>
                    <h2 className="text-sm font-bold text-stone-900 mt-1.5 leading-snug">
                      {selectedNode.title}
                    </h2>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    icon={X}
                    iconOnly
                    onClick={() => setSelectedNodeId(null)}
                    title="关闭检查器"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {selectedNode.menuPath && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-white border border-line px-2 py-0.5 text-stone-700">
                      <FolderTree className="w-3 h-3 text-brand" />
                      <span>{selectedNode.menuPath}</span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-lg bg-white border border-line px-2 py-0.5 text-stone-600 font-mono">
                    {selectedNode.requirementCode}
                  </span>
                  <span className="rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/80 px-2 py-0.5 font-semibold">
                    入口 {selectedNode.inDegree}
                  </span>
                  <span className="rounded-lg bg-amber-50 text-amber-800 border border-amber-200/80 px-2 py-0.5 font-semibold">
                    去向 {selectedNode.outDegree}
                  </span>
                </div>

                {(selectedNode.isOrphan || selectedNode.isDeadEnd || selectedNode.isUnfiled) && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode.isOrphan && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        孤岛页：暂无上游入口指向此页
                      </span>
                    )}
                    {selectedNode.isDeadEnd && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-stone-100 border border-stone-200 px-2 py-1 text-[11px] font-medium text-stone-700">
                        死胡同：暂无下游跳转出口
                      </span>
                    )}
                    {selectedNode.isUnfiled && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        未归档：桌面端页面还没填菜单路径
                      </span>
                    )}
                  </div>
                )}

                {/* Primary Actions */}
                <div className={`grid gap-2 pt-1 ${readOnly ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  {!readOnly && (
                    <Button variant="primary" icon={CopyPlus} onClick={openCloneModal}>
                      <span>基于此页发起改版</span>
                    </Button>
                  )}
                  <Button
                    onClick={() =>
                      onNavigateRequirement(selectedNode.requirementId, selectedNode.id)
                    }
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-brand" />
                    <span>在需求与原型中打开</span>
                  </Button>
                </div>
              </div>

              {/* Inspector Body: Upstream / Downstream / Manual Link */}
              <div className="p-4 space-y-4 max-h-[58vh] overflow-y-auto">
                {/* Upstream Section */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                      <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                      <span>上游入口 ({selectedUpstreamEdges.length})</span>
                    </div>
                  </div>
                  {selectedUpstreamEdges.length === 0 ? (
                    <div className="rounded-xl bg-canvas border border-line/70 px-3 py-2.5 text-[11px] text-stone-400">
                      暂无上游页面跳转到此页（可能为首页/一级菜单入口或孤岛页）
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedUpstreamEdges.map((edge) => {
                        const src = nodeById.get(edge.sourcePageId);
                        const meta = LINK_TYPE_META[edge.linkType] ?? LINK_TYPE_META.same_end;
                        return (
                          <div
                            key={edge.id}
                            className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-2.5 flex items-start justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => src && setSelectedNodeId(src.id)}
                              className="text-left min-w-0 flex-1 space-y-1"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-[10px] font-semibold text-emerald-800">
                                  {src?.code || edge.sourcePageId}
                                </span>
                                <span className="text-xs font-semibold text-stone-900 truncate">
                                  {src?.title || '未知页面'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                                <span className={`px-1.5 py-0.2 rounded border font-medium ${meta.cls}`}>
                                  {meta.label}
                                </span>
                                {edge.triggerLabel && (
                                  <span className="text-stone-600">触发：{edge.triggerLabel}</span>
                                )}
                                <span className="text-stone-400">
                                  · {ORIGIN_LABEL[edge.origin] ?? edge.origin}
                                </span>
                              </div>
                              {edge.paramsNote && (
                                <div className="text-[10px] text-stone-500">
                                  参数：{edge.paramsNote}
                                </div>
                              )}
                            </button>
                            {edge.origin === 'manual' && !readOnly && (
                              <Button
                                variant="danger"
                                icon={Trash2}
                                loading={deletingLinkId === edge.id}
                                iconOnly
                                className="shrink-0"
                                disabled={deletingLinkId === edge.id}
                                onClick={() => void handleDeleteLink(edge.id)}
                                title="删除手动连线"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Downstream Section */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                      <ArrowUpRight className="w-3.5 h-3.5 text-amber-600" />
                      <span>下游去向 ({selectedDownstreamEdges.length})</span>
                    </div>
                    {!readOnly && (
                      <Button variant="soft" size="xs" icon={Plus} onClick={() => setAddingLink((v) => !v)}>
                        <span>手动补线</span>
                      </Button>
                    )}
                  </div>

                  {/* Inline Manual Link Form */}
                  {addingLink && !readOnly && (
                    <form
                      onSubmit={handleCreateLink}
                      className="rounded-xl border border-brand-border bg-canvas p-3 space-y-2.5"
                    >
                      <div className="text-[11px] font-bold text-[#9A3412]">
                        从「{selectedNode.title}」新增下游跳转连线
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-stone-700">
                          目标页面
                        </label>
                        <select
                          value={linkTargetPageId}
                          onChange={(e) => handleTargetPageChange(e.target.value)}
                          className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                        >
                          <option value="">-- 选择已有页面（或下方填编号）--</option>
                          {/* Jumps stay within one endpoint: only pages of the same endpoint are offered. */}
                          {nodes
                            .filter((n) => n.id !== selectedNode.id && n.endpointId === selectedNode.endpointId)
                            .map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.code} · {n.title}
                              </option>
                            ))}
                        </select>
                      </div>

                      {!linkTargetPageId && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-stone-700">
                            或目标页面编号（占位）
                          </label>
                          <input
                            type="text"
                            value={linkTargetCode}
                            onChange={(e) => setLinkTargetCode(e.target.value)}
                            placeholder="例如：PG-09"
                            className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono focus:border-brand focus:outline-none"
                          />
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-stone-700">
                            触发操作 *
                          </label>
                          <input
                            type="text"
                            required
                            value={linkTriggerLabel}
                            onChange={(e) => setLinkTriggerLabel(e.target.value)}
                            placeholder="例如：点击「立即预约」"
                            className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-stone-700">
                            跳转类型
                          </label>
                          <select
                            value={linkType}
                            onChange={(e) => setLinkType(e.target.value as PageLinkType)}
                            className="w-full rounded-lg border border-line bg-white px-2 py-1.5 text-xs focus:border-brand focus:outline-none"
                          >
                            <option value="same_end">页面跳转</option>
                            <option value="modal_sub">弹窗/子页</option>
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-stone-700">
                          参数/业务说明（可选）
                        </label>
                        <input
                          type="text"
                          value={linkParamsNote}
                          onChange={(e) => setLinkParamsNote(e.target.value)}
                          placeholder="例如：带上订单号、服务类型"
                          className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none"
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <Button size="xs" onClick={() => setAddingLink(false)}>
                          取消
                        </Button>
                        <Button
                          variant="primary"
                          size="xs"
                          loading={submittingLink}
                          type="submit"
                          disabled={submittingLink}
                        >
                          <span>保存连线</span>
                        </Button>
                      </div>
                    </form>
                  )}

                  {selectedDownstreamEdges.length === 0 ? (
                    <div className="rounded-xl bg-canvas border border-line/70 px-3 py-2.5 text-[11px] text-stone-400">
                      暂无下游跳转去向{readOnly ? '' : '，可点上方「手动补线」补上'}。
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedDownstreamEdges.map((edge) => {
                        const tgt = edge.targetPageId ? nodeById.get(edge.targetPageId) : undefined;
                        const meta = LINK_TYPE_META[edge.linkType] ?? LINK_TYPE_META.same_end;
                        return (
                          <div
                            key={edge.id}
                            className={`rounded-xl border p-2.5 flex items-start justify-between gap-2 ${
                              edge.broken
                                ? 'border-rose-200 bg-rose-50/40'
                                : 'border-amber-200/80 bg-amber-50/30'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={!tgt}
                              onClick={() => tgt && setSelectedNodeId(tgt.id)}
                              className="text-left min-w-0 flex-1 space-y-1 disabled:cursor-default"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-[10px] font-semibold text-amber-800">
                                  {tgt?.code || edge.targetCode || '未知目标'}
                                </span>
                                <span className="text-xs font-semibold text-stone-900 truncate">
                                  {tgt?.title || (edge.broken ? '目标页面不存在（断链）' : '已过滤页面')}
                                </span>
                                {edge.broken && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-rose-100 text-rose-700">
                                    断链
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                                <span className={`px-1.5 py-0.2 rounded border font-medium ${meta.cls}`}>
                                  {meta.label}
                                </span>
                                {edge.triggerLabel && (
                                  <span className="text-stone-600">触发：{edge.triggerLabel}</span>
                                )}
                                <span className="text-stone-400">
                                  · {ORIGIN_LABEL[edge.origin] ?? edge.origin}
                                </span>
                              </div>
                              {edge.paramsNote && (
                                <div className="text-[10px] text-stone-500">
                                  参数：{edge.paramsNote}
                                </div>
                              )}
                            </button>
                            {edge.origin === 'manual' && !readOnly && (
                              <Button
                                variant="danger"
                                icon={Trash2}
                                loading={deletingLinkId === edge.id}
                                iconOnly
                                className="shrink-0"
                                disabled={deletingLinkId === edge.id}
                                onClick={() => void handleDeleteLink(edge.id)}
                                title="删除手动连线"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Clone / Start Revision Modal */}
      {cloneModalOpen && selectedNode && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/45"
            onClick={() => !cloning && setCloneModalOpen(false)}
          />
          <form
            onSubmit={handleClonePage}
            className="relative w-full max-w-md rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-bold text-stone-900">基于此页发起改版</h3>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={X}
                iconOnly
                aria-label="关闭"
                disabled={cloning}
                onClick={() => setCloneModalOpen(false)}
              />
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-canvas border border-line px-3 py-2.5 text-xs space-y-1">
                <div className="text-[11px] text-stone-500">源页面（会复制它的原型并记下来源，原页面不受影响）</div>
                <div className="font-semibold text-stone-900">
                  <span className="font-mono text-brand mr-1.5">{selectedNode.code}</span>
                  {selectedNode.title}
                </div>
                <div className="text-[11px] text-stone-500">
                  上下游跳转：{selectedUpstreamEdges.length} 个上游入口 · {selectedDownstreamEdges.length} 个下游去向
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">
                  目标需求 *
                </label>
                <select
                  required
                  value={cloneTargetReqId}
                  onChange={(e) => setCloneTargetReqId(e.target.value)}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
                >
                  {requirements.length === 0 ? (
                    <option value="">暂无可用需求</option>
                  ) : (
                    requirements.map((req) => (
                      <option key={req.id} value={req.id}>
                        {req.code} · {req.title}
                        {req.id === selectedNode.requirementId ? '（源页面所属需求）' : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">
                  改版页面名称
                </label>
                <input
                  type="text"
                  value={cloneTitle}
                  onChange={(e) => setCloneTitle(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">
                  菜单路径
                </label>
                <input
                  type="text"
                  value={cloneMenuPath}
                  onChange={(e) => setCloneMenuPath(e.target.value)}
                  placeholder="例如：服务商品/品牌管理"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-line/80 bg-canvas/70 flex justify-end gap-2">
              <Button disabled={cloning} onClick={() => setCloneModalOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={cloning}
                type="submit"
                disabled={cloning || !cloneTargetReqId}
              >
                <span>创建并前往编辑</span>
              </Button>
            </div>
          </form>
        </div>
      )}
    </PageContainer>
  );
}

function HealthPill({
  active,
  label,
  tone = 'neutral',
  onClick,
}: {
  active: boolean;
  label: string;
  tone?: 'neutral' | 'amber' | 'rose';
  onClick: () => void;
}) {
  const activeCls =
    tone === 'rose'
      ? 'bg-rose-600 text-white border-rose-600'
      : tone === 'amber'
        ? 'bg-amber-600 text-white border-amber-600'
        : 'bg-stone-900 text-white border-stone-900';

  const idleCls =
    tone === 'rose'
      ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
      : tone === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
        : 'bg-white text-stone-600 border-line hover:bg-canvas';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
        active ? activeCls : idleCls
      }`}
    >
      {label}
    </button>
  );
}
