import type { ReactNode } from 'react';

type OverlayKind = 'dialog' | 'right' | 'left' | 'bottom';

const PLACEMENT: Record<OverlayKind, string> = {
  dialog: 'flex justify-center items-center p-3 sm:p-4',
  right: 'ui-overlay-right flex justify-end',
  left: 'ui-overlay-left flex',
  bottom: 'ui-overlay-bottom flex flex-col justify-end',
};

const LAYER = { base: 'z-50', raised: 'z-[1500]', top: 'z-[1550]' } as const;

// One scrim per surface: dialogs dim the page more than drawers, which keep the page readable.
const SCRIM = {
  workbench: { dialog: 'bg-stone-900/45', drawer: 'bg-stone-900/40' },
  review: { dialog: 'bg-slate-900/40', drawer: 'bg-slate-900/25' },
} as const;

/**
 * The one shell for dialogs, drawers and sheets. It follows the `.ui-overlay` contract in index.css
 * that overlay-behavior.ts and the exit motion rely on: the wrapper, the scrim as first child, the
 * panel (children) as last child. Esc closes the top overlay by clicking its scrim, so an overlay that
 * may be dismissed passes onDismiss; without it the scrim has no click handler and the overlay stays.
 * `kind` picks a centered dialog or a right, left or bottom drawer; `tone` the workbench or review-site
 * scrim. `raised` stacks above other open dialogs, `top` above a raised one; `align="top"` anchors a
 * palette near the top of the screen. `guardsOwnInput` is for overlays that ask before discarding
 * typed input themselves, so the shared guard does not ask a second time.
 */
export function Overlay({
  onDismiss,
  kind = 'dialog',
  tone = 'workbench',
  layer = 'base',
  align = 'center',
  guardsOwnInput = false,
  children,
}: {
  onDismiss?: () => void;
  kind?: OverlayKind;
  tone?: keyof typeof SCRIM;
  layer?: keyof typeof LAYER;
  align?: 'center' | 'top';
  guardsOwnInput?: boolean;
  children: ReactNode;
}) {
  const placement = kind === 'dialog' && align === 'top' ? 'flex justify-center items-start px-4 pt-[10vh]' : PLACEMENT[kind];
  const scrim = SCRIM[tone][kind === 'dialog' ? 'dialog' : 'drawer'];
  return (
    <div data-no-dirty-guard={guardsOwnInput || undefined} className={`ui-overlay fixed inset-0 overscroll-contain ${LAYER[layer]} ${placement}`}>
      <div className={`absolute inset-0 ${scrim}`} aria-hidden="true" onClick={onDismiss} />
      {children}
    </div>
  );
}
