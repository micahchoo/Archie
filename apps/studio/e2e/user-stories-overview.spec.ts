import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { expectStored, storedExhibits } from './stored-text.js';

async function local(page: import('@playwright/test').Page) {
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await page.getByText('From a media folder', { exact: true }).click();
  await page.getByLabel('Choose a folder of media').setInputFiles(resolve(process.cwd(), 'public/voynich'));
  await expect(page.getByText(/\d+ image/).first()).toBeVisible({ timeout: 15000 });
  const create = page.getByRole('button', { name: /Create exhibit/ });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole('group', { name: 'Media items — reading order' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /^1 article$/ })).toBeVisible({ timeout: 15000 });
}

test('STU-VIEW-001/002/003 list and density survive a reload, and search filters', async ({ page }) => {
  await local(page);
  const compact = page.getByRole('button', { name: 'Compact', exact: true }); // in grid view only
  await compact.click();
  await expect(compact).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.locator('.list')).toBeVisible();
  await page.reload();
  await expect(page.locator('.list')).toBeVisible();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(compact).toHaveAttribute('aria-pressed', 'true');

  const search = page.getByRole('searchbox', { name: 'Search media titles' });
  await search.fill('article');
  const filteredMedia = page.getByRole('group', { name: 'Media items — reading order' });
  await expect(filteredMedia.getByRole('button', { name: /^1 article$/ })).toBeVisible();
  await expect(filteredMedia.getByRole('button', { name: /balneo logical/ })).toHaveCount(0);
  await search.fill('');
  await expect(filteredMedia.getByRole('button', { name: /balneo logical/ })).toBeVisible();
});

test('STU-OBJ-002/003 details and a new name persist after reopen', async ({ page }) => {
  await local(page);
  await page.getByRole('button', { name: 'Details — article' }).click();
  const drawer = page.getByRole('dialog', { name: 'Media details' });
  await expect(drawer).toBeVisible();
  await drawer.getByPlaceholder('A short description of this object').fill('A local article description');
  await drawer.getByPlaceholder('Who to credit when this object is shown or shared').fill('Test curator');
  await drawer.getByRole('combobox', { name: 'License' }).selectOption({ label: 'CC BY 4.0' });
  await drawer.getByRole('tab', { name: 'Metadata' }).click();
  const metadata = drawer.getByRole('tabpanel', { name: 'Metadata' });
  await metadata.getByRole('button', { name: /Add a field|Add field/ }).click();
  await metadata.getByRole('option').first().click();
  await metadata.locator('input.value').first().fill('Metadata probe');
  await page.getByRole('button', { name: 'Close' }).click();
  await expectStored(page, 'Metadata probe'); // before the rename, so that its save cannot carry the details

  await page.getByRole('button', { name: /^1 article$/ }).click();
  const label = page.getByLabel('Object label');
  await label.fill('Renamed article');
  await label.press('Tab');
  await expectStored(page, 'Renamed article');
  await label.fill('');
  await label.press('Tab');
  await expect(label).toHaveAttribute('title', 'Renamed article'); // a blank name is refused
  await page.reload();
  await expect(label).toHaveValue('Renamed article');

  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Details — Renamed article' }).click();
  const reopened = page.getByRole('dialog', { name: 'Media details' });
  await expect(reopened.getByPlaceholder('A short description of this object')).toHaveValue('A local article description');
  await expect(reopened.getByPlaceholder('Who to credit when this object is shown or shared')).toHaveValue('Test curator');
  await expect(reopened.getByRole('combobox', { name: 'License' })).toHaveValue(/by/i);
  await reopened.getByRole('tab', { name: 'Metadata' }).click();
  await expect(reopened.locator('input.value')).toHaveValue('Metadata probe');
});

test('search counts its matches, and select all takes only what is shown', async ({ page }) => {
  await local(page);
  const plates = page.locator('[data-plate-id]');
  await expect(plates.nth(2)).toBeVisible(); // more than one item, so a part and the whole differ
  const all = await plates.count();
  const field = page.getByRole('searchbox', { name: 'Search media titles' });
  const addMedia = page.getByRole('button', { name: 'Add media' }); // the toolbar's, and the tile's
  const selected = (n: number) => page.getByRole('toolbar', { name: 'Selection actions' }).getByText(`${n} selected`, { exact: true });
  const selectAll = async () => { await field.blur(); await page.keyboard.press('Control+a'); };

  for (const view of ['Grid', 'List']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(addMedia).toHaveCount(2);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await field.fill('zebra');
    await expect(plates).toHaveCount(0);
    await selectAll();
    await expect(selected(0)).toBeVisible();
    await expect(page.getByText(`0 of ${all}`, { exact: true })).toBeVisible();
    await expect(page.getByText('No titles match “zebra”.')).toBeVisible();
    await expect(addMedia).toHaveCount(1);

    await page.getByRole('button', { name: 'Clear search', exact: true }).last().click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(plates).toHaveCount(all);

    await field.fill('article');
    await expect(page.getByText(`1 of ${all}`, { exact: true })).toBeVisible();
    await selectAll();
    await expect(selected(1)).toBeVisible();

    await page.getByRole('button', { name: 'Clear search', exact: true }).click(); // it stays when the field has no focus
    await selectAll();
    await expect(selected(all)).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  }
});

test('removing every media item ends the search, so the empty exhibit still offers Add media', async ({ page }) => {
  await local(page);
  await expect(page.locator('[data-plate-id]').nth(2)).toBeVisible();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.keyboard.press('Control+a');
  await page.getByRole('searchbox', { name: 'Search media titles' }).fill('article');
  await page.getByRole('button', { name: /^Remove \d+$/ }).click();
  await page.getByRole('button', { name: /^Confirm — remove/ }).click();
  await expect(page.locator('[data-plate-id]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add media' })).toBeVisible();
  await expect(page.getByText(/No titles match/)).toHaveCount(0);
});

test('STU-OBJ-005 bulk remove selected media keeps unselected media', async ({ page }) => {
  await local(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const first = page.getByRole('button', { name: /^1 article$/ });
  const second = page.getByRole('button', { name: /2 balneo logical/ });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await first.click();
  await page.keyboard.down('Control');
  await second.click();
  await page.keyboard.up('Control');
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  const remove = page.getByRole('button', { name: 'Remove 2' });
  await remove.click();
  await expect(page.getByRole('button', { name: /Confirm — remove 2 items/ })).toBeVisible();
  await page.getByRole('button', { name: /Confirm — remove 2 items/ }).click();
  const labels = async () => (await storedExhibits(page)).flatMap((e) => e.objects);
  await expect.poll(labels, { intervals: [100], timeout: 15_000 }).not.toContain('article');
  expect(await labels()).not.toContain('balneo logical');
  await page.reload();
  await expect(page.getByRole('button', { name: /1 cosmo logical/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^1 article$/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /2 balneo logical/ })).toHaveCount(0);
});
