// Ctrl+Z takes back the last act, whatever it was. An act that makes no step is worse than one that cannot be taken back:
// Ctrl+Z then reaches past it, to an older act that the person does not think of, and may not see.
import { expect, test, type Page } from "@playwright/test";
import { drawBox } from "./draw-box.js";
import { openLocalArticle } from "./local-article.js";
import { addSection, passageOf, sectionAct, titleOf, titles, toNarrative, writeSection } from "./narrative-page.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
});

const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const line = (page: Page, text: string) => page.locator(".note").getByText(text, { exact: true });
const description = (page: Page) => page.getByRole("textbox", { name: "Description" });
/** An older act, on the page of an item: what Ctrl+Z must not reach. */
async function describeItem(page: Page) {
  await openLocalArticle(page);
  await description(page).fill("The old act");
  await description(page).blur();
}
async function threeSections(page: Page) {
  await describeItem(page);
  await toNarrative(page);
  for (const [title, text] of [["One", "First words."], ["Two", "Second words."], ["Three", "Third words."]]) await writeSection(page, title!, text);
}
const texts = (page: Page) => Promise.all([1, 2, 3].map((n) => passageOf(page, n).innerText()));

const moves: Record<string, (page: Page) => Promise<void>> = {
  "the menu": async (page) => {
    await page.getByRole("button", { name: "Section 3: move or remove", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Move up" })).toBeFocused();
    await page.keyboard.press("Enter");
  },
  "a drag": async (page) => {
    const grips = page.getByRole("navigation", { name: "Sections" }).locator(".grip");
    const from = (await grips.nth(2).boundingBox())!, to = (await grips.nth(1).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 1, { steps: 4 });
    await page.mouse.up();
  },
  "the keys": async (page) => {
    await page.getByRole("navigation", { name: "Sections" }).locator(".grip").nth(2).focus();
    for (const key of ["Enter", "ArrowUp", "Enter"]) await page.keyboard.press(key);
  },
};
for (const [way, move] of Object.entries(moves)) {
  test(`a section that is moved by ${way} goes back with Ctrl+Z, and no word is lost`, async ({ page }) => {
    await threeSections(page);
    const moved = ["One", "Three", "Two"], first = ["One", "Two", "Three"];
    await move(page);
    await expect.poll(() => titles(page)).toEqual(moved);
    await expect(line(page, "Moved section “Three” to place 2 of 3.")).toBeVisible();
    await expect(undo(page)).not.toBeFocused(); // the next press moves it once more
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => titles(page)).toEqual(first);
    expect(await texts(page)).toEqual(["First words.", "Second words.", "Third words."]);
    await expect(undo(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => titles(page)).toEqual(moved);
    await expect(line(page, "Redone: Moved section “Three” to place 2 of 3.")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => titles(page)).toEqual(first);
  });
}

test("each act in the narrative is what Ctrl+Z takes back, and it says so", async ({ page }) => {
  await threeSections(page);
  const leave = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stage = page.getByRole("region", { name: /^What section \d+ shows$/ });
  const acts: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["Changed the title of section “Two”.", async () => { await titleOf(page, 2).fill("Second"); await leave(); }, () => titles(page)],
    ["Changed the text of section “Two”.", async () => { await passageOf(page, 2).fill("Other words."); await leave(); }, () => texts(page)],
    ["Added section 4.", async () => { await addSection(page); await expect(titleOf(page, 4)).toBeFocused(); await leave(); }, () => titles(page)],
    ["Changed what section “Two” shows.", async () => {
      await stage.getByRole("button", { name: /^Change/ }).click();
      await page.getByRole("dialog").getByRole("button", { name: /^script/ }).click();
    }, () => stage.locator(".name").innerText()],
    ["Changed what section “Two” shows.", async () => {
      await stage.getByRole("button", { name: "Set the view" }).click();
      const media = (await stage.locator(".media").boundingBox())!;
      await expect(stage.getByText("Drag a box around")).toBeVisible();
      await drawBox(page, [media.x + media.width * 0.4, media.y + media.height * 0.4], [media.x + media.width * 0.6, media.y + media.height * 0.6]);
    }, () => stage.locator(".view").innerText()],
  ];
  for (const [said, act, state] of acts) {
    await test.step(said, async () => {
      await titleOf(page, 2).click(); // the section at work
      await leave();
      await expect(stage.locator(".name")).toHaveText("balneological");
      const before = await state();
      await act();
      await expect.poll(state).not.toEqual(before);
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(state).toEqual(before);
      await expect(line(page, `Undone: ${said}`)).toBeVisible();
    });
  }
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.locator("[data-plate-id]").first().click();
  await expect(description(page)).toHaveValue("The old act");
});

test("what Ctrl+Z takes back on another page is named, and the words can come again", async ({ page }) => {
  await threeSections(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line(page, "Undone: Changed the text of section “Three”.")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(line(page, "Redone: Changed the text of section “Three”.")).toBeVisible();
  await toNarrative(page);
  expect(await texts(page)).toEqual(["First words.", "Second words.", "Third words."]);
});

test("a new reading and a new name of it are what Ctrl+Z takes back", async ({ page }) => {
  await describeItem(page);
  await page.getByRole("button", { name: /reading/i }).first().click();
  const dialog = page.getByRole("dialog"), name = dialog.getByRole("textbox", { name: "Name" });
  await dialog.getByRole("textbox", { name: "New reading" }).fill("Sceptic");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await name.fill("Doubt");
  await name.blur();
  await dialog.getByRole("button", { name: "Orange" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  for (const said of ["Changed the reading “Doubt”.", "Changed the reading “Doubt”.", "Added the reading “Sceptic”."]) {
    await page.keyboard.press("ControlOrMeta+z");
    await expect(line(page, `Undone: ${said}`)).toBeVisible();
  }
  await expect(description(page)).toHaveValue("The old act");
});

test("with the cursor in a text where nothing was typed, Ctrl+Z takes back the last act too, and no other text", async ({ page }) => {
  await threeSections(page);
  await sectionAct(page, 3, "Move up");
  await expect.poll(() => titles(page)).toEqual(["One", "Three", "Two"]);
  await titleOf(page, 1).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => titles(page)).toEqual(["One", "Two", "Three"]);
  expect(await texts(page)).toEqual(["First words.", "Second words.", "Third words."]);
  // The words that are typed here are for the browser, and it stops where they began.
  await titleOf(page, 1).click();
  await page.keyboard.press("End");
  // Chromium takes them back in pieces when an element left the page meanwhile, anywhere on it: here "Loading the image…"
  // of the stage, sooner or later. So one leaves for sure, and what counts is where the pieces end.
  await page.keyboard.type(" ");
  await page.evaluate(() => { const gone = document.createElement("i"); document.body.append(gone); gone.remove(); });
  await page.keyboard.type("more");
  let pieces = 0;
  const title = () => titleOf(page, 1).inputValue();
  for (let left = await title(); left !== "One"; left = await title()) {
    await page.keyboard.press("ControlOrMeta+z");
    pieces++;
    expect(left.startsWith(await title()) && left !== await title(), `Ctrl+Z took words back from “${left}”`).toBe(true);
  }
  await page.keyboard.press("ControlOrMeta+z"); // one too many reaches no older act
  expect(await titles(page)).toEqual(["One", "Two", "Three"]);
  await expect(titleOf(page, 1)).toBeFocused();
  expect(await texts(page)).toEqual(["First words.", "Second words.", "Third words."]);
  for (; pieces > 0; pieces--) await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(titleOf(page, 1)).toHaveValue("One more");
});
