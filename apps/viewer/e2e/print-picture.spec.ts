import { expect, test } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";
import { expectTrueOnPaper } from "./paper.js";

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
