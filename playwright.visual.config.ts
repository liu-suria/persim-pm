import base from './playwright.config';

/** Visual regression config: same servers as the smoke suite, snapshots in VISUAL_BASELINE_DIR. */
export default {
  ...base,
  testDir: './e2e/visual',
  testMatch: /.*\.visual\.ts/,
  retries: 1,
  snapshotPathTemplate: `${process.env.VISUAL_BASELINE_DIR ?? '.visual-baseline'}/{arg}{ext}`,
};
