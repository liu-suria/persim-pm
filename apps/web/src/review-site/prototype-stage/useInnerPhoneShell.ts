import { useEffect, type Dispatch, type SetStateAction } from 'react';
import type { ReviewPage } from '../types';
const INNER_PHONE_SHELL_SELECTOR =
  '.phone-frame, .phone-shell, .iphone-frame, .device-mockup, .screen-phone';

/** Detect legacy phone frames from the page markup while preserving the opaque sandbox. */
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
        // The shell is optional when the renderer is unavailable.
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
}
