import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { openFromComputer } from './from-computer.js';
import { openLocalArticle } from './local-article.js';

test('starting the narrative, or opening a section from the overview, shows the narrative', async ({ page }) => {
  await openLocalArticle(page);
  const row = page.getByRole('button', { name: /^Narrative / });
  const start = page.getByRole('button', { name: 'Start the narrative' });
  await expect(row).toHaveAttribute('aria-expanded', 'false'); // opened as a photo, so the row stays folded
  await page.getByRole('button', { name: 'Hide sidebar' }).click(); // a folded sidebar must not hide the result
  await page.goBack();
  await start.click();
  await page.getByRole('button', { name: /Add a section/ }).click();
  const title = page.getByRole('textbox', { name: 'Section title' });
  await title.fill('First beat'); await title.press('Tab');
  await row.click();
  await expect(title).toHaveCount(0);

  await page.goBack();
  await page.getByRole('button', { name: /First beat/ }).click();
  await expect(title).toHaveValue('First beat');
  await expect(page.getByRole('listitem').filter({ has: title })).toBeFocused();
});

/** The narrative panel of a new exhibit, with sections of these titles. The last one is open. */
async function openNarrative(page: Page, titles: string[]) {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /^Narrative/ }).click();
  for (const title of titles) {
    await page.getByRole('button', { name: 'Add a section' }).click();
    // No click in the field: a new section takes the focus, with its first title selected.
    await expect(titleField(page)).toBeFocused();
    await page.keyboard.type(title);
    await page.keyboard.press('Tab'); // a title is stored when the author leaves it
  }
}
const titleField = (page: Page) => page.getByRole('textbox', { name: 'Section title' });
const sections = (page: Page) => page.locator('.sidebar').getByRole('listitem', { name: /^Section \d+: / });
const order = (page: Page) => sections(page).evaluateAll((all) => all.map((s) => s.getAttribute('aria-label')!.replace(/^Section \d+: /, '')));

test('STU-NAR-001/003A/003B/003C narrative add edit reorder remove', async ({ page }) => {
  await openNarrative(page, ['First beat', 'Second beat']);
  await page.getByRole('textbox', { name: 'Section prose' }).fill('Second passage');
  await page.getByRole('button', { name: 'Move up' }).click();
  await expect.poll(() => order(page)).toEqual(['Second beat', 'First beat']);
  await expect(page.getByRole('button', { name: 'Move down' })).toBeFocused(); // the first section cannot go further up
  await page.getByRole('button', { name: /First beat article/ }).click(); // a folded section is one row that opens
  await expect(titleField(page)).toHaveValue('First beat');
  await page.getByRole('button', { name: 'Remove section' }).click();
  await expect(page.getByRole('textbox', { name: 'Section prose' })).toHaveValue('Second passage'); // an only section is open
  await expect(sections(page)).toBeFocused();
  await page.getByRole('button', { name: 'Remove section' }).click(); await expect(page.getByRole('alert', { name: 'Remove the last section' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep' }).click(); await expect(titleField(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove section' }).click(); await page.getByRole('button', { name: 'Remove', exact: true }).click(); await expect(page.getByText('Narrative cleared')).toBeVisible();
});

const many = Array.from({ length: 25 }, (_, i) => `Passage ${i + 1}`);

test('25 sections: a new one is in view, and any of them moves to any place by keyboard or by drag', async ({ page }) => {
  await openNarrative(page, many);
  await expect(titleField(page)).toBeInViewport({ ratio: 1 });

  const grip = (name: string) => page.getByRole('button', { name: new RegExp(`(Reorder|Moving) ${name}\\b`) });
  await grip('Passage 25').focus();
  for (const key of ['Enter', 'Home', 'ArrowDown']) await page.keyboard.press(key);
  await expect(page.getByRole('status').filter({ hasText: 'Moved to position 2 of 25.' })).toBeAttached();
  await expect(grip('Passage 25')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  const moved = ['Passage 1', 'Passage 25', ...many.slice(1, 24)];
  await expect.poll(() => order(page)).toEqual(moved);
  await expect(grip('Passage 25')).toBeFocused();

  // Escape puts it back, and so does leaving the handle.
  for (const key of ['Enter', 'End', 'Escape']) await page.keyboard.press(key);
  await expect.poll(() => order(page)).toEqual(moved);
  for (const key of ['Enter', 'End', 'Tab']) await page.keyboard.press(key);
  await expect.poll(() => order(page)).toEqual(moved);

  // Both ends in view first: dragTo scrolls with the button down, and Chromium then picks up another grip.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.locator('.sidebar').evaluate((side) => { side.scrollTop = 0; });
  await grip('Passage 4').dragTo(sections(page).first(), { targetPosition: { x: 60, y: 4 } });
  await expect.poll(() => order(page)).toEqual(['Passage 4', 'Passage 1', 'Passage 25', 'Passage 2', 'Passage 3', ...many.slice(4, 24)]);
});

test('while a section is being moved, a click in the open section still acts on that section', async ({ page }) => {
  await openNarrative(page, ['Beat 1', 'Beat 2', 'Beat 3']);
  await page.getByRole('button', { name: 'Reorder Beat 1' }).focus();
  for (const key of ['Enter', 'End']) await page.keyboard.press(key); // shown as 2, 3, 1 until it is dropped
  await page.getByRole('button', { name: 'Remove section' }).click(); // the open one, Beat 3
  await expect.poll(() => order(page)).toEqual(['Beat 1', 'Beat 2']);
});

test('showing a new section again leaves the focus on the button', async ({ page }) => {
  await openNarrative(page, ['Beat 1', 'Beat 2']);
  const show = page.getByRole('button', { name: /on this section/ });
  await show.click();
  await page.waitForTimeout(100); // the focus would move a tick after the click
  await expect(show).toBeFocused();
});

test('a passage is shown in full, in the one scroll area of the sidebar, with Add a section in reach', async ({ page }) => {
  await openNarrative(page, many.slice(0, 12));
  const prose = page.getByRole('textbox', { name: 'Section prose' });
  await prose.fill('A line of the passage that the author reads while the next one is written.\n'.repeat(14));
  expect(await prose.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await prose.press('Control+End');
  await page.keyboard.type('The last line');
  const add = page.getByRole('button', { name: 'Add a section' });
  await expect(add).toBeInViewport({ ratio: 1 });
  // The line that is being typed is above the row that holds the button, not behind it.
  const line = await prose.evaluate((el) => el.getBoundingClientRect().bottom - 10);
  expect(line).toBeLessThan((await add.boundingBox())!.y);

  const scrollers = await page.locator('.sidebar').evaluate((side) => [side, ...side.querySelectorAll('*')]
    .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight).map((el) => el.className.split(' ')[0]));
  expect(scrollers).toEqual(['sidebar']);
  await page.locator('.sidebar').evaluate((side) => { side.scrollTop = 0; });
  await expect(add).toBeInViewport({ ratio: 1 });

  // On a phone the page scrolls in place of the sidebar, and the same holds.
  await page.setViewportSize({ width: 390, height: 844 });
  await prose.press('Control+End');
  await page.keyboard.type(' on a phone');
  await expect.poll(async () => (await prose.evaluate((el) => el.getBoundingClientRect().bottom - 10)) - (await add.boundingBox())!.y).toBeLessThan(0);
});

test('going to a section scrolls only the sidebar, and the top bar stays on screen', async ({ page }) => {
  await openNarrative(page, many.slice(0, 12));
  await page.getByRole('button', { name: /Passage 2 article/ }).click();
  await expect(titleField(page)).toHaveValue('Passage 2');
  await expect(titleField(page)).toBeInViewport({ ratio: 1 });
  // A page taller than its window is what let the whole app scroll with the section.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0);
  await expect(page.getByRole('button', { name: 'Help' })).toBeInViewport({ ratio: 1 });
});

const chooser = (page: Page) => page.getByRole('dialog', { name: 'Item for “Opening”' });
const openSection = (page: Page) => page.getByRole('listitem').filter({ has: titleField(page) });

test('a section changes its item in place, and the area on the old item is one press away', async ({ page }) => {
  await openNarrative(page, []);
  // The button names the item in view, because that is what the section will show.
  await page.getByRole('button', { name: 'Add a section with article' }).click();
  await page.keyboard.type('Opening');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Set area' }).click();
  const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.16], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.30]);
  await expect(openSection(page)).toContainText('area set');

  const change = page.getByRole('button', { name: /^Change the item/ });
  await change.click();
  await expect(chooser(page).getByRole('button', { name: /article/ })).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(change).toBeFocused();
  await change.click();
  await chooser(page).getByRole('button', { name: /^herbal/ }).click();

  await expect(chooser(page)).toHaveCount(0);
  await expect(change).toBeFocused();
  await expect(openSection(page)).toContainText('herbal');
  await expect(openSection(page)).toContainText('Whole item'); // the area belonged to the old item
  await expect(page.getByRole('navigation', { name: 'Exhibit objects' }).locator('[aria-current]')).toContainText('herbal');

  await page.getByRole('button', { name: 'Go back to article' }).click();
  await expect(openSection(page)).toContainText('area set');
  await expect(page.getByRole('navigation', { name: 'Exhibit objects' }).locator('[aria-current]')).toContainText('article');
});

test('a section whose item was removed opens from the overview and takes another item', async ({ page }) => {
  await openNarrative(page, ['Opening']);
  await page.getByRole('button', { name: 'Remove from exhibit' }).click();
  await page.getByRole('button', { name: /^Confirm/ }).click();
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.getByRole('button', { name: /Opening.*Media item removed/ }).click();

  await openSection(page).getByRole('button', { name: 'Choose an item' }).click();
  await chooser(page).getByRole('button', { name: /^herbal/ }).click();
  await expect(openSection(page)).not.toContainText('Media item removed');

  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByRole('group', { name: 'Media items — reading order' }).getByRole('button', { name: /^Section 1 herbal/ })).toBeVisible();
});

test('with many items, the chooser starts at the one that is shown and finds another by its title', async ({ page }) => {
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await openFromComputer(page);
  const buffer = readFileSync(resolve(process.cwd(), 'public/voynich/article.png'));
  await page.getByLabel('Choose images', { exact: true }).setInputFiles(
    Array.from({ length: 30 }, (_, i) => ({ name: `leaf ${i + 101}.png`, mimeType: 'image/png', buffer })));
  await page.getByLabel('Exhibit title').fill('Leaves');
  await page.getByRole('button', { name: /Create exhibit/ }).click();
  await page.getByRole('button', { name: /^\d+ leaf 128$/ }).click();
  await page.getByRole('button', { name: /^Narrative/ }).click();
  await page.getByRole('button', { name: 'Add a section with leaf 128' }).click();
  await page.keyboard.type('Opening');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: /^Change the item/ }).click();
  await expect(chooser(page).getByRole('button', { name: /leaf 128/ })).toBeInViewport();
  await page.keyboard.type('none such'); // the field has the focus
  await expect(chooser(page).getByRole('status')).toHaveText('No title matches “none such”.');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('103');
  await page.keyboard.press('Enter');
  await expect(chooser(page)).toHaveCount(0);
  await expect(openSection(page)).toContainText('leaf 103');
});

test('on a phone the page stays at the section when its item changes, and Go to shows the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); // the canvas, the notes and the narrative stack, so the page scrolls
  await openNarrative(page, ['Opening']);
  const change = page.getByRole('button', { name: /^Change the item/ });
  for (const item of [/^herbal/, /^article/, /^herbal/]) {
    await change.click();
    await chooser(page).getByRole('button', { name: item }).click();
    await expect(change).toBeFocused();
    await page.waitForTimeout(1000); // a smooth scroll of the page would take less
    await expect(change).toBeInViewport({ ratio: 1 });
  }

  await page.getByRole('navigation', { name: 'Exhibit objects' }).getByRole('button', { name: /article/ }).click();
  await page.getByRole('button', { name: /^Go to herbal/ }).click();
  await expect(page.locator('.canvas-plate').first()).toBeInViewport({ ratio: 0.9 });
});
