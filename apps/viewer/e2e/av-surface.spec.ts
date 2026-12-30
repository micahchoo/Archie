import { expect, test, type Page, type Locator } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withPublishedLength, withRecording } from "./media-fixtures.js";
import { fileURLToPath } from "node:url";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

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
  const card = page.locator(".object", { hasText: "Kryptogramm" });
  await expect(card).toHaveCount(1);
  await card.click();
  await expect(page.locator(".notes-list li")).toHaveCount(5); // AV-1…4 (fixtures/voynich.ts §E)
}

const cueRow = (page: Page, i: number): Locator => page.locator(".notes-list").last().locator(".note-row").nth(i);
const card = (page: Page): Locator => page.locator(".open-note");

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
      return { ok: !!top?.closest(".note-row"), at: `${top?.tagName ?? "none"}.${top?.className ?? ""}` };
    });
    expect(hit.ok, `the transcript line is covered by ${hit.at} — a click cannot reach it`).toBe(true);

    await row.click();
    await expect(card(page)).toBeVisible();
    await expect(card(page).locator(".note-body")).toBeVisible();
    // The card carries the OBJECT's identity, same as the image reader's (V64's contract).
    await expect(card(page)).toHaveAttribute("aria-label", /Kryptogramm/);
    // The note on the whole recording has no line in the transcript, so its band is the only way to it.
    await page.getByRole("list", { name: "About the whole recording" }).getByRole("button").click();
    await expect(card(page).locator(".note-body")).toContainText("about the whole recording");
  });

  test("a click on a line moves the recording to it, and the card it opens clears the temporal map", async ({ page }) => {
    // `.open-note` anchors to its nearest POSITIONED ancestor. `.player` is positioned and `.timeline`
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
    const audio = page.locator(".object", { hasText: "a page turned into sound" });
    await expect(audio).toHaveCount(1);
    await audio.click();

    const rows = page.locator(".note-row");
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
    const audio = page.locator(".object", { hasText: "a page turned into sound" });
    await expect(audio).toHaveCount(1);
    await audio.click();

    const rows = page.locator(".note-row");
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
  test("Escape walks out one rung at a time: note → the exhibit", async ({ page }) => {
    await openAudioObject(page);
    await cueRow(page, 0).click();
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator(".player")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".object").first()).toBeVisible();
    await expect(page.locator(".player")).toHaveCount(0);
  });
});

test.describe("V53 · the panel of a recording resizes, as that of an image does", () => {
  test("dragging the divider narrows the panel, and it survives a reload", async ({ page }) => {
    await openAudioObject(page);
    const aside = page.locator(".player .panel");
    const divider = page.getByRole("separator", { name: "Resize notes" });
    await expect(divider).toBeVisible();

    const before = (await rectOf(aside)).width;
    const d = await rectOf(divider);
    // A real pointer drag, not a keyboard nudge: the divider takes pointer capture on `pointerdown`,
    // and capture behaviour is precisely what a synthetic event would not exercise.
    // Beside the button in its middle, which hides the panel.
    const y = d.y + d.height / 4;
    await page.mouse.move(d.x + d.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width / 2 + 90, y, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => (await rectOf(aside)).width, { message: "the drag did not resize the panel" })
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

test.describe("V49 · the temporal map is on the screen, clear of what stands beside it (Archie-b135)", () => {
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
  test("the transcript's temporal map is on screen on arrival, and nothing covers it", async ({ page }) => {
    await openAudioObject(page, { media: true });
    await expect(page.locator(".timeline")).toBeVisible(); // needs a real duration — hence `media: true`
    // On screen on arrival: nothing scrolls first, and that is the claim. A map pushed below the fold
    // would clear the strip just as well. Both edges, because `toBeInViewport` accepts any overlap.
    await expect(page.locator(".tl-track")).toBeInViewport();
    const arrived = await rectOf(page.locator(".tl-track"));
    expect(Math.round(arrived.y), "the map's top edge is above the fold").toBeGreaterThanOrEqual(0);
    expect(Math.round(arrived.y + arrived.height), "the map's bottom edge is below the fold").toBeLessThanOrEqual(page.viewportSize()!.height);

    const map = await rectOf(page.locator(".tl-track"));
    for (const beside of [".item-column", ".panel"]) {
      await expect(page.locator(beside)).toBeVisible();
      expect(overlaps(map, await rectOf(page.locator(beside))), `${beside} sits on the temporal map`).toBe(false);
    }
  });
});

test("a recording's name, its player and the map of its notes are one group at the top", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAudioObject(page, { media: true });
  await expect(page.locator(".timeline")).toBeVisible();
  const [stage, name, player, map] = [await rectOf(page.locator(".player > main")), await rectOf(page.locator(".player > main h1")), await rectOf(page.locator("audio")), await rectOf(page.locator(".timeline"))];
  expect(name.y - stage.y).toBeLessThan(40);
  expect(player.y).toBeGreaterThan(name.y + name.height);
  expect(map.y - (player.y + player.height)).toBeLessThan(40);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1); // the panel does not say it again
});

test.describe("Archie-4524 · the readings of a recording", () => {
  test("the abjad reading adds its line to the notes, with its own mark", async ({ page }) => {
    await openAudioObject(page);
    const legend = page.getByRole("radiogroup", { name: "Readings of this source" });
    await expect(legend.getByRole("radio")).toHaveText(["General notes5", "Natural-language reading1"]);
    await expect(legend.getByRole("radio", { checked: true })).toHaveText("General notes5");
    await expect(page.locator("button.hide-toggle")).toHaveCount(0); // a recording has no marks to hide

    await legend.getByRole("radio", { name: /^Natural-language reading/ }).click();
    await expect(page.locator(".notes-list li")).toHaveCount(6);
    expect(await page.locator(".note-row .note-mark text").allTextContents()).toEqual(["1", "2", "3", "4", "5", "6"]);
    const added = page.locator(".note-row", { hasText: "Listen to this stretch for word length" });
    await expect(added).toHaveCount(1);
    await expect(added.locator(".time")).toHaveText("2:45");
    // The colour of the reading, and a shape that no general note has.
    const markOf = (row: Locator) => row.locator(".note-mark path").evaluate((el) => [el.getAttribute("stroke"), el.getAttribute("d")]);
    const [own, general] = [await markOf(added), await markOf(page.locator(".note-row").nth(1))];
    expect(own[0]).toBe("#4c5d8a");
    expect(own[0]).not.toBe(general[0]);
    expect(own[1]).not.toBe(general[1]);

    await legend.getByRole("radio", { name: /^General notes/ }).click();
    await expect(page.locator(".notes-list li")).toHaveCount(5);
  });
});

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
    // The wave is drawn in ink that shows on the light ground: 3 to 1 at least (WCAG 1.4.11). It was near white.
    const contrast = () => page.locator(".audio-stage .waveform").evaluate((stage) => {
      const roots = [stage, ...stage.querySelectorAll("*")].flatMap((el) => (el.shadowRoot ? [el.shadowRoot] : []));
      const light = ([r, g, b]: number[]) => { const [x, y, z] = [r!, g!, b!].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!; };
      let ground: Element | null = stage;
      while (ground && /rgba\(.*, 0\)|transparent/.test(getComputedStyle(ground).backgroundColor)) ground = ground.parentElement;
      const paper = light(getComputedStyle(ground!).backgroundColor.match(/\d+/g)!.map(Number));
      for (const root of roots) for (const canvas of root.querySelectorAll("canvas")) {
        if (!canvas.width || !canvas.height) continue;
        const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 100) { const ink = light([data[i]!, data[i + 1]!, data[i + 2]!]); return (Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05); }
      }
      return 0;
    });
    await expect.poll(contrast).toBeGreaterThan(3);
  });

  // The drawing needs the whole file, decoded: 2.6 GB of memory for one hour. The published length can be absent or
  // wrong, so the length that counts is the one the player finds.
  for (const [name, real, published, drawn] of [
    ["over ten minutes", 700, 700, false],
    ["over ten minutes, of which the exhibit gives no length", 700, undefined, false],
    ["over ten minutes, of which the exhibit gives a short length", 700, 60, false],
    ["of an unknown length", "not told", undefined, false],
    ["whose length only the exhibit knows", "not told", 1, true],
    ["that is short, of which the exhibit gives a long length", 296, 7000, true],
  ] as const) test(`a recording ${name} is ${drawn ? "" : "not "}drawn`, async ({ page }) => {
    const fetched: string[] = []; // the player asks for "media"
    page.on("request", (r) => { if (r.url().includes("/kryptogramm/") && r.resourceType() === "fetch") fetched.push(r.url()); });
    await goOffline(page);
    await withRecording(page, real);
    await withPublishedLength(page, published);
    await page.goto("./#/voynich");
    await page.locator(".object", { hasText: "Kryptogramm" }).click();
    const audio = page.locator(".audio-stage audio");
    await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => String(a.duration))).toBe(real === "not told" ? "Infinity" : String(real));
    if (drawn) {
      await expect(page.locator(".audio-stage .waveform:not(.pending) canvas").first()).toBeVisible();
      expect(fetched).toHaveLength(1);
      return;
    }
    await expect(page.locator(".waveform"), "it leaves a gap above the player").toHaveCount(0);
    if (real !== "not told") {
      await cueRow(page, 2).click(); // AV-3, t=120,160
      await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime)).toBeGreaterThan(120);
    }
    await page.waitForTimeout(500); // the drawing would start a few ms after the length is known
    expect(fetched).toEqual([]);
  });
});

for (const [width, height, wide] of [[1440, 900, 640], [390, 844, 358]] as const)
  test(`a film of 320 × 240 is not left small in a stage of a ${width} px window`, async ({ page }) => {
    await page.route("https://test-videos.co.uk/**", (route) => route.fulfill({ path: fileURLToPath(new URL("../../studio/e2e/media/pattern-1s.webm", import.meta.url)), contentType: "video/webm" }));
    await page.setViewportSize({ width, height });
    await page.goto("./#/sampler");
    await page.locator(".object").first().click();
    const film = page.locator(".media-stage video");
    await expect.poll(() => film.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    const { box, frame, own } = await film.evaluate((v: HTMLVideoElement) => ({ box: v.getBoundingClientRect().toJSON(), frame: v.parentElement!.querySelector(".box-overlay")!.getBoundingClientRect().toJSON(), own: v.videoWidth / v.videoHeight }));
    expect(box.width).toBeCloseTo(wide, 0);
    expect(box.width / box.height).toBeCloseTo(own, 1);
    expect(frame).toEqual(box); // the regions of the notes are drawn on the picture
  });
