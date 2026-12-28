import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { chooseFiles } from './from-computer.js';
import { expectNoteSaved } from './persisted-targets.js';
import { expectStored, storedExhibits } from './stored-text.js';

const voynich = resolve(process.cwd(), 'public/voynich');

async function createEmpty(page: import('@playwright/test').Page, title: string) {
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await page.getByText('Start empty', { exact: true }).click();
  await page.locator('#createTitle').fill(title);
  await page.getByRole('button', { name: 'Create exhibit', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: /Exhibits/ }).first().click();
  await expect(page.getByRole('button', { name: new RegExp(`^${title} \\d+ media items`) })).toBeVisible();
}

async function seedThree(page: import('@playwright/test').Page) {
  await page.goto('/studio/');
  await createEmpty(page, 'Alpha');
  await createEmpty(page, 'Beta');
  await createEmpty(page, 'Gamma');
}

function card(page: import('@playwright/test').Page, title: string) {
  return page.getByRole('button', { name: new RegExp(`^${title} \\d+ media items?`) });
}

test('STU-LIB-002/003/009 the chosen view, search, and Select all each cover the right exhibits', async ({ page }) => {
  await seedThree(page);
  const allImages = page.getByRole('button', { name: 'All images', exact: true });
  await allImages.click();
  await expect(allImages).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(allImages).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Exhibits (3)', exact: true }).click();
  for (const title of ['Alpha', 'Beta', 'Gamma']) await expect(card(page, title)).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search exhibits and media' });
  await search.fill('Alpha');
  await expect(page.getByText('Exhibits (1)', { exact: true })).toBeVisible();
  await expect(card(page, 'Alpha')).toBeVisible();
  await expect(card(page, 'Beta')).toHaveCount(0);
  await search.fill('');
  for (const title of ['Alpha', 'Beta', 'Gamma']) await expect(card(page, title)).toBeVisible();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: /Select all \(3\)/ }).click();
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await card(page, 'Alpha').click();
  await page.keyboard.down('Shift');
  await card(page, 'Gamma').click();
  await page.keyboard.up('Shift');
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await search.fill('Beta');
  await page.getByRole('button', { name: /Select all \(1\)/ }).click();
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await expect(card(page, 'Alpha')).toHaveCount(0);
  await expect(card(page, 'Beta')).toHaveAttribute('aria-pressed', 'true');
});

test('STU-LIB-010A/B bulk rights and bulk delete change only the selected exhibits, and persist', async ({ page }) => {
  await seedThree(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Alpha').click();
  await page.keyboard.down('Control');
  await card(page, 'Beta').click();
  await page.keyboard.up('Control');
  await page.getByRole('button', { name: 'Rights…' }).click();
  const dialog = page.getByRole('dialog', { name: /rights/i });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Change license' }).check();
  await dialog.getByRole('combobox', { name: /License/ }).selectOption({ label: 'CC BY 4.0' });
  await dialog.getByRole('checkbox', { name: 'Change attribution' }).check();
  await dialog.getByPlaceholder(/credit/i).fill('Shared credit');
  await dialog.getByRole('button', { name: /Apply/ }).click();
  await expectStored(page, 'Shared credit'); // one save holds both exhibits
  await page.reload();
  await page.getByRole('button', { name: 'Details — Alpha' }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'License' })).toHaveValue(/by/i);
  await expect(page.getByRole('dialog').getByPlaceholder(/credit/i)).toHaveValue('Shared credit');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Details — Beta' }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'License' })).toHaveValue(/by/i);
  await expect(page.getByRole('dialog').getByPlaceholder(/credit/i)).toHaveValue('Shared credit');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Details — Gamma' }).click();
  await expect(page.getByRole('dialog').getByPlaceholder(/credit/i)).not.toHaveValue('Shared credit');
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Alpha').click();
  await page.keyboard.down('Control');
  await card(page, 'Beta').click();
  await page.keyboard.up('Control');
  await page.getByRole('button', { name: 'Delete 2…' }).click();
  await page.getByRole('alertdialog', { name: 'Delete 2 exhibits?' }).getByRole('button', { name: 'Delete 2 exhibits' }).click();
  await expect.poll(async () => (await storedExhibits(page)).map((e) => e.title).filter((t) => ['Alpha', 'Beta', 'Gamma'].includes(t)),
    { intervals: [100], timeout: 15_000 }).toEqual(['Gamma']);
  await page.reload();
  await expect(card(page, 'Gamma')).toBeVisible();
  await expect(card(page, 'Alpha')).toHaveCount(0);
  await expect(card(page, 'Beta')).toHaveCount(0);
});

test('the library bar stays in reach: one New exhibit, search, and the selection controls, at any scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 520 }); // a phone: every card is a row, so three exhibits are a long page
  const newExhibit = page.getByRole('button', { name: /New exhibit/ });
  const search = page.getByRole('searchbox', { name: 'Search exhibits and media' });
  const toEnd = async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
  };

  await page.goto('/studio/');
  await expect(newExhibit).toHaveCount(1); // no own exhibit yet: the tile invites, and nothing repeats it
  await seedThree(page);

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Gamma').click();
  await toEnd();
  for (const control of [newExhibit, search, page.getByText('1 selected', { exact: true }),
    page.getByRole('button', { name: 'Done', exact: true }), page.getByRole('button', { name: 'Rights…', exact: true }),
    page.getByRole('button', { name: 'Delete 1…', exact: true })]) await expect(control).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // A new view or a search starts at its first result, not in the middle of the page the person left.
  await page.getByRole('button', { name: 'All images', exact: true }).click();
  await page.getByRole('button', { name: /^\W*Examples/ }).click(); // closed while the library has work of its own
  await toEnd();
  await expect(newExhibit).toHaveCount(1);
  await search.fill('Alpha');
  await expect(page.getByText('Exhibits (1)', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(newExhibit).toHaveCount(1);
  await newExhibit.click();
  await expect(page.getByRole('dialog').getByText('Start empty', { exact: true })).toBeVisible();
});

test('the keyboard keeps its place in a scrolled library: a bar control does not move the page, and a card stops below the bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 440 });
  await seedThree(page);
  const newExhibit = page.getByRole('button', { name: /New exhibit/ });
  const scrollY = () => page.evaluate(() => window.scrollY);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(scrollY).toBeGreaterThan(400);
  const start = await scrollY();

  await newExhibit.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(newExhibit).toBeFocused();
  expect(await scrollY()).toBe(start);
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('searchbox', { name: 'Search exhibits and media' })).toBeFocused();
  expect(await scrollY()).toBe(start);
  // On a phone the view row has scrolled away. The keyboard still reaches it, in view.
  const allImages = page.getByRole('button', { name: 'All images', exact: true });
  await expect(allImages).not.toBeInViewport();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Tab'); // Select, View, Sort, All images
  await expect(allImages).toBeFocused();
  await expect(allImages).toBeInViewport({ ratio: 1 });
  expect(await scrollY()).toBe(start);

  await card(page, 'Alpha').focus();
  const bar = (await newExhibit.boundingBox())!;
  expect((await card(page, 'Alpha').boundingBox())!.y).toBeGreaterThan(bar.y + bar.height);
});

test('the library search field does not move when the view changes or a search starts', async ({ page }) => {
  await seedThree(page);
  const search = page.getByRole('searchbox', { name: 'Search exhibits and media' });
  const left = async () => (await search.boundingBox())!.x;
  const allImages = page.getByRole('button', { name: 'All images', exact: true });
  const start = await left();
  const sortLeft = async () => (await page.getByRole('combobox', { name: 'Sort exhibits' }).boundingBox())!.x;
  const sortStart = await sortLeft();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  expect(await left()).toBe(start);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await allImages.click();
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveCount(0);
  expect(await left()).toBe(start);
  await search.fill('Alpha');
  await expect(page.getByText('Exhibits (1)', { exact: true })).toBeVisible();
  expect(await sortLeft()).toBe(sortStart);
  expect(await left()).toBe(start);
});

test('the library sort puts exhibits in the chosen order everywhere, is remembered, and leaves library order alone', async ({ page }) => {
  const names = readdirSync(voynich).filter((f) => f.endsWith('.jpg'));
  const create = async (title: string, photos: number) => {
    if (photos === 0) return createEmpty(page, title);
    await page.getByRole('button', { name: /New exhibit/ }).first().click();
    await chooseFiles(page, names.slice(0, photos).map((f) => resolve(voynich, f)));
    await page.getByRole('dialog').getByRole('textbox').first().fill(title);
    await page.getByRole('button', { name: 'Create exhibit', exact: true }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expectStored(page, title);
    await page.getByRole('button', { name: /Exhibits/ }).first().click();
  };
  const inOrder = (...titles: string[]) => expect(page.locator('main > ul .title')).toHaveText(titles);
  const sort = page.getByRole('combobox', { name: 'Sort exhibits' });

  await page.goto('/studio/');
  await create('Plates 10', 0);
  await expect(sort).toHaveCount(0); // one exhibit has no order
  await create('Plates 2', 2);
  await create('Atlas', 1);
  await expect(sort).toHaveValue('library');
  await inOrder('Plates 10', 'Plates 2', 'Atlas');

  // Sort takes room in the bar. At no width does New exhibit fall to a row of its own.
  const top = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!.y;
  for (const width of [1217, 1180, 1041, 1040, 1020, 834, 700, 390]) {
    await page.setViewportSize({ width, height: 720 });
    // On a phone the header becomes one row a moment later, and moves the page.
    await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(width <= 600 ? 1 : 0);
    const gap = (await top(page.getByRole('button', { name: /New exhibit/ }))) - (await top(page.getByRole('searchbox', { name: 'Search exhibits and media' })));
    expect(Math.abs(gap), `at ${width} px`).toBeLessThan(12);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  await sort.selectOption({ label: 'Number of items' });
  await inOrder('Plates 2', 'Atlas', 'Plates 10');
  await sort.selectOption({ label: 'Name' });
  await inOrder('Atlas', 'Plates 2', 'Plates 10'); // 2 comes before 10
  await page.reload();
  await expect(sort).toHaveValue('name');
  await inOrder('Atlas', 'Plates 2', 'Plates 10');

  // Shift-click takes the range that is on the screen, and a search keeps the order.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Atlas').click();
  await card(page, 'Plates 2').click({ modifiers: ['Shift'] });
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await expect(card(page, 'Plates 10')).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('searchbox', { name: 'Search exhibits and media' }).fill('Plates');
  await expect(page.getByText('Exhibits (2)', { exact: true })).toBeVisible();
  await expect(page.locator('.results .card .title')).toHaveText(['Plates 2', 'Plates 10']);

  // A sort is a view: what is stored, and so what is published, keeps its order.
  const own = (await storedExhibits(page)).map((e) => e.title).filter((t) => /^(Plates|Atlas)/.test(t));
  expect(own).toEqual(['Plates 10', 'Plates 2', 'Atlas']);
});

test('the library page shows the author\'s own work first, and each card says only what the exhibit is', async ({ page }) => {
  const intro = page.getByText('An exhibit is a collection of annotated media');
  const notice = page.getByText(/kept unless you keep a copy|changes aren't kept/);
  const long = 'Textile Oral History Portraits, collected by the Neighbourhood Archive Project (second accession)';
  const description = 'Photographs and letters from the harbour, 1948 to 1961.';

  await page.goto('/studio/');
  await expect(intro).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exhibits', exact: true })).toBeVisible(); // six examples are not the author's: no count
  await expect(notice).toHaveCount(1);

  await page.getByRole('button', { name: /New exhibit/ }).click();
  await chooseFiles(page, [resolve(voynich, readdirSync(voynich).find((f) => f.endsWith('.jpg'))!)]);
  await page.getByRole('dialog').getByRole('textbox').first().fill(long);
  await page.getByRole('button', { name: 'Create exhibit', exact: true }).click();
  await expect(page.getByRole('heading', { name: long })).toBeVisible();
  await page.getByRole('button', { name: /Exhibits/ }).first().click();
  await createEmpty(page, 'Maps');
  await expect(intro).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Exhibits (2)', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Details — Library' }).click();
  await page.getByRole('dialog').getByPlaceholder('A short description of this library').fill(description);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('main').getByText(description, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Details — Maps' }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /Hide this exhibit/ }).check();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Maps 0 media items · Hidden from gallery', exact: true })).toBeVisible();

  // The name says it all to a screen reader, and on the screen it takes two lines and its row stays level.
  const longCard = page.getByRole('button', { name: `${long} 1 media item`, exact: true });
  const title = await longCard.locator('.title').evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
  expect(Math.round(title)).toBe(2);
  expect((await longCard.boundingBox())!.height).toBe((await card(page, 'Maps').boundingBox())!.height);

  // All images: the author's picture, then the examples under their own heading. A search keeps that order.
  await page.getByRole('button', { name: 'All images', exact: true }).click();
  const tiles = page.locator('.tile');
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toContainText(long);
  await page.getByRole('button', { name: /^\W*Examples/ }).click();
  await expect(tiles.nth(1)).toContainText('The Rosettes');
  await expect(tiles.first()).toContainText(long);
  await expect(notice).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search exhibits and media' }).fill('e');
  await expect(page.locator('.results .card .title').first()).toHaveText(long);
  await expect(page.locator('.results .card').filter({ hasText: 'The Rosettes' })).toContainText('Example');
});

test('the library shows many exhibits at once: more columns on a wide screen, and a list or compact view that is kept', async ({ page }) => {
  const view = page.getByRole('combobox', { name: 'View exhibits as' });
  const cards = page.locator('main > ul .card');
  const inFirstRow = () => cards.evaluateAll((all) => all.filter((c) => Math.round(c.getBoundingClientRect().top) === Math.round(all[0]!.getBoundingClientRect().top)).length);

  await page.goto('/studio/');
  await createEmpty(page, 'Alpha');
  await expect(view).toHaveCount(0); // one exhibit: nothing to scan
  await createEmpty(page, 'Beta');
  await createEmpty(page, 'Gamma');
  await createEmpty(page, 'Delta');
  await expect(view).toHaveValue('comfortable');
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await inFirstRow()).toBe(4);

  await page.getByRole('button', { name: 'Details — Gamma' }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /Hide this exhibit/ }).check();
  await page.getByRole('button', { name: 'Close' }).click();

  // On a phone, compact puts two side by side.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await inFirstRow()).toBe(1);
  await view.selectOption({ label: 'Compact' });
  await expect.poll(inFirstRow).toBe(2);

  await view.selectOption({ label: 'List' });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(inFirstRow, `at ${width} px`).toBe(1);
    for (const box of await cards.evaluateAll((all) => all.map((c) => c.getBoundingClientRect().height))) {
      expect(box, `row height at ${width} px`).toBeGreaterThanOrEqual(44);
      expect(box, `row height at ${width} px`).toBeLessThanOrEqual(48);
    }
    const meta = card(page, 'Gamma').locator('.meta'); // the longest text in a row does not go under the pencil
    await expect(meta).toContainText('Hidden');
    expect(await meta.evaluate((el) => el.scrollWidth - el.clientWidth), `at ${width} px`).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `at ${width} px`).toBeLessThanOrEqual(0);
  }

  // After a colleague's second import a row also says what is new. That covers neither the count nor the pencil.
  await page.evaluate(async () => {
    const meta = await (await import('/studio/src/store.ts' as string)).loadLibraryMeta();
    const slug = meta.exhibits.find((e: { title: string }) => e.title === 'Gamma').slug;
    localStorage.setItem(`archie.importFreshness.v1.${slug}`, JSON.stringify({ baseline: 20, delta: 12 }));
  });
  await page.reload();
  const gamma = page.locator('.card-wrap').filter({ hasText: 'Gamma' });
  await expect(gamma.getByText('12 new notes')).toBeVisible();
  for (const mode of ['List', 'Compact', 'Comfortable', 'List']) {
    await view.selectOption({ label: mode });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const clashes = await gamma.evaluate((el) => {
        const box = (s: string) => { // with the text that runs out of it, unless it is cut there
          const node = el.querySelector(s)!, r = node.getBoundingClientRect();
          return { left: r.left, top: r.top, bottom: r.bottom, right: getComputedStyle(node).overflowX === 'visible' ? r.left + Math.max(r.width, node.scrollWidth) : r.right };
        };
        const badge = box('.badge');
        return ['.meta', '.title', '.edit-meta'].filter((s) => {
          const other = box(s);
          return badge.left < other.right - 1 && other.left < badge.right - 1 && badge.top < other.bottom - 1 && other.top < badge.bottom - 1;
        });
      });
      expect(clashes, `${mode} at ${width} px`).toEqual([]);
    }
  }

  // It is one preference with the exhibit's own page, and it survives a reload. Every row still opens and selects.
  await page.reload();
  await expect(view).toHaveValue('list');
  await page.getByRole('button', { name: 'Details — Beta' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Beta').click();
  await expect(card(page, 'Beta')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await card(page, 'Beta').click();
  await expect(page.getByRole('heading', { name: 'Beta' })).toBeVisible();
  await page.getByRole('button', { name: 'Add media' }).click(); // an exhibit with no media has no view to choose
  await chooseFiles(page, [resolve(voynich, 'script.jpg')]);
  await page.getByRole('button', { name: 'Add to exhibit' }).click();
  await expect(page.getByRole('combobox', { name: 'View media items as' })).toHaveValue('list');
});

/** An exhibit of one photo, with the photo's own name. */
async function createWithPhoto(page: import('@playwright/test').Page, title: string, photo: string) {
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [resolve(voynich, photo)]);
  await page.getByRole('dialog').getByRole('textbox').first().fill(title);
  await page.getByRole('button', { name: 'Create exhibit', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expectStored(page, title);
  await page.getByRole('button', { name: /Exhibits/ }).first().click();
}

test('Back in Archie returns to the exhibit, or the image on the wall, that was opened from the library', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 520 });
  const scrollY = () => page.evaluate(() => window.scrollY);
  const back = () => page.getByRole('button', { name: /Exhibits/ }).first().click();
  await page.goto('/studio/');
  await createWithPhoto(page, 'Alpha', 'script.jpg');
  await createEmpty(page, 'Beta');
  await createEmpty(page, 'Gamma');
  await createEmpty(page, 'Delta');

  const openFrom = async (title: string) => {
    await card(page, title).scrollIntoViewIfNeeded();
    const left = await scrollY();
    await card(page, title).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    return left;
  };
  await page.evaluate(() => window.scrollTo(0, 0));
  const left = await openFrom('Gamma');
  expect(left).toBeGreaterThan(100);
  await back();
  await expect(card(page, 'Gamma')).toBeFocused();
  expect(await scrollY()).toBe(left);

  // The browser's own Back leads to the same place.
  await openFrom('Gamma');
  await page.goBack();
  await expect(card(page, 'Gamma')).toBeFocused();
  expect(await scrollY()).toBe(left);

  // An image on the wall. The examples' shelf is open again when the way back is to one of them.
  await page.getByRole('button', { name: 'All images', exact: true }).click();
  await page.getByRole('button', { name: /^\W*Examples/ }).click();
  const tile = page.locator('.tile[data-exhibit="voynich"]').last();
  const id = await tile.getAttribute('data-object');
  await tile.click();
  await expect(page).toHaveURL(new RegExp(`voynich/o/${id}`));
  await page.goBack();
  await back();
  await expect(page.locator(`.tile[data-exhibit="voynich"][data-object="${id}"]`)).toBeFocused();
  await expect(page.locator(`.tile[data-exhibit="voynich"][data-object="${id}"]`)).toBeInViewport();
});

test('"Recently changed" puts the exhibit you worked on last first, also after only a note, and says when', async ({ page }) => {
  const sort = page.getByRole('combobox', { name: 'Sort exhibits' });
  const inOrder = (...titles: string[]) => expect(page.locator('main > ul .title')).toHaveText(titles);
  await page.goto('/studio/');
  await createWithPhoto(page, 'Alpha', 'script.jpg');
  await createEmpty(page, 'Beta');
  await createEmpty(page, 'Gamma');
  await expect(page.locator('main > ul')).not.toContainText('just now'); // the time is said only where it explains the order
  await sort.selectOption({ label: 'Recently changed' });
  await inOrder('Gamma', 'Beta', 'Alpha');

  // To look at an exhibit is not to change it.
  await card(page, 'Beta').click();
  await expect(page.getByRole('heading', { name: 'Beta' })).toBeVisible();
  await page.getByRole('button', { name: /Exhibits/ }).first().click();
  await inOrder('Gamma', 'Beta', 'Alpha');

  await card(page, 'Alpha').click();
  await page.locator('.plate').first().click();
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const plate = (await page.locator('.canvas-plate').boundingBox())!;
  const from = [plate.x + plate.width * 0.45, plate.y + plate.height * 0.4] as const;
  await drawBox(page, from, [from[0] + 50, from[1] + 50]);
  await page.locator('.note-editor-region textarea').fill('A second hand');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'A second hand');
  await page.goBack();
  await page.getByRole('button', { name: /Exhibits/ }).first().click();
  await inOrder('Alpha', 'Gamma', 'Beta');
  await expect(card(page, 'Alpha')).toContainText('1 media item · just now');

  await page.reload();
  await expect(sort).toHaveValue('recent');
  await inOrder('Alpha', 'Gamma', 'Beta');
});

test('search finds an exhibit by its details and by its media, says why, and leads to each group', async ({ page }) => {
  await page.goto('/studio/');
  await createWithPhoto(page, 'Alpha', 'script.jpg');
  await createEmpty(page, 'Beta');
  await createEmpty(page, 'Transcript');
  await page.getByRole('button', { name: 'Details — Beta' }).click();
  await page.getByRole('dialog').getByPlaceholder(/description of this exhibit/).fill('Notes on the script');
  await page.getByRole('button', { name: 'Close' }).click();

  const search = page.getByRole('searchbox', { name: 'Search exhibits and media' });
  const found = page.locator('.results .card').filter({ hasNotText: 'Example' });
  await search.fill('script');
  await expect(found.locator('.title')).toHaveText(['Beta', 'Transcript', 'Alpha']); // library order, and media last
  await expect(found.nth(0)).toContainText('found in its details');
  await expect(found.nth(1)).not.toContainText('found');
  await expect(found.nth(2)).toContainText('1 media item · 1 found');

  // However many exhibits there are, one press leads to the media.
  await page.setViewportSize({ width: 390, height: 520 });
  const media = page.getByRole('heading', { name: /^Media/ });
  await expect(media).not.toBeInViewport();
  await page.getByRole('group', { name: 'Search results' }).getByRole('button', { name: 'Media' }).click();
  await expect(media).toBeFocused();
  await expect(media).toBeInViewport({ ratio: 1 });
  const bar = (await page.getByRole('button', { name: /New exhibit/ }).boundingBox())!;
  expect((await media.boundingBox())!.y).toBeGreaterThan(bar.y + bar.height);

  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(card(page, 'Transcript')).toBeVisible();
});
