// A website written again into its folder still has an exhibit that the author deleted since. The finished screen
// names it, on the way to the author's own web host and on the way to object storage.
import { expect, test } from "@playwright/test";
import { openExport, openPlaces } from "./exhibit-pages.js";
import { createLocalArticle } from "./local-article.js";

test("the finished screen names an exhibit that is deleted and still in the folder", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true });
  });
  const dialog = page.getByRole("dialog"), left = dialog.locator("[data-left]");
  /** `all`: from the page of an exhibit, Export stands on that one. */
  const writeSite = async ({ all = false } = {}) => {
    await openExport(page);
    if (all) await dialog.getByRole("radio", { name: /^The whole library/ }).check();
    await dialog.locator('[data-export="folder-viewer"]').click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
  };
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await page.goto("/studio/");
  await createLocalArticle(page, "Bridge");
  await writeSite({ all: true });
  await expect(left).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.goto("/studio/");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Old mill 5 items/i }).click();
  await page.getByRole("button", { name: "Delete 1…" }).click();
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await expect(page.locator('[data-exhibit="old-mill"]')).toHaveCount(0);
  await writeSite();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await expect(left).toHaveText("This folder still has “Old mill”, which is not in your library any more. Delete the folder old-mill before you put the site online.");
  await dialog.getByRole("button", { name: "Done" }).click();

  await openPlaces(page);
  await dialog.locator('[data-destination="object-storage"]').click();
  await dialog.getByRole("button", { name: /^Choose a folder/ }).click();
  await expect(dialog.getByRole("heading", { name: "Your site is ready to upload." })).toBeVisible({ timeout: 30_000 });
  await expect(left).toContainText("Delete the folder old-mill before you run the commands.");
});
