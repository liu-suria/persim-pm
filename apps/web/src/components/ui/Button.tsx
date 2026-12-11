import { forwardRef, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * v2.7.6 button primitive. One visual hierarchy across the workbench:
 *   primary   – the single main action of a view (solid brand)
 *   success   – irreversible "publish / confirm" style actions (solid emerald)
 *   secondary – everything else (white, warm border)
 *   ghost     – low-emphasis / toolbar actions
 *   soft      – brand-tinted secondary action (save draft, AI helpers)
 *   ghost     – low-emphasis / toolbar actions
 *   danger    – destructive actions (rose outline); prefer `iconOnly` in dense headers
 *   dangerSolid – the confirm button of a destructive dialog (solid rose)
 *   warning   – risky-but-allowed overrides such as forced rework (solid amber)
 *
 * Sizes: xs (dense toolbars, 28px), sm (default, 32px), md (page/dialog primary actions, 36px).
 * v2.7.13 added xs, soft, warning and dangerSolid so pages stop hand-styling buttons.
 */
type ButtonVariant = 'primary' | 'success' | 'secondary' | 'soft' | 'ghost' | 'danger' | 'dangerSolid' | 'warning';
type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-brand-ink text-white hover:bg-brand-deep shadow-xs border border-transparent',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs border border-transparent',
  secondary: 'bg-white text-stone-700 border border-line hover:bg-canvas',
  soft: 'bg-brand-soft text-brand-ink border border-brand-border hover:bg-brand-soft-hover',
  ghost: 'bg-transparent text-stone-600 border border-transparent hover:bg-stone-100 hover:text-stone-900',
  danger: 'bg-white text-rose-700 border border-rose-200 hover:bg-rose-50',
  dangerSolid: 'bg-rose-600 text-white hover:bg-rose-700 shadow-xs border border-transparent',
  warning: 'bg-amber-600 text-white hover:bg-amber-700 shadow-xs border border-transparent',
};

const SIZE: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[11px] gap-1 rounded-lg',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-9 px-4 text-[13px] gap-2 rounded-xl',
};

const ICON_ONLY: Record<ButtonSize, string> = {
  xs: 'h-7 w-7 rounded-lg',
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-9 w-9 rounded-xl',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ComponentType<{ className?: string }>;
  loading?: boolean;
  /** Square icon button; `aria-label` (or `title`) is required for accessibility. */
  iconOnly?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'sm', icon: Icon, loading, iconOnly, className = '', children, type, ...rest },
  ref
) {
  const sizeCls = iconOnly ? ICON_ONLY[size] : SIZE[size];
  // v2.7.13: an icon-only delete in a list row stays quiet (grey) and turns rose on hover, so a
  // list of rows is not a column of red trash cans. Labelled danger buttons keep the rose outline.
  const variantCls =
    variant === 'danger' && iconOnly
      ? 'bg-transparent text-stone-400 border border-transparent hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200'
      : VARIANT[variant];
  const iconCls = size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-label={rest['aria-label'] ?? (iconOnly ? rest.title : undefined)}
      className={`ui-press relative inline-flex shrink-0 items-center justify-center font-semibold whitespace-nowrap transition active:scale-[0.97] disabled:active:scale-100 motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${variantCls} ${sizeCls} ${className}`}
      {...rest}
      disabled={loading || rest.disabled}
      aria-busy={loading || rest['aria-busy']}
    >
      <span className={`inline-flex items-center justify-center gap-[inherit] ${loading ? 'invisible' : ''}`}>
        {Icon ? <Icon className={iconCls} /> : null}
        {!iconOnly && children}
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <Loader2 className={`${iconCls} animate-spin`} />
        </span>
      )}
    </button>
  );
});
