import { expect, test, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

/** On a phone each reader puts its stage on top at full width and its panel below it, and every control
 *  is on the screen. A list that scrolls sideways (readings, item strip) is measured by its frame. */

const boxOf = async (page: Page, selector: string) => {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  return (await target.boundingBox())!;
};

/** Controls that lie, in part or in full, outside the window or under something else. */
const unreachable = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".canvas-dock button, .media-dock button, .chrome-dock button, audio")]
    .filter((el) => el.getClientRects().length > 0 && !el.closest(".opts, .strip"))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || !el.contains(top);
    })
    .map((el) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName));

/** The loading veil lies over the player until the file's metadata arrives. */
async function openRecording(page: Page) {
  await page.locator("button.object", { hasText: "Kryptogramm" }).click();
  await expect(page.locator(".player audio")).toBeVisible();
  await expect(page.locator(".media-loading")).toHaveCount(0);
}

async function expectStacked(page: Page, stage: string, panel: string) {
  const width = page.viewportSize()!.width;
  await expect.poll(async () => (await boxOf(page, stage)).width).toBeGreaterThan(width * 0.8);
  const top = await boxOf(page, stage);
  const below = await boxOf(page, panel);
  expect(below.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
  expect(below.width).toBe(width);
  await expect(page.getByRole("separator")).toHaveCount(0);
  expect(await unreachable(page)).toEqual([]);
}

test.describe("the readers on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("an image is as wide as the screen, and an open note does not cover or shrink it", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").first().click();
    const canvas = ".reader .stage > main";
    await expectStacked(page, canvas, ".reader > aside");
    const before = await boxOf(page, canvas);
    expect(before.height).toBeGreaterThan(300);
    // The credit line has a `.stacked` of its own: its button stays beside the text, not below it.
    const credit = await boxOf(page, ".reader .credit .lines");
    expect((await boxOf(page, ".reader .credit .info")).y).toBeLessThan(credit.y + credit.height / 2);

    await page.locator(".reader > aside li button").first().click();
    const note = await boxOf(page, ".note-pop");
    const after = await boxOf(page, canvas);
    expect(after).toEqual(before);
    expect(note.y).toBeGreaterThanOrEqual(after.y + after.height - 1);
    expect(note.width).toBe(390);
  });

  test("the bar keeps the way up on one line, and a long name does not cover it", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/geo-map");
    const bar = page.locator(".topbar");
    const crumbs = bar.getByRole("navigation", { name: "Breadcrumb" });
    const up = crumbs.getByRole("link").first();
    await expect(up).toBeVisible();
    // Where the letters are, which is not where the boxes are: letters can leave a box that does not cut them.
    const letters = await crumbs.evaluate((nav) => [...nav.children].filter((el) => el.getClientRects().length > 0).map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const box = getComputedStyle(el).overflowX === "hidden" ? el.getBoundingClientRect() : text;
      return { left: text.left, right: Math.min(text.right, box.right) };
    }));
    letters.slice(1).forEach((word, i) => expect(word.left).toBeGreaterThanOrEqual(letters[i]!.right));
    expect(letters.at(-1)!.right).toBeLessThanOrEqual(390);
    await expect(crumbs.locator("[aria-current=page]")).toHaveText(/^World map/);
    await expect(crumbs.getByRole("link")).toHaveCount(1);
    expect((await up.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    expect((await bar.boundingBox())!.height).toBeLessThan(64);

    await up.click();
    await expect(bar.getByRole("button", { name: "Open another library" })).toBeVisible();
  });

  test("the readings row shows that it goes on, and keeps the chosen reading in view", async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto("./#/voynich");
    await page.locator("button.object", { hasText: "f68r" }).click();
    const row = page.getByRole("radiogroup", { name: "Readings of this source" });
    // On a wide screen every reading is there in full, so nothing fades.
    await expect(row.getByRole("radio")).toHaveCount(4);
    await expect(row.getByRole("radio").last()).toBeInViewport({ ratio: 1 });
    await expect(row).not.toHaveClass(/more-/);

    await row.getByRole("radio").last().click();
    await page.getByRole("button", { name: "Enter reading →", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const chosen = row.getByRole("radio", { checked: true });
    await expect(chosen).toHaveText(/^Natural-language reading/);
    // Its name starts inside the row. The end can be cut: this name is wider than a phone leaves for the row.
    await expect.poll(() => chosen.evaluate((el) => {
      const at = el.getBoundingClientRect().left - el.parentElement!.getBoundingClientRect().left;
      return at >= 0 && at < 40;
    })).toBe(true);
    await expect(row).toHaveClass(/more-before/);

    await row.evaluate((el) => el.scrollTo({ left: 0 }));
    await expect(row).toHaveClass(/more-after/);
    await expect(row).not.toHaveClass(/more-before/);
  });

  test("a story keeps its image above the text, and a cited section starts at its first line", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich-reading");
    await expectStacked(page, ".narrative .stage > main", ".narrative > aside");

    await page.locator(".canvas-nav .cn-step").last().click();
    await expect(page.locator(".canvas-nav .cn-pos")).toHaveText("Section 2 of 6");
    await expect.poll(async () => {
      const bar = await boxOf(page, ".pane-toggle");
      const label = await boxOf(page, ".sections button.active .beat-pos");
      return label.y >= bar.y + bar.height && label.y < 844;
    }).toBe(true);
    await expect(page.locator(".canvas-nav .cn-pos")).toHaveText("Section 2 of 6");
  });

  test("a recording shows its player above its transcript", async ({ page }) => {
    await goOffline(page);
    await withRecording(page);
    await page.goto("./#/voynich");
    await openRecording(page);
    await expectStacked(page, ".player audio", ".player > aside");
  });

  test("a panel hidden on a wide screen comes back on a narrow one", async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("./#/geo-map");
    await page.getByRole("button", { name: "Hide notes" }).click();
    await expect(page.locator(".reader > aside")).toHaveAttribute("inert");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".reader > aside")).not.toHaveAttribute("inert");
    await page.locator(".reader > aside li button").first().click();
    await expect(page.locator(".note-pop")).toBeVisible();
  });
});

test("at 200% zoom on a small laptop the controls beside the panel stay on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await goOffline(page);
  await withRecording(page);
  await page.goto("./#/voynich-reading");
  await boxOf(page, ".narrative .stage > main");
  expect(await unreachable(page)).toEqual([]);
  await page.goto("./#/voynich");
  await openRecording(page);
  await expect(page.locator(".timeline")).toBeVisible();
  await expect.poll(() => unreachable(page)).toEqual([]); // the player opens before its layout is final
});

test("opening an image does not scroll a page that shows the Viewer in a frame", async ({ page }) => {
  await goOffline(page);
  await page.route("**/host.html", (route) => route.fulfill({
    contentType: "text/html",
    body: `<div style="height: 1500px"></div><iframe src="./#/voynich" width="1000" height="700"></iframe>`,
  }));
  await page.goto("./host.html");
  const viewer = page.frameLocator("iframe");
  // A click by a pointer would scroll the page itself.
  await viewer.locator("button.object", { hasText: "f68r" }).dispatchEvent("click");
  const row = viewer.getByRole("radiogroup", { name: "Readings of this source" });
  await expect(row).toHaveCount(1);
  await row.getByRole("radio").last().dispatchEvent("click");
  await viewer.getByRole("button", { name: "Enter reading →", exact: true }).dispatchEvent("click");
  // The row has scrolled to the chosen reading, so the page had its chance to move.
  await page.locator("iframe").evaluate((el) => { el.style.width = "390px"; });
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
