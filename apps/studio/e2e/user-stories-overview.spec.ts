import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectStored, storedExhibits } from './stored-text.js';
import { chooseFolder } from './from-computer.js';
import { toNarrative, writeSection } from './narrative-page.js';
import { toPage } from './exhibit-pages.js';

async function local(page: import('@playwright/test').Page) {
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await chooseFolder(page, resolve(process.cwd(), 'public/voynich'));
  await expect(page.getByText(/\d+ image/).first()).toBeVisible({ timeout: 15000 });
  const create = page.getByRole('button', { name: /Create exhibit/ });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole('group', { name: 'Media items — reading order' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /^1 article$/ })).toBeVisible({ timeout: 15000 });
}

test('STU-VIEW-001/002/003 list and density survive a reload, and search filters', async ({ page }) => {
  await local(page);
  const view = page.getByRole('combobox', { name: 'View media items as' });
  await view.selectOption('compact');
  const plate = page.locator('.plate').first();
  const compactWidth = (await plate.boundingBox())!.width;
  await view.selectOption('comfortable');
  expect((await plate.boundingBox())!.width).toBeGreaterThan(compactWidth);
  await page.getByRole('combobox', { name: 'View media items as' }).selectOption('list');
  await expect(page.locator('.list')).toBeVisible();
  await page.reload();
  await expect(page.locator('.list')).toBeVisible();
  await expect(view).toHaveValue('list');
  await view.selectOption('compact');
  await page.reload();
  await expect(view).toHaveValue('compact');

  const search = page.getByRole('searchbox', { name: 'Search media titles' });
  await search.fill('article');
  const filteredMedia = page.getByRole('group', { name: 'Media items — reading order' });
  await expect(filteredMedia.getByRole('button', { name: /^1 article$/ })).toBeVisible();
  await expect(filteredMedia.getByRole('button', { name: /balneo logical/ })).toHaveCount(0);
  await search.fill('');
  await expect(filteredMedia.getByRole('button', { name: /balneo logical/ })).toBeVisible();
});

const find = (page: import('@playwright/test').Page) => page.getByRole('searchbox', { name: 'Search media titles' });
const sort = (page: import('@playwright/test').Page) => page.getByRole('combobox', { name: 'Sort media items' });
const plates = (page: import('@playwright/test').Page) => page.locator('button.plate[data-plate-id]');
const itemOpen = (page: import('@playwright/test').Page) => page.getByLabel('Item name');

test('search and sort are kept while the author looks at each result, and start clean from the library', async ({ page }) => {
  await local(page);
  const all = await plates(page).count();
  await find(page).fill('logical');
  await sort(page).selectOption('name');
  await expect(plates(page)).toHaveCount(2);

  await plates(page).nth(0).click();
  await expect(itemOpen(page)).toHaveValue('balneological');
  await page.getByRole('link', { name: /^Items/ }).click();
  await expect(find(page)).toHaveValue('logical');
  await expect(sort(page)).toHaveValue('name');
  await expect(plates(page)).toHaveCount(2);

  await plates(page).nth(1).click();
  await expect(itemOpen(page)).toHaveValue('cosmological');
  await page.goBack();
  await expect(find(page)).toHaveValue('logical');
  await expect(plates(page)).toHaveCount(2);

  await page.getByRole('button', { name: 'Exhibits', exact: true }).click();
  await page.locator('button.card').filter({ hasText: 'voynich' }).first().click();
  await expect(find(page)).toHaveValue('');
  await expect(sort(page)).toHaveValue('reading');
  await expect(plates(page)).toHaveCount(all);
});

test('media added to a searched exhibit is in view', async ({ page }) => {
  await page.route('https://example.test/**', (route) => route.fulfill({ path: resolve(process.cwd(), 'public/voynich/herbal.jpg'), headers: { 'access-control-allow-origin': '*' } }));
  await local(page);
  await find(page).fill('logical');
  await sort(page).selectOption('name');
  await expect(plates(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('From a link', { exact: true }).click();
  await page.locator('#linkUrl').fill('https://example.test/flower.jpg');
  await page.locator('#linkLabel').fill('Remote flower');
  await page.locator('.dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  await expect(page.locator('button.plate[title="Remote flower"]')).toBeVisible();
  await expect(find(page)).toHaveValue('');
  await expect(sort(page)).toHaveValue('reading');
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
  const label = page.getByLabel('Item name');
  await label.fill('Renamed article');
  await label.press('Tab');
  await expectStored(page, 'Renamed article');
  await label.fill('');
  await label.press('Tab');
  await expect(label).toHaveAttribute('title', 'Renamed article'); // a blank name is refused
  await page.reload();
  await expect(label).toHaveValue('Renamed article');

  await page.getByRole('link', { name: /^Items/ }).click();
  await page.getByRole('button', { name: 'Details — Renamed article' }).click();
  const reopened = page.getByRole('dialog', { name: 'Media details' });
  await expect(reopened.getByPlaceholder('A short description of this object')).toHaveValue('A local article description');
  await expect(reopened.getByPlaceholder('Who to credit when this object is shown or shared')).toHaveValue('Test curator');
  await expect(reopened.getByRole('combobox', { name: 'License' })).toHaveValue(/by/i);
  await reopened.getByRole('tab', { name: 'Metadata' }).click();
  await expect(reopened.locator('input.value')).toHaveValue('Metadata probe');
});

test('the controls above the media stay in one row in a window of 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await local(page);
  const middle = async (name: string) => {
    const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    return box.y + box.height / 2;
  };
  expect(Math.abs(await middle('Add media') - await middle('Select'))).toBeLessThan(6);
});

test('search counts its matches, and select all takes only what is shown', async ({ page }) => {
  await local(page);
  const plates = page.locator('[data-plate-id]');
  await expect(plates.nth(2)).toBeVisible(); // more than one item, so a part and the whole differ
  const all = await plates.count();
  const field = page.getByRole('searchbox', { name: 'Search media titles' });
  const addMedia = page.getByRole('button', { name: 'Add media' });
  const selected = (n: number) => page.getByRole('toolbar', { name: 'Selection actions' }).getByText(`${n} selected`, { exact: true });
  const selectAll = async () => { await field.blur(); await page.keyboard.press('Control+a'); };

  for (const view of ['comfortable', 'list']) {
    await page.getByRole('combobox', { name: 'View media items as' }).selectOption(view);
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
  const labels = async () => (await storedExhibits(page)).flatMap((e) => e.objects);
  await expect.poll(labels, { intervals: [100], timeout: 15_000 }).not.toContain('article');
  expect(await labels()).not.toContain('balneo logical');
  await page.reload();
  await expect(page.getByRole('button', { name: /1 cosmo logical/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^1 article$/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /2 balneo logical/ })).toHaveCount(0);
});

test('cards, plates and rows have designed edges, one left edge, and an open slot before the first item', async ({ page }) => {
  const rawButtons = () => page.locator('button').evaluateAll((buttons) =>
    buttons.filter((b) => getComputedStyle(b).borderStyle.includes('outset')).map((b) => b.className));
  // Wide enough for two columns, so that the media fill more than one row.
  await page.setViewportSize({ width: 520, height: 1000 });
  await local(page);
  const plates = page.locator('.plate[data-plate-id]');
  const order = () => plates.evaluateAll((all) => all.map((p) => p.getAttribute('title')));
  expect(await rawButtons()).toEqual([]);

  const first = (await plates.nth(0).boundingBox())!;
  const secondRow = (await plates.nth(2).boundingBox())!;
  expect(secondRow.y).toBeGreaterThan(first.y);
  expect(first.x).toBe(secondRow.x);

  // The slot before the first item takes no room, but it still accepts a drop.
  const before = await order();
  const second = (await plates.nth(1).boundingBox())!;
  await page.mouse.move(second.x + 60, second.y + 80);
  await page.mouse.down();
  await page.mouse.move(first.x - 6, first.y + 60, { steps: 6 });
  await page.mouse.move(first.x - 8, first.y + 64);
  expect((await plates.nth(0).boundingBox())!.x).toBe(first.x);
  await page.mouse.up();
  await expect.poll(order).toEqual([before[1], before[0], ...before.slice(2)]);

  // The ring of a selected plate is painted outside its box. Compare the strip just above the plate.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const box = (await plates.nth(0).boundingBox())!;
  const strip = () => page.screenshot({ clip: { x: box.x + 40, y: box.y - 2, width: 60, height: 2 }, animations: 'disabled' });
  const unselected = await strip();
  await plates.nth(0).click();
  await page.mouse.move(0, 0);
  await expect(plates.nth(0)).toHaveAttribute('aria-pressed', 'true');
  expect((await strip()).equals(unselected)).toBe(false);
  await page.getByRole('button', { name: 'Select', exact: true }).click();

  await page.getByRole('combobox', { name: 'View media items as' }).selectOption('list');
  await expect(page.locator('.list')).toBeVisible();
  expect(await rawButtons()).toEqual([]);

  await page.getByRole('button', { name: /Exhibits/ }).first().click();
  await expect(page.locator('button.card').first()).toBeVisible();
  expect(await rawButtons()).toEqual([]);
});

test('at 390 px and at 200% zoom every control and dialog of an exhibit is on the screen', async ({ page }) => {
  test.setTimeout(60_000);
  const LONG = 'Textile Oral History Portraits, collected by the Neighbourhood Archive Project (second accession)';
  /** Controls with an edge off the screen. The filmstrip scrolls by itself, so its thumbnails do not count. */
  const offScreen = () => page.locator('button, select, input, textarea').evaluateAll((controls) => controls
    .filter((c) => c.checkVisibility() && !c.closest('.objects'))
    .filter((c) => { const { left, right, width } = c.getBoundingClientRect(); return width > 1 && (left < 0 || right > innerWidth); })
    .map((c) => c.getAttribute('aria-label') ?? c.textContent!.trim()));
  const fits = async () => {
    expect(await offScreen()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  };

  await local(page);
  await toPage(page, 'About');
  await page.getByPlaceholder('Name this exhibit').fill(LONG);
  await expect(page.getByRole('heading', { level: 1, name: LONG })).toBeVisible();

  for (const name of ['About', 'Notes'] as const) {
    await toPage(page, name);
    for (const size of [{ width: 390, height: 844 }, { width: 720, height: 450 }]) {
      await page.setViewportSize(size);
      await fits();
    }
  }

  // A section that shows the first item, so that its removal asks.
  await toNarrative(page);
  await writeSection(page, LONG);
  for (const size of [{ width: 390, height: 844 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(size);
    await fits();
  }
  await page.getByRole('link', { name: /^Items/ }).click();

  for (const size of [{ width: 390, height: 844 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(size);
    await fits();
    // Nothing is cut at the top. Measured on the name and not on the back button: on a phone that is an area of
    // 44 px for a finger, which goes nearer to the edge than its arrow.
    expect((await page.getByRole('heading', { level: 1, name: LONG }).boundingBox())!.y + await page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(8);
    // The bars above the media do not squeeze them out: a whole row of media still shows.
    expect((await page.getByRole('group', { name: 'Media items — reading order' }).boundingBox())!.height).toBeGreaterThan(200);
    await page.getByRole('combobox', { name: 'View media items as' }).selectOption('list');
    await expect(page.locator('.list')).toBeVisible();
    await fits();
    await page.getByRole('combobox', { name: 'View media items as' }).selectOption('comfortable');

    // The question before a removal is the longest text in the bar for selected media.
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: /^Section 1 article$/ }).click();
    await page.getByRole('button', { name: 'Remove 1', exact: true }).click();
    await expect(page.getByRole('alert').getByText('shows this item')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove 1 anyway' })).toBeInViewport({ ratio: 1 });
    await fits();
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    await page.getByRole('button', { name: /Add media/ }).first().click();
    await page.getByRole('dialog').getByText('A map', { exact: true }).click();
    await expect(page.getByRole('application', { name: /Region locator/ })).toBeVisible();
    await fits();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: /^Section 1 article$/ }).click();
    const canvas = page.locator('.canvas-plate');
    await expect(canvas).toBeVisible();
    await page.getByRole('button', { name: 'More', exact: true }).click(); // one row, so that the picture has the height
    await expect(page.getByRole('button', { name: 'Publish library', exact: true })).toBeVisible();
    await fits();
    await page.keyboard.press('Escape');
    const seen = (await canvas.boundingBox())!;
    expect(seen.width).toBeGreaterThan(size.width * (size.width === 390 ? 0.99 : 0.5)); // on a low window the one panel is beside it, as for a visitor
    expect(seen.height).toBeGreaterThan(size.height * 0.35);
    await page.getByRole('link', { name: /^Items/ }).or(page.getByRole('button', { name: 'Items', exact: true })).click(); // a phone has only the way back
  }
});

/** One small picture in a folder of its own, for the folder input of the Add media dialog. */
async function addPicture(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: 'Add media' }).click();
  await page.getByRole('dialog').getByText('From this computer', { exact: true }).click();
  const folder = test.info().outputPath(name);
  mkdirSync(folder, { recursive: true });
  copyFileSync(resolve(process.cwd(), 'public/voynich/script.jpg'), resolve(folder, `${name}.jpg`));
  await page.getByLabel('Choose a folder of media').setInputFiles(folder);
  await page.getByRole('dialog').getByRole('button', { name: /^Add/ }).click();
  await expect(page.locator(`[data-plate-id][title="${name}"]`)).toBeVisible({ timeout: 15_000 });
}

test('the overview gives an instruction only when it can be followed', async ({ page }) => {
  const addMedia = page.getByRole('button', { name: 'Add media' });
  const clickHint = page.getByText(/^Click a media item to open/);
  const dragHint = page.getByText(/^Drag a .* to set the reading order/);
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await page.getByText('Start empty', { exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('Hints');
  await page.getByRole('dialog').getByRole('button', { name: /^Create/ }).click();

  // Nothing to click, drag or arrange: one sentence and one button.
  await expect(page.getByRole('heading', { name: 'No media yet' })).toBeVisible();
  await expect(addMedia).toHaveCount(1);
  await expect(page.getByText(/one media item/i)).toHaveCount(0);
  await expect(clickHint).toHaveCount(0);
  await expect(dragHint).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'View media items as' })).toHaveCount(0);

  // One item: it can be opened, but there is no order to set.
  await addPicture(page, 'first');
  await expect(addMedia).toBeFocused(); // the button of the empty exhibit is gone; the keyboard keeps its place
  await expect(clickHint).toBeVisible();
  await expect(dragHint).toHaveCount(0);
  await expect(addMedia).toHaveCount(1);
  await page.getByRole('button', { name: 'Select', exact: true }).click(); // now a click selects
  await expect(clickHint).toHaveCount(0);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.locator('[data-plate-id][title="first"]').click();
  await page.getByRole('link', { name: /^Items/ }).click();
  await expect(page.locator('[data-plate-id]')).toHaveCount(1);
  await expect(clickHint).toHaveCount(0);
  await expect(dragHint).toHaveCount(0);

  await addPicture(page, 'second');
  await expect(dragHint).toBeVisible();
  await page.getByRole('combobox', { name: 'View media items as' }).selectOption('list');
  await expect(dragHint).toHaveText(/handle/);
  await page.getByRole('combobox', { name: 'Sort media items' }).selectOption('name');
  await expect(dragHint).toHaveCount(0);
  await expect(page.getByText(/^Reordering is off/)).toBeVisible();
});

test('the media come first, and the place to drop at the end shows only during a drag', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await local(page);
  const plates = page.locator('[data-plate-id]');
  const order = () => plates.evaluateAll((all) => all.map((p) => p.getAttribute('title')));
  const end = page.getByText('Move to end');
  const top = async () => (await plates.first().boundingBox())!.y;
  expect(await top()).toBeLessThan(225); // a quarter of the window
  const start = await top();
  await page.getByRole('combobox', { name: 'Sort media items' }).selectOption('name');
  await expect(page.getByRole('button', { name: 'Set as reading order' })).toBeVisible();
  expect(await top()).toBe(start);
  await page.getByRole('combobox', { name: 'Sort media items' }).selectOption('reading');

  for (const view of ['comfortable', 'list']) {
    await page.getByRole('combobox', { name: 'View media items as' }).selectOption(view);
    await expect(page.getByRole('button', { name: 'Add media' })).toHaveCount(1);
    await expect(end).toHaveCount(0);
    const before = await order();
    const handle = (await (view === 'comfortable' ? plates : page.locator('.grip')).first().boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 20, handle.y + handle.height / 2 + 10, { steps: 4 });
    await expect(end).toBeVisible();
    await end.scrollIntoViewIfNeeded();
    const target = (await end.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
    await page.mouse.move(target.x + target.width / 2 + 2, target.y + target.height / 2);
    await page.mouse.up();
    await expect.poll(order).toEqual([...before.slice(1), before[0]]);
    await expect(end).toHaveCount(0);
  }
});
