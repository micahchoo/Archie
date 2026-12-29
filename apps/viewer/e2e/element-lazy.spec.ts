// <archie-viewer loading="lazy">: the library opens when the visitor comes near. Without the attribute nothing waits.
import { expect, test, type Page } from "@playwright/test";
import { openPage, PUBLISHED, publishedZip } from "./element.js";

const FAR = '<p>Before <a href="#x">a link</a></p><div style="height:4000px"></div>';
const LAZY = `<archie-viewer loading="lazy" ${PUBLISHED}></archie-viewer>`;
const viewer = (page: Page) => page.locator("archie-viewer");
const cards = (page: Page) => viewer(page).locator("a.card");
const button = (page: Page) => viewer(page).getByRole("button", { name: "Open this library" });
const comeNear = (page: Page) => viewer(page).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight - 400));

/** What the page asked of the library. */
function asksOf(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/viewer/published/")) asked.push(r.url()); });
  return asked;
}
/** The element is there and waits. The wait is long enough for a request that should not be. */
async function waits(page: Page, asked: string[]): Promise<void> {
  await expect(button(page)).toBeAttached();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
}

test("without the attribute a viewer far down opens with the page", async ({ page }) => {
  await openPage(page, `${FAR}<archie-viewer ${PUBLISHED}></archie-viewer>`);
  await expect(cards(page)).toHaveCount(6);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("it asks for nothing until the visitor is near, and opens before it is seen", async ({ page }) => {
  const asked = asksOf(page);
  const log = await openPage(page, FAR + LAZY);
  await waits(page, asked);
  await comeNear(page);
  await expect(cards(page)).toHaveCount(6);
  await expect(viewer(page)).not.toBeInViewport();
  await expect(button(page)).toHaveCount(0);
  expect(log.errors).toEqual([]);
});

test("in a box of the page that scrolls, it opens when it is near the edge of the box", async ({ page }) => {
  const asked = asksOf(page);
  await openPage(page, `<div id="box" style="height:400px;overflow:auto"><div style="height:4000px"></div>${LAZY}</div>`);
  await waits(page, asked);
  await page.locator("#box").evaluate((box) => { box.scrollTop = 4000 - 400 - 300; }); // 300 px below the edge
  await expect(cards(page)).toHaveCount(6);
});

test("where nothing can wait, it opens at once", async ({ page }) => {
  await openPage(page, `${FAR}<archie-viewer loading="lazy"></archie-viewer>`);
  await expect(viewer(page).getByRole("button", { name: /open a library/i })).toBeAttached(); // no `src`
  await openPage(page, `${FAR}<archie-viewer loading="lazy" whole-page ${PUBLISHED}></archie-viewer>`, { at: "whole.html" });
  await expect(cards(page)).toHaveCount(6);
  await page.addInitScript(() => { delete (window as Partial<Window & typeof globalThis>).IntersectionObserver; });
  const log = await openPage(page, FAR + LAZY, { at: "old-browser.html" });
  await expect(cards(page)).toHaveCount(6);
  expect(log.errors).toEqual([]);
});

test("a file from the page opens at once, and the src never does", async ({ page }) => {
  const asked = asksOf(page);
  await openPage(page, FAR + LAZY);
  await waits(page, asked);
  const bytes = [...await publishedZip((path) => /^[^/]*$/.test(path))];
  await viewer(page).evaluate((el: HTMLElementTagNameMap["archie-viewer"], bytes) => el.openFile(new Blob([new Uint8Array(bytes)])), bytes);
  await expect(cards(page).first()).toBeAttached();
  await viewer(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
});

test("a question of the page begins to open it", async ({ page }) => {
  const asked = asksOf(page);
  await openPage(page, `${FAR}<archie-viewer loading="lazy" ${PUBLISHED} target="#/voynich/o/ex-voynich.o2"></archie-viewer>`);
  await waits(page, asked);
  const state = () => viewer(page).evaluate((el: HTMLElementTagNameMap["archie-viewer"]) => el.currentContentState());
  expect(await state()).toBeNull();
  await expect.poll(state).not.toBeNull();
});

test("what the page changes while it waits counts, and it opens when it need not wait any more", async ({ page }) => {
  const asked = asksOf(page);
  await openPage(page, FAR + LAZY);
  await waits(page, asked);
  await viewer(page).evaluate((el) => { el.setAttribute("target", "#/voynich"); el.setAttribute("offline", ""); el.removeAttribute("offline"); });
  await waits(page, asked);
  await viewer(page).evaluate((el) => el.removeAttribute("loading"));
  await expect(viewer(page).getByRole("heading", { level: 1, name: "Pages of the Voynich Manuscript" })).toBeAttached();
});

test("one that left the page while it waited asks for nothing, and waits again when it comes back", async ({ page }) => {
  const asked = asksOf(page);
  await openPage(page, FAR + LAZY);
  await waits(page, asked);
  await page.evaluate(() => { window.el = document.querySelector("archie-viewer")!; window.el.remove(); window.scrollTo(0, 9999); });
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await page.evaluate(() => { window.scrollTo(0, 0); document.body.append(window.el); });
  await waits(page, asked);
  await comeNear(page);
  await expect(cards(page)).toHaveCount(6);
});

test("the Tab key reaches it, and then goes on into the library", async ({ page }) => {
  await openPage(page, `${FAR}${LAZY}<p><a href="#y">After</a></p>`);
  await page.getByRole("link", { name: "a link" }).focus();
  await page.keyboard.press("Tab");
  await expect(cards(page)).toHaveCount(6); // the browser scrolled to it
  expect(await page.evaluate(() => document.activeElement!.localName)).toBe("archie-viewer");
  await page.keyboard.press("Tab");
  const at = await page.evaluate(() => { const at = window.document.activeElement!.shadowRoot?.activeElement; return at && `${at.localName}.${at.className}`; });
  expect(at).toMatch(/^(a|button|input|select)\./); // which one is first depends on what has loaded
});

test("a click on its button opens it, for a screen reader that does not scroll", async ({ page }) => {
  await openPage(page, FAR + LAZY);
  await button(page).evaluate((b: HTMLElement) => b.click());
  await expect(cards(page)).toHaveCount(6);
});

test("on paper it says where the library is", async ({ page, baseURL }) => {
  await openPage(page, `${FAR}<archie-viewer loading="lazy" ${PUBLISHED} target="#/voynich"></archie-viewer>`);
  const words = viewer(page).getByText("This library was not open when the page was printed.");
  await expect(words).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(words).toBeVisible();
  await expect(words).toContainText(`${new URL("published/viewer.html#/voynich", baseURL).href}`);
  await expect(button(page)).toBeHidden();
});
