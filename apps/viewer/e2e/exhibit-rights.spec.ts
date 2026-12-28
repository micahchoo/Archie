import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-36e6 — the credit, licence and metadata of the exhibit and of the item MUST each be on screen: the item's under
// it, the exhibit's on its About page, which every exhibit with a credit has.
//
// The defect: the exhibit's metadata was shown only in `ObjectGrid`, and a single-object exhibit routes
// straight past the grid to the Reader. So `voynich-rosettes` — one object, carrying an exhibit
// `requiredStatement`, a `rights` URI and three metadata entries — rendered NONE of them anywhere in
// the SPA. A IIIF requiredStatement is MUST-display, and the failure was invisible: the page looked
// complete, and the OBJECT's own credit sitting in the same corner made it look correct.
//
// THE GATE IS THE RENDERED ARTIFACT, not a unit suite. The ticket is explicit about this and so is
// `.claude/rules/two-typescript-compilers.md`: a green suite over a surface that carries nothing is
// this repo's most-repeated failure. Everything below counts elements on the driven page.
//
// The narrative's credit and metadata are in narrative-header.spec.ts, the grid's in VIEW-054.
//
// Offline throughout — the credit block comes from the local manifest. If it ever needed a tile to
// appear, that would itself be the regression.

test("an item has its own credit and licence under it, and the exhibit's are on About", async ({ page }) => {
  await goOffline(page);
  // voynich-rosettes: one object, so the exhibit opens on it and has no page of items.
  await page.goto("./#/voynich-rosettes");
  await expect(page.locator(".reader")).toBeVisible();
  await expect(page.locator("button.object")).toHaveCount(0);

  const credit = page.locator(".credit");
  await expect(credit).toHaveCount(1);
  await expect(credit).toContainText("MS 408 (public domain)");
  await expect(credit).not.toContainText("Voynich folios courtesy of");
  await expect(credit.getByRole("link", { name: "Public Domain Mark 1.0" })).toHaveAttribute("href", "http://creativecommons.org/publicdomain/mark/1.0/");
  const facts = page.locator(".reader details.facts");
  await expect(facts.locator("dl").first()).toBeHidden();
  await facts.locator("summary").click();
  await expect(facts.locator("dl dt").first()).toBeVisible();

  await page.getByRole("link", { name: "About", exact: true }).click();
  await expect(page.locator(".about-page .credit")).toContainText("Voynich folios courtesy of");
  await expect(page.locator(".about-page .credit").getByRole("link", { name: "Public Domain Mark 1.0" })).toBeVisible();
  await expect(page.locator(".about-page dl .row")).toHaveCount(3);
});
