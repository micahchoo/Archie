// Box is taken once, and stays in the hand over boxes and items until it is put away.
import { expect, test, type Page } from "@playwright/test";
import { drawBox } from "./draw-box.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { persistedTargets } from "./persisted-targets.js";
import { copyFileSync } from "node:fs";
import { resolve } from "node:path";

const tool = (page: Page, name: "Box" | "Outline") => page.getByRole("button", { name, exact: true });
const comment = (page: Page) => page.locator(".note-editor-region textarea");
const cards = (page: Page) => page.getByRole("list", { name: "Notes on this item" }).locator("[data-note-id]");
const shortcuts = (page: Page) => page.getByRole("dialog", { name: /shortcuts/i });

/** An exhibit of `n` copies of one picture, open at the first. */
async function pictures(page: Page, n: number) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Agnes"));
  const dir = outputFolder("pen-stays");
  for (let i = 1; i <= n; i++) copyFileSync(resolve(process.cwd(), "public/voynich/cosmological.jpg"), `${dir}/page-${String(i).padStart(2, "0")}.jpg`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 page-01\b/ }).click();
  await expect(tool(page, "Box")).toBeVisible();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
}
async function at(page: Page, x: number, y: number): Promise<[number, number]> {
  const plate = (await page.locator(".canvas-plate").boundingBox())!;
  return [plate.x + plate.width * 0.45 + x, plate.y + plate.height * 0.3 + y];
}
const draw = async (page: Page, x = 0, y = 0) => drawBox(page, await at(page, x, y), await at(page, x + 60, y + 50));

test("Box pressed once, then draw, type, Next, ten times: ten notes, each with its words", async ({ page }) => {
  test.setTimeout(90_000);
  await pictures(page, 10);
  await tool(page, "Box").click();
  for (let i = 1; i <= 10; i++) {
    await draw(page);
    await page.keyboard.type(`Who is this, number ${i}?`);
    if (i < 10) await page.getByRole("button", { name: /Next/ }).click();
    if (i < 10) await expect(page.getByText(`Item ${i + 1} of 10`)).toBeVisible();
    await page.waitForTimeout(400); // a person looks at the picture first
  }
  await expect(shortcuts(page)).toHaveCount(0);
  await page.keyboard.press("Escape"); // the note stores its words when it closes
  await expect.poll(async () => (await persistedTargets(page)).map((n) => [n.body].flat()[0]?.value).sort((a, b) => parseInt(a!.match(/\d+/)![0]) - parseInt(b!.match(/\d+/)![0])))
    .toEqual(Array.from({ length: 10 }, (_, i) => `Who is this, number ${i + 1}?`));
});

test("the tool leaves the hand with Esc, with a second press, and for the other tool", async ({ page }) => {
  await pictures(page, 1);
  await page.keyboard.press("b");
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "true");
  await draw(page);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.type("both, but no tool is taken in a field");
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape"); // first the note, then the tool
  await expect(comment(page)).toHaveCount(0);
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "false");
  await tool(page, "Box").click();
  await page.keyboard.press("o");
  await expect(tool(page, "Outline")).toHaveAttribute("aria-pressed", "true");
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "false");
  await tool(page, "Outline").click();
  await expect(tool(page, "Outline")).toHaveAttribute("aria-pressed", "false");
});

test("with Box in hand: Space moves the picture, a slip makes nothing, and a press on a mark opens its note", async ({ page }) => {
  await pictures(page, 1);
  await tool(page, "Box").click();
  await draw(page);
  await expect(comment(page)).toBeFocused();
  await page.keyboard.type("The first");
  await page.keyboard.press("Escape");
  await drawBox(page, await at(page, 100, 100), await at(page, 103, 102));
  await page.mouse.click(...await at(page, 120, 120));
  await expect(cards(page)).toHaveCount(1);
  await expect(comment(page)).toHaveCount(0);
  await page.mouse.click(...await at(page, 30, 25));
  await expect(comment(page)).toHaveValue("The first");
  await page.keyboard.press("Escape");
  await expect(comment(page)).toHaveCount(0);
  const number = (await page.locator(".marker-pin").boundingBox())!;
  await page.mouse.click(number.x + 8, number.y + 8); // outside the mark
  await expect(comment(page)).toHaveValue("The first");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(800);
  await page.keyboard.down("Space");
  await draw(page, 0, 60);
  await page.keyboard.up("Space");
  await expect(cards(page)).toHaveCount(1);
  await expect(tool(page, "Box")).toHaveAttribute("aria-pressed", "true");
  await draw(page, 0, 100);
  await expect(cards(page)).toHaveCount(2);
});

test("a word typed where no field has the focus is no shortcut", async ({ page }) => {
  await pictures(page, 1);
  await tool(page, "Box").click();
  await draw(page);
  await page.keyboard.type("Kept");
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await cards(page).first().click();
  await expect(comment(page)).toBeFocused();
  await comment(page).blur();
  await page.keyboard.type("who?", { delay: 90 });
  await page.keyboard.press("Backspace");
  await expect(shortcuts(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await page.waitForTimeout(1000);
  await page.keyboard.press("?"); // alone it is one
  await expect(shortcuts(page)).toBeVisible();
});
