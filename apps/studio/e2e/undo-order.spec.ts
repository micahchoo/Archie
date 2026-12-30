// ⌘Z and the Undo button take back the newest act on the exhibit, whatever it was on, and the button names it.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
});

const button = (page: Page) => page.getByRole("button", { name: /^Undo( note change|: )/ });
const comment = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();
const description = (page: Page) => page.getByRole("textbox", { name: "Description" });
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
const item = (page: Page, at: number) => page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]").nth(at);
const newNote = (page: Page) => page.getByRole("button", { name: /Whole image/ }).click();

async function write(page: Page, text: string) {
  await comment(page).fill(text);
  await comment(page).blur();
  await page.waitForTimeout(850); // or the next text is the same act (undo-wire.ts)
}
async function describe(page: Page, text: string) {
  await description(page).fill(text);
  await description(page).blur();
}
async function pressUndo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+z");
}

test("a description between two notes comes back in its turn, and the button says what goes next", async ({ page }) => {
  await newNote(page);
  await write(page, "n0");
  await write(page, "n1");
  await describe(page, "d1");
  await write(page, "n2");
  const both = async () => [await comment(page).inputValue(), await description(page).inputValue()];
  await expect(button(page)).toHaveAccessibleName("Undo note change");
  await pressUndo(page);
  await expect.poll(both).toEqual(["n1", "d1"]);
  await expect(button(page)).toHaveAccessibleName(/^Undo: Changed the description of “/);
  await pressUndo(page);
  await expect.poll(both).toEqual(["n1", ""]);
  await expect(button(page)).toHaveAccessibleName("Undo note change");
  await pressUndo(page);
  await expect.poll(both).toEqual(["n0", ""]);

  await describe(page, "d1");
  await write(page, "n1");
  await describe(page, "d2");
  for (const left of [["n1", "d1"], ["n0", "d1"], ["n0", ""]]) {
    await button(page).click();
    await expect.poll(both).toEqual(left);
  }
});

test("a description that a press on a tool ended is older than what the tool made", async ({ page }) => {
  await description(page).fill("d1");
  await newNote(page);
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText(/^Changed the description of/)).toHaveCount(0); // the note is newer
  await comment(page).blur();
  await pressUndo(page);
  await expect(cards(page)).toHaveCount(0);
  await expect(description(page)).toHaveValue("d1");
  await pressUndo(page);
  await expect(description(page)).toHaveValue("");
});

test("after an item is removed, Undo brings the item back before it touches a note on another one", async ({ page }) => {
  await newNote(page);
  await write(page, "n0");
  await write(page, "other");
  const gone = await item(page, 1).getAttribute("data-obj-id");
  await item(page, 1).click();
  await newNote(page);
  await write(page, "a");
  await write(page, "b");
  await page.getByRole("button", { name: "Remove from exhibit" }).click();
  await expect(page.locator(`[data-obj-id="${gone}"]`)).toHaveCount(0);
  await expect(page.getByText(/^Removed /)).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click(); // the line goes, and the act keeps its place
  await expect(button(page)).toHaveAccessibleName(/^Undo: Removed /);
  await button(page).click();
  await expect(page.locator(`[data-obj-id="${gone}"]`)).toHaveCount(1);
  await cards(page).first().click();
  await expect(comment(page)).toHaveValue("b");
  await expect(button(page)).toHaveAccessibleName("Undo note change");
  await button(page).click();
  await expect(comment(page)).toHaveValue("a");
  await item(page, 0).click();
  await cards(page).first().click();
  await expect(comment(page)).toHaveValue("other");
});

test("a reading that was removed after a note change comes back first", async ({ page }) => {
  await page.getByRole("button", { name: /New reading/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await newNote(page);
  await write(page, "n0");
  await write(page, "n1");
  const reading = page.locator(".note-editor-region").getByRole("combobox", { name: "Reading" });
  await expect(reading.locator("option:checked")).toHaveText("Sceptic");
  await page.getByRole("button", { name: /Manage readings/i }).click();
  await dialog.getByRole("button", { name: /Delete|Remove/ }).first().click();
  await expect(dialog.getByRole("button", { name: /Undo/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(reading).toHaveValue("");
  await pressUndo(page);
  await expect(reading.locator("option:checked")).toHaveText("Sceptic");
  await expect(comment(page)).toHaveValue("n1");
  await pressUndo(page);
  await expect(comment(page)).toHaveValue("n0");
});

test("⌘Z in a field, after Undo and Redo outside it, does not mix in a text that is gone", async ({ page }) => {
  await newNote(page);
  await write(page, "n0");
  const name = page.getByRole("textbox", { name: "Item name" }), was = await name.inputValue();
  for (const [field, first, redone] of [[comment(page), "n0", true], [name, was, false], [description(page), "", false]] as const) {
    await field.fill("");
    await field.pressSequentially("typed one");
    await field.blur();
    await pressUndo(page);
    await expect(field).toHaveValue(first);
    if (redone) await page.keyboard.press("ControlOrMeta+Shift+z");
    else await field.fill("typed one");
    await expect(field).toHaveValue("typed one");
    await field.blur();
    await page.waitForTimeout(850);
    await pressUndo(page);
    await expect(field).toHaveValue(first);
    await field.click();
    await page.keyboard.type("x");
    for (let n = 0; n < 2; n++) await page.keyboard.press("ControlOrMeta+z"); // the browser's own, in the field
    await field.blur();
    await expect(field).toHaveValue(first);
  }
});
