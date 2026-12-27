import { test, expect } from '@playwright/test';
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

test('STU-NAR-001/003A/003B/003C narrative add edit reorder remove', async ({ page }) => {
  await openLocalArticle(page); await page.getByText('Narrative', { exact: true }).click().catch(() => {}); await page.locator('button[title="Add a new section to this exhibit\'s narrative"]').click();
  const title = page.getByRole('textbox', { name: 'Section title' }).first(); await title.fill('First beat'); await title.press('Tab');
  const prose = page.getByRole('textbox', { name: 'Section prose' }).first(); await prose.fill('First passage'); await prose.press('Tab');
  await page.locator('button[title="Add a new section to this exhibit\'s narrative"]').click(); await expect(page.getByRole('textbox', { name: 'Section title' })).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Section title' }).nth(1).fill('Second beat'); await page.getByRole('textbox', { name: 'Section title' }).nth(1).press('Tab');
  await page.getByRole('button', { name: 'Move up' }).last().click(); await expect(page.getByRole('textbox', { name: 'Section title' }).first()).toHaveValue('Second beat');
  await page.getByRole('button', { name: 'Remove section' }).last().click(); await expect(page.getByRole('textbox', { name: 'Section title' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove section' }).click(); await expect(page.getByRole('alert', { name: 'Remove the last section' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep' }).click(); await expect(page.getByRole('textbox', { name: 'Section title' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove section' }).click(); await page.getByRole('button', { name: 'Remove', exact: true }).click(); await expect(page.getByText('Narrative cleared')).toBeVisible();
});

test('going to a section scrolls only the sidebar, and the top bar stays on screen', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /^Narrative/ }).click();
  const add = page.getByRole('button', { name: 'Add a section' });
  const titles = page.getByRole('textbox', { name: 'Section title' });
  await add.click(); await expect(titles).toHaveCount(1);
  await add.click(); await expect(titles).toHaveCount(2);

  await page.getByRole('button', { name: /show this section|on this section/ }).last().click();
  await expect(titles.last()).toBeInViewport();
  // A page taller than its window is what let the whole app scroll with the section.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0);
  await expect(page.getByRole('button', { name: 'Help' })).toBeInViewport({ ratio: 1 });
});
