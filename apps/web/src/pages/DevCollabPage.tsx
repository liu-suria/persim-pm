import type { ContractPathRecord } from '@persim/shared';
import { smoothScroll } from '../motion';
import { useConfigAccess, useProjectReadonly, WorkbenchAccess } from '../components/workbench-access';
import { ReadError } from '../components/ui/ReadError';
import { confirmMessage } from '../components/ui/feedback';
import { PageContainer, PageHeader, PageTabs } from '../components/ui/PageLayout';
import { useCallback, useContext, useEffect, useState } from 'react';
import {
  Archive,
  Bug,
  CheckCircle2,
  Code2,
  FileCode2,
  GitBranch,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { type EndpointItem, type ProjectSummary } from '@persim/shared';
import { api, type ApiContractItem } from '../lib/api';
import { PublishContractModal } from './dev-collab/PublishContractModal';
import { DevIssuesPanel } from './dev-collab/DevIssuesPanel';
import { CreateDevIssueModal } from './dev-collab/CreateDevIssueModal';
import { TechStackNotesDialog } from './dev-collab/TechStackNotesDialog';
import { useDevIssues } from './dev-collab/useDevIssues';
import { Button } from '../components/ui/Button';
import { errorText } from '@persim/shared';

interface DevCollabPageProps {
  project: ProjectSummary;
  navigation: Extract<import('../types/nav').AppLocation, { scope: 'project' }>;
  onGoToWorkOrders: (workOrderId?: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onProjectStatsChanged: () => void;
}

type DevTab = 'contracts' | 'issues';

function extractContractPathSummaries(contract: ApiContractItem): ContractPathRecord[] {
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
      const result: ContractPathRecord[] = [];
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
    const paths: ContractPathRecord[] = [];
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
  const issueModel = useDevIssues({ projectId: project.id, onNotify, onProjectStatsChanged });
  const { issues, loadingIssues, openIssueCount, setIssueFilter, setIssueTrackFilter } = issueModel;
  const [activeTab, setActiveTabState] = useState<DevTab>(() => {
    if (typeof window !== 'undefined') {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      if (urlTab === 'contracts' || urlTab === 'issues') return urlTab;
    }
    return initialIssueId ? 'issues' : 'contracts';
  });
  const setActiveTab = useCallback((next: DevTab) => {
    setActiveTabState(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      window.history.replaceState(window.history.state, '', url.toString());
    }
  }, []);
  const [highlightedIssueId, setHighlightedIssueId] = useState<string | null>(initialIssueId ?? null);

  // Contracts state
  const [contracts, setContracts] = useState<ApiContractItem[]>([]);
  const [errorContracts, setErrorContracts] = useState('');
  const [loadingContracts, setLoadingContracts] = useState(true);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<ApiContractItem | null>(null);
  const [busyContractId, setBusyContractId] = useState<string | null>(null);
  const [expandedContractId, setExpandedContractId] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [techStackOpen, setTechStackOpen] = useState(false);

  // Dev Issues state

  const loadContracts = useCallback(async () => {
    setLoadingContracts(true);
    try {
      const list = await api.listContracts(project.id);
      setContracts(list);
      setErrorContracts('');
    } catch (err) {
      setErrorContracts(errorText(err, '读取失败'));
    } finally {
      setLoadingContracts(false);
    }
  }, [project.id]);

  const loadEndpoints = useCallback(async () => {
    try {
      const list = await api.listEndpoints(project.id);
      setEndpoints(list);
    } catch {
      setEndpoints([]);
    }
  }, [project.id]);

  useEffect(() => {
    void loadContracts();
    void loadEndpoints();
  }, [loadContracts, loadEndpoints]);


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
  // The same rule the import applies decides whether to offer it.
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
      onNotify(errorText(err, '更新契约状态失败'), 'error');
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
      onNotify(errorText(err, '确认消费失败'), 'error');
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
      onNotify(errorText(err, '删除契约失败'), 'error');
    } finally {
      setBusyContractId(null);
    }
  };

  return (
    <PageContainer>
      <PageHeader
        icon={GitBranch}
        title="研发协同"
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
            { id: 'contracts', label: 'OpenAPI 契约', icon: FileCode2, count: contracts.length },
            { id: 'issues', label: '联调问题', icon: Bug, count: openIssueCount > 0 ? `${openIssueCount} 待处理` : 0 },
          ]}
          active={activeTab}
          onChange={setActiveTab}
        />
      </PageHeader>

      {/* Plan A: Optional Dev Tech-Stack Notes Modal (removed from permanent top banner) */}
      <TechStackNotesDialog
        open={techStackOpen}
        projectId={project.id}
        endpoints={endpoints}
        editable={Boolean(manage)}
        onClose={() => setTechStackOpen(false)}
        onSaved={(updated) => setEndpoints((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))}
        onNotify={onNotify}
      />

      {/* OpenAPI contracts */}
      {activeTab === 'contracts' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-stone-500">
              统一沉淀 OpenAPI 3.x JSON/YAML 托管契约，支持版本管理、在线预览路径清单及研发 Agent 自动拉取。
            </div>
            <div className="flex items-center gap-2">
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
                          <span className="text-[11px] text-stone-400">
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

      {activeTab === 'issues' && (
        <DevIssuesPanel
          model={issueModel}
          projectId={project.id}
          highlightedIssueId={highlightedIssueId}
          collaborate={Boolean(collaborate)}
          manage={Boolean(manage)}
          onGoToWorkOrders={onGoToWorkOrders}
        />
      )}

      {/* Kept on the page so a half-written issue survives switching tabs. */}
      <CreateDevIssueModal
        open={issueModel.issueModalOpen}
        projectId={project.id}
        onClose={() => issueModel.setIssueModalOpen(false)}
        onCreated={issueModel.addIssue}
      />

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

    </PageContainer>
  );
}



