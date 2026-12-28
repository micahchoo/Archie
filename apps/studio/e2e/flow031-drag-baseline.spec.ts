import { test, expect } from "@playwright/test";
import { expectStored } from "./stored-text.js";
import { serveRosettes } from "./local-rosettes.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

test("FLOW-031 drops a supported image onto the selected owned exhibit", async ({ page }) => {
  await serveRosettes(page);
  await page.goto("/studio/#/voynich-rosettes/o/ex-voynich.o9");
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-rosettes-copy/);
  await page.goto("/studio/#/voynich-rosettes-copy/o/ex-voynich.o9");
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await page.locator("main").evaluate((el, bytes) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], "Dropped image.png", { type: "image/png" }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, Array.from(png));
  await expect(page.getByText("Dropped image", { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "View media items as" })).toBeVisible();
  await expectStored(page, "Dropped image");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "View media items as" })).toBeVisible();
  await expect(page.locator('button.plate[title="Dropped image"]')).toBeVisible({ timeout: 15_000 });
});
