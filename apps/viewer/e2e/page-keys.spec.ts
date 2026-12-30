import { expect, test, type Locator, type Page } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";
import { withRecording } from "./media-fixtures.js";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// Page Down and Page Up in a story, which a hand-held presenter sends: no press skips a section, or a line of one.

const number = (page: Page | Locator) => page.locator('.sections [aria-current="true"] .number');
const at = async (page: Page | Locator) => Number(await number(page).textContent());
/** Each line of the story that the column shows, now that it stands still. A link to another item has a box around its lines,
 *  which is no line. */
async function shown(page: Page): Promise<string[]> {
  const top = () => page.locator(".panel").evaluate((el) => el.scrollTop);
  await expect.poll(async () => { const before = await top(); await page.waitForTimeout(150); return (await top()) === before; }).toBe(true);
  return page.locator(".panel").evaluate((el) => {
    const view = el.getBoundingClientRect(), head = el.querySelector(".panes")!.getBoundingClientRect().bottom;
    return [...el.querySelectorAll(".sections li")].flatMap((li, i) => {
      const range = document.createRange();
      range.selectNodeContents(li.querySelector(".prose")!);
      const first = li.getBoundingClientRect().top;
      return [...new Set([...range.getClientRects()].filter((r) => r.height > 0 && r.height < 40 && r.top >= head - 1 && r.bottom <= view.bottom + 1).map((r) => `${i + 1}:${Math.round((r.top - first) / 4)}`))];
    });
  });
}
const allLines = (page: Page) => page.locator(".sections li").evaluateAll((all) => all.flatMap((li, i) => {
  const range = document.createRange();
  range.selectNodeContents(li.querySelector(".prose")!);
  return [...new Set([...range.getClientRects()].filter((r) => r.height > 0 && r.height < 40).map((r) => `${i + 1}:${Math.round((r.top - li.getBoundingClientRect().top) / 4)}`))];
}));

for (const [name, viewport] of [["a wall screen", { width: 1280, height: 720 }], ["a low window, where sections are longer than the column", { width: 1000, height: 260 }]] as const) {
  test(`on ${name} each press shows what comes next, without a click before, and back`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await goOffline(page);
    await page.goto("./#/voynich-reading");
    await expect(number(page)).toHaveText("1");
    const lines = new Set(await allLines(page));
    for (const [key, by, last] of [["PageDown", 1, 6], ["PageUp", -1, 1]] as const) {
      const seen = new Set(await shown(page));
      for (let i = 0; i < 40; i++) {
        const before = await at(page), top = await page.locator(".panel").evaluate((el) => el.scrollTop);
        await page.keyboard.press(key);
        for (const line of await shown(page)) seen.add(line);
        const now = await at(page);
        expect([before, before + by]).toContain(now);
        if (now === last && now === before && top === await page.locator(".panel").evaluate((el) => el.scrollTop)) break;
      }
      expect(await at(page)).toBe(last);
      expect([...lines].filter((line) => !seen.has(line)), `lines that ${key} never showed`).toEqual([]);
    }
  });
}

test("presses that come fast count one by one", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(number(page)).toHaveText("1");
  for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
  await expect(number(page)).toHaveText("4");
  await page.locator(".panel").focus(); // the browser itself would scroll this now
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageDown");
  await expect(number(page)).toHaveText("6");
  await shown(page);
  expect(await at(page)).toBe(6);
});

test("the notes beside a section scroll as they did", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/s/sec-4");
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.keyboard.press("PageDown");
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await expect(number(page)).toHaveText("4");
});

test("an embed leaves the keys to its page until the visitor is in it", async ({ page }) => {
  await openPage(page, `<p>Before</p><archie-viewer ${PUBLISHED} target="#/voynich-reading" style="height:600px"></archie-viewer><div style="height:3000px"></div>`);
  const viewer = page.locator("archie-viewer");
  await expect(number(viewer)).toHaveText("1");
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  expect(await at(viewer)).toBe(1);
  await page.evaluate(() => scrollTo(0, 0));
  await viewer.locator(".sections .prose").first().click();
  await page.waitForTimeout(300); // the page's own scrolling has ended
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press("PageDown");
  await expect(number(viewer)).toHaveText("2");
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

test("a player that has the focus does not keep them: the next moment opens, at its own time", async ({ page }) => {
  await goOffline(page);
  await withRecording(page);
  const base = "https://micahchoo.github.io/Archie/viewer/published/sampler/", canvas = `${base}canvas/ex-sampler.sa1`;
  await page.route(/\/published\/sampler\/manifest\.json/, async (route) => {
    const response = await route.fetch(), json = await response.json();
    json.structures = [5, 18, 45].map((t, n) => ({
      id: `${base}range/av-${n}`, type: "Range", label: { none: [`Moment ${n + 1}`] }, summary: { none: ["What she says here."] },
      items: [{ id: canvas, type: "Canvas" }], start: { id: `${canvas}#t=${t},${t + 10}`, type: "Canvas" },
    }));
    await route.fulfill({ response, json });
  });
  await page.goto("./#/sampler");
  const player = page.locator("audio"), time = () => player.evaluate((el: HTMLMediaElement) => el.currentTime);
  await expect.poll(time).toBeCloseTo(5, 1);
  const { x, y, height } = (await player.boundingBox())!;
  await page.mouse.click(x + 26, y + height / 2); // Play
  await expect.poll(time).toBeGreaterThan(5.1);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("AUDIO");
  for (const [key, section, at] of [["PageDown", 2, 18], ["PageDown", 3, 45], ["PageUp", 2, 18]] as const) {
    await page.keyboard.press(key);
    await expect(number(page)).toHaveText(String(section));
    await expect.poll(async () => Math.abs((await time()) - at)).toBeLessThan(3); // it plays on
  }
});
