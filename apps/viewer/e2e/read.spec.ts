import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-c831 (V27/V28) — the read surface. Where the canvas chrome sits (V40/V80) is in occlusion.spec.ts.
//
// Every assertion here holds with the network cut, by design: the object grid, the filmstrip and the
// canvas chrome are rendered from the local manifest. If one of them started needing a tile to
// appear, that would itself be the regression.

test.describe("the read surface", () => {
  test("choosing a reading does not download the ornate display font", async ({ page }) => {
    // The (i) beside the reading chips was the only text here set in Vinque Antique bold italic, so one
    // letter cost a 724 kB font file.
    const fonts: string[] = [];
    page.on("request", (r) => { if (r.resourceType() === "font") fonts.push(r.url()); });

    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").first().click();
    await page.locator('.legend .opt[role="radio"]').nth(1).click(); // [0] is "General notes"

    const info = page.getByRole("button", { name: "About this reading", exact: true });
    await expect(info).toBeVisible();
    // Layout is what starts a font load, so let the button paint before asking whether loads are done:
    // `fonts.ready` is already resolved if nothing has asked for a font yet.
    await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      await document.fonts.ready;
    });

    // The recorder works: the UI font did load.
    expect(fonts.filter((u) => u.includes("LARAZ-Regular"))).not.toEqual([]);
    expect(fonts.filter((u) => u.includes("VinqueAntique"))).toEqual([]);
  });

  test("an image with no notes does not ask for a note to be selected", async ({ page }) => {
    await goOffline(page);
    const panel = page.locator("aside:not(.legend)");
    // Its notes are all in readings, so the general notes it opens on are none.
    await page.goto("./#/screenshots/o/o3");
    await expect(panel).toContainText("Notes · 0");
    await expect(panel).toContainText("No notes on this image yet.");
    await expect(panel).not.toContainText("Select a note");

    await page.goto("./#/voynich/o/ex-voynich.o1");
    await expect(panel).toContainText("Notes · 2");
    await expect(panel).toContainText("Select a note, or a marker on the image.");
  });

  test.describe("the filmstrip is one stop, not N (V27/V28)", () => {
    test.beforeEach(async ({ page }) => {
      await goOffline(page);
      await page.goto("./#/voynich");
      await page.locator("button.object").first().click();
      await expect(page.locator("button.frame").first()).toBeVisible();
    });

    test("one frame is a tab stop, each says its position, and arrow keys move between them", async ({ page }) => {
      const frames = page.locator("button.frame");
      const n = await frames.count();
      expect(n).toBeGreaterThan(1);
      // Roving tabindex (docs/research/a11y-interactions.md): a 12-item strip that costs 12 Tab
      // presses to walk past is a wall between the canvas and everything after it.
      await expect(page.locator('button.frame[tabindex="0"]')).toHaveCount(1);
      // Position is what a screen-reader user cannot see and the strip shows everyone else for free.
      await expect(frames.first()).toHaveAttribute("aria-label", new RegExp(`item 1 of ${n}$`));
      await expect(frames.nth(n - 1)).toHaveAttribute("aria-label", new RegExp(`item ${n} of ${n}$`));

      const labelOf = (i: number) => frames.nth(i).getAttribute("aria-label");
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);

      await frames.first().focus();
      expect(await focused()).toBe(await labelOf(0));

      await page.keyboard.press("ArrowRight");
      expect(await focused()).toBe(await labelOf(1));

      await page.keyboard.press("ArrowLeft");
      expect(await focused()).toBe(await labelOf(0));

      await page.keyboard.press("End");
      expect(await focused()).toBe(await labelOf(n - 1));

      await page.keyboard.press("Home");
      expect(await focused()).toBe(await labelOf(0));
    });
  });
});
