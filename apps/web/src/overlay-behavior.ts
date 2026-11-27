import { confirmMessage } from './components/ui/feedback';

/**
 * v2.13 one behaviour for every `.ui-overlay` (dialogs, drawers, sheets) without touching each call site:
 *   - Esc closes the top-most overlay (by clicking its scrim, so the overlay's own close logic runs)
 *   - typed-in overlays ask before a scrim click / Esc throws the input away
 *   - forms get their first field focused on open; focus returns to the opener on close
 *   - ⌘/Ctrl+Enter submits the overlay's form
 * Overlays opt out of the dirty guard with `data-no-dirty-guard`; the shared confirm dialog
 * (role="alertdialog") is never guarded or auto-closed here because it manages itself.
 */

const BYPASS = Symbol('overlay-bypass');

function liveOverlays(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.ui-overlay:not(.ui-overlay-exiting)')).filter(
    (el) => el.getAttribute('role') !== 'alertdialog'
  );
}

function scrimOf(overlay: HTMLElement): HTMLElement {
  if (overlay.classList.contains('ui-overlay-solo') || overlay.classList.contains('ui-overlay-fade')) return overlay;
  return (overlay.firstElementChild as HTMLElement | null) ?? overlay;
}

function panelOf(overlay: HTMLElement): HTMLElement {
  return (overlay.lastElementChild as HTMLElement | null) ?? overlay;
}

/** Whether React gave this element a click handler (i.e. the scrim really closes the overlay). */
function closesOnClick(el: HTMLElement): boolean {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  const props = key ? (el as unknown as Record<string, { onClick?: unknown }>)[key] : undefined;
  return typeof props?.onClick === 'function';
}

const dirty = new WeakSet<HTMLElement>();
const openers = new WeakMap<HTMLElement, HTMLElement | null>();

async function requestClose(overlay: HTMLElement) {
  if (dirty.has(overlay) && !overlay.hasAttribute('data-no-dirty-guard')) {
    const ok = await confirmMessage('放弃刚才填写的内容？\n关闭后未保存的输入不会保留。', {
      confirmLabel: '放弃',
      cancelLabel: '继续编辑',
      danger: true,
    });
    if (!ok || !overlay.isConnected) return;
  }
  const scrim = scrimOf(overlay);
  const evt = new MouseEvent('click', { bubbles: true, cancelable: true });
  (evt as unknown as Record<symbol, boolean>)[BYPASS] = true;
  scrim.dispatchEvent(evt);
}

let installed = false;

export function installOverlayBehavior(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const modalSelector = '.ui-overlay:not(.ui-overlay-exiting)';
  const topModal = () => document.querySelector<HTMLElement>(modalSelector + '[role="alertdialog"]') ??
    Array.from(document.querySelectorAll<HTMLElement>(modalSelector)).at(-1);
  let previousFocus: HTMLElement | null = null;
  document.addEventListener('focusin', event => {
    if (event.relatedTarget instanceof HTMLElement) previousFocus = event.relatedTarget;
  }, true);
  const madeInert = new Set<HTMLElement>();
  let dialogId = 0;
  function syncBackground() {
    const top = topModal();
    const background = new Set<HTMLElement>();
    for (let child = top; child && child !== document.body; child = child.parentElement ?? undefined) {
      for (const sibling of child.parentElement?.children ?? []) {
        if (sibling !== child && sibling instanceof HTMLElement) background.add(sibling);
      }
    }
    for (const el of madeInert) {
      if (!background.has(el)) { el.inert = false; madeInert.delete(el); }
    }
    for (const el of background) {
      if (!el.inert) { el.inert = true; madeInert.add(el); }
    }
    if (!top || top.getAttribute('role') === 'alertdialog') return;
    const panel = top.querySelector<HTMLElement>('[role="dialog"]') ?? panelOf(top);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.tabIndex = -1;
    if (!panel.hasAttribute('aria-label') && !panel.hasAttribute('aria-labelledby')) {
      const heading = panel.querySelector('h1,h2,h3,h4');
      if (heading) {
        if (!heading.id) heading.id = 'overlay-heading-' + ++dialogId;
        panel.setAttribute('aria-labelledby', heading.id);
      } else panel.setAttribute('aria-label', '对话框');
    }
  }
  document.addEventListener('keydown', event => {
    const top = topModal();
    if (!top || event.key !== 'Tab') return;
    const targets = Array.from(top.querySelectorAll<HTMLElement>(
      'button,a[href],input,textarea,select,[tabindex],iframe'
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length);
    const first = targets[0], last = targets.at(-1);
    const current = document.activeElement;
    if (!first || !top.contains(current) || (event.shiftKey ? current === first : current === last)) {
      event.preventDefault();
      (event.shiftKey ? last ?? panelOf(top) : first ?? panelOf(top)).focus();
    }
  }, true);

  // Anything typed inside an overlay marks it dirty.
  document.addEventListener(
    'input',
    (e) => {
      const field = e.target as HTMLInputElement | HTMLTextAreaElement | null;
      const overlay = field?.closest<HTMLElement>('.ui-overlay');
      if (!overlay || !field) return;
      // Search / filter boxes are navigation, not content: never guard them.
      const hint = `${field.getAttribute('type') ?? ''} ${field.getAttribute('placeholder') ?? ''} ${field.getAttribute('role') ?? ''}`;
      if (/search|combobox|搜索|筛选|查找|过滤/i.test(hint)) return;
      dirty.add(overlay);
    },
    true
  );

  // Scrim clicks on a dirty overlay are held until the user confirms.
  document.addEventListener(
    'click',
    (e) => {
      if ((e as unknown as Record<symbol, boolean>)[BYPASS]) return;
      const target = e.target as HTMLElement | null;
      const overlay = target?.closest<HTMLElement>('.ui-overlay');
      if (!overlay || overlay.getAttribute('role') === 'alertdialog') return;
      if (target !== scrimOf(overlay)) return;
      if (!dirty.has(overlay) || overlay.hasAttribute('data-no-dirty-guard')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void requestClose(overlay);
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    // A shared confirm / prompt dialog owns the keyboard while it is open (it handles its own keys);
    // nothing underneath may be closed or submitted through it.
    if (document.querySelector('.ui-overlay[role="alertdialog"]:not(.ui-overlay-exiting)')) return;
    const overlays = liveOverlays();
    const top = overlays[overlays.length - 1];
    if (!top) return;
    if (e.key === 'Escape') {
      // Let an open native picker / combobox inside the overlay handle its own Esc first.
      const active = document.activeElement as HTMLElement | null;
      if (active?.getAttribute('aria-expanded') === 'true') return;
      // Overlays whose backdrop does not close them (full-screen viewers) keep their own Esc logic.
      if (!closesOnClick(scrimOf(top))) return;
      e.preventDefault();
      // The overlay's own Esc handler must not close it behind the unsaved-input question.
      e.stopPropagation();
      void requestClose(top);
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      // Only the form the focus is in, never a held-down repeat, and only while its submit button is
      // usable — so a busy (disabled) submit cannot be fired twice from the keyboard.
      if (e.repeat) return;
      const form = (document.activeElement as HTMLElement | null)?.closest('form');
      if (!form || !top.contains(form)) return;
      const submit = form.querySelector<HTMLButtonElement | HTMLInputElement>('button[type="submit"], input[type="submit"]');
      if (!submit || submit.disabled) return;
      e.preventDefault();
      form.requestSubmit(submit);
    }
  });

  // Focus management on open / close.
  const seen = new WeakSet<HTMLElement>();
  const observer = new MutationObserver(() => {
    const before = document.activeElement as HTMLElement | null;
    syncBackground();
    const currentOverlays = document.querySelectorAll<HTMLElement>(modalSelector);
    for (const overlay of currentOverlays) {
      if (seen.has(overlay)) continue;
      seen.add(overlay);
      const opener = before && overlay.contains(before) ? previousFocus : before;
      openers.set(overlay, opener && opener !== document.body ? opener : null);
      if (overlay.getAttribute('role') === 'alertdialog') continue;
      // On touch devices an auto-focused field would pop the keyboard over the sheet.
      if (window.matchMedia?.('(pointer: coarse)').matches) continue;
      requestAnimationFrame(() => {
        if (overlay !== topModal() || overlay.contains(document.activeElement)) return;
        const field = panelOf(overlay).querySelector<HTMLElement>(
          'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])'
        );
        (field ?? panelOf(overlay).querySelector<HTMLElement>('button:enabled') ?? panelOf(overlay)).focus({ preventScroll: true });
      });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // Restore focus when an overlay leaves (motion.ts may re-attach it briefly as an inert ghost).
  const restored = new WeakSet<HTMLElement>();
  const restore = new MutationObserver((records) => {
    for (const r of records) {
      r.removedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        const overlays = node.matches('.ui-overlay') ? [node] : Array.from(node.querySelectorAll<HTMLElement>('.ui-overlay'));
        for (const overlay of overlays) {
          if (restored.has(overlay) || !openers.has(overlay)) continue;
          restored.add(overlay);
          const opener = openers.get(overlay);
          if (opener?.isConnected && (document.activeElement === document.body || !document.activeElement)) {
            opener.focus({ preventScroll: true });
          }
        }
      });
    }
  });
  restore.observe(document.body, { childList: true, subtree: true });
}
