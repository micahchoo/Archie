import { test, expect } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { CORE_URL, expectNoteSaved, persistedTargets } from './persisted-targets.js';
import { openLocalArticle } from './local-article.js';
import { passageOf, stage, titleOf, toNarrative } from './narrative-page.js';
import { readStored } from './stored-text.js';

async function createWholeNote(page: import('@playwright/test').Page, comment: string) {
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible({ timeout: 8000 });
  await editor.getByRole('textbox').first().fill(comment);
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText(comment);
}

test('STU-ANN-006/007 a note changed to a region and a deleted note both survive a reload', async ({ page }) => {
  await openLocalArticle(page);
  await createWholeNote(page, 'Retained probe');
  await createWholeNote(page, 'Delete probe');
  await createWholeNote(page, 'Scope conversion probe');
  await page.getByRole('button', { name: 'Scope conversion probe' }).click();
  await expect(page.getByRole('button', { name: 'Draw a place' })).toBeVisible();
  await page.getByRole('button', { name: 'Draw a place' }).click();
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const plate = await page.locator('.canvas-plate').first().boundingBox();
  if (!plate) throw new Error('scope conversion canvas has no layout box');
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.16], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.30]);
  // The tool disarms once the new region lands. Until then the editor's absence below means nothing.
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const converted = page.locator('.note-editor-region');
  if (await converted.count() === 0) {
    await page.getByRole('button', { name: 'Scope conversion probe' }).last().click();
  }
  await expect(converted).toBeVisible({ timeout: 8000 });
  await expect(converted).toContainText('A part of the image');
  const convertedComment = await converted.getByRole('textbox').first().inputValue();
  // Two saves, on purpose: in one shared save, the region edit would hide a delete that never saves.
  await expect.poll(async () => (await persistedTargets(page)).find((n) => JSON.stringify(n.body).includes('Scope conversion probe'))?.target?.selector,
    { intervals: [100], timeout: 15_000 }).toBeTruthy();
  const notes = page.getByRole('list', { name: 'Notes on this item' });
  await page.getByLabel('This item and its notes').getByRole('button', { name: 'Delete probe' }).click();
  await page.getByRole('button', { name: 'Delete note' }).click();
  await expect(notes).not.toContainText('Delete probe');
  await expect.poll(async () => JSON.stringify(await persistedTargets(page)), { intervals: [100], timeout: 15_000 }).not.toContain('Delete probe');

  await page.reload();
  await expect(notes).toContainText('Retained probe', { timeout: 10000 });
  await expect(notes).not.toContainText('Delete probe');
  await page.getByLabel('This item and its notes').getByRole('button', { name: convertedComment }).click();
  await expect(page.locator('.note-editor-region')).toContainText('A part of the image');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Use the whole image' }).click();
  await expect(page.locator('.note-editor-region')).toContainText('The whole image');
});

test('STU-ANN-008 two notes on one place are both reached from the list', async ({ page }) => {
  await openLocalArticle(page);
  const firstPlate = await page.locator('.canvas-plate').first().boundingBox();
  if (!firstPlate) throw new Error('stacked-note canvas has no layout box');
  const drawPoints = [
    [firstPlate.x + firstPlate.width * 0.45, firstPlate.y + firstPlate.height * 0.16],
    [firstPlate.x + firstPlate.width * 0.55, firstPlate.y + firstPlate.height * 0.30],
  ] as const;
  const draw = async (comment: string) => {
    await page.getByRole('button', { name: 'Box', exact: true }).click();
    await drawBox(page, ...drawPoints);
    const editor = page.locator('.note-editor-region');
    await expect(editor).toBeVisible({ timeout: 8000 });
    await editor.getByRole('textbox').first().fill(comment);
    await editor.getByRole('button', { name: 'Done' }).click();
  };
  await draw('Stack first');
  await expectNoteSaved(page, 'Stack first');
  await page.evaluate(async (coreUrl) => {
    const slug = location.hash.split('/')[1] ?? '';
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitAnnotationsDir(slug);
    if (!dir) throw new Error('stack fixture annotation directory unavailable');
    const session = await core.AnnotationSession.load(dir, 'fixture');
    const first = session.notes()[0];
    if (!first) throw new Error('stack fixture first region unavailable');
    session.createNote({ target: first.target, body: { type: 'TextualBody', value: 'Stack second' } });
    await session.save(dir);
  }, CORE_URL);
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Stack second');
  await page.getByLabel('This item and its notes').getByRole('button', { name: /Stack first/ }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Stack first');
  await page.getByRole('list', { name: 'Notes on this item' }).getByRole('button', { name: /Stack second/ }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Stack second');
});

/** On the narrative page, start a section from the note with this text. */
async function fromNote(page: Page, note: string) {
  await toNarrative(page);
  const first = page.getByRole('button', { name: 'Start from a note…' });
  if (await first.count()) await first.click();
  else {
    await page.getByRole('button', { name: 'Add a section', exact: true }).click();
    await page.getByRole('menuitem', { name: 'From a note…' }).click();
  }
  await page.getByRole('dialog', { name: 'Start a section from a note' }).getByRole('option', { name: note }).click();
}

test('STU-NAR-002/004/005 a section made from a note starts with its text, and the cursor is in its title', async ({ page }) => {
  await openLocalArticle(page);
  await createWholeNote(page, 'Narrative seed');
  await fromNote(page, 'Narrative seed');
  await expect(passageOf(page, 1)).toHaveText('Narrative seed');
  await expect(titleOf(page, 1)).toBeFocused();
  await expect(stage(page)).toContainText('Whole image');
});

test('STU-NAR-004 a section made from a note keeps all of its text, with its paragraphs and links', async ({ page }) => {
  await openLocalArticle(page);
  const comment = 'The scribe left this margin **empty on purpose**, so that a later reader could add what the page does not say.\n\nCompare [the second leaf](https://example.org/leaf-2).';
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await editor.getByRole('textbox').first().fill(comment);
  await editor.getByRole('button', { name: 'Done' }).click();
  await fromNote(page, 'The scribe left this margin');
  await expect(passageOf(page, 1).getByText('the second leaf')).toBeVisible();
  const stored = () => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta()).exhibits.find((e: any) => e.slug === 'voynich-2').sections?.[0]));
  await expect.poll(async () => (await stored())?.prose).toBe(comment);
  await passageOf(page, 1).click(); // to go in and out changes nothing
  await titleOf(page, 1).fill('The margin');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await stored())?.title).toBe('The margin');
  expect((await stored()).prose).toBe(comment);
});

test('STU-NAR-004 a section made from a note with no comment starts empty, with its place as the view', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click(); // an empty note stays only when it is a drawn region
  const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.4], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.5]);
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await fromNote(page, '(untitled note)');
  await expect(passageOf(page, 1)).toHaveText('');
  await expect(stage(page)).toContainText('Part of the image');
});

test('STU-VIEW-004 reading filter changes visible notes', async ({ page }) => {
  await openLocalArticle(page);
  await createWholeNote(page, 'Reading filter probe');
  await expect(page.getByLabel('Readings')).toBeVisible();
  await page.getByRole('button', { name: /New reading/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Filtered');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  const reading = page.getByRole('group', { name: 'Readings' }).locator('label').filter({ hasText: 'Filtered' });
  await expect(reading).toBeVisible();
  await page.getByRole('combobox', { name: 'New notes go to' }).selectOption('Filtered');
  await page.getByRole('button', { name: /Whole image/ }).click();
  const filteredEditor = page.locator('.note-editor-region');
  await expect(filteredEditor).toBeVisible();
  await filteredEditor.getByRole('textbox').first().fill('Filtered note');
  await filteredEditor.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Filtered note');
  await reading.getByLabel('Show the notes of Filtered').uncheck();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).not.toContainText('Filtered note');
  await reading.getByLabel('Show the notes of Filtered').check();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Filtered note');
});

test('a section made from an outline shows that part, in Studio and to visitors', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
  const at = (x: number, y: number) => [plate.x + plate.width * x, plate.y + plate.height * y] as const;
  for (const corner of [at(0.45, 0.4), at(0.55, 0.4), at(0.55, 0.5), at(0.45, 0.4)]) await page.mouse.click(...corner);
  await page.locator('.note-editor-region').getByRole('textbox').first().fill('Outlined');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await fromNote(page, 'Outlined');
  await expect(stage(page)).toContainText('Part of the image, in the frame');
  await expect(stage(page).locator('.view-frame > div')).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('archie-viewer').getByText(/^Zoom ([2-9]|\d\d)/).first()).toBeVisible({ timeout: 40_000 });
});
