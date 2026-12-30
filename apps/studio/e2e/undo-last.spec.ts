// The Undo on the screen takes back the last thing that the author did. A newer act of any kind ends an older line, and a
// deleted note has a line of its own.
import { expect, test, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { addSection, sectionAct, titleOf, toNarrative, writeSection } from "./narrative-page.js";
import { backToLibrary, openAbout } from "./exhibit-pages.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
});

const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const line = (page: Page, text: RegExp) => page.getByText(text).and(page.locator(":not(.sr-only *)"));
const comment = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
const item = (page: Page, at: number) => page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]").nth(at);
async function note(page: Page, text: string) {
  await page.getByRole("button", { name: /Whole image/ }).click();
  await comment(page).fill(text);
  await comment(page).blur();
}
/** An act with a line, on the item that is open. */
async function describe(page: Page) {
  const field = page.getByRole("textbox", { name: "Description" });
  await field.fill(`About it ${Math.random()}`);
  await field.blur();
  await expect(line(page, /^Changed the description of/)).toBeVisible();
}

test("a deleted note says so, and its Undo brings it back, also from another item and from the narrative", async ({ page }) => {
  await openLocalArticle(page);
  await describe(page);
  const old = await page.getByRole("textbox", { name: "Description" }).inputValue();
  await note(page, "The **bath** is green");
  for (const from of ["here", "another item", "the narrative", "the narrative, by keys"]) {
    await page.getByRole("button", { name: "Delete note" }).click();
    await expect(notes(page)).toHaveCount(0);
    await expect(line(page, /^Deleted the note “The bath is green”\.$/)).toBeVisible();
    if (from === "another item") await item(page, 1).click();
    if (from.startsWith("the narrative")) await toNarrative(page);
    if (from.endsWith("keys")) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press("ControlOrMeta+z"); }
    else await undo(page).click();
    await expect(undo(page)).toHaveCount(0);
    if (from.startsWith("the narrative")) { await page.goBack(); await notes(page).first().click(); }
    await expect(notes(page)).toHaveCount(1);
    await expect(comment(page)).toHaveValue("The **bath** is green"); // it is open, so nobody looks for it
    await expect(page.getByRole("textbox", { name: "Description" })).toHaveValue(old);
  }
});

test("on the page of an item, each newer act ends the line of the older one", async ({ page }) => {
  await openLocalArticle(page);
  const acts: Record<string, () => Promise<unknown>> = {
    "a new note": () => page.getByRole("button", { name: /Whole image/ }).click(),
    "the words of a note": async () => { await comment(page).fill("Words"); await comment(page).blur(); },
    "the reading of a note": async () => {
      await page.getByRole("button", { name: /New reading/i }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await dialog.getByRole("button", { name: "Done" }).click();
    },
  };
  for (const [name, act] of Object.entries(acts)) {
    await describe(page);
    await act();
    await expect.soft(undo(page), name).toHaveCount(0);
  }
  await page.locator("body").press("ControlOrMeta+z"); // the acts themselves are still there
  await expect(line(page, /^Changed the description of/)).toHaveCount(0);
});

test("on the narrative, each newer act ends the line of the older one", async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  for (const name of ["One", "Two", "Three"]) await writeSection(page, name);
  const acts: Record<string, () => Promise<unknown>> = {
    "a new section": () => addSection(page),
    "the title of a section": async () => { await titleOf(page, 1).fill("First"); await titleOf(page, 1).blur(); },
    "the order": () => sectionAct(page, 1, "Move down"),
  };
  for (const [name, act] of Object.entries(acts)) {
    await addSection(page);
    await sectionAct(page, 3, "Remove");
    await expect(line(page, /^Removed section/)).toBeVisible();
    await act();
    await expect.soft(line(page, /^Removed section/), name).toHaveCount(0);
    await expect.soft(undo(page), name).toHaveCount(name === "the order" ? 1 : 0); // a move has a line of its own
  }
});

test("a note in an exhibit ends the line of the library, and a new exhibit too", async ({ page }) => {
  await openLocalArticle(page);
  await backToLibrary(page);
  await createLocalArticle(page, "Gone");
  const remove = async () => {
    await backToLibrary(page);
    await openAbout(page, "Gone");
    await page.getByRole("button", { name: "Delete exhibit…" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete exhibit" }).click();
    await expect(line(page, /Gone/)).toBeVisible();
    await expect(undo(page)).toBeVisible();
  };
  await remove();
  await page.locator("main > .grid [data-exhibit]").first().click();
  await page.locator("[data-plate-id]").first().click();
  await note(page, "Later");
  await backToLibrary(page);
  await expect(page.locator("main > .grid [data-exhibit]").first()).toBeVisible();
  await expect.soft(undo(page), "a note").toHaveCount(0);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(page.locator("main > .grid [data-exhibit]")).toHaveCount(2);
  await openAbout(page, "Gone");
  await remove();
  await createLocalArticle(page, "New");
  await backToLibrary(page);
  await expect(page.locator("main > .grid [data-exhibit]").first()).toBeVisible();
  await expect.soft(undo(page), "a new exhibit").toHaveCount(0);
});
