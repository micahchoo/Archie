// A colleague's copy is added to the author's library (docs/adr/0032), from the open to the Undo. What the store does at
// each write is in src/join-store.test.ts, and what comes in is in src/library-join.test.ts.
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { libraryMenu, libraryButton, openExport, toPage } from "./exhibit-pages.js";
import { listen } from "./listen.js";
import { openLocalArticle } from "./local-article.js";
import { passageOf, toNarrative, writeSection } from "./narrative-page.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { CORE_URL } from "./persisted-targets.js";
import { folderOnSlowDisk, folderWaits, slow } from "./slow-folder.js";
import { expectStored, readStored } from "./stored-text.js";

test.setTimeout(120_000);
const FILE = "from-bo.archie.zip";
const file = (buffer: Buffer, name = FILE) => ({ name, mimeType: "application/zip", buffer });
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/join-${name}-${width}.png` });
  }
};
const noPickers = (page: Page, name: string) => page.addInitScript((name) => {
  localStorage.setItem("archie.displayName.v1", name);
  delete (window as any).showSaveFilePicker;
  if (!sessionStorage.getItem("folders")) delete (window as any).showDirectoryPicker;
}, name);
/** Every word that is in the notes and the exhibits of the author, in the store. */
const stored = (page: Page) => readStored(() => page.evaluate(async (coreUrl) => {
  const store = await import("/studio/src/store.ts" as string), core = await import(/* @vite-ignore */ coreUrl);
  const own = (await store.loadLibraryMeta()).exhibits.filter((e: any) => e.seedVersion === undefined);
  return Promise.all(own.map(async ({ changedAt: _, sectionsFrom: __, ...e }: any) => ({ ...e, notes: core.projectHeads((await core.readAnnotationsReport(await store.openExhibitAnnotationsDir(e.slug), "working")).log).map((n: any) => [n.body].flat()[0].value).sort() })));
}, CORE_URL));
const notes = async (page: Page): Promise<string[]> => (await stored(page)).flatMap((e: any) => e.notes);

async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
/** Not the example "Pages of the Voynich Manuscript": on a slow computer it is still there when the opened library is stored. */
const openExhibit = (page: Page) => page.getByRole("button", { name: /^voynich\b/ }).first().click();
const toLibrary = async (page: Page) => { await page.goto("/studio/#/"); await expect(libraryButton(page)).toBeVisible(); };
async function saved(page: Page): Promise<Buffer> {
  await page.keyboard.press("Control+s");
  const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  return readFileSync(await down.path());
}
async function pick(page: Page, buffer: Buffer, act = "Open a library file…"): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), libraryMenu(page, act)]);
  await chooser.setFiles(file(buffer));
}
const question = (page: Page) => page.getByRole("dialog", { name: /^Add “.*” to your library$/ });
const add = (page: Page) => question(page).getByRole("button", { name: "Add to my library" });
/** From the menu, so that nobody is asked to replace a library first. The first test comes from that question. */
async function askToAdd(page: Page, buffer: Buffer): Promise<void> {
  await pick(page, buffer, "Add a colleague’s copy…");
  await expect(question(page).getByText("This changes:")).toBeVisible();
}
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });

let mine: Buffer, theirs: Buffer; // one library, before and after Bo worked on it
test.beforeAll(async ({ browser, baseURL }) => {
  const newPage = async (b: Browser, name: string) => { const page = await (await b.newContext({ baseURL: baseURL! })).newPage(); await noPickers(page, name); return page; };
  const ada = await newPage(browser, "Ada");
  await openLocalArticle(ada);
  await addNote(ada, "Both have this");
  mine = await saved(ada);
  await ada.context().close();
  const bo = await newPage(browser, "Bo");
  await bo.goto("/studio/");
  await expectStored(bo, '"exhibits"');
  await pick(bo, mine);
  if (await replaceQuestion(bo).isVisible({ timeout: 3000 }).catch(() => false)) await answerReplace(bo);
  await expectStored(bo, "Both have this");
  await openExhibit(bo);
  await bo.locator("[data-plate-id]").first().click();
  await addNote(bo, "Bo saw a plant");
  theirs = await saved(bo);
  await bo.context().close();
});
/** Another page of its own, with the library in `buffer`. */
async function pageWith(browser: Browser, baseURL: string, name: string, buffer: Buffer): Promise<Page> {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await noPickers(page, name);
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await pick(page, buffer);
  if (await replaceQuestion(page).isVisible({ timeout: 3000 }).catch(() => false)) await answerReplace(page);
  await expectStored(page, "Both have this");
  return page;
}
/** Ada, with a note that Bo has not. */
test.beforeEach(async ({ page }) => {
  await noPickers(page, "Ada");
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await pick(page, mine);
  if (await replaceQuestion(page).isVisible({ timeout: 3000 }).catch(() => false)) await answerReplace(page);
  await expectStored(page, "Both have this");
  await openExhibit(page);
  await page.locator("[data-plate-id]").first().click();
  await addNote(page, "Ada saw a root");
  await toLibrary(page);
});

test("a colleague's note comes in, mine stays, and Undo takes only theirs out", async ({ page }) => {
  const before = await stored(page);
  await pick(page, theirs);
  await shot(page, "replace");
  await replaceQuestion(page).getByRole("button", { name: "Add it to my library…" }).click();
  await expect(question(page).getByText("New in your library: 1 note.")).toBeVisible();
  await expect(question(page).getByText("You can undo this until you change something, or close or reload the page.")).toBeVisible();
  await shot(page, "question");
  expect(await stored(page)).toEqual(before); // nothing before the button
  await add(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByText(`Added “${FILE}”: 1 note.`)).toBeVisible();
  await expect.poll(() => notes(page)).toEqual(["Ada saw a root", "Bo saw a plant", "Both have this"]);
  await shot(page, "added");
  await undo(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => stored(page)).toEqual(before);
  await expect(undo(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused(); // the button is gone, and the page starts again
  // After a reload it is all still so, and the same file can come again.
  await page.reload();
  await askToAdd(page, theirs);
  await add(page).click();
  await expect.poll(() => notes(page)).toHaveLength(3);
  await pick(page, theirs);
  await replaceQuestion(page).getByRole("button", { name: "Add it to my library…" }).click();
  await expect(question(page).getByText("is in your library already")).toBeVisible();
  await expect(add(page)).toHaveCount(0);
});

test("after a library file is opened, the keyboard starts at the heading of the library", async ({ page }) => {
  await pick(page, theirs);
  await answerReplace(page);
  await expectStored(page, "Bo saw a plant");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("the last text of a section stays, of both people, when the page closed with the cursor in it", async ({ page, browser, baseURL }) => {
  const prose = async (of: Page) => (await stored(of)).flatMap((e: any) => (e.sections ?? []).map((s: any) => s.prose)).sort();
  /** A section with a first text in its history, and more text that the page had not given to it when it went. */
  const write = async (of: Page, title: string) => {
    await openExhibit(of);
    await toNarrative(of);
    await writeSection(of, title, `First words of ${title}.`);
    await expect.poll(() => prose(of)).toContain(`First words of ${title}.`);
    await passageOf(of, 1).click();
    await of.keyboard.press("Control+End");
    await of.keyboard.type(" And the last ones.");
    await of.waitForTimeout(1000);
    await of.reload();
    await expect.poll(() => prose(of)).toEqual([`First words of ${title}. And the last ones.`]);
    await toLibrary(of);
  };
  const bo = await pageWith(browser, baseURL!, "Bo", theirs);
  await write(bo, "Bo");
  const bos = await saved(bo);
  await bo.context().close();
  await write(page, "Ada");
  await askToAdd(page, bos);
  await add(page).click();
  await expect(undo(page)).toBeVisible();
  await expect.poll(() => prose(page)).toEqual(["First words of Ada. And the last ones.", "First words of Bo. And the last ones."]);
  await openExhibit(page);
  await toNarrative(page);
  for (const n of [1, 2]) await expect(passageOf(page, n)).toHaveText(/And the last ones\.$/);
});

test("words that the author took out stay out, for both people, when the page closed with the cursor in the text", async ({ page, browser, baseURL }) => {
  const prose = async (of: Page) => (await stored(of)).flatMap((e: any) => (e.sections ?? []).map((s: any) => s.prose)).sort();
  const PRIVATE = " Told in private.";
  const write = async (of: Page, title: string) => {
    await openExhibit(of);
    await toNarrative(of);
    await writeSection(of, title, `Words of ${title}.`);
    await expect.poll(() => prose(of)).toContain(`Words of ${title}.`);
    await passageOf(of, 1).click();
    await of.keyboard.press("Control+End");
    await of.keyboard.type(PRIVATE);
    await toPage(of, "Notes"); // the history has it now
    await expect.poll(() => prose(of)).toEqual([`Words of ${title}.${PRIVATE}`]);
    await toPage(of, "Narrative");
    await passageOf(of, 1).click();
    await of.keyboard.press("Control+End");
    for (let i = 0; i < PRIVATE.length; i++) await of.keyboard.press("Backspace");
    await of.waitForTimeout(1000);
    await of.reload();
    await expect.poll(() => prose(of)).toEqual([`Words of ${title}.`]);
    await toLibrary(of);
  };
  const bo = await pageWith(browser, baseURL!, "Bo", theirs);
  await write(bo, "Bo");
  const bos = await saved(bo);
  await bo.context().close();
  await write(page, "Ada");
  await askToAdd(page, bos);
  await add(page).click();
  await expect(undo(page)).toBeVisible();
  await expect.poll(() => prose(page)).toEqual(["Words of Ada.", "Words of Bo."]);
});

test("a look at an exhibit of an opened file is no edit; words are one", async ({ page, browser, baseURL }) => {
  const bo = await pageWith(browser, baseURL!, "Bo", theirs);
  await openExhibit(bo);
  await toNarrative(bo);
  await writeSection(bo, "Bo's section", "Words of Bo.");
  await expectStored(bo, "Words of Bo.");
  await toLibrary(bo);
  const bos = await saved(bo);
  await bo.context().close();
  await pick(page, bos);
  await answerReplace(page, "replace");
  const status = page.locator(".safety-state").first();
  await expect(status).toHaveText(/^Saved · file/, { timeout: 30_000 });
  await openExhibit(page);
  const mark = () => page.evaluate(async () => (await (await import("/studio/src/store.ts" as string)).loadLibraryMeta()).exhibits.some((e: any) => e.sectionsFrom));
  await expect.poll(mark).toBe(true);
  await page.waitForTimeout(300);
  await expect(status).toHaveText(/^Saved · file/);
  await toNarrative(page);
  await passageOf(page, 1).click();
  await page.keyboard.type("More. ");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText(/^Not yet in file/);
});

test("a browser that died before the library had the last words of a section shows them at the next start", async ({ page }) => {
  await openExhibit(page);
  await toNarrative(page);
  await writeSection(page, "Opening", "Short.");
  await expectStored(page, "Short.");
  const edit = (put?: string) => page.evaluate(async (put) => {
    const file = await (await (await import("/studio/src/resident-store.ts" as string)).residentProjectDir(false)).getFile("library.json");
    if (put === undefined) return new TextDecoder().decode(await file.readable());
    const w = await file.writable(); await w.write(put); await w.close();
    return "";
  }, put);
  await expect.poll(async () => { const { exhibits } = JSON.parse(await edit()); return exhibits.some((e: any) => e.sectionsFrom?.length === 1 && e.sections?.[0].prose === "Short."); }).toBe(true); // half a second after the history
  const before = await edit();
  await passageOf(page, 1).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" And the rest.");
  await page.keyboard.press("Tab");
  await expectStored(page, "Short. And the rest.");
  await page.waitForTimeout(800);
  await edit(before);
  await page.reload();
  await expect(passageOf(page, 1)).toHaveText("Short. And the rest.");
  await expectStored(page, "Short. And the rest.");
});

test("the question names what goes, and a copy for visitors says why it can't be added", async ({ page, browser, baseURL }) => {
  const bo = await pageWith(browser, baseURL!, "Bo", mine);
  await openExhibit(bo);
  await toPage(bo, "Notes");
  await bo.goBack();
  await bo.locator("[data-plate-id]").first().click();
  await bo.getByText("Both have this").first().click();
  await bo.getByRole("button", { name: /^Delete/ }).first().click();
  await expect.poll(() => notes(bo)).toEqual([]);
  await toLibrary(bo);
  const without = await saved(bo);
  await toLibrary(bo);
  await openExport(bo);
  await bo.locator('[data-export="visitors"]').click();
  const [down] = await Promise.all([bo.waitForEvent("download"), bo.getByRole("dialog").getByRole("button", { name: "Save file" }).click()]);
  const visitors = readFileSync(await down.path());
  await bo.context().close();
  await askToAdd(page, without);
  await expect(question(page).getByText("Your exhibits and items stay. This changes:")).toBeVisible();
  await expect(question(page).getByText(/^The note “Both have this” by you in “.+” goes, because Bo deleted it there\.$/)).toBeVisible();
  await shot(page, "goes");
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await pick(page, visitors, "Add a colleague’s copy…");
  await expect(page.getByText("is a copy for visitors, so Archie can't add it")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

/** As if this person had other titles than the file: `n` items of one exhibit, saved as a file, and then with their own titles. */
async function otherTitles(page: Page, n: number): Promise<Buffer> {
  const titles = (label: string) => page.evaluate(async ([n, label]) => {
    const store = await import("/studio/src/store.ts" as string), meta = await store.loadLibraryMeta();
    const objects = Array.from({ length: n as number }, (_, i) => ({ id: `01KX00000000000000000${String(i).padStart(5, "0")}`, source: `https://127.0.0.1/${i}.jpg`, label: `${label}, ${1000 + i}`, width: 4, height: 3 }));
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits.filter((e: any) => e.slug !== "bills"), { id: "ex-bills", slug: "bills", title: "Bills", objects }] });
  }, [n, label] as const);
  await titles("Bill for the snowfall");
  await page.reload();
  await expect(libraryButton(page)).toBeVisible();
  const file = await saved(page);
  await titles("Bill");
  await page.reload();
  await expect(libraryButton(page)).toBeVisible();
  return file;
}
const titlesNow = async (page: Page): Promise<string[]> => (await stored(page)).find((e: any) => e.slug === "bills").objects.map((o: any) => o.label);

test("a colleague's titles are beside mine, and come where I take them: one, or all; Undo takes them back", async ({ page }) => {
  const file = await otherTitles(page, 25), before = await stored(page);
  await pick(page, file, "Add a colleague’s copy…");
  const ask = question(page), first = ask.getByRole("group", { name: "“Bill, 1000”: title" });
  await expect(ask.getByText("25 details are not the same in the two libraries.")).toBeVisible();
  await expect(first.getByRole("radio", { name: "Yours Bill, 1000" })).toBeChecked();
  await expect(add(page)).toBeDisabled(); // nothing else comes
  await first.getByText("Bill for the snowfall, 1000").click();
  await expect(ask.getByText("You take 1. Yours stay for the other 24.")).toBeVisible();
  await shot(page, "titles");
  await add(page).click();
  await expect(page.getByText(`Added “${FILE}”: 1 of its details in place of yours.`)).toBeVisible();
  expect((await titlesNow(page)).slice(0, 2)).toEqual(["Bill for the snowfall, 1000", "Bill, 1001"]);
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(before);
  // All at once: one act, by keyboard.
  await pick(page, file, "Add a colleague’s copy…");
  await ask.getByRole("checkbox", { name: `Take all 25 from “${FILE}”` }).press("Space");
  await expect(first.getByRole("radio", { name: /^Theirs/ })).toBeChecked();
  await add(page).click();
  await expect(ask).toHaveCount(0);
  expect((await titlesNow(page)).every((t) => t.startsWith("Bill for the snowfall"))).toBe(true);
});

test("another address is told, the other order comes when I take it, and Undo takes it back", async ({ page }) => {
  const bills = async (slug: string, order: number[]) => {
    await page.evaluate(async ([slug, order]) => {
      const store = await import("/studio/src/store.ts" as string), meta = await store.loadLibraryMeta();
      const objects = order.map((i) => ({ id: `01KX0000000000000000000${i}00`, source: `https://127.0.0.1/${i}.jpg`, label: `Bill ${i}`, width: 4, height: 3 }));
      await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits.filter((e: any) => e.id !== "ex-bills"), { id: "ex-bills", slug, title: "Bills", objects }] });
    }, [slug, order] as const);
    await page.reload();
    await expect(libraryButton(page)).toBeVisible();
  };
  await bills("invoices", [3, 1, 2]);
  const file = await saved(page);
  await bills("bills", [1, 2, 3]);
  const before = await stored(page), ask = question(page);
  expect(await titlesNow(page)).toEqual(["Bill 1", "Bill 2", "Bill 3"]);
  await pick(page, file, "Add a colleague’s copy…");
  await expect(ask.getByText("The address of “Bills” is “invoices” there, and “bills” here. Yours stays. When both of you publish it, each website has it at another address.")).toBeVisible();
  await expect(ask.getByText("The items of “Bills” are in another order there. Yours stays.")).toBeVisible();
  await expect(add(page)).toBeDisabled(); // nothing else comes
  await ask.getByLabel("Take their order").check();
  await add(page).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => titlesNow(page)).toEqual(["Bill 3", "Bill 1", "Bill 2"]); // at my address
  expect((await stored(page)).map((e: any) => e.slug)).toEqual(before.map((e: any) => e.slug));
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(before);
});

test("a screen reader is told what the join changes, and until when it can be undone", async ({ page }) => {
  await page.goto("/studio/");
  await expect(libraryButton(page)).toBeVisible();
  const news = await listen(page);
  await askToAdd(page, theirs);
  const told = (await news()).join(" ");
  expect(told).toContain("Your exhibits and items stay. This changes:");
  expect(told).toContain("1 note");
  expect(told).toContain("You can undo this until you change something, or close or reload the page.");
  await expect(add(page)).toHaveAccessibleDescription(/^You can undo this until/);
});

test("after the first change the Undo says that it is over, and names the copy", async ({ page }) => {
  await askToAdd(page, theirs);
  const [down] = await Promise.all([page.waitForEvent("download"), question(page).getByRole("button", { name: "Save a copy first…" }).click()]);
  const name = down.suggestedFilename();
  await expect(question(page).getByText(`Your library is saved in “${name}”.`)).toBeVisible();
  await shot(page, "copy-saved");
  await add(page).click();
  await expect(undo(page)).toBeVisible();
  // To look at it is no change.
  await openExhibit(page);
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByText("Bo saw a plant").first()).toBeVisible();
  await toLibrary(page);
  await expect(undo(page)).toBeVisible();
  await openExhibit(page);
  await page.locator("[data-plate-id]").first().click();
  await addNote(page, "Ada goes on");
  await expect(page.getByText("can't undo that any more").first()).toContainText(name);
  await shot(page, "over");
  // The copy is the library from before.
  const copy = readFileSync(await down.path());
  await toLibrary(page);
  await expect(page.getByText(/^Added “/)).toHaveCount(0);
  await pick(page, copy);
  await answerReplace(page);
  await expect.poll(() => notes(page)).toEqual(["Ada saw a root", "Both have this"]);
});

test("a tab that lost the library while the question was open adds nothing", async ({ page }) => {
  await askToAdd(page, theirs);
  const other = await page.context().newPage(), take = other.getByRole("button", { name: "Take over editing" });
  await other.goto("/studio/");
  await take.click();
  await expect(take).toHaveCount(0);
  await page.bringToFront();
  await expect(page.getByText("You can only read here.")).toBeVisible();
  const before = await stored(page);
  await add(page).click();
  await expect(question(page).getByRole("alert")).toBeInViewport({ ratio: 1 });
  await shot(page, "taken-over");
  expect(await stored(page)).toEqual(before);
});

for (const [file, comes] of [["joining.json", false], ["library.json", true]] as const) test(`another tab takes over while the join writes ${file}: the library there is whole`, async ({ page }) => {
  const before = await notes(page);
  await askToAdd(page, theirs);
  const other = await page.context().newPage(), take = other.getByRole("button", { name: "Take over editing" });
  await other.goto("/studio/");
  await expect(take).toBeVisible();
  await page.evaluate((file) => {
    const files = FileSystemFileHandle.prototype as any, write = files.createWritable;
    files.createWritable = async function (...of: unknown[]) {
      if (this.name.startsWith(file)) { (window as any).joins = true; await new Promise((go) => setTimeout(go, 4000)); }
      return write.apply(this, of);
    };
  }, file);
  await add(page).click();
  await page.waitForFunction(() => (window as any).joins);
  await take.click();
  await expect(libraryButton(other)).toBeVisible({ timeout: 30_000 });
  await expect(take).toHaveCount(0);
  const whole = [...before, ...(comes ? ["Bo saw a plant"] : [])].sort();
  const records = () => readStored(() => other.evaluate(async () => { const names: string[] = []; for await (const e of (await (await import("/studio/src/resident-store.ts" as string)).residentProjectDir(false)).entries()) names.push(e.name); return names.filter((n) => n.startsWith("joining") && !n.endsWith(".crswap")); }));
  await expect.poll(async () => [await notes(other), await records()]).toEqual([whole, []]);
  await expect(page.getByText("You can only read here.")).toBeVisible();
  await page.waitForTimeout(4500); // the write that waited is refused, and nothing comes after it
  expect([await notes(other), await records()]).toEqual([whole, []]);
  await shot(page, `lost-${file}`);
});

test("a start that cannot end a join opens nothing, and gives the library as a file", async ({ page }) => {
  const before = await notes(page);
  await page.evaluate(async () => {
    const project = await (await import("/studio/src/resident-store.ts" as string)).residentProjectDir(false);
    const w = await (await project.getFile("joining-media.json", { create: true })).writable();
    await w.write("[]"); await w.close();
  });
  await page.addInitScript(() => {
    const remove = FileSystemDirectoryHandle.prototype.removeEntry;
    FileSystemDirectoryHandle.prototype.removeEntry = async function (name, o) {
      if (name === "joining-media.json" && !sessionStorage.getItem("space")) throw new DOMException("full", "QuotaExceededError");
      return remove.call(this, name, o);
    };
  });
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Nothing is lost." })).toBeVisible();
  await expect(libraryButton(page)).toHaveCount(0);
  await shot(page, "cannot-end");
  const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save the library as a file" }).click()]);
  await expect(page.getByRole("status").filter({ hasText: down.suggestedFilename() })).toBeVisible();
  await shot(page, "cannot-end-saved");
  await page.evaluate(() => sessionStorage.setItem("space", "yes"));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(libraryButton(page)).toBeVisible({ timeout: 20_000 });
  expect(await notes(page)).toEqual(before);
});

test("a linked folder gets what came, and loses it again with the Undo; a folder can be added too", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL: baseURL! })).newPage();
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Ada");
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pick ?? "chosen", { create: true });
  });
  /** Every file in the linked folder, with its size. The dates of a save are not looked at. */
  const inFolder = () => readStored(() => page.evaluate(async () => {
    const all: string[] = [], walk = async (dir: any, at: string): Promise<void> => {
      for await (const [name, h] of dir.entries()) if (h.kind === "directory") await walk(h, `${at}${name}/`); else if (/\/assets|\/history\/$/.test(at)) all.push(`${at}${name} ${(await h.getFile()).size}`);
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("chosen"), "");
    return all.sort();
  }));
  await openLocalArticle(page);
  await addNote(page, "Hers");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
  await toLibrary(page);
  const before = await stored(page), folder = await inFolder();
  await askToAdd(page, theirs);
  await expect(question(page).getByText("New in your library: 1 exhibit, 5 items and 2 notes.")).toBeVisible();
  await add(page).click();
  await expect.poll(async () => (await inFolder()).length, { timeout: 60_000 }).toBe(folder.length * 2 + 1); // the same files, and one note more
  await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
  expect(await notes(page)).toEqual(expect.arrayContaining(["Hers", "Bo saw a plant"]));
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(before);
  await expect.poll(inFolder, { timeout: 60_000 }).toEqual(folder);
  await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });

  // Another folder, with a copy of this library.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(), copy = async (from: any, to: any): Promise<void> => {
      for await (const [name, h] of from.entries()) {
        if (h.kind === "directory") { await copy(h, await to.getDirectoryHandle(name, { create: true })); continue; }
        const w = await (await to.getFileHandle(name, { create: true })).createWritable();
        await w.write(await h.getFile()); await w.close();
      }
    };
    await copy(await root.getDirectoryHandle("chosen"), await root.getDirectoryHandle("Bo's copy", { create: true }));
    (window as any).pick = "Bo's copy";
  });
  await libraryMenu(page, "Open a library folder…");
  await replaceQuestion(page).getByRole("button", { name: "Add it to my library…" }).click();
  await expect(question(page).getByText("is in your library already")).toBeVisible();
  await page.context().close();
});

test("while the linked folder still gets a change, the question waits and goes on by itself; Cancel stops it", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL: baseURL! })).newPage();
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Ada"));
  await page.addInitScript(folderOnSlowDisk);
  await openLocalArticle(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
  await slow(page, true);
  await addNote(page, "Hers");
  await toPage(page, "Items");
  await page.evaluate(() => { location.hash = "#/"; });
  await expect(libraryButton(page)).toBeVisible();
  await folderWaits(page);
  const waits = question(page).getByText("This goes on by itself");
  await pick(page, theirs, "Add a colleague’s copy…");
  await expect(waits).toBeVisible();
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await expect(question(page)).toHaveCount(0);
  await pick(page, theirs, "Add a colleague’s copy…");
  await expect(waits).toBeVisible();
  await slow(page, false);
  await expect(question(page).getByText("This changes:")).toBeVisible({ timeout: 30_000 });
  await add(page).click();
  await expect(page.getByText(`Added “${FILE}”`)).toBeVisible();
  await undo(page).click(); // at once: the folder still gets what came
  await expect.poll(() => notes(page), { timeout: 60_000 }).toEqual(["Hers"]);
  await page.context().close();
});

test("a linked folder does not keep the notes and the sections of a colleague after the Undo", async ({ browser, baseURL }) => {
  const page = await (await browser.newContext({ baseURL: baseURL! })).newPage();
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Ada");
    delete (window as any).showSaveFilePicker; // the copy for Bo is a download
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("chosen", { create: true });
  });
  const histories = () => readStored(() => page.evaluate(async () => {
    const all: string[] = [], walk = async (dir: any, at: string): Promise<void> => { for await (const [name, h] of dir.entries()) if (h.kind === "directory") await walk(h, `${at}${name}/`); else if (at.endsWith("/history/")) all.push(at + name); };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("chosen"), "");
    return all.sort();
  }));
  const isSaved = () => expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
  await openLocalArticle(page);
  await addNote(page, "Both have this");
  await page.keyboard.press("Control+s");
  await isSaved();
  await toLibrary(page);
  await openExport(page);
  await page.locator('[data-export="zip"]').click();
  const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save copy" }).click()]);
  await page.getByRole("dialog").getByRole("button", { name: "Done", exact: true }).click();
  const bo = await pageWith(browser, baseURL!, "Bo", readFileSync(await down.path()));
  await openExhibit(bo);
  await toNarrative(bo);
  await writeSection(bo, "Bo's section", "Private to Bo");
  await toPage(bo, "Items");
  await bo.locator("[data-plate-id]").first().click();
  await addNote(bo, "Bo saw a plant");
  await toLibrary(bo);
  const bos = await saved(bo);
  await bo.context().close();

  await toLibrary(page);
  await isSaved();
  const before = await histories();
  await askToAdd(page, bos);
  await add(page).click();
  await expect.poll(async () => (await histories()).length, { timeout: 60_000 }).toBe(before.length + 3); // a note, a section, and the index of the sections
  await isSaved();
  await undo(page).click();
  await expect.poll(histories, { timeout: 60_000 }).toEqual(before);
  await isSaved();
  await page.context().close();
});

test("two people without a name changed one note: Review says which version came from the file", async ({ browser, baseURL }) => {
  const change = async (page: Page, text: string) => {
    await openExhibit(page);
    await page.locator("[data-plate-id]").first().click();
    await page.locator("button[data-note-id]").first().click();
    const editor = page.locator(".note-editor-region");
    await editor.getByRole("textbox").first().fill(text);
    await editor.getByRole("button", { name: "Done" }).click();
    await expectStored(page, text);
  };
  const friend = await pageWith(browser, baseURL!, "", mine);
  await change(friend, "The mill, says the friend");
  const sent = await saved(friend);
  await friend.context().close();

  const page = await pageWith(browser, baseURL!, "", mine);
  await change(page, "The mill, I think");
  await toLibrary(page);
  await askToAdd(page, sent);
  await add(page).click();
  await expect(question(page)).toHaveCount(0);
  await page.reload(); // it is still known the next day
  await openExhibit(page);
  await page.getByRole("button", { name: "Review", exact: true }).first().click();
  const versions = page.getByRole("dialog", { name: "This note has two versions" }).getByRole("region");
  await expect(versions).toHaveCount(2);
  await expect(versions.nth(0)).toContainText("Already in your library");
  await expect(versions.nth(0)).toContainText("The mill, I think");
  await expect(versions.nth(1)).toContainText(`From the file “${FILE}”`);
  await expect(versions.nth(1)).toContainText("The mill, says the friend");
  await versions.nth(1).getByRole("button", { name: "Keep this version" }).click();
  await expect(page.getByText("Kept the version of the note from the file.")).toBeVisible();
  await page.context().close();
});

test.describe("a note that a third person deleted", () => {
  // Bo wrote "Bo saw a plant". Cem has Bo's copy and deletes that note; Ada adds both files, in either order.
  let cems: Buffer;
  const NOTE = "Bo saw a plant";
  test.beforeAll(async ({ browser, baseURL }) => {
    const cem = await pageWith(browser, baseURL!, "Cem", theirs);
    await openExhibit(cem);
    await cem.locator("[data-plate-id]").first().click();
    await cem.getByText(NOTE).first().click();
    await cem.getByRole("button", { name: /^Delete/ }).first().click();
    await expect.poll(() => notes(cem)).toEqual(["Both have this"]);
    cems = await saved(cem);
    await cem.context().close();
  });
  const after = (page: Page) => notes(page).then((all) => all.includes(NOTE));

  for (const again of [1, 2]) test(`Cem's file, then Bo's: each says so, and the note comes when Ada asks, with Undo (${again})`, async ({ page }) => {
    await askToAdd(page, cems);
    await expect(question(page).getByText(`The note “${NOTE}” by Bo in “voynich” does not come, because Cem deleted it.`)).toBeVisible();
    await expect(question(page).getByLabel("Bring it back")).not.toBeChecked();
    await add(page).click();
    await expect(question(page)).toHaveCount(0);
    expect(await after(page)).toBe(false);
    const before = await stored(page);
    await pick(page, theirs, "Add a colleague’s copy…");
    await expect(question(page).getByText(`The note “${NOTE}” by Bo in “voynich” does not come, because Cem deleted it.`)).toBeVisible();
    await expect(question(page).getByText("already")).toHaveCount(0);
    await expect(add(page)).toBeDisabled();
    await question(page).getByLabel("Bring it back").check();
    await add(page).click();
    await expect(page.getByText(`Added “${FILE}”: 1 kept note.`)).toBeVisible();
    await expect.poll(() => after(page)).toBe(true);
    await undo(page).click();
    await expect.poll(() => stored(page)).toEqual(before);
  });
  for (const again of [1, 2]) test(`Bo's file, then Cem's: the note goes, unless Ada keeps it, and it stays then (${again})`, async ({ page }) => {
    await askToAdd(page, theirs);
    await expect(question(page).getByText("New in your library: 1 note. The note is by Bo.")).toBeVisible();
    await add(page).click();
    await expect.poll(() => after(page)).toBe(true);
    await askToAdd(page, cems);
    await expect(question(page).getByText(`The note “${NOTE}” by Bo in “voynich” goes, because Cem deleted it there.`)).toBeVisible();
    if (again === 2) await question(page).getByLabel("Keep it").check();
    await add(page).click();
    await expect(question(page)).toHaveCount(0);
    await expect.poll(() => after(page)).toBe(again === 2);
    if (again === 1) return;
    await pick(page, cems, "Add a colleague’s copy…");
    await expect(question(page).getByText("is in your library already")).toBeVisible();
  });
  for (const again of [1, 2]) test(`Cem deleted it and Bo kept it: Cem reads that it comes back, and can leave it out (${again})`, async ({ browser, baseURL }) => {
    const bo = await pageWith(browser, baseURL!, "Bo", theirs);
    await askToAdd(bo, cems);
    await question(bo).getByLabel("Keep it").check();
    await add(bo).click();
    await expect(bo.getByText(`Added “${FILE}”: 1 kept note.`)).toBeVisible();
    const kept = await saved(bo);
    await bo.context().close();

    const cem = await pageWith(browser, baseURL!, "Cem", cems);
    await askToAdd(cem, kept);
    await expect(question(cem).getByRole("list", { name: "What changes" }).getByText(`The note “${NOTE}” by Bo in “voynich” comes back: you deleted it, and it was kept there.`)).toBeVisible();
    await expect(question(cem).getByText(/^The last change in this copy is from .*\d{4}\.$/)).toBeVisible();
    if (again === 2) await question(cem).getByLabel("Leave it out").check();
    await add(cem).click();
    await expect(cem.getByText(again === 2 ? `Added “${FILE}”. 1 note is left out.` : `Added “${FILE}”. 1 note came back.`)).toBeVisible();
    await expect.poll(() => after(cem)).toBe(again === 1);
    if (again === 1) { await undo(cem).click(); await expect.poll(() => after(cem)).toBe(false); }
    else {
      await pick(cem, kept, "Add a colleague’s copy…");
      await expect(question(cem).getByText(`does not come, because you deleted it.`)).toBeVisible();
    }
    await cem.context().close();
  });
});
