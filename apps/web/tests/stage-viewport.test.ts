import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolveStageViewport } from '../src/review-site/prototype-stage/stage-viewport.ts';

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
