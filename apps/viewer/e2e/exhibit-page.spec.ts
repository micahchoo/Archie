import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// An exhibit has a page of its own (/<slug>/): the address that search engines and link previews know.
// A reader who arrives there gets the same exhibit as a reader who comes from the gallery.

test.beforeEach(async ({ page }) => goOffline(page));

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`a story fits the window, and the picture follows the text (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("./screenshots/");
    const image = page.locator("main .archie-canvas-wrap").first();
    await expect(image).toBeVisible();

    const box = (await image.boundingBox())!;
    expect(box.y + box.height, "the picture ends inside the window").toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollHeight), "the page itself does not scroll").toBeLessThanOrEqual(height);

    const last = page.locator(".sections button").last();
    await last.click();
    await expect(last).toHaveAttribute("aria-current", "true");
    await expect(last).toBeInViewport();
    await expect(image).toBeInViewport({ ratio: 0.9 });
  });
}

test("the bar names the library and the exhibit, and leads to the other exhibits", async ({ page }) => {
  await page.goto("./voynich/");
  const path = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(path).toContainText("Pages of the Voynich Manuscript");
  await expect(page).toHaveTitle("Pages of the Voynich Manuscript — Archie Library");

  await path.getByRole("link", { name: "Archie Library" }).click();
  await expect(page.getByRole("heading", { name: "Archie Library", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Archie Library");

  await page.goBack();
  await expect(path).toContainText("Pages of the Voynich Manuscript");
});

test("the exhibit has one address to cite, and a place in it opens from its page", async ({ page, baseURL }) => {
  await page.goto("./voynich/");
  await expect(page.locator("button.object").first()).toBeVisible();
  expect(page.url()).toBe(`${baseURL}#/voynich`);

  // An address that an earlier version gave out.
  const card = page.locator("button.object").nth(1);
  await card.click();
  await expect(page).toHaveURL(/#\/voynich\/o\//);
  const place = new URL(page.url()).hash;
  await page.goto(`./voynich/${place}`);
  await expect(page.getByRole("navigation", { name: "Items in this exhibit" })).toContainText("2 of ");
  expect(page.url()).toBe(`${baseURL}${place}`);
});

test("without JavaScript, the page's links open what they name", async ({ request }) => {
  const html = await (await request.get("./voynich/")).text();
  const links = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]!);
  expect(links.length).toBe(2);
  for (const link of links) expect((await request.get(link)).status(), link).toBe(200);
});
