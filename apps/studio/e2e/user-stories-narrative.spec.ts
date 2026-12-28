import { test, expect, type Page } from '@playwright/test';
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
