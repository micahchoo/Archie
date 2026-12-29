import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { drawBox, reshape, takeBox } from "./draw-box.js";
import { chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { outputFolder } from "./output-folder.js";
import { expectNoteSaved, persistedTargets } from "./persisted-targets.js";
import { makeWav } from "./wav.js";

const editor = (page: Page) => page.locator(".note-editor-region");
const comment = (page: Page) => editor(page).locator("textarea");
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
const done = (page: Page) => editor(page).getByRole("button", { name: "Done" });
const zoom = (page: Page) => page.locator(".mark-tools .zoom");

/** Draw a small box, and give its middle. */
async function draw(page: Page): Promise<{ x: number; y: number }> {
  await takeBox(page);
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  const from = [plate.x + plate.width * 0.45, plate.y + plate.height * 0.4] as const;
  const to = [from[0] + 50, from[1] + 50] as const;
  await drawBox(page, from, to);
  return { x: from[0] + 25, y: from[1] + 25 };
}

test("draw, then write: the cursor is in Comment, the image stays, and Done is in view under a long note", async ({ page }) => {
  await openLocalArticle(page);
  const rows = Array.from({ length: 9 }, (_, i) => `article,Remark ${i},${i * 5},5,4,4`);
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from(["object,comment,x,y,w,h", ...rows].join("\n")),
  });
  await expect(cards(page)).toHaveCount(9);
  await expect(zoom(page)).toHaveText(/1×/);

  await page.getByRole("button", { name: "Dismiss" }).click(); // the line about the import would leave at the draw, and give its height to the image
  await page.waitForTimeout(500); // the image goes to its new middle

  const middle = await draw(page);
  await expect(comment(page)).toBeFocused();
  await expect(comment(page)).toHaveAccessibleName("Comment");
  await expect(done(page)).toBeInViewport({ ratio: 1 });
  const small = (await comment(page).boundingBox())!.height;
  await page.keyboard.type("The scribe drew this flower twice. ".repeat(12));
  await expect(zoom(page)).toHaveText(/1×/); // typing took longer than the old zoom to the box
  await reshape(page);
  await comment(page).focus();
  const corners = await page.getByRole("button", { name: /^Corner \d of 4 of the outline/ }).all();
  const at = await Promise.all(corners.map(async (c) => (await c.boundingBox())!));
  const mean = (of: number[]) => of.reduce((a, b) => a + b, 0) / of.length;
  expect(Math.hypot(mean(at.map((c) => c.x + c.width / 2)) - middle.x, mean(at.map((c) => c.y + c.height / 2)) - middle.y)).toBeLessThan(5);

  expect((await comment(page).boundingBox())!.height).toBeGreaterThan(small);
  await expect(done(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(editor(page).getByRole("combobox", { name: "Reading" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(editor(page).getByLabel("Tags (comma-separated)")).toBeFocused();
  await expect(cards(page).last()).not.toContainText("The scribe"); // the open card does not say it again
  await done(page).click();
  await expect(cards(page).last()).toContainText("The scribe drew this flower twice.");

  // A note chosen in the list is still brought into view.
  await cards(page).first().click();
  await expect(zoom(page)).not.toHaveText(/ 1×/);
});

test("undo in the empty Comment takes back a bad box, and in a text it takes back the text", async ({ page }) => {
  await openLocalArticle(page);
  await draw(page);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cards(page)).toHaveCount(0);

  await draw(page);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.type("x");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(comment(page)).toHaveValue("");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cards(page)).toHaveCount(1);
});

test("a note on the whole image that stays empty leaves nothing, and a drawn region without text stays", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(comment(page)).toBeFocused();
  await editor(page).getByLabel("Emphasis").selectOption("strong"); // an edit does not close or drop it
  await expect(editor(page).getByLabel("Emphasis")).toHaveValue("strong");
  await done(page).click();
  await expect(cards(page)).toHaveCount(0);
  await page.getByRole("button", { name: /Undo/ }).click(); // and it can come back
  await expect(cards(page).locator(".comment")).toHaveText(["No text yet"]);

  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await expect(cards(page)).toHaveCount(2); // the empty one before it is gone
  await page.keyboard.type("Kept");
  await page.keyboard.press("Escape");
  await expect(cards(page).locator(".comment")).toHaveText(["No text yet", "Kept"]);

  await draw(page);
  await done(page).click();
  await expect(cards(page).locator(".comment")).toHaveText(["No text yet", "Kept", "No text yet"]);
  await expectNoteSaved(page, "Kept");
  // What Undo brought back is stored too.
  await expect.poll(async () => (await persistedTargets(page)).map((n) => Boolean(n.target?.selector))).toEqual([false, false, true]);
});

test("on a recording, an empty note at this moment leaves nothing, and a marked range stays", async ({ page }) => {
  const dir = outputFolder("draw-then-write");
  writeFileSync(`${dir}/clip.wav`, makeWav(160_000));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 clip\b/ }).click();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();

  await page.getByRole("button", { name: /Add note/ }).click();
  await expect(editor(page).getByLabel("End")).toHaveValue("0:05");
  await expect(comment(page)).toBeFocused(); // else the words would be shortcuts of the player
  await done(page).click();
  await expect(cards(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Mark start" }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: /Add note \(0:00 → 0:0[1-9]\)/ })).toBeVisible();
  await page.getByRole("button", { name: /Add note/ }).click();
  await done(page).click();
  await expect(cards(page)).toHaveCount(1);
});
