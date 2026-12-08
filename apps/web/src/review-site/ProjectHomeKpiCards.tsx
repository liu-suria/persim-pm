import { FileCode2, FileText, History, Tag } from 'lucide-react';
import type { MainSelection, ReviewVersion, ViewMode } from './types';

/** The four summary cards of the review-site home: versions, requirements, flows/pages, milestones/contracts. */
export function ProjectHomeKpiCards({ versionCount, defaultActiveVersion, activeVersion, requirementCount, pageCount, uniquePageCount, flowStats, requirementProgress, milestoneCount, contractCount, hideStatus, canViewContracts, onNavigateMode, onOpenContracts }: {
  versionCount: number;
  defaultActiveVersion: ReviewVersion | null;
  activeVersion: ReviewVersion | null;
  requirementCount: number;
  pageCount: number;
  uniquePageCount: number;
  flowStats: { uniqueFlows: number; nonFlowPages: number };
  requirementProgress: { done: number; active: number };
  milestoneCount: number;
  contractCount: number;
  hideStatus: boolean;
  canViewContracts: boolean;
  onNavigateMode: (mode: ViewMode, selection?: MainSelection) => void;
  onOpenContracts: () => void;
}) {
  return (
    <section
      aria-label="项目数据概览条"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      <button
        type="button"
        disabled={!activeVersion}
        onClick={() =>
          activeVersion
            ? onNavigateMode('version', {
                type: 'version',
                versionId: activeVersion.id,
              })
            : onNavigateMode('version')
        }
        className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <div className="flex items-center justify-between gap-2">
          <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">
            {versionCount} 个版本
          </b>
          <Tag className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
        </div>
        <small className="text-[12px] text-[#78716c]">
          上线版本 · {defaultActiveVersion ? `当前 ${defaultActiveVersion.code}` : '暂未配置'}
        </small>
      </button>

      <button
        type="button"
        disabled={!requirementCount}
        onClick={() => onNavigateMode('requirements')}
        className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <div className="flex items-center justify-between gap-2">
          <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">
            {requirementCount} 项需求
          </b>
          <FileText className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
        </div>
        <small className="text-[12px] text-[#78716c]">
          {hideStatus ? '需求总数' : `需求总数 · 已完成 ${requirementProgress.done} / 进行中 ${requirementProgress.active}`}
        </small>
      </button>

      <button
        type="button"
        disabled={!pageCount}
        onClick={() => onNavigateMode('pages')}
        className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <div className="flex items-center justify-between gap-2">
          <b className="truncate text-[15px] font-semibold tabular-nums text-[#1c1917]">
            {flowStats.uniqueFlows > 0
              ? `${flowStats.uniqueFlows} 条主流程${flowStats.nonFlowPages > 0 ? ` · ${flowStats.nonFlowPages} 页` : ''}`
              : `${uniquePageCount} 个原型页面`}
          </b>
          <FileCode2 className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
        </div>
        <small className="text-[12px] text-[#78716c]">
          {flowStats.uniqueFlows > 0
            ? `共 ${uniquePageCount} 个独立单屏 · ${pageCount} 个迭代版本`
            : `当前页面 · 共 ${pageCount} 个需求页面迭代版本`}
        </small>
      </button>

      {canViewContracts ? (
        <button
          type="button"
          onClick={onOpenContracts}
          className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)] transition hover:border-[#d6d3cd] hover:bg-[#faf9f6]"
        >
          <div className="flex items-center justify-between gap-2">
            <b className="truncate text-[15px] font-semibold tabular-nums text-[#1c1917]">
              {milestoneCount} 条定稿 · {contractCount} 份接口
            </b>
            <History className="h-4 w-4 shrink-0 text-[#a8a29e] transition group-hover:text-[#57534e]" />
          </div>
          <small className="text-[12px] text-[#78716c]">
            定稿与契约 · 点击查阅 OpenAPI 接口文档
          </small>
        </button>
      ) : (
        // v2.13: members without API-doc access only see what they can open.
        <div className="flex flex-col gap-1 rounded-xl border border-[#e7e5e0] bg-white px-4 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <b className="text-[15px] font-semibold tabular-nums text-[#1c1917]">{milestoneCount} 条定稿记录</b>
            <History className="h-4 w-4 shrink-0 text-[#a8a29e]" />
          </div>
          <small className="text-[12px] text-[#78716c]">已确认的需求与页面定稿</small>
        </div>
      )}
    </section>
  );
}
