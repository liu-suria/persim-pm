import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { smoothScroll } from '../motion';

export interface PrdChapter {
  id: string;
  text: string;
  level: number;
}

/**
 * The PRD reader's chapter list and reading position: numbers the rendered h1–h3 as chapters,
 * tracks the chapter at the top of the reading column, the read percentage (and the progress bar
 * through `progressFill`, written without a re-render), whether "back to top" shows, and the
 * chapter filter.
 */
export function usePrdReadingProgress(
  articleRef: RefObject<HTMLElement | null>,
  scrollContainerRef: RefObject<HTMLDivElement | null>,
  markdown: string | null,
) {
  const [chapters, setChapters] = useState<PrdChapter[]>([]);
  const [activeChapterId, setActiveChapterId] = useState('');
  const [tocQuery, setTocQuery] = useState('');
  const progressFill = useRef<HTMLDivElement>(null);
  const [readPercent, setReadPercent] = useState(0);
  const [showBackToTop, setShowBackToTop] = useState(false);

  useLayoutEffect(() => {
    const headings = [...(articleRef.current?.querySelectorAll('h1,h2,h3') ?? [])];
    const parsed = headings.map((h, i) => {
      const id = `prd-section-${i + 1}`;
      h.id = id;
      return { id, text: (h.textContent ?? '').trim(), level: Number(h.tagName.slice(1)) };
    });
    setChapters(parsed);
    if (parsed.length > 0) setActiveChapterId(parsed[0].id);
    if (window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: smoothScroll(), block: 'start' });
    }
  }, [articleRef, markdown]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const headings = chapters.map(ch => document.getElementById(ch.id)).filter(el => el !== null);
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = container.scrollTop;
      const max = container.scrollHeight - container.clientHeight;
      const fraction = max > 0 ? Math.min(1, Math.max(0, top / max)) : 0;
      const threshold = container.getBoundingClientRect().top + 120;
      // Headings are in reading order. Never walk the entire document for a scroll event.
      let low = 0;
      let high = headings.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (headings[mid].getBoundingClientRect().top <= threshold) low = mid + 1;
        else high = mid;
      }
      if (progressFill.current) progressFill.current.style.transform = `scaleX(${fraction})`;
      setReadPercent(Math.round(fraction * 100));
      setShowBackToTop(top > 360);
      if (headings.length) setActiveChapterId(headings[Math.max(0, low - 1)].id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    if (articleRef.current) resize.observe(articleRef.current);
    update();
    container.addEventListener('scroll', schedule, { passive: true });
    return () => {
      container.removeEventListener('scroll', schedule);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [articleRef, scrollContainerRef, chapters, markdown]);

  const minChapterLevel = useMemo(() => (chapters.length > 0 ? Math.min(...chapters.map(c => c.level)) : 1), [chapters]);
  const filteredChapters = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    return q ? chapters.filter(ch => ch.text.toLowerCase().includes(q)) : chapters;
  }, [chapters, tocQuery]);

  const scrollToChapter = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: smoothScroll(), block: 'start' });
    setActiveChapterId(id);
  };

  return {
    chapters, filteredChapters, minChapterLevel, activeChapterId, scrollToChapter,
    tocQuery, setTocQuery, readPercent, progressFill, showBackToTop,
  };
}
