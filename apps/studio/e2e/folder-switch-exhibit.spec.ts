// Every write of the whole library must give each exhibit its own notes, also while another exhibit is
// opening and after another library was opened. App decides whose notes the open session holds, so only a
// drive through App can show it.
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { serveRosettes } from "./local-rosettes.js";
import { expectStored, readStored } from "./stored-text.js";
import { CORE_URL } from "./persisted-targets.js";
import { answerReplace } from "./replace-answer.js";
import { libraryButton, libraryMenu } from "./exhibit-pages.js";

const FOLDER = "picked-folder";
const NOTE_A = "Note of the first exhibit";
const NOTE_B = "Note of the second exhibit";

/** What each exhibit's directory in the bound folder holds: `page` is the notes on its published page,
 *  `data` the notes anywhere in its JSON. */
async function notesInFolder(page: Page, slugs: string[], folder = FOLDER): Promise<{ page: string[]; data: string[] }[]> {
  return readStored(() => page.evaluate(async ({ folder, slugs, notes }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const read = async (file: any): Promise<string> => (await file.getFile()).text();
    const jsonOf = async (dir: any): Promise<string> => {
      let text = "";
      for await (const entry of dir.values()) {
        if (entry.kind === "directory") text += await jsonOf(entry);
        else if (entry.name.endsWith(".json")) text += await read(entry);
      }
      return text;
    };
    const out: { page: string[]; data: string[] }[] = [];
    for (const slug of slugs) {
      const dir = await root.getDirectoryHandle(slug);
      const html = await read(await dir.getFileHandle("index.html")), json = await jsonOf(dir);
      out.push({ page: notes.filter((n) => html.includes(n)), data: notes.filter((n) => json.includes(n)) });
    }
    return out;
  }, { folder, slugs, notes: [NOTE_A, NOTE_B] }));
}

/** The token Archie writes last in every folder write. Empty before the first one. */
async function folderToken(page: Page, folder = FOLDER): Promise<string> {
  return page.evaluate(async (folder) => {
    try {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
      return await (await (await root.getFileHandle(".archie-mirror.json")).getFile()).text();
    } catch { return ""; }
  }, folder);
}

async function addNote(page: Page, note: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const comment = page.locator(".note-editor-region").getByRole("textbox").first();
  await comment.fill(note);
  await comment.blur();
  await expectStored(page, note);
}

async function exhibitWithNote(page: Page, note: string): Promise<string> {
  await openLocalArticle(page);
  await addNote(page, note);
  return new URL(page.url()).hash.split("/")[1]!;
}

async function goToExhibit(page: Page, slug: string): Promise<void> {
  await page.evaluate((s) => { location.hash = `#/${s}`; }, slug);
}

async function openExhibit(page: Page, slug: string): Promise<void> {
  await goToExhibit(page, slug);
  await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible();
}

/** Go to `slug`, run `duringOpen`, and let the exhibit finish opening only after a folder write has read
 *  every exhibit's notes. A folder write reads the notes before it writes its first file, so that first file
 *  is the signal. Image reads are not: an autosave leaves the stored images alone. */
async function writeWhileOpening(page: Page, slug: string, duringOpen: () => Promise<void>): Promise<void> {
  const before = await folderToken(page);
  await page.evaluate((s) => { (window as any).holdThumbs(s); (window as any).folderWriteBegun = false; }, slug);
  await goToExhibit(page, slug);
  await page.waitForFunction(() => (window as any).heldReads.length > 0);
  await duringOpen();
  await page.waitForFunction(() => (window as any).folderWriteBegun, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).releaseThumbs());
  await expect.poll(() => folderToken(page), { timeout: 30_000 }).not.toBe(before);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((folder) => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
    (window as any).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pickFolder ?? folder, { create: true });

    // After `holdThumbs`, reads of that exhibit's stored thumbnails wait for `releaseThumbs`.
    const w = window as any;
    let released: Promise<void>;
    w.holdThumbs = (slug: string) => { w.heldSlug = slug; w.heldReads = []; released = new Promise((r) => { w.releaseThumbs = r; }); };
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () {
      if (w.heldSlug && !this.name.startsWith(".")) { // the directory's own stamp file is read once per image
        const path = (await (await navigator.storage.getDirectory()).resolve(this))?.join("/") ?? "";
        if (!path.startsWith(folder) && path.includes(`/${w.heldSlug}/assets-thumb/`)) {
          w.heldReads.push(path);
          await released;
        }
        if (path.includes(`/${w.heldSlug}/annotations/`)) w.notesRead = true;
      }
      return getFile.call(this);
    };
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      const path = (await (await navigator.storage.getDirectory()).resolve(this)) ?? [];
      if (path[0] === folder && w.failFolder) { w.failFolder = false; w.folderFailed = true; throw new Error("disk full"); }
      if (path[0] === folder) w.folderWriteBegun = true;
      return createWritable.call(this, options);
    };
  }, FOLDER);
});

const EACH_ITS_OWN = [{ page: [NOTE_A], data: [NOTE_A] }, { page: [NOTE_B], data: [NOTE_B] }];

/** Begin to open `slug`, whose pictures cannot be read yet, by `start`. The returned function lets the reads end,
 *  and waits until the opening has read the notes too, which is the last thing that it reads. */
async function openSlowly(page: Page, slug: string, start: () => Promise<unknown>): Promise<() => Promise<void>> {
  await page.evaluate((s) => (window as any).holdThumbs(s), slug);
  await start();
  await page.waitForFunction(() => (window as any).heldReads.length > 0);
  return () => page.evaluate(async () => {
    const w = window as any, frame = () => new Promise(requestAnimationFrame);
    w.notesRead = false;
    w.releaseThumbs();
    while (!w.notesRead) await frame();
    for (let i = 0; i < 10; i++) await frame(); // the page draws what follows from it
  });
}
const plates = (page: Page) => page.locator("[data-plate-id]");
const newExhibit = (page: Page) => page.getByRole("button", { name: /New exhibit/ }).first();

test("an exhibit that opens slowly does not replace the library that the author went to", async ({ page }) => {
  test.setTimeout(120_000);
  const a = await exhibitWithNote(page, NOTE_A);
  const b = await exhibitWithNote(page, NOTE_B);
  const libraryStays = async () => {
    await expect(newExhibit(page)).toBeVisible();
    await expect(plates(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
  };
  await openExhibit(page, a);
  const endFromExhibit = await openSlowly(page, b, () => goToExhibit(page, b));
  await goToExhibit(page, "");
  await expect(newExhibit(page)).toBeVisible();
  await endFromExhibit();
  await libraryStays();

  const endFromLibrary = await openSlowly(page, b, () => goToExhibit(page, b));
  await page.goBack(); // the library is still on screen, so only the address says that the author went back
  await endFromLibrary();
  await libraryStays();
});

test("Back while an exhibit opens slowly shows the one before it, with its own pictures and notes", async ({ page }) => {
  test.setTimeout(120_000);
  const a = await exhibitWithNote(page, NOTE_A);
  const b = await exhibitWithNote(page, NOTE_B);
  await openExhibit(page, a);
  await goToExhibit(page, "");
  const endOfCard = await openSlowly(page, b, () => page.locator(`[data-exhibit="${b}"]`).first().click());
  await page.goBack();
  await expect(plates(page).first()).toBeVisible();
  await endOfCard();
  await expect(page).toHaveURL(new RegExp(`#/${a}$`));
  await expect(plates(page).filter({ hasNot: page.locator('img[src^="blob:"]') })).toHaveCount(0);
  await goToExhibit(page, `${a}/notes`);
  await expect(page.getByText(NOTE_A)).toBeVisible();
  await expect(page.getByText(NOTE_B)).toHaveCount(0);

  await openExhibit(page, a);
  await goToExhibit(page, "");
  await page.getByRole("button", { name: /^All items/ }).click();
  const endOfImage = await openSlowly(page, b, () => page.locator(`button.tile[data-exhibit="${b}"]`).first().click());
  await page.goBack();
  await expect(plates(page).first()).toBeVisible();
  await endOfImage();
  await expect(page).toHaveURL(new RegExp(`#/${a}$`)); // and not at an item
  await expect(plates(page).first()).toBeVisible();
});

test("Back while Keep a copy opens the copy: the copy has its notes, and the exhibit on screen gets none", async ({ page }) => {
  test.setTimeout(120_000);
  await serveRosettes(page);
  const a = await exhibitWithNote(page, NOTE_A);
  await openExhibit(page, a);
  await goToExhibit(page, "voynich-rosettes/notes");
  const rows = page.locator("[data-note-id]");
  await expect(rows.first()).toBeVisible();
  const ofExample = await rows.count();
  await goToExhibit(page, a);
  await expect(plates(page).first()).toBeVisible();
  await goToExhibit(page, "voynich-rosettes");

  const copy = "voynich-rosettes-copy";
  // The directory of the copy cannot be opened once the library lists it: it is stored by then, and opens.
  await page.evaluate((slug) => {
    const w = window as any, listed = FileSystemFileHandle.prototype.createWritable, open = FileSystemDirectoryHandle.prototype.getDirectoryHandle;
    let stored = false;
    const release = new Promise<void>((r) => { w.releaseCopy = r; });
    FileSystemFileHandle.prototype.createWritable = function (options) { stored ||= this.name.startsWith("library.json"); return listed.call(this, options); };
    FileSystemDirectoryHandle.prototype.getDirectoryHandle = async function (name, options) {
      if (stored && name === slug) { w.copyOpens = true; await release; }
      return open.call(this, name, options);
    };
  }, copy);
  await page.getByRole("button", { name: "Keep a copy", exact: true }).click();
  await page.waitForFunction(() => (window as any).copyOpens);
  await page.goBack();
  await expect(plates(page).first()).toBeVisible();
  await page.evaluate(() => (window as any).releaseCopy());
  await expect.poll(() => page.evaluate(() => document.body.inert)).toBe(false);
  await expect(plates(page)).not.toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/${a}$`));

  await page.reload(); // what is stored
  await goToExhibit(page, `${a}/notes`);
  await expect(page.getByText(NOTE_A)).toBeVisible();
  await expect(rows).toHaveCount(1);
  await goToExhibit(page, `${copy}/notes`);
  await expect(rows).toHaveCount(ofExample);
});

// A switch by itself is not an edit, so it writes only to a folder that is behind: here, after a failed write.
test("the folder write that a switch starts gives each exhibit its own notes", async ({ page }) => {
  test.setTimeout(120_000);
  const a = await exhibitWithNote(page, NOTE_A);
  const b = await exhibitWithNote(page, NOTE_B);
  await openExhibit(page, a);
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderToken(page), { timeout: 30_000 }).not.toBe("");
  expect(await notesInFolder(page, [a, b])).toEqual(EACH_ITS_OWN);

  await page.evaluate(() => { (window as any).failFolder = true; });
  await page.getByRole("button", { name: /^1 article/ }).click();
  await addNote(page, "A later note");
  await page.waitForFunction(() => (window as any).folderFailed, null, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /Try again/ })).toBeVisible(); // it has given up by now
  await writeWhileOpening(page, b, async () => {});
  expect(await notesInFolder(page, [a, b])).toEqual(EACH_ITS_OWN);
});

test("a first Save during a switch gives each exhibit its own notes", async ({ page }) => {
  test.setTimeout(120_000);
  const a = await exhibitWithNote(page, NOTE_A);
  const b = await exhibitWithNote(page, NOTE_B);
  await openExhibit(page, a);
  await writeWhileOpening(page, b, () => page.keyboard.press("Control+s"));
  expect(await notesInFolder(page, [a, b])).toEqual(EACH_ITS_OWN);
});

test("a library opened over the open exhibit keeps its own notes", async ({ page }) => {
  test.setTimeout(120_000);
  const OTHER = "other-folder";
  const a = await exhibitWithNote(page, NOTE_A);
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderToken(page), { timeout: 30_000 }).not.toBe("");
  // A second library with the same exhibit, which never gets the note added below.
  await page.evaluate(async ({ from, to }) => {
    const copy = async (src: any, dst: any): Promise<void> => {
      for await (const entry of src.values()) {
        if (entry.kind === "directory") await copy(entry, await dst.getDirectoryHandle(entry.name, { create: true }));
        else {
          const out = await (await dst.getFileHandle(entry.name, { create: true })).createWritable();
          await out.write(await entry.getFile());
          await out.close();
        }
      }
    };
    const root = await navigator.storage.getDirectory();
    await copy(await root.getDirectoryHandle(from), await root.getDirectoryHandle(to, { create: true }));
    (window as any).pickFolder = to;
  }, { from: FOLDER, to: OTHER });
  await addNote(page, NOTE_B);

  await goToExhibit(page, "");
  const before = await folderToken(page, OTHER);
  await libraryMenu(page, "Open a library folder…");
  await answerReplace(page);
  // The confirmed replace ends by naming the opened folder as this library's place.
  await expect(page.getByText(new RegExp(`Saved · .*${OTHER}`))).toBeVisible({ timeout: 30_000 });
  // Nothing has changed since, so Save would do nothing. Detached from the folder, it writes all of it again.
  await libraryMenu(page, "Stop saving to this folder");
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderToken(page, OTHER), { timeout: 30_000 }).not.toBe(before);
  expect(await notesInFolder(page, [a], OTHER)).toEqual([{ page: [NOTE_A], data: [NOTE_A] }]);
});

test("a Save before any exhibit was opened keeps the notes of the one Studio starts on", async ({ page }) => {
  test.setTimeout(120_000);
  const libraryReady = async () => {
    await expect(libraryButton(page)).toBeVisible({ timeout: 20_000 });
    // Until this tab has the writer role it refuses to save, and its first start then stores its own library.
    await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.some((l) => l.name?.startsWith("archie.writer.")))).toBe(true);
    await expectStored(page, '"exhibits"');
  };
  await page.goto("/studio/");
  await libraryReady();
  // An example's address that holds a user's own exhibit: Studio keeps it, and starts on that address.
  const slug = await page.evaluate(async ({ coreUrl, note }) => {
    const store = await import("/studio/src/store.ts" as string);
    const core = await import(/* @vite-ignore */ coreUrl);
    const { DEFAULT_EXHIBITS } = await import("/studio/src/example-exhibits.ts" as string);
    const { slug, id } = DEFAULT_EXHIBITS[0];
    const canvas = new OffscreenCanvas(40, 30);
    canvas.getContext("2d");
    await store.saveAssetFile(slug, "m.png", await canvas.convertToBlob());
    const object = { id: `${id}.o0`, source: "/assets/m.png", label: "m", width: 40, height: 30, mediaType: "image" };
    const meta = await store.loadLibraryMeta();
    await store.saveLibraryMeta({ ...meta, exhibits: meta.exhibits.map((e: any) => (e.slug === slug ? { id, slug, title: "Mine", objects: [object] } : e)) });
    const session = new core.AnnotationSession("tester");
    session.createNote({
      target: { type: "SpecificResource", source: `https://archie.demo/${slug}/canvas/${object.id}`, selector: { type: "FragmentSelector", value: "xywh=pixel:1,1,9,9" } },
      body: { type: "TextualBody", value: note, purpose: "commenting" },
    });
    await session.save(await store.openExhibitAnnotationsDir(slug), { baseUrl: "https://archie.demo/" });
    return slug as string;
  }, { coreUrl: CORE_URL, note: NOTE_A });
  await page.reload();
  await libraryReady();
  await expect(page.locator("button.card").filter({ hasText: "Mine" })).toBeVisible(); // the stored library is on screen
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderToken(page), { timeout: 30_000 }).not.toBe("");
  expect(await notesInFolder(page, [slug])).toEqual([{ page: [NOTE_A], data: [NOTE_A] }]);
});
