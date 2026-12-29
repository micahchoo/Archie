// The help at a text says which signs make a heading, a list or a link.
import { devices, expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { toNarrative, writeSection } from "./narrative-page.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
});
const comment = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();
const help = (page: Page) => page.getByRole("dialog", { name: /^Type these signs/ });
const newNote = (page: Page) => page.getByRole("button", { name: /Whole image/ }).click();
test("the signs for a heading, a list and a link are at the text of a note, a section and a wall text, and in the shortcuts", async ({ page }) => {
  const format = page.getByRole("button", { name: "Format", exact: true });
  await newNote(page);
  await expect(format).toContainText("## heading");
  await format.click();
  await expect(help(page)).toContainText("- First");
  await page.keyboard.press("Escape");
  await expect(help(page)).toBeHidden();
  await expect(comment(page)).toBeVisible(); // Escape closed the help, and not the note

  await page.getByRole("button", { name: /Manage readings|New reading/i }).first().click();
  const readings = page.getByRole("dialog").filter({ hasText: "New reading" });
  await readings.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
  await readings.getByRole("button", { name: "Add", exact: true }).click();
  await readings.getByRole("button", { name: "Format", exact: true }).click();
  await expect(help(page)).toBeVisible();
  await help(page).getByRole("button", { name: "Close" }).click();
  await readings.getByRole("button", { name: "Done" }).click();

  await toNarrative(page);
  await writeSection(page, "One", "Words");
  await page.locator("article.here").getByRole("button", { name: "Format", exact: true }).click();
  await expect(help(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("## Heading");
});

test("on a phone the examples lie over the page, and the text keeps its room", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newNote(page);
  const format = page.getByRole("button", { name: "Format", exact: true });
  await expect(format).toHaveCount(1);
  const room = async () => { const box = (await comment(page).boundingBox())!; return [box.y, box.height].map(Math.round); };
  await format.scrollIntoViewIfNeeded();
  const before = await room();
  await format.click();
  const box = (await help(page).boundingBox())!;
  expect([box.x >= 0, box.x + box.width <= 390, box.y >= 0, box.y + box.height <= 844]).toEqual([true, true, true, true]);
  expect(await room()).toEqual(before);
  // The words, the place of the note and the reading come first.
  expect((await format.boundingBox())!.y).toBeGreaterThan((await comment(page).boundingBox())!.y + (await comment(page).boundingBox())!.height + 40);
});

test.describe("with a finger", () => {
  const { defaultBrowserType: _, ...PIXEL } = devices["Pixel 7"];
  test.use(PIXEL);
  test("Back closes the examples, and then the window that they lie on", async ({ page }) => {
    await newNote(page);
    await comment(page).fill("A note");
    const here = await page.evaluate(() => location.hash), format = page.getByRole("button", { name: "Format", exact: true });
    await format.tap();
    await expect(help(page)).toBeVisible();
    await page.goBack();
    await expect(help(page)).toBeHidden();
    await expect(comment(page)).toHaveValue("A note");
    expect(await page.evaluate(() => location.hash)).toBe(here);

    await page.getByRole("button", { name: /Manage readings|New reading/i }).first().tap();
    const readings = page.getByRole("dialog").filter({ hasText: "New reading" });
    await readings.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
    await readings.getByRole("button", { name: "Add", exact: true }).tap();
    await readings.getByRole("button", { name: "Format", exact: true }).tap();
    await expect(help(page)).toBeVisible();
    await page.goBack();
    await expect(help(page)).toBeHidden();
    await expect(readings).toBeVisible();
    await page.goBack();
    await expect(readings).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe(here);
  });
});
