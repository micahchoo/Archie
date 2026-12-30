import { expect, test, type Page } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Next and Previous stay where they are while somebody steps. A person who presses again does not look where the button
// is, and what came in its place in a story was the first section.

/** Press where the button is now, `times`, and never look again. Gives how far the button went from there, in px. */
async function pressOn(page: Page, unit: "Section" | "Item" | "Note", side: "first" | "last", times: number, touch: boolean): Promise<number[]> {
  const nav = page.locator(".canvas-nav").filter({ hasText: `${unit} ` }), button = nav.locator(".cn-step")[side]();
  await expect(nav).toBeVisible();
  const from = (await button.boundingBox())!, x = from.x + from.width / 2, y = from.y + from.height / 2, went: number[] = [];
  const start = Number(/\d+/.exec(await nav.innerText())![0]);
  for (let n = 1; n <= times; n++) {
    await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await expect(nav).toContainText(`${unit} ${start + (side === "last" ? n : -n)} of `);
    await page.waitForTimeout(500); // the scroll that a step starts
    const now = (await button.boundingBox())!;
    went.push(Math.round(Math.hypot(now.x - from.x, now.y - from.y)));
  }
  return went;
}
const still = (times: number) => Array(times).fill(0);

for (const [name, viewport, touch] of [["a computer", { width: 1280, height: 800 }, false], ["a phone", { width: 390, height: 844 }, true]] as const) {
  test.describe(name, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });
    test("the sections of a story", async ({ page }) => {
      await goOffline(page);
      await page.goto("./#/voynich-reading");
      expect(await pressOn(page, "Section", "last", 5, touch)).toEqual(still(5));
      expect(await pressOn(page, "Section", "first", 5, touch)).toEqual(still(5));
    });
    test("the sections of a story in a page of somebody else", async ({ page }) => {
      await openPage(page, `<p>Before</p><archie-viewer ${PUBLISHED} target="#/screenshots" style="display:block;height:600px"></archie-viewer><p style="height:2000px">After</p>`);
      expect(await pressOn(page, "Section", "last", 12, touch)).toEqual(still(12));
    });
    test("the items", async ({ page }) => {
      await goOffline(page);
      await page.goto("./#/voynich");
      await page.locator(".object").first().click();
      expect(await pressOn(page, "Item", "last", 11, touch)).toEqual(still(11)); // the last one is a recording
      expect(await pressOn(page, "Item", "first", 11, touch)).toEqual(still(11));
    });
    test("the items, when one has a long name", async ({ page }) => {
      await goOffline(page);
      await page.route(/screenshots\/manifest\.json/, async (route) => {
        const response = await route.fetch(), manifest = await response.json();
        for (const n of [1, 3]) manifest.items[n].label = { none: ["Letter from the overseer of the poor to the vestry, second copy, with a list of the names in the margin"] };
        await route.fulfill({ response, json: manifest });
      });
      await page.goto("./#/screenshots/o/o2");
      expect(await pressOn(page, "Item", "last", 11, touch)).toEqual(still(11)); // past 9: a wider number
      await page.goto("./#/screenshots/o/o3");
      await expect(page.locator(".panel-title h1")).toContainText("Letter");
      const [name, steps] = await page.locator(".panel-title").evaluate((head) => {
        const words = document.createRange();
        words.selectNodeContents(head.querySelector("h1")!);
        return [[...words.getClientRects()], [head.querySelector("nav")!.getBoundingClientRect()]].map((all) => all.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
      });
      expect(name!.some((n) => n.right > steps![0]!.left && n.bottom > steps![0]!.top + 8 && n.top < steps![0]!.bottom - 8), "the name goes around the steps").toBe(false);
    });
    test("the notes of an item", async ({ page }) => {
      await goOffline(page);
      await page.goto("./#/screenshots/o/o4");
      await page.getByRole("radio").nth(1).click();
      await page.locator(".note-row").first().click();
      expect(await pressOn(page, "Note", "last", 5, touch)).toEqual(still(5));
      expect(await pressOn(page, "Note", "first", 5, touch)).toEqual(still(5));
    });
  });
}
