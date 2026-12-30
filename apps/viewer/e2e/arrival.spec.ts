import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Archie-4635 / UX-AUDIT-viewer-arrival V1–V4: "Open another library" was a ONE-WAY DOOR — it tore
// the open library down before asking for a new one, so a misclick cost you your place with no way
// back. The fix makes the chooser a surface over the library rather than a replacement for it.
//
// This spec is the reason the whole suite exists. The Cancel button was typed on EmptyHall's $props()
// and omitted from the destructuring beside it, so `{#if oncancel}` referenced a name that did not
// exist and the button silently never rendered — svelte-check: 1464 files, 0 errors, 0 warnings.
// Nothing static can see that. Only a browser can.

test.describe("arrival is recoverable", () => {
  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("opening the chooser offers a way back (V1)", async ({ page }) => {
    const before = await page.locator("a.card").count();
    await expect(page.locator(".topbar")).toBeVisible();

    await page.locator("button.open-another").click();
    await expect(page.getByRole("heading", { name: "Open a library" })).toBeVisible();
    // A top bar that navigates the library you are about to replace would lie about where you are (V2).
    await expect(page.locator(".topbar")).toHaveCount(0);

    // THE regression guard: a way out must RENDER, not merely be wired.
    const cancel = page.locator("button.cancel");
    await expect(cancel).toBeVisible();
    await expect(cancel).toHaveText(/keep reading this library/i);

    await cancel.click();
    // The library was never torn down, so it comes back whole — not re-fetched, not empty.
    await expect(page.locator("a.card")).toHaveCount(before);
    await expect(page.locator(".topbar")).toBeVisible();

    // Escape is the same way out.
    await page.locator("button.open-another").click();
    await expect(cancel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("a.card")).toHaveCount(before);
    await expect(cancel).toHaveCount(0);
  });

  test("Back closes the chooser and keeps the visitor in the library, and so does a way out on the screen", async ({ page }) => {
    const chooser = page.getByRole("heading", { name: "Open a library" });
    const openAnother = page.locator("button.open-another");
    await openAnother.click();
    await expect(chooser).toBeVisible();
    await page.goBack();
    await expect(chooser).toHaveCount(0);
    await expect(page.locator("a.card").first()).toBeVisible();

    // Forward is the way in again. A way out on the screen is the same step as Back, and leaves none behind.
    await page.goForward();
    await expect(chooser).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("a.card").first()).toBeVisible();
    await openAnother.click();
    await page.locator("button.cancel").click();
    await expect(page.locator("a.card").first()).toBeVisible();

    // A reload of the chooser is still the chooser, with the library behind it.
    await openAnother.click();
    await page.reload();
    await expect(chooser).toBeVisible();
    await page.goBack();
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("Back from the chooser returns to the section that was open", async ({ page }) => {
    await page.route(/published\/exhibits\.json/, async (route) => {
      const response = await route.fetch(), json = await response.json();
      json.exhibits = json.exhibits.filter((e: { slug: string }) => e.slug === "screenshots");
      await route.fulfill({ response, json: { ...json, library: { id: json.library?.id } } }); // a copy of one exhibit
    });
    await page.reload();
    const steps = page.locator(".cn-pos").first();
    await page.getByRole("button", { name: /^Next section/ }).click();
    await expect(steps).toHaveText(/2 of/);
    const address = page.url();
    for (const leave of [() => page.goBack(), () => page.evaluate(() => { // twice, before the first is done
      for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    })]) {
      await page.locator("button.open-another").click();
      await expect(page.getByRole("heading", { name: "Open a library" })).toBeVisible();
      await leave();
      await expect(steps).toHaveText(/2 of/);
      expect(page.url()).toBe(address);
    }
  });

  test("a cold arrival has no way back, and offers none", async ({ context }) => {
    // With no library open there is nothing to cancel BACK to, so the button must be absent rather
    // than present-and-dead. `oncancel` is passed only while choosing over a loaded library
    // (`canCancelChoosing`) — this is the other half of that contract, and the reason the prop is
    // optional in the first place. A 404 (not an abort) is what reads as "no baked tree here".
    const cold = await context.newPage();
    await goOffline(cold);
    await cold.route(/\/published\//, (r) => r.fulfill({ status: 404, body: "" }));
    await cold.goto("./#/__no-such-library__");
    await expect(cold.getByRole("heading", { name: "Open a library" })).toBeVisible();
    await expect(cold.locator("button.cancel")).toHaveCount(0);
    await cold.close();
  });
});
