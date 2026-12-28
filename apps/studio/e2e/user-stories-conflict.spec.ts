import { test, expect } from '@playwright/test';
import { openLocalArticle } from './local-article.js';
import { CORE_URL, expectNoteSaved } from './persisted-targets.js';
import { readStored } from './stored-text.js';

test('STU-ANN-011 conflict Review keeps one head and survives reload', async ({ page }) => {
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
  const review = page.getByRole('dialog', { name: 'Review conflicting notes' });
  await expect(review).toContainText('Two people edited this note');
  await review.getByRole('button', { name: /mine/ }).click();
  await expect(review).toHaveCount(0);
  await expect(refusal).toHaveCount(0);

  // Undo of the choice: both versions are there to choose from again, also after a reload. Redo makes the choice again.
  const versions = () => readStored(() => page.evaluate(async ({ slug, coreUrl }) => {
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const session = await core.AnnotationSession.load(await store.openExhibitAnnotationsDir(slug), 'verifier');
    return session.notes().map((n: any) => [n.body].flat()[0].value).sort();
  }, { slug, coreUrl: CORE_URL }));
  await expect.poll(versions).toEqual(['mine']);
  await page.getByRole('button', { name: 'Undo note change' }).click();
  await expect(page.getByRole('button', { name: /Review/ })).toBeVisible();
  await expect.poll(versions).toEqual(['mine', 'theirs']);
  await page.getByRole('button', { name: 'Redo note change' }).click();
  await expect(page.getByRole('button', { name: /Review/ })).toHaveCount(0);
  await expect.poll(versions).toEqual(['mine']);
  await page.getByRole('button', { name: 'Undo note change' }).click();
  await expect.poll(versions).toEqual(['mine', 'theirs']);
  await page.reload();
  await page.getByRole('button', { name: /Review/ }).click();
  await expect(review).toContainText('theirs');
  await review.getByRole('button', { name: /mine/ }).click();
  await expect(review).toHaveCount(0);
  await expect.poll(versions).toEqual(['mine']);
  await page.reload();
  const notes = page.getByRole('list', { name: 'Notes on this object' });
  await expect(notes.locator('li')).toHaveCount(1);
  await expect(notes).toContainText('mine');
  await expect(notes).not.toContainText('theirs');
});
