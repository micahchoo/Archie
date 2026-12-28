import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-36e6 — the exhibit's credit, licence and metadata MUST be on screen in every reader.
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

/** The exhibit-level attribution, wherever it is rendered. */
const exhibitLine = ".credit .line[data-level='exhibit']";
const objectLine = ".credit .line[data-level='object']";

test.describe("exhibit-level rights reach every reader (Archie-36e6)", () => {
  test("a SINGLE-object exhibit shows the exhibit credit and licence, and its metadata in the fold", async ({ page }) => {
    await goOffline(page);
    // voynich-rosettes: one object ⇒ resolveLayout picks `single` ⇒ straight to the Reader, no grid.
    await page.goto("./#/voynich-rosettes");

    // Precondition: this really is the single layout. If the fixture ever grows a second object the
    // test would silently start proving the GRID case, which was never broken.
    await expect(page.locator(".reader")).toBeVisible();
    await expect(page.locator("button.object")).toHaveCount(0);

    // 1. The exhibit credit is on screen — the MUST-display obligation.
    await expect(page.locator(exhibitLine)).toHaveCount(1);
    await expect(page.locator(exhibitLine)).toContainText("Beinecke");

    // 2. Its licence rides the same line (the placement decision: named levels, always visible).
    const licence = page.locator(exhibitLine).getByRole("link", { name: "Public Domain Mark 1.0" });
    await expect(licence).toHaveAttribute("href", "http://creativecommons.org/publicdomain/mark/1.0/");

    // 3. The exhibit metadata run renders its rows. This is the count the ticket measured at ZERO.
    // They are folded (they are not MUST-display, and the notes come first), so the heading is what is on screen.
    const facts = page.locator(".reader details.facts");
    await expect(facts.locator("dl").first()).toBeHidden();
    await facts.locator("summary").click();
    await expect(facts.locator("h3")).toHaveText(["This image", "Exhibit"]);
    await expect(facts.locator("h3:last-of-type + dl dt").first()).toBeVisible();
    // 4. The object has its own credit. Both lines say which level they are, and they are not the same
    // sentence: an unnamed pair reads as one credit printed twice.
    await expect(page.locator(objectLine)).toHaveCount(1);
    await expect(page.locator(`${exhibitLine} .lvl`)).toHaveText("Exhibit");
    await expect(page.locator(`${objectLine} .lvl`)).toHaveText(/This /);
    const ex = ((await page.locator(exhibitLine).textContent()) ?? "").trim();
    const ob = ((await page.locator(objectLine).textContent()) ?? "").trim();
    expect(ex).not.toBe(ob);
  });
});
