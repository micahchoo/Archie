import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { drawBox } from './draw-box.js';
import { openFromComputer } from './from-computer.js';
import { openLocalArticle } from './local-article.js';
import { addSection, passageOf, sectionAct, sections, stage, titleOf, titles, toNarrative, writeSection } from './narrative-page.js';
import { CORE_URL } from './persisted-targets.js';
import { expectStored, readStored } from './stored-text.js';
import { trackErrors } from './track-errors.js';
import { ASTRONOMICAL, serveYale } from './local-rosettes.js';
import { makeWav } from './wav.js';

const pasteInto = (field: Locator, type: string, data: string) => field.evaluate((el, [type, data]) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData(type!, data!);
  el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, [type, data]);
const onItems = (page: Page) => expect(page.getByRole('combobox', { name: 'View items as' })).toBeVisible();
/** The narrative page of an exhibit of five items, with these sections. */
async function openNarrative(page: Page, names: string[] = []) {
  await openLocalArticle(page);
  await toNarrative(page);
  for (const name of names) await writeSection(page, name);
}
const list = (page: Page) => page.getByRole('navigation', { name: 'Sections' });
const row = (page: Page, name: string) => list(page).getByRole('link', { name: new RegExp(`^\\d+ ${name}$`) });
const grip = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`(Reorder|Moving) ${name}\\b`) });
const chooser = (page: Page) => page.getByRole('dialog', { name: /^Item for “/ });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
/** One viewer, however many sections. */
const viewers = (page: Page) => page.locator('.openseadragon-canvas');
const reload = async (page: Page) => { await page.reload(); await expect(sections(page).first()).toBeVisible(); };

test('three sections are written from the overview, with no item opened, and are there after a reload', async ({ page }) => {
  const errors = trackErrors(page);
  await openLocalArticle(page);
  await page.getByRole('link', { name: /^Items/ }).click();
  await page.getByRole('button', { name: 'Start the narrative' }).click();
  await expect(titleOf(page, 1)).toBeFocused();
  await expect(page).toHaveURL(/#\/voynich-2\/narrative$/); // the bundled example has the short address
  await page.keyboard.type('The book');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Nobody can read it.');
  for (const [title, text] of [['The plants', 'They grow nowhere.'], ['The baths', 'Women in green water.']] as const) await writeSection(page, title, text);

  // A series: each new section shows the next item that no section shows.
  const shown = await sections(page).locator('.n').allInnerTexts();
  expect(new Set(shown.map((t) => t.split('\n')[0]!.replace(/^\d+\s*/, ''))).size).toBe(3);
  await expectStored(page, 'Women in green water.');
  await reload(page);
  expect(await titles(page)).toEqual(['The book', 'The plants', 'The baths']);
  await expect(passageOf(page, 1)).toHaveText('Nobody can read it.');
  await expect(passageOf(page, 3)).toHaveText('Women in green water.');
  await expect(viewers(page)).toHaveCount(1);
  expect(errors).toEqual({ consoleErrors: [], pageErrors: [] });
});

test('a section without a title is called by its place, and no such name is stored', async ({ page }) => {
  await openNarrative(page, ['One', 'Two']);
  await addSection(page, 2);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Without a title.');
  await page.keyboard.press('Tab');
  await expect(row(page, 'Section 2')).toBeVisible();
  await sectionAct(page, 2, 'Move down');
  await expect(row(page, 'Section 3')).toBeVisible();
  await expect.poll(() => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta())
    .exhibits.find((e: any) => e.slug === 'voynich-2').sections?.map((x: any) => x.title)))).toEqual(['One', 'Two', '']);
});

test('after an Undo nothing is offered until the next act, and ⌘Z goes one act further back', async ({ page }) => {
  await openNarrative(page, ['One', 'Two', 'Three']);
  await sectionAct(page, 3, 'Remove');
  await sectionAct(page, 1, 'Remove');
  await undo(page).click();
  await expect.poll(() => titles(page)).toEqual(['One', 'Two']);
  await expect(undo(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => titles(page)).toEqual(['One', 'Two', 'Three']);
  await sectionAct(page, 2, 'Remove');
  await expect(undo(page)).toBeVisible();
});

test('the notes of an item are off beside the text, and the view of a section is framed', async ({ page }) => {
  await openLocalArticle(page);
  const box = (await page.locator('.canvas-plate').boundingBox())!;
  await page.getByRole('button', { name: /^Box/ }).click();
  await drawBox(page, [box.x + box.width * 0.45, box.y + box.height * 0.3], [box.x + box.width * 0.55, box.y + box.height * 0.45]);
  await expect(page.getByRole('list', { name: 'Notes on this item' }).locator('.note-opt')).toHaveCount(1);
  await page.locator('.note-editor-region').getByRole('textbox').first().fill('A note'); // one without words goes
  await toNarrative(page);
  await writeSection(page, 'Opening');
  await stage(page).getByRole('button', { name: 'Show 1 note' }).click();
  await expect(stage(page).getByRole('button', { name: 'Hide notes' })).toBeVisible();
  const frame = stage(page).locator('.view-frame > div');
  await expect(frame).toHaveCount(0);
  await stage(page).getByRole('button', { name: 'Set the view' }).click();
  const media = (await stage(page).locator('.media').boundingBox())!;
  await drawBox(page, [media.x + media.width * 0.4, media.y + media.height * 0.4], [media.x + media.width * 0.6, media.y + media.height * 0.5]);
  await expect(stage(page)).toContainText('Part of the image, in the frame');
  await expect.poll(async () => { const b = await frame.boundingBox(); return b && b.width / b.height; }).toBeCloseTo((media.width * 0.2) / (media.height * 0.1), 0);
  await expect(frame).toBeInViewport({ ratio: 1 });
});

test('the frame of a view waits for the picture, and does not lie over what the canvas says', async ({ page }) => {
  let answer = false;
  await serveYale(page, ASTRONOMICAL); // or a slow server there keeps the page at "Loading the image…"
  await page.route(/\.(jpe?g|png|webp)(\?|$)/, (route) => (answer ? route.fallback() : route.abort()));
  await page.goto('/studio/#/voynich-reading/s/s2');
  await expect(stage(page)).toContainText('Part of the image, in the frame');
  const again = stage(page).getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  await expect(stage(page).locator('.view-frame')).toHaveCount(0);
  answer = true;
  await again.click();
  await expect(stage(page).locator('.view-frame')).toBeVisible();
  await expect(again).toHaveCount(0);
});

test('looking at the empty narrative stores nothing, and a visitor still gets the media first', async ({ page }) => {
  await openNarrative(page);
  await titleOf(page, 1).click();
  await page.keyboard.press('Tab');
  await page.getByRole('link', { name: /^Items/ }).click();
  await expect(page.getByRole('button', { name: 'Start the narrative' })).toBeVisible();
});

test('the narrative and each section have an address: Back, a reload and a link go there', async ({ page }) => {
  await openNarrative(page, ['One', 'Two', 'Three']);
  await row(page, 'Two').click();
  await expect(page).toHaveURL(/#\/voynich-2\/s\/s-/);
  const two = page.url();
  await expect(page.getByRole('article', { name: 'Section 2: Two' })).toBeFocused();
  await reload(page);
  await expect(row(page, 'Two')).toHaveAttribute('aria-current', 'true');

  // Going from section to section is not a step: Back leaves the page.
  await row(page, 'Three').click();
  await row(page, 'One').click();
  await page.goBack();
  await expect(page.getByLabel('This item and its notes')).toBeVisible(); // the item that led to it
  await page.goForward();
  await expect(row(page, 'One')).toHaveAttribute('aria-current', 'true');

  await page.goto(two);
  await expect(row(page, 'Two')).toHaveAttribute('aria-current', 'true');
  await page.evaluate(() => { location.hash = '#/voynich-2/s/gone'; });
  await expect(page.getByText('That section isn’t in “voynich” anymore, so this is the narrative.')).toBeVisible();
  await expect(page).toHaveURL(/#\/voynich-2\/narrative$/);
  await expect(sections(page)).toHaveCount(3);
  await row(page, 'Two').click();
  await expect(page.getByText('That section isn’t in')).toHaveCount(0); // it was about another one
});

test('an unknown section of an exhibit without a narrative shows the exhibit', async ({ page }) => {
  await openLocalArticle(page);
  await page.evaluate(() => { location.hash = '#/voynich-2/s/gone'; });
  await onItems(page);
  await expect(page.getByText('That section isn’t in “voynich” anymore, so this is the exhibit.')).toBeVisible();
});

test('a section opens the item that it shows, and the item leads back to the section', async ({ page }) => {
  await openNarrative(page, ['One', 'Two']);
  await row(page, 'One').click();
  await stage(page).getByRole('link', { name: 'article' }).click();
  await expect(page.getByRole('textbox', { name: 'Item name' })).toHaveValue('article');
  await expect(page.getByLabel('This item and its notes')).toContainText('Shown in the narrative');
  await expect(page.getByLabel('This item and its notes').getByRole('textbox', { name: /section/i })).toHaveCount(0); // no second editor
  await page.getByRole('link', { name: 'Section 1' }).click();
  await expect(page.getByRole('article', { name: 'Section 1: One' })).toBeFocused();
});

test('the view of a section is set on the image, changed, and taken off with an Undo', async ({ page }) => {
  await openNarrative(page, ['Opening']);
  await stage(page).getByRole('button', { name: 'Set the view' }).click();
  await page.keyboard.press('Escape'); // gives it up, and stays on the page
  await expect(stage(page).getByRole('button', { name: 'Set the view' })).toBeFocused();
  await stage(page).getByRole('button', { name: 'Set the view' }).click();
  const media = (await stage(page).locator('.media').boundingBox())!;
  const at = (x: number, y: number) => [media.x + media.width * x, media.y + media.height * y] as const;
  await expect(viewers(page)).toHaveCount(1);
  await drawBox(page, at(0.4, 0.4), at(0.6, 0.6));
  await expect(stage(page)).toContainText('Part of the image');
  await expectStored(page, 'xywh=');

  await reload(page);
  await expect(stage(page)).toContainText('Part of the image');
  await stage(page).getByRole('button', { name: 'Show whole image' }).click();
  await expect(stage(page)).toContainText('Whole image');
  await expect(undo(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(stage(page)).toContainText('Part of the image');
});

/** All that the author sees of the picture is what the section shows, so it is asked of the store. */
const storedStart = (page: Page) => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta())
  .exhibits.find((e: any) => e.slug === 'voynich-2').sections?.[0]?.start as string | undefined));

test('the view is set by zooming and moving the picture, and the button says what will be used', async ({ page }) => {
  await openNarrative(page, ['Opening']);
  await expect(viewers(page)).toHaveCount(1);
  const button = (name: string) => stage(page).getByRole('button', { name, exact: true });
  await button('Set the view').click();
  const use = button('Use what is on screen');
  await expect(button('Use the whole image')).toBeVisible();
  const media = (await stage(page).locator('.media').boundingBox())!;
  const at = (x: number, y: number) => [media.x + media.width * x, media.y + media.height * y] as const;
  await page.mouse.move(...at(0.5, 0.5));
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60); }
  await expect(use).toBeVisible();
  await page.waitForTimeout(1500); // the zoom comes to rest
  await use.click();
  await expect(stage(page)).toContainText('Part of the image');
  await expect.poll(() => storedStart(page)).toMatch(/^xywh=/);
  const zoomed = await storedStart(page);

  // The same view, moved with a drag.
  const zoom = async () => { await page.mouse.move(...at(0.5, 0.5)); for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(60); } await page.waitForTimeout(1500); };
  await button('Set the view').click();
  await button('Move the image').click();
  await zoom();
  await drawBox(page, at(0.6, 0.6), at(0.4, 0.4));
  await expect(use).toBeVisible(); // it moved the picture, and drew no box
  await page.waitForTimeout(1500);
  await use.click();
  await expect.poll(() => storedStart(page)).not.toBe(zoomed);

  // A box can still be drawn, also after a zoom.
  const moved = await storedStart(page);
  await button('Set the view').click();
  await zoom();
  await drawBox(page, at(0.4, 0.4), at(0.6, 0.6));
  await expect(button('Set the view')).toBeVisible();
  await expect.poll(() => storedStart(page)).not.toBe(moved);
});

test('the next section can be added while the cursor is in the first text, and the text stays', async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  const add = page.getByRole('button', { name: 'Add a section', exact: true });
  await expect(add).toHaveCount(0);
  await passageOf(page, 1).click();
  const part = 'The harvest began on a Monday. '.repeat(60).trim();
  await pasteInto(passageOf(page, 1), 'text/plain', part);
  await expect(passageOf(page, 1)).toBeFocused();
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.click();
  await expect(titleOf(page, 2)).toBeFocused();
  await expect(passageOf(page, 1)).toHaveText(part);
  await expect.poll(() => stored(page)).toEqual([part, '']);
});

test('a text from Word keeps its paragraphs, its bold and its headings', async ({ page }) => {
  await openNarrative(page, ['One']);
  await passageOf(page, 1).click();
  await pasteInto(passageOf(page, 1), 'text/html', '<h2>Harvest</h2><p class=MsoNormal>The <b>horse</b> was called Captain.<o:p></o:p></p><p class=MsoNormal>He was old.</p>');
  await titleOf(page, 1).focus();
  await expect.poll(() => stored(page)).toEqual(['### Harvest\n\nThe **horse** was called Captain.\n\nHe was old.']);
});

test('the item of a section is changed on the image, and an area on the old one can come back', async ({ page }) => {
  await openNarrative(page, ['Opening']);
  await stage(page).getByRole('button', { name: 'Set the view' }).click();
  const media = (await stage(page).locator('.media').boundingBox())!;
  await drawBox(page, [media.x + media.width * 0.4, media.y + media.height * 0.4], [media.x + media.width * 0.6, media.y + media.height * 0.6]);
  await expect(stage(page)).toContainText('Part of the image');

  const change = stage(page).getByRole('button', { name: 'Change image' });
  await change.click();
  await expect(chooser(page).getByRole('button', { name: /article/ })).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(change).toBeFocused();
  await change.click();
  await chooser(page).getByRole('button', { name: /^herbal/ }).click();
  await expect(chooser(page)).toHaveCount(0);
  await expect(stage(page)).toContainText('herbal');
  await expect(stage(page)).toContainText('Whole image'); // the area belonged to the old item

  await undo(page).click();
  await expect(stage(page)).toContainText('article');
  await expect(stage(page)).toContainText('Part of the image');
});

test('a section is added between two others, and the order changes from its menu, also by keyboard', async ({ page }) => {
  await openNarrative(page, ['First', 'Last']);
  await addSection(page, 2);
  await expect(titleOf(page, 2)).toBeFocused();
  await expect(titleOf(page, 2)).toBeInViewport({ ratio: 1 });
  await page.keyboard.type('Middle');
  await page.keyboard.press('Tab');
  expect(await titles(page)).toEqual(['First', 'Middle', 'Last']);
  await sectionAct(page, 2, 'Move up');
  await expect.poll(() => titles(page)).toEqual(['Middle', 'First', 'Last']);
  const menu = page.getByRole('button', { name: 'Section 1: move or remove' });
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Remove' })).toBeFocused(); // the arrows go round
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});

test('a removed section comes back in its place, also from another page', async ({ page }) => {
  await openNarrative(page, ['One', 'Two', 'Three']);
  await titleOf(page, 2).click();
  await sectionAct(page, 2, 'Remove');
  await expect.poll(() => titles(page)).toEqual(['One', 'Three']);
  await expect(undo(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => titles(page)).toEqual(['One', 'Two', 'Three']);
  await expect(page.getByRole('article', { name: 'Section 2: Two' })).toBeFocused();

  await sectionAct(page, 2, 'Remove');
  await page.getByRole('link', { name: /^Items/ }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await toNarrative(page);
  expect(await titles(page)).toEqual(['One', 'Two', 'Three']);
});

test('the whole narrative is written with the keyboard, and the arrows go through it as one text', async ({ page }) => {
  await openNarrative(page);
  await titleOf(page, 1).focus();
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.type('First passage');
  for (let i = 0; i < 6 && !(await page.getByRole('button', { name: 'Add a section', exact: true }).evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(titleOf(page, 2)).toBeFocused();
  await page.keyboard.type('Two');
  await page.keyboard.press('ArrowDown');
  await expect(passageOf(page, 2)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(titleOf(page, 2)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(passageOf(page, 1)).toBeFocused();
  await expect(row(page, 'One')).toHaveAttribute('aria-current', 'true'); // the item follows the cursor

  // The view, from what is on screen: the image has the focus and is moved with its own keys.
  const seaDragon = stage(page).locator('.openseadragon-canvas');
  await expect(seaDragon).toBeVisible();
  // Not before the image is there: it starts at its whole view, whatever was zoomed until then.
  await expect.poll(() => seaDragon.locator('canvas').first().evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(c.width >> 1, c.height >> 1, 1, 1);
    return data[3];
  }), { message: 'the image is drawn' }).toBeGreaterThan(0);
  await seaDragon.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Equal');
  await page.waitForTimeout(1500); // the zoom takes its time
  await stage(page).getByRole('button', { name: 'Set the view' }).press('Enter');
  await stage(page).getByRole('button', { name: 'Use what is on screen' }).press('Enter');
  await expect(stage(page)).toContainText('Part of the image');
});

test('text keeps its paragraphs, and a link shows as its name', async ({ page }) => {
  await openNarrative(page, ['One']);
  await passageOf(page, 1).click();
  await page.keyboard.type('First.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('See ');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await palette.getByRole('combobox').fill('herbal');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(passageOf(page, 1).locator('a')).toHaveText('herbal');
  await expect(passageOf(page, 1)).toBeFocused();
  await page.keyboard.type(' too.');
  await page.keyboard.press('Tab');
  await expectStored(page, 'First.\\n\\nSee [herbal](archie:');
  await expectStored(page, ' too.');
  await reload(page);
  await expect(passageOf(page, 1)).toHaveText(/First\.\s+See herbal too\./);
});

test('the name of a link is typed over, and what does not fit in a name goes beside it', async ({ page }) => {
  await openNarrative(page, ['One']);
  const field = passageOf(page, 1), text = '[old](https://a.test/x) end';
  const paste = (type: string, data: string) => pasteInto(field, type, data);
  /** The passage again as `text`, with this part of the link's name selected. */
  const again = async (from: number, to: number) => {
    await field.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await paste('text/plain', text);
    await field.locator('a').evaluate((a, [from, to]) => getSelection()!.setBaseAndExtent(a.firstChild!, from!, a.firstChild!, to!), [from, to]);
  };
  const stored = () => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta())
    .exhibits.find((e: any) => e.slug === 'voynich-2').sections?.[0]?.prose));
  const gives = async (prose: string) => {
    await titleOf(page, 1).focus(); // text is stored when the author leaves it
    await expect.poll(stored).toBe(prose);
  };

  await again(0, 3);
  await page.keyboard.type('new name');
  await gives('[new name](https://a.test/x) end');
  await expect(field.locator('a')).toHaveAttribute('href', 'https://a.test/x');
  await again(0, 3);
  await page.keyboard.type('new');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('!');
  await gives('[new](https://a.test/x) !end');
  await again(1, 1);
  await paste('text/plain', '[two](https://b.test/)');
  await gives('[old](https://a.test/x)[two](https://b.test/) end');
  await again(1, 1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Next');
  await gives('[old](https://a.test/x)\n\nNext end');
  await again(0, 0);
  await page.keyboard.press('Enter');
  await gives('\n\n[old](https://a.test/x) end');
  await again(0, 3);
  await paste('text/html', '<img src="x.png">');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('.');
  await gives('[old](https://a.test/x). end');
});

/** The texts of the sections as they are stored. */
const stored = (page: Page): Promise<string[] | undefined> => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta())
  .exhibits.find((e: any) => e.slug === 'voynich-2').sections?.map((s: any) => s.prose ?? '')));

test.describe('cut, copy and paste', () => {
  const text = 'See [the bath](https://e.org/bath) here.';
  /** What a copy of the selection puts on the clipboard. Read from the event: not every browser lets a page read the clipboard. */
  const copied = async (page: Page) => {
    const text = page.evaluate(() => new Promise<string>((done) => document.addEventListener('copy', (e) => done(e.clipboardData!.getData('text/plain')), { once: true })));
    await press(page, 'c');
    return text;
  };
  const press = async (page: Page, ...keys: string[]) => { for (const key of keys) await page.keyboard.press(`ControlOrMeta+${key}`); };
  /** Select from a place in one text of the first passage to a place in another: 0 = "See ", 1 = the name, 2 = " here.". */
  const select = (page: Page, from: [number, number], to: [number, number]) => passageOf(page, 1).evaluate((el, [from, to]) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), texts: Node[] = [];
    while (walker.nextNode()) if (walker.currentNode.nodeValue) texts.push(walker.currentNode);
    (el as HTMLElement).focus();
    getSelection()!.setBaseAndExtent(texts[from![0]!]!, from![1]!, texts[to![0]!]!, to![1]!);
  }, [from, to]);
  /** Section 1 holds `text`, and the cursor is in it. */
  async function start(page: Page) {
    await openNarrative(page, ['One', 'Two']);
    await passageOf(page, 1).click();
    await pasteInto(passageOf(page, 1), 'text/plain', text);
    await titleOf(page, 1).focus();
    await expect.poll(() => stored(page)).toEqual([text, '']);
    await passageOf(page, 1).click();
  }
  const gives = async (page: Page, first: string, second = '') => {
    await titleOf(page, 1).focus(); // text is stored when the author leaves it
    await expect.poll(() => stored(page)).toEqual([first, second]);
  };

  test('a cut passage comes back with its links, by paste and by Undo', async ({ page }) => {
    await start(page);
    for (const back of ['v', 'z']) {
      await press(page, 'a', 'x');
      await gives(page, '');
      await passageOf(page, 1).click();
      await press(page, back);
      await gives(page, text);
      await passageOf(page, 1).click();
    }
  });

  test('a copied passage keeps its links in another section, and a title takes only their names', async ({ page }) => {
    await start(page);
    await press(page, 'a', 'c');
    await passageOf(page, 2).click();
    await press(page, 'v');
    await gives(page, text, text);
    await titleOf(page, 2).click();
    await press(page, 'a', 'v');
    await titleOf(page, 1).focus();
    await expect.poll(() => titles(page)).toEqual(['One', 'See the bath here.']);
  });

  test('a selection that starts or ends in the name of a link keeps the link', async ({ page }) => {
    await start(page);
    await select(page, [1, 4], [2, 5]); // "bath here"
    expect(await copied(page)).toBe('[bath](https://e.org/bath) here');
    await select(page, [0, 0], [1, 3]); // "See the"
    expect(await copied(page)).toBe('See [the](https://e.org/bath)');
    await passageOf(page, 2).click();
    await press(page, 'v');
    await gives(page, text, 'See [the](https://e.org/bath)');
    await select(page, [1, 0], [1, 8]); // the whole name is the link
    expect(await copied(page)).toBe('[the bath](https://e.org/bath)');
    await select(page, [1, 4], [1, 8]); // a part of the name is a word
    expect(await copied(page)).toBe('bath');
    await select(page, [1, 4], [2, 5]);
    await press(page, 'x');
    await gives(page, 'See [the ](https://e.org/bath).', 'See [the](https://e.org/bath)');
  });
});

test('⌘K cites in the section that has the cursor, also when the author has scrolled to another', async ({ page }) => {
  await openNarrative(page, []);
  const long = Array.from({ length: 25 }, (_, i) => `Line ${i + 1}.`).join(' It goes on for a while, so that the page scrolls. ');
  for (const name of ['One', 'Two', 'Three']) { await writeSection(page, name); await passageOf(page, await sections(page).count()).fill(long); }
  await passageOf(page, 1).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('Start ');
  await page.mouse.wheel(0, 20_000);
  await expect(list(page).locator('[aria-current]')).toContainText('Three');
  await expect(passageOf(page, 1)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Cite a note or exhibit' });
  await palette.getByRole('combobox').fill('herbal');
  await page.keyboard.press('Enter');
  await expect(passageOf(page, 1).locator('a')).toHaveText('herbal');
  await expect(passageOf(page, 1)).toBeFocused();
  await expect(list(page).locator('[aria-current]')).toContainText('One');
  await titleOf(page, 1).focus();
  await expect.poll(async () => (await stored(page))?.map((prose) => prose.replace(/Line 1\.[^]*/, 'Line 1.'))).toEqual([expect.stringMatching(/^Start \[herbal\]/), 'Line 1.', 'Line 1.']);
});

test('text that comes in as one piece keeps its paragraphs', async ({ page }) => {
  await openNarrative(page, ['One']);
  await passageOf(page, 1).click();
  await page.keyboard.insertText('one\n\ntwo\nthree'); // dictation and phone keyboards
  await page.keyboard.press('Tab');
  await expect.poll(() => stored(page)).toEqual(['one\n\ntwo\nthree']);
});

test('a key that an input method uses does not leave the field', async ({ page }) => {
  await openNarrative(page, ['One']);
  await passageOf(page, 1).click();
  const prevented = await passageOf(page, 1).evaluate(async (el) => {
    for (const key of ['ArrowUp', 'ArrowDown', 'Escape']) el.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return document.activeElement !== el;
  });
  expect(prevented).toBe(false);
});

const many = Array.from({ length: 25 }, (_, i) => `Passage ${i + 1}`);

test('25 long sections: one viewer, the image follows the scroll, and a section moves by keyboard or by drag', async ({ page }) => {
  test.setTimeout(120_000);
  await openNarrative(page, ['Passage 1']);
  // Written into the store: this is about a long narrative, not about typing one.
  const address = page.url();
  // Studio must have nothing left to write when it goes, or it writes at the same time as the lines below.
  await expect.poll(() => readStored(() => page.evaluate(async () => (await (await import('/studio/src/store.ts' as string)).loadLibraryMeta())
    .exhibits.find((e: any) => e.slug === 'voynich-2')?.sections?.[0]?.title))).toBe('Passage 1');
  await page.goto('/studio/voynich/article.png'); // away from Studio, which would write its own copy over this one
  await page.evaluate(async ([names, text]) => {
    const store = await import('/studio/src/store.ts' as string);
    const meta = await store.loadLibraryMeta();
    const ex = meta.exhibits.find((e: any) => e.slug === 'voynich-2');
    ex.sections = (names as string[]).map((title, i) => ({ id: `s${i + 1}`, title, prose: text, objectId: ex.objects[i % ex.objects.length].id }));
    await store.saveLibraryMeta(meta);
    await store.clearExhibitStructure('voynich-2');
  }, [many, 'A line of the passage that the visitor reads while the image stays. '.repeat(20)] as const);
  await page.goto(address);
  await expect(sections(page)).toHaveCount(25);
  await expect(viewers(page)).toHaveCount(1);

  await page.locator('.text').hover();
  await page.mouse.wheel(0, 100_000);
  await expect(row(page, 'Passage 25')).toHaveAttribute('aria-current', 'true');
  await expect(row(page, 'Passage 25')).toBeInViewport({ ratio: 0.95 });
  await expect(stage(page)).toHaveAccessibleName('What section 25 shows');
  await expect(viewers(page)).toHaveCount(1);
  await page.mouse.wheel(0, -100_000);
  await expect(row(page, 'Passage 1')).toHaveAttribute('aria-current', 'true');

  await grip(page, 'Passage 25').focus();
  for (const key of ['Enter', 'Home', 'ArrowDown']) await page.keyboard.press(key);
  await expect(page.getByRole('status').filter({ hasText: 'Moved to position 2 of 25.' })).toBeAttached();
  await expect(grip(page, 'Passage 25')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  const moved = ['Passage 1', 'Passage 25', ...many.slice(1, 24)];
  await expect.poll(() => titles(page)).toEqual(moved);
  await expect(grip(page, 'Passage 25')).toBeFocused();
  // Escape puts it back, and so does leaving the handle.
  for (const key of ['Enter', 'End', 'Escape']) await page.keyboard.press(key);
  for (const key of ['Enter', 'End', 'Tab']) await page.keyboard.press(key);
  await expect(page.getByRole('status').filter({ hasText: 'Reorder cancelled.' })).toBeAttached();
  await expect.poll(() => titles(page)).toEqual(moved);

  await grip(page, 'Passage 1').scrollIntoViewIfNeeded(); // the list went to its end with the lifted row
  const from = (await grip(page, 'Passage 4').boundingBox())!, to = (await grip(page, 'Passage 1').boundingBox())!;
  await drawBox(page, [from.x + 8, from.y + 8], [to.x + 8, to.y + 2]);
  await expect.poll(() => titles(page)).toEqual(['Passage 4', 'Passage 1', 'Passage 25', 'Passage 2', 'Passage 3', ...many.slice(4, 24)]);
});

test('from a recording to an image and back, neither is opened in the viewer of the other', async ({ page }) => {
  const wrong: string[] = [];
  page.on('request', (r) => { if (/\.(mp3|m4a|wav|ogg)\/info\.json/.test(r.url())) wrong.push(r.url()); });
  await page.route('https://archive.org/**', (route) => route.fulfill({ contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' }, body: makeWav(32_000) }));
  await page.goto('/studio/#/voynich-reading/narrative');
  await row(page, 'Astronomical').click();
  await stage(page).getByRole('button', { name: 'Change image' }).click();
  await chooser(page).getByRole('button', { name: /Kryptogramm/ }).click();
  for (let i = 0; i < 2; i++) {
    await expect(stage(page).getByRole('button', { name: 'Play' })).toBeEnabled();
    await expect(viewers(page)).toHaveCount(0);
    await row(page, 'Herbal').click();
    await expect(viewers(page)).toHaveCount(1);
    await expect(stage(page).getByRole('button', { name: 'Play' })).toHaveCount(0);
    await row(page, 'Astronomical').click();
  }
  await expect(stage(page).getByRole('button', { name: 'Play' })).toBeEnabled();
  expect(wrong).toEqual([]);
});

test('a section whose item was removed keeps its text and takes another item', async ({ page }) => {
  await openNarrative(page, ['Opening']);
  await page.getByRole('link', { name: /^Items/ }).click();
  await page.getByRole('button', { name: /^article .*Section 1$/ }).click();
  await page.getByRole('button', { name: 'Remove from exhibit' }).click();
  await page.getByRole('button', { name: 'Remove it anyway' }).click();
  await toNarrative(page);
  await expect(stage(page)).toContainText('Item removed');
  await stage(page).getByRole('button', { name: 'Choose an item' }).click();
  await chooser(page).getByRole('button', { name: /^herbal/ }).click();
  await expect(stage(page)).not.toContainText('Item removed');
  expect(await titles(page)).toEqual(['Opening']);
  await page.getByRole('link', { name: /^Items/ }).click();
  await expect(page.getByRole('group', { name: 'Items — reading order' }).getByRole('button', { name: /^herbal .*Section 1$/ })).toBeVisible();
});

test('with many items, the chooser starts at the one that is shown and finds another by its title', async ({ page }) => {
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await openFromComputer(page);
  const buffer = readFileSync(resolve(process.cwd(), 'public/voynich/article.png'));
  await page.getByLabel('Choose images', { exact: true }).setInputFiles(
    Array.from({ length: 30 }, (_, i) => ({ name: `leaf ${i + 101}.png`, mimeType: 'image/png', buffer })));
  await page.getByLabel('Exhibit title').fill('Leaves');
  await page.getByRole('button', { name: /Create exhibit/ }).click();
  await expect(page.locator('[data-plate-id]')).toHaveCount(30, { timeout: 30_000 });
  await toNarrative(page);
  await writeSection(page, 'Opening');
  const choose = async (name: string) => {
    await stage(page).getByRole('button', { name: 'Change image' }).click();
    await page.keyboard.type(name); // the field has the focus
    await page.keyboard.press('Enter');
    await expect(chooser(page)).toHaveCount(0);
    await expect(stage(page)).toContainText(`leaf ${name}`);
  };
  await choose('128');
  await stage(page).getByRole('button', { name: 'Change image' }).click();
  await expect(chooser(page).getByRole('button', { name: /leaf 128/ })).toBeInViewport();
  await page.keyboard.type('none such');
  await expect(chooser(page).locator('.none')).toHaveText('No title matches “none such”.');
  await page.keyboard.press('Escape');
  await expect(chooser(page).getByRole('searchbox'), 'the first press clears the search').toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(chooser(page)).toHaveCount(0);
  await choose('103');
});

test('at 390 px the text comes first, and the image is one touch away, with all that changes it', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await openLocalArticle(page);
  await toNarrative(page);
  await titleOf(page, 1).tap();
  await page.keyboard.type('Opening');
  await page.keyboard.press('Enter');
  await page.keyboard.type('The first words.');
  await page.getByRole('button', { name: 'Add a section', exact: true }).tap();
  await expect(titleOf(page, 2)).toBeFocused();
  await page.keyboard.type('Second');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(viewers(page)).toHaveCount(0); // no viewer until it is asked for

  const image = page.locator('.open-image');
  await image.tap();
  await expect(stage(page)).toHaveAccessibleName('What section 2 shows');
  await expect(viewers(page)).toHaveCount(1);
  await stage(page).getByRole('button', { name: 'Change image' }).tap();
  await chooser(page).getByRole('button', { name: /^herbal/ }).tap();
  await expect(stage(page)).toContainText('herbal');
  await stage(page).getByRole('button', { name: 'Set the view' }).tap();
  const media = (await stage(page).locator('.media').boundingBox())!;
  const touch = (x: number, y: number) => [{ x: media.x + media.width * x, y: media.y + media.height * y }];
  const cdp = await context.newCDPSession(page);
  await page.waitForTimeout(500); // the viewer opens
  // Two fingers zoom, and draw nothing.
  const two = (d: number) => [{ ...touch(0.5 - d, 0.5)[0]!, id: 0 }, { ...touch(0.5 + d, 0.5)[0]!, id: 1 }];
  await expect(stage(page).getByRole('button', { name: 'Use the whole image' })).toBeVisible();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [two(0.1)[0]!] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(0.1) });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(0.1 + i * 0.035) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(stage(page).getByRole('button', { name: 'Use what is on screen' })).toBeVisible();
  await page.waitForTimeout(500);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch(0.3, 0.4) });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch(0.3 + i * 0.04, 0.4 + i * 0.02) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(stage(page)).toContainText('Part of the image');
  await page.waitForTimeout(500); // a browser takes a touch right after a drag as part of it
  await page.getByRole('button', { name: 'Back to the text' }).tap();
  await expect(image).toBeFocused();
  await expect(image).toContainText('herbal');

  // The order changes by touch too.
  await page.getByText('2 sections', { exact: true }).tap();
  const from = (await grip(page, 'Second').boundingBox())!, to = (await grip(page, 'Opening').boundingBox())!;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x + 20, y: from.y + 20 }] });
  for (const y of [from.y, to.y + 20, to.y + 4]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + 20, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => titles(page)).toEqual(['Second', 'Opening']);
  await context.close();
});

test('a tab that cannot write shows the narrative and changes nothing', async ({ page, context }) => {
  await openNarrative(page, ['Opening']);
  await expectStored(page, 'Opening');
  const other = await context.newPage();
  await expect(async () => { // the library is stored a moment after the section, and a cold dev server can drop a page
    await other.goto('about:blank'); // or only the part after # changes, and nothing loads again
    await other.goto(page.url());
    await expect(titleOf(other, 1)).toBeDisabled({ timeout: 5_000 });
  }).toPass();
  await expect(passageOf(other, 1)).toHaveAttribute('contenteditable', 'false');
  await expect(stage(other)).toBeVisible();
  for (const name of [/^Add a section/, /move or remove$/, 'Set the view', 'Change image']) await expect(other.getByRole('button', { name, exact: true })).toHaveCount(0);
});

test('an example can be tried, and Keep a copy goes on in the narrative of the copy', async ({ page }) => {
  await page.goto('/studio/#/voynich-rosettes/narrative');
  await expect(page.getByText('This is a template')).toBeVisible();
  await titleOf(page, 1).fill('My own opening');
  await page.getByRole('button', { name: 'Keep a copy' }).click();
  await expect(page).toHaveURL(/#\/voynich-rosettes-copy\/narrative$/);
  await expect(titleOf(page, 1)).toHaveValue('My own opening');
  await page.goBack();
  await expect(page).toHaveURL(/#\/voynich-rosettes\//);
});

test('a section that two people changed shows a notice and waits, and the others can be written', async ({ page }) => {
  await openNarrative(page, ['Mine', 'Other']);
  await page.getByRole('link', { name: /^Items/ }).click();
  await expectStored(page, 'Other');
  await page.evaluate(async (coreUrl) => {
    const store = await import('/studio/src/store.ts' as string);
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitStructureDir('voynich-2');
    const { log } = await core.readStructureReport(dir, 'working', 'ex-voynich-2');
    const mine = log.find((r: any) => r.title === 'Mine');
    const child = (n: number, title: string) => ({ ...mine, rev: core.mintRevId(1000 + n, () => 0.5), version: mine.version + 1, parent: mine.rev, title });
    await core.writeStructure(dir, 'working', [...log, child(1, 'Mine'), child(2, 'Theirs')]);
  }, CORE_URL);
  await page.reload();
  await page.getByRole('link', { name: /^Narrative/ }).click();
  await expect(page.getByText(/^This section was changed in two places at once/)).toHaveCount(1);
  await expect(titleOf(page, 1)).toBeDisabled();
  await expect(stage(page).getByRole('button', { name: 'Set the view' })).toHaveCount(0);
  await titleOf(page, 2).fill('Still mine to write');
  await expect(stage(page).getByRole('button', { name: 'Set the view' })).toBeVisible();
});

test('a section shows an area of a map', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await openLocalArticle(page);
  await page.getByRole('link', { name: /^Items/ }).click();
  await page.getByRole('button', { name: /Add media/ }).first().click();
  await page.getByRole('dialog').getByText('A map', { exact: true }).click();
  await page.locator('#mapName').fill('The coast');
  await page.getByRole('button', { name: 'Greater London' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add to exhibit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Item name' })).toHaveValue('The coast', { timeout: 15_000 });
  await toNarrative(page);
  await writeSection(page, 'Along the river');
  await stage(page).getByRole('button', { name: 'Change image' }).click();
  await chooser(page).getByRole('button', { name: /The coast/ }).click();
  await expect(stage(page)).toContainText('Whole map');
  await stage(page).getByRole('button', { name: 'Set the view' }).click();
  await expect(viewers(page)).toHaveCount(1);
  const media = (await stage(page).locator('.media').boundingBox())!;
  await drawBox(page, [media.x + media.width * 0.4, media.y + media.height * 0.4], [media.x + media.width * 0.6, media.y + media.height * 0.6]);
  await expect(stage(page)).toContainText('Part of the map');
  await expect(stage(page)).toContainText('OpenStreetMap'); // its credit
});
