// Tasks of Studio for a person who has no mouse. The keyboard does each step that is tested, and what a screen reader
// gets is read by role and name. Only the way to the page can have clicks.
import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { openPlaces } from "./exhibit-pages.js";
import { forkExample } from "./fork-example.js";
import { chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { toNarrative, writeSection } from "./narrative-page.js";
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

test("a recording goes to a time with the keys of a slider, and a note is made there", async ({ page }) => {
  await openRecording(page, 180);
  const place = page.getByRole("slider", { name: "Place in the recording" });
  await tabTo(page, place);
  const says = (text: string) => expect(place).toHaveAttribute("aria-valuetext", text);
  await says("0:00 of 3:00");
  for (const [key, text] of [["ArrowRight", "0:05"], ["ArrowUp", "0:10"], ["ArrowLeft", "0:05"], ["ArrowDown", "0:00"], ["ArrowLeft", "0:00"], ["PageUp", "1:00"], ["End", "3:00"], ["PageDown", "2:00"], ["Home", "0:00"], ["PageUp", "1:00"]] as const) {
    await page.keyboard.press(key);
    await says(`${text} of 3:00`);
  }
  await page.keyboard.press("n");
  await expect(page.getByRole("list", { name: "Notes on this item" }).getByRole("textbox").first()).toBeVisible();
  await expect(page.locator("fieldset.time input").first()).toHaveValue("1:00");
});

/** What has the focus, also inside the reader: its name, and where it is. */
const focused = (page: Page) => page.evaluate(() => {
  let at = document.activeElement;
  const reader = !!at?.closest("archie-viewer");
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return { reader, dialog: !!document.activeElement?.closest("[role=dialog]"), name: `${at?.tagName.toLowerCase()} ${(at?.getAttribute("aria-label") ?? at?.textContent ?? "").replace(/\s+/g, " ").trim()}` };
});
/** One round of the open window with this key, from the button in its head back to it. */
async function round(page: Page, key: string, head = "Close"): Promise<string[]> {
  const start = page.getByRole("dialog").getByRole("button", { name: head, exact: true }).first(), inReader: string[] = [];
  await tabTo(page, start, key);
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press(key);
    const now = await focused(page);
    expect(now.dialog, `${now.name} is behind the window`).toBe(true);
    if (now.reader) inReader.push(now.name);
    if (now.name === `button ${head}` && !now.reader) return inReader;
  }
  throw new Error(`never came round: ${inReader.join(", ")}`);
}

test("Tab goes through the reader in Preview, and round again", async ({ page }) => {
  test.setTimeout(60_000); // the first preview loads the reader
  await openLocalArticle(page);
  await tabTo(page, page.getByRole("button", { name: "Preview", exact: true }), "Shift+Tab");
  await page.keyboard.press("Enter");
  const reader = page.locator("archie-viewer");
  await expect(reader.getByRole("button", { name: /^script/ })).toBeVisible({ timeout: 40_000 });
  const there = await round(page, "Tab"), back = await round(page, "Shift+Tab");
  expect(there).toEqual(expect.arrayContaining(["article", "balneological", "cosmological", "herbal", "script"].map((n) => `button ${n}`)));
  expect(back.toReversed()).toEqual(there);
  await tabTo(page, reader.getByRole("button", { name: /^script/ }));
  await page.keyboard.press("Enter");
  await expect(reader.locator(".openseadragon-canvas").first()).toBeVisible();
});

test("Tab goes through the reader in the preview of Publish", async ({ page }) => {
  test.setTimeout(60_000);
  await forkExample(page);
  await openPlaces(page);
  await tabTo(page, page.getByRole("button", { name: /preview as reader/i }));
  await page.keyboard.press("Enter");
  const card = page.locator("archie-viewer").locator("a.card");
  await expect(card).toBeVisible({ timeout: 40_000 });
  await expect(page.locator(".stage.busy")).toHaveCount(0);
  await tabTo(page, card);
  await round(page, "Tab", "Back");
  await round(page, "Shift+Tab", "Back");
});

const picture = (page: Page) => page.locator(".openseadragon-canvas").first();

test("the arrows, + and - move the picture with Box in the hand, and while a section's view is set", async ({ page }) => {
  await openLocalArticle(page);
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await tabTo(page, page.getByRole("button", { name: "Box", exact: true }));
  await page.keyboard.press("Enter");
  await tabTo(page, picture(page));
  const zoom = page.locator(".mark-tools .zoom");
  const before = await zoom.textContent();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect(zoom).not.toHaveText(before!);
  await page.keyboard.press("0");
  await expect(zoom).toHaveText(before!);

  await toNarrative(page);
  await writeSection(page, "One", "The first.");
  await tabTo(page, page.getByRole("button", { name: "Set the view" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Use the whole image" })).toBeEnabled();
  await tabTo(page, picture(page));
  for (let i = 0; i < 6; i++) await page.keyboard.press("+");
  await tabTo(page, page.getByRole("button", { name: "Use what is on screen" }), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Part of the image, in the frame")).toBeVisible();
});
