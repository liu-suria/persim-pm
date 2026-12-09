import { expect, type Page } from '@playwright/test';

/**
 * The workbench folds secondary panels away: requirement sources / outcome / audit sit in a
 * collapsed <details>, the overview's quote intake too, and work-order process panels live
 * behind the "步骤与过程" tab. These helpers open them the way a person would, and are
 * idempotent so a spec can call them again after a reload.
 */
export async function openDetails(page: Page, summaryText: string) {
  const summary = page.locator('summary').filter({ hasText: summaryText }).first();
  await expect(summary).toBeVisible();
  const open = await summary.evaluate((s) => (s.parentElement as HTMLDetailsElement | null)?.open ?? false);
  if (!open) await summary.click();
}

/** Requirement overview: 引用资料、来源与审计 (research sources, quotes, references, outcome, audit). */
export const openRequirementSources = (page: Page) => openDetails(page, '引用资料、来源与审计');

/** Project overview: 原话速记与需求收集 (the 先记原话 intake box). */
export const openProjectIntake = (page: Page) => openDetails(page, '原话速记与需求收集');

/** Work-order detail: the 步骤与过程 tab (decisions, steps, timings, references, replays, audit). */
export async function openWorkOrderProcess(page: Page) {
  const tab = page.getByRole('button', { name: /^步骤与过程/ });
  // The detail view picks its default lower tab once the order's annotations arrive, which can
  // land just after an early click; retry until the selection holds.
  await expect(async () => {
    await tab.click();
    await expect(tab).toHaveClass(/bg-stone-900/, { timeout: 1_000 });
    await page.waitForTimeout(300);
    await expect(tab).toHaveClass(/bg-stone-900/, { timeout: 100 });
  }).toPass({ timeout: 15_000 });
}
