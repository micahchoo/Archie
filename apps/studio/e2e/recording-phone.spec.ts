// A recording in Studio on a phone, with real touch events: what a finger can press, draw and see.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { copyFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fingers } from "./fingers.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { persistedTargets } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

const UPRIGHT = { width: 390, height: 844 }, SIDEWAYS = { width: 844, height: 390 };
const VIDEO = fileURLToPath(new URL("./media/black-2s.mp4", import.meta.url)); // 4:3
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (page: Page, css: string): Promise<Box> => (await page.locator(css).first().boundingBox())!;
const places = async (page: Page) => (await persistedTargets(page)).map((n) => n.target.selector?.value as string | undefined);

/** A new exhibit with one recording, open on a phone. */
async function openOn(browser: Browser, baseURL: string | undefined, viewport: typeof UPRIGHT, kind: "sound" | "film"): Promise<Page> {
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), viewport, hasTouch: true, isMobile: true });
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Agnes"));
  const dir = outputFolder(kind);
  if (kind === "sound") writeFileSync(`${dir}/clip.wav`, makeWav(8_000 * 20));
  else copyFileSync(VIDEO, `${dir}/clip.mp4`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().tap();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).tap();
  await page.getByRole("button", { name: /^1 clip\b/ }).tap();
  await expect(page.getByRole("button", { name: "Play" })).toBeEnabled();
  return page;
}

for (const [name, viewport] of [["upright", UPRIGHT], ["sideways", SIDEWAYS]] as const) {
  test(`a finger draws a box on a film (${name})`, async ({ browser, baseURL }) => {
    const page = await openOn(browser, baseURL, viewport, "film"), { drag, spread } = await fingers(page);
    const film = await boxOf(page, ".av video");
    const at = (x: number, y: number): [number, number] => [film.x + film.width * x, film.y + film.height * y];
    await spread(at(0.5, 0.5)); // two fingers draw nothing
    expect(await places(page)).toEqual([]);
    await drag(at(0.2, 0.2), at(0.7, 0.8));
    await expect(page.locator(".note-editor-region")).toBeVisible();
    await expect.poll(() => places(page)).toEqual([expect.stringContaining("percent:")]);
    const [x, y, w, h] = (await places(page))[0]!.match(/percent:([\d.,]+)/)![1]!.split(",").map(Number) as [number, number, number, number];
    for (const [is, should] of [[x, 20], [y, 20], [w, 50], [h, 60]] as const) expect(Math.abs(is - should)).toBeLessThan(2);
    // Beside the film the finger still scrolls.
    const panel = page.locator("aside.panel"), b = (await panel.boundingBox())!;
    const was = await panel.evaluate((p) => p.scrollTop);
    await drag([b.x + b.width / 2, b.y + b.height * 0.8], [b.x + b.width / 2, b.y + b.height * 0.2]);
    await expect.poll(() => panel.evaluate((p) => p.scrollTop)).toBeGreaterThan(was);
    await page.close();
  });
}

test("the film has a useful size on a phone, and the notes keep room", async ({ browser, baseURL }) => {
  const page = await openOn(browser, baseURL, UPRIGHT, "film");
  const film = await boxOf(page, ".av video");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/film.png` });
  expect(film.width).toBeGreaterThan(350);
  expect((await boxOf(page, "aside.panel")).height).toBeGreaterThan(200);
  await page.setViewportSize({ width: 390, height: 508 }); // the keyboard is on the screen
  await expect.poll(async () => (await boxOf(page, "aside.panel")).height).toBeGreaterThan(180);
  await page.setViewportSize(SIDEWAYS);
  await expect.poll(async () => (await boxOf(page, ".av video")).height).toBeGreaterThan(190);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeInViewport({ ratio: 1 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/film-side.png` });
  await page.close();
});
