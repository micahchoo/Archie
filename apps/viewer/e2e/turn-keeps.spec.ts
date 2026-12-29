import { expect, test, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";
import { withRecording } from "./media-fixtures.js";
import { openPage, PUBLISHED } from "./element.js";

// Only a person moves a reader on. When the window changes (the phone turns, its keyboard opens, the screen is split), the
// text gets other heights and the browser moves the scroll. That is nobody's scroll, so the place stays.

const PHONE = { width: 390, height: 844 };
/** Turned and back, the keyboard and back, a wide window, half of a screen, and the phone again. */
const SIZES = [{ width: 844, height: 390 }, PHONE, { width: 390, height: 420 }, PHONE, { width: 1280, height: 720 }, { width: 700, height: 720 }, PHONE];

const settle = (page: Page) => page.waitForTimeout(400); // a wrong section comes some frames later, and nothing says that none will
/** The open section, and how far down in it the middle of the panel is: 0 is its top, 1 its foot. */
const place = (page: Page) => page.locator(".panel").evaluate((panel) => {
  const li = panel.querySelector('.sections [aria-current="true"]')!.closest("li")!, box = li.getBoundingClientRect(), around = panel.getBoundingClientRect();
  return {
    number: [...li.parentElement!.children].indexOf(li) + 1, down: (around.top + panel.clientHeight / 2 - box.top) / box.height,
    seen: Math.min(box.bottom, around.bottom) - Math.max(box.top, around.top),
  };
});
async function scrollDown(page: Page, px: number): Promise<void> {
  const box = (await page.locator(".panel").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, px);
  await settle(page);
}

test.beforeEach(async ({ page }) => { await page.setViewportSize(PHONE); });

test("the section that a person scrolled or stepped to stays, with its place in it and its address", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(page.locator(".sections li")).toHaveCount(6);
  await settle(page);
  await scrollDown(page, 900);
  for (const how of ["scrolled", "stepped"]) {
    if (how === "stepped") { await page.getByRole("button", { name: /^Previous section/ }).click(); await page.waitForTimeout(1200); }
    const before = await place(page), address = page.url();
    expect(before.number).toBeGreaterThan(1);
    expect(before.number).toBeLessThan(6);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await settle(page);
      const now = await place(page);
      expect.soft([now.number, page.url()], `${how}, ${size.width} by ${size.height}`).toEqual([before.number, address]);
      expect.soft(now.seen, `${how}, ${size.width} by ${size.height}: it is on the screen`).toBeGreaterThan(60);
    }
    expect.soft(Math.abs((await place(page)).down - before.down), `${how}: the same lines`).toBeLessThan(0.05);
  }
  // The next scroll is the person's again.
  await scrollDown(page, 2000);
  expect((await place(page)).number).toBe(6);
});

test("a note that lay over the sections gives them back where they were, also when the phone was turned meanwhile", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(page.locator(".sections li")).toHaveCount(6);
  await settle(page);
  await scrollDown(page, 900);
  const before = await place(page);
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.setViewportSize(SIZES[0]!);
  await settle(page);
  await page.getByRole("button", { name: /^Sections/ }).click();
  await settle(page);
  const now = await place(page);
  expect(now.number).toBe(before.number);
  expect(now.seen).toBeGreaterThan(60);
});

test("an embed keeps its section when its column changes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich-reading" style="display:block;width:380px;height:700px"></archie-viewer>`);
  await expect(page.locator(".sections li")).toHaveCount(6);
  await settle(page);
  await scrollDown(page, 900);
  const before = await place(page);
  for (const [width, height] of [[1000, 700], [320, 700], [760, 420], [380, 700]] as const) {
    await page.locator("archie-viewer").evaluate((el, [w, h]) => { el.style.width = `${w}px`; el.style.height = `${h}px`; }, [width, height] as const);
    await settle(page);
    expect.soft((await place(page)).number, `${width} by ${height}`).toBe(before.number);
  }
});

for (const [name, slug, item] of [["a note of a picture", "voynich", "Section one"], ["a note of a recording", "voynich", "Kryptogramm"]] as const) test(`${name} stays open and on the screen`, async ({ page }) => {
  await goOffline(page);
  await withRecording(page);
  await page.goto(`./#/${slug}`);
  const card = page.locator("button.object");
  await (item === "Kryptogramm" ? card.filter({ hasText: item }) : card.nth(2)).click();
  await page.locator(".note-row").last().click();
  const audio = page.locator("audio"), note = page.locator(".open-note");
  if (item === "Kryptogramm") { await expect.poll(() => audio.evaluate((el: HTMLMediaElement) => el.currentTime)).toBeGreaterThan(100); await audio.evaluate((el: HTMLMediaElement) => el.pause()); }
  await settle(page);
  const state = async () => [page.url(), await note.innerText(), item === "Kryptogramm" ? await audio.evaluate((el: HTMLMediaElement) => el.currentTime) : 0];
  const before = await state();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await settle(page);
    expect.soft(await state(), `${size.width} by ${size.height}`).toEqual(before);
    const seen = await note.evaluate((el) => { const a = el.getBoundingClientRect(), b = el.closest(".panel")!.getBoundingClientRect(); return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); });
    expect.soft(seen, `${size.width} by ${size.height}: on the screen`).toBeGreaterThan(30);
  }
});
