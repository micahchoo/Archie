// A double press does one act (src/one-press.ts). The next thing often has its button in the same place.
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { keepExample, toPage } from "./exhibit-pages.js";
import { chooseFolder } from "./from-computer.js";
import { readStored } from "./stored-text.js";

const name = (page: Page) => page.getByRole("textbox", { name: "Item name" });
const remove = (page: Page) => page.getByRole("button", { name: "Remove from exhibit" });

/** Five pictures, and the page of the first. */
async function onFirstOfFive(page: Page): Promise<void> {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, resolve(process.cwd(), "public/voynich"));
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^1 article\b/ }).click();
  await expect(remove(page)).toBeEnabled();
  await remove(page).scrollIntoViewIfNeeded();
}
/** Presses at one place, `gap` ms from the start of one to the start of the next, and with no look at what is there then.
 *  A hand does not wait for the page to answer a press before the next one, so this does not either. */
async function press(page: Page, on: Locator, gaps: number[]): Promise<void> {
  const box = (await on.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  const sent = [page.mouse.down(), page.mouse.up()];
  for (const gap of gaps) { await new Promise((go) => setTimeout(go, gap)); sent.push(page.mouse.down(), page.mouse.up()); }
  await Promise.all(sent);
}
const settled = (page: Page) => page.waitForTimeout(700);
const left = (page: Page) => readStored(() => page.evaluate(async () => {
  const { exhibits } = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
  return exhibits.find((e: any) => !e.seedVersion).objects.length as number;
}));

for (const [how, gaps] of [["a double click", [60]], ["two slow clicks", [250]], ["three clicks", [150, 150]]] as const) {
  test(`${how} on “Remove from exhibit” removes one picture`, async ({ page }) => {
    await onFirstOfFive(page);
    await press(page, remove(page), [...gaps]);
    await settled(page);
    await expect(page.getByText(/^Removed “article”/).first()).toBeVisible();
    await expect.poll(() => left(page)).toBe(4);
    // One Undo brings all of it back.
    await page.locator("[data-undo]").first().click();
    await expect.poll(() => left(page)).toBe(5);
  });
}

test("three pictures removed one after another, with a look at each, are three presses", async ({ page }) => {
  await onFirstOfFive(page);
  for (const n of [4, 3, 2]) {
    const was = await name(page).inputValue();
    await remove(page).click();
    await expect(name(page)).not.toHaveValue(was);
    await expect.poll(() => left(page)).toBe(n);
    await page.waitForTimeout(450); // with the time above, a person who is quick
  }
});

test("Enter held down removes one picture", async ({ page }) => {
  await onFirstOfFive(page);
  await remove(page).focus();
  await page.keyboard.down("Enter");
  for (let n = 0; n < 8; n++) {
    await page.waitForTimeout(n === 0 ? 520 : 40);
    await remove(page).focus(); // where the focus can come to be
    await page.keyboard.down("Enter"); // a repeat
  }
  await page.keyboard.up("Enter");
  await settled(page);
  await expect.poll(() => left(page)).toBe(4);
});

test("a double click on “Hide this item from visitors” hides it", async ({ page }) => {
  await onFirstOfFive(page);
  const hide = page.getByRole("checkbox", { name: /Hide.*visitors/ });
  await hide.scrollIntoViewIfNeeded();
  await press(page, hide, [120]);
  await settled(page);
  await expect(hide).toBeChecked();
  await page.locator("label", { has: hide }).click(); // on the words
  await expect(hide).not.toBeChecked();
});

test("where a warning comes first, a double click does not agree to it", async ({ page }) => {
  await keepExample(page, "about");
  await toPage(page, "Items");
  await page.getByRole("group", { name: "Items — reading order" }).getByRole("button", { name: /^f1r/ }).first().click();
  await expect(remove(page)).toBeEnabled();
  await remove(page).scrollIntoViewIfNeeded();
  await press(page, remove(page), [150]);
  await settled(page);
  await expect(page.getByRole("button", { name: "Remove it anyway" })).toBeVisible();
  await page.getByRole("button", { name: "Remove it anyway" }).click();
  await expect(page.getByText(/^Removed /).first()).toBeVisible();
});

test.describe("with a finger", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("two taps on “Remove from exhibit” remove one picture", async ({ page }) => {
    await onFirstOfFive(page);
    const box = (await remove(page).boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(200);
    await page.touchscreen.tap(x + 7, y - 5);
    await settled(page);
    await expect.poll(() => left(page)).toBe(4);
  });
});
