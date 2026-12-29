// Tasks of Studio for a person who has no mouse. The keyboard does each step that is tested, and what a screen reader
// gets is read by role and name. Only the way to the page can have clicks.
import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { makeWav } from "./wav.js";

/** Press Tab until this has the focus, as a person does who looks for it. */
async function tabTo(page: Page, what: ReturnType<Page["locator"]>, key = "Tab", most = 80): Promise<void> {
  for (let i = 0; i < most; i++) {
    if (await what.evaluateAll((all) => all.some((el) => el === (el.getRootNode() as Document | ShadowRoot).activeElement))) return;
    await page.keyboard.press(key);
  }
  throw new Error(`${most} times ${key}, and it never had the focus`);
}

async function openRecording(page: Page, seconds: number): Promise<void> {
  const dir = outputFolder("recording");
  writeFileSync(`${dir}/clip.wav`, makeWav(8_000 * seconds));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeEnabled();
}

test("captions are added from a button that Tab reaches", async ({ page }) => {
  await openRecording(page, 20);
  const chooser = page.waitForEvent("filechooser"); // early: the browser must hear of it before the key
  await tabTo(page, page.getByRole("button", { name: "Add captions" }));
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "a.vtt", mimeType: "text/vtt", buffer: Buffer.from("WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n") });
  await expect(page.getByText(/Added 1 note from your captions/)).toBeVisible();
});
