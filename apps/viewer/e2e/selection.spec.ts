import { test, expect, type Page } from "@playwright/test";
import { CANVAS, FRAME, HALO, aHaloNote, aWholeObjectNote, boxOf, goOffline, openPainted, openPaintedNarrative, openPaintedNote } from "./offline.js";

// Archie-52a0 (V43/V46/V47) — what the canvas says about the note you opened.
//
// These run on `screenshots`, whose images are local (see offline.ts);
// `canvas-offline.spec.ts` asserts that premise.
//
// The embed draws with the same code, and `recipes/smoke.mjs` drives it in the built bundle. What a mark does
// as a control (stacked marks, a drag, a finger, the keyboard) is in read-canvas.spec.ts.

test.describe("the selection ring means something (V43)", () => {
  test("a note is ringed, takes nothing from the picture, and a REAL mouse click on its mark opens it again", async ({ page, baseURL }) => {
    // The hit test, driven with a real pointer. Keyboard Enter and a synthetic
    // `el.dispatchEvent(new MouseEvent("click"))` BOTH succeed against code where a real mouse click
    // does nothing (.claude/rules/osd-overlay-wrapper.md's table) — so neither is written here.
    //
    const note = await aHaloNote(baseURL!);
    await goOffline(page);
    await openPaintedNote(page, note.ulid);

    // THE RING. Soft, so a fault in the ring does not hide the result of the click.
    await expect(page.locator(HALO)).toHaveCount(1);
    const ring = (await boxOf(page, HALO))!;
    // Real extent: a ring collapsed to 0x0 is present and invisible. Its strokes are in selection-halo.test.ts.
    expect.soft(Math.min(ring.width, ring.height), `the ring is ${ring.width}x${ring.height}`).toBeGreaterThan(4);
    // Not announced: the note it names is already open and read out.
    await expect.soft(page.locator(HALO)).toHaveAttribute("aria-hidden", "true");
    // OSD wraps every overlay in a div that takes pointer events, which would make the ring a lid over the
    // very mark it circles (.claude/rules/osd-overlay-wrapper.md). It is named after the overlay's own id.
    const wrapper = await page.locator(HALO).evaluate((el) => {
      const w = el.parentElement!;
      return { id: w.id, pointerEvents: getComputedStyle(w).pointerEvents };
    });
    expect.soft(wrapper).toEqual({ id: expect.stringMatching(/^overlay-wrapper-archie-selection-halo/), pointerEvents: "none" });

    const canvasOpen = (await boxOf(page, CANVAS))!;
    await page.keyboard.press("Escape");
    await expect(page.locator(".open-note")).toHaveCount(0);
    await expect(page.locator(HALO)).toHaveCount(0); // a ring that stays when no note is open says nothing
    // The note is read in the panel, so the picture keeps its size and its place, and the mark is where the ring was.
    expect(await boxOf(page, CANVAS)).toEqual(canvasOpen);
    await page.mouse.click(ring.x + ring.width / 2, ring.y + ring.height / 2);

    // The note that was clicked, not merely "a note opened" — landing on the exhibit's first note is
    // the wrong answer a broken hit test is most likely to produce.
    await expect(page.locator(".open-note")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".open-note")).toContainText(note.text.slice(0, 40));
    await expect(page.locator(HALO)).toHaveCount(1);
  });
});

test.describe("the whole-object frame is a mark too (V46)", () => {
  test("a whole-object note is a named, focusable frame, and it survives Hide marks", async ({ page, baseURL }) => {
    // Archie-ed50: Hide marks clears the region marks, and the frame is deliberately exempt because it
    // is the only thing left holding the canvas in the tab order. Hiding it too would make Hide marks a
    // one-way door for a keyboard reader.
    const note = await aWholeObjectNote(baseURL!);
    await goOffline(page);
    await openPaintedNote(page, note.ulid);
    // A note with no region has nothing to ring. It gets a frame round the whole object instead, which is
    // the canvas's one named keyboard stop, and no ring.
    const isNamedStop = async () => {
      await expect(page.locator(FRAME)).toHaveCount(1);
      await expect(page.locator(FRAME)).toHaveAttribute("tabindex", "0");
      await expect(page.locator(FRAME)).toHaveAttribute("aria-label", /.+/);
    };
    await isNamedStop();
    await expect(page.locator(HALO)).toHaveCount(0);

    const hideAll = page.locator(".hide-toggle").first();
    await hideAll.click();
    await expect(hideAll).toHaveText("Show marks");
    await isNamedStop();
  });
});

test.describe("one click in the note list opens the note", () => {
  // Each click moves the camera, and the browser here draws every frame of that movement without a graphics
  // card. A click waits for whole frames, so the time of these tests is the number of pixels: at 1280x720
  // they were the slowest of the suite. No check below depends on the size.
  test.use({ viewport: { width: 1280, height: 480 } });

  // The first section of `screenshots` shows an image with both kinds of note, in the reading "Studio".
  const REGION = "Your library is every exhibit";
  const OTHER_REGION = "Save status, always visible";
  const WHOLE = "Start an exhibit by bringing in media";

  /** Click the entry of `text`, and look at the card only when the canvas has had its say. The annotator
   *  reports a selection from a timer of 1 ms, so a look straight after the click could be too early. */
  async function choose(page: Page, text: string, ringed: boolean): Promise<void> {
    await page.locator(".notes-list button", { hasText: text }).click();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
    await expect(page.locator(".open-note")).toContainText(text);
    await expect(page.locator(HALO)).toHaveCount(ringed ? 1 : 0);
  }

  async function chooseEachKind(page: Page): Promise<void> {
    await choose(page, REGION, true);
    await choose(page, WHOLE, false); // no mark on the canvas, so the canvas had nothing to select
    await choose(page, OTHER_REGION, true);
    await page.locator(".hide-toggle").first().click();
    await choose(page, REGION, true); // now the canvas holds only the chosen note
    await choose(page, WHOLE, false);
  }

  async function openReading(page: Page, open = openPaintedNarrative): Promise<void> {
    await goOffline(page);
    await page.emulateMedia({ reducedMotion: "reduce" }); // the marks do not glow on arrival, which is 1.4 s of redrawing
    await open(page);
    await page.getByRole("button", { name: /^Notes \d/ }).or(page.locator(".reader .notes-head")).first().click(); // in the narrative, the notes are behind their own button
    await page.getByRole("radio", { name: /Studio/ }).click();
    await expect(page.locator(".wall-scrim")).toBeVisible(); // a reading introduces itself the first time
    await page.keyboard.press("Escape");
    await expect(page.locator(".wall-scrim")).toHaveCount(0);
  }

  test("in the narrative", async ({ page }) => {
    await openReading(page);
    await chooseEachKind(page);
  });

  test("in the grid reader", async ({ page }) => {
    await openReading(page, (p) => openPainted(p, "screenshots/o/o2"));
    await chooseEachKind(page);
  });
});
