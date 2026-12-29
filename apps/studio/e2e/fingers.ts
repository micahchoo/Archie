import type { Page } from "@playwright/test";

export type Point = [number, number];
export type Drag = (from: Point, to: Point) => Promise<void>;

/** Real touch events, as a phone sends them: the browser can take a drag for its own scroll. */
export async function fingers(page: Page) {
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
