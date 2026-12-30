// A library with one exhibit opens that exhibit (ADR-0021), and not a list with one card.
import { expect, test, type Page } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";
import { goOffline, inkOf } from "./offline.js";
import { expectTrueOnPaper } from "./paper.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

const list = (page: Page) => page.locator("a.card");
const story = (page: Page) => page.locator(".narrative");
const up = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link");

/** The published library, with these exhibits only. */
async function only(page: Page, slugs: string[], words: { title?: string; summary?: string }, unlisted: string[] = []) {
  await goOffline(page);
  await page.route("**/published/exhibits.json*", async (route) => {
    const file = await (await route.fetch()).json();
    file.library = { id: file.library.id, ...words };
    file.exhibits = file.exhibits.filter((e: { slug: string }) => [...slugs, ...unlisted].includes(e.slug)).map((e: { slug: string }) => ({ ...e, ...(unlisted.includes(e.slug) ? { unlisted: true } : {}) }));
    await route.fulfill({ json: file });
  });
}

test("in a page of somebody else", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} style="height:700px"></archie-viewer>`);
  await only(page, ["screenshots"], { title: "Archie Library" }, ["voynich"]);
  await page.reload();
  await expect(story(page)).toBeVisible();
  await expect(up(page), "there is no list to go up to").toHaveCount(0);
  await page.evaluate(() => { document.querySelector("archie-viewer")!.target = ""; });
  await expect(list(page)).toHaveCount(0);
  await page.evaluate(() => { document.querySelector("archie-viewer")!.target = "#/no-such-exhibit"; });
  await expect(story(page)).toBeVisible();
  await expect(page.getByText("showing the one it holds instead")).toBeVisible();
});

test("on a site of its own, and Back leaves it", async ({ page }) => {
  await only(page, ["screenshots"], { title: "Archie Library" });
  await page.route("**/before.html", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Before</h1>" }));
  await page.goto("./before.html");
  await page.goto("./");
  await expect(story(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/screenshots\/s\/[^/]+$/);
  await page.getByRole("link", { name: "Items" }).click();
  await expect(page).toHaveURL(/#\/screenshots\/items$/);
  await page.goBack();
  await expect(story(page), "not the list").toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Before" })).toBeVisible();
});

test("on a phone the bar has the name of the exhibit, beside the way to another library", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await only(page, ["screenshots"], { title: "Archie Library" });
  await page.goto("./");
  await expect(page.getByRole("button", { name: "Open another library" })).toBeVisible();
  expect(await page.locator(".bar-title").evaluate((el) => el.scrollWidth - el.clientWidth), "the whole name").toBeLessThanOrEqual(1);
  expect((await page.locator(".topbar").boundingBox())!.height, "two rows").toBeLessThan(72);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("a library that says something of itself still has its page, one step up", async ({ page }) => {
  await only(page, ["screenshots"], { title: "The parish", summary: "Three hundred years of letters." });
  await page.goto("./");
  await expect(story(page)).toBeVisible();
  await up(page).click();
  await expect(page.getByText("Three hundred years of letters.")).toBeVisible();
  await expect(list(page)).toHaveCount(1);
  await page.goBack();
  await expect(story(page)).toBeVisible();
});

test("an exhibit that is hidden from the gallery does not open by itself, but by its link", async ({ page }) => {
  await only(page, [], { title: "Archie Library" }, ["screenshots"]);
  await page.goto("./");
  await expect(page.getByText("No exhibits published yet.")).toBeVisible();
  await expect(story(page)).toHaveCount(0);
  await page.goto("./#/screenshots");
  await expect(story(page)).toBeVisible();
});

for (const [where, open] of [
  ["on a site of its own", async (page: Page) => { await page.goto("./"); }],
  ["in a page of somebody else", async (page: Page) => {
    await openPage(page, `<p style="height:300px">Before</p><archie-viewer ${PUBLISHED} style="display:block;height:700px"></archie-viewer><p style="height:2000px">After</p>`);
  }],
] as const) {
  test(`it is on paper as on the screen, ${where}`, async ({ page }) => {
    await only(page, ["screenshots"], { title: "Archie Library" });
    await open(page);
    await expect(story(page)).toBeVisible();
    await expect.poll(() => inkOf(page.locator(".openseadragon-canvas canvas")), "the picture is drawn").toBeGreaterThan(50);
    await page.getByRole("button", { name: /^Notes/ }).click();
    await page.getByRole("radio", { name: /^Studio/ }).click();
    await expectTrueOnPaper(page);
    await page.emulateMedia({ media: "print" });
    await expect(list(page)).toHaveCount(0);
    await expect(page.locator(".gesture-hint:visible")).toHaveCount(0);
  });
}
