// Text that an author typed, in a field that still has the focus, when the thing it belongs to goes away.
// Notes, sections and names give their text on `change`, which a browser sends only when the field loses the
// focus. A drive that clicks or presses Tab first cannot see the loss, so nothing here takes the focus away.
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { CORE_URL } from "./persisted-targets.js";
import { expectStored, readStored } from "./stored-text.js";
import { answerReplace } from "./replace-answer.js";
import { passageOf, titleOf, toNarrative, writeSection } from "./narrative-page.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // a save is then a file
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
  });
});

const editor = (page: Page) => page.locator(".note-editor-region");
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this item" });
const slugOf = (page: Page) => new URL(page.url()).hash.split("/")[1]!;
const itemOf = (page: Page) => new URL(page.url()).hash.split("/")[3]!;
const goTo = (page: Page, place: string) => page.evaluate((p) => { location.hash = p; }, `#/${place}`);

/** What is stored for one item: its own record, the exhibit's sections and readings, and the notes. */
const storedFor = (page: Page, slug: string, item: string) => readStored(() => page.evaluate(async ([slug, item, coreUrl]) => {
  const store = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl!);
  const { objects, ...exhibit } = (await store.loadLibraryMeta()).exhibits.find((e: any) => e.slug === slug);
  const session = await AnnotationSession.load(await store.openExhibitAnnotationsDir(slug), "verifier");
  return JSON.stringify([objects.find((o: any) => o.id === item), exhibit, session.entries]);
}, [slug, item, CORE_URL]));

/** The list of exhibits, where the Viewer finds the sections. */
const storedLibrary = (page: Page) => readStored(() => page.evaluate(async () => JSON.stringify(await (await import("/studio/src/store.ts" as string)).loadLibraryMeta())));

interface Place { first: string; second: string; item: string; other: string }

/** Type at the end of a field, and stay in it. */
async function typeInto(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.press("Control+End");
  await field.pressSequentially(text);
  await expect(field).toBeFocused();
}
async function openNote(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  return editor(page).getByRole("textbox").first();
}
const renameMetadataField = async (page: Page) => {
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: /Rename field/ }).click();
  return page.getByRole("textbox", { name: "Field name" });
};
/** The item in view, with a note, a reading and a metadata field, in an exhibit with a section. */
async function setUp(page: Page): Promise<{ slug: string; item: string }> {
  await openLocalArticle(page);
  const at = page.url();
  await toNarrative(page);
  await writeSection(page, "Section 1");
  await page.goto(at);
  await openNote(page);
  await page.getByRole("button", { name: /NEW READING/i }).click();
  await page.getByRole("textbox", { name: "New reading" }).fill("Colour");
  await page.getByRole("dialog").getByRole("button", { name: /Add/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.locator(".mrow input.value").first().fill("A value"); // a field without a value is not stored
  return { slug: slugOf(page), item: itemOf(page) };
}

// One field for each place that text goes to. view-state asks for the text at every move of the cursor, so one
// way to move it stands for all; typed-text.test.ts has the others.
const fields: Record<string, (page: Page) => Promise<Locator>> = {
  comment: async (page) => editor(page).getByRole("textbox").first(),
  tags: async (page) => editor(page).getByRole("textbox", { name: /Tags/ }),
  "item name": async (page) => page.getByRole("textbox", { name: "Item name" }),
  "section title": async (page) => { await toNarrative(page); return titleOf(page, 1); },
  "section text": async (page) => { await toNarrative(page); return passageOf(page, 1); },
  "name of a metadata field": renameMetadataField,
  "reading text": async (page) => { // last: its dialog stays open over a move
    await page.getByRole("button", { name: /Manage readings/i }).click();
    return page.getByRole("textbox", { name: "Wall text" });
  },
};

test("text in any field is kept, where it was typed, when the address changes to another exhibit", async ({ page }) => {
  const { slug, item } = await setUp(page);
  const names = Object.keys(fields);
  for (const [i, name] of names.entries()) {
    if (i > 0) {
      await goTo(page, `${slug}/o/${item}`);
      await notes(page).locator(".note-opt").first().click();
    }
    const field = await fields[name]!(page);
    await field.fill(`typed${i}x`);
    await expect(field).toBeFocused();
    await goTo(page, "voynich-rosettes"); // a bundled example
    await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible();
  }
  // Each text has a place of its own, so all of them can be looked for at the end.
  const lost = async () => { const stored = await storedFor(page, slug, item); return names.filter((_, i) => !stored.includes(`typed${i}x`)); };
  await expect.poll(lost).toEqual([]);
});

test("text is kept when Escape closes its note, and in the last event of a closing page", async ({ page }) => {
  const { slug, item } = await setUp(page);
  await editor(page).getByRole("textbox").first().fill("Escaped");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await (await renameMetadataField(page)).fill("Closed");
  await page.evaluate(() => void window.dispatchEvent(new Event("beforeunload")));
  const kept = async () => { const stored = await storedFor(page, slug, item); return ["Escaped", "Closed"].filter((t) => stored.includes(t)); };
  await expect.poll(kept).toEqual(["Escaped", "Closed"]);
});

test("a note is kept by a page that goes without asking first", async ({ page }) => {
  // Safari on a phone has no `beforeunload`, and a program that drives Firefox skips it.
  await page.addInitScript(() => window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), true));
  await openLocalArticle(page);
  await typeInto(await openNote(page), "Half a sentence");
  await page.reload();
  await expect(notes(page)).toContainText("Half a sentence");
});

test("the Viewer of the desktop app, and Preview, have the words that are still being typed", async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  await titleOf(page, 1).click();
  await page.keyboard.type("Where the ink begins");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Preview" });
  await expect(preview.locator("archie-viewer").getByText("Where the ink begins").first()).toBeVisible({ timeout: 40_000 });
  await preview.getByRole("button", { name: "Close" }).click();

  // The words are looked for when the Viewer opens: it reads the store once, and what a closing page parks is not in it.
  let inStore = false;
  const viewer = await page.context().newPage(); // the page itself is on its way out by then
  await viewer.goto(new URL("/studio/src/store.ts", page.url()).href);
  await page.route("**/viewer/index.html", async (route) => {
    inStore = (await storedLibrary(viewer)).includes("The first stroke is the darkest");
    await route.fulfill({ contentType: "text/html", body: "The Viewer" });
  });
  await page.bringToFront();
  await passageOf(page, 1).click();
  await page.keyboard.type("The first stroke is the darkest");
  // What View > Viewer runs in the page: the menu belongs to the system, and no browser has it.
  const menu = /"nav_viewer" => "(.*)",/.exec(await readFile(new URL("../../../src-tauri/src/lib.rs", import.meta.url), "utf8"))![1]!;
  await page.evaluate((script) => { setTimeout(script); }, menu);
  await expect(page.getByText("The Viewer")).toBeVisible();
  expect(inStore).toBe(true);
});

test("Save takes the text that is being typed, once, and leaves the author in the field", async ({ page }) => {
  await page.addInitScript(() => {
    // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
  });
  await openLocalArticle(page);
  const comment = await openNote(page);
  await typeInto(comment, "Saved while typing");
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Saved · folder/).first()).toBeVisible({ timeout: 60_000 });
  await expect(comment).toBeFocused();
  const inFolder = await page.evaluate(async (slug) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder");
    return (await (await (await folder.getDirectoryHandle(slug)).getFileHandle("manifest.json")).getFile()).text();
  }, slugOf(page));
  expect(inFolder).toContain("Saved while typing");
  await comment.press("Tab"); // now the browser hands the same text over too
  await editor(page).getByRole("combobox", { name: "Emphasis" }).selectOption("strong"); // the next revision, which repeats the text
  const revisions = async () => JSON.parse(await storedFor(page, slugOf(page), itemOf(page)))[2];
  await expect.poll(async () => (await revisions()).at(-1).emphasis).toBe("strong");
  expect((await revisions()).filter((r: unknown) => JSON.stringify(r).includes("Saved while typing"))).toHaveLength(2);
});

test("a note still being typed when another tab takes over is not lost", async ({ page: a, context }) => {
  await openLocalArticle(a);
  const comment = await openNote(a);
  const b = await context.newPage();
  await b.goto(a.url());
  await typeInto(comment, "Typed as B took over"); // and no window loses the focus: Playwright keeps both in it
  await b.getByRole("button", { name: "Take over editing" }).click();
  await expect(a.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await a.close();
  await b.reload(); // at the latest, the next start stores it
  await expectStored(b, "Typed as B took over");
});

test("a section still being typed when another tab takes over is not lost", async ({ page: a, context }) => {
  await openLocalArticle(a);
  await toNarrative(a);
  await writeSection(a, "Opening");
  const slug = slugOf(a);
  await expect.poll(async () => (await storedSections(a, slug)).length).toBe(1);
  const b = await context.newPage();
  await b.goto(a.url());
  await typeInto(passageOf(a, 1), "Typed as B took over");
  await b.getByRole("button", { name: "Take over editing" }).click();
  await expect(a.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await expect(passageOf(b, 1)).toHaveText("Typed as B took over"); // or B would write on in the old text
  await expect.poll(async () => (await storedSections(b, slug))[0]?.prose).toBe("Typed as B took over");
});

/** The sections of an exhibit in the stored library. Not from the screen: it can show less than what is stored. */
const storedSections = (page: Page, slug: string): Promise<{ title: string; prose?: string }[]> => readStored(() => page.evaluate(async (slug) =>
  (await (await import("/studio/src/store.ts" as string)).loadLibraryMeta()).exhibits.find((e: any) => e.slug === slug)?.sections ?? [], slug));

for (const [what, fieldOf] of [["title", titleOf], ["text", passageOf]] as const) {
  test(`the ${what} of a section typed in a library while another replaces it does not land in the new one`, async ({ page }, info) => {
    await page.addInitScript(() => { // while `hold` is a promise, every write waits for it
      const createWritable = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = async function (...args) { await (window as any).hold; return createWritable.apply(this, args); };
    });
    await openLocalArticle(page);
    await toNarrative(page);
    await writeSection(page, "Opening", "The saved text.");
    await expectStored(page, "The saved text.");
    const slug = slugOf(page);
    await page.keyboard.press("Control+s");
    const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
    const zip = info.outputPath("library.archie.zip");
    await saved.saveAs(zip);
    await page.evaluate(() => { const w = window as any; w.hold = new Promise<void>((resolve) => { w.release = resolve; }); });
    await page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles(zip);
    await answerReplace(page);
    await typeInto(fieldOf(page, 1), " of the old library");
    await page.evaluate(() => (window as any).release());
    await page.locator("button.card").click(); // the new library has this one exhibit
    await toNarrative(page);
    await titleOf(page, 1).press("End");
    await page.keyboard.type("!"); // stored after anything that the old text could still do
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await storedSections(page, slug)).map((s) => s.title)).toEqual(["Opening!"]);
    expect((await storedSections(page, slug)).map((s) => s.prose)).toEqual(["The saved text."]);
  });
}

// A copy has the section ids of the exhibit that it was made from. Chromium sends `blur` to a field that is taken
// off the page, and by then the cursor is on the other exhibit.
test("text typed in an exhibit does not land in its copy when Back leaves for the copy", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/narrative");
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/#\/voynich-reading-copy\/narrative$/);
  await passageOf(page, 2).click(); // waits until the copy takes text
  await passageOf(page, 2).fill("Written in the copy.");
  await page.keyboard.press("Tab");
  const copy = async () => (await storedSections(page, "voynich-reading-copy")).map((s) => s.prose);
  await expect.poll(async () => (await copy())[1]).toBe("Written in the copy.");
  await goTo(page, "voynich-reading/narrative");
  await expect(page.getByText("This is a template")).toBeVisible();
  await typeInto(passageOf(page, 2), "x");
  await page.goBack();
  await expect(passageOf(page, 2)).toHaveText("Written in the copy.");
  await passageOf(page, 1).fill("The first one."); // stored after anything that the example's text could still do
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await copy())[0]).toBe("The first one.");
  expect((await copy())[1]).toBe("Written in the copy.");
});

test("what is on the screen when Keep a copy is done is in the copy, also what was typed while it was stored", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/narrative");
  await typeInto(passageOf(page, 2), " Tried.");
  await page.evaluate(() => { // a slow disk
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) { await new Promise((done) => setTimeout(done, 400)); return open.apply(this, args); };
  });
  const keep = page.getByRole("button", { name: "Keep a copy" });
  await keep.click();
  const at = (await passageOf(page, 2).boundingBox())!;
  await page.mouse.click(at.x + 60, at.y + 10);
  await page.keyboard.type("More");
  expect(page.url()).toMatch(/voynich-reading\/s\//); // still storing
  const seen = await passageOf(page, 2).innerText();
  await expect(page).toHaveURL(/#\/voynich-reading-copy\//);
  await expect.poll(async () => (await storedSections(page, "voynich-reading-copy"))[1]?.prose).toBe(seen);
  expect(seen).toContain(" Tried.");
  await typeInto(passageOf(page, 2), " Mine."); // and the page takes text again
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await storedSections(page, "voynich-reading-copy"))[1]?.prose).toBe(`${seen} Mine.`);
});

test("words that were deleted again do not come back, when their field gave its text in between", async ({ page }) => {
  const { slug, item } = await setUp(page);
  const comment = editor(page).getByRole("textbox").first(), tags = editor(page).getByRole("textbox", { name: /Tags/ });
  await comment.fill("Keep");
  await tags.click(); // a visit of its own begins with "Keep"
  await comment.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" secret");
  await page.evaluate(() => void window.dispatchEvent(new Event("beforeunload"))); // takes the text, as Save does; the author stays
  await expect.poll(() => storedFor(page, slug, item)).toContain("Keep secret");
  for (let i = 0; i < " secret".length; i++) await page.keyboard.press("Backspace");
  await expect(comment).toHaveValue("Keep");
  await tags.fill("blue");
  await editor(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(() => storedFor(page, slug, item)).toContain("blue");
  await page.reload();
  await notes(page).locator(".note-opt").first().click();
  await expect(editor(page).getByRole("textbox").first()).toHaveValue("Keep");
});
