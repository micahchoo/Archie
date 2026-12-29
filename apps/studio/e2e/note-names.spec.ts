// A person gives a name for colleagues. Visitors see it too, so each place that asks for it says so, and so does the
// window before a copy for visitors. What it says about an emptied name has to be true.
import { expect, test, type Page } from "@playwright/test";
import { libraryMenu, openExport } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { expectStored } from "./stored-text.js";

test.setTimeout(90_000);

const writeNote = async (page: Page, text: string) => {
  const box = page.locator(".note-editor-region").getByRole("textbox").first();
  await box.fill(text);
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
};
/** What the window says about names before a copy, and closes it. */
async function told(page: Page): Promise<string[]> {
  await openExport(page);
  const names = page.getByRole("dialog").locator("[data-names]");
  await names.waitFor({ timeout: 2_000 }).catch(() => {}); // the notes are read when the window opens
  const said = await names.allTextContents();
  await page.keyboard.press("Escape");
  return said;
}

test("the name is told as one that visitors see, and leaves a note only when that note changes", async ({ page }) => {
  await page.addInitScript(() => { if (localStorage.getItem("archie.displayName.v1") === null) localStorage.setItem("archie.displayName.v1", "Sam"); });
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await writeNote(page, "The roof is new");
  const item = page.url();
  await expect.poll(() => told(page)).toEqual([expect.stringMatching(/^Visitors see the name “Sam” under notes\./)]);

  await page.goto("/studio/#/");
  await libraryMenu(page, "Library details…");
  const name = page.getByRole("textbox", { name: "Your name" });
  await expect(name).toHaveValue("Sam");
  await expect(page.locator(".identity-field")).toContainText("Colleagues and visitors see it");
  await name.fill("");
  await page.keyboard.press("Escape");
  await expect.poll(() => told(page)).toHaveLength(1); // the note still has it

  await page.goto(item);
  await page.getByRole("list", { name: "Notes on this item" }).getByRole("button", { name: "The roof is new" }).click();
  await writeNote(page, "The roof is old");
  await expect.poll(() => told(page)).toEqual([]);
});
