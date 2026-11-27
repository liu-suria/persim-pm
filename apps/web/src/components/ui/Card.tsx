import type { ReactNode } from 'react';

/** v2.7.6 card primitive: white surface, warm hairline border, consistent radius & padding. */
export function Card({
  title,
  description,
  actions,
  padded = true,
  className = '',
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  padded?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`rounded-2xl border border-line bg-white shadow-2xs ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
          <div className="min-w-0 space-y-0.5">
            {title && <h2 className="text-sm font-semibold text-stone-900">{title}</h2>}
            {description && <p className="text-xs leading-relaxed text-stone-500">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'p-5' : ''}>{children}</div>
    </section>
  );
}
