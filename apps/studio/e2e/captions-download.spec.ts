import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test, expect } from "@playwright/test";
import { parseCues } from "@render/core";
import { expectNoteSaved } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

const VTT = "WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nHello there\n\n00:00:02.000 --> 00:00:03.000\nGoodbye now\n";

test("FLOW-049 imported captions survive a reload, and leave as .vtt and .srt with the corrections made in Studio", async ({ page }) => {
  const dir = mkdtempSync(`${tmpdir()}/archie-captions-`);
  writeFileSync(`${dir}/clip.wav`, makeWav(32_000));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip$/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  const group = page.getByRole("group", { name: "Download captions" });
  await expect(group).toHaveCount(0); // nothing to download yet

  await page.locator('.import input[type="file"]').setInputFiles({ name: "clip.vtt", mimeType: "text/vtt", buffer: Buffer.from(VTT) });
  await expect(page.getByText(/Added 2 notes from your captions/)).toBeVisible({ timeout: 15_000 });
  await expect(group).toBeVisible();

  // Before any edit: a later edit starts the autosave, and would hide an import that never saves.
  const notes = page.getByRole("list", { name: "Notes on this object" });
  // Before the reload too: a page that closes sets unsaved notes aside, and would hide it as well.
  await expectNoteSaved(page, "Goodbye now");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("group", { name: "Overview mode" })).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await page.getByRole("button", { name: /^1 clip(?: 2 notes?)?$/ }).click();
  await expect(notes.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });

  const save = async (format: ".vtt" | ".srt") => {
    const [download] = await Promise.all([page.waitForEvent("download"), group.getByRole("button", { name: format }).click()]);
    return { name: download.suggestedFilename(), cues: parseCues(readFileSync(await download.path(), "utf8")) };
  };
  expect(await save(".vtt")).toEqual({ name: "clip.vtt", cues: parseCues(VTT) });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/captions.png` });

  await notes.getByRole("button", { name: /Hello there/ }).click();
  const editor = page.locator(".note-editor-region");
  await expect(editor.getByRole("textbox").first()).toHaveValue("Hello there"); // the imported words, ready to correct
  await editor.getByRole("textbox").first().fill("Hello there, corrected");
  await editor.getByRole("button", { name: "Done" }).click();
  await notes.getByRole("button", { name: /Goodbye now/ }).click();
  await editor.getByRole("button", { name: "Delete note" }).click();
  await expect(notes).not.toContainText("Goodbye now");
  expect(await save(".srt")).toEqual({ name: "clip.srt", cues: [{ start: 0.5, end: 1.5, text: "Hello there, corrected" }] });
});
