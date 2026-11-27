import { getPrdScoreMeta } from '../../lib/prd-score';
import { Collapse } from '../../components/ui/motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PrdDecisionSummary } from '../../components/PrdDecisionSummary';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  GitCompare,
  History,
  Pencil,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { toast } from '../../components/ui/feedback';
import { MarkdownRenderer } from '../../review-site/MarkdownRenderer';
import { DiffCompareModal, type DiffVersionOption } from '../../components/DiffCompareModal';
import { QaChecklistPanel } from '../../components/QaChecklistPanel';
import type { RequirementsWorkspace } from './useRequirementsWorkspace';
import { Button } from '../../components/ui/Button';

/**
 * v2.7.20 PRD Tab:
 * - Preview & version history first (full-width rendered Markdown by default).
 * - Switch directly between current working draft and immutable confirmed milestones (v1, v2...).
 * - CPO completeness check collapsed into a compact pill (expandable on demand).
 * - Manual Markdown editing tucked behind an on-demand「手动微调」toggle.
 */
export function PrdTab({ ws }: { ws: RequirementsWorkspace }) {
  const {
    project,
    prdDraft,
    prdContent,
    prdNote,
    prdMilestones,
    prdEditorMode,
    setPrdEditorMode,
    savingPrd,
    confirmingPrd,
    setDiffModalKind,
    prdLintFeedback,
    setPrdLintFeedback,
    isMobile,
    selectedReq,
    prdGrade,
    editText,
    handleSavePrdDraft,
    handleRestorePrdPrevious,
    handleConfirmPrdMilestone,
    canComparePrd,
    isPrdDirty,
  } = ws;

  const [viewingMilestoneId, setViewingMilestoneId] = useState<string | null>(null);
  const [cpoOpen, setCpoOpen] = useState(false);
  const [docToolsOpen, setDocToolsOpen] = useState(false);
  const cpoToggleRef = useRef<HTMLButtonElement>(null);
  const docToolsRef = useRef<HTMLDivElement>(null);
  const [humanizing, setHumanizing] = useState(false);
  const currentReqIdRef = useRef<string | null>(selectedReq?.id ?? null);
  currentReqIdRef.current = selectedReq?.id ?? null;
  const [humanizeElapsed, setHumanizeElapsed] = useState(0);
  const [humanizeError, setHumanizeError] = useState<string | null>(null);
  const [prdBeforeHumanize, setPrdBeforeHumanize] = useState<string | null>(null);
  const [humanizedModel, setHumanizedModel] = useState<string | null>(null);

  useEffect(() => {
    if (!docToolsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (docToolsRef.current && !docToolsRef.current.contains(e.target as Node)) {
        setDocToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [docToolsOpen]);

  // Reset version selection, edit mode, and humanize state when switching requirements
  useEffect(() => {
    setViewingMilestoneId(null);
    setCpoOpen(false);
    setPrdEditorMode('preview');
    setHumanizing(false);
    setHumanizeElapsed(0);
    setHumanizeError(null);
    setPrdBeforeHumanize(null);
    setHumanizedModel(null);
  }, [selectedReq?.id, setPrdEditorMode]);

  useEffect(() => {
    if (!humanizing) {
      setHumanizeElapsed(0);
      return;
    }
    setHumanizeElapsed(0);
    const timer = window.setInterval(() => {
      setHumanizeElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [humanizing]);

  const sortedMilestones = useMemo(
    () =>
      [...prdMilestones].sort((a, b) => {
        if (b.version !== a.version) return b.version - a.version;
        const ta = a.confirmedAt ? new Date(a.confirmedAt).getTime() : 0;
        const tb = b.confirmedAt ? new Date(b.confirmedAt).getTime() : 0;
        return tb - ta;
      }),
    [prdMilestones]
  );

  if (!selectedReq) return null;

  const activeMilestone = viewingMilestoneId
    ? sortedMilestones.find((m) => m.id === viewingMilestoneId) ?? null
    : null;
  const isEditingDraft = !activeMilestone && prdEditorMode !== 'preview';
  const renderedContent = activeMilestone ? (activeMilestone.content ?? '') : prdContent;

  const cpoToneCls =
    getPrdScoreMeta(prdGrade.score).badge;

  const handleHumanizePrd = async () => {
    if (!prdContent.trim() || humanizing) return;
    const reqIdAtStart = selectedReq.id;
    setHumanizing(true);
    setHumanizeError(null);
    try {
      const res = await api.humanizeRequirementPrd(project.id, reqIdAtStart, {
        content: prdContent,
        tone: 'concise',
      });
      // The editor now belongs to another requirement: never write this result into it.
      if (currentReqIdRef.current !== reqIdAtStart) {
        toast('润色结果已丢弃：你已切换到其他需求', { tone: 'info' });
        return;
      }
      if (!res.humanizedMarkdown || !res.humanizedMarkdown.trim()) {
        throw new Error('内置 AI 返回内容为空，请重试');
      }
      setPrdBeforeHumanize(prdContent);
      editText('req', res.humanizedMarkdown, prdNote);
      setHumanizedModel(res.model || '内置 AI');
    } catch (err) {
      setHumanizeError(err instanceof Error ? err.message : '去 AI 味润色失败，请稍后重试');
    } finally {
      setHumanizing(false);
    }
  };

  const handleRevertHumanize = () => {
    if (prdBeforeHumanize !== null) {
      editText('req', prdBeforeHumanize, prdNote);
      setPrdBeforeHumanize(null);
      setHumanizedModel(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-3.5">
      {/* Slim Single-Row Version & Document Tools Strip (Plan 1A) */}
      <div className="rounded-xl border border-stone-200/80 bg-white px-3.5 py-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Compact Version Dropdown */}
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <select
              aria-label="切换 PRD 版本"
              value={viewingMilestoneId ?? '__draft__'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '__draft__') {
                  setViewingMilestoneId(null);
                } else {
                  setViewingMilestoneId(v);
                  setPrdEditorMode('preview');
                }
              }}
              className="rounded-lg border border-stone-200 bg-canvas/60 px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-brand focus:bg-white focus:outline-none"
            >
              <option value="__draft__">
                当前工作草稿{isPrdDirty ? '（未保存）' : ''}
              </option>
              {sortedMilestones.map((m) => (
                <option key={m.id} value={m.id}>
                  v{m.version}
                  {m.version === selectedReq.confirmedVersion ? ' · 最新定稿' : ' · 历史定稿'}
                </option>
              ))}
            </select>
            {isPrdDirty && !activeMilestone && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                有未保存修改
              </span>
            )}
          </div>

          {/* Right: Compact Completeness Pill + Edit Toggle + Document Tools Menu */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              ref={cpoToggleRef}
              aria-controls="prd-cpo-checklist"
              onClick={() => setCpoOpen((v) => !v)}
              aria-expanded={cpoOpen}
              title="点击展开或收起需求完整度自检清单"
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${cpoToneCls}`}
            >
              <span>完整度 {prdGrade.score}分</span>
              <ChevronDown data-open={cpoOpen} className="ui-chevron ui-chevron-down w-3.5 h-3.5" />
            </button>

            {!activeMilestone && !isMobile && (
              <Button
                size="xs"
                icon={isEditingDraft ? Eye : Pencil}
                variant={isEditingDraft ? 'soft' : 'secondary'}
                onClick={() => setPrdEditorMode(isEditingDraft ? 'preview' : 'edit')}
                title={isEditingDraft ? '返回 PRD 预览模式' : '手动微调 PRD Markdown 正文'}
              >
                <span>{isEditingDraft ? '返回预览' : '手动微调'}</span>
              </Button>
            )}

            {(canComparePrd || (!activeMilestone && !isMobile && Boolean(prdContent.trim()))) && (
              <div ref={docToolsRef} className="relative">
                <Button
                  size="xs"
                  loading={humanizing}
                  aria-expanded={docToolsOpen}
                  onClick={() => setDocToolsOpen((v) => !v)}
                  title="版本对比与 AI 润色工具"
                >
                  <span className="ui-num">
                    {humanizing ? `润色中… ${humanizeElapsed}s` : '文档工具'}
                  </span>
                  <ChevronDown className="w-3 h-3 text-stone-400" />
                </Button>
                {docToolsOpen && (
                  <div className="ui-pop origin-top-right absolute right-0 mt-1.5 w-48 rounded-xl border border-stone-200 bg-white py-1.5 shadow-lg z-30">
                    {canComparePrd && (
                      <button
                        type="button"
                        onClick={() => {
                          setDocToolsOpen(false);
                          setDiffModalKind('prd');
                        }}
                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                      >
                        <GitCompare className="w-3.5 h-3.5 text-brand shrink-0" />
                        <span>版本对比</span>
                      </button>
                    )}
                    {!activeMilestone && !isMobile && Boolean(prdContent.trim()) && (
                      <button
                        type="button"
                        disabled={humanizing || savingPrd || confirmingPrd}
                        onClick={() => {
                          setDocToolsOpen(false);
                          void handleHumanizePrd();
                        }}
                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-brand shrink-0" />
                        <span>去 AI 味润色</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Contextual Sub-Bar: Historical Milestone Info OR Edit Save Controls */}
        {activeMilestone ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-emerald-900">
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                v{activeMilestone.version}
              </span>
              <span className="font-semibold">
                {activeMilestone.note || '正式定稿里程碑'}
              </span>
              <span className="text-emerald-700/80">
                · 确认人：{activeMilestone.confirmedBy || '产品负责人'}
              </span>
              {activeMilestone.confirmedAt && (
                <span className="inline-flex items-center gap-1 text-emerald-700/80">
                  <Clock className="w-3 h-3" />
                  {new Date(activeMilestone.confirmedAt).toLocaleString('zh-CN')}
                </span>
              )}
              {activeMilestone.contentHash && (
                <span className="font-mono text-[10px] text-emerald-700/70">
                  内容指纹 {activeMilestone.contentHash.slice(0, 8)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setViewingMilestoneId(null)}
              className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 underline underline-offset-2"
            >
              返回当前版本
            </button>
          </div>
        ) : isEditingDraft && !isMobile ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-amber-900 flex items-center gap-2">
              <span className="font-semibold">手动微调模式</span>
              <span className="text-amber-700/80">
                {prdDraft?.current
                  ? `最近保存：${new Date(prdDraft.current.updatedAt).toLocaleString('zh-CN')}`
                  : '尚未保存内容'}
                {' · '}按 ⌘/Ctrl+S 快速保存
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={prdNote}
                onChange={(e) => editText('req', prdContent, e.target.value)}
                placeholder="本次修改备注（可选）"
                className="w-40 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs focus:border-brand focus:outline-none"
              />
              <Button
                size="xs"
                icon={RotateCcw}
                disabled={savingPrd || !prdDraft?.previous}
                onClick={handleRestorePrdPrevious}
                title="恢复到改前上一版"
              >
                <span>回退上一版</span>
              </Button>
              <Button
                variant="soft"
                size="xs"
                icon={Save}
                loading={savingPrd}
                disabled={savingPrd}
                onClick={handleSavePrdDraft}
              >
                <span>保存修改</span>
              </Button>
              <Button
                variant="success"
                size="xs"
                icon={ShieldCheck}
                loading={confirmingPrd}
                disabled={confirmingPrd || !prdContent.trim()}
                onClick={handleConfirmPrdMilestone}
              >
                <span>确认定稿</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400 pt-0.5">
            <span>
              {prdDraft?.current
                ? `最近更新于 ${new Date(prdDraft.current.updatedAt).toLocaleString('zh-CN')} · ${prdContent.length} 字符`
                : '暂无 PRD 正文，可通过「发起协作工单」生成或点「手动微调」撰写'}
            </span>
            {prdDraft?.previous && !isMobile && (
              <button
                type="button"
                disabled={savingPrd}
                onClick={handleRestorePrdPrevious}
                className="inline-flex items-center gap-1 text-stone-500 hover:text-stone-800 transition"
              >
                <RotateCcw className="w-3 h-3" />
                <span>回退改前上一版</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Inline Humanize Error Banner */}
      {humanizeError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-rose-800">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{humanizeError}</span>
          </div>
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            iconOnly
            onClick={() => setHumanizeError(null)}
            aria-label="关闭润色错误提示"
          />
        </div>
      )}

      {/* Inline Humanize Success Banner with 1-Click Revert */}
      {humanizedModel && prdBeforeHumanize !== null && !activeMilestone && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              已由内置 AI（{humanizedModel}）完成去 AI 味润色，请确认后点击「确认定稿」或「保存修改」
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant="secondary"
              size="xs"
              icon={RotateCcw}
              onClick={handleRevertHumanize}
            >
              <span>还原润色前</span>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              onClick={() => {
                setHumanizedModel(null);
                setPrdBeforeHumanize(null);
              }}
              aria-label="关闭润色成功提示"
            />
          </div>
        </div>
      )}

      {/* Collapsible CPO 9-Item Completeness Drawer */}
      <Collapse id="prd-cpo-checklist" open={cpoOpen} lazy>
        <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 border-b border-stone-100 bg-canvas/60 flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-stone-800">
              需求完整度自检（{prdGrade.passedCount}/{prdGrade.totalCount} 项通过 · {prdGrade.score} 分）
            </div>
            <button
              type="button"
              onClick={() => {
                // The panel goes inert when it collapses; hand focus back to its toggle.
                setCpoOpen(false);
                cpoToggleRef.current?.focus();
              }}
              className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
              aria-label="收起自检清单"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <PrdDecisionSummary grade={prdGrade} />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-y-0 md:gap-px bg-stone-100">
            {prdGrade.checks.map((chk) => (
              <div key={chk.id} className="bg-white p-3 flex items-start gap-2">
                {chk.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div
                    className={`text-xs font-medium ${
                      chk.passed ? 'text-stone-700' : 'text-stone-900 font-semibold'
                    }`}
                  >
                    {chk.label}
                  </div>
                  {!chk.passed && (
                    <div className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                      {chk.suggestion}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </Collapse>

      {/* Inline Auto-Lint Feedback Bar (PRD) */}
      {prdLintFeedback && prdLintFeedback.issues.length > 0 && (
        <div
          className={`rounded-2xl border px-4 py-3 space-y-2 ${
            prdLintFeedback.errorCount > 0
              ? 'border-rose-200 bg-rose-50/70'
              : 'border-amber-200 bg-amber-50/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-900">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  prdLintFeedback.errorCount > 0 ? 'text-rose-600' : 'text-amber-600'
                }`}
              />
              <span>
                自动体检：发现 {prdLintFeedback.errorCount} 个错误、
                {prdLintFeedback.warningCount} 个警告
              </span>
            </div>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              onClick={() => setPrdLintFeedback(null)}
              aria-label="关闭体检提醒"
            />
          </div>
          <ul className="space-y-1 text-xs text-stone-700">
            {prdLintFeedback.issues.map((it, idx) => (
              <li key={`${it.code}-${idx}`} className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase ${
                    it.severity === 'error'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {it.severity === 'error' ? '错误' : '警告'}
                </span>
                <span>
                  {it.message}
                  {it.suggestion ? `（${it.suggestion}）` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Full-Width PRD Reading Canvas (default) OR On-Demand Editor */}
      <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
        {prdMilestones.length > 0 && (
          <div className="px-4 py-2 border-b border-stone-100 bg-canvas/50 flex items-center justify-between gap-2">
            <span className="text-[11px] text-stone-500">
              当前共 {prdMilestones.length} 个已定稿里程碑，可一键对比任意两个版本差异
            </span>
            <PrdDiffTrigger
              reqTitle={selectedReq.title}
              draftContent={prdContent}
              milestones={prdMilestones}
            />
          </div>
        )}
        {isEditingDraft ? (
          <textarea
            value={prdContent}
            onChange={(e) => editText('req', e.target.value, prdNote)}
            rows={isMobile ? 18 : 28}
            placeholder="# 需求标题&#10;&#10;## 1. 背景与目标&#10;..."
            className="w-full p-5 text-xs sm:text-[13px] leading-relaxed font-mono text-stone-800 focus:outline-none resize-y min-h-[480px]"
          />
        ) : (
          <div className="px-6 py-7 sm:px-10 sm:py-8 bg-[#FCFBF9] min-h-[420px]">
            {renderedContent.trim() ? (
              <div className="max-w-4xl mx-auto">
                <MarkdownRenderer
                  content={renderedContent}
                  brandColor={project.brandColor || '#D95D39'}
                />
              </div>
            ) : (
              <div className="py-16 text-center space-y-2.5">
                <FileText className="w-9 h-9 text-stone-300 mx-auto" />
                <div className="text-xs font-semibold text-stone-600">
                  {activeMilestone ? `v${activeMilestone.version} 里程碑暂无正文内容` : '暂无 PRD 正文内容'}
                </div>
                {!activeMilestone && (
                  <p className="text-[11px] text-stone-400">
                    点击右上角「发起协作工单」生成 PRD，或点「手动微调」直接撰写。
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* QA Checklist & Test Cases Panel (v1.0.14) */}
      <QaChecklistPanel
        projectId={project.id}
        requirementId={selectedReq.id}
        requirementCode={selectedReq.code}
        onNotify={(msg, tone) => toast(msg, { tone })}
      />
    </div>
  );
}

function PrdDiffTrigger({
  reqTitle,
  draftContent,
  milestones,
}: {
  reqTitle: string;
  draftContent: string;
  milestones: Array<{ id: string; version: number; content?: string }>;
}) {
  const [open, setOpen] = useState(false);
  const versions: DiffVersionOption[] = [
    { id: 'draft', label: '当前工作草稿', content: draftContent },
    ...milestones.map((m) => ({ id: m.id, label: `v${m.version} 里程碑`, content: m.content ?? '' })),
  ];
  return (
    <>
      <Button variant="secondary" size="xs" icon={GitCompare} onClick={() => setOpen(true)}>
        <span>版本 Diff 对比</span>
      </Button>
      {open && (
        <DiffCompareModal
          open={open}
          mode="text"
          title={reqTitle}
          versions={versions}
          initialLeftId={milestones[0]?.id}
          initialRightId="draft"
          onClose={() => setOpen(false)}
          onNotify={(msg, tone) => toast(msg, { tone })}
        />
      )}
    </>
  );
}
