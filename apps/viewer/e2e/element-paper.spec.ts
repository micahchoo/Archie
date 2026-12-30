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
