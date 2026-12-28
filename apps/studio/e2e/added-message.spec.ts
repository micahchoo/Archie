// "Added 2 files" is news on the screen where the files land. The author who then goes on to a photo has seen it.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";

const PHOTOS = resolve(import.meta.dirname, "../public/voynich");
const rail = (page: Page) => page.getByRole("navigation", { name: "All items" });
const overview = (page: Page) => page.getByRole("combobox", { name: "View media items as" });

/** A folder with these photos, and with a file that only has the name of a photo if `torn` is given. */
async function photoFolder(info: TestInfo, photos: string[], torn?: string): Promise<string> {
  const folder = info.outputPath("photos");
  await mkdir(folder, { recursive: true });
  for (const name of photos) await copyFile(resolve(PHOTOS, name), resolve(folder, name));
  if (torn) await writeFile(resolve(folder, torn), "not a picture");
  return folder;
}

/** Add a folder to the exhibit on screen, as its author does. */
async function addFolder(page: Page, folder: string): Promise<void> {
  await page.getByRole("button", { name: "Add media" }).first().click();
  await chooseFolder(page, folder);
  await page.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill("Field notes");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("heading", { name: "Field notes" })).toBeVisible();
});

test("what was added is said until the author goes on, and then leaves by itself", async ({ page }, info) => {
  const folder = await photoFolder(info, ["herbal.jpg", "script.jpg"]);
  const added = page.getByText(/^Added 2 files to “Field notes”\./);
  await addFolder(page, folder);
  await expect(added).toBeVisible();
  await overview(page).selectOption("list"); // the same screen: nobody has gone on
  await expect(added).toBeVisible();

  await page.getByRole("button", { name: /^1 / }).first().click();
  await expect(rail(page)).toBeVisible();
  await expect(added).toHaveCount(0);

  // Media can be added from here too. Now the message is said beside the photo that is open.
  const photos = rail(page).locator("[data-obj-id]");
  await addFolder(page, folder);
  await expect(added).toBeVisible();
  await expect(photos).toHaveCount(4);
  await rail(page).locator('[aria-current="true"]').click(); // already here
  await expect(added).toBeVisible();
  await photos.nth(2).click();
  await expect(added).toHaveCount(0);

  // The way back up is also going on.
  await addFolder(page, folder);
  await expect(added).toBeVisible();
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(overview(page)).toBeVisible();
  await expect(added).toHaveCount(0);

  // So is the browser's own back button.
  await addFolder(page, folder);
  await expect(added).toBeVisible();
  await page.goBack();
  await expect(rail(page)).toBeVisible();
  await expect(added).toHaveCount(0);
});

test("a file that could not be added is still named after the author goes on", async ({ page }, info) => {
  const folder = await photoFolder(info, ["herbal.jpg"], "torn.jpg");
  const lost = page.getByText(/torn\.jpg/);
  await addFolder(page, folder);
  await expect(lost).toBeVisible();
  await page.getByRole("button", { name: /^1 / }).first().click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
  await expect(lost).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(lost).toHaveCount(0);
});
