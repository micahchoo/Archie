import { test, expect } from '@playwright/test';
import { openOwnedOverview } from './owned-overview.js';
import { expectStored } from './stored-text.js';

async function openOwnedMap(page: import('@playwright/test').Page) {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await openOwnedOverview(page);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('A map', { exact: true }).click();
  await page.locator('#mapName').fill('Map note probe');
  await page.getByRole('button', { name: 'Greater London' }).click();
  await page.locator('.dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  // Adding a map opens it. Its tile on the overview is on screen only until then.
  await expect(page.getByRole('textbox', { name: 'Object label' })).toHaveValue('Map note probe', { timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toBeVisible();
}

test('STU-ANN-015A map Box note persists with geo region', async ({ page }) => {
  await openOwnedMap(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const map = page.locator('.canvas-plate').first();
  const box = await map.boundingBox();
  if (!box) throw new Error('map canvas has no geometry');
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .4);
  await page.mouse.click(box.x + box.width * .6, box.y + box.height * .6);
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible({ timeout: 10000 });
  await editor.getByRole('textbox').first().fill('Map Box note');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectStored(page, 'Map Box note');
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Map Box note');
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText(/📍|Longitude|latitude/);
});

test('STU-ANN-015B map Outline note persists with geo region', async ({ page }) => {
  await openOwnedMap(page);
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  const map = page.locator('.canvas-plate').first();
  const box = await map.boundingBox();
  if (!box) throw new Error('map canvas has no geometry');
  for (const [x, y] of [[.4, .4], [.6, .4], [.6, .6], [.4, .6]]) {
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  }
  await page.mouse.dblclick(box.x + box.width * .4, box.y + box.height * .4);
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible({ timeout: 10000 });
  await editor.getByRole('textbox').first().fill('Map Outline note');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectStored(page, 'Map Outline note');
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Map Outline note');
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText(/📍|Longitude|latitude/);
});

for (const leaving of ['reloads', 'closes'] as const) test(`a note finished just before the page ${leaving} is kept`, async ({ context }) => {
  let page = await context.newPage();
  await openOwnedMap(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .4);
  await page.mouse.click(box.x + box.width * .6, box.y + box.height * .6);
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible({ timeout: 10000 });
  await editor.getByRole('textbox').first().fill('Last words');
  await editor.getByRole('button', { name: 'Done' }).click();
  if (leaving === 'reloads') await page.reload();
  else {
    const url = page.url(), gone = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await gone;
    page = await context.newPage();
    await page.goto(url);
  }
  const notes = page.getByRole('list', { name: 'Notes on this object' });
  await expect(notes).toContainText('Last words', { timeout: 15000 });
  await expect(notes.getByText('Last words')).toHaveCount(1); // merged, not doubled
});
