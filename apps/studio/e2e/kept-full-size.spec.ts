import { copyFileSync, writeFileSync } from "node:fs";
import { openPlaces, toCopies } from "./exhibit-pages.js";
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { makeWav } from "./wav.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { readStored } from "./stored-text.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "E2E Tester");
    // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
    (window as any).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true });
  });
});

/** Open Publish on a library whose files report 150 MB each while Archie weighs it. GitHub refuses a file
 *  that size, so Archie moves the publish to Web quality. */
async function openPublishAtWebQuality(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(File.prototype, "size", { configurable: true, get: () => 150e6 });
  });
  const dialog = await openPlaces(page);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(1); // the weighing is done
  await page.evaluate(() => { delete (File.prototype as any).size; });
  return dialog;
}

/** The images in the picked folder. */
const writtenImages = (page: Page) => readStored(() => page.evaluate(async () => {
  const out: string[] = [];
  const walk = async (dir: any, at: string): Promise<void> => {
    for await (const [name, h] of dir.entries()) h.kind === "directory" ? await walk(h, `${at}${name}/`) : out.push(at + name);
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true }), "");
  return out.filter((p) => /\/assets\/[^/]+$/.test(p));
}));

async function publishToFolder(dialog: Awaited<ReturnType<typeof openPublishAtWebQuality>>) {
  await toCopies(dialog);
  await dialog.getByRole("button", { name: /a folder with the reader built in/i }).click();
  await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
}

test("a Web-quality publish names the recording it could not shrink, and only that", async ({ page }) => {
  const dir = outputFolder("kept");
  writeFileSync(`${dir}/talk.wav`, makeWav(32_000));
  copyFileSync("public/voynich/article.png", `${dir}/zz-plate.png`); // shrinks, so the notice must not count it
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 talk\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const dialog = await openPublishAtWebQuality(page);
  await publishToFolder(dialog);
  const notice = dialog.getByRole("status").filter({ hasText: "full size" });
  await expect(notice).toContainText("1 file kept its full size");
  await expect(notice.getByRole("listitem")).toHaveText("1 audio file, because Archie can't shrink audio yet.");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/kept.png` });

  const images = (await writtenImages(page)).filter((p) => !p.endsWith(".wav"));
  expect(images.length).toBeGreaterThan(0);
  expect(images.filter((p) => !p.endsWith(".webp")), "this publish did not run at Web quality").toEqual([]);
});

test("Save keeps the full-size images after Publish moved itself to Web quality", async ({ page }) => {
  await openLocalArticle(page);
  const dialog = await openPublishAtWebQuality(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+s");
  await expect.poll(() => writtenImages(page), { timeout: 20_000 }).not.toEqual([]);
  expect((await writtenImages(page)).filter((p) => p.endsWith(".webp"))).toEqual([]);
});

test("a working copy says its size at full quality, whatever quality is chosen", async ({ page }) => {
  await openLocalArticle(page);
  const dialog = await openPublishAtWebQuality(page);
  await toCopies(dialog);
  // Each image says that it is 150 MB. At full quality the row counts that.
  await expect(dialog.locator('[data-export="zip"] .x-facts')).toHaveText(/^about (\d{3} MB|\d+(\.\d+)? GB)$/);
});

test("one file that would be too large says its size and what to do, and Web quality then makes it", async ({ page }) => {
  await openLocalArticle(page); // five images
  await page.evaluate(() => { Object.defineProperty(File.prototype, "size", { configurable: true, get: () => 150 * 1024 * 1024 }); });
  const dialog = await openPlaces(page);
  await toCopies(dialog);
  const single = dialog.locator('[data-export="single-file"]');
  const choose = async (value: string) => {
    await dialog.locator("summary", { hasText: "Change" }).click();
    await dialog.locator(`input[name="quality"][value="${value}"]`).check();
  };
  await choose("archival");
  await single.click();
  await expect(dialog.getByText(/At Full quality this library is about 750 MB, and at Web quality about [\d.]+ MB\. One file can hold about 50 MB, .*Choose Web quality/)).toBeVisible();
  await dialog.getByRole("button", { name: /Back/ }).first().click();
  await choose("web");
  await page.evaluate(() => { delete (File.prototype as any).size; }); // a file that is read must say its own size
  const [saved] = await Promise.all([page.waitForEvent("download"), single.click()]);
  expect(saved.suggestedFilename()).toMatch(/\.html$/);
});

test("a preview converts a video once for the publish after it, and its poster goes out as a picture", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any, encode = VideoEncoder.prototype.encode;
    w.__frames = 0;
    VideoEncoder.prototype.encode = function (...a) { w.__frames++; return encode.apply(this, a); };
  });
  const dir = outputFolder("once");
  // It says how long it is, which Archie needs before it can offer Web quality for a video. Made with ffmpeg 8.0.1:
  //   ffmpeg -f lavfi -i testsrc2=s=320x240:r=10:d=1 -c:v libvpx -b:v 60k pattern-1s.webm
  copyFileSync("e2e/media/pattern-1s.webm", `${dir}/talk.webm`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 talk\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const framesSince = () => page.evaluate(() => { const n = (window as any).__frames as number; (window as any).__frames = 0; return n; });

  const dialog = await openPublishAtWebQuality(page);
  await dialog.getByRole("button", { name: "Preview as reader" }).click();
  await expect(dialog.locator("archie-viewer")).toBeVisible();
  expect(await framesSince()).toBeGreaterThanOrEqual(10); // every frame of the clip: the reader opens a finished copy
  await dialog.getByRole("button", { name: /Back/ }).click();
  await publishToFolder(dialog);
  expect(await framesSince()).toBe(0);

  const written = await page.evaluate(async () => {
    const out: Record<string, number[]> = {};
    const walk = async (dir: any, at: string): Promise<void> => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === "directory") await walk(h, `${at}${name}/`);
        else if (/assets(-thumb)?\/$/.test(at)) out[`${at.split("/").at(-2)}/${name.replace(/^.*-talk/, "talk")}`] = [...new Uint8Array(await (await h.getFile()).slice(0, 4).arrayBuffer())];
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out"), "");
    return out;
  });
  const video = Object.keys(written).find((name) => name.startsWith("assets/"))!;
  expect(Object.keys(written).sort()).toEqual([`assets-thumb/${video.slice("assets/".length)}.jpg`, video]);
  expect(written[`assets-thumb/${video.slice("assets/".length)}.jpg`]!.slice(0, 3)).toEqual([0xff, 0xd8, 0xff]); // a JPEG
});

test("a film that no browser plays is not said to work", async ({ page }) => {
  const dir = outputFolder("film");
  writeFileSync(`${dir}/Procession 1962.mpg`, Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1]));
  copyFileSync("public/voynich/article.png", `${dir}/plate.png`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(2, { timeout: 30_000 });
  const dialog = await openPublishAtWebQuality(page);
  await publishToFolder(dialog);
  const notice = dialog.getByRole("status").filter({ hasText: "Visitors can't play “Procession 1962”" });
  await expect(notice).toContainText("Make an MP4 of it");
  if (process.env.SHOT) { await notice.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/film.png` }); }
  await expect(dialog.getByText("still work")).toHaveCount(0);
});
