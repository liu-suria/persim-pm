import { RotateCcw } from 'lucide-react';
import { UI_DERIVED_KEYS, UI_TOKEN_SPECS, brandDangerClash, type ResolvedTokenSet, type UiTokenGroup } from '@persim/shared';

const GROUPS: Array<{ id: UiTokenGroup; label: string }> = [
  { id: 'brand', label: '品牌' },
  { id: 'nav', label: '导航' },
  { id: 'neutral', label: '中性' },
  { id: 'semantic', label: '语义' },
  { id: 'overlay', label: '遮罩与阴影' }
];

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Endpoint colour contract editor. Base colours (★) are always editable; derived colours show
 * the formula's value with an "自动" tag — editing one marks it "已手改" and "恢复自动" hands it
 * back to the formula.
 */
export function TokenPalette({
  resolved,
  rawValues,
  manualKeys,
  onSetBase,
  onOverride,
  onRestore
}: {
  resolved: ResolvedTokenSet;
  /** What the user typed (may be mid-edit / invalid); shown for base and hand-set fields. */
  rawValues: Record<string, unknown>;
  manualKeys: string[];
  onSetBase: (key: string, value: string) => void;
  onOverride: (key: string, value: string) => void;
  onRestore: (key: string) => void;
}) {
  const adjusted = new Map(resolved.adjustments.map(a => [a.key, a]));
  const clash = brandDangerClash(resolved.tokens.primary ?? '', resolved.tokens.danger ?? '');
  return (
    <div className="space-y-4">
      {clash.clash && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="status">
          <span className="flex-1 min-w-0">主色与警示色接近，删除、报错这类提示会和普通按钮混在一起。</span>
          <span className="inline-flex items-center gap-1 font-mono">
            <span className="h-3.5 w-3.5 rounded border border-amber-300" style={{ background: clash.suggestion }} />
            {clash.suggestion}
          </span>
          <button
            type="button"
            className="rounded-md border border-amber-300 bg-white px-2 py-0.5 font-medium hover:bg-amber-100"
            onClick={() => onSetBase('danger', clash.suggestion)}
          >
            改用此警示色
          </button>
        </div>
      )}
      {GROUPS.map(group => {
        const specs = UI_TOKEN_SPECS.filter(s => s.group === group.id);
        return (
          <div key={group.id}>
            <div className="mb-1.5 text-[11px] font-semibold text-stone-500">{group.label}</div>
            <div className="grid grid-cols-2 gap-2">
              {specs.map(spec => {
                const auto = UI_DERIVED_KEYS.includes(spec.key);
                const manual = manualKeys.includes(spec.key);
                const raw = rawValues[spec.key];
                const value = ((spec.base && !auto) || manual) && typeof raw === 'string' ? raw : resolved.tokens[spec.key] ?? '';
                const effective = resolved.tokens[spec.key] ?? '';
                const fix = adjusted.get(spec.key);
                const set = (v: string) => (auto ? onOverride(spec.key, v) : onSetBase(spec.key, v));
                return (
                  <div
                    key={spec.key}
                    className={`rounded-xl border p-2 ${spec.base ? 'border-stone-300 bg-white' : 'border-stone-200 bg-stone-50/60'}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-medium text-stone-600 truncate" title={spec.cssVar}>
                        {spec.base && <span className="text-brand-ink">★ </span>}
                        {spec.label}
                      </span>
                      {auto &&
                        (manual ? (
                          <button
                            type="button"
                            onClick={() => onRestore(spec.key)}
                            className="inline-flex items-center gap-0.5 text-[10px] text-amber-700 hover:text-stone-900"
                            title="恢复为按基础色自动计算"
                          >
                            已手改 <RotateCcw className="h-2.5 w-2.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-stone-400">自动</span>
                        ))}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5">
                      {spec.kind === 'color' ? (
                        <input
                          type="color"
                          aria-label={spec.label}
                          value={HEX.test(effective) ? effective : '#000000'}
                          onChange={e => set(e.target.value.toLowerCase())}
                          className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                      ) : (
                        <span className="h-6 w-6 shrink-0 rounded border border-stone-200" style={{ background: effective.startsWith('rgba') ? effective : undefined, boxShadow: effective.includes('px') ? effective : undefined }} />
                      )}
                      <input
                        type="text"
                        aria-label={`${spec.label}色值`}
                        value={value}
                        onChange={e => set(e.target.value)}
                        className="w-full min-w-0 bg-transparent font-mono text-[11px] font-semibold text-stone-800 focus:outline-none"
                      />
                    </div>
                    {fix && ((spec.base && !auto) || manual) && (
                      <p className="mt-1 text-[10px] leading-snug text-amber-700">
                        对比度 {fix.ratio}:1 偏低，已自动改为 <span className="inline-block h-2.5 w-2.5 rounded-sm align-middle border border-amber-300" style={{ background: fix.to }} /> {fix.to}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
