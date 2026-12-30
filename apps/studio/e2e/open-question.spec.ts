// Opening a library removes the one that is here. The question says what goes and offers to save it first,
// and a file that cannot be opened says so on the page. No box of the browser's own takes part.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { replaceQuestion } from "./replace-answer.js";
import { expectStored } from "./stored-text.js";
import { libraryMenu } from "./exhibit-pages.js";

test.setTimeout(90_000);
let native: string[];
test.beforeEach(async ({ page }) => {
  native = [];
  page.on("dialog", (d) => { native.push(d.message()); void d.dismiss(); });
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Ben");
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // Open and Save use a file
  });
});
test.afterEach(() => expect(native).toEqual([]));

const openFile = (page: Page, name: string, buffer: Buffer) =>
  page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles({ name, mimeType: "application/zip", buffer });
async function saveFile(page: Page): Promise<Buffer> {
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  return readFileSync(await saved.path());
}
async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(text);
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
const button = (page: Page, name: string) => replaceQuestion(page).getByRole("button", { name, exact: true });

test("an older copy of this library: the question names the note it lacks, and Save first keeps that note", async ({ page }) => {
  await openLocalArticle(page);
  await addNote(page, "In both");
  const older = await saveFile(page);
  await addNote(page, "Only Ben has this");

  await openFile(page, "from-ada.archie.zip", older);
  const question = replaceQuestion(page);
  await expect(question).toContainText("1 exhibit, 5 items and 2 notes");
  await expect(question).toContainText("“from-ada.archie.zip” does not have 1 note (“Only Ben has this”).");
  await expect(question).toContainText("does not have your last changes");
  await expect(question).toContainText(/Last changed: this library .*\d{4}.*, “from-ada\.archie\.zip” .*\d{4}/);
  await expect(question).toContainText("“from-ada.archie.zip” is the older one.");
  await expect(button(page, "Cancel")).toBeFocused(); // Enter by habit loses nothing
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Notes on this item" })).toContainText("Only Ben has this");

  await openFile(page, "from-ada.archie.zip", older);
  const [saved] = await Promise.all([page.waitForEvent("download"), button(page, "Save first").click()]);
  await expect(question).toContainText(/is saved in the file/); // the browser may still ask where to put it
  await expect(button(page, "Save first")).toHaveCount(0);
  await page.keyboard.press("Tab"); // the focus stayed in the question
  // × is first by Tab because it is first for a screen reader too, and it does what Cancel does. Cancel has the first focus.
  await expect(button(page, "Close")).toBeFocused();
  await button(page, "Replace").click();
  await expect(page.getByText(/Saved · .*from-ada\.archie\.zip/)).toBeVisible();

  await openFile(page, "mine.archie.zip", readFileSync(await saved.path()));
  await button(page, "Replace").click();
  await expect(page.getByText(/Saved · .*mine\.archie\.zip/)).toBeVisible();
  await expectStored(page, "Only Ben has this");
});

test("with only the examples here, a library opens without a question", async ({ page, browser }) => {
  await openLocalArticle(page);
  const file = await saveFile(page);
  const other = await (await browser.newContext()).newPage();
  other.on("dialog", (d) => { native.push(d.message()); void d.dismiss(); });
  await other.goto(page.url().split("#")[0]!);
  await expectStored(other, '"exhibits"');
  await openFile(other, "first.archie.zip", file);
  await expect(other.getByText(/Saved · .*first\.archie\.zip/)).toBeVisible();
  await other.context().close();
});

test("a file that is no library says so on the page, until it is dismissed", async ({ page }) => {
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await openFile(page, "broken.zip", Buffer.from("not a zip"));
  const said = page.getByRole("status").filter({ hasText: "Couldn't open “broken.zip”" });
  await expect(said).toContainText("“broken.zip”: this doesn't look like a valid .archie.zip");
  await expect(said).toContainText("Your library was not changed");
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
});

test("Stop saving to this file says where the work is from now on", async ({ page }) => {
  await openLocalArticle(page);
  await saveFile(page);
  await addNote(page, "After the save");
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await libraryMenu(page, "Stop saving to this file");
  await expect(page.getByRole("status").filter({ hasText: "kept only in this browser" })).toContainText("does not have your last changes");
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file");
});
