import type { Page } from '@playwright/test';

/** Drag a box between two page points, the way a hand does. */
export async function drawBox(page: Page, from: readonly [number, number], to: readonly [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}
