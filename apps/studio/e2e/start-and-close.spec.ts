// Work that Studio lost when it started again: an exhibit that it took for a bundled example.
import { expect, test, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { expectStored } from "./stored-text.js";

test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // a save is then a file, which a test can read and open
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
  });
});

const exhibits = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first();

test("an author's exhibit named like a bundled example keeps its notes and stays after a reload", async ({ page }, info) => {
  await openLocalArticle(page);
  await expectStored(page, "article");
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  const zip = info.outputPath("library.archie.zip");
  await saved.saveAs(zip);
  // An opened library holds no examples, so their names are free.
  page.on("dialog", (d) => void d.accept());
  await page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles(zip);
  await expect(page.getByText("The Rosettes", { exact: true })).toHaveCount(0);

  await createLocalArticle(page, "Sampler");
  await expect(page).toHaveURL(/#\/sampler\//);
  await expect(page.getByText(/Explore freely|edits aren't kept/)).toHaveCount(0);
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill("My own note");
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, "My own note");

  await page.reload();
  await expect(page.getByRole("list", { name: "Notes on this object" })).toContainText("My own note");
  expect(await persistedTargets(page)).toHaveLength(1); // and none of the example's notes
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await exhibits(page).click();
  await page.getByRole("button", { name: /^\W*Examples/ }).click();
  await expect(page.getByText("Sampler", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Showroom Sampler", { exact: true })).toHaveCount(0);
  await expect(page.getByText("The Rosettes", { exact: true })).toBeVisible(); // the other examples are back
});
