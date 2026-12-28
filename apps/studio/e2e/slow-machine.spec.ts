import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { makeWav } from "./wav.js";

// What a person with a slow disk, line or processor meets. Each test holds one thing back until it has looked,
// so no test here depends on how fast this machine is.

const release = (page: Page) => page.evaluate(() => (window as any).release());

test("while an exhibit opens, the library says so and starts nothing that would vanish", async ({ page }) => {
  await page.addInitScript(() => {
    const open = FileSystemDirectoryHandle.prototype.getDirectoryHandle;
    const held = new Promise<void>((resolve) => { (window as any).release = resolve; });
    FileSystemDirectoryHandle.prototype.getDirectoryHandle = async function (name, ...rest) {
      if (name === "annotations") await held;
      return open.call(this, name, ...rest);
    };
  });
  await page.goto("/studio/");
  const newExhibit = page.getByRole("button", { name: /New exhibit/ }).first();
  await newExhibit.click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.getByLabel("Exhibit title").fill("Slow to open");
  await page.getByRole("button", { name: /Create exhibit/ }).click();

  await expect(page.getByText("Opening “Slow to open”…")).toBeVisible();
  const card = (await newExhibit.boundingBox())!;
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await release(page);
  await expect(page.getByRole("heading", { level: 1, name: "Slow to open" })).toBeVisible();
});

test("the details drawer asks for both of its parts at once", async ({ page }) => {
  const asked = new Set<string>();
  let bothAsked = () => {};
  const both = new Promise<void>((resolve) => { bothAsked = resolve; });
  await page.route(/\/src\/(PropsDrawer|DetailsEditor)\.svelte$/, async (route) => {
    asked.add(route.request().url());
    if (asked.size === 2) bothAsked();
    await both;
    await route.continue();
  });
  await page.goto("/studio/");
  await page.locator("header").getByRole("button", { name: /Details —/ }).click();
  await expect(page.getByRole("dialog", { name: "Library details" })).toBeVisible();
});

test("a recording can be played as soon as Play says so", async ({ page }) => {
  await page.addInitScript(() => {
    const decode = BaseAudioContext.prototype.decodeAudioData;
    const held = new Promise<void>((resolve) => { (window as any).release = resolve; });
    BaseAudioContext.prototype.decodeAudioData = async function (...args) { await held; return decode.apply(this, args); };
  });
  const folder = mkdtempSync(`${tmpdir()}/archie-slow-audio-`);
  writeFileSync(`${folder}/clip.wav`, makeWav(32_000));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(folder);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip$/ }).click();
  const play = page.getByRole("button", { name: "Play" });
  await expect(play).toBeDisabled();
  await release(page);
  await play.click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
});
