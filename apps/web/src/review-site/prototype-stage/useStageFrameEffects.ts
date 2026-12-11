import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { resolveViewTarget, type NavRef } from '@persim/shared';
import { isCurrentPrototypeMessage } from '../../components/IsolatedPrototypeFrame';
import type { ReviewPage } from '../types';

type StageEntry = { code: string; title: string; file: string };

/**
 * The one v2 navigation listener for the active prototype frame: `back` returns to the first sub-screen,
 * `view` opens the matching sub-screen, `page` selects the sibling (or any) page with that code.
 */
export function usePrototypeNavigateMessages({ pageId, pageEntries, siblingPages, allPages, onSelectPage, openEntry, enabled = true }: {
  pageId: string;
  pageEntries: StageEntry[];
  siblingPages: ReviewPage[];
  allPages: ReviewPage[];
  onSelectPage: (pageId: string) => void;
  openEntry: (file: string) => void;
  enabled?: boolean;
}) {
  useEffect(() => {
    if (!enabled) return;
    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; v?: number; ref?: NavRef } | null;
      if (!msg || msg.type !== 'suria:navigate-page' || msg.v !== 2 || !msg.ref) return;
      if (!isCurrentPrototypeMessage(ev, pageId)) return;

      if (msg.ref.kind === 'back') {
        const fallback = pageEntries[0];
        if (fallback) openEntry(fallback.file);
        return;
      }

      if (msg.ref.kind === 'view') {
        const matched = resolveViewTarget(
          pageEntries.map(e => ({ key: e.file.replace(/\.html$/i, ''), legacyFile: e.file, code: e.code, entry: e })),
          msg.ref.view
        )?.entry;
        if (matched) openEntry(matched.file);
        return;
      }

      if (msg.ref.kind === 'page') {
        const targetKey = msg.ref.pageKey.trim().toLowerCase();
        const matchPage = (list: ReviewPage[]) =>
          list.find(pg => {
            const c = (pg.code ?? '').trim().toLowerCase();
            return c === targetKey || c.replace(/-v\d+$/i, '') === targetKey;
          });
        const target = matchPage(siblingPages) ?? matchPage(allPages);
        if (target) onSelectPage(target.id);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [enabled, pageId, pageEntries, siblingPages, allPages, onSelectPage, openEntry]);
}

/** Zoom that fits the phone frame into the scroll area, recomputed as the area resizes. */
export function useMobileFitZoom({ scrollArea, isMobile, mobileDisplay, entryCount, rawOuterW, rawOuterH, railsVisible }: {
  scrollArea: RefObject<HTMLDivElement | null>;
  isMobile: boolean;
  mobileDisplay: 'single' | 'storyboard';
  entryCount: number;
  rawOuterW: number;
  rawOuterH: number;
  railsVisible: boolean;
}): number {
  const [mobileFitZoom, setMobileFitZoom] = useState<number>(0.82);
  useEffect(() => {
    if (!isMobile) return;
    const el = scrollArea.current;
    if (!el) return;
    const updateZoom = () => {
      const h = el.clientHeight;
      const w = el.clientWidth;
      if (h > 200) {
        const reserve = 48;
        const hScale = (h - reserve) / rawOuterH;
        // The spec panel sits beside the phone only from xl (1280px); below that it stacks underneath.
        const besidePanel = railsVisible && window.innerWidth >= 1280;
        const wAvail = Math.max(360, w - (besidePanel ? 440 : 64));
        const wScale = wAvail / rawOuterW;
        const computed = Math.min(1, Math.max(0.42, Math.min(hScale, wScale)));
        setMobileFitZoom(Math.round(computed * 100) / 100);
      }
    };
    updateZoom();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateZoom);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollArea, isMobile, mobileDisplay, entryCount, rawOuterH, rawOuterW, railsVisible]);
  return mobileFitZoom;
}

/** Keeps the active sub-screen tab centred in its horizontal strip. */
export function useCenterActiveTab(navStripRef: RefObject<HTMLDivElement | null>, activeNavIdx: number, itemCount: number) {
  useLayoutEffect(() => {
    const strip = navStripRef.current;
    const button = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (!strip || !button) return;
    const align = () => {
      const tab = button.getBoundingClientRect();
      const viewport = strip.getBoundingClientRect();
      strip.scrollTo({
        left: strip.scrollLeft + tab.left - viewport.left - (strip.clientWidth - tab.width) / 2,
        behavior: 'instant',
      });
    };
    align();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(align);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [navStripRef, activeNavIdx, itemCount]);
}
