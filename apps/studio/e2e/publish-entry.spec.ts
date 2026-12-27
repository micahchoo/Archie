import { test, expect } from "@playwright/test";
import { forkExample } from "./fork-example.js";

// THE SPLIT ENTRY POINT (Q-15) — one header control, two verbs.
//
// "Publish" opens the site half (the home card, or the first-run setup); "Export a copy…" opens the
// artifact half directly. Driven, because `intent` is a NEW PROP threaded App → publish-flows →
// Publish.svelte, and a prop can be typed and never destructured while svelte-check reports 0/0
// (.claude/rules/two-typescript-compilers.md — that exact defect shipped a dead Cancel button once).

const IDENTITY_KEY = "archie.displayName.v1";

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((key) => {
    try { localStorage.setItem(key, "E2E Tester"); } catch { /* private mode */ }
  }, IDENTITY_KEY);
  await forkExample(page);
});

test("the two entries are independent — each visit honours the button that opened it", async ({ page }) => {
  // `intent` is read on OPEN only, so a stale value would make the SECOND visit wrong while the
  // first looked perfect. Both orders, in one test, because that is the failure this catches.
  const dialog = page.getByRole("dialog", { name: "Publish" });

  await page.locator('[data-action="export-a-copy"]').click();
  await expect(dialog.getByRole("heading", { name: /export a copy/i })).toBeVisible();
  await expect(dialog.locator('[data-export="zip"]')).toBeVisible();
  // Not the site question: an ignored `intent` prop lands on the destination screen, which would still
  // pass any assertion about the dialog merely being open.
  await expect(dialog.locator("[data-destination]")).toHaveCount(0);

  // The two readers sit in one group, so an author whose library is too big for one file sees the route
  // that works.
  await expect(dialog.locator(".pair [data-export]")).toHaveCount(2);
  // The single-file row is never pre-greyed: a probe measures the published tree and the export's guard
  // measures raw asset bytes, so only the guard can refuse. The row states the cap up front.
  const single = dialog.locator('.pair [data-export="single-file"]');
  await expect(single).toHaveAttribute("data-available", "true");
  await expect(single).toBeEnabled();
  await expect(single).toContainText(/50 MB/);
  await expect(dialog.locator('.pair [data-export="folder-viewer"]')).toHaveAttribute("data-available", "true"); // Chromium has the picker

  await dialog.getByRole("button", { name: /^Cancel$|^← Back$/ }).first().click();
  await page.keyboard.press("Escape");

  await page.locator("button.publish-signal").click();
  await expect(dialog.getByRole("heading", { name: /where should this library live/i })).toBeVisible();

  await page.keyboard.press("Escape");
  await page.locator('[data-action="export-a-copy"]').click();
  await expect(dialog.getByRole("heading", { name: /export a copy/i })).toBeVisible();
});
