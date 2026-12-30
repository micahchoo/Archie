// The header says where the work is kept and if it is safe. The act that a person may owe is a button beside
// that. One failed save speaks in one place, on every screen, and Try again writes the same thing again.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { expectStored } from "./stored-text.js";
import { libraryMenu, toPage } from "./exhibit-pages.js";

test.setTimeout(90_000);
const native: string[] = [];
test.beforeEach(async ({ page }) => {
  native.length = 0;
  page.on("dialog", (d) => { native.push(d.message()); void d.dismiss(); });
  await page.addInitScript(() => {
    const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
    files.createWritable = async function (...args: unknown[]) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if ((window as any).deviceFull && path?.[0] !== "my-files") throw new DOMException("device full", "QuotaExceededError");
      return open.apply(this, args);
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if ((window as any).parkingFull) throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
    (window as any).showSaveFilePicker = async () =>
      (await (await navigator.storage.getDirectory()).getDirectoryHandle("my-files", { create: true })).getFileHandle("copy.archie.zip", { create: true });
  });
});
test.afterEach(() => expect(native).toEqual([]));

const deviceFull = (page: Page, full: boolean) => page.evaluate((on) => { (window as any).deviceFull = on; }, full);
const status = (page: Page) => page.locator(".safety-state");
const problem = (page: Page) => page.getByRole("alert").filter({ hasText: "couldn't be stored" });
const tryAgain = (page: Page) => page.getByRole("button", { name: "Try again", exact: true });
const toLibrary = async (page: Page) => {
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Exhibits", exact: true }).click();
};
async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
}

test("the status says where the work is, and the button only says Save to disk", async ({ page }) => {
  await page.goto("/studio/#/");
  await expect(status(page)).toHaveAttribute("aria-busy", "false");
  await expect(status(page)).toHaveText(""); // nothing of the person is here yet, so there is nothing to lose
  await expect(page.getByRole("button", { name: "Save to disk" })).toHaveCount(0);
  await openLocalArticle(page);
  await addNote(page, "A first note");
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  await toLibrary(page);
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  await expect(page.getByText("this browser")).toHaveCount(1); // said once
  const act = page.getByRole("button", { name: "Save to disk", exact: true });
  expect((await act.boundingBox())!.height).toBeGreaterThanOrEqual(24);
});

test("a note that could not be stored: Try again stores it, also after the author left the exhibit", async ({ page }) => {
  await openLocalArticle(page);
  await addNote(page, "Stored at once");
  await expectStored(page, "Stored at once");
  await deviceFull(page, true);
  await addNote(page, "Written on a full disk");
  await expect(problem(page)).toContainText("no space left");
  await expect(status(page)).toHaveText(/Not saved/);
  await toLibrary(page);
  await expect(problem(page)).toHaveCount(1); // the same message, on this screen too

  await tryAgain(page).click();
  await expect(problem(page)).toContainText("That did not work"); // still full
  await expect(page.getByRole("dialog")).toHaveCount(0); // and no form for a new file

  await page.getByRole("button", { name: "Download a copy" }).click();
  await expect.poll(() => page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("my-files", { create: true });
    return dir.getFileHandle("copy.archie.zip").then((f) => f.getFile()).then((f) => f.size, () => 0);
  }), { timeout: 30_000 }).toBeGreaterThan(1_000);

  await deviceFull(page, false);
  await tryAgain(page).click();
  await expectStored(page, "Written on a full disk");
  await expect(problem(page)).toHaveCount(0);
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
});

test("a note that could not be stored is there when the author comes back to the exhibit, and after a reload", async ({ page }) => {
  await openLocalArticle(page);
  await addNote(page, "Stored at once");
  await expectStored(page, "Stored at once");
  await deviceFull(page, true);
  await addNote(page, "Written on a full disk");
  await expect(problem(page)).toHaveCount(1);
  const place = page.url();
  await toLibrary(page);
  await page.getByRole("button", { name: /^Examples/ }).click();
  await page.locator('[data-exhibit="voynich-rosettes"]').click();
  await expect(page).toHaveURL(/voynich-rosettes/);
  await page.evaluate((url) => { location.hash = new URL(url).hash; }, place);
  const notes = page.getByRole("list", { name: "Notes on this item" });
  await expect(notes.getByText("Written on a full disk")).toBeVisible();
  await expect(problem(page)).toHaveCount(1);
  await page.reload(); // which also gives the device its space back
  await expect(notes.getByText("Written on a full disk")).toBeVisible();
  await expect(notes.getByText("Stored at once")).toBeVisible();
  await expectStored(page, "Written on a full disk");
});

test("a reload keeps a note that could not be stored, and when the browser cannot keep it at all, it asks first", async ({ page }) => {
  await openLocalArticle(page);
  await deviceFull(page, true);
  await page.evaluate(() => { (window as any).parkingFull = true; });
  await addNote(page, "Written on a full disk");
  await expect(problem(page)).toHaveCount(1);
  const reload = () => page.evaluate(() => { location.reload(); });
  await reload();
  await expect.poll(() => native.length).toBe(1); // the question, which the author answers with Stay
  native.length = 0;
  const note = page.getByRole("list", { name: "Notes on this item" }).getByText("Written on a full disk");
  await expect(note).toBeVisible();

  await page.evaluate(() => { (window as any).parkingFull = false; });
  await Promise.all([page.waitForEvent("load"), reload()]); // with no question. It also gives the device its space back
  await expect(note).toBeVisible();
  await expectStored(page, "Written on a full disk");
});

test("deleting the exhibit whose notes could not be stored ends the message", async ({ page }) => {
  await openLocalArticle(page);
  await addNote(page, "Stored at once");
  await expectStored(page, "Stored at once");
  await deviceFull(page, true);
  await addNote(page, "Lost with the exhibit");
  await expect(problem(page)).toHaveCount(1);
  await toLibrary(page);
  await page.getByRole("button", { name: /^Examples/ }).click();
  await page.locator('[data-exhibit="voynich-rosettes"]').click(); // the notes are of an exhibit that is not open now
  await expect(page).toHaveURL(/voynich-rosettes/);
  await expect(problem(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Exhibits", exact: true }).click();
  await deviceFull(page, false);
  await page.locator(".card").first().click();
  await toPage(page, "About");
  await page.getByRole("button", { name: /Delete exhibit/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete exhibit" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(problem(page)).toHaveCount(0);
});

test("a folder that failed is not spoken of after Archie stopped saving there", async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ["queryPermission", "requestPermission"]) (FileSystemDirectoryHandle.prototype as any)[name] = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("my-folder", { create: true });
  });
  await openLocalArticle(page);
  await toLibrary(page);
  await page.getByRole("button", { name: "Save to disk", exact: true }).click();
  await expect(status(page)).toHaveText(/Saved · folder/, { timeout: 30_000 });
  await page.evaluate(() => {
    const files = FileSystemFileHandle.prototype as any, open = files.createWritable;
    files.createWritable = async function (...args: unknown[]) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (path?.[0] === "my-folder") throw new DOMException("no access", "NotAllowedError");
      return open.apply(this, args);
    };
  });
  await page.locator(".card").first().click();
  await toPage(page, "About");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("A newer title");
  await page.getByRole("button", { name: "Exhibits", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your work is safe in this browser", { timeout: 30_000 });
  await libraryMenu(page, "Stop saving to this folder");
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a browser that has no storage does not say that the work is saved", async ({ page }) => {
  await page.addInitScript(() => { delete (StorageManager.prototype as any).getDirectory; });
  await page.goto("/studio/#/");
  await expect(status(page)).toHaveText(/Not kept · this browser has no storage/);
});
