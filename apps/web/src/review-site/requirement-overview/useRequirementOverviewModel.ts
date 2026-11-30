import { copyText } from '../../lib/clipboard';
import { confirmMessage } from '../../components/ui/feedback';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { parseSpecSections } from '../../lib/page-spec-sections';
import { useReviewStatusConfig } from '../statusConfig';
import type {
  MainSelection,
  RequirementTab,
  ReviewContract,
  ReviewEndpoint,
  ReviewMilestone,
  ReviewPage,
  ReviewRequirement,
  ReviewRequirementFlow,
  ReviewVersion,
  StatusContextMenuState,
} from '../types';
import { parsePrdInsights } from './parsePrdInsights';

export interface RequirementOverviewViewProps {
  requirement: ReviewRequirement;
  activeTab: RequirementTab;
  endpoints: ReviewEndpoint[];
  versions?: ReviewVersion[];
  pages: ReviewPage[];
  requirementFlows?: ReviewRequirementFlow[];
  milestones: ReviewMilestone[];
  contracts: ReviewContract[];
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  canChangeStatus: boolean;
  canUseDevPrompt?: boolean;
  promptMode?: 'dev' | 'qa' | null;
  canViewContracts?: boolean;
  isGuest?: boolean;
  hideStatus?: boolean;
  onChangeTab: (tab: RequirementTab) => void;
  onSelect: (target: MainSelection) => void;
  onDownloadPrd: (requirement: ReviewRequirement) => void;
  onOpenAnnotations: () => void;
  onOpenContracts: () => void;
  onOpenStatusMenu: (menu: StatusContextMenuState) => void;
  onCopySuccess: (msg: string) => void;
}

const DEV_TRACK_LABELS: Record<string, string> = {
  frontend: '前端',
  backend: '后端',
  fullstack: '全栈',
};

const devPromptStateCache = new Map<string, { note: string; fallbackPrompt: string }>();

export function useRequirementOverviewModel(props: RequirementOverviewViewProps) {
  const {
  requirement,
  activeTab,
  endpoints,
  versions = [],
  pages,
  requirementFlows = [],
  milestones,
  contracts,
  canViewPrd,
  canDownloadPrd,
  canChangeStatus,
  canUseDevPrompt = false,
  promptMode = null,
  canViewContracts = true,
  isGuest = false,
  hideStatus = false,
  onChangeTab,
  onSelect,
  onDownloadPrd,
  onOpenAnnotations,
  onOpenContracts,
  onOpenStatusMenu,
  onCopySuccess,
  } = props;
  const [copiedCode, setCopiedCode] = useState(false);
  const cachedPromptState = devPromptStateCache.get(requirement.id);
  const [devStatus, setDevStatus] = useState<{
    enabled: boolean;
    canPrompt: boolean;
    siteReady: boolean;
    published: boolean;
    track: 'frontend' | 'backend' | 'fullstack';
    activeTokenCount: number;
  } | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ requirementId: string; value: string } | null>(null);
  const [devBusy, setDevBusy] = useState(false);
  const [devNote, setDevNoteState] = useState(cachedPromptState?.note ?? '');
  const [devFallbackPrompt, setDevFallbackPromptState] = useState(
    cachedPromptState?.fallbackPrompt ?? ''
  );

  const setDevNote = (val: string) => {
    devPromptStateCache.set(requirement.id, {
      note: val,
      fallbackPrompt: devPromptStateCache.get(requirement.id)?.fallbackPrompt ?? '',
    });
    setDevNoteState(val);
  };

  const setDevFallbackPrompt = (val: string) => {
    devPromptStateCache.set(requirement.id, {
      note: devPromptStateCache.get(requirement.id)?.note ?? '',
      fallbackPrompt: val,
    });
    setDevFallbackPromptState(val);
  };

  useEffect(() => {
    setIssuedToken(null);
    if (isGuest) return;
    let live = true;
    const saved = devPromptStateCache.get(requirement.id);
    setDevNoteState(saved?.note ?? '');
    setDevFallbackPromptState(saved?.fallbackPrompt ?? '');

    fetch(
      `/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-prompt?requirementId=${encodeURIComponent(requirement.id)}`,
      { credentials: 'include' }
    )
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (live && data && typeof data.enabled === 'boolean') {
          setDevStatus(data);
        }
      })
      .catch(() => {
        if (live) setDevStatus(null);
      });

    return () => {
      live = false;
    };
  }, [isGuest, requirement.id, requirement.projectId]);

  const handleCopyDevPrompt = async () => {
    if (devBusy || isGuest) return;
    setIssuedToken(null);
    setDevBusy(true);
    setDevNote('');
    setDevFallbackPrompt('');
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-prompt`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requirementId: requirement.id,
            track: devStatus?.track ?? 'fullstack',
          }),
        }
      );
      const body = (await res.json().catch(() => ({}))) as {
        prompt?: string;
        rawToken?: string;
        track?: 'frontend' | 'backend' | 'fullstack';
        activeTokenCount?: number;
        error?: string;
      };
      if (!res.ok || !body.prompt) {
        throw new Error(body.error || '生成开发提示词失败，请稍后重试');
      }

      if (body.rawToken) setIssuedToken({ requirementId: requirement.id, value: body.rawToken });
      const finalPrompt = String(body.prompt);
      const trackLabel = DEV_TRACK_LABELS[body.track || devStatus?.track || 'fullstack'] || '全栈';
      const doneMsg = `已复制${trackLabel}提示词，可粘贴给研发 Agent。请单独在客户端配置本次需求令牌。`;

      setDevStatus(prev =>
        prev
          ? {
              ...prev,
              track: body.track || prev.track,
              activeTokenCount: Math.max(1, body.activeTokenCount ?? 1),
            }
          : prev
      );

      const copiedOk = await copyText(finalPrompt);

      if (copiedOk) {
        setDevNote(doneMsg);
        onCopySuccess(`已复制 ${requirement.code} 开发提示词`);
      } else {
        setDevFallbackPrompt(finalPrompt);
        setDevNote('浏览器限制了自动写入剪贴板，请在下方文本框全选后手动复制。');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成开发提示词失败';
      setDevNote(msg);
    } finally {
      setDevBusy(false);
    }
  };

  const handleRevokeMyDevToken = async () => {
    if (devBusy || isGuest) return;
    if (
      !(await confirmMessage(
        '撤销你在本项目下已发出的全部个人开发提示词令牌？已拿到旧令牌的研发 Agent 将立即无法读取。'
      ))
    ) {
      return;
    }
    setIssuedToken(null);
    setDevBusy(true);
    setDevNote('');
    setDevFallbackPrompt('');
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-token/revoke`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requirementId: requirement.id,
            reason: '需求页撤销',
          }),
        }
      );
      const body = (await res.json().catch(() => ({}))) as {
        revoked?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || '撤销令牌失败，请稍后重试');
      }
      const count = Number(body.revoked ?? 0);
      setDevStatus(prev => (prev ? { ...prev, activeTokenCount: 0 } : prev));
      const msg = count > 0 ? `已撤销 ${count} 个个人开发令牌。` : '当前没有生效中的个人开发令牌。';
      setDevNote(msg);
      onCopySuccess(msg);
    } catch (err) {
      setDevNote(err instanceof Error ? err.message : '撤销令牌失败');
    } finally {
      setDevBusy(false);
    }
  };

  const endpointById = useMemo(() => {
    const map = new Map<string, ReviewEndpoint>();
    for (const ep of endpoints) map.set(ep.id, ep);
    return map;
  }, [endpoints]);

  const reqPages = useMemo(
    () => pages.filter(p => p.requirementId === requirement.id),
    [pages, requirement.id]
  );

  const reqFlows = useMemo(
    () => requirementFlows.filter(f => f.requirementId === requirement.id),
    [requirementFlows, requirement.id]
  );

  // Group pages by endpoint
  const pagesByEndpoint = useMemo(() => {
    const map = new Map<string, ReviewPage[]>();
    for (const pg of reqPages) {
      const key = pg.endpointId ?? '__none__';
      const arr = map.get(key) ?? [];
      arr.push(pg);
      map.set(key, arr);
    }
    const keys: string[] = [];
    for (const ep of endpoints) {
      if (map.has(ep.id)) keys.push(ep.id);
    }
    for (const k of map.keys()) {
      if (!keys.includes(k)) keys.push(k);
    }
    return keys.map(key => ({
      endpointId: key,
      endpointName:
        key === '__none__' ? '通用端' : endpointById.get(key)?.name ?? '未分组端',
      endpointCode:
        key === '__none__' ? 'COMMON' : endpointById.get(key)?.code ?? '',
      pages: map.get(key) ?? [],
    }));
  }, [reqPages, endpoints, endpointById]);

  const boundVersions = useMemo(
    () => versions.filter(v => v.requirementIds.includes(requirement.id)),
    [versions, requirement.id]
  );

  const reqMilestones = useMemo(() => {
    const pageIds = new Set(reqPages.map(p => p.id));
    return milestones
      .filter(m => m.entityId === requirement.id || pageIds.has(m.entityId))
      .sort((a, b) => {
        const ta = a.confirmedAt ? new Date(a.confirmedAt).getTime() : 0;
        const tb = b.confirmedAt ? new Date(b.confirmedAt).getTime() : 0;
        return tb - ta;
      });
  }, [milestones, requirement.id, reqPages]);

  const insights = useMemo(
    () => parsePrdInsights(requirement.previewMarkdown, requirement.summary),
    [requirement.previewMarkdown, requirement.summary]
  );

  const isQuickSpec = requirement.docMode === 'quick_spec';
  const hasHeavyPrdHeadings = useMemo(
    () =>
      insights.tocHeadings.length >= 5 ||
      insights.tocHeadings.some(h => /角色|权限|九态|异常边界|数据口径|非目标/i.test(h.text)),
    [insights.tocHeadings]
  );

  const pagesWithSpec = useMemo(
    () =>
      reqPages
        .map(pg => ({
          page: pg,
          parsed: parseSpecSections(pg.specMd ?? ''),
        }))
        .filter(item => item.parsed.copyItems.length > 0 || item.parsed.logicMd.length > 0),
    [reqPages]
  );

  const totalSpecCopyCount = useMemo(
    () => pagesWithSpec.reduce((sum, item) => sum + item.parsed.copyItems.length, 0),
    [pagesWithSpec]
  );

  const [copiedSpecKey, setCopiedSpecKey] = useState<string | null>(null);
  const handleCopySpecItem = async (copyText: string, key: string) => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopiedSpecKey(key);
      onCopySuccess(`已复制文案：${copyText}`);
      window.setTimeout(() => {
        setCopiedSpecKey(prev => (prev === key ? null : prev));
      }, 1600);
    } catch {
      onCopySuccess(`文案内容：${copyText}`);
    }
  };

  // Page status progress breakdown
  const { pageStatuses, normalizeStatusKey, getStatusDef } = useReviewStatusConfig();
  const pageStatusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pg of reqPages) {
      const key = normalizeStatusKey('page', pg.status);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [normalizeStatusKey, reqPages]);

  const pageStatusItems = useMemo(() => {
    const baseKeys = new Set(pageStatuses.map(st => st.key));
    const list = [...pageStatuses];
    for (const [k, cnt] of pageStatusCounts.entries()) {
      if (!baseKeys.has(k) && cnt > 0) {
        list.push(getStatusDef('page', k));
      }
    }
    return list;
  }, [getStatusDef, pageStatusCounts, pageStatuses]);

  const donePagesCount = pageStatusCounts.get('done') ?? 0;

  // Total sub-screens/views across all pages in this requirement
  const totalSubViewsCount = useMemo(() => {
    return reqPages.reduce((acc, pg) => acc + Math.max(1, pg.entries?.length ?? 1), 0);
  }, [reqPages]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(requirement.code);
      setCopiedCode(true);
      onCopySuccess(`已复制需求编号：${requirement.code}`);
      window.setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      onCopySuccess(`需求编号：${requirement.code}`);
    }
  };

  const openReqMenu = (e: MouseEvent) => {
    if (!canChangeStatus) return;
    e.preventDefault();
    e.stopPropagation();
    onOpenStatusMenu({
      x: e.clientX,
      y: e.clientY,
      kind: 'requirement',
      id: requirement.id,
      code: requirement.code,
      title: requirement.title,
      currentStatus: requirement.status,
    });
  };

  const openPageMenu = (e: MouseEvent, pg: ReviewPage) => {
    if (!canChangeStatus) return;
    e.preventDefault();
    e.stopPropagation();
    onOpenStatusMenu({
      x: e.clientX,
      y: e.clientY,
      kind: 'page',
      id: pg.id,
      code: pg.code,
      title: pg.title,
      currentStatus: pg.status ?? 'organizing',
    });
  };

  return {
    requirement,
    activeTab,
    endpoints,
    versions,
    pages,
    milestones,
    contracts,
    canViewPrd,
    canDownloadPrd,
    canChangeStatus,
    canUseDevPrompt,
    promptMode,
    canViewContracts,
    isGuest,
    hideStatus,
    onChangeTab,
    onSelect,
    onDownloadPrd,
    onOpenAnnotations,
    onOpenContracts,
    onOpenStatusMenu,
    onCopySuccess,
    copiedCode,
    setCopiedCode,
    cachedPromptState,
    devStatus,
    setDevStatus,
    devBusy,
    setDevBusy,
    devNote,
    setDevNoteState,
    devFallbackPrompt,
    issuedToken: issuedToken?.requirementId === requirement.id ? issuedToken.value : '',
    setDevFallbackPromptState,
    setDevNote,
    setDevFallbackPrompt,
    handleCopyDevPrompt,
    handleRevokeMyDevToken,
    endpointById,
    reqPages,
    reqFlows,
    pagesByEndpoint,
    boundVersions,
    reqMilestones,
    insights,
    isQuickSpec,
    hasHeavyPrdHeadings,
    pagesWithSpec,
    totalSpecCopyCount,
    copiedSpecKey,
    setCopiedSpecKey,
    handleCopySpecItem,
    pageStatuses,
    normalizeStatusKey,
    getStatusDef,
    pageStatusCounts,
    pageStatusItems,
    donePagesCount,
    totalSubViewsCount,
    handleCopyCode,
    openReqMenu,
    openPageMenu,
  };
}

export type RequirementOverviewModel = ReturnType<typeof useRequirementOverviewModel>;
