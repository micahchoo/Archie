// The first press of a button in the note form, while the comment still has the focus. The press takes the
// focus away, so the comment gives its text and the header above the form shows it. If that moves the button
// before the release, the browser sends no click. `click()` can release before the page draws, so this waits.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { expectStored } from "./stored-text.js";

const LONG = "The scribe drew this flower twice, and the second time with one more leaf. ".repeat(3).trim();
const editor = (page: Page) => page.locator(".note-editor-region");
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");

/** Press and release at one point, with the page drawn in between, as it is for a hand. */
async function pressByHand(page: Page, name: string): Promise<void> {
  const button = editor(page).getByRole("button", { name, exact: true });
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  await page.mouse.up();
}

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editor(page).getByRole("textbox").first().fill(LONG);
});

test("the first press of Done closes a note with a long comment, and keeps the comment", async ({ page }) => {
  await pressByHand(page, "Done");
  await expect(editor(page)).toHaveCount(0);
  await expect(notes(page).locator(".comment")).toHaveText([LONG]);
  await expectStored(page, LONG);
  expect(errors).toEqual([]);
});

test("the first press of Done closes a note while its tags are still being typed, and keeps the tags", async ({ page }) => {
  await editor(page).getByRole("textbox", { name: /Tags/ }).fill("botany, second hand, brown ink, folio 14, margin drawing");
  await pressByHand(page, "Done");
  await expect(editor(page)).toHaveCount(0);
  await expect(notes(page)).toContainText("#margin drawing");
  expect(errors).toEqual([]);
});

test("the first press of Delete note removes a note with a long comment that is still being typed", async ({ page }) => {
  await pressByHand(page, "Delete note");
  await expect(notes(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
