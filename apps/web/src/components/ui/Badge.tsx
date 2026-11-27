import type { CSSProperties, ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const TONE: Record<BadgeTone, string> = {
  neutral: 'bg-stone-100 text-stone-600 border-stone-200',
  brand: 'bg-brand-soft text-brand-ink border-brand-border',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-700 border-amber-200',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
};

/**
 * v2.7.6 badge primitive. Pass `colors` to render project-configured status / dictionary
 * colours (bg / text / border) instead of a tone.
 */
export function Badge({
  tone = 'neutral',
  colors,
  className = '',
  children,
}: {
  tone?: BadgeTone;
  colors?: { bgColor?: string; textColor?: string; borderColor?: string };
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties | undefined = colors
    ? { backgroundColor: colors.bgColor, color: colors.textColor, borderColor: colors.borderColor }
    : undefined;
  return (
    <span
      style={style}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap ${colors ? '' : TONE[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
