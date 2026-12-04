import { endpointFormFactor } from '@persim/shared';
import type { ReviewEndpoint } from '../types';

export interface StageViewport {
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
