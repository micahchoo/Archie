import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-f08e (V91) — the door between the authored read and the object index. The fix was COPY, and
// nothing in the toolchain can tell that two controls name the same place differently. The spine's own
// labels (V86) are in src/components/narrative-spine.test.ts.
//
// Offline: the spine and both controls render from the local manifest.

test.describe("the door between the reading and the index (V91)", () => {
  test("the way back names the reading, and actually returns to it", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich-reading");
    await expect(page.locator(".num").first()).toBeVisible(); // hydrate before counting
    const sectionsBefore = await page.locator(".num").count();
    expect(sectionsBefore).toBeGreaterThan(1);

    // Assert the SHARED NOUN, not the exact words: the way out and the place it leads must sound like
    // two directions of one door.
    const out = page.locator("button.to-index");
    expect((await out.innerText()).toLowerCase()).toContain("items");
    await out.click();
    await expect(page.locator("text=/EXHIBIT · \\d+ ITEMS/i").first()).toBeVisible();
    const back = page.locator("button.to-read");
    await expect(back).toBeVisible();
    expect((await back.innerText()).toLowerCase()).toContain("reading");

    // The round trip is the part copy alone can't promise: one quiet step back to where you were.
    await back.click();
    await expect(page.locator(".num")).toHaveCount(sectionsBefore);
  });
});
