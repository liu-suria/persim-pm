import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardViewMode } from './FlowBoardToolbar';

/** Briefly highlights one storyboard node; a newer pulse replaces the previous one. */
export function useNodePulse() {
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pulseNodeHighlight = useCallback((nodeId: string) => {
    setHighlightedNodeId(nodeId);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedNodeId(prev => (prev === nodeId ? null : prev));
    }, 1800);
  }, []);
  useEffect(() => () => {
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
  }, []);
  return { highlightedNodeId, pulseNodeHighlight };
}

/**
 * Board view mode and immersive state. Roam and panorama open immersive; the state is broadcast to
 * ReviewSiteApp and PrototypeStage, and Esc there exits through `persim:review-exit-immersion`.
 */
export function useImmersiveBoardMode(
  onImmersiveChange?: (active: boolean) => void,
  externalMode?: BoardViewMode,
  onModeChange?: (mode: BoardViewMode) => void,
) {
  const [internalMode, setInternalMode] = useState<BoardViewMode>('flowchart');
  const [immersiveMode, setImmersiveMode] = useState<boolean>(false);
  const boardViewMode = externalMode ?? internalMode;

  const setBoardViewMode = useCallback((next: BoardViewMode) => {
    setInternalMode(next);
    onModeChange?.(next);
  }, [onModeChange]);

  const handleViewModeChange = useCallback((next: BoardViewMode) => {
    setInternalMode(next);
    onModeChange?.(next);
  }, [onModeChange]);

  useEffect(() => {
    onImmersiveChange?.(immersiveMode);
    window.dispatchEvent(new CustomEvent('persim:review-immersion', { detail: { active: immersiveMode } }));
  }, [immersiveMode, onImmersiveChange]);

  useEffect(() => {
    const onExit = () => setImmersiveMode(false);
    window.addEventListener('persim:review-exit-immersion', onExit);
    return () => {
      window.removeEventListener('persim:review-exit-immersion', onExit);
      onImmersiveChange?.(false);
      window.dispatchEvent(new CustomEvent('persim:review-immersion', { detail: { active: false } }));
    };
  }, [onImmersiveChange]);

  return { boardViewMode, setBoardViewMode, immersiveMode, setImmersiveMode, handleViewModeChange };
}

