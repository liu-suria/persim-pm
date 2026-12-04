import type { RequirementFlowView } from '@persim/shared';
import { GitBranch } from 'lucide-react';
import { ReviewStatusBadge } from './badges';
import { prefetchPageRender } from './app/pageRenderPrefetch';
import { reviewRenderHref } from '../lib/review-links';
import type { MainSelection, ReviewPage, ViewMode } from './types';

interface HomeRequirementDeliverablesProps {
  projectId?: string;
  flows: RequirementFlowView[];
  pages: ReviewPage[];
  hideStatus?: boolean;
  onNavigateMode: (mode: ViewMode, nextSelection?: MainSelection) => void;
}

export function HomeRequirementDeliverables({
  projectId,
  flows,
  pages,
  hideStatus = false,
  onNavigateMode,
}: HomeRequirementDeliverablesProps) {
  const warmPage = (pageId?: string, entryFile?: string, isMobile = true) => {
    if (!projectId || !pageId) return;
    const pg = pages.find(x => x.id === pageId);
    const rev = pg ? `r2-${pg.confirmedVersion ?? 0}-${pg.updatedAt ?? ''}` : undefined;
    prefetchPageRender(
      reviewRenderHref(projectId, pageId, {
        entryFile: entryFile || pg?.entryFile,
        mobileViewport: isMobile,
        rev: rev && rev !== 'r2-0-' ? rev : undefined,
      })
    );
  };
  const flowCoveredPageIds = new Set<string>();
  for (const fl of flows) {
    for (const n of fl.nodes) {
      if (n.pageId) flowCoveredPageIds.add(n.pageId);
      for (const b of n.branches) if (b.pageId) flowCoveredPageIds.add(b.pageId);
    }
  }
  const standalonePages =
    flows.length > 0 ? pages.filter(p => !flowCoveredPageIds.has(p.id)) : pages;

  return (
    <div className="flex flex-wrap items-start gap-1.5 min-w-0">
      {flows.map(fl => {
        const firstPageNode = fl.nodes.find(n => Boolean(n.pageId));
        const firstPageId = firstPageNode?.pageId ?? undefined;
        const totalScreens = fl.nodes.reduce((acc, n) => acc + (n.pageId ? 1 : 0) + n.branches.filter(b => Boolean(b.pageId)).length, 0);
        return (
          <button
            key={fl.id}
            type="button"
            disabled={!firstPageId}
            onMouseEnter={() => warmPage(firstPageId, firstPageNode?.page?.entryFile, true)}
            onClick={() => {
              if (firstPageId) {
                onNavigateMode('requirements', {
                  type: 'page',
                  id: firstPageId,
                  flowId: fl.id,
                });
              }
            }}
            title={fl.description || fl.title}
            className="inline-flex max-w-full items-center gap-1.5 rounded-[4px] border border-[#c7d6e6] bg-[#f2f7fc] px-2 py-1 text-left text-[11px] leading-[1.3] text-[#1e3a5f] transition hover:border-[#60a5fa] hover:bg-[#e6f1fc] cursor-pointer"
          >
            <GitBranch className="h-3 w-3 shrink-0 text-[#3b82f6]" />
            <b className="truncate font-semibold">
              {fl.projectFlowCode ? `${fl.projectFlowCode} · ` : ''}
              {fl.title}
            </b>
            <span className="shrink-0 rounded bg-white/80 px-1 py-0.5 font-mono text-[10px] text-[#4b6480]">
              {totalScreens}屏
            </span>
            {!hideStatus && (
              <ReviewStatusBadge
                status={fl.reviewStatus || 'ready'}
                kind="page"
                compact
              />
            )}
          </button>
        );
      })}
      {standalonePages.map(p => (
        <button
          key={p.id}
          type="button"
          onMouseEnter={() => warmPage(p.id, p.entryFile, false)}
          onClick={() =>
            onNavigateMode('requirements', {
              type: 'page',
              id: p.id,
            })
          }
          className="inline-flex max-w-full items-center gap-1.5 rounded-[4px] border border-[#dfe6ea] bg-[#f8fafb] px-2 py-1 text-left text-[11px] leading-[1.3] text-[#5c6a73] transition hover:border-[#f0b46f] hover:bg-[#fffdf9] hover:text-[#202d3d] cursor-pointer"
        >
          <b className="truncate font-semibold">
            {p.code} · {p.title}
          </b>
          {!hideStatus && (
            <ReviewStatusBadge
              status={p.status}
              kind="page"
              compact
            />
          )}
        </button>
      ))}
      {flows.length === 0 && standalonePages.length === 0 && (
        <span className="py-1 text-[11px] text-[#94a3b8]">
          暂无关联原型页面
        </span>
      )}
    </div>
  );
}
