// Opening a library replaces the one in the browser. The exhibit that was open before must not write its
// notes over an exhibit of the same address in the new library. The unit tests use a fake context, so only
// a drive through App's wiring shows whether the old exhibit is let go.
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { CORE_URL } from "./persisted-targets.js";
import { expectStored } from "./stored-text.js";

const FOLDER = "picked-folder";
type Notes = { texts: string[]; damaged: number };

/** Store the exhibit `x` with one note per text, in place of any notes it had. */
async function storeX(page: Page, texts: string[]): Promise<void> {
  await page.evaluate(async ({ coreUrl, texts }) => {
    const store = await import("/studio/src/store.ts" as string);
    const core = await import(/* @vite-ignore */ coreUrl);
    const meta = await store.loadLibraryMeta();
    if (!meta.exhibits.some((e: any) => e.slug === "x")) {
      const png = await new OffscreenCanvas(40, 30).getContext("2d")!.canvas.convertToBlob();
      await store.saveAssetFile("x", "m.png", png);
      const object = { id: "ex-x.o0", source: "/assets/m.png", label: "m", width: 40, height: 30, mediaType: "image" };
      await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits, { id: "ex-x", slug: "x", title: "Probe exhibit", objects: [object] }] });
    }
    await store.clearExhibitAnnotations("x");
    const session = new core.AnnotationSession("tester");
    for (const value of texts) {
      session.createNote({
        target: { type: "SpecificResource", source: "https://archie.demo/x/canvas/ex-x.o0", selector: { type: "FragmentSelector", value: "xywh=pixel:1,1,9,9" } },
        body: { type: "TextualBody", value, purpose: "commenting" },
      });
    }
    await session.save(await store.openExhibitAnnotationsDir("x"), { baseUrl: "https://archie.demo/" });
  }, { coreUrl: CORE_URL, texts });
}

/** What the store holds for `x`: in the browser, or in the picked folder. */
async function notesOfX(page: Page, where: "browser" | "folder" = "browser"): Promise<Notes> {
  return page.evaluate(async ({ coreUrl, where, folder }) => {
    const store = await import("/studio/src/store.ts" as string);
    const core = await import(/* @vite-ignore */ coreUrl);
    let log: any[], damaged = 0;
    if (where === "browser") {
      const report = await core.readAnnotationsReport(await store.openExhibitAnnotationsDir("x"), "working");
      log = report.log; damaged = report.corrupt.length;
    } else {
      const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
      log = (await core.loadLibrary(new core.FsaFilesystem(handle))).logs.x ?? [];
    }
    return { texts: log.map((r) => [r.body].flat()[0].value).sort(), damaged };
  }, { coreUrl: CORE_URL, where, folder: FOLDER });
}

const libraryShown = (page: Page) => expect(page.getByRole("button", { name: "Open a library…" })).toBeVisible({ timeout: 20_000 });
/** Until this tab has the writer role it refuses to save, and its first start then stores its own library. */
const started = async (page: Page) => {
  await libraryShown(page);
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.some((l) => l.name?.startsWith("archie.writer.")))).toBe(true);
  await expectStored(page, '"exhibits"');
};
const openX = async (page: Page) => {
  await page.locator("button.card").filter({ hasText: "Probe exhibit" }).first().click();
  await expect(page.getByRole("group", { name: "Overview mode" })).toBeVisible();
};
/** Visit `x`, so that Studio holds it, and go back. */
const visitX = async (page: Page) => { await openX(page); await page.keyboard.press("Escape"); await libraryShown(page); };

const SAVED = ["saved 1", "saved 2", "saved 3", "saved 4"];
const BROWSER = ["browser 1", "browser 2", "browser 3"];

/** Save a library whose `x` has the SAVED notes, then give the browser's own `x` the BROWSER notes.
 *  Returns the zip, for a browser that saves as one. */
async function twoLibraries(page: Page, as: "folder" | "zip"): Promise<string | null> {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.addInitScript(({ as, folder }) => {
    localStorage.setItem("archie.displayName.v1", "Tester"); // or a colleague's notes make Studio ask for a name
    if (as === "zip") { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; return; }
    const proto = (globalThis as any).FileSystemDirectoryHandle.prototype;
    for (const name of ["queryPermission", "requestPermission"]) Object.defineProperty(proto, name, { configurable: true, value: async () => "granted" });
    // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
  }, { as, folder: FOLDER });
  await page.goto("/studio/");
  await started(page);
  await storeX(page, SAVED);
  await page.reload();
  await started(page);
  await expect(page.locator("button.card").filter({ hasText: "Probe exhibit" })).toBeVisible();
  let zip: string | null = null;
  await page.keyboard.press("Control+s");
  if (as === "folder") {
    await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 60_000 });
    expect((await notesOfX(page, "folder")).texts).toEqual(SAVED);
  } else {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      page.getByRole("dialog", { name: "Save your library" }).getByRole("button", { name: "Save", exact: true }).click(),
    ]);
    zip = await download.path();
  }
  await storeX(page, BROWSER);
  // Not bound to the saved copy any more, but it stays under Recents.
  await page.evaluate(() => localStorage.removeItem("archie.activeBinding.v1"));
  await page.reload();
  await started(page);
  return zip;
}

test.setTimeout(120_000);

for (const door of ["folder", "recent", "zip"] as const) {
  test(`opening a library by ${door} keeps its notes when the same exhibit was open before`, async ({ page }) => {
    const zip = await twoLibraries(page, door === "zip" ? "zip" : "folder");
    await visitX(page);
    expect((await notesOfX(page)).texts).toEqual(BROWSER);

    if (door === "recent") {
      await page.getByRole("button", { name: /Recents/ }).click();
      await page.locator("button.recent").filter({ hasText: FOLDER }).first().click();
    } else if (door === "folder") {
      await page.getByRole("button", { name: "Open a library…" }).click();
    } else {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open a library…" }).click()]);
      await chooser.setFiles({ name: "saved.archie.zip", mimeType: "application/zip", buffer: readFileSync(zip!) });
    }
    await expect(page.getByText(door === "zip" ? /Living in .*saved\.archie\.zip/ : /Living in folder/)).toBeVisible({ timeout: 60_000 });
    expect(await notesOfX(page)).toEqual({ texts: SAVED, damaged: 0 });

    await visitX(page);
    expect(await notesOfX(page)).toEqual({ texts: SAVED, damaged: 0 });
  });
}

test("the first folder autosave after opening it does not put the old exhibit's notes in it", async ({ page }) => {
  await twoLibraries(page, "folder");
  await visitX(page);
  await page.getByRole("button", { name: "Open a library…" }).click();
  await expect(page.getByText(/Living in folder/)).toBeVisible({ timeout: 60_000 });

  // A new title is stored and then mirrored. The first mirror of a folder writes all of it.
  await page.getByRole("button", { name: /^Details — .*Library/ }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Renamed library");
  const titleInFolder = () => page.evaluate(async ({ coreUrl, folder }) => {
    const core = await import(/* @vite-ignore */ coreUrl);
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    return core.loadLibrary(new core.FsaFilesystem(handle)).then((l: any) => l.library.title, () => null);
  }, { coreUrl: CORE_URL, folder: FOLDER });
  await expect.poll(titleInFolder, { timeout: 30_000 }).toBe("Renamed library");
  await expect(page.getByText(/Saved · folder/).first()).toBeVisible({ timeout: 60_000 });
  expect((await notesOfX(page, "folder")).texts).toEqual(SAVED);
});

test("a replace that fails half-way leaves the open exhibit's notes in the browser", async ({ page }) => {
  await twoLibraries(page, "folder");
  await visitX(page);
  await page.evaluate(() => {
    // The first notes write after the old notes are removed fails, and only that one.
    const dirs = FileSystemDirectoryHandle.prototype as any, files = FileSystemFileHandle.prototype as any;
    const remove = dirs.removeEntry, open = files.createWritable;
    let removed = false;
    dirs.removeEntry = function (name: string, ...rest: unknown[]) { removed ||= name === "annotations"; return remove.call(this, name, ...rest); };
    files.createWritable = async function (...args: unknown[]) {
      if (!removed || this.name !== "heads.json") return open.apply(this, args);
      files.createWritable = open;
      (window as any).__failed = true;
      throw new DOMException("no space", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Open a library…" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__failed)).toBe(true);
  await expect.poll(() => notesOfX(page), { timeout: 15_000 }).toEqual({ texts: BROWSER, damaged: 0 });
  await visitX(page);
  expect(await notesOfX(page)).toEqual({ texts: BROWSER, damaged: 0 });
});
