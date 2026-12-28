// Opening a library replaces the one in the browser. The exhibit that was open before must not write its
// notes over an exhibit of the same address in the new library. The unit tests use a fake context, so only
// a drive through App's wiring shows whether the old exhibit is let go.
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { CORE_URL } from "./persisted-targets.js";
import { expectStored } from "./stored-text.js";
import { answerReplace } from "./replace-answer.js";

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
  await expect(page.getByRole("combobox", { name: "View media items as" })).toBeVisible();
};
/** Visit `x`, so that Studio holds it, and go back. */
const visitX = async (page: Page) => { await openX(page); await page.keyboard.press("Escape"); await libraryShown(page); };

const SAVED = ["saved 1", "saved 2", "saved 3", "saved 4"];
const BROWSER = ["browser 1", "browser 2", "browser 3"];

/** Save a library whose `x` has the SAVED notes, then give the browser's own `x` the BROWSER notes.
 *  Returns the zip, for a browser that saves as one. */
async function twoLibraries(page: Page, as: "folder" | "zip"): Promise<string | null> {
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
    await answerReplace(page);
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
  await answerReplace(page);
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

/** The names in the working store that hold a library. */
const librariesStored = (page: Page) => page.evaluate(async () => {
  const names: string[] = [];
  const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
  for await (const name of (project as any).keys()) if (name === "library.json" || name.startsWith("lib-")) names.push(name);
  return names;
});
/** From now on, a write of `name` inside the incoming library calls `act`. */
const onIncomingWrite = (page: Page, name: string, act: "fail once" | "never end") => page.evaluate(({ name, act }) => {
  const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
  files.createWritable = async function (...args: unknown[]) {
    const path = await (await navigator.storage.getDirectory()).resolve(this);
    if (!path?.[1]?.startsWith("lib-") || this.name !== name) return open.apply(this, args);
    (window as any).__reached = true;
    if (act === "never end") return new Promise(() => {});
    files.createWritable = open;
    throw new DOMException("full", "QuotaExceededError");
  };
}, { name, act });
const reached = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).__reached), { timeout: 30_000 }).toBe(true);

test("no space for the new library: the old one stays, open and complete, and the person is told", async ({ page }) => {
  await twoLibraries(page, "folder");
  await visitX(page);
  await onIncomingWrite(page, "heads.json", "fail once");
  await page.getByRole("button", { name: "Open a library…" }).click();
  await answerReplace(page);
  await reached(page);
  await expect(page.getByRole("status")).toContainText([/not enough space.*Your library was not changed/s]);
  await expect.poll(() => librariesStored(page)).toEqual(["library.json"]);
  expect(await notesOfX(page)).toEqual({ texts: BROWSER, damaged: 0 });
  await visitX(page);
  expect(await notesOfX(page)).toEqual({ texts: BROWSER, damaged: 0 });
});

test("a reload in the middle of opening a library shows the old one, whole; the next open works", async ({ page }) => {
  await twoLibraries(page, "folder");
  await visitX(page);
  await onIncomingWrite(page, "library.json", "never end"); // the last file of the incoming library
  await page.getByRole("button", { name: "Open a library…" }).click();
  await answerReplace(page);
  await reached(page);
  expect(await librariesStored(page)).toHaveLength(2);

  await page.reload();
  await started(page);
  expect(await notesOfX(page)).toEqual({ texts: BROWSER, damaged: 0 });
  await expect.poll(() => librariesStored(page)).toEqual(["library.json"]); // the part of the new one is gone
  await visitX(page);
  expect(await notesOfX(page)).toEqual({ texts: BROWSER, damaged: 0 });

  await page.getByRole("button", { name: "Open a library…" }).click();
  await answerReplace(page);
  await expect(page.getByText(/Living in folder/)).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => librariesStored(page)).toEqual([expect.stringMatching(/^lib-/)]); // and now the old one
  await page.reload();
  await started(page);
  await expect(page.getByText(/Living in folder/)).toBeVisible();
  await visitX(page);
  expect(await notesOfX(page)).toEqual({ texts: SAVED, damaged: 0 });
  const image = await page.evaluate(async () => (await (await import("/studio/src/store.ts" as string)).readAssetBlob("x", "m.png"))?.size ?? 0);
  expect(image).toBeGreaterThan(0);
});

test("the first screen does not wait for the removal of an old library, and that begins only after it", async ({ page }) => {
  await page.goto("/studio/");
  await started(page);
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
    await project.getDirectoryHandle("lib-unfinished", { create: true });
  });
  await page.addInitScript(() => {
    FileSystemDirectoryHandle.prototype.removeEntry = function (name: string) {
      (window as any).__removing = { name, opening: document.body.innerText.includes("Opening the library") };
      return new Promise(() => {}); // it never ends
    };
  });
  await page.reload();
  await libraryShown(page);
  await expect.poll(() => page.evaluate(() => (window as any).__removing)).toEqual({ name: "lib-unfinished", opening: false });
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await expect(page.getByText("Start empty", { exact: true })).toBeVisible();
});

test("the start says that the work is still there when the file that names the library is lost", async ({ page }) => {
  await page.goto("/studio/boot-error.js"); // Studio's origin and storage, none of its code
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project", { create: true });
    const w = await (await (await project.getDirectoryHandle("lib-mine", { create: true })).getFileHandle("library.json", { create: true })).createWritable();
    await w.write('{"title":"My own library","exhibits":[]}');
    await w.close();
  });
  await page.goto("/studio/");
  await expect(page.getByRole("alert")).toContainText('Your work is still there (in "lib-mine")');
  expect(await page.evaluate(async () => {
    const names: string[] = [];
    for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project") as any).keys()) names.push(name);
    return names;
  })).toEqual(["lib-mine"]);
});

test("a read-only tab starts again when the other tab opens another library", async ({ page, context }) => {
  await twoLibraries(page, "folder");
  const reader = await context.newPage();
  await reader.goto("/studio/");
  await expect(reader.getByRole("button", { name: "Take over editing" })).toBeVisible({ timeout: 20_000 });
  await reader.evaluate(() => { (window as any).__before = true; });
  await page.getByRole("button", { name: "Open a library…" }).click();
  await answerReplace(page);
  await expect(page.getByText(/Living in folder/)).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => reader.evaluate(() => (window as any).__before).catch(() => true), { timeout: 20_000 }).toBeUndefined();
  await openX(reader);
  expect(await notesOfX(reader)).toEqual({ texts: SAVED, damaged: 0 });
});
