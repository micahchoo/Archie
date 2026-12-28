// Undo and Redo change the stored notes, not only the screen. So each test here reads storage, or a file that Studio
// made, or the page after a reload. The rule itself (what a step takes back) is in undo.test.ts of render-core.
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { drawBox } from "./draw-box.js";
import { openLocalArticle } from "./local-article.js";
import { CORE_URL, expectNoteSaved } from "./persisted-targets.js";
import { readStored } from "./stored-text.js";
import { trackErrors } from "./track-errors.js";
import { openExport } from "./exhibit-pages.js";

test.setTimeout(90_000);

const history = (page: Page) => page.getByRole("group", { name: "Edit history" });
const undo = (page: Page) => history(page).getByRole("button", { name: "Undo note change", exact: true });
const redo = (page: Page) => history(page).getByRole("button", { name: "Redo note change", exact: true });
const list = (page: Page) => page.getByRole("list", { name: "Notes on this item" });
const cards = (page: Page) => list(page).locator(".note-opt");
const editor = (page: Page) => page.locator(".note-editor-region");
const comment = (page: Page) => editor(page).getByRole("textbox").first();

/** The live notes of the open exhibit as they are stored: all that an author gave them, with editor and time. */
const stored = (page: Page): Promise<any[]> => readStored(() => page.evaluate(async (coreUrl) => {
  const store = await import("/studio/src/store.ts" as string);
  const core = await import(/* @vite-ignore */ coreUrl);
  const session = await core.AnnotationSession.load(await store.openExhibitAnnotationsDir(location.hash.split("/")[1]!), "verifier");
  return session.notes().map(({ rev: _, version: __, parent: ___, mergeParents: ____, ...note }: any) => note);
}, CORE_URL));

/** An image with the notes "One" (general) and "Two" (in the reading Sceptic). */
async function twoNotes(page: Page) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
  await page.getByRole("button", { name: /New reading/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from("object,comment,x,y,w,h,reading\n,One,10,10,60,60,\n,Two,100,10,60,60,Sceptic\n"),
  });
  await expect(cards(page)).toHaveCount(2);
  await expectNoteSaved(page, "Two");
}
const open = (page: Page, text: string) => cards(page).filter({ hasText: text }).click();
async function write(page: Page, from: string, to: string) {
  await open(page, from);
  await comment(page).fill(to);
  await comment(page).blur();
}

const acts: Record<string, (page: Page) => Promise<void>> = {
  "a new note": async (page) => { await page.getByRole("button", { name: /Whole image/ }).click(); },
  "a text": (page) => write(page, "One", "Rewritten"),
  "a delete": async (page) => { await open(page, "One"); await page.getByRole("button", { name: "Delete note", exact: true }).click(); },
  "a tag": async (page) => { await open(page, "One"); const tags = editor(page).getByLabel("Tags (comma-separated)"); await tags.fill("harbour"); await tags.blur(); },
  "a move to a reading": async (page) => { await open(page, "One"); await editor(page).getByRole("combobox", { name: "Reading" }).selectOption({ label: "Sceptic" }); },
  "an outline": async (page) => {
    await open(page, "One");
    const corner = page.getByRole("button", { name: /^Corner 1 / }); // the image moves to a note that is opened, and a draw waits for that
    let last = "";
    await expect.poll(async () => { const was = last; last = JSON.stringify(await corner.boundingBox()); return was === last; }, { intervals: [400] }).toBe(true);
    await editor(page).getByRole("button", { name: "Draw it again" }).click();
    const plate = (await page.locator(".canvas-plate").boundingBox())!;
    const from = [plate.x + plate.width * 0.3, plate.y + plate.height * 0.3] as const;
    await drawBox(page, from, [from[0] + 200, from[1] + 200]);
  },
  "an emphasis": async (page) => { await open(page, "One"); await editor(page).getByRole("combobox", { name: "Emphasis" }).selectOption("strong"); },
};
for (const [name, act] of Object.entries(acts)) {
  test(`Undo and Redo of ${name} are stored`, async ({ page }) => {
    const errors = trackErrors(page);
    await twoNotes(page);
    const before = await stored(page);
    await act(page);
    await expect.poll(() => stored(page)).not.toEqual(before);
    const after = await stored(page);
    await undo(page).click();
    await expect.poll(() => stored(page)).toEqual(before); // with the editor and the time of before
    await redo(page).click();
    await expect.poll(() => stored(page)).toEqual(after);
    await undo(page).click();
    await expect.poll(() => stored(page)).toEqual(before);
    await page.reload();
    await expect(cards(page)).toHaveText([/One/, /Two/]);
    expect(await stored(page)).toEqual(before);
    expect([...errors.pageErrors, ...errors.consoleErrors]).toEqual([]);
  });
}

test("an Undo just before the page closes is stored", async ({ page, context }) => {
  await twoNotes(page);
  await write(page, "One", "Rewritten");
  await expectNoteSaved(page, "Rewritten");
  await undo(page).click();
  const url = page.url();
  await page.close({ runBeforeUnload: true });
  const next = await context.newPage();
  await next.goto(url);
  await expect(cards(next)).toHaveText([/One/, /Two/]);
  await expect.poll(async () => JSON.stringify(await stored(next))).not.toContain("Rewritten");
});

test("many quick Undos are one save", async ({ page }) => {
  await page.addInitScript(() => {
    const written: string[] = ((window as any).__written = []);
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...args) { written.push(this.name); return open.apply(this, args); };
  });
  await twoNotes(page);
  await open(page, "One");
  const id = await cards(page).first().getAttribute("data-note-id");
  const emphasis = editor(page).getByRole("combobox", { name: "Emphasis" });
  const before = await stored(page);
  for (let i = 0; i < 6; i++) for (const value of ["strong", "muted"]) await emphasis.selectOption(value);
  await expect.poll(async () => (await stored(page))[0].emphasis).toBe("muted");
  await page.waitForTimeout(1_500); // the last save of the edits is over
  await page.evaluate(() => { (window as any).__written.length = 0; });
  // All in one go: twelve presses from outside can take longer than the delay of a save, on a slow machine.
  await page.evaluate(() => {
    for (let i = 0; i < 12; i++) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(emphasis).toHaveValue("normal");
  await expect.poll(() => stored(page)).toEqual(before);
  const writes = await page.evaluate((id) => (window as any).__written.filter((name: string) => name.includes(id)).length, id!);
  expect(writes).toBe(1);
});

/** The notes on the first item of the exhibit on the screen, as a reader sees them. */
async function readerSees(page: Page): Promise<void> {
  const viewer = page.locator("archie-viewer");
  await viewer.getByRole("button", { name: /article/ }).first().click({ timeout: 40_000 });
  await expect(viewer.getByText("One", { exact: true }).first()).toBeVisible();
  await expect(viewer.getByText("Rewritten")).toHaveCount(0);
}
/** The comments in the pages of notes that readers get. The history beside them has every version, by design. */
const shownIn = (files: Record<string, string>): string[] => Object.entries(files)
  .filter(([name]) => /canvas\/[^/]+\/annotations[^/]*\.json$/.test(name))
  .flatMap(([, json]) => [...json.matchAll(/"value":\s*"([A-Z][a-z]+)"/g)].map((m) => m[1]!)).sort();

test("a working copy, a single file, a site in a folder and the preview have the notes as Undo left them", async ({ page, context }, info) => {
  await page.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked", { create: true });
  });
  await twoNotes(page);
  await write(page, "One", "Rewritten");
  await expectNoteSaved(page, "Rewritten");
  await undo(page).click();
  await expect(comment(page)).toHaveValue("One");
  const surface = page.getByRole("dialog", { name: "Publish" });
  const exportAs = async (kind: string) => {
    await openExport(page);
    await surface.locator(`[data-export="${kind}"]`).click();
  };

  await exportAs("zip");
  const [zip] = await Promise.all([page.waitForEvent("download"), surface.getByRole("button", { name: "Save copy" }).click()]);
  await zip.saveAs(info.outputPath("copy.zip"));
  const unzip = (...args: string[]) => execFileSync("unzip", [...args.slice(0, 1), info.outputPath("copy.zip"), ...args.slice(1)], { encoding: "utf8" });
  const names = unzip("-Z1").split("\n").filter((name) => name.endsWith(".json"));
  expect.soft(shownIn(Object.fromEntries(names.map((name) => [name, unzip("-p", name)]))), "working copy").toEqual(["One", "Two"]);
  await page.keyboard.press("Escape");

  await exportAs("folder-viewer");
  await expect(surface.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 40_000 });
  const site = await page.evaluate(async () => {
    const out: Record<string, string> = {};
    const walk = async (dir: any, at: string) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "directory") await walk(handle, `${at}${name}/`);
        else if (name.endsWith(".json")) out[at + name] = await (await handle.getFile()).text();
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("picked"), "");
    return out;
  });
  expect.soft(shownIn(site), "site in a folder").toEqual(["One", "Two"]);
  await page.keyboard.press("Escape");

  await exportAs("single-file");
  const html = await page.waitForEvent("download");
  await html.saveAs(info.outputPath("library.html"));
  await page.keyboard.press("Escape");
  const file = await context.newPage();
  await file.goto(`file://${info.outputPath("library.html")}`);
  await file.locator("archie-viewer a.card").click();
  await readerSees(file);
  await file.close();

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await readerSees(page);
});
