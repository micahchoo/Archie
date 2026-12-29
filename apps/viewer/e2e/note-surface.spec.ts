import { test, expect } from "@playwright/test";
import { goOffline, openFirstNote } from "./offline.js";

// Archie-dbbc (V60/V64) — one note surface. A note was once on the screen twice when it opened and three times when it
// was expanded. Now it opens at full length in its own row, which gives up its short text for the time.
//
// Offline, like the rest of the suite: the panel renders from the local manifest.

test("an open note is on the screen once, in full, under a name that says what it is on", async ({ page }) => {
  const row = await openFirstNote(page);
  const note = page.locator(".open-note");
  await expect(page.locator(".note-body:visible")).toHaveCount(1);
  await expect(note).toHaveAttribute("aria-label", /^Note — .+/);
  const words = (await note.locator(".note-body").innerText()).trim();
  await expect(row).not.toContainText(words.slice(0, 20));
  expect(await note.evaluate((el) => el.scrollHeight - el.clientHeight), "part of the note is behind a scroll of its own").toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(row).toContainText(words.slice(0, 20));
});

test("a picture in a note opens large, as the only dialog, and Escape comes back to the open note", async ({ page }) => {
  // The remote image is blocked: the tile is a button that shows and stays usable either way.
  await goOffline(page);
  await page.goto("./#/sampler");
  await page.locator("button.object", { hasText: "The first page of the Voynich" }).click();
  const rows = page.locator(".note-row");
  await expect(rows.first()).toBeVisible();
  const tile = page.locator(".open-note button.tile");
  for (let i = 0; i < (await rows.count()) && (await tile.count()) === 0; i++) await rows.nth(i).click();
  await tile.click();
  await expect(page.locator("div.lb[role='dialog']")).toBeVisible();
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("div.lb")).toHaveCount(0);
  await expect(page.locator(".open-note")).toBeVisible();
});
