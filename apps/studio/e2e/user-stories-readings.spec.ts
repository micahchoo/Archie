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
  await modal.getByTitle('Use this colour').last().click();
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
  const beforeRemove = await page.getByRole('list', { name: 'Notes on this object' }).innerText();
  await page.getByRole('button', { name: /Manage readings|NEW READING/i }).click();
  const manage = page.getByRole('dialog'); await manage.getByRole('button', { name: 'Remove reading Preservation' }).click(); await manage.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText(beforeRemove.split('\n')[0] ?? '');
  await expect(note.getByRole('combobox', { name: 'Reading' })).toHaveValue('');
});

const row = (page: Page, name: string) => page.getByRole('group', { name: new RegExp(`^${name} — reading`) });
const count = (page: Page, name: string) => row(page, name).locator('.reading-count');
const noteList = (page: Page) => page.getByRole('list', { name: 'Notes on this object' });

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
  await expect(count(page, 'General notes')).toHaveText('3');
  await expect(noteList(page)).not.toContainText(/sceptic/i);

  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('region', { name: 'Sceptic' }).getByRole('textbox', { name: 'Name' })).toBeFocused();
  await expect(count(page, 'Sceptic')).toHaveText('2');
  await expect(count(page, 'General notes')).toHaveText('1');
  await expect(page.locator('#new-notes-sceptic')).toBeChecked();

  // The notes stay general notes after a reload: they were saved as such, not only shown as such.
  await dialog.getByRole('button', { name: 'Remove reading Sceptic' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await row(page, 'General notes').getByRole('checkbox').uncheck();
  await expect(noteList(page)).not.toContainText('Doubtful one');
  await row(page, 'General notes').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Overview', exact: true }).click(); // leaving the editor waits for the save
  await page.locator('[data-plate-id]').first().click();
  await page.reload();
  await expect(count(page, 'General notes')).toHaveText('3');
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
  await expect(page.locator('.reading-dot')).toHaveCount(4);
  const colours = await page.locator('.reading-dot').evaluateAll((dots) => dots.map((d) => getComputedStyle(d).backgroundColor));
  expect(new Set(colours).size).toBe(4);
  expect(colours.slice(1)).not.toContain('rgb(58, 140, 93)'); // the marks of general notes on the image
});

test('a name chooses where new notes go, and a hidden choice says so', async ({ page }) => {
  await imageWithSceptic(page);
  await row(page, 'General notes').getByText('General notes').click();
  await expect(page.getByRole('radio', { name: 'New notes go to General notes' })).toBeChecked();
  await row(page, 'Sceptic').getByText('Sceptic').click();
  await expect(page.getByRole('radio', { name: 'New notes go to Sceptic' })).toBeChecked();
  await row(page, 'Sceptic').getByRole('checkbox').uncheck();
  await expect(page.getByText('New notes go to Sceptic, which is hidden.')).toBeVisible();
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
  await expect(page.getByRole('radio', { name: 'New notes go to Base' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'New notes go to General notes' })).not.toBeChecked();
  await row(page, 'Base').getByRole('checkbox').uncheck();
  await expect(row(page, 'General notes').getByRole('checkbox')).toBeChecked();
});
