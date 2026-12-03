import type { ReactNode } from 'react';

/**
 * The one shell for a centered workbench dialog. It follows the `.ui-overlay` contract in index.css
 * that overlay-behavior.ts and the exit motion rely on: the wrapper, the scrim as first child, the
 * panel (children) as last child. Esc closes the top overlay by clicking its scrim, so a dialog that
 * may be dismissed passes onDismiss; without it the scrim has no click handler and the dialog stays.
 * `raised` stacks above other open dialogs (pickers opened from a dialog); `top` anchors a palette
 * near the top of the screen instead of centering it. `guardsOwnInput` is for dialogs that ask
 * before discarding typed input themselves, so the shared guard does not ask a second time.
 */
export function Overlay({
  onDismiss,
  layer = 'base',
  align = 'center',
  guardsOwnInput = false,
  children,
}: {
  onDismiss?: () => void;
  layer?: 'base' | 'raised';
  align?: 'center' | 'top';
  guardsOwnInput?: boolean;
  children: ReactNode;
}) {
  const z = layer === 'raised' ? 'z-[1500]' : 'z-50';
  const placement = align === 'top' ? 'items-start px-4 pt-[10vh]' : 'items-center p-3 sm:p-4';
  return (
    <div data-no-dirty-guard={guardsOwnInput || undefined} className={`ui-overlay fixed inset-0 ${z} flex justify-center ${placement}`}>
      <div className="absolute inset-0 bg-stone-900/45" aria-hidden="true" onClick={onDismiss} />
      {children}
    </div>
  );
}
