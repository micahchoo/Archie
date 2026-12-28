import { test, expect } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { CORE_URL, expectNoteSaved, persistedTargets } from './persisted-targets.js';
import { openLocalArticle } from './local-article.js';

async function createWholeNote(page: import('@playwright/test').Page, comment: string) {
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible({ timeout: 8000 });
  await editor.getByRole('textbox').first().fill(comment);
  await editor.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText(comment);
}

test('STU-ANN-006/007 a note changed to a region and a deleted note both survive a reload', async ({ page }) => {
  await openLocalArticle(page);
  await createWholeNote(page, 'Retained probe');
  await createWholeNote(page, 'Delete probe');
  await createWholeNote(page, 'Scope conversion probe');
  await page.getByRole('button', { name: 'Scope conversion probe' }).click();
  await expect(page.getByRole('button', { name: 'Draw a region' })).toBeVisible();
  await page.getByRole('button', { name: 'Draw a region' }).click();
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
  await expect(converted).toContainText('A region of this object');
  const convertedComment = await converted.getByRole('textbox').first().inputValue();
  // Two saves, on purpose: in one shared save, the region edit would hide a delete that never saves.
  await expect.poll(async () => (await persistedTargets(page)).find((n) => JSON.stringify(n.body).includes('Scope conversion probe'))?.target?.selector,
    { intervals: [100], timeout: 15_000 }).toBeTruthy();
  const notes = page.getByRole('list', { name: 'Notes on this object' });
  await page.getByLabel('Notes inspector').getByRole('button', { name: 'Delete probe' }).click();
  await page.getByRole('button', { name: 'Delete note' }).click();
  await expect(notes).not.toContainText('Delete probe');
  await expect.poll(async () => JSON.stringify(await persistedTargets(page)), { intervals: [100], timeout: 15_000 }).not.toContain('Delete probe');

  await page.reload();
  await expect(notes).toContainText('Retained probe', { timeout: 10000 });
  await expect(notes).not.toContainText('Delete probe');
  await page.getByLabel('Notes inspector').getByRole('button', { name: convertedComment }).click();
  await expect(page.locator('.note-editor-region')).toContainText('A region of this object');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Make whole-object' }).click();
  await expect(page.locator('.note-editor-region')).toContainText('The whole object (no region)');
});

test('STU-ANN-008 stacked note navigation', async ({ page }) => {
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
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Stack second');
  await page.getByLabel('Notes inspector').getByRole('button', { name: /Stack first/ }).click();
  await expect(page.getByRole('group', { name: 'Stacked notes at this spot' })).toBeVisible();
  await page.getByRole('button', { name: 'Next note here' }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Stack second');
  await page.getByRole('button', { name: 'Previous note here' }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Stack first');
});

test('STU-NAR-002/004/005 a section made from a note takes a view, and its button goes to it', async ({ page }) => {
  await openLocalArticle(page);
  await createWholeNote(page, 'Narrative seed');
  await page.getByRole('button', { name: /Narrative Not started/ }).click();
  await page.getByRole('combobox', { name: 'Add a section from an existing note' }).selectOption({ label: 'Narrative seed' });
  await expect(page.getByRole('textbox', { name: 'Section prose' })).toHaveValue('Narrative seed');
  await page.getByRole('button', { name: 'Set area' }).click();
  await expect(page.getByText('Set the area on the image')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Set area' })).toBeVisible();
  await page.getByRole('button', { name: 'Set area' }).click();
  const plate = await page.locator('.canvas-plate').first().boundingBox();
  if (!plate) throw new Error('framing canvas has no layout box');
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.16], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.30]);
  await expect(page.getByRole('button', { name: 'Change view' })).toBeVisible({ timeout: 8000 });
  const goTo = page.getByRole('button', { name: /Center the canvas on this section|Go to article/ }).first();
  await goTo.click();
  await expect(goTo).toHaveAttribute('aria-current', 'true');
});

test('STU-NAR-004 a section made from a note keeps all of its text, with its paragraphs and links', async ({ page }) => {
  await openLocalArticle(page);
  const comment = 'The scribe left this margin **empty on purpose**, so that a later reader could add what the page does not say.\n\nCompare [the second leaf](https://example.org/leaf-2).';
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await editor.getByRole('textbox').first().fill(comment);
  await editor.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Narrative Not started/ }).click();
  // The list of notes stays a short, plain preview.
  await page.getByRole('combobox', { name: 'Add a section from an existing note' }).selectOption({ label: 'The scribe left this margin empty on pur…' });
  await expect(page.getByRole('textbox', { name: 'Section prose' })).toHaveValue(comment);
});

test('STU-NAR-004 a section made from a note with no comment starts empty', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click(); // an empty note stays only when it is a drawn region
  const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [plate.x + plate.width * 0.45, plate.y + plate.height * 0.4], [plate.x + plate.width * 0.55, plate.y + plate.height * 0.5]);
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Narrative Not started/ }).click();
  await page.getByRole('combobox', { name: 'Add a section from an existing note' }).selectOption({ label: 'No text yet' });
  await expect(page.getByRole('textbox', { name: 'Section prose' })).toHaveValue('');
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
  const reading = page.getByRole('group', { name: /Filtered — reading/ });
  await expect(reading).toBeVisible();
  await reading.getByRole('radio', { name: 'New notes go to Filtered' }).check();
  await page.getByRole('button', { name: /Whole image/ }).click();
  const filteredEditor = page.locator('.note-editor-region');
  await expect(filteredEditor).toBeVisible();
  await filteredEditor.getByRole('textbox').first().fill('Filtered note');
  await filteredEditor.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Filtered note');
  await reading.getByLabel('Show Filtered notes').uncheck();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).not.toContainText('Filtered note');
  await reading.getByLabel('Show Filtered notes').check();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Filtered note');
});
