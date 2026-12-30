// <archie-viewer> in a page that scrolls. The wheel and one finger belong to the page, as with Google Maps
// (`gestureHandling: "cooperative"`); in the reader's own window they belong to the picture.
import { expect, test, type Page } from "@playwright/test";
import { fingers } from "../../studio/e2e/fingers.js";
import { openPage, PUBLISHED } from "./element.js";
import { goOffline, inkOf } from "./offline.js";

const PICTURE = 'target="#/screenshots/o/o2"', STORY = 'target="#/screenshots"';
const TALL = '<p style="height:300px">Before</p>', AFTER = '<p style="height:2000px">After</p>';
const embed = (attributes: string, style = "height:500px") => `<archie-viewer ${PUBLISHED} ${attributes} style="display:block;${style}"></archie-viewer>`;

const stage = (page: Page) => page.locator(".openseadragon-container").first();
const hint = (page: Page) => page.locator(".gesture-hint.shown");
const zoom = async (page: Page) => parseFloat((await page.locator(".scale-cue").textContent())!.replace("Zoom ", ""));
const scrolled = (page: Page) => page.evaluate(() => scrollY);
const drawn = (page: Page) => page.locator(".openseadragon-canvas canvas").first();
/** What the picture's frame shows: another view of the picture is another number. */
const camera = (page: Page) => drawn(page).evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum = (sum * 31 + data[i]! + data[i + 1]! * 256) % 1_000_003;
  return sum;
});

async function ready(page: Page): Promise<[number, number]> {
  await expect.poll(() => inkOf(drawn(page)), "the picture is drawn").toBeGreaterThan(50);
  await stage(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600); // the camera arrives at its place
  const box = (await stage(page).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

for (const [name, target] of [["an item", PICTURE], ["a story", STORY]] as const) {
  test(`${name}: the wheel moves the page, and Ctrl and the wheel the picture`, async ({ page }) => {
    await openPage(page, TALL + embed(target) + AFTER);
    const at = await ready(page), before = await camera(page), top = await scrolled(page);
    await page.mouse.move(...at);
    for (let n = 0; n < 4; n++) await page.mouse.wheel(0, 40); // quick ones too: OpenSeadragon leaves some of those out
    await expect.poll(() => scrolled(page)).toBe(top + 160);
    await expect(hint(page)).toHaveText(/^To zoom, (hold Ctrl|press ⌘) and scroll$/);
    expect(await camera(page)).toEqual(before);
    await expect(hint(page), "and it goes away").toHaveCount(0);

    const was = await zoom(page), here = await scrolled(page);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect.poll(() => zoom(page)).toBeGreaterThan(was);
    expect(await scrolled(page)).toBe(here);
    await expect(hint(page)).toHaveCount(0);

    await page.waitForTimeout(600);
    const still = await camera(page), box = (await stage(page).boundingBox())!, from = [box.x + 20, box.y + 200] as const;
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 60, from[1] + 30, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => camera(page), "a mouse drags the picture").not.toEqual(still);
  });
}

test.describe("with fingers", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.skip(({ browserName }) => browserName === "firefox", "Playwright has no phone in Firefox");
  test("one moves the page, and two the picture", async ({ page }) => {
    await openPage(page, TALL + embed(PICTURE) + AFTER);
    const [x, y] = await ready(page), { drag, spread } = await fingers(page);
    const before = await camera(page), top = await scrolled(page);
    await drag([x, y], [x, y - 120]);
    expect(await scrolled(page)).toBeGreaterThan(top + 60);
    expect(await camera(page)).toEqual(before);
    await expect(hint(page)).toHaveText("Use two fingers to move the picture");
    await expect(hint(page)).toHaveCount(0);

    const here = await scrolled(page), box = (await stage(page).boundingBox())!, was = await zoom(page);
    await spread([box.x + box.width / 2, box.y + box.height / 2]);
    await expect.poll(() => zoom(page)).toBeGreaterThan(was);
    expect(await scrolled(page)).toBe(here);
    await expect(hint(page)).toHaveCount(0);

    const near = await zoom(page);
    await page.getByRole("button", { name: "Zoom out" }).tap();
    await expect.poll(() => zoom(page), "the buttons stay").toBeLessThan(near);
  });

  test("in the reader's own window one finger moves the picture", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/screenshots/o/o2");
    const [x, y] = await ready(page), { drag } = await fingers(page), before = await camera(page);
    await drag([x, y], [x + 40, y - 60]);
    await expect.poll(() => camera(page)).not.toEqual(before);
    await expect(hint(page)).toHaveCount(0);
  });
});

test("a link with a reading opens it, and the page scrolls past its marks", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/o/o4");
  await page.getByRole("radio", { name: /^Studio/ }).click();
  await expect(page).toHaveURL(/\?reading=/);
  const target = new URL(page.url()).hash, notes = await page.locator(".note-row .words").allTextContents();

  await openPage(page, `${TALL}${embed(`target="${target}"`)}${AFTER}`);
  const chosen = page.getByRole("radio", { checked: true });
  await expect(chosen).toHaveText(/^Studio/);
  await expect(page.locator(".note-row .words")).toHaveText(notes);
  const at = await ready(page), marks = await page.locator("[id^=archie-region-]").count(), top = await scrolled(page), before = await camera(page);
  expect(marks).toBeGreaterThan(1);
  await page.mouse.move(...at);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => scrolled(page)).toBe(top + 120);
  await expect(hint(page)).toBeVisible();
  expect(await camera(page)).toEqual(before);
  await expect(chosen).toHaveText(/^Studio/);
  await expect(page.locator("[id^=archie-region-]")).toHaveCount(marks);
  // The page's own address has nothing of the reader's.
  expect(new URL(page.url()).hash).toBe("");
});

const wheel = async (page: Page) => {
  const at = await ready(page), was = await zoom(page);
  await page.mouse.move(...at);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(700);
  return await zoom(page) > was ? "picture" : "page";
};

const FILLS = "position:absolute;inset:0;height:100vh";
for (const [name, body, whose] of [
  ["the page has nothing to scroll to", embed(PICTURE), "picture"],
  ["it fills its window", `<style>body{margin:0}</style>${embed(PICTURE, "height:100vh")}`, "picture"],
  ["only the margins of the page are outside of it", embed(PICTURE, "height:100vh"), "picture"],
  ["it fills its window, and words come after it", `<style>body{margin:0}</style>${embed(PICTURE, "height:100vh")}${AFTER}`, "page"],
  ["it lies over the page", `${AFTER}<div style="position:fixed;inset:0">${embed(PICTURE, "height:100%")}</div>`, "picture"],
  ["a box of the page scrolls", `<div style="${FILLS};overflow:auto">${embed(PICTURE)}${AFTER}</div>`, "page"],
  ["the page asks for the picture", embed(`${PICTURE} gesture-handling="greedy"`) + AFTER, "picture"],
  ["the page asks for itself", embed(`${PICTURE} gesture-handling="cooperative"`), "page"],
] as const) {
  test(`the wheel is the ${whose}'s when ${name}`, async ({ page }) => {
    await openPage(page, body);
    expect(await wheel(page)).toBe(whose);
  });
}

test("in full screen the wheel is the picture's", async ({ page }) => {
  await openPage(page, `<button onclick="document.querySelector('archie-viewer').requestFullscreen()">Full</button>${embed(PICTURE)}${AFTER}`);
  expect(await wheel(page)).toBe("page");
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole("button", { name: "Full", exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  expect(await wheel(page)).toBe("picture");
});

test("a reader in an iframe leaves the wheel to the page around it", async ({ page }) => {
  await goOffline(page);
  await page.route("**/around.html", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><iframe src="/viewer/#/screenshots/o/o2" style="width:900px;height:500px"></iframe>${AFTER}` }));
  await page.goto("./around.html");
  const inside = page.frameLocator("iframe");
  await expect.poll(() => inkOf(inside.locator(".openseadragon-canvas canvas")), "the picture is drawn").toBeGreaterThan(50);
  await page.waitForTimeout(600);
  await page.mouse.move(300, 250);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => scrolled(page)).toBe(100);
});
