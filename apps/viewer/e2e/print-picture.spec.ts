import { expect, test, type Page } from "@playwright/test";
import { canvasInk, goOffline, openPainted } from "./offline.js";
import { drawnOn, expectTrueOnPaper } from "./paper.js";

// A picture on paper, with its marks. Paper has another width than the window. When the picture alone follows it, the
// marks stand on another part, and what is written about them is not true. So this reads what the PDF draws.

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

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

/** Each section as it stands on paper: the height of its picture, and the files that made it. */
const storyOnPaper = (page: Page) => page.locator(".sections > li").evaluateAll((all) => all.map((li) => ({
  height: li.querySelector("figure > div")!.getBoundingClientRect().height,
  over: li.querySelector("figure")!.getBoundingClientRect().bottom <= li.querySelector(".prose")!.getBoundingClientRect().top + 1,
  drawn: [...li.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth > 0).map((img) => img.src.replace(/.*\/screenshots\//, "")),
})));
/** What a browser says before it makes the paper. */
const beforePrint = (page: Page) => page.evaluate(() => void dispatchEvent(new Event("beforeprint")));

test("each section of a story has its own picture on paper, wherever the visitor was, and nobody else loads it", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/s/sec-4");
  await expect(page.locator(".sections figure").first()).toBeAttached();
  await page.waitForLoadState("networkidle");
  expect((await storyOnPaper(page)).flatMap((s) => s.drawn)).toEqual([]);
  await beforePrint(page);
  await expect.poll(async () => (await storyOnPaper(page)).every((s) => s.drawn.some((url) => /^assets\//.test(url)))).toBe(true);
  const count = await page.locator(".sections > li").count();
  const { pictures } = drawnOn(await page.pdf({ format: "A4" }));
  expect(pictures.filter((p) => p.w > 100).length).toBeGreaterThanOrEqual(count);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".narrative > main")).toBeHidden(); // it shows section 4, and the words begin with section 1
  for (const { height, over } of await storyOnPaper(page)) { expect(height).toBeGreaterThan(50); expect(height).toBeLessThan(361); expect(over).toBe(true); }
  await page.emulateMedia({ media: null });
  await expect.poll(() => canvasInk(page)).toBeGreaterThan(50); // the screen has its picture again
});

/** The browser's own print window cannot be seen here. This notes how many pictures of the sections are there when the page asks for it. */
const notePrints = (page: Page) => page.addInitScript(() => {
  const all = ((window as unknown as { prints: number[] }).prints = [] as number[]);
  window.print = () => void all.push([...document.querySelectorAll<HTMLImageElement>(".sections figure img")].filter((img) => img.complete && img.naturalWidth > 0).length);
});
const prints = (page: Page) => page.evaluate(() => (window as unknown as { prints: number[] }).prints);
const waitsToPrint = (page: Page) => page.getByRole("status").filter({ hasText: "Getting the pictures" });

test("Ctrl+P on a slow line says that it gets the pictures, and prints when all are there", async ({ page }) => {
  await goOffline(page);
  await notePrints(page);
  await openPainted(page, "screenshots");
  await expect(page.locator(".sections figure").first()).toBeAttached();
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/screenshots\/(assets|assets-thumb)\//, async (route) => { await held; await route.fallback(); });
  await page.keyboard.press("Control+p");
  await expect(waitsToPrint(page)).toBeVisible();
  expect(await prints(page)).toEqual([]);
  release();
  await expect.poll(() => prints(page)).toEqual([await page.locator(".sections figure img").count()]);
  await expect(waitsToPrint(page)).toHaveCount(0);
  await page.keyboard.press("Control+p"); // all are there: the browser prints by itself
  expect(await prints(page)).toHaveLength(1);
});

test("whoever does not want to wait for the pictures prints without them", async ({ page }) => {
  await goOffline(page);
  await notePrints(page);
  await openPainted(page, "screenshots");
  await expect(page.locator(".sections figure").first()).toBeAttached();
  await page.route(/screenshots\/(assets|assets-thumb)\//, () => {}); // no answer
  await page.keyboard.press("Control+p");
  await waitsToPrint(page).getByRole("button", { name: "Print now" }).click();
  await expect.poll(async () => (await prints(page)).length).toBe(1);
  await expect(waitsToPrint(page)).toHaveCount(0);
});

test("a section whose picture did not come, or is still on its way, has the name of its item and no empty frame", async ({ page }) => {
  await goOffline(page);
  await page.route(/assets-thumb\//, (route) => route.abort());
  await page.route(/screenshots\/assets\//, (route) => route.abort());
  await page.goto("./#/screenshots/s/sec-1");
  await expect(page.locator(".sections figure").first()).toBeAttached();
  await page.unroute(/screenshots\/assets\//);
  await page.route(/screenshots\/assets\//, () => {}); // no answer
  await beforePrint(page);
  await page.emulateMedia({ media: "print" });
  for (const { height } of await storyOnPaper(page)) expect(height).toBe(0);
  for (const name of await page.locator(".sections figcaption").all()) { await expect(name).toBeVisible(); await expect(name).toHaveText(/\S/); }
});

test("the Notes page is on paper with the whole of each note, and with the name of the exhibit", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/notes");
  const text = page.locator(".notes-page .text");
  await expect(text.first()).toBeVisible();
  const cut = () => text.evaluateAll((all) => all.filter((el) => el.scrollHeight > el.clientHeight + 1).length);
  await text.nth(1).evaluate((el) => { el.textContent = "Long words. ".repeat(80); });
  expect(await cut()).toBeGreaterThan(0);
  await expect(page.locator(".notes-page .exhibit")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  expect(await cut()).toBe(0);
  const rows = await page.locator(".notes-page li").evaluateAll((all) => all.map((li) => li.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
  for (const [i, [top]] of rows.entries()) if (i > 0) expect(top!).toBeGreaterThanOrEqual(rows[i - 1]![1]! - 1);
  await expect(page.locator(".notes-page .exhibit")).toHaveText(/\S/);
  await expect(page.locator(".notes-page .exhibit")).toBeVisible();
});
