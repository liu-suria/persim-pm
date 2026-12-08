import { useEffect, useRef, type RefObject } from 'react';
import type { RequirementFlowView } from '@persim/shared';
import type { FlowchartNodeLayout } from './flow-dag-layout';

interface AutoFitZoomInput {
  viewportRef: RefObject<HTMLDivElement | null>;
  flowId: string;
  zoomPct: number;
  fitWidthCounter: number;
  contentWidth: number;
  nodeCount: number;
  onZoomPctChange: (next: number) => void;
}

/**
 * Fits the flowchart to the viewport width on flow entry and whenever the toolbar asks for it
 * (same formula both ways). A zoom the reader chose by hand is kept until the next request.
 */
export function useAutoFitZoom({ viewportRef, flowId, zoomPct, fitWidthCounter, contentWidth, nodeCount, onZoomPctChange }: AutoFitZoomInput) {
  const lastFitCounterRef = useRef<number>(fitWidthCounter);
  const autoFitFlowRef = useRef<string | null>(null);
  const lastAutoAppliedPctRef = useRef<number | null>(null);
  const userManuallyZoomedRef = useRef<boolean>(false);

  useEffect(() => {
    if (autoFitFlowRef.current !== flowId) {
      autoFitFlowRef.current = flowId;
      userManuallyZoomedRef.current = false;
      lastAutoAppliedPctRef.current = null;
    }
  }, [flowId]);

  useEffect(() => {
    if (lastAutoAppliedPctRef.current !== null && zoomPct !== lastAutoAppliedPctRef.current) {
      userManuallyZoomedRef.current = true;
    }
  }, [zoomPct]);

  useEffect(() => {
    const isManual = fitWidthCounter !== lastFitCounterRef.current;
    if (isManual) {
      lastFitCounterRef.current = fitWidthCounter;
      userManuallyZoomedRef.current = false;
    }
    if (!isManual && userManuallyZoomedRef.current) return;
    const el = viewportRef.current;
    if (!el || nodeCount === 0) return;
    const runFit = () => {
      // Use border-box width (invariant to vertical scrollbar presence) so entry == manual fit-width
      const boxWidth = el.getBoundingClientRect().width;
      if (boxWidth < 320) return;
      const pad = 48;
      const fitScaleX = (boxWidth - pad) / Math.max(1, contentWidth);
      const nextPct = Math.min(100, Math.max(55, Math.round((fitScaleX * 100) / 5) * 5));
      lastAutoAppliedPctRef.current = nextPct;
      onZoomPctChange(nextPct);
      requestAnimationFrame(() => {
        el.scrollTo({ left: 0, top: 0, behavior: isManual ? 'smooth' : 'auto' });
      });
    };
    const raf = requestAnimationFrame(runFit);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only on flow entry, toolbar request or content size change
  }, [fitWidthCounter, flowId, contentWidth, nodeCount]);
}

/**
 * Only a prototype frame on this page may drive the flowchart: sandboxed (opaque origin) and one of
 * our prototype iframes, storyboard frames (tabIndex -1, still clickable) included.
 */
function fromPrototypeFrame(ev: MessageEvent): boolean {
  if (ev.origin !== 'null' || !ev.source) return false;
  return Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-prototype-frame]'))
    .some(frame => frame.contentWindow === ev.source);
}

type NavigablePage = { code: string; baseCode?: string | null; entryFile?: string | null };

interface FlowNavigateAnchorsInput {
  pinMode: boolean;
  nodes: readonly FlowchartNodeLayout[];
  flow: RequirementFlowView;
  allFlows?: RequirementFlowView[];
  onJumpToFlow?: (targetFlow: RequirementFlowView, targetPageId?: string) => void;
  onLocalMatch: (nodeId: string) => void;
}

/**
 * Binds in-prototype navigation clicks (v2 data-nav, and the page-code form older pages still send)
 * as live anchors on the 2D flowchart: a target in this flow is selected and scrolled to, a target
 * on another flow of the same endpoint jumps there.
 */
export function useFlowNavigateAnchors({ pinMode, nodes, flow, allFlows, onJumpToFlow, onLocalMatch }: FlowNavigateAnchorsInput) {
  // The callback changes every render; read it through a ref so the listener is not re-bound each time.
  const onLocalMatchRef = useRef(onLocalMatch);
  onLocalMatchRef.current = onLocalMatch;

  useEffect(() => {
    const normalizeKey = (raw: string) => raw.trim().toUpperCase().replace(/-V\d+$/i, '');
    const matchPage = (pg: NavigablePage, key: string, rawCode: string) => {
      const pgCode = pg.code.trim().toUpperCase();
      const pgBase = (pg.baseCode ?? '').trim().toUpperCase();
      if (pgCode === rawCode || pgBase === rawCode) return true;
      return normalizeKey(pgCode) === key || (!!pgBase && normalizeKey(pgBase) === key);
    };
    const onMessage = (ev: MessageEvent) => {
      if (pinMode) return;
      const msg = ev.data;
      // Pure v2: only the runtime's `{ v: 2, ref: { kind: 'page', pageKey } }` message moves the canvas.
      if (!msg || typeof msg !== 'object' || msg.type !== 'suria:navigate-page' || msg.v !== 2) return;
      if (!fromPrototypeFrame(ev)) return;
      const rawCode =
        msg.ref && typeof msg.ref === 'object' && msg.ref.kind === 'page' && typeof msg.ref.pageKey === 'string'
          ? msg.ref.pageKey.trim().toUpperCase()
          : '';
      if (!rawCode) return;
      const key = normalizeKey(rawCode);
      const localMatch = nodes.find(
        item => item.kind === 'page' && item.node.page && matchPage(item.node.page, key, rawCode)
      );
      if (localMatch) {
        onLocalMatchRef.current(localMatch.node.id);
        return;
      }
      if (onJumpToFlow && allFlows && allFlows.length > 0) {
        const candidates = allFlows
          .filter(f => f.id !== flow.id && f.projectFlowStatus !== 'archived' && (!flow.endpointId || f.endpointId === flow.endpointId))
          .sort((a, b) => (b.flowVersionNum ?? 0) - (a.flowVersionNum ?? 0));
        for (const fl of candidates) {
          const stack = [...fl.nodes];
          while (stack.length) {
            const n = stack.shift()!;
            if (n.page && n.pageId && matchPage(n.page, key, rawCode)) {
              onJumpToFlow(fl, n.pageId);
              return;
            }
            if (n.branches?.length) stack.push(...n.branches);
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [pinMode, nodes, allFlows, flow.id, flow.endpointId, onJumpToFlow]);
}
