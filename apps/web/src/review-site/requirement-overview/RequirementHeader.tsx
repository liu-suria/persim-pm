import { useRef, useState } from 'react';

import { useSlidingIndicator } from '../../components/ui/motion';

import { ArrowRight, Check, ExternalLink, Copy, Download, FileCode2, FileText, GitBranch, KeyRound, Link2, MessageSquareText, Sparkles, Terminal } from 'lucide-react';

import { PriorityBadge, ReviewStatusBadge } from '../badges';

import type { RequirementTab } from '../types';
import type { RequirementOverviewModel } from './useRequirementOverviewModel';
import { formatTimestamp } from '../../lib/format';
import { copyText } from '../../lib/clipboard';

export function RequirementHeader({ m }: { m: RequirementOverviewModel }) {
  const tabsRef = useRef<HTMLElement>(null);
  const {
    requirement,
    activeTab,
    contracts,
    canViewPrd,
    canDownloadPrd,
    canChangeStatus,
    canUseDevPrompt,
    promptMode,
    isGuest,
    hideStatus,
    onChangeTab,
    onSelect,
    onDownloadPrd,
    onOpenAnnotations,
    copiedCode,
    devStatus,
    devBusy,
    devNote,
    devFallbackPrompt,
    issuedToken,
    handleCopyDevPrompt,
    handleRevokeMyDevToken,
    reqPages,
    pagesByEndpoint,
    boundVersions,
    isQuickSpec,
    totalSubViewsCount,
    handleCopyCode,
    onCopySuccess,
    openReqMenu,
  } = m;
  const tabIndicator = useSlidingIndicator(tabsRef, activeTab);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleCopyReqLink = async () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('page');
      url.searchParams.delete('entry');
      url.searchParams.set('view', 'requirements');
      url.searchParams.set('req', requirement.code || requirement.id);
      if (!(await copyText(url.toString()))) throw new Error('复制失败');
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
      onCopySuccess?.(`已复制需求直达链接：${requirement.code} ${requirement.title}`);
    } catch {
      onCopySuccess?.('复制链接失败，请手动复制地址栏链接');
    }
  };
  return (
    <>
      <header
        onContextMenu={openReqMenu}
        className="border border-[#dfe5ea] bg-white px-6 pt-5 pb-0 shadow-[0_2px_10px_rgba(31,43,52,0.03)]"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            {/* Row 1: Meta Badges */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                title="点击复制需求编号"
                className="inline-flex items-center gap-1.5 rounded bg-[#fff4e8] px-2.5 py-0.5 font-mono text-xs font-extrabold tracking-wide text-[#b95400] ring-1 ring-inset ring-[#f3cfa8] transition hover:bg-[#ffead3]"
              >
                <span>{requirement.code}</span>
                {copiedCode ? (
                  <Check className="ui-check h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3 opacity-70" />
                )}
              </button>

              {!hideStatus && (
                <ReviewStatusBadge
                  status={requirement.status}
                  kind="requirement"
                  interactive={canChangeStatus}
                  onClick={openReqMenu}
                />
              )}

              {!isGuest && <PriorityBadge priority={requirement.priority} />}

              {isQuickSpec && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-gradient-to-r from-review-50 to-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                  <Sparkles className="h-3 w-3 text-review-600" />
                  <span>轻量变更单 · 页面旁注交付</span>
                </span>
              )}

              {!isGuest &&
                boundVersions.map(v => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelect({ type: 'version', versionId: v.id })}
                    className="inline-flex items-center gap-1 rounded bg-[#eef2f6] px-2 py-0.5 font-mono text-[11px] font-bold text-[#334155] transition hover:bg-[#e2e8f0]"
                    title={`所属上线版本：${v.code} · ${v.title}`}
                  >
                    <GitBranch className="h-3 w-3 text-review-700" />
                    {v.code}
                  </button>
                ))}

              {!isGuest && requirement.confirmedVersion > 0 && (
                <span className="rounded bg-[#26313b] px-2 py-0.5 font-mono text-[11px] font-bold text-[#ffda45]">
                  v{requirement.confirmedVersion}
                </span>
              )}
            </div>

            {/* Row 2: Requirement Title */}
            <h1 className="mt-2 text-xl font-bold leading-snug tracking-tight text-[#1e293b] sm:text-2xl">
              {requirement.title}
            </h1>

            {/* Row 3: Inline Metrics Strip (1.9 .req-metrics style) */}
            <div className="mt-2.5 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-[#64748b]">
              <span className="inline-flex items-center gap-1.5">
                <b className="font-bold text-[#1e293b]">{reqPages.length}</b>
                <span>个页面包（共 {totalSubViewsCount} 个子视图/子屏）</span>
              </span>
              <span className="text-[#cbd5e1]">·</span>
              <span className="inline-flex items-center gap-1.5">
                <b className="font-bold text-[#1e293b]">{pagesByEndpoint.length}</b>
                <span>
                  个产品端（{pagesByEndpoint.map(g => g.endpointName).join(' / ') || '未分组'}）
                </span>
              </span>
              {!isGuest && (
                <>
                  <span className="text-[#cbd5e1]">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span>产品版本：</span>
                    <b className="font-mono font-bold text-[#1e293b]">
                      {boundVersions.map(v => v.code).join(' / ') || '未排期'}
                    </b>
                  </span>
                  <span className="text-[#cbd5e1]">·</span>
                  <span>
                    最近更新：{formatTimestamp(requirement.updatedAt || requirement.confirmedAt)}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: Document & Review Action Box (1.9 .req-docs + DevPromptButton style) */}
          <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
            <div className="flex flex-wrap items-center gap-2">
              {reqPages[0] && (
                <button
                  type="button"
                  onClick={() => onSelect({ type: 'page', id: reqPages[0].id })}
                  className="inline-flex items-center gap-1.5 border border-[var(--review-brand)] bg-review-50 px-3.5 py-2 text-xs font-bold text-review-700 transition hover:bg-review-100"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>直接浏览原型 ({reqPages.length})</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}

              {!isGuest && canViewPrd && (
                <div className="inline-flex items-stretch border border-[#e1cbb7] bg-white">
                  <button
                    type="button"
                    onClick={() => onChangeTab(activeTab === 'prd' ? 'overview' : 'prd')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#a64b00] transition hover:bg-[#fff8f0]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>
                      {activeTab === 'prd'
                        ? '返回需求概览'
                        : isQuickSpec
                          ? '查看变更单原文'
                          : '阅读 PRD 全文'}
                    </span>
                  </button>
                  {canDownloadPrd && (!isQuickSpec || Boolean(requirement.previewMarkdown?.trim())) && (
                    <button
                      type="button"
                      onClick={() => onDownloadPrd(requirement)}
                      title={isQuickSpec ? '下载变更单 Markdown 原件' : '下载 PRD Markdown 原件'}
                      className="inline-flex items-center gap-1 border-l border-[#e1cbb7] px-2.5 py-2 text-xs font-medium text-[#75818d] transition hover:bg-[#fff8f0] hover:text-[#a64b00]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>下载</span>
                    </button>
                  )}
                </div>
              )}

              {!isGuest && (
                <button
                  type="button"
                  onClick={() => void handleCopyReqLink()}
                  title="复制本需求直达链接（他人点开自动定位并展开本需求）"
                  className="inline-flex items-center gap-1.5 border border-[#cbd3da] bg-white px-3 py-2 text-xs font-semibold text-[#283743] transition hover:border-[var(--review-brand)] hover:text-[#b95400]"
                >
                  {copiedLink ? (
                    <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedLink ? '已复制链接' : '分享链接'}</span>
                </button>
              )}

              {!isGuest && (
                <button
                  type="button"
                  onClick={onOpenAnnotations}
                  className="inline-flex items-center gap-1.5 border border-[#cbd3da] bg-white px-3 py-2 text-xs font-semibold text-[#283743] transition hover:border-[var(--review-brand)] hover:text-[#b95400]"
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  <span>评论</span>
                </button>
              )}
            </div>

            {/* 1.9-style DevPromptButton: 复制开发/测试提示词 + 撤销我的令牌 */}
            {!isGuest && canUseDevPrompt && (!devStatus || (devStatus.enabled && devStatus.canPrompt)) && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-left lg:justify-end lg:text-right">
                {(() => {
                  const unpublishedReason =
                    devStatus && !devStatus.published && requirement.confirmedVersion <= 0
                      ? '该需求尚未定稿发布'
                      : '';
                  const isQaMode = promptMode === 'qa';
                  const track = devStatus?.track ?? 'fullstack';
                  const trackHint = isQaMode
                    ? '测试轨道：按 QA 身份生成测试用例与边界核验提示词'
                    : track === 'backend'
                      ? '后端轨道：已注入 OpenAPI 契约发布指引'
                      : track === 'frontend'
                        ? `前端轨道：已注入契约消费指引${contracts.length ? `（已托管 ${contracts.length} 份契约）` : ''}`
                        : `全栈轨道：已注入契约发布与消费指引${contracts.length ? `（已托管 ${contracts.length} 份契约）` : ''}`;

                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopyDevPrompt()}
                        disabled={devBusy || Boolean(unpublishedReason)}
                        title={unpublishedReason || trackHint}
                        className="inline-flex items-center gap-1.5 border border-[#e1cbb7] bg-white px-3.5 py-1.5 text-xs font-bold text-[#a64b00] transition hover:border-[var(--review-brand)] hover:bg-[#fff8f0] disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        <Terminal className="h-3.5 w-3.5 text-review-700" />
                        <span>
                          {devBusy
                            ? '生成中…'
                            : isQaMode
                              ? '复制测试提示词'
                              : '复制开发提示词'}
                        </span>
                      </button>

                      {!unpublishedReason && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeMyDevToken()}
                          disabled={devBusy}
                          title="撤销你在本项目下已生成的全部个人开发令牌"
                          className="inline-flex items-center gap-1 border-0 bg-transparent px-1 py-1 text-xs text-[#788792] underline transition hover:text-rose-700 disabled:opacity-50"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>
                            撤销我的令牌
                            {devStatus && devStatus.activeTokenCount > 0
                              ? ` (${devStatus.activeTokenCount})`
                              : ''}
                          </span>
                        </button>
                      )}

                      {unpublishedReason && (
                        <small className="basis-full text-[11.5px] leading-relaxed text-[#617181]">
                          {unpublishedReason}
                        </small>
                      )}
                      {!unpublishedReason && !devNote && (
                        <small className="basis-full text-[11.5px] leading-relaxed text-[#617181]">
                          {trackHint}
                        </small>
                      )}
                      {devNote && (
                        <small
                          role="status"
                          className="basis-full text-[11.5px] font-medium leading-relaxed text-[#a64b00]"
                        >
                          {devNote}
                        </small>
                      )}
                      {issuedToken && (
                        <label className="basis-full text-xs text-stone-600">
                          本次需求令牌 · 请保存到客户端凭据设置
                          <input readOnly type="password" value={issuedToken} onFocus={e => e.currentTarget.select()}
                            className="ml-2 rounded border px-2 py-1 font-mono" />
                        </label>
                      )}
                      {devFallbackPrompt && (
                        <textarea
                          readOnly
                          value={devFallbackPrompt}
                          onFocus={e => e.currentTarget.select()}
                          rows={5}
                          aria-label="开发提示词"
                          className="mt-1 w-full max-w-[360px] basis-full border border-[#e0e5e9] bg-[#fafbfc] p-2 font-mono text-xs leading-relaxed text-[#283743]"
                        />
                      )}
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </div>

        {/* Navigation Tabs (1.9 .req-tabs style) */}
        {!isGuest && (
          <nav
            ref={tabsRef}
            className="relative mt-4 flex items-center gap-6 overflow-x-auto border-t border-[#edf1f5]"
            aria-label="需求内容视图"
          >
            <span aria-hidden className="ui-tab-indicator bg-[var(--review-brand)]" style={{ ...tabIndicator, height: 3 }} />
            {(
              [
                { id: 'overview', label: '需求概览（业务与页面）' },
                { id: 'pages', label: '关联页面矩阵', count: reqPages.length },
                ...(canViewPrd
                  ? [
                      {
                        id: 'prd',
                        label: isQuickSpec ? '变更单原文' : 'PRD 业务规格全文',
                      } as const,
                    ]
                  : []),
              ] as Array<{ id: RequirementTab; label: string; count?: number }>
            ).map(tab => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-tab-key={tab.id}
                  onClick={() => onChangeTab(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative shrink-0 py-3 text-[13.5px] transition ${
                    active
                      ? 'font-bold text-[#b95400]'
                      : 'font-medium text-[#617181] hover:text-[#283743]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {/* v2.13.4: this one opens the full PRD reader in a new tab — say so. */}
                  {tab.id === 'prd' && <ExternalLink className="ml-1 inline h-3 w-3 align-[-1px] opacity-60" aria-label="在新标签页打开" />}
                  {typeof tab.count === 'number' && (
                    <small className="ml-1.5 rounded bg-[#f1f5f9] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#475569]">
                      {tab.count}
                    </small>
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </header>
    </>
  );
}
