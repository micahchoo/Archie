// "Cite" keeps the words that are selected: they become the words of the link.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { passageOf, toNarrative, writeSection } from "./narrative-page.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
});
const comment = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();
const newNote = (page: Page) => page.getByRole("button", { name: /Whole image/ }).click();
async function pick(page: Page, name: string) {
  const search = page.getByRole("dialog", { name: "Cite a note or exhibit" }).getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill(name);
  await search.press("Enter");
}

test("Cite makes the selected words the link, in a note and in a section", async ({ page }) => {
  await newNote(page);
  await comment(page).fill("It is known from elsewhere too");
  const select = (words: string) => comment(page).evaluate((el: HTMLTextAreaElement, words) => { el.focus(); el.setSelectionRange(el.value.indexOf(words), el.value.indexOf(words) + words.length); }, words);
  await select("elsewhere");
  await page.keyboard.press("Control+k");
  await pick(page, "cosmological");
  await expect(comment(page)).toHaveValue(/^It is known from \[elsewhere\]\(archie:[^)]+\) too$/);
  await select("known");
  await page.locator(".note-editor-region").getByRole("button", { name: /Cite/ }).click();
  await pick(page, "article");
  await expect(comment(page)).toHaveValue(/^It is \[known\]\(archie:[^)]+\) from \[elsewhere\]/);

  await toNarrative(page);
  await writeSection(page, "One", "Seen from elsewhere too");
  const passage = passageOf(page, 1), links = passage.getByRole("link");
  await passage.focus();
  await page.keyboard.press("End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 9; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await pick(page, "cosmological");
  await expect(links).toHaveText(["elsewhere"]);
  await expect(passage).toHaveText("Seen from elsewhere too");
  const first = await links.getAttribute("data-ref");
  // A part of the words of a link gives the whole link its new place.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await pick(page, "article");
  await expect(links).not.toHaveAttribute("data-ref", first!);
  await expect(links).toHaveText(["elsewhere"]);
  await expect(passage).toHaveText("Seen from elsewhere too");
  // The browser's own undo gives the words back, never an empty place.
  await page.keyboard.press("Control+z");
  await expect(passage).toHaveText("Seen from elsewhere too");
});

test("the selected words are still the link when the list comes late", async ({ page }) => {
  let come = () => {};
  const late = new Promise<void>((resolve) => { come = resolve; });
  await page.route(/cmdk-entry/, async (route) => { await late; await route.continue(); });
  await page.reload();
  await newNote(page);
  await comment(page).fill("Known from elsewhere too");
  await comment(page).evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(11, 20); });
  await page.locator(".note-editor-region").getByRole("button", { name: /Cite/ }).click(); // the field loses the focus
  await expect(page.getByRole("dialog", { name: "Cite a note or exhibit" })).toHaveCount(0);
  come();
  await pick(page, "article");
  await expect(comment(page)).toHaveValue(/^Known from \[elsewhere\]\(archie:[^)]+\) too$/);
});
