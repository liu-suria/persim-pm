import { endpointFormFactor } from '@persim/shared';
import type { ReviewEndpoint } from '../types';

interface StageViewport {
  isMobile: boolean;
  rawInnerW: number;
  rawInnerH: number;
  frameMode: 'auto' | 'phone' | 'tablet' | 'none';
  bezelPx: number;
  rawOuterW: number;
  rawOuterH: number;
}

export function resolveStageViewport(
  endpoint: Pick<ReviewEndpoint, 'kind' | 'viewportWidth' | 'viewportHeight' | 'deviceFrame'> | null,
  isMobileScreenPage: boolean
): StageViewport {
  const formFactor = endpoint ? endpointFormFactor(endpoint.kind) : null;
  const isTablet = formFactor === 'tablet';
  const hasCustomFramedViewport =
    endpoint?.deviceFrame === 'phone' ||
    endpoint?.deviceFrame === 'tablet' ||
    ((endpoint?.viewportWidth ?? 0) > 0 && formFactor !== 'desktop');
  const isMobile =
    isMobileScreenPage ||
    hasCustomFramedViewport ||
    formFactor === 'phone' ||
    isTablet;

  const rawInnerW =
    endpoint?.viewportWidth && endpoint.viewportWidth > 0
      ? endpoint.viewportWidth
      : isTablet
        ? 1024
        : 391;
  const rawInnerH =
    endpoint?.viewportHeight && endpoint.viewportHeight > 0
      ? endpoint.viewportHeight
      : isTablet
        ? 768
        : 850;
  const frameMode =
    endpoint?.deviceFrame && endpoint.deviceFrame !== 'auto'
      ? endpoint.deviceFrame
      : isTablet
        ? 'tablet'
        : 'auto';
  const bezelPx = frameMode === 'none' ? 0 : frameMode === 'tablet' ? 6 : 8;
  const rawOuterW = rawInnerW + bezelPx * 2;
  const rawOuterH = rawInnerH + bezelPx * 2;

  return {
    isMobile,
    rawInnerW,
    rawInnerH,
    frameMode,
    bezelPx,
    rawOuterW,
    rawOuterH,
  };
}

export function resolveStoryboardFrameMetrics(opts?: {
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
}) {
  const isTablet = Boolean(opts?.isTablet);
  const nativeW =
    opts?.viewportWidth && opts.viewportWidth > 0
      ? opts.viewportWidth
      : isTablet
        ? 1024
        : 390;
  const nativeH =
    opts?.viewportHeight && opts.viewportHeight > 0
      ? opts.viewportHeight
      : isTablet
        ? 768
        : 844;
  const isWideFrame = isTablet || nativeW > 500;
  const canvasFrameW = isWideFrame ? 460 : 340;
  const canvasScale = canvasFrameW / nativeW;
  const canvasFrameH = Math.round(nativeH * canvasScale);
  const canvasNodeSize = {
    width: canvasFrameW + 16,
    height: canvasFrameH + 44,
  };
  const scaleCard = (presetScale: number) => {
    const scale = isWideFrame ? Math.round(680 * presetScale) / nativeW : presetScale;
    return {
      scale,
      width: Math.round(nativeW * scale),
      height: Math.round(nativeH * scale),
    };
  };
  return {
    nativeW,
    nativeH,
    isWideFrame,
    canvasFrameW,
    canvasFrameH,
    canvasScale,
    canvasNodeSize,
    scaleCard,
  };
}
