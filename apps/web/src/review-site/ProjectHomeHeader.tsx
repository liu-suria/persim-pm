import { BookOpen, FileCode2, FileText, GitBranch, MessageSquareCode } from 'lucide-react';
import { brandBadgeStyle } from '../lib/brand';
import type { MainSelection, ReviewVersion, ViewMode } from './types';

/** Project title row of the review-site home, with the browse, API-doc and dev-collab shortcuts. */
export function ProjectHomeHeader({ project, activeVersion, hasReviewContent, browseMode, canViewContracts, canViewDevIssues, onNavigateMode, onOpenContracts, onOpenDevCollab }: {
  project: { name: string; description?: string | null; brandColor: string; brandLogoUrl?: string | null };
  activeVersion: ReviewVersion | null;
  hasReviewContent: boolean;
  browseMode: 'version' | 'requirements' | 'pages';
  canViewContracts: boolean;
  canViewDevIssues: boolean;
  onNavigateMode: (mode: ViewMode, selection?: MainSelection) => void;
  onOpenContracts: () => void;
  onOpenDevCollab: () => void;
}) {
  const monogram = ([...(project.name.trim() || 'P')][0] ?? 'P').toUpperCase();
  const browseLabel = { version: '按版本浏览', requirements: '按需求浏览', pages: '按页面浏览' }[browseMode];
  const BrowseIcon = { version: GitBranch, requirements: FileText, pages: FileCode2 }[browseMode];
  return (
    <section className="flex flex-col justify-between gap-3 rounded-xl border border-[#e7e5e0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(28,25,23,0.03)] sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-center gap-3">
        {project.brandLogoUrl ? (
          <img
            src={project.brandLogoUrl}
            alt={project.name}
            className="h-10 w-10 shrink-0 rounded-lg border border-[#e7e5e0] bg-white object-cover"
          />
        ) : (
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-base font-bold"
            style={brandBadgeStyle(project.brandColor)}
          >
            {monogram}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-base font-bold text-[#1c1917] sm:text-lg">
              {project.name}
            </h1>
            <span className="inline-flex items-center rounded-full border border-[#e7e5e0] bg-[#f5f4f0] px-2.5 py-0.5 text-[11px] font-medium text-[#57534e]">
              评审站
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-[#78716c]">
            {project.description?.trim() ||
              '按版本、需求与原型页面多维查阅定稿规格，支持研发状态流转、原型评论与接口契约联调。'}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {hasReviewContent && (
          <button
            type="button"
            onClick={() =>
              activeVersion
                ? onNavigateMode('version', {
                    type: 'version',
                    versionId: activeVersion.id,
                  })
                : onNavigateMode(browseMode)
            }
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#1c1917] bg-[#1c1917] px-3 text-xs font-medium text-white transition hover:bg-[#292524]"
          >
            <BrowseIcon className="h-3.5 w-3.5" />
            <span>{browseLabel}</span>
          </button>
        )}
        {canViewContracts && (
          <button
            type="button"
            onClick={onOpenContracts}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#78716c]" />
            <span>接口文档</span>
          </button>
        )}
        {canViewDevIssues && (
          <button
            type="button"
            onClick={onOpenDevCollab}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-3 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]"
          >
            <MessageSquareCode className="h-3.5 w-3.5 text-[#78716c]" />
            <span>研发协同</span>
          </button>
        )}
      </div>
    </section>
  );
}
