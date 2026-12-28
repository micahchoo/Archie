import { test, expect } from "@playwright/test";
import { expectStored } from "./stored-text.js";

test("FLOW-051 adds a direct remote media link to the selected exhibit", async ({ page }) => {
  await page.route("https://example.test/media/flower.png", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill("Linked media");
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Linked media" })).toBeVisible();
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByText("From a link", { exact: true }).click();
  await page.locator("#linkUrl").fill("https://example.test/media/flower.png");
  await page.locator("#linkLabel").fill("Remote flower");
  await page.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
  await expect(page.locator('button.plate[title="Remote flower"]')).toBeVisible({ timeout: 15_000 });
  await expectStored(page, "Remote flower");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "View media items as" })).toBeVisible();
  await expect(page.locator('button.plate[title="Remote flower"]')).toBeVisible({ timeout: 15_000 });
});
