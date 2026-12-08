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
            className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 text-left text-[11.5px] leading-[1.35] text-ink-body transition hover:border-line-strong hover:bg-wash hover:text-ink disabled:cursor-default disabled:opacity-60"
          >
            <GitBranch className="h-3 w-3 shrink-0 text-ink-muted" />
            <span className="truncate font-medium text-stone-800">
              {fl.projectFlowCode ? `${fl.projectFlowCode} · ` : ''}
              {fl.title}
            </span>
            <span className="shrink-0 rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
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
          className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 text-left text-[11.5px] leading-[1.35] text-ink-body transition hover:border-line-strong hover:bg-wash hover:text-ink"
        >
          <span className="shrink-0 font-mono text-[11px] font-medium text-ink-muted">
            {p.code}
          </span>
          <span className="truncate font-medium text-stone-800">
            {p.title}
          </span>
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
        <span className="py-1 text-[11.5px] text-stone-400">
          暂无关联原型页面
        </span>
      )}
    </div>
  );
}
