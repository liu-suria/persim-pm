import { brandBadgeStyle } from '../lib/brand';
import type { SearchKnowledgeRow, SearchRuleRow } from '@persim/shared';
import { plainTextPreview } from '@persim/shared';
import { promptRoleLabel } from '../lib/labels';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Database,
  FileCode2,
  FileText,
  Flag,
  FolderKanban,
  GitBranch,
  Layout,
  Loader2,
  MessageSquareCode,
  MessageSquareText,
  Search,
  X,
} from 'lucide-react';
import type { ProjectSummary, RequirementItem } from '@persim/shared';
import {
  api,
  type SearchContractHit,
  type SearchDevIssueHit,
  type SearchFieldHit,
  type SearchMilestoneHit,
  type SearchPageHit,
  type SearchPromptHit,
  type SearchWorkOrderHit,
} from '../lib/api';
import { Button } from './ui/Button';
import { STATUS_META as WORK_ORDER_STATUS_META } from '../pages/work-orders/constants';

// v2.13: search results speak Chinese like the rest of the app, never raw enum keys.
const TRACK_LABELS: Record<string, string> = { product: '产品', design: '设计', frontend: '前端', backend: '后端', qa: '测试' };

interface PaletteAction { title: string; run: () => void }
interface CommandPaletteProps {
  actions?: PaletteAction[];
  onSelectRule?: (id: string) => void;
  open: boolean;
  projects: ProjectSummary[];
  onClose: () => void;
  onSelectProject: (projectId: string) => void;
  onSelectRequirement: (projectId: string, requirementId: string) => void;
  onSelectPage?: (projectId: string, requirementId: string, pageId: string) => void;
  onSelectMilestone?: (projectId: string, milestone: SearchMilestoneHit) => void;
  onSelectWorkOrder?: (projectId: string, workOrderId: string) => void;
  onSelectDevIssue?: (projectId: string, issueId: string) => void;
  onSelectKnowledge?: (hit: SearchKnowledgeRow)=>void;
  onSelectPrompt?: (promptId: string) => void;
  onSelectField?: (projectId: string, field: SearchFieldHit) => void;
  onSelectContract?: (projectId: string, contract: SearchContractHit) => void;
}

type SearchKindFilter =
  | 'all'
  | 'project'
  | 'requirement'
  | 'page'
  | 'field'
  | 'contract'
  | 'work_order'
  | 'dev_issue'
  | 'rule'
  | 'knowledge'
  | 'prompt';

const KIND_CHIPS: Array<{ value: SearchKindFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'project', label: '项目' },
  { value: 'requirement', label: '需求' },
  { value: 'page', label: '页面' },
  { value: 'field', label: '字段规则' },
  { value: 'contract', label: '接口契约' },
  { value: 'work_order', label: '协作工单' },
  { value: 'dev_issue', label: '联调问题' },
  { value:'rule',label:'方法规则' },
  { value:'knowledge',label:'项目知识' },
  { value: 'prompt', label: '提示词' },
];

type ResultItem =
  | { kind: 'project'; project: ProjectSummary }
  | { kind: 'requirement'; requirement: RequirementItem & { projectName?: string } }
  | { kind: 'page'; page: SearchPageHit }
  | { kind: 'field'; field: SearchFieldHit }
  | { kind: 'contract'; contract: SearchContractHit }
  | { kind: 'milestone'; milestone: SearchMilestoneHit }
  | { kind: 'workOrder'; workOrder: SearchWorkOrderHit }
  | { kind: 'devIssue'; devIssue: SearchDevIssueHit }
  | { kind:'action'; action:PaletteAction }
  | { kind:'rule'; rule:SearchRuleRow }
  | { kind:'knowledge'; hit:SearchKnowledgeRow }
  | { kind: 'prompt'; prompt: SearchPromptHit };

export function CommandPalette({
  open,
  actions,
  onSelectRule,
  projects,
  onClose,
  onSelectProject,
  onSelectKnowledge,
  onSelectRequirement,
  onSelectPage,
  onSelectMilestone,
  onSelectWorkOrder,
  onSelectDevIssue,
  onSelectPrompt,
  onSelectField,
  onSelectContract,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<SearchKindFilter>('all');
  const [resultKey, setResultKey] = useState('');
  const queryKey = JSON.stringify([kindFilter, query.trim()]);
  const [loading, setLoading] = useState(false);
  const [remoteProjects, setRemoteProjects] = useState<ProjectSummary[]>([]);
  const [remoteRequirements, setRemoteRequirements] = useState<(RequirementItem & { projectName?: string })[]>([]);
  const [remotePages, setRemotePages] = useState<SearchPageHit[]>([]);
  const [remoteFields, setRemoteFields] = useState<SearchFieldHit[]>([]);
  const [remoteContracts, setRemoteContracts] = useState<SearchContractHit[]>([]);
  const [remoteMilestones, setRemoteMilestones] = useState<SearchMilestoneHit[]>([]);
  const [remoteWorkOrders, setRemoteWorkOrders] = useState<SearchWorkOrderHit[]>([]);
  const [remoteDevIssues, setRemoteDevIssues] = useState<SearchDevIssueHit[]>([]);
  const [rules, setRules] = useState<SearchRuleRow[]>([]);
  const [knowledge,setKnowledge]=useState<SearchKnowledgeRow[]>([]);
  const [remotePrompts, setRemotePrompts] = useState<SearchPromptHit[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  // Keyboard selection stays in view (mouse hover never scrolls, since the row is already visible).
  useEffect(() => {
    const row = listRef.current?.querySelectorAll<HTMLElement>('[data-palette-row]')[selectedIndex];
    row?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setKindFilter('all');
      setSelectedIndex(0);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();

    let cancelled = false;
    setLoading(true);
    const delay = trimmed ? 160 : 0;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.search(trimmed, {
          kind: kindFilter === 'all' ? undefined : kindFilter,
        });
        if (!cancelled) {
          const totalHits =
            res.projects.length +
            res.requirements.length +
            res.pages.length +
            (res.fields?.length ?? 0) +
            (res.contracts?.length ?? 0) +
            res.milestones.length +
            res.workOrders.length +
            res.devIssues.length +
            res.prompts.length + (res.knowledge?.length ?? 0) + (res.rules?.length ?? 0);

          if (!trimmed && totalHits === 0 && (kindFilter === 'all' || kindFilter === 'project')) {
            setRemoteProjects(projects);
          } else {
            setRemoteProjects(res.projects);
          }
          setRemoteRequirements(res.requirements);
          setRemotePages(res.pages);
          setRemoteFields(res.fields ?? []);
          setRemoteContracts(res.contracts ?? []);
          setRemoteMilestones(res.milestones);
          setRemoteWorkOrders(res.workOrders);
          setRemoteDevIssues(res.devIssues);
          setRemotePrompts(res.prompts);
          setRules(res.rules ?? []);
          setKnowledge(res.knowledge ?? []);
        }
      } catch {
        // Fallback to local project filter if backend is offline
        if (!cancelled) {
          const q = trimmed.toLowerCase();
          if (kindFilter === 'all' || kindFilter === 'project') {
            setRemoteProjects(
              q
                ? projects.filter(
                    (p) =>
                      p.name.toLowerCase().includes(q) ||
                      (p.company || '').toLowerCase().includes(q) ||
                      (p.summary || '').toLowerCase().includes(q)
                  )
                : projects
            );
          } else {
            setRemoteProjects([]);
          }
          setRemoteRequirements([]);
          setRemotePages([]);
          setRemoteFields([]);
          setRemoteContracts([]);
          setRemoteMilestones([]);
          setRemoteWorkOrders([]);
          setRemoteDevIssues([]);
          setRemotePrompts([]);
          setRules([]);
          setKnowledge([]);
        }
      } finally {
        if (!cancelled) { setResultKey(queryKey); setLoading(false); }
      }
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, kindFilter, projects, queryKey]);

  const flatResults = useMemo<ResultItem[]>(() => {
    const items: ResultItem[] = [];
    if (kindFilter === 'all' || kindFilter === 'project') {
      items.push(...remoteProjects.map((project) => ({ kind: 'project' as const, project })));
    }
    if (kindFilter === 'all' || kindFilter === 'requirement') {
      items.push(...remoteRequirements.map((requirement) => ({ kind: 'requirement' as const, requirement })));
    }
    if (kindFilter === 'all' || kindFilter === 'page') {
      items.push(...remotePages.map((page) => ({ kind: 'page' as const, page })));
    }
    if (kindFilter === 'all' || kindFilter === 'field') {
      items.push(...remoteFields.map((field) => ({ kind: 'field' as const, field })));
    }
    if (kindFilter === 'all' || kindFilter === 'contract') {
      items.push(...remoteContracts.map((contract) => ({ kind: 'contract' as const, contract })));
    }
    if (kindFilter === 'all' || kindFilter === 'work_order') {
      items.push(...remoteWorkOrders.map((workOrder) => ({ kind: 'workOrder' as const, workOrder })));
    }
    if (kindFilter === 'all' || kindFilter === 'dev_issue') {
      items.push(...remoteDevIssues.map((devIssue) => ({ kind: 'devIssue' as const, devIssue })));
    }
    if (kindFilter === 'all') {
      items.push(...remoteMilestones.map((milestone) => ({ kind: 'milestone' as const, milestone })));
    }
    if (kindFilter === 'all' || kindFilter === 'prompt') {
      items.push(...remotePrompts.map((prompt) => ({ kind: 'prompt' as const, prompt })));
    }
    if (kindFilter==='all' || kindFilter==='knowledge') items.push(...knowledge.map(hit=>({kind:'knowledge' as const,hit})));
    if (kindFilter === 'all' || kindFilter === 'rule') items.push(...rules.map(rule => ({kind:'rule' as const,rule})));
    if (kindFilter === 'all') {
      const term = query.trim().toLowerCase();
      for (const action of actions ?? []) if (action.title.toLowerCase().includes(term)) items.push({kind:'action',action});
    }
    return items;
  }, [actions, rules, query,
    kindFilter,
    remoteProjects,
    remoteRequirements,
    remotePages,
    remoteFields,
    remoteContracts,
    remoteWorkOrders,
    remoteDevIssues,
    remoteMilestones,
    remotePrompts, knowledge,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [flatResults.length, kindFilter]);

  const handleSelectItem = useCallback(
    (item: ResultItem) => {
      if (loading || resultKey !== queryKey) return;
      switch (item.kind) {
        case 'action': item.action.run(); break;
        case 'rule': onSelectRule?.(item.rule.id); break;
        case 'project':
          onSelectProject(item.project.id);
          break;
        case 'requirement':
          onSelectRequirement(item.requirement.projectId, item.requirement.id);
          break;
        case 'page':
          if (onSelectPage) {
            onSelectPage(item.page.projectId, item.page.requirementId, item.page.id);
          } else {
            onSelectRequirement(item.page.projectId, item.page.requirementId);
          }
          break;
        case 'field':
          if (onSelectField) {
            onSelectField(item.field.projectId, item.field);
          } else {
            onSelectProject(item.field.projectId);
          }
          break;
        case 'contract':
          if (onSelectContract) {
            onSelectContract(item.contract.projectId, item.contract);
          } else {
            onSelectProject(item.contract.projectId);
          }
          break;
        case 'milestone':
          if (onSelectMilestone) {
            onSelectMilestone(item.milestone.projectId, item.milestone);
          } else {
            onSelectProject(item.milestone.projectId);
          }
          break;
        case 'workOrder':
          if (onSelectWorkOrder) {
            onSelectWorkOrder(item.workOrder.projectId, item.workOrder.id);
          } else {
            onSelectProject(item.workOrder.projectId);
          }
          break;
        case 'devIssue':
          if (onSelectDevIssue) {
            onSelectDevIssue(item.devIssue.projectId, item.devIssue.id);
          } else {
            onSelectProject(item.devIssue.projectId);
          }
          break;
        case 'knowledge': onSelectKnowledge?.(item.hit); break;
        case 'prompt':
          onSelectPrompt?.(item.prompt.id);
          break;
      }
      onClose();
    },
    [
      onClose, loading, resultKey, queryKey,
      onSelectRule, onSelectKnowledge, onSelectContract,
      onSelectDevIssue,
      onSelectField,
      onSelectMilestone,
      onSelectPage,
      onSelectProject,
      onSelectPrompt,
      onSelectRequirement,
      onSelectWorkOrder,
    ]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((idx) => (flatResults.length === 0 ? 0 : (idx + 1) % flatResults.length));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((idx) =>
          flatResults.length === 0 ? 0 : (idx - 1 + flatResults.length) % flatResults.length
        );
      } else if (event.key === 'Enter' && !loading && flatResults[selectedIndex]) {
        event.preventDefault();
        handleSelectItem(flatResults[selectedIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, flatResults, selectedIndex, onClose, handleSelectItem]);

  if (!open) return null;

  return (
    <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div className="relative w-full max-w-xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line/80">
          {loading ? (
            <Loader2 className="w-4 h-4 text-brand animate-spin shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-stone-400 shrink-0" />
          )}
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索项目、需求、原型页、字段规则、接口契约、协作工单、联调问题或提示词..."
            className="flex-1 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none bg-transparent"
          />
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        {/* Type Filter Chips */}
        <div className="flex items-center gap-1.5 px-3.5 py-2 border-b border-line/80 bg-canvas/60 overflow-x-auto no-scrollbar">
          {KIND_CHIPS.map((chip) => {
            const active = kindFilter === chip.value;
            return (
              <button
                key={chip.value}
                type="button"
                onClick={() => setKindFilter(chip.value)}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? 'bg-brand-ink text-white shadow-2xs'
                    : 'bg-white text-stone-600 border border-stone-200 hover:border-brand-border hover:text-brand-ink'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="max-h-[54vh] overflow-y-auto p-2">
          {flatResults.length === 0 ? (
            <div className="py-12 text-center text-xs text-stone-400">
              {loading
                ? '正在检索...'
                : query.trim()
                  ? `未找到与「${query}」匹配的记录`
                  : '暂无最近更新的记录'}
            </div>
          ) : (
            <div className="space-y-1" ref={listRef}>
              {!query.trim() && (
                <div className="px-3 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                  最近活跃
                </div>
              )}
              {flatResults.map((item, idx) => {
                const active = idx === selectedIndex;
                const rowCls = `w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-[var(--dur-instant)] ${
                  active ? 'bg-brand-soft text-[#7C2D12]' : 'text-stone-700 hover:bg-canvas'
                }`;
                const arrowCls = `w-3.5 h-3.5 shrink-0 ${active ? 'text-brand' : 'text-stone-300'}`;

                if (item.kind === 'action' || item.kind === 'rule') {
                  const isAction = item.kind === 'action';
                  return <button type="button" key={isAction ? 'action-'+item.action.title : 'rule-'+item.rule.id}
                    className={rowCls} data-palette-row="" onMouseEnter={() => setSelectedIndex(idx)} onClick={() => handleSelectItem(item)}>
                    <FileText className="w-4 h-4"/><div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold">{isAction ? item.action.title : item.rule.title}</div>
                      <small className="text-stone-500">{isAction ? '快捷操作' : '产品方法库'}</small>
                    </div><ArrowRight className={arrowCls}/>
                  </button>;
                }
                if (item.kind === 'project') {
                  const p = item.project;
                  return (
                    <button
                      key={`p-${p.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span
                        className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold"
                        style={brandBadgeStyle(p.brandColor || '#D95D39')}
                      >
                        <FolderKanban className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{p.name}</div>
                        <div className="text-[11px] text-stone-500 truncate">
                          项目 · {p.company || '独立项目'}
                          {typeof p.requirementCount === 'number' ? ` · ${p.requirementCount} 需求` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'requirement') {
                  const r = item.requirement;
                  return (
                    <button
                      key={`r-${r.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-amber-50 text-amber-700">
                        <FileText className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          <span className="font-mono text-brand mr-1.5">{r.code}</span>
                          {r.title}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          需求{r.projectName ? ` · ${r.projectName}` : ''}
                          {r.prdScore !== null && r.prdScore !== undefined ? ` · 完整度 ${r.prdScore}分` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'page') {
                  const pg = item.page;
                  return (
                    <button
                      key={`pg-${pg.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-sky-50 text-sky-700">
                        <Layout className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          <span className="font-mono text-sky-700 mr-1.5">{pg.code}</span>
                          {pg.title}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          原型页{pg.projectName ? ` · ${pg.projectName}` : ''}
                          {pg.entryFile ? ` · ${pg.entryFile}` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'field') {
                  const f = item.field;
                  return (
                    <button
                      key={`fld-${f.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-amber-50 text-amber-800">
                        <Database className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          {f.label || f.key}
                          {f.key && f.label && f.key !== f.label && (
                            <span className="font-mono text-[10px] text-amber-700 ml-1.5">{f.key}</span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          字段规则{f.projectName ? ` · ${f.projectName}` : ''}
                          {f.summary ? ` · ${f.summary}` : f.kind ? ` · ${f.kind}` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'contract') {
                  const ct = item.contract;
                  const title = ct.title || ct.name || '未命名契约';
                  return (
                    <button
                      key={`ct-${ct.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-teal-50 text-teal-700">
                        <FileCode2 className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          {title}
                          {ct.version && (
                            <span className="font-mono text-[10px] text-teal-700 ml-1.5">
                              {ct.version.startsWith('v') ? ct.version : `v${ct.version}`}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          接口契约{ct.projectName ? ` · ${ct.projectName}` : ''}
                          {typeof ct.endpointCount === 'number' ? ` · ${ct.endpointCount} 接口` : ''}
                          {ct.format ? ` · ${ct.format.toUpperCase()}` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'workOrder') {
                  const wo = item.workOrder;
                  return (
                    <button
                      key={`wo-${wo.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-brand-soft text-brand-ink">
                        <MessageSquareCode className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{plainTextPreview(wo.title)}</div>
                        <div className="text-[11px] text-stone-500 truncate">
                          协作工单{wo.projectName ? ` · ${wo.projectName}` : ''} · {WORK_ORDER_STATUS_META[wo.status]?.label ?? wo.status}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'devIssue') {
                  const iss = item.devIssue;
                  return (
                    <button
                      key={`iss-${iss.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-violet-50 text-violet-700">
                        <GitBranch className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">{iss.title}</div>
                        <div className="text-[11px] text-stone-500 truncate">
                          联调问题{iss.projectName ? ` · ${iss.projectName}` : ''}
                          {iss.fromTrack && iss.toTrack ? ` · ${TRACK_LABELS[iss.fromTrack] ?? iss.fromTrack} → ${TRACK_LABELS[iss.toTrack] ?? iss.toTrack}` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind === 'milestone') {
                  const ms = item.milestone;
                  return (
                    <button
                      key={`ms-${ms.id}`}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectItem(item)}
                      className={rowCls}
                      data-palette-row=""
                    >
                      <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-emerald-50 text-emerald-700">
                        <Flag className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          <span className="font-mono text-emerald-700 mr-1.5">v{ms.version}</span>
                          {ms.label}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          里程碑{ms.projectName ? ` · ${ms.projectName}` : ''}
                          {ms.note ? ` · ${ms.note}` : ''}
                        </div>
                      </div>
                      <ArrowRight className={arrowCls} />
                    </button>
                  );
                }

                if (item.kind==='knowledge') return <button type="button" key={item.hit.id} className={rowCls}
                  data-palette-row="" onMouseEnter={()=>setSelectedIndex(idx)} onClick={()=>handleSelectItem(item)}>
                  <FileText className="w-4 h-4"/><div className="min-w-0 text-left"><div className="truncate">{item.hit.statement}</div>
                  <small>项目知识 · {item.hit.title}</small></div></button>;
                const prm = item.prompt;
                return (
                  <button
                    key={`prm-${prm.id}`}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => handleSelectItem(item)}
                    className={rowCls}
                      data-palette-row=""
                  >
                    <span className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center bg-stone-100 text-stone-700">
                      <MessageSquareText className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">
                        {prm.title}
                        <span className="font-mono text-[10px] text-stone-400 ml-1.5">v{prm.version}</span>
                      </div>
                      <div className="text-[11px] text-stone-500 truncate">
                        提示词模板 · {promptRoleLabel(prm.role)}
                        {prm.description ? ` · ${prm.description}` : ''}
                      </div>
                    </div>
                    <ArrowRight className={arrowCls} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-line/80 bg-canvas/80 flex items-center justify-between text-[11px] text-stone-400">
          <span>↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
          <span>共 {flatResults.length} 条结果</span>
        </div>
      </div>
    </div>
  );
}
