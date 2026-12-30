import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-f08e (V91) — an exhibit with a narrative opens with it, and its items are one link away. Both are pages of the
// exhibit with a name, a link and an address of their own (ADR-0021).
//
// Offline: the pages render from the local manifest.

test("Narrative and Items are two pages: links, addresses, and Back between them", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  const pages = page.getByRole("navigation", { name: "Pages of this exhibit" });
  const here = pages.locator("[aria-current]");
  await expect(here).toHaveText("Narrative");
  const sections = page.locator(".sections li");
  await expect(sections).toHaveCount(6);
  await page.getByRole("button", { name: /^Next section/ }).click();
  await expect(page).toHaveURL(/#\/voynich-reading\/s\//);
  const atSection = page.url();

  await pages.getByRole("link", { name: "Items" }).click();
  await expect(page.locator(".object").first()).toBeVisible();
  await expect(here).toHaveText("Items");
  await expect(page).toHaveURL(/#\/voynich-reading\/items$/);
  await page.reload();
  await expect(page.locator(".object").first()).toBeVisible();

  // An item from here leads back here, and not to the narrative.
  await page.locator(".object").first().click();
  await expect(page.locator(".reader")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".object").first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(atSection);
  await expect(page.locator('.sections [aria-current="true"]')).toHaveText(/^2 /);
  await pages.getByRole("link", { name: "Items" }).click();
  await pages.getByRole("link", { name: "Narrative" }).click();
  await expect(sections).toHaveCount(6);
});

test("two quick steps back, from an item through the items, land on the section that was read", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await page.getByRole("button", { name: /^Next section/ }).click();
  await expect(page).toHaveURL(/\/s\/s2$/);
  await page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: "Items" }).click();
  await page.locator(".object").first().click();
  await expect(page.locator(".reader")).toBeVisible();
  await page.evaluate(() => { history.back(); history.back(); });
  await expect(page.locator('.sections [aria-current="true"]')).toHaveText(/^2 /);
  await page.waitForTimeout(300); // nothing later takes it away
  await expect(page).toHaveURL(/\/s\/s2$/);
});

test("Escape with nothing open leads from the narrative to the items", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(page.locator(".sections li")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/items$/);
});

test("the grid is where it was after a visit to another page", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/items");
  const grid = page.locator("main.overview");
  await expect(page.locator(".object").first()).toBeVisible();
  await grid.evaluate((el) => { el.scrollTop = 400; });
  const top = await grid.evaluate((el) => el.scrollTop);
  expect(top, "the grid does not scroll, so this proves nothing").toBeGreaterThan(100);
  await page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: "Narrative" }).click();
  await expect(page.locator(".sections li").first()).toBeVisible();
  await page.goBack();
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBe(top);
});

test("a note takes the sections' place and gives it back where they were", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading/s/3");
  const panel = page.locator(".panel");
  const active = page.locator('.sections [aria-current="true"]');
  await expect(active).toHaveText(/^4 /);
  await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await page.waitForTimeout(600); // the scroll to the section has ended
  const top = await panel.evaluate((el) => el.scrollTop);
  await page.getByRole("button", { name: /^Notes \d/ }).click();
  await page.locator(".note-row").first().click();
  await expect(page.locator(".open-note")).toBeVisible();
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(page.locator(".open-note")).toHaveCount(0);
  // The place of a section can lie between two pixels: a smooth scroll then stops at the one, and a jump at the other.
  await expect.poll(() => panel.evaluate((el, was) => Math.abs(el.scrollTop - was), top)).toBeLessThanOrEqual(1);
  await expect(active).toHaveText(/^4 /);
});
