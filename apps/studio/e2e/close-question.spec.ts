// The browser asks before the page goes when a library has a file, and that file does not have the last changes. It asks
// nothing else, or people learn to press Leave without reading.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { libraryMenu, openExport } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { expectStored } from "./stored-text.js";

test.setTimeout(90_000);
const status = (page: Page) => page.locator(".safety-state");
const asked = new WeakMap<Page, number>();
test.beforeEach(({ page }) => {
  asked.set(page, 0);
  page.on("dialog", (d) => { asked.set(page, asked.get(page)! + 1); void d.dismiss(); });
});
/** Does the browser ask? A page with no question goes, so then this one starts again. */
async function asks(page: Page): Promise<boolean> {
  const before = asked.get(page)!;
  await page.reload({ timeout: 6000 }).catch(() => {});
  return asked.get(page)! > before;
}
async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
async function saveFile(page: Page): Promise<Buffer> {
  await page.keyboard.press("ControlOrMeta+s");
  const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return readFileSync(await down.path());
}
const onlyFiles = (page: Page) => page.addInitScript(() => { localStorage.setItem("archie.displayName.v1", "Ada"); delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });

test("a library from a file: it asks while the file lacks a note, not before, and not after a save", async ({ page, browser, baseURL }) => {
  const teacher = await (await browser.newContext({ baseURL: baseURL! })).newPage();
  await onlyFiles(teacher);
  await openLocalArticle(teacher);
  await addNote(teacher, "What do you see?");
  const buffer = await saveFile(teacher);
  await teacher.context().close();

  await onlyFiles(page);
  await page.goto("/studio/");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), libraryMenu(page, "Open a library file…")]);
  await chooser.setFiles({ name: "class.archie.zip", mimeType: "application/zip", buffer });
  if (await replaceQuestion(page).isVisible({ timeout: 2000 }).catch(() => false)) await answerReplace(page);
  await expectStored(page, "What do you see?");
  await expect(status(page)).toHaveText(/^Saved · file “class/);
  await page.locator(".card").first().click();
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
  expect(await asks(page)).toBe(false); // a look is no change

  await addNote(page, "A wheel");
  await expect(status(page)).toHaveText(/^Not yet in file “class/);
  expect(await asks(page)).toBe(true);
  await expect(page.getByText("A wheel").first()).toBeVisible();

  await saveFile(page);
  await page.waitForTimeout(1500); // a late write must not call the file old
  expect(await asks(page)).toBe(false);
});

test("who left with changes and comes back is not asked again before the next change; Archie's own reload asks nothing", async ({ page }) => {
  await onlyFiles(page);
  await openLocalArticle(page);
  await saveFile(page);
  await addNote(page, "Left with this");
  page.removeAllListeners("dialog");
  page.on("dialog", (d) => { asked.set(page, asked.get(page)! + 1); void d.accept(); });
  expect(await asks(page)).toBe(true);
  await expect(page.getByText("Left with this").first()).toBeVisible();
  await page.getByRole("button", { name: /Left with this/ }).first().click(); // the browser asks nobody who did nothing on the page
  await page.keyboard.press("Escape");
  await expect(status(page)).toHaveText(/^Not yet in file/);
  expect(await asks(page)).toBe(false);

  await expect(page.getByRole("button", { name: /Whole image/ })).toBeVisible();
  await page.route("**/src/cmdk-entry.ts*", (route) => route.abort());
  await page.reload();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().pressSequentially("Another one");
  await page.keyboard.press("ControlOrMeta+k");
  const notice = page.getByRole("alert").filter({ hasText: "Part of Archie didn't load" });
  await expect(notice).toBeVisible();
  await page.unrouteAll();
  const before = asked.get(page)!, loaded = page.waitForEvent("load");
  await notice.getByRole("button", { name: "Reload" }).click();
  await loaded;
  expect(asked.get(page)).toBe(before);
});

test("a library that never had a file asks nothing, and its status says that no file has it", async ({ page }) => {
  await onlyFiles(page);
  await openLocalArticle(page);
  await addNote(page, "Kept in the browser");
  await expect(status(page)).toHaveText("Only in this browser, not in a file");
  const fits = () => status(page).evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(status(page)).toBeVisible();
  await expect.poll(fits).toBe(true);
  expect(await asks(page)).toBe(false);
});

test("a linked folder that is up to date asks nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const dirs = FileSystemDirectoryHandle.prototype as any;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("chosen", { create: true });
  });
  await openLocalArticle(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 30_000 });
  await addNote(page, "In the folder too");
  await expect(status(page)).toHaveText(/^Saved · folder/, { timeout: 30_000 });
  expect(await asks(page)).toBe(false);
});

test("a copy of the whole library that was just saved has the changes, so nothing is asked until the next one", async ({ page }) => {
  await onlyFiles(page);
  await openLocalArticle(page);
  await saveFile(page);
  await addNote(page, "Sent to Ines");
  expect(await asks(page)).toBe(true);
  await openExport(page);
  await page.getByRole("dialog").getByText("Work on it together").click();
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save copy" }).click()]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(status(page)).toHaveText(/^Not yet in file/); // the file has them not, all the same
  await page.waitForTimeout(1500);
  expect(await asks(page)).toBe(false);
  await addNote(page, "Later");
  expect(await asks(page)).toBe(true);
});
