import { useCallback, useEffect, type Dispatch, type SetStateAction } from 'react';
import type { ReviewPage } from '../types';
const INNER_PHONE_SHELL_SELECTOR =
  '.phone-frame, .phone-shell, .iphone-frame, .device-mockup, .screen-phone';

const INNER_PHONE_STRIP_CSS = `${INNER_PHONE_SHELL_SELECTOR} { border: none !important; box-shadow: none !important; border-radius: 0 !important; width: 100% !important; max-width: 100% !important; margin: 0 !important; }`;

/**
 * Legacy mobile pages sometimes embed their own phone frame(s). Detect them, from the iframe
 * DOM when it is readable and from the fetched markup when the sandbox is opaque.
 */
export function useInnerPhoneShell({
  isMobile,
  isMobileScreenPage,
  page,
  pageEntries,
  activeEntryFile,
  buildRenderUrl,
  setInnerPhoneShellCount,
  setIframeHasInnerPhoneShell,
}: {
  isMobile: boolean;
  isMobileScreenPage: boolean;
  page: ReviewPage;
  pageEntries: Array<{ file: string }>;
  activeEntryFile: string;
  buildRenderUrl: (entryFile?: string, includeMobileViewport?: boolean) => string;
  setInnerPhoneShellCount: Dispatch<SetStateAction<number>>;
  setIframeHasInnerPhoneShell: Dispatch<SetStateAction<boolean>>;
}) {
  // Fallback HTML inspection when iframe uses an opaque sandbox (contentDocument === null)
  useEffect(() => {
    if (!isMobile || isMobileScreenPage || typeof DOMParser === 'undefined') {
      setIframeHasInnerPhoneShell(false);
      setInnerPhoneShellCount(0);
      return;
    }

    const analyzeMarkup = (htmlText: string) => {
      if (!htmlText.trim()) return;
      try {
        const doc = new DOMParser().parseFromString(htmlText, 'text/html');
        const shells = doc.querySelectorAll(INNER_PHONE_SHELL_SELECTOR);
        const count = shells.length;
        setInnerPhoneShellCount(count);
        if (count > 1) {
          setIframeHasInnerPhoneShell(true);
          return;
        }
        if (count === 1) {
          const singleEl = shells[0];
          const strippedByServerViewport =
            singleEl.classList.contains('screen-phone') ||
            (htmlText.includes('data-review-viewport') && htmlText.includes('phone-frame'));
          setIframeHasInnerPhoneShell(!strippedByServerViewport);
          return;
        }
        setIframeHasInnerPhoneShell(false);
      } catch {
        setIframeHasInnerPhoneShell(false);
      }
    };

    if (page.previewHtml?.trim() && pageEntries.length <= 1) {
      analyzeMarkup(page.previewHtml);
      return;
    }

    const controller = new AbortController();
    const probeUrl = buildRenderUrl(activeEntryFile || undefined, true);
    fetch(probeUrl, { credentials: 'same-origin', signal: controller.signal })
      .then(res => (res.ok ? res.text() : ''))
      .then(htmlText => {
        if (!controller.signal.aborted && htmlText) {
          analyzeMarkup(htmlText);
        }
      })
      .catch(() => {
        // Fallback handled in onLoad
      });
    return () => controller.abort();
  }, [
    activeEntryFile,
    buildRenderUrl,
    isMobile,
    isMobileScreenPage,
    page.id,
    page.previewHtml,
    pageEntries.length,
  ]);

  const handleMobileFrameLoad = useCallback(
    (iframe: HTMLIFrameElement | null) => {
      if (!isMobile || isMobileScreenPage || !iframe) return;
      try {
        const doc = iframe.contentDocument;
        if (!doc) return; // Opaque sandbox origin: handled by markup probe above
        const shells = doc.querySelectorAll(INNER_PHONE_SHELL_SELECTOR);
        setInnerPhoneShellCount(shells.length);
        if (shells.length === 0) {
          setIframeHasInnerPhoneShell(false);
          return;
        }
        if (shells.length === 1 && pageEntries.length === 1 && !isMobileScreenPage) {
          if (!doc.querySelector('style[data-suria-inner-phone-strip]')) {
            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-suria-inner-phone-strip', '1');
            styleEl.textContent = INNER_PHONE_STRIP_CSS;
            (doc.head || doc.documentElement).appendChild(styleEl);
          }
          setIframeHasInnerPhoneShell(false);
          return;
        }
        setIframeHasInnerPhoneShell(true);
      } catch {
        // Cross-origin / sandboxed frame fallback
      }
    },
    [isMobile, isMobileScreenPage, pageEntries.length]
  );

  return handleMobileFrameLoad;
}
