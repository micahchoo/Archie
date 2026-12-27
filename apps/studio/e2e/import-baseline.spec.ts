import { test, expect } from "@playwright/test";
import { resolve } from "node:path";

const unsupportedFixture = resolve(process.cwd(), "e2e/fixtures");

async function openFolderImport(page: import("@playwright/test").Page) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Baseline Tester"));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "From a media folder" })).toBeVisible();
}

test.describe("integration baseline: local media import", () => {
  test("FLOW-033 refuses a folder with no media, and Cancel closes the dialog", async ({ page }) => {
    await openFolderImport(page);
    await page.getByLabel("Choose a folder of media").setInputFiles(unsupportedFixture);
    await expect(page.getByText(/No images, audio, or video found/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Create exhibit|Add to exhibit/ })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "From a media folder" })).toHaveCount(0);
  });
});
