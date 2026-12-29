import { expect, test, type Page } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";
import { drawnOn, type Box } from "./paper.js";

// A picture on paper, with its marks. Paper has another width than the window. When the picture alone follows it, the
// marks stand on another part, and what is written about them is not true. So this reads what the PDF draws.

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

/** The picture's shape, and where each mark stands on it: 0 is its left or its top, 1 its right or its bottom. */
const onScreen = (page: Page) => page.evaluate(() => {
  const picture = document.querySelector(".archie-canvas .openseadragon-canvas canvas")!.getBoundingClientRect();
  const marks = [...document.querySelectorAll(".archie-canvas [id^=archie-region-]")].map((el) => {
    const r = el.getBoundingClientRect();
    return { left: (r.left - picture.left) / picture.width, top: (r.top - picture.top) / picture.height, right: (r.right - picture.left) / picture.width, bottom: (r.bottom - picture.top) / picture.height };
  });
  return { shape: picture.width / picture.height, marks };
});

/** The corners of a path, as parts of the picture. A PDF counts its height from the foot of the sheet. */
const on = (picture: Box, { x, y, w, h }: Box) => ({
  left: (x - picture.x) / picture.w, right: (x + w - picture.x) / picture.w,
  top: 1 - (y + h - picture.y) / picture.h, bottom: 1 - (y - picture.y) / picture.h,
});

async function expectTrueOnPaper(page: Page, landscape: boolean) {
  await page.waitForTimeout(600); // the camera is at rest
  const screen = await onScreen(page);
  expect(screen.marks.length).toBeGreaterThan(0);
  const { pictures, paths } = drawnOn(await page.pdf({ format: "A4", landscape }));
  const picture = pictures.reduce((a, b) => (a.w * a.h > b.w * b.h ? a : b));
  expect(picture.w / picture.h).toBeCloseTo(screen.shape, 1);
  expect(picture.w).toBeGreaterThan(180); // points: a third of the sheet
  const drawn = paths.map((path) => on(picture, path));
  for (const mark of screen.marks) {
    const off = Math.min(...drawn.map((path) => Math.max(...(["left", "top", "right", "bottom"] as const).map((side) => Math.abs(path[side] - mark[side])))));
    expect(off, `the nearest path to ${JSON.stringify(mark)}, as a part of the picture`).toBeLessThan(0.01);
  }
}

for (const [device, viewport] of [["a computer", { width: 1280, height: 720 }], ["a phone", { width: 390, height: 844 }]] as const) {
  test.describe(`from ${device}`, () => {
    test.use({ viewport });
    test("the marks of an item stand on the same part of its picture on paper", async ({ page }) => {
      await goOffline(page);
      await openPainted(page, "screenshots/o/o4");
      await page.getByRole("radio").nth(1).click();
      for (const landscape of [false, true]) await expectTrueOnPaper(page, landscape);
    });

    test("the marks of a story too", async ({ page }) => {
      await goOffline(page);
      await openPainted(page, "screenshots/s/sec-4");
      await page.getByRole("button", { name: /^Notes/ }).click();
      await page.getByRole("radio", { name: /^Studio/ }).click();
      for (const landscape of [false, true]) await expectTrueOnPaper(page, landscape);
    });

    test("and those of the places on a map", async ({ page }) => {
      await page.route(/^https?:\/\/(?!localhost)/, (route) => route.fulfill({ contentType: "image/png", body: PIXEL, headers: { "access-control-allow-origin": "*" } }));
      await page.goto("./#/geo-map");
      await expect(page.locator(".archie-pin").first()).toBeVisible();
      for (const landscape of [false, true]) await expectTrueOnPaper(page, landscape);
    });
  });
}

test("a long list of notes is on as many sheets as it needs, with every word", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("radio").nth(1).click();
  const words = page.locator(".note-row .words");
  await words.first().evaluate((el) => { el.textContent = "Long words. ".repeat(1500); });
  await page.emulateMedia({ media: "print" });
  expect(await words.first().evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThan(2);
  expect((await page.pdf({ format: "A4" })).toString("latin1").match(/\/Type\s*\/Page\b/g)!.length).toBeGreaterThan(3);
});
