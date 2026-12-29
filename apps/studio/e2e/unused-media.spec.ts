// An author who needs space removes the media that nothing uses: only after a yes, and nothing that is still used.
import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { expectStored, storedExhibits, readStored } from "./stored-text.js";
import { openExport, toPage } from "./exhibit-pages.js";

test.setTimeout(90_000);

/** The stored media, with their size. */
const media = (page: Page) => readStored(() => page.evaluate(async () => {
  const out: Record<string, number> = {};
  const walk = async (dir: any, at: string) => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, `${at}${name}/`);
      else if (/assets[^/]*\/$/.test(at)) out[at + name] = (await handle.getFile()).size;
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project"), "");
  return out;
}));
const bytes = async (page: Page) => Object.values(await media(page)).reduce((a, b) => a + b, 0);
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const card = (page: Page, title: string) => page.locator("main > .grid [data-exhibit]").filter({ hasText: title });
const toLibrary = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first().click();
async function aboutThisApp(page: Page) {
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About this app" }).click();
  return page.getByRole("dialog", { name: "About this app" }).locator(".row", { hasText: "Unused media" });
}
async function deleteFromAbout(page: Page) {
  await toPage(page, "About");
  await page.getByRole("button", { name: "Delete exhibit…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete exhibit" }).click();
}
const pictures = (page: Page) => page.locator("[data-plate-id] img").evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length);

test("a deleted exhibit's media go after a yes, and the other pictures are still there after a reload", async ({ page }) => {
  await openLocalArticle(page);
  await toLibrary(page);
  await createLocalArticle(page, "Another");
  await toLibrary(page);
  await expect((await aboutThisApp(page)).getByRole("status")).toHaveText("None");
  await page.keyboard.press("Escape");

  await card(page, "Another").click();
  await deleteFromAbout(page);
  await expect(card(page, "Another")).toHaveCount(0);
  await expect(undo(page)).toBeVisible();
  const before = await media(page);

  const free = (await aboutThisApp(page)).getByRole("button", { name: /^Free [\d.]+ [KM]B…$/ });
  await free.click();
  const question = page.getByRole("alertdialog", { name: /^Remove [\d.]+ [KM]B of unused media\?$/ });
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(question.getByRole("button", { name: "Close" })).toHaveCount(1); // × in the head
  await expect(question).toHaveAccessibleDescription(/After this, Undo can't bring back what you deleted in this visit, or take back other changes\. Only note changes that you made with an item open can still be undone\./);
  await page.keyboard.press("Enter"); // Cancel
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Help" })).toBeFocused();
  expect(await media(page)).toEqual(before);
  await expect(undo(page)).toBeVisible();

  await (await aboutThisApp(page)).getByRole("button", { name: /^Free/ }).press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const done = page.getByRole("alertdialog", { name: /^Removed / });
  await expect(done.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(done).toContainText("What you deleted or changed before this can't be undone now, except note changes that you made with an item open.");
  await page.keyboard.press("Enter");
  const after = await media(page);
  expect(Object.keys(after)).toEqual(Object.keys(before).filter((path) => !path.includes("/another/")));
  expect(Object.keys(after).length).toBeGreaterThan(4);
  expect(await bytes(page)).toBeLessThan(Object.values(before).reduce((a, b) => a + b, 0));

  await expect(undo(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await page.reload();
  await expect(card(page, "Another")).toHaveCount(0);
  await card(page, "voynich").click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(5);
  await expect.poll(() => pictures(page)).toBe(5);
});

test("with no space left, the message has the button, and then the files can be added", async ({ page }) => {
  await page.addInitScript(() => {
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      if ((window as any).deviceFull && /\.(jpe?g|png)$/i.test(this.name)) throw new DOMException("device full", "QuotaExceededError");
      return createWritable.apply(this, args);
    };
    const remove = FileSystemDirectoryHandle.prototype.removeEntry;
    FileSystemDirectoryHandle.prototype.removeEntry = async function (...args) {
      await remove.apply(this, args);
      if (/\.(jpe?g|png)$/i.test(args[0])) (window as any).deviceFull = false;
    };
  });
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.evaluate(() => { (window as any).deviceFull = true; });
  const add = async () => {
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByText("From this computer", { exact: true }).click();
    await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
    await page.getByRole("button", { name: "Add to exhibit" }).click();
  };
  await add();
  await expect(page.getByText("couldn't be stored on this device. Free some space")).toBeVisible();
  const free = page.locator(".ingest-bar").getByRole("button", { name: /^Free/ });
  await expect(free).toHaveCount(0);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("[data-plate-id]").first().click();
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-plate-id]")).toHaveCount(4);
  await free.click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("alertdialog", { name: /^Removed / }).getByRole("button", { name: "Close" }).click();
  await expect(free).toHaveCount(0);
  await expect(undo(page)).toHaveCount(0);
  await add();
  await expect(page.locator("[data-plate-id]")).toHaveCount(9);
  await expect.poll(() => pictures(page)).toBe(9);
});

/** One item goes, and its files stay. The editor of the next one is open then. */
async function deleteFirstItem(page: Page) {
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("[data-plate-id]").first().click();
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-plate-id]")).toHaveCount(4);
  await toPage(page, "About"); // out of the selection
  await toPage(page, "Items");
  await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === "voynich")?.objects.length).toBe(4);
  await page.getByRole("button", { name: /^1 balneological/ }).click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
}
async function freeAndClose(page: Page) {
  await page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("alertdialog", { name: /^Removed / }).getByRole("button", { name: "Close" }).click();
}

test("a note that has no space gets it", async ({ page, context, baseURL }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
  await deleteFirstItem(page);
  const browser = await context.newCDPSession(page);
  await browser.send("Storage.overrideQuotaForOrigin", { origin: new URL(baseURL!).origin, quotaSize: await page.evaluate(async () => (await navigator.storage.estimate()).usage!) });
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("no space for this");
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Notes couldn't be stored")).toBeVisible();
  await page.getByRole("button", { name: /^Free/ }).click();
  await freeAndClose(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expectStored(page, "no space for this");
});

test("Readings has no Undo that would do nothing", async ({ page }) => {
  await openLocalArticle(page);
  await deleteFirstItem(page);
  const readings = page.getByRole("dialog", { name: "Readings" });
  await page.getByRole("button", { name: /New reading/i }).click();
  await readings.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
  await readings.getByRole("button", { name: "Add" }).click();
  await readings.getByRole("button", { name: "Remove reading Sceptic" }).click();
  await expect(readings.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.keyboard.press("Escape");
  await (await aboutThisApp(page)).getByRole("button", { name: /^Free/ }).click();
  await freeAndClose(page);
  await page.getByRole("button", { name: /New reading/i }).click();
  await expect(readings).toBeVisible();
  await expect(readings.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("nothing is offered while an import runs, also when its exhibit was deleted and came back", async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if ((window as any).wait && this.name === (window as any).wait) await new Promise<void>((go) => { (window as any).go = go; });
      return read.call(this);
    };
  });
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.evaluate(() => { (window as any).wait = "script.jpg"; });
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByText("From this computer", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
  await page.getByRole("button", { name: "Add to exhibit" }).click();
  // Stored, and in no text of the library: an item is stored with the others of its group.
  await expect.poll(async () => Object.keys(await media(page)).filter((p) => p.includes("/assets/")).length).toBeGreaterThan(5);
  await deleteFromAbout(page);
  await undo(page).click();
  await expect(card(page, "voynich")).toBeVisible();

  const row = await aboutThisApp(page);
  await expect(row).toContainText("An import is not finished yet.");
  await expect(row.getByRole("button")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { (window as any).wait = null; (window as any).go(); });
  await card(page, "voynich").click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(10);
  await expect((await aboutThisApp(page)).getByRole("status")).toHaveText("None");
});

test("nothing is offered while another tab is open", async ({ page, context }) => {
  await openLocalArticle(page);
  await deleteFromAbout(page);
  const other = await context.newPage();
  await other.goto("/studio/");
  await expect(other.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await expect(await aboutThisApp(page)).toContainText("Archie is open in another tab");
  await page.keyboard.press("Escape");
  await other.close();
  await expect((await aboutThisApp(page)).getByRole("button", { name: /^Free/ })).toBeVisible();
});

test("a tab that took over editing offers nothing until it is reloaded", async ({ page, context }) => {
  await openLocalArticle(page);
  await deleteFromAbout(page);
  const b = await context.newPage();
  await b.goto("/studio/");
  await b.getByRole("button", { name: "Take over editing" }).click();
  await expect(b.getByRole("button", { name: "Take over editing" })).toHaveCount(0);
  await page.close(); // an older Archie there would be seen by nobody
  const row = await aboutThisApp(b);
  await expect(row).toContainText("This tab took over from another tab");
  await expect(row.getByRole("button")).toHaveCount(0);
  await b.reload();
  await expect((await aboutThisApp(b)).getByRole("button", { name: /^Free/ })).toBeVisible();
});

test("a copy that is still being made keeps its pictures, also after its window closed", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle("copy.zip", { create: true });
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const out = await createWritable.apply(this, args);
      const write = out.write;
      if (this.name === "copy.zip") out.write = function (part) { (window as any).hold ??= true; return write.call(this, part); };
      return out;
    };
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () { // held once the copy has begun: before that, only the sizes are asked
      if ((window as any).hold && /\.jpe?g$/i.test(this.name)) await new Promise<void>((go) => { ((window as any).held ??= []).push(go); });
      return getFile.call(this);
    };
  });
  await openLocalArticle(page);
  await toLibrary(page);
  await createLocalArticle(page, "Another");
  await toLibrary(page);
  await expect(card(page, "Another")).toBeVisible();
  await openExport(page);
  await page.getByRole("dialog").locator('[data-export="zip"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "Save copy" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).held?.length ?? 0)).toBeGreaterThan(0);
  await page.evaluate(() => { (window as any).hold = false; }); // for the reads that come now: the page shows pictures too
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await card(page, "Another").click();
  await deleteFromAbout(page);
  await expect(card(page, "Another")).toHaveCount(0);
  const before = Object.keys(await media(page));
  await (await aboutThisApp(page)).getByRole("button", { name: /^Free/ }).click();
  const question = page.getByRole("alertdialog");
  const remove = question.getByRole("button", { name: /^Remove/ });
  await remove.click();
  await expect(question).toContainText("Archie is still making a copy of your library, and the copy can need these files.");
  expect(Object.keys(await media(page))).toEqual(before);

  await page.evaluate(() => { for (const go of (window as any).held) go(); });
  await expect(async () => {
    await remove.click({ timeout: 1_000 });
    await expect(page.getByRole("alertdialog", { name: /^Removed / })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const zip = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle("copy.zip")).getFile();
    return [...new TextDecoder("latin1").decode(await file.arrayBuffer()).matchAll(/PK\x01\x02[^]{42}(another\/assets\/[\w-]+\.(?:jpg|png))/g)].map((m) => m[1]!);
  });
  expect(new Set(zip).size).toBe(before.filter((p) => p.includes("/another/assets/")).length);
});

test("a linked folder keeps the files that it has", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
  });
  const folder = () => readStored(() => page.evaluate(async () => {
    const out: string[] = [];
    const walk = async (dir: any, at: string) => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === "directory") await walk(h, `${at}${name}/`);
        else out.push(`${at}${name} ${(await h.getFile()).lastModified}`);
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true }), "");
    return out.sort();
  }));
  await openLocalArticle(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 30_000 });
  // A file that somebody put there, with the look of unused media.
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder");
    const dir = await (await root.getDirectoryHandle("mine", { create: true })).getDirectoryHandle("assets", { create: true });
    const w = await (await dir.getFileHandle("scan.jpg", { create: true })).createWritable();
    await w.write("x");
    await w.close();
  });
  await deleteFromAbout(page);
  await expect.poll(async () => (await folder()).some((f) => f.startsWith("voynich/")), { timeout: 20_000 }).toBe(false);
  await expect(page.getByText(/Saved · folder/)).toBeVisible();
  const before = await folder();
  await (await aboutThisApp(page)).getByRole("button", { name: /^Free/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
  await expect(page.getByRole("alertdialog", { name: /^Removed / })).toBeVisible();
  expect(await folder()).toEqual(before);
  expect(before.some((f) => f.startsWith("mine/assets/scan.jpg"))).toBe(true);
});
