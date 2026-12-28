import { test, expect, type Locator, type Page } from '@playwright/test';
import { openLocalArticle } from './local-article.js';
import { serveRosettes } from './local-rosettes.js';
import { expectNoteSaved, persistedTargets } from './persisted-targets.js';

test('STU-UX-001/002/007 Help lists the shortcuts, Escape returns focus to it, and it opens the tutorial', async ({ page }) => {
  await page.goto('/studio/');
  const help = page.getByRole('button', { name: 'Help' });
  await help.click();
  await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  const shortcuts = page.getByRole('dialog', { name: /Keyboard shortcuts|Shortcuts/ });
  await expect(shortcuts).toContainText('Cite a note or exhibit');
  await expect(shortcuts).toContainText('Select all media items');
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveCount(0);
  await expect(help).toBeFocused();

  await help.click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  const tutorial = page.getByRole('dialog', { name: /tutorial/i });
  await expect(tutorial).toBeVisible();
  await expect(tutorial.locator('iframe[title="Archie onboarding tutorial"]')).toBeAttached();
  await tutorial.getByRole('button', { name: 'Close tutorial' }).click();
  await expect(tutorial).toHaveCount(0);
});

test('the tutorial can be read to the end and closed with the keyboard alone', async ({ page }) => {
  const { help, tutorial, slides } = await openTutorial(page);
  const next = slides.getByRole('button', { name: 'Next ›', exact: true });
  await tabTo(page, next);
  const heading = slides.locator('.slide.active').getByRole('heading').first();
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('How everything nests');
  // Seven steps of two slides. Each heading is awaited, so a press never lands on a page that is leaving.
  for (const text of [
    'Get your media in', "The two you'd miss", 'Where your work lives', 'Make it yours, keep it safe',
    'Group your notes two ways', 'Connect and weight them', 'Lead the reader through it', 'What one Section is',
    'Import notes from a spreadsheet', 'No coordinates? They wait for you', 'Share it — the easy way first',
  ]) {
    await expect(next).toBeEnabled();
    await page.keyboard.press('ArrowRight');
    await expect(heading).toHaveText(text);
  }
  // Back into the step before shows its last slide, the one just read.
  await page.keyboard.press('ArrowLeft');
  await expect(heading).toHaveText('No coordinates? They wait for you');
  await page.keyboard.press('ArrowRight');
  await expect(heading).toHaveText('Share it — the easy way first');
  await page.keyboard.press('ArrowRight');
  await expect(heading).toHaveText('Or put it live on the web');

  const done = slides.getByRole('button', { name: 'Done' });
  await page.keyboard.press('ArrowRight'); // an arrow too many does not close it
  await tabTo(page, done);
  await page.keyboard.press('Tab'); // past the last control: around to the first, never to the page behind
  await expect(tutorial.getByRole('button', { name: 'Close tutorial' })).toBeFocused();
  await tabTo(page, done);
  await page.keyboard.press('Enter');
  await expect(tutorial).toHaveCount(0);
  await expect(help).toBeFocused();
});

test('Escape inside the tutorial closes an open definition first, then the tutorial', async ({ page }) => {
  const { help, tutorial, slides } = await openTutorial(page);
  await slides.getByRole('button', { name: 'Next ›' }).click();
  const definition = slides.locator('.gloss-pop');
  await slides.locator('.slide.active .term').first().hover();
  await expect(definition).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(definition).toBeHidden();
  await expect(tutorial).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tutorial).toHaveCount(0);
  await expect(help).toBeFocused();
});

async function openTutorial(page: Page) {
  await page.goto('/studio/');
  const help = page.getByRole('button', { name: 'Help' });
  await help.click();
  await page.getByRole('menuitem', { name: /Start the tutorial/ }).click();
  const tutorial = page.getByRole('dialog', { name: /tutorial/i });
  const slides = tutorial.frameLocator('iframe');
  await expect(slides.getByRole('heading', { name: 'Meet Archie' })).toBeVisible();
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
  await editor.getByRole('button', { name: /Comment Citation UX/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: 'Browse' }).click();
  await expect(dialog.getByRole('tab', { name: 'Browse' })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('tab', { name: 'Search' }).click();
  const search = dialog.getByPlaceholder(/Search for a note or exhibit/);
  await search.fill('term-that-does-not-exist');
  await expect(dialog).toContainText(/No notes, objects, or exhibits match/);
  await search.fill('article');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(editor.getByRole('textbox').first()).toHaveValue(/^Citation UX\[article\]\(archie:[^)]+\/#[^)]*\/o\/[^)]+\)$/i);
  await expectNoteSaved(page, 'Citation UX[article](archie:'); // before Done, which stores the box's text anyway
});

test('the cite palette leaves out the examples, and an export says which link has nowhere to go', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'UX Tester')); // or the export asks for a name
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  const text = 'See [the lost exhibit](archie:lost/).';
  await editor.getByRole('textbox').first().fill(text);
  await editor.getByRole('button', { name: /Comment See/ }).click();
  const palette = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await palette.getByPlaceholder(/Search for a note or exhibit/).fill('The Whole Manuscript'); // an example, which is never published
  await expect(palette).toContainText(/No notes, objects, or exhibits match/);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expectNoteSaved(page, text);

  await page.locator('[data-action="export-a-copy"]').click();
  const dialog = page.getByRole('dialog', { name: 'Publish' });
  await Promise.all([page.waitForEvent('download'), dialog.locator('[data-export="single-file"]').click()]);
  await expect(dialog.getByRole('status')).toContainText('1 cited link has nowhere to go');
  await expect(dialog.getByRole('status')).toContainText('/lost');
});

test('a kept copy of an example links to itself, keeps its whole-image notes, and exports only the links that lead out of it as dead', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'UX Tester')); // or the export asks for a name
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
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Of it all');
  await page.locator('[data-action="export-a-copy"]').click();
  const dialog = page.getByRole('dialog', { name: 'Publish' });
  await Promise.all([page.waitForEvent('download'), dialog.locator('[data-export="single-file"]').click()]);
  // Only the link to the other example, which the copy cannot mend. It also shows that the whole-image note is in the export.
  await expect(dialog.getByRole('status')).toContainText('1 cited link has nowhere to go');
  await expect(dialog.getByRole('status')).toContainText('/geo-map');
});

test('STU-UX-003 rail keyboard activates a media item', async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole('navigation', { name: 'Exhibit objects' });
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
  await expect(writer.getByRole('button', { name: /Two tab probe 0 media items/ })).toBeVisible();

  const reader = await context.newPage();
  await reader.goto('/studio/');
  await expect(reader.getByRole('button', { name: /Two tab probe 0 media items/ })).toBeVisible();
  await reader.getByRole('button', { name: /Two tab probe 0 media items/ }).click();
  await expect(reader.locator('span.safety-state.read-only')).toBeVisible({ timeout: 8000 });
  await expect(reader.getByRole('button', { name: 'Take over editing' })).toBeVisible();

  await writer.close();
  await expect(reader.locator('span.safety-state.read-only')).toHaveCount(0, { timeout: 10000 });
  await expect(reader.getByRole('button', { name: 'Take over editing' })).toHaveCount(0);
  await reader.close();
  await context.close();
});
