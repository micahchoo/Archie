import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';

/** Create an exhibit from the local `public/voynich` folder and open its first image in the editor. */
export async function openLocalArticle(page: Page): Promise<void> {
  await page.goto('/studio/');
  await createLocalArticle(page);
}

/** The same from a library that is on screen already, with a title that the author chose. */
export async function createLocalArticle(page: Page, title?: string): Promise<void> {
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await page.getByText('From a media folder', { exact: true }).click();
  await page.getByLabel('Choose a folder of media').setInputFiles(resolve(process.cwd(), 'public/voynich'));
  await expect(page.getByText(/image/).first()).toBeVisible();
  if (title) await page.getByLabel('Exhibit title').fill(title);
  await page.getByRole('button', { name: /Create exhibit/ }).click();
  await expect(page.getByRole('group', { name: 'Media items — reading order' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: /^1 article$/ }).click();
  await expect(page.getByRole('navigation', { name: 'Exhibit objects' })).toBeVisible();
  await expect(page.locator('.canvas-plate').first()).toBeVisible({ timeout: 15000 });
}
