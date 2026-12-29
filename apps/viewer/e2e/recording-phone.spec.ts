import { expect, test } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

// Notes at one time in a recording, on a phone: each bar with its number can be read and hit.

test.use({ hasTouch: true, isMobile: true });

for (const [name, viewport] of [["upright", { width: 390, height: 844 }], ["sideways", { width: 844, height: 390 }]] as const) {
  test(`the bars of the notes do not cover each other (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await goOffline(page);
    await withRecording(page);
    // All of the recording's notes in the same half minute.
    await page.route("**/published/voynich/manifest.json*", async (route) => route.fulfill({
      contentType: "application/json", body: (await (await route.fetch()).text()).replace(/"t=[\d.,]+"/g, '"t=10,40"'),
    }));
    await page.goto("./#/voynich");
    await page.locator("button.object", { hasText: "Kryptogramm" }).tap();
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
    // Also the lowest one can be hit: a tap opens its note.
    await bars.last().tap();
    await expect(page.locator(".open-note")).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/bars-${name}.png` });
  });
}
