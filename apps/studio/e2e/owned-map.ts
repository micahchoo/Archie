import { expect, type Page } from '@playwright/test';
import { openOwnedOverview } from './owned-overview.js';

/** A map of Greater London in an exhibit of the author, open, without its tiles. */
export async function openOwnedMap(page: Page) {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await openOwnedOverview(page);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('A map', { exact: true }).click();
  await page.locator('#mapName').fill('Map note probe');
  await page.getByRole('button', { name: 'Greater London' }).click();
  await page.locator('.dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  // Adding a map opens it. Its tile on the overview is on screen only until then.
  await expect(page.getByRole('textbox', { name: 'Item name' })).toHaveValue('Map note probe', { timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toBeVisible();
}
