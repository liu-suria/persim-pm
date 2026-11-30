import { navigateChoices } from './choice-navigation';
import { useLayoutEffect, useRef } from 'react';
import { useSlidingIndicator } from './motion';
import { isValidElement, type ComponentType, type ReactNode } from 'react';

/**
 * Workbench page layout kit (v2.7.5 layout pass).
 *
 * Every workbench page uses the same content column, header and tab strip so switching
 * between pages no longer jumps between 1024 / 1152 / 1280 / 1440 px columns, card-style vs.
 * plain headers, and three different tab styles.
 *
 *   <PageContainer>            standard column (max 1152px), consistent gutters
 *   <PageContainer width="wide">  data-dense pages (graph, boards) up to 1440px
 *   <PageHeader>               title + description + actions (+ optional tabs below)
 *   <PageTabs>                 underline tabs with optional counts, horizontal scroll
 *   <SectionNav>               vertical sub-navigation for settings-style pages
 */

type Width = 'default' | 'wide';

const WIDTH_CLASS: Record<Width, string> = {
  default: 'max-w-6xl',
  wide: 'max-w-[1440px]',
};

export function PageContainer({
  width = 'default',
  className = '',
  children,
}: {
  width?: Width;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`mx-auto w-full ${WIDTH_CLASS[width]} px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6 ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({
  icon,
  title,
  badge,
  eyebrow,
  description,
  actions,
  children,
}: {
  /** Lucide icon component or any node (e.g. a project avatar). */
  icon?: ComponentType<{ className?: string }> | ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Rendered under the title row (typically <PageTabs/>). */
  children?: ReactNode;
}) {
  let iconNode: ReactNode = null;
  if (icon && !isValidElement(icon)) {
    // Component reference (plain function or forwardRef object such as lucide icons)
    const Icon = icon as ComponentType<{ className?: string }>;
    iconNode = (
      <span className="w-9 h-9 shrink-0 rounded-xl bg-brand-soft border border-brand-border flex items-center justify-center">
        <Icon className="w-[18px] h-[18px] text-brand" />
      </span>
    );
  } else if (icon) {
    iconNode = icon as ReactNode;
  }

  return (
    <header className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex items-start gap-3 min-w-[min(100%,18rem)] flex-1">
          {iconNode}
          <div className="min-w-0 space-y-1">
            {eyebrow && <div>{eyebrow}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-stone-900 leading-8">{title}</h1>
              {badge}
            </div>
            {description && (
              <p className="text-[13px] leading-relaxed text-stone-500 max-w-3xl">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export interface PageTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  count?: number | string;
}

function useActiveStrip<T extends HTMLElement>(active: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const strip = ref.current;
    const selected = strip?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
    if (!strip || !selected) return;
    const revealSelection = () => {
      if (!strip.clientWidth || strip.scrollWidth <= strip.clientWidth) return;
      const bounds = strip.getBoundingClientRect();
      const item = selected.getBoundingClientRect();
      if (item.left < bounds.left) strip.scrollLeft += Math.floor(item.left - bounds.left);
      else if (item.right > bounds.right) strip.scrollLeft += Math.ceil(item.right - bounds.right);
    };
    revealSelection();
    const resize = new ResizeObserver(revealSelection);
    resize.observe(strip);
    strip.querySelectorAll('button').forEach(button => resize.observe(button));
    return () => resize.disconnect();
  }, [active]);
  return ref;
}

export function PageTabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<PageTabItem<T>>;
  active: T;
  onChange: (id: T) => void;
}) {
  // v2.13.2: one underline glides to the active tab instead of each tab swapping its own border.
  const listRef = useActiveStrip<HTMLDivElement>(active);
  const indicator = useSlidingIndicator(listRef, active);
  return (
    <div className="border-b border-line">
      <div ref={listRef} onKeyDown={navigateChoices} role="tablist" className="relative flex items-center gap-1 overflow-x-auto no-scrollbar -mb-px">
        <span aria-hidden className="ui-tab-indicator bg-brand" style={indicator} />
        {tabs.map(tab => {
          const Icon = tab.icon;
          const isActive = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab" tabIndex={isActive ? 0 : -1}
              data-tab-key={tab.id}
              aria-selected={isActive}
              onClick={() => onChange(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-[13px] font-medium transition-colors ${
                isActive
                  ? 'text-brand-ink'
                  : 'text-stone-500 hover:text-stone-900 hover:border-stone-300'
              }`}
            >
              {Icon && <Icon className={`w-4 h-4 ${isActive ? 'text-brand' : 'text-stone-400'}`} />}
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${
                    isActive ? 'bg-brand-soft text-brand-ink' : 'bg-stone-100 text-stone-500'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface SectionNavGroup<T extends string> {
  label: string;
  items: Array<{
    id: T;
    label: string;
    icon?: ComponentType<{ className?: string }>;
    badge?: ReactNode;
  }>;
}

/**
 * Vertical grouped navigation for pages with many sections (project settings). On narrow
 * screens it collapses into a horizontal scroll strip.
 */
export function SectionNav<T extends string>({
  groups,
  active,
  onChange,
}: {
  groups: Array<SectionNavGroup<T>>;
  active: T;
  onChange: (id: T) => void;
}) {
  const mobileNav = useActiveStrip<HTMLElement>(active);
  return (
    <>
      <nav ref={mobileNav} className="lg:hidden w-full min-w-0 max-w-full overflow-x-auto no-scrollbar">
        <div className="flex gap-1 px-1 min-w-max">
          {groups.flatMap(g => g.items).map(item => {
            const isActive = item.id === active;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChange(item.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                  isActive ? 'bg-brand-soft text-brand-ink' : 'text-stone-600 hover:bg-white'
                }`}
              >
                <span>{item.label}</span>
                {item.badge}
              </button>
            );
          })}
        </div>
      </nav>
      <nav className="hidden lg:block w-56 shrink-0">
        <div className="sticky top-20 space-y-5">
          {groups.map(group => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                {group.label}
              </div>
              {group.items.map(item => {
                const Icon = item.icon;
                const isActive = item.id === active;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onChange(item.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[13px] transition ${
                      isActive
                        ? 'bg-white text-brand-ink font-semibold shadow-2xs border border-line'
                        : 'text-stone-600 hover:bg-white/70 hover:text-stone-900 border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {Icon && <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-brand' : 'text-stone-400'}`} />}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && <span className="shrink-0">{item.badge}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}

/** Small count badge next to a page title. */
export function CountBadge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[12px] font-medium text-stone-600 tabular-nums">
      {children}
    </span>
  );
}
