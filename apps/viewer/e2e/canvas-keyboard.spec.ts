import { test, expect } from "@playwright/test";
import { CANVAS, aHaloNote, goOffline, openPaintedNarrative, openPaintedNote } from "./offline.js";

// Archie-3d55 (V90/V25/V26) — the canvas is reachable, nameable and escapable by keyboard.
//
// The ticket asks for two assertions that regress the moment someone adds an unnamed control: the
// tab-stop COUNT and that every stop has an accessible name. Both are here.
//
// V45's half, the marks as one tab stop with roving arrows, is in read-canvas.spec.ts, and its logic in
// packages/render-mount (read-overlay.test.ts).

/** Every element in the page's tab sequence, with whatever name it would announce. */
const tabStops = (page: import("@playwright/test").Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[tabindex="0"], a[href], button:not([tabindex="-1"]), input, select, textarea')]
      .filter((el) => {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") return false;
        return !el.closest("[inert]") && !el.closest("astro-dev-toolbar");
      })
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        cls: typeof el.className === "string" ? el.className.split(" ")[0] : "",
        role: el.getAttribute("role") ?? "",
        name: (el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || "").slice(0, 60),
      })));

// These sweeps stay on `voynich`: offline, its remote canvas is torn back out of the DOM, the harshest
// place to prove the surrounding chrome is named. The canvas-anchored tests below use `screenshots`,
// whose images are local (premise asserted in canvas-offline.spec.ts).
test.describe("nothing in the reader is an anonymous tab stop (V90)", () => {
  test("every tab stop announces something", async ({ page }) => {
    // The general form of V90's finding. Two of the four canvas stops announced nothing; this sweeps
    // the whole reader so a new unnamed control anywhere is a failure, not just on the canvas.
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator(".object").first().click();
    await expect(page.locator(".frame").first()).toBeVisible();

    const stops = await tabStops(page);
    expect(stops.length).toBeGreaterThan(0);
    const anonymous = stops.filter((s) => s.name === "");
    expect(anonymous, `anonymous tab stops: ${JSON.stringify(anonymous)}`).toHaveLength(0);
    // Escape hands focus to `main`, never to <body>, where a keyboard reader loses their place. The
    // step itself is driven below; this is the landing place, on a page whose canvas is torn out.
    await expect(page.locator(".reader main")).toHaveAttribute("tabindex", "-1");
  });
});

// ---------------------------------------------------------------------------------------------
// On a PAINTED canvas (`screenshots`, local images — see canvas-offline.spec.ts).
// ---------------------------------------------------------------------------------------------

/** Where focus is, described well enough to tell "in the canvas" from "landed on main". */
const focusReport = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a?.tagName.toLowerCase() ?? null,
      cls: typeof a?.className === "string" ? a.className : "",
      inCanvas: !!a?.closest(".openseadragon-container"),
    };
  });

/** A cheap fingerprint of what the canvas is currently showing. */
const canvasShot = async (page: import("@playwright/test").Page) =>
  (await page.locator(CANVAS).first().screenshot()).toString("base64");

test.describe("the canvas is a named, reachable keyboard stop (V90/V25)", () => {
  test("the canvas names its arrow keys, and they move the image", async ({ page }) => {
    // The label promises panning. Asserting only the attribute would let the promise outlive the
    // binding — OSD owns the arrow keys precisely BECAUSE the readers deliberately leave them unbound
    // (Reader.svelte / NarrativeReader.svelte both say so), so a stray `preventDefault` upstream is a
    // silent way to break it. Compare what is on screen before and after.
    await goOffline(page);
    await openPaintedNarrative(page);
    const canvas = page.locator(CANVAS).first();
    // A reader cannot guess the keys of a deep-zoom surface, so its name carries them (V90).
    await expect(canvas).toHaveAttribute("tabindex", "0");
    await expect(canvas).toHaveAttribute("aria-label", /arrow/i);
    await canvas.focus();

    const before = await canvasShot(page);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(async () => (await canvasShot(page)) !== before, { timeout: 10_000, message: "ArrowRight did not pan the canvas" })
      .toBe(true);
  });

  test("the keys that OpenSeadragon has and Archie does not name do nothing", async ({ page }) => {
    await goOffline(page);
    await openPaintedNarrative(page);
    await page.locator(CANVAS).first().focus();
    const before = await canvasShot(page);
    for (const key of ["f", "r", "Shift+R", "w", "a"]) await page.keyboard.press(key); // mirror, turn, turn back, move
    await page.waitForTimeout(1500); // a turn takes 1.2 s
    expect(await canvasShot(page) === before, "a letter changed the picture").toBe(true);
  });
});

test.describe("Escape is a ladder, not one binding (V26/V25)", () => {
  test("the whole ladder walks out one rung at a time", async ({ page, baseURL }) => {
    // The point of a ladder is that each press is the SMALLEST step that changes something, so a
    // reader holding Escape walks out rather than teleporting. Asserting the rungs individually would
    // not catch a collapse — a binding that jumped straight from an open note to the index passes
    // every single-rung test. Walking it in one go is what pins the order.
    const note = await aHaloNote(baseURL!);
    await goOffline(page);
    await openPaintedNote(page, note.ulid);
    await expect(page.locator(".open-note")).toBeVisible();
    await page.locator(CANVAS).first().focus();

    // Rung 1 — close the note. It must NOT also leave the object.
    await page.keyboard.press("Escape");
    await expect(page.locator(".open-note")).toHaveCount(0);
    await expect(page.locator(".narrative")).toHaveCount(1);
    expect(await focusReport(page)).toMatchObject({ inCanvas: true });

    // Rung 2 — leave the canvas, land on main.
    await page.keyboard.press("Escape");
    await expect.poll(() => focusReport(page), { timeout: 10_000 }).toMatchObject({ tag: "main", inCanvas: false });
    await expect(page.locator(".narrative")).toHaveCount(1); // still reading — it did not skip a rung

    // Rung 3 — up a level. For a narrative that is its object index, not an exhibit overview.
    await page.keyboard.press("Escape");
    await expect(page.locator(".object").first()).toBeVisible();
    await expect(page.locator(".narrative")).toHaveCount(0);

    // Rung 4 — the top. The way back is the link to the narrative; Escape must
    // not fall through it into the gallery, which would throw away the reader's place entirely.
    const index = await page.evaluate(() => location.hash);
    await page.keyboard.press("Escape");
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await page.evaluate(() => location.hash), "Escape left the index").toBe(index);
    await expect(page.locator(".object").first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: "Narrative" })).toHaveCount(1);
  });
});
