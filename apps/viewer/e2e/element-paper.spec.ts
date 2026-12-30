// <archie-viewer> with a height of its own, in a page that someone prints: the words are on the paper, and not only the bar.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";

const BOX = 'style="height:600px;max-height:600px"';
const embed = (target: string, style = BOX) => `<archie-viewer ${PUBLISHED} target="${target}" ${style}></archie-viewer>`;
const STORY = "#/voynich-reading";

const onPaper = async (page: Page) => {
  // The browser tells the page that it prints. Only Chromium makes a PDF here.
  if (page.context().browser()!.browserType().name() === "chromium") await page.pdf({ format: "A4" });
  else await page.evaluate(() => void dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
};
const box = async (it: Locator) => { const { y, height } = (await it.boundingBox())!; return { top: y, bottom: y + height }; };
/** The boxes around it that a browser cannot break across two sheets, because they scroll, hide or stand by themselves. */
const unbroken = (it: Locator) => it.evaluate((n) => {
  const boxes: string[] = [];
  for (let at: Element | null = n.parentElement; at; at = at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null) {
    const style = getComputedStyle(at);
    if (style.overflowY !== "visible" || style.position === "absolute" || style.containerType === "size") boxes.push(at.className);
  }
  return boxes;
});

test("two of them print whole: a story, and an item with its notes", async ({ page }) => {
  await openPage(page, `${embed(STORY)}<p>Between</p>${embed("#/screenshots/o/o4")}<p>After</p>`);
  const story = page.locator("archie-viewer").first(), item = page.locator("archie-viewer").last();
  const sections = story.locator(".sections > li"), notes = item.locator(".note-row .words");
  await expect(sections).toHaveCount(6);
  await item.getByRole("radio").nth(1).click();
  await expect(notes).toHaveCount(6);
  await expect(story.locator(".sections figure")).toHaveCount(6); // each section has its picture
  await onPaper(page);
  for (const [words, next] of [[sections, "Between"], [notes, "After"]] as const) {
    await expect(words.last()).toBeVisible();
    expect(await unbroken(words.last())).toEqual([]);
    expect((await box(words.last())).bottom).toBeLessThan((await box(page.getByText(next, { exact: true }))).top);
  }
  expect((await box(notes.first())).top).toBeGreaterThan((await box(page.getByText("Between"))).bottom);
  await page.emulateMedia({ media: null });
  await expect.poll(async () => Math.round((await story.boundingBox())!.height)).toBe(600); // the screen is as it was
});

test("where the page cuts the box off, the paper has the address", async ({ page, baseURL }) => {
  await openPage(page, `<div style="height:300px;overflow:hidden">${embed(STORY)}</div>`);
  const viewer = page.locator("archie-viewer"), address = viewer.getByText("On the web:");
  await expect(viewer.locator(".sections > li")).toHaveCount(6);
  await expect(address).toHaveCount(0);
  await onPaper(page);
  await expect(address).toContainText(new URL(`published/viewer.html${STORY}`, baseURL).href);
  expect((await box(address)).bottom).toBeLessThan((await box(page.locator("div").first())).bottom);
  await page.emulateMedia({ media: null });
  await expect(address).toBeHidden();
});

test("a map prints with its credit, whole and not as a list of buttons", async ({ page }) => {
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({
    contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" },
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#8ac"/></svg>',
  }));
  await openPage(page, `${embed("#/geo-map")}<p>After</p>`);
  const viewer = page.locator("archie-viewer"), map = viewer.locator(".archie-canvas"), rows = viewer.locator(".note-row .words");
  await expect(viewer.locator(".scale-cue")).toHaveText(/^Zoom: [a-z]+$/);
  await expect(rows.first()).toBeVisible();
  await onPaper(page);
  const credit = viewer.locator(".map-credit"), [drawn, said] = [await box(map), await box(credit)];
  expect(drawn.bottom - drawn.top).toBeGreaterThan(200);
  expect(said.bottom).toBeLessThanOrEqual(drawn.bottom + 1);
  await expect(credit).toContainText("OpenStreetMap");
  for (const control of [viewer.locator(".scale-cue"), viewer.getByRole("button", { name: "Zoom in" }), viewer.getByRole("alert")]) await expect(control).toBeHidden();
  expect((await box(rows.first())).top).toBeGreaterThanOrEqual(drawn.bottom);
  expect(await unbroken(rows.last())).toEqual([]);
  expect((await box(rows.last())).bottom).toBeLessThan((await box(page.getByText("After"))).top);
});
