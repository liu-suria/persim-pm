import type { MouseEvent } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { getPriorityMeta, useReviewStatusConfig } from './statusConfig';

interface ReviewStatusBadgeProps {
  status?: string | null;
  kind?: 'version' | 'requirement' | 'page';
  theme?: 'light' | 'dark';
  compact?: boolean;
  subtle?: boolean;
  interactive?: boolean;
  onClick?: (e: MouseEvent<HTMLSpanElement>) => void;
  title?: string;
}

export function ReviewStatusBadge({
  status,
  kind = 'requirement',
  theme = 'light',
  compact = false,
  subtle = false,
  interactive = false,
  onClick,
  title,
}: ReviewStatusBadgeProps) {
  const { getStatusDef } = useReviewStatusConfig();

  if (kind === 'page') {
    const def = getStatusDef('page', status);
    const isWhiteText = /^#fff(?:fff)?$/i.test((def.textColor || '').trim());
    // Filled statuses (e.g. 开发中 with white text on blue bg) must keep their background on light
    // surfaces; otherwise white text on transparent white background becomes invisible.
    if (theme === 'light' && (def.isFilled || isWhiteText)) {
      return (
        <span
          role={interactive ? 'button' : undefined}
          tabIndex={interactive ? 0 : undefined}
          onClick={onClick}
          title={title ?? (interactive ? '点击或右键修改页面状态' : def.label)}
          style={{
            backgroundColor: def.bgColor,
            color: def.textColor,
            borderColor: def.borderColor,
          }}
          className={[
            // v2.13.2: status changes (optimistic updates) cross-fade their colours instead of snapping.
            'inline-flex shrink-0 items-center gap-[3px] rounded-[4px] border font-semibold leading-none select-none transition-[color,background-color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]',
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11.5px]',
            def.isStrikethrough ? 'border-dashed line-through' : '',
            interactive ? 'ui-press cursor-pointer hover:brightness-95' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <span className="font-bold leading-none" aria-hidden="true">
            {def.mark}
          </span>
          <span>{def.label}</span>
        </span>
      );
    }
    const textColor = theme === 'dark' ? def.darkTextColor || def.textColor : def.textColor;
    return (
      <span
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={onClick}
        title={title ?? (interactive ? '点击或右键修改页面状态' : def.label)}
        style={{ color: textColor }}
        className={[
          'inline-flex shrink-0 items-center gap-[3px] border-0 bg-transparent font-medium leading-none select-none',
          compact ? 'px-0.5 py-0 text-[10px]' : 'px-1 py-0.5 text-[11.5px]',
          def.isStrikethrough ? 'line-through' : '',
          interactive ? 'cursor-pointer transition hover:opacity-80' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="font-bold leading-none" aria-hidden="true">
          {def.mark}
        </span>
        <span>{def.label}</span>
      </span>
    );
  }

  const def = getStatusDef(kind, status);
  if (subtle && theme === 'dark') {
    const textColor = def.darkTextColor || def.textColor;
    return (
      <span
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={onClick}
        title={title ?? (interactive ? '点击或右键修改状态' : def.label)}
        style={{ color: textColor }}
        className={[
          'inline-flex shrink-0 items-center gap-[4px] border-0 bg-transparent font-medium leading-none select-none',
          compact ? 'text-[10.5px]' : 'text-xs',
          def.isStrikethrough ? 'line-through' : '',
          interactive ? 'cursor-pointer transition hover:opacity-80' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="font-bold leading-none" aria-hidden="true">
          {def.mark}
        </span>
        <span>{def.label}</span>
      </span>
    );
  }

  const borderColor =
    theme === 'dark' && def.isFilled && def.borderColor === def.bgColor
      ? 'rgba(255,255,255,0.32)'
      : def.borderColor;

  return (
    <span
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      title={title ?? (interactive ? '点击或右键修改状态' : def.label)}
      style={{
        backgroundColor: def.bgColor,
        color: def.textColor,
        borderColor,
      }}
      className={[
        'inline-flex shrink-0 items-center gap-1 rounded-[4px] border font-semibold leading-none select-none',
        compact ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-1 text-xs',
        def.isStrikethrough ? 'border-dashed line-through' : '',
        interactive ? 'cursor-pointer transition hover:brightness-95' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="font-bold leading-none" aria-hidden="true">
        {def.mark}
      </span>
      <span>{def.label}</span>
    </span>
  );
}

interface PriorityBadgeProps {
  priority?: string | null;
  theme?: 'light' | 'dark';
  compact?: boolean;
}

export function PriorityBadge({
  priority,
  theme = 'light',
  compact = false,
}: PriorityBadgeProps) {
  const { dictionaries } = useReviewStatusConfig();
  const norm = (priority ?? '').trim().toLowerCase();
  if (!norm) return null;

  const customItem = dictionaries?.priorities?.find(
    p => p.enabled !== false && p.key.toLowerCase() === norm
  );
  if (customItem) {
    return (
      <span
        style={{
          backgroundColor: customItem.bgColor,
          color: customItem.textColor,
          borderColor: customItem.borderColor,
        }}
        className={[
          'inline-flex shrink-0 items-center rounded border font-semibold leading-none select-none',
          compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]',
        ].join(' ')}
      >
        {customItem.key.toUpperCase()}
      </span>
    );
  }

  const meta = getPriorityMeta(priority);
  if (!meta) {
    return (
      <span
        className={[
          'inline-flex shrink-0 items-center rounded border border-slate-200 bg-slate-100 text-slate-600 font-semibold leading-none select-none',
          compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]',
        ].join(' ')}
      >
        {norm.toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className={[
        'inline-flex shrink-0 items-center rounded border font-semibold leading-none select-none',
        compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]',
        theme === 'dark' ? meta.darkClass : meta.lightClass,
      ].join(' ')}
    >
      {meta.label}
    </span>
  );
}

/** A review comment's status: done, ignored, or anything else as pending. `compact` for dense lists. */
export function AnnotationStatusPill({ status, compact = false }: { status: string; compact?: boolean }) {
  const size = compact ? 'px-1.5 text-[10.5px] gap-0.5' : 'px-2 text-[11px] gap-1';
  if (status === 'resolved') {
    return (
      <span className={`inline-flex items-center rounded-full bg-emerald-50 py-0.5 font-medium text-emerald-700 ${size}`}>
        <CheckCircle2 className="h-3 w-3" />
        已完成
      </span>
    );
  }
  if (status === 'dismissed') {
    return (
      <span className={`inline-flex items-center rounded-full bg-stone-100 py-0.5 font-medium text-stone-500 ${size}`}>
        已忽略
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center rounded-full bg-amber-50 py-0.5 font-medium text-amber-700 ${size}`}>
      <Clock className="h-3 w-3" />
      待处理
    </span>
  );
}
