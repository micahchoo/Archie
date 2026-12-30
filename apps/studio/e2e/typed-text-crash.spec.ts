// Words in a field when the page dies without a word of its own: a tab that crashes, or a desktop window that
// closes. The crash is real. When the words go to the file, and what a start does with each kind of field, is in
// typing-draft.test.ts and typing-return.test.ts.
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { passageOf, sections, titleOf, toNarrative } from "./narrative-page.js";
import { CORE_URL } from "./persisted-targets.js";
import { readStored } from "./stored-text.js";

test.setTimeout(60_000);
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
  });
});

const status = (page: Page) => page.locator(".safety-state");
const editor = (page: Page) => page.locator(".note-editor-region");
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this item" });
const lost = (page: Page) => page.getByText(/^Words you typed before Archie closed/);
const file = (page: Page) => page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
  return dir.getFileHandle("typing.json").then((f) => f.getFile()).then((f) => f.text()).catch(() => null); // it can go between the two
});
/** The revisions of all notes on the exhibit in view, oldest first. */
const revisions = (page: Page): Promise<{ deleted?: boolean }[]> => readStored(() => page.evaluate(async ([slug, coreUrl]) => {
  const store = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl!);
  return JSON.parse(JSON.stringify((await AnnotationSession.load(await store.openExhibitAnnotationsDir(slug), "verifier")).entries));
}, [new URL(page.url()).hash.split("/")[1]!, CORE_URL]));

async function crash(page: Page): Promise<void> {
  const gone = page.waitForEvent("crash");
  void page.goto("chrome://kill").catch(() => {}); // no event reaches the page. Page.crash does the same, but the system may take 45 s for its dump
  await gone;
  await page.close(); // a crashed tab holds the writer role until then
}
async function startAgain(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  await expect(status(page)).toBeVisible();
  return page;
}
/** Type at the end of a field and stay in it, until the page says that this device has the words. */
async function typeInto(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.press("Control+End");
  await field.pressSequentially(text);
  await expect(field).toBeFocused();
  await expect(status(field.page())).toHaveText("Only in this browser, not in a file");
}
const openNote = async (page: Page) => { if (await editor(page).count() === 0) await notes(page).locator(".note-opt").first().click(); return editor(page).getByRole("textbox").first(); };
const readingField = (name: string) => async (page: Page) => { if (await page.getByRole("dialog").count() === 0) await page.getByRole("button", { name: /Manage readings/i }).click(); return page.getByRole("textbox", { name, exact: true }); };

async function addReading(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Manage readings" }).or(page.getByRole("button", { name: /NEW READING/i })).first().click();
  await page.getByRole("textbox", { name: "New reading" }).fill("Colour");
  await page.getByRole("dialog").getByRole("button", { name: /Add/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
}

test("a tab that crashes while a field is in use: the next start has the words in every kind of field", async ({ page: first, context }) => {
  let page = first;
  await openLocalArticle(page);
  const item = page.url();
  // The first section is stored with its first words, so there is nothing yet that the words belong to.
  await toNarrative(page);
  const narrative = page.url();
  await typeInto(passageOf(page, 1), "The first words, with ");
  await page.evaluate(() => document.execCommand("insertHTML", false, `<a data-ref="archie:other" href="archie:other">a link</a>`));
  await expect(status(page)).toHaveText(/^Saving… · this browser/);
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  await crash(page);
  page = await startAgain(context, narrative);
  await expect(sections(page)).toHaveCount(1);
  await expect(passageOf(page, 1)).toHaveText("The first words, with a link");
  await expect(passageOf(page, 1).locator("a")).toHaveAttribute("data-ref", "archie:other");
  await typeInto(titleOf(page, 1), "A title");
  await crash(page);
  page = await startAgain(context, narrative);
  await expect(titleOf(page, 1)).toHaveValue("A title");
  await expect(passageOf(page, 1)).toHaveText("The first words, with a link"); // from the section history too, which the first start wrote

  await page.goto(item);
  await addReading(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editor(page).getByRole("textbox").first().fill("A note");
  await editor(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => JSON.stringify(await revisions(page))).toContain("A note");
  const before = (await revisions(page)).length;

  const fields: [name: string, open: (page: Page) => Promise<Locator>][] = [
    ["comment", openNote],
    ["tags", async (p) => { await openNote(p); return editor(p).getByRole("textbox", { name: /Tags/ }); }],
    ["item name", async (p) => p.getByRole("textbox", { name: "Item name" })],
    ["reading name", readingField("Name")],
    ["wall text", readingField("Wall text")],
  ];
  for (const [name, open] of fields) {
    await typeInto(await open(page), ` ${name}`);
    if (name === "tags") await page.keyboard.press("Tab"); // the edit is made, and not stored yet
    await crash(page);
    page = await startAgain(context, item);
    const field = await open(page);
    await expect(field, name).toHaveValue(new RegExp(`${name}$`));
    expect(await field.inputValue(), name).not.toMatch(new RegExp(`${name}.*${name}`));
  }
  expect(await revisions(page)).toHaveLength(before + 2); // one for the comment, one for the tags
  await expect(lost(page)).toHaveCount(0);
  await expect.poll(() => file(page)).toBeNull();

  await page.goto("about:blank");
  await page.goto(item);
  const comment = await openNote(page);
  await typeInto(comment, " of a note that goes");
  await editor(page).getByRole("button", { name: /Delete/ }).click();
  await expect.poll(async () => (await revisions(page)).at(-1)!.deleted).toBe(true);
  await crash(page);
  page = await startAgain(context, item);
  await expect(notes(page).locator(".note-opt")).toHaveCount(0);
  await expect(lost(page)).toHaveCount(0);
});

test("Undo and Redo of a later edit keep the words that came back, and words that were undone do not come back", async ({ page: first, context }) => {
  let page = first;
  await openLocalArticle(page);
  const item = page.url();
  const history = (name: "Undo" | "Redo") => page.getByRole("button", { name: `${name} note change` });
  /** The live notes as they are stored: the last revision of each. */
  const stored = async () => JSON.stringify((await revisions(page)).at(-1));
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editor(page).getByRole("textbox").first().fill("A note");
  await editor(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(stored).toContain("A note");
  await typeInto(await openNote(page), " that came back");
  await crash(page);
  page = await startAgain(context, item);
  let comment = await openNote(page);
  await expect(comment).toHaveValue("A note that came back");
  await expect(history("Undo")).toBeDisabled(); // the return is no act of this visit
  await expect.poll(stored).toContain("A note that came back");

  await comment.fill("A later edit");
  await comment.blur();
  await expect.poll(stored).toContain("A later edit");
  await history("Undo").click();
  await expect.poll(stored).toContain("A note that came back");
  await history("Redo").click();
  await expect.poll(stored).toContain("A later edit");
  await history("Undo").click();
  await expect.poll(stored).toContain("A note that came back");
  await expect(history("Undo")).toBeDisabled();

  await typeInto(comment, ", with words to undo");
  await comment.blur();
  await history("Undo").click();
  await expect(comment).toHaveValue("A note that came back");
  await expect.poll(() => file(page)).toBeNull(); // the words are in the notes that are stored, and taken back there
  expect(await stored()).not.toContain("words to undo");
  expect(JSON.stringify(await revisions(page))).toContain("words to undo");
  await crash(page);
  page = await startAgain(context, item);
  comment = await openNote(page);
  await expect(comment).toHaveValue("A note that came back");
  await expect(lost(page)).toHaveCount(0);
});

test("words that Undo took back stay away when the page goes at once; typed again after it, they come back", async ({ page: first, context }) => {
  test.setTimeout(120_000);
  let page = first;
  await openLocalArticle(page);
  const item = page.url();
  const label = (p: Page) => p.getByRole("textbox", { name: "Item name" });
  const name = await label(page).inputValue();
  await page.getByRole("button", { name: /Whole image/ }).click();
  let comment = editor(page).getByRole("textbox").first();
  await comment.fill("One");
  await comment.blur();
  await expect.poll(async () => JSON.stringify(await revisions(page))).toContain("One");
  await expect.poll(() => file(page)).toBeNull();
  const ends = {
    "a reload": () => page.reload(),
    "a close": async () => { await page.close({ runBeforeUnload: true }); page = await context.newPage(); await page.goto(item); },
    "a crash": async () => { await expect.poll(() => status(page).textContent(), { intervals: [10] }).toMatch(/^Only in this browser/); await crash(page); page = await context.newPage(); await page.goto(item); },
  };
  for (const [end, go] of Object.entries(ends)) {
    await comment.click();
    await comment.press("Control+End");
    await comment.pressSequentially(" wrong", { delay: 20 });
    await comment.blur(); // nothing can be undone after a start until the field is left
    await page.getByRole("button", { name: "Undo note change" }).click();
    await expect(comment).toHaveValue("One");
    await go();
    await expect(status(page)).toHaveText(/^Only in this browser/);
    comment = await openNote(page);
    await expect(comment, end).toHaveValue("One");
    await expect(lost(page), end).toHaveCount(0);
  }
  await label(page).click();
  await label(page).press("Control+End");
  await label(page).pressSequentially(" wrong");
  await label(page).blur();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(label(page)).toHaveValue(name);
  await page.reload();
  await expect(status(page)).toHaveText(/^Only in this browser/);
  await expect(label(page)).toHaveValue(name);

  comment = await openNote(page);
  await typeInto(comment, " wrong");
  await comment.blur();
  await page.getByRole("button", { name: "Undo note change" }).click();
  await expect(comment).toHaveValue("One");
  await typeInto(comment, " wrong");
  await crash(page);
  page = await startAgain(context, item);
  await expect(await openNote(page)).toHaveValue("One wrong");
});

test("words whose text was changed since are shown until the person copies them", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openLocalArticle(page);
  await page.evaluate(async () => {
    const { exhibits: [ex] } = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta().then((m: any) => ({ exhibits: m.exhibits.filter((e: any) => e.seedVersion === undefined) }));
    const o = ex.objects[0], dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
    const w = await (await dir.getFileHandle("typing.json", { create: true })).createWritable();
    await w.write(JSON.stringify([{ slug: ex.slug, item: o.id, field: `item ${o.id} label`, over: ["An old name"], text: "Typed over it" }]));
    await w.close();
  });
  const label = await page.getByRole("textbox", { name: "Item name" }).inputValue();
  for (let start = 0; start < 2; start++) {
    await page.reload();
    await expect(lost(page)).toHaveText("Words you typed before Archie closed could not go back to their place: “Typed over it”");
    await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue(label);
  }
  await typeInto(page.getByRole("textbox", { name: "Item name" }), " 2"); // new words do not take their place
  expect(JSON.parse((await file(page))!)).toHaveLength(2);
  await page.getByRole("button", { name: "Copy the words" }).click();
  await expect(lost(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Typed over it");
  await page.keyboard.press("Tab");
  await expect.poll(() => file(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue(`${label} 2`);
  await expect(lost(page)).toHaveCount(0);
});

test("a second tab leaves the words alone until it may write, and has them once then", async ({ page: a, context }) => {
  await openLocalArticle(a);
  await a.getByRole("button", { name: /Whole image/ }).click();
  await editor(a).getByRole("textbox").first().fill("Start");
  await a.keyboard.press("Tab");
  await expect.poll(async () => JSON.stringify(await revisions(a))).toContain("Start");
  const before = (await revisions(a)).length;
  await typeInto(editor(a).getByRole("textbox").first(), " in the first tab");
  const b = await startAgain(context, a.url());
  await expect(b.getByRole("button", { name: "Take over editing" })).toBeVisible();
  expect(await file(b)).toContain("Start in the first tab");
  await crash(a);
  await expect(b.getByRole("button", { name: "Take over editing" })).toHaveCount(0); // it started again, as the one that may write
  await expect(await openNote(b)).toHaveValue("Start in the first tab");
  await expect.poll(async () => (await revisions(b)).length).toBe(before + 1);
});

test("the status says where the words in a field are; a word that is being composed waits; one Undo takes all of it", async ({ page }) => {
  await openLocalArticle(page);
  await page.keyboard.press("Control+s");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
  await page.getByRole("button", { name: /Whole image/ }).click();
  const comment = editor(page).getByRole("textbox").first();
  await comment.fill("Start");
  await page.keyboard.press("Tab");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
  const before = (await revisions(page)).length;

  await comment.press("Control+End");
  await comment.pressSequentially(" one");
  await expect(status(page)).toHaveText(/^Saving… · this browser/);
  await expect(status(page)).toHaveText(/^Not yet in folder/);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: " か", selectionStart: 2, selectionEnd: 2 });
  await page.waitForTimeout(2500); // longer than any write waits
  await expect(status(page)).toHaveText(/^Saving…/);
  expect(await file(page)).toContain("Start one\"");
  await cdp.send("Input.insertText", { text: " 書" });
  await expect(status(page)).toHaveText(/^Not yet in folder/);
  expect(await file(page)).toContain("Start one 書");
  expect(await revisions(page)).toHaveLength(before);

  await page.keyboard.press("Control+s"); // takes the words, and leaves the person in the field
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
  await expect(comment).toBeFocused();
  expect(await revisions(page)).toHaveLength(before + 1);
  await editor(page).getByRole("button", { name: "Done" }).click();
  await page.keyboard.press("Control+z");
  await expect(await openNote(page)).toHaveValue("Start");

  await page.locator(".mrow input.value").first().fill("A value"); // it is given at each key
  await expect(status(page)).not.toHaveText(/^Not saved yet/);
  await page.getByRole("button", { name: "Add a field" }).click();
  const search = page.getByRole("combobox", { name: "Search metadata fields" });
  await search.pressSequentially("dat"); // no words of the library
  await expect(search).toHaveValue("dat");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: /Rename field/ }).click();
  await page.getByRole("textbox", { name: "Field name" }).fill("Another");
  await expect(status(page)).toHaveText("Not saved yet");
  await page.keyboard.press("Tab");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 60_000 });
});

test("a normal close after a correction says nothing; an erased letter, Escape and a missing part of Archie leave a true status", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editor(page).getByRole("textbox").first().fill("Start");
  await editor(page).getByRole("button", { name: "Done" }).click();
  const label = page.getByRole("textbox", { name: "Item name" });
  for (const open of [openNote, async () => label]) {
    const field = await open(page), was = await field.inputValue();
    await typeInto(field, " wiht");
    for (const key of ["Backspace", "Backspace", "t", "h"]) await page.keyboard.press(key);
    await page.reload();
    await expect(await open(page)).toHaveValue(`${was} with`);
    await expect.poll(() => file(page)).toBeNull();
    await expect(lost(page)).toHaveCount(0);
  }

  await typeInto(label, "a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Tab");
  await expect.poll(() => file(page)).toBeNull();
  await addReading(page);
  await (await readingField("Wall text")(page)).pressSequentially("Words");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  await expect.poll(() => file(page)).toBeNull();
  expect(errors).toEqual([]);

  await page.route(/typing-keep/, (route) => route.abort());
  await page.reload();
  await (await openNote(page)).press("End");
  await page.keyboard.type("!");
  await expect(status(page)).toHaveText("Not saved yet");
  await page.keyboard.press("Tab");
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
});

test("the tab crashes just after a section was left, before the library has it: all its words are there", async ({ page: first, context }) => {
  let page = first;
  await openLocalArticle(page);
  await toNarrative(page);
  const narrative = page.url();
  await typeInto(passageOf(page, 1), "One.");
  await page.keyboard.press("Tab");
  await expect.poll(() => file(page)).toBeNull();
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (this: FileSystemFileHandle, ...args) {
      if (this.name.startsWith("library") || (this.name === "typing.json" && (window as any).noMore)) return new Promise(() => {}); // the kill comes first
      return open.apply(this, args);
    };
  });
  await passageOf(page, 1).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Two thr");
  await expect.poll(() => file(page)).toContain("Two thr");
  await page.evaluate(() => { (window as any).noMore = true; });
  await page.keyboard.type("ee four.");
  await page.keyboard.press("Tab");
  await expect.poll(() => readStored(() => page.evaluate(async () => {
    const walk = async (dir: any): Promise<string> => { let all = ""; for await (const e of dir.values()) all += e.kind === "directory" ? await walk(e) : dir.name === "history" ? await e.getFile().then((f: File) => f.text()).catch(() => "") : ""; return all; }; // one that is being written cannot be read: the next look has it
    return walk(await navigator.storage.getDirectory());
  }))).toContain("Two three four.");
  await page.evaluate(() => localStorage.removeItem("archie.typed")); // a killed browser had not written it to the disk
  await crash(page);
  page = await startAgain(context, narrative);
  await expect(passageOf(page, 1)).toHaveText("One. Two three four.");
  await expect(lost(page)).toHaveCount(0);
});

// The section history can have a version after the one that library.json names, and the words that a start puts into
// library.json can be newer still. So a later version alone does not say that they are old.
test("the library cannot be stored, a section is left and written in again, and the tab crashes: the last words are there", async ({ page: first, context }) => {
  let page = first;
  await openLocalArticle(page);
  await toNarrative(page);
  const narrative = page.url();
  await typeInto(passageOf(page, 1), "One.");
  await page.keyboard.press("Tab");
  await expect.poll(() => file(page)).toBeNull(); // the library has it
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (this: FileSystemFileHandle, ...args) {
      return this.name.startsWith("library") ? Promise.reject(new DOMException("full", "QuotaExceededError")) : open.apply(this, args);
    };
  });
  await passageOf(page, 1).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Two.");
  await page.keyboard.press("Tab"); // a version of the history
  await passageOf(page, 1).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Three.");
  await expect.poll(() => file(page)).toContain("Three.");
  await crash(page);
  page = await startAgain(context, narrative);
  await expect(passageOf(page, 1)).toHaveText("One. Two. Three.");
});
