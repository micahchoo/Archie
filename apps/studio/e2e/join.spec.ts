// A colleague's copy is added to the author's library (docs/adr/0032), from the open to the Undo. What the store does at
// each write is in src/join-store.test.ts, and what comes in is in src/library-join.test.ts.
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { libraryMenu, libraryButton } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { CORE_URL } from "./persisted-targets.js";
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
  return Promise.all(own.map(async ({ changedAt: _, ...e }: any) => ({ ...e, notes: core.projectHeads((await core.readAnnotationsReport(await store.openExhibitAnnotationsDir(e.slug), "working")).log).map((n: any) => [n.body].flat()[0].value).sort() })));
}, CORE_URL));
const notes = async (page: Page): Promise<string[]> => (await stored(page)).flatMap((e: any) => e.notes);

async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
const toLibrary = async (page: Page) => { await page.goto("/studio/#/"); await expect(libraryButton(page)).toBeVisible(); };
async function saved(page: Page): Promise<Buffer> {
  await page.keyboard.press("Control+s");
  const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  return readFileSync(await down.path());
}
async function pick(page: Page, buffer: Buffer): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), libraryMenu(page, "Open a library file…")]);
  await chooser.setFiles(file(buffer));
}
const question = (page: Page) => page.getByRole("dialog", { name: /^Add “.*” to your library$/ });
const add = (page: Page) => question(page).getByRole("button", { name: "Add to my library" });
async function askToAdd(page: Page, buffer: Buffer): Promise<void> {
  await pick(page, buffer);
  await replaceQuestion(page).getByRole("button", { name: "Add it to my library…" }).click();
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
  await bo.getByRole("link", { name: /voynich/i }).or(bo.getByRole("button", { name: /voynich/i })).first().click();
  await bo.locator("[data-plate-id]").first().click();
  await addNote(bo, "Bo saw a plant");
  theirs = await saved(bo);
  await bo.context().close();
});
/** Ada, with a note that Bo has not. */
test.beforeEach(async ({ page }) => {
  await noPickers(page, "Ada");
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await pick(page, mine);
  if (await replaceQuestion(page).isVisible({ timeout: 3000 }).catch(() => false)) await answerReplace(page);
  await expectStored(page, "Both have this");
  await page.getByRole("link", { name: /voynich/i }).or(page.getByRole("button", { name: /voynich/i })).first().click();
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
  await expect(question(page).getByText("You can undo this until you change something.")).toBeVisible();
  await shot(page, "question");
  expect(await stored(page)).toEqual(before); // nothing before the button
  await add(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByText(`Added “${FILE}”: 1 note.`)).toBeVisible();
  await expect.poll(() => notes(page)).toEqual(["Ada saw a root", "Bo saw a plant", "Both have this"]);
  await shot(page, "added");
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(before);
  await expect(undo(page)).toHaveCount(0);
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

test("after the first change the Undo says that it is over, and names the copy", async ({ page }) => {
  await askToAdd(page, theirs);
  const [down] = await Promise.all([page.waitForEvent("download"), question(page).getByRole("button", { name: "Save a copy first…" }).click()]);
  const name = down.suggestedFilename();
  await expect(question(page).getByText(`Your library is saved in “${name}”.`)).toBeVisible();
  await shot(page, "copy-saved");
  await add(page).click();
  await expect(undo(page)).toBeVisible();
  // To look at it is no change.
  await page.getByRole("link", { name: /voynich/i }).or(page.getByRole("button", { name: /voynich/i })).first().click();
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByText("Bo saw a plant").first()).toBeVisible();
  await toLibrary(page);
  await expect(undo(page)).toBeVisible();
  await page.getByRole("link", { name: /voynich/i }).or(page.getByRole("button", { name: /voynich/i })).first().click();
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
  const records = () => other.evaluate(async () => { const names: string[] = []; for await (const e of (await (await import("/studio/src/resident-store.ts" as string)).residentProjectDir(false)).entries()) names.push(e.name); return names.filter((n) => n.startsWith("joining") && !n.endsWith(".crswap")); });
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
      for await (const [name, h] of dir.entries()) if (h.kind === "directory") await walk(h, `${at}${name}/`); else if (/\/assets/.test(at)) all.push(`${at}${name} ${(await h.getFile()).size}`);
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
  await expect.poll(async () => (await inFolder()).length, { timeout: 60_000 }).toBe(folder.length * 2);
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
