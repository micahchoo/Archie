import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { makeWav } from "./wav.js";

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
  await page.locator(".publish-signal").click();
  const dialog = page.getByRole("dialog", { name: "Publish" });
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(1); // the weighing is done
  await page.evaluate(() => { delete (File.prototype as any).size; });
  return dialog;
}

/** The images in the picked folder. */
const writtenImages = (page: Page) => page.evaluate(async () => {
  const out: string[] = [];
  const walk = async (dir: any, at: string): Promise<void> => {
    for await (const [name, h] of dir.entries()) h.kind === "directory" ? await walk(h, `${at}${name}/`) : out.push(at + name);
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true }), "");
  return out.filter((p) => /\/assets\/[^/]+$/.test(p));
});

async function publishToFolder(dialog: Awaited<ReturnType<typeof openPublishAtWebQuality>>) {
  await dialog.getByRole("button", { name: /Export a copy|file instead|export/i }).last().click();
  await dialog.getByRole("button", { name: /A folder with the reader built in/ }).click();
  await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
}

test("a Web-quality publish names the recording it could not shrink, and why", async ({ page }) => {
  const dir = mkdtempSync(`${tmpdir()}/archie-kept-`);
  writeFileSync(`${dir}/talk.wav`, makeWav(32_000));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 talk$/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const dialog = await openPublishAtWebQuality(page);
  await publishToFolder(dialog);
  const notice = dialog.getByRole("status").filter({ hasText: "full size" });
  await expect(notice).toContainText("1 file kept its full size");
  await expect(notice.getByRole("listitem")).toHaveText("1 audio file, because Archie can't shrink audio yet.");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/kept.png` });
});

test("a Web-quality publish that shrank every file says nothing about it", async ({ page }) => {
  await openLocalArticle(page);
  const dialog = await openPublishAtWebQuality(page);
  await publishToFolder(dialog);
  const written = await writtenImages(page);
  expect(written.length).toBeGreaterThan(0);
  expect(written.filter((p) => !p.endsWith(".webp")), "this publish did not run at Web quality").toEqual([]);
  await expect(dialog.getByText("full size")).toHaveCount(0);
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
