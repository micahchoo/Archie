// Studio at 320 px (a window at 400 %), and on a phone: what a finger types in and what the page says is there.
import { expect, test, type Page } from "@playwright/test";
import { keepExample, toPage } from "./exhibit-pages.js";

test.setTimeout(90_000);
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/** The library saves as a file, and has a change that is not in it yet. */
async function behindItsFile(page: Page): Promise<void> {
  await page.addInitScript(() => { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });
  await keepExample(page, "about");
  await page.keyboard.press("Control+s");
  const dialog = page.getByRole("dialog", { name: "Save your library" });
  await dialog.getByRole("textbox", { name: /File name/ }).fill("the-letters-of-the-family-from-1890-to-1920");
  await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), dialog.getByRole("button", { name: "Save", exact: true }).click()]);
  await expect(dialog).toHaveCount(0);
  const words = page.getByRole("textbox", { name: /Description|Summary/ }).first();
  await words.fill("Another text.");
  await words.blur();
}

test("at 320 px no page scrolls sideways when the library waits to be saved under a long name", async ({ page }) => {
  await behindItsFile(page);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const at of ["#/", "#/voynich-reading-copy", "#/voynich-reading-copy/notes"]) {
    await page.evaluate((to) => { location.hash = to; }, at);
    await expect(page.locator(".safety-state")).toContainText("Not yet in");
    await expect(page.locator(at === "#/" ? "main.library" : ".overview, .page").first()).toBeVisible();
    expect(await sideways(page), at).toBeLessThanOrEqual(0);
    const save = await page.locator(".save-state button").evaluate((b) => b.getBoundingClientRect().right);
    expect(save, at).toBeLessThanOrEqual(320);
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Save names no key, and sends a person to a button that is there", async ({ page }) => {
    await behindItsFile(page);
    await page.goto("/studio/#/");
    const save = page.locator(".save-state button");
    await expect(save).toHaveText("Save");
    await save.click();
    await expect(page.getByRole("dialog", { name: "Save your library" })).toContainText("use “Export…” in the menu at the top of the page");
  });
});
