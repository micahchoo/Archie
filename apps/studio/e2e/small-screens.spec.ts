// Studio at 320 px (a window at 400 %), and on a phone: what a finger types in and what the page says is there.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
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

  test("with four controls above the items each list shows its words whole", async ({ page }) => {
    await page.goto("/studio/");
    await page.getByRole("button", { name: "New exhibit" }).click();
    await chooseFiles(page, [{ name: "scan.jpg", mimeType: "image/jpeg", buffer: readFileSync(resolve(process.cwd(), "public/voynich/script.jpg")) }]);
    await page.getByRole("textbox", { name: "Exhibit title" }).fill("Scans");
    await page.getByRole("button", { name: "Create exhibit" }).click();
    await expect(page.getByRole("combobox", { name: "Show items" })).toBeVisible({ timeout: 30_000 });
    expect(await page.locator(".tools select").evaluateAll((all) => all.map((n) => {
      const shown = (n as HTMLElement).offsetWidth;
      (n as HTMLElement).style.width = "max-content"; // as wide as its words
      const whole = (n as HTMLElement).offsetWidth;
      (n as HTMLElement).style.width = "";
      return Math.max(0, whole - shown);
    }))).toEqual([0, 0, 0]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test("each field and list has letters of 16 px or more, and no page scrolls sideways", async ({ page }) => {
    await keepExample(page, "about");
    const small = () => page.locator("input:not([type=checkbox], [type=radio], [type=range], [type=file]), textarea, select").evaluateAll((all) => all
      .filter((n) => (n as HTMLElement).offsetParent && parseFloat(getComputedStyle(n).fontSize) < 16)
      .map((n) => `${n.tagName} ${n.getAttribute("aria-label") ?? n.id ?? ""} ${n.className} ${getComputedStyle(n).fontSize}`));
    const check = async (where: string) => { expect(await small(), where).toEqual([]); expect(await sideways(page), where).toBeLessThanOrEqual(0); };
    await check("About");
    await toPage(page, "Notes");
    await expect(page.locator("[data-note-id]").first()).toBeVisible();
    await check("Notes");
    await toPage(page, "Narrative");
    await expect(page.locator(".passage").first()).toBeVisible();
    await check("Narrative");
    await toPage(page, "Items");
    await expect(page.locator("main [data-plate-id]").first()).toBeVisible();
    await check("Items");
    await page.locator("main [data-plate-id]").first().click();
    await expect(page.locator(".item-name")).toBeVisible();
    expect(await page.locator(".item-name").evaluate((n) => getComputedStyle(n).fontSize)).toBe("18px"); // a title stays larger
    for (const more of await page.locator("aside summary, .panel summary").all()) await more.click();
    await check("one item");
    await page.locator(".notes-list button, [data-note-id]").first().click();
    await expect(page.locator(".wadm textarea").first()).toBeVisible();
    await check("a note");
    await page.goto("/studio/#/");
    await expect(page.locator(".card").first()).toBeVisible();
    await check("Library");
  });
});

test.describe("on a phone that lies on its side", () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test("with the keyboard open the words that are typed can be read", async ({ page }) => {
    await keepExample(page, "about");
    await toPage(page, "Items");
    await page.locator("main [data-plate-id]").first().click();
    await page.getByRole("button", { name: "Whole image" }).click();
    const field = page.locator(".wadm textarea").first();
    await field.tap();
    await page.setViewportSize({ width: 844, height: 190 }); // what a phone's keyboard leaves
    await page.keyboard.type("A letter from the coast");
    await page.waitForTimeout(300);
    // The first line of the field is on the screen, with nothing over it.
    expect(await field.evaluate((n) => {
      const box = n.getBoundingClientRect(), line = parseFloat(getComputedStyle(n).lineHeight), top = box.top + parseFloat(getComputedStyle(n).paddingTop);
      return [top + 2, top + line - 2].every((y) => document.elementFromPoint(box.left + 40, y) === n);
    })).toBe(true);
  });
});
