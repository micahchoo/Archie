// A library bound to a folder: which copy may replace which, and what Studio says when the folder is behind.
// Permission, a restart and the click that repairs both exist only in a browser. An OPFS directory stands in
// for the picked folder, because the native picker cannot be driven.
import { expect, test, type Page } from "@playwright/test";
import { expectStored } from "./stored-text.js";
import { chooseFiles } from "./from-computer.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { libraryButton, libraryMenu, openExport, tabs } from "./exhibit-pages.js";

const FOLDER = "picked-folder";
test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((folder) => {
    const w = window as any;
    localStorage.setItem("archie.displayName.v1", "Tester");
    const dirs = FileSystemDirectoryHandle.prototype as any;
    // `locked` in localStorage = the browser gives access to the folder again only after a click.
    w.prompts = 0;
    dirs.queryPermission = async () => (localStorage.getItem("test.locked") ? "prompt" : "granted");
    dirs.requestPermission = async () => {
      w.prompts++;
      if (!navigator.userActivation.isActive) throw new DOMException("no user activation", "SecurityError");
      localStorage.removeItem("test.locked");
      return "granted";
    };
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(w.pickFolder ?? folder, { create: true });
    // While `holdFolder` is set, a folder write stops at its first file until `releaseFolder` runs.
    // `failFolder` makes the next one fail.
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      const toFolder = (w.failFolder || w.holdFolder) && (await (await navigator.storage.getDirectory()).resolve(this))?.[0] === folder;
      if (toFolder && w.failFolder) { w.failFolder = false; throw new Error("disk full"); }
      if (toFolder && w.holdFolder) {
        w.holdFolder = false;
        w.folderHeld = true;
        await new Promise<void>((r) => { w.releaseFolder = r; });
      }
      return createWritable.call(this, options);
    };
  }, FOLDER);
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
});

const file = (page: Page, name: string, folder = FOLDER) => page.evaluate(async ([folder, name]) => {
  try {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder!);
    return await (await (await root.getFileHandle(name!)).getFile()).text();
  } catch { return ""; }
}, [folder, name]);
const inFolder = async (page: Page, title: string) => (await file(page, "collection.json")).includes(title);

async function rename(page: Page, title: string): Promise<void> {
  const field = page.getByRole("textbox", { name: "Title" }).first();
  // Of the library in a drawer, of an exhibit on its page.
  const about = tabs(page).getByRole("link", { name: "About" });
  await expect(field.or(about).or(libraryButton(page)).first()).toBeVisible();
  if (await about.isVisible()) await about.click();
  else if (!(await field.isVisible())) await libraryMenu(page, "Library details…");
  await field.fill(title);
  await expectStored(page, title);
}
const closeDetails = (page: Page) => page.keyboard.press("Escape");
const state = (page: Page) => page.locator(".safety-state").first();

/** A library named `title`, saved to the folder. */
async function savedAs(page: Page, title: string): Promise<void> {
  await rename(page, title);
  await closeDetails(page);
  await page.keyboard.press("Control+s");
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  expect(await inFolder(page, title)).toBe(true);
}
const restart = async (page: Page) => {
  await page.reload();
  await expect(state(page)).toHaveText(/folder/, { timeout: 20_000 }); // known only once the stored library is on screen
};
/** What a second computer leaves in the synced folder: its own text and its own token. */
const otherComputerWrites = (page: Page, text: string) => page.evaluate(async ([folder, text]) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder!);
  for (const [name, content] of [["collection.json", text!], [".archie-mirror.json", JSON.stringify({ v: 1, token: "other computer" })]] as const) {
    const w = await (await root.getFileHandle(name, { create: true })).createWritable();
    await w.write(content);
    await w.close();
  }
}, [FOLDER, text]);

test("after a restart, autosave does not write over what another computer left in the folder", async ({ page }) => {
  await savedAs(page, "Mine one");
  await otherComputerWrites(page, "theirs");
  await restart(page);
  await expect(state(page)).toHaveText(/Saved · folder/);
  await rename(page, "Mine two");
  await closeDetails(page);
  await expect(page.getByRole("alert").filter({ hasText: "changed outside Archie" })).toBeVisible();
  expect(await file(page, "collection.json")).toBe("theirs");
  await page.keyboard.press("Control+s"); // told, and saves anyway
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  expect(await inFolder(page, "Mine two")).toBe(true);

  await restart(page); // its own token is not a change by someone else
  await rename(page, "Mine three");
  await expect.poll(() => inFolder(page, "Mine three"), { timeout: 30_000 }).toBe(true);
});

test("a Save during an autosave leaves the newer content in the folder", async ({ page }) => {
  await savedAs(page, "First");
  await page.evaluate(() => { (window as any).failFolder = true; }); // Save is a click only while something is wrong
  await rename(page, "Refused");
  await closeDetails(page);
  const retry = page.getByRole("button", { name: /Try again/ });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { (window as any).holdFolder = true; });
  await rename(page, "Older");
  await page.waitForFunction(() => (window as any).folderHeld, null, { timeout: 30_000 });
  await rename(page, "Newer");
  await closeDetails(page);
  await retry.click();
  // Give a Save that does not wait for the autosave the time to end first.
  await expect.poll(() => inFolder(page, "Newer"), { timeout: 5_000 }).toBe(true).catch(() => {});
  await page.evaluate(() => (window as any).releaseFolder());
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  await page.waitForTimeout(1_500); // a late older write would land here
  expect(await inFolder(page, "Newer")).toBe(true);
});

test("without folder access Studio says what is needed, and the click repairs it", async ({ page }) => {
  await savedAs(page, "Before");
  await page.evaluate(() => localStorage.setItem("test.locked", "1"));
  await restart(page);
  await rename(page, "After");
  await closeDetails(page);
  const act = page.getByRole("button", { name: /Allow access to save/ });
  await expect(act).toBeVisible();
  expect(await page.evaluate(() => (window as any).prompts)).toBe(0);
  if (process.env.FOLDER_SHOTS) for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({ path: `${process.env.FOLDER_SHOTS}${width}.png` });
  }
  expect(await inFolder(page, "After")).toBe(false);
  await act.click();
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  expect(await inFolder(page, "After")).toBe(true);
});

test("a start writes the edits that the last page could not", async ({ page }) => {
  await savedAs(page, "Before");
  await page.evaluate(() => localStorage.setItem("test.locked", "1"));
  await restart(page);
  await rename(page, "Left behind");
  await restart(page);
  await expect(page.getByRole("button", { name: /Allow access to save/ })).toBeVisible(); // not "Saved"
  await page.evaluate(() => localStorage.removeItem("test.locked"));
  await restart(page);
  await expect.poll(() => inFolder(page, "Left behind"), { timeout: 30_000 }).toBe(true);
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
});

/** Copy the saved folder to `to`, and let the picker give that one. */
const copyFolder = (page: Page, to: string) => page.evaluate(async ([from, to]) => {
  const copy = async (src: any, dst: any): Promise<void> => {
    for await (const entry of src.values()) {
      if (entry.kind === "directory") { await copy(entry, await dst.getDirectoryHandle(entry.name, { create: true })); continue; }
      const out = await (await dst.getFileHandle(entry.name, { create: true })).createWritable();
      await out.write(await entry.getFile());
      await out.close();
    }
  };
  const root = await navigator.storage.getDirectory();
  await copy(await root.getDirectoryHandle(from!), await root.getDirectoryHandle(to!, { create: true }));
  (window as any).pickFolder = to;
}, [FOLDER, to]);

test("an empty folder in Recents does not replace the library, and says so", async ({ page }) => {
  await savedAs(page, "Nothing in it"); // the bundled examples are not saved, so this library has no exhibits
  await libraryMenu(page, "Recent libraries…");
  await expect(page.getByRole("button", { name: `Forget ${FOLDER}` })).toHaveCount(0); // the folder in use
  await page.locator("button.recent").click();
  await expect(page.getByText(/no exhibits/)).toBeVisible();
  await expect(page.locator("button.card").first()).toBeVisible();
  await restart(page);
  await expect(page.locator("button.card").first()).toBeVisible();
});

async function newExhibit(page: Page): Promise<void> {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.getByRole("textbox", { name: /title/i }).fill("One");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("heading", { name: /One/ })).toBeVisible();
  await page.evaluate(() => { location.hash = "#/"; });
}

test("a folder that cannot be read is refused with the reason, by the picker and from Recents", async ({ page }) => {
  await newExhibit(page);
  await savedAs(page, "Mine");
  await copyFolder(page, "other-folder");
  await libraryMenu(page, "Open a library folder…");
  await answerReplace(page);
  await expect(page.getByText(/Saved · folder .other-folder/)).toBeVisible({ timeout: 30_000 }); // now in Recents
  await page.evaluate((folder) => { (window as any).pickFolder = folder; }, FOLDER);
  await page.evaluate(() => {
    const dirs = FileSystemDirectoryHandle.prototype as any, open = dirs.getDirectoryHandle;
    dirs.getDirectoryHandle = async function (name: string, ...rest: unknown[]) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (name === "structure" && path?.[0] === "picked-folder") throw new DOMException("the disk did not answer", "NotReadableError");
      return open.call(this, name, ...rest);
    };
  });
  const refused = page.getByText("Couldn't open “picked-folder”: the disk did not answer. Your library was not changed.");
  await libraryMenu(page, "Open a library folder…");
  await answerReplace(page);
  await expect(refused).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await libraryMenu(page, "Recent libraries…");
  await page.locator("button.recent").filter({ hasText: FOLDER }).click();
  await answerReplace(page);
  await expect(refused).toBeVisible();
  await expect(page.getByText(/Saved · folder .other-folder/)).toBeVisible();
  await expect(state(page)).toHaveText(/Saved · folder/);
});

test("an open that fails says why, and the library before it goes on to be saved in its folder", async ({ page }) => {
  await newExhibit(page);
  await savedAs(page, "Whole library");
  await copyFolder(page, "other-folder");
  await page.evaluate(() => {
    const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
    files.createWritable = async function (...args: unknown[]) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (!path?.[1]?.startsWith("lib-") || this.name !== "library.json") return open.apply(this, args);
      files.createWritable = open;
      throw new DOMException("no space left", "QuotaExceededError");
    };
  });
  await libraryMenu(page, "Open a library folder…");
  await answerReplace(page);
  await expect(page.getByText(/other-folder.*not enough space.*Your library was not changed/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Saved · folder .picked-folder/)).toBeVisible();
  await rename(page, "Still the whole library");
  await expect.poll(() => file(page, "exhibits.json"), { timeout: 30_000 }).toContain("Still the whole library");
});

test("a folder that cannot be reached: Try again keeps the newer work of this browser", async ({ page }) => {
  await newExhibit(page);
  await savedAs(page, "First title");
  await page.evaluate(() => {
    const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
    (window as any).reachable = () => { files.createWritable = open; };
    files.createWritable = async function (...args: unknown[]) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (path?.[0] === "picked-folder") throw new DOMException("no access", "NotAllowedError");
      return open.apply(this, args);
    };
  });
  await rename(page, "Newer title");
  const card = page.getByRole("alert"); // one, and it is not red: the work is safe
  await expect(card).toContainText("Your work is safe in this browser", { timeout: 30_000 });
  await expect(state(page)).toHaveText(/Not yet in folder/);
  await page.evaluate(() => (window as any).reachable());
  await page.keyboard.press("Escape"); // the details panel is over it
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => file(page, "exhibits.json"), { timeout: 30_000 }).toContain("Newer title");
  await expect(card).toHaveCount(0);
});

test("when another computer changed the folder, Save first puts this library in a new folder, and the changed one then opens", async ({ page }) => {
  await newExhibit(page);
  await savedAs(page, "Mine one");
  await otherComputerWrites(page, await file(page, "collection.json"));
  await rename(page, "Mine two");
  await closeDetails(page);
  await expect(page.getByRole("alert").filter({ hasText: "changed outside Archie" })).toBeVisible();
  await libraryMenu(page, "Open a library folder…");
  await expect(replaceQuestion(page)).toContainText("This library has no other copy");
  await page.evaluate(() => { (window as any).pickFolder = "my-copy"; });
  await replaceQuestion(page).getByRole("button", { name: "Save first" }).click();
  await expect(replaceQuestion(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/Saved · folder .picked-folder/)).toBeVisible({ timeout: 30_000 });
  expect(await file(page, "collection.json", "my-copy")).toContain("Mine two");
  expect(await inFolder(page, "Mine one")).toBe(true);
});

test("a library that the browser lost comes back from its folder with one click", async ({ page }) => {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, "public/voynich/herbal.jpg");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: /^1 herbal/i }).first()).toBeVisible();
  await page.goto("/studio/");
  await savedAs(page, "Kept in the folder");
  await page.goto("/studio/favicon.svg"); // no Archie there that writes
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry("archie-demo-project", { recursive: true }));
  await page.goto("/studio/");
  await expect(page.getByText(/It was linked to the folder “picked-folder”/)).toBeVisible();
  await page.evaluate(() => { (window as any).showDirectoryPicker = () => { throw new Error("nobody has to look for the folder"); }; });
  await page.getByRole("button", { name: "Open the folder “picked-folder”" }).click();
  await expectStored(page, "Kept in the folder");
  await expect(page.getByText(/It was linked to the folder/)).toHaveCount(0);
});

test("a backup says where the library is, and how to get a second copy", async ({ page }) => {
  const backUp = async () => {
    await openExport(page);
    await page.getByRole("dialog").locator('[data-export="save"]').click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  const said = page.getByRole("status").filter({ hasText: "For a second copy, copy that folder to another disk." });
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, "public/voynich/herbal.jpg");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: /^1 herbal/i }).first()).toBeVisible();
  await page.goto("/studio/");
  await rename(page, "Kept twice");
  await closeDetails(page);
  await backUp(); // the first one asks for the folder
  await expect(said).toContainText("Archie saves your library in the folder “picked-folder”.", { timeout: 60_000 });
  await expect(said).toContainText("This folder is for you. Do not put it online: “Export…” makes the website.");
  expect(await inFolder(page, "Kept twice")).toBe(true);
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
  await backUp(); // and when all was saved before, it says so again
  await expect(said).toContainText("Your library is saved in the folder “picked-folder”.");
  // A folder that could not be written is no backup.
  await said.getByRole("button", { name: "Dismiss" }).click();
  await page.evaluate(() => { (window as any).failFolder = true; });
  await backUp();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(said).toHaveCount(0);
});
