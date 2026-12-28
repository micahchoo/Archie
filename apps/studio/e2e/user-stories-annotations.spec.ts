import { test, expect, type Page } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { expectNoteSaved, persistedTargets } from './persisted-targets.js';
import { openLocalArticle } from './local-article.js';

// Boundary probe for STU-ANN-001. It imports the local PNG fixture, then performs the real Box gesture
// on the rendered canvas rather than substituting Whole image.
test('STU-ANN-001 box note: draw, edit, reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'Annotation tester'));
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const plate = page.locator('.canvas-plate').first();
  await expect(plate).toBeVisible();
  const box = await plate.boundingBox();
  if (!box) throw new Error('STU-ANN-001 canvas plate has no layout box');
  // The local article is a narrow tall image centered inside the wider canvas plate. Draw inside its
  // visible pixels (roughly the middle 20% of the plate), not the blank margin around the image.
  // A drag, because that is what the banner asks for ("Draw the box on the image") and what a hand does.
  await drawBox(page, [box.x + box.width * .45, box.y + box.height * .16], [box.x + box.width * .55, box.y + box.height * .30]);
  await expect(page.locator('.note-editor-region')).toBeVisible({ timeout: 10000 });
  const comment = page.locator('.note-editor-region').getByRole('textbox').first();
  await comment.fill('Box persistence probe'); await comment.blur();
  await expectNoteSaved(page, 'Box persistence probe');
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'All items' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Box persistence probe');
});

test('STU-ANN-002 polygon note: vertices and finish gesture', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Outline', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const box = await page.locator('.canvas-plate').first().boundingBox(); if (!box) throw new Error('no canvas geometry');
  const pts = [[.45,.16],[.55,.16],[.55,.30],[.45,.30]];
  for (const [x,y] of pts) await page.mouse.click(box.x + box.width*x, box.y + box.height*y);
  await page.mouse.dblclick(box.x + box.width*.45, box.y + box.height*.16);
  await expect(page.locator('.note-editor-region')).toBeVisible({ timeout: 8000 });
  await page.locator('.note-editor-region').getByRole('textbox').first().fill('Polygon persistence probe');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Polygon persistence probe');
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Polygon persistence probe');
  // Targets only: the note's comment also says "Polygon", so matching the body would always pass.
  const storedTargets = (await persistedTargets(page)).map((n) => n.target);
  expect(JSON.stringify(storedTargets)).toMatch(/SvgSelector|polygon/i);
  await page.getByLabel('This item and its notes').getByRole('button', { name: 'Polygon persistence probe' }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Polygon persistence probe');
});

for (const [how, finish] of [
  ['Enter', (page: Page) => page.keyboard.press('Enter')],
  ['a press on the first corner', (page: Page, first: readonly [number, number]) => page.mouse.click(...first)],
  ['a double click', (page: Page, _: readonly [number, number], last: readonly [number, number]) => page.mouse.dblclick(...last)],
] as const) test(`an outline is finished with ${how}, and the row of tools says how`, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'Annotation tester'));
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(page.locator('.mark-tools')).toContainText('Press each corner. To finish, press the first one or Enter.');
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.keyboard.press('Enter').catch(() => {}); // nothing is drawn: the button lets the tool go
  await expect(page.locator('.mark-tools')).not.toContainText('Press each corner');
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await page.mouse.click(...at(.45, .2));
  await page.mouse.click(...at(.55, .2));
  if (how === 'Enter') { await page.keyboard.press('Enter'); await expect(page.locator('.note-editor-region')).toHaveCount(0); } // two corners are no outline
  if (how !== 'a double click') await page.mouse.click(...at(.55, .4));
  if (how === 'Enter') await page.mouse.move(...at(.7, .7)); // the pointer rests anywhere
  await finish(page, at(.45, .2), at(.55, .4));
  await expect(page.locator('.note-editor-region')).toBeVisible();
  await page.locator('.note-editor-region').getByRole('textbox').first().fill('Three corners');
  await page.locator('.note-editor-region').getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Three corners');
  const target = JSON.stringify((await persistedTargets(page)).map((n) => n.target));
  expect(target.match(/points=\\*"([^"\\]*)/)?.[1]?.trim().split(/\s+/)).toHaveLength(3);
});

test('with a finger an outline is drawn from corner to corner, and the row of tools says so', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL: baseURL!, viewport: { width: 820, height: 1180 }, hasTouch: true });
  const page = await context.newPage();
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Outline', exact: true }).tap();
  await expect(page.locator('.mark-tools')).toContainText('Drag from corner to corner. To finish, end on the first one.');
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const send = (type: string, at?: readonly [number, number]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: at ? [{ x: box.x + box.width * at[0], y: box.y + box.height * at[1] }] : [] });
  const corners = [[.4, .3], [.6, .3], [.6, .5], [.4, .3]] as const;
  for (let i = 1; i < corners.length; i++) {
    const from = corners[i - 1]!, to = corners[i]!;
    await send('touchStart', from);
    for (let n = 1; n <= 5; n++) await send('touchMove', [from[0] + (to[0] - from[0]) * n / 5, from[1] + (to[1] - from[1]) * n / 5]);
    await send('touchEnd');
    await page.waitForTimeout(400); // a browser takes a touch right after a drag as part of it
  }
  await expect(page.locator('.note-editor-region')).toBeVisible();
  await context.close();
});

test('STU-ANN-003/004 whole-image note: edit comment/tags and reload', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region'); await expect(editor).toBeVisible({ timeout: 8000 });
  await editor.getByRole('textbox').first().fill('Whole image persistence probe');
  await editor.getByLabel('Tags (comma-separated)').fill('local,article');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, '"local"'); // the tag, which is saved last
  await page.reload();
  await expect(page.locator('.note-editor-region')).toHaveCount(0);
  await page.getByRole('list', { name: 'Notes on this item' }).getByText('Whole image persistence probe').click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Whole image persistence probe');
  await expect(page.locator('.note-editor-region').getByLabel('Tags (comma-separated)')).toHaveValue('local, article');
});

test('a cancelled redraw lets go of the note, and a redraw that changes shape does not', async ({ page }) => {
  await openLocalArticle(page);
  const strip = page.locator('.mark-tools').getByRole('status'), editor = page.locator('.note-editor-region');
  const box = page.getByRole('button', { name: 'Box', exact: true });
  const rows = page.getByRole('list', { name: 'Notes on this item' }).locator('.note-opt');
  const at = async (x: number, y: number): Promise<[number, number]> => {
    const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
    return [plate.x + plate.width * x, plate.y + plate.height * y];
  };
  const draw = async (y: number) => drawBox(page, await at(.45, y), await at(.55, y + .08));
  const placeOf = async (comment: string) => (await persistedTargets(page)).find((n) => JSON.stringify(n.body).includes(comment))?.target;
  const write = async (comment: string) => {
    await editor.getByRole('textbox').first().fill(comment);
    await editor.getByRole('button', { name: 'Done' }).click();
    await expectNoteSaved(page, comment);
  };

  await box.click();
  await expect(strip).toContainText('new note');
  await draw(.16);
  await write('Finished work');
  const finished = await placeOf('Finished work');

  const cancels = [
    ['Esc', () => page.keyboard.press('Escape')],
    ['Cancel', () => page.getByRole('button', { name: /^Cancel/ }).click()],
    ['the armed tool', () => box.click()],
  ] as const;
  for (const [i, [name, cancel]] of cancels.entries()) await test.step(`cancelled with ${name}`, async () => {
    await rows.filter({ hasText: 'Finished work' }).click();
    await editor.getByRole('button', { name: 'Draw it again' }).click();
    await expect(strip).toContainText('“Finished work”');
    await cancel();
    await expect(strip).toHaveCount(0);
    await box.click();
    await draw(.3 + i * .12);
    await expect(rows).toHaveCount(i + 2);
    await write(`Drawn after ${name}`);
    expect(await placeOf('Finished work')).toEqual(finished);
  });

  // From box to outline is still the same redraw.
  await rows.filter({ hasText: 'Finished work' }).click();
  await editor.getByRole('button', { name: 'Draw it again' }).click();
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(strip).toContainText('“Finished work”');
  for (const [x, y] of [[.45, .7], [.55, .7], [.55, .8]] as const) await page.mouse.click(...await at(x, y));
  await page.mouse.dblclick(...await at(.45, .7));
  await expect(strip).toHaveCount(0);
  await expect(rows).toHaveCount(cancels.length + 1);
  await expect.poll(async () => JSON.stringify(await placeOf('Finished work')), { intervals: [100] }).toMatch(/SvgSelector/);
});

test('a draw makes a new note when the note to redraw is deleted first', async ({ page }) => {
  await openLocalArticle(page);
  const plate = (await page.locator('.canvas-plate').first().boundingBox())!;
  const draw = (y: number) => drawBox(page, [plate.x + plate.width * .45, plate.y + plate.height * y], [plate.x + plate.width * .55, plate.y + plate.height * (y + .1)]);
  const rows = page.getByRole('list', { name: 'Notes on this item' }).locator('.note-opt');
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await draw(.2);
  await page.getByRole('button', { name: 'Draw it again' }).click();
  await expect(page.locator('.mark-tools')).toContainText('“Untitled note”');
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.mark-tools')).toContainText('for your new note');
  await draw(.5);
  await expect(rows).toHaveCount(1);
});

test('the lines under a note say where its links go, and take a link out', async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  const text = editor.getByRole('textbox').first();
  await text.fill('Compare this leaf with [the lost one](archie:lost/)');
  const lines = editor.getByRole('list', { name: 'Links in this note' }).getByRole('listitem');
  await expect(lines).toContainText(['“the lost one” goes nowhere']); // while it is typed
  await text.press('End');
  await text.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Cite a note or exhibit' }).getByRole('combobox');
  await expect(search).toBeFocused();
  await search.fill('cosmological');
  await search.press('Enter');
  await expect(text).toHaveValue(/lost\/\) \[cosmological\]\(archie:[^)]+\) $/);
  await expect(lines).toContainText([/lost one/, /Goes to cosmological \(Image, this exhibit\)/]);
  await lines.last().getByRole('button', { name: 'Remove the link “cosmological”' }).click();
  await expect(text).toHaveValue('Compare this leaf with [the lost one](archie:lost/) ');
  await expect(text).toBeFocused();
  await lines.first().getByRole('button', { name: /^Remove the link/ }).click();
  await expect(text).toHaveValue('Compare this leaf with the lost one ');
  await expect(lines).toHaveCount(0);
  await expectNoteSaved(page, 'Compare this leaf with the lost one');
});

test('the first letters go into the note when a person types right after the drawing', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'Annotation tester'));
  await openLocalArticle(page);
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  const box = (await page.locator('.canvas-plate').first().boundingBox())!;
  await drawBox(page, [box.x + box.width * .45, box.y + box.height * .16], [box.x + box.width * .55, box.y + box.height * .30]);
  await page.keyboard.type('in the leaf bin?');
  const text = page.locator('.note-editor-region').getByRole('textbox').first();
  await expect(text).toHaveValue('in the leaf bin?');
  await text.press('Escape');
  await expectNoteSaved(page, 'in the leaf bin?');
});
