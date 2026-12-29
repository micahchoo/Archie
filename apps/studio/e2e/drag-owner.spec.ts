// With Box in the hand, one finger or the mouse draws, and never moves the picture; two fingers, the wheel and Space move
// it, and never draw. What is stored is compared with where the hand was, in the coordinates of the picture.
import { expect, test, type Page } from "@playwright/test";
import { drawBox, takeBox } from "./draw-box.js";
import { openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { openOwnedMap } from "./owned-map.js";

type Point = [number, number];
const comment = (page: Page) => page.locator(".note-editor-region textarea").first();
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator("[data-note-id]");

/** Places on the screen, as places in the picture. */
const inPicture = (page: Page, points: Point[]): Promise<Point[]> => page.locator(".a9s-osd-drawinglayer > g").evaluate((g, points) => {
  const m = (g as SVGGElement).getScreenCTM()!.inverse();
  return points.map(([x, y]) => { const p = new DOMPoint(x, y).matrixTransform(m); return [p.x, p.y] as [number, number]; });
}, points);
/** Where the picture is on the screen, when it stands still. */
async function view(page: Page): Promise<string> {
  const now = () => page.locator(".a9s-osd-drawinglayer > g").evaluate((g) => { const m = (g as SVGGElement).getScreenCTM()!; return [m.a, m.e, m.f].map((n) => n.toFixed(3)).join(" "); });
  let last = "";
  await expect.poll(async () => { const was = last; last = await now(); return was === last; }, { intervals: [150] }).toBe(true);
  return last;
}
/** Ten boxes that do not touch, two in a row, on the middle of the picture (`article` is narrow and tall). */
async function tenPlaces(page: Page): Promise<[Point, Point][]> {
  const plate = (await page.locator(".canvas-plate").boundingBox())!, [dx, dy] = [plate.height * 0.16, plate.height * 0.16];
  return Array.from({ length: 10 }, (_, i) => {
    const x = plate.x + plate.width / 2 + ((i % 2) - 0.95) * dx, y = plate.y + plate.height * 0.12 + Math.floor(i / 2) * dy;
    return [[x, y], [x + dx * 0.55, y + dy * 0.5]];
  });
}
type Drag = (from: Point, to: Point) => Promise<void>;
/** Draw and write ten times, without Done, and look at each box that is stored. `at` is the first number. */
async function drawTen(page: Page, drag: Drag, first = 1) {
  const expected: { words: string; box: number[] }[] = [];
  for (const [i, [from, to]] of (await tenPlaces(page)).entries()) {
    const before = await view(page), words = `Number ${first + i}.`, [a, b] = await inPicture(page, [from, to]) as [Point, Point];
    await drag(from, to);
    await expect(cards(page)).toHaveCount(first + i);
    expect(await view(page), `the picture, after box ${i + 1}`).toBe(before);
    await expect(comment(page)).toHaveValue("");
    if (await page.evaluate(() => matchMedia("(pointer: fine)").matches)) await page.keyboard.type(words);
    else await comment(page).fill(words);
    expected.push({ words, box: [a[0], a[1], b[0] - a[0], b[1] - a[1]] });
  }
  await page.keyboard.press("Escape");
  const [[px]] = await inPicture(page, [[0, 0]]) as [Point], [[qx]] = await inPicture(page, [[2, 0]]) as [Point], near = Math.abs(qx - px); // two px on the screen
  await expect.poll(async () => {
    const stored = await persistedTargets(page);
    return expected.filter(({ words, box }) => {
      const note = stored.find((n) => [n.body].flat()[0]?.value === words), at = note?.target.selector;
      const is = String((Array.isArray(at) ? at[0] : at)?.value).match(/[\d.]+/g)?.map(Number) ?? [];
      return is.length !== 4 || is.some((n, i) => Math.abs(n - box[i]!) > near);
    }).map((e) => e.words);
  }, { message: "the notes that are not where they were drawn" }).toEqual([]);
  await expect(cards(page)).toHaveCount(first + 9);
}
const mouse = (page: Page): Drag => (from, to) => drawBox(page, from, to);

async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: Point[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const drag: Drag = async (from, to) => {
    await send("touchStart", from);
    for (let n = 1; n <= 8; n++) await send("touchMove", [from[0] + (to[0] - from[0]) * n / 8, from[1] + (to[1] - from[1]) * n / 8]);
    await send("touchEnd");
    await page.waitForTimeout(400); // a browser takes a touch right after a drag as part of it
  };
  /** Two fingers go apart round `at`: the first one is down a moment before. */
  const spread = async ([x, y]: Point) => {
    await send("touchStart", [x - 25, y]);
    await page.waitForTimeout(30);
    await send("touchStart", [x - 25, y], [x + 25, y]);
    for (let n = 1; n <= 8; n++) { await send("touchMove", [x - 25 - n * 4, y], [x + 25 + n * 4, y]); await page.waitForTimeout(16); }
    await send("touchEnd", [x - 57, y]);
    await page.waitForTimeout(20);
    await send("touchEnd");
    await page.waitForTimeout(400);
  };
  return { drag, spread };
}
const middle = async (page: Page): Promise<Point> => { const b = (await page.locator(".canvas-plate").boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };

for (const zoomed of [false, true]) test(`ten boxes in a row without Done are where they were drawn${zoomed ? ", also near" : ""}`, async ({ page }) => {
  test.setTimeout(60_000);
  await openLocalArticle(page);
  await takeBox(page);
  if (zoomed) { await page.mouse.move(...await middle(page)); for (let n = 0; n < 3; n++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(100); } }
  await drawTen(page, mouse(page));
});

test("ten boxes in a row on a map are where they were drawn, and so are their coordinates", async ({ page }) => {
  test.setTimeout(60_000);
  await openOwnedMap(page);
  await takeBox(page);
  await drawTen(page, mouse(page));
  // On this map a degree of longitude is as wide everywhere, so the two places of each note tell the same.
  const notes = (await persistedTargets(page)).filter((n) => JSON.stringify(n.body).includes('Number')).map((n) => ({ x: Number(String(n.target.selector.value).match(/[\d.]+/)![0]), west: n.geo.west as number })).sort((a, b) => a.x - b.x);
  const [first, last] = [notes[0]!, notes.at(-1)!];
  for (const { x, west } of notes) expect((west - first.west) / (last.west - first.west)).toBeCloseTo((x - first.x) / (last.x - first.x), 2);
});

test("a note that is open by a press on its mark does not change what the next drag does", async ({ page }) => {
  await openLocalArticle(page);
  await takeBox(page);
  const [[from, to], [from2, to2], [from3, to3]] = await tenPlaces(page) as [[Point, Point], [Point, Point], [Point, Point]];
  await drawBox(page, from, to);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.type("One");
  await page.keyboard.press("Escape");
  await expect(comment(page)).toHaveCount(0);
  await page.mouse.click((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await expect(comment(page)).toHaveValue("One");
  const before = await view(page);
  await drawBox(page, from2, to2);
  await expect(cards(page)).toHaveCount(2);
  expect(await view(page)).toBe(before);

  // Space, with a note open: the picture moves, and nothing is drawn.
  await comment(page).blur();
  await page.keyboard.down("Space");
  await drawBox(page, from3, to3);
  await page.keyboard.up("Space");
  expect(await view(page)).not.toBe(before);
  await expect(cards(page)).toHaveCount(2);

  // A press beside the marks is no new note, and the text can be written on.
  await comment(page).focus();
  await page.keyboard.type("Two");
  await page.mouse.click(...await middle(page));
  await page.keyboard.type(", and more");
  await expect(comment(page)).toHaveValue("Two, and more");
});

for (const what of ["an image", "a map"]) test(`on a phone, ten boxes in a row on ${what} are where they were drawn, and two fingers draw nothing`, async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await (what === "a map" ? openOwnedMap(page) : openLocalArticle(page));
  const { drag, spread } = await fingers(page);
  await takeBox(page);
  await drawTen(page, drag);
  await cards(page).first().click(); // two fingers, with a note open
  await expect(comment(page)).toHaveValue("Number 1.");
  for (let n = 0; n < 2; n++) {
    const before = await view(page);
    await spread(await middle(page));
    expect(await view(page)).not.toBe(before);
    await expect(cards(page)).toHaveCount(10);
  }
  if (what === "an image") await drawTen(page, drag, 11); // and near
  await page.close();
});
