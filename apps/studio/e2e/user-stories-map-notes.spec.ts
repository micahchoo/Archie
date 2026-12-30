import { test, expect } from '@playwright/test';
import { drawBox, reshape } from './draw-box.js';
import { openOwnedMap } from './owned-map.js';
import { openOwnedOverview } from './owned-overview.js';
import { persistedTargets } from './persisted-targets.js';
import { expectStored, readStored } from './stored-text.js';

/** The place stored with a note. The list cannot show that a box lost it: it works the label out again from the pixels. */
const storedPlace = async (page: import('@playwright/test').Page, comment: string) =>
  (await persistedTargets(page)).find((n) => JSON.stringify(n.body).includes(comment))?.geo;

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
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Map Outline note');
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('📍'); // an outline shows it from its stored place only
});

for (const leaving of ['reloads', 'closes'] as const) test(`a note finished just before the page ${leaving} is kept`, async ({ context }) => {
  let page = await context.newPage();
  await openOwnedMap(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [box.x + box.width * .4, box.y + box.height * .4], [box.x + box.width * .6, box.y + box.height * .6]);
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
  const notes = page.getByRole('list', { name: 'Notes on this item' });
  await expect(notes).toContainText('Last words', { timeout: 15000 });
  await expect(notes.getByText('Last words')).toHaveCount(1); // merged, not doubled
  await expect.poll(() => storedPlace(page, 'Last words'), { intervals: [100] }).toMatchObject({ type: 'bbox' });
});

test('adding a map asks for no basemap, uses one that needs no key, and shows its credit', async ({ page }) => {
  const hosts = new Set<string>();
  await page.route(/\/\d+\/\d+\/\d+\.png$/, (route) => {
    hosts.add(new URL(route.request().url()).host);
    return route.abort();
  });
  await openOwnedOverview(page);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('A map', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#mapName')).toBeFocused();
  await expect(dialog.getByRole('combobox')).toHaveCount(0); // one basemap, so there is no wrong choice
  const credit = dialog.getByText('© OpenStreetMap contributors');
  await expect(credit).toBeVisible();
  // The credit lies on the map: a drag that starts on it still moves the map.
  await credit.scrollIntoViewIfNeeded();
  const spot = (await credit.boundingBox())!;
  const firstTile = dialog.locator('.tiles img').first();
  const before = await firstTile.getAttribute('style');
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await page.mouse.down();
  await page.mouse.move(spot.x + spot.width / 2 + 20, spot.y - 20, { steps: 3 });
  await page.mouse.up();
  await expect(firstTile).not.toHaveAttribute('style', before!);
  await dialog.getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toBeVisible({ timeout: 15000 });
  await expect.poll(() => [...hosts]).toEqual(['tile.openstreetmap.org']);
});

test("a corner of an outline that is moved on a map changes the stored place too", async ({ page }) => {
  await openOwnedMap(page);
  await page.getByRole("button", { name: "Box", exact: true }).click();
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  await drawBox(page, [plate.x + plate.width * 0.4, plate.y + plate.height * 0.4], [plate.x + plate.width * 0.5, plate.y + plate.height * 0.5]);
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("Moved on the map");
  await page.keyboard.press("Tab"); // the text is stored when the author leaves it
  await expectStored(page, "Moved on the map");
  const before = await storedPlace(page, "Moved on the map");
  expect(before).toBeTruthy();
  await reshape(page);
  const corner = page.getByRole("button", { name: /^Corner 3 of 4/ });
  await corner.hover();
  const at = (await corner.boundingBox())!;
  await drawBox(page, [at.x + at.width / 2, at.y + at.height / 2], [at.x + at.width / 2 + 60, at.y + at.height / 2 + 40]);
  await expect.poll(async () => JSON.stringify(await storedPlace(page, "Moved on the map"))).not.toBe(JSON.stringify(before));
  expect(await storedPlace(page, "Moved on the map")).toBeTruthy();
});

test('a map credit that is pasted as HTML is shown as its text', async ({ page }) => {
  await page.route(/\/\d+\/\d+\/\d+\.png$/, (route) => route.abort());
  await openOwnedOverview(page);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('A map', { exact: true }).click();
  await page.locator('#mapName').fill('Pasted credit');
  await page.getByText('Advanced: custom tile URL').click();
  await page.getByPlaceholder(/\{z\}\/\{x\}\/\{y\}/).fill('https://tiles.example.org/{z}/{x}/{y}.png');
  await page.getByPlaceholder(/Attribution/).fill('&copy; <a href="https://stamen.com">Stamen</a> &amp; friends <img src=x onerror="window.ran = true">');
  await page.locator('.dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  await expect(page.locator('.map-credit')).toHaveText('© Stamen & friends', { timeout: 15000 });
  expect(await page.evaluate(() => 'ran' in window)).toBe(false);
});

test('another area for a map keeps the notes where they are, and the words that are being typed', async ({ page }) => {
  await openOwnedMap(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [box.x + box.width * .4, box.y + box.height * .4], [box.x + box.width * .6, box.y + box.height * .6]);
  const words = page.locator('.note-editor-region').getByRole('textbox').first();
  await words.fill('Before the area');
  await words.blur();
  await expectStored(page, 'Before the area');
  const before = await storedPlace(page, 'Before the area');
  await words.fill('Before the area, and typed on');

  await page.getByRole('button', { name: 'Change the area…' }).click();
  if (process.env.SHOT) for (const [w, h] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.getByText('Area shown to visitors').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.SHOT}/map-area-${w}.png` });
  }
  const north = page.getByLabel('N', { exact: true });
  const was = await north.inputValue();
  await north.fill('55');
  await page.getByRole('button', { name: 'Use this area' }).click();
  await expect(words).toHaveValue('Before the area, and typed on');
  await expectStored(page, 'typed on');
  expect(await storedPlace(page, 'typed on')).toEqual(before);
  await expect(page.locator('.canvas-plate canvas').first()).toBeVisible();
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).first().click();
  await page.getByRole('button', { name: 'Change the area…' }).click();
  await expect(north).toHaveValue(was);
  await expect(words).toHaveValue('Before the area, and typed on');
});

const area = (page: Page, name: string) => readStored(() => page.evaluate(async (name) => {
  const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('archie-demo-project');
  const { exhibits } = JSON.parse(await (await (await project.getFileHandle('library.json')).getFile()).text());
  return exhibits.flatMap((e: any) => e.objects).find((o: any) => o.label === name)?.tileSource.bounds as [number, number, number, number] | undefined;
}, name));

test('what the small map shows is the area of a new map, and the whole world only for a person who never moved it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await openOwnedOverview(page);
  const add = async (name: string, look: () => Promise<void>) => {
    await page.getByRole('button', { name: 'Add media' }).first().click();
    await page.getByText('A map', { exact: true }).click();
    await page.locator('#mapName').fill(name);
    await look();
    await page.locator('.dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
    await expect.poll(() => area(page, name)).toBeTruthy();
    await page.getByRole('link', { name: /^Items/ }).click();
  };
  await add('Untouched', async () => {});
  expect(await area(page, 'Untouched')).toEqual([-180, -85, 180, 85]);

  // Zoom to a place right and above of the middle: Britain is left, so go there with the wheel at its place on the world.
  await add('The north', async () => {
    const map = page.locator('.dialog .locator');
    await expect(page.locator('.dialog').getByText('What the map shows is the area')).toBeInViewport(); // not under the map, where it was cut
    await map.scrollIntoViewIfNeeded();
    const at = (await map.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2 - 2, at.y + at.height / 2 - 47); // 3° west, 54° north
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -100);
  });
  const [w, s, e, n] = (await area(page, 'The north'))!;
  expect(w).toBeLessThan(-2); expect(e).toBeGreaterThan(-4); expect(s).toBeLessThan(54); expect(n).toBeGreaterThan(53);
  expect(e - w).toBeLessThan(20);

  // The same for a map that exists: one zoom and one act.
  await page.getByText('The north').first().click();
  await page.getByRole('button', { name: 'Change the area…' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).last().click();
  await page.getByRole('button', { name: 'Use this area' }).click();
  await expect.poll(async () => { const b = (await area(page, 'The north'))!; return b[2] - b[0]; }).toBeLessThan((e - w) * 0.8);
});

test('a corner makes the area smaller than the view, and typed edges come into view', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await openOwnedOverview(page);
  await page.getByRole('button', { name: 'Add media' }).first().click();
  await page.getByText('A map', { exact: true }).click();
  const map = page.locator('.dialog .locator'), east = page.getByLabel('E', { exact: true }), north = page.getByLabel('N', { exact: true });
  await page.locator('.dialog').getByRole('button', { name: 'Zoom in' }).click();
  await map.scrollIntoViewIfNeeded();
  const at = (await map.boundingBox())!, before = Number(await east.inputValue());
  await page.mouse.move(at.x + at.width - 3, at.y + 3);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 20, at.y + 100, { steps: 3 });
  await page.mouse.up();
  expect(Number(await east.inputValue())).toBeLessThan(before / 2);
  for (const [field, v] of [['W', '-3'], ['S', '54'], ['E', '-1'], ['N', '56']] as const) await page.getByLabel(field, { exact: true }).fill(v);
  await north.blur();
  const box = (await map.locator('.sel').boundingBox())!, now = (await map.boundingBox())!;
  expect(box.width).toBeGreaterThan(40);
  for (const over of [now.x - box.x, now.y - box.y]) expect(over).toBeLessThan(6); // an area can fill the map to a few pixels over its edge
});
