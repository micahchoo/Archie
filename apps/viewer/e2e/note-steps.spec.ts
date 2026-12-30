import { expect, test, type Page } from "@playwright/test";
import { goOffline, openFirstNote, openPainted } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** On the item page the notes come first, and an open note leads to the others: the next one in the list, and
 *  what another reading says about the same place. */

/** Adds three notes to an image of `screenshots` (its images are local, so its canvas is real): one general and
 *  one of the reading "power" on the place of the note of the reading "studio" that says "Drag an item", and a
 *  general note elsewhere. */
async function withNotesOnOnePlace(page: Page): Promise<void> {
  await goOffline(page);
  await page.route(/screenshots\/manifest\.json/, async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    // One page for the general notes, and one for each reading.
    type Layer = { id: string; items: { id: string; target: { selector: { value: string } } }[] };
    const layers: Layer[] = manifest.items.find((c: { id: string }) => c.id.endsWith("/canvas/o3")).annotations;
    const layer = (name: string) => layers.find((l) => l.id.endsWith(`/${name}.json`))!.items;
    const model = layer("annotations-studio").find((n) => JSON.stringify(n).includes("Drag an item"))!;
    const place = /xywh=([\d.]+),([\d.]+),([\d.]+),([\d.]+)/.exec(model.target.selector.value)!.slice(1).map(Number);
    const add = (last: string, text: string, reading: string | null, xywh: number[]) => {
      layer(reading ? `annotations-${reading}` : "annotations").push({
        ...model, ...{ "archie:reading": reading ?? undefined },
        id: model.id.replace(/annotations\/[^/]+/, `annotations/01KWT0S7NJ8SWVMNNV8P8405${last}`),
        ...{ body: [{ type: "TextualBody", purpose: "commenting", value: text }] },
        target: { ...model.target, selector: { ...model.target.selector, value: `xywh=pixel:${xywh.join(",")}` } },
      });
    };
    add("Z1", "General words on the plate", null, place);
    add("Z2", "Power words on the plate", "power", [place[0]! + 1, place[1]! + 1, place[2]!, place[3]!]);
    add("Z3", "General words elsewhere", null, [1200, 700, 60, 60]);
    await route.fulfill({ response, json: manifest });
  });
}

test("a change of reading stays at the open note's place, and does not close a general note", async ({ page }) => {
  await withNotesOnOnePlace(page);
  await openPainted(page, "screenshots/o/o3");
  const card = page.locator(".reader .panel li.open");
  const steps = page.getByRole("navigation", { name: "Notes on this item" });
  const read = (name: RegExp) => page.getByRole("radio", { name }).click();
  await page.getByRole("list", { name: "Notes on this item" }).getByRole("button", { name: "General words on the plate" }).click();
  await expect(card).toContainText("General words on the plate");

  await read(/^Power/);
  await expect(card).toContainText("Power words on the plate");
  await read(/^Studio/);
  await expect(card).toContainText("Drag an item");
  await read(/^General notes/);
  await expect(card).toContainText("General words on the plate");

  // The other general note: this reading says nothing about its place, so it stays. Next still works from it,
  // which a card about to close would not allow.
  await steps.getByRole("button", { name: /^Next note: / }).click();
  await expect(card).toContainText("General words elsewhere");
  await read(/^Power/);
  await expect(card).toContainText("Note 4 of 4");
  await steps.getByRole("button", { name: /^Previous note: / }).click();
  await expect(card).toContainText("General words on the plate");

  // A note that stayed open through a change of reading closes like any other, by a click beside its mark.
  await steps.getByRole("button", { name: /^Next note: / }).click();
  await expect(card).toContainText("General words elsewhere");
  await read(/^General notes/);
  await expect(card).toContainText("General words elsewhere");
  await page.waitForTimeout(500); // the annotator reports its dropped selection late, and shows no sign of it
  const image = (await page.locator(".reader main").boundingBox())!;
  await page.mouse.click(image.x + 25, image.y + 25);
  await expect(card).toHaveCount(0);
});

test("one press compares two readings: both texts about one place, one under the other", async ({ page }) => {
  await withNotesOnOnePlace(page);
  await openPainted(page, "screenshots/o/o3");
  const compare = page.locator(".compare");
  await expect(compare).toHaveText("Compare two readings");
  await compare.click();
  const open = page.locator(".panel li.open");
  await expect(open).toHaveCount(2);
  await expect(open.nth(0)).toContainText("Drag an item");
  await expect(open.nth(1)).toContainText("Power words on the plate");
  for (const n of [0, 1]) await expect(open.nth(n).locator(".note-body")).toBeInViewport();
  await expect(page.getByLabel("First reading")).toHaveValue("studio");
  await expect(page.getByLabel("Second reading")).toHaveValue("power");

  // The next place is not the other note of this one.
  await page.getByRole("navigation", { name: "Notes on this item" }).getByRole("button", { name: /^Next note: / }).click();
  await expect(open).toHaveCount(1);
  await expect(compare).toHaveText("Stop comparing");
  await compare.click();
  await expect(page.getByRole("radio", { checked: true })).toHaveText(/^Studio/);

  // Back leaves nothing of it over the page of the items.
  await compare.click();
  await expect(open).toHaveCount(2);
  await page.goto("./#/screenshots/items");
  await expect(page.locator(".object").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Next stays under the pointer while the notes differ in length", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("radio").nth(1).click();
  await page.locator(".note-row").first().click();
  const next = page.locator(".notes-head .cn-step").last();
  const position = page.locator(".notes-head .cn-pos");
  await expect(position).toHaveText("Note 1 of 6");
  const at = (await next.boundingBox())!;
  for (let n = 2; n <= 6; n++) {
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(position).toHaveText(`Note ${n} of 6`);
  }
  await expect(next).toBeDisabled();
  await page.keyboard.press("Escape"); // the button that reached the end still has the keyboard
  await expect(page.locator(".open-note")).toHaveCount(0);
});

test("a panel hidden in one exhibit is there in the next, and a named button brings it back", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/geo-map");
  await page.getByRole("button", { name: "Hide notes" }).click();
  const panel = page.locator(".reader .panel");
  await expect(panel).toHaveAttribute("inert");
  await page.goto("./#/voynich-rosettes");
  await expect(page.getByRole("heading", { name: /^f85v/ })).toBeVisible();
  await expect(panel).not.toHaveAttribute("inert");
  await page.goto("./#/geo-map");
  await page.locator(".topbar").getByRole("button", { name: "Show notes" }).press("Enter");
  await expect(panel).not.toHaveAttribute("inert");
  await expect(panel).toBeFocused();
});

test("a recording shows its first lines on arrival", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await goOffline(page);
  await withRecording(page);
  await page.goto("./#/voynich");
  await page.locator(".object", { hasText: "Kryptogramm" }).click();
  const line = page.locator(".note-row").first();
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(900);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the steps of an open note are on the screen, however long the note is", async ({ page }) => {
    await openFirstNote(page);
    const steps = page.getByRole("navigation", { name: "Notes on this item" });
    await expect(steps).toBeInViewport({ ratio: 1 });
    await page.locator(".panel").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(steps).toBeInViewport({ ratio: 1 });
    await steps.getByRole("button", { name: /^Next note: / }).click();
    await expect(steps).toContainText("Note 2 of 2");
  });
});

test("an open note can be read in a very short window", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 }); // 1280 x 720 at 200% zoom
  await openFirstNote(page);
  const body = page.locator(".open-note .note-body");
  const room = await body.evaluate((el) => Math.min(innerHeight, el.getBoundingClientRect().bottom) - el.getBoundingClientRect().top);
  expect(room).toBeGreaterThan(80); // four lines before any scroll
  await body.hover();
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => body.evaluate((el) => el.getBoundingClientRect().bottom - innerHeight)).toBeLessThan(1);
});
