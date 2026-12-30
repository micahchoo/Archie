import { expect, test, type Page } from "@playwright/test";
import { cuesToNotes, parseCues } from "@render/core";
import { openPage, PUBLISHED } from "./element.js";
import { withRecording } from "./media-fixtures.js";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

// A moment of a recording has an end. Who goes to the moment hears it and no more (W3C Media Fragments, 6.1: a player
// pauses at the end of the fragment). After that the recording is an ordinary one.

const BASE = "https://micahchoo.github.io/Archie/viewer/published/sampler/", CANVAS = `${BASE}canvas/ex-sampler.sa1`;

/** A story of two moments of one recording. */
async function openStory(page: Page): Promise<void> {
  await goOffline(page);
  await withRecording(page);
  await page.route(/\/published\/sampler\/manifest\.json/, async (route) => {
    const response = await route.fetch(), json = await response.json();
    json.structures = ["18,19.5", "45,46"].map((t, n) => ({
      id: `${BASE}range/av-${n}`, type: "Range", label: { none: [`Moment ${n + 1}`] }, summary: { none: ["What she says here."] },
      items: [{ id: CANVAS, type: "Canvas" }], start: { id: `${CANVAS}#t=${t}`, type: "Canvas" },
    }));
    await route.fulfill({ response, json });
  });
  await page.goto("./#/sampler");
}
const now = (page: Page) => page.locator("audio").evaluate((el: HTMLMediaElement) => el.currentTime);
const play = (page: Page) => page.locator("audio").evaluate((el: HTMLMediaElement) => el.play());
const paused = (page: Page) => page.locator("audio").evaluate((el: HTMLMediaElement) => el.paused);
const at = (page: Page, time: number) => expect.poll(() => now(page)).toBeCloseTo(time, 1);

test("a section pauses once at its end, and says where that is", async ({ page }) => {
  await openStory(page);
  await at(page, 18);
  await expect(page.locator(".sections li").first()).toContainText("0:18–0:19");
  await play(page);
  await expect.poll(() => paused(page)).toBe(true);
  expect(await now(page)).toBeGreaterThanOrEqual(19.45);
  expect(await now(page)).toBeLessThan(19.75);

  await play(page);
  await expect.poll(() => now(page), "Play goes on from there").toBeGreaterThan(20.3);
  expect(await paused(page)).toBe(false);

  // The next moment of the same recording has its own end.
  await page.locator(".panes .cn-step").last().click();
  await expect.poll(() => paused(page)).toBe(true);
  expect(await now(page)).toBeGreaterThanOrEqual(45.95);
  expect(await now(page)).toBeLessThan(46.25);
});

test("on paper a section has its moment once, with the name of the recording", async ({ page }) => {
  await openStory(page);
  await expect(page.locator(".sections figcaption").first()).toBeAttached();
  await page.emulateMedia({ media: "print" });
  const words = await page.locator(".sections li").first().innerText();
  expect(words.match(/0:18/g)).toHaveLength(1);
  expect(words).toMatch(/Audio · .+ · 0:18–0:19/);
});

test("who moves the time is not stopped", async ({ page }) => {
  await openStory(page);
  await at(page, 18);
  await play(page);
  await page.locator("audio").evaluate((el: HTMLMediaElement) => { el.currentTime = 19; });
  await expect.poll(() => now(page)).toBeGreaterThan(20.2);
  expect(await paused(page)).toBe(false);
});

test("a note that is played stops at its end, and the next note at its own", async ({ page }) => {
  await goOffline(page);
  await withRecording(page);
  await page.route("**/published/voynich/manifest.json*", async (route) => route.fulfill({
    contentType: "application/json", body: (await (await route.fetch()).text()).replace('"t=45,80"', '"t=45,46"').replace('"t=120,160"', '"t=120,121"'),
  }));
  await page.goto("./#/voynich");
  await page.locator(".object", { hasText: "Kryptogramm" }).click();
  for (const [start, end] of [["0:45", 46], ["2:00", 121]] as const) {
    await page.locator(".note-row", { hasText: start }).click();
    await expect.poll(async () => (await now(page)) >= end - 0.05 && paused(page)).toBe(true);
    expect(await now(page)).toBeLessThan(end + 0.25);
  }
  await play(page);
  await expect.poll(() => now(page)).toBeGreaterThan(121.8);
});

test("a line of the captions plays on, and a note beside it stops at its end", async ({ page }) => {
  const lines = parseCues("WEBVTT\n\n00:10.000 --> 00:11.000\nFirst line\n\n00:11.000 --> 00:12.000\nSecond line\n");
  await page.route("**/published/voynich/manifest.json*", async (route) => {
    const json = await (await route.fetch()).json(), item = json.items.find((canvas: { duration?: number }) => canvas.duration !== undefined);
    const note = item.annotations[0].items.find((a: { target: { selector?: { value: string } } }) => a.target.selector?.value === "t=45,80");
    note.target.selector.value = "t=45,46";
    item.annotations[0].items = [...cuesToNotes(lines, item.id).map((line, i) => ({ ...line, id: `${item.id}/line/${i}`, type: "Annotation" })), note];
    await route.fulfill({ json });
  });
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich" style="display:block;height:700px"></archie-viewer>`);
  await withRecording(page); // after `openPage`, which lets nothing in from other hosts
  await page.locator(".object", { hasText: "Kryptogramm" }).click();
  await page.locator(".note-row", { hasText: "First line" }).click();
  await expect.poll(() => now(page)).toBeGreaterThan(12.5);
  expect(await paused(page)).toBe(false);
  await page.locator(".note-row", { hasText: "0:45" }).click();
  await expect.poll(() => paused(page)).toBe(true);
  expect(await now(page)).toBeLessThan(46.25);
});
