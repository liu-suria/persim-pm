import type { MouseEvent } from 'react';

/**
 * The one status pill of the workbench and the review site: a square-cornered tag with an optional mark
 * glyph. Colours come from a project-configured status (`colors`) or a Tailwind tone (`toneClass`).
 * `variant="page"` is the tighter page-status size whose colours cross-fade on optimistic updates.
 */
export function StatusPill({
  label,
  mark,
  colors,
  toneClass = '',
  compact = false,
  variant = 'status',
  strikethrough = false,
  interactive = false,
  onClick,
  title,
}: {
  label: string;
  mark?: string;
  colors?: { bgColor?: string; textColor?: string; borderColor?: string };
  toneClass?: string;
  compact?: boolean;
  variant?: 'status' | 'page';
  strikethrough?: boolean;
  interactive?: boolean;
  onClick?: (e: MouseEvent<HTMLSpanElement>) => void;
  title?: string;
}) {
  const hasBorderColor = Boolean(colors) || /\bborder-[a-z]/.test(toneClass);
  const size =
    variant === 'page'
      ? compact ? 'gap-[3px] px-1.5 py-0.5 text-[10px]' : 'gap-[3px] px-2 py-1 text-[11.5px]'
      : compact ? 'gap-1 px-1.5 py-0.5 text-[10.5px]' : 'gap-1 px-2 py-1 text-xs';
  return (
    <span
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      title={title ?? label}
      style={colors ? { backgroundColor: colors.bgColor, color: colors.textColor, borderColor: colors.borderColor } : undefined}
      className={[
        'inline-flex shrink-0 items-center rounded-[4px] border font-semibold leading-none select-none',
        size,
        toneClass,
        hasBorderColor ? '' : 'border-transparent',
        // v2.13.2: page status changes (optimistic updates) cross-fade their colours instead of snapping.
        variant === 'page' ? 'transition-[color,background-color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]' : '',
        strikethrough ? 'border-dashed line-through' : '',
        interactive ? (variant === 'page' ? 'ui-press cursor-pointer hover:brightness-95' : 'cursor-pointer transition hover:brightness-95') : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {mark !== undefined ? (
        <span className="font-bold leading-none" aria-hidden="true">
          {mark}
        </span>
      ) : null}
      <span>{label}</span>
    </span>
  );
}
