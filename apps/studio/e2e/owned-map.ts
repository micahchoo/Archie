import { expect, type Page } from '@playwright/test';
import { openOwnedOverview } from './owned-overview.js';

const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** A map of Greater London in an exhibit of the author, open. Its tiles are empty. */
export async function openOwnedMap(page: Page) {
  // An empty tile, and not a lost one: when all tiles are lost, Archie says so on the picture, some seconds later and
  // over what a test does there.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ contentType: 'image/png', body: TILE, headers: { 'access-control-allow-origin': '*' } }));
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
