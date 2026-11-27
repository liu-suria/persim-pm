/**
 * v1.0.1 Apple-grade motion runtime.
 *
 * Overlays in this app are rendered conditionally (`{open && <div className="ui-overlay">…}`), so React
 * removes them instantly and there is no chance to play an exit. We watch for `.ui-overlay` elements
 * leaving the document and keep a detached ghost for one short exit animation.
 *
 * v1.0.1 improvements:
 * - Rapid close -> reopen cancels any active exiting ghost of the same overlay kind so ghosts never
 *   stack or flash white.
 * - Bottom-sheet drag-to-dismiss cancels any pending spring-back timer on a new pointerdown (interruptible)
 *   and respects `prefersReducedMotion()`.
 */

const EXIT_MS = 260;
const MAX_GHOSTS = 3;

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function overlayKind(el: HTMLElement): string {
  if (el.classList.contains('ui-overlay-bottom')) return 'bottom';
  if (el.classList.contains('ui-overlay-right')) return 'right';
  if (el.classList.contains('ui-overlay-left')) return 'left';
  if (el.classList.contains('ui-overlay-fade')) return 'fade';
  return 'dialog';
}

let installed = false;

export function installOverlayExitMotion(): void {
  if (installed || typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  installed = true;

  const live = document.getElementsByClassName('ui-overlay');
  const known = new Set<HTMLElement>();
  const activeGhosts = new Map<HTMLElement, { kind: string; timer: number }>();

  const removeGhost = (ghost: HTMLElement) => {
    const entry = activeGhosts.get(ghost);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    activeGhosts.delete(ghost);
    ghost.remove();
  };

  const clearGhostsOfKind = (kind: string) => {
    for (const [ghost, meta] of Array.from(activeGhosts.entries())) {
      if (meta.kind === kind) removeGhost(ghost);
    }
  };

  const play = (el: HTMLElement) => {
    if (prefersReducedMotion() || activeGhosts.size >= MAX_GHOSTS) return;
    // An overlay nested in another known overlay leaves with its parent.
    for (const other of known) {
      if (other !== el && other.contains(el)) return;
    }
    const kind = overlayKind(el);
    clearGhostsOfKind(kind);

    el.classList.add('ui-overlay-exiting');
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('inert', '');
    // Re-attaching an iframe would reload it; blank it so the exit costs nothing.
    el.querySelectorAll('iframe').forEach((frame) => {
      frame.removeAttribute('src');
      frame.removeAttribute('srcdoc');
    });
    document.body.appendChild(el);
    const timer = window.setTimeout(() => {
      removeGhost(el);
    }, EXIT_MS);
    activeGhosts.set(el, { kind, timer });
  };

  const observer = new MutationObserver(() => {
    for (const el of known) {
      if (!el.isConnected) {
        known.delete(el);
        if (!el.classList.contains('ui-overlay-exiting')) play(el);
      }
    }
    for (let i = 0; i < live.length; i += 1) {
      const el = live[i] as HTMLElement;
      if (!el.classList.contains('ui-overlay-exiting')) {
        if (!known.has(el)) {
          // A fresh overlay just mounted: immediately drop any exiting ghost of the same kind.
          clearGhostsOfKind(overlayKind(el));
        }
        known.add(el);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  installSheetDragToDismiss();
}

/**
 * Bottom sheets (`ui-overlay ui-overlay-bottom`) follow the finger when dragged by their top edge
 * (grabber / header area): release past a quarter of the height or with a downward flick to close
 * (via the scrim's own click handler), otherwise spring back. Content scrolling is never hijacked.
 */
function installSheetDragToDismiss(): void {
  const HANDLE_PX = 64;
  const springTimers = new WeakMap<HTMLElement, number>();
  const activePointers = new WeakMap<HTMLElement, number>();

  const cancelPendingSpring = (panel: HTMLElement) => {
    const t = springTimers.get(panel);
    if (t !== undefined) {
      window.clearTimeout(t);
      springTimers.delete(panel);
    }
  };

  document.addEventListener(
    'pointerdown',
    (down) => {
      if (down.button !== 0) return;
      const target = down.target as HTMLElement | null;
      const overlay = target?.closest<HTMLElement>('.ui-overlay-bottom');
      if (!overlay || overlay.classList.contains('ui-overlay-exiting')) return;
      const panel = overlay.lastElementChild as HTMLElement | null;
      const scrim = overlay.firstElementChild as HTMLElement | null;
      if (!panel || !scrim || panel === scrim || !panel.contains(target)) return;
      if (target?.closest('button, a, input, textarea, select, [contenteditable]')) return;
      if (activePointers.has(panel)) return;
      const top = panel.getBoundingClientRect().top;
      if (down.clientY - top > HANDLE_PX) return;

      cancelPendingSpring(panel);
      activePointers.set(panel, down.pointerId);

      const startY = down.clientY;
      let lastY = startY;
      let lastT = down.timeStamp;
      let velocity = 0;
      const height = panel.getBoundingClientRect().height || 1;
      panel.style.transition = 'none';
      panel.style.animation = 'none';
      scrim.style.transition = 'none';
      try {
        panel.setPointerCapture(down.pointerId);
      } catch {
        /* ignore */
      }

      const move = (e: PointerEvent) => {
        if (e.pointerId !== activePointers.get(panel)) return;
        const dy = Math.max(0, e.clientY - startY);
        // Rubber-band upward so the sheet never detaches from the bottom edge.
        const up = Math.min(0, e.clientY - startY);
        panel.style.transform = `translateY(${dy + up / 6}px)`;
        scrim.style.opacity = String(1 - Math.min(1, dy / height) * 0.8);
        const dt = e.timeStamp - lastT;
        if (dt > 0) velocity = (e.clientY - lastY) / dt;
        lastY = e.clientY;
        lastT = e.timeStamp;
      };

      const springBack = () => {
        cancelPendingSpring(panel);
        if (prefersReducedMotion()) {
          panel.style.transition = '';
          panel.style.animation = 'none';
          panel.style.transform = '';
          scrim.style.transition = '';
          scrim.style.opacity = '';
          return;
        }
        panel.style.animation = 'none';
        panel.style.transition = 'transform var(--dur-base) var(--ease-spring)';
        scrim.style.transition = 'opacity var(--dur-base) var(--ease-standard)';
        panel.style.transform = '';
        scrim.style.opacity = '';
        const timer = window.setTimeout(() => {
          springTimers.delete(panel);
          panel.style.transition = '';
          scrim.style.transition = '';
        }, EXIT_MS);
        springTimers.set(panel, timer);
      };

      const end = (e: PointerEvent) => {
        if (e.pointerId !== activePointers.get(panel)) return;
        activePointers.delete(panel);
        panel.removeEventListener('pointermove', move);
        panel.removeEventListener('pointerup', end);
        panel.removeEventListener('pointercancel', end);
        panel.removeEventListener('lostpointercapture', end);
        const dy = Math.max(0, e.clientY - startY);
        const dismiss = e.type === 'pointerup' && (dy > height * 0.25 || velocity > 0.5);
        if (dismiss) {
          panel.style.transition = '';
          scrim.style.transition = '';
          scrim.click();
          requestAnimationFrame(() => {
            if (overlay.isConnected && !overlay.classList.contains('ui-overlay-exiting')) springBack();
          });
          return;
        }
        springBack();
      };

      panel.addEventListener('pointermove', move);
      panel.addEventListener('pointerup', end);
      panel.addEventListener('pointercancel', end);
      panel.addEventListener('lostpointercapture', end);
    },
    { passive: true }
  );
}
