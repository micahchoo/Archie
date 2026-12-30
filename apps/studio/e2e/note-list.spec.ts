import { writeFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { outputFolder } from "./output-folder.js";
import { expectNoteSaved } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
const words = (page: Page) => cards(page).locator(".comment");
const inspector = (page: Page) => page.getByLabel("This item and its notes");

async function importCsv(page: Page, rows: string[]): Promise<void> {
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from(["object,comment,x,y,w,h,tags", ...rows].join("\n")),
  });
}

test("notes from one CSV keep the order of the sheet after a reload, and a filter finds one of many", async ({ page }) => {
  await openLocalArticle(page);
  const names = Array.from({ length: 12 }, (_, i) => `Remark ${String(i + 1).padStart(2, "0")}`);
  await importCsv(page, names.map((n, i) => `article,${n},${i * 5},5,4,4,${i === 6 ? "café" : ""}`));
  await expect(words(page)).toHaveText(names);
  await expect(inspector(page)).toContainText("12 notes");
  await expectNoteSaved(page, "Remark 12");
  await page.reload();
  await expect(words(page)).toHaveText(names);

  const filter = inspector(page).getByRole("searchbox", { name: "Filter notes" });
  await cards(page).last().scrollIntoViewIfNeeded();
  await expect(filter).toBeInViewport(); // the heading and the field stay while the list scrolls
  await filter.fill("cafe"); // a tag counts, and an accent is not needed
  await expect(words(page)).toHaveText(["Remark 07"]);
  await expect(inspector(page)).toContainText("1 of 12 notes");

  // The open note stays, also when its new text no longer matches.
  await cards(page).first().click();
  const editor = page.locator(".note-editor-region");
  await editor.getByLabel("Tags (comma-separated)").fill("");
  await editor.getByRole("textbox").first().fill("Rewritten");
  await expect(editor.getByRole("textbox").first()).toHaveValue("Rewritten");
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(inspector(page)).toContainText("No notes match “cafe”.");
  await filter.press("Escape"); // clears the field; it must not leave the image, as Escape does elsewhere here
  await expect(filter).toHaveValue("");
  await expect(filter).toBeFocused();
  await expect(cards(page)).toHaveCount(12);

  // On a phone the panel is low: a card that takes the focus still clears the held heading.
  await page.setViewportSize({ width: 390, height: 500 });
  await cards(page).last().focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+Tab");
  await expect(cards(page).nth(3)).toBeFocused();
  const [head, card] = [await page.locator(".notes-head").boundingBox(), await cards(page).nth(3).boundingBox()];
  expect(card!.y).toBeGreaterThanOrEqual(head!.y + head!.height);
});

test("notes on a recording run in time order, and each card says when", async ({ page }) => {
  const dir = outputFolder("note-list");
  writeFileSync(`${dir}/clip.wav`, makeWav(160_000));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const captions = page.getByLabel('Add captions from a file');
  const add = (from: number, to: number, text: string) => captions.setInputFiles({
    name: `${text}.vtt`, mimeType: "text/vtt", buffer: Buffer.from(`WEBVTT\n\n00:00:${from}.000 --> 00:00:${to}.000\n${text}\n`),
  });
  await add(12, 15, "Later");
  await expect(words(page)).toHaveText(["Later"]);
  await add(10, 10, "Sooner");
  await page.getByRole("button", { name: /Whole recording/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("All of it");
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();

  await expect(words(page)).toHaveText(["All of it", "Sooner", "Later"]);
  await expect(cards(page).locator(".place")).toHaveText(["Whole recording", "0:10", "0:12–0:15"]);
  await expect(inspector(page)).toContainText("3 notes");
});

test("a note that waits for a place is listed under its own image, above the notes", async ({ page }) => {
  await openLocalArticle(page);
  await importCsv(page, ["article,Placed,5,5,20,20,", "article,Waits here,,,,,", "cosmological,Waits there,,,,,"]);
  const waiting = inspector(page).getByRole("list", { name: "Notes to place on this image" });
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  await expect(waiting).toContainText("Waits here");
  await expect(inspector(page)).not.toContainText("Waits there");
  const [above, below] = [await waiting.boundingBox(), await cards(page).first().boundingBox()];
  expect(above!.y).toBeLessThan(below!.y);

  await inspector(page).getByRole("button", { name: "1 on cosmological" }).click();
  await expect(waiting).toContainText("Waits there");
  await expect(waiting).not.toContainText("Waits here");
  await expect(waiting.getByRole("button", { name: "Place on image" })).toBeFocused(); // the line that was pressed is gone
  await waiting.getByRole("button", { name: "Place on image" }).click();
  await expect(waiting).toContainText("Draw its box");
});

test("the result of a CSV names the list where notes wait, and says when no note was added", async ({ page }) => {
  await openLocalArticle(page);
  const sheet = ["article,Placed,5,5,20,20,", "article,Waits here,,,,,"];
  await importCsv(page, sheet);
  await expect(page.getByText("Added 1 note from your CSV. 1 note waits under “To place” until you draw its region.")).toBeVisible();
  await expect(inspector(page).locator("summary", { hasText: "To place" })).toBeVisible();
  await importCsv(page, sheet);
  await expect(page.getByText("No notes were added. 2 are already here.")).toBeVisible();
  await importCsv(page, ["No such image,Lost,5,5,20,20,"]);
  await expect(page.getByText(/^No notes were added\. Skipped 1: line 2: /)).toBeVisible();
});

test("notes from a CSV that Undo took back can be added from it again, also after a reload", async ({ page }) => {
  await openLocalArticle(page);
  const sheet = ["article,One,5,5,20,20,", "article,Two,6,5,20,20,"];
  await importCsv(page, sheet);
  await expect(cards(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Undo note change" }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator(".safety-state")).toHaveText(/^Only in this browser/);
  await page.reload();
  await expect(page.locator(".safety-state")).toHaveText(/^Only in this browser/);
  await importCsv(page, sheet);
  await expect(page.getByText("Added 2 notes from your CSV.")).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
});

test("a waiting note that is removed comes back with Undo, in its place, also after a reload", async ({ page }) => {
  await openLocalArticle(page);
  await importCsv(page, ["article,First waits,,,,,", "article,Second waits,,,,,"]);
  const waiting = inspector(page).getByRole("list", { name: "Notes to place on this image" }).getByRole("listitem");
  await expect(waiting).toHaveCount(2);
  const remove = () => waiting.first().getByRole("button", { name: "Remove" }).click();
  await remove();
  await expect(page.getByText("2 notes wait")).toHaveCount(0);
  await expect(page.getByText("Removed the note “First waits”, which had no place yet.")).toBeVisible();
  await expect(waiting).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(waiting).toContainText([/First waits/, /Second waits/]);
  await remove();
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(waiting).toContainText([/First waits/, /Second waits/]);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(waiting).toContainText([/First waits/, /Second waits/]);
});

test("Undo of a placed note puts its words back in the list that waits", async ({ page }) => {
  await openLocalArticle(page);
  await importCsv(page, ["article,Waits here,,,,,"]);
  const waiting = inspector(page).getByRole("list", { name: "Notes to place on this image" }).getByRole("listitem");
  await waiting.getByRole("button", { name: "Place on image" }).click();
  const note = inspector(page).getByRole("status").filter({ hasText: /note/ });
  const box = (await page.locator(".openseadragon-canvas").first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 60, { steps: 6 }); await page.mouse.up();
  await expect(note).toHaveText("1 note");
  await expect(waiting).toHaveCount(0);
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(waiting).toContainText(["Waits here"]);
  await page.getByRole("button", { name: /^Redo/ }).first().click();
  await expect(waiting).toHaveCount(0);
  await expect(note).toHaveText("1 note");
});
