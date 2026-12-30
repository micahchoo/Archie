// Archie keeps a smaller copy of a large picture. A person must know it before they delete their own file.
import { expect, test, type Page } from "@playwright/test";
import { openExport } from "./exhibit-pages.js";
import { chooseFiles } from "./from-computer.js";

const png = async (page: Page, width: number, height: number) => Buffer.from(await page.evaluate(async ([w, h]) => {
  const canvas = new OffscreenCanvas(w!, h!), ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#357";
  ctx.fillRect(0, 0, w!, h!);
  return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
}, [width, height]));
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "image/png", buffer });

test("Save says that a large picture is in the file only as a smaller copy, and says so of no other", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker;
  });
  await page.goto("/studio/");
  const small = file("small.png", await png(page, 300, 200)), large = file("large.png", await png(page, 6200, 300));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [small]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: "Details — small", exact: true })).toBeVisible({ timeout: 30_000 });
  const dialog = page.getByRole("dialog"), said = async () => {
    await page.keyboard.press("Control+s");
    const words = await dialog.locator("#save-zip-what").innerText();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    return words;
  };
  expect(await said()).toContain("Your picture is in it as you added it.");
  await page.getByRole("button", { name: "Add media" }).first().click();
  await chooseFiles(page, [large]);
  await page.getByRole("button", { name: /Add to exhibit/ }).click();
  await expect(page.getByRole("button", { name: "Details — large", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("1 picture was larger than 6,000 pixels. Archie keeps it at 6,000 pixels. Keep your original.")).toBeVisible();
  await page.getByRole("button", { name: "Details — large", exact: true }).click();
  await expect(page.getByText("6,000 × 290 pixels, as a copy that Archie made. You added 6,200 × 300 pixels. Keep your original.")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await said()).toContain("1 of 2 pictures is in it only as a smaller or converted copy. Keep your originals.");
  await page.reload(); // it is stored with the item
  await expect(page.getByRole("button", { name: "Details — large", exact: true })).toBeVisible({ timeout: 30_000 });
  await openExport(page);
  await expect(dialog.locator('[data-export="save"]')).toContainText("1 of 2 pictures is in it only as a smaller or converted copy.");
});

test("a large picture that takes the place of another is named too, with the notes kept and Undo beside it", async ({ page }) => {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [file("small.png", await png(page, 300, 200))]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 small", exact: true }).click();
  await page.getByLabel("Choose the new picture").setInputFiles(file("large.png", await png(page, 6300, 4200)));
  await expect(page.getByText("1 picture was larger than 6,000 pixels. Archie keeps it at 6,000 pixels. Keep your original.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
});
