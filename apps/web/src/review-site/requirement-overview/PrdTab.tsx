import { ExternalLink, Lock } from 'lucide-react';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import { stripFrontmatter } from './parsePrdInsights';
import type { RequirementOverviewModel } from './useRequirementOverviewModel';

export function PrdTab({ m }: { m: RequirementOverviewModel }) {
  const {
    requirement,
    activeTab,
    canViewPrd,
    isGuest,
    onSelect,
    reqPages,
    insights,
    isQuickSpec,
  } = m;
  return (
    <>
      {/* =================================================================== */}
      {/* TAB 3: FULL PRD SPECIFICATION + CHAPTER OUTLINE                     */}
      {/* =================================================================== */}
      {!isGuest && activeTab === 'prd' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
          <section
            className={`border border-[#dfe5ea] bg-white p-6 sm:p-8 ${
              insights.tocHeadings.length > 0 ? 'lg:col-span-9' : 'lg:col-span-12'
            }`}
          >
            {!canViewPrd ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f1f5f9] text-[#64748b]">
                  <Lock className="h-6 w-6" />
                </div>
                <h3 className="mt-4 text-base font-bold text-[#0f172a]">
                  当前账号无权查看 PRD 正文
                </h3>
                <p className="mt-1 max-w-md text-xs text-[#64748b]">
                  请联系项目管理员为您开启「查看 PRD」权限，您仍可正常浏览交互原型页面并发表评论。
                </p>
              </div>
            ) : !requirement.previewMarkdown?.trim() ? (
              isQuickSpec && requirement.summary?.trim() ? (
                <div className="mx-auto max-w-4xl">
                  <MarkdownRenderer content={requirement.summary.trim()} />
                </div>
              ) : (
                <div className="py-14 text-center text-sm text-[#64748b]">
                  {isQuickSpec
                    ? '本需求采用「轻量变更单 · 页面旁注交付」模式，字段规则与弹窗文案已直接关联在各页面说明面板中。'
                    : '正在加载或该需求尚未发布 PRD 规格内容…'}
                </div>
              )
            ) : (
              <div className="mx-auto max-w-4xl">
                <MarkdownRenderer content={stripFrontmatter(requirement.previewMarkdown)} />
              </div>
            )}
          </section>

          {/* Right Sticky Chapter Outline & Related Prototype Pages */}
          {insights.tocHeadings.length > 0 && (
            <aside className="space-y-4 lg:sticky lg:top-4 lg:col-span-3">
              <section className="border border-[#dfe5ea] bg-white p-4">
                <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#52616b]">
                  PRD 章节结构 ({insights.tocHeadings.length})
                </h2>
                <ul className="max-h-[360px] space-y-1.5 overflow-y-auto text-xs text-[#52616b]">
                  {insights.tocHeadings.map((h, idx) => (
                    <li
                      key={idx}
                      className={`truncate ${
                        h.level === 3 ? 'pl-3 text-[11.5px] text-[#788792]' : 'font-semibold text-[#283743]'
                      }`}
                      title={h.text}
                    >
                      {h.text}
                    </li>
                  ))}
                </ul>
              </section>

              {reqPages.length > 0 && (
                <section className="border border-[#dfe5ea] bg-white p-4">
                  <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#52616b]">
                    快速跳转关联原型 ({reqPages.length})
                  </h2>
                  <div className="max-h-[280px] space-y-1.5 overflow-y-auto">
                    {reqPages.map(pg => (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => onSelect({ type: 'page', id: pg.id })}
                        className="flex w-full items-center justify-between gap-2 rounded border border-[#e6eaed] bg-[#fafbfc] px-2.5 py-1.5 text-left text-xs transition hover:border-[#eeab6f] hover:bg-[#fff8f0]"
                      >
                        <span className="truncate font-medium text-[#304350]">
                          <small className="mr-1.5 font-mono text-[10.5px] text-[#89949f]">
                            {pg.code}
                          </small>
                          {pg.title}
                        </span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-[#94a3b8]" />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </aside>
          )}
        </div>
      )}
    </>
  );
}
