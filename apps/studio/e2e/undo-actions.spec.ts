import { test, expect, type Page } from "@playwright/test";
import { expectNoteSaved } from "./persisted-targets.js";

// Exercise the production command wiring through the UI. Whole-image notes use the same
// create command as a drawn region without depending on remote IIIF tiles or pointer geometry.
const objectId = "ex-voynich.o9";
const copySlug = "voynich-rosettes-copy";
const notes = (page: Page) => page.getByRole("list", { name: "Notes on this object" });
const comment = (page: Page) => page.locator(".note-editor-region textarea").first();
const undo = (page: Page) => page.getByRole("group", { name: "Note history" }).getByRole("button", { name: "Undo note change", exact: true });
const redo = (page: Page) => page.getByRole("group", { name: "Note history" }).getByRole("button", { name: "Redo note change", exact: true });

async function savedEditor(page: Page) {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto(`/studio/#/voynich-rosettes/o/${objectId}`);
  await page.getByRole("button", { name: "Keep a copy", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/` + copySlug + "$"));
  await page.locator(`[data-plate-id="${objectId}"]`).click();
  await expect(notes(page).locator(".note-opt").first()).toBeVisible();
  await expect(undo(page)).toBeVisible();
}

async function editComment(page: Page, text: string) {
  await comment(page).fill(text);
  await comment(page).blur();
  await expect(comment(page)).toHaveValue(text);
}

async function reopenSaved(page: Page) {
  // Leaving the editor awaits its save. Reopening and reloading then read actual OPFS content,
  // independent of the temporary undo overlay or a still-mounted form.
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.locator(`[data-plate-id="${objectId}"]`).click();
  await page.reload();
  await expect(notes(page).locator(".note-opt").first()).toBeVisible();
  await expect(undo(page)).toBeDisabled();
}

test("two completed note creations undo and redo separately", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await savedEditor(page);
  const count = await notes(page).locator(".note-opt").count();
  const create = page.getByRole("button", { name: /Whole image/ });
  await create.click();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count + 1);
  const first = await notes(page).locator(".note-opt[aria-expanded=true]").getAttribute("data-note-id");
  await comment(page).fill("Not empty, so it stays"); // a third action, between the two
  await create.click();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count + 2);
  await undo(page).click();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count + 1);
  await expect(notes(page).locator(`[data-note-id="${first}"]`)).toBeVisible();
  await undo(page).click();
  await expect(notes(page).locator(`[data-note-id="${first}"]`)).toContainText("No text yet");
  await undo(page).click();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count);
  await redo(page).click();
  await expect(notes(page).locator(`[data-note-id="${first}"]`)).toBeVisible();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count + 1);
  await redo(page).click();
  await redo(page).click();
  await expect(notes(page).locator(".note-opt")).toHaveCount(count + 2);
  expect(errors).toEqual([]);
});

test("a kept copy holds the notes as the example showed them, without a change that was undone", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  await page.goto(`/studio/#/voynich-rosettes/o/${objectId}`);
  const rows = notes(page).locator(".note-opt");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editComment(page, "I take this back");
  await undo(page).click();
  await undo(page).click();
  await expect(rows).toHaveCount(count);

  await page.getByRole("button", { name: "Keep a copy", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/${copySlug}$`));
  await page.locator(`[data-plate-id="${objectId}"]`).click();
  await expect(rows).toHaveCount(count);
  await expect(notes(page)).not.toContainText("I take this back");
});

test("undo never takes away the notes that came with a kept copy", async ({ page }) => {
  await savedEditor(page);
  const rows = notes(page).locator(".note-opt");
  const count = await rows.count(); // savedEditor waited for the first note
  // Nothing has been changed in the copy yet, so there is nothing to undo.
  await expect(undo(page)).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows).toHaveCount(count);

  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(rows).toHaveCount(count + 1);
  await undo(page).click();
  await expect(rows).toHaveCount(count);
  await expect(undo(page)).toBeDisabled();
});

test("an edit after undo, and an edit to a note that undo brought back, are both saved", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await savedEditor(page);
  const row = notes(page).locator(".note-opt").first();
  const id = await row.getAttribute("data-note-id");
  await row.click();
  const original = await comment(page).inputValue();
  await editComment(page, "A first interpretation to undo");
  await undo(page).click();
  await expect(comment(page)).toHaveValue(original);
  await editComment(page, "A revised interpretation after undo");
  await expect(redo(page)).toBeDisabled();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(notes(page).locator(`[data-note-id="${id}"]`)).toContainText("A revised interpretation after undo");

  const rows = notes(page).locator(".note-opt");
  const count = await rows.count();
  expect(count, "this needs a second note to delete").toBeGreaterThanOrEqual(2);
  const restoredId = await rows.nth(1).getAttribute("data-note-id");
  const restored = notes(page).locator(`[data-note-id="${restoredId}"]`);
  await restored.click();
  const restoredOriginal = await comment(page).inputValue();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await expect(rows).toHaveCount(count - 1);
  await undo(page).click();
  await expect(restored).toBeVisible();
  await expect(rows).toHaveCount(count);
  await restored.click();
  await expect(comment(page)).toHaveValue(restoredOriginal);
  await editComment(page, "A restored note with a new interpretation");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(redo(page)).toBeDisabled();

  // In the note log itself: a page that closes sets unsaved notes aside, which would hide a save that failed.
  await expectNoteSaved(page, "A revised interpretation after undo");
  await expectNoteSaved(page, "A restored note with a new interpretation");
  await reopenSaved(page);
  await expect(rows).toHaveCount(count);
  await expect(restored).toContainText("A restored note with a new interpretation");
  await expect(notes(page).locator(`[data-note-id="${id}"]`)).toContainText("A revised interpretation after undo");
  await expect(notes(page)).not.toContainText("A first interpretation to undo");
  expect(errors).toEqual([]);
});
