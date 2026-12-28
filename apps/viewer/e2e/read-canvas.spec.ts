import { test, expect, type Page } from "@playwright/test";
import { isWholeObjectFor, mediaFragmentOfAnnotation, selectorOf, wholeObjectFlagOf, type W3CAnnotation } from "@render/core";
import { CANVAS, canvasInk, goOffline, openPainted, openPaintedNarrative, screenshotNotes } from "./offline.js";

// The marks are DOM SVG (ADR-0019), so each is a control of the page: what a mouse, a finger, a keyboard and a
// screen reader do with one. What the page says about an OPEN note is in selection.spec.ts.

const MARKS = '[id^="archie-region-"]';
const CARD = ".open-note";
const plain = (text: string) => text.replace(/[*_#>`]/g, "").replace(/\s+/g, " ").trim();

/** Two notes of one object of which the mark of one, the smallest of that object, is inside the mark of the other. */
async function stacked(baseURL: string) {
  const res = await fetch(new URL("published/screenshots/manifest.json", baseURL));
  const manifest = (await res.json()) as { items: Array<{ width: number; height: number; annotations?: Array<{ items: W3CAnnotation[] }> }> };
  for (const canvas of manifest.items) {
    const marks = (canvas.annotations ?? []).flatMap((p) => p.items)
      .filter((a) => selectorOf(a) && !isWholeObjectFor(selectorOf(a), canvas.width, canvas.height, wholeObjectFlagOf(a)))
      .map((a) => ({ ulid: String(a.id).split("/annotations/")[1]!.split("/")[0]!, box: mediaFragmentOfAnnotation(a).box! }))
      .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
    const inner = marks[0];
    const outer = inner && marks.find((m) => m.box.x < inner.box.x && m.box.y < inner.box.y
      && m.box.x + m.box.w > inner.box.x + inner.box.w && m.box.y + m.box.h > inner.box.y + inner.box.h);
    if (outer) return { inner: inner.ulid, outer: outer.ulid };
  }
  throw new Error("no object of `screenshots` has its smallest mark inside another");
}

const noteText = async (baseURL: string, ulid: string) =>
  plain((await screenshotNotes(baseURL)).find((n) => n.ulid === ulid)!.text).slice(0, 25);

/** The smallest mark on the image: its words, and where it is. The hardest to hit, and here inside others. */
const smallestMark = (page: Page) => page.locator(MARKS).evaluateAll((marks) => marks.map((m) => {
  const r = m.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, area: r.width * r.height, words: m.getAttribute("aria-label")!.slice(0, 20) };
}).sort((a, b) => a.area - b.area)[0]!);

/** Open the object with stacked marks, with every note closed and the camera at rest. */
async function openMarked(page: Page, baseURL: string) {
  await goOffline(page);
  await openPainted(page, `screenshots/a/${(await stacked(baseURL)).inner}`);
  await expect(page.locator(CARD)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(CARD)).toHaveCount(0);
  await cameraRests(page);
}

/** Wait until two frames in turn show the marks in one place: the camera has arrived. */
const cameraRests = (page: Page) => page.waitForFunction((sel) => new Promise<boolean>((done) => {
  const at = () => document.querySelector(sel)?.parentElement?.getAttribute("transform") ?? "";
  const before = at();
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done(before !== "" && at() === before))));
}), MARKS);

test("the image and its marks open under a content policy that forbids code from text", async ({ page, baseURL }) => {
  // A site that publishes an exhibit can send this policy. A drawing engine that compiles its shaders with
  // `new Function` shows no picture here.
  await page.route((url) => url.hostname === "localhost", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "script-src 'self' 'unsafe-inline'; object-src 'none'" } });
  });
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { refused: string[] }).refused = []);
    addEventListener("securitypolicyviolation", (e) => seen.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  await openPainted(page, `screenshots/a/${(await stacked(baseURL!)).inner}`);
  expect(await page.evaluate(() => (window as unknown as { refused: string[] }).refused)).toEqual([]);
  await expect(page.locator(MARKS).first()).toBeVisible();
});

test("of the marks under one click the smallest opens, whichever note was open", async ({ page, baseURL }) => {
  const { outer } = await stacked(baseURL!);
  await goOffline(page);
  await openPainted(page, `screenshots/a/${outer}`);
  await expect(page.locator(CARD)).toContainText(await noteText(baseURL!, outer));
  await cameraRests(page);
  const at = await smallestMark(page);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(CARD)).toContainText(at.words);
});

test("a drag that starts on a mark moves the image and opens nothing", async ({ page, baseURL }) => {
  await openMarked(page, baseURL!);
  const { x, y } = await smallestMark(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x - i * 10, y - i * 5);
  await page.mouse.up();
  await expect.poll(async () => (await smallestMark(page)).x, { message: "the image did not follow the drag" }).toBeLessThan(x - 40);
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("the keyboard reaches one mark with Tab, the others with the arrows, and Enter opens a note and Escape comes back", async ({ page, baseURL }) => {
  await openMarked(page, baseURL!);
  const marks = page.locator(MARKS);
  const count = await marks.count();
  expect(count, "the arrows need two marks").toBeGreaterThan(1);
  await expect(page.locator(`${MARKS}[tabindex="0"]`)).toHaveCount(1);
  await page.locator(CANVAS).first().focus();
  await page.keyboard.press("Tab");
  await expect(marks.first()).toBeFocused();
  await expect(page.locator(".archie-mark-focus")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(marks.nth(1)).toBeFocused();
  const name = (await marks.nth(1).getAttribute("aria-label"))!;
  await page.keyboard.press("Enter");
  await expect(page.locator(CARD)).toContainText(name.slice(0, 20));
  await page.keyboard.press("Escape");
  await expect(page.locator(CARD)).toHaveCount(0);
  await expect(marks.nth(1), "the keyboard is back at the mark it came from").toBeFocused();
});

test("a screen reader finds every mark in the image as a button with the words of its note", async ({ page, baseURL }) => {
  await openMarked(page, baseURL!);
  const names = await page.locator(MARKS).evaluateAll((marks) => marks.map((m) => m.getAttribute("aria-label")).sort());
  expect(names.length).toBeGreaterThan(0);
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: CANVAS });
  const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId, role: "button" });
  expect(nodes.filter((n) => !n.ignored).map((n) => n.name?.value).sort()).toEqual(names);
});

test("one image after another leaves nothing of the image before", async ({ page }) => {
  await goOffline(page);
  await openPaintedNarrative(page);
  const cdp = await page.context().newCDPSession(page);
  const sections = page.locator(".sections h2 button");
  const held = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number };
  };
  let at = 1;
  const step = async (n: number) => {
    for (const end = at + n; at < end; at++) {
      await sections.nth(at).click();
      await expect(sections.nth(at)).toHaveAttribute("aria-current", "true");
      await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);
    }
  };
  await step(3);
  const early = await held();
  await step(8);
  const late = await held();
  await expect(page.locator(".openseadragon-container:not(.navigator *, .navigator)")).toHaveCount(1); // the small map has one of its own
  // The pages differ in their number of notes. An image that stays adds about 60 listeners each time.
  expect(late.jsEventListeners - early.jsEventListeners, `${early.jsEventListeners} -> ${late.jsEventListeners} listeners`).toBeLessThan(150);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a finger opens the note of the mark under it", async ({ page, baseURL }) => {
    await openMarked(page, baseURL!);
    const at = await smallestMark(page);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator(CARD)).toContainText(at.words);
  });
});
