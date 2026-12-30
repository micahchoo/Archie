import { test, expect, type Locator, type Page } from '@playwright/test';
import { openLocalArticle } from './local-article.js';
import { serveRosettes } from './local-rosettes.js';
import { expectNoteSaved, persistedTargets } from './persisted-targets.js';
import { openExport } from './exhibit-pages.js';

test('STU-UX-001/002/007 Help lists the shortcuts, Escape returns focus to it, and it opens the tutorial', async ({ page }) => {
  await page.goto('/studio/');
  const help = page.getByRole('button', { name: 'Help' });
  await help.click();
  await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  const shortcuts = page.getByRole('dialog', { name: /Keyboard shortcuts|Shortcuts/ });
  await expect(shortcuts).toContainText('Cite a note or exhibit');
  await expect(shortcuts).toContainText('Select all items');
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveCount(0);
  await expect(help).toBeFocused();

  await help.click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  const tutorial = page.getByRole('dialog', { name: /tutorial/i });
  await expect(tutorial).toBeVisible();
  await expect(tutorial.locator('iframe[title="Archie onboarding tutorial"]')).toBeAttached();
  await tutorial.getByRole('button', { name: 'Close' }).click();
  await expect(tutorial).toHaveCount(0);
});

test('the tutorial can be read to the end and closed with the keyboard alone', async ({ page }) => {
  const { help, tutorial, slides } = await openTutorial(page);
  const heading = slides.locator('.slide.active').getByRole('heading');
  await tabTo(page, slides.getByRole('button', { name: 'Next', exact: true }));
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('Make an exhibit from your pictures');
  for (const text of ['Write two notes', 'Tell the story', 'Look at it, keep it, send it']) {
    await page.keyboard.press('ArrowRight');
    await expect(heading).toHaveText(text);
  }
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText('Tell the story');
  await page.keyboard.press('ArrowRight');
  await expect(slides.getByText('Page 5 of 5')).toBeVisible();

  const done = slides.getByRole('button', { name: 'Done' });
  await page.keyboard.press('ArrowRight'); // an arrow too many does not close it
  await tabTo(page, done);
  await page.keyboard.press('Tab'); // past the last control: around to the first, never to the page behind
  await expect(tutorial.getByRole('button', { name: 'Close' })).toBeFocused();
  await tabTo(page, done);
  await page.keyboard.press('Enter');
  await expect(tutorial).toHaveCount(0);
  await expect(help).toBeFocused();
});

test('the tutorial opens again at the page where the author left it to do the steps', async ({ page }) => {
  const { help, tutorial, slides } = await openTutorial(page);
  await slides.getByRole('button', { name: 'Next', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(tutorial).toHaveCount(0);
  await expect(help).toBeFocused();
  await help.click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  await expect(slides.getByRole('heading', { name: 'Make an exhibit from your pictures' })).toBeVisible();
});

async function openTutorial(page: Page) {
  await page.goto('/studio/');
  const help = page.getByRole('button', { name: 'Help' });
  await help.click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  const tutorial = page.getByRole('dialog', { name: /tutorial/i });
  const slides = tutorial.frameLocator('iframe');
  await expect(slides.getByRole('heading', { name: 'See what you will make' })).toBeVisible();
  return { help, tutorial, slides };
}

/** Press Tab until `target` has the focus, as a person does. */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 20; presses++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement && document.hasFocus())) return;
  }
  await expect(target).toBeFocused();
}

test('STU-UX-010 and STU-ANN-010 a citation picked with the keyboard goes into the note and is saved', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await editor.getByRole('textbox').first().fill('Citation UX');
  await editor.getByRole('button', { name: /Cite/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: 'Pictures' }).click();
  await expect(dialog.getByRole('tab', { name: 'Pictures' })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('tab', { name: 'List' }).click();
  const search = dialog.getByPlaceholder(/Search for a note/);
  await search.fill('term-that-does-not-exist');
  await expect(dialog).toContainText(/No note, item or exhibit matches/);
  await search.fill('article');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(editor.getByRole('textbox').first()).toHaveValue(/^Citation UX \[article\]\(archie:[^)]+\/#[^)]*\/o\/[^)]+\) $/i);
  await expectNoteSaved(page, 'Citation UX [article](archie:'); // before Done, which stores the box's text anyway
});

test('the cite palette leaves out the examples, and an export says which link has nowhere to go', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'UX Tester'));
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  const text = 'See [the lost exhibit](archie:lost/).';
  await editor.getByRole('textbox').first().fill(text);
  await editor.getByRole('button', { name: /Cite/ }).click();
  const palette = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await palette.getByPlaceholder(/Search for a note/).fill('Pages of the Voynich Manuscript'); // an example, which is never published
  await expect(palette).toContainText(/No note, item or exhibit matches/);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expectNoteSaved(page, text);

  await openExport(page);
  const dialog = page.getByRole('dialog');
  await Promise.all([page.waitForEvent('download'), dialog.locator('[data-export="single-file"]').click()]);
  await dialog.getByText('1 cited link has nowhere to go').click();
  await expect(dialog.getByRole('listitem')).toContainText('to lost');
});

test('a kept copy of an example links to itself, keeps its whole-image notes, and exports only the links that lead out of it as dead', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'UX Tester'));
  await serveRosettes(page);
  await page.goto('/studio/#/voynich-rosettes/o/ex-voynich.o9');
  await page.getByRole('button', { name: /Whole image/ }).click();
  const box = page.locator('.note-editor-region').getByRole('textbox').first();
  await box.fill('Of it all: [the foldout](archie:voynich-rosettes/#/o/ex-voynich.o9), and [another example](archie:geo-map/).');
  await box.blur(); // the box gives its text to the note then
  await page.getByRole('button', { name: /^Keep a copy$/ }).click();
  await expect(page).toHaveURL(/#\/voynich-rosettes-copy/);

  // The example's own note links to the example too ("See the Rosettes alone").
  await expectNoteSaved(page, '[See the Rosettes alone, deep-zoomed.](archie:voynich-rosettes-copy/)');
  await expectNoteSaved(page, '[the foldout](archie:voynich-rosettes-copy/#/o/ex-voynich.o9)');
  expect(JSON.stringify(await persistedTargets(page))).not.toContain('archie:voynich-rosettes/');

  await page.goto('/studio/#/voynich-rosettes-copy/o/ex-voynich.o9');
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Of it all');
  await openExport(page);
  const dialog = page.getByRole('dialog');
  await Promise.all([page.waitForEvent('download'), dialog.locator('[data-export="single-file"]').click()]);
  // Only the link to the other example, which the copy cannot mend. It also shows that the whole-image note is in the export.
  await dialog.getByText('1 cited link has nowhere to go').click();
  await expect(dialog.getByRole('listitem')).toContainText('to geo-map');
});

test('STU-UX-003 rail keyboard activates a media item', async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole('navigation', { name: 'All items' });
  const article = rail.getByRole('button', { name: /article/ }).first();
  await article.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(rail.getByRole('button', { name: /balneological/ })).toHaveAttribute('aria-current', 'true');
});

test('STU-UX-005 second tab is read-only, then promotes after writer closes', async ({ browser }) => {
  const context = await browser.newContext();
  const writer = await context.newPage();
  await writer.goto('/studio/');
  await writer.getByRole('button', { name: /New exhibit/ }).first().click();
  await writer.getByText('Start empty', { exact: true }).click();
  await writer.locator('#createTitle').fill('Two tab probe');
  await writer.getByRole('button', { name: 'Create exhibit', exact: true }).click();
  await expect(writer.getByRole('heading', { level: 1, name: 'Two tab probe' })).toBeVisible(); // the library screen has an "Exhibits" button too
  await writer.getByRole('button', { name: /Exhibits/ }).first().click();
  await expect(writer.getByRole('button', { name: /Two tab probe 0 items/ })).toBeVisible();

  const reader = await context.newPage();
  await reader.goto('/studio/');
  await expect(reader.getByRole('button', { name: /Two tab probe 0 items/ })).toBeVisible();
  await reader.getByRole('button', { name: /Two tab probe 0 items/ }).click();
  await expect(reader.locator('span.safety-state.read-only')).toBeVisible({ timeout: 8000 });
  await expect(reader.getByRole('button', { name: 'Take over editing' })).toBeVisible();

  await writer.close();
  await expect(reader.locator('span.safety-state.read-only')).toHaveCount(0, { timeout: 10000 });
  await expect(reader.getByRole('button', { name: 'Take over editing' })).toHaveCount(0);
  await reader.close();
  await context.close();
});

const GUIDE = 'https://github.com/micahchoo/Archie/tree/main/docs/guide#readme';
const guidePage = (page: Page) => page.context().route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Guide to Archie</h1>' }));

test('the guide opens in a new tab, from the Help menu and from the last page of the tutorial', async ({ page }) => {
  await guidePage(page);
  const { help, tutorial, slides } = await openTutorial(page);
  while (await slides.getByRole('button', { name: 'Next' }).count()) await slides.getByRole('button', { name: 'Next' }).click();
  const [fromTutorial] = await Promise.all([page.waitForEvent('popup'), slides.getByRole('link', { name: 'guide' }).click()]);
  await expect(fromTutorial).toHaveURL(GUIDE);
  await fromTutorial.close();
  await tutorial.getByRole('button', { name: 'Close' }).click();
  await help.click();
  const [fromMenu] = await Promise.all([page.waitForEvent('popup'), page.getByRole('menuitem', { name: 'Read the guide' }).click()]);
  await expect(fromMenu).toHaveURL(GUIDE);
});

test('in the desktop app, whose window has no tabs, the link of the tutorial goes to the browser of the person', async ({ page }) => {
  await openTutorial(page);
  // From here on Archie takes this page for its desktop window. The command for the browser goes to the shell.
  await page.evaluate(() => { (window as any).asked = []; (window as any).__TAURI_INTERNALS__ = { invoke: async (command: string, args: unknown) => { (window as any).asked.push([command, args]); } }; });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Help' }).click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  const slides = page.getByRole('dialog', { name: /tutorial/i }).frameLocator('iframe');
  await expect(slides.locator('.slide.active')).toBeVisible();
  while (await slides.getByRole('button', { name: 'Next' }).count()) await slides.getByRole('button', { name: 'Next' }).click();
  await slides.getByRole('link', { name: 'guide' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).asked)).toEqual([['plugin:opener|open_url', expect.objectContaining({ url: GUIDE })]]);
  expect(page.context().pages()).toHaveLength(1);
});
