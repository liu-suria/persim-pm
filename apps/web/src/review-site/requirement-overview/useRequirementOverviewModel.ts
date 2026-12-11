import { devTrackLabel } from '../../lib/labels';
import type { RequirementFlowView } from '@persim/shared';
import { indexById } from '../../lib/collections';
import { reviewStatusMenuOpener } from '../status-menu-event';
import { copyText } from '../../lib/clipboard';
import { confirmMessage } from '../../components/ui/feedback';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { parseSpecSections } from '../../lib/page-spec-sections';
import { useReviewStatusConfig } from '../statusConfig';
import type { MainSelection, RequirementTab, ReviewContract, ReviewEndpoint, ReviewMilestone, ReviewPage, ReviewRequirement, ReviewVersion, StatusContextMenuState } from '../types';
import { parsePrdInsights } from './parsePrdInsights';
import { requestJson } from '../../lib/api/client';
import { byNewestConfirmation } from '../../lib/milestones';
import { useTabDrafts } from '../review-session';
import { useFlash } from '../../hooks/useFlash';
import { errorText } from '@persim/shared';

export interface RequirementOverviewViewProps {
  requirement: ReviewRequirement;
  activeTab: RequirementTab;
  endpoints: ReviewEndpoint[];
  versions?: ReviewVersion[];
  pages: ReviewPage[];
  requirementFlows?: RequirementFlowView[];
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
  const [copiedCode, flashCopiedCode, setCopiedCode] = useFlash(false);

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
  const promptDrafts = useTabDrafts(`${requirement.projectId}:dev-prompt:${requirement.id}`);
  const devNote = promptDrafts.read('note');
  const devFallbackPrompt = promptDrafts.read('fallback');
  const setDevNote = (value: string) => promptDrafts.write('note', value);
  const setDevFallbackPrompt = (value: string) => promptDrafts.write('fallback', value);

  useEffect(() => {
    setIssuedToken(null);
    if (isGuest) return;
    let live = true;
    requestJson<typeof devStatus>(
      `/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-prompt?requirementId=${encodeURIComponent(requirement.id)}`
    )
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
      const body = await requestJson<{
        prompt?: string;
        rawToken?: string;
        track?: 'frontend' | 'backend' | 'fullstack';
        activeTokenCount?: number;
      }>(`/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-prompt`, {
        method: 'POST',
        body: JSON.stringify({
          requirementId: requirement.id,
          track: devStatus?.track ?? 'fullstack',
        }),
      });
      if (!body?.prompt) throw new Error('生成开发提示词失败，请稍后重试');

      if (body.rawToken) setIssuedToken({ requirementId: requirement.id, value: body.rawToken });
      const basePrompt = String(body.prompt);
      const involvedEndpoints = pagesByEndpoint.filter(g => g.endpointId !== '__none__');
      const designMdTargets = involvedEndpoints.length > 0
        ? involvedEndpoints.map(g => ({ id: g.endpointId, name: g.endpointName }))
        : endpoints.map(ep => ({ id: ep.id, name: ep.name }));
      const hasDesignMdRef = /\/design\.md\b|get_endpoint_design_md/.test(basePrompt);
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const designMdRefBlock = !hasDesignMdRef && designMdTargets.length > 0
        ? designMdTargets
            .map(
              ep =>
                `- 端视觉规范 DESIGN.md（${ep.name}）：\`${origin}/api/projects/${encodeURIComponent(requirement.projectId)}/endpoints/${encodeURIComponent(ep.id)}/design.md\`（或调用 MCP \`get_endpoint_design_md\`）`
            )
            .join('\n')
        : '';
      const finalPrompt = designMdRefBlock ? `${basePrompt.trimEnd()}\n\n${designMdRefBlock}\n` : basePrompt;
      const trackLabel = devTrackLabel(body.track || devStatus?.track);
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
      const msg = errorText(err, '生成开发提示词失败');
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
      const body = await requestJson<{ revoked: number; activeTokenCount: number }>(
        `/api/projects/${encodeURIComponent(requirement.projectId)}/review-dev-token/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({
            requirementId: requirement.id,
            reason: '需求页撤销',
          }),
        }
      );
      const count = body.revoked;
      setDevStatus(prev => (prev ? { ...prev, activeTokenCount: body.activeTokenCount } : prev));
      const msg = count > 0 ? `已撤销 ${count} 个个人开发令牌。`
        : body.activeTokenCount ? `当前仍有 ${body.activeTokenCount} 个生效中的个人开发令牌。` : '当前没有生效中的个人开发令牌。';
      setDevNote(msg);
      onCopySuccess(msg);
    } catch (err) {
      setDevNote(errorText(err, '撤销令牌失败'));
    } finally {
      setDevBusy(false);
    }
  };

  const endpointById = useMemo(() => indexById(endpoints), [endpoints]);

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
      .sort(byNewestConfirmation);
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

  const [copiedSpecKey, flashCopiedSpecKey, setCopiedSpecKey] = useFlash<string | null>(null);
  const handleCopySpecItem = async (text: string, key: string) => {
    try {
      if (!(await copyText(text))) throw new Error('复制失败');
      flashCopiedSpecKey(key);
      onCopySuccess(`已复制文案：${text}`);
    } catch {
      onCopySuccess(`文案内容：${text}`);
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
      if (!(await copyText(requirement.code))) throw new Error('复制失败');
      flashCopiedCode(true);
      onCopySuccess(`已复制需求编号：${requirement.code}`);
    } catch {
      onCopySuccess(`需求编号：${requirement.code}`);
    }
  };

  const openStatus = reviewStatusMenuOpener(canChangeStatus, onOpenStatusMenu);

  const openReqMenu = (e: MouseEvent) => openStatus(e, 'requirement', requirement);
  const openPageMenu = (e: MouseEvent, pg: ReviewPage) => openStatus(e, 'page', pg);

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
    openStatus,
    onCopySuccess,
    copiedCode,
    setCopiedCode,
    devStatus,
    setDevStatus,
    devBusy,
    setDevBusy,
    devNote,
    devFallbackPrompt,
    issuedToken: issuedToken?.requirementId === requirement.id ? issuedToken.value : '',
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
