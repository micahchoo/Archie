import { expect, test } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Notes at one time in a recording: each bar with its number can be read and hit.

for (const [name, viewport, touch] of [["a phone", { width: 390, height: 844 }, true], ["a phone on its side", { width: 844, height: 390 }, true], ["a computer", { width: 1280, height: 800 }, false]] as const) test.describe(name, () => {
  test.use({ viewport, hasTouch: touch, isMobile: touch });
  test("the bars of the notes do not cover each other, and none is cut", async ({ page }) => {
    await goOffline(page);
    await withRecording(page);
    // All of the recording's notes in the same half minute.
    await page.route("**/published/voynich/manifest.json*", async (route) => route.fulfill({
      contentType: "application/json", body: (await (await route.fetch()).text()).replace(/"t=[\d.,]+"/g, '"t=10,40"'),
    }));
    await page.goto("./#/voynich");
    await page.locator(".object", { hasText: "Kryptogramm" }).click();
    const bars = page.locator(".tl-mark");
    await expect(bars).toHaveCount(4);
    const seen = (await bars.evaluateAll((all) => all.map((bar) => {
      const r = bar.getBoundingClientRect(), number = document.createRange();
      number.selectNodeContents(bar);
      const n = number.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, size: Math.min(r.width, r.height), whole: n.width > 0 && n.top >= r.top && n.bottom <= r.bottom && n.right <= r.right };
    }))).sort((a, b) => a.top - b.top);
    for (const [i, bar] of seen.entries()) {
      expect(bar.size).toBeGreaterThanOrEqual(24); // WCAG 2.5.8
      expect(bar.whole).toBe(true);
      if (i > 0) expect(bar.top).toBeGreaterThanOrEqual(seen[i - 1]!.bottom);
    }
    // All of them show without a scroll where there is room.
    const rows = (await page.locator(".all-rows").boundingBox())!;
    if (viewport.height > 400) expect(seen.at(-1)!.bottom).toBeLessThanOrEqual(rows.y + rows.height);
    // Also the lowest one can be hit, and it is then whole.
    await bars.last().click();
    await expect(page.locator(".open-note")).toBeVisible();
  });
});

test("many rows scroll, and the edge where they go on fades", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await goOffline(page);
  await withRecording(page);
  await page.route("**/published/voynich/manifest.json*", async (route) => {
    const json = await (await route.fetch()).json();
    const notes = json.items.at(-1).annotations[0].items, one = notes[0];
    for (let n = 0; n < 9; n++) notes.push({ ...one, id: `${one.id.slice(0, -1)}${"ABCDEFGHJ"[n]}` });
    return route.fulfill({ json });
  });
  await page.goto("./#/voynich");
  await page.locator(".object", { hasText: "Kryptogramm" }).click();
  const rows = page.locator(".all-rows");
  await expect(rows).toHaveClass(/more/);
  expect((await rows.boundingBox())!.height).toBeLessThan(150); // the recording keeps its room
  await rows.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(rows).not.toHaveClass(/more/);
});
