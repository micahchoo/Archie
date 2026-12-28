import { test, expect, type Locator } from "@playwright/test";
import { goOffline, inkOf } from "./offline.js";

// The licence of a map asks for its maker's name on it, for every visitor and without a click. OpenStreetMap also asks
// for the way to its terms (osmfoundation.org/wiki/Licence/Attribution_Guidelines, "Interactive maps").
// The tiles are ours, in two colours: a picture that the credit could be lost in.
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#f2efe9"/><path d="M0 256 256 0v256z" fill="#1b2430"/></svg>';

/** Whether a finger or an eye meets the credit itself at its corners and in its middle. */
const uncovered = (credit: Locator) => credit.evaluate((el) => {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  return ([[left + 3, top + 3], [right - 3, top + 3], [left + 3, bottom - 3], [right - 3, bottom - 3], [(left + right) / 2, (top + bottom) / 2]] as const)
    .every(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit !== null && el.contains(hit); });
});

for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["computer", { width: 1280, height: 800 }]] as const) {
  test(`a map says who made it, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await goOffline(page);
    await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: TILE }));
    await page.goto("./#/geo-map");
    await expect.poll(() => inkOf(page.locator(".openseadragon-canvas canvas")), "the map is drawn").toBeGreaterThan(1);

    const credit = page.getByRole("main").getByRole("paragraph").filter({ hasText: "© OpenStreetMap contributors" });
    await expect(credit).toBeInViewport({ ratio: 1 });
    expect(await uncovered(credit)).toBe(true);
    await expect(credit.getByRole("link", { name: "OpenStreetMap" })).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");

    // A note brings the camera near, and with it the small map in the corner.
    await page.locator(".note-row").first().click();
    const small = page.locator(".navigator");
    if (name === "phone") await expect(small).toHaveCount(0); // it would cover the marks
    else await expect(small).toBeVisible();
    await expect(credit).toBeInViewport({ ratio: 1 });
    expect(await uncovered(credit)).toBe(true);
    if (name === "phone") return;
    const [a, b] = [(await credit.boundingBox())!, (await small.boundingBox())!];
    expect(a.x + a.width <= b.x || a.y + a.height <= b.y, "the credit and the small map do not meet").toBe(true);
  });
}
