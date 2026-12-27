import { test, expect, type Page } from "@playwright/test";
import { CANVAS, FRAME, HALO, aHaloNote, aWholeObjectNote, boxOf, goOffline, openPainted, openPaintedNarrative, openPaintedNote } from "./offline.js";

// Archie-52a0 (V43/V46/V47) — what the canvas says about the note you opened.
//
// These run on `screenshots`, whose images are local (see offline.ts);
// `canvas-offline.spec.ts` asserts that premise.
//
// The embed's OTHER renderer (the DOM-overlay `read-mount`, not the viewer's Annotorious/WebGL
// `createMount`) is still covered by `recipes/smoke.mjs` against the built bundle. Both are needed:
// they are different code paths that fail differently, which is the V45 finding.

test.describe("the selection ring means something (V43)", () => {
  test("a note is ringed, gives its height back when dismissed, and a REAL mouse click on its mark opens it again", async ({ page, baseURL }) => {
    // The hit test, driven with a real pointer. Keyboard Enter and a synthetic
    // `el.dispatchEvent(new MouseEvent("click"))` BOTH succeed against code where a real mouse click
    // does nothing (.claude/rules/osd-overlay-wrapper.md's table) — so neither is written here.
    //
    // ALREADY INVESTIGATED, DON'T REDO IT: making the GL canvas `pointer-events: none` does NOT break
    // this test, and that is correct rather than a hole. Measured — with the canvas verifiably out of
    // the hit stack (`elementFromPoint` became `DIV.openseadragon-canvas`), a real click still opened
    // the right note, because Annotorious binds to an ANCESTOR and hit-tests in its own geometry
    // model, so that element's `pointer-events` is inert on this renderer. A change with no
    // user-visible effect failing to turn a test red is the test behaving. The click path IS gated:
    // cutting the canvas→app selection seam turns this red, and it is position-sensitive.
    //
    // THE PIXEL IS RE-DERIVED AFTER THE DISMISSAL, and that is the whole of the 2026-07-26 change.
    // This used to measure the halo, press Escape, and click the REMEMBERED pixel, on the premise that
    // dismissal "leaves the image exactly where it is". That premise was true while the note card
    // floated over the canvas. It is false by design since the note docked (ADR-0019's layout row):
    // closing the note removes its row, the canvas grows, and OSD re-centres. This assertion was never
    // about geometry — it is about whether a real pointer reaches the mark — so it now derives the
    // mark's post-dismissal position instead of asserting the old one.
    //
    // The reference is `#archie-object-frame`: a DOM overlay anchored to the IMAGE that survives
    // deselection, so the shift it undergoes is the shift the mark undergoes.
    //
    // ARCHIE-06FB, 2026-07-27 — THE TWO PARAGRAPHS THAT USED TO BE HERE WERE BOTH WRONG, and this
    // test was red-in-suite for months because of the first one. Measured over 6 trials against
    // `main` @ 10c82ab, at 1280x720, printing the subject rather than a verdict:
    //
    //   canvas h  399.2 -> 557.0  at the read instant, in 6 trials of 6 (the DOM resize is DONE)
    //   frame     1150.7 -> 1243.6 and y 263.7 -> 338.7, but only in 3 trials of 6 AT THE READ
    //
    // 1. THE OLD PREMISE "A PURE TRANSLATION, NO RESCALE" IS FALSE. The frame does not merely shift
    //    by y +71 — it RESCALES by 1.0808x (h 1150.7 -> 1243.6) and its x moves 34.8 -> 2.9. A single
    //    offset is therefore not a sound correction: applied to this mark it lands 31.9px off in x,
    //    and survives only because the halo happens to be 747.8px wide. A narrower mark fails it.
    //    So the correction is now a FRACTION of the frame box, not a delta. Both the halo
    //    (`selection-halo.ts`, placed by `overlay-core.ts`) and the frame (`frame-overlay.ts`) are
    //    OSD overlays positioned by the SAME viewport transform every frame,
    //    so the mark's position expressed as a fraction of the frame is invariant under pan, zoom,
    //    resize and re-centre alike — exactly right at every instant, rather than right for one
    //    modelled kind of movement.
    //
    // 2. `.note-dock` REACHING COUNT 0 DOES NOT MEAN THE MARK HAS ARRIVED. That was the actual bug.
    //    The canvas has always finished resizing by then (6/6 above), but OSD re-renders its overlays
    //    on its own update loop and is late 3 times in 6. A stale read is not itself fatal — when the
    //    frame is stale the MARK is stale too, so an uncorrected click still hits, which is why this
    //    passed as often as it did. It is fatal when OSD's re-render lands in the ~1ms window BETWEEN
    //    the frame read and the mouse click: the correction is then computed for the old layout and
    //    dispatched into the new one, ~75px away from a mark 62.9px tall. That window widens under
    //    load, which is why this failed only in the full suite and why two diagnostic round trips
    //    made it green — they let the re-render finish before the read.
    //
    // The wait below is an ARRIVAL, not a settle-timer, per
    // `.claude/rules/wall-clock-quiet-is-a-load-sensitive-gate.md`: it asks whether OSD has produced
    // a frame box that reflects the resize, which a stalled rendering frame cannot fake. Do NOT
    // replace it with "poll until the box stops changing" — that is the quiet-detection this repo has
    // a rule against, on a defect whose whole character is load sensitivity.
    const note = await aHaloNote(baseURL!);
    await goOffline(page);
    await openPaintedNote(page, note.ulid);

    // THE RING. Soft, so a fault in the ring does not hide the result of the click.
    await expect(page.locator(HALO)).toHaveCount(1);
    const ring = (await boxOf(page, HALO))!;
    // Real extent: a ring collapsed to 0x0 is present and invisible. Its strokes are in selection-halo.test.ts.
    expect.soft(Math.min(ring.width, ring.height), `the ring is ${ring.width}x${ring.height}`).toBeGreaterThan(4);
    // Not announced: the note it names is already open and read out as a card.
    await expect.soft(page.locator(HALO)).toHaveAttribute("aria-hidden", "true");
    // OSD wraps every overlay in a div that takes pointer events, which would make the ring a lid over the
    // very mark it circles (.claude/rules/osd-overlay-wrapper.md). It is named after the overlay's own id.
    const wrapper = await page.locator(HALO).evaluate((el) => {
      const w = el.parentElement!;
      return { id: w.id, pointerEvents: getComputedStyle(w).pointerEvents };
    });
    expect.soft(wrapper).toEqual({ id: "overlay-wrapper-archie-selection-halo", pointerEvents: "none" });

    const rowH = (await boxOf(page, ".note-dock"))!.height;
    const canvasOpen = (await boxOf(page, CANVAS))!;
    expect(rowH, "the docked note row has no height").toBeGreaterThan(0);
    await expect(page.locator(FRAME), "no object frame to re-derive the mark's position from").toHaveCount(1);
    // Read next to each other: the camera may still be moving, and the pair must describe one moment.
    const box = (await boxOf(page, HALO))!;
    // Fail loudly rather than skip: this frame is the coordinate reference, and a fixture that stops
    // carrying a whole-object note on this object must not silently degrade the assertion.
    const anchorOpen = (await boxOf(page, FRAME))!;
    // Where the mark sits inside the object, as a fraction. Captured while both boxes are readable
    // in the same layout, so the pair is self-consistent whatever happens next.
    const fx = (box.x + box.width / 2 - anchorOpen.x) / anchorOpen.width;
    const fy = (box.y + box.height / 2 - anchorOpen.y) / anchorOpen.height;

    await page.keyboard.press("Escape"); // rung one: dismiss, which now also reflows the canvas
    await expect(page.locator(HALO)).toHaveCount(0);
    await expect(page.locator(".note-pop")).toHaveCount(0);
    await expect(page.locator(".note-dock")).toHaveCount(0); // the row is gone; the canvas has grown

    // ARRIVAL: OSD has re-rendered the frame against the grown canvas. Measured above, the frame's
    // height always ends up different (1150.7 -> 1243.6) because the canvas always grows by the
    // dock's height (157.8px), so this is a discrete event and not a tolerance. If a future layout
    // change ever makes the dock zero-height this poll will time out with the message below — which
    // is the correct outcome, because the premise this test corrects for would no longer hold.
    await expect
      .poll(async () => (await boxOf(page, FRAME))?.height ?? -1, {
        message: "OSD never re-rendered the object frame after the canvas grew — the mark's position is unknown",
      })
      .not.toBe(anchorOpen.height);

    // A ring that stays when no note is open says nothing.
    await expect.soft(page.locator(HALO)).toHaveCount(0);

    // THE HEIGHT GOES BACK TO THE IMAGE (ADR-0019 layout row; the owner's ruling, 2026-07-26). The reader
    // dismissed the note to see more image. A permanent reservation would cost about 141px at 1280x720, a
    // quarter of the canvas, in the common case where no note is open. How the image then moves inside the
    // larger canvas is NOT asserted: it re-centres, rescales or stays put, by which side binds the fit.
    // To see this fail, add a `flex: 1 1 auto` sibling below `<main>` in NarrativeReader.svelte (this is a
    // narrative exhibit, so Reader.svelte is not on the page).
    const grew = (await boxOf(page, CANVAS))!.height - canvasOpen.height;
    expect.soft(Math.abs(grew - rowH), `the canvas grew ${Math.round(grew)}px for a ${Math.round(rowH)}px note row`).toBeLessThanOrEqual(2);

    const anchorClosed = (await boxOf(page, FRAME))!;
    const cx = anchorClosed.x + fx * anchorClosed.width;
    const cy = anchorClosed.y + fy * anchorClosed.height;

    await page.mouse.click(cx, cy);

    // The note that was clicked, not merely "a note opened" — landing on the exhibit's first note is
    // the wrong answer a broken hit test is most likely to produce.
    await expect(page.locator(".note-pop")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".note-pop")).toContainText(note.text.slice(0, 40));
    await expect(page.locator(HALO)).toHaveCount(1);
  });
});

test.describe("the whole-object frame is a mark too (V46)", () => {
  test("a whole-object note is a named, focusable frame, and it survives Hide all", async ({ page, baseURL }) => {
    // Archie-ed50: Hide-all clears the region marks, and the frame is deliberately exempt because it
    // is the only thing left holding the canvas in the tab order. Hiding it too would make Hide-all a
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
    await expect(hideAll).toHaveAttribute("aria-pressed", "true");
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
    await expect(page.locator(".note-pop")).toContainText(text);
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
    await page.getByRole("radio", { name: /Studio/ }).click();
    await expect(page.locator(".wall-scrim")).toBeVisible(); // a reading introduces itself the first time
    await page.keyboard.press("Escape");
    await expect(page.locator(".wall-scrim")).toHaveCount(0);
  }

  test("in the narrative", async ({ page }) => {
    await openReading(page);
    await page.getByRole("button", { name: /^Notes ·/ }).click();
    await chooseEachKind(page);
  });

  test("in the grid reader", async ({ page }) => {
    await openReading(page, (p) => openPainted(p, "screenshots/o/o2"));
    await chooseEachKind(page);
  });
});
