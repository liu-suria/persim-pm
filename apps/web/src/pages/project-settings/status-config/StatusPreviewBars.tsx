import type { StatusItemConfig, StatusScope } from '@persim/shared';

interface StatusPreviewBarsProps {
  activeScope: StatusScope;
  enabledItems: StatusItemConfig[];
}

export function StatusPreviewBars({ activeScope, enabledItems }: StatusPreviewBarsProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Light Topbar Preview */}
      <div className="rounded-2xl border border-line bg-white p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
            实时预览 · 明亮顶栏样式
          </span>
          <span className="text-[11px] text-stone-400">
            启用 {enabledItems.length} 项
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 min-h-[34px] rounded-xl border border-stone-100 bg-canvas/60 p-2.5">
          {enabledItems.map((st, idx) => (
            <span key={`${st.key}-${idx}`} className="inline-flex items-center gap-1.5">
              {st.separatorBefore && idx > 0 && (
                <span className="h-4 w-px border-l border-dashed border-stone-300 mx-0.5" />
              )}
              {activeScope === 'page' ? (
                <span
                  style={{ color: st.textColor }}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium ${
                    st.isStrikethrough ? 'line-through' : ''
                  }`}
                >
                  <span className="font-bold">{st.mark || '○'}</span>
                  <span>{st.label}</span>
                </span>
              ) : (
                <span
                  style={{
                    backgroundColor: st.bgColor,
                    color: st.textColor,
                    borderColor: st.borderColor,
                  }}
                  className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                    st.isStrikethrough ? 'border-dashed line-through' : ''
                  }`}
                >
                  <span className="font-bold">{st.mark || '○'}</span>
                  <span>{st.label}</span>
                </span>
              )}
            </span>
          ))}
        </div>
        {/* Segmented Bar Preview */}
        <div className="space-y-1">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-stone-100">
            {enabledItems.map((st, idx) => (
              <div
                key={`${st.key}-bar-${idx}`}
                style={{
                  width: `${100 / Math.max(1, enabledItems.length)}%`,
                  backgroundColor: st.barColor || st.bgColor,
                }}
                title={`${st.label} 进度条色: ${st.barColor}`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Dark Sidebar Preview */}
      <div className="rounded-2xl border border-[#2f3d4a] bg-[#26313b] p-4 space-y-2.5 text-white">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            实时预览 · 深色侧边栏样式
          </span>
          <span className="text-[11px] text-slate-400">
            {activeScope === 'page' ? '无底色紧凑文字徽章' : '深底高对比胶囊'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 min-h-[34px] rounded-xl border border-white/10 bg-[#1e2831] p-2.5">
          {enabledItems.map((st, idx) => (
            <span key={`${st.key}-dark-${idx}`} className="inline-flex items-center gap-1.5">
              {st.separatorBefore && idx > 0 && (
                <span className="h-4 w-px border-l border-dashed border-slate-600 mx-0.5" />
              )}
              {activeScope === 'page' ? (
                <span
                  style={{ color: st.darkTextColor || st.textColor }}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium ${
                    st.isStrikethrough ? 'line-through' : ''
                  }`}
                >
                  <span className="font-bold">{st.mark || '○'}</span>
                  <span>{st.label}</span>
                </span>
              ) : (
                <span
                  style={{
                    backgroundColor: st.bgColor,
                    color: st.textColor,
                    borderColor:
                      st.isFilled && st.borderColor === st.bgColor
                        ? 'rgba(255,255,255,0.32)'
                        : st.borderColor,
                  }}
                  className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                    st.isStrikethrough ? 'border-dashed line-through' : ''
                  }`}
                >
                  <span className="font-bold">{st.mark || '○'}</span>
                  <span>{st.label}</span>
                </span>
              )}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-slate-400">
          点击下方任意状态行的「12 色预设调色盘」可一键配齐底色、文字色、深色栏高对比文字色与进度条色。
        </p>
      </div>
    </div>
  );
}
