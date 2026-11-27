/**
 * v2.13 motion runtime.
 *
 * Overlays in this app are rendered conditionally (`{open && <div className="ui-overlay">…}`), so React
 * removes them instantly and there is no chance to play an exit. Instead of rewriting ~45 call sites,
 * we watch for `.ui-overlay` elements leaving the document and put the detached node back for one
 * short exit animation. The node is inert and ignores the pointer while it fades, React never sees it
 * again (it no longer owns a removed node), and nothing runs when no overlay is mounted.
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

let installed = false;

export function installOverlayExitMotion(): void {
  if (installed || typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  installed = true;

  const live = document.getElementsByClassName('ui-overlay');
  const known = new Set<HTMLElement>();
  let ghosts = 0;

  const play = (el: HTMLElement) => {
    if (prefersReducedMotion() || ghosts >= MAX_GHOSTS) return;
    // An overlay nested in another known overlay leaves with its parent.
    for (const other of known) {
      if (other !== el && other.contains(el)) return;
    }
    ghosts += 1;
    el.classList.add('ui-overlay-exiting');
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('inert', '');
    // Re-attaching an iframe would reload it; blank it so the exit costs nothing.
    el.querySelectorAll('iframe').forEach((frame) => {
      frame.removeAttribute('src');
      frame.removeAttribute('srcdoc');
    });
    document.body.appendChild(el);
    window.setTimeout(() => {
      el.remove();
      ghosts -= 1;
    }, EXIT_MS);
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
      if (!el.classList.contains('ui-overlay-exiting')) known.add(el);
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
      const top = panel.getBoundingClientRect().top;
      if (down.clientY - top > HANDLE_PX) return;

      const startY = down.clientY;
      let lastY = startY;
      let lastT = down.timeStamp;
      let velocity = 0;
      const height = panel.getBoundingClientRect().height || 1;
      panel.style.transition = 'none';
      panel.style.animation = 'none';
      try {
        panel.setPointerCapture(down.pointerId);
      } catch {
        /* ignore */
      }

      const move = (e: PointerEvent) => {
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
      const end = (e: PointerEvent) => {
        panel.removeEventListener('pointermove', move);
        panel.removeEventListener('pointerup', end);
        panel.removeEventListener('pointercancel', end);
        const dy = Math.max(0, e.clientY - startY);
        const dismiss = e.type === 'pointerup' && (dy > height * 0.25 || velocity > 0.5);
        if (dismiss) {
          // Continue from where the finger left it: the exit keyframes only define `to`, so they start
          // from this inline offset instead of jumping back first.
          panel.style.transition = '';
          panel.style.animation = '';
          scrim.click();
          // The unsaved-input guard (overlay-behavior.ts) may keep the sheet open: spring back then.
          requestAnimationFrame(() => {
            if (overlay.isConnected && !overlay.classList.contains('ui-overlay-exiting')) springBack();
          });
          return;
        }
        springBack();
      };
      const springBack = () => {
        panel.style.animation = 'none';
        panel.style.transition = 'transform var(--dur-base) var(--ease-spring)';
        scrim.style.transition = 'opacity var(--dur-base) var(--ease-standard)';
        panel.style.transform = '';
        scrim.style.opacity = '';
        window.setTimeout(() => {
          panel.style.transition = '';
          panel.style.animation = '';
          scrim.style.transition = '';
        }, 260);
      };
      panel.addEventListener('pointermove', move);
      panel.addEventListener('pointerup', end);
      panel.addEventListener('pointercancel', end);
    },
    { passive: true }
  );
}
