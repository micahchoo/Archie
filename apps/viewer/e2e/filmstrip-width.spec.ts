import { test, expect, type Page } from "@playwright/test";

// The filmstrip draws an 84 px plate. A link straight to one object used to fetch the grid's 480 px
// thumbnails for it, ahead of the object itself. It now fetches 240 px, unless the grid already put
// the 480 px set in the browser's cache: then a second size would be a second download.
//
// The image service is routed, so no real host is asked. Playwright turns the HTTP cache off while a
// route is installed, so a repeat of a URL proves nothing here. These tests compare the set of
// DISTINCT URLs: a URL the page never asked for before is a real download in any browser.
//
// The Voynich exhibits hold 12 objects: 11 images and one recording, which draws no picture.

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const SIZED = /\/full\/(\d+),\/0\/default\.jpg$/;
const FULL = /\/full\/full\/0\/default\.jpg$/;

/** Answer every remote image; `sized: false` acts as a level-0 host, which has no sized form. */
async function routeImages(page: Page, { sized = true } = {}) {
  const urls = new Set<string>();
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => {
    const url = route.request().url();
    if (SIZED.test(url)) {
      urls.add(url);
      return sized ? route.fulfill({ contentType: "image/png", body: PNG }) : route.fulfill({ status: 404 });
    }
    if (FULL.test(url)) return route.fulfill({ contentType: "image/png", body: PNG });
    return route.abort();
  });
  return {
    urls,
    /** The widths asked for, optionally only on one image host. */
    widths: (host = "") => [...new Set([...urls].filter((u) => u.includes(host)).map((u) => Number(SIZED.exec(u)![1])))].sort(),
  };
}

const frames = (page: Page) => page.locator("button.frame img");

/** Wait until every frame of the open strip has drawn its picture. */
async function stripDrawn(page: Page, count: number) {
  await expect(frames(page)).toHaveCount(count);
  await expect
    .poll(() => frames(page).evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length))
    .toBe(count);
}
/** Wait until every card of the object grid has drawn, so the whole 480 px set is cached. */
async function gridDrawn(page: Page, count: number) {
  const cards = page.locator("button.object img");
  await expect(cards).toHaveCount(count);
  for (const card of await cards.all()) await card.scrollIntoViewIfNeeded();
  await expect
    .poll(() => cards.evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length))
    .toBe(count);
}
const srcs = (page: Page) => frames(page).evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));

test("opening an object from the grid downloads no new thumbnail", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich");
  await gridDrawn(page, 11);
  const before = [...net.urls];
  await page.locator("button.object").first().click();
  await stripDrawn(page, 11);
  expect([...net.urls]).toEqual(before);
  expect(net.widths()).toEqual([480]);
});

test("the grid still counts when a link in the same exhibit reloads the view", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich");
  await gridDrawn(page, 11);
  // A followed link changes the hash, and the shell remounts the exhibit for it.
  await page.evaluate(() => { location.hash = "#/voynich/o/ex-voynich.o5"; });
  await stripDrawn(page, 11);
  expect(net.widths()).toEqual([480]);
});

test("after a deep link, a visit to the grid leaves the strip on the thumbnails it has", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripDrawn(page, 11);
  expect(net.widths()).toEqual([240]);
  expect(net.urls.size).toBe(11);
  const strip = await srcs(page);
  await expect(page.locator(".reader")).toBeVisible(); // it loads on its own, and it is what listens for Escape
  await page.keyboard.press("Escape");
  await gridDrawn(page, 11);
  const before = [...net.urls];
  await page.locator("button.object").nth(4).click();
  await stripDrawn(page, 11);
  expect(await srcs(page)).toEqual(strip);
  expect([...net.urls]).toEqual(before);
});

test("the grid of one exhibit does not decide for another", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich");
  await gridDrawn(page, 11);
  await page.evaluate(() => { location.hash = "#/language-atlas/o/ex-atlas.o1"; });
  await expect(page.locator("button.frame").first()).toBeVisible();
  await stripDrawn(page, 8);
  expect(net.widths("iiif.archive.org")).toEqual([240]);
});

test("in a narrative, a closed strip does not decide before the index grid does", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich-reading");
  await expect(page.locator(".filmstrip.collapsed")).toBeVisible();
  await page.locator("button.to-index").first().click();
  await gridDrawn(page, 11);
  const before = [...net.urls];
  await page.locator("button.object").first().click();
  await page.locator(".filmstrip .handle").click();
  await stripDrawn(page, 11);
  expect([...net.urls]).toEqual(before);
});

test("a host with no sized images still fills the strip", async ({ page }) => {
  const net = await routeImages(page, { sized: false });
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripDrawn(page, 11);
  expect(net.widths()).toEqual([240]);
  for (const src of await srcs(page)) expect(src).toMatch(FULL);
});

// On a slow line the strip's thumbnails used to download ahead of the image that a link opens. The strip
// now waits for that image, but only when nothing of the exhibit was drawn before, and never for ever.

/** The answer to a request for the opened image's description. Until `answer`, the image hangs. */
async function holdPicture(page: Page) {
  let answer!: (how: "opens" | "fails") => void;
  const answered = new Promise<"opens" | "fails">((resolve) => { answer = resolve; });
  const asked = page.waitForRequest(/\/info\.json$/);
  asked.catch(() => {}); // a test about a recording never asks
  await page.route(/\/info\.json$/, async (route) => {
    const id = route.request().url().replace(/\/info\.json$/, "");
    if ((await answered) === "fails") return route.fulfill({ status: 404 });
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { "@context": "http://iiif.io/api/image/2/context.json", "@id": id, protocol: "http://iiif.io/api/image", width: 600, height: 800, profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 512, scaleFactors: [1, 2] }] },
    });
  });
  return { answer, asked };
}
/** Timers of 5 s and more never fire, so a strip that fills was not filled by its time limit. */
const withoutTheLimit = (page: Page) => page.addInitScript(() => {
  const real = window.setTimeout;
  window.setTimeout = ((f: TimerHandler, ms?: number, ...rest: unknown[]) => ((ms ?? 0) >= 5000 ? 0 : real(f, ms, ...rest))) as typeof window.setTimeout;
});
/** The strip is on the page, and so is the reader that asks for the image. */
async function stripWaits(page: Page, picture: { asked: Promise<unknown> }) {
  await expect(page.locator("button.frame")).toHaveCount(12);
  await picture.asked;
  await expect(page.locator("button.frame").first()).toBeVisible();
}

for (const how of ["opens", "fails"] as const) {
  test(`a link to one image asks for no thumbnail until that image ${how}`, async ({ page }) => {
    await withoutTheLimit(page);
    const net = await routeImages(page);
    const picture = await holdPicture(page);
    await page.goto("./#/voynich/o/ex-voynich.o3");
    await stripWaits(page, picture);
    expect([...net.urls]).toEqual([]);
    picture.answer(how);
    await stripDrawn(page, 11);
  });
}

test("when the image never answers, the strip fills after 5 s", async ({ page }) => {
  await page.clock.install();
  const net = await routeImages(page);
  const picture = await holdPicture(page);
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripWaits(page, picture);
  expect([...net.urls]).toEqual([]);
  await page.clock.fastForward(5000);
  await stripDrawn(page, 11);
});

test("a link followed while the strip waits does not end the wait", async ({ page }) => {
  await withoutTheLimit(page);
  const net = await routeImages(page);
  const picture = await holdPicture(page);
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripWaits(page, picture);
  const next = page.waitForRequest(/1006194\/info\.json$/);
  await page.evaluate(() => { location.hash = "#/voynich/o/ex-voynich.o5"; });
  await next;
  await expect(page.locator("button.frame").nth(4)).toHaveClass(/current/);
  expect([...net.urls]).toEqual([]);
  picture.answer("opens");
  await stripDrawn(page, 11);
});

test("from the grid the strip draws at once, while the image still hangs", async ({ page }) => {
  await withoutTheLimit(page);
  await routeImages(page);
  await holdPicture(page);
  await page.goto("./#/voynich");
  await gridDrawn(page, 11);
  await page.locator("button.object").first().click();
  await stripDrawn(page, 11);
});

test("a recording does not hold the strip, and an image opened after it does not empty it", async ({ page }) => {
  await withoutTheLimit(page);
  const net = await routeImages(page);
  const picture = await holdPicture(page);
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripWaits(page, picture);
  expect([...net.urls]).toEqual([]);
  await page.locator("button.frame").last().click(); // the recording
  await stripDrawn(page, 11);
  await page.locator("button.frame").nth(4).click();
  await expect(page.locator("button.frame").nth(4)).toHaveClass(/current/);
  await stripDrawn(page, 11);
});

test("an image opened from a story does not hold the strip", async ({ page }) => {
  await withoutTheLimit(page);
  await routeImages(page);
  await holdPicture(page);
  await page.goto("./#/voynich-reading/o/ex-voynich.o3");
  await page.locator(".filmstrip .handle").click();
  await stripDrawn(page, 11);
});
