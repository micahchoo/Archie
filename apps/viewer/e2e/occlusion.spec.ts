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

/** Everything that stays on the screen beside the picture. A new part of the frame is added here. The small map of
 *  OpenSeadragon is the named exception (ADR-0019, layout row): it is a map OF the image, and lies on it. */
const FRAME_PARTS = [".topbar", ".panel", ".item-column"];

const boxOfEach = async (page: Page, parts: string[]) => {
  const boxes: Array<{ sel: string; box: Rect }> = [];
  for (const sel of parts) {
    const box = await rectOf(page.locator(sel));
    // A part that is gone has no overlap either, so its absence must fail by itself.
    expect((box?.width ?? 0) * (box?.height ?? 0), `${sel} is not on the screen`).toBeGreaterThan(0);
    boxes.push({ sel, box: box! });
  }
  return boxes;
};

/** The whole layout in one statement: the parts and the picture fill the reader and share no pixel. So nothing else
 *  frames the picture above or below it. */
async function expectOnlyTheFrame(page: Page, main: string, parts: string[]) {
  const picture = (await rectOf(page.locator(main)))!;
  const boxes = await boxOfEach(page, parts);
  for (const { sel, box } of boxes) expect(areaOf(box, picture), describeOverlap(`${sel} over the picture`, box, picture)).toBe(0);
  const bar = boxes.find((b) => b.sel === ".topbar")!.box;
  const { width, height } = page.viewportSize()!;
  expect(Math.round(picture.y), "something stands between the bar and the picture").toBe(Math.round(bar.y + bar.height));
  expect(Math.round(picture.y + picture.height), "something stands below the picture").toBe(height);
  expect(bar.height).toBeLessThanOrEqual(49);
  // A hit test at the centre: a part can lie elsewhere and still take the clicks through a wrapper (V68).
  const covered = await page.evaluate(([x, y, parts]) => {
    const el = document.elementFromPoint(x as number, y as number);
    return !el || (parts as string[]).some((s) => el.closest(s) !== null);
  }, [Math.round(picture.x + picture.width / 2), Math.round(picture.y + picture.height / 2), parts] as const);
  expect(covered, "the centre of the picture is covered").toBe(false);
  return (picture.width * picture.height) / (width * height);
}

// The shares the reader before this one gave the picture, measured on 2026-12-28 with a note open and at a section: 32.6 % and
// 54.7 % at 880 x 430. The Viewer gave 41 % and 55 % at 1440 x 900.
// 640 x 360 is a screen of 1280 x 720 at 200 % zoom, where the Viewer gave 15 % and 19 %: a picture 114 px high.
for (const [width, height, item, section] of [[1440, 900, 0.58, 0.65], [880, 430, 0.55, 0.55], [844, 390, 0.55, 0.55], [640, 360, 0.42, 0.38]] as const) {
  test(`one bar, one panel, and the rest is the picture (${width} x ${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").first().click();
    await page.locator(".note-row").first().click();
    await expect(page.locator(".open-note")).toBeVisible();
    expect(await expectOnlyTheFrame(page, ".reader > main", width >= 1000 ? FRAME_PARTS : [".topbar", ".panel"])).toBeGreaterThan(item);
    await page.goto("./#/voynich-reading");
    await expect(page.locator(".narrative > main")).toBeVisible();
    expect(await expectOnlyTheFrame(page, ".narrative > main", [".topbar", ".panel"])).toBeGreaterThan(section);
  });
}

test("the last section can be scrolled fully into view", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  const panel = page.locator(".narrative .panel");
  await expect(panel.locator("ol.sections > li")).toHaveCount(6);
  await panel.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  const last = (await panel.locator("ol.sections > li").last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual((await panel.boundingBox())!.y + (await panel.boundingBox())!.height + 1);
});

test.describe("a fitted region is not clipped by chrome (V48)", () => {
  test("the region of a note lands inside the canvas and clear of the chrome, for the extreme shapes", async ({ page, baseURL }) => {
    // The camera fit is one function of the region and the canvas, and every image here has the same
    // size, so the extreme shapes stand for the rest. They are chosen by SHAPE when the test runs:
    // a list of ids would go stale with the next generated tree, and a hand-picked list can be tuned
    // until it is green. The two narrowest are the two that a floating note card used to cover (Archie-c30a).
    //
    // This is halo against chrome. Chrome against canvas is at the top of this file.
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

      for (const sel of [".panel", ".open-note", ".topbar"]) {
        const chrome = await rectOf(page.locator(sel));
        expect(chrome?.width, `${sel} is not on screen, so nothing was compared with it`).toBeGreaterThan(0);
        if (areaOf(halo!, chrome!) > 0) offenders.push(describeOverlap(`${sel} over the region of ${note.ulid}`, chrome!, halo!));
      }
    }
    expect(offenders).toEqual([]);
  });
});
