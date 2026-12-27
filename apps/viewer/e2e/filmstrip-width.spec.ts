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

test("a link to one object asks for 240 px strip thumbnails only", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/voynich/o/ex-voynich.o3");
  await stripDrawn(page, 11);
  expect(net.widths()).toEqual([240]);
  expect(net.urls.size).toBe(11);
});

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
  const strip = await srcs(page);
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

test("baked thumbnails keep their one size", async ({ page }) => {
  const net = await routeImages(page);
  await page.goto("./#/screenshots/o/o2");
  await page.locator(".filmstrip .handle").click();
  await expect(frames(page).first()).toBeVisible();
  for (const src of await srcs(page)) expect(src).toContain("/published/screenshots/assets-thumb/");
  expect(net.urls.size).toBe(0);
});
