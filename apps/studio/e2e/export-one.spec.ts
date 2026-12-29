// "Export…" beside the title of one exhibit: that exhibit goes, and the window says so before anything is made. A tester
// sent a whole library to a colleague this way. The files are looked through in export-one.test.ts.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { openExport } from "./exhibit-pages.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
async function newExhibit(page: Page, title: string, item: string) {
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: `${item}.png`, mimeType: "image/png", buffer: png }]);
  const name = page.getByRole("dialog").getByRole("textbox", { name: /title|name/i }).first();
  await name.fill(title);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page).toHaveURL(/#\/.+/);
  await expect(page.getByRole("button", { name: new RegExp(item) }).first()).toBeVisible();
}

test("Export… beside an exhibit sends that exhibit, and the whole library only when it is chosen", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await newExhibit(page, "Old cuttings", "mill");
  await newExhibit(page, "Letters to the baker", "envelope");
  await openExport(page);
  const dialog = page.getByRole("dialog"), whole = dialog.getByRole("radio", { name: "The whole library: 2 exhibits" });
  const save = async () => {
    const [saved] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
    return { name: saved.suggestedFilename(), html: readFileSync((await saved.path())!, "utf8") };
  };
  await expect(dialog.getByRole("radio", { name: "This exhibit: Letters to the baker" })).toBeChecked();
  const one = await save();
  expect(one.name).toBe("letters-to-the-baker.html");
  expect(one.html).toContain("<title>Letters to the baker</title>");
  await expect(dialog).toContainText("It holds the exhibit “Letters to the baker”");
  await dialog.getByRole("button", { name: "Done" }).click();

  await openExport(page);
  await whole.check();
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByRole("checkbox", { name: "Old cuttings" })).toBeChecked();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(whole).toBeChecked();
  await dialog.getByRole("radio", { name: /^This exhibit/ }).check();
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByRole("checkbox", { name: "Old cuttings" })).not.toBeChecked();
  await expect(dialog.getByRole("textbox", { name: /^File name/ })).toHaveValue("letters-to-the-baker");
  await page.keyboard.press("Escape");

  // From the library it is the library, and an exhibit can be chosen there.
  await page.goto("/studio/#/");
  await openExport(page);
  await expect(whole).toBeChecked();
  await dialog.getByRole("combobox", { name: "Exhibit" }).selectOption({ label: "Old cuttings" });
  await expect(dialog.getByRole("radio", { name: "One exhibit" })).toBeChecked();
  expect((await save()).name).toBe("old-cuttings.html");
});
