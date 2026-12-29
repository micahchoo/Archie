// A recording added by link is decoded once for its waveform, and again only when the file at the link has
// another length. The decoder and the store exist only in a browser.
import { expect, test, type Page } from "@playwright/test";
import { expectNoteSaved } from "./persisted-targets.js";
import { trackErrors } from "./track-errors.js";
import { makeWav } from "./wav.js";
import { readStored } from "./stored-text.js";

const LINK = "https://recordings.test/talk.wav";
const SECOND = 8_000; // samples
test.setTimeout(60_000);

/** The page counts its decodes from each load on; `body()` is the file at the link now. */
async function openLinked(page: Page, body: () => Buffer): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const w = window as any;
    w.decodes = 0;
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (...args) { w.decodes++; return decode.apply(this, args); };
  });
  await page.route(LINK, (route) => route.fulfill({
    status: 200, contentType: "audio/wav", headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }, body: body(),
  }));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill("Talks");
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByText("From a link", { exact: true }).click();
  await page.locator("#linkUrl").fill(LINK);
  await page.locator("#linkLabel").fill("talk");
  await page.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
  await page.getByRole("button", { name: /^1 talk\b/ }).click();
  await waveformShown(page);
}
const waveformShown = (page: Page) => expect(page.getByRole("button", { name: "Play" })).toBeEnabled({ timeout: 15_000 });
const decodes = (page: Page) => page.evaluate(() => (window as any).decodes as number);
/** The lengths, in seconds, of the waveforms that the exhibits keep. `pre-migration` holds an older copy. */
const keptLengths = (page: Page) => readStored(() => page.evaluate(async () => {
  const found: number[] = [];
  const walk = async (dir: any, inside: boolean): Promise<void> => {
    for await (const [name, handle] of dir.entries()) {
      if (name === "pre-migration") continue;
      if (handle.kind === "directory") await walk(handle, inside || name === "assets-peaks");
      else if (inside) found.push(await handle.getFile().then((f: File) => f.text()).then((t: string) => Math.round(JSON.parse(t).duration)).catch(() => -1));
    }
  };
  await walk(await navigator.storage.getDirectory(), false);
  return found;
}));

test("a linked recording is decoded once, and again when the file at the link has another length", async ({ page }) => {
  let file = makeWav(4 * SECOND);
  await openLinked(page, () => file);
  expect(await decodes(page)).toBe(1);
  await expect.poll(() => keptLengths(page)).toEqual([4]);

  await page.reload();
  await waveformShown(page);
  // Playing needs the length of the file, so by then the kept waveform has been checked against it.
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.locator(".clock")).toHaveText(/0:0[1-4]/);
  expect(await decodes(page)).toBe(0);

  file = makeWav(10 * SECOND);
  await page.reload();
  await expect.poll(() => decodes(page)).toBe(1);
  await waveformShown(page);
  await expect.poll(() => keptLengths(page)).toEqual([10]);

  await page.reload();
  await waveformShown(page);
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.locator(".clock")).toHaveText(/0:0[1-9]/);
  expect(await decodes(page)).toBe(0);
});

test("a linked recording whose waveform cannot be kept still opens, plays and takes a note", async ({ page }) => {
  const { pageErrors } = trackErrors(page);
  await page.addInitScript(() => {
    const w = window as any;
    w.refused = 0;
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (path?.includes("assets-peaks") && !path.includes("pre-migration")) { w.refused++; throw new DOMException("disk full", "QuotaExceededError"); }
      return createWritable.call(this, options);
    };
  });
  await openLinked(page, () => makeWav(4 * SECOND));
  await expect.poll(() => page.evaluate(() => (window as any).refused)).toBe(1);

  await page.reload(); // the write left an empty file behind
  await waveformShown(page);
  expect(await decodes(page)).toBe(1);
  await page.getByRole("button", { name: "Whole recording" }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill("Kept without a waveform");
  await editor.getByRole("button", { name: "Done" }).click();
  await expectNoteSaved(page, "Kept without a waveform");
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.locator(".clock")).toHaveText(/0:0[1-4]/);
  expect(pageErrors).toEqual([]);
});

test("a link that fails says so, and Try again opens the recording once the file is back", async ({ page }) => {
  const file = makeWav(4 * SECOND);
  await openLinked(page, () => file);
  await page.route(LINK, (route) => route.fulfill({ status: 404, body: "gone" }));
  await page.reload();
  const message = page.locator("main").getByRole("alert");
  await expect(message).toContainText("It comes from a link.");
  await expect(page.getByRole("button", { name: "Play" })).toBeDisabled();
  await page.unroute(LINK);
  await page.route(LINK, (route) => route.fulfill({ status: 200, contentType: "audio/wav", headers: { "Access-Control-Allow-Origin": "*" }, body: file }));
  await page.getByRole("button", { name: "Try again" }).press("Space"); // Space plays a recording, but there is none yet
  await waveformShown(page);
  await expect(message).toHaveCount(0);
});
