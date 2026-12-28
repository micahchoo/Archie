// Text that an author typed, in a field that still has the focus, when the thing it belongs to goes away.
// Notes, sections and names give their text on `change`, which a browser sends only when the field loses the
// focus. A drive that clicks or presses Tab first cannot see the loss, so nothing here takes the focus away.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { CORE_URL } from "./persisted-targets.js";
import { expectStored, readStored } from "./stored-text.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // a save is then a file
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
  });
});

const editor = (page: Page) => page.locator(".note-editor-region");
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this object" });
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
const addSection = async (page: Page) => {
  await page.getByText("Narrative", { exact: true }).click();
  await page.getByRole("button", { name: /Add a section/ }).click();
};
const renameMetadataField = async (page: Page) => {
  await page.getByRole("tab", { name: /Metadata/ }).click();
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: /Rename field/ }).click();
  return page.getByRole("textbox", { name: "Field name" });
};
/** The item in view, with a note, a section, a reading and a metadata field. */
async function setUp(page: Page): Promise<{ slug: string; item: string }> {
  await openLocalArticle(page);
  await openNote(page);
  await addSection(page);
  await page.getByRole("button", { name: /NEW READING/i }).click();
  await page.getByRole("textbox", { name: "New reading name" }).fill("Colour");
  await page.getByRole("dialog").getByRole("button", { name: /Add/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.getByRole("tab", { name: /Metadata/ }).click();
  await page.locator(".mrow input.value").first().fill("A value"); // a field without a value is not stored
  return { slug: slugOf(page), item: itemOf(page) };
}

// One field for each place that text goes to. view-state asks for the text at every move of the cursor, so one
// way to move it stands for all; typed-text.test.ts has the others.
const fields: Record<string, (page: Page) => Promise<Locator>> = {
  comment: async (page) => editor(page).getByRole("textbox").first(),
  tags: async (page) => editor(page).getByRole("textbox", { name: /Tags/ }),
  "item name": async (page) => page.getByRole("textbox", { name: "Object label" }),
  "section title": async (page) => page.getByRole("textbox", { name: "Section title" }),
  "section text": async (page) => page.getByRole("textbox", { name: "Section prose" }),
  "name of a metadata field": renameMetadataField,
  "reading text": async (page) => { // last: its dialog stays open over a move
    await page.getByRole("button", { name: /Manage readings/i }).click();
    return page.getByRole("textbox", { name: /Wall text for/ });
  },
};

test("text in any field is kept, where it was typed, when the address changes to another exhibit", async ({ page }) => {
  const { slug, item } = await setUp(page);
  const names = Object.keys(fields);
  for (const [i, name] of names.entries()) {
    if (i > 0) {
      await goTo(page, `${slug}/o/${item}`);
      await notes(page).locator(".note-opt").first().click();
      if (await page.getByRole("textbox", { name: "Section prose" }).count() === 0) await page.getByText("Narrative", { exact: true }).click();
    }
    const field = await fields[name]!(page);
    await field.fill(`typed${i}x`);
    await expect(field).toBeFocused();
    await goTo(page, "voynich-rosettes"); // a bundled example
    await expect(page.getByRole("group", { name: "Media items — reading order" })).toBeVisible();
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

test("text typed in a library while another replaces it does not land in the new one", async ({ page }, info) => {
  await page.addInitScript(() => { // while `hold` is a promise, every write waits for it
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) { await (window as any).hold; return createWritable.apply(this, args); };
  });
  await openLocalArticle(page);
  await addSection(page);
  await expectStored(page, "Section 1");
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  const zip = info.outputPath("library.archie.zip");
  await saved.saveAs(zip);
  await page.evaluate(() => { const w = window as any; w.hold = new Promise<void>((resolve) => { w.release = resolve; }); });
  await Promise.all([
    page.waitForEvent("dialog").then((d) => d.accept()),
    page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles(zip),
  ]);
  await typeInto(page.getByRole("textbox", { name: "Section title" }), " of the old library");
  await page.evaluate(() => (window as any).release());
  await page.locator("button.card").click(); // the new library has this one exhibit, and shows its sections as it holds them
  await expect(page.getByRole("button", { name: /^1 Section 1/ })).toBeVisible();
  await expect(page.getByText(/of the old library/)).toHaveCount(0);
});
