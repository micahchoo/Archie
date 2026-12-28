import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

// The editor gives the window to the image: one row of tools, one row of items, and panels that give way.

const rail = (page: Page) => page.getByRole("navigation", { name: "Exhibit objects" });
const open = (page: Page) => rail(page).locator("[aria-current]");
const height = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!.height;

async function addReading(page: Page, name: string) {
  await page.getByRole("button", { name: /New reading|Manage readings/i }).click();
  const dialog = page.getByRole("dialog", { name: "Readings" });
  await dialog.getByRole("textbox", { name: "New reading" }).fill(name);
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
}

test("the filmstrip steps through its items, leads back to the open one, and counts only what is there", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLocalArticle(page);
  const total = await rail(page).getByRole("button").count();
  const next = page.getByRole("button", { name: "Next item" }), previous = page.getByRole("button", { name: "Previous item" });
  await expect(previous).toBeDisabled();
  for (let i = 1; i < total; i++) await next.click();
  await expect(next).toBeDisabled();
  await expect(rail(page).getByRole("button").last()).toHaveAttribute("aria-current", "true");
  await expect(open(page)).toBeInViewport({ ratio: 0.9 });

  await rail(page).evaluate((el) => el.scrollTo({ left: 0, behavior: "instant" }));
  await expect(open(page)).not.toBeInViewport();
  await page.getByRole("button", { name: `${total} of ${total}` }).click();
  await expect(open(page)).toBeInViewport({ ratio: 0.9 });

  await expect(rail(page)).not.toContainText(/\d notes?/);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(open(page)).toContainText(/1 note$/);
});

for (const [width, tall] of [[1440, 900], [1024, 768], [390, 844]] as const) {
  test(`at ${width} px the tools stay in one row, and the image gets most of the window`, async ({ page }) => {
    await openLocalArticle(page);
    await addReading(page, "Families who lived on the quay in winter");
    await page.setViewportSize({ width, height: tall });
    await expect(async () => {
      expect(await height(page, ".tool-strip")).toBeLessThan(50);
      const image = (await page.locator(".canvas-plate").boundingBox())!;
      expect(image.width / width).toBeGreaterThan(0.5);
      expect(image.height / tall).toBeGreaterThan(0.5);
    }).toPass();
    for (const tool of [/Box/, /Outline/, /Whole image/, /Undo note/, /Redo note/]) await expect(page.locator(".tool-strip").getByRole("button", { name: tool })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    // The reading that a new note goes to is on the tools, and leads to all of them.
    await page.locator(".tool-strip").getByRole("button", { name: /Families who lived/ }).click();
    const chosen = page.getByRole("radio", { name: /New notes go to Families/ });
    await expect(chosen).toBeFocused();
    await expect(chosen).toBeInViewport();
    await expect(page.getByRole("radio", { name: "New notes go to General notes" })).toBeInViewport();
  });
}

for (const [width, rows] of [[360, 1], [320, 2]] as const) {
  test(`at ${width} px every tool can be reached, and the page does not scroll sideways`, async ({ page }) => {
    await openLocalArticle(page);
    await addReading(page, "Families");
    await page.setViewportSize({ width, height: 800 });
    await expect(async () => expect(await height(page, ".tool-strip")).toBeLessThan(rows * 45)).toPass();
    for (const tool of [/Box/, /Whole image/, /Redo note/]) await expect(page.locator(".tool-strip").getByRole("button", { name: tool })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("a click on a tool counts when it also ends the typing of a shorter title", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openLocalArticle(page);
  const title = page.getByRole("textbox", { name: "Object label" });
  await title.fill("Letters from the coast, the long winter of 1952, and what the harbour master wrote about it");
  await title.press("Enter");
  await expect(rail(page)).toContainText("Letters from the coast");
  const top = async () => (await page.locator(".tool-strip").boundingBox())!.y;
  const before = await top();
  await title.fill("Letters");
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(page.locator(".note-editor-region")).toBeVisible();
  // The new title is stored between press and release: tools that move then lose the click.
  expect(await top()).toBe(before);
});

test("in a medium window the sidebar starts at its edge tab, and the author's own choice stays", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openLocalArticle(page);
  const sidebar = page.getByRole("button", { name: /Narrative Not started/ });
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: /^Show sidebar/ }).click();
  await expect(sidebar).toBeVisible();
  await page.reload();
  await expect(sidebar).toBeVisible();
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(page.getByRole("button", { name: /^Show sidebar/ })).toBeFocused();
});

test("the notes that can become a section are grouped by item, when more than one item has notes", async ({ page }) => {
  await openLocalArticle(page);
  const write = async (text: string) => {
    await page.getByRole("button", { name: /Whole image/ }).click();
    await page.locator(".note-editor-region").getByRole("textbox").first().fill(text);
    await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  };
  await write("On the article");
  await page.getByRole("button", { name: /Narrative Not started/ }).click();
  const from = page.getByRole("combobox", { name: "Add a section from an existing note" });
  await expect(from.locator("optgroup")).toHaveCount(0);
  await rail(page).getByRole("button", { name: /balneological/ }).click();
  await write("On the baths");
  await expect(from.locator('optgroup[label="article"] option')).toHaveText(["On the article"]);
  await expect(from.locator('optgroup[label="balneological"] option')).toHaveText(["On the baths"]);
});
