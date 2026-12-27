import { test, expect } from '@playwright/test';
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
  await expect(page.getByRole('navigation', { name: 'Exhibit objects' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Box persistence probe');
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
  await expect(page.getByRole('list', { name: 'Notes on this object' })).toContainText('Polygon persistence probe');
  // Targets only: the note's comment also says "Polygon", so matching the body would always pass.
  const storedTargets = (await persistedTargets(page)).map((n) => n.target);
  expect(JSON.stringify(storedTargets)).toMatch(/SvgSelector|polygon/i);
  await page.getByLabel('Notes inspector').getByRole('button', { name: 'Polygon persistence probe' }).click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Polygon persistence probe');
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
  await page.getByRole('list', { name: 'Notes on this object' }).getByText('Whole image persistence probe').click();
  await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Whole image persistence probe');
  await expect(page.locator('.note-editor-region').getByLabel('Tags (comma-separated)')).toHaveValue('local, article');
});
