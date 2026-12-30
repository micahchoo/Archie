import { test, expect, type Locator, type Page } from '@playwright/test';
import { openLocalArticle } from './local-article.js';
import { CORE_URL, expectNoteSaved } from './persisted-targets.js';
import { readStored } from './stored-text.js';
import { aLook } from './a-look.js';

const versionBy = (review: Locator, who: string) => review.getByRole('region', { name: new RegExp(`^${who}`) });

test('STU-ANN-011 conflict Review keeps one head and survives reload', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'alice'));
  await openLocalArticle(page);
  await page.getByRole('button', { name: /Whole image/ }).click();
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible();
  await editor.getByRole('textbox').first().fill('Conflict base');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Conflict base');
  const slug = await page.evaluate(() => location.hash.split('/')[1] ?? '');
  await page.evaluate(async ({ slug, coreUrl }) => {
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitAnnotationsDir(slug);
    if (!dir) throw new Error('annotation directory unavailable');
    const session = await core.AnnotationSession.load(dir, 'alice');
    const v1 = session.notes()[0];
    if (!v1) throw new Error(`created note head unavailable slug=${slug} hash=${location.hash} entries=${session.entries.length}`);
    session.editNote(v1.logicalId, { body: { type: 'TextualBody', value: 'mine' } });
    const remote = { ...v1, rev: core.mintRevId(0, () => 0.9), version: v1.version + 1, parent: v1.rev, modifiedAt: 'remote-time', lastEditor: 'bob', body: { type: 'TextualBody', value: 'theirs' } };
    session.importChanges([v1, remote]);
    await session.save(dir);
  }, { slug, coreUrl: CORE_URL });
  await page.reload();
  await expect(page.getByRole('button', { name: /Review/ })).toBeVisible({ timeout: 10000 });
  // A removal is refused while the conflict stands. The refusal leaves with its reason.
  const refusal = page.getByText(/Open Review to settle it first/);
  await page.locator('.danger .remove').click();
  await page.locator('.danger .remove').click();
  await expect(refusal).toBeVisible();
  await page.getByRole('button', { name: /Review/ }).click();
  const review = page.getByRole('dialog', { name: 'This note has two versions' });
  await expect(versionBy(review, 'You')).toContainText('mine');
  await expect(versionBy(review, 'You')).toContainText(String(new Date().getFullYear())); // when
  await versionBy(review, 'bob').getByText('theirs').click(); // to read is not to choose
  await expect(review).toBeVisible();
  await versionBy(review, 'You').getByRole('button', { name: 'Keep this version' }).click();
  await expect(review).toHaveCount(0);
  await expect(refusal).toHaveCount(0);

  // Undo of the choice: both versions are there to choose from again, also after a reload.
  const versions = () => readStored(() => page.evaluate(async ({ slug, coreUrl }) => {
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const session = await core.AnnotationSession.load(await store.openExhibitAnnotationsDir(slug), 'verifier');
    return session.notes().map((n: any) => [n.body].flat()[0].value).sort();
  }, { slug, coreUrl: CORE_URL }));
  await expect.poll(versions).toEqual(['mine']);
  await expect(page.getByText('Kept your version of the note.')).toBeVisible();
  await expect(page.locator('[data-undo]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Review/ })).toBeFocused(); // the two versions wait there again
  await expect.poll(versions).toEqual(['mine', 'theirs']);
  await page.reload();
  await page.getByRole('button', { name: /Review/ }).click();
  await expect(review).toContainText('theirs');
  await review.getByRole('button', { name: 'Keep both' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Notes on this item' }).locator('li')).toHaveCount(2);
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('bob');
  await page.locator('[data-undo]').click();
  await page.getByRole('button', { name: /Review/ }).click();
  await versionBy(review, 'You').getByRole('button', { name: 'Keep this version' }).click();
  await expect(review).toHaveCount(0);
  await expect.poll(versions).toEqual(['mine']);
  await page.reload();
  const notes = page.getByRole('list', { name: 'Notes on this item' });
  await expect(notes.locator('li')).toHaveCount(1);
  await expect(notes).toContainText('mine');
  await expect(notes).not.toContainText('theirs');
});

/** Two people wrote in the first section of the open exhibit, from the same start. */
async function forkSection(page: Page) {
  await page.evaluate(async (coreUrl) => {
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const slug = location.hash.split('/')[1]!;
    const dir = await store.openExhibitStructureDir(slug);
    const { log } = await core.readStructureReport(dir, 'working', core.asExhibitId(`ex-${slug}`));
    const key = log[0].logicalId;
    const mine = core.appendEditSection(log, key, { prose: 'Here the boats came in at dawn.', lastEditor: 'alice' }).log;
    const theirs = core.appendEditSection(log, key, { title: 'The fish market', prose: 'Here the boats came in at dusk.', lastEditor: 'bob' }).log;
    await core.writeStructure(dir, 'working', core.mergeLogs(mine, theirs));
  }, CORE_URL);
  await page.reload();
}
const storedTitles = (page: Page) => readStored(() => page.evaluate(async (coreUrl) => {
  const store = await import('/studio/src/store.ts');
  const core = await import(/* @vite-ignore */ coreUrl);
  const slug = location.hash.split('/')[1]!;
  const { log } = await core.readStructureReport(await store.openExhibitStructureDir(slug), 'working', core.asExhibitId(`ex-${slug}`));
  return core.projectSections(log, new Set()).sections.map((s: any) => s.section.title).sort();
}, CORE_URL));

for (const width of [1440, 390]) test(`a section with two versions is told of, chosen and brought back with the keyboard, at ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'alice'));
  await openLocalArticle(page);
  await page.goto(page.url().replace(/(#\/[^/]+).*/, '$1/narrative'));
  await page.getByRole('textbox', { name: 'Title of section 1' }).fill('The market');
  await page.getByRole('textbox', { name: 'Text of section 1' }).click();
  await page.keyboard.type('Here the boats came in.');
  await page.getByRole('textbox', { name: 'Title of section 1' }).click();
  await expect.poll(() => storedTitles(page)).toEqual(['The market']);
  await page.waitForTimeout(500);
  await forkSection(page);

  const section = page.getByRole('article', { name: /^Section 1/ }), review = page.getByRole('dialog', { name: 'This section has two versions' });
  await section.getByRole('button', { name: 'Review', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(versionBy(review, 'You')).toContainText('at dawn');
  await expect(versionBy(review, 'bob')).toContainText('The fish market');
  await page.keyboard.press('Escape');
  await expect(section.getByRole('button', { name: 'Review', exact: true })).toBeFocused();

  await page.getByRole('navigation').getByRole('link', { name: /^Items/ }).or(page.getByRole('button', { name: /^Items/ })).first().click();
  await expect(page.getByText('1 section needs a look.')).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await versionBy(review, 'bob').getByRole('button', { name: 'Keep this version' }).focus();
  await page.keyboard.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(page.getByText('Kept bob’s version of the section.')).toBeVisible();
  await expect.poll(() => storedTitles(page)).toEqual(['The fish market']);
  await expect(page.locator('[data-undo]')).toBeFocused();
  await aLook(page);
  await page.keyboard.press('Enter');
  await expect.poll(() => storedTitles(page)).toEqual(['The fish market', 'The market']);
  await expect(page.getByRole('button', { name: 'Review', exact: true })).toBeFocused();

  await page.reload();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await review.getByRole('button', { name: 'Keep both' }).click();
  await page.goto(page.url().replace(/(#\/[^/]+).*/, '$1/narrative'));
  await expect(page.getByRole('textbox', { name: 'Title of section 2' })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Title of section 1' }).fill('Written again');
  await page.keyboard.press('Tab');
  await expect.poll(() => storedTitles(page)).toEqual(['The fish market', 'Written again']);
});

test('while more is left to choose, Undo keeps the keyboard in the Review window', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('archie.displayName.v1', 'alice'));
  await openLocalArticle(page);
  const editor = page.locator('.note-editor-region');
  for (const text of ['One', 'Two']) {
    await page.getByRole('button', { name: /Whole image/ }).click();
    await editor.getByRole('textbox').first().fill(text);
    await editor.getByRole('button', { name: 'Done' }).click();
    await expectNoteSaved(page, text);
  }
  await page.evaluate(async (coreUrl) => {
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitAnnotationsDir(location.hash.split('/')[1]!);
    const session = await core.AnnotationSession.load(dir, 'alice');
    for (const [i, v1] of session.notes().entries()) {
      session.editNote(v1.logicalId, { body: { type: 'TextualBody', value: `mine ${i}` } });
      session.importChanges([v1, { ...v1, rev: core.mintRevId(0, () => 0.9 - i / 10), version: v1.version + 1, parent: v1.rev, modifiedAt: 'remote-time', lastEditor: 'bob', body: { type: 'TextualBody', value: `theirs ${i}` } }]);
    }
    await session.save(dir);
  }, CORE_URL);
  await page.reload();
  await page.getByRole('button', { name: /Review/ }).click();
  const review = page.getByRole('dialog', { name: 'This note has two versions' });
  await expect(review).toContainText('2 are left to review.');
  await versionBy(review, 'You').getByRole('button', { name: 'Keep this version' }).click();
  await expect(review).not.toContainText('are left');
  await review.locator('[data-undo]').focus();
  await page.keyboard.press('Enter');
  await expect(review).toContainText('2 are left to review.');
  await expect(review).toBeFocused();
});
