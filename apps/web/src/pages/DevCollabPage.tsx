import { smoothScroll } from '../motion';
import { TRACK_LABELS, CATEGORY_META } from './dev-collab/issue-labels';
import { useConfigAccess, useProjectReadonly, WorkbenchAccess } from '../components/workbench-access';
import { ReadError } from '../components/ui/ReadError';
import { endpointKindLabel } from '../lib/labels';
import { confirmMessage } from '../components/ui/feedback';
import { isDevIssueStatusOpen } from '@persim/shared';
import { PageContainer, PageHeader, PageTabs } from '../components/ui/PageLayout';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  Globe,
  Layers,
  Loader2,
  MessageSquareCode,
  MessageSquareReply,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import type { DevIssueStatusDictItem, EndpointItem, ProjectSummary } from '@persim/shared';
import {
  api,
  type ApiContractItem,
  type ContractPathSummary,
  type DevIssueCategory,
  type DevIssueItem,
  type DevIssueTrack,
  type ProjectSpecItem,
} from '../lib/api';
import { ApiDocModal } from './dev-collab/ApiDocModal';
import { PublishContractModal } from './dev-collab/PublishContractModal';
import { CreateDevIssueModal } from './dev-collab/CreateDevIssueModal';
import { Button } from '../components/ui/Button';

interface DevCollabPageProps {
  project: ProjectSummary;
  navigation: Extract<import('../types/nav').AppLocation, { scope: 'project' }>;
  onGoToWorkOrders: (workOrderId?: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onProjectStatsChanged: () => void;
}

type DevTab = 'contracts' | 'issues';

function extractContractPathSummaries(contract: ApiContractItem): ContractPathSummary[] {
  if (Array.isArray(contract.pathsSummary) && contract.pathsSummary.length > 0) {
    return contract.pathsSummary;
  }
  if (Array.isArray(contract.paths) && contract.paths.length > 0) {
    return contract.paths.map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (parts.length >= 2) {
        return { method: parts[0].toUpperCase(), path: parts.slice(1).join(' ') };
      }
      return { method: 'API', path: entry };
    });
  }
  const raw = (contract.specText || contract.specContent || '').trim();
  if (!raw) return [];
  // Try JSON OpenAPI parse
  try {
    const parsed = JSON.parse(raw) as { paths?: Record<string, Record<string, { summary?: string }>> };
    if (parsed && typeof parsed === 'object' && parsed.paths && typeof parsed.paths === 'object') {
      const result: ContractPathSummary[] = [];
      for (const [pathKey, methodsObj] of Object.entries(parsed.paths)) {
        if (methodsObj && typeof methodsObj === 'object') {
          const methods = Object.keys(methodsObj).filter((m) =>
            ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(m.toLowerCase())
          );
          if (methods.length > 0) {
            for (const m of methods) {
              const summary = methodsObj[m]?.summary;
              result.push({
                method: m.toUpperCase(),
                path: pathKey,
                ...(summary ? { summary: String(summary) } : {}),
              });
            }
          } else {
            result.push({ method: 'API', path: pathKey });
          }
        }
      }
      return result;
    }
  } catch {
    // Fallback: extract YAML path lines starting with "  /..."
    const lines = raw.split(/\r?\n/);
    const paths: ContractPathSummary[] = [];
    for (const line of lines) {
      const m = line.match(/^\s{1,4}(\/[^\s:]+)\s*:/);
      if (m) paths.push({ method: 'API', path: m[1] });
    }
    return paths;
  }
  return [];
}

export function DevCollabPage({
  project,
  navigation,
  onGoToWorkOrders,
  onNotify,
  onProjectStatsChanged,
}: DevCollabPageProps) {
  const { devIssueId: initialIssueId, target } = navigation;
  const role = useContext(WorkbenchAccess);
  const { config } = useConfigAccess();
  const archived = useProjectReadonly();
  const manage = config && !archived;
  const collaborate = !archived && (config || role === 'dev');
  const [activeTab, setActiveTab] = useState<DevTab>(initialIssueId ? 'issues' : 'contracts');
  const [highlightedIssueId, setHighlightedIssueId] = useState<string | null>(initialIssueId ?? null);

  // Contracts state
  const [contracts, setContracts] = useState<ApiContractItem[]>([]);
  const [errorContracts, setErrorContracts] = useState('');
  const [loadingContracts, setLoadingContracts] = useState(true);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<ApiContractItem | null>(null);
  const [busyContractId, setBusyContractId] = useState<string | null>(null);
  const [expandedContractId, setExpandedContractId] = useState<string | null>(null);
  const [importingLegacyDocs, setImportingLegacyDocs] = useState(false);

  // External API Docs (Swagger / Knife4j / Apifox / YApi URLs stored in project_specs kind='api_doc')
  const [apiDocs, setApiDocs] = useState<ProjectSpecItem[]>([]);
  const [errorApiDocs, setErrorApiDocs] = useState('');
  const [loadingApiDocs, setLoadingApiDocs] = useState(true);
  const [apiDocModalOpen, setApiDocModalOpen] = useState(false);
  const [editingApiDoc, setEditingApiDoc] = useState<ProjectSpecItem | null>(null);
  const [busyApiDocId, setBusyApiDocId] = useState<string | null>(null);
  const [copiedDocId, setCopiedDocId] = useState<string>('');

  // Optional dev-side tech stack notes per endpoint
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [techStackOpen, setTechStackOpen] = useState(false);
  const [techStackDrafts, setTechStackDrafts] = useState<Record<string, string>>({});
  const [savingEndpointId, setSavingEndpointId] = useState<string | null>(null);

  // Dev Issues state
  const [issues, setIssues] = useState<DevIssueItem[]>([]);
  const [errorIssues, setErrorIssues] = useState('');
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [issueFilter, setIssueFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [issueTrackFilter, setIssueTrackFilter] = useState<'all' | DevIssueTrack>('all');
  // v2.7.5: issue status labels and "open vs. closed" follow the project dictionary.
  const [issueStatusDict, setIssueStatusDict] = useState<DevIssueStatusDictItem[]>([]);
  const [issueCategoryDict, setIssueCategoryDict] = useState<Array<{ key: string; label: string }>>([]);
  useEffect(() => {
    let cancelled = false;
    api
      .getProjectDictionaries(project.id)
      .then(res => {
        if (cancelled) return;
        setIssueStatusDict(res.dictionaries.devIssueStatuses ?? []);
        setIssueCategoryDict(res.dictionaries.devIssueCategories ?? []);
      })
      .catch(() => {
        if (!cancelled) setIssueStatusDict([]);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id]);
  const isIssueClosed = useCallback(
    (status: string) => {
      const item = issueStatusDict.find(it => it.key === status);
      if (item && item.isOpen !== undefined) return !item.isOpen;
      return !isDevIssueStatusOpen(status);
    },
    [issueStatusDict]
  );
  const issueStatusLabel = useCallback(
    (status: string) => issueStatusDict.find(it => it.key === status)?.label,
    [issueStatusDict]
  );
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);
  const [replyingIssueId, setReplyingIssueId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');

  const loadContracts = useCallback(async () => {
    setLoadingContracts(true);
    try {
      const list = await api.listContracts(project.id);
      setContracts(list);
      setErrorContracts('');
    } catch (err) {
      setErrorContracts(err instanceof Error ? err.message : '读取失败');
    } finally {
      setLoadingContracts(false);
    }
  }, [project.id]);

  const loadApiDocs = useCallback(async () => {
    setLoadingApiDocs(true);
    try {
      const list = await api.listProjectSpecs(project.id, 'api_doc');
      setApiDocs(list);
      setErrorApiDocs('');
    } catch (err) {
      setErrorApiDocs(err instanceof Error ? err.message : '读取失败');
    } finally {
      setLoadingApiDocs(false);
    }
  }, [project.id]);

  const loadIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const list = await api.listDevIssues(project.id);
      setIssues(list);
      setErrorIssues('');
    } catch (err) {
      setErrorIssues(err instanceof Error ? err.message : '读取失败');
    } finally {
      setLoadingIssues(false);
    }
  }, [project.id]);

  const loadEndpoints = useCallback(async () => {
    try {
      const list = await api.listEndpoints(project.id);
      setEndpoints(list);
      setTechStackDrafts(
        Object.fromEntries(list.map((ep) => [ep.id, ep.techStack || '']))
      );
    } catch {
      setEndpoints([]);
    }
  }, [project.id]);

  useEffect(() => {
    void loadContracts();
    void loadApiDocs();
    void loadIssues();
    void loadEndpoints();
  }, [loadContracts, loadApiDocs, loadIssues, loadEndpoints]);

  const handleSaveEndpointTechStack = async (ep: EndpointItem) => {
    const nextVal = (techStackDrafts[ep.id] ?? '').trim();
    setSavingEndpointId(ep.id);
    try {
      const updated = await api.updateEndpoint(project.id, ep.id, { techStack: nextVal });
      setEndpoints((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setTechStackDrafts((prev) => ({ ...prev, [ep.id]: updated.techStack || '' }));
      onNotify(`已保存「${ep.name}」研发技术栈备注`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存技术栈备注失败', 'error');
    } finally {
      setSavingEndpointId(null);
    }
  };

  useEffect(() => {
    if (!initialIssueId) return;
    setActiveTab('issues');
    setIssueFilter('all');
    setIssueTrackFilter('all');
    setHighlightedIssueId(initialIssueId);
  }, [initialIssueId, navigation]);

  useEffect(() => {
    if (!highlightedIssueId || activeTab !== 'issues' || loadingIssues) return;
    const el = document.getElementById(`dev-issue-${highlightedIssueId}`);
    if (el) {
      el.scrollIntoView({ behavior: smoothScroll(), block: 'center' });
    }
  }, [highlightedIssueId, activeTab, loadingIssues, issues]);

  useEffect(() => {
    if (target?.kind !== 'contract') return;
    setActiveTab('contracts');
    setExpandedContractId(target.id);
  }, [target]);
  useEffect(() => {
    if (activeTab === 'contracts' && target?.kind === 'contract' && !loadingContracts)
      document.getElementById('contract-' + target.id)?.scrollIntoView({ block: 'center' });
  }, [activeTab, target, loadingContracts]);
  const hasUnimportedLegacyDocs = useMemo(() => {
    if (apiDocs.length === 0) return false;
    if (contracts.length === 0) return true;
    const existingTitles = new Set(
      contracts.map(c => (c.title || c.name || '').trim().toLowerCase()).filter(Boolean)
    );
    const existingDocKeys = new Set<string>();
    for (const c of contracts) {
      const spec = c.specText || c.specContent || '';
      if (!spec.trim().startsWith('{')) continue;
      try {
        const parsed = JSON.parse(spec) as Record<string, unknown>;
        if (typeof parsed['x-legacy-doc-key'] === 'string' && parsed['x-legacy-doc-key'].trim()) {
          existingDocKeys.add(parsed['x-legacy-doc-key'].trim().toLowerCase());
        }
      } catch {
        // ignore non-JSON specs
      }
    }
    return apiDocs.some(doc => {
      const title = String(doc.value?.type ?? doc.label ?? doc.key ?? '').trim().toLowerCase();
      const docKey = String(doc.key ?? '').trim().toLowerCase();
      if (!title && !docKey) return false;
      return !existingDocKeys.has(docKey) && !existingTitles.has(title);
    });
  }, [apiDocs, contracts]);

  const handleImportLegacyDocs = async () => {
    if (importingLegacyDocs) return;
    setImportingLegacyDocs(true);
    try {
      const res = await api.importLegacyApiDocs(project.id);
      if (res.importedCount > 0) {
        onNotify?.(`已从旧版接口文档导入 ${res.importedCount} 份契约`, 'success');
        await loadContracts();
      } else {
        onNotify?.('所有旧版接口文档均已导入，无需重复操作', 'info');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '导入旧版接口文档失败', 'error');
    } finally {
      setImportingLegacyDocs(false);
    }
  };

  const handleDeleteApiDoc = async (doc: ProjectSpecItem) => {
    const typeLabel = String(doc.value?.type ?? doc.label ?? '接口文档');
    if (!(await confirmMessage(`确定删除外部接口文档链接「${typeLabel}」吗？`))) return;
    setBusyApiDocId(doc.id);
    try {
      await api.deleteProjectSpec(project.id, doc.id);
      setApiDocs(prev => prev.filter(item => item.id !== doc.id));
      onNotify(`已删除接口文档链接「${typeLabel}」`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除接口文档链接失败', 'error');
    } finally {
      setBusyApiDocId(null);
    }
  };

  const handleCopyDocUrl = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedDocId(id);
      onNotify('已复制接口文档地址', 'success');
      window.setTimeout(() => setCopiedDocId(''), 1600);
    } catch {
      onNotify(url, 'info');
    }
  };

  const filteredIssues = useMemo(() => {
    return issues.filter((issue) => {
      const isResolved = isIssueClosed(issue.status);
      if (issueFilter === 'open' && isResolved) return false;
      if (issueFilter === 'resolved' && !isResolved) return false;
      if (issueTrackFilter !== 'all') {
        if (issue.fromTrack !== issueTrackFilter && issue.toTrack !== issueTrackFilter) return false;
      }
      return true;
    });
  }, [issues, issueFilter, issueTrackFilter, isIssueClosed]);

  const openIssueCount = useMemo(
    () => issues.filter((i) => !isIssueClosed(i.status)).length,
    [issues, isIssueClosed]
  );

  const handleToggleContractStatus = async (contract: ApiContractItem) => {
    const nextStatus = contract.status === 'deprecated' ? 'published' : 'deprecated';
    if (nextStatus === 'deprecated' && !(await confirmMessage(`废弃契约「${contract.title || contract.name}」？研发成员将看到废弃标记，应停止按此版本联调。`, { confirmLabel: '废弃契约', danger: true }))) return;
    setBusyContractId(contract.id);
    try {
      const updated = await api.updateContract(contract.id, { status: nextStatus });
      setContracts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      onNotify(
        nextStatus === 'deprecated'
          ? `契约「${contract.title || contract.name}」已标记废弃`
          : `契约「${contract.title || contract.name}」已重新激活发布`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新契约状态失败', 'error');
    } finally {
      setBusyContractId(null);
    }
  };

  const handleAckContract = async (contract: ApiContractItem) => {
    setBusyContractId(contract.id);
    try {
      const updated = await api.ackContract(contract.id, { track: 'frontend', expectedVersion: String(contract.version), specHash: contract.specHash });
      setContracts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      onNotify(`已确认消费契约「${contract.title || contract.name}」v${contract.version}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '确认消费失败', 'error');
    } finally {
      setBusyContractId(null);
    }
  };

  const handleDeleteContract = async (contract: ApiContractItem) => {
    const displayName = contract.title || contract.name;
    if (!(await confirmMessage(`确定删除 OpenAPI 契约「${displayName} v${contract.version}」吗？`))) {
      return;
    }
    setBusyContractId(contract.id);
    try {
      await api.deleteContract(contract.id);
      setContracts((prev) => prev.filter((c) => c.id !== contract.id));
      onNotify(`已删除契约「${displayName}」`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除契约失败', 'error');
    } finally {
      setBusyContractId(null);
    }
  };

  const handleMarkIssueResolved = async (issue: DevIssueItem) => {
    // v2.14.1: custom "closed" statuses count as closed too (the dictionary decides), so reopening them works.
    const nextStatus = isIssueClosed(issue.status) ? 'open' : 'resolved';
    setBusyIssueId(issue.id);
    try {
      const updated = await api.updateDevIssue(issue.id, { status: nextStatus });
      setIssues((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
      onProjectStatsChanged();
      onNotify(nextStatus === 'resolved' ? '联调问题已标记解决' : '联调问题已重新打开', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新状态失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleSubmitIssueReply = async (issue: DevIssueItem) => {
    const trimmed = replyDraft.trim();
    if (!trimmed) {
      onNotify('请输入回复内容', 'error');
      return;
    }
    setBusyIssueId(issue.id);
    try {
      const updated = await api.updateDevIssue(issue.id, { reply: trimmed });
      setIssues((prev) =>
        prev.map((item) =>
          item.id === issue.id ? { ...item, ...updated, reply: updated.reply ?? trimmed } : item
        )
      );
      setReplyingIssueId(null);
      setReplyDraft('');
      onNotify('已提交研发回复', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '提交回复失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleConvertToWorkOrder = async (issue: DevIssueItem) => {
    setBusyIssueId(issue.id);
    try {
      const { workOrder: wo, issue: updated, created } = await api.convertDevIssueToWorkOrder(issue.id);
      setIssues((prev) =>
        prev.map((item) =>
          item.id === issue.id
            ? { ...item, ...updated, linkedWorkOrderId: wo.id }
            : item
        )
      );
      onProjectStatsChanged();
      onNotify(`${created ? '已转为' : '已关联'}协作工单「${wo.title}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '转换协作工单失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  return (
    <PageContainer>
      <PageHeader
        icon={GitBranch}
        title="研发协同"
        description={`${project.name} · OpenAPI 接口契约版本管理与产品 / 前端 / 后端联调问题闭环`}
        actions={
          endpoints.length > 0 ? (
            <Button icon={Layers} onClick={() => setTechStackOpen(true)}>
              <span>
                产品端技术栈备注 ({endpoints.filter((e) => (e.techStack || '').trim()).length}/{endpoints.length})
              </span>
            </Button>
          ) : undefined
        }
      >
        <PageTabs
          tabs={[
            { id: 'contracts', label: '接口文档与 OpenAPI 契约', icon: FileCode2, count: apiDocs.length + contracts.length },
            { id: 'issues', label: '联调问题', icon: Bug, count: openIssueCount > 0 ? `${openIssueCount} 待处理` : 0 },
          ]}
          active={activeTab}
          onChange={setActiveTab}
        />
      </PageHeader>

      {/* Plan A: Optional Dev Tech-Stack Notes Modal (removed from permanent top banner) */}
      {techStackOpen && endpoints.length > 0 && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/45" onClick={() => setTechStackOpen(false)} />
          <div className="relative w-full max-w-2xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-bold text-stone-900">产品端技术栈备注（选填）</h3>
              </div>
              <Button size="xs" onClick={() => setTechStackOpen(false)}>关闭</Button>
            </div>
            <div className="p-5 space-y-2.5 max-h-[70vh] overflow-y-auto">
              <p className="text-xs text-stone-500">默认留空，仅透出给研发交接与 Dev MCP。</p>
              {endpoints.map((ep) => {
                const draft = techStackDrafts[ep.id] ?? '';
                const dirty = draft.trim() !== (ep.techStack || '').trim();
                const saving = savingEndpointId === ep.id;
                return (
                  <div
                    key={ep.id}
                    className="rounded-xl border border-line bg-canvas/40 p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
                  >
                    <div className="sm:w-44 shrink-0 min-w-0">
                      <div className="text-xs font-semibold text-stone-900 truncate">{ep.name}</div>
                      <div className="text-[10px] font-mono text-stone-400 truncate">
                        {ep.code} · {endpointKindLabel(ep.kind)}
                      </div>
                    </div>
                    <input
                      type="text"
                      readOnly={!manage}
                      value={draft}
                      onChange={(e) =>
                        setTechStackDrafts((prev) => ({ ...prev, [ep.id]: e.target.value }))
                      }
                      placeholder="留空即可；研发可按需备注框架/组件库（如：Vue 3 + Element Plus / Taro 4）"
                      className="flex-1 rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                    />
                    {manage && <Button
                      variant="primary"
                      icon={Save}
                      loading={saving}
                      className="shrink-0"
                      disabled={saving || !dirty}
                      onClick={() => void handleSaveEndpointTechStack(ep)}
                    >
                      <span>保存</span>
                    </Button>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: External API Docs & OpenAPI Contracts */}
      {activeTab === 'contracts' && (
        <div className="space-y-6">
          {/* Sub-section A: External API Documentation Links (Swagger / Knife4j / Apifox / YApi) */}
          <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-brand" />
                  <h2 className="text-sm font-bold text-stone-900">
                    外部接口文档链接（Swagger / Knife4j / Apifox / YApi）
                  </h2>
                  <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] font-semibold text-stone-600">
                    {apiDocs.length}
                  </span>
                </div>
                <p className="text-xs text-stone-500 mt-1">
                  登记各产品端局域网或公网接口文档地址（如运营后台、小程序的接口文档地址），评审站「研发工具 → 接口文档与契约」与需求「复制开发提示词」将自动同步携带。
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button icon={RefreshCw} onClick={() => void loadApiDocs()}>
                  <span>刷新</span>
                </Button>
                {manage && <Button
                  variant="primary"
                  icon={Plus}
                  onClick={() => {
                    setEditingApiDoc(null);
                    setApiDocModalOpen(true);
                  }}
                >
                  <span>添加接口文档链接</span>
                </Button>}
              </div>
            </div>

            {errorApiDocs && <ReadError message={errorApiDocs} retry={loadApiDocs} />}
          {loadingApiDocs ? (
              <div className="py-6 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-brand" />
                <span>加载外部接口文档链接...</span>
              </div>
            ) : errorApiDocs && !apiDocs.length ? null : apiDocs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 bg-canvas/60 p-6 text-center space-y-2">
                <p className="text-xs font-semibold text-stone-700">
                  尚未配置外部接口文档链接
                </p>
                <p className="text-[11px] text-stone-500">
                  点击右上角「添加接口文档链接」，可将团队部署在局域网或测试环境的 Swagger / Knife4j 文档（如 https://api-docs.example.com/doc.html）接入评审站与研发提示词链路。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {apiDocs.map(doc => {
                  const typeLabel = String(doc.value?.type ?? doc.label ?? '接口文档');
                  const url = String(doc.value?.url ?? '');
                  const note = typeof doc.value?.note === 'string' ? doc.value.note : '';
                  const isBusy = busyApiDocId === doc.id;
                  const isLan = /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|127\.)/i.test(
                    url
                  );

                  return (
                    <div
                      key={doc.id}
                      className="rounded-xl border border-stone-200 bg-canvas/50 p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-bold text-stone-900 truncate">
                              {typeLabel}
                            </span>
                            {isLan && (
                              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200/70">
                                局域网 / 内网
                              </span>
                            )}
                          </div>
                        </div>

                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-brand hover:underline break-all"
                        >
                          <span>{url}</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>

                        {note && (
                          <p className="text-[11px] text-stone-500 leading-relaxed">{note}</p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-stone-200/60 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Button size="xs" onClick={() => void handleCopyDocUrl(doc.id, url)}>
                            {copiedDocId === doc.id ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>复制地址</span>
                          </Button>
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-soft hover:bg-brand-soft-hover px-2.5 py-1 text-[11px] font-semibold text-brand-ink"
                          >
                            <span>打开文档</span>
                            <span aria-hidden="true">↗</span>
                          </a>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {manage && <Button
                            size="xs"
                            icon={Pencil}
                            disabled={isBusy}
                            onClick={() => {
                              setEditingApiDoc(doc);
                              setApiDocModalOpen(true);
                            }}
                          >
                            <span>编辑</span>
                          </Button>}
                          {manage && <Button
                            variant="danger"
                            size="xs"
                            icon={Trash2}
                            loading={isBusy}
                            disabled={isBusy}
                            onClick={() => void handleDeleteApiDoc(doc)}
                          >
                            <span>删除</span>
                          </Button>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sub-section B: Hosted OpenAPI Contracts */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-stone-500">
              统一沉淀 OpenAPI 3.x JSON/YAML 托管契约，支持版本管理、在线预览路径清单及研发 Agent 自动拉取。
            </div>
            <div className="flex items-center gap-2">
              {collaborate && (contracts.length === 0 || hasUnimportedLegacyDocs) && apiDocs.length > 0 && (
                <Button
                  variant="secondary"
                  icon={Download}
                  loading={importingLegacyDocs}
                  disabled={importingLegacyDocs}
                  onClick={() => void handleImportLegacyDocs()}
                >
                  <span>从旧版接口文档导入</span>
                </Button>
              )}
              <Button icon={RefreshCw} onClick={() => void loadContracts()}>
                <span>刷新</span>
              </Button>
              {collaborate && <Button
                variant="primary"
                icon={Plus}
                onClick={() => {
                  setEditingContract(null);
                  setPublishModalOpen(true);
                }}
              >
                <span>发布 OpenAPI 契约</span>
              </Button>}
            </div>
          </div>

          {errorContracts && <ReadError message={errorContracts} retry={loadContracts} />}
          {loadingContracts ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>加载接口契约...</span>
            </div>
          ) : errorContracts && !contracts.length ? null : contracts.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center space-y-3">
              <div className="mx-auto w-11 h-11 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center">
                <Code2 className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-stone-800">尚未发布任何 OpenAPI 契约</div>
              <p className="text-xs text-stone-500 max-w-md mx-auto">
                粘贴 OpenAPI JSON 或 YAML 规范即可自动解析接口路径列表并同步给前端与测试团队。
              </p>
              {collaborate && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {apiDocs.length > 0 && (
                    <Button
                      variant="secondary"
                      icon={Download}
                      loading={importingLegacyDocs}
                      disabled={importingLegacyDocs}
                      onClick={() => void handleImportLegacyDocs()}
                    >
                      <span>从旧版接口文档导入</span>
                    </Button>
                  )}
                  <Button icon={Plus} onClick={() => setPublishModalOpen(true)}>
                    <span>发布首个契约</span>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {contracts.map((contract) => {
                const pathSummaries = extractContractPathSummaries(contract);
                const endpointCount = contract.endpointCount ?? pathSummaries.length;
                const status = contract.status ?? 'published';
                const expanded = expandedContractId === contract.id;
                const isBusy = busyContractId === contract.id;
                const displayTitle = contract.title || contract.name || '未命名契约';
                const displayFormat = (contract.format || contract.specFormat || 'json').toUpperCase();
                const displaySpecText = contract.specText || contract.specContent || '';

                return (
                  <div
                    key={contract.id} id={'contract-' + contract.id}
                    className={`rounded-2xl border bg-white p-5 space-y-3.5 flex flex-col ${
                      status === 'deprecated' ? 'border-stone-200/70 opacity-85' : 'border-stone-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-stone-900 truncate">{displayTitle}</h3>
                          <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">
                            v{contract.version}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              status === 'published'
                                ? 'bg-emerald-50 text-emerald-700'
                                : status === 'deprecated'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {status === 'published' ? '已发布' : status === 'deprecated' ? '已废弃' : '草稿'}
                          </span>
                          {contract.alignment && contract.alignment.checkedCount > 0 && (
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                contract.alignment.status === 'aligned'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : contract.alignment.status === 'mismatch'
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                              title={`已校验 ${contract.alignment.checkedCount} 条项目字段约束，命中 ${contract.alignment.matchedFields.length} 条`}
                            >
                              {contract.alignment.status === 'aligned'
                                ? '字段已对齐'
                                : contract.alignment.status === 'mismatch'
                                  ? `字段冲突 (${contract.alignment.conflicts.length})`
                                  : '字段存在差异'}
                            </span>
                          )}
                          {contract.diff && contract.diff.breaking.length > 0 && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                              破坏性变更 ({contract.diff.breaking.length})
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 mt-1 flex flex-wrap items-center gap-2">
                          <span>
                            <span className="font-mono font-semibold text-stone-700">{displayFormat}</span> · 共{' '}
                            <strong className="text-stone-800">{endpointCount}</strong> 个接口端点
                          </span>
                          {contract.diff &&
                            (contract.diff.added.length > 0 || contract.diff.removed.length > 0) && (
                              <span className="font-mono text-[10px] text-stone-500">
                                ({contract.diff.added.length > 0 ? `+${contract.diff.added.length} 新增` : ''}
                                {contract.diff.added.length > 0 && contract.diff.removed.length > 0 ? ' / ' : ''}
                                {contract.diff.removed.length > 0 ? `-${contract.diff.removed.length} 移除` : ''})
                              </span>
                            )}
                        </div>
                      </div>
                      <Button
                        size="xs"
                        className="shrink-0"
                        onClick={() => setExpandedContractId(expanded ? null : contract.id)}
                      >
                        {expanded ? '收起原文' : '查看原文'}
                      </Button>
                    </div>

                    {/* Breaking Changes & Field Alignment Alerts */}
                    {contract.diff && contract.diff.breaking.length > 0 && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 space-y-1 text-[11px] text-rose-800">
                        <div className="font-semibold">契约破坏性变更 / 字段冲突预警：</div>
                        {contract.diff.breaking.slice(0, 3).map((b, i) => (
                          <div key={i} className="leading-snug">• {b.message}</div>
                        ))}
                      </div>
                    )}

                    {/* Paths Preview */}
                    <div className="rounded-xl bg-canvas border border-stone-100 p-3 space-y-1.5">
                      <div className="text-[11px] font-semibold text-stone-600">接口路径预览</div>
                      {pathSummaries.length === 0 ? (
                        <div className="text-[11px] text-stone-400">未解析到路径条目，可展开原文查看</div>
                      ) : (
                        <div className="space-y-1">
                          {pathSummaries.slice(0, 6).map((p, idx) => (
                            <div
                              key={`${p.method}-${p.path}-${idx}`}
                              className="text-[11px] font-mono text-stone-700 bg-white border border-stone-200/70 rounded-lg px-2.5 py-1 flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                                    p.method === 'GET'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : p.method === 'POST'
                                        ? 'bg-sky-50 text-sky-700'
                                        : p.method === 'DELETE'
                                          ? 'bg-rose-50 text-rose-700'
                                          : 'bg-amber-50 text-amber-700'
                                  }`}
                                >
                                  {p.method}
                                </span>
                                <span className="truncate">{p.path}</span>
                              </div>
                              {p.summary && (
                                <span className="font-sans text-[10px] text-stone-400 truncate max-w-[140px] shrink-0">
                                  {p.summary}
                                </span>
                              )}
                            </div>
                          ))}
                          {pathSummaries.length > 6 && (
                            <div className="text-[11px] text-stone-400 pl-1">
                              +{pathSummaries.length - 6} 条更多路径...
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {expanded && (
                      <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto max-h-64">
                        {displaySpecText}
                      </pre>
                    )}

                    {/* Contract Actions: Ack / Edit / Deprecate or Activate / Delete */}
                    <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {collaborate && <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAckContract(contract)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-700"
                          title="标记研发已消费此版本契约"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>
                            确认已消费
                            {contract.acks && contract.acks.length > 0 ? ` (${contract.acks.length})` : ''}
                          </span>
                        </button>}
                        {contract.acks && contract.acks.length > 0 && (
                          <span className="text-[10px] text-stone-400">
                            最近：{contract.acks[0].actor} (v{contract.acks[0].version})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {collaborate && <Button
                          size="xs"
                          icon={Pencil}
                          disabled={isBusy}
                          onClick={() => {
                            setEditingContract(contract);
                            setPublishModalOpen(true);
                          }}
                        >
                          <span>编辑</span>
                        </Button>}
                        {collaborate && <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleContractStatus(contract)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                            status === 'deprecated'
                              ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-700'
                              : 'border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-amber-700'
                          }`}
                        >
                          {status === 'deprecated' ? (
                            <>
                              <RotateCcw className="w-3 h-3" />
                              <span>重新激活</span>
                            </>
                          ) : (
                            <>
                              <Archive className="w-3 h-3" />
                              <span>标记废弃</span>
                            </>
                          )}
                        </button>}
                        {collaborate && <Button
                          variant="danger"
                          size="xs"
                          icon={Trash2}
                          loading={isBusy}
                          disabled={isBusy}
                          onClick={() => void handleDeleteContract(contract)}
                        >
                          <span>删除</span>
                        </Button>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Tri-Party Dev Issues */}
      {activeTab === 'issues' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'all' as const, label: `全部 (${issues.length})` },
                  { id: 'open' as const, label: `待处理 (${openIssueCount})` },
                  { id: 'resolved' as const, label: `已解决 (${issues.length - openIssueCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setIssueFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                      issueFilter === f.id
                        ? 'bg-stone-900 text-white'
                        : 'bg-white border border-line text-stone-600 hover:bg-canvas'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: '全部角色' },
                    ...Object.entries(TRACK_LABELS).map(([id, label]) => ({ id: id as DevIssueTrack, label })),
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setIssueTrackFilter(t.id)}
                    className={`px-2 py-1 rounded-lg font-medium transition ${
                      issueTrackFilter === t.id
                        ? 'bg-brand-soft text-brand-ink font-semibold'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {collaborate && <Button variant="primary" icon={Plus} onClick={() => setIssueModalOpen(true)}>
              <span>新建联调问题</span>
            </Button>}
          </div>

          {errorIssues && <ReadError message={errorIssues} retry={loadIssues} />}
          {loadingIssues ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>加载联调问题...</span>
            </div>
          ) : errorIssues && !filteredIssues.length ? null : filteredIssues.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center space-y-3">
              <div className="mx-auto w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-stone-800">暂无匹配的联调问题</div>
              <p className="text-xs text-stone-500">
                前后端联调发现字段缺口或交互歧义时，可在此登记并一键转为「产品协作工单」闭环修订。
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredIssues.map((issue) => {
                const dictCategory = issueCategoryDict.find((c) => c.key === issue.category);
                const builtinCat = CATEGORY_META[issue.category as DevIssueCategory];
                const cat = {
                  label: dictCategory?.label ?? builtinCat?.label ?? issue.category,
                  cls: builtinCat?.cls ?? 'bg-stone-100 text-stone-700',
                };
                const isResolved = isIssueClosed(issue.status);
                const isBusy = busyIssueId === issue.id;
                const fromLabel = issue.fromTrack ? TRACK_LABELS[issue.fromTrack] : '研发';
                const toLabel = issue.toTrack ? TRACK_LABELS[issue.toTrack] : '产品';
                const linkedWoId = issue.workOrderId || issue.linkedWorkOrderId;
                const isReplying = replyingIssueId === issue.id;

                return (
                  <div
                    key={issue.id}
                    id={`dev-issue-${issue.id}`}
                    className={`rounded-2xl border bg-white p-4 sm:p-5 space-y-3 transition ${
                      highlightedIssueId === issue.id
                        ? 'border-brand ring-2 ring-brand/25'
                        : 'border-stone-200'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-700">
                            <span>{fromLabel}</span>
                            <ArrowRight className="w-3 h-3 text-stone-400" />
                            <span>{toLabel}</span>
                          </span>
                          <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${cat.cls}`}>
                            {cat.label}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                              isResolved
                                ? 'bg-emerald-50 text-emerald-700'
                                : issue.status === 'triaged'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {issueStatusLabel(issue.status) ??
                              (isResolved ? '已解决' : issue.status === 'triaged' ? '已转协作工单' : '待处理')}
                          </span>
                        </div>

                        <h3
                          className={`text-sm font-bold ${
                            isResolved ? 'text-stone-400 line-through' : 'text-stone-900'
                          }`}
                        >
                          {issue.title}
                        </h3>

                        {(issue.description || issue.body) && (
                          <p className="text-xs text-stone-600 leading-relaxed">
                            {issue.description || issue.body}
                          </p>
                        )}

                        {/* Reply Callout Box */}
                        {issue.reply && (
                          <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2.5 space-y-1">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-800">
                              <MessageSquareReply className="w-3.5 h-3.5 text-sky-600" />
                              <span>产品 / 协同回复</span>
                            </div>
                            <p className="text-xs text-sky-950 leading-relaxed whitespace-pre-wrap">
                              {issue.reply}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-2 shrink-0">
                        {collaborate && <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (isReplying) {
                              setReplyingIssueId(null);
                              setReplyDraft('');
                            } else {
                              setReplyingIssueId(issue.id);
                              setReplyDraft(issue.reply || '');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 px-3 py-1.5 text-xs font-semibold transition"
                        >
                          <MessageSquareReply className="w-3.5 h-3.5" />
                          <span>{issue.reply ? '修改回复' : '回复研发'}</span>
                        </button>}

                        {collaborate && <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkIssueResolved(issue)}
                          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${
                            isResolved
                              ? 'border-stone-200 bg-canvas text-stone-600 hover:bg-stone-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>{isResolved ? '重新打开' : '标记已解决'}</span>
                        </button>}

                        {linkedWoId ? (
                          <Button variant="soft" icon={MessageSquareCode} onClick={() => onGoToWorkOrders(linkedWoId)}>
                            <span>查看关联协作工单</span>
                          </Button>
                        ) : manage && (
                          <Button
                            variant="primary"
                            icon={MessageSquareCode}
                            disabled={isBusy}
                            onClick={() => void handleConvertToWorkOrder(issue)}
                          >
                            <span>转产品协作工单</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Inline Reply Form */}
                    {isReplying && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSubmitIssueReply(issue);
                        }}
                        className="pt-3 border-t border-stone-100 flex flex-col sm:flex-row items-stretch sm:items-end gap-2"
                      >
                        <textarea
                          rows={2}
                          autoFocus
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="输入给研发的口径澄清、字段说明或处理方案..."
                          className="flex-1 rounded-xl border border-stone-200 bg-canvas/70 px-3 py-2 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2 shrink-0">
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setReplyingIssueId(null);
                              setReplyDraft('');
                            }}
                          >
                            取消
                          </Button>
                          <Button
                            variant="primary"
                            icon={Send}
                            loading={isBusy}
                            type="submit"
                            disabled={isBusy || !replyDraft.trim()}
                          >
                            <span>发送回复</span>
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Publish / Edit Contract Modal */}
      <PublishContractModal
        open={publishModalOpen}
        projectId={project.id}
        initialContract={editingContract}
        onClose={() => {
          setPublishModalOpen(false);
          setEditingContract(null);
        }}
        onSaved={(saved, isEdit) => {
          if (isEdit) {
            setContracts((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
            onNotify(`已更新 OpenAPI 契约「${saved.title || saved.name} v${saved.version}」`, 'success');
          } else {
            setContracts((prev) => [saved, ...prev]);
            onNotify(`已发布 OpenAPI 契约「${saved.title || saved.name} v${saved.version}」`, 'success');
          }
        }}
      />

      {/* Create Dev Issue Modal */}
      <CreateDevIssueModal
        open={issueModalOpen}
        projectId={project.id}
        onClose={() => setIssueModalOpen(false)}
        onCreated={(created) => {
          setIssues((prev) => [created, ...prev]);
          onProjectStatsChanged();
          onNotify(`已登记联调问题「${created.title}」`, 'success');
        }}
      />

      {/* Add / Edit External API Doc Modal */}
      <ApiDocModal
        open={apiDocModalOpen}
        projectId={project.id}
        initialDoc={editingApiDoc}
        onClose={() => {
          setApiDocModalOpen(false);
          setEditingApiDoc(null);
        }}
        onSaved={(saved, isEdit) => {
          if (isEdit) {
            setApiDocs(prev => prev.map(item => (item.id === saved.id ? saved : item)));
            onNotify(`已更新接口文档链接「${String(saved.value?.type ?? saved.label)}」`, 'success');
          } else {
            setApiDocs(prev => [...prev, saved]);
            onNotify(`已添加接口文档链接「${String(saved.value?.type ?? saved.label)}」`, 'success');
          }
        }}
      />
    </PageContainer>
  );
}



