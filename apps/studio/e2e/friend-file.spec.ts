// A colleague sends their library as one .archie.zip. Each way that a person tries to open it must open it, or say
// what to do. And a Save, or a site, never writes over the person's own files in the folder that they choose.
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { libraryMenu, openExport, storedNotes } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { expectStored, readStored } from "./stored-text.js";

test.setTimeout(120_000);
const NAME = "archie.displayName.v1";

/** A page where the picker gives the OPFS directory `chosen`. The native one cannot be driven. */
async function chrome(page: Page, name?: string): Promise<void> {
  await page.addInitScript(([key, name]) => {
    if (name) localStorage.setItem(key!, name);
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pick ?? "chosen", { create: true });
  }, [NAME, name ?? ""]);
}
const start = async (page: Page) => { await page.goto("/studio/"); await expectStored(page, '"exhibits"'); };

async function addNote(page: Page, text: string, answerName?: () => Promise<void>): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  await answerName?.();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
async function toLibrary(page: Page): Promise<void> {
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
}

let sent: Buffer; // what the colleague sends: one exhibit, one note
async function colleague(browser: Browser, name: string): Promise<Buffer> {
  const page = await (await browser.newContext()).newPage();
  await page.addInitScript(([key, name]) => {
    if (name) localStorage.setItem(key!, name);
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker;
  }, [NAME, name]);
  await openLocalArticle(page);
  await addNote(page, "From the colleague");
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  const bytes = readFileSync(await saved.path());
  await page.context().close();
  return bytes;
}
test.beforeAll(async ({ browser, baseURL }) => {
  const context = browser.newContext.bind(browser);
  sent = await colleague({ newContext: () => context({ baseURL: baseURL! }) } as unknown as Browser, ""); // no name: such notes are somebody else's too
});

const FILE = "lower-marsh.archie.zip";
const file = (name = FILE, buffer = sent) => ({ name, mimeType: "application/zip", buffer });
/** A stored zip with one small file in it, as a camera or a file manager makes. */
const ordinaryZip = (): Buffer => {
  const name = Buffer.from("beach.jpg"), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length, 16);
  return Buffer.concat([local, name, central, name, end]);
};
/** Drop a file on the page as a person does. */
async function drop(page: Page, target: string, f: { name: string; buffer: Buffer }): Promise<void> {
  const data = await page.evaluateHandle(([name, b64]) => {
    // A made-up drop has the file, but not the entry that a real one has.
    DataTransferItem.prototype.webkitGetAsEntry = function () {
      const f = this.getAsFile()!;
      return { isFile: true, isDirectory: false, name: f.name, file: (ok: (f: File) => void) => ok(f) } as any;
    };
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64!), (c) => c.charCodeAt(0))], name!, { type: "application/zip" }));
    return dt;
  }, [f.name, f.buffer.toString("base64")]);
  await page.dispatchEvent(target, "dragover", { dataTransfer: data });
  await page.dispatchEvent(target, "drop", { dataTransfer: data });
}
const opened = (page: Page, name = FILE) => expect(page.getByText(`Saved · file “${name}”`)).toBeVisible({ timeout: 30_000 });
const said = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

/** Write text files into the OPFS directory `dir`. */
const put = (page: Page, dir: string, files: Record<string, string>) => page.evaluate(async ([dir, files]) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir as string, { create: true });
  for (const [name, text] of Object.entries(files as Record<string, string>)) {
    const w = await (await root.getFileHandle(name, { create: true })).createWritable();
    await w.write(text); await w.close();
  }
}, [dir, files] as const);
const putBytes = (page: Page, dir: string, f: { name: string; buffer: Buffer }) => page.evaluate(async ([dir, name, b64]) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir!, { create: true });
  const w = await (await root.getFileHandle(name!, { create: true })).createWritable();
  await w.write(Uint8Array.from(atob(b64!), (c) => c.charCodeAt(0))); await w.close();
}, [dir, f.name, f.buffer.toString("base64")]);
const names = (page: Page, ...path: string[]) => readStored(() => page.evaluate(async (path) => {
  let at = await navigator.storage.getDirectory();
  for (const p of path) at = await at.getDirectoryHandle(p);
  const out: string[] = [];
  for await (const n of (at as any).keys()) out.push(n);
  return out.sort();
}, path));
const read = (page: Page, ...path: string[]) => readStored(() => page.evaluate(async (path) => {
  let at = await navigator.storage.getDirectory();
  for (const p of path.slice(0, -1)) at = await at.getDirectoryHandle(p);
  return (await (await at.getFileHandle(path.at(-1)!)).getFile()).text();
}, path));

test.describe("opening the file", () => {
  test.beforeEach(async ({ page }) => { await chrome(page, "Ben"); await start(page); });

  test("the menu has a row for a file and a row for a folder", async ({ page }) => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), libraryMenu(page, "Open a library file…")]);
    await chooser.setFiles(file());
    await opened(page);
    await expect(said(page, `Opened “${FILE}”.`)).toContainText(/^\s*Opened “.*”\. It has \d+ items? and 1 note\.\s*$/);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Open a library folder…" })).toBeVisible();
  });

  test("the empty page offers it too", async ({ page }) => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open a library file…" }).click()]);
    await chooser.setFiles(file());
    await opened(page);
  });

  test("a drop on the library page opens it", async ({ page }) => {
    await drop(page, "main.library", file());
    await opened(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("New exhibit, From this computer, opens it, and asks before it replaces work", async ({ page }) => {
    await openLocalArticle(page);
    await addNote(page, "Mine");
    await toLibrary(page);
    await page.getByRole("button", { name: /New exhibit/ }).first().click();
    await chooseFiles(page, file());
    await expect(replaceQuestion(page)).toContainText(FILE);
    await replaceQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await drop(page, "main.library", file());
    await answerReplace(page);
    await opened(page);
  });

  test("a drop on an open exhibit and on an open item asks too", async ({ page }) => {
    await openLocalArticle(page);
    await addNote(page, "Mine");
    await drop(page, ".canvas-area, .stage, .editor-stage, main", file());
    await replaceQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("link", { name: /^Items/ }).click();
    await drop(page, "main.overview", file());
    await answerReplace(page);
    await opened(page);
  });

  test("a folder that holds only the file opens the file", async ({ page }) => {
    await putBytes(page, "chosen", file());
    await libraryMenu(page, "Open a library folder…");
    await opened(page);
  });

  test("a folder that holds a library folder opens that one, and two are named", async ({ page }) => {
    await openLocalArticle(page);
    await put(page, "chosen", { "index.html": "mine" });
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “Archie Library”")).toBeVisible({ timeout: 60_000 });
    await toLibrary(page);
    await libraryMenu(page, "Open a library folder…");
    await answerReplace(page);
    await expect(page.getByText("Saved · folder “Archie Library”")).toBeVisible({ timeout: 60_000 });
    await putBytes(page, "chosen", file());
    await libraryMenu(page, "Open a library folder…");
    await expect(said(page, "more than one library")).toContainText(FILE);
    await expect(said(page, "more than one library")).toContainText("Archie Library");
  });

  test("the clean-up of unused media waits while a dropped library is still being opened", async ({ page }) => {
    await page.evaluate(() => {
      const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
      files.createWritable = async function (...args: unknown[]) {
        const path = await (await navigator.storage.getDirectory()).resolve(this);
        if (path?.[1]?.startsWith("lib-") && this.name === "library.json") { // its media are stored, and nothing names them yet
          (window as any).held = true;
          await new Promise<void>((r) => { (window as any).release = r; });
        }
        return open.apply(this, args);
      };
    });
    await drop(page, "main.library", file());
    await page.waitForFunction(() => (window as any).held);
    await page.getByRole("button", { name: "Help" }).click();
    await page.getByRole("menuitem", { name: "About this app" }).click();
    const row = page.getByRole("dialog", { name: "About this app" }).locator(".row", { hasText: "Unused media" });
    await expect(row).toContainText("An import is not finished yet");
    await expect(row.getByRole("button", { name: /^Free/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as any).release());
    await opened(page);
    await page.locator("button.card").first().click();
    await expect.poll(() => page.locator("[data-plate-id] img").evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length)).toBe(5);
  });

  test("an ordinary zip says what it is and what to do", async ({ page }) => {
    await drop(page, "main.library", { name: "holiday.zip", buffer: ordinaryZip() });
    await expect(said(page, "“holiday.zip”")).toContainText("ordinary zip file");
    await expect(said(page, "“holiday.zip”")).toContainText(/unzip/i);
  });
});

test("a browser without a folder picker has the file row only", async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });
  await start(page);
  await drop(page, "main.library", file());
  await opened(page);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Open a library file…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Open a library folder…" })).toHaveCount(0);
});

test.describe("a folder that has the person's own files", () => {
  const OWN = { "index.html": "my own page", "collection.json": "my own list", "voynich-2": "a file with an exhibit's name" };
  test.beforeEach(async ({ page }) => { await chrome(page, "Ben"); });
  const nameLibrary = async (page: Page, title: string) => {
    await toLibrary(page);
    await libraryMenu(page, "Library details…");
    await page.getByRole("textbox", { name: "Title" }).fill(title);
    await expectStored(page, title);
    await page.keyboard.press("Escape");
  };
  const untouched = async (page: Page) => { for (const [name, text] of Object.entries(OWN)) expect(await read(page, "chosen", name)).toBe(text); };

  test("Save makes a folder of its own there, says where, and goes on in it after a restart", async ({ page }) => {
    await openLocalArticle(page);
    await nameLibrary(page, "Lower Marsh: 1931");
    await put(page, "chosen", { ...OWN, "lower marsh 1931": "a file in the way" });
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “Lower Marsh 1931 2”")).toBeVisible({ timeout: 60_000 });
    await expect(said(page, "inside “chosen”")).toContainText("Lower Marsh 1931 2");
    await untouched(page);
    expect(await names(page, "chosen")).toEqual(["Lower Marsh 1931 2", "collection.json", "index.html", "lower marsh 1931", "voynich-2"].sort());

    await page.reload();
    await expect(page.getByText("Saved · folder “Lower Marsh 1931 2”")).toBeVisible({ timeout: 30_000 });
    await libraryMenu(page, "Library details…");
    await page.getByRole("textbox", { name: "Title" }).fill("A new name");
    await expect.poll(() => read(page, "chosen", "Lower Marsh 1931 2", "collection.json"), { timeout: 30_000 }).toContain("A new name");
    await page.keyboard.press("Escape");
    await untouched(page);

    // Another computer wrote there: the autosave stops, as in any linked folder.
    await page.evaluate(async () => {
      const at = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("chosen")).getDirectoryHandle("Lower Marsh 1931 2");
      const w = await (await at.getFileHandle(".archie-mirror.json", { create: true })).createWritable();
      await w.write('{"v":1,"token":"other"}'); await w.close();
    });
    await libraryMenu(page, "Library details…");
    await page.getByRole("textbox", { name: "Title" }).fill("Third name");
    await expect(page.getByRole("alert").filter({ hasText: "changed outside Archie" })).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await libraryMenu(page, "Recent libraries…");
    await page.locator("button.recent").filter({ hasText: "Lower Marsh 1931 2" }).click();
    await answerReplace(page);
    await expect(page.getByRole("heading", { name: "A new name" })).toBeVisible({ timeout: 30_000 });
  });

  test("an empty folder, and the library's own folder, are used themselves", async ({ page }) => {
    await openLocalArticle(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
    await toLibrary(page);
    await libraryMenu(page, "Stop saving to this folder");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
    expect(await names(page, "chosen")).not.toContain("Archie Library");
  });

  test("another library's folder is not written over", async ({ page }) => {
    await start(page);
    await drop(page, "main.library", file());
    await opened(page);
    await libraryMenu(page, "Stop saving to this file");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
    const before = await read(page, "chosen", "collection.json");
    await page.evaluate(async () => { // a new browser, but for the folder
      localStorage.clear();
      await (await navigator.storage.getDirectory()).removeEntry("archie-demo-project", { recursive: true });
    });
    await openLocalArticle(page);
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “Archie Library”")).toBeVisible({ timeout: 60_000 });
    expect(await read(page, "chosen", "collection.json")).toBe(before);
  });

  test("a folder where nothing may be written says so, and nothing is linked", async ({ page }) => {
    await openLocalArticle(page);
    await put(page, "chosen", OWN);
    await page.evaluate(() => {
      const dirs = FileSystemDirectoryHandle.prototype as any, open = dirs.getDirectoryHandle;
      dirs.getDirectoryHandle = async function (name: string, o?: { create?: boolean }) {
        if (o?.create && this.name === "chosen") throw new DOMException("read only", "NoModificationAllowedError");
        return open.call(this, name, o);
      };
    });
    await page.keyboard.press("Control+s");
    await expect(page.getByRole("alert").filter({ hasText: "“chosen”" })).toContainText("Choose another folder");
    await untouched(page);
    await expect(page.getByText(/Saved · folder/)).toHaveCount(0);
  });

  test("a site goes into a folder of its own, and the next one replaces it there", async ({ page }) => {
    await openLocalArticle(page);
    await nameLibrary(page, "Lower Marsh 1931");
    await put(page, "chosen", OWN);
    for (let round = 0; round < 2; round++) {
      await openExport(page);
      await page.locator('[data-export="folder-viewer"]').click();
      await expect(page.getByRole("heading", { name: "Your site is in chosen/Lower Marsh 1931 website." })).toBeVisible({ timeout: 60_000 });
      await page.keyboard.press("Escape");
    }
    await untouched(page);
    expect(await names(page, "chosen")).toEqual(["Lower Marsh 1931 website", "collection.json", "index.html", "voynich-2"].sort());
  });

  // A save holds earlier versions and deleted notes, and all that is in this folder goes online (ADR-0028).
  test("a save does not go into a website, nor a website into a save", async ({ page }) => {
    await openLocalArticle(page);
    await openExport(page);
    await page.locator('[data-export="folder-viewer"]').click();
    await expect(page.getByRole("heading", { name: "Your site is in chosen." })).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press("Escape");
    const site = await names(page, "chosen");
    await page.keyboard.press("Control+s");
    await expect(page.getByRole("alert").filter({ hasText: "“chosen” is a website that Archie made" })).toContainText("Choose another folder for your library");
    expect(await names(page, "chosen")).toEqual(site);
    await expect(page.getByText(/Saved · folder/)).toHaveCount(0);

    await page.evaluate(() => ((window as any).pick = "backup"));
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved · folder “backup”")).toBeVisible({ timeout: 60_000 });
    const save = await names(page, "backup");
    await openExport(page);
    await page.locator('[data-export="folder-viewer"]').click();
    await expect(page.getByText("Choose another folder for the website")).toBeVisible({ timeout: 60_000 });
    expect(await names(page, "backup")).toEqual(save);
  });
});

test.describe("a name for the friend's notes", () => {
  const prompt = (page: Page) => page.getByRole("dialog", { name: "Your display name" });
  const openFriend = async (page: Page) => {
    await chrome(page);
    await start(page);
    await drop(page, "main.library", file());
    await opened(page);
    await expect(prompt(page)).toHaveCount(0);
    await page.locator("button.card").first().click();
    await page.getByRole("button", { name: /^1 article\b/ }).click();
  };
  const row = (page: Page, text: string) => page.getByRole("list", { name: "Notes on this item" }).getByRole("listitem").filter({ hasText: text });
  const by = async (page: Page, text: string) => (await storedNotes(page, "voynich-2")).find((n) => n.text === text)?.by;

  test("is asked at the first note, also after a restart, and that note gets it", async ({ page }) => {
    await openFriend(page);
    await page.reload();
    await addNote(page, "From Cleo", async () => {
      await prompt(page).getByRole("textbox").fill("Cleo");
      await prompt(page).getByRole("button", { name: "Use this name" }).click();
      await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toBeFocused();
    });
    expect(await by(page, "From Cleo")).toBe("Cleo");
    expect(await by(page, "From the colleague")).toBe("anonymous");
    await expect(row(page, "From Cleo")).toContainText("You · ");
    await expect(row(page, "From Cleo")).not.toContainText("without a name");
    await addNote(page, "The next one");
    expect(await by(page, "The next one")).toBe("Cleo");
  });

  test("is asked at the first change of a note that is there, when the change is ready, and that note gets it", async ({ page }) => {
    await openFriend(page);
    const editor = page.locator(".note-editor-region"), words = editor.getByRole("textbox").first();
    const change = async (text: string) => {
      await page.locator("button[data-note-id]").first().click();
      await words.fill(text);
      await editor.getByRole("textbox").last().focus(); // the words are in the note now, and its form is still open
      await expect(prompt(page)).toHaveCount(0);
      await editor.getByRole("button", { name: "Done" }).click();
      await expectStored(page, text);
    };
    await page.locator("button[data-note-id]").first().click();
    await editor.getByRole("button", { name: "Done" }).click();
    await expect(editor).toHaveCount(0);
    await expect(prompt(page)).toHaveCount(0); // it was only read
    await change("Cleo knows more");
    await prompt(page).getByRole("textbox").fill("Cleo");
    await page.keyboard.press("Enter");
    await expect(prompt(page)).toHaveCount(0);
    await expect.poll(() => by(page, "Cleo knows more")).toBe("Cleo");
    await expect(row(page, "Cleo knows more")).toContainText("Note without a name · Last edited by You");
    await change("Cleo knows it all");
    await expect(editor).toHaveCount(0);
    await expect(prompt(page)).toHaveCount(0);
  });

  test("is not asked when only a tag comes to the words of another person, and the note does not get it", async ({ page }) => {
    await openFriend(page);
    await page.locator("button[data-note-id]").first().click();
    const editor = page.locator(".note-editor-region");
    await editor.getByLabel("Tags (comma-separated)").fill("seen");
    await editor.getByRole("button", { name: "Done" }).click();
    await expectStored(page, "seen");
    await expect(editor).toHaveCount(0);
    await expect(prompt(page)).toHaveCount(0);
    expect(await by(page, "From the colleague")).toBe("anonymous");
  });

  test("can be skipped, and is then not asked again for this library", async ({ page }) => {
    await openFriend(page);
    await addNote(page, "No name", async () => { await prompt(page).getByRole("button", { name: "Skip for now" }).click(); });
    await addNote(page, "Again no name");
    await expect(prompt(page)).toHaveCount(0);
    expect(await by(page, "No name")).toBe("anonymous");
  });

  test("a note without words gets the name too, and one Undo removes it", async ({ page }) => {
    await openFriend(page);
    await page.getByRole("button", { name: "Box", exact: true }).click();
    const plate = (await page.locator(".canvas-plate").boundingBox())!;
    await page.mouse.move(plate.x + plate.width * 0.45, plate.y + plate.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(plate.x + plate.width * 0.45 + 60, plate.y + plate.height * 0.4 + 60, { steps: 5 });
    await page.mouse.up();
    await prompt(page).getByRole("textbox").fill("Cleo");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await storedNotes(page, "voynich-2")).map((n) => n.by).sort()).toEqual(["Cleo", "anonymous"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await storedNotes(page, "voynich-2")).length).toBe(1);
  });

  test("nobody is asked in a library of their own", async ({ page }) => {
    await chrome(page);
    await openLocalArticle(page);
    await addNote(page, "Mine");
    await expect(prompt(page)).toHaveCount(0);
  });
});

test("the next day, one press goes on where the work stopped", async ({ page, context }) => {
  await chrome(page, "Ben");
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Notes/ }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await page.close();
  const next = await context.newPage();
  await next.goto("/studio/");
  await next.getByRole("button", { name: "Go on with voynich, Notes" }).click();
  await expect(next).toHaveURL(/voynich-2\/notes$/);
});
