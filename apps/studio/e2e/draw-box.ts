import type { Page } from '@playwright/test';

/** Have Box in the hand. It stays there after a note, and a second press would put it away. */
export async function takeBox(page: Page): Promise<void> {
  const box = page.getByRole('button', { name: 'Box', exact: true });
  if (await box.getAttribute('aria-pressed') === 'false') await box.click();
}

/** Put the tool away from inside the open note: then its outline has corners. */
export const reshape = (page: Page): Promise<void> => page.getByRole('button', { name: 'Move or resize it' }).click();

/** Drag a box between two page points, the way a hand does. */
export async function drawBox(page: Page, from: readonly [number, number], to: readonly [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}
