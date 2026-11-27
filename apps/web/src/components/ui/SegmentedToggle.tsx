import { navigateChoices } from './choice-navigation';
import { useRef, type ComponentType } from 'react';
import { useSlidingIndicator } from './motion';

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  title?: string;
}

/**
 * v2.15 two-to-four way switch for views of the same content (e.g. 目录 / 连线图).
 * The white pill glides to the chosen option (same motion token as the tab underline).
 */
export function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const indicator = useSlidingIndicator(listRef, value, 'width');
  return (
    <div
      ref={listRef}
      onKeyDown={navigateChoices} role="radiogroup"
      aria-label={ariaLabel}
      className="relative inline-flex items-center rounded-xl border border-line bg-canvas p-0.5 text-xs"
    >
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0 rounded-lg bg-white shadow-xs pointer-events-none will-change-transform"
        style={indicator}
      />
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio" tabIndex={active ? 0 : -1}
            aria-checked={active}
            data-tab-key={opt.id}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`relative inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition-colors ${
              active ? 'text-brand-ink' : 'text-stone-500 hover:text-stone-800'
            }`}
          >
            {Icon && <Icon className={`w-3.5 h-3.5 ${active ? 'text-brand' : 'text-stone-400'}`} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
