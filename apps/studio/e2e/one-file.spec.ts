// The export that is one file, made with the buttons and opened as its reader gets it: from a disk, without a network.
// It is put together at the export (packages/archie-viewer/src/one-file.ts), and a sound that is not drawn is no error on
// the page, so both libraries that it gets there have to be seen at work.
import { copyFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { openPlaces, toCopies } from "./exhibit-pages.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { makeWav } from "./wav.js";

test("one file opens from the disk without a network, and shows a picture and the drawing of a sound", async ({ page, context }, info) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  const dir = outputFolder("one-file"), file = info.outputPath("one.html");
  writeFileSync(`${dir}/talk.wav`, makeWav(32_000));
  copyFileSync("public/voynich/article.png", `${dir}/zz-plate.png`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 talk\b/ }).click();
  const dialog = await openPlaces(page);
  await toCopies(dialog);
  const [saved] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
  await saved.saveAs(file);

  await context.setOffline(true);
  const reader = await context.newPage(), errors: string[] = [];
  reader.on("pageerror", (e) => errors.push(e.message));
  const open = async (name: string) => {
    await reader.goto(pathToFileURL(file).href);
    await reader.locator("archie-viewer a.card").first().click();
    await reader.locator("archie-viewer button.object", { hasText: name }).click();
  };
  await open("zz-plate");
  await expect(reader.locator("archie-viewer .openseadragon-canvas canvas").first()).toBeVisible();
  await open("talk");
  await expect(reader.locator("archie-viewer .waveform:not(.pending) canvas").first()).toBeVisible();
  expect(errors).toEqual([]);
});
