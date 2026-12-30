// The first time a recording opens, its waveform has to be drawn from the whole sound: seconds, for one of an
// hour. Playing and noting do not wait for it. The page holds the decoder, so that "not drawn yet" lasts.
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { persistedTargets } from "./persisted-targets.js";
import { trackErrors } from "./track-errors.js";
import { makeWav } from "./wav.js";

const SECOND = 8_000; // samples
const play = (page: Page) => page.getByRole("button", { name: "Play" });
const waveNote = (page: Page) => page.locator(".wave-note");
const DRAWING = "Drawing the waveform…", NOT_DRAWN = "The waveform could not be drawn. You can still play the recording and add notes.";

/** Opens "a" (4 s) of an exhibit that has "b" (9 s) too. Each decode waits for `decide`. */
async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as any, decode = BaseAudioContext.prototype.decodeAudioData;
    w.held = [];
    BaseAudioContext.prototype.decodeAudioData = async function (bytes) {
      if (await new Promise((go) => w.held.push(go))) return decode.call(this, bytes);
      throw new DOMException("Unable to decode audio data", "EncodingError");
    };
  });
  const folder = outputFolder("late");
  writeFileSync(`${folder}/a.wav`, makeWav(4 * SECOND));
  writeFileSync(`${folder}/b.wav`, makeWav(9 * SECOND));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 a\b/ }).click();
}
const held = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).held.length)).toBeGreaterThan(0);
const decide = (page: Page, works: boolean) => page.evaluate((w) => (window as any).held.shift()(w), works);
const drag = async (page: Page) => {
  const box = (await page.locator(".wave").boundingBox())!, y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, y, { steps: 4 });
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 4 });
  await page.mouse.up();
};
const write = async (page: Page, words: string) => { // a note with no words is not kept
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill(words);
  await editor.getByRole("button", { name: "Done" }).click();
};
const times = async (page: Page) => (await persistedTargets(page)).map((n: any) => (n.target.selector.value as string).slice(2).split(",").map(Number));

test("a recording plays and takes a note while its waveform is drawn, and a drag makes one after", async ({ page }) => {
  await open(page);
  await held(page);
  await expect(play(page)).toBeEnabled();
  await expect(waveNote(page)).toHaveText(DRAWING);
  await expect(page.getByText(/Drag on the waveform/)).toHaveCount(0);
  await expect(page.locator(".time")).toHaveText("0:00 / 0:04");
  await play(page).click();
  await expect(page.locator(".clock")).toHaveText("0:02");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.keyboard.press("n");
  await write(page, "Before the waveform");
  await expect.poll(() => times(page)).toHaveLength(1);
  const [start, end] = (await times(page))[0]!;
  expect(start).toBeGreaterThanOrEqual(2);
  expect(start).toBeLessThan(3);
  expect(end).toBeCloseTo(4, 1);

  await decide(page, true);
  await expect(waveNote(page)).toHaveCount(0);
  await expect(page.locator(".clock")).toHaveText("0:02"); // the waveform does not move the player
  await drag(page);
  await write(page, "After it");
  await expect.poll(() => times(page)).toHaveLength(2);
  const dragged = (await times(page)).find(([s]) => s! < 1.5)!;
  expect(dragged[0]).toBeCloseTo(1, 0);
  expect(dragged[1]).toBeCloseTo(2, 0);
});

test("a waveform that cannot be drawn stops nothing, and says nothing on another item", async ({ page }) => {
  const { pageErrors } = trackErrors(page);
  await open(page);
  await held(page);
  await page.getByRole("button", { name: /^b — item/ }).click(); // leaves "a" during its decode
  await expect(page.locator(".time")).toHaveText("0:00 / 0:09");
  await decide(page, false); // "a"
  await held(page);
  await expect(waveNote(page)).toHaveText(DRAWING);
  await expect(page.locator(".time")).toHaveText("0:00 / 0:09");
  await decide(page, false); // "b"
  await expect(waveNote(page)).toHaveText(NOT_DRAWN);
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/Drag on the waveform/)).toHaveCount(0);
  await play(page).click();
  await expect(page.locator(".clock")).toHaveText(/0:0[1-8]/);
  await page.getByRole("button", { name: /Add note/ }).click();
  await expect(page.locator(".note-editor-region")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("the page says so when the player's part does not load", async ({ page }) => {
  await page.route("**/reader-*/wavesurfer*", (route) => route.abort());
  await open(page);
  await expect(page.getByText(/didn.t load/).first()).toBeVisible();
});
