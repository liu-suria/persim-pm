import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  resolveStageViewport,
  resolveStoryboardFrameMetrics,
} from '../src/review-site/prototype-stage/stage-viewport.ts';

it('tablet-class endpoints use framed tablet viewport with 1024x768 default when viewportWidth is 0', () => {
  for (const kind of ['tablet', 'car_hmi', 'pos', 'iot_screen'] as const) {
    const stage = resolveStageViewport(
      { kind, viewportWidth: 0, viewportHeight: 0, deviceFrame: 'auto' },
      false
    );
    assert.deepEqual(
      stage,
      {
        isMobile: true,
        rawInnerW: 1024,
        rawInnerH: 768,
        frameMode: 'tablet',
        bezelPx: 6,
        rawOuterW: 1036,
        rawOuterH: 780,
      },
      `kind=${kind}`
    );
  }
});

it('tablet-class endpoints honor explicit viewport dimensions and deviceFrame overrides', () => {
  const custom = resolveStageViewport(
    { kind: 'car_hmi', viewportWidth: 1280, viewportHeight: 720, deviceFrame: 'none' },
    false
  );
  assert.deepEqual(custom, {
    isMobile: true,
    rawInnerW: 1280,
    rawInnerH: 720,
    frameMode: 'none',
    bezelPx: 0,
    rawOuterW: 1280,
    rawOuterH: 720,
  });
});

it('phone and desktop endpoints keep their existing defaults', () => {
  const phone = resolveStageViewport(
    { kind: 'mobile', viewportWidth: 0, viewportHeight: 0, deviceFrame: 'auto' },
    false
  );
  assert.deepEqual(phone, {
    isMobile: true,
    rawInnerW: 391,
    rawInnerH: 850,
    frameMode: 'auto',
    bezelPx: 8,
    rawOuterW: 407,
    rawOuterH: 866,
  });

  const desktop = resolveStageViewport(
    { kind: 'web', viewportWidth: 0, viewportHeight: 0, deviceFrame: 'auto' },
    false
  );
  assert.equal(desktop.isMobile, false);
});

it('storyboard frame metrics render tablet endpoints at tablet viewport ratio while preserving 390x844 phone defaults', () => {
  const tabletDefault = resolveStoryboardFrameMetrics({
    viewportWidth: 1024,
    viewportHeight: 768,
    isTablet: true,
  });
  assert.equal(tabletDefault.nativeW, 1024);
  assert.equal(tabletDefault.nativeH, 768);
  assert.equal(tabletDefault.isWideFrame, true);
  assert.equal(tabletDefault.canvasFrameW, 460);
  assert.equal(tabletDefault.canvasFrameH, 345);
  assert.deepEqual(tabletDefault.canvasNodeSize, { width: 476, height: 389 });
  assert.deepEqual(tabletDefault.scaleCard(0.68), {
    scale: 462 / 1024,
    width: 462,
    height: 347,
  });

  const carHmi = resolveStoryboardFrameMetrics({
    viewportWidth: 1280,
    viewportHeight: 720,
    isTablet: true,
  });
  assert.equal(carHmi.nativeW, 1280);
  assert.equal(carHmi.nativeH, 720);
  assert.equal(carHmi.canvasFrameW, 460);
  assert.equal(carHmi.canvasFrameH, 259);

  const phoneDefault = resolveStoryboardFrameMetrics({ isTablet: false });
  assert.equal(phoneDefault.nativeW, 390);
  assert.equal(phoneDefault.nativeH, 844);
  assert.equal(phoneDefault.isWideFrame, false);
  assert.equal(phoneDefault.canvasFrameW, 340);
  assert.equal(phoneDefault.canvasFrameH, 736);
  assert.deepEqual(phoneDefault.canvasNodeSize, { width: 356, height: 780 });
  assert.deepEqual(phoneDefault.scaleCard(0.68), {
    scale: 0.68,
    width: 265,
    height: 574,
  });
});
