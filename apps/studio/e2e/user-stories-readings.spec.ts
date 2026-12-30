import { test, expect, type Page } from '@playwright/test';
import { openLocalArticle } from './local-article.js';

test('STU-ANN-005A/B and STU-ANN-012A-F reading management', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region'); await expect(editor).toBeVisible();
  await editor.getByRole('combobox', { name: 'Reading' }).selectOption('');
  await editor.getByRole('combobox', { name: 'Emphasis' }).selectOption('strong');
  await page.getByRole('button', { name: /NEW READING/i }).click();
  const modal = page.getByRole('dialog'); await expect(modal).toBeVisible();
  const add = modal.getByRole('button', { name: /Add/i });
  const newName = modal.getByRole('textbox', { name: 'New reading' }); await expect(add).toBeDisabled(); await newName.fill('Conservation'); await expect(add).toBeEnabled(); await add.click();
  const readingName = modal.getByRole('textbox', { name: 'Name', exact: true }); await expect(readingName).toHaveValue('Conservation');
  await readingName.fill('Preservation'); await readingName.press('Tab');
  await modal.getByRole('textbox', { name: 'Description' }).fill('A careful description.');
  await modal.getByRole('textbox', { name: 'Wall text' }).fill('Visitors read this wall text.');
  await modal.getByRole('button', { name: 'Brown' }).click();
  const chosenColour = await modal.locator('section.reading').locator('button.swatch.on').getAttribute('style');
  await modal.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Manage readings|NEW READING/i }).click();
  const reopened = page.getByRole('dialog');
  await expect(reopened.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Preservation');
  await expect(reopened.getByRole('textbox', { name: 'Description' })).toHaveValue('A careful description.');
  await expect(reopened.getByRole('textbox', { name: 'Wall text' })).toHaveValue('Visitors read this wall text.');
  await expect(reopened.locator('section.reading button.swatch.on')).toHaveAttribute('style', chosenColour);
  const reopenedName = reopened.getByRole('textbox', { name: 'Name', exact: true });
  await reopenedName.fill('   '); await reopenedName.press('Tab');
  await expect(reopenedName).toHaveValue('Preservation');
  const description = reopened.getByRole('textbox', { name: 'Description' });
  const wallText = reopened.getByRole('textbox', { name: 'Wall text' });
  await description.fill('   '); await description.press('Tab');
  await wallText.fill('   '); await wallText.press('Tab');
  await expect(description).toHaveValue('');
  await expect(wallText).toHaveValue('');
  const emptyNew = reopened.getByRole('textbox', { name: 'New reading' });
  await emptyNew.fill('   ');
  await expect(reopened.getByRole('button', { name: /Add/i })).toBeDisabled();
  await reopened.getByRole('button', { name: 'Done' }).click();
  const note = page.locator('.note-editor-region'); await expect(note).toBeVisible();
  const readingSelect = note.getByRole('combobox', { name: 'Reading' });
  const named = readingSelect.locator('option').filter({ hasText: 'Preservation' }); await readingSelect.selectOption(await named.getAttribute('value'));
  await expect(readingSelect).toHaveValue(await named.getAttribute('value'));
  await expect(note.getByRole('combobox', { name: 'Emphasis' })).toHaveValue('strong');
  const beforeRemove = await page.getByRole('list', { name: 'Notes on this item' }).innerText();
  await page.getByRole('button', { name: /Manage readings|NEW READING/i }).click();
  const manage = page.getByRole('dialog'); await manage.getByRole('button', { name: 'Remove reading Preservation' }).click(); await manage.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText(beforeRemove.split('\n')[0] ?? '');
  await expect(note.getByRole('combobox', { name: 'Reading' })).toHaveValue('');
});

const row = (page: Page, name: string) => page.getByRole('group', { name: 'Readings' }).locator('label').filter({ hasText: name });
const count = (page: Page, name: string) => row(page, name).locator('.count');
const goesTo = (page: Page) => page.getByRole('combobox', { name: 'New notes go to' });
const noteList = (page: Page) => page.getByRole('list', { name: 'Notes on this item' });

/** An image with a reading "Sceptic" that holds two notes, and one general note. */
async function imageWithSceptic(page: Page): Promise<void> {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Sceptic');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.locator('input[type=file][accept*="csv"]').first().setInputFiles({
    name: 'notes.csv', mimeType: 'text/csv',
    buffer: Buffer.from('object,comment,x,y,w,h,reading\n,Doubtful one,10,10,60,60,Sceptic\n,Doubtful two,100,10,60,60,Sceptic\n,Plain,200,10,60,60,\n'),
  });
  await expect(count(page, 'Sceptic')).toHaveText('2');
  await expect(count(page, 'General notes')).toHaveText('1');
}

test('removing a reading moves its notes to General notes, and Undo puts them back', async ({ page }) => {
  await imageWithSceptic(page);
  await page.getByRole('button', { name: /Manage readings/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('button', { name: 'Remove reading Sceptic' }).click();
  await expect(dialog).toContainText('Removed “Sceptic”. Its 2 notes are now general notes.');
  await expect(dialog.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(noteList(page).locator('.note-opt')).toHaveCount(3); // the last reading is gone, and with it the choice between them
  await expect(noteList(page)).not.toContainText(/sceptic/i);

  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('region', { name: 'Sceptic' }).getByRole('textbox', { name: 'Name' })).toBeFocused();
  await expect(count(page, 'Sceptic')).toHaveText('2');
  await expect(count(page, 'General notes')).toHaveText('1');
  const chosen = page.locator('select[aria-label="New notes go to"]'); // the dialog is over it
  await expect(chosen.locator('option:checked')).toHaveText('Sceptic');
  await expect(chosen).not.toHaveValue(/sceptic/i); // the id is in the file names of a website, so no name is in it

  // The notes stay general notes after a reload: they were saved as such, not only shown as such.
  await dialog.getByRole('button', { name: 'Remove reading Sceptic' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(noteList(page)).toContainText('Doubtful one');
  await page.getByRole('link', { name: /^Items/ }).click(); // leaving the editor waits for the save
  await page.locator('[data-plate-id]').first().click();
  await page.reload();
  await expect(noteList(page).locator('.note-opt')).toHaveCount(3);
  await expect(noteList(page)).not.toContainText(/sceptic/i);
});

test('after Add the field for the next reading is in view, and each colour has a name', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' }), next = dialog.getByRole('textbox', { name: 'New reading' });
  for (const [name, by] of [['One', 'the key'], ['Two', 'the button'], ['Three', 'the key']] as const) {
    await next.focus();
    await page.keyboard.type(name);
    if (by === 'the key') await page.keyboard.press('Enter');
    else { await dialog.getByRole('button', { name: 'Add' }).focus(); await page.keyboard.press('Enter'); }
    await expect(dialog.getByRole('region', { name, exact: true })).toHaveCount(1);
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
    const own = () => next.evaluate((n) => { const r = n.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.bottom - 3) === n; });
    expect(await own(), 'nothing lies over it').toBe(true);
  }
  const colours = dialog.getByRole('group', { name: 'Colour for One' }).getByRole('button');
  await expect(colours).toHaveCount(6);
  for (const [i, name] of ['Blue', 'Orange', 'Pink', 'Violet', 'Teal', 'Brown'].entries()) await expect(colours.nth(i)).toHaveAccessibleName(name);
});

test('the colour of a new reading differs from general notes and from each other reading', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  for (const name of ['One', 'Two', 'Three']) {
    await dialog.getByRole('textbox', { name: 'New reading' }).fill(name);
    await dialog.getByRole('button', { name: 'Add' }).click();
  }
  await dialog.getByRole('button', { name: 'Done' }).click();
  const marks = page.getByRole('group', { name: 'Readings' }).locator('.note-mark path');
  await expect(marks).toHaveCount(4);
  const colours = await marks.evaluateAll((all) => all.map((m) => m.getAttribute('stroke')));
  expect(new Set(colours).size).toBe(4);
  expect(colours[0]).toBe('#3A8C5D'); // the marks of general notes on the image
  expect(new Set(await marks.evaluateAll((all) => all.map((m) => m.getAttribute('d')))).size).toBe(4); // the shapes differ too
});

test('the tools choose where new notes go, and a hidden choice says so', async ({ page }) => {
  await imageWithSceptic(page);
  await goesTo(page).selectOption('General notes');
  await page.getByRole('button', { name: /Whole image/ }).click();
  await expect(page.locator('.note-editor-region').getByRole('combobox', { name: 'Reading' })).toHaveValue('');
  await goesTo(page).selectOption('Sceptic');
  await page.getByRole('button', { name: /Whole image/ }).click();
  await expect(page.locator('.note-editor-region').getByRole('combobox', { name: 'Reading' }).locator('option:checked')).toHaveText('Sceptic');
  await row(page, 'Sceptic').getByRole('checkbox').uncheck();
  await expect(page.getByText('New notes go to Sceptic, which is hidden.')).toBeVisible();
});

test('a new reading takes the notes of this item only, and one press gives them back to General notes', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Colleague');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  const tools = page.locator('.mark-tools'), back = tools.getByRole('button', { name: 'New notes go to General notes again' });
  await expect(tools.getByText('New notes go to', { exact: true })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pen.png` });
  await tools.getByRole('button', { name: 'Box' }).click();
  await expect(tools).toContainText('Esc to stop');
  await expect(goesTo(page).locator('option:checked')).toHaveText('Colleague'); // each of them goes there
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pen-draw.png` });
  await tools.getByRole('button', { name: 'Box' }).click();
  await back.click();
  await expect(goesTo(page).locator('option:checked')).toHaveText('General notes');
  await expect(goesTo(page)).toBeFocused();
  await expect(back).toHaveCount(0);

  // The map of the archive: a choice made for the letter does not take its notes.
  await goesTo(page).selectOption('Colleague');
  await page.getByRole('navigation', { name: 'All items' }).getByRole('button', { name: /item 2 of 5/ }).click();
  await expect(goesTo(page).locator('option:checked')).toHaveText('General notes');
  await page.getByRole('button', { name: /Whole image/ }).click();
  await expect(page.locator('.note-editor-region').getByRole('combobox', { name: 'Reading' })).toHaveValue('');
});

test('on a phone the panel says which reading new notes go to', async ({ page }) => {
  await imageWithSceptic(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('New notes go to Sceptic.')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pen-phone.png` });
  await page.getByRole('button', { name: 'Back to General notes' }).click();
  await expect(goesTo(page).locator('option:checked')).toHaveText('General notes');
  await expect(page.getByText('New notes go to Sceptic.')).toHaveCount(0);
});

test('the Readings dialog explains a reading once, then starts with the author’s readings', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await expect(dialog.getByText('A reading is one interpretation')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Botanist');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Manage readings/i }).click();
  await expect(dialog.getByRole('textbox', { name: 'Name', exact: true })).toBeInViewport();
  await expect(dialog.getByText('A reading is one interpretation')).toBeHidden();
});

test('a reading can be named "Base", the key that general notes use', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /New reading/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Base');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(goesTo(page).locator('option:checked')).toHaveText('Base');
  await row(page, 'Base').getByRole('checkbox').uncheck();
  await expect(row(page, 'General notes').getByRole('checkbox')).toBeChecked();
});

test('a reading that is added from inside a note goes on the note, with no error in the page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const choice = page.locator('.note-editor-region').getByRole('combobox', { name: 'Reading' });
  await choice.selectOption({ label: 'New reading…' });
  const dialog = page.getByRole('dialog', { name: 'Readings' });
  await dialog.getByRole('textbox', { name: 'New reading' }).fill('Ink');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(choice.locator('option:checked')).toHaveText('Ink');
  await page.waitForTimeout(300); // the error comes after the window went
  expect(errors).toEqual([]);
});
