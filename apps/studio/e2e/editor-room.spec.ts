import { expect, test, type Locator, type Page } from "@playwright/test";
import { drawBox, reshape, takeBox } from "./draw-box.js";
import { openLocalArticle } from "./local-article.js";
import { toNarrative } from "./narrative-page.js";
import { expectNoteSaved, persistedTargets } from "./persisted-targets.js";

// The page of one item: its picture as large as it can be, and one panel with its notes, in the places and with the
// words of the visitor's page.

const column = (page: Page) => page.getByRole("navigation", { name: "All items" });
const open = (page: Page) => column(page).locator("[aria-current]");
const height = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!.height;

async function addReading(page: Page, name: string) {
  await page.getByRole("button", { name: /New reading|Manage readings/i }).click();
  const dialog = page.getByRole("dialog", { name: "Readings" });
  await dialog.getByRole("textbox", { name: "New reading" }).fill(name);
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
}

test("the column leads to every item, and the steps in the panel do that where there is no room for a column", async ({ page }) => {
  await openLocalArticle(page);
  const total = await column(page).locator("[data-obj-id]").count();
  await expect(column(page).getByRole("button", { name: `article — item 1 of ${total}`, exact: true })).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(open(page)).toContainText(/1 note$/); // the others say nothing of a number
  await expect(column(page).getByText(/note/)).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(column(page)).toBeHidden();
  const next = page.getByRole("button", { name: "Next item" }), previous = page.getByRole("button", { name: "Previous item" });
  await expect(previous).toBeDisabled();
  for (let i = 1; i < total; i++) await next.click();
  await expect(page.getByText(`Item ${total} of ${total}`)).toBeVisible();
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: /Items/ }).click(); // a phone has one way out, one step up
  await expect(page).toHaveURL(/#\/[^/]+$/);
});

test("the exhibit's pages are in the header of an item, where every page has them", async ({ page }) => {
  await openLocalArticle(page);
  const pages = page.getByRole("navigation", { name: "Pages of this exhibit" });
  await expect(pages.getByRole("link")).toHaveText([/^Items/, /^Notes/, /^Narrative/, /^About/]);
  await pages.getByRole("link", { name: /^Notes/ }).click();
  await expect(page).toHaveURL(/\/notes$/);
});

test("with a reading in the exhibit, no tool makes the row at the picture higher, in any width", async ({ page }) => {
  await openLocalArticle(page);
  await addReading(page, "Families who lived on the quay in winter");
  const row = page.locator(".mark-tools"), height = () => row.evaluate((el) => el.getBoundingClientRect().height), grew: string[] = [];
  for (let width = 700; width <= 1560; width += 40) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    if (await height() > 40) grew.push(`no tool, ${width}`);
    for (const name of ["Box", "Outline"]) {
      const tool = row.getByRole("button", { name });
      await tool.click();
      await expect(tool).toHaveAttribute("aria-pressed", "true");
      if (await height() > 40) grew.push(`${name}, ${width}`);
      await tool.click();
      await expect(tool).toHaveAttribute("aria-pressed", "false");
    }
  }
  expect(grew).toEqual([]);
});

/** The picture's part of the window, in percent. */
const share = async (page: Page) => {
  const window = page.viewportSize()!, picture = (await page.locator(".canvas-plate").boundingBox())!;
  expect(picture.y + picture.height).toBeLessThanOrEqual(window.height + 1);
  return 100 * picture.width * picture.height / (window.width * window.height);
};
for (const [width, tall, least] of [[1440, 900, 55], [1024, 768, 50], [390, 844, 43]] as const) {
  test(`at ${width} px a note that is open takes nothing from the picture, and its text comes first`, async ({ page }) => {
    await openLocalArticle(page);
    await addReading(page, "Families who lived on the quay in winter");
    await page.setViewportSize({ width, height: tall });
    const tools = page.locator(".mark-tools"), picture = page.locator(".canvas-plate");
    await expect.poll(() => share(page)).toBeGreaterThan(least);
    for (const tool of [/Box/, /Outline/, /Whole image/, /Undo note/, /Redo note/]) await expect(tools.getByRole("button", { name: tool })).toBeInViewport({ ratio: 1 });
    await expect(tools.getByRole("combobox", { name: "New notes go to" })).not.toHaveValue("base");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const before = await picture.boundingBox();
    await tools.getByRole("button", { name: "Box" }).click();
    await expect(tools.getByRole("button", { name: "Box" })).toHaveAttribute("aria-pressed", "true");
    await expect(tools.getByRole("combobox", { name: "New notes go to" })).toBeInViewport({ ratio: 1 }); // the next box goes there too
    expect(await picture.boundingBox()).toEqual(before); // else the author aims at a place that moves
    await drawBox(page, [before!.x + before!.width * 0.45, before!.y + before!.height * 0.3], [before!.x + before!.width * 0.55, before!.y + before!.height * 0.5]);
    const form = page.locator(".note-editor-region");
    await expect(form.getByRole("textbox").first()).toHaveAccessibleName("Comment");
    await expect(form.getByRole("textbox").first()).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".marker-pin")).toBeInViewport({ ratio: 1 });
    expect(await picture.boundingBox()).toEqual(before);
  });
}

test("with a keyboard on the screen, the mark and the text that is written about it are both in sight", async ({ page }) => {
  await openLocalArticle(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Box", exact: true }).click();
  const picture = (await page.locator(".canvas-plate").boundingBox())!;
  await drawBox(page, [picture.x + picture.width * 0.45, picture.y + picture.height * 0.6], [picture.x + picture.width * 0.55, picture.y + picture.height * 0.75]);
  const text = page.locator(".note-editor-region").getByRole("textbox").first();
  await text.click();
  await page.setViewportSize({ width: 390, height: 480 }); // what an Android keyboard leaves of the page
  await expect(text).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".marker-pin")).toBeInViewport({ ratio: 1 });
  await page.keyboard.type("Written with a thumb");
  await expect(text).toHaveValue("Written with a thumb");
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("list", { name: "Notes on this item" })).toContainText("Written with a thumb");
});

test("each corner of an open note's outline can be moved, by hand and with the keys, and Undo puts it back", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Box", exact: true }).click();
  const picture = (await page.locator(".canvas-plate").boundingBox())!;
  await drawBox(page, [picture.x + picture.width * 0.45, picture.y + picture.height * 0.3], [picture.x + picture.width * 0.55, picture.y + picture.height * 0.5]);
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("On the outline");
  await page.keyboard.press("Tab"); // the text is stored when the author leaves it
  await expectNoteSaved(page, "On the outline");
  const stored = async (): Promise<number[]> => (await persistedTargets(page))[0]!.target.selector.value.match(/[\d.]+/g).map(Number);
  const [x, y, w, h] = await stored() as [number, number, number, number];

  await reshape(page);
  const corner = page.getByRole("button", { name: /^Corner 3 of 4 of the outline/ });
  await corner.hover(); // waits until the picture stands still
  const at = (await corner.boundingBox())!;
  expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(24);
  await drawBox(page, [at.x + at.width / 2, at.y + at.height / 2], [at.x + at.width / 2 + 60, at.y + at.height / 2 + 30]);
  await expect.poll(async () => (await stored())[2]! > w + 1).toBe(true);
  const moved = await stored();
  expect(moved[0]).toBeCloseTo(x, 1); // the opposite corner stays
  expect(moved[1]).toBeCloseTo(y, 1);
  expect(moved[3]! / h).toBeGreaterThan(1.05);
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("On the outline"); // still open

  await corner.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await stored())[2]! < moved[2]!).toBe(true);
  await expect(corner).toBeFocused();
  await page.getByRole("button", { name: "Undo note change" }).click();
  await expect.poll(stored).toEqual(moved);
  await page.getByRole("button", { name: "Undo note change" }).click();
  await expect.poll(stored).toEqual([x, y, w, h]);
});

test("a mark, its row and its reading have one number, shape and colour, and the number opens the note", async ({ page }) => {
  await openLocalArticle(page);
  await addReading(page, "Cipher"); // new notes go to it
  const picture = (await page.locator(".canvas-plate").boundingBox())!;
  for (const y of [0.2, 0.5]) {
    await takeBox(page);
    await drawBox(page, [picture.x + picture.width * 0.45, picture.y + picture.height * y], [picture.x + picture.width * 0.55, picture.y + picture.height * (y + 0.1)]);
    await page.locator(".note-editor-region").getByRole("textbox").first().fill(`At ${y}`);
    await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  }
  const look = (mark: Locator) => mark.evaluate((m) => [m.textContent, m.querySelector("path")!.getAttribute("d"), m.querySelector("path")!.getAttribute("stroke")]);
  const pin = page.locator(".marker-pin").nth(1), row = page.getByRole("list", { name: "Notes on this item" }).getByRole("button", { name: /At 0.5/ });
  const seen = await look(pin.locator(".note-mark"));
  expect(seen[0]).toBe("2");
  expect(await look(row.locator(".note-mark"))).toEqual(seen);
  const chip = page.getByRole("group", { name: "Readings" }).locator("label").filter({ hasText: "Cipher" });
  expect((await look(chip.locator(".note-mark"))).slice(1)).toEqual(seen.slice(1));
  await page.getByRole("button", { name: "Box", exact: true }).click(); // put it away
  await pin.click();
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue("At 0.5");
});

test("a reading is made from the note that needs it, and the note is in it", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  const form = page.locator(".note-editor-region");
  await form.getByRole("textbox").first().fill("The ink is newer");
  await form.getByRole("combobox", { name: "Reading" }).selectOption("New reading…");
  const dialog = page.getByRole("dialog", { name: "Readings" });
  await dialog.getByRole("textbox", { name: "New reading" }).fill("Conservation");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(form.getByRole("combobox", { name: "Reading" }).locator("option:checked")).toHaveText("Conservation");
  await expect(form.getByRole("textbox").first()).toHaveValue("The ink is newer");
});

test("at 320 px every tool can be reached, and the page does not scroll sideways", async ({ page }) => {
  await openLocalArticle(page);
  await addReading(page, "Families");
  await page.setViewportSize({ width: 320, height: 800 });
  for (const tool of [/Box/, /Whole image/, /Redo note/]) await expect(page.locator(".mark-tools").getByRole("button", { name: tool })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("a click on a tool counts when it also ends the typing of a shorter title", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openLocalArticle(page);
  const title = page.getByRole("textbox", { name: "Item name" });
  await title.fill("Letters from the coast, the long winter of 1952, and what the harbour master wrote about it");
  await title.press("Enter");
  await expect(column(page)).toContainText("Letters from the coast");
  const top = async () => (await page.locator(".mark-tools").boundingBox())!.y;
  const before = await top();
  await title.fill("Letters");
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(page.locator(".note-editor-region")).toBeVisible();
  // The new title is stored between press and release: tools that move then lose the click.
  expect(await top()).toBe(before);
});

test("the notes that can become a section say which item they are on", async ({ page }) => {
  await openLocalArticle(page);
  const write = async (text: string) => {
    await page.getByRole("button", { name: /Whole image/ }).click();
    await page.locator(".note-editor-region").getByRole("textbox").first().fill(text);
    await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  };
  await write("On the article");
  await column(page).getByRole("button", { name: /balneological/ }).click();
  await write("On the baths");
  await toNarrative(page);
  await page.getByRole("button", { name: "Start from a note…" }).click();
  const choice = page.getByRole("dialog", { name: "Start a section from a note" });
  await expect(choice.getByRole("option", { name: /On the article/ })).toContainText("article");
  await expect(choice.getByRole("option", { name: /On the baths/ })).toContainText("balneological");
});
