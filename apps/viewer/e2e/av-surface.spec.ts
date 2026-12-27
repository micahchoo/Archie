import { expect, test, type Page, type Locator } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

/**
 * The AV reading surface (Archie-7b86 / V53) — driven, because nothing cheaper can see this.
 *
 * The precedent this file exists under: the AV note-list row was a DEAD DOOR. It rendered, it looked
 * exactly like the image reader's, and clicking it did nothing, because `#mountAside` was called
 * without `liveAnnotations`. A unit test on the handler could not have caught that, and neither could
 * `svelte-check` — `.claude/rules/two-typescript-compilers.md` records the general form: a prop can be
 * typed and not bound and nothing static complains. So every affordance restored here is asserted by
 * (a) the control being VISIBLE and (b) a REAL driven click producing the effect. Never
 * `dispatchEvent(new MouseEvent("click"))` — that skips hit-testing, which is exactly what
 * `.claude/rules/osd-overlay-wrapper.md` documents as passing against broken code.
 *
 * HERMETIC, and the media is real. `goOffline` aborts every non-localhost request, which for this
 * surface means the recording itself never arrives and `mediaError` flips — the transcript still
 * renders (the aside does not depend on the media), but there is no duration, no `.timeline`, and a
 * seek is a no-op. That would leave this surface's own core loop untested, so `withRecording` fulfils
 * the one media URL with a locally-synthesised silent WAV of the published length. PCM/WAV needs no
 * proprietary codec, so Playwright's bundled Chromium decodes it; nothing leaves localhost.
 *
 * Prior art, checked before writing (repo CLAUDE.md). NOTHING in the corpus drives an AV annotation
 * surface in a browser: `videojs-annotation`'s suite is jsdom unit tests over its own components
 * (`test/unit/`), `hyperaudio-lite`'s suite is jsdom too, and `clover-iiif` neuters canvas
 * in `src/setupTests.ts`. The transferable idea is `offline.ts`'s own — serve the real bytes from the
 * same origin as the app — applied to a media element instead of a tile pyramid.
 */

/**
 * Open the seed's one audio object — the AV note that carries a markdown cite, which is the case V53's
 * "dead cite in an AV note" half turns on.
 *
 * Every wait here is an auto-waiting assertion, never a bare `Locator.count()`. Counting straight after
 * a `goto` reads 0 against an unhydrated island and the test passes without testing anything
 * (`.claude/rules/playwright-count-does-not-wait.md`). And a missing fixture object must FAIL rather
 * than skip: the whole point of this file is that the object is there.
 */
async function openAudioObject(page: Page, opts: { media?: boolean } = {}): Promise<void> {
  await goOffline(page);
  if (opts.media) await withRecording(page);
  // `goto` to a hash the page is ALREADY on does nothing at all — no navigation, no `hashchange`, no
  // re-mount — so calling this helper a second time in one test would silently keep driving whatever
  // surface the first call left open. The explicit `reload()` makes each call a real fresh mount
  // regardless of where the previous one ended up.
  await page.goto("./#/voynich");
  await page.reload();
  const card = page.locator("button.object", { hasText: "Kryptogramm" });
  await expect(card).toHaveCount(1);
  await card.click();
  await expect(page.locator(".cues li")).toHaveCount(4); // AV-1…4 (fixtures/voynich.ts §E)
}

const cueRow = (page: Page, i: number): Locator => page.locator(".cues li button").nth(i);
const card = (page: Page): Locator => page.locator(".note-pop");

type Rect = { x: number; y: number; width: number; height: number };

async function rectOf(loc: Locator): Promise<Rect> {
  const box = await loc.boundingBox();
  expect(box, "element has no box — it is not laid out").not.toBeNull();
  return box!;
}

/** Do two rects share any area at all? Touching edges is fine; overlap is not. */
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe("V53 · the note surface the AV reader had no way to reach", () => {
  test("a real click on a transcript line opens THE NOTE, and the line is genuinely hittable", async ({ page }) => {
    await openAudioObject(page);
    await expect(card(page)).toHaveCount(0); // nothing open on arrival

    // Hit-test FIRST: `elementFromPoint` at the row's centre must land inside the row itself. This is
    // the dead-door signature from `.claude/rules/osd-overlay-wrapper.md` — an overlay covering the
    // control returns a bare wrapper here while every synthetic event still "works".
    // Measured in the browser, so the coordinates are CLIENT space by construction —
    // `boundingBox()` is page space, and handing those to `elementFromPoint` reports "covered" on any
    // scrolled page, which is a false positive for exactly the defect this asserts.
    //
    // Scrolled to CENTRE first, and that is not a workaround — it is what separates this assertion from
    // a scroll-position one. `SidebarObjectNav` is `position: sticky; bottom: 0` BY DESIGN ("content
    // scrolls UNDER it"), so at rest it legitimately covers whatever sits in the last ~88px of the
    // aside. Asserting from an un-scrolled aside would measure the sticky footer, not an overlay
    // swallowing the control — and `Locator.click()` scrolls into view anyway, so it would also be
    // asserting something the click below does not depend on.
    //
    // Measured at 1280x720 on this tree: the aside header ends at 354px, cue row 0 runs 354-460, and the
    // sticky nav runs 488-576 — **0px overlap**, `elementFromPoint` at row 0's centre returns
    // `SPAN.line`.
    const row = cueRow(page, 0);
    const hit = await row.evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { ok: !!top?.closest(".cues li button"), at: `${top?.tagName ?? "none"}.${top?.className ?? ""}` };
    });
    expect(hit.ok, `the transcript line is covered by ${hit.at} — a click cannot reach it`).toBe(true);

    await row.click();
    await expect(card(page)).toBeVisible();
    await expect(card(page).locator(".note-body")).toBeVisible();
    // The card carries the OBJECT's identity, same as the image reader's (V64's contract).
    await expect(card(page).locator(".np-eyebrow")).toContainText("Kryptogramm");
    // The note on the whole recording has no line in the transcript, so its band is the only way to it.
    await page.locator(".whole-track .wt-note").click();
    await expect(card(page).locator(".note-body")).toContainText("about the whole recording");
  });

  test("a click on a line moves the recording to it, and the card it opens clears the temporal map", async ({ page }) => {
    // `.note-pop` anchors to its nearest POSITIONED ancestor. `.player` is positioned and `.timeline`
    // is `main`'s last child, so mounting the card under `.player` would park it exactly on the map —
    // V49's defect (the map shipped fully covered) re-created by the fix for V53. The card is mounted
    // inside `.media-region`, which is positioned and sits above the map in the flex column.
    await openAudioObject(page, { media: true });
    await expect(page.locator(".timeline")).toBeVisible(); // the map needs a real duration to lay out
    // One click does both, as in the image reader: it opens the note and moves to it. Only a recording
    // with a real length can show the second half.
    const at = () => page.locator("audio").evaluate((el: HTMLMediaElement) => el.currentTime);
    expect(await at()).toBe(0);
    await cueRow(page, 2).click(); // AV-3, t=120,160
    await expect(card(page)).toBeVisible();
    await expect.poll(at, { message: "the click never moved the playhead" }).toBeGreaterThan(100);

    const c = await rectOf(card(page));
    const map = await rectOf(page.locator(".tl-track"));
    expect(
      overlaps(c, map),
      `card [${Math.round(c.x)},${Math.round(c.y)} ${Math.round(c.width)}x${Math.round(c.height)}] ` +
        `vs map [${Math.round(map.x)},${Math.round(map.y)} ${Math.round(map.width)}x${Math.round(map.height)}]`,
    ).toBe(false);
  });
});

test.describe("V53 · a note's picture, on a TIME-RANGED note", () => {
  test("the tile renders on the card and a real click opens the lightbox", async ({ page }) => {
    // The sampler's audio object carries an AV cue whose prose embeds an image (added with this slice —
    // before it, EVERY AV note in EVERY fixture was comment-only, so `NoteMedia`/`NoteLightbox` on a
    // temporal note was wired and unprovable).
    //
    // Prior art: clover-iiif Item.tsx:181-191 / Image.tsx:16-19 ship the same clickable image tile for an image
    // body. Original here is only the reach: that tile on a TIME-RANGED note, opening the shared lightbox.
    //
    // The remote image is BLOCKED by `goOffline` and that is fine: the tile is a `<button>` that renders
    // and stays clickable either way (`NoteMedia.svelte:26-42`, with `.tile-failed` inside it), so the
    // affordance is what is under test, not the third party's uptime.
    await goOffline(page);
    await page.goto("./#/sampler");
    await page.reload();
    const audio = page.locator("button.object", { hasText: "listen with a transcript" });
    await expect(audio).toHaveCount(1);
    await audio.click();

    const rows = page.locator(".cues li button");
    await expect(rows).toHaveCount(5);
    await rows.last().click(); // the media-bearing cue, t=240,270 — last by start time
    await expect(card(page)).toBeVisible();

    const tile = card(page).locator("button.tile");
    await expect(tile).toHaveCount(1);
    await tile.click();
    await expect(page.locator("div.lb[role='dialog']")).toBeVisible();
  });
});

test.describe("V53 · an AV note's tags are a real door into the finder", () => {
  test("a tag chip on a time-ranged note opens the finder ALREADY SCOPED to that tag", async ({ page }) => {
    // The last piece of the AV note surface, landed separately and deliberately. `MediaPlayer` gates its
    // tag chips on `onopenfinder` being wired (`:365`, `:480`) rather than rendering chips that do
    // nothing — `NotePopup.svelte:127` makes every tag a `<button>` calling `onopenfinder?.(t)`, so
    // handing it tags with no handler ships precisely the dead door this whole file exists to close.
    // Until `ExhibitView` threaded the prop, the fixture's tagged note rendered NO chips and an
    // assertion here would have been vacuous, so the fixture shipped with a comment saying the wire and
    // its test land together. This is that test.
    //
    // WHY THIS ASSERTS THE FACET AND NOT JUST THE OVERLAY. `onopenfinder={() => openFinder()}` — the
    // tag dropped on the floor — would open the finder perfectly well, and a test that only checked
    // `[role=dialog]` would pass against it. What makes the door WORTH opening is arriving pre-scoped,
    // so the assertion is on the facet chip's `aria-pressed`, which is bound to `activeTags`
    // (`SearchOverlay.svelte:89-90`) and is the only observable that distinguishes the two.
    await goOffline(page);
    await page.goto("./#/sampler");
    await page.reload();
    const audio = page.locator("button.object", { hasText: "listen with a transcript" });
    await expect(audio).toHaveCount(1);
    await audio.click();

    const rows = page.locator(".cues li button");
    await expect(rows).toHaveCount(5);
    // The tagged cue is `t=180,220` — 4th of five by start time (0,30 · 45,80 · 120,160 · 180,220 ·
    // 240,270). Indexed rather than matched on prose so this does not silently retarget if a fixture
    // comment is reworded; the count assertion above is what catches a fixture actually changing shape.
    await rows.nth(3).click();
    await expect(card(page)).toBeVisible();

    const chips = card(page).locator("button.tag-btn");
    await expect(chips).toHaveText(["#cadence", "#transcript"]);

    // Hit-test every chip: the cite trigger once sat on top of the first one (Archie-d37d). The docked
    // chrome bar now keeps them apart; this keeps it so.
    const hits = await chips.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { tag: el.textContent ?? "", ok: top === el || !!top?.closest("button.tag-btn"), at: `${top?.tagName ?? "none"}.${top?.className ?? ""}` };
      }),
    );
    expect(hits.length, "no tag chips — this assertion would be vacuous").toBe(2);
    for (const h of hits) expect(h.ok, `${h.tag} is covered by ${h.at} — a mouse cannot reach it`).toBe(true);

    // The FIRST chip, driven for real. `Locator.click()` hit-tests and is what timed out before;
    // a `dispatchEvent(new MouseEvent("click"))` passed against the broken code and proves nothing
    // (`.claude/rules/osd-overlay-wrapper.md`).
    await chips.first().click();
    const finder = page.locator(".finder[role='dialog']");
    await expect(finder).toBeVisible();

    // The load-bearing assertion: `cadence` is ACTIVE and its neighbour is not, so the facet was SEEDED
    // from the chip rather than every facet defaulting on.
    await expect(finder.locator("button.facet", { hasText: "cadence" })).toHaveAttribute("aria-pressed", "true");
    await expect(finder.locator("button.facet", { hasText: "transcript" })).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("V53 · the Escape ladder this surface did not have", () => {
  test("Escape walks out one rung at a time: sheet → card → the exhibit", async ({ page }) => {
    await openAudioObject(page);
    await cueRow(page, 0).click();
    await card(page).locator("button.expand").click();
    const sheet = page.locator(".sheet[role='dialog']");
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("aria-label", /Kryptogramm/);
    await expect(page.locator(".note-body:visible")).toHaveCount(1); // the card behind it is hidden (V60)

    // 1. the sheet closes, and it is "read less" — the card is still open behind it
    await page.keyboard.press("Escape");
    await expect(page.locator(".sheet[role='dialog']")).toHaveCount(0);
    await expect(card(page)).toBeVisible();

    // 2. the note closes
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);

    // 3. up a level — the player is gone and the object grid is back
    await expect(page.locator(".cues")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("button.object").first()).toBeVisible();
    await expect(page.locator(".cues")).toHaveCount(0);
  });
});

test.describe("V53 · the transcript aside resizes (and deliberately does not collapse)", () => {
  test("dragging the divider narrows the transcript, and it survives a reload", async ({ page }) => {
    await openAudioObject(page);
    // `> aside`, not a descendant match: `ReadingLegend`'s own root is an `<aside class="legend">`
    // (its complementary-landmark rule), so since Archie-4524 mounted the legend inside `main` there
    // are TWO asides under `.player` and a descendant selector is a strict-mode violation. The
    // transcript aside is the direct child, and naming it that way is more precise than the selector
    // this replaced rather than a workaround for it.
    const aside = page.locator(".player > aside");
    const divider = page.locator(".resize-divider[aria-label='Resize transcript']");
    await expect(divider).toBeVisible();
    // It resizes and does not collapse: the object nav lives in this aside, because a recording has no
    // canvas chrome to hold it, and a collapse would take the nav away (V65).
    await expect(divider.locator("button.collapse")).toHaveCount(0);

    const before = (await rectOf(aside)).width;
    const d = await rectOf(divider);
    // A real pointer drag, not a keyboard nudge: the divider takes pointer capture on `pointerdown`,
    // and capture behaviour is precisely what a synthetic event would not exercise.
    await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width / 2 + 90, d.y + d.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => (await rectOf(aside)).width, { message: "the drag did not resize the transcript" })
      .toBeLessThan(before - 40);
    const after = (await rectOf(aside)).width;

    // Persisted (the `archie.*.v1` metadata idiom) — a resize that forgets itself is chrome the reader
    // has to re-do on every object. Re-opened by a FRESH navigation rather than `page.reload()`,
    // deliberately: reload would also be asserting that the address carries the object, which is a
    // different contract (V101's) and would make this test fail for a reason it isn't about.
    await openAudioObject(page);
    expect(Math.abs((await rectOf(aside)).width - after)).toBeLessThan(2);
  });
});

test.describe("V49 · the temporal map clears the item strip (Archie-b135)", () => {
  // WHAT THIS TICKET ASSUMED, AND WHAT WAS ACTUALLY TRUE. `Archie-b135` was filed as "the seed has no
  // local audio/video, so the AV surface has no offline gate", and proposed committing a small media
  // asset into the seed to get one. The first half is false: this whole file is `goOffline` plus
  // `withRecording`'s locally-synthesised PCM WAV, so the AV surface has had a hermetic browser gate
  // since V53 — including `.timeline`, which needs a real decoded duration and gets one here. What was
  // genuinely missing is only this: nobody had written V49's assertion. So this is it, and no binary
  // was added to the repository.
  //
  // WHY NO COMMITTED ASSET, stated rather than assumed, because "a synthesised one may not exercise
  // what a real file would" is a fair objection. It would buy one thing this cannot — proof that the
  // seed's own media URL still resolves — and that is a third-party-uptime check, which `offline.ts`'s
  // header is explicit about refusing. Against it: every published tree carries the bytes, forever.
  // Prior art on that cost, opened rather than recalled: `hyperaudio-lite/__TEST__/test.mp3` is a
  // 289 KB committed audio file whose own suite is `@jest-environment jsdom`
  // (`__TEST__/hyperaudio-lite.test.js:2`) and therefore never decodes it — it only asserts the
  // `data-media-src` STRING (`:183`). A binary paying no rent is the outcome to avoid.
  //
  // WHY THE GEOMETRY AND NOT A SCREENSHOT: `.claude/rules/` records Archie-40fe's reasoning — a
  // restyle that moves the strip 4px is not a regression, a restyle that puts it back over the map is.
  // `occlusion.spec.ts` is the sibling file for the image reader; this is the AV column's version, and
  // it lives here because only this file owns the machinery that gives the map a duration to lay out
  // with.
  test("the transcript's temporal map is on screen on arrival, and not covered by the filmstrip", async ({ page }) => {
    await openAudioObject(page, { media: true });
    await expect(page.locator(".timeline")).toBeVisible(); // needs a real duration — hence `media: true`
    // On screen on arrival: nothing scrolls first, and that is the claim. A map pushed below the fold
    // would clear the strip just as well. Both edges, because `toBeInViewport` accepts any overlap.
    await expect(page.locator(".tl-track")).toBeInViewport();
    const arrived = await rectOf(page.locator(".tl-track"));
    expect(Math.round(arrived.y), "the map's top edge is above the fold").toBeGreaterThanOrEqual(0);
    expect(Math.round(arrived.y + arrived.height), "the map's bottom edge is below the fold").toBeLessThanOrEqual(page.viewportSize()!.height);

    const strip = page.locator(".filmstrip");
    await expect(strip).toBeVisible(); // the voynich grid is 12 objects, so the strip is shown

    // Against the STRIP and against every FRAME in it. The band's own box is what `--strip-h` measures,
    // but a frame that overflows its band would still be the thing sitting on the map.
    const map = await rectOf(page.locator(".tl-track"));
    const band = await rectOf(strip);
    expect(
      overlaps(map, band),
      `map [${Math.round(map.x)},${Math.round(map.y)} ${Math.round(map.width)}x${Math.round(map.height)}] ` +
        `vs strip [${Math.round(band.x)},${Math.round(band.y)} ${Math.round(band.width)}x${Math.round(band.height)}]`,
    ).toBe(false);

    const frames = page.locator(".filmstrip button.frame");
    const n = await frames.count();
    expect(n, "no filmstrip frames — this assertion would be vacuous").toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const f = await rectOf(frames.nth(i));
      expect(overlaps(map, f), `frame ${i} sits on the temporal map`).toBe(false);
    }
  });
});

test.describe("Archie-4524 · the reading legend the AV surface did not have", () => {
  // Needs the `abjad` note of `voynichAvNotes` in fixtures/voynich.ts (guarded by fixtures/fixture-reach.test.ts).
  //
  // WHAT THIS ASSERTS THAT "THE LEGEND RENDERS" WOULD NOT. `ReadingLegend` emits nothing at all for
  // `readings.length === 0`, so `toBeVisible()` on the aside is a real check that SOMETHING arrived —
  // and it is satisfied by a legend listing only the base layer, which is exactly the empty control the
  // ticket was filed to prevent. So the radios are asserted BY NAME, and the layer is asserted to change
  // what the transcript contains. A legend with zero reading entries fails the first; a legend whose
  // radios do not reach `annotationsOf` fails the second.
  const legend = (page: Page): Locator => page.locator(".player aside.legend[aria-label='Readings']");

  test("the abjad layer adds its line to the transcript, in its own colour", async ({ page }) => {
    await openAudioObject(page); // asserts 4 cues — the base state
    // Only the layers with notes on THIS recording, each with its count. The base count is 5 for 4 lines:
    // the fifth is the note on the whole recording. The base layer is the one chosen (ADR-0007).
    await expect(legend(page).locator("[role='radio']")).toHaveText(["General notes5", "Natural-language reading1"]);
    await expect(legend(page).locator("[role='radio'][aria-checked='true']")).toHaveText("General notes5");
    // No Hide all: the notes here ARE the transcript. The image reader has it (occlusion.spec.ts).
    await expect(legend(page).locator("button.hide-toggle")).toHaveCount(0);

    await legend(page).locator("[role='radio']", { hasText: "Natural-language reading" }).click();
    await page.getByRole("button", { name: "Enter reading →", exact: true }).click();

    // THE LOAD-BEARING ASSERTION. The reading-bearing AV note was in the published tree and structurally
    // unreachable before this control existed; this is the first thing that can see it.
    await expect(page.locator(".cues li")).toHaveCount(5);
    // Matched on the abjad note's OPENING clause, not on "root-and-pattern morphology" — the base
    // cue at 45,80 uses that phrase too ("Under the abjad reading this resembles a root-and-pattern
    // morphology (Bax)").
    const added = page.locator(".cues li button", { hasText: "Listen to this stretch for word length" });
    await expect(added).toHaveCount(1);
    // 165,205 sorts fourth of five (0,30 · 45,80 · 120,160 · 165,205 · 250,296) — asserted so a note
    // appearing at the wrong moment in the recording is a failure rather than a silent reorder.
    await expect(added.locator(".t")).toHaveText("2:45");

    // The layer's COLOUR reached the spine, not only the legend. `#4c5d8a` is abjad's own
    // (`voynichReadings`), taken by `readingIdOf` against the registry — the image note list's
    // route (`Reader.svelte:172-176`), not a canvas `styleOf`, which this surface has no canvas for.
    await expect(added).toHaveCSS("border-left-color", "rgb(76, 93, 138)");
    // And a base cue is untouched: it keeps the border the playhead signal spends.
    await expect(page.locator(".cues li button").first()).not.toHaveCSS("border-left-color", "rgb(76, 93, 138)");

    // Reversible — picking the base layer back puts the transcript where it was.
    await legend(page).locator("[role='radio']", { hasText: "General notes" }).click();
    await expect(page.locator(".cues li")).toHaveCount(4);
  });
});

// Archie-7b86 V50 — the audio object was "860x700 of empty cream with a browser-default scrubber".
// The waveform is the fix. What matters is not that a library loaded but that the surface CARRIES it
// and that adding it did not cost the reader the working player underneath.
test.describe("the audio stage draws its recording (V50)", () => {
  test("a sound object renders a waveform canvas, and keeps its native controls", async ({ page }) => {
    // `{ media: true }` is load-bearing, and its absence cost a cycle: these specs run OFFLINE, so
    // without a served recording the <audio> errors, `mediaError` flips, and the stage renders the
    // failure notice instead — `.audio-stage` never exists and the waveform assertion fails for a
    // reason that has nothing to do with the waveform. `withRecording` serves a real WAV.
    await openAudioObject(page, { media: true });

    const audio = page.locator(".audio-stage audio");
    await expect(audio, "the native player must survive — the waveform is an enhancement, not a replacement").toHaveCount(1);
    await expect(audio).toHaveAttribute("controls", "");

    // WaveSurfer paints into a <canvas> inside the container it is given. Waiting for the CANVAS,
    // not for a class or a tick count, is what makes this assert the drawing rather than the attempt.
    await expect(page.locator(".audio-stage .waveform canvas").first()).toBeVisible({ timeout: 15_000 });
    // A picture of the sound. The <audio> element is the control, so assistive tech skips this.
    await expect(page.locator(".audio-stage .waveform")).toHaveAttribute("aria-hidden", "true");
  });
});
