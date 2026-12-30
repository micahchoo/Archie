// The cover that the author chose (ADR-0036), where visitors meet it: the gallery of the Viewer, an embed, and paper.
import { expect, test, type Page } from "@playwright/test";
import { asExhibitId, asLibraryId, asObjectId } from "@render/core";
import { openPage, PUBLISHED } from "./element.js";
import { serveLibrary } from "./library-site.js";

const image = (colour: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="${colour}"/></svg>`);
const item = (id: string) => ({ id: asObjectId(id), label: id, source: `/assets/${id}.svg`, width: 80, height: 60 });

/** Two dresses. The second one is the cover. `lost`: the pictures that do not come. */
async function dresses(page: Page, lost = /^$/) {
  const objects = [item("first"), item("chosen")];
  await serveLibrary(page, { id: asLibraryId("l"), title: "Dresses", exhibits: [{ id: asExhibitId("d"), slug: "dresses", title: "Dresses of 1920", objects, coverItem: "chosen" }, { id: asExhibitId("e"), slug: "hats", title: "Hats", objects: [item("first")] }] },
    [], { "first.svg": image("red"), "chosen.svg": image("blue") });
  await page.route(/\/dresses\/assets\//, (route) => (lost.test(route.request().url()) ? route.abort() : route.fallback()));
}
const card = (page: Page) => page.locator('a.card[href$="#/dresses"]');
const drawn = (page: Page) => card(page).locator("img").evaluate((img: HTMLImageElement) => (img.complete && img.naturalWidth > 0 ? img.src : ""));

test("the Viewer's gallery has the chosen picture", async ({ page }) => {
  await dresses(page);
  await page.goto("./#/");
  await expect.poll(() => drawn(page)).toMatch(/\/dresses\/assets\/chosen\.svg$/);
});

test("so has the gallery of an embed, also on paper", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} style="height:300px"></archie-viewer>`);
  await dresses(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toMatch(/\/dresses\/assets\/chosen\.svg$/);
  await page.emulateMedia({ media: "print" });
  await expect(card(page).locator("img")).toBeVisible();
});

for (const [what, lost, src] of [["the chosen picture", /chosen/, /first\.svg$/], ["any picture", /./, null]] as const)
  test(`where ${what} does not come, the card has ${src ? "the first one" : "the title"}`, async ({ page }) => {
    await openPage(page, `<archie-viewer ${PUBLISHED}></archie-viewer>`);
    await dresses(page, lost);
    await page.reload();
    if (src) await expect.poll(() => drawn(page)).toMatch(src);
    else {
      await expect(card(page).locator("img")).toHaveCount(0);
      await expect(card(page).locator(".cover-fallback")).toHaveText("Dresses of 1920");
    }
  });

test("a map that is the cover has its own picture there: the whole world", async ({ page }) => {
  const at = "https://tiles.test/{z}/{x}/{y}.png";
  await page.route("https://tiles.test/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: image("green") }));
  const map = { id: asObjectId("map"), label: "map", source: at, width: 256, height: 256, tileSource: { kind: "xyz" as const, template: at } };
  await serveLibrary(page, { id: asLibraryId("l"), title: "Dresses", exhibits: [{ id: asExhibitId("d"), slug: "dresses", title: "Dresses of 1920", objects: [item("first"), map], coverItem: "map" }, { id: asExhibitId("e"), slug: "hats", title: "Hats", objects: [item("first")] }] },
    [], { "first.svg": image("red") });
  await page.goto("./#/");
  await expect.poll(() => drawn(page)).toBe("https://tiles.test/0/0/0.png");
});
