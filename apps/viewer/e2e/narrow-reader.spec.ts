import { expect, test, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";

/** On a phone each reader puts its stage on top at full width and its panel below it, and every control
 *  is on the screen. */

const boxOf = async (page: Page, selector: string) => {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible();
  return (await target.boundingBox())!;
};

/** Controls that lie, in part or in full, outside the window or under something else. */
const unreachable = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".topbar :is(a, button), .panes button, .notes-head button, audio")]
    .filter((el) => el.getClientRects().length > 0)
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
    const canvas = ".reader > main";
    await expectStacked(page, canvas, ".reader > .panel");
    const before = await boxOf(page, canvas);
    expect(before.height).toBeGreaterThan(300);

    await page.locator(".note-row").first().click();
    const note = await boxOf(page, ".open-note");
    const after = await boxOf(page, canvas);
    expect(after).toEqual(before);
    expect(note.y).toBeGreaterThanOrEqual(after.y + after.height - 1);
    expect(note.width).toBeGreaterThan(350);
    expect(before.height).toBeGreaterThan(844 * 0.4); // the picture and the words share the height
  });

  test("the panel lands on a clean edge at every note", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").nth(4).click();
    await page.locator(".note-row").first().click();
    /** The panel is at its start, or its first line is the head that stays there. Anything else cuts a line in two. */
    const edge = () => page.locator(".reader > .panel").evaluate((panel) => {
      const top = panel.getBoundingClientRect().top, head = panel.querySelector(".notes-head")!.getBoundingClientRect();
      const open = panel.querySelector("li.open")!.getBoundingClientRect();
      const clean = panel.scrollTop === 0 || Math.abs(head.top - top) < 2;
      return clean && open.top >= head.bottom - 2 && open.top < innerHeight - 100 ? "clean" : JSON.stringify({ scroll: panel.scrollTop, head: head.top - top, open: open.top });
    });
    const next = page.locator(".notes-head .cn-step").last();
    for (const place of ["1 of 3", "2 of 3", "3 of 3"]) {
      await expect(page.locator(".notes-head .cn-pos")).toHaveText(`Note ${place}`);
      await expect.poll(edge, `note ${place}`).toBe("clean");
      if (place !== "3 of 3") await next.click();
    }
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
    expect((await crumbs.boundingBox())!.height, "one line").toBeLessThan(40);
    expect((await bar.boundingBox())!.height, "that line, and one with the pages of the exhibit").toBeLessThan(72);

    await up.click();
    await expect(bar.getByRole("button", { name: "Open another library" })).toBeVisible();
  });

  test("every reading is on the screen in full, without a scroll to the side", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object", { hasText: "f68r" }).click();
    const readings = page.getByRole("radiogroup", { name: "Readings of this source" }).getByRole("radio");
    await expect(readings).toHaveCount(4);
    for (const reading of await readings.all()) {
      const box = (await reading.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
  });

  test("a story keeps its image above the text, and a cited section starts at its first line", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich-reading");
    await expectStacked(page, ".narrative > main", ".narrative > .panel");

    await page.locator(".panes .cn-step").last().click();
    await expect(page.locator(".panes .cn-pos")).toHaveText("Section 2 of 6");
    await expect.poll(async () => {
      const bar = await boxOf(page, ".panes");
      const label = await boxOf(page, '.sections [aria-current="true"]');
      return label.y >= bar.y + bar.height && label.y < 844;
    }).toBe(true);
    await expect(page.locator(".panes .cn-pos")).toHaveText("Section 2 of 6");
  });

  test("a recording shows its player above its transcript", async ({ page }) => {
    await goOffline(page);
    await withRecording(page);
    await page.goto("./#/voynich");
    await openRecording(page);
    await expectStacked(page, ".player audio", ".player > .panel");
  });

  test("a panel hidden on a wide screen comes back on a narrow one", async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("./#/geo-map");
    await page.getByRole("button", { name: "Hide notes" }).click();
    await expect(page.locator(".reader > .panel")).toHaveAttribute("inert");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".reader > .panel")).not.toHaveAttribute("inert");
    await page.locator(".note-row").first().click();
    await expect(page.locator(".open-note")).toBeVisible();
  });
});

test("at 200% zoom on a small laptop the controls beside the panel stay on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await goOffline(page);
  await withRecording(page);
  await page.goto("./#/voynich-reading");
  await boxOf(page, ".narrative > main");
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
    body: `<div style="height: 1500px"></div><iframe src="./#/voynich" width="1100" height="500"></iframe>`,
  }));
  await page.goto("./host.html");
  const viewer = page.frameLocator("iframe");
  // A click by a pointer would scroll the page itself.
  await viewer.locator("button.object", { hasText: "f68r" }).dispatchEvent("click");
  // The column of items goes to the open one, and the panel to the open note: both had a chance to move the page.
  await expect.poll(() => viewer.locator(".item-column").evaluate((el) => el.scrollTop).catch(() => 0)).toBeGreaterThan(0);
  await viewer.locator(".note-row").last().dispatchEvent("click");
  await expect(viewer.locator(".open-note")).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
