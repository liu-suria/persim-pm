import { useEffect } from 'react';
import { isTypingTarget } from './prototype-stage-logic';

type StageEntry = { file: string };
type FlowScreen = { pageId: string } | null | undefined;

function hasOpenModal(): boolean {
  const nodes = document.querySelectorAll('.ui-overlay:not(.ui-overlay-exiting), [role="dialog"], dialog[open]');
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return true;
  }
  return false;
}

/**
 * Stage shortcuts: I toggles the desktop spec drawer (Esc closes it); on the phone single view Esc returns
 * to the storyboard, and ←/→ cycle sub-screens, or step through the flow's screens when there is only one.
 */
export function useStageShortcutKeys({
  isMobile,
  mobileDisplay,
  pinMode,
  pageEntries,
  activeEntryFile,
  desktopSpecDrawerOpen,
  hasActiveFlow,
  prevFlowScreen,
  nextFlowScreen,
  setDesktopSpecDrawerOpen,
  setMobileDisplay,
  selectEntryFile,
  openSingleScreen,
}: {
  isMobile: boolean;
  mobileDisplay: 'single' | 'storyboard';
  pinMode: boolean;
  pageEntries: StageEntry[];
  activeEntryFile: string;
  desktopSpecDrawerOpen: boolean;
  hasActiveFlow: boolean;
  prevFlowScreen: FlowScreen;
  nextFlowScreen: FlowScreen;
  setDesktopSpecDrawerOpen: (update: (open: boolean) => boolean) => void;
  setMobileDisplay: (mode: 'single' | 'storyboard') => void;
  selectEntryFile: (file: string) => void;
  openSingleScreen: (pageId: string) => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (hasOpenModal()) return;
      if (isTypingTarget(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!isMobile && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        setDesktopSpecDrawerOpen(v => !v);
      } else if (!isMobile && e.key === 'Escape' && desktopSpecDrawerOpen) {
        e.preventDefault();
        setDesktopSpecDrawerOpen(() => false);
      } else if (isMobile && mobileDisplay === 'single' && e.key === 'Escape' && !pinMode && hasActiveFlow) {
        e.preventDefault();
        setMobileDisplay('storyboard');
      } else if (isMobile && mobileDisplay === 'single' && pageEntries.length > 1) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const curIdx = Math.max(
            0,
            pageEntries.findIndex(en => en.file === (activeEntryFile || pageEntries[0]?.file))
          );
          const nextIdx =
            e.key === 'ArrowRight'
              ? (curIdx + 1) % pageEntries.length
              : (curIdx - 1 + pageEntries.length) % pageEntries.length;
          const target = pageEntries[nextIdx];
          if (target) selectEntryFile(target.file);
        }
      } else if (isMobile && mobileDisplay === 'single' && pageEntries.length <= 1 && hasActiveFlow) {
        if (e.key === 'ArrowRight' && nextFlowScreen) {
          e.preventDefault();
          openSingleScreen(nextFlowScreen.pageId);
        } else if (e.key === 'ArrowLeft' && prevFlowScreen) {
          e.preventDefault();
          openSingleScreen(prevFlowScreen.pageId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isMobile,
    mobileDisplay,
    pageEntries,
    activeEntryFile,
    desktopSpecDrawerOpen,
    pinMode,
    setMobileDisplay,
    selectEntryFile,
    setDesktopSpecDrawerOpen,
    hasActiveFlow,
    prevFlowScreen,
    nextFlowScreen,
    openSingleScreen,
  ]);
}

/** ←/→/Home/End across the sub-screen tab strip, unless a shortcut above already took the key. */
export function useEntryStripKeys<T>({ navItems, activeNavIdx, isMobile, mobileDisplay, onSelect }: {
  navItems: T[];
  activeNavIdx: number;
  isMobile: boolean;
  mobileDisplay: 'single' | 'storyboard';
  onSelect: (item: T) => void;
}) {
  useEffect(() => {
    if (navItems.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // v2.14.1: the entry handler above already consumed the key, or the phone stage is showing the
      // storyboard (its own layout) — don't move twice / don't kick it back to the single screen.
      if (e.defaultPrevented) return;
      if (hasOpenModal()) return;
      if (isMobile && mobileDisplay !== 'single') return;
      if (isTypingTarget(e.target)) return;

      if (e.key === 'ArrowLeft') {
        const prev = navItems[activeNavIdx - 1];
        if (prev) {
          e.preventDefault();
          onSelect(prev);
        }
      } else if (e.key === 'ArrowRight') {
        const next = navItems[activeNavIdx + 1];
        if (next) {
          e.preventDefault();
          onSelect(next);
        }
      } else if (e.key === 'Home') {
        const first = navItems[0];
        if (first && activeNavIdx !== 0) {
          e.preventDefault();
          onSelect(first);
        }
      } else if (e.key === 'End') {
        const last = navItems[navItems.length - 1];
        if (last && activeNavIdx !== navItems.length - 1) {
          e.preventDefault();
          onSelect(last);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeNavIdx, onSelect, navItems, isMobile, mobileDisplay]);
}
