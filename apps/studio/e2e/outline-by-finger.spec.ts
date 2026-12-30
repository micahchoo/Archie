// An outline by touch alone: the crack goes past the edge of the screen, so two fingers move the picture in the middle of
// it. And what a hand tries first, a tap on each corner or one line round the part, gives an outline too.
import { expect, test, type Page } from "@playwright/test";
import { fingers, type Point } from "./fingers.js";
import { openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator("[data-note-id]");
const line = (page: Page) => page.locator(".a9s-rubberband polygon.a9s-inner");
/** Places on the screen, as places in the picture. */
const inPicture = (page: Page, points: Point[]): Promise<Point[]> => page.locator(".a9s-osd-drawinglayer > g").first().evaluate((g, points) => {
  const m = (g as SVGGElement).getScreenCTM()!.inverse();
  return points.map(([x, y]) => { const p = new DOMPoint(x, y).matrixTransform(m); return [p.x, p.y] as [number, number]; });
}, points);
/** The corners of each stored outline. */
const outlines = async (page: Page): Promise<Point[][]> => (await persistedTargets(page)).flatMap((n) => {
  const points = JSON.stringify(n.target).match(/points=\\*"([^"\\]*)/)?.[1];
  return points ? [points.trim().split(/\s+/).map((p) => p.split(",").map(Number) as Point)] : [];
});
const near = (is: Point, meant: Point, by: number) => Math.hypot(is[0] - meant[0], is[1] - meant[1]) <= by;

async function start(page: Page, tool: "Box" | "Outline") {
  await openLocalArticle(page);
  await page.getByRole("button", { name: tool, exact: true }).tap();
  const plate = (await page.locator(".canvas-plate").boundingBox())!, at: Point = [plate.x + plate.width / 2, plate.y + plate.height / 2];
  const [[a], [b]] = await inPicture(page, [[0, 0], [1, 0]]) as [Point, Point];
  return { ...(await fingers(page)), at, px: Math.abs(b - a) };
}
const tap = async (page: Page, at: Point) => { await page.touchscreen.tap(...at); await page.waitForTimeout(350); };

test("two fingers in the middle of an outline keep its corners, and the next finger goes on", async ({ page }) => {
  const { drag, spread, at: [x, y], px } = await start(page, "Outline");
  const [a, b, c]: Point[] = [[x - 60, y - 80], [x + 60, y - 80], [x + 60, y]] as [Point, Point, Point];
  const meant = await inPicture(page, [a!, b!, c!]);
  await drag(a!, b!);
  await drag(b!, c!);
  await spread([x, y]);
  await expect(line(page)).toHaveCount(1);
  const back = await page.locator(".a9s-osd-drawinglayer > g").first().evaluate((g, p) => { const q = new DOMPoint(...p).matrixTransform((g as SVGGElement).getScreenCTM()!); return [q.x, q.y] as [number, number]; }, meant[0]!);
  await drag([x, y + 40], back);
  await expect(cards(page)).toHaveCount(1);
  await expect.poll(async () => (await outlines(page))[0]?.length).toBe(3);
  const [stored] = await outlines(page);
  for (const [i, p] of stored!.entries()) expect(near(p, meant[i]!, 3 * px), `corner ${i + 1}`).toBe(true);
});

test("a tap on each corner makes an outline, and the row of tools says so", async ({ page }) => {
  const { at: [x, y], px } = await start(page, "Outline");
  await expect(page.locator(".mark-tools .say")).toContainText("Tap each corner");
  const corners: Point[] = [[x - 60, y - 80], [x + 60, y - 80], [x + 60, y + 40], [x - 60, y + 40]], meant = await inPicture(page, corners);
  for (const [i, corner] of corners.entries()) {
    await tap(page, corner);
    await expect(page.locator("[data-corners]")).toHaveAttribute("data-corners", String(i + 1)); // the first one is seen too
  }
  await tap(page, [corners[0]![0] + 6, corners[0]![1] - 5]); // a finger is not exact
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator("[data-corners]")).toHaveCount(0);
  await expect.poll(async () => (await outlines(page))[0]?.length).toBe(4);
  for (const [i, p] of (await outlines(page))[0]!.entries()) expect(near(p, meant[i]!, 3 * px), `corner ${i + 1}`).toBe(true);
});

test("one line round a part makes an outline of it", async ({ page }) => {
  const { at: [x, y] } = await start(page, "Outline"), cdp = await page.context().newCDPSession(page);
  const on = (n: number): Point => [x + 70 * Math.cos(n / 40 * 2 * Math.PI), y + 70 * Math.sin(n / 40 * 2 * Math.PI)];
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
  await send("touchStart", on(0));
  for (let n = 1; n <= 39; n++) await send("touchMove", on(n));
  await send("touchEnd");
  await expect(cards(page)).toHaveCount(1);
  await expect.poll(async () => (await outlines(page))[0]?.length ?? 0).toBeGreaterThan(5);
  const [stored] = await outlines(page), [a, b] = await inPicture(page, [[x - 70, y - 70], [x + 70, y + 70]]) as [Point, Point];
  const xs = stored!.map((p) => p[0]), wide = Math.max(...xs) - Math.min(...xs);
  expect(stored!.length).toBeLessThan(25); // corners that a hand can still correct
  expect(wide / (b[0] - a[0])).toBeGreaterThan(0.9);
});

test("with Box in the hand the words tell a finger how to move the picture and how to stop", async ({ page }) => {
  await start(page, "Box");
  const say = page.locator(".mark-tools .say");
  await expect(say).toContainText("Two fingers move the picture. Tap Box to stop.");
  await expect(say).not.toContainText("Esc");
  await page.getByRole("button", { name: "Box", exact: true }).tap();
  await expect(say).toHaveCount(0);
  const cut: string[] = [];
  for (const width of [360, 390, 600, 768, 1024]) {
    await page.setViewportSize({ width, height: 768 });
    for (const tool of ["Box", "Outline"]) {
      await page.getByRole("button", { name: tool, exact: true }).tap();
      const [all, seen, over] = await say.evaluate((el) => [el.scrollHeight, el.clientHeight, el.scrollWidth - el.clientWidth] as const);
      const row = await page.locator(".mark-tools .make").evaluate((el) => el.getBoundingClientRect().height);
      if (all > seen + 4 || over > 1 || row > 45) cut.push(`${tool} at ${width}: ${all} of ${seen}, row ${row}`);
      await page.getByRole("button", { name: tool, exact: true }).tap();
    }
  }
  expect(cut).toEqual([]);
});
