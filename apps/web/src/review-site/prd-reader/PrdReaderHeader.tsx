import {
  ArrowLeft,
  Check,
  Copy,
  Crosshair,
  Download,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { PriorityBadge, ReviewStatusBadge } from '../badges';
import { FONT_SIZE_PRESETS, type FontSizePreset } from '../prd-reader-helpers';
import type { ReviewRequirement } from '../types';

interface PrdReaderHeaderProps {
  requirement: ReviewRequirement;
  hideStatus: boolean;
  hasChapters: boolean;
  tocCollapsed: boolean;
  canDownloadPrd: boolean;
  hasMarkdown: boolean;
  hasDownloadHandler: boolean;
  copied: boolean;
  fontSize: FontSizePreset;
  readOnly: boolean;
  pinMode: boolean;
  annotationsOpen: boolean;
  annotationCount: number;
  openAnnotationCount: number;
  onClose: () => void;
  onToggleToc: () => void;
  onDownload: () => void;
  onCopyMarkdown: () => void;
  onSelectFontSize: (size: FontSizePreset) => void;
  onTogglePinMode: () => void;
  onToggleAnnotations: () => void;
}

export function PrdReaderHeader({
  requirement,
  hideStatus,
  hasChapters,
  tocCollapsed,
  canDownloadPrd,
  hasMarkdown,
  hasDownloadHandler,
  copied,
  fontSize,
  readOnly,
  pinMode,
  annotationsOpen,
  annotationCount,
  openAnnotationCount,
  onClose,
  onToggleToc,
  onDownload,
  onCopyMarkdown,
  onSelectFontSize,
  onTogglePinMode,
  onToggleAnnotations,
}: PrdReaderHeaderProps) {
  return (
    <header className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b border-[#e6dfd7] bg-white/95 px-4 py-2.5 shadow-[0_1px_4px_rgba(68,45,20,0.03)] backdrop-blur-sm max-sm:flex-wrap max-sm:gap-y-1 sm:px-5">
      {/* Left: Back + Requirement Identity + Status/Priority */}
      <div className="flex min-w-0 items-center gap-2.5 max-sm:w-full">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-secondary transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink"
          title="返回需求总览"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">返回</span>
        </button>

        <div className="hidden h-4 w-px shrink-0 bg-[#e6dfd7] sm:block" />

        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-md border border-[#e6dfd7] bg-canvas px-2 py-0.5 font-mono text-[11.5px] font-semibold text-ink-secondary">
            {requirement.code}
          </span>
          <h1 className="truncate text-[14.5px] font-semibold text-ink sm:text-[15px]">
            {requirement.title}
          </h1>
          <div className="hidden items-center gap-1.5 md:flex">
            {!hideStatus && <ReviewStatusBadge status={requirement.status} kind="requirement" compact />}
            <PriorityBadge priority={requirement.priority} compact />
          </div>
        </div>
      </div>

      {/* Right: Action Buttons */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {hasChapters && (
          <button
            type="button"
            onClick={onToggleToc}
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-secondary transition hover:bg-canvas hover:text-ink lg:inline-flex"
            title={tocCollapsed ? '展开章节目录' : '收起章节目录'}
          >
            {tocCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
            <span>目录</span>
          </button>
        )}

        {canDownloadPrd && (
          <button
            type="button"
            onClick={onDownload}
            disabled={!hasMarkdown && !hasDownloadHandler}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-body transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            title="下载 Markdown 文档"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">下载 PRD</span>
          </button>
        )}

        {/* v2.14.0: copying the full text is taking the PRD out — same permission as download. */}
        {canDownloadPrd && (
          <button
            type="button"
            onClick={onCopyMarkdown}
            disabled={!hasMarkdown}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e6dfd7] bg-white px-2.5 text-xs font-medium text-ink-body transition hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            title="复制 PRD Markdown 全文"
          >
            {copied ? (
              <>
                <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                <span className="text-emerald-700">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">复制全文</span>
              </>
            )}
          </button>
        )}

        {/* Font Size Switcher */}
        <div
          className="hidden h-8 items-center rounded-lg border border-[#e6dfd7] bg-[#fbf9f5] p-0.5 md:inline-flex"
          title="调整正文字号"
        >
          {FONT_SIZE_PRESETS.map((preset) => {
            const active = fontSize === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectFontSize(preset.id)}
                className={[
                  'inline-flex h-6 min-w-7 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold transition',
                  active
                    ? 'bg-white text-ink shadow-2xs ring-1 ring-[#e6dfd7]'
                    : 'text-ink-muted hover:text-ink',
                ].join(' ')}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={onTogglePinMode}
            disabled={!hasMarkdown}
            className={[
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
              pinMode
                ? 'border-amber-500 bg-amber-500 text-white shadow-xs'
                : 'border-[#e6dfd7] bg-white text-ink-body hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink',
            ].join(' ')}
            title={pinMode ? '点击退出打点模式 (Esc)' : '开启打点评论模式，点击文档任意段落打点'}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>{pinMode ? '退出打点' : '打点评论'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleAnnotations}
          className={[
            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition',
            annotationsOpen
              ? 'border-transparent text-white shadow-xs'
              : 'border-[#e6dfd7] bg-white text-ink-body hover:border-[#d4c8ba] hover:bg-canvas hover:text-ink',
          ].join(' ')}
          style={annotationsOpen ? { backgroundColor: 'var(--review-solid, #ab4429)' } : undefined}
          aria-expanded={annotationsOpen}
          aria-controls="prd-comment-panel"
          title="查看或发表 PRD 评论"
        >
          <MapPin className="h-3.5 w-3.5" />
          <span>评论 ({annotationCount})</span>
          {!annotationsOpen && openAnnotationCount > 0 && (
            <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">
              {openAnnotationCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onClose}
          className="hidden h-8 w-8 items-center justify-center rounded-lg border border-[#e6dfd7] bg-white text-ink-muted transition hover:bg-canvas hover:text-ink sm:inline-flex"
          title="关闭阅读器"
          aria-label="关闭阅读器"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
