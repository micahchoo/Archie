import { test, expect, type Page } from "@playwright/test";
import { boxOf, goOffline, goOfflineCounting } from "./offline.js";

// Archie-0d6c + Archie-c5cb — the narrative's scroll coupling, and the spine's collapse.
//
// Offline throughout: the spine, its beats, their prose and every control asserted here render from
// the LOCAL manifest, so none of this needs a tile to arrive (see offline.ts's header for which
// exhibits have local images). `voynich-reading` has 6 sections over 6 objects; `screenshots` has 21 over 21.
//
// The assertions are geometric wherever they can be, because the thing under test is a relationship
// between a scroll position and a highlighted card — and "the highlight moved" is exactly the kind of
// claim that passes for the wrong reason. Every load-bearing one below was watched failing against a
// deliberately broken build before being trusted; which defect breaks which is recorded on each.

const SPINE = "aside.spine";
const BEATS = ".sections li";
const ACTIVE_POS = ".sections button.active .beat-pos";

/** The beat index that actually crosses the column's centre line — the observer's own definition of
 *  "active", read from live geometry rather than restated from the source. */
async function beatOnCentreLine(page: Page): Promise<number> {
  return page.evaluate(
    ({ spine, beats }) => {
      const col = document.querySelector(spine);
      if (!col) return -1;
      const r = col.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      return Array.from(document.querySelectorAll(beats)).findIndex((li) => {
        const b = li.getBoundingClientRect();
        return b.top <= mid && b.bottom >= mid;
      });
    },
    { spine: SPINE, beats: BEATS },
  );
}

/**
 * Wait for the column to stop moving, then hand back its resting scrollTop.
 *
 * Every geometric assertion below needs this and none of them can skip it: Chromium ANIMATES wheel
 * scrolling, and `goToSection` scrolls `behavior: "smooth"`, so `mouse.wheel()` and `click()` both
 * return with the column still in flight. Reading geometry at that instant samples a frame mid-glide —
 * which lands in the GAP between two beat cards as often as on one, and reports -1. The first draft of
 * this file did exactly that and produced three failures against a build that was working correctly.
 */
async function columnSettled(page: Page): Promise<number> {
  const recent: number[] = [];
  await expect
    .poll(
      async () => {
        const now = await page.evaluate((s) => document.querySelector(s)?.scrollTop ?? -1, SPINE);
        recent.push(now);
        if (recent.length > 3) recent.shift();
        // THREE consecutive equal samples, not two. Two flaked once in a full-suite run (the
        // multi-beat sweep read the line on beat 2 of a transition heading for beat 3) — a smooth
        // scroll under load can hold a value across one 120ms window without being finished.
        return recent.length === 3 && recent[0] === recent[1] && recent[1] === recent[2];
      },
      { intervals: Array<number>(12).fill(120), message: "the spine never stopped scrolling" },
    )
    .toBe(true);
  return recent[2] ?? -1;
}

/** Wait until the beat crossing the centre line IS `i`. Prefer this to `columnSettled` + a bare read
 *  whenever the claim is "it arrived": settling is a proxy, arriving is the assertion. */
async function beatReachedLine(page: Page, i: number, why: string): Promise<void> {
  await expect.poll(async () => beatOnCentreLine(page), { message: why }).toBe(i);
}

/** Is the active beat's card inside the column's visible box? The activate→scroll direction's whole claim. */
async function activeBeatInView(page: Page): Promise<boolean> {
  return page.evaluate(
    ({ spine }) => {
      const col = document.querySelector(spine);
      const li = document.querySelector(".sections button.active")?.closest("li");
      if (!col || !li) return false;
      const c = col.getBoundingClientRect();
      const b = li.getBoundingClientRect();
      return b.bottom > c.top && b.top < c.bottom;
    },
    { spine: SPINE },
  );
}

/** The image file behind section `i` of a published narrative: section → canvas → painted image. */
async function imageOfSection(page: Page, slug: string, i: number): Promise<string> {
  const res = await page.request.get(`./published/${slug}/manifest.json`);
  const manifest = (await res.json()) as {
    structures: { items: { id: string }[] }[];
    items: { id: string; items: { items: { body: { id: string } }[] }[] }[];
  };
  const canvasId = manifest.structures[i]?.items[0]?.id;
  const painted = manifest.items.find((c) => c.id === canvasId)?.items[0]?.items[0]?.body.id;
  if (!painted) throw new Error(`section ${i} of ${slug} has no painted image`);
  return painted.slice(painted.lastIndexOf("/assets/"));
}

/** Land on a narrative and wait for its beats — `toHaveCount`, never a bare `count()` after a goto
 *  (`[[playwright-count-does-not-wait]]`: an unhydrated island reads 0 and a branch on it goes green). */
async function openNarrative(page: Page, slug: string, beats: number, sub = ""): Promise<void> {
  await goOffline(page);
  await page.goto(`./#/${slug}${sub}`);
  await expect(page.locator(BEATS)).toHaveCount(beats);
}

test.describe("scroll → camera: the spine drives the read (V81)", () => {
  test("the camera follows the spine — the section that scrolled under the line is the one on canvas", async ({ page }) => {
    // The coupling's POINT, not just its mechanism: the active section drives `focus`/`objectId`, so
    // on a many-object narrative the canvas has to change object as the spine scrolls. `screenshots`
    // is one object per section and serves its own images, so the image the canvas fetches says which
    // object it opened. The spine's own readouts cannot: both print the active INDEX, and stay right
    // when the canvas never moves.
    //
    // Injected defect that reddens it: pin `activeObject` in NarrativeReader to the first section's object.
    const traffic = await goOfflineCounting(page);
    await openNarrative(page, "screenshots", 21);
    const fetched = (file: string) => [...traffic.images].some((url) => url.endsWith(file));
    const first = await imageOfSection(page, "screenshots", 0);
    await expect.poll(() => fetched(first), { message: "the canvas never opened the first section's image" }).toBe(true);
    const beforeScroll = [...traffic.images];
    const eyebrowBefore = await page.locator("aside.spine .eyebrow").first().innerText();

    const box = await page.locator(SPINE).boundingBox();
    if (!box) throw new Error("the spine has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 1600);
    await columnSettled(page);

    const onLine = await beatOnCentreLine(page);
    expect(onLine).toBeGreaterThan(0);
    await expect(page.locator(ACTIVE_POS)).toHaveText(`Section ${onLine + 1} of 21`);
    const image = await imageOfSection(page, "screenshots", onLine);
    expect(beforeScroll.some((url) => url.endsWith(image)), "the image was already loaded, so it proves nothing").toBe(false);
    await expect.poll(() => fetched(image), { message: "the canvas did not open the image of the section on the line" }).toBe(true);
    // The spine's own position readout in the eyebrow moved with it — one address, both channels.
    await expect(page.locator("aside.spine .eyebrow").first()).not.toHaveText(eyebrowBefore);
  });
});

test.describe("activate → camera AND prose: the same coupling backwards (V82)", () => {
  test("stepping the canvas nav brings the prose with it", async ({ page }) => {
    await openNarrative(page, "voynich-reading", 6);
    // Each beat states its OWN position, not the active one's (V85), and the active beat is marked for
    // assistive tech as well as by colour.
    await expect(page.locator(".sections .beat-pos")).toHaveText([
      "Section 1 of 6", "Section 2 of 6", "Section 3 of 6",
      "Section 4 of 6", "Section 5 of 6", "Section 6 of 6",
    ]);
    const current = page.locator('.sections button[aria-current="true"]');
    await expect(current).toHaveCount(1);
    await expect(current.locator(".beat-pos")).toHaveText("Section 1 of 6");

    const next = page.locator("nav.canvas-nav .cn-step").last();
    for (let k = 0; k < 4; k++) await next.click();

    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 5 of 6");
    await columnSettled(page);
    // Injected defect that reddens it: change `goToSection`'s tail to never call `scrollToBeat`. The
    // highlight still moves to Section 5 (activation always worked) and the card is off-screen —
    // which is V82 exactly: the camera arrived and the prose stayed behind.
    expect(await activeBeatInView(page), "the activated beat is not in the column's visible box").toBe(true);
  });

  test("Next and Prev visit every section, also where the column is too short to centre one", async ({ page }) => {
    // In a window this tall, sections 5 and 6 both clamp to the foot of the column, so arriving at 5 is
    // also arriving at the end. At the default 720px section 5 can still be centred and nothing is tested.
    // Injected defect that reddens it: drop `holds()` from the scroll handler (Next lands on 6).
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNarrative(page, "voynich-reading", 6);
    const [prev, next] = [page.locator("nav.canvas-nav .cn-step").first(), page.locator("nav.canvas-nav .cn-step").last()];
    const lands = async (n: number) => {
      await columnSettled(page); // the skip happened when the scroll arrived, after the press looked right
      await expect(page.locator(ACTIVE_POS)).toHaveText(`Section ${n} of 6`, { timeout: 1000 });
    };
    for (let n = 2; n <= 5; n++) { await next.click(); await lands(n); }
    const toFoot = await page.locator(SPINE).evaluate((c) => c.scrollHeight - c.clientHeight - c.scrollTop);
    expect(toFoot, "section 5 can be centred here, so this test is vacuous").toBeLessThanOrEqual(1);
    await next.click();
    await lands(6);
    for (let n = 5; n >= 1; n--) { await prev.click(); await lands(n); }

    // The hold is released by the reader's own scroll: the foot still means the last section.
    for (let n = 2; n <= 5; n++) { await next.click(); await lands(n); }
    await page.locator(SPINE).hover();
    await page.mouse.wheel(0, -5000);
    await lands(1);
    await page.mouse.wheel(0, 5000);
    await lands(6);
  });
});

test.describe("the two directions do not fight (the reentrancy guard)", () => {
  test("a section cite settles on the CITED beat and stays there", async ({ page }) => {
    // The cite's LANDING — the half of the hazard that is about where the reader ends up. The spine
    // mounts scrolled to the top with `activeIndex` already at the cited beat, and for a beat the
    // column cannot centre (the last, where the scroll clamps) the line settles over the NEIGHBOUR.
    //
    // Gates the FOOT branch of `beatAtColumnEnd` (this cites the LAST section): disable the whole
    // function and this reddens; disabling only the `scrollTop <= 1` head branch does not. It does NOT
    // gate the reentrancy guard: the arrival scroll is instant, so the observer's first delivery
    // already sees the settled column. Dedicated gate for both ends: the two-ends test below.
    await openNarrative(page, "voynich-reading", 6, "/s/5");
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 6 of 6");

    await expect(page.locator("nav.canvas-nav .cn-step").last()).toBeDisabled(); // the nav agrees it is the end

    // "Stays there" is the second half and it needs real time to pass: a bounce arrives on the next
    // observer delivery, one frame later, after the first assertion would have gone green.
    await page.waitForTimeout(300);
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 6 of 6");
  });

  test("a multi-beat activation does not bounce the reader through the beats in between", async ({ page }) => {
    // THIS is the assertion that actually holds the reentrancy guard up, and finding that out cost an
    // injection that came back GREEN.
    //
    // The first draft gated the guard on "a section cite settles on the cited beat". Deleting
    // `if (scrollIntent.active()) return;` did not redden it: the arrival scroll is instant, so the observer's
    // first delivery already sees the settled column, and for the cited beat used (the last) the
    // column-end rule answers correctly with or without the guard. The RESTING PLACE is not where the
    // two directions fight — the JOURNEY is. Without the guard a programmatic sweep reports every beat
    // whose box the centre line crosses on the way, and each report is a full section change: the
    // highlight jumps, the note closes, and on a multi-object narrative the canvas swaps to that
    // section's object and back. That is "bounced to a neighbouring beat", exactly as the ticket words
    // it, and it is invisible to any assertion taken after the dust settles.
    //
    // `screenshots` rests with three beats on screen, so clicking the third is a genuine multi-beat
    // sweep whose line must cross beat 2's box (the beats are stacked contiguously, so a line moving
    // from beat 1's box to beat 3's box cannot skip it — which is what makes this non-vacuous, and the
    // before/after centre-line readings below assert the premise rather than assuming it).
    await openNarrative(page, "screenshots", 21);
    await beatReachedLine(page, 0, "the spine did not rest on its first beat");

    await page.evaluate(() => {
      const w = window as unknown as { __visited: string[] };
      w.__visited = [];
      const read = () =>
        document.querySelector('.sections button[aria-current="true"] .beat-pos')?.textContent ?? "";
      const rec = () => {
        const t = read();
        if (t && w.__visited[w.__visited.length - 1] !== t) w.__visited.push(t);
      };
      rec();
      const ol = document.querySelector(".sections");
      if (ol) new MutationObserver(rec).observe(ol, { subtree: true, attributes: true, attributeFilter: ["aria-current"] });
    });

    // Worth knowing about the two lines below: Playwright's `click()` runs its own
    // `scrollRectIntoViewIfNeeded` first, and beat 3 hangs below the fold here, so the column moves
    // whether or not OUR code scrolls it. This test is therefore a gate on the JOURNEY's side effects
    // (the `visited` list) and not evidence that `scrollToBeat` fired — measured: neutering
    // `scrollToBeat` leaves this green, and is caught by the V82 tests instead.
    await page.locator(".sections li").nth(2).locator("button").click();
    await beatReachedLine(page, 2, "the clicked beat never reached the centre line");
    await columnSettled(page); // and nothing arrives late

    const visited = await page.evaluate(() => (window as unknown as { __visited: string[] }).__visited);
    expect(visited, "the reader was bounced through a beat they did not ask for").toEqual([
      "Section 1 of 21",
      "Section 3 of 21",
    ]);
  });

  test("the suppression lasts exactly as long as the scroll it covers, not a wall-clock window", async ({ page }) => {
    // THE WEDGE, from review. The first design ended an intent when the column went QUIET — a 150ms
    // settle re-armed by every `scroll` event. Because the reader's own scrolling emits `scroll`, it
    // re-armed the suppression it was trying to escape: measured, a zero-distance activation followed
    // by continuous scrolling froze the highlight for 1546ms across 2760px and 15 sections, released
    // only by the outer ceiling. A SCROLLBAR DRAG is the realistic path — it emits `scroll` and none of
    // the wheel/touch/key events that cancel an intent — which is why this drives the column by script
    // rather than with the mouse. Adding `pointerdown` to the cancel list treats the symptom; ending
    // the intent on ARRIVAL removes the failure mode.
    //
    // Injected defect that reddens it: restore the quiet-timer design (replace the `arrived()`
    // check in scroll-intent.ts `onScroll()` with a re-armed 150ms timer). `ARRIVE_PX` at 0 does NOT redden it —
    // measured, and correctly so: that edge is pinned in src/scroll-intent.test.ts.
    //
    // The activation below is a REAL-distance one, deliberately, and finding out why cost an injection
    // that came back green. Review's own repro was a ZERO-distance click, and `scrollToBeat` now
    // returns early without arming anything when the column is already at the target — so the
    // zero-distance case alone could not redden the restored quiet timer. It is the weaker probe.
    // Driving a genuine journey and then scrolling away from it is the general form, and it exposed a
    // second hole in the first arrival draft: a scripted scroll steps ~58px per frame, so it can
    // straddle an exact-target window and never "arrive" — which is why `arrived()` asks whether
    // the column has reached OR PASSED the target rather than testing equality.
    // ACTIVATION AND SCROLL IN ONE `evaluate`, with no CDP round-trip between them. Driving the click
    // from the test side made the RED direction a race: the injected quiet timer releases 150ms after
    // the column falls silent, and the hop back to the test process to issue the next command is
    // sometimes longer than that. Measured — the injection reddened run-to-run individually and came
    // back GREEN inside the full battery, which is a flaky gate, not a passing one. In-page there is no
    // gap to lose. (A synthetic `.click()` is the right tool here and not the trap
    // `[[osd-overlay-wrapper]]` warns about: nothing in this test is a hit-test, and the real-mouse
    // path over these same buttons is in the multi-beat test above.)
    await openNarrative(page, "screenshots", 21);
    await beatReachedLine(page, 0, "the spine did not rest on its first beat");

    // WHAT IS MEASURED: the worst STALENESS during the sweep — how many beats behind the column the
    // highlight ever falls. Not where it ends up, and getting that wrong cost two false results.
    //
    // The first version counted distinct sections over a 60-frame (~1s) sweep. That races
    // `INTENT_MAX_MS`: under load the wedge simply expires mid-loop and the count recovers. The second
    // asserted the FINAL section after 12 frames, and instrumenting the injected build showed why that
    // is no better — the wedge is real (frames 0-4 pinned at "Section 3 of 21" while the column crossed
    // 36% of its range) but a single natural 160ms frame stall let the 150ms quiet timer fire, and by
    // the last frame the highlight had caught up to "Section 21 of 21". A defect that visibly freezes
    // the reader for a third of a page, measured directly, was reported as green by both.
    //
    // Staleness has no such escape: the freeze happened, so the peak is recorded whether or not the
    // highlight recovers afterwards. It is also the property a reader actually experiences.
    const lag = await page.evaluate(async () => {
      const col = document.querySelector("aside.spine");
      const lis = Array.from(document.querySelectorAll<HTMLElement>(".sections li"));
      const zero = lis.at(0)?.querySelector("button");
      const away = lis.at(2)?.querySelector("button");
      if (!(col instanceof HTMLElement) || !(zero instanceof HTMLElement) || !(away instanceof HTMLElement)) throw new Error("spine column or beat buttons missing");

      // The component's own rule, restated from live geometry: an end of the column outranks the line.
      const shouldBe = (): number => {
        if (col.scrollTop <= 1) return 0;
        if (col.scrollTop + col.clientHeight >= col.scrollHeight - 1) return lis.length - 1;
        const r = col.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        return lis.findIndex((li) => {
          const b = li.getBoundingClientRect();
          return b.top <= mid && b.bottom >= mid;
        });
      };
      const showing = (): number => {
        const t = document.querySelector('.sections button[aria-current="true"] .beat-pos')?.textContent ?? "";
        const m = /Section (\d+) of/.exec(t);
        return m?.[1] ? Number(m[1]) - 1 : -1;
      };

      zero.click(); // zero-distance — review's exact repro; must arm nothing at all
      away.click(); // a real journey, and then the reader immediately goes elsewhere

      // FAR JUMPS, and the first one immediately. A gradual 12-frame ramp measured the wedge as small
      // and let it pass: the frames that were frozen were the EARLY ones, where the column had moved
      // 0-18% and the honest answer was only a beat or two from the stale one, so the peak lag never
      // cleared the bar. The wedge's size is proportional to how far the column travels while the
      // highlight is pinned, so the probe has to travel far, at once, right after the activation —
      // before any frame stall can let a quiet timer off the hook. Two rAFs per sample is ample for a
      // healthy build (the observer delivers at the end of a frame) and far inside a 150ms window.
      const max = col.scrollHeight - col.clientHeight;
      let worst = 0;
      let valid = 0;
      for (const top of [max, 0, max, 0]) {
        col.scrollTop = top;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        const want = shouldBe();
        const got = showing();
        if (want >= 0 && got >= 0) {
          valid++;
          worst = Math.max(worst, Math.abs(want - got));
        }
      }
      return { worst, valid };
    });
    expect(lag.valid, "a sample had no highlight to read — its lag went unmeasured").toBe(4);

    // Measured on this build: the healthy design passes at or under the bar on every run; the restored
    // quiet timer reports a lag of **18** beats of 21. Three consecutive injections, each against a
    // verified-fresh build, and a full battery run — red every time. The bar sits well clear of both.
    expect(lag.worst, "the highlight fell behind the column — an intent outlived the scroll it covered")
      .toBeLessThanOrEqual(2);
  });

  test("an intent that never arrives releases on its own", async ({ page }) => {
    // `INTENT_MAX_MS` as a real backstop. The previous delta claimed nothing in normal operation reached
    // it and that it therefore could not be pinned; review disproved that in both directions. The half
    // that mattered: the deadline was only ever read inside the observer callback, so when the column
    // came to rest short of its target — no crossings, no scroll events — NOTHING consulted it, and the
    // highlight stayed frozen for 3500ms with no recovery. A deadline only a callback can notice cannot
    // bound a wedge whose definition is that the callback stopped arriving.
    //
    // It is now a timer armed with the intent that ends it and re-observes. This drives the
    // non-arriving case directly: activate far away, then park the column somewhere short of the target
    // without any input event, and wait past the ceiling.
    //
    // Injected defect that reddens it: delete the `timer = schedule(...)` line in scroll-intent.ts `arm()`.
    await openNarrative(page, "screenshots", 21);
    await beatReachedLine(page, 0, "the spine did not rest on its first beat");

    await page.evaluate(async () => {
      const col = document.querySelector("aside.spine");
      const lis = Array.from(document.querySelectorAll<HTMLElement>(".sections li"));
      const far = lis.at(18)?.querySelector("button");
      if (!(col instanceof HTMLElement) || !(far instanceof HTMLElement)) throw new Error("spine column or beat buttons missing");
      far.click();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      // Park short of the target by assignment — no wheel/touch/key/pointer, so nothing cancels the
      // intent the way a reader would. This is the reflow-moved-the-target shape.
      col.scrollTop = 300;
      await new Promise((r) => setTimeout(r, 1650)); // past INTENT_MAX_MS (1500)
      // The release re-observes the beats, and the observer answers with the next frame.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    // One-shot reads: a retrying `toHaveText` would wait out a late recovery and stop pinning the ceiling.
    const showing = await page.locator(ACTIVE_POS).textContent();
    const truth = await beatOnCentreLine(page);

    expect(truth, "no beat crosses the line where the column was parked — the probe proves nothing")
      .toBeGreaterThanOrEqual(0);
    expect(showing, "the highlight never recovered — the intent outlived its own deadline")
      .toBe(`Section ${truth + 1} of 21`);
  });

  test("the column's two ends resolve to the first and last beat", async ({ page }) => {
    // The MEASURED hole in a pure centre-line rule (see `beatAtColumnEnd`). Two different failures,
    // one at each end, and the vacuity guards below assert the hole is really there rather than
    // trusting the description:
    //   foot — the line lands on beat 4 of 6 while the reader is plainly at the last beat. The precise
    //          arithmetic, because "the reservation is taller than half the column" would be wrong: at
    //          maximum scroll the last beat's own height above the floor (230px) plus the V87 finder-pill
    //          reservation below it (98px) is 328px, which is less than the 360px half-column the line
    //          sits at — so the line falls short of the last beat's top by 32px.
    //   head — at scrollTop 0, NO beat crosses the line at all: the spine's header does exceed half the
    //          column (the first beat's box starts at 400px against a line at 360px), so the observer is
    //          simply silent there.
    // Injected defect that reddens it: `return null` from `beatAtColumnEnd` — the last beat becomes
    // unreachable by scrolling, and the head keeps whatever beat last crossed.
    await openNarrative(page, "voynich-reading", 6);
    const box = await page.locator(SPINE).boundingBox();
    if (!box) throw new Error("the spine has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    await page.mouse.wheel(0, 5000); // hard against the bottom
    await columnSettled(page);
    expect(await beatOnCentreLine(page), "the LAST beat crosses the line at the foot — this test is vacuous")
      .not.toBe(5);
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 6 of 6");

    await page.mouse.wheel(0, -5000); // hard against the top
    await columnSettled(page);
    expect(await beatOnCentreLine(page), "a beat DOES cross the line at the head — this test is vacuous").toBe(-1);
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 1 of 6");
  });
});

test.describe("reduced motion, and the reader's scroll is never swallowed", () => {
  test("a reader scrolling BACK out of a live programmatic scroll wins immediately", async ({ page }) => {
    // What `onColumnInput` is for, and it took the arrival rewrite to state it correctly. Ending an
    // intent on arrival handles a reader who scrolls PAST the target — passing it counts as arriving.
    // It does nothing for a reader who scrolls BACKWARDS, away from the target: the column then never
    // reaches it, so without an input cancel the observer stays muted until the 1500ms backstop and the
    // reader's own scrolling is ignored. That is the residual swallow, and this is its gate.
    //
    // Two things this test learned the hard way:
    //  1. It must run with SMOOTH scrolling, so an intent is still in flight when the gesture lands.
    //     An earlier version used reduced motion; the activation then completed instantly, the intent
    //     was already gone, and the test pinned nothing — injecting the removal of the input listeners
    //     left it GREEN.
    //  2. It must drive in-page. `page.mouse.wheel` is swallowed outright by Chromium's own smooth-scroll
    //     animation (measured: the column continued to its programmatic target as if the wheel never
    //     happened), so a real wheel cannot express "the reader scrolled during the animation" at all.
    //     Dispatching the `wheel` and moving `scrollTop` together is what a scrollbar drag or a wheel
    //     actually does to the element, and it is the only way to put both halves inside the window.
    //
    // Injected defect that reddens it: remove the `INPUTS` listener registration — the highlight stays
    // on Section 2 while the column sits at the very top.
    await openNarrative(page, "voynich-reading", 6);
    await beatReachedLine(page, 0, "the spine did not rest on its first beat");

    const active = await page.evaluate(async () => {
      const col = document.querySelector("aside.spine") as HTMLElement | null;
      const next = document.querySelectorAll("nav.canvas-nav .cn-step")[1] as HTMLElement | undefined;
      if (!col || !next) return "no column";
      next.click(); // smooth-scrolls down to beat 1; the intent is live from here
      col.dispatchEvent(new WheelEvent("wheel", { deltaY: -1500, bubbles: true }));
      col.scrollTop = 0; // ...and the reader ends up back at the top, short of the target
      for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(() => r(null)));
      return document.querySelector('.sections button[aria-current="true"] .beat-pos')?.textContent ?? "none";
    });
    expect(active, "the reader's own scroll was swallowed by a live intent").toBe("Section 1 of 6");
  });

  test("reduced motion is honoured, and an activation still lands", async ({ page }) => {
    // `emulateMedia`, NOT `test.use({ reducedMotion: "reduce" })`. Measured 2026-07-26 on Playwright
    // 1.60 against this config: the describe-scoped `test.use` did not take — `matchMedia(...).matches`
    // read FALSE inside the test and the component took the smooth branch, so a test that believed it
    // was exercising the reduced-motion path was not. An option that silently fails to apply is the
    // same false-measurement class the rules file catalogues, so the emulation is asserted, not assumed.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openNarrative(page, "voynich-reading", 6);
    expect(
      await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
      "reduced-motion emulation did not apply",
    ).toBe(true);

    await page.locator("nav.canvas-nav .cn-step").last().click();
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 2 of 6");
    await beatReachedLine(page, 1, "the beat never reached the centre line under reduced motion");
  });
});

test.describe("hiding the spine is per-exhibit and plainly reversible (Archie-c5cb, V83)", () => {
  test("the choice holds for the exhibit it was made on, and for no other", async ({ page }) => {
    // Per-exhibit means BOTH halves: not carried to a narrative the reader never touched, and not
    // silently discarded on the one they did. Otherwise "per-exhibit" is just "forgotten".
    await openNarrative(page, "voynich-reading", 6);
    await page.locator('button[aria-label="Hide narrative"]').click();
    await expect(page.locator(SPINE)).toHaveClass(/collapsed/);

    await page.goto("./#/screenshots");
    await expect(page.locator(BEATS)).toHaveCount(21);
    // Injected defect that reddens it: the unscoped key, `loadSessionCollapsed(ASIDE_COLLAPSED_KEY)`.
    await expect(page.locator(SPINE)).not.toHaveClass(/collapsed/);
    await expect(page.locator(BEATS).first()).toBeVisible();
    await page.goto("./#/voynich-reading");
    await expect(page.locator(BEATS)).toHaveCount(6);
    await expect(page.locator(SPINE)).toHaveClass(/collapsed/);
  });

  test("the collapsed state carries a visible, NAMED way back", async ({ page }) => {
    await openNarrative(page, "voynich-reading", 6);
    // V80: the canvas chrome stays out of the prose column, and inside the window once the spine is gone
    // and its way back has joined the same row.
    const open = (await boxOf(page, ".canvas-chrome-right"))!;
    expect(open.x + open.width).toBeLessThanOrEqual((await boxOf(page, SPINE))!.x);
    await page.locator('button[aria-label="Hide narrative"]').click();
    await expect(page.locator(SPINE)).toHaveClass(/collapsed/);

    // Visible and named: the divider's 20px chevron is reachable but its only words are in an
    // aria-label. Injected defect that reddens it: delete the `.show-spine` button.
    const back = page.locator("button.show-spine");
    await expect(back).toBeVisible();
    expect((await back.innerText()).toLowerCase()).toContain("sections");
    const collapsed = (await boxOf(page, ".canvas-chrome-right"))!;
    expect(collapsed.x).toBeGreaterThan(0);
    expect(collapsed.x + collapsed.width).toBeLessThanOrEqual(page.viewportSize()!.width);

    await back.click();
    await expect(page.locator(SPINE)).not.toHaveClass(/collapsed/);
    await expect(page.locator(BEATS).first()).toBeVisible();
    // And the coupling comes back with it — the restored spine is the input device again, not decor.
    await expect(page.locator(ACTIVE_POS)).toHaveText("Section 1 of 6");
  });
});
