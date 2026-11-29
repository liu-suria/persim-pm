export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function smoothScroll(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

function overlayKind(el: HTMLElement): string {
  return ['bottom', 'right', 'left', 'fade'].find(kind => el.classList.contains('ui-overlay-' + kind)) ?? 'dialog';
}

let installed = false;

export function installOverlayExitMotion(): void {
  if (installed || typeof MutationObserver === 'undefined') return;
  installed = true;
  const ghosts = new Map<HTMLElement, string>();
  const remove = (el: HTMLElement) => {
    if (ghosts.delete(el)) el.remove();
  };
  const observer = new MutationObserver(records => {
    if (ghosts.size) {
      for (const [ghost, kind] of ghosts) {
        if (!ghost.isConnected || Array.from(document.getElementsByClassName('ui-overlay')).some(el =>
          el instanceof HTMLElement && !el.classList.contains('ui-overlay-exiting') && overlayKind(el) === kind
        )) remove(ghost);
      }
    }
    for (const { target, removedNodes } of records) {
      // A navigation or sign-out removes the owning subtree too. Only animate a directly closed layer.
      if (!(target instanceof HTMLElement) || !target.isConnected) continue;
      for (const node of removedNodes) {
        if (!(node instanceof HTMLElement) || node.isConnected || !node.matches('.ui-overlay:not(.ui-overlay-exiting)')) continue;
        if (prefersReducedMotion() || document.hidden || node.querySelector('iframe,video,audio,object,embed,input[type=password]')) continue;
        const kind = overlayKind(node);
        if (Array.from(document.getElementsByClassName('ui-overlay')).some(el =>
          el instanceof HTMLElement && !el.classList.contains('ui-overlay-exiting') && overlayKind(el) === kind
        )) continue;
        for (const [ghost, previous] of ghosts) if (previous === kind) remove(ghost);
        node.classList.add('ui-overlay-exiting');
        if (kind === 'bottom') {
          for (const child of node.children) if (child instanceof HTMLElement) child.style.animation = '';
        }
        node.inert = true;
        node.setAttribute('aria-hidden', 'true');
        target.appendChild(node);
        ghosts.set(node, kind);
        // Wait for the real exit. A nested spinner or progress indicator must never retain the layer.
        const animations = [node, ...node.children].flatMap(el => el.getAnimations())
          .filter(animation => animation instanceof CSSAnimation && /out|sink/.test(animation.animationName));
        void Promise.allSettled(animations.map(animation => animation.finished)).then(() => remove(node));
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  installSheetDragToDismiss();
}

/** Only the sheet handle owns pointer gestures. Buttons and the scrolling list keep native interactions. */
function installSheetDragToDismiss(): void {
  const latestGrab = new WeakMap<HTMLElement, PointerEvent>();
  document.addEventListener('pointerdown', down => {
    if (down.button !== 0 || !down.isPrimary || !(down.target instanceof Element)) return;
    const handle = down.target.closest<HTMLElement>('[data-sheet-handle]');
    const panel = handle?.parentElement;
    const overlay = panel?.parentElement;
    const scrim = overlay?.firstElementChild;
    if (!handle || !panel || !overlay?.matches('.ui-overlay-bottom:not(.ui-overlay-exiting)') || !(scrim instanceof HTMLElement)) return;
    const { height } = panel.getBoundingClientRect();
    const transform = getComputedStyle(panel).transform;
    const start = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
    const place = (offset: number) => {
      panel.style.transform = 'translateY(' + offset + 'px)';
      scrim.style.opacity = String(1 - Math.min(1, offset / Math.max(1, height)) * 0.8);
    };
    latestGrab.set(panel, down);
    handle.setPointerCapture(down.pointerId);
    panel.style.animation = 'none';
    panel.style.transition = 'none';
    scrim.style.animation = 'none';
    scrim.style.transition = 'none';
    place(start);
    let lastY = down.clientY;
    let lastTime = down.timeStamp;
    let velocity = 0;

    const move = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) return;
      const delta = event.clientY - lastY;
      if (event.timeStamp > lastTime) velocity = delta / (event.timeStamp - lastTime);
      lastY = event.clientY;
      lastTime = event.timeStamp;
      place(Math.max(0, start + event.clientY - down.clientY));
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.removeEventListener('lostpointercapture', end);
      const dy = event.clientY - down.clientY;
      const flick = dy >= 18 && event.timeStamp - lastTime <= 80 && velocity > 0.5;
      if (event.type === 'pointerup' && (dy > height / 4 || flick)) scrim.click();
      // CSS exits use the dragged transform as their starting point. A retained sheet springs back.
      requestAnimationFrame(() => {
        if (!overlay.isConnected || overlay.classList.contains('ui-overlay-exiting') || latestGrab.get(panel) !== down) return;
        panel.style.transition = 'transform var(--dur-base) var(--ease-spring)';
        scrim.style.transition = 'opacity var(--dur-base) var(--ease-standard)';
        panel.style.transform = '';
        scrim.style.opacity = '';
      });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
  }, { passive: true });
}
