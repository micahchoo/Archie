import { test, expect, type Page, type Locator } from "@playwright/test";
import { CANVAS, HALO, goOffline, openPaintedNote, screenshotNotes } from "./offline.js";

// ADR-0019's LAYOUT ROW, shell side: persistent chrome docks OUT of the canvas and never sits on the
// image. GEOMETRIC assertions, on purpose — these are layout facts, and overlap survives as the thing
// being measured however the surfaces are painted. A restyle that moves a control 4px is not a
// regression; a restyle that puts it back on top of the image is.
//
// Pairwise chrome-vs-chrome checks are absent on purpose: those surfaces are flow siblings and cannot overlap.
//
// The last test (V48) asks a different question: does the camera put a note's region where the reader can
// see it, inside the canvas and clear of the chrome?

type Rect = { x: number; y: number; width: number; height: number };

const rectOf = async (l: Locator): Promise<Rect | null> => ((await l.count()) ? await l.first().boundingBox() : null);

/**
 * A rect read only once it has stopped moving. `fitBounds` ANIMATES, so a box sampled the instant a
 * note opens is mid-flight, which reads as an overlap that is not there. Two
 * identical consecutive reads is the settle condition; a fixed sleep would be both slower and less
 * certain.
 */
async function settled(page: Page, selector: string): Promise<Rect | null> {
  let prev: string | null = null;
  for (let i = 0; i < 12; i++) {
    const box = await rectOf(page.locator(selector));
    const now = JSON.stringify(box);
    if (now === prev) return box;
    prev = now;
    await page.waitForTimeout(120);
  }
  return rectOf(page.locator(selector));
}

/** The area two rects share. Touching edges is fine (0); overlap is not. */
const areaOf = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const describeOverlap = (name: string, a: Rect, b: Rect): string =>
  `${name}: [${Math.round(a.x)},${Math.round(a.y)} ${Math.round(a.width)}x${Math.round(a.height)}] ` +
  `vs [${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}]`;

/**
 * The NAMED SET of persistent docked chrome in the shell, mirroring `recipes/smoke.mjs`'s array for
 * the embed. Naming the set rather than sweeping "everything visible" is deliberate and is documented
 * in ADR-0019's layout row: the OSD locator mini-map is a real, named exception (it is OSD's own
 * navigator and a map OF the image), and a gate that quietly excluded it while claiming to cover
 * everything would be lying about its own scope. Adding a docked surface means adding it here.
 */
const DOCKED = [
  ".topbar",          // ViewerShell's bar — breadcrumb | item stepper | open-another
  ".canvas-dock",     // the reader's own chrome row: legend, object/section nav, zoom readout
  ".canvas-chrome-right", // the group at that row's end: nav and zoom readout (V40/V80)
  "aside.legend",     // the reading legend, inside .canvas-dock
  ".note-dock",       // the open note's row, under the canvas
  ".chrome-dock",     // ExhibitView's bottom bar: cite · item strip · find
  ".filmstrip",       // inside .chrome-dock
  "button.finder-trigger",
  "button.cite-trigger",
];

/**
 * The members that MUST resolve on any reader surface, as opposed to the ones whose presence is
 * conditional on the exhibit (a legend needs readings, a note row needs an open note, a filmstrip needs
 * siblings).
 *
 * WHY THIS EXISTS, because the first version of this file did not have it and was weaker for it: the
 * guard used to be `expect(boxes.length).toBeGreaterThanOrEqual(3)` — a THRESHOLD over the whole list.
 * Renaming `.canvas-dock` to `.canvas-dockZ` left both suites GREEN, because the other named selectors
 * still cleared the bar. A count says "enough things were found"; it never says "the thing I care about
 * was found". Naming the required members is what makes a vanished dock a failure instead of a smaller
 * number. (`recipes/smoke.mjs` carried the identical defect and is fixed the same way.)
 */
const REQUIRED = [".topbar", ".canvas-dock", ".canvas-chrome-right", ".chrome-dock"];

/** Every REQUIRED selector must resolve to a real, laid-out box — not merely "enough of them did". */
async function assertRequiredResolve(present: string[]): Promise<void> {
  const missing = REQUIRED.filter((sel) => !present.includes(sel));
  expect(
    missing,
    `docked chrome that MUST be on screen is absent or has a zero box: ${missing.join(", ")} ` +
      `(found: ${present.join(", ") || "nothing"}). A renamed or unmounted dock reads exactly like this.`,
  ).toEqual([]);
}

/** Every docked element currently on screen, with its overlap against `canvas`. */
async function dockedBoxes(page: Page, canvas: Rect): Promise<Array<{ sel: string; box: Rect; overlap: number }>> {
  const out: Array<{ sel: string; box: Rect; overlap: number }> = [];
  for (const sel of DOCKED) {
    const box = await rectOf(page.locator(sel));
    // A zero box is not evidence of clearance — it is an element that is not rendered. Skipping it
    // (rather than counting it as clear) is what stops "everything is hidden" reading as a pass; the
    // non-emptiness assertion in each test is the other half of that guard.
    if (!box || box.width === 0 || box.height === 0) continue;
    out.push({ sel, box, overlap: Math.round(areaOf(box, canvas)) });
  }
  return out;
}

async function openObjectWithNote(page: Page) {
  await goOffline(page);
  await page.goto("./#/voynich");
  await page.locator("button.object").first().click();
  await expect(page.locator(".reader main")).toBeVisible();
}

test.describe("the grid reader's chrome docks out of the canvas (ADR-0019 layout row)", () => {
  test("no docked chrome overlaps the canvas, with a note open", async ({ page }) => {
    await openObjectWithNote(page);
    await page.locator("aside li button").first().click();
    await expect(page.locator(".note-pop")).toBeVisible();

    const canvas = await rectOf(page.locator(".reader main"));
    expect(canvas, "no canvas box to measure against").not.toBeNull();

    const boxes = await dockedBoxes(page, canvas!);
    // Every REQUIRED member resolves — not "at least N of the list did". See REQUIRED's header.
    await assertRequiredResolve(boxes.map((b) => b.sel));

    for (const b of boxes) {
      expect(b.overlap, describeOverlap(`${b.sel} over the canvas`, b.box, canvas!)).toBe(0);
    }
    // V40: the zoom readout belongs to the canvas's own row, and says what it is.
    const cue = page.locator(".canvas-dock .scale-cue");
    await expect(cue).toBeVisible();
    await expect(cue).toHaveText(/Zoom/);
    // The image reader can hide its marks. The AV reader has none, so it offers no such button (av-surface.spec.ts).
    await expect(page.locator(".canvas-dock button.hide-toggle")).toHaveCount(1);

    // The boxes above can all be clear while an element that is elsewhere is STILL in the hit path
    // through a wrapper: that is how V68 shipped (`.claude/rules/osd-overlay-wrapper.md`). Only a hit
    // test at the canvas centre sees it.
    const hit = await page.evaluate(
      ([cx, cy, sels]) => {
        const el = document.elementFromPoint(cx as number, cy as number);
        return { tag: el?.tagName.toLowerCase() ?? "nothing", chrome: !el || (sels as string[]).some((s) => el.closest(s) !== null) };
      },
      [Math.round(canvas!.x + canvas!.width / 2), Math.round(canvas!.y + canvas!.height / 2), DOCKED] as const,
    );
    expect(hit.chrome, `the canvas centre is covered: <${hit.tag}> is inside docked chrome`).toBe(false);
  });
});

test.describe("the narrative reader's chrome docks out of the canvas (ADR-0019 layout row)", () => {
  test("no docked chrome overlaps the narrative's canvas", async ({ page }) => {
    // V87 lived here: the finder pill floated at the viewport's bottom-right, inside the spine's x
    // range, and sat on whatever the reader had scrolled to. The spine is a flex sibling of the whole
    // stage now and the pill is in the bottom bar, so this asserts the general property instead of
    // that one pair.
    await goOffline(page);
    await page.goto("./#/voynich-reading");
    await expect(page.locator(".narrative main")).toBeVisible();

    const canvas = await rectOf(page.locator(".narrative main"));
    expect(canvas).not.toBeNull();
    const boxes = await dockedBoxes(page, canvas!);
    await assertRequiredResolve(boxes.map((b) => b.sel));
    for (const b of boxes) {
      expect(b.overlap, describeOverlap(`${b.sel} over the narrative canvas`, b.box, canvas!)).toBe(0);
    }
    await expect(page.locator(".canvas-dock .canvas-chrome-right")).toBeVisible(); // V80

    // The other half of V87: the spine's last section can be scrolled fully into view. If the spine's
    // column were mis-sized against the docked bars, the last card would be cut off. The whole `<li>`,
    // not its title: what the pill used to cover was the section's prose, well below the title.
    const aside = page.locator(".narrative > aside:not(.legend)");
    const items = aside.locator("ol.sections > li");
    await expect(items).toHaveCount(6);
    await aside.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    const last = (await items.last().boundingBox())!;
    const column = (await aside.boundingBox())!;
    expect(Math.round(last.y + last.height), "the last section cannot be scrolled fully into view")
      .toBeLessThanOrEqual(Math.round(column.y + column.height) + 1);
  });
});

test.describe("a fitted region is not clipped by chrome (V48)", () => {
  test("the region of a note lands inside the canvas and clear of the chrome, for the extreme shapes", async ({ page, baseURL }) => {
    // The camera fit is one function of the region and the canvas, and every image here has the same
    // size, so the extreme shapes stand for the rest. They are chosen by SHAPE when the test runs:
    // a list of ids would go stale with the next generated tree, and a hand-picked list can be tuned
    // until it is green. The two narrowest are the two that a floating note card used to cover (Archie-c30a).
    //
    // This is halo against chrome. Chrome against canvas is the two suites at the top of this file: with
    // `.canvas-dock` made `position: absolute`, those fail and this one does not.
    const notes = (await screenshotNotes(baseURL!)).flatMap((n) => (n.halo && n.region ? [{ ...n, region: n.region }] : []));
    expect(notes.length, "not enough halo notes to choose from").toBeGreaterThan(20);
    type Note = (typeof notes)[number];
    const lowest = (count: number, measure: (n: Note) => number): Note[] => [...notes].sort((a, b) => measure(a) - measure(b)).slice(0, count);
    const ratio = ({ region: r }: Note) => r.w / r.h;
    const area = ({ region: r }: Note) => r.w * r.h;
    /** Room between the region and the nearest edge of its image. Negative when it runs past the edge. */
    const room = ({ region: r, image }: Note) => Math.min(r.x, r.y, image.w - r.x - r.w, image.h - r.y - r.h);
    const extremes = new Set([
      ...lowest(2, ratio), ...lowest(1, (n) => -ratio(n)),
      ...lowest(1, (n) => -n.region.w), ...lowest(1, (n) => -n.region.h),
      ...lowest(1, area), ...lowest(1, (n) => -area(n)),
      ...lowest(2, room),
    ]);
    expect(extremes.size, "the shapes are no longer distinct enough to stand for the rest").toBeGreaterThanOrEqual(5);
    await goOffline(page);

    // Measured on all 67 halo notes, 2026-12-27: the furthest any halo reaches past the canvas is 1.7 px
    // (a region drawn 3.6 image pixels past its image's right edge); the next are 0.4 px and 0.3 px.
    const TOLERANCE = 3;
    const offenders: string[] = [];
    for (const note of extremes) {
      await openPaintedNote(page, note.ulid);
      const halo = await settled(page, HALO);
      expect(halo, `no halo for ${note.ulid} — the classifier promised one`).not.toBeNull();

      const canvas = (await rectOf(page.locator(CANVAS)))!;
      const past = Math.max(canvas.x - halo!.x, canvas.y - halo!.y,
        halo!.x + halo!.width - canvas.x - canvas.width, halo!.y + halo!.height - canvas.y - canvas.height);
      if (past > TOLERANCE) offenders.push(describeOverlap(`${note.ulid} is ${past.toFixed(1)}px outside the canvas`, halo!, canvas));

      for (const sel of ["aside.legend", ".note-pop", ".canvas-dock", ".chrome-dock"]) {
        const chrome = await rectOf(page.locator(sel));
        expect(chrome?.width, `${sel} is not on screen, so nothing was compared with it`).toBeGreaterThan(0);
        if (areaOf(halo!, chrome!) > 0) offenders.push(describeOverlap(`${sel} over the region of ${note.ulid}`, chrome!, halo!));
      }
    }
    expect(offenders).toEqual([]);
  });
});
